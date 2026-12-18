# b6-type-norms 交付记录

分支 `fix/b6-type-norms`，基于 `main`（`5ed15b05`），共 4 个原子提交：`076bb34e`、`89675bed`、`5072c57b`、`9555895d`。

## 1. 处理的条目

### 1.1 生产代码 8 处 `as unknown as` 清理（复核报告第九节）

- 根因：部分外部响应与事件载荷未定义结构化契约或 Zod 模式，代码以 `as unknown as` 绕过类型检查。
- 做法：
  - `src/Lib/HttpClient.ts`：定义 `HttpResponse` 与 `HttpClientLike` 结构接口，覆盖原生 `Response` 与 `ImpitResponse` 的公共成员，消除 `res as unknown as ImpitResponse`；同步更新 `SemanticScholarWeb.ts`、`Zotero/Client.ts` 的响应类型，并在 `LocalModels/Download.ts` 补齐 `res.body == null` 守卫（原 `ImpitResponse` 未将 `body` 标为可空，此改动同步暴露并修复了潜在空指针）。
  - `src/Providers/Embedding/VLLMMessages.ts`：在 `vllmEmbeddingResponseSchema` 中声明可选 `usage` 字段，消除 `parsed as unknown as Record<string, unknown>`。
  - `src/Providers/LLM/OpenAI.ts`：新增 `openAIUsageExtrasSchema`（与同文件 `reasoningDeltaSchema` 风格一致），`parseUsage` 改为接收 `unknown` 并经 `safeParse` 读取缓存 token 字段，一次性消除 3 处 `chunk.usage as unknown as Record<string, unknown>`。
  - `src/Services/Query/DeepResearch/AgentLoopTypes.ts` 与 `DrEventRepository.ts`：将 `AgentLoopStats` 改为由 `agentLoopStatsSchema` 推导（Zod 单一来源），`extractStats` 改用 `safeParse` 替代 `stats as unknown as AgentLoopStats`。
  - `frontend/src/Stores/QueryStore.ts` 与 `frontend/src/Pages/FollowUp/Turn.ts`：分别基于 `sseEvidenceEventSchema` 与 `followUpPassageSchema` / `followUpRecordSchema` 构造宽松事件解析 schema（对测试夹具中省略的非键字段提供默认值，保持行为等价），消除 2 处事件载荷双重强转。
  - 联动修复 `X2-15`：前端对 `@/Types/Query`、`@/Types/FollowUp` 改为值导入后，Vite 暴露 `Types/` 反向引用 `@/Lib/Query/InputNormalize` 与 `@/Lib/Paper/PaperTypeNormalize` 的别名冲突（前端 `@/Lib` 指向 `frontend/src/Lib`）。据此将无依赖的 `collapseRepeatedPaste` 迁至 `src/Types/InputNormalize.ts`，将 `PAPER_TYPES` 迁至 `src/Types/Retrieval.ts`（`PaperTypeNormalize.ts` 改为向下引用），并顺带修复 `src/Lib/Report/CitationRepair.ts` 对同目录 `MarkdownCode` 的 `@/Lib/Report/MarkdownCode` 导入（改为相对路径 `./MarkdownCode`，解除前端单测 32 个文件的 Vite 解析阻塞）。

### 1.2 17 处整文件关闭 `@typescript-eslint/no-non-null-assertion` 清理（复核报告第九节）

- 根因：Report、OCR、Writer 三组文件在文件头以 `/* eslint-disable @typescript-eslint/no-non-null-assertion */` 整文件关闭非空断言检查。
- 做法：全部移除 17 个文件的文件头禁用注释，未保留任何整文件或行级禁用；将各处 `!` 断言逐一替换为局部窄化、显式空值守卫或边界访问辅助函数（`edgeAt` 等），保持 `TableStructure.ts` 在 596 行（不超过 600 行）。
- 改动文件（17 个）：
  - Report：`src/Lib/Report/Assembly.ts`、`SectionProse.ts`、`SourceClaims.ts`
  - OCR：`src/Providers/OCR/BlockLabels.ts`、`DetectionText.ts`、`ParaSplit.ts`、`PostProcessor.ts`、`TableBandRepair.ts`、`TableRunSplit.ts`、`TableStructure.ts`、`TextAssembler.ts`
  - DR Writer：`src/Services/Query/DeepResearch/Writer.ts`、`WriterBoxes.ts`、`WriterOutline.ts`、`WriterReview.ts`、`WriterSectionShared.ts`、`WriterSections.ts`

### 1.3 32 号报告 `X2-*` 重复实现择要合并

- `X2-01`（重新抽取后语篇标注状态停留在旧 `ready`）：在 `src/Services/Ingestion/Reextraction.ts` 删除 `retrieval_views` 的同一数据库事务内将 `works.discourseStatus` 置为 `"pending"`，保证与级联删除 `paper_discourse_spans` 原子一致，同时避免在 CLI 维护脚本中拉起后台语篇标注线程。
- `X2-02`（MinerU 取消信号断链与本地 `sleep` 副本）：在 `src/Providers/OCR/MinerU.ts` 删除本地 `sleep`，改用 `abortableSleep(POLL_INTERVAL_MS, signal)`，并将 `signal` 透传给 `requestUploadUrl` 与 `pollUntilDone` 的 `http.fetch`。
- `X2-03` 与 `X2-19`（参考文献手写 HTML 清理吞掉 `<...>` 并二次解码 + 死导出 `countWords`）：`src/Lib/Report/Assembly.ts` 的 `normalizeBibliographicText` 改为复用 `plainMetadataText`（保留 `<60 ... >65` 且单遍解码），同时删除无调用方的 `countWords` 导出。
- `X2-09`（LLM JSON 围栏/花括号提取多份副本与 `WriterReview` 手写 `as Record<string, unknown>`）：新增 `src/Lib/Models/LlmJson.ts`（`extractJsonObjectText`、`parseLlmJsonRecord`、`parseLlmJson`），在 `Coordinator.ts`、`WriterBoxes.ts`、`WriterOutline.ts`、`WriterReview.ts` 统一复用，消除前缀说明导致 `jsonrepair` 产出数组的问题及 `as Record<string, unknown>`。
- `X2-12` 与 `X2-19`（`Lib` / `Providers` 为取 `DATA_DIR` 导入 `DB/Client` 带来打开 SQLite 副作用 + `deriveMediaDir` 副本）：新增 `src/Providers/OCR/MediaDir.ts` 复用 `resolveDataDir()`，替换 `GlmOcr.ts`、`PaddleOCR.ts`、`MinerU.ts` 的重复实现；`ModelCapabilities.ts` 与 `Tracer.ts` 改用 `resolveDataDir()`，断开 5 处对 `DB/Client` 的导入。
- `X2-15`（`Types/` 反向导入 `Lib/`）：见 1.1。
- `X2-25`（`Ingestion.ts` 透传再导出 `EmbeddingWriter`）：移除 `src/Services/Ingestion/Ingestion.ts` 的透传导出，将 `IngestionPipeline.ts` 与 `scripts/test-fulltext-e2e.ts` 改为直接从 `EmbeddingWriter` 导入。

### 1.4 前序遗留两项

- 清理 `src/Types/MCP.ts` 中已无引用的 `mcpFindSimilarSchema`（全局检索确认源码与脚本零引用）。
- 评估并修复 `src/Lib/Pipeline/TaskRegistry.ts` 中 `onSettled` 异常日志问题：
  - `b2-error-context` 已根治 `withErrorContext` 导致 `errorKind` / `classifyError` 对 `DOMException`、`AggregateError` 抛错的问题。
  - `TaskRegistry` 在 `setImmediate` 中捕获 `onSettled` 异常是防止上报回调导致守护进程崩溃且保证 `task.resolveSettled()` 必达的必要边界，不应移除 `try/catch`。但原日志仅传 `{ err }`、消息固定为 `"Task outcome reporting failed"`，终端美化输出会隐藏具体错误原因（19 号报告第 261 行）。已改为在结构化字段与日志消息中同时带上 `errorText(err)`，既不吞掉原因，也不影响进程稳定性。

## 2. 回溯结果

- `docs/plans/abandoned.md` 与 `2026-12-14-codex.md` 第八节、第九节：`find_similar` 已于 12-08 废弃，仅保留论文详情页 `/api/papers/:id/similar`；`X2-05`（在线与本地对缺失期刊质量信息的过滤差异）被复核报告明确归为待定产品策略，本次未单方面改动；用户明确要求第 6 批不拆分超长文件（`X2-10` 跳过）。
- `b2-error-context.md`（提交 `ae52bdd7`）：明确保留 `classifyError` 对 `AggregateError.errors` 的原生假设，不在 `classifyError` 内做冗余掩盖，因此 `TaskRegistry` 侧仅改进错误日志可见性。
- `src/Services/Discourse/DiscourseTagger.ts`：`requestDiscourseLabelling` 会调用 `wake()` 拉起后台标注线程，而 `reextractWork` 仅由离线维护脚本 `scripts/reextract-works.ts` 调用，因此在事务内原子重置 `discourseStatus: "pending"` 是最稳妥做法。

## 3. 调研证据

- `node_modules/impit/index.d.ts`（高）：核实 `ImpitResponse` 与标准 Fetch `Response` 的成员差异仅在未使用的 `decodeBuffer` 及 `body` 可空性，证明结构化 `HttpResponse` 可无损兼容两者。
- `frontend/src/Stores/QueryStore.test.ts`、`frontend/src/Lib/Sse/EventRegistry.test.ts`、`frontend/src/Pages/FollowUp/useFollowUps.test.ts`（高）：核实前端测试夹具在 `evidence` 事件中会省略 `docQuartile`、`sectionKind`、`kind` 等非键字段，据此为前端事件解析 schema 设置默认值而非丢弃。
- 反向检索（仓内）：核对全仓 `as unknown as`（仅剩测试文件与注释）、整文件 `no-non-null-assertion` 禁用（0 处）、`mcpFindSimilarSchema`（源码与脚本 0 处）、`CitationRepair` 前端引用路径（确认 Vite `@/Lib` 别名指向 `frontend/src/Lib`）。

## 4. 实现决定

| 决定 | 备选方案 | 选择理由 |
| --- | --- | --- |
| `HttpClient` 导出结构接口 `HttpResponse` / `HttpClientLike` | 用 Zod 运行时校验 `Response` 对象 | `Response` 含方法与流，结构接口零开销且静态覆盖 `Response` 与 `ImpitResponse`，同时暴露 `Download.ts` 的空 `body` 隐患 |
| 前端 `QueryStore` / `Turn` 使用带默认值的宽松事件 schema | 直接用严格 `sseEvidenceEventSchema.safeParse` | 严格解析会丢弃 `EventRegistry.test.ts` 与 `useFollowUps.test.ts` 中的精简事件夹具，宽松默认值既消除了类型绕过又保持既有事件消费语义 |
| `Reextraction.ts` 在事务内写 `discourseStatus: "pending"` | 事务后调用 `requestDiscourseLabelling(workId)` | 仅 CLI 脚本调用 `reextractWork`，事务内写状态既与删 `retrieval_views` 原子一致，又避免在短命脚本中拉起后台线程 |
| `TaskRegistry` 保留 `setImmediate` 的 `try/catch` 并补齐 `errorText(err)` 日志 | 去掉 `try/catch` 让异常外抛 | `setImmediate` 中未捕获异常会直接终止 Node 进程并阻塞 `resolveSettled()`，改进日志可见性是正确边界 |
| 仅择要合并高价值、低风险 `X2-*` 项，不做大范围架构重排 | 一次性重构 `X2-04/06/07/08/11/14/17/18/20/21/22` | 严格遵守「择要合并，复用既有实现，不过度重构」与行为等价要求，避免在收口批次引入大范围跨模块变动 |

## 5. 验证

### 5.1 静态与测试检查

- `yarn typecheck`（后端 `tsc --noEmit` + `db-sql.mjs --check` + 前端 `tsc -b`）：通过（0 错误）。
- `yarn lint`（`eslint src/ frontend/src/`）：通过（0 错误，0 警告）。
- `yarn format:check`：仅剩 `main` 基线原有的 `src/Providers/CLAUDE.md`，本次改动文件全部通过。
- `yarn test:frontend`：**85 个测试文件，369 项测试全部通过**。
- 专项检索确认：
  - 生产代码 `as unknown as`：0 处（仅 `src/App.ts:138` 注释提及）。
  - 整文件 `/* eslint-disable @typescript-eslint/no-non-null-assertion`：0 处。
  - 代码与脚本中 `mcpFindSimilarSchema`：0 处。

### 5.2 运行时实测

复现与验证脚本位于 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b6-type-norms/verify.ts`（隔离 `CITEMINE_DATA_DIR`）：

- `X2-03`：`assembleReport` 输入标题 `"Statins in patients with eGFR <60 and age >65 (&amp;lt;2025)"`，输出完整保留 `<60 and age >65` 且单遍解码为 `(&lt;2025)`。
- `X2-09`：`parseLlmJson` 与 `parseLlmJsonRecord` 对带前言说明文字、Markdown 代码围栏与尾随逗号的 JSON 均正确解析为目标对象。
- `X2-12`：`deriveMediaDir("/tmp/PAPER.PDF")` 正确解析为 `<CITEMINE_DATA_DIR>/media/PAPER`，且未触发 `DB/Client` 打开 SQLite。
- `TaskRegistry`：`onSettled` 抛错时，日志输出 `Task outcome reporting failed: SYNTHETIC-ONSETTLED-FAILURE` 及 `error` 字段，进程未崩溃且 `cancelAllTasksAndWait` 正常完成。

## 6. 提交

- `076bb34e` `fix(types): eliminate production as unknown as casts and Types-to-Lib upward imports`
- `89675bed` `refactor(types): remove file-level no-non-null-assertion disables in Report, OCR, and Writer`
- `5072c57b` `refactor(arch): consolidate duplicate LLM JSON, bibliographic text, OCR helpers, and reextraction hooks`
- `9555895d` `fix(cleanup): remove unused mcpFindSimilarSchema and include error text in TaskRegistry warning`

## 7. 未处理与风险

- 按用户指令跳过 `X2-10`（不拆分超长文件）。
- 按复核报告第八节跳过 `X2-05`（在线与本地期刊质量缺失过滤策略需产品侧确认，不擅自统一）。
- 32 号报告中属于中大型架构分层重构的条目（`X2-04` 全入口 DOI 规范化统一、`X2-06` 引文方向走注册表、`X2-07` 编排层 `db.*` 抽仓储、`X2-08` `DB/Seed.ts` 启动维护迁出、`X2-11`/`X2-14`/`X2-16`/`X2-17`/`X2-18`/`X2-20`/`X2-21`/`X2-22`）及 `Types/MCP.ts` 中其余历史未用 schema（`mcpGetReferencesSchema` 等）不在本批最小收口范围内，留待后续独立专项处理。
- 顺带修复的 `src/Lib/Report/CitationRepair.ts` 相对导入（`./MarkdownCode`）源于前序 `fix/b3-report-assembly` 在后端共享文件中引入了前端 Vite 无法解析的 `@/Lib/Report/MarkdownCode`，合入后可保证主分支 `yarn test:frontend` 全绿。
- 不涉及数据库结构变更，正式库无需同步。
