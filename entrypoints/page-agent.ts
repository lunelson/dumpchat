import { findClickableTarget } from "./lib/copy-control";
import { executeRecipe } from "./lib/extractor";
import { isClickableElement, isVisible, resolveRoot, tagPathRelativeTo } from "./lib/fingerprint";
import { learnRecipeFromCopyButtons, probePage, validateRecipe } from "./lib/learner";
import { triggerDownload } from "./lib/markdown";
import {
  PICKER_MESSAGE_SOURCE,
  SAVE_RECIPE_MESSAGE_TYPE,
  type DebugSnapshot,
  type DumpChatPageAgent,
  type ExportSummary,
  type PageProbe,
  type PickerWindowMessage,
  type Recipe,
  type ValidationSummary,
} from "./lib/types";

declare global {
  interface Window {
    __dumpchatAgent?: DumpChatPageAgent;
  }
}

let activeLearnerCleanup: (() => void) | null = null;

export default defineUnlistedScript(() => {
  window.__dumpchatAgent = {
    probe(): PageProbe {
      return probePage(document);
    },

    validate(recipe: Recipe): ValidationSummary {
      const { turns: _turns, ...summary } = validateRecipe(recipe, document);
      return summary;
    },

    exportAndDownload,

    startLearner(nonce: string): void {
      launchCopyButtonLearner(nonce);
    },

    debug(recipe: Recipe | null): DebugSnapshot {
      return buildDebugSnapshot(recipe);
    },
  };
});

async function exportAndDownload(recipe: Recipe): Promise<ExportSummary> {
  const result = await executeRecipe(recipe, document);
  triggerDownload(result.filename, result.markdown, document);
  return { filename: result.filename, copiedTurns: result.turns.length, warnings: result.warnings };
}

function buildDebugSnapshot(recipe: Recipe | null): DebugSnapshot {
  const probe = probePage(document);
  const { root } = resolveRoot(document);

  const matchedTurns = recipe
    ? validateRecipe(recipe, document).turns.map((t) => ({
        index: t.index,
        role: t.role,
        tagPath: tagPathRelativeTo(t.copyButtonEl, root),
        ariaLabel: (t.copyButtonEl.getAttribute("aria-label") ?? "").trim(),
        dataTestId: (t.copyButtonEl.getAttribute("data-testid") ?? "").trim(),
        text: (t.copyButtonEl.textContent ?? "").trim().slice(0, 30),
      }))
    : [];

  const pathMap = new Map<
    string,
    { count: number; ariaLabels: Set<string>; testIds: Set<string> }
  >();
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
    if (!isVisible(el) || el.closest("pre, code, svg") || !isClickableElement(el)) continue;
    const tagPath = tagPathRelativeTo(el, root);
    if (!tagPath) continue;
    const entry = pathMap.get(tagPath) ?? {
      count: 0,
      ariaLabels: new Set<string>(),
      testIds: new Set<string>(),
    };
    entry.count += 1;
    const aria = (el.getAttribute("aria-label") ?? "").trim();
    const tid = (el.getAttribute("data-testid") ?? "").trim();
    if (aria) entry.ariaLabels.add(aria);
    if (tid) entry.testIds.add(tid);
    pathMap.set(tagPath, entry);
  }

  const allVisibleButtonPaths = Array.from(pathMap.entries())
    .map(([tagPath, info]) => ({
      tagPath,
      count: info.count,
      sampleAriaLabels: Array.from(info.ariaLabels).slice(0, 6),
      sampleTestIds: Array.from(info.testIds).slice(0, 6),
    }))
    .toSorted((a, b) => b.count - a.count);

  return { probe, matchedTurns, allVisibleButtonPaths };
}

function launchCopyButtonLearner(nonce: string): void {
  activeLearnerCleanup?.();
  activeLearnerCleanup = null;

  let step: "user" | "assistant" | "confirm" = "user";
  let userBtn: HTMLElement | null = null;
  let hoveredEl: HTMLElement | null = null;
  let hoveredPrevOutline = "";
  let candidateRecipe: Recipe | null = null;
  const previewHighlights: Array<{ el: HTMLElement; prevOutline: string }> = [];

  const bar = document.createElement("div");
  bar.id = "dumpchat-learner-bar";
  Object.assign(bar.style, {
    position: "fixed",
    top: "16px",
    right: "16px",
    zIndex: "2147483647",
    background: "#111827",
    color: "#f9fafb",
    padding: "12px 16px",
    borderRadius: "12px",
    boxShadow: "0 12px 32px rgba(0, 0, 0, 0.35)",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
    display: "flex",
    alignItems: "center",
    gap: "10px",
    maxWidth: "520px",
  });

  const message = document.createElement("span");
  message.textContent = "DumpChat Learn (1/2): Click a USER query Copy button";
  bar.appendChild(message);

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.textContent = "Save & Export";
  Object.assign(saveBtn.style, {
    display: "none",
    background: "#10b981",
    color: "#ffffff",
    border: "none",
    borderRadius: "8px",
    padding: "6px 10px",
    fontWeight: "600",
    cursor: "pointer",
    whiteSpace: "nowrap",
  });
  bar.appendChild(saveBtn);

  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.textContent = "Pick again";
  Object.assign(retryBtn.style, {
    display: "none",
    background: "#374151",
    color: "#f9fafb",
    border: "none",
    borderRadius: "8px",
    padding: "6px 10px",
    cursor: "pointer",
  });
  bar.appendChild(retryBtn);

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.textContent = "Cancel";
  Object.assign(cancelBtn.style, {
    background: "#374151",
    color: "#f9fafb",
    border: "none",
    borderRadius: "8px",
    padding: "6px 10px",
    cursor: "pointer",
  });
  bar.appendChild(cancelBtn);

  document.body.appendChild(bar);

  const clearHover = () => {
    if (hoveredEl) {
      hoveredEl.style.outline = hoveredPrevOutline;
      hoveredEl = null;
      hoveredPrevOutline = "";
    }
  };

  const clearPreviewHighlights = () => {
    for (const item of previewHighlights) {
      item.el.style.outline = item.prevOutline;
    }
    previewHighlights.length = 0;
  };

  const resetToStepOne = (text = "DumpChat Learn (1/2): Click a USER query Copy button") => {
    clearHover();
    clearPreviewHighlights();
    step = "user";
    userBtn = null;
    candidateRecipe = null;
    saveBtn.style.display = "none";
    retryBtn.style.display = "none";
    message.textContent = text;
  };

  const cleanup = () => {
    clearHover();
    clearPreviewHighlights();
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    bar.remove();
    if (activeLearnerCleanup === cleanup) {
      activeLearnerCleanup = null;
    }
  };

  const onMouseMove = (event: MouseEvent) => {
    if (step === "confirm") return;
    const rawTarget = event.target;
    if (!(rawTarget instanceof Element) || bar.contains(rawTarget)) return;

    const target = findClickableTarget(rawTarget, document.body);
    if (hoveredEl === target) return;
    clearHover();
    if (!target || bar.contains(target)) return;
    hoveredEl = target;
    hoveredPrevOutline = target.style.outline;
    target.style.outline = step === "user" ? "2px solid #3b82f6" : "2px solid #10b981";
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      cleanup();
    }
  };

  const onClick = (event: MouseEvent) => {
    const rawTarget = event.target;
    if (!(rawTarget instanceof Element) || bar.contains(rawTarget)) return;
    if (step === "confirm") return;

    event.preventDefault();
    event.stopPropagation();
    clearHover();

    const clickable = findClickableTarget(rawTarget, document.body);
    if (!clickable) {
      message.textContent =
        step === "user"
          ? "That wasn't a button — click a USER query Copy button."
          : "That wasn't a button — click an ASSISTANT response Copy button.";
      return;
    }

    if (step === "user") {
      userBtn = clickable;
      previewHighlights.push({ el: clickable, prevOutline: clickable.style.outline });
      clickable.style.outline = "2px solid #3b82f6";
      step = "assistant";
      message.textContent = "DumpChat Learn (2/2): Now click an ASSISTANT response Copy button";
      return;
    }

    if (step === "assistant" && userBtn) {
      clearPreviewHighlights();
      const recipe = learnRecipeFromCopyButtons(userBtn, clickable, document);
      if (!recipe) {
        resetToStepOne(
          "Could not learn from those two buttons. Click a USER Copy button to retry.",
        );
        return;
      }

      const validation = validateRecipe(recipe, document);
      if (!validation.valid) {
        resetToStepOne(
          `Recipe did not validate (${validation.errors[0] ?? "unknown"}). Click a USER Copy button to retry.`,
        );
        return;
      }

      candidateRecipe = recipe;
      step = "confirm";

      for (const turn of validation.turns) {
        previewHighlights.push({
          el: turn.copyButtonEl,
          prevOutline: turn.copyButtonEl.style.outline,
        });
        turn.copyButtonEl.style.outline =
          turn.role === "user" ? "2px solid #3b82f6" : "2px solid #10b981";
      }

      message.textContent = `Found ${validation.stats.userTurns} user + ${validation.stats.assistantTurns} assistant copy buttons.`;
      saveBtn.style.display = "inline-block";
      retryBtn.style.display = "inline-block";
    }
  };

  retryBtn.addEventListener("click", () => {
    resetToStepOne();
  });

  cancelBtn.addEventListener("click", () => {
    cleanup();
  });

  let sentToCache = false;
  saveBtn.addEventListener("click", async () => {
    if (!candidateRecipe) return;
    saveBtn.disabled = true;
    saveBtn.textContent = "Exporting...";
    clearPreviewHighlights();
    try {
      if (!sentToCache) {
        const payload: PickerWindowMessage = {
          source: PICKER_MESSAGE_SOURCE,
          type: SAVE_RECIPE_MESSAGE_TYPE,
          nonce,
          recipe: candidateRecipe,
        };
        window.postMessage(payload, window.location.origin);
        sentToCache = true;
        retryBtn.style.display = "none";
      }
      await exportAndDownload(candidateRecipe);
      cleanup();
    } catch (err) {
      message.textContent = err instanceof Error ? err.message : "Export failed";
      saveBtn.disabled = false;
      saveBtn.textContent = "Retry Export";
    }
  });

  activeLearnerCleanup = cleanup;
  document.addEventListener("mousemove", onMouseMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
}
