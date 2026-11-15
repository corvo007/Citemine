# CiteMine 代码 Wiki

> 2026-10-26，基于 `f0cf571`（`main`，970 个提交，始于 2026-03-13）。行数是 git 跟踪文件的物理行（含空行与注释），统计方法见末节。设计原则与计划状态见 `CLAUDE.md`，HTTP 端点见 `docs/api-endpoints.md`。
> 2026-10-31 补记 10-27 起新增的桌面壳、Docker、构建入口、数据目录与前端运行流（§2、§3、§6、§7、§9）；行数统计仍是 10-26 的。

## 1. 规模

代码共 **510 个文件、93,786 行**（非空 86,850 行），不含 vendored 的 `stb_image*.h`（9,712 行）。另有 `docs/` 下 380 篇 Markdown、约 10 万行，与代码量相当。

| 区域 | 文件 | 行数 | 占比 | 内容 |
| --- | ---: | ---: | ---: | --- |
| `src/` | 306 | 57,530 | 61% | 后端：守护进程、CLI、MCP |
| `frontend/` | 114 | 16,813 | 18% | React 前端（其中 22 个测试文件 2,001 行） |
| `scripts/` | 40 | 12,650 | 13% | 构建、打包、E2E 与评测脚本 |
| `packages/docext/` | 28 | 4,578 | 5% | 本地 PDF 提取 native addon（C++ 2,416 + TS 1,633 + 脚本） |
| `extensions/` | 11 | 1,278 | 1% | CiteMine Connector 浏览器扩展 |
| `.github/` | 3 | 543 | <1% | CI：docext 构建 / 发布、SEA 打包 |
| 其他 | 8 | 394 | <1% | `docs/` 里的评测脚本、eslint / drizzle 配置、Claude Code hook |

按语言：TypeScript 75,922 · TSX 10,739 · C++ 2,416（含头文件）· JS/MJS 3,016 · Python 701（只在评测脚本里）· 其他 992（YAML、CSS、HTML、shell）。

## 2. 仓库地图

```
src/                后端（Node 22 + tsx，Hono + Drizzle + SQLite + LanceDB）
frontend/           前端（React 19 + Vite + Tailwind 4 + zustand）
packages/docext/    @citemine/docext：MuPDF + PP-DocLayoutV3 + TATR 的 C++ addon，独立发 npm
extensions/         citemine-connector：浏览器扩展，用用户的浏览器会话取出版商全文
desktop/            Electron 薄壳：只开窗口，执行自带 SEA 的 `serve --daemon --json`（不跑后端、不加载原生模块）
Dockerfile compose.yaml  单用户 Docker 分发（Linux amd64，端口只映射到本机）
scripts/            dev.mjs 开发总入口；build.mjs（--release）/ build-sea.mjs / package.mjs / package-runtime.mjs 打包；test-*.ts 端到端；glyph-* 字形修复评测
resources/          版面与表格模型（Git LFS）、DOI 前缀表、模型能力快照、英文词表
docs/               plans/ 计划 · research/ 调研 · reports/ 实测报告 · architecture-lessons.md 教训
data/               运行时数据（不入库）：SQLite、LanceDB、PDF、media、logs
dist/ dist-release/ dist-sea/ release*/  构建产物（不入库）：dist/ 是 MCP 运行的开发 bundle，dist-release/ 是便携包与 Docker 用的发行 bundle
```

## 3. 进程模型

一个产物 `dist/citemine.js`（或 SEA 单文件）按角色分发，入口 `src/Entry.ts`：

| 角色 | 触发 | 模块 | 说明 |
| --- | --- | --- | --- |
| 守护进程 | `CITEMINE_ROLE=daemon` | `Daemon.ts` → `Server.ts` | 唯一持有 DB 的进程。启动顺序：日志 → `initializeDatabase()` → `registerAllProviders()` → HTTP 监听 `127.0.0.1` |
| MCP | `citemine mcp` | `MCP.ts` + `MCP/` | stdio MCP 服务，22 个工具（11-01 拆出领域工具 `MCP/DomainTools.ts`、结果格式化 `MCP/Format.ts`、提示 `MCP/Prompts.ts`、`ok / fail` `MCP/Result.ts`）；`ensureDaemon()` 后经 HTTP 调守护进程 |
| CLI | 其他参数 | `CLI.ts` | commander 命令行，同样只是守护进程的 HTTP 客户端（`Lib/DaemonClient.ts`） |
| 开发 | `yarn dev` | `DevServer.ts` | watch 模式，不空闲退出 |
| 桌面壳 | `desktop/` | `desktop/src/main.ts` | Electron 只开窗口：经 SEA 的 `serve --daemon --json` 复用 / 替换 / 拉起守护进程；页面加载失败或系统唤醒后重连；退出壳不停守护进程 |

所以 CLI、MCP、前端都只和守护进程的 HTTP API 说话；业务逻辑只有一份，在 `Services/`。守护进程内有一条本地 PDF 提取 worker 线程（11-01）：原生插件只在这条线程里加载，主线程从不加载（`Providers/OCR/LocalExtractorThread.ts` 主线程侧、`LocalExtractorWorker.ts` 线程入口、`LocalExtractorProtocol.ts` 消息协议；构建产出 `dist/local-extractor-worker.js`，SEA 里作为 asset 嵌入），提取期间守护进程照常响应。线程在第一篇 PDF 前就加载模型（11-02）：在线 / 混合快搜、DR 开始时与 `ingestPapers` 下载时，`Services/Ingestion/OCR.ts` 的 `prewarmOcr()` 让将要解析的 OCR 提供方预热（本地提取的 `prewarm` 向线程发 `warm`）。另有一条句子打标线程（11-14，`Providers/Discourse/DiscourseThread.ts` 主线程侧、`DiscourseWorker.ts` 线程入口、`DiscourseInference.ts` 加载与推理；构建产出 `dist/discourse-worker.js`，SEA 里同样作为 asset 嵌入），只在装了语篇模型且有论文待打标时启动。两条线程各带一份 ONNX Runtime，启动前由 `Lib/OnnxRuntime.ts` 关掉运行时自带的遥测。守护进程托管 `dist/resources/frontend` 的前端静态文件（`Lib/Frontend.ts`）。

数据目录只由 `Lib/Paths.ts` 的 `resolveDataDir()` 决定：`CITEMINE_DATA_DIR` → 发行构建（`__CITEMINE_RELEASE__`：便携包 / Docker / SEA / 桌面版）用系统应用目录 → 开发（tsx 与仓库 `dist/`，含 MCP）用仓库 `data/`。版本号只来自根 `package.json`；SEA 另有可执行文件哈希作 build id，只在两个发行版之间替换旧守护进程（`Lib/Version.ts`）。空闲退出由 `Lib/IdleClock.ts` 判断，系统睡眠不算空闲。

## 4. 后端模块（`src/`，57,530 行）

依赖方向 `@citemine/docext ← Lib ← Providers ← Services ← Routes`，严禁反向（`CLAUDE.md`「依赖方向」）。

| 模块 | 文件 | 行数 | 职责 |
| --- | ---: | ---: | --- |
| `Services/` | 81 | 23,044 | 业务编排 |
| `Providers/` | 105 | 15,880 | 外部系统适配器 |
| `Lib/` | 82 | 8,010 | 纯函数与基础设施 |
| `Types/` | 15 | 3,751 | Zod schema（唯一类型来源） |
| `Routes/` | 11 | 2,458 | Hono 路由，`/api/*` |
| `CLI.ts` + `CLI/` | 3 | 1,834 | 命令行（`CLI/Domain.ts` 领域数据库命令，`CLI/DrEvents.ts` DR 事件的一行摘要） |
| `DB/` | 4 | 706 | Drizzle schema（唯一的表定义）、由它生成的建表 SQL（`SchemaSql.ts`）、启动初始化、连接 |
| `MCP.ts` + `MCP/` | 5 | 1,129 | MCP 工具（`MCP.ts` 578 行） |
| 入口（Server / App / Entry 等） | 6 | 593 | 进程生命周期、中间件、错误映射 |

### 4.1 Services（23,044 行）

| 子模块 | 文件 | 行数 | 内容 |
| --- | ---: | ---: | --- |
| `Query/DeepResearch/` | 25 | 10,298 | DR 全流程，见 §5.3 |
| `Query/`（快搜） | 17 | 3,332 | `QueryExecutor` 编排；`QueryPlanner` + `PlannerPrompt`；`LocalRetrieval`（FTS + ANN）；`RRF` / `CandidateFusion` 融合；`Reranker`；`EvidenceBuilder` / `EvidenceQuality`；`AnswerPrompt`；`QueryRepository`；`QueryTitle` |
| `Query/FollowUp/` | 4 | 649 | 结果页追问：库工具 + 试验 / FDA / 数据库工具，线程编号（`FollowUpNumbering`），报告记录按原号恢复 |
| `Ingestion/` | 19 | 4,431 | 获取 → 提取 → 入库 → 向量，见 §5.2；另有 `Reextraction` / `ReindexPipeline` 存量重处理 |
| `Library/` | 5 | 1,703 | `Operations`（搜索候选、排序、入库、加入库）、`PaperRepository`、`References`、`Management` |
| `Online/` | 5 | 1,346 | `OnlineSearch` 在线快搜编排、`SearchDispatch` 多源搜索、`PdfSourceDispatch`、`JournalQuality`（JCR / 分区） |
| `Discourse/` | 6 | 708 | 句子功能标签的后台打标：`DiscourseTagger`（调度；`works.discourse_status` 就是队列，快搜期间暂停）、`DiscourseThread` / `DiscourseWorker` / `DiscourseProtocol`（打标线程：Tokenizers.js 分词 + onnxruntime-node 推理）、`DiscourseModel`（模型目录与 `manifest.json`）、`DiscourseRepository`。输入构造是纯函数，在 `Lib/Discourse/` |
| `BrowserConnector/` | 3 | 409 | 与浏览器扩展的配对、任务队列、HTML 导入 |
| `Zotero/` | 5 | 659 | 按用户动作分：`Connection`（连接状态、集合）、`Import`（选原版 PDF、复制、入库、写回 key，同步复用；停止时保留计数、删掉未入库的复制件）、`Sync`（游标按实例 + 集合）、`Export`（Debug Bridge 写入）；`index` 只导出这些入口。纯函数在 `Lib/ZoteroItems`（条目类型、元数据映射、选 PDF）、`Lib/ZoteroItemScript`（写入脚本）、`Lib/ZoteroPaths` |
| 顶层文件 | 3 | 616 | `Settings`、`Preflight`、`ProviderInstances` |

### 4.2 Providers（15,880 行）

所有 provider 经 `Lib/ProviderRegistry.ts` 注册与获取，不做 switch dispatch。

| 子模块 | 文件 | 行数 | 内容 |
| --- | ---: | ---: | --- |
| `OCR/` | 23 | 5,384 | `LocalExtractor` 调 docext；`TableStructure` / `TableBandRepair` / `TableContinuation` 表格；`ParaSplit` / `TextAssembler` / `ReadingOrder` 段落与阅读顺序（移植自 MinerU；跨栏 / 跨页 / 跨浮动体的段落接续 `mergeContinuations` 为 11-02 自加）；`MinerU` / `PaddleOCR`（AI Studio jobs 接口，PaddleOCR-VL-1.6，11-10 起）/ `GlmOcr` 远程 OCR；`LayoutLabels` 是本地与远程共用的「按版面标签删非证据」规则 |
| `Domain/` | 22 | 3,727 | 领域数据库：ClinicalTrials.gov、openFDA、DailyMed、Drugs@FDA、RxNorm、EMA、CTIS、EU CT、jRCT、PMDA、Union Register、Open Targets、Reactome、GEO、化学 / 蛋白库 |
| `Search/` | 17 | 2,608 | 文献搜索：PubMed、Semantic Scholar（API + 内部接口 + WAF）、OpenAlex、Crossref、arXiv、bioRxiv、CORE、OpenCitations |
| `FullText/` | 22 | 2,233 | `ApiExtractor`（PMC / Europe PMC / 出版商 API）、`HtmlContentExtractor`（Defuddle）、`selectors/` 15 个出版商正文选择器 |
| `LLM/` | 6 | 936 | OpenAI 兼容 / Anthropic / Gemini 三个适配器 + 门面 |
| `PdfSource/` | 5 | 470 | Unpaywall、OA 直链、Sci-Hub、Wiley TDM |
| `Embedding/` · `Reranker/` | 9 | 608 | OpenAI 兼容与 vLLM 接口 |
| `Zotero/` · `Metadata/` · `Download/` | 5 | 517 | Zotero 客户端、easyScholar / OpenAlex 期刊元数据、HTTP 下载 |

### 4.3 Lib（8,010 行）

- `Lib/Pipeline/`（1,553 行）：`PipelineContext`（SSE / 计时 / abort）、`TaskRegistry`（后台任务，SSE 只是观察者）、`Tracer`（`--trace` 时间线）、`PaperFunnel`（单篇论文溯源漏斗）、`ProgressReporter`、`SSE`
- 72 个顶层文件（6,412 行），按主题：
  - HTTP 与重试：`HttpClient`（impit 单例）、`Retry`、`Semaphore`、`BoundedQueue`、`RaceFirstSuccess`、`UrlValidation`
  - 文本与 HTML：`TextCleaning`、`MetadataText`（标题 / 期刊 / 作者名去转义与行内标记，入库各路径与指纹共用）、`HtmlEntities`、`ArticleHtmlCleaning`、`HtmlParser`、`HtmlTable`、`LinkedTables`、`EmbeddedTables`、`ChunkFilter`、`BodyPresence`、`CjkTypography`
  - 标识：`DoiIdentity` / `DoiQuality` / `DoiPrefix` / `DoiResolver`、`WorkIdentity`、`LocalPdfIdentity`
  - 检索辅助：`ObjectProjection`（按小节打包正文，再在 3,000 字处按段落 / 表格行切分；PDF 正文带所在小节标题，11-10 起与 Markdown 路径同一规则；打包后在证据与分类器确定的非证据之间切开，得分 > 0.95 的段落不建检索视图）、`EvidenceClassifier`（文本是不是证据：n-gram + 结构特征的逻辑回归，权重在 `resources/evidence-classifier.json`，`scripts/train-evidence-classifier.ts` 重训）、`EvidenceViewPolicy`、`EvidenceDedup`、`LexicalConcepts`、`RerankerScores`、`EmbeddingIdentity`
  - 基础设施：`Logger`、`ApiError`、`Result`、`Validator`、`DefaultSettings`、`ModelCapabilities`、`ProviderRegistry`、`Paths`
  - 其他：`CitationFormats`（RIS / BibTeX）、`PersonName`（作者名拆成姓与名，RIS / BibTeX 与写入 Zotero 共用）、`ShortTags`（DR 引用短标签）、`CitationRepair`（短标签换回正式 id、正式 id 规则，前端也引用；10-27 从 `Services/Query/` 移入）、`SectionTitle`（DR 节标题去编号与匹配，前后端共用）、`RunTitle`、`Mermaid/`

### 4.4 数据层

- **SQLite**（`DB/Schema.ts`，15 张表）：`libraries`、`works`、`library_works`（论文与库多对多）、`evidence_objects`、`retrieval_views`、`queries`、`query_filters`、`contexts`、`media`、`journal_quality_cache`、`settings`、`paper_references`、`dr_events`、`follow_ups`、`embedding_provenance`（各向量表由哪套 embedding 配置建成）。建表 SQL 由 `yarn db:sql` 从 `Schema.ts` 生成为 `DB/SchemaSql.ts`，`DB/Seed.ts` 启动时执行，另建 FTS5 表与触发器；不写迁移
- **LanceDB**：向量表（一篇论文一份向量，无 libraryId），写入在 `Services/Ingestion/EmbeddingWriter.ts`
- 编排层不直接 `db.*`，经各 `*Repository.ts`

### 4.5 HTTP API

`App.ts` 挂载 11 组路由：`/api/queries`（快搜、DR、追问、事件流）、`/api/papers`（列表、上传、入库、PDF、引用导出）、`/api/libraries`、`/api/settings`、`/api/zotero`、`/api/reindex`、`/api/domain`、`/api/media`、`/api/browser-connector`。长任务都走 `TaskRegistry`，`GET …/:id/stream` 观察、`POST …/:id/cancel` 取消。完整列表见 `docs/api-endpoints.md`。

## 5. 主要流程

### 5.1 快搜（`Services/Query/QueryExecutor.ts`）

```
POST /api/queries
→ planning    QueryPlanner：核心实体 + 跨语言改写（同时提前发起 ANN / FTS）
→ retrieval   LocalRetrieval：FTS(AND/OR + entity-only) + ANN → RRF
              （online / hybrid 时再走 OnlineSearch：多源搜索（另按关键短语取被引最多的作品）→ 补引用数 + enrich，同时取参考文献
               算共同引用路径（三者共用 15 s 截止）→ 候选排序（影响力分，随文献偏好）→ 前 topCandidates（默认 10）篇获取、
               入库 targetIngested（默认 5）篇，名额按排名给 Lib/Pipeline/RankedQuota；共引作品另走一路、另给名额、全部尝试获取
               → 补检索；没成为全文的候选以摘要作证据（回答读这些）；获取名单之后、重排相关度 ≥ 0.5
               （OnlineRankScoring.ABSTRACT_TAIL_RELEVANCE）的候选也以摘要列出，列表总数不超过 topN；回答在
               answerPassages 额度内用它们补位，contexts.read_by_answer 记回答收到的每一条（11-15）。
               OnlineRankScoring、Online/CoCitation、Online/IncompleteCandidates（缺引用数或摘要的候选按 DOI 补：OpenAlex → S2 API → S2 网页题名搜索）、Online/ReferenceSources）
→ cited       问题 @ 引用了论文时：被引论文在全部库里不加筛选召回，并入候选（规划与检索看到的 @label 是 "[cited paper N]"，
              规划器与判读另读题名与摘要清单；重排看到题名，回答看原问题；Lib/PaperMentions、Services/Library/PaperMentions）
→ reranking   Reranker 全候选打分，每篇最多两段；前 topN（100）条为列表（CandidateFusion.keepCitedPapers 保证被引论文的段落在列表内）
→ evidence    EvidenceBuilder 组装证据（先推给前端）
→ answering   与 explaining 同时开始：读列表前 retrieval.answerPassages（默认 60，11-15 前为 30）段，被引论文的段落都读
              （keepCitedPapers），AnswerPrompt 流式回答（SSE answer_delta）；不看判读结果
→ explaining  EvidenceRationale（两种模式）：规划后拆出问题「方面」（信息需求，不含概念），与检索并行；证据入库后整个列表
              每 5 条一批交证据判读角色（judge），同时在途 retrieval.judgeConcurrency（默认 8）批，限流按 withRetry 等窗口重试；
              摘句经 Lib/QuoteLocator 在原文中核对后写入 contexts.rationale（SSE evidence_rationale，按批到达）；回答先写完时
              步骤条转到「相关性」，两者都完成运行才结束；只列证据（listOnly）只有这一步
```

### 5.2 获取与入库（`Services/Ingestion/`）

```
AcquisitionPipeline.acquirePapers   库内去重 → 全文 API / HTML → 跨库复用 → PDF 下载 → 元数据兜底；记录 acquisitionTrace
→ IngestionPipeline                 runFullTextPath（html_api）或 runPdfOcrPath（pdf_ocr，走 Providers/OCR）
→ IngestionWriter                   单个 SQLite 事务写 work + objects + views + 库标签
→ EmbeddingWriter / EmbedFlusher   批量 embedding 写 LanceDB；最多 embedding.concurrency 批同时发，查询嵌入另有限流器
                                   （Providers/Embedding/RequestLimiter，按 endpoint × query/document）
```

截止线（11-08，数字见 `docs/reports/2026-11-08-quick-search-latency-tuning.md`）：全文一步 30 s（`BaseStep.deadlineMs`，从拿到槽算起，超时去试 PDF），本地 OCR 预热后 30 s + 每页 5 s（页间检查）。

按论文流式推进，不设批处理边界。在线快搜、`ingest_papers`、上传都复用这一条管线。`runIngestionPipeline` 收数组（一次全部进入）或异步可迭代（每产出一篇就进入，结果按到达顺序；产出方自己计失败、不抛错）：Zotero 导入每复制好一篇 PDF 就交给它，读 Zotero 与入库重叠（11-01）。

存储：PDF 按内容哈希存在 `data/papers/<hash>.pdf`，图片在 `data/media/<hash>/`；`works.file_location` 存相对数据目录、`/` 分隔的 `papers/<hash>.pdf`（全文来源存 URL），读取经 `ContentStore.fromStoredLocation`。删库或移出最后一个库后，论文连同 PDF 与图片在下次启动时由 `WorkMaintenance` 清掉（10-31）。入库前的 PDF 放在中转目录（`ContentStore.STAGING_DIRS`：`papers/online`、`papers/local`、`papers/zotero`、`browser-downloads`），入库第一步移进存储；没入库的由各自的管线删掉，启动时清空中转目录；移进存储后没有论文保留的 PDF 由 `ingestPaperCore` 删掉（10-31）。

停止（`runIngestionPipeline` 收到 abort，10-31）：进行中的步骤被取消，已排队的向量照常写完，每篇论文要么完整入库、要么像失败一样回滚（行、向量、复制的文件），结果状态为 `cancelled`、进度行 `ingest_cancelled`；函数照常返回结果而不抛 `AbortError`，调用方（上传、Zotero 导入 / 同步、浏览器连接器）据此报告停止前完成的部分。向量只推入一部分就被停止的论文按失败回滚，因为一篇论文只要有一批分块写完就被标为 `ready`。

向量写入失败（如 embedding 402，11-01）：`runEmbedFlusher` 与入库并行、到最后才被等待，所以把失败作为 `Result` 返回而不是 reject（中途 reject 时还没有处理器，会成为未处理的拒绝）。没写完向量的论文回滚，结果改为 `failed` 并带上 `error`（`Embedding failed: …`），同时补发一条该论文的 `ingest_failed` 进度行，取代先前的「入库完成」，上传、Zotero 导入 / 同步、浏览器连接器都显示真实原因。

### 5.3 Deep Research（`Services/Query/DeepResearch/`，10,298 行）

```
Orchestrator.deepResearchExecute
→ coordinator   全景侦察 + 拆题（可选：askUserCheckpoint 请用户确认拆题）
→ 多轮：        并行 ResearchAgent（错峰起跑）→ Evaluator 判断是否充分
                 不充分 → redecompose 按缺口补任务，进下一轮；充分或到 maxRounds → Writer
→ Writer.runWriter
     大纲 → 逐节 agent loop 写作 → 摘要 → 硬性检查 → 可用性披露章
     → Reviewer → 定向修订（可多轮）→ assembleReport 组装报告与参考文献
```

- 通用 agent 循环：`AgentLoop.ts`；工具定义：`Tools.ts`；上下文压缩：`ContextCompression.ts`；任务状态：`TodoState.ts`
- `search_library` 结果由 `Lib/LlmHelpers.ts` `formatEvidenceBlocks` 排版：同一 agent 读过的段只回一行（`shownEvidence`）；DR 角色每篇论文第一段附摘要、后面指回（`givenAbstracts`，11-15，追问不设）；`retrieval score` 在结尾说明是检索排序的分数
- 证据：`EvidenceIdentity` / `DomainEvidenceStore` / `DatabaseEvidenceStore` 给论文段落与数据库记录统一编号；`PaperEvidenceLedger` 按运行增量维护论文证据的身份合并与试验关联（11-01，只重新解析本次结果涉及的簇）
- Prompt：`Prompts.ts`（coordinator / researcher / evaluator）、`WriterPrompts.ts`、`ReviewPrompts.ts`、`PromptRules.ts`（共用块）
- 事件持久化：`DrEventRepository.ts`（`dr_events` 表），失败可从检查点 `resumeDeepResearch` 续跑。各 agent summary 步骤的文本带 `summary` 标记，节草稿事件带 handoff，修订完成事件带每条必改意见的处理结论，前端研究笔记标签与逐节写作笔记读这三处

### 5.4 本地 PDF 提取

`Providers/OCR/LayoutLabels.ts`（PPV3 里永远不是证据的标签：参考文献、侧栏、首页脚注；本地与在线 OCR 按它删）。`Providers/OCR/LocalExtractor.ts` → `@citemine/docext`（MuPDF 文字与渲染 → PP-DocLayoutV3 版面 → TATR 表格）→ `PostProcessor` → `ParaSplit` → `TextAssembler` → `ContentRegion[]`。详图见 `CLAUDE.md`「本地 OCR 管线」。

## 6. 前端（`frontend/src`，生产代码 14,773 行 + 测试 2,001 行）

| 目录 | 文件 | 行数 | 内容 |
| --- | ---: | ---: | --- |
| `pages/`（顶层页） | 5 | 2,489 | `SearchPage`、`DrPage`、`PapersPage`、`SettingsPage`、`OnboardingPage` |
| `Pages/Dr/` | 14 | 2,255 | DR 时间线（按阶段与 agent 分组）、报告视图、研究笔记标签与逐节写作笔记 |
| `Pages/Settings/` | 6 | 1,910 | 设置各分区（模型、来源、其他）与表单字段 |
| `Pages/Papers/` · `search/` · `followup/` | 15 | 2,048 | 论文库列表与详情、快搜结果、追问线程 |
| `components/` | 17 | 2,917 | `Markdown`、`SourceInspector`（出处抽屉）、试验 / 说明书 / FAERS / 数据库记录卡与 `ReferenceInspector`（DR 报告与追问共用）、`DatabaseRecordView`、`MermaidFigure`、基础 UI |
| `lib/` | 20 | 2,014 | `api/` 客户端、`sse/` 事件流与事件注册表（运行页的流所有权 `useRunStream`、断线恢复 `useRunRecovery`）、`i18n/`（总表 `Resources.ts`，DR、设置、时间线、研究笔记各一张分表）、主题 |
| `features/` | 13 | 954 | 复制与 Word / 参考文献导出、上传、引用、设置 payload |
| `stores/` | 4 | 575 | zustand：`queryStore`、`drStore`、`libraryStore`、`settingsStore` |
| 根文件、`mock/`、`types/` | 6 | 1,036 | `App.tsx` 路由、`Layout.tsx`、`index.css`（设计令牌） |

路由：`/search[/:id]`、`/dr[/:id]`、`/papers`、`/settings`、`/onboarding`。前端用 vitest 测试（`yarn test`）；后端按项目规则不写单元测试。

## 7. 其他组件

- **`packages/docext/`**：`native/src/` 是 C++（`addon.cpp` 入口、`pdf_page` / `layout` / `tatr` / `glyph_*` 字形修复），`src/` 是 TS 加载器与类型，`scripts/setup-deps.mjs` 拉取 MuPDF / ORT / NCNN。CI 在 `.github/workflows/docext-*.yml` 预编译四个平台（darwin-x64 在 arm64 跑机上交叉编译）；发版打 `docext-v<版本>` 标签，流程与 11-08 踩过的跑机 / CDN / 制品配额坑见 `docs/reports/2026-11-08-local-extraction-speedup-candidates.md` §8
- **`extensions/citemine-connector/`**：Manifest V3 扩展，在用户浏览器里打开出版商页面取全文（`background.js`、`publisherSession.js`、`articleParser.mjs` / `htmlParser.js`）。后端对端在 `Routes/BrowserConnector.ts` + `Services/BrowserConnector/`
- **`scripts/`**：`build.mjs`（esbuild → `dist/citemine.js`）、`build-sea.mjs` / `package.mjs`（SEA 单文件与分发包）；`test-*.ts` 是真实环境 E2E（DR、全文、检索管线、领域库）；`resume-dr.ts`、`reextract-works.ts`、`name-queries.ts` 是运维脚本

## 8. 大文件

单文件上限 600 行（`CLAUDE.md`「文件与结构」）。目前超出的：

| 行数 | 文件 |
| ---: | --- |
| 2,790 | `src/Services/Query/DeepResearch/Writer.ts` |
| 1,654 | `src/CLI.ts` |
| 1,091 | `src/Services/Query/DeepResearch/Orchestrator.ts` |
| 1,077 | `src/Services/Query/DeepResearch/Tools.ts` |
| 1,064 | `src/Providers/FullText/ApiExtractor.ts` |
| 1,022 | `src/Providers/OCR/LocalExtractor.ts` |
| 926 | `src/Services/Query/DeepResearch/AgentLoop.ts` |
| 911 | `src/Types/DeepResearch.ts` |
| 761 | `src/Services/Library/Operations.ts` |
| 721 | `src/Services/Query/QueryExecutor.ts` |
| 675 | `src/Types/Settings.ts` |
| 671 | `src/Services/Query/LocalRetrieval.ts` |

后端 13 个，前端没有；`scripts/` 另有 4 个（DR 的 E2E 与续跑脚本）。拆分是结构性审计项，见 `docs/research/2026-05-29-comprehensive-code-audit.md`。

## 9. 去哪找

| 要做的事 | 位置 |
| --- | --- |
| 加一个文献搜索源 | `src/Providers/Search/` + `Lib/ProviderRegistry.ts` 的 `registerAllProviders` |
| 加一个领域数据库 | `src/Providers/Domain/` + `Types/Domain.ts`；DR 与 MCP 的工具在 `DeepResearch/Tools.ts`、`MCP/DomainTools.ts` |
| 改某个出版商的正文抽取 | `src/Providers/FullText/Selectors/`、`PublisherStrategies.ts`、`ApiExtractor.ts` |
| 改快搜 prompt | `Services/Query/PlannerPrompt.ts`、`AnswerPrompt.ts`；追问 `FollowUp/FollowUpPrompt.ts` |
| 改 DR prompt | `DeepResearch/Prompts.ts`、`WriterPrompts.ts`、`ReviewPrompts.ts`、`PromptRules.ts` |
| 加设置项 | `Types/Settings.ts`（schema）→ `Lib/DefaultSettings.ts`（空模板）→ `Routes/Settings.ts` → `frontend/src/Pages/Settings/` |
| 加表 / 改表 | 只改 `DB/Schema.ts` → `yarn db:sql` 重新生成 `DB/SchemaSql.ts` → `yarn db:push` 同步本机库（先备份）；FTS5 表与触发器在 `DB/Seed.ts` |
| 加 HTTP 端点 | `Routes/*.ts`，schema 放 `Types/`，挂载在 `App.ts`，同步 `docs/api-endpoints.md` |
| 前端新 SSE 事件 | `frontend/src/Lib/Sse/EventRegistry.ts` + 对应 store |
| 前端文案 / 颜色 | `frontend/src/Lib/I18n/`（`Resources.ts` 总表，`Dr.ts` / `Settings.ts` / `DrTimeline.ts` / `DrNotes.ts` 分表，中英两套键须一致）/ `frontend/src/index.css` |
| 句子功能标签（语篇分类器） | 标签表与模型清单契约 `Types/Discourse.ts`；输入构造 `Lib/Discourse/ModelInput.ts`（要与 `scripts/discourse-export.ts`、`discourse-train-kaggle.py` 逐项一致）、切句 `Lib/Discourse/Sentences.ts`；模型目录、推理线程与消息协议 `Providers/Discourse/`（加载与推理 `DiscourseInference.ts`，线程与验收脚本共用）；打标调度与存储 `Services/Discourse/`（`DiscourseTagger.ts`、`DiscourseRepository.ts`）；接口 `Routes/Discourse.ts`；重新排队 `scripts/discourse-requeue.ts`；验收交付的模型目录 `scripts/discourse-check-model.ts`（契约、fixture 逐行比对、`--infer` 量速度）；只换阈值后重算段落掩码 `scripts/discourse-remask.ts`；前端的列表筛选与抽屉高亮 `frontend/src/Features/Discourse/`、`frontend/src/Lib/MarkdownHighlights.ts`。设计见 `docs/plans/2026-11-14-discourse-label-usage.md` |
| 段落所在章节（证据卡与抽屉的“结果 ·”前缀） | 标题路径在提取时生成：`Providers/FullText/ApiExtractor.ts`（JATS / Elsevier 解析与 `sectionsToMarkdown`）、`Providers/OCR/MarkdownToRegions.ts`（标题栈），存在 `rawPayload.sectionPath`；归类规则 `Lib/SectionKind.ts`（训练脚本共用）；读取 `Services/Library/SectionKinds.ts`；前端文案键 `frontend/src/Lib/SectionKind.ts`。见 `docs/plans/2026-11-14-discourse-label-usage.md` §8.8 |
| 日志与追踪 | `Lib/Logger.ts`、`Lib/Pipeline/Tracer.ts`、`Lib/Pipeline/PaperFunnel.ts` |
| 数据目录 / 版本 / 空闲退出 | `Lib/Paths.ts`、`Lib/Version.ts`、`Lib/IdleClock.ts`；构建标记在 `src/Build.d.ts` |
| 输入框 @ 引用论文 | 前端 `frontend/src/Features/Mentions/`（面板、引用条、`usePaperMentions`）；后端 `Lib/PaperMentions.ts`（提示词清单与问题改写）、`Services/Library/PaperMentions.ts`（查论文）、面板排序 `Lib/PaperMatch.ts`，见 `docs/plans/2026-11-08-list-only-follow-ups-and-paper-mentions.md` |
| 页内查找（⌘F，含虚拟列表与折叠内容） | `frontend/src/Features/Find/`；页面用 `useFindSurface` 登记区域、`useFindReveal` 响应跳转，见 `docs/plans/2026-10-31-in-page-find.md` |
| 运行页的 SSE 跟随、重连、取消 | `frontend/src/Lib/Sse/useRunStream.ts`、`useRunRecovery.ts`；快照回放在 `stores/*Store.ts` 的 `applyReplay` |
| 桌面壳 / Docker | `desktop/src/`（`main.ts`、`backend.ts`、`navigation.ts`）/ `Dockerfile`、`compose.yaml`、`scripts/smoke-docker.mjs` |

## 10. 统计方法

对 `git ls-files` 中扩展名为 ts / tsx / mjs / js / cpp / h / css / html / py / sh / ps1 / yml 的文件逐个计物理行（末尾换行不计一行），排除 `packages/docext/native/src/stb_image.h` 与 `stb_image_write.h`；不含 Markdown、JSON、lock 文件、模型和未跟踪的 `data/` `dist/` `node_modules/`。快速复查：

```bash
git ls-files | grep -E '\.(ts|tsx|mjs|js|cpp|h|css|html|py|sh|ps1|yml)$' | grep -v stb_image | xargs wc -l | tail -1
```
