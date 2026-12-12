# 致谢与参考文献：设计中借鉴的论文、开源项目与数据服务

> 日期：2026-12-05
> 状态：2026-12-11 用户决定不做（不再推进 §4 合规项、README/文档站致谢落地），已移出待办，仅保留调研归档
> 用途：开源发布时的公开致谢页与 README 致谢段（`docs/plans/2026-11-23-open-source-release.md` §9）
> 来源：12-05 会话（用户问产品参考了多少论文与来源，随后要求整理成发布时的致谢）
> 附件：`attachments/credits-2026-12-05/`（逐条结构化数据，含每条的 docs 出处行号）

## 1. 结论

- **论文**：`docs/` 中以链接、编号或「作者 + 年份」出现的候选共 432 篇（去重后）。其中 272 篇确实影响了设计，建议列入致谢；这 272 篇共有约 1,519 位作者（另有 25 篇缺作者信息，未计入）。
  - 列入的 272 篇中，方法被直接采用 61 篇，作为判断依据 172 篇，评估后未采用 37 篇，仅作背景 2 篇。
  - 未列入的 160 篇主要是测试样本论文（22 篇）、用于统计结构的综述样本、竞品自写的论文（6 篇）、提示词中的占位引用（5 篇）与只在列表里出现的背景文献。
- **开源项目**：`docs/` 链接了 247 个 GitHub 仓库。建议公开致谢 36 个，其中 7 个使用了其代码、模型或数据，29 个借鉴了设计或提炼了领域知识。另有 3 个移植过代码、但不宜公开点名（见 §4）。其余为竞品、只链接了某个 issue 的、运行时依赖（归第三方许可证清单）与无关项目。
- **数据服务**：实际调用的外部数据服务 39 个，可公开列出 36 个；其中 12 个条款要求署名，10 个希望署名。
- **对外口径建议**：「CiteMine 的设计参考了约 270 篇论文（来自约 1,500 位研究者）与 36 个开源项目，并使用了 36 个公开数据服务。」每一项都能对到本页条目。

## 2. 做法

1. 用脚本从 `docs/` 全部 Markdown 中抽出 arXiv、DOI、PMC、PMID、ACL Anthology、OpenReview 与会议论文链接，元数据经 arXiv API、OpenAlex、Crossref 与 NCBI 核对；另抽出只写了「作者 + 年份」的引用与 GitHub 仓库链接。
2. 逐条阅读引用处上下文，判断每条的角色（方法依据、写作范本、测试样本、竞品）、所属模块、是否被采用，并用一句话写明它影响了哪个设计决定。这一步由便宜模型批量完成，再由中档模型逐条校对措辞与归类。
3. 对实际调用的数据服务逐家核对使用条款中关于署名的原文。
4. 每条都保留了 `docs/` 中的出处行号，便于日后复查；结构化数据在附件中。

**已发现并更正的 docs 编号错误**（docs 原文未改）：
- `docs/plans/2026-03-24-query-routing-and-library-analysis.md` 中 RouteLLM、ScholarQA、SPECTER2、AutoMix 与「RAG-Router」所附编号指向的都是别的论文；其中「RAG-Router」所指的论文没有找到。
- PMC5619683 不是 Mensh 与 Kording 的《Ten simple rules for structuring papers》，正确出处为 doi:10.1371/journal.pcbi.1005619。
- `openreview:jzkpwcj200` 实为另一篇，docs 本意是 Mizrahi 等的《State of What Art?》（TACL 2024）。
- arXiv 2605.24297（专利嵌入基准）已被撤稿，不列入。

## 3. 致谢草稿

### 3.1 论文（272）

#### 检索与重排（35）

- Lin（2009）. Is searching full text more effective than searching abstracts? BMC Bioinformatics.  
  其显示段落级检索明显优于仅摘要检索，而整篇全文作为单位效果不稳定，因此检索单位取段落。
- Boudin（2010）. Clinical Information Retrieval using Document and PICO Structure. NAACL HLT 2010.  
  其显示自动识别的 PICO 标签用作排序权重只带来约 0.5% 的 MAP 提升，我们因此撤掉了按句子功能调整排序的校准器。
- Kusupati（2022）. Matryoshka Representation Learning. arXiv preprint.  
  其为嵌入维度可截断提供依据，支持对 4096 维向量截断后再评估低维检索质量，无需重新嵌入。
- Askari（2023）. Injecting the BM25 Score as Text Improves BERT-Based Re-rankers. ECIR 2023.  
  其在文档前拼接 BM25 分数的做法被评估，因 Qwen3-Reranker 未经验证能否处理数字而未采用。
- Bruch（2023）. An Analysis of Fusion Functions for Hybrid Retrieval. ACM Transactions on Information Systems.  
  其比较了混合检索的融合函数，发现凸组合优于倒数排名融合；我们目前仍使用倒数排名融合，尚未改用凸组合。
- Chen（2023）. Dense X Retrieval: What Retrieval Granularity Should We Use? EMNLP 2024.  
  其以自洽命题为检索单位并映射回原文段落的思路，被用于设计证据卡片试点。
- Liu（2023）. Lost in the Middle: How Language Models Use Long Contexts. arXiv preprint.  
  其发现长上下文中间位置的信息容易被忽略，支持以较小分块检索，再把相关片段交给模型阅读。
- Lála（2023）. PaperQA: Retrieval-Augmented Generative Agent for Scientific Research. arXiv preprint.  
  其是科研文献问答代理的早期代表工作，我们的学术代理调研以它为起点。
- Ni（2023）. A Comparative Study of Training Objectives for Clarification Facet Generation. arXiv preprint.  
  其指出只凭问题零样本生成的方面容易泛化或重复问题原词，因此设计中需要一步编辑去掉这类方面。
- Thomas（2023）. Large language models can accurately predict searcher preferences. arXiv.  
  其显示大模型判断相关性的结果与搜索者本人的偏好接近，我们将其作为用大模型判断证据相关性的方法依据。
- Günther（2024）. Late Chunking: Contextual Chunk Embeddings Using Long-Context Embedding Models. arXiv preprint.  
  其先整篇嵌入再切分的做法需要 token 级输出，与当前标准嵌入接口不兼容，因此未采用。
- Higgins（2024）. Cochrane Handbook for Systematic Reviews of Interventions, version 6.5. Cochrane.  
  其第 4 章建议检索式通常包含 2 到 3 个概念，结局与比较对象一般不作为检索条件，我们据此设计检索式的结构。
- Lee（2024）. Enhanced Facet Generation with LLM Editing. arXiv preprint.  
  其用 LLM 编辑生成的方面来去掉泛化和重复原问题的项，支持在查询方面生成后增加一步编辑。
- Qu（2024）. Is Semantic Chunking Worth the Computational Cost? arXiv preprint.  
  其实验显示语义分块相对固定长度分块收益不稳定，因此我们保留按长度与句子边界切分，不做语义分块。
- Skarlinski（2024）. Language agents achieve superhuman synthesis of scientific knowledge. arXiv preprint.  
  其引文追溯方法被借鉴，高分证据触发引用网络扩展，用于提高溯源归因的召回。
- Staudinger（2024）. A Reproducibility and Generalizability Study of Large Language Models for Query Generation. arXiv preprint.  
  其复现显示 LLM 生成的检索式单次结果方差大、括号错误多，因此检索式由代码从结构化概念编译，且不依赖单次采样评估。
- Ammann（2025）. Question Decomposition for Retrieval-Augmented Generation. arXiv preprint.  
  其显示问题本身已经具体时拆解反而有害，因此拆子问题检索须保留原问题并配合重排，具体问题不做拆解。
- Bhat（2025）. Rethinking Chunk Size For Long-Document Retrieval: A Multi-Dataset Analysis. arXiv preprint.  
  其显示最优分块长度随查询类型变化，支持我们维持 4000 字符上限，并通过改进切分质量而非增大分块来提升召回。
- Chen（2025）. Beyond Chunking: Discourse-Aware Hierarchical Retrieval for Long Document Question Answering. arXiv preprint.  
  其基于修辞结构树的分层检索被评估，因缺少把语篇标签用作排序先验的验证，我们暂不引入。
- Dhasade（2025）. Efficient Federated Search for Retrieval-Augmented Generation using Lightweight Routing. ACM MLSys Workshop 2025.  
  其用轻量分类器选择检索来源的思路被评估，因需要训练数据、对当前规模过于复杂而未采用，仅作为领域路由的概念参考。
- Gomez-Cabello（2025）. Comparative Evaluation of Advanced Chunking for Retrieval-Augmented Generation in Large Language Models for Clinical Decision Support. Bioengineering (Basel).  
  其临床研究显示结构感知的自适应分块准确率明显高于固定字符切分，支持我们按章节与段落边界切分全文。
- He（2025）. PaSa: An LLM Agent for Comprehensive Academic Paper Search. ACL 2025.  
  其显示引文扩展是召回的最大杠杆，据此我们接入引用回退并评估快搜是否值得调用引文扩展。
- Lu（2025）. Pathway to Relevance: How Cross-Encoders Implement a Semantic Variant of BM25. EMNLP 2025.  
  其发现交叉编码器会隐式学到类似 BM25 的加权，据此判断重排无法挽回检索阶段已丢失的段落。
- Singh（2025）. Ai2 Scholar QA: Organized Literature Synthesis with Attribution. arXiv preprint.  
  其规划只输出少量改写，质量主要来自段落检索与重排，据此我们不再增加改写数量，改进重心放在重排和结构约束。
- Teijema（2025）. Large-scale simulation study of active learning models for systematic reviews. International Journal of Data Science and Analytics.  
  其大规模模拟显示不同阶段的最优模型并不相同，支持对反馈学习做多基线评估，而不假定某一类模型总是更好。
- Wang（2025）. jina-reranker-v3: Last but Not Late Interaction for Listwise Document Reranking. arXiv preprint.  
  其列表式重排会因批次划分改变候选之间可比较的范围，因此我们不默认复用逐条独立分数的缓存，并记录窗口与批次策略。
- Wang（2025）. AutoBool: An Reinforcement-Learning trained LLM for Effective Automated Boolean Query Generation for Systematic Reviews. EACL 2026.  
  其要求检索式结果数在合理区间内，否则重新生成，据此在线检索零结果时应逐步放宽概念组，而不是直接返回空。
- Zhang（2025）. Qwen3 Embedding: Advancing Text Embedding and Reranking Through Foundation Models. arXiv preprint.  
  其嵌入与重排模型的训练和尺寸依据，是当前选用 Qwen3-Reranker-8B 作为重排器的主要参照。
- Zhong（2025）. Reason to Retrieve: Enhancing Query Understanding through Decomposition and Interpretation. arXiv preprint.  
  其显示碎片化子查询会降低效果，因此稠密检索保留完整问题，只有关键词路线才做同义词扩展。
- Dou（2026）. UniFAR: A Unified Facet-Aware Retrieval Framework for Scientific Documents. arXiv preprint.  
  其训练出的面向方面的编码器依赖额外训练，我们未采用，只作为语篇标签与检索关系讨论中的对照。
- Kuehlkamp（2026）. Does Document Structure Help Dense Retrieval? A Placebo-Controlled Ablation of Four Mechanisms Across Two Corpora. arXiv preprint.  
  其消融显示把标题拼进段落小幅有益、按章节先筛后排有害，我们因此不让语篇标签自动改变排序，只作为主动选择的筛选。
- Li（2026）. Qwen3-VL-Embedding and Qwen3-VL-Reranker: A Unified Framework for State-of-the-Art Multimodal Retrieval and Ranking. arXiv preprint.  
  其图文统一检索路线被评估，因当前接口只接受字符串文档，本次不扩展图像输入，未采用。
- Liu（2026）. Disco-RAG: Discourse-Aware Retrieval-Augmented Generation. ACL 2026.  
  其篇章图与规划蓝图方法被评估，因需要改造生成侧且未验证标签先验，我们暂不采用。
- Nasika（2026）. jina-reranker-v3.5: An Efficient Listwise Reranker with Hybrid Attention and Self-Distillation. arXiv preprint.  
  其被评估为候选重排器，因权重许可为 CC BY-NC，且医学领域训练不保证条件判别，我们未采用。
- Sahu（2026）. Rethinking Literature Search Evaluation: Deep Research Helps, and Human Citation Lists Are Not a Ground Truth. arXiv preprint.  
  引文扩展把召回率从 20% 左右提升到 80% 以上，我们据此把引文扩展视为提高召回的最大杠杆，并不再以人类引用列表作为金标准。

#### PDF 与表格解析（17）

- Ha（1995）. Recursive X-Y cut using bounding boxes of connected components. International Conference on Document Analysis and Recognition.  
  其递归 XY-cut 是经典的版面阅读顺序算法，我们在比较阅读顺序方案时以它为基线。
- Nassar（2022）. TableFormer: Table Structure Understanding with Transformers. CVPR 2022.  
  其在科研 PDF 表格上的结构识别表现居前，但可用的社区 ONNX 模型只是占位文件，无法使用，因此我们改用 TATR 做表格结构识别。
- Ouyang（2024）. OmniDocBench: Benchmarking Diverse PDF Document Parsing with Comprehensive Annotations. CVPR 2025.  
  独立基准 PureDocBench 发现其 12.08% 的评分区块标注有误，我们因此在 OCR 模型比较中不把它的榜单排名当作定论。
- Ciancone（2025）. ChunkNorris: A High-Performance and Low-Energy Approach to PDF Parsing and Chunking. arXiv preprint.  
  其评测只用通用文档的检索召回，测不出表格与阅读顺序，因此我们不跟进，已有的检索回归测试也覆盖了这类评测方式。
- Cui（2025）. PaddleOCR 3.0 Technical Report. arXiv preprint.  
  其 OCR 模型未被采用，但它的单元格检测器被列为合并 TATR 拆行的第二意见候选，尚未验证。
- Hou（2025）. TABLET: Table Structure Recognition using Encoder-only Transformers. arXiv preprint.  
  其错误分析把合并与拆分错误列为首要类别，同时目前没有公开证据显示哪个模型在单元格拆行问题上优于 TATR。
- Khang（2025）. TFLOP: Table Structure Recognition Framework with Layout Pointer Mechanism. arXiv preprint.  
  其设计最贴近把多个文字框映射到同一单元格的问题，但许可证为 CC BY-NC 且没有公开权重，因此我们未采用。
- Liu（2025）. XY-Cut++: Advanced Layout Ordering via Hierarchical Mask Mechanism on a Novel Benchmark. arXiv preprint.  
  其提出对跨栏元素做预遮罩等改进，使 XY-Cut 在复杂版面上更好地恢复阅读顺序，我们评估阅读顺序算法时将其作为参照。
- Niu（2025）. MinerU2.5: A Decoupled Vision-Language Model for Efficient High-Resolution Document Parsing. arXiv preprint.  
  其 VLM 在裁好的单表上 TEDS 约 89，低于专用表格模型的约 96.5，因此我们不用 VLM 做表格结构识别。
- Siebenschuh（2025）. AdaParse: An Adaptive Parallel PDF Parsing and Resource Scaling Engine. MLSys 2025.  
  其架构绑定 HPC 无法在桌面版运行，但在 born-digital 论文上文字层的 BLEU 高于 Nougat，佐证我们只对坏区域做 OCR 的方向。
- Smock（2025）. PubTables-v2: A new large-scale dataset for full-page and multi-page table extraction. arXiv preprint.  
  其大规模表格数据集可用于微调 TATR，我们据此以 TATR-v1.1 为起点做温和微调，并挑选含复杂表头的样本。
- Soric（2025）. Benchmarking Table Extraction from Heterogeneous Scientific PDF Documents. KDD 2026.  
  其端到端评测显示 CPU 档的 Docling 与 3B 的 MonkeyOCR、商业的 Mathpix 打平，因此表格结构是 docext 最可能输给同档对手的维度，需要配对比较。
- Sun（2025）. PP-DocLayout: A Unified Document Layout Detection Model to Accelerate Large-Scale Data Construction. arXiv preprint.  
  其版面检测模型在我们的版面评测中表现合适，OCR 流程的版面模型因此采用 PP-DocLayout 系列。
- Foppiano（2026）. Layout-Guided Masking for GROBID: Lightweight Structural Gains in Large-Scale Scientific PDF Ingestion. arXiv preprint.  
  其报告的 GROBID 加版面遮罩数字，是我们计划在 JATS 评测中对照的基准，尚未运行。
- Li（2026）. How Far Is Document Parsing from Solved? PureDocBench: A Source-Traceable Benchmark across Clean, Degraded, and Real-World Settings. arXiv preprint.  
  其核查发现单一榜单的排序不可靠，我们据此在 OCR 选型时依赖自己的配对评测，而不只看公开排名。
- Xu（2026）. MinerU-Popo: Universal Post-Processing Model for Structured Document Parsing. arXiv preprint.  
  其后处理模型需要 GPU 运行 4B VLM，违反桌面版约束，我们不跟进；它的 PostDocBench 子任务定义可用于日后量化跨页续接准确率。
- Zhang（2026）. PP-OCRv6: From 1.5M to 34.5M Parameters, Surpassing Billion-Scale VLMs on OCR Tasks. arXiv preprint.  
  其报告的印刷体识别率为 91 至 94%，低于文字层直读的无损结果，因此我们不用 OCR 替换 born-digital 论文的文字层。

#### 证据筛选与语篇标签（28）

- Teufel（2002）. Summarizing Scientific Articles: Experiments with Relevance and Rhetorical Status. Computational Linguistics.  
  其提出按修辞功能给论文句子分类的 argumentative zoning，是我们语篇标签体系的理论来源。
- Agarwal（2009）. Automatically classifying sentences in full-text biomedical articles into Introduction, Methods, Results and Discussion. Bioinformatics.  
  其发现句子所在章节与句子功能有两到三成不一致，支持我们把章节归属与句子功能分成两个维度，模型只判功能。
- Robinson（2011）. A systematic examination of the citation of prior research in reports of randomized, controlled trials. Annals of Internal Medicine.  
  其显示随机对照试验报告引用同题已有试验的中位数仅约 21%，说明作者对已有工作了解有限，我们因此不直接采信作者对研究空白的自述。
- Jergas（2015）. Quotation accuracy in medical journal articles-a systematic review and meta-analysis. PeerJ.  
  其荟萃分析显示医学期刊引文错误率约 25%，我们据此把回答中误用转述列为待测问题，实测误用率低于 5%，因此没有改提示词。
- Joulin（2016）. Bag of Tricks for Efficient Text Classification. EACL 2017.  
  其与同类工作显示，n-gram 线性模型在中等难度任务上与 Transformer 只差 0 至 3 分，我们因此只分发哈希 n-gram 模型。
- Dernoncourt（2017）. PubMed 200k RCT: a Dataset for Sequential Sentence Classification in Medical Abstracts. IJCNLP 2017.  
  其规范的五类标准修辞标签，是语篇标签体系与分类器重训的参照标准。
- Jin（2018）. Hierarchical Neural Networks for Sequential Sentence Classification in Medical Scientific Abstracts. EMNLP 2018.  
  其分层模型显示相邻句上下文有助于医学摘要的句子分类，与另两项研究一起使我们在学生模型输入中加入前后句。
- Kilicoglu（2018）. Automatic recognition of self-acknowledged limitations in clinical research literature. Journal of the American Medical Informatics Association.  
  其显示局限句的二分类标注可靠而子类型不可靠，我们因此只标“是否为本研究局限”，不再细分局限类型。
- Tong（2018）. Neyman-Pearson classification algorithms and NP receiver operating characteristics. Science Advances.  
  我们按其 Neyman-Pearson 方法在留出的证据段上定非证据过滤阈值，保证误删证据不超过 1% 的把握达到 95%。
- Cohan（2019）. Pretrained Language Models for Sequential Sentence Classification. EMNLP-IJCNLP 2019.  
  其显示短窗口的相邻句上下文即可提升序列句子分类，我们据此让学生模型带前后句，并把其多句窗口做法列为对比方案。
- Grenander（2019）. Countering the Effects of Lead Bias in News Summarization via Multi-Stage Training and Auxiliary Losses. EMNLP-IJCNLP 2019.  
  其在新闻摘要任务中观察到位置捷径损害迁移，与我们的探针结果一致，我们因此去掉了语篇分类器输入中的位置标记。
- Edwards（2020）. Go Simple and Pre-Train on Domain-Specific Corpora: On the Role of Training Data for Text Classification. COLING 2020.  
  其显示简单模型在不少文本分类任务上接近预训练模型，支持我们用 n-gram 线性模型而不是小编码器识别非证据段落。
- Brack（2021）. Cross-Domain Multi-Task Learning for Sequential Sentence Classification in Research Papers. JCDL 2022.  
  其实验显示相邻句上下文带来 3 至 8 分 F1 增益，我们因此让语篇分类器的输入带上前后句，实测 κ 提高约 6 个点。
- Lahav（2021）. A Search Engine for Discovery of Scientific Challenges and Directions. AAAI 2022.  
  这是唯一把“挑战与方向”做成检索并做过用户研究的工作，我们据此把空白与局限标签做成深度研究的检索条件，不再向写作模型注入清单。
- Shen（2021）. VILA: Improving Structured Content Extraction from Scientific PDFs Using Visual Layout Groups. Transactions of the Association for Computational Linguistics.  
  其实验显示纯文本特征难以识别脚注类区块，我们因此在非证据段落分类器中加入页码、相对位置等结构特征；I-VILA 本身未采用。
- Muennighoff（2022）. MTEB: Massive Text Embedding Benchmark. EACL 2023.  
  我们按 MTEB 分类评测的冻结向量加逻辑回归协议试做了非证据段落分类头，实测明显不如 n-gram 模型，最终未采用。
- Pfitzmann（2022）. DocLayNet: A Large Human-Annotated Dataset for Document-Layout Analysis. KDD 2022.  
  其说明作者与单位往往只能靠文字区分，所以版面类别中没有这两类；我们因此在版面标签之外另训文本分类器，识别这类非证据段落。
- Boguslav（2023）. Creating an ignorance-base: Exploring known unknowns in the scientific literature. Journal of Biomedical Informatics.  
  其作者明言未检查文中的空白后来是否被回答，我们因此在抽检空白句时加入“按库内后来的论文看是否仍未解决”一项。
- Schrader（2023）. MuLMS-AZ: An Argumentative Zoning Dataset for the Materials Science Domain. CODI 2023 (Workshop on Computational Approaches to Discourse).  
  其细类标注一致性偏低（动机 0.44、解释 0.39），支持我们先细分九类，再把在人工标注测试集上一致率低于 0.7 的两类合并。
- Abolghasemi（2024）. Evaluation of Attribution Bias in Generator-Aware Retrieval-Augmented Large Language Models. arXiv preprint.  
  其发现提示词中的作者标签会改变归属准确率，因此语篇标签进入提示词前需先核对方向偏差。
- Bucher（2024）. Fine-Tuned 'Small' LLMs (Still) Significantly Outperform Zero-Shot Generative AI Models in Text Classification. arXiv preprint.  
  其显示零样本生成模型的文本分类明显不如微调的小模型，我们因此不用零样本 LLM 或重排器做非证据段落过滤。
- Faizullah（2024）. LimGen: Probing the LLMs for Generating Suggestive Limitations of Research Papers. ECML PKDD 2024.  
  其报告许多论文把未来展望写成局限，我们因此为“本研究局限”“未来工作”“研究空白”自定边界规则并写入标注说明。
- Lan（2024）. Multi-label Sequential Sentence Classification via Large Language Model. Findings of EMNLP 2024.  
  其数据中多功能句约占 5.7%，与 MuLMS-AZ 的 11.6% 一起支持我们采用“主标签加可选副标签”的标注方式。
- Lan（2024）. Automatic categorization of self-acknowledged limitations in randomized controlled trial publications. Journal of Biomedical Informatics.  
  其对随机对照试验局限类型的标注一致性只有 0.30 至 0.61，与 Kilicoglu 等一起使我们只做局限二分类，不分子类。
- Suray（2024）. How the Future Works at SOUPS: Analyzing Future Work Statements and Their Impact on Usable Security and Privacy Research. arXiv preprint.  
  其统计显示未来工作陈述很少被后续研究实现，我们因此让空白与展望句附带论文年份，并提示核对后来的论文。
- Bolaños（2025）. Modelling and Classifying the Components of a Literature Review. arXiv preprint.  
  其专家对“研究空白”“局限”的标注一致性仅为 0.78 与 0.75，我们因此放弃 95% 的目标，改为这三类句子精确率不低于 0.80 的验收标准。
- Liu（2025）. Lightweight Baselines for Medical Abstract Classification: DistilBERT with Cross-Entropy as a Strong Default. MLNLP 2025.  
  其主张交叉熵是医学摘要分类的稳妥默认，我们因此只把 focal 损失列为对比方案，实测无收益后最终采用交叉熵。
- Salem（2025）. GAPMAP: Mapping Scientific Knowledge Gaps in Biomedical Literature Using Large Language Models. arXiv preprint.  
  其显示作者认定属实的研究空白中只有 56% 仍未解决，因此空白标签需附带是否过时的核对。

#### 深度研究：规划与工具调用（20）

- Jiang（2023）. LLMLingua: Compressing Prompts for Accelerated Inference of Large Language Models. arXiv preprint.  
  选择性压缩可大幅缩短上下文，但压缩后是否保真需要单独验证，因此我们没有直接引入这类压缩工具。
- Le（2023）. RxNorm for drug name normalization: a case study of prescription opioids in the FDA adverse events reporting system. Frontiers in bioinformatics.  
  其说明 RxNorm 可把品牌名解析到成分，但成分 RxCUI 不能直接与 openFDA 的产品编码做等值连接，我们据此修正了药名归一化的设计。
- Sui（2023）. Table Meets LLM: Can Large Language Models Understand Structured Table Data? A Benchmark and Empirical Study. arXiv preprint.  
  其格式对比结论随模型变化，且与 TQA-Bench 的名次相反，我们因此不据单篇论文选定领域数据库的默认格式，以实测为准。
- Fourney（2024）. Magentic-One: A Generalist Multi-Agent System for Solving Complex Tasks. arXiv preprint.  
  其外层任务账本与内层进度账本的设计，以及移除账本后 GAIA 性能下降约 31% 的消融结果，是我们评估深度研究替代架构时判断规划状态是否需要结构化保存的依据。
- Hsieh（2024）. RULER: What's the Real Context Size of Your Long-Context Language Models? COLM 2024.  
  简单的“大海捞针”测试会高估长上下文能力，我们据此不以单一检索测试判断上下文窗口是否足够。
- Jiang（2024）. LongLLMLingua: Accelerating and Enhancing LLMs in Long Context Scenarios via Prompt Compression. ACL 2024.  
  位置感知的重排与选择性压缩可在长上下文场景中提效，我们与 LLMLingua 一并视为压缩方案的候选，但没有采用。
- Qiu（2024）. TQA-Bench: Evaluating LLMs for Multi-Table Question Answering. arXiv preprint.  
  其多表问答的格式结论与 Table Meets LLM 方向相反，我们据此不把格式结论当作定论，默认读法的取舍以实测为准。
- Xu（2024）. Retrieval meets Long Context Large Language Models. ICLR 2024.  
  较短的上下文配合检索，可在多项任务上接近更长上下文的效果并显著降低计算量，支持深度研究在写作阶段用检索控制上下文长度。
- Xu（2024）. RECOMP: Improving Retrieval-Augmented LMs with Context Compression and Selective Augmentation. ICLR 2024.  
  选择性压缩与摘要压缩可在特定问答任务上大幅缩短上下文，但保真度需要单独验证，因此我们没有直接采用压缩方案。
- Gao（2025）. ToolUniverse: An open platform for democratizing AI scientists. arXiv preprint.  
  其代码注释记录了投影时丢字段的回归，占位样例也掩盖了问题，我们据此要求每个领域数据库带真实 ID 的冒烟样例，并不在各库说明中写跨库路由。
- Hu（2025）. Step-DeepResearch Technical Report. arXiv preprint.  
  其引用保留式摘要在压缩研究笔记时保留全部链接与引用标记，我们据此在上下文压缩中保留原始引用，并把深度研究的工具按原子能力拆分。
- Lei（2025）. MCPVerse: An Expansive, Real-World Benchmark for Agentic Tool Use. arXiv preprint.  
  其显示 Claude 在 220 个工具规模下表现仍与少量工具持平，我们据此认为工具数量本身不构成引入原生 tool search 的理由，分层触发改由实测比率决定。
- Liu（2025）. Budget-Aware Tool Use Enables Effective Agent Scaling. arXiv preprint.  
  其四档预算策略被用于深度研究的工具调用预算，每步告知已用与剩余预算，使预算紧张时只做成本最低的动作。
- Nguyen（2025）. MA-RAG: Multi-Agent Retrieval-Augmented Generation via Collaborative Chain-of-Thought Reasoning. arXiv preprint.  
  其结果显示 8B 小模型配合专职角色分工可超过更大的通用模型，我们据此在深度研究中采用多角色分工的架构。
- Pan（2025）. KVFlow: Efficient Prefix Caching for Accelerating LLM-Based Multi-Agent Workflows. arXiv preprint.  
  其量化显示多代理场景下缓存未命中率比单代理高 1.83 至 2.19 倍，我们据此把前缀缓存稳定性列为深度研究多步代理的优化重点。
- Rawat（2025）. Pre-Act: Multi-Step Planning and Reasoning Improves Acting in LLM Agents. arXiv preprint.  
  其报告目标完成率为 0.64，高于 ReAct 的 0.32，支持先规划再行动优于逐步反应，是我们评估深度研究规划结构的依据之一。
- Kutschka（2026）. Notation Matters: A Benchmark Study of Token-Optimized Formats in Agentic AI Systems. arXiv preprint.  
  其结果与 Sui 等、TQA-Bench 一样显示格式效果随模型而变，我们因此把格式选择留给实测，不预设某种格式胜出。
- Li（2026）. SkillsBench: Benchmarking How Well Agent Skills Work Across Diverse Tasks. arXiv preprint.  
  其结果显示人写的技能平均提升约 16 个百分点，模型自生成的技能无收益，且有效技能含工具细节与踩坑经验，我们据此判断领域技能应写具体经验而非教科书知识。
- Lumer（2026）. Don't Break the Cache: An Evaluation of Prompt Caching for Long-Horizon Agentic Tasks. arXiv preprint.  
  其结论是不修改历史消息收益最大，我们据此确立前缀缓存的优化顺序，缓存命中率从 40% 提升到 81%。
- Zhang（2026）. What Does Skill Lift Actually Measure? A Source-Code-Level Audit and Noise-Aware Reanalysis of SkillsBench. arXiv preprint.  
  其复核把 SkillsBench 的提升修正为约 15 个百分点，且 83 个任务中只有 30 个显著变好，我们据此不把单一基准的提升数字当作结论。

#### 深度研究：写作与综述方法（86）

- Sacks（1982）. Randomized versus historical controls for clinical trials. The American Journal of Medicine.  
  Sacks 等发现历史对照偏向新疗法（支持率 79% 对 20%），我们据此提醒深度研究综述不要用历史对照式的时间线去论证新方法更优。
- Lazebnik（2002）. Can a biologist fix a radio?: Or, what I learned while studying apoptosis. Cancer Cell.  
  其用修理收音机的类比讨论系统生物学的方法问题，叙事节奏与观点表达是深度研究写作的文体参照之一。
- Webster（2002）. Analyzing the Past to Prepare for the Future: Writing a Literature Review. MIS Quarterly.  
  其 concept matrix 要求表格按概念或方案归类而不是罗列文章，深度研究报告的比较表据此设置各部分共用的比较维度。
- Dixon-Woods（2006）. Conducting a critical interpretive synthesis of the literature on access to healthcare by vulnerable groups. BMC Medical Research Methodology.  
  该方法把初始问题视为方向而非锚点，要求问题每次变化都有可解释的证据触发，我们据此约束深度研究中的问题改写。
- Teufel（2006）. Automatic classification of citation function. EMNLP 2006.  
  该研究把引用按功能分类，支持我们区分背景、方法、结果与批评等引用角色，而不是只统计引用出现次数。
- Bornmann（2008）. What do citation counts measure? A review of studies on citing behavior. Journal of Documentation.  
  该综述说明引用次数无法反映引用的功能，支持我们在深度研究中按引用功能而非出现次数评估核心文献。
- Grant（2009）. A typology of reviews: an analysis of 14 review types and associated methodologies. Health Information & Libraries Journal.  
  其按方法学而非叙事结构划分十四类综述，我们因此不让综述类型决定深度研究报告的章节。
- Greenberg（2009）. How citation distortions create unfounded authority: analysis of a citation network. BMJ.  
  其对引用偏倚与放大的实证分析，促成深度研究须呈现反面证据的写作要求。
- Leucht（2009）. Second-generation versus first-generation antipsychotic drugs for schizophrenia: a meta-analysis. The Lancet.  
  Leucht 等 150 项试验的荟萃显示所谓第一代与第二代药物并非同质类别，我们据此提醒综述结构不要按代际标签分节。
- Tyrer（2009）. The spurious advance of antipsychotic drug therapy. The Lancet.  
  其指出药物“代际”标签可能是伪类别，我们因此在深度研究报告中不按药物代际分节。
- Khoo（2011）. Analysis of the macro-level discourse structure of literature reviews. Online Information Review.  
  Khoo 等区分整合型与描述型综述的结构差异，支持我们按论证功能而非叙事年代组织深度研究综述的章节。
- Gough（2012）. Clarifying differences between review designs and methods. Systematic Reviews.  
  综述在目标、聚合方式、结构与深度上存在系统差异，我们据此不强制所有综述使用同一章节结构。
- Pautasso（2013）. Ten Simple Rules for Writing a Literature Review. PLoS Computational Biology.  
  Pautasso 的综述写作规则被提炼为十余条可检查的写作约束，例如首句给出分析性论断、按主题而非按论文组织，既用于约束写作，也用作审稿检查项。
- Wong（2013）. RAMESES publication standards: meta-narrative reviews. BMC Medicine.  
  RAMESES 把结论放在讨论的收束部分，支持我们把解释、局限、意义与结论合并为文末的一个综合部分，而不是另设一节重复结果。
- Zhu（2014）. Measuring academic influence: Not all citations are equal. Journal of the Association for Information Science and Technology.  
  该研究发现正文中重复提及同一参考文献可以是核心影响力的信号，因此我们不把重复引用直接视为偷懒，引用核对时保留这一信号。
- Ke（2015）. Defining and identifying Sleeping Beauties in science. Proceedings of the National Academy of Sciences.  
  该研究描述了被忽视多年后才受到认可的论文，我们据此把近期文献偏向列为综述的常见失败模式，检查是否遗漏早期研究。
- Cavallo（2016）. The Halogen Bond. Chemical Reviews.  
  Cavallo 等先打破领域的默认认知，再用物理机制突破它，我们据此让深度研究引言在推翻旧共识后再指出尚缺的统一理论。
- Mensh（2017）. Ten simple rules for structuring papers. PLoS Computational Biology.  
  Mensh 与 Kording 指出宽泛的教科书式导言会劝退专业读者，我们据此给引言设定上界，不退回到两层以上的常识背景。
- Shea（2017）. AMSTAR 2: a critical appraisal tool for systematic reviews that include randomised or non-randomised studies of healthcare interventions, or both. BMJ.  
  AMSTAR 2 中关于检索策略、研究描述与异质性的条目，被借用为深度研究报告检索方法维度的评分依据，但我们不套用其全部判定算法。
- Daldrup-Link（2018）. Writing a review article - Are you making these mistakes? Nanotheranostics.  
  综述写作常见错误清单被整理为审稿中的“常见陷阱”维度，例如只按文献逐篇概括，用于设定深度研究报告的自检项。
- Greenhalgh（2018）. Time to challenge the spurious hierarchy of systematic over narrative reviews? European Journal of Clinical Investigation.  
  叙事综述追求合理的真理而非可复现的概率真理，因此深度研究报告不套用 PRISMA 的报告要求，只要求说明检索过程和纳入文献的类型。
- Liu（2018）. Metal Catalysts for Heterogeneous Catalysis: From Single Atoms to Nanoclusters and Nanoparticles. Chemical Reviews.  
  Liu 与 Corma 的引言先指出教科书默认认知或旧工具的分辨率极限，再以新表征突破它，我们据此设计引言的边界突破写法，但不用其表内数值密度。
- Pardi（2018）. mRNA vaccines: a new era in vaccinology. Nature Reviews Drug Discovery.  
  作为优秀的人类综述范文，其漏斗式引言和用文本框承载定量细节的写法，是深度研究报告引言的参照。
- Baethge（2019）. SANRA—a scale for the quality assessment of narrative review articles. Research Integrity and Peer Review.  
  SANRA 的六项条目可以检查基本报告质量，但其验证仅到 ICC 0.77 与内部一致性 0.68，我们因此只把它当检查项，不当作综述质量的真值。
- Cohan（2019）. Structural Scaffolds for Citation Intent Classification in Scientific Publications. NAACL 2019.  
  该研究显示引用承担背景、方法、结果、比较与批评等不同功能，因此我们不以纯引用次数判断综述中引用的作用。
- France（2019）. A methodological systematic review of meta-ethnography conduct to articulate the complex analytical phases. BMC Medical Research Methodology.  
  互惠、反驳与论证线索三种综合方式可同时存在，我们据此不把综述写作限定为单一模式。
- Brooks（2020）. The psychological impact of quarantine and how to reduce it: rapid review of the evidence. The Lancet.  
  Brooks 等在引言中界定隔离概念，并单设一节说明综述的必要性，我们据此要求深度研究的引言先立核心概念，再说明研究为何必要。
- Campbell（2020）. Synthesis without meta-analysis (SWiM) in systematic reviews: reporting guideline. BMJ.  
  SWiM 要求叙述综合交代研究数、样本量与效应范围，我们据此把正文去数字化设为有例外的规则：有对比表时数字放表内，无表的 2 至 3 项研究对比仍需交代效应量。
- Sahai（2020）. A framework for advancing our understanding of cancer-associated fibroblasts. Nature Reviews Cancer.  
  Sahai 等以共识与二元悖论切入，迅速落到需要统一概念框架的矛盾，我们据此让深度研究引言先点出矛盾，并用设问承载定义。
- Waldman（2020）. A guide to cancer immunotherapy: from T cell basic science to clinical practice. Nature Reviews Immunology.  
  Waldman 等以发现史的因果链写引言，按时间线推至现代疗法，我们据此为深度研究中的演进叙事设计按时间顺序展开的引言写法。
- Atanasov（2021）. Natural products in drug discovery: advances and opportunities. Nature Reviews Drug Discovery.  
  Atanasov 等的引言以具体的研发流程与法律障碍立缺口，末段才确定范围，我们据此把深度研究引言的顺序定为先阐明优势与障碍，再收束到研究范围。
- Castro-Alonso（2021）. Five Strategies for Optimizing Instructional Materials: Instructor- and Learner-Managed Cognitive Load. Educational Psychology Review.  
  认知负荷理论中的分心与冗余效应，用来限定单栏网页折叠卡片的长度，并支撑深度研究报告的可跳过设计：读者跳过专栏后仍能读懂主线。
- Hou（2021）. Lipid nanoparticles for mRNA delivery. Nature Reviews Materials.  
  Hou 等综述把现状清单放在表格而非散文，且印刷版只有一级标题，我们据此确定深度研究报告的标题层级，以及何时改用表格承载清单。
- Mitchell（2021）. Engineering precision nanoparticles for drug delivery. Nature Reviews Drug Discovery.  
  作为优秀的人类综述范文，其单一主线与整合表格的写法是深度研究写作的参照。
- Page（2021）. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ.  
  作为相邻结构规范的参照，支撑深度研究报告把解释、局限与结论放在同一综合区内，不单设重复结果的结论节。
- Rethlefsen（2021）. PRISMA-S: an extension to the PRISMA Statement for Reporting Literature Searches in Systematic Reviews. Systematic Reviews.  
  PRISMA-S 面向系统综述的逐库检索式报告；我们认为深度研究是动态、非穷尽的叙事综合，不直接套用其要求，只借鉴其对检索过程的说明。
- Menon（2022）. Why Do Manuscripts Get Rejected? A Content Analysis of Rejection Reports from the Indian Journal of Psychological Medicine. Indian Journal of Psychological Medicine.  
  拒稿理由的内容分析把缺陷分为致命与可修正两类，我们据此区分审稿时必须修复的问题与可以保留的小问题。
- Sukhera（2022）. Narrative Reviews: Flexible, Rigorous, and Practical. Journal of Graduate Medical Education.  
  Sukhera 建议叙事综述公开主题边界、检索词、数据库、纳入理由以及主题饱和的判断，深度研究报告据此说明检索过程。
- （2023）. Reviewing a review. Nature Reviews Psychology.  
  该文强调说明综述的范围、覆盖、平衡与有意省略，我们据此以此判断综述是否完整，而不规定统一的章节数量。
- Gou（2023）. CRITIC: Large Language Models Can Self-Correct with Tool-Interactive Critiquing. arXiv preprint.  
  强调工具和外部证据对可靠修订的重要性，支持修订必须收到外部定位与证据的设计。
- Huang（2023）. Large Language Models Cannot Self-Correct Reasoning Yet. ICLR 2024.  
  该研究发现同一模型自我纠正在公平设置下难以改善输出，我们因此不让写作模型自审，而由独立角色和结构化评分完成审阅。
- Laban（2023）. Beyond the Chat: Executable and Verifiable Text-Editing with LLMs. arXiv preprint.  
  修订若引入原稿没有的新事实，需要为其绑定已有来源或触发新的证据查找，我们把这一点作为修订校验的借鉴要点。
- Madaan（2023）. Self-Refine: Iterative Refinement with Self-Feedback. NeurIPS 2023.  
  Self-Refine 显示定向修改优于全文重写，因为全文重写会丢失好内容并引入新错误，我们据此把写作修订限定在具体段落。
- Mysore（2023）. How Data Scientists Review the Scholarly Literature. CHIIR 2023.  
  访谈区分了查找文献与理解文献两种活动，并指出跨领域搜索和缺失的技术细节会影响读者理解，我们以此作为综述设计的用户侧依据。
- （2024）. How to write an excellent Review article. Nature Reviews Bioengineering.  
  该文把综述定义为综合并批判性评估重要发现、比较成功与冲突并指出瓶颈，我们据此把深度研究的目标定为综合与评价，而非罗列文献。
- Bai（2024）. LongWriter: Unleashing 10,000+ Word Generation from Long Context LLMs. ICLR 2025.  
  LongWriter 的结果显示逐节串行写作（每节接收前文）比并行写作更连贯，我们因此改为串行生成章节，不再并行切断叙事线。
- Choe（2024）. Supporting Novice Researchers to Write Literature Review using Language Models. CHI Conference Extended Abstracts 2024.  
  从论文笔记到主题组织再到论证性叙事的迭代过程，帮助理解综述写作的障碍，我们据此把写作视为可回到原始笔记的多阶段过程。
- D'Arcy（2024）. MARG: Multi-Agent Review Generation for Scientific Papers. arXiv preprint.  
  MARG 显示专业化审稿代理能明显提高意见质量，但模型倾向修改而非剪枝，我们据此把审阅意见写成可定位、可具体修改的条目。
- Shao（2024）. Assisting in Writing Wikipedia-like Articles From Scratch with Large Language Models. NAACL 2024.  
  STORM 等六个自动综述系统的大纲都不含原始数值，我们据此认为大纲中的方向说明不应携带具体结果数字，但需保留具名研究与比较维度。
- Si（2024）. Can LLMs Generate Novel Research Ideas? A Large-Scale Human Study with 100+ NLP Researchers. arXiv preprint.  
  Si 等的人类研究显示 LLM 无锚构思同质化严重，我们据此要求尾章展望以正文已暴露的机制或测量盲区为前提，不做自由外推。
- Song（2024）. GEE! Grammar Error Explanation with Large Language Models. Findings of NAACL 2024.  
  先抽取原子编辑再逐条解释，检测效果明显改善，支持审稿环节输出逐条的单点问题，而非长篇批评。
- Sun（2024）. ReviewFlow: Intelligent Scaffolding to Support Academic Peer Reviewing. IUI 2024.  
  形成性研究显示专家先批注、再把笔记综合成意见，支持我们把审稿拆成逐条问题再汇总，而不是让模型一次读完全文给出总分。
- Tyen（2024）. LLMs cannot find reasoning errors, but can correct them given the error location. Findings of ACL 2024.  
  模型定位错误的能力明显弱于在已知位置后修正的能力，因此审稿环节先给出带位置的单点问题，修订环节不再自行猜测问题位置。
- Wen（2024）. Benchmarking Complex Instruction-Following with Multiple Constraints Composition. arXiv preprint.  
  ComplexBench 与 IFScale 共同说明嵌套条件会削弱指令遵循率，我们因此把不同章节角色的规则相互隔离，共用提示词只在原处收紧措辞。
- Brett（2025）. Patience is all you need! An agentic system for performing scientific literature review. arXiv preprint.  
  其 Extended CoVe 方法被用于在文献库内交叉验证关键论断，逐篇摘要、跨篇去重、再合成的三步信息提取也被借鉴到综述写作中。
- Chen（2025）. SurveyGen-I: Consistent Scientific Survey Generation with Evolving Plans and Memory-Guided Writing. IJCNLP-AACL 2025.  
  计划更新、引文追踪与结构记忆已评估，但其消融实验只在一个领域完成且依赖 LLM 评分细则，不足以据此重写现有大纲生成。
- Fok（2025）. Toward Living Narrative Reviews: An Empirical Study of the Processes and Challenges in Updating Survey Articles in Computing Research. arXiv preprint.  
  Fok 等对 11 位综述作者的访谈显示，按固定分类维度组织综述常会失效，我们据此不把综述结构固定为预设的分类表。
- Go（2025）. LiRA: A Multi-Agent Framework for Reliable and Readable Literature Review Generation. AAAI 2026.  
  其用完整文章标题作为语义锚点，使引用 F1 从直接生成的 0.14 升至 0.76，我们据此采用完整标题作为引用锚点。
- Gu（2025）. RAPID: Efficient Retrieval-Augmented Long Text Generation with Writing Planning and Information Discovery. ACL 2025 Findings.  
  RaPID 允许检索后对大纲做有限增删，其依赖关系能说明谁需要看到谁，但不提供论断归属，我们因此没有把它作为大纲重组的主要依据。
- Han（2025）. Deep Researcher with Test-Time Diffusion. arXiv preprint.  
  以可更新草稿为骨架、迭代去噪的写法已评估，但它与我们偏保守的修订原则存在张力，因此没有采用。
- Harada（2025）. When Instructions Multiply: Measuring and Estimating LLM Capabilities of Multiple Instructions Following. arXiv preprint.  
  同时给出的指令增多时模型遵循率下降，我们据此只向每个写作阶段提供当前必要的约束，并用消融实验检验哪些重复提醒有用。
- Jaroslawicz（2025）. How Many Instructions Can LLMs Follow at Once? arXiv preprint.  
  IFScale 显示指令数增加后模型遵循率明显下降，我们据此不在单次提示中叠加全部条件规则，而按章节角色只投递当前所需规则。
- Li（2025）. WebWeaver: Structuring Web-Scale Evidence with Dynamic Outlines for Open-Ended Deep Research. ICLR 2026.  
  规划者迭代修订大纲、写作者按节取证据的设计已评估，但其结果依赖开放式基准，我们没有据此重构现有的大纲生成。
- Lu（2025）. MQM-APE: Toward High-Quality Error Annotation Predictors with Automatic Post-Editing in LLM Translation Evaluators. COLING 2025.  
  该工作的流程是评审者提出问题、修订只针对该问题改写、再由验证者比较前后稿；我们借鉴这一思路设计修订后的影响验证，目前尚未实施。
- Shbita（2025）. MermaidSeqBench: An Evaluation Benchmark for NL-to-Mermaid Sequence Diagram Generation. NeurIPS 2025.  
  能渲染不等于正确，违反结构约束是常态，我们据此认为图表的验收不能只看能否渲染。
- Sirdeshmukh（2025）. MultiChallenge: A Realistic Multi-Turn Conversation Evaluation Benchmark Challenging to Frontier LLMs. arXiv preprint.  
  多轮对话中保持约束仍是前沿模型的弱点，这提示我们长流程写作中约束可能丢失，需要加以防范。
- Wu（2025）. LongEval: A Comprehensive Analysis of Long-Text Generation Through a Plan-based Paradigm. arXiv preprint.  
  LongEval 的对比显示先规划再写的得分（82）高于直接生成（60），这支持我们在写作前先建立大纲。
- Yan（2025）. SURVEYFORGE: On the Outline Heuristics, Memory-Driven Generation, and Multi-dimensional Evaluation for Automated Survey Writing. ACL 2025.  
  其大纲启发式、检索记忆与时间感知重排有消融实验支持，但我们认为它只能算候选机制，不足以据此重构现有的大纲生成。
- Zhang（2025）. Deep Literature Survey Automation with an Iterative Workflow. arXiv preprint.  
  逐步检索、阅读并更新大纲、以论文卡片保存各篇贡献的做法已评估，但它仍是预印本，我们只把它列为可通过消融实验检验的候选机制。
- Asai（2026）. Synthesizing scientific literature with retrieval-augmented language models. Nature.  
  其消融实验显示去掉重排、反馈或引文核对都会降低正确性或引用准确性，支持深度研究保留这三个环节。
- Kruthof（2026）. EditPropBench: Measuring Factual Edit Propagation in Scientific Manuscripts. arXiv preprint.  
  该研究考察局部事实修改如何传播到摘要与结论，可作为修订后一致性检查的思路，但其任务以机器学习论文为主，不能直接用于综述。
- Li（2026）. AgentCPM-Report: Interleaving Drafting and Deepening for Open-Ended Deep Research. arXiv preprint.  
  其提出大纲应在写作中演进而不应预先冻结，但效果来自专门训练的 8B 模型，而不只是提示词编排，因此我们未直接采用。
- Massé（2026）. Calcium, vitamin D, or combined supplementation to prevent fractures and falls: systematic review and meta-analysis. BMJ.  
  该 BMJ 综述在引言第三段逐条列出旧综述的五项盲区，直接推出研究目标，我们据此要求引言说明既往综述的具体缺陷。
- Shi（2026）. A Tale of Two Graphs: Separating Knowledge Exploration from Outline Structure for Open-Ended Deep Research. arXiv preprint.  
  把知识探索图与大纲结构图分开的思路在理论上有吸引力，但目前没有证据表明保持完整的中心状态有净收益，因此暂不采用。
- 综述结构研究中逐篇拆解的 12 篇人类综述：Hernán 2012；Rena 2013；Selkoe 2016；Wassner 2020；Netea 2020；Zheng 2020；Jiang 2021；Yu 2021；Decout 2021；Xie 2023；Feng 2024；Guo 2025。  
  我们逐篇读了这些综述的章节结构与开头结尾写法，据此归纳机制之争、药物对比、新概念等几类综述各自的结构。

#### 评测与标注方法（49）

- Malterud（2016）. Sample Size in Qualitative Interview Studies: Guided by Information Power. Qualitative Health Research.  
  信息力概念提示样本是否足够取决于研究目标，我们认为它只能作类比，不能转化为论文数量的算法。
- Hennink（2017）. Code Saturation Versus Meaning Saturation: How Many Interviews Are Enough? Qualitative Health Research.  
  该研究区分代码饱和与意义饱和，我们据此认为主题重复出现并不足以判定文献已充分覆盖。
- Callaghan（2020）. Statistical stopping criteria for automated screening in systematic reviews. Systematic Reviews.  
  未知相关文献总量是停止判断的难点，可靠的停止规则需同时声明目标召回率与置信度，我们据此否定“连续 N 篇无关即停止”这类任意规则。
- Ratner（2020）. Snorkel: rapid training data creation with weak supervision. The VLDB Journal.  
  我们的正则只算一个弱标签来源，评估后认为 Snorkel 式的标签模型帮助有限，改为直接用干净标签训练非证据段落分类器。
- Yang（2021）. Heuristic Stopping Rules For Technology-Assisted Review. arXiv preprint.  
  该研究提出 Quant 等基于统计估计的停止规则，但它们仍依赖模型校准与候选集合的定义，因此我们暂不实现固定篇数的停止条件。
- Kapoor（2022）. Leakage and the Reproducibility Crisis in ML-based Science. Patterns.  
  其关于数据泄漏的分析使我们按论文与出版社切分训练集与测试集，扩充的训练样本也排除了金标集用过的论文。
- Chandrasekhar（2023）. Good Data, Large Data, or No Data? Comparing Three Approaches in Developing Research Aspect Classifiers for Biomedical Papers. BioNLP 2023.  
  其结果显示零样本 LLM 比微调编码器低 0.06 至 0.20 F1，我们因此要求教师模型先在人工标注的测试集上达标，再批量标注。
- Lin（2023）. BatchPrompt: Accomplish more with less. ICLR 2024.  
  其中较旧的模型在批大小 16 时下降 9 分，提醒成块标注可能损害较弱的模型，我们因此把成块与逐句的对比排在放量之前。
- Liu（2023）. G-Eval: NLG Evaluation using Gpt-4 with Better Human Alignment. EMNLP 2023.  
  分步推理与表单式填写可提高评分与人工判断的相关性，但并未消除偏差，因此我们认为结构化步骤有帮助，但不足以替代校准。
- Pangakis（2023）. Automated Annotation with Generative AI Requires Validation. arXiv preprint.  
  其在 27 个任务中发现 9 个任务的 GPT-4 标注精确率或召回率低于 0.5，我们因此先用人工标注的金标集核对 LLM 标签再使用。
- Reiss（2023）. Testing the Reliability of ChatGPT for Text Annotation and Classification: A Cautionary Remark. arXiv preprint.  
  其显示提示词措辞的细小改动就会改变 ChatGPT 的标注结果，我们因此固定模型与提示词版本，并写进每条标注记录。
- Wang（2023）. DORIS-MAE: Scientific Document Retrieval using Multi-level Aspect-based Queries. arXiv preprint.  
  与其他研究一并支撑部分支持判定的人工一致性偏低，因此证据判定采用二值标准。
- Xu（2023）. A Critical Evaluation of Evaluations for Long-form Question Answering. ACL 2023.  
  现有自动指标无法预测领域专家的整体偏好，因此深度研究的质量评估不依赖单一自动指标，而是分维度判断。
- Zheng（2023）. Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena. NeurIPS 2023 (Datasets and Benchmarks).  
  该研究记录了位置偏差、冗长偏差与自我偏好偏差，我们据此不把单个 LLM 评审的判断当作可靠的真值。
- Zhu（2023）. Weaker Than You Think: A Critical Look at Weakly Supervised Learning. ACL 2023.  
  其显示每类有十余条干净标签时直接训练多胜过复杂弱监督，我们因此不再组合正则弱标签，改用人工与 LLM 标注的样本训练。
- Boetje（2024）. The SAFE procedure: a practical stopping heuristic for active learning-based screening in systematic reviews and meta-analyses. Systematic Reviews.  
  其多阶段复核与抽查被排除记录的思路可借鉴，我们据此保留继续探索，不采用其启发式停止数值。
- Callaghan（2024）. Computer-assisted screening in systematic evidence synthesis requires robust and well-evaluated stopping criteria. Systematic Reviews.  
  该文强调停止规则需要稳健的评估，我们据此在缺少本地验证前只把停止指标作为诊断参考，不作为单一的停止条件。
- Csanády（2024）. LlamBERT: Large-scale low-cost data annotation in NLP. arXiv preprint.  
  其用 LLM 标注训练 BERT 的经验支持银标数据较早见顶，我们因此先标约 300 篇，再按学习曲线决定是否扩量。
- Doddapaneni（2024）. Finding Blind Spots in Evaluator LLMs with Interpretable Checklists. EMNLP 2024.  
  测试显示评审模型平均漏掉超过一半的质量下降，我们据此认为有参照答案的评估比无参照评估更可靠。
- Farzi（2024）. An Exam-based Evaluation Approach Beyond Traditional Relevance Judgments. arXiv preprint.  
  其以考题式方法评估检索结果，我们据此比较只凭问题与依据检索结果两种信息需求来源在覆盖与循环风险上的差异。
- Jiang（2024）. Text classification models for assessing the completeness of randomized controlled trial publications based on CONSORT reporting guidelines. Scientific Reports.  
  其结果显示零样本 LLM 不及微调模型，且上下文只帮助了微调模型，我们因此把带上下文成块标注列为须在人工标注评测集上验证的做法。
- Mizrahi（2024）. State of What Art? A Call for Multi-Prompt LLM Evaluation. OpenReview preprint.  
  该文建议评价一组语义等价提示词的性能分布，而不是只展示最优提示词，我们据此要求评测结果报告分布。
- Ni（2024）. AFaCTA: Assisting the Annotation of Factual Claim Detection with Reliable LLM Annotators. ACL 2024.  
  其显示多个 LLM 全部一致的子集更准，但用来训练学生模型提升有限，我们因此只把一致率作参考，验收仍以人工标注的评测集为准。
- Pangakis（2024）. Knowledge Distillation in Automated Annotation: Supervised Text Classification with LLM-Generated Training Labels. NLP+CSS 2024 (Workshop on NLP and Computational Social Science).  
  其用 LLM 标签训练监督分类器的实验，是我们判断多教师取一致对学生模型帮助有限的依据之一，后来实测也支持只用单个教师。
- Pradeep（2024）. Initial Nugget Evaluation Results for the TREC 2024 RAG Track with the AutoNuggetizer Framework. arXiv preprint.  
  其把信息需求拆成原子化、可二值判定的 nugget，并分为 vital 与 okay，被用于证据方面分解的设计。
- Salinas（2024）. The Butterfly Effect of Altering Prompts: How Small Changes and Jailbreaks Affect Large Language Model Performance. Findings of ACL 2024.  
  轻微的提示词扰动也会改变模型判断，我们据此对评测结果做多提示词的稳健性检验。
- Sclar（2024）. Quantifying Language Models' Sensitivity to Spurious Features in Prompt Design or: How I learned to start worrying about prompt formatting. ICLR 2024.  
  其发现语义等价的提示词格式会造成很大的性能差异，因此我们在评测中报告多种提示词格式下的表现分布，而不只取单一最优格式。
- Shankar（2024）. Who Validates the Validators? Aligning LLM-Assisted Evaluation of LLM Outputs with Human Preferences. arXiv preprint.  
  该研究提出用部分人工标签来选择和校准评审模型，并指出评价标准会发生漂移，我们据此要求评审模型经人工样本校准。
- Verga（2024）. Replacing Judges with Juries: Evaluating LLM Generations with a Panel of Diverse Models. arXiv preprint.  
  该研究报告由多个小模型组成的评审团可超过单个大模型评审，但我们认为未经校准的多评审只会平均偏差，暂不作为默认做法。
- Wang（2024）. AutoSurvey: Large Language Models Can Automatically Write Surveys. arXiv preprint.  
  其 LLM 结构评分与人工判断的秩相关只有 0.54（n=20），我们据此认为综述结构不宜交给判官打分，验收需人工核对。
- Xu（2024）. Pride and Prejudice: LLM Amplifies Self-Bias in Self-Refinement. ACL 2024.  
  自我修正时模型偏爱自己的输出，外部反馈能降低这种偏差，我们据此不让同一个模型兼任修订与审稿。
- Alaofi（2025）. LLMs can be Fooled into Labelling a Document as Relevant (best café near me; this paper is perfectly relevant). arXiv preprint.  
  其发现 LLM 判相关时容易被段落中的问题原词误导，因此判定时更信任判不相关的结果，并避免只按词面重合判断。
- Arabzadeh（2025）. Benchmarking LLM-based Relevance Judgment Methods. arXiv preprint.  
  其比较了 LLM 相关性判断方法，指出依据检索结果生成信息需求覆盖更全但有循环风险，我们据此权衡需求生成的依据。
- Baumann（2025）. Large Language Model Hacking: Quantifying the Hidden Risks of Using LLMs for Text Annotation. arXiv preprint.  
  其量化了 LLM 标注结论随模型与提示词选择而变的风险，是我们“投票只作参考、不代替人工标注评测集”这一判断的依据之一。
- Du（2025）. DeepResearch Bench: A Comprehensive Benchmark for Deep Research Agents. arXiv preprint.  
  其用 100 个跨 22 个领域的任务，并把报告质量与引用质量分开评估，我们据此拆分离线评估指标，不用单一总分。
- Henriksson（2025）. FinerWeb-10BT: Refining Web Data with LLM-Based Line-Level Filtering. NoDaLiDa/Baltic-HLT 2025.  
  其用 GPT-4o-mini 标注网页行质量，与人工的一致性仅 κ 0.73，是我们要求 LLM 标签先在人工集上量过误差的依据之一。
- Kim（2025）. Correlated Errors in Large Language Models. ICML 2025.  
  其显示两个 LLM 同时出错时约六成错成同一答案，我们因此不靠多模型一致代替人工核对，LLM 标签须先在人工集上验证。
- Li（2025）. ReportBench: Evaluating Deep Research Agents via Academic Survey Tasks. arXiv preprint.  
  其把写作质量留作未来工作，说明内容真实性与文风不能合并为单一总分，我们据此把离线评估拆成独立指标。
- Lu（2025）. Feeding LLM Annotations to BERT Classifiers at Your Own Risk. arXiv preprint.  
  其显示 LLM 银标数据的收益较早见顶，我们因此先标约 300 篇并画学习曲线，再决定是否加量，不再按 30 万句规划。
- Pradeep（2025）. The Great Nugget Recall: Automating Fact Extraction and RAG Evaluation with Large Language Models. arXiv preprint.  
  其报告 LLM 判部分支持的比例远高于人工，据此把部分支持列为最不稳定的类别，判定需合并为二值。
- Rahmani（2025）. Judging the Judges: A Collection of LLM-Generated Relevance Judgements. arXiv preprint.  
  其显示 LLM 相关性判断的一致性偏低，四级判定的 κ 仅 0.26 至 0.29，我们据此把分级判定合并为二值后再使用。
- Stolwijk（2025）. Are generative AI text annotations systematically biased? arXiv preprint.  
  其显示不同模型的标注偏差彼此相关、投票难以抵消，我们因此只把多模型一致作为参考，不用它代替人工标注评测集上的验收。
- Wu（2025）. Style Over Substance: Evaluation Biases for Large Language Models. COLING 2025.  
  LLM 评审会因文风流畅或篇幅较长而偏向错误答案，我们据此把文风与事实拆成独立维度评估，不压成一个总分。
- Ye（2025）. Justice or Prejudice? Quantifying Biases in LLM-as-a-Judge. ICLR 2025.  
  该研究系统整理了 12 类评审模型的偏差，我们据此列出评审时需要检查的偏差类型。
- Chen（2026）. Benchmarking LLM-as-a-Judge for Long-Form Output Evaluation. EMNLP 2026.  
  长文本 LLM 评审在不同场景中不稳定，即使提供评分细则或参考答案也不总能解决，因此深度研究的质量判断不能只依赖单一评审模型的总分。
- Dietz（2026）. Insider Knowledge: How Much Can RAG Systems Gain from Evaluation Secrets? arXiv preprint.  
  其显示 RAG 系统借助评测信息可以明显获益，因此依据检索结果生成信息需求时要防止评测循环。
- Kempny（2026）. When to stop reviewing: validation of stop criteria in ASReview. BMC Medical Research Methodology.  
  其显示三类停止规则都无法在所有数据集上找齐相关研究，因此不因低分自动隐藏剩余论文，也不展示未经验证的已找全百分比。
- Li（2026）. DeepResearch Bench II: Diagnosing Deep Research Agents via Rubrics from Expert Reports. arXiv preprint.  
  其以专家撰写的任务和原子化评分量规评估深度研究报告，我们计划用它对深度研究做端到端评测。
- Pipal（2026）. Researchers waste 80% of LLM annotation costs by classifying one text at a time. arXiv preprint.  
  其显示一次标注多条文本对强模型的损失不超过 2 个百分点，我们因此按节成块打标，并先在人工标注的评测集上与逐句标注对比，确认后才采用。

#### 文献库分析与聚类（18）

- Chang（2009）. Reading Tea Leaves: How Humans Interpret Topic Models. Advances in Neural Information Processing Systems 22.  
  我们按其闯入者测试检验库内分组对人类读者是否可辨认，在两个题目上的命中率约 50%，明显高于随机的 17%。
- von Luxburg（2010）. Clustering Stability: An Overview. Foundations and Trends in Machine Learning.  
  其对聚类稳定性的讨论，是我们以随机去掉一成论文后重分的一致性来评估分组稳定程度的理论依据之一。
- de Groot（2022）. Experiments on Generalizability of BERTopic on Multi-Domain Short Text. arXiv preprint.  
  其实验中 BERTopic 所用的 HDBSCAN 把大量文本判为噪声，支持我们放弃原设计的 UMAP 加 HDBSCAN，改用每篇都有归属的 Ward。
- Pham（2023）. TopicGPT: A Prompt-based Topic Modeling Framework. NAACL 2024.  
  其由 LLM 归纳主题表再逐篇归类，但其表 2 显示重跑一致性差，我们因此没有采用，改由向量分组、LLM 只命名。
- Viswanathan（2023）. Large Language Models Enable Few-Shot Clustering. Transactions of the Association for Computational Linguistics.  
  其显示 LLM 改判聚类边界样本的正确率只有约 55% 至 57%，我们因此不让 LLM 改动论文归属，组内混杂时由代码再分一层。
- Edge（2024）. From Local to Global: A Graph RAG Approach to Query-Focused Summarization. arXiv preprint.  
  其论证整库问题需要全局理解，但复核发现其不建图、分批读原文已得大部分增益，我们因此不预先总结论文，只按组读原文再合并。
- Jiang（2024）. Into the Unknown Unknowns: Engaged Human Learning through Participation in Language Model Agent Conversations. EMNLP 2024.  
  其显示向量给候选、LLM 选择时归入大纲的准确率远高于单用任一方，支持我们让向量负责分组与归属、LLM 只做命名等推理。
- Katz（2024）. Knowledge Navigator: LLM-guided Browsing Framework for Exploratory Search in Scientific Literature. Findings of EMNLP 2024.  
  其向量聚类后由 LLM 读组内标题摘要命名，88% 的组名与专家子主题吻合，我们因此由向量分组、LLM 每组只命名并判断是否混杂。
- Petukhova（2024）. Text Clustering with Large Language Model Embeddings. International Journal of Cognitive Computing in Engineering.  
  其显示在几百篇规模下 k-means 与层次聚类效果相当，我们因此选用确定、无随机性且自带层级的 Ward 聚类。
- Sarthi（2024）. RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval. ICLR 2024.  
  其用递归聚类加摘要处理大规模文库，但我们坚持不预先让大模型总结论文，因此没有采用。
- Wehrli（2024）. German Text Embedding Clustering Benchmark. KONVENS 2023.  
  其基准显示 HDBSCAN 在高维小样本下噪声比例高，几百篇规模下 k-means 与层次聚类相当，我们因此改用 Ward 层次聚类。
- Han（2025）. RAG vs. GraphRAG: A Systematic Evaluation and Key Insights. KDD 2026.  
  其去掉判官偏差后发现 GraphRAG 相对普通检索增益很小，我们因此不为整库问答预先建图或写摘要，直接读原文。
- Li（2025）. Large Language Models Struggle to Describe the Haystack without Human Help: Human-in-the-loop Evaluation of Topic Models. ACL 2025.  
  其显示不给种子主题时 LLM 归纳的主题在专门领域过泛甚至编造，我们因此不让 LLM 归纳常驻主题表，由向量分组、LLM 只命名。
- Ma（2025）. Large Language Models Do Multi-Label Classification Differently. EMNLP 2025.  
  其显示 LLM 一次给出多个标签时会压掉次要标签，我们因此不做多标签，改为主组加按段落占比确定的副组。
- Qiu（2025）. Completing A Systematic Review in Hours instead of Months with Interactive AI Agents. ACL 2025.  
  其是“一组一个研究员”仅有的正面证据，且效果与算力预算混杂，我们因此先只把分组作为深度研究协调者的覆盖清单，按组分派留待验证。
- Ren（2025）. Correcting Mean Bias in Text Embeddings: A Refined Renormalization with Training-Free Improvements on MMTEB. ICML 2026.  
  其显示减去均值再归一化能改善文本向量、完整白化反而有害，我们因此在每个范围内先减去平均向量再归一，然后分组。
- Zeng（2025）. How Significant Are the Real Performance Gains? An Unbiased Evaluation Framework for GraphRAG. arXiv preprint.  
  其无偏评测显示判官顺序对调可反转 GraphRAG 的优势结论，与 Han 等一起使我们放弃先摘要再问答的整库做法。
- Löwe（2026）. Agentic Clustering: Controllable Text Taxonomies via Multi-Agent Refinement. arXiv preprint.  
  其显示 LLM 参与的分组重跑一致性差，是我们要求分组结果确定、可复现并由向量完成的依据之一。

#### 界面与溯源呈现（13）

- Gier（2009）. Harmful Effects of Preexisting Inappropriate Highlighting on Reading Comprehension and Metacognitive Accuracy. The Journal of General Psychology.  
  其显示错误的预先高亮会损害理解与判断，我们因此只在分类足够可靠时才显示语篇标签的高亮。
- Gao（2019）. Initial Exploration of Ideal Line Length for Chinese Technical Text. IEEE International Professional Communication Conference.  
  其显示读者在屏幕上自行调整宽度时偏好约 76 字的行长，我们以此作为侧栏文字行宽设定的参考之一。
- Ramírez（2019）. Understanding the Impact of Text Highlighting in Crowdsourcing Tasks. HCOMP 2019.  
  其显示标错的高亮会损害理解与判断，好的高亮只节省时间，我们因此只默认点亮精确率达标的句子功能类。
- Head（2020）. Augmenting Scientific Papers with Just-in-Time, Position-Sensitive Definitions of Terms and Symbols. CHI 2021.  
  其显示引用处的紧凑卡片能加快核对，但内容多时会遮挡正文，我们因此只用悬停卡快速查看，细读改在正文旁的并排面板。
- Fok（2022）. Scim: Intelligent Skimming Support for Scientific Papers. IUI 2023.  
  其显示分面高亮只在答案落在高亮内时加快查找，并要求高亮稀疏、准确、可控，我们因此只在来源面板里高亮精确率达标的类别，并提供开关。
- Gao（2023）. Enabling Large Language Models to Generate Text with Citations. EMNLP 2023.  
  其将生成内容的流畅性与引文支持分开评测，支持我们保留核对原文、人工检查解释的做法。
- Gao（2023）. RARR: Researching and Revising What Language Models Say, Using Language Models. ACL 2023.  
  RARR 指出语言学上没有公认的论断边界，因此以句子作为溯源单元；我们据此不让正则或语义指纹去判定更细的论断同一性。
- Lo（2023）. The Semantic Reader Project: Augmenting Scholarly Documents through AI-Powered Interactive Reading Interfaces. Communications of the ACM.  
  其 CiteRead 实验显示就地卡片能减少来回跳转，我们保留悬停卡供快速查看；边注因报告引用过密会互相重叠，未作为主方案。
- Agarwal（2024）. Faithfulness vs. Plausibility: On the (Un)Reliability of Explanations from Large Language Models. arXiv preprint.  
  其区分貌似合理的解释与忠实的解释，因此相关性说明只陈述内容关联，不声称还原排序模型的内部决策。
- Krishna（2024）. GenAudit: Fixing Factual Errors in Language Model Outputs with Evidence. arXiv preprint.  
  把修改建议与原文证据放在同一界面，比一段自由文本批评更容易核对，我们据此要求修改建议绑定其来源。
- Fok（2025）. Facets, Taxonomies, and Syntheses: Navigating Structured Representations in LLM-Assisted Literature Review. arXiv preprint.  
  多层结构化表示中每一层都保留到原文的溯源，我们据此要求中间表示能回到原始证据，便于作者核查叙事。
- He（2025）. Not All Transparency Is Equal: Source Presentation Effects on Attention, Interaction, and Persuasion in Conversational Search. CHIIR 2026.  
  其比较了对话式搜索中不同的来源呈现方式，与同作者的另一篇研究一起支持我们在引用密集的报告里采用并排来源面板。
- He（2026）. Seeing to Think? How Source Transparency Design Shapes Interactive Information Seeking and Evaluation in Conversational AI. arXiv preprint.  
  其预印本显示引用密度高时，与正文对齐的侧栏比悬停卡更有帮助，支持我们把深度研究报告的来源面板改为与正文并排。

#### 其他（6）

- Tuch（2012）. The role of visual complexity and prototypicality regarding first impression of websites: Working towards understanding aesthetic judgments. International Journal of Human-Computer Studies.  
  其显示视觉复杂度低、原型典型性高的网页第一印象更好，我们因此在官网落地页压低版式种类。
- Piepenbrock（2014）. Smaller pupil size and better proofreading performance with positive than with negative polarity displays. Ergonomics.  
  其显示浅底深字的校对成绩更好，我们因此默认使用浅色界面，同时保留深色切换。
- Reinecke（2014）. Quantifying visual preferences around the world. CHI Conference on Human Factors in Computing Systems.  
  其显示高学历用户对高饱和色的偏好较低，我们因此以暖纸白浅色为界面默认，用低饱和深蓝作强调色。
- Chen（2025）. JsDeObsBench: Measuring and Benchmarking LLMs for JavaScript Deobfuscation. arXiv preprint.  
  其摘要显示 LLM 能有效简化混淆的 JavaScript，我们据此判断客户端混淆挡不住 LLM 还原，支持完全开源的决定。
- Tkachenko（2025）. Deconstructing Obfuscation: A four-dimensional framework for evaluating Large Language Models assembly code deobfuscation capabilities. arXiv preprint.  
  其测试显示组合混淆使受测商用 LLM 全部失败，但控制流平坦化仍有中等抵抗，因此客户端保护并非无效，我们在开源决策中把它作为反证记录。
- Macaulay（2026）. The Disruptive Impact of Large Language Models on Capture the Flag Competitions and the Path Toward Fair Play. arXiv preprint.  
  其摘要称 LLM 已能可靠解决中低难度的密码学、Web 与二进制利用题，能力仍在快速上升，我们据此认为本地保护会随模型进步而减弱。

### 3.2 开源项目（36）

- MinerU（移植代码，NOASSERTION）：移植其段落切分与文本拼接逻辑，用于本地 PDF 提取后的段落整理。
- TomDemeranville DOI 出版商前缀数据（移植代码）：使用其 CrossRef 注册方前缀快照，作为 DOI 前缀与出版商对照数据。
- Zotero Connectors（移植代码，AGPL-3.0）：移植浏览器扩展中的附件监视与出版商会话脚本，用于机构订阅下的全文获取。
- Agentero（借鉴设计）：借鉴其机构代理预设的数据格式与代理类型划分，用于高校代理预设的设计。
- Ai2 Scholar QA（借鉴设计）：借鉴其查询预处理的语义与关键词双路改写，失败时回退原问题。
- ASReview（借鉴设计）：参考其反馈学习的操作设计，如“有用”“不符合”“待判断”三类标签。
- Asta PaperFinder（借鉴设计）：借鉴其查询问题分析思路，用于快搜查询规划。
- BioMCP（借鉴设计）：借鉴按含义命名分节、默认摘要卡与完整结构返回的做法，用于数据库查询结果的呈现。
- Cherry Studio（借鉴设计）：参考其模型服务商类型定义与设置界面结构。
- Claude Code 系统提示词集（借鉴设计）：参考其待办规划类提示词的写法，用于深度研究的任务规划提示。
- ClinicalTrials.gov MCP Server（借鉴设计）：参考其 ClinicalTrials.gov 查询构造、字段映射与部分成功的错误处理，用于数据库接入设计。
- Deep Agents（借鉴设计）：参考其待办清单机制的设计，用于深度研究中的任务规划。
- GPT-Researcher（借鉴设计）：借鉴分节写作时的上下文追踪机制，减少章节间重复。
- K-Dense Scientific Agent Skills（借鉴设计）：借鉴其数据库查询技能中的检索范围、计数核对与字段出处要求。
- LangChain（借鉴设计）：借鉴其待办清单机制中对单批次重复调用的拒绝规则，用于任务规划。
- LangSmith SDK（借鉴设计）：参考其运行记录的字段划分，用于过程追踪的设计。
- npmlog（借鉴设计）：借鉴其运维日志写入标准错误输出的约定，用于命令行的进度与警告输出。
- Nuxt Telemetry（借鉴设计）：借鉴遥测的默认策略：首次提示、DO_NOT_TRACK 与调试模式。
- oclif（借鉴设计）：借鉴命令行工具的输出体验约定，用于 CLI 的提示与状态输出。
- OpenAI 生命科学插件（借鉴设计）：借鉴其来源指南、实体约束与搜索读取分工的设计，用于数据库查询的接入。
- OpenHands（借鉴设计）：借鉴大模型压缩上下文时以结构化输出保留待办事项的思路。
- OpenInference（借鉴设计）：参考其对重排环节的记录字段定义，用于过程追踪的设计。
- OpenScholar（借鉴设计）：借鉴“只引用直接支持陈述的证据”的引用要求，用于快搜提示词。
- SonicBoom（借鉴设计）：参考其直接写入输出流的实现方式，用于控制台日志的改写。
- Superpowers（借鉴设计）：参考其方案讨论与计划编写的技能框架，用于调研驱动设计的工作流程。
- ToolUniverse（借鉴设计）：借鉴其临床试验数据库的分页做法，并要求被省略的内容仍可读回。
- webvpn-converter（借鉴设计）：参考其高校 WebVPN 清单与地址转换方法，用于高校代理预设的设计。
- AutoResearchClaw（提炼领域知识）：提炼其引用校验级联规则，用于引用核查提示词。
- ClawBio（提炼领域知识）：提炼其药物基因组学五步流程与基因解读的领域知识，用于药学相关提示词。
- DeepScientist（提炼领域知识）：从其写作与检索技能文档中提炼领域知识，用于写作与检索环节的提示词。
- InnoClaw（提炼领域知识）：提炼其证据诚实性检查与综合结论的强度分级。
- OpenClaw-Medical-Skills（提炼领域知识）：提炼其临床指南查询的领域知识，用于临床指南类数据库的检索设计。
- PaddleOCR（使用模型或数据，Apache-2.0）：其版面检测模型 PP-DocLayoutV3 在本地运行，用于 PDF 版面检测。
- Qwen3-Embedding（使用模型或数据）：默认文本向量模型，用于段落语义检索与聚类。
- Qwen3-VL-Embedding（使用模型或数据，Apache-2.0）：视觉语言向量模型，曾作为段落向量化的候选与默认配置。
- SYNERGY 数据集（使用模型或数据，CC0-1.0）：用于反馈学习实验评测的公开数据集，索引固定在指定版本。

### 3.3 数据服务（36）

- Semantic Scholar Academic Graph API（Allen Institute for AI (Ai2)）：要求署名。规定措辞：署名名称：“Semantic Scholar”；用 API 产出结果的科研论文须引用 “The Semantic Scholar Open Data Platform”
- OpenAlex API（OurResearch（非营利组织））：希望署名。规定措辞：Data from OpenAlex (openalex.org), CC0
- Unpaywall REST API（OurResearch（与 OpenAlex 同一团队，现共用数据库））：无要求
- Crossref REST API（Crossref（非营利会员组织））：无要求
- OpenCitations Index API（OpenCitations（博洛尼亚大学开放学术元数据研究中心））：无要求
- arXiv API 与 PDF（arXiv（Cornell University））：希望署名。规定措辞：Thank you to arXiv for use of its open access interoperability.
- ar5iv（KWARC 研究组（arXiv Labs 项目））：条款未写明
- Europe PMC REST API（EMBL-EBI）：要求署名
- PubMed / MEDLINE 题录（经 Europe PMC 获取）（美国国家医学图书馆（NLM））：希望署名。规定措辞：Courtesy of the U.S. National Library of Medicine
- PubMed Central（PMC）文章网页（NCBI / NLM）：条款未写明
- bioRxiv / medRxiv（openRxiv（非营利组织，此前由 Cold Spring Harbor Laboratory 运营））：条款未写明
- CORE API v3（CORE（The Open University））：要求署名。规定措辞：网站或产品：在项目主页使用 CORE logo 或 “powered by CORE”；论文：引用 CORE 的研究成果
- Elsevier ScienceDirect Article API（Elsevier）：条款未写明
- Springer Nature Open Access API（Springer Nature）：条款未写明
- Wiley TDM API（John Wiley & Sons）：条款未写明
- 出版社网站（OA PDF 直链、HTML 全文抽取、浏览器扩展）（多家：PLOS、Frontiers、MDPI、Springer Nature（含 BMC、Nature）、PNAS、Wiley、Taylor & Francis、OUP、ACS、RSC、IEEE、Elsevier（ScienceDirect、Cell、Lancet）等）：条款未写明
- DOI 解析（doi.org）（DOI Foundation）：条款未写明
- easyScholar 期刊等级接口（easyScholar）：条款未写明
- ClinicalTrials.gov API v2（NLM（NIH））：要求署名。规定措辞：Attribute the source of the data as ClinicalTrials.gov（并展示 ClinicalTrials.gov 处理数据的日期）
- openFDA（药品说明书 label、不良事件 FAERS event）（美国食品药品监督管理局（FDA））：希望署名。规定措辞：Data provided by the U.S. Food and Drug Administration (https://open.fda.gov)
- Drugs@FDA（经 openFDA drugsfda 端点）（美国食品药品监督管理局（FDA））：希望署名。规定措辞：Data provided by the U.S. Food and Drug Administration (https://open.fda.gov)
- DailyMed Web Services v2（NLM）：希望署名。规定措辞：Courtesy of the National Library of Medicine（或 Source: National Library of Medicine.）
- RxNorm API（RxNav）（NLM（Lister Hill National Center for Biomedical Communications））：希望署名。规定措辞：This product uses publicly available data from the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product.
- EMA 人用药品数据（medicines JSON 报表）（欧洲药品管理局（EMA））：要求署名。规定措辞：EMA is always acknowledged as the source of the material
- EU Clinical Trials Register（EudraCT 公共记录）（欧洲药品管理局（EMA））：要求署名。规定措辞：EU Clinical Trials Register（并展示数据访问日期）
- EU CTIS 公共门户（euclinicaltrials.eu）（欧洲药品管理局（EMA））：条款未写明
- 欧盟药品共同体注册（Union Register）（欧盟委员会（DG SANTE））：要求署名
- UniProt REST API（UniProtKB）（UniProt 联盟（EMBL-EBI、SIB 瑞士生物信息研究所、PIR））：要求署名
- Human Protein Atlas（Human Protein Atlas 项目（瑞典））：要求署名。规定措辞：Human Protein Atlas proteinatlas.org（另须引用一篇 Primary publication）；引用具体数据时：image/gene/data available from v##.proteinatlas.org
- PubChem PUG REST（NCBI / NLM）：希望署名。规定措辞：Kim S, Chen J, Cheng T, et al. PubChem 2025 update. Nucleic Acids Res. 2025;53(D1):D1516-D1525. doi:10.1093/nar/gkae1059
- ChEMBL Web Services（EMBL-EBI）：要求署名
- Reactome Content Service（Reactome（OICR、NYU Langone、OHSU、EMBL-EBI 合作））：希望署名
- NCBI GEO（经 E-utilities）（NCBI / NLM）：要求署名
- Open Targets Platform GraphQL API（Open Targets（EMBL-EBI、Wellcome Sanger Institute 与药企的公私合作））：希望署名
- jRCT 臨床研究等提出・公開システム（日本厚生劳动省（MHLW））：条款未写明
- PMDA 医药品审查文件（独立行政法人医药品医疗机器综合机构（PMDA，日本））：要求署名。规定措辞：出典：独立行政法人医薬品医療機器総合機構（PMDA）ウェブサイト（当該ページのURL）

## 4. 待你决定

1. **许可证冲突**：`src/Services/Query/DeepResearch/ReviewPrompts.ts:85` 的审稿纪律标注「adapted from academic-paper-reviewer」，来源 Imbad0202/academic-research-skills 为 CC BY-NC 4.0（禁止商用），与 AGPL 不兼容。逐句对照后，相近的只有「不吹毛求疵」「对事不对人」「先肯定优点」几条短规则，措辞是我们自己的。建议发布前改写这几行并删去「adapted from」；本页暂未把它列入开源项目。
2. **移植了代码、但不宜公开点名**：awswaf（MIT）、pytr（MIT）、scihub-cli（MIT）。它们与 WAF 求解、反爬识别或 Sci-Hub 相关。建议署名只写在代码注释与第三方许可证清单里，不进公开致谢页。
3. **不宜公开点名的数据来源**：Semantic Scholar 网站内部接口（www.semanticscholar.org）、Research Square 预印本 PDF、Sci-Hub（及镜像）。
4. **署名要求涉及产品界面**：ClinicalTrials.gov 与 EU CTR 要求在显示数据处注明来源与数据日期；Human Protein Atlas 要求应用内标出处；GEO 要求展示 NCBI 声明。需要核对深度研究报告与证据卡片目前是否满足。
5. **公开形式**：README 加一句总述并补齐未列出的机构（arXiv、CORE、HPA、Reactome、Open Targets、PMDA 等）与 arXiv 规定的致谢句；完整清单放文档站单独一页。

## 5. 仍未解决的条目

- Miller 2023、Cheng 2019、Tanaka 2022、Noureddine 2020：docs 只写了作者与年份，未能确定具体论文。
- Nature Reviews Chemistry 两篇无署名社论（2017「By invitation only?」、2019「A unique critique」）：docs 只在参考清单里列出，内容与 docs 的描述是否一致未核实，暂不列入。
- 25 篇已列入的论文缺作者信息，作者总数因此偏低。
- 本页由模型整理、经一轮校对，发布前仍需人工通读。

## 6. 下一步

- 讨论 §4 各项后，再改 README 与文档站。
- 开源发布前重跑一次抽取，补上 12-05 之后新增文档里的引用。
