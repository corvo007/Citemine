import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import {
  getSettings,
  saveLlmProviders,
  saveEmbedding,
  saveReranker,
  saveSearch,
  saveRetrieval,
  saveOcr,
  listPresets,
  getPreset,
  applyPreset,
  savePreset,
  deletePreset,
} from "@/Services/Settings";
import {
  llmProvidersBodySchema,
  embeddingBodySchema,
  rerankerBodySchema,
  searchBodySchema,
  retrievalBodySchema,
  ocrBodySchema,
  presetActionSchema,
} from "@/Types/Settings";

export const settingsRoute = new Hono();

// ─── Full view (read-only, one-shot load for frontend) ───

settingsRoute.get(
  "/",
  describeRoute({
    tags: ["Settings"],
    summary: "获取完整设置",
    responses: { 200: { description: "完整 RuntimeSettings 对象" } },
  }),
  (c) => c.json(getSettings()),
);

// ─── Per-page POST endpoints ───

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
  (c) => c.json(saveEmbedding(c.req.valid("json"))),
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
    summary: "保存搜索引擎配置（搜索+PDF源+下载+全文）",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", searchBodySchema),
  (c) => c.json(saveSearch(c.req.valid("json"))),
);

settingsRoute.post(
  "/retrieval",
  describeRoute({
    tags: ["Settings"],
    summary: "保存检索参数 + 期刊质量配置",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", retrievalBodySchema),
  (c) => c.json(saveRetrieval(c.req.valid("json"))),
);

settingsRoute.post(
  "/ocr",
  describeRoute({
    tags: ["Settings"],
    summary: "保存 OCR 配置",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", ocrBodySchema),
  (c) => c.json(saveOcr(c.req.valid("json"))),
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
        return c.json(applyPreset(body.data));
      case "save":
        savePreset(body.name, body.data);
        return c.json({ saved: body.name });
      case "delete":
        deletePreset(body.name);
        return c.json({ deleted: body.name });
    }
  },
);
