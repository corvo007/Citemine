# Phase 1: 项目骨架 + DB + Settings API

> **前置依赖:** 无
> **产出:** Bun 项目可运行，SQLite 全部表创建完成，LanceDB 连接验证通过，Settings API 可用
> **参考:** 设计文档 §4.3（表结构）、§4.8（部署）、§4.9（技术约束）

---

## Task 0: Git 初始化 + 清理

**Files:**
- Modify: `.gitignore` — 替换为 TS 项目规则
- Delete (可选): Python 遗留目录引用

**Steps:**

- [ ] **Step 1: 替换 .gitignore 为 TS 项目版本**

```gitignore
# Dependencies
node_modules/

# Runtime data
data/
*.db
*.db-journal
*.db-wal

# Build output
dist/
drizzle/

# Environment
.env
.env.*

# LanceDB
*.lance/

# OS / IDE
.DS_Store
Thumbs.db
.vscode/settings.json
.idea/

# Temp
tmp/
*.tmp

# Worktrees
.worktrees/

# Legacy (Python)
__pycache__/
*.py[cod]
.venv/
.pytest_cache/
*.egg-info/
```

- [ ] **Step 2: 初始 commit — 设计文档 + 项目配置**

将当前已有的设计文档和配置提交：

```bash
git add .gitignore CLAUDE.md docs/ functional-kindling-rabin.md
git commit -m "chore: initial commit — design docs and project constraints"
```

注意:
- **不提交** `paper-qa/`、`infra/`、`OHR-Bench/` 等旧目录（如果不再需要，可以删除或加入 .gitignore）
- `.gitmodules` 如果指向旧的 submodule，确认是否还需要，不需要就删掉

- [ ] **Step 3: 清理旧目录（确认后执行）**

与用户确认以下目录是否保留：
- `paper-qa/` — Python 旧代码（submodule？）
- `infra/` — 旧基础设施配置
- `OHR-Bench/` — 已在 .gitignore 中

如果不保留：
```bash
git rm --cached .gitmodules  # 如果 submodule 不再需要
# 将不需要的目录加入 .gitignore
```

---

## Task 1: 项目初始化 + 工具链

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `eslint.config.ts`
- Create: `drizzle.config.ts`
- Create: `.gitignore`

**Steps:**

- [ ] **Step 1: bun init + 安装核心依赖**

```bash
bun init -y
bun add hono @hono/node-server drizzle-orm zod openai
bun add -d drizzle-kit typescript @types/bun eslint @typescript-eslint/parser @typescript-eslint/eslint-plugin
```

LanceDB 安装:
```bash
bun add @lancedb/lancedb apache-arrow
```

- [ ] **Step 2: tsconfig.json — strict 模式 + path alias**

```json
{
  "compilerOptions": {
    "strict": true,
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "esModuleInterop": true,
    "noImplicitAny": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "exactOptionalPropertyTypes": false,
    "noUncheckedIndexedAccess": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "jsx": "react-jsx",
    "types": ["bun-types"],
    "paths": {
      "@/*": ["./src/*"]
    },
    "baseUrl": "."
  },
  "include": ["src/**/*.ts", "bench/**/*.ts"],
  "exclude": ["node_modules"]
}
```

关键点:
- `noImplicitAny: true` — 禁止隐式 any
- `noUncheckedIndexedAccess: true` — 索引访问返回 `T | undefined`
- `paths` 配置 `@/` alias

- [ ] **Step 3: ESLint 配置 — 最严格规则集**

```typescript
// eslint.config.ts
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";

export default [
  {
    files: ["src/**/*.ts", "bench/**/*.ts"],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        project: "./tsconfig.json",
      },
    },
    plugins: {
      "@typescript-eslint": tseslint,
    },
    rules: {
      // 零 any
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      // 严格类型
      "@typescript-eslint/strict-boolean-expressions": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/prefer-nullish-coalescing": "error",
      // 未使用代码
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      // 禁止 ts-ignore
      "@typescript-eslint/ban-ts-comment": "error",
    },
  },
];
```

- [ ] **Step 4: drizzle.config.ts**

```typescript
import type { Config } from "drizzle-kit";

export default {
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url: "./data/app.db",
  },
} satisfies Config;
```

- [ ] **Step 5: package.json scripts + .gitignore**

```json
{
  "scripts": {
    "dev": "bun run --watch src/entry-bun.ts",
    "lint": "eslint src/",
    "typecheck": "tsc --noEmit",
    "db:generate": "drizzle-kit generate",
    "db:push": "drizzle-kit push"
  }
}
```

.gitignore: `node_modules/`, `data/`, `*.db`, `drizzle/`

- [ ] **Step 6: 验证 — 工具链正常**

```bash
bun run typecheck   # 期望: 无输出（无文件）
bun run lint        # 期望: 无输出
```

---

## Task 2: 类型定义 — Settings

**Files:**
- Create: `src/types/settings.ts`

**Steps:**

- [ ] **Step 1: RuntimeSettings 接口 + Zod schema**

```typescript
// src/types/settings.ts
import { z } from "zod";

// --- LLM Provider 配置 ---
export const llmProviderSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini"]),
  baseUrl: z.string().url(),
  apiKey: z.string().min(1),
  model: z.string().min(1),
});
export type LlmProvider = z.infer<typeof llmProviderSchema>;

// --- Embedding 配置 ---
export const embeddingConfigSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  model: z.string().min(1),
  dimensions: z.number().int().positive().default(1024),
});
export type EmbeddingConfig = z.infer<typeof embeddingConfigSchema>;

// --- Reranker 配置 ---
export const rerankerConfigSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  model: z.string().min(1),
  topN: z.number().int().positive().default(10),
});
export type RerankerConfig = z.infer<typeof rerankerConfigSchema>;

// --- OCR 配置 ---
export const ocrConfigSchema = z.object({
  baseUrl: z.string().url(),
});
export type OcrConfig = z.infer<typeof ocrConfigSchema>;

// --- 检索配置 ---
export const retrievalConfigSchema = z.object({
  ftsWeight: z.number().positive().default(1.0),
  annWeight: z.number().positive().default(1.0),
  rrfK: z.number().int().positive().default(60),
  maxCandidates: z.number().int().positive().default(50),
});
export type RetrievalConfig = z.infer<typeof retrievalConfigSchema>;

// --- 完整运行时配置 ---
export const runtimeSettingsSchema = z.object({
  llm: llmProviderSchema,
  embedding: embeddingConfigSchema,
  reranker: rerankerConfigSchema,
  ocr: ocrConfigSchema,
  retrieval: retrievalConfigSchema,
});
export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;

// --- Presets ---
export const PRESETS = {
  fast: {
    llm: {
      provider: "openai" as const,
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4.1-mini",
    },
    embedding: {
      baseUrl: "https://api.openai.com/v1",
      model: "text-embedding-3-small",
      dimensions: 1536,
    },
    reranker: {
      baseUrl: "http://localhost:8081/v1",
      model: "Qwen/Qwen3-Reranker-0.6B",
      topN: 5,
    },
    ocr: { baseUrl: "http://localhost:8000" },
    retrieval: { ftsWeight: 1.0, annWeight: 1.0, rrfK: 60, maxCandidates: 30 },
  },
  balanced: {
    // ... 同上，topN=10, maxCandidates=50
  },
  high_quality: {
    // ... 同上，topN=15, maxCandidates=80
  },
} as const;
```

注意:
- 所有字段有 Zod 校验，运行时 PATCH 请求用 `runtimeSettingsSchema.deepPartial().parse()` 做部分更新
- `apiKey` 在 GET 响应中 redact（只返回 `***`）
- Presets 是 const 对象，不是动态生成

- [ ] **Step 2: 验证 — 类型编译通过**

```bash
bun run typecheck
```

---

## Task 3: Drizzle Schema — 全部表定义

**Files:**
- Create: `src/db/schema.ts`

**Steps:**

- [ ] **Step 1: 定义全部 SQLite 表**

参考设计文档 §4.3 的 DDL，用 Drizzle 语法定义。所有表在一个文件中。

```typescript
// src/db/schema.ts
import { sqliteTable, text, integer, real, uniqueIndex, index } from "drizzle-orm/sqlite-core";

// --- 检索领域 ---
export const works = sqliteTable("works", {
  id: text("id").primaryKey(),
  fileLocation: text("file_location").notNull(),
  title: text("title"),
  doi: text("doi"),
  authors: text("authors"),               // JSON array
  year: integer("year"),
  journal: text("journal"),
  citationCount: integer("citation_count"),
  sourceQuality: integer("source_quality"),
  isRetracted: integer("is_retracted").default(0),
  pdfUrl: text("pdf_url"),
  contentHash: text("content_hash"),
  sourceMode: text("source_mode").notNull(), // 'local' | 'online'
  createdAt: text("created_at").default("datetime('now')"),
}, (table) => [
  uniqueIndex("idx_works_doi").on(table.doi),
  uniqueIndex("idx_works_hash").on(table.contentHash),
  index("idx_works_year").on(table.year),
  index("idx_works_citations").on(table.citationCount),
]);

export const evidenceObjects = sqliteTable("evidence_objects", {
  id: text("id").primaryKey(),
  workId: text("work_id").notNull().references(() => works.id, { onDelete: "cascade" }),
  objectType: text("object_type").notNull(), // text|table|chart|diagram|image
  pageNum: integer("page_num"),
  caption: text("caption"),
  semanticSummary: text("semantic_summary"),
  rawPayload: text("raw_payload"),           // JSON
}, (table) => [
  index("idx_eo_work").on(table.workId),
  index("idx_eo_type").on(table.objectType),
  index("idx_eo_work_page").on(table.workId, table.pageNum),
]);

export const retrievalViews = sqliteTable("retrieval_views", {
  id: text("id").primaryKey(),
  workId: text("work_id").notNull(),
  objectId: text("object_id").notNull().references(() => evidenceObjects.id, { onDelete: "cascade" }),
  objectType: text("object_type"),
  viewType: text("view_type").notNull(),
  pageNum: integer("page_num"),
  content: text("content").notNull(),
  metadata: text("metadata"),                // JSON
}, (table) => [
  index("idx_rv_object").on(table.objectId),
  index("idx_rv_work").on(table.workId),
  index("idx_rv_type").on(table.viewType),
]);

// --- 查询结果 ---
export const queries = sqliteTable("queries", {
  id: text("id").primaryKey(),
  question: text("question").notNull(),
  searchMode: text("search_mode").notNull(), // local|online|hybrid
  status: text("status").notNull().default("queued"),
  answer: text("answer"),
  rawAnswer: text("raw_answer"),
  references: text("references"),            // JSON
  cost: real("cost"),
  duration: real("duration"),
  timings: text("timings"),                  // JSON
  candidateTrace: text("candidate_trace"),   // JSON
  createdAt: text("created_at").default("datetime('now')"),
  completedAt: text("completed_at"),
  errorMessage: text("error_message"),
}, (table) => [
  index("idx_queries_status").on(table.status),
  index("idx_queries_created").on(table.createdAt),
]);

export const queryFilters = sqliteTable("query_filters", {
  queryId: text("query_id").primaryKey().references(() => queries.id, { onDelete: "cascade" }),
  minYear: integer("min_year"),
  maxYear: integer("max_year"),
  minCitationCount: integer("min_citation_count"),
  minSourceQuality: integer("min_source_quality"),
  excludeRetracted: integer("exclude_retracted").default(0),
});

export const contexts = sqliteTable("contexts", {
  queryId: text("query_id").notNull().references(() => queries.id, { onDelete: "cascade" }),
  id: text("id").notNull(),
  summary: text("summary").notNull(),
  score: integer("score").notNull(),
  sourceText: text("source_text"),
  docTitle: text("doc_title"),
  docAuthors: text("doc_authors"),
  docYear: integer("doc_year"),
  docJournal: text("doc_journal"),
  docDoi: text("doc_doi"),
  docCitation: text("doc_citation"),
  docSourceQuality: integer("doc_source_quality"),
  docCitationCount: integer("doc_citation_count"),
  docIsRetracted: integer("doc_is_retracted"),
}, (table) => [
  index("idx_contexts_query").on(table.queryId),
]);

export const media = sqliteTable("media", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  queryId: text("query_id").notNull(),
  contextId: text("context_id").notNull(),
  mediaIndex: integer("media_index").notNull(),
  mediaType: text("media_type").notNull(),
  filePath: text("file_path"),
  tableMarkdown: text("table_markdown"),
  description: text("description"),
  pageNum: integer("page_num"),
}, (table) => [
  index("idx_media_query").on(table.queryId, table.contextId),
]);

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey().default(1),
  payload: text("payload").notNull().default("{}"),
  reindexRequired: integer("reindex_required").default(0),
  updatedAt: text("updated_at").default("datetime('now')"),
});
```

注意:
- FTS5 虚拟表和触发器不在 Drizzle schema 中定义（Drizzle 不支持虚拟表），在 `seed.ts` 中用原生 SQL 创建
- `contexts` 表的复合主键 `(queryId, id)` 需要在 seed.ts 中手动处理
- 所有 JSON 字段用 `text` 类型存储

- [ ] **Step 2: 验证 — 编译通过**

```bash
bun run typecheck
```

---

## Task 4: DB Client — SQLite + LanceDB 连接

**Files:**
- Create: `src/db/client.ts`
- Create: `src/db/seed.ts`
- Create: `data/` 目录

**Steps:**

- [ ] **Step 1: db/client.ts — 数据库连接管理**

```typescript
// src/db/client.ts
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as lancedb from "@lancedb/lancedb";
import * as schema from "@/db/schema";

// --- SQLite ---
const DATA_DIR = "data";
const DB_PATH = `${DATA_DIR}/app.db`;

function createSqliteDb() {
  const sqlite = new Database(DB_PATH);
  sqlite.exec("PRAGMA journal_mode = WAL");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec("PRAGMA busy_timeout = 5000");
  return sqlite;
}

const sqlite = createSqliteDb();
export const db = drizzle(sqlite, { schema });

// 暴露原生 SQLite 连接（用于 FTS5 原生查询）
export { sqlite };

// --- LanceDB ---
const LANCE_DIR = `${DATA_DIR}/lancedb`;

let lanceConnection: lancedb.Connection | null = null;

export async function getLanceDb(): Promise<lancedb.Connection> {
  if (lanceConnection === null) {
    lanceConnection = await lancedb.connect(LANCE_DIR);
  }
  return lanceConnection;
}
```

- [ ] **Step 2: db/seed.ts — 初始化 + FTS5 + 触发器 + 默认 settings**

```typescript
// src/db/seed.ts
import { sqlite, db, getLanceDb } from "@/db/client";
import { settings } from "@/db/schema";
import { PRESETS } from "@/types/settings";

export async function initializeDatabase(): Promise<void> {
  // 1. 用 Drizzle 推送 schema（创建表 + 索引）
  // 注意: 生产环境用 drizzle-kit push，这里用原生 SQL 补充 Drizzle 不支持的部分

  // 2. FTS5 虚拟表（如果不存在）
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS retrieval_views_fts USING fts5(
      content,
      tokenize='unicode61',
      content='retrieval_views',
      content_rowid='rowid'
    );
  `);

  // 3. FTS5 同步触发器
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_insert AFTER INSERT ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END;
  `);
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_delete AFTER DELETE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    END;
  `);
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_update AFTER UPDATE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END;
  `);

  // 4. 默认 settings（如果 settings 表为空）
  const existing = db.select().from(settings).get();
  if (existing === undefined) {
    db.insert(settings).values({
      id: 1,
      payload: JSON.stringify(PRESETS.balanced),
      reindexRequired: 0,
    }).run();
  }

  // 5. 初始化 LanceDB（验证连接）
  await getLanceDb();
}
```

- [ ] **Step 3: 创建 data/ 目录结构**

```bash
mkdir -p data/papers/local data/papers/online data/media
```

- [ ] **Step 4: 验证 — 数据库初始化成功**

写一个临时脚本验证:
```bash
bun run src/db/seed.ts
# 期望: data/app.db 存在，data/lancedb/ 目录存在
# SQLite: settings 表有一行，FTS5 虚拟表存在
```

---

## Task 5: Settings Service

**Files:**
- Create: `src/services/settings.ts`

**Steps:**

- [ ] **Step 1: Settings CRUD 逻辑**

```typescript
// src/services/settings.ts
import { db } from "@/db/client";
import { settings } from "@/db/schema";
import { runtimeSettingsSchema, type RuntimeSettings } from "@/types/settings";
import { eq } from "drizzle-orm";

export function getSettings(): RuntimeSettings {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row === undefined) {
    throw new Error("Settings not initialized — run seed first");
  }
  const parsed: unknown = JSON.parse(row.payload);
  return runtimeSettingsSchema.parse(parsed);
}

export function updateSettings(patch: Record<string, unknown>): RuntimeSettings {
  const current = getSettings();
  const merged = deepMerge(current, patch);
  const validated = runtimeSettingsSchema.parse(merged);

  // 检查 embedding 配置是否变更（需要 reindex）
  const embeddingChanged =
    current.embedding.baseUrl !== validated.embedding.baseUrl ||
    current.embedding.model !== validated.embedding.model;

  db.update(settings)
    .set({
      payload: JSON.stringify(validated),
      reindexRequired: embeddingChanged ? 1 : 0,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(settings.id, 1))
    .run();

  return validated;
}

export function redactSecrets(s: RuntimeSettings): Record<string, unknown> {
  return {
    ...s,
    llm: { ...s.llm, apiKey: "***" },
    embedding: { ...s.embedding, apiKey: s.embedding.apiKey !== undefined ? "***" : undefined },
    reranker: { ...s.reranker, apiKey: s.reranker.apiKey !== undefined ? "***" : undefined },
  };
}

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const result = { ...target };
  for (const key of Object.keys(source)) {
    const targetVal = target[key];
    const sourceVal = source[key];
    if (isPlainObject(targetVal) && isPlainObject(sourceVal)) {
      result[key] = deepMerge(targetVal, sourceVal);
    } else {
      result[key] = sourceVal;
    }
  }
  return result;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}
```

- [ ] **Step 2: 验证编译**

```bash
bun run typecheck
```

---

## Task 6: Hono App + Settings Route

**Files:**
- Create: `src/app.ts`
- Create: `src/routes/settings.ts`

**Steps:**

- [ ] **Step 1: app.ts — Hono 实例 + 路由注册**

```typescript
// src/app.ts
import { Hono } from "hono";
import { cors } from "hono/cors";
import { settingsRoute } from "@/routes/settings";

const app = new Hono();

// 中间件
app.use("*", cors());

// 全局错误处理（唯一允许 catch 的位置）
app.onError((err, c) => {
  console.error("[ERROR]", err.message, err.stack);
  return c.json({ error: err.message }, 500);
});

// 路由
app.route("/api/settings", settingsRoute);

// 健康检查
app.get("/health", (c) => c.json({ status: "ok" }));

export default app;
```

- [ ] **Step 2: routes/settings.ts — GET + PATCH**

```typescript
// src/routes/settings.ts
import { Hono } from "hono";
import { getSettings, updateSettings, redactSecrets } from "@/services/settings";

export const settingsRoute = new Hono();

// GET /api/settings — 返回当前配置（secrets redacted）
settingsRoute.get("/", (c) => {
  const current = getSettings();
  return c.json(redactSecrets(current));
});

// PATCH /api/settings — 部分更新，立即生效
settingsRoute.patch("/", async (c) => {
  const body: unknown = await c.req.json();
  if (typeof body !== "object" || body === null) {
    return c.json({ error: "Request body must be a JSON object" }, 400);
  }
  const updated = updateSettings(body as Record<string, unknown>);
  return c.json(redactSecrets(updated));
});
```

- [ ] **Step 3: 验证编译**

```bash
bun run typecheck
```

---

## Task 7: Bun 入口 + 启动

**Files:**
- Create: `src/entry-bun.ts`

**Steps:**

- [ ] **Step 1: entry-bun.ts**

```typescript
// src/entry-bun.ts
import { initializeDatabase } from "@/db/seed";
import app from "@/app";

await initializeDatabase();

console.log("Server running on http://localhost:3000");

export default {
  port: 3000,
  fetch: app.fetch,
};
```

- [ ] **Step 2: 启动验证**

```bash
bun run src/entry-bun.ts
# 期望: "Server running on http://localhost:3000"
```

```bash
# 另一个终端
curl http://localhost:3000/health
# 期望: {"status":"ok"}

curl http://localhost:3000/api/settings
# 期望: 返回 balanced preset（apiKey 已 redact）

curl -X PATCH http://localhost:3000/api/settings \
  -H "Content-Type: application/json" \
  -d '{"llm":{"model":"gpt-4.1"}}'
# 期望: 返回更新后的配置
```

---

## Task 8: LanceDB + Bun 兼容性验证

**Files:**
- 无新文件（在 seed.ts 或临时脚本中验证）

**Steps:**

- [ ] **Step 1: 基本 CRUD 操作**

在 `initializeDatabase()` 末尾添加 LanceDB 验证逻辑（验证后删除）:

```typescript
// 临时验证 — 通过后删除此代码
const lanceDb = await getLanceDb();

// 创建测试表
const testData = [
  { id: "test-1", vector: new Float32Array(1024).fill(0.1), label: "hello" },
  { id: "test-2", vector: new Float32Array(1024).fill(0.2), label: "world" },
];
const table = await lanceDb.createTable("_test_embeddings", testData, { mode: "overwrite" });

// 向量搜索
const queryVec = new Float32Array(1024).fill(0.15);
const results = await table.search(queryVec).limit(2).toArray();
console.log("[LanceDB] Search results:", results.length, "items");

// 清理
await lanceDb.dropTable("_test_embeddings");
console.log("[LanceDB] Bun compatibility: OK");
```

- [ ] **Step 2: 运行验证**

```bash
bun run src/entry-bun.ts
# 期望输出包含:
# [LanceDB] Search results: 2 items
# [LanceDB] Bun compatibility: OK
# Server running on http://localhost:3000
```

**如果失败**: LanceDB + Bun 不兼容，需要切换开发模式到 Node.js (`tsx`)。参考设计文档 §4.9 的缓解方案。

- [ ] **Step 3: 验证通过后删除临时代码**

删除 seed.ts 中的 LanceDB 测试逻辑，保持代码干净。

---

## Phase 1 完成标准

- [ ] `bun run typecheck` 零错误
- [ ] `bun run lint` 零警告
- [ ] `bun run dev` 启动成功
- [ ] `curl /health` 返回 200
- [ ] `curl /api/settings` 返回 balanced preset
- [ ] `curl -X PATCH /api/settings` 更新成功
- [ ] LanceDB + Bun 兼容性验证通过
- [ ] `data/app.db` 存在，包含全部表 + FTS5 + 触发器
- [ ] `data/lancedb/` 目录存在
