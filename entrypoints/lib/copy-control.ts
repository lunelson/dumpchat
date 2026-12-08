import { isClickableElement, isSmallControl } from "./fingerprint";

// Keep the marker, not e.g. the contents of a data-copy attribute.
function* copyMarkers(el: Element): Generator<string> {
  for (const name of ["aria-label", "title"]) {
    const value = el.getAttribute(name)?.trim().toLowerCase();
    if (value?.includes("copy")) yield `${name}:${value}`;
  }
  for (const { name, value } of el.attributes) {
    if (/copy/i.test(name)) {
      yield name;
      continue;
    }
    if (["id", "style", "title", "aria-label"].includes(name) || name.startsWith("on")) continue;
    const token = value.split(/\s+/).find((word) => /^[\w:#-]*copy[\w:-]*$/i.test(word));
    if (token) yield `${name}:${token.toLowerCase()}`;
  }
}

function glyphOf(icon: Element): string | undefined {
  const use = icon.querySelector("use");
  const href =
    use?.getAttribute("href") || use?.getAttribute("xlink:href") || icon.getAttribute("src");
  if (href) return `image:${href}`;
  const drawing = Array.from(icon.querySelectorAll("path[d]"), (p) => p.getAttribute("d"));
  if (drawing.length) return `paths:${JSON.stringify(drawing)}`;
  return undefined;
}

export function* controlCues(el: HTMLElement): Generator<string> {
  const icon = el.querySelector("svg, img");
  const glyph = icon && glyphOf(icon);
  const shape = glyph ?? (icon ? "icon" : "control");
  const wrapper = el.parentElement;
  for (const node of [el, icon, wrapper?.childElementCount === 1 ? wrapper : null]) {
    if (!node) continue;
    for (const marker of copyMarkers(node)) yield JSON.stringify([marker, shape]);
  }
  const label = el.getAttribute("aria-label")?.trim() || el.getAttribute("title")?.trim();
  if (label) yield JSON.stringify([`label:${label}`, shape]);
  if (glyph) yield glyph;
  if (/copy/i.test(el.id)) yield `id:${el.id.replace(/\d+/g, "#")}`;
}

export function findClickableTarget(target: Element, stopAt = document.body): HTMLElement | null {
  if (target === stopAt) return null;
  let marked: HTMLElement | null = null;
  for (let el: Element | null = target; el && el !== stopAt; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    if (isClickableElement(el)) {
      // A delegated toolbar listener is not the demonstrated action.
      if (!el.matches("button, input, [role=button]") && el.querySelectorAll("svg, img").length > 1)
        break;
      return el;
    }
    if (!marked && !copyMarkers(el).next().done && isSmallControl(el)) marked = el;
  }

  // A tooltip/padding wrapper can be the hit target. Only descend when the hit
  // identifies one control, not an entire toolbar or a message containing one.
  if (target instanceof HTMLElement) {
    if (!isSmallControl(target)) return null;
    const controls = Array.from(target.querySelectorAll("*")).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && isClickableElement(el),
    );
    if (controls.length) return controls.length === 1 ? controls[0]! : null;
  }
  if (marked) return marked;

  // addEventListener and delegated handlers need not be visible on a DOM node.
  // The HTML element wrapping a single icon is enough: a click inside bubbles.
  const icon = target.closest("svg, img");
  if (icon) return icon.parentElement;
  const icons = target.querySelectorAll("svg, img");
  return icons.length === 1 ? icons[0]!.parentElement : null;
}

export function activateCopyControl(control: HTMLElement): void {
  if (control.matches(":disabled")) return;
  let leaf: Element = control.querySelector("svg :is(use, path):not(defs *), img") ?? control;
  while (leaf.firstElementChild) leaf = leaf.firstElementChild;
  const init = { bubbles: true, cancelable: true, composed: true };
  for (const phase of ["down", "up"]) {
    if (typeof PointerEvent === "function")
      leaf.dispatchEvent(new PointerEvent(`pointer${phase}`, init));
    leaf.dispatchEvent(new MouseEvent(`mouse${phase}`, init));
  }
  if (leaf instanceof HTMLElement) leaf.click();
  else leaf.dispatchEvent(new MouseEvent("click", init));
}
