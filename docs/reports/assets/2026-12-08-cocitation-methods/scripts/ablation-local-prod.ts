import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { initializeDatabase } from "@/DB/Seed";
import { bestViewPerObject, fuseCandidates } from "@/Lib/Query/CandidateFusion";
import { localConceptGroups } from "@/Lib/Query/LexicalConcepts";
import { rrfFuse } from "@/Lib/Query/RRF";
import { uniqueQueryTexts, uniqueRouteCandidates, unseenQueryTexts } from "@/Lib/Query/RouteDedup";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { getLanguageDistribution } from "@/Services/Library/CorpusStats";
import { annSearch, annSearchRoutes } from "@/Services/Query/AnnSearch";
import { displayBody, loadDocMetadata } from "@/Services/Query/EvidenceBuilder";
import { filterEvidenceCandidates, filterShortChunks } from "@/Services/Query/EvidenceQuality";
import { ftsEntitySearch, ftsSearch } from "@/Services/Query/FtsSearch";
import { fillContent } from "@/Services/Query/LocalRetrieval";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { rerank } from "@/Services/Query/Reranker";
import { completeTableEvidence } from "@/Services/Query/TableEvidence";
import { getSettings } from "@/Services/Settings";
import type { CandidateEvidence } from "@/Types/Query";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../../..");
const REG_DIR = join(REPO_ROOT, "docs/reports/assets/retrieval-regression");
const OUT_PATH = join(HERE, "../results/prod-ablation/local-ablation.json");

interface QuestionItem {
  id: string;
  set: "dev" | "hard";
  text: string;
  criterion: string;
}

interface LabelItem {
  pairId: string;
  grade: number;
  criterionHash?: string;
}

function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

function makePairId(questionId: string, content: string): string {
  return `${questionId}-${createHash("sha1").update(normalizeText(content)).digest("hex").slice(0, 20)}`;
}

function makeCriterionHash(criterion: string): string {
  return createHash("sha1").update(normalizeText(criterion)).digest("hex").slice(0, 12);
}

type ArmKey = "full" | "no_entity_fts" | "fts_only" | "ann_only";

interface QuestionArmResult {
  questionId: string;
  set: "dev" | "hard";
  slots: Array<{
    pairId: string;
    workId: string;
    rerankScore: number | null;
    grade: number | null;
  }>;
}

function buildArmCandidates(
  lists: CandidateEvidence[][],
  weights: number[],
  rrfK: number,
): Promise<CandidateEvidence[]> {
  return (async () => {
    const clonedLists = lists.map((list) => uniqueRouteCandidates(list).map((c) => ({ ...c })));
    const fused = rrfFuse(clonedLists, rrfK, weights);
    await fillContent(fused);
    const complete = completeTableEvidence(fused);
    const longEnough = filterShortChunks(complete);
    const evidenceViews = filterEvidenceCandidates(longEnough);
    return bestViewPerObject(evidenceViews);
  })();
}

function summarizeArm(results: QuestionArmResult[], topKLimit: number, subset: "dev" | "hard" | "all") {
  const filtered = subset === "all" ? results : results.filter((r) => r.set === subset);
  let totalSlots = 0;
  let labeledSlots = 0;
  let unlabeledSlots = 0;
  let grade2Count = 0;
  let grade1Count = 0;
  let directPaperSum = 0;

  for (const r of filtered) {
    const slice = r.slots.slice(0, topKLimit);
    totalSlots += slice.length;
    const directPapers = new Set<string>();
    for (const s of slice) {
      if (s.grade == null) {
        unlabeledSlots++;
      } else {
        labeledSlots++;
        if (s.grade === 2) {
          grade2Count++;
          directPapers.add(s.workId);
        } else if (s.grade === 1) {
          grade1Count++;
        }
      }
    }
    directPaperSum += directPapers.size;
  }

  return {
    questions: filtered.length,
    topKLimit,
    totalSlots,
    labeledSlots,
    unlabeledSlots,
    grade2Count,
    grade1Count,
    directRate: labeledSlots > 0 ? Math.round((grade2Count / labeledSlots) * 1000) / 10 : 0,
    directPapersPerQ: filtered.length > 0 ? Math.round((directPaperSum / filtered.length) * 100) / 100 : 0,
  };
}

async function mapConcurrent<T, R>(items: T[], concurrency: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (true) {
      const idx = next++;
      if (idx >= items.length) break;
      out[idx] = await fn(items[idx]!, idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

async function main(): Promise<void> {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  await initializeDatabase();
  registerAllProviders();

  const settings = getSettings();
  const retrieval = settings.retrieval;
  const rerankerTopN = settings.reranker.topN;
  const limit = retrieval.maxCandidates;
  const libraryLanguages = getLanguageDistribution("all");

  const questionsFile = JSON.parse(readFileSync(join(REG_DIR, "questions.json"), "utf8")) as {
    questions: QuestionItem[];
  };
  const labelsFile = JSON.parse(readFileSync(join(REG_DIR, "labels.json"), "utf8")) as {
    labels: LabelItem[];
  };

  const labelMap = new Map<string, number>();
  for (const l of labelsFile.labels) {
    labelMap.set(`${l.pairId}::${l.criterionHash ?? ""}`, l.grade);
  }
  const getGrade = (pid: string, critHash: string): number | null =>
    labelMap.get(`${pid}::${critHash}`) ?? labelMap.get(`${pid}::`) ?? null;

  console.log("Local ablation production settings:", {
    reranker: settings.reranker.model,
    topN: rerankerTopN,
    maxCandidates: retrieval.maxCandidates,
    minRerankScore: retrieval.minRerankScore,
    answerPassages: retrieval.answerPassages,
    rrfK: retrieval.rrfK,
    ftsWeight: retrieval.ftsWeight,
    annWeight: retrieval.annWeight,
    questionCount: questionsFile.questions.length,
  });

  const perQuestion = await mapConcurrent(questionsFile.questions, 3, async (q, idx) => {
    const critHash = makeCriterionHash(q.criterion);
    const earlyFts = ftsSearch([q.text], limit, "all");
    const [plan, earlyAnn] = await Promise.all([
      planQuery(q.text, settings.llm.planner, undefined, libraryLanguages),
      annSearch([q.text], limit, "all"),
    ]);

    const concepts = localConceptGroups(plan);
    const lexicalVariants = uniqueQueryTexts([...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])]);
    const expandedFtsQueries = concepts.length > 0 ? lexicalVariants : unseenQueryTexts(lexicalVariants, [q.text]);
    const expandedFtsRoutes = expandedFtsQueries.map((qt) => ftsSearch([qt], limit, "all", concepts));
    const entityFts = concepts.length > 0 ? ftsEntitySearch(concepts, limit, "all") : [];

    const expandedAnnQueries = unseenQueryTexts([...plan.rewrites, ...(plan.nativeRewrites ?? [])], [q.text]);
    const expandedAnnRoutes = expandedAnnQueries.length > 0 ? await annSearchRoutes(expandedAnnQueries, limit, "all") : [];

    const { ftsWeight, annWeight, rrfK } = retrieval;

    const armSpecs: Record<ArmKey, { lists: CandidateEvidence[][]; weights: number[] }> = {
      full: {
        lists: [
          earlyFts,
          earlyAnn,
          ...expandedFtsRoutes,
          ...(entityFts.length > 0 ? [entityFts] : []),
          ...expandedAnnRoutes,
        ],
        weights: [
          ftsWeight,
          annWeight,
          ...expandedFtsRoutes.map(() => ftsWeight),
          ...(entityFts.length > 0 ? [ftsWeight] : []),
          ...expandedAnnRoutes.map(() => annWeight),
        ],
      },
      no_entity_fts: {
        lists: [earlyFts, earlyAnn, ...expandedFtsRoutes, ...expandedAnnRoutes],
        weights: [
          ftsWeight,
          annWeight,
          ...expandedFtsRoutes.map(() => ftsWeight),
          ...expandedAnnRoutes.map(() => annWeight),
        ],
      },
      fts_only: {
        lists: [earlyFts, ...expandedFtsRoutes, ...(entityFts.length > 0 ? [entityFts] : [])],
        weights: [
          ftsWeight,
          ...expandedFtsRoutes.map(() => ftsWeight),
          ...(entityFts.length > 0 ? [ftsWeight] : []),
        ],
      },
      ann_only: {
        lists: [earlyAnn, ...expandedAnnRoutes],
        weights: [annWeight, ...expandedAnnRoutes.map(() => annWeight)],
      },
    };

    const preRerankByArm: Record<ArmKey, CandidateEvidence[]> = {
      full: await buildArmCandidates(armSpecs.full.lists, armSpecs.full.weights, rrfK),
      no_entity_fts: await buildArmCandidates(armSpecs.no_entity_fts.lists, armSpecs.no_entity_fts.weights, rrfK),
      fts_only: await buildArmCandidates(armSpecs.fts_only.lists, armSpecs.fts_only.weights, rrfK),
      ann_only: await buildArmCandidates(armSpecs.ann_only.lists, armSpecs.ann_only.weights, rrfK),
    };

    // Rerank union of unique viewIds once per question
    const unionByView = new Map<string, CandidateEvidence>();
    for (const armList of Object.values(preRerankByArm)) {
      for (const c of armList) {
        if (!unionByView.has(c.viewId)) unionByView.set(c.viewId, { ...c });
      }
    }
    const unionArr = [...unionByView.values()];
    const scoredUnion = unionArr.length > 0 ? await rerank(q.text.trim(), unionArr) : [];
    const scoreByView = new Map<string, number>();
    for (const s of scoredUnion) {
      if (s.rerankScore == null) {
        throw new Error(`ABORTED [${q.id}]: null rerankScore`);
      }
      scoreByView.set(s.viewId, s.rerankScore);
    }

    const docMeta = loadDocMetadata(unionArr);

    const armOutputs = {} as Record<ArmKey, QuestionArmResult>;
    for (const arm of ["full", "no_entity_fts", "fts_only", "ann_only"] as ArmKey[]) {
      const rescored = preRerankByArm[arm].map((c) => ({
        ...c,
        rerankScore: scoreByView.get(c.viewId) ?? null,
      }));
      const finalList = fuseCandidates(rescored)
        .slice(0, rerankerTopN)
        .filter((c) => c.rerankScore == null || c.rerankScore >= retrieval.minRerankScore)
        .slice(0, retrieval.answerPassages);

      armOutputs[arm] = {
        questionId: q.id,
        set: q.set,
        slots: finalList.map((c) => {
          const body = displayBody(c, docMeta.get(c.workId)?.title);
          const pid = makePairId(q.id, body);
          return {
            pairId: pid,
            workId: c.workId,
            rerankScore: c.rerankScore,
            grade: getGrade(pid, critHash),
          };
        }),
      };
    }

    console.log(
      `[${idx + 1}/${questionsFile.questions.length}] ${q.id} (${q.set}): concepts=${concepts.length}, entityHits=${entityFts.length}, union=${unionArr.length}, full=${armOutputs.full.slots.length}`,
    );
    return {
      questionId: q.id,
      set: q.set,
      conceptCount: concepts.length,
      entityFtsHits: entityFts.length,
      armOutputs,
    };
  });

  const arms: ArmKey[] = ["full", "no_entity_fts", "fts_only", "ann_only"];
  const metrics: Record<string, unknown> = {};
  for (const arm of arms) {
    const armResults = perQuestion.map((p) => p.armOutputs[arm]);
    metrics[arm] = {
      top10: {
        all: summarizeArm(armResults, 10, "all"),
        dev: summarizeArm(armResults, 10, "dev"),
        hard: summarizeArm(armResults, 10, "hard"),
      },
      top30: {
        all: summarizeArm(armResults, 30, "all"),
        dev: summarizeArm(armResults, 30, "dev"),
        hard: summarizeArm(armResults, 30, "hard"),
      },
      top60: {
        all: summarizeArm(armResults, 60, "all"),
        dev: summarizeArm(armResults, 60, "dev"),
        hard: summarizeArm(armResults, 60, "hard"),
      },
    };
  }

  // Exclusive paper/slot diff between full and no_entity_fts
  let entityFtsChangedTop60Slots = 0;
  let entityFtsGainedDirectSlots = 0;
  let entityFtsLostDirectSlots = 0;
  for (const pq of perQuestion) {
    const fullSet = new Set(pq.armOutputs.full.slots.map((s) => s.pairId));
    const noEntSet = new Set(pq.armOutputs.no_entity_fts.slots.map((s) => s.pairId));
    for (const s of pq.armOutputs.full.slots) {
      if (!noEntSet.has(s.pairId)) {
        entityFtsChangedTop60Slots++;
        if (s.grade === 2) entityFtsGainedDirectSlots++;
      }
    }
    for (const s of pq.armOutputs.no_entity_fts.slots) {
      if (!fullSet.has(s.pairId) && s.grade === 2) {
        entityFtsLostDirectSlots++;
      }
    }
  }

  const out = {
    generatedAt: new Date().toISOString(),
    config: {
      reranker: settings.reranker.model,
      topN: rerankerTopN,
      answerPassages: retrieval.answerPassages,
      maxCandidates: retrieval.maxCandidates,
      minRerankScore: retrieval.minRerankScore,
      rrfK: retrieval.rrfK,
    },
    entityFtsDelta: {
      questionsWithEntityHits: perQuestion.filter((p) => p.entityFtsHits > 0).length,
      entityFtsChangedTop60Slots,
      entityFtsGainedDirectSlots,
      entityFtsLostDirectSlots,
    },
    metrics,
    perQuestionSummary: perQuestion.map((p) => ({
      questionId: p.questionId,
      set: p.set,
      conceptCount: p.conceptCount,
      entityFtsHits: p.entityFtsHits,
      fullDirect60: p.armOutputs.full.slots.filter((s) => s.grade === 2).length,
      noEntDirect60: p.armOutputs.no_entity_fts.slots.filter((s) => s.grade === 2).length,
      ftsOnlyDirect60: p.armOutputs.fts_only.slots.filter((s) => s.grade === 2).length,
      annOnlyDirect60: p.armOutputs.ann_only.slots.filter((s) => s.grade === 2).length,
    })),
  };

  writeFileSync(OUT_PATH, JSON.stringify(out, null, 2));

  console.log("\n=== LOCAL ABLATION (42 REGRESSION QUESTIONS; NOTE 11-15 NOISE FLOOR: 0.9 pp dev, 0.3 pp hard) ===");
  for (const arm of arms) {
    const m = metrics[arm] as Record<string, Record<string, ReturnType<typeof summarizeArm>>>;
    console.log(
      `${arm.padEnd(15)} | All@60: ${m.top60!.all!.directRate}% (${m.top60!.all!.grade2Count}/${m.top60!.all!.labeledSlots}, unlbl=${m.top60!.all!.unlabeledSlots}, ${m.top60!.all!.directPapersPerQ} p/q) | All@30: ${m.top30!.all!.directRate}% | All@10: ${m.top10!.all!.directRate}%`,
    );
  }
  console.log("entity_fts delta vs full:", out.entityFtsDelta);
  console.log(`Saved to ${OUT_PATH}`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
