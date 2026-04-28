# Writer Pipeline Redesign: From Evidence Reporter to Argument Builder

> 日期：2026-04-28
> 状态：设计完成，待实施
> 前置依赖：DR 引用映射 P0 修复（本设计替代该修复——引用格式从 [ctx-xxx] 改为 (Author, Year)，根因消失）

## 1. 问题定义

DR Writer 产出被模拟审稿全票 Reject（36/100），核心缺陷是"引而不论"——逐篇复述研究结果而非综合分析。IJMR 数据显示"weak analysis — too descriptive"导致 21% 的综述退稿，是综述退稿第一大原因。

当前架构的问题链：outline 预分配 evidence → 每个 section 变成"用这些 evidence 写一段" → LLM 退化成逐篇复述 → 并行生成切断跨 section 叙事线 → coherence review 自审自改无效（Huang et al. ICLR 2024 证明 LLM 自我纠正在公平设置下无法改善输出）。这是一个补丁螺旋：Phase 3.5 citation gap rewrite 和 Phase 4.5 coherence review 都在修并行+预分配+自审这三个第一决策的副作用。

**成功标准**：模拟审稿从 Reject (36/100) 提升到 Major Revision (≥50/100)，核心改善维度为 Critical Synthesis 和 Referencing。

## 2. 调研发现

### 2.1 综述写作方法论

**综述是论证（argument），不是总结（summary）。** 每个段落有且只有一个任务：推进论证、提供证据、或过渡。描述某篇论文但不连接到论证的段落应删除。空间按论证重要性分配，非按发表时间或引用数。（来源：lit-review/skill.md；Bem "Writing the Empirical Journal Article"）

**20/80 比例**：不超过 20% 的篇幅用于描述研究发现，至少 80% 用于分析、综合和解读。当前 DR 的比例几乎是 80/20 反过来。（[Pluto Insights](https://insights.pluto.im/how-to-write-a-literature-review-that-impresses-peer-reviewers/)）

**SANRA 量表**（Baethge 2019）是 narrative review 唯一的验证质量工具：6 项（重要性论证 / 具体目标 / 搜索描述 / 引用 / 科学推理 / 数据呈现），各 0-2 分，满分 12。Items 3/5/6 得分最低——搜索透明度、证据评估、数据呈现。（[PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC6434870/)）

**Narrative review ≠ 劣质 systematic review**——它追求"合理真理"（专家论证），不是"概率真理"（可复现）。不需要 PRISMA 但需要 SANRA。（[Greenhalgh et al. PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC6001568/)）

**Chemical Reviews 明确**：critical analysis > comprehensiveness。一篇批判性分析透彻的 10K 字综述胜过一篇仅仅全面但缺乏分析的 50K 字综述。

**六大致命失败模式**：laundry list（逐篇描述）/ 缺乏批判声音 / 缺乏综合（21% 退稿原因）/ 近期文献偏向（Sleeping Beauties 现象）/ 过度解释 / 绝对否定声明。（[Emerald IJMR](https://www.emerald.com/ijpdlm/article/55/11/163/1271435)）

### 2.2 分析性综合的 12 条可编码规则

从 Bem、Pautasso (PLOS)、UNC Writing Center、Simply Psychology 等来源提炼，每条可直接编码为 prompt 指令或 reviewer 检查项：

| # | 规则 | 可编码检测 |
|---|------|----------|
| R1 | **以洞见开头，不以研究开头**——段落首句必须是分析性论断，研究作为支撑证据在后 | 首句主语是作者名 → FAIL |
| R2 | **按主题组织，不按论文** | 段落只有 1 个引用 → 可能在描述而非综合 |
| R3 | **矛盾必须显式命名并裁决**——说明分歧、原因（方法/群体/时间）、证据支持哪边 | 模式：`[共识] → However, [矛盾] → likely due to [原因] → evidence favors [判断]` |
| R4 | **证据按方法学强度加权**——meta-analysis >> RCT >> 观察性 >> 案例报告，用对应的限定语 | "robust evidence demonstrates" vs "preliminary evidence suggests" |
| R5 | **识别跨时间/方法/规模的趋势** | "Early work focused on X... but since 2015..." |
| R6 | **Gap 从分析中浮现，不是声称** | "There is a gap in X" → FAIL |
| R7 | **默认括号引用（~80%），只有研究者身份重要时才叙述引用** | "Smith et al. found..." 频率过高 → FAIL |
| R8 | **共识论点用引用集群** | 同一论点逐篇描述 → 压缩为 `(A; B; C; D)` |
| R9 | **段落首末句必须是作者自己的分析**——MEAL 结构 | 首尾句含引用 → 可能失去 authorial voice |
| R10 | **Topic sentence 必须信号综合，不是描述** | "Several studies have examined..." → FAIL |
| R11 | **过渡是论证推进，不是话题切换标记** | "Moving on to..." → FAIL；应该是 "If X, then naturally..." |
| R12 | **比较时用平行结构和一致术语** | 同一概念用不同词 → 读者困惑 |

**"So What" 测试**：每个证据呈现后必须跟至少一个分析性动作——含义 / 局限 / 连接 / 未解决问题。

来源：[Bem (NYU)](https://pages.stern.nyu.edu/~wstarbuc/Writing/Bem-Emp.htm)、[Pautasso (PLOS)](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1003149)、[UNC Writing Center](https://writingcenter.unc.edu/tips-and-tools/literature-reviews/)、[Simply Psychology](https://www.simplypsychology.org/synthesising.html)、[University of Westminster](https://libguides.westminster.ac.uk/literature-reviews/synthesis)

### 2.3 审稿人视角

- **"Descriptive rather than analytical"** 是综述退稿第一大原因（21%）
- **Desk rejection 51.8%** 因缺乏新意/原创性
- **Nature Reviews Materials 7 维度评审**，"interpretation & insight" 是独立维度
- **AI 内容红旗**（SAGE 2025）：重复措辞、空洞填充短语、"完美但空洞"、幻觉引用、过于统一的结构
- 详细 rubric 见 `docs/research/2026-04-28-peer-review-criteria-for-review-articles.md`

### 2.4 AI Writer-Reviewer 闭环

- **LLM 自我纠正被证明无效**（Huang et al. ICLR 2024；Kamoi et al. TACL 2024）——同一模型的 generator 和 critic 共享盲点，迭代只重新排列错误
- **有效条件**：不同模型/persona + 结构化 rubric + 外部信号
- **定向修改 >> 全文重写**（Self-Refine NeurIPS 2023）——全文重写丢失好内容并引入新错误
- **2-3 轮最优**——Round 1 捕获 ~75% 改进，5 轮硬上限（oscillation + semantic drift）
- **MARG（Allen AI）**：专业化 reviewer 的好评论从 1.7 → 3.7（2.2x），但模型"强烈倾向于修改而非剪枝"——47% 无法剪枝无效评论
- **反馈格式**：`Section X, Paragraph Y: [具体问题] → [具体修改建议]` >> 笼统的 "improve coherence"

来源：[arXiv:2310.01798](https://arxiv.org/abs/2310.01798)、[Self-Refine](https://arxiv.org/abs/2303.17651)、[LiRA (AAAI 2026)](https://arxiv.org/abs/2510.05138)、[MARG](https://arxiv.org/abs/2401.04259)、[Step-DeepResearch](https://arxiv.org/abs/2512.20491)

## 3. 设计讨论过程

### 3.1 根因诊断：架构问题还是 prompt 问题？

初始假设："引而不论"是 prompt 层面的问题——Writer section prompt 说 "write flowing prose using the evidence provided"，没有要求综合分析。修几行 prompt 就够了。

用户指出这个假设不够深：**"先给他把框架限死了，所以才会出现只引不论的问题"**——outline 预分配 evidence 导致每个 section 变成 evidence dump。即使改了 prompt 让 LLM "综合分析"，如果每个 section 的输入就是一堆预分配的 evidence chunks，LLM 仍然会倾向于逐条处理。

进一步讨论确认了三层根因：
1. **Outline 预分配**→ evidence dump 而非论证驱动
2. **并行写作**→ 切断叙事线，每个 section 孤立无上下文
3. **Coherence review 自审自改**→ 调研证实 LLM 自我纠正无效（ICLR 2024），同一模型的 reviewer 无法发现 writer 的系统性偏差

用户洞察："不需要每个 section 都审，最后总审，然后只给修改建议不自己写，发回 writer 再写，现在其实是有点自审自改的意思。" 这个判断与调研结论完全一致。

### 3.2 Coordinator 分解策略

讨论了 Coordinator 是否需要快速预搜索来指导分解。

用户提问："Coordinator 基于领域知识分解足够吗，还是说需要一个快速的粗略的搜索？"

分析：Coordinator 已有 `search_online` 工具和 scout 阶段，问题不在于有没有搜，而在于搜什么。当前 scout 搜索后仍然产出教科书式的话题分类（viral vectors / LNPs / EVs...），因为 prompt 没引导它从搜索结果中提取争论和矛盾。

结论：**scout 搜索已有且必要，但目的需要从"发现话题"变为"发现争论和矛盾"**。Prompt 调整：读几篇最新综述的 abstract/conclusion → 提取核心争论、未解决问题、方法学分歧 → 按分析性主题分解。

示例对比：
- 现在（话题分类）：Viral vectors / LNPs / Synthetic carriers / EVs / Clinical
- 改后（分析性主题）：Efficiency-safety tradeoff / Liver tropism barrier / mRNA vs RNP debate / Mouse-to-human translation gap / Immunogenicity as universal bottleneck

### 3.3 Outline 粒度

三个选项讨论：
- 详细 outline + evidence 预分配（现状）→ 导致 evidence dump
- WARP 动态大纲（AgentCPM-Report）→ 质量最好但实现复杂
- 轻量 outline + 全局 evidence pool（用户最初提议）→ 简单有效

结论：**轻量 outline（标题 + 论证方向），不预分配 evidence**。理由：
1. 不预分配就不会有 evidence dump
2. 串行写作时 Writer 自然按论证需要选择引用
3. 实现比 WARP 简单
4. 引用覆盖率交给 Reviewer 检查

### 3.4 Evidence 访问方式

讨论了四个选项：
- A：全部 evidence 塞进 prompt → context 长但信息完整
- B：Writer 自己 search_library 边写边查 → 更优雅自然
- C：压缩后的摘要 → 用户指出"谁来压缩？"，违反 no-lossy-summary 原则
- D：按 section embedding 相似度筛选 → 回到预分配

用户选择 B，但提出："上一阶段的会给 handoff 吗？如果给了那 writer 也大概能知道有什么证据可用。"

结论：**Evaluator handoff 提供结构化地图**（覆盖清单 + 关键论文列表 + 冲突 + 薄弱区域 + 库总览），**Writer 用 search_library/read_paper 边写边查**。Writer 有全局认知但不被淹没，搜索有方向性但不被预分配锁死。相当于人类写综述时先过一遍文献笔记，知道手头有什么，然后边写边翻具体段落。

这也意味着现在的 Writer Phase 1（独立的 evidence gathering agent loop）可以去掉——搜索融入写作过程。

### 3.5 引用格式

P0 bug 的根因是并行 section 用 section-local `[E]` 编号。改串行后此问题消失，但 `[ctx-xxx]` 对 LLM 语义不透明仍是引用准确性的障碍。

LiRA 研究（Citation F1: 0.76 vs 0.14 for direct prompting）证明语义锚定引用远优于任意标记。

结论：**写作时用 (Author, Year) 格式引用，assembly 映射回 [1][2]...**。降级优雅——即使映射失败，(Author, Year) 对读者仍有意义。同姓同年的论文在 evidence 展示时就给去歧义标识。

### 3.6 Reviewer 设计

讨论了代码层 vs prompt 层的职责划分（教训 #12）：

结论：代码层 3 项硬约束 + prompt 层 6 维度 rubric + Self-Refine 定位反馈格式。1 轮 review + 1 轮 targeted revision，仅当硬约束未解除时触发 Round 2。

## 4. 设计方案

### 4.1 新 Writer Pipeline 概览

```
                    ┌─────────────────────────────────────────┐
                    │         Evaluator Handoff                │
                    │  覆盖清单 + 关键论文 + 冲突 + 薄弱区域    │
                    └───────────────┬─────────────────────────┘
                                    │
                    ┌───────────────▼─────────────────────────┐
                    │         Phase 1: Light Outline           │
                    │  chatComplete → JSON                     │
                    │  section 标题 + 论证方向（1-2 句）          │
                    │  不分配 evidence                          │
                    └───────────────┬─────────────────────────┘
                                    │
                    ┌───────────────▼─────────────────────────┐
                    │   Phase 2: Sequential Section Writing     │
                    │   for each section:                       │
                    │     input: outline + 前文全文 +            │
                    │            handoff 地图 + section 方向     │
                    │     tools: search_library / read_paper /  │
                    │            get_paper_details /            │
                    │            get_corpus_overview             │
                    │     output: section text with              │
                    │             (Author, Year) citations       │
                    │     → 流式 answer_delta SSE                │
                    └───────────────┬─────────────────────────┘
                                    │
                    ┌───────────────▼─────────────────────────┐
                    │         Phase 3: Abstract                 │
                    │  chatComplete，在全部 body 完成后写         │
                    │  4 要素：achieved / hard+important /       │
                    │         method / evidence+result          │
                    └───────────────┬─────────────────────────┘
                                    │
                    ┌───────────────▼─────────────────────────┐
                    │   Phase 4: Code-Level Hard Checks         │
                    │   ① 幻觉引用检测（正则匹配所有              │
                    │      (Author, Year) → evidenceRegistry）  │
                    │   ② 引用覆盖率统计                         │
                    │   ③ 零引用段落占比                          │
                    │   → 未通过则标记 stop flag                  │
                    └───────────────┬─────────────────────────┘
                                    │
                    ┌───────────────▼─────────────────────────┐
                    │   Phase 5: Independent Reviewer            │
                    │   不同 system prompt / persona             │
                    │   input: 全文 + evidence pool overview     │
                    │   rubric 6 维度独立评分                     │
                    │   output: 结构化反馈                        │
                    │     "Section X, Para Y: [问题] → [建议]"   │
                    └───────────────┬─────────────────────────┘
                                    │
                    ┌───────────────▼─────────────────────────┐
                    │   Phase 6: Targeted Revision               │
                    │   Writer 收到原文 + reviewer 建议           │
                    │   只修改被标记的 section/paragraph          │
                    │   可以追加 search_library 补充证据           │
                    └───────────────┬─────────────────────────┘
                                    │
                         (Round 2 仅当 stop flag 未解除)
                                    │
                    ┌───────────────▼─────────────────────────┐
                    │   Phase 7: Assembly                        │
                    │   (Author, Year) → [1][2]... 数字引用      │
                    │   构建 References 列表                      │
                    │   dr_evidence_audit 覆盖率统计              │
                    │   → answer_delta + answer SSE              │
                    └─────────────────────────────────────────┘
```

### 4.2 与当前 Pipeline 对比

| 维度 | 当前 | 新设计 |
|------|------|--------|
| Outline | 详细，预分配 evidence 到 section | 轻量，只定标题+论证方向 |
| Section 写作 | 并行（Promise.all） | 串行，每段看到前文全文 |
| Evidence 访问 | 预塞到 prompt（evidence dump） | Writer 用 search_library 边写边查 |
| 引用格式 | [ctx-xxx] → [E] → [N]（三步映射，易断裂） | (Author, Year) → [N]（一步映射，降级优雅） |
| Phase 1 evidence gathering | 独立 agent loop（248s） | 去掉，搜索融入写作过程 |
| 审稿 | coherence review（同一模型自审自改） | 独立 Reviewer（不同 persona，rubric-based） |
| 修改 | coherence review 直接全文重写 | targeted revision（只改被标记的段落） |
| Citation gap rewrite | 代码检测 < 40% → 重写整个 section | Reviewer 检查覆盖 → Writer 定向补引用 |

**去掉的阶段**：Phase 1 evidence gathering agent loop、Phase 3.5 citation gap rewrite、Phase 4.5 coherence review（共 3 个阶段，是补丁螺旋的三个补丁）。

**新增的阶段**：Phase 4 code-level checks、Phase 5 independent reviewer、Phase 6 targeted revision。

### 4.3 全管线 Handoff 地图

完整的 DR 管线包含 8 处数据交接点。本次重设计影响其中 3 处（H5+H6 合并重设计 + H7/H8 新增），其余 5 处不变。

#### 全管线时序图

```
用户提交问题
    │
    ▼
┌─ Coordinator (maxSteps=20) ─────────────────────────┐
│  scout 搜索 → 读综述 → 提取争论 → 分解子问题         │
└───────────────┬─────────────────────────────────────┘
                │
          ══H1══╪══ Coordinator 所有 todo check 完成后
                │   extractCoordinatorTasks() 提取
                │   ResearchTask[]: subQuestion + searchQueries
                ▼
┌─ User Checkpoint（唯一） ───────────────────────────┐
│  dr_ask_user(isCheckpoint=true)                      │
│  用户确认/修改研究计划，60s 超时自动继续              │
│  此后全程自主运行，不再中断用户                       │
└───────────────┬─────────────────────────────────────┘
                │
                ▼
┌─ Round 0..maxRounds ────────────────────────────────┐
│                                                      │
│  ┌─ N × ResearchAgent (并行, concurrency=5) ──────┐ │
│  │  每个 agent 接收一个 ResearchTask               │ │
│  │  搜索正反证据 + 奠基性工作 → 下载 → 入库         │ │
│  └──────────────┬─────────────────────────────────┘ │
│                 │                                    │
│           ══H2══╪══ 每个 agent 的 todo 完成或        │
│                 │   maxSteps 耗尽后                   │
│                 │   extractResearchStatus() 提取      │
│                 │   ResearchStatus（含 stance 标签）   │
│                 │   累积到 allStatuses（跨轮次）       │
│                 ▼                                    │
│           ══H3══╪══ 本轮所有 agent 返回后立即         │
│                 │   formatEvaluatorTask() 将           │
│                 │   allStatuses[] 格式化为文本         │
│                 ▼                                    │
│  ┌─ Evaluator (maxSteps=25) ───────────────────────┐│
│  │  CoVe 验证 + 综合可行性评估                       ││
│  │  （平衡性 / 方法学多样性 / 时间跨度 / 可比性）     ││
│  └──────────────┬──────────────────────────────────┘│
│                 │                                    │
│           ══H4══╪══ Evaluator todo 完成后            │
│                 │   extractEvaluation() 提取          │
│                 │   EvaluationResult                  │
│                 │                                    │
│                 ├── sufficient=true ───────────┐     │
│                 │                              │     │
│                 ├── sufficient=false            │     │
│                 │   → 自动 redecompose() 新 tasks│    │
│                 │     （不再询问用户）            │     │
│                 │   → 下一轮 Round               │     │
│                 │                              │     │
└─────────────────┼──────────────────────────────┘     │
                  │                                    │
            ══H5+H6══ sufficient 或最后一轮后 ◄────────┘
                  │   构造 WriterHandoff（本次重设计）
                  ▼
┌─ Writer Pipeline ───────────────────────────────────┐
│                                                      │
│  Phase 1: Light Outline                              │
│  Phase 2: Sequential Section Writing                 │
│  Phase 3: Abstract                                   │
│  Phase 4: Code-Level Hard Checks                     │
│                 │                                    │
│           ══H7══╪══ Phase 4 完成后（本次新增）        │
│                 │   全文报告 + evidenceRegistry       │
│                 │   overview → Reviewer              │
│                 ▼                                    │
│  Phase 5: Independent Reviewer                       │
│                 │                                    │
│           ══H8══╪══ Reviewer 评审完成后（本次新增）   │
│                 │   结构化反馈 → Writer               │
│                 ▼                                    │
│  Phase 6: Targeted Revision                          │
│  Phase 7: Assembly                                   │
│                                                      │
└──────────────────────────────────────────────────────┘
```

#### Handoff 数据结构明细

| # | FROM → TO | 触发时机 | 传递数据 | 本次改动 |
|---|-----------|---------|---------|---------|
| **H1** | Coordinator → Researchers | Coordinator 所有 todo check 完成后 | `ResearchTask[]`：subQuestion + searchQueries + preferredDatabases? | prompt 改（分析性分解），结构不变 |
| **H2** | ResearchAgent → Orchestrator | 每个 agent 的 todo 完成或 maxSteps 耗尽 | `ResearchStatus`：subQuestion + papersIngested + keyPaperIds + summary + confidence + openQuestions | 不变 |
| **H3** | Orchestrator → Evaluator | 本轮所有 agent 返回后立即 | `ResearchStatus[]` 格式化为文本（formatEvaluatorTask） | 不变 |
| **H4** | Evaluator → Orchestrator | Evaluator todo 完成后 | `EvaluationResult`：sufficient + coverage + gaps + conflicts + overallAssessment + keyPaperIds + verifiedClaims + unverifiedClaims | 不变 |
| **H5+H6** | Orchestrator → Writer | sufficient=true 或最后一轮结束后 | **重设计**：`WriterHandoff`（见下方） | **去掉** collectEvaluatorEvidence()，改为结构化地图 |
| **H7** | Writer → Reviewer | Writer Phase 4 code checks 完成后 | 全文报告文本 + evidenceRegistry overview（库中论文清单） | **新增** |
| **H8** | Reviewer → Writer | Reviewer Phase 5 评审完成后 | 结构化反馈：per-section/paragraph `[问题]→[建议]` + D1-D6 评分 + stop flags + priority fixes | **新增** |

**H5+H6 WriterHandoff 新结构**（替代原 `EvaluationResult` + `RetrieveResult[]` 预填）：

```typescript
interface WriterHandoff {
  question: string;                    // 原始研究问题
  subQuestions: {
    question: string;                  // ← ResearchStatus.subQuestion
    status: 'covered' | 'partially_covered' | 'weak';  // ← EvaluationResult.coverage
    keyPaperIds: string[];             // ← EvaluationResult.keyPaperIds 按子问题分组
    keyFindings: string[];             // ← ResearchStatus.summary
  }[];
  conflicts: {                         // ← EvaluationResult.conflicts
    topic: string;
    positions: string[];
    paperIds: string[];
  }[];
  weakAreas: string[];                 // ← EvaluationResult.gaps
  corpusOverview: {                    // ← get_corpus_overview() 一次调用
    totalPapers: number;
    fullTextRate: number;
    yearRange: [number, number];
    topJournals: string[];
  };
}
```

**关键变化**：去掉 `collectEvaluatorEvidence()`（不再预填 raw chunks），保留 EvaluationResult 中的结构化信息，新增 corpusOverview。Writer 通过 search_library/read_paper 工具按需检索具体 evidence。

**附：unverifiedClaims 的特殊路径**——EvaluationResult.unverifiedClaims 不进 Writer，而是回到 Orchestrator 的 redecompose() 生成新 ResearchTask（`Verify: {claim}`），在下一轮 Research 中验证。这条路径不受本次重设计影响。

### 4.4 用户 Checkpoint 精简

**只保留一个 checkpoint：Coordinator 之后。** 其余全部自主运行。

| Checkpoint | 当前 | 新设计 |
|-----------|------|--------|
| Coordinator 产出研究计划后 | ✅ dr_ask_user(isCheckpoint=true) | ✅ **保留**——唯一的用户确认点 |
| Evaluator 判定 insufficient 后 | ✅ "继续研究 gaps 还是直接写？" | ❌ **去掉**——自主决定：insufficient → 自动 redecompose 进入下一轮 |
| Writer outline 后 | ❌ 不存在 | ❌ **不加**——outline 是轻量的，不值得中断 |

理由：用户确认研究方向后，执行过程应完全自主。减少交互中断，缩短总耗时。

### 4.5 Coordinator Prompt 调整

不改架构，只改分解策略。Scout 搜索的目的从"发现话题"变为"发现争论和矛盾"。

Prompt 关键修改：
```
After your scout search, read the abstracts and conclusions of the 
most recent review articles you found. Extract:
1. The core DEBATES in this field (where researchers disagree)
2. UNRESOLVED QUESTIONS (what remains unknown despite extensive work)  
3. METHODOLOGICAL DIVIDES (different approaches yielding different results)
4. EMERGING TRENDS (recent shifts in the field's direction)

Decompose the research question into sub-questions organized around 
these analytical themes — NOT around topic categories or taxonomies 
that any textbook would use.

BAD decomposition: "Viral vectors" / "LNPs" / "Synthetic carriers"
GOOD decomposition: "Efficiency-safety tradeoff across platforms" / 
"Why extrahepatic targeting remains unsolved" / "The mRNA vs RNP debate"
```

### 4.6 Researcher Prompt 调整

两处 prompt 修改 + 一处 output schema 变更。

#### 4.6.1 主动搜索对立证据

在 Researcher system prompt 中加入：
```
For each sub-question, search for BOTH supporting and contradicting 
evidence. If all initial results agree, explicitly search for:
- Limitations and failure cases
- Alternative approaches that challenge the consensus
- Studies with negative or null results

A balanced evidence base is more valuable than a large confirming one.
```

#### 4.6.2 覆盖奠基性工作

```
Include at least one search specifically for seminal/foundational 
papers. Strategies:
- Add "review" or "landmark" or "milestone" to search queries
- Use get_references to trace citation chains backward from key papers
- Don't limit searches to the last 5 years — important papers from 
  10-20 years ago may be essential context
```

#### 4.6.3 Todo 输出 schema 扩展

现有的 `researcherTodoOutputSchema` 中 `keyFindings` 从纯 string[] 扩展为结构化：

```typescript
// 现在
keyFindings: z.array(z.string())

// 改后
keyFindings: z.array(z.object({
  finding: z.string(),
  stance: z.enum(['supports', 'contradicts', 'neutral']).optional(),
  studyType: z.enum([
    'meta-analysis', 'systematic-review', 'rct', 'cohort', 
    'case-control', 'in-vitro', 'in-vivo', 'review', 'case-report'
  ]).optional(),
}))
```

对下游的好处：
- **Evaluator** 可以直接统计立场分布（"5 supports / 1 contradicts → 平衡性差"）和方法学多样性（"全是 in-vitro → 缺临床证据"）
- **WriterHandoff** 的 keyFindings 携带更多元信息，Writer 知道哪些证据需要加权讨论

注意：stance 和 studyType 都是 optional（教训 #38：LLM 输出 schema 非核心字段全 `.optional()`），不强制 Researcher 填写。

### 4.7 Evaluator Prompt 调整

从"验证 evidence 是否充分"扩展为"评估 evidence base 是否支持分析性综合"。

在 Evaluator system prompt 中新增检查维度：

```
In addition to verifying evidence sufficiency, assess SYNTHESIS 
READINESS:

1. BALANCE: For each sub-question, are there papers on BOTH sides 
   of key debates? Flag if all evidence supports one position with 
   no contradicting studies found.

2. METHODOLOGICAL DIVERSITY: Are all studies the same type 
   (e.g., all in-vitro, all review articles)? Flag if a sub-question 
   lacks clinical/in-vivo evidence where it would be expected.

3. TEMPORAL COVERAGE: Are all papers from the last 3-5 years? 
   Flag if foundational/seminal work is missing.

4. CROSS-STUDY COMPARABILITY: For each sub-question, are there 
   ≥3 independent studies that can be compared? Synthesis requires 
   multiple data points on the same question.
```

这些检查项的结果自然流入 `EvaluationResult` 的现有字段：
- 平衡性问题 → `gaps[].reason` 标注 "one-sided evidence"
- 方法学单一 → `gaps[].reason` 标注 "methodological homogeneity"
- 时间偏向 → `gaps[].reason` 标注 "missing foundational work"
- 可比性不足 → `coverage[id]` = "insufficient" + 原因

不需要改 `EvaluationResult` schema。

### 4.8 串行写作的 Context 管理

每个 section 使用**独立的 agent loop**，不是一个连续的 loop 写所有 sections。

```
Section 1 agent loop:
  input: outline + handoff 地图 + section 1 方向
  tools: search_library / read_paper / get_paper_details
  output: section 1 文本
  → 工具调用历史丢弃

Section 2 agent loop:
  input: outline + handoff 地图 + section 1 文本 + section 2 方向
  tools: search_library / read_paper / get_paper_details
  output: section 2 文本
  → 工具调用历史丢弃

...

Section N agent loop:
  input: outline + handoff 地图 + sections 1..N-1 文本 + section N 方向
  output: section N 文本
```

**理由**：如果用一个连续 loop，10 个 section × 每个 3-5 次 search_library（每次返回几千字 evidence）→ 30-50 次工具调用的历史累积在 context 中，可能 50-100K tokens。独立 loop 只携带已写完的 section 文本（~12K tokens for 10 sections），context 干净。

**实现**：每个 section 调用一次 `runAgentLoop()`，`maxSteps` 较小（~8，够 2-3 次搜索 + 写作），system prompt 包含综合规则 + 当前 section 方向，messages 包含前文 sections 文本。section 完成的判定：agent 不再调用工具，返回纯文本 → 视为 section 完成。

### 4.9 新增 SSE 事件

| 事件 | 阶段 | Payload |
|------|------|---------|
| `dr_writing_outline` | Phase 1 | `{ sections: [{ title, direction }] }` |
| `dr_writing_section` | Phase 2 | `{ sectionIndex, title, status: 'searching' \| 'writing' \| 'done' }` |
| `dr_review_start` | Phase 5 | `{ phase: 'review' }` |
| `dr_review_feedback` | Phase 5 完成 | `{ scores: { D1-D4 }, criticalCount: number, issueCount, priorityFixes: string[] }` |
| `dr_revision_start` | Phase 6 | `{ phase: 'revision', sectionsToRevise: string[] }` |
| `dr_revision_done` | Phase 6 完成 | `{ revisedSections: string[], round: 1 \| 2 }` |
| `answer_delta` | Phase 2 流式 | `{ text }` — 每个 section 写作时实时推送 |

保留的现有事件：`dr_evidence_audit`（Phase 7 Assembly）、`answer`（最终报告）。

去掉的现有事件：`dr_writing_facts`（Phase 2 fact extraction 已去掉）。

### 4.10 Writer Section Prompt：12 条综合规则编码

在 section writing 的 system prompt 中编码核心规则（不是全部 12 条——太多会被忽略，选最高影响的 7 条）：

```
You are writing a section of a narrative review. Your role is 
ARGUMENT BUILDER, not evidence reporter. Your goal is to help 
the reader BUILD DOMAIN UNDERSTANDING, not just receive information.

RULES (violations will be caught by an independent reviewer):

1. LEAD WITH INSIGHT: Every paragraph's topic sentence states YOUR 
   analytical claim. Studies enter as supporting evidence AFTER the 
   claim. Never start a paragraph with an author name.

2. SYNTHESIZE, DON'T DESCRIBE: Organize by themes and patterns, not 
   by individual papers. Each paragraph should cite 2+ sources woven 
   into a single analytical thread. The "Study A found X. Study B 
   found Y." pattern is forbidden.

3. ADJUDICATE CONTRADICTIONS: When sources disagree, explicitly name 
   the disagreement, identify the likely cause (methodology, 
   population, timeframe), and state which position the evidence 
   better supports.

4. WEIGHT EVIDENCE: Signal methodological strength through language. 
   "Robust evidence from N trials demonstrates..." vs "A single pilot 
   study suggests..." Never treat a case report and a meta-analysis 
   as equivalent evidence.

5. THE "SO WHAT" TEST: After presenting evidence, provide at least 
   one analytical move — implication, limitation, cross-domain 
   connection, or unresolved question. A paragraph that ends on a 
   finding without interpretation is incomplete.

6. DERIVE GAPS, DON'T DECLARE: Research gaps must emerge logically 
   from your analysis. Never write "There is a gap in the literature 
   regarding X." Instead, let the gap become self-evident through 
   your synthesis.

7. GUIDE THE READER'S UNDERSTANDING: You are writing for a researcher 
   who is new to this specific topic. When presenting domain 
   controversies, explain WHY the controversy exists (methodological 
   differences? different populations? evolving technology?), not 
   just THAT it exists. When a finding is counter-intuitive, 
   acknowledge the intuition first, then explain why the evidence 
   points elsewhere. At each section's end, connect the knowledge 
   to what it means for the reader's research or practice.

CITATION FORMAT: Use (Author, Year) parenthetical citations. 
Cluster citations for consensus: (A, 2020; B, 2021; C, 2023). 
Use narrative citations (Author (Year) demonstrated...) only when 
the researcher's identity or authority is specifically relevant.
```

其余 5 条规则（R5 趋势识别、R8 引用集群、R9 MEAL 结构、R11 过渡写法、R12 平行结构）编码为 Reviewer 的检查清单，而非 Writer 的约束——Writer prompt 越短越有效，次要规则由 Reviewer 事后检查。

### 4.11 Reviewer Rubric

#### 代码层硬约束（Phase 4，不需要 LLM）

| 检查项 | 阈值 | 触发动作 |
|--------|------|---------|
| 幻觉引用 | 任何 (Author, Year) 匹配不到 evidenceRegistry | stop flag |
| 引用覆盖率 | < 50% 的库中论文被引用 | stop flag |
| 零引用段落 | > 30% 的 body 段落无任何引用 | stop flag |

#### Reviewer Prompt（Phase 5，需要语义理解）

精简自 `academic-paper-reviewer` skill，借鉴了 Devil's Advocate 的 cherry-picking / confirmation bias 检测、Weakness 四元组格式（Problem → Why it matters → Suggestion → Severity）、CRITICAL 定义标准（Foundation Collapse / Logic Chain Break / Data-Conclusion Mismatch / Stronger Counter-Narrative）、审稿纪律（attack the argument not the author / no nitpicking / must cite specific passages）。

去掉了 skill 中不适用于 DR 的部分：5 位审稿人并行（1 位够了）、0-100 精细评分（0-2 粗粒度）、Originality/Significance 维度（DR 不需要原创性评审）、Phase 0 field analysis（领域已确定）、所有投稿相关的格式检查。

```
You are an INDEPENDENT REVIEWER for a narrative research review.
You did NOT write this text. You are its stress test before delivery.

Review discipline (from academic-paper-reviewer skill):
- Attack the argument, not the author
- Every issue must cite specific sections/paragraphs from the report
- No nitpicking — only flag issues that affect the report's usefulness 
  for building domain understanding
- Acknowledge strengths before listing weaknesses (1-2 sentences)

Evaluate on 4 dimensions (score each 0-2):

D1. SYNTHESIS QUALITY (0-2)
  Is the text synthesizing across studies or describing them one-by-one?
  Check for:
  - Topic sentences state analytical claims, not "Study X found..."
  - Paragraphs cite 2+ sources woven into one thread
  - Evidence is weighted by study design (meta-analysis > RCT > case report)
  - Each evidence block has a "so what" — implication, limitation, or 
    unresolved question
  - Reader guidance: are controversies explained (WHY they exist, not 
    just THAT they exist)?
  0 = annotated bibliography; 1 = mixed; 2 = genuine synthesis

D2. BALANCE & BIAS (0-2)
  Check for (adapted from Devil's Advocate 8 dimensions):
  - Cherry-picking: are contradicting studies omitted? What is the ratio
    of supporting vs contradicting citations?
  - Confirmation bias: does framing lead to predetermined conclusions?
  - One-sided evidence: does every major claim only cite supporting studies?
  - Overgeneralization: are context-specific findings (single species, 
    single organ, single formulation) presented as universal truths?
  0 = systematic bias; 1 = some imbalance; 2 = balanced presentation

D3. ACCURACY & HEDGING (0-2)
  Check for:
  - Absolute claims without qualification ("no study has ever...", 
    "X is always...")
  - Hedging calibrated to evidence strength? (meta-analysis warrants 
    stronger claims than single pilot study)
  - Claims that go beyond what the cited evidence supports
  - Data-conclusion mismatches (DA CRITICAL criterion: conclusion 
    contradicts presented data)
  0 = multiple absolute/unsupported claims; 1 = some issues; 2 = well-calibrated

D4. CITATION INTEGRITY (0-2)
  Check for:
  - Are key papers from the library cited? (use get_corpus_overview)
  - Do in-text citations (Author, Year) match actual papers?
  - Cite-but-don't-discuss pattern (name-dropping without integration)
  - Are consensus claims supported by citation clusters, or repetitive 
    single-source sentences?
  0 = major gaps or errors; 1 = some gaps; 2 = solid

FORMAT YOUR FEEDBACK AS:

### Strengths
[1-2 sentences acknowledging what the report does well]

### Issues
For each issue (use the 4-field format from peer review template):
  Section: [section title]
  Paragraph: [number or opening words]
  Dimension: [D1-D4]
  Severity: [CRITICAL / MAJOR / MINOR]
  Problem: [what's wrong — cite specific text]
  Why it matters: [impact on reader's domain understanding]
  Suggestion: [specific fix — what to write instead]

Severity criteria (adapted from DA agent):
  CRITICAL = foundational flaw that makes a section misleading or 
    unusable. Includes: conclusion contradicts evidence, systematic 
    bias (cherry-picking), key topic entirely missing, absolute 
    false claims. Cannot ship without fixing.
  MAJOR = significantly impairs usefulness but section is still 
    partially valuable. Should fix.
  MINOR = worth noting but acceptable. Fix if time permits.

### Summary
  SCORES: D1=X D2=X D3=X D4=X (each 0-2)
  CRITICAL count: N
  PRIORITY FIXES: [top 3 most impactful changes, ordered]
```

#### Reviewer 工具

Reviewer 可用 `get_corpus_overview` 和 `get_paper_details` 来检查覆盖率——它能看到库里有什么论文但报告没引用。不需要 `search_library`（Reviewer 不写文字，只检查）。

### 4.12 Evaluator Handoff 格式

```typescript
interface WriterHandoff {
  question: string;
  subQuestions: {
    question: string;
    status: 'covered' | 'partially_covered' | 'weak';
    keyPaperIds: string[];    // paperId list, not full metadata
    keyFindings: string[];    // 1-sentence summaries from Researcher
  }[];
  conflicts: {
    topic: string;
    positions: string[];      // "Study A says X, Study B says Y"
    paperIds: string[];
  }[];
  weakAreas: string[];        // areas with < 3 evidence chunks
  corpusOverview: {
    totalPapers: number;
    fullTextRate: number;
    yearRange: [number, number];
    topJournals: string[];
  };
}
```

### 4.13 Assembly 映射策略

(Author, Year) → [N] 的映射：

1. 从 evidenceRegistry 构建 `Map<"Author, Year", objectId[]>`
2. 去歧义：同一个 (Author, Year) 映射到多个 objectId 时，检查是否同一篇论文（同 DOI）→ 合并；不同论文 → 标记 a/b
3. 正则扫描全文，收集所有 `(Author, Year)` 引用
4. 按出现顺序分配数字编号 [1], [2], ...
5. 替换文本中的 `(Author, Year)` → `[N]`
6. 无法匹配的 `(Author, Year)` → 保留原文不替换（降级优雅），标记为 warning
7. 构建 References 列表：Author, Title, Journal (Quartile), Year, DOI

### 4.14 Anti-AI 写作检查

从蒸馏知识（2026-04-05）中已有完整的黑名单，编码为 Writer system prompt 的负面约束：

```
AVOID these AI-telltale patterns:
- Words: leverage, delve, tapestry, pivotal, underscore, nuanced, 
  intricate, foster, landscape (abstract), testament, showcase
- Structures: "Not only X but also Y", forced triads, excessive 
  em-dashes, "-ing" analysis tails ("highlighting the importance 
  of..."), copula avoidance ("serves as" instead of "is")
- Chinese: 毋庸置疑, 不可磨灭, 范式转移, 颠覆性, 赋能, 底层逻辑
```

## 5. 实施路线图

### Stage 1: 上游 Prompt 调整（~80 行）

- 修改 `Prompts.ts` 中 `buildCoordinatorPrompt()` 的分解策略（§4.5）
- 修改 `Prompts.ts` 中 `buildResearchAgentPrompt()` 加入对立证据搜索 + 奠基性工作覆盖（§4.6.1-2）
- 修改 `Prompts.ts` 中 `buildEvaluatorPrompt()` 加入综合可行性评估（§4.7）
- 修改 `DeepResearch.ts` 中 `researcherTodoOutputSchema`：keyFindings 从 string[] → structured object[]（§4.6.3）
- 去掉 Evaluator 后的第二个 user checkpoint，insufficient → 自动 redecompose（§4.4）
- 验证：Coordinator 产出分析性主题；Researcher 搜索正反证据；Evaluator 检查平衡性

### Stage 2: Outline 轻量化 + 串行写作 + (Author, Year) 引用（~220 行，核心改动）

- 修改 `Writer.ts` 中 `generateOutline()` 的 prompt 和 schema（去掉 evidenceIds 分配）
- 修改 `writerOutlineSchema`：sections 只保留 title + direction，去掉 evidenceIds/keyPoints
- 重写 section generation 逻辑：并行 → 串行，每个 section 独立 agent loop（§4.8）
- 每个 section 的 agent loop：input = outline + 前文 sections 文本 + handoff 地图 + section 方向；tools = search_library / read_paper / get_paper_details；maxSteps ~8
- 编码 6 条综合规则到 section generation prompt（§4.10）
- 引用格式改为 (Author, Year)
- 去掉 Phase 1 独立 evidence gathering loop
- 去掉 Phase 3.5 citation gap rewrite
- 新增 SSE 事件：dr_writing_section（§4.9）
- 验证：section 文本包含 (Author, Year) 引用，段落有分析性 topic sentences，工具历史不跨 section 累积

### Stage 3: Evaluator Handoff（~80 行）

- 在 `Orchestrator.ts` 中构造 `WriterHandoff` 对象（从 EvaluationResult + ResearchStatus[] + get_corpus_overview 提取）（§4.12）
- 替代 `collectEvaluatorEvidence()` 的 pre-fill 逻辑
- 验证：Writer 收到结构化地图，不再收到 raw chunks

### Stage 4: 独立 Reviewer + Targeted Revision（~160 行）

- 新增 Phase 4 代码层硬检查（正则 + 统计）
- 新增 Phase 5 独立 Reviewer（不同 system prompt，rubric-based，结构化反馈）（§4.11）
- 新增 Phase 6 targeted revision（Writer 收到原文 + 反馈，只修改被标记段落；可用 search_library 补充证据）
- 去掉 Phase 4.5 coherence review
- 新增 SSE 事件：dr_review_start / dr_review_feedback / dr_revision_start / dr_revision_done（§4.9）
- 验证：Reviewer 产出结构化反馈，Writer 定向修改后质量提升

### Stage 5: Assembly 重写（~100 行）

- (Author, Year) → [N] 映射逻辑（§4.13）
- 去歧义处理
- References 列表构建
- dr_evidence_audit 覆盖率统计
- 验证：引用编号连续且可追溯

### 总计 ~640 行改动，去掉 ~320 行旧代码（Phase 1 loop、Phase 3.5、Phase 4.5、第二 checkpoint），净增 ~320 行。

## 6. 开放问题

1. **Reviewer 用什么模型？** 与 Writer 用同一模型但不同 persona，还是用更便宜的模型？调研建议不同模型家族最佳，但 CiteMine 当前只配一个 LLM provider。可以先用同模型不同 persona，效果不好再引入第二模型。
2. ~~**串行写作的 context 增长**~~ — **已解决**（§4.8）：每个 section 独立 agent loop，工具调用历史不跨 section 累积，只携带已写完的 section 文本。
3. **搜索方法论 section 的自动生成**：审稿人要求描述搜索策略。DR 的搜索过程完全可追溯（trace 记录了每个 provider 的查询词、返回数量、过滤结果）。可以在 assembly 阶段从 trace 数据自动生成 "Search Strategy and Selection Criteria" section。但这是独立功能，不在本次 scope 内。
4. **Researcher 覆盖量**：审稿人期望 100+ 引用，当前只有 33 篇。Researcher prompt 已调整（搜索对立证据 + 奠基性工作），但覆盖量主要受 maxStepsPerAgent 和搜索轮次限制。需要同步调整 config 或 Evaluator 的 sufficiency 标准。
5. **Anti-AI 词汇黑名单的维护**：是硬编码在 prompt 里还是配置化？当前硬编码，后续考虑从配置读取。
6. **keyFindings schema 变更的向后兼容**：`researcherTodoOutputSchema` 的 keyFindings 从 string[] 改为 structured object[]。LLM 可能仍输出纯 string——schema 需要同时接受两种格式（`z.union([z.string(), z.object({...})])`）做兼容。
7. **Section agent loop 的 maxSteps 调优**：每个 section 的 agent loop maxSteps 暂定 ~8（2-3 次 search + 1 次 read + 写作）。实际需要根据第一次完整跑的 trace 数据调优——搜索密集型 section（如 Discussion）可能需要更多步数。

## 7. 信息来源

**论文：**
- Huang et al. "Large Language Models Cannot Self-Correct Reasoning Yet" (ICLR 2024) — [arXiv:2310.01798](https://arxiv.org/abs/2310.01798)
- Kamoi et al. "When Can LLMs Actually Correct Their Own Mistakes?" (TACL 2024) — [TACL](https://direct.mit.edu/tacl/article/doi/10.1162/tacl_a_00713/125177/)
- Madaan et al. "Self-Refine: Iterative Refinement with Self-Feedback" (NeurIPS 2023) — [arXiv:2303.17651](https://arxiv.org/abs/2303.17651)
- LiRA: Multi-Agent Literature Review (AAAI 2026) — [arXiv:2510.05138](https://arxiv.org/abs/2510.05138)
- MARG: Multi-Agent Review Generation (Allen AI 2024) — [arXiv:2401.04259](https://arxiv.org/abs/2401.04259)
- AgentReview: Simulated Peer Review (EMNLP 2024) — [arXiv:2406.12708](https://arxiv.org/abs/2406.12708)
- Step-DeepResearch (StepFun 2025) — [arXiv:2512.20491](https://arxiv.org/abs/2512.20491)
- LongWriter/AgentWrite (ICLR 2025) — [arXiv:2408.07055](https://arxiv.org/abs/2408.07055)
- LongEval — [arXiv:2502.19103](https://arxiv.org/abs/2502.19103)
- AgentCPM-Report WARP — [arXiv:2602.06540](https://arxiv.org/abs/2602.06540)
- RaPID (ACL 2025) — [arXiv:2503.00751](https://arxiv.org/abs/2503.00751)
- Pautasso "Ten Simple Rules" (PLOS Comp Bio) — [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC3715443/)
- SANRA (Baethge 2019) — [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC6434870/)
- Sleeping Beauties in Science (PNAS) — [DOI](https://www.pnas.org/doi/10.1073/pnas.1424329112)

**竞品/产品：**
- OpenAI CriticGPT — [arXiv:2407.00215](https://arxiv.org/abs/2407.00215)
- Microsoft Enterprise Deep Research — [Tech Community Blog](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/building-enterprise-grade-deep-research-agents-in-house-architecture-and-impleme/4435256)
- AI Scientist v2 (Sakana AI) — [arXiv:2504.08066](https://arxiv.org/abs/2504.08066)

**技术文档：**
- Bem "Writing the Empirical Journal Article" — [NYU](https://pages.stern.nyu.edu/~wstarbuc/Writing/Bem-Emp.htm)
- UNC Writing Center: Literature Reviews — [UNC](https://writingcenter.unc.edu/tips-and-tools/literature-reviews/)
- Nature Reviews Materials reviewer guidelines
- Chemical Reviews reviewer guidelines
- SAGE 2025 AI content checklist

**代码库：**
- CiteMine DR 评估报告 — `docs/plans/2026-04-27-dr-evaluation-report.md`
- 领域知识蒸馏 — `docs/research/2026-04-05-domain-knowledge-distillation.md`
- DR 报告生成调研 — `docs/research/2026-03-26-dr-report-generation-research.md`
- 审稿人评估标准 — `docs/research/2026-04-28-peer-review-criteria-for-review-articles.md`

**用户领域知识：**
- "先给他把框架限死了，所以才会出现只引不论的问题" — 识别出 evidence dump 的根因是 outline 预分配
- "不需要每个 section 都审，最后总审，然后只给修改建议不自己写" — 指出了 per-section review 的不必要和自审自改的无效性
- "现在其实是有点自审自改的意思" — 准确诊断了 coherence review 的本质问题，与 Huang et al. ICLR 2024 结论一致
- "全塞进去其实有点不优雅了，要不 B？" — 选择了 search-as-you-write 方案
- "上一阶段的会给 handoff 吗" — 提出了 handoff 地图方案，在"全塞"和"从零"之间找到了平衡
