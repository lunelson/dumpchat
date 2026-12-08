import {
  PICKER_MESSAGE_SOURCE,
  SAVE_RECIPE_MESSAGE_TYPE,
  type PickerWindowMessage,
  type SaveRecipeRuntimeMessage,
} from "./lib/types";

declare global {
  interface Window {
    __dumpchatArmBridge?: (nonce: string) => void;
  }
}

let activeHandler: ((event: MessageEvent) => void) | null = null;

function armBridge(expectedNonce: string): void {
  if (activeHandler) {
    window.removeEventListener("message", activeHandler);
    activeHandler = null;
  }

  const handler = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as Partial<PickerWindowMessage> | null;
    if (
      !data ||
      data.source !== PICKER_MESSAGE_SOURCE ||
      data.type !== SAVE_RECIPE_MESSAGE_TYPE ||
      data.nonce !== expectedNonce ||
      !data.recipe
    ) {
      return;
    }

    window.removeEventListener("message", handler);
    activeHandler = null;

    const runtimeMsg: SaveRecipeRuntimeMessage = {
      type: SAVE_RECIPE_MESSAGE_TYPE,
      recipe: data.recipe,
    };
    void browser.runtime.sendMessage(runtimeMsg);
  };

  activeHandler = handler;
  window.addEventListener("message", handler);
}

export default defineUnlistedScript(() => {
  window.__dumpchatArmBridge = armBridge;
});
