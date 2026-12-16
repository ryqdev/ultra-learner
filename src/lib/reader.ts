export const MIN_ZOOM = 0.6;
export const MAX_ZOOM = 2;
export const ZOOM_STEP = 0.1;

/** A page's vertical extent in the continuous reader's scroll coordinates. */
export interface PageSpan {
  page: number;
  top: number;
  height: number;
}

/**
 * Return the page whose top is nearest at or after a point in scroll
 * coordinates. The reader calls this with the top of the visible reading area;
 * gaps between pages resolve to the following page, and points below the
 * document resolve to its last page.
 */
export function pageAtPosition<T extends PageSpan>(position: number, pages: readonly T[]): T | null {
  if (pages.length === 0) return null;
  for (const page of pages) {
    if (position < page.top + page.height) return page;
  }
  return pages[pages.length - 1]!;
}

/**
 * Space below the final page needed to bring its top under the sticky reader
 * controls, so the last page can become current even when it is shorter than
 * the viewport.
 */
export function trailingPageSpace(viewportHeight: number, pageHeight: number, gap: number): number {
  const safeGap = Number.isFinite(gap) ? Math.max(gap, 0) : 0;
  const safeViewportHeight = Number.isFinite(viewportHeight) ? Math.max(viewportHeight, 0) : 0;
  const safePageHeight = Number.isFinite(pageHeight) ? Math.max(pageHeight, 0) : 0;
  return Math.max(safeGap, safeViewportHeight - safePageHeight - safeGap);
}

/**
 * Carry a scroll offset over to the same page drawn at another size, so the
 * content at the viewport edge stays put. `leadingSpace` is the fixed margin
 * before the page, which does not scale with it.
 */
export function rescaledScrollOffset(
  offset: number,
  previousSize: number,
  nextSize: number,
  leadingSpace = 0,
): number {
  if (!Number.isFinite(offset) || !(previousSize > 0) || !(nextSize > 0)) return 0;
  const intoPage = offset - leadingSpace;
  if (intoPage <= 0) return Math.max(offset, 0);
  return leadingSpace + intoPage * (nextSize / previousSize);
}

export function clampPage(page: number, pageCount: number): number {
  if (pageCount < 1) return 1;
  const safePage = Number.isFinite(page) ? page : 1;
  return Math.min(Math.max(Math.round(safePage), 1), pageCount);
}

export function clampZoom(zoom: number): number {
  const safeZoom = Number.isFinite(zoom) ? zoom : 1;
  return Math.min(Math.max(safeZoom, MIN_ZOOM), MAX_ZOOM);
}

export function nextZoom(current: number, direction: -1 | 1): number {
  return Number(clampZoom(current + direction * ZOOM_STEP).toFixed(2));
}

export function zoomLabel(zoom: number): string {
  return `${Math.round(clampZoom(zoom) * 100)}%`;
}

export function readingProgress(page: number, pageCount: number): number {
  if (pageCount < 1) return 0;
  return Math.round((clampPage(page, pageCount) / pageCount) * 100);
}
