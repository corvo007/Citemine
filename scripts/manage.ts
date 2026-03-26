import "dotenv/config";
/**
 * Unified settings management CLI.
 *
 * Usage:
 *   npx tsx scripts/manage.ts show                        — 显示当前配置
 *   npx tsx scripts/manage.ts preset <name>               — 加载预设 (balanced / high_quality)
 *   npx tsx scripts/manage.ts set <path> <value>          — 修改单个配置项
 *   npx tsx scripts/manage.ts env                         — 显示已加载的环境变量
 *   npx tsx scripts/manage.ts reset                       — 删除 DB 并重新初始化
 */

import { existsSync, unlinkSync } from "node:fs";
import { getSettings, updateSettings, getPreset, applyPreset } from "@/Services/Settings";

const command = process.argv[2];

switch (command) {
  case "show":
    cmdShow();
    break;
  case "preset":
    cmdPreset(process.argv[3]);
    break;
  case "set":
    cmdSet(process.argv[3], process.argv[4]);
    break;
  case "env":
    cmdEnv();
    break;
  case "reset":
    cmdReset();
    break;
  default:
    printUsage();
}

// ─────────────────────────────────────────────

function cmdShow(): void {
  const s = getSettings();
  console.log("═══ Current Settings ═══\n");

  console.log("LLM:");
  for (const [role, cfg] of Object.entries(s.llm)) {
    console.log(`  ${role}: ${cfg.model} (${cfg.provider}, temp=${cfg.temperature}, maxTokens=${cfg.maxTokens})`);
  }

  console.log(`\nEmbedding: ${s.embedding.model} @ ${s.embedding.baseUrl}`);
  console.log(`  dimensions=${s.embedding.dimensions}, maxInputChars=${s.embedding.maxInputChars}`);

  console.log(`\nReranker: ${s.reranker.model} @ ${s.reranker.baseUrl}`);
  console.log(`  topN=${s.reranker.topN}, maxInputChars=${s.reranker.maxInputChars}`);

  console.log(`\nOCR: mode=${s.ocr.ocrMode}`);
  for (const p of s.ocr.providers) {
    const token = p.token.length > 0 ? p.token.slice(0, 8) + "..." : "EMPTY";
    if (p.provider === "mineru") {
      console.log(`  mineru: model=${p.modelVersion}, apiUrl=${p.apiUrl}, token=${token}`);
    } else {
      console.log(`  paddleocr: url=${p.serviceUrl}, token=${token}`);
    }
  }

  console.log(`\nRetrieval: fts=${s.retrieval.ftsWeight} ann=${s.retrieval.annWeight} rrfK=${s.retrieval.rrfK} maxCandidates=${s.retrieval.maxCandidates}`);

  console.log(`\nOnline Search:`);
  console.log(`  maxResults=${s.onlineSearch.maxResults}, overFetch=${s.onlineSearch.overFetchMultiplier}x`);
  console.log(`  targetIngested=${s.onlineSearch.targetIngested}, concurrency=${s.onlineSearch.initialConcurrency}→${s.onlineSearch.maxConcurrency}`);
  console.log(`  stallThreshold=${s.onlineSearch.stallThresholdMs}ms, llmSelectCount=${s.onlineSearch.llmSelectCount}`);
  console.log(`  Search providers: ${s.onlineSearch.searchProviders.map((p) => p.provider).join(", ")}`);
  console.log(`  PDF sources: ${s.onlineSearch.pdfSourceProviders.map((p) => p.provider).join(" → ")}`);
  console.log(`  Download: ${s.onlineSearch.downloadProviders.map((p) => `${p.provider}(${p.timeoutMs}ms)`).join(" → ")}`);
  const uw = s.onlineSearch.pdfSourceProviders.find((p) => p.provider === "unpaywall");
  console.log(`  Unpaywall email: ${uw?.email || "NOT SET"}`);

  console.log(`\nJournal Quality:`);
  console.log(`  cacheTtl=${s.journalQuality.cacheTtlDays}d`);
  console.log(`  tierThresholds: T1≥${s.journalQuality.tierThresholds.tier1MinIf} T2≥${s.journalQuality.tierThresholds.tier2MinIf} T3≥${s.journalQuality.tierThresholds.tier3MinIf}`);
  if (s.journalQuality.easyScholar != null) {
    console.log(`  easyScholar: ${s.journalQuality.easyScholar.enabled ? "enabled" : "disabled"}`);
  }
}

function cmdPreset(name: string | undefined): void {
  if (name == null) {
    const presets = ["balanced", "high_quality"];
    console.log("Available presets:", presets.join(", "));
    console.log("Usage: npx tsx scripts/manage.ts preset <name>");
    return;
  }

  const presetPath = `presets/${name}.json`;
  if (!existsSync(presetPath)) {
    console.error(`Preset not found: ${presetPath}`);
    process.exit(1);
  }

  const preset = getPreset(name);
  const after = applyPreset(preset);

  console.log(`Loaded preset: ${name} (merged with providers.json)`);
  console.log(`  LLM: ${after.llm.answer.model}`);
  console.log(`  Reranker topN: ${after.reranker.topN}`);
  console.log(`  Online maxResults: ${after.onlineSearch.maxResults}`);
  console.log(`  Search: ${after.onlineSearch.searchProviders.map((p) => p.provider).join(", ")}`);
}

function cmdSet(path: string | undefined, value: string | undefined): void {
  if (path == null || value == null) {
    console.log("Usage: npx tsx scripts/manage.ts set <path> <value>");
    console.log("Examples:");
    console.log("  set reranker.topN 15");
    console.log("  set onlineSearch.maxResults 30");
    console.log("  set onlineSearch.targetIngested 8");
    console.log("  set embedding.maxInputChars 6000");
    console.log("  set llm.planner.temperature 0.5");
    console.log("  set journalQuality.tierThresholds.tier1MinIf 12");
    return;
  }

  const s = getSettings();
  const parts = path.split(".");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let obj: any = s;
  for (let i = 0; i < parts.length - 1; i++) {
    obj = obj[parts[i]!];
    if (obj == null) {
      console.error(`Invalid path: ${path} (failed at "${parts[i]}")`);
      process.exit(1);
    }
  }

  const key = parts[parts.length - 1]!;
  const oldValue = obj[key];
  if (oldValue === undefined) {
    console.error(`Unknown setting: ${path}`);
    process.exit(1);
  }

  // Parse value to correct type
  let parsed: unknown = value;
  if (typeof oldValue === "number") parsed = Number(value);
  else if (typeof oldValue === "boolean") parsed = value === "true";

  obj[key] = parsed;
  updateSettings(s);

  console.log(`${path}: ${JSON.stringify(oldValue)} → ${JSON.stringify(parsed)}`);
}

function cmdEnv(): void {
  const envKeys = [
    ["CORE_API_KEY", "CORE search"],
    ["S2_API_KEY", "Semantic Scholar API"],
    ["UNPAYWALL_EMAIL", "Unpaywall PDF source"],
    ["OCR_TOKEN", "PaddleOCR"],
    ["MINEU_TOKEN", "MinerU OCR"],
    ["LLM_API_KEY", "LLM provider"],
    ["PORT", "Server port"],
  ];

  console.log("═══ Environment Variables ═══\n");
  for (const [key, desc] of envKeys) {
    const val = process.env[key!];
    if (val != null && val.length > 0) {
      console.log(`  ${key}: ${val.slice(0, 12)}... (${desc})`);
    } else {
      console.log(`  ${key}: NOT SET (${desc})`);
    }
  }
}

function cmdReset(): void {
  const dbPath = "data/app.db";
  if (existsSync(dbPath)) {
    unlinkSync(dbPath);
    if (existsSync(dbPath + "-wal")) unlinkSync(dbPath + "-wal");
    if (existsSync(dbPath + "-shm")) unlinkSync(dbPath + "-shm");
    console.log("Deleted database. Run `yarn dev` to reinitialize with default preset.");
  } else {
    console.log("No database found.");
  }
}

function printUsage(): void {
  console.log("Paper-QA Settings Manager\n");
  console.log("Commands:");
  console.log("  show                    Show current settings");
  console.log("  preset <name>           Load a preset (balanced / high_quality)");
  console.log("  set <path> <value>      Update a single setting");
  console.log("  env                     Show loaded environment variables");
  console.log("  reset                   Delete DB for fresh start");
  console.log("\nExamples:");
  console.log("  npx tsx scripts/manage.ts show");
  console.log("  npx tsx scripts/manage.ts preset high_quality");
  console.log("  npx tsx scripts/manage.ts set reranker.topN 15");
}
