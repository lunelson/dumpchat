import { RECIPE_SCHEMA_VERSION, type ButtonSignature, type Recipe } from "./types";

const KEY_PREFIX = "dumpchat:recipes:";
const MAX_RECIPES_PER_ORIGIN = 5;

export type StorageAdapter = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
};

function defaultStorageAdapter(): StorageAdapter {
  const local = browser.storage.local;
  return {
    async get(key) {
      const result = await local.get(key);
      return result[key];
    },
    async set(key, value) {
      await local.set({ [key]: value });
    },
    async remove(key) {
      await local.remove(key);
    },
  };
}

function storageKey(origin: string): string {
  return `${KEY_PREFIX}${origin}`;
}

function isValidButtonSignature(value: unknown): value is ButtonSignature {
  if (!value || typeof value !== "object") return false;
  const sig = value as Partial<ButtonSignature>;
  if ("cue" in sig) {
    return (
      typeof sig.cue === "string" &&
      sig.cue.length > 0 &&
      typeof sig.tag === "string" &&
      /^[a-z][\w-]*$/.test(sig.tag) &&
      typeof sig.depth === "number" &&
      Number.isInteger(sig.depth) &&
      sig.depth > 0
    );
  }
  return (
    "tagPath" in sig &&
    typeof sig.tagPath === "string" &&
    /^[a-z][\w-]*( > [a-z][\w-]*)*$/.test(sig.tagPath) &&
    typeof sig.barUpLevels === "number" &&
    Number.isInteger(sig.barUpLevels) &&
    sig.barUpLevels >= 1 &&
    typeof sig.slotIndex === "number" &&
    Number.isInteger(sig.slotIndex) &&
    sig.slotIndex >= 0 &&
    typeof sig.iconOnly === "boolean"
  );
}

export function isValidRecipe(value: unknown): value is Recipe {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<Recipe>;
  return (
    r.version === RECIPE_SCHEMA_VERSION &&
    typeof r.origin === "string" &&
    r.origin.length > 0 &&
    typeof r.fingerprint === "string" &&
    r.fingerprint.length > 0 &&
    typeof r.lastUsedAt === "string" &&
    typeof r.rootSelector === "string" &&
    (r.rootSelector === "main" ||
      r.rootSelector === '[role="main"]' ||
      r.rootSelector === "body") &&
    (r.firstRole === "user" || r.firstRole === "assistant") &&
    isValidButtonSignature(r.userButton) &&
    isValidButtonSignature(r.assistantButton)
  );
}

/**
 * Returns cached recipes for `origin`, prioritized by:
 * 1. Exact structural fingerprint match
 * 2. Most recently used
 */
export async function getCachedRecipes(
  origin: string,
  fingerprint?: string,
  adapter: StorageAdapter = defaultStorageAdapter(),
): Promise<Recipe[]> {
  const raw = await adapter.get(storageKey(origin));
  if (!Array.isArray(raw)) return [];

  const valid = raw.filter(isValidRecipe);
  return valid.toSorted((a, b) => {
    const aExact = fingerprint && a.fingerprint === fingerprint ? 1 : 0;
    const bExact = fingerprint && b.fingerprint === fingerprint ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return b.lastUsedAt.localeCompare(a.lastUsedAt);
  });
}

export async function saveCachedRecipe(
  recipe: Recipe,
  adapter: StorageAdapter = defaultStorageAdapter(),
): Promise<void> {
  const existing = await getCachedRecipes(recipe.origin, undefined, adapter);
  const updated: Recipe = {
    ...recipe,
    version: RECIPE_SCHEMA_VERSION,
    lastUsedAt: new Date().toISOString(),
  };

  const filtered = existing.filter((item) => item.fingerprint !== updated.fingerprint);

  const next = [updated, ...filtered].slice(0, MAX_RECIPES_PER_ORIGIN);
  await adapter.set(storageKey(recipe.origin), next);
}

export async function clearCachedRecipes(
  origin: string,
  adapter: StorageAdapter = defaultStorageAdapter(),
): Promise<void> {
  await adapter.remove(storageKey(origin));
}
