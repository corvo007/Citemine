# CiteMine 与 OpenScholar：检索、模型、回答、反馈和引用接入核查

核查日期：2026-10-20。状态：完成代码与本地配置核查；未更换模型、修改应用实现、重建索引或执行模型质量对照。本文记录可接入位置、必要适配和验证条件，不代表已立项实施。

## 核查范围

CiteMine 为当前 `main` 工作目录，检查开始时 HEAD 为 `8ff4a6b`，结束时为 `2bcce497113e1679903b15b83a8f97b61d71587a`；期间新增提交未改变 `src/` 或 `frontend/src/`。配置来自该 checkout 的 `data/app.db`（只读、字段白名单），不推断其他运行实例使用相同数据目录。OpenScholar 研究版固定于 `0e9b8fb912273d3dae39e593da86e4f6d3bf8de1`，演示版 openscilm 固定于 `565cfbb4e77fa520196631cc710147de2b9a4ca1`；另检查其锁定依赖 ai2-scholar-qa 0.7.0。

该数据目录当前配置：SiliconFlow `Qwen/Qwen3-Embedding-8B`，4096 维、8000 字符输入上限；重排为 `Qwen/Qwen3-Reranker-8B`，topN=100、8000 字符、minRerankScore=0.05；FTS/ANN 权重均为 1、RRF k=60、每路召回配置 50；快搜 planner/answer 为 `deepseek-chat`，DR 四角色为 `deepseek-reasoner`，研究最多两轮。默认模板仍写 VL embedding，不能以模板代替实际配置。DB 索引记录同为 Qwen3-Embedding-8B/4096、reindex_required=0；本次没有执行向量检索。

## 对照与接入判断

| 部分 | CiteMine 当前实现 | OpenScholar 对应实现 | 接入判断 |
| --- | --- | --- | --- |
| 本地召回 | Planner 跨语言改写、实体词；SQLite FTS5 与 LanceDB 向量多路召回；加权 RRF、完整表格证据、对象去重 | peS2o Contriever 向量召回，FAISS 内积；外部论文/摘要补充 | 保留本地检索与证据模型；无需为了调用其模型迁移到 FAISS |
| 在线召回 | 在线找论文→获取全文→解析入库→检索新增论文→统一重排 | 演示版直接通过 Semantic Scholar snippet/search 获取片段，再重排 | 新增远程片段召回入口有实际价值；需要片段身份、来源、快照和缓存适配 |
| 嵌入 | 可配置 HTTP provider；文档切块、输入/输出校验、模型身份指纹、影子索引重建 | akariasai/pes2o_contriever，BERT/Contriever，768 维、平均池化 | 可接服务；不能只改模型名。需保持 pooling/分词/距离契约一致并全库重嵌入 |
| 重排 | 独立 query+documents→scores 接口，32 条/批、并发 2；索引与分数完整性验证 | OpenScholar_Reranker，bge-reranker-large 科学文献微调；FlagEmbedding | 最容易试接的模型；兼容 /rerank 或 /score 时可复用 provider，无需重建向量 |
| 快搜回答 | XML evidence、短 E#、按问题类型组织、流式输出；一次生成后做引用 ID 清理 | 编号证据、多篇综合、陈述级引用，生成后反馈和引用补充 | 保留生成与流式接口，接入证据选择提示及生成后检查 |
| 自反馈 | 快搜无此阶段；DR 有 Researcher→Evaluator→补查，以及 Writer→Reviewer→定向修订 | 从初稿一次生成反馈清单，研究版最多处理前三条；缺资料则搜索后修订 | 给快搜补有限的回答反馈循环；DR 复用已有职责，不再叠一套相同编排 |
| 回答关联 | E#→ctx-objectId；原文、页码、媒体、PDF 页面链接；DR 多类型证据注册与最终参考文献归并 | 片段编号→corpusId+snippet→作者年份标签和证据卡 | 保留 CiteMine 身份体系；可借用草稿/修订差异展示，补语义支持校验 |

## 具体接口与必要调整

重排入口为 `src/Providers/Reranker/types.ts` 的 `rerank(query, documents, signal): Promise<number[]>`。`OpenAICompatible.ts` 请求 `${baseUrl}/rerank`，期望完整 `results[{index,relevance_score}]`；`VLLMScore.ts` 请求 `/score`，期望 `data[{index,score}]`。OpenScholar 自带 Modal 服务返回形式并不自动匹配，需提供兼容封装或新增适配器。必须返回每个输入的分数，不能只返回 top-k。研究版原始分数与演示版 sigmoid 归一化分数不同，现有 0.05 阈值需重新校准。CiteMine 当前重排以实际证据正文为主，OpenScholar 会加标题；模型对照应先固定同一批输入，再单独比较标题包装。BGE 的短 token 窗口与当前 8000 字符上限不同，长段落/表格应采用保留完整原文及映射的分窗计分，验证聚合规则，不能静默裁掉尾部后宣称覆盖全部证据。

嵌入入口为 `src/Providers/Embedding/types.ts` 的 `embedBatch(texts, mode, signal)`。现有 openai provider 使用 `/embeddings` 的 `input: string[]`，并发送 `dimensions`、验证索引与维度；服务端必须接受或显式适配该字段。名为 vllm 的现有 provider 实际发送多模态 `messages`，不能因为模型部署在 vLLM 就直接选此协议。Contriever 应使用匹配的平均池化，不可默认套 CLS pooling。CiteMine 建索引处为 `Index.hnswSq({distanceType:"cosine"})`，OpenScholar 使用未默认归一化向量的内积；完整复现其排序需要同时调整/核实建索引与查询距离，并将距离与归一化纳入索引身份。当前 identity 没有距离字段。模型和输入契约变化需走已有 ReindexPipeline，旧 4096 维向量无法与新 768 维向量混用。

远程片段入口不能只塞入现有 `SearchAdapter`：该接口返回 `NormalizedPaper[]`；`onlineSearchResult` 只有 ingested IDs 和 metadataFallbacks。若沿用此通道，会重新走下载入库，失去直接段落召回的价值。建议在合并候选、统一重排之前接入 query-scoped 远程证据快照，保留 corpusId/DOI、snippet text、section、offset、来源/获取时间及内容指纹，再映射到稳定证据 ID。`EvidenceBuilder` 当前默认全文候选已有 works/evidence_objects，且发出 fullTextAvailable=true 与本地 PDF URL；远程片段接入必须同步处理这些假设，不能将一个远程片段标为本地已拥有全文。还需接入 DR 工具与 evidenceRegistry，才能覆盖两个消费入口。

Semantic Scholar 官方现已发布 [snippet/search 文档](https://api.semanticscholar.org/api-docs/snippets)。2026-10-20 对通用查询执行一次匿名、limit=1 请求，返回 HTTP 429；未重试、未测试带凭证访问。已确认接口文档存在，服务可用性、账号权限和配额尚未验证。OpenScholar README 的“计划发布”不能继续作为当前接口不存在的依据。

快搜生成后扩展点是 `QueryExecutor.ts` 的 streamChat 完成与最终 answer 持久化之间。建议反馈输出结构化缺口/待核陈述/追加检索问题，沿用现有检索、重排、来源过滤、取消信号与证据持久化；只针对需补资料的反馈检索，再定向修订。多轮需使用持久的 ShortTagRegistry，新增证据追加编号，不能每轮重新编号旧证据。SSE 必须区分初稿和完成稿并让新引用先具备对应证据事件。该方案需要实现编排与事件语义，复制 Python 循环不能直接完成接入。

快搜提示存在可直接改善的冲突：AnswerPrompt 系统提示要求“相关时使用、不要强引”，user prompt 又要求“Reference ALL evidence — do not skip any”。可采用 OpenScholar 的“只引用直接支持陈述的证据”要求，保留 CiteMine 的中文、题型、表格和来源类型约束。当前 topN=100 不等于每次实际输入 100 段，最终还受候选数量、每篇两段和阈值影响；可将界面证据列表与回答的证据预算分开评估，不照搬 8/10 的固定值。

DR 的 Orchestrator 每轮评估原始研究维度、缺口与未核实来源账本，再重新分解任务；Writer 有分节边写边查、代码检查、独立 Reviewer 和定向修订。Reviewer 在当前配置中与 Writer 使用同一模型但独立上下文。其提示要求逐句检查引用邻接，修订工具可再次查证。现有流程已覆盖 OpenScholar 的主要反馈职责；可吸收其简洁、聚焦的缺口提示，不能据架构复杂度推断实际质量更高。

引用的 ID 完整性和语义支持应分别验证。快搜 CitationRepair 只映射/移除无效标签，不判断“真实引用是否支持这句话”；DR 有语义审阅但仍由模型执行。本次查看的 OpenScholar posthoc 提示主要补缺失引用，允许无证据的陈述保持原样；补检索后 final_passages 也未同步扩充。迁移时应对最新完整证据集合核查已有引用、缺引用、矛盾和证据不足，再输出修订与可审计的结果，保留现有 canonical ID。

## 验证顺序与状态

建议先用同一批问题/候选/正文对照 OpenScholar reranker 与当前 Qwen，记录直接证据前十命中、独立来源、耗时、输入长度和分窗；接着评估快搜反馈与引用核查；远程片段接入先完成凭证和响应契约验证；最后再考虑 embedding 及完整重索引。既有 42 问题模型对照测试的是 BGE v2-m3，并未测试 OpenScholar_Reranker，不能替它得出结论；那批候选由 Qwen 参与选出、标注为临时 AI 标签且用于开发，因此新对照仍需补未用于调参的问题和人工核验。

当前状态：上述应用改动均未实施。本次仅新增本调研文档与交付副本。下一步建议从兼容 API 下的 OpenScholar reranker 对照开始；证据预算/强制全引用冲突、快搜反馈、远程片段来源映射和 embedding 距离契约均在本文追踪。

## 源码定位

CiteMine：`src/Services/Query/LocalRetrieval.ts:67`、`QueryExecutor.ts:314,392,537`、`Reranker.ts:17`、`EvidenceQuality.ts:58`、`CandidateFusion.ts:4`、`AnswerPrompt.ts:13,145,183`、`CitationRepair.ts:21`、`EvidenceBuilder.ts:212`；`src/Services/Ingestion/EmbeddingWriter.ts:315`、`ReindexPipeline.ts:406`、`EmbeddingProvenance.ts:39`；`src/Lib/EmbeddingIdentity.ts:8`；`src/Services/Query/DeepResearch/Orchestrator.ts:485,545,615`、`Writer.ts:98,303,1614,2241`；`frontend/src/components/Markdown.tsx:14`、`frontend/src/pages/search/components.tsx:217`。相对路径均基于当前 CiteMine 仓库。

OpenScholar：[检索配置](https://github.com/AkariAsai/OpenScholar/blob/0e9b8fb912273d3dae39e593da86e4f6d3bf8de1/retriever/ric/conf/pes2o_v3.yaml)、[核心流程](https://github.com/AkariAsai/OpenScholar/blob/0e9b8fb912273d3dae39e593da86e4f6d3bf8de1/src/open_scholar.py)、[提示词](https://github.com/AkariAsai/OpenScholar/blob/0e9b8fb912273d3dae39e593da86e4f6d3bf8de1/src/instructions.py)、[演示版](https://github.com/allenai/openscilm/blob/565cfbb4e77fa520196631cc710147de2b9a4ca1/api/tool/open_scholar.py)、[重排模型](https://huggingface.co/OpenScholar/OpenScholar_Reranker)、[嵌入配置](https://huggingface.co/akariasai/pes2o_contriever/blob/main/config.json)。既有 CiteMine 对照见 `docs/reports/2026-10-17-reranker-model-comparison.md`。
