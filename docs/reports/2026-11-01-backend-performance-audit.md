# 后端性能审计（只读）

> 日期：2026-11-01。状态：17 条与函数内 zod schema 一项已于同日全部修复合并（四个 agent 分组，各自在正式库副本上先测后改并做等价对比；Zotero 导入 #7 随 Zotero 一批），构建并重启后快速验证；论文列表分页（审计起因）`ff83314`。结果摘要见文末「修复结果」。
> 方法：用户要求"派个新 agent 全面审计后端的性能问题，不实际测试，只读"。agent 只读代码、git 历史，对 `data/app.db` 做只读 SQL / `EXPLAIN QUERY PLAN`，不跑基准、不碰守护进程。耗时数字只来自 `data/traces/` 里 10-29 的两份已有 trace。"已确认"= 从入口到出口读完代码；"疑似"= 代码形态已确认，耗时或占比未测。
> 按 CLAUDE.md 教训 #44–#48，每条修之前先按"先量什么"一栏计时或 `--trace`。

## 数据规模（11-01 正式库）

works 2,348；library_works 3,254；libraries 57（DR 46，最大 169 篇）；evidence_objects 124,658；retrieval_views 121,913（平均每篇 55 段，最多 1,158）；queries 194（DR 100）；contexts 4,274；dr_events 70,653 行 / 235 MB；journal_quality_cache 7,099；LanceDB 2.5 GB（4096 维 float32）。

## 起因（已修）

`GET /api/papers` 每页都把全部论文整理成完整元数据（摘要清洗、作者解析）再在 JS 里排序，只返回 50 篇：约 117 ms / 页，CLI 完整列表 47 页 11.4 s；作者解析每行新建一次 zod schema（35.6 ms → 提到模块顶层 1.1 ms）。修后每页 6–8 ms、关键词搜索 8 ms，1296 种组合结果前后一致（`ff83314`，CLI 每次取 200 篇见 `bba9bd7`）。

## 发现（按严重度）

| # | 严重 | 问题 | 位置 | 用户路径 | 根因方向 | 先量什么 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 高（已确认，耗时疑似） | 打开或重连 DR 运行页时同步回放全部事件，事件里按值复制了临床试验 / 说明书的原始记录。10-31 运行 `q-1793461179384-9otlae`：可见事件 1,534 条 9.85 MB，其中 55% 是复制进事件的试验 / 说明书快照，36% 是前端从不读的 `rawRecord`（单个试验快照 1.09 MB）。`queries.references` 1.98 MB 中 2 个试验占 1.78 MB；检查点 4.47 MB，每次运行写 18–27 个。`GET /:id` 取整行（含 references，DR 平均 768 KB、最大 3.4 MB），前端只用 `question`；`/stream?snapshot=1` 再解析一遍，整份快照一个 SSE 帧。全是同步 CPU，期间所有请求（含运行中 DR 的 SSE）都等 | `Routes/Queries.ts:241,262-264`；`Services/Query/Replay.ts:24,69-91`；`Lib/Pipeline/SSE.ts:58`；复制来源 `DeepResearch/Writer.ts:276-284,564-572,636`、`Providers/Domain/ClinicalTrials.ts:531-533`；前端 `Pages/DrPage.tsx:215-227`、`Lib/Sse/Stream.ts:35-40`（从不传 afterSeq） | 每次打开 DR 历史、每次断线重连（含运行中） | 领域记录存一份、按 id 引用；事件与 references 去掉 `rawRecord`（只留服务端供格式化与续跑）；`getQuery` 用窄查询；重连带 seq 增量回放 | 给 `buildQueryReplay` 与快照 `JSON.stringify` 计时，打开上述运行一次；同时 `monitorEventLoopDelay` 记事件循环最大延迟，对比去掉 rawRecord 前后 |
| 2 | 中（已确认） | 向量检索把 4096 维向量列一起带回：每条命中 16 KB，limit 50 约 800 KB 从原生层转到 JS 再过 zod，还要从数据文件随机取全精度向量；下游从不用 | `Services/Query/LocalRetrieval.ts:430-433`（无 `.select`），`:342-354` 注释 | 快搜每次 1+N 个改写（10-29 trace 每次 6 个 ann）、DR search_library（10-31 一次运行 179 次）、MCP search_library | 只 select 需要的标量列 | 同向量同过滤，带 / 不带 select 的 `toArray()` 耗时与字节，冷热各一次 |
| 3 | 中（已确认，占比疑似） | "全部库"被展开成显式论文 id 列表：每次向量检索读 3,254 行 library_works、拼约 92 KB 的 `workId IN (...)`，LanceDB 用 BTree 查 2,348 次得到几乎全表的掩码；全文侧对每条匹配做 57 个库的 IN 子查询；每次还 `tableNames()` + `openTable()`。代价随语料线性增长 | `LocalRetrieval.ts:68,111-113,401,430-431,277-280,332,424-429`；展开处 `Routes/Queries.ts:105,365`、`DeepResearch/Orchestrator.ts:453`、`FollowUp/FollowUpExecutor.ts:269`、`DeepResearch/Tools.ts:1001-1003` | 同 #2 | 范围为"全部"时不生成列表。真正要排除的只有等启动清理的孤儿论文（见 #8）：删论文时同时删其向量，"全部"即整表 | ann 拆子 span：work id 查询、过滤串长度、openTable、search |
| 4 | 中（已确认，占比疑似） | 期刊质量补全名义并发、实际串行（循环里先 acquire 再 await 解析，并发度为 1，每个期刊后再等 200 / 350 ms）；缓存 62.5% 已过 30 天 TTL，库内 863 个期刊中 471 个无有效缓存，过期后全部串行重查 | `Services/Online/JournalQuality.ts:50-59,62-71`；调用 `SearchDispatch.ts:124-131`；TTL `Types/Settings.ts:376` | 在线 / 混合快搜 enrich 步骤（10-29 trace 3.98 s / 5.45 s；这两次在线快搜 63.9 / 68.4 s，SLO 60 s） | 未命中的在同一信号量限速下真正并发；过期值先用、后台刷新 | enrich 拆 `s2_enrich` / `journal_quality` span，记未命中数 |
| 5 | 中（已确认，耗时疑似） | DR 每次 search_library / read_paper 都把整个已登记证据重跑身份合并，再对每条证据 × 每个试验 × 每篇关联文献跑 `isStudyLinkedPublication`（3 个正则 + matchAll）；这个判断只取决于"试验 × 文献"。每次 O(R × ΣP)，整次运行平方级（10-31：R=711，4 个试验 31 篇关联文献，每次约 2.2–3.1 万次判断，约 200 次调用） | `DeepResearch/Tools.ts:325-341,346-366`（被 `:438,:480,:547` 调用）；`DeepResearch/EvidenceIdentity.ts:311,420-452,454-477,479-485` | DR 研究阶段 | 关联文献过滤结果按试验与快照版本缓存一次；只给新证据和身份变化的分组重新标注 | 给 `preparePaperEvidenceForTool` 加 span（属性 R、试验数），跑一次 DR 看累计与单次最大 |
| 6 | 中（同步已确认，耗时疑似） | 本地 PDF 逐页渲染是同步原生调用：每页 MuPDF 2.0 倍渲染 RGB（A4 约 6 MB）加结构化文本，之后字形修复、ParaSplit、TextAssembler 也是同步 JS，全部挡在主线程 | `Providers/OCR/LocalExtractor.ts:379,386`；原生 `packages/docext/native/src/pdf_page.cpp:198`（只有 detectLayout 与表格检测是异步，`:472`） | 上传、Zotero 导入、在线快搜与 DR 入库（679 篇 pdf_ocr）；期间回答流、DR 流和其他请求都卡 | `extractPage` 改 AsyncWorker（同 detectLayout），或整段本地提取进 worker_threads | 上传一篇 12 页 PDF，同时 `monitorEventLoopDelay`，记每页 extractPage 毫秒 |
| 7 | 中低（已确认） | Zotero 导入先逐条串行复制完全部 PDF，才开始入库：违背第一原则 #7，N 条导入时第一篇入库要等 2N 次本地 HTTP 往返 | `Services/Zotero/Import.ts:150-200,215` | Zotero 导入 | 拿到一篇就推进入库管线；获取改为有上限的并发 | 导入 50 条的分类，记第一篇入库时间与总时长 |
| 8 | 低（已确认） | 每次守护进程启动 5 s 后全量比对 LanceDB 与 SQLite 的 12 万个 id 并 optimize；守护进程空闲 10 分钟退出，CLI / MCP / 桌面版频繁冷启动 | `DB/Seed.ts:30-36,217-244`；`Server.ts:89-100` | 每次启动 | 根因是 `deleteOrphanWorks`（`IngestionRepository.ts:223-235`）只删 SQLite 不删向量；删论文时按 workId 删向量后可去掉全量比对 | 给 ensureCrossStoreConsistency 各阶段计时 |
| 9 | 低（已确认） | 只看一个字段的地方调用最重的查询加载器（整行含 MB 级 references、contexts、media、论文元数据） | `Routes/FollowUps.ts:41-45`、`Routes/Queries.ts:348`、`Services/Query/Replay.ts:24`；加载器 `QueryRepository.ts:372-447` | 追问、重新生成、回放 | 改用 `getQueryStatus` 一类窄查询 | — |
| 10 | 低（已确认，EXPLAIN `SCAN contexts`） | `contexts.work_id` 是外键但无索引：每删一行 works，SET NULL 全表扫 contexts | `DB/Schema.ts:208` | 启动清孤儿（同步、在监听前）、入库失败回滚、删库 | 加索引（DB 规范 #10–#14） | — |
| 11 | 低（已确认，EXPLAIN） | DOI 用 `COLLATE NOCASE` 比较用不上唯一索引，走 `idx_works_embed_status` 扫 2,218 篇；`findIndexedWorkByDoi` 还取整行。83 篇 DOI 存成大写，而 `findExistingWork` 区分大小写，**去重结果不一致**（正确性问题） | `Services/Ingestion/IngestionRepository.ts:110,125,160` | 每次入库查重 | 写入时统一小写、比较用 `=`，或建 `doi COLLATE NOCASE` 索引 | — |
| 12 | 低（已确认） | DR ingest_papers 为查刚入库的几篇，把整个 DR 库映射一遍（与已修的论文列表同形态） | `DeepResearch/Tools.ts:787-806` | DR 每次 ingest（一次运行约 14 次） | 照 `Routes/Papers.ts:326-329` 用 `batchGetPaperMetadata` | — |
| 13 | 低（已确认） | 批量元数据接口给只需 quartile / hasLocalPdf / title 的调用方也清洗摘要（约 50 µs / 篇） | `Services/Library/PaperRepository.ts:204-220`；调用 `RetrievalResults.ts:14`、`EvidenceBuilder.ts:121`、`QueryRepository.ts:394`、`Writer.ts:628`、`FollowUpRepository.ts:67`、`FollowUpExecutor.ts:204`、`SectionInventory.ts:43` | 每次 search_library 等 | 窄投影或按需清洗 | — |
| 14 | 低（已确认） | read_paper 读出整篇全部分段（最长 1,158 段约 1 MB）再在 JS 里截 20 段 | `PaperRepository.ts:365-412`（被 `Routes/Papers.ts:378`、`DeepResearch/Tools.ts:953` 调用） | MCP / DR read_paper | 子查询 row_number + `BETWEEN … LIMIT` 在 SQL 里截 | — |
| 15 | 低（已确认） | DR 按 57 个库逐个 COUNT 再加总，提示词里写 3,254 篇，实际不同论文 2,348 篇（**数字偏差**，去重计数的 `getWorkCountForLibraries` 已存在）；get_paper_details 最多逐库查 57 次 | `DeepResearch/Orchestrator.ts:884`；`DeepResearch/Tools.ts:982-992` | DR 每次运行 | 用去重计数；论文全局唯一，查一次 | — |
| 16 | 低 | 只增不减的存储与内存：删论文不删 ocr-cache（2,756 项 487 MB，存储里只有 673 个 PDF）；引入 `replaceDrCheckpoint` 前 3 次运行残留过期检查点约 55 MB；`RegulatoryData.ts:9,28` 过期数据集常驻内存；`TaskRegistry.ts:64-70` 每任务保留 1,000 条事件（含 1–4 MB 的 DR 事件）5 分钟，而 stream 路由不用这个缓冲；`DrEventRepository.ts:8-9` 计数器从不删 | 见左 | — | 删论文时清 ocr-cache；不用的缓冲不保留 | — |
| 17 | 低（已确认） | PDF 与 media 响应无缓存头，PDF 每次整份读进内存 | `Routes/Papers.ts:224`、`Routes/Media.ts` | 打开 PDF / 图片 | 加缓存头、流式发送 | — |

## 函数内构造 zod schema（同日追加的检查）

用 TypeScript AST 扫 `src/`（`Types/` 无命中，`PaperRepository.ts` 已修）。

- **按行 / 按条运行、值得提到模块顶层**：`Services/Query/Evidence.ts:27`（`safeParseAuthors`，每条证据一次：`EvidenceBuilder.ts:58,295`、`QueryRepository.ts:429`，每请求约 1.5–3 ms）；`Lib/ZoteroItemScript.ts:43`（每导出一篇一次，远小于每篇的 Zotero HTTP 调用）。
- **每请求或每次网络响应一次（量可忽略）**：查询与检索（`QueryPlanner.ts:88,169`、`EvidenceQuality.ts:34`、`TableEvidence.ts:18`、`Library/References.ts:20,99`、`SemanticScholar.ts:184-185`、`OpenAlex.ts:45,71,93,98`、`OpenCitations.ts:18,31`、`PubMed.ts:152-153`）；其他 Provider（`Zotero/Client.ts:48,125`、`OaDirect.ts:56`）；`Providers/Domain/` 下各数据源；`Routes/BrowserConnector.ts:46,67-69,87`；启动一次的 `Server.ts:84,89-99`、`CLI/Domain.ts:32`、`DeepResearch/Tools.ts:69`。

## 检查过、未发现问题

- SQLite 查询计划（EXPLAIN 均走索引）：历史列表、按 query 取 contexts、dr_events 增量与按类型取最后一条、media、followups、库计数、语料概览、全文检索联表、段落序号窗口查询、Zotero key 查询。
- 批量插入都在 999 参数内；`db.transaction` 内无 await、无网络 I/O；`getSettings` 按操作调用；模型能力表、DOI 前缀表、英文词表只加载一次；日志与 trace 在 TRACE≠1 时是空操作；候选缓存、浏览器任务、TaskRegistry 有上限或清理；重建索引用键集分页；DR 上下文压缩只追加；LanceDB mergeInsert 每批 11–108 ms（`id` 列无标量索引，随表增长再关注）。
- 按要求跳过的已知项：在线快搜最终重排、回答耗时、reranker 30 s 超时长尾；首证据的 planner 与检索下限；DR 总时长；LanceDB 增量索引、升级、float16；`maybeRebuildIndex`（`EmbeddingWriter.ts:277-323`）属已搁置的 LanceDB 索引问题。
- 读得较浅：OCR 后处理各模块的内部算法、各 Provider 的 HTML / XML 解析只看了调用形态；#6 的同步主线程问题对它们同样适用。

## 修复结果（11-01）

| # | 改后 |
| --- | --- |
| 1 | 事件不再带 `rawRecord`（新运行回放 −33%，打开时守护进程阻塞 223 → 73 ms；已有运行不改存量，约 172 ms）；`GET /:id` 不读 references（18.6 ms / 1.88 MB → 0.6 ms / 26 KB）；断线重连带 `?after=` 增量（44 → 6 ms）|
| 2 / 3 | 向量检索只取用到的列（807 → 7 KB）；"全部库"不再展开 id 列表（annSearch 40–49 → 13–15 ms，localRetrieval 116 → 80 ms），删论文时一并删向量 |
| 4 | 期刊质量过期值先用、后台刷新，新期刊按各自限速并发（40 个期刊 14.4 → 2 s）|
| 5 | DR 证据身份合并增量化、试验关联每个试验算一次（一次运行 14.0 s → 81 ms）|
| 6 | 本地 PDF 提取移到 worker 线程（提取期间 `/health` 最慢 18 s / 88 ms → 7–45 ms）|
| 7 | Zotero 导入流式交给入库（首篇 0.43 s 开始入库，原来串行读取至少 2.4 s）|
| 8 | 启动比对 107–220 → 33 ms |
| 9 | 只读几个字段的路由改窄查询（8–19 ms → < 0.4 ms）|
| 10 / 11 | `idx_contexts_work`、`idx_works_doi_nocase`；DOI 去重不再因大小写不一致 |
| 12 / 13 / 14 | 入库后只查本次论文（4–5 → 0.3 ms）；摘要版元数据（50 篇 3.3 → 0.9 ms）；read_paper 在 SQL 里截范围（5.6 → 1.9 ms）|
| 15 | DR 提示词的篇数去重（3,272 → 2,355），get_paper_details 查一次 |
| 16 / 17 | 删论文同时删 OCR 缓存；任务注册表不再为查询保留事件缓冲；DR 计数器运行结束释放；PDF / 媒体流式发送带 ETag |
| F 后半 | OpenAlex、CORE 的改写词并发（CORE 13.5 → 5.3 s，不再超 10 s 截止）|

**11-02 补记（第 16 条的 OCR 缓存部分，用户：「入不入库都可以复用吧」）：** OCR 缓存以 PDF 内容哈希为键（`ContentStore.getOcrCache`），版本号对得上就能命中，与论文在不在库里无关。所以「删论文同时删 OCR 缓存」（`f9f941f1`）删掉了还能用的部分：论文移出后重新入库、入库失败后重试，只要 PDF 字节相同，本可以跳过提取。11-02 盘点 `data/ocr-cache`（487 MB，当前版本 20）：

| 部分 | 条目 | 大小 | 能否命中 |
| --- | --- | --- | --- |
| 当前版本，库里有论文 | 221 | 89 MB | 能 |
| 当前版本，库里没有论文（孤儿） | 64 | 30 MB | 能：同一份 PDF 再入库时 |
| 旧版本（json 1,093 条，库里有无论文都算）与旧版本图片目录 1,927 个 | — | 约 383 MB | 不能：版本不符一律重新提取 |

报告里「246 MB 孤儿缓存」中，真能复用的只有约 30 MB；其余是旧版本，库里有没有论文都用不上。

用户决定（11-02）：删论文时保留 OCR 缓存，启动时清理旧版本缓存。已实现：
- `removeContentFiles` 只删 PDF 与 `media/<hash>`，OCR 缓存留下。论文被删、入库失败后的清理都走这里。
- 启动维护（`maintainWorksAtStartup` → `ContentStore.pruneStaleOcrCache`）删掉版本不是当前版本的缓存，版本号从文件头 `{"version":N,` 读取。图片在 `<hash>/v<N>/` 下；论文还在库里时，旧版本的图片目录保留，因为开着图片时写入的证据会指向它们。
- 第一次清理时，还处理了最早几个版本的写法：带空格或 CRLF 缩进的文件头 103 个，直接放在 `<hash>/` 下的图片。清理完后用户决定（11-02）不再兼容这些老写法，以现有格式为主：代码只认现在的格式，认不出的文件当作过期删掉；缓存外层结构里旧的 `raw` 字段也删了。
- 第一次启动删了 2,914 项、381 MB，用时约 0.4 s；`data/ocr-cache` 从 487 MB 降到 119 MB，剩下的 285 个缓存文件全都能按当前版本读出。
- 核对时我用空集合调了一次清理，误删了库里论文名下 106 张早期版本的散放图片（3.2 MB）。删前已确认数据库所有文本列都没有指向 `ocr-cache` 的路径，所以没有证据受影响，但这些文件无法恢复。

待用户决定：已有 17 条 DR 运行的事件去掉 `rawRecord`（省 35.8 MB，属存量回填）；90 个期刊名永远查不到导致每次重查；Europe PMC 对每个改写词重复同一结构化查询；SEA 里 `import("@citemine/docext")` 按当前目录解析。

## 原定下一步（已完成）

用户决定修复顺序。建议：#1（高，DR 页打开与重连）→ #3 + #2（每次检索都付）→ #4（在线快搜超 SLO 的候选原因）→ #6（入库时卡住全部请求）；#11、#15 有正确性成分，可随手修。每条先按"先量什么"计时。MCP 黑盒测试 F 的第二部分（同一来源的多个改写词串行检索，每个等满超时）与 #4 同类，修前一并测量。
