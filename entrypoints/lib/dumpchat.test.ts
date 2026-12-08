import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearCachedRecipes,
  getCachedRecipes,
  isValidRecipe,
  saveCachedRecipe,
  type StorageAdapter,
} from "./cache";
import { findClickableTarget } from "./copy-control";
import { executeRecipe } from "./extractor";
import { computeStructuralFingerprint } from "./fingerprint";
import { learnRecipeFromCopyButtons, probePage, validateRecipe } from "./learner";
import { escapeTurnBody } from "./markdown";

const visibleRects = [
  {
    width: 100,
    height: 20,
    top: 0,
    left: 0,
    right: 100,
    bottom: 20,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  },
] as unknown as DOMRectList;

function createMemoryStorage(): StorageAdapter {
  const store = new Map<string, unknown>();
  return {
    async get(key) {
      return store.get(key);
    },
    async set(key, value) {
      store.set(key, value);
    },
    async remove(key) {
      store.delete(key);
    },
  };
}

function makeRepeatingThreadDom(pairs: number, prefix: string, useListAnswers = false): string {
  return `<main>${Array.from({ length: pairs }, (_, i) => {
    const answerBody = useListAnswers
      ? `<ul><li>${prefix} item ${i}</li></ul>`
      : `<p>${prefix} a${i}</p>`;
    return `
      <div class="turn"><p>${prefix} u${i}</p><div class="bar"><button id="u${i}"></button></div></div>
      <div class="turn">${answerBody}<div class="bar"><button id="a${i}"></button></div></div>
    `;
  }).join("")}</main>`;
}

describe("dumpchat 2-click copy button learner", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    document.title = "";
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => visibleRects);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("learns from 1 user + 1 assistant copy button and matches all subsequent turns, producing escaped <turn> markdown", async () => {
    document.title = "Multi-turn Thread";
    document.body.innerHTML = `
      <main>
        <div class="thread">
          <div class="turn">
            <div class="body"><p>Prompt 1</p></div>
            <div class="bar"><button id="u1-copy"><svg id="u1-icon"></svg></button><button id="u1-edit"><svg></svg></button></div>
          </div>
          <div class="turn">
            <div class="body">
              <p>Answer 1</p>
              <pre><button id="code-copy"><svg></svg></button><code class="language-ts">const x = 1;</code></pre>
            </div>
            <div class="bar"><button id="a1-copy"><svg></svg></button><button id="a1-like"><svg></svg></button><button id="a1-retry"><svg></svg></button></div>
          </div>
          <div class="turn">
            <div class="body"><p>Prompt 2</p></div>
            <div class="bar"><button id="u2-copy"><svg></svg></button><button id="u2-edit"><svg></svg></button></div>
          </div>
          <div class="turn">
            <div class="body"><p>Answer 2</p></div>
            <div class="bar"><button id="a2-copy"><svg></svg></button><button id="a2-like"><svg></svg></button></div>
          </div>
        </div>
      </main>
    `;

    const copyPayloads: Record<string, string> = {
      "u1-copy": "Copied Prompt 1",
      "a1-copy": "Copied Answer 1 with </turn> literal",
      "u2-copy": "Copied Prompt 2",
      "a2-copy": "Copied Answer 2",
    };
    for (const [id, text] of Object.entries(copyPayloads)) {
      document.getElementById(id)!.addEventListener("click", () => {
        void navigator.clipboard.writeText(text);
      });
    }

    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("u1-icon")!,
      document.getElementById("a1-copy")!,
      document,
    );
    expect(recipe).not.toBeNull();

    const validation = validateRecipe(recipe!, document);
    expect(validation.valid).toBe(true);
    expect(validation.stats).toEqual({ totalTurns: 4, userTurns: 2, assistantTurns: 2 });

    const exported = await executeRecipe(recipe!, document, { copyTimeoutMs: 80, copyPollMs: 10 });
    expect(exported.title).toBe("Multi-turn Thread");
    expect(exported.turns).toHaveLength(4);
    expect(exported.markdown).toContain("# Multi-turn Thread");
    expect(exported.markdown).toContain('<turn index="001" role="user"');
    expect(exported.markdown).toContain("Copied Answer 1 with &lt;/turn&gt; literal");
    expect(exported.markdown).toContain('<turn index="004" role="assistant"');
  });

  it("finds the demonstrated controls despite wrapper and slot changes, and clicks through their icons", async () => {
    const clicked: string[] = [];
    document.body.innerHTML = "<main></main>";
    for (const [i, tag] of ["article", "article", "section", "section"].entries()) {
      const row = document.createElement(tag);
      row.innerHTML = `<footer><span><button data-action="copy-message" ${i === 3 ? 'title="Copy"' : ""}><svg><path d="M1 1h8" /></svg></button></span><span><button data-action="copy-message"><svg><path d="M1 1v8" /></svg></button></span><span><button data-action="edit"><svg><path d="M1 1h8" /></svg></button></span></footer>`;
      if (i > 1) row.firstElementChild!.prepend(row.querySelector("span:last-child")!);
      document.querySelector("main")!.append(row);
      for (const button of row.querySelectorAll("button")) {
        button.querySelector("path")!.addEventListener("click", () => {
          clicked.push(`${button.dataset["action"]}:${i}`);
          void navigator.clipboard.writeText(`**${i}**`);
        });
      }
    }
    const icons = document.querySelectorAll('[data-action=copy-message] path[d="M1 1h8"]');
    const recipe = learnRecipeFromCopyButtons(icons[2]!.closest("span")!, icons[1]!);
    expect(recipe).not.toBeNull();
    const storage = createMemoryStorage();
    await saveCachedRecipe(recipe!, storage);
    const [cached] = await getCachedRecipes(recipe!.origin, recipe!.fingerprint, storage);
    expect(validateRecipe(cached!).turns.map((t) => t.copyButtonEl.querySelector("path"))).toEqual([
      ...icons,
    ]);
    const result = await executeRecipe(cached!, document, { copyTimeoutMs: 20, copyPollMs: 5 });
    expect(clicked).toEqual([
      "copy-message:0",
      "copy-message:1",
      "copy-message:2",
      "copy-message:3",
    ]);
    expect(result.turns.map((t) => `${t.role}:${t.content}`)).toEqual([
      "user:**0**",
      "assistant:**1**",
      "user:**2**",
      "assistant:**3**",
    ]);
  });

  it("matches an unlabeled delegated control by its SVG, not the neighbouring action's slot", async () => {
    document.body.innerHTML = `<main>${[0, 1, 2, 3]
      .map((i) => {
        const copy = `<span><svg><use href="#duplicate" /></svg></span>`;
        const edit = `<span><svg><use href="#pencil" /></svg></span>`;
        return `<div>${i < 2 ? copy + edit : edit + copy}</div>`;
      })
      .join("")}</main>`;
    const clicked: string[] = [];
    for (const toolbar of document.querySelectorAll<HTMLElement>("main > div")) {
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- the picker can see this delegated handler, but must not learn the toolbar.
      toolbar.onclick = (e) => {
        const glyph = e.target instanceof Element ? (e.target.getAttribute("href") ?? "") : "";
        clicked.push(glyph);
        void navigator.clipboard.writeText(glyph);
      };
    }
    const copies = document.querySelectorAll('[href="#duplicate"]');
    const recipe = learnRecipeFromCopyButtons(copies[0]!, copies[1]!);
    expect(recipe).not.toBeNull();
    const result = await executeRecipe(recipe!, document, { copyTimeoutMs: 20, copyPollMs: 5 });
    expect(clicked).toEqual(Array(4).fill("#duplicate"));
    expect(result.turns).toHaveLength(4);
  });

  it("preserves role parity even when user picks u2 first and a1 second", () => {
    document.body.innerHTML = makeRepeatingThreadDom(2, "Parity");

    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("u1")!,
      document.getElementById("a0")!,
      document,
    );
    expect(recipe).not.toBeNull();
    expect(recipe?.firstRole).toBe("user");

    const validation = validateRecipe(recipe!, document);
    expect(validation.turns.map((t) => `${t.role}:${t.copyButtonEl.id}`)).toEqual([
      "user:u0",
      "assistant:a0",
      "user:u1",
      "assistant:a1",
    ]);
  });

  it("handles Radix/tooltip-wrapped buttons even when user bar has 1 button and assistant bar has 3 buttons", async () => {
    document.body.innerHTML = `
      <main>
        <div class="t">
          <div class="msg"><p>Q1</p></div>
          <div class="actions">
            <span class="tip"><button id="u1-copy"><svg></svg></button></span>
          </div>
        </div>
        <div class="t">
          <div class="msg"><p>A1</p></div>
          <div class="actions">
            <span class="tip"><button id="a1-share"><svg></svg></button></span>
            <span class="tip"><button id="a1-copy"><svg></svg></button></span>
            <span class="tip"><button id="a1-retry"><svg></svg></button></span>
          </div>
        </div>
        <div class="t">
          <div class="msg"><p>Q2</p></div>
          <div class="actions">
            <span class="tip"><button id="u2-copy"><svg></svg></button></span>
          </div>
        </div>
        <div class="t">
          <div class="msg"><p>A2</p></div>
          <div class="actions">
            <span class="tip"><button id="a2-share"><svg></svg></button></span>
            <span class="tip"><button id="a2-copy"><svg></svg></button></span>
            <span class="tip"><button id="a2-retry"><svg></svg></button></span>
          </div>
        </div>
      </main>
    `;

    const wrongClicks: string[] = [];
    for (const id of ["a1-share", "a1-retry", "a2-share", "a2-retry"]) {
      document.getElementById(id)!.addEventListener("click", () => wrongClicks.push(id));
    }
    for (const [id, text] of [
      ["u1-copy", "Q1 copied"],
      ["a1-copy", "A1 copied"],
      ["u2-copy", "Q2 copied"],
      ["a2-copy", "A2 copied"],
    ] as const) {
      document.getElementById(id)!.addEventListener("click", () => {
        void navigator.clipboard.writeText(text);
      });
    }

    const user = document.getElementById("u1-copy")!;
    const assistant = document.getElementById("a1-copy")!;
    // IDs above wire up the fixture; the learner only sees indistinguishable blank icons.
    for (const button of document.querySelectorAll("button")) button.removeAttribute("id");
    const recipe = learnRecipeFromCopyButtons(user, assistant, document);
    expect(recipe).not.toBeNull();

    const exported = await executeRecipe(recipe!, document, { copyTimeoutMs: 80, copyPollMs: 10 });
    expect(wrongClicks).toEqual([]);
    expect(exported.turns.map((t) => `${t.role}:${t.content}`)).toEqual([
      "user:Q1 copied",
      "assistant:A1 copied",
      "user:Q2 copied",
      "assistant:A2 copied",
    ]);
  });

  it("supports action bars placed inside <article><footer>", () => {
    document.body.innerHTML = `
      <main>
        <article><p>Q1</p><footer><button id="u1"></button></footer></article>
        <article><p>A1</p><footer><button id="a1"></button></footer></article>
        <article><p>Q2</p><footer><button id="u2"></button></footer></article>
        <article><p>A2</p><footer><button id="a2"></button></footer></article>
      </main>
    `;

    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("u1")!,
      document.getElementById("a1")!,
      document,
    );
    expect(recipe).not.toBeNull();
    const validation = validateRecipe(recipe!, document);
    expect(validation.valid).toBe(true);
    expect(validation.stats.totalTurns).toBe(4);
  });

  it("handles asymmetric layouts where user and assistant copy buttons sit at different depths and slots", async () => {
    document.body.innerHTML = `
      <div class="shell">
        <div class="pair">
          <div class="q-row">
            <div class="q-bar"><button id="q1-copy"><svg></svg></button></div>
            <div class="q-text"><p>Question 1</p></div>
          </div>
          <div class="a-block">
            <div class="a-text">
              <p>Answer 1</p>
              <pre><button id="code1"><svg></svg></button><code>echo 1</code></pre>
            </div>
            <div class="a-footer">
              <div class="a-bar">
                <button id="a1-share"><svg></svg></button>
                <button id="a1-dl"><svg></svg></button>
                <button id="a1-copy"><svg></svg></button>
                <button id="a1-rewrite"><svg></svg></button>
              </div>
            </div>
          </div>
        </div>
        <div class="pair">
          <div class="q-row">
            <div class="q-bar"><button id="q2-copy"><svg></svg></button></div>
            <div class="q-text"><p>Question 2</p></div>
          </div>
          <div class="a-block">
            <div class="a-text"><p>Answer 2</p></div>
            <div class="a-footer">
              <div class="a-bar">
                <button id="a2-share"><svg></svg></button>
                <button id="a2-dl"><svg></svg></button>
                <button id="a2-copy"><svg></svg></button>
                <button id="a2-rewrite"><svg></svg></button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    for (const [id, text] of [
      ["q1-copy", "Q1"],
      ["a1-copy", "A1"],
      ["q2-copy", "Q2"],
      ["a2-copy", "A2"],
    ] as const) {
      document.getElementById(id)!.addEventListener("click", () => {
        void navigator.clipboard.writeText(text);
      });
    }

    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("q1-copy")!,
      document.getElementById("a1-copy")!,
      document,
    );
    expect(recipe).not.toBeNull();

    const exported = await executeRecipe(recipe!, document, { copyTimeoutMs: 80, copyPollMs: 10 });
    expect(exported.turns.map((t) => `${t.role}:${t.content}`)).toEqual([
      "user:Q1",
      "assistant:A1",
      "user:Q2",
      "assistant:A2",
    ]);
  });

  it("stops at the failed native copy without clicking the next control or leaving clipboard interception installed", async () => {
    document.body.innerHTML = `
      <div class="a1">
        <div class="b2">
          <div class="c3">
            <div class="d4"><p id="plain-text">Fallback <strong>user</strong> text</p></div>
            <div class="e5"><div class="f6" id="u1-copy"><svg></svg></div></div>
          </div>
          <div class="c3">
            <div class="d4"><p>Assistant text</p></div>
            <div class="e5"><div class="f6" id="a1-copy"><svg></svg></div></div>
          </div>
        </div>
      </div>
    `;

    // Clicking plain text must return null (not be treated as a clickable button)
    expect(findClickableTarget(document.getElementById("plain-text")!, document.body)).toBeNull();

    for (const id of ["u1-copy", "a1-copy"]) {
      const el = document.getElementById(id) as HTMLElement & Record<string, unknown>;
      el["__reactProps$abc"] = { onClick: () => {} };
    }

    // The first button writes after timeout. There must not be a next capture window.
    const lateWrite = new Promise<void>((done) => {
      document.getElementById("u1-copy")!.addEventListener("click", () => {
        setTimeout(() => {
          void navigator.clipboard.writeText("LATE_STALE_USER_COPY");
          done();
        }, 65);
      });
    });
    const assistantClick = vi.fn();
    document.getElementById("a1-copy")!.addEventListener("click", assistantClick);
    const originalWrite = navigator.clipboard.writeText;

    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("u1-copy")!,
      document.getElementById("a1-copy")!,
      document,
    );
    expect(recipe).not.toBeNull();

    try {
      await expect(
        executeRecipe(recipe!, document, { copyTimeoutMs: 40, copyPollMs: 10 }),
      ).rejects.toThrow(/turn 1 of 2 \(user\)/i);
      expect(assistantClick).not.toHaveBeenCalled();
      expect(navigator.clipboard.writeText).toBe(originalWrite);
    } finally {
      await lateWrite;
    }
  });

  it("captures bubble-phase copy events populated by page handlers", async () => {
    document.body.innerHTML = makeRepeatingThreadDom(1, "CopyEvent");

    for (const [id, payload] of [
      ["u0", "Event user text"],
      ["a0", "Event assistant text"],
    ] as const) {
      const btn = document.getElementById(id)!;
      btn.addEventListener("click", () => {
        let stored = "";
        const ev = new Event("copy", { bubbles: true, cancelable: true }) as ClipboardEvent;
        Object.defineProperty(ev, "clipboardData", {
          value: {
            setData: (_t: string, v: string) => {
              stored = v;
            },
            getData: () => stored,
          },
        });
        btn.addEventListener(
          "copy",
          (e) => {
            (e as ClipboardEvent).clipboardData?.setData("text/plain", payload);
          },
          { once: true },
        );
        btn.dispatchEvent(ev);
      });
    }

    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("u0")!,
      document.getElementById("a0")!,
      document,
    )!;
    const exported = await executeRecipe(recipe, document, { copyTimeoutMs: 60, copyPollMs: 10 });
    expect(exported.turns).toHaveLength(2);
    expect(exported.turns.map((t) => t.content)).toEqual([
      "Event user text",
      "Event assistant text",
    ]);
  });

  it("keeps fingerprint stable across different answer HTML formatting (<p> vs <ul>) and turn counts, and strictly validates cached recipes", async () => {
    document.body.innerHTML = makeRepeatingThreadDom(1, "Chat A", false);
    const probeA = probePage(document);
    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("u0")!,
      document.getElementById("a0")!,
      document,
    )!;

    expect(isValidRecipe(recipe)).toBe(true);
    expect(isValidRecipe({ ...recipe, lastUsedAt: 123 })).toBe(false);
    expect(isValidRecipe({ ...recipe, rootSelector: "div.hacked" })).toBe(false);

    const storage = createMemoryStorage();
    await saveCachedRecipe(recipe, storage);

    // Different chat: 4 turns instead of 1, <ul> lists instead of <p> -> identical structural fingerprint!
    document.body.innerHTML = makeRepeatingThreadDom(4, "Chat B", true);
    const probeB = probePage(document);
    expect(probeB.fingerprint).toBe(probeA.fingerprint);

    const cached = await getCachedRecipes(probeB.origin, probeB.fingerprint, storage);
    expect(cached).toHaveLength(1);
    const validation = validateRecipe(cached[0]!, document);
    expect(validation.valid).toBe(true);
    expect(validation.stats.totalTurns).toBe(8);

    // Site redesign changes button nesting depth -> old recipe fails, fingerprint changes
    document.body.innerHTML = `
      <main>
        <section><div class="new-wrap"><div class="inner"><button id="nu0"></button></div></div></section>
        <section><div class="new-wrap"><div class="inner"><button id="na0"></button></div></div></section>
      </main>
    `;
    const fpRedesigned = computeStructuralFingerprint(document.querySelector("main")!);
    expect(fpRedesigned).not.toBe(probeA.fingerprint);
    expect(validateRecipe(cached[0]!, document).valid).toBe(false);

    await clearCachedRecipes(probeB.origin, storage);
    expect(await getCachedRecipes(probeB.origin, fpRedesigned, storage)).toHaveLength(0);
  });

  it("escapes literal closing turn tags in copied Markdown", () => {
    expect(escapeTurnBody("Here is </turn> inside code")).toBe("Here is &lt;/turn&gt; inside code");
  });

  it("excludes colliding text toggles and won't substitute a prompt/reply container for an uncaptured reply", async () => {
    document.body.innerHTML = `
      <main>
        <div class="thread">
          <div class="pair">
            <div class="user-half">
              <h4 class="sr-only">You said:</h4>
              <div class="bubble">
                <p>Long user prompt 1</p>
                <div class="ctrl"><button id="show-less-1">Show less</button></div>
              </div>
              <div class="u-bar">
                <div class="ctrl"><button id="u1-copy" aria-label="Copy message"><svg></svg></button></div>
              </div>
            </div>
            <div class="asst-half">
              <h4 class="sr-only">ChatGPT said:</h4>
              <div class="answer"><p>Assistant answer 1</p></div>
              <div class="a-bar">
                <button id="a1-copy" aria-label="Copy"><svg></svg></button>
                <button aria-label="Feedback"><svg></svg></button>
                <button aria-label="Share"><svg></svg></button>
              </div>
            </div>
          </div>
          <div class="pair">
            <div class="user-half">
              <h4 class="sr-only">You said:</h4>
              <div class="bubble">
                <p>Long user prompt 2</p>
                <div class="ctrl"><button id="show-less-2">Show less</button></div>
              </div>
              <div class="u-bar">
                <div class="ctrl"><button id="u2-copy" aria-label="Copy message"><svg></svg></button></div>
              </div>
            </div>
            <div class="asst-half">
              <h4 class="sr-only">ChatGPT said:</h4>
              <div class="answer"><p>Assistant answer 2</p></div>
              <div class="a-bar">
                <button id="a2-copy" aria-label="Copy"><svg></svg></button>
                <button aria-label="Feedback"><svg></svg></button>
                <button aria-label="Share"><svg></svg></button>
              </div>
            </div>
          </div>
        </div>
      </main>
    `;

    const recipe = learnRecipeFromCopyButtons(
      document.getElementById("u1-copy")!,
      document.getElementById("a2-copy")!,
      document,
    );
    expect(recipe).not.toBeNull();

    const validation = validateRecipe(recipe!, document);
    expect(validation.valid).toBe(true);
    expect(validation.turns.map((t) => `${t.role}:${t.copyButtonEl.id}`)).toEqual([
      "user:u1-copy",
      "assistant:a1-copy",
      "user:u2-copy",
      "assistant:a2-copy",
    ]);

    document
      .getElementById("u1-copy")!
      .addEventListener("click", () => void navigator.clipboard.writeText("Prompt one"));
    // The pair is selected on the page, but the reply's copy event has no payload.
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(".pair")!);
    window.getSelection()!.addRange(range);
    const reply = document.getElementById("a1-copy")!;
    reply.addEventListener("click", () =>
      reply.dispatchEvent(new Event("copy", { bubbles: true })),
    );
    try {
      await expect(
        executeRecipe(recipe!, document, { copyTimeoutMs: 25, copyPollMs: 10 }),
      ).rejects.toThrow(/turn 2 of 4 \(assistant\)/i);
    } finally {
      window.getSelection()!.removeAllRanges();
    }
  });
});
