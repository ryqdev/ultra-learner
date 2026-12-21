import { documentTitle } from "./files.ts";

/**
 * The box, in device pixels, a session's first page is drawn into for its
 * cover. Covers show at 28 CSS pixels wide, so this stays sharp at three times
 * that density, and the height bound keeps an unusually tall page small.
 */
export const COVER_MAX_WIDTH = 120;
export const COVER_MAX_HEIGHT = 240;

/** A stored cover is a small PNG; anything larger than this is not one the reader made. */
export const MAXIMUM_COVER_SIZE = 256 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The scale that fits a page, measured at scale 1, inside the cover box. */
export function coverScale(pageWidth: number, pageHeight: number): number {
  if (!(pageWidth > 0) || !(pageHeight > 0) || !Number.isFinite(pageWidth) || !Number.isFinite(pageHeight)) {
    throw new RangeError("A cover needs a page with a positive size.");
  }
  return Math.min(COVER_MAX_WIDTH / pageWidth, COVER_MAX_HEIGHT / pageHeight);
}

export function hasPngSignature(data: Uint8Array): boolean {
  return data.byteLength > PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, index) => data[index] === byte);
}

/** The character shown in place of a cover that has not been drawn or could not be. */
export function coverInitial(filename: string): string {
  const [first = "?"] = Array.from(documentTitle(filename));
  return first.toLocaleUpperCase();
}
