# 快速搜索执行与本地检索 审查报告

范围：`src/Services/Query/` 下 QueryExecutor、QueryPlanner、LocalRetrieval、LocalSearchPolicy、FtsSearch、AnnSearch、Reranker、RetrievalFilters、RetrievalResults、RetrievalScope、EvidenceBuilder、EvidenceQuality、TableEvidence。HEAD `76380914`。

只读审查。除本报告外未写入仓库。实测用的是 `data/app.db` 的只读（immutable）副本，以及 `data/traces/` 里已有的 trace。没有启动服务，没有访问外网。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 1 |
| P2 | 8 |
| P3 | 7 |

一句话评价：FTS 转义、库范围过滤、@ 引用的结构化通道和取消信号的主干都正确，没有 P0。问题集中在三处。第一，执行流里有一处不必要的串行等待，加上预览证据出得晚，首条证据偏离 SLO。第二，失败或提前退出时，后台的判读和"问题方面"任务没有被取消。第三，几处会静默丢证据的过滤逻辑：`legacyTextBody` 按 `"> "` 切正文，元数据过滤发生在 top-N 截断之后，在线检索后的二次召回在没有新入库论文时退化为全库检索。

## 发现

### [QS1-01] P1 · 性能 · 扩展 ANN 要等早期 ANN 返回后才启动，两次远程 embedding 被串行化

- 位置：`src/Services/Query/QueryExecutor.ts:266`（await 早期 ANN）、`:290-302`（此后才启动扩展 ANN）、`:362`（await 扩展 ANN）
- 证据：

```ts
// L266
earlyAnn = earlyAnnPromise !== null ? await earlyAnnPromise : [];
...
// L290-302：上面 await 返回后才执行
if (!ftsOnly) {
  const expandedAnnQueries = unseenQueryTexts([...plan.rewrites, ...(plan.nativeRewrites ?? [])], [searchQuestion]);
  if (expandedAnnQueries.length > 0) {
    ...
    expandedAnnPromise = annSearchRoutes(expandedAnnQueries, limit, scopeIds, signal, ctx.tracer).catch(...)
```

- 分析：扩展 ANN 只依赖 `plan`，与早期 ANN 的结果无关。早期 ANN 在规划之前就已启动，规划结束后才 `await` 它。早期 ANN 慢于规划时，扩展 ANN 的 embedding 请求被推迟到早期 ANN 返回之后。注释写着"Start batched expanded ANN before synchronous FTS queries so remote embedding overlaps SQLite FTS"，本意是重叠，但实际被前一个 await 挡住。
  - 实测：最近 120 条快搜 trace，`wait_for_early_ann` 超过 300 ms 的有 18/119 次（15%）。整体 p90 为 2.1 s，最大 9.5 s。
  - `expanded_ann` 的 p50 是 1.07 s，p90 是 6.4 s，最大 14.4 s。
  - 这 18 次里，保守估计（取 `min(等待, expanded_ann 耗时)`）能省中位 1.7 s、最大 9.5 s。
  - 违反 SLO：首条证据 < 5 s 与 Local ≤ 30 s。违反第一原则 7 的精神，即管线不设人为的串行边界。
- 建议：规划返回后，先启动扩展 ANN，再 `await` 早期 ANN。两者放进同一个 `Promise.all`，保持现有的失败语义（ConflictError 与 Abort 仍然重抛）。
- 置信度：高。调用顺序来自源码，耗时来自 trace。省时数字是估计值。

### [QS1-02] P2 · 性能 · 早期 FTS 把整句问题的每个词 OR 起来且没有停用词过滤，长问题会同步阻塞事件循环数秒

- 位置：`src/Services/Query/QueryExecutor.ts:205`；`src/Services/Query/FtsSearch.ts:97-101`、`:140-147`
- 证据：

```ts
earlyFts = ftsSearch([searchQuestion], limit, scopeIds);   // 无 concepts
...
const words = trimmed.split(/\s+/).filter((w) => w.length > 0).map((w) => `"${w.replace(/"/g, '""')}"`);
let rows = cascadeFts(stmt, ftsPhraseLevels(words, concepts), ...)   // concepts 为空时 = words.join(" OR ")
```

- 分析：这条路由没有概念约束，MATCH 表达式是 `"the" OR "of" OR ...`。`ORDER BY rank` 要给所有命中行算 BM25，`the`、`of`、`in` 这类词命中约 17.8 万个视图中的大部分。better-sqlite3 是同步调用，会阻塞整个守护进程的事件循环，其他运行的 SSE 和 LLM 回调都会卡住。`queryBodySchema.question` 没有长度上限（`Types/Query.ts:92`）。
  - 在真实库上用 node + better-sqlite3 实测：把一篇 173 词的摘要作为问题，一次 5.0 s，一次 4.6 s。
  - 用 sqlite3 命令行跑 300 个常见词的 OR，耗时 29.6 s。
  - 对照：正常问题的 `early_fts` 在 trace 里 p50 82 ms，p90 157 ms，最大 490 ms，所以平时看不出来。只有用户粘贴长段文字（如摘要）时触发。
- 建议：根因是把停用词当作检索词，而不是 limit 太小。早期路由应过滤停用词，或只取 IDF 最高的若干词。若不想实现，可以只在词数不超过某个小值时才跑这条路由，因为长问题的早期路由对召回的贡献本来就接近于零。不要用截断问题来掩盖。
- 置信度：中。耗时是实测，但粘贴长问题的频率未知。

### [QS1-03] P2 · Bug · `filterShortChunks` 用 `lastIndexOf("> ")` 猜正文起点，含 `>` 的结果段落被误删

- 位置：`src/Services/Query/EvidenceQuality.ts:21-23` → `src/Lib/Evidence/EvidenceViewPolicy.ts:42-45`、`:52-59`；调用点 `QueryExecutor.ts:390`、`LocalRetrieval.ts:160`
- 证据：

```ts
function legacyTextBody(view) {
  const idx = view.content.lastIndexOf("> ");
  return idx >= 0 ? view.content.slice(idx + 2).trimStart() : view.content;
}
... isLegacyShortViewEligible: body.length >= 30 && !isExtractionPlaceholder(body)
```

- 分析：视图内容的格式是 `Title > Section: body`。正文里含 `> `（`n > 10`、`p > 0.05`、`yield >90 %`、`U > G`、氨基酸替换 `Tyr > Ala`）时，`lastIndexOf` 命中的是正文里的那个位置，剩下的尾巴不足 30 字符，整段在权威正文校验之前就被丢弃。
  - 全库 175,066 条文本 lexical 视图中，1,097 条的 legacy 正文 < 30 字符。
  - 其中 162 条的存储正文 ≥ 30 字符且 `content.endsWith(body)`，即确实被误删。
  - 例：`... across each particle ( n > 10 particles).`，`... CD63-MCP (Tyr > His).`。这类句子是方法与结果里最该保留的定量证据。
  - 同文件 `EvidenceQuality.ts:25` 的注释写着"never infer offsets from punctuation"，而这里恰好是按标点推断偏移，与该设计矛盾。
  - 权威路径 `isSubstantiveTextBody`（`ChunkFilter.ts:180`）本来就检查真实正文的 `length < 30`，所以 legacy 阶段的这条重复检查既多余又有害。
- 建议：`filterShortChunks` 对文本视图只保留 `content.length > 0`，把 30 字符判断交给 `filterEvidenceCandidates` 里基于存储正文的 `evaluateEvidenceView`。该函数在正文无法映射时才回退到 legacy 判断。
- 置信度：中高。误删数量来自对真实库的统计。这 162 条是否都能通过后续的分类器，没有逐条验证。

### [QS1-04] P2 · Bug / 资源泄漏 · 回答失败或提前退出时，后台判读与"问题方面"任务不会被取消

- 位置：`QueryExecutor.ts:247`（`useConcepts` 启动 aspects 的 LLM 调用）、`:529-533`、`:618-622`（无证据提前退出）、`:731-741`（启动判读）、`:787-837`（回答可能抛错）、`:865`（唯一的 `judgeGraceAc.abort()`）、`:891-912`（catch）
- 证据：

```ts
const judgeGraceAc = new AbortController();
const judging = rationale.explain(ctx, explainCount, { ..., graceSignal: judgeGraceAc.signal }).then(() => null, (err) => err);
...
throw new ProviderError("Answer model returned no text ...")   // 走到 catch，judgeGraceAc 从未 abort
```

- 分析：判读使用的信号是 `any([run signal, graceSignal])`。run signal 只在用户取消时才会 abort（`TaskRegistry.cancelTask`）。回答抛出非取消类错误后，两个信号都不会触发。
  - 触发路径一：回答模型返回空文本、`finish_reason=length`（#73 记录的真实现象）、5 分钟超时、提供方 5xx。此时 Stage 1 判读继续对最多 60 段发 LLM 请求，并写入已标为 error 的运行的 `contexts.rationale`。
  - 用户随即点"重新生成"时，`clearQueryResults` 清空了 contexts，而 `ctxId(objectId)` 是确定性 id。旧判读任务的 `UPDATE contexts ... WHERE query_id=? AND id=?` 会写进新运行的同名行。`regenerate` 路由只取消 `explainTaskId(..., "unread"|"missing")`，不会取消这个 Stage 1 任务。
  - 触发路径二（更常见）：`finishWithoutEvidence`（本地库为空或无命中，L529-533、L618-622）直接 return。此前 L247 已经用判读模型发起了 `questionAspects` 的 LLM 调用。调用白白完成，之后还会向已 done 的运行写 aspects。
  - 违反 #74（每条退出路径都要走完契约）和原则 8（取消信号端到端）。
- 建议：把 `judgeGraceAc` 提到 try 外层，在 catch 和 finally 里 abort。或者给 `startRunRationale` 创建一个与运行生命周期绑定的 `AbortController`，所有退出路径（含提前 return）统一 abort。
- 置信度：高。控制流来自源码。LLM 调用在后台持续的假设基于 `startQuestionAspects` 与 `explainEvidence` 只绑定 `input.signal`。

### [QS1-05] P2 · Bug · 在线或混合检索后的二次召回在没有新入库论文时退化为全库检索

- 位置：`QueryExecutor.ts:452-471`；`LocalRetrieval.ts:70`、`:115-117`
- 证据：

```ts
// 注释：Re-retrieve only newly ingested papers
paperIds: onlineResult.ingested.length > 0 ? onlineResult.ingested : undefined,
```

```ts
// LocalRetrieval.ts:70
if ((scope !== "all" && scope.length === 0) || paperIds?.length === 0) return [];
```

- 分析：`ingested` 为空（全部只拿到摘要、获取失败或被配额跳过）时，三元式传 `undefined`，`localRetrieval` 不做 paperId 预过滤，对 `scope: [target]`（入库目标库）做完整的 FTS+ANN 检索。
  - 这与注释（commit `4d40dd55`）、`docs/retrieval-pipeline.md`"补检索新入库论文"的语义不符。该函数明明在 `paperIds?.length === 0` 时直接返回 `[]`，说明作者本意就是"没有新论文就不召回"。三元式把这条保护绕开了。
  - online 模式此前没有做过本地召回，于是证据列表会混入与问题无关的库内段落。重排下限只有 0.05，挡不住。
  - hybrid 模式则对同一问题重复做一遍 FTS、ANN 与填充。
- 建议：`ingested` 为空时直接跳过二次召回（`expandedCandidates = []`），不要传 `undefined`。若要保留库内兜底，应当显式、可见，并在文档里写明。
- 置信度：中。行为来自源码，意图来自注释与文档。触发频率（`ingested` 为空的比例）没有统计。

### [QS1-06] P2 · Bug / 原则 1 · 元数据过滤发生在各路 top-N 截断之后，会损失召回，甚至误报"无证据"

- 位置：`QueryExecutor.ts:404-416`（过滤）与 `:172`、`:185`、`:205`、`:331`（各路 limit = `maxCandidates` = 50）；`LocalRetrieval.ts:171-173`；`RetrievalFilters.ts:167-208`
- 分析：年份、被引、质量分级和语言等过滤都是对已召回的候选做后置过滤。`localRetrieval` 的注释（L111-114）明确说过 paperIds 必须预过滤，"post-hoc filtering yields 0 results"，但元数据过滤没有做同样的处理。
  - 实测：库里 3,780 篇，其中 1,522 篇（40%）年份 ≥ 2024。对 6 个典型 FTS 查询的前 50 条取样，年份 ≥ 2024 的条数是 36、40、44、5、31、43。`CRISPR delivery` 只剩 5/50。
  - 问题含"近年 / recent"时，规划器会产生 `minYear`（`PlannerPrompt.ts:35`）。这类问题的有效候选池可能只剩原来的一成。
  - `applyFiltersWithRelaxation` 只会放宽 `minSourceQuality`。全部被滤掉时返回 `[]`，进而走 L503-506 的"No relevant evidence found in this library"，而库里其实有符合过滤的论文。
  - 违反原则 1：这是用后置过滤掩盖召回预算的问题。
- 建议：先用一条 SQL 在 `works`（及 `journal_quality_cache`）上算出符合过滤条件的 workId 集合，再作为预过滤并入 `annScopeFilter` 与 `ftsScopeFilter`（与 paperIds 同一机制）。保留后置过滤作为兜底。
- 置信度：中。取样数据是真实的。"全部被滤掉"的极端情形需要冷门主题，没有逐条复现。

### [QS1-07] P2 · 性能 / SLO · 首条预览证据的 p95 约 13.7 s（SLO 为 5 s），且早期 FTS 结果从不展示

- 位置：`QueryExecutor.ts:539-543`（预览发出点）、`:205`（早期 FTS）、`:362`（等待扩展 ANN）
- 分析：预览（`streamPreliminaryEvidence`）要等规划、扩展 ANN、扩展 FTS、实体 FTS、填充、质量过滤全部完成后才发出。
  - 实测：最近 145 条本地快搜 trace，以 `rerank_api` 起点近似预览发出时间（预览紧接在它之前）：p50 5.5 s，p90 12.0 s，p95 13.7 s。
  - 同批数据：规划结束 p50 3.1 s、p90 4.4 s；早期 ANN 结束 p50 3.2 s、p90 6.4 s；早期 FTS 只要 p50 82 ms。
  - 早期 FTS 在 0.1–0.5 s 内就有结果，但 ANN 主要卡在远程 embedding（单次 p50 3.2 s）。要达到 p95 < 5 s，需要先展示不依赖 embedding 的结果。
  - 前端已支持 `preliminary` 行被后续重排结果原位替换，所以改动只在后端。
  - 文档状态：`docs/architecture.md` 的 SLO 表仍写"首条证据要等重排完"，与代码不符（预览自 10-23 起已存在）。只列证据模式没有预览，`docs/reports/2026-11-01-feature-acceptance.md` 已接受，不在此重复。
- 建议：规划返回后，先用早期 FTS（和已就绪的早期 ANN）做一次预览，再继续扩展路由。这是质量与延迟的取舍：FTS-only 预览的排序较粗，但会被重排结果替换。具体取舍请产品方确认。
- 置信度：中。预览时间是用 `rerank_api` 起点近似的。

### [QS1-08] P2 · Bug / 规范 · 规划器 schema 不接受 `null`，一个非核心字段为 null 就让整个快搜失败

- 位置：`src/Services/Query/QueryPlanner.ts:24-42`、`:100`
- 证据：

```ts
coreEntities: z.array(z.string()).optional(),
cleanedQuestion: z.string().optional(),
queryIntent: z.string().optional(),
domain: z.string().optional(),
...
const llm = llmPlanSchema.parse(raw);     // L100
```

- 分析：注释写着"all fields optional to tolerate missing/malformed data"，根目录 `CLAUDE.md` 也要求 LLM 输出走 lenient schema。但 `.optional()` 不接受 `null`。我用项目安装的 zod 验证：`{coreEntities: null}`、`{cleanedQuestion: null}`、`{coreEntities: "a, b"}` 都抛 ZodError。
  - 提示词示例里 `suggestedFilters`、`subfield` 本来就是 `null`，会诱导模型对 `coreEntities`、`domain` 等字段也输出 `null`。只有 `sourceLanguage`、`nativeRewrites`、`nativeKeyphrases`、`subfield` 声明了 `nullable`。
  - ZodError 会被 `withRetry` 重试一次（`shouldRetry` 对它返回 true），再失败就抛出。快搜在规划阶段整体失败，而这些字段都不是核心字段，本可以降级为缺省值。
  - 已查日志，没有观察到真实发生过的记录（`data/logs` 中 0 条）。这是潜在触发，不是已发生的事故。
- 建议：非核心字段统一用 `.nullish()` 加 `.catch(undefined)`，只让真正必需的字段（至少要有可用的问题或 rewrites）导致失败。
- 置信度：中。zod 行为已验证，模型输出 `null` 的概率未知。

### [QS1-09] P2 · Bug · 证据入库失败只记 warn：证据已推送给页面，但没有落库，后续判读静默为空

- 位置：`src/Services/Query/EvidenceBuilder.ts:279-291`
- 证据：

```ts
try {
  insertContexts();
  ...
} catch (err) {
  log.warn({ module: "EvidenceBuilder" }, `DB persistence failed: ${(err as Error).message}`);
}
// 之后照常 SSE 推送
```

- 分析：`insertContexts` 是单个 sqlite 事务，失败会整体回滚。吞掉异常后，页面仍然展示证据与流式回答。但 `contexts` 表是空的：
  - `listPassagesToExplain` 读到 0 段，判读什么都不做，也不报错。
  - 运行以 `done` 结束，重新打开历史记录时证据为空。
  - 用户没有收到任何降级提示（没有 `notifyDegradation`）。
  - 触发条件：写锁被占用超过 `busy_timeout` 5 s（`DB/Client.ts:29`，例如入库事务或另一次运行的持久化同时进行），或其他约束错误。
  - 证据是这次运行的主要产物，回放路由完全从 DB 读取。warn 只让开发者知道，不满足"降级须可见"的精神。
- 建议：让异常传播，使运行以 error 结束。如果坚持降级，至少要发出用户可见的降级通知，并跳过判读。
- 置信度：中。触发需要写锁竞争，概率低。

### [QS1-10] P3 · 数据契约（#56）· ANN 候选的 `caption` 是 `""`，FTS 候选是 `null`，同一段落的 `section` 取决于哪一路胜出

- 位置：`AnnSearch.ts:29`、`:143`；`FtsSearch.ts:22`、`:82`；`EvidenceBuilder.ts:53`、`:181`、`:305`（`section: candidate.caption`）
- 分析：入库时 LanceDB 写 `obj.caption ?? ""`（`IngestionWriter.ts:160`），SQLite 的 `evidence_objects.caption` 为 null（库中有 73,581 行为 null）。RRF 取单路贡献最大的候选作为代表，ANN 胜出时 `section` 为 `""` 而不是 `null`。前端 `EvidenceCard.tsx:125` 判断的是 `item.section != null`，空字符串会进入渲染分支，只显示"Results · "之类的空标签。同一类型的构造路径没有填成一致的值。
- 建议：在 `annSearchRoutesWithVectors` 里把空 caption 规整为 `null`。
- 置信度：中。UI 的实际渲染效果没有在界面上验证。

### [QS1-11] P3 · Bug · 重排后全部低于下限时，"初排"预览行会留在页面上

- 位置：`QueryExecutor.ts:541-543`（发预览）与 `:612-622`（无证据退出）；前端 `frontend/src/Stores/QueryStore.ts:84`
- 分析：预览行只在收到 `stage === "evidence"` 的进度事件时才被前端清除（该事件在 L625 发出）。当 `topK` 为空且没有摘要补位时，在 L618-622 提前 `finishWithoutEvidence`，没有发 `evidence` 阶段事件。页面上会同时出现最多 100 条标着"初排"的行和"No relevant evidence found"的回答，而回放时这些行又不存在。
  - 近乎罕见：284 条 trace 中 `all_below_threshold` 与 `no_evidence_after_rerank` 均为 0 次。
- 建议：`finishWithoutEvidence` 在已发过预览时发一个清除事件，或者在无证据路径上也发 `evidence` 阶段事件。
- 置信度：中。前端是否有其他清除路径只读了 reducer，没有运行界面。

### [QS1-12] P3 · #73 · 回答的 `finish_reason` 只处理了 `length`，其他截断原因被当作成功

- 位置：`QueryExecutor.ts:822-847`；`src/Providers/LLM/Types.ts:124-143`（`normalizeStopReason` 对未知值原样返回）
- 分析：DeepSeek 文档列出的 `content_filter`、`insufficient_system_resource` 也会在有部分文本时结束流。此时 `fullAnswer` 非空，`finishReason` 不是 `"length"`，答案被当作完整答案存库为 done，没有降级通知。#73 的规则是任何"流结束即成功"的消费端都要检查终止原因。DeepSeek 是文档里的默认回答模型。
- 建议：把 `stop`、`tool_calls`、空值之外的终止原因都当作截断，发 `answer_truncated` 类的降级通知。
- 置信度：中低。需要提供方真的返回这些原因。

### [QS1-13] P3 · 规范 · 编排层里有纯聚合逻辑、空 catch 和未经 schema 的 `JSON.parse`

- 位置：`QueryExecutor.ts:660-721`，其中 `:685-692`
- 证据：

```ts
try {
  const parsed: unknown = JSON.parse(meta.sources);
  if (Array.isArray(parsed)) sources = parsed.filter((s): s is string => typeof s === "string");
} catch {
  /* malformed JSON, skip */
}
```

- 分析：违反三条规则。(1) 空 `catch {}` 且不记 warn。(2) 外部数据用 `JSON.parse` 加手写类型收窄，而不是 Zod。(3) 约 60 行纯聚合（按论文统计 chunk、按提供方汇总）写在编排函数里，而纯函数应在 `Lib/`。
  - `QueryExecutor.ts` 共 922 行。`executeQuery` 作为单一流程不拆是 `completed-archive.md` 记录过的例外（当时 881 行，之后增长了 41 行），所以这里不单独报告文件超长。这段聚合与流程无关，是最容易外移的部分。
- 建议：抽成 `Lib/Telemetry` 或 `Lib/Evidence` 下的纯函数，`sources` 用 Zod 解析，失败时 warn。
- 置信度：高。

### [QS1-14] P3 · 规范 · 4 处 `(err as Error).message`

- 位置：`QueryExecutor.ts:312`；`FtsSearch.ts:58`；`EvidenceBuilder.ts:290`、`:419`
- 分析：`err` 是 `unknown`，却用 `as Error` 强转。非 Error 的抛出物（字符串、`undefined`）会得到 `undefined` 或在 `null` 时抛 TypeError。同文件已经在用 `errorText(err)`（`QueryExecutor.ts:191`、`:559`）。
- 建议：统一用 `errorText(err)`。
- 置信度：高。

### [QS1-15] P3 · 死代码与改名残留（原则 2、3）

- 位置：`AnnSearch.ts:153-160`（`annSearchWithVectors`）；`LocalRetrieval.ts:27-28`、`:205-207`
- 分析：
  - `annSearchWithVectors` 全仓（`src`、`scripts`、`docs`）没有调用方。
  - `LocalRetrieval.ts:207` 的 `export { ftsSearch, ftsEntitySearch, annSearch, fillContent, applyFiltersWithRelaxation }` 中，只有 `fillContent` 有外部使用者（`QueryExecutor` 和一个消融脚本）。其余几个，调用方都改成直接从 `FtsSearch`、`AnnSearch`、`RetrievalFilters` 导入了。`LocalRetrieval.ts:27-28` 导入 `ftsSearch`、`ftsEntitySearch`、`annSearch` 仅为了转出。注释"Exported building blocks for overlapped pipeline"已过时。
- 建议：删除 `annSearchWithVectors`、无用的 re-export 与对应 import。`fillContent` 若要保留，应放到一个明确的位置。
- 置信度：高。

### [QS1-16] P3 · 并行副本（原则 5）· 快搜首轮检索与 `localRetrieval` 各自实现了同一段后半流程

- 位置：`QueryExecutor.ts:379-416` 对照 `LocalRetrieval.ts:153-173`
- 分析：RRF → `fillContent` → `completeTableEvidence` → `filterShortChunks` → `filterEvidenceCandidates` → `bestViewPerObject` → 元数据过滤，这 7 步在两处各写了一遍。两份已经出现分叉：`localRetrieval` 没有 `ftsEntitySearch` 路由和早期的整句 FTS 路由。QS1-03 与 QS1-06 的修复也得改两处。
  - 实体路由是否保留，已由 `docs/plans/2026-12-08-retrieval-path-convergence.md` 决定为"中性、暂保留、待补中问英基准"。所以本条只指出重复，不要求让两边行为一致。
  - 另有一点：`fillContent` 在 `LocalRetrieval.ts` 内直接 `db.select`。这个文件是编排层，按规范应通过 Repository。
- 建议：抽出一个"路由列表 → 候选"的共享函数，供两处调用。
- 置信度：中。

## 已检查未发现问题的方面

- **FTS5 转义与注入。** 每个词都加引号，内部 `"` 双写（`FtsSearch.ts:142-145`）。概念词经 `cleanConceptTerm` 去引号和反斜杠，再由 `ftsConceptClause` 加引号。我在内存库里实测了 `NEAR`、`"`、`a"b`、`?`、`+`、`-` 以及 600 个 OR 项，均不报语法错。`*`、`(`、`:` 在引号内都是字面量，没有注入面。
- **库范围与 ANN 预过滤。** `scopedWorkIds`、`annScopeFilter`、`ftsScopeFilter` 三者的语义一致。空范围返回 `null` 并短路。LanceDB 的 `where` 默认是预过滤。`all` 用 `NOT IN 孤儿` 与 FTS 的 `EXISTS library_works` 等价。`lanceInFilter` 对单引号做了转义。
- **#78 与 @ 引用。** 规划与检索只看 `[cited paper N]`，重排与判读看题名（`judgedQuestion`）。被引论文经 `paperIds` 单独召回，不带筛选，并经 `keepCitedPapers` 保留。名额不被挤占。
- **#76 名额。** 本范围内的名额分配（`keepCitedPapers`、`capPerWork`、`topN`）都按排名而不是到达顺序。在线获取的 `RankedQuota` 不在本范围内。
- **#80 摘要附加阶段。** 回答和判读阶段的摘要附加由 `AnswerPrompt`、`EvidenceRationale` 实现，不在本范围内文件里，这里没有撤掉。
- **QueryExecutor 不直接访问 `db.*`。** 它的导入里没有 `@/DB`，全部经 Repository 与 Service。
- **取消信号。** `ctx.checkAbort()` 覆盖各阶段边界。早期 ANN 与扩展 ANN 的 `catch` 对取消的处理一致。`withRetry` 的调用方（规划器）传了 `shouldRetry` 排除 `AbortError`。重排器的 `withRetry` 在信号 aborted 后会抛 AbortError（`Retry.ts:44,57`），所以执行器里的 `catch` 不会把取消当成降级。`Promise.allSettled` 之后有重抛。
- **重排失败降级。** 有 warn、trace 事件和 `reranker_unavailable` 降级通知，并回退到 RRF 排序（`QueryExecutor.ts:553-569`）。
- **#73 的空答案与 `length`。** 已经处理，并抛出带 finish_reason 的 `ProviderError`。
- **SQL 变量上限。** better-sqlite3 编译的 `SQLITE_MAX_VARIABLE_NUMBER` 是 32766，`readEvidenceBodies` 分批 400，其余 `inArray` 的规模也远低于该值。`EvidenceBuilder` 的批量写入按 `floor(900 / 列数)` 分批。
- **`readEvidenceBodies` 的开销。** 在真实库上取 800 个视图实测冷读 0.24 s、热读 5 ms，不是瓶颈。
- **FTS 实际耗时。** `retrieval_expanded` 的 trace 值为 154–398 ms，`expanded_fts` 的 p50 为 52 ms、p90 为 123 ms，实体路由 p50 为 7 ms。
- **未能证实。** 在线二次召回用 `scope: [target]`，而 `ingested` 里含 `duplicate` 工作。`retainAbstractOnly` 会把重复项补进目标库（`MetadataOnly.ts:48`），但常规的 `IngestStep` 去重路径是否同样补标签，我没有追到底。若不补，这些论文会被范围过滤静默丢掉。建议后续核对。
- **范围外。** 质量过滤策略本身（`EvidenceClassifier`）与 `RankedQuota` 实现不在本轮范围。
