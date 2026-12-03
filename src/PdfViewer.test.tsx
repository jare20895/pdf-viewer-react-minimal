/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { createRef, StrictMode, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PdfViewer, type PdfJsModule, type PdfViewerHandle, type ViewerState } from "./PdfViewer.js";

// A stand-in for pdfjs-dist: five pages of 600x800 points, with text per page and a render that succeeds
// without drawing. It tests the viewer's state and rendering decisions, not pixels. Like the real library, it
// transfers binary data to its "worker" (detaching the caller's buffer) and applies a page's own /Rotate when
// getViewport is called without a rotation.
const TEXTS = ["Cover", "Total due 42", "Appendix", "total again", "End"];

interface FakePage {
  text: string;
  rotate?: number;
  renderError?: Error;
}

function fakeModule(options: { fail?: string; pages?: FakePage[] } = {}) {
  const pages: FakePage[] = options.pages ?? TEXTS.map((text) => ({ text }));
  const getTextContent = vi.fn();
  const renders: { page: number; rotation: number; width: number; height: number }[] = [];
  const received: number[][] = [];
  const getDocument = vi.fn((params: { url?: string; data?: Uint8Array }) => {
    if (params.url !== undefined && params.url === options.fail) {
      return { promise: Promise.reject(new Error("404 not found")), destroy: vi.fn() };
    }
    if (params.data) {
      if (params.data.byteLength === 0) {
        return { promise: Promise.reject(new Error("Invalid PDF structure.")), destroy: vi.fn() };
      }
      received.push(Array.from(params.data));
      structuredClone(params.data.buffer, { transfer: [params.data.buffer as ArrayBuffer] });
    }
    const doc = {
      numPages: pages.length,
      getPage: async (n: number) => {
        const spec = pages[n - 1];
        if (!spec) throw new Error("Invalid page request.");
        const pageRotate = spec.rotate ?? 0;
        const getViewport = ({ scale = 1, rotation = pageRotate }: { scale?: number; rotation?: number }) => {
          const w = 600 * scale;
          const h = 800 * scale;
          const turned = ((rotation % 360) + 360) % 360;
          const size = turned === 90 || turned === 270 ? { width: h, height: w } : { width: w, height: h };
          return { ...size, rotation: turned };
        };
        return {
          rotate: pageRotate,
          getViewport,
          getTextContent: async () => {
            getTextContent(n);
            return { items: [{ str: spec.text }] };
          },
          render: ({ viewport }: { viewport: { rotation: number; width: number; height: number } }) => {
            renders.push({ page: n, rotation: viewport.rotation, width: viewport.width, height: viewport.height });
            return {
              promise: spec.renderError ? Promise.reject(spec.renderError) : Promise.resolve(),
              cancel: vi.fn(),
            };
          },
        };
      },
    };
    return { promise: Promise.resolve(doc), destroy: vi.fn(async () => undefined) };
  });
  const module = { GlobalWorkerOptions: { workerSrc: "" }, getDocument } as unknown as PdfJsModule;
  return { module, getDocument, getTextContent, renders, received };
}

function scrollContainer(): HTMLElement {
  return document.querySelector("[data-page]")?.parentElement as HTMLElement;
}

beforeAll(() => {
  // jsdom has no canvas; give the component a context object so the render path runs.
  HTMLCanvasElement.prototype.getContext = (() => ({})) as unknown as HTMLCanvasElement["getContext"];
});

afterEach(() => cleanup());

describe("PdfViewer", () => {
  it("reports loading, then ready with the page count", async () => {
    const { module, getDocument } = fakeModule();
    const seen: ViewerState[] = [];
    render(
      <PdfViewer pdfjs={module} source="https://example.com/doc.pdf" workerSrc="/pdf.worker.js">
        {(state) => {
          seen.push(state);
          return null;
        }}
      </PdfViewer>,
    );
    expect(seen[0].isLoading).toBe(true);
    await waitFor(() => expect(seen.at(-1)?.totalPages).toBe(5));
    expect(getDocument).toHaveBeenCalledWith({ url: "https://example.com/doc.pdf" });
    expect(module.GlobalWorkerOptions.workerSrc).toBe("/pdf.worker.js");
    expect(document.querySelector("[data-pdf-viewer]")?.getAttribute("data-state")).toBe("ready");
  });

  it("shows a clear error when the document cannot be loaded", async () => {
    const { module } = fakeModule({ fail: "https://example.com/missing.pdf" });
    render(<PdfViewer pdfjs={module} source="https://example.com/missing.pdf" />);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Could not load the document: 404 not found");
    expect(document.querySelector("[data-pdf-viewer]")?.getAttribute("data-state")).toBe("error");
  });

  it("passes binary sources to getDocument as data", async () => {
    const { module, getDocument, received } = fakeModule();
    const bytes = new Uint8Array([37, 80, 68, 70]);
    render(<PdfViewer pdfjs={module} source={bytes} />);
    await waitFor(() => expect(getDocument).toHaveBeenCalled());
    expect(Object.keys(getDocument.mock.calls[0][0])).toEqual(["data"]);
    expect(received[0]).toEqual([37, 80, 68, 70]);
  });

  it("renders canvases only for the visible window (jsdom has no height, so the window is the first pages)", async () => {
    const { module } = fakeModule();
    render(<PdfViewer pdfjs={module} source="x" overscan={0} />);
    await waitFor(() => expect(document.querySelectorAll("[data-page]").length).toBe(5));
    expect(document.querySelectorAll("canvas").length).toBe(1);
    expect(document.querySelector('[data-page="1"] canvas')).not.toBeNull();
  });

  it("scrolls to a page through the imperative handle and reports the change", async () => {
    const { module } = fakeModule();
    const onPageChange = vi.fn();
    const ref = createRef<PdfViewerHandle>();
    render(<PdfViewer ref={ref} pdfjs={module} source="x" onPageChange={onPageChange} />);
    await waitFor(() => expect(document.querySelectorAll("[data-page]").length).toBe(5));
    act(() => ref.current?.scrollToPage(3));
    expect(onPageChange).toHaveBeenLastCalledWith(3);
    expect(scrollContainer().scrollTop).toBe(2 * (800 + 12));
  });

  it("zooms in and out through the handle, bounded by min and max", async () => {
    const { module } = fakeModule();
    const onScaleChange = vi.fn();
    const ref = createRef<PdfViewerHandle>();
    render(<PdfViewer ref={ref} pdfjs={module} source="x" onScaleChange={onScaleChange} maxScale={1.5} />);
    await waitFor(() => expect(document.querySelectorAll("[data-page]").length).toBe(5));
    act(() => ref.current?.zoomIn());
    expect(onScaleChange).toHaveBeenLastCalledWith(1.25);
    act(() => ref.current?.zoomIn());
    expect(onScaleChange).toHaveBeenLastCalledWith(1.5);
    act(() => ref.current?.zoomOut());
    expect(onScaleChange).toHaveBeenLastCalledWith(1.2);
  });

  it("marks pages with search matches and exposes the results to children", async () => {
    const { module } = fakeModule();
    let latest: ViewerState | null = null;
    render(
      <PdfViewer pdfjs={module} source="x" searchText="total">
        {(state) => {
          latest = state;
          return null;
        }}
      </PdfViewer>,
    );
    await waitFor(() => expect(latest?.searchResults.length).toBe(2));
    expect(latest!.searchResults.map((m) => m.page)).toEqual([2, 4]);
    expect(document.querySelector('[data-page="2"]')?.getAttribute("data-search-matches")).toBe("1");
    expect(document.querySelector('[data-page="1"]')?.getAttribute("data-search-matches")).toBeNull();
  });

  it("uses a controlled page when given", async () => {
    const { module } = fakeModule();
    let latest: ViewerState | null = null;
    render(
      <PdfViewer pdfjs={module} source="x" currentPage={4}>
        {(state) => {
          latest = state;
          return null;
        }}
      </PdfViewer>,
    );
    await waitFor(() => expect(latest?.totalPages).toBe(5));
    expect(latest!.currentPage).toBe(4);
  });
  it("copies binary sources, so the caller's bytes survive pdf.js transferring them (and StrictMode's second load works)", async () => {
    const { module, getDocument } = fakeModule();
    const bytes = new Uint8Array([37, 80, 68, 70]);
    let latest: ViewerState | null = null;
    render(
      <StrictMode>
        <PdfViewer pdfjs={module} source={bytes}>
          {(state) => {
            latest = state;
            return null;
          }}
        </PdfViewer>
      </StrictMode>,
    );
    await waitFor(() => expect(latest?.totalPages).toBe(5));
    expect(latest!.error).toBeNull();
    expect(bytes.byteLength).toBe(4);
    expect(Array.from(bytes)).toEqual([37, 80, 68, 70]);
    expect(getDocument.mock.calls.at(-1)![0].data).not.toBe(bytes);
  });

  it("does not detach an ArrayBuffer source either", async () => {
    const { module } = fakeModule();
    const buffer = new Uint8Array([37, 80, 68, 70]).buffer;
    render(<PdfViewer pdfjs={module} source={buffer} />);
    await waitFor(() => expect(document.querySelectorAll("[data-page]").length).toBe(5));
    expect(buffer.byteLength).toBe(4);
  });

  it("keeps a page's own /Rotate and adds the rotation prop to it", async () => {
    const { module, renders } = fakeModule({ pages: [{ text: "landscape scan", rotate: 90 }] });
    const { rerender } = render(<PdfViewer pdfjs={module} source="x" />);
    await waitFor(() => expect(renders.length).toBe(1));
    expect(renders[0]).toEqual({ page: 1, rotation: 90, width: 800, height: 600 });
    const box = document.querySelector('[data-page="1"]') as HTMLElement;
    expect(box.style.height).toBe("600px");
    expect(box.style.width).toBe("800px");
    rerender(<PdfViewer pdfjs={module} source="x" rotation={90} />);
    await waitFor(() => expect(renders.length).toBe(2));
    expect(renders[1].rotation).toBe(180);
    expect(box.style.height).toBe("800px");
  });

  it("sizes page boxes for the rotated page, so a quarter turn does not overflow its box", async () => {
    const { module, renders } = fakeModule();
    render(<PdfViewer pdfjs={module} source="x" rotation={90} overscan={0} />);
    await waitFor(() => expect(renders.length).toBe(1));
    const box = document.querySelector('[data-page="1"]') as HTMLElement;
    expect(box.style.height).toBe(`${renders[0].height}px`);
    expect(box.style.width).toBe(`${renders[0].width}px`);
    expect(box.style.height).toBe("600px");
  });

  it("scrolls to a controlled currentPage and reports scrolling back through onPageChange", async () => {
    const { module } = fakeModule();
    const onPageChange = vi.fn();
    function Controlled() {
      const [page, setPage] = useState(4);
      return (
        <PdfViewer
          pdfjs={module}
          source="x"
          currentPage={page}
          onPageChange={(next) => {
            onPageChange(next);
            setPage(next);
          }}
        />
      );
    }
    render(<Controlled />);
    await waitFor(() => expect(scrollContainer().scrollTop).toBe(3 * 812));
    const container = scrollContainer();
    container.scrollTop = 812;
    fireEvent.scroll(container);
    await waitFor(() => expect(onPageChange).toHaveBeenLastCalledWith(2));
    expect(container.scrollTop).toBe(812);
  });

  it("calls onPageChange only when the page actually changes while scrolling", async () => {
    const { module } = fakeModule();
    const onPageChange = vi.fn();
    render(<PdfViewer pdfjs={module} source="x" onPageChange={onPageChange} />);
    await waitFor(() => expect(document.querySelectorAll("[data-page]").length).toBe(5));
    const container = scrollContainer();
    for (const top of [100, 200, 300, 900, 1000]) {
      container.scrollTop = top;
      fireEvent.scroll(container);
    }
    expect(onPageChange.mock.calls.map((c) => c[0])).toEqual([2]);
  });

  it("reads page text once per document, not once per query", async () => {
    const { module, getTextContent } = fakeModule();
    let latest: ViewerState | null = null;
    const children = (state: ViewerState) => {
      latest = state;
      return null;
    };
    const { rerender } = render(<PdfViewer pdfjs={module} source="x" searchText="t">{children}</PdfViewer>);
    await waitFor(() => expect(latest?.searchResults.length).toBeGreaterThan(0));
    for (const query of ["to", "tot", "tota", "total"]) {
      rerender(<PdfViewer pdfjs={module} source="x" searchText={query}>{children}</PdfViewer>);
    }
    await waitFor(() => expect(latest?.searchResults.length).toBe(2));
    expect(getTextContent).toHaveBeenCalledTimes(5);
  });

  it("drops the old document's pages and search results when the source changes", async () => {
    const first = fakeModule();
    const second = fakeModule({ pages: [{ text: "nothing to see" }, { text: "still nothing" }] });
    let latest: ViewerState | null = null;
    const children = (state: ViewerState) => {
      latest = state;
      return null;
    };
    const { rerender } = render(<PdfViewer pdfjs={first.module} source="a" searchText="total">{children}</PdfViewer>);
    await waitFor(() => expect(latest?.searchResults.length).toBe(2));
    rerender(<PdfViewer pdfjs={second.module} source="b" searchText="total">{children}</PdfViewer>);
    expect(latest!.searchResults).toEqual([]);
    expect(document.querySelectorAll("[data-page]").length).toBe(0);
    await waitFor(() => expect(document.querySelectorAll("[data-page]").length).toBe(2));
    await waitFor(() => expect(second.getTextContent).toHaveBeenCalledTimes(2));
    expect(latest!.searchResults).toEqual([]);
  });

  it("reports a page that fails to render, and not a cancelled render", async () => {
    const cancelled = Object.assign(new Error("Rendering cancelled"), { name: "RenderingCancelledException" });
    const { module } = fakeModule({
      pages: [{ text: "a", renderError: new Error("bad image data") }, { text: "b", renderError: cancelled }],
    });
    let latest: ViewerState | null = null;
    render(
      <PdfViewer pdfjs={module} source="x" overscan={1}>
        {(state) => {
          latest = state;
          return null;
        }}
      </PdfViewer>,
    );
    await waitFor(() => expect(latest?.renderErrors.length).toBe(1));
    expect(latest!.renderErrors[0].page).toBe(1);
    expect(latest!.renderErrors[0].error.message).toBe("bad image data");
    expect(document.querySelector('[data-page="1"]')?.getAttribute("data-render-error")).toBe("bad image data");
    expect(document.querySelector('[data-page="2"]')?.getAttribute("data-render-error")).toBeNull();
    expect(latest!.error).toBeNull();
  });

  it("does not undo a zoom when scale is controlled and fitToWidth is on", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
    try {
      const { module } = fakeModule();
      const ref = createRef<PdfViewerHandle>();
      let shown = 0;
      function Controlled() {
        const [scale, setScale] = useState(1);
        return (
          <PdfViewer ref={ref} pdfjs={module} source="x" fitToWidth scale={scale} onScaleChange={setScale}>
            {(state) => {
              shown = state.scale;
              return null;
            }}
          </PdfViewer>
        );
      }
      render(<Controlled />);
      await waitFor(() => expect(shown).toBeCloseTo(1.5));
      act(() => ref.current?.zoomIn());
      await waitFor(() => expect(shown).toBeCloseTo(1.875));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(shown).toBeCloseTo(1.875);
    } finally {
      width.mockRestore();
    }
  });
});
