# API Endpoints Reference

从 CLAUDE.md 移出的详细端点列表。设计原则见 CLAUDE.md "API 设计原则" section。

## Settings API

per-page 保存，每个设置页面对应一个 POST：

```
GET  /api/settings              完整配置（只读，前端一次加载）
POST /api/settings/providers    LLM 服务列表（Provider[] 完整覆盖，后端自动生成 ID）
POST /api/settings/models       按当前连接配置发现模型（OpenAI / Anthropic / Gemini 原生协议，不保存；忽略未完成的其他模型行）
POST /api/settings/test-model   { provider, model } 用当前参数做一次简短生成，返回模型、正文、耗时和结束原因；不依赖模型列表接口、不保存
POST /api/settings/healthcheck  验证服务连通性（只读，不落盘）：`targets` 支持 `all` / `llm` / `embedding` / `reranker` / `search` / `network`；可选传入未落盘的 `proxy`（`targets: ["network"]` 时并行 GET 探测模型源/学术源/模型网关并防 Captive Portal 假阳性）或 `embedding` / `reranker` 草稿（发最小实时请求校验 Key 与模型名）
POST /api/settings/network      全局出站 HTTP/SOCKS5 代理配置（`{ proxy: { enabled, url, bypass } }`），保存即热更新全链路并重启未完成的模型下载
POST /api/settings/embedding    嵌入模型配置
POST /api/settings/reranker     重排模型配置
POST /api/settings/search       在线检索：搜索源 + PDF 源 + 下载 + 全文获取 + 参考文献来源 + 联系邮箱 + 期刊分区 + S2 推荐扩展
POST /api/settings/retrieval    本地召回：融合权重 + 候选上限 + 最低重排分
POST /api/settings/ingestion    入库与提取：OCR + 入库正文门槛 + 跳过图片
POST /api/settings/llm          LLM 角色分配（planner/answer/judge/summarizer/dr.*，每个角色单独选，"" = 没有模型；没有默认模型，11-01）
POST /api/settings/deepResearch DR 步数限制（maxRounds、maxStepsPerAgent 等）
POST /api/settings/zotero       Zotero 地址、Debug Bridge token、超时与双向附件路径映射
POST /api/settings/presets      预设 CRUD（data = 完整 RuntimeSettings 快照，存到 ${DATA_DIR}/presets/）
```

## 后台任务（TaskRegistry + Observer SSE）

长任务（查询、DR、论文导入、Zotero）通过 `Lib/TaskRegistry.ts` 在后台运行，不绑定 SSE 连接。SSE 只是观察者，断开不取消任务。

- **创建**：`startBackgroundTask(taskId, executor)` → 返回 AbortSignal
- **观察**：`attachObserver(taskId, write)` → 回放 ring buffer + 附加为实时观察者
- **取消**：`cancelTask(taskId)` → 唯一取消方式
- **重连**：各 Route 的 `GET /:id/stream` → 从 DB 回放 + 附加观察者
- **清理**：完成后 5 分钟自动从 registry 移除

API 端点模式：

```
POST /api/queries              → 创建查询 + 返回 SSE 观察流（`mentions: [{paperId, label}]` 是问题里 @ 引用的论文，最多 10 篇，存进运行、重新生成与 DR 续跑沿用，引用不存在的论文时 400；`preference: balanced | classic | recent` 是文献偏好，默认 balanced，存进运行、重新生成沿用，只影响在线 / 混合检索的候选与回答开头一句；`filters`（完整 JSON）与快搜的 `customPrompt` 同样存进运行并在重新生成时沿用，`fresh` 仅作单次开发基准开关不持久化；listOnly 时不生成回答，改发 evidence_concepts / evidence_aspects / evidence_rationale，说明跳过或部分失败时发 evidence_rationale_notice）；设置不全时 400 且不创建运行，details.problems 逐项列出缺的设置（`Types/Preflight.ts`：角色没有模型、角色的服务缺地址或 key、服务未配置或连不上、某类来源全部关闭），前端据此逐条说明并链接到对应设置分区（regenerate / resume / 追问同样在开始前检查）
GET  /api/queries              → 回答历史一页，按创建时间和 ID 倒序：`?limit=`（1–200，默认 50）、`?libraryId=`；`?search=` 搜标题 / 问题 / 回答正文的字面子串，`?groupId=` 手动分组 ID 或 ungrouped，`?kind=quick | deep_research` 只看快搜或 Deep Research（12-03）；默认返回含 groupId 的轻量元数据。`?preview=true` 另带至多 240 字符的命中片段。翻页成对传 beforeId / beforeCreatedAt（时间 null 用空串），游标记录被删仍可继续；offset 保留，禁止非零 offset 与游标混用（11-03）
GET  /api/queries/groups       → 手动回答分组列表
POST /api/queries/groups       → {action: create, name} / {action: rename, id, name} / {action: delete, id}；删组保留回答和论文
POST /api/queries/:id/group    → {groupId: 分组 ID 或 null} 移动回答 / 回到未分组
POST /api/queries/:id/delete   → 删除回答及子记录，保留论文、PDF 和论文库；回答或追问仍在运行时 409
GET  /api/queries/:id/stream   → 重连到运行中的查询；DR 带 `?after=<seq>` 时只回放该 seq 之后的事件，外加全部文本 / 推理 / 报告增量行（实时流里这些行不带 seq），DR 页断线后用它增量恢复（11-01）；已结束的运行在回放末尾给出结束状态：失败为 `error {message}`，取消为 `status {step: cancelled, reason}`（`reason` 是后端停止它的原因，如 `Server restarted`，用户取消为 null），两者都带 `resumable`（失败或取消且有检查点，可从页面续跑），DR 实时流的结束事件同样带它（11-01）
GET  /api/queries/:id          → 运行的问题、模式、范围、证据与回答；不含 DR 报告的 `references`（报告参考文献在回放事件里，追问自己读，11-01）
POST /api/queries/:id/cancel   → 显式取消
POST /api/queries/:id/resume   → 失败或已取消的 DR 从最近的检查点在后台继续（202，再用 `/:id/stream` 跟随）；不是 DR、仍在运行、已完成或没有检查点时在开始前 400（11-01）
POST /api/queries/:id/regenerate → 快搜原地重跑（同一问题、模式、范围、筛选条件与回答指示；`fresh` 不沿用），清除原证据、回答与追问（SSE）
POST /api/queries/:id/explain    → 按需判读：{ scope?: "unread" | "missing" }（默认 "unread"），后台为折叠的未读证据（`"unread"`）或第一阶段尚无说明的已读/列表证据（`"missing"`，不涉及未读折叠区）补全相关性判读并实时推 `evidence_rationale`（SSE，同 `(id, scope)` 自动去重）
GET  /api/queries/:id/followups                       → 这次运行的追问列表（按顺序）
POST /api/queries/:id/followups                       → 追问 { question, quote?, mentions? }（mentions 同上；只列证据且有证据的运行也可追问）：后台任务 + SSE 观察流（status / evidence / answer_delta / answer；evidence 为论文段落或领域记录快照）
GET  /api/queries/:id/followups/:followUpId/stream    → 重连运行中的追问，或回放已结束的追问
POST /api/queries/:id/followups/:followUpId/cancel    → 取消追问
POST /api/queries/:id/followups/:followUpId/regenerate → 同一问题与引用重跑这一轮，原地替换回答与证据（SSE）
POST /api/papers/upload        → 上传 PDF（multipart：file + 必填 libraryId）+ 返回 SSE 进度流；`upload_result` 计数含 `cancelled`（停止时未完成、已回滚的）
GET  /api/papers/tasks/:id/stream → 重连
POST /api/papers/tasks/:id/cancel → 取消
POST /api/zotero (import/export/sync) → 返回 SSE 进度流
GET  /api/zotero/tasks/:id/stream    → 重连
POST /api/zotero/tasks/:id/cancel    → 取消
```

**运行标题**：`POST /api/queries` 新建的快搜与 DR 与主流程并行由问题生成标题（planner 角色模型，`src/Services/Query/QueryTitle.ts`），存 `queries.title` 并发 `title` 事件 `{ queryId, title }`，重连时从库回放；`GET /api/queries` 与 `GET /api/queries/:id` 带 `title`（未生成或生成失败为 null，界面回落到问题）。`regenerate` 保留已有标题、给没有标题的旧运行补上；存量用 `scripts/name-queries.ts` 补。

`POST /api/papers/citations` `{ paperIds, format: "ris" | "bibtex" }` 即时返回 `{ content, count, missing }`：按给定顺序写出论文题录（`src/Lib/Paper/CitationFormats.ts`，作者写成「姓, 名」），前端存成 .ris / .bib；`missing` 是 works 表里没有的 id。

`POST /api/zotero` 按 `action` 分发（`Types/Zotero.ts` `zoteroActionSchema`）：`status`（可选传未落盘 `config` 测表单连接）/ `collections` 即时返回 JSON；`status` 含 `available`（本地 API）与 `bridgeAvailable`（未填 token 时为 null），以及失败原因 `error` / `bridgeError`（连不上时为「No answer from Zotero at …」加 impit 的第一行，完整传输错误在读集合 / 导入报错的 `details.transport`；有回答时为状态码与 Zotero 的纯文本说明，如 403 Local API is not enabled；成功或未填 token 时为 null）。`import` / `sync` / `export` 为后台任务，`import` / `sync` 必须给出 `libraryId`（导入目标；各库有自己的同步游标），`export` 给出 `workIds` 时跨库导出、按库导出全部新论文时才需要 `libraryId`；未知 ID 直接 404。没有当前库（10-31）。`import` 与 `sync` 走 Zotero 本地只读 API（Zotero 7+）；`export` 走 Debug Bridge 插件（随 Better BibTeX 仓库发布，Zotero 7–12），`bbtToken` 可省略以复用已保存的设置，`workIds` 缺省表示库内所有尚无 Zotero 条目的论文。结果事件 `zotero_result`：import `{imported, alreadyPresent, noPdf, failed, total, otherTypes}`（`imported` 含 PDF 无正文、只保留摘要的论文；`alreadyPresent` = 已导入本库或同一 PDF 已在 CiteMine；`noPdf` 跳过不入库；`otherTypes` = 集合顶层的专利、网页、独立笔记 / 附件等非论文条目，不计入 `total`，论文的子笔记与子附件不算——读的是 `/items/top`），sync 另有 `updated`（元数据更新失败也计入 `failed`），export `{exported, matched, metadataOnly, skipped, failed, total}`（`matched` = Zotero 里已有同 DOI/标题条目，仅记录 key）。停止（`/tasks/:id/cancel`）后任务仍发 `zotero_result`，是停止前完成的部分（读取条目或检查 Bridge 时就停止则各项为 0）；停止的同步不推进游标；写入在条目之间停止，正在写的那条写完并记下 key 再停（脚本一旦发出，Zotero 会执行到底）。三者都发 `progress`：阶段行（`zotero_items` / `zotero_changes`）与逐篇行（入库、`zotero_no_pdf`、`zotero_exported` / `zotero_matched` / `zotero_export_failed`）。同步游标按「Zotero 实例 + 集合」记录（`libraries.zotero_server_id` / `zotero_collection_key`，库列表带 `zoteroCollectionKey`、`zoteroSyncedAt`）：换实例或换集合即从 0 重来。

## 守护进程

```
GET  /health          → { status, service: "citemine", version, build, dataDir, frontend }；build 为 SEA 可执行文件哈希，开发构建为 null；frontend 为是否托管界面（tsx 开发版为 false，界面由 Vite 提供）
POST /shutdown        → 优雅关闭（CLI `citemine stop`）
POST /shutdown/idle   → 仅在没有运行中任务时关闭，否则 409；发行版客户端替换旧发行版守护进程时使用（`Lib/Server/DaemonClient.ts`）
GET  /api/daemon/about → DaemonAbout：版本号、Git 提交哈希、SEA 构建哈希、构建时间、运行模式、核心依赖版本与本地数据/日志/资源/可执行文件路径
GET  /api/daemon/update-check[?force=true] → DaemonUpdateCheck：只读检查 GitHub Releases（`corvo007/Citemine`）最新正式版本并与当前版本比较（默认内存缓存 30 分钟，传 `force=true` 绕过缓存），返回 `{ currentVersion, latestVersion, hasUpdate, releaseUrl, releaseNotesUrl, publishedAt, deploymentKind, checkedAt, error }`；仅提示，不执行下载或安装
GET  /api/daemon/last-exit → DaemonExit | null：上一个守护进程非正常退出（退出码非 0 或被信号终止）时 supervisor 记下的 { exitCode, signal, startedAt, exitedAt, stderrTail }；正常退出（空闲、stop）和启动失败（已由 start-error 报告）不记
POST /api/daemon/last-exit { action: "dismiss" } → 用户看过后清掉提示；每次异常退出仍留在 logs/daemon-exit.log
GET  /api/daemon/logs?source=app|stderr|exit&level=all|warn|error&limit=200[&export=true] → 默认返回脱敏后的近期日志 DaemonLogsResponse；传 `export=true` 时返回 DaemonDiagnosticsExport（{ fileName, content, environment }，打包异常退出、stderr、告警错误与请求记录供附到 GitHub Issue；脱敏先按本机配置的密钥值替换，再按常见格式兜底）
GET  /api/daemon/data-dir → DaemonDataDirState：{ active, configured, defaultDir, lockedByEnv, pendingRestart }，返回当前生效与下次启动将使用的数据目录及是否被 `CITEMINE_DATA_DIR` 锁定
POST /api/daemon/data-dir { dataDir: string | null } → DaemonDataDirState：写入固定安装目录下的 `data-dir.json`（传 null 恢复默认），不搬迁旧目录数据，重启后生效；被 `CITEMINE_DATA_DIR` 锁定时返回 409
GET  /api/daemon/mcp-clients → McpClientsResponse：探测本机 10 家主流 AI 助手（Claude Code / Claude Desktop / Codex / OpenCode / Cursor / Gemini CLI / Antigravity / Zed / VS Code / Windsurf）的 CiteMine MCP 配置状态，并返回通用 `standardConfigJson` 片段；远程/容器/macOS 临时路径下 `available: false`
POST /api/daemon/mcp-clients { action: "install" | "uninstall", clientIds, force? } → McpClientsActionResponse：写前集中备份至 `<installDir>/mcp-backups/`，仅更新传输字段（保留用户自定义字段），返回各助手写入结果与最新状态；远程/容器/临时路径返回 403
```

遥测（11-29，`Routes/Telemetry.ts`，设计见 `docs/plans/2026-11-29-telemetry-and-crash-reporting.md` 与 `docs/plans/2026-12-09-telemetry-schema-and-privacy-redesign.md`）：

```
GET  /api/telemetry → TelemetryStatus：{ enabled, disabledByEnv, configured, active, sentry }；enabled/disabledByEnv/configured/active 仅控制使用遥测（Mixpanel），sentry 是页面崩溃报告要的 { dsn, release, environment, installId, sessionId }（与遥测开关及 CITEMINE_TELEMETRY_DISABLED 独立，仅在 CI 或未注入 DSN 时为 null）
POST /api/telemetry { action: "set", enabled } | { action: "track", events: [{ event, properties }]（1–100 条） } → TelemetryStatus；track 收页面（page_viewed / ui_clicked / error_shown / export_completed）与 MCP 进程（mcp_tool_called）的批量事件，仅含白名单静态字段与路由模板，不传原始路径/标题/问题/报错原文
POST /api/telemetry/sentry → 页面的 Sentry envelope 隧道：只转发本构建 DSN 的 envelope，event 项经守护进程再清洗凭证与用户目录前缀（`~/`）；未启用 Sentry 时 503，非 envelope 400，别的 DSN 403
```

反馈（11-29，`Routes/Feedback.ts`，`Services/Feedback/`）：

```
GET  /api/feedback/:queryId → Feedback[]：该运行的回答 / 综述（followUpId: null）与各条追问的评价 { queryId, followUpId, rating, tags, comment, updatedAt }
POST /api/feedback { queryId, followUpId?, rating: "up"|"down", tags: FeedbackTag[], comment? } → Feedback；同一结果再评覆盖旧评价；标签须属于该评价（👍 / 👎 各一组，Types/Feedback.ts），否则 422；运行或追问不存在 404。R2 run 对象存储仅在此主动反馈时上传 `feedback/` 文件（含完整运行回答/综述、证据段落、DR 事件日志、追问线程与内存 trace，关联 `installId` / `sessionId` / `runId`）
```

所有客户端带 `X-CiteMine-Client: web|desktop|cli|mcp`（CLI / MCP 显式设置；页面靠 UA 区分桌面与网页），用于 `api_requests` 按客户端计数；`/api/telemetry*` 本身不计数。

守护进程由 supervisor 拉起（11-23，`src/Supervisor.ts`）：`ensureDaemon` 分离出 `CITEMINE_ROLE=supervisor` 进程，它再以 `CITEMINE_ROLE=daemon` 启动服务并等待，后端 stderr 写入 `logs/daemon-stderr.log`（每次启动清空，默认只含 warn 及以上），supervisor 以后端的退出码退出。

## 浏览器连接器（`Routes/BrowserConnector.ts`，自带鉴权，不走全局 token 检查）

```
GET  /api/browser-connector/status   → { paired, connected, pending, pairedCount, connectedCount }；扩展带自己的 token 调用时只报它自己的配对
POST /api/browser-connector/pairing  → { code, expiresAt }：新配对码，5 分钟有效；仅设置页（本机来源，或配了 CITEMINE_AUTH_TOKEN 时带 token）
POST /api/browser-connector/pairings { action: "clear" } → { removed }：撤销全部配对，各浏览器需重新配对；权限同上，已配对的扩展不能调用
POST /api/browser-connector/pair { code } → { token, connectorId }：仅扩展来源；扩展重新配对时带着旧 token，旧配对被替换（吊销），不新增一条
GET|POST /api/browser-connector/next、POST /heartbeat、/failure、/upload、/html → 扩展取任务与回传，须带配对 token
GET  /api/browser-connector/libraries、POST /request、GET /jobs/:id → 扩展弹窗存论文（配对 token 或设置页权限）
```

## 本地模型（12-05，`Routes/LocalModels.ts`）

```
GET  /api/local-models                      → LocalModelsStatus（Types/LocalModels.ts）
POST /api/local-models { action: "download" } → 开始或重试下载，返回同上；模型不在数据目录或已齐全时不做任何事
```

- `source`：`downloaded`（下载到 `<数据目录>/models`，开发时为仓库 `data/models`）、`override`（`CITEMINE_MODELS_DIR` 指定的目录，只读不写）。只有 `downloaded` 会下载；12-05 起没有构建自带模型的情况。
- `state`：`missing` / `downloading` / `ready` / `failed`；`extractionReady` 是本地 PDF 提取要的四个文件已齐（版面、表格、字形模型与类别表），`discourseReady` 是句子标注模型已齐；`receivedBytes` / `totalBytes` 是进度；`error` 是上次失败的原因。
- 下载不是 TaskRegistry 任务，没有 SSE，前端每秒 GET 一次。先 huggingface.co、失败再 hf-mirror.com，`HF_ENDPOINT` 设了就只用它；每个文件按 `resources/local-models.json` 的 sha256 校验，中断后从 `.part` 续传。引导页挂载时 POST 一次；发布版守护进程启动时只续传已开始的下载；本地提取遇到 PDF 时等模型下完（必要时先开始下载）。

## 库与范围（2026-10-31 起没有当前库）

```
POST /api/libraries {action: list|create|delete|rename}   列表不再含 currentLibrary；switch 与 GET /api/libraries/current 已删除
GET  /api/libraries/:id/deletion   删库之前的影响：{papers, onlyHere（删后成无库论文、下次启动连同 PDF 删除）, runsDeleted（只检索该库的快搜，随库删除）, runsKept（全库运行与 DR，保留、library_id 置空）, running（未结束的运行，有则删库被拒）}
```

- 读取（论文列表、统计、详情、`/api/queries/search/library`、本地快搜）不传 `libraryId` 即全库。
- 写入（`/api/papers/ingest`、`/remove`、`/add-to-library`、`/upload`、连接器导入、Zotero import / sync）必须给出 `libraryId`，缺省返回 400。
- `POST /api/queries`：`libraryId` 省略或 null 为全库；全库的 online / hybrid 必须给 `ingestLibraryId`；单库模式下不同的入库目标被拒绝；`deep_research` 不接受库参数（自建论文集）。全库本地查询的 `libraryId` 存为 null。

## MCP 用的原子端点（11-01 黑盒测试后）

- `POST /api/queries/search/online` `{ queries, maxResults = 15, sources?, filters? }`：候选带完整摘要（各检索源已去 JATS 等标记），`inCorpus: { paperId, fullText } | null` 标出已在 CiteMine 的论文（按入库去重的 DOI / 标题指纹规则）；`diagnostics` 是降级说明，截止时间内没返回的源各有一条。
- `GET /api/papers/:id/references`、`GET /api/papers/:id/similar`：每条同样带 `inCorpus`。
- `POST /api/papers/ingest` `{ candidateIds, libraryId }`：`ingested` 与 `alreadyExisted`（已在总库、已加入目标库、未重新下载）都是 `{ paperId, title, fullText }`；`abstractOnly` 是已加入但没有正文的 `{ paperId, title, doi, reason }`；`failed` 只含真正失败的。
- `GET /api/papers?libraryId&limit&offset`：每页最多 200（`PAPER_LIST_MAX_LIMIT`），未知 `libraryId` 返回 404。`q` 的每个词都要在题名、期刊、DOI、年份或作者里出现；`sortBy=relevance` 按第一作者姓、其他作者姓、年份、题名词首的匹配排序（@ 引用面板用）。MCP `list_papers` 必须给库、每页 50；CLI 取完整列表。
- `POST /api/queries/search/library` 重排整个召回池，去掉低于 `retrieval.minRerankScore` 的段，按 `maxPerPaper`（默认 2，11-07）限量后取 `topK`（`docs/reports/2026-11-07-dr-mcp-search-library-replay.md`）。
- `POST /api/papers/read`：每个 chunk 带 `section`（从段落前缀拆出的章节名，没有时为 null）。
- `GET /api/papers/:id` 带 `libraryIds`；`POST /api/papers/remove` 返回论文剩下的库。MCP `remove_paper` 据此在移除论文的最后一个库之前拒绝，除非传 `deleteIfLast=true`（无库论文在下次启动连同 PDF 删除）。
- `search_online` 整个结果预算 40,000 字（Claude Code 超过 50,000 字落盘只给预览）：按排名放完整摘要，放不下的只列条目行；默认 12 条、最多 50 条；`get_paper_details` 接受候选 ID 查看被省略的摘要（11-01）。

## 句子功能标签（11-14）

- `GET /api/discourse/spans/:contextId`：一条证据段落里每句话的功能标签。返回 `{ textLength, highlightByDefault, spans: [{ start, end, label, confident }] }`。
  - `start` / `end` 是相对段落正文（即证据事件的 `sourceText`）的 UTF-16 偏移；`textLength` 是这段正文的长度，前端显示的文本长度对不上时不要套用偏移。
  - `label` 是九类之一（`Types/Discourse.ts` 的 `DISCOURSE_FUNCTIONS`）；`confident` 表示这句的预测达到了该类的阈值；`highlightByDefault` 是模型清单里精确率过线、默认高亮的类。
  - 没有安装模型、段落没打过标或找不到段落时，`spans` 为空、状态码仍是 200。
- `POST /api/queries/search/library` 的可选参数 `sentenceFunctions`（`LIMITATION` / `FUTURE` / `GAP` 的数组，三类都在库内验收过线，见设计文档 §8.10）：只返回分类器在其中标出了这些功能之一的段落；每条结果另带 `sentenceFunctions`（该段里标出的可筛功能）。没有安装模型时带这个参数返回 400。
- 证据事件（`evidence`）与历史回放带 `discourseMask`：段落里达到阈值的句子功能，每类一位（第 i 位对应 `DISCOURSE_FUNCTIONS[i]`）。实时从段落读取，不随查询保存。
- 证据事件与历史回放带可选的 `sectionKind`（`abstract` / `intro` / `methods` / `results` / `disc` / `back`）：段落所在的规范章节，只在它来自段落小标题的上一级标题时给出（如 Results 下的 Cell viability）。从提取时保存的标题路径实时读取，2026-11-14 前入库的论文与本地 PDF 提取没有。

