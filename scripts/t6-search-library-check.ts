/**
 * T6 queries (six real Deep Research search_library calls, 10-19) replayed through local retrieval only:
 * no reranker, no LLM. For each: the fused page as before, the same page with at most two chunks per
 * paper (11-07 default policy), and the page when hand-written concept groups drive FTS (B5 check).
 */
import { initFromDb } from "@/Lib/Vector/EmbeddingTableRouter";
import { sqlite } from "@/DB/Client";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { capPerWork } from "@/Services/Query/CandidateFusion";
import type { CandidateEvidence, QueryPlan } from "@/Types/Query";

const QUERIES: Array<{ agent: string; query: string; topK: number; concepts: string[][] }> = [
  {
    agent: "evaluator",
    topK: 8,
    query:
      "semaglutide C18 fatty acid side chain Aib8 substitution albumin binding DPP-4 resistance structure-activity",
    concepts: [["semaglutide"], ["albumin"], ["DPP-4", "DPP4", "dipeptidyl peptidase"]],
  },
  {
    agent: "evaluator",
    topK: 6,
    query: "semaglutide GLP-1 receptor affinity IC50 albumin binding ratio potency cAMP",
    concepts: [["semaglutide"], ["GLP-1 receptor", "GLP-1R"], ["affinity", "IC50", "potency"]],
  },
  {
    agent: "writer-section",
    topK: 6,
    query: "semaglutide molecular design acylation albumin binding half-life once weekly",
    concepts: [["semaglutide"], ["albumin"], ["half-life"]],
  },
  {
    agent: "writer-section",
    topK: 6,
    query: "semaglutide estimand treatment policy versus trial product efficacy interpretation",
    concepts: [["semaglutide"], ["estimand"]],
  },
  {
    agent: "reviewer",
    topK: 5,
    query: "STEP 1 semaglutide 2.4 mg 68 weeks body weight change 14.9% placebo estimand",
    concepts: [["STEP 1", "STEP-1"], ["semaglutide"], ["body weight", "weight"]],
  },
  {
    agent: "reviewer",
    topK: 5,
    query: "SOUL oral semaglutide MACE hazard ratio 0.86 secondary kidney composite 8.4% 9.0%",
    concepts: [["SOUL"], ["oral semaglutide", "semaglutide"], ["MACE", "major adverse cardiovascular"]],
  },
];

const titleStmt = sqlite.prepare("select title, year, paper_type as paperType from works where id = ?");
function label(c: CandidateEvidence): string {
  const row = titleStmt.get(c.workId) as
    | { title: string | null; year: number | null; paperType: string | null }
    | undefined;
  return `${(row?.title ?? c.workId).slice(0, 58)} (${row?.year ?? "?"}, ${row?.paperType ?? "?"}) [${c.caption?.slice(0, 24) ?? "-"}]`;
}
function plan(query: string, concepts?: string[][]): QueryPlan {
  return {
    originalQuestion: query,
    cleanedQuestion: query,
    rewrites: [query],
    keyphrases: [query],
    keywords: [],
    queryIntent: "factual",
    ...(concepts != null ? { retrievalConcepts: concepts } : {}),
  };
}
function summarize(name: string, page: CandidateEvidence[]): void {
  const works = new Set(page.map((c) => c.workId));
  console.log(`  ${name}: ${page.length} chunks from ${works.size} papers`);
  for (const c of page) console.log(`     - ${label(c)}`);
}

async function main(): Promise<void> {
  initFromDb();
  for (const [n, q] of QUERIES.entries()) {
    console.log(`\nQ${n + 1} [${q.agent} topK=${q.topK}] ${q.query}`);
    const pool = await localRetrieval(plan(q.query), { scope: "all", allCandidates: true });
    summarize("fused page (before)", pool.slice(0, q.topK));
    summarize("fused page, ≤2 per paper (after)", capPerWork(pool, 2).slice(0, q.topK));
    const withConcepts = await localRetrieval(plan(q.query, q.concepts), { scope: "all", allCandidates: true });
    const page = capPerWork(withConcepts, 2).slice(0, q.topK);
    const shared = page.filter((c) =>
      capPerWork(pool, 2)
        .slice(0, q.topK)
        .some((p) => p.objectId === c.objectId),
    ).length;
    summarize(`with concept groups ${JSON.stringify(q.concepts)} (shared with 'after': ${shared}/${q.topK})`, page);
  }
}

void main();
