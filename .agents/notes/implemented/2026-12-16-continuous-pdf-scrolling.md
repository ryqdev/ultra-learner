# Agent Note: Continuous PDF scrolling with browser-owned keys

Status: implemented

## Problem

The reader rendered one PDF page and owned its `j`/`k` line scroll and `d`/`u` page turns in application code. A browser scrolling extension such as Vimium could scroll the rendered page, but it could not cross into the next page: Vimium commands act on DOM scroll positions, while page turns were application state. Removing only the application key listener would therefore leave a reader that stops at each page edge.

The single-page model also made Vimium's scroll target fragile. Its active target follows the last clicked element, and a page action could move the target outside the reading scroller with no scrollable ancestor. The application needed a scrolling surface where browser-level scrolling naturally spans pages and where the toolbar remains inside the same target.

## Decision

The reader now renders all pages as a vertical stack in one scrolling container. The toolbar is a sticky child of that same container, so clicking a toolbar control leaves the toolbar's scrollable ancestor as the reading container. The later [legible reader strip](2026-12-17-legible-reader-strip.md) decision keeps it a child of the container but positions it above the scrolling area instead of making it sticky.

Page viewports are measured when the document opens and reserved as a correctly sized slot for every page. Main-page canvases, text layers, and annotation layers are created for pages within one viewport of the reading position and released once they are more than two viewports away. This keeps a long document's open and render cost tied to the visible reading area while still giving every page a stable position. A placeholder names pages that are not yet rendered.

The current page is the page at the top of the visible reading area, below the toolbar. The page input, progress label, active thumbnail, and persisted reading position all follow that page. A gap between pages resolves to the following page, and the stack reserves enough space below its last page for that page's top to reach the reading position. Page navigation through the toolbar, the page input, thumbnails, and PDF destinations scrolls to the requested page; a PDF destination also scrolls to its resolved coordinates. Zoom, fit, layout changes, and optional-content changes keep a scroll anchor on the current page instead of returning to the top.

All application-level reader key bindings are removed, including the `j`/`k`/`d`/`u` handling, the 90-millisecond scroll animation, the shortcut helper, the keyboard shortcut hint, and the reader's Escape-to-close-thumbnail handling. The visible thumbnail close control remains. The compact workspace drawer outside the PDF surface still closes on Escape. Browser scrolling, including a Vimium installation, now owns PDF keyboard scrolling; Vimium's default `d`/`u` scroll the viewport by half a screen, and users who want full-page scrolling can remap those commands in Vimium.

This supersedes the one-page rendering model in [the local-first reader decision](2026-08-25-local-first-pdf-reader.md) and the application Vim shortcuts and shortcut hint in [the selectable-text navigation decision](2026-08-26-selectable-pdf-navigation.md).

## Alternatives considered

**Keep one page and let Vimium scroll it.** This would have removed the application shortcuts with little code, but Vimium has no command that turns this application's page. Reaching the next page would require its link-hint mode or a page jump control, so scrolling would stop at every page edge.

**Make the document window the scroll container.** Vimium would then always find the document as its scroll target, including after opening a file. That would require making the full-screen reader a document-scrolling layout with fixed or sticky side panels and overlays across its breakpoints, replacing the settled reader layout. The internal scroller was a smaller change, at the cost that a first Vimium scroll after opening a document may need a click on the PDF to move Vimium's active target into the reading container.

**Integrate PDF.js's full viewer.** It supplies continuous rendering, but it would replace the repository-owned toolbar, text and annotation layers, thumbnails, session integration, and responsive layout instead of extending the existing renderer.

**Keep the application shortcuts and configure Vimium to pass them through.** This preserves the existing single-page behavior but does not meet the goal of removing application-owned Vim key bindings.

## Consequences

- Browser scrolling, wheel input, touch scrolling, and Vimium's scroll commands now move through page boundaries without application key handling.
- Users without a scrolling extension lose the reader's `j`/`k`/`d`/`u` shortcuts, and thumbnail-rail Escape, because those keys are deliberately left to the browser.
- Pages outside the retained window release their canvases and layers; the reserved slots keep their size, so releasing and redrawing a page does not move the reader's position. A page that fails to render keeps an error placeholder instead of replacing the whole document.
- Opening a document reads every page viewport before placing the stack, so the opening cost grows with page count even though canvas rendering stays lazy. A page whose size cannot be read falls back to a neighboring size and reports its own render failure if it remains unavailable.
- The last page can have a large empty tail below it when it is shorter than the viewport. That space exists so the last page can become current and be brought to the top of the reading area.
- The current page advances when the top reading line crosses a page boundary, so the page input and saved position change during a continuous scroll rather than only after explicit page turns.
- The reading container is an internal scroller, and Vimium may need a first click on the PDF after opening a document to activate it. Toolbar clicks keep the reading container as that target; clicking the thumbnail rail or the AI guide directs Vimium to those separate scroll regions.
- Releasing a page would detach a node the learner clicked on it and strand Vimium's target outside the reading container; [the clicked node outlives its released page](2026-12-24-stable-scroll-activation-target.md) to prevent that.
- Continuous-reader helpers cover page lookup at the reading line, trailing-space calculation for the last page, and scroll rescaling across size changes. Browser layout, lazy rendering, page jumps, zoom, and fit remain browser-level behavior.
