# OCR、文档解析与表格结构模型复查（2026-11）

> 日期：2026-11-10
> 状态：调研完成，待讨论；没有改代码
> 调研类型：方向型
> 前置：`2026-06-17-ppocrv6-evaluation.md`（结论是"维持现有方案、暂不集成"，没有放弃）、`docs/reports/2026-10-22-local-extraction-jats-eval.md`（表格换行单元格搁置，等"表格结构模型本身改进"再看）、`2026-11-10-evidence-classifier-research.md`

## 1. 为什么重查

用户 11-10 的判断：

> “打标是一方面 看看有没有更好的模型能提升效果是另外一方面”

用户还纠正了一个前提。之前认为"数字版 PDF 文字层无损"，用户指出：

> “不一定，因为还有乱码，解析比较麻烦，这是之前没考虑到的，ocr的话不需要考虑这些”

## 2. 本库实测：文字层的问题有多大

本库 887 篇本地 PDF，其中 869 篇的文件还在。

| 问题 | 规模 | 现在怎么处理 |
| --- | --- | --- |
| 完全没有文字层（预检判为扫描件） | 1 篇（0.1%） | 交给在线 OCR |
| U+FFFD 缺字 | 187 篇（21%）；超过 20 处的 52 篇（6%）；能通过过滤的 34,622 段中有 676 段（约 2%） | 只标记 `unrecognized_glyphs`，不修复，原样入库 |
| 符号字体映射错（如 "$" 实为 "≥"） | 纯文本统计量不出来 | docext 字形映射表修一部分，覆盖率未知 |
| 老论文自带的劣质隐藏 OCR 层 | 按词典命中率估约 1% 的论文，噪声大 | 预检放行，乱码直接入库 |

- 缺字多出现在 2010 年以后的论文里，是字体缺少映射造成的，不是老扫描件的问题。
- 缺的大多是负号、μ、±、≥ 这类符号。这正是会改变数值意思的字符。
- 乱码的隐藏 OCR 层例子：1997 年那篇整段没有空格（"Introduction:Radiotherapyis a wellestablishedtreatmentmodalityfor…"），法文老论文里 é 被认成 6（"th6rapeutique"）。
- 第 2 行和最后一行的规模都是估计值：词典命中率在非英文论文和术语密集的论文上也会偏低。

**结论**：PP-OCRv6 那份评估的三个重启条件都没有触发（扫描件只有 0.1%，比当时估计的 5% 还低）。但用户指出的"文字层坏掉"是那份评估没有考虑的第四种情况。它不需要把整篇换成 OCR，只需要对坏掉的区域按页面图像重新识别。

## 3. 文档解析模型与 OCR（2026-06 以后的变化）

**OmniDocBench 榜单**：2026-04-10 起换成 v1.6。前几名依次是 OXR-1.0（97.03）、TeleOCR（96.91）、OvisOCR2（96.47）、PaddleOCR-VL-1.6（96.34）、MinerU2.5-Pro（95.75）、GLM-OCR（95.22）。

- 独立基准 PureDocBench（arXiv 2605.07492）审计发现，OmniDocBench 12.08% 的评分区块标注有误，而且它的排序与 OmniDocBench 不同。（Medium）

**SiliconFlow 托管了 `PaddlePaddle/PaddleOCR-VL-1.5`（免费）和 DeepSeek-OCR（限时免费），但只在国内站 api.siliconflow.cn。**

- SiliconFlow 上提供的只是识别模型，版面检测要在客户端做。PaddleOCR-VL 用的版面模型正是 PP-DocLayoutV3，和我们现在用的是同一个。
- 所以可以把我们已经切好的版面区域图直接送过去识别，版面和标签都沿用我们自己的。
- 按第一原则 #17，这条路用的是用户已有的 key。（High）

**怎样检测文字层坏掉（各家做法）**

- **Docling `replace_broken_text_layer`**（2026-10-27 合入，默认关闭）：每页约 1.2 ms，用四条文字统计规则。在好页面上误报 0/179，在坏页面上检出 9/16。抓不到随机替换的字母，也不看不可见的文字层。
- **Marker**：页级用 DistilBERT 判"坏 OCR"，加上"版面框里有没有文字层的行"、"有没有重叠的重复行"两个检查，只对被标记的区块重新识别。模型许可证有营收上限。
- **PyMuPDF4LLM**：U+FFFD 超过 10%、文字是用矢量图形画出来的、或者存在不可见文字层（render mode 3）时，就对该页做 OCR。只重识别坏区域能让每页耗时减半。
- **FinePDFs**：用 XGBoost 加 127 个特征，判断一页该走文字层还是 OCR。

**风险**

- MinerU #5705：VLM 静默覆盖了数字版论文里本来正确的字符，144 页里有 13 处，4.1.4 版只部分修复。
- VLM 类 OCR 普遍有改变原意的替换、凭空生成内容、重复循环这三类问题（ICDAR 2026 workshop、olmOCR、FinePDFs 都有记录）。
- 对证据类应用来说，**任何替换都要记录文字来源，不能静默覆盖**。

**其他**

- PP-OCRv6 自 6 月以来没有新版本。tiny 版每张图 0.22 s（Xeon）/ 0.35 s（M4），medium 版 3.3 / 5.6 s，数字来自厂商。
- 两轮调研都确认：没有任何版面模型设作者 / 单位类。

来源：https://github.com/opendatalab/OmniDocBench ，https://arxiv.org/abs/2605.07492 ，siliconflow.cn/pricing ，https://www.paddleocr.ai （PaddleOCR-VL 指南），https://github.com/docling-project/docling/pull/4654 ，datalab-to/marker（`builders/line.py`、`providers/pdf.py`），pymupdf.readthedocs.io（OCR plugins），MinerU #5705，arXiv 2510.19817（olmOCR 2），arXiv 2607.24077

## 4. 表格结构模型（TATR 之后）

- **没有公开证据表明哪个模型在"单元格内换行被拆成新行"这个问题上比 TATR 好。** split-merge 类（TABLET 的错误分析把它列为第一类错误）、TableFormer（docling #4028）、VLM（MinerU #5418）、RAGFlow 都报告了同样的问题。FinTabNet 的标注里本身就带着这个错误。（High）
- **PubTables-v2**（Kensho，2025-12，CDLA-Permissive，135,578 张 PMC 大表）：在它上面微调 TATR-v1.1-Pub 后，GriTS_Con 从 0.9585 升到 0.9801。权重没有公开，而且训练和测试来自同一个数据集。（Medium）
- **PaddleOCR 3.x 的单元格检测器**（RT-DETR-L，124 MB，Apache-2.0，可用 ORT 运行）：能输出每个单元格的框，可以作为第二意见，用来合并 TATR 拆开的行。但只有百度内部数据上的指标。（Medium）
- **不推荐**：
  - UniTable：约 1 GB，只能跑 PyTorch。
  - TFLOP：设计上最贴合我们的问题（把多个文字框映射到同一个单元格），但许可证是 CC BY-NC，而且没有公开权重。
  - TableFormerV2：仍在预览，有回退。
  - 用 VLM 做表格：在裁好的单表上不如专用模型（MinerU2.5 TEDS 89，专用模型约 96.5）。

来源：https://arxiv.org/html/2506.07015 ，https://arxiv.org/html/2512.10888v4 ，https://www.paddleocr.ai/main/en/version3.x/module_usage/table_cells_detection.html ，docling #4028，MinerU #5418，https://arxiv.org/html/2501.11800 ，https://arxiv.org/html/2509.22186

## 5. 待讨论的方向（推荐，未定）

1. **文字层质量检测 + 只对坏区域做 OCR 兜底**（第一优先，对应用户的纠正）。
   - 先按页、按区块检测：Docling 的四条规则、不可见文字层（render mode 3）、词典命中率、符号字体检查。
   - 只把被标记的 PPV3 区域图送去识别：SiliconFlow 上的 PaddleOCR-VL-1.5，或本地 PP-OCRv6 tiny。
   - 每处替换都记录文字来源，绝不静默覆盖。
   - 在做之前，先标一小批坏页面，量检测器的准确度。
   - **11-10 用户修正：不用在线 OCR（"太慢了"），改成按字形识别、只用本地小模型。**
     - 用户的思路：既然页面渲染是对的，就把认不出的字形渲染出来，交给模型判断它是什么字。只处理代码已经标出的位置（U+FFFD、私用区、控制字符、形状可疑的字符），其余文字一律信文字层。
     - 用户的要求：误识别 < 0.1%，正确识别 > 99.5%。两条合起来，拒识（保留标记）最多 0.4%。
     - 长尾的规模（只读查数据库）：10-23 以后入库的 362 篇 PDF 里，62 篇仍有 U+FFFD，共 962 处。按前后字符粗分：挨着数字的 16%（25 篇），连字符和重音约 44%，公式和符号串 40%。
     - 现成的小模型：没找到可以直接用的。GlyphNet 只在 GNU Unifont 一款字体上训练；HALCON 是商业软件；PDFBOX-5719 讨论过同样的思路，但没有给出方法。本地 PP-OCRv6 rec 只能当基线，它按行识别，结果要和文字层对齐。
     - 可用的标注数据：`work/glyph-jats` 里 3,025 篇 PMC 的可疑字形，共 31,559 个轮廓、80.7 万次读数，都有 JATS 读法；另有 `GLYPH_MAP` 里人工核对过的 771 个轮廓。
     - 下一步（待用户确认）：离线对比三种做法：①现有 `glyph_shape` 的近邻匹配，扩充参考字体，不用训练；②PP-OCRv6 rec；③小 CNN，输入是字形图加 em 归一化的几何量，训练数据是开源字体合成图加 JATS 标注的真实字形。测试集按出版社 / 字体族留出。先定好通过线再跑。JATS 自身约有 0.4% 的写法差异，比 0.1% 的目标还大，所以 JATS 与模型不一致的地方要人工复核。
2. **表格**：先查清多出来的行是怎么来的，再决定换不换模型。
   - 在那 102 张出问题的表上，判断多出的行来自 TATR 的原始行框，还是来自我们的后处理和分词归格。
   - 对比 v1.1-Pub 与 v1.1-All 两个 checkpoint。All 用 FinTabNet 训练过，而 FinTabNet 的标注里就有这个错误。
   - 之后再考虑用 PubTables-v2 微调，或用单元格检测器做第二意见。
   - **11-10 已查**（`docs/reports/2026-11-10-table-split-rows-source.md`）：真拆行只在 31 张表里（不是 102 张），157 处中 61% 来自 TATR 自己的行框，31% 是后处理加的（集中在 5 张表），9% 是文字兜底。下一步先修评分器的拆行指标和区域归属，再看那 5 张表，微调是否值得之后重新量过再定。
3. **扫描件 / 在线路径**：把在线 OCR 改成"我们自己切的 PPV3 区域图 → SiliconFlow PaddleOCR-VL-1.5"。扫描件只有 0.1%，优先级低，可以和第 1 条共用同一套实现。

## 6. 剩余不确定性

- SiliconFlow 的免费状态和限流情况；只在国内站提供，用户的 key 属于哪个站点未核实。
- PaddleOCR-VL 的 GGUF 在纯 CPU 上的速度，没有人公开过数据。
- 没有标注好的坏页面集，检测器的准确度量不了。
