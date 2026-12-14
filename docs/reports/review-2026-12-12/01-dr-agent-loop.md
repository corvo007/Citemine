# DR 代理循环与编排 审查报告

范围：`src/Services/Query/DeepResearch/` 下 AgentLoop、AgentLoopSupport、AgentLoopTypes、Orchestrator、Coordinator、ResearchAgent、RoundPlanning、Redecompose、TodoState、ToolCallSchedule、UserCheckpoint、UserInteraction、ContextCompression。为核实调用链，另读了 Tools.ts、PaperTools.ts、WriterSections/Subsections/Review 的相关片段，以及 Providers/LLM、Lib/Report 的相关函数。基线 HEAD 76380914，只读审查，未运行任何服务。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 5 |
| P2 | 9 |
| P3 | 8 |

整体评价：#34、#35、#50、#72、#75 的主干做得扎实。工具名运行时校验、历史仅追加、研究员错峰启动、文字步骤照发工具列表并记录缓存令牌，这些都核对通过。问题集中在三处：压缩与续写这类后加机制和主循环的衔接、检查点续跑的状态保存、用户检查点超时的默认值。其中 DR1-01、DR1-02、DR1-04、DR1-05 是静态读码即可确认的功能缺陷。

## 发现

### [DR1-01] P1 · A Bug（检查点/续跑）· 被兄弟代理的 round abort 连带终止的研究员，被当作"已完成"写入检查点，续跑不会重跑

位置：`Orchestrator.ts:287-288, 342-356`（`recordRoundStatus` 在 `:272-276`，续跑读取在 `:257-259`）

证据：
```ts
} catch (err) {
  if (signal?.aborted === true) throw err;
  if (err instanceof ServiceDownError) { roundAbort.abort(err); throw err; }
  const reason = ...
  if (!roundAbort.signal.aborted) emitDrEvent("dr_agent_failed", { agentId, error: reason });
  return recordRoundStatus(i, failedStatus(task, reason));   // 落盘
}
```

触发路径：
1. 研究员 A 的 `ingest_papers` 抛 `ServiceDownError`。A 的 catch 调用 `roundAbort.abort(err)` 后直接 throw，A 不落盘。
2. 研究员 B、C 正在跑。它们的 `ctx.signal` 是 `roundSignal`，所以下一次 LLM 调用得到 `cutShort` 构造的 `AbortError`（`Providers/LLM/index.ts:78-90`）。
3. 此时用户信号没有 abort，且错误不是 `ServiceDownError`，所以走到末尾的 `recordRoundStatus(i, failedStatus(...))`。这行会 `saveRoundProgress()`，把 B、C 以 `Agent failed: ...LLM call cancelled` 写进 `roundStatuses`。
4. 整轮随后抛错（`:360-365`）。用户修好服务后点"续跑"，`completedByIndex` 已含 B、C。`pending` 只剩 A 和未启动者，B、C 不再运行。评估者看到的是两条"Agent failed"。

后果：服务恢复后续跑，仍丢失被连带终止的子问题。这违反检查点"从最后保存的有效工作续跑"的意图，也使 `:354` 注释里"由 run 自身错误解释"的设计失效，因为状态已被持久化。同路径下，非服务类失败（如耗尽 `LLM_OUTAGE_WAITS_MS` 的 ProviderError）也被当作已完成，续跑同样不重试。后一半可能是有意设计，需确认。

建议：`roundAbort.signal.aborted` 为真时，只返回内存中的 failedStatus，不调用 `recordRoundStatus`。让这些研究员保持"未完成"，续跑时重跑。对非服务类失败是否允许续跑重试，需用户决定。

置信度：高（连带终止部分）；中（非服务类失败是否有意）。

### [DR1-02] P1 · A Bug · 用户未在 60 s 内回应计划检查点，会被当成"用户反馈 No response (timeout)"，触发重新分解并替换协调者的计划

位置：`UserInteraction.ts:33-36`；`UserCheckpoint.ts:59-66`；`Orchestrator.ts:199-214`

证据：
```ts
// UserInteraction.ts
const timer = setTimeout(() => {
  this.pending.delete(interactionId);
  resolve({ selectedOptions: [], freeText: "No response (timeout)" });
}, timeoutMs);
// Orchestrator.ts
if (decompositionReview.freeText != null && decompositionReview.freeText.length > 10) {
  ... const userGuidedTasks = await redecompose(plannedQuestion + `\n\nUser feedback on research plan: ${freeText}`, [], {空评估}, ...);
  if (userGuidedTasks.length > 0) { tasks.length = 0; tasks.push(...userGuidedTasks); emitDrEvent("dr_decomposed", {..., revisedByUser: true}); }
```

触发路径：`waitForResponse` 超时是 resolve（不是 reject）。`askUserCheckpoint` 的 `defaultResponse` 只在 catch 里生效，所以对超时永远用不到。超时返回的 `freeText` 有 21 个字符，大于 10，被当作用户修改意见。Web 页面上用户离开时必然走这条路径，`docs/plans/2026-10-24-dr-fix-tracker.md` P1-1e 也写着"计划 60 s 后默认继续"。

后果：
- 多花一次协调者模型调用。
- 经过检索探路、种子库、待办输出得到的计划，被一个没有检索上下文、`gaps` 为空的重新分解替换。
- 时间线上记为 `revisedByUser: true`，与事实不符。
- 只有当 `redecompose` 失败回退到 `evaluation.gaps.map`（空数组）时，才碰巧保留原计划。

建议：让 `waitForResponse` 超时 reject 一个明确的超时错误，由 `askUserCheckpoint` 返回 `defaultResponse`。或者让 `waitForResponse` 接收默认值，超时 resolve `defaultResponse`。`ask_user` 工具路径（`Tools.ts:392`）需另给默认值。

置信度：高。

### [DR1-03] P1 · A Bug / B 性能（#18/#27）· 压缩触发依据是"峰值"利用率且永不回落，压缩后每 1~3 步重复压缩；二次压缩只取已有摘要的前 500 字符

位置：`AgentLoop.ts:214-217, 453-461, 474-479`；`ContextCompression.ts:205, 220-227, 355`

证据：
```ts
// AgentLoop.ts
if (stats.peakUtilization == null || utilization > stats.peakUtilization) stats.peakUtilization = utilization;
...
const compacted = await compactMessages(messages, { utilization: stats.peakUtilization, ... });
// ContextCompression.ts
if (utilization == null || utilization < COMPACTION_THRESHOLD) return false;
if (turns.length < KEEP_RECENT_TURNS + MIN_TURNS_TO_COMPACT) return false;   // 7
parts.push(`ASSISTANT${toolHint}: ${m.content.slice(0, 500)}`);
```

分析：全仓库没有重置或下调 `peakUtilization` 的代码（grep 确认）。首次压缩后 `peak >= 0.75` 永远成立，压缩与否只取决于 turn 数。压缩后的 `messages` 是 `system + 初始 user + 摘要 assistant + continue user + 最近 3 个 turn`，约 5~6 个 turn。再追加 1~2 步（含 todo 提醒等 user 注入各算一个 turn）就达到 7，再次满足条件。

第二次压缩时 `oldTurns` 含上一次的摘要 assistant 消息，`serializeTurns` 只取其前 500 字符。摘要里靠后的"Failed Calls (DO NOT RETRY)"、"IDs Registry"（candidateIds、paperIds、引用标签）整体丢失。

后果：
- 每约 2 步一次摘要模型调用。
- 每次压缩都重写前缀，缓存命中归零。#18 要求"一次性压缩"，这里变成持续压缩。
- 压缩后的"精确 ID"逐轮蒸发，代理会重复搜索和入库。

触发条件：模型上下文窗口使 `inputTokens / window >= 0.75` 发生。128K 级别窗口易触发，1M 窗口基本不触发。

建议：用本轮实际输入 token（`stats.stepTimings.at(-1)?.inputTokens / contextWindow`，即 `lastInputTokens` 的利用率）判断压缩，而不是峰值。这与 `tokenBudget` 的判断一致。压缩后不要再保留旧峰值，或在压缩成功后重置它。

置信度：高（机制）；中（线上频率取决于模型窗口）。

### [DR1-04] P1 · A Bug（#74）· 截断续写拼出的整段正文只存在于返回值里，不在 `messages`；下游从 `messages` 提取，会丢掉前半段或整节报错

位置：`AgentLoopSupport.ts:211-232`；`AgentLoop.ts:266-275`；提取方 `WriterSections.ts:165-173, 288-296`、`WriterSubsections.ts:281-289`、`WriterReview.ts:938`（`Lib/Report/RevisionPatch.ts:209-230`）、`WriterSectionShared.ts:173-198`

证据：
```ts
// finishTruncatedProse: 每一段续写都是独立的 runTextStep，各自 push 进 messages
const next = await runProseStep(buildProseContinuationPrompt(resume.tail, resume.atLineStart));
const text = joinContinuation(resume, next.text);
reply = { ...next, text };                      // 拼好的全文只在返回对象里
// extractMatchedUnitFromMessages: 从 messages 末尾向前，逐条单独校验 assistant 消息
for (let i = messages.length - 1; i > firstEvidenceIdx; i--) { ... validator(msg.content) ... }
```

触发路径：prose 回复 `stopReason === "length"`（文档记录端点会在 8,192 token 处截断）。
- `preSummaryValidator` 校验的是拼接后的全文，通过。
- `messages` 里是三条独立消息：被截断的前半段、"续写"user 提示、续写的后半段。
- 提取方从末尾向前找。后半段单独校验时，无 H2 会被补上 `## 标题`，只要含 `[E#]` 且正文 ≥200 字并以完整句收尾，就通过。该节落盘的是缺了前半段（最长约 8K token）的正文，且没有任何告警。
- 若后半段不含 `[E#]`，则退回前半段。前半段尾部常是残句而失败，于是抛 `WriterCitationInvariantError`，整节失败。

后果：这个机制的用途是在端点截断时保住长节。而下游读取方式使这一路径要么静默丢内容，要么报错，二者都不符合设计初衷。`docs/reports/2026-12-10-remote-phase1-and-dr-validation.md` 记录续写 0 次触发，所以尚未暴露。12-07 报告里"真机续写"验证的是单次调用拼接，没有走 `extractMatchedUnitFromMessages` 这条消费路径。

建议：让 `AgentLoopResult` 带出经校验的 `proseResponse`（或拼接后的 `prose` 文本），三个提取方改读它。或者在 `finishTruncatedProse` 之后向历史追加一条完整正文的 assistant 消息（只追加，满足 #50），并避免后半段被当成独立候选。优先采用前者。

置信度：高（读码确认，调用链 `runOptionalPreSummaryStep → finishTruncatedProse → messages`）。

### [DR1-05] P1 · D 前提漂移/#56 · `givenAbstracts` 只在协调者的 `ToolContext` 上设置，研究员、评估者、写作者的 `search_library` 实际不附摘要

位置：设置点 `Coordinator.ts:78`；读取点 `Tools.ts:193-204`；未设置的构造路径 `Orchestrator.ts:316-335`（研究员）、`:383-402`（评估者）、`:442-462`（写作者）；文档 `docs/retrieval-pipeline.md:13`、`AgentLoopTypes.ts:63-66`

证据：`git grep givenAbstracts` 全仓库只有 Coordinator.ts:78 一处赋值。`a2607813` 对 Orchestrator 的唯一改动是 `runCoordinator` 里加这一行。`5b5f7a94` 拆分后保持不变。

```ts
// Tools.ts
const given = ctx.givenAbstracts;
const abstracts = given != null ? { byPaper: ..., given } : undefined;   // 未设置则 abstracts 为 undefined
```

分析：文档与 11-15 用户决定写的是"DR 各角色的 `search_library` 结果同样每篇第一段附摘要，每个 agent 每篇只给一次"。类型注释也写"Present for DR roles only"。实际只有协调者拿到，真正大量调用 `search_library` 的研究员、评估者、写作者拿不到。这是"同一类型的所有构造路径填满下游依赖字段"（#56）和前提漂移（原则 20）的典型。

后果：已写入文档的行为在主要角色上没有生效。`docs/reports/2026-11-15-judge-gated-decisions-review.md` 记录 U2 的验证用的是快搜与临床题，没有看到研究员路径的验证，此条结论需要用户确认当时的意图。

建议：先向用户确认意图：是只给协调者，还是全部 DR 角色。若是全部，在研究员、评估者、写作者的 ctx 构造处补上 `givenAbstracts: new Map()`，更稳妥的做法是由 `runAgentLoop` 在 DR 角色上统一创建。

置信度：高（赋值点唯一已用 grep 确认）；意图需用户确认。

### [DR1-06] P2 · A Bug · 压缩后校验"不得有连续 user 消息"，而循环自身常在尾部注入连续 user 消息，导致压缩被回滚并累计熔断

位置：`ContextCompression.ts:320-326`（规则 4 在 `:132-134`）；`AgentLoop.ts:431, 443, 447, 703, 720`

证据：循环每步可能连续追加多条 `role:"user"` 消息，且都发生在压缩之前（压缩在 `:453`）：
```ts
messages.push({ role: "user", content: `SYSTEM: You have spent 3+ steps on ...` });   // stuck
messages.push({ role: "user", content: `SYSTEM: ${guidance[budgetTier]}` });           // 预算提示
injectTodoReminder(messages, formatTodoStatus(snapshot));                              // todo 状态，push user
```
再加上上一步末尾的"连续错误"、"ABAB"user 消息。

分析：`parseTurns` 把每条 user 消息算一个 turn，最近 3 个 turn 往往包含 ≥2 条相邻 user。压缩重组后 `validateMessageStructure` 返回 `Consecutive user messages`，回滚并返回 false，同时白花了一次摘要模型调用。调用方 `compactionFailures++`，3 次后熔断，之后该代理永不压缩，只能靠 80% 的 token 预算强制收尾。

在 Anthropic 当前 API 下连续 user 并不被拒，规则 4 的前提可能已过时。校验器的规则与循环自身的写法互相矛盾。

建议：二选一。在校验里放宽规则 4（保留规则 1~3，这三条才会触发 400）；或者在注入处把同一步的多条 SYSTEM 提示合并成一条 user 消息。后者也有利于前缀稳定。

置信度：中（取决于压缩时尾部形态，静态读码确认了机制）。

### [DR1-07] P2 · A Bug（#74）· token 预算触顶且恰为最后一步时提前 return，跳过 prose 与交接两个步骤

位置：`AgentLoop.ts:358-385`（对比正常出口 `:782-799`）

证据：
```ts
if (tokenBudget != null && lastInputTokens > tokenBudget) {
  ...
  if (step >= maxSteps - 1) {
    ...
    return { messages, reason: "max_steps", stats, todoState: ctx.todoState };   // 无 lastResponse，无 proseError
  }
}
```

分析：#74 要求每条退出路径走完两步契约。循环外的 maxSteps 出口会先 `runOptionalPreSummaryStep`，再 `runFinalSummaryStep`。这条出口一步都不跑。节 writer 因此没有正文，`extractMatchedUnitFromMessages` 抛 `WriterCitationInvariantError`。研究员交接为空，只靠 `withRecordedTodoList` 兜底。

触发条件：最后一步的上一次输入 token 超过上下文窗口的 80%。`maxSteps` 很小的调用（如章首 writer 的 `maxSteps: 3`）更容易遇到。

建议：不要在此处 return，改为 `break` 跳出循环，走统一的循环外出口。

置信度：高（读码）；触发概率低。

### [DR1-08] P2 · A Bug · "独白检测"阈值不可达，一次纯文字回复就让有未完成待办的代理提前以 `no_tools` 退出

位置：`AgentLoop.ts:507-576`

证据：
```ts
if (resp.toolCalls.length === 0) {
  consecutiveTextSteps++;
  ... markup / requiredAnyTools 分支 continue ...
  if (consecutiveTextSteps >= 3 && ctx.todoState != null && !ctx.todoState.isComplete()) { ...nudge; continue; }
  ...return { reason: "no_tools", ... };
}
```

分析：`consecutiveTextSteps` 只在前两种 `continue` 分支（工具调用标记写进正文、未取到证据）里能累计到 3。普通的纯文字回复第一次就走到 `return`，nudge 永远触发不了。一个有未完成待办的研究员或协调者，第一次纯文字输出就退出循环。研究员没有 `preSummaryPrompt`，退出后不跑交接步骤，该文字直接当交接，而 `withRecordedTodoList` 只在 `max_steps` 或交接为空时附加。

后果：
- 待办未完成的代理提前结束，下游把一段中途文字当成交接。
- 注释声称的"3+ 次纯文字后 nudge"是死代码，违反 #51（命名与语义如实对应）。
- `docs/research/2026-03-25-dr-agent-behavior-optimization.md` 记录过研究员以 `no_tools` 退出、丢失结构化总结的事件，说明这条路径真实出现过。

建议：有 `todoState` 且未完成时，纯文字回复先 nudge 一次（追加 user 提示并 `continue`），超过上限后再退出。退出时若待办未完成，应像 max_steps 那样附上"Recorded by code"。需用户确认是否要改变这个提前退出的行为。

置信度：中（逻辑确认；是否有意保留退出行为需用户确认）。

### [DR1-09] P2 · A Bug / C 规范 · `redecompose` 的 `catch` 吞掉 AbortError 与 ServiceDownError，且 `(err as Error)` 可能二次抛错

位置：`Redecompose.ts:102-104`

证据：
```ts
} catch (err) {
  log.warn({ module: "DR" }, `Redecompose failed: ${(err as Error).message.slice(0, 100)}`);
}
// 之后直接走 gap-based fallback
```

分析：
- 用户取消时 `chatWithTools` 抛 `AbortError`，被吞掉并返回回退任务。Orchestrator 在下一轮循环顶部才检查 abort，所以只是延迟取消。
- LLM 服务不可用（`ServiceDownError`，非重试型 AuthError）同样被吞，降级成用评估缺口直接造任务，而不是按 Orchestrator 的既定语义终止并保留库。
- 抛出非 Error 对象，或 `message` 为 `undefined` 时，`.slice` 会在 catch 内抛 `TypeError`。`errorText` 已存在（`Lib/Errors/ErrorContext`），应复用。
- `(err as Error)` 属于绕过窄化的转型。

建议：catch 里先 `if (signal?.aborted === true || err instanceof ServiceDownError) throw err;`，其余用 `errorText(err)` 记录。

置信度：高。

### [DR1-10] P2 · A Bug / 取消 · 15 分钟工具超时只是赛跑：不取消工具，且 abort 后清掉了计时器

位置：`AgentLoop.ts:601-629`

证据：
```ts
const stepTimeout = new Promise<"timeout">((resolve) => {
  stepTimer = setTimeout(...15min);
  ctx.signal?.addEventListener("abort", clearStepTimer, { once: true });   // abort 时清掉计时器，promise 永不结算
});
const outcome = await Promise.race([executeTool(call, ctx), stepTimeout]);
```

分析：
- 超时后 `executeTool` 仍在后台继续运行，没有独立的 `AbortController`。它可能继续入库、写 `evidenceRegistry`、改 `ingestedPaperIds`，而代理已收到 ERROR 并可能重试同一调用，造成重复入库。
- 用户 abort 时计时器被清掉。如果某个工具没有接入 `signal`，`Promise.race` 就只能等工具自己结束，取消被拖住。放着计时器不清，至少还有 15 分钟兜底。

建议：给每次工具调用建一个子 `AbortController`，信号取 `AbortSignal.any([ctx.signal, timeoutSignal])`，传给 `executeTool`。把 abort 和超时都纳入同一个竞态，避免清计时器。

置信度：中（"工具不取信号"取决于 Tools.ts 内各分支，未逐个核对）。

### [DR1-11] P2 · A Bug · `UserInteractionRegistry` 在 abort 时 reject 的是普通 Error，`askUserCheckpoint` 的"AbortError 必须传播"分支形同虚设

位置：`UserInteraction.ts:40-47`；`UserCheckpoint.ts:62-65`

证据：
```ts
reject(new Error("Agent aborted while waiting for user response"));   // name === "Error"
// UserCheckpoint
if (err instanceof Error && err.name === "AbortError") throw err;     // 永远不成立
return opts.defaultResponse;
```

分析：用户在检查点等待期间取消，`askUserCheckpoint` 返回 `defaultResponse`（"继续"）而不是抛出。当前靠 Orchestrator 轮次循环顶部的 abort 检查兜底（`Orchestrator.ts:248`），所以没有造成实际错误，但检查点之后到该检查之间的代码都在"取消"状态下执行。此外：
- 没有对 `signal.aborted` 已为真的情况做预检（对比 `Semaphore.acquire`），已 abort 的信号上添加监听器永远不触发，要等到超时（检查点 60 s、`ask_user` 5 分钟）。
- 监听器在正常返回或超时后没有移除，`signal` 是整个 run 共享的，每次 `ask_user` 累积一个。

建议：abort 时 reject 一个 `name = "AbortError"` 的错误，入口先检查 `signal?.aborted`，结算时 `removeEventListener`。

置信度：高（读码）；实际影响小。

### [DR1-12] P2 · D 原则 12 · 研究任务数量只靠提示词限制"3-8"，代码不设上限

位置：`Coordinator.ts:111, 189-195`；`Redecompose.ts:75-88`；`Orchestrator.ts:490`；提示词 `Prompts.ts:41, 54, 59`

分析：协调者待办输出的条数、`redecompose` 返回的子问题数、`mergeNextRoundTasks` 追加的强制阻断任务数都没有上限。每个任务启动一个最多 `maxStepsPerAgent` 步的完整研究员，成本随任务数线性放大。用户检查点 60 s 后默认继续，而计划展示在页面上，用户不一定看到。资源上限属于二值不变量，应由代码强制。

建议：在 `runCoordinator` 提取任务后与第 2 轮合并任务后，对数量设代码上限（取值需用户确认，提示词已说 8）。超过部分记 warn 后丢弃，或合并。

置信度：中（是否已有别处的限制未发现，grep 无 `maxTasks` 类配置）。

### [DR1-13] P2 · C 规范 / D 原则 3 · `terminalTools` 整套机制在所有调用点都是死代码

位置：`AgentLoop.ts:64, 363-367, 389-393, 587-599, 672-691`；`ToolCallSchedule.ts:41-54`；`AgentLoopTypes.ts:77, 100, 102`

证据：14 个 `runAgentLoop` 调用点全部传 `terminalTools: []`；全仓库没有 `isTerminal: true`（Tools.ts 所有分支都是 `false`）。因此 `terminalCall`、`reason: "terminal"`、终止工具提示、重复调用豁免、`scheduleToolCalls` 的 `terminalTools` 参数都不会执行。

后果：增加了 `AgentLoop.ts`（800 行，已在 `completed-archive.md` 登记为不拆）的体积和认知负担，也会让读者误以为存在终止工具。CLAUDE.md 规定编辑后清理死代码、不预留扩展点。

建议：整体删除，并同步类型。这是纯删除，风险低。

置信度：高。

### [DR1-14] P2 · D #73 · 主循环与交接步骤不检查 `stopReason === "length"`；被截断的工具调用参数经 jsonrepair 修补后照常执行

位置：`AgentLoop.ts:463-576`（只有 prose 步骤在 `:283` 与 `AgentLoopSupport.ts:217` 看 `stopReason`）；执行侧 `Tools.ts:~108-114`（`JSON.parse(jsonrepair(call.arguments))`）

分析：回复在输出上限被截断时，工具调用的 `arguments` 是不完整 JSON。`jsonrepair` 会补全，缺失的字段被当作未提供，调用继续执行，例如查询字符串被切短的 `search_online`，或 `output` 被切掉后半的 `manage_todo(check)`（随后该待办项变为 done，不能再改）。文字回复同理：研究员、评估者、协调者的交接步骤（`runFinalSummaryStep → runTextStep`）被截断后直接当交接。文档记录端点单轮上限曾停在 8,192。#73 的规则是"任何流结束即成功的消费端都要检查终止原因"。

建议：主循环里 `resp.stopReason === "length"` 且含工具调用时，不执行这些调用，以"回复被截断，请缩短后重发"作答（保持历史有效）。交接步骤对 `length` 复用 `finishTruncatedProse`（需先解决 DR1-04 的消费问题）。

置信度：中（未用真实截断样本验证，推理自 `finish_reason` 在适配器里已回传）。

### [DR1-15] P3 · C 规范 / D 原则 5 · `callWithGateRetry` 手写可中断等待，与 `Lib/Concurrency/Retry.ts:92` 的 `abortableSleep` 重复

位置：`AgentLoopSupport.ts:73-83`

证据：
```ts
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, delayMs);
  signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")); }, { once: true });
});
```

分析：与现成的 `abortableSleep(ms, signal)` 功能重复。副本抛的是 `name === "Error"` 的错误，不是 `AbortError`，且等待正常结束时不移除监听器。现有调用方在上层都先检查 `isAborted()`，所以暂无实际错误。

建议：改用 `abortableSleep`。

置信度：高。

### [DR1-16] P3 · D #75 · 压缩与重新分解两处模型调用没有带缓存令牌的追踪，成本也不计入 DR 总成本

位置：`ContextCompression.ts:271-286`；`Redecompose.ts:64-72`；`Orchestrator.ts:472`；`DrEventRepository.ts:157-164`

分析：压缩的 span 只记 `input_tokens`/`output_tokens`，没有 `cachedInputTokens`（`onUsage` 回调里本来就有）。`redecompose` 的 `chatWithTools` 既不传 tracer 也不记任何用量日志。`completeDrQuery(queryId, sumAgentCost(queryId))` 只汇总 `dr_agent_done` 事件里的 `estimatedCost`，所以压缩和重新分解的费用没有进入查询总成本。#75 规则 2 要求每次模型调用都有带缓存数的追踪与日志。

建议：压缩 span 补 `cache_read_tokens`；`redecompose` 接收 tracer 并写 `dr_llm_call` span；成本汇总补上这两类调用。

置信度：高。

### [DR1-17] P3 · A Bug · `finalizeStats` 把缓存命中的输入 token 也按全价计费

位置：`AgentLoopSupport.ts:140-148`

证据：`estimatedCost = (totalInputTokens * inputCostPer1k + totalOutputTokens * outputCostPer1k) / 1000`，而 `stats.cachedInputTokens` 已有。DR 的命中率通常 80% 以上（#50 提到成本 ¥7 → ¥1.2），此估算会明显偏高。`ModelCapabilities` 目前没有缓存单价字段，所以这是数据模型的限制，修起来要先补能力表。

建议：在能力表中增加缓存读取单价，并分别计费；或在界面上标明"未计缓存折扣"。

置信度：中。

### [DR1-18] P3 · A Bug · `TodoState.plan` 不校验 id 唯一，重复 id 会让待办永远无法完成

位置：`TodoState.ts:45-72, 182-187`

分析：`replacePlan` 直接 `map`，不查重复 id；schema 描述写着 "Unique item ID" 但没有代码强制（#59 要求函数自己验证前提）。`findItem` 总返回第一个同 id 项：第一个被 check 后，第二个同 id 项再也无法 check 或 skip（会报"already done"），`isComplete()` 永不为真，代理只能耗尽步数。

建议：`replacePlan` 里发现重复 id 时抛 `BadRequestError`，工具层会把错误返回给模型。

置信度：高（读码）；触发概率低。

### [DR1-19] P3 · B 性能 · 超过 `maxParallelAgents` 的排队任务也要再等 5.4 s 错峰

位置：`Orchestrator.ts:305-308`

证据：`slot = Math.min(position, maxParallelAgents - 1)`，所以 `position >= 8` 的任务 `slot` 取 7，`staggerMs = 3000 + 6*400 = 5400`。这些任务要等并发槽释放才开始，那时缓存早已写好，错峰没有意义，还占着 `pMap` 并发槽空等。第 2 轮的缺口任务加强制阻断任务可能超过 8。

建议：`position >= maxParallelAgents` 时 `staggerMs = 0`。

置信度：高；影响小。

### [DR1-20] P3 · C 规范 · 压缩里不必要的类型转换

位置：`ContextCompression.ts:252`

证据：`(opts.summarizer as { baseModel?: string }).baseModel`。`AgentLoop.ts:87` 对同类型的 `LlmProvider` 直接读 `config.baseModel`，可见类型上本来就有该字段，转换无必要。

建议：直接写 `opts.summarizer.baseModel`。

置信度：高。

### [DR1-21] P3 · C 规范 · 协调者回退路径的 `catch` 无原因日志

位置：`Coordinator.ts:156-158`

证据：`catch { /* JSON parse failure, fall through */ }`，之后的 warn 是通用的"Decomposition parse failed"，不含解析错误或 zod 失败原因。该路径会退化成单个子问题（等于放弃分解），值得带原因记录。CLAUDE.md 禁止空 catch。

建议：记录 `errorText(err)`，并在 `safeParse` 失败时记录 `parsed.error`。

置信度：高；影响小。

### [DR1-22] P3 · A Bug · 启动准备放在 `try` 之外，抛错会泄漏注册表并漏掉收尾

位置：`Orchestrator.ts:109-120`

分析：`registerUserInteraction`（`:109`）、`createDrEventEmitter`、`createTracer` 在 `try` 之前，`prepareResearchLibrary`（`:114`，含建库、重命名的 DB 操作）也在 `try` 之前。它抛错时，`activeRegistries` 里该 `queryId` 的条目不会被清理，`finishTrace`、`addQueryDuration`、`setQueryError` 都不会执行。发生概率低（需要 DB 层异常）。

建议：把这几行移入 `try`，或把 `registerUserInteraction` 挪到 `try` 内第一行。

置信度：中。

## 已检查未发现问题的方面

- **#35 工具隔离**：`runTool`（`Tools.ts:93`）与 `batch_execute`（`:466`）都按 `allowedTools` 在运行时校验；`runTextCall` 里模型误发的调用统一回复"未执行"，历史保持有效。
- **#50 历史不可变**：todo 提醒、预算提示、SYSTEM 提示全部追加到尾部（`injectTodoReminder`）；压缩是整体替换，符合 #18 的"要么不动要么全换"（但触发条件有 DR1-03 的问题）。
- **#75 工具列表一致**：文字步骤（prose、summary）照发 `tools`，并写带缓存令牌的 trace 和日志。
- **#72 并行代理**：研究员错峰启动；共享块（协调者上下文、被引论文）在前，私有任务在后（`ResearchAgent.ts:34-46`）；多轮上下文只追加。
- **取消穿透**：`runToolCallGroup` 用 `Promise.allSettled` 后按调用顺序重抛第一个拒绝；`batch_execute` 在 allSettled 后遍历重抛 AbortError/ServiceDownError；Orchestrator 的 `delay` 也带 `roundSignal`；`callWithGateRetry` 先判断 `signal.aborted` 再区分门限超时。
- **#74 其余出口**：todo 完成、maxSteps、纯文字三条出口都走完 prose 加交接两步（预算提前 return 除外，见 DR1-07）；`TOOL_CALL_NOT_RUN_PROMPT` 的二次机会逻辑正确。
- **并发共享状态**：研究员各自拥有 `ToolContext` 字面量；写作者子上下文用展开复制；`allowedTools`、`shownEvidence`、`todoState` 不跨并发代理共享。`searchLibraryCache`、`evidenceRegistry`、`candidateCache` 是有意共享，且在单线程下无竞态。
- **检查点主路径**：各阶段（research_in_progress、research_done、evaluation_done、writing）续跑时对 `allStatuses`、`unresolvedClaimLedger`、`roundContext` 的恢复一致；评估只在 `resumedEvaluation == null` 时更新台账。
- **文件长度**：`AgentLoop.ts` 800 行超过 600，但 `docs/plans/completed-archive.md:158` 已登记 `runAgentLoop` 作为单一流程不拆，故不报告。其余文件均在 600 行内。
- **类型规范**：范围内无 `any`、`as unknown as`、`JSON.parse(...) as T`；外部数据经 `safeParse` 或 `parse`。
