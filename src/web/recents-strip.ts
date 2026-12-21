import { RECENTS_STRIP_STORAGE_KEY, recentsStripStartsExpanded } from "../lib/layout.ts";
import type { SessionSummary } from "../lib/sessions.ts";
import { SessionCoverElements } from "./session-cover-elements.ts";
import { sessionMeta } from "./session-history.ts";

export interface RecentsStripElements {
  strip: HTMLElement;
  toggle: HTMLButtonElement;
  list: HTMLElement;
  openFile: HTMLButtonElement;
}

export interface RecentsStripCallbacks {
  onOpenSession: (session: SessionSummary) => void;
  onOpenFile: () => void;
  /** Called once the strip has finished changing width, so the reader can fit the page again. */
  onResized: () => void;
}

export interface RecentsStripState {
  sessions: readonly SessionSummary[];
  activeSessionId: string | null;
  openingSessionId: string | null;
  /** True while a session is opening or being deleted, when no other one may be chosen. */
  busy: boolean;
}

function storedExpansion(): string | null {
  try {
    return window.localStorage.getItem(RECENTS_STRIP_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeExpansion(expanded: boolean): void {
  try {
    window.localStorage.setItem(RECENTS_STRIP_STORAGE_KEY, expanded ? "expanded" : "collapsed");
  } catch {
    // Without storage the choice still holds until the page is closed.
  }
}

/**
 * The reader's leading strip of saved PDFs, in the order of the Library's
 * Recents. Collapsed, each PDF is its first-page cover; expanded, its name and
 * details follow the cover.
 */
export class RecentsStrip {
  private sessions: readonly SessionSummary[] = [];
  private readonly covers = new SessionCoverElements();

  public constructor(
    private readonly elements: RecentsStripElements,
    callbacks: RecentsStripCallbacks,
  ) {
    this.setExpanded(recentsStripStartsExpanded(storedExpansion()));
    elements.toggle.addEventListener("click", () => {
      const expanded = !elements.strip.classList.contains("is-expanded");
      this.setExpanded(expanded);
      storeExpansion(expanded);
    });
    elements.list.addEventListener("click", (event) => {
      const element = event.target instanceof Element ? event.target : null;
      const target = element?.closest<HTMLButtonElement>("[data-session-id]");
      if (!target || target.getAttribute("aria-current") === "page") return;
      const session = this.sessions.find((candidate) => candidate.id === target.dataset.sessionId);
      if (session) callbacks.onOpenSession(session);
    });
    elements.openFile.addEventListener("click", () => callbacks.onOpenFile());
    elements.strip.addEventListener("transitionend", (event) => {
      if (event.target === elements.strip && event.propertyName === "width") callbacks.onResized();
    });
  }

  public render(state: RecentsStripState): void {
    this.sessions = state.sessions;
    this.covers.retain(state.sessions);
    this.elements.list.classList.toggle("is-busy", state.busy);
    this.elements.list.replaceChildren(...state.sessions.map((session) => this.tab(session, state)));
  }

  private setExpanded(expanded: boolean): void {
    this.elements.strip.classList.toggle("is-expanded", expanded);
    this.elements.toggle.setAttribute("aria-expanded", String(expanded));
    this.elements.toggle.title = expanded ? "Collapse Recents" : "Expand Recents";
  }

  private tab(session: SessionSummary, state: RecentsStripState): HTMLButtonElement {
    const opening = session.id === state.openingSessionId;
    const details = opening ? "Opening…" : sessionMeta(session);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "recents-tab";
    button.dataset.sessionId = session.id;
    button.disabled = state.busy;
    button.setAttribute("aria-label", session.filename);
    // Collapsed, the cover is all that shows, so the name and details live in the tooltip.
    button.title = `${session.filename}\n${details}`;
    if (session.id === state.activeSessionId) button.setAttribute("aria-current", "page");
    button.classList.toggle("is-opening", opening);

    const copy = document.createElement("span");
    copy.className = "recents-tab-copy";
    const name = document.createElement("strong");
    name.textContent = session.filename;
    const meta = document.createElement("span");
    meta.textContent = details;
    copy.append(name, meta);

    button.append(this.covers.cover(session), copy);
    return button;
  }
}
