import { z } from "zod";

// ─── Zotero API response schemas (lenient — .passthrough() tolerates unknown fields) ───

/** Creator: individual (firstName+lastName) or institutional (name) */
export const zoteroCreatorSchema = z.union([
  z.object({ creatorType: z.string(), firstName: z.string(), lastName: z.string() }),
  z.object({ creatorType: z.string(), name: z.string() }),
]);
export type ZoteroCreator = z.infer<typeof zoteroCreatorSchema>;

/** Item data — only extract fields we need */
export const zoteroItemDataSchema = z
  .object({
    key: z.string(),
    itemType: z.string(),
    title: z.string().default(""),
    creators: z.array(zoteroCreatorSchema).default([]),
    DOI: z.string().default(""),
    date: z.string().default(""),
    abstractNote: z.string().default(""),
    publicationTitle: z.string().optional(),
    proceedingsTitle: z.string().optional(),
  })
  .passthrough();
export type ZoteroItemData = z.infer<typeof zoteroItemDataSchema>;

/** Attachment data — linkMode determines how to get the file */
export const zoteroAttachmentDataSchema = z
  .object({
    key: z.string(),
    itemType: z.literal("attachment"),
    linkMode: z.string(),
    contentType: z.string().default(""),
    filename: z.string().optional(),
    path: z.string().optional(),
    parentItem: z.string().optional(),
  })
  .passthrough();
export type ZoteroAttachmentData = z.infer<typeof zoteroAttachmentDataSchema>;

/** API envelope wrapping item or attachment */
export const zoteroEnvelopeSchema = z
  .object({
    key: z.string(),
    version: z.number(),
    data: z.record(z.string(), z.unknown()),
  })
  .passthrough();
export type ZoteroEnvelope = z.infer<typeof zoteroEnvelopeSchema>;

/** Collection */
export const zoteroCollectionSchema = z
  .object({
    key: z.string(),
    data: z
      .object({
        key: z.string(),
        name: z.string(),
        parentCollection: z.union([z.string(), z.literal(false)]),
      })
      .passthrough(),
    meta: z
      .object({
        numCollections: z.number().default(0),
        numItems: z.number().default(0),
      })
      .passthrough(),
  })
  .passthrough();
export type ZoteroCollection = z.infer<typeof zoteroCollectionSchema>;

/** Route action schema */
export const zoteroActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status") }),
  z.object({ action: z.literal("collections") }),
  z.object({ action: z.literal("import"), collectionKey: z.string().optional() }),
  z.object({
    action: z.literal("export"),
    workIds: z.array(z.string()).optional(),
    collectionKey: z.string().optional(),
    bbtToken: z.string(),
  }),
  z.object({
    action: z.literal("sync"),
    collectionKey: z.string().optional(),
  }),
]);
export type ZoteroAction = z.infer<typeof zoteroActionSchema>;

// ─── Constants ───

export const ACADEMIC_ITEM_TYPES = new Set([
  "journalArticle",
  "conferencePaper",
  "preprint",
  "thesis",
  "book",
  "bookSection",
  "report",
]);

// ─── Service response schemas ───

export const zoteroStatusSchema = z.object({
  available: z.boolean(),
});
export type ZoteroStatus = z.infer<typeof zoteroStatusSchema>;

export const zoteroCollectionInfoSchema = z.object({
  key: z.string(),
  name: z.string(),
  parentKey: z.union([z.string(), z.literal(false)]),
  itemCount: z.number(),
});
export type ZoteroCollectionInfo = z.infer<typeof zoteroCollectionInfoSchema>;

export const zoteroImportResultSchema = z.object({
  imported: z.number(),
  skipped: z.number(),
  failed: z.number(),
  total: z.number(),
});
export type ZoteroImportResult = z.infer<typeof zoteroImportResultSchema>;

export const zoteroExportResultSchema = z.object({
  exported: z.number(),
  skipped: z.number(),
  failed: z.number(),
  total: z.number(),
});
export type ZoteroExportResult = z.infer<typeof zoteroExportResultSchema>;

export const zoteroSyncResultSchema = z.object({
  imported: z.number(),
  updated: z.number(),
  skipped: z.number(),
  failed: z.number(),
  total: z.number(),
});
export type ZoteroSyncResult = z.infer<typeof zoteroSyncResultSchema>;

// ─── Metadata mapping helpers ───

/** "LastName, FirstName" for individuals, institutional name for others */
export function mapZoteroCreators(creators: ZoteroCreator[]): string[] {
  return creators.map((c) => {
    if ("lastName" in c) return `${c.lastName}, ${c.firstName}`;
    return c.name;
  });
}

/** Extract year from Zotero date string (e.g. "2024-03-15", "March 2024", "2024") */
export function mapZoteroYear(dateStr: string): number | null {
  const match = /\b(19|20)\d{2}\b/.exec(dateStr);
  if (match == null) return null;
  return parseInt(match[0], 10);
}

/** publicationTitle (journals) || proceedingsTitle (conferences) */
export function extractJournal(item: ZoteroItemData): string | null {
  return item.publicationTitle ?? item.proceedingsTitle ?? null;
}

// ─── Reverse mapping: CiteMine → Zotero ───

/** Parse "LastName, FirstName" back to Zotero creator object */
export function reverseMapCreator(author: string): { firstName: string; lastName: string; creatorType: "author" } {
  const commaIdx = author.indexOf(",");
  if (commaIdx === -1) {
    return { firstName: "", lastName: author.trim(), creatorType: "author" };
  }
  return {
    lastName: author.slice(0, commaIdx).trim(),
    firstName: author.slice(commaIdx + 1).trim(),
    creatorType: "author",
  };
}

/** Work fields needed by buildItemScript */
export const exportableWorkSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  doi: z.string().nullable(),
  authors: z.string().nullable(), // JSON array
  year: z.number().nullable(),
  journal: z.string().nullable(),
  fileLocation: z.string(),
});
export type ExportableWork = z.infer<typeof exportableWorkSchema>;

/**
 * Build a JS script that creates a Zotero item + links a PDF, to be executed
 * in Zotero's process via BBT debug-bridge.
 *
 * Returns JSON: { key: string } on success.
 */
export function buildItemScript(work: ExportableWork, pdfAbsPath: string, collectionKey?: string): string {
  const authors: string[] = work.authors != null ? z.array(z.string()).parse(JSON.parse(work.authors)) : [];
  const creators = authors.map(reverseMapCreator);
  const creatorsJson = JSON.stringify(creators);

  // Forward slashes work on all platforms in Zotero
  const safePath = pdfAbsPath.replace(/\\/g, "/");

  const lines = [
    `var item = new Zotero.Item('journalArticle');`,
    `item.setField('title', ${JSON.stringify(work.title ?? "")});`,
  ];

  if (work.doi != null && work.doi !== "") lines.push(`item.setField('DOI', ${JSON.stringify(work.doi)});`);
  if (work.year != null) lines.push(`item.setField('date', ${JSON.stringify(String(work.year))});`);
  if (work.journal != null && work.journal !== "")
    lines.push(`item.setField('publicationTitle', ${JSON.stringify(work.journal)});`);

  lines.push(`item.setCreators(${creatorsJson});`);
  lines.push(`await item.saveTx();`);

  // Link PDF (not copy)
  lines.push(`await Zotero.Attachments.linkFromFile({ file: ${JSON.stringify(safePath)}, parentItemID: item.id });`);

  // Optionally add to collection
  if (collectionKey != null) {
    lines.push(
      `var col = Zotero.Collections.getByLibraryAndKey(Zotero.Libraries.userLibraryID, ${JSON.stringify(collectionKey)});`,
    );
    lines.push(`if (col) { col.addItem(item.id); await col.saveTx(); }`);
  }

  lines.push(`return JSON.stringify({ key: item.key });`);

  return lines.join("\n");
}
