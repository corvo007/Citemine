/** Shared pipeline constants used by the online search, acquisition and ingestion services. */

/** Maximum time to wait for search providers before proceeding with available results */
export const SEARCH_DEADLINE_MS = 10_000;

/** PDF page rendering zoom factor (2x = 144 DPI). Used by mupdf and coordinate conversion. */
export const PDF_RENDER_ZOOM = 2.0;

/** Extraction semantics and media namespace: wrapped-cell rows, bounded spans, flagged (never discarded) unresolved tables and glyphs, glyph-map symbol and ligature repair, composed accents, suspect symbol-font flags, Windows-1252 punctuation and ring degree signs, JATS-verified glyph map, font text over U+FFFD ActualText, layout-model reading order, line-break hyphens rejoined from the paper's own usage, unmapped text layers left to OCR, layout boxes from the fp32 CoreML ML Program path, paragraphs joined across columns, pages and floats and with their short last lines, a table title printed inside the table box kept out of the grid as its caption, a labelled caption between two figures or tables placed on the side the page's captions of its kind take, page-sized embedded images (scans, backgrounds) not taken as figures, a vector figure's panels gathered under its caption, tables of contents dropped by their layout label, headings the layout model found cut out of the text blocks they share, the same text at another place on a page not dropped as a duplicate, 表 N table titles, fullwidth Latin letters and digits narrowed. */
export const OCR_CACHE_VERSION = 26;

/** Max concurrent paper acquisitions (download + fulltext + OCR + embed buffer) */
export const ACQUISITION_CONCURRENCY = 15;
