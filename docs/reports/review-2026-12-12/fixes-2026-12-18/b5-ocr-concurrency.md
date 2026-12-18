# b5-ocr-concurrency 交付记录

## 1. 处理的条目

| 编号 | 根因 | 做法 | 改动文件 |
| --- | --- | --- | --- |
| **OCR1-01** | `LocalExtractorThread.ts` 将 `pending`、`lastNativeOp` 与看门狗计时器维护为全局状态，未绑定到具体 `Worker` 实例。旧工作线程在看门狗或消息错误触发 `terminate()` 后，若因原生调用阻塞而延迟发出 `exit` 或 `native_op`，`failAll()` 会遍历全局 `pending` 误杀新工作线程上的任务，且 `armWatchdog(oldWorker)` 会清掉新工作线程的看门狗并装入失效计时器。 | 为每个 `PendingJob` 绑定所属 `worker`；`failAll`、`stopLocalExtractor`、任务计数与响应回填均按 `job.worker === worker` 过滤；以 `WeakMap<Worker, string>` 按线程隔离 `lastNativeOp`；对非当前活跃 `thread` 的 `armWatchdog`、`native_op`、`system` 消息直接忽略；仅当 `warmedThread === worker` 时才清空预热标记。 | `src/Providers/OCR/LocalExtractorThread.ts` |
| **X3-03** | `Services/Ingestion/OCR.ts` 的 `race()` 仅向各 OCR 提供方传递调用方 `signal`，未在 `Promise.any` 产生赢家后取消其余在途提供方，导致输家继续轮询消耗 API 额度或继续占用本地提取工作线程。 | 在 `race()` 内创建独立的 `AbortController`，通过 `AbortSignal.any([signal, raceAc.signal])` 合并后传给各提供方，并在 `finally` 中调用 `raceAc.abort()`；对因竞速输家取消产生的错误不标记 trace span 为 `error`，改为记录 `cancelled_by_race_winner=true`。 | `src/Services/Ingestion/OCR.ts` |
| **顺带遗留（MinerU `.PDF` 大小写）** | `MinerU.ts:297` 使用大小写敏感的 `basename(pdfPath, ".pdf")`，输入大写 `.PDF` 时未剥离扩展名，生成 `media/<name>.PDF/` 目录，与其余 OCR 提供方及 `Ingestion.ts` 清理路径不一致。 | 改为 `basename(pdfPath).replace(/\.pdf$/i, "")`，与 `LocalExtractor.ts`、`PaddleOCR.ts`、`GlmOcr.ts` 及 `Ingestion.ts` 保持一致。 | `src/Providers/OCR/MinerU.ts` |

## 2. 回溯结果

- **本地提取工作线程设计**（提交 `97b33d81`、`efb6252c`）：`@citemine/docext` 的模型与 MuPDF 上下文为进程级单例，所有本地 PDF 抽取统一运行在单一 worker 线程上（`LocalExtractorThread.ts`），并通过 `efb6252c` 引入看门狗与崩溃遥测。本次修复保留单活跃工作线程架构不变，仅将作业归属、心跳与看门狗状态收口至具体 `Worker` 实例。
- **OCR 竞速模式与取消传递**（提交 `6113081c`、`docs/architecture-lessons.md` 教训 #23–#26、历史会话记录）：竞速模式用于让本地提取与云端 OCR 并行取最快结果；同类竞速模块 `SciHub.ts:124-145` 已采用局部 `AbortController` + `AbortSignal.any` 在首个成功返回后立即取消其余分支。`OCR.ts` 的 `recordOcr()` 已忽略 `error.name === "AbortError"`，因此取消输家不会污染失败率统计或触发 Sentry 上报。
- **媒体目录命名一致化**：全局检索 `src/` 内所有 `basename` 调用，`LocalExtractor.ts:179`、`GlmOcr.ts:218`、`PaddleOCR.ts:234`、`Ingestion.ts:490` 均已使用 `basename(...).replace(/\.pdf$/i, "")`，仅 `MinerU.ts:297` 残留大小写敏感写法。

## 3. 调研证据

- **Node.js `worker_threads` 终止语义**（来源：Node.js 官方运行语义与仓库 `src/Providers/OCR/LocalExtractorThread.ts`；质量：高）：当 worker 正在执行同步原生扩展调用时，`worker.terminate()` 需等待控制权回到 JavaScript 后才真正终止线程并发出 `exit`，因此旧 worker 的 `exit` 与已排队消息在新 worker 启动后到达属于可预期竞态。
- **`Promise.any` 与 `AbortSignal.any` 行为**（来源：仓库 `src/Providers/PdfSource/SciHub.ts:124-145` 及 Node 24 实测；质量：高）：反向核查了两个潜在风险，一是输家在 `Promise.any` 结束后因 `raceAc.abort()` 抛出异常是否会引发 `unhandledRejection`（实测 `Promise.any` 已挂载全部 rejection 处理，无未处理拒绝），二是被取消的输家是否会误报遥测或错误 span（`recordOcr` 已排除 `AbortError`，span 已区分竞速取消与真实失败）。
- **四家 OCR 提供方取消错误类型核查**（来源：`src/Providers/OCR/{LocalExtractor,MinerU,PaddleOCR,GlmOcr}.ts`；质量：高）：四家提供方在收到 `signal` 取消时均抛出 `name === "AbortError"` 的异常。

## 4. 实现决定

1. **`lastNativeOp` 归属隔离（OCR1-01）**：
   - 备选方案：仅在 `failAll` 按 `worker` 过滤并在 `native_op` 开头判断 `thread !== worker`，保留全局 `lastNativeOp` 字符串。
   - 选择方案：使用 `WeakMap<Worker, string>` 按 `Worker` 实例记录 `lastNativeOp`，同时过滤 `pending`、`armWatchdog`、`system` 与 `warmedThread`。
   - 理由：彻底避免旧线程的迟到遥测或失败上报读取到新线程的操作标签，且 `WeakMap` 在旧 `Worker` 回收后自动释放，无内存泄漏风险。
2. **竞速模式 `raceAc.abort()` 放置位置（X3-03）**：
   - 备选方案：仅在 `Promise.any` 成功返回后调用 `raceAc.abort()`。
   - 选择方案：放在 `finally` 块中，保证无论赢家胜出还是异常退出均清理剩余在途请求，同时保留 `catch` 块中对外部 `signal?.aborted` 的原始判断。
   - 理由：符合第一原则 8 与教训 #74（每条退出路径均完成契约）。

## 5. 验证

### 静态检查与格式化

- `npx prettier --write src/Providers/OCR/LocalExtractorThread.ts src/Services/Ingestion/OCR.ts src/Providers/OCR/MinerU.ts`：通过（3 个文件均符合规范）。
- `yarn typecheck`（后端 `tsc --noEmit` + `db-sql --check` + 前端 `tsc -b`）：通过。
- `yarn lint`（`eslint src/ frontend/src/`）：通过。
- `yarn format:check`：仅报基线已有的 `src/Providers/CLAUDE.md`，本次改动的 3 个文件无新增格式问题。

### 隔离环境修复前后对照实测

脚本位于 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b5-ocr-concurrency/`，均以独立 `CITEMINE_DATA_DIR` 与 `DO_NOT_TRACK=1` 运行，未触碰正式 `data/` 与 `:3000`。

1. **OCR1-01（`repro-ocr1-01.mts`）**：通过 `node:module` `registerHooks` 仅对 `LocalExtractorThread.ts` 注入可控 `FakeWorker`，直接运行真实 `LocalExtractorThread.ts` 模块。
   - 场景 1（旧 worker 迟到 `exit(1)` 与新 worker 作业并发）：
     - 修复前：`job2` 被错误拒绝（`Local PDF extraction thread exited (code 1)`）。
     - 修复后：`job2` 正常完成并返回 `"Paper 2 leading text"`。
   - 场景 2（旧 worker 迟到 `native_op` 干扰新 worker 看门狗）：
     - 修复前：`w4WatchdogCleared=true, watchdogReplaced=true, job4TimedOut=false`（新 worker 看门狗被清掉并替换为无操作计时器）。
     - 修复后：旧 worker 的 `native_op` 被忽略，新 worker 看门狗保持有效，到期后正常触发 `TimeoutError`（`Local extraction worker stalled during ocr:leading_text for 120000ms`），且 `lastNativeOp` 未被旧 worker 污染。
2. **X3-03（`repro-x3-03.mts`）**：通过 `registerHooks` 注入一快一慢两个 OCR 提供方，直接运行真实 `Services/Ingestion/OCR.ts` 的 `parsePdf()`。
   - 场景 1（快提供方 30ms 胜出，慢提供方 300ms）：
     - 修复前：`slowSawSignal=false, slowAbortEventFired=false, slowFinishedNormally=true`。
     - 修复后：`slowSawSignal=true, slowAbortEventFired=true, slowSignalAbortedAtFinish=true, slowFinishedNormally=false, unhandledRejections=0`。
   - 场景 2（调用方主动取消）：两个提供方均收到 abort（`callerAbortBothReceived=2`），`parsePdf` 抛出 `AbortError`，无未处理拒绝。
3. **MinerU `.PDF` 大小写（`repro-mineru-case.mts`）**：启动本地模拟 MinerU HTTP 服务，返回含 `images/fig1.png` 与 `full.md` 的 ZIP，传入 `UPPER_SAMPLE.PDF` 调用真实 `parsePdfWithMineru()`。
   - 修复前：`expectedExists=false, buggyExists=true`（写入 `media/UPPER_SAMPLE.PDF/fig1.png`）。
   - 修复后：`expectedExists=true, buggyExists=false`（写入 `media/UPPER_SAMPLE/fig1.png`）。

## 6. 提交

分支 `fix/b5-ocr-concurrency`，3 个原子提交：

1. `5b918c40`: `fix(ocr): scope local extractor thread state and failures to owning worker`
2. `0802a36b`: `fix(ocr): abort losing OCR providers when race mode produces a winner`
3. `3ce1c1bd`: `fix(ocr): strip .pdf extension case-insensitively in MinerU media directory`

## 7. 未处理与风险

- **相关但超出本批范围的审查项**（未顺手修改）：
  - **OCR1-02 / OCR1-03 / OCR1-08**：本地提取 worker 在预热/预检期间的取消响应、关停 `terminate()` 超时兜底，以及单看门狗被并发任务心跳互相续期的问题。
  - **OCR1-04 / OCR1-05 / OCR1-06 / X3-07**：MinerU `timeoutMs` 未接通、申请上传地址与轮询请求未传 `signal` 且使用不可取消的 `sleep`、PaddleOCR/GLM-OCR 图片串行下载未传 `signal`。其中 MinerU 轮询在被 `raceAc.abort()` 取消时，若恰好处于 `requestUploadUrl`、单次轮询 fetch 或 3 秒 `sleep` 窗口内，要等该窗口结束后才退出，待 OCR1-05 / X3-07 修复后即可实现即时中断。
  - **OCR1-11**：三家远程 OCR 提供方的媒体目录推导重复且直接导入 `DB/Client`（抽取公共 `MediaDir.ts` 可后续统一处理）。
- **数据库同步**：本次未修改 `src/DB/Schema.ts`，正式库无需迁移。
