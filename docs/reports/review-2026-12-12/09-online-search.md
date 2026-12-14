# 在线搜索、候选排序与获取名额 审查报告

范围：`src/Services/Online/**`、`src/Lib/Acquisition/**`、`src/Lib/Pipeline/RankedQuota.ts`、`src/Lib/Pipeline/PaperFunnel.ts`。为追调用链还读了 `AcquisitionPipeline.ts`、`AcquisitionRace.ts`、`IngestionPipeline.ts`、`IngestPapers.ts`、`EmbedFlusher.ts`、`CoCitedRecall.ts`、`OnlineRankScoring.ts`、`QueryExecutor.ts` 的相关段落。HEAD：76380914。未运行服务，结论来自读码、调用链追踪和 `git log -S` / `git show`。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 0 |
| P2 | 5 |
| P3 | 9 |

整体评价：`RankedQuota` 按排名放行、先预约后等待、失败与取消时归还名额的实现是正确的，取消信号在搜索、获取、共引三条链路上穿透完整，补引用数与摘要的级联降级都有 warn。问题集中在边缘：12-03 一次不相关提交悄悄删掉了下载地址的内网拦截；快搜路径丢弃了搜索阶段的降级通知，10 秒截止线丢掉的来源没有任何日志；获取段结束时的「撤回未完成向量的作品」会误删另一个并发运行正在写的作品；同 DOI 去重不取较高引用数，与文档不符。

与其他报告的重叠：ONL-06 与 ING1-08、X1-03 同类（本范围的 `OnlineSearch.ts` 没被它们列出）；ONL-12 的 `SearchDispatch` 纯函数归属见 X2-11，不重复。

## 发现

### [ONL-01] P2 · C / 安全 · 12-03 提交删除了下载地址的内网与回环拦截，注释和日志仍声称有 SSRF 防护

位置：`src/Lib/Acquisition/UrlValidation.ts:4-9`；调用方 `src/Providers/FullText/FullTextExtractor.ts:71-78`、`src/Providers/Download/FetchDownload.ts:32`、`src/Services/Ingestion/DownloadDispatch.ts:25`、`src/Services/BrowserConnector/Bridge.ts:400-401`；重定向跟随见 `src/Lib/HttpClient.ts:137-176`。

证据：

```ts
// UrlValidation.ts 现状
export function validateDownloadUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked download: unsupported scheme "${parsed.protocol}"`);
  }
}
// FullTextExtractor.ts:71-77
// SSRF guard: validate landingUrl before publisher requests.
try { validateDownloadUrl(landingUrl); } catch { log.warn(..., `SSRF blocked: ${landingUrl}`); landingUrl = null; }
```

`git show aa7221de`（2026-12-03，标题「support NODE_EXTRA_CA_CERTS via Node TLS fallback…」）从该文件删除了 36 行：`localhost`、`*.localhost`、IPv4 私网段、IPv6 回环 / 唯一本地 / 链路本地、IPv4 映射地址的判断。该检查由 `5464dd5a`（10-23，审计 P3-13）加入，对应 `docs/research/2026-05-29-comprehensive-code-audit.md` 的 SSRF 条目。提交说明与任何文档都没有记录这次删除是有意的，`HttpClient` 里也没有补上等价检查（对 `isIP|169.254|isPrivate` 全库检索，只有代理绕过 `Lib/Proxy.ts` 与遥测脱敏，两者不是拦截）。

分析：下载与出版商页面抓取的地址来自半可信上游（DOI 解析的最终落点、Unpaywall / 出版商元数据、镜像站）。`resolveDoiUrl` 的 HEAD 请求跟随重定向后直接返回最终地址（`DoiResolver.ts:22-27`），只排除回到 doi.org。现在 `http://127.0.0.1:3000/...`、内网地址、云元数据地址都能通过 `validateDownloadUrl`，`http.fetch` 的重定向循环对每一跳也不再检查。可达路径：`FullTextExtractor` → `extractHtmlViaHttp(url)`（`HtmlContentExtractor.ts:112`）会请求该地址，`text/html` 响应会被当作文章正文抽取入库。PDF 下载路径有 `%PDF-` 魔数检查，不会落盘非 PDF，但请求本身（带副作用的 GET）已发出。后果受限于单用户本机部署，但 Docker 形态（`CITEMINE_HOST=0.0.0.0`，设置接口含明文 API key，无登录鉴权）下，内网可达性更大。违反「在信任边界校验输入」的安全默认。

建议：先确认删除是否有意。若无意，恢复 `5464dd5a` 的 `isBlockedIpv4/6` 检查；同时让重定向循环对每一跳调用同一校验（审计 P1-15 的遗留）。若有意，删掉 `FullTextExtractor` 中的 SSRF 注释与日志，并在文档记录取舍。

置信度：高（删除事实），中（可利用性：取决于能否让搜索结果的 DOI 落到内网 HTML 页）

### [ONL-02] P2 · A / D（#74、#59）· 获取段结束时的「撤回未写完向量的作品」会误删另一个并发运行正在写入的作品

位置：`src/Services/Online/OnlineSearch.ts:144`、`:192`；`src/Services/Ingestion/AcquisitionPipeline.ts:212-246`；`src/Services/Ingestion/IngestionPipeline.ts:238-252`；`src/Services/Ingestion/EmbeddingWriter.ts:255`。

证据：

```ts
// OnlineSearch.ts
attempted.set(item.input.workId, paper);                       // :144
const withdrawn = new Set(await withdrawUnembeddedWorks(attempted.keys()));   // :192
// IngestionPipeline.ts:239
const pending = [...new Set(workIds)].filter((id) => getWorkEmbeddingStatus(id) === "pending");
// AcquisitionPipeline.ts:234-241（库里已有同 DOI / 指纹的作品，且文件是本地 PDF）
await onAcquired({ input: { workId: existingWorkId, pdfPath: ..., metadata }, fulltextSource: "cross_library", ... });
```

触发路径：并发运行 A 与 B（两个快搜标签页，或快搜与追问）都命中同一篇新论文 X。A 已把 X 写入 `works`（`embedding_status = 'pending'`，`IngestionWriter.ts:35`），向量还在 A 的队列里。B 的 `processPaper` 经 `findExistingWork(..., { includeOrphans: true })` 命中 X；`findReusableFullTextByDoi` 要求 `ready`，所以不走 `onSkipped`，而是走上面的 `onAcquired`，传入的 `workId` 正是 X 的真实 id。B 的 `attempted` 因此含 X。B 自己的队列为空，`await embedDone` 立即返回，随后 `withdrawUnembeddedWorks([X])` 看到 X 仍是 `pending`，调用 `cleanupLanceDbForWorks` 并 `cleanupFailedWork(X)` 删除 `works`、检索视图和证据对象。A 随后的 `batchEmbedChunk` 因 `liveWorkIds` 过滤跳过 X 的记录（`EmbeddingWriter.ts:169-179`），A 的 `ingested` 里仍有 X，`localRetrieval(paperIds)` 取不到它。结果是 A 的回答静默少一篇全文，且 A 没有任何告警。

分析：撤回的判据是「状态为 pending」，隐含前提是「pending 的作品都属于本次运行」。这个前提在复用已有作品的路径上不成立（教训 #59：被调用方应自行校验前提）。`ING1-04` 讲的是失败时传入 id 与实际 id 不一致，机制不同；`ING1-01/02` 讲向量部分失败。本条是跨运行误删。窗口等于 A 的向量写入时间（数秒到数十秒），概率低，但后果是删除另一个运行的数据。

建议：`attempted` 只登记本次运行新写入的作品：在 `ingestSingleItem` 返回 `status === "ingested"` 后再登记 `result.workId`；复用既有作品（`cross_library` 路径、`duplicate` 结果）不登记。同样的处理对 `IngestionPipeline.ts:198` 与 `IngestPapers.ts` 的撤回名单也适用。

置信度：中（调用链逐行核对过；并发窗口未实测）

### [ONL-03] P2 · C / D · 10 秒搜索截止线丢掉的来源没有任何 warn，快搜路径还丢弃了 `onDegradation`

位置：`src/Services/Online/CandidateSearch.ts:229-262`；`src/Services/Online/OnlineSearch.ts:67-76`；`src/Services/Query/QueryExecutor.ts:436-446`；`src/Services/Online/SearchDispatch.ts:76-77`。

证据：

```ts
// CandidateSearch.ts:231-262：截止线触发后
onDegradation?.({ code: "search_deadline", ... });
for (const source of pendingProviders) {
  onDegradation?.({ code: "source_timed_out", ... });
  onProviderResult?.(source, { error: ... });
}
tracer?.event("search_deadline", { ... });          // 仅 tracer，没有 log.warn
searchDeadlineAc.abort(deadlineAbort);
// SearchDispatch.ts:77：被截止线中止的来源
if (err instanceof Error && err.name === "AbortError") return;   // 静默
// OnlineSearch.ts:67：调用 searchOnly 时不传 onDegradation / onProviderResult
const { ranked, coCited, tail } = await searchOnly(plan, { progress, signal, maxResults, sources, filters, tracer, funnel, preference });
```

分析：`CLAUDE.md` 规定「业务降级允许，每次降级必须 warn 记录原因」。截止线是降级：未返回的来源被中止，其结果被丢弃。该分支只有三个出口：`onDegradation`（快搜主路径不传）、`onProviderResult`（同样不传）、`tracer?.event`（只在 `TRACE=1` 或遥测记录时有 tracer）。被中止的来源在 `streamSearchProviders` 里以 AbortError 静默返回，`searchOneQuery` 对 AbortError 也不 warn。因此生产环境的快搜里，PubMed 在第 11 秒才返回被丢，日志与界面都没有痕迹（只有 `progress.stage("search", "progress", "Search complete: 5/7 providers")` 一行未编码的英文）。前端已为 `search_deadline`、`source_timed_out`、`source_failed`、`source_partial_failure` 准备了翻译键（`frontend/src/Lib/Progress.ts:53-56`），说明设计意图是让用户看到，而 `QueryExecutor` 有现成的 `notifyDegradation`，只是没传进 `onlineSearch`。`docs/reports/2026-11-08-quick-search-latency-tuning.md:47` 记录了「偶有 PubMed / bioRxiv 在 10–14 s 返回被丢」，所以这不是理论情形。

建议：在截止线分支补 `log.warn`（含来源名与耗时）。`onlineSearch` 增加 `onDegradation` 参数，由 `QueryExecutor` 传入 `notifyDegradation`，再透传给 `searchOnly`。

置信度：高

### [ONL-04] P2 · A / D（#20、原则 9）· 同 DOI 去重不取较高引用数，0 被当成已知值而不再补查；与文档不符

位置：`src/Services/Online/SearchDispatch.ts:324-337`（`mergeProvenance`）、`:410-413`（同 DOI 分支）、`:415-423`（同题名分支）；`src/Services/Online/IncompleteCandidates.ts:57-59`；文档 `docs/retrieval-pipeline.md:17`。

证据：

```ts
// 同 DOI：只合并来源，引用数仅在保留记录为 null 时才补
if (sameDoi != null) { mergeProvenance(sameDoi, p); continue; }
// 同题名：取较高引用数
const citations = Math.max(sameTitle.citationCount ?? 0, p.citationCount ?? 0);
...
if (sameTitle.citationCount != null || p.citationCount != null) sameTitle.citationCount = citations;
// IncompleteCandidates.ts:58
return paper.citationCount == null || paper.abstract == null;
```

文档写「去重（同 DOI，或同题名且第一作者对得上；留正式版，再留较新的版本，引用数取两者较高）」，`dedup` 的注释也写「with the higher citation count of the two」。实际只有同题名分支这样做。`mergeProvenance` 里的 `fillMissing` 只填 `null`。

分析：各来源给同一篇论文的引用数不同（Crossref 的 `is-referenced-by-count`、OpenAlex 的 `cited_by_count`、S2、Europe PMC 的 `citedByCount`）。同 DOI 记录合并时，保留的是先到达的那份；若先到的是 0 或偏低值，后到的更高值被丢弃。因为 0 不是 `null`，`fillIncompleteCandidates` 也认为引用数已知，不再向 OpenAlex / S2 补查。引用数进入 `paperQualityScore`（速度项）、`compareEnrichPriority`（预排序截断）和经典优先偏好的排序，所以到达顺序（各来源耗时的竞态）会改变排名。OpenAlex 与 Crossref 同时命中时，OpenAlex 通常先到（并行改写），多数情况结果恰好偏高，所以实际偏差可能不大，但这是不确定的。

建议：把引用数合并移进 `mergeProvenance`：`target.citationCount = max(target.citationCount ?? null, source.citationCount ?? null)`，两者都为 `null` 时保持 `null`；同题名分支的特殊处理随之删掉。

置信度：中（逻辑确凿；对排名的实际影响没有量化）

### [ONL-05] P2 · B · 期刊质量查不到时不缓存，每次搜索对会议名、arXiv `journal_ref` 重复发请求

位置：`src/Services/Online/JournalQuality.ts:60-72`、`:85-98`、`:343-367`；输入来自 `src/Services/Online/SearchDispatch.ts:127-133` 与 `src/Providers/Search/ArXiv.ts:116,172`。

证据：

```ts
// JournalQuality.ts：只有命中才写缓存
if (rank !== null) { ...; writeCache(name, quality, rank); return quality; }
...
return DEFAULT_QUALITY;          // :367，不写缓存
// SearchDispatch.ts:127
const journalNames = papers.map((p) => p.journal).filter((j): j is string => j != null);
// ArXiv.ts:172
journal: p.journalRef ?? null,
```

记录的候选池（`docs/reports/assets/2026-12-08-cocitation-methods/data/online-pools.json`，cv 池）里，210 篇候选有 144 个不同的期刊串，其中 arXiv 来源且含数字的有 13 个，例如 `medical imaging with deep learning 2022`、`2026 International Conference on Advances in Artificial Intelligence and Machine Learning (AAIML)`。arXiv 的 `journal_ref` 可以是 `Phys. Rev. Lett. 101, 026801 (2008)` 这类带卷页的整串，Crossref 的会议论文 `container-title` 带年份。这些串每篇不同，OpenAlex 查不到，于是 `DEFAULT_QUALITY` 返回但不入缓存。

分析：`batchReadCache` 找不到它们，每次搜索都重新进入 `lookupGated`：OpenAlex 一次请求（含 `withRetry` 的两次尝试），启用 easyScholar 时再加两次请求（原名和归一化名）。门限是 5 或 8 个许可、100–200 ms 间隔，且都在 15 秒 `ENRICH_DEADLINE_MS` 之内。每次搜索额外耗时与额度消耗与这类期刊串的数量成正比；easyScholar 没有公开限额，重复请求还会拉低其速率（`slowDown`）。库内期刊缓存本身的设计（过期值先用后台刷新）没问题，缺的是负结果缓存。

建议：对确认未命中的名字写入一条 `source = 'default'` 的缓存行（`journalQualitySourceSchema` 已有 `"default"` 取值但从未写入），并按较短 TTL 判断新鲜度；或在查询前过滤明显不是期刊名的串（含卷页 / 年份的 `journal_ref`）。

置信度：中（请求次数按代码推断，未在运行中计数）

### [ONL-06] P3 · A · `onlineSearch` 的获取段没有 try/finally，异常时配额定时器、向量队列和刷新器泄漏

位置：`src/Services/Online/OnlineSearch.ts:99-103`、`:184-188`；`src/Services/Ingestion/AcquisitionPipeline.ts:87-126`。

证据：

```ts
const quota = new RankedQuota(...);                // 构造时 setTimeout(waitMs)
const embedDone = runEmbedFlusher(embedQueue, embedBatchSize, tracer);   // :87
...
await Promise.all([acquireTrack(ranked, quota, relevanceSignal), acquireTrack(coCited, null, signal)]);
quota.close();           // 只在正常路径
embedQueue.close();      // 只在正常路径
```

分析：`acquirePapers` 在 `pMap` 之前同步调用 `reuseIndexedWork`（多次 DB 查询），任何一次抛错（如 `SQLITE_BUSY`）都会让 `Promise.all` 拒绝。此时 `quota` 的 20 秒定时器、`embedQueue` 与 `runEmbedFlusher` 的循环（卡在 `waitForDrain`，永不被唤醒）、`acquirePapers` 的 5 秒 `setInterval` 都没有释放。`ING1-08`（`IngestPapers`、`IngestionPipeline`）和 `X1-03`（`setInterval`）已记录同一模式，本条补上 `OnlineSearch.ts` 这一处。概率低，后果只是泄漏。

建议：把 `quota` 创建到 `embedDone` 之间的整段包进 `try { ... } finally { quota.close(); embedQueue.close(); }`，`acquirePapers` 的定时器同样放进 `finally`。

置信度：高（结构），低（触发概率）

### [ONL-07] P3 · A · `10.1101/` 前缀被当成 bioRxiv / medRxiv，冷泉港实验室的期刊论文拿到一个不存在的预印本 PDF 地址

位置：`src/Lib/Acquisition/PreprintUrls.ts:25-30`；使用方 `src/Providers/Search/OpenAlex.ts:266`、`Clients/CrossRef.ts:192`、`Clients/EuropePmc.ts:415`、`Clients/SemanticScholar.ts:459`、`Search/Core.ts:132`；消费方 `src/Services/Online/PdfSourceDispatch.ts:41-44,139-141`。

证据：

```ts
// bioRxiv / medRxiv — share 10.1101, distinguish by journal name
if (doi.startsWith("10.1101/")) {
  const host = journal != null && /medrxiv/i.test(journal) ? "www.medrxiv.org" : "www.biorxiv.org";
  return `https://${host}/content/${doi}.full.pdf`;
}
```

同一前缀 `10.1101` 还属于冷泉港实验室的期刊：Genome Research（`10.1101/gr.*`）、Genes & Development（`gad.*`）、CSH Protocols（`pdb.*`）、CSH Perspectives（`cshperspect.*`）、RNA（`rna.*`）。记录的池数据里有 `10.1101/pdb.tab2top95`（journal `Cold Spring Harbor Protocols`，`paperType: article`，来源 crossref），其 `pdfUrl` 为 `https://www.biorxiv.org/content/10.1101/pdb.tab2top95.full.pdf`。当来源自己没给 PDF 链接时，函数就是这个结果。

分析：`resolvePdfUrl` 把 `paper.pdfUrl` 当「直链，不做 HEAD 校验」；默认的竞速模式 `resolvePdfUrlRace` 更是直接返回它（`:139-141`）。下载失败后 `tryDownload` 会转去备选链接和 DOI 解析，所以最终能恢复，但每篇这样的论文白发一次请求（可能撞上 bioRxiv 的 Cloudflare），错误的链接还写进 `works.pdfUrl`。`SciHub.ts:180` 也把整个 `10.1101/` 前缀当预印本跳过，这类期刊论文因此少一个来源。

建议：只匹配新旧两种 bioRxiv / medRxiv 的 DOI 形态：`/^10\.1101\/(?:\d{4}\.\d{2}\.\d{2}\.\d+|\d{5,6})(?:v\d+)?$/`；其余 `10.1101/` 不构造地址。

置信度：高（池数据可直接核对）

### [ONL-08] P3 · D（#41/#43，用户 11-15 决定）· 摘要补位名单按 `fallbackCap` 截断，公式只在默认的 `topCandidates = 2 × targetIngested` 时不丢东西

位置：`src/Services/Online/OnlineSearch.ts:257-262`。

证据：

```ts
const fallbackCap =
  Math.max(METADATA_FALLBACK_MIN, TARGET_INGESTED + (TARGET_INGESTED - relevanceIngested)) + coCited.length;
...
metadataFallbacks: metadataFallbacks.slice(0, fallbackCap),
```

分析：默认 `topCandidates = 10`、`targetIngested = 5` 时，没成为全文的候选数恰好等于 `cap`（全文 5 篇则剩 5 篇，全文 3 篇则剩 7 篇，外加共引未成功的），公式不丢东西。用户在设置里把 `topCandidates` 调到 20 而 `targetIngested` 仍为 5 时，排名 6–20 的候选摘要被截成 5 篇，被丢的摘要不会回到 `abstractTail`（它只含 `maxResults` 之后的候选）。这与 `docs/retrieval-pipeline.md` 的「没成为全文的候选以摘要作证据」以及用户 11-15 的「证据多比少好」不符。`slice` 之前按 `rank` 排序，共引的摘要排在最后，也最先被截掉，尽管 `cap` 里专门加了 `coCited.length`。文件里没有说明这个公式的依据。

建议：删去 `slice`（候选总数本来就有界：`topCandidates + 共引上限`），或把依据写进注释并按 `topCandidates` 而不是 `targetIngested` 计算。

置信度：中

### [ONL-09] P3 · D（原则 5、#80）· 快搜获取阶段的卡顿检测是另一份硬编码副本，不读用户设置，数值没有实测依据

位置：`src/Services/Ingestion/AcquisitionPipeline.ts:84-95`；对照 `src/Services/Ingestion/IngestionPipeline.ts:110-122`、`frontend/src/Pages/Settings/SectionsSources.tsx:85-90`、`docs/reports/2026-11-08-quick-search-latency-tuning.md:109`。

证据：

```ts
// Stall detector for download semaphore (mirrors IngestionPipeline pattern)
const maxDownloadConcurrency = config.downloadConcurrency * 3;
const downloadStallDetector = setInterval(() => {
  ...
  if (Date.now() - lastDownloadProgress >= 15_000) { downloadSem.resize(downloadSem.max + 1); ... }
}, 5_000);
```

分析：`IngestionPipeline` 用 `onlineSearch.maxConcurrency` 与 `stallThresholdMs`，这份用常量 15 秒、5 秒、3 倍，且 `lastDownloadProgress` 只在一篇论文整个 `processPaper` 结束后更新，而在线搜索里 `processPaper` 包含 `RankedQuota.admit` 的等待和 OCR 入库（可达数十秒），所以「下载没进展」的判断掺入了入库耗时。设置页的「最大并发」「卡顿阈值」对快搜无效，`docs/reports/2026-11-08-quick-search-latency-tuning.md:109` 已写明「快搜不读……设置页上的说明未核对」，但没有收尾项。快搜里 ranked 与 coCited 两个 `acquirePapers` 各建一套信号量，下载并发实际可达配置的两倍。

建议：把卡顿检测提成共用函数并读设置，或删掉快搜这份并在设置页说明作用范围；常量写明依据。

置信度：中

### [ONL-10] P3 · D（原则 9、#20）· `PaperFunnel` 的身份键与合并语义和 `dedup` 不一致

位置：`src/Lib/Pipeline/PaperFunnel.ts:77-80`、`:120-135`；对照 `src/Services/Online/SearchDispatch.ts:403`。

证据：

```ts
export function funnelKey(paper) {
  if (paper.doi != null && paper.doi.length > 0) return paper.doi;     // 不转小写
  ...
}
// upsertFromPaper：已有条目时
if ((paper.citationCount ?? 0) > (existing.citationCount ?? 0)) {
  existing.citationCount = paper.citationCount;
  existing.year = paper.year;
  existing.hadAbstractFromSearch = paper.abstract != null && paper.abstract.length > 0;
  existing.hadFulltextUrl = ...;
}
```

分析：`dedup` 用 `p.doi?.toLowerCase()` 判重，漏斗键不转小写。漏斗在每个来源的批次进来时（去重之前）登记，Crossref 的 DOI 常带大写后缀，OpenAlex 全小写，同一篇论文因此有两个漏斗条目；后续 `recordRankScores`、`recordAcquisition` 只按保留记录的 `funnelKey` 找到其中一个，另一个的 `death` 永远是 `null`，`finalize` 的兜底也不一定补得上。其次，已有条目被更高引用数覆盖时，`year`、`hadAbstractFromSearch`、`hadFulltextUrl` 跟着被覆盖，这三个字段本应是各来源的并集，覆盖会把「有摘要」改回 `false`，还可能把 `year` 改成 `null`。这是「存代表项而不存选择依据」的小例子。只影响 `provenance:funnel` 追踪与 `scripts/analyze-provenance.ts` 的统计，不影响检索结果。

建议：`funnelKey` 对 DOI 做 `toLowerCase()`；合并时对布尔字段取或，`year` 只在原值为 `null` 时更新。

置信度：高（代码），低（对统计的影响量级）

### [ONL-11] P3 · A · `emitFilterEvent` 把任何带期刊质量数据的被过滤论文都记成「按质量过滤」

位置：`src/Services/Online/SearchProvenance.ts:58-67`。

证据：

```ts
if (afterKeys.has(p.doi ?? p.title)) continue;
if (p.quality !== undefined) filteredByQuality++;
else if (p.year != null) filteredByYear++;
else filteredByOther++;
```

分析：这里没有重放过滤条件，只看论文有没有 `quality` 字段。富集之后大多数论文都有 `quality`（未知期刊也是 `DEFAULT_QUALITY`），按年份被滤掉的论文因此几乎全算进 `filteredOutByQuality`，`filteredOutByYear` 偏低。追踪事件的消费者会得到错误的归因。

建议：让 `applyMetadataFilters` 返回被滤原因，或删去这三个分项只保留总数。

置信度：高

### [ONL-12] P3 · C / D（原则 2）· 12-08、11-10 改动留下的残余：无人使用的再导出、失效的脚本导入、过期注释、无人调用的方法

位置与证据：

- `src/Services/Online/SearchDispatch.ts:1-2,18`：`normalizeS2Paper` 被导入后又 `export { normalizeS2Paper }`，全库没有从 `SearchDispatch` 取它的人（调用方都直接从 `Providers/Clients/SemanticScholar` 导入）；第 1、2 行还是同一模块的两次导入。
- `scripts/test-search-pipeline.ts:20-27`：导入 `deduplicateByDoi`。`45ef3f80`（11-10）已删除该函数；脚本里 `seenTitle` 还是 `Map<string, NormalizedPaper>`，而 `dedup` 现在要 `Map<string, NormalizedPaper[]>`（第 242 行）。脚本按 ESM 链接会在导入时失败。
- `src/Services/Online/CandidateSearch.ts:104`：`Optional features: S2 recommendations`，12-08 已移除 `s2Recommendations`。
- `src/Lib/Pipeline/PaperFunnel.ts:102-108`：`has()`、`get()` 没有调用方（`size()`、`list()` 有）。

分析：原则 2 要求删除后全局检索残余。这几处单独都无害，但失效的脚本会在下次有人跑它时才暴露。

建议：删除再导出和重复导入，修好或删除脚本，改注释，删两个方法。

置信度：高

### [ONL-13] P3 · C / D（#8）· `resolveDoiUrl` 把取消吞成 `null`，且降级只记 debug

位置：`src/Lib/Acquisition/DoiResolver.ts:17-31`；调用方 `src/Providers/FullText/FullTextExtractor.ts:59-64`。

证据：

```ts
} catch (err) {
  log.debug({ module: "FullText" }, `DOI resolve failed for ${url}: ...`);
  return null;
}
```

分析：`catch` 不区分取消与失败，两者都返回 `null`；`Bridge.ts:416` 之后有 `signal?.throwIfAborted()`，所以那边没问题，但 `FullTextExtractor` 在两次 `resolveDoiUrl` 之后没有立即检查信号，被取消时还会再发第二次 HEAD（立即失败）并往下构建策略。失败本身也是降级（回落到 `publisherDomain`），按规范应 `warn`。

建议：`signal?.throwIfAborted()` 放进 `catch` 开头；失败日志升到 `warn`。

置信度：高（代码），后果轻

### [ONL-14] P3 · A · easyScholar 的 `sciif` 用 `parseFloat` 直接转换，非数字串会产生 `NaN` 并污染排序分

位置：`src/Services/Online/JournalQuality.ts:258`；`src/Lib/Query/OnlineRankScoring.ts:102-105,132`；`src/Services/Online/CandidateRanking.ts:114`。

证据：

```ts
const impactFactor = rank.sciif !== undefined ? parseFloat(rank.sciif) : null;
// impactFactorNorm: Math.min(1, Math.log(1 + NaN) / ...) → NaN
// paperQualityScore: Math.max(raw, citations, ...) → NaN
// combinedRankScore: relevanceGate(p) * QUALITY_WEIGHT * NaN → NaN（门控为 0 时 0 * NaN 仍是 NaN）
scored.sort((a, b) => b.score - a.score);
```

分析：`easyScholarRankSchema` 里 `sciif` 只是 `z.string().optional()`，空串或「暂无」之类的值会得到 `NaN`。`NaN` 写入缓存（SQLite 存为 `NULL`），同一次运行里该论文的 `finalScore` 是 `NaN`，比较函数返回 `NaN`，排序对这一项不再是全序，它会落在不确定的位置。我没有查到 easyScholar 是否真会返回非数字的 `sciif`，只是类型不阻止。

建议：`const parsed = parseFloat(...); impactFactor = Number.isFinite(parsed) ? parsed : null`。

置信度：低（还需核对 easyScholar 的真实返回）

## 已检查未发现问题的方面

- `RankedQuota`：状态转移（pending → parked → admitted → ingested / dropped）在成功、失败、取消、截止后四种出口都能走完；`close()` 释放所有等待者并清定时器；`admit` 先置 `parked` 再返回 Promise，没有先 await 后计数的超额窗口；过期（20 秒）后低排名先入库属设计内的取舍，`RANK_WAIT_MS` 有 11-07 的实测依据。`quota.ingested/dropped` 对越界排名只写数组属性，不抛错也无副作用。
- 取消信号：`searchOnly`、`searchOneQuery`、`streamSearchProviders`、`findCoCitationPath`、`fillIncompleteCandidates`、`AcquisitionRace`、`PdfSourceDispatch` 竞速的输家都被中止；`Promise.allSettled`（`SearchDispatch.ts:88`）之后有 `throwIfAborted`；`withRetry` 在本范围唯一调用（`JournalQuality.ts:137`）使用默认的 `shouldRetry`，已排除 AbortError。
- 流式（原则 7）：获取与入库在 `acquirePapers` 回调里逐篇衔接，没有「整批下载完再入库」的边界；数据库事务内没有网络请求；共引一路不占名额、不受相关度下限约束，与文档一致。
- 共引：`TOP_FRACTION = 0.6`、`missingOnly` 的计数方式、撤稿排除、年份缺失不当作新近，与 `docs/retrieval-pipeline.md` 和 `CoCitedRecall.ts` 的描述一致；`added` 与候选的匹配沿用 `isSameWork` 与去重同一规则。
- 补引用数与摘要的级联：OpenAlex、S2 API、S2 网页各自失败时都有 `warn`，截止线中断有 `warn`，`candidate_lookup` span 记录前后缺摘要数。
- 归一化与字段保留（#30/#32）：`mergeProvenance` 用 `normalizedPaperSchema.keyof()` 遍历所有字段做补全，`alternates` 与 `isOpenAccess`、`isRetracted` 取并集；摘要按 `ABSTRACT_SOURCE_ORDER` 取最可信来源且与保留哪条记录无关。
- 编排层：`OnlineSearch.ts` 本身没有 `db.*`，数据库访问经 `IngestionRepository` 与 `Ingestion*`；`JournalQuality.ts` 的缓存读写属检索原语，`X2-05` 报告也未列为违规。
- 类型与文件：本范围没有 `any`、`as unknown as`、`JSON.parse(...) as T`；`SearchDispatch.ts` 582 行未超 600（归属问题见 X2-11）；无无追踪条目的 TODO。
- `PdfSourceDispatch`：每个候选地址只试一次（`tried` 集合），竞速模式下输家被 `raceController.abort()` 中止；`HtmlChallengeDetector`、`ContentSniff`、`PaywallHosts`、`EzProxy` 只用于错误归类与路由，没有发现会改变结果的错误。
