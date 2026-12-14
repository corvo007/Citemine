# 领域数据库（临床试验与生命科学类）审查报告

范围：`src/Providers/Domain/` 下 ClinicalTrials.ts、ClinicalTrialsFormat.ts、Ctis.ts、Jrct.ts、EuClinicalTrials.ts、ProteinDatabases.ts、ChemistryDatabases.ts、OpenTargets.ts、Reactome.ts、Geo.ts、Databases.ts、DatabaseShared.ts。
基线：main，HEAD 76380914。只读审查，未联网。凡依赖上游真实行为（PubChem、Reactome、GEO、HPA 的返回）的结论均标明置信度，需联网复现后才算最终结论。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 0 |
| P2 | 10 |
| P3 | 9 |

整体评价：没有崩溃或数据损坏类问题。外部响应都经 Zod 或 linkedom 解析，OpenTargets 的 GraphQL 使用变量传参，不存在查询拼接注入。分页都由调用方驱动，没有无界循环，也没有无界并发。主要问题有四类。
1. 上游契约失败被映射成「用户参数错误」，既误导代理又不进错误上报（DOM2-01）。
2. ClinicalTrials 的归一化和格式化存在丢字段和重复输出（DOM2-02、DOM2-05）。
3. jRCT 503 回退本身的分支正确，但语义过强，并且复制了一份抽取代码（DOM2-07、DOM2-08）。
4. 若干「未命中」被当成失败（DOM2-03）。

## 发现

### [DOM2-01] P2 · A/D · 上游响应解析失败以 ZodError / SyntaxError 抛出，被映射为用户输入错误

- 位置：`DatabaseShared.ts:166-169`（`databaseJson`）、`Databases.ts:96-113`（`counted`、`databasePageSchema.parse`）、`ClinicalTrials.ts:556`、`ClinicalTrials.ts:584-586`；下游 `App.ts:139-148`、`AgentLoopSupport.ts:92-100`、`Telemetry.ts:327-337`。
- 证据：
  ```ts
  // DatabaseShared.ts:166-169
  const response = await databaseFetch(url, signal, { body });
  return z.json().parse(await response.json());
  // 各库 search/read 内：z.object({...}).parse(上游数据)，抛出裸 ZodError
  // ClinicalTrials.ts:556
  const data = rawSearchResponseSchema.parse(await response.json());
  ```
- 分析：以下几种上游异常都会走到全局错误处理。
  - 上游 200 返回 HTML（维护页、验证页）。
  - 上游字段漂移，导致任一库的 Zod 解析失败。
  - `databasePageSchema.parse` 输出校验失败。

  触发路径：`response.json()` 抛 SyntaxError，或 `parse` 抛 ZodError，错误穿过 `counted`，再穿过 Route。
  1. HTTP 路径：`App.ts:139` 把 ZodError 转成 422 `VALIDATION_ERROR`（"Validation failed at …"）。`App.ts:145` 把 SyntaxError 转成 400 "Invalid JSON in request body"。两者都在到达 `captureError` 之前就返回了，并且属于 `EXPECTED_CODES`，不会上报。
  2. 深度研究路径：`AgentLoopSupport.formatToolError` 对 ZodError 输出 "Invalid parameters for search_database… Your input… Fix the parameters and retry."。代理会反复改参数重试一个其实是上游已变更的调用。

  `Telemetry.ts:324` 的注释写明「非可重试的 `PROVIDER_ERROR`（响应模式或契约被破坏）仍进 Sentry」。Domain 这些解析点没有把契约失败转成该错误，违反 `Providers/CLAUDE.md`「预期失败须……记录告警原因」的要求。
- 建议：在 `Databases.ts` 的 `counted()` 内，对 provider 抛出的 `ZodError` 和 `SyntaxError` 统一转成 `new ProviderError("<source> 响应不符合预期契约: …", source, false)`，并 `log.warn`。输入校验在 `counted` 之外，不受影响。`ClinicalTrials.ts` 的两处解析同样包一层。
- 置信度：高（代码路径已逐段核对）。`response.json()` 在 impit 响应上抛出的确切错误类型未实测，但无论是 SyntaxError 还是别的 Error，都没有映射成 ProviderError。

### [DOM2-02] P2 · A · `get_trial_details` 的 `section=all` 把完整 rawRecord 又输出一遍

- 位置：`ClinicalTrialsFormat.ts:58`；数据来源 `ClinicalTrials.ts:586`；`Types/Domain.ts:176`、`:231`。
- 证据：
  ```ts
  // ClinicalTrialsFormat.ts:56-58（trialSectionContent 末尾）
  if (section === "eligibility") return t.eligibilityCriteria ?? "No eligibility criteria in snapshot.";
  if (section === "publications") return JSON.stringify(t.linkedPublications ?? [], null, 2);
  return JSON.stringify(t, null, 2);   // section === "all"
  ```
- 分析：`t` 是 `ClinicalTrialDetail`，`getTrial` 返回时带着 `rawRecord`（`ClinicalTrials.ts:586`）。`DomainReference.ts:64` 注释写明带结果的试验 `rawRecord` 约半兆字节。所以 `all` 实际是「类型化字段 + 整份 raw」，与 `raw` 内容重复。工具说明却写「all（每个解析字段）」。
  - 代理读 `all` 时要翻很多页（每页 8000 字符）。
  - 每次续页都会重新 `JSON.stringify` 并对 0.5 MB 重新哈希（`readEvidencePage`）。
  - 类型化字段被淹没在 raw 之前或之后。

  触发路径：`get_trial_details(nctId, section="all")`，MCP 路径 `DomainTools.ts:123` 和 DR 路径 `DomainEvidenceStore.ts:408` 都会触发。
- 建议：`const { rawRecord: _raw, ...typed } = t; return JSON.stringify(typed, null, 2);`。
- 置信度：高。

### [DOM2-03] P2 · A · 「零命中」在 PubChem、Reactome 搜索中变成 NotFoundError，并被记为失败

- 位置：`DatabaseShared.ts:46`；`ChemistryDatabases.ts:156-159`（`searchPubchem`）；`Reactome.ts:20-21`；记账 `Databases.ts:102-105`、`SourceActivity.ts` 的 `run` 的 catch 分支。
- 证据：
  ```ts
  // DatabaseShared.ts:46
  if (response.status === 404) throw new NotFoundError("Database record was not found: " + url);
  // ChemistryDatabases.ts:156-159：搜索不处理 NotFoundError
  const sourceUrl = PUBCHEM + "name/" + encodeURIComponent(p.query) + "/cids/JSON";
  const data = z.object({...}).parse(await databaseJson(sourceUrl, signal));
  ```
- 分析：据我所知，PubChem 对无匹配名称返回 404（PUGREST.NotFound）。Reactome 的 `mapping/UniProt/{acc}/pathways` 对没有通路的登录号也返回 404。这两个搜索都经 `databaseFetch`，404 一律成 `NotFoundError`，搜索页没有降级成空结果，后果有三点。
  1. 代理收到 "Database record was not found: https://…/cids/JSON" 这种「记录不存在」的报错，而不是空结果页。
  2. `SourceActivityLog.run` 把它记成 `failedSearches`，而不是 `emptySearches`。该日志用于约束报告里关于「某库被检索过/不可用」的陈述，会把「无命中」写成「失败」。
  3. `counted` 把它记成失败的 provider 调用（遥测）。

  `Clients/DrugsFda.ts` 已有正确做法：`catch NotFoundError → response: null`。`Providers/CLAUDE.md` 要求「预期失败（未命中）须返回空结果」。
- 建议：`searchPubchem` 和 `searchReactome` 捕获 `NotFoundError`，返回 `items: []`、`total: 0`、`nextCursor: null`，并在 coverage 注明「该来源对未命中返回 404」。read 路径保持抛出。
- 置信度：中（PubChem 和 Reactome 的 404 行为来自对其 API 的了解，未联网复现；NotFoundError 的传播路径已核对）。

### [DOM2-04] P2 · B · GEO 读取 GSM / GPL / GDS 时使用 `view=full`，响应体无界

- 位置：`Geo.ts:53-60`（`readGeo`）、`Geo.ts:91-110`（`softSections`）。
- 证据：
  ```ts
  if (!/^G(?:SE|DS|SM|PL)\d+$/u.test(id)) throw ...
  const sourceUrl = url + "&targ=self&form=text&view=full";
  const response = await databaseFetch(sourceUrl, signal, { html: true }), text = await response.text();
  ```
- 分析：`esearch` 针对 `db=gds`，其条目包含 GDS、GSE、GPL、GSM。读取放行全部四类。据我所知，GEO 的 `view=full` 会附带数据表（GSM 的探针值、GPL 的完整注释表、GDS 的数据表），GPL 可达几十万行。这些行不以 `!`、`^` 开头，`owner()` 把它们归入 `other`，同时整段文本又存进 `raw.softMetadata`。后果是单次读取下载并常驻内存几十 MB，`sectionText`、`readEvidencePage` 的哈希和续页都随之放大。`yarn test:domain` 样例只有 GSE（series 的 `targ=self` 无数据表），所以没有暴露。
- 建议：改用 `view=brief`（只含属性，不含数据表）。若要保留 `raw` 的完整性，至少对非 GSE 加响应体大小上限，并在 coverage 说明「不含数据表」。
- 置信度：中（`view=full` 含数据表的行为来自 GEO 文档的印象，未实测）。

### [DOM2-05] P2 · D（原则 13 / #30）· ClinicalTrials 归一化丢掉会改变证据解读的字段

- 位置：`ClinicalTrials.ts:37`、`:157-165`、`:177`、`:343`、`:90-101`、`:106-137`、`:318-321`；格式化 `ClinicalTrialsFormat.ts:95`、`:263-269`。
- 证据：
  ```ts
  const rawDateStruct = z.object({ date: z.string().optional() }).optional();   // 丢 type（ACTUAL/ESTIMATED）
  enrollmentInfo: z.object({ count: z.number().optional() }).optional(),        // 丢 type
  const participants = (m.denoms ?? ...).find((d) => /participant/iu.test(d.units ?? ""));  // 只留单位含 participant 的分母
  // analyses 的 schema 里没有 nonInferiorityType / statisticalComment 等
  ```
- 分析：类型化摘要和 `section=all` 依赖这些 schema。丢失的字段会让代理对证据做出错误解读。
  - 日期和入组人数的 ACTUAL / ESTIMATED 标记丢失。摘要写 `n=1000`、`2019-01→2027-12`，进行中或未开始试验的计划值会被读成实际值。
  - `whyStopped` 没有读取。终止或撤回的试验在摘要里看不到原因，只能经 `section=protocol` 读原始 JSON。
  - 统计分析丢掉 `nonInferiorityType` 等。非劣效检验的 p 值含义不同，现有输出只显示 `p=…` 和方法名。
  - 分母（denoms）只取单位含 "participant" 的一项。以 Eyes、Lesions、Events 等为单位的分析人群为空，结果行没有 N。
  - 不良事件缺 `numEvents`、`deathsNumAffected`、分组描述。

  `rawRecord` 保留了完整上游，所以数据没有真正丢失，`section=raw` 可达。问题在于默认视图（`summary` 与 `all`）给出的是误导性的「干净」数据。`Types/Domain.ts` 注释写「`all`：每个解析字段」，但解析字段本身已被裁剪。
- 建议：至少补 `startDateStruct.type`、`completionDateStruct.type`、`enrollmentInfo.type`、`whyStopped`、分析的 `nonInferiorityType`/`statisticalComment`，并在摘要里标注（如 `n=1000 (estimated)`）。分母保留全部单位。
- 置信度：中高（schema 缺失已核实。这些字段在 CT.gov v2 API 中存在，来自对该 API 的了解，未联网复核字段名）。

### [DOM2-06] P2 · C · 手写 `TrialSearchParams` 重复 Zod 类型，并在 provider 内重复入口校验

- 位置：`ClinicalTrials.ts:459-473`、`:523-535`；对照 `Types/Domain.ts:200-213`；调用方 `Routes/Domain.ts:42`、`DomainRequests.ts:62`。
- 证据：
  ```ts
  export interface TrialSearchParams {
    condition?: string; intervention?: string; term?: string;
    status?: TrialStatus[]; phase?: TrialPhase; pageSize?: number; cursor?: string;
  }
  ```
  与 `searchTrialsBodySchema`（`condition`/`intervention`/`term`/`status`/`phase`/`pageSize`/`cursor`）字段完全重合，后者已导出 `SearchTrialsBody = z.infer<…>`。
- 分析：违反「手写 interface 重复 Zod schema」。同样，`hasQuery` 检查（`:523`）与 `status` 合法性检查（`:527-534`）重复了 schema 的 `.refine` 和 `trialStatusSchema`，`MAX_PAGE_SIZE` 钳制也重复 schema 的 `max(50)`。两处会各自漂移。
- 建议：`searchTrialPage(params: SearchTrialsBody, …)`，删除 `TrialSearchParams` 与重复校验。保留 `pageSize` 默认值逻辑。
- 置信度：高。

### [DOM2-07] P2 · D（原则 5）· `readJrctFromPortal` 复制了 `readJrct` 的字段与链接抽取

- 位置：`Jrct.ts:126-141` 对 `:192-205`；`:145-156` 对 `:219-223`。
- 证据：两处都是：遍历 `h2/h3/table tr`，取 `TH` 作 name、`TD` 作 value，`headers.join(" / ")`、`values.join(" | ")`，然后构造 `{name, value, heading}`。链接部分都是 `table a[href]` 加协议过滤。
- 分析：并行副本已经出现行为分叉。
  - 主路径对空值行保留（渲染为 `(not reported)`）；portal 路径用 `value.length > 0` 丢掉空值行。
  - portal 路径对 `new URL(href)` 做了 try/catch，主路径没有（见 DOM2-18）。
  - portal 路径可能凭空 `unshift` 一个 "Registration ID" 字段（见 DOM2-09）。

  `Domain/CLAUDE.md`「同一表格的嵌套行不重复输出」：两处遍历 `table tr` 都未排除嵌套表格行，嵌套行会重复出现。EUCTR 用 `row.closest("table") === el` 处理了，jRCT 没有。是否存在嵌套表未实测。
- 建议：提取一个 `extractRows(document, headingSelectors)` 和 `extractLinks(document, baseUrl)`，两条路径共用，行为差异（标题层级、空值）用参数表达。
- 置信度：高（重复和分叉已核实）；嵌套表重复的置信度低。

### [DOM2-08] P2 · A · jRCT 503 回退：判定本身窄而准，但语义过强，并丢失原始错误上下文

- 位置：`Jrct.ts:23-28`、`:60-69`、`:178-187`、`:112-173`；提交 bfc8e644。
- 证据：
  ```ts
  function isHttp503ProviderError(error: unknown): boolean {
    return error instanceof ProviderError && error.message.includes("HTTP 503");
  }
  // 搜索：任何 503 → 
  throw new ProviderError(JRCT_503_SEARCH_MESSAGE, "jrct", false);  // "…service suspension. Do not retry free-text jRCT searches in this run…"
  ```
- 分析：先回答「会不会把其他错误误判」：不会。该 ProviderError 只来自 `databaseFetch` 的 `response.status >= 500` 分支，消息 "HTTP 503" 只对应 503。误判风险不在这里，而在下面几点。
  1. 任何一次瞬时 503（例如负载均衡抖动，已重试 1 次）都被表述为「停服，本次运行不要再重试」，并被置为 `retryable=false`。该文案基于 12-04 起的官方停服（见 `docs/reports/2026-12-10-…:97`），对偶发 503 过强。
  2. 回退只在 503 触发。连接被拒、DNS 失败、超时（同样是站点离线的表现）不回退，行为不一致。
  3. portal 回退失败时（portal 自身 503 或 404），抛出的是 portal 的错误，原始的 jRCT 503 被丢弃。404 会被渲染成 "Database record was not found: rctportal…"，代理会误以为该登记号不存在。
  4. 站点已知离线期间，每次调用都付出一次无意义的重试（`attempts: 2`，退避约 0.5 s 加 1 s 节流）才进入回退。
- 建议：回退失败时用 `cause` 附上原 503 信息，或在消息中同时说明；搜索的「不要重试」文案改为按错误事实表述（"returned HTTP 503 twice"），不设 `retryable=false`，由代理决定。可把「已知停服」做成模块级短路标志，带 TTL，减少重复的失败请求。
- 置信度：高（代码分支）；第 4 点的耗时为估算。

### [DOM2-09] P2 · C · `raw` 混入自造标识与自造字段

- 位置：`Jrct.ts:142-144`、`:169`、`:235`；`EuClinicalTrials.ts:105-110`；`Geo.ts:64`；规范 `Domain/CLAUDE.md:26`。
- 证据：
  ```ts
  // Jrct.ts:142-144（portal 路径）
  if (!fields.some((f) => f.value.includes(id))) {
    fields.unshift({ name: "Registration ID", value: id, heading: "Basic Information" });
  }
  raw: { registrationId: id, fields, links }                     // Jrct.ts:169、235
  const raw = { eudractNumber: ..., countryOrResults: ..., sections, links };   // EuClinicalTrials.ts:105
  { accession: id, softMetadata: text }                          // Geo.ts:64
  ```
- 分析：规范要求「自解析 HTML / PDF 的 `raw` 仅保留上游原始内容：不混入自造标识符或页面标题」。
  - `registrationId`、`eudractNumber`、`countryOrResults`、`accession` 都是代码自造的键。
  - 最明确的一处：portal 路径在页面没有该登记号时，凭空造出一个 "Registration ID" 字段放进 `fields`，它同时进入 `raw` 和渲染文本，和上游内容无法区分。
  - 第一条检查 `f.value.includes(id)` 用的是子串匹配，值里恰好带该登记号的另一字段也会使其不被补加，补加逻辑本身不可靠。
- 建议：`raw` 只放抽取到的 `fields` / `sections` / `links`（或原始文本），标识符已在记录的 `id` 字段。去掉 portal 路径的 `unshift`，身份校验已由 `body.textContent.includes(id)` 完成。
- 置信度：高。

### [DOM2-10] P2 · A/B · 429 处理：最短锁定 30 秒且 Retry-After 无上限，与 `withRetry` 的新语义冲突

- 位置：`DatabaseShared.ts:47-55`、`:17-26`；`Retry.ts` 的延迟计算；提交 cc3b79f7。
- 证据：
  ```ts
  const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
  nextRequestAt.set(new URL(url).hostname, Date.now() + Math.max(30000, retryAfterMs ?? 0));
  throw new RateLimitError("Database rate limit", host, retryAfterMs != null ? { retryAfterMs } : {});
  ```
- 分析：
  1. cc3b79f7 让「自带等待时长的 429 按其时长重试」，原因是下限曾把重试推过搜索阶段的截止时间。这里不管 `Retry-After` 是 1 秒还是 0，都把整个主机锁 30 秒。重试进入 `paceRequest` 时必然等满 30 秒。`attempts: 2` 下，一次 429 的调用至少阻塞 30 秒，同主机的所有并发调用也被一起阻塞。
  2. `parseRetryAfter` 没有上限。上游给出数小时的 `Retry-After`（`OpenAlex.ts:56` 的注释记载过这种情况）时，`nextRequestAt` 被设到数小时之后。`withRetry` 取 `max(exponentialDelay, retryAfterMs)` 后用 `abortableSleep`，没有 signal 的调用方（脚本、CLI）会一直等；有 signal 的调用方要等到上层取消。该主机的其他所有调用都排在锁之后。

  30 秒这个值没有实测依据注释，违反 `Providers/CLAUDE.md`「并发数与超时默认值须具备实测依据并注释」。
- 建议：对 `retryAfterMs` 设上限（例如 60 秒）；超过上限直接抛出不可重试的 `RateLimitError`，由调用方决定；30 秒下限改为「无 Retry-After 时才用」，并注明依据。
- 置信度：中（机制已核实；实际影响取决于上游是否发出长 Retry-After）。

### [DOM2-11] P3 · C · `Providers/Clients/DrugsFda.ts` 反向依赖 `Providers/Domain/DatabaseShared`

- 位置：`src/Providers/Clients/DrugsFda.ts:4`。
- 证据：`import { databaseJson } from "@/Providers/Domain/DatabaseShared";`
- 分析：`Clients/` 是被多个 provider 共用的外部服务客户端层。它依赖 Domain 目录里的文件，方向反了。`Domain/DrugsFda.ts` 依赖 `Clients/DrugsFda`，后者又依赖 `Domain/DatabaseShared`，层次互相缠绕。`databaseFetch`、`databaseJson` 和节流表（`paceRequest`）本质是通用的带节流 HTTP 客户端，不是 Domain 业务逻辑。文档 `Domain/CLAUDE.md` 指定 `DatabaseShared` 放重试、游标、渲染辅助，在 Domain 内部使用没有问题，被 Clients 引用才有问题。
- 建议：把 `databaseFetch`、`databaseJson`、`paceRequest` 迁到 `Providers/Clients/`（例如 `DatabaseHttp.ts`），`DatabaseShared` 再引用它。
- 置信度：高。

### [DOM2-12] P3 · A · `JSON.parse(token)` 未处理异常，坏游标变成「Invalid JSON in request body」

- 位置：`Jrct.ts:49`、`OpenTargets.ts:103-108`；对照 `EuClinicalTrials.ts:17-25`。
- 证据：
  ```ts
  const position = token == null ? { page: 1, skip: 0 } : positionSchema.parse(JSON.parse(token));
  ```
- 分析：`searchToken` 只校验 `queryHash`，`token` 的内容不受保护。游标由 base64url 的 JSON 组成，`queryHash` 的算法可由客户端复现，所以手工构造的游标可以通过哈希校验，再让 `JSON.parse` 抛 SyntaxError。`App.ts:145` 把它转成 400 "Invalid JSON in request body"，指向错误的对象。`OpenTargets` 的 `dataCursor` 是代理直接传入的参数。EUCTR 对同样的情形做了 try/catch 并抛出明确的 BadRequestError。正常使用不会触发。
- 建议：在 `searchToken` 增加一个带 schema 的解析入口，例如 `searchPosition(params, schema)`，统一把 JSON 或 schema 失败转成 `BadRequestError("Pagination cursor …")`。
- 置信度：中。

### [DOM2-13] P3 · D（#41）· 列表视图对 conditions、interventions 做无标记截断，primaryOutcome 只取第一项

- 位置：`ClinicalTrialsFormat.ts:100-101`；`ClinicalTrials.ts:318`。
- 证据：
  ```ts
  lines.push(`  Conditions: ${t.conditions.slice(0, 6).join("; ")}`);
  lines.push(`  Interventions: ${t.interventions.slice(0, 8).join("; ")}`);
  primaryOutcome: ps?.outcomesModule?.primaryOutcomes?.[0]?.measure ?? null,
  ```
- 分析：文件头注释写「大列表有显式的 "+N more" 标记，不让任何内容悄悄消失」。这两处没有标记，是文件中唯一静默截断。多主要终点的试验在列表里只显示第一个，也没有提示。详情视图是完整的，影响限于列表。
- 建议：超出时追加 `…(+N more)`；`primaryOutcome` 改为数组或显示 "(+N more primary outcomes)"。
- 置信度：高。

### [DOM2-14] P3 · C · 文档注释错位

- 位置：`ClinicalTrials.ts:568-574`。
- 证据：
  ```ts
  /** Fetch one trial's full record (protocol + posted results). Returns null if not found. */
  export async function searchTrials(...)  // 实际是搜索包装
  /** Full raw payload is retained beside normalized fields for lossless continuation. */
  export async function getTrial(...)      // 实际返回单条详情
  ```
- 分析：两处注释各挂在对方的函数上。`searchTrials` 的注释是 getTrial 的说明，反之亦然，会误导阅读。
- 建议：互换注释。
- 置信度：高。

### [DOM2-15] P3 · A（#8）· 节流名额先预约后等待，取消时不归还

- 位置：`DatabaseShared.ts:18-26`。
- 证据：
  ```ts
  const now = Date.now(), start = Math.max(now, nextRequestAt.get(host) ?? 0);
  nextRequestAt.set(host, start + interval);
  if (start > now) await delay(start - now, undefined, { signal });
  ```
- 分析：这与第一原则 8「并发配额先预约再 await，失败时归还」的要求一致，但只做到了前半。`delay` 因 abort 抛出时，已推进的 `nextRequestAt` 不回退。取消前排队的 N 个请求会让该主机后续请求多等约 N 个间隔（默认 1 秒）。影响有限，只在取消深度研究或快搜时出现。节流间隔 400/250/1000 ms 也没有依据注释。
- 建议：abort 时若 `nextRequestAt.get(host) === start + interval` 则回退到 `start`，或接受该偏差并在注释说明。给间隔常量补依据注释。
- 置信度：中。

### [DOM2-16] P3 · A · HPA 搜索请求的列与读取的字段不一致

- 位置：`ProteinDatabases.ts:207`、`:210`、`:223`。
- 证据：
  ```ts
  const hpaHitSchema = z.object({ Gene, Ensembl, "Gene description": z.string().optional() });
  columns: "g,gs,eg"
  description: x["Gene description"],
  ```
- 分析：据我所知，HPA 的列代码里 `g` 是 Gene、`gs` 是 Gene synonym、`eg` 是 Ensembl、`gd` 才是 Gene description。请求的是 `g,gs,eg`，所以 `x["Gene description"]` 恒为 undefined，搜索命中的 `description` 永远为空，而已请求的 `Gene synonym` 被 schema 丢弃。基因符号解析阶段正需要名称和同义词来消歧。
- 建议：联网核对列代码后，请求 `g,gs,gd,eg`，并把 `Gene synonym` 与 `Gene description` 都放入 `description`。
- 置信度：低（HPA 列代码来自记忆，需联网确认）。

### [DOM2-17] P3 · D · CTIS 搜索命中只输出数字状态码

- 位置：`Ctis.ts:54`。
- 证据：`description: \`Sponsor: …; CTIS status code: ${r.ctStatus}; phase: …\``，`ctStatus: z.number()`。
- 分析：代理拿到 "CTIS status code: 5" 这样的文字，无法解释含义，也没有映射表。`rowSchema` 用了 `.catchall(z.json())`，其他上游字段被保留在行对象里，但没有渲染。
- 建议：联网取一条真实搜索行，确认是否有文本状态字段（例如 `ctPublicStatusCode`），有则输出文本；没有则在 `guide` 里写明数字码的含义。
- 置信度：低（需要真实响应样本）。

### [DOM2-18] P3 · C · 解析链接时 `new URL(href)` 未保护

- 位置：`Jrct.ts:221-222`；`EuClinicalTrials.ts:62`、`:103`。
- 证据：
  ```ts
  if (href == null || !/^https?:/u.test(new URL(href, url).protocol)) return [];
  const params = href.startsWith("&") ? new URLSearchParams(href.slice(1)) : new URL(href, url).searchParams;
  ```
- 分析：`new URL` 遇到畸形 href（如 `http://`、`https://[`）会抛 TypeError，整页读取或整个搜索因此失败，并经 `App.ts` 兜底变成 500。EUCTR 的 `hasNext` 对页面上每一个 `a[href]` 都要过一遍。portal 路径（`Jrct.ts:147-153`）对同样的操作做了 try/catch，说明风险是已知的。
- 建议：提取一个 `resolveHttpUrl(href, base): string | null`，三处共用。可与 DOM2-07 的重构合并。
- 置信度：中（需要畸形链接才会触发，概率低）。

### [DOM2-19] P3 · D · portal 回退的使用条款未在文档记录

- 位置：`Jrct.ts:18`、`:112-173`；`docs/research/2026-10-19-domain-database-revalidation-and-integration.md:100`。
- 证据：该调研文档写「rctportal 的条款明确限制自动巡回、要求全面收集前申请许可。两站条款不能互相替代，接入前需分别核实」。bfc8e644 和 12-10 报告都没有记录对 rctportal 条款的核对。
- 分析：回退发起的是按需的单条读取，大概率不属于「自动巡回」，但文档里没有结论。这是文档债，不是代码缺陷。
- 建议：在 `docs/plans/2026-11-23-self-contained-domain-databases.md` 或 12-10 报告补一条对 rctportal 条款的核对结论。
- 置信度：低（只指出缺记录，不判断是否违规）。

## 已检查未发现问题的方面

- **GraphQL 注入**：`OpenTargets.ts` 的三处查询都是常量字符串，用户输入全部走 `variables`。`ENSG`、`EFO` 标识符另有正则校验。
- **CT.gov 过滤参数**：`phase` 由 `trialPhaseSchema` 枚举约束后才拼入 `AREA[Phase]`，`status` 在 provider 内再校验一次，无 AREA 注入。其余参数走 `URLSearchParams`。
- **分页与并发**：所有分页都由调用方的 cursor 驱动，没有 provider 内部的无界循环。`readPubchem` 的 `Promise.all` 仅 2 个请求，且受主机节流串行化。其余调用均串行。
- **`withRetry` 与 signal**：`databaseFetch` 的 `signal` 同时传给 `withRetry` 和 `http.fetch`。`defaultShouldRetry` 已排除 `AbortError`，`paceRequest` 的 `delay` 可被 signal 打断。`ClinicalTrials.ts` 两处 `withRetry` 也传了 signal。
- **HTML 抓取**：jRCT、EUCTR 都用 linkedom 的 DOM 选择器抽取结构，正则仅用于从已抽出的文本里取计数（`N件`、`result(s) found`）。GEO 的 SOFT 是行式文本格式，没有标准解析库，逐行正则可以接受。
- **provider 互相 import**：本范围内文件除 `ClinicalTrials*`、`DatabaseShared` 外没有互相导入。`EmaMedicines`、`OpenFda` 等文件互相引用的情况属于其他审查范围，未在此报告。
- **类型与错误处理**：本范围内未发现 `any`、`as any`、`as unknown as`、空 catch、`catch { return default }`。唯一的 `as` 是 `ClinicalTrials.ts:282` 的 `normalized as TrialStatus`，用于索引字典且后面有 `??` 兜底。文件均不超过 600 行（ClinicalTrials.ts 为 590 行）。
- **游标绑定（#9）**：`searchCursor` 的 `queryHash` 包含 source、query、resource、taxonId、pageSize。`OpenTargets` 读取的游标以记录 id 作为 query 绑定，维度完整。
- **OpenTargets 证据翻页**：对计数变化、缺失游标、游标重复都有显式报错，没有死循环风险。
