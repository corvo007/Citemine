import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { normalizeMetadataString } from "@/Lib/Paper/WorkIdentity";
import type { ZoteroAttachmentData, ZoteroCreator, ZoteroItemData } from "@/Types/Zotero";

/**
 * Reading Zotero items: which are papers, their CiteMine metadata, and which attachment is the PDF.
 * Zotero sends an empty field as "", which CiteMine stores as null (an untitled work has a null title).
 */

/** Zotero item types imported as papers; others (patents, web pages, notes…) are counted, not imported */
export const ACADEMIC_ITEM_TYPES = new Set([
  "journalArticle",
  "conferencePaper",
  "preprint",
  "thesis",
  "book",
  "bookSection",
  "report",
]);

/**
 * "Given Family" for individuals, as the works table stores names (and the export splits them back
 * into the same creator), the single field for others. A creator whose whole name sits in lastName
 * (CiteMine wrote them so before 11-01) reads back unchanged.
 */
export function mapZoteroCreators(creators: ZoteroCreator[]): string[] {
  return creators
    .map((c) => ("lastName" in c ? `${c.firstName} ${c.lastName}`.trim() : c.name.trim()))
    .filter((name) => name.length > 0);
}

/** Extract year from Zotero date string (e.g. "2024-03-15", "March 2024", "2024") */
export function mapZoteroYear(dateStr: string): number | null {
  const match = /\b(19|20)\d{2}\b/.exec(dateStr);
  if (match == null) return null;
  return parseInt(match[0], 10);
}

/** The title as plain text (Zotero titles keep <i>/<sub> markup), null when it has none */
export function mapZoteroTitle(item: ZoteroItemData): string | null {
  return normalizeMetadataString(plainMetadataText(item.title));
}

/** publicationTitle (journals) || proceedingsTitle (conferences) */
export function extractJournal(item: ZoteroItemData): string | null {
  return normalizeMetadataString(item.publicationTitle) ?? normalizeMetadataString(item.proceedingsTitle);
}

/**
 * Derived copies that sit next to the original PDF in Zotero and must not be
 * ingested in its place: pdf2zh translations (`.zh-CN.mono.pdf`, `.dual.pdf`,
 * `-mono.pdf`, `.no_watermark.`) and similar "translated" variants.
 */
const DERIVED_PDF_PATTERN =
  /(\.no_watermark\.|\.translated\.|[.-](mono|dual)\.pdf$|\.[a-z]{2}(-[a-z]{2})?\.(mono|dual)\.pdf$)/i;

function attachmentFileName(att: ZoteroAttachmentData): string {
  if (att.filename != null) return att.filename;
  if (att.path != null) return att.path.split(/[\\/]/).pop() ?? att.path;
  return "";
}

/**
 * Pick the PDF to ingest among an item's child attachments.
 *
 * Preference order: original over derived copies (see DERIVED_PDF_PATTERN),
 * stored files over linked files, then the order Zotero returned them.
 * Returns null when no usable PDF exists.
 */
export function selectPrimaryPdf(attachments: ZoteroAttachmentData[]): ZoteroAttachmentData | null {
  let best: { att: ZoteroAttachmentData; score: number } | null = null;
  for (const att of attachments) {
    if (att.contentType !== "application/pdf") continue;
    const stored = att.linkMode === "imported_file" || att.linkMode === "imported_url";
    const linked = att.linkMode === "linked_file" && att.path != null;
    if (!stored && !linked) continue;

    let score = 0;
    if (DERIVED_PDF_PATTERN.test(attachmentFileName(att))) score += 100;
    if (linked) score += 10;
    if (best == null || score < best.score) best = { att, score };
  }
  return best?.att ?? null;
}
