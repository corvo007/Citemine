# b2-dr-orchestrator 交付记录

## 1. 处理的条目

| 编号 | 根因 | 做法 | 改动文件 |
|---|---|---|---|
| **DR1-01**（P1） | 某研究员抛出 `ServiceDownError` 后通过 `roundAbort` 中止同轮兄弟研究员；被连带中止的研究员进入 `catch` 后被调用 `recordRoundStatus` 写入检查点 `roundStatuses`，续跑时因任务编号已存在而被跳过。 | 当 `roundAbort.signal.aborted` 为真时，研究员成功返回与异常分支均不再调用 `recordRoundStatus`，也不发送 `dr_agent_failed`，使其在检查点中保持未完成状态以便续跑重做；并行循环结束后补充用户取消信号检查。 | `src/Services/Query/DeepResearch/Orchestrator.ts` |
| **DR1-02 / DR1-11**（P1 / P2） | `UserInteractionRegistry.waitForResponse` 超时以 21 字符的 `freeText: "No response (timeout)"` resolve，触发编排层 `freeText.length > 10` 判断并误入重新分解；简短中文修改（如「去掉动物实验」）因长度不足被忽略；取消时抛出普通 `Error`，被 `askUserCheckpoint` 吞掉并回退为默认继续，且未预检已取消信号、未移除事件监听器。 | 在 `UserInteractionRegistry` 新增 `waitForOutcome`（区分 `answered` 与 `timeout`，取消时抛出 `AbortError`，入口预检 `signal.aborted`，结算与 `clear()` 时清理监听器），保留 `waitForResponse` 兼容 `Tools.ts`；在 `src/Lib/Query/ResearchPlanDecision.ts` 实现纯函数 `classifyResearchPlanDecision`，明确区分主动继续、用户修改（任意非空 `freeText` 均生效，并将当前计划子问题一并传入 `redecompose`）、超时与取消四种状态；同步修复 `Redecompose.ts` 吞掉 `AbortError` 与 `ServiceDownError` 的问题。 | `src/Lib/Query/ResearchPlanDecision.ts`、`src/Services/Query/DeepResearch/UserInteraction.ts`、`src/Services/Query/DeepResearch/UserCheckpoint.ts`、`src/Services/Query/DeepResearch/Orchestrator.ts`、`src/Services/Query/DeepResearch/Redecompose.ts` |
| **N-01**（P1） | 续跑循环条件使用最新设置的 `drConfig.maxRounds`，当用户将最大研究轮数调低于检查点已达轮次时，循环执行零次并正常返回，数据库停留在 `searching` 且再次续跑被拒绝。 | 续跑时计算有效轮次上限 `effectiveMaxRounds = Math.max(drConfig.maxRounds, resumeFrom.round + 1)`（发生截断时记 warn），使被中断轮次作为最后一轮完成并进入写作；写作阶段续跑始终直达写作者而不因调高轮数回退重拆；循环外增加 `InternalError` 兜底断言，防止编排函数正常返回却未写入终态。 | `src/Services/Query/DeepResearch/Orchestrator.ts` |
| **N-02**（P1） | 路由层 `preflightRun` 传入 `ftsOnly: isReindexRequired()`，而 `Orchestrator.ts` 的 `preflightCheck` 未传该项，导致重索引期间且未配置 Embedding 地址时路由返回 202、后台任务在 `try` 块之外抛错退出，数据库停留在 `searching` 且 `errorMessage` 为空、事件数为 0。 | 在 `preflightCheck` 统一规定 `deep_research` 不享受 `ftsOnly` 豁免（DR 必须入库并生成向量，路由层与执行层保持单一规则）；将 `preflightCheck`、`prewarmOcr`、`resolvePaperMentions` 与 `prepareResearchLibrary` 全部移入 `try` 块内，确保任何启动异常均经 `catch` 写入 `error` 终态并保留可续跑信息。 | `src/Services/Preflight.ts`、`src/Services/Query/DeepResearch/Orchestrator.ts` |
| **FE1-02**（P2） | 前端 `DrStore` 仅维护单个 `pendingInteraction` 槽位，且任一 `seq` 更大的持久化事件都会清卡，导致并行研究员的兄弟事件立即清除 `ask_user` 卡片、后端阻塞至超时。 | 后端新增持久化 SSE 事件 `dr_ask_user_resolved`，由 `UserInteractionRegistry` 在回答、超时、取消时经回调统一发出；前端 `DrStore` 改为按 `interactionId` 维护 `pendingInteractions` 列表，移除按 `seq` 清除逻辑，改为由 `dr_ask_user_resolved`、`dr_progress(phase: "resumed")` 与运行结束事件清理，页面按 `interactionId` 独立渲染 `Checkpoint` 卡片（带 `key`）。 | `src/Types/Sse.ts`、`src/Services/Query/DeepResearch/UserInteraction.ts`、`src/Services/Query/DeepResearch/Orchestrator.ts`、`scripts/resume-dr.ts`、`frontend/src/Lib/Sse/EventRegistry.ts`、`frontend/src/Lib/Sse/EventRegistry.test.ts`、`frontend/src/Stores/DrStore.ts`、`frontend/src/Stores/DrStore.test.ts`、`frontend/src/Pages/DrPage.tsx`、`frontend/src/Pages/DrPage.test.tsx`、`frontend/src/Pages/Dr/Timeline.tsx` |
| **PR-03 / DR2-04**（P2） | `EVALUATOR_TOOLS` 与 `WRITER_TOOLS` 包含 `TOOL_ASK_USER`，评估员提示词仍附带 `TOOL_GUIDE_ASK_USER`，但编排层从未向评估员和写作者传入 `userInteraction`，模型调用时直接抛出 `InternalError`。 | 从 `EVALUATOR_TOOLS`、`WRITER_TOOLS`（`WRITER_SECTION_TOOLS` 自动同步）移除 `TOOL_ASK_USER`，从 `buildEvaluatorPrompt` 移除 `TOOL_GUIDE_ASK_USER`。 | `src/Services/Query/DeepResearch/ToolSpecs.ts`、`src/Services/Query/DeepResearch/Prompts.ts` |

## 2. 回溯结果

- `git log -S "completedByIndex"`（`b0afb81f`）：确认逐研究员落盘检查点的原意是续跑只重做未覆盖的工作，连带中止的研究员被写为已完成属于实现缺陷。
- `git log -S "No response (timeout)"`（`6163246c`）：该字符串最初为工具路径兜底引入，后续加入计划确认检查点时直接复用了 `waitForResponse` 与 `freeText.length > 10` 判断，导致超时被误判为用户修改。
- `git log -S "isReindexRequired" -- src/Services/Preflight.ts`（`157e6f33`）与 `docs/plans/2026-04-29-http-retry-middleware-redesign.md`：重索引期间允许快搜降级至 FTS-only，但 DR 设计明确禁止静默降级检索，且 DR 需持续入库并写入向量。
- `docs/plans/2026-03-24-ask-user-tool.md` 第 315 行及 `claude-history` 2026-04-28 讨论（会话 `b70c9a09-ca7d-4f3b-b064-9e58461bf161`）：用户明确决定仅在协调者产出初始研究计划后保留一次用户确认，后续研究、评估、写作阶段全部自主运行；评估员与写作者工具集本就不应包含 `ask_user`。
- `docs/plans/2026-10-31-schema-single-source.md` §1：读取代码不兼容旧检查点形状，因此本次避免修改检查点 JSON 结构，无需对正式库执行补形脚本。

## 3. 调研证据

- 仓库内部源码与类型检查（高）：核实 `src/Services/Query/DeepResearch/Tools.ts`（本批次不可修改）通过 `ctx.userInteraction.waitForResponse` 调用交互注册表；核实 `src/Lib/Pipeline/PipelineContext.ts` 已有无参 `AbortError` 类并被任务注册表识别；核实 `frontend/src/Lib/Sse/EventRegistry.ts` 通过 `Record<SseEventType, ...>` 与 `EventRegistry.test.ts` 强制覆盖全部后端 SSE 事件。
- 反向核查（高）：核查旧持久化运行（无 `dr_ask_user_resolved` 事件）在重放与续跑时的行为。若仅按 `dr_ask_user_resolved` 清卡，旧运行若在 `ask_user` 后异常中断并续跑，重放旧事件可能残留过期卡片；通过在 `dr_progress(phase: "resumed")` 与所有终态事件（`done` / `error` / `dr_critical_error` / `status: cancelled`）统一清空 `pendingInteractions`，彻底覆盖旧数据回放场景且无需数据库回填。

## 4. 实现决定

1. **N-01 轮次约束选择截断下界而非写入检查点**：备选方案为在检查点增加 `maxRounds` 字段（需修改检查点 schema 并为正式库写一次性补形脚本）。采用 `Math.max(drConfig.maxRounds, resumeFrom.round + 1)` 既保持检查点结构不变、尊重用户最新的轮数设置（调低时令当前轮作为最后一轮进入写作），又在写作阶段续跑时直接进入写作者避免丢弃已写章节。
2. **N-02 预检口径统一为 DR 始终要求 Embedding**：备选方案为让 DR 也跟随 `ftsOnly`。鉴于 DR 需要入库新论文并写入向量，且设计禁止 DR 静默降级，在 `preflightCheck` 内对 `deep_research` 忽略 `ftsOnly`，使路由层与执行层共享同一规则；同时将执行层预检和建库移入 `try`，兜住直接调用或设置竞态场景。
3. **DR1-02 保持 `waitForResponse` 签名并新增 `waitForOutcome`**：因 `Tools.ts` 由并行代理维护不可修改，通过分层复用（`waitForResponse` 包装 `waitForOutcome`）在不改动 `Tools.ts` 的前提下同时修复工具路径与检查点路径的 `AbortError` 传播、监听器泄漏和 `dr_ask_user_resolved` 事件发射。
4. **DR1-02 任意非空 `freeText` 触发计划修改**：只要用户输入非空修改意见（包含短中文如「去掉动物实验」），即进入带当前计划子问题上下文的重新分解；若点击修改按钮但未填文字，则记录 warn 并按原计划继续。
5. **DR1-01 仅跳过连带中止研究员的落盘**：普通单研究员非服务类失败（如单次模型错误）仍按原设计记录并交由评估员判断，避免改变既有语义；同时在未处理项中留待确认是否需要续跑重试。

## 5. 验证

### 基础检查
- `yarn typecheck`：通过（后端 `tsc --noEmit` + `db-sql.mjs --check` + 前端 `tsc -b` 均 0 错误）。
- `yarn lint`：通过（`eslint src/ frontend/src/` 0 错误）。
- `yarn format:check`：仅报主分支既有基线文件 `src/Providers/CLAUDE.md`，本次改动文件已全部经 `npx prettier --write` 格式化且无新增告警。
- `yarn --cwd frontend test --maxWorkers=2`：82 个测试文件、359 项测试全部通过（含 `DrStore.test.ts`、`EventRegistry.test.ts`、`DrPage.test.tsx` 新增与更新用例）。

### 针对性复现与修复后验证（脚本位于临时目录）
1. **DR1-01**（`repro-dr1-01-02.ts` / `verify-dr1-01-02-after.ts`，本地模拟 OpenAI 流式服务 + 隔离 SQLite）：
   - 修复前：Task B 返回 401 标记 LLM 不可用，Task C 触发 `ServiceDownError` 中止同轮，运行中的 Task A 被 `roundAbort` 切断后写入 `roundStatuses`（`Agent failed: mock-model: LLM call cancelled`），`taskASaved = true`。
   - 修复后：`roundStatuses` 仅保留实际报错的 Task B，`taskASaved = false`；恢复健康状态后续跑，Task A 与 Task C 均重新调度执行。
2. **DR1-02 / DR1-11**（同上脚本）：
   - 修复前：超时返回 `{ selectedOptions: [], freeText: "No response (timeout)" }`（长度 21 > 10，误触发重拆）；等待期间取消被吞掉返回默认继续；「去掉动物实验」长度 6 <= 10 被忽略。
   - 修复后：超时返回 `{ kind: "timeout" }`；主动继续返回 `{ kind: "proceed", emptyModify: false }`；「去掉动物实验」返回 `{ kind: "modify", feedback: "去掉动物实验" }`；等待中取消与预取消信号均抛出 `AbortError`；共发出 5 条对应的 `dr_ask_user_resolved` 事件。
3. **N-01 / N-02**（`repro-n01-n02-http.ts`，构建 `dist/citemine.js` 后在独立端口 3142 + 隔离数据目录上调用真实 `POST /api/queries/:id/resume`）：
   - **N-01 修复前**：`round = 1` 检查点在 `maxRounds = 1` 下恢复返回 202，数据库停在 `searching`（`errorMessage: null`），再次恢复返回 400 拒绝。
   - **N-01 修复后**：恢复返回 202，第 2 轮作为最后一轮进入写作并命中模拟 401，数据库正确落为 `status: "error"`、`errorMessage: "[LLM · Mock · mock-model] 401 mock-llm-401"`，再次恢复返回 202。
   - **N-02 修复前**：`reindex_required = 1` 且 `embedding.baseUrl = ""` 时恢复返回 202，后台在 `try` 外失败，数据库停在 `searching`、`errorMessage: null`、`eventCount: 0`。
   - **N-02 修复后**：HTTP 路由直接返回 400 并附带 `serviceUnconfigured: embedding` 详情，数据库保持原状态；直接调用 `resumeDeepResearch` 触发执行层预检失败时，`try/catch` 亦正确将数据库置为 `status: "error"` 并记录完整错误信息。
4. **PR-03 / DR2-04**：脚本确认 `EVALUATOR_TOOLS`、`WRITER_TOOLS`、`WRITER_SECTION_TOOLS` 均不含 `ask_user`，`buildEvaluatorPrompt` 不再包含 `ask_user` 指引。

## 6. 提交

- `3fcd213b` `fix(dr): remove unwired ask_user from evaluator and writer`
- `94cb7d1c` `fix(dr): fix orchestrator resume, preflight, round-abort checkpoint, and ask_user lifecycle`

## 7. 未处理与风险

1. **CLI 自动回复参数形状不匹配（范围外）**：`src/CLI/DeepResearch.ts:233` 的 `dr_ask_user` 处理器将 `d.options` 视为 `string[]` 并直接提交，但后端发送的是 `{ label: string }[]`，导致 CLI 自动回复 `/respond` 返回 400 且错误被 `.catch(() => {})` 吞掉，等待 60 秒超时后才继续。因不在本次修改范围内，未顺手改动，建议后续一并修正。
2. **DR 在重索引期间启动的策略确认**：本次修复了 `embedding.baseUrl` 为空或服务不可用时 DR 未被拒绝的问题；若 Embedding 已配置且健康、但表处于 `reindexRequired` 状态，DR 入库写向量仍会遇到表不兼容冲突。是否在预检阶段直接新增一种问题类型拒绝重索引期间的 DR，属于产品策略决定，留待主会话与用户确认。
3. **DR1-01 非服务类单研究员失败与首个 `AuthError`**：当前仅跳过被 `roundAbort` 连带中止的研究员落盘；单研究员自身的非服务类失败（及首个触发 401 尚未变为 `ServiceDownError` 的研究员）仍记入 `roundStatuses`。是否需要在续跑时重试这类失败研究员，留待确认。
4. **前端「修改计划」空文本禁用**：目前点击「修改计划」但未输入内容时由后端记录 warn 并按原计划继续；如需更好交互，可在 `Timeline.tsx` 的 `Checkpoint` 组件对空输入禁用修改按钮。
5. **正式库同步**：本次未修改数据库表结构（`src/DB/Schema.ts`）或检查点 JSON 形状，正式库无需迁移或补形脚本。
