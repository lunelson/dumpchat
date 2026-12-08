# DumpChat (WXT)

`DumpChat` is a Chromium MV3 browser extension (Brave, Chrome, Edge, Arc) built with [WXT](https://wxt.dev) that exports AI chat conversations from **any site** to Markdown with XML-style `<turn>` markers.

Teach it by pointing to one user Copy control and one assistant Copy control. It looks for the same icon and copy marker (such as a title or data attribute) elsewhere at the demonstrated depth, without a site-specific selector. When neither the icon nor a label distinguishes the action, it uses the demonstrated toolbar position instead. The recipe stays in local browser storage.

## How it works

1. Open any AI chat conversation and click the **DumpChat** toolbar icon.
2. **First time on a site (or after a site redesign):** click **Learn & Export**.
   - Click a **User** query's Copy button (blue highlight).
   - Click an **Assistant** response's Copy button (green highlight).
   - All matched user and assistant copy buttons across the entire thread light up on the page for visual verification.
   - Click **Save & Export** to keep the layout recipe in `chrome.storage.local` and export the conversation.
3. **Every time after:** click the **DumpChat** toolbar icon → **Export Markdown** for instant 1-click export.
4. **Each turn comes from its own Copy button.** If a matched button produces no capturable text, DumpChat identifies the turn and stops without downloading a partial transcript. Choose **Retry Export** to use the same recipe. DumpChat never substitutes surrounding page text. Literal `</turn>` tags inside copied content are escaped.

## Permissions

- `activeTab` & `scripting` — inject the on-demand page agent only when you click the toolbar icon (no always-on content scripts, no host permissions).
- `storage` — cache learned layout recipes per origin in `chrome.storage.local`.

## Setup & Dev Install (Brave / Chrome)

1. Install dependencies and build:
   ```bash
   pnpm install
   pnpm run build:chrome
   ```
2. Open `brave://extensions` or `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select `.output/chrome-mv3`.

## Commands

- `pnpm run build:chrome` — build unpacked Chromium MV3 extension to `.output/chrome-mv3/`
- `pnpm run zip:chrome` — build and zip Chrome extension
- `pnpm test` — run Vitest suite (`entrypoints/lib/dumpchat.test.ts`)
- `pnpm run typecheck` — run `tsc --noEmit`
- `pnpm exec vp lint .` — lint all source files
- `pnpm run format:check` — check formatting

## Architecture

See [`docs/SPEC.md`](docs/SPEC.md).

- `entrypoints/popup/` — Toolbar popup UI (`index.html`, `main.ts`, `style.css`)
- `entrypoints/page-agent.ts` — On-demand `MAIN`-world script (probe, validate, export/download, 2-click learner overlay)
- `entrypoints/picker-bridge.ts` — Nonce-authenticated `ISOLATED`-world bridge forwarding learned recipes to the service worker
- `entrypoints/background.ts` — Validates and saves recipes under the authoritative tab origin
- `entrypoints/lib/` — Copy control discovery and activation (`copy-control.ts`), recipe learning and matching (`learner.ts`), extraction, Markdown serialization, and recipe storage
