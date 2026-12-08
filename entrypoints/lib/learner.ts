import { controlCues, findClickableTarget } from "./copy-control";
import {
  computeStructuralFingerprint,
  depthRelativeTo,
  isClickableElement,
  isVisible,
  resolveRoot,
  tagPathRelativeTo,
} from "./fingerprint";
import {
  RECIPE_SCHEMA_VERSION,
  type ButtonSignature,
  type PageProbe,
  type Recipe,
  type ResolvedTurn,
  type TurnRole,
  type ValidationResult,
} from "./types";

export function probePage(doc: Document = document): PageProbe {
  const { root } = resolveRoot(doc);
  return { origin: doc.location.origin, fingerprint: computeStructuralFingerprint(root) };
}

function eligible(el: Element): el is HTMLElement {
  return el instanceof HTMLElement && !el.closest("pre, code") && isVisible(el);
}

function controlsAtPath(root: HTMLElement, path: string) {
  return Array.from(root.querySelectorAll(`:scope > ${path}`))
    .filter(eligible)
    .filter(isClickableElement);
}

function learnButton(root: HTMLElement, button: HTMLElement, other: HTMLElement): ButtonSignature {
  const [cue] = controlCues(button);
  if (cue) return { tag: button.localName, depth: depthRelativeTo(button, root), cue };

  // No distinguishing label, copy marker or glyph. Keep the demonstrated slot
  // in the smallest action bar that includes another structurally similar control.
  const tagPath = tagPathRelativeTo(button, root);
  const peers = controlsAtPath(root, tagPath);
  let bar = button.parentElement!;
  for (let el: HTMLElement | null = bar; el && !el.contains(other); el = el.parentElement) {
    if (peers.some((peer) => peer !== button && el.contains(peer))) {
      bar = el;
      break;
    }
  }
  return {
    tagPath,
    barUpLevels: depthRelativeTo(button, bar),
    slotIndex: peers.filter((peer) => bar.contains(peer)).indexOf(button),
    iconOnly: !button.textContent?.trim(),
  };
}

function ancestorAt(el: HTMLElement, levels: number) {
  for (let i = 0; i < levels && el.parentElement; i++) el = el.parentElement;
  return el;
}

export function learnRecipeFromCopyButtons(
  rawUserEl: Element,
  rawAssistantEl: Element,
  doc: Document = document,
): Recipe | null {
  const user = findClickableTarget(rawUserEl, doc.body);
  const assistant = findClickableTarget(rawAssistantEl, doc.body);
  if (!user || !assistant || user === assistant) return null;
  const { root, selector: rootSelector } = resolveRoot(doc, [user, assistant]);
  const userButton = learnButton(root, user, assistant);
  const assistantButton = learnButton(root, assistant, user);

  if (
    "tagPath" in userButton &&
    "tagPath" in assistantButton &&
    userButton.tagPath === assistantButton.tagPath
  ) {
    // Tooltip wrappers: one role may have only one control, while the other
    // example reveals the actual action bar several levels up.
    const levels = Math.max(userButton.barUpLevels, assistantButton.barUpLevels);
    const peers = controlsAtPath(root, userButton.tagPath);
    for (const [sig, btn] of [
      [userButton, user],
      [assistantButton, assistant],
    ] as const) {
      const bar = ancestorAt(btn, levels);
      sig.barUpLevels = levels;
      sig.slotIndex = peers.filter((peer) => bar.contains(peer)).indexOf(btn);
    }
  }

  const recipe: Recipe = {
    version: RECIPE_SCHEMA_VERSION,
    origin: doc.location.origin,
    fingerprint: computeStructuralFingerprint(root),
    lastUsedAt: new Date().toISOString(),
    rootSelector,
    userButton,
    assistantButton,
    firstRole: "user",
  };
  const groups = matchGroups(root, recipe);
  for (const firstRole of ["user", "assistant"] as const) {
    const matched = assignRoles(groups, firstRole);
    if (
      matched.some((t) => t.role === "user" && t.copyButtonEl === user) &&
      matched.some((t) => t.role === "assistant" && t.copyButtonEl === assistant)
    ) {
      return { ...recipe, firstRole };
    }
  }
  return null;
}

type Candidate = { key: HTMLElement; button: HTMLElement };

function candidates(root: HTMLElement, sig: ButtonSignature, sharedBar: boolean): Candidate[] {
  if ("cue" in sig) {
    return Array.from(root.getElementsByTagName(sig.tag))
      .filter((el) => depthRelativeTo(el, root) === sig.depth)
      .filter(eligible)
      .filter(
        (el) =>
          Array.from(controlCues(el)).includes(sig.cue) && findClickableTarget(el, root) === el,
      )
      .map((button) => ({ key: button, button }));
  }

  const bars = new Map<HTMLElement, HTMLElement[]>();
  for (const button of controlsAtPath(root, sig.tagPath)) {
    const bar = ancestorAt(button, sig.barUpLevels);
    const group = bars.get(bar);
    if (group) group.push(button);
    else bars.set(bar, [button]);
  }
  const found: Candidate[] = [];
  for (const [bar, buttons] of bars) {
    const button = buttons[sig.slotIndex];
    if (
      button &&
      Boolean(button.textContent?.trim()) !== sig.iconOnly &&
      controlCues(button).next().done
    ) {
      found.push({ key: sharedBar ? bar : button, button });
    }
  }
  return found;
}

type Group = Partial<Record<TurnRole, HTMLElement>>;

function matchGroups(root: HTMLElement, { userButton, assistantButton }: Recipe) {
  const sharedBar =
    "tagPath" in userButton &&
    "tagPath" in assistantButton &&
    userButton.tagPath === assistantButton.tagPath;
  const groups = new Map<HTMLElement, Group>();
  for (const [role, sig] of [
    ["user", userButton],
    ["assistant", assistantButton],
  ] as const) {
    for (const { key, button } of candidates(root, sig, sharedBar)) {
      const group = groups.get(key) ?? {};
      group[role] = button;
      groups.set(key, group);
    }
  }
  return Array.from(groups)
    .toSorted(([a], [b]) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )
    .map(([, group]) => group);
}

function assignRoles(groups: Group[], firstRole: TurnRole) {
  let next = firstRole;
  return groups.map((group) => {
    const role: TurnRole = group.user && group.assistant ? next : group.user ? "user" : "assistant";
    next = role === "user" ? "assistant" : "user";
    return { role, copyButtonEl: group[role]! };
  });
}

export function validateRecipe(recipe: Recipe, doc: Document = document): ValidationResult {
  const root = doc.querySelector<HTMLElement>(recipe.rootSelector);
  const matched = root ? assignRoles(matchGroups(root, recipe), recipe.firstRole) : [];
  const turns: ResolvedTurn[] = matched.map((item, index) => ({ ...item, index }));
  const userTurns = turns.filter((t) => t.role === "user").length;
  const assistantTurns = turns.length - userTurns;
  return {
    valid: turns.length > 0,
    errors: turns.length
      ? []
      : [
          root
            ? "No matching copy buttons found for this recipe."
            : `Conversation root "${recipe.rootSelector}" not found.`,
        ],
    warnings:
      turns.length >= 2 && (!userTurns || !assistantTurns)
        ? [
            `Only ${userTurns ? "user" : "assistant"} copy buttons were matched across ${turns.length} turns.`,
          ]
        : [],
    turns,
    stats: { totalTurns: turns.length, userTurns, assistantTurns },
  };
}
