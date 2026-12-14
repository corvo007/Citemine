# HTTP 路由层、请求/响应类型与 API 文档一致性 审查报告

范围：`src/Routes/**`、`src/App.ts`、`src/Types/**`（不含 `Settings.ts`、`ProviderSettings.ts`）、`docs/api-endpoints.md`。基线：main，HEAD 76380914。只读审查，未运行服务。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 1 |
| P2 | 9 |
| P3 | 13 |

路由层整体遵守「GET 读、POST 写」「长任务经 TaskRegistry、SSE 只观察」，大部分 JSON 入口走 `zValidator`，没有发现 PUT/PATCH/DELETE，没有越出数据目录的路径穿越，没有 `any`。主要问题集中在四处：媒体文件缺失时的 500 与路径泄漏、`GET /api/papers` 一类 query 参数绕过 Zod 导致的静默错误（`fullText=all` 返回相反结果）、上传入口没有体积上限且只认小写 `.pdf`，以及 `docs/api-endpoints.md` 已明显落后于代码（约 20 个端点或字段未记录，数值与路径有错）。

## 发现

### [RTE-01] P1 · Bug · 媒体文件已被清理时 `/api/media/:id` 返回 500，并把绝对路径写进响应

- 位置：`src/Routes/Media.ts:52-71`、`src/App.ts:155-160`、`src/Lib/Server/FileResponse.ts:11`
- 证据：

```ts
// Media.ts
const row = db.select().from(media).where(eq(media.id, id)).get();
...
if (row.filePath !== null) {
  const absPath = resolve(row.filePath);
  ...
  return fileResponse(c, absPath, headers);   // 内部 statSync(path)，无 existsSync
}
// App.ts 兜底
const internalErr = new InternalError(errorText(err) || "Internal server error");
```

- 分析：`media` 行属于某次查询（`ON DELETE CASCADE` 只随查询删除），文件却属于论文内容。`removeContentFiles`（`ContentStore.ts:164-173`）在论文被移出最后一个库、启动清理时删除 `media/<hash>`，`pruneStaleOcrCache`（`ContentStore.ts:263-291`）在提取版本升级后删除未被持有论文的旧版本图片目录。之后打开含这些证据的历史回答，页面对每张图请求 `/api/media/:id`，`statSync` 抛 `ENOENT: no such file or directory, stat '/Users/…/media/…png'`，被 App.ts 兜底分支原样返回为 500，同时 `log.error` 与 `captureError` 上报 Sentry。每张缺失图片一次。对照：`GET /api/papers/:id/pdf` 有 `existsSync` → 404（`Papers.ts:236`），这里漏了。
- 建议：路由里在 `fileResponse` 前 `existsSync(absPath)`，不存在抛 `NotFoundError`；更稳妥是 `fileResponse` 内捕获 `ENOENT` 统一转 404。
- 置信度：高（代码链完整；触发条件是删论文并重启，或提取版本升级）。

### [RTE-02] P2 · Bug · 重连流的非快照分支在回放期间丢事件

- 位置：`src/Routes/Queries.ts:286-294`；调用方 `frontend/src/Pages/SearchPage.tsx:262`
- 证据：

```ts
if (snapshot === "1") {
  void write("query_snapshot", replay);
  if (running) attachObserver(queryId, write);
  ...
} else {
  for (const event of replay.events) await write(event.type, event.data);
  if (running) attachObserver(queryId, write);
}
```

- 分析：快速搜索任务以 `buffer: false` 启动（`Queries.ts:179`），不保留事件环。非快照分支逐条 `await write`，每次 await 都会让出事件循环，运行中的任务继续向已有观察者广播，而本连接尚未 attach，这段时间的事件永久丢失。快照分支的注释（287 行）已说明这个竞态并规避了它。`SearchPage.tsx:262`（进入某个运行的路由页）调用 `reconnectQuery(routeQueryId, undefined, {...})` 没有 `onReplay`，因此不带 `snapshot=1`，走的正是非快照分支；`:196` 和 DrPage 三处带了 `onReplay`，不受影响。丢失的 `answer_delta` 会被最终 `answer` 事件覆盖，但丢失的 `evidence` / `title` / `evidence_rationale` 事件要刷新页面才能补回。
- 建议：让所有调用方都走快照（前端 `reconnectQuery` 默认带 `snapshot=1`），然后删掉非快照分支；不要把回放改成 `void write`，那样会触发 SSE 的 500 条积压上限（`SSE.ts:64`）。
- 置信度：中。竞态机制确定；窗口大小取决于回放体积，丢失的事件类型取决于回放时任务所处阶段。

### [RTE-03] P2 · 性能 · 上传没有请求体上限，50 个 100 MB 文件会全部驻留内存

- 位置：`src/Routes/Papers.ts:487-527`
- 证据：

```ts
const formData = await c.req.formData();            // 整个 multipart 先全部解析进内存
...
if (file.size > MAX_FILE_SIZE) ...                  // 体积检查发生在解析之后
const items = await Promise.all(files.map(async (file) => {
  ...await writeFile(savePath, Buffer.from(await file.arrayBuffer()));
```

- 分析：全仓库没有 `bodyLimit`（grep 无结果）。`formData()` 先把所有文件读入内存，之后的 100 MB / 50 个上限无法阻止这次分配。`Promise.all` 对每个文件同时 `arrayBuffer()`，峰值约为总体积的两倍，理论上 5 GB 到 10 GB。CLI 和页面都能提交一次选很多大 PDF 的请求。同类：`Telemetry.ts:60-65` 的 Sentry 隧道在检查 4 MB 上限前就 `await request.arrayBuffer()`（`Lib/Telemetry/Sentry.ts:160-161`）。对比 BrowserConnector 的 `/upload` 是流式读取并逐块计数，做法正确。
- 建议：给 `/upload` 加 `bodyLimit`（按单次可接受的总量，如 1 GB），或改为流式 multipart 解析、顺序落盘；写文件改为顺序或限并发。
- 置信度：高。

### [RTE-04] P2 · Bug · 上传只认小写 `.pdf`，大写扩展名被静默丢弃

- 位置：`src/Routes/Papers.ts:495-499`
- 证据：

```ts
if (typeof entry !== "string" && "name" in entry && entry.name.endsWith(".pdf")) files.push(entry as File);
...
if (files.length === 0) throw new BadRequestError("No PDF files uploaded");
```

- 分析：`Paper.PDF`（Windows 和扫描仪导出常见）被过滤掉，既不报错也不计数；全是大写时返回「No PDF files uploaded」。`citemine papers upload X.PDF`（`src/CLI/Papers.ts` 对任意参数文件发送 `application/pdf` Blob）同样会 400。被过滤的非 PDF 文件也不会告知用户。`entry as File` 还是多余的类型断言（`typeof entry !== "string"` 已窄化）。
- 建议：`/\.pdf$/i.test(entry.name)`；被忽略的文件名回报给客户端（例如在初始 `status` 事件里列出 `skipped`）。
- 置信度：高。

### [RTE-05] P2 · Bug · `POST /api/queries/search/online` 接受空白查询，打到所有检索源后以 500 失败

- 位置：`src/Types/MCP.ts:30`、`src/Routes/Queries.ts:514-531`
- 证据：

```ts
queries: z.array(z.string()).min(1).max(3),                 // 无 trim / min(1)
const queries = dedupeQueries(body.queries);                // 空白被丢弃 → []
const plan = { originalQuestion: body.queries[0] ?? "", rewrites: queries, ... };
searchOnly(plan, { rerankQueries: queries, ... });          // rerankQueries = []
```

- 分析：`{"queries":[" "]}` 时 `rewrites = []`，`SearchDispatch.ts:164` 回落到 `[plan.originalQuestion]`，即空白串，被发给每个启用的检索源。若返回多于一篇，`rankPapers` 在 `dedupeQueries([])` 后抛 `InternalError("rankPapers needs at least one non-empty query")`（`CandidateRanking.ts:62`），客户端收到 500，外部请求已全部发出。`rerankQueries` 是 `[]` 而非 nullish，不会回落到 `rerankQueriesFor(plan)`。MCP 的 `search_online` 工具声明了同样宽松的 schema（`MCP.ts:120-125`），大模型传空串可触发。
- 建议：`z.array(z.string().trim().min(1)).min(1).max(3)`，同时给单条加长度上限；这是不变量，应由 schema 强制，不靠下游兜底。
- 置信度：中。500 的触发取决于检索源对空查询是否返回多篇结果，但无效请求发往所有源是确定的。

### [RTE-06] P2 · Bug/规范 · `GET /api/papers` 等读取端点的 query 参数绕过 Zod，`fullText=all` 返回相反结果

- 位置：`src/Routes/Papers.ts:74-102`（另有 `:115`、`:137-140`、`:179-180`、`:221`、`:258`）；`src/Routes/Queries.ts:468`；`src/Types/Api.ts:126`
- 证据：

```ts
const fullTextRaw = c.req.query("fullText");
fullText: fullTextRaw == null ? undefined : fullTextRaw === "true",   // "all" → false
const limit = Math.min(Math.max(Number(rawLimit ?? "50") || 50, 1), PAPER_LIST_MAX_LIMIT);
const sortBy = sortByRaw === "addedAt" || ... ? sortByRaw : "addedAt";
```

- 分析：规范要求 Zod 验证一切，`GET /api/queries`、`/stream`、daemon 端点都用了 `zValidator("query", …)`，唯独论文端点手写解析。后果：
  1. 导出类型 `PaperFullTextFilter = "all" | "true" | "false"`（`Types/Api.ts:126`）邀请调用方传 `fullText=all`，服务端把它解释成 `false`，只返回没有全文的论文。前端恰好在 `all` 时不发该参数（`Features/Papers/Params.ts`），所以页面没暴露。
  2. 非法 `sortBy`、`limit=abc`、`fullText=1` 都被静默改写，与同系统 `GET /api/queries`（非法值返回 422）不一致。
  3. `GET /api/papers/stats`、`/:id`、`/:id/pdf` 的 `libraryId` 不校验存在性：未知库在列表端点是 404，在 stats 端点返回全 0。
  4. `GET /api/queries/:id/events` 的 `after` 用 `Number()` 手转。
- 建议：在 `Types/Library.ts` 增加 `paperListParamsSchema`（`fullText` 用 `z.enum(["all","true","false"])`，`limit` 用 `z.coerce`）和 `libraryId` 参数 schema，全部走 `zValidator("query"|"param", …)`。
- 置信度：高。

### [RTE-07] P2 · 规范 · BrowserConnector 路由自行解析请求体，schema 定义在 Route 与 Service 里

- 位置：`src/Routes/BrowserConnector.ts:76`、`:102-121`、`:126`、`:137-139`、`:174`
- 证据：

```ts
const { code } = z.object({ code: z.string().max(100) }).parse(await c.req.json());
const leaseSchema = z.object({ id: z.string(), lease: z.string() });
... leaseSchema.extend({ phase: z.enum([...]).optional() }).parse(await c.req.json());
const parsed = browserRequestSchema.safeParse(await c.req.json());
if (!parsed.success) throw new HTTPException(400, { message: parsed.error.message });
const reader = (c.req.raw.body as ReadableStream<Uint8Array> | null)?.getReader();
```

- 分析：违反「`zValidator("json", importedSchema)` + `c.req.valid`，Route 内不重定义 schema」。`/pair`、`/heartbeat`、`/failure` 的 schema 写在路由里；`receiptSchema`、`browserRequestSchema` 在 `Services/BrowserConnector/*`，不在 `Types/`；`/request` 把 Zod 的原始 JSON 错误串塞进 `HTTPException.message`，响应体不是统一的 422 校验格式。手动 `c.req.json()` 不检查 Content-Type（`zValidator` 会返回 415），并迫使 App.ts 保留一个会误判的 `SyntaxError` 分支（见 RTE-10）。`as ReadableStream` 是 handler 内的类型断言。
- 建议：把这些 schema 移到 `Types/BrowserConnector.ts`，其余端点统一用 `zValidator`。`/upload` 与 `/html` 的流式读取保持原样，只补 `query` 校验。
- 置信度：高。

### [RTE-08] P2 · 规范/Bug · `POST /api/papers/ingest` 与浏览器连接器导入是同步长任务，不进 TaskRegistry

- 位置：`src/Routes/Papers.ts:334-359`；`src/Services/BrowserConnector/Imports.ts:24-60`（自带 `jobs` Map）
- 证据：

```ts
const taskId = `mcp-ingest:${randomUUID()}`;
initRunMetrics(taskId);
...
result = await runWithLogContext({ taskId }, () => ingestPapers(papers, libraryId, undefined, c.req.raw.signal));
```

- 分析：规范要求长任务经 `TaskRegistry`，`cancelTask` 是唯一取消方式。这里 `taskId` 只用于日志与遥测，从未注册。后果：
  1. 客户端断开（MCP 超时）会直接中止入库，与「断开不取消」相反。
  2. `getRunningTaskIds()` 看不到它：`IdleClock.check` 把守护进程视为空闲，默认 10 分钟（`Server.ts:119-130`）后可在入库途中自动退出；`/shutdown/idle`（`App.ts:207`）也会在入库中返回 200 并关闭；关闭时的 `cancelAllTasksAndWait`（`Server.ts:479`）不会等它。
  3. `runReindex` 只拒绝 `upload` / `q-` / `zotero` 前缀的并发任务（`ReindexPipeline.ts:128-131`），`mcp-ingest:` 与连接器导入可以和重索引同时写向量。
  `docs/plans/2026-05-09-mcp-atomic-tool-redesign.md:378` 设计的是「async + TaskRegistry」，实现退回成同步，且 `api-endpoints.md` 的后台任务一节没有提到这个例外。
- 建议：按 upload 的模式改成 `startBackgroundTask` + SSE 观察，或最少把任务注册进 TaskRegistry（不带 SSE），MCP 端等待其完成；连接器导入同理。
- 置信度：中。机制确定；是否在入库期间触发空闲退出取决于入库时长和有无其它请求。

### [RTE-09] P2 · Bug · 媒体记录保存绝对路径，数据目录变化后全部 403

- 位置：`src/Routes/Media.ts:58-62`；`src/Services/Query/EvidenceBuilder.ts:259`、`:441`；`src/Services/Ingestion/ContentStore.ts:139-143`
- 证据：

```ts
const absPath = resolve(row.filePath);
const rel = relative(DATA_ROOT, absPath);
if (rel.startsWith("..") || isAbsolute(rel)) return c.json({ error: "Access denied: path outside data directory" }, 403);
```

- 分析：`works.fileLocation` 特意经 `toStoredLocation` 存成相对路径，以便数据目录搬迁后仍有效；`media.file_path` 存的是 OCR 提取时的绝对路径（`LocalExtractor.ts:643`、`ContentStore.ts:227`）。用户通过 `POST /api/daemon/data-dir` 指向新目录并把旧数据复制过去（或换 Docker 挂载路径）后，所有历史回答里的证据图片都返回 403，且文案「路径在数据目录之外」会误导用户。`resolve(row.filePath)` 对相对路径还会按进程工作目录解析，而不是数据目录。
- 建议：存库时用 `toStoredLocation` 转相对路径，读取时用 `fromStoredLocation`；对已有旧数据，路由读取时同样走 `fromStoredLocation` 并在前缀匹配旧绝对路径时回退重写。
- 置信度：中。路径行为确定；触发依赖数据目录搬迁，仓库内没有迁移该字段的代码。

### [RTE-10] P2 · Bug · App.ts 把任何 `SyntaxError` 当作「请求体 JSON 非法」，吞掉服务端解析故障

- 位置：`src/App.ts:144-148`
- 证据：

```ts
// 4. JSON parsing errors (SyntaxError from malformed request body)
if (err instanceof SyntaxError) {
  const e = new BadRequestError("Invalid JSON in request body", { error: err.message });
  return c.json(e.toJSON(requestId), e.status);
}
```

- 分析：Hono 的 `validator` 已经把畸形请求体转成 `HTTPException(400, "Malformed JSON in request body")`，这个分支只对 BrowserConnector 里手写的 `c.req.json()` 有意义。但 handler 内部的 `JSON.parse` 失败也是 `SyntaxError`，例如 `Services/Settings.ts:390` 读取损坏的预设文件，`QueryRepository.ts:581` 解析库里存的 `extractionIssue`。这些会返回 400「Invalid JSON in request body」，只记 warn，不进 `log.error` 与 `captureError`（第 6 步才是），用户和 Sentry 都看不到真实原因。
- 建议：删掉这个分支（配合 RTE-07 让手写解析改用 `zValidator`），或收窄到只在 BrowserConnector 手写解析处自行 catch。
- 置信度：高。

### [RTE-11] P3 · 规范 · `Types/MCP.ts` 有未使用的导出，且与 `MCP.ts` 的内联 schema 形成并行副本

- 位置：`src/Types/MCP.ts:35`、`:37-48`、`:52`、`:81-95`；`src/MCP.ts:120-125`、`:253-257`；`src/Types/Library.ts:84`
- 证据：全仓库 grep `mcpGetReferencesSchema|mcpFindSimilarSchema|mcpCreateLibrarySchema|mcpAddToLibrarySchema|mcpRemovePaperSchema|McpSearchOnlineInput|McpIngestPapersInput|assertSafeLibraryId`，除定义处外无引用。
- 分析：文件头注释写「Used by both MCP.ts (server.tool) and Routes (zValidator)」，实际 `MCP.ts` 只引用 `searchSourceSchema` 和两个常量，其余工具参数在 `MCP.ts` 内联重写（如 `queries` 的 `max(3)`、`topK` 的 `default(10)`）。路由的 schema 与工具的 schema 因此可以分叉，RTE-05 的空白查询缺口在两边各存一份。`mcpFindSimilarSchema` 是 12-08 废弃 `find_similar`（`abandoned.md:32`）后的残留（`/api/papers/:id/similar` 是有意保留的，但它没有用这个 schema 校验参数）。`assertSafeLibraryId` 的注释说 `deleteLibrary`、`annSearch` 应调用，实际无人调用。违反原则 3（半成品重构）与 5。
- 建议：删除未使用导出；让 `MCP.ts` 直接复用 `mcpSearchOnlineSchema.shape`、`mcpSearchLibrarySchema.shape` 等，只在其上追加 `.describe`。
- 置信度：高。

### [RTE-12] P3 · 规范/性能 · 检索类请求体缺少上界

- 位置：`src/Types/MCP.ts:58-61`（`mcpSearchLibrarySchema`）
- 证据：`paperIds: z.array(z.string()).optional()`、`topK: z.number().int().positive().default(10)`、`maxPerPaper: z.number().int().positive().default(2)`，均无 `.max()`；`query: z.string().min(1)` 无长度上限。
- 分析：`FtsSearch.ts:116` 为每个 `paperId` 生成一个 `?` 占位符，我用 better-sqlite3 实测 5000 个参数可以，40000 个报 `too many SQL variables`，请求会以 500 结束。`topK` 越大，`localRetrieval` 的召回量与 `rerank: true` 的重排文档数（`Queries.ts:598-599`）越大。同一模块里 `mcpSearchOnlineSchema.maxResults` 与 `mcpGetReferencesSchema.limit` 已有上限，这里是遗漏。
- 建议：给 `topK`（如 ≤100）、`maxPerPaper`、`paperIds`（如 ≤500）、`query` 长度加上限。
- 置信度：中。

### [RTE-13] P3 · 取消信号 · 路由没有把 `c.req.raw.signal` 传给可取消的服务调用

- 位置：`src/Routes/Papers.ts:187`、`src/Routes/Zotero.ts:57-59`
- 证据：

```ts
const recs = await getS2Recommendations([s2Id], [], limit, apiKey);        // 签名第 5 个参数是 signal
case "status":      return c.json(await getZoteroStatus(body.config));      // 函数没有 signal 参数
case "collections": return c.json(await listZoteroCollections());          // 签名有 signal?，未传
```

- 分析：原则 8 要求新增异步签名时检查调用方是否透传。`getS2Recommendations` 内部 `withRetry(attempts: 2, baseDelayMs: 2000)` 加每次 15 s 超时，用户离开详情页后请求仍会跑完；Zotero 未启动时 `status` 要等完超时（默认 30 s）。同一文件里 `/references` 和 Domain、Settings 的路由都传了。
- 建议：补传 `c.req.raw.signal`；`getZoteroStatus` 增加 `signal` 参数。
- 置信度：高。

### [RTE-14] P3 · 文档 · `docs/api-endpoints.md` 与代码双向不一致

核对对象为 `App.ts` 挂载的全部路由与文档逐条比对。

文档缺失（代码有、文档无）：

| 端点 | 位置 |
|---|---|
| `GET /api/papers/stats` | `Papers.ts:107`（前端、CLI、MCP 都在用） |
| `GET /api/papers/:id/pdf` | `Papers.ts:209` |
| `GET /api/media/:id` | `Media.ts` |
| `POST /api/reindex`、`GET /api/reindex/tasks/:id/stream`、`POST /api/reindex/tasks/:id/cancel` | `Reindex.ts` |
| `GET /api/queries/:id/events`、`POST /api/queries/:id/respond` | `Queries.ts:459`、`:476`（CLI 在用 events） |
| `GET /api/settings/summary`、`POST /api/settings/reset`、`POST /api/settings/reload` | `Settings.ts:185`、`:272`、`:284` |
| `/api/domain/*`（`databases/guide`、`databases/search`、`databases/read`、`clinical-trials/search`、`clinical-trials/detail`、`fda/drug-label`、`fda/drug-safety`） | `Domain.ts` |
| `POST /api/browser-connector/jobs/:id/cancel` | `BrowserConnector.ts:183` |
| `GET /api/doc`、`GET /api/ui` | `App.ts` |
| `GET /api/queries/:id/stream?snapshot=1` 与 `query_snapshot` 事件 | `Queries.ts:247`、`Types/QueryReplay.ts` |

字段或数值不一致：

- `POST /api/queries/search/online`：文档写 `maxResults = 15`，代码默认 12、上限 50（`Types/MCP.ts:26-31`）。
- `GET /health`：文档字段不含 `authRequired`（`App.ts:195`）。
- `GET /api/browser-connector/status`：不含 `authRequired`（`Bridge.ts:196`）。
- `DaemonDataDirState`：不含 `lockedReason`、`cloudSyncProvider`（`Types/Daemon.ts:140-141`）。
- `POST /api/papers/citations` 返回值：文档写 `{ content, count, missing }`，代码还有 `untitled`（`Types/Library.ts:117`）。
- `POST /api/papers/ingest` 返回值：文档未列 `notFound`、`embedFailed`、`message`。
- `GET /api/papers` 参数：文档未列 `fullText`、`sortDir`。
- 后台任务一节写 `Lib/TaskRegistry.ts`，实际路径 `Lib/Pipeline/TaskRegistry.ts`（改名残留，原则 2）。
- 遥测一节写 track「仅含白名单静态字段」，服务端没有白名单（见 RTE-21）。

另：`Domain.ts` 的 `/databases/*`、`Discourse.ts`、`QueryHistory.ts` 的 `groups` 路由没有 `describeRoute`，不会出现在 `/api/doc` 的 OpenAPI 里。

- 建议：按上表补文档；新增端点时 CLAUDE.md 已要求同步更新这份文档。
- 置信度：高。

### [RTE-15] P3 · 文档/规范 · 参数校验失败的状态码是 422，文档与 `describeRoute` 写的是 400

- 位置：`docs/api-endpoints.md`「库与范围」一节；`src/Routes/Papers.ts:298`、`:402`；`src/Routes/Domain.ts:37`
- 证据：`ValidationError` 固定 `super(422, …)`（`Lib/Errors/ApiError.ts:77`），`zValidator` 用它返回。文档写「写入（…）必须给出 libraryId，缺省返回 400」；`/api/papers/ingest`、`/remove`、`/add-to-library`、Zotero `import`/`sync` 缺 `libraryId` 实际是 422，唯独 `/upload`（手写检查）与 `POST /api/queries` 的 `ingestLibraryId` 是 400。`describeRoute` 对 `/ingest`（400 Invalid candidate IDs）、`/read`（400 Invalid range）、Domain（400 invalid filter）也写错。
- 影响：依赖文档的客户端（CLI、第三方 MCP）按 400 处理会漏掉 422。
- 建议：文档与 `describeRoute` 改为 422；`/upload` 缺 `libraryId` 若要保持 400，则在文档中单列。
- 置信度：高。

### [RTE-16] P3 · 规范 · 路由文件超过 600 行，业务逻辑和并行副本留在路由里

- 位置：`src/Routes/Papers.ts`（647 行）、`src/Routes/Queries.ts`（607 行）
- 证据：
  - `Papers.ts:148-161` 与 `:191-203` 是两份几乎相同的 `RelatedPaper` 映射，`/references` 多一个 `sources` 字段而 `RelatedPaper`（`Types/Api.ts:170`）没有该字段；响应是内联对象，没有标注类型，tsc 查不到漂移。
  - `Papers.ts:333-392`（入库编排与统计）、`:514-527`（上传落盘）属于 Service。
  - `Queries.ts:515-523` 与 `:579-605` 构造的 `QueryPlan` 字面量，与 `Services/Query/DeepResearch/PaperTools.ts:116` 附近、`:315-340` 的同样的字面量与「召回 → `buildRetrieveResults`」流程重复，只差是否重排；`Queries.ts:601-603` 的最低分过滤与 `capPerWork` 也在路由里。
- 建议：把关联论文映射抽成 `Services/Library` 内一个带返回类型的函数；入库与上传落盘下沉；`search/online` 与 `search/library` 抽成 Service，MCP 路由与 DR 工具共用。
- 置信度：高。

### [RTE-17] P3 · 规范 · 类型定义：手写 interface、`Record<string, unknown>` 与入参被原地改写

- 位置：`src/Types/Api.ts:88-97`、`:99-125`、`:138-163`、`:170-187`、`:217-231`；`src/Types/DrTools.ts:223-231`
- 证据：
  - `PaperReadRequest`（`Api.ts:138`）手写 interface，复制了 `mcpReadPaperSchema`（`Types/MCP.ts:63`）的字段，却丢掉了 `refine` 的范围约束；`PaperChunk`、`RecentQuery`、`LibrarySummary`、`PaperStatsResponse` 等也都是不由 Zod 推导的 interface。`ApiErrorPayload.details` 是 `Record<string, unknown>`。
  - `manageTodoParamsSchema` 的 `z.preprocess` 里：

```ts
const raw = val as Record<string, unknown>;
raw.items = raw.todos;  delete raw.todos;   // 改写调用方传入的对象
```

    `parseLlmArgs` 先 `safeParse(args)`，预处理已经改写了原始 `args`，之后第二次解析用的是被改过的对象。
- 分析：违反「Zod 是唯一类型来源」「禁用手写 interface 复制 Zod schema」「`as Record<string, unknown>` 绕过窄化」。前端 `frontend/src/Lib/Api` 依赖这些类型，改成 `z.infer` 不改变它们的形状。
- 建议：在 `Types/Library.ts` / `Types/Query.ts` 为这些响应写 Zod schema 并 `z.infer`；预处理里先 `structuredClone` 或用 `z.record(z.string(), z.unknown())` 解析后再展开。
- 置信度：高。

### [RTE-18] P3 · 规范 · 路由直接访问 `db` 并使用 `SELECT *`

- 位置：`src/Routes/Media.ts:4-7`、`:52`
- 证据：`db.select().from(media).where(eq(media.id, id)).get()`；路由层 import `@/DB/Client` 与 `@/DB/Schema`。`row` 无文件时被整行 `c.json(row)` 返回。
- 分析：违反「编排层不直接 `db.*`，经 `Services/*/*Repository.ts`」与「查询使用 `.select({ col })` 列投影」。整行返回意味着以后给 `media` 加列会自动暴露到响应。
- 建议：在 `QueryRepository` 增加 `getMediaById`（列投影），路由只做响应。
- 置信度：高。

### [RTE-19] P3 · 规范 · 若干错误响应绕开 `ApiError`，没有 `code` / `requestId`

- 位置：`src/App.ts:208-209`、`:222-223`；`src/Routes/Daemon.ts:178`、`:186`、`:246`；`src/Routes/Media.ts:48`、`:62`
- 证据：`c.json({ error: msg }, 409)`、`c.json({ error: "Media not found" }, 404)` 等。
- 分析：统一错误体是 `{ error, code, requestId, retryable }`（`ApiError.toJSON`），前端 `ApiErrorPayload` 和 `runErrorMessage` 依赖 `code`。这些响应缺 `code`，页面只能显示原文。`Daemon.ts:181-187` 的 `try/catch` 是顶层 handler 的合法例外，但仍应抛 `BadRequestError`。
- 建议：改为抛 `NotFoundError` / `ConflictError` / `AuthError` / `BadRequestError`。
- 置信度：高。

### [RTE-20] P3 · Bug · 删除回答时先取消按需判读任务，再检查是否允许删除

- 位置：`src/Routes/QueryHistory.ts:44-49`
- 证据：

```ts
cancelTask(explainTaskId(queryId, "unread"));
cancelTask(explainTaskId(queryId, "missing"));
deleteQuery(queryId);   // 回答或追问在运行时抛 ConflictError
```

- 分析：回答仍在运行时，`deleteQuery` 抛 409 拒绝删除，但按需判读任务已经被取消，用户看到「删除被拒」，判读却中断了。`deleteQuery`（`HistoryRepository.ts:77-85`）只检查 `queryId` 和追问 ID，不看 `explain:` 任务，所以只有它先取消才能成功。
- 建议：把取消放进 `deleteQuery` 的检查通过之后，或让 `deleteQuery` 接受一个「先取消判读」的步骤并在 409 时不执行。
- 置信度：高。

### [RTE-21] P3 · 文档/安全 · 遥测 `track` 接受任意事件名与属性，文档声称有白名单

- 位置：`src/Routes/Telemetry.ts:41-43`；`src/Types/Telemetry.ts:58-66`；`docs/api-endpoints.md` 遥测一节
- 证据：`for (const event of body.events) track(event.event, event.properties);`，`eventNameSchema` 只是正则 `^[a-z][a-z0-9_]{2,63}$`，`Mixpanel.push` 只校验形状。
- 分析：任何能访问本机端口的调用方都可以发出服务端自己拥有的事件名（如 `papers_ingested`、`feedback_submitted`、`mcp_tool_called`），属性键可覆盖 `...this.options.common` 里的公共字段（`token` 与 `distinct_id` 在其后，不受影响）。文档说「仅含白名单静态字段与路由模板」，实际靠发送方自律。对隐私承诺而言，这是文档与行为不符。
- 建议：路由里对 `event` 用 `z.enum([...])`（页面事件的固定集合 `page_viewed`、`ui_clicked`、`error_shown`、`export_completed`、`export_failed`、`mcp_tool_called`），属性键同样限定。
- 置信度：中。

### [RTE-22] P3 · 规范 · 数据 schema 上使用 `.default()`（#36）

- 位置：`src/Types/Retrieval.ts:53`、`:55`（`normalizedPaperSchema`）；`src/Types/Domain.ts:261`、`:304`
- 证据：`landingPageUrl: z.string().nullable().default(null)`、`publisherDomain: … .default(null)`、`ingredientGroups: z.array(…).default([])`、`productTypes: z.array(z.string()).default([])`。
- 分析：这四个是代码构造的数据对象，不是外部输入。`normalizedPaperSchema.parse(...)` 的调用方（`References.ts:73`、`:113`、`Reextraction.ts:249`）可以省略字段，不会被 tsc 提醒。`Domain.ts` 的两个字段可能是为读取旧快照而留的，`git log -S` 显示它们随 `4bfab9cb` 一起加入，未能确认。其它 `.default()`（请求体、配置、LLM 输出、Zotero 响应、遥测状态文件）都是输入 schema，属于合理使用。
- 建议：确认 `Domain.ts` 两处是否为兼容已存储快照；是则加注释说明，否则去掉。`normalizedPaperSchema` 的两个字段让所有构造点显式填写。
- 置信度：低。还需核对已持久化的 DR 检查点与事件日志里是否存在没有这两个字段的旧数据。

### [RTE-23] P3 · 规范 · Settings 路由内含业务逻辑与并行的连通性检查

- 位置：`src/Routes/Settings.ts:51-71`、`:185-268`、`:340-380`
- 证据：`checkUrl`、`withTimeout`、`wantsTarget` 在路由文件里；`/summary` 的 80 行拼装；`catch (err) { … (err as Error).message }`。healthcheck 对已保存的 embedding / reranker 配置用 `GET {baseUrl}/models`（`checkUrl`），对未保存的草稿则调用 `checkEmbeddingDraft` / `checkRerankerDraft`（发最小实时请求）。
- 分析：同一件事（embedding / reranker 是否可用）有两套实现，行为不同：不提供 `/models` 的重排服务会在已保存配置上被判为失败，而草稿路径会判为成功。`/summary` 里 `roles` 用 `Record<string, …>` 且按 `baseUrl` + 模型名匹配服务，两个服务共享同一主机时角色归属会错。三个端点（`/summary`、`/reset`、`/reload`）也没有写进文档（见 RTE-14）。
- 建议：把 healthcheck 编排与 `/summary` 下沉到 `Services/`，已保存配置也走同一个「最小实时请求」函数。
- 置信度：中。保存路径误判的实际表现取决于具体 reranker 服务是否实现 `/models`，未逐一核实。

## 已检查未发现问题的方面

- 动词约束：`src/Routes` 与 `App.ts` 中没有 `.put(` / `.patch(` / `.delete(`；CORS `allowMethods` 只有 GET / POST / OPTIONS。
- 路由挂载顺序：`/api/papers/citations` 先于 `/api/papers`，`/stats` 先于 `/:id`，`queryHistoryRoute` 在 `/:id` 之前挂载，`/groups` 不会被 `/:id` 吞掉。
- 长任务与 SSE：query、regenerate、followup、explain、upload、Zotero、reindex 都用 `startBackgroundTask` + `createObserverSseResponse`，断开只 `detachObserver`；SSE 统一走 `streamSSE`。各路由的取消、重连端点齐全。
- 媒体与 PDF 路径：Media 对 `rel` 做了 `..` 与 `isAbsolute` 检查；`Content-Disposition` 里的文件名来自库内 UUID 或固定字符串，没有用户可控文本；`.html` / `.svg` 以 `attachment` 返回。
- BrowserConnector 的 `/upload`、`/html` 是流式读取并按块计数，`Content-Length` 为 NaN 时也有兜底；配对、撤销、吊销权限矩阵与文档一致。
- 本机安全：Host、Origin、`Sec-Fetch-Site` 检查在所有路由之前；token 比较用 `timingSafeEqual`。
- 取消信号：Domain、Settings（models、test-model、healthcheck）、`/references`、`/search/*`、`/ingest` 都向服务传了 `c.req.raw.signal`。
- Types 里的 `.default()` 绝大多数用在请求体、配置、LLM 输出、外部响应与状态文件，属于输入 schema，符合 #36。
- 没有发现 `any`、`@ts-ignore`、`as unknown as`、`JSON.parse(...) as T`、空 `catch`、`../../` 导入；`eslint src/Routes src/App.ts src/Types` 无输出。
- `GET /api/feedback`、`POST /api/feedback` 的 404 / 422 行为与文档一致；`/api/local-models` 与文档一致。
