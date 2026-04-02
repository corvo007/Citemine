# 初始设计文档：学术多模态证据搜索引擎

> 日期：2026-03-12
> 状态：设计阶段
> 目的：梳理产品目标、设计理念、技术选型，以及与 PaperQA 的关系

---

## 1. 产品定位

**一句话定义**：面向研究者的学术多模态证据搜索引擎。

用户的核心需求不是"问答"，而是**找到证据**。当研究者提出一个问题时，他们需要的是：
- 从自己的文献库（Zotero 等）中快速定位相关的文本段落、表格、图表、公式
- 在线补充本地没有的文献
- 看到每条证据的出处（论文、页码、上下文）
- 最后才是一个基于证据的综合回答

这不是通用 RAG 平台，不是 ChatPDF，也不是论文摘要工具。与 NotebookLM、Elicit、SciSpace 等产品的区别在于：**检索单元是证据对象（evidence object），不是论文或文本块**。

## 2. 设计目标

### 2.1 核心目标

| 目标 | 说明 |
|------|------|
| 证据优先 | 证据对象必须在回答生成之前就呈现给用户，不能被回答阻塞 |
| 对象级检索 | 检索粒度是 evidence object（文本段、表格、图表、公式），不是 paper 或 chunk |
| 高召回率 | 宁可多召回再精排，不能漏掉关键证据。多路召回 + RRF 融合 |
| 可观测 | 每个检索阶段的耗时、候选数量、得分分布都可追踪 |
| 单机可运行 | 目标用户是研究者个人，不需要分布式部署 |

### 2.2 性能 SLO

| 指标 | 目标 |
|------|------|
| 首条证据到达时间 | < 5s (p95) |
| 本地检索完成 | ≤ 30s (p95) |
| 在线检索完成 | ≤ 60s (p95) |
| 回答流式输出 | 首 token < 2s after evidence ready |

### 2.3 非目标

- 不做通用 RAG 平台（不支持任意文档格式、任意领域）
- 不做多用户 SaaS（单用户单实例）
- 不做论文写作助手（不生成论文段落）
- 不追求千万级文档规模（目标 1000-5000 篇论文，~50K 证据对象）

## 3. 设计理念

### 3.1 对象优先（Object-First）

传统 RAG 的检索单元是"文本块"（chunk）——把 PDF 按固定长度切分，丢进向量库。这对学术论文是灾难性的：一张表格被切成两半，一个图表的 caption 和图本身分属不同 chunk，公式和上下文脱节。

我们的做法是**先识别对象，再建立检索视图**：

```
Work（论文）
  └─ EvidenceObject（文本段 / 表格 / 图表 / 公式 / 图片）
       └─ RetrievalView（该对象的多种可检索表示）
            └─ CandidateEvidence（一次查询中该视图的匹配结果）
```

一个 TABLE 类型的 EvidenceObject 可能有这些 RetrievalView：
- `lexical_text`：表格的纯文本表示，用于全文检索
- `dense_summary`：LLM 生成的表格摘要，用于语义检索
- `table_row`：逐行投影（"caption + header:value"），用于值级别召回
- `caption_text`：表格标题，用于标题级检索
- `keywords`：关键词，用于精确匹配

这样同一个表格可以通过多种路径被召回，大幅提升召回率。

### 3.2 证据先于回答（Evidence-First UX）

用户发起查询后的体验应该是：
1. **立即**看到系统在搜索（状态反馈）
2. **几秒内**开始看到候选证据对象浮现
3. 证据持续补充，用户可以提前浏览
4. 回答基于已收集的证据**流式生成**，每个 token 实时推送
5. 回答中引用的证据可以点击跳转到原文

关键约束：**回答生成永远不能阻塞证据展示**。即使 LLM 还没开始生成回答，用户已经能看到并交互证据。

### 3.3 高召回 > 高精度（Recall-First）

学术搜索的代价不对称：漏掉一条关键证据的代价远大于多看几条无关结果。因此：
- 多路召回：词法检索（FTS）+ 密集向量检索（ANN）并行
- 多查询扩展：一个用户问题扩展为多个检索变体
- RRF 融合：`score = Σ 1/(K + rank)`，K=60，跨策略跨变体求和
- 精排兜底：reranker 在融合后做最终排序

### 3.4 粗筛到精排（Coarse-to-Fine）

完整的检索流水线：

```
用户问题
  → 多查询扩展（LLM 生成 2-3 个检索变体）
  → 双路召回（FTS + ANN 并行）
  → RRF 融合（合并排序）
  → Reranker 精排（交叉编码器打分）
  → Top-K 证据对象
  → 流式回答生成（引用证据）
```

### 3.5 图表检索策略：从文本代理到多模态嵌入

学术论文中的图表（折线图、柱状图、流程图、示意图、实验结果图等）与表格不同——它们的信息主要编码在**视觉**中，无法通过 OCR 提取为结构化文本。这类对象的检索需要分层策略：

**Level 1：文本代理检索（高 ROI，当前主路径）**

大多数学术图表都有 caption（"Figure 3: Comparison of..."）和上下文引用文本（"As shown in Fig. 3, ..."）。利用这些文本作为图表的"代理"进行检索：

```
Chart/Diagram EvidenceObject
  ├─ caption_text view     → "Figure 3: Comparison of model accuracy on MMLU"
  ├─ context_window view   → 图表前后 1-2 段的引用文本
  └─ keywords view         → 从 caption + context 提取的关键词
```

这些文本视图进入标准的 FTS + 向量双路召回管线，不需要额外模型。对于"哪个模型在 MMLU 上表现最好"这类问题，caption 和上下文文本通常足以召回正确的图表。

ROI 评估（来自 ROI 报告）：Level 1 覆盖了大部分学术图表检索场景，因为研究者的问题通常与 caption/上下文中的术语高度重叠。

**Level 2：多模态嵌入检索（中等 ROI，计划路径）**

当文本代理不够时——比如用户问"哪篇论文有 U 形曲线的训练损失图"，caption 里不会写"U 形曲线"——需要让模型"看到"图表本身：

```
Chart/Diagram EvidenceObject
  ├─ (Level 1 的所有文本视图)
  └─ visual_embedding view → 图片 + caption 一起送入多模态 embedding 模型
                              → 生成一个向量，存入向量索引
```

多模态 embedding 模型（如 Qwen3-VL-Embedding-2B）可以同时接受图片和文本输入，将它们映射到同一个向量空间。这意味着：
- 文本 query "U-shaped training loss curve" 可以与一张实际的 U 形损失曲线图匹配
- 图片 + caption 的联合嵌入比纯 caption 嵌入包含更多信息

检索时，用户的文本 query 被 embed 后，同时搜索文本向量和视觉向量，通过 RRF 融合排序。

**Level 3：视觉问答验证（低 ROI，暂不实现）**

对召回的图表用 VLM（视觉语言模型）做二次验证："这张图是否包含用户问的信息？"。代价高（每个候选一次 VLM 调用），且 Level 1+2 的召回通常已经足够。

**实际检索流程中图表的位置：**

```
用户问题
  → 多查询扩展
  → 双路召回
  │   ├─ FTS: 匹配 caption_text / context_window / keywords（Level 1）
  │   ├─ ANN 文本向量: 匹配 dense_summary / caption_text 的嵌入（Level 1）
  │   └─ ANN 视觉向量: 匹配 visual_embedding 的嵌入（Level 2，需多模态模型）
  │
  → RRF 融合（文本候选和视觉候选统一排序）
  → Reranker 精排
  → Top-K 证据对象（文本段、表格、图表混合排列）
```

**当前决策：先做 Level 1，Level 2 作为可选增强**

- Level 1 不需要额外模型，零成本，覆盖大部分场景
- Level 2 需要多模态 embedding 模型（Qwen3-VL-Embedding-2B），在配置了 vLLM 的环境下启用
- 默认用云 API 时只有 Level 1；配置本地 vLLM 后自动启用 Level 2
- 是否值得投入 Level 2 需要在 OHR-Bench 上用图表类题目验证

## 4. 三种搜索模式

| 模式 | 数据源 | 延迟目标 | 场景 |
|------|--------|----------|------|
| Local | 用户已导入的本地文献库 | ≤ 30s | 日常查询，已有文献足够 |
| Online | Semantic Scholar / Crossref / Unpaywall 等 | ≤ 60s | 本地文献不足，需要补充 |
| Hybrid | Local + Online 候选合并 | ≤ 60s | 最全面的搜索 |

Online 搜索的候选文献经历完整的生命周期：`discovered → fetched → parsed → indexed → ranked → selected`（或 `failed`）。与本地候选使用相同的 CandidateEvidence schema，在 RRF 融合阶段统一排序。

## 4.1 请求链路

### Local 模式

```
POST /api/queries → 202 + SSE 通道

① Query Planning (LLM ~2s)
   用户问题 → rewrites + phrases + keywords（多查询变体）

② 双路召回 (并行 ~100ms)
   ├─ 词法: FTS5 BM25 全文检索
   ├─ 语义: embed query → ANN 向量近邻搜索
   └─ RRF 融合: score = Σ 1/(60 + rank_i)

③ Rerank (~2s)
   top-50 候选 → reranker 交叉编码器打分
   → top-K CandidateEvidence[]

④ Evidence 构建
   top-K → Context[] (source_text + media)
   → SSE evidence events（证据立即推送给前端）

⑤ Answer 生成 (streaming ~10-15s)
   question + contexts → LLM stream
   → SSE answer_delta events → done
```

### Online 模式

```
① Query Planning → 生成 provider 专用查询

② 多源搜索 (并行 ~3-5s)
   Promise.all([Crossref, OpenAlex, Semantic Scholar])
   → DOI 去重 → Unpaywall 补 PDF URL → 预筛 top ~10

③ 下载 + Ingestion 流水线 (流水重叠, ~20-40s)
   download workers (并发 3) ─┬─→ ingestion workers (并发 2)
     ├─ 缓存命中 → 跳过       │     ├─ OCR (PaddleOCR)
     └─ 下载 PDF ─────────────┘     ├─ Object Projection
                                     ├─ RetrievalView 生成
                                     ├─ Embedding
                                     └─ 写入数据库

④⑤⑥ → 同 Local 模式（双路召回 → Rerank → Evidence → Answer）
```

### Hybrid 模式

```
├── Local ①②③ → local_candidates[]
├── Online ①②③ → online_candidates[]
└── Candidate Fusion → 多信号排序 → top-N → Evidence → Answer
```

## 4.2 流水线架构：模块化 + 异步重叠

上面的请求链路是逻辑顺序。实际执行时，各阶段是**独立模块**，通过类型化的输入输出连接，能并行的并行，能重叠的重叠。

### 模块边界

每个阶段是一个独立函数/模块，输入输出通过 TypeScript 类型定义：

```
┌─────────────┐     ┌──────────────────┐     ┌────────────┐
│ QueryPlanner │────→│ LexicalRetriever │──┐  │            │
│              │     └──────────────────┘  ├─→│  RRFFuser  │
│  question    │     ┌──────────────────┐  │  │            │
│  → QueryPlan │────→│  DenseRetriever  │──┘  └─────┬──────┘
└─────────────┘     └──────────────────┘          │
                                                   ▼
                                           ┌──────────────┐
                                           │   Reranker    │
                                           │ top-50 → top-K│
                                           └──────┬───────┘
                                                   │
                                    ┌──────────────┼──────────────┐
                                    ▼              ▼              │
                             ┌────────────┐ ┌────────────────┐   │
                             │ Evidence   │ │ AnswerGenerator │   │
                             │ Builder    │ │ (streaming)     │   │
                             └─────┬──────┘ └───────┬────────┘   │
                                   │ SSE evidence    │ SSE answer_delta
                                   ▼                 ▼
                                      前端渲染
```

各模块的签名（伪代码）：

```typescript
// 每个模块是纯函数或单职责函数，不互相依赖内部状态
QueryPlanner:      (question: string) → QueryPlan
LexicalRetriever:  (plan: QueryPlan) → CandidateEvidence[]
DenseRetriever:    (plan: QueryPlan) → CandidateEvidence[]
RRFFuser:          (candidates: CandidateEvidence[][]) → CandidateEvidence[]
Reranker:          (candidates: CandidateEvidence[], query: string) → CandidateEvidence[]
EvidenceBuilder:   (candidates: CandidateEvidence[]) → Context[]
AnswerGenerator:   (question: string, contexts: Context[]) → AsyncGenerator<string>
```

### 并行与重叠

**Local 模式的并行点：**

```
时间轴 →

①  QueryPlanner ──────┐
                       ├── 串行（planning 的结果是后续的输入）
②  FTS ─────────┐     │
   ANN ─────────┤ 并行 │  ← Promise.all([fts(plan), ann(plan)])
                └──┬──┘
③  RRF + Rerank ───┤
                    │
④  Evidence ────────┤ 并行  ← evidence 推送不等 answer
⑤  Answer stream ──┘       ← answer 在 evidence 之后开始流式输出
```

**Online 模式的流水线重叠：**

Online 的关键是下载→解析→索引不是 batch，而是**逐篇流水**。第一篇下载完就开始解析，不等所有论文都下完：

```
时间轴 →

搜索:   [Crossref + S2 + OpenAlex]  (并行)
         │
         ▼ 候选论文列表
下载:   paper1 ──→ paper2 ──→ paper3
解析:        paper1 ──→ paper2 ──→ paper3     ← 重叠，不等所有下载完
索引:             paper1 ──→ paper2 ──→ paper3 ← 逐篇写入 SQLite + 嵌入
                                      │
                                      ▼ 所有索引完成
召回:                                 [FTS + ANN]
                                      ...同 Local
```

实现方式：`for await (const paper of downloadStream)` —— 下载产出一个 AsyncGenerator，解析消费它，索引再消费解析的产出。不需要消息队列，TypeScript 的 async iteration 原生支持这种流水线。

### 可插拔：通过 Provider 层隔离

不做插件系统或抽象工厂。可插拔性通过 `providers/` 目录实现——每个外部服务一个模块：

```
providers/
  ├── llm.ts           # OpenAI SDK → 统一 chat/embed/rerank
  ├── crossref.ts      # Crossref API
  ├── semantic-scholar.ts
  ├── unpaywall.ts
  └── ocr.ts            # OCR 服务（当前 PaddleOCR，未来可加 MinerU、Docling）
```

换 embedding 模型？改 `llm.ts` 里的 endpoint 配置。换 OCR 服务？在 `ocr.ts` 里切换实现。Service 层不感知具体 provider。

### 运行时配置（在线切换）

外部服务的 endpoint 必须支持**运行时在线切换**，不需要重启进程。用户可能需要：
- 切换 LLM provider（OpenAI → Gemini → Claude）或调整模型（gpt-4.1-mini → gemini-2.5-flash）
- 更换 embedding 服务地址（本地 vLLM → 云 API）
- 更换 reranker 服务地址
- 切换 OCR 服务

配置模型：

```typescript
// 存在 SQLite settings 表里，通过 API 读写
interface RuntimeSettings {
  llm: {
    provider: "openai" | "anthropic" | "gemini";
    base_url: string;
    api_key: string;       // API 返回时 redact
    model: string;
  };
  embedding: {
    base_url: string;      // vLLM endpoint
    api_key?: string;
    model: string;
  };
  reranker: {
    base_url: string;      // vLLM endpoint
    api_key?: string;
    model: string;
    top_n: number;         // rerank 后保留多少候选
  };
  ocr: {
    base_url: string;      // OCR 服务 endpoint
  };
}
```

API：
- `GET /api/settings` — 读取当前配置（secrets redacted）
- `PATCH /api/settings` — 部分更新，立即生效，下次查询使用新配置

实现方式：每次查询执行时从 settings 表读取最新配置，传给 provider 函数。不缓存配置对象，不做单例——SQLite 读取是微秒级的，没必要加缓存层。

### 不做的事

- 不引入 pipeline 框架（RxJS、Highland 等）——async/await + AsyncGenerator 够用
- 不做通用插件注册机制——模块直接 import，编译时绑定
- 不做配置热加载/watch 机制——每次查询时读最新值就够了

## 4.3 数据模型

### 四层对象模型

```
Work（论文）
 │  id, file_location, title, doi, authors, year,
 │  journal, citation_count, source_quality, is_retracted,
 │  source_mode (local | online), content_hash
 │
 └── EvidenceObject（证据对象）
      │  id, work_id, object_type (text | table | chart | diagram | image),
      │  page_num, caption, semantic_summary, raw_payload (JSON)
      │
      └── RetrievalView（检索视图）
           │  id, object_id, view_type, content, metadata (JSON)
           │
           │  view_type 枚举：
           │  ├─ lexical_text     — 纯文本，FTS 索引
           │  ├─ dense_summary    — LLM 摘要，向量索引
           │  ├─ caption_text     — 标题/说明
           │  ├─ structure_summary — 结构描述 "Table 1: Columns: X, Y, Z"
           │  ├─ table_row        — 行级 KV 展开 "caption + header:value"
           │  ├─ keywords         — 关键词
           │  └─ visual_embedding — 图片+文本联合嵌入（Level 2）
           │
           └── CandidateEvidence（一次查询中的匹配结果）
                query_id, view_id, object_id, work_id,
                retrieval_strategy (fts | ann | visual),
                rank, rrf_score, rerank_score,
                readiness_state (discovered → fetched → parsed → indexed → ranked → selected | failed)
```

Work 是 provenance（出处），EvidenceObject 是检索单元，RetrievalView 是同一对象的多种可搜索表示，CandidateEvidence 是一次查询中某个视图的匹配记录。

### 关键关系

- 一篇论文 ~50 个 EvidenceObject
- 一个 EvidenceObject ~3 个 RetrievalView（text 类型少，table 类型多）
- CandidateEvidence 是运行时产物，每次查询独立生成，查询结束后持久化用于 tracing

### SQLite 表结构设计

#### 实体关系总览

```
                          ┌── SQLite ──────────────────────────────────────────────┐
                          │                                                        │
works ──1:N──→ evidence_objects ──1:N──→ retrieval_views ──trigger──→ retrieval_views_fts
  │                  │                                                             │
  │                  │                                                             │
  │                  └───────────────────────────────────────────┐                 │
  │                                                              │                 │
  └──────────────────────────────────────────┐                   │                 │
                                              ▼                   ▼                 │
queries ──1:1──→ query_filters          contexts ──1:N──→ media                    │
                                                                                    │
                          └────────────────────────────────────────────────────────┘
                          ┌── LanceDB ─────────────────────────────────────────────┐
                          │                                                        │
                          │  embeddings 表 (vector + object_id + work_id + ...)   │
                          │  通过 object_id / work_id 与 SQLite 表逻辑关联        │
                          │                                                        │
                          └────────────────────────────────────────────────────────┘
```

外键级联规则（SQLite 内部）：
- `works` 删除 → CASCADE 删除其下所有 `evidence_objects`
- `evidence_objects` 删除 → CASCADE 删除其下所有 `retrieval_views`
- `retrieval_views` 删除 → 触发器自动清理 `retrieval_views_fts` 对应条目
- `queries` 删除 → CASCADE 删除 `query_filters`、`contexts`
- `contexts` 不做级联删除 `media`（media 文件需要单独清理）

跨存储一致性（SQLite ↔ LanceDB）：
- 删除论文时，应用层负责同时删除 LanceDB 中对应的向量记录（通过 `work_id` 过滤）
- 没有跨存储的外键约束，一致性由应用代码保证
- 重建索引时可以直接清空 LanceDB 表重新导入

#### 检索领域表

**works — 论文元数据**

```sql
CREATE TABLE works (
  id           TEXT PRIMARY KEY,          -- ULID 或 nanoid
  file_location TEXT NOT NULL,            -- PDF 在 data/papers/ 下的相对路径
  title        TEXT,
  doi          TEXT,
  authors      TEXT,                      -- JSON array: ["Author A", "Author B"]
  year         INTEGER,
  journal      TEXT,
  citation_count INTEGER,
  source_quality INTEGER,                 -- 来源质量评分（期刊影响因子等）
  is_retracted INTEGER DEFAULT 0,         -- 0=正常, 1=已撤稿
  pdf_url      TEXT,                      -- 原始下载 URL（在线模式）
  content_hash TEXT,                      -- PDF 文件的 SHA-256，用于去重和增量导入
  source_mode  TEXT NOT NULL CHECK(source_mode IN ('local', 'online')),
  created_at   TEXT DEFAULT (datetime('now'))
);

-- 通过 DOI 去重（在线搜索时多源可能返回同一论文）
CREATE UNIQUE INDEX idx_works_doi ON works(doi) WHERE doi IS NOT NULL;
-- 通过 content_hash 去重（本地导入时同一 PDF 不重复处理）
CREATE UNIQUE INDEX idx_works_hash ON works(content_hash) WHERE content_hash IS NOT NULL;
-- 元数据筛选：按年份、引用数过滤
CREATE INDEX idx_works_year ON works(year);
CREATE INDEX idx_works_citations ON works(citation_count);
```

**evidence_objects — 证据对象**

```sql
CREATE TABLE evidence_objects (
  id               TEXT PRIMARY KEY,      -- ULID
  work_id          TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  object_type      TEXT NOT NULL CHECK(object_type IN ('text','table','chart','diagram','image')),
  page_num         INTEGER,               -- PDF 中的页码（从 1 开始）
  caption          TEXT,                   -- 标题/说明文字
  semantic_summary TEXT,                   -- LLM 生成的语义摘要
  raw_payload      TEXT                   -- JSON，原始内容（表格的 HTML/Markdown、文本段落等）
);

-- 按论文查找所有证据对象（ingestion 和展示时用）
CREATE INDEX idx_eo_work ON evidence_objects(work_id);
-- 按类型筛选（如只看 table 类型）
CREATE INDEX idx_eo_type ON evidence_objects(object_type);
-- 按论文 + 页码定位（跳转到原文时用）
CREATE INDEX idx_eo_work_page ON evidence_objects(work_id, page_num);
```

**retrieval_views — 检索视图（FTS5 的 content source）**

```sql
CREATE TABLE retrieval_views (
  id          TEXT PRIMARY KEY,           -- ULID
  work_id     TEXT NOT NULL,              -- 冗余存储，避免检索时 JOIN evidence_objects 再 JOIN works
  object_id   TEXT NOT NULL REFERENCES evidence_objects(id) ON DELETE CASCADE,
  object_type TEXT,                       -- 冗余存储（text/table/chart/...），用于检索结果过滤
  view_type   TEXT NOT NULL,              -- lexical_text | dense_summary | caption_text |
                                          -- structure_summary | table_row | keywords | visual_embedding
  page_num    INTEGER,                    -- 冗余存储，用于结果展示
  content     TEXT NOT NULL,              -- 可搜索文本内容（FTS5 索引此字段）
  metadata    TEXT                        -- JSON，视图特有的元信息
);

-- 根据 object 找其所有视图
CREATE INDEX idx_rv_object ON retrieval_views(object_id);
-- 根据论文找其所有视图（删除论文时清理用）
CREATE INDEX idx_rv_work ON retrieval_views(work_id);
-- 根据视图类型筛选（如只搜索 table_row 视图）
CREATE INDEX idx_rv_type ON retrieval_views(view_type);
```

冗余字段说明：`work_id`、`object_type`、`page_num` 从 `evidence_objects` 冗余存储到 `retrieval_views`。原因是检索结果需要直接展示这些信息，如果每次都 JOIN 两层（`retrieval_views → evidence_objects → works`），在万级结果集上会有不必要的开销。写入时多写几个字段，换来读取时零 JOIN。

**retrieval_views_fts — FTS5 全文索引**

```sql
-- External content FTS5 表：不存储原文，只存储倒排索引
-- content= 指向 retrieval_views 表，content_rowid= 指定 rowid 来源
CREATE VIRTUAL TABLE retrieval_views_fts USING fts5(
  content,                                -- 索引 retrieval_views.content 字段
  tokenize='unicode61',                   -- Unicode 分词器，保留专有名词原始形式
  content='retrieval_views',
  content_rowid='rowid'
);
```

FTS5 同步触发器 — 保证 `retrieval_views` 和 `retrieval_views_fts` 数据一致：

```sql
-- INSERT 触发器：新增检索视图时同步到 FTS
CREATE TRIGGER rv_fts_insert AFTER INSERT ON retrieval_views BEGIN
  INSERT INTO retrieval_views_fts(rowid, content)
  VALUES (new.rowid, new.content);
END;

-- DELETE 触发器：删除检索视图时从 FTS 移除
CREATE TRIGGER rv_fts_delete AFTER DELETE ON retrieval_views BEGIN
  INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content)
  VALUES ('delete', old.rowid, old.content);
END;

-- UPDATE 触发器：更新时先删旧值再插新值
CREATE TRIGGER rv_fts_update AFTER UPDATE ON retrieval_views BEGIN
  INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content)
  VALUES ('delete', old.rowid, old.content);
  INSERT INTO retrieval_views_fts(rowid, content)
  VALUES (new.rowid, new.content);
END;
```

注意：FTS5 的 `content=` 模式下，删除操作使用特殊语法 `INSERT INTO fts_table(fts_table, rowid, content) VALUES('delete', ...)` 而不是 `DELETE FROM`。这是 FTS5 的 API 设计。

**向量存储 — LanceDB（独立于 SQLite）**

向量不存在 SQLite 中，而是存在 LanceDB 里。LanceDB 是内嵌式向量数据库（无服务器进程），使用 Lance 列式格式存储，支持 IVF-HNSW-SQ 等 ANN 索引。

```typescript
// LanceDB 表 schema（Arrow 类型）
interface EmbeddingRecord {
  id: string;              // 与 retrieval_views.id 或 evidence_objects.id 对应
  vector: Float32Array;    // 1024 维向量（Qwen3-VL-Embedding-2B 输出）
  object_id: string;       // 关联的 evidence_object
  work_id: string;         // 关联的论文
  view_type: string;       // dense_summary | visual_embedding | caption_text
  object_type: string;     // text | table | chart | diagram | image
  page_num: number;        // PDF 页码
  caption: string;         // 对象标题/说明
  source_mode: string;     // local | online
}
```

```typescript
// 创建向量表
import * as lancedb from "@lancedb/lancedb";

const db = await lancedb.connect("data/lancedb");
const table = await db.createTable("embeddings", initialData);

// 创建 ANN 索引（50K+ 向量时推荐）
await table.createIndex("vector", {
  config: lancedb.Index.hnswSq(),  // HNSW + Scalar Quantization
});

// 创建标量索引（加速过滤）
await table.createIndex("object_type", { config: lancedb.Index.bitmap() });
await table.createIndex("work_id", { config: lancedb.Index.btree() });
```

向量检索流程：
1. 用户 query → embedding 服务 → query vector
2. `table.search(queryVector).where("source_mode = 'local'").limit(50).toArray()`
3. LanceDB 返回带元数据的完整记录，无需二次 JOIN
4. 与 FTS5 结果通过 RRF 融合

相比 sqlite-vec 的优势：
- **ANN 索引**：HNSW-SQ 在 100K 向量上 < 5ms，sqlite-vec 暴力扫描需要 75ms
- **内置过滤**：`WHERE object_type = 'table'` 在向量搜索中直接生效
- **元数据同表存储**：不需要 sqlite-vec 的双表 hack（虚拟表 + 元数据表）
- **成熟度**：YC W22 + $30M 融资，团队维护；sqlite-vec 是单人 alpha 项目

#### 查询结果表

**queries — 查询记录**

```sql
CREATE TABLE queries (
  id             TEXT PRIMARY KEY,        -- ULID
  question       TEXT NOT NULL,           -- 用户原始问题
  search_mode    TEXT NOT NULL CHECK(search_mode IN ('local','online','hybrid')),
  status         TEXT NOT NULL DEFAULT 'queued',  -- queued → searching → answering → done | error
  answer         TEXT,                    -- 最终回答（Markdown 格式）
  raw_answer     TEXT,                    -- LLM 原始输出（未格式化）
  "references"   TEXT,                    -- JSON array: 引用列表
  cost           REAL,                    -- LLM API 调用费用（美元）
  duration       REAL,                    -- 总耗时（秒）
  timings        TEXT,                    -- JSON: 各阶段耗时 { planning: 1.2, retrieval: 0.3, ... }
  candidate_trace TEXT,                   -- JSON: 候选生命周期追踪
  created_at     TEXT DEFAULT (datetime('now')),
  completed_at   TEXT,
  error_message  TEXT                     -- status=error 时的错误信息
);

CREATE INDEX idx_queries_status ON queries(status);
CREATE INDEX idx_queries_created ON queries(created_at);
```

**query_filters — 查询筛选条件**

```sql
CREATE TABLE query_filters (
  query_id             TEXT PRIMARY KEY REFERENCES queries(id) ON DELETE CASCADE,
  min_year             INTEGER,
  max_year             INTEGER,
  min_citation_count   INTEGER,
  min_source_quality   INTEGER,
  exclude_retracted    INTEGER DEFAULT 0  -- 0=不排除, 1=排除已撤稿
);
```

与 `queries` 是 1:1 关系。独立成表是因为不是每个查询都有过滤条件，避免 `queries` 表列膨胀。

**contexts — 证据上下文（查询结果中的每条证据）**

```sql
CREATE TABLE contexts (
  query_id           TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
  id                 TEXT NOT NULL,        -- context ID（对应 SSE evidence 事件的 context_id）
  summary            TEXT NOT NULL,        -- 证据摘要
  score              INTEGER NOT NULL,     -- 最终排序得分
  source_text        TEXT,                 -- 原始文本片段
  -- 以下字段冗余存储论文元数据，避免前端展示时 JOIN
  doc_title          TEXT,
  doc_authors        TEXT,                 -- JSON array
  doc_year           INTEGER,
  doc_journal        TEXT,
  doc_doi            TEXT,
  doc_citation       TEXT,                 -- 格式化引用文本
  doc_source_quality INTEGER,
  doc_citation_count INTEGER,
  doc_is_retracted   INTEGER,
  PRIMARY KEY (query_id, id)
);

CREATE INDEX idx_contexts_query ON contexts(query_id);
```

冗余存储论文元数据的原因：查询结果是快照。论文元数据可能后续被更新（比如引用数增长），但查询结果应该反映查询时的状态。同时避免展示历史查询结果时需要 JOIN `works` 表。

**media — 证据关联的多媒体附件**

```sql
CREATE TABLE media (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  query_id       TEXT NOT NULL,
  context_id     TEXT NOT NULL,
  media_index    INTEGER NOT NULL,        -- 同一 context 下的排序序号
  media_type     TEXT NOT NULL,           -- image | table | chart
  file_path      TEXT,                    -- 图片文件路径（相对于 data/media/）
  table_markdown TEXT,                    -- 表格的 Markdown 渲染（media_type=table 时）
  description    TEXT,                    -- 图片描述或表格说明
  page_num       INTEGER,                -- 原文页码
  UNIQUE(query_id, context_id, media_index)
);

CREATE INDEX idx_media_query ON media(query_id, context_id);
```

**settings — 运行时配置**

```sql
CREATE TABLE settings (
  id               INTEGER PRIMARY KEY DEFAULT 1,  -- 单行表，永远只有 id=1
  payload          TEXT NOT NULL DEFAULT '{}',      -- JSON: RuntimeSettings 完整配置
  reindex_required INTEGER DEFAULT 0,              -- 1=embedding 配置变更，需要重建索引
  updated_at       TEXT DEFAULT (datetime('now'))
);
```

单行设计：settings 表只有一行（`id=1`），每次读取 `SELECT payload FROM settings WHERE id = 1`。用 JSON 存储完整的 `RuntimeSettings` 对象，通过 Zod 在应用层校验。这比把每个设置项做成列更灵活——新增配置项不需要 ALTER TABLE。

`reindex_required` 标志：当 embedding 模型或参数变更时置 1，提示用户需要重建向量索引（因为不同模型的向量不在同一空间）。

#### 索引策略总结

| 索引 | 类型 | 用途 |
|------|------|------|
| `idx_works_doi` | UNIQUE B-tree | DOI 去重 |
| `idx_works_hash` | UNIQUE B-tree | content_hash 去重 |
| `idx_works_year` | B-tree | 年份筛选 |
| `idx_works_citations` | B-tree | 引用数筛选 |
| `idx_eo_work` | B-tree | 按论文查证据对象 |
| `idx_eo_type` | B-tree | 按类型筛选证据对象 |
| `idx_eo_work_page` | 复合 B-tree | 按论文+页码定位 |
| `idx_rv_object` | B-tree | 按对象查检索视图 |
| `idx_rv_work` | B-tree | 按论文查检索视图 |
| `idx_rv_type` | B-tree | 按视图类型筛选 |
| `retrieval_views_fts` | FTS5 倒排索引 | BM25 全文检索 |
| LanceDB `embeddings` | HNSW-SQ (LanceDB) | ANN 向量近邻搜索 |
| LanceDB `object_type` | Bitmap (LanceDB) | 向量搜索时按类型过滤 |
| LanceDB `work_id` | B-tree (LanceDB) | 向量搜索时按论文过滤 |
| `idx_contexts_query` | B-tree | 按查询查证据上下文 |
| `idx_media_query` | 复合 B-tree | 按查询+上下文查附件 |

#### 规模估算

```
1000 篇论文 × ~50 objects/篇     ≈  50,000 evidence_objects
50,000 × ~3 views/object          ≈ 150,000 retrieval_views    → FTS5 查询: < 10ms
50,000 × 1 embedding (1024d)     ≈ 200 MB 向量数据            → LanceDB ANN: < 5ms (HNSW-SQ)
FTS5 倒排索引                    ≈ 50-100 MB
B-tree 索引                      ≈ 20-50 MB
──────────────────────────────────────────────────────────────
SQLite 文件大小                   ≈ 300-500 MB
LanceDB 目录大小                  ≈ 200-300 MB
合计                              ≈ 500 MB - 800 MB
```

数据分布在两个存储中：SQLite（元数据 + FTS5 + 查询历史）和 LanceDB（向量 + 元数据副本）。备份 = 复制整个 `data/` 目录。

## 4.4 Ingestion 流程（论文导入）

论文进入系统有三条路径，但 ingestion 管线是统一的：

```
入口：
  ├─ 本地上传：用户通过 UI 上传 PDF
  ├─ Zotero 导入：扫描 Zotero storage 目录，批量导入
  └─ 在线下载：Online 搜索时自动下载

        │
        ▼
┌─────────────────────────────────────────────┐
│              Ingestion Pipeline              │
│                                              │
│  ① PDF → OCR 服务                           │
│     发送 PDF 到 OCR API，返回结构化结果       │
│     （文本段、表格 HTML/Markdown、图表区域、  │
│      图片裁切）                               │
│     当前：PaddleOCR                           │
│     未来可选：MinerU、Docling 等              │
│     通过 provider 层隔离，切换 OCR 不影响管线 │
│                                              │
│  ② OCR 结果 → Object Projection              │
│     识别并分类为 EvidenceObject：              │
│     text / table / chart / diagram / image    │
│     提取 caption、页码、原始内容              │
│                                              │
│  ③ EvidenceObject → RetrievalView 生成        │
│     每个对象生成多个检索视图：                 │
│     lexical_text, caption_text, keywords...   │
│     表格额外生成 table_row 视图               │
│                                              │
│  ④ RetrievalView → Embedding                 │
│     选定视图发送到 embedding 服务             │
│     返回的向量写入 LanceDB                   │
│                                              │
│  ⑤ 写入存储                                  │
│     Work + EvidenceObject + RetrievalView     │
│       → SQLite（FTS5 索引自动同步）           │
│     向量 + 元数据                             │
│       → LanceDB embeddings 表                │
└─────────────────────────────────────────────┘
```

Zotero 导入的具体方式：扫描用户指定的 Zotero storage 路径（通常是 `~/Zotero/storage/`），找到所有 PDF，对比 content_hash 跳过已导入的，增量处理新文件。

## 4.5 SSE 事件协议

前端通过 `GET /api/queries/{query_id}/stream` 建立 SSE 连接，接收以下事件：

| 事件类型 | 数据 | 说明 |
|---------|------|------|
| `status` | `{ step, detail, elapsed_ms }` | 阶段进度（searching / downloading / parsing / ranking ...） |
| `evidence` | `{ context_id, summary, score, source_text, doc_title, doc_authors, doc_year, media[] }` | 一条证据对象到达，立即渲染 |
| `answer_delta` | `{ delta }` | 回答的增量 token，流式拼接 |
| `answer` | `{ answer, references }` | 最终完整回答，用于持久化和页面刷新 |
| `error` | `{ message }` | 查询失败 |
| `done` | `{}` | 查询完成，关闭 SSE 连接 |

时序约束：
- `evidence` 事件必须在 `answer_delta` 之前开始发送
- 多个 `evidence` 事件可以持续发送，与 `answer_delta` 交错
- `answer` 事件在所有 `answer_delta` 之后发送一次
- `done` 是最后一个事件

## 4.6 元数据筛选（Faceted Filtering）

用户提交查询时可以附带筛选条件，在召回阶段过滤候选：

```typescript
interface QueryFilters {
  min_year?: number;           // 最早年份
  max_year?: number;           // 最晚年份
  min_citation_count?: number; // 最少引用数
  min_source_quality?: number; // 最低来源质量评分
  exclude_retracted?: boolean; // 排除已撤稿论文
}
```

筛选在两个点生效：
1. **召回阶段**：FTS 和 ANN 结果通过 JOIN Work 表的元数据字段过滤
2. **在线搜索阶段**：部分条件（年份、开放获取）直接传给 Semantic Scholar / Crossref API

前端可以提供 facet 交互（按年份、期刊、作者分面浏览），但这是 UI 层的事，后端只需要支持上述过滤参数。

## 4.7 数据存储

```
data/                          # 所有持久化数据
  ├── app.db                   # SQLite 主数据库（FTS5 + 元数据 + 查询历史）
  ├── lancedb/                 # LanceDB 向量数据库（目录，非单文件）
  │   └── embeddings.lance/    # 向量表（Lance 列式格式）
  ├── papers/                  # 论文 PDF 原文件
  │   ├── local/               # 本地上传 / Zotero 导入的 PDF
  │   └── online/              # 在线下载的 PDF（可清理）
  └── media/                   # OCR 从论文中提取的图片（图表、示意图等）
      └── {object_id}.png      # 与 EvidenceObject ID 对应
```

设计原则：
- 全部在一个目录下，备份 = 复制 `data/` 目录
- PDF 原文件保留，用于重新解析和页面定位跳转
- 在线下载的 PDF 可以设置自动清理策略（按 LRU 或容量上限）
- 媒体文件与 EvidenceObject ID 对应，文件名确定性生成

## 4.8 部署方式

### 双模式分发：Electron 桌面应用 + CLI

应用支持两种运行方式，共享同一套业务代码：

```
┌─────────────────────────────────────────────────────────┐
│                    共享业务代码                           │
│  app.ts (Hono 路由) + services/ + providers/ + db/      │
│  SQLite + LanceDB + data/                               │
└──────────────┬──────────────────────┬───────────────────┘
               │                      │
      ┌────────▼────────┐   ┌────────▼────────┐
      │  entry-bun.ts   │   │ entry-electron.ts│
      │  Bun 原生启动    │   │ Electron main    │
      │  bun:sqlite     │   │ better-sqlite3   │
      │  开发/CLI 用     │   │ 桌面分发用        │
      └─────────────────┘   └─────────┬────────┘
                                      │
                              ┌───────▼───────┐
                              │  Electron      │
                              │  renderer      │
                              │  (React 前端)  │
                              └───────────────┘
```

**运行时差异隔离：**

Hono 是运行时无关的框架，通过不同入口适配不同环境：

| 组件 | Bun (开发/CLI) | Electron (桌面分发) |
|------|---------------|-------------------|
| HTTP 服务 | Bun 内置 | `@hono/node-server` |
| SQLite driver | `bun:sqlite` | `better-sqlite3` |
| LanceDB | 同（napi-rs） | 同（napi-rs） |
| OpenAI SDK | 同 | 同 |
| Drizzle ORM | 同（支持两种 driver） | 同 |

业务代码（routes/、services/、providers/、types/）完全不感知运行时差异。差异收敛在两个点：
1. **入口文件**：`entry-bun.ts` vs `entry-electron.ts`，各 ~10 行
2. **db/client.ts**：通过条件 import 选择 SQLite driver

```typescript
// entry-bun.ts — 开发和 CLI 模式
import app from "./app"
export default { port: 3000, fetch: app.fetch }

// entry-electron.ts — Electron main process
import { serve } from "@hono/node-server"
import app from "./app"
serve({ fetch: app.fetch, port: 3000 })
// + Electron BrowserWindow 创建...
```

**Electron 模式的附加能力：**
- 系统托盘常驻，后台运行
- 原生文件选择器（Zotero 目录、PDF 上传）
- 无需用户手动启动终端
- API 仍然在 `localhost:3000` 可访问，外部工具（curl、脚本）可直接调用

### 部署架构

```
最小部署（单机）：

  ┌──────────────────────────────────────┐
  │  用户机器                             │
  │                                      │
  │  Electron 应用 / bun run             │
  │  └── Hono HTTP 服务 (:3000)         │
  │      └── SQLite + LanceDB           │
  │          └── data/ 目录              │
  │                                      │
  │  ┌─── Docker (WSL/Linux) ──────┐    │
  │  │ vLLM embedding  :8080       │    │
  │  │ vLLM reranker   :8081       │    │
  │  │ OCR 服务                     │    │
  │  └─────────────────────────────┘    │
  │                                      │
  │  云 API：LLM (Gemini/OpenAI/Claude) │
  └──────────────────────────────────────┘
```

启动步骤：
1. `docker compose -f infra/docker-compose.yml up -d` — 启动 vLLM + OCR
2. 启动应用（二选一）：
   - Electron：双击桌面图标
   - CLI：`bun run src/entry-bun.ts`
3. Electron 模式自动打开 UI；CLI 模式打开浏览器访问 `http://localhost:3000`

无需安装数据库、无需配置环境变量（首次启动后通过 UI 的 settings 页面配置 API key）。

## 4.9 技术验证与已知约束

2026-03-13 对完整技术栈进行了交叉验证（4 个独立调研任务），确认架构可行，无阻断性问题。以下是需要注意的约束和风险。

### SSE 流式在 Electron 中的 buffering 问题

`@hono/node-server` 的响应处理器 (`listener.ts`) 使用 `readWithoutBlocking()` 策略，会尝试同步读取 2-3 次 response body。如果初始 SSE payload 较小，整个响应会被缓冲并自动添加 `Content-Length` header，导致：
1. 客户端一次性收到全部数据而非流式接收
2. HTTP/2 下 `Content-Length` + streaming 导致 `PROTOCOL_ERROR`

**必须使用的解决方案：**

```typescript
// lib/sse.ts — Electron 模式下 SSE 的正确写法

// 方案 A（推荐）: 使用 Hono 的 streamSSE() helper
import { streamSSE } from "hono/streaming"
app.get("/api/queries/:id/stream", (c) => {
  return streamSSE(c, async (stream) => {
    // stream.writeSSE({ event, data }) — Hono 自动设置正确 header
  })
})

// 方案 B: 绕过 Hono 响应处理，直接写 Node.js ServerResponse
import { RESPONSE_ALREADY_SENT } from "@hono/node-server/utils/response"
app.get("/api/queries/:id/stream", (c) => {
  const res = c.env.outgoing
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "Transfer-Encoding": "chunked",
  })
  // 直接 res.write() 推送 SSE 事件
  return RESPONSE_ALREADY_SENT
})
```

Bun 模式不受此影响（Bun 原生支持 Web 标准 ReadableStream）。此约束只影响 Electron 模式（`@hono/node-server`）。

**版本要求**: `@hono/node-server >= 1.19.10`（修复了 CVE-2026-29087 编码 slash 绕过 serveStatic 的漏洞）。

### LanceDB + Bun 兼容性（中等风险）

LanceDB 使用 napi-rs 构建原生 addon。napi-rs v3 声明支持 Bun（Node-API 兼容），但 LanceDB 官方未显式测试 Bun 环境。

- **可能的风险点**: LanceDB 内部使用 Tokio 异步运行时，Bun 的事件循环与 napi-rs 异步任务的交互可能存在 edge case
- **已知 napi-rs 问题**: 在 Bun 中终止执行异步任务的 worker 时可能 panic（napi-rs #2938）
- **缓解措施**: Phase 1 骨架阶段必须验证 LanceDB 在 Bun 下的基本读写操作。如果不稳定，开发阶段也走 Node.js（`tsx` + `better-sqlite3`），Bun 入口延后

### Electron 原生 Addon 打包

两个原生 addon 的打包要求不同：

| Addon | 构建方式 | 需要 electron-rebuild? | 打包注意 |
|-------|---------|----------------------|---------|
| `better-sqlite3` | node-gyp (C++) | **是** — 必须 `@electron/rebuild -f -w better-sqlite3` | 标记为 bundler external |
| `@lancedb/lancedb` | napi-rs (Rust, prebuilt) | **否** — 预编译 N-API 二进制，ABI 跨版本兼容 | 标记为 bundler external |

两者都需要 `asarUnpack`：
```yaml
# electron-builder 配置
asarUnpack:
  - "**/*.node"
  - "**/node_modules/@lancedb/**"
  - "**/node_modules/better-sqlite3/**"
```

或使用 `@electron-forge/plugin-auto-unpack-natives` 自动处理。

**关键**: `.node` 原生文件不能打包进 ASAR 归档（无法 dlopen），必须解压到实体文件。

### better-sqlite3 能力确认

- FTS5: 完全支持（编译时启用 `SQLITE_ENABLE_FTS5`）
- WAL 模式: 完全支持（`db.pragma('journal_mode = WAL')`），默认 `SYNCHRONOUS=NORMAL`
- 扩展加载: 支持 `db.loadExtension(path)`
- 性能: 比 `bun:sqlite` 慢 2-4x（N-API 桥接开销），但瓶颈在 LLM/OCR API 调用，SQLite 性能不是约束

### Drizzle 双驱动兼容

Drizzle ORM 对 `bun:sqlite` 和 `better-sqlite3` 提供完全相同的查询 API。差异仅在初始化：

```typescript
// db/client.ts — 唯一感知运行时差异的文件
// Bun 环境
import { drizzle } from "drizzle-orm/bun-sqlite"
import { Database } from "bun:sqlite"

// Electron/Node.js 环境
import { drizzle } from "drizzle-orm/better-sqlite3"
import Database from "better-sqlite3"

// 之后的所有查询完全一致
const db = drizzle(new Database("data/app.db"))
```

Schema 定义（`drizzle-orm/sqlite-core`）、查询语法、migrator 逻辑全部共享。

### Electron 安全约束

localhost HTTP 服务存在安全风险（本机任何进程都可连接）：

1. **绑定地址**: 必须绑定 `127.0.0.1`，禁止 `0.0.0.0`
2. **单实例锁**: 使用 `app.requestSingleInstanceLock()` 防止多实例端口冲突
3. **动态端口**: 使用 `port: 0` 让 OS 分配空闲端口，通过 IPC 传递给 renderer
4. **Renderer 安全**: `contextIsolation: true` + `sandbox: true`，禁止 `nodeIntegration`

### 应用体积估算

| 组件 | 估算大小 |
|------|---------|
| Electron 框架 | ~150-220 MB |
| better-sqlite3 | ~5 MB |
| LanceDB 原生二进制 | ~15-30 MB |
| 应用代码 + 依赖 | ~20-50 MB |
| **安装包（压缩）** | **~120-200 MB** |
| **安装后** | **~250-350 MB** |

### 风险矩阵总结

| 风险 | 级别 | 缓解 |
|------|------|------|
| LanceDB + Bun 兼容性 | 中 | Phase 1 早期验证，Node.js 可 fallback |
| SSE buffering (Electron) | 低 | 成熟 workaround（streamSSE / RESPONSE_ALREADY_SENT） |
| better-sqlite3 rebuild | 低 | 标准 Electron 流程（`@electron/rebuild`） |
| .node 文件 ASAR 打包 | 低 | `asarUnpack` 配置 |
| localhost 安全 | 低 | 127.0.0.1 + 单实例锁 + 动态端口 |

## 5. 已实现的能力

- **对象级 OCR 与投影**：PaddleOCR 提取 PDF 中的文本段、表格、图表、公式，生成 EvidenceObject
- **多类型 RetrievalView**：lexical_text, dense_summary, caption_text, structure_summary, table_row, keywords, visual_embedding 七种视图类型
- **Table Row Projection**：将大表格按行投影为独立检索视图（"caption + header:value"），短语命中率从 63% 提升到 70%
- **混合检索 + RRF 融合**：FTS + 向量双路召回，RRF 合并排序
- **多源在线搜索**：Semantic Scholar、Crossref、Unpaywall 集成
- **CandidateEvidence 统一 schema**：本地和在线候选使用相同数据结构
- **SSE 流式推送**：evidence 事件和 answer_delta 事件分离推送

### 5.2 OHR-Bench 基准测试

建立了基于 OHR-Bench 的评测体系：
- 30 题学术基准集（OHR-30），覆盖 text / table / chart 三类
- 自动化 benchmark runner，支持并发和增量保存
- 已跑通多轮基准测试，用于验证检索改进的效果
- Table row projection 的效果就是通过这个基准验证的

### 5.3 基础设施演进

```
阶段 1（原始）：FastAPI + SQLite + paper-qa（单进程，paper-qa 控制一切）
阶段 2（解耦）：FastAPI + Postgres + Qdrant + Redis（5 容器，自主检索管线）
阶段 3（提议）：Bun + Hono + SQLite + LanceDB（回归单进程，TypeScript 重写）
```

阶段 2 已部分实现（Postgres 迁移、Qdrant 集成），但复杂度过高。阶段 3 是当前方向。

## 6. PaperQA 分析

### 6.1 PaperQA 提供了什么

PaperQA2 是一个成熟的学术 RAG 库，它的核心价值：

**三阶段算法**：
1. Paper Search — 从本地索引或在线源找到相关论文
2. Gather Evidence — 对每篇论文做 RCS（Relevance + Context Summarization），LLM 逐条评估证据相关性并生成上下文摘要
3. Generate Answer — 基于筛选后的证据生成带引用的回答

**RCS（Relevance + Contextual Summarization）**：这是 PaperQA 最有价值的设计。对每个候选文本块，LLM 同时做两件事：(1) 判断与问题的相关性（0-10 分），(2) 生成一段上下文摘要。这比单纯的向量相似度精准得多，但代价是 N 次 LLM 调用。

**元数据获取**：自动从 Semantic Scholar、Crossref、Unpaywall 获取论文元数据（标题、作者、年份、引用数、DOI），并用于回答生成时的引用格式化。

**撤稿检查**：通过 Retraction Watch 数据库检查论文是否已被撤稿，避免引用问题论文。

**Agentic 工作流**：LLM 作为 agent 自主决定搜索策略——先搜什么关键词、要不要换个角度再搜、证据够不够、要不要继续收集。

**混合嵌入**：`"hybrid-<model>"` 格式，同时做稀疏关键词匹配和密集向量检索。

### 6.2 为什么去掉 PaperQA

**架构错位**：PaperQA 把自己定位为"端到端 RAG 引擎"——它控制检索、控制排序、控制回答生成。但我们的产品需要**对象级检索**，PaperQA 的检索单元是文本块（chunk），无法感知表格、图表等结构化对象。我们需要的是把 PaperQA 当作一个"回答生成组件"来用，但它的 API 不支持这种用法。

**性能瓶颈**：
- NumpyVectorStore 是 O(N) 暴力扫描，50K 向量时不可接受
- RCS 对每个候选做 LLM 调用，N=20 时就是 20 次 API 请求
- Agent 编排有额外开销（多轮 LLM 决策）
- 整体延迟远超 30s SLO

**控制与可观测性**：PaperQA 内部的检索、排序、生成是黑盒。我们无法：
- 插入自己的 reranker
- 控制候选的生命周期
- 追踪每个阶段的耗时和得分
- 实现证据先于回答的 UX（PaperQA 是 evidence 和 answer 一起返回的）

**依赖风险**：实际使用中遇到了需要 patch 才能支持 Gemini 模型的问题。作为核心依赖，上游的 bug 或 API 变更直接影响产品稳定性。

**总结**：PaperQA 是一个优秀的学术 RAG 库，但它的设计目标（端到端问答）和我们的设计目标（对象级证据搜索）不一致。它适合做 CLI 工具或 Jupyter 里的快速问答，不适合作为产品的检索引擎。

### 6.3 从 PaperQA 中借鉴什么

虽然去掉了 PaperQA 作为依赖，但它的很多设计思路值得吸收：

| 借鉴点 | PaperQA 的做法 | 我们的适配 |
|--------|---------------|-----------|
| 三阶段结构 | Search → Gather Evidence → Generate Answer | 保留这个宏观流程，但每个阶段自主实现 |
| RCS 思路 | LLM 对每个候选做相关性评分 + 上下文摘要 | 用 reranker 替代相关性评分（更快），摘要按需生成（不阻塞检索） |
| 元数据丰富 | 自动从 S2/Crossref/Unpaywall 获取元数据 | 保留这个策略，在线搜索阶段复用相同数据源 |
| 混合检索 | sparse + dense 双路 | 已实现 FTS + ANN 双路 + RRF 融合 |
| 回答引用格式 | 回答中内联引用 [Author2024] 并附来源列表 | 保留这个 UX 模式，回答引用指向具体 evidence object |
| 撤稿检查 | Retraction Watch 集成 | 低优先级，但值得后续加入 |
| Manifest 文件 | 论文元数据的本地缓存 | 可借鉴用于离线场景的元数据持久化 |

**不借鉴的部分**：
- Agent 编排（LLM 自主决定搜索策略）——增加延迟和不确定性，用确定性管线替代
- NumpyVectorStore——用 LanceDB 替代（内嵌式 ANN 索引）
- RCS 的 N×LLM 调用模式——用 cross-encoder reranker 替代，单次批量打分
- Docs 对象的全局状态管理——用数据库替代

## 7. 技术选型

### 7.1 为什么从 Python 转向 TypeScript

| 维度 | Python (FastAPI) | TypeScript (Hono) |
|------|-----------------|------------------------|
| 异步模型 | asyncio，单线程事件循环，CPU 密集任务需 ProcessPoolExecutor | 同样单线程事件循环，但 I/O 性能更好 |
| SSE/流式 | 可行但需要手动管理 | Web 标准 ReadableStream，原生支持 |
| 前后端统一 | 前端 React + 后端 Python，两套类型系统 | 全栈 TypeScript，类型共享 |
| ORM | SQLAlchemy（重量级） | Drizzle（轻量，类型安全） |
| 桌面分发 | PyInstaller/cx_Freeze（体积大、依赖复杂） | Electron（成熟生态，一套代码两种分发） |
| PaperQA 依赖 | 去掉后 Python 的优势大幅减少 | — |

去掉 PaperQA 后，Python 端剩余的核心逻辑（检索管线、SSE 推送、CRUD）都不依赖 Python 生态的独特优势。TypeScript 在全栈类型安全和流式处理上更自然。

#### 7.1.1 约束交集分析：为什么只有 TS（2026-04-01 补充）

技术选型不是语言偏好，而是需求约束的交集。CiteMine 的四个硬约束同时指向 TypeScript：

| 约束 | 排除的语言 | 原因 |
|------|-----------|------|
| 反爬浏览器自动化（Patchright + TLS 指纹） | Go/Rust/C#/C++ | 浏览器自动化和反检测生态只在 JS/Python 成熟 |
| 异构数据频繁重构（10+ 家 API，每家返回不同 JSON 结构） | Python | 无静态类型兜底，NormalizedPaper 从 12 字段扩到 25 字段时纯靠人肉保证一致性 |
| 桌面分发（Electron） | Python/Go/Rust | Electron = JS 运行时，后端也用 JS 才能共享代码 |
| LLM 生态先发（SDK 更新最快） | Go/Rust/C# | 所有 LLM SDK 的 JS 版最先更新，Python 次之，其他语言滞后 |

即使去掉浏览器自动化的约束，其他语言在 CiteMine 的核心场景（10+ 家 API 的 JSON 解析 + HTML/XML 抓取 + SSE 流式 + LLM tool call）中也缺乏成熟生态。Go 的 `json.Unmarshal` 到 struct 很僵硬（加一个 optional 字段就要改 struct tag），Rust 的 serde 更重。

**Python 满足前两个约束，但在项目成长过程中维护不住。** CiteMine 经历了多次重构（Provider 接口从 3 → 10+，管线从批处理改流式，Settings 从 flat 改 Provider 模式），每次重构在 TS 里是"改类型 → tsc 报出所有需要跟着改的地方 → 逐个修"，在 Python 里是"改了 → 跑一遍 → runtime crash → 改 → 又一个地方 crash"或更糟的静默返回错误结果。

**结论：四个约束的交集只有 TypeScript。不是选了 TS，是被选的。**

#### 7.1.2 AI 辅助开发的工具链协同（2026-04-01 补充）

TS 在 AI 辅助开发中形成了从实时到批量的三层确定性反馈梯度：

| 层级 | 工具 | 反馈延迟 | 作用 |
|------|------|---------|------|
| 实时 | LSP (tsserver) | 毫秒 | 打字时标红线，写一行就知道对不对 |
| 编译 | tsc strict | 秒 | 全量类型检查，类型不匹配、字段遗漏、null 未处理 |
| 静态分析 | eslint | 秒 | 规范检查（zero-any、布尔严格、死代码） |

AI 写代码 → tsc 报错 → AI 改 → 再报错 → 再改，这个循环跑得越快效率越高。TS 的 tsc 几秒出结果，不打断思路。相比之下 Rust 的 `cargo check` 增量编译 5-30 秒，C++ 更慢——AI 每改一轮等半分钟，三四轮下来开发节奏就断了。

**关键洞察：把质量标准编码成机器可验证的规则（tsc + eslint），AI 犯的错在到达人眼之前就被层层拦截。** 人只需要 review 业务逻辑对不对，不需要检查每一行代码有没有 bug。这和 CLAUDE.md 教训 #37 一脉相承："不可接受的行为用代码阻止，可优化的行为用 prompt 引导。"

本项目的 eslint 配置在"数据流转正确性"维度上甚至比 Rust 默认配置更严格：

| 规则 | 效果 | Rust 对比 |
|------|------|----------|
| `noUncheckedIndexedAccess` | `arr[0]` 返回 `T \| undefined`，编译期强制处理 | Rust 的 `vec[i]` 越界是 runtime panic，不是编译期检查 |
| `strict-boolean-expressions` | `if (count)` 不行，必须 `if (count !== 0)` | 消除 truthy/falsy 隐式转换，对 nullable 数值数据（citationCount、enrollment）尤其重要 |
| 四条 no-unsafe-* | any 不能进入、流转、出去 | 对标 Rust 的 `#[deny(unsafe_code)]`，但覆盖更细 |
| `no-non-null-assertion` | 禁止 `!` 后缀断言 | 对标 Rust 的 `.unwrap()`，但 Rust 社区习惯用 unwrap |

完整 eslint 配置见项目根目录 `eslint.config.ts`。

#### 7.1.3 全栈类型共享：零 codegen、零翻译损耗（2026-04-01 补充）

TS 全栈最被低估的优势不是"前后端用同一个语言"，而是**同一份 Zod schema 从 DB 到 API 到 UI 端到端贯穿**：

```
Types/Retrieval.ts 定义 normalizedPaperSchema（唯一类型来源）
  → Routes/ 里 zValidator("json", schema) 验证请求
  → Services/ 里函数签名用 z.infer<typeof schema>
  → 前端 import 同一个 schema → 零重复定义
```

跨语言方案（Go 后端 + React 前端）需要中间翻译层（protobuf / OpenAPI / JSON Schema），三份类型定义，任何一份改了忘同步 → 运行时炸。而且中间层的表达力是各语言的最小公分母——protobuf 没有 discriminatedUnion，OpenAPI 的 discriminator 在大部分 codegen 工具里不做类型窄化，JSON Schema 的 oneOf 在 Go 里生成 `interface{}`。

**TS 全栈的优势不是"省了一个 codegen 步骤"，是"类型系统的全部表达力端到端可用，中间没有翻译损耗"。** 改了 schema 前后端一起报错一起改，不存在"后端加了个字段前端不知道"这类 bug。

#### 7.1.4 Node.js 性能足够（2026-04-01 补充）

CiteMine 的 workload 是 I/O 密集型——99% 的时间在等外部 API（LLM、Reranker、Embedding、学术 API）。Node.js 的事件循环恰好为 I/O 等待设计，10 个并发请求各自等 API，CPU 占用趋近于零。Go/Rust 在路由分发和 JSON 序列化上快的那几毫秒，相对于 LLM API 的秒级延迟完全无感。

真正吃算力的全在 GPU 服务上（embedding :8080、reranker :8081、OCR API、LLM API），Node.js 只做编排和 I/O 调度。云端部署时这些 GPU 服务独立扩缩容，控制面（Hono Server）一个 pod 256MB 即可（详见 `docs/plans/2026-03-29-cloud-first-strategy-pivot.md` §4.7）。

### 7.2 运行时与框架

| 组件 | 选择 | 理由 |
|------|------|------|
| 运行时 | Bun (开发) / Electron (分发) | 开发用 Bun 快速迭代；桌面分发用 Electron |
| HTTP 框架 | Hono | 运行时无关（Bun/Node 通用）、轻量、Web 标准兼容 |
| ORM | Drizzle | 类型安全、支持 bun:sqlite 和 better-sqlite3 |
| 数据库 | SQLite | 单文件、零运维、WAL 模式支持并发读 |
| 向量检索 | LanceDB | 内嵌式、IVF-HNSW-SQ、50K 向量 < 5ms、内置过滤 |
| 前端 | React (已有) | Electron renderer / 浏览器通用 |

### 7.3 外部服务依赖

所有 ML 能力都通过 API 调用，TS 应用本身不运行任何模型：

| 服务 | 用途 | 必需？ |
|------|------|--------|
| LLM API (Gemini/OpenAI/Claude) | 回答生成、查询扩展 | 是 |
| vLLM Embedding (Qwen3-VL-Embedding-2B) | 向量化（文本+图像） | 是 |
| vLLM Reranker (Qwen3-Reranker-0.6B) | 精排 | 是 |
| OCR 服务 (PaddleOCR / Docling) | PDF 解析、对象提取 | 是 |
| Semantic Scholar API | 在线论文搜索 + 元数据 | 在线模式需要 |
| Crossref / Unpaywall | DOI 解析 + 开放获取链接 | 在线模式需要 |

LLM 层需要一个轻量的多 provider 适配层（类似 Python 的 LiteLLM），统一 OpenAI / Anthropic / Gemini 三家 API 的调用接口。可以用现有 TS 库（如 ai-sdk）或自己写一个薄适配——三家的 chat completion API 差异不大。

### 7.4 Embedding 与 Reranker 选型

已确定（基于 `infra/docker-compose.yml` 实际部署）：

**Embedding: Qwen/Qwen3-VL-Embedding-2B**
- 多模态嵌入模型，统一文本和图像的向量空间
- 通过 vLLM 提供 OpenAI 兼容的 `/v1/embeddings` 端点
- 运行模式：`--runner pooling`，最大上下文 8192 tokens
- 部署端口：8080（可通过 `VLLM_EMBED_PORT` 覆盖）
- 选择理由：支持图片+文本联合嵌入，使 Level 2 图表检索成为可能；多语言支持好

**Reranker: Qwen/Qwen3-Reranker-0.6B**
- 轻量交叉编码器，替代 PaperQA 的 N×LLM RCS 调用
- 通过 vLLM 提供 `/v1/score` 端点（`--task score`）
- 部署端口：8081（可通过 `VLLM_RERANK_PORT` 覆盖）
- 用法：对 RRF 融合后的 top-50 候选做一次批量打分，选出 top-K
- 选择理由：0.6B 参数量在低延迟预算内（目标 < 2s），同时精度显著优于启发式 token overlap

**推理框架: vLLM**
- 两个模型各一个 vLLM 实例，共享 GPU（通过 NVIDIA Container Toolkit）
- 共享 HuggingFace 缓存卷，避免重复下载
- 健康检查：轮询 `/health` 端点，最多等待 5 分钟启动

**无降级、无 fallback：**
- Embedding 和 Reranker 是必需服务，未运行时直接报错，不做静默回退
- Level 2 图表视觉检索仅在多模态 embedding 可用时启用（这不是 fallback，是功能开关）
- 教训：Python 版的大量 fallback/workaround 是代码腐化的主要原因，TS 版不重蹈覆辙

## 8. 核心差异化

经过 ROI 评估，本项目的差异化不在于"又一个 RAG 平台"，而在于四个方面：

1. **学术 PDF 多模态证据对象化**：不是把 PDF 当文本切块，而是识别出表格、图表、公式等结构化对象，每个对象有多种检索视图
2. **召回优先的多阶段检索**：多查询扩展 + 双路召回 + RRF 融合 + reranker，宁多勿漏
3. **基准驱动的迭代**：OHR-Bench 基准测试贯穿开发，每个改进都有量化验证
4. **学术在线搜索编排**：Semantic Scholar + Crossref + Unpaywall 多源协调，候选生命周期管理

通用 RAG 能力（文本切块、向量存储、prompt 模板）不是差异化点，应该用最简单的方式实现。

## 9. Python 版的教训

TypeScript 重写不只是换语言，更是纠正 Python 版积累的架构问题。以下是具体教训和对应的 TS 版原则。

### 9.1 Fallback/Workaround 泛滥 → 失败就报错

Python 版到处是多层 fallback，一个功能有 3-4 条备选路径：

```python
# online_search.py — 取个 PDF URL 要走 4 条路
pdf_url = primary_location.get("pdf_url") \
    or best_oa_location.get("pdf_url") \
    or (item.get("open_access") or {}).get("oa_url")

# main.py — 关个 Redis 连接要猜方法名
close = getattr(redis_client, "aclose", None) or getattr(redis_client, "close", None)
```

每条 fallback 都是一个隐藏的分支，不会被测试覆盖，出了 bug 极难定位。

**TS 版原则**：没有就报错。数据结构明确定义，字段不存在就是 bug，不做静默兜底。

### 9.2 `Any` 类型满天飞 → 严格类型，零 `any`

```python
# query_executor.py
local_result: Any | None = None
pqa_settings: Any
# local_retrieval.py
saved_docs: Any
self._qdrant_client: Any | None = None
```

类型标注形同虚设，`Any` 一写，后续所有调用都失去类型检查。

**TS 版原则**：`tsconfig` 开启 `strict: true`，禁止 `any`。用 Zod 做运行时校验，Drizzle 做数据库类型推导。

### 9.3 `SimpleNamespace` + 链式 `getattr` → 用类型定义数据

```python
# local_retrieval.py:275 — 三层 getattr 嵌套
getattr(getattr(getattr(pqa_settings, "agent", None), "index", None), "name", None)

# query_executor.py:444-459 — 同样的 getattr 链
getattr(getattr(pqa_settings, "answer", None), "evidence_k", None)
```

测试里大量 `SimpleNamespace()` 构造 mock 对象，没有类型约束，字段拼错了也不会报错。

**TS 版原则**：所有数据结构用 interface/type 定义。测试用 factory 函数生成 typed fixtures，不用动态对象。

### 9.4 God File（单文件 1000+ 行）→ 单一职责

| 文件 | 行数 | 问题 |
|------|------|------|
| query_executor.py | 1232 | 查询编排 + 候选构建 + SSE 推送 + tracing 全塞一起 |
| settings_service.py | 1190 | 设置 CRUD + 校验 + 环境变量 + 迁移 + 序列化 |
| online_search.py | 871 | 3 个 provider + 结果合并 + 元数据丰富 |
| document_ingestion.py | 678 | OCR + 对象投影 + 索引构建 + 进度回调 |

**TS 版原则**：单文件不超过 300 行。按职责拆分模块，一个文件做一件事。

### 9.5 静默吞错 → 错误必须可见

```python
# query_executor.py:476-483 — 异常被吞掉，返回原始文本
try:
    matched_text = ...
except Exception:
    matched_text = original_text  # 出了什么错？不知道

# reranker.py:164-169 — 类型转换失败返回 0.0
def _coerce_float(value) -> float:
    try: return float(value)
    except (TypeError, ValueError): return 0.0  # 为什么不是 float？不知道
```

**TS 版原则**：`try/catch` 必须 log 错误并重新抛出（`throw`），由调用方决定处理方式。不允许 `catch { return defaultValue }` 模式。错误必须冒泡，不准 silent failure。

### 9.6 类全是 static method → 用纯函数

object_projection.py 有 13 个 static method，local_retrieval.py 有 9 个。这些方法不访问 `self`，放在 class 里只是为了"组织代码"，实际上增加了调用时的噪音（`ClassName.method()` vs `method()`）。

**TS 版原则**：无状态逻辑用纯函数 + 模块导出。只有需要管理状态/生命周期的才用 class。

### 9.7 基础设施过度工程 → 单进程优先

Python 版从 SQLite 膨胀到 Postgres + Qdrant + Redis（5 个容器），每加一个组件都带来：连接管理、健康检查、数据一致性、部署复杂度。对于单用户桌面应用，这是过度工程。

**TS 版原则**：SQLite（元数据 + FTS5）+ LanceDB（向量），单进程，零外部依赖（vLLM 除外，那是 ML 推理，不是应用基础设施）。

## 10. 开放问题

- [ ] 图表检索策略：Level 1（caption/文本驱动）已确认高 ROI，Level 2（视觉嵌入）是否值得投入需要在 OHR-Bench 图表类题目上验证
- [ ] Reranker 对 table_row 的排序质量：基准测试显示 reranker 可能把错误候选排在正确 table row 之前，需要进一步调优
- [ ] 离线模式：是否需要支持完全无网络的使用场景
