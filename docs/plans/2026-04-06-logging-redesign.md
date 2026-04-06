# 日志系统改造设计文档

> 日期：2026-04-06
> 状态：设计完成，待实施
> 前置依赖：无（可独立实施，与前端开发并行）

## 1. 问题定义

CiteMine 同时作为 API Server 和 CLI 工具运行，但当前日志系统无法满足双模式需求：

1. **Services/ 内 122 处 `console.warn/log/error`（27 个文件）缺少 requestId / queryId**，并发请求时无法区分日志来源
2. **Logger.ts monkey-patch `console.*`** 是全局状态——无法为不同请求注入不同上下文，CLI 模式下用户输出也被劫持加了时间戳前缀
3. **CLI.ts 166 处裸 ANSI console.log** 与 Services/ 的日志格式不统一
4. 没有 `--quiet` / `--silent` 级别控制，也没有 stderr/stdout 分离

**成功标准**：
- 所有诊断日志自动携带 queryId/requestId 上下文
- 终端输出 + 日志文件双写（daily rotation, 7 天保留）
- CLI 和 API 模式统一的日志格式
- `--verbose` / `--quiet` / `--silent` 级别控制
- 数据输出（搜索结果、表格）不受日志级别影响

## 2. 调研发现

### 2.1 业界双模式日志实践

主流 Node.js 双模式项目分两层处理：
- **内部运维日志**：npm 用 npmlog（全走 stderr）、Prisma 用 `debug` 库（stderr, `DEBUG=prisma:*`）、Fastify 内置 pino
- **用户可见输出**：直接 stdout，带格式化

关键惯例：**stderr 放日志，stdout 放数据**。npm、debug、oclif 都选了 stderr-first，这是事实标准。`mycli search "cancer" | jq .results` 要求 stdout 是干净的数据通道。

| 工具 | 用户输出 | 诊断日志 | 关键设计 |
|------|---------|---------|---------|
| npm | stdout（少） | stderr（npmlog 默认） | 进度/警告/info 全走 stderr |
| pnpm | stderr（reporter） | stderr（bole → reporter） | 结构化事件 → reporter → ansi-diff |
| oclif | `stdout()` | `stderr()` + `debug` | 显式分两个函数 |
| Prisma | stdout | stderr（`DEBUG=prisma:*`） | `@prisma/debug` 包装 debug 模块 |
| Fastify | N/A | pino child logger per request | 内置 pino，自动 requestId 绑定 |
| Hono | N/A | console.log（默认） | 生产用 hono-pino |
| NestJS | N/A | stdout/stderr 按级别分 | ConsoleLogger 门面 + 可插拔后端 |

来源：[npm/npmlog](https://github.com/npm/npmlog), [oclif UX](https://github.com/oclif/core/blob/main/src/ux/README.md), [Fastify Logging](https://fastify.dev/docs/latest/Reference/Logging/), [12 Factor CLI Apps](https://medium.com/@jdxcode/12-factor-cli-apps-dd3c227a0e46)

### 2.2 pino 生态

pino 是 Node.js 性能最强的结构化日志库（3.3KB min+gzip），Fastify 的默认 logger。

**多目标 transport**（v7+）：每个 target 跑在独立 worker 线程，互不阻塞主线程：
```typescript
pino.transport({
  targets: [
    { target: 'pino-pretty', level: 'info', options: { destination: 2 } },  // stderr
    { target: 'pino-roll', level: 'debug', options: { file: 'logs/app', frequency: 'daily', limit: { count: 7 } } },
  ],
})
```

**关键约束**：`logger.level` 必须 ≤ 所有 target 中最低的 level，否则消息在主线程就被过滤。

**Child logger**：`logger.child({ queryId })` 绑定上下文，所有后续 `.info()` / `.warn()` 自动带上。不创建新 transport——JSON 流过相同的 worker 线程。

**pino-roll**（pino 作者维护）：daily rotation + 保留天数，替代当前 Logger.ts 手写的 `cleanOldLogs()`。

来源：[pino transport docs](https://getpino.io/#/docs/transports), [pino-roll](https://github.com/flarelabs-net/pino-roll)

### 2.3 AsyncLocalStorage 上下文传播

Node.js 16.4+ 稳定 API，~7% 吞吐量开销（HTTP 工作负载），Node.js 24 重写后进一步优化。

**Proxy 模式**（Fastify/NestJS 社区验证）：
```typescript
const baseLogger = pino(transport)
export const log = new Proxy(baseLogger, {
  get(target, prop) {
    target = als.getStore()?.get('logger') ?? target
    return Reflect.get(target, prop)
  },
})
```

任何模块 `import { log } from '@/Lib/Logger'` → `log.info('msg')` 自动带上当前请求的 queryId/requestId，零参数传递。

来源：[LogRocket Pino + ALS](https://blog.logrocket.com/logging-with-pino-and-asynclocalstorage-in-node-js/), [Dash0 Contextual Logging](https://www.dash0.com/guides/contextual-logging-in-nodejs)

### 2.4 CLI --quiet/--silent 惯例

| flag | npm 行为 | pino 映射 |
|------|---------|----------|
| `--verbose` / `-v` | loglevel=verbose | level='debug' |
| 默认 | loglevel=notice | level='info' |
| `--quiet` / `-q` | loglevel=warn | level='warn' |
| `--silent` | loglevel=silent | level='silent' |

数据输出不受日志级别影响——`--quiet` 时搜索结果仍然显示，只是不显示进度信息。

来源：[npm config loglevel](https://docs.npmjs.com/cli/v10/using-npm/config#loglevel)

## 3. 设计讨论过程

### 3.1 日志库选型：pino

**选项**：自建轻量 logger / consola / pino

用户直接选择 pino——"实现成熟，功能多"。consola 虽然双模式开箱即用，但缺少 AsyncLocalStorage 原生支持和 worker 线程 transport。自建方案需要重新实现 JSON 格式化、pretty-print 切换、child logger 等成熟功能。pino 是 Fastify 默认 logger，Node.js 生态验证最充分。

### 3.2 上下文传播：ALS + 显式 logger 混合

**选项**：
- A. `ctx.log(level, msg)` — PipelineContext 加 log 方法（CLAUDE.md 原提议）
- B. AsyncLocalStorage 自动传播
- C. 混合——ALS 做底层传播，显式 logger 做 API

用户选择 C。理由：ALS 解决 "ContentStore/OCR/Download 等不接收 PipelineContext 的函数也需要上下文" 的穿透问题；显式 `log.info()` 比隐式 `console.log()` 可读性更好。PipelineContext 的 ProgressReporter 继续负责结构化进度事件（SSE 推送），不与 pino 日志混淆。

### 3.3 CLI 与 Services 输出统一

用户指出："如果选 C（CLI 保持 console, Services 用 pino），CLI 的输出和服务层的输出格式不就不统一吗？"

解决方案：**CLI 也用 pino**，配 pino-pretty。两种模式都用 pino，只是 transport 配置不同。日志走 stderr（pino-pretty 格式化），数据输出走 stdout。格式统一。

### 3.4 所有输出终端 + 文件双写

用户要求："所有的都应该终端输出+记录日志文件，方便后续排查和实时监控"。

方案：**一切都走 pino**。数据输出用 `log.info({ output: true }, formattedText)` 标记，pino-pretty 对 `output: true` 的消息只显示 message（不加时间戳/级别前缀），文件里全是结构化 JSON。后续 `jq 'select(.output==true)'` 可回放用户看到的内容。

### 3.5 日志级别控制

用户要求支持 --quiet/--silent flag 和 LOG_LEVEL 环境变量。

映射：`--verbose` → debug, 默认 → info, `--quiet` → warn, `--silent` → silent, `LOG_LEVEL` → API 模式。数据输出（`output: true`）不受日志级别影响，始终显示。

## 4. 设计方案

### 4.1 架构总览

```
                          ┌─────────────────────────────────┐
                          │         pino base logger         │
                          │   (multi-target transport)       │
                          │                                  │
                          │  Target 1: pino-pretty → stderr  │
                          │  Target 2: pino-roll → JSON file │
                          └──────────┬──────────────────────┘
                                     │
              ┌──────────────────────┼──────────────────────┐
              │                      │                      │
     ALS Proxy Logger          out() 函数              直接 import
     (auto queryId)        (output: true 标记)        (无上下文场景)
              │                      │                      │
         Services/              CLI.ts                 Entry.ts
         Routes/             数据展示层                 启动日志
```

### 4.2 核心模块：`src/Lib/Logger.ts`（完全重写）

```typescript
import pino from 'pino'
import { AsyncLocalStorage } from 'node:async_hooks'

// ─── AsyncLocalStorage ─────────────────────────────────────────
export const logContext = new AsyncLocalStorage<Map<string, unknown>>()

// ─── Transport 配置 ─────────────────────────────────────────────
function createTransport(mode: 'api' | 'cli', level: string) {
  if (process.versions.electron) {
    // Electron: 主线程 multistream，避免 worker thread 模块解析问题（§6.3）
    const pretty = require('pino-pretty')({ colorize: true, destination: 2, ... })
    return pino.multistream([
      { stream: pretty, level },
      { stream: pino.destination({ dest: 'data/logs/app.log', mkdir: true }), level: 'debug' },
    ])
  }

  // Node.js: worker thread transport
  return pino.transport({
    targets: [
      // Target 1: 自定义 split transport（诊断 → stderr pino-pretty，数据 → 跳过）
      {
        target: './Lib/SplitTransport.mjs',
        level,
        options: { prettyOptions: { translateTime: 'HH:MM:ss.SSS', ignore: 'pid,hostname,output' } },
      },
      // Target 2: 日志文件 (JSON, daily rotation)
      {
        target: 'pino-roll',
        level: 'debug',  // 文件记录所有级别（包括 output）
        options: {
          file: 'data/logs/app',
          frequency: 'daily',
          dateFormat: 'yyyy-MM-dd',
          mkdir: true,
          limit: { count: 7 },
        },
      },
    ],
  })
}

// ─── Logger 实例 ────────────────────────────────────────────────
let baseLogger: pino.Logger
let outputLogger: pino.Logger  // 独立 level，不受 --silent 影响（§6.2）

export function initLogger(opts: {
  mode: 'api' | 'cli'
  level?: string  // 'debug' | 'info' | 'warn' | 'error' | 'silent'
}) {
  const level = opts.level ?? 'info'
  baseLogger = pino(
    { level: 'debug', timestamp: pino.stdTimeFunctions.isoTime },  // transport 侧收所有
    createTransport(opts.mode, level),
  )
  baseLogger.level = level  // 主 logger 按用户请求过滤
  outputLogger = baseLogger.child({}, { level: 'info' })  // output 始终写入
}

// ─── ALS Proxy Logger ──────────────────────────────────────────
// 任何模块 import { log } → 自动获取当前请求的 child logger
export const log: pino.Logger = new Proxy({} as pino.Logger, {
  get(_target, prop) {
    const store = logContext.getStore()
    const contextLogger = store?.get('logger') as pino.Logger | undefined
    const target = contextLogger ?? baseLogger
    return Reflect.get(target, prop, target)
  },
})

// ─── 上下文注入辅助 ────────────────────────────────────────────
export function runWithLogContext(
  bindings: Record<string, unknown>,
  fn: () => Promise<void> | void,
) {
  const child = baseLogger.child(bindings)
  const store = new Map<string, unknown>()
  store.set('logger', child)
  return logContext.run(store, fn)
}

// ─── 数据输出（不受日志级别影响）─────────────────────────────────
// CLI 搜索结果、表格、DR 报告等用户请求的数据
export function out(text: string) {
  process.stdout.write(text + '\n')              // 终端始终显示（stdout）
  outputLogger.info({ output: true }, text)      // 日志文件始终记录（绕过 --silent）
}
```

### 4.3 API 模式集成

**Entry.ts**：
```typescript
import { initLogger, log } from '@/Lib/Logger'
initLogger({ mode: 'api', level: process.env.LOG_LEVEL ?? 'info' })
log.info('Server starting')
```

**Hono 中间件**（替代 RequestLogger.ts）：
```typescript
import { logContext, log } from '@/Lib/Logger'

export async function loggerMiddleware(c: Context, next: Next) {
  const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  c.set('requestId', requestId)

  const child = log.child({ requestId, method: c.req.method, path: c.req.path })
  const store = new Map<string, unknown>()
  store.set('logger', child)

  return logContext.run(store, async () => {
    const start = performance.now()
    try {
      await next()
      log.info({ status: c.res.status, durationMs: Math.round(performance.now() - start) }, 'request complete')
    } catch (err) {
      log.error({ err, durationMs: Math.round(performance.now() - start) }, 'request failed')
      throw err
    }
  })
}
```

**PipelineContext**（查询级上下文追加）：
```typescript
// createPipelineContext 内部
logContext.run(store => {
  // 追加 queryId 到当前 ALS 上下文
  const parent = store?.get('logger') ?? baseLogger
  const child = parent.child({ queryId, libraryId })
  store.set('logger', child)
}, fn)
```

此后 Services/ 内任何深度的函数调用 `log.info('msg')` 都自动带上 `requestId + queryId + libraryId`。

### 4.4 CLI 模式集成

**CLI.ts 初始化**：
```typescript
import { initLogger, log, out } from '@/Lib/Logger'

// 根据 flag 确定日志级别
const level = args.silent ? 'silent' : args.quiet ? 'warn' : args.verbose ? 'debug' : 'info'
initLogger({ mode: 'cli', level })
```

**输出分类**：

| 当前 CLI 代码 | 类别 | 改为 |
|---|---|---|
| `console.log(\`${G}Created library:${X} ...\`)` | 数据输出 | `out(...)` |
| `console.log(\`\n  ${B}Libraries${X}\n\`)` | 数据输出（表头） | `out(...)` |
| `console.error(\`${R}Error:${X} ...\`)` | 错误日志 | `log.error(...)` |
| `console.log(\`Searching ...\`)` | 进度日志 | `log.info(...)` |

### 4.5 SSE 与 pino 的关系

SSE 和 pino 是正交的两个通道，面向不同消费者：

```
Services/ 层产出两类信息
│
├─ 诊断日志 → log.info/warn/error (pino)
│   ├─ 终端 (pino-pretty → stderr)
│   └─ 文件 (pino-roll → JSON)
│
└─ 应用事件 → write("evidence", data) (SseWriter 协议)
    ├─ API 模式 → HTTP SSE stream → 前端浏览器渲染
    └─ CLI 模式 → local adapter → out() 终端展示
```

- **SSE** = 应用层事件协议（evidence、answer_delta、progress），消费者是前端 UI 或 CLI adapter
- **pino** = 运维日志（耗时、fallback、错误、缓存命中），消费者是开发者/运维

SseWriter 接口不变。CLI 的 SSE local adapter（`CLI.ts` 中的 `const write: SseWriter`）内部的 `console.log` 改为 `out()`（数据输出走 stdout），`console.error` 改为 `log.error()`。

### 4.6 ProgressReporter 保持不变

ProgressReporter 的职责是**结构化进度事件 → SSE 推送**，这和 pino 日志是正交的：
- ProgressReporter → SSE 事件（前端消费）
- pino → 日志文件 + 终端（运维/调试消费）

ProgressReporter 内部的 `console.log/warn/error`（logProgress 函数）替换为 `log.info/warn/error`，格式由 pino-pretty 统一处理。

### 4.7 日志级别与 output 的关系

```
                   --silent    --quiet    默认      --verbose
                   (silent)    (warn)    (info)    (debug)
  ─────────────────────────────────────────────────────────
  log.debug()        ✗          ✗         ✗         ✓
  log.info()         ✗          ✗         ✓         ✓
  log.warn()         ✗          ✓         ✓         ✓
  log.error()        ✓          ✓         ✓         ✓
  out() 数据输出      ✓          ✓         ✓         ✓   ← 始终显示
```

`out()` 绕过 pino level 过滤，直接 `process.stdout.write` + `baseLogger.info({ output: true })`。即使 `--silent`，用户请求的数据仍然显示（类似 npm `--silent` 下 `npm ls --json` 仍输出 JSON）。

### 4.8 日志文件格式

日志文件存储 JSON lines，每行一条记录：

```jsonl
{"level":30,"time":"2026-04-06T12:00:01.234Z","requestId":"req-abc","queryId":"q-123","module":"LocalRetrieval","msg":"FTS returned 42 candidates"}
{"level":30,"time":"2026-04-06T12:00:01.500Z","requestId":"req-abc","queryId":"q-123","module":"Reranker","msg":"Reranked 42 → top 10"}
{"level":30,"time":"2026-04-06T12:00:02.100Z","output":true,"msg":"  1. Paper Title (2024) — DOI: 10.1234/..."}
```

查询命令：
```bash
# 查看特定请求的所有日志
cat data/logs/app.2026-04-06.1.log | jq 'select(.queryId=="q-123")'

# 回放用户看到的数据输出
cat data/logs/app.2026-04-06.1.log | jq -r 'select(.output==true) | .msg'

# 只看错误
cat data/logs/app.2026-04-06.1.log | jq 'select(.level>=50)'
```

### 4.9 新增依赖

| 包 | 用途 | 体积 |
|---|------|------|
| `pino` | 核心日志库 | 3.3KB min+gz |
| `pino-pretty` | 终端彩色格式化（被 SplitTransport 内部调用） | 轻量 |
| `pino-roll` | 日志文件 daily rotation | 轻量 |
| `pino-abstract-transport` | 自定义 transport 基类（SplitTransport 用） | 轻量 |

不引入 `hono-pino`——CiteMine 的 Hono 中间件已有 RequestLogger.ts 的逻辑，直接用 pino + ALS 改写更轻量，无额外依赖。

## 5. 实施计划

### Phase 1：基础设施

**目标**：pino 实例 + SplitTransport + ALS proxy + `out()` 就位，API 和 CLI 都能启动。

**Step 1.1：安装依赖**
```bash
yarn add pino pino-pretty pino-roll pino-abstract-transport
yarn add -D @types/pino  # 如果需要（pino v9+ 自带 types）
```

**Step 1.2：新建 `src/Lib/SplitTransport.mts`**（~30 行）

自定义 pino transport：诊断日志 → stderr (pino-pretty)，`output: true` → 跳过（由 `out()` 直写 stdout）。

```typescript
import build from 'pino-abstract-transport'

export default async function (opts: { prettyOptions?: Record<string, unknown> }) {
  const pinoPretty = await import('pino-pretty')
  const pretty = pinoPretty.default.prettyFactory({
    colorize: true,
    translateTime: 'HH:MM:ss.SSS',
    ignore: 'pid,hostname,output,module',
    messageFormat: (log, messageKey) => {
      const mod = log.module ? `[${log.module}] ` : ''
      return `${mod}${log[messageKey]}`
    },
    ...opts.prettyOptions,
  })
  return build(async function (source) {
    for await (const obj of source) {
      if (!obj.output) {
        process.stderr.write(pretty(obj))
      }
    }
  })
}
```

**Step 1.3：重写 `src/Lib/Logger.ts`**（~80 行，替换原 105 行）

完整重写，导出：`initLogger()`、`log`（ALS proxy）、`out()`、`runWithLogContext()`、`logContext`。
详见 §4.2 的代码示例。关键点：
- `baseLogger` 构造时 `level: 'debug'`（transport 收所有），然后 `baseLogger.level = opts.level` 设主 logger 过滤
- `outputLogger = baseLogger.child({}, { level: 'info' })` 绕过 `--silent`
- `log` 是 Proxy，从 ALS 取 child logger
- better-sqlite3 的 `verbose` 回调在此文件导出 `sqliteVerbose()` 辅助函数

**Step 1.4：修改 `src/Entry.ts`**（~3 行改动）
```diff
-import { setupLogging } from "@/Lib/Logger";
+import { initLogger, log } from "@/Lib/Logger";

-setupLogging();
+initLogger({ mode: "api", level: process.env.LOG_LEVEL ?? "info" });

-console.log(`Server running on http://localhost:${PORT}`);
+log.info(`Server running on http://localhost:${PORT}`);
```
其他 Entry.ts 中的 `console.log/error`（startup、shutdown、orphan cleanup）→ `log.info/error`。

**Step 1.5：修改 `src/CLI.ts` 头部**（~10 行改动）

在 `import` 区域后、命令执行前，添加 `initLogger` 调用：
```typescript
import { initLogger, log, out } from "@/Lib/Logger";

// 解析全局 flag
const verbose = process.argv.includes("--verbose") || process.argv.includes("-v");
const quiet = process.argv.includes("--quiet") || process.argv.includes("-q");
const silent = process.argv.includes("--silent");
const cliLevel = silent ? "silent" : quiet ? "warn" : verbose ? "debug" : "info";

initLogger({ mode: "cli", level: cliLevel });
```
此步只改头部初始化，不改 166 处 console 调用（Phase 4 做）。

**验证**：
- `npx tsx src/Entry.ts` → 终端 stderr 看到 pino-pretty 格式日志 + `data/logs/` 有 JSON 文件
- `npx tsx src/CLI.ts library list` → 能正常运行（console 调用暂时不走 pino，但不报错）

---

### Phase 2：ALS 上下文注入

**目标**：requestId / queryId / libraryId 自动注入，Services/ 内的 `log.*()` 带上下文。

**Step 2.1：改写 `src/Lib/RequestLogger.ts`**（~20 行改动）

用 `logContext.run()` 包裹 `await next()`：
```typescript
import { logContext, log } from "@/Lib/Logger";

export async function requestLoggerMiddleware(c: Context, next: Next) {
  const requestId = generateRequestId();
  c.set("requestId", requestId);

  const child = log.child({ requestId, method: c.req.method, path: c.req.path });
  const store = new Map<string, unknown>();
  store.set("logger", child);

  return logContext.run(store, async () => {
    const start = performance.now();
    try {
      await next();
      log.info({ status: c.res.status, durationMs: Math.round(performance.now() - start) }, "request complete");
    } catch (err) {
      log.error({ err, durationMs: Math.round(performance.now() - start) }, "request failed");
      throw err;
    }
  });
}
```
删除 `logRequest()` 和 `logOperation()`（不再需要）。

**Step 2.2：修改 `src/Lib/PipelineContext.ts`**（~10 行改动）

`createPipelineContext` 不直接调 `logContext.run()`（它是工厂函数，不控制执行作用域）。改为导出一个 wrapper：
```typescript
import { runWithLogContext } from "@/Lib/Logger";

/** Run a function within a pipeline's ALS context (queryId + libraryId). */
export function runInPipelineContext(
  opts: Parameters<typeof createPipelineContext>[0],
  fn: (ctx: PipelineContext) => Promise<void>,
) {
  const ctx = createPipelineContext(opts);
  return runWithLogContext({ queryId: opts.queryId, libraryId: opts.libraryId }, () => fn(ctx));
}
```

**Step 2.3：修改调用侧注入 ALS**

| 调用侧 | 文件 | 改动 |
|--------|------|------|
| Query 执行 | `QueryExecutor.ts:61` | `const ctx = createPipelineContext(...)` → `return runInPipelineContext(opts, async (ctx) => { ... })` |
| DR 执行 | `Orchestrator.ts:91` | 在 `deepResearchExecute` 开头包裹 `runWithLogContext({ queryId }, async () => { ... })` |
| Paper 上传 | `Routes/Papers.ts` | 在 `startBackgroundTask` executor 内包裹 `runWithLogContext({ taskId }, ...)` |
| CLI search | `CLI.ts:538` | `await runWithLogContext({ queryId }, () => executeQuery(...))` |
| CLI dr | `CLI.ts:802` | `await runWithLogContext({ queryId }, () => deepResearchExecute(...))` |

**验证**：
- 在 `LocalRetrieval.ts` 开头临时加 `log.info("test")` → 发一个查询请求 → 确认日志输出包含 `requestId` + `queryId`
- 通过 CLI 发一个查询 → 确认日志包含 `queryId`（无 `requestId`，因为 CLI 没有 HTTP 请求）

---

### Phase 3：Services/ 迁移（122 处，27 个文件）

**目标**：所有 Services/ 内的 `console.*` → `log.*`。

**通用规则**：
- 每个文件头部加 `import { log } from "@/Lib/Logger"`
- `console.log("[Module] msg")` → `log.info({ module: "Module" }, "msg")`（去掉 `[Module]` 前缀，改为结构化字段）
- `console.warn(...)` → `log.warn(...)`
- `console.error(...)` → `log.error(...)`
- 高频 per-item 日志降级为 `log.debug`（cache hits、duplicate skips、per-batch timing）

**按批次执行**（每批一个 commit，便于 review）：

**Batch A — DR 管线（38 处，5 文件）**：

| 文件 | 数量 | level 分布 |
|------|------|-----------|
| `Writer.ts` | 21 | 3 debug, 7 info, 9 warn, 1 error, 1 debug |
| `AgentLoop.ts` | 10 | 2 debug, 3 info, 5 warn |
| `Orchestrator.ts` | 7 | 1 info, 6 warn |
| `Tools.ts` | 4 | 2 debug, 1 info, 1 warn |
| `Evaluator.ts` | 2 | 2 warn |
| `ResearchAgent.ts` | 1 | 1 warn |

**Batch B — 入库管线（28 处，7 文件）**：

| 文件 | 数量 | level 分布 |
|------|------|-----------|
| `Zotero.ts` | 13 | 1 debug, 7 info, 4 warn, 1 error |
| `Ingestion.ts` | 10 | 6 debug, 1 info, 3 warn |
| `EmbeddingWriter.ts` | 6 | 2 debug, 1 info, 3 warn |
| `ContentStore.ts` | 5 | 1 info, 4 warn |
| `AcquisitionPipeline.ts` | 3 | 1 debug, 1 info, 1 error |
| `IngestionPipeline.ts` | 2 | 1 info, 1 error |
| `DownloadDispatch.ts` | 2 | 1 info, 1 warn |
| `DownloadStep.ts` | 2 | 2 warn |

**Batch C — 检索 + 在线 + 库管理（19 处，9 文件）**：

| 文件 | 数量 | level 分布 |
|------|------|-----------|
| `LocalRetrieval.ts` | 7 | 3 debug, 4 warn |
| `SearchDispatch.ts` | 4 | 1 debug, 1 info, 2 warn |
| `JournalQuality.ts` | 4 | 2 debug, 2 warn |
| `OCR.ts` | 3 | 2 info, 1 warn |
| `PdfSourceDispatch.ts` | 3 | 3 warn |
| `Management.ts` | 3 | 3 warn |
| `Operations.ts` | 2 | 2 warn |
| `QueryExecutor.ts` | 3 | 3 warn |
| 其余单文件 | 4 | 各 1 |

**验证（每个 batch 后）**：
- `npx tsx src/Entry.ts` 启动无报错
- `grep -rn "console\." src/Services/` 确认该 batch 文件无遗留
- `tsc --noEmit` 通过

---

### Phase 4：CLI 输出分类（166 处）

**目标**：CLI.ts 的 console 调用分类为 `out()` / `log.*()` / `process.stdout.write()`。

**Step 4.1：全局替换准备**

在 CLI.ts 头部已有 `import { initLogger, log, out } from "@/Lib/Logger"`（Phase 1.5 完成）。

**Step 4.2：按功能区块迁移**

| 区块 | 行范围 | out() | log.* | 保持原样 |
|------|--------|-------|-------|---------|
| 全局（die/SIGINT/resolveLibrary） | 69-193 | 1 | 2 (warn+error) | 0 |
| cmdLibrary* | 211-272 | ~15 | 0 | 0 |
| cmdZotero* | 279-343 | ~15 | 3 (info) | 0 |
| cmdPapers* | 353-470 | ~18 | 1 (info) | 0 |
| cmdSearch + SseWriter | 475-545 | 4 | 4 (info+error) | 2 (stdout.write) |
| cmdDr + SseWriter | 549-838 | ~12 | ~20 (info+debug+error) | 2 (stdout.write) |
| cmdQuery* | 847-985 | ~15 | 0 | 0 |
| cmdSettings* | 992-1283 | ~20 | 0 | 0 |
| main() | 1361-1510 | 0 | 2 (debug) + 1 (error) | 0 |

**关键规则**：
- `out()` 调用保留 ANSI 颜色代码（`${G}Created:${X}`）
- `log.*()` 调用去掉 ANSI（pino-pretty 自己上色），消息用纯文本
- `process.stdout.write(d.text)` 保持原样（流式 answer 逐字符输出，不能走 pino）
- `--verbose` 对应的 `if (!verbose) break` 改为 `log.debug()`，`--verbose` 映射到 pino level=debug 后自动生效

**Step 4.3：SseWriter 适配器迁移**

Search SseWriter（L500-535）：
```
case "status":  → log.info({ module: "Search" }, `${d.step}: ${detail}`)
case "evidence": → out(`  [${n}] ${ft} ${title}${score}`)  // 保留 ANSI
case "answer_delta": → process.stdout.write(d.text)  // 保持原样
case "answer":  → process.stdout.write("\n")  // 保持原样
case "error":   → log.error(d.message)
```

DR SseWriter（L616-798）：
```
case "dr_decomposed":     → out(...)  // 研究计划是用户要的数据
case "dr_agent_start":    → log.info(...)
case "dr_agent_tool":     → log.info(...)
case "dr_agent_thinking": → log.debug(...)  // 原来 verbose-gated
case "dr_agent_reasoning":→ log.debug(...)  // 原来 verbose-gated
case "dr_agent_done":     → log.info(...)
case "dr_evaluation":     → log.info(...)
case "dr_ask_user":       → out(...)  // 交互式提示
case "dr_role_handoff":   → log.info(...)
case "dr_writing_outline":→ out(...)  // 写作大纲是输出
case "dr_writing_section":→ log.info(...)
case "dr_todo_update":    → log.debug(...)  // 原来 verbose-gated
case "dr_progress":       → log.info(...)
case "answer_delta":      → process.stdout.write(d.text)  // 保持
case "error":             → log.error(...)
```

**验证**：
- `npx tsx src/CLI.ts search "cancer treatment" --library default` → 结果正常显示
- `npx tsx src/CLI.ts search "cancer" --quiet` → 只显示 evidence 列表 + answer，无进度
- `npx tsx src/CLI.ts search "cancer" --silent` → 只显示 evidence 列表 + answer
- `npx tsx src/CLI.ts dr "..." --verbose` → 显示 thinking/reasoning chunks
- `grep -n "console\." src/CLI.ts` → 零结果

---

### Phase 5：清理

**目标**：删除旧代码，确认零 console 遗留。

**Step 5.1：删除旧 Logger.ts 内容**

Phase 1.3 已经替换了文件。确认 `setupLogging`、`formatArgs`、`cleanOldLogs` 不再被任何文件引用：
```bash
grep -rn "setupLogging\|formatArgs\|cleanOldLogs" src/
```

**Step 5.2：ProgressReporter.ts 内部迁移**（~5 行改动）

`logProgress` 函数（L99-116）内的 `console.log/warn/error` → `log.info/warn/error`：
```diff
+import { log } from "@/Lib/Logger";

-  if (level === "ERROR") {
-    console.error(output);
-  } else if (level === "WARN") {
-    console.warn(output);
-  } else {
-    console.log(output);
-  }
+  if (level === "ERROR") log.error({ module: "progress" }, output);
+  else if (level === "WARN") log.warn({ module: "progress" }, output);
+  else log.info({ module: "progress" }, output);
```

**Step 5.3：RequestLogger.ts 清理**

删除已废弃的 `logRequest()` 和 `logOperation()` 函数（Phase 2.1 已替换为 pino 中间件）。确认无其他文件引用它们：
```bash
grep -rn "logRequest\|logOperation" src/
```

**Step 5.4：全局扫描**
```bash
grep -rn "console\.\(log\|warn\|error\|debug\|info\)" src/
```

期望结果：零匹配（或只剩 SplitTransport.mts 内部不直接导出的调用）。

**Step 5.5：第三方库针对性集成**

- better-sqlite3：`src/DB/Client.ts` 中若有 `new Database(path)`，加 `verbose: log.debug.bind(log)` 选项（仅在 LOG_LEVEL=debug 时有意义）
- Patchright：无需改动，`DEBUG=pw:*` 环境变量已控制输出

**验证**：
- `npx tsx src/Entry.ts` 启动正常
- `npx tsx src/CLI.ts library list` 正常
- `tsc --noEmit` 通过
- `data/logs/` 下有日期命名的 JSON log 文件
- `cat data/logs/app.YYYY-MM-DD.1.log | head -5` 确认 JSON 格式正确

## 6. 已解决的技术问题（原开放问题）

### 6.1 pino-pretty 条件格式化 → 自定义 split transport

**问题**：`output: true` 的数据输出需要裸文本（无时间戳/级别前缀），诊断日志需要完整 pino-pretty 格式。

**调研结论**：pino-pretty 的 `{if}...{end}` 语法要求块内引用同名字段，不支持 `{else}`，无法实现条件格式化。`customPrettifiers.time` 只收到 1 个参数（无 log 对象），无法按 `output` 字段条件隐藏时间戳。

**方案**：自定义 transport 替代 pino-pretty target，用 `pino-abstract-transport` + `pino-pretty.prettyFactory()` 实现分流：

```typescript
// src/Lib/SplitTransport.mts — 自定义 pino transport
import build from 'pino-abstract-transport'

export default async function (opts: {
  prettyOptions?: Record<string, unknown>
}) {
  const pinoPretty = await import('pino-pretty')
  const pretty = pinoPretty.default.prettyFactory({
    colorize: true,
    translateTime: 'HH:MM:ss.SSS',
    ignore: 'pid,hostname,output',
    ...opts.prettyOptions,
  })

  return build(async function (source) {
    for await (const obj of source) {
      if (obj.output) {
        // 数据输出：裸文本 → stdout（不重复写，out() 已经 stdout.write 过）
        // 这里只负责 transport 侧的路由，实际 stdout 写在 out() 里
      } else {
        process.stderr.write(pretty(obj))  // 诊断日志 → stderr，pino-pretty 格式
      }
    }
  })
}
```

来源：[pino-pretty prettyFactory API](https://github.com/pinojs/pino-pretty#api), [pino-abstract-transport](https://github.com/pinojs/pino-abstract-transport)

### 6.2 `--silent` 下 output 仍写入日志文件 → child logger 独立 level

**问题**：`level: 'silent'` 将所有 log 方法替换为 `noop`（`levelVal = Infinity`），transport 完全收不到消息。`out()` 内的 `baseLogger.info({ output: true })` 也被过滤。

**调研结论**：pino 的 level 过滤发生在主线程 logger 实例上（方法被替换为 noop），不是在 transport 侧。但 **child logger 有独立 level**——`baseLogger.child({}, { level: 'info' })` 不受 parent `silent` 影响，消息正常流向 transport。

**方案**：`out()` 使用独立的 outputLogger：

```typescript
let outputLogger: pino.Logger  // 永远 level='info'，不受 --silent 影响

export function initLogger(opts: { mode: 'api' | 'cli'; level?: string }) {
  baseLogger = pino({ level: 'debug', ... }, transport)  // transport 侧用最低 level
  // 主 logger 按用户请求设 level（可能是 'silent'）
  baseLogger.level = opts.level ?? 'info'
  // outputLogger 独立 level，始终写入 transport
  outputLogger = baseLogger.child({ output: true }, { level: 'info' })
}

export function out(text: string) {
  process.stdout.write(text + '\n')        // 终端始终显示
  outputLogger.info({ output: true }, text) // 日志文件始终记录
}
```

**关键细节**：`baseLogger` 构造时用 `level: 'debug'`（transport 侧收所有消息），然后通过 `baseLogger.level = opts.level` 设主 logger 的过滤阈值。child logger 的独立 `level: 'info'` 绕过 parent 的过滤。

来源：[pino source - setLevel 实现](https://github.com/pinojs/pino/blob/main/lib/levels.js), 实测验证 child 独立 level 行为

### 6.3 Electron 中 pino worker_threads → multistream 降级

**问题**：`pino.transport()` 使用 `thread-stream` 在 worker thread 运行 transport，Electron asar 打包后可能找不到模块。

**调研结论**：已知问题——[pino #2331](https://github.com/pinojs/pino/issues/2331) worker thread 找不到 `pino-std-serializers`，[pino #1868](https://github.com/pinojs/pino/issues/1868) Windows GUI 模式 `EBADF`。根因是 bundler externalization 和 asar 内的 module resolution。

**方案**：`createTransport()` 内运行时检测，Electron 环境自动降级为 `pino.multistream()`：

```typescript
function createTransport(opts: TransportOpts) {
  if (process.versions.electron) {
    // Electron: 主线程 multistream，避免 worker thread 模块解析问题
    return pino.multistream([
      { stream: prettySteam, level: opts.level },         // stderr
      { stream: pino.destination({ dest: logPath }), level: 'debug' },  // file
    ])
  }
  // Node.js: worker thread transport（不阻塞主线程）
  return pino.transport({ targets: [...] })
}
```

性能影响：`multistream` 在主线程运行，但 CiteMine 的日志吞吐量（~10-100 条/秒）远低于 pino 主线程的处理能力（~100K 条/秒），可忽略。

来源：[pino #2331](https://github.com/pinojs/pino/issues/2331), [pino #1868](https://github.com/pinojs/pino/issues/1868), [pino #1514 multistream vs transport](https://github.com/pinojs/pino/issues/1514)

### 6.4 第三方库日志 → 针对性集成，不做全局捕获

**问题**：better-sqlite3、patchright 等依赖的日志输出不走 pino。

**调研结论**：pino 维护者明确拒绝内置 console 捕获（[#877](https://github.com/pinojs/pino/issues/877)："I am a big thumbs-down on patching objects we do not own"）。Fastify/NestJS 也不捕获第三方 console——业界共识是不做全局 monkey-patch。

**方案**：只做针对性集成，不做 console override：

| 依赖 | 集成方式 |
|------|---------|
| better-sqlite3 | `verbose` 回调选项 → `log.debug.bind(log)` |
| Patchright | `debug` 模块 → `DEBUG=pw:*` 环境变量，输出走 stderr |
| 其余第三方 | 不捕获，接受走原始 stdout/stderr |

**不做全局 console override 的理由**：
1. 当前 Logger.ts 的 monkey-patch 就是反面教材——CLI 输出被加时间戳、第三方噪声混入、无法区分请求上下文
2. 隐式副作用增加调试成本——依赖升级后行为异常时多一个排查维度
3. CiteMine 的第三方库极少用 console，收益不值得

来源：[pino #877](https://github.com/pinojs/pino/issues/877)

## 7. 信息来源

**技术文档：**
- [pino 官方文档](https://getpino.io/) — transport targets API, child logger, multistream
- [pino-roll](https://github.com/flarelabs-net/pino-roll) — daily rotation 配置
- [pino-pretty](https://github.com/pinojs/pino-pretty) — messageFormat, colorize, destination
- [Node.js AsyncLocalStorage](https://nodejs.org/api/async_context.html) — 稳定 API, 性能数据
- [Fastify Logging](https://fastify.dev/docs/latest/Reference/Logging/) — pino 集成参考实现

**竞品/产品：**
- [npm/npmlog](https://github.com/npm/npmlog) — stderr-first 设计, log level 映射
- [oclif @oclif/core/ux](https://github.com/oclif/core/blob/main/src/ux/README.md) — 显式 stdout()/stderr() 分离
- [pnpm 日志架构](https://dev.to/zkochan/the-not-fancy-cli-output-of-pnpm-36ao) — 结构化事件 → reporter
- [hono-pino](https://github.com/maou-shonen/hono-pino) — Hono + pino 集成参考

**最佳实践：**
- [12 Factor CLI Apps](https://medium.com/@jdxcode/12-factor-cli-apps-dd3c227a0e46) — stderr/stdout 分离原则
- [12 Factor App - Logs](https://12factor.net/logs) — 结构化日志 + 环境路由
- [Dash0 Contextual Logging in Node.js](https://www.dash0.com/guides/contextual-logging-in-nodejs) — ALS + pino proxy 模式
- [LogRocket Pino + AsyncLocalStorage](https://blog.logrocket.com/logging-with-pino-and-asynclocalstorage-in-node-js/) — 完整实现参考

**技术验证（第二轮调研）：**
- [pino #877 - 维护者拒绝内置 console 捕获](https://github.com/pinojs/pino/issues/877) — console override 安全性确认
- [pino #2331 - Electron 打包 worker thread 模块解析失败](https://github.com/pinojs/pino/issues/2331) — multistream 降级依据
- [pino #1868 - Windows GUI EBADF](https://github.com/pinojs/pino/issues/1868) — Electron 已知问题
- [pino #1514 - multistream vs transport 性能差异](https://github.com/pinojs/pino/issues/1514) — 低吞吐量场景可忽略
- [pino source - setLevel/noop 实现](https://github.com/pinojs/pino/blob/main/lib/levels.js) — silent level 行为验证
- [SonicBoom 直写 fd 实现](https://github.com/pinojs/sonic-boom) — console override 无递归风险
- [pino-abstract-transport](https://github.com/pinojs/pino-abstract-transport) — 自定义 transport 基类
- [pino-pretty prettyFactory](https://github.com/pinojs/pino-pretty#api) — 编程式调用 pino-pretty

**代码库：**
- `src/Lib/Logger.ts` — 当前 monkey-patch 实现（将被替换）
- `src/Lib/ProgressReporter.ts` — 结构化进度事件（保留，内部改用 pino）
- `src/Lib/PipelineContext.ts` — 查询级上下文（追加 ALS 注入）
- `src/Lib/RequestLogger.ts` — HTTP 请求日志中间件（改用 pino）
- `src/CLI.ts` — CLI 输出（分类为 `out()` 和 `log.*`）
