# 全部 LLM 提示词文本（快搜、追问、DR）审查报告

范围：`src/Services/Query/{PlannerPrompt,AnswerPrompt,LanguageStyleRules,EvidenceRationale,RunRationale,QueryTitle}.ts`、`FollowUp/FollowUpPrompt.ts`、`DeepResearch/{Prompts,PromptRules,WriterPrompts,ReviewPrompts,ToolSpecs,ContextCompression}.ts`，以及这些提示词的调用点（Orchestrator、Coordinator、Evaluator、FollowUpExecutor、Tools、PaperTools）。HEAD 76380914。只读审查，未运行服务。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 0 |
| P2 | 14 |
| P3 | 11 |

提示词文本里没有残留已移除能力（`field_cascade`、`s2Recommendations`、`find_similar`）的引用，提示词中提到的工具名在对应角色的工具集里基本都存在。主要问题集中在三处：提示词描述的行为与运行时实际行为不一致（检索范围、ask_user、追问工具集、@ 引用、按需判读），#88 规定的语域与单一来源规则没有收口干净，以及若干二值约束与降级只靠提示词或静默默认值。

## 发现

### [PR-01] P2 · A/D · 上下文压缩在摘要器窗口不足时静默丢弃最早的轮次，且这些轮次随后被整段替换
- 位置：`src/Services/Query/DeepResearch/ContextCompression.ts:246-258`（丢弃循环）、`:296-312`（用摘要替换历史）
- 证据：
```ts
if (summarizerCtx != null) {
  const maxInputTokens = Math.floor(summarizerCtx * 0.8);
  while (oldTurns.length > 1 && historyText.length / 4 > maxInputTokens) {
    oldTurns.shift();
    historyText = serializeTurns(oldTurns, messages);
  }
}
```
  之后 `messages.length = 0; messages.push(system, ...userInitial, summaryAssistant)` 再接 `recentMessages`。被 `shift()` 的轮次既没进摘要输入，也不再留在消息序列里。
- 分析：压缩阈值按智能体自身模型窗口的 75% 触发，摘要器是独立角色，窗口可以更小（例如智能体 200k、摘要器 128k，则 150k token 的历史超过 102k 的输入上限）。此时最早的若干轮（通常含最先 ingest 的 paperId、candidateId、最早失败的调用）被直接丢掉，而 `COMPACTION_PROMPT` 恰恰要求「IDs Registry 必须逐字保留」「失败调用不得重试」。全程没有 `log.warn`，只有窗口未知时才有 warn。违反教训 #41/#42（总结不是压缩，不静默截断）与规范「降级必须 warn」。
- 建议：丢弃发生时 `log.warn` 并写入 tracer（轮数、token 数）；更根本的做法是分块摘要（先压缩最早的一段，再与后段合并），而不是丢弃。
- 置信度：中（需摘要器窗口小于智能体窗口，配置上可发生）

### [PR-02] P2 · D20 · `search_library` / `get_corpus_overview` 描述写「搜全部库」，但研究员、评估员和限定单库的快搜追问只搜本库
- 位置：`src/Services/Query/DeepResearch/ToolSpecs.ts:96`、`:127`（描述）；`Orchestrator.ts:316-335`（研究员上下文）、`:383-402`（评估员上下文）；`PaperTools.ts:399-401`（`searchedLibraries`）；`FollowUp/FollowUpExecutor.ts:377-386`
- 证据：
```ts
// ToolSpecs.ts:96
"Semantic search across ALL libraries (not just the current research library, including papers from prior queries and other libraries). ..."
// PaperTools.ts:399
return ctx.searchScope ?? (ctx.libraryId != null ? [ctx.libraryId] : []);
```
  只有 Coordinator（`Coordinator.ts:68`）和 Writer（`Orchestrator.ts:458`）显式设了 `searchScope: "all"`。研究员与评估员的 ctx 没有 `searchScope`，退回本研究库。提交 `0ad51573` 的说明里写明「research agents and the evaluator still search the run's own library」，但这条只在提交说明里，`CLAUDE.md`、`docs/architecture.md` 写的是「DR 搜全库」。
- 分析：这正是原则 20 举的「搜全库」前提漂移。同一份工具描述发给六个角色，其中研究员和评估员看到的描述与实际行为矛盾。研究员协议第 1 步是「`search_library` ONCE → check existing papers」，模型会以为已排查全部库，实际只查了协调员播种后的本研究库。后果是重复检索与重复 ingest（入库层按 DOI 去重，所以不会重复入库，但浪费步数）。限定单库的快搜追问同理（`libraryScope` 非 all 时 `searchScope: [query.libraryId]`）。
- 建议：先确认意图。若研究员与评估员本就只看研究库，按角色生成描述（`resolveTools` 已有按运行时能力改写描述的机制），并把这一例外写进 `docs/architecture.md`；若应搜全库，给这两个角色的 ctx 补 `searchScope: "all"`。
- 置信度：中高（事实确认；是否有意取决于设计）

### [PR-03] P2 · A/D#35 · `ask_user` 暴露给评估员与写作者，评估员提示词还在邀请调用，但这两个角色没有 `userInteraction`
- 位置：`ToolSpecs.ts:255`（EVALUATOR_TOOLS）、`:277`（WRITER_TOOLS，WRITER_SECTION_TOOLS 由它过滤而来）；`Prompts.ts:191`（评估员提示词末尾的 `${TOOL_GUIDE_ASK_USER}`）；`Tools.ts:381-383`；`Orchestrator.ts` 中 `userInteraction` 只在 `:176`（协调员）与 `:327`（研究员）传入
- 证据：
```ts
async function executeAskUser(params, ctx) {
  if (ctx.userInteraction == null) throw new InternalError("UserInteraction not initialized");
```
  评估员 ctx（`Orchestrator.ts:383-402`）与写作者 ctx（`:442-463`）都没有 `userInteraction`。`docs/plans/2026-03-24-ask-user-tool.md:315` 写的是「Evaluator and Writer tool sets: unchanged (no `ask_user`)」。
- 分析：评估员提示词写了「`ask_user` is ONLY for research-direction ambiguities」，模型按提示词调用后得到一条 `InternalError` 工具错误，浪费一步，随后被 `AgentLoop` 当作普通工具错误回传。写作者的 `ask_user` 描述同样会被模型看到。这是教训 #35（提示词与执行层双重隔离）的反例：工具暴露的集合与执行层能力不一致。
- 建议：从 EVALUATOR_TOOLS、WRITER_TOOLS 去掉 `TOOL_ASK_USER`，评估员提示词去掉 `TOOL_GUIDE_ASK_USER`。
- 置信度：高

### [PR-04] P2 · A/D#28 · 追问只开放 12 个工具，但这些工具的描述仍引用 `batch_execute`、`get_corpus_overview`、`get_references`
- 位置：`FollowUp/FollowUpExecutor.ts:47-61`（`FOLLOW_UP_TOOL_NAMES`）；`ToolSpecs.ts:77`（`search_online` 描述）、`:96`（`search_library`）、`:113`（`read_paper`）、`:120`（`get_paper_details`）、`:82`（`ingest_papers`）
- 证据：`search_online` 描述「For independent topics, use batch_execute with separate search_online calls」，`search_library`「let batch_execute run them together」，`read_paper`「For multiple papers, use batch_execute」，`get_paper_details`「…or get_corpus_overview」，`ingest_papers`「Pass candidateIds from search_online / get_references」。追问工具集不含 `batch_execute`、`get_corpus_overview`、`get_references`。`Tools.ts:93-98` 对不在集合内的工具返回 `ERROR: Tool "..." is not available`。
- 分析：追问回合的总预算是 `MAX_STEPS = 12`，模型照描述调用 `batch_execute` 会被拒绝并损失一步。同类问题还有 `TOOL_GUIDE_PARALLEL` 注入写作者章节提示词（`WriterPrompts.ts:113`，`ReviewPrompts.ts:55/89/217`）：其中提到 `manage_todo`、`search_online → ingest_papers`，而 `WRITER_SECTION_TOOLS` 没有这些工具。审稿员提示词和提醒要求「用 `get_corpus_overview` 检查是否遗漏了语料中的重要论文」（`ReviewPrompts.ts:171`，`WriterReview.ts:185`），但该工具只返回计数、年份分布和前 10 期刊（`Types/Library.ts:234-243`），无法回答这个问题。
- 建议：描述里引用其他工具的句子，按 `resolveTools` 的现有机制按角色裁剪；或把这些句子挪到各角色的 TOOL_GUIDE。
- 置信度：高

### [PR-05] P2 · D12 · 规划器的 `sourceLanguage` 完全依赖模型输出，漏填时母语检索路线被静默丢弃
- 位置：`QueryPlanner.ts:135-146`
- 证据：
```ts
const sourceLanguage = typeof llm.sourceLanguage === "string" && llm.sourceLanguage.length > 0 ? llm.sourceLanguage : undefined;
const nativeRewrites = sourceLanguage != null ? dedupStrings(...) : undefined;
const nativeKeyphrases = sourceLanguage != null ? ... : undefined;
```
  `nativeRetrievalConcepts` 也同样以 `sourceLanguage != null` 为条件（`:152`）。提示词写的是「for non-English input, ALWAYS set `sourceLanguage`」。
- 分析：「非英文输入必须设 sourceLanguage」是二值不变量，代码里已有确定性的 `detectLanguage`（`Lib/Query/LanguageDetect.ts`，DR 协调员 `Coordinator.ts:125` 与判读阶段都在用），却没有用于校验规划结果。模型漏填或填成 `null` 时，`nativeRewrites`、`nativeKeyphrases`、`nativeRetrievalConcepts` 全部丢失且没有 warn，而这些正是 `LocalRetrieval.ts:86-87` 与 `QueryExecutor.ts:277-292` 的中文检索路线（「中文找中文」是用户 11-08 的明确决定）。违反原则 12 与「降级必须 warn」。
- 建议：`validateQueryPlan` 里在 `sourceLanguage` 缺失且 `detectLanguage(question)` 返回 zh/ja/ko 时补上检测结果；有母语字段而缺 `sourceLanguage` 时同样补，并 `log.warn`。
- 置信度：中（取决于模型漏填的频率）

### [PR-06] P2 · D78/D20 · DR 的评估、重新分解、写作、审稿等阶段拿到含 `@label` 的原始问题，却没有被引论文清单
- 位置：`Orchestrator.ts:94-98`（只有协调员用 `plannedQuestion`）、`:203`（用户修改重分解用 `plannedQuestion`）、`:383-384`（评估员用 `question`）、`:442-443`（写作者用 `question`）、`:482-483`（第 2 轮 `redecompose(question, ...)`）
- 证据：
```ts
const plannedQuestion = citedPapers.length > 0
  ? `${question}\n\nPapers the user cited (written as @ in the question), which research reads first:\n${formatCitedPapers(citedPapers)}`
  : question;
```
  `PaperMentions.replaceMentions` 表明问题文本里保留的是 `@${paper.label}` 字面量。
- 分析：研究员通过 `citedPapers` 参数每轮都拿到清单，协调员拿到 `plannedQuestion`，但第 2 轮重新分解、评估员、大纲、写作者、审稿员、摘要与可用性段落的 prompt 里只有 `@Li 2020` 这样的裸标记，没有任何说明。写作者既不知道这是用户点名必读的论文，也可能把「@Li 2020」原样写进正文或标题。教训 #78 要求每个阶段拿到它判断所需的信息，评估和写作恰恰需要知道哪些论文是被点名的。
- 建议：把「被引论文清单」随 `question` 一起传给 `redecompose`、`runEvaluator`、`runWriter`（或在这些阶段统一用 `plannedQuestion`），并让大纲与写作 prompt 明说点名论文需要有对应章节讨论。
- 置信度：中（未核对前端插入 `@label` 的确切格式，但 `PaperMentions` 的替换逻辑说明问题文本里就是该形式）

### [PR-07] P2 · A/D#56 · 按需判读（展开未读折叠）不带规划器的问题分析，与首轮判读标准不一致
- 位置：`RunRationale.ts:195`（`analysis: undefined`）；对比 `QueryExecutor.ts:247`（首轮 `rationale.useConcepts(..., plan.questionAnalysis)`）、`EvidenceRationale.ts:63`、`:296-310`
- 证据：`explainSavedPassages` 调 `explainEvidence({ ..., analysis: undefined, aspects: query.aspects ?? [], ... })`。数据库只存了 `concepts` 与 `aspects`（`DB/Schema.ts:203-206`），没有存 `questionAnalysis`。
- 分析：`EXPLAIN_SYSTEM` 规定「When question requirements are given, 'direct' means the passage states the answer under the required conditions … at most 'partial' otherwise」。首轮有要求块，按需判读没有，因此同一个运行里已读段落按「必要条件」评级，展开折叠后解释的尾部段落按宽松标准评级。同一类型对象（判读结果）的两条构造路径填充的输入不同，违反教训 #56。
- 建议：把 `questionAnalysis` 随查询持久化（与 `concepts`、`aspects` 同处），`explainSavedPassages` 读回使用。
- 置信度：高

### [PR-08] P2 · C/D · 判读结果的 `relevance` 用 `.catch("none")` 静默降级，且会连带清空 aspects 和证据标签
- 位置：`EvidenceRationale.ts:90`；`noteFor`（`:274-296`）；`FollowUp/FollowUpPrompt.ts:147-153`
- 证据：
```ts
relevance: z.enum(["direct", "partial", "none"]).catch("none"),
...
const related = item.relevance !== "none";
const named = related ? item.aspects.flatMap(...) : [];
evidenceTags: related ? normalizeEvidenceTags(...) : [],
```
  同一个 schema 里 `evidenceTagKindSchema.catch` 会 warn（`:79-82`），`relevance` 与 `aspects`、`quote`、`evidenceTags` 的 `.catch(...)` 没有日志。
- 分析：模型把 `"direct"` 写成 `"Direct"`、`"high"`、`"relevant"`，或省略该字段，都会被当作 `none`：该段落被标为「无关」，aspects 与标签被清空，追问提示词里还会给它加上 `(likely unrelated)`。#81 把这个标注当作交给下游的判断，错误方向（把相关段落标成无关）代价最高。没有日志意味着无法发现模型输出漂移。违反「禁止 `catch` 返回默认值而不 warn」。
- 建议：对 `relevance` 先做大小写与首尾空白归一化，无法识别时 `log.warn` 并让该段落走现有的「缺少 explanation → 重问」路径，而不是默认 `none`。
- 置信度：高（代码事实）；触发频率取决于模型

### [PR-09] P2 · D12 · 协调员「3-8 个子问题」的资源上限只靠提示词，代码不设上限
- 位置：`Prompts.ts:41`、`:54`、`:59`；`Coordinator.ts:168-205`（`extractCoordinatorTasks`）、`:131`；`Tools.ts:344-350`（`manage_todo(plan)` 只检查非空）；`Types/DeepResearch.ts:19-25`（注释写 `maxParallelAgents` 与「3-8 子问题」匹配）
- 证据：`extractCoordinatorTasks` 对每个完成的 todo 项 `tasks.push(...)`，没有数量上限；`redecompose` 与 `mergeNextRoundTasks` 同样没有。研究员各跑到 `maxStepsPerAgent`（默认 23 步）。研究员协议里的「ingest top 3-7」也只是提示词，`ingestPapersParamsSchema` 允许一次 50 个（`Types/DrTools.ts:30`）。
- 分析：子问题个数决定整轮并行研究员数量与总成本，是资源上限，按原则 12 应由代码强制。模型一次给出 12 个子问题时，系统会全部执行。用户检查点（`askUserCheckpoint`）只有 60 秒且默认通过。
- 建议：在 `extractCoordinatorTasks` 与 `redecompose` 出口按 8 个截断并 warn（这里是明确的资源上限，截断符合规范），上限值取自一个导出常量，并用同一常量生成提示词里的「3-8」。
- 置信度：中

### [PR-10] P2 · D20 · `find_similar` 在 skill 与网站文档里仍是在册工具，工具总数写 22，实际注册 21 个
- 位置：`.claude/skills/citemine/SKILL.md:40`、`:45`（git 已跟踪）；`website/content/docs/{zh,en}/integrations.mdx:97`；`website/content/docs/{zh,en}/index.mdx:59-60`、`changelog.mdx:27`；`src/Types/MCP.ts:43-46`（`mcpFindSimilarSchema`）
- 证据：SKILL.md 写「`find_similar` `{ paperId, limit=10 }` (Semantic Scholar recommendations)」，标题「Tools (22 …)」。`src/MCP.ts` 有 14 个 `server.tool(`，`src/MCP/DomainTools.ts` 有 7 个，共 21 个，`find_similar` 不在其中（提交 `27271d06` 已删）。`mcpFindSimilarSchema` 全库无引用。
- 分析：skill 是写给外部智能体的提示词，会让 Claude Code 等客户端调用不存在的工具并浪费往返；网站文档把已淘汰能力当卖点。`docs/plans/abandoned.md` 与 `CLAUDE.md` 记录了「DR/MCP find_similar」被移除，但没有检索到 skill 与网站的残留（原则 2、20）。
- 建议：删掉 SKILL.md、两份 `integrations.mdx` 里的 `find_similar` 与「22」，改为 21；删除无引用的 `mcpFindSimilarSchema`。`getS2Recommendations` 仍被 `Routes/Papers.ts:187` 使用，保留。
- 置信度：高

### [PR-11] P2 · D#88 · 提示词与工具描述里仍有 `—`，包括续写提示词与写作示范
- 位置：`DeepResearch/Prompts.ts:231`（`buildProseContinuationPrompt`）；`WriterPrompts.ts:47-48`（BAD 示例）；`Types/DrTools.ts:16`（`search_online` 参数描述）；`Types/Domain.ts:231`；`Providers/Domain/Databases.ts:41`；`Lib/Query/PaperMentions.ts:71`（规划器提示词）
- 证据：
```ts
"It ends at a line break: begin with the next line — the next paragraph, table row, or list item."
BAD: "Non-viral platforms — LNPs and polymeric carriers — occupy the other pole."
```
- 分析：#88 规则 1 要求「不把 `—` 混进示范文本」，12-03 复测的口径是各出口 0 破折号。续写提示词用在报告被 `max_tokens` 截断之后，模型要接着写正文，提示词里的 `—` 正是最近的一条语域示范。`DrTools.ts:16`、`Domain.ts:231`、`Databases.ts:41` 属于每个 DR 智能体每一步都会读到的工具 schema 描述。`WriterPrompts.ts:48` 的 BAD 句把被禁字符放进示范里（`ReviewPrompts.ts:184` 对审稿员也是这样写的，但审稿员不产出正文）。注意：「破折号不由代码改写」是 W-10/W-28 的明确决定，不属于本条。
- 建议：续写提示词、工具描述改用冒号或句号；BAD/GOOD 示例改为不含该字符的描述（例如用文字说明「用破折号连接插入语」）。
- 置信度：高（字符存在）；对输出的影响程度为按 #88 机制推理

### [PR-12] P2 · D#88 · DR 系统提示词自身充满工程/审计语汇，同时在输出规则里禁止这些词
- 位置：`PromptRules.ts:45-63`、`Prompts.ts:82-85`、`:126-148`、`:154-164`、`ToolSpecs.ts:134-155`
- 证据（全部 5 个文件内的出现次数）：`cite-ready` 21 次，`frozen` 10 次，`snapshot` 11 次，`source role` 12 次，`estimand` 4 次，`audit` 9 次；评估员提示词以「`## Pipeline Context`」「The Orchestrator has already installed a fixed D1..Dn todo plan」开头。对照输出规则：
```
WriterPrompts.ts:36  keep pipeline vocabulary out of the text (snapshot, cite-ready, frozen, source role, "this run", 本轮, 本次, 核验, 核读, 可引用)
ReviewPrompts.ts:187 …pipeline vocabulary (snapshot, cite-ready, frozen, source role, "this run", 本轮, 核验, 可引用)…
```
- 分析：写作者的系统提示词里 `evidencePolicy()`（`PromptRules.ts:45-63`）自己满篇 `cite-ready source`、`Evidence Source Roles`，并在工具描述里反复出现 `frozen snapshot`；`WriterPrompts.ts:269`、`:320` 的用户提示词也用了 `this run`。#88 的机制是提示词与上游简报的词汇会被牙牙学语地复制（`founding paper` 被译成「铸造论文」、`读出` 出现 99 次），在末尾加「不要写这些词」比去掉这些词效果差。评估员的简报是大纲和写作的直接输入，其提示词里的 `audit`、`frozen`、`cite-ready` 与它自己的摘要提示词要求（`Prompts.ts:257`「avoid meta-audit jargon」）互相矛盾。
- 建议：给这些概念选一套自然说法（例如「可直接引用的原文」「检索时保存的记录」「证据类型」），在提示词里统一替换；`estimand` 的两处在 `WriterPrompts.ts:63/207` 只是作为禁用词示例出现，可改为中文例词或删掉。禁用词表只保留少数高杠杆项。
- 置信度：中（词频为事实；输出受影响程度为机制推理）

### [PR-13] P2 · D#88 规则 3 · 通用文风规则没有收口到 `LanguageStyleRules.ts`，各文件各存一份且列表不一致
- 位置：`AnswerPrompt.ts:43`、`:62`；`WriterPrompts.ts:56`、`:68`；`ReviewPrompts.ts:183`；`FollowUp/FollowUpPrompt.ts:34`；`QueryTitle.ts:17`；`LanguageStyleRules.ts`
- 证据：只有「非英文术语三级规则」与「反直译规则」在 `LanguageStyleRules.ts`。其余并行存在：

| 位置 | 内容 |
| --- | --- |
| `WriterPrompts.ts:56` | 「Hollow AI-telltale words」含 leverage、delve、elucidate、tapestry 等一整张替换表 |
| `ReviewPrompts.ts:183` | 审稿员自己又写了一份词表（含 `unveil` `intricate` `endeavor` `substantiate`，缺 `foster` `hone` `bolster`） |
| `AnswerPrompt.ts:62` | 快搜另一份，只有 `至关重要`、`范式转移`、`令人瞩目`、`pivotal`、`paradigm shift` |
| `WriterPrompts.ts:68` | 中文套话表里没有 `令人瞩目`，而快搜里有 |
| `FollowUpPrompt.ts:34`、`AnswerPrompt.ts:62`、`WriterPrompts.ts:47`、`ReviewPrompts.ts:184` | 四处各写一遍「不要破折号」 |

- 分析：同一类规则在写作者、审稿员、快搜里列表不同，审稿员按 B 表审而写作者按 A 表写，会出现「写作者没被禁、审稿员却要求修改」的分歧；证据卡片（`EvidenceRationale.ts:64`）只引用了非英文规则，没有破折号规则。#88 规则 3 明确要求「通用语言/文风规则集中放在 `LanguageStyleRules.ts`，不按文件复制粘贴造成行为分叉」。
- 建议：在 `LanguageStyleRules.ts` 导出「中英文套话与替换词表」「破折号规则」两个常量，写作者、审稿员、快搜、追问、证据卡片共用。
- 置信度：高

### [PR-14] P2 · D#55 · 当前步骤的提示词提到后续步骤，并用「Do NOT」反向强化
- 位置：`Prompts.ts:41`（协调员）、`:154-156`、`:253`（评估员）；`ReviewPrompts.ts:86`、`:187`；`WriterReview.ts:870`
- 证据：
```
Prompts.ts:41   (The Outline Planner will later organize report sections from the gathered evidence.)
Prompts.ts:156  …briefs the Writer on evidence status. You assess evidence quality and verification facts only; you do NOT plan report sections or outline structure.
Prompts.ts:253  Write a concise evidence and verification briefing for the Writer agent (do NOT recommend report sections, outline order, or section structure).
ReviewPrompts.ts:86   …Do NOT output any preamble, change summary, extra chapter, or end-of-section sentinel token.
ReviewPrompts.ts:187  …(a conditional data-availability section is generated after revision)
```
- 分析：教训 #55 的规则是「当前步骤只描述当前任务，后续步骤的存在不提，『不提』比『Do not X』有效」。上面的句子逐条违反：协调员被告知后面有大纲规划员；评估员被反复告知「不要规划章节」（三次，把「章节规划」这个概念放进它的注意力里）；修订员与审稿员的提示词里提到后续的可用性段落和哨兵令牌。`REVISION_SECTION_END` 已在 12-08 退役（`docs/plans/abandoned.md`，仅在 `WriterFences.ts` 保留清理正则），提示词还在对「end-of-section sentinel token」说「不要输出」，等于把已删除的协议概念重新植入。
- 建议：删掉这些句子；评估员只写它要产出的内容（覆盖度、冲突、已核对与未核对的论断）。`end-of-section sentinel token` 两处直接删除。
- 置信度：中（规范违反为事实；是否造成误输出为机制推理）

### [PR-15] P3 · A/D#73 · 判读回复被 `max_tokens` 截断时只 warn，被 `jsonrepair` 补全的最后一项当作完整结果入库
- 位置：`EvidenceRationale.ts:129-146`
- 证据：
```ts
// A cut-off reply still parses after repair; its last items are lost.
if (finishReason === "length") log.warn(...);
return schema.parse(JSON.parse(jsonrepair(text.replace(...))));
```
- 分析：注释说「最后几项丢失」，但 `jsonrepair` 会闭合未结束的字符串与对象，最后一项带着被截断的 `explanation` 通过 schema（`explanation` 只要求非空），随后作为正常判读保存并展示给用户。教训 #73 要求流式调用核查 `finish_reason`，这里查了但只记录。截断的那一项应走已有的「缺失项重问」路径，而不是接受。
- 建议：`finishReason === "length"` 时丢弃最后一项（保留前面完整项），让它进入重问。
- 置信度：低-中（需要某批次真的触发 `max_tokens`；默认不配置 max_tokens，取决于服务端默认）

### [PR-16] P3 · D20/D21 · 压缩提示词没有覆盖科学数据库记录（`db-` 标签），且 ID 前缀是手写字面量
- 位置：`ContextCompression.ts:149`、`:156`、`:170`
- 证据：提示词列出的证据类型是「paper chunks, clinical-trial snapshots, selected FDA labels, or FAERS query snapshots」，ID 示例是 `[E1, E3, ctx-xxxxxxxx, nct-NCT01234567, fda-label-..., fda-faers-..., ...]`。`CANONICAL_CITATION_ID_SOURCE`（`Lib/Report/CitationRepair.ts:13`）与 `WriterReview.ts:776` 都有 `db-`，`DATABASE_TOOLS` 对研究员、评估员都开放。
- 分析：数据库记录加入后，压缩提示词没有同步。压缩之后，摘要里可能不保留已读数据库记录的标签与来源，智能体要重新读取。教训 #21：示例 ID 应由代码常量生成，而不是手写。
- 建议：用 `Lib/Evidence/DomainEvidenceIdentity.ts` 里的前缀常量生成这段说明，并补入数据库记录。
- 置信度：中

### [PR-17] P3 · A/D#21/#28 · 提示词与工具描述里手写的数值、字段名、示例 ID 与代码不一致或没有取自常量
- 位置与证据：
  - `PromptRules.ts:18`「~30 candidates」，实际默认是 40（`PaperTools.ts:66` 的 `DR_MAX_SEARCH_RESULTS`，`Types/DrTools.ts:17` 描述也写 default 40）。
  - `PromptRules.ts:18` 手写的过滤字段列表缺 `minSourceQuality`、`minImpactFactor`、`excludeWarned`（`queryFiltersSchema` 里有），而 `ResearchAgent.ts` 的 `formatTask` 明确要求研究员把 `filters.minSourceQuality` 传给 `search_online`。
  - `PaperTools.ts:167` 错误提示里写「e.g. "cand-abc123"」，DR 实际 ID 是 `cand-1` 形式（`CandidateCache.ts:45`，`ToolSpecs.ts:77`、`DrTools.ts:29` 也写 `cand-1`）。
  - `ToolSpecs.ts:113`「Max 5 chunks per call」手写，`READ_PAPER_MAX_CHUNKS`（`Types/DrTools.ts`）已存在。
  - `ToolSpecs.ts:203`「Max 20 calls … bounded to 10 in flight」手写，对应 schema `max(20)` 与 `Tools.ts:451` 的 `new Semaphore(10)` 字面量。
  - ask_user 描述的「up to 5 minutes」手写，对应 `UserInteraction.ts` 的 `DEFAULT_TIMEOUT_MS`。
  - `WriterPrompts.ts:177`「at most 5 table plans and at most 3 figure plans」、`OUTLINE_PRE_SUMMARY_PROMPT`、`WriterOutline.ts:143` 的报错文本，对应 `MAX_TABLES_PER_REPORT`、`MAX_FIGURES_PER_REPORT`；`WriterPrompts.ts:40-42` 的 12 节点、24 字符、6 个时间段对应 `Figures.ts` 里未导出的 `MAX_NODES` 等。
- 分析：目前除第 1、2、3 项外数值恰好一致，但没有同步机制，改常量时提示词会悄悄过期（教训 #21、#28、原则 2）。前三项已经不一致。
- 建议：导出这些常量并在提示词里用模板插值。
- 置信度：高

### [PR-18] P3 · D#69 · 通用提示词里嵌有特定题材的范例，且范例里的 `[E#]` 与真实标签同形
- 位置：`WriterPrompts.ts:66`（中文示范段含 `[E1][E2]`、`[E3]`、`[E4]`）、`:90`（Pardi 2018 mRNA 范例）、`:212-214`（专栏示例标题「ionizable lipids … physiological pH」）；`Prompts.ts:56`（脂质纳米颗粒的示例子问题）、`:141`（SURMOUNT-5 / NCT05822830 / `10.1056/NEJMoa2416394` / PMID 40353578）
- 分析：教训 #69 说输入里的格式样本会被复制。这些范例是 LNP 与替尔泊肽，用于任意题材的综述，会带来题材倾向（专栏标题永远是 LNP 样式的问句，评估员示例里写着一个真实的试验与 DOI）。中文示范段里的 `[E1]`…`[E4]` 与写作时的真实短标签同形，模型若照抄，`remapShortCitationsStrict` 会把它们映射到当次章节的第 1-4 条证据，不会报错，造成静默错引。
- 建议：示例改成明显的占位（`[E_]` 不可行时用不含 `[E#]` 形态的说明文字），评估员示例的 NCT、DOI 改成虚构值；LNP 范例换成与题材无关的结构描述，或放在用户消息里按题材动态选。
- 置信度：中（机制推理，未见实际复制的运行）

### [PR-19] P3 · D#81 · 判读提示词把规划器的解读写成「问题自己的表述」，与快搜回答提示词的写法不一致
- 位置：`EvidenceRationale.ts:300`、`:63`；对照 `AnswerPrompt.ts:192`
- 证据：
```ts
// EvidenceRationale.ts:300
`Question requirements, as the question itself states them: objective: ...`
// AnswerPrompt.ts:192
`Interpreted requirements (the original question takes precedence; preferences are optional and missing evidence remains unknown): ...`
```
- 分析：#81 规则 2 要求别的模型的判断写明是谁判的，并如教训正文所举，用「Interpreted requirements … the original question takes precedence」。判读提示词把规划器的解读说成「问题自己的表述」，并据此用「required conditions」做 direct/partial 的门槛，规划器一旦把 `required` 写得过严，判读会把本来 direct 的段落降为 partial，且没有「以原问题为准」的退路。
- 建议：改成与快搜回答相同的措辞，并在评级规则里补「原问题与要求冲突时以原问题为准」。
- 置信度：中

### [PR-20] P3 · D#28 · 回答提示词的「期刊等级」说法与证据行里的实际字段不一致
- 位置：`AnswerPrompt.ts:51`、`:290`
- 证据：系统提示词「Evidence from top-tier journals (tier 1-2, high impact factor) or highly-cited papers carries more weight」；证据行写的是 `quality: top|high|medium|low`（`TIER_LABELS`，`EvidenceScore.ts:9`）和 `cited: N`，没有影响因子字段（`formatSourceLine` 不输出 IF）。
- 分析：模型看不到「tier 1-2」也看不到「impact factor」，只能自己对应 `top/high`。提示词引用的字段名应与数据中实际出现的一致。
- 建议：提示词改为「`quality: top` or `high`」。
- 置信度：高

### [PR-21] P3 · C/D3 · `buildEmptyResultGuidance`、`SearchContext` 与每次回答多算的 `localPaperCount` 不可达
- 位置：`AnswerPrompt.ts:21-26`、`:199-201`、`:298-335`；`QueryExecutor.ts:753-757`
- 证据：`buildUserPrompt` 只在 `totalEvidence === 0 && searchContext !== undefined` 时走这条路径。`QueryExecutor.ts:529` 与 `:618` 在 `localCandidates`/`topK` 与 `metadataFallbacks` 同时为空时先 `finishWithoutEvidence(ctx); return;`。到 `:761` 时，`metadataFallbacks` 非空则 `answerAbstracts ⊇ metadataFallbacks`，否则 `topK` 非空，`keepCitedPapers(shown, …, answerPassages ≥ 1)` 不为空，所以 `totalEvidence ≥ 1`。`scripts/experiment-*.ts` 调用时不传 `searchContext`。
- 分析：约 45 行提示词（含「If < 20 papers locally, suggest ingesting more」「Excluded: warned journals」等已不会被读到的内容）是死代码，同时每次回答都为它调用一次 `getWorkCountForLibraries(scopeIds)`。
- 建议：删除该分支、`SearchContext`，以及 `QueryExecutor` 里的 `searchContext` 构造与调用参数。
- 置信度：高

### [PR-22] P3 · A/C · 提示词要求的 `coverageDimensions` 没有任何消费者，`researcherTodoOutputSchema` 与提示词里的研究员输出示例互相矛盾且从未使用
- 位置：`Prompts.ts:61`；`Coordinator.ts:111`；`Types/DeepResearch.ts:60`；`Types/DeepResearch.ts:74-80`
- 证据：全库对 `coverageDimensions` 只有这三处出现，没有任何 `.coverageDimensions` 读取。`researcherTodoOutputSchema` 只有定义。提示词里研究员的 check 输出示例是 `{"paperIds", "keyFindings", "confidence", "gaps"}`，没有 `searchQueries`，而该 schema 要求 `searchQueries: z.array(z.string())`（无默认值）。`preferredDatabases` 在协调员用户消息里只写了「(optional)」，没有说明取值范围，也没有提示词解释其含义。
- 分析：每个子问题让模型多写一个无人使用的数组；研究员的输出没有走校验（`todoOutputValidator` 只给评估员与审稿员设置），一旦将来接入这个 schema，会拒绝提示词自己的示例。
- 建议：删除 `coverageDimensions`（提示词、示例、schema）和未使用的 `researcherTodoOutputSchema`，或为研究员接入校验并让示例与 schema 一致。
- 置信度：高

### [PR-23] P3 · C · `ToolSpecs.ts` 的 `catch { return null }`、`as Record<string, unknown>` 与 `ContextCompression.ts` 不必要的类型断言
- 位置：`ToolSpecs.ts:35`、`:58`、`:62`、`:300-309`、`:313-315`；`ContextCompression.ts:252`
- 证据：
```ts
function enabledSearchSourceNames(): string[] | null {
  try { ... } catch { return null; }
}
(opts.summarizer as { baseModel?: string }).baseModel
```
  `LlmProvider`（`Types/Settings.ts:59-76`）本身有 `baseModel`。
- 分析：设置读取失败时直接返回 `null`，工具的 `sources` 枚举不再收窄为已启用来源，没有日志。`as Record<string, unknown>` 在「禁止模式」清单里。`:252` 的断言没有必要。
- 建议：`catch` 里 `log.warn` 后再返回；JSON Schema 的递归处理换成 zod 解析或窄化函数；删除 `:252` 的断言。
- 置信度：高

### [PR-24] P3 · A · 图示提示词里的围栏写成了四个反引号
- 位置：`WriterPrompts.ts:40`
- 证据：源码 `Draw exactly the planned \`\`\`\`mermaid\` diagram`，渲染后是 ` ````mermaid` `（四个反引号加 mermaid，再跟一个反引号）。`Lib/Report/Figures.ts:30` 的 `FENCE` 是 /```mermaid.../，对四反引号开头的块仍能匹配，但会在正文前留下一个游离的 `` ` ``，四反引号围栏也不会被后面的三反引号关闭。
- 分析：显然是笔误；模型可能照抄，导致图示被渲染成代码块或前面多出一个反引号。
- 建议：改为三个反引号。
- 置信度：低-中（笔误确定，模型是否抄写取决于运行）

### [PR-25] P3 · D#88/#55 · 判读提示词末尾叠加补丁式禁令，并引用要避免的原句；写作反模式表同样在提示词里写入被禁词
- 位置：`EvidenceRationale.ts:64-69`；`WriterPrompts.ts:58`（「the myth of…」「…神话」「常见标签」「普遍主张」「错觉」）
- 证据：`explanation` 条目末尾追加「When a question asks what is typical … and NEVER append repetitive boilerplate disclaimers ("does not state whether this is usual practice" / "未说明是否为常用做法") …」，后面又有「Avoid generic praise such as "relevant to the question" or "provides valuable insights"」。
- 分析：#88 规则 2：修问题优先删改合并而不是末尾叠加补丁；#55：「Do NOT X」把 X 本身写进了注意力。这两处把要避免的整句原文放进了提示词，是最容易被复制的样本。
- 建议：把规则写成正向要求（「说明该段落对问题贡献的具体发现与条件」），删掉被禁原句。
- 置信度：中

## 已检查未发现问题的方面

- 12-08 移除的 `field_cascade`、`s2Recommendations`、`find_similar` 在 `src/Services/Query` 下的所有提示词、`ToolSpecs.ts`、MCP 工作流提示词（`src/MCP/Prompts.ts`）里均无残留；`src/Lib/Mcp/` 只含配置写入，没有工具描述。
- 追问提示词里提到的 12 个工具名都在 `FOLLOW_UP_TOOL_NAMES` 与 `RESEARCH_AGENT_TOOLS` 中；`runTool` 对不在 `allowedTools` 的调用有执行层拒绝（#35）。
- 由代码约束的二值不变量：大纲章节数与表图上限（`writerOutlineSchema`）、`anchorPaperIds` 真实性、专栏长度与数量（`CalloutBoxes.ts`）、图示节点与标签长度（`Figures.ts`）、摘要完整性、可用性段落 H2、`[E#]` 映射（`remapShortCitationsStrict`）、内部候选 ID 泄漏拦截、评估员与审稿员固定 todo 计划（`initializeFixedPlan`）、写作者「首个响应必须调用证据工具」（`AgentLoop` 的 `requiredAnyTools`）。
- `callForJson`、`explainEvidence` 的取消信号路径：`withRetry` 传入 `shouldRetry` 排除 `AbortError`，`Promise.allSettled` 之后重抛 `AbortError`，信号量 `acquire(signal)`，符合原则 8。
- 回答提示词的引用格式（`[E1][E2]`、不合并）与追问、DR 写作者一致；`FollowUpPrompt.ts` 的 AI 注释按 #81 标明了来源并隐藏了 direct/partial 档位。
- `AnswerPrompt.ts` 中回答证据标签已去掉重排分数（#81），`Interpreted requirements` 的写法符合 #81。
- 「破折号不由代码改写、不设门禁」「判读不再作为回答闸门」「DR 回答长度与结构由提示词引导」属于文档记录的有意决定，没有当作缺陷报告。
