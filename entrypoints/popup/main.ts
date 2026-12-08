import { clearCachedRecipes, getCachedRecipes, saveCachedRecipe } from "../lib/cache";
import type { DumpChatPageAgent, PageProbe, Recipe, ValidationSummary } from "../lib/types";

const originEl = document.getElementById("origin") as HTMLParagraphElement;
const stateBadgeEl = document.getElementById("state-badge") as HTMLSpanElement;
const recipeStatusEl = document.getElementById("recipe-status") as HTMLDivElement;
const turnSummaryEl = document.getElementById("turn-summary") as HTMLDivElement;
const warningsEl = document.getElementById("warnings") as HTMLUListElement;
const primaryBtn = document.getElementById("primary-btn") as HTMLButtonElement;
const relearnBtn = document.getElementById("relearn-btn") as HTMLButtonElement;
const debugBtn = document.getElementById("debug-btn") as HTMLButtonElement;
const clearBtn = document.getElementById("clear-btn") as HTMLButtonElement;
const feedbackEl = document.getElementById("feedback") as HTMLParagraphElement;

let activeTabId: number | null = null;
let currentProbe: PageProbe | null = null;
let matchedRecipe: Recipe | null = null;
let matchedValidation: ValidationSummary | null = null;

void init();

async function init(): Promise<void> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    originEl.textContent = "Unsupported page";
    stateBadgeEl.textContent = "Idle";
    recipeStatusEl.textContent = "Open an AI chat tab to export.";
    return;
  }

  const tabId = tab.id;
  activeTabId = tabId;
  originEl.textContent = new URL(tab.url).host;

  try {
    await browser.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      files: ["/page-agent.js"],
    });
    await refreshState();
  } catch (err) {
    stateBadgeEl.textContent = "Error";
    showFeedback(err instanceof Error ? err.message : "Could not inspect this page.", "error");
  }
}

async function refreshState(): Promise<void> {
  if (activeTabId === null) return;

  currentProbe = await callPageAgent(activeTabId, "probe");
  const cached = await getCachedRecipes(currentProbe.origin, currentProbe.fingerprint);
  clearBtn.hidden = cached.length === 0;

  matchedRecipe = null;
  matchedValidation = null;

  for (const recipe of cached) {
    const validation = await callPageAgent(activeTabId, "validate", recipe);
    if (validation.valid) {
      matchedRecipe = recipe;
      matchedValidation = validation;
      break;
    }
  }

  if (matchedRecipe && matchedValidation) {
    stateBadgeEl.textContent = "Cached";
    stateBadgeEl.className = "badge badge-ok";
    recipeStatusEl.textContent = "Cached recipe ready";
    turnSummaryEl.textContent = `Matched ${matchedValidation.stats.totalTurns} turns (${matchedValidation.stats.userTurns} user, ${matchedValidation.stats.assistantTurns} assistant).`;
    renderWarnings(matchedValidation.warnings);
    primaryBtn.textContent = "Export Markdown";
    relearnBtn.hidden = false;
  } else if (cached.length > 0) {
    stateBadgeEl.textContent = "Changed";
    stateBadgeEl.className = "badge badge-warn";
    recipeStatusEl.textContent = "Page layout changed";
    turnSummaryEl.textContent =
      "Pick 1 user Copy button and 1 assistant Copy button to update the cache.";
    renderWarnings([]);
    primaryBtn.textContent = "Re-learn & Export";
    relearnBtn.hidden = true;
  } else {
    stateBadgeEl.textContent = "New site";
    stateBadgeEl.className = "badge badge-muted";
    recipeStatusEl.textContent = "No recipe cached for this site yet";
    turnSummaryEl.textContent =
      "Pick 1 user Copy button and 1 assistant Copy button — DumpChat will match all remaining turns and cache the layout.";
    renderWarnings([]);
    primaryBtn.textContent = "Learn & Export";
    relearnBtn.hidden = true;
  }

  primaryBtn.disabled = false;
  relearnBtn.disabled = false;
  debugBtn.disabled = false;
}

primaryBtn.addEventListener("click", () => {
  if (matchedRecipe) {
    void handleCachedExport();
  } else {
    void handleStartLearner();
  }
});

relearnBtn.addEventListener("click", () => {
  void handleStartLearner();
});

debugBtn.addEventListener("click", async () => {
  if (activeTabId === null || !currentProbe) return;
  try {
    const cached = await getCachedRecipes(currentProbe.origin, currentProbe.fingerprint);
    const snapshot = await callPageAgent(activeTabId, "debug", matchedRecipe ?? cached[0] ?? null);
    const report = JSON.stringify({ cachedRecipes: cached, snapshot }, null, 2);
    await navigator.clipboard.writeText(report);
    showFeedback("Copied debug JSON to clipboard (no chat text included).", "info");
  } catch (err) {
    showFeedback(err instanceof Error ? err.message : "Could not copy debug info.", "error");
  }
});

clearBtn.addEventListener("click", async () => {
  if (!currentProbe) return;
  await clearCachedRecipes(currentProbe.origin);
  showFeedback("Cleared cached recipes for this site.", "info");
  await refreshState();
});

async function handleCachedExport(): Promise<void> {
  if (activeTabId === null || !matchedRecipe) return;
  setBusy(true);
  hideFeedback();

  try {
    showFeedback("Extracting conversation…", "info");
    const result = await callPageAgent(activeTabId, "exportAndDownload", matchedRecipe);
    await saveCachedRecipe(matchedRecipe);

    const summary = `Saved ${result.filename} — ${result.copiedTurns} turns from native copy.`;
    primaryBtn.textContent = "Export Markdown";
    showFeedback(summary, "success");
    renderWarnings(result.warnings);
  } catch (err) {
    primaryBtn.textContent = "Retry Export";
    showFeedback(err instanceof Error ? err.message : "Export failed.", "error");
  } finally {
    setBusy(false);
  }
}

async function handleStartLearner(): Promise<void> {
  if (activeTabId === null) return;
  const tabId = activeTabId;
  const nonce = crypto.randomUUID();
  try {
    await browser.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      files: ["/picker-bridge.js"],
    });
    await browser.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      args: [nonce],
      func: (expectedNonce: string) => {
        window.__dumpchatArmBridge?.(expectedNonce);
      },
    });
    await callPageAgent(tabId, "startLearner", nonce);
    window.close();
  } catch (err) {
    showFeedback(err instanceof Error ? err.message : "Could not start learner.", "error");
  }
}

async function callPageAgent<K extends keyof DumpChatPageAgent>(
  tabId: number,
  method: K,
  ...args: Parameters<DumpChatPageAgent[K]>
): Promise<Awaited<ReturnType<DumpChatPageAgent[K]>>> {
  const results = await browser.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [method, args] as [K, Parameters<DumpChatPageAgent[K]>],
    func: async <M extends keyof DumpChatPageAgent>(
      m: M,
      callArgs: Parameters<DumpChatPageAgent[M]>,
    ) => {
      const agent = window.__dumpchatAgent;
      if (!agent) {
        throw new Error("DumpChat page agent failed to initialize.");
      }
      const fn = agent[m] as (...a: Parameters<DumpChatPageAgent[M]>) => unknown;
      try {
        return { value: await fn(...callArgs) };
      } catch (error) {
        // Chrome does not reliably forward exceptions thrown by an injected function.
        return { error: error instanceof Error ? error.message : String(error) };
      }
    },
  });

  const first = results[0];
  if (!first?.result) throw new Error("No response from page agent.");
  if ("error" in first.result) throw new Error(first.result.error);
  return first.result.value as Awaited<ReturnType<DumpChatPageAgent[K]>>;
}

function setBusy(busy: boolean): void {
  primaryBtn.disabled = busy;
  relearnBtn.disabled = busy;
}

function renderWarnings(warnings: string[]): void {
  warningsEl.innerHTML = "";
  if (warnings.length === 0) {
    warningsEl.hidden = true;
    return;
  }
  for (const w of warnings) {
    const li = document.createElement("li");
    li.textContent = w;
    warningsEl.appendChild(li);
  }
  warningsEl.hidden = false;
}

function showFeedback(text: string, kind: "info" | "success" | "error"): void {
  feedbackEl.textContent = text;
  feedbackEl.className = kind === "info" ? "feedback" : `feedback ${kind}`;
  feedbackEl.hidden = false;
}

function hideFeedback(): void {
  feedbackEl.hidden = true;
}
