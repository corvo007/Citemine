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
  z.object({
    action: z.literal("import"),
    collectionKey: z.string().optional(),
    /** Target CiteMine library; defaults to the active library */
    libraryId: z.string().optional(),
  }),
  z.object({
    action: z.literal("export"),
    /** Works to export; omitted = every work in the library without a Zotero key */
    workIds: z.array(z.string()).optional(),
    collectionKey: z.string().optional(),
    bbtToken: z.string().min(1),
    libraryId: z.string().optional(),
  }),
  z.object({
    action: z.literal("sync"),
    collectionKey: z.string().optional(),
    libraryId: z.string().optional(),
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
  /** New Zotero items created */
  exported: z.number(),
  /** Works matched to an item that already existed in Zotero (key recorded, nothing created) */
  matched: z.number(),
  skipped: z.number(),
  failed: z.number(),
  total: z.number(),
});
export type ZoteroExportResult = z.infer<typeof zoteroExportResultSchema>;

/** Value returned by the script built in buildItemScript (debug-bridge JSON-encodes it once) */
export const bbtExportResultSchema = z.object({
  key: z.string(),
  existed: z.boolean(),
});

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

/**
 * Derived copies that sit next to the original PDF in Zotero and must not be
 * ingested in its place: pdf2zh translations (`.zh-CN.mono.pdf`, `.dual.pdf`,
 * `-mono.pdf`, `.no_watermark.`) and similar "translated" variants.
 */
const DERIVED_PDF_PATTERN = /(\.no_watermark\.|\.translated\.|[.-](mono|dual)\.pdf$|\.[a-z]{2}(-[a-z]{2})?\.(mono|dual)\.pdf$)/i;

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
 * in Zotero's process via the Debug Bridge plugin.
 *
 * Verified against the Zotero 7.0 / 8.0 / 9.0 / 10.0 sources (2026-10-23):
 * `Zotero.Search` field conditions, `Item.setCollections(keys)`,
 * `Item.addToCollection(key)`, `saveTx()` and `Attachments.linkFromFile({ file, parentItemID })`
 * are unchanged across those releases. `Collection.addItem()` requires an open
 * transaction in all of them, so collection membership is set on the item instead.
 *
 * The script returns a plain object (`bbtExportResultSchema`); the bridge JSON-encodes
 * it once, so the script must not stringify it itself.
 *
 * Dedup: an item with the same DOI (or, lacking a DOI, the same title) already in the
 * user library is reused — it is added to the collection but no attachment is linked.
 */
export function buildItemScript(work: ExportableWork, pdfAbsPath: string, collectionKey?: string): string {
  const authors: string[] = work.authors != null ? z.array(z.string()).parse(JSON.parse(work.authors)) : [];
  const creators = authors.map(reverseMapCreator);
  const creatorsJson = JSON.stringify(creators);
  const doi = work.doi != null && work.doi !== "" ? work.doi : null;
  const title = work.title ?? "";
  const collectionJson = collectionKey != null ? JSON.stringify(collectionKey) : "null";

  // Forward slashes work on all platforms in Zotero
  const safePath = pdfAbsPath.replace(/\\/g, "/");

  const lines = [
    `var libraryID = Zotero.Libraries.userLibraryID;`,
    `var collectionKey = ${collectionJson};`,
    `var col = collectionKey ? Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey) : null;`,
    `if (collectionKey && !col) throw new Error('Zotero collection not found: ' + collectionKey);`,
    `async function findExisting(field, value) {`,
    `  var s = new Zotero.Search();`,
    `  s.libraryID = libraryID;`,
    `  s.addCondition(field, 'is', value);`,
    `  s.addCondition('itemType', 'isNot', 'attachment');`,
    `  s.addCondition('itemType', 'isNot', 'note');`,
    `  s.addCondition('deleted', 'false');`,
    `  var ids = await s.search();`,
    `  return ids.length > 0 ? Zotero.Items.get(ids[0]) : null;`,
    `}`,
    `var existing = ${doi != null ? `await findExisting('DOI', ${JSON.stringify(doi)})` : "null"};`,
    `if (!existing && ${JSON.stringify(title)} !== '') existing = await findExisting('title', ${JSON.stringify(title)});`,
    `if (existing) {`,
    `  if (col) {`,
    `    await existing.loadDataType('collections');`,
    `    if (!existing.inCollection(col.id)) { existing.addToCollection(col.id); await existing.saveTx(); }`,
    `  }`,
    `  return { key: existing.key, existed: true };`,
    `}`,
    `var item = new Zotero.Item('journalArticle');`,
    `item.setField('title', ${JSON.stringify(title)});`,
  ];

  if (doi != null) lines.push(`item.setField('DOI', ${JSON.stringify(doi)});`);
  if (work.year != null) lines.push(`item.setField('date', ${JSON.stringify(String(work.year))});`);
  if (work.journal != null && work.journal !== "")
    lines.push(`item.setField('publicationTitle', ${JSON.stringify(work.journal)});`);

  lines.push(`item.setCreators(${creatorsJson});`);
  lines.push(`if (col) item.setCollections([col.id]);`);
  lines.push(`await item.saveTx();`);

  // Link PDF (not copy) — the file stays in CiteMine's data dir
  lines.push(`await Zotero.Attachments.linkFromFile({ file: ${JSON.stringify(safePath)}, parentItemID: item.id });`);
  lines.push(`return { key: item.key, existed: false };`);

  return lines.join("\n");
}
