# 架构现状

从 CLAUDE.md「架构约束」移出的展开（11-21）：数据模型、检索管线、配置分层、性能实测的细节与出处；只属于一个目录的（OCR 管线、桌面壳）在该目录的 `CLAUDE.md`。CLAUDE.md 只留硬约束与指针；改架构时两处同步，检索管线的细节另见 `docs/retrieval-pipeline.md`。

## 技术栈

- 运行时 Node.js（tsx），**不使用 Bun**；包管理器 **yarn**
- 存储：SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis / Postgres / 消息队列 / Elasticsearch**
- ML：Embedding（默认 Qwen3-VL-Embedding-8B，日常用 Qwen3-Embedding-8B 文本模型）+ Reranker（Qwen3-Reranker-8B）+ LLM，都走 API（SiliconFlow 默认，本地 vLLM 可选）
- 本地 OCR：`@citemine/docext`（C++ native addon：MuPDF + ONNX Runtime 跑版面、表格、字形三个模型，语篇分类器也经它的会话接口跑；12-01 起不再用 NCNN 与 `onnxruntime-node`）
- 图片 embedding：`provider.supportsVisual` 自动检测，纯文本模型只 embed 图注。图片存 `data/media/`；结构化全文路径不提取、不保存图片（10-23），图注表注以文本入索引

## 本地 OCR 管线

见 `packages/docext/CLAUDE.md`；TS 后处理（PostProcessor → ParaSplit → TextAssembler）在 `src/Providers/OCR/`。

## Library 数据模型（Tag 模型）

**论文全局唯一，Library 是标签**（Zotero collectionItems 模型）：`works` 一篇一行，`library_works` 多对多，证据对象、检索视图、LanceDB 向量各一份（向量无 libraryId）。

- 加入库 = 插 junction 行；移出 = 删 junction 行；删库 = 删 junction 行 + 启动时清孤儿 works；限定该库的运行随库删除，全库运行（含所有 DR）保留、`library_id` 置空（ON DELETE SET NULL）
- 快搜按用户选的范围过滤（全部或某库），DR 搜全库；`queries.library_scope` 记录是否全库，全库时 `library_id` 是在线论文的入库目标（不入库为 null）
- 没有全局「当前库」：读取默认全库，写入显式给出目标库（`docs/plans/2026-10-27-remove-global-active-library.md`）；`libraries.origin = deep_research` 的是 DR 隐藏库，选库处与 `list_libraries` 不列出，论文上只以标签显示（`docs/plans/2026-10-25-library-tags-ui.md`）
- LanceDB ANN 用 workId BTree 标量索引预过滤；有新行时 `table.optimize()` 追加的增量索引永不合并、挡住碎片回收，只能 `createIndex(replace: true)` 重建；停在 0.26.2（升级与 float16 暂缓，见 `docs/plans/shelved.md`）

## DR 运行的存储

- `dr_events`：页面看到的每个事件一行（实时推送与回放同形）。大证据不进事件：章节事件带 `evidenceIds`，`dr_writing_facts` 行里是 `evidenceChunkIds`（实时推送仍是全量，回放时 `Replay.ts` 从证据表补回）；待办 plan 带 `items`，check / skip 只带改动的 `item`
- `dr_run_evidence`：一个运行的证据每条一行（`query_id + canonical_id`，后写覆盖，不含 `rawRecord`）。冻结快照，不引用论文库；随运行级联删除。11-23 前的运行里只在 facts 出现过的段落是 `paper_passage`（只有页面要的字段，不能用于续跑）
- `dr_checkpoints`：每个运行最新一份阶段检查点，写作检查点的论文注册表存 id。done 运行的检查点启动时 7 天后清掉，失败 / 取消的保留以便续跑
- 读写都经 `Services/Query/DeepResearch/RunEvidenceRepository.ts`；设计与实测见 `docs/plans/2026-11-23-dr-event-storage-dedup.md`

## 检索管线

```
问题 → Planner（核心实体 + 跨语言改写）→ FTS(AND/OR + entity-only；12-08 英文回归中性，暂保留待补中问英基准) + ANN → RRF → 正文质量过滤（文本是不是证据由 `Lib/Evidence/EvidenceClassifier.ts` 判定；另有过短、占位符、论文标题几条硬规则；版面标签为参考文献 / 侧栏 / 首页脚注的文本在提取时就删掉，入库时得分 > 0.95 的段落不建检索视图）/ 对象去重 → Reranker 全候选打分 → 每篇最多两段 → 前 100 段列表 → 回答读前 60 段（`retrieval.answerPassages`，11-15 起默认 60；不足时尾巴摘要补位）立即流式生成，同时 EvidenceRationale 在后台分两阶段按需判读（`11eb3711`，Stage 1 并行判读回答所读 60 段，并发 `retrieval.judgeConcurrency` 默认 8，答完后拖尾等待 1–25 ms；其余未读段落按需进入 Stage 2）；只列证据同一列表、全量判读、不生成回答
```

要点（细节、默认值与出处见 `docs/retrieval-pipeline.md`，改行为时两处同步）：

- **论文摘要**：判读每段附所在论文摘要；回答与 DR `search_library` 每篇第一段附摘要、后面指回（追问不附）；重排不看摘要，在线候选排序看题名 + 摘要。撤掉前先读 `docs/plans/2026-11-07-second-stage-evidence-selection.md` 11-08 对照与回滚条（教训 #80）。
- **在线 / 混合**：本地召回后走 OnlineSearch：多源搜索（常规改写检索 + OpenAlex 与 S2 网页 `most_cited`；12-08 移除零贡献 `field_cascade`、快搜 `s2Recommendations` 与 DR/MCP `find_similar`）→ 去重 → 补引用数与摘要 → 候选排序（logit 门控）→ 前 `topCandidates` 篇获取、入库 `targetIngested` 篇，名额按排名给（`Lib/Pipeline/RankedQuota.ts`，#76）；共引另走一路、不占名额（快搜与 DR 统一至 `CoCitationPlan` `TOP_FRACTION = 0.6`：快搜保持 `missingOnly: false` 按题执行，深度研究由 `CoCitedRecall.ts` 于写作前对研究库执行一次并设 `missingOnly: true`；追问与 MCP 检索不走共引）；没成为全文的候选以摘要作证据，回答在 `retrieval.answerPassages` 额度内用尾巴摘要补位（证据多比少好，用户 11-15）。文献偏好随查询保存（`docs/plans/2026-11-10-classic-vs-recent-preference.md`）。
- **@ 引用论文**（最多 10 篇）：被引论文走结构化通道，`keepCitedPapers` 保证进列表；规划与检索只看「[cited paper N]」，判读要给题名与摘要以认出对象（#78）；追问与 DR 先读被引论文再检索。

## 依赖方向

```
@citemine/docext (npm) ← Lib/ ← Providers/ ← Services/ ← Routes/
```

严禁反向。Native addon 只经 `Lib/Native/Docext.ts` 加载（由 `Providers/OCR/LocalExtractor.ts` 与 `Providers/Discourse/DiscourseInference.ts` 触发），只在 `Providers/OCR/`（抽取）与 `Providers/Discourse/`（语篇模型的 ONNX 会话）内使用。所有 provider 经 `Lib/ProviderRouting/ProviderRegistry.ts` 注册，禁止 switch/case dispatch（例外：LLM / Embedding / Reranker 三个 factory 按类型穷举，未知类型 throw）；provider 分发不用动态 import。动态 import 只用于启动入口分流（`Entry.ts`、`CLI.ts`、`Lib/Server/ServerStartup.ts`）、SEA 下加载 ESM 原生包（`Lib/Native/Docext.ts`）和不在核心路径上的懒加载（pino-roll、defuddle、`Lib/Server/DaemonClient.ts`）。

## 改什么去哪找

目录结构自己看（`src/{Lib,Providers,Services,Routes,Types,DB,MCP,CLI}`、`frontend/src`、`desktop/`、`packages/docext/`）；下面只列不好猜的入口。

| 要做的事                   | 位置                                                                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 加文献搜索源 / 领域数据库  | `Providers/Search/`、`Providers/Domain/`，注册在 `Lib/ProviderRouting/ProviderRegistry.ts`                                                           |
| 某出版商的正文抽取         | `Providers/FullText/`                                                                                                                                |
| 快搜 / 追问 / DR 的 prompt | `Services/Query/`（`PlannerPrompt.ts`、`AnswerPrompt.ts`、`FollowUp/`、`DeepResearch/`）                                                             |
| 加设置项                   | `Types/Settings.ts`（provider 配置在 `Types/ProviderSettings.ts`）→ `Lib/DefaultSettings.ts` → `Routes/Settings.ts` → `frontend/src/Pages/Settings/` |
| 加 HTTP 端点               | `Routes/`，schema 放 `Types/`，挂载在 `App.ts`，同步 `docs/api-endpoints.md`                                                                         |
| 前端文案 / SSE 事件        | `frontend/src/Lib/I18n/`（中英键一致）/ `frontend/src/Lib/Sse/EventRegistry.ts`                                                                      |
| 语篇标签                   | `Lib/Discourse/`、`Providers/Discourse/`、`Services/Discourse/`、`frontend/src/Features/Discourse/`，见设计文档                                      |
| 日志与追踪                 | `Lib/Logger.ts`、`Lib/Pipeline/Tracer.ts`                                                                                                            |

## 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，经 `Services/*/*Repository.ts`
- SSE / 计时 / abort 经 `Lib/Pipeline/PipelineContext.ts` 集中管理
- download + OCR + embed 管线只在 `IngestionPipeline.ts`，不在别处重建

## LLM / Embedding / Reranker 配置

Provider 模式（Cherry Studio 风格）：一个 Provider = 连接配置 + 内嵌 models[]；Embedding / Reranker 自包含。

| 层          | 位置                                | 内容                                 | 何时读取                       |
| ----------- | ----------------------------------- | ------------------------------------ | ------------------------------ |
| 空模板      | `src/Lib/DefaultSettings.ts`        | schema 完整、credentials 全空        | 仅 seed / `settings reset`     |
| 运行时数据  | DB `settings` 表                    | 用户实际配置（含 credentials）       | 每次 `getSettings()`           |
| 用户预设    | `${DATA_DIR}/presets/<name>.json`   | 完整快照（含 credentials），不进 Git | `preset apply` / `preset save` |
| Bundle 资源 | `resources/model_capabilities.json` | OpenRouter 模型能力快照（只读）      | ModelCapabilities fallback     |

- 模型角色 8 个，各选各的、不互相兜底：查询规划、回答、证据判读（`judge`，可选：不配置时证据不附说明，回答不受影响）、上下文压缩（`summarizer`，可选：DR 与追问不压缩）、DR 四个（coordinator / researcher / evaluator / writer）
- 所有组件经 `getSettings()` 读运行参数；运行时代码不直接读 JSON 配置文件（例外：`ModelCapabilities.ts` 的 cache → bundle、用户主动的 `preset apply --file`）。随包发布的模型与数据资源（分类器权重、tokenizer、DOI 前缀表等）不是运行参数，可以直接读
- 模型能力：`${DATA_DIR}/model_capabilities.json` cache → bundle，都不可读时为空并 warn；启动时检查新鲜度、运行时每 24 小时后台刷新，失败保留旧表，生成阶段只读本地
- **思考默认不配置**（11-03 用户修正，取代 10-25 按角色默认）：条目未设 `thinking` 或选「不配置」时，所有角色都不补思考参数，使用服务端默认；显式「开启 / 关闭」才发送对应参数。回答阶段空流仍抛 `ProviderError`（附 finish_reason）；见 `docs/plans/2026-11-03-model-test-and-discovery.md`。
- **生成参数可不配置**（11-03 用户决定）：`maxTokens` / `temperature` 留空时不补固定默认值；OpenAI / Gemini 省略参数，Anthropic 必填的 max_tokens 从本地模型表读取输出上限（支持 baseModel），生成时不查询官方 / 中转的 Models API；缺失上限保持未知、提示配置。官方 OpenAI GPT-5+ / o 系列走 Responses（`max_output_tokens`、原生 reasoning），工具历史保留加密 reasoning items；见 `docs/plans/2026-11-03-openai-native-api-and-optional-generation.md`。
- **`CITEMINE_API_KEY` 是 SiliconFlow 一键配置**，守护进程启动时据此填好 LLM / Embedding / Reranker（`src/Server.ts`）。**不是 HTTP 鉴权 token，不要用于路由鉴权**

## API 设计原则

- **两个动词**：读取用 GET，资源标识放路径（`/:id`、`/:id/stream`）；一切写入和动作用 POST + body（`/:id/cancel`、`{ action: "list" }`），不用 PUT / PATCH / DELETE
- 前端全权负责编辑：GET 完整对象 → 编辑 → POST 完整对象覆盖
- Zod 验证一切：`zValidator("json", schema)`，handler 里零 `as`
- 长任务经 `Lib/Pipeline/TaskRegistry.ts` 运行，SSE 只是观察者，断开不取消；`cancelTask(taskId)` 是唯一取消方式

端点列表见 `docs/api-endpoints.md`。

## 性能 SLO

首条证据 < 5 s（p95），Local 完成 ≤ 30 s，Online 完成 ≤ 60 s，证据展示不被回答生成阻塞。

| 模式          | 当前实测                                                                                                  | SLO    | 瓶颈                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Local 快搜    | 只列证据 15.6 s（p50）；重排端点变慢时 43 s（`docs/reports/2026-11-08-quick-search-latency-tuning.md`）   | ≤ 30 s | 重排（延迟离散）+ 判读 + planning；回答生成约 20 s；首条证据要等重排完                                                                          |
| Online 快搜   | 带回答中位 54.5 s，3/10 超 60 s（11-10，`docs/plans/2026-11-10-classic-vs-recent-preference.md` 文末）    | ≤ 60 s | 获取 + 入库；长尾为 reranker 超时重试与 PDF OCR                                                                                                 |
| 本地 PDF 提取 | 126 ms/页（Apple Silicon 热态，`docs/reports/2026-11-08-local-extraction-speedup-candidates.md` §7、§10） | —      | 版面检测，其余阶段已藏在页间流水后；未做的是 TATR 上 GPU。分阶段计时见 `docs/reports/2026-11-08-local-extraction-stage-timings.md`（`TRACE=1`） |
| Deep Research | 40 min（10-26 BNCT 完整运行）                                                                             | 未定义 | 调查与评估约 24 min + 写作与审稿约 16 min                                                                                                       |

## 守护进程与桌面壳

守护进程侧：SSE 用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`；`@hono/node-server >= 1.19.10`；绑定 `127.0.0.1`。桌面壳的约束见 `desktop/CLAUDE.md`。
