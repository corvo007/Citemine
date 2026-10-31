# Paper-QA UI: TypeScript 轻量级重写方案

> 日期: 2026-03-12
> 状态: 设计中
> 替代: Python/FastAPI 后端 + PG/Qdrant/Redis 基础设施

## 为什么重写

1. **基础设施过重**: PG + Qdrant + Redis 给单用户工具用，运维成本与价值不匹配
2. **代码质量**: Python 版在迭代中累积了大量 `Any`/`SimpleNamespace`/`getattr`，类型系统形同虚设
3. **架构匹配**: 后端是纯 I/O 编排层（所有计算在外部服务），TypeScript 在 I/O 编排 + 类型安全上有结构性优势
4. **paper-qa 已完全移除**: 不再有 Python-specific 的计算依赖

## 设计目标

### 产品目标（不变）

- 提问 → 混合检索（本地 + 在线）→ 多模态证据（文本/表格/图表/图片）→ 流式回答
- Object-First: 检索单元是证据对象，不是论文或文本块
- Coarse → Fine: 粗召回（词法 + 语义 + 查询扩展）→ 精排序（reranker）
- Evidence-First: 证据先出，答案流式跟随，用户不干等
- 可观测: 每个候选的生命周期状态可追踪

### 架构目标（简化）

- **单进程 + 内嵌存储**: Bun 进程（开发）或 Electron（分发）+ SQLite + LanceDB = 全部
- **零外部依赖启动**: 默认用云 API（OpenAI/Gemini），不需要本地 GPU
- **可选本地增强**: 配置 vLLM 后走本地 embedding/rerank
- **双模式分发**: 开发用 Bun 快速迭代，桌面分发用 Electron，业务代码共享
- **每个文件 ≤ 300 行**: 没有 God Class
- **零 `any`**: TypeScript strict 模式，编译时全校验

### 性能目标（不变）

- Local 模式 ≤ 30s（证据先出）
- Online 模式 ≤ 60s（流式进度）
- 支持上千篇论文语料（~50K 证据对象，~150K 检索视图，~50K 向量）

## 技术选型

| 组件 | 选择 | 替代了什么 | 理由 |
|------|------|-----------|------|
| Runtime | **Bun** | Python + uvicorn | 内置 SQLite、快速启动、TS 原生 |
| 框架 | **Hono** | FastAPI | 轻量、类型好、内置 SSE streaming |
| 数据库 | **SQLite** (bun:sqlite) | PostgreSQL | 单文件、零运维、FTS5 内置 |
| 全文搜索 | **SQLite FTS5** | PG tsvector + GIN | 内置 BM25、unicode61 分词 |
| 向量搜索 | **LanceDB** | Qdrant | 内嵌式、IVF-HNSW-SQ、内置过滤、团队维护（YC W22 + $30M） |
| ORM | **Drizzle** | SQLAlchemy | 类型推导、SQL-like、SQLite 支持 |
| LLM | **openai SDK** | LiteLLM | 兼容 vLLM/OpenAI/任何 OpenAI-compatible |
| Schema 验证 | **Zod** | Pydantic | 与 Hono/Drizzle 生态融合 |
| 验证 | **OHR-Bench + 端到端** | pytest 单测 | 基准驱动，不写单元测试 |
| 进度状态 | **内存 Map** | Redis | 进程重启丢失无影响 |

### 基础设施对比

```
之前: PostgreSQL + Qdrant + Redis + vLLM(embed) + vLLM(rerank) = 5 容器
之后: Bun 进程 (内嵌 SQLite + LanceDB) = 1 进程
      + vLLM(embed) + vLLM(rerank) = 可选 2 容器（也可用云 API 替代）
```

## 数据模型

### 四层对象模型（不变）

```
Work (论文)
 └── EvidenceObject (证据对象: text | table | chart | diagram | image)
      └── RetrievalView (检索视图: 同一对象的多种文本表示)
           ├── lexical_text       ← FTS5 词法搜索
           ├── dense_summary      ← embedding → 向量搜索
           ├── caption_text       ← 标题说明
           ├── structure_summary  ← 结构摘要 "Table 1: Columns: X, Y, Z"
           ├── table_row          ← 行级 KV 展开
           └── keywords           ← 关键词
```

### SQLite 表结构

**检索领域:**

```sql
-- 论文元数据
CREATE TABLE works (
  id TEXT PRIMARY KEY,
  file_location TEXT NOT NULL,
  title TEXT,
  doi TEXT,
  authors TEXT,            -- JSON array
  year INTEGER,
  journal TEXT,
  citation_count INTEGER,
  source_quality INTEGER,
  is_retracted INTEGER DEFAULT 0,
  pdf_url TEXT,
  content_hash TEXT,
  source_mode TEXT NOT NULL CHECK(source_mode IN ('local', 'online')),
  created_at TEXT DEFAULT (datetime('now'))
);

-- 证据对象
CREATE TABLE evidence_objects (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  asset_id TEXT,
  object_type TEXT NOT NULL CHECK(object_type IN ('text','table','chart','diagram','image')),
  page_num INTEGER,
  caption TEXT,
  semantic_summary TEXT,
  raw_payload TEXT         -- JSON
);
CREATE INDEX idx_eo_work ON evidence_objects(work_id);
CREATE INDEX idx_eo_type ON evidence_objects(object_type);

-- 检索视图（普通表，与 FTS5 通过触发器同步）
CREATE TABLE retrieval_views (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  object_id TEXT NOT NULL REFERENCES evidence_objects(id) ON DELETE CASCADE,
  asset_id TEXT,
  object_type TEXT,
  view_type TEXT NOT NULL,
  page_num INTEGER,
  content TEXT NOT NULL,
  metadata TEXT             -- JSON
);
CREATE INDEX idx_rv_object ON retrieval_views(object_id);
CREATE INDEX idx_rv_work ON retrieval_views(work_id);
CREATE INDEX idx_rv_type ON retrieval_views(view_type);

-- FTS5 全文搜索索引
CREATE VIRTUAL TABLE retrieval_views_fts USING fts5(
  content,
  tokenize='unicode61',
  content='retrieval_views',
  content_rowid='rowid'
);
-- INSERT/DELETE 触发器同步 retrieval_views → retrieval_views_fts

-- 向量存储 → LanceDB（独立于 SQLite）
-- LanceDB embeddings 表包含: id, vector(float32[1024]), object_id, work_id,
-- view_type, object_type, page_num, caption, source_mode
-- 详见初始设计文档 §4.3
```

**查询结果:**

```sql
CREATE TABLE queries (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  search_mode TEXT NOT NULL CHECK(search_mode IN ('local','online','hybrid')),
  status TEXT NOT NULL DEFAULT 'queued',
  answer TEXT,
  raw_answer TEXT,
  "references" TEXT,
  cost REAL,
  duration REAL,
  timings TEXT,              -- JSON
  candidate_trace TEXT,      -- JSON
  created_at TEXT DEFAULT (datetime('now')),
  completed_at TEXT,
  error_message TEXT
);

CREATE TABLE query_filters (
  query_id TEXT PRIMARY KEY REFERENCES queries(id) ON DELETE CASCADE,
  min_year INTEGER,
  max_year INTEGER,
  min_citation_count INTEGER,
  min_source_quality INTEGER,
  exclude_retracted INTEGER DEFAULT 0
);

CREATE TABLE contexts (
  query_id TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  summary TEXT NOT NULL,
  score INTEGER NOT NULL,
  source_text TEXT,
  doc_title TEXT,
  doc_authors TEXT,          -- JSON
  doc_year INTEGER,
  doc_journal TEXT,
  doc_doi TEXT,
  doc_citation TEXT,
  doc_source_quality INTEGER,
  doc_citation_count INTEGER,
  doc_is_retracted INTEGER,
  PRIMARY KEY (query_id, id)
);

CREATE TABLE media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query_id TEXT NOT NULL,
  context_id TEXT NOT NULL,
  media_index INTEGER NOT NULL,
  media_type TEXT NOT NULL,
  file_path TEXT,
  table_markdown TEXT,
  description TEXT,
  page_num INTEGER,
  UNIQUE(query_id, context_id, media_index)
);

CREATE TABLE settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  payload TEXT NOT NULL DEFAULT '{}',
  reindex_required INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);
```

### 规模估算（1000+ 篇论文）

```
1000 篇 × ~50 objects/篇     = ~50,000 evidence_objects
50,000 × ~3 views/object      = ~150,000 retrieval_views  → FTS5: 毫秒级
50,000 × 1 embedding (1024d)  = ~200 MB 向量             → LanceDB ANN: < 5ms
SQLite 文件                    ≈ 300-500MB
LanceDB 目录                   ≈ 200-300MB
```

## 项目结构

```
paper-qa-ui/
├── src/
│   ├── app.ts                      # Hono app 定义（路由注册，运行时无关）
│   ├── entry-bun.ts                # Bun 入口（开发/CLI）
│   ├── entry-electron.ts           # Electron main process 入口
│   │
│   ├── db/
│   │   ├── schema.ts                # Drizzle schema 定义
│   │   ├── Client.ts                # SQLite 连接（bun:sqlite / better-sqlite3）+ LanceDB
│   │   └── seed.ts                  # 默认 settings + migration
│   │
│   ├── routes/
│   │   ├── queries.ts               # POST/GET /api/queries, SSE
│   │   ├── papers.ts                # GET /api/papers, POST reindex
│   │   ├── Settings.ts              # GET/PATCH /api/settings, presets
│   │   └── media.ts                 # GET /api/media/:id
│   │
│   ├── services/
│   │   ├── query-executor.ts        # 顶层编排 (≤300 行)
│   │   ├── query-planner.ts         # LLM 查询变体生成
│   │   ├── local-retrieval.ts       # FTS5 + LanceDB + RRF
│   │   ├── online-search.ts         # 多 provider 编排
│   │   ├── candidate-fusion.ts      # 多信号排序
│   │   ├── reranker.ts              # vLLM rerank 或启发式
│   │   ├── ingestion.ts             # PDF → OCR → 对象 → 索引
│   │   ├── object-projection.ts     # 提取表格/图表/图片
│   │   ├── paper-library.ts         # 语料管理 + reindex
│   │   └── Settings.ts              # 运行时配置 + presets
│   │
│   ├── providers/                   # 外部 API 隔离层
│   │   ├── llm.ts                   # OpenAI SDK (chat + embed + rerank)
│   │   ├── crossref.ts
│   │   ├── openalex.ts
│   │   ├── semantic-scholar.ts
│   │   ├── unpaywall.ts
│   │   └── paddleocr.ts
│   │
│   ├── types/                       # 共享类型定义
│   │   ├── retrieval.ts             # CandidateEvidence, EvidenceObject 等
│   │   ├── query.ts                 # QueryResult, Context, SSE events
│   │   └── Settings.ts              # RuntimeSettings, presets
│   │
│   └── lib/                         # 纯工具函数
│       ├── sse.ts                   # SSE streaming helper
│       └── rrf.ts                   # Reciprocal Rank Fusion
│
├── bench/                           # OHR-Bench 评测 (TS)
│   ├── runner.ts
│   ├── adapter.ts
│   ├── cases/
│   ├── runs/
│   └── settings-patches/
│
├── tests/
├── data/                            # 论文/媒体本地存储
├── infra/                           # docker-compose (vLLM, 可选)
├── package.json
├── tsconfig.json
└── drizzle.config.ts
```

## Provider 可切换设计

所有外部 AI 服务通过 `providers/llm.ts` 统一封装，使用 OpenAI SDK（兼容所有 OpenAI-format 端点）:

```
默认（零部署）:
  chat:      api.openai.com → gpt-4.1-mini
  embedding: api.openai.com → text-embedding-3-small
  rerank:    启发式（无需外部服务）

本地增强（配置 vLLM）:
  chat:      同上（或切换 provider）
  embedding: localhost:8001 → Qwen3-VL-Embedding-2B
  rerank:    localhost:8002 → Qwen3-Reranker-0.6B

全部通过 PATCH /api/settings 运行时切换，无需重启。
```

## 请求链路

### Local 模式

```
POST /api/queries → 202 + SSE 通道

① Query Planning (LLM ~2s)
   问题 → rewrites + phrases + keywords

② 双路召回 (并行 ~100ms)
   ├─ FTS5: SELECT ... FROM retrieval_views_fts MATCH ? ORDER BY rank
   ├─ LanceDB: embed query → ANN search on embeddings table
   └─ RRF 融合: score = Σ 1/(60 + rank_i)

③ Rerank (~2s)
   top-50 候选 → vLLM /v1/rerank (或启发式)
   → top-K CandidateEvidence[]

④ Evidence 构建
   top-K → Context[] (source_text + media)
   → SSE evidence events

⑤ Answer 生成 (streaming ~10-15s)
   question + contexts → LLM stream
   → SSE answer_delta events → done
```

### Online 模式

```
① Query Planning → provider 专用查询

② 多源搜索 (并行 ~3-5s)
   Promise.all([crossref, openalex, semanticScholar])
   → DOI 去重 → Unpaywall 补 PDF → prefilter top ~10

③ 下载 + Ingestion 流水线 (重叠, ~20-40s)
   download workers (并发 3) ─┬─→ ingestion workers (并发 2)
     ├─ 缓存命中 → 跳过       │     ├─ OCR (PaddleOCR API)
     └─ 下载 PDF ─────────────┘     ├─ Object Projection
                                     ├─ RetrievalView 生成
                                     ├─ Embedding
                                     └─ 写入 SQLite

④⑤⑥ → 同 Local
```

### Hybrid 模式

```
├── Local ①②③ → local_candidates[]
├── Online ①②③ → online_candidates[]
└── Candidate Fusion → 多信号排序 → top-N → Evidence → Answer
```

## 实施阶段

### Phase 1: 项目骨架 + DB + Settings API
- bun init + Hono + Drizzle + SQLite + LanceDB
- db/schema.ts, db/client.ts
- routes/settings.ts (GET/PATCH, presets)
- **早期验证: LanceDB + Bun 兼容性**（napi-rs 官方未显式测试，需在此阶段确认基本读写正常）
- 验证: curl settings API + LanceDB 读写测试

### Phase 2: Ingestion 流水线
- providers/paddleocr.ts, providers/llm.ts (embedding)
- services/object-projection.ts
- services/ingestion.ts
- 验证: 导入 PDF → 查看 SQLite 表数据

### Phase 3: Local 检索
- services/local-retrieval.ts (FTS5 + LanceDB + RRF)
- services/query-planner.ts
- services/reranker.ts, services/candidate-fusion.ts
- 验证: 导入论文 → 查询返回排序结果

### Phase 4: Query 编排 + SSE
- services/query-executor.ts
- routes/queries.ts + lib/sse.ts
- **SSE 约束**: Electron 模式必须用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`（`@hono/node-server` buffering 问题）
- 验证: POST 查询 → SSE 流 → GET 结果

### Phase 5: Online 搜索
- providers/crossref.ts, openalex.ts, semantic-scholar.ts, unpaywall.ts
- services/online-search.ts
- query-executor 集成 online + hybrid
- 验证: online 模式完整流程

### Phase 6: Answer 生成
- providers/llm.ts 补充 streaming chat
- 验证: 完整 query → evidence → streaming answer

### Phase 7: OHR-Bench 迁移
- bench/runner.ts + bench/adapter.ts
- 验证: 跑 OHR-50，对比 Python 版结果

## 设计原则

1. **每个文件 ≤ 300 行** — 超过就拆，没有 God Class
2. **零 `any`** — tsconfig strict, noImplicitAny
3. **types/ 是合约** — 所有服务间传递的数据结构在 types/ 定义，编译器全程校验
4. **providers/ 隔离外部** — 换 API 只改 provider，不动 service 逻辑
5. **SQLite 同步 API** — 微秒级本地操作不需要 async，真正的 async 留给 HTTP 调用
6. **渐进增强** — 默认云 API 零部署启动，本地 vLLM 按需加
