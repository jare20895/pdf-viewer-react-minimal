# Issues

- [ ] The unit tests use a stub of pdf.js. The real library was checked in Chrome (see `validation.md`), including rotation and a device pixel ratio of 2, but that check is not part of the test suite.
- [ ] Only `pdfjs-dist` `>=6.2.108 <7` is supported. Older versions are excluded because 5.6.83 to 6.2.107 have a published advisory and 4.x/5.x were not re-tested.
- [ ] On load, every page is asked for (`getPage`) to read its size, and the first search reads every page's text (once per document). Large documents make both slow and memory-heavy.
- [ ] Lazy rendering uses scroll events and the container height, not `IntersectionObserver`. Layouts that scroll an outer element instead of the viewer's own container are not handled.
- [ ] Fit-to-width uses page 1's size for every page. A document with mixed page sizes will not fit every page to the width.
- [ ] Search results are reported but not drawn on the page; there is no highlight layer.
- [ ] Text selection is not supported (no text layer).
- [ ] Zooming keeps the scroll offset in pixels, so the page in view can move after a zoom. A controlled `currentPage` is scrolled back into view; without it, the reader may need to scroll.
- [ ] A failure to read page sizes or page text is shown through `error` with the same "Could not load the document" message as a failed load.
