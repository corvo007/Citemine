# 快搜问题理解与检索式生成：外部实践调研

日期：2026-10-21。状态：建议 1–4 已实施，见 [报告](../reports/2026-10-21-concept-group-retrieval.md)。上一轮实现与遗留问题见 [报告](../reports/2026-10-21-query-planning-improvements.md)、[后续计划](../plans/2026-10-21-query-understanding-followup.md)。Asta PaperFinder 与 PaperQA2/Patience 已在 [Asta 调研](./2026-10-21-asta-search-insights-positioning.md)、[Benchmark 调研](./2026-03-29-academic-agent-benchmark-survey.md) 中覆盖，此处不重复。

## 1. 来源与结论

| 来源 | 关键事实 | 对 CiteMine 的含义 |
| --- | --- | --- |
| [Cochrane Handbook Ch.4](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-04) §4.4 | 检索式通常 2–3 个概念（人群/疾病、干预、研究设计）；概念内用大量同义词 OR，概念间 AND。比较对象和结局在标题/摘要中报告差、标引差，"通常不必要甚至不可取"去检索；只有定义明确、摘要中一致报告时才加。避免 NOT。语言、文献类型不作为检索限制，而是筛选标准；日期只在纳入标准要求时才限。 | `retrievalConcepts` 把结局（recall、weight loss、intestinal retention）作为 AND 组，与该指南相反，是召回损失来源。结局/比较应当成排序信号，不是硬约束。"不限英语"这类语句绝不应变成检索条件。 |
| [Staudinger et al. 2024，LLM Boolean 查询复现](https://arxiv.org/html/2411.14914v1) | GPT-4 等生成的 PubMed 检索式召回约 0.15（专家 0.83）；不同随机种子间方差大，作者认为不可复现；1,771/11,200 条括号错误；用词远少于专家。 | CiteMine 由代码从结构化概念编译检索式，规避了语法错误，方向正确。单样本评估不可信，需要多次采样。规划模型现为 temperature 1，放大方差。 |
| [AutoBool 2026](https://arxiv.org/html/2602.00005) | 零样本小模型召回 ~0.01；RL 训练后 0.70–0.84。工程侧：自写 Boolean 解析器校验结构，要求结果数 ≥1 且 <200k，否则重新生成（最多 10 次）。 | 结果数是可用代码执行的二值不变量（第一原则 #12）。在线检索零结果时应逐步放宽（去掉最不核心的概念组），而不是直接返回空。训练路线不在约束框内。 |
| [ReDI 2025](https://arxiv.org/html/2509.06544v4) | 只拆子查询反而变差（BM25 21.3 vs 单条长扩展 29.2）；每个子查询再做"稀疏版"（同义词/变体）和"稠密版"（描述性自然语言）解释后才超过基线（30.8）。分数直接求和优于 RRF/取最大。对 ReasonIR 等强检索器，拆分破坏整体语义。 | 稠密路线应保留完整问题（现已如此），不要用碎片化短语喂 embedding；关键词路线才需要同义词扩展。拆解的价值在"每部分配对应检索器的写法"，不是拆得越多越好。 |
| [LLM QE 在陌生/歧义查询上失败 2025](https://alphaxiv.org/abs/2505.12694v1) | 模型不熟悉主题时，Q2D/HyDE 式"生成知识"扩展显著变差，并偏向热门解释；改写成问句的方法（GaQR）最稳健。建议先估计知识置信度/歧义再决定是否扩展。 | 支持现有"不猜缩写展开、不补未知机制"规则；不引入 HyDE。BNCT、PG–B₄C 等专有缩写正属于"陌生"情形，扩展应收敛为原词保留。 |
| [Ai2 Scholar QA](https://arxiv.org/pdf/2504.10861) 及其[开源实现](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/preprocess/query_preprocessor.py) | 规划只输出一条语义改写、一条关键词改写和年份/venue/作者/领域过滤；失败时回退原问题。主要质量来自段落检索后的重排与聚类。 | 我们的规划字段已比它丰富；不应继续增加改写数量，边际收益在重排和结构化约束上。 |
| [PaSa (ACL 2025)](https://arxiv.org/html/2501.10120v2) | Crawler 要求生成"互斥"的检索式；去掉引用扩展后召回从 0.79 降到 0.34。Selector 按"是否满足全部条件"给 True/False 再给理由（95% precision）。 | 在线召回的最大杠杆是引用扩展，而不是更多改写；近期已接入 OpenAlex/OpenCitations 引用回退，可评估快搜是否值得调用（受 60s SLO 约束）。逐条件判定已在 Asta 调研中记录，未立项。 |

## 2. 与当前代码对照的差距

1. **本地 FTS 没有使用概念组（前提漂移，第一原则 #20）。** 上一轮只让 Europe PMC/arXiv/Scholar 按 `retrievalConcepts` 编译；本地快搜仍用 `coreEntities` 做 AND。提示要求 coreEntities "Include synonyms and abbreviations"，而 `LocalRetrieval.ts` 的 `buildFtsQuery`/`ftsEntitySearch` 把它们全部 AND：`placenta OR breast milk` 变成两者都要；entity-only 路线把英文实体与 `nativeCoreEntities`（如"去铁铁蛋白""脱铁铁蛋白"）AND 在一起，跨语言召回路线几乎不可能命中。Cochrane 的"概念内 OR、概念间 AND"应同样驱动本地 FTS。
2. **结局/比较被当作必需概念。** 例如 BM25 题的 `recall`、PLGA 题的 `intestinal retention ... oral administration`。按 Cochrane，应只把实体/干预/人群放进 AND，结局交给 OR 排序词与重排。
3. **限制解除被理解为排除。** "不限于英语"被写入 excluded；Cochrane 明确语言是筛选标准而非检索限制。"机制不明"被写成偏好"机制阐明"。
4. **比较对象被合并为 OR。** BM25 与 dense retrieval 放进同一组；比较题应是两组（Cochrane 允许比较对象在报告一致时入检）。
5. **零结果没有渐进放宽。** PG–B₄C/BPA 题改前改后都为 0；AutoBool 把结果数作为有效性条件。
6. **评估方差。** 每题单次采样、temperature 1；Staudinger 的结果说明单样本差异不能当改进证据。

## 3. 建议（按根因优先级）

1. 本地 FTS 改为从概念组编译：组内 OR（短语匹配）、组间 AND，零结果时依次去掉最后一组；无概念组的旧计划（DR/MCP 手写）把每个 coreEntity 当成单元素组，行为与现状一致。entity-only 路线与 native 实体分开，不再跨语言 AND。属于完整迁移，影响 `QueryExecutor`、`LocalRetrieval`、`Search/Backend`。
2. 提示调整：概念组只放实体/干预/人群/比较对象，结局默认不入组，除非是唯一可检索锚点；"不限""任何"属于范围放宽，不写 excluded；"机制不明"只进 uncertain；比较对象分组。
3. 在线结构化检索加零结果放宽（去掉最后一组重试一次），代码执行而非提示。
4. 评估脚本加入人工标注的二值断言（OR 分支不得分到两组、比较对象必须分组、excluded 不得含范围放宽等），每题至少 3 次采样，记录通过率而不是单次结果。规划温度作为对照变量，不在本轮改默认配置。
5. 不做：HyDE/伪文档扩展（陌生术语下有害）、更多改写条数（Scholar QA 证明非瓶颈）、RL 训练检索式（违反约束框）。引用扩展进快搜需要先测延迟，另行评估。
