# PDF 解析库快扫：docext 的同档对手是谁（2026-11）

> 日期：2026-11-23
> 状态：调研完成；没有改代码；配对评测待用户决定
> 调研类型：快扫（只读 README 和公开基准，没有运行任何工具）
> 前置：`2026-11-10-ocr-and-table-models.md`（模型与 VLM 方向）、`2026-06-06-liteparse-evaluation.md`、`2026-04-06-opendataloader-pdf-evaluation.md`、`docs/reports/2026-10-22-local-extraction-jats-eval.md`

## 1. 为什么查

用户看了 pagesift 之后的判断：

> “感觉现在很多pdf解析库效果都没我们好，除非是上重型模型那种”

这次要核对两件事：这个判断在公开数据里站不站得住；docext 真正的同档对手是谁。11-10 那篇已经覆盖了 VLM 和表格模型，本篇只补规则库和流水线工具。

## 2. 三档工具

| 档 | 代表 | 做法 | 速度 |
| --- | --- | --- | --- |
| 纯规则（文字层 + 几何） | pagesift / yolowpdf、firecrawl pdf-inspector、unpdf、liteparse、pymupdf4llm、opendataloader（fast）、edgeparse | 不用模型 | 毫秒级 / 页 |
| 中等模型流水线 | **MinerU 4 `basic`（ONNX CPU）**、**Marker 2 `fast`（rf-detr ONNX 版面）**、Docling、**docext** | 版面检测模型 + 表格模型 + 文字层 | 秒级 / 页（CPU） |
| VLM | Marker 2 `balanced`、MinerU VLM、olmOCR 2、dots.ocr、PaddleOCR-VL、Chandra | 整页交给视觉语言模型 | 要 GPU |

docext（PP-DocLayoutV3 + TATR + MuPDF 文字层）属于第二档，不属于第一档。

## 3. 公开数据

**olmOCR-bench 全量（1,403 PDF，8 类宏平均）**

社区的 CPU 基准 pdf-cpu-bench：4 vCPU EPYC，无 GPU，使用官方 checker。

| 工具 | 分数 | s/页 | 峰值内存 |
| --- | ---: | ---: | ---: |
| MinerU 4.0.10 `basic`（ONNX CPU） | **74.6** | 6.2 | 4.6 GB |
| Marker 2.0 `fast` | 58.3 | 24.2 | 12.3 GB |
| Docling 2.134 | 53.4 | 4.3 | 4.7 GB |
| liteparse 2.15 | 40.6 | 0.61 | 0.36 GB |
| unstructured `hi_res` | 38.0 | 7.5 | 4.5 GB |
| pymupdf4llm 1.28 | 37.5 | 0.85 | 0.41 GB |

- 8 类里有 2 类是数学公式。只读文字层的工具在这两类拿 0 分，所以规则库的上限大约是 75。
- Datalab（Marker 的作者）自己跑的数据：Marker 2 `balanced`（GPU，Surya VLM）76.0，born-digital 83.5；MinerU pipeline 72.7，born-digital 83.3；Docling 50.3。
- pagesift 自报的 0.645 只用了 born-digital 的 5 个子集，不能和上表直接比。

**opendataloader-bench（200 PDF；阅读顺序 NID / 表格 TEDS / 标题 MHS）**

官方榜：

| 工具 | 总分 | 阅读顺序 | 表格 | 标题 |
| --- | ---: | ---: | ---: | ---: |
| opendataloader hybrid（模型） | 0.907 | 0.934 | 0.928 | 0.821 |
| Docling | 0.882 | 0.898 | 0.887 | 0.824 |
| Marker | 0.861 | 0.890 | 0.808 | 0.796 |
| MinerU | 0.831 | 0.857 | 0.873 | 0.743 |
| pymupdf4llm | 0.732 | 0.885 | 0.401 | 0.412 |

自报、不在官方榜上的规则库：

| 工具 | 总分 | 阅读顺序 | 表格 |
| --- | ---: | ---: | ---: |
| unpdf 0.55（11-15） | 0.904 | 0.930 | 0.878 |
| pdf-inspector 0.2.6（7-31） | 0.875 | 0.915 | 0.814 |

规则库在阅读顺序上和模型方案差距很小，差距主要在表格上。但这套语料不全是论文，在它上面拉开的差距不能直接搬到我们的场景。

## 3b. 第二轮：同档其他项目（11-23 用户追问「还有其他的类似项目吗」）

**GROBID + PP-DocLayout-L 版面遮罩**（arXiv 2609.26381，2026-09 预印本）

这是最接近 docext 的一项，原因有三：只面向学术 PDF；用 PMC 的 JATS 当标准答案；版面模型和 PP-DocLayoutV3 同属一个系列；全程跑在 CPU 上。

- **做法：** 先用 PP-DocLayout-L 找出图、表、图注、页眉、页脚、页码。图表区域的 token 交给 GROBID 的图表模型处理，页眉页脚和页码直接丢掉，其余部分照旧走 GROBID 的全文模型。
- **语料：** PMC Bioinformatics 1,926 篇（八成是 2010–2011 年的）、PMC Materials Science 2,595 篇。

| 正文（对 JATS） | NS（Bio / Mat） | CER（Bio / Mat） | 段落 P | 段落 R |
| --- | --- | --- | --- | --- |
| GROBID+PP | 0.935 / 0.939 | 0.069 / 0.061 | **0.885 / 0.901** | 0.903 / 0.917 |
| MinerU 2.5（VLM，A100） | **0.942** / 0.869 | 0.066 / 0.165 | 0.849 / 0.797 | 0.970 / 0.885 |
| Docling（GPU） | 0.903 / 0.771 | 0.102 / 0.320 | 0.685 / 0.633 | 0.932 / 0.874 |
| dots.ocr（A100） | 0.910 / **0.950** | 0.101 / 0.057 | 0.658 / 0.760 | 0.959 / 0.972 |

- **表格**（PubTables，TEDS）：GROBID+PP 0.715，Docling 0.858。表格结构是它的短板，表格模型只用 75 个样本训练。
- **成本：** 在 CPU 上比最便宜的 GPU 方案（Docling）低 2.7–3.2 倍，比生成式方案低 10–14 倍。版面检测每页约 0.41–0.47 秒。
- **对我们的意义：**
  - 它是唯一一个和我们评测口径接近的公开数据点：PMC、JATS、CPU、版面模型。
  - 但指标不同。它用 NS、段落 P/R；我们用 5-gram 召回、LIS 阅读顺序、邻接 F1。数字不能直接比。要比，就得在我们的 300 篇上补算 NS 和段落 P/R，或者把 GROBID+PP 跑进我们的评分器。
  - GROBID 还会解析参考文献和元数据，但这两样我们已经从 API 拿到，不构成独占格。

**其他同档项目**（数据少，只记一句）

| 项目 | 情况 |
| --- | --- |
| PP-StructureV3（PaddleOCR 3） | 版面 + 表格 + 公式流水线，OmniDocBench 编辑距离 EN 0.145（厂商数据）；轻量版在 CPU 上每篇约 4.4 秒（厂商数据）。它和 docext 用的是同一家的版面模型 |
| Unstructured `hi_res` | olmOCR 38.0（pdf-cpu-bench），每页 7.5 秒 |
| Pix2Text | 版面 + 表格 + 公式 OCR，偏公式，没找到学术语料上的数据 |
| RAGFlow DeepDoc、Kreuzberg、nv-ingest | 没找到公开基准；nv-ingest 用的 Nemotron-Parse 要 GPU |
| pdf-craft | 基于 DeepSeek OCR，面向扫描书籍，赛道不同 |

## 3c. 第三轮：科研 PDF 表格专项基准（用户追问「再找找」）

**Soric 等，KDD 2026**（arXiv 2511.16134，v2 2026-07-31）

这篇只评测科研 PDF 上的端到端表格抽取，共 15 种方法、4 个数据集、8.6 万页。其中 PubTables 来自 PMC，和我们的语料最接近。

| F1-TEDS（bbox） | PubTables | Table-arXiv | 参数量 | 硬件 |
| --- | ---: | ---: | --- | --- |
| Docling（TableFormer） | 0.86 | 0.69 | 130M | CPU |
| MonkeyOCR | 0.87 | 0.78 | 3B | GPU |
| Mathpix（商业 API） | 0.88 | 0.79 | — | API |
| Gemini 2.5 Pro | 0.74 | 0.35 | — | API |
| Qwen2.5-VL | 0.54 | 0.33 | 32B | GPU |
| GROBID | 0.47 | 0.28 | 0.3M | CPU |
| PyMuPDF | 0.27 | 0.17 | 0 | CPU |
| Camelot | 0.20 | 0.13 | 0 | CPU |

- TATR 系的结果只以 AP^TEDS 给出，口径和上表不同，只能互相比较。TATR 在 PubTables 上 0.80，Table-arXiv 上 0.52；XY+TATR 分别是 0.78、0.51；VGT+TATR 分别是 0.70、0.40。
- 在 t3.large CPU 上每 1,000 页的耗时：TATR 1 小时 32 分，Docling 2 小时 11 分，GROBID 1 分钟。
- 作者的结论：通用 VLM 在异构数据上会产生幻觉；规则和轻量方法只在特定版式上有竞争力；没有方法的 F1-TEDS 超过 0.90。
- **对我们的意义：**
  - 在科研 PDF 表格上，CPU 档的 Docling TableFormer 和 3B 参数的 MonkeyOCR、商业的 Mathpix 打平，明显强于通用 VLM 和规则库。
  - 这和 04-06 Docling 评估的结论一致：TableFormer 的表格质量更好。我们后来选了 TATR，原因之一是 TableFormer 的社区 ONNX 模型只是占位，不可用。
  - 所以表格结构是 docext 最可能输给同档对手（Docling）的维度。要比就得配对比；2026-11-11 换上 PubTables-v2 微调的 TATR 之后，还没有和 TableFormer 比过。

中文生态方面，2026 年的横评文章只把 MinerU、Docling、LiteParse、Marker 来回比较，没有发现新的同档项目。

## 3d. 第四轮：补查第三轮没读到的项目（用户要求逐个调查）

**老牌学术解析器的维护状态**（GitHub API，11-23 查）

| 项目 | 最后提交 | 最新发布 | 结论 |
| --- | --- | --- | --- |
| CERMINE | 2018-02 | 1.13（2017-04） | 已停止维护 |
| PDFFigures2 | 2023-11 | 无 | 基本停止 |
| papermage（AllenAI） | 2024-11（只改了 README） | v0.18.0（2024-03） | 已休眠 |
| deepdoctection | 2026-10 | v1.4.0（2026-09） | **仍在维护**。它是编排框架，本身不是模型：用 Detectron2 / Transformers 做版面和表格，OCR 用 Tesseract、DocTR、Textract，原生 PDF 用 pdfplumber。README 不写默认用哪些权重，也没有基准；发布说明几乎都只有一句「Version X」 |

结论：这一档里没有能占住独占格的项目。deepdoctection 能做的事，我们已经直接调模型做了。

**MinerU-Popo**（OpenDataLab；arXiv 2605.24973，v2 2026-07-30；MIT 许可）

- **它是什么：** 不是 OCR 解析器，而是文档级的后处理模型。输入是页级 OCR 的结果（MinerU、PaddleOCR、GLM-OCR、Dolphin、MonkeyOCR 都可以），它负责做四件事：跨页表格续接与逐列合并、跨页段落续接、标题层级、图注与图表及章节的关联，最后组装成一棵文档树。
- **模型：** 由 Qwen3-VL-4B 微调而来，用 3 万条训练数据，在 8 张 H200 上训练了 6 小时。推理走 transformers 或 vLLM，需要 GPU；仓库没有提 CPU。
- **结果**（自建的 PostDocBench，每个子任务 165 条）：
  - 接在 MinerU 后面时，标题层级 TEDS 从 53.7 升到 90.6；直接提示 Qwen3-VL-32B 只有 78.0。
  - 段落续接：精确率 87.8%，召回率 93.8%。
  - 图文关联：精确率 87.0%，召回率 79.5%。
  - 表格合并方式判对率 92.7%。
  - 下游 RAG 在 ViDoRe V3 的药学子集上，准确率 71.6，原始 OCR 是 64.4。
- **和我们的关系：** 我们已经用规则做了跨页表合并（`src/Providers/OCR/TableContinuation.ts`）、段落续接（`ParaSplit.ts`）和图注匹配，标题层级则已经放弃（「引用段落的章节编号与完整标题路径」在放弃清单里）。所以 Popo 解决的是我们已经用代码解决了的问题，而它要 GPU 跑一个 4B VLM，违反桌面版的约束。可借鉴的只有它的任务拆分和 PostDocBench：如果以后要量化我们规则版跨页续接的准确率，这四个子任务的定义可以直接拿来用。不跟进。

**AdaParse**（芝加哥大学 + Argonne；MLSys 2025；arXiv 2505.01435；仓库 7shoe/AdaParse，MIT，最后提交 2025-12）

- **做法：** 先用 PyMuPDF 抽一遍文字，再由三级分类器（特征统计 → 元数据 → SciBERT + DPO）决定哪些文档值得改用 Nougat 重做。Nougat 最多只分配给 5% 的文档。DPO 偏好数据来自 23 位科学家对 642 页的 2,794 条判断。
- **结果**（以 HTML 全文为标准答案，born-digital，测试集 1,000 篇）：

  | 方法 | BLEU | ROUGE |
  | --- | ---: | ---: |
  | AdaParse | 52.1 | 67.6 |
  | PyMuPDF | 51.9 | 67.3 |
  | Nougat | 48.1 | 66.5 |
  | Marker | 47.5 | 64.2 |
  | GROBID | 26.5 | 52.4 |

  吞吐比 Nougat 高 17 倍。
- **对我们的意义：** 有两点佐证。
  - 在 born-digital 科研 PDF 上，原生文字层的 BLEU 高于 Nougat 和 Marker。这和 11-10 的方向 1 一致：信任文字层，只对坏区域做 OCR。
  - 它自己承认 BLEU 和人的偏好只有中等相关（ρ = 0.47）。

  它的架构绑定在 HPC（Parsl、Polaris 超算）上，没有可借鉴的代码。不跟进。

**ChunkNorris**（法国 Wikit；arXiv 2602.00010，2025-11 提交；MIT；30 star，最近发布 v1.3.1，2026-06）

- **做法：** 基于 PyMuPDF 的纯规则解析加分块：
  - 页眉页脚：同一位置在超过 33% 的页面上重复出现就删掉。
  - 章节：依次尝试 PDF 目录元数据、正则识别的目录、编号或缩进、字号。
  - 表格：只处理有框线的。
- **评测：** 用的是下游检索效果，而不是文本相似度。PIRE 数据集有 100 个 PDF（一半来自 DocLayNet），共 332 个问题，看 Recall@10。
  - 单块问题（Snowflake 305M）：ChunkNorris 0.86，PyPDF 0.83，Docling 0.81，Marker 0.79。
  - 每页耗时：ChunkNorris 105 ms，Docling 533 ms，Marker 717 ms。
  - 100 个 PDF 的能耗：ChunkNorris 0.47 Wh，Docling 28 Wh（CPU + GPU）。
- **对我们的意义：**
  - 语料不是科研论文，问题也大多一个块就能答，所以它证明的是「通用文档上的检索召回」，测不出表格和阅读顺序。
  - 「用检索召回评解析器」这个方法我们已经有了（`yarn test:retrieval`）。
  - 不跟进。

## 4. 判断

1. **对规则库，用户的判断成立。** pagesift、pymupdf4llm、liteparse 这一档，在表格和学术版式上普遍不如带版面模型的方案。unpdf、pdf-inspector 的自报分数在通用语料上逼近模型方案，但没有独立复核，也没有在论文语料上测过。
2. **「除非上重型模型」需要修正。** 第二档的 MinerU 4 `basic` 不算重型：纯 CPU、ONNX、每页 6 秒，在 olmOCR-bench 全量上拿到 74.6，CPU 档第一。它和 docext 是同一种思路，也是我们真正的同档对手。11-10 那篇只看了 MinerU 的 VLM，没有覆盖这个档位。Marker 2 `fast` 也属于这一档。
3. **docext 和它们之间没有配对数据。** 我们的 300 篇 JATS 评测只跑了 docext（正文召回 0.96、表格识别 96.8%、结构 F1 中位数 0.923），没有和 MinerU `basic`、Docling 放在同一套打分里比过。所以「比同档好」目前是推测。速度上我们大约 7 秒一篇（约 10 页，M 系列 CoreML），而 MinerU `basic` 在 4 核 EPYC 上 6.2 秒一页。硬件不同，但数量级上可能快接近 10 倍。按第一原则 #15，这一点在桌面版的约束框里有分量。
4. **几个可能存在的反证**，都要靠配对评测确认：
   - MinerU 的页眉页脚去除在 olmOCR 上是 96。
   - 公式：docext 不输出 LaTeX。药学论文里公式少，权重低。
   - Docling 的 TableFormer 在 opendataloader 上的表格分数是 0.887。

## 5. 下一步（待用户决定）

在现成的 300 篇 JATS 评测（`work/layout-eval/`）上加对照：MinerU 4 `basic`（CPU）、Docling 默认、Marker 2 `fast`，再加上 GROBID+PP（如果它的代码已经公开）。同时补算 NS 和段落 P/R，这样能和 2609.26381 的数字对上。全部本地运行，不花钱。比较的指标沿用原有的：正文召回、阅读顺序、表格识别与结构 F1，外加每篇耗时。运行前要确认三点：脚本还在不在；MinerU 的许可证条款（「Apache-2.0 + terms」）；Marker 权重的 OpenRAIL-M 营收上限。后两点只影响能不能集成，不影响能不能评测。

## 来源

- pagesift：https://github.com/YOLOW92/pagesift （`docs/benchmarks.md`，1.6.3，2026-11-22 克隆，未运行）
- pdf-cpu-bench：https://github.com/intikhab49/pdf-cpu-bench
- Marker 2 与 Datalab 的数据：https://lumienai.com/news/marker-2-vs-mineru-docling-liteparse-olmocr-bench-benchmark ，https://www.llamaindex.ai/insights/best-ai-pdf-parsers
- opendataloader-bench：https://github.com/opendataloader-project/opendataloader-bench
- firecrawl pdf-inspector：https://github.com/firecrawl/pdf-inspector
- unpdf：https://github.com/iyulab/unpdf （`docs/BENCHMARKS.md`）
- olmOCR-bench：https://huggingface.co/datasets/allenai/olmOCR-bench
- GROBID+PP：https://arxiv.org/abs/2609.26381 （HTML 版只读到了前 4 万字符，附录没有读）
- PP-StructureV3：http://www.paddleocr.ai/main/en/version3.x/algorithm/PP-StructureV3/PP-StructureV3.html ，https://arxiv.org/html/2507.05595v1
- 表格基准（规则库落后于学习方法）：https://arxiv.org/html/2603.18652v1
- Soric 等，KDD 2026：https://arxiv.org/html/2511.16134 ，https://github.com/soricm/table-extraction-benchmark
- MinerU-Popo：https://github.com/opendatalab/MinerU-Popo ，https://arxiv.org/abs/2605.24973
- AdaParse：https://arxiv.org/abs/2505.01435 ，https://github.com/7shoe/AdaParse
- ChunkNorris：https://arxiv.org/abs/2602.00010 ，https://github.com/wikit-ai/chunknorris
- deepdoctection：https://github.com/deepdoctection/deepdoctection

## 7. 后续：10 篇配对粗比（11-23）

见 `docs/reports/2026-11-23-pdf-parser-pair10.md`。
- docext 正文召回 0.974，Docling 0.941，MinerU basic 0.937。两家对手输在 Springer 字体的连字错字和没合并的软连字符上。
- 表格三家接近，各有强项：docext 识别率最高；Docling 常规表格的结构略好；MinerU 在横排旋转表上明显更好（0.95，docext 0.66，Docling 0）。
- 每篇耗时中位数：docext 1.5 s，Docling 5.4 s，MinerU 28 s。
