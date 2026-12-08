# DumpChat Architecture Spec

## Core principle

DumpChat learns from the controls the user demonstrates. No site config or particular attribute is required. Each site uses the same 2-click learn → cache → export loop:

1. **Probe & cache lookup:** Clicking the DumpChat toolbar action on any AI chat tab injects an on-demand `MAIN`-world page agent, computes a pure structural fingerprint of visible clickable-control tag paths under the conversation root, and looks up cached `Recipe`s for that origin in `chrome.storage.local` (ordered by exact fingerprint match, then most recently used).
2. **Validate before acting:** Any cached recipe is resolved and validated against the live DOM before clicking anything.
3. **2-click learn on miss or layout change:** When no cached recipe validates (new site or site redesign), clicking **Learn & Export** opens a minimal in-page bar:
   - **Step 1/2:** Click a **User** query's Copy button (clicking plain non-clickable text is rejected with a prompt).
   - **Step 2/2:** Click an **Assistant** response's Copy button.
   - A pick may land inside the control or on a wrapper around it. The learner records a copy marker or label and the icon when present, or the glyph alone when unlabeled. It looks for that cue on visible controls of the same tag and depth, not at an exact path or toolbar index. Only controls without a cue use the structural path and slot fallback. Both strategies exclude controls inside `<pre>` or `<code>`.
   - Matches are ordered in the document. When both examples identify the same candidates, roles alternate; the two demonstrated roles must agree with the preview. The picker never needs to fire candidate actions to find them.
   - Every matched control highlights for confirmation. **Save & Export** sends the confirmed recipe to the background worker via the nonce-authenticated bridge before attempting extraction. The worker binds the recipe to the authoritative tab origin and caches it independently of the download.
4. **Native copy only:** Both the picker and cached export activate each control serially and capture clipboard text (`navigator.clipboard.writeText`, `navigator.clipboard.write`, or a populated `copy` event) in the `MAIN` world. A timeout ends the export, identifies the failed turn, and leaves the recipe available for retry. Neither page text nor the current selection is a substitute for clipboard data. Only a complete set of matched turns is downloaded; literal `</turn>` tags in their bodies are escaped.

## Modules

- `entrypoints/lib/types.ts` — Canonical types (`Recipe`, `ButtonSignature`, `ResolvedTurn`, `ValidationResult`, `ExportResult`, `DumpChatPageAgent`, and `SAVE_RECIPE` message contracts).
- `entrypoints/lib/fingerprint.ts` — Pure structural clickable-topology fingerprint, clickable-element detection, shared `resolveRoot`, and tag-path/depth helpers.
- `entrypoints/lib/copy-control.ts` — Pick resolution, local copy cues, and bubbling activation.
- `entrypoints/lib/learner.ts` — `probePage`, `learnRecipeFromCopyButtons`, and `validateRecipe`.
- `entrypoints/lib/extractor.ts` — Serialized `MAIN`-world clipboard capture and all-or-nothing export.
- `entrypoints/lib/markdown.ts` — `<turn>` serialization, filename formatting, and `triggerDownload`.
- `entrypoints/lib/cache.ts` — `browser.storage.local` recipe cache with strict `isValidRecipe` validation.
- `entrypoints/popup/` — Toolbar popup (`activeTab` + `scripting` + `storage`, works on any site).
- `entrypoints/page-agent.ts` — On-demand `MAIN`-world script for probing, validation, export/download, and the 2-click learner with live highlight preview.
- `entrypoints/picker-bridge.ts` & `entrypoints/background.ts` — Nonce-verified bridge + origin-bound storage persistence for learned recipes.
