# Session Handoff: 2026-04-27

> DR 基线复测 + Context Compaction 重设计 + 模拟同行评审

## 本次会话完成的工作

### 1. DR 基线调查与复测

**调查**（`docs/plans/2026-04-27-dr-baseline-report.md`）：汇总了 4 份历史 DR 报告、4 份事件日志、86 份 trace 文件、E2E/eval 报告和质量规划文档，建立了完整的 DR 质量基线。

**复测结果**：同题（CRISPR delivery methods）重跑 DR，首次完整跑完（之前 crash at evaluator step 6）。

| 指标 | 03-30 baseline | 04-27 复测 | 变化 |
|------|---------------|-----------|------|
| 总时间 | 35 min (crash at 48 min) | **28.1 min** | -20%，首次完整 |
| 字数 | 4,497 words | **7,706 words** | +71% |
| 入库论文 | 17 | **40** | +135% |
| 论文覆盖率 | 47% (8/17) | **100% (33/33)** | +53pp |
| 比较表格 | 0 | **2** | 达标 |
| 成本 | ~$2.80 | **$0.39** | -86% |
| E2E 检查 | 21/22 | **22/22** | ALL PASSED |
| Peak ctx utilization | 113% of 131K | **10% of 1049K** | 安全 |
| Compaction crash | evaluator step 6 | **零 crash** | 修复 |

快搜也做了同题复测（GLP-1 Online）：时间持平（140s），答案长度 +71%（4,220→7,200 chars），结构从叙述性段落升级为 7-Step 机制链 + 三级证据评估。

### 2. Context Compaction 重设计

**问题**：旧 compaction 按消息条数切割，拆分了 batch_execute 的 tool_calls ↔ tool response 配对 → evaluator crash（400 error）。

**修复**（`docs/plans/2026-04-27-context-compaction-redesign.md`）：

| 改动 | 文件 | 内容 |
|------|------|------|
| Turn-based compaction | `ContextCompression.ts` | 完全重写：`parseTurns()` 解析原子 turn、`validateMessageStructure()` 检查三家 API 硬约束（OpenAI/Anthropic/Gemini）、summarizer context window 保护、role alternation 动态修复、snapshot+validate+rollback |
| Circuit breaker | `AgentLoop.ts` | `compactionFailures` 计数器，连续 3 次失败后禁用 |
| Model alias 修复 | `ModelCapabilities.ts` | 删除 12 个 FALLBACK 硬编码，加 `MODEL_ALIASES`（deepseek-reasoner→deepseek-v4-flash 1M）|
| Bundle 更新 | `resources/model_capabilities.json` | 最新 OpenRouter 720 模型快照 |

**三家 API 消息结构约束调研**（来自并行 research agent）：

- 共同硬规则：tool response 必须紧跟 tool_calls、N 个 calls 必须有 N 个 response、孤立 tool 禁止
- Anthropic/Gemini 额外要求角色严格交替（OpenAI 宽松）
- 安全操作确认：截短 tool content ✅、整组删除 ✅、替换为 summary ✅（需维护交替）

### 3. 模拟同行评审

**评审报告**（`docs/plans/2026-04-27-dr-evaluation-report.md` §8-§9）：5 位模拟审稿人全票 Reject（36.0/100），识别出：

| 问题 | 级别 | 根因（CiteMine 侧） |
|------|------|---------------------|
| 引用系统断裂（[E] 是 section-local 编号） | CRITICAL | Writer assembly 的 [E]→[ctx-xxx]→[N] 映射链失败 |
| 文献覆盖不足（33 篇 vs 需要 100+） | CRITICAL | 搜索轮次/query 策略不够广 |
| 无检索方法论 | MAJOR | Writer prompt 未要求 Methods 段落 |
| 无原创分析框架 | MAJOR | Writer prompt 未引导构建决策树/比较矩阵 |
| mRNA > RNP 泛化基于单一研究 | DA-CRITICAL | 缺少泛化结论检测 |
| 系统性 pro-LNP 偏向 | DA-CRITICAL | 缺少证据对称性检查 |
| 缺失转化维度（监管/制造/成本） | MAJOR | outline prompt 未包含转化 sections |

### 4. 发现的其他问题

- **DeepSeek v4 迁移**：`deepseek-reasoner` 现路由到 `deepseek-v4-flash`（1M context），2026/07/24 退役。已加别名映射，但模型配置仍是旧名——7 月前需迁移到 `deepseek-v4-flash` / `deepseek-v4-pro`
- **MuPDF 警告噪音**：`"structure tree broken, assume tree is missing"` 63 次。PDF 质量问题，不影响文本提取，可加 stderr filter
- **Writer Phase 2-5 非流式**：outline/fact/section/coherence 用 `chatComplete` 无增量输出。Phase 3（section generation）改流式收益最大。已记入 CLAUDE.md 已知问题表
- **Evidence handoff 代码存在但效果不佳**：`collectEvaluatorEvidence` 被调用，evidence 被预填到 Writer，但 Writer 仍从零 search_library 10 次。需调查是传递的 evidence 不够还是 prompt 未引导利用
- **fact extraction 已删除**：`dr_writing_facts` 事件名有误导性——实际只是 evidence allocation 统计，不是 LLM 提取的 facts。Section writer 拿到的是原始 evidence chunk 全文

## 代码改动清单

| 文件 | 改动 | 状态 |
|------|------|------|
| `src/Services/Query/DeepResearch/ContextCompression.ts` | 完全重写：turn-based compaction + validateMessageStructure + summarizer ctx protection | ✅ tsc 通过 + DR E2E 验证 |
| `src/Services/Query/DeepResearch/AgentLoop.ts` | +10 行：compactionFailures 计数器 + 两个 call site 传入 | ✅ |
| `src/Lib/ModelCapabilities.ts` | 删除 FALLBACK 硬编码，加 MODEL_ALIASES，查不到时 warn | ✅ |
| `resources/model_capabilities.json` | 更新为最新 OpenRouter 快照 | ✅ |
| `CLAUDE.md` | 加入 "DR Writer Phase 2-5 非流式" 已知问题 | ✅ |
| `docs/plans/2026-04-27-dr-baseline-report.md` | DR 基线调查报告（新建） | ✅ |
| `docs/plans/2026-04-27-context-compaction-redesign.md` | Compaction 重设计文档（新建） | ✅ |
| `docs/plans/2026-04-27-dr-evaluation-report.md` | DR 产出质量评估 + 模拟同行评审（新建） | ✅ |

**未提交**。所有改动在工作区，等用户验证后提交。

## 下一步优先清单

| 优先级 | 任务 | 预估 | 说明 |
|--------|------|------|------|
| **P0** | 修复引用映射（[E]→[ctx-xxx]→[N]） | 2h | Writer assembly bug，审稿全票 CRITICAL |
| **P0** | 禁用 s2_recommendations | 5min | 75s 耗时 + 0.2% survival，provenance 已确认 |
| **P1** | 自动生成 Methods 段落（从 trace 数据） | 1h | 审稿全票 MAJOR |
| **P1** | Evidence handoff 调优 | 2h | Writer 仍从零搜索 4 min |
| **P1** | 增加搜索轮次 / query 策略优化 | 调研 | 33→100+ 篇覆盖 |
| **P2** | Writer outline 引导原创分析框架 | 1h | 审稿 MAJOR |
| **P2** | 模拟审稿 → 自动修订闭环（见下方详述） | 调研+设计+实施 | DR 质量的下一个大跃升 |
| **P2** | DeepSeek v4 模型配置迁移 | 30min | 7/24 前完成 |
| **P3** | MuPDF stderr filter | 15min | 降噪 |

## 模拟审稿 → 自动修订闭环（详细设计方向）

### 背景

2026-04-27 手动跑了一次完整的模拟同行评审（5 位审稿人，full review mode），结果：全票 Reject（36/100），但识别出的问题**全部可分类为可执行的工程改进项**（代码 bug / 搜索策略 / prompt 改进）。这证明审稿环节不只是"好看的报告"——它是**自动化质量反馈环**的核心组件。

2026-04-27 调研确认：市面学术 AI 产品分为两个不相交的赛道，没有一个把生成和审稿接在一起形成闭环。这是 CiteMine 的差异化机会。

### 竞品调研（2026-04-27）

#### "审稿"赛道（review only，不接生成管线）

| 产品 | 机制 | 局限 |
|------|------|------|
| [Google ScholarPeer](https://research.google/blog/improving-the-academic-workflow-introducing-two-ai-agents-for-better-figures-and-peer-review/)（2026-04）| 最先进——sub-domain historian（实时文献 grounded）+ baseline scout（对抗性审计缺失基线）+ multi-aspect Q&A 验证技术声明 | **独立审稿工具**，不接入任何生成管线。审的是人写的论文，不审 AI 生成的 |
| [Stanford Agentic Reviewer](https://paperreview.ai/)（Andrew Ng 团队）| arXiv grounded review，免费。灵感来自一个学生论文被拒 6 次、3 年才拿到反馈的经历 | 独立工具，无修订闭环。审稿后人自己改 |
| [Nature AI 审稿系统](https://www.nature.com/articles/d41586-026-00536-6)（2026-02，Nature Machine Intelligence）| 5 个模型帮人类审稿人写更建设性的评论 | 辅助人类审稿人，不做自动修订 |
| [Review-it.ai](https://review-it.ai/) | 通用 AI 审稿 | 不接入检索管线，无 domain grounding |

**共同局限**：只做 review 的后半段（给意见），不做前半段（搜索+生成），更不做修订。

#### "生成"赛道（generate only，不审稿）

| 产品 | 机制 | 质量验证 |
|------|------|---------|
| [Elicit](https://elicit.com/) | 搜索+提取+综述。Claude Opus 4.5 做数据提取。Systematic Review workflow 支持 500 篇 | **无审稿环节**。[Bernard 2025 研究](https://aarontay.substack.com/p/what-academic-deep-research-is-really)发现搜索可重复性差、遗漏文章 |
| [Undermind](https://www.timeshighereducation.com/campus/beyond-search-how-ai-agents-are-redefining-research) | 迭代深度搜索 agent，GPT-4 判断相关性 | **搜索过程 100% 不透明**（[Aaron Tay 评测](https://aarontay.substack.com/p/google-scholar-vs-other-ai-search-tools)），不可复现。无生成后质量验证 |
| [Consensus](https://aarontay.substack.com/p/a-2025-deep-dive-of-consensus-promises) | ~200M 论文搜索 + Consensus Meter（yes/no/possibly）| 只做搜索不做综述生成。Meter 是统计方向而非质量审查 |
| ChatGPT/Gemini/Perplexity Deep Research | 自主搜索 30 min + 综合报告 | **极易捏造引用**（[Aaron Tay 原话](https://aarontay.substack.com/p/what-academic-deep-research-is-really)："extremely prone to fabricating fake references"）。无审稿环节 |
| [Paperguide](https://paperguide.ai/) | 深度研究 + 全文生成 + 引用管理 | 无质量闭环 |

**共同局限**：生成后即输出，无质量审查、无修订循环、无偏向检测。

#### 唯一接近闭环的：academic-research-skills

[academic-research-skills](https://github.com/Imbad0202/academic-research-skills)（Claude Code skill 包）有 research → write → review → revise → finalize 的完整 pipeline + integrity verification gate + collaboration depth scoring。但它是 skill 配置而非产品级实现，且 review 是通用 LLM 审稿——不会去搜缺失论文、不验证引用完整性、不做 domain-grounded 对抗性审计。

#### CiteMine 的差异化位置

| 维度 | "审稿"赛道产品 | "生成"赛道产品 | CiteMine（目标） |
|------|--------------|--------------|----------------|
| 文献检索 | ❌ 不做 | ✅ 做（质量参差） | ✅ 跨源检索 + 全文获取 + 段落级 embedding |
| 综述生成 | ❌ 不做 | ✅ 做（单次输出） | ✅ 多 agent 生成 + 结构化写作 |
| 引用可溯源 | N/A | ⚠️ 部分（Elicit/Consensus）/ ❌ 捏造（GPT/Gemini） | ✅ 100% 可溯源到原文段落 |
| 质量审稿 | ✅ 做（独立工具） | ❌ 不做 | ✅ **Domain-grounded 审稿**（搜缺失论文、验证引用映射、检测偏向） |
| 自动修订 | ❌ 不做 | ❌ 不做 | ✅ **结构化修订清单 → 定向 rewrite → re-review** |
| 搜索透明性 | N/A | ❌ Undermind 100% 黑盒 / ⚠️ Elicit 部分透明 | ✅ 完整 trace 记录每个 provider 的查询和结果 |

**核心洞察**：市面上的"审稿"和"生成"是两个不相交的赛道。Google ScholarPeer 是最先进的审稿 agent，但它审人写的论文。Elicit 是最先进的生成工具，但它不审自己的输出。**没有一个产品把 domain-grounded 审稿接入生成管线形成闭环。** 这不是"谁的 LLM 更好"的竞争——是"谁有质量闭环"的竞争。

### 目标架构

```
DR Orchestrator
  ├── Phase 1-4: Coordinator → Researchers → Evaluator → Writer (现有)
  │                                                        ↓
  │                                                   初稿生成
  │                                                        ↓
  ├── Phase 5: 审稿 Agent 团队 (新增)
  │     ├── Domain Reviewer     — 文献覆盖、关键缺失论文、领域准确性
  │     ├── Methodology Reviewer — 引用完整性、统计充分性、表格质量
  │     └── Devil's Advocate    — 偏向检测、泛化挑战、证据对称性
  │                 ↓
  │          Editorial Synthesis → 结构化修订清单
  │                 ↓
  ├── Phase 6: 定向修订 (新增)
  │     Writer 按修订清单执行 targeted rewrite
  │     - 不是全文重写，只改被标记的段落
  │     - 补充搜索缺失论文（按 Domain Reviewer 清单）
  │     - 修正引用映射（按 Methodology Reviewer 指出）
  │     - 加入限定语（按 Devil's Advocate 要求）
  │                 ↓
  ├── Phase 7: Re-review (新增)
  │     快速验证：修订是否到位
  │     - 检查每项修订是否 FULLY_ADDRESSED / PARTIALLY / NOT_ADDRESSED
  │     - 决定：Accept / Minor / Major（再循环）
  │                 ↓
  └── 输出最终报告
```

### 与现有 Evaluator 的关系

当前 Evaluator 做的是**生成前**的质量把关（evidence 够不够 → 够则进 Writer，不够则补充搜索）。

审稿 Agent 做的是**生成后**的质量把关（报告写好了 → 审各个维度 → 给修订清单）。

两者互补，不替代。但可以共享基础设施：
- 都需要 search_library 工具（Evaluator 验证 evidence，Reviewer 验证文献覆盖）
- 都需要 get_paper_details（Evaluator 验证论文质量，Reviewer 检查缺失论文）
- 都可以复用 AgentLoop + Todo 工具做结构化工作流

### 审稿 Agent 的具体职责

**Domain Reviewer**：
- 输入：完整报告 + 论文库元数据（title/journal/year/DOI/citation_count）
- 检查：关键缺失论文（领域常识 + 高被引论文 + 最新临床数据）
- 检查：各平台/话题覆盖是否均衡（不偏重某一方向）
- 输出：缺失论文清单（带 DOI 或搜索 query）+ 覆盖不均衡的段落标记

**Methodology Reviewer**：
- 输入：完整报告 + References 列表
- 检查：引用映射完整性（每个 inline citation 是否可追溯到 References）
- 检查：定量声明是否有 CI/p-value/effect size
- 检查：表格完整性（该有的数据是否有）
- 检查：是否有 Methods 段落描述搜索策略
- 输出：引用错误清单 + 统计缺失清单 + 表格补充建议

**Devil's Advocate**：
- 输入：完整报告 + 论文库
- 检查：核心结论是否基于充分证据（vs 单一研究泛化）
- 检查：叙事是否有系统性偏向（所有 section 是否收敛到同一结论）
- 检查：是否讨论了反面证据和替代解释
- 输出：偏向检测报告 + 泛化结论标记 + 缺失反面证据清单

### 修订清单格式

审稿 Agent 输出统一格式的结构化修订清单，可直接传给 Writer：

```typescript
interface RevisionItem {
  id: string;                    // "R1-1", "R2-3", "DA-2"
  reviewer: "domain" | "methodology" | "devils_advocate";
  priority: "required" | "suggested" | "nice_to_fix";
  type: "missing_literature" | "citation_error" | "overgeneralization" | "bias" | "missing_section" | "table_gap" | "statistical_gap";
  section: string;               // "Section 3" or "Discussion"
  description: string;           // 具体问题描述
  action: string;                // 具体修订指令
  searchQuery?: string;          // 如果需要补充搜索，提供 query
  targetDoi?: string;            // 如果是缺失特定论文
}
```

### 实施阶段

**阶段 1：最小验证（~1 天）**
- 实现 3 个审稿 Agent 的 prompt（不需要新代码框架——复用 AgentLoop + 现有工具）
- 手动触发：DR 跑完 → 手动调用审稿 → 看输出质量
- 目标：验证 LLM 审稿人能否稳定产出结构化修订清单

**阶段 2：修订闭环（~2 天）**
- Orchestrator 加 Phase 5-6：Writer 初稿 → 审稿 → 修订清单 → Writer targeted rewrite
- 修订不走 AgentLoop（太重）——直接用 chatComplete per section
- 补充搜索走现有 search_online + ingest_papers 管线

**阶段 3：自动判定与循环（~1 天）**
- Re-review Agent 快速检查修订是否到位
- Accept → 输出。Minor → 再修一轮。Major → 最多循环 2 次后强制输出（防无限循环）
- 成本预算控制：审稿+修订的 token 成本不超过初稿生成的 50%

### 成本估算

当前 DR 全流程 $0.39（AgentLoop 部分）。审稿 3 个 Agent 各读全文（~8K words ≈ 12K tokens input）+ 输出审稿意见（~3K tokens each）：
- 3 × (12K input + 3K output) ≈ 45K tokens ≈ $0.007（v4-flash 定价）
- 修订阶段：7 sections × 局部修订 ≈ 50K tokens ≈ $0.008
- Re-review：1 × 15K tokens ≈ $0.002
- **总审稿+修订成本 ≈ $0.02**，占初稿成本的 ~5%

几乎免费。瓶颈不在成本，在延迟（额外 3-5 分钟）。

### 与竞品的差异化

| 产品 | 生成 | 质量闭环 | 可溯源 |
|------|------|---------|--------|
| Undermind | DR 报告 | ❌ 无 | 部分（引用但不验证） |
| Elicit | 摘要+提取 | ❌ 无 | 部分 |
| Consensus | 快搜摘要 | ❌ 无 | 是 |
| ScholarAIO | DR 报告 | ❌ 无 | 部分 |
| **CiteMine（目标）** | **DR 报告** | **✅ 审稿→修订→再审** | **✅ 全链路可溯源** |

这不是"谁的 LLM 更好"的竞争——是"谁有质量闭环"的竞争。审稿闭环产出的报告质量会随每轮修订显著提升，而竞品的输出质量完全取决于一次性 LLM 调用。

### 前置依赖

必须先修复的 P0 问题：
1. **引用映射**——审稿 Methodology Reviewer 需要能验证引用完整性，如果引用系统本身断裂则无法验证
2. **禁用 s2_recommendations**——减少搜索噪音，让审稿 Domain Reviewer 的"缺失论文"判断更准确

不依赖前端——审稿闭环完全在后端管线内运行。
