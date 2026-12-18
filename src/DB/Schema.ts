import { sqliteTable, text, integer, real, uniqueIndex, index, primaryKey } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// --- Libraries ---

export const libraries = sqliteTable("libraries", {
  id: text("id").primaryKey(), // slug: 'default', 'quantum-computing'
  displayName: text("display_name").notNull(),
  description: text("description"),
  /** 'user' for libraries the user made; 'deep_research' for the paper set a DR run collected. */
  origin: text("origin", { enum: ["user", "deep_research"] })
    .notNull()
    .default("user"),
  createdAt: text("created_at").default(sql`(datetime('now'))`),
  lastAccessedAt: text("last_accessed_at").default(sql`(datetime('now'))`),
  zoteroSyncVersion: integer("zotero_sync_version"),
  zoteroServerId: text("zotero_server_id"), // Zotero instance the sync version belongs to (Zotero 10+)
  /** The Zotero collection the sync version follows; null with a version = the whole Zotero library. */
  zoteroCollectionKey: text("zotero_collection_key"),
  /** When the sync version was last recorded (ISO 8601). */
  zoteroSyncedAt: text("zotero_synced_at"),
});

// --- 检索领域 ---

export const works = sqliteTable(
  "works",
  {
    id: text("id").primaryKey(),
    fileLocation: text("file_location").notNull(),
    title: text("title"),
    doi: text("doi"),
    authors: text("authors"), // JSON array
    year: integer("year"),
    journal: text("journal"),
    citationCount: integer("citation_count"),
    sourceQuality: integer("source_quality"),
    isRetracted: integer("is_retracted").default(0),
    pdfUrl: text("pdf_url"),
    contentHash: text("content_hash"),
    titleFingerprint: text("title_fingerprint"), // normalized title+year+author hash for cross-source dedup
    sourceMode: text("source_mode").notNull(), // 'local' | 'online' | 'zotero'
    embeddingStatus: text("embedding_status").notNull().default("ready"), // 'pending' | 'ready' | 'reextracting' | 'not_required'
    zoteroItemKey: text("zotero_item_key"), // Zotero item key for dedup + future sync
    abstract: text("abstract"),
    s2Id: text("s2_id"), // Semantic Scholar paper ID
    landingPageUrl: text("landing_page_url"), // Publisher landing page for HTML scraping
    publisherDomain: text("publisher_domain"), // Publisher domain for fulltext strategy matching
    impactFactor: real("impact_factor"), // JCR Impact Factor
    sciQuartile: text("sci_quartile"), // Q1-Q4
    // Cross-source identifiers
    pmid: text("pmid"),
    pmcid: text("pmcid"),
    arxivId: text("arxiv_id"),
    // Citation metadata
    volume: text("volume"),
    issue: text("issue"),
    pages: text("pages"),
    paperType: text("paper_type"), // article | review | preprint | dataset | ...
    // Filtering metadata
    isOpenAccess: integer("is_open_access").default(0),
    language: text("language"),
    publisher: text("publisher"),
    primaryCategory: text("primary_category"),
    // Observability: how was content acquired?
    fulltextSource: text("fulltext_source"), // 'html_api' | 'pdf_ocr' | 'cross_library' | 'abstract_only'
    acquisitionTrace: text("acquisition_trace"), // JSON: [{provider,success,error?,durationMs,category?}]
    sources: text("sources"), // JSON array of search provider names that returned this paper (provenance, search-side only)
    discourseStatus: text("discourse_status", { enum: ["pending", "processing", "ready", "failed", "skipped"] })
      .notNull()
      .default("pending"),
    createdAt: text("created_at").default(sql`(datetime('now'))`),
  },
  (table) => [
    uniqueIndex("idx_works_doi").on(table.doi),
    // DOIs are case-insensitive and sources differ in case (Semantic Scholar sends 10.1007/S10508-…):
    // every DOI lookup compares COLLATE NOCASE (IngestionRepository sameDoi), which only this index serves.
    index("idx_works_doi_nocase").on(sql`${table.doi} COLLATE NOCASE`),
    uniqueIndex("idx_works_hash").on(table.contentHash),
    index("idx_works_year").on(table.year),
    index("idx_works_citations").on(table.citationCount),
    index("idx_works_zotero_key").on(table.zoteroItemKey),
    index("idx_works_title_fp").on(table.titleFingerprint),
    index("idx_works_embed_status").on(table.embeddingStatus),
    index("idx_works_discourse_status").on(table.discourseStatus),
  ],
);

export const libraryWorks = sqliteTable(
  "library_works",
  {
    libraryId: text("library_id")
      .notNull()
      .references(() => libraries.id, { onDelete: "cascade" }),
    workId: text("work_id")
      .notNull()
      .references(() => works.id, { onDelete: "cascade" }),
    addedAt: text("added_at").default(sql`(datetime('now'))`),
  },
  (table) => [
    primaryKey({ columns: [table.libraryId, table.workId] }),
    index("idx_library_works_work").on(table.workId),
  ],
);

export const evidenceObjects = sqliteTable(
  "evidence_objects",
  {
    id: text("id").primaryKey(),
    workId: text("work_id")
      .notNull()
      .references(() => works.id, { onDelete: "cascade" }),
    objectType: text("object_type").notNull(), // text|table|chart|diagram|image
    pageNum: integer("page_num"),
    sourcePage: integer("source_page"),
    caption: text("caption"),
    semanticSummary: text("semantic_summary"),
    rawPayload: text("raw_payload"), // JSON
  },
  (table) => [
    index("idx_eo_work").on(table.workId),
    index("idx_eo_type").on(table.objectType),
    index("idx_eo_work_page").on(table.workId, table.pageNum),
  ],
);

export const retrievalViews = sqliteTable(
  "retrieval_views",
  {
    id: text("id").primaryKey(),
    workId: text("work_id").notNull(),
    objectId: text("object_id")
      .notNull()
      .references(() => evidenceObjects.id, { onDelete: "cascade" }),
    objectType: text("object_type"),
    viewType: text("view_type").notNull(),
    pageNum: integer("page_num"),
    content: text("content").notNull(),
    metadata: text("metadata"), // JSON
    /** One bit per sentence function (Types/Discourse.ts) that a sentence of this passage has above its threshold. */
    discourseMask: integer("discourse_mask").default(0).notNull(),
  },
  (table) => [
    index("idx_rv_object").on(table.objectId),
    index("idx_rv_work").on(table.workId),
    index("idx_rv_type").on(table.viewType),
    index("idx_rv_work_page").on(table.workId, table.pageNum),
  ],
);

/**
 * The classifier's label for every sentence of a text passage. Offsets are into the passage body (the view's
 * text without its "Title > Heading: " header), in UTF-16 units; the text itself is not stored again.
 */
export const paperDiscourseSpans = sqliteTable(
  "paper_discourse_spans",
  {
    viewId: text("view_id")
      .notNull()
      .references(() => retrievalViews.id, { onDelete: "cascade" }),
    sentenceIdx: integer("sentence_idx").notNull(),
    workId: text("work_id")
      .notNull()
      .references(() => works.id, { onDelete: "cascade" }),
    /** Index into DISCOURSE_FUNCTIONS. */
    labelId: integer("label_id").notNull(),
    /** Calibrated probability of the predicted label. */
    confidence: real("confidence").notNull(),
    charStart: integer("char_start").notNull(),
    charEnd: integer("char_end").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.viewId, table.sentenceIdx] }),
    index("idx_pds_work_label").on(table.workId, table.labelId),
  ],
);

// --- 查询结果 ---

export const queries = sqliteTable(
  "queries",
  {
    id: text("id").primaryKey(),
    question: text("question").notNull(),
    /** A short name for the run, generated from the question; null until it is generated (or if that failed). */
    title: text("title"),
    searchMode: text("search_mode").notNull(), // local|online|hybrid|deep_research
    /** See libraryScope; null for a search over every library that ingests nothing (and a DR run before its collection). */
    libraryId: text("library_id").references(() => libraries.id, { onDelete: "set null" }),
    status: text("status").notNull().default("queued"),
    /** 'library' searched library_id; 'all' searched every library (library_id is then the ingest target, if any). */
    libraryScope: text("library_scope", { enum: ["library", "all"] })
      .notNull()
      .default("library"),
    /** A quick search that returned its evidence without generating an answer. */
    listOnly: integer("list_only", { mode: "boolean" }).notNull().default(false),
    /** Which papers an online search favored among those on topic (a rerun keeps it). */
    preference: text("literature_preference", { enum: ["balanced", "classic", "recent"] })
      .notNull()
      .default("balanced"),
    /** JSON PaperMention[]: papers the question cites with @ (a rerun cites them again). */
    mentions: text("mentions").notNull().default("[]"),
    /** List-only: JSON EvidenceConcepts, the planner's retrieval concepts the passages are checked against. */
    concepts: text("concepts"),
    /** List-only: JSON question aspects the passages' rationales name. */
    aspects: text("aspects"),
    /** List-only: JSON EvidenceRationaleNotice when explanations were skipped (no judge) or failed; null otherwise. */
    rationaleNotice: text("rationale_notice"),
    answer: text("answer"),
    rawAnswer: text("raw_answer"),
    references: text("references"), // JSON
    cost: real("cost"),
    duration: real("duration"),
    timings: text("timings"), // JSON
    candidateTrace: text("candidate_trace"), // JSON
    createdAt: text("created_at").default(sql`(datetime('now'))`),
    completedAt: text("completed_at"),
    errorMessage: text("error_message"),
    /** The ApiError code of the failure (AUTH_ERROR: the provider rejected the key), so a reopened run says what to fix. */
    errorCode: text("error_code"),
  },
  (table) => [
    index("idx_queries_status").on(table.status),
    index("idx_queries_created").on(table.createdAt),
    index("idx_queries_created_id").on(table.createdAt, table.id),
    index("idx_queries_library").on(table.libraryId),
    index("idx_queries_library_created").on(table.libraryId, table.createdAt),
    index("idx_queries_library_created_id").on(table.libraryId, table.createdAt, table.id),
    index("idx_queries_status_library").on(table.status, table.libraryId),
  ],
);

/** Manual answer folders are independent of the libraries holding their papers. */
export const queryGroups = sqliteTable("query_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

export const queryGroupMembers = sqliteTable(
  "query_group_members",
  {
    queryId: text("query_id")
      .primaryKey()
      .references(() => queries.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => queryGroups.id, { onDelete: "cascade" }),
  },
  (table) => [index("idx_query_group_members_group_query").on(table.groupId, table.queryId)],
);

export const queryFilters = sqliteTable("query_filters", {
  queryId: text("query_id")
    .primaryKey()
    .references(() => queries.id, { onDelete: "cascade" }),
  minYear: integer("min_year"),
  maxYear: integer("max_year"),
  minCitationCount: integer("min_citation_count"),
  minSourceQuality: integer("min_source_quality"),
  minImpactFactor: real("min_impact_factor"),
  maxSciQuartile: text("max_sci_quartile"),
  excludeWarned: integer("exclude_warned").default(0),
  excludeRetracted: integer("exclude_retracted").default(0),
});

export const contexts = sqliteTable(
  "contexts",
  {
    queryId: text("query_id")
      .notNull()
      .references(() => queries.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    workId: text("work_id").references(() => works.id, { onDelete: "set null" }),
    summary: text("summary").notNull(),
    score: integer("score").notNull(),
    sourceText: text("source_text"),
    docTitle: text("doc_title"),
    docAuthors: text("doc_authors"),
    docYear: integer("doc_year"),
    docJournal: text("doc_journal"),
    docDoi: text("doc_doi"),
    docCitation: text("doc_citation"),
    docSourceQuality: integer("doc_source_quality"),
    docCitationCount: integer("doc_citation_count"),
    docIsRetracted: integer("doc_is_retracted"),
    fullTextAvailable: integer("full_text_available").notNull().default(1),
    objectType: text("object_type"),
    pageNum: integer("page_num"),
    rank: integer("rank"),
    rrfScore: real("rrf_score"),
    rerankScore: real("rerank_score"),
    strategy: text("strategy"),
    /** JSON ExtractionIssue when the source region was kept despite an extraction problem */
    extractionIssue: text("extraction_issue"),
    section: text("section"),
    /** List-only: JSON EvidenceRationale, why the passage bears on the question. */
    rationale: text("rationale"),
    /**
     * Whether the run's answer was given this passage (the first `retrieval.answerPassages`, every passage of a
     * paper the question cites, the acquisition list's abstracts, and the tail abstracts that fill the rest of
     * `answerPassages`). Null when no answer was asked for (list-only) and before 11-15.
     */
    readByAnswer: integer("read_by_answer", { mode: "boolean" }),
  },
  (table) => [
    primaryKey({ columns: [table.queryId, table.id] }),
    index("idx_contexts_query_rank").on(table.queryId, table.rank),
    // Deleting a work sets its contexts' work_id to null; without this each deleted work scanned contexts.
    index("idx_contexts_work").on(table.workId),
  ],
);

export const media = sqliteTable(
  "media",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    queryId: text("query_id")
      .notNull()
      .references(() => queries.id, { onDelete: "cascade" }),
    contextId: text("context_id").notNull(),
    mediaIndex: integer("media_index").notNull(),
    mediaType: text("media_type").notNull(),
    filePath: text("file_path"),
    tableMarkdown: text("table_markdown"),
    description: text("description"),
    pageNum: integer("page_num"),
  },
  (table) => [index("idx_media_query").on(table.queryId, table.contextId)],
);

// --- Journal Quality Cache ---

export const journalQualityCache = sqliteTable(
  "journal_quality_cache",
  {
    journalName: text("journal_name").primaryKey(),
    qualityTier: integer("quality_tier").notNull(), // 1=top, 2=high, 3=medium, 4=low
    impactFactor: real("impact_factor"),
    sciQuartile: text("sci_quartile"), // Q1-Q4
    sciUpZone: text("sci_up_zone"), // 中科院升级版分区 text (e.g. "1区")
    isWarned: integer("is_warned").default(0), // 中科院预警
    source: text("source").notNull(), // "easyscholar" | "openalex"
    rawData: text("raw_data"), // full JSON from provider
    fetchedAt: text("fetched_at").default(sql`(datetime('now'))`),
  },
  (table) => [
    index("idx_jqc_tier").on(table.qualityTier),
    index("idx_jqc_journal_fetched").on(table.journalName, table.fetchedAt),
  ],
);

// --- Settings ---

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey().default(1),
  payload: text("payload").notNull().default("{}"),
  version: integer("version").notNull().default(0),
  reindexRequired: integer("reindex_required").default(0),
  embeddedWithModel: text("embedded_with_model"),
  embeddedWithDimensions: integer("embedded_with_dimensions"),
  activeEmbeddingTable: text("active_embedding_table").default("embeddings"),
  reindexCheckpoint: text("reindex_checkpoint"),
  /** SHA-256 of the startup env values last written into `payload` (see applyStartupEnv). */
  appliedEnv: text("applied_env"),
  updatedAt: text("updated_at").default(sql`(datetime('now'))`),
});

// Presets are stored as files at ${DATA_DIR}/presets/<name>.json — no DB table.

// --- Embedding provenance: the embedding identity each completed vector table was built with ---

export const embeddingProvenance = sqliteTable("embedding_provenance", {
  /** The LanceDB table (embeddings / embeddings_shadow) */
  tableName: text("table_name").primaryKey(),
  identityJson: text("identity_json").notNull(),
  fingerprint: text("fingerprint").notNull(),
  completedAt: text("completed_at").notNull(),
});

// --- Paper References (lazy-loaded from S2 API or HTML scraping) ---

export const paperReferences = sqliteTable(
  "paper_references",
  {
    id: text("id").primaryKey(),
    workId: text("work_id")
      .notNull()
      .references(() => works.id, { onDelete: "cascade" }),
    refIndex: integer("ref_index"), // [1], [2]... position in paper
    citedDoi: text("cited_doi"),
    citedS2Id: text("cited_s2_id"),
    citedTitle: text("cited_title").notNull(),
    citedAuthors: text("cited_authors"), // JSON array
    citedYear: integer("cited_year"),
    citedJournal: text("cited_journal"),
    source: text("source").notNull(), // "s2_api" | "html_scrape" | "ocr_extract"
    fetchedAt: text("fetched_at").default(sql`(datetime('now'))`),
  },
  (table) => [
    index("idx_refs_work").on(table.workId),
    index("idx_refs_cited_doi").on(table.citedDoi),
    index("idx_refs_cited_s2").on(table.citedS2Id),
  ],
);

// --- DR Event Log (SSE 事件持久化) ---

export const drEvents = sqliteTable(
  "dr_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    queryId: text("query_id")
      .notNull()
      .references(() => queries.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    eventType: text("event_type").notNull(),
    data: text("data").notNull(), // JSON blob — no field-level queries needed
    createdAt: text("created_at").default(sql`(datetime('now'))`),
  },
  (table) => [uniqueIndex("idx_dr_events_query_seq").on(table.queryId, table.seq)],
);

/**
 * A DR run's evidence, one row per item: the events that show it (sections, the report's facts) and
 * its checkpoint carry the ids. Latest write wins: the run refreshes an item as it learns more.
 * A rowid table: large values overflow far worse in a WITHOUT ROWID one.
 */
export const drRunEvidence = sqliteTable(
  "dr_run_evidence",
  {
    queryId: text("query_id")
      .notNull()
      .references(() => queries.id, { onDelete: "cascade" }),
    canonicalId: text("canonical_id").notNull(),
    kind: text("kind").notNull(),
    data: text("data").notNull(), // JSON DrStoredEvidence
  },
  (table) => [uniqueIndex("idx_dr_run_evidence_item").on(table.queryId, table.canonicalId)],
);

/** A DR run's latest stage checkpoint (internal resume state, never sent to the page). */
export const drCheckpoints = sqliteTable("dr_checkpoints", {
  queryId: text("query_id")
    .primaryKey()
    .references(() => queries.id, { onDelete: "cascade" }),
  stage: text("stage").notNull(),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`(datetime('now'))`),
  data: text("data").notNull(), // JSON StoredDrCheckpoint
});

/** Follow-up questions asked on a finished run, in order. */
export const followUps = sqliteTable(
  "followups",
  {
    id: text("id").primaryKey(),
    queryId: text("query_id")
      .notNull()
      .references(() => queries.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    question: text("question").notNull(),
    quote: text("quote"),
    mentions: text("mentions").notNull().default("[]"), // JSON PaperMention[] — papers the question cites with @
    answer: text("answer").notNull().default(""),
    evidence: text("evidence").notNull().default("[]"), // JSON FollowUpEvidence[] — cited passages and records this turn found
    status: text("status").notNull().default("running"), // running | done | error | cancelled
    error: text("error"),
    /** The ApiError code of the failure, as queries.errorCode: a reopened turn says what to fix. */
    errorCode: text("error_code"),
    createdAt: text("created_at").default(sql`(datetime('now'))`),
  },
  (table) => [uniqueIndex("idx_followups_query_seq").on(table.queryId, table.seq)],
);

/**
 * The user's rating of a quick-search answer, a Deep Research report or a follow-up turn: one row per
 * rated result, replaced when the user rates it again. Submitting it also sends a feedback file with
 * the run to the run collector (Services/Feedback/Feedback.ts).
 */
export const feedback = sqliteTable(
  "feedback",
  {
    /** The rated result's own ID (the follow-up's, else the query's): one row per result. */
    id: text("id").primaryKey(),
    queryId: text("query_id")
      .notNull()
      .references(() => queries.id, { onDelete: "cascade" }),
    /** The rated follow-up turn; null when the run's own answer or report is rated. */
    followUpId: text("followup_id").references(() => followUps.id, { onDelete: "cascade" }),
    rating: text("rating", { enum: ["up", "down"] }).notNull(),
    /** JSON FeedbackTag[]. */
    tags: text("tags").notNull().default("[]"),
    comment: text("comment"),
    /** The feedback file's key in the run collector; null when this build has no collector. */
    fileKey: text("file_key"),
    createdAt: text("created_at").default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").default(sql`(datetime('now'))`),
  },
  (table) => [index("idx_feedback_query").on(table.queryId)],
);
