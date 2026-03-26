import { readFileSync, existsSync } from "node:fs";
import type { RuntimeSettings, PresetData, ProvidersFile, DefaultsFile, LlmRoles, LlmProvider } from "@/Types/Settings";
import {
  runtimeSettingsSchema,
  presetDataSchema,
  defaultsFileSchema,
  providersFileSchema,
  resolveAllRoles,
  type LlmProviderConfig,
} from "@/Types/Settings";

/**
 * Three-layer config:
 *
 *   defaults.json   — global settings (retrieval weights, journal quality, OCR mode)
 *   providers.json  — LLM providers (connection + models), embedding, reranker, OCR, search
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

  const llm = resolveAllRoles(preset.llm, providers.llmProviders);

  return runtimeSettingsSchema.parse({
    llmProviders: providers.llmProviders,
    llm,
    embedding: providers.embedding,
    reranker: providers.reranker,
    ocr: { providers: providers.ocr.providers, ocrMode: defaults.ocr.ocrMode },
    retrieval: { ...defaults.retrieval, maxCandidates: preset.retrieval.maxCandidates },
    journalQuality: defaults.journalQuality,
    onlineSearch: {
      ...preset.onlineSearch,
      searchProviders: providers.search,
      pdfSourceProviders: providers.pdfSources,
      downloadProviders: providers.download,
      fullTextProviders: providers.fullText ?? [],
      ...(defaults.fullText != null ? { fullText: defaults.fullText } : {}),
    },
  });
}

// ─── Runtime: apply preset over current DB settings ───

export function applyPresetToSettings(preset: PresetData, current: RuntimeSettings): RuntimeSettings {
  const llm = resolveAllRoles(preset.llm, current.llmProviders);

  return runtimeSettingsSchema.parse({
    ...current,
    llm,
    retrieval: { ...current.retrieval, maxCandidates: preset.retrieval.maxCandidates },
    onlineSearch: {
      ...current.onlineSearch,
      ...preset.onlineSearch,
      // Keep provider arrays from current (preset doesn't override provider lists)
      searchProviders: current.onlineSearch.searchProviders,
      pdfSourceProviders: current.onlineSearch.pdfSourceProviders,
      downloadProviders: current.onlineSearch.downloadProviders,
      fullTextProviders: current.onlineSearch.fullTextProviders,
      fullText: current.onlineSearch.fullText,
    },
  });
}

// ─── Re-resolve LLM roles after provider config update ───

export function reResolveLlmRoles(current: RuntimeSettings, newProviders: LlmProviderConfig[]): LlmRoles {
  // Try to find each current role's model in the new provider list by matching provider+model name
  const reResolveOne = (curRole: LlmProvider): LlmProvider => {
    for (const prov of newProviders) {
      if (prov.type !== curRole.provider) continue;
      const model = prov.models.find((m) => m.model === curRole.model);
      if (model != null) {
        return {
          provider: prov.type,
          baseUrl: prov.apiHost,
          apiKey: prov.apiKey,
          model: model.model,
          baseModel: model.baseModel,
          maxTokens: model.maxTokens,
          temperature: model.temperature,
        };
      }
    }
    console.warn(
      `[Settings] Model ${curRole.model} (${curRole.provider}) not found in updated providers — keeping stale config`,
    );
    return curRole;
  };

  return {
    planner: reResolveOne(current.llm.planner),
    answer: reResolveOne(current.llm.answer),
    summarizer: reResolveOne(current.llm.summarizer),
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
  // LLM provider API keys
  for (const p of prov.llmProviders) {
    if ((p.apiKey == null || p.apiKey.length === 0) && process.env["LLM_API_KEY"] != null)
      p.apiKey = process.env["LLM_API_KEY"];
  }

  // Search provider API keys
  for (const s of prov.search) {
    if (s.provider === "semantic_scholar" && "apiKey" in s && (s.apiKey == null || s.apiKey.length === 0))
      s.apiKey = process.env["S2_API_KEY"] ?? "";
    if (s.provider === "core" && "apiKey" in s && (s.apiKey == null || s.apiKey.length === 0))
      s.apiKey = process.env["CORE_API_KEY"] ?? "";
  }

  // PDF source provider credentials
  for (const p of prov.pdfSources) {
    if (p.provider === "unpaywall" && process.env["UNPAYWALL_EMAIL"] != null) p.email = process.env["UNPAYWALL_EMAIL"];
    if (p.provider === "wiley_tdm" && (p.token == null || p.token.length === 0))
      p.token = process.env["WILEY_TDM_TOKEN"] ?? "";
  }

  // Full-text provider API keys
  for (const ft of prov.fullText ?? []) {
    if (ft.provider === "elsevier_api" && (ft.apiKey == null || ft.apiKey.length === 0))
      ft.apiKey = process.env["ELSEVIER_API_KEY"] ?? "";
    if (ft.provider === "springer_api" && (ft.apiKey == null || ft.apiKey.length === 0))
      ft.apiKey = process.env["SPRINGER_API_KEY"] ?? "";
  }

  // OCR provider credentials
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

  for (const p of prov.pdfSources) {
    if (p.provider === "unpaywall" && (p.email.length === 0 || p.email === "user@example.com")) {
      p.enabled = false;
      console.warn("[Config] Unpaywall disabled — missing UNPAYWALL_EMAIL");
    }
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
