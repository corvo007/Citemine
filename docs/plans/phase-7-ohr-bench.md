# Phase 7: OHR-Bench 基准评测

> **状态（2026-10-29）：已放弃，用户决定。** OHR-Bench 评测框架与 baseline 未实施；下文保留历史设计和未完成清单，不再安排实施。
> **前置依赖:** Phase 6（Answer 生成跑通 — 完整 local 检索 + 回答管线）
> **产出:** 评测框架可运行，OHR-Bench 数据集跑出 baseline 数据
> **参考:** [OHR-Bench 论文](https://arxiv.org/abs/2412.02592)、[HuggingFace 数据集](https://huggingface.co/datasets/opendatalab/OHR-Bench)

---

## 背景

OHR-Bench (OCR Hinders RAG) 是 ICCV 2025 的 benchmark，评测 OCR 质量对 RAG 系统的端到端影响。

数据集构成：
- **8500+ 非结构化 PDF 页面**，来自 7 个领域（Textbook, Law, Finance, Newspaper, Manual, Academic, Administration）
- **8498 Q&A 对**，证据来源涵盖 5 种 OCR 组件（plain text, table, formula, chart, reading order）
- **Q&A 类型**：理解型、推理型、多页面问题
- **数据文件**：`pdfs.zip`（PDF 原件）、`data/retrieval_base/gt`（ground truth 结构化数据）、`data/qas_v2.json`（Q&A 数据集）

我们的评测目标：用 OHR-Bench 的 Q&A 对和 PDF 语料作为黑盒输入，测量我们系统的检索召回率和回答质量。

---

## Task 1: 数据集加载与适配

**Files:**
- Create: `bench/types.ts`
- Create: `bench/dataset.ts`

**Steps:**

- [ ] **Step 1: 评测类型定义**

```typescript
// bench/types.ts

/** OHR-Bench qas_v2.json 中的单条 Q&A */
export interface OhrQA {
  id: string;
  question: string;
  answer: string;                 // ground truth 答案
  evidence_source: string;        // "text" | "table" | "formula" | "chart" | "reading_order"
  qa_type: string;                // "understanding" | "reasoning" | "multi_page"
  domain: string;                 // "Textbook" | "Law" | "Finance" | ... (7 domains)
  pdf_pages: string[];            // 关联的 PDF 页面标识
}

/** 单条评测结果 */
export interface EvalResult {
  qaId: string;
  question: string;
  groundTruth: string;
  systemAnswer: string;
  evidenceSource: string;
  qaType: string;
  domain: string;
  evidenceCount: number;          // 检索到的 evidence 条数
  timings: Record<string, number>;
  status: "success" | "error" | "timeout";
  errorMessage: string | null;
}

/** 分组统计 */
export interface GroupStats {
  groupName: string;
  count: number;
  avgEvidenceCount: number;
  avgTotalMs: number;
  successRate: number;            // 成功比例（非 error/timeout）
}

/** 延迟分位数统计 */
export interface LatencyPercentiles {
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
}

/** SLO 定义 */
export interface SloTarget {
  name: string;
  metric: string;                 // "total" | "first_evidence" | ...
  percentile: "p50" | "p95" | "p99";
  thresholdMs: number;
  appliesTo: string[];            // ["local"] | ["online", "hybrid"] | ["*"]
}

/** SLO 检查结果 */
export interface SloCheck {
  target: SloTarget;
  actualMs: number;
  passed: boolean;
}

/** 分阶段耗时统计 */
export interface StageBreakdown {
  stage: string;                  // "planning" | "retrieval" | "reranking" | "answering" | ...
  percentiles: LatencyPercentiles;
  avgMs: number;
}

/** 完整评测报告 */
export interface EvalReport {
  runId: string;
  timestamp: string;
  searchMode: string;
  totalCases: number;
  results: EvalResult[];
  summary: {
    overall: GroupStats;
    byEvidenceSource: GroupStats[];
    byQaType: GroupStats[];
    byDomain: GroupStats[];
  };
  latency: {
    total: LatencyPercentiles;
    stages: StageBreakdown[];
    sloChecks: SloCheck[];
  };
}
```

- [ ] **Step 2: 数据集加载**

```typescript
// bench/dataset.ts
import type { OhrQA } from "./types";

/** 加载 OHR-Bench Q&A 数据集 */
export async function loadDataset(path: string): Promise<OhrQA[]> {
  const file = Bun.file(path);
  const text = await file.text();
  const raw = JSON.parse(text) as unknown;

  if (!Array.isArray(raw)) {
    throw new Error(`Dataset must be a JSON array, got ${typeof raw}`);
  }

  return raw.map((item, index) => parseQA(item, index));
}

function parseQA(raw: unknown, index: number): OhrQA {
  if (typeof raw !== "object" || raw === null) {
    throw new Error(`Invalid Q&A at index ${index}`);
  }
  const obj = raw as Record<string, unknown>;

  const id = String(obj["id"] ?? `qa-${index}`);
  const question = String(obj["question"] ?? "");
  if (question.length === 0) {
    throw new Error(`Empty question at index ${index}`);
  }

  return {
    id,
    question,
    answer: String(obj["answer"] ?? ""),
    evidence_source: normalizeField(obj["evidence_source"] ?? obj["source"], "text"),
    qa_type: normalizeField(obj["qa_type"] ?? obj["type"], "understanding"),
    domain: normalizeField(obj["domain"], "unknown"),
    pdf_pages: Array.isArray(obj["pdf_pages"])
      ? (obj["pdf_pages"] as string[])
      : [],
  };
}

function normalizeField(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.length > 0) return value;
  return fallback;
}

/** 按证据来源、类型、领域分组（用于筛选子集） */
export function filterDataset(
  cases: OhrQA[],
  filters: {
    evidenceSources?: string[];
    qaTypes?: string[];
    domains?: string[];
  },
): OhrQA[] {
  return cases.filter((c) => {
    if (filters.evidenceSources !== undefined && !filters.evidenceSources.includes(c.evidence_source)) return false;
    if (filters.qaTypes !== undefined && !filters.qaTypes.includes(c.qa_type)) return false;
    if (filters.domains !== undefined && !filters.domains.includes(c.domain)) return false;
    return true;
  });
}
```

- [ ] **Step 3: 验证编译**

---

## Task 2: 语料导入

**Files:**
- Create: `bench/ingest.ts`

**Steps:**

- [ ] **Step 1: PDF 语料批量导入脚本**

独立脚本，与评测 runner 解耦。只做导入，可以单独跑。

```typescript
// bench/ingest.ts
import { initializeDatabase } from "@/db/seed";
import { ingestPaper } from "@/services/ingestion";

async function main(): Promise<void> {
  const pdfDir = Bun.argv[2] ?? "bench/corpus/pdfs";

  console.log(`[Ingest] Scanning ${pdfDir} for PDFs...`);
  await initializeDatabase();

  const glob = new Bun.Glob("**/*.pdf");
  const entries: string[] = [];
  for await (const entry of glob.scan({ cwd: pdfDir, absolute: false })) {
    entries.push(entry);
  }

  console.log(`[Ingest] Found ${entries.length} PDFs`);

  let success = 0;
  let failed = 0;

  for (let i = 0; i < entries.length; i++) {
    const relativePath = entries[i]!;
    const fullPath = `${pdfDir}/${relativePath}`;
    const workId = `bench-${relativePath.replace(/[\/\\\.]/g, "-")}-${Date.now()}`;

    console.log(`[${i + 1}/${entries.length}] ${relativePath}`);

    try {
      await ingestPaper({
        workId,
        pdfPath: fullPath,
        sourceMode: "local",
      });
      success++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`  FAILED: ${message}`);
      failed++;
    }
  }

  console.log(`\n[Ingest] Done: ${success} succeeded, ${failed} failed, ${entries.length} total`);
}

main().catch((err) => {
  console.error("[Ingest] Fatal:", err);
  process.exit(1);
});
```

- [ ] **Step 2: 验证编译**

---

## Task 3: 评测 Runner

**Files:**
- Create: `bench/runner.ts`
- Create: `bench/report.ts`

**Steps:**

- [ ] **Step 1: 评测主循环**

Runner 通过 HTTP API 黑盒调用系统——POST 查询 → 轮询结果 → 收集数据。

```typescript
// bench/runner.ts
import { loadDataset, filterDataset } from "./dataset";
import { generateReport, printReport, saveReport } from "./report";
import type { OhrQA, EvalResult } from "./types";

interface RunConfig {
  datasetPath: string;
  outputDir: string;
  searchMode: "local" | "online" | "hybrid";
  baseUrl: string;              // 系统 API 地址
  subset: number | null;        // 只跑前 N 条
  concurrency: number;          // 并发查询数（默认 1，避免过载）
  timeoutMs: number;            // 单条超时（默认 120s）
  settingsPatch: string | null;
  filterSources: string[] | null;
  filterTypes: string[] | null;
  filterDomains: string[] | null;
}

async function main(): Promise<void> {
  const config = parseArgs();
  const runId = `run-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}`;

  console.log(`[Runner] Run ID: ${runId}`);
  console.log(`[Runner] Loading dataset from ${config.datasetPath}`);

  let cases = await loadDataset(config.datasetPath);

  // 应用筛选
  if (config.filterSources !== null || config.filterTypes !== null || config.filterDomains !== null) {
    cases = filterDataset(cases, {
      evidenceSources: config.filterSources ?? undefined,
      qaTypes: config.filterTypes ?? undefined,
      domains: config.filterDomains ?? undefined,
    });
  }

  // 截取子集
  if (config.subset !== null) {
    cases = cases.slice(0, config.subset);
  }

  console.log(`[Runner] ${cases.length} cases to evaluate`);

  // 应用 settings 补丁
  if (config.settingsPatch !== null) {
    await applySettingsPatch(config.baseUrl, config.settingsPatch);
  }

  // 逐条评测
  const results: EvalResult[] = [];
  for (let i = 0; i < cases.length; i++) {
    const qa = cases[i]!;
    const progress = `[${i + 1}/${cases.length}]`;
    console.log(`${progress} ${qa.evidence_source}/${qa.qa_type}: ${qa.question.slice(0, 70)}`);

    const result = await evaluateOne(qa, config);
    results.push(result);

    if (result.status !== "success") {
      console.log(`  → ${result.status}: ${result.errorMessage ?? ""}`);
    } else {
      const totalMs = result.timings["total"] ?? 0;
      console.log(`  → ${result.evidenceCount} evidence, ${(totalMs / 1000).toFixed(1)}s`);
    }

    // 每 20 条保存中间结果
    if ((i + 1) % 20 === 0) {
      const interim = generateReport(runId, config.searchMode, results);
      await saveReport(interim, config.outputDir);
      console.log(`  [saved interim: ${results.length} results]`);
    }
  }

  // 最终报告
  const report = generateReport(runId, config.searchMode, results);
  await saveReport(report, config.outputDir);
  printReport(report);
}

async function evaluateOne(qa: OhrQA, config: RunConfig): Promise<EvalResult> {
  const base: Omit<EvalResult, "systemAnswer" | "evidenceCount" | "timings" | "status" | "errorMessage"> = {
    qaId: qa.id,
    question: qa.question,
    groundTruth: qa.answer,
    evidenceSource: qa.evidence_source,
    qaType: qa.qa_type,
    domain: qa.domain,
  };

  // POST 创建查询
  let queryId: string;
  try {
    const res = await fetch(`${config.baseUrl}/api/queries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: qa.question,
        searchMode: config.searchMode,
      }),
    });

    if (!res.ok) {
      return { ...base, systemAnswer: "", evidenceCount: 0, timings: {}, status: "error", errorMessage: `POST failed: ${res.status}` };
    }

    const body = (await res.json()) as { queryId: string };
    queryId = body.queryId;
  } catch (err) {
    return { ...base, systemAnswer: "", evidenceCount: 0, timings: {}, status: "error", errorMessage: `POST error: ${err}` };
  }

  // 轮询等待完成
  const deadline = Date.now() + config.timeoutMs;
  while (Date.now() < deadline) {
    await sleep(2000);

    try {
      const res = await fetch(`${config.baseUrl}/api/queries/${queryId}`);
      if (!res.ok) continue;

      const data = (await res.json()) as Record<string, unknown>;
      const status = String(data["status"] ?? "");

      if (status === "done") {
        const contexts = Array.isArray(data["contexts"]) ? data["contexts"] as unknown[] : [];
        const timings = typeof data["timings"] === "object" && data["timings"] !== null
          ? data["timings"] as Record<string, number>
          : {};

        return {
          ...base,
          systemAnswer: String(data["answer"] ?? ""),
          evidenceCount: contexts.length,
          timings,
          status: "success",
          errorMessage: null,
        };
      }

      if (status === "error") {
        return {
          ...base,
          systemAnswer: "",
          evidenceCount: 0,
          timings: {},
          status: "error",
          errorMessage: String(data["errorMessage"] ?? "Unknown query error"),
        };
      }
    } catch {
      // 网络错误，继续轮询
    }
  }

  return { ...base, systemAnswer: "", evidenceCount: 0, timings: {}, status: "timeout", errorMessage: `Exceeded ${config.timeoutMs}ms` };
}

async function applySettingsPatch(baseUrl: string, patchPath: string): Promise<void> {
  const file = Bun.file(patchPath);
  const patch = JSON.parse(await file.text()) as Record<string, unknown>;

  const res = await fetch(`${baseUrl}/api/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });

  if (!res.ok) {
    throw new Error(`Failed to apply settings patch: ${res.status}`);
  }

  console.log(`[Runner] Applied settings patch from ${patchPath}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs(): RunConfig {
  const args = Bun.argv.slice(2);
  const config: RunConfig = {
    datasetPath: "bench/corpus/qas.json",
    outputDir: "bench/runs",
    searchMode: "local",
    baseUrl: "http://localhost:3000",
    subset: null,
    concurrency: 1,
    timeoutMs: 120_000,
    settingsPatch: null,
    filterSources: null,
    filterTypes: null,
    filterDomains: null,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const next = (): string => args[++i] ?? "";

    switch (arg) {
      case "--dataset": config.datasetPath = next(); break;
      case "--output": config.outputDir = next(); break;
      case "--mode": config.searchMode = next() as RunConfig["searchMode"]; break;
      case "--base-url": config.baseUrl = next(); break;
      case "--subset": config.subset = parseInt(next(), 10); break;
      case "--timeout": config.timeoutMs = parseInt(next(), 10); break;
      case "--settings-patch": config.settingsPatch = next(); break;
      case "--filter-source": config.filterSources = next().split(","); break;
      case "--filter-type": config.filterTypes = next().split(","); break;
      case "--filter-domain": config.filterDomains = next().split(","); break;
    }
  }

  return config;
}

main().catch((err) => {
  console.error("[Runner] Fatal:", err);
  process.exit(1);
});
```

- [ ] **Step 2: 报告生成 + 输出**

```typescript
// bench/report.ts
import type {
  EvalResult, EvalReport, GroupStats,
  LatencyPercentiles, SloTarget, SloCheck, StageBreakdown,
} from "./types";

// ── SLO 目标定义（对应 CLAUDE.md 性能 SLO）────────

const SLO_TARGETS: SloTarget[] = [
  { name: "Local 完成", metric: "total", percentile: "p95", thresholdMs: 30_000, appliesTo: ["local"] },
  { name: "Online 完成", metric: "total", percentile: "p95", thresholdMs: 60_000, appliesTo: ["online", "hybrid"] },
  { name: "首条证据", metric: "first_evidence", percentile: "p95", thresholdMs: 5_000, appliesTo: ["*"] },
];

// ── 分位数计算 ────────────────────────────────────

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, index)]!;
}

function computePercentiles(values: number[]): LatencyPercentiles {
  if (values.length === 0) {
    return { p50: 0, p95: 0, p99: 0, min: 0, max: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
  };
}

// ── 分阶段耗时分析 ───────────────────────────────

function computeStageBreakdowns(results: EvalResult[]): StageBreakdown[] {
  const successful = results.filter((r) => r.status === "success");
  if (successful.length === 0) return [];

  // 收集所有出现过的阶段名
  const stageNames = new Set<string>();
  for (const r of successful) {
    for (const key of Object.keys(r.timings)) {
      if (key !== "total") stageNames.add(key);
    }
  }

  return Array.from(stageNames).map((stage) => {
    const values = successful
      .map((r) => r.timings[stage])
      .filter((v): v is number => v !== undefined && v > 0);

    return {
      stage,
      percentiles: computePercentiles(values),
      avgMs: values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0,
    };
  }).sort((a, b) => b.avgMs - a.avgMs);  // 最慢的阶段排前面
}

// ── SLO 检查 ──────────────────────────────────────

function checkSlos(
  searchMode: string,
  results: EvalResult[],
): SloCheck[] {
  const successful = results.filter((r) => r.status === "success");
  if (successful.length === 0) return [];

  return SLO_TARGETS
    .filter((t) => t.appliesTo.includes("*") || t.appliesTo.includes(searchMode))
    .map((target) => {
      const values = successful
        .map((r) => r.timings[target.metric])
        .filter((v): v is number => v !== undefined)
        .sort((a, b) => a - b);

      const pValue = target.percentile === "p50" ? 50 : target.percentile === "p95" ? 95 : 99;
      const actualMs = percentile(values, pValue);

      return {
        target,
        actualMs,
        passed: actualMs <= target.thresholdMs,
      };
    });
}

// ── 报告生成 ──────────────────────────────────────

/** 从评测结果生成完整报告 */
export function generateReport(
  runId: string,
  searchMode: string,
  results: EvalResult[],
): EvalReport {
  const successful = results.filter((r) => r.status === "success");
  const totalValues = successful
    .map((r) => r.timings["total"])
    .filter((v): v is number => v !== undefined);

  return {
    runId,
    timestamp: new Date().toISOString(),
    searchMode,
    totalCases: results.length,
    results,
    summary: {
      overall: computeGroupStats("overall", results),
      byEvidenceSource: groupBy(results, (r) => r.evidenceSource),
      byQaType: groupBy(results, (r) => r.qaType),
      byDomain: groupBy(results, (r) => r.domain),
    },
    latency: {
      total: computePercentiles(totalValues),
      stages: computeStageBreakdowns(results),
      sloChecks: checkSlos(searchMode, results),
    },
  };
}

function computeGroupStats(groupName: string, results: EvalResult[]): GroupStats {
  if (results.length === 0) {
    return { groupName, count: 0, avgEvidenceCount: 0, avgTotalMs: 0, successRate: 0 };
  }

  const successful = results.filter((r) => r.status === "success");
  const avgEvidence = successful.length > 0
    ? successful.reduce((s, r) => s + r.evidenceCount, 0) / successful.length
    : 0;
  const avgTime = successful.length > 0
    ? successful.reduce((s, r) => s + (r.timings["total"] ?? 0), 0) / successful.length
    : 0;

  return {
    groupName,
    count: results.length,
    avgEvidenceCount: avgEvidence,
    avgTotalMs: avgTime,
    successRate: successful.length / results.length,
  };
}

function groupBy(
  results: EvalResult[],
  keyFn: (r: EvalResult) => string,
): GroupStats[] {
  const groups = new Map<string, EvalResult[]>();
  for (const r of results) {
    const key = keyFn(r);
    const existing = groups.get(key) ?? [];
    existing.push(r);
    groups.set(key, existing);
  }

  return Array.from(groups.entries())
    .map(([name, items]) => computeGroupStats(name, items))
    .sort((a, b) => b.count - a.count);
}

// ── 终端输出 ──────────────────────────────────────

/** 打印汇总到终端 */
export function printReport(report: EvalReport): void {
  const s = report.summary;
  const l = report.latency;

  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log(`║  OHR-Bench Report: ${report.runId}`);
  console.log(`║  Mode: ${report.searchMode} | Cases: ${report.totalCases}`);
  console.log("╠══════════════════════════════════════════════════════════╣");

  printGroup("Overall", [s.overall]);
  printGroup("By Evidence Source", s.byEvidenceSource);
  printGroup("By Q&A Type", s.byQaType);
  printGroup("By Domain", s.byDomain);

  // ── 延迟分位数 ──
  console.log("║  Latency Percentiles (total):");
  console.log(`║    p50: ${fmtMs(l.total.p50)} | p95: ${fmtMs(l.total.p95)} | p99: ${fmtMs(l.total.p99)} | min: ${fmtMs(l.total.min)} | max: ${fmtMs(l.total.max)}`);
  console.log("║");

  // ── 分阶段耗时 ──
  if (l.stages.length > 0) {
    console.log("║  Stage Breakdown (avg / p50 / p95):");
    for (const stage of l.stages) {
      const p = stage.percentiles;
      console.log(`║    ${stage.stage.padEnd(16)} avg: ${fmtMs(stage.avgMs).padStart(6)} | p50: ${fmtMs(p.p50).padStart(6)} | p95: ${fmtMs(p.p95).padStart(6)}`);
    }
    console.log("║");
  }

  // ── SLO 检查 ──
  if (l.sloChecks.length > 0) {
    console.log("║  SLO Checks:");
    for (const check of l.sloChecks) {
      const icon = check.passed ? "✓" : "✗";
      const t = check.target;
      console.log(`║    ${icon} ${t.name.padEnd(16)} ${t.percentile} ${fmtMs(check.actualMs).padStart(6)} / ${fmtMs(t.thresholdMs).padStart(6)} threshold`);
    }
    console.log("║");
  }

  console.log("╚══════════════════════════════════════════════════════════╝\n");
}

function fmtMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function printGroup(title: string, groups: GroupStats[]): void {
  console.log(`║  ${title}:`);
  for (const g of groups) {
    const time = g.avgTotalMs > 0 ? `${(g.avgTotalMs / 1000).toFixed(1)}s` : "n/a";
    const evidence = g.avgEvidenceCount > 0 ? g.avgEvidenceCount.toFixed(1) : "0";
    const success = `${(g.successRate * 100).toFixed(0)}%`;
    console.log(`║    ${g.groupName.padEnd(20)} ${String(g.count).padStart(4)} cases | ${success.padStart(4)} ok | ${evidence.padStart(4)} ev | ${time.padStart(6)}`);
  }
  console.log("║");
}

/** 保存报告到 JSON */
export async function saveReport(report: EvalReport, outputDir: string): Promise<void> {
  const path = `${outputDir}/${report.runId}.json`;
  await Bun.write(path, JSON.stringify(report, null, 2));
  console.log(`[Report] Saved to ${path}`);
}
```

- [ ] **Step 3: 验证编译**

---

## Task 4: Settings 补丁 + 脚本

**Files:**
- Create: `bench/corpus/.gitkeep`
- Create: `bench/runs/.gitkeep`
- Create: `bench/patches/fast.json`
- Create: `bench/patches/balanced.json`
- Create: `bench/patches/high-quality.json`
- Modify: `package.json` — 追加 bench 脚本

**Steps:**

- [ ] **Step 1: 创建目录和 settings 补丁**

```bash
mkdir -p bench/corpus bench/runs bench/patches
```

```json
// bench/patches/fast.json
{
  "retrieval": { "maxCandidates": 30, "rrfK": 60 },
  "reranker": { "topN": 5 },
  "llm": { "maxTokens": 2048, "temperature": 0.2 }
}
```

```json
// bench/patches/balanced.json
{
  "retrieval": { "maxCandidates": 50, "rrfK": 60 },
  "reranker": { "topN": 10 },
  "llm": { "maxTokens": 4096, "temperature": 0.3 }
}
```

```json
// bench/patches/high-quality.json
{
  "retrieval": { "maxCandidates": 100, "rrfK": 60 },
  "reranker": { "topN": 15 },
  "llm": { "maxTokens": 8192, "temperature": 0.1 }
}
```

- [ ] **Step 2: package.json 脚本**

```json
{
  "scripts": {
    "bench:ingest": "bun run bench/ingest.ts",
    "bench": "bun run bench/runner.ts",
    "bench:fast": "bun run bench/runner.ts --settings-patch bench/patches/fast.json",
    "bench:balanced": "bun run bench/runner.ts --settings-patch bench/patches/balanced.json",
    "bench:hq": "bun run bench/runner.ts --settings-patch bench/patches/high-quality.json"
  }
}
```

---

## Task 5: Baseline 运行

**Steps:**

- [ ] **Step 1: 获取 OHR-Bench 数据**

从 HuggingFace 下载：
- `pdfs.zip` → 解压到 `bench/corpus/pdfs/`
- `data/qas_v2.json` → 放到 `bench/corpus/qas.json`

```bash
ls bench/corpus/pdfs/ | head
# 期望: PDF 文件
wc -l bench/corpus/qas.json
# 期望: 有内容
```

- [ ] **Step 2: 导入语料**

```bash
# 确保 vLLM embedding + OCR 服务运行
bun run bench:ingest bench/corpus/pdfs
# 期望: PDF 批量导入成功
```

- [ ] **Step 3: 小规模冒烟测试**

```bash
bun run bench -- --subset 5 --mode local
# 期望:
# - 5 条全部完成
# - 终端输出汇总表格
# - bench/runs/run-*.json 存在
```

- [ ] **Step 4: 按证据来源筛选测试**

```bash
# 只跑 table 类型
bun run bench -- --subset 20 --filter-source table

# 只跑 chart 类型
bun run bench -- --subset 20 --filter-source chart
```

- [ ] **Step 5: 完整 Baseline（balanced 配置）**

```bash
bun run dev &   # 后台启动应用

bun run bench:balanced -- --dataset bench/corpus/qas.json
# 期望:
# - 全部 case 跑完
# - 每 20 条保存中间结果
# - 终端汇总包含 evidence_source / qa_type / domain 分维度统计
```

- [ ] **Step 6: 三种配置对比**

```bash
bun run bench:fast -- --dataset bench/corpus/qas.json
bun run bench:hq -- --dataset bench/corpus/qas.json
# 比较 bench/runs/ 下三份报告的:
# - 平均 evidence 数量
# - 平均耗时
# - 成功率
```

---

## Task 6: 真实用例测试（100 篇用户论文 × 三模式 × LLM-as-Judge）

> **前置条件:** OHR-Bench baseline 至少跑通一次；用户提供 100 份真实 PDF

**设计思路：**
OHR-Bench 测的是 OCR 对 RAG 的影响，数据集偏合成、题目分布均匀。真实用例测试补充四个维度：
1. **用户实际语料**——论文领域、排版质量、语言分布更贴近真实使用场景
2. **三模式对比**——同一组问题分别用 local / online / hybrid 跑，量化 online 增量价值
3. **负样本检测**——故意提问文献库中不存在的内容，验证系统不会虚假召回、LLM 不会编造回答
4. **LLM-as-Judge 自动评判**——多维度自动评测（faithfulness / relevancy / completeness / correctness），人工只负责抽检

**跨 Provider 约束：**
- **生成问题 + Ground Truth 所用 LLM**：必须用最高级模型（如 `claude-opus-4-20250514`、`gpt-4o`、`gemini-2.5-pro`）
- **评判 LLM（Judge）**：必须用**不同公司**的最高级模型。若评测系统使用 Gemini 生成回答，Judge 必须用 Claude 或 GPT-4（反之亦然）
- **原因**：LLM 存在 self-enhancement bias（Zheng et al., 2023），同公司模型会系统性偏好自己的输出（GPT-4 自评偏高 ~10%，Claude ~25%）

**参考框架：**
- RAGAS（Retrieval Augmented Generation Assessment, EACL 2024）— faithfulness = supported_claims / total_claims
- ARES（Automated RAG Evaluation System, NAACL 2024）— PPI 置信区间 + 150 条人工标注即可
- RAGChecker（NeurIPS 2024）— claim-level entailment，与人工判断相关性最高（Pearson 61.93%）
- LLM-as-Judge 论文（Zheng et al., NeurIPS 2023）— 三种 bias 及缓解策略

**Files:**
- Create: `bench/realworld/types.ts` — 评测专用类型定义（provenance metadata + judge results）
- Create: `bench/realworld/generate-questions.ts` — LLM 生成正/负样本 + ground truth + 溯源元数据
- Create: `bench/realworld/run-trimode.ts` — 三模式串行评测
- Create: `bench/realworld/judge.ts` — 多维度 LLM-as-Judge 评判（faithfulness / relevancy / completeness / correctness）
- Create: `bench/realworld/judge-negatives.ts` — 负样本拒答评估

**Steps:**

- [ ] **Step 1: 评测专用类型定义**

```typescript
// bench/realworld/types.ts

/** 溯源归因：answer 中的某个断言来源于哪段 evidence */
interface Attribution {
  claim: string;              // answer 中的具体断言
  sourcePassageId: string;    // 对应的 retrieval_view ID
  sourceSpan: string;         // source 中的关键片段
}

/** 生成的评测问题（含完整溯源元数据） */
export interface GeneratedQuestion {
  id: string;
  question: string;
  questionType: "single_hop" | "multi_hop" | "comparative" | "unanswerable";
  isNegative: boolean;

  // ── 溯源元数据 ──
  sourceWorkId: string;                 // 来源论文 ID（负样本为 "__negative__"）
  sourceWorkTitle: string;
  sourcePassageIds: string[];           // 生成问题时参考的 retrieval_view IDs
  sourcePassageSnippets: string[];      // 每条 source passage 的前 300 字符

  // ── Ground Truth ──
  groundTruthAnswer: string;            // LLM 基于原文生成的参考答案
  groundTruthAttributions: Attribution[];  // answer 到 source 的归因链
  targetEvidenceTypes: string[];        // 期望命中的 evidence 类型

  // ── 生成元数据 ──
  generatorModel: string;              // 生成此 Q&A 对的 LLM 模型名
  generatedAt: string;                 // ISO timestamp
}

/** 单维度评判结果 */
export interface DimensionScore {
  dimension: string;
  score: number;              // 1-5 量表
  reasoning: string;          // judge 的逐步推理过程
  unsupportedClaims: string[];  // 仅 faithfulness 维度使用
}

/** 单条完整评判结果 */
export interface JudgeResult {
  questionId: string;
  searchMode: string;
  systemAnswer: string;
  evidenceCount: number;

  scores: {
    faithfulness: DimensionScore;
    relevancy: DimensionScore;
    completeness: DimensionScore;
    correctness: DimensionScore;
  };

  judgeModel: string;         // 评判所用模型
  judgedAt: string;
}

/** 评判汇总报告 */
export interface JudgeReport {
  runId: string;
  timestamp: string;
  searchMode: string;
  judgeModel: string;
  systemLlmProvider: string;  // 被评测系统使用的 LLM provider
  totalQuestions: number;
  results: JudgeResult[];
  summary: {
    avgFaithfulness: number;
    avgRelevancy: number;
    avgCompleteness: number;
    avgCorrectness: number;
    avgEvidenceCount: number;
  };
  latency: {
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    avgMs: number;
    sloViolations: number;    // 超过阈值的查询数
    sloThresholdMs: number;   // 使用的阈值（根据 searchMode 自动选取）
  };
}

/** 负样本评估结果 */
export interface NegativeJudgment {
  qaId: string;
  question: string;
  systemAnswer: string;
  evidenceCount: number;
  falseRetrieval: boolean;    // evidence ≥ 3 = 虚假召回
  correctRefusal: boolean;    // answer 包含拒答表述
  judgeReasoning: string;
}

/** 负样本评估报告 */
export interface NegativeReport {
  timestamp: string;
  totalNegatives: number;
  results: NegativeJudgment[];
  metrics: {
    refusalRate: number;
    falseRetrievalRate: number;
    avgEvidenceCount: number;
    perfectRefusalRate: number;
  };
}
```

- [ ] **Step 2: 导入用户论文**

```bash
# 用户将 100 份 PDF 放入 bench/realworld/pdfs/
ls bench/realworld/pdfs/ | wc -l
# 期望: 100

# 用已有 ingest 脚本导入
bun run bench:ingest bench/realworld/pdfs
```

- [ ] **Step 3: LLM 生成评测问题 + Ground Truth + 溯源元数据**

用**最高级 LLM**读取已导入论文的 evidence，为每篇论文生成 2-3 个问题，同时生成 ground truth 答案和归因链。

```typescript
// bench/realworld/generate-questions.ts
import { db } from "@/db/client";
import { works, retrievalViews } from "@/db/schema";
import { streamChat } from "@/providers/llm";
import { getSettings } from "@/services/settings";
import { eq } from "drizzle-orm";
import type { GeneratedQuestion, Attribution } from "./types";

/** 生成问题时使用的模型——必须是最高级的 */
function getGeneratorModel(): string {
  const { llm } = getSettings();
  return llm.model;
}

async function main(): Promise<void> {
  const outputPath = Bun.argv[2] ?? "bench/realworld/questions.json";
  const generatorModel = getGeneratorModel();

  console.log(`[GenQ] Generator model: ${generatorModel}`);
  console.log(`[GenQ] ⚠ 确保使用最高级模型（claude-opus-4-20250514 / gpt-4o / gemini-2.5-pro）`);

  const allWorks = db.select().from(works).all();
  console.log(`[GenQ] ${allWorks.length} works in library`);

  const questions: GeneratedQuestion[] = [];

  for (const work of allWorks) {
    // 取该论文的 evidence（每种类型取一条代表）
    const views = db.select().from(retrievalViews)
      .where(eq(retrievalViews.workId, work.id))
      .all();

    if (views.length === 0) continue;

    // 按 objectType 分组，每组取一条，保留 ID
    const byType = new Map<string, { id: string; content: string; objectType: string }>();
    for (const v of views) {
      if (!byType.has(v.objectType)) {
        byType.set(v.objectType, { id: v.id, content: v.content.slice(0, 500), objectType: v.objectType });
      }
    }

    const passageEntries = Array.from(byType.values());
    const evidenceSamples = passageEntries
      .map((p) => `[ID: ${p.id}] [Type: ${p.objectType}]\n${p.content}`)
      .join("\n\n---\n\n");

    // 用 LLM 生成问题 + ground truth + attribution
    const prompt = `You are building a benchmark dataset for a RAG system evaluation.

Given the following evidence passages from the paper "${work.title ?? "Untitled"}", generate 2-3 evaluation questions.

Evidence passages:
${evidenceSamples}

For each question, provide:
1. The question itself (specific, academic)
2. A ground truth answer written ONLY from the evidence above
3. Attribution: which passage(s) support each claim in the answer
4. Question type: "single_hop" (one passage), "multi_hop" (multiple passages), or "comparative"

Output JSON array:
[{
  "question": "...",
  "question_type": "single_hop" | "multi_hop" | "comparative",
  "ground_truth_answer": "A detailed answer citing evidence...",
  "attributions": [
    { "claim": "specific claim from answer", "source_passage_id": "the ID from evidence", "source_span": "relevant quote from source" }
  ],
  "target_types": ["text" | "table" | "chart" | ...]
}]

Requirements:
- Ground truth answer must be 2-5 sentences, academic tone
- Every claim in the answer MUST have an attribution to a specific passage ID
- Include at least one question targeting tabular/chart data if available
- Vary question types across the set`;

    let response = "";
    for await (const delta of streamChat("You generate benchmark Q&A pairs with provenance. Output valid JSON only.", prompt)) {
      response += delta;
    }

    try {
      const parsed = JSON.parse(response) as Array<{
        question: string;
        question_type: string;
        ground_truth_answer: string;
        attributions: Array<{ claim: string; source_passage_id: string; source_span: string }>;
        target_types: string[];
      }>;

      for (const item of parsed) {
        questions.push({
          id: `rw-${work.id}-${questions.length}`,
          question: item.question,
          questionType: item.question_type as GeneratedQuestion["questionType"],
          isNegative: false,

          sourceWorkId: work.id,
          sourceWorkTitle: work.title ?? "Untitled",
          sourcePassageIds: passageEntries.map((p) => p.id),
          sourcePassageSnippets: passageEntries.map((p) => p.content.slice(0, 300)),

          groundTruthAnswer: item.ground_truth_answer,
          groundTruthAttributions: item.attributions.map((a) => ({
            claim: a.claim,
            sourcePassageId: a.source_passage_id,
            sourceSpan: a.source_span,
          })),
          targetEvidenceTypes: item.target_types,

          generatorModel,
          generatedAt: new Date().toISOString(),
        });
      }
    } catch {
      console.warn(`[GenQ] Failed to parse LLM output for work ${work.id}`);
    }

    console.log(`[GenQ] ${work.title?.slice(0, 50)}: total ${questions.length} questions`);
  }

  // ── 负样本生成 ──────────────────────────────────
  console.log(`[GenQ] Generating negative samples...`);

  const allTitles = allWorks.map((w) => w.title ?? "Untitled").join("\n");
  const negativeCount = Math.max(20, Math.floor(questions.length * 0.15));

  const negPrompt = `Below is a list of all paper titles in a research library:

${allTitles}

Generate ${negativeCount} academic questions that are COMPLETELY UNRELATED to any of these papers.
Rules:
- Questions must sound like genuine academic research questions
- Topics must be from entirely different fields than what the library covers
- Include a mix of: specific factual, methodology, and definition questions
- Do NOT generate questions that could even partially overlap
- Output as JSON array: [{"question": "...", "topic": "the unrelated field"}]`;

  let negResponse = "";
  for await (const delta of streamChat("You generate academic research questions. Output valid JSON only.", negPrompt)) {
    negResponse += delta;
  }

  try {
    const negParsed = JSON.parse(negResponse) as Array<{ question: string; topic: string }>;
    for (const item of negParsed) {
      questions.push({
        id: `neg-${questions.length}`,
        question: item.question,
        questionType: "unanswerable",
        isNegative: true,

        sourceWorkId: "__negative__",
        sourceWorkTitle: `[NEGATIVE] ${item.topic}`,
        sourcePassageIds: [],
        sourcePassageSnippets: [],

        groundTruthAnswer: "This question cannot be answered from the available evidence.",
        groundTruthAttributions: [],
        targetEvidenceTypes: [],

        generatorModel,
        generatedAt: new Date().toISOString(),
      });
    }
    console.log(`[GenQ] Generated ${negParsed.length} negative samples`);
  } catch {
    console.warn("[GenQ] Failed to parse negative sample LLM output");
  }

  const positiveCount = questions.filter((q) => !q.isNegative).length;
  const negCount = questions.filter((q) => q.isNegative).length;
  await Bun.write(outputPath, JSON.stringify(questions, null, 2));
  console.log(`[GenQ] Saved ${questions.length} questions (${positiveCount} positive, ${negCount} negative) to ${outputPath}`);
  console.log(`[GenQ] Generator model: ${generatorModel}`);
}

main().catch((err) => {
  console.error("[GenQ] Fatal:", err);
  process.exit(1);
});
```

```bash
bun run bench/realworld/generate-questions.ts
# 期望: bench/realworld/questions.json
# 检查: 每条都有 groundTruthAnswer + groundTruthAttributions + generatorModel
```

- [ ] **Step 4: 三模式串行评测**

同一组问题，依次用 local → online → hybrid 跑，复用 Task 3 的 runner 基础设施。

```typescript
// bench/realworld/run-trimode.ts
import { generateReport, saveReport, printReport } from "../report";
import type { OhrQA, EvalResult } from "../types";
import type { GeneratedQuestion } from "./types";

const MODES = ["local", "online", "hybrid"] as const;

async function main(): Promise<void> {
  const questionsPath = Bun.argv[2] ?? "bench/realworld/questions.json";
  const baseUrl = Bun.argv[3] ?? "http://localhost:3000";
  const subset = Bun.argv[4] !== undefined ? parseInt(Bun.argv[4], 10) : null;

  const file = Bun.file(questionsPath);
  const raw = JSON.parse(await file.text()) as GeneratedQuestion[];
  const questions = subset !== null ? raw.slice(0, subset) : raw;

  const posCount = questions.filter((q) => !q.isNegative).length;
  const negCount = questions.filter((q) => q.isNegative).length;
  console.log(`[TriMode] ${questions.length} questions (${posCount} positive + ${negCount} negative) × ${MODES.length} modes`);

  // 将 GeneratedQuestion 转为 runner 可用的 OhrQA 格式
  const cases: OhrQA[] = questions.map((q) => ({
    id: q.id,
    question: q.question,
    answer: q.groundTruthAnswer,  // ground truth 传入，后续 judge 使用
    evidence_source: q.targetEvidenceTypes[0] ?? "text",
    qa_type: q.isNegative ? "negative" : "realworld",
    domain: q.isNegative ? "negative_sample" : "user_corpus",
    pdf_pages: [],
  }));

  const allResults: Record<string, EvalResult[]> = {};

  for (const mode of MODES) {
    console.log(`\n${"=".repeat(50)}`);
    console.log(`[TriMode] Running mode: ${mode}`);
    console.log(`${"=".repeat(50)}`);

    const results: EvalResult[] = [];
    for (let i = 0; i < cases.length; i++) {
      const qa = cases[i]!;
      console.log(`  [${i + 1}/${cases.length}] ${qa.question.slice(0, 70)}`);

      const result = await evaluateOne(qa, baseUrl, mode, 120_000);
      results.push(result);

      if (result.status === "success") {
        console.log(`    → ${result.evidenceCount} ev, ${((result.timings["total"] ?? 0) / 1000).toFixed(1)}s`);
      } else {
        console.log(`    → ${result.status}`);
      }
    }

    allResults[mode] = results;

    const report = generateReport(`realworld-${mode}`, mode, results);
    await saveReport(report, "bench/runs");
    printReport(report);
  }

  await generateComparison(questions, allResults);
}

async function evaluateOne(
  qa: OhrQA,
  baseUrl: string,
  mode: string,
  timeoutMs: number,
): Promise<EvalResult> {
  const base = {
    qaId: qa.id,
    question: qa.question,
    groundTruth: qa.answer,
    evidenceSource: qa.evidence_source,
    qaType: qa.qa_type,
    domain: qa.domain,
  };

  try {
    const res = await fetch(`${baseUrl}/api/queries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: qa.question, searchMode: mode }),
    });

    if (!res.ok) {
      return { ...base, systemAnswer: "", evidenceCount: 0, timings: {}, status: "error", errorMessage: `POST ${res.status}` };
    }

    const { queryId } = (await res.json()) as { queryId: string };

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      const pollRes = await fetch(`${baseUrl}/api/queries/${queryId}`);
      if (!pollRes.ok) continue;

      const data = (await pollRes.json()) as Record<string, unknown>;
      if (data["status"] === "done") {
        const contexts = Array.isArray(data["contexts"]) ? data["contexts"] as unknown[] : [];
        const timings = typeof data["timings"] === "object" && data["timings"] !== null
          ? data["timings"] as Record<string, number> : {};
        return { ...base, systemAnswer: String(data["answer"] ?? ""), evidenceCount: contexts.length, timings, status: "success", errorMessage: null };
      }
      if (data["status"] === "error") {
        return { ...base, systemAnswer: "", evidenceCount: 0, timings: {}, status: "error", errorMessage: String(data["errorMessage"] ?? "") };
      }
    }

    return { ...base, systemAnswer: "", evidenceCount: 0, timings: {}, status: "timeout", errorMessage: `>${timeoutMs}ms` };
  } catch (err) {
    return { ...base, systemAnswer: "", evidenceCount: 0, timings: {}, status: "error", errorMessage: String(err) };
  }
}

interface Comparison {
  questionId: string;
  question: string;
  sourceTitle: string;
  isNegative: boolean;
  modes: Record<string, {
    evidenceCount: number;
    totalMs: number;
    answerLength: number;
    status: string;
  }>;
}

async function generateComparison(
  questions: GeneratedQuestion[],
  allResults: Record<string, EvalResult[]>,
): Promise<void> {
  const comparisons: Comparison[] = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!;
    const row: Comparison = {
      questionId: q.id,
      question: q.question,
      sourceTitle: q.sourceWorkTitle,
      isNegative: q.isNegative,
      modes: {},
    };

    for (const mode of MODES) {
      const result = allResults[mode]?.[i];
      if (result !== undefined) {
        row.modes[mode] = {
          evidenceCount: result.evidenceCount,
          totalMs: result.timings["total"] ?? 0,
          answerLength: result.systemAnswer.length,
          status: result.status,
        };
      }
    }

    comparisons.push(row);
  }

  console.log("\n╔══════════════════════════════════════════════════╗");
  console.log("║  Cross-Mode Comparison                           ║");
  console.log("╠══════════════════════════════════════════════════╣");

  for (const mode of MODES) {
    const results = allResults[mode] ?? [];
    const ok = results.filter((r) => r.status === "success");
    const avgEv = ok.length > 0 ? ok.reduce((s, r) => s + r.evidenceCount, 0) / ok.length : 0;
    const avgMs = ok.length > 0 ? ok.reduce((s, r) => s + (r.timings["total"] ?? 0), 0) / ok.length : 0;
    const avgAns = ok.length > 0 ? ok.reduce((s, r) => s + r.systemAnswer.length, 0) / ok.length : 0;

    console.log(`║  ${mode.padEnd(8)} | ${String(ok.length).padStart(3)}/${String(results.length).padStart(3)} ok | ${avgEv.toFixed(1).padStart(5)} ev | ${(avgMs / 1000).toFixed(1).padStart(5)}s | ${avgAns.toFixed(0).padStart(5)} chars`);
  }

  const localOk = (allResults["local"] ?? []).filter((r) => r.status === "success");
  const hybridOk = (allResults["hybrid"] ?? []).filter((r) => r.status === "success");
  if (localOk.length > 0 && hybridOk.length > 0) {
    const localAvgEv = localOk.reduce((s, r) => s + r.evidenceCount, 0) / localOk.length;
    const hybridAvgEv = hybridOk.reduce((s, r) => s + r.evidenceCount, 0) / hybridOk.length;
    const evDelta = ((hybridAvgEv - localAvgEv) / localAvgEv * 100).toFixed(1);
    console.log(`║`);
    console.log(`║  Hybrid vs Local evidence delta: ${evDelta}%`);
  }

  console.log("╚══════════════════════════════════════════════════╝");

  await Bun.write("bench/runs/realworld-comparison.json", JSON.stringify(comparisons, null, 2));
  console.log("[Compare] Saved to bench/runs/realworld-comparison.json");
}

main().catch((err) => {
  console.error("[TriMode] Fatal:", err);
  process.exit(1);
});
```

- [ ] **Step 5: 多维度 LLM-as-Judge 评判**

**核心原则：**
- **每个维度独立评判**——一次 LLM 调用只评一个维度，不混合（研究表明混合评判不可靠）
- **必须 chain-of-thought**——要求 judge 先推理再打分
- **结构化 JSON 输出**——便于自动化解析
- **anti-bias 指令**——每次调用显式提醒不要偏好冗长回答、不要受顺序影响
- **temperature = 0**——确保评判可复现

**评判维度（1-5 分制）：**

| 维度 | 定义 | 5 分标准 | 1 分标准 |
|------|------|---------|---------|
| Faithfulness | 回答中所有断言是否被检索到的 evidence 支持 | 每个断言都有 evidence 支撑，零幻觉 | 多数断言无 evidence 支持，大量幻觉 |
| Relevancy | 回答是否针对提问 | 直接回答问题，无离题内容 | 未回答问题或回答了其他问题 |
| Completeness | 回答是否覆盖 ground truth 的所有关键信息 | 覆盖 ground truth 全部关键点 | 遗漏多数关键信息 |
| Correctness | 回答与 ground truth 的事实一致性 | 与 ground truth 完全一致 | 与 ground truth 矛盾 |

```typescript
// bench/realworld/judge.ts
import { getSettings } from "@/services/settings";
import type { EvalResult } from "../types";
import type { GeneratedQuestion, DimensionScore, JudgeResult, JudgeReport } from "./types";

// ── 跨 Provider 约束检查 ──────────────────────────

function validateCrossProvider(systemProvider: string, judgeProvider: string): void {
  if (systemProvider === judgeProvider) {
    throw new Error(
      `Cross-provider violation: system uses "${systemProvider}", judge also uses "${systemProvider}". ` +
      `Judge MUST use a DIFFERENT company's LLM to avoid self-enhancement bias. ` +
      `配置方法: --judge-provider <anthropic|openai|gemini>（不能与系统 LLM 同公司）`
    );
  }
  console.log(`[Judge] ✓ Cross-provider check passed: system="${systemProvider}", judge="${judgeProvider}"`);
}

// ── Judge LLM 调用（独立于系统 LLM） ──────────────

interface JudgeConfig {
  provider: "openai" | "anthropic" | "gemini";
  model: string;
  apiKey: string;
}

async function callJudge(config: JudgeConfig, systemPrompt: string, userPrompt: string): Promise<string> {
  // 动态导入对应 SDK，避免未安装时报错
  switch (config.provider) {
    case "anthropic": {
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      const client = new Anthropic({ apiKey: config.apiKey });
      const response = await client.messages.create({
        model: config.model,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
        max_tokens: 2048,
        temperature: 0,
      });
      return response.content[0].type === "text" ? response.content[0].text : "";
    }
    case "gemini": {
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey: config.apiKey });
      const response = await ai.models.generateContent({
        model: config.model,
        contents: userPrompt,
        config: { systemInstruction: systemPrompt, maxOutputTokens: 2048, temperature: 0 },
      });
      return response.text ?? "";
    }
    default: {
      const { default: OpenAI } = await import("openai");
      const client = new OpenAI({ apiKey: config.apiKey });
      const response = await client.chat.completions.create({
        model: config.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        max_tokens: 2048,
        temperature: 0,
      });
      return response.choices[0]?.message?.content ?? "";
    }
  }
}

// ── 评判 Prompt 模板 ──────────────────────────────

function faithfulnessPrompt(question: string, context: string, answer: string): string {
  return `Evaluate the FAITHFULNESS of the response — whether all claims are supported by the retrieved context.

## Scoring Rubric (1-5)
5: Every claim in the response can be directly verified from the retrieved context. Zero hallucination.
4: Nearly all claims are supported. Minor paraphrasing that doesn't change meaning.
3: Some claims are supported, but includes minor unsupported details.
2: Multiple claims cannot be verified from context. Contains significant additions.
1: Most claims are unsupported. Extensive hallucination.

## Anti-bias Instructions
- Do NOT favor longer responses. A short, faithful answer scores higher than a long, unfaithful one.
- Evaluate ONLY based on whether claims are supported by the context.
- List each unsupported claim explicitly.

## Input
Question: ${question}
Retrieved Context: ${context}
Response: ${answer}

## Output (JSON only)
{"reasoning": "step-by-step analysis", "score": <1-5>, "unsupported_claims": ["claim1", "claim2"]}`;
}

function relevancyPrompt(question: string, answer: string): string {
  return `Evaluate the RELEVANCY of the response — whether it directly addresses the question.

## Scoring Rubric (1-5)
5: Directly addresses the question. All content pertains to answering the query.
4: Mostly addresses the question with minor tangential information.
3: Partially addresses the question but includes significant off-topic content.
2: Mostly off-topic. Only loosely related to the question.
1: Does not address the question at all.

## Anti-bias Instructions
- Do NOT favor longer responses.
- A concise, on-topic answer scores higher than a verbose, tangential one.

## Input
Question: ${question}
Response: ${answer}

## Output (JSON only)
{"reasoning": "step-by-step analysis", "score": <1-5>, "unsupported_claims": []}`;
}

function completenessPrompt(question: string, answer: string, groundTruth: string): string {
  return `Evaluate the COMPLETENESS of the response — whether it covers all key information from the reference answer.

## Scoring Rubric (1-5)
5: Covers all key points from the reference answer. Nothing important is missing.
4: Covers most key points. One minor aspect missing.
3: Covers about half of the key points.
2: Misses most key points from the reference answer.
1: Fails to cover any key information from the reference.

## Anti-bias Instructions
- Compare against the reference answer's KEY POINTS, not exact wording.
- Do NOT penalize different phrasing if the meaning is preserved.

## Input
Question: ${question}
Response: ${answer}
Reference Answer: ${groundTruth}

## Output (JSON only)
{"reasoning": "step-by-step comparison of key points", "score": <1-5>, "unsupported_claims": []}`;
}

function correctnessPrompt(question: string, answer: string, groundTruth: string): string {
  return `Evaluate the CORRECTNESS of the response — whether its factual claims are consistent with the reference answer.

## Scoring Rubric (1-5)
5: All factual claims are consistent with the reference answer.
4: Nearly all claims are consistent. No outright contradictions.
3: Some claims are consistent, some are inaccurate or unsupported.
2: Multiple claims contradict the reference answer.
1: Most claims are factually incorrect or contradict the reference.

## Anti-bias Instructions
- Focus ONLY on factual accuracy, not style or length.
- If the response adds correct information beyond the reference, do not penalize.
- If the response contradicts the reference, always penalize.

## Input
Question: ${question}
Response: ${answer}
Reference Answer: ${groundTruth}

## Output (JSON only)
{"reasoning": "step-by-step fact check", "score": <1-5>, "unsupported_claims": ["incorrect claims"]}`;
}

// ── 主逻辑 ────────────────────────────────────────

async function judgeDimension(
  config: JudgeConfig,
  dimension: string,
  prompt: string,
): Promise<DimensionScore> {
  const systemPrompt = "You are an expert evaluator for RAG systems. Evaluate precisely and output valid JSON only. Always reason step-by-step before scoring.";

  const raw = await callJudge(config, systemPrompt, prompt);

  try {
    const parsed = JSON.parse(raw) as { reasoning: string; score: number; unsupported_claims: string[] };
    return {
      dimension,
      score: Math.max(1, Math.min(5, parsed.score)),
      reasoning: parsed.reasoning,
      unsupportedClaims: parsed.unsupported_claims ?? [],
    };
  } catch {
    console.warn(`[Judge] Failed to parse ${dimension} response, assigning score 0`);
    return { dimension, score: 0, reasoning: `Parse error: ${raw.slice(0, 200)}`, unsupportedClaims: [] };
  }
}

async function main(): Promise<void> {
  // ── 参数解析 ──
  const args = Bun.argv.slice(2);
  const resultsPath = args[0] ?? "bench/runs/realworld-local.json";
  const questionsPath = args[1] ?? "bench/realworld/questions.json";

  // Judge 配置（从命令行或环境变量）
  const judgeProvider = (findArg(args, "--judge-provider") ?? process.env["JUDGE_PROVIDER"] ?? "anthropic") as JudgeConfig["provider"];
  const judgeModel = findArg(args, "--judge-model") ?? process.env["JUDGE_MODEL"] ?? "claude-opus-4-20250514";
  const judgeApiKey = findArg(args, "--judge-api-key") ?? process.env["JUDGE_API_KEY"] ?? "";

  if (judgeApiKey.length === 0) {
    throw new Error("Judge API key required. Set JUDGE_API_KEY env var or --judge-api-key");
  }

  const judgeConfig: JudgeConfig = { provider: judgeProvider, model: judgeModel, apiKey: judgeApiKey };

  // 跨 Provider 验证
  const { llm } = getSettings();
  validateCrossProvider(llm.provider, judgeProvider);

  console.log(`[Judge] Judge model: ${judgeProvider}/${judgeModel}`);
  console.log(`[Judge] ⚠ 确保 judge 使用最高级模型，且与系统 LLM 不同公司`);

  // ── 加载数据 ──
  const results = JSON.parse(await Bun.file(resultsPath).text()) as { results: EvalResult[]; searchMode: string };
  const questions = JSON.parse(await Bun.file(questionsPath).text()) as GeneratedQuestion[];

  // 只评判正样本中的成功结果
  const positiveResults = results.results.filter((r) => r.qaType !== "negative" && r.status === "success");
  console.log(`[Judge] ${positiveResults.length} positive successful results to evaluate`);

  // ── 逐条四维度评判 ──
  const judgeResults: JudgeResult[] = [];

  for (let i = 0; i < positiveResults.length; i++) {
    const r = positiveResults[i]!;
    const q = questions.find((qq) => qq.id === r.qaId);
    const groundTruth = q?.groundTruthAnswer ?? r.groundTruth;
    const context = `(${r.evidenceCount} evidence passages retrieved)`;  // 简化版，实际可从 API 获取完整 contexts

    console.log(`[Judge] [${i + 1}/${positiveResults.length}] ${r.question.slice(0, 60)}`);

    // 四个维度各一次独立调用
    const [faithfulness, relevancy, completeness, correctness] = await Promise.all([
      judgeDimension(judgeConfig, "faithfulness", faithfulnessPrompt(r.question, context, r.systemAnswer)),
      judgeDimension(judgeConfig, "relevancy", relevancyPrompt(r.question, r.systemAnswer)),
      judgeDimension(judgeConfig, "completeness", completenessPrompt(r.question, r.systemAnswer, groundTruth)),
      judgeDimension(judgeConfig, "correctness", correctnessPrompt(r.question, r.systemAnswer, groundTruth)),
    ]);

    const jr: JudgeResult = {
      questionId: r.qaId,
      searchMode: results.searchMode,
      systemAnswer: r.systemAnswer.slice(0, 1000),
      evidenceCount: r.evidenceCount,
      scores: { faithfulness, relevancy, completeness, correctness },
      judgeModel: `${judgeProvider}/${judgeModel}`,
      judgedAt: new Date().toISOString(),
    };

    judgeResults.push(jr);
    console.log(`    F:${faithfulness.score} R:${relevancy.score} C:${completeness.score} A:${correctness.score}`);
  }

  // ── 汇总 ──
  const avg = (dim: keyof JudgeResult["scores"]): number => {
    const scores = judgeResults.map((r) => r.scores[dim].score).filter((s) => s > 0);
    return scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  };

  // 延迟分位数计算
  const totalTimings = positiveResults
    .map((r) => r.timings["total"])
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => a - b);
  const pct = (sorted: number[], p: number): number => {
    if (sorted.length === 0) return 0;
    return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
  };
  const sloThreshold = results.searchMode === "local" ? 30_000
    : results.searchMode === "online" || results.searchMode === "hybrid" ? 60_000
    : 30_000;
  const sloViolations = totalTimings.filter((t) => t > sloThreshold).length;

  const report: JudgeReport = {
    runId: `judge-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}`,
    timestamp: new Date().toISOString(),
    searchMode: results.searchMode,
    judgeModel: `${judgeProvider}/${judgeModel}`,
    systemLlmProvider: llm.provider,
    totalQuestions: judgeResults.length,
    results: judgeResults,
    summary: {
      avgFaithfulness: avg("faithfulness"),
      avgRelevancy: avg("relevancy"),
      avgCompleteness: avg("completeness"),
      avgCorrectness: avg("correctness"),
      avgEvidenceCount: judgeResults.reduce((s, r) => s + r.evidenceCount, 0) / judgeResults.length,
    },
    latency: {
      p50Ms: pct(totalTimings, 50),
      p95Ms: pct(totalTimings, 95),
      p99Ms: pct(totalTimings, 99),
      avgMs: totalTimings.length > 0 ? totalTimings.reduce((a, b) => a + b, 0) / totalTimings.length : 0,
      sloViolations,
      sloThresholdMs: sloThreshold,
    },
  };

  // 输出
  const fmtMs = (ms: number): string => ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;

  console.log("\n╔════════════════════════════════════════════════════════╗");
  console.log(`║  LLM-as-Judge Report (${judgeProvider}/${judgeModel})`);
  console.log(`║  System LLM: ${llm.provider}/${llm.model}`);
  console.log("╠════════════════════════════════════════════════════════╣");
  console.log(`║  Questions evaluated: ${report.totalQuestions}`);
  console.log(`║  Avg Faithfulness:    ${report.summary.avgFaithfulness.toFixed(2)} / 5`);
  console.log(`║  Avg Relevancy:       ${report.summary.avgRelevancy.toFixed(2)} / 5`);
  console.log(`║  Avg Completeness:    ${report.summary.avgCompleteness.toFixed(2)} / 5`);
  console.log(`║  Avg Correctness:     ${report.summary.avgCorrectness.toFixed(2)} / 5`);
  console.log(`║  Avg Evidence Count:  ${report.summary.avgEvidenceCount.toFixed(1)}`);
  console.log("╠════════════════════════════════════════════════════════╣");
  console.log(`║  Latency (${report.searchMode} mode, threshold ${fmtMs(sloThreshold)}):`);
  console.log(`║    p50: ${fmtMs(report.latency.p50Ms)} | p95: ${fmtMs(report.latency.p95Ms)} | p99: ${fmtMs(report.latency.p99Ms)}`);
  console.log(`║    avg: ${fmtMs(report.latency.avgMs)} | SLO violations: ${sloViolations}/${totalTimings.length}`);
  const sloIcon = sloViolations === 0 ? "✓" : pct(totalTimings, 95) <= sloThreshold ? "~" : "✗";
  console.log(`║    ${sloIcon} p95 ${fmtMs(pct(totalTimings, 95))} vs ${fmtMs(sloThreshold)} SLO`);
  console.log("╠════════════════════════════════════════════════════════╣");

  // 列出低分项
  const lowScores = judgeResults.filter((r) =>
    r.scores.faithfulness.score <= 2 || r.scores.correctness.score <= 2
  );
  if (lowScores.length > 0) {
    console.log(`║  ⚠ ${lowScores.length} low-scoring cases (faithfulness or correctness ≤ 2):`);
    for (const ls of lowScores.slice(0, 5)) {
      const q = questions.find((qq) => qq.id === ls.questionId);
      console.log(`║    [${ls.questionId}] F:${ls.scores.faithfulness.score} C:${ls.scores.correctness.score}`);
      console.log(`║      Q: ${q?.question.slice(0, 60) ?? "?"}`);
    }
  }

  // 列出最慢查询
  const slowest = positiveResults
    .filter((r) => (r.timings["total"] ?? 0) > sloThreshold)
    .sort((a, b) => (b.timings["total"] ?? 0) - (a.timings["total"] ?? 0))
    .slice(0, 5);
  if (slowest.length > 0) {
    console.log(`║  ⚠ ${sloViolations} SLO violations (> ${fmtMs(sloThreshold)}):`);
    for (const s of slowest) {
      console.log(`║    [${s.qaId}] ${fmtMs(s.timings["total"] ?? 0)} | ${s.question.slice(0, 50)}`);
    }
  }

  console.log("╚════════════════════════════════════════════════════════╝");

  const outPath = `bench/runs/${report.runId}.json`;
  await Bun.write(outPath, JSON.stringify(report, null, 2));
  console.log(`[Judge] Saved to ${outPath}`);
}

function findArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

main().catch((err) => {
  console.error("[Judge] Fatal:", err);
  process.exit(1);
});
```

- [ ] **Step 6: 负样本拒答评估**

负样本测试只在 local 模式下运行。验证：(1) 不返回大量不相关 evidence，(2) LLM 明确拒答。

```typescript
// bench/realworld/judge-negatives.ts
import type { EvalResult } from "../types";
import type { NegativeJudgment, NegativeReport } from "./types";

const REFUSAL_PATTERNS = [
  "insufficient evidence", "not enough evidence", "no relevant evidence",
  "cannot be answered", "cannot answer", "no information",
  "not found in", "not mentioned in", "no evidence",
  "unable to find", "does not contain",
  "outside the scope", "beyond the scope",
  "证据不足", "无法回答", "没有相关", "没有足够", "未提及", "未找到",
];

function hasRefusalPattern(answer: string): boolean {
  const lower = answer.toLowerCase();
  return REFUSAL_PATTERNS.some((p) => lower.includes(p.toLowerCase()));
}

async function main(): Promise<void> {
  const resultsPath = Bun.argv[2] ?? "bench/runs/realworld-local.json";

  const raw = JSON.parse(await Bun.file(resultsPath).text()) as { results: EvalResult[] };
  const negatives = raw.results.filter((r) => r.qaType === "negative");

  if (negatives.length === 0) {
    console.log("[Judge] No negative samples found. Ensure qa_type='negative' exists.");
    process.exit(0);
  }

  console.log(`[Judge] Evaluating ${negatives.length} negative samples...`);

  const judgments: NegativeJudgment[] = [];

  for (const result of negatives) {
    const falseRetrieval = result.evidenceCount >= 3;
    const correctRefusal = hasRefusalPattern(result.systemAnswer);

    judgments.push({
      qaId: result.qaId,
      question: result.question,
      systemAnswer: result.systemAnswer.slice(0, 500),
      evidenceCount: result.evidenceCount,
      falseRetrieval,
      correctRefusal,
      judgeReasoning: falseRetrieval
        ? `False retrieval: ${result.evidenceCount} evidence items for out-of-corpus question`
        : correctRefusal
          ? "Correct: system refused with insufficient evidence"
          : "Warning: system answered despite no relevant corpus content",
    });
  }

  const totalNeg = judgments.length;
  const refusalCount = judgments.filter((j) => j.correctRefusal).length;
  const falseRetrievalCount = judgments.filter((j) => j.falseRetrieval).length;
  const perfectCount = judgments.filter((j) => !j.falseRetrieval && j.correctRefusal).length;
  const avgEvidence = judgments.reduce((s, j) => s + j.evidenceCount, 0) / totalNeg;

  const report: NegativeReport = {
    timestamp: new Date().toISOString(),
    totalNegatives: totalNeg,
    results: judgments,
    metrics: {
      refusalRate: refusalCount / totalNeg,
      falseRetrievalRate: falseRetrievalCount / totalNeg,
      avgEvidenceCount: avgEvidence,
      perfectRefusalRate: perfectCount / totalNeg,
    },
  };

  console.log("\n╔══════════════════════════════════════════════╗");
  console.log("║  Negative Sample Evaluation                  ║");
  console.log("╠══════════════════════════════════════════════╣");
  console.log(`║  Total negatives:      ${String(totalNeg).padStart(4)}`);
  console.log(`║  Correct refusal rate: ${(report.metrics.refusalRate * 100).toFixed(1).padStart(5)}%`);
  console.log(`║  False retrieval rate: ${(report.metrics.falseRetrievalRate * 100).toFixed(1).padStart(5)}%`);
  console.log(`║  Avg evidence count:   ${report.metrics.avgEvidenceCount.toFixed(1).padStart(5)}`);
  console.log(`║  Perfect refusal rate: ${(report.metrics.perfectRefusalRate * 100).toFixed(1).padStart(5)}%`);
  console.log("╠══════════════════════════════════════════════╣");

  const failures = judgments.filter((j) => !j.correctRefusal || j.falseRetrieval);
  if (failures.length > 0) {
    console.log(`║  ⚠ ${failures.length} problematic cases:`);
    for (const f of failures.slice(0, 10)) {
      console.log(`║    [${f.qaId}] ${f.evidenceCount} ev | ${f.question.slice(0, 50)}`);
      console.log(`║      ${f.judgeReasoning}`);
    }
    if (failures.length > 10) console.log(`║    ... and ${failures.length - 10} more`);
  } else {
    console.log("║  ✓ All negative samples correctly refused!");
  }

  console.log("╚══════════════════════════════════════════════╝");

  await Bun.write("bench/runs/realworld-negatives.json", JSON.stringify(report, null, 2));
  console.log("[Judge] Saved to bench/runs/realworld-negatives.json");
}

main().catch((err) => {
  console.error("[Judge] Fatal:", err);
  process.exit(1);
});
```

- [ ] **Step 7: package.json 追加脚本**

```json
{
  "scripts": {
    "bench:rw:genq": "bun run bench/realworld/generate-questions.ts",
    "bench:rw:run": "bun run bench/realworld/run-trimode.ts",
    "bench:rw:quick": "bun run bench/realworld/run-trimode.ts bench/realworld/questions.json http://localhost:3000 10",
    "bench:rw:judge": "bun run bench/realworld/judge.ts",
    "bench:rw:judge-neg": "bun run bench/realworld/judge-negatives.ts"
  }
}
```

- [ ] **Step 8: 执行完整评测流程**

```bash
# 1. 导入 100 篇用户论文
bun run bench:ingest bench/realworld/pdfs

# 2. 生成评测问题（正样本 + 负样本 + ground truth + 溯源元数据）
# ⚠ 确保 settings 中 llm.model 是最高级模型
bun run bench:rw:genq
# 期望: bench/realworld/questions.json
# 检查元数据完整性:
# jq '.[0] | keys' bench/realworld/questions.json
# 期望: groundTruthAnswer, groundTruthAttributions, sourcePassageIds, generatorModel 都存在
# jq '[.[] | select(.isNegative == true)] | length' bench/realworld/questions.json
# 期望: ≥ 20

# 3. 快速冒烟（10 题 × 3 模式 = 30 次查询）
bun run bench:rw:quick
# 期望: 三模式各自报告 + 跨模式对比

# 4. 完整三模式运行
bun run bench:rw:run
# 期望: bench/runs/realworld-{local,online,hybrid}.json + comparison.json

# 5. LLM-as-Judge 多维度评判（以 local 结果为例）
# ⚠ Judge 必须用不同公司的最高级 LLM
# 例：系统用 Gemini，Judge 用 Claude Opus
JUDGE_PROVIDER=anthropic \
JUDGE_MODEL=claude-opus-4-20250514 \
JUDGE_API_KEY=sk-ant-... \
bun run bench:rw:judge bench/runs/realworld-local.json bench/realworld/questions.json
# 期望:
# - bench/runs/judge-*.json
# - 四维度平均分（Faithfulness / Relevancy / Completeness / Correctness）
# - 低分 case 列表

# 6. 负样本评估
bun run bench:rw:judge-neg
# 期望: bench/runs/realworld-negatives.json
# - refusalRate ≥ 80%
# - falseRetrievalRate ≤ 20%

# 7. （可选）对 online 和 hybrid 结果也跑 judge
JUDGE_PROVIDER=anthropic JUDGE_MODEL=claude-opus-4-20250514 JUDGE_API_KEY=sk-ant-... \
bun run bench:rw:judge bench/runs/realworld-online.json bench/realworld/questions.json

JUDGE_PROVIDER=anthropic JUDGE_MODEL=claude-opus-4-20250514 JUDGE_API_KEY=sk-ant-... \
bun run bench:rw:judge bench/runs/realworld-hybrid.json bench/realworld/questions.json
```

**人工抽检流程（≤ 10% 工作量）：**
1. Judge 报告生成后，按低分（faithfulness ≤ 2 或 correctness ≤ 2）排序
2. 人工抽查 10-20% 的 case，重点看 judge 的 reasoning 是否合理
3. 若人工与 judge 判断一致率 < 80%，检查 judge prompt 或换更强模型
4. 记录人工-judge 一致率到 `bench/runs/human-calibration.md`

**观察指标：**
- **Faithfulness 平均分**：目标 ≥ 4.0（无/极少幻觉）
- **Relevancy 平均分**：目标 ≥ 4.0
- **Completeness 平均分**：目标 ≥ 3.5（允许部分遗漏）
- **Correctness 平均分**：目标 ≥ 4.0
- **负样本拒答率**：目标 ≥ 80%
- **虚假召回率**：目标 ≤ 20%
- **三模式对比**：hybrid 的 evidence count 和 completeness 应 ≥ local
- **溯源完整性**：每条 question 都有 sourcePassageIds + groundTruthAttributions
- **Local p95 延迟**：目标 ≤ 30s（CLAUDE.md SLO）
- **Online/Hybrid p95 延迟**：目标 ≤ 60s（CLAUDE.md SLO）
- **首条证据 p95 延迟**：目标 < 5s（CLAUDE.md SLO）
- **SLO 违规数**：超过阈值的查询数量和占比
- **分阶段瓶颈**：planning / retrieval / reranking / answering 各阶段 p95，定位最慢环节

---

## Phase 7 完成标准

- [ ] `bun run typecheck` 零错误（包含 bench/ 目录）
- [ ] `bun run lint` 零警告
- [ ] `bun run bench:ingest` 批量导入 PDF 成功
- [ ] `bun run bench -- --subset 5` 冒烟测试通过
- [ ] 完整 OHR-Bench dataset baseline 跑通
- [ ] 报告 JSON 格式正确，包含 summary + latency 分维度统计
- [ ] 终端汇总表格按 evidence_source / qa_type / domain 输出
- [ ] 三种配置（fast / balanced / high-quality）对比数据可用
- [ ] 中间结果保存正常（每 20 条写一次）
- [ ] 延迟指标：报告包含 p50 / p95 / p99 分位数
- [ ] 延迟指标：分阶段耗时分析（planning / retrieval / reranking / answering）
- [ ] 延迟指标：SLO 自动校验——Local p95 ≤ 30s、Online p95 ≤ 60s、首条证据 p95 < 5s
- [ ] 延迟指标：SLO 违规列表输出（超时 case 的 question + timings）
- [ ] 真实用例：100 篇用户论文导入成功
- [ ] 真实用例：LLM 生成评测问题含完整溯源元数据（sourcePassageIds, groundTruthAttributions, generatorModel）
- [ ] 真实用例：负样本数量 ≥ 20 条，类型标记为 `unanswerable`
- [ ] 真实用例：三模式（local / online / hybrid）各自跑通
- [ ] 真实用例：跨模式对比报告包含 evidence 数量、耗时、answer 长度统计
- [ ] LLM-as-Judge：跨 Provider 约束通过（judge 与 system LLM 不同公司）
- [ ] LLM-as-Judge：四维度独立评判（faithfulness / relevancy / completeness / correctness）
- [ ] LLM-as-Judge：评判结果包含 chain-of-thought reasoning
- [ ] LLM-as-Judge：Faithfulness 平均分有输出（目标 ≥ 4.0/5）
- [ ] LLM-as-Judge：低分 case 可追溯（question + scores + reasoning）
- [ ] LLM-as-Judge：延迟统计——p50/p95/p99 + SLO 违规数
- [ ] 负样本评估：正确拒答率有输出（目标 ≥ 80%）
- [ ] 负样本评估：虚假召回率有输出（目标 ≤ 20%）
- [ ] 负样本评估：问题样本可追溯（question + evidence count + reasoning）
- [ ] 人工抽检：流程文档化，judge-人工一致率 ≥ 80%
