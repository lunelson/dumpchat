import { isValidRecipe, saveCachedRecipe } from "./lib/cache";
import { SAVE_RECIPE_MESSAGE_TYPE, type SaveRecipeRuntimeMessage } from "./lib/types";

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    const msg = message as Partial<SaveRecipeRuntimeMessage> | null;
    if (msg?.type !== SAVE_RECIPE_MESSAGE_TYPE || !isValidRecipe(msg.recipe)) {
      return;
    }

    // Bind the recipe to the authoritative tab origin rather than trusting the page payload.
    const tabUrl = sender.tab?.url;
    if (!tabUrl || !/^https?:\/\//i.test(tabUrl)) return;
    const authoritativeOrigin = new URL(tabUrl).origin;

    void saveCachedRecipe({
      ...msg.recipe,
      origin: authoritativeOrigin,
    });
  });
});
