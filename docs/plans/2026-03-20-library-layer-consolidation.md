# Library 层整理 — 前端开发前置

**作者：** Claude + Oscar
**日期：** 2026-03-20
**状态：** 待实施（前端开发前）
**前置：** 管线层级重构（`2026-03-19-pipeline-restructure.md`）已完成

---

## 1. Why — 问题

### 1.1 通用论文操作散落在 DR 专用文件中

`DeepResearchRepository.ts` 包含 8 个函数，其中 6 个是**通用库操作**（getPaperMetadata、listLibraryPapers、getCorpusOverview 等），与 Deep Research 无关。任何前端页面、CLI 工具、评测框架都需要这些操作，但它们被锁在 `Services/Query/DeepResearch/` 路径下。

### 1.2 库操作混在管线/存储文件中

| 函数 | 当前位置 | 问题 |
|------|---------|------|
| `searchAndIngestPapers()` | `Services/Online/OnlineSearch.ts` | 通用「从网上添加论文」操作混在 SSE 管线旁边 |
| `copyPaperToLibrary()` | `Services/Ingestion/ContentStore.ts` | 「跨库复制论文」操作混在文件存储工具里 |
| `getLibraryWorkCount()` | `Services/Query/QueryRepository.ts` | 论文计数混在查询生命周期管理里 |

### 1.3 前端路由缺失

现有 6 个 Route 文件没有覆盖以下前端需求：

| 前端需求 | 后端实现存在 | Route 存在 |
|---------|------------|-----------|
| 单论文详情 | `getPaperMetadata` ✅ | ❌ |
| 库统计面板 | `getCorpusOverview` ✅ | ❌ |
| 删除论文 | `removePaperFromLibrary` ✅ | ❌ |
| 跨库复制 | `copyPaperToLibrary` ✅ | ❌ |
| 论文全文阅读 | `readPaperChunks` ✅ | ❌ |
| 引用列表 | `getCachedReferences` ✅ | ❌ |
| 独立搜索入库 | `searchAndIngestPapers` ✅ | ❌ |

实现都在，但散落在错误的文件里，前端无法直接调用。

---

## 2. How — 设计

### 2.1 目标架构

```
Services/
  Library/
    index.ts                ← re-export（保持 import "@/Services/Library" 兼容）
    Management.ts           ← 原 Library.ts（库 CRUD：创建/切换/删除/重命名）
    PaperRepository.ts      ← 通用论文 DB 查询（从 DeepResearchRepo + QueryRepo 迁入）
    Operations.ts           ← 通用论文编排操作（从 OnlineSearch + ContentStore 迁入）

  Query/
    DeepResearch/
      DeepResearchRepository.ts  ← 瘦身：仅保留 DR 专有状态（研究会话、Agent 日志）
      Tools.ts                   ← 不变：DR 工具协议层，改为 import Library/ 下的通用函数
```

### 2.2 DeepResearch 的正确定位

重构后 DeepResearch 是 **Query 之上的更高层编排**：

```
Routes/
  └─ Query route (POST /api/queries)
       └─ QueryExecutor (单轮问答编排)
            └─ LocalRetrieval / OnlineSearch / AnswerGen

  └─ DeepResearch route (POST /api/deep-research)
       └─ Orchestrator (多 Agent 编排：Coordinator → Researchers → Evaluator → Writer)
            └─ AgentLoop (通用 agent 循环)
                 └─ Tools.ts (LLM 工具协议适配)
                      └─ Services/Library/Operations.ts (通用论文操作)  ← 新
                      └─ Services/Library/PaperRepository.ts (通用 DB 查询)  ← 新
```

DeepResearch 只负责：多 Agent 协调、工具协议、研究会话管理。
底层论文操作全部委托给 `Services/Library/`。

---

## 3. 文件清单

### 3.1 新建

| 文件 | 来源 | 内容 |
|------|------|------|
| `Services/Library/index.ts` | — | re-export Management + PaperRepository + Operations |
| `Services/Library/Management.ts` | 移动 `Services/Library.ts` | 库 CRUD（initActiveLibrary, getCurrentLibraryId, create/switch/delete/rename） |
| `Services/Library/PaperRepository.ts` | 移动自 `DeepResearchRepository.ts` | getPaperMetadata, getCorpusOverview, listLibraryPapers, readPaperChunks, removePaperFromLibrary, getWorkS2Id, getCachedReferences, cacheReferences |
| `Services/Library/Operations.ts` | 移动自 `OnlineSearch.ts` + `ContentStore.ts` | searchAndIngestPapers, copyPaperToLibrary |

### 3.2 修改

| 文件 | 改动 |
|------|------|
| `Services/Query/DeepResearch/DeepResearchRepository.ts` | 删除迁出的 6 个函数，只保留 DR 专有状态管理 |
| `Services/Query/DeepResearch/Tools.ts` | import 路径从 `./DeepResearchRepository` 改为 `@/Services/Library/PaperRepository` |
| `Services/Online/OnlineSearch.ts` | 删除 `searchAndIngestPapers`，从 `@/Services/Library/Operations` import |
| `Services/Ingestion/ContentStore.ts` | 删除 `copyPaperToLibrary`，从 `@/Services/Library/Operations` import |
| `Services/Ingestion/AcquisitionPipeline.ts` | import 路径更新 |
| `Services/Query/QueryRepository.ts` | 移出 `getLibraryWorkCount` |
| 所有 import `@/Services/Library` 的文件 | 自动兼容（index.ts re-export） |

### 3.3 删除

| 文件/代码 | 原因 |
|-----------|------|
| `Services/Library.ts` | 升级为 `Services/Library/Management.ts` |

### 3.4 类型迁移

`Types/DeepResearch.ts` 中的 `PaperMetadata`、`CorpusOverview`、`RetrieveResult` 是通用类型，应移至 `Types/Library.ts`（或 `Types/Retrieval.ts` 扩展）。`Types/DeepResearch.ts` 只保留 DR 专有的 schema（`researchStatusSchema`、`evaluationResultSchema`、tool param schemas）。

---

## 4. 依赖方向

```
Routes/ ──→ Services/Library/ ──→ Services/Ingestion/ ──→ Lib/
                │                        │
                └──→ Services/Online/ ───→┘
                │
                └──→ Services/Query/ (LocalRetrieval, RRF)

Routes/ ──→ Services/Query/DeepResearch/ ──→ Services/Library/
                                          ──→ Services/Query/ (LocalRetrieval)
```

严禁反向：Library/ 不 import DeepResearch/。

---

## 5. 前端路由对应

整理后前端新增路由直接调用 Library 层：

```
GET  /api/papers                    → PaperRepository.listLibraryPapers
GET  /api/papers/:id                → PaperRepository.getPaperMetadata
POST /api/papers/:id/remove         → PaperRepository.removePaperFromLibrary
POST /api/papers/:id/copy           → Operations.copyPaperToLibrary
GET  /api/papers/:id/chunks         → PaperRepository.readPaperChunks
GET  /api/papers/:id/references     → PaperRepository.getCachedReferences
GET  /api/libraries/:id/stats       → PaperRepository.getCorpusOverview
POST /api/papers/search-ingest      → Operations.searchAndIngestPapers
```

---

## 6. 执行顺序

| # | 步骤 | 风险 |
|---|------|------|
| 1 | 创建 `Services/Library/` 目录 + `index.ts` | 零 |
| 2 | 移动 `Library.ts` → `Library/Management.ts`，`index.ts` re-export | 低（只改路径） |
| 3 | 创建 `PaperRepository.ts`，从 DeepResearchRepo 迁入 6 个函数 | 低 |
| 4 | 创建 `Operations.ts`，从 OnlineSearch + ContentStore 迁入 2 个函数 | 低 |
| 5 | 更新所有 import 路径（DeepResearch/Tools.ts, AcquisitionPipeline.ts 等） | 中（涉及多文件） |
| 6 | 类型迁移：PaperMetadata/CorpusOverview → Types/Library.ts | 中 |
| 7 | tsc + 端到端验证 | — |

**时机：** 前端开发启动前实施。预计 1 个会话完成。
