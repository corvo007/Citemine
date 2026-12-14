# DR 工具层与证据存储 审查报告

范围：`src/Services/Query/DeepResearch/` 下 Tools.ts、ToolSpecs.ts、PaperTools.ts、DomainEvidenceStore.ts、DatabaseEvidenceStore.ts、DomainRequests.ts、CandidateCache.ts、CoCitedRecall.ts、PaperEvidenceLedger.ts、SourceActivity.ts、ResearchLibrary.ts、DrEventRepository.ts、RunEvidenceRepository.ts。

HEAD 76380914。除读代码外，我用只读 `sqlite3 -readonly data/app.db`（124,003 条 `dr_events`、70 个运行、28,409 条 `paper_chunk` 证据）核对了多条发现的真实触发频率。文中的「DB」数字均来自这份本机库。未运行任何服务。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 0 |
| P2 | 7 |
| P3 | 8 |

这一层整体扎实。批量写入的 `INSERT_BATCH`、列投影、事务内无网络 I/O、单飞（in-flight）合并与失败即驱逐、`Promise.allSettled` 之后重抛 `AbortError`、共引召回的 `missingOnly` 实现都与 `docs/architecture.md` 和 `docs/plans/2026-12-08-retrieval-path-convergence.md` 一致。问题集中在三处：工具参数与描述不一致导致模型输入被静默丢弃或改写（DR2-01、DR2-06），`read_paper` 与 `search_library` 用两条路径构造同一类型（DR2-02），以及缓存与恢复路径缺少「语料变化」和「失败必须可见」的约束（DR2-03、DR2-05）。

## 发现

### [DR2-01] P2 · D（#40、#21/#28）· 过滤器被写成顶层参数，zod 静默丢弃，DB 中 59/1,580 次 `search_online` 受影响

位置：`ToolSpecs.ts:77`、`ToolSpecs.ts:96`、`PromptRules.ts:18`；schema 在 `Types/DrTools.ts:20`（`filters`）与 `:47`。

证据：

```ts
// ToolSpecs.ts:77  search_online 描述
"... Use optional filters to narrow results (e.g. minYear: 2022, excludePaperTypes: ['preprint'])."
// PromptRules.ts:18
"- `search_online`: ... Optional filters: `minYear`, `maxYear`, `minCitationCount`, ... `languages`"
// DrTools.ts:20  实际参数
filters: queryFiltersSchema.optional().describe("Metadata filters to narrow results"),
```

分析：描述和提示词把 `minYear`、`excludePaperTypes` 写成与 `queries` 并列的键，而 schema 要求它们在 `filters` 对象内。`z.object` 默认丢弃未知键，所以模型把它们放在顶层时调用不报错，过滤却没有生效，模型也得不到任何提示。DB：1,580 次 `search_online` 中，394 次用嵌套 `filters`，59 次只有顶层键（`minYear`、`excludePaperTypes`、`includePaperTypes`、`minCitationCount`、`languages`、`maxSciQuartile` 等），另有 1 次 `search_library` 同样。这 59 次的结果集没有按模型意图过滤（例如要求排除预印本的检索照样返回预印本），模型却以为已过滤。这是 #21/#28（描述与 schema 同步）与 #40（宽松入口）的合并问题。

建议：二选一。把描述与 `TOOL_GUIDE_SEARCH` 改写为 `filters: {minYear: 2022, ...}`；或在 `searchOnlineParamsSchema` 与 `searchLibraryBaseParamsSchema` 加 `z.preprocess`，把 `queryFiltersSchema.keyof()` 内的顶层键并入 `filters`。后者对历史行为更宽容，且在 `parseLlmArgs` 修复链路内。

置信度：高

### [DR2-02] P2 · A（#56）· `read_paper` 构造的 `RetrieveResult` 把表格标成 `text`，并覆盖登记表中已有的 `table` 版本

位置：`PaperTools.ts:347-375`（`chunkType: "text" as const` 在 `:369`，`score: 1.0` 在 `:359`）；对照 `Services/Query/RetrievalResults.ts:50-55`；覆盖发生在 `PaperEvidenceLedger.ts:78`；下游 `Lib/Report/Assembly.ts:334`、`frontend/src/Components/SourceInspector.tsx:161`、`ReferenceInspector.tsx:48`。

证据：

```ts
// PaperTools.ts  executeReadPaper
chunkType: "text" as const,
// RetrievalResults.ts  search_library 路径
chunkType: candidate.objectType === "table" ? "table"
  : candidate.objectType === "chart" || candidate.objectType === "diagram" ? "figure_caption" : "text",
```

`readPaperChunks` 的行已带 `objectType`（`PaperRepository.ts:355`，`FullTextReadRow.objectType`），`executeReadPaper` 没有使用它。

分析：同一类型 `RetrieveResult` 有两条构造路径，`chunkType` 的映射不一致，违反 #56。`registerPaperEvidence` 对 objectId 相同的块「后写覆盖」（`PaperEvidenceLedger.ts:78` 的 `registry.set`），于是先被 `search_library` 命中的表格块，被随后的 `read_paper` 覆盖成 `text`，并带上 `score: 1.0`。DB：`dr_run_evidence` 中 178 条 `chunkType='text'` 且 `score=1.0` 的块，其 objectId 在 `retrieval_views` 里是 `table` 视图，分布在 41 个运行，其中 39 个运行的 `dr_writing_facts` 含这些 id。后果：写作者看到的块少了 `[table]` 标记；`Assembly.ts:334` 把 `chunkType` 冻结进参考文献，前端 `passageIsTable = source.objectType === "table"` 判断失败，表格以纯文本显示。最终类型取决于调用顺序（先读后搜则反过来被搜索版本覆盖）。

建议：抽出一个把 `objectType` 映射成 `chunkType` 的纯函数放进 `Lib/Evidence/`，`RetrievalResults.ts` 与 `executeReadPaper` 共用；`score` 对读取块应取 `0` 或沿用已登记块的值，避免在 `harmonizePaperEvidence` 的排序里压过检索块。

置信度：高

### [DR2-03] P2 · A（原则 9/20）· `searchLibraryCache` 的键没有语料版本维度，失效后仍可被在途检索写回过期结果

位置：`PaperTools.ts:301-311`（键）、`:329-343`（`await localRetrieval` 后 `set`）、`:429-449`（`invalidateSearchLibraryCache`）；触发路径 `Tools.ts:433-485`（`batch_execute`）；缓存在整个运行共享，见 `Orchestrator.ts:111` 与各角色的 `searchLibraryCache`。

证据：

```ts
const cached = ctx.searchLibraryCache.get(cacheKey);
...
const candidates = await localRetrieval(plan, {...});        // 数百毫秒到数秒
...
if (getLocalSearchConfigIdentity() === configIdentity) ctx.searchLibraryCache.set(cacheKey, results);
```

分析：写回前只核对嵌入配置，没有核对语料是否在检索期间变化。开放检索（`paperIds == null`）的失效是「整表清空」，但在途检索的键此刻还不在表里，清空对它无效。检索在 `ingest_papers`、`add_to_library`、`remove_paper` 完成并调用 `invalidateSearchLibraryCache` 之前开始、之后才结束时，写回的是旧语料的结果，直到下一次失效才消失。两条触发路径都真实存在：并行的研究员（`maxParallelAgents=8`，缓存共享）；`batch_execute` 内并行执行状态变更工具。DB：931 次 `ingest_papers` 中 386 次在 `batch_execute` 里，402 次 `add_to_library` 中 121 次在批里，同一智能体同一秒内 `ingest_papers` 与 `search_library` 同批出现 31 次。`ToolCallSchedule.ts` 对顶层调用把入库与库成员变更设为屏障，批内却不受此约束，两套并发策略不一致。后果：之后相同查询（研究员、评估员、审稿人的默认策略键相同）读不到新入库论文。`invalidateSearchLibraryCache` 还用 `JSON.parse(key)` 后按下标 `tuple[2]` 取 `paperIds`，与键的构造耦合在魔数下标上。

建议：在共享缓存旁放一个单调递增的 `corpusVersion`（可挂在 `WeakMap<Map, number>` 上，不改 ToolContext 形状）。检索开始前记录版本，失效函数递增，写回前版本变化则放弃写入。批内是否允许 `ingest_papers` 可另议，这一条不依赖它。

置信度：中（竞态由代码推出，DB 只证明了并发混批确实发生，没有直接观测到过期条目）

### [DR2-04] P2 · A（#21/#28/#56）· `ask_user` 暴露给评估员与写作者，但这两个角色的上下文没有 `userInteraction`，调用必然失败

位置：`ToolSpecs.ts:255`（`EVALUATOR_TOOLS`）、`:277`（`WRITER_TOOLS`，`WRITER_SECTION_TOOLS` 只过滤掉 `manage_todo`，`:284`）；`Prompts.ts:191`（评估员提示词含 `TOOL_GUIDE_ASK_USER`）；`Tools.ts:381-393`；传入点只有 `Orchestrator.ts:176`（协调员）与 `:327`（研究员），评估员（约 `:384-400`）与写作者（约 `:449-462`）的字面量没有这个字段。

证据：

```ts
// Tools.ts:382
if (ctx.userInteraction == null) throw new InternalError("UserInteraction not initialized");
```

分析：评估员提示词明确告诉它可以用 `ask_user`，工具列表也带着，调用却一定得到 `InternalError`（模型只看到 `ERROR: UserInteraction not initialized`，白白消耗一步）。设计文档 `docs/plans/2026-03-24-ask-user-tool.md` D2 与 `:315` 写明评估员与写作者没有 `ask_user`，现状与设计不一致。DB：全库 0 次 `ask_user` 调用，所以是潜伏问题，但评估员与每个写作者的每次请求都在为这个无用工具的描述与 schema 付 token 并占前缀。

建议：从 `EVALUATOR_TOOLS`、`WRITER_TOOLS` 删除 `TOOL_ASK_USER`，从评估员提示词（`Prompts.ts:191`）删除对应段落。若确实想让评估员提问，则需要在评估员 ctx 里传入 `userInteraction` 并重写 D2。

置信度：高

### [DR2-05] P2 · A（#74）· 续跑时 `restoreReportReferences` 对解析失败的冻结记录静默丢弃，调用方还丢弃了计数

位置：`DomainEvidenceStore.ts:260-336`（`safeParse` 失败时 `break`，无日志）、`DatabaseEvidenceStore.ts:86-98`（`continue`，无日志）；调用点 `Orchestrator.ts:142` 丢弃返回的 `DomainRestoreCounts`；检查点字段 `Types/DrCheckpoints.ts:48` 是 `z.array(z.unknown())`。

证据：

```ts
// Orchestrator.ts:142
domainEvidenceStore.restoreReportReferences(resumeFrom.domainEvidence);
// DomainEvidenceStore.ts
const parsedSnapshot = clinicalTrialDetailSchema.safeParse(record["snapshot"]);
if (!parsedSnapshot.success) break;
```

分析：检查点里的领域证据用 `z.unknown()` 入库，再到恢复时逐条解析，失败就跳过且不记录。`docs/plans/2026-11-23-dr-event-storage-dedup.md` §8.1 已经记录了现实中的先例：106 条旧证据（83 条说明书早于 `applicant` 字段、23 条论文段早于 `chunkIndex`）按当前 schema 解析不了。schema 演进后，失败运行的续跑会丢掉其中的试验、说明书或数据库记录，已恢复的章节仍引用这些 `canonicalId`，写作阶段才以「unmatched citations」警告暴露，原因已无从追查。`FollowUpExecutor.ts:395-413` 对同一函数的调用逐条警告，DR 路径没有。顺带：`:272` 的 `reference as Record<string, unknown>` 加手写 `typeof` 判断，是「用手动检查代替 schema」的禁止模式。

建议：`restoreReportReferences` 对每条未恢复的输入记 `log.warn`（带 `kind` 与 `canonicalId`），Orchestrator 对比输入条数与 `counts.total`，不一致时在续跑入口警告或直接失败；把 `reference` 先过一个 `z.object({ kind: z.string(), accessDate: z.string() }).loose()` 再分派，去掉 `as`。

置信度：高

### [DR2-06] P2 · A（#40）· `paperIds: []` 被当成「限定在零篇论文内」，返回空结果，DB 中出现 110 次

位置：`Types/DrTools.ts:46`（`paperIds: z.array(z.string()).optional()`）；`PaperTools.ts:297`、`:300`（`params.paperIds == null` 判断）；`Services/Query/LocalRetrieval.ts:70`（`paperIds?.length === 0` 直接返回 `[]`）。

证据：

```ts
// LocalRetrieval.ts:70
if ((scope !== "all" && scope.length === 0) || paperIds?.length === 0) return [];
```

分析：模型常把「不限制」写成 `"paperIds": []`。DB：13,588 次 `search_library` 中 110 次带空数组，涉及研究员与审稿人。此时结果是「No evidence found」，附带的提示是「检查论文是否已入库」，模型会据此得出错误结论。对审稿人尤其有害：核查论断时得到「无证据」，可能被记为证据缺口。`Tools.ts:160-161` 只在 `length > 0` 时打印「Paper scope」，所以输出里也看不出这个原因。

建议：在 `searchLibraryBaseParamsSchema` 对 `paperIds` 加 `.transform((ids) => (ids != null && ids.length === 0 ? undefined : ids))`（或在 `.min(1)` 失败时给出明确报错）。选前者，与 #40 的宽松入口一致。

置信度：高

### [DR2-07] P2 · D（原则 20，与 PR-02 同根）· `get_references` 的「IN LIBRARY as <id>」按全库判断，`get_paper_details` 却只认本研究库，DB 中出现真实 NotFound

位置：`PaperTools.ts:268-271`（`findExistingWork`，全库）对照 `:377-390`（`getPaperMetadata(..., searchedLibraries(ctx))`，研究员与评估员的范围只有本研究库）；提示词 `Prompts.ts:95-97` 要求「read ones marked IN LIBRARY instead of re-ingesting」。

分析：`00-verdicts.md` 的 PR-02 已确认研究员、评估员的 `search_library` 只搜本研究库而描述写「ALL libraries」。这一条是它的另一个后果：工具标记「已在库」的论文位于别的库，模型随后调用 `get_paper_details` 得到 `NotFoundError`。DB：300 次 `get_paper_details` 中 8 次失败，其中 4 次的 id 在 `works` 里存在、不在本运行的库里（研究员 1 次，评估员 3 次，在 `library_works` 中分别挂在 1 至 3 个其他库）。`read_paper` 则无范围限制，三个工具对同一个 id 的行为不同。

建议：按 PR-02 的结论统一范围。若保持「研究员只搜本研究库」，则 `executeGetReferences` 的标记要限定在 `searchedLibraries(ctx)` 内，或改成「IN CORPUS（另一个库）」，并提示用 `add_to_library` 先加标签。

置信度：高（范围不一致与 NotFound 都有证据；修复方向取决于 PR-02 的决定）

### [DR2-08] P3 · C（原则 5/provider 自包含）· 文献检索源的显示名在 `SourceActivity.ts` 里重复维护一份

位置：`SourceActivity.ts:15-24`（`PAPER_PROVIDER_NAMES`），对照 `Types/ProviderSettings.ts` 各 provider 的 `.meta({ title })`（例如 `"Semantic Scholar Internal (WAF)"`、`"CrossRef"`）。

分析：根 `CLAUDE.md` 规定 provider 的名字只写在它自己的 schema 上，核心代码经 `ProviderFields.ts` 读取。这里手写了 8 项映射，措辞已与 schema 不同（`Semantic Scholar (internal API)`、`Crossref`），新增 provider 时这里不会同步，回退到原始标识。`ProviderFields.ts` 现在只有 `publishers`、`secret`、`required` 的读取器，没有 `title` 的，前端 `Factories.ts:60` 是自己读的。影响只在报告里「已检索的文献库」那一行的措辞。

建议：在 `ProviderFields.ts` 加 `providerTitle(union, value)`，`SourceActivity.ts` 用 `searchProviderSchema` 取名，删掉映射。

置信度：高

### [DR2-09] P3 · B · 每个工具调用额外写一行 `dr_agent_status`，报告正文在事件表里存了两份

位置：`DrEventRepository.ts:217-218`、`:257-286`（`deriveAgentStatus`）；`Writer.ts:563-564`（`emit("answer_delta")` 与 `emit("answer")` 同一段全文）。

分析：DB：`dr_agent_status` 39,889 行，占全部 124,003 行的 32%、4.35 MB，其中 `tool` 37,908 行（只是复述前一条 `dr_agent_tool`），`done` 1,538 行（复制了 `dr_agent_done` 的 `stats`，约 1.86 MB），`running` 443 行（复述 `dr_agent_start.subQuestion`）。读取方：前端 `TimelineModel.ts:85` 把它列为静默类型，`DrStore.ts:299-300` 直接忽略，`scripts/resume-dr.ts:622` 只读 `running` 的 `subQuestion`（`dr_agent_start` 里同样有）。另外 68 个运行的 `answer` 与 `answer_delta` 行逐字节相同（各约 3.3 MB）。`docs/plans/2026-11-23-dr-event-storage-dedup.md` 做的是证据去重，这两项是剩余的重复。每个事件还要多一次同步 `INSERT` 与一次 SSE 推送；回放时要多解析 32% 的行。

建议：确认读取方后移除 `deriveAgentStatus` 与对应的 SSE 类型；或至少去掉 `tool` 与 `done` 两类、不再拷贝 `stats`。`answer_delta` 在回放时已按 `replay: true` 整体替换，可以只持久化 `answer`。

置信度：中（我只核对了前端与 `resume-dr` 的读取方，没有核对外部脚本）

### [DR2-10] P3 · C（原则 4）· 纯函数与格式化逻辑住在 Service 文件里

位置：`SourceActivity.ts:124-271`（`evidenceSource`、`requestedActivitySources`、`domainSourcesInPlay`、`mergeDomainSourceScopes`、`formatSourceActivity`，无 I/O，占文件一半以上）；`PaperTools.ts:45-61`（`formatCandidateList`）；`Tools.ts:395-431`（`summarizeArgs`、`nestFlattenedBatchArguments`、`normalizeBatchToolName`）及 `runTool` 内联的 `read_paper` 头部与空结果文案；`CandidateCache.ts:7-11`（`paperIdentity`）。

分析：`CLAUDE.md`「纯函数（无 I/O、无状态）属于 `Lib/`，不住在编排层 Service 文件中」。`00-verdicts.md` 的 X2-22 只列了别处的同类问题，这几处没有覆盖。

建议：`formatSourceActivity` 与作用域函数迁到 `Lib/Report/SourceActivity.ts`，格式化函数迁到 `Lib/Evidence/`，`paperIdentity` 迁到 `Lib/Paper/`。可与 DR2-02 的映射函数一起做。

置信度：高

### [DR2-11] P3 · D（#21/#28）· 角色提示词点名了该角色没有的工具

位置：`PromptRules.ts:12`（`read_paper`）与 `:14`（`get_corpus_overview`）所在的 `TOOL_GUIDE_LIBRARY_READING`，被 `Prompts.ts:69`（协调员）与 `:116`（研究员）引用；对照 `ToolSpecs.ts:216-225`（`COORDINATOR_TOOLS` 没有 `read_paper`）与 `:227-242`（`RESEARCH_AGENT_TOOLS` 没有 `get_corpus_overview`）。

分析：模型照提示词调用后会得到「Tool is not available to you」（`Tools.ts:93-99`，#35 的运行时防线有效）。DB 中没有出现过这种误调用（唯一一次 `not available` 是模型写出的乱码工具名 `man`），所以是一致性问题，不是线上故障。

建议：把 `TOOL_GUIDE_LIBRARY_READING` 拆成按角色组装，或在 `Prompts.ts` 里对协调员、研究员各自过滤条目。

置信度：高

### [DR2-12] P3 · B · DR 工具的数量参数没有上限，MCP 同类参数有

位置：`Types/DrTools.ts:18`（`maxResultsPerQuery`）、`:46`（`topK`）；对照 `Types/MCP.ts:27`、`:31`（`SEARCH_ONLINE_MAX_RESULTS = 50`）。

分析：`search_online` 每个候选带完整摘要（`Types/MCP.ts` 注释实测平均 2,400 字符），`maxResultsPerQuery: 500` 会一次返回约 1.2 MB 进入智能体上下文；`topK` 在 `PaperTools.ts:333` 还被乘以 4 作为召回量。生成的 JSON schema 经 `sanitizeForGemini` 后给模型看到的是 `maximum: 9007199254740991`。DB 中最大值只有 40（`search_online`）和 20（`search_library`），没有实际发生。

建议：加 `.max(50)` 与 `.max(30)` 之类的上限，数字取与 MCP 一致。

置信度：中（触发路径明确，尚无线上事例）

### [DR2-13] P3 · A（#40）· `manage_todo` 用 `z.coerce.string()`，缺失的 `id` 变成字符串 `"undefined"`

位置：`Types/DrTools.ts:205`（`items[].id`）、`:212`（`itemId`）。

分析：已用 zod 4.3.6 验证：`{description: "x"}`（缺 `id`）解析为 `id: "undefined"`，`itemId: null` 解析为 `"null"`。DB 中有一例：运行 `q-1796387022725-lpyzat` 的 `writer-section-3-3` 的 `plan` 里有 `id: "undefined"` 的项，随后 `check` 也是对 `"undefined"` 操作成功，页面上显示的待办编号就是 `undefined`。`itemId: null` 时本应走 `Tools.ts:353` 的「requires itemId」提示，实际变成 `Todo item "null" not found`。

建议：`z.union([z.string(), z.number()]).transform(String)`，缺失仍由 `required` 拒绝。

置信度：高

### [DR2-14] P3 · C（原则 1/14）· Open Targets 的 id 别名在存储层按 provider 名字特判，缓存键用的是未规范化的请求 id

位置：`DatabaseEvidenceStore.ts:54-60`（`params.source === "opentargets" && /^ENSG\d+$/…`）；对照 `Providers/Domain/OpenTargets.ts:98`（`id.match(/^(?:target:)?(ENSG\d+)$/u)` 已接受裸 ENSG）与 `DatabaseShared.ts:155`（`canonicalDatabaseId`）。

分析：`read` 用请求 id 算缓存键（`:57`），入库时用快照 id 算 `canonicalId`（`:71`）。两者在 provider 返回的 id 与请求 id 不同时会错开，缓存命中不了，重复请求上游，并且每次都用新的 `accessedAt` 覆盖已冻结的快照（`:76`）。Open Targets 的这一种错开被一行特判补上了，规则上核心代码不应按 provider 名字分支（`src/Providers/CLAUDE.md` 的自包含约束），而且补丁没有处理其他可能规范化 id 的来源（例如 UniProt 次级登录号会解析到 `primaryAccession`，`ProteinDatabases.ts:67`）。这是「连锁修补」的信号，原则 14。

建议：在 provider 的 `read` 之前先让 provider 给出规范 id（或让缓存按快照 id 二次查找），去掉存储层的特判。

置信度：低（特判存在是确定的；UniProt 次级登录号的错开没有用真实请求验证，需要用一个已合并的登录号试一次 `get_database_record`）

### [DR2-15] P3 · D（原则 12）· 共引召回完成事件的 `titles` 由排除法得出，会列出并未入库的论文

位置：`CoCitedRecall.ts:82-89`。

证据：

```ts
const missed = new Set([...result.failed.map((f) => f.title), ...result.abstractOnly.map((p) => p.title)]);
...
titles: selected.filter((p) => !missed.has(p.title)).map((p) => p.title),
```

分析：`titles` 是「选中的，减去失败与仅摘要的」。`result.skipped`（库里已有、只是补了标签）与因 300 秒整体超时或取消而既不在 `ingested` 也不在 `failed` 的论文（`10-ingestion-pipeline.md` 的 ING1-06）都会被列为「已补入」，而同一事件的 `ingested` 计数不含它们，页面上数字与列表对不上。

建议：用 `result.ingested`（workId）反查标题，或对 `skipped` 单独计数；不要用排除法。

置信度：中

## 已检查未发现问题的方面

- **数据库规范**：`RunEvidenceRepository` 的 `INSERT_BATCH = floor(900/4)` 与列数一致（`queryId`、`canonicalId`、`kind`、`data`），读取批 900 加 `queryId` 共 901 个变量；列投影齐全；`saveDrCheckpoint` 的事务内无 `await` 与网络 I/O，嵌套由 savepoint 处理；`dr_run_evidence` 的唯一索引与 `dr_checkpoints` 主键都被查询计划命中（已用 `EXPLAIN QUERY PLAN` 核对）。
- **与 `2026-11-23-dr-event-storage-dedup.md` 的一致性**：写入端只存 id（65 条 facts 事件的 `evidenceChunkIds` 全部能在 `dr_run_evidence` 找到，缺 0 条）、`storeRunEvidence` 后写覆盖、`readPaperEvidence` 缺 id 即抛错、`pruneFinishedCheckpoints` 只清 done 运行；`withoutRawRecord` 对试验与说明书生效（`clinical_trial` 与 `fda_label` 行的 `rawRecord` 为 0 条）。章节事件里有 83 个 `fda-label-*` id 不在证据表，它们是 07-24、10-19、10-24 三批早于该设计的运行，设计 §8.1 已说明，且章节证据只有 `--draft-events` 读取。
- **数据库记录 `raw` 字段**：`database_record` 快照（含 `raw`，平均约 40 KB，最大 458 KB）被完整存进 `dr_run_evidence`，合计约 1.7 MB；`dr_writing_facts` 里有 7 行带 `raw`（其中 44 条记录合计约 1.8 MB），这是 `withoutRawRecord` 的 `default` 分支不处理 `database_record` 的结果。体量不大，且 `get_database_record` 的 `section=raw` 需要它，未单列。
- **共引召回 `missingOnly`**：`CoCitedRecall.ts` 与 `CoCitation.ts:90-107` 的实现和 `docs/architecture.md`、`2026-12-08-retrieval-path-convergence.md` 一致（`limit: 10, pool: 100, sinceYear: null, missingOnly: true`，阈值 `0.6`、`5%`、下限 8 不变）；`signal` 一路传入 `findCoCitationPath`、`enrichPapers`、`ingestPapers`；`invalidateSearchLibraryCache` 在入库后调用；`listLibraryPapersPage` 对 DR 库（最大 177 篇）的一次性全读没有问题。
- **取消信号**：`executeBatchExecute` 在 `Promise.allSettled` 之后遍历全部拒绝项并重抛 `AbortError` 与 `ServiceDownError`；`Semaphore.acquire` 带 `ctx.signal`；`executeSearchLibrary` 与 `executeSearchOnline` 把 `ctx.signal` 传给下游；`SourceActivityLog.run` 对 `AbortError` 与 `BadRequestError` 回退计数。
- **单飞合并与失败驱逐**：`DomainEvidenceStore` 的试验、说明书、FAERS、药物身份请求与 `DatabaseEvidenceStore` 的 `search`、`read` 都在失败后删除在途条目；成功路径只用 `finally` 删除同一个 promise。
- **`PaperEvidenceLedger`**：`register` 内无 `await`，在单线程下没有竞态；`sync`、`reset`、`closure`、`settle` 的不变量与文件头注释一致；`WeakMap<registry, ledger>` 不泄漏。写作阶段每次保存检查点都重写整个证据表的开销（单运行最多 1,868 块、约 4.7 MB）已由 `03-dr-writer.md` 的 DR3-08 覆盖，这里不重复。
- **`CandidateCache`**：`queryCache` 有 200 条上限，`cache` 无上限但每个运行约 880 个候选、数 MB，量级可接受。缓存键包含查询、来源、过滤器与结果数；`getCachedQuery` 只缓存无降级的成功结果。
- **`search_library` 缓存键其余维度**：嵌入配置标识、查询、排序后的 `paperIds`、`topK`、角色策略、范围、合并后的过滤器、`sentenceFunctions` 都在键内，缺的只有语料版本（DR2-03）。
- **规模与规范**：本范围内所有文件都低于 600 行（最大 `DomainEvidenceStore.ts` 569）；没有 `any`、`@ts-ignore`；`as Record<string, unknown>` 的几处中，`ToolSpecs.ts` 的 JSON schema 处理属于对 `z.toJSONSchema` 输出的窄化，`DrEventRepository.ts:292` 的 `as unknown as AgentLoopStats` 已由 `23-db-repositories.md` 的 DB-07 覆盖；`PaperTools.ts:161` 的 TODO 无追踪条目已由 X1-16 覆盖。
- **工具名与提示词同步（#21/#28）**：`Tools.ts` 的分派表与 `ToolSpecs.ts` 中的名称一一对应；`resolveTools` 在每个循环开始时调用一次，循环内工具列表一致（#75）；`enabledSearchSourceNames` 的 `catch { return null }` 已由 `31-forbidden-patterns.md` 覆盖。
- **`manage_todo` 之外的宽松入口**：`sanitizeLlmArgs` 递归解包双重编码，`parseLlmArgs` 只按 schema 修类型，`batch_execute` 按调用逐个校验，一个坏调用不拖累其余（`Tools.ts:438-449`）。
- **DR 其它路径**：`ResearchLibrary.ts` 的恢复与命名逻辑、`SourceActivity.ts` 的 `restore` 与计数、`DrEventRepository.ts` 的 `seq` 计数器与缓冲刷新（每个智能体独立缓冲）没有发现问题。
