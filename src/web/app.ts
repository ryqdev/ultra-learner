import { requiredElement } from "./dom.ts";
import { PdfCoverPainter } from "./pdf-cover.ts";
import { PdfReaderController } from "./pdf-reader.ts";
import { RecentsStrip } from "./recents-strip.ts";
import { SessionCoverElements } from "./session-cover-elements.ts";
import { SessionCoverQueue } from "./session-covers.ts";
import { configureSessionDeleteDialog } from "./session-delete-dialog.ts";
import {
  deleteSession,
  listSessions,
  loadSessionPdf,
  saveSession,
  saveSessionProgress,
  sessionMeta,
} from "./session-history.ts";
import { THEME_STORAGE_KEY } from "../lib/theme.ts";
import type { SessionSummary } from "../lib/sessions.ts";

const appShell = requiredElement("app-shell");
const appSidebar = requiredElement("app-sidebar");
const appSidebarToggle = requiredElement<HTMLButtonElement>("app-sidebar-toggle");
const appSidebarBackdrop = requiredElement("app-sidebar-backdrop");
const welcomeView = requiredElement("welcome-view");
const readerView = requiredElement("reader-view");
const dropZone = requiredElement("drop-zone");
const fileInput = requiredElement<HTMLInputElement>("file-input");
const chooseButton = requiredElement<HTMLButtonElement>("choose-button");
const errorChooseButton = requiredElement<HTMLButtonElement>("error-choose-button");
// The top bar is hidden while reading, so the reader's own strip carries a second theme control.
const themeButtons = [
  requiredElement<HTMLButtonElement>("theme-button"),
  requiredElement<HTMLButtonElement>("reader-theme-button"),
];
const sidebarToggle = requiredElement<HTMLButtonElement>("sidebar-toggle");
const sidebarClose = requiredElement<HTMLButtonElement>("sidebar-close");
const readerLibrary = requiredElement<HTMLButtonElement>("reader-library");
const toast = requiredElement("toast");
const historyList = requiredElement("history-list");
const historyStatus = requiredElement("history-status");
const sessionDeleteDialog = requiredElement<HTMLDialogElement>("session-delete-dialog");
const sessionDeleteFilename = requiredElement("session-delete-filename");
const sessionDeleteCancel = requiredElement<HTMLButtonElement>("session-delete-cancel");
const sessionDeleteConfirm = requiredElement<HTMLButtonElement>("session-delete-confirm");
const themeColor = document.querySelector('meta[name="theme-color"]');
const historyCovers = new SessionCoverElements();

let toastTimer: number | undefined;
let progressTimer: number | undefined;
// The newest reading-position write, so history is not re-read while it is still in flight.
let progressSave: Promise<void> = Promise.resolve();
// Position writes are not awaited, so they are numbered for the server to apply in order.
// Not crypto.randomUUID: it is unavailable when the reader is opened through a plain-HTTP host name.
const progressWriter = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
let progressSequence = 0;
let sessions: SessionSummary[] = [];
let openingSessionId: string | null = null;
let deletingSessionId: string | null = null;
let activeSessionId: string | null = null;
// Advances whenever the reader is pointed at something else, so work that
// finishes late can tell it no longer describes the document on screen.
let documentToken = 0;

function showToast(message: string): void {
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

function isCompactSidebar(): boolean {
  return window.matchMedia("(max-width: 900px)").matches;
}

function setMobileSidebarOpen(open: boolean): void {
  const compact = isCompactSidebar();
  const shouldOpen = open && compact;
  appShell.classList.toggle("sidebar-open", shouldOpen);
  appSidebarToggle.setAttribute("aria-expanded", String(shouldOpen));
  appSidebarToggle.setAttribute("aria-label", shouldOpen ? "Close workspace navigation" : "Open workspace navigation");
  appSidebarToggle.title = shouldOpen ? "Close workspace navigation" : "Open workspace navigation";
  appSidebarBackdrop.hidden = !shouldOpen;
  appSidebar.inert = compact && !shouldOpen;
  if (compact) {
    appSidebar.setAttribute("aria-hidden", String(!shouldOpen));
  } else {
    appSidebar.removeAttribute("aria-hidden");
  }
  document.body.classList.toggle("sidebar-drawer-open", shouldOpen);
}

const reader = new PdfReaderController(
  {
    readerView,
    readerScroller: requiredElement("reader-scroll"),
    pagesToggle: sidebarToggle,
    readerLoading: requiredElement("reader-loading"),
    loadingDetail: requiredElement("loading-detail"),
    readerError: requiredElement("reader-error"),
    errorMessage: requiredElement("error-message"),
    pageStack: requiredElement("page-stack"),
    thumbnailList: requiredElement("thumbnail-list"),
    documentTitle: requiredElement("document-title"),
    pageInput: requiredElement<HTMLInputElement>("page-input"),
    pageCount: requiredElement("page-count"),
    zoomOut: requiredElement<HTMLButtonElement>("zoom-out"),
    zoomIn: requiredElement<HTMLButtonElement>("zoom-in"),
    zoomValue: requiredElement("zoom-value"),
    fitButton: requiredElement<HTMLButtonElement>("fit-button"),
    progressLabel: requiredElement("progress-label"),
  },
  {
    onFileAccepted: showReader,
    onPageShown: scheduleProgressSave,
    onToast: showToast,
  },
);

/** Store the open session's page if it moved since it was last stored. */
function saveProgressNow(): void {
  window.clearTimeout(progressTimer);
  progressTimer = undefined;
  const session = sessions.find((candidate) => candidate.id === activeSessionId);
  if (!session || !reader.documentLoaded || (session.lastPage ?? 1) === reader.page) return;
  session.lastPage = reader.page;
  // The position is a convenience; a failed save must never interrupt reading.
  progressSequence += 1;
  progressSave = saveSessionProgress(session.id, {
    page: reader.page,
    order: { writer: progressWriter, sequence: progressSequence, recordedAt: Date.now() },
  }).catch(() => undefined);
}

/** Wait for page changes to settle so scrolling through a document writes once. */
function scheduleProgressSave(): void {
  window.clearTimeout(progressTimer);
  progressTimer = window.setTimeout(saveProgressNow, 400);
}

function showWelcome(): void {
  saveProgressNow();
  documentToken += 1;
  reader.reset();
  fileInput.value = "";
  activeSessionId = null;
  appShell.classList.remove("is-reading");
  welcomeView.hidden = false;
  readerView.hidden = true;
  setMobileSidebarOpen(false);
  document.title = "Ultra Learner — PDF Reader";
  void refreshHistory();
}

function historyItem(session: SessionSummary): HTMLElement {
  const item = document.createElement("div");
  item.className = "history-item";
  if (openingSessionId !== null || deletingSessionId !== null) item.classList.add("is-busy");
  if (activeSessionId === session.id) {
    item.classList.add("is-active");
  }

  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "history-item-open";
  openButton.dataset.sessionOpen = session.id;
  openButton.disabled = openingSessionId !== null || deletingSessionId !== null;
  openButton.setAttribute("aria-label", `Open ${session.filename}`);
  // A long name is cut short in the list.
  openButton.title = session.filename;
  if (activeSessionId === session.id) openButton.setAttribute("aria-current", "page");

  const copy = document.createElement("span");
  copy.className = "history-item-copy";
  const filename = document.createElement("strong");
  filename.textContent = session.filename;
  const metadata = document.createElement("span");
  metadata.textContent = openingSessionId === session.id
    ? "Opening local session…"
    : deletingSessionId === session.id
      ? "Deleting local session…"
      : sessionMeta(session);
  copy.append(filename, metadata);
  openButton.append(historyCovers.cover(session), copy);

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "history-item-delete";
  deleteButton.dataset.sessionDelete = session.id;
  deleteButton.disabled = openingSessionId !== null || deletingSessionId !== null;
  deleteButton.setAttribute("aria-label", `Delete ${session.filename}`);
  deleteButton.title = `Delete ${session.filename}`;
  deleteButton.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 6h11m-7.5 3v5m4-5v5M6 6l.7 10h6.6L14 6M8 6V3.8h4V6"/></svg>';

  item.append(openButton, deleteButton);
  return item;
}

const recentsStrip = new RecentsStrip(
  {
    strip: requiredElement("recents-strip"),
    toggle: requiredElement<HTMLButtonElement>("recents-strip-toggle"),
    list: requiredElement("recents-strip-list"),
    openFile: requiredElement<HTMLButtonElement>("recents-strip-open"),
  },
  {
    onOpenSession: (session) => void openSession(session),
    onOpenFile: chooseFile,
    onResized: refreshReaderLayout,
  },
);

const sessionCovers = new SessionCoverQueue(new PdfCoverPainter(), (sessionId) => {
  const session = sessions.find((candidate) => candidate.id === sessionId);
  if (!session) return;
  session.hasCover = true;
  renderHistory();
});

function renderHistory(): void {
  historyCovers.retain(sessions);
  historyList.replaceChildren(...sessions.map(historyItem));
  historyStatus.classList.remove("is-error");
  historyStatus.textContent = sessions.length === 0 ? "PDFs you open will appear here." : "";
  historyStatus.hidden = sessions.length > 0;
  recentsStrip.render({
    sessions,
    activeSessionId,
    openingSessionId,
    busy: openingSessionId !== null || deletingSessionId !== null,
  });
  sessionCovers.request(sessions);
}

async function refreshHistory(): Promise<void> {
  historyStatus.classList.remove("is-error");
  if (sessions.length === 0) {
    historyStatus.textContent = "Loading previous sessions…";
    historyStatus.hidden = false;
  }
  try {
    await progressSave;
    sessions = await listSessions();
    renderHistory();
  } catch (error) {
    historyList.replaceChildren();
    historyStatus.hidden = false;
    historyStatus.classList.add("is-error");
    historyStatus.textContent = error instanceof Error ? error.message : "Unable to load your PDF history.";
  }
}

async function openSession(session: SessionSummary): Promise<void> {
  if (openingSessionId || deletingSessionId) return;
  saveProgressNow();
  const token = ++documentToken;
  activeSessionId = null;
  openingSessionId = session.id;
  renderHistory();
  try {
    const data = await loadSessionPdf(session);
    if (token !== documentToken) return;
    showReader();
    const loaded = await reader.loadPdf(data, session.filename, session.lastPage);
    if (loaded && token === documentToken) {
      activeSessionId = session.id;
      // A page turned while the document was still opening had no session to be saved against.
      scheduleProgressSave();
    }
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Unable to open this PDF session.");
    await refreshHistory();
  } finally {
    openingSessionId = null;
    renderHistory();
  }
}

async function removeSession(session: SessionSummary): Promise<void> {
  if (openingSessionId || deletingSessionId) return;
  deletingSessionId = session.id;
  renderHistory();
  try {
    await deleteSession(session);
    sessions = sessions.filter((candidate) => candidate.id !== session.id);
    if (activeSessionId === session.id) {
      showWelcome();
    } else {
      renderHistory();
    }
    showToast(`Deleted ${session.filename} from local history.`);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Unable to delete this PDF session.");
    await refreshHistory();
  } finally {
    deletingSessionId = null;
    renderHistory();
  }
}

const openSessionDeleteDialog = configureSessionDeleteDialog({
  dialog: sessionDeleteDialog,
  filename: sessionDeleteFilename,
  cancelButton: sessionDeleteCancel,
  confirmButton: sessionDeleteConfirm,
}, (session) => void removeSession(session));

function requestSessionDeletion(session: SessionSummary): void {
  if (openingSessionId || deletingSessionId) return;
  openSessionDeleteDialog(session);
}

sessionDeleteDialog.addEventListener("click", (event) => {
  if (event.target === sessionDeleteDialog) sessionDeleteDialog.close("cancel");
});

historyList.addEventListener("click", (event) => {
  const element = event.target instanceof Element ? event.target : null;
  const deleteTarget = element?.closest<HTMLButtonElement>("[data-session-delete]");
  if (deleteTarget) {
    const session = sessions.find((candidate) => candidate.id === deleteTarget.dataset.sessionDelete);
    if (session) requestSessionDeletion(session);
    return;
  }

  const target = element?.closest<HTMLButtonElement>("[data-session-open]");
  if (!target) return;
  const session = sessions.find((candidate) => candidate.id === target.dataset.sessionOpen);
  if (session) {
    setMobileSidebarOpen(false);
    void openSession(session);
  }
});

async function openUploadedFile(file: File): Promise<void> {
  saveProgressNow();
  const token = ++documentToken;
  activeSessionId = null;
  renderHistory();
  // Only a file the reader accepted may name the view; a rejected one just gets its toast.
  if (!await reader.openFile(file)) return;

  try {
    // If this file is already in history, its position must be on disk before the server reports it.
    await progressSave;
    const session = await saveSession(file);
    // The server answers with the stored session when this exact PDF is already in history.
    const alreadyStored = sessions.some((candidate) => candidate.id === session.id);
    sessions = alreadyStored
      ? sessions.map((candidate) => candidate.id === session.id ? session : candidate)
      : [session, ...sessions];
    // The upload can outlast the document: only claim the reader if it still shows this file.
    if (token === documentToken) {
      activeSessionId = session.id;
      // A document already in history resumes where it was left, unless the learner has moved on.
      if (session.lastPage && reader.page === 1) void reader.goToPage(session.lastPage);
      scheduleProgressSave();
    }
    renderHistory();
    showToast(alreadyStored ? "This PDF is already in your local history." : "PDF saved to your local history.");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Unable to save this PDF to your history.");
  }
}

function showReader(): void {
  appShell.classList.add("is-reading");
  welcomeView.hidden = true;
  readerView.hidden = false;
  setMobileSidebarOpen(false);
  reader.showReader();
}

function chooseFile(): void {
  fileInput.value = "";
  fileInput.click();
}

chooseButton.addEventListener("click", chooseFile);
errorChooseButton.addEventListener("click", chooseFile);
appSidebarToggle.addEventListener("click", () => {
  const open = appShell.classList.contains("sidebar-open");
  setMobileSidebarOpen(!open);
});
appSidebarBackdrop.addEventListener("click", () => setMobileSidebarOpen(false));
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) {
    void openUploadedFile(file);
  }
});

for (const eventName of ["dragenter", "dragover"] as const) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("is-dragging");
  });
}

for (const eventName of ["dragleave", "drop"] as const) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("is-dragging");
  });
}

dropZone.addEventListener("drop", (event) => {
  const file = event.dataTransfer?.files[0];
  if (file) {
    void openUploadedFile(file);
  }
});

function refreshReaderLayout(): void {
  window.requestAnimationFrame(() => reader.refreshLayout());
}

sidebarToggle.addEventListener("click", () => {
  reader.toggleSidebar();
  refreshReaderLayout();
});
sidebarClose.addEventListener("click", () => {
  reader.closeSidebar();
  refreshReaderLayout();
});
readerLibrary.addEventListener("click", () => showWelcome());

function showThemeState(isDark: boolean): void {
  for (const button of themeButtons) button.setAttribute("aria-pressed", String(isDark));
  // Browsers that tint their own chrome from this tag would otherwise frame a dark reader in the light color.
  const canvasColor = window.getComputedStyle(document.body).getPropertyValue("--canvas").trim();
  if (canvasColor) themeColor?.setAttribute("content", canvasColor);
}

// The page's inline script has already applied the stored or system theme.
showThemeState(document.body.classList.contains("is-dark"));
for (const button of themeButtons) {
  button.addEventListener("click", () => {
    const isDark = document.body.classList.toggle("is-dark");
    showThemeState(isDark);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, isDark ? "dark" : "light");
    } catch {
      // Without storage the choice still holds until the page is closed.
    }
  });
}

window.addEventListener("keydown", (event) => {
  if (sessionDeleteDialog.open) return;
  if (event.key === "Escape" && appShell.classList.contains("sidebar-open")) {
    setMobileSidebarOpen(false);
    appSidebarToggle.focus();
  }
});

window.addEventListener("resize", () => {
  if (isCompactSidebar()) {
    if (!appShell.classList.contains("sidebar-open")) setMobileSidebarOpen(false);
    return;
  }
  setMobileSidebarOpen(false);
});

window.addEventListener("beforeunload", () => {
  // Destroying the reader forgets the page, so the position has to be sent first.
  saveProgressNow();
  reader.destroy();
});

showWelcome();
