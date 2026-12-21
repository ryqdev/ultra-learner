/**
 * The widest viewport at which the Pages rail lies over the page instead of
 * taking a column of its own. `public/styles.css` switches the rail at the same width.
 */
export const PAGES_RAIL_OVERLAY_MAX_WIDTH = 1180;

/** The Pages rail starts open only where opening it cannot cover the page. */
export function pagesRailStartsOpen(viewportWidth: number): boolean {
  return viewportWidth > PAGES_RAIL_OVERLAY_MAX_WIDTH;
}

/** Where the reader remembers whether its Recents strip shows names beside the covers. */
export const RECENTS_STRIP_STORAGE_KEY = "ultra-learner.recents-strip";

/** The strip shows covers alone until the learner expands it, which keeps the page wide. */
export function recentsStripStartsExpanded(stored: string | null): boolean {
  return stored === "expanded";
}
