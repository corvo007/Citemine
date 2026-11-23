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

## 4. 判断

1. **对规则库，用户的判断成立。** pagesift、pymupdf4llm、liteparse 这一档，在表格和学术版式上普遍不如带版面模型的方案。unpdf、pdf-inspector 的自报分数在通用语料上逼近模型方案，但没有独立复核，也没有在论文语料上测过。
2. **「除非上重型模型」需要修正。** 第二档的 MinerU 4 `basic` 不算重型：纯 CPU、ONNX、每页 6 秒，在 olmOCR-bench 全量上拿到 74.6，CPU 档第一。它和 docext 是同一种思路，也是我们真正的同档对手。11-10 那篇只看了 MinerU 的 VLM，没有覆盖这个档位。Marker 2 `fast` 也属于这一档。
3. **docext 和它们之间没有配对数据。** 我们的 300 篇 JATS 评测只跑了 docext（正文召回 0.96、表格识别 96.8%、结构 F1 中位数 0.923），没有和 MinerU `basic`、Docling 放在同一套打分里比过。所以「比同档好」目前是推测。速度上我们大约 7 秒一篇（约 10 页，M 系列 CoreML），而 MinerU `basic` 在 4 核 EPYC 上 6.2 秒一页。硬件不同，但数量级上可能快接近 10 倍。按第一原则 #15，这一点在桌面版的约束框里有分量。
4. **几个可能存在的反证**，都要靠配对评测确认：
   - MinerU 的页眉页脚去除在 olmOCR 上是 96。
   - 公式：docext 不输出 LaTeX。药学论文里公式少，权重低。
   - Docling 的 TableFormer 在 opendataloader 上的表格分数是 0.887。

## 5. 下一步（待用户决定）

在现成的 300 篇 JATS 评测（`work/layout-eval/`）上加三个对照：MinerU 4 `basic`（CPU）、Docling 默认、Marker 2 `fast`。全部本地运行，不花钱。比较的指标沿用原有的：正文召回、阅读顺序、表格识别与结构 F1，外加每篇耗时。运行前要确认三点：脚本还在不在；MinerU 的许可证条款（「Apache-2.0 + terms」）；Marker 权重的 OpenRAIL-M 营收上限。后两点只影响能不能集成，不影响能不能评测。

## 来源

- pagesift：https://github.com/YOLOW92/pagesift （`docs/benchmarks.md`，1.6.3，2026-11-22 克隆，未运行）
- pdf-cpu-bench：https://github.com/intikhab49/pdf-cpu-bench
- Marker 2 与 Datalab 的数据：https://lumienai.com/news/marker-2-vs-mineru-docling-liteparse-olmocr-bench-benchmark ，https://www.llamaindex.ai/insights/best-ai-pdf-parsers
- opendataloader-bench：https://github.com/opendataloader-project/opendataloader-bench
- firecrawl pdf-inspector：https://github.com/firecrawl/pdf-inspector
- unpdf：https://github.com/iyulab/unpdf （`docs/BENCHMARKS.md`）
- olmOCR-bench：https://huggingface.co/datasets/allenai/olmOCR-bench
