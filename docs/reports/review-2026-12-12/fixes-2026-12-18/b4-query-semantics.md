# 交付记录：b4-query-semantics（第 4 批快搜检索语义修复）

分支：`fix/b4-query-semantics`（基于 `129ecd7d`）
工作区：`.worktrees/b4-query-semantics`

---

## 1. 处理的条目

### QS1-05（P2 高）：在线步骤未获得新论文时二次召回退化为目标库全库检索
- **根因**：`QueryExecutor.ts` 在在线获取结束后以 `paperIds: onlineResult.ingested.length > 0 ? onlineResult.ingested : undefined` 调用 `localRetrieval`。当在线步骤没有成功入库或复用任何论文时，`paperIds` 退化为 `undefined`，导致 `localRetrieval` 搜索整个目标库：纯在线模式会返回目标库中原先已有的无关论文段落，混合模式则会重复一次本地检索。
- **做法**：仅在 `onlineResult.ingested.length > 0` 时执行针对新论文的二次召回并发送 `new_papers_search` 进度事件；在线步骤没有带入新论文时跳过二次召回，纯在线模式仅保留在线候选摘要（若两者皆无则由既有 `finishWithoutEvidence` 收尾），混合模式保留本地召回结果；同步更新 `docs/retrieval-pipeline.md`。
- **改动文件**：`src/Services/Query/QueryExecutor.ts`、`docs/retrieval-pipeline.md`。

### N-06（P2）：`minSourceQuality` 缺少整数与 1 至 4 范围约束
- **根因**：`Types/Query.ts` 中的 `minSourceQuality` 仅校验为 `z.number()`，接受 `-1`、`0`、`1.5`、`5` 以及极大负数。`RetrievalFilters.ts` 的逐级放宽循环按整数档位递增，小数会跳过所有合法档位直接丢弃过滤，大于 4 会静默放行全部结果，极大负数则触发数百万次同步循环。
- **做法**：在 `src/Types/Query.ts` 定义唯一的 `sourceQualityTierSchema`（`z.number().int().min(1).max(4)`），由 `queryFiltersSchema` 复用，并在 `src/MCP.ts` 的工具参数定义及 `src/Types/DeepResearch.ts` 的任务字段 `minQualityTier`（加 `.catch(undefined)` 避免单字段越界打断整份任务拆解）统一接入。
- **改动文件**：`src/Types/Query.ts`、`src/MCP.ts`、`src/Types/DeepResearch.ts`。

### N-03（P2 高）：快搜重新生成时丢失原始筛选条件与回答指示
- **根因**：`POST /api/queries/:id/regenerate` 调用 `executeQuery` 时将 `filters` 与 `customPrompt` 固定传为 `undefined`；`clearQueryResults` 在重跑前删除了 `query_filters` 记录；且 `query_filters` 表本身缺少 `includePaperTypes`、`excludePaperTypes`、`languages` 三项字段，且全仓无任何读取方。
- **做法**：在 `queries` 表新增可空列 `filters`（存储完整 `QueryFilters` JSON）与 `custom_prompt`（存储快搜的 `customPrompt`），与既有的 `mentions`、`preference` 保持一致的请求入参持久化模式，同时移除只写不读的 `query_filters` 表与 `insertQueryFilters`。`POST /api/queries` 在插入运行记录时持久化用户原始筛选条件（快搜同时持久化 `customPrompt`，深度研究不存 `customPrompt`）；`clearQueryResults` 不清除请求入参；`getQueryStatus` 与 `getQueryWithContexts` 通过 `queryFiltersSchema.parse` 反序列化 `filters`；`POST /api/queries/:id/regenerate` 将存储的 `filters` 与 `customPrompt` 传回 `executeQuery`。同步运行 `yarn db:sql` 更新 `SchemaSql.ts` 并更新 `docs/api-endpoints.md`。
- **改动文件**：`src/DB/Schema.ts`、`src/DB/SchemaSql.ts`、`src/Routes/Queries.ts`、`src/Services/Query/QueryExecutor.ts`、`src/Services/Query/QueryRepository.ts`、`docs/api-endpoints.md`。

### MCP-12（P2 高）：删除文献库未检查正在运行的追问
- **根因**：`Libraries.ts` 中的 `getLibraryDeletionImpact` 与 `deleteLibrary` 仅按 `queries.status IN ('queued', 'searching', 'answering')` 判断活动运行。当一条已完成的单库搜索存在正在后台执行的追问时，影响预览报告 `running = 0`，`deleteLibrary` 会放行删除并级联删除 `followups` 记录，而追问后台任务仍在 `TaskRegistry` 中运行。
- **做法**：从 `src/Services/Query/HistoryRepository.ts` 的 `deleteQuery` 抽出公共函数 `findActiveQueryTaskIds(queryIds)`（按 900 条分批查询 `followups` 并结合 `isTaskRunning` 检查查询自身与所有追问轮次），由 `deleteQuery` 复用；`src/Services/Library/Libraries.ts` 新增 `countRunningQueriesForLibrary(id)`，合并 `ACTIVE_RUN_STATUSES` 与 `findActiveQueryTaskIds` 的结果，同时用于 `getLibraryDeletionImpact` 与 `deleteLibrary`，并在存在活动查询或追问时抛出 `ConflictError`（409）。
- **改动文件**：`src/Services/Query/HistoryRepository.ts`、`src/Services/Library/Libraries.ts`。

---

## 2. 回溯结果

1. **在线步骤二次召回语义（QS1-05）**：`docs/retrieval-pipeline.md` 与 `QueryExecutor.ts` 原有注释均明确二次召回仅面向在线步骤新入库的论文；`docs/plans/2026-04-08-online-search-issues.md` 与 `2026-04-09-online-search-pipeline-fixes.md` 确立了在线、本地与混合三种模式的边界，混合模式负责合并本地与新获取论文，纯在线模式不应静默回退到目标库已有全文。
2. **筛选条件演进与 `query_filters` 漂移（N-03）**：`docs/plans/2026-04-28-search-filter-gap-analysis.md` 与 `docs/research/2026-05-29-comprehensive-code-audit.md` 记录了后来新增 `includePaperTypes`、`excludePaperTypes`、`languages` 时未同步更新 `query_filters` 表列；`docs/plans/2026-10-31-schema-single-source.md`（第 1、6 节）明确发布前不编写增量迁移脚本，由 `Schema.ts` 作为唯一定义配合 `yarn db:sql` 与 `db:push` 同步。
3. **快搜重新生成与单库删除保护（N-03、MCP-12）**：`queries` 表已采用列内 JSON 持久化 `mentions` 与 `preference` 供重新生成复用；`HistoryRepository.ts` 中的 `deleteQuery`（由 `cc9c62b9` 引入）已确立同步检查 `isTaskRunning(queryId)` 与 `followUps` 轮次并在冲突时抛出 `ConflictError` 的既有保护约定；`docs/plans/2026-10-27-remove-global-active-library.md` 明确了删除文献库时仅级联删除限定该库的快搜，全库运行通过 `ON DELETE SET NULL` 保留。

---

## 3. 调研证据

| 结论 | 来源 | 来源质量 | 反向检索 / 核查结果 |
|---|---|---|---|
| `query_filters` 在 `src/`、`frontend/`、`scripts/` 中无任何读取方，仅在 `QueryExecutor.ts` 写入、`clearQueryResults` 删除 | `git grep -E "query_filters\|queryFilters\|insertQueryFilters"` | 高（仓库源码） | 确认 `docs/` 仅剩历史设计记录与已搁置的多设备同步草稿提及，无运行时依赖 |
| 生产库副本中所有已存深度研究检查点的 `minQualityTier` 均为 1 至 4 的整数 | 对临时只读副本 `app.db` 查询检查点数据 | 高（实库副本） | 收紧 `sourceQualityTierSchema` 不会导致既有检查点解析失败；对模型输出额外加 `.catch(undefined)` 防止越界值打断整份拆解 |
| `followups` 启动时以 `turn.id` 注册到 `TaskRegistry`（`startBackgroundTask(turn.id, ...)`），且守护进程启动时 `FollowUpRepository.ts` 会清理残留 `status = 'running'` 行 | `src/Routes/FollowUps.ts:59`、`src/Services/Query/FollowUp/FollowUpRepository.ts:126` | 高（仓库源码） | 确认与 `deleteQuery` 一致地检查 `isTaskRunning(turn.id)` 不会因历史残留行误拦截删除，同时能即时拦截内存中运行的追问 |
| `RetrievalFilters.ts` 的质量档位放宽循环在非法输入下存在跳过档位与长耗时循环 | `src/Services/Query/RetrievalFilters.ts` 源码及 `n06.before.txt` 实测 | 高（源码与实测） | `-1e7` 触发千万次循环耗时 151 ms，`1.5` 跳过所有档位并移除过滤，`5` 无提示放行全部结果 |

---

## 4. 实现决定

1. **N-03 存储形态：在 `queries` 表存完整 JSON 列并移除 `query_filters` 表**
   - 备选方案：在 `query_filters` 表逐列补齐 `includePaperTypes`、`excludePaperTypes`、`languages` 并在 `clearQueryResults` 中跳过删除。
   - 选择理由：逐列映射在 `QueryFilters` 扩展时仍会再次漂移，且仍无法承载 `customPrompt`。将完整 `QueryFilters` JSON 与 `custom_prompt` 存放在 `queries` 行上，与既有 `mentions`、`preference` 保持一致（第一原则 9、13），由 `queryFiltersSchema` 统一解析，不再维护无读取方的死表。
2. **N-03 `fresh` 参数不持久化**
   - 备选方案：在 `queries` 表增加 `fresh` 布尔列并在重新生成时继续传 `true`。
   - 选择理由：`fresh` 是开发期用于绕过去重、测量获取管线的基准开关，而非用户查询语义；重新生成应复用首次运行已入库的文献，避免静默重复下载与解析。
3. **N-03 持久化用户原始筛选而非合并后的规划器建议筛选**
   - 备选方案：保存用户筛选与规划器 `suggestedFilters` 合并后的结果。
   - 选择理由：重新生成会重新执行规划阶段，若保存合并结果会把旧的规划器建议固化为用户硬条件。
4. **MCP-12 复用 `HistoryRepository.findActiveQueryTaskIds` 并同步更新影响预览**
   - 备选方案：在 `Libraries.ts` 单独查询 `followups.status = 'running'`。
   - 选择理由：遵循第一原则 5，复用 `deleteQuery` 的同一 `TaskRegistry` 检查逻辑避免两套实现分叉；同时覆盖 `getLibraryDeletionImpact.running` 与 `deleteLibrary`，保证删除预览与实际拦截一致，并保留对 `queries.status IN ('queued', 'searching', 'answering')` 的既有检查与 900 条 `IN` 分批。

---

## 5. 验证

### 静态检查
- `yarn db:sql`：`src/DB/SchemaSql.ts: 58 statements`，通过。
- `yarn typecheck`（后端 `tsc --noEmit` + `db-sql.mjs --check` + 前端 `tsc -b`）：全部通过。
- `yarn lint`（`eslint src/ frontend/src/`）：通过，无新增告警或错误。
- `yarn format:check`：仅存在 `main` 基线既有的 `src/Providers/CLAUDE.md` 提示，本次改动文件均已 `npx prettier --write` 格式化并通过检查。

### 逐项复现与修复前后对比（全部在隔离临时目录执行）

1. **QS1-05**（`qs105.mjs` + 本机模拟模型服务 + 隔离库 `lib-936ffa370f19` + 断网代理令在线源返回 0 篇新论文）：
   - 修复前（`qs105.before.txt`）：`local` 返回 70 条（42 篇）；`online` 错误返回目标库 52 条全文段落（32 篇，`newPapersSearchStep: 1`）；`hybrid` 返回 70 条且重复执行二次检索（`newPapersSearchStep: 1`）。
   - 修复后（`qs105.after.txt`）：`local` 保持 70 条（42 篇）；`online` 返回 0 条（`newPapersSearchStep: 0`）；`hybrid` 保持 70 条且不再重复检索（`newPapersSearchStep: 0`）。
2. **N-06**（`n06.mts`）：
   - 修复前（`n06.before.txt`）：`-1`、`0`、`1.5`、`5`、`-10000000` 均被接受；放宽循环对 `1.5` 直接移除过滤，对 `5` 静默放行，对 `-10000000` 耗时 151 ms。
   - 修复后（`n06.after.txt`）：`queryFiltersSchema`、`POST /api/queries`、MCP `search_library`/`search_online`、DR `search_online`/`search_library` 均拒绝 `-1`、`0`、`1.5`、`5`、`1e9`，接受 `1`、`2`、`4`；DR 任务 `minQualityTier` 对非法值安全回落为 `undefined`；1 至 4 档位放宽行为不变。
3. **N-03**（`n03.mjs` + 本机模拟模型服务 + 独立端口 `:3101` 守护进程，携带 `minYear: 2026`、`excludeRetracted: true`、`languages: ["en"]`、`includePaperTypes: ["review"]`、`customPrompt: "N03_MARKER_PROMPT_XYZ"`）：
   - 修复前（`n03.before.txt`）：首次创建返回 2 条证据（1 篇），模型请求含 `customPrompt`；`POST /api/queries/:id/regenerate` 后退化为 52 条证据（32 篇），`customPromptSentToLlm: false`，`GET /api/queries/:id` 返回 `filters: null, customPrompt: null`。
   - 修复后（`n03.after.txt`）：首次创建与重新生成均返回 2 条证据（1 篇），两次模型请求均包含 `customPrompt`（`customPromptSentToLlm: true`），`GET /api/queries/:id` 在创建与重新生成后均完整返回四项 `filters` 与 `customPrompt`。
4. **MCP-12**（`mcp12.mts` + 隔离临时库，已完成单库查询挂载一个处于运行态的后台追问任务）：
   - 修复前（`mcp12.before.txt`）：`impactRunning: 0`，`deleteResult: "succeeded"`，`followUpRowExists: false`，`taskStillRunning: true`。
   - 修复后（`mcp12.after.txt`）：`impactRunning: 1`，`deleteResult: "ConflictError: Cannot delete library: 1 active query(s) or follow-up(s) still running"`，`followUpRowExists: true`，`taskStillRunning: true`；取消追问任务后 `impactRunningAfterCancel: 0`，`deleteAfterCancel: "succeeded"`。

---

## 6. 提交

按时间顺序共 4 个原子提交（分支 `fix/b4-query-semantics`）：

1. `0ce903e4` `fix(query): search only the papers an online step brought in, none when it brought none`（QS1-05）
2. `e7d12899` `fix(query): accept a journal quality tier only as an integer from 1 to 4`（N-06）
3. `9eeccadf` `fix(query): preserve request filters and customPrompt when regenerating a quick search`（N-03）
4. `bb7b5c7f` `fix(library): block library deletion while a follow-up on its queries is running`（MCP-12）

---

## 7. 未处理与风险

1. **正式库结构同步（需主会话在合并后执行）**：N-03 修改了 `src/DB/Schema.ts`（`queries` 表新增可空列 `filters` 与 `custom_prompt`，删除 `query_filters` 表）。按项目约定未对正式库执行 `yarn db:push`；合并至 `main` 后需在停止守护进程或维护窗口对正式库执行 `yarn db:push`（等效 DDL：`ALTER TABLE queries ADD COLUMN filters TEXT; ALTER TABLE queries ADD COLUMN custom_prompt TEXT; DROP TABLE IF EXISTS query_filters;`）。正式库原 `query_filters` 表中仅存 2 条早期测试记录，如无保留需要可直接随表删除。
2. **范围外相关项**：
   - `docs/plans/2026-11-23-multi-device-sync-design.md`（已搁置设计）第 456 行仍列出 `query_filters`，重启多设备同步时可一并移除。
   - `src/Routes/QueryHistory.ts` 删除单条查询前先取消 `explain:` 判读任务（审查报告 `21-routes-types.md` 提及）属于本批范围外，未改动。
   - 规划器 LLM 输出 `suggestedFilters` 若出现非法 `minSourceQuality`（如 `0`），`queryFiltersSchema.safeParse` 会整体丢弃该次建议筛选（与非法 `language` 等字段的既有行为一致）。
