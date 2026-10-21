// T4: per-view evidence eligibility, July filterShortChunks vs HEAD runtime eligibility, over the full corpus copy.
import { sqlite } from "@/DB/Client";
import { isLegacyShortViewEligible, evaluateEvidenceView } from "@/Lib/EvidenceViewPolicy";
import { readEvidenceBodies } from "@/Services/Query/EvidenceQuality";
import type { CandidateEvidence } from "@/Types/Query";
import { isLikelyHeading, isNonEvidenceSection, isReferenceContent } from "./ChunkFilterJuly.mts";

function julyKeep(c: { content: string; objectType: string; viewType: string }): boolean {
  if (c.content.length === 0) return false;
  if (c.objectType === "table") return c.content.replace(/[\s|.\-:]/g, "").length >= 20;
  if (c.viewType === "caption_text" && c.objectType === "text") return !isLikelyHeading(c.content);
  const idx = c.content.lastIndexOf("> ");
  const body = idx >= 0 ? c.content.slice(idx + 2).trimStart() : c.content;
  if (body.length < 30) return false;
  return !isLikelyHeading(body) && !isNonEvidenceSection(body) && !isReferenceContent(body);
}
const rows = sqlite.prepare(`select id viewId, object_id objectId, work_id workId, object_type objectType, view_type viewType, content, page_num pageNum, null caption from retrieval_views where view_type != 'visual_embedding'`).all() as CandidateEvidence[];
const cands = rows.map((r) => ({ ...r, strategy: "fts", rank: 1, rrfScore: 0, rerankScore: null, sourceMode: "pdf_ocr" }) as CandidateEvidence);
const bodies = readEvidenceBodies(cands);
let july = 0, head = 0, bothDrop = 0;
const droppedByHead: CandidateEvidence[] = [], droppedByJuly: CandidateEvidence[] = [];
const byType = new Map<string, number>();
for (const c of cands) {
  const src = bodies.get(c.viewId);
  const view = src ? { ...c, caption: src.caption } : c;
  const j = julyKeep(c);
  const h = isLegacyShortViewEligible(view) && evaluateEvidenceView(view, src).runtimeEligible;
  if (j) july++; if (h) head++; if (!j && !h) bothDrop++;
  if (j && !h) { droppedByHead.push(c); const k = `${c.objectType}/${c.viewType}`; byType.set(k, (byType.get(k) ?? 0) + 1); }
  if (!j && h) droppedByJuly.push(c);
}
console.log(`views=${cands.length} keptJuly=${july} keptHEAD=${head} | newly dropped by HEAD=${droppedByHead.length} | newly kept by HEAD=${droppedByJuly.length}`);
console.log("newly dropped by type:", JSON.stringify([...byType].sort((a, b) => b[1] - a[1])));
const works = new Set(droppedByHead.map((c) => c.workId));
console.log("works affected:", works.size);

const refLike = (s: string) => /(et al\.?|\bdoi\b|\[DOI\]|\bPMC\b|\(\d{4}\)|\b(19|20)\d{2}\s*;\s*\d+|^\s*\[?\d{1,3}[\].)]\s*[A-Z][a-z]+[ ,])/i.test(s);
const texts = droppedByHead.filter((c) => c.objectType === "text");
const bodyOf = (c: CandidateEvidence) => { const i = c.content.lastIndexOf("> "); return (i >= 0 ? c.content.slice(i + 2) : c.content).replace(/\s+/g, " "); };
const refCount = texts.filter((c) => refLike(bodyOf(c))).length;
console.log(`text drops: ${texts.length}, reference-like by regex: ${refCount} (${(100 * refCount / texts.length).toFixed(1)}%)`);
const nonRef = texts.filter((c) => !refLike(bodyOf(c)));
const pick = (arr: CandidateEvidence[], n: number) => arr.filter((_, i) => i % Math.max(1, Math.floor(arr.length / n)) === 0).slice(0, n);
console.log("== non-reference-like text drops (sample)");
for (const c of pick(nonRef, 10)) console.log(`--- ${bodyOf(c).slice(0, 200)}`);
console.log("== table drops (sample)");
for (const c of pick(droppedByHead.filter((c) => c.objectType === "table"), 8)) console.log(`--- [${c.viewType}] ${bodyOf(c).slice(0, 200)}`);
console.log("== image drops (sample)");
for (const c of pick(droppedByHead.filter((c) => c.objectType === "image"), 5)) console.log(`--- ${bodyOf(c).slice(0, 160)}`);
process.exit(0);
