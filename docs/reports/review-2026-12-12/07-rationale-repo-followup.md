# 证据判读、运行仓储、回放与追问 审查报告

范围：`src/Services/Query/` 下 EvidenceRationale.ts、RunRationale.ts、QueryRepository.ts、HistoryRepository.ts、Replay.ts、QueryTitle.ts、RunningProgress.ts、FollowUp/FollowUpExecutor.ts、FollowUp/FollowUpNumbering.ts、FollowUp/FollowUpRepository.ts（FollowUpPrompt.ts 仅看代码逻辑）。HEAD 76380914。

## 摘要

- P0：0 条
- P1：2 条
- P2：3 条
- P3：6 条

总体评价：仓储层的数据库规范（列投影、同步事务、复合索引）和判读第一阶段的并发与取消处理（先占信号量再调用，`allSettled` 后重新抛出 AbortError，`withRetry` 排除 AbortError）都做得扎实。主要问题有两处。一是追问编号对 `ctx-` 前缀的处理沿用了旧的 ID 格式假设，属于前提漂移，本地库数据已证实这个缺陷会触发。二是回答结束后的 10 秒判读宽限期，与第二阶段按需判读的覆盖范围接不上：宽限期截断的段落之后永远不会再得到说明。

## 发现

### [QS2-01] P1 · Bug（原则 20 前提漂移） · 追问 `reservePassage` 去掉 `ctx-` 前缀，页面上已有的段落被工具再次读到时编号不同，并重复出现

**位置**：`src/Services/Query/FollowUp/FollowUpNumbering.ts:29-31`；调用方 `FollowUp/FollowUpExecutor.ts:137`、`:164`、`:288-315`

**证据**：
```ts
/** A passage on the page, numbered `rank`. A context id is ctx-<objectId>. */
reservePassage(contextId: string, rank: number): void {
  this.reserve(contextId.replace(/^ctx-/u, ""), contextId, rank);
}
```
工具给证据编号时用的是 objectId 原值：`Tools.ts:228 ctx.shortTagRegistry.tagFor(c.objectId)`、`EvidenceBlocks.ts:51 shortTags.tagFor(r.objectId)`、`PaperEvidenceLedger.ts:78 registry.set(chunk.objectId, …)`。从 2026-04-30 起（`9f9fdd17`，`Lib/IdGenerator.ts`），objectId 本身就写成 `ctx-xxxxxxxxxxxx`，`ctxId()` 不会重复加前缀，所以 `contexts.id === objectId`。

**分析**：注释中「context id 是 ctx-<objectId>」这个前提已经不成立。预留时的键是 `xxxxxxxxxxxx`，工具查询时的键是 `ctx-xxxxxxxxxxxx`，两边永远对不上。触发路径是：快搜结果页上的段落 E6，在追问中又被 `search_library` 或 `read_paper` 读到。这时 `tagFor` 会分配一个新编号（如 E20），`place()` 判断 `20 > lastNumber` 后，把它当作新证据发送 `evidence` 事件，并写入这一轮的 `evidence`。结果有三个：
1. 页面出现重复卡片，同一段落带两个编号；
2. 提示词里同一段落既叫 [E6] 又叫 [E20]，模型会把它当成两个独立来源；
3. 往轮追问找到的段落（`:164`）也走同一条路径，跨轮重复出现。

本地库只读核实（`data/app.db`）：10-31 引入此代码之后的 21 条追问中，有 3 条证据的 contextId 等于本次快搜已有段落，编号却不同（例如 `ctx-c1873d04cd04` 在页面上是 rank 6，追问里存成 20）。

**建议**：预留键改为与工具一致的 objectId。由于 `ctxId` 是幂等的，现行数据可直接用 `this.reserve(contextId, contextId, rank)`。旧库中前缀为 UUID 的 objectId（`contexts.id = "ctx-"+uuid`）需要同时预留去掉前缀后的键。也可以在 `ThreadNumbering` 中对两种形态都调用 `tags.reserve`。修改后用 `git grep 'replace(/^ctx-'` 全局检索类似假设。

**置信度**：高

---

### [QS2-02] P1 · Bug（#74 多步契约） · 宽限期截断的「回答已读」段落永远得不到说明，提示条的条数和指引也不对

**位置**：`src/Services/Query/RunRationale.ts:138-149`；`QueryExecutor.ts:865`；`RunRationale.ts:191`；`frontend/src/Pages/Search/useExplainUnread.ts:33-36`；`frontend/src/Lib/Sse/Stream.ts:77`

**证据**：
```ts
// RunRationale.ts
if (options?.graceSignal?.aborted === true && input.signal?.aborted !== true) {
  notify(pipeline, input.queryId, input.write, {
    code: "evidence_rationale_failed",
    message: "Background passage explanations timed out after answering; expand passages to explain on demand",
    count,            // = explainCount，即全部「回答已读」段落数
    error: null,
  });
```
```ts
// 第二阶段：onlyUnread: input.scope === "unread" → readByAnswer = false
// 前端唯一调用：postStream(`/api/queries/${id}/explain`, { scope: "unread" }, …)
// 触发条件：item.readByAnswer === false && item.rationale == null
```

**分析**：回答写完 10 秒后，宽限期计时器（`QueryExecutor.ts:865`）会中止第一阶段。被截断的是 `readByAnswer === true` 的段落，而第二阶段前端只发 `scope: "unread"`，查询条件是 `readByAnswer = false`，所以这些段落永远不会被补上。`scope: "missing"` 虽然在 API 和文档中都有，但全仓没有任何调用方（只有两处路由会 `cancelTask` 它）。另外：
- 提示条里的「展开段落按需判读」对这些段落无效；
- `count` 取的是全部 `explainCount`，已完成批次的段落也被算作失败；
- 前端遇到 `error: null` 时显示「模型未对 N 条证据返回相关性说明」，与超时的实际原因不符；
- 这个提示会持久化，重新打开运行时继续显示。

**建议**：宽限期截断后有两种修法，任选其一：
1. 让前端在提示条或展开时调用 `scope: "missing"`（`onlyUnexplained` 已经支持）；
2. 让 `"unread"` 的范围包括 `rationale IS NULL` 的已读段落。

同时，`count` 应改为实际缺说明的条数（可在截断后查询 `rationale IS NULL AND readByAnswer = 1` 计数）。

**置信度**：高（触发条件是判读模型较慢，回答结束 10 秒后仍有批次未完成；按思考模式下单批最长 82 秒的实测记录，这种情况常见）

---

### [QS2-03] P2 · Bug（原则 8 取消信号） · `await aspects` 不受宽限期约束，可让运行在回答结束后被拖住数分钟

**位置**：`src/Services/Query/RunRationale.ts:80-83`、`:116-125`；`EvidenceRationale.ts:196-217`、`:123-157`

**证据**：
```ts
const askAspects = (concepts) => config != null
  ? startQuestionAspects(input.queryId, input.question, concepts, config, input.write, input.signal, countTokens)
  : null;
…
const outcome = await explainEvidence({ …, signal: explainSignal, aspects: await aspects, … });
```

**分析**：维度调用用的是 `input.signal`，不含 `graceSignal`，而且失败时返回 `[]`、永远不会 reject。`callForJson` 每次尝试的超时是 120 秒，`withRetry` 重试 3 次，外加 `streamChat` 内部的首字前重试，最坏情况下会等 6 分钟以上。如果判读模型很慢或卡住，维度调用在回答结束时还没返回，宽限期计时器中止 `graceSignal` 后，`explain()` 仍停在 `await aspects` 上。`QueryExecutor` 的 `await judging` 也就一直不结束，运行停留在 answering 状态，`finalizeQuery` 被推迟，与「10 秒宽限」的设计意图不符。

**建议**：用 `Promise.race` 让 `aspects` 和 `explainSignal` 一起等待，中止时按宽限期分支处理。或者把维度调用的信号也合并进 `graceSignal`：中止后返回 `[]`，再由 `explainEvidence` 的 `gate.acquire(signal)` 立即抛出 AbortError，走现有的降级分支。

**置信度**：中（需要判读模型在规划结束到回答结束这段时间内一直没返回维度；代码路径已核实）

---

### [QS2-04] P2 · Bug · 已取消追问轮次的证据没有被预留编号，后续轮次的新证据会与它撞号

**位置**：`src/Services/Query/FollowUp/FollowUpExecutor.ts:126`、`:157-179`；`:350`；`FollowUpRepository.ts:101-121`

**证据**：
```ts
const earlier = listFollowUps(turn.queryId).filter((other) => other.seq < turn.seq && other.status === "done");
…
} catch (err) {
  if (signal.aborted) return { status: "cancelled", ...cite(draft) };   // 取消轮次也存 evidence
```

**分析**：取消的轮次会经 `cite(draft)` 存下部分回答和已引用的证据（例如 E31、E32），前端 `useFollowUps.ts:119` 会把所有轮次的证据平铺显示在页面上。下一轮只对 `status === "done"` 的轮次调用 `reserve`，`lastNumber` 里不包含 31 和 32，于是新证据又从 E31 开始编号。结果是页面上两个不同来源共用同一编号，同一个 `[E31]` 的指向也有歧义。

**建议**：预留编号时遍历所有已有 evidence 的轮次，包括 `cancelled`。如何把已取消轮次的问答放进提示词，可以单独决定；只预留编号也够。

**置信度**：中（本地库目前只有 1 条取消轮次，且没有证据；逻辑路径已核实）

---

### [QS2-05] P2 · 契约（#56） · 第二阶段判读不带规划器的问题分析，用的问题文本也与第一阶段不同

**位置**：`src/Services/Query/RunRationale.ts:187-202`；对照 `QueryExecutor.ts:123`、`:157`、`:247`

**证据**：
```ts
const outcome = await explainEvidence({
  …
  question: query.question,          // 第一阶段用 judgedQuestion = questionNamingCitedPapers(question, cited)
  analysis: undefined,               // 第一阶段用 plan.questionAnalysis
  aspects: query.aspects ?? [],
```

**分析**：`explainEvidence` 的提示词依赖 `requirementsBlock(analysis)`：在给定 required/excluded 条件时，「direct」要求在所需条件下陈述答案。第一阶段有这个块，第二阶段没有。问题分析又不落库（`queries` 没有相应列），同一次运行里展开的未读段落于是按更宽松的标准判读，前后口径不一致。问题文本也不同：第一阶段用 @ 标签替换为题名后的问题，第二阶段用原始问题（虽然 `cited` 仍会传入，部分弥补了这一点）。

**建议**：随运行一起保存 `questionAnalysis`（与 `concepts`、`aspects` 同样存 JSON 列），第二阶段读出后传入。问题文本用同一个 `questionNamingCitedPapers(query.question, cited)` 构造。

**置信度**：高（行为差异确定；对判读结果的影响程度需要抽样确认）

---

### [QS2-06] P3 · Bug · 第二阶段的失败提示不持久化，第一阶段的旧提示在补全后也不清除

**位置**：`src/Services/Query/RunRationale.ts:203-212`

**证据**：
```ts
if (outcome.failed > 0) {
  const notice = { code: "evidence_rationale_failed", … };
  log.warn(…);
  void input.write("evidence_rationale_notice", notice);   // 未 setQueryRationaleNotice
}
```

**分析**：与第一阶段 `notify()` 的「保存后发送」契约不一致。重新打开运行时，第二阶段的失败不会显示。反过来，第一阶段留下的 `rationale_notice`（例如 QS2-02 的超时提示）在第二阶段全部补全后仍会保留，回放时继续显示错误信息。

**建议**：第二阶段结束时按剩余缺说明的条数重写或清空 `rationale_notice`。

**置信度**：高

---

### [QS2-07] P3 · 规范 · `callForJson` 自定义 `shouldRetry` 绕开默认的不可重试判断，并与 `streamChat` 内部重试叠加

**位置**：`src/Services/Query/EvidenceRationale.ts:150-156`；对照 `Lib/Concurrency/Retry.ts:6-14`、`Providers/LLM/index.ts:142-170`

**证据**：
```ts
shouldRetry: (err) => err.name !== "AbortError",
```

**分析**：默认的 `defaultShouldRetry` 会排除 `isApiError(err) && !err.retryable` 的错误（AUTH_ERROR、400 等）。覆盖成上面的写法后，密钥无效时每个批次（以及每次单段复查）都会白白调用 3 次。`streamChat` 本身对可重试错误已有 3 次首字前重试，可重试的失败最多要尝试 9 次，进一步放大了 QS2-03 的等待时间。

**建议**：改为 `shouldRetry: (err) => err.name !== "AbortError" && !(isApiError(err) && !err.retryable)`，或者直接去掉，用默认判断。

**置信度**：高

---

### [QS2-08] P3 · 契约（#56） · 回放出来的摘要证据缺 `fulltextSource: "abstract_only"`，`summary` 也与实时事件不同

**位置**：`src/Services/Query/Replay.ts:39-72`；`QueryRepository.ts:586`；对照 `Lib/Evidence/AbstractEvidence.ts:37-59`、`EvidenceBuilder.ts:204-227`

**证据**：
```ts
// 实时：buildAbstractEvidence → summary: `[Abstract only] ${abstract}`, fulltextSource: "abstract_only"
// 落库：summary: fb.abstract；work_id = null
// 回放：fulltextSource: ctx.fulltextSource  ← work?.fulltextSource ?? null → null
```

**分析**：`meta-*` 段落没有 workId，回放得到的 `fulltextSource` 是 null。前端 `SourceBadges` 和 `SourceInspector.passageIsAbstract` 都依赖 `"abstract_only"` 判断，所以同一张卡片在实时显示和重新打开后表现不同。`summary` 的前缀也不一样。

**建议**：在 `getQueryWithContexts` 中按 `fullTextAvailable === 0 && workId == null` 补上 `fulltextSource: "abstract_only"`，或者落库时保存 `fulltextSource`。

**置信度**：中（字段差异确定，界面影响较小）

---

### [QS2-09] P3 · 原则 5 · `explainWithRecheck` 是第一阶段复查逻辑的平行副本，只有实验脚本在用

**位置**：`src/Services/Query/EvidenceRationale.ts:355-380`；调用方仅 `scripts/experiment-judge-stability.ts:54`

**分析**：线上的复查在 `explainEvidence` 内的 `recheckOne`（`:447-472`）中，带信号量和持久化。`explainWithRecheck` 是另一份串行实现，两边的判定条件（`explanation != null`）目前一致，但以后修改其中一份时容易出现行为分叉，导致实验脚本测出的并非线上行为。

**建议**：抽出一个共用的「判读一批、缺项单段复查」函数，由线上流程和脚本共同调用；或者让脚本直接调用 `explainBatch` 加上同一个复查函数。

**置信度**：高

---

### [QS2-10] P3 · 原则 4 · 纯函数放在 Service 文件里

**位置**：`src/Services/Query/EvidenceRationale.ts:237-239 isTable`、`:298-310 requirementsBlock`、`:383-398 buildExplainBatches`（已导出），以及 `:274-295 noteFor` 的映射部分

**分析**：这几个函数没有 I/O、没有状态（`locateRow`/`noteFor` 只多了 warn 日志），按规范应放在 `Lib/Evidence/` 或 `Lib/Query/`。`buildExplainBatches` 已导出，是通用的分批策略。

**建议**：把 `buildExplainBatches` 和 `requirementsBlock` 迁到 `Lib/Evidence/`，Service 文件只留调用、持久化和推送。

**置信度**：高

---

### [QS2-11] P3 · 错误处理 · 单段复查调用失败时，错误不进入 `outcome.error`，提示条显示为「模型未返回」

**位置**：`src/Services/Query/EvidenceRationale.ts:465-468`、`:519-534`

**证据**：
```ts
} catch (err) {
  if (input.signal?.aborted === true) throw err;
  log.warn(…, `Asking one passage again failed: ${String(err)}`);
  return false;
}
```

**分析**：如果主批次成功、复查调用失败（例如限流耗尽或鉴权错误），这些段落会被计入 `failed`，但 `outcome.error` 仍是 null，前端于是显示「模型未对 N 条证据返回相关性说明」。注释（`:525-526`）区分「调用成功但模型漏项」和「调用失败、用户需要处理」，这里把后者错归成了前者。

**建议**：让 `recheckOne` 返回错误信息，由汇总处补进 `outcome.error ??=`。

**置信度**：高

## 已检查未发现问题的方面

- **第一阶段并发**：用 `Semaphore` 先占名额再调用（`acquire` 同步扣减计数），等待按排名先进先出；批次先释放信号量再复查，不会死锁；`gate.acquire(signal)` 能响应中止；两层 `Promise.allSettled` 之后都会重新抛出 AbortError；`withRetry` 带 `signal` 且排除 AbortError；`finish_reason === "length"` 有 warn，截断项会单段复查（#73）。
- **判读未配置**：`canExplain` 判空后只发 `evidence_rationale_unavailable` 提示并直接返回，不影响回答；`startQuestionAspects` 失败时降级为空维度并 warn。
- **仓储层**：`saveEvidenceRationales` 和 `clearQueryResults` 的事务内都是同步操作，没有 await 或网络 I/O；`listPassagesToExplain` 走 `(query_id, rank)` 复合索引并做了列投影；`getQueryWithContexts` 对 contexts 取整行有注释说明理由，并排除了大字段 `references`；子表外键均为 `ON DELETE CASCADE`（contexts、media、followups、queryGroupMembers 等）；`insertFollowUp` 在同一事务内取 max(seq) 后插入，配有唯一索引；`deleteQuery` 的检查和删除是同步完成的。
- **历史搜索**：FTS MATCH 对引号做了转义并用参数绑定；短串用 `instr` 回退；`getQueryPreviews` 有长度上限；`cleanupStaleQueries` 的 `createdAt + "Z"` 在 V8 中解析正确。
- **回放**：`buildQueryReplay` 全程同步收集；DR 事件类型用 Zod 校验，未知类型 warn 后跳过；`dr_writing_facts` 从证据表补回段落。
- **QueryTitle**：标题请求有 30 秒超时，失败时 warn，运行失败时中止标题请求；RunningProgress 在运行结束时按对象身份移除，不会误删新运行。
- **追问**：取消时存成 cancelled 而不是 done；空回答时检查 `stopReason === "length"`；摘要证据只用于快搜追问中获取全文失败的候选，`givenAbstracts` 未启用，符合「追问不附摘要」的约定；`ingest_papers` 的目标库在工具并发前同步创建。
