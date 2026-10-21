// T7: old vs new evaluateEvidenceView must agree on every runtime field for every stored view.
import { resolve } from "node:path";
const target = process.env["CITEMINE_DATA_DIR"];
if (target == null || resolve(target) === resolve("data")) throw new Error("Use an isolated copy (CITEMINE_DATA_DIR).");
const { sqlite } = await import("@/DB/Client");
const { readEvidenceBodies } = await import("@/Services/Query/EvidenceQuality");
const { evaluateEvidenceView: evalNew } = await import("@/Lib/EvidenceViewPolicy");
const { evaluateEvidenceView: evalOld } = await import("./EvidenceViewPolicyOld.mts");
type Cand = Parameters<typeof readEvidenceBodies>[0][number];

const rows = sqlite
  .prepare(
    "select id viewId, object_id objectId, work_id workId, object_type objectType, view_type viewType, content, page_num pageNum, null caption from retrieval_views",
  )
  .all() as Cand[];
const cands = rows.map((r) => ({ ...r, strategy: "fts", rank: 1, rrfScore: 0, rerankScore: null, sourceMode: "pdf_ocr" }) as Cand);
const bodies = readEvidenceBodies(cands);
let diff = 0;
const bySource = new Map<string, number>();
for (const c of cands) {
  const src = bodies.get(c.viewId);
  const view = src ? { ...c, caption: src.caption } : c;
  for (const v of [c, view]) {
    const a = evalOld(v, src);
    const b = evalNew(v, src);
    if (a.runtimeEligible !== b.runtimeEligible || a.bodySource !== b.bodySource || a.body !== b.body) {
      diff++;
      if (diff <= 5) console.log("DIFF", c.viewId, a.runtimeEligible, b.runtimeEligible, a.bodySource, b.bodySource);
    }
    bySource.set(b.bodySource, (bySource.get(b.bodySource) ?? 0) + 1);
  }
}
console.log(`views=${cands.length} evaluations=${cands.length * 2} differences=${diff}`);
console.log("bodySource distribution:", JSON.stringify([...bySource]));
process.exit(0);
