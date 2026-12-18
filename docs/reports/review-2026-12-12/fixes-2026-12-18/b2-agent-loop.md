# b2-agent-loop 交付记录

## 1. 处理的条目

1. **DR1-14 / MDL-01（P1）与 MDL-08（P2，压缩路径部分）**：
   - **根因**：模型触及输出上限（`stopReason === "length"`，含 OpenAI `length`、Anthropic `max_tokens` / `model_context_window_exceeded`、Gemini `MAX_TOKENS`、OpenAI Responses `incomplete`）时，末尾工具调用的参数可能尚未闭合。Anthropic SDK 的 `MessageStream` 对 `input_json_delta` 使用 `partialParse` 自动补全且在 `content_block_stop` 不做严格校验，下游 `Tools.ts` 又通过 `jsonrepair` 补全 JSON，导致截断的工具调用被当作完整调用执行；`OpenAIResponses.ts` 则直接抛出不可重试错误终止整个代理；`chatComplete` 丢弃了 `finishReason`，致使截断的压缩摘要被当作有效结果替换历史。
   - **做法**：在 `Providers/LLM/Types.ts` 新增 `truncatedToolCalls`、`allReplyToolCalls` 与 `splitTruncatedToolCalls`，在 `chatWithTools` 门面统一将 `length` 终止响应中的截断工具调用（末尾调用及严格 JSON 解析失败的调用）移出 `toolCalls` 并把重放参数规范为 `"{}"`；`OpenAIResponses.ts` 不再对 `incomplete` 函数调用直接抛错，而是按同样契约移入 `truncatedToolCalls`；`chatComplete` 增加可选 `onFinish` 回调。`AgentLoop.ts` 与 `AgentLoopSupport.ts` 照常执行前置完整调用，对截断调用返回 `ERROR:` 工具结果（不执行、不记入重复检测、延迟本步 `todo_complete` 自动退出），文本步骤同步回答全部调用以保持历史结构合法。
   - **改动文件**：`src/Providers/LLM/Types.ts`、`src/Providers/LLM/OpenAIResponses.ts`、`src/Providers/LLM/index.ts`、`src/Services/Query/DeepResearch/AgentLoopSupport.ts`、`src/Services/Query/DeepResearch/AgentLoop.ts`。

2. **DR1-03（P2 高）与 N-04（P2 高）**：
   - **根因**：两项缺陷源自同一套状态设计失误。(a) 上下文压缩复用用于统计汇报的单调递增指标 `stats.peakUtilization` 作为触发条件，压缩成功后峰值永不回落，导致此后每 1 至 2 步重复压缩；(b) `compactMessages` 返回布尔值，将「未达阈值、轮数不足、未配置摘要模型、熔断已开」与「真实压缩失败」混同为 `false`，调用方仅凭峰值利用率不低于 75% 且返回 `false` 即累计失败次数，3 步即熔断（摘要模型调用 0 次）；(c) 二次压缩时 `serializeTurns` 将上一次压缩摘要同样截断为前 500 字符，且窗口溢出裁剪会优先丢弃队首的旧摘要，导致 `IDs Registry` 与 `Failed Calls` 丢失。
   - **做法**：`stats.peakUtilization` 回归纯汇报指标；在 `ContextCompression.ts` 定义判别联合类型 `CompactionResult`（区分 `not_needed`、`skipped`、`compacted`、`failed`），并封装有状态的 `ContextCompactor` 跟踪最近一次 LLM 调用的实际上下文利用率（压缩成功后清零，待下一次调用重新观测）与连续失败熔断器（仅 `failed` 累计失败次数，`skipped` 不消耗失败额度）。`compactMessages` 接入 `chatComplete` 的 `onFinish` 回调，将 `length` 截断摘要视为失败并回滚；取消信号触发时重抛 `AbortError`；`serializeTurns` 按固定前缀完整保留上一次压缩摘要，溢出裁剪跳过旧摘要转而丢弃其后的最早普通轮次，并在计算最低新增轮次时排除压缩脚手架轮次；结构校验仅对压缩接缝之前检查连续 `user` 消息，避免被代理循环自身的连续系统提示误触发回滚。同时顺带清理 `DR1-20`（移除冗余 `baseModel` 类型断言）并在压缩追踪 span 补充 `cache_read_tokens`。
   - **改动文件**：`src/Services/Query/DeepResearch/ContextCompression.ts`、`src/Services/Query/DeepResearch/AgentLoop.ts`。

## 2. 回溯结果

- **`docs/plans/2026-04-27-context-compaction-redesign.md`**：确立了「单层一次性 LLM 压缩、按 Turn 原子切分、75% 阈值、压缩前后严格维护前缀不可变与三家 API 消息结构、失败即快照回滚」的既定方案。本次未改用分层压缩，而是修正触发信号、返回契约与二次压缩摘要保留，确保前缀缓存一次性重建的初衷得以落实。
- **`docs/architecture-lessons.md`（#18、#27、#50、#51、#73、#74、#75）**：#50 与 #75 要求历史仅追加且文字步骤照发工具列表；#73 要求任何流结束即成功的消费端检查 `finish_reason`；#74 要求各退出路径走完契约。据此，截断工具调用采用在历史中保留重放安全调用并追加 `role: "tool"` 错误结果的方式，不修改既有历史，也不在 `runTextCall` 中遗漏配对响应。
- **Git 历史**：`6698507e` 引入了 `peakUtilization` 触发与 `compactionFailures` 熔断器；`b9264258` 与 `3bf1b01f` 引入了正文截断续写（`finishTruncatedProse`），确认其仅覆盖正文步骤且不处理工具调用截断。
- **配置约束（`CLAUDE.md`）**：项目明确规定思考与生成参数默认不配置，因此不通过调大 `maxTokens` 掩盖截断问题。

## 3. 调研证据

| 结论 | 来源 | 质量 | 反向检索与核实 |
| --- | --- | --- | --- |
| Anthropic SDK `MessageStream` 在收到 `input_json_delta` 时对累积缓冲区调用 `partialParse(jsonBuf)`，且在 `content_block_stop` 直接返回快照不做严格 `JSON.parse` 校验，因此 `max_tokens` 截断后 `tool_use.input` 仍表现为合法对象 | `node_modules/@anthropic-ai/sdk/lib/MessageStream.mjs:487-531` | 高（本机依赖源码） | 反向验证：若仅靠 `JSON.parse` 严格校验判断截断，Anthropic 路径会漏检，因此必须以 `stopReason === "length"` 为主信号 |
| 下游工具执行入口使用 `JSON.parse(jsonrepair(call.arguments))`，未闭合 JSON 会被自动补全并通过 Zod 校验 | `src/Services/Query/DeepResearch/Tools.ts:107-114`、`docs/reports/review-2026-12-12/18-models-settings.md` MDL-01 | 高（仓库源码与实测） | 反向验证：本机模拟 OpenAI 与 Anthropic 流式接口均复现截断 `manage_todo` 被补全并执行 |
| `Redecompose.ts` 直接调用 `chatWithTools` 并从 `resp.toolCalls` 查找 `submit_decomposition`，且本批禁止修改该文件 | `src/Services/Query/DeepResearch/Redecompose.ts:64-76` | 高（仓库源码） | 反向验证：若仅在 `AgentLoop` 中拦截截断调用，`Redecompose` 仍可能接受截断结果；在 `chatWithTools` 门面移出 `resp.toolCalls` 可自动保护所有调用方 |
| 压缩后 `validateMessageStructure` 的规则 4 禁止任意位置出现连续 `user` 消息，而 `AgentLoop` 自身在同一轮内会连续追加预算提示与 todo 提醒 | `src/Services/Query/DeepResearch/ContextCompression.ts:132-134`、`AgentLoop.ts:431-448`、`01-dr-agent-loop.md` DR1-06 | 高（仓库源码） | 反向验证：仅对压缩接缝之前检查连续 `user` 消息，可保留对压缩自身拼接结果的防护，同时避免因已有连续系统提示导致误回滚 |

## 4. 实现决定

1. **在 `chatWithTools` 门面拆分 `truncatedToolCalls`，而非在门面直接抛出不可重试错误**：
   - 备选方案：在 `Providers/LLM/index.ts` 遇到 `stopReason === "length"` 且含工具调用时直接抛出 `ProviderError(retryable: false)`。
   - 选择理由：直接抛错会立刻终止耗时较长的 DR 研究员或写作者，丢弃其已检索的全部上下文，且单次调用重试相同请求大概率再次触顶。将截断调用移入 `truncatedToolCalls` 后，前置已完整生成的工具调用可照常执行，截断调用以 `ERROR:` 工具结果告知模型缩短参数或拆分调用，并由现有 `consecutiveErrors` 与 `maxSteps` 约束上限；同时 `Redecompose` 等只读 `resp.toolCalls` 的调用方也自动免于执行截断参数。
2. **在助手历史消息中保留截断调用并将其参数规范为 `"{}"`，配对 `role: "tool"` 错误结果**：
   - 备选方案：从助手消息中删除截断调用，改为追加一条 `role: "user"` 提示。
   - 选择理由：若该轮无文本且仅有单个截断调用，删除后会产生空内容助手消息（Anthropic / Gemini 拒收）或连续两条 `user` 消息；保留原未闭合 JSON 则会被严格的 OpenAI 兼容服务端（如 vLLM）在下一轮重放时拒收 400；使用 `jsonrepair` 修复结果写入历史则可能伪造未说出的参数。规范为 `"{}"` 并紧跟明确说明「未执行」的 `role: "tool"` 消息，对四条适配器路径均结构合法，且不伪造语义。
3. **压缩状态封装为 `ContextCompactor`，触发依据改为最近一次调用的输入利用率且压缩后清零**：
   - 备选方案：在 `AgentLoop.ts` 维护零散的局部变量（`lastInputTokens`、`compactionFailures`、告警标志）。
   - 选择理由：`AgentLoop.ts` 已达 800 行上限，且 `runTextStep` 与主循环两处原本重复了相同的压缩与失败计数代码。封装为 `ContextCompactor` 既统一了状态生命周期（观测、触发、成功清零、仅真失败计数），又避免了 `AgentLoop.ts` 膨胀（改动后维持 802 行，核心新增逻辑集中在 `ContextCompression.ts` 与 `AgentLoopSupport.ts`）。
4. **二次压缩保留前次摘要的策略**：
   - 备选方案：取消 `serializeTurns` 对所有助手消息的 500 字符上限。
   - 选择理由：`docs/plans/2026-04-27-context-compaction-redesign.md` §6.3 已明确普通消息的截断上限是有意用于控制摘要模型输入规模的；本次仅对带 `COMPACTION_SUMMARY_PREFIX` 前缀的前次压缩摘要免除 500 字符截断并在溢出裁剪时跳过它，既完整保留 `IDs Registry` 与 `Failed Calls`，又不破坏既有输入体量预期。

## 5. 验证

### 静态与格式检查

- `npx prettier --write`（6 个改动文件）：通过。
- `yarn typecheck`（后端 `tsc --noEmit` + `scripts/db-sql.mjs --check` + 前端 `tsc -b`）：通过。
- `yarn lint`（`eslint src/ frontend/src/`）：通过（0 error、0 warning）。
- `yarn format:check`：仅报主分支既有基线文件 `src/Providers/CLAUDE.md`，本次改动的 6 个文件全部通过。

### 本机模拟服务端到端实测

复现脚本路径：`/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b2-agent-loop/repro.mts`（本机回环模拟 OpenAI Chat Completions SSE 与 Anthropic Messages SSE，经真实适配器、`chatWithTools`、`chatComplete`、`ContextCompression` 与 `runAgentLoop` 运行）。

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| A. OpenAI 流式混合批次（第 1 个 `manage_todo` 完整，第 2 个在 `finish_reason=length` 截断） | 截断调用被执行（`truncatedCallExecuted: true`），`t2` 变为 `done`，2 步即 `todo_complete` 退出 | 完整调用正常执行，截断调用未执行（`truncatedCallExecuted: false`），收到 `ERROR:` 结果后第 3 步重试成功并完成 |
| B. Anthropic 流式截断（`input_json_delta` 未闭合 + `stop_reason=max_tokens`） | SDK `partialParse` 补全后被执行（`truncatedCallExecuted: true`），2 步即退出 | 截断调用未执行（`truncatedCallExecuted: false`），收到 `ERROR:` 结果后第 3 步重试成功并完成 |
| C. N-04：利用率持续 77% 但前期轮数不足（8 次工具调用） | 第 4 步前耗尽 3 次失败额度触发熔断，`summarizerCalls: 0` | 前期返回 `skipped(too_few_turns)` 不计失败，达轮数阈值后成功压缩 1 次（`summarizerCalls: 1`） |
| D. DR1-03：压缩后利用率降至 30% 及二次压缩摘要保留（前次摘要 994 字符，末尾含唯一 ID） | 利用率降至 30% 后仍反复压缩（`summarizerCalls: 10`）；二次压缩输入截断前次摘要，`secondInputHasFullSummary: false` | 利用率降至 30% 后第 8 至 11 步不再压缩；再次达 77% 且累积足够新轮次时触发二次压缩，完整保留前次摘要末尾 ID（`secondInputHasFullSummary: true`） |
| E. 熔断器与 MDL-08：摘要模型连续返回 `finish_reason=length` 截断摘要 | 截断摘要被当作有效结果接受 7 次（`summarizerCalls: 7`） | 截断摘要均判定失败并保留原历史，连续 3 次真实失败后熔断器打开停止调用（`summarizerCalls: 3`） |

## 6. 提交

- `314c73f9`：`fix(llm): isolate truncated tool calls on length stop and forward onFinish in chatComplete`
- `694965c7`：`fix(dr): handle truncated tool calls in agent loop and redesign compaction trigger/outcome`

## 7. 未处理与风险

- **纯文本截断（DR1-14 后半部分与 DR3-01）**：研究员等无 `preSummaryPrompt` 角色的纯文本交接步骤在 `stopReason === "length"` 时仍未做续写；该路径依赖第 3 批 DR3-01 对 `AgentLoopResult` 返回正文的改造，本次保持边界不介入。
- **`chatComplete` 其余调用方（MDL-08 其余路径）**：本次已为 `chatComplete` 补上可选 `onFinish` 并在 `ContextCompression` 接入；`QueryPlanner`、`WriterOutline`、`WriterAbstract`、`WriterBoxes`、`QueryTitle` 等其他批次负责的调用方暂未改动，可按需接入 `onFinish` 检查 `length`。
- **`formatTruncatedToolError` 文案位置**：因本批并行边界禁止编辑 `Prompts.ts`，截断工具调用的提示模板暂置于 `AgentLoopSupport.ts`，合并后若需统一管理提示词常量可移至 `Prompts.ts`。
- **数据库迁移**：本次未修改 `src/DB/Schema.ts`，正式库无需同步。
