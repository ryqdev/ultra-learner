import { describe, expect, test } from "bun:test";

import {
  PAGES_RAIL_OVERLAY_MAX_WIDTH,
  pagesRailStartsOpen,
  recentsStripStartsExpanded,
} from "../src/lib/layout.ts";

describe("reader layout helpers", () => {
  test("starts the Pages rail open only where it has a column of its own", () => {
    expect(pagesRailStartsOpen(1_440)).toBe(true);
    expect(pagesRailStartsOpen(PAGES_RAIL_OVERLAY_MAX_WIDTH + 1)).toBe(true);
    expect(pagesRailStartsOpen(PAGES_RAIL_OVERLAY_MAX_WIDTH)).toBe(false);
    expect(pagesRailStartsOpen(390)).toBe(false);
  });

  test("shows the Recents strip's names only after the learner chose to", () => {
    expect(recentsStripStartsExpanded("expanded")).toBe(true);
    for (const stored of [null, "collapsed", "", "true", "EXPANDED"]) {
      expect(recentsStripStartsExpanded(stored)).toBe(false);
    }
  });
});
