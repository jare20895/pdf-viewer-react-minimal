import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import {
  DEFAULT_MAX_SCALE,
  DEFAULT_MIN_SCALE,
  clamp,
  clampPage,
  findMatches,
  fitWidthScale,
  normaliseRotation,
  pageAtScroll,
  rotatedSize,
  stackPages,
  visibleRange,
  zoomIn as zoomInScale,
  zoomOut as zoomOutScale,
  type Rotation,
  type SearchMatch,
} from "./viewport.js";

/** The consumer's `import * as pdfjs from "pdfjs-dist"`. Passing it in keeps the version and worker under their control. */
export type PdfJsModule = typeof import("pdfjs-dist");
type PdfDocument = Awaited<ReturnType<PdfJsModule["getDocument"]>["promise"]>;
type PdfPage = Awaited<ReturnType<PdfDocument["getPage"]>>;

export type PdfSource = string | URL | Uint8Array | ArrayBuffer;

export interface PageRenderError {
  page: number;
  error: Error;
}

export interface ViewerState {
  currentPage: number;
  totalPages: number;
  scale: number;
  isLoading: boolean;
  error: Error | null;
  searchResults: SearchMatch[];
  /** Pages whose canvas failed to draw (cancelled renders are not errors). Cleared when the page draws again. */
  renderErrors: PageRenderError[];
}

export interface PdfViewerHandle {
  scrollToPage(page: number): void;
  zoomIn(): void;
  zoomOut(): void;
}

export interface PdfViewerProps {
  pdfjs: PdfJsModule;
  source: PdfSource;
  /** Sets `GlobalWorkerOptions.workerSrc` when given. Leave out if the worker is already configured. */
  workerSrc?: string;
  currentPage?: number;
  onPageChange?: (page: number) => void;
  scale?: number;
  defaultScale?: number;
  onScaleChange?: (scale: number) => void;
  minScale?: number;
  maxScale?: number;
  fitToWidth?: boolean;
  rotation?: Rotation;
  searchText?: string;
  caseSensitive?: boolean;
  /** Pages rendered above and below the visible window. */
  overscan?: number;
  className?: string;
  pageClassName?: string;
  canvasClassName?: string;
  children?: (state: ViewerState) => ReactNode;
}

const GAP_PX = 12;

/** Page size at scale 1 with the page's own /Rotate applied, before the viewer's `rotation` prop. */
interface PageSize {
  width: number;
  height: number;
}

/** Per-document data is stored with the document it came from, so a new source never shows the old one's data. */
interface ForDoc<T> {
  doc: PdfDocument;
  value: T;
}

function toDocumentParams(source: PdfSource) {
  if (typeof source === "string" || source instanceof URL) return { url: String(source) };
  // pdf.js transfers the bytes to its worker, which detaches the buffer it is given. Hand it a copy so the caller's
  // Uint8Array or ArrayBuffer stays intact (and a reload, such as React StrictMode's second effect run, still works).
  return { data: source instanceof ArrayBuffer ? new Uint8Array(source.slice(0)) : source.slice() };
}

function toError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

export const PdfViewer = forwardRef<PdfViewerHandle, PdfViewerProps>(function PdfViewer(props, ref) {
  const {
    pdfjs,
    source,
    workerSrc,
    currentPage: controlledPage,
    onPageChange,
    scale: controlledScale,
    defaultScale = 1,
    onScaleChange,
    minScale = DEFAULT_MIN_SCALE,
    maxScale = DEFAULT_MAX_SCALE,
    fitToWidth = false,
    rotation: rotationProp = 0,
    searchText = "",
    caseSensitive = false,
    overscan = 1,
    className,
    pageClassName,
    canvasClassName,
    children,
  } = props;

  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setLoading] = useState(true);
  const [sizesEntry, setSizesEntry] = useState<ForDoc<PageSize[]> | null>(null);
  const [textsEntry, setTextsEntry] = useState<ForDoc<string[]> | null>(null);
  const [renderErrorsEntry, setRenderErrorsEntry] = useState<ForDoc<PageRenderError[]> | null>(null);
  const [internalScale, setInternalScale] = useState(defaultScale);
  const [internalPage, setInternalPage] = useState(1);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const reportedPage = useRef(1);
  const onScaleChangeRef = useRef(onScaleChange);
  onScaleChangeRef.current = onScaleChange;

  const rotation: Rotation = Number.isFinite(rotationProp) ? normaliseRotation(rotationProp) : 0;
  const scale = clamp(controlledScale ?? internalScale, minScale, maxScale);
  const totalPages = doc?.numPages ?? 0;
  const currentPage = clampPage(controlledPage ?? internalPage, totalPages);
  const scaleIsControlled = controlledScale !== undefined;
  const pageIsControlled = controlledPage !== undefined;

  const pageSizes = useMemo(
    () => (doc && sizesEntry?.doc === doc ? sizesEntry.value : []),
    [doc, sizesEntry],
  );
  const pageTexts = useMemo(
    () => (doc && textsEntry?.doc === doc ? textsEntry.value : []),
    [doc, textsEntry],
  );
  const renderErrors = useMemo(
    () => (doc && renderErrorsEntry?.doc === doc ? renderErrorsEntry.value : []),
    [doc, renderErrorsEntry],
  );
  // Page sizes after the viewer's rotation: a quarter turn swaps width and height.
  const displaySizes = useMemo(
    () => pageSizes.map((size) => rotatedSize(size.width, size.height, rotation)),
    [pageSizes, rotation],
  );

  // A URL object and its string load the same document; compare them by value so a new URL object each render
  // does not reload.
  const sourceKey = typeof source === "string" || source instanceof URL ? String(source) : source;

  // Load the document whenever the source changes.
  useEffect(() => {
    if (pdfjs.GlobalWorkerOptions && workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDoc(null);
    setScrollTop(0);
    setInternalPage(1);
    reportedPage.current = 1;
    if (containerRef.current) containerRef.current.scrollTop = 0;
    const task = pdfjs.getDocument(toDocumentParams(source));
    task.promise.then(
      (loaded) => {
        if (!cancelled) {
          setDoc(loaded);
          setLoading(false);
        }
      },
      (reason: unknown) => {
        if (!cancelled) {
          setError(toError(reason));
          setLoading(false);
        }
      },
    );
    return () => {
      cancelled = true;
      // Destroying the loading task also destroys its document and frees the worker's copy.
      Promise.resolve(task.destroy?.()).catch(() => undefined);
    };
    // `source` is compared through `sourceKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfjs, sourceKey, workerSrc]);

  // Read every page's size once so the scroll height and the lazy window are known before rendering.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    (async () => {
      const sizes: PageSize[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        // No rotation argument: pdf.js then applies the page's own /Rotate (a landscape scan stays landscape).
        const vp = page.getViewport({ scale: 1 });
        sizes.push({ width: vp.width, height: vp.height });
      }
      if (!cancelled) setSizesEntry({ doc, value: sizes });
    })().catch((reason: unknown) => {
      if (!cancelled) setError(toError(reason));
    });
    return () => {
      cancelled = true;
    };
  }, [doc]);

  // Fit-to-width follows the container's width.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setContainerWidth(el.clientWidth);
      setViewportHeight(el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [doc]);

  // Refit when the inputs to the fit change, not when the scale itself changes, so a zoom after fitting sticks
  // (controlled or not) until the container, rotation, limits, or document change.
  useEffect(() => {
    if (!fitToWidth || displaySizes.length === 0 || containerWidth <= 0) return;
    const first = displaySizes[0];
    const next = clamp(fitWidthScale(containerWidth, first.width, first.height, 0), minScale, maxScale);
    if (!scaleIsControlled) setInternalScale(next);
    onScaleChangeRef.current?.(next);
  }, [fitToWidth, displaySizes, containerWidth, minScale, maxScale, scaleIsControlled]);

  const boxes = useMemo(
    () => stackPages(displaySizes.map((s) => s.height * scale), GAP_PX),
    [displaySizes, scale],
  );
  const range = visibleRange(boxes, scrollTop, viewportHeight, overscan);

  // Report the page at the top of the scroll position whenever it changes. Without `currentPage` the viewer also
  // tracks it itself; with `currentPage`, the consumer decides whether to follow.
  useEffect(() => {
    if (boxes.length === 0) return;
    const page = pageAtScroll(boxes, scrollTop);
    if (page === reportedPage.current) return;
    reportedPage.current = page;
    if (!pageIsControlled) setInternalPage(page);
    onPageChange?.(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTop]);

  // A controlled `currentPage` moves the view to that page when it differs from the page on screen.
  useEffect(() => {
    if (!pageIsControlled || boxes.length === 0) return;
    const el = containerRef.current;
    if (!el || pageAtScroll(boxes, el.scrollTop) === currentPage) return;
    const box = boxes[currentPage - 1];
    if (!box) return;
    el.scrollTop = box.top;
    reportedPage.current = currentPage;
    setScrollTop(box.top);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageIsControlled, currentPage, boxes]);

  // Page text is read once per document, the first time a search needs it; each query is then matched in memory.
  const wantText = searchText.length > 0;
  const haveText = doc !== null && textsEntry?.doc === doc;
  useEffect(() => {
    if (!doc || !wantText || haveText) return;
    let cancelled = false;
    (async () => {
      const texts: string[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        texts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
      }
      if (!cancelled) setTextsEntry({ doc, value: texts });
    })().catch((reason: unknown) => {
      if (!cancelled) setError(toError(reason));
    });
    return () => {
      cancelled = true;
    };
  }, [doc, wantText, haveText]);

  const searchResults = useMemo(
    () => findMatches(pageTexts, searchText, caseSensitive),
    [pageTexts, searchText, caseSensitive],
  );

  const reportRender = useCallback(
    (forDoc: PdfDocument, page: number, failure: Error | null) => {
      setRenderErrorsEntry((prev) => {
        const list = prev?.doc === forDoc ? prev.value : [];
        const others = list.filter((e) => e.page !== page);
        if (!failure && others.length === list.length) return prev;
        const value = failure ? [...others, { page, error: failure }].sort((a, b) => a.page - b.page) : others;
        return { doc: forDoc, value };
      });
    },
    [],
  );

  function setScale(next: number) {
    const bounded = clamp(next, minScale, maxScale);
    if (!scaleIsControlled) setInternalScale(bounded);
    onScaleChange?.(bounded);
  }

  function scrollToPage(page: number) {
    const target = clampPage(page, totalPages);
    const box = boxes[target - 1];
    if (containerRef.current && box) containerRef.current.scrollTop = box.top;
    reportedPage.current = target;
    if (!pageIsControlled) setInternalPage(target);
    onPageChange?.(target);
  }

  useImperativeHandle(ref, () => ({
    scrollToPage,
    zoomIn: () => setScale(zoomInScale(scale, maxScale)),
    zoomOut: () => setScale(zoomOutScale(scale, minScale)),
  }));

  const state: ViewerState = { currentPage, totalPages, scale, isLoading, error, searchResults, renderErrors };

  return (
    <div className={className} data-pdf-viewer data-state={error ? "error" : isLoading ? "loading" : "ready"}>
      {children ? children(state) : null}
      {error ? <p role="alert">Could not load the document: {error.message}</p> : null}
      {isLoading && !error ? <p aria-live="polite">Loading document…</p> : null}
      <div
        ref={containerRef}
        style={{ overflow: "auto", position: "relative", height: "100%" }}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {doc
          ? displaySizes.map((size, index) => {
              const page = index + 1;
              const box = boxes[index];
              const rendered = range !== null && page >= range.first && page <= range.last;
              return (
                <div
                  key={page}
                  className={pageClassName}
                  data-page={page}
                  data-search-matches={searchResults.filter((m) => m.page === page).length || undefined}
                  data-render-error={renderErrors.find((e) => e.page === page)?.error.message}
                  style={{ height: box.height, width: size.width * scale, margin: `0 auto ${GAP_PX}px` }}
                >
                  {rendered ? (
                    <PageCanvas
                      doc={doc}
                      pageNumber={page}
                      scale={scale}
                      rotation={rotation}
                      className={canvasClassName}
                      onResult={reportRender}
                    />
                  ) : null}
                </div>
              );
            })
          : null}
      </div>
    </div>
  );
});

function isCancellation(reason: unknown): boolean {
  return typeof reason === "object" && reason !== null && (reason as { name?: unknown }).name === "RenderingCancelledException";
}

function PageCanvas({
  doc,
  pageNumber,
  scale,
  rotation,
  className,
  onResult,
}: {
  doc: PdfDocument;
  pageNumber: number;
  scale: number;
  rotation: Rotation;
  className?: string;
  onResult: (doc: PdfDocument, page: number, failure: Error | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { promise: Promise<unknown>; cancel: () => void } | null = null;
    (async () => {
      const page: PdfPage = await doc.getPage(pageNumber);
      if (cancelled || !canvasRef.current) return;
      const dpr = typeof window !== "undefined" && window.devicePixelRatio ? window.devicePixelRatio : 1;
      // The viewer's rotation turns the page further from its own /Rotate, as pdf.js's own viewer does.
      const viewport = page.getViewport({ scale, rotation: (((page.rotate ?? 0) + rotation) % 360 + 360) % 360 });
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas 2D context is not available");
      renderTask = page.render({ canvasContext: context, canvas, viewport, transform: [dpr, 0, 0, dpr, 0, 0] });
      await renderTask.promise;
      if (!cancelled) onResult(doc, pageNumber, null);
    })().catch((reason: unknown) => {
      // A cancelled render (the page scrolled away, or the scale or rotation changed) is expected; anything else
      // is reported through the viewer state and the page's data-render-error attribute.
      if (cancelled || isCancellation(reason)) return;
      onResult(doc, pageNumber, toError(reason));
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [doc, pageNumber, scale, rotation, onResult]);

  return <canvas ref={canvasRef} className={className} aria-label={`Page ${pageNumber}`} role="img" />;
}
