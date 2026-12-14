# 管线基础设施、并发原语、错误类型与通用基础件 审查报告

范围：`src/Lib/Pipeline/{PipelineContext,SSE,StageTimings,TaskRegistry,Tracer,PipelineConstants}.ts`、`src/Lib/Concurrency/**`、`src/Lib/Errors/**`、`src/Lib/{HttpClient,Logger,Paths,Proxy,GlobalFetchProxy,Result,ParseEach,SplitTransport,IdGenerator,LocalDate,SqliteTime}.ts`、`src/Lib/Fs/**`。
基线：main，HEAD 76380914。除非另注，"验证"指在评审目录用 `node --import tsx` 对真实源码做的小实验（脚本在 `review-2026-12-12/t*.mts`，未改动仓库）。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 1 |
| P2 | 8 |
| P3 | 10 |

并发原语（Semaphore、BoundedQueue、abortableSleep、RaceFirstSuccess、HostCooldown）实现正确，取消清理和预约顺序都没有问题。问题集中在三处：SSE 观察者的回放路径（背压上限把合法回放当慢客户端切断）、错误包装层（`withErrorContext`、`wrapFinalError`、`ErrorClassifier` 靠消息文本与属性复制做事，对 DOMException / AggregateError / ApiError 失效），以及若干配置解析的静默降级（数据目录指针、代理绕过匹配）。

## 发现

### [INF-01] P1 · A 缺陷 · SSE 观察者回放超过 500 条事件即被背压逻辑切断，且不发 `done`

**位置**：`src/Lib/Pipeline/SSE.ts:44-45, 62-69`；`src/Lib/Pipeline/TaskRegistry.ts:50, 96-98, 178-182`

**证据**：
```ts
// SSE.ts
const MAX_QUEUED_EVENTS = 500;
const write: SseWriter = (event, data) => {
  if (queuedEvents >= MAX_QUEUED_EVENTS) { log.warn(... "Observer backpressure limit reached, detaching"); disconnect(); return ...; }
  queuedEvents++;
// TaskRegistry.attachObserver
for (const evt of task.recentEvents) { ...; write(evt.event, data); }   // 同步循环，不 await
```
`recentEvents` 环形缓冲最多保留 1000 条（`MAX_BUFFER * 2` 触发裁剪，见 TaskRegistry.ts:96）。回放是同步循环，写入队列在循环期间一条也出不去，`queuedEvents` 线性增长。

**验证**：用 Hono `app.request` 调 `createObserverSseResponse`，setup 里同步写 700 条再写 `done`。结果：客户端收到 500 条，没有 `done`，`onDisconnect` 被调用，日志出现 "Observer backpressure limit reached, detaching"。

**触发路径**：任何默认带缓冲的任务（`buffer !== false`）在事件超过 500 条后，页面重连。
- 追问：`Routes/FollowUps.ts:166`（重连路由）调用 `attachObserver`，追问通过 `startBackgroundTask(turn.id, ...)` 启动，未传 `buffer: false`（FollowUps.ts:59）。答案按 `dr_agent_text` 片段逐条转成 `answer_delta`（`FollowUpExecutor.ts:206-210`），长答案很容易超过 500 条。
- 论文上传 `Routes/Papers.ts:622`（`sseLevel: "paper"`，每篇多条事件）、Zotero 导入 `Routes/Zotero.ts:182`、Reindex `Routes/Reindex.ts:83`。

**后果**：
1. 页面刷新后只拿到前 500 条回放，连接被服务端静默关闭。前端 `Stream.ts` 的 `onclose` 在未见 `done` 时抛 `ApiError(0)`，`useFollowUps.ts:30-33` 把该轮追问标成 error，而后台任务仍在运行。
2. 回放期间 `disconnect()` 先调用 `onDisconnect`（此时 observer 尚未加入集合，detach 是空操作），随后 `attachObserver` 仍执行 `task.observers.add(write)`（TaskRegistry.ts:188），一个已断开的 writer 留在集合里直到任务结束（泄漏小，行为无害）。

**违反**：#74（多步契约：回放路径没走完 `done`）。该限制是为慢客户端的实时事件设计的，回放把它当成了慢客户端。

**建议**：让 `attachObserver` 回放时按 `await write(...)` 逐条等待（`SseWriter` 本就允许返回 Promise，Queries.ts 的快照路径已这样做），调用方改为 `await attachObserver(...)`；或在 `createObserverSseResponse` 中把 setup 期间的写入排除出 `MAX_QUEUED_EVENTS` 计数。

**置信度**：高（已复现）。

---

### [INF-02] P2 · A 缺陷 · `withErrorContext` 对 DOMException 直接抛 TypeError，对 AggregateError 丢掉内部错误，进而让 `classifyError` 抛错

**位置**：`src/Lib/Errors/ErrorContext.ts:7-10`；`src/Lib/Errors/ErrorClassifier.ts:43-48`；调用方 `src/Services/Query/QueryExecutor.ts:909-912`

**证据**：
```ts
const contextual: Error = Object.assign(Object.create(Object.getPrototypeOf(error)), error);
contextual.message = `[${source}] ${error.message}`;
```
`Object.assign` 只复制可枚举自有属性。

**验证**（`t5.mts`、`t12.mts`）：
- `withErrorContext(new DOMException("...", "TimeoutError"), "x")` 抛 `TypeError: Cannot set property message of  which has only a getter`（message 是原型上的 getter）。
- `withErrorContext(new AggregateError([e1, e2], ""), "QuickSearch/retrieval")`：结果 `message === "[QuickSearch/retrieval] "`，`errors === undefined`（`errors` 是不可枚举自有属性）；随后 `classifyError(contextual)` 抛 `TypeError: current.errors is not iterable`（`instanceof AggregateError` 为真，但 `errors` 不存在，ErrorClassifier.ts:43-48）。

**触发路径**：`QueryExecutor.ts:909` 在 `catch` 中对任意非取消错误调 `withErrorContext`。
- DOMException `TimeoutError`：`HttpClient.fetchWithNodeTls` 用 `AbortSignal.timeout` 且设置了 `NODE_EXTRA_CA_CERTS` 时，fetch 超时即抛该类型（HttpClient.ts:135, 150-156）；`AbortSignal.timeout` 在其他位置（如 CandidateSearch 的 enrich deadline）也会产生。这类错误若未经 `withRetry` 包装就一路冒到 QueryExecutor，catch 块内部再抛 TypeError，`setQueryError` 与 `progress.status = "error"` 都被跳过，查询行停在 running，直到下一次 `cleanupStaleQueries`。
- AggregateError：`Services/Ingestion/OCR.ts:106` 的 `Promise.any`；注释本身（ErrorContext.ts:14-17）就列了 p-map 与 Promise.any 的场景。丢失内部错误后，用户看到的失败原因只有 `[QuickSearch/...] `；`queryRunSettled` 里的 `errorKind → classifyError` 抛错，被 TaskRegistry 的 try/catch 吞成 "Task outcome reporting failed"，遥测丢失失败类别。

**违反**：#74（异常路径未走完契约）；原则 1（包装层本身成了新故障点）。

**建议**：复制时用 `Object.create(proto, Object.getOwnPropertyDescriptors(error))`，再 `Object.defineProperty(contextual, "message", { value, writable: true, configurable: true })`。对没有自有状态的内建类型（DOMException）退回 `new Error(msg, { cause: error })` 并保留 `name`。`classifyError` 对 `errors` 做数组判断。

**置信度**：缺陷高（已复现）；DOMException 路径的可达性中（取决于是否有未包装的 `AbortSignal.timeout` 错误冒到 QueryExecutor）。

---

### [INF-03] P2 · A 缺陷 · 任务环形缓冲按条数裁剪，长追问重连后丢失早期 `evidence` 与答案开头

**位置**：`src/Lib/Pipeline/TaskRegistry.ts:94-99`

**证据**：
```ts
if (task.recentEvents.length > MAX_BUFFER * 2) {
  task.recentEvents = task.recentEvents.slice(-MAX_BUFFER);
}
```
追问任务的事件序列：`status` → 若干 `evidence`（`FollowUpExecutor.ts:275, 314`）→ 数百到上千条 `answer_delta` → `answer`。

**分析**：缓冲不区分事件类型，`answer_delta` 把先到的 `evidence` 和 `status` 挤出窗口。重连页面通过 `reduceFollowUpTurn` 重建回合：`answer_delta` 追加到 `turn.answer`（`Turn.ts:115-116`），`evidence` 只来自回放；最终 `answer` 事件到达时 `settle()` 按引用过滤证据（`Turn.ts:66`），此时证据列表已空，引用卡片全部消失。答案文本会被最终 `answer` 事件覆盖，所以可见的症状是"回答在、引用证据没了"。

**违反**：#41/#43（随意 slice 截断）。裁剪点没有区分"可丢的流式增量"与"重建状态必需的离散事件"。

**建议**：缓冲里把相邻的 `answer_delta` 合并成一条累计文本，或把 `evidence`/`status`/`error` 放进不裁剪的单独列表；MAX_BUFFER 只约束增量事件。

**置信度**：中（需要追问事件数超过 1000 才触发；我没有实测典型答案的事件数）。与 INF-01 叠加：缓冲超过 500 条时先被背压切断。

---

### [INF-04] P2 · C/A · `readCustomDataDir` 在指针文件损坏或不合规时静默回落到默认数据目录

**位置**：`src/Lib/Paths.ts:119-131`

**证据**：
```ts
if (!parsed.success) return null;
...
if (trimmed.length === 0 || !isAbsolute(trimmed)) return null;
...
} catch { return null; }
```
`resolveDataDir()`（Paths.ts:273-278）用 `readCustomDataDir() ?? defaultDataDir()`，`DB/Client.ts:14` 在模块加载时据此打开 SQLite。

**触发条件**：用户在 Windows 上用记事本编辑 `data-dir.json` 带上 UTF-8 BOM（`JSON.parse` 失败），或手改成相对路径，或文件被截断。守护进程会在默认目录建一个全新的空库，用户看到的是"论文库全没了"，日志里没有任何提示。

**违反**：CLAUDE.md「错误处理」禁止 `catch { return defaultValue }`，且「Fail fast」。Paths 在 Logger 之下，不能用 `log`，但可以写 stderr 或抛 `StartupError`（`Lib/Errors/StartupError.ts` 已有 `describeStartupError` 供启动失败展示）。

**建议**：指针文件存在但解析失败、或路径不合规时抛 `StartupError`（含文件路径与原因）；文件不存在才回落默认。另：Paths.ts:147 的 `catch { return abs }`（`resolveRealPath` 失败时静默用字面路径做安全判断）同理至少要告警。

**置信度**：高（代码路径确凿）；触发概率低，后果重，定 P2。

---

### [INF-05] P2 · A 缺陷 · LLM 熔断以全局键 `"llm"` 记录，一个 provider 的 401/403 让所有 LLM 调用失败 60 秒，且保存设置不重置

**位置**：`src/Providers/LLM/index.ts:127, 345`（`service: "llm"`）；`src/Lib/Errors/ServiceHealth.ts:4, 43-47`；`src/Providers/LLM/Errors.ts:44`；重置点仅 `src/Routes/Settings.ts:297`

**证据**：`recordFailure` 对任何 `AuthError` 把 `"llm"` 标记为 down，TTL 60 秒（ServiceHealth.ts:4）；`checkHealth("llm")` 在 `withRetry` 入口（Retry.ts:41）直接抛 `ServiceDownError`。`classifyLlmError` 把 HTTP 401 与 403 都映射成 `AuthError`（Errors.ts:44）。

**分析**：项目约定 8 个模型角色各选各的（CLAUDE.md「模型配置」），provider 可以不同。判读/压缩角色配置的 provider 返回一次 403（地域限制、模型无权限、内容策略都会给 403），规划、回答、DR 所有走 `chatComplete`/`chatWithTools` 的调用在 60 秒内都被 `ServiceDownError` 拦下，即便它们的 provider 完全正常。用户在设置页修正 key 后，`saveLlmProviders`/`saveLlm`/`saveEmbedding`/`saveReranker` 只调 `invalidateProviders()`（`Services/Settings.ts:292-320`），没有 `resetHealth()`，要再等到 TTL 过期。`Preflight.ts:104-109` 对 embedding/reranker 同样依据 `getHealthStatus` 拒绝运行。唯一的 `resetHealth()` 在 dev 用的 `/api/settings/reload` 路由（CLI `settings set` 会调它，UI 不会）。

**违反**：原则 9（缓存/聚合键须涵盖全部区分维度：键里缺 provider）；设计文档 `docs/plans/2026-04-29-http-retry-middleware-redesign.md:360` 写的是"Settings reload 时 resetHealth"，实现只覆盖了 dev 路由。

**建议**：LLM 的 service 键用 `llm:${provider}:${host}`（`llmGateFor` 已有同样的键构造，LLM/index.ts:25-37）；`saveLlmProviders/saveLlm/saveEmbedding/saveReranker` 里调用 `resetHealth()`。

**置信度**：中（调用链已核对；403 在真实 provider 上的出现频率未验证）。

---

### [INF-06] P2 · A/D · `wrapFinalError` 按消息文本改写 ApiError：400 被改成 504 可重试，并给消息追加自身错误码

**位置**：`src/Lib/Concurrency/Retry.ts:54-56, 132-166`；`src/Lib/Errors/ErrorContext.ts:33-43`

**证据**：
```ts
if (isLast || !shouldRetryFn(error)) { throw isLast ? wrapFinalError(err, label) : err; }
...
if (err instanceof ProviderError || err instanceof ServiceUnavailableError || err instanceof TimeoutError) return err;
...
if (message.includes("ETIMEDOUT") || message.includes("timeout") || message.includes("TimeoutError")) { return new TimeoutError(...) }
...
if (systemCode != null && !message.includes(systemCode)) err.message = `${message} (${systemCode})`;
```

**验证**（`t7.mts`）：
- `BadRequestError("bad input: timeout value")`（400，不可重试）经 `withRetry(..., {attempts: 1})` 后变成 `TimeoutError("t: request timed out")`，code `TIMEOUT`，`retryable: true`，原消息丢失。
- `RateLimitError("OpenAlex API error: 429 slow down")` 的消息被原地改成 `... (RATE_LIMITED)`；`AuthError("Incorrect API key")` 变成 `Incorrect API key (AUTH_ERROR)`。原因：`systemErrorCode` 返回任意字符串型 `code` 属性（ErrorContext.ts:36），ApiError 的 `code` 也满足。

**后果**：
1. 只要 ApiError 的消息里含 "timeout"、"ECONNRESET" 等子串，且恰好在最后一次尝试失败，就会被换成另一个类别的错误，`isRetryable` 的判断随之翻转（`AgentLoopSupport.callWithGateRetry` 用它决定是否进入 30 秒级的宕机等待）。
2. 原地修改错误对象的 `message`，同一个错误对象被多处持有时消息会变。用户可见的消息出现 `(AUTH_ERROR)` 之类内部码。

**违反**：原则 12（从自然语言消息文本做分类）；函数注释自称"already-structured errors pass through unchanged"，实现只放过三个子类。

**建议**：函数开头 `if (isApiError(err)) return err;`，把消息文本匹配留给非 ApiError；系统码追加只对非 ApiError 且复制新对象，不就地修改。

**置信度**：高（已复现）。

---

### [INF-07] P2 · A 缺陷 · 代理绕过把以 `fc`/`fd` 开头的普通域名当成 IPv6 私有地址

**位置**：`src/Lib/Proxy.ts:31-34`；调用 `HttpClient.ts:264`、`GlobalFetchProxy.ts:60`、`Services/NetworkProbe.ts:110`

**证据**：
```ts
function isPrivateOrLoopbackIp(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/gu, "").toLowerCase();
  if (host === "::1" || host === "::" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) return true;
```
`isBypassedUrl` 把任意 `hostname` 传给它，没有先判断是不是 IPv6 字面量。

**验证**（`t1.mts`、`t2.mts`）：`isBypassedUrl` 对 `https://fda.gov/x`、`https://fdc.nal.usda.gov/`、`https://fcc.gov`、`https://fcm.googleapis.com`、`https://fdslive.oup.com/x.pdf`、`https://fd.example.com` 都返回 `true`；`https://www.fda.gov`、`https://api.fda.gov` 返回 `false`。

**后果**：启用全局代理的用户（国内网络下基本必须），访问这些域名的请求直连，要么失败要么暴露本机 IP。当前源码中的固定主机（`api.fda.gov`、`www.accessdata.fda.gov`）恰好不以 fc/fd 开头，但用户自配的 LLM/Embedding/OCR 端点和出版商 PDF 地址不受控。

**违反**：原则 17（默认值按风险承担方设定）；CLAUDE.md 称绕过规则只针对回环与私网。

**建议**：先判断 `host.includes(":")`（IPv6 字面量）再做 `fc`/`fd`/`fe80:` 前缀判断，或用 `node:net` 的 `isIPv6` 先过滤。

**置信度**：高（已复现）。

---

### [INF-08] P2 · C/A · 默认 UA 对所有主机附带用户联系邮箱，包括影子图书馆镜像与第三方 OCR 服务

**位置**：`src/Lib/HttpClient.ts:46-50, 241-246`；对照 `src/Providers/PdfSource/SciHub.ts:200`、`src/Providers/OCR/{GlmOcr.ts:155,PaddleOCR.ts:128,MinerU.ts:135}`

**证据**：`http.fetch` 对所有 URL 无条件设置 `User-Agent: citemine/1.0 (+https://github.com/corvo007/Citemine; mailto:<contactEmail>)`（设置了邮箱时）。设计文档 `docs/plans/2026-04-25-acquisition-optimization-roadmap.md:31` 写明该 UA 的用途是"metadata API + OA PDF 下载"（CrossRef/OpenAlex/Unpaywall 的 polite pool）。

**分析**：`SciHub.ts:200` 向 Sci-Hub 镜像发的就是这个 UA；用户配置的第三方 OCR 云服务、自定义 Embedding/Reranker 端点也走 `http.fetch`。前端设置项文案只叫"联系邮箱"，没有说明会发给这些站点（`frontend/src/Lib/I18n/Settings.ts:235, 502`）。

**违反**：原则 17（风险承担方）；实现范围超出设计文档限定的用途。

**建议**：polite UA 只用于已知的 polite-pool 主机白名单（CrossRef、OpenAlex、Unpaywall、NCBI/EuropePMC 等），其余主机用不含邮箱的 `citemine/1.0`；或让调用方显式声明 `polite: true`。

**置信度**：中（行为确凿；是否算"问题"取决于产品对邮箱用途的承诺，建议确认）。

---

### [INF-09] P2 · B 性能 · `http.fetch` 没有响应体大小上限，PDF 下载整包读入内存

**位置**：`src/Lib/HttpClient.ts:241-271`（无大小限制）；`src/Providers/Download/FetchDownload.ts:85`（`await response.arrayBuffer()`）；同类 `src/Providers/Domain/Pmda.ts:50, 227`

**分析**：只有超时约束时间，没有约束体积。下载 URL 来自出版商页面和 Sci-Hub 镜像等不可信来源，一个返回数 GB 内容（或无限流）的链接会在超时前把内存吃满；`sniffContent` 在整个缓冲读完之后才执行（FetchDownload.ts:91）。`Content-Length` 也没有预检。

**建议**：`http.fetch` 之上提供带上限的读取工具（检查 `Content-Length`，流式累计超限即取消），PDF 下载用它（例如 200 MB 上限）；先读前几 KB 做 `sniffContent` 再决定是否继续。

**置信度**：中低（未实测 impit 的 `timeout` 是否覆盖整个响应体读取；上限缺失本身确凿）。

---

### [INF-10] P3 · A 缺陷 · `withRetry` 对 `retryAfterMs` 不设上限

**位置**：`src/Lib/Concurrency/Retry.ts:64-77`；来源 `Providers/Domain/DatabaseShared.ts:48-53`、`Providers/Metadata/EasyScholar.ts:66-71`

**验证**（`t7.mts`）：`RateLimitError` 带 `retryAfterMs: 86_400_000` 时，`withRetry` 一直睡到外部 signal 中断（1.5 秒后手动中断才退出）。

**分析**：`parseRetryAfter` 直接把 `Retry-After` 头转成毫秒，`DatabaseShared` 还用 `Math.max(30000, retryAfterMs)` 设置按主机的 `nextRequestAt`，没有上限。同仓库其他地方都有上限：`HostCooldown.ts:34-37` 封顶 60 秒，`LLM/index.ts:164` 封顶 30 秒，OpenAlex 在超过 5 分钟时直接标不可重试。数据库类工具调用在 DR 中会因此被一个异常大的头阻塞到用户取消。

**建议**：在 `withRetry` 里对 `retryAfterMs` 封顶（例如 60 秒），超出时直接抛原错误；`DatabaseShared` 的 `nextRequestAt` 同样封顶。

**置信度**：中。

---

### [INF-11] P3 · A 缺陷 · `classifyError` 靠消息里的数字子串判断状态，"500 from …2404…" 被判为 404

**位置**：`src/Lib/Errors/ErrorClassifier.ts:99-100`；调用 `Lib/Pipeline/ProviderAttempt.ts:68`（不传 `response`）；错误来源 `Providers/Download/FetchDownload.ts:~80`（`PDF download failed: ${status} from ${url}`）

**验证**（`t5.mts`）：
- `PDF download failed: 500 from https://doi.org/10.1038/s41586-020-2404-x` → `404`
- `... 503 ...`、`... 429 ...`、`... 401 ...` → `unknown`

**后果**：采集溯源表（`acquisitionErrorCategory`、`error.category`、遥测 `errorKind`）的类别不可信。当前没有代码按类别分支，所以只影响分析数据。

**违反**：原则 12（从自然语言消息反解析）。

**建议**：`FetchDownload` 抛带 `status` 字段的类型化错误，让 `classifyError` 读结构化状态；至少把消息匹配改为 `/:\s(\d{3})\s/`。

**置信度**：高。

---

### [INF-12] P3 · C · 终端日志流忽略 `err` 字段，`log.warn({ err }, …)` 的原因在终端和 `daemon-stderr.log` 里看不到

**位置**：`src/Lib/SplitTransport.ts:28`（`ignore: "...,mode,err"`）

**验证**（`t9.mts`）：`log.warn({ module, err: new Error("REAL-REASON-boom") }, "Task outcome reporting failed")` 在终端只输出 `WARN: [Startup] Task outcome reporting failed`，原因不出现。仓库里有 33 处 `log.*({ ..., err }, ...)`，如 `TaskRegistry.ts:146`、`LocalExtractor.ts:138`、`Server.ts:211`。

**分析**：文件日志（JSON）有完整 `err`，所以事后可查；但 CLI 用户和 `daemon-stderr.log`（Diagnostics 的 stderr 视图读它，`Lib/Server/Diagnostics.ts:222`）看不到。规范要求每次降级 warn 记录原因。

**建议**：不要在 `ignore` 里放 `err`，或在 `messageFormat` 里把 `err.message` 附到消息尾部。

**置信度**：中（可能是为了避免终端堆栈刷屏的有意取舍，未见文档记录）。

---

### [INF-13] P3 · C · 日志轮转限制已删除，注释仍写"keeps 7 days"，且没有任何体积或数量上界

**位置**：`src/Lib/Logger.ts:57`；提交 `3c11787f "fix(logs): keep app log files without a day limit"`

**分析**：提交删掉了 `limit: { count: 7 }`，是有意决定；但注释未改，`docs/plans/2026-04-06-logging-redesign.md:18` 仍写 7 天保留。全仓库没有清理日志目录的代码（grep 未发现）。文件流级别是 `debug`，所有 `out()` 输出（含 DR 报告全文）也进文件，长期使用会无界增长。

**建议**：更新注释与设计文档；如果确实不限天数，至少加体积上限（pino-roll 的 `size` 选项）。

**置信度**：中（保留策略是有意的；缺的是上界与文档同步）。

---

### [INF-14] P3 · A 缺陷 · 代理设置失败时两层状态不一致

**位置**：`src/Lib/HttpClient.ts:89-98`；`src/Lib/GlobalFetchProxy.ts:92-98`；调用 `src/Server.ts:208-213`

**证据**：`setGlobalHttpProxy` 先赋值 `_proxySetting`，再 `new Impit(...)`（可抛）。验证 `new Impit({ proxyUrl: "http://user:pw@[bad" })` 会抛 "Failed to build Impit instance"。启动时 Server.ts 捕获后只 warn，此时 `_proxySetting` 已启用而 `_proxyImpit` 为 null，`setGlobalFetchProxy` 因前一行抛错未执行。后果：`http.fetch` 直连，但 `getActiveGlobalProxyUrl()`（HttpClient.ts:102-106，供 `SemanticScholarWeb` 使用）仍返回无效代理地址。`setGlobalFetchProxy` 同样先写 `activeSetting` 再建 dispatcher。

**说明**：设置 schema 已在入口用 `new URL` 校验（Settings.ts:343-356），所以只有 Impit/undici 额外拒绝 schema 合法 URL 时才会触发。

**建议**：先构建客户端再赋值全局状态。

**置信度**：中（可达性低）。

---

### [INF-15] P3 · C · `Tracer.ts` 超过 600 行，且为取一个路径而引入 `@/DB/Client`

**位置**：`src/Lib/Pipeline/Tracer.ts`（626 行）；`:4` `import { DATA_DIR } from "@/DB/Client"`

**分析**：违反「单文件不超过 600 行，单一职责」。327-546 行的分析构建（`buildAnalysis`、`summarizeConnector`、`computeMaxParallel` 等）是纯函数，可独立成 `TraceAnalysis.ts`。`DB/Client.ts` 在模块加载时就打开 SQLite（`DB/Client.ts:30-31`），Tracer 被 30 个文件引用，只为拼 `traces` 目录；`DATA_DIR` 等于 `resolveDataDir()`（`DB/Client.ts:14`），直接用 `Paths` 即可。

**置信度**：高。

---

### [INF-16] P3 · C · 违反「禁止 `as unknown as` / 随手断言」的位置

**位置**：
- `HttpClient.ts:184` `res as unknown as ImpitResponse`；`:211` `raw as Record<string, string>`；`:140` `opts.body as BodyInit`；`:118, 120` `(cur as {...})`
- `Logger.ts:104, 107, 121, 151` `as Logger` / `{} as Logger`（ALS 存储类型是 `Map<string, unknown>`）
- `SplitTransport.ts:33, 35, 44`
- `Tracer.ts:341, 442, 624`

**建议**：`HttpClient` 的 Node Response 适配抽成一个函数，在那里集中做窄化；Logger 的 ALS 用 `AsyncLocalStorage<{ logger: Logger }>`；Tracer 的属性读取走 `typeof` 守卫。

**置信度**：高（规则明确）。

---

### [INF-17] P3 · A 缺陷 · `generateId()` 只有 48 位随机，用于证据对象与检索视图的主键

**位置**：`src/Lib/IdGenerator.ts:3-5`；使用 `Services/Ingestion/IngestionWriter.ts:125, 138`、`Services/Zotero/Import.ts:180`、`Services/Library/ReferenceRepository.ts:40`

**计算**：`ctx-` + 6 字节。生日界约为 N²/2⁴⁹。检索视图在全库范围内是单表主键（`retrieval_views.id`），一个 1e6 行的库（约一万篇论文）碰撞概率约 0.18%。碰撞时 SQLite 主键冲突让那一篇论文入库失败（重试会生成新 ID，所以会自愈），不会静默覆盖。

**建议**：改用 `randomUUID()` 或 16 字节。

**置信度**：高（数学确凿，影响小）。

---

### [INF-18] P3 · C · 无效代理设置的错误对象含代理密码，并被原样写入日志与 Sentry

**位置**：`src/Server.ts:208-212`（`log.warn({ err }, ...)`）；`Lib/Logger.ts` 无脱敏；`Lib/Telemetry/LogBridge.ts:60-66`

**验证**（`t3.mjs`、`t11.mts`）：
- Impit 的错误消息为 `The proxy URL \`http://user:S3cretPw@[bad\` is invalid or unreachable.`
- undici `ProxyAgent` 抛出的 `TypeError: Invalid URL` 带自有属性 `input: "http://user:S3cretPw@[bad"`，pino 的 err 序列化会输出它。

**分析**：文件日志是明文 JSON；LogBridge 把 `err` 对象作为 breadcrumb 数据整体送给 Sentry，`shorten` 只截断字符串。`LogRedaction.ts` 与 `configuredSecrets()`（含代理密码，Settings.ts:472）已存在，但 Logger 写文件时不经过它。入口 schema 已校验 URL 形态，所以只有 Impit/undici 拒绝"形态合法"的代理时才触发。我没有核对 Sentry 的 `beforeSend` 是否另行脱敏（Scrub.ts 使用了 `createLogRedactor`）。

**建议**：启动日志只记录 `errorText(err)` 经 redactor 处理后的文本，不记录整个 `err` 对象。

**置信度**：低（可达性与 Sentry 侧是否脱敏都没核实）。

---

### [INF-19] P3 · C · 空 `catch` 与静默回落（有注释但违反字面规则）

**位置**：
- `TaskRegistry.ts:104-106, 131-133`（观察者写失败，已注释）
- `SSE.ts:114` `.catch(() => {})`
- `HttpClient.ts:57-59, 257-259`（URL 解析失败回落默认 UA / 原 URL）
- `GlobalFetchProxy.ts:37` `.catch(() => undefined)`
- `Paths.ts:147` `catch { return abs }`

**分析**：CLAUDE.md 禁止空 `catch {}`。多数有行内理由（观察者断开是正常情形）。其中 `Paths.ts:147` 是安全判断（数据目录是否位于临时目录、安装目录内）在 `realpathSync` 失败时静默降级为字面路径，应至少告警；`Paths.ts:128` 见 INF-04。

**置信度**：高（规则）；影响低。

## 已检查未发现问题的方面

- `Semaphore`：`acquire` 先同步 `count--` 再返回，等待队列里的 abort 会摘除自己并拒绝，`release` 对缩容后的欠额有处理，重复 release 不会超过 `max`。`resize` 扩容时按序唤醒。符合原则 8。
- `BoundedQueue`：push/drain 的 abort 清理完整，`close()` 唤醒所有等待者，没有丢失唤醒。
- `abortableSleep`：中断时清定时器，到期时摘监听器，无泄漏。`withRetry` 在睡眠前后都检查 `signal.aborted`；默认 `shouldRetry` 排除 `AbortError`；两个自定义 `shouldRetry`（GlmOcr、LocalModels/Download）也排除了。
- `RaceFirstSuccess`、`HostCooldown`（有 60 秒上限）、`BoundedMap`、`Result.safeAwait`（调用方 DownloadDispatch/PdfSourceDispatch 都重抛了 AbortError）：未见问题。
- `TaskRegistry`：已完成任务 5 分钟后清理（`unref` 定时器），环形缓冲有上限，`cancelTask` 是唯一取消入口，SSE 断开只 detach；`startBackgroundTask` 重启同 ID 会先中止旧任务；`onSettled` 在 `done` 发出之后异步执行并捕获异常。晚到订阅者的回放问题见 INF-01/03。
- `createObserverSseResponse`：心跳、`nudge` 定时器在 `finally` 清理，`ended` 标志避免关闭后写入；`disconnect` 幂等。
- `PipelineContext`/`StageTimings`：计时与 `stopAllTimers` 一致；`TRACE` 未开启时走 `nullTracer`（冻结对象，无分配），不做昂贵序列化；`finishTrace` 只在遥测开启时构建快照，`recentTraces` 上限 20。
- `HttpClient`：`NODE_EXTRA_CA_CERTS` 切换到 Node TLS 的重定向处理正确（跨源删除 `Authorization`/`Cookie`，303/301/302 改 GET），`abortAwareBody` 把 impit 的体读取中断还原成 AbortError，缺失根证书时回退 Impit 并告警。
- `Proxy.ts` 其余逻辑（IPv4 映射 IPv6、绕过模式匹配）、`GlobalFetchProxy`（热切换、旧 dispatcher 优雅关闭）：除 INF-07、INF-14 外正确。
- `Logger`：ALS 代理与 `runWithLogContext` 的去重绑定正确；`out()` 只在 `initLogger` 之后写文件；`RequestLogger` 只记录路由模式，不记录具体路径与查询串。普通 HTTP 错误消息里不含 URL（`t13.mts` 验证 `secretKey` 不出现在 impit 错误里）。
- `LocalDate`（本地日历日）、`SqliteTime`（`datetime('now')` 的 UTC 解析）、`ParseEach`、`StartupError`、`AtomicWrite`（唯一临时名、fsync、Windows 重命名重试、失败清理）：未见问题。
- `PipelineConstants.ts` 中 `OCR_CACHE_VERSION` 的单行注释极长，属风格问题，未列入。
