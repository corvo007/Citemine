import { z } from "zod";
import { collapseRepeatedPaste } from "@/Types/InputNormalize";
import { evidenceRationaleSchema } from "@/Types/EvidenceRationale";
import { paperMentionsSchema } from "@/Types/Library";
import {
  objectTypeSchema,
  viewTypeSchema,
  sourceModeSchema,
  sciQuartileSchema,
  paperTypeSchema,
  languageCodeSchema,
  extractionIssueSchema,
  sectionKindSchema,
} from "@/Types/Retrieval";

// --- Enums ---

export const searchModeSchema = z.enum(["local", "online", "hybrid", "deep_research"]);
export type SearchMode = z.infer<typeof searchModeSchema>;

export const queryStatusSchema = z.enum(["queued", "searching", "answering", "done", "error", "cancelled"]);
export type QueryStatus = z.infer<typeof queryStatusSchema>;

/** What the user sees as one kind of run: a quick search (local, online or hybrid) or a Deep Research. */
export const queryKindSchema = z.enum(["quick", "deep_research"]);
export type QueryKind = z.infer<typeof queryKindSchema>;

/** GET /api/queries: one page of the run history, newest first; without parameters the latest 50. */
export const queryListParamsSchema = z
  .object({
    libraryId: z.string().optional(),
    search: z.string().trim().max(500).optional(),
    /** Omitted: every group; "ungrouped": runs without a manual group. */
    groupId: z.string().min(1).optional(),
    /** Omitted: both kinds. */
    kind: queryKindSchema.optional(),
    /** Optional keyset cursor, carrying both fields so deleting the cursor row cannot break paging. */
    beforeId: z.string().min(1).optional(),
    beforeCreatedAt: z.string().optional(),
    preview: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    limit: z.coerce.number().int().positive().max(200).default(50),
    offset: z.coerce.number().int().nonnegative().default(0),
  })
  .strict()
  .refine((value) => (value.beforeId == null) === (value.beforeCreatedAt == null), {
    message: "beforeId and beforeCreatedAt must be provided together",
  })
  .refine((value) => value.beforeId == null || value.offset === 0, {
    message: "Use a cursor or an offset, not both",
  });
export type QueryListParams = z.infer<typeof queryListParamsSchema>;

export const retrievalStrategySchema = z.enum(["fts", "ann", "visual"]);
export type RetrievalStrategy = z.infer<typeof retrievalStrategySchema>;

export { sseEventTypeSchema, type SseEventType } from "@/Types/Sse";

// --- Query Filters ---

export { sciQuartileSchema, paperTypeSchema, languageCodeSchema };

/** CiteMine's journal quality tier, as works.source_quality stores it: 1 top, 2 high, 3 medium, 4 low. */
export const sourceQualityTierSchema = z.number().int().min(1).max(4);

export const queryFiltersSchema = z.object({
  minYear: z.number().optional().describe("Earliest publication year (e.g. 2020)"),
  maxYear: z.number().optional().describe("Latest publication year"),
  minCitationCount: z.number().optional().describe("Minimum citation count"),
  minSourceQuality: sourceQualityTierSchema.optional().describe("Min quality tier: 1=top, 2=high, 3=medium, 4=low"),
  minImpactFactor: z.number().optional().describe("Minimum journal Impact Factor"),
  maxSciQuartile: sciQuartileSchema.optional().describe("Max SCI quartile (e.g. 'Q2' includes Q1+Q2)"),
  excludeWarned: z.boolean().optional().describe("Exclude journals flagged by CAS warning list"),
  excludeRetracted: z.boolean().optional().describe("Exclude retracted papers"),
  includePaperTypes: z.array(paperTypeSchema).optional().describe("Only include these paper types"),
  excludePaperTypes: z.array(paperTypeSchema).optional().describe("Exclude these paper types"),
  languages: z.array(languageCodeSchema).optional().describe("ISO 639-1 language codes (e.g. 'en', 'zh', 'ja')"),
});
export type QueryFilters = z.infer<typeof queryFiltersSchema>;

/**
 * Which papers an online search favors among those on topic (11-10, user's choice per question):
 * a field's foundational studies, recent ones (the last three years, as the planner reads "recent"),
 * or both, as before. It reorders the candidates; recent-first also narrows the most-cited recall and
 * the co-citation path to the last three years.
 */
export const literaturePreferenceSchema = z.enum(["balanced", "classic", "recent"]);
export type LiteraturePreference = z.infer<typeof literaturePreferenceSchema>;

// --- Route request body schema (used by Queries route) ---

/** Generous upper bound for POST /api/queries question (supports long Deep Research memos while rejecting unbounded payloads). */
export const MAX_QUERY_QUESTION_CHARS = 50_000;

/** POST /api/queries body */
export const queryBodySchema = z
  .object({
    question: z.string().trim().min(1).max(MAX_QUERY_QUESTION_CHARS).transform(collapseRepeatedPaste),
    searchMode: searchModeSchema.default("local"),
    /** Library to search; omitted or null searches every library. Not for deep_research, which collects its own. */
    libraryId: z.string().min(1).nullable().optional(),
    /**
     * Where an online/hybrid search over every library puts the papers it fetches; required there. A search of
     * one library puts them in that library, so a different target is refused.
     */
    ingestLibraryId: z.string().min(1).optional(),
    filters: queryFiltersSchema.strict().optional(),
    customPrompt: z.string().trim().min(1).optional(),
    /** List mode: return evidence only, skip LLM answer generation.
     *  Only applies to local/online/hybrid modes — ignored for deep_research. */
    listOnly: z.boolean().default(false),
    /** Which papers an online search favors; also how the answer opens. Ignored for deep_research. */
    preference: literaturePreferenceSchema.default("balanced"),
    /**
     * Papers the question cites with @. A quick search always brings their passages into its candidates
     * and still searches as usual; Deep Research reads them first.
     */
    mentions: paperMentionsSchema.default([]),
    /** Dev: skip dedup check, re-acquire even if work already exists (end-to-end benchmarking). */
    fresh: z.boolean().default(false),
  })
  .strict();
export type QueryBody = z.infer<typeof queryBodySchema>;

// --- Query Plan ---

export const queryIntentSchema = z.enum([
  "comparison", // X vs Y, pros/cons, method comparison
  "survey", // broad overview, advances in X, impact of X
  "factual", // specific fact, what method does X use, results of X
  "mechanism", // how does X work, why does X cause Y
  "trend", // recent progress, how has X evolved, timeline
  "controversy", // is X effective, debate around X
  "other", // fallback
]);
export type QueryIntent = z.infer<typeof queryIntentSchema>;

export const queryDomainSchema = z.enum([
  "biomedical", // medicine, pharmacology, clinical, drug discovery, public health
  "life_sciences", // biology, ecology, genetics, molecular biology, neuroscience
  "chemistry", // chemistry, materials science, chemical engineering
  "physics", // physics, astronomy, earth science
  "cs_math", // computer science, mathematics, statistics, AI/ML
  "engineering", // electrical, mechanical, civil, aerospace
  "social_humanities", // social science, humanities, economics, law
  "interdisciplinary", // clearly spans multiple domains
]);
export type QueryDomain = z.infer<typeof queryDomainSchema>;

export const questionAnalysisSchema = z.object({
  objective: z.string().trim().min(1),
  required: z.array(z.string().trim().min(1)).max(8),
  preferred: z.array(z.string().trim().min(1)).max(5),
  excluded: z.array(z.string().trim().min(1)).max(5),
  uncertain: z.array(z.string().trim().min(1)).max(5),
});
export type QuestionAnalysis = z.infer<typeof questionAnalysisSchema>;

/**
 * Terms one concept group holds: room for the alternatives a user lists (seven indications in one
 * question), not only synonyms. Eight per group and their translations kept local FTS at ~8 ms (11-01).
 */
export const MAX_CONCEPT_ALTERNATIVES = 8;

/** AND between concepts; OR within equivalent terms or explicitly allowed alternatives. */
export const retrievalConceptsSchema = z
  .array(z.array(z.string().trim().min(1)).min(1).max(MAX_CONCEPT_ALTERNATIVES))
  .max(3);

export const queryPlanSchema = z.object({
  originalQuestion: z.string(),
  /** Question retaining substantive criteria; only losslessly extracted metadata may be omitted. */
  cleanedQuestion: z.string(),
  /** Explicit question requirements, kept separate from retrieval anchors and metadata filters. */
  questionAnalysis: questionAnalysisSchema.optional(),
  /** Positive lexical anchors only; preferences/exclusions are not mandatory search terms. */
  retrievalConcepts: retrievalConceptsSchema.optional(),
  rewrites: z.array(z.string()),
  keyphrases: z.array(z.string()),
  keywords: z.array(z.string()),
  /** Inferred query intent — drives answer format selection */
  queryIntent: queryIntentSchema,
  /** Filters extracted from natural language (e.g. "只看顶刊" → minSourceQuality: 1) */
  suggestedFilters: queryFiltersSchema.optional(),
  /** Core entities the user is searching for — used for FTS AND constraints */
  coreEntities: z.array(z.string()).optional(),
  /** Supplemental retrieval language: non-English input, or dominant library language for English input */
  sourceLanguage: z.string().optional(),
  /** Rewrites in sourceLanguage for ANN search */
  nativeRewrites: z.array(z.string()).optional(),
  /** Keyphrases in sourceLanguage for lexical search */
  nativeKeyphrases: z.array(z.string()).optional(),
  /** Source-language alternatives aligned by index with retrievalConcepts (local index only) */
  nativeRetrievalConcepts: z.array(z.array(z.string())).optional(),
  /** Inferred academic domain — drives search provider selection */
  domain: queryDomainSchema.optional(),
  /** Specific non-enumerated research subfield for telemetry classification */
  subfield: z.string().optional(),
});
export type QueryPlan = z.infer<typeof queryPlanSchema>;

// --- Candidate Evidence ---

export const candidateEvidenceSchema = z.object({
  viewId: z.string(),
  objectId: z.string(),
  workId: z.string(),
  objectType: objectTypeSchema,
  viewType: viewTypeSchema,
  content: z.string(),
  pageNum: z.number().nullable(),
  caption: z.string().nullable(),
  sourceMode: sourceModeSchema,
  strategy: retrievalStrategySchema,
  rank: z.number(),
  rrfScore: z.number(),
  rerankScore: z.number().nullable(),
  /** Sentence functions present in the passage, one bit each (Types/Discourse.ts). */
  discourseMask: z.number().optional(),
});
export type CandidateEvidence = z.infer<typeof candidateEvidenceSchema>;

// --- Metadata Fallback ---

export const metadataFallbackSchema = z.object({
  title: z.string(),
  abstract: z.string(),
  authors: z.array(z.string()),
  year: z.number().nullable(),
  journal: z.string().nullable(),
  doi: z.string().nullable(),
  rank: z.number(),
  qualityTier: z.number().nullable(),
});
export type MetadataFallback = z.infer<typeof metadataFallbackSchema>;

// --- Online Search Result ---

/** A candidate past the acquisition list, listed by its abstract; `workId` is the stored work it matches. */
export const tailAbstractSchema = z.object({
  abstract: metadataFallbackSchema,
  workId: z.string().nullable(),
});
export type TailAbstract = z.infer<typeof tailAbstractSchema>;

export const onlineSearchResultSchema = z.object({
  ingested: z.array(z.string()),
  /** Abstracts of the acquisition list's papers left without full text: the answer reads these. */
  metadataFallbacks: z.array(metadataFallbackSchema),
  /** Abstracts listed after them for the reader only (11-15, user); the answer does not read them. */
  abstractTail: z.array(tailAbstractSchema),
  embedFailed: z.boolean().optional(),
});
export type OnlineSearchResult = z.infer<typeof onlineSearchResultSchema>;

// --- Route helper schemas ---

export const timingsSchema = z.record(z.string(), z.number());
export const jsonArraySchema = z.array(z.unknown());

// --- Status Step Enums (per pipeline) — frontend imports for i18n key mapping ---

export const queryStepSchema = z.enum([
  "init",
  "degradation",
  "planning",
  "retrieval",
  "online_search",
  "reranking",
  "evidence",
  "answering",
  "explaining",
  "reconnected",
]);
export const reindexStepSchema = z.enum([
  "init",
  "prepare",
  "switch",
  "backfill",
  "reconciliation",
  "cutover",
  "indexing",
  "cancelled",
]);
export const uploadStepSchema = z.enum(["init", "ingesting"]);
export const zoteroStepSchema = z.enum(["init", "import", "export", "sync"]);

export const statusStepSchema = z.enum([
  // Query pipeline
  "init",
  "degradation",
  "planning",
  "retrieval",
  "online_search",
  "reranking",
  "evidence",
  "answering",
  "explaining",
  "reconnected",
  // Reindex pipeline
  "prepare",
  "switch",
  "backfill",
  "reconciliation",
  "cutover",
  "indexing",
  "cancelled",
  // Upload/ingestion
  "ingesting",
  // Zotero
  "import",
  "export",
  "sync",
]);
export type StatusStep = z.infer<typeof statusStepSchema>;

// --- Query Progress ---

export const queryProgressSchema = z.object({
  queryId: z.string(),
  status: queryStatusSchema,
  step: statusStepSchema,
  startedAt: z.number(),
  timings: z.record(z.string(), z.number()),
});
export type QueryProgress = z.infer<typeof queryProgressSchema>;

export const sseStatusEventSchema = z.object({
  step: statusStepSchema,
  detail: z.string(),
  elapsedMs: z.number().optional(),
  /** Query/task ID for reconnection — sent in init and reconnect events */
  queryId: z.string().optional(),
  taskId: z.string().optional(),
});
export type SseStatusEvent = z.infer<typeof sseStatusEventSchema>;

export const sseMediaEntrySchema = z.object({
  mediaType: z.string(),
  url: z.string().nullable(),
  tableMarkdown: z.string().nullable(),
  description: z.string().nullable(),
});
export type SseMediaEntry = z.infer<typeof sseMediaEntrySchema>;

export const sseEvidenceEventSchema = z.object({
  contextId: z.string(),
  rank: z.number().int().nonnegative(),
  paperId: z.string().nullable().optional(),
  summary: z.string(),
  /** Section heading the passage sits under (the evidence object's caption) */
  section: z.string().nullable().optional(),
  /** Retrieval-ordered preview streamed before reranking; the final set replaces it */
  preliminary: z.boolean().optional(),
  score: z.number(),
  rrfScore: z.number().nullable().optional(),
  rerankScore: z.number().nullable().optional(),
  strategy: z.string().nullable().optional(),
  sourceText: z.string().nullable(),
  objectType: z.string().optional(),
  pageNum: z.number().nullable().optional(),
  docTitle: z.string().nullable(),
  docAuthors: z.array(z.string()).nullable(),
  docYear: z.number().nullable(),
  docJournal: z.string().nullable().optional(),
  docDoi: z.string().nullable().optional(),
  /** JCR quartile ("Q1"–"Q4") of the journal, as the paper library shows it */
  docQuartile: z.string().nullable(),
  /** CiteMine's 1–4 quality tier (impact factor + quartile), which quality filters use */
  sourceQuality: z.number().nullable().optional(),
  citationCount: z.number().nullable().optional(),
  fullTextAvailable: z.boolean(),
  pdfUrl: z.string().nullable().optional(),
  fulltextSource: z.string().nullable().optional(),
  externalUrl: z.string().nullable().optional(),
  media: z.array(sseMediaEntrySchema),
  /** Present when the source region was kept despite an extraction problem */
  extractionIssue: extractionIssueSchema.nullable().optional(),
  /** Why the passage bears on the question, once it has been explained */
  rationale: evidenceRationaleSchema.nullable().optional(),
  /** Sentence functions present in the passage, one bit each (Types/Discourse.ts). */
  discourseMask: z.number().optional(),
  /** The part of the paper the passage sits in, when a section above its own heading names it. */
  sectionKind: sectionKindSchema.nullable(),
  /**
   * A quick search with an answer: whether the answer was given this passage. Null or absent on a list-only run,
   * a follow-up's passages and a retrieval preview.
   */
  readByAnswer: z.boolean().nullable().optional(),
  /** The passage is of a paper the question cites with @; absent otherwise. */
  mentioned: z.boolean().optional(),
});
export type SseEvidenceEvent = z.infer<typeof sseEvidenceEventSchema>;

/** POST /api/queries/:id/explain — On-demand Stage 2 rationale generation for unread or unexplained passages. */
export const explainQueryScopeSchema = z.enum(["unread", "missing"]);
export type ExplainQueryScope = z.infer<typeof explainQueryScopeSchema>;
export const explainQueryBodySchema = z
  .object({
    scope: explainQueryScopeSchema.default("unread"),
  })
  .strict();
export type ExplainQueryBody = z.infer<typeof explainQueryBodySchema>;

// --- Progress Event ---

export {
  progressEventSchema,
  progressLevelSchema,
  progressStatusSchema,
  type ProgressEvent,
  type ProgressLevel,
  type ProgressStatus,
} from "@/Types/Progress";
