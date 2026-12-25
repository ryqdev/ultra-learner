# Agent Note: Clicked node outlives its released page

Status: implemented

## Problem

[Continuous scrolling](2026-12-16-continuous-pdf-scrolling.md) leaves keyboard scrolling to the browser and to extensions such as Vimium, and releases the canvas, text layer, and annotation layer of pages far from the reading position. Vimium remembers the last node the learner clicked and, on every scroll command, walks up from that node to the nearest scrollable ancestor. It never picks a new node on its own. When it reaches a node without a parent it falls back to the document, which does not scroll in this layout.

A learner who clicked a page and pressed `G` or `gg` therefore moved once and then lost keyboard scrolling: the jump released the clicked page, the clicked text span left the document, and every later command resolved to the unscrollable document. Any other way of releasing the clicked page, including a long `j` scroll or a relayout after a window resize, had the same result. Keyboard focus was lost at the same moment because the focused text layer was removed with the page.

## Decision

The reader records the target of the latest click anywhere in the document. When a page is released while that target is inside its surface, the surface is not removed. It is reduced to the chain of elements from the surface down to the clicked node, emptied of text, and left in its page frame as an inert shell: absolutely positioned over the frame, transparent, clipped, and ignoring pointer input. A node on the chain that the PDF.js text layer teardown already detached is joined again; nodes that are still attached are never moved, so a focused text layer keeps focus.

At most one shell exists. It is removed when the learner clicks anywhere outside it, because the extension's target has then moved, and it disappears with the page frames when another document opens. A redrawn page places its new surface above the shell.

The chain logic lives in `src/lib/activation.ts` against a minimal node interface so it is tested without a browser DOM.

## Alternatives considered

**Dispatch a synthetic `DOMActivate` on the scroller.** Vimium currently accepts untrusted `DOMActivate` events in Chrome, so this would re-point its target with a few lines. It depends on a deprecated event, on an extension not filtering untrusted events, and on a different event (`click`) in Firefox, where a synthetic click would also run page handlers.

**Never release the clicked page.** This keeps the node attached during scrolling but not across a relayout, which must replace every surface at the new scale, and it pins a full-size canvas for as long as the learner does not click elsewhere.

**Render pages inside shadow roots so clicks retarget to the stable page frame.** Event retargeting would hide the released nodes from the extension, but text selection across pages and the PDF.js layer styles both assume one light-DOM tree.

**Make the document the scroll container.** The extension's fallback target would then scroll. The continuous-scrolling decision already declined this because it replaces the settled reader layout.

## Consequences

- After a click on a page, extension scroll commands keep reaching the reading container however far the learner jumps and across relayouts such as a window resize.
- One released page can hold a few empty elements until the next click. They carry no text, so selection, find-in-page, and assistive technology do not see stale content.
- The behavior relies on an extension resolving its scroll target through the clicked node's ancestors. An extension that only accepts a visible or non-empty node would need a different remedy.
- Opening another document still discards the clicked node with its page frames, so the first scroll in a new document may need a click, as the continuous-scrolling note records.
