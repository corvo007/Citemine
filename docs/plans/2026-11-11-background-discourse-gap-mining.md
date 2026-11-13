# 后台文献修辞分析与未解决空白（Research Gaps / Unmet Needs）自动化挖掘规划

> **状态**：待实现（已加入待办）  
> **提出时间**：2026-11-11  
> **实证支持**：基于 263 篇生命科学与医学论文（6,046 句）的引言篇章修辞（Swales CARS）实证分析（详见 `biomedical_rhetoric_meta_analysis.md`）

---

## 1. 动机与背景 (Why)

### 1.1 痛点与实证发现
在传统的学术文献检索与 Deep Research 中：
1. **现有文献综述易流于表面**：很多 AI 综述只罗列“别人做了什么”，难以一针见血指出“当前领域公认的卡脖子难题、争议焦点与尚未解决的瓶颈（Research Gaps / Unmet Needs）”。
2. **263 篇生科论文实证支撑**：
   - 生命科学论文的引言修辞呈现出极高规律性：**Move 2（Prior evidence & gaps）在 Q2（19.7%）和 Q3（20.1%）形成高度集中的双峰**；
   - **Q5（16.2%）和 Q4（12.0%）集中公布研究目的（Objective）**；
   - 借助 32B 参数级小模型（如 SiliconFlow `Qwen/Qwen2.5-32B-Instruct`），单篇引言（约 20~30 句）的完整修辞打标仅需 1~2 秒，且准确率极高（精准捕获 *However, remain elusive, despite, poorly understood, is not known* 等修辞标记）。

### 1.2 核心价值
利用论文入库后的后台闲置算力，异步对文献的引言章节进行轻量修辞解析，提前抽取并结构化存储文献所指认的**研究空白（Research Gaps）**与**未满足需求（Unmet Needs）**。
在 Deep Research 运行或快搜提问时，直接将这些高价值句子作为“领域卡脖子问题”的直接证据注入推理上下文，无需运行时实时从头翻找。

---

## 2. 架构与流程设计 (Design)

### 2.1 流水线位置：入库后异步批处理（Background Ingestion Hook）
不阻塞用户即时的检索与入库流程：
```
PDF / JATS 入库
    ↓
文本提取与切分（docext / JATS）
    ↓
向量化入库（LanceDB + SQLite 检索视图就绪）──> 用户立即可查
    ↓ (后台异步任务队列 / Idle Worker)
引言段落提取与切句（Q1~Q5 五等分位归一化）
    ↓
32B 模型批量打标（重点提取 Prior evidence & gaps 与 Objective）
    ↓
写入 SQLite `paper_discourse_annotations` 表
```

### 2.2 数据模型（SQLite）
```sql
CREATE TABLE IF NOT EXISTS `paper_discourse_annotations` (
    `id` TEXT PRIMARY KEY NOT NULL,
    `work_id` TEXT NOT NULL,
    `sentence_index` INTEGER NOT NULL,
    `quintile` TEXT NOT NULL, -- 'Q1', 'Q2', 'Q3', 'Q4', 'Q5'
    `rhetorical_role` TEXT NOT NULL, -- 'prior_evidence_gap', 'objective', 'finding', etc.
    `content` TEXT NOT NULL,
    `confidence` REAL DEFAULT 1.0,
    `created_at` TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (`work_id`) REFERENCES `works`(`id`) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS `idx_discourse_work_role` ON `paper_discourse_annotations` (`work_id`, `rhetorical_role`);
CREATE INDEX IF NOT EXISTS `idx_discourse_role` ON `paper_discourse_annotations` (`rhetorical_role`);
```

### 2.3 Deep Research 阶段的消费机制
在 Deep Research 的 **State of the Art / Controversy Analysis（现状与争论综合）** 阶段：
1. **聚合特定主题文献的 Gaps**：从当前主题召回的文献中，提取出所有 `rhetorical_role = 'prior_evidence_gap'` 的高置信度句子；
2. **聚类与裁决**：将这些 Gaps 输入 LLM 进行归纳，形成结构化报告章节：“当前学术界公认的未满足需求与核心争议”；
3. **精准溯源**：每一条 Gap 均能精确溯源到具体论文引言的原句。

---

## 3. 实施计划 (Roadmap)

- [ ] **Phase 1: 引言修辞提取器模块封装**
  - 在 `src/Services/Discourse/` 下建立 `IntroductionDiscourseParser.ts`；
  - 复用 `batch_annotate_32b.py` 中验证成熟的 Prompt 优先级与轻量解析逻辑。
- [ ] **Phase 2: 数据库表与迁移**
  - Drizzle ORM 定义 `paperDiscourseAnnotations` 表；
  - 接入 `IngestionPipeline` 的后置非阻塞触发器。
- [ ] **Phase 3: 存量文献后台回填脚本**
  - 编写 `scripts/backfill-discourse-annotations.ts`，用于平稳跑完本地已有库文献。
- [ ] **Phase 4: Deep Research 争论与空白综合工具接入**
  - 在 DR Planner / Evidence Synthesizer 中增加针对 `prior_evidence_gap` 的专用透传通道。
