// T3: same recalled pool, July policy (cap<=2/paper before rerank, one request) vs HEAD (rerank all objects, batched).
import { sqlite } from "@/DB/Client";
import { initFromDb } from "@/Lib/EmbeddingTableRouter";
import { getSettings } from "@/Services/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { fuseCandidates, bestViewPerObject } from "@/Services/Query/CandidateFusion";
import { rerank } from "@/Services/Query/Reranker";
import { createRerankerProvider } from "@/Providers/Reranker/Factory";

initFromDb();
const libs = (sqlite.prepare("select id from libraries").all() as { id: string }[]).map((r) => r.id);
const questions = [
  "What tumor-to-blood boron concentration ratios does BPA achieve in BNCT clinical studies?",
  "Does semaglutide reduce major adverse cardiovascular events in patients with type 2 diabetes?",
  "硼中子俘获治疗中BPA和BSH的肿瘤选择性有何差异？",
  "What are the off-target risks of in vivo base editing of PCSK9?",
];
const cfg = getSettings().reranker;
const provider = createRerankerProvider(cfg);
const rows: string[] = [];
for (const [i, q] of questions.entries()) {
  const tp = Date.now();
  const plan = await planQuery(q, getSettings().llm.planner);
  const planMs = Date.now() - tp;
  const tr = Date.now();
  const pool = await localRetrieval(plan, { libraryIds: libs, rerankResults: false });
  const recallMs = Date.now() - tr;
  const oldInput = fuseCandidates(pool);
  const newInput = bestViewPerObject(pool);
  const runOld = async () => { const t = Date.now(); await provider.rerank(q, oldInput.map((c) => c.content.slice(0, cfg.maxInputChars))); return Date.now() - t; };
  const runNew = async () => { const t = Date.now(); await rerank(q, newInput); return Date.now() - t; };
  // Alternate order to avoid warm-up bias.
  let oldMs: number, newMs: number;
  if (i % 2 === 0) { oldMs = await runOld(); newMs = await runNew(); } else { newMs = await runNew(); oldMs = await runOld(); }
  const works = new Set(pool.map((c) => c.workId)).size;
  const line = `Q${i + 1} plan=${planMs}ms recall=${recallMs}ms pool=${pool.length} works=${works} | rerank input old=${oldInput.length} new=${newInput.length} | rerank ms old(1 req)=${oldMs} new(batched)=${newMs}`;
  console.log(line); rows.push(line);
}
process.exit(0);
