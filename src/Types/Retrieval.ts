import { z } from "zod";

export const PAPER_TYPES = [
  "article",
  "review",
  "preprint",
  "conference",
  "meta-analysis",
  "case-report",
  "clinical-trial",
  "editorial",
  "letter",
  "book",
  "book-chapter",
  "dataset",
  "other",
] as const;

export const sciQuartileSchema = z.enum(["Q1", "Q2", "Q3", "Q4"]);
export const paperTypeSchema = z.enum(PAPER_TYPES);
export const languageCodeSchema = z.string().regex(/^[a-z]{2}$/, "ISO 639-1 two-letter code");

// --- Enums ---

export const objectTypeSchema = z.enum(["text", "table", "chart", "diagram", "image"]);
export type ObjectType = z.infer<typeof objectTypeSchema>;

export const viewTypeSchema = z.enum(["lexical_text", "dense_summary", "caption_text", "keywords", "visual_embedding"]);
export type ViewType = z.infer<typeof viewTypeSchema>;

export const sourceModeSchema = z.enum(["local", "online", "zotero"]);
export type SourceMode = z.infer<typeof sourceModeSchema>;

// --- Journal Quality ---

export const journalQualitySourceSchema = z.enum(["easyscholar", "openalex", "default"]);

export const journalQualitySchema = z.object({
  /** 1=top, 2=high, 3=medium, 4=low */
  tier: z.number(),
  /** JCR Impact Factor (easyScholar only) */
  impactFactor: z.number().nullable(),
  /** JCR SCI quartile Q1-Q4 (easyScholar only) */
  sciQuartile: z.string().nullable(),
  /** 中科院升级版分区 (easyScholar only) */
  sciUpZone: z.string().nullable(),
  /** 中科院预警 (easyScholar only) */
  isWarned: z.boolean(),
  /** Data source */
  source: journalQualitySourceSchema,
});
export type JournalQuality = z.infer<typeof journalQualitySchema>;

// --- Normalized paper metadata (cross-provider) ---

export const normalizedPaperSchema = z.object({
  doi: z.string().nullable(),
  title: z.string(),
  authors: z.array(z.string()),
  year: z.number().nullable(),
  citationCount: z.number().nullable(),
  isRetracted: z.boolean(),
  pdfUrl: z.string().nullable(),
  pdfUrlAlternates: z.array(z.string()).optional(),

  // === Full-text extraction support ===
  /** Publisher landing page URL (for HTML scraping) */
  landingPageUrl: z.string().nullable().default(null),
  /** Publisher domain for strategy matching */
  publisherDomain: z.string().nullable().default(null),

  journal: z.string().nullable(),
  abstract: z.string().nullable(),
  /** Semantic Scholar paper ID — needed for batch lookup and recommendations */
  s2Id: z.string().optional(),
  /** Attached after journal quality lookup — not set by search providers */
  quality: journalQualitySchema.optional(),

  // === Cross-source identifiers (enable PMC/arXiv fulltext without extra API calls) ===
  pmid: z.string().nullable().optional(),
  pmcid: z.string().nullable().optional(),
  arxivId: z.string().nullable().optional(),

  // === Citation metadata (needed for proper reference formatting) ===
  volume: z.string().nullable().optional(),
  issue: z.string().nullable().optional(),
  pages: z.string().nullable().optional(),
  paperType: z.string().nullable().optional(),

  // === Filtering/display metadata ===
  isOpenAccess: z.boolean().optional(),
  language: z.string().nullable().optional(),
  publisher: z.string().nullable().optional(),
  /** arXiv primary category (e.g. "cs.AI") or S2 field */
  primaryCategory: z.string().nullable().optional(),

  // === Provenance (search-side only — set by streamSearchProviders, merged by dedup) ===
  /** Search providers that returned this paper (1+, accumulated through dedup). Empty for non-search ingest paths (upload/Zotero). */
  sources: z.array(z.string()).optional(),
  /** Subset of sources that supplied a non-empty abstract before enrichment */
  abstractFromProviders: z.array(z.string()).optional(),
  /** Subset of sources that supplied a pdfUrl or landingPageUrl */
  fulltextUrlFromProviders: z.array(z.string()).optional(),
});
export type NormalizedPaper = z.infer<typeof normalizedPaperSchema>;

// --- OCR & Ingestion ---

export const bboxSchema = z.object({
  x1: z.number(),
  y1: z.number(),
  x2: z.number(),
  y2: z.number(),
});
export type BBox = z.infer<typeof bboxSchema>;

export const fontInfoSchema = z.object({
  name: z.string(),
  family: z.string(),
  size: z.number(),
  weight: z.string(),
  style: z.string(),
});

export const textLineSchema = z.object({
  text: z.string(),
  bbox: bboxSchema,
  font: fontInfoSchema.optional(),
});
export type TextLine = z.infer<typeof textLineSchema>;

export const sourceLinkSchema = z.object({
  url: z.string(),
  label: z.string(),
  /** pdf_destination retains an internal PDF URI, not a web address. */
  kind: z.enum(["link", "image", "pdf_destination"]),
});
export type SourceLink = z.infer<typeof sourceLinkSchema>;

/**
 * A region kept despite an extraction problem, so its text is not lost; consumers must not treat
 * it as verified. Online OCR may later replace it (structure or glyphs it could not recover locally).
 */
export const extractionIssueSchema = z.object({
  kind: z.enum(["table_structure_unverified", "table_image_only", "unrecognized_glyphs"]),
  detail: z.string(),
});
export type ExtractionIssue = z.infer<typeof extractionIssueSchema>;

/** Standard parts of a paper, as headings name them (Lib/Evidence/SectionKind.ts). */
export const sectionKindSchema = z.enum(["abstract", "intro", "methods", "results", "disc", "back"]);
export type SectionKind = z.infer<typeof sectionKindSchema>;

export const contentRegionSchema = z.object({
  type: objectTypeSchema,
  pageNum: z.number(),
  /** Verified physical page; null for HTML or Markdown without page metadata. Omission uses pageNum. */
  sourcePage: z.number().int().positive().nullable().optional(),
  /** Media can have both a surrounding section and its own caption. */
  sectionHeading: z.string().nullable().optional(),
  /** Headings from the top-level section down to the one the region sits under, where the source nests them. */
  sectionPath: z.array(z.string()).optional(),
  content: z.string(),
  caption: z.string().nullable(),
  imagePath: z.string().nullable(),
  bbox: bboxSchema,
  layoutLabel: z.string(),
  lines: z.array(textLineSchema),
  /** Addresses removed from evidence text; retained for provenance/resource access. */
  sourceLinks: z.array(sourceLinkSchema).optional(),
  extractionIssue: extractionIssueSchema.optional(),
});
export type ContentRegion = z.infer<typeof contentRegionSchema>;

/** Zero bbox for sources without layout detection (HTML/API fulltext extraction) */
export const ZERO_BBOX: BBox = { x1: 0, y1: 0, x2: 0, y2: 0 };

export const ingestionInputSchema = z.object({
  workId: z.string(),
  pdfPath: z.string(),
  sourceMode: sourceModeSchema,
  metadata: z
    .object({
      title: z.string().optional(),
      doi: z.string().optional(),
      authors: z.array(z.string()).optional(),
      year: z.number().optional(),
      journal: z.string().optional(),
      pdfUrl: z.string().optional(),
      abstract: z.string().optional(),
      citationCount: z.number().optional(),
      isRetracted: z.boolean().optional(),
      s2Id: z.string().optional(),
      landingPageUrl: z.string().optional(),
      publisherDomain: z.string().optional(),
      impactFactor: z.number().optional(),
      sciQuartile: z.string().optional(),
      /** Language from search provider API; falls back to chunk-based heuristic if absent */
      language: z.string().optional(),
      /** Search providers that supplied this paper (provenance) */
      sources: z.array(z.string()).optional(),
      volume: z.string().optional(),
      issue: z.string().optional(),
      pages: z.string().optional(),
      paperType: z.string().optional(),
      isOpenAccess: z.boolean().optional(),
      publisher: z.string().optional(),
      pmid: z.string().optional(),
      pmcid: z.string().optional(),
      arxivId: z.string().optional(),
      primaryCategory: z.string().optional(),
    })
    .optional(),
});
export type IngestionInput = z.infer<typeof ingestionInputSchema>;

/** Metadata portion of IngestionInput — derived from Zod, never hand-written */
export type IngestionMetadata = NonNullable<IngestionInput["metadata"]>;

export const projectedObjectSchema = z.object({
  objectType: objectTypeSchema,
  pageNum: z.number(),
  sourcePage: z.number().nullable(),
  caption: z.string().nullable(),
  semanticSummary: z.string().nullable(),
  rawPayload: z.string(),
  views: z.array(
    z.object({
      viewType: viewTypeSchema,
      content: z.string(),
      metadata: z.string().nullable(),
    }),
  ),
});
export type ProjectedObject = z.infer<typeof projectedObjectSchema>;

export const embeddingRecordSchema = z.object({
  id: z.string(),
  vector: z.array(z.number()),
  objectId: z.string(),
  workId: z.string(),
  viewType: z.string(),
  objectType: z.string(),
  pageNum: z.number(),
  caption: z.string(),
  sourceMode: z.string(),
});
export type EmbeddingRecord = z.infer<typeof embeddingRecordSchema>;

// --- Ingestion pipeline intermediates ---

export const pendingEmbeddingSchema = z.object({
  viewId: z.string(),
  objectId: z.string(),
  workId: z.string(),
  sourceMode: z.string(),
  text: z.string(),
  viewType: z.string(),
  objectType: z.string(),
  pageNum: z.number(),
  caption: z.string(),
  metadata: z.string().nullable().optional(),
});
export type PendingEmbedding = z.infer<typeof pendingEmbeddingSchema>;

export const ingestCoreResultSchema = z.object({
  workId: z.string(),
  isDuplicate: z.boolean(),
  abstractOnly: z.boolean().optional(),
  contentHash: z.string(),
  objectCount: z.number(),
  pendingEmbeddings: z.array(pendingEmbeddingSchema),
  timings: z.record(z.string(), z.number()),
  /** Title known after ingestion; local uploads learn it from the document. */
  title: z.string().optional(),
});
export type IngestCoreResult = z.infer<typeof ingestCoreResultSchema>;
