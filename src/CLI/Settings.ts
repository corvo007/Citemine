/** `citemine settings`: show, get, set, presets, reset and reload. */

import "dotenv/config";
/**
 * CiteMine CLI — thin HTTP client for the daemon.
 *
 * Usage:  citemine <command> [subcommand] [args...]
 *
 * Commands:
 *   library   list | create | switch | delete | rename | stats
 *   zotero    status | collections | import | export | sync
 *   papers    list | show | upload | remove | stats
 *   search    <question> [--mode local|online|hybrid] [--library <id>] [--list]
 *   dr        <question> [--library <id>] [--verbose]
 *   query     list | show | events
 *   settings  show | get | set | preset | reset | reload
 *   serve     [--daemon] [--port <n>]
 *   stop
 */

import type { Command } from "commander";
import { ensureDaemon, daemonFetch } from "@/Lib/Server/DaemonClient";
import { existsSync, readFileSync } from "node:fs";
import { zoteroConfigSchema } from "@/Types/Zotero";
import { out, R, X, G, B, Y, D, die, deepSet, parseValue } from "@/CLI/Output";

const WRITABLE_SECTIONS = [
  "zotero",
  "providers",
  "embedding",
  "reranker",
  "search",
  "retrieval",
  "ingestion",
  "llm",
  "deepResearch",
  "onlineSearch",
  "contactEmail",
] as const;
const SETTINGS_SECTIONS = WRITABLE_SECTIONS;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * Maps a CLI section name to the API endpoint that accepts its body.
 * `onlineSearch` and `contactEmail` are sub-views that share the `search`
 * endpoint (see Routes/Settings.ts).
 */
const SECTION_TO_API: Record<SettingsSection, string> = {
  zotero: "zotero",
  providers: "providers",
  embedding: "embedding",
  reranker: "reranker",
  search: "search",
  retrieval: "retrieval",
  ingestion: "ingestion",
  llm: "llm",
  deepResearch: "deepResearch",
  onlineSearch: "search",
  contactEmail: "search",
};

function getSettingsSection(s: Record<string, unknown>, section: SettingsSection): unknown {
  switch (section) {
    case "zotero":
      return s.zotero;
    case "providers":
      return s.llmProviders;
    case "embedding":
      return s.embedding;
    case "reranker":
      return s.reranker;
    case "search":
      return {
        searchProviders: (s.onlineSearch as Record<string, unknown>)?.searchProviders,
        pdfSourceProviders: (s.onlineSearch as Record<string, unknown>)?.pdfSourceProviders,
        downloadProviders: (s.onlineSearch as Record<string, unknown>)?.downloadProviders,
        fullTextProviders: (s.onlineSearch as Record<string, unknown>)?.fullTextProviders,
        databaseProviders: (s.onlineSearch as Record<string, unknown>)?.databaseProviders,
        fullText: (s.onlineSearch as Record<string, unknown>)?.fullText,
        referenceProviders: (s.onlineSearch as Record<string, unknown>)?.referenceProviders,
        journalQuality: s.journalQuality,
      };
    case "retrieval": {
      const ret = s.retrieval as Record<string, unknown>;
      const { ftsWeight, annWeight, rrfK, maxCandidates, minRerankScore, answerPassages, judgeConcurrency } = ret;
      return {
        retrieval: { ftsWeight, annWeight, rrfK, maxCandidates, minRerankScore, answerPassages, judgeConcurrency },
      };
    }
    case "ingestion": {
      const ret = s.retrieval as Record<string, unknown>;
      return { ocr: s.ocr, minArticleWords: ret.minArticleWords, skipImages: ret.skipImages };
    }
    case "llm":
      return s.llmRoleAssignments;
    case "deepResearch":
      return s.deepResearch;
    case "onlineSearch":
      return s.onlineSearch;
    case "contactEmail":
      return s.contactEmail ?? "";
    default: {
      const _exhaustive: never = section;
      return _exhaustive;
    }
  }
}

export function registerSettingsCommands(program: Command): void {
  // ─── settings ───

  const settings = program.command("settings").description("Settings management");

  settings
    .command("show")
    .option("--json", "Output raw JSON instead of formatted view")
    .action(async (opts: { json?: boolean }) => {
      await ensureDaemon();
      const s = await daemonFetch<Record<string, unknown>>("/api/settings");

      if (opts.json === true) {
        out(JSON.stringify(s, null, 2));
        return;
      }

      const mask = (key?: string) =>
        key != null && key.length > 0 ? `${key.slice(0, 6)}...${key.slice(-4)}` : `${R}not set${X}`;
      const icon = (ok: boolean) => (ok ? `${G}✓${X}` : `${R}✗${X}`);
      const providers = s.llmProviders as Array<Record<string, unknown>>;
      const emb = s.embedding as Record<string, unknown>;
      const rr = s.reranker as Record<string, unknown>;
      const ocr = s.ocr as Record<string, unknown>;
      const ret = s.retrieval as Record<string, unknown>;
      const os = s.onlineSearch as Record<string, unknown>;
      const jq = s.journalQuality as Record<string, unknown>;
      const llm = s.llm as Record<string, Record<string, unknown>>;
      const dr = (llm.deepResearch ?? {}) as Record<string, Record<string, unknown>>;

      out(`\n${B}═══ Configuration ═══${X}\n`);

      // Contact email
      out(
        `${B}Contact Email:${X} ${(s.contactEmail as string) || `${R}(not set — CrossRef/OpenAlex use default rate limits)${X}`}\n`,
      );

      // LLM Providers
      const zoteroConfig = zoteroConfigSchema.parse(s.zotero);
      out(`${B}Zotero:${X} ${zoteroConfig.baseUrl}  timeout=${zoteroConfig.timeoutMs}ms`);
      out(
        `  Debug Bridge token: ${zoteroConfig.bbtToken.length > 0 ? "configured" : "not set"}  path mappings=${zoteroConfig.pathMappings.length}\n`,
      );

      out(`${B}LLM Providers:${X}`);
      for (const p of providers) {
        const hasKey = (p.apiKey as string)?.length > 0;
        const enabled = p.enabled !== false;
        const status = enabled && hasKey ? `${G}✓${X}` : !hasKey ? `${R}✗${X}` : `${Y}○${X}`;
        const reason = !hasKey
          ? `${R}[no apiKey]${X}`
          : !enabled
            ? `${Y}[disabled]${X}`
            : `[key: ${mask(p.apiKey as string)}]`;
        out(`  ${status} ${(p.name as string).padEnd(20)} ${D}${p.apiHost}${X}  ${reason}`);
        const models = p.models as Array<Record<string, unknown>>;
        for (const m of models) {
          out(`    ${D}${m.model}  maxTokens=${m.maxTokens ?? "not set"}  temp=${m.temperature ?? "not set"}${X}`);
        }
      }

      // LLM Role assignments
      out(`\n${B}LLM Role Assignments:${X}`);
      const roles = [
        ["planner", llm.planner],
        ["answer", llm.answer],
        ["judge", llm.judge],
        ["summarizer", llm.summarizer],
        ["dr:coordinator", dr.coordinator],
        ["dr:researcher", dr.researcher],
        ["dr:evaluator", dr.evaluator],
        ["dr:writer", dr.writer],
      ] as Array<[string, Record<string, unknown> | undefined]>;
      // A role with no model shows as such: nothing falls back to another role's model.
      for (const [role, cfg] of roles) {
        if (cfg == null || cfg.baseUrl === "") out(`  ${role.padEnd(18)} → ${Y}not configured${X}`);
        else out(`  ${role.padEnd(18)} → ${cfg.model}  ${D}@ ${cfg.baseUrl}${X}`);
      }

      // Embedding
      out(`\n${B}Embedding:${X}`);
      out(
        `  ${icon((emb.apiKey as string)?.length > 0)} ${emb.model}  dims=${emb.dimensions}  maxChars=${emb.maxInputChars}  timeout=${emb.timeoutMs}ms`,
      );
      out(
        `    ${D}${emb.baseUrl}  [key: ${mask(emb.apiKey as string)}]  concurrency=${emb.concurrency ?? "default"}${X}`,
      );

      // Reranker
      out(`\n${B}Reranker:${X}`);
      out(
        `  ${icon((rr.apiKey as string)?.length > 0)} ${rr.model}  topN=${rr.topN}  maxChars=${rr.maxInputChars}  timeout=${rr.timeoutMs}ms`,
      );
      out(`    ${D}${rr.baseUrl}  [key: ${mask(rr.apiKey as string)}]${X}`);

      // Retrieval
      out(`\n${B}Retrieval:${X}`);
      out(
        `  ftsWeight=${ret.ftsWeight}  annWeight=${ret.annWeight}  rrfK=${ret.rrfK}  maxCandidates=${ret.maxCandidates}  skipImages=${ret.skipImages}`,
      );

      // Online Search
      out(`\n${B}Online Search:${X}`);
      out(`  maxResults=${os.maxResults}  targetIngested=${os.targetIngested}  topCandidates=${os.topCandidates}`);
      out(
        `  concurrency=${os.initialConcurrency}-${os.maxConcurrency}  stallThreshold=${os.stallThresholdMs}ms  overFetch=${os.overFetchMultiplier}x`,
      );

      // Search providers
      const searchProviders = os.searchProviders as Array<Record<string, unknown>>;
      out(`\n  ${B}Search Providers:${X}`);
      for (const sp of searchProviders) {
        const on = sp.enabled !== false;
        const key = sp.apiKey as string | undefined;
        const keyInfo = key != null ? ` [key: ${mask(key)}]` : "";
        out(`    ${icon(on)} ${(sp.provider as string).padEnd(25)} timeout=${sp.timeoutMs}ms${keyInfo}`);
      }

      // PDF sources
      const pdfSources = os.pdfSourceProviders as Array<Record<string, unknown>>;
      out(`\n  ${B}PDF Sources:${X}`);
      for (const ps of pdfSources) {
        const on = ps.enabled !== false;
        let detail = `timeout=${ps.timeoutMs}ms`;
        if (ps.mirror != null) detail += `  mirror=${ps.mirror}`;
        if (ps.email != null) detail += `  email=${ps.email}`;
        if (ps.token != null) detail += `  [token: ${mask(ps.token as string)}]`;
        out(`    ${icon(on)} ${(ps.provider as string).padEnd(15)} ${detail}`);
      }

      // Download providers
      const dlProviders = os.downloadProviders as Array<Record<string, unknown>>;
      out(`\n  ${B}Download:${X}`);
      for (const dp of dlProviders) {
        out(`    ${icon(dp.enabled !== false)} ${(dp.provider as string).padEnd(15)} timeout=${dp.timeoutMs}ms`);
      }

      // Full-text providers
      const ftProviders = os.fullTextProviders as Array<Record<string, unknown>>;
      const ftGlobal = os.fullText as Record<string, unknown>;
      out(
        `\n  ${B}Full-text:${X} ${ftGlobal.enabled === true ? "enabled" : `${R}disabled${X}`}  fallbackToPdf=${String(ftGlobal.fallbackToPdf)}`,
      );
      for (const ft of ftProviders) {
        const on = ft.enabled !== false;
        let detail = `timeout=${ft.timeoutMs}ms`;
        if (ft.apiKey != null) detail += `  [key: ${mask(ft.apiKey as string)}]`;
        if (ft.insttoken != null) detail += `  [insttoken: ${mask(ft.insttoken as string)}]`;
        out(`    ${icon(on)} ${(ft.provider as string).padEnd(15)} ${detail}`);
      }

      // Reference providers, tried in order
      const refProviders = (os.referenceProviders ?? []) as Array<Record<string, unknown>>;
      out(`\n  ${B}References:${X}`);
      for (const rp of refProviders) out(`    ${icon(rp.enabled !== false)} ${rp.provider as string}`);

      // OCR
      out(`\n${B}OCR:${X} mode=${ocr.ocrMode}`);
      const ocrProviders = ocr.providers as Array<Record<string, unknown>>;
      for (const op of ocrProviders) {
        const on = op.enabled !== false;
        let detail = "";
        if (op.token != null) detail += `[token: ${mask(op.token as string)}]  `;
        if (op.apiKey != null) detail += `[key: ${mask(op.apiKey as string)}]  `;
        if (op.apiUrl != null) detail += `url=${op.apiUrl as string}  `;
        if (op.modelVersion != null) detail += `version=${op.modelVersion as string}  `;
        if (op.confidenceThreshold != null) detail += `confidence=${op.confidenceThreshold as number}  `;
        if (op.timeoutMs != null) detail += `timeout=${op.timeoutMs as number}ms`;
        out(`  ${icon(on)} ${(op.provider as string).padEnd(15)} ${detail.trim()}`);
      }

      // Journal Quality
      out(`\n${B}Journal Quality:${X}`);
      const es = (jq?.easyScholar ?? {}) as Record<string, unknown>;
      out(
        `  easyScholar: ${es.enabled === true ? `${G}enabled${X}` : "disabled"}  [key: ${mask(es.secretKey as string)}]`,
      );
      out(
        `  cacheTtlDays=${jq?.cacheTtlDays}  tiers: T1≥${(jq?.tierThresholds as Record<string, unknown>)?.tier1MinIf} T2≥${(jq?.tierThresholds as Record<string, unknown>)?.tier2MinIf} T3≥${(jq?.tierThresholds as Record<string, unknown>)?.tier3MinIf}`,
      );

      // Reindex
      if (s.reindexRequired === true) {
        out(`\n${Y}⚠ Re-index required — embedding model changed (text cached, no re-OCR needed)${X}`);
      }
      out("");
    });

  settings
    .command("get")
    .argument("<section>")
    .action(async (section: string) => {
      if (!SETTINGS_SECTIONS.includes(section as SettingsSection)) {
        die(`Unknown section: ${section}\nSections: ${SETTINGS_SECTIONS.join(", ")}`);
      }
      await ensureDaemon();
      const s = await daemonFetch<Record<string, unknown>>("/api/settings");
      const data = getSettingsSection(s, section as SettingsSection);
      out(JSON.stringify(data, null, 2));
    });

  settings
    .command("set")
    .argument("<section>")
    .argument("[key]")
    .argument("[value]")
    .option("--file <path>", "JSON file for full section replacement")
    .action(async (section: string, key?: string, value?: string, opts?: { file?: string }) => {
      if (!(WRITABLE_SECTIONS as readonly string[]).includes(section)) {
        die(`Section "${section}" is not writable.\nWritable sections: ${WRITABLE_SECTIONS.join(", ")}`);
      }
      const sec = section as SettingsSection;
      await ensureDaemon();

      const apiPath = `/api/settings/${SECTION_TO_API[sec]}`;
      let newBody: unknown;
      let displayValue: unknown;

      if (opts?.file != null) {
        if (!existsSync(opts.file)) die(`File not found: ${opts.file}`);
        newBody = JSON.parse(readFileSync(opts.file, "utf-8"));
        displayValue = newBody;
      } else if (sec === "contactEmail") {
        // Scalar section: first positional arg is the value (no key concept)
        const email = key;
        if (email == null) die(`Usage: citemine settings set contactEmail <email>`);
        const s = await daemonFetch<Record<string, unknown>>("/api/settings");
        newBody = { ...(getSettingsSection(s, "search") as Record<string, unknown>), contactEmail: email };
        displayValue = email;
      } else if (sec === "onlineSearch") {
        // Sub-view of /api/settings/search: must POST full search body shape.
        // Read full onlineSearch, deepSet, send entire body so Zod validates the
        // required provider arrays in addition to the scalar field being changed.
        if (key == null || value == null) die(`Usage: citemine settings set onlineSearch <key> <value>`);
        const s = await daemonFetch<Record<string, unknown>>("/api/settings");
        const merged = JSON.parse(JSON.stringify(s.onlineSearch ?? {})) as Record<string, unknown>;
        deepSet(merged, key, parseValue(value));
        newBody = merged;
        displayValue = merged;
      } else {
        if (key == null || value == null) die(`Usage: citemine settings set <section> <key> <value>`);
        const s = await daemonFetch<Record<string, unknown>>("/api/settings");
        const current = getSettingsSection(s, sec) as Record<string, unknown>;
        const merged = JSON.parse(JSON.stringify(current));
        deepSet(merged, key, parseValue(value));
        newBody = merged;
        displayValue = merged;
      }

      await daemonFetch(apiPath, { body: newBody });
      out(`${G}Updated:${X} ${section}`);
      // Show new value (re-fetch for contactEmail to confirm persisted; otherwise echo body)
      if (sec === "contactEmail") {
        const updated = await daemonFetch<Record<string, unknown>>("/api/settings");
        out(`contactEmail = ${updated.contactEmail as string}`);
      } else {
        out(typeof displayValue === "string" ? displayValue : JSON.stringify(displayValue, null, 2));
      }
    });

  const preset = settings.command("preset").description("Preset management");

  preset.command("list").action(async () => {
    await ensureDaemon();
    const names = await daemonFetch<string[]>("/api/settings/presets", { body: { action: "list" } });
    out(`\n  ${B}Presets${X} (${names.length})\n`);
    for (const n of names) out(`  - ${n}`);
    out("");
  });

  preset
    .command("get")
    .argument("<name>")
    .action(async (name: string) => {
      await ensureDaemon();
      const data = await daemonFetch("/api/settings/presets", { body: { action: "get", name } });
      out(JSON.stringify(data, null, 2));
    });

  preset
    .command("apply")
    .argument("[name]", "Preset name (omit when using --file)")
    .option("--file <path>", "Read preset from a local JSON file instead of ${DATA_DIR}/presets/<name>.json")
    .action(async (name: string | undefined, opts: { file?: string }) => {
      await ensureDaemon();
      let data: unknown;
      let label: string;
      if (opts.file != null) {
        if (!existsSync(opts.file)) die(`File not found: ${opts.file}`);
        data = JSON.parse(readFileSync(opts.file, "utf-8"));
        label = opts.file;
      } else {
        if (name == null) die("Usage: citemine settings preset apply <name> | --file <path>");
        data = await daemonFetch("/api/settings/presets", { body: { action: "get", name } });
        label = name;
      }
      await daemonFetch("/api/settings/presets", { body: { action: "apply", name: name ?? "(file)", data } });
      out(`${G}Applied preset: ${label}${X}`);
    });

  preset
    .command("save")
    .argument("<name>")
    .action(async (name: string) => {
      await ensureDaemon();
      // Snapshot the full RuntimeSettings (incl. credentials) into ${DATA_DIR}/presets/<name>.json
      const s = await daemonFetch<Record<string, unknown>>("/api/settings");
      // /api/settings adds a top-level reindexRequired — strip before saving
      const { reindexRequired: _, ...payload } = s;
      await daemonFetch("/api/settings/presets", { body: { action: "save", name, data: payload } });
      out(`${G}Saved preset: ${name}${X}`);
    });

  preset
    .command("delete")
    .argument("<name>")
    .action(async (name: string) => {
      await ensureDaemon();
      await daemonFetch("/api/settings/presets", { body: { action: "delete", name } });
      out(`${G}Deleted preset: ${name}${X}`);
    });

  settings.command("reset").action(async () => {
    await ensureDaemon();
    await daemonFetch("/api/settings/reset", { method: "POST" });
    out(`${G}Settings reset to defaults.${X} Papers and queries are preserved.`);
    out(`  Configure providers via 'citemine settings preset apply <name>' or 'citemine settings set <section>'.`);
  });

  settings
    .command("reload")
    .description("Force reload provider caches after direct DB edits (dev tool)")
    .action(async () => {
      await ensureDaemon();
      await daemonFetch("/api/settings/reload", { method: "POST" });
      out(`${G}Provider caches invalidated.${X} Next request will re-read embedding/reranker config from DB.`);
    });
}
