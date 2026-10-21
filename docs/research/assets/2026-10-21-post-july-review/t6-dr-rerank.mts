// T6: cost and effect of reranking in DR search_library (same single-route plan as executeSearchLibrary).
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
const target = process.env["CITEMINE_DATA_DIR"];
if (target == null || resolve(target) === resolve("data")) throw new Error("Use an isolated copy (CITEMINE_DATA_DIR).");
const { sqlite } = await import("@/DB/Client");
const { initFromDb } = await import("@/Lib/EmbeddingTableRouter");
const { localRetrieval } = await import("@/Services/Query/LocalRetrieval");
const { rerank } = await import("@/Services/Query/Reranker");
initFromDb();
const libs = (sqlite.prepare("select id from libraries").all() as { id: string }[]).map((r) => r.id);
const queries = JSON.parse(readFileSync(process.argv[2], "utf8")) as { agent: string; query: string; topK: number }[];
const title = sqlite.prepare("select title from works where id = ?");
const body = (c: { content: string }) => {
  const i = c.content.lastIndexOf("> ");
  return (i >= 0 ? c.content.slice(i + 2) : c.content).replace(/\s+/g, " ");
};
let sumRecall = 0, sumRerank = 0, sumOverlap = 0, sumK = 0;
for (const [n, q] of queries.entries()) {
  const plan = { originalQuestion: q.query, cleanedQuestion: q.query, rewrites: [q.query], keyphrases: [q.query], keywords: [], queryIntent: "factual" as const };
  const t0 = Date.now();
  const pool = await localRetrieval(plan, { libraryIds: libs, allCandidates: true });
  const recallMs = Date.now() - t0;
  const t1 = Date.now();
  const reranked = await rerank(q.query, pool);
  const rerankMs = Date.now() - t1;
  const rrfTop = pool.slice(0, q.topK);
  const rrTop = reranked.slice(0, q.topK);
  const overlap = rrTop.filter((c) => rrfTop.some((r) => r.objectId === c.objectId)).length;
  sumRecall += recallMs; sumRerank += rerankMs; sumOverlap += overlap; sumK += q.topK;
  console.log(`Q${n + 1} [${q.agent} topK=${q.topK}] pool=${pool.length} recall=${recallMs}ms rerank=${rerankMs}ms | top-K shared=${overlap}/${q.topK}`);
  const sat = reranked.filter((c) => (c.rerankScore ?? 0) >= 0.99).length;
  const top1 = rrfTop[0];
  const top1Rank = reranked.findIndex((c) => c.objectId === top1?.objectId) + 1;
  const top1Title = (title.get(top1.workId) as { title: string } | undefined)?.title ?? "";
  console.log(
    `   saturated(>=0.99)=${sat}/${pool.length} | RRF#1 reranked to #${top1Rank} (score ${(reranked[top1Rank - 1]?.rerankScore ?? NaN).toFixed(3)}) :: ${top1Title.slice(0, 60)}`,
  );
  if (n === 4) {
    const show = (label: string, list: typeof pool) =>
      list.slice(0, 4).forEach((c, i) =>
        console.log(`   ${label}${i + 1} ${c.rerankScore != null ? `(${c.rerankScore.toFixed(2)}) ` : ""}${((title.get(c.workId) as { title: string } | undefined)?.title ?? "").slice(0, 45)} :: ${body(c).slice(0, 110)}`),
      );
    show("RRF ", rrfTop);
    show("RR  ", rrTop);
  }
}
console.log(`mean recall=${Math.round(sumRecall / queries.length)}ms mean rerank=${Math.round(sumRerank / queries.length)}ms | top-K shared overall=${sumOverlap}/${sumK}`);
process.exit(0);
