# 本地轻量级科学语篇分类器（Discourse Turbo）深度集成实施方案

> **文档标识**：`docs/plans/2026-11-12-discourse-classifier-integration.md`  
> **创建时间**：2026-11-12  
> **前置依赖**：  
> - 蒸馏与量化交付：`citemine_discourse_turbo_int8.onnx`（105.2 MB，15 类别，~9.5 ms/句，~1.8 s/篇）  
> - 研报索引：[`docs/research/2026-11-12-scientific-discourse-ui-ux-research.md`](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/research/2026-11-12-scientific-discourse-ui-ux-research.md)、[`docs/research/2026-11-12-scientific-discourse-role-aware-retrieval-and-gap-mining.md`](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/research/2026-11-12-scientific-discourse-role-aware-retrieval-and-gap-mining.md)  
> - 替代演进：深化并替代 2026-11-11 的远程 32B 单章打标草案（`2026-11-11-background-discourse-gap-mining.md`）

---

## 1. 架构目标与设计原则 (Why & Goals)

### 1.1 核心价值
通过本地 100% 离线运行的 105 MB INT8 科学篇章修辞模型，为 CiteMine 全量文献建立句级功能语义索引。
- **快搜（Fast Search）受益**：
  1. **彻底规范化标题**：将 PDF OCR 提取的混乱多变小标题，自动归并为统一的 IMRAD 大标题徽章（`[引言]`、`[方法]`、`[结果]`、`[讨论]`、`[结论]`）；
  2. **证据卡微着色与防过载**：卡片左侧呈现主修辞微色条，单卡仅显示 1 个最高优先级主徽章（实验数据/未解空白/实验协议/科学局限/未来展望）；
  3. **抽屉精析与交互图例**：展开抽屉展示多色柔和着色句子与顶部交互图例（Legend），支持三句语境窗口，杜绝断章取义；
  4. **意图自适应重排**：协议搜索优先排方法段、数据搜索优先排实证段，通过贝叶斯对数几率先验与刚性截断杜绝检索漂移。
- **Deep Research 受益**：
  无需全文二次扫盘，直接跨篇聚合 `prior_evidence_gap`（显式空白）与 `limitation_of_this_work`（自身局限），结合向量聚类与 LLM 仲裁，全自动输出结构化的“学术争议与盲区对照矩阵”。

### 1.2 第一原则对照 (First Principles)
- **原则 0（先问该不该做）**：解决文献“只罗列做了什么、难看出未解空白与硬实证”的核心痛点；本地 1.8 秒/篇零成本，大幅领先依赖外部 API 的竞品。
- **原则 1（修根因）**：从语义修辞根源区分“背景综述”与“自身实证”，并彻底根治 PDF OCR 小标题碎片化。
- **原则 6（面向用户心智建模）**：以段落为主体承载完整科学事实（Container），以句子为轻量切片（Span）实现精准高亮，不破坏数据原子性。
- **原则 7（流式连接，不设批处理边界）**：论文提取后即刻可搜（`embeddingStatus = 'ready'`），语篇打标在后台非阻塞执行（`discourseStatus = 'ready'`）；DB 事务内零外部网络 I/O。
- **原则 12（代码管不变量，prompt 管质量）**：分类、位运算过滤、重排截断 $|\Delta_{\text{role}}| \le 1.2$ 由代码硬约束；争议综合由 Prompt 语义引导。

---

## 2. 数据建模：混合增量架构 (Hybrid Option C)

不采用冗余存储全文的独立大表，也不采用难以索引扫描的 JSON 数组，采用**段落物理容器 + 独立字符偏移切片表**。

### 2.1 数据库模式扩展 (`src/DB/Schema.ts`)

```typescript
// 1. works 扩展：记录语篇打标状态
export const works = sqliteTable("works", {
  // ... 现有字段
  discourseStatus: text("discourse_status", { 
    enum: ["pending", "processing", "ready", "failed", "skipped"] 
  }).default("pending").notNull(),
});

// 2. retrieval_views 扩展：段落级位运算与标准大标题
export const retrievalViews = sqliteTable("retrieval_views", {
  // ... 现有字段
  discourseMask: integer("discourse_mask").default(0).notNull(), // 16位位掩码
  dominantRole: text("dominant_role"),                           // 最高置信度修辞
  macroSection: text("macro_section", {                          // 自动判定的大标题
    enum: ["introduction", "methods", "results", "discussion", "conclusion", "other"]
  }).default("other").notNull(),
});

// 3. 新建独立切片表：paper_discourse_spans (零文本冗余，仅存整数偏移量)
export const paperDiscourseSpans = sqliteTable(
  "paper_discourse_spans",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workId: text("work_id").notNull().references(() => works.id, { onDelete: "cascade" }),
    viewId: text("view_id").notNull().references(() => retrievalViews.id, { onDelete: "cascade" }),
    sentenceIdx: integer("sentence_idx").notNull(),
    quintile: integer("quintile").notNull(), // 1=Q1, ..., 5=Q5
    labelId: integer("label_id").notNull(),  // 0..14 映射到 15 个细粒度类
    confidence: real("confidence").notNull(),
    charStart: integer("char_start").notNull(), // 相对于 retrieval_views.content 的字符起始点
    charEnd: integer("char_end").notNull(),     // 字符结束点
    createdAt: text("created_at").default(sql`(datetime('now'))`),
  },
  (table) => [
    index("idx_pds_work_label").on(table.workId, table.labelId),
    index("idx_pds_view").on(table.viewId),
    index("idx_pds_label_conf").on(table.labelId, table.confidence),
  ]
);
```

### 2.2 存储与性能效益
- **存储体积**：10,000 篇论文（约 300 万句）仅新增约 **140~180 MB**（若用全量句级表需 1.2 GB，节省 80%+）；
- **过滤性能**：`SELECT * FROM retrieval_views WHERE (discourse_mask & 2) != 0` 耗时 **< 0.1 ms**；
- **原文切片**：前端或抽屉提取原句时，直接基于字符偏移切片，或在 SQLite 内部通过 `substr(content, char_start + 1, char_end - char_start)` 毫秒级重构，**绝对杜绝双份文本不同步与文本漂移**。

---

## 3. 标签收敛与标准大标题判定规则

### 3.1 15 类细粒度修辞向 5 大直觉徽章收敛

| 聚合徽章组 (Pill Badge) | 配色 (Token) | 包含的后台细粒度类别 | 核心研究者心智 | 优先级 |
| :--- | :--- | :--- | :--- | :---: |
| **`[🔍 未解空白]`** | `warn` (Amber)<br>`bg-warn-soft text-warn` | `INTRO_GAP` (前人盲区/未满足需求)<br>`INTRO_OBJECTIVE` (假说/目标) | 领域卡脖子问题与立项依据 | 1 (最高) |
| **`[⚠️ 科学局限]`** | `danger` (Rose)<br>`bg-danger-soft text-danger` | `DISC_LIMITATION` (样本限制/混杂/阴性结果) | 批判性审视，防止过度解读 | 2 |
| **`[🎯 实验数据]`** | `ok` (Emerald)<br>`bg-ok-soft text-ok` | `RESULTS_DATA` (定量测量值/终点)<br>`RESULTS_OBSERVATION` (表型/定性图像)<br>`RESULTS_COMPARISON` (对照组差异) | 硬核实证证据，回答具体疗效 | 3 |
| **`[🧪 实验协议]`** | `struct` (Indigo)<br>`bg-struct-soft text-struct` | `METHODS_PROTOCOL` (实验步骤/合成流程)<br>`METHODS_DESIGN` (动物/队列模型)<br>`METHODS_ANALYSIS` (统计与分析) | 实验复现与设计，回答如何实施 | 4 |
| **`[🚀 未来展望]`** | `accent` (Violet)<br>`bg-accent-soft text-accent-ink` | `DISC_FUTURE_WORK` (未来方向)<br>`DISC_IMPLICATION` (转化医学潜力) | 战略前瞻，启迪后续课题 | 5 |

*降噪不变量*：`INTRO_BACKGROUND`（常识背景）保持纯文本，绝不发放徽章。

### 3.2 自动判定规范大标题（IMRAD Macro Section）
若段落已有高置信度 JATS/Markdown 显式小标题，先标准化归一；若无或为 OCR 乱码，则根据段落内句子的聚合角色加权判定：
- `introduction`：段落以 `INTRO_*` 占优，或位于 $Q_1 \sim Q_2$ 且含背景/空白；
- `methods`：段落以 `METHODS_*` 占优；
- `results`：段落以 `RESULTS_*` 占优；
- `discussion`：段落以 `DISC_*` 占优；
- `conclusion`：段落以 `CONCL_*` 占优，或位于 $Q_5$ 且以未来展望/总结为主。

---

## 4. 后台执行与并发隔离系统 (Engineering Architecture)

### 4.1 单例专用 Worker 线程 (`DiscourseWorkerThread`)
为避免 `onnxruntime-node` 挤占主事件循环的 libuv 线程池导致 UI 卡顿或 SSE 抖动，并避免多进程 VRAM 膨胀：
- **线程模型**：创建单个 Worker 线程常驻，独占加载一个 105.2 MB INT8 模型实例；
- **硬件自适应执行提供者（EP）**：
  - macOS (Apple Silicon)：启用 `coreml`（`MLProgram` + `ALL`），配置磁盘缓存目录 `ModelCacheDirectory = ${DATA_DIR}/models/cache/discourse-coreml`；
  - Windows：启用 `dml` (DirectML Device 0)；
  - Linux / CPU Fallback：限制 OpenMP 线程数 $\text{intraOpNumThreads} = \min(4, \text{Cores} - 2)$，保证 OS 渲染核心畅通；
- **动态 Batch 与 Padding**：
  - 批大小设置为 32 句；
  - 动态 Padding 至每批内部最大句长，节省 55% 冗余矩阵计算量。

### 4.2 流式非阻塞队列 (`DiscourseQueueService`)
- **入库完全解耦**：
  `IngestionPipeline` 写入 `works`、`retrieval_views` 并生成向量后，**立即返回**，论文状态为 `embeddingStatus='ready', discourseStatus='pending'`。用户瞬间可查，无感知等待；
- **优先级调度**：
  - **P0 交互插队**：用户在前台打开某篇未打标论文的引用抽屉，或 Deep Research 聚焦某篇文献时，任务提升至队列头部优先推理（~1.8 秒完成）；
  - **P1 后台平摊**：大批量导入（如 Zotero 或多篇在线检索）放入队列尾部慢慢消化；
  - **查询主动 Yield**：当用户在搜索框发起新检索时，后台队列暂停让渡算力，保证实时问答与重排零延迟。

---

## 5. 检索与重排算法：贝叶斯对数几率软先验 (Role-Aware Rerank)

在 `src/Lib/Retrieval/CrossEncoderReranker.ts` 后面挂接角色分值校准器：

### 5.1 形式化数学模型
$$S_{\text{final}}(q, p) = S_{\text{rerank}}(q, p) + \text{clamp}\left( \beta \cdot \boldsymbol{\tau}_q^\top \mathbf{W}_{\text{compat}} \mathbf{r}_p, \; -\delta_{\max}, \; +\delta_{\max} \right)$$
- $\boldsymbol{\tau}_q \in \Delta^5$：查询意图分布（实验协议 / 经验数据 / 空白局限 / 作用机理 / 通用）；
- $\mathbf{r}_p \in \Delta^5$：段落中聚合的 5 大修辞占比；
- $\mathbf{W}_{\text{compat}}$：意图-角色兼容性先验矩阵；
- $\beta = 0.6$：调制系数。

### 5.2 防语义漂移四道护栏 (Anti-Drift Guardrails)
1. **刚性截断 $|\Delta_{\text{role}}| \le 1.2$ nats**：限定名次位移在同层语义候选间微调，**绝不允许将缺乏实体相关性的噪声段落抬入 Top 5**；
2. **基础相关性门限**：仅对 $S_{\text{rerank}} \ge -4.0$ 的候选启用；
3. **意图熵感知阻尼**：若用户提问宽泛（意图分布熵高），加权权重自适应衰减至 0；
4. **42 题回放集冻结验证**：以通用问题 NDCG 零回退（$\Delta \text{NDCG}_{\text{general}} \ge -0.01$）作为上线准则。

---

## 6. 前端 UI/UX 呈现规范

### 6.1 证据卡预览 (EvidenceCard)
1. **左侧色条（Left-border Accent）**：
   卡片左侧增加 3px 微强调线，颜色对应段落的 `dominant_role`；
2. **规范化大标题**：
   右上角呈现规范大标题徽章（如 `[结果 · Results]`），鼠标悬停展示原始提取的详细小标题；
3. **主徽章单显规则（Dominant Badge Rule）**：
   仅显示优先级最高的一个主徽章（如 `[🎯 实验数据]`），若兼具多项，后跟微缩字样 `+2 项`，悬停展开完整列表。

### 6.2 来源抽屉精析 (SourceInspector)
1. **交互图例（Legend）**：
   抽屉顶部展示当前段落命中的修辞图例：
   `[● 实验数据 (2)]  [● 未解空白 (1)]  [● 科学局限 (1)]`
   点击图例项可快速聚焦/切换高亮；
2. **柔和半透明色洗（Pastel Wash）**：
   正文命中句子采用 15%~20% 极淡色底纹（如 `bg-ok-soft/30`），避免高饱和度荧光黄色块造成的视觉疲劳；
3. **三句语境窗口（3-Sentence Context Window）**：
   高亮句子时，保证呈现**前置铺垫句 + 核心原句（加粗+左色彩条） + 后置限定句**，彻底隔绝脱离语境导致的误读。

---

## 7. Deep Research 争议与科研盲区矩阵 (DR Synthesis)

在 Deep Research 的综合撰写阶段（`Writer.ts` / `WriterPrompts.ts`）：
1. **收割**：直接从入选的 Top 30~50 篇文献的 `paper_discourse_spans` 中一键拉取 `label_id IN (prior_evidence_gap, limitation_of_this_work)` 句子；
2. **聚类**：使用 `Qwen3-Embedding-8B` 对空白与局限进行语义相似度聚类（余弦距离 $\le 0.28$）；
3. **仲裁与生成**：LLM 识别跨篇关系，沉淀为四种论据形态：**共识（Consensus）**、**直接冲突（Direct Contradiction）**、**条件差异（Contextual Discrepancy）**、**公认盲区（Consensus Gap）**；
4. **报告呈现**：在综述输出中生成标准 Markdown“争议焦点与未决瓶颈矩阵表”。

---

## 8. 实施阶段拆解 (Phased Milestones)

| 阶段 | 交付物 | 涉及核心文件 | 验收标准 |
| :--- | :--- | :--- | :--- |
| **Phase 1: 存储与模式** | Drizzle Schema 扩展与 SQLite DDL 迁移 | `src/DB/Schema.ts`<br>`src/DB/SchemaSql.ts` | 迁移成功，`paper_discourse_spans` 索引就绪，单元测试通过 |
| **Phase 2: 本地 Worker 运行时** | ONNX Runtime Node 专用 Worker 线程与分词器 | `src/Services/Discourse/DiscourseWorker.ts`<br>`DiscourseWorkerThread.ts`<br>`DiscourseSentenceSplitter.ts` | 模型成功加载（CoreML/DML/CPU），单篇 240 句在 M 系列 Mac 上推理 $\le 1.8$ 秒 |
| **Phase 3: 异步队列与入库挂载** | 后台 P0/P1 优先级队列与入库 Hook | `src/Services/Discourse/DiscourseQueueService.ts`<br>`src/Services/Ingestion/IngestionPipeline.ts` | 导入 PDF 后入库即刻可搜，后台自动消化打标，查询时主动 Yield |
| **Phase 4: 检索软先验与防漂移** | 意图路由与贝叶斯重排校准器 | `src/Lib/Retrieval/RoleScoreCalibrator.ts`<br>`src/Services/Query/QueryExecutor.ts` | 跑通 42 题回放集，协议/数据题精准命中目标角色，通用题 NDCG 零回退 |
| **Phase 5: 前端卡片与抽屉着色** | 证据卡大标题、左侧色条、抽屉图例与三句高亮 | `frontend/src/Pages/Search/Components.tsx`<br>`frontend/src/Components/SourceInspector.tsx`<br>`frontend/src/Components/SourceBadges.tsx` | 证据卡大标题统一整洁，左侧色条清晰，抽屉图例点击联动平滑 |
| **Phase 6: Deep Research 争议矩阵** | DR 自动收割空白与争议聚类生成器 | `src/Services/Query/DeepResearch/WriterPrompts.ts`<br>`src/Services/Query/DeepResearch/Writer.ts` | DR 输出包含四维“争议焦点与未决瓶颈矩阵对照表” |

---

## 9. 风险与防御

1. **极端长句溢出**：个别化学名或序列超过 512 token $\to$ `DiscourseSentenceSplitter` 在 128 token 处按逗号或分号安全截断；
2. **非英语文献（如多语言摘要）**：当前 Turbo 模型为英文/生医 PubMed 训练 $\to$ 非英文文献自动打上 `discourseStatus = 'skipped'`，平滑回退，不阻断主流程；
3. **崩溃与异常断电**：服务重启时自动执行 `UPDATE works SET discourse_status = 'pending' WHERE discourse_status = 'processing'`，无缝重试未完成作业。
