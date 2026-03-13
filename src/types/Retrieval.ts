/** Evidence object classification */
export type ObjectType = "text" | "table" | "chart" | "diagram" | "image";

/** Retrieval view type */
export type ViewType =
  | "lexical_text"
  | "dense_summary"
  | "caption_text"
  | "structure_summary"
  | "table_row"
  | "keywords"
  | "visual_embedding";

/** Paper source mode */
export type SourceMode = "local" | "online";

// --- Semantic Scholar ---

/** Semantic Scholar paper result */
export interface S2Paper {
  paperId: string;
  externalIds: { DOI?: string } | null;
  title: string;
  authors: Array<{ name: string }>;
  year: number | null;
  citationCount: number | null;
  isOpenAccess: boolean;
  openAccessPdf: { url: string } | null;
  abstract: string | null;
  journal: { name: string } | null;
  isRetracted: boolean;
}

// --- Normalized paper metadata (cross-provider) ---

/** Normalized paper metadata across search providers */
export interface NormalizedPaper {
  doi: string | null;
  title: string;
  authors: string[];
  year: number | null;
  citationCount: number | null;
  isRetracted: boolean;
  pdfUrl: string | null;
  journal: string | null;
  abstract: string | null;
  /** Attached after journal quality lookup — not set by search providers */
  quality?: JournalQuality;
}

// --- Journal Quality ---

/** Cached journal quality data (union of easyScholar + OpenAlex fields) */
export interface JournalQuality {
  /** 1=top, 2=high, 3=medium, 4=low */
  tier: number;
  /** JCR Impact Factor (easyScholar only) */
  impactFactor: number | null;
  /** JCR SCI quartile Q1-Q4 (easyScholar only) */
  sciQuartile: string | null;
  /** 中科院升级版分区 (easyScholar only) */
  sciUpZone: string | null;
  /** 中科院预警 (easyScholar only) */
  isWarned: boolean;
  /** Data source */
  source: "easyscholar" | "openalex";
}

// --- OCR & Ingestion ---

/**
 * OCR-parsed region from PaddleOCR markdown output.
 * One region = one logical block (paragraph, table, image reference).
 */
export interface OcrRegion {
  type: ObjectType;
  pageNum: number;
  content: string;
  caption: string | null;
  imagePath: string | null;
}

/** Input to the ingestion pipeline */
export interface IngestionInput {
  workId: string;
  pdfPath: string;
  sourceMode: SourceMode;
  metadata?: {
    title?: string;
    doi?: string;
    authors?: string[];
    year?: number;
    journal?: string;
    pdfUrl?: string;
  };
}

/** An EvidenceObject bundled with its RetrievalViews */
export interface ProjectedObject {
  objectType: ObjectType;
  pageNum: number;
  caption: string | null;
  semanticSummary: string | null;
  rawPayload: string;
  views: Array<{
    viewType: ViewType;
    content: string;
    metadata: string | null;
  }>;
}

/** LanceDB embedding record — uses number[] for Bun compatibility */
export interface EmbeddingRecord {
  id: string;
  vector: number[];
  objectId: string;
  workId: string;
  viewType: string;
  objectType: string;
  pageNum: number;
  caption: string;
  sourceMode: string;
}
