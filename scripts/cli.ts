import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
/**
 * CiteMine CLI — full-featured command-line interface for headless operation.
 *
 * Usage:  npx tsx scripts/cli.ts <command> [subcommand] [args...]
 *
 * Commands:
 *   library   list | create | switch | delete | rename | stats
 *   zotero    status | collections | import | sync
 *   papers    list | upload | remove | stats
 *   search    <question> [--mode local|online|hybrid] [--library <id>]
 *   dr        <question> [--library <id>]
 *   query     list | show <id>
 *   settings  show | preset | set | env | reset
 */

import { initializeDatabase } from "@/DB/Seed";
import { db, sqlite } from "@/DB/Client";
import { queries, works, libraries as librariesTable } from "@/DB/Schema";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { setupLogging } from "@/Lib/Logger";
import {
  createLibrary,
  switchLibrary,
  listLibraries,
  deleteLibrary,
  renameLibrary,
  getCurrentLibraryId,
  getLibrary,
  getCorpusOverview,
  listLibraryPapers,
} from "@/Services/Library";
import {
  getZoteroStatus,
  listZoteroCollections,
  importFromZotero,
  syncFromZotero,
} from "@/Services/Zotero";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { listQueries, getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { deepResearchExecute, getUserInteraction } from "@/Services/Query/DeepResearch/Orchestrator";
import { getSettings, applyPreset, getPreset } from "@/Services/Settings";
import { runIngestionPipeline } from "@/Services/Ingestion/IngestionPipeline";
import { ConflictError } from "@/Lib/ApiError";
import type { SseWriter, SseEventType } from "@/Lib/SSE";
import type { QueryFilters } from "@/Types/Query";
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline";
import { count, eq, desc, sql } from "drizzle-orm";

// ─── ANSI colors ───

const C = "\x1b[36m"; // cyan
const G = "\x1b[32m"; // green
const Y = "\x1b[33m"; // yellow
const R = "\x1b[31m"; // red
const M = "\x1b[35m"; // magenta
const B = "\x1b[1m";  // bold
const D = "\x1b[2m";  // dim
const X = "\x1b[0m";  // reset

// ─── Arg helpers ───

/** Get argv starting after the subcommand: e.g. `cli library create ...` → index 4 */
function arg(index: number): string | undefined {
  return process.argv[index];
}

/** Parse named flags from argv. Returns map of --flag → value (or "true" for boolean flags). */
function flags(startIndex: number): Map<string, string> {
  const map = new Map<string, string>();
  for (let i = startIndex; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a == null) continue;
    if (a.startsWith("--")) {
      const next = process.argv[i + 1];
      if (next != null && !next.startsWith("--")) {
        map.set(a.slice(2), next);
        i++;
      } else {
        map.set(a.slice(2), "true");
      }
    } else if (a === "-l") {
      map.set("library", process.argv[++i] ?? "");
    } else if (a === "-m") {
      map.set("mode", process.argv[++i] ?? "");
    }
  }
  return map;
}

/** Collect positional args (non-flag) starting from index. */
function positionals(startIndex: number): string[] {
  const result: string[] = [];
  for (let i = startIndex; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a == null) continue;
    if (a.startsWith("-")) {
      if (a.startsWith("--") || a === "-l" || a === "-m") {
        i++; // skip flag value
      }
      continue;
    }
    result.push(a);
  }
  return result;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function shutdown(): void {
  try {
    sqlite.exec("PRAGMA optimize");
    sqlite.close();
  } catch {
    /* best-effort */
  }
  process.exit(0);
}

function die(msg: string): never {
  console.error(`${R}Error:${X} ${msg}`);
  shutdown();
  process.exit(1);
}

/** Resolve --library flag to a library ID. Creates + switches if name provided. */
function resolveLibrary(f: Map<string, string>): string {
  const lib = f.get("library");
  if (lib == null) return getCurrentLibraryId();

  const id = slugify(lib);
  const existing = listLibraries().find((l) => l.id === id);
  if (existing != null) {
    switchLibrary(id);
    return id;
  }
  // Doesn't exist — create it
  try {
    createLibrary(id, lib);
    console.log(`${G}Created library:${X} "${lib}" (${id})`);
  } catch (err) {
    if (!(err instanceof ConflictError)) throw err;
  }
  switchLibrary(id);
  return id;
}

// ══════════════════════════════════════════════════════════════
// COMMANDS
// ══════════════════════════════════════════════════════════════

// ─── library ───

function cmdLibraryList(): void {
  const libs = listLibraries();
  const active = getCurrentLibraryId();

  console.log(`\n  ${B}Libraries${X} (${libs.length})\n`);
  console.log(`  ${"ID".padEnd(24)} ${"Name".padEnd(30)} Papers  Active`);
  console.log("  " + "─".repeat(75));

  for (const lib of libs) {
    const paperCount = db.select({ n: count() }).from(works).where(eq(works.libraryId, lib.id)).get()?.n ?? 0;
    const isActive = lib.id === active ? `${G}  ★${X}` : "";
    console.log(`  ${lib.id.padEnd(24)} ${(lib.displayName ?? "").padEnd(30)} ${String(paperCount).padStart(6)}${isActive}`);
  }
  console.log();
}

function cmdLibraryCreate(): void {
  const name = arg(4);
  const desc = arg(5);
  if (name == null) die("Usage: cli library create <name> [description]");

  const id = slugify(name);
  createLibrary(id, name, desc);
  console.log(`${G}Created:${X} "${name}" (${id})`);
}

function cmdLibrarySwitch(): void {
  const id = arg(4);
  if (id == null) die("Usage: cli library switch <id>");

  switchLibrary(id);
  console.log(`${G}Switched to:${X} ${id}`);
}

async function cmdLibraryDelete(): Promise<void> {
  const id = arg(4);
  if (id == null) die("Usage: cli library delete <id>");

  await deleteLibrary(id);
  console.log(`${G}Deleted:${X} ${id}`);
}

function cmdLibraryRename(): void {
  const id = arg(4);
  const name = arg(5);
  if (id == null || name == null) die("Usage: cli library rename <id> <newName>");

  renameLibrary(id, name);
  console.log(`${G}Renamed:${X} ${id} → "${name}"`);
}

function cmdLibraryStats(): void {
  const id = arg(4) ?? getCurrentLibraryId();
  const lib = getLibrary(id);
  const overview = getCorpusOverview(id);

  console.log(`\n  ${B}Library: ${lib.displayName}${X} (${id})`);
  console.log(`  Papers: ${overview.totalPapers} (${overview.fullText} with embeddings)`);

  if (overview.byYear != null && Object.keys(overview.byYear).length > 0) {
    const years = Object.entries(overview.byYear).sort((a, b) => a[0].localeCompare(b[0]));
    console.log(`  Years: ${years.map(([y, n]) => `${y}(${n})`).join(" ")}`);
  }
  console.log();
}

// ─── zotero ───

async function cmdZoteroStatus(): Promise<void> {
  const status = await getZoteroStatus();
  console.log(status.available ? `${G}Zotero is running${X}` : `${R}Zotero is not running${X}`);
}

async function cmdZoteroCollections(): Promise<void> {
  const status = await getZoteroStatus();
  if (!status.available) die("Zotero is not running");

  const collections = await listZoteroCollections();
  if (collections.length === 0) {
    console.log("No collections found.");
    return;
  }

  console.log(`\n  ${B}Zotero Collections${X} (${collections.length})\n`);
  console.log(`  ${"Key".padEnd(12)} ${"Items".padStart(5)}  Name`);
  console.log("  " + "─".repeat(50));
  for (const c of collections) {
    const indent = c.parentKey ? "└ " : "";
    console.log(`  ${c.key.padEnd(12)} ${String(c.itemCount).padStart(5)}  ${indent}${c.name}`);
  }
  console.log(`\n  Use: ${D}cli zotero import --collection <key>${X}`);
}

async function cmdZoteroImport(): Promise<void> {
  const status = await getZoteroStatus();
  if (!status.available) die("Zotero is not running. Start Zotero desktop first.");

  const f = flags(4);
  const libraryId = resolveLibrary(f);
  const collectionKey = f.get("collection");

  const lib = getLibrary(libraryId);
  const collLabel = collectionKey ? ` (collection: ${collectionKey})` : " (all items)";
  console.log(`\n${B}Importing from Zotero${X} → "${lib.displayName}"${collLabel}\n`);

  const t0 = Date.now();
  const result = await importFromZotero(collectionKey, libraryId);
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(`\n  ${B}Import Complete${X} (${elapsed}s)`);
  console.log(`  Imported: ${G}${result.imported}${X}`);
  console.log(`  Skipped:  ${Y}${result.skipped}${X} (existing / no PDF / duplicate)`);
  console.log(`  Failed:   ${result.failed > 0 ? R : ""}${result.failed}${X}`);
  console.log(`  Total:    ${result.total} academic items\n`);

  if (result.failed > 0) {
    console.log(`  ${D}Check logs in data/logs/ for failure details.${X}`);
  }
}

async function cmdZoteroSync(): Promise<void> {
  const status = await getZoteroStatus();
  if (!status.available) die("Zotero is not running");

  const f = flags(4);
  const libraryId = resolveLibrary(f);
  const collectionKey = f.get("collection");

  console.log(`Syncing from Zotero → ${libraryId}...`);
  const result = await syncFromZotero(collectionKey, libraryId);

  console.log(`\n  ${B}Sync Complete${X}`);
  console.log(`  Imported: ${G}${result.imported}${X}  Updated: ${C}${result.updated}${X}  Skipped: ${Y}${result.skipped}${X}  Failed: ${result.failed > 0 ? R : ""}${result.failed}${X}`);
}

// ─── papers ───

function cmdPapersList(): void {
  const f = flags(4);
  const libraryId = f.get("library") ? resolveLibrary(f) : getCurrentLibraryId();
  const papers = listLibraryPapers(libraryId);

  console.log(`\n  ${B}Papers in ${libraryId}${X} (${papers.length})\n`);

  if (papers.length === 0) {
    console.log("  (empty)\n");
    return;
  }

  // Compact table
  for (const p of papers) {
    const year = p.year != null ? `(${p.year})` : "";
    const doi = p.doi != null ? ` ${D}doi:${p.doi}${X}` : "";
    const emb = p.fullTextAvailable ? `${G}●${X}` : `${R}○${X}`;
    const title = p.title ?? "Untitled";
    console.log(`  ${emb} ${title} ${year}${doi}`);
    console.log(`    ${D}${p.journal}${X}`);
  }
  console.log(`\n  ${G}●${X} embedded  ${R}○${X} not embedded`);
  console.log();
}

async function cmdPapersUpload(): Promise<void> {
  const f = flags(4);
  const pdfPaths = positionals(4);
  if (pdfPaths.length === 0) die("Usage: cli papers upload <pdf-path...> [--library <id>]");

  const libraryId = resolveLibrary(f);
  const uploadDir = "data/papers/local";
  if (!existsSync(uploadDir)) mkdirSync(uploadDir, { recursive: true });

  const items = pdfPaths.map((p) => {
    const absPath = resolve(p);
    if (!existsSync(absPath)) die(`File not found: ${absPath}`);
    const workId = crypto.randomUUID();
    const savePath = `${uploadDir}/${workId}-${basename(absPath)}`;
    // Copy file to data dir
    const buf = readFileSync(absPath);
    writeFileSync(savePath, buf);
    return { input: { workId, pdfPath: savePath, sourceMode: "local" as const } };
  });

  console.log(`Ingesting ${items.length} PDF(s) into ${libraryId}...\n`);
  const t0 = Date.now();
  const results = await runIngestionPipeline(items, { libraryId });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

  const ingested = results.filter((r) => r.status === "ingested").length;
  const dup = results.filter((r) => r.status === "duplicate").length;
  const failed = results.filter((r) => r.status === "failed").length;

  console.log(`\n  ${B}Upload Complete${X} (${elapsed}s)`);
  console.log(`  Ingested: ${G}${ingested}${X}  Duplicates: ${Y}${dup}${X}  Failed: ${failed > 0 ? R : ""}${failed}${X}`);

  for (const r of results) {
    if (r.status === "failed") {
      console.log(`  ${R}✗${X} ${r.error ?? "unknown error"}`);
    }
  }
  console.log();
}

function cmdPapersStats(): void {
  const f = flags(4);
  const libraryId = f.get("library") ? resolveLibrary(f) : getCurrentLibraryId();
  cmdLibraryStats();

  // Show source mode breakdown
  const sources = db
    .select({ mode: works.sourceMode, n: count() })
    .from(works)
    .where(eq(works.libraryId, libraryId))
    .groupBy(works.sourceMode)
    .all();

  if (sources.length > 0) {
    console.log(`  Sources: ${sources.map((s) => `${s.mode ?? "unknown"}(${s.n})`).join(", ")}`);
    console.log();
  }
}

// ─── search (quick search) ───

async function cmdSearch(): Promise<void> {
  const f = flags(3);
  const pos = positionals(3);
  const question = pos[0];
  if (question == null) die("Usage: cli search <question> [--mode local|online|hybrid] [--library <id>]");

  const libraryId = resolveLibrary(f);
  const mode = (f.get("mode") ?? "hybrid") as "local" | "online" | "hybrid";
  const queryId = `cli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  console.log(`\n${B}Quick Search${X} (${mode})`);
  console.log(`${D}Library: ${libraryId} | Query: ${queryId}${X}`);
  console.log(`${C}Q:${X} ${question}\n`);

  // Insert query row
  db.insert(queries)
    .values({ id: queryId, question, searchMode: mode, libraryId, status: "queued" })
    .run();

  const t0 = Date.now();
  let answer = "";
  let evidenceCount = 0;

  const write: SseWriter = (event, data) => {
    switch (event) {
      case "status": {
        const d = data as { step: string; detail: unknown; elapsedMs?: number };
        const ts = d.elapsedMs != null ? `${D}[${(d.elapsedMs / 1000).toFixed(1)}s]${X}` : "";
        const detail = typeof d.detail === "object" ? JSON.stringify(d.detail) : String(d.detail);
        console.log(`  ${ts} ${d.step}: ${detail.slice(0, 120)}`);
        break;
      }
      case "evidence": {
        evidenceCount++;
        const d = data as { title?: string; objectId?: string; score?: number; fullTextAvailable?: boolean };
        const ft = d.fullTextAvailable ? `${G}FT${X}` : `${D}AB${X}`;
        const score = d.score != null ? ` ${D}(${d.score.toFixed(3)})${X}` : "";
        console.log(`  ${C}[${evidenceCount}]${X} ${ft} ${d.title ?? ""}${score}`);
        break;
      }
      case "answer_delta": {
        const d = data as { text: string };
        process.stdout.write(d.text);
        answer += d.text;
        break;
      }
      case "answer": {
        process.stdout.write("\n");
        break;
      }
      case "error": {
        const d = data as { message?: string };
        console.error(`  ${R}Error: ${d.message ?? JSON.stringify(d)}${X}`);
        break;
      }
      default:
        break;
    }
  };

  try {
    await executeQuery(queryId, question, mode, undefined, undefined, write, libraryId);
  } catch (err) {
    console.error(`\n${R}Search failed:${X} ${(err as Error).message}`);
  }

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n${D}── ${evidenceCount} evidence | ${answer.length} chars | ${elapsed}s ──${X}\n`);
}

// ─── dr (deep research) ───

async function cmdDr(): Promise<void> {
  const f = flags(3);
  const pos = positionals(3);
  const question = pos[0];
  if (question == null) die("Usage: cli dr <question> [--library <id>]");

  const libraryId = f.get("library") ? resolveLibrary(f) : getCurrentLibraryId();
  const queryId = `dr-cli-${Date.now()}`;

  console.log(`\n${B}Deep Research${X}`);
  console.log(`${D}Library: ${libraryId} | Query: ${queryId}${X}`);
  console.log(`${C}Q:${X} ${question}\n`);

  db.insert(queries)
    .values({ id: queryId, question, searchMode: "deep_research", libraryId, status: "queued" })
    .run();

  const t0 = Date.now();
  const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

  const tag = (agentId: string): string => {
    if (agentId.startsWith("agent-r")) return `${C}[${agentId}]${X}`;
    if (agentId === "coordinator") return `${M}[coordinator]${X}`;
    if (agentId === "evaluator") return `${Y}[evaluator]${X}`;
    if (agentId === "writer") return `${G}[writer]${X}`;
    return `[${agentId}]`;
  };

  // Interactive readline for ask_user
  const isInteractive = process.stdin.isTTY === true;
  const rl = isInteractive ? createInterface({ input: process.stdin, output: process.stdout }) : null;

  function promptUser(interactionId: string, options: string[]): void {
    const submit = (response: { selectedOptions: string[]; freeText: string }) => {
      const registry = getUserInteraction(queryId);
      if (registry != null) {
        registry.submitResponse(interactionId, response);
        console.log(`${G}Response submitted${X}`);
      }
    };

    if (rl == null) {
      setTimeout(() => {
        console.log(`${D}(Non-interactive: auto-proceeding)${X}`);
        submit({ selectedOptions: options.length > 0 ? [options[0]!] : [], freeText: "" });
      }, 1000);
      return;
    }

    const timeout = setTimeout(() => {
      console.log(`${D}(Auto-proceeding)${X}`);
      submit({ selectedOptions: options.length > 0 ? [options[0]!] : [], freeText: "" });
    }, 60_000);

    rl.question(`${C}> ${X}`, (answer) => {
      clearTimeout(timeout);
      const idx = parseInt(answer.trim(), 10);
      if (!isNaN(idx) && idx >= 1 && idx <= options.length) {
        submit({ selectedOptions: [options[idx - 1]!], freeText: "" });
      } else {
        submit({ selectedOptions: [], freeText: answer.trim() });
      }
    });
  }

  let answerLength = 0;
  // Buffer thinking/reasoning chunks — flush on newlines for readable output
  const thinkingBuffers = new Map<string, string>();

  const write: SseWriter = (event, data) => {
    const t = elapsed();

    switch (event) {
      case "dr_library_created": {
        const d = data as { libraryId: string };
        console.log(`${D}[${t}]${X} ${G}Library: ${d.libraryId}${X}`);
        break;
      }
      case "dr_decomposed": {
        const d = data as { subQuestions: string[] };
        console.log(`${D}[${t}]${X} ${B}Decomposed (${d.subQuestions.length}):${X}`);
        for (const sq of d.subQuestions) {
          const text = typeof sq === "string" ? sq : (sq as { subQuestion: string }).subQuestion;
          console.log(`  ${C}→${X} ${text}`);
        }
        break;
      }
      case "dr_agent_start": {
        const d = data as { agentId: string; role?: string };
        const role = d.role != null ? ` (${d.role})` : "";
        console.log(`${D}[${t}]${X} ${tag(d.agentId)} ${C}started${role}${X}`);
        break;
      }
      case "dr_agent_tool": {
        const d = data as { agentId: string; tool: string; summary?: string; detail?: string };
        const info = d.summary ?? d.detail ?? "";
        const suffix = info.length > 0 ? `: ${info.slice(0, 120)}` : "";
        console.log(`${D}[${t}]${X} ${tag(d.agentId)} ${Y}${d.tool}${X}${suffix}`);
        break;
      }
      case "dr_agent_thinking": {
        const d = data as { agentId: string; text: string };
        const buf = (thinkingBuffers.get(d.agentId) ?? "") + d.text;
        const lines = buf.split("\n");
        thinkingBuffers.set(d.agentId, lines.pop() ?? "");
        for (const line of lines) {
          if (line.trim().length > 0) {
            console.log(`${D}[${t}]${X} ${tag(d.agentId)} ${D}💭 ${line.slice(0, 200)}${X}`);
          }
        }
        break;
      }
      case "dr_agent_reasoning": {
        const d = data as { agentId: string; text: string };
        const key = `r-${d.agentId}`;
        const buf = (thinkingBuffers.get(key) ?? "") + d.text;
        const lines = buf.split("\n");
        thinkingBuffers.set(key, lines.pop() ?? "");
        for (const line of lines) {
          if (line.trim().length > 0) {
            console.log(`${D}[${t}]${X} ${tag(d.agentId)} ${D}🧠 ${line.slice(0, 200)}${X}`);
          }
        }
        break;
      }
      case "dr_agent_done": {
        const d = data as { agentId: string; stats?: Record<string, unknown> };
        const s = d.stats;
        if (s != null) {
          const steps = s.steps ?? "?";
          const tools = s.toolCalls ?? "?";
          const inTok = typeof s.totalInputTokens === "number" ? `${(s.totalInputTokens / 1000).toFixed(1)}K` : "?";
          const outTok = typeof s.totalOutputTokens === "number" ? `${(s.totalOutputTokens / 1000).toFixed(1)}K` : "?";
          const dur = typeof s.totalDurationMs === "number" ? `${(s.totalDurationMs / 1000).toFixed(1)}s` : "?";
          const cached = typeof s.cachedInputTokens === "number" && s.cachedInputTokens > 0
            ? ` cache=${((s.cachedInputTokens / (s.totalInputTokens as number)) * 100).toFixed(0)}%`
            : "";
          const cost = typeof s.estimatedCost === "number" ? ` ~$${(s.estimatedCost as number).toFixed(4)}` : "";
          console.log(`${D}[${t}]${X} ${tag(d.agentId)} ${G}done${X} ${steps} steps, ${tools} tools, ${inTok} in + ${outTok} out, ${dur}${cached}${cost}`);
        } else {
          console.log(`${D}[${t}]${X} ${tag(d.agentId)} ${G}done${X}`);
        }
        break;
      }
      case "dr_evaluation": {
        const d = data as { sufficient?: boolean; gaps?: unknown[] };
        const status = d.sufficient ? `${G}sufficient${X}` : `${R}insufficient${X}`;
        const gaps = d.gaps != null ? ` (${d.gaps.length} gaps)` : "";
        console.log(`${D}[${t}]${X} ${Y}Evaluation: ${status}${gaps}${X}`);
        break;
      }
      case "dr_ask_user": {
        const d = data as {
          interactionId: string;
          header?: string;
          question: string;
          options?: string[];
        };
        console.log(`\n${B}${Y}══ ${d.header ?? "Question"} ══${X}`);
        console.log(`${Y}  ${d.question}${X}`);
        if (d.options != null) {
          for (let i = 0; i < d.options.length; i++) {
            console.log(`  ${B}[${i + 1}]${X} ${d.options[i]}`);
          }
        }
        console.log(`${D}  (Type a number or free text. Auto-proceed in 60s)${X}\n`);
        promptUser(d.interactionId, d.options ?? []);
        break;
      }
      case "dr_role_handoff": {
        const d = data as { from: string; to: string; round?: number };
        const round = d.round != null ? ` (round ${d.round})` : "";
        console.log(`${D}[${t}]${X} ${B}${d.from} → ${d.to}${round}${X}`);
        break;
      }
      case "dr_writing_outline": {
        const d = data as { sections: Array<{ title: string }> };
        console.log(`${D}[${t}]${X} ${G}Outline: ${d.sections.length} sections${X}`);
        for (const s of d.sections) console.log(`  ${C}→${X} ${s.title}`);
        break;
      }
      case "dr_writing_facts": {
        const d = data as { sections: Array<{ sectionId: string; factCount: number; deduplicatedFrom: number }> };
        const total = d.sections.reduce((a, s) => a + s.factCount, 0);
        const from = d.sections.reduce((a, s) => a + s.deduplicatedFrom, 0);
        console.log(`${D}[${t}]${X} ${G}Facts: ${total} extracted (from ${from} evidence chunks)${X}`);
        break;
      }
      case "dr_writing_section": {
        const d = data as { title: string };
        console.log(`${D}[${t}]${X} ${G}Writing: ${d.title}${X}`);
        break;
      }
      case "dr_evidence_audit": {
        const d = data as { coverageRatio: number; citedPapers: number; totalPapers: number; citedEvidence: number; totalEvidence: number };
        const pct = (d.coverageRatio * 100).toFixed(0);
        console.log(`${D}[${t}]${X} ${G}Audit: ${d.citedPapers}/${d.totalPapers} papers, ${d.citedEvidence}/${d.totalEvidence} chunks (${pct}%)${X}`);
        break;
      }
      case "dr_todo_update": {
        const d = data as { agentId: string; action: string; itemId?: string };
        const icon = d.action === "plan" ? "plan" : d.action === "check" ? "done" : "skip";
        console.log(`${D}[${t}]${X} ${tag(d.agentId)} todo:${icon}${d.itemId ? " " + d.itemId : ""}`);
        break;
      }
      case "dr_progress": {
        const d = data as Record<string, unknown>;
        const phase = String(d.phase ?? "");
        const round = d.round != null ? ` round=${d.round}` : "";
        const agents = d.agents != null ? ` agents=${d.agents}` : "";
        console.log(`${D}[${t}]${X} ${Y}▸ ${phase}${round}${agents}${X}`);
        break;
      }
      case "answer_delta": {
        const d = data as { text: string };
        process.stdout.write(d.text);
        answerLength += d.text.length;
        break;
      }
      case "answer": {
        process.stdout.write("\n");
        break;
      }
      case "error": {
        const d = data as { message?: string };
        console.error(`${D}[${t}]${X} ${R}Error: ${d.message ?? JSON.stringify(d)}${X}`);
        break;
      }
      case "progress": {
        const d = data as { level: string; message: string };
        if (d.level === "stage" || d.level === "request") {
          console.log(`${D}[${t}] [${d.level}] ${d.message}${X}`);
        }
        break;
      }
      default:
        break;
    }
  };

  try {
    await deepResearchExecute(queryId, question, undefined, write, undefined);
  } catch (err) {
    console.error(`\n${R}DR failed:${X} ${(err as Error).message}`);
  }

  rl?.close();

  // Flush remaining thinking buffers
  for (const [key, buf] of thinkingBuffers) {
    if (buf.trim().length > 0) {
      const id = key.startsWith("r-") ? key.slice(2) : key;
      const icon = key.startsWith("r-") ? "🧠" : "💭";
      console.log(`${D}${tag(id)} ${icon} ${buf.slice(0, 200)}${X}`);
    }
  }

  // Summary
  const drLibId = `dr-${queryId}`;
  const paperCount = db.select({ n: count() }).from(works).where(eq(works.libraryId, drLibId)).get()?.n ?? 0;

  console.log(`\n${B}══════════════════════════════════════════════════════${X}`);
  console.log(`  ${B}Deep Research Complete — ${elapsed()}${X}`);
  console.log(`  Papers: ${paperCount} | Answer: ${answerLength} chars`);
  console.log(`${B}══════════════════════════════════════════════════════${X}\n`);

  // Save report
  const row = sqlite.prepare("SELECT answer FROM queries WHERE id = ?").get(queryId) as { answer: string | null } | undefined;
  if (row?.answer != null) {
    const reportPath = `data/dr-cli-report-${Date.now()}.md`;
    writeFileSync(reportPath, row.answer);
    console.log(`  Report saved: ${reportPath}\n`);
  }
}

// ─── query ───

function cmdQueryList(): void {
  const f = flags(4);
  const libraryId = f.get("library") ? resolveLibrary(f) : getCurrentLibraryId();
  const list = listQueries(libraryId);

  console.log(`\n  ${B}Queries in ${libraryId}${X} (${list.length})\n`);

  if (list.length === 0) {
    console.log("  (none)\n");
    return;
  }

  for (const q of list) {
    const mode = q.searchMode.padEnd(14);
    const status = q.status === "completed" ? `${G}${q.status}${X}` : q.status === "error" ? `${R}${q.status}${X}` : `${Y}${q.status}${X}`;
    const dur = q.duration != null ? `${(q.duration / 1000).toFixed(1)}s` : "—";
    const date = q.createdAt != null ? q.createdAt.slice(0, 16) : "";
    console.log(`  ${D}${date}${X} ${mode} ${status.padEnd(20)} ${dur.padStart(6)}  ${q.question}`);
    console.log(`    ${D}${q.id}${X}`);
  }
  console.log();
}

function cmdQueryShow(): void {
  const queryId = arg(4);
  if (queryId == null) die("Usage: cli query show <queryId>");

  const libraryId = getCurrentLibraryId();
  // Try all libraries since we don't know which one the query belongs to
  let result = getQueryWithContexts(queryId, libraryId);
  if (result == null) {
    const libs = listLibraries();
    for (const lib of libs) {
      result = getQueryWithContexts(queryId, lib.id);
      if (result != null) break;
    }
  }

  if (result == null) die(`Query not found: ${queryId}`);

  console.log(`\n  ${B}Query: ${result.question}${X}`);
  console.log(`  Mode: ${result.searchMode} | Status: ${result.status}`);
  if (result.timings != null) {
    console.log(`  Timings: ${Object.entries(result.timings).map(([k, v]) => `${k}=${typeof v === "number" ? (v / 1000).toFixed(1) + "s" : v}`).join(", ")}`);
  }

  if (result.contexts.length > 0) {
    console.log(`\n  ${B}Evidence (${result.contexts.length}):${X}`);
    for (const ctx of result.contexts) {
      const authors = ctx.docAuthors != null && ctx.docAuthors.length > 0
        ? `${ctx.docAuthors[0]}${ctx.docAuthors.length > 1 ? " et al." : ""}`
        : "";
      const year = ctx.docYear != null ? `(${ctx.docYear})` : "";
      const journal = ctx.docJournal != null ? `, ${ctx.docJournal}` : "";
      const doi = ctx.docDoi != null ? ` ${D}doi:${ctx.docDoi}${X}` : "";
      const page = ctx.pageNum != null ? ` ${D}p.${ctx.pageNum}${X}` : "";
      const objType = ctx.objectType != null ? `[${ctx.objectType}]` : "";

      console.log(`    ${C}[${ctx.rank}]${X} ${ctx.id} ${objType} score=${ctx.score}`);
      console.log(`      ${authors} ${year}. ${ctx.docTitle ?? "Untitled"}${journal}${doi}${page}`);
      if (ctx.sourceText != null) {
        console.log(`      ${D}─── Evidence Text ───${X}`);
        console.log(`      ${ctx.sourceText}`);
      }
      console.log();
    }
  }

  if (result.answer != null) {
    console.log(`\n  ${B}Answer:${X}\n`);
    console.log(result.answer);
  }
  console.log();
}

// ─── settings (adapted from manage.ts) ───

function cmdSettingsShow(): void {
  const s = getSettings();
  console.log(`\n${B}═══ Settings ═══${X}\n`);

  console.log(`${B}LLM:${X}`);
  for (const [role, cfg] of Object.entries(s.llm)) {
    console.log(`  ${role}: ${cfg.model} (${cfg.provider}, t=${cfg.temperature}, max=${cfg.maxTokens})`);
  }

  console.log(`\n${B}Embedding:${X} ${s.embedding.model} @ ${s.embedding.baseUrl}`);
  console.log(`  dims=${s.embedding.dimensions}, maxChars=${s.embedding.maxInputChars}`);

  console.log(`\n${B}Reranker:${X} ${s.reranker.model} @ ${s.reranker.baseUrl}`);
  console.log(`  topN=${s.reranker.topN}, maxChars=${s.reranker.maxInputChars}`);

  console.log(`\n${B}OCR:${X} mode=${s.ocr.ocrMode}`);
  for (const p of s.ocr.providers) {
    if (p.provider === "mineru") {
      console.log(`  mineru: ${p.modelVersion} @ ${p.apiUrl}`);
    } else {
      console.log(`  paddleocr: ${p.serviceUrl}`);
    }
  }

  console.log(`\n${B}Retrieval:${X} fts=${s.retrieval.ftsWeight} ann=${s.retrieval.annWeight} rrfK=${s.retrieval.rrfK}`);

  console.log(`\n${B}Online Search:${X}`);
  console.log(`  maxResults=${s.onlineSearch.maxResults}, target=${s.onlineSearch.targetIngested}`);
  console.log(`  Search: ${s.onlineSearch.searchProviders.map((p) => p.provider).join(", ")}`);
  console.log(`  PDF: ${s.onlineSearch.pdfSourceProviders.map((p) => p.provider).join(" → ")}`);
  console.log(`  Download: ${s.onlineSearch.downloadProviders.map((p) => `${p.provider}(${p.timeoutMs}ms)`).join(" → ")}`);
  console.log();
}

function cmdSettingsPreset(): void {
  const name = arg(4);
  if (name == null) {
    console.log("Available presets: balanced, high_quality");
    console.log("Usage: cli settings preset <name>");
    return;
  }
  const preset = getPreset(name);
  const after = applyPreset(preset);
  console.log(`${G}Loaded preset: ${name}${X}`);
  console.log(`  LLM: ${after.llm.answer.model}`);
  console.log(`  Reranker topN: ${after.reranker.topN}`);
}

function cmdSettingsEnv(): void {
  const envKeys = [
    ["CORE_API_KEY", "CORE search"],
    ["S2_API_KEY", "Semantic Scholar"],
    ["UNPAYWALL_EMAIL", "Unpaywall"],
    ["OCR_TOKEN", "PaddleOCR"],
    ["MINEU_TOKEN", "MinerU"],
    ["LLM_API_KEY", "LLM"],
    ["PORT", "Server port"],
  ];

  console.log(`\n${B}═══ Environment Variables ═══${X}\n`);
  for (const [key, desc] of envKeys) {
    const val = process.env[key!];
    const display = val != null && val.length > 0 ? `${G}${val.slice(0, 12)}...${X}` : `${R}NOT SET${X}`;
    console.log(`  ${key}: ${display} (${desc})`);
  }
  console.log();
}

function cmdSettingsReset(): void {
  const dbPath = "data/app.db";
  if (existsSync(dbPath)) {
    unlinkSync(dbPath);
    if (existsSync(dbPath + "-wal")) unlinkSync(dbPath + "-wal");
    if (existsSync(dbPath + "-shm")) unlinkSync(dbPath + "-shm");
    console.log(`${G}Database deleted.${X} Run yarn dev to reinitialize.`);
  } else {
    console.log("No database found.");
  }
}

// ══════════════════════════════════════════════════════════════
// ROUTER
// ══════════════════════════════════════════════════════════════

function printHelp(): void {
  console.log(`
${B}CiteMine CLI${X} — headless operation & debugging

${B}Usage:${X}  npx tsx scripts/cli.ts <command> [subcommand] [args...]

${B}Library:${X}
  library list                          List all libraries
  library create <name> [description]   Create a new library
  library switch <id>                   Switch active library
  library delete <id>                   Delete a library
  library rename <id> <name>            Rename a library
  library stats [id]                    Show library statistics

${B}Zotero:${X}
  zotero status                         Check if Zotero is running
  zotero collections                    List Zotero collections
  zotero import [options]               Import from Zotero
  zotero sync [options]                 Incremental sync from Zotero
    --library <name>                    Target library (created if needed)
    --collection <key>                  Zotero collection key

${B}Papers:${X}
  papers list [--library <id>]          List papers in library
  papers upload <pdf...>                Upload local PDFs
  papers stats [--library <id>]         Paper statistics

${B}Search:${X}
  search "<question>"                   Quick search (hybrid by default)
    --mode local|online|hybrid          Search mode
    --library <id>                      Target library

${B}Deep Research:${X}
  dr "<question>"                       Start deep research
    --library <id>                      Target library

${B}Queries:${X}
  query list [--library <id>]           List recent queries
  query show <id>                       Show query details + answer

${B}Settings:${X}
  settings show                         Show current configuration
  settings preset <name>                Load a preset
  settings env                          Show environment variables
  settings reset                        Delete database (fresh start)
`);
}

async function main(): Promise<void> {
  const command = arg(2);
  const sub = arg(3);

  if (command == null || command === "help" || command === "--help" || command === "-h") {
    printHelp();
    process.exit(0);
  }

  // Initialize (except for help & settings reset)
  if (!(command === "settings" && sub === "reset")) {
    setupLogging();
    await initializeDatabase();
    registerAllProviders();
  }

  try {
    switch (command) {
      case "library":
        switch (sub) {
          case "list": cmdLibraryList(); break;
          case "create": cmdLibraryCreate(); break;
          case "switch": cmdLibrarySwitch(); break;
          case "delete": await cmdLibraryDelete(); break;
          case "rename": cmdLibraryRename(); break;
          case "stats": cmdLibraryStats(); break;
          default: die(`Unknown library command: ${sub}\nTry: list, create, switch, delete, rename, stats`);
        }
        break;

      case "zotero":
        switch (sub) {
          case "status": await cmdZoteroStatus(); break;
          case "collections": await cmdZoteroCollections(); break;
          case "import": await cmdZoteroImport(); break;
          case "sync": await cmdZoteroSync(); break;
          default: die(`Unknown zotero command: ${sub}\nTry: status, collections, import, sync`);
        }
        break;

      case "papers":
        switch (sub) {
          case "list": cmdPapersList(); break;
          case "upload": await cmdPapersUpload(); break;
          case "stats": cmdPapersStats(); break;
          default: die(`Unknown papers command: ${sub}\nTry: list, upload, stats`);
        }
        break;

      case "search":
        await cmdSearch();
        break;

      case "dr":
        await cmdDr();
        break;

      case "query":
        switch (sub) {
          case "list": cmdQueryList(); break;
          case "show": cmdQueryShow(); break;
          default: die(`Unknown query command: ${sub}\nTry: list, show`);
        }
        break;

      case "settings":
        switch (sub) {
          case "show": cmdSettingsShow(); break;
          case "preset": cmdSettingsPreset(); break;
          case "env": cmdSettingsEnv(); break;
          case "reset": cmdSettingsReset(); break;
          default: die(`Unknown settings command: ${sub}\nTry: show, preset, env, reset`);
        }
        break;

      default:
        die(`Unknown command: ${command}\nRun with --help to see available commands.`);
    }
  } finally {
    shutdown();
  }
}

main().catch((err) => {
  console.error(`${R}Fatal:${X}`, err);
  shutdown();
  process.exit(1);
});
