# Agent Note: Legible reader strip

Status: implemented

## Problem

The two controls at the leading edge of the reading strip did not say what they did. Library was an open-book glyph, and the Pages toggle was a framed list that read as a document. Neither showed state, so with the rail open the toggle looked the same as with it closed.

The strip also lost its right edge to the scrollbar. It was a sticky child of the reading scroll container, so that container's vertical scrollbar ran the full height of the reader, including the strip's row. On platforms with classic scrollbars the strip stopped short of the window edge. A stage-colored notch, with the scroll thumb at its top, sat beside the theme control.

## Decision

- The Library control shows a back chevron and the word "Library". Its accessible name is "Back to Library".
- The Pages toggle uses a sidebar glyph: a frame with a panel at its left. It declares `aria-controls` for the rail and reports `aria-expanded`. While the rail is open, the button shows as pressed and the glyph's panel fills in. Its tooltip names the next action: "Show page thumbnails" or "Hide page thumbnails". `PdfReaderController` changes the rail's visibility in one method, which updates the rail and the toggle together.
- The toolbar stays a DOM child of `.reader-scroll`, so the [continuous-scrolling decision's](2026-12-16-continuous-pdf-scrolling.md) Vimium target is kept. It is now absolutely positioned against `.reader-main`, which reserves the strip's height with top padding. `.reader-scroll` is unpositioned, so the toolbar's containing block lies outside the scroll container: the container neither clips nor scrolls it. The scroll container, and its scrollbar, begin below a strip that spans the reader's full width.
- The top of the scroll container is the reading line, so the controller no longer offsets page positions by the toolbar's height.
- The strip is opaque, since nothing scrolls beneath it to show through.

## Alternatives considered

**Replace the glyphs and keep Library icon-only.** A house or an arrow is still a picture to interpret, and the control's purpose is one destination with a name. The label adds about fifty pixels, which fits even in the 320-pixel layout.

**Offset the scrollbar track with `::-webkit-scrollbar-track` margins.** Chromium ignores `::-webkit-scrollbar` styles once the standard `scrollbar-width` and `scrollbar-color` are set, so the reader would need two scrollbar styling systems. Firefox would keep the old scrollbar, and the gutter beside the strip would still need painting to match it.

**Move the toolbar out of the scroll container.** This fixes the scrollbar directly, but a click on a toolbar control would then leave Vimium with no scrollable ancestor, which is the problem the continuous-scrolling decision placed the toolbar inside the container to avoid.

## Consequences

- The mouse wheel and touch scrolling no longer scroll the document when they start over the strip, because the strip lies outside the scroll container's box. Scrolling over the page stage and the rail works as before, and so do Vimium's scroll commands after a toolbar click.
- `.reader-scroll` must stay unpositioned and free of properties that create a containing block for absolute descendants, such as `transform`, `filter`, or `contain`. Otherwise the toolbar would scroll with the pages again.
- With classic scrollbars, the strip's centered page and zoom group is centered on the full reader width, which can put it half a scrollbar's width right of the page's center.
- The strip's translucent blur from the [refined visual system](2026-11-27-refined-visual-system.md) is gone.
