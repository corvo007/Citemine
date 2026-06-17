# PP-OCRv6 评估 + 扫描件本地化可行性实测

> 日期：2026-06-17
> 状态：调研 + 实测完成，**决策：维持现有方案不变（不集成 PP-OCRv6）**
> 类型：竞品/模型评估（PDF 提取赛道）+ 自有 pipeline（docext）扫描件路径可行性验证
> 触发：用户 "百度出了一个新的 OCR 模型 PP-OCRv6，速速去测试调研一下"
> 前置：延续 `2026-06-06-liteparse-evaluation.md` 的 docext 定位框架

## 0. 一句话结论

PP-OCRv6 是通用文字识别 OCR（det+rec）的新一代，**对 born-digital 数字版 PDF 无价值**（MuPDF 直读无损 100%，OCR 91-94% 且慢）；对**扫描版**，实测把 v6 接进 docext 现有 pipeline（PPV3 版面 + read_order + v6 识别 + TATR 表格）**可达到与 MinerU API 同一量级**（纯文本 96.3% vs 87.0%，含表格 81.6% vs 80.5%，OHR-Bench GT 实测），技术上完全可行。但**扫描件仅占 ~5% 低频路径**，集成需真实工程投入（C++ rec + 暴露 read_order + 表格 cell 匹配调优 + 134MB 模型 + 跨平台重编译），且 v6+TATR 在密集表格上仍略逊 MinerU。**成本/收益在前端开发前不成立 → 维持现有方案（数字版 MuPDF / 扫描版 MinerU API），方案已验证可行，待"扫描件成为真痛点"或"建 docext OCR API 服务需自有全栈"时再启动。**

## 1. 问题定义

PP-OCRv6（百度 2026-06-11 发布）是否值得跟进/接入 CiteMine 的 PDF 提取 pipeline？连带验证：能否用本地 OCR 模型替代扫描件路径的 MinerU API（用户目标"彻底摆脱 API"）。

**成功标准**：(1) 用能力矩阵（第一原则 #18）判断是否独占格子；(2) 用约束框（#15）评估部署可行性；(3) **实测**质量与速度，不轻信厂商 benchmark；(4) 若接入，给出与现有 pipeline 同量级的量化对比。

## 2. 调研发现

### 2.1 PP-OCRv6 是什么（技术报告精读，arXiv:2606.13108）

> 注：官方文档页（paddleocr.ai）未链接论文；arXiv ID 经搜索得到。全文 + 附录 A-F 经 curl 通读。

- **本质**：文字检测（DB head 输出多边形）+ 文字识别（CTC 推理 + NRTR 训练监督），统一 LCNetV4（MetaFormer）backbone。**纯行级 OCR，无版面分析、无阅读顺序、无表格结构、无公式**——后三者属隔壁 PP-StructureV3 / PaddleOCR-VL，不在 PP-OCRv6 范围。
- **模型档位**：tiny 1.5M / small 7.7M / **medium 34.5M** 参数。**medium 是最大档，无 server 版**——v6 主题就是 "scaling down"，拿 34.5M medium 比 v5_server。**没有更大模型可退守。**
- **ONNX 体积**：det tiny 1.7 / small 9.4 / medium 59.2 MB；rec tiny 4.3 / small 20.2 / medium 73 MB。→ **medium det+rec ≈ 134MB，small ≈ 30MB**（约束框 <250MB 内）。
- **License**：Apache 2.0。官方已发 ONNX（HF `PaddlePaddle/PP-OCRv6_*_onnx`）；Node 生态有 `ppu-paddle-ocr` / RapidOCR（onnxruntime，目前打包 v5）。
- **Benchmark 是内部私有集**（检测 16 类 / 识别 15 类），**非公开 benchmark**（无 OmniDocBench/ICDAR）→ 数字不可跨厂商比较、不可复现。
- **"暴打十亿级 VLM"**（检测 86.2 vs Gemini-3.1-Pro 46.8 / GPT-5.5 45.6 / Qwen3-VL-235B 38.3）：检测对比对 VLM **结构性不公平**（VLM 本不输出紧致多边形，论文自认）；识别对比偏向对抗性难场景（古籍/点阵/工业字）。
- **印刷体识别准确率**：medium 91.5% (中) / 94.1% (英)——**不是 99%+**。这是对 born-digital 最相关的代理数。
- **幻觉**：medium 93.2%（仍 ~6.8% 幻觉，但远好于 VLM 的 72-85%）。
- **表格区域检测反而比 v5 退步**（96.8 vs 97.1，Table 4）。
- **vs v5**：识别 +5.1%，检测 +4.6% Hmean；增益集中在日文/古籍/屏幕等难场景，印刷中文仅 +1.4。

### 2.2 docext 现状（核对 `src/Providers/OCR/LocalExtractor.ts` + `packages/docext/native/src/addon.cpp`）

- **born-digital 主路径**：MuPDF 直读文字层（~5ms，含字体/bbox/阅读顺序）+ PPV3 版面分类 + TATR 表格 + PostProcessor（ParaSplit/TextAssembler）。
- **扫描件路径**（`LocalExtractor.ts:557` median<300 字符 / `:562` U+FFFD>2%）→ 抛错 "Use OCR API instead" → 整篇外发 **MinerU API**。
- **关键发现 1**：docext native addon（addon.cpp 1031 行）**已链接 ONNX Runtime（PPV3）+ NCNN（TATR）+ MuPDF**。PPV3 与 TATR 吃的是渲染后像素，**与来源无关**——即扫描件也能跑，docext 本地已具备 2/3 扫描件处理能力（版面 + 表格），唯缺**文字识别**（扫描件无文字层，MuPDF 读不出）。
- **关键发现 2（read_order 被白扔）**：addon.cpp:306 注释 `fetch_name_0: [300,7] = [class_id, score, x1,y1,x2,y2, read_order]`，但代码只读前 6 列（`data[off+2..+5]`），**丢弃了第 7 列 read_order**。born-digital 阅读顺序来自 MuPDF 文字流，用不上它；扫描件无 MuPDF 文字流，**只要多读一列即可拿到 PPV3 的 Global Pointer 逻辑阅读顺序**。

### 2.3 OHR-Bench 提供 ground truth + MinerU 基线

`OHR-Bench/retrieval/` 内有：`gt/`（逐页 GT，Markdown+LaTeX）、`MinerU/`（MinerU API 在同批文档上的真实输出）、`Qwen2.5-VL/`。521 篇扫描件有 GT+MinerU。**这使得"本地 v6 能否替代 MinerU API"可量化对比**（指标：1−归一化编辑距离，markup 归一化后比纯文本内容）。

## 3. 设计讨论过程（推理链 + 实测）

> 本次由用户连续追问驱动，产生多次作者自我修正（最有价值的部分）。所有数字为本机实测（RTX GPU via DML / onnxruntime + rapidocr + 项目自有 PPV3/TATR ONNX）。

### 3.1 RECALL：框架现成，v6 落在已排除的格子

11 天前的 liteparse 评估已建立框架。用户历史洞察（2026-05-12 原话）："通用 OCR 对 born-digital 是**逻辑上荒谬的事**——文字已精确到每字符坐标，却渲染成像素再用 AI 猜回来。" 架构决策（2026-04-01）："砍掉本地 OCR 模型栈，扫描件扔在线。" 故初判：v6 是通用 OCR，落在已排除格子。

### 3.2 用户 "实测，说不定能彻底摆脱 API" → 重构框架

用户目标把"5% 边缘路径"升级为"关掉最后一个外部 API 依赖"。重构认知：docext 已本地化版面+表格 2/3，v6 恰好补文字识别这块缺口 → 扫描件全本地（PPV3+v6+TATR）替代 MinerU 在架构上成立。这把问题从"要不要跟进通用 OCR"变成"能否摆脱 MinerU API"。

### 3.3 用户 "你只搜索了没读技术报告" → 精读 arXiv（见 §2.1）

公正的批评。派 agent 通读 arXiv:2606.13108，得出：内部 benchmark、印刷 91-94%（非 99%）、VLM 对比不公平、纯 det+rec 无版面/表格/公式、medium 为最大档。**关键推论**：对 born-digital 数字版，OCR 天花板 91-94% 永远比不过文字层直读的无损 100%——报告里找不到 OCR 优于直读的证据，因为它从不测这个对照。

### 3.4 用户 "分两类：扫描版 + 数字版" → 二分框架（贯穿全篇）

正好对应 docext 两个 OCR 路由条件（median<300 = 扫描版；U+FFFD>2% = 数字版但编码损坏）。"OCR 是否更好"必须分开问：数字版（MuPDF 直读 vs OCR）vs 扫描版（无文字层，OCR vs MinerU）。

### 3.5 实测数字版 + 用户 "这么慢吗，都是 CPU 跑的吗" → 作者修正"慢 25 倍"的错误归因

- 数字版 raw v6（无后处理）：与 MuPDF ground truth 相似度仅 **49.84%**——但**不是识别错**（字符数 2570 vs 2566 几乎一致，中文字形全对），是**双栏阅读顺序被打乱**（v6 无版面，两栏交错）。
- 初版我说"慢 25 倍所以数字版不用"——**用户揪出这是 CPU 三重最坏情况**。实测 GPU：

| 配置 | 总耗时 | det | rec(93 行) |
|---|---|---|---|
| CPU medium batch6 | 12.66s | 2.45s | 10.19s |
| DML(GPU) medium batch6 | 2.11s | 0.33s | 1.61s |
| **DML(GPU) medium batch32** | **1.55s** | 0.27s | 1.10s |

- **作者修正**：数字版不用 OCR **不是因为"太慢"**，而是 MuPDF 直读**无损 100% + 零推理（~5ms）**——OCR 哪怕 GPU 1.55s 也是拿 100%→99%、5ms→1.55s 换不到任何东西。理由是"无损 + 无可得"，不是速度。

### 3.6 用户 "别手搓，用我们的 TS/CPP 实现接进去" → 用项目真 PPV3 + read_order

我先用中点分栏手搓阅读顺序（page 4 即崩）。用户否决。改用**项目自己 ship 的 `pp_doclayoutv3.onnx`** + 复刻 addon 预处理（800×800 squash、/255、scale_factor）+ **读出 read_order（第 7 列）**。这才是真 pipeline 会用的阅读顺序。

### 3.7 用户 "测试 10 篇扫描版" → 端到端跑通，发现并修正重复 bug

10 篇真扫描件（DUDE 学术 + 数学教材），全部 `read_order_ok=True`。初版逐区域 OCR 导致标题/内联公式重复——根因是我漏了 `removeOverlappingDetections`（真 pipeline 有）。**修正为"v6 det 整页跑一次 → 每行只检测一次 → 按 read_order 分配给 PPV3 区域"**（正是 LocalExtractor 换文字源的真集成方式），重复消失，速度也降到 rec 0.34-1.73s/页。数学公式识别意外地好（φ/π/Φ/∈/⊆/→ 全对），但公式结构（LaTeX）不做——已知减法。

### 3.8 用户 "OHR-Bench 有参考答案吗" → 量化三方对比（见 §2.3）

**纯文本 eval（33 页，5 学术 + 10 教材，1−NED markup 归一化）：**

| | v6 本地 pipeline | MinerU(API) |
|---|---|---|
| 总体 | **96.3%** | 87.0% |
| 学术 prose | **96.7%** | 82.6% |
| 数学教材 | 95.5% | **97.2%** |

学术 prose v6 反超 MinerU 的原因**不是识别更强，是接进了 PPV3 版面过滤**：剔除页眉/页脚/页码（`EXCLUDE_LABELS`），输出干净正文匹配 GT；MinerU 倾向输出全部内容（含 boilerplate）反被编辑距离惩罚。**这是"接进现有 pipeline"的增值——PPV3 语义版面 + read_order + v6 识别的组合拳，不是裸 OCR。**

### 3.9 用户 "接 TATR 表格，和现有 pipeline 一个量级" → 忠实移植真 TATR

用项目自己的 TATR NCNN 模型（`resources/models/tatr-structure/`，python ncnn 加载，输出 [125,7]+[125,4] 与 addon 一致）+ **忠实翻译** addon 的 TableStructureWorker 后处理 + LocalExtractor 的 `buildMarkdownFromStructure`（非另造）。之前 table 区域被整个丢弃（`NONTEXT` 含 "table"），现在 TATR 找回表格结构+文本。

**含表格 eval（53 页，7 表格密集 + 5 学术，构建 29 个 TATR 表格）：**

| 文档类型 | v6+TATR | MinerU |
|---|---|---|
| **总体** | **81.6%** | 80.5% |
| 学术 prose | 95.7/93.4/98.7/93.8/100 | 60.3/90.3/90.8/95.8/96.0 |
| 密集表格(finance/admin) | 略逊（含一篇 finance 38.4% 崩） | 76-83% 更稳 |
| 公式数学 | 略逊（不做 LaTeX） | 更优 |

**"一个量级"成立**（81.6% vs 80.5%），但分项诚实：prose 明显赢，密集表格 MinerU 更稳（我的 TATR cell 匹配在密集表单上有弱点，如 finance 38.4% 离群），公式 MinerU 赢。

### 3.10 用户决策 "维持现有方案不变，写调研报告"

证据链完整后，用户判断：**不集成 v6，维持现有方案。** 见 §4 决策理由。

## 4. 最终决策与理由

**决策：维持现有方案不变。数字版走 MuPDF 直读，扫描版 fallback MinerU API。不集成 PP-OCRv6。**

**理由（成本/收益 + 二分定论）：**

1. **数字版（~95%）：OCR 无价值。** MuPDF 直读无损 100% + 零推理；v6 天花板 91-94% 且需 ML 推理。实测加阅读顺序后真识别相似度 99.18%——仍 <100% 且慢。**接入只会变慢变差，零增益。**
2. **扫描版（~5%）：可行但成本/收益当前不成立。**
   - 技术上验证可行：PPV3+v6+TATR 全本地，质量与 MinerU 同量级（prose 更优、密集表格略逊），GPU ~1.5s/页，彻底离线免费。
   - 但扫描件低频（现代文献多 born-digital，药学研究者命中率可能 <5%），为去掉一个低频 API 要做真实工程：C++ rec（CTC ~50 行）+ 暴露 PPV3 read_order（1 行）+ DB det 投影切行 + **表格 cell 匹配调优**（当前密集表格弱于 MinerU）+ 134MB 模型分发 + 跨平台重编译。
   - v6+TATR 在密集表格上**尚未稳定超过 MinerU**——摆脱 API 不能以牺牲表格质量为代价。
   - 前端开发是当前最高优先级（CLAUDE.md），不应在此前投入扫描件本地化。
3. **能力矩阵判断**：v6 不独占 CiteMine 约束框内的格子——数字版被 MuPDF 覆盖，扫描版被 MinerU API 覆盖且 v6+TATR 仅持平。**非独占 → 当前不引入**（第一原则 #18）。

**该方案已验证可行，工作不浪费**——§5 记录完整集成路径，待触发条件满足时直接启动。

## 5. 若未来启动：集成路线图（不浪费本次验证）

**触发条件**（满足其一再启动）：(a) 扫描件成为真实高频痛点；(b) 建 docext OCR API 付费服务，需自有全栈不依赖 MinerU（此时拥有完整本地栈有战略价值）；(c) 用户硬约束要求完全离线零 API。

**集成方案（C++ addon 路径，已核查可行）：**
1. **暴露 PPV3 read_order**：addon.cpp `LayoutDetectWorker` 多读 `data[off+6]`，`NativeDetection` 加 `readOrder` 字段（~1 行 + 接口）。
2. **加 v6 rec**：复用现有 ORT env + `LayoutDetectWorker` AsyncWorker 模式，新增 `initRec` + `recognizeText(rgb,w,h) → NativeTextLine[]`（CTC 贪心解码 ~50 行 + 18708 字典）。输出形状同 MuPDF `NativeTextLine`，无缝插入 LocalExtractor 现有区域分配 + PostProcessor。
3. **v6 det**：实现 DB 后处理（轮廓提取 ~300 行）**或**绕过——用 PPV3 文字区域 + 行投影切行喂 rec（省掉 DB det）。
4. **扫描件路径改造**：`LocalExtractor` 抛错前增加分支——render → PPV3（含 read_order）→ v6 recognizeText 替代 MuPDF textLines → 复用区域分配 + TATR + PostProcessor。
5. **表格 cell 匹配调优**：本次实测密集表格弱点需专项（cell-text 分配 / 续表 / spanning），并用 TEDS 指标评测（非纯文本编辑距离）。
6. **模型分发**：small（30MB）优先（速度快 4×、印刷体仅低 ~1pp），medium（134MB）可选高精度；Git LFS + 跨平台 CI 预编译（addon 已有）。

**预期质量（本次保守下界，接真 PostProcessor 后更高）**：扫描纯文本 96.3% ≥ MinerU；含表格 ≈ MinerU 同量级。

## 6. 开放问题

1. 数字版"文字层编码损坏"（U+FFFD>2%）子类现也外发 API——若本地化扫描栈建成，这一小撮可顺带本地处理（行为同扫描件）。优先级随扫描栈。
2. 密集表格 cell 匹配如何稳定超过 MinerU？需 TEDS 评测 + 续表/spanning 专项调优。本次纯文本指标未充分暴露/未充分credit 表格结构。
3. docext OCR API 付费服务若上马，本地全栈（PPV3+v6+TATR）vs 继续转售 MinerU 的成本/毛利对比——影响触发条件 (b)。

## 7. 信息来源

**模型/论文：**
- PP-OCRv6 技术报告：Zhang et al., "PP-OCRv6: From 1.5M to 34.5M Parameters, Surpassing Billion-Scale VLMs on OCR Tasks," arXiv:2606.13108v1（2026-06-11）— 全文 + 附录 A-F 精读
- 官方文档：https://www.paddleocr.ai/main/version3.x/algorithm/PP-OCRv6/PP-OCRv6.html
- HF 模型：https://huggingface.co/collections/PaddlePaddle/pp-ocrv6 （det/rec × tiny/small/medium，safetensors + onnx）
- PaddleOCR 3.0 技术报告（区分 v6 与 PP-StructureV3）：arXiv:2507.05595
- Node 生态：`ppu-paddle-ocr`（onnxruntime-node/web）、RapidOCR、oar-ocr(Rust)

**评测数据：**
- OHR-Bench（`OHR-Bench/retrieval/gt`、`/MinerU`、`/Qwen2.5-VL`）— GT + MinerU API 真实输出
- 测试文档：DUDE 扫描学术 5 篇 + 数学教材扫描 + finance/admin 表格密集扫描

**代码库：**
- `packages/docext/native/src/addon.cpp`（PPV3/TATR/MuPDF native，read_order 第 7 列被丢弃的位置在 LayoutDetectWorker）
- `src/Providers/OCR/LocalExtractor.ts`（混合管线 + `buildMarkdownFromStructure` + `removeOverlappingDetections`）
- `resources/models/pp_doclayoutv3.onnx`（130MB，本次实测直接使用）、`resources/models/tatr-structure/*.ncnn`（TATR，python ncnn 实测）

**实测环境（repo 外，不污染 git）：** `D:/ppocrv6-test`（uv venv 3.12 + rapidocr-onnxruntime + onnxruntime-directml + python ncnn + 项目 PPV3/TATR + v6 medium ONNX 134MB）

**相关历史文档：**
- `docs/research/2026-06-06-liteparse-evaluation.md`（docext 定位框架 + 约束框/能力矩阵方法论）
- `docs/research/2026-03-25-pdf-extraction-benchmark.md`、`2026-04-06-docling-evaluation.md`（约束框淘汰逻辑）

**用户领域知识/决策：**
- "通用 OCR 对 born-digital 是逻辑上荒谬的事"（render→recognize 信息有损往返）——贯穿数字版判断
- 揪出"慢 25 倍"是 CPU 最坏情况归因错误，推动 GPU 实测 + 修正为"无损+零推理"才是数字版不用 OCR 的真因
- "别手搓，用我们的实现"——否决中点分栏，推动用项目真 PPV3 read_order + 真 TATR + 忠实移植 buildMarkdownFromStructure
- 最终决策"维持现有方案不变"——基于成本/收益（扫描件低频 + 真实工程投入 + 密集表格未超 MinerU + 前端优先）
