import { describe, expect, test } from "bun:test";

import {
  COVER_MAX_HEIGHT,
  COVER_MAX_WIDTH,
  coverInitial,
  coverScale,
  hasPngSignature,
} from "../src/lib/covers.ts";

describe("session cover helpers", () => {
  test("fits a first page inside the cover box whatever its shape", () => {
    const letter = coverScale(612, 792);
    expect(612 * letter).toBe(COVER_MAX_WIDTH);
    expect(792 * letter).toBeLessThan(COVER_MAX_HEIGHT);

    const slide = coverScale(960, 540);
    expect(960 * slide).toBe(COVER_MAX_WIDTH);

    // A receipt-like page is bounded by height, so its cover stays small.
    const tall = coverScale(200, 2_000);
    expect(2_000 * tall).toBe(COVER_MAX_HEIGHT);
    expect(200 * tall).toBeLessThan(COVER_MAX_WIDTH);

    for (const [width, height] of [[0, 792], [612, -1], [Number.NaN, 792], [612, Number.POSITIVE_INFINITY]]) {
      expect(() => coverScale(width!, height!)).toThrow(RangeError);
    }
  });

  test("recognizes a PNG by its signature", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(hasPngSignature(png)).toBe(true);
    expect(hasPngSignature(png.subarray(0, 8))).toBe(false);
    expect(hasPngSignature(new TextEncoder().encode("<svg onload=alert(1)>"))).toBe(false);
    expect(hasPngSignature(new Uint8Array())).toBe(false);
  });

  test("stands in for a missing cover with the document's first character", () => {
    expect(coverInitial("mit6_042js15_textbook2.pdf")).toBe("M");
    expect(coverInitial("category theory.pdf")).toBe("C");
    expect(coverInitial("讲义.pdf")).toBe("讲");
    expect(coverInitial("😀 notes.pdf")).toBe("😀");
    expect(coverInitial("___.pdf")).toBe("U");
  });
});
