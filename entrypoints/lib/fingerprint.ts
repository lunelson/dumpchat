export function isVisible(node: Element): boolean {
  if (!(node instanceof HTMLElement)) return false;
  if (node.hidden) return false;
  if (node.style.display === "none" || node.style.visibility === "hidden") return false;
  return !!(node.offsetParent || node.getClientRects().length);
}

/**
 * Resolve the conversation root element.
 * When `requiredNodes` are provided, only picks `main` / `[role="main"]` if it contains all of them;
 * otherwise falls back to `document.body`.
 */
export function resolveRoot(
  doc: Document = document,
  requiredNodes: readonly Element[] = [],
): { root: HTMLElement; selector: string } {
  const containsAll = (candidate: HTMLElement) => requiredNodes.every((n) => candidate.contains(n));

  const main = doc.querySelector<HTMLElement>("main");
  if (main && isVisible(main) && containsAll(main)) {
    return { root: main, selector: "main" };
  }

  const roleMain = doc.querySelector<HTMLElement>('[role="main"]');
  if (roleMain && isVisible(roleMain) && containsAll(roleMain)) {
    return { root: roleMain, selector: '[role="main"]' };
  }

  return { root: doc.body, selector: "body" };
}

function hasAttachedClickHandler(el: HTMLElement): boolean {
  if (typeof el.onclick === "function") return true;

  const record = el as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.startsWith("__reactProps$")) {
      const props = record[key];
      if (props && typeof props === "object") {
        const p = props as Record<string, unknown>;
        if (typeof p["onClick"] === "function" || typeof p["onPointerDown"] === "function") {
          return true;
        }
      }
    }
  }
  return false;
}

export function isSmallControl(el: HTMLElement): boolean {
  const textLen = (el.textContent ?? "").trim().length;
  return textLen <= 40 && el.querySelectorAll("p, pre, article").length === 0;
}

/**
 * Detect clickable controls without requiring semantic attributes or labels.
 * Matches native buttons, role="button", small elements with inline/React click handlers,
 * or focusable pointer-cursor controls.
 */
export function isClickableElement(el: HTMLElement): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === "BUTTON") return true;
  if (tag === "INPUT") {
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    return type === "button" || type === "submit";
  }
  if (el.getAttribute("role") === "button") return true;
  if (hasAttachedClickHandler(el) && isSmallControl(el)) return true;

  if (el.tabIndex >= 0 && tag !== "A" && tag !== "TEXTAREA" && tag !== "INPUT") {
    const cursor = el.ownerDocument.defaultView?.getComputedStyle(el).cursor;
    if (cursor === "pointer" && isSmallControl(el)) return true;
  }

  return false;
}

export function depthRelativeTo(node: Node, ancestor: Node): number {
  let depth = 0;
  let current: Node | null = node;
  while (current && current !== ancestor) {
    depth += 1;
    current = current.parentNode;
  }
  return depth;
}

/**
 * Pure structural tag path relative to `ancestor`, e.g. `div > div > button`.
 * Contains no class names, IDs, or semantic attributes.
 */
export function tagPathRelativeTo(el: HTMLElement, ancestor: HTMLElement): string {
  const parts: string[] = [];
  let current: HTMLElement | null = el;
  while (current && current !== ancestor) {
    parts.push(current.tagName.toLowerCase());
    current = current.parentElement;
  }
  parts.reverse();
  return parts.join(" > ");
}

/**
 * Pure structural fingerprint of clickable-control paths under `root`.
 * Ignores message text, answer HTML formatting (`<p>` vs `<ul>` vs `<table>`),
 * turn counts, CSS classes, IDs, and semantic attributes.
 */
export function computeStructuralFingerprint(root: HTMLElement): string {
  const paths = new Set<string>();
  const all = Array.from(root.querySelectorAll<HTMLElement>("*"));

  for (const el of all) {
    if (!isVisible(el) || el.closest("pre, code, svg") || !isClickableElement(el)) continue;
    const path = tagPathRelativeTo(el, root);
    if (path) paths.add(path);
  }

  const canonical = Array.from(paths).toSorted().join("\n");
  return fnv1aHex(canonical);
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
