/**
 * Pure page geometry and navigation rules. The React component calls these and does no arithmetic of its own,
 * so the rules can be tested without a browser or a PDF.
 */
export type Rotation = 0 | 90 | 180 | 270;
export const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

export const DEFAULT_MIN_SCALE = 0.25;
export const DEFAULT_MAX_SCALE = 5;
const ZOOM_STEP = 1.25;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normaliseRotation(value: number): Rotation {
  const turned = ((Math.round(value / 90) * 90) % 360 + 360) % 360;
  if (!ROTATIONS.includes(turned as Rotation)) throw new Error(`rotation must be 0, 90, 180, or 270, got ${value}`);
  return turned as Rotation;
}

/** Page size after rotation at scale 1. A quarter turn swaps width and height. */
export function rotatedSize(width: number, height: number, rotation: Rotation): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** The scale that makes the page exactly as wide as the container. */
export function fitWidthScale(containerWidth: number, pageWidth: number, pageHeight: number, rotation: Rotation): number {
  if (containerWidth <= 0) throw new Error("container width must be positive");
  const size = rotatedSize(pageWidth, pageHeight, rotation);
  return containerWidth / size.width;
}

export function zoomIn(scale: number, max = DEFAULT_MAX_SCALE): number {
  return clamp(scale * ZOOM_STEP, DEFAULT_MIN_SCALE, max);
}

export function zoomOut(scale: number, min = DEFAULT_MIN_SCALE): number {
  return clamp(scale / ZOOM_STEP, min, DEFAULT_MAX_SCALE);
}

export function clampPage(page: number, total: number): number {
  if (total < 1) return 1;
  return clamp(Math.round(page), 1, total);
}

export interface PageBox {
  top: number;
  height: number;
}

/** Stack the page boxes vertically with `gap` between them. Returns each page's top and height. */
export function stackPages(heights: number[], gap: number): PageBox[] {
  let top = 0;
  return heights.map((height) => {
    const box = { top, height };
    top += height + gap;
    return box;
  });
}

/** 1-based inclusive range of pages that intersect the viewport, widened by `overscan` pages on each side. */
export function visibleRange(
  boxes: PageBox[],
  scrollTop: number,
  viewportHeight: number,
  overscan = 1,
): { first: number; last: number } | null {
  if (boxes.length === 0) return null;
  const top = Math.max(0, scrollTop);
  const bottom = top + viewportHeight;
  let first = boxes.findIndex((b) => b.top + b.height >= top);
  if (first === -1) first = boxes.length - 1;
  let last = first;
  while (last + 1 < boxes.length && boxes[last + 1].top < bottom) last += 1;
  return {
    first: Math.max(0, first - overscan) + 1,
    last: Math.min(boxes.length - 1, last + overscan) + 1,
  };
}

/** The 1-based page whose top edge is at or above `scrollTop`, for updating the current page while scrolling. */
export function pageAtScroll(boxes: PageBox[], scrollTop: number): number {
  let page = 1;
  boxes.forEach((b, i) => {
    if (b.top <= scrollTop + 1) page = i + 1;
  });
  return page;
}

export interface SearchMatch {
  page: number;
  start: number;
  end: number;
}

/**
 * Occurrences of `query` in each page's text, case-insensitive unless `caseSensitive` is set. Offsets are into the
 * original text. Overlaps are not counted twice. The query is matched literally.
 */
export function findMatches(pageTexts: string[], query: string, caseSensitive = false): SearchMatch[] {
  if (query.length === 0) return [];
  // A case-insensitive regular expression compares character by character, so offsets stay on the original text.
  // (Lower-casing the text first does not: "İ".toLowerCase() is two code units and shifts every later offset.)
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive ? "gu" : "giu");
  const matches: SearchMatch[] = [];
  pageTexts.forEach((text, index) => {
    for (const found of text.matchAll(pattern)) {
      matches.push({ page: index + 1, start: found.index, end: found.index + found[0].length });
    }
  });
  return matches;
}
