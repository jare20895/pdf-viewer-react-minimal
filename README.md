# pdf-viewer-react-minimal

`pdf-viewer-react-minimal` is a headless React PDF viewer built on [pdf.js](https://mozilla.github.io/pdf.js/) (`pdfjs-dist`). It renders only the pages near the viewport, supports zoom, fit-to-width, rotation, page navigation, and search, and exposes its state to your own toolbar through a render prop. It ships no CSS.

## Safe Public Boundary

A client-side component. The viewer reads the document you give it and makes no other network requests itself; if you pass a URL, pdf.js fetches that URL. Nothing is stored, and nothing is sent anywhere.

## Install

This project is distributed as source on GitHub and is not published to npm. Build a tarball and install it into your application:

```bash
git clone https://github.com/jare20895/pdf-viewer-react-minimal
cd pdf-viewer-react-minimal
npm ci
npm run build
npm pack
npm install /absolute/path/to/pdf-viewer-react-minimal/pdf-viewer-react-minimal-0.1.0.tgz pdfjs-dist react react-dom
```

`pdfjs-dist` is a peer dependency, so your application installs it and sets up the worker. The supported range is `>=6.2.108 <7`. Versions 5.6.83 up to 6.2.107 have a published advisory (GHSA-hq66-cqwq-w95j: a malicious PDF can run JavaScript), so the range starts at the first fixed release. This package was tested with 6.5.438. Requires React 18 or later.

## Usage

```tsx
import * as pdfjs from "pdfjs-dist";
import { PdfViewer } from "pdf-viewer-react-minimal";

<PdfViewer
  pdfjs={pdfjs}
  source="/manual.pdf"                 // a URL, a URL object, a Uint8Array, or an ArrayBuffer
  workerSrc="/pdf.worker.min.mjs"      // optional: sets pdfjs.GlobalWorkerOptions.workerSrc
  fitToWidth
  rotation={0}
  searchText="total"
>
  {(state) => <Toolbar {...state} />}   // currentPage, totalPages, scale, isLoading, error, searchResults, renderErrors
</PdfViewer>
```

`examples/usage.tsx` shows a toolbar with zoom buttons, a page counter, and a search box.

### Props

| Prop | Purpose |
| --- | --- |
| `pdfjs` | Your `import * as pdfjs from "pdfjs-dist"`. |
| `source` | The document. A string or `URL` is fetched by pdf.js. Bytes are copied before they are handed to pdf.js (which transfers what it gets to its worker), so your `Uint8Array` or `ArrayBuffer` stays usable. |
| `workerSrc` | Worker script URL, applied once per source change. |
| `currentPage`, `onPageChange` | Control or observe the current page. `onPageChange` fires when the page at the top of the view changes (by scrolling or `scrollToPage`). Without `currentPage`, the viewer tracks the page itself; with it, a new `currentPage` scrolls the view to that page, and scrolling still reports through `onPageChange`. |
| `scale`, `defaultScale`, `onScaleChange` | Control or set the zoom. |
| `minScale` (0.25), `maxScale` (5) | Zoom limits. |
| `fitToWidth` | Scale so page 1 fills the container width, and refit when the container resizes or the rotation changes. A zoom after fitting stays until the next refit. |
| `rotation` | `0`, `90`, `180`, or `270`, added to each page's own rotation (its `/Rotate`), as pdf.js's own viewer does. |
| `searchText`, `caseSensitive` | Find text across all pages. |
| `overscan` (1) | Pages rendered beyond the visible window on each side. |
| `className`, `pageClassName`, `canvasClassName` | Style hooks. |
| `children(state)` | Render prop with `currentPage`, `totalPages`, `scale`, `isLoading`, `error`, `searchResults`, and `renderErrors`. |

### Imperative handle

`ref.current.scrollToPage(n)`, `ref.current.zoomIn()`, and `ref.current.zoomOut()`.

## How pages are drawn

- Every page gets a box of the right height, so the scroll height is correct before anything is drawn.
- Only pages in the visible window (plus `overscan`) get a canvas. A page that scrolls out loses its canvas, and its box stays.
- Page boxes use each page's size after its own `/Rotate` and the `rotation` prop, so a landscape page gets a landscape box.
- Each canvas is sized by the device pixel ratio and drawn at the current scale and rotation. Renders that are no longer needed are cancelled.
- A page whose canvas fails to draw (for a reason other than cancellation) is listed in `state.renderErrors` as `{ page, error }` and its box gets a `data-render-error` attribute with the message. The entry clears when the page draws again.
- When `source` changes, the old document's pages, text and errors are dropped at once, the view scrolls back to the top, and the old loading task is destroyed.
- The visible window is worked out from the scroll position and the container height. The viewer does not use `IntersectionObserver` in v0.1.0.

## Search

The first non-empty `searchText` reads every page's text with `getTextContent()`, once per document; later queries are matched in memory. Text items are joined per page with spaces, and the query is matched literally, case-insensitively unless `caseSensitive` is set. Each result has its page and its character offsets into that page's joined text. Pages with matches get a `data-search-matches` attribute with the count. Matches are **not highlighted on the page** in v0.1.0 (see below).

## Not in v0.1.0

- Selectable text. There is no text-layer overlay, so text cannot be selected.
- Highlighting the matches on the page. Results are reported, not drawn.
- `IntersectionObserver`-based lazy rendering (the window uses scroll events).

See `issues.md` and `backlog.md`.

## Non-goals

- Editing, annotating, or saving PDFs.
- Form filling.
- Bundling pdf.js or its worker.

## Development

```bash
npm install
npm test          # geometry model and component tests against a stub pdf.js
npm run build
npm run lint      # tsc --noEmit
```

See [validation.md](validation.md) for the executed evidence, [issues.md](issues.md) for known defects, and [backlog.md](backlog.md) for planned work.
