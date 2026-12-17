# Agent Note: Simplified reader interface

Status: implemented

## Problem

Much of the interface did no work or repeated another control. The AI Guide was the largest part: it configured, tested, and stored model profiles, but no feature used a configured model, and its two server routes forwarded browser-supplied API keys to any HTTP(S) Base URL. Smaller pieces had the same shape. The top-bar title was never visible, because the Library set it empty and reading mode hid the bar. The reading-progress bar sat inside a visually hidden region. The sidebar's only navigation item, Library, pointed at the view it was shown in. The Recents refresh button and session count repeated what opening the Library already did and showed. The desktop collapse mode saved space on a screen that holds one upload card. The Library headline and the Recents row icon and hidden arrow were decoration, and with continuous scrolling the previous/next buttons repeated what scrolling and the page field already do.

## Decision

The interface keeps only controls that act on the learner's documents or reading view.

- The AI Guide is removed: its panel, toolbar trigger, and resize separator, `src/web/chat-panel.ts`, `src/lib/chat.ts`, `src/lib/chat-profiles.ts`, the guide width helpers in `src/lib/layout.ts`, and the `/api/chat/models` and `/api/chat/test` routes with their provider-forwarding path. The reader grid has two columns, the Pages rail and the reading surface. The reading-position route keeps the bounded JSON reader.
- The Library sidebar shows the brand and the Recents list. Its Library button, refresh button, session count, and desktop collapse mode are removed; the compact-screen drawer stays. Recents rows show the filename and metadata without an icon or arrow.
- The Library view drops the headline and the unused top-bar title. A visually hidden `h1` keeps a page heading for assistive technology.
- The reader strip drops the previous/next page buttons and the hidden divider. The page field, the thumbnails, and scrolling move between pages. The screen-reader progress label stays; the invisible progress bar is removed.
- Font tokens used only by the removed headline and model form are removed.

This supersedes the [model-configuration-only guide](2026-08-31-model-configuration-only-guide.md) and the [chat provider profiles](2026-08-27-chat-provider-profiles.md); the Library navigation in the [focused library entry](2026-08-27-focused-library-entry.md); the AI entry point and page buttons of the [focused reader chrome](2026-08-28-focused-reader-chrome.md); the AI Guide default in the [reader panel defaults](2026-08-31-reader-panel-defaults.md); the headline and monospace field type of the [refined visual system](2026-11-27-refined-visual-system.md); and the model-route requirements of [single-user self-hosting](2026-09-28-single-user-self-hosting.md).

## Alternatives considered

**Keep the AI Guide for a future model-backed feature.** The configuration-only decision kept it so such a feature would not have to rebuild setup. No feature has used it since, the learning workflow it would serve is still undecided, and the form, the browser-stored API keys, and the key-forwarding routes were the largest share of both the interface and the server's outbound surface. A future feature can recover the code from history or shape setup around its own needs.

**Move the controls into a settings or overflow menu.** This keeps every capability but adds a menu, and the moved controls would still be unused or redundant.

**Keep the previous/next buttons for pointer users.** They step one page per click, but the page field jumps directly, the thumbnails show every page, and scrolling crosses pages in the continuous reader, so the buttons duplicated three existing routes.

## Consequences

- The Library shows the brand, Recents, the theme control, and the upload card. The reading strip holds Library, Pages, the page field and count, zoom, fit, and theme.
- The server makes no outbound requests and receives no API keys. Self-hosting gateways no longer need to pass an `Authorization` header or wait for a model provider.
- Profiles saved before this change remain in browser storage under `ultra-learner.chat-profiles`, including their API keys. Nothing reads or removes them; a learner who wants them gone clears the site's storage.
- Recents reloads whenever the Library opens. A document uploaded from another tab or device, or a history load that failed, appears after returning to the Library or reloading the page.
- The desktop sidebar always takes its full width in the Library view.
- Passing mentions of the AI Guide, its routes, the previous/next buttons, or the collapsed sidebar in earlier notes now describe history rather than shipped code.
