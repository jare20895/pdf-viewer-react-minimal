// Synthetic usage: a viewer with a toolbar, fit-to-width, and search. Bytes come from a bundled sample.
import { useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";
import { PdfViewer, type PdfViewerHandle } from "../src/index.js";

export function ManualViewer({ url }: { url: string }) {
  const ref = useRef<PdfViewerHandle>(null);
  const [query, setQuery] = useState("");
  return (
    <PdfViewer
      ref={ref}
      pdfjs={pdfjs}
      source={url}
      workerSrc="/pdf.worker.min.mjs"
      fitToWidth
      searchText={query}
      className="viewer"
    >
      {(state) => (
        <div className="toolbar">
          <button type="button" onClick={() => ref.current?.zoomOut()}>−</button>
          <button type="button" onClick={() => ref.current?.zoomIn()}>+</button>
          <span>
            Page {state.currentPage} of {state.totalPages}
          </span>
          <input aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          <span>{state.searchResults.length} matches</span>
        </div>
      )}
    </PdfViewer>
  );
}
