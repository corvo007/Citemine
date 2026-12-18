# b3-dr-writer 交付记录

## 1. 处理的条目

1. **DR3-01 / DR1-04（P1）、DR1-14 纯文本交接截断与 DR3-14（P3）**：
   - **根因**：`finishTruncatedProse` 在回复触及输出上限（`stopReason === "length"`）时按仅追加方式续写并把拼接后的全文放入返回的 `LlmToolResponse`，但 `messages` 为维持前缀缓存不可变（教训 #50）仍保留分段原始消息；下游章节写作与修订提取函数倒序扫描 `messages`，导致拼接结果被忽略、长章节静默丢失前半段或整节修订被丢弃。此外，无 `preSummaryPrompt` 角色的交接步骤（`runFinalSummaryStep` 与纯文本 `no_tools` 出口）未接入 `finishTruncatedProse`；末步触及 token 预算时直接 `return` 跳过统一收尾；`WriterOutline` 降级、`WriterBoxes` 与 `WriterAbstract` 的 `chatComplete` 调用未检查 `finishReason`，截断 JSON 经 `jsonrepair` 补全后会被静默接受。
   - **做法**：在 `AgentLoopResult` 新增 `proseResponse`，由 `runOptionalPreSummaryStep` 在全部出口（含末步 token 预算改为 `break` 走统一收尾）返回拼接后的正文对象；`finishTruncatedProse` 增加非空文本保护与步骤标签参数，并复用到 `runFinalSummaryStep` 及无 `preSummaryPrompt` 的 `no_tools` 出口。`extractMatchedUnitFromMessages` 与 `extractValidatedSingleSectionFromMessages`（以及全部章节、导语、子节、修订和大纲调用方）改为优先且唯一校验 `result.proseResponse.text`，不再回退扫描 `messages` 中的续写碎片。`WriterOutline`、`WriterBoxes`、`WriterAbstract` 全部接入 `b2-agent-loop` 新增的 `chatComplete(..., onFinish)`，对 `length` 截断响应按失败处理并触发既有重试或降级。
   - **改动文件**：`src/Services/Query/DeepResearch/AgentLoopTypes.ts`、`src/Services/Query/DeepResearch/AgentLoopSupport.ts`、`src/Services/Query/DeepResearch/AgentLoop.ts`、`src/Services/Query/DeepResearch/WriterSectionShared.ts`、`src/Services/Query/DeepResearch/WriterSections.ts`、`src/Services/Query/DeepResearch/WriterSubsections.ts`、`src/Services/Query/DeepResearch/WriterReview.ts`、`src/Services/Query/DeepResearch/WriterOutline.ts`、`src/Services/Query/DeepResearch/WriterBoxes.ts`、`src/Services/Query/DeepResearch/WriterAbstract.ts`、`src/Lib/Report/RevisionPatch.ts`。

2. **DR2-02（P2 高）与 N-05（P3）**：
   - **根因**：`executeReadPaper` 硬编码 `chunkType: "text"` 与 `score: 1.0`，未按 `FullTextReadRow.objectType` 映射类型，导致同一块先经 `search_library` 登记为 `table` 后再经 `read_paper` 被覆写为 `text` 且评分变为 `1.0`（违反教训 #56）。`executeSearchOnline` 用 `|` 和 `||` 拼接查询词生成缓存键，使 `["BRCA|PARP"]` 与 `["PARP", "BRCA"]` 碰撞，且 `params.sources?.sort()` 原地修改入参（违反第一原则 9）。
   - **做法**：在 `Lib/Evidence/EvidenceBlocks.ts` 提取共用纯函数 `chunkTypeFromObjectType`，由 `RetrievalResults.ts` 与 `executeReadPaper` 共同调用；`executeReadPaper` 在对象已登记于 `evidenceRegistry` 时沿用原检索 `score`，否则设为 `0`，避免在 `harmonizePaperEvidence` 排序中压过真实检索块。`executeSearchOnline` 改用结构化 `JSON.stringify` 序列化归一化查询数组、去重排序后的来源副本、按字段排序的规范过滤器键值与 `effectiveMaxResults`，与同文件 `search_library` 缓存键风格一致。
   - **改动文件**：`src/Lib/Evidence/EvidenceBlocks.ts`、`src/Services/Query/RetrievalResults.ts`、`src/Services/Query/DeepResearch/PaperTools.ts`。

3. **DR2-01（P2 高）**：
   - **根因**：`ToolSpecs.ts` 与 `PromptRules.ts` 将 `search_online`、`search_library` 的过滤示例写成顶层字段（如 `minYear: 2022, excludePaperTypes: ['preprint']`），而 `Types/DrTools.ts` 要求嵌套在 `filters` 对象内；Zod 默认丢弃未知键，导致历史记录中 59 次 `search_online` 调用静默未过滤（违反教训 #21、#28、#40）。
   - **做法**：同步修正 `TOOL_SEARCH_ONLINE`、`SEARCH_LIBRARY_BASE_DESCRIPTION` 与 `TOOL_GUIDE_SEARCH` 中的示例为嵌套 `filters: { ... }` 写法；同时在 `Types/DrTools.ts` 为 `searchOnlineParamsSchema`、`searchLibraryBaseParamsSchema`、`searchLibraryParamsSchema` 增加 `z.preprocess(hoistTopLevelFilters, ...)`，将误放于顶层的 `queryFiltersSchema` 键折叠进 `filters`（与显式 `filters.*` 重叠时以显式值为准），兼顾契约清晰与宽松入口。
   - **改动文件**：`src/Types/DrTools.ts`、`src/Services/Query/DeepResearch/ToolSpecs.ts`、`src/Services/Query/DeepResearch/PromptRules.ts`。

## 2. 回溯结果

- **提交 `5819a36a`（`feat(dr): finish a cut-off prose reply by continuing it instead of rewriting it`）**：确立了截断正文「保留已写文本、回退到行边界、仅追加续写轮次」的设计，以满足前缀缓存不可变（教训 #50）。因此本次不修改 `messages` 中的历史消息，而是通过 `AgentLoopResult.proseResponse` 将拼接正文显式传给下游。
- **第一波合入 `b2-agent-loop`（`314c73f9`、`694965c7`）与交付记录 `b2-agent-loop.md` §7**：已为 `chatComplete` 增加可选 `onFinish` 回调，并明确将无 `preSummaryPrompt` 角色的纯文本交接截断与 DR3-01 留给本批统一处理。
- **`docs/architecture-lessons.md`（#21、#28、#40、#50、#56、#73、#74）**：分别约束了工具说明与 schema 同步、宽松入口、历史仅追加、同一类型多构造路径一致、消费端检查 `finish_reason` 以及全部退出路径走完契约。

## 3. 调研证据

| 结论 | 来源 | 质量 | 反向检索与核实 |
| --- | --- | --- | --- |
| Zod v4 的 `z.toJSONSchema(z.preprocess(fn, inner), { io: "input", unrepresentable: "any" })` 会解包管道并输出完整的内部对象 JSON Schema，与未包裹对象一致 | 本机 `npx tsx` 实测仓库 `manageTodoParamsSchema` 与改造后的 `searchOnlineParamsSchema` | 高（本机运行时实测） | 反向验证：`z.preprocess` 返回 `ZodPipe`，不能直接链式 `.extend()`，因此 `rawSearchLibraryBaseParamsSchema` 先 `.extend()` 再分别包裹 `z.preprocess` |
| `Tools.ts` 的 `read_paper` 格式化逻辑已预留 `c.chunkType !== "text" ? " [" + c.chunkType + "]" : ""`，仅因 `executeReadPaper` 硬编码 `"text"` 而一直未触发 | `src/Services/Query/DeepResearch/Tools.ts:225` | 高（仓库源码） | 反向检查全仓 `.score` 用法，确认 `EvidenceIdentity.ts:358,435` 以 `score` 作为元数据完整度平局时的排序依据，读取块设为已登记值或 `0` 不会误压检索块 |
| `scripts/test-dr-report-architecture.ts:676` 直接以 4 参数调用 `extractValidatedSingleSectionFromMessages` | `scripts/test-dr-report-architecture.ts:676-693` | 高（仓库源码与运行实测） | 反向检查全部调用方，将 `proseText` 设为末尾可选参数，既保护主路径又保持既有脚本兼容 |
| `finishTruncatedProse` 遇到空文本且 `stopReason === "length"`（例如思考令牌耗尽输出上限）时，若继续续写会向模型发送空 `tail` 提示 | `src/Lib/Models/TruncatedReply.ts:36-42`、`src/Services/Query/DeepResearch/Prompts.ts:228-242` | 高（仓库源码） | 在续写循环条件增加 `reply.text.trim().length > 0`，避免对空回复发起无意义续写 |

## 4. 实现决定

1. **下游提取以 `result.proseResponse.text` 为唯一依据，不回退扫描 `messages`**：
   - 备选方案：先校验 `proseResponse.text`，若失败再回退倒序扫描 `messages`。
   - 选择理由：当续写后的完整正文未通过校验时，回退扫描 `messages` 会遇到单独存在的尾段续写消息，尾段若恰好满足字数与引用门槛会静默通过校验并丢失前半段。因此一旦传入 `proseText`（或存在 `proseError`），不再扫描原始消息历史；仅未传 `proseText` 且无 `proseError` 的直接调用方保留原扫描行为。
2. **DR2-01 同时修正文案说明与增加 schema 顶层键折叠**：
   - 备选方案：仅修改工具描述和提示词，或仅在 schema 增加 `z.preprocess`。
   - 选择理由：仅改文案无法防护模型习惯性输出顶层过滤键；仅加 `z.preprocess` 会保留文档与 schema 的矛盾（违反教训 #21、#28）。两者同时完成，且 `hoistTopLevelFilters` 仅使用 `Object.entries` 与新对象组装，不修改入参也不引入任何类型断言。
3. **`executeReadPaper` 评分策略**：
   - 备选方案：一律设为 `0`。
   - 选择理由：同一块若已被 `search_library` 检索命中并登记，保留其原有检索评分可避免 `read_paper` 抹掉已有相关性信号；首次由 `read_paper` 读入的块设为 `0`，避免压过检索块。

## 5. 验证

### 静态与格式检查

- `npx prettier --write`（全部 17 个改动 `.ts` 文件）：通过。
- `yarn typecheck`（后端 `tsc --noEmit`、`scripts/db-sql.mjs --check`、前端 `tsc -b`）：通过。
- `yarn lint`（`eslint src/ frontend/src/`）：通过（0 error、0 warning）。
- `yarn format:check`：仅报主分支既有基线文件 `src/Providers/CLAUDE.md`，本次改动的 17 个文件全部通过。
- `npx tsx scripts/test-dr-report-architecture.ts`：129 项通过，1 项失败为 `b2-dr-orchestrator`（`3fcd213b`）移除评估员 `TOOL_GUIDE_ASK_USER` 后的既有提示词断言，与本次改动无关。

### 隔离环境修复前后对照实测

复现脚本路径：`/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b3-dr-writer/repro.mts`（本机回环模拟 OpenAI 流式接口与独立临时 SQLite 数据目录，未触碰正式 `data/` 与 `:3000`）。

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 1. DR3-01 章节截断续写提取 | `hasProseResponse: false`，`extractedLen: 619`，`hasPart1: false`，`hasPart2: true`（前半段静默丢失） | `hasProseResponse: true`，`extractedLen: 1156`，`hasPart1: true`，`hasPart2: true`（完整保留） |
| 2. DR3-01 章节修订截断续写 | `issue: 'contains no "## 1. Mechanism" heading'`，`hasPart1: false`，`hasPart2: false`（修订被丢弃） | `issue: null`，`hasPart1: true`，`hasPart2: true`（完整应用） |
| 3. DR1-14 纯文本交接截断续写 | `stopReason: 'length'`，`hasPart1: true`，`hasPart2: false`，`llmCalls: 2`（未续写） | `stopReason: 'stop'`，`hasPart1: true`，`hasPart2: true`，`llmCalls: 3`（续写完成） |
| 4. DR3-14 `WriterBoxes` 截断 JSON | `insertedCount: 1`，`llmCalls: 1`（`jsonrepair` 静默接受截断 JSON） | `insertedCount: 0`，`llmCalls: 2`（两次均因 `length` 拒收并安全保持正文不变） |
| 5. DR2-02 `read_paper` 表格块类型与评分 | `readChunkType: 'text'`，`readScore: 1`，登记表被覆写为 `text / 1` | `readChunkType: 'table'`，`readScore: 0.72`，登记表保持 `table / 0.72` |
| 6. N-05 `search_online` 缓存键碰撞 | 两组查询均生成 `brca|parp||||{}||40`（`collided: true`） | 分别生成 `[["brca|parp"],null,[],40]` 与 `[["brca","parp"],null,[],40]`（`collided: false`） |
| 7. DR2-01 顶层过滤参数与 JSON Schema | `onlineFilters: undefined`，`libFilters: undefined`（过滤条件被静默丢弃） | `onlineFilters: { minYear: 2020, excludePaperTypes: ['preprint'] }`，`libFilters: { minYear: 2021, languages: ['en'] }`，`jsonSchemaHasProps: true` |

## 6. 提交

- `f9875f24`：`fix(dr): return stitched prose from AgentLoop and guard truncated handoffs and writer completions`
- `924c6b94`：`fix(dr): preserve table chunkType and retrieval score in read_paper and avoid search_online cache key collisions`
- `c89d0aab`：`fix(dr): align search filter tool descriptions with schema and hoist top-level filter keys`

## 7. 未处理与风险

- **`scripts/test-dr-report-architecture.ts` 中 1 条既有失败断言**：`researcher and evaluator gate ClinicalTrials/FDA/FAERS instructions on domainSources` 仍断言评估员提示词含 `ask_user` 相关段落（已由 `b2-dr-orchestrator` 的 `3fcd213b` 移除），不在本批范围，未顺手改动。
- **`parseLlmArgs` 与 `z.preprocess` 组合的边界情形**：若模型将顶层过滤键传为错误标量类型（例如顶层 `minYear: "2020"`），`hoistTopLevelFilters` 折叠后 Zod 报 `filters.minYear` 类型错误，而 `parseLlmArgs` 按路径回填原始对象时找不到 `filters` 键，会直接把清晰的 Zod 校验错误返回给模型重试，不会静默丢弃。
- **数据库迁移**：本次未修改 `src/DB/Schema.ts`，正式库无需同步。
