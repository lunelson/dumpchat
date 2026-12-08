import { activateCopyControl } from "./copy-control";
import { validateRecipe } from "./learner";
import {
  formatTimestampForFilename,
  formatTranscriptMarkdown,
  normalizeText,
  sanitizeFilename,
} from "./markdown";
import type { ExportResult, ExtractedTurn, Recipe } from "./types";

export type ExtractOptions = {
  copyTimeoutMs?: number;
  copyPollMs?: number;
};

export async function executeRecipe(
  recipe: Recipe,
  doc: Document = document,
  options: ExtractOptions = {},
): Promise<ExportResult> {
  const validation = validateRecipe(recipe, doc);
  if (!validation.valid) {
    throw new Error(`Recipe validation failed: ${validation.errors.join("; ")}`);
  }

  const copyTimeoutMs = options.copyTimeoutMs ?? 700;
  const copyPollMs = options.copyPollMs ?? 40;

  const extractedTurns: ExtractedTurn[] = [];
  let captured: string | null = null;
  const stopIntercept = interceptClipboard((value) => {
    const text = normalizeText(value);
    if (text && captured === null) captured = text;
  });

  try {
    for (const turn of validation.turns) {
      captured = null;
      hover(turn.copyButtonEl);
      activateCopyControl(turn.copyButtonEl);
      await waitFor(() => captured !== null, copyTimeoutMs, copyPollMs);
      if (captured === null) {
        throw new Error(
          `No clipboard text captured for turn ${turn.index + 1} of ${validation.turns.length} (${turn.role}). No file was downloaded. Retry the export.`,
        );
      }
      extractedTurns.push({ role: turn.role, content: captured });
    }
  } finally {
    stopIntercept();
  }

  const exportedAt = new Date().toISOString();
  const url = doc.location.href;
  const origin = doc.location.hostname || recipe.origin;
  const title = readConversationTitle(doc) || `${origin} conversation`;

  const markdown = formatTranscriptMarkdown({
    title,
    origin,
    url,
    exportedAt,
    turns: extractedTurns,
  });

  const filename = `${sanitizeFilename(title)}-${formatTimestampForFilename(exportedAt)}.md`;

  return {
    title,
    filename,
    markdown,
    turns: extractedTurns,
    warnings: validation.warnings,
  };
}

function readConversationTitle(doc: Document): string {
  const rawTitle = normalizeText(doc.title || "");
  if (rawTitle.length >= 2) return rawTitle;

  for (const selector of ["main h1", "header h1", "h1"]) {
    const el = doc.querySelector<HTMLElement>(selector);
    const text = normalizeText(el?.innerText || el?.textContent || "");
    if (text.length >= 2) return text;
  }

  return "";
}

function hover(node: HTMLElement): void {
  node.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  node.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
  node.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check: () => boolean, timeoutMs: number, intervalMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await wait(intervalMs);
  }
}

function interceptClipboard(onWrite: (text: string) => void): () => void {
  const restorer: Array<() => void> = [];

  // Listen in bubble phase so page copy handlers run first and populate clipboardData
  const copyHandler = (event: ClipboardEvent) => {
    const fromData = normalizeText(event.clipboardData?.getData("text/plain") || "");
    if (fromData) onWrite(fromData);
  };
  document.addEventListener("copy", copyHandler, false);
  restorer.push(() => document.removeEventListener("copy", copyHandler, false));

  type ClipboardTarget = {
    writeText?: (data: string) => Promise<void>;
    write?: (items: ClipboardItem[]) => Promise<void>;
  };

  const patchTarget = (target: ClipboardTarget | undefined, bindTo?: ClipboardTarget) => {
    if (!target) return;

    const origWriteText =
      typeof target.writeText === "function"
        ? bindTo
          ? target.writeText.bind(bindTo)
          : target.writeText
        : null;

    if (origWriteText) {
      const hadOwn = Object.prototype.hasOwnProperty.call(target, "writeText");
      const prevDesc = Object.getOwnPropertyDescriptor(target, "writeText");
      try {
        target.writeText = async function (this: unknown, value: string) {
          if (value) onWrite(value);
          try {
            await origWriteText.call(this, value);
          } catch {
            return;
          }
        };
        restorer.push(() => {
          if (hadOwn && prevDesc) {
            Object.defineProperty(target, "writeText", prevDesc);
          } else {
            Reflect.deleteProperty(target, "writeText");
          }
        });
      } catch {
        // Non-writable target; fall back to prototype or copy event
      }
    }

    const origWrite =
      typeof target.write === "function"
        ? bindTo
          ? target.write.bind(bindTo)
          : target.write
        : null;

    if (origWrite) {
      const hadOwn = Object.prototype.hasOwnProperty.call(target, "write");
      const prevDesc = Object.getOwnPropertyDescriptor(target, "write");
      try {
        target.write = async function (this: unknown, items: ClipboardItem[]) {
          for (const item of items) {
            if (!item.types.includes("text/plain")) continue;
            try {
              const blob = await item.getType("text/plain");
              const text = await blob.text();
              if (text) onWrite(text);
            } catch {
              continue;
            }
          }
          try {
            await origWrite.call(this, items);
          } catch {
            return;
          }
        };
        restorer.push(() => {
          if (hadOwn && prevDesc) {
            Object.defineProperty(target, "write", prevDesc);
          } else {
            Reflect.deleteProperty(target, "write");
          }
        });
      } catch {
        // Non-writable target
      }
    }
  };

  // Patch Clipboard.prototype first (if exposed), then navigator.clipboard instance
  const proto =
    typeof Clipboard !== "undefined"
      ? (Clipboard.prototype as unknown as ClipboardTarget)
      : undefined;
  patchTarget(proto);
  patchTarget(
    navigator.clipboard as unknown as ClipboardTarget | undefined,
    navigator.clipboard as unknown as ClipboardTarget | undefined,
  );

  return () => {
    for (const fn of restorer.toReversed()) {
      fn();
    }
  };
}
