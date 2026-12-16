import { describe, expect, test } from "bun:test";

import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampPage,
  clampZoom,
  nextZoom,
  pageAtPosition,
  readingProgress,
  rescaledScrollOffset,
  trailingPageSpace,
  zoomLabel,
  type PageSpan,
} from "../src/lib/reader.ts";

describe("reader state helpers", () => {
  test("keeps requested pages inside the document", () => {
    expect(clampPage(-4, 10)).toBe(1);
    expect(clampPage(4.6, 10)).toBe(5);
    expect(clampPage(99, 10)).toBe(10);
    expect(clampPage(Number.NaN, 10)).toBe(1);
    expect(clampPage(2, 0)).toBe(1);
  });

  test("keeps zoom inside the supported range", () => {
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(nextZoom(1, 1)).toBe(1.1);
    expect(nextZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
    expect(zoomLabel(1.24)).toBe("124%");
  });

  test("reports reading progress using the current page", () => {
    expect(readingProgress(1, 4)).toBe(25);
    expect(readingProgress(3, 4)).toBe(75);
    expect(readingProgress(8, 4)).toBe(100);
    expect(readingProgress(1, 0)).toBe(0);
  });

  test("finds the page at the top of the reading viewport", () => {
    const pages: PageSpan[] = [
      { page: 1, top: 24, height: 100 },
      { page: 2, top: 148, height: 200 },
      { page: 3, top: 372, height: 50 },
    ];

    expect(pageAtPosition(0, pages)?.page).toBe(1);
    expect(pageAtPosition(24, pages)?.page).toBe(1);
    expect(pageAtPosition(123.9, pages)?.page).toBe(1);
    // The point enters the gap after a page; the following page is current.
    expect(pageAtPosition(124, pages)?.page).toBe(2);
    expect(pageAtPosition(140, pages)?.page).toBe(2);
    expect(pageAtPosition(348, pages)?.page).toBe(3);
    expect(pageAtPosition(370, pages)?.page).toBe(3);
    expect(pageAtPosition(422, pages)?.page).toBe(3);
    expect(pageAtPosition(1_000, pages)?.page).toBe(3);
    expect(pageAtPosition(0, [])).toBeNull();
  });

  test("reserves enough space below the last page to align its top", () => {
    expect(trailingPageSpace(800, 200, 24)).toBe(576);
    expect(trailingPageSpace(800, 776, 24)).toBe(24);
    expect(trailingPageSpace(800, 1_000, 24)).toBe(24);
    expect(trailingPageSpace(0, 0, 24)).toBe(24);
  });

  test("keeps the reading position when the same page is drawn at another size", () => {
    // 300px down a 1000px page with a 28px margin is 272px into the page.
    expect(rescaledScrollOffset(300, 1000, 1100, 28)).toBeCloseTo(28 + 272 * 1.1);
    expect(rescaledScrollOffset(300, 1000, 500, 28)).toBeCloseTo(28 + 136);
    expect(rescaledScrollOffset(300, 1000, 1000, 28)).toBe(300);
    // Still inside the margin above the page: nothing to rescale.
    expect(rescaledScrollOffset(20, 1000, 2000, 28)).toBe(20);
    expect(rescaledScrollOffset(0, 1000, 2000)).toBe(0);
    expect(rescaledScrollOffset(300, 0, 1100)).toBe(0);
    expect(rescaledScrollOffset(Number.NaN, 1000, 1100)).toBe(0);
  });
});
