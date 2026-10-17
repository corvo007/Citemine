# 重排模型资料汇编：模型、接口、成本与证据范围

核查日期：2026-10-18。范围：公开官方文档、发布者模型卡、论文入口，以及现有项目代码和历史实验报告。**本次仅收集资料，未调用任何候选模型推理 API，未下载权重、安装依赖、切换默认模型或启动新评测。**

当前可比较的方向包括长文本指令重排、联合候选的 listwise 重排、较小的专用 cross-encoder，以及图文重排。各家榜单的候选集、标签和指标不同，本汇编不据此指定赢家。资料与接入待核项分开记录。

## 项目已有证据

当前实验重排器是 `Qwen/Qwen3-Reranker-8B`。此前在相同 1,261 个候选、42 个问题和每篇最多两条的设置下，Qwen 为 180/420（42.86%），BGE v2-m3 为 169/420（40.24%）；直接相关 work/题为 3.214→3.000。候选池由 Qwen 参与选出，因此这不是无偏的全系统模型竞赛。见 [既有模型对照](../reports/2026-10-17-reranker-model-comparison.md)。

通用“科学证据”重排指令和中文问题翻译也已做过小范围实验，未证明普遍改善。新模型具备 instruction-following 能力，只能说明可表达约束，不说明它已能识别本项目的实验对象、比较组、时间、剂量和直接证据。见 [指令对照](../reports/2026-10-17-controlled-retrieval-relevance.md)、[语言诊断](../reports/2026-10-17-reranker-language-diagnostic.md)。

2026-04-23 的旧记录将少量案例的改善概括为“8B 区分度合格”。该历史判断不能替代当前严格的正文直接证据判分。此次 [全文解析三组收尾](../reports/2026-10-18-upstream-corpus-comparison-final.md) 也没有更换重排器。

## 文本模型与系列

上下文长度按来源原始定义记录：逐对模型一般是 query＋document；listwise 的总窗口还要容纳同组其他候选。模型最大长度、服务默认长度和本地实际发送长度分别核对。

| 模型/系列 | 已核实特征 | 权重/部署信息 | 对本项目仍待确认 |
| --- | --- | --- | --- |
| Qwen3-Reranker 0.6B / 4B / 8B | 文本逐对打分；32K；100+ 语言；自定义指令 | Apache-2.0；Transformers、Sentence Transformers；8B 已在本项目使用 | 同一模型不同服务的模板、截断和数值一致性；参考 [官方模型卡](https://huggingface.co/Qwen/Qwen3-Reranker-8B) |
| Voyage rerank-3 / rerank-3-lite | 2026-09-30 发布；32K；多语言和指令支持；替代 2.5 系列的当前主力 | 托管 API；旧 2.5/2.5-lite 仍列为可用 | 服务文档不同页更新进度不一；未测本地科学证据判别。[发布说明](https://blog.voyageai.com/2026/09/30/rerank-3/)、[模型/限制](https://docs.voyageai.com/docs/reranker) |
| Cohere rerank-v4.0-pro / fast | 多语言；32,768 窗口；支持序列化结构数据；v3.5 是旧版 4K 模型 | 托管服务及私有部署选项；本次未确认公开权重 | API 截断参数与文档 chunking 说明、实际计费路径需对应。[模型](https://docs.cohere.com/v2/docs/rerank)、[长文处理](https://docs.cohere.com/v2/docs/reranking-best-practices) |
| Jina reranker-v3.5 / v3 | v3.5 为 0.6B、131K、多语言 listwise；候选联合注意力，一次前向输出分数；v3 为前代 | v3.5 权重 CC BY-NC 4.0；托管 API；发布者另有 MLX/GGUF | 联合窗口、分批和候选顺序影响；131K 不是每个候选各 131K。[v3.5 模型卡](https://huggingface.co/jinaai/jina-reranker-v3.5)、[v3 论文](https://arxiv.org/abs/2509.25085) |
| Jina reranker-v2-base-multilingual | 278M cross-encoder；8,192；100+ 语言；与 Qwen 基座不同 | CC BY-NC 4.0；API；官方卡有 Transformers.js/ONNX 入口 | 本机运行速度、长段落截断及条件判别未测。[模型卡](https://huggingface.co/jinaai/jina-reranker-v2-base-multilingual)、[服务说明](https://jina.ai/reranker/) |
| zerank-2 | 4B，Qwen3-4B 基座，32,768；厂商声明多语言与指令支持 | 当前权重 Apache-2.0；API；本地输出原始 Yes logit | 本地/API 分值范围、调用格式和校准是否一致。[模型卡](https://huggingface.co/zeroentropy/zerank-2-reranker)、[官方说明](https://www.zeroentropy.dev/rerankers/) |
| Contextual AI rerank-v2-instruct-multilingual-6b | 官方命名 6B；100+ 语言；最高 32K；支持检索约束指令 | CC BY-NC-SA 4.0；Transformers/vLLM 示例；卡内 HF 参数汇总显示 7B | 示例 vLLM 长度设 8192，不能当成已启用 32K；返回 raw logits，模板有专用读出方式。[模型卡](https://huggingface.co/ContextualAI/ctxl-rerank-v2-instruct-multilingual-6b) |
| NVIDIA llama-nemotron-rerank-1b-v2 | 1B 级；双向注意力 cross-encoder；8,192；评估覆盖 26 语言，包括中英日；输出 logits | 当前卡列 OpenMDW-1.1，并列 Llama 3.2 条款信息；NIM/API/本地 | 官方 GPU 路线不证明本机 Mac 可直接高效运行。[模型卡](https://huggingface.co/nvidia/llama-nemotron-rerank-1b-v2) |
| Mixedbread mxbai-rerank-large-v2 / base-v2 | 官方称 1.5B / 0.5B；多语言逐对重排；发布说明写 8K、32K-compatible | v2 权重 Apache-2.0；发布者推理包及 API 示例 | 32K-compatible 不等于已验证本项目 32K 质量或服务已启用该长度。[模型卡](https://huggingface.co/mixedbread-ai/mxbai-rerank-large-v2)、[发布说明](https://www.mixedbread.com/blog/mxbai-rerank-v2) |
| Mixedbread mxbai-rerank-v3.1-listwise | 2026-07-27 更新；联合比较候选、支持自然语言排序指令；v3 名称已退役并映射到 v3.1 | 当前官方示例在 Mixedbread Stores/Search 内使用 | 本次未确认独立通用 rerank API、公开权重、参数量、长度与单价；不能据 v2 接口推断。[当前说明](https://www.mixedbread.com/docs/stores/search/rerank)、[更新记录](https://www.mixedbread.com/docs/changelog) |
| BAAI bge-reranker-v2-m3 | 多语言 cross-encoder，Apache-2.0；本项目已对照过 | FlagEmbedding / Transformers / SiliconFlow；服务会对长文分块取最高分 | 既有局部结果低于 Qwen；服务分块规则也是处理条件，不能只按模型名解释差异。[模型卡](https://huggingface.co/BAAI/bge-reranker-v2-m3)、[服务参数](https://docs.siliconflow.cn/docs/api/rerank-post) |

以上许可证均为核查时官方模型卡的标注；托管服务合同、底座许可和权重许可分别适用，未进行法律解释。参数量采用发布者主文命名，页面自动汇总的舍入差异保留说明。

## 图文重排资料

| 模型 | 已核实输入与长度 | 与当前文本管线的关系 |
| --- | --- | --- |
| Qwen3-VL-Reranker 2B / 8B | 图文/截图/视频混合输入；32K；30+ 语言；指令感知；Apache-2.0 | 现有专用重排接口只传字符串；真实图像能力需要图像及页码来源链。[模型卡](https://huggingface.co/Qwen/Qwen3-VL-Reranker-8B) |
| Jina reranker-m0 | Qwen2-VL-2B 基座，整体约 2.4B；10,240 query＋document；29+ 语言；支持页面图像/文本 | API 文档含图像对象输入；单纯更换名称不会自动传入论文图表。[模型卡](https://huggingface.co/jinaai/jina-reranker-m0) |
| NVIDIA llama-nemotron-rerank-vl-1b-v2 | 整体约 1.7B；文本查询对页面图像、文本或图文；评估 max length=10,240；训练图像配置=2,048 | 返回 logits；支持页面图表，尚无本项目 BNCT 图表证据评测。[模型卡](https://huggingface.co/nvidia/llama-nemotron-rerank-vl-1b-v2) |

这些是独立的多模态重排路线。此前纯文本嵌入优于 VL 嵌入的局部结果，不能直接推出以上图文重排模型在真实图像输入下的表现。

## 价格与部署资料

| 服务 | 本次核实到的价格/计费 | 口径与未确认事项 |
| --- | --- | --- |
| Voyage rerank-3 / lite | $0.05 / $0.02 每百万处理 token | 处理量为 N×query tokens＋全部 document tokens；100 条、每个 query/document 对共 500 token 的示例约 $0.0025 / $0.001。未计税、折扣、重试；不是项目实测费用。[价格页](https://docs.voyageai.com/docs/pricing) |
| ZeroEntropy zerank-2 | 官方产品页列 $0.025/百万 token | API 返回顶层 `total_tokens`，另有按 bytes 的速率限制；低延迟额度用尽可进入 slow 模式。单价与性能声明来自厂商，账户可用性未调用核验。[产品](https://www.zeroentropy.dev/rerankers/)、[API](https://docs.zeroentropy.dev/api-reference/models/rerank) |
| Jina | 按处理 token；公开页提供自助充值、EIS、私有部署三条路径 | 本次静态页面未取得稳定的 v3.5 每百万 token 单价，记为待确认；托管 token 购买不等于本地权重商用许可。[服务和计费说明](https://jina.ai/reranker/) |
| Cohere | 当前价格页列 Model Vault 按实例计费，如 Rerank 4 Medium 为 $5/小时或 $3,250/月 | 这是私有实例口径，不能换算成共享 API 每千次价格；本次未确认适用账户的共享 API 费率。[价格页](https://cohere.com/pricing) |
| SiliconFlow Qwen / BGE | 既有实测保留 token 用量；本次未从公开静态价格页确认对应模型现价 | 不借用别家 Qwen 托管价格，也不将旧记忆单价当成现价。[价格入口](https://www.siliconflow.cn/pricing)、[API](https://docs.siliconflow.cn/docs/api/rerank-post) |
| 开放权重自行部署 | 费用由硬件、内存、并发、输入长度和部署方式决定 | 本次未租机器或测吞吐，不给出虚构每次调用成本；云 GPU 榜单延迟不代表 Mac 延迟 |

Jina 官方组织提供 [v3.5 MLX 实现](https://huggingface.co/jinaai/jina-reranker-v3.5-mlx)，明确面向 Apple Silicon，是已找到的本地部署资料。尚未下载或验证本机兼容、峰值内存、吞吐和质量。其他模型的 PyTorch/vLLM 示例也未在本机复现。

## 接入约束：仅代码核查，未实现

当前 [Provider](../../src/Providers/Reranker/OpenAICompatible.ts) 发送 `query`、字符串 `documents`、`top_n`，读取 `results[index,relevance_score]`；只对名称包含 `Qwen3-Reranker` 的模型传 `instruction`。当前 [调用层](../../src/Services/Query/Reranker.ts) 每批 32 条、并发 2，再合并分数排序；先按配置字符数截断。Schema 默认 4,000 字符，本轮语料实验固定 8,000 UTF-16 单位。模型卡的 token 窗口不能替代这些实际输入限制。

| 接入点 | 已知事实及待核项 |
| --- | --- |
| 普通逐对 API | Jina/Cohere/ZeroEntropy 的部分 JSON 字段相似，但端点、版本、鉴权、用量字段各自核对；本次只读文档，未声称可直接运行 |
| Voyage | REST 使用 `top_k`，响应为 `data`、`usage.total_tokens`；Python SDK 将其转换为 `results`、`total_tokens`。现有适配器使用 `top_n`/`results`，不能只替换 base URL。[官方文档](https://docs.voyageai.com/docs/reranker)、[官方 SDK 转换代码](https://github.com/voyage-ai/voyageai-python/blob/main/voyageai/object/reranking.py) |
| 用量 | 现有 [读取器](../../src/Lib/RerankerScores.ts) 支持 `usage.prompt_tokens`、`usage.total_tokens` 和 `meta.*.input_tokens`；ZeroEntropy 顶层 `total_tokens` 尚不在其中。Cohere search units 也不等于 input tokens |
| listwise | Jina v3.5 联合读取候选，当前任意每 32 条拆批会改变可相互比较的范围。推论：后续如验证，需记录完整候选集合、顺序、批次和窗口策略；不能默认复用逐 query/body 独立分数缓存 |
| 分值尺度 | zerank-2 卡记录 2026-05 起本地返回 raw logits，旧 0–1 形式为 `sigmoid(score/5)`；NVIDIA/Contextual 也输出 logits。旧 Qwen 阈值不可直接搬过去；归一化到 0–1 本身不证明“直接证据概率”已校准 |
| 长文处理 | SiliconFlow BGE 内部分块取最高分；Cohere best-practices 描述多块取最大值，而 v2 API 页另列 `max_tokens_per_doc` 默认 4096；Voyage 默认允许截断。模型、服务、客户端三层长度策略都需要具体记录。[Cohere API](https://docs.cohere.com/v2/reference/rerank) |
| 指令 | 各模型把指令放在独立字段、query 前后或专用模板的方式不同。模型支持不等于当前 Provider 已正确传递；应保留使用者问题，避免将冻结评估答案或判据变成模型输入 |
| 图文 | 当前 `documents: string[]` 不承载原始页面图像。未来若测试图文，应保持图像、页码及被判分证据一致；本次不扩展接口 |

上述是资料与代码契约之间的差异记录，不是已完成的迁移工作。

## ES 自带与托管重排资料

Elastic 自研 `.rerank-v1` 是 184M DeBERTa 类 cross-encoder。当前官方文档仍标 technical preview，限定英语、512 token；支持 Stack 8.17+，需要适用订阅或试用及至少 4GB ML 节点。对中文问句和较长科学段落，这些限制需要先解决；ES 自带不构成质量更高的证据。[Elastic Rerank 文档](https://www.elastic.co/docs/explore-analyze/machine-learning/nlp/ml-nlp-rerank)

ES 也能通过 inference endpoint 调用外部模型，并用 `text_similarity_reranker` 排序；EIS 已提供 Jina 托管模型。ES 集成层、模型本身、收费服务是不同选择。本次未启动 EIS、注册端点或改动本地 ES；本地开源部署拥有检索能力，不代表自动拥有全部云端模型和订阅功能。[语义重排](https://www.elastic.co/docs/solutions/search/ranking/semantic-reranking)、[retriever API](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/retrievers/text-similarity-reranker-retriever)、[Jina/EIS 官方公告](https://ir.elastic.co/News--Events/news/news-details/2026/Elastic-Adds-High-Precision-Multilingual-Reranking-to-Elastic-Inference-Service-with-Jina-Models/default.aspx)

## 已收集论文与后续阅读入口

本节已核查题录、摘要及相应模型卡/官方说明；下列 PDF 为全文入口，不声称已完成每篇全文批判性评审。论文结果属于作者公开评测，不是本项目复现。

| 论文 | 与当前问题有关的资料 | 全文入口 |
| --- | --- | --- |
| [Qwen3 Embedding: Advancing Text Embedding and Reranking Through Foundation Models](https://arxiv.org/abs/2506.05176) | 当前重排器的训练、尺寸和多语言依据；应区分 embedding 榜单与 reranking 榜单 | [PDF](https://arxiv.org/pdf/2506.05176) |
| [Qwen3-VL-Embedding and Qwen3-VL-Reranker](https://arxiv.org/abs/2601.04720) | 图文和跨模态输入路线；图像输入与纯文本输入分别看 | [PDF](https://arxiv.org/pdf/2601.04720) |
| [jina-reranker-v3: Last but Not Late Interaction for Listwise Document Reranking](https://arxiv.org/abs/2509.25085) | 候选之间的交互方式；区别于逐对打分和 ColBERT 式后期交互 | [PDF](https://arxiv.org/pdf/2509.25085) |
| [jina-reranker-v3.5: An Efficient Listwise Reranker with Hybrid Attention and Self-Distillation](https://arxiv.org/abs/2607.18152) | 0.6B、混合注意力、结构化数据/多领域训练，含 medical；含医疗训练不保证 BNCT 条件判别 | [PDF](https://arxiv.org/pdf/2607.18152) |
| [zELO: ELO-inspired Training Method for Rerankers and Embedding Models](https://arxiv.org/abs/2509.12541) | 排序监督与连续相关性分数的训练依据；论文主体介绍 zerank-1，不能当成 zerank-2 全部细节报告 | [PDF](https://arxiv.org/pdf/2509.12541) |
| [ProRank: Prompt Warmup via Reinforcement Learning for Small Language Models Reranking](https://arxiv.org/abs/2506.03487) | 小模型的指令理解与细粒度打分训练；由 Mixedbread v2 模型卡关联 | [PDF](https://arxiv.org/pdf/2506.03487) |
| [FollowIR: Evaluating and Teaching Information Retrieval Models to Follow Instructions](https://arxiv.org/abs/2403.15246) | 从专业相关性判据构建指令变化评测，贴近“同主题但缺少必要条件”的失败类型 | [PDF](https://arxiv.org/pdf/2403.15246)、[作者代码](https://github.com/orionw/FollowIR) |
| [BRIGHT: A Realistic and Challenging Benchmark for Reasoning-Intensive Retrieval](https://arxiv.org/abs/2407.12883) | 复杂问题的推理相关性；普通语义匹配榜单不足以刻画这一难度 | [PDF](https://arxiv.org/pdf/2407.12883)、[作者项目](https://brightbenchmark.github.io/) |
| [Beyond Content Relevance: Evaluating Instruction Following in Retrieval Models](https://arxiv.org/abs/2410.23841) | InfoSearch 将内容相关性与来源、语言等属性约束区分；提供约束满足的评估视角 | [PDF](https://arxiv.org/pdf/2410.23841) |

## 阅读厂商结果时保留的限定

1. Voyage 3 的发布评测使用多个第一阶段检索器及 95 个数据集；Jina v3.5 主表采用其自己的嵌入模型 top-100；Mixedbread v2 使用 BM25；zerank-2 模型卡采用 OpenAI text-embedding-3-small top-100。这些来源已在上表链接，不能把表格数值拼成统一名次。
2. nDCG@10 衡量排序的分级收益，本项目 direct P@10 只把 grade 2 计为直接证据。医疗子集 nDCG 高，不表示 BNCT 前十条有同等比例的直接证据。
3. Jina v3.5 自己的同组表中，BEIR 高于 Qwen3-4B，MIRACL/RTEB 则低于 Qwen3-4B。公开结果本身也有任务权衡，没有支持“小模型一定弱”或“最新一定全面更强”的单一结论。[该模型卡评测表](https://huggingface.co/jinaai/jina-reranker-v3.5)
4. 发布者报告的 medical/STEM、instruction-following 或“校准”能力都没有在本项目候选上核验。尚未发现可直接证明本项目实体、剂量、比较关系及来源多样性都改善的公开证据。

## 尚缺的资料和本轮停止点

未确认项包括各账户实际额度与地区可用性、部分服务现价、不同服务的确切输入模板、服务内部截断/分块、Mac 实际内存/延迟、listwise 跨批分值稳定性，以及模型在本项目直接证据判据下的效果。文档冲突保留为未确认，不靠猜测填齐。

本轮完成资料汇编及接口核查。未启动模型比较、微调、下载或部署，也未把研究资料中的建议写入生产配置。
