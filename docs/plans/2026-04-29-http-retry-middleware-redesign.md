# HTTP 重试 + 熔断 + 管线中止 重设计

> 日期：2026-04-29
> 状态：设计完成，待实施
> 优先级：P1（影响 DR 管线可靠性和成本）
> 前置依赖：无

## 1. 问题定义

当 embedding/reranker/LLM 等核心 API 服务不可用时（如余额耗尽、API key 失效），系统存在一条**六层静默失败链**——每一层都 catch-and-continue，没有一层将 embedding 失败当作致命错误向上传播。最终 DR 管线在残缺的搜索质量下运行 30-60 分钟，浪费全部 LLM 成本。

**触发场景**：2026-04-29 DR 测试中，SiliconFlow embedding API 余额耗尽（HTTP 403 + code 30001）。每个 batch 重试 3 次，几十个 batch 产生上百次无意义请求。Embedding 全部失败后 DR 管线继续运行 30+ 分钟，在 FTS-only 搜索质量下完成了整个报告。

**根因**：Embedding 被当成"可降级的可选功能"处理。实际上 embedding 是 DR 的核心依赖——没有 ANN 搜索，search_library 只剩 FTS keyword 匹配，evidence 质量严重降级。这是一个错误的设计假设导致的补丁螺旋（教训 #14）。

**成功标准**：
1. HTTP 403/401/400 零重试
2. 核心服务不可用时后续调用零 HTTP 请求（熔断）
3. DR 在 embedding 不可用时 10s 内 abort 并告知用户
4. Embedding 失败的论文不残留为幽灵记录（一致性保障）
5. 快搜保持现有降级行为（用户可自行判断质量）
6. 已有 `preflightCheck` 基础设施复用，不新建 preflight 机制

## 2. 调研发现

### 2.1 HTTP 重试共识

调研 got / ky / axios-retry / undici 四个主流 Node.js HTTP 客户端库。

**四库一致的结论**：
- 400, 401, 403, 404, 405, 409, 410, 422 **全部不重试**——无一例外
- 只重试 408（请求超时）、429（速率限制）、5xx（服务端错误）
- POST / PATCH **默认不重试**（非幂等操作）
- Allowlist 思路（明确列出可重试的状态码）比 denylist 更安全——未知错误默认不重试
- **无一库内置 circuit breaker**

**不同点**：timeout 是否重试无共识——ky 默认不重试 timeout，got 默认重试 ETIMEDOUT。413 有 Retry-After header 时才重试。

**设计含义**：当前 `throwForStatus` 的 catch-all 创建 `ProviderError(retryable=true)` 对所有未知状态码——违反了四库共识。修法：`retryable = status >= 500`（allowlist 思路）。

### 2.2 Circuit Breaker 模式

调研 opossum（1.6K★）、cockatiel（1.8K★）及手写方案。

**结论：手写 ~15 行，不引入第三方库。**

- **opossum**：Netflix Hystrix 风格，滚动窗口统计、百分比阈值、信号量并发控制。为每秒几百请求的微服务设计，我们 3-4 个服务每分钟几次调用，大部分机制是死重
- **cockatiel**：更轻量（210 LOC），提供 `ConsecutiveBreaker(n)`，本质就是手写 breaker。但它的组合模型（`wrap(retry, breaker, timeout)`）和我们已有的 `withRetry` 冲突，要么替换要么尴尬两层
- **手写**：~15 行。`Map<string, string>`（service → reason）。集成到 `withRetry` 内部作为 pre-check + post-failure hook，保持单一 choke point

**关键设计决策**：只做永久熔断（non-retryable 错误），不做瞬时计数/半开。原因见 §3.6。

### 2.3 RAG 框架 Embedding 失败处理

调研 paper-qa / LlamaIndex / LangChain / Haystack。

**核心发现：没有框架做 vector → keyword 降级。Embedding 失败 = 致命，无例外。**

| 框架 | 行为 | 降级? |
|------|------|------|
| paper-qa | 不 catch，crash → 用已有 evidence 强答 | ❌ |
| LlamaIndex | 不 catch，直接 crash，异常传播到调用方 | ❌ |
| LangChain | 通用 retry/fallback 原语，无 embedding 特化降级 | ❌ |
| Haystack | component crash → pipeline stop + PipelineSnapshot | ❌ |

**关键原则**："降级只在用户能判断质量时安全；自动化管线里静默降级 = 危险。"

**设计含义**：CiteMine 当前的 FTS-only 静默降级是独创的错误设计。快搜降级可以（用户自己看结果判断），DR 降级不行（agent 无法判断搜索质量，会在低质量 evidence 上完成整个报告）。

### 2.4 管线中止模式

调研 Vercel AI SDK / LangGraph / OpenAI Agents SDK / ReAct 最佳实践。

**核心发现**：

1. **Harness 截断，不返回给 LLM**——共识。返回 "SERVICE_DOWN" 给 LLM 浪费 token（LLM 要么重试要么输出困惑的半成品）。Vercel AI SDK 的分界线：tool `execute()` 失败 → tool-error（LLM 可自我修正）；其他异常 → thrown exception（loop 终止）
2. **ReAct agent loop 90.8% 的重试是浪费的**——TowardsDataScience 分析。根因是不区分 TransientError（重试）和 PermanentError（中止）
3. **保留部分结果**——LangGraph 在 node 边界做 checkpoint，基础设施故障只丢失最后一个 node 的工作。DR library 已入库的论文保留，用户可用快搜查询
4. **错误类型分离**——`ServiceDownError` 和 `AbortError` 并列，在 Orchestrator 的 catch 里处理

## 3. 设计讨论过程

### 3.1 六层静默失败链

追踪 SiliconFlow 403 从 HTTP 层到 DR 完成报告的完整链路：

```
t=0    DR starts
t=10s  search_online → 找到 20 篇候选论文
t=12s  ingest_papers(candidateIds)
         → acquirePapers: 下载/OCR/chunk → SQLite 写入成功
         → embedQueue.push(pendingEmbeddings)
t=15s  embedFlusher → batchEmbedChunk → embedBatch → requestBatch → HTTP 403
         ┌─ P1: shouldRetry 只查 AbortError → 重试 3 次/batch
         │  P2: throwForStatus catch-all → ProviderError(retryable=true)
         └─ 最终 throw AuthError
t=25s  embedFailed = true
         ┌─ P3: executeIngestPapers 完全忽略 embedFailed
         └─ 返回 "Ingested 15/20 papers... Use search_library"
t=26s  Agent 调用 search_library("CRISPR delivery")
         → localRetrieval → embed query → 403 → catch
         ┌─ P4: log.warn + 静默降级 FTS-only
         └─ 返回 FTS 结果，Agent 不知搜索质量降级
t=27s-60min  P5: DR 循环在残缺搜索质量下运行
         → Writer 用低质量 evidence 写报告，全部 LLM 成本浪费
```

六个断裂点：

| # | 断裂点 | 位置 | 性质 |
|---|--------|------|------|
| P1 | Non-retryable 重试 3 次 | `Retry.ts` defaultShouldRetry | Bug：只查 AbortError |
| P2 | 4xx catch-all → retryable=true | 4× throwForStatus + wrapLlmError | Bug：错误分类 |
| P3 | ingest_papers 吞 embedFailed | `Tools.ts:executeIngestPapers` | 信号丢失 |
| P4 | search_library 静默降级 FTS-only | `LocalRetrieval.ts:56-59` | 信号丢失 |
| P5 | DR 无 abort 机制 | AgentLoop / Orchestrator | 缺失功能 |
| P6 | Fulltext 路径论文 embed 失败不回滚 | `IngestionPipeline.ts:218` | 数据一致性 bug |

### 3.2 根因：一个错误假设的补丁螺旋

六个问题不是六个独立 bug，而是同一个设计假设的后果：**"embedding 是可降级的可选功能"**。

从入库层（catch → embedFailed=true → 继续返回）到检索层（catch → log.warn → FTS-only）到管线层（无 abort 机制），每一层都在"容忍"embedding 失败。修任何一层的表面症状都不解决根本问题——只要这个假设存在，下一个新功能又会默默吞掉 embedding 错误。

**正确假设**：
- **DR**：embedding 是核心依赖。失败 = 致命 → 熔断 + 中止
- **快搜**：embedding 失败后 FTS-only 仍有价值，用户自行判断质量 → 降级 + 告警

### 3.3 方案选择：B + 永久熔断

文档初版提出三个方案：

| 方案 | 描述 | 结论 | 原因 |
|------|------|------|------|
| A | http.fetch 内置重试 | ❌ 否决 | withRetry 还用于非 HTTP 场景（LanceDB 写入、文件 I/O）；FetchDownload 的自定义 shouldRetry（PDF 内容类型检查）在 http.fetch 层无法表达。在错误的层面做判断（教训 #3） |
| B | withRetry 默认 shouldRetry 检查 retryable | ✅ 采纳 | ~5 行核心改动；24 个样板 shouldRetry 可删除；利用已有的 ApiError.retryable 基础设施 |
| C | per-provider circuit breaker | ✅ 采纳（简化形态） | 初版否决理由是"pMap stopOnError 已覆盖"——但漏看了跨调用场景（30 batch 各失败一次、search_library 每次 re-attempt）。调研确认需要 service-level 熔断，但只做永久熔断（见 §3.6） |

**最终方案：B + 永久熔断（集成到 withRetry 内部）+ Pipeline Abort + Fail-fast 全链路审计。**

用户洞察："embedding 这种核心服务如果连续失败就该熔断，直接 abort。"——这重新定义了问题范围：不只是重试层的 bug，是整个失败处理策略的重设计。

### 3.4 Ingestion 一致性 Bug（P6）

**两处不一致，不是一处。**

**3.4.1 `runIngestionPipeline`（快搜/本地上传路径）**

清理逻辑只覆盖 PDF 路径（`downloadedFiles`），fulltext 路径的论文 embed 失败后不回滚——SQLite 有行、LanceDB 无向量的幽灵记录。

根因（教训 #4：代码按领域归属放置，不按第一个调用者）：清理逻辑绑在"PDF 下载路径"的 `downloadedFiles` 数据结构上，而非"embedding 一致性保障"领域。后来加 fulltext 路径时（教训 #2：改一处，grep 全局），没有更新清理逻辑。

用户洞察："清理逻辑不应该依赖 downloadedFiles，应该遍历 results 里所有 status='ingested' 的 workId，检查 embeddingStatus 是否 ready，不 ready 的一律回滚。这样不管未来加几条入库路径都能覆盖。"——教训 #4 的修法比 #2 更根本：#2 是"别忘了同步"，#4 是"让代码结构上不可能忘"。

**3.4.2 `ingestPapers`（Operations.ts，DR 路径）**

DR 的 `ingest_papers` tool 走 `ingestPapers()`（Operations.ts:403），它有自己独立的 embedFlusher。当 embed 失败时 `embedFailed = true`，但**零回滚**——返回 `{ ingested: [...workIds], embedFailed: true }` 就结束了。论文留在 SQLite 里成为幽灵记录。

DR 是幽灵记录的主要受害者，但 §4.3.4 初版只修了 `runIngestionPipeline`（快搜路径）。需要**两处都修**。

### 3.5 DR vs 快搜 vs 本地上传：不同的失败策略

| 场景 | embedding 失败行为 | 原因 |
|------|-------------------|------|
| **快搜** | 降级 FTS-only + 告警用户 | 用户自己看结果判断质量，FTS 结果仍有价值 |
| **DR** | 熔断 + abort + 保留 DR library | Agent 无法判断搜索质量；30-60 分钟 LLM 成本不应浪费在低质量 evidence 上 |
| **本地上传** | 标记 embedding_status=failed + 告警 | 论文已在本地，不应丢弃；用户可后续 reindex |

### 3.6 瞬时熔断不需要——withRetry 已覆盖

初版设计包含瞬时熔断（连续 3 次 5xx → 熔断 60s → 半开尝试）。讨论后否决。

**问题**：在 60s 熔断窗口内，调用方在干嘛？DR 已经 abort（第一次 ServiceDownError 就退出了），快搜全部降级 FTS-only。如果服务在第 10s 恢复，白白降级了 50s。

**根因**：瞬时 5xx 场景下 `withRetry` 本身已有 3 次重试 + 指数退避。3 次都失败说明这次调用确实不行。但**下一次独立调用**（可能几秒后）重新尝试——如果服务恢复了就能成功。加瞬时 circuit breaker 反而阻止了自然恢复。

瞬时 circuit breaker 在高吞吐微服务里有意义——几百并发打死恢复中的服务，需要 back-pressure。但我们是单进程、每分钟几次调用、`pMap` 控制并发——不存在压垮恢复中服务的场景。

**结论**：`withRetry` 管"这一次要不要再试"（瞬时），circuit breaker 管"下一次还要不要打 HTTP"（永久）。两个正交，不重叠。Circuit breaker 只做永久熔断（`retryable === false` 的错误），简化到 ~15 行。

### 3.7 Fail-fast 全链路审计

对 AgentLoop + Orchestrator 做全面扫描，发现 **5 处 catch 块会吞掉 ServiceDownError**，全是同一个模式：`catch → 只传播 AbortError → 其他全吞`。

| # | 位置 | 当前行为 | 影响 |
|---|------|---------|------|
| A | `AgentLoop.ts:417-424` 工具执行 | ServiceDownError → `formatToolError` → 返回给 LLM | LLM 看到错误文本浪费 token |
| B | `Orchestrator.ts:181-195` 研究 agent | ServiceDownError → 返回 `confidence:"low"` 假结果 | Writer 用 "Agent failed" 写报告 |
| C | `AgentLoop.ts:538-541` prose step | ServiceDownError → 静默跳过 | Agent 交接没有正文 |
| D | `AgentLoop.ts:556-559` summary step | ServiceDownError → 静默跳过 | 同上 |
| E | `AgentLoop.ts:588-591` maxSteps summary | ServiceDownError → 静默跳过 | 同上 |

快搜路径的两处降级（`QueryExecutor.ts:326-338` reranker、`LocalRetrieval.ts:56-59` embedding）属于合理降级，不需要修改。DR 的 `search_library` 由 tool 层 `checkHealth` 拦截，不走 `localRetrieval` 的 catch 降级路径。

### 3.8 Preflight 基础设施复用

`Services/Preflight.ts` 已有启动前配置校验（API key / baseUrl 是否为空），`QueryExecutor.ts:77` 在快搜启动时调用。

**两个缺口**：
1. **DR 不调 `preflightCheck`**——当前 DR 启动时不验证任何配置，API key 为空也会跑到第一次 LLM 调用才失败
2. **`preflightCheck` 只做静态配置检查**，不检查运行时服务健康（是否已熔断）

修法：DR 的 Orchestrator 启动时也调 `preflightCheck`；`preflightCheck` 扩展 `checkHealth` 调用——复用已有基础设施，不新建 preflight 机制。

## 4. 设计方案

### 4.1 Layer 1: withRetry 修复（P1 + P2）

**4.1.1 默认 shouldRetry**

在 `Retry.ts` 中新增默认 shouldRetry，当调用方不传 `shouldRetry` 时自动使用：

```ts
function defaultShouldRetry(err: Error): boolean {
  if (err.name === "AbortError") return false;
  if ("retryable" in err && (err as { retryable: boolean }).retryable === false) return false;
  return true;
}
```

修改 withRetry 主循环，将 `shouldRetry` 参数改为可选并提供默认值：

```ts
const shouldRetryFn = shouldRetry ?? defaultShouldRetry;
if (isLast || !shouldRetryFn(error)) {
  throw isLast ? wrapFinalError(err, label) : err;
}
```

**4.1.2 throwForStatus catch-all 修复**

4 个 provider 的 `throwForStatus` + `wrapLlmError` 的 catch-all 行统一修改：

```ts
// Before (4× throwForStatus):
throw new ProviderError(`${svc} error: ${status} ${body}`, svc);          // retryable=true!

// After:
throw new ProviderError(`${svc} error: ${status} ${body}`, svc, status >= 500);

// Before (wrapLlmError):
return new ProviderError(err.message, provider, true);                     // retryable=true!

// After:
return new ProviderError(err.message, provider, status != null ? status >= 500 : true);
```

受影响文件：
- `Providers/Embedding/OpenAICompatible.ts:113`
- `Providers/Embedding/VLLMMessages.ts` throwForStatus
- `Providers/Reranker/OpenAICompatible.ts:104`
- `Providers/Reranker/VLLMScore.ts` throwForStatus
- `Providers/LLM/Errors.ts:19`

**4.1.3 样板清理**

24 个调用方的 `shouldRetry: (err) => !(err instanceof Error && err.name === "AbortError")` 可删除——默认行为已覆盖 AbortError + retryable。只有 3 个有自定义逻辑的保留：FetchDownload（PDF 内容类型检查）、GlmOcr、PaddleOCR。

### 4.2 Layer 2: Service Circuit Breaker（新增）

**4.2.1 ServiceHealth 模块**

新建 `Lib/ServiceHealth.ts`，只做永久熔断（non-retryable 错误）：

```ts
import { isApiError } from "@/Lib/ApiError";

export class ServiceDownError extends Error {
  constructor(
    public readonly service: string,
    reason: string,
  ) {
    super(`${service} unavailable: ${reason}`);
    this.name = "ServiceDownError";
  }
}

const downServices = new Map<string, string>();

export function checkHealth(service: string): void {
  const reason = downServices.get(service);
  if (reason != null) throw new ServiceDownError(service, reason);
}

export function recordFailure(service: string, err: Error): void {
  if (isApiError(err) && !err.retryable) {
    downServices.set(service, err.message);
  }
}

export function recordSuccess(service: string): void {
  downServices.delete(service);
}

export function resetHealth(): void {
  downServices.clear();
}

export function getHealthStatus(service: string): string | null {
  return downServices.get(service) ?? null;
}
```

瞬时错误（5xx/timeout）不记录——`withRetry` 的 3 次重试已经是足够的瞬时容错。只有 non-retryable 错误（AuthError/计费 403/401、BadRequestError/400）触发永久熔断。

**4.2.2 集成到 withRetry**

withRetry 增加可选 `service` 参数。传入时自动做 pre-check 和 post-failure 记录：

```ts
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: {
    attempts?: number;
    baseDelayMs?: number;
    label?: string;
    shouldRetry?: (err: Error) => boolean;
    signal?: AbortSignal;
    service?: string;
  } = {},
): Promise<T> {
  const { service, ... } = options;

  if (service != null) checkHealth(service);

  for (let i = 0; i < attempts; i++) {
    try {
      const result = await fn();
      if (service != null) recordSuccess(service);
      return result;
    } catch (err) {
      if (service != null) recordFailure(service, error);
      // ... existing retry logic (defaultShouldRetry etc.)
    }
  }
}
```

**4.2.3 Provider 接入**

各 provider 的 withRetry 调用加 `service` 参数：

```ts
// Embedding
withRetry(async () => { ... }, { label: "...", service: "embedding", signal });

// Reranker
withRetry(async () => { ... }, { label: "...", service: "reranker", signal });

// LLM (chatWithTools)
withRetry(() => { ... }, { label: "chatWithTools", service: "llm", signal });
```

Search providers（PubMed/S2/CrossRef 等公共 API）不加 service——它们不是付费核心服务，偶尔 429/503 是正常的。LanceDB write 不加 service——本地操作，不是外部 API。

**4.2.4 恢复机制**

只有永久熔断，只能手动恢复：
- 用户充值/更换 API key 后 `POST /api/settings/reload` 或重启进程
- Settings reload handler 里调 `resetHealth()` 重置所有服务状态

### 4.3 Layer 3: Fail-fast 全链路（P3-P6 + 审计）

**4.3.1 Preflight 扩展**

`Services/Preflight.ts` 扩展 `checkHealth` 调用：

```ts
// 现有：静态配置检查
if (settings.embedding.baseUrl.length === 0) {
  errors.push({ category: "Embedding", message: "baseUrl not configured" });
}

// 新增：运行时健康检查
const embeddingDown = getHealthStatus("embedding");
if (embeddingDown != null) {
  errors.push({ category: "Embedding", message: `Service down: ${embeddingDown}` });
}
const rerankerDown = getHealthStatus("reranker");
if (rerankerDown != null) {
  errors.push({ category: "Reranker", message: `Service down: ${rerankerDown}` });
}
```

DR 的 Orchestrator 启动时调用 `preflightCheck`（当前缺失）：

```ts
// Orchestrator.ts，DR 入口处
preflightCheck(settings, "online");
```

**4.3.2 DR tool 层 fail-fast**

`executeIngestPapers` 在入库前检查 embedding 健康，避免浪费下载/OCR 时间：

```ts
async function executeIngestPapers(params, ctx): Promise<string> {
  checkHealth("embedding");  // 已 down → 直接 ServiceDownError
  // ... existing logic
  const result = await ingestPapers(papers, ctx.libraryId, ...);
  if (result.embedFailed) {
    throw new ServiceDownError("embedding", result.embedError ?? "Embedding failed during ingestion");
  }
  // ... format success message
}
```

`executeSearchLibrary` 在调用 `localRetrieval` 前检查 embedding 健康。`localRetrieval` 本身的 catch-and-degrade 保留给快搜用——DR 在 tool 层就拦截，不进 `localRetrieval`：

```ts
async function executeSearchLibrary(params, ctx): Promise<RetrieveResult[]> {
  checkHealth("embedding");  // DR: 已 down → ServiceDownError → agent loop abort
  // ... existing logic (localRetrieval etc.)
}
```

**4.3.3 AgentLoop + Orchestrator ServiceDownError 传播**

5 处 catch 块加 ServiceDownError 传播（和 AbortError 同等待遇）：

```ts
// AgentLoop.ts:417-424 — 工具执行
catch (err) {
  if (ctx.signal?.aborted) throw err;
  if (err instanceof ServiceDownError) throw err;  // ← 新增
  result = formatToolError(call, err);
}

// Orchestrator.ts:181-195 — 研究 agent
catch (err) {
  if (signal?.aborted === true) throw err;
  if (err instanceof ServiceDownError) throw err;  // ← 新增
  return { summary: `Agent failed: ...`, confidence: "low" };
}

// AgentLoop.ts:538-541, 556-559, 588-591 — prose/summary steps
catch (err) {
  if (ctx.signal?.aborted) throw err;
  if (err instanceof ServiceDownError) throw err;  // ← 新增
  log.warn(...);
}
```

**4.3.4 Orchestrator 顶层 abort**

`Orchestrator.ts` 顶层 catch 增加 `ServiceDownError` 处理（和 AbortError 并列）：

```ts
catch (err) {
  if (err instanceof Error && (err.name === "AbortError" || (signal != null && signal.aborted))) {
    finalizeQueryAbort(queryId);
    return;
  }
  if (err instanceof ServiceDownError) {
    const paperCount = listLibraryPapers(drLibraryId).length;
    repo.updateStatus(queryId, "error");
    emitDrEvent("dr_critical_error", {
      service: err.service,
      message: `核心服务不可用（${err.service}），研究中止。已入库 ${paperCount} 篇论文保留在研究库中，可通过快搜查询。`,
    });
    return;
  }
  // ... existing generic error handling
}
```

**4.3.5 Ingestion 一致性回滚（P6）——两处**

**`runIngestionPipeline`**（快搜/本地上传路径）——清理逻辑从遍历 `downloadedFiles` 改为遍历 `results`：

```ts
if (embedFailed) {
  const allIngestedIds = results
    .filter((r) => r.status === "ingested")
    .map((r) => r.workId);
  const failedWorkIds = allIngestedIds.filter((id) => {
    const status = getWorkEmbeddingStatus(id);
    return status !== "ready";
  });
  if (failedWorkIds.length > 0) {
    await cleanupLanceDbForWorks(failedWorkIds);
    for (const id of failedWorkIds) {
      const dl = downloadedFiles.find((d) => d.workId === id);
      cleanupFailedWork(id, dl?.path, dl?.contentHash);
    }
  }
  for (const r of results) {
    if (r.status === "ingested" && failedWorkIds.includes(r.workId)) {
      r.status = "failed";
    }
  }
}
```

**`ingestPapers`**（Operations.ts，DR 路径）——新增回滚逻辑（当前零回滚）：

```ts
embedQueue.close();
let embedFailed = false;
let embedError: string | undefined;
try {
  const embedStats = await embedDone;
} catch (err) {
  embedFailed = true;
  embedError = (err as Error).message;
  // 回滚非 ready 论文
  const failedIds = ingested.filter((id) => getWorkEmbeddingStatus(id) !== "ready");
  if (failedIds.length > 0) {
    await cleanupLanceDbForWorks(failedIds);
    for (const id of failedIds) cleanupFailedWork(id);
  }
  ingested = ingested.filter((id) => !failedIds.includes(id));
}
return { ingested, embedFailed, embedError };
```

### 4.4 完整错误流（修复后）

**场景 A：DR 启动时服务已知 down（之前的快搜已触发熔断）**

```
t=0   DR starts
t=0   preflightCheck → checkHealth("embedding") → ServiceDownError
t=0   Orchestrator catch → dr_critical_error → "Embedding 不可用，请检查余额"
      DR 未启动（0s）
```

**场景 B：DR 运行中首次发现服务不可用**

```
t=0    DR starts → preflightCheck OK（首次，服务看起来正常）
t=10s  search_online → 找到 20 篇候选论文
t=12s  ingest_papers(candidateIds)
         → executeIngestPapers → checkHealth("embedding") → OK（首次）
         → ingestPapers → acquirePapers → 下载/OCR/chunk → SQLite 写入
         → embedQueue.push(pendingEmbeddings)
t=15s  embedFlusher → withRetry(service: "embedding")
         → checkHealth("embedding") → OK（首次尝试）
         → embedBatch → HTTP 403 → AuthError(retryable=false)
         → defaultShouldRetry → false → 零重试 ← L1
         → recordFailure("embedding") → 永久熔断 ← L2
         → throw AuthError
t=15s  embedFlusher catch → queue.close() → throw
t=16s  ingestPapers → embedFailed=true → 回滚非 ready 论文 ← P6
t=16s  ingestPapers returns { ingested: [], embedFailed: true, embedError: "..." }
t=16s  executeIngestPapers → throw ServiceDownError ← P3
t=16s  AgentLoop catch → throw ServiceDownError（不返回给 LLM）← §3.7 A
t=16s  Orchestrator catch → throw ServiceDownError ← §3.7 B
t=16s  Orchestrator 顶层 catch ServiceDownError
         → status=error + dr_critical_error event ← P5
         → "核心服务不可用（embedding），研究中止。已入库论文保留。"
         → DR 结束（总耗时 16s，而非 60min）
```

**场景 C：快搜——降级而非中止**

```
t=0    快搜 starts → preflightCheck → checkHealth("embedding") → ServiceDownError
         → errors.push("Embedding: Service down: ...")
         → throw BadRequestError → 用户看到错误
```

如果 embedding 不在 preflightCheck 必须列表里（如 FTS-only 模式）：

```
t=0    快搜 starts → preflightCheck OK（ftsOnly=true 跳过 embedding 检查）
t=1s   localRetrieval → withRetry(service: "embedding") → checkHealth → ServiceDownError
t=1s   localRetrieval catch → 降级 FTS-only + 告警用户
t=2s   返回 FTS 结果
```

## 5. 实施路线图

| Phase | 范围 | 改动量 | 文件 | 验证 |
|-------|------|--------|------|------|
| **1** | withRetry 默认 shouldRetry（P1） | ~5 行 | `Lib/Retry.ts` | AuthError 零重试；RateLimitError 仍重试 |
| **2** | throwForStatus catch-all（P2） | 每处 1 行 × 5 | `Embedding/*.ts`, `Reranker/*.ts`, `LLM/Errors.ts` | grep throwForStatus 确认全覆盖 |
| **3** | 样板清理 | -24 行 | 24 个调用方删除 shouldRetry | tsc + grep shouldRetry 确认只剩 3 个自定义 |
| **4** | ServiceHealth 模块 | ~15 行新建 | `Lib/ServiceHealth.ts` | — |
| **5** | withRetry 集成 service 参数 | ~10 行 | `Lib/Retry.ts` | — |
| **6** | Provider 接入 service 参数 | 每处 +1 词 × 6 | Embedding/Reranker/LLM 的 withRetry 调用 | — |
| **7a** | `runIngestionPipeline` 回滚修复（P6） | ~15 行 | `IngestionPipeline.ts` | embed 失败后 query DB 确认零幽灵记录 |
| **7b** | `ingestPapers` 回滚修复（P6） | ~10 行 | `Operations.ts` | 同上 |
| **8** | ingest_papers 信号传播 + pre-check（P3） | ~5 行 | `Tools.ts` | — |
| **9** | search_library pre-check | ~1 行 | `Tools.ts` | — |
| **10** | AgentLoop ServiceDownError 传播（×4） | 每处 +1 行 × 4 | `AgentLoop.ts` | — |
| **11** | Orchestrator ServiceDownError 传播 + 顶层 abort | ~15 行 | `Orchestrator.ts` | — |
| **12** | preflightCheck 扩展 + DR 调用 | ~10 行 | `Preflight.ts`, `Orchestrator.ts` | — |
| **13** | Settings reload → resetHealth | ~3 行 | Settings reload handler | 充值后 reload → 下次调用正常 |

**总计**：~70 行新增，~24 行删除。

**分批提交**：
- **Commit 1**（Phase 1-3）：纯 bug 修复，零新抽象。`withRetry` 默认 shouldRetry + throwForStatus catch-all + 样板清理
- **Commit 2**（Phase 4-13）：circuit breaker + fail-fast 全链路 + 回滚 + preflight

## 6. 开放问题

1. **Reranker 不可用时 DR 是否也应该 abort**：Reranker 失败后搜索质量也会降级（无 rerank score，候选排序靠 RRF raw score）。但 reranker 只在快搜的 QueryExecutor 阶段使用，DR 的 `search_library` 不走 reranker。暂不 abort，观察实际影响再决定。
2. **本地上传 vs 自动入库的回滚差异**：§3.5 说本地上传应保留论文（用户主动上传，不应丢弃）。但 `runIngestionPipeline` 被快搜和本地上传共用，§4.3.5 的回滚逻辑无法区分。选项：(a) 统一回滚（简单，但本地上传的论文丢了需要重传）(b) 调用方传 `keepOnEmbedFailure` flag（精确，但加参数）。建议先 (a)，实际使用中如果本地上传遇到 embed 失败，用户重传即可——比幽灵记录好。
3. **LLM 流式调用不走 circuit breaker**：`streamChatWithHistory`（Writer 用）不经过 `withRetry`，如果 LLM API 在 Writer 阶段挂掉，不会触发 `recordFailure("llm")`。Writer 的 streaming 错误会传播到 Orchestrator 被 generic error handler 处理。暂可接受——Writer 阶段 LLM 挂掉是小概率事件，且错误确实会被捕获（只是不走 circuit breaker 路径）。

## 7. 信息来源

**HTTP 客户端库**：
- got — https://github.com/sindresorhus/got (retry 配置)
- ky — https://github.com/sindresorhus/ky (retry + Retry-After)
- axios-retry + is-retry-allowed — https://github.com/softonic/axios-retry
- undici — https://github.com/nodejs/undici (retry handler)

**Circuit Breaker**：
- opossum — https://github.com/nodeshift/opossum (Netflix Hystrix 风格，Node.js)
- cockatiel — https://github.com/connor4312/cockatiel (ConsecutiveBreaker)

**RAG 框架失败处理**：
- paper-qa — https://github.com/Future-House/paper-qa (embedding crash → force answer)
- LlamaIndex — VectorIndexRetriever._retrieve() 不 catch embedding 错误
- LangChain — Runnable.with_retry() + with_fallbacks() 通用原语
- Haystack — PipelineRuntimeError + PipelineSnapshot

**Agent 中止模式**：
- Vercel AI SDK — https://ai-sdk.dev/docs/ai-sdk-core/error-handling (tool-error vs thrown exception)
- LangGraph — https://github.com/langchain-ai/langgraph (node checkpoint)
- "Your ReAct Agent Is Wasting 90% of Its Retries" — https://towardsdatascience.com/your-react-agent-is-wasting-90-of-its-retries-heres-how-to-stop-it/

**项目文档**：
- SiliconFlow Error Codes — https://docs.siliconflow.cn/en/faqs/error-code
- 已有 API 错误分类 — `src/Lib/ApiError.ts`
- 已有 withRetry — `src/Lib/Retry.ts`
- 已有 HttpClient — `src/Lib/HttpClient.ts`
- 已有 Preflight — `src/Services/Preflight.ts`

**用户领域知识**：
- "embedding 这种核心服务如果连续失败就该熔断，直接 abort"——确定了 circuit breaker 方向
- "清理逻辑不应该依赖 downloadedFiles，应该遍历 results 检查 embeddingStatus"——确定了一致性修复的路径无关设计（教训 #4）
- "是不一致问题"——识别出 P6 幽灵记录问题
- "60 秒熔断内调用方在干嘛"——否决了瞬时熔断，简化为永久熔断
- "我们已经有 preflight 了"——复用已有基础设施而非新建
