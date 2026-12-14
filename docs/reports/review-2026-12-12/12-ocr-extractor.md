# 本地 PDF 抽取（worker 线程、原生库接入）与远程 OCR 提供方 审查报告

审查范围：`src/Providers/OCR/{LocalExtractor,LocalExtractorThread,LocalExtractorWorker,LocalExtractorProtocol,PdfNativeText,PdfTextGeometry,PdfFigureRegions,MinerU,PaddleOCR,GlmOcr,OcrMetadataAnnotator,Types}.ts`、`src/Lib/Native/**`。基线：main，HEAD `76380914`。全程只读，未运行构建或服务；个别性能数字用 `$TMPDIR/opencode` 下的临时脚本实测。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 1 |
| P2 | 6 |
| P3 | 7 |

线程骨架总体扎实：请求与响应都有 Zod 校验，id 全局唯一，worker 崩溃、退出和不可读消息都会让 pending 全部 reject，原生 addon 的加载与使用范围符合约束。主要问题有三类：重启后旧 worker 的事件会误伤新 worker 的任务；取消和关停没有传到原生调用期间；远程 OCR 提供方（尤其 MinerU）的 `signal`、`withRetry`、超时配置没有接齐。

## 发现

### [OCR1-01] P1 · A · 旧 worker 的迟到事件会把新 worker 上的任务一并失败，并清掉新 worker 的看门狗

- 位置：`src/Providers/OCR/LocalExtractorThread.ts:295-332`（message / exit / error 处理）、`:86-101`（`armWatchdog`）、`:72`（全局 `pending`）
- 证据：

```ts
// 295
worker.on("message", (value) => { ... else if (message.kind === "native_op") {
  lastNativeOp = message.op;
  if (pending.size > 0) armWatchdog(worker, ...);          // 不检查 thread === worker
  ...
// 317
worker.on("exit", (code) => { ... failAll(worker, err); });
// 326
function failAll(worker: Worker, error: Error): void {
  if (thread === worker) { thread = null; clearWatchdog(); }
  for (const job of [...pending.values()]) job.fail(error);   // pending 是全局表，不按 worker 过滤
}
```

- 触发路径：
  1. 看门狗触发后，`failAll(old)` 把 `thread` 置空并 reject 全部任务，随后 `void worker.terminate()`（`:96-98`）。
  2. 入库管线继续派下一篇 PDF，`runJob` 立即用 `thread ??= startThread()` 起新 worker，任务 X 进入 `pending`。
  3. 旧 worker 卡在原生调用里，`terminate()` 要等原生调用返回才生效，所以旧 worker 的 `exit` 会晚到。它到达时执行 `failAll(oldWorker, …)`。因为 `thread !== worker`，只跳过了重置，却仍遍历全局 `pending`，把新 worker 上的 X 以 "thread exited (code 1)" reject。新 worker 随后返回的结果因 `pending.get(id)` 为空被丢弃，该 PDF 白做。
  4. 旧 worker 苏醒后若再发 `native_op`，`pending.size > 0`，会走 `armWatchdog(oldWorker)`。它先 `clearWatchdog()` 清掉新 worker 的计时器，再装一个到期后因 `thread !== worker` 直接 return 的计时器。新 worker 因此失去看门狗。
- 后果：看门狗重启后正在处理的论文被误判失败，会回退到付费 OCR 或入库失败。重启恰好发生在原生卡死的场景，旧 worker 的退出延迟是常态而非例外。
- 建议：`PendingJob` 记录所属 `worker`，`failAll` 只失败 `job.worker === worker` 的任务。`message` 处理里对 `worker !== thread` 的非 `log` 消息直接忽略，`armWatchdog` 同样只对当前 `thread` 生效。
- 置信度：高（代码路径完整可达）。旧 worker 退出的具体延迟取决于 Node 的 terminate 行为，该点依据官方语义，未实测。

### [OCR1-02] P2 · A/D · 取消信号在 worker 内只在逐页循环顶部检查，预热、预检期间无效，主线程也等 worker 回复才 reject

- 位置：`LocalExtractorWorker.ts:63-70`、`LocalExtractor.ts:175-298`、`LocalExtractorThread.ts:241-280`
- 证据：

```ts
// Worker.run
await warmUp();                      // 未传 signal
const {...} = await extractWithLocalDocling(path, { ...options, signal, ... });
// LocalExtractor：第一处检查在 :298，位于预热 → getPageCount → 抽样预检（最多 5 页 extractPage）→ 字号统计之后
if (signal?.aborted === true) { ... throw AbortError }
```

主线程 `runJob` 在 `signal` 已 abort 时仍先 `postMessage` 请求，再补发 `stop`（`:276-279`）。`pending` 里的 Promise 只在 worker 回复后才 settle。
- 触发：用户取消查询或入库时，该 PDF 正在首次预热。本机 `data/cache` 显示 CoreML 编译首次约 35 s，之后约 12 s。已 abort 的任务也要等预热和预检结束，期间 `ocrSem` 槽位和调用方的 await 都被占住。页间也有同样的窗口：表格识别、`extractImages` 都不查信号。
- 违反：第一原则 8（取消信号端到端穿透）。缺口在原生调用期间。
- 建议：
  1. 主线程在 `abort` 时立即用 AbortError reject 并清理 `pending`，`stop` 仍然下发让 worker 尽早停。`signal.aborted` 为真时不再发请求。
  2. worker 在 `warmUp` 之后、预检每页之后各查一次 `signal`。
- 置信度：高。

### [OCR1-03] P2 · A · 关停时 `stopLocalExtractor` 对卡死线程无超时，守护进程可能无法退出

- 位置：`LocalExtractorThread.ts:209-223`，调用方 `src/Server.ts:480`
- 证据：

```ts
await waitUntil(() => pending.size === 0, 300);
await running.terminate();           // 无超时
// Server.ts:480
await Promise.allSettled([stopLocalExtractor(), stopDiscourseLabelling()]);
...
process.exit(0);                     // :503，在上面 await 之后
```

- 触发：看门狗尚未触发（120 s 内）时，守护进程收到 SIGTERM、空闲超时或 `/shutdown`。此时 worker 正阻塞在原生调用里，`terminate()` 要等原生调用返回才完成，`allSettled` 一直不 settle。`closeAllConnections` 已执行，端口文件未删除，进程不退出。`pending.size > 0` 时 worker 被 `ref()`，也撑住事件循环。grep `SIGKILL|forceKill` 在 `src/Server.ts`、`src/Lib/Server/`、`src/Routes/Daemon.ts`、`src/CLI`、`desktop` 都无结果，没有兜底。
- 建议：`Promise.race([running.terminate(), sleep(3000)])` 后继续关停流程，由 `process.exit(0)` 带走线程。
- 置信度：中。依据 Node 对原生阻塞线程 `terminate()` 的语义，未实测。

### [OCR1-04] P2 · A/C · MinerU 的 `timeoutMs` 设置从未被读取，等待时长写死 180 s

- 位置：`MinerU.ts:17-31`、`:178-216`；设置 `src/Types/ProviderSettings.ts:31`；设置页 `frontend/src/Pages/Settings/SectionsSources.tsx:256-262`
- 证据：适配器只传 `token, modelVersion, apiUrl, skipImages, signal`。`grep -c timeoutMs MinerU.ts` 结果为 0。`MAX_POLL_ATTEMPTS = 60` 与 `POLL_INTERVAL_MS = 3000` 是常量。设置页对带 `timeoutMs` 的 provider 渲染输入框。
- 后果：用户调大超时（PaddleOCR 同类任务实测 40–617 s，见 `ProviderSettings.ts:18`）对 MinerU 无效。另外轮询耗时是 `60 × (3 s + 请求耗时)`，不是 3 分钟整，名义值与实际值不一致。
- 建议：适配器传入 `config.timeoutMs`，轮询改为按截止时间（`Date.now() > deadline`）而非固定次数，参照 `PaddleOCR.ts:40`、`:167`。
- 置信度：高。

### [OCR1-05] P2 · D · MinerU 申请上传地址与轮询两处没传 `signal`、没走 `withRetry`，等待用的是不可取消的 `sleep`

- 位置：`MinerU.ts:135-146`（`requestUploadUrl`）、`:184-187`（轮询 fetch）、`:212`、`:375-377`
- 证据：

```ts
const response = await http.fetch(`${apiUrl}/file-urls/batch`, { method: "POST", ..., timeout: 15_000 });  // 无 signal，无 withRetry
const response = await http.fetch(`${apiUrl}/extract-results/batch/${batchId}`, { headers, timeout: 15_000 }); // 无 signal，无 withRetry
await sleep(POLL_INTERVAL_MS);   // 本地 setTimeout 包装，不响应 abort
```

- 后果：
  1. 取消后最长再等 `15 s + 3 s`。轮询里只在循环顶部检查 `signal.aborted`。
  2. 已上传、已计费的任务在任意一次轮询遇到网络抖动或 5xx 时直接抛错，批次结果丢失，回退到下一个 OCR 提供方后要重新上传。`src/Providers/CLAUDE.md`「适配器实现规范」要求外部调用经 `withRetry` 且 `signal` 全程透传。
  3. `sleep` 复制了 `Lib/Concurrency/Retry.ts` 里的 `abortableSleep`（第一原则 5）。
- 建议：两处请求包进 `withRetry` 并带 `shouldRetry`（排除 AbortError 与 4xx），`signal` 透传到 `http.fetch`，`sleep` 换成 `abortableSleep(…, signal)`。
- 置信度：高。

### [OCR1-06] P2 · B/D · PaddleOCR、GLM-OCR 的图片下载串行进行，且没有 `signal`

- 位置：`PaddleOCR.ts:55-60`、`:191-231`；`GlmOcr.ts:84-98`、`:190-213`
- 证据：

```ts
for (const [pageNum, page] of pages.entries()) { await saveImages(...) }          // 内部再逐图 await
for (const [i, url] of allUrls.entries()) { ... await downloadImage(url, ...) }   // GLM
await withRetry(async () => { http.fetch(value, { timeout: 15_000 }) ... }, { label, attempts: 3, baseDelayMs: 1000 }); // 无 signal
```

- 后果：
  1. 图片全部串行，每张最长 15 s × 3 次。图多的论文在 OCR 结束后还要独占一个 `ocrSem` 槽位下载很久。
  2. 取消不会中断这一阶段（`signal` 没传给 `http.fetch` 和 `withRetry`）。
  3. 修复时要注意：外层 `catch` 当前会吞掉所有错误（含将来的 AbortError），必须先重抛 AbortError。
- 建议：用 `p-map`（项目已有）限并发下载，`signal` 透传，catch 中重抛 AbortError，其余失败保持 warn 后跳过。
- 置信度：高。

### [OCR1-07] P2 · B/C · 模型编译缓存只增不删，本机已占 3.1 GB

- 位置：`LocalExtractor.ts:123-161`
- 证据：`compiledModelCacheDir` 按模型文件哈希建目录，注释说明“模型变化则重新编译”，但没有任何代码清理旧目录。`grep` 全仓库只有这一处引用 `"cache"` 路径。本机实测：`data/cache/layout-model` 1.7 GB，其下 `ort-1.31.1/` 内有 4 个各 439 MB 的子目录，日期为 12-01、12-03、12-03、12-05。`data/cache/table-model` 1.4 GB，4 个各 358 MB 的子目录。
- 后果：每次 docext、ORT 或会话选项变化，ORT 在同一哈希目录内新增一份编译产物，换模型文件则新增整个目录。旧产物永不回收，占用随升级线性增长。
- 建议：预热时只保留当前哈希目录，删除 `cache/<kind>/` 下的其他兄弟目录。哈希目录内部的 ORT 子目录无法区分新旧，可在 init 成功后按最近访问时间保留最新一份。
- 置信度：中。增长机制由目录结构推断，没有逐个确认 ORT 的命名规则，存量事实已实测。

### [OCR1-08] P3 · A · 单个共享看门狗被其他任务的心跳和新任务的到达重复续期

- 位置：`LocalExtractorThread.ts:86-101`、`:275`、`:302`
- 证据：`runJob` 每次都 `armWatchdog(...)`（重置全局计时器），任何一个任务的 `native_op` 也会续期。逐任务的预算（30 s + 5 s/页）只在页间检查，`LocalExtractor.ts:101-105` 的注释已写明“单个原生调用不返回不在覆盖范围”。
- 后果：并发度 ≥ 2 时，若某个任务的异步原生调用（如 `detectTableFromPage`）永不返回，而其他任务持续有心跳或新任务持续到达，该任务不会被识别，会一直占住 `ocrSem` 槽位（停滞检测只会增加并发，不会回收）。若该模型的会话锁让其他任务也卡住，看门狗仍会触发，所以实际触发概率低。
- 建议：为每个任务各记最后进展时间，看门狗按“最久无进展的任务”判断。
- 置信度：低。取决于原生层的会话锁是否会让其他任务连带停住。

### [OCR1-09] P3 · B · `annotateWithMetadata` 对每个区域做整篇 Markdown 的 `indexOf`，复杂度 O(区域数 × 文本长度)，同步跑在主线程

- 位置：`OcrMetadataAnnotator.ts:53-71`（`markdown.indexOf(text)` 和 `markdown.indexOf(text, pos + 1)`）
- 证据：临时脚本实测，2000 个 ~475 字符区域（953 KB）耗时 243 ms，6000 个区域（2.8 MB）耗时 2.8 s。典型论文只有几毫秒，但三个远程提供方在书籍、长报告上会阻塞事件循环数秒。
- 建议：区域与 Markdown 同序，可从上一次匹配位置继续向后查找，唯一性检查限定在页边界区间内。
- 置信度：中（数字为合成数据实测，真实区域分布未测）。

### [OCR1-10] P3 · B · MinerU ZIP 用 `unzipSync` 在主线程同步解压，且无大小上限

- 位置：`MinerU.ts:294`
- 证据：`const files = unzipSync(zipBuffer);` 随后逐个 `writeFile`。带大量图片的 ZIP 解压期间守护进程所有请求停顿。
- 建议：用 fflate 的异步 `unzip`，并在解压前检查条目总大小。
- 置信度：中。

### [OCR1-11] P3 · C/D · 远程 OCR 提供方的默认值与目录推导重复（第一原则 5）

- 位置：`MinerU.ts:84`、`:297-298`；`PaddleOCR.ts:233-236`；`GlmOcr.ts:217-220`；`PaddleOCR.ts:18`、`GlmOcr.ts:12`、`MinerU.ts:10`
- 证据：
  1. `apiUrl: string = "https://mineru.net/api/v4"` 重复了 schema 默认值（`ProviderSettings.ts:30`）。`Providers/CLAUDE.md` 规定默认值只写在 schema 上。`parsePdfWithMineru` 只被适配器调用，这个默认值永远用不到。
  2. 媒体目录 `join(DATA_DIR, "media", baseName)` 在三个文件各写一遍。本地抽取走 `media/<hash>/v<OCR_CACHE_VERSION>`（`LocalExtractor.ts:643`），远程提供方写扁平的 `media/<hash>/`，缺版本命名空间。
  3. 三个文件为了一个路径常量 `import { DATA_DIR } from "@/DB/Client"`，该模块加载时会打开 SQLite 与 LanceDB。同目录的 `LocalExtractor.ts` 用的是 `resolveDataDir()`。
- 建议：抽一个 `OCR/MediaDir.ts`，统一用 `resolveDataDir()` 与版本目录。删掉 MinerU 的默认参数。
- 置信度：高（重复事实）。是否需要加版本命名空间取决于缓存回收语义，需要先确认。

### [OCR1-12] P3 · C · 降级只记 debug 级日志

- 位置：`Lib/Native/CrashReporting.ts:59-61`（CA bundle 准备失败）、`:100-103`（崩溃标签未设置）；`LocalExtractorThread.ts:258-260`（模型修复检查失败）
- 证据：`log.debug({ module: "CrashReporting", err }, "Could not prepare native CA bundle")`。CA bundle 失败后，企业代理环境下 native 崩溃上报会因 TLS 校验失败悄悄丢失，只有 debug 日志。
- 规则：根目录 CLAUDE.md「错误处理」：每次降级必须 warn 记录原因。
- 建议：三处改 `log.warn`。
- 置信度：高。

### [OCR1-13] P3 · A/D · PaddleOCR 的重试策略与注释不一致，解析类错误也会重试并重传

- 位置：`PaddleOCR.ts:108-117`、`:136-137`、`:176-179`
- 证据：注释写“a refused request (bad token, file, quota) is not [retried]”，但 `shouldRetry` 只匹配消息里的 `failed: 40x/41x`。`:137` 抛出的 `submit refused: <code> <msg>` 和 Zod 解析错误（`jobSubmitResponseSchema.parse`、`layoutParsingResponseSchema.parse`）都不匹配，会重试 3 次。提交重试会重新读取并上传整份 PDF，下载重试会重下整个 JSONL。
- 建议：`shouldRetry` 额外排除 `ZodError` 和 `refused` 类错误，只重试网络错误、5xx、429。
- 置信度：中。AI Studio 对配额、令牌错误是走 HTTP 4xx 还是 200 加非零 `code`，没有实测。

### [OCR1-14] P3 · C · 小项汇总：旧注释、不可达分支、不安全断言、重复 import、无信号调用

- `MinerU.ts:369-373`：位于 `sleep` 之上的“Markdown → ContentRegion[]”注释块，描述的代码早已移到 `MarkdownToRegions`，是遗留注释。
- `GlmOcr.ts:78-80` 与 `:176-185`：`callGlmOcr` 允许只有 `layout_details` 而 `md_results` 为空的响应并称其为 fallback，调用方却对 `markdown == null` 直接抛错，该 fallback 不可达，第 176 行的注释说法有误导。
- `PaddleOCR.ts:226`：`(err as Error).message`。抛出非 Error 时输出 “undefined”，`GlmOcr.ts:210` 的写法 `err instanceof Error ? … : err` 才是正确的。
- `LocalExtractorThread.ts:30` 与 `:37`：对 `@/Lib/LocalModels/Download` 的两条 import 可合并。
- `LocalExtractorThread.ts:194-199`：`readLeadingText` 没有 `signal`（调用方 `Services/Ingestion/LocalMetadata.ts:70` 手里也没有 signal 传进来），取消时它仍会跑完，另外 `waitForModels()` 在模型未就绪时无法被取消。耗时短，影响小。
- 置信度：高。

## 已检查未发现问题的方面

- **worker 消息协议**：请求在 worker 内 `extractorRequestSchema.parse`，响应在主线程 `extractorResponseSchema.parse`，日志行再经 `workerLogRecordSchema`。`id` 由全局 `nextJobId++` 生成，响应按 id 匹配。回包解析失败走 `broken` → `failAll` → `terminate`。
- **pending 全部 reject**：`error`、`exit`、`messageerror`、看门狗、不可读消息五条路径都调用 `failAll`（范围问题见 OCR1-01）。`done()` 清理 abort 监听器、看门狗计时器并 `unref`，没有监听器或计时器泄漏。
- **Zod 校验开销**：主线程每次回包对全部 `ContentRegion` 做 `parse`。3000 个区域（每个 8 行）实测 `parse` 13 ms，`structuredClone` 33 ms，不构成瓶颈。
- **大 PDF 内存**：worker 只收文件路径，不经主线程拷贝 Buffer。逐页缓存在翻页时删除，下一页的 `ahead` 检测只保留一份。
- **原生库使用范围**：对 `@citemine/docext` 与 `Lib/Native/Docext` 的 grep 显示，`src/` 内仅 `Lib/Native/*`、`Providers/OCR/*`、`Providers/Discourse/*` 使用，`Lib/Errors/ErrorClassifier.ts` 与 `Lib/Server/About.ts` 只出现包名字符串。`scripts/` 内的使用不在约束之内。主线程加载 addon 仅在 `CrashReporting.ts`，文件头已说明。
- **provider 自包含**：OCR 目录内远程提供方之间不互相 import，共享的 `MarkdownToRegions`、`OcrMetadataAnnotator`、`PostProcessor`、`LayoutLabels` 属于同类别共享契约。
- **远程响应 Zod 解析**：MinerU、PaddleOCR、GLM-OCR 的 API 响应都经 Zod 校验（MinerU 的 `content_list_v2` 用 `safeParse` 并 warn）。未发现 `JSON.parse(...) as T` 或 `any`。
- **`LocalExtractor.ts` 为 829 行**：属于 `docs/plans/2026-11-17-large-file-cleanup.md` §6.4 记录的“留着不拆”例外（当时 799 行），按规则不报。该文件自记录以来增长了 30 行，需要拆分时应与 `extractWithLocalDocling` 一并处理。
- **ESLint**：对本范围内的 `LocalExtractor*.ts`、`MinerU.ts`、`PaddleOCR.ts`、`GlmOcr.ts` 与 `Lib/Native` 运行 `eslint`，无输出。
- **`PdfNativeText.ts`、`PdfTextGeometry.ts`、`PdfFigureRegions.ts`**：已阅读，未发现可触发的缺陷。空数组下的 `Math.min(...)`、除零等路径都有调用方守卫。
