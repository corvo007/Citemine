# Phase 2: Ingestion 流水线

> **前置依赖:** Phase 1（DB + Settings）
> **产出:** PDF 导入完整管线跑通——从上传 PDF 到 SQLite + LanceDB 中有完整数据
> **参考:** 设计文档 §4.3（数据模型）、§4.4（Ingestion 流程）

---

## Task 1: 类型定义 — 检索领域

**Files:**
- Create: `src/types/retrieval.ts`

**Steps:**

- [ ] **Step 1: 定义 Work / EvidenceObject / RetrievalView 接口**

```typescript
// src/types/retrieval.ts

/** 证据对象类型 */
export type ObjectType = "text" | "table" | "chart" | "diagram" | "image";

/** 检索视图类型 */
export type ViewType =
  | "lexical_text"
  | "dense_summary"
  | "caption_text"
  | "structure_summary"
  | "table_row"
  | "keywords"
  | "visual_embedding";

/** 论文来源模式 */
export type SourceMode = "local" | "online";

/** OCR 解析后的原始区域（PaddleOCR 输出） */
export interface OcrRegion {
  type: ObjectType;
  pageNum: number;
  content: string;           // 文本内容或 HTML/Markdown
  caption: string | null;
  bbox: [number, number, number, number] | null;
  imagePath: string | null;  // 裁切图片路径（chart/diagram/image 时）
}

/** Ingestion 管线的输入 */
export interface IngestionInput {
  workId: string;
  pdfPath: string;
  sourceMode: SourceMode;
  metadata?: {
    title?: string;
    doi?: string;
    authors?: string[];
    year?: number;
    journal?: string;
    pdfUrl?: string;
  };
}

/** 一条 EvidenceObject + 其 RetrievalViews 的打包 */
export interface ProjectedObject {
  objectType: ObjectType;
  pageNum: number;
  caption: string | null;
  semanticSummary: string | null;
  rawPayload: string;          // JSON
  views: Array<{
    viewType: ViewType;
    content: string;
    metadata: string | null;   // JSON
  }>;
}

/** LanceDB embedding 记录 */
export interface EmbeddingRecord {
  id: string;
  vector: Float32Array;
  objectId: string;
  workId: string;
  viewType: string;
  objectType: string;
  pageNum: number;
  caption: string;
  sourceMode: string;
}
```

- [ ] **Step 2: 验证编译**

```bash
bun run typecheck
```

---

## Task 2: PaddleOCR Provider

**Files:**
- Create: `src/providers/paddleocr.ts`

**Steps:**

- [ ] **Step 1: OCR API 调用封装**

```typescript
// src/providers/paddleocr.ts
import type { OcrRegion } from "@/types/retrieval";
import { getSettings } from "@/services/settings";

/** OCR 服务返回的原始格式（按实际 API 调整） */
interface OcrApiResponse {
  pages: Array<{
    page_num: number;
    regions: Array<{
      type: string;
      content: string;
      caption: string | null;
      bbox: [number, number, number, number] | null;
      image_path: string | null;
    }>;
  }>;
}

/** 将 PDF 发送到 OCR 服务，返回结构化区域 */
export async function parsePdf(pdfPath: string): Promise<OcrRegion[]> {
  const { ocr } = getSettings();

  const formData = new FormData();
  const file = Bun.file(pdfPath);
  formData.append("file", file);

  const response = await fetch(`${ocr.baseUrl}/parse`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(`OCR API error: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as OcrApiResponse;
  return flattenOcrResponse(data);
}

function flattenOcrResponse(data: OcrApiResponse): OcrRegion[] {
  const regions: OcrRegion[] = [];
  for (const page of data.pages) {
    for (const region of page.regions) {
      regions.push({
        type: validateObjectType(region.type),
        pageNum: page.page_num,
        content: region.content,
        caption: region.caption,
        bbox: region.bbox,
        imagePath: region.image_path,
      });
    }
  }
  return regions;
}

function validateObjectType(type: string): OcrRegion["type"] {
  const valid = ["text", "table", "chart", "diagram", "image"] as const;
  const found = valid.find((v) => v === type);
  if (found === undefined) {
    throw new Error(`Unknown OCR region type: ${type}`);
  }
  return found;
}
```

说明:
- OCR API 的实际请求/响应格式需要根据 PaddleOCR 服务的具体实现调整
- 不做 fallback——OCR 服务不可用就报错

- [ ] **Step 2: 验证编译**

---

## Task 3: LLM Provider — Embedding

**Files:**
- Create: `src/providers/llm.ts`

**Steps:**

- [ ] **Step 1: Embedding 客户端**

```typescript
// src/providers/llm.ts
import OpenAI from "openai";
import { getSettings } from "@/services/settings";

/** 创建 embedding 客户端（每次调用时读取最新配置） */
function createEmbeddingClient(): OpenAI {
  const { embedding } = getSettings();
  return new OpenAI({
    baseURL: embedding.baseUrl,
    apiKey: embedding.apiKey ?? "dummy",  // vLLM 不需要真 key
  });
}

/** 批量 embed 文本，返回向量数组 */
export async function embedTexts(texts: string[]): Promise<Float32Array[]> {
  const { embedding } = getSettings();
  const client = createEmbeddingClient();

  const response = await client.embeddings.create({
    model: embedding.model,
    input: texts,
  });

  return response.data.map((item) => new Float32Array(item.embedding));
}

/** 单条 embed */
export async function embedText(text: string): Promise<Float32Array> {
  const [vector] = await embedTexts([text]);
  if (vector === undefined) {
    throw new Error("Embedding returned empty result");
  }
  return vector;
}
```

说明:
- 每次调用时从 settings 读取最新配置（支持运行时切换）
- `apiKey ?? "dummy"` 因为 vLLM 本地部署不需要真 key，但 OpenAI SDK 要求非空
- Phase 3 会在此文件追加 rerank 函数，Phase 6 追加 chat streaming

- [ ] **Step 2: 验证编译**

---

## Task 4: Object Projection

**Files:**
- Create: `src/services/object-projection.ts`

**Steps:**

- [ ] **Step 1: OCR 区域 → ProjectedObject 转换**

```typescript
// src/services/object-projection.ts
import type { OcrRegion, ProjectedObject, ViewType } from "@/types/retrieval";

/** 将 OCR 区域列表转换为带 RetrievalViews 的 ProjectedObject */
export function projectRegions(regions: OcrRegion[]): ProjectedObject[] {
  return regions.map(projectSingleRegion);
}

function projectSingleRegion(region: OcrRegion): ProjectedObject {
  const views = generateViews(region);
  return {
    objectType: region.type,
    pageNum: region.pageNum,
    caption: region.caption,
    semanticSummary: null,  // Phase 后续补充 LLM 生成
    rawPayload: JSON.stringify({
      content: region.content,
      bbox: region.bbox,
      imagePath: region.imagePath,
    }),
    views,
  };
}

function generateViews(region: OcrRegion): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // 所有类型都有 lexical_text
  views.push({
    viewType: "lexical_text",
    content: region.content,
    metadata: null,
  });

  // caption（如果有）
  if (region.caption !== null && region.caption.length > 0) {
    views.push({
      viewType: "caption_text",
      content: region.caption,
      metadata: null,
    });
  }

  // 表格特有视图
  if (region.type === "table") {
    views.push(...generateTableViews(region));
  }

  // 图表/图片的 keywords 从 caption 提取
  if (region.type === "chart" || region.type === "diagram" || region.type === "image") {
    if (region.caption !== null) {
      views.push({
        viewType: "keywords",
        content: extractKeywords(region.caption),
        metadata: null,
      });
    }
  }

  return views;
}

function generateTableViews(region: OcrRegion): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // structure_summary: 表结构描述
  views.push({
    viewType: "structure_summary",
    content: generateStructureSummary(region),
    metadata: null,
  });

  // table_row: 逐行 KV 展开（如果可解析）
  const rows = parseTableRows(region.content);
  for (const row of rows) {
    views.push({
      viewType: "table_row",
      content: row,
      metadata: null,
    });
  }

  return views;
}

function generateStructureSummary(region: OcrRegion): string {
  // 简单实现：从 caption 和内容生成结构描述
  const prefix = region.caption !== null ? `${region.caption}: ` : "Table: ";
  return `${prefix}${region.content.slice(0, 200)}`;
}

function parseTableRows(content: string): string[] {
  // 按行分割，每行作为独立 table_row 视图
  // 实际实现需根据 OCR 返回的表格格式（HTML/Markdown）解析
  const lines = content.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length <= 1) return [];

  const header = lines[0] ?? "";
  return lines.slice(1).map((row) => `${header} | ${row}`);
}

function extractKeywords(text: string): string {
  // 简单实现：按空格分词，去停用词，保留长度 > 2 的词
  const stopWords = new Set(["the", "a", "an", "of", "in", "on", "at", "to", "for", "is", "are", "was", "were"]);
  return text
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w.toLowerCase()))
    .join(" ");
}
```

说明:
- `parseTableRows` 和 `extractKeywords` 是简单实现，后续在 OHR-Bench 验证后优化
- `semanticSummary` 暂时为 null，后续可加 LLM 生成的摘要（dense_summary 视图）

- [ ] **Step 2: 验证编译**

---

## Task 5: Ingestion 编排

**Files:**
- Create: `src/services/ingestion.ts`

**Steps:**

- [ ] **Step 1: 完整 ingestion 管线**

```typescript
// src/services/ingestion.ts
import { db } from "@/db/client";
import { getLanceDb } from "@/db/client";
import { works, evidenceObjects, retrievalViews } from "@/db/schema";
import { parsePdf } from "@/providers/paddleocr";
import { embedTexts } from "@/providers/llm";
import { projectRegions } from "@/services/object-projection";
import type { IngestionInput, EmbeddingRecord } from "@/types/retrieval";
import { createHash } from "crypto";

/** 导入一篇论文到系统 */
export async function ingestPaper(input: IngestionInput): Promise<string> {
  const { workId, pdfPath, sourceMode, metadata } = input;

  // 1. 计算 content hash，检查去重
  const contentHash = await computeFileHash(pdfPath);
  const existing = db.select().from(works)
    .where(eq(works.contentHash, contentHash)).get();
  if (existing !== undefined) {
    console.log(`[Ingestion] Skipping duplicate: ${pdfPath} (hash: ${contentHash})`);
    return existing.id;
  }

  // 2. 写入 works 表
  db.insert(works).values({
    id: workId,
    fileLocation: pdfPath,
    sourceMode,
    contentHash,
    title: metadata?.title ?? null,
    doi: metadata?.doi ?? null,
    authors: metadata?.authors !== undefined ? JSON.stringify(metadata.authors) : null,
    year: metadata?.year ?? null,
    journal: metadata?.journal ?? null,
    pdfUrl: metadata?.pdfUrl ?? null,
  }).run();

  // 3. OCR 解析
  const regions = await parsePdf(pdfPath);

  // 4. Object Projection
  const projected = projectRegions(regions);

  // 5. 写入 evidence_objects + retrieval_views + 收集 embedding 文本
  const embeddingBatch: Array<{
    viewId: string;
    objectId: string;
    text: string;
    viewType: string;
    objectType: string;
    pageNum: number;
    caption: string;
  }> = [];

  for (const obj of projected) {
    const objectId = generateId();

    db.insert(evidenceObjects).values({
      id: objectId,
      workId,
      objectType: obj.objectType,
      pageNum: obj.pageNum,
      caption: obj.caption,
      semanticSummary: obj.semanticSummary,
      rawPayload: obj.rawPayload,
    }).run();

    for (const view of obj.views) {
      const viewId = generateId();

      db.insert(retrievalViews).values({
        id: viewId,
        workId,
        objectId,
        objectType: obj.objectType,
        viewType: view.viewType,
        pageNum: obj.pageNum,
        content: view.content,
        metadata: view.metadata,
      }).run();

      // 收集需要 embed 的视图（lexical_text 不需要，只用于 FTS）
      if (shouldEmbed(view.viewType)) {
        embeddingBatch.push({
          viewId,
          objectId,
          text: view.content,
          viewType: view.viewType,
          objectType: obj.objectType,
          pageNum: obj.pageNum ?? 0,
          caption: obj.caption ?? "",
        });
      }
    }
  }

  // 6. 批量 embedding + 写入 LanceDB
  if (embeddingBatch.length > 0) {
    await embedAndStore(workId, sourceMode, embeddingBatch);
  }

  console.log(
    `[Ingestion] Done: ${pdfPath} → ${projected.length} objects, ${embeddingBatch.length} embeddings`
  );
  return workId;
}

function shouldEmbed(viewType: string): boolean {
  // 只 embed 语义视图，不 embed 词法文本和结构描述
  return ["dense_summary", "caption_text", "visual_embedding"].includes(viewType);
}

async function embedAndStore(
  workId: string,
  sourceMode: string,
  batch: Array<{
    viewId: string; objectId: string; text: string;
    viewType: string; objectType: string; pageNum: number; caption: string;
  }>
): Promise<void> {
  const texts = batch.map((b) => b.text);
  const vectors = await embedTexts(texts);

  const records: EmbeddingRecord[] = batch.map((b, i) => ({
    id: b.viewId,
    vector: vectors[i]!,
    objectId: b.objectId,
    workId,
    viewType: b.viewType,
    objectType: b.objectType,
    pageNum: b.pageNum,
    caption: b.caption,
    sourceMode,
  }));

  const lanceDb = await getLanceDb();
  const tableNames = await lanceDb.tableNames();

  if (tableNames.includes("embeddings")) {
    const table = await lanceDb.openTable("embeddings");
    await table.add(records);
  } else {
    await lanceDb.createTable("embeddings", records);
  }
}

async function computeFileHash(path: string): Promise<string> {
  const file = Bun.file(path);
  const buffer = await file.arrayBuffer();
  const hash = createHash("sha256");
  hash.update(new Uint8Array(buffer));
  return hash.digest("hex");
}

function generateId(): string {
  // 简单实现：时间戳 + 随机数。生产环境可换 ULID/nanoid
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
```

注意:
- 需要在文件顶部补充 `import { eq } from "drizzle-orm"`;
- `generateId()` 是临时实现，后续可统一换为 ULID
- FTS5 索引通过触发器自动同步，无需手动维护

- [ ] **Step 2: 验证编译**

---

## Task 6: Papers Route

**Files:**
- Create: `src/routes/papers.ts`
- Modify: `src/app.ts` — 注册路由

**Steps:**

- [ ] **Step 1: papers 路由**

```typescript
// src/routes/papers.ts
import { Hono } from "hono";
import { db } from "@/db/client";
import { works, evidenceObjects } from "@/db/schema";
import { ingestPaper } from "@/services/ingestion";
import { count, eq } from "drizzle-orm";

export const papersRoute = new Hono();

// GET /api/papers — 列出已导入的论文
papersRoute.get("/", (c) => {
  const rows = db.select().from(works).all();
  return c.json(rows);
});

// POST /api/papers/upload — 上传 PDF 并导入
papersRoute.post("/upload", async (c) => {
  const formData = await c.req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return c.json({ error: "No file uploaded" }, 400);
  }

  // 保存到 data/papers/local/
  const fileName = file.name;
  const savePath = `data/papers/local/${fileName}`;
  await Bun.write(savePath, file);

  // 导入
  const workId = generateId();
  await ingestPaper({
    workId,
    pdfPath: savePath,
    sourceMode: "local",
  });

  return c.json({ workId, fileName, status: "ingested" }, 201);
});

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
```

- [ ] **Step 2: 在 app.ts 注册路由**

```typescript
// src/app.ts — 添加
import { papersRoute } from "@/routes/papers";
app.route("/api/papers", papersRoute);
```

- [ ] **Step 3: 验证编译**

---

## Task 7: 端到端验证

**Steps:**

- [ ] **Step 1: 准备一篇测试 PDF**

找一篇包含表格和图表的学术 PDF，放入 `data/papers/local/`。

- [ ] **Step 2: 确保 vLLM embedding 和 OCR 服务运行**

```bash
curl http://localhost:8080/health  # vLLM embedding
curl http://localhost:8000/health  # OCR 服务（按实际端口）
```

- [ ] **Step 3: 通过 API 上传 PDF**

```bash
curl -X POST http://localhost:3000/api/papers/upload \
  -F "file=@data/papers/local/test-paper.pdf"
# 期望: {"workId":"...","fileName":"test-paper.pdf","status":"ingested"}
```

- [ ] **Step 4: 验证 SQLite 数据**

```bash
sqlite3 data/app.db "SELECT count(*) FROM works;"
# 期望: 1

sqlite3 data/app.db "SELECT count(*) FROM evidence_objects;"
# 期望: > 0（取决于 PDF 内容）

sqlite3 data/app.db "SELECT count(*) FROM retrieval_views;"
# 期望: > evidence_objects 的数量（每个对象多个视图）

# FTS5 验证
sqlite3 data/app.db "SELECT count(*) FROM retrieval_views_fts;"
# 期望: 与 retrieval_views 行数一致
```

- [ ] **Step 5: 验证 LanceDB 向量**

```bash
bun -e "
import * as lancedb from '@lancedb/lancedb';
const db = await lancedb.connect('data/lancedb');
const table = await db.openTable('embeddings');
console.log('Embedding count:', await table.countRows());
"
# 期望: > 0
```

- [ ] **Step 6: 列出论文**

```bash
curl http://localhost:3000/api/papers
# 期望: JSON 数组，包含一篇论文的元数据
```

---

## Phase 2 完成标准

- [ ] `bun run typecheck` 零错误
- [ ] `bun run lint` 零警告
- [ ] 上传 PDF 后 works / evidence_objects / retrieval_views 表有数据
- [ ] FTS5 虚拟表与 retrieval_views 行数一致
- [ ] LanceDB embeddings 表有向量数据
- [ ] `GET /api/papers` 返回已导入论文列表
