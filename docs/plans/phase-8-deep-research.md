# Phase 8: Deep Research — 多轮 Agentic 学术搜索

## 背景

E2E 质量评测（10 题 × 8 学科）显示当前单轮管线已产出综述级回答：
- 10/10 通过，平均 10.7 条证据 / 9.9 条引用 / ~4000 字符
- 弱点：paywall 论文无法获取全文（Q6 Climate 仅 3 条证据）
- 瓶颈是 **PDF access**，不是搜索覆盖

单轮管线对直接问题足够，但复杂研究型问题需要：
1. 子问题拆解（一个大问题涉及多个维度）
2. 证据审查（第一轮搜到的不够，需要补搜）
3. 质量加权综合（高 IF 期刊的结论优先）
4. 引用链追踪（A 引了 B，需要回去读 B）

## 对比 ChatGPT/Gemini Deep Research

| 维度 | ChatGPT/Gemini Deep Research | 本系统 |
|------|------------------------------|--------|
| 数据源 | 网页（Bing/Google） | **学术数据库原生**（S2、PubMed、arXiv 等 7 源） |
| 证据粒度 | 网页摘要/片段 | **论文段落级 chunk**（全文 OCR） |
| 引用可追溯 | URL 级别 | **句→段→论文→期刊**，每条证据标注来源 |
| 期刊质量 | 无概念 | **IF/SCI分区/预警 一等公民**（easyScholar） |
| 去重 | 无 | **DOI 去重 + content hash** |
| 可验证性 | 链接可能失效 | **本地全文存储**，永不失效 |
| 模型 | 固定（GPT-4o/Gemini 2.5 Pro） | **可配置**，用户选择模型和成本 |

核心差异化：**学术原生 + 期刊质量感知 + 段落级可验证引用**。

## 双模式架构

### 模式定义

| 模式 | 用途 | 耗时 SLO | LLM 成本 |
|------|------|----------|----------|
| `search` | 直接问题、快速查找 | ≤60s | ~$0.01 |
| `deep_research` | 综述型问题、多维度分析 | ≤10min | ~$0.10-0.30 |

两种模式**共享全部基础设施**（搜索、下载、OCR、embedding、检索、精排），区别仅在编排逻辑和 LLM 角色。

### 系统架构

```
POST /api/queries  { mode: "search" | "online" | "deep_research" }
         │
         ▼
  ┌─────────────────┐
  │ QueryRouter.ts  │  ← 新增：模式分发（~20 行）
  └────┬────────┬───┘
       │        │
  search/online  deep_research
       │        │
       ▼        ▼
┌──────────┐ ┌──────────────────────────────────┐
│ Query    │ │ DeepResearchExecutor.ts          │ ← 新增
│ Executor │ │                                  │
│ (现有,   │ │  1. Decompose (LLM)              │
│  不修改)  │ │     → 3-5 sub-questions          │
│          │ │     → search strategies           │
│          │ │     → quality requirements         │
│          │ │                                  │
│          │ │  2. Round Loop (max 3 rounds)     │
│          │ │     ┌─ search (复用 SearchDispatch)│
│          │ │     ├─ filter (复用 OnlineFilter)  │
│          │ │     ├─ download+OCR (复用 workers) │
│          │ │     ├─ retrieve (复用 LocalRetrieval)
│          │ │     ├─ rerank (复用 Reranker)      │
│          │ │     │                              │
│          │ │     └─ Review (LLM)               │
│          │ │        → sufficient? → synthesize  │
│          │ │        → gaps? → refine queries    │
│          │ │          → next round              │
│          │ │                                  │
│          │ │  3. Synthesize (LLM, 质量加权)     │
│          │ │     → 高 IF/Q1 结论优先            │
│          │ │     → 冲突时标注期刊等级            │
│          │ │     → 每句话有引用                  │
└──────────┘ └──────────────────────────────────┘
```

## LLM 角色设计

### 设置结构

```typescript
llm: {
  // ── 共享角色 ──
  planner: LlmConfig,       // 查询规划 + 多查询扩展（flash-lite 够用）
  classifier: LlmConfig,    // 相关性过滤（flash-lite 够用）

  // ── Search 模式 ──
  answer: LlmConfig,        // 单轮回答（flash-lite 可以）

  // ── Deep Research 模式 ──
  deepResearch: LlmConfig,  // 拆解 + 审查 + 综合（必须强模型）
}
```

**设计原因**：
- planner/classifier 是轻量任务（输出短、逻辑简单），flash-lite 足够，两种模式共用
- Search 的 answer 和 Deep Research 的拆解/审查/综合是不同级别的任务
- Deep Research 的三个 LLM 步骤（Decompose/Review/Synthesize）需要同等推理能力，共用一个配置合理
- 用户可以为 Deep Research 选择更贵但更强的模型（gemini-2.5-pro / claude-sonnet / gpt-4o）

### 各角色用途

| 角色 | Search 模式 | Deep Research 模式 | 推荐模型 |
|------|------------|-------------------|----------|
| `planner` | 查询规划 | 查询规划 | flash-lite |
| `classifier` | LLM 过滤 | LLM 过滤 | flash-lite |
| `answer` | 回答生成 | — | flash-lite |
| `deepResearch` | — | 拆解 + 审查 + 综合 | gemini-2.5-pro / sonnet |

## 新增模块

### 1. `QueryRouter.ts`（~20 行）

模式分发：

```typescript
export async function executeQuery(
  queryId: string,
  question: string,
  mode: "search" | "online" | "deep_research",
  filters: QueryFilters | undefined,
  write: SseWriter,
): Promise<void> {
  if (mode === "deep_research") {
    return deepResearchExecute(queryId, question, filters, write);
  }
  return queryExecute(queryId, question, mode, filters, undefined, write);
}
```

### 2. `Decomposer.ts`（~80 行）

子问题拆解（1 次 LLM 调用）：

```typescript
interface SubQuestion {
  question: string;           // 子问题
  searchQueries: string[];    // SearchDispatch 的搜索词
  minQualityTier?: number;    // 期刊质量下限（1-5）
  preferredDatabases?: string[]; // 优先搜索源
}

interface DecompositionResult {
  subQuestions: SubQuestion[];
  overallStrategy: string;    // 综合策略描述
}

export async function decomposeQuestion(
  question: string,
  llmConfig: LlmConfig,
): Promise<DecompositionResult>
```

Prompt 要点：
- 拆成 3-5 个互补的子问题（不重叠）
- 每个子问题附搜索策略（关键词 + 限定词）
- 指定期刊质量要求（综述类用高 IF，方法类可放宽）
- 医学/生物类优先 PubMed，CS 类优先 arXiv/S2

### 3. `EvidenceReviewer.ts`（~80 行）

证据充分性审查（1 次 LLM 调用）：

```typescript
interface ReviewResult {
  sufficient: boolean;
  gaps: Array<{
    subQuestion: string;      // 哪个子问题证据不足
    reason: string;           // "只有 1 条低质量来源" / "缺少反面证据"
    refinedQueries: string[]; // 补搜 query
  }>;
  qualityAssessment: string;  // 整体证据质量评估
}

export async function reviewEvidence(
  originalQuestion: string,
  subQuestions: SubQuestion[],
  evidence: Evidence[],       // 当前已收集的证据（带期刊质量标签）
  llmConfig: LlmConfig,
): Promise<ReviewResult>
```

输入给 LLM 的每条证据带期刊质量标签：
```
[Evidence 3] (Nature, Q1, IF=64.8) — "AlphaFold2 achieves..."
[Evidence 7] (bioRxiv preprint, no IF) — "Our method shows..."
```

### 4. `DeepResearchExecutor.ts`（~200 行）

多轮编排核心：

```typescript
const MAX_ROUNDS = 3;
const EVIDENCE_TARGET_PER_SUBQ = 3; // 每个子问题至少 3 条证据

export async function deepResearchExecute(
  queryId: string,
  question: string,
  filters: QueryFilters | undefined,
  write: SseWriter,
): Promise<void> {
  const settings = getSettings();
  const drConfig = settings.llm.deepResearch;

  // Step 1: Decompose
  write("status", { step: "decomposing", detail: "Breaking down research question" });
  const decomposition = await decomposeQuestion(question, drConfig);
  write("status", { step: "decomposing",
    detail: `Identified ${decomposition.subQuestions.length} sub-questions` });

  // Step 2: Round loop
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const queries = round === 1
      ? decomposition.subQuestions.flatMap(sq => sq.searchQueries)
      : gaps.flatMap(g => g.refinedQueries);

    write("status", { step: `round_${round}`,
      detail: `Searching (${queries.length} queries)` });

    // 复用现有模块：search → filter → download → embed
    // ...

    // Retrieve + rerank from accumulated corpus
    // ...

    // Review evidence
    write("status", { step: "reviewing", detail: "Assessing evidence sufficiency" });
    const review = await reviewEvidence(question, decomposition.subQuestions, evidence, drConfig);

    if (review.sufficient || round === MAX_ROUNDS) break;

    write("status", { step: "gap_detected",
      detail: `${review.gaps.length} gaps found, starting round ${round + 1}` });
    gaps = review.gaps;
  }

  // Step 3: Quality-weighted synthesis
  write("status", { step: "synthesizing", detail: "Generating comprehensive answer" });
  // 使用 drConfig（强模型）而非 answer config
  // Evidence 按期刊质量排序，附 [Q1, IF=12.3] 标签
  // Prompt 指令：冲突时以高 IF 为准，每句有引用
}
```

## SSE 事件

不新增事件类型，复用 `status` + `step` 字段：

| step | 含义 | 模式 |
|------|------|------|
| `decomposing` | 拆解子问题 | deep_research |
| `round_N_search` | 第 N 轮搜索 | deep_research |
| `reviewing` | 证据充分性评估 | deep_research |
| `gap_detected` | 发现缺口，补搜 | deep_research |
| `synthesizing` | 质量加权综合 | deep_research |

前端可通过 `step` 前缀区分模式，展示更丰富的进度信息。

## 质量加权综合

### Evidence 标签化

传给 Synthesizer LLM 的每条证据附带质量元数据：

```
[ctx-1] (Nature Medicine, Q1, IF=82.9, 2024)
"Semaglutide reduced MACE by 20% in the SELECT trial..."

[ctx-5] (Frontiers in Pharmacology, Q2, IF=4.2, 2023)
"GLP-1 agonists show modest effects on..."

[meta-3] (bioRxiv preprint, no peer review)
"Our preliminary data suggests..."
```

### Synthesizer Prompt 关键指令

1. **Every factual claim MUST cite its source** — 无引用的论断不允许
2. **When sources conflict, state the conclusion from higher-impact journals first, then note the disagreement** — 冲突时高 IF 优先
3. **Clearly distinguish peer-reviewed findings from preprints** — 预印本单独标注
4. **Note when evidence is limited to abstracts only** — 摘要级证据标注 `[Abstract only]`

## 文件清单

| 文件 | 行数 | 状态 | 职责 |
|------|------|------|------|
| `src/Services/Query/QueryRouter.ts` | ~20 | 新增 | 模式分发 |
| `src/Services/Query/DeepResearchExecutor.ts` | ~200 | 新增 | 多轮编排 |
| `src/Services/Query/Decomposer.ts` | ~80 | 新增 | 子问题拆解 |
| `src/Services/Query/EvidenceReviewer.ts` | ~80 | 新增 | Gap 检测 |
| `src/Types/Settings.ts` | +10 | 修改 | 新增 `deepResearch` LLM config |
| `src/Routes/Queries.ts` | +5 | 修改 | 路由支持 `deep_research` mode |
| `src/Types/Query.ts` | +15 | 修改 | 新增 SubQuestion / ReviewResult 类型 |

现有文件**零修改**：SearchDispatch、OnlineSearch、LocalRetrieval、Reranker、LLM、Ingestion。

## 实施顺序

1. **Settings 扩展**：`deepResearch` LLM config + 类型定义
2. **Decomposer + EvidenceReviewer**：两个独立 LLM 模块
3. **DeepResearchExecutor**：编排逻辑，复用现有构建块
4. **QueryRouter**：分发层 + 路由更新
5. **验证**：用同样 10 题对比 search vs deep_research 质量差异

## 验证标准

用 Phase 7 评测框架（LLM-as-Judge）对比：

| 指标 | Search 基线 | Deep Research 目标 |
|------|-------------|-------------------|
| 证据数 | 10.7 | ≥15 |
| 引用密度 | 9.9/答案 | ≥20/答案 |
| Q1/高 IF 占比 | 未统计 | ≥50% |
| 子问题覆盖 | N/A | 100%（每个子问题 ≥3 条证据） |
| 弱点问题 (Q6) | 3 条证据 | ≥8 条（扩源 + 补搜） |

## 成本预估

| 步骤 | 模型 | 调用次数 | 预计成本/query |
|------|------|----------|---------------|
| Decompose | gemini-2.5-pro | 1 | ~$0.02 |
| Review (per round) | gemini-2.5-pro | 1-3 | ~$0.02-0.06 |
| Synthesize | gemini-2.5-pro | 1 | ~$0.05 |
| Planner + Classifier | flash-lite | 2 | ~$0.005 |
| **总计** | | 5-7 | **~$0.10-0.15** |
