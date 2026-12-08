import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { initializeDatabase } from "@/DB/Seed";
import type { SseEventType } from "@/Lib/Pipeline/SSE";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { getQueryWithContexts, insertQuery } from "@/Services/Query/QueryRepository";
import { explainSavedPassages } from "@/Services/Query/RunRationale";
import { getSettings } from "@/Services/Settings";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = join(HERE, "../results/prod-ablation/rationale-timing.json");

interface BaselineCase {
  baselineId: string;
  question: string;
  searchMode: "local" | "hybrid";
  libraryId: string | null;
  libraryScope: "all" | "library";
  listOnly: boolean;
  baselineExplainingMs: number;
  baselineTotalMs: number;
}

const BASELINE_CASES: BaselineCase[] = [
  {
    baselineId: "q-1796635182536-kocznr",
    question: "How do nuclear localization and cell size change the biological effectiveness of boron in BNCT?",
    searchMode: "local",
    libraryId: null,
    libraryScope: "all",
    listOnly: false,
    baselineExplainingMs: 21857,
    baselineTotalMs: 33446,
  },
  {
    baselineId: "q-1796635216034-llyrnq",
    question: "司美格鲁肽与利拉鲁肽相比，减重效果差多少？",
    searchMode: "local",
    libraryId: null,
    libraryScope: "all",
    listOnly: false,
    baselineExplainingMs: 18500,
    baselineTotalMs: 28085,
  },
  {
    baselineId: "q-1796631981735-sj51kf",
    question: "How does the rubber hand illusion change with visuotactile synchrony?",
    searchMode: "local",
    libraryId: null,
    libraryScope: "all",
    listOnly: false,
    baselineExplainingMs: 24442,
    baselineTotalMs: 36020,
  },
  {
    baselineId: "q-1796635261193-f1dscc",
    question: "肿瘤中的总硼浓度相同，为什么BNCT治疗效果仍然不同？",
    searchMode: "local",
    libraryId: null,
    libraryScope: "all",
    listOnly: true,
    baselineExplainingMs: 31387,
    baselineTotalMs: 44544,
  },
  {
    baselineId: "q-1796633473229-zcq7k5",
    question: "What dosing strategies reduce cytokine release syndrome with bispecific T-cell engagers?",
    searchMode: "hybrid",
    libraryId: "lib-05289d1cae06",
    libraryScope: "all",
    listOnly: false,
    baselineExplainingMs: 20613,
    baselineTotalMs: 69258,
  },
];

async function main(): Promise<void> {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  await initializeDatabase();
  registerAllProviders();

  const settings = getSettings();
  console.log("Rationale timing production settings:", {
    judgeModel: settings.llm.judge.model,
    answerModel: settings.llm.answer.model,
    judgeConcurrency: settings.retrieval.judgeConcurrency,
    answerPassages: settings.retrieval.answerPassages,
  });

  const runs = [];
  for (const [idx, c] of BASELINE_CASES.entries()) {
    const newId = `rdd-rationale-${Date.now()}-${idx}`;
    console.log(`[${idx + 1}/${BASELINE_CASES.length}] Replaying ${c.baselineId} (${c.searchMode}, listOnly=${c.listOnly})...`);

    insertQuery(newId, c.question, c.searchMode, c.libraryId, c.libraryScope, c.listOnly, [], "balanced");

    const t0 = Date.now();
    let ttfrMs: number | null = null;
    let firstEvidenceMs: number | null = null;
    let answerDoneMs: number | null = null;
    let stage1RationaleEvents = 0;

    const write = (event: SseEventType, _data: unknown): void => {
      const now = Date.now() - t0;
      if (event === "evidence" && firstEvidenceMs == null) firstEvidenceMs = now;
      if (event === "answer_delta" && ttfrMs == null) ttfrMs = now;
      if (event === "answer" && answerDoneMs == null) answerDoneMs = now;
      if (event === "evidence_rationale") stage1RationaleEvents++;
    };

    await executeQuery(
      newId,
      c.question,
      c.searchMode,
      undefined,
      undefined,
      write,
      c.libraryId,
      undefined,
      c.listOnly,
      false,
      "all",
      [],
      "balanced",
    );
    const wallTotalMs = Date.now() - t0;
    const saved = getQueryWithContexts(newId);
    const ctxList = saved?.contexts ?? [];
    const listedCount = ctxList.length;
    const readByAnswerCount = ctxList.filter((x) => Boolean(x.readByAnswer)).length;
    const unreadCount = ctxList.filter((x) => !Boolean(x.readByAnswer)).length;
    const judgedStage1Count = ctxList.filter((x) => x.rationale != null).length;

    const timings = (saved?.timings ?? {}) as Record<string, number>;
    const explainingMs = timings["explaining"] ?? null;
    const totalMs = timings["total"] ?? wallTotalMs;
    const tailWaitAfterAnswerMs = answerDoneMs != null ? totalMs - answerDoneMs : null;

    let stage2UnreadMs: number | null = null;
    let stage2JudgedTotal: number = judgedStage1Count;
    let stage2NewlyJudged = 0;

    if (unreadCount > 0) {
      let s2Events = 0;
      const t2 = Date.now();
      await explainSavedPassages({
        queryId: newId,
        scope: "unread",
        write: (event: SseEventType) => {
          if (event === "evidence_rationale") s2Events++;
        },
      });
      stage2UnreadMs = Date.now() - t2;
      const savedAfter = getQueryWithContexts(newId);
      stage2JudgedTotal = (savedAfter?.contexts ?? []).filter((x) => x.rationale != null).length;
      stage2NewlyJudged = stage2JudgedTotal - judgedStage1Count;
      console.log(`  Stage 2 unread (${unreadCount} unread): ${stage2UnreadMs}ms, newlyJudged=${stage2NewlyJudged} (events=${s2Events})`);
    }

    const row = {
      baselineId: c.baselineId,
      replayId: newId,
      searchMode: c.searchMode,
      listOnly: c.listOnly,
      listedCount,
      readByAnswerCount,
      unreadCount,
      judgedStage1Count,
      stage1RationaleEvents,
      ttfrMs: c.listOnly ? firstEvidenceMs : ttfrMs,
      firstEvidenceMs,
      answerDoneMs,
      tailWaitAfterAnswerMs,
      timings,
      explainingMs,
      totalMs,
      baselineExplainingMs: c.baselineExplainingMs,
      baselineTotalMs: c.baselineTotalMs,
      explainingDeltaMs: explainingMs != null ? explainingMs - c.baselineExplainingMs : null,
      totalDeltaMs: totalMs - c.baselineTotalMs,
      stage2UnreadMs,
      stage2NewlyJudged,
      stage2JudgedTotal,
    };
    runs.push(row);
    console.log(
      `  -> listed=${listedCount} (read=${readByAnswerCount}, unread=${unreadCount}), judgedS1=${judgedStage1Count}, explaining=${explainingMs}ms (base ${c.baselineExplainingMs}ms), total=${totalMs}ms (base ${c.baselineTotalMs}ms), tailWait=${tailWaitAfterAnswerMs}ms`,
    );
  }

  writeFileSync(OUT_PATH, JSON.stringify({ generatedAt: new Date().toISOString(), runs }, null, 2));
  console.log(`Saved rationale timing results to ${OUT_PATH}`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
