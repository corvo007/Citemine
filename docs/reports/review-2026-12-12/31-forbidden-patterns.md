# 全仓禁止模式扫描（横切）审查报告

范围：`src/`、`frontend/src/`、`desktop/src/`，排除 `*.test.*` 与 `node_modules`（共 759 个源文件）。基线：main，HEAD `76380914`。
方法：本环境没有 `rg`，改用 `grep -E` 与 python 脚本做全量扫描（`catch` 块逐个提取块体判断），再逐个打开命中处核对上下文。同类违规按「类」合并，位置全部列出。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 1 |
| P2 | 13 |
| P3 | 10 |

整体评价：`any`、`@ts-ignore`、`as any`、`JSON.parse(...) as T`、跨目录 `../../` 在生产源码里已清零，`withRetry` 的 `shouldRetry` 与 `Promise.allSettled` 之后的 AbortError 重抛也基本到位。问题集中在三处：外部数据入口的类型断言（CLI、前端 SSE、LLM usage），Route 与 CLI 里手写校验，以及 600 行上限被 `WriterReview.ts` 等文件突破。另有 1 个确凿的功能 bug：上传接口对 `.PDF` 扩展名大小写敏感，与前端不一致。

---

## 发现

### [X1-01] P1 · A Bug · 上传接口只认小写 `.pdf`，前端却放行 `.PDF`，大写扩展名被静默丢弃
- 位置：`src/Routes/Papers.ts:495-499`（后端过滤）；`frontend/src/Pages/Papers/usePaperUpload.ts:130`（前端过滤）
- 证据：
  ```ts
  // Papers.ts:495
  for (const entry of allEntries) {
    if (typeof entry !== "string" && "name" in entry && entry.name.endsWith(".pdf")) {
      files.push(entry as File);
  // usePaperUpload.ts:130
  const pdfFiles = files.filter((file) => file.name.toLowerCase().endsWith(".pdf"));
  ```
- 分析：前端用 `toLowerCase()` 判断后把 `Paper.PDF` 发给后端，后端用区分大小写的 `endsWith(".pdf")` 丢弃它，也不告知。触发路径：用户在论文库页选择 `X.PDF`（Windows 与部分出版商下载文件常见）。全部为大写时后端返回 400 "No PDF files uploaded"，前端已提示"正在上传 N 个"；一部分为大写时这部分文件静默消失，上传结果的总数与所选数量对不上。CLI（`src/CLI/Papers.ts:105-110`）不做扩展名过滤，所以 CLI 与 UI 的行为也不一致。
- 建议：后端改为 `entry.name.toLowerCase().endsWith(".pdf")`，并对被丢弃的文件在 SSE 结果里报告。更稳妥的是校验文件头 `%PDF-`，不依赖扩展名。顺带去掉冗余的 `entry as File`（`typeof entry !== "string"` 已把类型收窄为 `File`）。
- 置信度：高

### [X1-02] P2 · A Bug / C 规范 · `readCustomDataDir` 的 `catch { return null }` 在指针文件异常时静默回落到默认数据目录
- 位置：`src/Lib/Paths.ts:119-130`，调用方 `Paths.ts:256`（`resolveConfiguredDataDir`）、`Paths.ts:275`（`resolveDataDir`，进程内缓存）
- 证据：
  ```ts
  try {
    const parsed = dataDirPointerSchema.safeParse(JSON.parse(readFileSync(pointer, "utf8")));
    if (!parsed.success) return null;
    const trimmed = parsed.data.dataDir.trim();
    if (trimmed.length === 0 || !isAbsolute(trimmed)) return null;
    return resolve(trimmed);
  } catch {
    return null;
  }
  ```
- 分析：`data-dir.json` 存在但读取失败（权限、JSON 损坏、schema 不符、相对路径）时，四条路径都不记录任何信息就回落到 `defaultDataDir()`。用户把数据目录切到自定义位置后，一旦指针读不出，守护进程会在默认目录建一个空库并播种默认设置，用户看到的是"论文库全空、设置被重置"，日志里没有线索。`writeFileAtomicSync` 降低了损坏概率，但读取失败（例如杀毒软件占用、权限）仍可能触发。违反"禁止 `catch { return defaultValue }`、降级必须 warn"，且后果是数据"消失"。
- 建议：指针文件存在却无法解析时至少 `process.stderr.write` 一条警告（`Paths.ts` 位于 Logger 之下，不能引用 Logger）。更好的做法是 fail fast：指针存在但无效时让启动报错，而不是静默换目录。
- 置信度：高（代码路径确凿；触发概率低）

### [X1-03] P2 · A Bug（资源泄漏）· 并发扩容用的 `setInterval` 没有放进 `try/finally`
- 位置：`src/Services/Ingestion/AcquisitionPipeline.ts:87-126`；同模式 `src/Services/Ingestion/IngestionPipeline.ts:112-165`
- 证据：
  ```ts
  const downloadStallDetector = setInterval(() => { ... }, 5_000);   // :87，未 unref
  const toAcquire = onSkipped != null && config.fresh !== true
      ? papers.filter((paper) => !reuseIndexedWork(paper, libraryId, config, stats, onSkipped))  // 同步 DB 查询
      : papers;
  await pMap(toAcquire, async (paper) => { try {...} catch {...} finally { config.onSettled?.(paper); } }, {...});
  clearInterval(downloadStallDetector);   // :126，仅正常路径到达
  ```
- 分析：`setInterval` 之后、`clearInterval` 之前有两类可能抛错的代码。其一是 `reuseIndexedWork`（同步 `findExistingWork`、`getWorkFileLocation`，出现 SQLITE_BUSY 等就会抛）。其二是 `pMap` 的 `stopOnError:false` 会在结束时把回调里漏出来的异常合并为 `AggregateError` 抛出（例如 `catch` 块里的 `onFallback`、`finally` 里的 `onSettled` 抛错）。这两种情况下 `clearInterval` 都不会执行，定时器每 5 秒触发一次且没有 `unref`，直到进程退出。守护进程长期运行，每次出错泄漏一个定时器，并持有 `downloadSem` 与 `config` 闭包。`IngestionPipeline` 同模式，但其回调内部 `try/catch` 更完整，概率更低。
- 建议：用 `try { ... } finally { clearInterval(...) }` 包住从创建到 `pMap` 结束的整段。
- 置信度：中（需要异常真实发生；代码结构上确凿）

### [X1-04] P2 · C 规范 · 前端对 SSE 与 HTTP 响应的类型断言绕过校验
- 位置：`frontend/src/Stores/QueryStore.ts:95`；`frontend/src/Pages/FollowUp/Turn.ts:110`；`frontend/src/Lib/Api/Client.ts:119-120`；后端侧同类：`src/Lib/Server/DaemonClient.ts:373-375`
- 证据：
  ```ts
  // QueryStore.ts:95
  return { ...state, evidence: upsertEvidence(state.evidence, data as unknown as EvidenceEvent) };
  // Turn.ts:110
  const item = citedEvidence(data as unknown as FollowUpEvidence);
  // Client.ts:120
  return (await response.json()) as T;
  ```
- 分析：同一个 `QueryStore.ts` 里对 `evidence_concepts`、`evidence_rationale` 已经用 Zod `safeParse`（第 97 行、其后各事件），唯独 `evidence` 事件用 `as unknown as` 强转。`src/Types` 里已有 `sseEvidenceEventSchema`（`Types/Query`）与 `followUpEvidenceSchema`（`Types/FollowUp.ts:40`），前端可直接 `safeParse`。回放旧运行（旧版本落库的事件缺字段）时，强转后的对象在渲染里读到 `undefined` 才会抛 TypeError。`apiFetch<T>` 返回 `(await response.json()) as T`，共 67 处调用没有任何运行时校验。后者可能是"信任自家后端"的有意选择，仓库文档里没有找到相关记录，所以此处只报告而不判定对错。
- 建议：先把两处 `as unknown as` 改成已有 schema 的 `safeParse`，失败时走与其他事件一致的丢弃与日志路径。`apiFetch` 的 `as T` 若是有意设计，请在 `docs/architecture.md` 记一笔。
- 置信度：中

### [X1-05] P2 · C 规范 / D 原则 · `extractStats` 用 `as unknown as AgentLoopStats` 直接断言，且 `AgentLoopStats` 是与 Zod schema 平行的手写 interface
- 位置：`src/Services/Query/DeepResearch/DrEventRepository.ts:288-292`；`src/Services/Query/DeepResearch/AgentLoopTypes.ts:81-96`；对照 schema `DrEventRepository.ts:15-27`（`drCumulativeStatsSchema`）
- 证据：
  ```ts
  function extractStats(data: unknown): AgentLoopStats | null {
    const record = getRecord(data);
    const stats = getRecord(record?.["stats"]);
    if (stats == null) return null;
    return stats as unknown as AgentLoopStats;
  }
  ```
- 分析：`addCumulativeStats` 对 `stats.steps` 等字段做算术累加后落库。当前 15 处 `dr_agent_done` 发射点都传完整的 `result.stats`，所以今天不会触发。若有一个发射点漏字段，累计值变 `NaN`，`JSON.stringify` 写成 `null`，之后恢复运行时 `storedStatsEventSchema.parse` 因 `z.number()` 拒绝 `null` 而抛错，整个 DR 恢复流程中断。这是第一原则 "Zod 是唯一类型来源" 的典型违反：同一个形状有 interface 与 schema 两份。
- 建议：为 `AgentLoopStats` 建 Zod schema，`z.infer` 出类型，`extractStats` 用 `safeParse`，失败时 warn 并跳过累计。
- 置信度：中（当前无触发路径）

### [X1-06] P2 · C 规范 · CLI 把整个设置与 SSE 载荷当 `Record<string, unknown>` 处理，并用大量 `as` 断言
- 位置：
  - `src/CLI/Settings.ts:74-79, 83, 90, 129-134, 247, 281, 286, 335, 343, 350`（该文件共 61 处 `as`）
  - SSE 处理器 `data as { ... }` 约 40 处：`src/CLI/DeepResearch.ts:51,163-277`、`src/CLI/Search.ts:80-142`、`src/CLI/Reindex.ts:54-109`、`src/CLI/Papers.ts:121,140`、`src/CLI/Zotero.ts:72-189`
  - `src/CLI.ts:167-168`
- 证据：
  ```ts
  const s = await daemonFetch<Record<string, unknown>>("/api/settings");
  const merged = JSON.parse(JSON.stringify(s.onlineSearch ?? {})) as Record<string, unknown>;
  ...
  `... T1≥${(jq?.tierThresholds as Record<string, unknown>)?.tier1MinIf} ...`
  // CLI.ts:167
  const body = JSON.parse(err.body) as Record<string, unknown>;
  die(((body.error ?? body.message) as string) ?? err.message);
  ```
- 分析：`SettingsResponse` / `RuntimeSettings`（`src/Types`）已存在，`daemonFetch<RuntimeSettings>` 就能得到真实类型，目前却逐层强转。`CLI.ts:168` 的 `(x as string) ?? y` 里 `??` 对已断言为 `string` 的值永远不会触发；如果 `body.error` 是对象，`die` 会打印 `[object Object]`。`JSON.parse(JSON.stringify(x))` 是 `structuredClone` 的手写版。
- 建议：`daemonFetch<SettingsResponse>`；SSE 载荷用 `src/Types/Sse.ts` / 各事件 schema 做 `safeParse`；`CLI.ts:167` 用 `ApiErrorPayload` 对应的 schema；深拷贝用 `structuredClone`。
- 置信度：高

### [X1-07] P2 · C 规范 · Route 里手写查询参数校验、Route 文件内定义 schema，且 `/pair` 把所有异常转成 403
- 位置：
  - 手写校验：`src/Routes/Papers.ts:76-93, 115, 137-139, 179-180, 221, 258`；`src/Routes/Queries.ts:468`
  - Route 内 schema：`src/Routes/BrowserConnector.ts:76, 102, 112-121, 126, 132`；`src/Routes/Papers.ts:452-456`；`src/Routes/Media.ts:12-14`
  - `src/Routes/BrowserConnector.ts:76-82`
- 证据：
  ```ts
  // Papers.ts:78
  const limit = Math.min(Math.max(Number(rawLimit ?? "50") || 50, 1), PAPER_LIST_MAX_LIMIT);
  const sortBy = sortByRaw === "addedAt" || sortByRaw === "title" || ... ? sortByRaw : "addedAt";
  // BrowserConnector.ts:76
  const { code } = z.object({ code: z.string().max(100) }).parse(await c.req.json());
  try { return c.json(pairConnector(...)); } catch { throw new HTTPException(403, { message: "Pairing code incorrect or expired" }); }
  ```
- 分析：CLAUDE.md 要求 "Zod 验证一切：`zValidator(...)`，handler 里零手动校验" 与 "Route 文件内不重新定义 schema（应引用 `Types/`）"。`GET /api/papers` 手写的 `sortBy` 枚举与前端 `PaperSortBy` 类型各写一份，非法 `sortBy` 被静默当作 `addedAt`，非法 `limit` 被静默当作 50，而不是返回 422。`/pair` 的 `catch {}` 把 `pairConnector` 里的任何异常（包括代码错误）都变成 "Pairing code incorrect"，且不记日志。
- 建议：为这些端点在 `Types/` 建 query / json schema 并用 `zValidator("query", ...)`；`/pair` 只捕获预期的"码错误"错误类型，其余重抛。
- 置信度：高

### [X1-08] P2 · D 教训 #41/#42 · DR 上下文压缩的输入被手写截断（assistant 500、tool 800、user 300 字符）
- 位置：`src/Services/Query/DeepResearch/ContextCompression.ts:346-361`（`serializeTurns`），对照预算保护 `:246-261`
- 证据：
  ```ts
  parts.push(`ASSISTANT${toolHint}: ${m.content.slice(0, 500)}`);
  parts.push(`TOOL(${m.name}): ${m.content.slice(0, 800)}`);
  parts.push(`USER: ${m.content.slice(0, 300)}`);
  ```
- 分析：教训 #41 "用户或 LLM 消费的内容不截断"，#42 "token 预算确实不够，用 LLM compaction 而非手写规则丢信息"。这里的摘要器本身就是 LLM，但喂给它的输入先被截成一小段。工具返回（`search_library` 的证据块、`read_paper` 正文）截到 800 字符，证据 ID 与关键数值多半落在被丢弃的部分，摘要之后再也无法恢复。`docs/plans/2026-04-27-context-compaction-redesign.md` 第 426-428 行把这些上限记为有意决定（估算 20 turns 约 10K token），但其后又加入了 `summarizerCtx` 上下文窗口保护（`:248-261`，超限时按 turn 从头部丢弃），预算已经有了按窗口的保护，逐消息截断变成多余的第二层。
- 建议：删除逐消息 `slice`，只保留 `summarizerCtx` 的整轮丢弃保护；若仍需上限，改为按窗口比例而不是固定字符数。这是对已文档化决定的复核建议，可不立即改。
- 置信度：中

### [X1-09] P2 · C 规范 · 超过 600 行的源文件（14 个），其中多个未在大文件清理文档里登记
- 位置与行数（`wc -l`，生产代码）：

  | 文件 | 行数 | 在 `2026-11-17-large-file-cleanup.md` §6.4 登记为"不拆"？ |
  | --- | --- | --- |
  | `src/Services/Query/DeepResearch/WriterReview.ts` | 1127 | 否（11-21 拆分时为 523 行，之后翻倍） |
  | `src/Services/Query/QueryExecutor.ts` | 922 | 是（写 881） |
  | `src/Lib/Mcp/Setup.ts` | 834 | 否（12-07 新增） |
  | `src/Providers/OCR/LocalExtractor.ts` | 829 | 是（写 799） |
  | `src/Services/Query/DeepResearch/AgentLoop.ts` | 800 | 是（写 767） |
  | `frontend/src/Lib/I18n/Resources.ts` | 799 | 否（480 → 799） |
  | `frontend/src/Features/Onboarding/StepModels.tsx` | 704 | 否（12-07 新增） |
  | `frontend/src/Pages/SearchPage.tsx` | 681 | 是（写 650） |
  | `src/Types/DeepResearch.ts` | 678 | 文档称"没有评估过" |
  | `src/Routes/Papers.ts` | 647 | 是（写 601） |
  | `src/Lib/Pipeline/Tracer.ts` | 626 | 否 |
  | `frontend/src/Pages/DrPage.tsx` | 622 | 是 |
  | `frontend/src/Pages/SettingsPage.tsx` | 616 | 否 |
  | `src/Routes/Queries.ts` | 607 | 否 |

- 分析：已登记的 6 个文件仍在持续增长（`QueryExecutor.ts` 881 → 922，`Papers.ts` 601 → 647）。`WriterReview.ts` 增长最快，内部已有 `runReviewer`（`:102`）、`planRevision`（`:546`）、`reviseSectionsParallel`（`:731`，约 290 行）、`runTargetedRevision`（`:1019`）等相对独立的阶段，还有 `buildCodeOnlySectionTasks`、`synthesizeFallbackPlan`、`tryExtractPlanJsonFromText` 等不含 I/O 的函数，按"纯函数属于 `Lib/`"也应迁出。`Setup.ts` 里的 TOML/JSONC 条目提取与合并同样是纯函数。
- 建议：先拆 `WriterReview.ts`（按阶段分文件，纯函数进 `Lib/Report/`）与 `Mcp/Setup.ts`；其余在文档 §6.4 补登记并写明理由。
- 置信度：高

### [X1-10] P2 · D 原则 8 · DR 工具的 15 分钟步骤超时只放弃等待，不取消工具本身
- 位置：`src/Services/Query/DeepResearch/AgentLoop.ts:609-632`
- 证据：
  ```ts
  const stepTimeout = new Promise<"timeout">((resolve) => {
    stepTimer = setTimeout(() => { stepTimer = undefined; resolve("timeout"); }, STEP_TIMEOUT_MS);
    ctx.signal?.addEventListener("abort", clearStepTimer, { once: true });
  });
  const outcome = await Promise.race([executeTool(call, ctx), stepTimeout]);
  ```
- 分析：超时后循环向模型返回 "timed out" 错误并进入下一步，但 `executeTool` 仍在后台运行，它用的是整个运行的 `ctx.signal`，没有"本步骤"自己的 `AbortController`。`ingest_papers`、`search_online` 这类带写入副作用的工具会继续写库、继续占用并发配额，与后续步骤并行。模型收到"超时"后可能重试同一调用，造成同一批论文并发入库。
- 建议：每个工具调用建一个 `AbortController`，用 `AbortSignal.any([ctx.signal, stepAc.signal])` 传给 `executeTool`，超时时 `stepAc.abort()`。
- 置信度：中（需要工具真的挂满 15 分钟才触发）

### [X1-11] P2 · B 性能 · 上传路由先整体解析 multipart 再检查大小，且未设请求体上限
- 位置：`src/Routes/Papers.ts:487`（`await c.req.formData()`），大小检查在 `:507-512`，保存在 `:517-524`
- 证据：`grep bodyLimit|maxBody` 在 `src/` 内无命中；`MAX_FILE_SIZE = 100 MB`、最多 50 个文件，均在 `formData()` 解析之后才检查。
- 分析：`formData()` 会把整个请求体读入内存。50 个 100 MB 的文件即 5 GB，守护进程在检查之前就已吃满内存。仅监听 127.0.0.1 并有鉴权，风险被限制在本机误操作与前端 bug 上，所以不到 P1。
- 建议：对该路由加 Hono `bodyLimit`（例如总量 2 GB 或按文件数 × 单文件上限），在解析前拒绝。
- 置信度：中

### [X1-12] P2 · D 教训 #5/#41 · 写作者的试验索引取 `linkedPublications.slice(0, 8)`，没有沿用 `ClinicalTrialsFormat` 已有的"RESULT 类型优先"排序
- 位置：`src/Services/Query/DeepResearch/WriterSectionShared.ts:55-65`；数据来源 `src/Services/Query/DeepResearch/DomainEvidenceStore.ts:352-353`；对照 `src/Providers/Domain/ClinicalTrialsFormat.ts:324-336`
- 证据：
  ```ts
  // WriterSectionShared.ts:57
  const linked = (item.linkedPublications ?? []).slice(0, 8).map(...)
  // ClinicalTrialsFormat.ts:326-330 的注释
  // CT.gov records can contain many BACKGROUND references before the reports that matter ...
  // always spend the bounded display budget on RESULT publications first
  ```
- 分析：`ClinicalTrialsFormat` 已经针对"BACKGROUND 在前、RESULT 在后"调整过顺序，写作者索引仍按 API 原序截 8 条。背景文献很多的试验会把"主要结果论文"截掉，写作者因此找不到应当引用的结果论文，同一风险在两处各有一份实现。我只看到 `DomainEvidenceStore.ts:353` 的 `map`，没有核对上游是否已排序。
- 建议：把"结果论文优先"的排序抽成 `Lib/` 里的一个函数，两处共用；`citation.slice(0,160)` 同理核对是否必要。
- 置信度：低（需核对 `DomainEvidenceStore` 的构造是否已按类型排序）

### [X1-13] P2 · C 规范 · `as unknown as Record<string, unknown>` 绕过类型读取 LLM 的 usage 扩展字段
- 位置：`src/Providers/LLM/OpenAI.ts:39-45, 100, 142, 205`；`src/Providers/Embedding/VLLMMessages.ts:20-24, 129-131`；（同类）`src/Lib/HttpClient.ts:184`
- 证据：
  ```ts
  parseUsage(chunk.usage as unknown as Record<string, unknown>, chunk.usage.prompt_tokens, chunk.usage.completion_tokens)
  ...
  const details = raw.prompt_tokens_details as Record<string, number> | undefined;
  // VLLMMessages.ts:129
  const raw = parsed as unknown as Record<string, unknown>;
  const usage = raw.usage as Record<string, number> | undefined;
  ```
- 分析：`vllmEmbeddingResponseSchema`（`VLLMMessages.ts:20-24`）是 `.passthrough()`，本可以把 `usage` 作为可选字段声明出来，现在却把已解析对象强转成 `Record` 再强转字段。OpenAI 一侧的 `prompt_cache_hit_tokens` 是 DeepSeek 的扩展字段，同样适合 Zod 的 `.optional()` schema。三处调用重复同一强转。值如果是字符串，`usage?.prompt_tokens ?? ...` 不会报错，会把字符串当数字相加。
- 建议：给 usage 写一个小的 Zod schema（`prompt_tokens_details`、`prompt_cache_hit_tokens`、`prompt_cache_miss_tokens` 全可选），`parseUsage` 接收其类型；`VLLMMessages` 直接把 `usage` 加进 response schema。
- 置信度：高

### [X1-14] P2 · A Bug / D 原则 8 · GLM-OCR 与 PaddleOCR 的图片下载没有取消信号，且逐张串行
- 位置：`src/Providers/OCR/GlmOcr.ts:90-98, 190-210`；`src/Providers/OCR/PaddleOCR.ts:191-225`
- 证据：
  ```ts
  // GlmOcr.ts:93
  const localPath = await downloadImage(url, mediaDir, 0, i);      // 无 signal，for 循环串行
  // GlmOcr.ts:196
  await withRetry(async () => { const resp = await http.fetch(url, { timeout: 15_000 }); ... },
    { label: ..., attempts: 2, baseDelayMs: 1000 });                // 无 signal
  // PaddleOCR.ts:191
  async function saveImages(imageMap, mediaDir, pageNum)            // 签名里没有 signal
  ```
- 分析：用户取消查询后，该论文正在做的 OCR 会继续把所有图片串行下载完。每张最多 2 次 × 15 秒，图多的论文可拖几分钟，期间占用 OCR 并发槽，取消结果出不来（`withRetry` 已有 `signal` 选项，但这里没有传）。同一文件里其他调用（`withRetry(() => callGlmOcr(..., signal), { signal ... })`）是传了的，可见是漏传。串行也是性能问题：独立图片没有理由排队。
- 建议：`downloadImage` 与 `saveImages` 增加 `signal` 并传给 `http.fetch` 与 `withRetry`；用 `pMap`（并发 4）并发下载；失败仍按现状 warn 后跳过，但 `AbortError` 必须重抛。
- 置信度：高

### [X1-15] P3 · C 规范 · 空 `catch` / `catch { return default }` 且不记录日志（按类列出，其余已核对为合规）
扫描共 413 个 `catch` 块，提取块体后人工判断。以下为违反"降级必须 warn"的位置：

| 位置 | 吞掉了什么 | 备注 |
| --- | --- | --- |
| `src/Lib/Pipeline/TaskRegistry.ts:104, 131` | 观察者 `observer(event)` / `observer("done")` 抛错 | 注释写"will be cleaned up on SSE close"，但此处不清理，也不记录 |
| `src/Services/Ingestion/EmbeddingProvenance.ts:19-27` | `identity_json` 损坏或指纹不匹配，返回 `null` | 后果是向量检索被判不兼容，提示"missing or unverified"，没有记录真实原因 |
| `src/Services/Query/DeepResearch/ToolSpecs.ts:300-307` | `getSettings()` 抛错，返回 `null` | `null` 被解释为"所有来源可用"，设置损坏时给模型的工具说明变成错的 |
| `src/Services/Query/DeepResearch/WriterReview.ts:417, 694` | 修订计划的 JSON 提取失败与 `resolveAndMergePlannerTasks` 抛出的校验错误 | 其后的 warn 只写 `result.reason`，不带被吞掉的错误文本 |
| `src/Services/Query/QueryExecutor.ts:686-690` | `works.sources` JSON 损坏 | 静默跳过 |
| `src/Routes/BrowserConnector.ts:77-81` | `pairConnector` 的任何异常转为 403 | 见 X1-07 |
| `src/Server.ts:492, 499` | 关机时 `sqlite.close()`、删除 port 文件失败 | 此处日志已 flush，可改 `process.stderr.write` |
| `src/CLI/DeepResearch.ts:60, 242`、`src/CLI/Abort.ts:19` | 自动回复 `ask_user` 与取消请求失败 | 回复失败时 DR 会等满 5 分钟超时才继续 |
| `frontend/src/Pages/SearchPage.tsx:258`、`frontend/src/Pages/DrPage.tsx:233` | `api.getQuery` 失败 | 此前已 `setQuestion("")`（SearchPage `:238`），失败后页面标题为空且无提示 |

已核对为合规或可接受：`new URL()` 解析失败返回 `null`/`false` 的纯校验（`Types/Settings.ts:350`、`Providers/Domain/Jrct.ts`、`Pmda.ts` 等）、写明理由的 localStorage 隐私模式回落（前端 8 处）、`FullText/ApiExtractor.ts` 返回 `Result` 且先 `throwIfAborted`、`Routes/Settings.ts:68`（HTTP handler）、`Lib/Mcp/ConfigFile.ts` 中带理由的忽略。
- 建议：给上表前 6 项补一行 `log.warn`（`Paths`/`Server` 用 stderr）。
- 置信度：高

### [X1-16] P3 · C 规范 · 无追踪条目的 TODO
- 位置：`src/Services/Query/DeepResearch/PaperTools.ts:161`
- 证据：`// TODO: doi??title key collides when two no-DOI papers share the same title (low freq, max 3 per call)`
- 分析：全仓只有这一条 `TODO`（`FIXME`/`XXX`/`HACK` 为零）。在根 `CLAUDE.md` 的"计划状态追踪"与 `docs/plans/` 里检索 `doi??title` 无匹配，不满足"代码 TODO 必须有对应追踪条目"。该 TODO 引入于 2026-05-12（`eb51eca5`）。实际影响：`candidateIdMap` 用 `p.doi ?? p.title` 做键，冲突或 DOI 在入库时被规范化后，`[cid ?? "?"]`（`:217`、`:226`）显示 `?` 或错的候选 ID。
- 建议：修复不到 10 分钟：让 `ingestPapers` 的结果带回候选 ID（或按数组下标关联）。否则按纪律写进追踪文档。
- 置信度：高

### [X1-17] P3 · C 规范 · 文件级 `eslint-disable no-non-null-assertion`（17 个文件）使该规则对整文件失效
- 位置：文件首行 `/* eslint-disable @typescript-eslint/no-non-null-assertion */`：`src/Services/Query/DeepResearch/{Writer,WriterSections,WriterOutline,WriterBoxes,WriterReview,WriterSectionShared}.ts`、`src/Lib/Report/{Assembly,SourceClaims,SectionProse}.ts`、`src/Providers/OCR/{PostProcessor,TextAssembler,ParaSplit,TableRunSplit,DetectionText,BlockLabels,TableBandRepair,TableStructure}.ts`；另有行级禁用 9 处（`EmbeddingWriter.ts:140,446`、`MinerU.ts:323,326`、`GlmOcr.ts:88`、`MarkdownToRegions.ts:316`、`Tools.ts:218`、`MCP/Format.ts:132`、`ElsevierXml.ts:236`）
- 分析：`eslint.config.ts:26,57` 把该规则设为 `error`。其中 8 个文件的禁用没有理由，这些文件里 `!` 的实际用量很少（脚本粗估 `WriterSections.ts` 约 2 处、`Writer.ts` 约 4 处），整文件禁用让之后新增的 `!` 全部免检。部分 `!` 的前提不显然，例如 `WriterReview.ts:371,396,465` 的 `sections[idx]!.title`：`expectedTitles[idx] ?? sections[idx]!.title`，越界时才会取后者，此时 `!` 恰好会抛 TypeError。我没有逐个追溯这些下标的来源。
- 建议：改成行级禁用并写理由，或用显式 `if (x == null) throw` 取代。
- 置信度：中

### [X1-18] P3 · C 规范 · 手写 interface 与 Zod schema 重复或漂移
- 位置与对照：
  - `src/Providers/Clients/SemanticScholarWaf.ts:67-71` 的 `WafInputs` 与 `SemanticScholarWeb.ts:19-25` 的 `wafInputsSchema`；`SemanticScholarWeb.ts:179` 再用 `as WafInputs` 强转
  - `frontend/src/Components/TrialFacts.tsx:37-55` 的 `TrialAnalysis`、`TrialAeGroup` 与 `src/Types/Domain.ts:57,108` 的同名 schema；字段已漂移：前端用 `method`，后端是 `statisticalMethod`；前端的 `TrialAeGroup` 没有 `id`
  - `frontend/src/Lib/Platform.ts:22` 的 `DesktopUpdateState` 与 `desktop/src/updater.ts:15-24` 的 `desktopUpdateStateSchema`
  - `src/Types/Api.ts` 里 15 个只有 interface 没有 schema 的响应类型（`RecentQuery`、`PaperChunk`、`LibrarySummary`、`HealthResult` 等）；`Routes/QueryHistory.ts:76`、`Routes/Papers.ts:417` 靠类型标注而非 `parse` 保证形状
- 分析：前两处是真实重复，修改任一方不会让另一方的编译失败。`TrialFacts.tsx` 本身用 `asRecord`+`text()`/`num()` 宽松读取（对旧快照合理），但可以只让类型取自 `@/Types/Domain` 以免漂移。`Types/Api.ts` 的响应类型是出站数据，不属于输入校验，只是与"Zod 是唯一类型来源"不一致，记为 P3。
- 建议：`WafInputs = z.infer<typeof wafInputsSchema>`（schema 移到 `SemanticScholarWaf.ts` 或 `Types/`）；前端 `TrialFacts` 直接引用后端类型。
- 置信度：高

### [X1-19] P3 · C 规范 · 其余不必要或有风险的 `as` 断言
- 位置：
  - `src/Providers/LLM/Gemini.ts:151-157, 180-181`：SDK 的 `Part` 接口含 `thoughtSignature`（`node_modules/@google/genai/dist/genai.d.ts:8380`），`GenerateContentResponseUsageMetadata` 含 `cachedContentTokenCount`（`:4551`），两处 `as Record<string, unknown>` 与 `as Part` 都不必要，还会让 SDK 升级后的类型变化无声消失
  - `src/Providers/Search/ArXiv.ts:82-123`：fast-xml-parser 的输出逐层 `as Record<string, unknown>`（7 处），可用一个 Zod schema 解析整份 feed
  - `src/Providers/FullText/{PublisherXml,JatsXml,ElsevierXml}.ts`：XML 节点遍历共约 60 处 `as`，`PONode = Record<string, unknown>` 作为通用节点类型可以接受，但节点形状已知的位置可以收紧
  - `src/Services/Ingestion/ReindexPipeline.ts:119, 325`：`.all(...) as BatchRow[]`；该文件在 `:92-96` 已用 `sqlite.prepare<[number], BatchRow>` 的泛型，`:325` 的 `prepare<string[], BatchRow>` 之后再 `as` 是多余的
  - `src/Lib/Models/LlmToolArgs.ts:54`：`value as Record<string, unknown>` 之前已判断 `typeof value === "object"`，未排除 `null`（上文 `:46` 有 `Array.isArray` 分支，`null` 是否已提前返回需要核对）
- 建议：逐个去掉；`ArXiv.ts` 作为 Principle 13 的示例做 Zod 化。
- 置信度：中

### [X1-20] P3 · A Bug / C 规范 · 手写的"可取消等待"没有移除监听器，且用普通 `Error` 表示取消
- 位置：
  - `src/Services/Query/DeepResearch/AgentLoopSupport.ts:74-82`：自写 `setTimeout` + `addEventListener("abort", ...)`，定时器正常到期时不移除监听器；取消时 `reject(new Error("aborted"))`，`name` 不是 `AbortError`
  - `src/Services/Query/DeepResearch/UserInteraction.ts:40-48`：用户回复或超时后监听器不移除（`submitResponse` 只清定时器与 map）；取消时 `reject(new Error("Agent aborted while waiting..."))`
  - `src/Lib/Pipeline/RankedQuota.ts:35`：构造函数加监听器，`close()` 不移除
- 分析：这三处都挂在整次运行的长寿命 `signal` 上，每次重试或每次 `ask_user` 增加一个闭包，直到运行结束才释放，量级很小。更值得注意的是 `abortableSleep`（`Lib/Concurrency/Retry.ts:103-114`）已经正确实现了同一件事（到期移除监听器、`AbortError`），`AgentLoopSupport` 是第二份实现（原则 5）。调用方靠 `signal.aborted` 兜底判断取消，所以当前没有功能后果。
- 建议：`AgentLoopSupport` 改用 `abortableSleep`；`UserInteraction` 在 `submitResponse` / 超时里移除监听器。
- 置信度：高

### [X1-21] P3 · A Bug（低置信）· 桌面端对 `/shutdown/idle` 的结果处理不完整
- 位置：`desktop/src/main.ts:233-253`（`citemine:restart-app`）；`desktop/src/updater.ts:149-165`（`stopDaemonIfIdle`）
- 证据：
  ```ts
  // main.ts:240
  await fetch(`${windowOrigin}/shutdown/idle`, { method: "POST", signal: AbortSignal.timeout(2_500) });
  ...          // 不看响应状态，继续 app.relaunch(); app.exit(0)
  // updater.ts:157-164
  if (res.status === 409) return "busy";
  if (res.ok) { await waitForDaemonExit(origin); }
  return "stopped";
  } catch { return "stopped"; }
  ```
- 分析：`/shutdown/idle` 在有运行中任务时返回 409（`src/App.ts:207-211`）。`restart-app` 不看状态，409 时仍重启 App，守护进程若是独立进程则继续运行，重启后的窗口连上仍在跑的旧守护进程。该 IPC 用于切换数据目录后的重启（`d0bcf9a2`），数据目录切换要求守护进程重启才生效，此时就没有生效。`updater.ts` 的 `catch` 把"请求超时"也当成"已停止"，守护进程忙但响应慢时可能带着 DB 句柄进入安装。我没有读 `desktop/src/backend.ts` 确认守护进程是否为 Electron 的子进程，所以结论取决于它的生命周期。
- 建议：核对 `backend.ts`；`restart-app` 在 409 时返回"忙"给页面让用户重试；`updater` 区分"连接被拒（已退出）"与"超时"。
- 置信度：低

### [X1-22] P3 · D 教训 #41 · 其余无标记的截断
- 位置：
  - `src/Providers/Domain/ClinicalTrialsFormat.ts:100-101`：`conditions.slice(0, 6)`、`interventions.slice(0, 8)` 输出给模型的试验摘要，没有 "+N more" 标记（同文件 `:303-349` 的其他截断都有标记）
  - `src/Services/Query/DeepResearch/AgentLoopSupport.ts:100`：参数校验错误回显给模型的输入截到 300 字符，模型无法据此修正长参数
  - `src/Providers/Clients/SemanticScholar.ts:178, 287`、`src/Providers/Search/OpenAlex.ts:316`：对 API 批量上限（500/100）静默 `slice`，超出部分被丢弃而不是分批。当前调用方的数量均小于上限，所以不会触发
- 建议：为前两处补省略标记或取消截断；批量接口用分块循环代替 `slice`。
- 置信度：中

### [X1-23] P3 · B 性能 / C 规范 · 入库路径用 `db.select().from(works)` 取整行
- 位置：`src/Services/Ingestion/Ingestion.ts:71, 98, 313, 325`；`IngestionRepository.ts:108`；`Reextraction.ts:111`；`MetadataOnly.ts:19`
- 分析：CLAUDE.md "查询使用 `.select({ col })` 列投影"。`works` 行含 `abstract`、`acquisitionTrace`、`sources` 等较大的文本列，入库去重每篇论文至少读一次整行，而有的调用方只用 `id`/`embeddingStatus`（如 `Ingestion.ts:98,325` 取 `completed` 后只看是否为 `null` 与少数字段，我没有逐个核对字段使用）。`Seed.ts`、`Settings.ts`、`Libraries.ts`、`Media.ts` 的整行读取是单行小表，不构成问题。
- 建议：热路径改为列投影。
- 置信度：低

### [X1-24] P3 · 仓库卫生 · 仓库根目录有 5 个未跟踪的无关文件
- 位置：`/Users/oscarlong/.../paper-qa-ui-macos/{DB,Registry,Types,check,svc}`（`git status --short` 显示 `??`，创建于 2026-12-12 22:35–22:40，也就是本轮并行审查期间）
- 证据：文件内容分别是 `LIB-`、`PROV-`、`DB-`、`Types- Lib`、`--- svc- pure in Lib?`，看起来是某个审查代理的 shell 命令里 `>` 重定向笔误产生的。
- 分析：不是本次扫描创建的（我只在报告目录与 `/tmp` 写过文件）。它们未被 `.gitignore` 覆盖，`git add -A` 会把它们提交；其中 `Types` 还可能与 `src/Types` 之类的路径混淆。
- 建议：确认来源后由人工删除；这些文件我没有动，因为任务要求只读。
- 置信度：高

---

## 已检查未发现问题的方面

- `as any`、`: any`、`<any>`、`@ts-ignore`、`@ts-expect-error`：`src/`、`frontend/src/`、`desktop/src/` 内为零。仅 `scripts/test-search-pipeline.ts:234,238` 与 `scripts/test-download-order.ts:20,33,64,70` 有 `any`，在本次范围之外，且 `eslint.config.ts` 的 `files` 不含 `scripts/`，没有被 lint 覆盖。
- `JSON.parse(...) as T`：无。有 `as unknown` 的 8 处都紧接 Zod 解析（`ContentStore.ts:191`、`WriterReview.ts:413` 之后接 `readRevisionPlan` 的校验，`Sse/Events.ts:13` 返回 `unknown`）。`DatabaseRecordView.tsx:27` 的 `as Json` 是对任意 JSON 的宽类型，可接受。
- 跨目录相对导入：`../../` 与 `../../src` 为零。仅 `src/Lib/Server/RequestLogger.ts:9-10`、`Validator.ts:19`、`frontend/src/Pages/Search/AnswerView.tsx:12-13` 使用单层 `../`，不违反"禁止跨目录 `../../`"的字面规则，但与 path alias 约定不一致。
- 注释墓碑（`// removed`、`// deprecated`、被注释掉的代码）：未找到。含 "legacy"、"no longer" 的命中全部是描述当前行为的说明。
- `TODO|FIXME|XXX|HACK`：仅 X1-16 一条。
- 取消信号：所有自定义 `withRetry` 的 `shouldRetry`（`EuropePmc.ts:212`、`GlmOcr.ts:71`、`PaddleOCR.ts:115`、`Unpaywall.ts:79`、`FetchDownload.ts:105`、`LocalModels/Download.ts:323`、`EvidenceRationale.ts:155`、`QueryPlanner.ts:89`）都排除了 `AbortError`。所有 `Promise.allSettled` 使用点（`LocalMetadata.ts:78,132`、`EmbeddingWriter.ts:134`、`LocalRetrieval.ts:121`、`EvidenceRationale.ts:474,503`、`ToolCallSchedule.ts:68`、`Tools.ts:461`、`SearchDispatch.ts:88`）之后都有 `throwIfAborted` 或重抛。仅 X1-14 两处漏传 `signal`。
- 定时器与监听器：后端 `Server.ts` 的三个 `setInterval` 在关机时清理；`MCP/Telemetry.ts`、`Mixpanel.ts`、`RunUpload.ts` 的定时器 `unref` 并有停止路径；`SearchDispatch.ts:251-268`、`AgentLoop.ts` 步骤定时器、`Bridge.ts` 定时器都有对应 `clearTimeout`。前端 6 个 `setInterval` 与 `clearInterval` 数量一致，所有 `addEventListener` 文件的 `removeEventListener` 数量与之匹配（逐文件对比脚本无差异）。
- `process.env`：启动入口、代理与证书、守护进程发现、`LOG_LEVEL`/`TRACE` 都是可接受的类别。`Domain/OpenFda.ts:126`（`CITEMINE_OPENFDA_API_KEY`）与 `OCR/LocalExtractor.ts:126`（`CITEMINE_FORCE_CPU`）在每次调用时读取环境变量而不是 `getSettings()`，但两者都记录在 `website/content/docs/*/environment-variables.mdx` 与 `docs/plans/2026-07-20-domain-database-integration-design.md`，按文档化的有意决定处理。
- `readFileSync` 读 JSON：所有命中都紧接 Zod `parse`，读取对象是随包资源、运行状态文件或 preset（`Services/Settings.ts:390` 属于文档化的 preset 例外）。`CLI/Settings.ts:328,397` 读用户给的文件后交给守护进程，由 `zValidator` 校验。
- `SELECT *`：无。
- 本次我误在 `/tmp/g.sh` 创建了一个空文件，并把中间脚本与文件清单写进了报告目录；这些文件在报告完成后由我自己清理。
