# TypeScript 重写：实施总计划

> **For agentic workers:** 使用此文档作为导航入口。每个 Phase 有独立文件，包含可执行的 task 列表。Steps 使用 checkbox (`- [ ]`) 语法追踪进度。

**Goal:** 将 Python/FastAPI 后端完整重写为 TypeScript (Bun + Hono + Drizzle + SQLite + LanceDB)，保留全部产品能力，大幅简化基础设施。

**Architecture:** 单进程内嵌存储（SQLite 元数据/FTS5 + LanceDB 向量），Hono 运行时无关 HTTP 层，Bun (开发) / Electron (桌面) 双模式分发。ML 推理全部通过外部 API (vLLM, OCR, LLM)。

**Tech Stack:** Bun, Hono, Drizzle ORM, SQLite (bun:sqlite), LanceDB, Zod, OpenAI SDK

**验证策略:** 不写单元测试。每个 Phase 以端到端验证 + OHR-Bench 基准为准。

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

| 文件 | Phase | 职责 |
|------|-------|------|
| `package.json` | 1 | 依赖、scripts |
| `tsconfig.json` | 1 | strict TS + path alias |
| `eslint.config.ts` | 1 | 最严格规则集 |
| `drizzle.config.ts` | 1 | Drizzle 配置 |
| `src/app.ts` | 1 | Hono app 定义（路由注册） |
| `src/entry-bun.ts` | 1 | Bun 入口 |

### 数据库层

| 文件 | Phase | 职责 |
|------|-------|------|
| `src/db/schema.ts` | 1 | Drizzle 全部表定义 |
| `src/db/client.ts` | 1 | SQLite + LanceDB 连接 |
| `src/db/seed.ts` | 1 | 初始化 + 默认 settings |

### 路由层

| 文件 | Phase | 职责 |
|------|-------|------|
| `src/routes/settings.ts` | 1 | GET/PATCH /api/settings |
| `src/routes/papers.ts` | 2 | GET /api/papers, POST upload |
| `src/routes/queries.ts` | 4 | POST/GET /api/queries, SSE stream |
| `src/routes/media.ts` | 4 | GET /api/media/:id |

### 服务层

| 文件 | Phase | 职责 |
|------|-------|------|
| `src/services/settings.ts` | 1 | 运行时配置 CRUD + presets |
| `src/services/ingestion.ts` | 2 | 导入编排：OCR → 投影 → 视图 → 索引 |
| `src/services/object-projection.ts` | 2 | OCR 结果 → EvidenceObject 分类 |
| `src/services/paper-library.ts` | 2 | 语料管理 + reindex |
| `src/services/query-planner.ts` | 3 | LLM 查询变体生成 |
| `src/services/local-retrieval.ts` | 3 | FTS5 + LanceDB + RRF 融合 |
| `src/services/reranker.ts` | 3 | vLLM rerank 调用 |
| `src/services/candidate-fusion.ts` | 3 | 多信号排序 |
| `src/services/query-executor.ts` | 4 | 顶层查询编排 |
| `src/services/online-search.ts` | 5 | 多 provider 在线搜索编排 |

### Provider 层

| 文件 | Phase | 职责 |
|------|-------|------|
| `src/providers/llm.ts` | 2 | OpenAI SDK wrapper（embed → Phase 2, rerank → Phase 3, chat → Phase 6） |
| `src/providers/paddleocr.ts` | 2 | OCR API 调用 |
| `src/providers/semantic-scholar.ts` | 5 | Semantic Scholar API |
| `src/providers/crossref.ts` | 5 | CrossRef API |
| `src/providers/openalex.ts` | 5 | OpenAlex API |
| `src/providers/unpaywall.ts` | 5 | PDF URL 解析 |

### 类型定义

| 文件 | Phase | 职责 |
|------|-------|------|
| `src/types/settings.ts` | 1 | RuntimeSettings, presets, Zod schemas |
| `src/types/retrieval.ts` | 2 | EvidenceObject, RetrievalView, CandidateEvidence |
| `src/types/query.ts` | 3 | QueryPlan, QueryResult, Context, SSE events |

### 工具函数

| 文件 | Phase | 职责 |
|------|-------|------|
| `src/lib/rrf.ts` | 3 | Reciprocal Rank Fusion |
| `src/lib/sse.ts` | 4 | SSE 流式 helper |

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

| Phase | 文件 | 目标 | 预估 Task 数 |
|-------|------|------|-------------|
| 1 | [`phase-1-skeleton-db-settings.md`](phase-1-skeleton-db-settings.md) | Git 清理，项目可运行，Settings API 正常，LanceDB 验证通过 | 9 |
| 2 | [`phase-2-ingestion.md`](phase-2-ingestion.md) | PDF 导入完整管线跑通 | 7 |
| 3 | [`phase-3-local-retrieval.md`](phase-3-local-retrieval.md) | 本地查询返回排序结果 | 7 |
| 4 | [`phase-4-query-sse.md`](phase-4-query-sse.md) | 完整查询编排 + SSE 流式推送 | 5 |
| 5 | [`phase-5-online-search.md`](phase-5-online-search.md) | 在线搜索模式完整流程 | 6 |
| 6 | [`phase-6-answer-generation.md`](phase-6-answer-generation.md) | 流式回答生成（三 Provider 原生 SDK） | 4 |
| 7 | [`phase-7-ohr-bench.md`](phase-7-ohr-bench.md) | OHR-Bench 评测框架 + baseline + 真实用例三模式测试 + LLM-as-Judge 多维度评判 | 6 |

## 风险与缓解

| 风险 | 级别 | 缓解 | 检查点 |
|------|------|------|--------|
| LanceDB + Bun 兼容性 | 中 | Phase 1 Task 7 早期验证 | Phase 1 结束前 |
| SSE buffering (Electron) | 低 | Phase 4 使用 streamSSE() | Phase 4 结束前 |
| better-sqlite3 + Electron rebuild | 低 | 延后到 Electron 分发阶段 | Phase 4 之后 |
| vLLM embedding API 兼容性 | 低 | Phase 2 实际调用验证 | Phase 2 Task 3 |
| LLM 多 Provider 适配 | 中 | Phase 6 三原生 SDK（OpenAI + Anthropic + Gemini） | Phase 6 Task 1 |

## 关键约束提醒

- **零 `any`**: tsconfig strict + ESLint `@typescript-eslint/no-explicit-any: error`
- **零 fallback**: 服务不可用 = 报错，不降级
- **单文件 ≤ 300 行**: 超过就拆
- **path alias**: 用 `@/`，禁止 `../../`
- **不写单测**: 端到端验证 + OHR-Bench
- **SQLite 同步 API**: 微秒级操作不需要 async
- **不参考 Python 旧实现**: 架构和设计以 `docs/plans/` 文档为唯一权威来源，不从 Python 代码迁移任何模式
