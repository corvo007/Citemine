# 交付记录：b5-sse-replay（SSE 重连回放边界修复）

## 1. 处理的条目

1. **INF-01（复核 P2 高）**
   - **根因**：`TaskRegistry.attachObserver` 在同步循环中把 `recentEvents` 逐条写入 `createObserverSseResponse` 提供的 `SseWriter`，而该 `write` 函数对所有入队事件统一施加 `MAX_QUEUED_EVENTS = 500` 的背压上限。回放超过 500 条时，写入队列在循环期间来不及消费，`queuedEvents` 在第 501 条同步触发背压断开，不发送 `done`；同时若客户端在 `setup` 尚未挂载观察者前断开，已断开的 `write` 仍会被加入 `task.observers`。
   - **做法**：在 `src/Lib/Pipeline/SSE.ts` 中区分回放阶段与实时阶段，`setup` 期间的写入不计入 `MAX_QUEUED_EVENTS`（改为 `queuedLiveEvents`，仅约束 `setup` 返回后的实时积压）；`setup` 结束后若 `disconnected` 为真则再次调用 `onDisconnect()` 清理观察者。
   - **改动文件**：`src/Lib/Pipeline/SSE.ts`

2. **INF-03 / FE2-05（P2）**
   - **根因**：`TaskRegistry` 原使用按条数裁剪的环形缓冲（超过 `MAX_BUFFER * 2 = 1000` 条时 `slice(-500)`），不区分增量事件与离散状态事件。长追问、批量上传或重索引重连时，早期的 `evidence`、`status` 与回答前缀被裁掉，导致页面重建时引用卡片消失或正文从中间开始。
   - **做法**：新增 `src/Lib/Pipeline/ReplayLog.ts`，以 `Map` 实现 O(1) 状态压缩日志：连续的 `answer_delta`（严格匹配 `{ text }`）合并为单条累计文本事件；`progress` 按主体（`level` + `workId` / `stage` / `toolName` / `provider`）覆盖旧记录并移至末尾，与前端按最后更新时间展示各论文和阶段最新进度的行为一致；其余离散事件（`status`、`evidence`、结果、错误等）完整保留且不按条数裁剪。`TaskRegistry` 改用 `ReplayLog`，并同步更新 `src/Routes/Papers.ts` 与 `docs/api-endpoints.md` 中的过时注释，在前端新增 `frontend/src/Lib/Sse/ReplayLog.test.ts` 验证压缩回放与实时流的等价性。
   - **改动文件**：
     - `src/Lib/Pipeline/ReplayLog.ts`（新增）
     - `src/Lib/Pipeline/TaskRegistry.ts`
     - `src/Routes/Papers.ts`（仅更新第 620 行注释）
     - `docs/api-endpoints.md`（仅更新第 32 行说明）
     - `frontend/src/Lib/Sse/ReplayLog.test.ts`（新增）

## 2. 回溯结果

- **后台任务与观察者模式**（`git log -S"MAX_QUEUED_EVENTS"`、`96a0d5e6`、`0ae5e868`；`CLAUDE.md`）：长任务经 `TaskRegistry` 在后台独立运行，SSE 仅是观察者，断开不取消任务；`MAX_QUEUED_EVENTS = 500` 引入的本意是防止慢速实时观察者导致内存积压，而非限制重连回放。
- **快搜与 DR 的既有重连路径**（`53848047`、`a6c977b6`、`src/Routes/Queries.ts:258-295`）：快搜与 DR 在运行期间持久化状态与事件，任务不启用内存缓冲（`buffer: false`），重连时由 `Queries.ts` 从数据库构造快照（`query_snapshot`）或按 `await write` 逐条回放后再挂接实时观察者。追问、论文上传、Zotero 任务、重索引与相关性说明（`QueryExplain`）均走 `TaskRegistry` 默认的内存缓冲，因此问题影响所有带缓冲的后台任务，不仅限于追问。
- **架构教训**：对应 `docs/architecture-lessons.md` 中的 #41/#43（避免按数量随意截断）与 #74（多步契约须在每条退出与重连路径走完）。
- **协作边界约束**：`FollowUpExecutor.ts`、`Queries.ts` 的重新生成路径等文件正由其他批次修改，本次将修复收敛在 `src/Lib/Pipeline/`，未改动 `FollowUpExecutor.ts` 与前端业务 reducer，避免冲突并统一覆盖全部缓冲任务类型。

## 3. 调研证据

1. **Hono `streamSSE` 与 `StreamingApi` 源码**（仓库内 `node_modules/hono/dist/helper/streaming/sse.js` 与 `node_modules/hono/dist/utils/stream.js`，来源质量：高）
   - 结论：`streamSSE` 基于 Web `TransformStream` 构建，`writeSSE` 内部调用 `await this.writer.write(encoded)`，受可读端拉取速率的背压控制；在 `setup` 中同步循环调用不等待的 `write` 时，所有写入在首个微任务消费前便全部入队，使 `queuedEvents` 在 501 条时必然越界，与客户端实际网速无关。
2. **WHATWG HTML Living Standard（Server-sent events）与业界可恢复流模式**（来源：WHATWG SSE 规范、Vercel `resumable-stream`、Redis Streams 游标回放，来源质量：高/中）
   - 结论：标准 SSE 的 `Last-Event-ID` 依赖服务端保留足够历史以补发缺失区间；在流式文本生成场景（如 Vercel `resumable-stream`）中，重放原始分片会导致缓存体积随 token 数线性膨胀，而「状态快照 + 实时增量」模式可在保持内存有界的同时避免早段丢失。
3. **反向检索（snapshot-then-subscribe 竞态与压缩等价性）**（来源质量：高）
   - 结论与应对：若采用异步逐条 `await write` 回放并在回放结束后再 `attachObserver`，等待网络 I/O 期间产生的实时事件会落入空档并丢失（`Queries.ts` 非快照路径即有此特点）。因此保持同步读取当前压缩日志并紧接着挂接观察者的原子顺序，避免漏事件；同时通过免除 `setup` 阶段的实时背压计数，防止大于 500 条的合法回放（如 600 篇论文上传）被切断。
   - 性能反证：初版 `ReplayLog` 在每次 `progress` 追加时对数组调用 `findIndex` 并重复执行 Zod `safeParse`，在 600 篇论文、每篇 5 次更新（3,000 条事件）的实测中退化为 O(N²) 并触发超 10 秒卡顿。改为基于 `Map` 的 O(1) 删除重插与末尾键跟踪后，同类场景毫秒级完成。

## 4. 实现决定

1. **在 `TaskRegistry` 中引入 `ReplayLog` 状态压缩，而非仅扩大 `MAX_BUFFER` 或在 `FollowUpExecutor` 单独落库**
   - 备选方案 A：调大 `MAX_BUFFER`（如 5000）。排除原因：更长回答或批量任务仍会复现截断，复核报告已明确否定。
   - 备选方案 B：仅在 `FollowUpExecutor` 中增量落库并构造追问专用快照。排除原因：无法解决论文上传、Zotero 导入、重索引等同样使用 `TaskRegistry` 缓冲的任务，且会触碰并行批次正在修改的 `FollowUpExecutor.ts`。
   - 选择理由：`ReplayLog` 作为纯领域无关的状态压缩日志，将连续 `answer_delta` 合并为一条累计文本、将同主体 `progress` 折叠为最新一条，一次修复覆盖所有缓冲任务，且不改变现有 SSE 协议格式，前端与 CLI 无需协议迁移。
2. **在 `SSE.ts` 中豁免 `setup` 阶段的实时背压计数，保留实时阶段 `MAX_QUEUED_EVENTS = 500`**
   - 备选方案：改为 `await attachObserver` 逐条等待写入。排除原因：异步等待期间实时事件可能丢失或乱序，且所有调用方路由均需改为异步。
   - 选择理由：回放阶段的数据量已由 `ReplayLog` 约束在任务状态规模内；仅对 `setup` 返回后的实时写入计数，既保证超过 500 篇论文的合法重连不断开，又完整保留慢速实时客户端的背压保护。
3. **不修改 `Turn.ts` 的 `answer_delta` 追加语义**
   - 理由：前端 `useFollowUps` 在重载或重连运行中追问时，数据库中的运行中回合回答为空，页面从空状态开始接收压缩后的累计 `answer_delta` 与后续实时分片，追加语义与连续在线流完全一致；若改为按 `replay` 覆盖，反而会在多工具步场景下丢失前段文本。

## 5. 验证

### 复现与边界实测

脚本位于临时目录 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b5-sse-replay/`（`repro.mts`、`verify.mts`，使用真实 Hono、`TaskRegistry`、`SSE.ts` 与 `ReplayLog.ts`）：

**修复前（`repro.mts`）：**

| 生成事件数 | 收到总数 | 回放条数 | 收到 done | 增量拼接等于实时 | 证据完整 | 最终答案一致 |
|---:|---:|---:|---|---|---|---|
| 499 | 501 | 499 | 是 | 是 | 是 | 是 |
| 500 | 502 | 500 | 是 | 是 | 是 | 是 |
| 501 | 500 | 500 | **否** | **否** | 是 | **否** |
| 700 | 500 | 500 | **否** | **否** | 是 | **否** |
| 1,001 | 502 | 500 | 是 | **否** | **否** | 是 |
| 5,000 | 500 | 500 | **否** | **否** | **否** | **否** |

**修复后（`repro.mts`）：**

| 生成事件数 | 收到总数 | 回放条数 | 收到 done | 增量拼接等于实时 | 证据完整 | 最终答案一致 |
|---:|---:|---:|---|---|---|---|
| 499 | 9 | 7 | 是 | 是 | 是 | 是 |
| 500 | 9 | 7 | 是 | 是 | 是 | 是 |
| 501 | 9 | 7 | 是 | 是 | 是 | 是 |
| 700 | 9 | 7 | 是 | 是 | 是 | 是 |
| 1,001 | 9 | 7 | 是 | 是 | 是 | 是 |
| 5,000 | 9 | 7 | 是 | 是 | 是 | 是 |

**额外边界实测（`verify.mts`）：**
- **Case 1（600 篇论文 × 5 步 = 3,000 原始事件，压缩后 601 条 > 500 上限）**：收到 603 条事件（600 篇均停在 step 5 且顺序完全一致 + `status` + `upload_result` + `done`），未触发背压断开。
- **Case 2（重索引 2,000 次 `progress`）**：压缩为 1 条最新进度（`done: 2000`），完整收到 `reindex_result` 与 `done`。
- **Case 3（慢速实时观察者不读取响应体，推送 600 条实时事件）**：触发 `"Observer backpressure limit reached, detaching"`，`onDisconnect` 被调用 1 次，确认实时背压保护有效。
- **Case 4（客户端在异步 `setup` 完成前断开）**：`setup` 结束后 `onDisconnect` 被再次调用，无残留死观察者。

### 仓库检查命令

- `npx prettier --write src/Lib/Pipeline/ReplayLog.ts src/Lib/Pipeline/SSE.ts src/Lib/Pipeline/TaskRegistry.ts src/Routes/Papers.ts frontend/src/Lib/Sse/ReplayLog.test.ts`：完成。
- `yarn format:check`：仅报主干基线已有的 `src/Providers/CLAUDE.md`，本次改动文件无格式问题。
- `yarn typecheck`：通过（后端 `tsc --noEmit`、数据库 schema 检查、前端 `tsc -b`）。
- `yarn lint`：通过（0 error、0 warning）。
- `yarn --cwd frontend vitest run --maxWorkers=2 --testTimeout=15000`：**83 个测试文件、361 项测试全部通过**（含新增 `frontend/src/Lib/Sse/ReplayLog.test.ts` 的 3 项测试，覆盖追问长流多断点重连、50 篇论文上传重连、Zotero 导入重连与持续在线流的逐字段等价对比）。注：首次默认全并发跑 `yarn test:frontend` 时因多 worktree 并行占用 CPU 导致 16 个无关组件测试触发默认 5 秒超时，限制并发为 `--maxWorkers=2` 后全套 83 文件全部一次通过。
- 独立端口守护进程端到端说明：由于当前多代理并行运行且本地未启动模拟 OpenAI 端到端夹具，本次以真实 Hono + `TaskRegistry` + `SSE.ts` 传输实测（`repro.mts`、`verify.mts`）叠加前端三类真实 reducer 单元测试（`ReplayLog.test.ts`）完成等效覆盖。

## 6. 提交

- `76d84e44`：`fix(sse): compact task replay log and exempt replay from live backpressure`（分支 `fix/b5-sse-replay`）

## 7. 未处理与风险

1. **未处理的相关问题（范围外）**：
   - 前端 `useFollowUps` 在流意外中断（无 `done`）时直接把追问标成 `error`，没有像快搜或 DR 那样自动重连；本次消除了服务端 500 条回放断线诱因，但网络瞬断后的前端自动重连属于前端状态机增强，未在本次顺手改动。
   - `src/Routes/Queries.ts:292` 的非快照回放路径仍为 `for (const event of replay.events) await write(...)` 后再 `attachObserver`，理论上在异步回放期间存在微小的实时事件空档（前端默认使用 `snapshot=1` 路径不受影响）。
2. **正式库同步**：本次未修改 `src/DB/Schema.ts`，正式数据库无需迁移或同步操作。
