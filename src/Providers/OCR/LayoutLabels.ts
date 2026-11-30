/**
 * Layout labels whose text is never evidence, in PP-DocLayoutV3's class names, which the local extractor, PaddleOCR
 * and GLM-OCR all report. The layout model's own label is surer than a guess from the text (user, 11-10), so text
 * under these labels is dropped where it is read: reference lists, margin text ("Downloaded from …" watermarks,
 * journal sidebars), and footnotes on the first page (correspondence, affiliations, ORCID, article history).
 * Footnotes on later pages stay, being mostly table notes. On 18 local PDFs every sampled box under these labels
 * was non-evidence (docs/research/2026-11-10-evidence-classifier-research.md §2.3). Tables of contents
 * (`content`) too: over all 18,354 pages of the library's 1,132 PDFs the model drew 55 such boxes, 53 of them
 * contents lists (with lists of figures and tables and a journal issue's contents) and two front-matter blocks,
 * none holding evidence; the evidence classifier had kept most of these lists (same document §10, 11-30).
 */
const NON_EVIDENCE_LABELS = new Set(["reference", "reference_content", "aside_text", "content"]);

/** `pageIndex` counts from 0. */
export function isNonEvidenceLayoutLabel(label: string, pageIndex: number): boolean {
  return NON_EVIDENCE_LABELS.has(label) || (label === "footnote" && pageIndex === 0);
}
