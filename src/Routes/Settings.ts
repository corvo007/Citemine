import { zoteroConfigSchema } from "@/Types/Zotero";
import { z } from "zod";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import {
  getSettings,
  isReindexRequired,
  saveLlmProviders,
  saveLlm,
  saveEmbedding,
  saveReranker,
  saveSearch,
  saveRetrieval,
  saveIngestion,
  saveDeepResearch,
  saveZotero,
  listPresets,
  getPreset,
  applyPreset,
  savePreset,
  deletePreset,
  resetSettings,
} from "@/Services/Settings";
import { invalidateProviders } from "@/Services/ProviderInstances";
import { resetHealth } from "@/Lib/ServiceHealth";
import {
  llmProvidersBodySchema,
  llmBodySchema,
  embeddingBodySchema,
  rerankerBodySchema,
  searchBodySchema,
  retrievalBodySchema,
  ingestionBodySchema,
  deepResearchBodySchema,
  presetActionSchema,
  settingsHealthcheckBodySchema,
  modelDiscoveryBodySchema,
  type LlmProviderConfig,
} from "@/Types/Settings";
import type { HealthResult, ModelDiscoveryResponse, SettingsHealthcheckResponse, SettingsResponse } from "@/Types/Api";
import { ProviderError } from "@/Lib/ApiError";
import { openAIBaseUrl } from "@/Lib/OpenAIEndpoint";
import { getZoteroStatus } from "@/Services/Zotero";

export const settingsRoute = new Hono();

function wantsTarget(targets: string[], target: string): boolean {
  return targets.includes("all") || targets.includes(target);
}

function withTimeout(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms).unref();
  return controller.signal;
}

/** An OpenAI-compatible /models list; entries without a string id are skipped. */
const modelListSchema = z.object({ data: z.array(z.unknown()) });
const modelEntrySchema = z.object({ id: z.string(), name: z.string().optional() });

async function fetchOpenAiModels(provider: LlmProviderConfig): Promise<Array<{ id: string; name: string }>> {
  const base = openAIBaseUrl(provider.apiHost);
  const start = Date.now();
  // An address that does not answer, or answers with something other than a model list, is the
  // service's failure (502 with the reason), not this server's.
  const response = await fetch(`${base}/models`, {
    headers: provider.apiKey.length > 0 ? { Authorization: `Bearer ${provider.apiKey}` } : {},
    signal: withTimeout(10_000),
  }).catch((err: unknown) => {
    const reason = err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err);
    throw new ProviderError(`Cannot reach ${base}: ${reason}`, provider.name, true, { latencyMs: Date.now() - start });
  });
  if (!response.ok) {
    throw new ProviderError(`Model discovery failed (${response.status})`, provider.name, response.status >= 500, {
      latencyMs: Date.now() - start,
    });
  }
  const unsupported = () =>
    new ProviderError("Model discovery returned an unsupported response shape", provider.name, false);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw unsupported();
  }
  const list = modelListSchema.safeParse(body);
  if (!list.success) throw unsupported();
  return list.data.data.flatMap((raw) => {
    const entry = modelEntrySchema.safeParse(raw);
    return entry.success ? [{ id: entry.data.id, name: entry.data.name ?? entry.data.id }] : [];
  });
}

async function checkUrl(service: string, url: string, headers?: Record<string, string>): Promise<HealthResult> {
  const start = Date.now();
  try {
    const response = await fetch(url, { headers, signal: withTimeout(10_000) });
    if (!response.ok)
      return { service, status: "error", latencyMs: Date.now() - start, error: `HTTP ${response.status}` };
    return { service, status: "ok", latencyMs: Date.now() - start };
  } catch (err) {
    return { service, status: "error", latencyMs: Date.now() - start, error: (err as Error).message };
  }
}

// ─── Full view (read-only, one-shot load for frontend) ───

settingsRoute.get(
  "/",
  describeRoute({
    tags: ["Settings"],
    summary: "获取完整设置",
    responses: { 200: { description: "完整 RuntimeSettings 对象" } },
  }),
  (c) => {
    const payload: SettingsResponse = { ...getSettings(), reindexRequired: isReindexRequired() };
    return c.json(payload);
  },
);

// ─── Per-page POST endpoints ───

settingsRoute.post("/zotero", zValidator("json", zoteroConfigSchema), (c) => c.json(saveZotero(c.req.valid("json"))));
settingsRoute.post("/zotero/test", zValidator("json", zoteroConfigSchema), async (c) =>
  c.json(await getZoteroStatus(c.req.valid("json"))),
);

settingsRoute.post(
  "/providers",
  describeRoute({
    tags: ["Settings"],
    summary: "保存 LLM 服务列表（完整覆盖）",
    responses: { 200: { description: "带 ID 的 Provider 列表" } },
  }),
  zValidator("json", llmProvidersBodySchema),
  (c) => c.json(saveLlmProviders(c.req.valid("json"))),
);

settingsRoute.post(
  "/embedding",
  describeRoute({
    tags: ["Settings"],
    summary: "保存嵌入模型配置",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", embeddingBodySchema),
  (c) => {
    const result = saveEmbedding(c.req.valid("json"));
    return c.json({ ...result, reindexRequired: isReindexRequired() });
  },
);

settingsRoute.post(
  "/reranker",
  describeRoute({
    tags: ["Settings"],
    summary: "保存重排模型配置",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", rerankerBodySchema),
  (c) => c.json(saveReranker(c.req.valid("json"))),
);

settingsRoute.post(
  "/search",
  describeRoute({
    tags: ["Settings"],
    summary: "保存在线检索配置（搜索 + PDF 源 + 下载 + 全文 + 联系邮箱 + 期刊分区）",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", searchBodySchema),
  (c) => c.json(saveSearch(c.req.valid("json"))),
);

settingsRoute.post(
  "/retrieval",
  describeRoute({
    tags: ["Settings"],
    summary: "保存本地召回参数（融合权重与候选上限）",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", retrievalBodySchema),
  (c) => c.json(saveRetrieval(c.req.valid("json"))),
);

settingsRoute.post(
  "/ingestion",
  describeRoute({
    tags: ["Settings"],
    summary: "保存入库与提取配置（OCR + 入库正文门槛 + 跳过图片）",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", ingestionBodySchema),
  (c) => c.json(saveIngestion(c.req.valid("json"))),
);

settingsRoute.post(
  "/llm",
  describeRoute({
    tags: ["Settings"],
    summary: "保存 LLM 角色分配",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", llmBodySchema),
  (c) => c.json(saveLlm(c.req.valid("json"))),
);

settingsRoute.post(
  "/deepResearch",
  describeRoute({
    tags: ["Settings"],
    summary: "保存 Deep Research 步数限制",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", deepResearchBodySchema),
  (c) => c.json(saveDeepResearch(c.req.valid("json"))),
);

// ─── Summary (formatted config overview) ───

settingsRoute.get(
  "/summary",
  describeRoute({
    tags: ["Settings"],
    summary: "配置摘要（结构化，供 CLI 格式化展示）",
    responses: { 200: { description: "配置摘要" } },
  }),
  (c) => {
    const s = getSettings();

    // Build role → provider+model mapping
    const roles: Record<string, { provider: string; model: string }> = {
      planner: { provider: s.llm.planner.baseUrl, model: s.llm.planner.model },
      answer: { provider: s.llm.answer.baseUrl, model: s.llm.answer.model },
      // The optional summarizer is listed only when it has a model.
      ...(s.llm.summarizer != null
        ? { summarizer: { provider: s.llm.summarizer.baseUrl, model: s.llm.summarizer.model } }
        : {}),
      "dr:coordinator": {
        provider: s.llm.deepResearch.coordinator.baseUrl,
        model: s.llm.deepResearch.coordinator.model,
      },
      "dr:researcher": { provider: s.llm.deepResearch.researcher.baseUrl, model: s.llm.deepResearch.researcher.model },
      "dr:evaluator": { provider: s.llm.deepResearch.evaluator.baseUrl, model: s.llm.deepResearch.evaluator.model },
      "dr:writer": { provider: s.llm.deepResearch.writer.baseUrl, model: s.llm.deepResearch.writer.model },
    };

    return c.json({
      zotero: {
        baseUrl: s.zotero.baseUrl,
        hasBbtToken: s.zotero.bbtToken.length > 0,
        timeoutMs: s.zotero.timeoutMs,
        pathMappings: s.zotero.pathMappings,
      },
      llmProviders: s.llmProviders.map((p) => ({
        name: p.name,
        type: p.type,
        apiHost: p.apiHost,
        hasApiKey: p.apiKey != null && p.apiKey.length > 0,
        apiKeyPreview: p.apiKey && p.apiKey.length > 0 ? `${p.apiKey.slice(0, 6)}...${p.apiKey.slice(-4)}` : null,
        enabled: p.enabled !== false,
        models: p.models.map((m) => m.model),
        roles: Object.entries(roles)
          .filter(([, cfg]) => cfg.provider === p.apiHost && p.models.some((m) => m.model === cfg.model))
          .map(([role]) => role),
      })),
      embedding: {
        model: s.embedding.model,
        baseUrl: s.embedding.baseUrl,
        dimensions: s.embedding.dimensions,
        hasApiKey: s.embedding.apiKey != null && s.embedding.apiKey.length > 0,
        apiKeyPreview:
          s.embedding.apiKey && s.embedding.apiKey.length > 0
            ? `${s.embedding.apiKey.slice(0, 6)}...${s.embedding.apiKey.slice(-4)}`
            : null,
      },
      reranker: {
        model: s.reranker.model,
        baseUrl: s.reranker.baseUrl,
        hasApiKey: s.reranker.apiKey != null && s.reranker.apiKey.length > 0,
        apiKeyPreview:
          s.reranker.apiKey && s.reranker.apiKey.length > 0
            ? `${s.reranker.apiKey.slice(0, 6)}...${s.reranker.apiKey.slice(-4)}`
            : null,
      },
      search: {
        enabled: s.onlineSearch.searchProviders.filter((p) => p.enabled !== false).map((p) => p.provider),
        disabled: s.onlineSearch.searchProviders.filter((p) => p.enabled === false).map((p) => p.provider),
      },
      ocr: {
        mode: s.ocr.ocrMode,
        providers: s.ocr.providers.map((p) => ({ provider: p.provider, enabled: p.enabled !== false })),
      },
      retrieval: {
        ftsWeight: s.retrieval.ftsWeight,
        annWeight: s.retrieval.annWeight,
        rrfK: s.retrieval.rrfK,
        maxCandidates: s.retrieval.maxCandidates,
      },
      reindexRequired: isReindexRequired(),
    });
  },
);

// ─── Reset ───

settingsRoute.post(
  "/reset",
  describeRoute({
    tags: ["Settings"],
    summary: "重置设置为空模板默认值（保留论文和查询）",
    responses: { 200: { description: "重置后的设置摘要" } },
  }),
  (c) => c.json(resetSettings()),
);

// ─── Reload (dev tool: re-resolve cached provider instances after direct DB edits) ───

settingsRoute.post(
  "/reload",
  describeRoute({
    tags: ["Settings"],
    summary: "重载 provider 实例缓存（dev 工具）",
    description:
      "API 修改 settings 时已自动失效缓存；本 endpoint 用于直接编辑 SQLite 后强制 daemon " +
      "重读 embedding/reranker provider 配置。getSettings() 本来就每次现读 DB，所以只需失效 " +
      "模块级 provider 实例缓存。",
    responses: { 200: { description: "{ reloaded: true }" } },
  }),
  (c) => {
    invalidateProviders();
    resetHealth();
    return c.json({ reloaded: true });
  },
);

// ─── Health check + model discovery (read-only frontend helpers) ───

settingsRoute.post(
  "/healthcheck",
  describeRoute({
    tags: ["Settings"],
    summary: "手动验证已启用服务连通性（只读，不修改状态）",
    responses: { 200: { description: "Health check results" } },
  }),
  zValidator("json", settingsHealthcheckBodySchema),
  async (c) => {
    const { targets } = c.req.valid("json");
    const s = getSettings();
    const tasks: Array<Promise<HealthResult>> = [];

    if (wantsTarget(targets, "llm")) {
      for (const provider of s.llmProviders.filter((p) => p.enabled !== false)) {
        if (provider.type !== "openai") {
          tasks.push(
            Promise.resolve({
              service: `llm:${provider.name}`,
              status: "skipped",
              error: "No probe implemented",
              reason: "no_probe",
            }),
          );
          continue;
        }
        tasks.push(
          checkUrl(
            `llm:${provider.name}`,
            `${openAIBaseUrl(provider.apiHost)}/models`,
            provider.apiKey.length > 0 ? { Authorization: `Bearer ${provider.apiKey}` } : undefined,
          ),
        );
      }
    }

    if (wantsTarget(targets, "embedding")) {
      tasks.push(
        s.embedding.baseUrl.length === 0
          ? Promise.resolve({
              service: "embedding",
              status: "error",
              error: "Missing baseUrl",
              reason: "missing_base_url",
            })
          : checkUrl(
              "embedding",
              `${s.embedding.baseUrl.replace(/\/$/, "")}/models`,
              s.embedding.apiKey.length > 0 ? { Authorization: `Bearer ${s.embedding.apiKey}` } : undefined,
            ),
      );
    }

    if (wantsTarget(targets, "reranker")) {
      tasks.push(
        s.reranker.baseUrl.length === 0
          ? Promise.resolve({
              service: "reranker",
              status: "error",
              error: "Missing baseUrl",
              reason: "missing_base_url",
            })
          : checkUrl(
              "reranker",
              `${s.reranker.baseUrl.replace(/\/$/, "")}/models`,
              s.reranker.apiKey.length > 0 ? { Authorization: `Bearer ${s.reranker.apiKey}` } : undefined,
            ),
      );
    }

    if (wantsTarget(targets, "search")) {
      // Search sources have no probe; report them as enabled, never as verified.
      for (const provider of s.onlineSearch.searchProviders.filter((p) => p.enabled !== false)) {
        tasks.push(
          Promise.resolve({
            service: `search:${provider.provider}`,
            status: "skipped",
            error: "Enabled, not probed",
            reason: "not_probed",
          }),
        );
      }
    }

    if (tasks.length === 0) {
      tasks.push(
        Promise.resolve({
          service: targets.join(","),
          status: "skipped",
          error: "No enabled providers matched",
          reason: "no_match",
        }),
      );
    }

    const results = await Promise.all(tasks);
    const payload: SettingsHealthcheckResponse = {
      results,
      summary: {
        total: results.length,
        ok: results.filter((r) => r.status === "ok").length,
        error: results.filter((r) => r.status === "error").length,
        skipped: results.filter((r) => r.status === "skipped").length,
      },
    };
    return c.json(payload);
  },
);

settingsRoute.post(
  "/models",
  describeRoute({
    tags: ["Settings"],
    summary: "Discover models for a provider without saving it",
    responses: { 200: { description: "Normalized model list" } },
  }),
  zValidator("json", modelDiscoveryBodySchema),
  async (c) => {
    const { provider } = c.req.valid("json");
    if (provider.type !== "openai") {
      throw new ProviderError(
        `Model discovery is not implemented for provider type: ${provider.type}`,
        provider.name,
        false,
      );
    }
    const payload: ModelDiscoveryResponse = { models: await fetchOpenAiModels(provider) };
    return c.json(payload);
  },
);

// ─── Presets ───

settingsRoute.post(
  "/presets",
  describeRoute({
    tags: ["Settings"],
    summary: "预设 CRUD（action-based）",
    description: "action: list | get | apply | save | delete",
    responses: { 200: { description: "根据 action 返回不同结果" } },
  }),
  zValidator("json", presetActionSchema),
  (c) => {
    const body = c.req.valid("json");
    switch (body.action) {
      case "list":
        return c.json(listPresets());
      case "get":
        return c.json(getPreset(body.name));
      case "apply":
        return c.json(applyPreset(body.data, { keepCredentials: body.keepCredentials }));
      case "save":
        savePreset(body.name, body.data);
        return c.json({ saved: body.name });
      case "delete":
        deletePreset(body.name);
        return c.json({ deleted: body.name });
    }
  },
);
