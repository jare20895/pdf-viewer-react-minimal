import { describe, expect, it } from "vitest";
import {
  clampPage,
  findMatches,
  fitWidthScale,
  normaliseRotation,
  pageAtScroll,
  rotatedSize,
  stackPages,
  visibleRange,
  zoomIn,
  zoomOut,
  DEFAULT_MAX_SCALE,
  DEFAULT_MIN_SCALE,
} from "./viewport.js";

describe("rotation and fit-to-width", () => {
  it("normalises any quarter turn into 0, 90, 180, or 270", () => {
    expect(normaliseRotation(0)).toBe(0);
    expect(normaliseRotation(450)).toBe(90);
    expect(normaliseRotation(-90)).toBe(270);
    expect(() => normaliseRotation(45.4 * 7)).not.toThrow();
  });

  it("swaps width and height for quarter turns only", () => {
    expect(rotatedSize(600, 800, 90)).toEqual({ width: 800, height: 600 });
    expect(rotatedSize(600, 800, 180)).toEqual({ width: 600, height: 800 });
  });

  it("computes the scale that fills the container width", () => {
    expect(fitWidthScale(900, 600, 800, 0)).toBeCloseTo(1.5);
    expect(fitWidthScale(900, 600, 800, 90)).toBeCloseTo(900 / 800);
    expect(() => fitWidthScale(0, 600, 800, 0)).toThrow();
  });
});

describe("zoom and page clamping", () => {
  it("zooms in and out by 25% steps within the limits", () => {
    expect(zoomIn(1)).toBeCloseTo(1.25);
    expect(zoomOut(1)).toBeCloseTo(0.8);
    expect(zoomIn(DEFAULT_MAX_SCALE)).toBe(DEFAULT_MAX_SCALE);
    expect(zoomOut(DEFAULT_MIN_SCALE)).toBe(DEFAULT_MIN_SCALE);
  });

  it("clamps the current page to the document", () => {
    expect(clampPage(0, 10)).toBe(1);
    expect(clampPage(42, 10)).toBe(10);
    expect(clampPage(3.6, 10)).toBe(4);
    expect(clampPage(1, 0)).toBe(1);
  });
});

describe("lazy page windows", () => {
  const boxes = stackPages([100, 100, 100, 100, 100], 10); // tops 0, 110, 220, 330, 440

  it("stacks pages with a gap", () => {
    expect(boxes[1]).toEqual({ top: 110, height: 100 });
    expect(boxes[4].top).toBe(440);
  });

  it("returns the pages that intersect the viewport, plus overscan", () => {
    // A viewport from 150 to 300 touches pages 2 (110-210) and 3 (220-320).
    expect(visibleRange(boxes, 150, 150, 0)).toEqual({ first: 2, last: 3 });
    expect(visibleRange(boxes, 150, 150, 1)).toEqual({ first: 1, last: 4 });
  });

  it("clamps to the first and last page", () => {
    expect(visibleRange(boxes, 0, 50, 1)).toEqual({ first: 1, last: 2 });
    expect(visibleRange(boxes, 10_000, 50, 1)).toEqual({ first: 4, last: 5 });
    expect(visibleRange([], 0, 100)).toBeNull();
  });

  it("reports the page at the top of the scroll position", () => {
    expect(pageAtScroll(boxes, 0)).toBe(1);
    expect(pageAtScroll(boxes, 225)).toBe(3);
    expect(pageAtScroll(boxes, 9999)).toBe(5);
  });
});

describe("search matching", () => {
  const texts = ["Invoice total due", "Total: 42. TOTAL again", "nothing here"];

  it("finds case-insensitive matches with page numbers", () => {
    const matches = findMatches(texts, "total");
    // "Invoice " is 8 characters; "Total: 42. " is 11, so the second page starts its matches at 0 and 11.
    expect(matches.map((m) => `${m.page}:${m.start}`)).toEqual(["1:8", "2:0", "2:11"]);
  });

  it("respects case when asked", () => {
    expect(findMatches(texts, "TOTAL", true).map((m) => m.page)).toEqual([2]);
  });

  it("returns nothing for an empty query and counts non-overlapping occurrences", () => {
    expect(findMatches(texts, "")).toEqual([]);
    expect(findMatches(["aaaa"], "aa")).toHaveLength(2);
  });

  it("keeps offsets on the original text when lower-casing would change its length", () => {
    // "İ".toLowerCase() is two code units, which used to shift every later offset on the page.
    const text = "İstanbul total";
    const [match] = findMatches([text], "TOTAL");
    expect(text.slice(match.start, match.end)).toBe("total");
    expect(match.start).toBe(9);
  });

  it("treats regular-expression characters in the query literally", () => {
    expect(findMatches(["a.b axb (c)"], ".").map((m) => m.start)).toEqual([1]);
    expect(findMatches(["a.b axb (c)"], "(c)").map((m) => m.start)).toEqual([8]);
  });
});
