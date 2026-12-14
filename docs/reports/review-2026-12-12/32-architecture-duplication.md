# 架构分层、依赖方向与并行重复实现（横切，src/ 全量）审查报告

审查基线：main，HEAD 76380914。范围：`src/` 全量，只读。依赖方向与循环用自写脚本（解析 import，排除 `import type`）核对。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 0 |
| P2 | 11 |
| P3 | 14 |

整体评价：层级边界总体守得住。`Lib` 不 import `Services` 与 `Routes`，`Providers` 不 import `Services` 与 `Routes`，`Services` 不 import `Routes`，provider 之间没有横向 import，动态 import 都在白名单内，原生插件的加载点只有 `Lib/Native/Docext.ts`。主要问题集中在三处。

- **并行副本已经分叉**：DOI 规范化、HTML 文本清理、在线与本地元数据过滤、LLM JSON 解析各有多份实现，行为已经不一致，其中两处会改变用户可见输出。
- **多写路径漂移**：`Reextraction.ts` 是第三条入库写路径，漏掉了入库路径上后加的语篇标注。
- **编排层与 Seed 越界**：编排层有 5 个文件直接 `db.*`，`DB/Seed.ts` 反向 import `Services`。

## 发现

### [X2-01] P2 · D（原则 3/5/20）· 重新抽取路径漏掉语篇标注，抽取后的论文永久失去句子功能标签

- 位置：`src/Services/Ingestion/Reextraction.ts:187-195`，对照 `src/Services/Ingestion/Ingestion.ts:244`、`Ingestion.ts:419`
- 证据：
```ts
// Reextraction.ts:188-195
tx.delete(retrievalViews).where(eq(retrievalViews.workId, workId)).run();
tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, workId)).run();
tx.update(works).set({ embeddingStatus: "pending", ...sourceUpdate }).where(eq(works.id, workId)).run();
return insertProjectedObjects(tx, workId, row.sourceMode, projected);
// Ingestion.ts:244 / :419（两条入库路径末尾都有）
requestDiscourseLabelling(workId);
```
  `grep -ci discourse Reextraction.ts` 为 0。
- 分析：`paper_discourse_spans.view_id` 带 `ON DELETE CASCADE`（`DB/Schema.ts:156-162`），删除旧 `retrieval_views` 会级联删掉全部语篇 span。新插入的 view 的 `discourse_mask` 取默认值 0。`works.discourse_status` 不变，仍是 `ready`，所以后台标注队列（`nextPendingWork` 只取 `pending`）不会再处理它。
  - 后果：被 `reextractWork` 处理过的英文论文永久失去句子功能标签。`localRetrieval` 的 `sentenceFunctions` 过滤（`rv.discourse_mask & ?`）永远匹配不到它们，且没有任何告警。
  - 触发路径：`scripts/reextract-works.ts:245` 调用 `reextractWork`，只有脚本入口，不在应用运行时路径上。
  - 规则：架构文档要求「download + OCR + embed 管线只在 IngestionPipeline.ts」。`Reextraction` 自己重建了「OCR/抓取 → projectRegions → 删旧写新 → batchEmbedChunk」。语篇标注（11-14 引入）只接进了 `Ingestion.ts` 的两条路径，是前提漂移的实例。
- 建议：在 `Reextraction` 事务提交后调用 `requestDiscourseLabelling(workId)`（最小修复）。更根本的做法：把「替换一篇论文的 views 并触发后续」抽成 `IngestionWriter` 的一个函数，`Ingestion.ts` 和 `Reextraction.ts` 共用，下游钩子只写一处。
- 置信度：高（代码路径与级联均已核对，未实跑）。

### [X2-02] P2 · A/D（原则 8）· MinerU 的取消信号断链，`sleep` 是 `abortableSleep` 的并行副本

- 位置：`src/Providers/OCR/MinerU.ts:126-140`（`requestUploadUrl`）、`:176-215`（`pollUntilDone`）、`:375-377`（`sleep`）
- 证据：
```ts
// MinerU.ts:187（轮询请求没有 signal）
const response = await http.fetch(`${apiUrl}/extract-results/batch/${batchId}`, {
  headers: { Authorization: `Bearer ${token}` }, timeout: 15_000 });
// MinerU.ts:212
await sleep(POLL_INTERVAL_MS);   // 本地 setTimeout 版 sleep，不可中断
```
  `requestUploadUrl(apiUrl, token, pdfPath, modelVersion)` 的签名不接收 `signal`，调用处（`:92`）也没有传。
- 分析：取消只会在每轮循环开头的 `signal?.aborted` 检查处生效。
  - 取消发生在 3 s 的 `sleep` 期间，要等睡完才响应。
  - 取消发生在轮询请求（最长 15 s）期间，请求不会被终止。
  - 上传 URL 请求（最长 15 s）完全不可取消。
  
  同类的 `PaddleOCR.ts:149` 已用 `abortableSleep` 并向每次 `http.fetch` 传 `signal`，`GlmOcr.ts` 也传了。这一份没跟上，是并行副本分叉。
- 建议：删掉本地 `sleep`，改用 `abortableSleep(POLL_INTERVAL_MS, signal)`；`requestUploadUrl` 增加 `signal` 参数并传给 `http.fetch`；轮询的 `http.fetch` 加 `signal`。顺手把手写的 `AbortError` 构造改成 `abortableSleep` 或统一的 abort 辅助（见 X2-20）。
- 置信度：高。

### [X2-03] P2 · A/D（原则 5）· DR 报告参考文献用另一份手写 HTML 清理，会吃掉含 `<…>` 的标题片段并二次解码

- 位置：`src/Lib/Report/Assembly.ts:45-64`（`normalizeBibliographicText`），使用处 `:105`（`formatReferenceTitle`）、`:323`
- 证据：
```ts
return value
  .replace(/<[^>]+>/gu, " ")          // 任何 < 到下一个 > 之间的内容都当标签
  .replace(/&amp;/giu, "&")
  .replace(/&lt;/giu, "<")            // 先 &amp; 再 &lt;，会二次解码
```
  对照 `src/Lib/Paper/MetadataText.ts:19-26` 的 `plainMetadataText`，它用 `entities` 的 `decodeHTMLStrict`（单遍解码），标签正则要求 `<` 后紧跟字母（`/<\/?[a-z]…>/`），文件头部注释写明「A "<" that opens no tag stays ("BMI <25 kg/m2")」。
- 分析：入库时标题已经用 `plainMetadataText` 清洗并保留 `<60`（`IngestionWriter.ts:34`）。`Assembly` 再清洗一遍时：
  - 标题 `Statins in patients with eGFR <60 and age >65` 被改成 `Statins in patients with eGFR 65`。我用 node 对同形字符串复现过：`"eGFR <60 and BMI >30".replace(/<[^>]+>/gu," ")` 得到 `"eGFR  30"`。
  - `&amp;lt;` 先变 `&lt;` 再变 `<`，违背 `HtmlEntities.ts` 注释里要求的单遍解码。
  - 触发条件：标题或期刊名同时含 `<` 与其后的 `>`。临床文献标题里的比较符使这种情况可能出现，但比例不高。
  - 影响：用户可见的最终报告参考文献与持久化的 `DrReportReference.paperTitle`（`:323`）都用被破坏的文本。
- 建议：删除 `normalizeBibliographicText` 内部的手写实现，改用 `plainMetadataText`（需要保留 `&nbsp;` 转空格的话，在其后补一步），不要再维护第二份清理规则。
- 置信度：高（已用字符串复现；触发频率未统计）。

### [X2-04] P2 · D（原则 5/9）· DOI 规范化有 3 套实现加至少 8 处就地手写，入库路径不规范化，Zotero 导入的 DOI 以原样存储

- 位置：
  - `src/Lib/Paper/DoiIdentity.ts:2-13`：严格版（校验 `10.\d{4,9}/`、拒绝非 doi.org 主机、`decodeURIComponent`）
  - `src/Lib/Evidence/EvidenceIdentity.ts:28-38`：宽松版（去 `doi.org` 与 `doi:` 前缀、去尾部标点、不校验、不解码）
  - `src/Services/Ingestion/IngestionRepository.ts:93`：`sameDoi` 只做 `COLLATE NOCASE` 相等，不规范化
  - 就地手写 `.replace(/^https?:\/\/doi\.org\//i,"")`：`Providers/Search/OpenAlex.ts:153,256`、`Services/Library/References.ts:33,134`、`Services/Library/PaperRepository.ts:389`、`Services/Online/SearchDispatch.ts:360`
  - 就地 `.toLowerCase()` 做键：`SearchDispatch.ts:403`（`dedup`）、`Services/Online/IncompleteCandidates.ts`、`CoCitation.ts`、`DeepResearch/CandidateCache.ts:8`、`Lib/Paper/WorkIdentity.ts:99`
- 证据：
```ts
// Zotero/Import.ts:204 与 Sync.ts:160：原样落库
doi: itemData.DOI !== "" ? itemData.DOI : undefined,
// IngestionWriter.ts:38
doi: workRow.doi,        // 写 works.doi 前没有任何规范化
// PaperRepository.ts:389
const cleanDoi = work.doi.replace(/^https?:\/\/doi\.org\//i, "");   // 不处理 dx.doi.org、"doi:"
```
- 分析：这是三套规则并存。
  - 严格版拒绝 `https://dx.doi.org/...` 以外的主机，宽松版则把任意字符串去前缀后接受。两者对同一输入给出不同结果。
  - 我没有找到写 `works.doi` 前的规范化。Zotero 条目的 DOI 字段可带 `https://doi.org/` 或 `doi:` 前缀，会原样进库。
  - 后续在线检索以裸 DOI 命中同一篇论文时，`sameDoi` 的 NOCASE 相等比较失配。去重退化为标题指纹（`findExistingWork` 的第二分支），指纹不一致时就产生重复 work。
  - `getWorkS2Id`（`PaperRepository.ts:389`）对这类值构造出 `DOI:doi:10.…` 之类的非法 S2 ID，S2 请求失败后被降级吞掉。
  - 具体触发需要「DOI 带前缀的 Zotero 条目」加「标题指纹不同」，概率偏低，但三套规则已经分叉。
- 建议：合并为一个函数（建议放 `Lib/Paper/DoiIdentity.ts`，在其上加一个宽松变体选项），所有入口（Zotero 导入与同步、浏览器连接器、各 provider 的 normalize）在写库前统一调用。就地手写的 `.replace` 全部改调该函数。
- 置信度：中（分叉本身已核实；重复入库的触发需要实际样本，未复现）。

### [X2-05] P2 · D（原则 5/20）· 在线候选与本地候选各有一份元数据过滤，同一个 `QueryFilters` 语义已分叉

- 位置：`src/Services/Online/SearchDispatch.ts:396-509`（`applyMetadataFilters`，约 445 行起）对比 `src/Services/Query/RetrievalFilters.ts:89-150`（`applyFiltersWithMeta`）
- 证据（同一过滤字段，两边的处理）：

| 过滤字段 | 在线 `SearchDispatch.ts` | 本地 `RetrievalFilters.ts` |
| --- | --- | --- |
| `minSourceQuality` | `p.quality !== undefined` 时才比较，未知质量放行（:471） | `work.sourceQuality === null` 直接排除（:118） |
| `minImpactFactor` | `quality === undefined` 排除；IF 为 null 时降级用 tier（:479-488） | 期刊不在质量表则放行；已知期刊且 IF 为 null 则排除（:137-148） |
| `maxSciQuartile` | 无 quartile 时降级用 tier | 无 quartile 时放行 |

  `includeTypes`、`excludeTypes`、`languages` 三个 Set 的构造代码逐字重复。
- 分析：两处注释各自声明了政策（在线「provider 确无数据则排除」，本地「lenient policy」）。同一个用户过滤条件，对本地候选与在线候选的含义不同。对「已知期刊但 IF 为 null」这类情形，两边的结论相反。混合模式下两类候选同时出现，用户无法从结果判断为什么同一类论文被收或被排。若这是有意的政策差异，就应只在一处声明；若不是，则是两份副本分叉。
- 建议：先与用户确认语义。确认后，把过滤规则抽到 `Lib/Query/MetadataFilter.ts`，以「已知值断言」为输入，在线与本地各自提供取数适配器，过滤逻辑只留一份。
- 置信度：中（分叉已核实，两边的注释都像有意为之，需要用户确认政策）。

### [X2-06] P2 · C/D（原则 5，provider 规则）· 引文方向的 `getPaperCitations` 写死三个 provider，绕过设置与注册表

- 位置：`src/Services/Library/References.ts:36-56`
- 证据：
```ts
const apiKey = searchProviderConfig("semantic_scholar")?.apiKey;
const providers = [
  { source: "semantic_scholar", enabled: s2Id != null, fetch: … getS2Citations(…, apiKey, signal) },
  { source: "openalex",         enabled: doi != null,  fetch: … getOpenAlexCitations(…, openAlexApiKey()) },
  { source: "opencitations",    enabled: doi != null,  fetch: … getOpenCitationsCitations(…) },
];
```
  同文件的 `getPaperReferences` 则走 `referenceSources()`（`Services/Online/ReferenceSources.ts:14`：按设置里 `referenceProviders` 的 `enabled` 过滤，经 `getReferenceProvider` 取适配器，并把同名 search provider 的 key、代理、超时传入）。
- 分析：「按设置驱动、经注册表取适配器」的做法只实现了引用方向，引文方向按名字写死。后果：
  - 用户在设置里关掉 OpenAlex 或 S2，引文查询仍会请求它们。
  - 用户配的代理与超时被忽略。
  - 新增 provider 要同时改两处。
  
  `Providers/CLAUDE.md` 要求「消费方获取特定服务配置须经由 `searchProviderConfig(name)` 或对应客户端，不自行遍历查找」，这里直接调用客户端函数且忽略 `enabled`。
- 建议：给 `ReferenceAdapter` 增加 `paperCitations`（与 `paperReferences` 对称），`getPaperCitations` 改走 `referenceSources()`。`OpenCitations` 若需要保留，也作为一个注册的 reference provider。
- 置信度：高（代码对照已核实；是否「有意只做引文方向写死」未在 docs 里找到记录）。

### [X2-07] P2 · C（编排层直接 `db.*`；原则 4）· 5 个编排层或路由文件直接访问数据库，`library_works` 写入有 9 处内联副本

- 位置与证据：
  - `Services/Ingestion/AcquisitionPipeline.ts:11-12,154`：`db.insert(libraryWorks)...`
  - `Services/Ingestion/ReindexPipeline.ts:1-2,52-65,92-115,363-375`：读写 `settings.reindexCheckpoint`，预编译 `sqlite.prepare(... retrieval_views ...)`，并在 `sqlite.transaction` 里 `db.update(settings)` 完成切换
  - `Services/Ingestion/Ingestion.ts:1-2` 及 71、98、174、240、313、325、360、415、444、470、473 等 12 处
  - `Services/Ingestion/Reextraction.ts:1-2,111,187`
  - `Routes/Media.ts:5-7,52`：路由里 `db.select().from(media)`
  - `library_works` 内联插入：`AcquisitionPipeline.ts:154`、`Ingestion.ts:174,240,360,415,444`、`MetadataOnly.ts:42,77`、`IngestionWriter.ts:106`，而 `Services/Library/Libraries.ts:121 addPaperToLibrary` 已有带校验的版本
- 分析：架构文档规定「编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，经 `Services/*/*Repository.ts`」。`QueryExecutor` 与 `OnlineSearch` 本身是干净的，但 `AcquisitionPipeline`、`ReindexPipeline`、`Ingestion`、`Reextraction` 没有跟上。`Services/Query/` 下 `LocalRetrieval.ts:216`、`RetrievalScope.ts`、`RetrievalFilters.ts`、`EvidenceBuilder.ts`、`EvidenceQuality.ts`、`TableEvidence.ts`、`Services/Online/JournalQuality.ts` 也各自带查询，但它们更像仓储或检索原语，这里不一并列为违规。
  - 后果：库标签的写入语义散在 9 处，修改（比如加审计或事件）要逐处同步。
  - 后果：`Ingestion.ts` 的 12 处 `db.*` 使入库核心无法在没有真实 SQLite 的情况下做隔离验证。
- 建议：
  - 在 `IngestionRepository.ts` 增加 `tagWorkIntoLibrary(libraryId, workId)`，替换 8 处内联（`IngestionWriter` 的事务内版本接收 `tx`）。
  - 把 `ReindexPipeline` 的检查点与切换读写抽到 `Services/Ingestion/ReindexRepository.ts`。
  - `Routes/Media.ts` 的查询移到 `Services/Library/` 下的媒体仓储。
- 置信度：高。

### [X2-08] P2 · C（依赖方向）· `DB/Seed.ts` 反向 import `Services`

- 位置：`src/DB/Seed.ts:12,14,16`
- 证据：
```ts
import { cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import { maintainWorksAtStartup } from "@/Services/Ingestion/WorkMaintenance";
import { pruneFinishedCheckpoints } from "@/Services/Query/DeepResearch/RunEvidenceRepository";
```
- 分析：`DB/` 位于 `Services/` 之下（`Services/**` 大量 import `@/DB/Client`、`@/DB/Schema`）。`Seed.ts` 的 `initializeDatabase()` 既建表又做业务维护（清向量、清孤儿 work、清 DR 检查点），把 `DB` 层拉到依赖 `Services`。目前没有文件级循环（我跑了 Tarjan 强连通分量，值依赖里只有 X2-14 一处 2 点环），但 `EmbeddingWriter`/`WorkMaintenance` 若将来 import `DB/Seed` 就会成环。
- 建议：`initializeDatabase()` 只留建表、FTS、种子与设置校验。把「维护」（`maintainWorksAtStartup`、`pruneDrCheckpoints`、`ensureCrossStoreConsistency` 里依赖 `cleanupLanceDbForWorks` 的部分）移到 `Server.ts` 启动序列，或集中到 `Services/Ingestion/WorkMaintenance.ts` 提供一个 `runStartupMaintenance()`，由 `Server.ts` 调用。
- 置信度：高。

### [X2-09] P2 · C/D（原则 5/12/13）· LLM 的 JSON 解析流程有至少 9 份各写一遍的副本，围栏剥离正则 5 份，处理方式不一致

- 位置：
  - `Providers/LLM/Types.ts:14`
  - `Services/Query/QueryPlanner.ts:72-80`
  - `Services/Query/EvidenceRationale.ts:148`
  - `Services/Query/FollowUp/FollowUpExecutor.ts:223`
  - `Services/Query/DeepResearch/Tools.ts:107,514`
  - `Coordinator.ts:144-157`
  - `Redecompose.ts:75`
  - `WriterBoxes.ts:36-43,53`
  - `WriterOutline.ts:37-47,136`
  - `WriterReview.ts:405-421`
- 证据：
  - 围栏剥离正则 5 种写法：`Redecompose.ts:127`、`EvidenceRationale.ts:148`、`WriterBoxes.ts:38`、`WriterOutline.ts:39`、`WriterReview.ts:407`。
  - `WriterReview.ts:413,415`：
```ts
const parsed = JSON.parse(candidate) as unknown;
if (parsed != null && typeof parsed === "object" && !Array.isArray(parsed)) {
  return readRevisionPlan(parsed as Record<string, unknown>);   // 命中禁止模式
}
```
  - 同一函数没有 `jsonrepair`，`catch` 里只有注释「Ignore unparseable candidate」。
  - 我用 `jsonrepair` 实测：`"Here is my decomposition:\n{...}"` 经 `jsonrepair` 变成数组 `["Here is…", {...}]`，不是对象。
- 分析：
  - `Coordinator.ts:144` 的兜底分支用 `stripMarkdownFences` 只去围栏行，不处理前导说明文字。模型带前缀说明时，`decompositionResultSchema.safeParse` 拿到的是数组而失败，直接落到「Decomposition parse failed, using single sub-question」（:160-166），整个 DR 退化为单子问题。这条分支只在 todo 里没提交工具调用时才走，概率较低，所以置信度中。
  - `WriterBoxes` 与 `WriterOutline` 的 `extractJsonObject` 用大括号截取，能处理前缀。同一类输入，处理能力因文件而异。
  - 违反 CLAUDE.md 的约定「LLM 输出：`jsonrepair` → `JSON.parse` → lenient schema → 业务 schema」，并且 `as Record<string, unknown>` 在禁止模式清单里。
- 建议：在 `Lib/Models/` 新增 `LlmJson.ts`，提供 `parseLlmJson(text, schema)`：围栏提取、花括号截取、`jsonrepair`、必须得到对象或数组、lenient 解析。所有调用方改用它；工具参数的 `parseToolArgs` 与 `sanitizeLlmArgs` + `parseLlmArgs` 沿用 `Lib/Models/LlmToolArgs.ts`，不重复。
- 置信度：高（副本与分叉）；中（Coordinator 退化的触发频率）。

### [X2-10] P2 · C · 9 个文件超过 600 行

- 位置（行数）：`Services/Query/DeepResearch/WriterReview.ts` 1127；`Services/Query/QueryExecutor.ts` 922；`Lib/Mcp/Setup.ts` 834；`Providers/OCR/LocalExtractor.ts` 829；`Services/Query/DeepResearch/AgentLoop.ts` 800；`Types/DeepResearch.ts` 678；`Routes/Papers.ts` 647；`Lib/Pipeline/Tracer.ts` 626；`Routes/Queries.ts` 607
- 分析：规则「单文件不超过 600 行，单一职责」。我在 `docs/plans/shelved.md`、`abandoned.md`、`CLAUDE.md` 里没有找到对这些文件的豁免记录。`WriterReview.ts` 与 `QueryExecutor.ts` 是最大的两个，各自混合了多个阶段。
- 建议：优先拆 `WriterReview.ts`（按 `tryExtractPlanJsonFromText`、规划、章节修订三段）与 `QueryExecutor.ts`；其余轻微超限可以在下一次触碰时一并拆。
- 置信度：高（行数用 `wc -l` 核实）。

### [X2-11] P2 · C（原则 4）· `SearchDispatch.ts` 是纯函数与类型再导出的集散地，8 个文件经它取 `NormalizedPaper`

- 位置：`src/Services/Online/SearchDispatch.ts`（582 行），其中纯函数 `dedup`（:396）、`mergeProvenance`、`abstractRank`、`fillMissing`、`fillFromLookup`（:344）、`annotateProvenance`（:275）、`applyMetadataFilters`；再导出 `:18`
- 证据：
```ts
export { normalizeS2Paper };
export type { NormalizedPaper };
```
  `import … NormalizedPaper … from "@/Services/Online/SearchDispatch"` 的文件有 `CandidateRanking.ts`、`CandidateStore.ts`、`OnlineSearch.ts`、`IngestPapers.ts`（在 `Services/Ingestion` 下）、`SearchProvenance.ts`。`normalizeS2Paper` 另外还有 5 个调用方直接从 `Providers/Clients/SemanticScholar` 取。
- 分析：
  - `dedup`、`mergeProvenance`、`fillFromLookup` 无 I/O，复用度高（`CandidateSearch`、`IncompleteCandidates`、`CoCitation`、`CoCitedRecall` 都 import），按「纯函数属于 `Lib/`」应放进 `Lib/Paper/` 一类目录。
  - `NormalizedPaper` 的权威位置是 `Types/Retrieval.ts`，从 Service 文件再导出使 `Services/Ingestion/IngestPapers.ts` 依赖 `Services/Online/SearchDispatch`（后者再依赖 `JournalQuality`、Providers 注册表），依赖面大于必要。
  - `SearchDispatch` 还要承担 provider 扇出、探针（`probeSearchProvider`）、S2 批量补全，职责偏多。
- 建议：把纯函数迁到 `Lib/Paper/CandidateMerge.ts`（`dedup`、`mergeProvenance`、`fillFromLookup`）和 `Lib/Query/`（过滤，见 X2-05）。删除再导出，调用方直接 `import … from "@/Types/Retrieval"` 与 `@/Providers/Clients/SemanticScholar`。
- 置信度：高。

### [X2-12] P3 · C（依赖方向）· `Lib` 与 `Providers` 为了拿 `DATA_DIR` 而 import `DB/Client`，使 import 带来打开 SQLite 的副作用

- 位置：`Lib/Pipeline/Tracer.ts:4`、`Lib/Models/ModelCapabilities.ts:18`、`Providers/OCR/GlmOcr.ts:12`、`PaddleOCR.ts:18`、`MinerU.ts:10`
- 证据：`DB/Client.ts:13` 的 `DATA_DIR = resolveDataDir()`，模块加载时就执行 `createSqliteDb()`（`:34`，建目录、打开数据库、设 PRAGMA）。我的依赖脚本验证：`Lib/ProviderRouting/ProviderRegistry.ts → Providers/OCR/PaddleOCR.ts → DB/Client.ts` 是一条可达路径。
- 分析：同样需要数据目录的 `Providers/OCR/LocalExtractor.ts:643,680`、`Services/Ingestion/Ingestion.ts:490` 用的是 `resolveDataDir()`（`Lib/Paths.ts`），两种写法并存，值相同。结果是 import 注册表就会打开 `app.db`（CLI、脚本、测试里的任何一次 import），三个在线 OCR provider 也与 SQLite 耦合。`deriveMediaDir` 在 `GlmOcr.ts:217`、`PaddleOCR.ts:233` 里是逐字相同的两份。
- 建议：这 5 处统一用 `resolveDataDir()`，把 `deriveMediaDir` 提到 `Providers/OCR/` 共用文件（或 `Lib/Paths.ts` 里的 `mediaDirFor(name)`）。
- 置信度：高。

### [X2-13] P3 · C（依赖方向）· `Lib/ProviderRouting/ProviderRegistry.ts` 向上 import 全部 Providers，同时有 2 个 Provider 反向 import 它

- 位置：`ProviderRegistry.ts:19-93,120,247-249`；`Providers/FullText/FullTextExtractor.ts:11`；`Providers/Domain/Databases.ts:14`
- 分析：注册表放在 `Lib/` 是 CLAUDE.md 的既定设计，所以 `Lib → Providers` 这一条算有意例外，不报违规。要记录的是它的副作用：
  - 注册表 import 了每个 provider，而 `FullTextExtractor`、`Databases` 又 import 注册表。目前没有文件级环，因为注册表 import 的是 `ApiExtractor`、`Domain/Jrct` 等具体文件，而不是 `FullTextExtractor`、`Databases`。
  - 这是靠文件划分维持的，没有守卫。有人让 `ApiExtractor` 或某个 Domain 文件 import `FullTextExtractor`/`Databases` 时就会形成环。
  - `FullTextExtractor`（Providers）直接取注册表，与 `Providers/CLAUDE.md`「跨类别能力经由注册表注入」的方向一致，不需改。
- 建议：在 `docs/architecture.md` 的依赖方向一节写明「`ProviderRouting` 是 `Lib` 内唯一允许向上 import `Providers` 的目录」，并考虑把它移到 `Providers/` 之上（如 `src/Registry/`）。只记录，不要求立即改。
- 置信度：中。

### [X2-14] P3 · C · `Services/Settings.ts` 与 `Services/ProviderInstances.ts` 互相 import（文件级环）

- 位置：`Settings.ts:24`（`import { invalidateProviders }`）、`ProviderInstances.ts:3`（`import { getSettings }`）
- 证据：我的强连通分量脚本在全部值依赖中只找到这一个环。
- 分析：目前没出问题，因为双方只在函数体里互相调用，没有顶层求值。此环由 `invalidateProviders()` 引起。`Settings.ts` 里有 6 处调用，`Routes/Settings.ts:296` 与 `ReindexPipeline.ts` 也调用。
- 建议：让 `ProviderInstances.ts` 不依赖 `Settings`（由 `getEmbeddingProvider(config)` 取参，或缓存键含配置哈希，则 `invalidateProviders` 也可省去）。
- 置信度：高。

### [X2-15] P3 · C · `Types/` 反向 import `Lib/`（5 个文件）

- 位置：`Types/Settings.ts:3`（`BadRequestError`）、`Types/Retrieval.ts:2`（`PAPER_TYPES`，值导入）、`Types/Query.ts:2`、`Types/FollowUp.ts:2`（`collapseRepeatedPaste`）、`Types/DeepResearch.ts:13`（`MAX_BOXES_PER_REPORT`）
- 分析：`Types/` 是前端共用（`frontend/vite.config.ts:42` 把 `@/Types` 指向 `src/Types`）。前端当前只对 `Types/Retrieval` 做 `import type`（`SourceInspector.tsx:11`、`Lib/SectionKind.ts:1`），所以 `PAPER_TYPES` 不会被打进前端。一旦前端对 `Types/Retrieval`、`Types/Query`、`Types/FollowUp` 做值导入（它们有的已被其他前端文件按值取其他导出），就会拖进 `Lib/Paper`、`Lib/Query`，其中 `Lib/Query/InputNormalize` 无外部依赖，影响有限；`Lib/Errors/ApiError` 依赖 `hono` 类型。
- 建议：把 `PAPER_TYPES`、`collapseRepeatedPaste`、`MAX_BOXES_PER_REPORT` 这类被 schema 需要的常量与纯函数放进 `Types/` 内的叶子文件，`Lib/` 反过来引用 `Types/`。
- 置信度：中。

### [X2-16] P3 · C/D（原则 5，provider 名字特判）· `Services/Ingestion/OCR.ts` 对 `local_docling` 做名字分支，并可能与适配器重复上报 Sentry

- 位置：`src/Services/Ingestion/OCR.ts:226-243`
- 证据：
```ts
if (config.provider === "local_docling" && error != null) {
  … sentryEventId = captureError(error, { area: "native:local_docling", tags: { ocr_provider: "local_docling", … } });
}
```
  对照 `Providers/OCR/LocalExtractorThread.ts:99-118` 的 `reportExtractorThreadFailure`，在 watchdog 超时、线程退出时调用 `captureError(err, { area: "native:local_extractor_thread" … })`，随后 `failAll(worker, err)` 把同一错误拒绝给所有待处理任务，最终又进入 `recordOcr`。
- 分析：`Providers/CLAUDE.md` 的例外只有 `browser_extension` 和三个工厂。这里按名字分支，新增本地 OCR provider 得不到同样的上报。另外：线程级错误经过两条路径各上报一次，Sentry 里同一次故障会出两条事件（区域不同）。第二点依赖 `failAll` 把同一个 `err` 传给 `parse()` 的调用者，我没有跑过，所以置信度只有中。
- 建议：让适配器声明 `reportsNativeErrors: true` 一类的能力位，或把上报全部放进适配器内部，`OCR.ts` 只记录通用指标。
- 置信度：中。

### [X2-17] P3 · C（`Providers/CLAUDE.md`：客户端置于 `Clients/`）· 外部服务客户端函数留在 provider 文件里，被 Services 直接 import

- 位置：
  - `Providers/Search/OpenAlex.ts` 导出 `getOpenAlexWorkByDoi`、`getOpenAlexWorksByDois`、`getOpenAlexReferences`、`getOpenAlexWorksByIds`、`getOpenAlexReferencedWorks`、`getOpenAlexCitations`、`OPENALEX_DOIS_PER_BATCH`，被 `Services/Ingestion/LocalMetadata.ts:3`、`Services/Library/References.ts:6`、`Services/Online/IncompleteCandidates.ts:2` import。
  - 类似的：`Search/OpenCitations.ts`（`References.ts:8`）、`Search/SemanticScholarInternal.ts`（`IncompleteCandidates.ts:4`）。
  - `Providers/Clients/DrugsFda.ts:4` import `Providers/Domain/DatabaseShared`（客户端依赖更上层的类别）。
  - `Providers/Domain/DailyMed.ts`、`RxNorm.ts` 实为客户端，位于 `Domain/`，其中 `RxNorm` 被 `Services/Query/DeepResearch/DomainRequests.ts:3` 直接 import。
- 分析：`Providers/CLAUDE.md` 的规则是「外部服务客户端统一置于 `Clients/`，提供方文件仅保留适配逻辑」。目前 `Clients/OpenAlex.ts` 只放了限速闸门（`openAlexFetch`），OpenAlex 的真正 API 函数在 `Search/OpenAlex.ts`。后果是 Services 把 `Search/` 的 provider 文件当成客户端用，这个文件本身 317 行，越来越难维持「只保留适配」。
- 建议：把 OpenAlex 的 API 函数与 `OpenAlexWorkSchema` 移到 `Clients/OpenAlex.ts`（`normalizeOpenAlexWork` 留在适配器）；`databaseJson`/`databaseFetch` 移到 `Clients/` 或 `Lib/`，让 `Clients/DrugsFda.ts` 不再向上依赖。
- 置信度：中。

### [X2-18] P3 · D（原则 5）· `ingestPaperCore` 与 `ingestFromFullText` 各带约 70 行相同的并发去重与写库代码

- 位置：`src/Services/Ingestion/Ingestion.ts:49-250` 与 `:297-425`
- 证据：两个函数里相同的片段：`activeHashes` 并发去重分支（`:94-114` 与 `:316-336`）、`Promise.withResolvers` 与 `finally` 释放、`writeProjectedToSqlite` 的 30 多字段映射（`:200-231` 与 `:376-405`）、`pendingLibraries` 冲刷。我用 diff 对比过映射段，只有 `fileLocation`、`title`、`pdfUrl`、`abstract` 四处有意差异。
- 分析：当前没有行为分叉，所以只列 P3。新增一个 `IngestionMetadata` 字段时要改两处（#56 同一类型所有构造路径填满字段），已有 `Reextraction`（X2-01）漏改的先例。
- 建议：抽出 `ingestWithDedup(contentHash, fn)`（并发去重与 `finally`）和 `buildWorkRow(metadata, extras)`（字段映射），两条路径共用。
- 置信度：高。

### [X2-19] P3 · D（原则 5）· 小工具函数的并行副本

- 位置与证据：
  - `isCjkDominant`：`Providers/OCR/BlockLabels.ts:191`、`Providers/OCR/TextAssembler.ts:20`（逻辑相同，正则写法不同）
  - `stripCodeFences`：`Lib/Report/CalloutBoxes.ts:34`、`Lib/Report/Figures.ts:301`（逐字相同）
  - `escapeRegExp`：`Lib/Server/LogRedaction.ts:25`、`Lib/Telemetry/Sanitize.ts:30`
  - `sizeOf`：`Lib/LocalModels/Download.ts:479`、`Services/Ingestion/ContentStore.ts:294`
  - `deriveMediaDir`：`GlmOcr.ts:217`、`PaddleOCR.ts:233`（逐字相同），`MinerU.ts:297` 内联同样逻辑
  - `countWords`：`Lib/FullText/BodyPresence.ts:44`（`Intl.Segmenter`）与 `Lib/Report/Assembly.ts:403`（CJK 字符加空白切分）。同名异义，且 `Assembly.ts` 导出的那个在 `src/`、`scripts/`、`frontend/` 里没有任何调用方，是死导出。
  - `textOf`、`asArray`：`Providers/Search/ArXiv.ts:37,146` 与 `Providers/FullText/PublisherXml.ts:64,307`（跨 provider 不能互相 import，可放 `Lib/`）
- 分析：目前行为一致，只有 `countWords` 同名异义有误用风险。
- 建议：对应提到 `Lib/` 的各领域目录；删除 `Assembly.countWords`。
- 置信度：高。

### [X2-20] P3 · D（原则 8 的基础设施）· `AbortError` 的构造与判定散落在 40 多处

- 位置：构造（`err.name = "AbortError"`）：`Providers/LLM/{Anthropic,OpenAI,Gemini,index}.ts`、`Providers/Clients/EuropePmc.ts:254,271`、`OCR/{MinerU,LocalExtractor}.ts`、`PdfSource/SciHub.ts:150`、`Lib/Concurrency/{Retry,Semaphore}.ts`、`Services/Ingestion/DownloadDispatch.ts:38`，另有 `AbortError` 类（`PipelineContext.ts:11`）与 `StepCancelledError`（`BaseStep.ts:37`，name 也设成 `AbortError`）。判定（`err instanceof Error && err.name === "AbortError"`）：我用 grep 列出 40 多处，`UpdateCheck.ts:97` 另含 `TimeoutError`，`ProviderAttempt.ts:46` 有私有 `isAbort`。
- 分析：全部按 `name` 字符串约定工作，目前一致。缺少共享的 `isAbortError` / `makeAbortError`，所以像 X2-02 那样的漏接很难被统一检索发现，约定只能靠人记。
- 建议：在 `Lib/Concurrency/` 提供 `isAbortError(err)` 与 `abortError(label)`，逐步替换。
- 置信度：高。

### [X2-21] P3 · C/D · `Routes/Papers.ts` 在路由里直连 provider 客户端，并含两份相同的候选卡片映射

- 位置：`src/Routes/Papers.ts:51,185-187`（直接 import `Providers/Clients/SemanticScholar` 并调用 `getS2Recommendations`）；`:148-162` 与 `:191-206`（两个 handler 里同样的 `candidateId/inCorpus/doi/s2Id/title/authors/year/journal/citationCount/isOpenAccess/abstract` 映射，仅 `sources` 字段不同）
- 分析：Routes 应只做校验与转发，S2 推荐、候选缓存与语料匹配属于 Service 的编排。`Routes/Papers.ts` 647 行，已超 600（X2-10）。`similar` 路径的 S2 推荐在 12-08 被限定为「仅论文详情页交互接口」，因此保留是有意的，只是这里的实现位置不对。
- 建议：抽 `Services/Library/PaperSuggestions.ts`，导出 `similarPapers(paperId, limit)` 与共享的 `toCandidateCard(norm, candidateId, inCorpus)`。
- 置信度：高。

### [X2-22] P3 · C（原则 4）· 纯函数住在 Provider 或 Service 文件里

- 位置：
  - `Providers/FullText/Types.ts` 里的 `convertToContentRegions`（被 `Services/Ingestion/Ingestion.ts:10` 使用）
  - `Providers/OCR/MarkdownToRegions.ts` 的 `markdownToRegions`（被 `Ingestion.ts:11` 用于非 OCR 的结构化全文，同时被三个在线 OCR provider 用）
  - `Services/Query/DeepResearch/WriterHardChecks.ts`（197 行，只 import Types 与 Lib，无 I/O）
  - `Services/Query/DeepResearch/ReviewIssues.ts`
  - `Services/Query/DeepResearch/VerificationLedger.ts` 中的 `normalizeWhitespace`（被 `RoundPlanning.ts:15` import）
- 分析：违反「纯函数属于 `Lib/`，不住在编排层 Service 文件中」。提交 `02efd89a` 已经对 Writer 做过同类迁移（「move its pure parts to Lib/Report」），这些是漏网的。
- 建议：`convertToContentRegions`、`markdownToRegions` 迁到 `Lib/FullText/`；`WriterHardChecks`、`ReviewIssues` 的纯函数迁到 `Lib/Report/`。
- 置信度：中（没有逐个核对 `ReviewIssues.ts` 内的每个函数是否都无状态）。

### [X2-23] P3 · C（文档与规则不一致）· `Lib/Native/CrashReporting.ts` 在 `Lib/` 里加载原生插件

- 位置：`src/Lib/Native/CrashReporting.ts:20`（`import { loadDocext }`），由 `src/Server.ts:50`、`Providers/OCR/LocalExtractorThread.ts:33`、`Providers/Discourse/DiscourseThread.ts:20`、`Lib/Telemetry/SystemInfo.ts:7` 使用
- 分析：CLAUDE.md 与 `docs/architecture.md:51` 写明「native addon 只在 `Providers/OCR/` 与 `Providers/Discourse/` 内使用」。崩溃上报使用 docext 内的 sentry-native，由 `docs/plans/2026-11-29-telemetry-and-crash-reporting.md` 与 `2026-12-03-native-crash-local-unwind.md` 记录，所以是有意设计，只是核心规则文本没有更新。
- 建议：在 `docs/architecture.md` 第 51 行补一句例外：`Lib/Native/CrashReporting.ts` 在主线程加载 docext 以启动崩溃上报。
- 置信度：高（实现）；中（是否算问题，取决于是否要求规则文本同步）。

### [X2-24] P3 · C（置信度低）· 两个运行参数经环境变量读取，绕过 `getSettings()`

- 位置：`Providers/Domain/OpenFda.ts:126`（`CITEMINE_OPENFDA_API_KEY`）、`Providers/OCR/LocalExtractor.ts:126`（`CITEMINE_FORCE_CPU`）
- 分析：`docs/plans/2026-07-20-domain-database-integration-design.md:55` 记录了 openFDA 的环境变量设计，`Services/Settings.ts:479` 在诊断里对其做了脱敏，所以是已知的有意决定。但之后确立的「凭证只写在 provider schema 上」规则（`Providers/CLAUDE.md`）没有覆盖到 Domain provider。`CITEMINE_FORCE_CPU` 在 `docs/plans/2026-10-20-native-addon-audit.md:48` 曾被记为「文档承诺但源码中无消费点」，现已接上，属调试开关。
- 建议：不必改代码。在 `docs/architecture.md` 的配置一节列出这两个环境变量，避免之后被当成漏网。
- 置信度：低。

### [X2-25] P3 · D（原则 2）· `Ingestion.ts` 对 `EmbeddingWriter` 的透传再导出使同一函数有两个 import 路径

- 位置：`src/Services/Ingestion/Ingestion.ts:34`（`export { batchEmbedChunk, cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter"`）
- 分析：`IngestionPipeline.ts:2`、`IngestPapers.ts:6` 经 `Ingestion` 取 `cleanupLanceDbForWorks`；`EmbedFlusher.ts`、`ReindexPipeline.ts`、`Reextraction.ts`、`WorkMaintenance.ts`、`DB/Seed.ts` 直接取 `EmbeddingWriter`；`scripts/test-fulltext-e2e.ts:21` 经 `Ingestion` 取 `batchEmbedChunk`。改名或搬迁时需要检索两条路径。
- 建议：删除透传，所有调用方统一从 `EmbeddingWriter` 引用。
- 置信度：高。

## 已检查未发现问题的方面

- **依赖方向**：`Lib` 内只有 `ProviderRouting/ProviderRegistry.ts` import `Providers`（见 X2-13）。`Lib` 不 import `Services` 与 `Routes`。`Providers` 不 import `Services` 与 `Routes`。`Services` 不 import `Routes`。`Types` 与 `DB` 不 import `Routes` 与 `Providers`（`DB/Seed.ts` 的问题见 X2-08）。`src/**` 里没有 `../../` 跨目录相对 import。
- **值依赖的循环**：用 Tarjan 对 `src/` 全部非 `import type` 的值依赖做强连通分量，只有 X2-14 一个二点环。
- **provider 自包含**：`Providers/<类别>/` 之间没有互相 import，只有对 `Clients/` 与 `References/Types` 的合规依赖。`Domain/OpenFda`、`LabelApplicants`、`DailyMed`、`RxNorm` 的互相 import 都在 `Domain` 类别内（客户端放置问题见 X2-17）。
- **provider 名字特判**：除 `browser_extension`、三个工厂、`FullText/ApiExtractor.ts` 的穷举 switch 以及 `searchProviderConfig(name)` 的用法外，只在 X2-06、X2-16 找到。
- **动态 import**：`await import(` 全部在白名单内：`Entry.ts`、`CLI.ts`、`ServerStartup.ts`、`Lib/Native/Docext.ts`、`Logger.ts`（pino-roll）、`HtmlContentExtractor.ts`（defuddle）、`DaemonClient.ts`（`node:child_process`）。
- **原生插件加载点**：只经 `Lib/Native/Docext.ts`；使用点除 X2-23 外都在 `Providers/OCR`、`Providers/Discourse`。
- **编排层 `db.*`**：`QueryExecutor.ts`、`OnlineSearch.ts` 本身没有 `db.*`。
- **download + OCR + embed**：`parsePdf` 只有 `Ingestion.ts:131`（经 `IngestStep`）与 `Reextraction.ts:131` 调用，后者见 X2-01。`downloadPdf` 只在 `DownloadStep.ts`。
- **运行参数**：运行时代码读 JSON 配置文件的地方只有已记录的例外（`ModelCapabilities`、`resources/*` 资源）。
- **同一外部服务的多份客户端**：S2、Crossref、Europe PMC、OpenAlex 的 HTTP 入口各只有一份，OpenAlex 限速闸门统一在 `Clients/OpenAlex.ts`。
- **global `fetch`**：`DaemonClient.ts`、`Telemetry/*`、`Routes/Settings.ts:64` 里的原生 `fetch` 是对本地守护进程、遥测端点与用户配置 URL 的探测，不经过 provider 的 `http` 封装，符合预期。
