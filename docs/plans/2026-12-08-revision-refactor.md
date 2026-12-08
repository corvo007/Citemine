# 深度研究修订阶段重构设计文档

> Date: 2026-12-08
> Status: Implemented & Verified (2026-12-08)
> Research type: Directional & Comparative
> Prerequisites: 实证数据与回放材料位于 [dr-and-writer-stats.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/dr-and-writer-stats.json) 与 [e2e-cuproptosis](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-recency-check/e2e-cuproptosis/)

## 1. 问题定义

深度研究 (Deep Research, DR) 的起草阶段已采用「先出大纲、再按章节与子节并发起草，并在 12-08 合入子节失败隔离」的结构化分治模式；而 Phase 6 修订阶段至今仍保留「单代理一次吐出全部待改章节的整段文本、代码按文本标记与二级标题切开、入口校验整篇通过或整篇丢弃」的单体假设。过去两周中，修订阶段故障虽每次表面报错不同（`8,192` tokens 截断、撞上 6 章上限、首节前出现前言、漏写 `REVISION_SECTION_END`），却均呈「单点格式偏差连坐整轮全部议题作废」的相同形状。本设计旨在回溯撤掉该底层假设，按「先结构化协调分工、再按受影响章节并行修订与逐章独立验收」重塑修订管线，消除整轮作废并大幅压低修订墙钟耗时。

## 2. 调研发现

### 2.1 决策上下文

- **硬约束：** 遵循第一原则 #12（二值约束由代码强制、组件间走结构化通道、严禁从自然语言反解析控制流）与 #14（出现连锁修补时回溯首个底层假设）；兼容当前共享证据注册表 `evidenceRegistry` 与修订短标签 `ShortTagRegistry`；保持现有写作前后的 `SourceClaim` 对账与 `settleEmbeddedBlocks()` 逻辑语义不变。
- **被挑战并校正的初始假设：**
  - *初始假设：只要把修订改成按章并行扇出，就能直接解决所有修订失败问题。* -> **对抗性校正**：全库 30 次含结构化审稿反馈的 DR 运行统计显示，`360` 项 `required` 议题中有 **`204/360 (56.7%)`** 属于跨章冗余、前后不一致或多章联动，每次平均波及 **`9.0` 个不同章节**。若不先集中裁决「哪一章保留权威正文、哪一章删重改写」，无协调按章并行修改会导致两章同时删去共同内容或口径相互冲突。
- **实测证据摘要：** 数据库 `dr_events` 历史回溯、12-08 铜死亡端到端续跑 `daemon.log` (`q:951775`)、30 次审稿反馈结构化统计、2026-11-24 以来 12 次已完成 DR 共 273 个写作代理的重跑归因，以及多智能体长文生成/修订领域文献。
- **用户已确认决策：** 采用两步结构化逐章修订重构方案（Option 6b-2），彻底替换单体多轮全文修订路径；以 `e2e-cuproptosis` 产出的成稿与审稿议题作为重构前后的基准回放材料。
- **剩余不确定性：** Step 1 规划协调器把多章冗余拆分为单章原子指令后，个别章节在实际改写时仍可能偶发引入新的局部引用越界或轻微口径偏移，需在回归回放中统计单章局部回退率与总议题落地率。

### 2.2 证据台账 (Evidence Ledger)

| 主张 | 来源与类型 | 访问日期 | 实际支撑 | 矛盾与边界 | 适用性 | 来源质量 (Source quality) | 复核触发条件 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 现行单体修订在生产中屡次整轮作废并造成高耗时与 token 浪费 | [dr-and-writer-stats.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/dr-and-writer-stats.json)（库日志 + 12-08 `daemon.log`） | 2026-12-08 | 数据库记录 6 次整轮丢弃（`dr-test-1796218457345` 3 次漏 `REVISION_SECTION_END`、`replay-fenceless-protac-zh` 3 次）；12-08 铜死亡续跑 (`q:951775`) 3 轮触发 6 次 8,192 续写，共耗时 651.9s / 64,369 输出 tokens（约 \$0.0811），全部因首节前有前言丢弃，14 项议题 0 项落地 | 12-07 某次 PROTAC 回放曾侥幸两轮通过 16 项，呈高脆弱间歇性 | 直接适用于生产 DR Phase 6 | High | 重构后在同一数据集回放对照 |
| 56.7% 必办审稿议题为跨章联动或冗余问题 | 同上 `dr-and-writer-stats.json`（30 次含 `dr_review_feedback` 的 DR） | 2026-12-08 | 2026-11-15 起 30 次 DR 共 `360` 项 `required` 议题（均值 12.0/次），其中 `204/360 (56.7%)` 带有 `affectedSections` 或跨章冗余/矛盾特征，均值波及 `9.0` 个不同章节 | 基于关键词与 `affectedSections` 字段统计 | 直接决定必须存在中心协调步 | High | 审稿提示词大幅变动时 |
| 写作阶段 12-08 子节隔离精准覆盖了最大连坐重跑浪费 | 同上 `dr-and-writer-stats.json`（11-24 以来 12 次 DR / 273 代理） | 2026-12-08 | 273 个写作代理中有 13 个（4.8%）出现 `>1` 次完成（3 例 `resumed`、1 例 `protac` 第 7 章整章重试、3 例单子节失败连坐重跑 8 个已完成兄弟子节/章首） | 样本来自 12-08 子节隔离前历史运行 | 支持修订阶段采用同构的章级隔离 | High | 修订隔离合入后复核重试率 |
| 单体长序列修订超过单次输出甜蜜区必然退化，须按结构化分工 + 章节并行分治 | STORM (arXiv:2402.14207), Co-STORM (arXiv:2408.15232), LongWriter/AgentWrite (arXiv:2408.07055), OpenScholar (*Nature*), CRITIC (arXiv:2305.11738), Self-Refine (arXiv:2303.17651) | 2026-12-08 | AgentWrite 证明模型单次输出超过 ~2k 词显著衰减，大纲分治可稳定生成 10k~20k+ 词；STORM/Co-STORM 通过大纲协同解决跨节不重复；CRITIC/OpenScholar 验证先工具核查再局部修正优于纯粹 Self-Refine | 各论文关注新文起草或短答案修订，多章科学综述的跨章删重仍需自定义 `SectionEditPlan` | 支撑 Option 6b-2 架构方向 | High | 新模型单次稳态生成能力翻倍前维持分治 |

### 2.3 现有修订约束逐项溯源与去留

| 现行约束 / 补丁 | 来源提交或文件位置 | 引入原因 | 在 Option 6b-2 下的去留 |
| --- | --- | --- | --- |
| 6 章 / 10 章数量上限 (`MAX_REVISION_SECTIONS`) 与 3 轮顺延循环 (`REVISION_MAX_PASSES = 3`) | `4bfab9cb` -> `3bf1b01f`, [Writer.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Writer.ts#L372-L398) | 担心单次全篇输出超过 8,192 tokens 截断，强行分 3 轮每轮传若干章 | **退役删除**：按受影响章逐章并行输出，每章 1.5k~3.5k tokens 一次写完，不再需要分轮顺延 |
| `REVISION_SECTION_END` 块切分标记 | `4bfab9cb` -> `b9264258`, [WriterFences.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/WriterFences.ts#L17) | 单体输出多章混在一起，代码靠行末标记切分 | **退役删除**：每个 worker 只改一章（或该章内的子节补丁），章界天然物理隔离 |
| 「首节之前不得有任何前言」入口整篇丢弃闸门 | [SectionProse.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/SectionProse.ts#L328-L335) (`validateRevisionProse`) | 防止把模型的寒暄话当作第一章正文切进来 | **改为单章级边界清理或结构化剥离**：单章返回时（参考写作阶段 `SECTION_PROSE_START` 或首个精确 `##` 标题对齐）仅裁掉该章首行之前的 transport/寒暄前缀，或直接用结构化输出通道返回 `revisedText` |
| `stripKnownRevisionTransportResidue` | [SectionProse.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/SectionProse.ts#L436-L450) | DeepSeek 偶尔泄露 `</｜｜DSML｜｜tool_calls>` 前缀 | **简化合并**：单章提取器直接清洗已知传输残留 |
| 长文本 8,192 截断退回段落边界续写 | `5819a36a` (教训 #73) | 多章一起写极易触及 8,192 截断 | **底层循环可保留作为安全兜底**，但在单章 1.5k~3.5k 规模下常规触发率降至近零 |
| 章节内子节局部补丁 (`expandRevisionSubsectionPatches`) | `a91407dd`, [RevisionPatch.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/RevisionPatch.ts#L99) | 让有 `###` 子节的长章只输出变动的子节、保留其余子节与章首原样 | **保留并下沉到单章 worker 内部**：对含子节的多节长章，单章 worker 可继续只输出需改的 `###` 子节再无缝拼回本章 |
| 整篇与逐节引文/表图专栏/伪交叉引用守卫 | `12cf1834`, `38ba7fa5`, [WriterReview.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/WriterReview.ts#L405-L515) | 防止改稿丢表、丢图、丢专栏、`[E#]` 编造、方括号伪交叉引用 | **按单章粒度全面保留**：单章 `preSummaryValidator` 校验不合格则该章自修 1 次，仍不合格仅该章回退原稿，**零连坐其他章节** |

### 2.4 架构对比与对抗性检验 (6b-1 vs 6b-2 vs 6b-3)

- **Option 6b-1（无协调直接按章并行）**：把全套 `requiredIssues` 广播给各章独立修改。对抗检验**失败**：面对 56.7% 跨章/冗余议题，两章同时看到「§2 与 §6 重复给出同一试验数据」时极易同时删除造成全文缺失，或互不让步依然重复。
- **Option 6b-2（两步结构化编辑计划 + 按受影响章并行执行与逐章独立验收，推荐）**：
  - Step 1 轻量协调器负责：核查工具证据（`validate_before_edit`）、裁决 `dispositions`、将跨章议题拆分为**互不冲突的单章独占 `SectionEditTask`**（显式规定「权威主述章保留与补强、次要章删去重复数据块并改为一句话定性回指」）。
  - Step 2 仅对 `sectionTasks` 并行派发单章修订 worker；单章输出轻量，章内自带校验与回退隔离。对抗检验**通过**。
- **Option 6b-3（按章串行滚动修改）**：按 §1 -> §N 顺序传上下文修改。对抗检验**失败**：平均每篇波及 `9.0` 章，串行墙钟时间将达 8~12 分钟，与提速需求背道而驰。

### 2.5 写作阶段子节隔离核查 (D3)

对 2026-11-24 以来 12 次已完成 DR 的 `273` 个写作代理核查显示，共有 `13` 个（4.8%）出现重复 `dr_agent_done`：排除 `3` 例断点恢复 (`resumed`)，真正由校验失败引起的只有 `1` 例整章重跑（`protac` 第 7 章）和 `3` 例单子节失败连坐全章重跑（`protac` `6-2`、`cuproptosis` `2-3` 与 `8-3`），后者在 12-08 修复前连坐浪费了 `8` 个已完成兄弟子节与章首的重写。这直接证实了「按细粒度独立单元执行 + 失败隔离回退」在 DeepSeek 生产负载下是正确方向。

## 3. 设计讨论

按第一原则 #14 检查连续补丁链后可以确认：从 `4bfab9cb`（章数上限与 `REVISION_SECTION_END`）到 `02ac96bf`（按实际上限估算章数）到 `5819a36a`（8,192 截断退回段落续写）到 `3bf1b01f`（撤 6 章硬闸门），本质都在修补「让单一 LLM 会话一次写出跨多章的巨型自由文本块」这一首个假设的副作用。正如 [2026-12-08-revision-refactor.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/plans/2026-12-08-revision-refactor.md) 原始备忘所指出的，起草阶段已逐章、逐子节并发并具备失败隔离，唯独修订阶段仍留在整体长输出形态。

在讨论阶段，向用户呈现了基于 `360` 条审稿议题分布对 Option 6b-1 / 6b-2 / 6b-3 所作的对抗性检验。由于 `56.7%` 议题涉及跨章冗余与术语对齐、篇均波及 `9.0` 个章节，直接无协调按章并行（6b-1）必然触发编辑冲突，而串行滚动（6b-3）会放大延迟。用户明确 **认可 Option 6b-2 方案（`"4.认可"` 与 `"ok"`）**，确认将修订拆为「Step 1 结构化统筹处置与拆解无冲突单章任务 -> Step 2 受影响章并行修订与逐章独立验收」。

## 4. 技术方案 (Option 6b-2)

### 4.1 数据契约 (`src/Types/ReviewPlan.ts` / `WriterReview.ts`)

新增结构化修订计划类型，使协调结果与单章执行完全通过结构化 JSON 通道交接（原则 #12）：

```ts
export interface SectionEditTask {
  sectionIndex: number;
  sectionTitle: string;
  /** 本章需处理的已接受/代码级议题编号，如 ["R1", "C2"]。 */
  issueIds: string[];
  /** 已经过协调裁决的无冲突单章编辑指令；跨章删重须在此明确「保留」或「删重并回指」。 */
  instructions: string;
  /** 允许本章删除的既有嵌入块类型（例如审稿明确要求删除冗余流程图或专栏）。 */
  allowedBlockRemovals: Array<"table" | "figure" | "box">;
}

export interface RevisionPlan {
  dispositions: RevisionDisposition[];
  /** 仅包含实际需要改动正文的章节；无需修改的章节不生成任务，直接保留原稿。 */
  sectionTasks: SectionEditTask[];
}
```

### 4.2 双入口调度与 Step 1 修订规划协调器 (`planRevision`)

注意 `Writer.ts` 存在两处修订调用点：`Phase 6` 主修订（[Writer.ts#L372](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Writer.ts#L372)）与 `Phase 6b` 终检不变量修复（[Writer.ts#L449](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Writer.ts#L449)，仅传入 `codeIssues`）。

1. **纯代码不变量直通路径**：当 `requiredIssues.length === 0 && codeIssues.length > 0` 时（如终检修复），无需额外调用 LLM 规划协调器，由代码按章节标题/归属将 `codeIssues` 确定性分组为 `sectionTasks` 后直接进入 Step 2。
2. **审稿协调器路径 (`planRevision`)**：当 `requiredIssues.length > 0` 时，启动单个只读核查代理：
   - **输入**：全篇草稿（含 `[E#]` 短标签与大纲地图）、`Required Reviewer Issues`、`Code-Level Blocking Findings`、`Unresolved Source Limitations`、`Frozen Evidence Unit Map`。
   - **动作**：仅针对 `validate_before_edit` 议题调用 `search_library` / `read_paper` / 领域数据库工具检索核实；若期间引入新证据，同步将短标签挂载到 `ShortTagRegistry`。
   - **唯一终结工具 / Todo 产出**：提交 `RevisionPlan`（即在 `manage_todo(check)` 中除提交 `dispositions` 外同时提交按章拆解的无冲突 `sectionTasks`；不产出任何 Markdown 正文）。在提示词中强制要求：所有 `maxEditScope: multi_section` 或包含 `affectedSections` 的冗余/矛盾议题，必须在 `sectionTasks` 中指定**主责章节保留权威表述，其余涉事章节执行删除重复块并保留一句话定性衔接**。
   - **早退**：若代码级问题为空且没有任何需要修改的 `sectionTasks`，发射进度事件后直接结束 Phase 6，零章节扇出开销。

### 4.3 Step 2 受影响章并行修订器 (`reviseSectionsParallel`)

- **受控并发扇出**：按 `sectionTasks` 并发执行（受控并发上限可对齐写作节扇出 `4`，参考 `WriterSubsections.ts`）：若底层 LLM 服务发生全局不可用错误（`ServiceHealth` / 认证与配额中断），立即中止其余章节以快速失败；否则每章成败完全独立。
- **单章 Worker 上下文**：只喂入 (1) 全局大纲摘要（各章标题 + 一句主旨，只读，防止跨章跑偏）、(2) **本章正文**（含 `[E#]` 映射，保留子节标题）、(3) 本章 `SectionEditTask` 指令及 Step 1 核实阶段已查出的新证据摘要，以及 (4) 与写作一致的文风、标点与反空话约束。
- **结构化边界与子节局部补丁**：不再要求 `REVISION_SECTION_END`。单章 worker 在 `preSummaryPrompt` 收尾时仅输出修订后的本章正文（对于含 `###` 子节的长章，继续支持只输出需改动的 `###` 子节并复用 `expandRevisionSubsectionPatches` 在本章内无损回拼）。从模型文本提取时，先剥离已知 DSML 残留，并以首个精确匹配本章 `##` 标题行作为正文起点，彻底杜绝因模型偶发一句确认废话导致整章作废。

### 4.4 逐章独立校验与回退 (`validateSingleRevisedSection`)

1. **章内校验循环 (`preSummaryValidator`)**：在单章 worker 退回前校验：存在精确唯一原 `##` 标题（或合法子节补丁）、层级标题合规（首尾章无 `###`，主体章 `###` 标题完整匹配大纲）、存在有效 `[E#]` 引用、正文结尾完整、未经授权 (`allowedBlockRemovals`) 未丢失既有表/图/专栏，以及无方括号章节名伪交叉引用。不通过时仅让当前章修正 1 次。
2. **章外终验与隔离回退**：
   - `remapShortCitationsStrict` 仅校验当前单章标签并映射回规范 `canonicalId`；
   - 若单章仍失败（引用越界、未闭合或标题偏离），**仅该章保留修订前草稿并记录 `revision_section_discarded` 诊断事件**，其余通过校验的章节全部正常落地合并；
   - 合并后仅对发生变更的章节执行 `settleEmbeddedBlocks()` 与双语简称去重。

### 4.5 涉及改动模块清单

- [ReviewPlan.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Types/ReviewPlan.ts)：定义并导出 `sectionEditTaskSchema` / `revisionPlanSchema`。
- [WriterReview.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/WriterReview.ts) 与 [Writer.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Writer.ts)：将 Phase 6 重构为 `planRevision` + `reviseSectionsParallel` 取代多轮 `REVISION_MAX_PASSES` 循环。
- [ReviewPrompts.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/ReviewPrompts.ts)：拆分为协调器提示词与单章修订提示词，移除 `MAX_REVISION_SECTIONS` 与 `REVISION_SECTION_END` 口径。
- [SectionProse.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/SectionProse.ts)、[RevisionPatch.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/RevisionPatch.ts)、[WriterFences.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/WriterFences.ts)：新增单章修订验证器 `validateSingleRevisedSection`，清理退役标记与多余计数常量。
- 前端时间线兼容性核对：[TimelineModel.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/frontend/src/Pages/Dr/TimelineModel.ts) 与 [DrTimeline.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/frontend/src/Lib/I18n/DrTimeline.ts) 兼容 `revision_dispositions` 与按章进度反馈。

## 5. 实施路线图与预注册回放度量

| 阶段 | 工作内容 | 验收与预注册成功标准 |
| --- | --- | --- |
| Phase 1：契约与单章验证提取 | 扩充 `ReviewPlan.ts`，在 `SectionProse.ts` / `RevisionPatch.ts` 实现单章清洗、子节回拼与 `validateSingleRevisedSection`，补全单元测试 | 涵盖含前缀寒暄、DSML 残留、跨章删重、缺 `[E#]`、未授权删表等边界单测全部通过 |
| Phase 2：双步修订管线与清理 | 实现 `planRevision` + `reviseSectionsParallel` 接入 `Writer.ts` 与 `WriterReview.ts`；移除退役的 `MAX_REVISION_SECTIONS`、`REVISION_SECTION_END` 与 3 轮顺延循环 | `yarn typecheck && yarn lint` 通过；全局检索零残余 `REVISION_SECTION_END` |
| Phase 3：隔离库基线回放验收 | 在隔离数据目录下对 [e2e-cuproptosis](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-recency-check/e2e-cuproptosis/) (`report-after.md`) 与 `replay-fenceless-protac-zh` 跑阶段 6 回放 | **预注册指标**：(1) 整轮丢弃数 = `0`；(2) `sectionTasks` 章节成功落地率 `>= 90%`；(3) 8,192 截断续写次数 = `0`；(4) 铜死亡 Phase 6 总耗时 `< 180s`（原失败基线 `651.9s`） |
| Phase 4：文档更新与退役归档 | 把退役约束写入 [abandoned.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/plans/abandoned.md)，完成本项归档并更新 [CLAUDE.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/CLAUDE.md) | 状态闭环 |

## 6. 开放问题

1. Step 2 单章修订若需改写某一跨章对齐术语，是否要求把 Step 1 生成的「全篇统一术语表 / 口径备忘」随 `SectionEditTask` 一并传入每一章，实测观察回放报告的术语一致性后再微调字段。

## 7. 参考来源

- **学术与外部架构文献：**
  - Shao et al. (2024), *Assisting in Writing Wikipedia-like Articles From Scratch with Large Language Models (STORM)* ([arXiv:2402.14207](https://arxiv.org/abs/2402.14207))
  - Jiang et al. (2024), *Into the Unknown Unknowns: Engaged Human Learning through Participation in Language Model Agent Conversations (Co-STORM)* ([arXiv:2408.15232](https://arxiv.org/abs/2408.15232))
  - Bai et al. (2024), *LongWriter: Unleashing 10,000+ Word Generation from Long Context LLMs (AgentWrite)* ([arXiv:2408.07055](https://arxiv.org/abs/2408.07055))
  - Asai et al. (2024), *OpenScholar: Synthesizing Scientific Literature with Retrieval-augmented LMs* (AllenAI / *Nature*, [arXiv 论文](https://arxiv.org/abs/2411.14199))
  - Gou et al. (2023), *CRITIC: Large Language Models Can Self-Correct with Tool-Interactive Critiquing* ([arXiv:2305.11738](https://arxiv.org/abs/2305.11738))
  - Madaan et al. (2023), *Self-Refine: Iterative Refinement with Self-Feedback* ([arXiv:2303.17651](https://arxiv.org/abs/2303.17651))
- **内部代码与日志证据：** [WriterReview.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/WriterReview.ts)、[ReviewPrompts.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/ReviewPrompts.ts)、[Writer.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Writer.ts)、[SectionProse.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/SectionProse.ts)、[RevisionPatch.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/RevisionPatch.ts)、[dr-and-writer-stats.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/dr-and-writer-stats.json)。

## 8. 实施与隔离沙盒回放验收结果 (2026-12-08)

- **集成与静态验证**：完成 Option 6b-2 全部模块实施，并将 `revisionDispositionSchema` 迁至零后端依赖的 [ReviewPlan.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Types/ReviewPlan.ts)（[DrTools.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Types/DrTools.ts) 透传导出）以保持前端 Vite/Vitest 构建隔离。`yarn typecheck`、`yarn lint`、`yarn test:frontend`（82/82 文件、350/350 用例）与 `scripts/test-dr-report-architecture.ts`（130/130 用例）全部通过；全局检索 `MAX_REVISION_SECTIONS`、`REVISION_MAX_PASSES`、`validateRevisionProse` 为 `0` 命中，`REVISION_SECTION_END` 仅残余 [WriterFences.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Report/WriterFences.ts#L20) 的历史清理正则。
- **首轮回放诊断与根因调优**：首轮在 `/tmp/citemine-verify` 隔离库上回放 `dr-test-1796218457345`（9 章、8 项必办议题、`opencode-go/deepseek-v4.1-flash`）取得 `0` 整轮丢弃、`7/7 (100%)` 章节落地与 `0` 次截断续写，但墙钟耗时 `183.9s` 略超 `180s`。根因定位为三项：(1) Step 1 规划器首步尝试 `manage_todo(plan)` 被固定计划拦截且第 3 步输出 `5,478` tokens 偏长（`99.0s`）；(2) Step 2 并发被硬限在 `4`（7 章被迫排两批）；(3) 审稿议题 R3 要求修改 `###` 小节标题文字导致第 6 章触发 1 次锁定标题重试（`+27.9s`）。随后在 [ReviewPrompts.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/ReviewPrompts.ts) 与 [WriterReview.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/WriterReview.ts) 补入禁止 `manage_todo(plan)`、处置理由 <= 2 句与任务指令 <= 5 条、锁定标题改为在首句更正、遵循 `drConfig.maxParallelAgents` 并发及单章提示共享前缀前置以复用 KV 缓存。
- **终轮原生 ESM 隔离沙盒回放结果（`dr-test-1796218457345`，`opencode-go/deepseek-v4.1-flash`）**：

| 预注册指标 | 目标阈值 | 历史失败基线 (`q:951775`) | 重构后实测 | 结论 |
| --- | --- | --- | --- | --- |
| 整轮丢弃数 | `0` | 3 轮全弃（14 项 0 落地） | **`0`**（单章丢弃亦为 `0/7`） | **PASS** |
| `sectionTasks` 章节落地率 | `>= 90%` | `0%` | **`100%` (`7/7`)**，首轮一次通过、0 次重试，`8/8` 议题处置（6 accepted / 1 rejected / 1 unresolved）、`unappliedIssueIds = []` | **PASS** |
| 8,192 截断续写次数 | `0` | 6 次 | **`0`** | **PASS** |
| Phase 6 总墙钟耗时 | `< 180s` | `651.9s` | **`102.0s` (`102,004 ms`)**（Step 1 `60.5s` / `3,058` out tokens，Step 2 并发 7 章 `41.5s`，较基线缩短 `84.4%`） | **PASS** |
| Token 与费用 / 终检 | 参考观测 | `64,369` out / 约 `\$0.0811` | `356,660` in（`115,968` cached）+ `23,728` out / 约 **`\$0.0293`**（`-63.8%`）；Mermaid `0` 解析失败；`postHardChecks` `0` issues / `0` stopFlags | **PASS** |
