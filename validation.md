# Validation

Run on 2026-12-03 from a scratch copy of the project folder on Linux (4 vCPU Intel Xeon at 2.30 GHz, 16 GB RAM) with Node.js 22.23.5, npm 10.9.9, React 18.3.1, `pdfjs-dist` 6.5.438 (the development version; the peer range is `>=6.2.108 <7`), jsdom 25.0.1, Vitest 5.1.0, Vite 7.3.8, TypeScript 5.9.3, and Chrome 158 driven by Playwright 1.58.2.

## Commands Run

```bash
npm ci && npm run build && npm test && npm run lint && npm pack && npm audit --audit-level=low
npx tsc --noEmit --jsx react-jsx --module NodeNext --moduleResolution NodeNext --target ES2022 --strict --skipLibCheck examples/usage.tsx
node -e "import('./dist/index.js')..."   # the built module loads and exports the documented names
```

## Output Produced

- The release command exited 0.
- `npm test`: `Test Files  2 passed (2)`, `Tests  32 passed (32)`: 14 geometry, navigation and search tests (`src/viewport.test.ts`) and 18 component tests (`src/PdfViewer.test.tsx`).
- `npm run lint`: no errors, against the real `pdfjs-dist` 6 types. The test files also type-check in strict mode.
- `examples/usage.tsx` type-checks against the real pdf.js types.
- `npm run build`: emits `index`, `PdfViewer`, and `viewport` (`.js` and `.d.ts`).
- `npm pack`: `pdf-viewer-react-minimal-0.1.0.tgz`, package size 9.6 kB, unpacked 29.4 kB, 9 files.
- The built module exports `PdfViewer`, `clamp`, `clampPage`, `findMatches`, `fitWidthScale`, `normaliseRotation`, `pageAtScroll`, `rotatedSize`, `stackPages`, `visibleRange`, `zoomIn`, and `zoomOut`.
- `npm audit --audit-level=low`: `found 0 vulnerabilities`, including development tools. (The lockfile had `ws` 8.22.0 under jsdom, which has a high-severity advisory, GHSA-37g9-w4hg-h9qr; `npm audit fix` moved it to 8.23.1 without changing `package.json`.)
- `npm audit` for each `pdfjs-dist` version in a scratch project (earlier run): 4.10.38 and 5.4.149 clean, 5.7.284 vulnerable (GHSA-hq66-cqwq-w95j, range `>=5.6.83 <6.2.108`), 6.2.108 and 6.5.438 clean. That is why the peer range starts at 6.2.108.

## Real browser check (Chrome 158, `pdfjs-dist` 6.5.438, real worker)

A throwaway page (not committed) bundled the built viewer with esbuild, inside React `StrictMode`, and gave it a generated 5-page US Letter PDF as a `Uint8Array` (text on every page, a red rectangle on each; page 5 has `/Rotate 90`, like a landscape scan). The container was 800 px wide with `fitToWidth`. Results at a device pixel ratio of 1:

- The document loaded with no errors from the page (the only console line was a 404 for a favicon the page did not provide): 5 page boxes, 2 canvases drawn (lazy rendering), "1/5" in the render prop, fit-to-width scale 1.307. The caller's `Uint8Array` still held its 1,901 bytes afterwards.
- Page 1's canvas was 800 x 1035 pixels with 50,895 red pixels (the rectangle) and 1,673 dark pixels (the text), so real pixels were drawn.
- `scrollToPage(5)` moved to "5/5" and drew pages 4 and 5. Page 5's box and canvas were both landscape, 1035 x 800.
- `zoomIn()` took the scale from 1.307 to 1.634, and the fit did not undo it.
- Search for "needle" gave 2 matches, with `data-search-matches="2"` on page 4 only; "quarterly" gave 4.
- `rotation={90}` refit the scale to 1.01; page 1's box and canvas were both 800 x 618, and page 5 (its own 90 plus 90) became a 618 x 800 box.
- At a device pixel ratio of 2 the same run drew page 1 at 1600 x 2070 canvas pixels shown at 800 x 1035 CSS pixels, page 5 at 2070 x 1600, and the rotated page 1 at 1600 x 1236.

The same page built from the previous code showed three of the bugs fixed below: the caller's `Uint8Array` was empty (0 bytes) after loading, page 5 was drawn portrait (800 x 1035) despite its `/Rotate 90`, and with `rotation={90}` the boxes were 618 x 800 while the canvases inside were 800 x 618.

## Clean-copy run and tarball install

The release command above ran in a fresh copy of the tracked files (no `node_modules` or `dist`). The packed tarball was then installed into an empty scratch project with `pdfjs-dist` 6.5.438, React 18.3.1 and React DOM 18.3.1 (Node.js 22.23.5, no build step), and a plain Node import of `pdf-viewer-react-minimal` listed the documented exports above.

## Bugs found and fixed during validation

Before the public release (each has a regression test in `src/PdfViewer.test.tsx` or `src/viewport.test.ts`):

- Binary sources were handed to pdf.js as they were. pdf.js transfers the bytes to its worker, which detached the caller's `Uint8Array` or `ArrayBuffer` (it read as 0 bytes afterwards), and a second load of the same bytes, such as React `StrictMode`'s second effect run, got an empty buffer. The viewer now passes a copy.
- Rotation ignored each page's own `/Rotate`: sizes were read and canvases drawn with an explicit rotation, which overrides it, so landscape scans were drawn sideways. The `rotation` prop now adds to the page's rotation.
- Page boxes used the unrotated size, so with `rotation` 90 or 270 each canvas overflowed its box and the scroll height and lazy window were wrong. Boxes now use the rotated size, and fit-to-width uses page 1's rotated size.
- A controlled `currentPage` did not move the view, and scrolling did not call `onPageChange` while it was controlled. A new `currentPage` now scrolls to that page, and scrolling reports through `onPageChange` in both modes.
- `onPageChange` fired on every scroll event, not only when the page changed. It now fires on a change.
- Every change of `searchText` re-read every page's text, although the code said once per document. Text is now read once per document, on the first non-empty search.
- When `source` changed, the old document's page boxes and search results stayed on screen until the new ones were ready (and canvases were requested for pages the new document might not have). Per-document data is now tied to its document and dropped at once, and the scroll position resets.
- With a controlled `scale` and `fitToWidth`, every zoom was immediately undone by a refit. The fit now reruns only when its inputs change.
- A canvas that failed to draw showed nothing and reported nothing, while the code comment claimed the loader surfaced it. Failures (not cancellations) now appear in `state.renderErrors` and as a `data-render-error` attribute on the page.
- Case-insensitive search lower-cased the text before matching, which changes the length of some characters ("İ" becomes two code units), so later offsets on the page were wrong. Matching now uses a case-insensitive literal pattern on the original text.
- A `URL` object created on each render reloaded the document on every parent render. Sources are now compared by their URL string.
- A rejection from the loading task's `destroy()` was unhandled. It is now caught.
- `npm audit --audit-level=low` failed on `ws` 8.22.0 in the lockfile (see above).

Earlier, during the first validation:

- The package manifest had lost its `devDependencies` (the lockfile still listed them), so `npm ci` could not install the toolchain. They are restored and the lockfile regenerated.
- The peer range `>=4 <7` allowed `pdfjs-dist` versions with a published arbitrary-JavaScript advisory; it is now `>=6.2.108 <7`.
- The first render call omitted the `canvas` field that pdf.js 5 requires. The type check caught it, and it is fixed.
- A hand-computed search offset was wrong in the test (for example, "Total: 42. " is 11 characters, not 7). The code was right; the expectation was corrected.

## Why the output is correct

- Stacking: five pages of height 800 with a 12-point gap start at 0, 812, 1624, 2436, and 3248. The test checks the positions.
- Visible window: with a 150–300 viewport and pages at 0–100, 110–210, 220–320, 330–430, and 440–540 (height 100, gap 10), the window is pages 2–3 with no overscan and pages 1–4 with overscan 1. The tests check both.
- Zoom: 1.0 zoomed in gives 1.25, and 1.5 zoomed out gives 1.2. The maximum of 1.5 caps the second zoom-in at 1.5.
- Search: "Invoice total due" has `total` at index 8, and "Total: 42. TOTAL again" has matches at 0 and 11 (corrected above). In "İstanbul total", `total` starts at index 9 of the original text ("İstanbul " is 9 code units).
- Rotation: a 600 x 800 page turned 90 degrees is 800 x 600, so its box is 600 high at scale 1. A page with `/Rotate 90` and `rotation={90}` is drawn at 180.
- Component: the loading state moves to ready after the stub document resolves; a failed load shows an alert with the reason; only the first page's canvas renders with `overscan 0` in jsdom (height 0); `scrollToPage(3)` sets the container scroll to 2 × 812 = 1624; a controlled `currentPage={4}` scrolls to 3 × 812 = 2436; reading text for five queries on a five-page document calls `getTextContent` 5 times, not 25; fit-to-width in a 900 px container gives 900 / 600 = 1.5, and one zoom-in gives 1.875, which stays.

## Not Verified

- The browser check above is not part of `npm test`; it was run once, by hand.
- `pdfjs-dist` 4.x and 5.x: not supported by the peer range, not tested.
- Selectable text and search highlights (not built; see `issues.md`).
- Performance with large documents.
- Browsers other than Chrome.
