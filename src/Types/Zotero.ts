import { z } from "zod";
import { libraryTargetSchema } from "@/Types/Library";

export const zoteroConfigSchema = z.object({
  pathMappings: z
    .array(
      z.object({
        zoteroPath: z
          .string()
          .trim()
          .regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/, "Use an absolute Zotero path"),
        citeminePath: z
          .string()
          .trim()
          .regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/, "Use an absolute CiteMine path"),
      }),
    )
    .default([]),
  baseUrl: z
    .string()
    .trim()
    .url()
    .refine((value) => {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
    }, "Zotero URL must use HTTP(S), without credentials, query or fragment")
    .transform((value) => value.replace(/\/+$/, "")),
  bbtToken: z.string().trim().default(""),
  timeoutMs: z.number().int().positive().default(30000),
});
export type ZoteroConfig = z.infer<typeof zoteroConfigSchema>;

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
  z.object({ action: z.literal("status"), config: zoteroConfigSchema.optional() }).strict(),
  z.object({ action: z.literal("collections") }).strict(),
  z
    .object({
      action: z.literal("import"),
      collectionKey: z.string().optional(),
      /** The CiteMine library imported papers go to */
      libraryId: libraryTargetSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("export"),
      /** Works to export; omitted = every work in libraryId without a Zotero item (none recorded, or deleted or trashed since) */
      workIds: z.array(z.string()).optional(),
      collectionKey: z.string().optional(),
      bbtToken: z.string().trim().min(1).optional(),
      /** Limits the export to this library; required when workIds is omitted */
      libraryId: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("sync"),
      collectionKey: z.string().optional(),
      /** The CiteMine library synced from Zotero (each library keeps its own sync cursor) */
      libraryId: libraryTargetSchema,
    })
    .strict(),
]);
export type ZoteroAction = z.infer<typeof zoteroActionSchema>;

// ─── Service response schemas ───

export const zoteroStatusSchema = z.object({
  available: z.boolean(),
  /** Why the local API did not answer; null when it did */
  error: z.string().nullable(),
  /** null without a token */
  bridgeAvailable: z.boolean().nullable(),
  /** Why the Debug Bridge did not run the probe; null when it did or without a token */
  bridgeError: z.string().nullable(),
});
export type ZoteroStatus = z.infer<typeof zoteroStatusSchema>;

export const zoteroCollectionInfoSchema = z.object({
  key: z.string(),
  name: z.string(),
  parentKey: z.union([z.string(), z.literal(false)]),
  itemCount: z.number(),
});
export type ZoteroCollectionInfo = z.infer<typeof zoteroCollectionInfoSchema>;

/** Counts of an import; `total` = the paper-type items read (patents, web pages and notes are `otherTypes`). */
export const zoteroImportResultSchema = z.object({
  /** Now in CiteMine, papers whose PDF had no body text (kept abstract-only) included */
  imported: z.number(),
  /** Already imported into this library, or the same PDF is already in CiteMine (now tagged here too) */
  alreadyPresent: z.number(),
  /** No usable PDF attachment: skipped, not ingested (metadata-only import awaits a decision, #6) */
  noPdf: z.number(),
  failed: z.number(),
  total: z.number(),
  /** Items whose type is not a paper, never imported */
  otherTypes: z.number(),
});
export type ZoteroImportResult = z.infer<typeof zoteroImportResultSchema>;

export const zoteroExportResultSchema = z.object({
  /** New Zotero items created */
  exported: z.number(),
  /** Works matched to an item that already existed in Zotero (key recorded, nothing created) */
  matched: z.number(),
  /** Of exported+matched: works without a local PDF (HTML / abstract-only), item carries metadata + URL only */
  metadataOnly: z.number(),
  skipped: z.number(),
  failed: z.number(),
  total: z.number(),
});
export type ZoteroExportResult = z.infer<typeof zoteroExportResultSchema>;

/** Value returned by the script built in buildItemScript (debug-bridge JSON-encodes it once) */
export const bbtExportResultSchema = z.object({
  key: z.string(),
  existed: z.boolean(),
  /** A PDF attachment was linked in this run */
  attached: z.boolean(),
});

/** Value returned by the script built in buildLiveItemsScript: the given keys whose item is in Zotero, outside the trash */
export const bbtLiveItemsResultSchema = z.object({ live: z.array(z.string()) });

/** An import's counts over the items changed since the cursor, plus works whose metadata was refreshed */
export const zoteroSyncResultSchema = zoteroImportResultSchema.extend({
  updated: z.number(),
});
export type ZoteroSyncResult = z.infer<typeof zoteroSyncResultSchema>;

/** Work fields needed by buildItemScript */
export const exportableWorkSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  doi: z.string().nullable(),
  authors: z.string().nullable(), // JSON array
  year: z.number().nullable(),
  journal: z.string().nullable(),
  /** Landing page / source URL, set on the Zotero item's `url` field */
  url: z.string().nullable(),
});
export type ExportableWork = z.infer<typeof exportableWorkSchema>;
