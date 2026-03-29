# Stage 1: Prompt 优化

> Master plan: `docs/plans/2026-03-28-dr-quality-master-plan.md`
> 状态：**已实施**（2026-03-28），待 E2E 验证

## 目标

零架构改动，仅调 Prompt 和工具结果格式。建立质量 baseline，为后续 Stage 提供对比基准。

## 前置条件

无。可立即开始。

## Steps

### Step 1.1: Writer Prompt 增强

**文件**：`src/Services/Query/DeepResearch/Prompts.ts` (`buildWriterPrompt`)

**改动内容**：

在 Writer 系统 prompt 中追加：

```
## Report Requirements
- Minimum length: 4000 words (English) / 5000 characters (Chinese)
- Each section MUST cite ≥3 different papers with specific quantitative data
- Include 1-2 comparison tables when 3+ studies report the same metric (see format below)
- Discussion MUST analyze ≥2 cross-paper contradictions or debates
- References section: list ALL papers cited with [ctx-...] in the report

## Comparison Table Format
When comparing studies, use Markdown tables:
| Study | N | Key Finding | Effect Size | Journal |
|-------|---|-------------|-------------|---------|
| Author (Year) | ... | ... | ... | ... |
```

**预估**：~30 行

### Step 1.2: Evaluator Prompt 增强

**文件**：`src/Services/Query/DeepResearch/Prompts.ts` (`buildEvaluatorPrompt` 或 Evaluator.ts 的 task 格式化)

**改动内容**：

调整 sufficient 判定标准：
- 每个子问题需 ≥3 篇高质量论文（当前无硬性门槛）
- `medium` confidence 视为 gap，应触发第 2 轮研究
- 返回 gap 时必须附带具体搜索建议（不只是 "insufficient coverage"）

```
## Sufficiency Criteria
- Each sub-question requires ≥3 high-quality papers (Q1-Q2 journals or citation count ≥50)
- "medium" confidence = gap, must be included in gaps[] with specific search suggestions
- Return searchSuggestions for each gap: concrete queries the researcher should try next
```

**预估**：~15 行

### Step 1.3: Coordinator Prompt 增强

**文件**：`src/Services/Query/DeepResearch/Prompts.ts` (`buildCoordinatorPrompt`)

**改动内容**：

分解时为每个子问题指定：
- 最少论文目标数（如 ≥5 篇）
- 覆盖维度（方法论、临床数据、综述等）

```
## Decomposition Requirements
For each sub-question, specify:
- minimumPapers: target number of papers (typically 5-8)
- coverageDimensions: what aspects to cover (e.g., "methodology", "clinical outcomes", "review articles")
```

**预估**：~10 行

### Step 1.4: 语义引用锚（Evidence Block 格式）

**文件**：`src/Services/Query/DeepResearch/Tools.ts` (`executeSearchLibrary` 返回格式)

**改动内容**：

当前 `search_library` 返回 `RetrieveResult[]` 的 JSON，对 LLM 来说 `objectId` 是语义不透明的。改为格式化输出：

```
[E1] Smith et al. (2024), Nature Medicine (Q1, IF=87.2)
Finding: GLP-1 RAs reduced MACE by 14% (HR 0.86, 95% CI 0.79-0.94)
Source: ctx-42, p.7, score=0.89

[E2] Jones et al. (2023), JAMA (Q1, IF=63.1)
Finding: No significant difference in all-cause mortality (HR 0.97, p=0.34)
Source: ctx-108, p.12, score=0.82
```

LLM 引用 `[E1]` 而非 `[ctx-42]`——语义更丰富，LiRA 研究证实引用准确率从 0.14 提升到 0.76。

**实现**：在 `executeSearchLibrary` 返回前，将 `RetrieveResult[]` 格式化为文本（保留 JSON fallback 给 Writer 的证据分配阶段用）。添加 `formatEvidenceBlocks()` 工具函数。

注意：Writer 的 Phase 1（证据收集）仍需要结构化 JSON 来做证据预分配，所以这个格式化仅用于 Agent 阅读理解场景。可以通过一个参数控制（`format: "json" | "text"`），或在 Agent prompt 中说明两种格式。

**预估**：~30 行

## 验证

1. 跑一次 CRISPR 基因编辑载体 query（与之前 E2E 测试同题）
2. 对比指标：
   - 报告字数（目标 ≥4000 英文词）
   - section 数量
   - 每 section 平均引用数
   - 是否有对比表格
   - Discussion 是否包含矛盾分析
3. 记录 baseline 数据，供 Stage 4 对比

## 回滚策略

纯 prompt 改动，`git revert` 即可。不影响任何架构。
