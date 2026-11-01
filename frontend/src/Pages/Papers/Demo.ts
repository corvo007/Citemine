import type {
  PaperChunk,
  PaperFullTextFilter,
  PaperMetadata,
  PaperSortBy,
  PaperSortDir,
  PaperStatsResponse,
  RelatedPaper,
} from "@/Lib/Api/Types";
import { CHUNK_WINDOW } from "./Shared";

export function filterDemoPapers(
  papers: PaperMetadata[],
  filters: {
    q: string;
    fullText: PaperFullTextFilter;
    sortBy: PaperSortBy;
    sortDir: PaperSortDir;
    limit: number;
    offset: number;
  },
) {
  const needle = filters.q.trim().toLowerCase();
  let result = papers;
  if (needle.length > 0) {
    result = result.filter((paper) =>
      [paper.title, paper.journal, paper.doi ?? "", ...paper.authors].join(" ").toLowerCase().includes(needle),
    );
  }
  if (filters.fullText !== "all")
    result = result.filter((paper) => paper.fullTextAvailable === (filters.fullText === "true"));
  const direction = filters.sortDir === "asc" ? 1 : -1;
  result = [...result].sort((a, b) => {
    const av = a[filters.sortBy];
    const bv = b[filters.sortBy];
    if (typeof av === "string" || typeof bv === "string")
      return direction * String(av ?? "").localeCompare(String(bv ?? ""));
    return direction * ((av ?? -Infinity) - (bv ?? -Infinity));
  });
  return { papers: result.slice(filters.offset, filters.offset + filters.limit), total: result.length };
}

export function buildDemoStats(papers: PaperMetadata[]): PaperStatsResponse {
  const fullTextCount = papers.filter((paper) => paper.fullTextAvailable).length;
  const byYear: Record<string, number> = {};
  const byJournalTier: Record<string, number> = {};
  const sourceCounts = new Map<string | null, number>();
  for (const paper of papers) {
    byYear[String(paper.year)] = (byYear[String(paper.year)] ?? 0) + 1;
    byJournalTier[paper.quartile ?? "unknown"] = (byJournalTier[paper.quartile ?? "unknown"] ?? 0) + 1;
    sourceCounts.set(paper.fulltextSource, (sourceCounts.get(paper.fulltextSource) ?? 0) + 1);
  }
  return {
    overview: {
      totalPapers: papers.length,
      fullText: fullTextCount,
      abstractOnly: papers.length - fullTextCount,
      byJournalTier,
      byYear,
      topJournals: [...new Set(papers.map((paper) => paper.journal))]
        .slice(0, 10)
        .map((journal) => ({ journal, count: papers.filter((paper) => paper.journal === journal).length })),
      recentSearchQueries: [],
    },
    sources: [...sourceCounts.entries()].map(([mode, count]) => ({ mode, count })),
  };
}

export function buildDemoChunks(paper: PaperMetadata, start: number): PaperChunk[] {
  return Array.from({ length: CHUNK_WINDOW }, (_, index) => {
    const chunkIndex = start + index;
    return {
      objectId: `${paper.paperId}-chunk-${chunkIndex}`,
      paperId: paper.paperId,
      chunkIndex,
      section: null,
      content:
        chunkIndex === 0
          ? (paper.abstract ?? "Demo chunk text.")
          : `Demo chunk ${chunkIndex} from ${paper.title}. This fixture stays isolated behind demo mode.`,
      objectType: "text",
      paperTitle: paper.title,
      authors: paper.authors,
      journal: paper.journal,
      year: paper.year,
      doi: paper.doi,
    };
  });
}

export function runDemoUpload(
  files: File[],
  emit: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
) {
  const taskId = `demo-upload-${Date.now()}`;
  timers.push(setTimeout(() => emit({ type: "status", data: { step: "init", detail: "Upload started", taskId } }), 80));
  timers.push(
    setTimeout(
      () =>
        emit({
          type: "progress",
          data: {
            level: "paper",
            status: "progress",
            message: `Parsing ${files[0]?.name ?? "PDF"}`,
            workId: "demo-upload",
            paperTitle: files[0]?.name,
          },
        }),
      500,
    ),
  );
  timers.push(
    setTimeout(
      () =>
        emit({
          type: "upload_result",
          data: {
            total: files.length,
            ingested: files.length,
            duplicates: 0,
            failed: 0,
            abstractOnly: 0,
            cancelled: 0,
            results: files.map((_, i) => ({ workId: `demo-${i}`, status: "ingested" })),
          },
        }),
      1100,
    ),
  );
  timers.push(setTimeout(() => emit({ type: "done", data: {} }), 1300));
}


export const DEMO_PAPERS: PaperMetadata[] = [
  {
    paperId: "demo-paper-1",
    title: "Covalent BTK inhibitors and long-term outcomes in chronic lymphocytic leukemia",
    authors: ["A. Johnson", "M. Chen", "R. Patel"],
    journal: "Blood",
    year: 2024,
    doi: "10.1000/demo-btk-1",
    impactFactor: 20.3,
    quartile: "Q1",
    citationCount: 128,
    abstract:
      "Long-term follow-up confirms durable disease control with covalent BTK inhibition while highlighting resistance and tolerability constraints.",
    fullTextAvailable: true,
    fulltextSource: "pdf_ocr",
    hasLocalPdf: true,
    isRetracted: false,
    paperType: "article",
    volume: "142",
    issue: "3",
    pages: "410-424",
  },
  {
    paperId: "demo-paper-2",
    title: "Non-covalent BTK inhibition after C481S-mediated resistance",
    authors: ["S. Garcia", "L. Wang"],
    journal: "Journal of Clinical Oncology",
    year: 2023,
    doi: "10.1000/demo-btk-2",
    impactFactor: 45.4,
    quartile: "Q1",
    citationCount: 86,
    abstract:
      "Reversible BTK inhibitors retain activity in patients previously exposed to covalent agents, including C481S-mutated disease.",
    fullTextAvailable: true,
    fulltextSource: "html_api",
    hasLocalPdf: false,
    isRetracted: false,
    paperType: "clinical_trial",
    volume: "41",
    issue: "12",
    pages: "2210-2221",
  },
  {
    paperId: "demo-paper-3",
    title: "Comparative selectivity of second-generation BTK inhibitors",
    authors: ["N. Smith", "T. Ito", "H. Lee"],
    journal: "Leukemia",
    year: 2022,
    doi: null,
    impactFactor: 12.8,
    quartile: "Q1",
    citationCount: 52,
    abstract:
      "Second-generation inhibitors reduce off-target kinase binding, but clinical tolerability depends on patient history and comorbidity patterns.",
    fullTextAvailable: false,
    fulltextSource: "abstract_only",
    hasLocalPdf: false,
    isRetracted: false,
    paperType: "review",
    volume: null,
    issue: null,
    pages: null,
  },
];

export const DEMO_RELATED: RelatedPaper[] = [
  {
    candidateId: "cand-demo-1",
    inCorpus: null,
    doi: "10.1000/related-1",
    s2Id: "S2-DEMO-1",
    title: "Resistance mechanisms after targeted kinase inhibition in B-cell malignancies",
    authors: ["D. Miller", "E. Novak"],
    year: 2024,
    journal: "Cancer Discovery",
    citationCount: 34,
    isOpenAccess: true,
    abstract: "Demo related paper.",
  },
];
