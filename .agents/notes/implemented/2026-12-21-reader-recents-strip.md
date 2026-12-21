# Agent Note: Reader Recents strip with first-page covers

Status: implemented

## Problem

Reading mode hid the whole workspace sidebar. To move from one saved PDF to another, a learner went back to the Library, found the document in Recents, and opened it. Opening a new file took the same trip to the Library's upload card. Recents rows showed only names and file details, so a learner had to recognize a document by its filename. A cover would be faster to recognize.

## Decision

- Reading mode has a Recents strip in its first grid column, left of the Pages rail. It lists the Library's sessions in the same order. It is built like a browser's vertical tabs. Collapsed (57 pixels), each session is a cover, an image of the document's first page, and its name and details are in a tooltip. Expanded (248 pixels), the name and details follow the cover. A toggle at the top switches between the two. The choice is stored in `localStorage`, and the strip starts collapsed. The open session is marked as current. Choosing another session opens it. Open a PDF, at the end of the list, opens the file picker.
- The strip is hidden at 760 pixels and below, where the page needs the width. The toolbar's Library control stays.
- A cover is a PNG of page one, drawn within 120 by 240 pixels. The browser draws it, because the server cannot render a PDF. It is stored as `sessions/<id>/cover.png` through `PUT /api/sessions/<id>/cover` and served by `GET` on the same path. The store accepts only a body that starts with the PNG signature and is at most 256 KB. It replaces the cover by rename, in the session's change order, so a cover write and a delete never overlap. Summaries report a stored cover as `hasCover`.
- Whenever history is shown or changes, a queue paints the covers that sessions lack, whether or not they are open. It paints one at a time on a PDF.js worker of its own, which ends when the queue is empty. It tries each session once per page load. PDF.js opens the stored document by URL with streaming and auto-fetch disabled. The document reply now advertises `Accept-Ranges: bytes`, and Bun already answered `Range` requests for files. So a long PDF costs the byte ranges that page one needs, not a full download.
- Until a cover loads, or when there is none, the cover shows the first character of the document's title.
- The Library's Recents shows the same cover before each filename. Both lists build it with one helper and style it with one rule, so a document looks the same wherever it is listed. Each list keeps its own images, because an element can be in only one place.

This supersedes the [focused library entry](2026-08-27-focused-library-entry.md) decision that opening another PDF starts only from the Library. It also extends the [focused reader chrome](2026-08-28-focused-reader-chrome.md): reading mode still hides the workspace sidebar and top bar, but it now shows this strip.

## Alternatives considered

**Show the Library sidebar while reading.** This reuses existing markup, but it takes 260 pixels on every screen. The focused reader chrome hid it to give that room to the page. Collapsed, the strip costs 57 pixels and still identifies each document.

**Draw a cover only when its document is opened in the reader.** The reader already holds the parsed document, so no extra request would be needed. But every PDF already in a library would show only an initial until it was opened again, which defeats a strip meant for switching between documents.

**Download the whole document to draw its cover.** This is simpler than range loading, but a 73 MB scanned book would be downloaded in full for a two-kilobyte image. That cost matters for a self-hosted reader reached over a network.

**Keep covers in browser storage.** This needs no server change. But each browser and device would draw its own covers again. Clearing site data would lose them. Deleting a session would leave its cover behind, because the session directory is the unit that a delete removes.

**Keep the Library's Recents text-only.** The strip alone would then show covers. But the two lists hold the same sessions, and a learner would see a document by its cover in one and only by its name in the other.

**Give each row a close button, as browser tabs have.** Sessions are saved history, not open tabs, so closing one would mean deleting it. Deleting stays in the Library, behind its confirmation.

**Make the new-document control return to the Library.** This matches a browser's new-tab page. But it repeats the toolbar's Library control and adds a step before the file picker.

## Consequences

- On screens wider than 760 pixels, reading mode gives 57 pixels to the strip, or 248 pixels while it is expanded. The reader fits the page again when the strip's width changes.
- The first time history loads after this change, the browser reads part of every saved PDF in the background to draw its cover. After that, each cover is a small file in its session directory. A PDF whose first page cannot be drawn, such as a password-protected one, keeps its initial. It is tried again on the next page load.
- Library rows give 38 pixels of width to the cover, so a long filename is cut short a little sooner.
- The reader has a file entry point again, in the strip; the Library's upload card is no longer the only one.
- The strip shows history as of its last load, like the Library: a document uploaded from another tab appears after returning to the Library or reloading.
- The cover route is a new way for a client to write to a session directory. It is bounded by size and signature and is served as `image/png` with `nosniff`, so a stored cover cannot be read as a page.
