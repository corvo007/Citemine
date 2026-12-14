# 领域数据库（药品监管与标签类）审查报告

范围：`src/Providers/Domain/` 下 OpenFda.ts、OpenFdaFormat.ts、DrugsFda.ts、DailyMed.ts、RxNorm.ts、LabelApplicants.ts、RegulatoryData.ts、Pmda.ts、EmaMedicines.ts、UnionRegister.ts，以及相关的 `Providers/Clients/DrugsFda.ts` 与 `Lib/HttpClient.ts` 的 TLS 回退。HEAD 76380914，重点审视 bfc8e644。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 1 |
| P2 | 8 |
| P3 | 10 |

一句话评价：外部响应的解析、openFDA 查询的转义与 `signal` 透传基本合规，EU Union 的 TLS 回退没有关闭证书校验。主要问题有三类：DailyMed 解析器会改写标签原文（`<br/>` 粘连）；bfc8e644 新增的 `regulatoryText` 缓存让 JSON 解析失败后的坏响应被缓存 10 分钟；周边的启发式（申请人匹配、品牌短语回退、PMDA 版面）对边界输入处理不严。

验证说明：DOM1-01、DOM1-03、DOM1-08 用 `tsx` 在报告目录内的临时脚本实测，DOM1-05 用合成数据在 Node 中实测，未改动仓库。实测结束后已删除这些临时脚本。工作区根目录有 `DB`、`Registry`、`Types`、`check`、`svc` 五个未跟踪文件，时间戳 12-12 22:35/22:40，不是本次审查创建的。

## 发现

### [DOM1-01] P1 · Bug · DailyMed 解析丢失 `<br/>`，相邻文字粘连，标签原文被改写

- 位置：`src/Providers/Domain/DailyMed.ts:132-149`（`BLOCK_TAGS`、`textOf`）
- 证据：

```ts
const BLOCK_TAGS = new Set(["paragraph", "title", "item", "tr", "caption", "section", "list", "table"]);
...
const inner = textOf(childrenOf(node));
out += tag != null && BLOCK_TAGS.has(tag) ? `\n${inner}\n` : tag === "td" || tag === "th" ? ` ${inner} ` : inner;
```

  实测输入 `<paragraph>Take 10 mg<br/>or 20 mg</paragraph>` 解析为 `"Take 10 mgor 20 mg"`。
- 调用链：`getDrugLabelBySetId`（OpenFda.ts:399、416）→ `getDailyMedLabel` → `parseDailyMedSpl`。openFDA 没有收录的申请人当前标签（司美格鲁肽的 Ozempic/Wegovy，DailyMed.ts 文件头注释已写明）只能走这条路径。SPL 的 `<br/>` 常用于剂量、给药方案和表格单元格内换行。
- 后果：这些标签进入 DR 冻结快照和引用。粘连的 `mgor`、`daysAfter` 之类字符串会被模型当成原文。违反 Domain/CLAUDE.md「只整理，不改写」。
- 建议：`textOf` 对 `br` 输出 `"\n"`（`clean` 随后按行归整）。
- 置信度：高（已实测）。

### [DOM1-02] P2 · Bug · `regulatoryText` 缓存在 JSON 解析失败后保留坏响应 10 分钟（bfc8e644 引入）

- 位置：`src/Providers/Domain/RegulatoryData.ts:11-43`（`textCache`）与 `:49-72`（`regulatoryData`）
- 证据：

```ts
// regulatoryData
const value = (async () => {
  const raw = await regulatoryText(url, signal);          // 成功，文本已进 textCache（10 分钟）
  return snapshotSchema.parse({ raw: JSON.parse(raw.text), ... });  // 抛错
})();
...
if (cache.get(url)?.value === value) cache.delete(url);   // 只删 cache，不删 textCache
```

  bfc8e644 之前，下载和解析在同一个 promise 里，失败会整体删除缓存。现在下载成功就写入 `textCache`，之后 `JSON.parse` 失败只清 `cache`。
- 触发：EMA 或 Union Register 在 CDN 返回 200 的维护页、截断的 JSON 或错误 HTML 时，`regulatoryData` 失败。10 分钟内重试会直接取到同一份坏文本，再次 `JSON.parse` 失败，不会重新下载。这些数据源冷启动已需要约 1 分钟，用户和 agent 会连续失败。
- 建议：解析失败时同时删除 `textCache` 对应项，或把解析放进 `regulatoryText` 的同一个缓存 promise（用泛型 `parse` 回调）。
- 置信度：高（读代码确认；坏响应触发条件为推断）。

### [DOM1-03] P2 · Bug · 申请人匹配只比较第一个有效词，会误标 repackager 并把真正的持有人标成转包装

- 位置：`src/Providers/Domain/DailyMed.ts:45-64`（`labelerMatchesApplicant`），调用于 `LabelApplicants.ts:10-17`、`:62`
- 证据：`companyTokens` 去掉公司后缀后只取第一个词比较。实测：
  - `American Health Packaging` 对 `AMERICAN REGENT`：true（误报，repackager 被标为持有人）
  - `Sun Pharmaceutical Industries` 对 `SUN PHARMA GLOBAL`：true（这个恰好对）
  - `E.R. Squibb & Sons` 对 `BRISTOL MYERS SQUIBB`：false（漏报）
- 后果：`annotate` 写入 `labelerIsApplicant`，`holderLabelsFirst` 据此排序，`applicantNote` 向 agent 输出「Labeler is the application holder」或「repackager copy that can lag」。误报会让 repackager 标签排第一并被当成持有人当前标签。漏报会把持有人标签排到最后，并多追加一条 DailyMed 候选。E.R. Squibb 对 BMS 的例子来自我对 Eliquis 标签的了解，未联网核对（置信度中）。
- 建议：第一个有效词只在其他名称信息不足时作为弱信号。可以要求前两个词一致（缺第二个词时才退回一个词），或维护小型别名表，并在 `labelerIsApplicant` 无法判定时输出 null，不要给 true/false。
- 置信度：高（机制已实测），影响面中。

### [DOM1-04] P2 · 性能 · PMDA 读取在非 DR 路径每次调用都重新下载并重新抽取整份 PDF

- 位置：`src/Providers/Domain/Pmda.ts:225-269`；调用链 `Routes/Domain.ts:28` → `readDatabase`（Databases.ts:115）→ `readPmda`
- 证据：`readPmda` 每次执行 `databaseFetch(id)` → `writeFile` → `extractPdf(path)`（`extractPdfLocally`）。这里没有缓存。`DatabaseEvidenceStore.read`（DR 路径）按 `canonicalDatabaseId(params)` 缓存，且键不含 cursor 或 section，所以 DR 内无问题。MCP 经 `/api/domain/databases/read` 直达 `readDatabase`，没有这层缓存。
- 触发：MCP 客户端读 PMDA 审评报告（常为 100 页以上）。默认只返回前两页，要读第 5 页、翻 cursor 或指定 `section=page-5` 都会触发一次完整的下载加全文抽取。
- 建议：对已抽取的区域按 URL 加内容哈希做 10 分钟内存缓存（可参照 `regulatoryText`），或 `readPmda` 内部只缓存 `regions`。PDF 下载也没有大小上限（`response.arrayBuffer()` 全量入内存），可一并加上限。
- 置信度：中（抽取耗时按 docext 本地抽取推断，未实测）。

### [DOM1-05] P2 · 性能 · EMA / Union 每次搜索或读取都对整个缓存数据集重跑 Zod 校验

- 位置：`src/Providers/Domain/UnionRegister.ts:33-36`、`src/Providers/Domain/EmaMedicines.ts:25-29`
- 证据：

```ts
async function load(signal?: AbortSignal) {
  const snapshot = await regulatoryData(URL, signal);
  return { ...snapshot, rows: datasetSchema.parse(snapshot.raw).data.filter((r) => r.Type === "Human") };
}
```

  `regulatoryData` 已缓存 10 分钟，但 `load` 每次调用都对整份 JSON（Union 约 17 MB、6,471 行）重新 `datasetSchema.parse`。合成 36.7 MB 数据集实测每次约 93-116 ms，同步阻塞事件循环；真实数据集更小，按比例估计每次约 40-60 ms（推断）。随后 `filter(Human)` 和 `sort` 也逐次重做，Union 搜索还对每行多次调用 `identity()`（正则）和 `JSON.stringify(r["Indication"])`。
- 另一个问题：校验发生在过滤之前，3,324 条 Orphan 行和 501 条兽药行也要通过 `productSchema`。这些行任一结构变化会让 Human 记录也不可用，两个数据源整体失败。
- 建议：把「解析加过滤」放进 `regulatoryData` 的缓存值（让快照携带已解析的 `rows`），只校验 Human 行。
- 置信度：高（已实测量级）。

### [DOM1-06] P2 · 原则 5 / Bug · PMDA 产品页分支复制了 `extractPmdaLinks` 的链接过滤，且检查更弱

- 位置：`src/Providers/Domain/Pmda.ts:136-147`（对比 `:68-90`）
- 证据：

```ts
const href = new URL(target.trim(), url);                       // 无 try/catch
if (href.hostname !== "www.pmda.go.jp" || !isAllowedPmdaPath(href.pathname) || !href.pathname.endsWith(".pdf")) continue;  // 无 protocol 检查
```

  `extractPmdaLinks` 有 try/catch，并检查 `protocol === "https:"`，两处发生了分叉。另外 `linkContext` 里有一个与 `cleanText` 相同的局部 `clean`（`:300`）。
- 后果：(a) 产品页含 `http://www.pmda.go.jp/files/....pdf` 时，该链接会作为命中返回，但 `readPmda` → `officialUrl` 会拒绝 `http:`，agent 拿到读不了的 id。(b) 页面里一个无法解析的 href 会抛 `TypeError`，整次搜索失败。
- 建议：产品页分支改用 `extractPmdaLinks`（给它加上 `linkContext` 的标题逻辑），删除重复的 `clean`。
- 置信度：中（PMDA 页面是否真有 `http://` 绝对链接未核实）。

### [DOM1-07] P2 · 原则 1 / Bug · 品牌短语回退命中 1 条时直接返回 `status: "label"`，绕过候选选择

- 位置：`src/Providers/Domain/OpenFda.ts:337-351`，及 `:363-377` 的单条直返
- 证据：精确查询 0 命中后，用非精确字段 `openfda.brand_name:"<term>"` 做短语检索，结果进入同一个 `totalMatches === 1 && labels.length === 1` 分支，返回 `status: "label"`，即可引用的单条标签。
- 触发：品牌名较短或通用时，短语检索会命中含该词的其他品牌（分词后 `BEN` 可命中 `BEN-GAY`，`Nurtec` 可命中 `NURTEC ODT`）。恰好只命中 1 条时，agent 得到的是「已选定的标签」，而不是候选列表。`findDrugLabels` 的文档注释说「Multiple SPL sets remain candidates and are never selected silently」，这里没有遵守。
- 建议：回退命中的结果一律返回 `candidates`，由 agent 选择 `setId`。至少在 `fetched` 来自回退时跳过单条直返。
- 置信度：中（短语检索对具体品牌的命中情况需要实网确认）。

### [DOM1-08] P2 · Bug · DailyMed 嵌套 SPL 小节被重复输出

- 位置：`src/Providers/Domain/DailyMed.ts:181-188`
- 证据：`findAll(nodes, "section")` 递归收集所有已映射的小节，`textOf(childrenOf(section))` 又会递归输出子小节文字。实测 `clinical_pharmacology`（34090-1）内嵌 `mechanism_of_action`（43679-0）：

```
{"clinical_pharmacology":["PARENT\nMOA child"],"mechanism_of_action":["MOA child"]}
```

  对真实 SPL，12 章下的 12.1/12.2/12.3 会同时出现在 `clinical_pharmacology` 以及 `mechanism_of_action`、`pharmacodynamics`、`pharmacokinetics` 中；8 章下的 8.1/8.4/8.5 同理。
- 后果：`formatDrugLabel` 默认输出全部小节，同一段原文输出两遍，标签体积增大，agent 容易把重复当成两处独立陈述。DailyMed 路径比 openFDA 路径冗余，与文件头「same structure as openFDA labels」不符。
- 建议：解析时排除「已被另一个已映射小节认领的子孙小节」，即父小节只收集自己的文字和未映射的子节。
- 置信度：中。重复已实测；openFDA 对同一 SPL 是否也在 `clinical_pharmacology` 里含子节文字，我没有核对，所以不能确定是否与 openFDA 结构不一致。

### [DOM1-09] P2 · Bug · PMDA 英文索引按固定列号解析，版面变化会静默返回 0 命中

- 位置：`src/Providers/Domain/Pmda.ts:92-111`（`cells.length < 5`、`cells[3]`、`cells[4]`），搜索于 `:163-201`
- 证据：解析失败（表格改列、PMDA 改版）时，`parseEnglishReviewIndex` 返回空数组，不抛错也不 warn。结果页 `coverage` 反而写着「Zero hits does NOT establish that a drug is unapproved」，把解析失败包装成了正常的未命中。
- 附带：HTML 每次搜索都重新 `parseHTML`（缓存的是原文）。
- 建议：整页解析出 0 行时抛 `ProviderError` 并记录告警（Provider 级失败，不是查询无结果）。Pmda.ts 目前没有 `log` 导入。
- 置信度：中。

### [DOM1-10] P3 · 安全 / 诊断 · `http.fetch` 的 TLS 回退对所有主机生效，且丢弃原始错误（bfc8e644）

- 位置：`src/Lib/HttpClient.ts:244-262`
- 结论（回答审查重点）：
  - 回退不会关闭证书校验。Impit 使用 webpki-roots，仍然严格校验，不存在降级到不校验。
  - 范围不限 EU Union。任何主机在 `hasCustomNodeCaBundle()` 为真且 Node 报 `UNABLE_TO_GET_ISSUER_CERT(_LOCALLY)` 时都会回退。docs/reports/2026-12-10-remote-phase1-and-dr-validation.md:96 的表述也是「仅在该错误码时」。
- 小问题：
  1. 回退再失败时，抛出的是 Impit 的错误，Node 的原始错误只留下 `code`，企业 MITM 代理（用户通过 `NODE_EXTRA_CA_CERTS` 加入自签 CA）下的诊断会丢信息。
  2. 没有按主机记忆，受影响主机的每次请求都先握手失败一次，并每次打 warn。
  3. 重定向中途的某一跳失败时，会从最初的 URL 重放整条请求。对 POST + 307/308，第一跳已处理的请求会重复发送。`databaseFetch` 的 POST 目前只用于只读搜索，实际风险低。
- 建议：回退时记录 Node 原错误的消息；按 `host` 做进程内记忆（命中一次后同主机直接走 Impit）。
- 置信度：高（读代码确认），影响低。

### [DOM1-11] P3 · 内存 / 原则 9 · `textCache` 与 `cache` 双份保留，且缓存键缺少选项维度（bfc8e644）

- 位置：`src/Providers/Domain/RegulatoryData.ts:9`、`:17`
- 证据：EMA / Union 的完整响应文本（约 17 MB，Union 含 24 种语言，实际可能按双字节字符串保存）既在 `textCache` 保留 10 分钟，又在 `cache` 里以解析后的对象保留 10 分钟。bfc8e644 之前，文本在解析后即可回收。另外 `textCache` 的键只有 `url`，`html` 与 `timeoutMs` 不在键内。目前每个 URL 只用一组选项，是潜在问题。
- 建议：`regulatoryData` 使用独立下载路径，不经过会长驻的 `textCache`；或在 `regulatoryText` 中加 `keepText` 选项。
- 置信度：中。

### [DOM1-12] P3 · 原则 8 · 共享的进行中 promise 绑定首个调用方的 `signal`

- 位置：`RegulatoryData.ts:23-35`、`:57-63`
- 证据：第二个调用方 `await current.value` 等的是第一个调用方发起的下载。第一个调用方的 `signal` 被取消时，`databaseFetch` 抛 `AbortError`，第二个调用方没有被取消，也会收到 `AbortError`。DR 的 `Tools.ts:489` 对批处理里的 `AbortError` 会向上抛出。冷下载约 1 分钟，窗口不小。
- 建议：共享下载使用不绑定单个调用方的内部信号（如带超时的 `AbortSignal.timeout`），调用方各自用 `signal` 竞争等待。
- 置信度：中（需要两个调用方并发且只取消其中一个）。

### [DOM1-13] P3 · Bug · 候选分页：DailyMed 持有人候选在第 2 页起重复，且「not shown」数不对

- 位置：`LabelApplicants.ts:45-80`（`withApplicantLabels`），`OpenFda.ts:360-385`，`OpenFdaFormat.ts:86-87`
- 证据：
  1. `withApplicantLabels` 对每一页独立计算 `missingHolder`，去重只在本页内（`![...annotated, ...added].some(...)`）。同一个 ANDA 出现在第 1、2 页时，持有人 SPL 会作为额外候选各加一次，`totalMatches + addedFromDailyMed` 因此逐页膨胀。
  2. `omitted = Math.max(lookup.totalMatches - shown, 0)` 没减去 `offset`。第 2 页（offset 20，总数 45，显示 20）会输出「+25 not shown」，实际剩余 5。
- 建议：`omitted` 改为 `totalMatches - offset - shown`；持有人追加只在 `offset === 0` 时做，或在 `nextOffset` 之间传递已追加的 `setId`。
- 置信度：中（第 2 点读代码即可确认，第 1 点依赖具体药品数据）。

### [DOM1-14] P3 · Bug · `CITEMINE_OPENFDA_API_KEY` 只用于 OpenFda.ts，Drugs@FDA 客户端不带

- 位置：`OpenFda.ts:125-131`，对比 `src/Providers/Clients/DrugsFda.ts:22-29`
- 证据：`Clients/DrugsFda.ts` 经 `databaseJson` 访问同一个 `api.fda.gov`，没有 `api_key`。`grep` 确认该环境变量只在 OpenFda.ts 与 Settings.ts（脱敏）中出现。
- 后果：配置了 key 的用户，`drugsfda` 数据源和 `getApplicationSponsors`（每次标签候选列表都会调用）仍占用无 key 的每 IP 每天 1,000 次的配额（docs/plans/2026-07-20-domain-database-integration-design.md:55）。
- 建议：把 key 附加逻辑提取到共享位置，两处都用。key 不得写入 `sourceUrl`/溯源 URL，现有 OpenFda.ts 已遵守，新增处也要保持。
- 置信度：高。

### [DOM1-15] P3 · Bug · DailyMed 持有人 SPL 只读第一页 50 条

- 位置：`DailyMed.ts:34-43`
- 证据：`pagesize: "50"` 且 `splListSchema` 丢弃分页元数据。转包装商很多的 NDA（如热门品牌）可能超过 50 条，持有人 SPL 若在后面，`.find(...)` 找不到，静默 `continue`，不会警告。
- 建议：校验分页元数据，不足时逐页取或至少 `log.warn`。
- 置信度：低（需要核对 DailyMed v2 的排序和 `metadata` 字段）。

### [DOM1-16] P3 · 安全加固 · PMDA 先请求后校验重定向目标，抓取使用未规范化的原始 `id`

- 位置：`Pmda.ts:47-50`、`:225-226`
- 证据：`officialUrl(id)` 校验的是 `new URL(id)`，PDF 分支却对原始字符串 `id` 调用 `databaseFetch(id, ...)`（`readPage` 用的是 `url.href`）。`officialUrl(response.url || id)` 在 `http.fetch` 已跟随重定向并完成请求之后才检查，若 `www.pmda.go.jp/drugs/` 下存在开放重定向，请求已发往外部主机，响应才被丢弃。
- 检查结论：主机、协议、端口、用户名密码、路径前缀均有限制，`..` 与 `%2e%2e` 会被 URL 规范化后拒绝，未发现可直接触发的路径注入或 SSRF。这里只是加固建议。
- 建议：改用 `url.href` 抓取；若 `http.fetch` 支持，设 `redirect: "manual"` 并逐跳校验。
- 置信度：低（依赖 PMDA 存在开放重定向，未发现）。

### [DOM1-17] P3 · 格式 · DailyMed 标签的 `raw=true` 提示语不实

- 位置：`OpenFdaFormat.ts:130-135`，`DailyMed.ts:196-223`
- 证据：`parseDailyMedSpl` 不设置 `rawRecord`，`formatDrugLabel` 在 `raw=true` 时输出「Historical snapshot has no raw payload」。对刚抓取的 DailyMed 标签，这句话不准确（它不是历史快照），agent 会误解。也不符合 Domain/CLAUDE.md「`raw` 保存完整上游响应」的方向。
- 建议：为 DailyMed 标签保存 SPL 原文（或解析后的 JSON），或把提示语改成「this label was read from DailyMed and has no openFDA raw record」。
- 置信度：高。

### [DOM1-18] P3 · 死代码 · `drugsFdaSections` 末尾的 `remainingKeySections` 恒为空

- 位置：`src/Providers/Domain/DrugsFda.ts:105`
- 证据：

```ts
...remainingKeySections(raw, [...Object.keys(raw).filter((key) => !PLACED.includes(key)), ...PLACED]),
```

  传入的 `placed` 是 `raw` 的全部键加 `PLACED`，`remainingKeySections` 只返回不在 `placed` 中的键，因此恒返回 `[]`。
- 建议：删除这一行。「application」小节已用同一过滤取走了其余键。
- 置信度：高。

### [DOM1-19] P3 · Bug · EMA 搜索对整行 `JSON.stringify` 做词匹配，键名和 URL 会产生误命中

- 位置：`EmaMedicines.ts:34`
- 证据：`matchesRegulatoryQuery(p.query, JSON.stringify(r))`。匹配文本包含键名（`name_of_medicine`、`medicine_status`、`active_substance`、`last_updated_date`）、URL 和日期。查询词如 `medicine`、`status`、`substance`、`update` 会命中全部 Human 行。Union 只拼接指定字段，没有这个问题。指南写的是「name/substance/indication/EMA ID text search」，与实际匹配范围不一致。每次搜索还会对约 2,700 行 stringify 并对每个词重复 `toLocaleLowerCase`。
- 建议：改为只拼接名称、活性成分、产品编号和适应症字段。
- 置信度：中。

### [DOM1-20] P3 · 规范 · `Providers/Clients/DrugsFda.ts` 反向依赖 `Providers/Domain/DatabaseShared`

- 位置：`src/Providers/Clients/DrugsFda.ts:4`
- 证据：客户端模块导入 `@/Providers/Domain/DatabaseShared` 的 `databaseJson`。Providers/CLAUDE.md 要求共用客户端置于 `Clients/`，由提供方使用；这里是客户端依赖 Domain 目录下的辅助函数（不是 provider，也没有循环依赖）。
- 建议：低优先级。可以把 `databaseFetch`/`databaseJson` 这类通用 HTTP 辅助移到 `Clients/` 或 `Lib/`，与 Domain 目录脱钩。
- 置信度：中。

### [DOM1-21] P3 · 质量 · PMDA PDF 记录标题取首页前 160 个字符

- 位置：`Pmda.ts:254`
- 证据：`title: sections[0]?.text.slice(0, 160) ?? url.pathname`。首页文字含换行和页眉，标题进入引用列表（`Lib/Report/DomainReference.ts:19` 使用 `snapshot.title`）。搜索命中里已有「品牌 — Review Report (EN)」的好标题，但 `read` 只收到 `id`，无法沿用。
- 建议：标题按空白折叠为单行；或把品牌名写进 `id` 之外的可读字段，让 `read` 再取一次索引（`regulatoryText` 已有缓存，不增加请求）来命名。
- 置信度：中。

## 已检查未发现问题的方面

- 外部响应解析：openFDA、RxNorm、Drugs@FDA、DailyMed 列表、EMA、Union 都经 Zod 校验；SPL XML 用 `fast-xml-parser`（实体展开有上限）；PMDA 用 `linkedom` 解析 HTML。没有手写正则解析结构化数据。DailyMed 标题里取括号内的 labeler 用了一个正则，因为 v2 列表接口没有独立字段，属于不得已。
- openFDA 查询转义：`escapeSearchValue` 对 `\` 和 `"` 转义，所有用户输入都放在引号内（`exactClause`），带引号、空格、冒号、括号的输入无法逃出短语。FAERS 日期由 `z.iso.date` 校验后再拼接。API key 只加到请求 URL，不进入 `sourceUrl`、日志或错误信息。
- 重试与取消：`fetchOpenFda`、RxNorm 的 `fetchJson`、`databaseFetch` 都经 `withRetry` 并透传 `signal`；默认的 `defaultShouldRetry` 已排除 `AbortError` 和不可重试的 `ApiError`。`LabelApplicants` 的降级 catch 在 `signal.aborted` 时重抛，其余有 warn。
- setId 优先：`getDrugLabelBodySchema` 现在忽略同时给出的 `drugName`；`lookupDrugLabel`、DR 的 `getDrugLabel` 都先看 `setId`。品牌大小写变体和 FAERS 品牌词的合并在 OpenFda.ts 内部一致，`normalizedSafetyKey` 对 `searchTerms` 做了大写与排序，缓存键维度完整。
- RxNorm 后缀回退：只接受剥离后唯一的精确 `BN` 概念，保留原 `inputName`，不做模糊匹配；后缀白名单与此一致。
- PMDA：主机、协议、端口、凭据、路径前缀检查完整；PDF 通过注册表注入的 `extractPdf` 读取，不直接导入 OCR 提供方；临时目录在 `finally` 中清理；PDF 魔数有校验。
- 提供方互不导入：Domain 目录下 provider 之间没有互相导入；`OpenFda → DailyMed/RxNorm/LabelApplicants` 属于 docs/plans/2026-11-21-self-contained-providers.md:101 记录的同一族内部依赖。
- 文件大小：最大的 OpenFda.ts 为 592 行，未超 600 行。范围内无 `any`、`@ts-ignore`、`as unknown as` 和无追踪的 TODO。
- 截断：`withApplicantLabels` 只检查前 5 个缺持有人的申请并有 warn；`fetchOpenFda` 对错误体 `slice(0, 500)` 仅用于消息，不影响数据。
