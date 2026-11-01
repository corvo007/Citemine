/**
 * Live planner evaluation with annotated binary checks.
 * Usage: node --import tsx scripts/evaluate-query-planning.ts LABEL [--holdout | --all] [--runs N]
 *        [--model MODEL_ENTRY_ID] [--model-name NAME] [--temperature T] [--thinking enabled|disabled]   (defaults: the configured planner)
 *        --model-name reuses the entry's connection with another model served by the same provider.
 * Each question is sampled N times (default 3); single samples are too noisy to compare.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pMap from "p-map";
import { z } from "zod";
import { getSettings } from "@/Services/Settings";
import { resolveModel } from "@/Types/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { buildEuropePmcQueries, buildArxivQueries } from "@/Providers/Search/QueryBuilder";
import type { QueryPlan } from "@/Types/Query";

type Check = { name: string; pass: (plan: QueryPlan) => boolean };

const has = (text: string, term: string) => text.toLowerCase().includes(term.toLowerCase());
const groups = (plan: QueryPlan) => plan.retrievalConcepts ?? [];
const groupIndex = (plan: QueryPlan, term: string) => groups(plan).findIndex((g) => g.some((t) => has(t, term)));
const allText = (plan: QueryPlan) =>
  JSON.stringify([plan.questionAnalysis, plan.retrievalConcepts, plan.rewrites, plan.keyphrases, plan.coreEntities]);

const sameGroup = (a: string, b: string): Check => ({
  name: `${a} OR ${b} share a group`,
  pass: (p) => groupIndex(p, a) >= 0 && groupIndex(p, a) === groupIndex(p, b),
});
const separateGroups = (a: string, b: string): Check => ({
  name: `${a} AND ${b} in separate groups`,
  pass: (p) => groupIndex(p, a) >= 0 && groupIndex(p, b) >= 0 && groupIndex(p, a) !== groupIndex(p, b),
});
const firstGroup = (term: string): Check => ({
  name: `${term} is the first group`,
  pass: (p) => groupIndex(p, term) === 0,
});
const noGroup = (pattern: RegExp, label: string): Check => ({
  name: `no concept group for ${label}`,
  pass: (p) => !groups(p).some((g) => g.some((t) => pattern.test(t))),
});
const notExcluded = (pattern: RegExp, label: string): Check => ({
  name: `${label} not treated as exclusion`,
  pass: (p) => !(p.questionAnalysis?.excluded ?? []).some((t) => pattern.test(t)),
});
const notPreferred = (pattern: RegExp, label: string): Check => ({
  name: `${label} not treated as preference`,
  pass: (p) => !(p.questionAnalysis?.preferred ?? []).some((t) => pattern.test(t)),
});
const nowhere = (pattern: RegExp, label: string): Check => ({
  name: `no invented ${label}`,
  pass: (p) => !pattern.test(allText(p)),
});
const everyRewrite = (term: string): Check => ({
  name: `every rewrite keeps ${term}`,
  pass: (p) => p.rewrites.every((r) => r.includes(term)),
});
const firstRewrite = (term: string): Check => ({
  name: `first rewrite keeps ${term}`,
  pass: (p) => p.rewrites[0]?.includes(term) === true,
});
const nativeAligned: Check = {
  name: "native concepts aligned",
  pass: (p) => p.nativeRetrievalConcepts?.length === groups(p).length,
};
const filter = (name: string, pass: (plan: QueryPlan) => boolean): Check => ({ name, pass });

const developmentCases = [
  {
    id: "boron-distribution",
    question: "BNCT 中细胞内硼的亚细胞分布会不会影响杀伤效果？找直接测量分布并关联细胞存活的研究，最好有单细胞数据。",
    checks: [firstRewrite("BNCT"), firstGroup("BNCT"), noGroup(/surviv|kill|viab/i, "survival outcome")],
  },
  {
    id: "material-comparison",
    question: "比较 PG–B₄C 和 BPA 在 CT26 细胞中的摄取与洗脱后滞留，有没有直接对照实验？",
    checks: [
      separateGroups("PG–B₄C", "BPA"),
      noGroup(/retention|uptake|washout/i, "uptake/retention outcome"),
      nowhere(/polyglycer|propylene glycol/i, "PG–B₄C expansion"),
    ],
  },
  {
    id: "clinical-constraints",
    question: "2020 年以来，semaglutide 与 tirzepatide 对无糖尿病肥胖成人减重的直接比较，优先随机试验，不要动物研究。",
    checks: [
      separateGroups("semaglutide", "tirzepatide"),
      noGroup(/weight (loss|reduction)/i, "weight-loss outcome"),
      filter("minYear 2020", (p) => p.suggestedFilters?.minYear === 2020),
      filter(
        "population and date stay required",
        (p) => !(p.questionAnalysis?.preferred ?? []).some((t) => /糖尿病|diabet|2020/i.test(t)),
      ),
      filter("animal studies excluded", (p) =>
        (p.questionAnalysis?.excluded ?? []).some((t) => /动物|animal/i.test(t)),
      ),
    ],
  },
  {
    id: "unknown-mechanism",
    question: "How does XYZ retain boron inside cells after washout? The mechanism is unknown.",
    checks: [
      everyRewrite("XYZ"),
      notPreferred(/mechanism/i, "unknown mechanism"),
      nowhere(/transporter|efflux|conjugat/i, "mechanism"),
    ],
  },
  {
    id: "methods",
    question: "CRISPR 脱靶检测方法的灵敏度和假阳性如何比较？最好有独立验证，不限定某种核酸酶。",
    checks: [
      nowhere(/cas9|cas12/i, "nuclease"),
      notExcluded(/核酸酶|nuclease/i, "unrestricted nuclease"),
      noGroup(/sensitiv|false positive/i, "sensitivity outcome"),
    ],
  },
  {
    id: "alternatives",
    question:
      "Find papers on nickel or cobalt catalysts for CO2 reduction; prefer aqueous experiments, exclude reviews.",
    checks: [
      sameGroup("nickel", "cobalt"),
      noGroup(/aqueous/i, "preference"),
      filter("reviews excluded", (p) => p.suggestedFilters?.excludePaperTypes?.includes("review") === true),
    ],
  },
  {
    id: "human-alternatives",
    question:
      "Find human studies measuring microplastics in placenta or breast milk, published from 2018 to 2024. Prefer Raman measurements and exclude reviews.",
    checks: [
      sameGroup("placenta", "breast milk"),
      firstGroup("microplastic"),
      noGroup(/raman/i, "preference"),
      filter("2018–2024", (p) => p.suggestedFilters?.minYear === 2018 && p.suggestedFilters.maxYear === 2024),
    ],
  },
  {
    id: "retrieval-comparison",
    question: "比较 BM25 与 dense retrieval 对多语言问题的召回率，最好有独立基准，不限于英语，也不要预设哪个更好。",
    checks: [
      separateGroups("BM25", "dense retrieval"),
      notExcluded(/英语|english/i, "scope widening"),
      noGroup(/recall/i, "recall outcome"),
      nativeAligned,
    ],
  },
  {
    id: "japanese-retention",
    question: "PLGA と chitosan の経口投与後の腸管滞留を比較した研究を探して。マウス実験を優先するが、機構はまだ不明。",
    checks: [
      separateGroups("PLGA", "chitosan"),
      noGroup(/retention/i, "retention outcome"),
      notPreferred(/機構|機序|mechanism/i, "unknown mechanism"),
      nativeAligned,
    ],
  },
  {
    id: "dose-qualifiers",
    question: "What mean percent body weight change did tirzepatide 5, 10 and 15 mg achieve at 72 weeks in SURMOUNT-1?",
    checks: [
      firstGroup("tirzepatide"),
      noGroup(/\bmg\b/i, "dose"),
      noGroup(/week/i, "time point"),
      noGroup(/weight/i, "weight outcome"),
    ],
  },
  {
    id: "listed-indications",
    question:
      "请综述司美格鲁肽在肥胖、2 型糖尿病、心血管结局、慢性肾病、MASH、心衰与睡眠呼吸暂停中的证据，包括剂量、终点、效应量与不良事件。",
    checks: [
      firstGroup("semaglutide"),
      sameGroup("obesity", "MASH"),
      sameGroup("obesity", "heart failure"),
      sameGroup("obesity", "sleep apn"),
      noGroup(/dose|adverse/i, "requested information"),
      nativeAligned,
    ],
  },
];
/** Frozen before this round's results were seen; do not tune prompts against them. */
const holdoutCases = [
  {
    id: "checkpoint-comparison",
    question: "比较 pembrolizumab 和 nivolumab 在非小细胞肺癌二线治疗中的总生存，不限于随机试验。",
    checks: [
      separateGroups("pembrolizumab", "nivolumab"),
      noGroup(/overall survival/i, "survival outcome"),
      notExcluded(/随机|random/i, "scope widening"),
      nativeAligned,
    ],
  },
  {
    id: "anode-alternatives",
    question:
      "Studies of lithium or sodium metal anodes that observe dendrite growth with in situ microscopy; any electrolyte type is fine.",
    checks: [sameGroup("lithium", "sodium"), notExcluded(/electrolyte/i, "scope widening")],
  },
  {
    id: "metformin-microbiome",
    question:
      "メトホルミンが腸内細菌叢に与える影響を調べたヒト研究を探して。作用機序は不明で、2型糖尿病以外の集団も含めてよい。",
    checks: [
      firstGroup("metformin"),
      notPreferred(/機序|機構|mechanism/i, "unknown mechanism"),
      notExcluded(/糖尿病|diabet/i, "scope widening"),
      nativeAligned,
    ],
  },
];

const label = process.argv[2];
if (label == null || !/^[a-z0-9-]+$/.test(label)) throw new Error("Pass an evaluation label");
const runsArg = process.argv.indexOf("--runs");
const runs = runsArg >= 0 ? Number(process.argv[runsArg + 1]) : 3;
if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs must be a positive integer");
const cases = process.argv.includes("--all")
  ? [...developmentCases, ...holdoutCases]
  : process.argv.includes("--holdout")
    ? holdoutCases
    : developmentCases;
const option = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const modelId = option("--model");
const temperature = option("--temperature");
const modelName = option("--model-name");
const resolved = modelId == null ? getSettings().llm.planner : resolveModel(getSettings().llmProviders, modelId);
const baseConfig = modelName == null ? resolved : { ...resolved, model: modelName };
const thinkingArg = option("--thinking");
const thinking = thinkingArg == null ? undefined : z.enum(["enabled", "disabled"]).parse(thinkingArg);
const config = {
  ...baseConfig,
  ...(temperature == null ? {} : { temperature: Number(temperature) }),
  ...(thinking == null ? {} : { thinking }),
};
const outputDir = join("docs/reports/assets/2026-10-21-query-planning");
mkdirSync(outputDir, { recursive: true });

const jobs = cases.flatMap((item) => Array.from({ length: runs }, (_, run) => ({ item, run })));
const results = await pMap(
  jobs,
  async ({ item, run }) => {
    const started = performance.now();
    let plan: QueryPlan;
    try {
      plan = await planQuery(item.question, config, AbortSignal.timeout(120_000), { en: 100 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log(JSON.stringify({ label, id: item.id, run, error: message }));
      const checks = item.checks.map((check) => ({ name: check.name, pass: false }));
      return {
        id: item.id,
        question: item.question,
        run,
        seconds: (performance.now() - started) / 1000,
        checks,
        error: message,
      };
    }
    const checks = item.checks.map((check) => ({ name: check.name, pass: check.pass(plan) }));
    const seconds = (performance.now() - started) / 1000;
    const failed = checks.filter((c) => !c.pass).map((c) => c.name);
    console.log(JSON.stringify({ label, id: item.id, run, seconds, failed }));
    return {
      id: item.id,
      question: item.question,
      run,
      seconds,
      checks,
      plan,
      europePmcQueries: buildEuropePmcQueries(plan),
      arxivQueries: buildArxivQueries(plan),
    };
  },
  { concurrency: 3 },
);

const summary = cases.map((item) => {
  const rows = results.filter((r) => r.id === item.id);
  return {
    id: item.id,
    checks: item.checks.map((check) => ({
      name: check.name,
      passed: rows.filter((r) => r.checks.find((c) => c.name === check.name)?.pass === true).length,
      runs: rows.length,
    })),
  };
});
const total = results.flatMap((r) => r.checks);
const passRate = total.filter((c) => c.pass).length / total.length;
const sortedSeconds = results.map((r) => r.seconds).sort((a, b) => a - b);
const medianSeconds = sortedSeconds[Math.floor(sortedSeconds.length / 2)] ?? 0;
const errors = results.filter((r) => "error" in r).length;
console.log(
  `\n${label} (${config.model} @ ${config.temperature}${config.thinking == null ? "" : `, thinking ${config.thinking}`}): ${(passRate * 100).toFixed(1)}% of ${total.length} check evaluations passed; median ${medianSeconds.toFixed(1)}s; ${errors} planner errors`,
);
for (const row of summary)
  for (const check of row.checks)
    if (check.passed < check.runs) console.log(`  ${row.id}: ${check.name} ${check.passed}/${check.runs}`);

writeFileSync(
  join(outputDir, `${label}.json`),
  JSON.stringify(
    {
      model: config.model,
      temperature: config.temperature,
      runs,
      measuredAt: new Date().toISOString(),
      passRate,
      medianSeconds,
      errors,
      summary,
      results,
    },
    null,
    2,
  ) + "\n",
);
