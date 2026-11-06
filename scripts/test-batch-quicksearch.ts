/**
 * Batch test runner for 10 diverse quick search and list-only questions across distinct fields.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { z } from "zod";

/** What execFileSync throws when the CLI exits non-zero or times out. */
const execFailureSchema = z.object({ message: z.string(), stdout: z.string().optional() });

interface TestCase {
  id: number;
  field: string;
  topic: string;
  question: string;
  mode: "answer" | "list_only";
  expectedIntent: string;
}

const TEST_CASES: TestCase[] = [
  // ── Mode 1: Normal answer generation (5 diverse fields) ──
  {
    id: 1,
    field: "代谢性疾病与临床试验 (GLP-1 / Clinical Trials)",
    topic: "司美格鲁肽与替尔泊肽头对头比较",
    question: "司美格鲁肽与替尔泊肽在减重与降糖疗效及安全性上的头对头比较",
    mode: "answer",
    expectedIntent: "comparison",
  },
  {
    id: 2,
    field: "靶向蛋白降解化学 (Medicinal Chemistry / PROTAC)",
    topic: "PROTAC 泛素化降解分子机制与三元复合物",
    question: "PROTAC 诱导靶蛋白降解的分子机制与三元复合物形成动力学",
    mode: "answer",
    expectedIntent: "mechanism",
  },
  {
    id: 3,
    field: "基因编辑与非病毒递送 (Biotechnology / CRISPR / LNP)",
    topic: "CRISPR-Cas9 体内递送前沿",
    question: "CRISPR-Cas9 体内递送系统的最新研究进展",
    mode: "answer",
    expectedIntent: "survey",
  },
  {
    id: 4,
    field: "肿瘤纳米医学转化争议 (Nanomedicine / Immuno-Oncology)",
    topic: "实体瘤 EPR 效应争议与临床转化",
    question: "实体瘤中增强渗透与滞留（EPR）效应的争议与临床转化困境",
    mode: "answer",
    expectedIntent: "controversy",
  },
  {
    id: 5,
    field: "认知神经科学 (Cognitive Neuroscience / Body Ownership)",
    topic: "橡胶手错觉脑神经机制",
    question: "橡胶手错觉（Rubber Hand Illusion）的多感觉整合与身体所有权脑神经机制",
    mode: "answer",
    expectedIntent: "mechanism",
  },

  // ── Mode 2: List-only evidence rationale (5 diverse fields) ──
  {
    id: 6,
    field: "神经发育生物学与遗传学 (Neurogenetics / Endocrinology)",
    topic: "性别认同与性取向生物学",
    question: "性取向与性别认同的神经生物学与遗传学研究进展",
    mode: "list_only",
    expectedIntent: "survey",
  },
  {
    id: 7,
    field: "社会科学与教育流动性 (Social Mobility / Economics)",
    topic: "家庭背景与代际流动因果机制",
    question: "家庭社会经济地位对子代教育获得与代际流动的因果机制综述",
    mode: "list_only",
    expectedIntent: "survey",
  },
  {
    id: 8,
    field: "放射治疗物理与药代剂量 (Radiation Oncology / Dosimetry)",
    topic: "BNCT BPA 临床输注给药剂量",
    question: "BNCT 中 BPA 的常用输注剂量是多少？",
    mode: "list_only",
    expectedIntent: "factual",
  },
  {
    id: 9,
    field: "细胞生物学与微分布测量 (Cell Biology / Microdistribution)",
    topic: "BNCT 粒子细胞与亚细胞分布综述发现",
    question: "BNCT 中粒子在细胞、亚细胞或组织中的生物分布研究有哪些综述？",
    mode: "list_only",
    expectedIntent: "other",
  },
  {
    id: 10,
    field: "转化药理学比较 (Translational Pharmacology / Head-to-Head)",
    topic: "BPA 与 BSH 优缺点比较",
    question: "BPA 与 BSH 在 BNCT 中的优缺点比较",
    mode: "list_only",
    expectedIntent: "comparison",
  },
];

async function main() {
  console.log(`Starting Batch Test for 10 diverse questions across different modes and domains...\n`);
  const results: Array<{
    test: TestCase;
    durationMs: number;
    output: string;
    summary: string;
  }> = [];

  for (const tc of TEST_CASES) {
    console.log(`\n======================================================`);
    console.log(`[Test ${tc.id}/10] [${tc.mode.toUpperCase()}] ${tc.field}`);
    console.log(`Question: "${tc.question}"`);
    console.log(`======================================================`);

    const args = ["dist/citemine.js", "search", "-m", "local"];
    if (tc.mode === "list_only") {
      args.push("--list");
    }
    args.push(tc.question);

    const start = Date.now();
    let stdout = "";
    try {
      stdout = execFileSync("node", args, {
        encoding: "utf-8",
        timeout: 300_000,
        maxBuffer: 50 * 1024 * 1024,
      });
    } catch (err: unknown) {
      const failed = execFailureSchema.safeParse(err);
      const message = failed.success ? failed.data.message : String(err);
      console.error(`Error running test ${tc.id}:`, message);
      stdout = (failed.success ? failed.data.stdout : undefined) ?? message;
    }
    const durationMs = Date.now() - start;

    console.log(`Completed in ${(durationMs / 1000).toFixed(1)}s`);

    // Analyze output. The CLI prints "Error:" for a failed run (an answer model that returned no
    // text, a timeout) and "answer_truncated" when the answer hit its output limit; in --list mode
    // each explained passage is one indented "[ctx-…]" line, and relevance is not printed.
    const failed = /\bError:/u.test(stdout);
    let summary = "";
    if (tc.mode === "answer") {
      const hasTable = stdout.includes("| ---");
      const truncated = stdout.includes("answer reached the output token limit") || stdout.includes("answer_truncated");
      const answerSnippet = stdout.slice(-1500).trim();
      summary = `Duration: ${(durationMs / 1000).toFixed(1)}s | ${failed ? "FAILED" : "ok"} | Chars: ${stdout.length} | HasTable: ${hasTable} | Truncated: ${truncated}\nSnippet: ${answerSnippet.slice(0, 300)}...`;
    } else {
      const explained = (stdout.match(/^ {2}(?:\x1b\[\d+m)?\[ctx-/gmu) ?? []).length;
      summary = `Duration: ${(durationMs / 1000).toFixed(1)}s | ${failed ? "FAILED" : "ok"} | ExplainedPassages: ${explained}`;
    }

    console.log(`Summary: ${summary}`);
    results.push({ test: tc, durationMs, output: stdout, summary });
  }

  // Save report
  let reportMd = `# 10个不同领域与不同类型快搜大范围测试评估报告\n\n`;
  reportMd += `测试时间: ${new Date().toISOString()}\n\n`;
  reportMd += `## 测试汇总表\n\n`;
  reportMd += `| # | 领域 | 题目 | 模式 | 耗时(s) | 关键特征/指标 |\n`;
  reportMd += `|---|---|---|---|---|---|\n`;

  for (const r of results) {
    reportMd += `| ${r.test.id} | ${r.test.field} | ${r.test.question} | ${r.test.mode} | ${(r.durationMs / 1000).toFixed(1)} | ${r.summary.split("\n")[0]} |\n`;
  }

  reportMd += `\n## 详细输出记录\n\n`;
  for (const r of results) {
    reportMd += `### Test ${r.test.id}: ${r.test.question} (${r.test.mode})\n\n`;
    reportMd += `**领域**: ${r.test.field}  \n`;
    reportMd += `**耗时**: ${(r.durationMs / 1000).toFixed(1)}s  \n\n`;
    reportMd += `\`\`\`text\n${r.output.slice(-2500)}\n\`\`\`\n\n---\n\n`;
  }

  writeFileSync("docs/reports/2026-11-06-batch-quicksearch-evaluation.md", reportMd, "utf-8");
  console.log(`\nAll 10 tests completed! Report saved to docs/reports/2026-11-06-batch-quicksearch-evaluation.md`);
}

main().catch(console.error);
