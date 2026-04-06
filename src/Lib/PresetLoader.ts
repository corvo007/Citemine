import { readFileSync, existsSync } from "node:fs";
import { log } from "@/Lib/Logger";
import type { RuntimeSettings, PresetData, ProvidersFile, LlmRoles, LlmProvider } from "@/Types/Settings";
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

  validateProviderCredentials(providers);

  const llm = resolveAllRoles(preset.llm, providers.llmProviders);

  if (defaults.contactEmail.length === 0) {
    log.warn(
      { module: "Config" },
      "contactEmail is empty — CrossRef/OpenAlex will use default rate limits. Set via CLI: settings set contactEmail you@example.com",
    );
  }

  return runtimeSettingsSchema.parse({
    contactEmail: defaults.contactEmail,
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
    log.warn(
      { module: "Config" },
      `Model ${curRole.model} (${curRole.provider}) not found in updated providers — keeping stale config`,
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

// ─── Credential validation (init-time) ───

import { requiredCredentials } from "@/Types/Settings";

/**
 * Validate all provider credentials using the central requiredCredentials map.
 * Auto-disables providers missing required fields and warns.
 * Replaces per-provider hand-written checks — add a new provider to requiredCredentials,
 * and validation is automatic.
 */
function validateProviderCredentials(prov: ProvidersFile): void {
  const allProviders: Array<{ provider: string; enabled?: boolean; [key: string]: unknown }> = [
    ...prov.llmProviders.map((p) => ({ ...p, provider: p.type })),
    ...prov.ocr.providers,
    ...prov.search,
    ...prov.pdfSources,
    ...(prov.fullText ?? []),
    ...prov.download,
  ];

  for (const p of allProviders) {
    const fields = requiredCredentials[p.provider];
    if (fields == null || fields.length === 0) continue;

    const missing = fields.filter((f) => {
      const val = p[f];
      return val == null || (typeof val === "string" && val.length === 0);
    });

    if (missing.length > 0 && p.enabled !== false) {
      p.enabled = false;
      log.warn({ module: "Config" }, `${p.provider} disabled — missing: ${missing.join(", ")}`);
    }
  }
}

function loadJson(path: string): unknown {
  if (!existsSync(path)) throw new Error(`File not found: ${path}`);
  return JSON.parse(readFileSync(path, "utf-8"));
}
