# 第 4 批交付记录：追问证据编号与判读（b4-followup）

分支：`fix/b4-followup-evidence`（基于 `129ecd7d`）
工作区：`.worktrees/b4-followup`

## 1. 处理的条目

### QS2-01（复核 P2 高）：追问预留编号剥离 `ctx-` 前缀导致页面段落重复编号

- **根因**：`ThreadNumbering.reservePassage` 沿用旧假设，在预留编号前剥离了 `ctx-` 前缀；而自 `9f9fdd17`（2026-04-30）起 `generateId()` 生成的 `objectId` 本身即带 `ctx-` 前缀，`ctxId()` 幂等，`contexts.id === objectId`。工具侧（`read_paper`、`search_library`、`PaperEvidenceLedger`）均按 `objectId` 查表，导致预留键永远无法命中，页面已有段落被工具再次读到时被分配新编号并重复入库、重复展示。
- **做法**：将 `reservePassage` 与 `reserveRecord` 合并为 `reserveOnPage(contextId, rank)`，直接以回答引用的规范标识（与工具键一致）预留编号，不再剥离 `ctx-` 前缀。
- **改动文件**：
  - `src/Services/Query/FollowUp/FollowUpNumbering.ts`
  - `src/Services/Query/FollowUp/FollowUpExecutor.ts`

### QS2-02（复核 P2）：宽限期截断的已读段落无法按需补齐，提示条计数与文案不符

- **根因**：回答结束后 10 秒宽限期中止的是第一阶段 `readByAnswer = true` 的段落，但 `RunRationale.ts` 超时分支复用了 `evidence_rationale_failed`（`error: null`）并传入整批 `explainCount`，前端据此误显示为「模型未对全部已读证据返回相关性说明」；同时前端仅在展开未读折叠区时调用 `scope: "unread"`（仅查 `readByAnswer = false`），截断的已读段落永远无法补齐；而后端 `scope: "missing"` 未排除未读折叠区，直接调用会顺带判读全部折叠未读段落。
- **做法**：
  - 新增 `evidence_rationale_timed_out` 通知与进度码，补齐 CLI 与中英文文案。
  - 宽限期超时后，通过既有的 `listPassagesToExplain(..., { onlyReadByAnswer, onlyUnexplained: true })` 统计第一阶段实际剩余缺说明条数；若为 0 则不发通知，否则发送 `evidence_rationale_timed_out` 与准确条数。
  - 在 `explainSavedPassages` 中将 `scope: "missing"` 限定为第一阶段范围（回答模式仅查 `readByAnswer = true`，只列证据模式查全部未解释段落），与 `scope: "unread"` 严格互斥；若调用 `"missing"` 时判读角色已停用或未配置，则下发 `evidence_rationale_unavailable` 提示。
  - 前端将 `streamExplainUnread` / `useExplainUnread` 泛化为 `streamExplainPassages` / `useExplainPassages`，独立管理 `"unread"` 与 `"missing"` 两个流；`EvidencePanel` 的 `RationaleNotice` 对 `evidence_rationale_timed_out` 按当前页面未解释的第一阶段段落实时计数、提供「补齐判读」按钮触发 `scope: "missing"`，并在全部补齐后（实时流式到达或重开回放）自动隐藏。
- **改动文件**：
  - `src/Types/EvidenceRationale.ts`
  - `src/Types/Progress.ts`
  - `src/Services/Query/RunRationale.ts`
  - `src/CLI/Search.ts`
  - `docs/api-endpoints.md`
  - `frontend/src/Lib/Progress.ts`
  - `frontend/src/Lib/I18n/Progress.ts`
  - `frontend/src/Lib/I18n/Search.ts`
  - `frontend/src/Lib/Sse/Stream.ts`
  - `frontend/src/Pages/Search/useExplainPassages.ts`（自 `useExplainUnread.ts` 重命名）
  - `frontend/src/Pages/Search/useExplainPassages.test.ts`
  - `frontend/src/Pages/Search/EvidencePanel.tsx`
  - `frontend/src/Pages/Search/EvidencePanel.test.tsx`
  - `frontend/src/Pages/SearchPage.tsx`
  - `frontend/src/Stores/QueryStore.test.ts`

## 2. 回溯结果

- **QS2-01**：
  - `git log -S"reservePassage"` 与 `docs/plans/2026-10-25-follow-up-questions.md`、`docs/plans/2026-11-08-list-only-follow-ups-and-paper-mentions.md` 显示，追问编号最初在 10-25 按 `ctx-<objectId>` 的旧格式编写；但 `9f9fdd17`（2026-04-30）早已将 `generateId()` 改为直接产出 `ctx-xxxxxxxxxxxx`，`ctxId()` 亦为幂等函数。
  - 只读核查正式库副本证实，`contexts` 与 `evidence_objects` 中所有段落主键均以 `ctx-` 开头，无遗留 UUID 形态，因此无需保留双键兼容分支（符合 `docs/plans/2026-10-31-schema-single-source.md` §1 与第一原则 20）。
- **QS2-02**：
  - `docs/plans/2026-11-07-second-stage-evidence-selection.md` 与 `docs/plans/2026-10-31-list-only-quick-search.md` 确定了回答模式两阶段判读设计：第一阶段仅判读回答已读段落（带 10 秒宽限期），未读折叠区按需在用户展开时由第二阶段判读。因此 `scope: "missing"` 不得牵连未读折叠区，否则会破坏按需判读的成本边界。
  - 协作边界要求不改动 `QueryRepository.ts`、`QueryExecutor.ts` 与 `Routes/Queries.ts`，本次完全通过复用既有的 `listPassagesToExplain` 与前端实时计数满足需求，未触碰上述文件。

## 3. 调研证据

- **仓库源码核实（高）**：
  - `src/Services/Query/DeepResearch/Tools.ts`、`src/Lib/Evidence/EvidenceBlocks.ts`、`src/Services/Query/DeepResearch/PaperEvidenceLedger.ts`：确认工具层统一以 `objectId` 作为短标签注册表主键。
  - `src/Services/Query/QueryRepository.ts`（只读）：确认 `listPassagesToExplain` 已支持 `onlyReadByAnswer`、`onlyUnread`、`onlyUnexplained` 三个过滤项且走 `(query_id, rank)` 复合索引。
  - `src/Routes/QueryExplain.ts` 与 `src/Types/Query.ts`：确认 `POST /api/queries/:id/explain` 与 `TaskRegistry` 已按 `(queryId, scope)` 独立去重，`scope` 枚举已包含 `"unread"` 与 `"missing"`，且全仓此前无任何调用方使用 `"missing"`（仅两处取消逻辑会清理其任务键）。
- **反向核查**：
  - 全局检索 `replace(/^ctx-`、`useExplainUnread`、`streamExplainUnread`，确认无其他同类前缀剥离假设，且旧名称在源码中已清理完毕（仅剩历史审查报告中的文本引用）。
  - 核查 `queries.rationale_notice` 既有存储形状：新增联合分支 `evidence_rationale_timed_out` 向后兼容所有已有记录（`evidence_rationale_unavailable`、`evidence_rationale_failed`），无需迁移数据库结构。

## 4. 实现决定

1. **QS2-01 合并 `reservePassage` / `reserveRecord` 为 `reserveOnPage`**：
   - 备选：保留 `reservePassage` 并同时注册带前缀与去前缀两个键。
   - 选择理由：实查正式库已无无前缀 UUID 段落标识；保留无意义的剥离逻辑会掩盖当前唯一规范键的前提，直接统一为 `reserveOnPage` 更简洁清晰。
2. **QS2-02 新增 `evidence_rationale_timed_out` 而非继续复用 `evidence_rationale_failed`**：
   - 备选：继续发送 `evidence_rationale_failed`（`error: null`）并修改前端文案。
   - 选择理由：`evidence_rationale_failed` + `error: null` 已被用于表示「调用成功但模型漏返回部分段落说明」，与「宽限期超时」是两种不同原因，且只有超时场景需要展示「补齐判读」入口；独立编码可同时让提示条、运行日志与 CLI 输出准确区分。
3. **QS2-02 采用显式「补齐判读」按钮而非重开页面自动触发**：
   - 备选：页面检测到超时通知后自动发起 `scope: "missing"` 请求。
   - 选择理由：自动触发会在判读服务异常或限流时于每次重开页面重复消耗模型调用，且与未读折叠区的用户显式按需触发心智不一致；显式按钮把调用成本交由用户控制，点击后流式填充并在计数归零时自动消失。
4. **QS2-02 前端基于当前运行证据实时计算剩余缺说明条数并在归零时隐藏通知**：
   - 备选：修改 `QueryRepository.ts` 的 `setQueryRationaleNotice` 以支持写 `null` 并在第二阶段结束时清空数据库字段。
   - 选择理由：`QueryRepository.ts` 属其他协作代理改动范围，不可触碰；前端实时按 `rank <= followUpFromRank && readByAnswer !== false && rationale == null` 计数，可在流式到达时逐批递减、归零即隐藏，且重开回放时因已补齐的段落 `rationale` 非空同样不会再显示过期超时条。

## 5. 验证

### QS2-01 验证
- **正式库副本重放与端到端实测**（临时目录 `b4-followup/replay.ts`、`b4-followup/e2e-followup.mts`，本地模拟 LLM）：
  - 修复前：正式库副本中存在 3 轮追问、共 4 条重复编号段落（`fu-1792938437689-2i7srt`、`fu-1794103455150-wo08id`、`fu-1794196042656-hitvcz`）。
  - 修复后：对案例重放编号逻辑及本地模拟 LLM 驱动 `executeFollowUp` 端到端运行，页面已有段落均复用原编号，零重复证据卡片。
- **存量数据一次性修补脚本**：`b4-followup/repair-duplicate-followup-evidence.mjs` 已在副本上空跑与执行验证，幂等且不改变行结构（仅移除重复数组项，正文 `[ctx-…]` 引用自动解析至页面原有卡片）。

### QS2-02 验证
- **后端实测**（临时目录 `b4-followup/repro-qs2-02.mts`，本地模拟 OpenAI 兼容服务 + 独立临时 `CITEMINE_DATA_DIR`，7 条 `readByAnswer=true` + 3 条 `readByAnswer=false`，第一批成功 3 条后由 `graceSignal` 中止）：
  - **修复前**：超时发出 `code: "evidence_rationale_failed"`、`count: 7`（错误计入已完成的 3 条）、`error: null`；调用 `scope: "missing"` 时将 3 条未读折叠区段落一并判读（`unreadExplained2: 3`）。
  - **修复后**：超时发出 `code: "evidence_rationale_timed_out"`、`count: 4`（精确剩余数）；调用 `scope: "missing"` 后 4 条截断已读段落全部补齐（`readMissing2: 0`），且 3 条未读折叠区段落保持未判读（`unreadExplained2: 0, unreadMissing2: 3`）；随后调用 `scope: "unread"` 补齐 3 条未读段落（`unreadExplained3: 3, unreadMissing3: 0`）。
- **静态检查与测试**：
  - `yarn typecheck`：通过（后端 `tsc --noEmit` + `db-sql.mjs --check` + 前端 `tsc -b`）。
  - `yarn lint`：通过（0 错误）。
  - `yarn test:frontend`：82/83 文件（359/360 用例）首次运行通过，唯 `src/Layout.recent.test.tsx` 在高并发下触发 5000ms 超时；随后单独重跑 `Layout.recent.test.tsx` 及全部改动/新增测试文件（`EvidencePanel.test.tsx`、`useExplainPassages.test.ts`、`QueryStore.test.ts`），4/4 文件（25/25 用例）全部通过。
  - `npx prettier --check <全部改动文件>`：全部通过；`yarn format:check` 仅余 main 基线既有的 `src/Providers/CLAUDE.md`。

## 6. 提交

- `8d527703` `fix(followup): reserve page passages under the objectId the tools tag them by`
- `d347d281` `fix(rationale): complete grace-truncated read passages on demand with accurate notice`

## 7. 未处理与风险

1. **正式库一次性修补（QS2-01，由主会话/用户决定执行）**：
   - 正式库中存在 3 轮历史追问共 4 条重复编号证据（`fu-1792938437689-2i7srt`：`ctx-0c824bb46e75@132`；`fu-1794103455150-wo08id`：`ctx-ec754aead540@19`、`ctx-c1873d04cd04@20`；`fu-1794196042656-hitvcz`：`ctx-e851f7dd4d22@37`）。
   - 修补脚本位于 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b4-followup/repair-duplicate-followup-evidence.mjs`（不带 `--apply` 仅预览，带 `--apply` 写入，执行前请先备份 `data/app.db` 并停服或确认无写冲突）。不修补也不影响程序运行与引用解析，仅保留历史页上的重复卡片。
2. **数据库清理旧 `rationale_notice`（QS2-06，范围外）**：
   - 本次未修改 `QueryRepository.ts`，因此第二阶段 `"missing"` 全部补齐后，数据库 `queries.rationale_notice` 仍保留原 `evidence_rationale_timed_out` 记录；前端因实时计数归零已自动隐藏，不影响界面显示与重开回放。若后续合并完 `QueryRepository.ts` 改动后处理 QS2-06，可在 `setQueryRationaleNotice` 支持 `null` 并于 `explainSavedPassages` 结束后清空或重写该字段。
3. **`Routes/Queries.ts` 接口说明注释（范围外）**：
   - `src/Routes/Queries.ts:69` 对 `evidence_rationale_notice` 的 OpenAPI 摘要未列举超时情形；因该文件由其他代理编辑，未顺手改动。
4. **数据库结构同步**：本次未改动 `src/DB/Schema.ts`，正式库无需结构迁移。
