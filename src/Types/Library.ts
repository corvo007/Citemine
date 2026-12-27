import { z } from "zod";
import { filterableDiscourseFunctionSchema } from "@/Types/Discourse";

export const fulltextSourceSchema = z.enum(["html_api", "pdf_ocr", "cross_library", "abstract_only"]);

/** Where a paper's text came from, in words: the papers page's English (frontend I18n papers.fulltext*). */
export const FULLTEXT_SOURCE_LABELS = {
  html_api: "Web full text",
  pdf_ocr: "PDF full text",
  cross_library: "Stored PDF reused",
  abstract_only: "Abstract only",
} as const satisfies Record<z.infer<typeof fulltextSourceSchema>, string>;

// --- Library ID validation ---

/** Library IDs: lowercase letter start, then lowercase alphanumeric + hyphens */
const LIBRARY_ID_REGEX = /^[a-z][a-z0-9-]*$/;
const LIBRARY_ID_MSG = "Library ID must start with a letter and contain only lowercase letters, digits, and hyphens";

// --- Library entity ---

/** A library's name as the user types it: trimmed, and not blank once trimmed. */
export const libraryNameSchema = z.string().trim().min(1);

export const librarySchema = z.object({
  id: z.string().regex(LIBRARY_ID_REGEX, LIBRARY_ID_MSG),
  displayName: libraryNameSchema,
  description: z.string().optional(),
});
export type Library = z.infer<typeof librarySchema>;

/** The collection actually created by a DR run, persisted in its event log. */
export const researchLibraryEventSchema = z.object({
  libraryId: librarySchema.shape.id,
  displayName: librarySchema.shape.displayName,
});

/**
 * The libraries a read covers: every library, or the named ones. Either way a paper no library tags
 * any more (removed, kept until the startup cleanup so it can be re-added intact) is not read.
 */
export const libraryScopeSchema = z.union([z.literal("all"), z.array(z.string())]);
export type LibraryScope = z.infer<typeof libraryScopeSchema>;

/** The library a write goes to. There is no shared current library to fall back on (2026-10-31). */
export const libraryTargetSchema = z
  .string({ error: "libraryId is required: name the library to write to (there is no current library)" })
  .min(1);

// --- Library API action (POST /api/libraries body) ---

export const libraryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z
    .object({
      action: z.literal("create"),
      displayName: libraryNameSchema,
      description: z.string().optional(),
    })
    .strict(),
  z.object({ action: z.literal("delete"), id: z.string() }).strict(),
  z.object({ action: z.literal("rename"), id: z.string(), displayName: libraryNameSchema }).strict(),
]);
export type LibraryAction = z.infer<typeof libraryActionSchema>;

/** What deleting a library would do (GET /api/libraries/:id/deletion), counted before the user confirms. */
export const libraryDeletionImpactSchema = z.object({
  /** Papers the library tags. */
  papers: z.number().int().nonnegative(),
  /** Of those, the papers no other library tags: deleted with their PDFs when the daemon next starts. */
  onlyHere: z.number().int().nonnegative(),
  /** Quick searches over this library alone: deleted with it. */
  runsDeleted: z.number().int().nonnegative(),
  /** Runs that only recorded it (searches over every library, every Deep Research run): kept, without it. */
  runsKept: z.number().int().nonnegative(),
  /** Runs still going on it: the delete is refused until they end. */
  running: z.number().int().nonnegative(),
});
export type LibraryDeletionImpact = z.infer<typeof libraryDeletionImpactSchema>;

/**
 * Assert a library ID is safe for LanceDB filter interpolation.
 * Defense-in-depth: even though Zod validates on API entry, internal callers
 * (e.g. deleteLibrary, annSearch) should guard before string interpolation.
 */
export function assertSafeLibraryId(id: string): string {
  if (!LIBRARY_ID_REGEX.test(id)) {
    throw new Error(`Unsafe library ID for filter interpolation: ${id}`);
  }
  return id;
}

// --- Paper removal body (POST /api/papers/remove) ---

export const removePaperBodySchema = z
  .object({
    paperId: z.string().min(1),
    libraryId: libraryTargetSchema,
  })
  .strict();

/** Papers cited by an answer or report, written as a reference manager's import file. */
/**
 * The details of the 400 a paper's references, citations or similar papers answer when it has neither
 * a DOI nor a Semantic Scholar ID to look them up by: no retry can help, and the client can say why.
 */
export const paperLookupUnavailableSchema = z.object({ lookup: z.literal("no_identifier") });

export const citationExportBodySchema = z
  .object({
    paperIds: z.array(z.string().min(1)).min(1).max(2000),
    format: z.enum(["ris", "bibtex"]),
  })
  .strict();
export type CitationExportBody = z.infer<typeof citationExportBodySchema>;

export const citationExportResponseSchema = z.object({
  content: z.string(),
  /** Papers written; ids not in the works table are listed in `missing`. */
  count: z.number().int().nonnegative(),
  missing: z.array(z.string()),
  /** Papers left out because nothing identifies them: no title, DOI or PMID. */
  untitled: z.array(z.string()),
});
export type CitationExportResponse = z.infer<typeof citationExportResponseSchema>;

// --- Paper metadata (returned by library/paper queries) ---

/** The title paper metadata carries for a work stored without one (PaperMetadata.title is never null). */
export const UNTITLED_TITLE = "Untitled";

/** Who made a library: the user, or a Deep Research run collecting its papers. */
export const libraryOriginSchema = z.enum(["user", "deep_research"]);
export type LibraryOrigin = z.infer<typeof libraryOriginSchema>;

export const paperMetadataSchema = z.object({
  paperId: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  journal: z.string(),
  year: z.number(),
  doi: z.string().nullable(),
  pmid: z.string().nullable().optional(),
  impactFactor: z.number().nullable(),
  quartile: z.string().nullable(),
  citationCount: z.number().nullable(),
  abstract: z.string().nullable(),
  fullTextAvailable: z.boolean(),
  fulltextSource: z.string().nullable(),
  /** A PDF is stored locally (papers ingested from web full text or abstract-only metadata have none). */
  hasLocalPdf: z.boolean(),
  isRetracted: z.boolean(),
  paperType: z.string().nullable(),
  // Citation formatting fields (Writer needs these for reference lists)
  volume: z.string().nullable(),
  issue: z.string().nullable(),
  pages: z.string().nullable(),
  /** Libraries the paper is tagged with; filled by list endpoints that span libraries and by GET /api/papers/:id. */
  libraryIds: z.array(z.string()).optional(),
  /** List scope's UTC timestamp: first ingestion for all papers, membership time for one library. */
  addedAt: z.string().nullable().optional(),
});
export type PaperMetadata = z.infer<typeof paperMetadataSchema>;

/** A paper's metadata without its abstract, for lists that show a citation line or a badge. */
export const paperSummarySchema = paperMetadataSchema.omit({ abstract: true });
export type PaperSummary = z.infer<typeof paperSummarySchema>;

/** Most papers one question may cite with @. */
export const MAX_PAPER_MENTIONS = 10;

/**
 * A paper the user cited in a question by typing @ and picking it: its id and `label`, the text after
 * the @ in the question ("Packer 2021"), so the question's wording can point at it.
 */
export const paperMentionSchema = z.object({
  paperId: z.string().min(1),
  label: z.string().trim().min(1).max(120),
});
export const paperMentionsSchema = z.array(paperMentionSchema).max(MAX_PAPER_MENTIONS);
export type PaperMention = z.infer<typeof paperMentionSchema>;

/** A cited paper with the facts a prompt names it by. */
export const citedPaperSchema = paperMentionSchema.extend(
  paperMetadataSchema.pick({
    title: true,
    authors: true,
    year: true,
    journal: true,
    doi: true,
    fullTextAvailable: true,
    abstract: true,
  }).shape,
);
export type CitedPaper = z.infer<typeof citedPaperSchema>;

/** Largest page GET /api/papers serves. */
export const PAPER_LIST_MAX_LIMIT = 200;

export const paperListResponseSchema = z.object({
  papers: z.array(paperMetadataSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type PaperListResponse = z.infer<typeof paperListResponseSchema>;

// --- Retrieval result (chunk-level search hit) ---

export const retrieveResultSchema = z.object({
  objectId: z.string(),
  paperId: z.string(),
  /** Dense 0-based per-paper reading ordinal, shared with read_paper. */
  chunkIndex: z.number().int().nonnegative(),
  content: z.string(),
  score: z.number(),
  paperTitle: z.string(),
  authors: z.array(z.string()),
  journal: z.string(),
  year: z.number(),
  doi: z.string().nullable(),
  pmid: z.string().nullable().optional(),
  impactFactor: z.number().nullable(),
  quartile: z.string().nullable(),
  chunkType: z.enum(["text", "table", "figure_caption", "abstract"]),
  pageNumber: z.number().nullable(),
  fullTextAvailable: z.boolean(),
  fulltextSource: z.string().nullable(),
  /** Bibliographic source unit used to prevent duplicate works from being counted independently. */
  sourceUnit: z.string().optional(),
  /** NCT records whose linked-publication aliases match this paper. Paper + registry remain one study unit. */
  linkedNctIds: z.array(z.string()).optional(),
  /** Set when the search was narrowed by sentence function: which of those functions the classifier labelled here. */
  sentenceFunctions: z.array(filterableDiscourseFunctionSchema).optional(),
});
export type RetrieveResult = z.infer<typeof retrieveResultSchema>;

// --- Corpus overview (library-level statistics) ---

export const corpusOverviewSchema = z.object({
  totalPapers: z.number(),
  fullText: z.number(),
  abstractOnly: z.number(),
  byJournalTier: z.record(z.string(), z.number()),
  byYear: z.record(z.string(), z.number()),
  /** The ten journals with most papers, each counted under all its spellings (journalGroupKey) */
  topJournals: z.array(z.object({ journal: z.string(), count: z.number() })),
  recentSearchQueries: z.array(z.string()),
});
export type CorpusOverview = z.infer<typeof corpusOverviewSchema>;

// --- Full-text read row (page-ordered chunks from readPaperChunks) ---

export const fullTextReadRowSchema = z.object({
  id: z.string(),
  objectId: z.string(),
  workId: z.string(),
  content: z.string(),
  objectType: z.string().nullable(),
  /** Dense 0-based per-paper ordinal in reading order (NOT the PDF pageNum). */
  chunkIndex: z.number().int().nonnegative(),
  pageNum: z.number().nullable(),
  workTitle: z.string().nullable(),
  workJournal: z.string().nullable(),
  workYear: z.number().nullable(),
  workDoi: z.string().nullable(),
  fulltextSource: z.string().nullable(),
});
export type FullTextReadRow = z.infer<typeof fullTextReadRowSchema>;

// --- Cached paper reference ---

export const cachedReferenceSchema = z.object({
  refIndex: z.number().nullable(),
  citedDoi: z.string().nullable(),
  citedS2Id: z.string().nullable(),
  citedTitle: z.string(),
  citedAuthors: z.array(z.string()).nullable(),
  citedYear: z.number().nullable(),
  citedJournal: z.string().nullable(),
  source: z.string(),
});
export type CachedReference = z.infer<typeof cachedReferenceSchema>;

// --- Input schema for cacheReferences (all fields optional except citedTitle) ---

export const cacheReferenceInputSchema = z.object({
  refIndex: z.number().optional(),
  citedDoi: z.string().nullable().optional(),
  citedS2Id: z.string().nullable().optional(),
  citedTitle: z.string(),
  citedAuthors: z.array(z.string()).nullable().optional(),
  citedYear: z.number().nullable().optional(),
  citedJournal: z.string().nullable().optional(),
});
export type CacheReferenceInput = z.infer<typeof cacheReferenceInputSchema>;
