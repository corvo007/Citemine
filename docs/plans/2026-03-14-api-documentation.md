# API 文档自动生成方案

> 日期：2026-03-14
> 状态：**已实施**（方案 B 变体 — `hono-openapi`）

## 1. 背景

项目使用 Hono + Zod 全链路验证，所有 request schema 已定义在 `Types/` 目录中。需要自动生成 OpenAPI 3.1 规范并提供 Swagger UI，供前端开发参考。

## 2. 方案选择

### 方案 A：`zod-to-openapi`（推荐，最小侵入）

独立注册 schema，生成 OpenAPI spec，**不改动现有路由代码**。

- 包：`@asteasolutions/zod-to-openapi`
- 改动范围：新增 1 个注册文件 + `App.ts` 挂 2 个路由
- 现有路由：零改动

### 方案 B：`@hono/zod-openapi`（未来可选）

将路由改写为声明式 `createRoute()` + `OpenAPIHono`，路由定义和 spec 同源。

- 改动范围：4 个路由文件全部重写
- 优势：response schema 也能类型检查，spec 和路由不会漂移
- 适合时机：前端正式开发、需要 response 类型严格约束时

### 决策

实际选用**方案 B 变体**：`hono-openapi`（非 `@hono/zod-openapi`），理由：
1. `@hono/zod-openapi` [不支持 Zod v4](https://github.com/honojs/middleware/issues/1177)，项目用 `zod@^4.3.6`
2. `hono-openapi` 通过 Standard Schema 协议原生支持 Zod v4
3. 效果等价于方案 B — `describeRoute()` 中间件让 spec 与路由同源，validator schema 自动反映到 spec
4. 更轻量：不需要换 `OpenAPIHono` 类，标准 `new Hono()` 不变

实际改动：
- 4 个路由文件加 `describeRoute()` 中间件 + `validator()` 替换 `zValidator()`
- 路由内联 schema 迁移到 `Types/`（`providerBodySchema`、`globalsBodySchema`、`presetActionSchema`、`queryBodySchema`）
- `app.ts` 新增 `/api/doc`（JSON spec）+ `/api/ui`（Swagger UI）
- 移除 `@hono/zod-validator`，新增 `hono-openapi` + `@hono/standard-validator` + `@hono/swagger-ui`

## 3. 实现设计

### 3.1 新增文件

```
src/
  Lib/
    OpenApiSpec.ts    # Schema 注册 + spec 生成
```

### 3.2 `OpenApiSpec.ts` 核心结构

```typescript
import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

// 扩展 Zod 支持 .openapi() 元数据
extendZodWithOpenApi(z);

const registry = new OpenAPIRegistry();

// ══════════════════════════════════════
// Settings
// ══════════════════════════════════════

registry.registerPath({
  method: "get",
  path: "/api/settings",
  summary: "获取完整设置（敏感字段已脱敏）",
  responses: {
    200: { description: "完整 RuntimeSettings 对象" },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/settings/providers",
  summary: "获取 Provider 配置",
  responses: {
    200: { description: "LLM 连接、模型、embedding、reranker、OCR、搜索、PDF 源配置" },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/settings/providers",
  summary: "保存 Provider 配置（完整覆盖）",
  request: {
    body: {
      content: { "application/json": { schema: providerBodySchema } },
    },
  },
  responses: {
    200: { description: "保存成功，返回脱敏后的配置" },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/settings/globals",
  summary: "获取通用设置",
  responses: {
    200: { description: "retrieval + journalQuality + ocr 配置" },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/settings/globals",
  summary: "保存通用设置（完整覆盖）",
  request: {
    body: {
      content: { "application/json": { schema: globalsBodySchema } },
    },
  },
  responses: {
    200: { description: "保存成功" },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/settings/presets",
  summary: "预设 CRUD（action-based）",
  description: "action: list | get | apply | save | delete",
  request: {
    body: {
      content: { "application/json": { schema: presetActionSchema } },
    },
  },
  responses: {
    200: { description: "根据 action 返回不同结果" },
  },
});

// ══════════════════════════════════════
// Papers
// ══════════════════════════════════════

registry.registerPath({
  method: "get",
  path: "/api/papers",
  summary: "列出所有已入库论文",
  responses: {
    200: { description: "works 表全量记录" },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/papers/upload",
  summary: "上传 PDF 并触发 ingestion",
  request: {
    body: {
      content: { "multipart/form-data": { schema: z.object({ file: z.any() }) } },
      description: "一个或多个 PDF 文件（field name: file）",
    },
  },
  responses: {
    201: { description: "ingestion 结果：total / ingested / duplicates / failed" },
    400: { description: "未上传 PDF 文件" },
  },
});

// ══════════════════════════════════════
// Queries
// ══════════════════════════════════════

registry.registerPath({
  method: "post",
  path: "/api/queries",
  summary: "创建查询并返回 SSE 流",
  description: [
    "返回 `text/event-stream` 响应，事件类型：",
    "- `status`：进度更新（step + detail + elapsedMs）",
    "- `evidence`：检索到的证据条目",
    "- `answer_delta`：流式回答增量",
    "- `answer`：完整回答",
    "- `error`：错误信息",
    "- `done`：流结束",
  ].join("\n"),
  request: {
    body: {
      content: { "application/json": { schema: queryBodySchema } },
    },
  },
  responses: {
    200: {
      description: "SSE event stream",
      content: { "text/event-stream": { schema: z.string() } },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/queries/{id}",
  summary: "获取已完成的查询结果",
  request: {
    params: z.object({ id: z.string() }),
  },
  responses: {
    200: { description: "查询记录 + contexts" },
    404: { description: "查询不存在" },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/queries",
  summary: "列出最近 50 条查询",
  responses: {
    200: { description: "按 createdAt 降序排列的查询列表" },
  },
});

// ══════════════════════════════════════
// Media
// ══════════════════════════════════════

registry.registerPath({
  method: "get",
  path: "/api/media/{id}",
  summary: "获取媒体文件或元数据",
  request: {
    params: z.object({ id: z.string() }),
  },
  responses: {
    200: { description: "媒体文件二进制（image/png、text/html 等）或 JSON 元数据" },
    400: { description: "无效的 media id" },
    404: { description: "媒体不存在" },
  },
});

// ══════════════════════════════════════
// Health
// ══════════════════════════════════════

registry.registerPath({
  method: "get",
  path: "/health",
  summary: "健康检查",
  responses: {
    200: { description: '{ status: "ok" }' },
  },
});

// ══════════════════════════════════════
// 生成 spec
// ══════════════════════════════════════

const generator = new OpenApiGeneratorV31(registry.definitions);

export const openApiSpec = generator.generateDocument({
  openapi: "3.1.0",
  info: {
    title: "Paper-QA API",
    version: "0.1.0",
    description: "学术多模态证据搜索引擎 API",
  },
  servers: [{ url: "http://localhost:3000", description: "本地开发" }],
});
```

### 3.3 挂载到 `App.ts`

在 `App.ts` 末尾新增两个路由：

```typescript
import { openApiSpec } from "@/Lib/OpenApiSpec";
import { swaggerUI } from "@hono/swagger-ui";

// OpenAPI JSON spec
app.get("/api/doc", (c) => c.json(openApiSpec));

// Swagger UI（仅 dev 模式，生产可按需关闭）
app.get("/api/ui", swaggerUI({ url: "/api/doc" }));
```

### 3.4 依赖安装

```bash
yarn add @asteasolutions/zod-to-openapi @hono/swagger-ui
```

## 4. 当前 API 全览

供文档注册参考，基于现有 4 个路由文件：

### Settings (`/api/settings`)

| 方法 | 路径 | 请求体 Schema | 说明 |
|------|------|---------------|------|
| GET | `/api/settings` | — | 完整设置（脱敏） |
| GET | `/api/settings/providers` | — | Provider 配置 |
| POST | `/api/settings/providers` | `providerBodySchema` | 覆盖保存 Provider |
| GET | `/api/settings/globals` | — | 通用设置 |
| POST | `/api/settings/globals` | `globalsBodySchema` | 覆盖保存通用设置 |
| POST | `/api/settings/presets` | `presetActionSchema` | 预设 CRUD（discriminatedUnion） |

### Papers (`/api/papers`)

| 方法 | 路径 | 请求体 | 说明 |
|------|------|--------|------|
| GET | `/api/papers` | — | 列出全部论文 |
| POST | `/api/papers/upload` | `multipart/form-data` (field: file) | 上传 PDF → ingestion |

### Queries (`/api/queries`)

| 方法 | 路径 | 请求体 Schema | 说明 |
|------|------|---------------|------|
| POST | `/api/queries` | `queryBodySchema` | 创建查询 → SSE 流 |
| GET | `/api/queries/:id` | — | 获取已完成查询 |
| GET | `/api/queries` | — | 列出最近 50 条 |

### Media (`/api/media`)

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/media/:id` | 返回媒体文件或元数据 |

### Health

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/health` | `{ status: "ok" }` |

## 5. SSE 事件文档

SSE 是最需要文档化的部分（OpenAPI 对 SSE 支持有限，需在 description 中说明）：

| 事件类型 | Payload Schema | 说明 |
|----------|---------------|------|
| `status` | `sseStatusEventSchema` | 进度：step + detail + elapsedMs |
| `evidence` | `sseEvidenceEventSchema` | 检索证据：summary + score + 文献信息 + media |
| `answer_delta` | `{ delta: string }` | 流式回答增量文本 |
| `answer` | `{ answer: string, references: [...] }` | 完整回答 |
| `error` | `{ message: string }` | 错误 |
| `done` | `{}` | 流结束 |

## 6. 后续迁移路径

如果未来需要 response 类型安全（方案 B），迁移步骤：

1. 安装 `@hono/zod-openapi`
2. 逐个路由文件从 `new Hono()` 改为 `new OpenAPIHono()`
3. 每个路由用 `createRoute()` 声明 request + response schema
4. 删除 `OpenApiSpec.ts` 中对应的 `registerPath`
5. 可逐步迁移，两种方式可共存

## 7. 实施优先级

此方案为**文档辅助**性质，不阻塞任何功能开发。建议：

1. 前端开发启动前完成 — 给前端一个可交互的 API 参考
2. 在 Phase 7 (OHR-Bench) 之后、前端开发之前实施
3. 预计工作量：< 2 小时
