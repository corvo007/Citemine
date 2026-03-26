# TypeScript 重写：实施总计划

> **For agentic workers:** 使用此文档作为导航入口。每个 Phase 有独立文件，包含可执行的 task 列表。Steps 使用 checkbox (`- [ ]`) 语法追踪进度。

**Goal:** 将 Python/FastAPI 后端完整重写为 TypeScript (Hono + Drizzle + SQLite + LanceDB)，保留全部产品能力，大幅简化基础设施。

**Architecture:** 单进程内嵌存储（SQLite 元数据/FTS5 + LanceDB 向量），Hono 运行时无关 HTTP 层，Node.js (开发 tsx) / Electron (桌面) 双模式分发。ML 推理全部通过外部 API (vLLM, OCR, LLM)。

**Tech Stack:** Node.js (tsx), Hono, Drizzle ORM, SQLite (better-sqlite3), LanceDB, Zod, OpenAI/Anthropic/Gemini SDK。包管理器：**yarn**。

**验证策略:** 不写单元测试。每个 Phase 以端到端验证 + OHR-Bench 基准为准。

**当前状态:** Phase 1–6 已完成，流水线优化已完成，准备进入 Phase 7 OHR-Bench 评测。

---

## 参考文档

| 文档 | 用途 |
|------|------|
| `docs/plans/2026-03-12-initial-design-document.md` | 完整设计（数据模型、表结构、管线、SSE 协议） |
| `docs/plans/2026-03-12-typescript-lightweight-rewrite.md` | 技术选型、项目结构、Provider 设计 |
| `CLAUDE.md` | 编码原则、架构约束 |

## Phase 依赖关系

```
Phase 1: 骨架 + DB + Settings ──┐
                                 ├── Phase 2: Ingestion ──┐
                                 │                         ├── Phase 3: Local 检索 ──┐
                                 │                         │                          ├── Phase 4: Query + SSE ──┐
                                 │                         │                          │                          ├── Phase 5: Online 搜索
                                 │                         │                          │                          ├── Phase 6: Answer 生成
                                 │                         │                          │                          └── Phase 7: OHR-Bench
                                 │                         │                          │
                                 │                         │                          │  Phase 5 和 6 可并行
```

- Phase 1→2→3→4 **严格串行**（每个 Phase 依赖前一个的产出）
- Phase 5、6 可在 Phase 4 之后**并行**
- Phase 7 需要 Phase 6 完成后才能跑完整 benchmark

## 完整文件清单

每个文件标注首次创建的 Phase。

### 入口与配置

| 文件 | Phase | 状态 | 职责 |
|------|-------|------|------|
| `package.json` | 1 | ✅ | 依赖、scripts（yarn） |
| `tsconfig.json` | 1 | ✅ | strict TS + path alias |
| `eslint.config.ts` | 1 | ✅ | 最严格规则集 |
| `drizzle.config.ts` | 1 | ✅ | Drizzle 配置 |
| `.prettierrc` | — | ✅ | 代码格式化规则 |
| `.githooks/pre-commit` | — | ✅ | lint-staged pre-commit hook |
| `src/app.ts` | 1 | ✅ | Hono app 定义（路由注册） |
| `src/entry.ts` | 1 | ✅ | Node.js (tsx) 入口 |

### 数据库层

| 文件 | Phase | 状态 | 职责 |
|------|-------|------|------|
| `src/db/schema.ts` | 1 | ✅ | Drizzle 全部表定义（含 fullTextAvailable） |
| `src/db/client.ts` | 1 | ✅ | SQLite (better-sqlite3) + LanceDB 连接 |
| `src/db/seed.ts` | 1 | ✅ | 初始化 + 默认 settings |

### 路由层

| 文件 | Phase | 状态 | 职责 |
|------|-------|------|------|
| `src/routes/settings.ts` | 1 | ✅ | GET/PATCH /api/settings |
| `src/routes/papers.ts` | 2 | ✅ | GET /api/papers, POST upload |
| `src/routes/queries.ts` | 4 | ✅ | POST/GET /api/queries, SSE stream |
| `src/routes/media.ts` | 4 | ✅ | GET /api/media/:id |

### 服务层

按功能分子目录：`ingestion/`、`query/`、`online/`。

| 文件 | Phase | 状态 | 职责 |
|------|-------|------|------|
| `src/services/settings.ts` | 1 | ✅ | 运行时配置 CRUD + presets |
| `src/services/preflight.ts` | 1 | ✅ | 启动时依赖检查 |
| `src/services/ingestion/ingestion.ts` | 2 | ✅ | 导入编排：OCR → 投影 → 视图 → 索引 |
| `src/services/ingestion/ocr.ts` | 2 | ✅ | OCR 调用封装 |
| `src/services/ingestion/object-projection.ts` | 2 | ✅ | OCR 结果 → EvidenceObject 分类 |
| `src/services/ingestion/download-dispatch.ts` | 5 | ✅ | PDF 下载调度（fetch → browser fallback） |
| `src/services/query/query-planner.ts` | 3 | ✅ | LLM 查询变体生成 |
| `src/services/query/local-retrieval.ts` | 3 | ✅ | FTS5 + LanceDB + RRF 融合 |
| `src/services/query/reranker.ts` | 3 | ✅ | vLLM rerank 调用 |
| `src/services/query/candidate-fusion.ts` | 3 | ✅ | 多信号排序 |
| `src/services/query/query-executor.ts` | 4 | ✅ | 顶层查询编排 |
| `src/services/query/answer-prompt.ts` | 6 | ✅ | 回答 prompt 构建（含 metadata fallback 注入） |
| `src/services/query/evidence-builder.ts` | 4 | ✅ | 证据持久化 + SSE 推送（含 fullTextAvailable） |
| `src/services/online/online-search.ts` | 5 | ✅ | 多 provider 在线搜索编排（动态并发 + metadata fallback） |
| `src/services/online/online-filter.ts` | 5 | ✅ | LLM 论文过滤 + keyword 排名 |
| `src/services/online/search-dispatch.ts` | 5 | ✅ | 搜索 provider 调度 |

### Provider 层

按功能分子目录：`pdf-source/`、`search/`、`download/`、`ocr/`。

| 文件 | Phase | 状态 | 职责 |
|------|-------|------|------|
| `src/providers/llm.ts` | 2 | ✅ | 三 Provider SDK（OpenAI + Anthropic + Gemini） |
| `src/providers/pdf-source/unpaywall.ts` | 5 | ✅ | Unpaywall DOI → PDF URL |
| `src/providers/pdf-source/scihub.ts` | 5 | ✅ | Sci-Hub DOI → PDF URL |
| `src/providers/search/semantic-scholar.ts` | 5 | ✅ | Semantic Scholar API |
| `src/providers/search/semantic-scholar-browser.ts` | 5 | ✅ | Semantic Scholar 浏览器模式 |
| `src/providers/search/crossref.ts` | 5 | ✅ | CrossRef API |
| `src/providers/search/openalex.ts` | 5 | ✅ | OpenAlex API |
| `src/providers/download/fetch-download.ts` | 5 | ✅ | HTTP fetch 下载 |
| `src/providers/download/browser-download.ts` | 5 | ✅ | 浏览器下载（Patchright） |
| `src/providers/download/browser-shared.ts` | 5 | ✅ | 浏览器实例共享 |
| `src/providers/ocr/paddleocr.ts` | 2 | ✅ | PaddleOCR API |
| `src/providers/ocr/paddleocr-types.ts` | 2 | ✅ | PaddleOCR 类型定义 |
| `src/providers/ocr/mineru.ts` | 2 | ✅ | MinerU OCR API |

### 类型定义

| 文件 | Phase | 状态 | 职责 |
|------|-------|------|------|
| `src/types/settings.ts` | 1 | ✅ | RuntimeSettings, presets, Zod schemas |
| `src/types/retrieval.ts` | 2 | ✅ | EvidenceObject, RetrievalView, CandidateEvidence |
| `src/types/query.ts` | 3 | ✅ | QueryPlan, SSE events, MetadataFallback, OnlineSearchResult |

### 工具函数

| 文件 | Phase | 状态 | 职责 |
|------|-------|------|------|
| `src/lib/rrf.ts` | 3 | ✅ | Reciprocal Rank Fusion |
| `src/lib/sse.ts` | 4 | ✅ | SSE 流式 helper |
| `src/lib/retry.ts` | — | ✅ | 指数退避重试 (`withRetry`) |
| `src/lib/concurrency.ts` | — | ✅ | 并发控制工具 |

### Benchmark

| 文件 | Phase | 职责 |
|------|-------|------|
| `bench/types.ts` | 7 | 评测类型定义 |
| `bench/dataset.ts` | 7 | OHR-Bench 数据集加载与筛选 |
| `bench/ingest.ts` | 7 | 语料批量导入（独立脚本） |
| `bench/runner.ts` | 7 | 评测主循环（黑盒 HTTP 调用） |
| `bench/report.ts` | 7 | 报告生成 + 终端输出 |
| `bench/realworld/types.ts` | 7 | 评测专用类型（provenance metadata + judge results） |
| `bench/realworld/generate-questions.ts` | 7 | LLM 生成评测问题（正/负样本 + ground truth + 溯源元数据） |
| `bench/realworld/run-trimode.ts` | 7 | 三模式（local/online/hybrid）串行评测 + 跨模式对比 |
| `bench/realworld/judge.ts` | 7 | 多维度 LLM-as-Judge 评判（faithfulness/relevancy/completeness/correctness） |
| `bench/realworld/judge-negatives.ts` | 7 | 负样本拒答质量评估 |

## Phase 文件索引

| Phase | 文件 | 目标 | 状态 |
|-------|------|------|------|
| 1 | [`phase-1-skeleton-db-settings.md`](phase-1-skeleton-db-settings.md) | Git 清理，项目可运行，Settings API 正常，LanceDB 验证通过 | ✅ 完成 |
| 2 | [`phase-2-ingestion.md`](phase-2-ingestion.md) | PDF 导入完整管线跑通 | ✅ 完成 |
| 3 | [`phase-3-local-retrieval.md`](phase-3-local-retrieval.md) | 本地查询返回排序结果 | ✅ 完成 |
| 4 | [`phase-4-query-sse.md`](phase-4-query-sse.md) | 完整查询编排 + SSE 流式推送 | ✅ 完成 |
| 5 | [`phase-5-online-search.md`](phase-5-online-search.md) | 在线搜索模式完整流程 | ✅ 完成 |
| 6 | [`phase-6-answer-generation.md`](phase-6-answer-generation.md) | 流式回答生成（三 Provider 原生 SDK） | ✅ 完成 |
| 7 | [`phase-7-ohr-bench.md`](phase-7-ohr-bench.md) | OHR-Bench 评测框架 + baseline + 真实用例三模式测试 + LLM-as-Judge 多维度评判 | ⬜ 待开始 |

## 风险与缓解

| 风险 | 级别 | 缓解 | 状态 |
|------|------|------|------|
| SSE buffering (Electron) | 低 | 使用 streamSSE() | Phase 4 已验证 |
| better-sqlite3 + Electron rebuild | 低 | 延后到 Electron 分发阶段 | 待验证 |
| vLLM embedding API 兼容性 | 低 | Phase 2 实际调用验证 | ✅ 已验证 |
| LLM 多 Provider 适配 | 中 | Phase 6 三原生 SDK（OpenAI + Anthropic + Gemini） | ✅ 已完成 |
| LanceDB + Node.js 兼容性 | 低 | napi-rs 预编译，Node.js 原生支持 | ✅ 已验证 |

## 关键约束提醒

- **零 `any`**: tsconfig strict + ESLint `@typescript-eslint/no-explicit-any: error`
- **零 fallback**: 服务不可用 = 报错，不降级
- **单文件 ≤ 300 行**: 超过就拆
- **path alias**: 用 `@/`，禁止 `../../`
- **不写单测**: 端到端验证 + OHR-Bench
- **SQLite 同步 API**: 微秒级操作不需要 async
- **不参考 Python 旧实现**: 架构和设计以 `docs/plans/` 文档为唯一权威来源，不从 Python 代码迁移任何模式
- **运行时**: Node.js (tsx) + Electron，**不使用 Bun**
- **包管理器**: **yarn**

## Phase 6 后优化（已完成）

Phase 1–6 全部完成后，进行了以下流水线级优化：

### 动态并发
- 初始 3 worker，stall 检测（15s 无进展）自动增发新 worker，最大 6
- 不杀阻塞 worker，只补充新 worker 处理后续论文
- `lastProgressTime` 追踪进展（成功/失败/跳过都更新）

### Metadata Fallback
- Top-5 排名内失败论文，收集其摘要作为 ephemeral evidence
- 标注 `[Abstract only — full text unavailable]`，`fullTextAvailable: false`
- **不入库**（不写 works/evidenceObjects/retrievalViews），只存入 per-query 的 contexts 表
- 前端可溯源：区分全文证据 vs 摘要证据

### 错误处理加固
- `withRetry` 指数退避重试（API 调用）
- ANN 搜索失败时 warn + 退回 FTS-only
- FTS 空短语防护
- Reranker 空内容过滤
- 跨存储一致性检查（SQLite reset 后清理 LanceDB 孤儿表）

### 代码组织
- `services/` 按功能分子目录：`ingestion/`、`query/`、`online/`
- `providers/` 按功能分子目录：`search/`、`download/`、`ocr/`
- 代码格式化：Prettier + lint-staged pre-commit hook (`.githooks/pre-commit`)
