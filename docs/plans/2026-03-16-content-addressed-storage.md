# Content-Addressed Storage + OCR Cache

> **For agentic workers:** REQUIRED: Use superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 避免跨 library 重复下载 PDF 和重复 OCR。同一篇论文在多个库中只存一份物理文件、只 OCR 一次。

**Architecture:** PDF 按 SHA-256 contentHash 存储（`data/papers/<hash>.pdf`），OCR 结果按 contentHash 缓存（`data/ocr-cache/<hash>/`）。Schema 零改动，向后兼容已有 workId 路径。chunks 和 embeddings 仍 per-library 独立（删库干净，无引用计数）。

**动机：** Deep Research（Phase 8）会为每个研究会话创建独立 library，跨库论文重复将成为常态。OCR 是入库瓶颈（30-120s/篇），缓存命中可将跨库入库时间从 60-120s 降至 ~3s。

**前置依赖：** 无
**后续：** Phase 8 Deep Research 的 Research Agent 调用 `search_papers` 时自动受益

---

## 现状分析

### 当前存储模型

| 层 | 路径 | 去重范围 | 跨库行为 |
|---|------|---------|---------|
| PDF 文件 | `data/papers/{online,local,zotero}/<workId>.*` | 同库 contentHash | 各库独立存储 |
| OCR 处理 | 无缓存，每次调用 OCR 服务 | 无 | 每次重新 OCR |
| chunks (SQLite) | per-library works + evidenceObjects + retrievalViews | 同库 contentHash | 各库独立行 |
| embeddings (LanceDB) | 单表 `embeddings`，`libraryId` 过滤 | 同库 contentHash | 各库独立向量 |

### 去重检查代码

```
Ingestion.ts:62-66  → WHERE contentHash = ? AND libraryId = ?  （同库去重）
Ingestion.ts:71-77  → activeHashes Map<"${libId}:${hash}", workId>  （同库并发去重）
OnlineSearch.ts:166-173 → WHERE doi = ? AND library_id = ?  （同库 DOI 去重）
```

三层去重**全部限定在当前 library**。同一 PDF 入两个库 = 下载两次 + OCR 两次 + 存储两份。

### 成本

| 操作 | 单篇耗时 | 可避免？ |
|------|---------|---------|
| PDF 下载 | 5-30s | ✓ 文件已存在则跳过 |
| OCR 处理 | **30-120s** | ✓ **主要收益** |
| Chunking (projectRegions) | <1s | 必须 per-library（生成独立 objectId/viewId） |
| Embedding API | 1-3s | 必须 per-library（LanceDB 需独立 libraryId 记录） |

---

## 文件清单

| 文件 | 操作 | 行数 | 职责 |
|------|------|------|------|
| `src/Services/Ingestion/ContentStore.ts` | **新增** | ~70 | 内容寻址存储 + OCR 缓存（纯文件系统操作） |
| `src/Services/Ingestion/Ingestion.ts` | 修改 | ~30 行改动 | 使用 ContentStore + isContentShared 逻辑 |
| `src/Services/Online/OnlineSearch.ts` | 修改 | ~15 行改动 | 跨库 DOI 跳过下载 + 移除冗余 unlinkSync |
| `src/Services/Ingestion/IngestionPipeline.ts` | 修改 | ~3 行改动 | cleanupFailedWork 传递 canonicalPath |
| `src/Types/Retrieval.ts` | 修改 | ~5 行改动 | IngestCoreResult 新增 contentHash 字段 |

不改动：Schema.ts、OCR.ts、Zotero.ts、Papers route、LanceDB 查询逻辑。

---

## Chunk 1: ContentStore + Ingestion 改造

### Task 1: 创建 ContentStore.ts

**Files:**
- Create: `src/Services/Ingestion/ContentStore.ts`

- [ ] **Step 1: 创建 ContentStore 模块**

```typescript
// src/Services/Ingestion/ContentStore.ts
//
// 纯文件系统操作 — 不 import DB 层，避免循环依赖。
// DB 相关的共享检查（isContentShared）放在 Ingestion.ts。

import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, renameSync, unlinkSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { join, basename } from "node:path";
import { z } from "zod";
import { ocrRegionSchema, type OcrRegion } from "@/Types/Retrieval";

const PAPERS_DIR = "data/papers";
const OCR_CACHE_DIR = "data/ocr-cache";

/** SHA-256 hash of file contents, hex-encoded */
export async function computeFileHash(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  return hash.digest("hex");
}

/**
 * Move or deduplicate a PDF into content-addressed storage.
 * Returns the canonical path `data/papers/<hash>.pdf`.
 *
 * - If the hash-based file already exists: deletes `sourcePath`, returns existing.
 * - If not: renames `sourcePath` to hash-based path.
 */
export function ensureContentAddressed(sourcePath: string, contentHash: string): string {
  mkdirSync(PAPERS_DIR, { recursive: true });
  const canonical = join(PAPERS_DIR, `${contentHash}.pdf`);

  if (sourcePath === canonical) return canonical;

  if (existsSync(canonical)) {
    // Content already stored — discard the incoming copy
    try {
      unlinkSync(sourcePath);
    } catch (err) {
      console.warn(`[ContentStore] Failed to remove duplicate source ${sourcePath}: ${(err as Error).message}`);
    }
    return canonical;
  }

  // Move to content-addressed location (same volume, fast rename)
  try {
    renameSync(sourcePath, canonical);
  } catch {
    // Cross-volume fallback (unlikely on single machine but defensive)
    copyFileSync(sourcePath, canonical);
    try {
      unlinkSync(sourcePath);
    } catch (err) {
      console.warn(`[ContentStore] Failed to remove source after copy ${sourcePath}: ${(err as Error).message}`);
    }
  }
  return canonical;
}

/**
 * Check if a content-addressed PDF exists without having the file.
 * Used for cross-library DOI dedup: we know the hash from another library's work row.
 */
export function hasContentFile(contentHash: string): boolean {
  return existsSync(join(PAPERS_DIR, `${contentHash}.pdf`));
}

/** Canonical path for a content-addressed PDF */
export function contentPath(contentHash: string): string {
  return join(PAPERS_DIR, `${contentHash}.pdf`);
}

// ── OCR Cache ──────────────────────────────────────────────

const ocrCacheSchema = z.array(ocrRegionSchema);

/** Load cached OCR result. Returns null on cache miss. */
export function getOcrCache(contentHash: string): OcrRegion[] | null {
  const metaPath = join(OCR_CACHE_DIR, `${contentHash}.json`);
  if (!existsSync(metaPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(metaPath, "utf-8"));
    return ocrCacheSchema.parse(raw);
  } catch (err) {
    console.warn(`[ContentStore] Corrupt OCR cache for ${contentHash.slice(0, 12)}, will re-OCR: ${(err as Error).message}`);
    return null;
  }
}

/** Persist OCR result to cache. Copies image files into cache dir for self-containment. */
export function setOcrCache(contentHash: string, regions: OcrRegion[]): void {
  const cacheDir = join(OCR_CACHE_DIR, contentHash);
  mkdirSync(cacheDir, { recursive: true });

  const relocated = regions.map((r) => {
    if (r.imagePath == null) return r;
    const imgName = basename(r.imagePath);
    const cachedImg = join(cacheDir, imgName);
    try {
      if (!existsSync(cachedImg)) copyFileSync(r.imagePath, cachedImg);
    } catch (err) {
      console.warn(`[ContentStore] Image cache copy failed for ${imgName}: ${(err as Error).message}`);
      return { ...r, imagePath: null };
    }
    return { ...r, imagePath: cachedImg };
  });

  // Atomic write: temp file + rename prevents corrupt cache on crash
  const metaPath = join(OCR_CACHE_DIR, `${contentHash}.json`);
  const tmpPath = `${metaPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(relocated));
  renameSync(tmpPath, metaPath);
}
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 3: Commit**

```bash
git add src/Services/Ingestion/ContentStore.ts
git commit -m "feat: add ContentStore for content-addressed PDF storage + OCR cache"
```

---

### Task 2: 修改 Ingestion.ts — 使用 content-addressed 路径 + OCR 缓存

**Files:**
- Modify: `src/Services/Ingestion/Ingestion.ts`
- Modify: `src/Types/Retrieval.ts`

- [ ] **Step 1: IngestCoreResult 新增 contentHash 字段**

`src/Types/Retrieval.ts` — 在 `ingestCoreResultSchema` 中新增：

```typescript
export const ingestCoreResultSchema = z.object({
  workId: z.string(),
  isDuplicate: z.boolean(),
  contentHash: z.string(),  // ← 新增：供调用方做跨库去重决策
  objectCount: z.number(),
  pendingEmbeddings: z.array(pendingEmbeddingSchema),
  timings: z.record(z.string(), z.number()),
});
```

- [ ] **Step 2: 替换 Ingestion.ts 中的 hash 计算 + 文件存储 + OCR 调用**

`src/Services/Ingestion/Ingestion.ts` — 改动集中在 `ingestPaperCore` 的步骤 1 和步骤 2：

**删除**原有的 `computeFileHash` 函数定义（文件底部 ~381-387 行）。

**替换 import**：
```typescript
// 删除:
// import { createHash } from "node:crypto";
// 新增:
import { computeFileHash, ensureContentAddressed, getOcrCache, setOcrCache } from "@/Services/Ingestion/ContentStore";
```

**修改 `ingestPaperCore` 步骤 1（hash + dedup + 内容寻址）：**

```typescript
// 1. Content hash + content-addressed storage
let t = Date.now();
const contentHash = await computeFileHash(pdfPath);
const canonicalPath = ensureContentAddressed(pdfPath, contentHash);
// canonicalPath = "data/papers/<hash>.pdf"，原始 pdfPath 已被 rename/删除

const existing = db
  .select()
  .from(works)
  .where(and(eq(works.contentHash, contentHash), eq(works.libraryId, libId)))
  .get();
if (existing !== undefined) {
  console.log(`[Ingestion] Duplicate skipped: ${canonicalPath} (hash=${contentHash.slice(0, 12)})`);
  return { workId: existing.id, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
}
const hashKey = `${libId}:${contentHash}`;
const activeWorkId = activeHashes.get(hashKey);
if (activeWorkId != null) {
  console.log(`[Ingestion] In-flight duplicate skipped: ${canonicalPath}`);
  return { workId: activeWorkId, isDuplicate: true, contentHash, objectCount: 0, pendingEmbeddings: [], timings };
}
activeHashes.set(hashKey, workId);
timings["hash"] = Date.now() - t;
```

**修改步骤 2（OCR → 缓存优先）：**

```typescript
// 2. OCR parse (cache-first)
t = Date.now();
const cachedRegions = getOcrCache(contentHash);
let regions: OcrRegion[];
if (cachedRegions != null) {
  regions = cachedRegions;
  console.log(`[Ingestion] OCR cache hit: ${contentHash.slice(0, 12)} (${cachedRegions.length} regions)`);
} else {
  regions = await parsePdf(canonicalPath, onDegradation);
  setOcrCache(contentHash, regions);
  console.log(`[Ingestion] OCR cached: ${contentHash.slice(0, 12)} (${regions.length} regions)`);
}
timings["ocr"] = Date.now() - t;
```

**修改步骤 4 中的 `fileLocation` 插入值：**

```typescript
// 原来: fileLocation: pdfPath,
fileLocation: canonicalPath,
```

**修改所有 `return` 语句，添加 `contentHash` 字段（同库去重的 return 已在上面处理）。**

正常完成的 return:
```typescript
return { workId, isDuplicate: false, contentHash, objectCount: projected.length, pendingEmbeddings, timings };
```

- [ ] **Step 3: 修改 cleanupFailedWork — 安全处理内容寻址文件**

`src/Services/Ingestion/Ingestion.ts` — 两个改动：

**3a. 新增 `isContentShared` 私有函数**（放在 Ingestion.ts，因为 db/works/eq 已在此文件导入）：

```typescript
/** Check if any OTHER work references the same contentHash (cross-library shared file) */
function isContentShared(contentHash: string, excludeWorkId: string): boolean {
  const other = db.select({ id: works.id })
    .from(works)
    .where(and(eq(works.contentHash, contentHash), ne(works.id, excludeWorkId)))
    .get();
  return other != null;
}
```

新增 import: `import { ne } from "drizzle-orm";`

**3b. 重写 `cleanupFailedWork`**：

`ensureContentAddressed` 在 `ingestPaperCore` 内部执行后，原始 `pdfPath` 已不存在（被 rename/删除）。
调用方传入的 `filePath` 可能是已失效的原始路径。改为通过 `contentHash` 推导正确路径：

```typescript
export function cleanupFailedWork(workId: string, filePath: string, contentHash?: string): void {
  // 如果没传 contentHash，从 DB 查（work 行可能已经插入了）
  const resolvedHash = contentHash
    ?? db.select({ contentHash: works.contentHash }).from(works).where(eq(works.id, workId)).get()?.contentHash;

  db.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();
  db.delete(evidenceObjects).where(eq(evidenceObjects.workId, workId)).run();
  db.delete(works).where(eq(works.id, workId)).run();

  if (resolvedHash != null && !isContentShared(resolvedHash, workId)) {
    // 内容寻址路径 — 无其他 work 引用，安全删除
    const canonical = contentPath(resolvedHash);
    try {
      if (existsSync(canonical)) unlinkSync(canonical);
    } catch (err) {
      console.warn(`[Ingestion] Failed to delete content file ${canonical}: ${(err as Error).message}`);
    }
  } else if (resolvedHash == null) {
    // Hash 未知（ensureContentAddressed 从未执行） — 用原始路径
    try {
      if (existsSync(filePath)) unlinkSync(filePath);
    } catch (err) {
      console.warn(`[Ingestion] Failed to delete source file ${filePath}: ${(err as Error).message}`);
    }
  }
  // resolvedHash != null && isContentShared → 共享文件，不删
}
```

新增 import: `import { contentPath } from "@/Services/Ingestion/ContentStore";`
新增 import: `import { existsSync } from "node:fs";`（如尚未导入）

- [ ] **Step 4: 验证编译**

Run: `npx tsc --noEmit`
Expected: 无错误（所有调用 `ingestPaperCore` 的地方不受影响——`contentHash` 是新增字段，不是破坏性改动）

- [ ] **Step 5: Commit**

```bash
git add src/Services/Ingestion/Ingestion.ts src/Services/Ingestion/ContentStore.ts src/Types/Retrieval.ts
git commit -m "feat: content-addressed PDF storage + OCR caching in ingestPaperCore"
```

---

### Task 3: 修改 OnlineSearch.ts — 跨库 DOI 跳过下载 + 移除冗余 unlinkSync

**Files:**
- Modify: `src/Services/Online/OnlineSearch.ts`

- [ ] **Step 1: 移除 duplicate 时的 unlinkSync**

`src/Services/Online/OnlineSearch.ts` ~247-254 — `ensureContentAddressed` 已经在 `ingestPaperCore` 内部处理了原始文件的清理，不需要调用方再删一次：

```typescript
if (result.isDuplicate) {
  duplicateIds.add(workId);
  // 不再需要 unlinkSync(savePath) — ensureContentAddressed 已处理
  return;
}
```

- [ ] **Step 2: 添加跨库 DOI 预检查 — 跳过下载，直接用内容寻址文件**

在下载逻辑前（DOI 去重检查处 ~166-173），增加跨库检查。关键：如果同一 DOI 在其他库已有内容寻址文件，将 `savePath` 设为已有的 canonical path，跳过下载步骤：

```typescript
// 同库 DOI 去重（现有逻辑，不变）
const sameDup = db.select().from(works)
  .where(and(eq(works.doi, paper.doi), eq(works.libraryId, libraryId)))
  .get();
if (sameDup != null) { /* existing skip logic */ }

// 跨库 DOI 预检查 — 复用已有 PDF，跳过下载
let reuseFromCrossLib = false;
if (paper.doi != null) {
  const crossLib = db.select({ contentHash: works.contentHash }).from(works)
    .where(eq(works.doi, paper.doi))
    .get();
  if (crossLib?.contentHash != null && hasContentFile(crossLib.contentHash)) {
    // 内容寻址文件已存在 — 直接用它作为 pdfPath（跳过下载）
    savePath = contentPath(crossLib.contentHash);
    reuseFromCrossLib = true;
    console.log(`[Online] Cross-library reuse: DOI=${paper.doi} (hash=${crossLib.contentHash.slice(0, 12)})`);
  }
}

// ... 现有下载逻辑用 if (!reuseFromCrossLib) 包裹 ...
if (!reuseFromCrossLib) {
  // 现有：downloadPdf → writeFile(savePath, ...) 逻辑
}

// ingestPaperCore(savePath, ...) — 不变
// ensureContentAddressed 内部发现文件已在 canonical path → 直接返回
// getOcrCache 命中 → 跳过 OCR
// 整条路径从 60-120s 降至 ~3s
```

新增 import: `import { hasContentFile, contentPath } from "@/Services/Ingestion/ContentStore";`

- [ ] **Step 3: 验证编译**

Run: `npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 4: Commit**

```bash
git add src/Services/Online/OnlineSearch.ts
git commit -m "feat: cross-library DOI dedup — skip download for known papers"
```

---

### Task 4: 修改 IngestionPipeline.ts — cleanupFailedWork 传递 contentHash

**Files:**
- Modify: `src/Services/Ingestion/IngestionPipeline.ts`

- [ ] **Step 1: 传递 contentHash 给 cleanupFailedWork**

`IngestionPipeline.ts` ~148 — 在清理失败 work 时传递 contentHash（从 ingestPaperCore 的结果中获取）。
由于失败可能发生在 ingestPaperCore 返回前（异常），contentHash 可能不可用——此时传 `undefined`，`cleanupFailedWork` 会尝试从 DB 查，或退回到原始路径：

```typescript
// 现有：cleanupFailedWork(workId, path)
// 改为：cleanupFailedWork(workId, path, result?.contentHash)
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 3: Commit**

```bash
git add src/Services/Ingestion/IngestionPipeline.ts
git commit -m "fix: pass contentHash to cleanupFailedWork for correct path resolution"
```

---

### Task 5: 端到端验证

- [ ] **Step 1: 手动测试 — 同库入库**

1. 启动服务 `yarn dev`
2. 上传一篇 PDF
3. 确认文件存储在 `data/papers/<hash>.pdf`（不是 `data/papers/local/<workId>-<name>.pdf`）
4. 确认 `data/ocr-cache/<hash>.json` 已生成
5. 再次上传同一 PDF → 应返回 duplicate，无重新 OCR

- [ ] **Step 2: 手动测试 — 跨库入库**

1. 创建新 library B
2. 在 library B 中执行 online search，搜索一篇 library A 已有的论文（通过 DOI 匹配）
3. 检查日志：应看到 `[Online] Cross-library reuse: DOI=...`
4. 检查日志：应看到 `[Ingestion] OCR cache hit: ...`
5. 确认 `data/papers/` 下无新增 PDF 文件（复用已有）
6. 确认新 work 行在 library B 中已创建，chunks 和 embeddings 正常

- [ ] **Step 3: 向后兼容性检查**

1. 确认 library A 中旧论文（workId 路径）仍可正常检索
2. `works.fileLocation` 旧行保持原值（`data/papers/online/...`），新行为 `data/papers/<hash>.pdf`
3. Zotero export 的 `resolve(work.fileLocation)` 对两种路径都能正确工作

- [ ] **Step 4: Commit 验证通过的状态**

```bash
git add -A
git commit -m "test: verify content-addressed storage + OCR cache end-to-end"
```

---

## 设计决策记录

### 为什么 chunks/embeddings 不共享？

| 维度 | 共享 chunks | per-library chunks |
|------|-----------|-------------------|
| 删库操作 | 需引用计数 + GC | `DELETE WHERE libraryId = x` 一条 SQL |
| LanceDB 查询 | `documentId IN (...)` 动态列表 | `libraryId = 'x'` 简单过滤 |
| 存储开销 | 节省 ~1MB/篇 | 可接受（桌面应用） |
| 实现复杂度 | ~500 行 + schema migration | 0 |

**结论：** OCR 是瓶颈（30-120s），缓存命中省 95% 成本。chunk/embedding 只要 ~3s，不值得为省这 3s 引入引用计数。

### 为什么不改 Schema？

`works.fileLocation` 存的是实际路径字符串——旧 work 指向 `data/papers/online/<workId>.pdf`，新 work 指向 `data/papers/<hash>.pdf`。两者共存，读取时直接用 `fileLocation` 的值即可。无需 migration。

### 为什么 image 也缓存？

OCR 提取的图表图片（`imagePath`）用于 visual embedding。如果只缓存文本 region 而丢弃图片，跨库入库时 visual embedding 会缺失。将图片复制到 `data/ocr-cache/<hash>/` 目录确保缓存完全自包含。

### cleanupFailedWork 的安全性

内容寻址文件可能被多个 work 引用。`cleanupFailedWork` 接收可选的 `contentHash` 参数：

1. **有 contentHash + 无其他引用** → 删 canonical 文件
2. **有 contentHash + 有其他引用** → 不删（共享文件）
3. **无 contentHash（异常发生在 hash 计算前）** → 用原始 `filePath` 删除

`isContentShared()` 放在 Ingestion.ts（而非 ContentStore.ts），因为它需要 DB 查询，而 ContentStore.ts 保持为纯文件系统操作层。
