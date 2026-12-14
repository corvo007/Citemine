# 文献搜索源、外部服务客户端、元数据与参考文献提供方 审查报告

范围：`src/Providers/Clients/**`、`Search/**`、`Metadata/**`、`References/**`、`Zotero/**`（HEAD 76380914）。只读审查，未运行服务，未访问外网。涉及外部 API 真实返回内容的结论，凡未能本地复现的，均已标注置信度。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 3 |
| P2 | 11 |
| P3 | 7 |

整体评价：所有外部响应都经 Zod 或 fast-xml-parser 解析，`withRetry` 的 `signal` 透传、`AbortError` 重抛、provider 互不 import 这几项做得扎实。问题集中在三处。其一，限流处理不一致：arXiv 没有节流，OpenAlex 的暂停状态是全进程共享的，Crossref 和 CORE 把 429 当永久失败。其二，Crossref 参考文献和共引路径逐 DOI 请求且无上限。其三，归一化仍丢弃一批可用字段（撤稿标记、OpenAlex 的 biblio、S2 网页的 venue、Europe PMC 的备选 PDF 链接）。

## 发现

### [SRC-01] P1 · A 缺陷 · OpenAlex 暂停状态是进程级全局量，填入 API key 后仍被拒

- 位置：`src/Providers/Clients/OpenAlex.ts:11`、`:62-69`、`:96-101`
- 证据：
  ```ts
  let pausedUntil = 0;                       // 模块级，不分 keyed/keyless
  if (Date.now() < pausedUntil) throw new RateLimitError(`OpenAlex paused until ...`, ..., false);
  ...
  if (waitMs != null && waitMs > PAUSE_THRESHOLD_MS) { pausedUntil = Date.now() + waitMs; ... }
  ```
- 分析：无 key 的共享每 IP 日预算耗尽后，OpenAlex 返回 retryAfter 约 22 小时。这时 `pausedUntil` 被设为约 22 小时后。`rg pausedUntil` 显示 `Clients/OpenAlex.ts` 内没有任何重置路径（`JournalQuality.ts` 里的同名字段是另一个对象）。`apiKey` 每次调用时才读取，设置页保存 key 不重启进程（代理与 contactEmail 同样热更新）。因此用户在 429 之后填入 key，持有独立预算的 keyed 请求仍被 `pausedUntil` 拒绝，直到进程重启。`docs/plans/2026-10-24-dr-fix-tracker.md:71` 记录的正是"无 key 耗尽、用户补填 key"这一场景。反方向同样成立：一个 key 的 429 会让无 key 请求也停摆。
- 建议：把暂停状态放进 `OpenAlexGate`（keyed 与 keyless 各一份），或把 key 的哈希纳入暂停状态的键，设置保存时清空。
- 置信度：高

### [SRC-02] P1 · A/B 缺陷与性能 · arXiv 没有节流，限流在代码里反复复现

- 位置：`src/Providers/Search/ArXiv.ts:56-78`、`:181-185`（adapter 无 `parallelRewrites`）
- 证据：`searchArxiv` 直接 `http.fetch`，没有进程级间隔或信号量。重试是 `attempts: 2, baseDelayMs: 3000`。对照 `Clients/OpenAlex.ts` 的 `acquireOpenAlexSlot` 与 `DatabaseShared.paceRequest`，两者都有节流。
- 分析：arXiv API 使用条款要求同一连接每 3 秒至多 1 次请求。当前实现中，同一次搜索的多个改写依次发出且没有间隔。多个并发搜索或 DR 子代理之间又互不协调。仓库已多次记录后果：`docs/plans/2026-10-24-dr-fix-tracker.md:71` 的"arXiv 429（534）"，以及 `docs/plans/2026-11-18-dr-narrative-pedagogy-and-numeric-restraint.md:274` 的"44 条失败进度"。`rg` 在 `src/` 里找不到任何 arXiv 节流。`responseError` 把 429 变成 `RateLimitError`，`withRetry` 的限流下限为 10 秒起，第二次请求要等到约 11 到 14 秒之后。而 `searchOneQuery` 的 provider 超时是 15 秒（`SearchDispatch.ts:243`），重试几乎必然被超时截断。结果是遇到 429 就整源失败。这属于对症状（日志里的 arXiv 429）的容忍，未修根因。
- 建议：在 `ArXiv.ts` 里加进程级 `Semaphore(1)` 加 3 秒最小间隔的门，做法与 `Clients/OpenAlex.ts` 一致。同时让 429 后的冷却期影响其他调用方。
- 置信度：高（缺节流是确认的；"必然被超时截断"来自对时间线的推算）

### [SRC-03] P1 · B 性能 · Crossref 参考文献与共引路径逐 DOI 请求，数量无上限

- 位置：`src/Providers/Clients/CrossRef.ts:77-89`、`:98-120`、`:124-143`；`src/Providers/Search/CrossRef.ts:21`；调用方 `src/Services/Online/CoCitation.ts:61`、`CandidateSearch.ts:279-282`
- 证据：
  ```ts
  referenceIds: (papers, _config, signal) => getCrossRefReferenceDois(doisOf(papers), signal),   // 全部候选 DOI
  await pMap([...new Set(dois...)], async (doi) => { const record = await fetchCrossRefRecord(doi, signal); ... }, { concurrency: 5, signal });
  ```
  `getCrossRefWorksByDoi` 同样是 `pMap(dois, fetchCrossRefRecord, { concurrency: 3 })`，最多 100 个请求（`getCrossRefReferences` 与 `OpenCitations` 都走这里）。
- 分析：
  - `References/Types.ts:34-40` 的契约写明"按每篇一个请求计费的来源只读前若干篇"。S2 网页适配器据此用 `REFERENCE_LISTS = 60` 封顶，Crossref 适配器没有封顶。`CandidateSearch.ts:279` 传入的是封顶前的整个去重候选池，往往上百篇。
  - 候选池传到 Crossref 时，OpenAlex、S2 网页、S2 API 都没能给出足够多的参考列表。此时 Crossref 要发出上百个全量记录请求，而整条共引路径在 `enrichSignal` 的 15 秒截止内（`ENRICH_DEADLINE_MS`）。
  - `CrossRef.ts:91` 的注释"Crossref has one record per request"不成立：`/works?filter=doi:a,doi:b` 支持一次取多个 DOI（同名 filter 为 OR），并可用 `select` 限定字段。
  - 每个请求还拉取整条记录（含完整 `reference` 数组），而 `getCrossRefWorksByDoi` 只需要元数据。
- 建议：
  1. `getCrossRefWorksByDoi` 改为 `filter=doi:...,doi:...` 批量查询（按批次切分，带 `select`）。
  2. `getCrossRefReferenceDois` 与 S2 网页适配器一样，只读前 N 个（按调用方传入的最佳优先顺序）。
- 置信度：中高（批量 filter 语法依据 Crossref 公开文档，本次未联网验证）

### [SRC-04] P2 · A 缺陷 · 429 与 Retry-After 在各客户端处理不一致，`responseError` 也不读 Retry-After

- 位置：
  - `Clients/CrossRef.ts:64-68`：`new ProviderError(..., response.status >= 500, ...)`，429 变成不可重试。
  - `Search/OpenCitations.ts:25-30`：同上。
  - `Search/Core.ts:101-104`：`throw new Error(\`CORE API error: ${status} ${body.slice(0, 200)}\`)`，429 既不是 `RateLimitError`，错误正文又进了 message。
  - `Clients/EuropePmc.ts:158`：DOI 查询的非 2xx 一律是普通 `Error`。
  - `src/Lib/Errors/ResponseError.ts`（被 Clients 与 Search 共用）：429 的 `RateLimitError` 不带 `retryAfterMs`。
- 分析：commit be45d443 引入了 `responseError`，目的是让 429 成为 `RateLimitError`，并让正文不进 message。上述几处没有迁移，属于"重构要么完整迁移"（原则 3）。后果：
  - Crossref 的 429 直接被当作永久失败。`getCrossRefWorksByDoi` 只记一条 warn 就丢掉该 DOI，`getCrossRefReferenceDois` 只累加 `failed`。限流时共引参考列表悄悄变少。
  - CORE 的 429 与 5xx 走默认指数退避（2 秒），不走限流下限。错误 message 带 200 字响应正文，会进入运行进度行。
  - 服务端给出的 `Retry-After`（`parseRetryAfter` 已存在）在 `responseError` 里没有被采纳。
- 建议：让 `responseError` 接收 `headers`，把 `retryAfterMs` 放入 `RateLimitError.details`。上述四处统一改用 `responseError`。
- 置信度：高

### [SRC-05] P2 · A 缺陷 · OpenAlex 期刊质量查询的名称匹配过宽，且只取 per_page=1

- 位置：`src/Providers/Metadata/OpenAlexSource.ts:49-51`、`:66`、`:91-98`
- 证据：
  ```ts
  per_page: "1",
  ...
  if (a.includes(b) || b.includes(a)) return true;
  ```
- 分析：`journalQualityKey` 把期刊名转为小写再传入。输入 `nature` 时，若 OpenAlex 的第一条是 `Nature Communications` 或 `Nature Reviews Cancer`，`includes` 会放行，把另一本期刊的 h-index 与 2yr_mean_citedness 当成它的质量，并写入 `journal_quality_cache` 缓存 30 天。`Cell`、`Science`、`Lancet`、`Blood` 等短刊名同样受影响。反过来，精确匹配的刊如果不是第一条，也会被丢成 `null`。easyScholar 默认关闭（`Types/ProviderSettings.ts:339` 的 `enabled` 默认 `false`），因此这是默认用户的主要期刊质量来源，会影响排序的质量分。
- 建议：去掉子串匹配，只保留规范化后的相等判断（现有 `norm(a) === norm(b)`）。把 `per_page` 提高到约 5，在其中挑出规范化后相等的那一条。
- 置信度：高（逻辑缺陷已确认；第一条是什么取决于 OpenAlex 排序）

### [SRC-06] P2 · A/B 缺陷与性能 · easyScholar 启用但 key 无效或为空时，每个期刊都被重试 3 次，且没有 required 校验

- 位置：`src/Providers/Metadata/EasyScholar.ts:74-84`；`src/Services/Online/JournalQuality.ts:149-150`（`attempts: 3`）、`:327-331`（对规范化名称再查一次）
- 证据：`body.code !== 200` 时抛普通 `Error`，`withRetry` 默认 `shouldRetry` 对非 ApiError 返回 `true`。
- 分析：
  - 无效 key 的业务错误（如 code 40001）不会因重试而变好，却被每个期刊重试 3 次，退避 1 秒起。
  - 名称规范化后不同时，还要再来一轮。
  - `lookupGated` 在 easyScholar 启用时占用串行闸门，一批期刊的耗时被放大数倍。
  - `easyScholarConfigSchema`（`Types/ProviderSettings.ts:338-341`）没有 `.meta({ required: true })`。`enabled: true` 且 `secretKey: ""` 时不会自动停用，而 `Providers/CLAUDE.md` 的约定是缺凭证加载时 disable 并 warn。
- 建议：对 code 为 40001（或所有非限流业务码）抛 `AuthError` 或不可重试的 `ProviderError`。`enabled` 且 key 为空时按缺凭证处理。
- 置信度：中高（40001 来自 `docs/plans/2026-05-09-settings-healthcheck-design.md:46` 的记录）

### [SRC-07] P2 · D 原则 13 · 撤稿信号被丢弃，只靠标题前缀判断

- 位置：`Clients/EuropePmc.ts:119-126`（`pubTypeList` 已解析）、`:414`；`Clients/CrossRef.ts:7-23`（`select` 不含 `update-to`、`updated-by`）；`Clients/SemanticScholar.ts:42`
- 证据：`isRetracted: retractedByTitle(p.title)`。
- 分析：Europe PMC 的 `pubTypeList` 对被撤稿的 MEDLINE 记录会带 `Retracted Publication`（PubMed 的出版类型）。该字段已被解析，却只拿去算 `paperType`（`normalizePaperType` 映射为 `other`，`pickBestPubType` 又跳过 `other`），从未用来设置 `isRetracted`。这类记录标题通常没有 `RETRACTED:` 前缀。`isRetracted` 的下游是 `OnlineRankScoring.ts:125`（撤稿论文得 0 分）与 `excludeRetracted` 过滤（`SearchDispatch.ts:468`）。PubMed 源的撤稿论文因此可能漏过去。S2 的 `S2_FIELDS` 也没有请求撤稿字段，`isRetracted` 恒为默认 `false`，同样只靠标题判断。
- 建议：Europe PMC 在 `pubTypeList` 含 `Retracted Publication` 时置 `isRetracted = true`。Crossref 的 `select` 补 `update-to` 与 `updated-by` 并判断 retraction 类型。
- 置信度：中（`Retracted Publication` 是 PubMed 的标准出版类型；本次未联网核对 Europe PMC 的实际返回）

### [SRC-08] P2 · A 缺陷（竞态）· Europe PMC DOI 查询：最后一个等待者取消后，新到的调用方会拿到 AbortError

- 位置：`src/Providers/Clients/EuropePmc.ts:228-258`（`detach`）、`:237`（`finally` 里才删除 in-flight 项）
- 证据：`detach(true)` 在最后一个等待者取消时调用 `active.controller.abort(abortErr)`，但 `inFlightDoiLookups` 里的条目要等 `promise` 经 `withRetry` 与 `fetch` 拒绝后，由 `.finally` 才删除。
- 分析：触发路径：调用方 A 取消，最后一个等待者离开，共享请求被中止。在条目被删除前的这段窗口内（一次 fetch 取消所需的若干毫秒），同一 DOI 的调用方 B 到达，`inFlightDoiLookups.get(key)` 仍返回这个已中止的条目，B 随后收到一个 `AbortError`，而 B 自己的 signal 并未取消。`OaDirect.ts:39` 在捕获到 `AbortError` 时会重新抛出，于是 B 的 PDF 来源解析被当成用户取消而终止。`FullTextExtractor` 与 `OaDirect` 对同一 DOI 并发调用正是本函数设计的使用场景。概率低但路径真实。
- 建议：`detach` 里中止共享请求的同时，同步地从 `inFlightDoiLookups` 删除该条目。
- 置信度：中

### [SRC-09] P2 · A 缺陷 · arXiv 的错误响应会被当成论文

- 位置：`src/Providers/Search/ArXiv.ts:97-131`（`parseAtomEntries`）
- 证据：`if (id.length === 0 || title.length === 0) continue;`，除此之外没有对错误条目的判断。
- 分析：arXiv API 对格式错误的查询会返回 HTTP 200 的 Atom feed，其中只有一个 entry，标题为 `Error`，id 形如 `http://arxiv.org/api/errors#...`。该 entry 会通过现有的过滤，被归一化成标题为 "Error"、`arxivId` 为 `api/errors#...`、DOI 为 `10.48550/arXiv.api/errors#...` 的"论文"进入候选池。`search_query` 直接传 LLM 改写出的自然语言（`ArXiv.ts:60`），遇到括号或引号不平衡时有可能触发。
- 建议：在解析时识别 `id` 含 `/api/errors` 的条目，抛 `ProviderError`，并附上 `summary` 里的原因。
- 置信度：中（依据 arXiv API 手册的错误格式，没有联网复现）

### [SRC-10] P2 · D 原则 13 · S2 网页结果：丢弃 `venue`；arXiv 摘要页被当作 PDF 地址

- 位置：`src/Providers/Clients/SemanticScholarWebResults.ts:18-22`（`venue` 已解析）、`:86`、`:96-107`（`findPdfUrl`）
- 证据：
  ```ts
  journal: result.journal?.name != null ? { name: result.journal.name } : null,   // venue 未使用
  if (url.includes(".pdf") || url.includes("arxiv.org")) return url;
  ```
- 分析：
  1. 结果带 `venue.text` 但映射时没用，只用 `journal.name`。`journal` 为空的记录期刊也为空，要靠后续 S2 批量补全。`journal` 为空还会让 `getPreprintPdfUrl` 无法区分 bioRxiv 与 medRxiv。
  2. `findPdfUrl` 对 `primaryPaperLink` 做字符串匹配：`https://arxiv.org/abs/1706.03762` 含 `arxiv.org`，会被直接当作 `openAccessPdf.url`。`externalIds` 只带 DOI，`normalizeS2Paper` 取不到 `arxivId`，于是 `pdfUrl` 变成摘要页。`PdfSourceDispatch.ts:41` 对这类直链是"信任、不做 HEAD 检查"，会先下载一次 HTML 再回退，浪费一次下载。
- 建议：`journal` 缺失时回退到 `venue.text`。arXiv 链接解析 `/abs/<id>`，同时填充 `externalIds.ArXiv`，并只在 `/pdf/` 路径上才当作 PDF 地址。
- 置信度：高（代码层面已确认；摘要页是否被下载取决于下游行为，追到了 `PdfSourceDispatch.ts:41`）

### [SRC-11] P2 · D 原则 13 · OpenAlex 归一化丢弃 biblio 与 OA 位置

- 位置：`src/Providers/Search/OpenAlex.ts:57-58`（`OPENALEX_WORK_SELECT`）、`:26`、`:258-266`
- 分析：
  - `select` 不含 `biblio`（volume、issue、first_page、last_page），所以 OpenAlex 来源的论文没有 volume、issue、pages，而 `NormalizedPaper` 注释写明这些是引用格式化所需。
  - `pdfUrl` 取 `open_access.oa_url`。OpenAlex 里该字段是最佳 OA 位置的 `pdf_url` 或落地页，二者不区分，落地页会被当作直接 PDF 地址（原因同 SRC-10）。`best_oa_location` 与 `locations` 没有请求，`pdfUrlAlternates` 也就没有候选。这正是第一原则 13 引用的"Unpaywall 只取 best"的同类问题。
- 建议：`select` 增加 `biblio,best_oa_location`（必要时加 `locations`）。`pdfUrl` 只取 `pdf_url`，其余候选放入 `pdfUrlAlternates`，落地页只写 `landingPageUrl`。
- 置信度：中高

### [SRC-12] P2 · A 缺陷 · Crossref 机构作者归一化为空字符串

- 位置：`src/Providers/Clients/CrossRef.ts:11`（schema 只有 `given`、`family`）、`:188`
- 证据：`authors: (p.author ?? []).map((a) => plainMetadataText(\`${a.given ?? ""} ${a.family ?? ""}\`))`
- 分析：Crossref 对机构或联盟作者使用 `name` 字段，没有 `given`、`family`。这类作者会被映射成 `""` 并留在 `authors` 数组里（`.trim()` 之后为空）。下游引用格式化、作者去重与展示会出现空作者。Europe PMC 的同类处理（`normalizeEuropePmcAuthors`）已经过滤了空名与 `collectiveName`，两处行为分叉。
- 建议：schema 增加 `name`，无 `given`、`family` 时取 `name`，并过滤空值。
- 置信度：高

### [SRC-13] P2 · D 原则 5 · DOI 归一化多处并行实现

- 位置：`src/Providers/Search/OpenAlex.ts:153`、`:256`；同类副本 `src/Services/Library/References.ts:33`、`:134`，`PaperRepository.ts:389`，`SearchDispatch.ts:360`
- 证据：`doi.replace(/^https?:\/\/doi\.org\//i, "")` 在全仓出现 6 处，另有 `Lib/Paper/DoiIdentity.ts` 的 `normalizeDoiIdentity` 与 `Lib/Evidence/EvidenceIdentity.ts` 的 `normalizeEvidenceDoi` 两个功能重叠的函数，三者对 `dx.doi.org`、`doi:` 前缀、末尾标点、大小写的处理各不相同。
- 分析：并行实现的行为会分叉（例如 `dx.doi.org` 前缀只有部分副本处理）。`getOpenAlexReferencedWorks` 的键必须与调用方 `doisOf` 的 `toLowerCase` 保持一致，目前靠巧合成立。
- 建议：在 `Lib/Paper/` 保留一个带可配置宽松度的 DOI 归一化入口，替换行内正则。
- 置信度：高

### [SRC-14] P2 · D 原则 13 · Europe PMC 只保留首个 PDF 链接；预印本的期刊名可能为空（后者置信度低）

- 位置：`src/Providers/Clients/EuropePmc.ts:415`、`:404-406`
- 分析：
  1. `pdfUrl: getPreprintPdfUrl(doi, journal) ?? getEuropePmcPdfUrls(p)[0]`，`getEuropePmcPdfUrls` 已过滤并去重，其余链接被丢弃，而 `pdfUrlAlternates` 在 `Search/Core.ts:133` 是有先例的写法，`DownloadStep.ts:153` 也会逐个尝试。
  2. `journal` 只取 `journalInfo.journal.title`、`journalTitle`、`medlineAbbreviation`。我印象中 Europe PMC 的预印本（`SRC:PPR`）把出版方放在 `bookOrReportDetails.publisher`，没有 `journalTitle`。若如此，`journal` 为空，`getPreprintPdfUrl` 里 `/medrxiv/i.test(journal)` 永远不成立，所有 `10.1101/` 预印本都会拿到 `www.biorxiv.org` 的 PDF 地址，medRxiv 的会错。
- 建议：把 `getEuropePmcPdfUrls(p).slice(1)` 放入 `pdfUrlAlternates`。预印本的 `journal` 缺失时回退到 `bookOrReportDetails.publisher`（需先在 schema 里补上该字段）。
- 置信度：第 1 点高；第 2 点低，需拿一条真实的 Europe PMC `SRC:PPR` 响应核对 `journalTitle` 与 `bookOrReportDetails`

### [SRC-15] P3 · D #32 · S2 的 `paperType` 只取 `publicationTypes[0]`

- 位置：`src/Providers/Clients/SemanticScholar.ts:479`；对照 `Clients/EuropePmc.ts:354` 的 `pickBestPubType`
- 分析：S2 的 `publicationTypes` 是无序数组，`["JournalArticle","Review"]` 取到 `article`，而 `["Review","JournalArticle"]` 取到 `review`。`includePaperTypes: ["review"]` 过滤（`SearchDispatch.ts:447`）因此漏掉第一类。Europe PMC 已有"取第一个非 other"的处理，两个源行为分叉。
- 建议：抽出共用的选择函数，选取优先级最高的类型。
- 置信度：中

### [SRC-16] P3 · C 规范 · 手写类型断言与手写 HTML 正则

- 位置：`src/Providers/Search/ArXiv.ts:82-123`；`src/Providers/Clients/SemanticScholarWeb.ts:179`、`:267-285`
- 证据：`parser.parse(xml) as Record<string, unknown>`、`entry as Record<string, unknown>`、`(a as Record<string, unknown>).name`、`... ["@_href"] as string`，以及 `wafInputsSchema.parse(...) as WafInputs`。`extractChallengeUrl` 与 `extractMetaContent` 用 `/<script\b[^>]*>/gi` 加正则取属性。
- 分析：违反"禁止 `as Record<string, unknown>` 绕过窄化"与"手动拼装对象不过 Zod parse"。arXiv 的 Atom 解析应该用 Zod 描述 entry 的形状（`isArray` 已经保证数组化）。`as WafInputs` 把 `challenge` 的 `passthrough` 类型断言成更窄的类型。仓库已有 linkedom，HTML 属性提取可改用 DOM 解析。
- 建议：给 arXiv entry 写 Zod schema。WAF inputs 的 schema 直接产出 `WafInputs` 类型。
- 置信度：高

### [SRC-17] P3 · C 规范 · 死代码

- 位置：`src/Providers/Clients/SemanticScholar.ts:115-155`（`S2BulkResponseSchema`、`searchS2Bulk`）、`:50-56`（`publicationVenue` 字段，`S2_FIELDS` 从未请求）
- 分析：`rg searchS2Bulk` 只命中定义本身与旧文档，没有调用方。`publicationVenue` 在 schema 中声明，但请求字段里没有它，也没有被读取。
- 建议：删除。
- 置信度：高

### [SRC-18] P3 · A 缺陷 · Zotero 增量同步游标取自最后一页

- 位置：`src/Providers/Zotero/Client.ts:253-266`
- 证据：`onPage` 每页都覆盖 `libraryVersion`，最终取最后一页的 `Last-Modified-Version`。
- 分析：分页拉取期间用户在 Zotero 里修改条目，已读取页中的条目被修改，版本号推进到最后一页的值，下一次 `since` 会跳过这次修改。应取第一页响应的版本号（拉取开始时的快照）。
- 建议：只在第一页设置 `libraryVersion`。
- 置信度：中低（依赖 Zotero 本地 API 的分页与版本语义，未实测）

### [SRC-19] P3 · C 规范 · `timeoutMs` 设置对大多数搜索源无法放宽，且默认值无依据注释

- 位置：`Clients/CrossRef.ts:152`、`Clients/EuropePmc.ts:161`、`Search/OpenAlex.ts:214`、`Search/Core.ts:96`、`Search/ArXiv.ts:66` 等处硬编码 `15_000`；`Types/ProviderSettings.ts:72-150` 的 `timeoutMs` 默认值
- 分析：`config.timeoutMs` 只用于 `searchOneQuery` 外层竞速（`SearchDispatch.ts:243`），客户端内部的 HTTP 超时固定为 15 秒。用户把某源超时调到 30 秒无效，只有 S2 网页使用了配置值。`Providers/CLAUDE.md` 要求默认值旁注释实测依据，这里没有（对比 `DefaultSettings.ts:95-99` 的写法）。
- 建议：把 `timeoutMs` 透传到客户端，或在设置页说明它只能缩短。给默认值加实测依据。
- 置信度：高

### [SRC-20] P3 · C 规范 · easyScholar 的密钥没有 `.meta({ secret })`，保留逻辑按名字手写

- 位置：`src/Types/ProviderSettings.ts:338-341`；`src/Services/Settings.ts:437-441`、`:473`
- 分析：`Providers/CLAUDE.md` 规定凭证由 schema 的 `.meta({ secret: true })` 声明，核心代码不再按名字分支。easyScholar 的 `secretKey` 没有该元数据，预设合并与脱敏列表里都是按名字特判。这属于遗留，且与 SRC-06 一并处理最合适。
- 建议：给 `secretKey` 加元数据，并走 `flaggedFields`。
- 置信度：高

### [SRC-21] P3 · C 规范 · `Clients/DrugsFda.ts` 反向依赖 `Providers/Domain/DatabaseShared`

- 位置：`src/Providers/Clients/DrugsFda.ts:4`
- 分析：`docs/plans/2026-11-21-self-contained-providers.md:25` 把 `DatabaseShared.ts` 算作 Domain 类别内的共享工具。`Clients/` 是各类别共用的外部服务客户端层，反过来依赖 Domain 内部文件，使 `Domain/DrugsFda` → `Clients/DrugsFda` → `Domain/DatabaseShared` 成为跨类别回环（没有循环 import，但分层不清）。
- 建议：把 `databaseJson` 所需的 HTTP、节流与重试抽到不依赖 Domain 的位置，或让 `Clients/DrugsFda` 接收一个取数函数作为参数（方式同 PMDA 的 `extractPdf`）。
- 置信度：中

## 已检查未发现问题的方面

- **XML 与 JSON 解析**：arXiv 用 `fast-xml-parser`，`isArray` 覆盖 entry、author、link、category，单元素与数组差异已处理。Europe PMC、Crossref、OpenAlex、S2、CORE、S2 网页全部走 Zod，并用 `parseEach` 做逐条容错。没有手写正则解析 JSON 或 XML（仅 SRC-16 提到的 HTML 提取）。
- **`withRetry` 与 `AbortError`**：所有调用都传 `signal`。默认 `shouldRetry` 已排除 `AbortError`，`Europe PMC` DOI 查询显式传了 `shouldRetry`。`Promise.allSettled` 之后的重抛（`LocalMetadata.settled`、`getCrossRefWorksByDoi`、`S2 titles`）都在。`OpenAlex` 信号量获取失败时 `release`，无泄漏。
- **查询转义**：OpenAlex 的 `?*` 与过滤值里的 `,|` 已处理（`searchOpenAlex`、`getOpenAlexWorksByDois`、`getOpenAlexReferencedWorks`）。DOI 路径用 `encodeURIComponent`。openFDA 搜索词用 `JSON.stringify` 加引号。Europe PMC 的 DOI 查询去掉了 `"`。
- **分页上限**：各源 `limit` 都不超过其接口上限（`fetchLimit` 最大 100；Crossref rows、Europe PMC pageSize、CORE limit、OpenAlex per_page 均在范围内）。S2 网页单页上限 10 在 `clampInternalPageSize` 中是有意设置。
- **provider 自包含**：`Providers/Search` 下没有互相 import，跨 provider 复用经 `Clients/`。`Providers/` 不反向依赖 `Services/`。`SearchAdapter`、`ReferenceAdapter` 都经注册表。
- **凭证元数据**：`semantic_scholar`、`openalex`、`core` 的 `apiKey` 与 `semantic_scholar_internal.proxyUrl` 都带 `.meta({ secret: true })`，其余字段都有默认值与 `title`。
- **Zotero 客户端**：分页对空页有终止保护，`Host` 头固定为回环，`file://` 路径经 `mapZoteroFilePath`，`executeBBT` 的返回值用 `unknown` 接收后由调用方校验。
- **S2 网页会话**：每次查询独立 CookieJar，CAPTCHA 重试仅在浏览器版本变化时发生一次，`signal` 全程透传。逆向相关结论与 `docs/research/2026-10-24-s2-internal-405-and-profile-refresh.md` 一致。
