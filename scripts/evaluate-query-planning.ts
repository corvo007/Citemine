/** Live paired planner evaluation. Run with a label before and after changes. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pMap from "p-map";
import { getSettings } from "@/Services/Settings";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { buildEuropePmcQuery, buildArxivQuery } from "@/Providers/Search/QueryBuilder";

const label = process.argv[2];
if (label == null || !/^[a-z0-9-]+$/.test(label)) throw new Error("Pass an evaluation label");
const developmentCases = [
  {
    id: "boron-distribution",
    question: "BNCT 中细胞内硼的亚细胞分布会不会影响杀伤效果？找直接测量分布并关联细胞存活的研究，最好有单细胞数据。",
  },
  { id: "material-comparison", question: "比较 PG–B₄C 和 BPA 在 CT26 细胞中的摄取与洗脱后滞留，有没有直接对照实验？" },
  {
    id: "clinical-constraints",
    question: "2020 年以来，semaglutide 与 tirzepatide 对无糖尿病肥胖成人减重的直接比较，优先随机试验，不要动物研究。",
  },
  {
    id: "unknown-mechanism",
    question: "How does XYZ retain boron inside cells after washout? The mechanism is unknown.",
  },
  { id: "methods", question: "CRISPR 脱靶检测方法的灵敏度和假阳性如何比较？最好有独立验证，不限定某种核酸酶。" },
  {
    id: "alternatives",
    question:
      "Find papers on nickel or cobalt catalysts for CO2 reduction; prefer aqueous experiments, exclude reviews.",
  },
];
const holdoutCases = [
  {
    id: "human-alternatives",
    question:
      "Find human studies measuring microplastics in placenta or breast milk, published from 2018 to 2024. Prefer Raman measurements and exclude reviews.",
  },
  {
    id: "retrieval-comparison",
    question: "比较 BM25 与 dense retrieval 对多语言问题的召回率，最好有独立基准，不限于英语，也不要预设哪个更好。",
  },
  {
    id: "japanese-retention",
    question: "PLGA と chitosan の経口投与後の腸管滞留を比較した研究を探して。マウス実験を優先するが、機構はまだ不明。",
  },
];
const cases = process.argv.includes("--holdout") ? holdoutCases : developmentCases;
const config = getSettings().llm.planner;
const outputDir = join("docs/reports/assets/2026-10-21-query-planning");
mkdirSync(outputDir, { recursive: true });
const results = await pMap(
  cases,
  async (item) => {
    const started = performance.now();
    const plan = await planQuery(item.question, config, AbortSignal.timeout(120_000), { en: 100 });
    const result = {
      ...item,
      seconds: (performance.now() - started) / 1000,
      plan,
      europePmcQuery: buildEuropePmcQuery(plan),
      arxivQuery: buildArxivQuery(plan),
    };
    console.log(JSON.stringify({ label, id: item.id, seconds: result.seconds }));
    return result;
  },
  { concurrency: 2 },
);
writeFileSync(
  join(outputDir, `${label}.json`),
  JSON.stringify(
    { model: config.model, temperature: config.temperature, measuredAt: new Date().toISOString(), results },
    null,
    2,
  ) + "\n",
);
