import { Hono } from "hono";
import { describeRoute, validator as zValidator } from "hono-openapi";
import {
  getSettings,
  getProviders,
  saveProviders,
  getGlobals,
  saveGlobals,
  listPresets,
  getPreset,
  applyPreset,
  savePreset,
  deletePreset,
  NotFoundError,
  ConcurrentModificationError,
} from "@/Services/Settings";
import { providerBodySchema, globalsBodySchema, presetActionSchema } from "@/Types/Settings";

export const settingsRoute = new Hono();

// ─── Full view ───

settingsRoute.get(
  "/",
  describeRoute({
    tags: ["Settings"],
    summary: "获取完整设置",
    responses: { 200: { description: "完整 RuntimeSettings 对象" } },
  }),
  (c) => c.json(getSettings()),
);

// ─── Providers ───

settingsRoute.get(
  "/providers",
  describeRoute({
    tags: ["Settings"],
    summary: "获取 Provider 配置",
    responses: {
      200: { description: "LLM 连接、模型、embedding、reranker、OCR、搜索、PDF 源配置" },
    },
  }),
  (c) => c.json(getProviders()),
);

settingsRoute.post(
  "/providers",
  describeRoute({
    tags: ["Settings"],
    summary: "保存 Provider 配置（完整覆盖）",
    responses: {
      200: { description: "保存成功，返回配置" },
    },
  }),
  zValidator("json", providerBodySchema),
  (c) => c.json(saveProviders(c.req.valid("json"))),
);

// ─── Globals ───

settingsRoute.get(
  "/globals",
  describeRoute({
    tags: ["Settings"],
    summary: "获取通用设置",
    responses: { 200: { description: "retrieval + journalQuality + ocr 配置" } },
  }),
  (c) => c.json(getGlobals()),
);

settingsRoute.post(
  "/globals",
  describeRoute({
    tags: ["Settings"],
    summary: "保存通用设置（完整覆盖）",
    responses: { 200: { description: "保存成功" } },
  }),
  zValidator("json", globalsBodySchema),
  (c) => c.json(saveGlobals(c.req.valid("json"))),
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

// ─── Error handling ───

settingsRoute.onError((err, c) => {
  if (err instanceof NotFoundError) return c.json({ error: err.message }, 404);
  if (err instanceof ConcurrentModificationError) {
    return c.json({ error: "Settings were modified concurrently — please retry", retryable: true }, 409);
  }
  throw err;
});
