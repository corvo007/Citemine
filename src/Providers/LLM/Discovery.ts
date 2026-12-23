import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { ProviderError } from "@/Lib/Errors/ApiError";
import { openAIBaseUrl } from "@/Lib/Models/OpenAIEndpoint";
import type { LlmConnection } from "@/Types/Settings";
import { modelListEntrySchema, modelListPageSchema, type DiscoveredModel } from "@/Types/LlmDiagnostics";
import { wrapLlmError } from "./Errors";

function readPage(page: unknown) {
  const parsed = modelListPageSchema.safeParse(page);
  if (!parsed.success) throw new ProviderError("Model discovery returned an unsupported response shape", "llm", false);
  const models = parsed.data.data.flatMap((item) => {
    const model = modelListEntrySchema.safeParse(item);
    if (!model.success) return [];
    const name = [model.data.display_name, model.data.name].find((value) => value != null && value.trim().length > 0);
    return [{ id: model.data.id, name: name?.trim() ?? model.data.id }];
  });
  if (parsed.data.data.length > 0 && models.length === 0) {
    throw new ProviderError("Model discovery returned no valid model IDs", "llm", false);
  }
  return { models, more: parsed.data.has_more === true, cursor: parsed.data.last_id ?? null };
}

const discover = {
  openai: async (provider: LlmConnection, signal: AbortSignal): Promise<DiscoveredModel[]> => {
    const client = new OpenAI({
      baseURL: openAIBaseUrl(provider.apiHost),
      apiKey: provider.apiKey || "no-key",
      ...(provider.apiKey.length === 0 ? { defaultHeaders: { Authorization: null } } : {}),
      maxRetries: 0,
    });
    // Read the raw body: the SDK Page constructor turns missing data into [], hiding malformed responses.
    const response = await client.models.list({ signal }).asResponse();
    return readPage(await response.json()).models;
  },
  anthropic: async (provider: LlmConnection, signal: AbortSignal): Promise<DiscoveredModel[]> => {
    const client = new Anthropic({
      baseURL: provider.apiHost,
      apiKey: provider.apiKey.length === 0 ? null : provider.apiKey,
      ...(provider.apiKey.length === 0 ? { defaultHeaders: { "X-Api-Key": null } } : {}),
      maxRetries: 0,
    });
    const models: DiscoveredModel[] = [];
    const seen = new Set<string>();
    let after: string | undefined;
    for (;;) {
      const response = await client.models.list(after != null ? { after_id: after } : {}, { signal }).asResponse();
      const page = readPage(await response.json());
      models.push(...page.models);
      if (!page.more) break;
      if (page.cursor == null || seen.has(page.cursor))
        throw new ProviderError("Model discovery returned an invalid pagination cursor", provider.name, false);
      seen.add(page.cursor);
      after = page.cursor;
    }
    return models;
  },
  gemini: async (provider: LlmConnection, signal: AbortSignal): Promise<DiscoveredModel[]> => {
    const ai = new GoogleGenAI({ apiKey: provider.apiKey, httpOptions: { baseUrl: provider.apiHost } });
    const pages = await ai.models.list({ config: { abortSignal: signal } });
    const models: DiscoveredModel[] = [];
    for await (const model of pages) {
      signal.throwIfAborted();
      if (model.name == null || model.name.trim().length === 0) continue;
      if (model.supportedActions != null && !model.supportedActions.includes("generateContent")) continue;
      const id = model.name.replace(/^models\//, "");
      const name = model.displayName?.trim();
      models.push({ id, name: name != null && name.length > 0 ? name : id });
    }
    return models;
  },
};

/** Discover at the configured service, following its native authentication, pagination and model IDs. */
export async function discoverLlmModels(provider: LlmConnection, signal?: AbortSignal): Promise<DiscoveredModel[]> {
  const deadline = AbortSignal.timeout(15_000);
  const combined = signal != null ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const models = await discover[provider.type](provider, combined);
    const unique = new Map<string, DiscoveredModel>();
    for (const model of models) if (!unique.has(model.id)) unique.set(model.id, model);
    return [...unique.values()];
  } catch (err) {
    throw wrapLlmError(combined.aborted ? combined.reason : err, {
      provider: provider.type,
      providerName: provider.name || provider.type,
      baseUrl: provider.apiHost,
      apiKey: provider.apiKey,
      model: "models",
    });
  }
}
