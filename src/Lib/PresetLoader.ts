import { readFileSync, existsSync } from "node:fs";
import type { RuntimeSettings, PresetData, ProvidersFile, DefaultsFile, LlmRoles, LlmProvider } from "@/Types/Settings";
import {
  runtimeSettingsSchema,
  presetDataSchema,
  defaultsFileSchema,
  providersFileSchema,
  resolveAllRoles,
  resolveModel,
  resolveEmbeddingModel,
  resolveRerankerModel,
} from "@/Types/Settings";

/**
 * Three-layer config + LLM provider/model registry:
 *
 *   defaults.json   — global settings (retrieval weights, journal quality, OCR mode)
 *   providers.json  — service connections, LLM connections + models, embedding, reranker, OCR, search
 *   <preset>.json   — quality tier tuning + per-role model assignment
 *
 * Init: defaults + providers + .env + preset → resolve → RuntimeSettings → DB
 * Runtime: DB is single source of truth. Preset switch re-resolves from DB registries.
 */

// ─── Init-time: merge all layers into RuntimeSettings ───

export function loadAndMergePreset(presetName: string): RuntimeSettings {
  const defaults = defaultsFileSchema.parse(loadJson("presets/defaults.json"));
  const providers = providersFileSchema.parse(loadJson("presets/providers.json"));
  const preset = presetDataSchema.parse(loadJson(`presets/${presetName}.json`));

  injectEnvSecrets(providers);
  injectDefaultsEnvSecrets(defaults);
  warnMissingCredentials(providers);

  const llm = resolveAllRoles(preset.llm, providers.llmConnections, providers.llmModels);
  const embedding = resolveEmbeddingModel(
    preset.embedding.modelId,
    providers.llmConnections,
    providers.embeddingModels,
  );
  const reranker = resolveRerankerModel(
    preset.reranker.modelId,
    preset.reranker.topN,
    providers.llmConnections,
    providers.rerankerModels,
  );

  const searchProviders = preset.onlineSearch.searchProviders.map((name) => ({
    provider: name,
    enabled: true,
    ...(providers.search[name] ?? {}),
  }));
  const pdfSourceProviders = preset.onlineSearch.pdfSourceProviders.map((name) => ({
    provider: name,
    enabled: true,
    ...(providers.pdfSources[name] ?? {}),
  }));
  const downloadOverrides = preset.onlineSearch.downloadTimeoutOverrides;
  const downloadProviders = Object.entries(providers.download).map(([name, cfg]) => ({
    provider: name,
    enabled: true,
    timeoutMs: downloadOverrides[name] ?? cfg.timeoutMs,
  }));

  return runtimeSettingsSchema.parse({
    llmConnections: providers.llmConnections,
    llmModels: providers.llmModels,
    embeddingModels: providers.embeddingModels,
    rerankerModels: providers.rerankerModels,
    llm,
    embedding,
    reranker,
    ocr: { providers: providers.ocr.providers, ocrMode: defaults.ocr.ocrMode },
    retrieval: { ...defaults.retrieval, maxCandidates: preset.retrieval.maxCandidates },
    journalQuality: defaults.journalQuality,
    onlineSearch: {
      ...preset.onlineSearch,
      searchProviders,
      pdfSourceProviders,
      downloadProviders,
      fullTextProviders: providers.fullText ?? [],
      ...(defaults.fullText != null ? { fullText: defaults.fullText } : {}),
    },
  });
}

// ─── Runtime: apply preset over current DB settings ───

export function applyPresetToSettings(preset: PresetData, current: RuntimeSettings): RuntimeSettings {
  const llm = resolveAllRoles(preset.llm, current.llmConnections, current.llmModels);
  const embedding = resolveEmbeddingModel(preset.embedding.modelId, current.llmConnections, current.embeddingModels);
  const reranker = resolveRerankerModel(
    preset.reranker.modelId,
    preset.reranker.topN,
    current.llmConnections,
    current.rerankerModels,
  );

  const dbSearch = new Map(current.onlineSearch.searchProviders.map((p) => [p.provider, p] as const));
  const searchProviders = preset.onlineSearch.searchProviders.map(
    (name) =>
      dbSearch.get(name as (typeof current.onlineSearch.searchProviders)[number]["provider"]) ?? {
        provider: name,
        enabled: true,
      },
  );

  const dbPdf = new Map(current.onlineSearch.pdfSourceProviders.map((p) => [p.provider, p] as const));
  const pdfSourceProviders = preset.onlineSearch.pdfSourceProviders.map(
    (name) =>
      dbPdf.get(name as (typeof current.onlineSearch.pdfSourceProviders)[number]["provider"]) ?? {
        provider: name,
        enabled: true,
      },
  );

  const downloadOverrides = preset.onlineSearch.downloadTimeoutOverrides;
  const downloadProviders = current.onlineSearch.downloadProviders.map((p) => ({
    ...p,
    timeoutMs: downloadOverrides[p.provider] ?? p.timeoutMs,
  }));

  return runtimeSettingsSchema.parse({
    ...current,
    llm,
    embedding,
    reranker,
    retrieval: { ...current.retrieval, maxCandidates: preset.retrieval.maxCandidates },
    onlineSearch: {
      ...preset.onlineSearch,
      searchProviders,
      pdfSourceProviders,
      downloadProviders,
      fullTextProviders: current.onlineSearch.fullTextProviders,
      fullText: current.onlineSearch.fullText,
    },
  });
}

// ─── Re-resolve LLM roles after provider config update ───

export function reResolveLlmRoles(
  current: RuntimeSettings,
  newConnections: RuntimeSettings["llmConnections"],
  newModels: RuntimeSettings["llmModels"],
): LlmRoles {
  const reResolveOne = (curRole: LlmProvider): LlmProvider => {
    const entry = Object.entries(newModels).find(([_, m]) => {
      const conn = newConnections[m.connectionId];
      return conn != null && conn.provider === curRole.provider && m.model === curRole.model;
    });
    return entry != null ? resolveModel(entry[0], newConnections, newModels) : curRole;
  };

  return {
    planner: reResolveOne(current.llm.planner),
    classifier: reResolveOne(current.llm.classifier),
    answer: reResolveOne(current.llm.answer),
    deepResearch: {
      coordinator: reResolveOne(current.llm.deepResearch.coordinator),
      researcher: reResolveOne(current.llm.deepResearch.researcher),
      evaluator: reResolveOne(current.llm.deepResearch.evaluator),
      writer: reResolveOne(current.llm.deepResearch.writer),
    },
  };
}

// ─── Env injection (init-time only) ───

function injectDefaultsEnvSecrets(defaults: DefaultsFile): void {
  const es = defaults.journalQuality.easyScholar;
  if (es != null && (es.secretKey == null || es.secretKey.length === 0))
    es.secretKey = process.env["EasyScholar_API_KEY"] ?? "";
  if (es != null && (es.secretKey == null || es.secretKey.length === 0)) {
    es.enabled = false;
    console.warn("[Config] EasyScholar disabled — missing EasyScholar_API_KEY");
  }
}

function injectEnvSecrets(prov: ProvidersFile): void {
  for (const conn of Object.values(prov.llmConnections)) {
    if ((conn.apiKey == null || conn.apiKey.length === 0) && process.env["LLM_API_KEY"] != null)
      conn.apiKey = process.env["LLM_API_KEY"];
  }

  const s2 = prov.search["semantic_scholar"];
  if (s2 != null && (typeof s2["apiKey"] !== "string" || s2["apiKey"].length === 0))
    s2["apiKey"] = process.env["S2_API_KEY"] ?? "";

  const core = prov.search["core"];
  if (core != null && (typeof core["apiKey"] !== "string" || core["apiKey"].length === 0))
    core["apiKey"] = process.env["CORE_API_KEY"] ?? "";

  const uw = prov.pdfSources["unpaywall"];
  if (uw != null && process.env["UNPAYWALL_EMAIL"] != null) uw["email"] = process.env["UNPAYWALL_EMAIL"];

  const wiley = prov.pdfSources["wiley_tdm"];
  if (wiley != null && (typeof wiley["token"] !== "string" || wiley["token"].length === 0))
    wiley["token"] = process.env["WILEY_TDM_TOKEN"] ?? "";

  for (const ft of prov.fullText ?? []) {
    if (ft.provider === "elsevier_api" && (ft.apiKey == null || ft.apiKey.length === 0))
      ft.apiKey = process.env["ELSEVIER_API_KEY"] ?? "";
    if (ft.provider === "springer_api" && (ft.apiKey == null || ft.apiKey.length === 0))
      ft.apiKey = process.env["SPRINGER_API_KEY"] ?? "";
  }

  for (const p of prov.ocr.providers) {
    if (p.provider === "paddleocr" && (p.token == null || p.token.length === 0))
      p.token = process.env["OCR_TOKEN"] ?? "";
    if (p.provider === "mineru" && (p.token == null || p.token.length === 0))
      p.token = process.env["MINEU_TOKEN"] ?? "";
    if (p.provider === "glm_ocr" && (p.apiKey == null || p.apiKey.length === 0))
      p.apiKey = process.env["GLMOCR_API_KEY"] ?? "";
  }
}

/** Disable providers missing required credentials and warn loudly */
function warnMissingCredentials(prov: ProvidersFile): void {
  for (const ft of prov.fullText ?? []) {
    if (ft.provider === "elsevier_api" && (ft.apiKey == null || ft.apiKey.length === 0)) {
      ft.enabled = false;
      console.warn("[Config] Elsevier API disabled — missing ELSEVIER_API_KEY");
    }
    if (ft.provider === "springer_api" && (ft.apiKey == null || ft.apiKey.length === 0)) {
      ft.enabled = false;
      console.warn("[Config] Springer API disabled — missing SPRINGER_API_KEY");
    }
  }

  const uw = prov.pdfSources["unpaywall"];
  if (
    uw != null &&
    (typeof uw["email"] !== "string" || uw["email"].length === 0 || uw["email"] === "user@example.com")
  ) {
    uw["enabled"] = false;
    console.warn("[Config] Unpaywall disabled — missing UNPAYWALL_EMAIL");
  }

  for (const p of prov.ocr.providers) {
    if (p.provider === "paddleocr" || p.provider === "mineru") {
      if (p.token == null || p.token.length === 0) {
        p.enabled = false;
        console.warn(`[Config] OCR provider ${p.provider} disabled — missing token`);
      }
    } else if (p.provider === "glm_ocr") {
      if (p.apiKey == null || p.apiKey.length === 0) {
        p.enabled = false;
        console.warn(`[Config] OCR provider ${p.provider} disabled — missing apiKey`);
      }
    }
  }
}

function loadJson(path: string): unknown {
  if (!existsSync(path)) throw new Error(`File not found: ${path}`);
  return JSON.parse(readFileSync(path, "utf-8"));
}
