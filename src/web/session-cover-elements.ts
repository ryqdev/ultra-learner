import { coverInitial } from "../lib/covers.ts";
import type { SessionSummary } from "../lib/sessions.ts";
import { sessionCoverUrl } from "./session-history.ts";

/**
 * The covers one list of saved PDFs shows. Each is the document's initial,
 * with its stored first-page image over it once that has loaded. A list
 * rebuilds its rows on every change but keeps each session's image, so a
 * cover already shown never blinks. Every list needs its own instance,
 * because an image element can sit in only one place.
 */
export class SessionCoverElements {
  private readonly images = new Map<string, HTMLImageElement>();

  /** Forget the images of sessions that are no longer listed. */
  public retain(sessions: readonly SessionSummary[]): void {
    for (const id of this.images.keys()) {
      if (!sessions.some((session) => session.id === id)) this.images.delete(id);
    }
  }

  public cover(session: SessionSummary): HTMLSpanElement {
    const cover = document.createElement("span");
    cover.className = "session-cover";
    cover.setAttribute("aria-hidden", "true");
    cover.textContent = coverInitial(session.filename);
    const image = this.image(session);
    if (image) cover.append(image);
    return cover;
  }

  private image(session: SessionSummary): HTMLImageElement | null {
    if (!session.hasCover) return null;
    const stored = this.images.get(session.id);
    if (stored) return stored;

    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "async";
    image.draggable = false;
    image.addEventListener("load", () => image.classList.add("is-loaded"), { once: true });
    // A cover that cannot be shown leaves the initial beneath it in view.
    image.addEventListener("error", () => {
      image.hidden = true;
    }, { once: true });
    image.src = sessionCoverUrl(session);
    this.images.set(session.id, image);
    return image;
  }
}
