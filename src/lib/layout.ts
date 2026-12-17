/**
 * The widest viewport at which the Pages rail lies over the page instead of
 * taking a column of its own. `public/styles.css` switches the rail at the same width.
 */
export const PAGES_RAIL_OVERLAY_MAX_WIDTH = 1180;

/** The Pages rail starts open only where opening it cannot cover the page. */
export function pagesRailStartsOpen(viewportWidth: number): boolean {
  return viewportWidth > PAGES_RAIL_OVERLAY_MAX_WIDTH;
}
