# Local OCR Model Survey for Academic Document Processing

> 日期：2026-03-28
> 目的：为 CiteMine 选型本地 OCR 方案（ONNX + onnxruntime-node + CPU），替代当前 vLLM OCR API 依赖
> 约束：仅处理扫描 PDF 的 OCR（born-digital PDF 用 PDF text layer），90% 英文学术论文 + 10% 中文论文

## 背景

当前 CiteMine 的 OCR 通过 vLLM API 调用远程模型完成。对于桌面端部署（Electron），需要评估是否可以用本地 ONNX 模型替代，以消除 GPU 服务器依赖。目标场景是清晰印刷文本（学术论文、技术报告），不涉及手写、场景文本、相机拍摄。

## 评估模型总览

| 模型 | 参数量 | ONNX 可用性 | Node.js 可行性 | 英文文档质量 | 中文支持 | CPU 可行性 | 许可证 |
|------|--------|------------|---------------|-------------|---------|-----------|--------|
| PP-OCRv5 server | ~70M (系统) | 已有预转换 | 可行 | 优 | 优 | 可行 | Apache 2.0 |
| PP-OCRv5 mobile | ~70M (系统) | 已有预转换 | 可行 | 良 | 良 | 非常快 | Apache 2.0 |
| GOT-OCR2.0 | 580M | 社区版 | 困难 | 优 | 良 | 不实际 | Apache 2.0 (代码) / CC-BY-NC 4.0 (数据) |
| Surya OCR | ~200M+ | 社区导出 | 困难 | 良 | 良 (90+ 语言) | 较慢 | GPL 代码 + cc-by-nc-sa-4.0 模型 (revenue < $5M 豁免) |
| Nougat | 250M/350M | 理论可导出 | 非常困难 | 优 (仅英文) | 不支持 | 不实际 | MIT 代码 / CC-BY-NC 4.0 模型 |
| TrOCR | 62M-558M | 有限支持 | 可行但受限 | 优 (仅单行) | 不支持 | 可行 (小模型) | MIT |
| EasyOCR | ~200M+ | 社区导出 | 间接 | 中 | 良 | 可行 | Apache 2.0 |
| PaddleOCR-VL | 900M | 不支持 | 不可行 | 优 | 优 (109 语言) | 很慢 | Apache 2.0 |
| RapidOCR + PP-OCRv5 | 同 PP-OCRv5 | 核心价值 | 可行 | 同 PP-OCRv5 | 同 PP-OCRv5 | 可行 | Apache 2.0 |

## 详细评估

### 1. PP-OCRv5 Server Models

**概述：** PaddleOCR 3.0 的旗舰 OCR 模型，分 server（精度优先）和 mobile（速度优先）两个版本。在 OmniDocBench 上超越 GOT-OCR2.0、Gemini 2.5 Pro 等 VLM，仅 70M 参数。

**ONNX 文件大小（server 版）：**
- 检测模型 `det.onnx`：~84 MB
- 识别模型（中英日）`rec.onnx`：~81 MB（中文字典版）
- 识别模型（纯英文）`rec.onnx`：~7.5 MB
- 总计（英文场景）：~92 MB；全语言：~165 MB

**英文文档精度（server）：**
- 印刷英文识别准确率：0.8679（严格全行匹配，单字符错即判错）
- 印刷中文识别准确率：0.9013
- 英文检测 F1：0.917
- OmniDocBench edit distance（英文）：0.145，与 Gemini-2.5-Pro 持平

**Mobile vs Server 对比：**
| 指标 | Server | Mobile |
|------|--------|--------|
| 加权平均准确率 | 0.8401 | 0.8015 |
| 印刷英文 | 0.8679 | 0.8753 |
| 印刷中文 | 0.9013 | 0.8605 |
| GPU 推理时间/图 | 0.74s | 0.62s |

注意：印刷英文 mobile 版反而更高（0.8753 vs 0.8679），因为有专门的英文优化版 `en_PP-OCRv5_mobile_rec`，英文场景提升 11%。Server 版在中文、手写、复杂排版上更强。

**CPU 推理速度：** mobile 版在 Intel Xeon Gold 6271C 上 370+ 字符/秒。Server 版约慢 20%。

**Node.js 可行性：** 非常好。已有多个成熟 npm 包：
- `@gutenye/ocr-node`：基于 onnxruntime-node，支持 PP-OCRv4
- `client-side-ocr`：支持 PP-OCRv4 和 PP-OCRv5（含 server 版）
- `Multilingual_PureJS_Based_OCR`：纯 JS 实现，onnxruntime-node
- HuggingFace `monkt/paddleocr-onnx`：预转换 ONNX 模型，含英文/中文/日文等语言包

**许可证：** Apache 2.0（完全自由商用）

**结论：最佳候选。** 英文精度顶级，中文也强，ONNX 生态成熟，Node.js 包现成可用，Apache 2.0 无限制。对于纯英文场景，可用 7.5MB 英文识别模型 + 84MB 检测模型 = 92MB 总计。

---

### 2. GOT-OCR2.0 (General OCR Theory)

**概述：** 580M 参数的端到端 VLM-OCR，基于 Qwen LLM + 视觉编码器。支持纯文本、格式化文档、表格、公式、分子式、乐谱等。

**ONNX 可用性：** 社区贡献的 ONNX 版本存在（@BaofengZan），也有 MNN、GGUF/Llama.cpp、OpenVINO 版本。但不是官方支持的部署路径。

**CPU 推理可行性：** 社区有 CPU 版（@ElvisClaros），但 580M 参数的自回归 Transformer 在 CPU 上逐 token 生成，预计每页 30-60 秒甚至更慢，不实际。

**Node.js 可行性：** 困难。580M 参数的自回归解码器需要复杂的 KV cache 管理，ONNX Runtime Node.js 绑定难以高效处理。

**英文文档质量：** 在 OmniDocBench 上被 PP-OCRv5 超越（PP-OCRv5 的 70M 参数 > GOT-OCR2 的 580M 参数）。

**许可证：** 代码 Apache 2.0，训练数据 CC-BY-NC 4.0。模型权重的许可取决于训练数据——NC 条款可能限制商用。

**结论：不适合本地 CPU 部署。** 模型太大、自回归解码太慢、Node.js 集成困难。作为 API 调用的 VLM OCR 方案已经有 vLLM，不需要换。

---

### 3. Surya OCR

**概述：** Datalab 团队（Marker 背后团队）的文档 OCR 工具包，支持 90+ 语言、布局分析、阅读顺序、表格识别。

**模型架构：**
- 检测：基于 EfficientViT 的语义分割
- 识别：基于 Donut 的修改版（GQA, MoE 层, UTF-16 解码）
- 布局分析：独立的 LayoutPredictor

**模型大小：** README 声称 27M 参数，但这可能只是指早期版本或单个组件。最新版本（v0.17）包含新的 Foundation Model，实际总下载量可能在 200-500MB。

**ONNX 可用性：** 非官方支持。社区有导出尝试（Kaggle 上有 layout model ONNX 的 benchmark），但 text_encoder 导出后比预期大得多。需要自行导出，可能遇到兼容性问题。

**Node.js 可行性：** 差。Python-only 工具包，无官方 ONNX 模型，无 Node.js 绑定。需要完全自行导出和集成。

**英文文档质量：** 声称 "benchmarks favorably vs cloud services"，但缺乏公开的量化对比。在 STROIE 数据集上 ROUGE 70.3%（Google Cloud Vision 87.8%）。

**CPU 推理：** 支持 CPU 运行（自动检测 torch device），但无官方速度基准。

**许可证：** 代码 GPL + 模型 cc-by-nc-sa-4.0。年收入 < $5M 的组织豁免 NC 条款。超过则需购买商业许可。GPL 代码意味着任何使用 Surya 的产品也必须 GPL 开源。

**结论：不推荐。** GPL 许可对商业产品不友好（CiteMine 是 Open Core 模式），ONNX 支持不成熟，Node.js 集成困难，精度不如 PP-OCRv5。Surya 的价值在 Marker（PDF 提取工具）生态中，单独用 OCR 模型没有优势。

---

### 4. Nougat (Neural Optical Understanding for Academic Documents)

**概述：** Meta 的学术文档理解模型，直接将 PDF 页面图像转换为 Markdown（含 LaTeX 公式、表格）。基于 Donut 架构（Swin Transformer 编码器 + mBART 解码器）。

**模型大小：**
- nougat-small：250M 参数（4 层解码器）
- nougat-base：350M 参数（10 层解码器）
- 磁盘大小：~1.2GB (base, F32)

**英文文档质量：** 针对 arXiv 和 PMC 学术论文训练，英文学术文档效果优秀。能直接输出 LaTeX 公式和 Markdown 表格——这是其他 OCR 模型不具备的。

**致命缺陷：**
- **仅支持英文：** "works best with English papers; Chinese, Russian, Japanese etc. will not work"
- **CPU 推理不实际：** 350M 参数自回归 Transformer，序列长度 4096 tokens。CPU 上每页预计 30-120 秒。官方也承认 CPU 上 "failure detection heuristic is not working properly"。
- **ONNX 导出：** 理论上可通过 HuggingFace Optimum 导出 VisionEncoderDecoder，但有已知问题（只导出 encoder，past key values 不支持等）。
- **Node.js 可行性：** 极差。自回归长序列生成 + 复杂 KV cache = ONNX Runtime Node.js 无法高效处理。

**许可证：** 代码 MIT，模型 CC-BY-NC 4.0（禁止商用）。

**结论：不适合 CiteMine。** 不支持中文、CPU 推理不实际、CC-BY-NC 模型禁商用。Nougat 的价值在于 Markdown/LaTeX 直接输出，但仅限英文 + GPU 场景。如果未来需要公式识别，考虑通过 API 调用而非本地部署。

---

### 5. TrOCR (Transformer-based OCR)

**概述：** Microsoft 的 Transformer OCR，图像 Transformer 编码器（BEiT）+ 文本 Transformer 解码器（RoBERTa）。

**模型变体：**
- trocr-small-printed：~62M 参数（encoder 23M + decoder 38M）, ~234 MB (F32)
- trocr-base-printed：~300M 参数，~1.2 GB (F32)
- trocr-large-printed：~558M 参数

**致命缺陷：仅支持单行文本识别。** TrOCR 只能处理裁剪好的单行文本图像，不是全文档 OCR。要处理整页文档需要先用 CRAFT 等检测模型定位文本行，再逐行送入 TrOCR。

**ONNX 可用性：** Xenova/trocr-base-printed（用于 Transformers.js）存在，但有已知问题：
- 导出时 past key values 不支持，解码器性能受限
- HuggingFace Optimum 导出有多个未解决的 issue
- ONNX 格式 "does not read full text"（已知 bug）

**Node.js 可行性：** 通过 Transformers.js 理论可用（Xenova 转换版），但仅限单行识别——需要额外的检测模型 pipeline。

**英文质量：** 在 SROIE（收据）数据集上 SOTA，IAM（手写）约 2-3% CER。EffOCR 用 fine-tuned TrOCR 在 LoCCA 报纸上达到 1.3% CER。但注意这些是单行级别的指标，不含检测误差。

**语言：** 仅英文（printed 和 handwritten 变体）。无中文版。

**许可证：** MIT（完全自由）。

**结论：不推荐单独使用。** 单行限制意味着必须组合检测模型，增加了复杂度。整套 pipeline（检测+识别）的复杂度和体积远超 PP-OCRv5 的一体化方案。仅英文，无中文。如果需要在 Transformers.js 中做轻量 OCR，trocr-small 可以作为备选。

---

### 6. EasyOCR

**概述：** JaidedAI 的多语言 OCR，80+ 语言支持。CRAFT 检测 + CRNN（ResNet/VGG + LSTM + CTC）识别。

**模型大小：**
- CRAFT 检测：~85 MB
- 识别（标准）：~120 MB
- 识别（lite, v2 新增）：~8 MB（标准版 7% 体积，6x CPU 加速）
- 总计（标准）：~200 MB；（lite）：~93 MB

**ONNX 可用性：** 非官方但可行。
- 社区仓库 `Kromtar/EasyOCR-ONNX` 和 `songyokn/easyocr-onnx` 提供修改版
- HuggingFace `asmud/EasyOCR-onnx` 有预转换模型
- 需要手动导出或使用社区版

**Node.js 可行性：** 差。`node-easyocr` npm 包实际上是 Python 子进程包装器（创建 venv + pip install easyocr），不是原生 ONNX 集成。

**英文文档质量：** CER 0.09（GPU），中等水平。不感知文档结构（多栏、阅读顺序），检测 F1 约 0.85。相比 PP-OCRv5 的 0.8679 严格全行准确率，EasyOCR 明显逊色。

**许可证：** Apache 2.0。

**结论：不推荐。** 精度不如 PP-OCRv5，Node.js 集成只有 Python 包装器（违背本地无 Python 依赖的目标），ONNX 支持非官方。Lite 模型是亮点但生态不如 PaddleOCR。

---

### 7. PaddleOCR-VL (VLM-based, 0.9B)

**概述：** Baidu 2025 年 10 月发布的 VLM 文档解析模型，NaViT + ERNIE-4.5-0.3B，0.9B 参数。OmniBenchDoc V1.5 排行榜第一（90.67 分），超越 GPT-4o、Gemini 2.5 Pro。

**ONNX 可用性：** 不支持。官方部署路径是 PaddlePaddle 框架 + vLLM/SGLang 加速。FAQ 明确没有提及 ONNX。Paddle2ONNX 是针对传统 PaddleOCR 模型（PP-OCR 系列），不适用于 VLM 架构。

**CPU 推理：** 官方支持 x64 CPU，但 900M 参数的 VLM 在 CPU 上非常慢。推荐使用 vLLM/SGLang + GPU 部署。

**Node.js 可行性：** 不可行。无 ONNX 导出，需要 PaddlePaddle/vLLM 运行时，无法嵌入 Node.js。

**许可证：** Apache 2.0。

**结论：不适合本地 CPU 部署。** 精度顶级但仅作为 API 服务有意义。如果需要 VLM-level 的文档解析精度，应该通过 vLLM API 调用（与当前 CiteMine 的 OCR 架构一致），不走本地 ONNX。

---

### 8. RapidOCR + PP-OCRv5

**概述：** RapidAI 团队将 PaddleOCR 模型转换为 ONNX 格式，提供跨平台部署工具。本质上是 PP-OCRv5 ONNX 模型的运行时包装器。

**价值：** 不是一个独立模型，而是 PP-OCRv5 ONNX 生态的一部分。提供：
- `rapidocr-onnxruntime`（Python）：最成熟的 PP-OCR ONNX 推理库
- `PaddleOCRModelConvert`：Paddle → ONNX 转换工具
- 预转换模型托管

**Node.js 生态：** 通过上述 npm 包（`client-side-ocr`、`@gutenye/ocr-node` 等）间接使用。

**许可证：** Apache 2.0。

**结论：PP-OCRv5 ONNX 生态的基础设施层，不需要单独评估。**

## 综合对比与推荐

### 第一梯队：可行且推荐

| 方案 | 适用场景 | 总模型大小 | 许可证 |
|------|---------|-----------|--------|
| **PP-OCRv5 mobile (英文专版)** | 纯英文论文，速度优先 | ~92 MB | Apache 2.0 |
| **PP-OCRv5 server** | 中英混合，精度优先 | ~165 MB | Apache 2.0 |

### 第二梯队：有价值但不适合本地 ONNX

| 方案 | 原因 |
|------|------|
| PaddleOCR-VL 0.9B | 精度最高，但只能通过 vLLM API 部署 |
| GOT-OCR2.0 | VLM 架构不适合 CPU |
| Nougat | Markdown 直出很有价值，但仅英文 + CC-BY-NC |

### 淘汰

| 方案 | 原因 |
|------|------|
| Surya | GPL 许可不兼容 Open Core、精度不如 PP-OCRv5 |
| TrOCR | 仅单行识别、无中文、ONNX 导出有 bug |
| EasyOCR | 精度落后、Node.js 需要 Python 子进程 |

## 推荐方案

**主推荐：PP-OCRv5 ONNX (通过现有 npm 生态)**

实施路径：
1. 使用 `monkt/paddleocr-onnx` (HuggingFace) 的预转换 ONNX 模型
2. 英文场景用 `languages/english/rec.onnx` (7.5 MB) + `detection/v5/det.onnx` (84 MB) = 92 MB
3. 中文场景用 `languages/chinese/rec.onnx` (81 MB)，动态按需加载
4. 集成方式：直接用 `onnxruntime-node` 加载 ONNX，参考 `Multilingual_PureJS_Based_OCR` 的纯 JS 实现

**备选方案层级：**
- 本地轻量：PP-OCRv5 mobile ONNX（更快，英文精度接近 server）
- 本地高精度：PP-OCRv5 server ONNX（中文更强，检测更准）
- 远程 API（保持现状）：vLLM + PaddleOCR-VL 0.9B 或 GOT-OCR2（需要 GPU 服务器）

**关键决策点：**
- 如果 CiteMine 桌面端只需处理英文论文 OCR → PP-OCRv5 mobile (英文版) 足够，92 MB 模型 + 纯 JS 实现
- 如果需要中英双语 → PP-OCRv5 server，动态加载语言模型
- 如果需要公式/表格的 Markdown 直出 → 保持 vLLM API 方案（Nougat/PaddleOCR-VL），这不是本地 OCR 能做好的

## 关键发现

1. **PP-OCRv5 是目前最适合本地 CPU 部署的学术文档 OCR 模型，没有之一。** Apache 2.0 许可、70M 参数在 OmniDocBench 上超越 580M 的 GOT-OCR2 和数十亿参数的 VLM，ONNX 生态最成熟。

2. **VLM-based OCR (GOT-OCR2, PaddleOCR-VL, Nougat) 不适合 CPU 部署。** 自回归长序列生成的计算量使得 CPU 推理时间在 30-120 秒/页，不实际。它们的价值在 API 层面。

3. **PP-OCRv5 在英文印刷文本上，mobile 版反而比 server 版更准（0.8753 vs 0.8679）。** Server 版优势在中文、手写、复杂排版。纯英文场景优先 mobile。

4. **Node.js ONNX OCR 生态已经成熟到可以直接使用。** `monkt/paddleocr-onnx` 有预转换模型，`Multilingual_PureJS_Based_OCR` 有纯 JS 参考实现，不需要 Python。

5. **公式和表格的高质量 OCR 仍然需要 VLM。** PP-OCRv5 能处理基本表格，但 LaTeX 公式直出（Nougat 的核心价值）在传统 OCR 模型中没有等价方案。

## 来源

- [PP-OCRv5 HuggingFace Blog](https://huggingface.co/blog/baidu/ppocrv5)
- [PP-OCRv5 Server Rec Model](https://huggingface.co/PaddlePaddle/PP-OCRv5_server_rec)
- [PP-OCRv5 Server Det Model](https://huggingface.co/PaddlePaddle/PP-OCRv5_server_det)
- [PaddleOCR 3.0 Technical Report](https://arxiv.org/html/2507.05595v1)
- [Pre-converted ONNX Models (monkt/paddleocr-onnx)](https://huggingface.co/monkt/paddleocr-onnx)
- [GOT-OCR2.0 GitHub](https://github.com/Ucas-HaoranWei/GOT-OCR2.0)
- [Surya OCR GitHub](https://github.com/datalab-to/surya)
- [Surya License](https://github.com/datalab-to/surya/blob/master/MODEL_LICENSE)
- [Nougat GitHub](https://github.com/facebookresearch/nougat)
- [Nougat Base Model](https://huggingface.co/facebook/nougat-base)
- [TrOCR Documentation](https://huggingface.co/docs/transformers/en/model_doc/trocr)
- [TrOCR ONNX Export Issues](https://github.com/huggingface/optimum/issues/1410)
- [EasyOCR GitHub](https://github.com/JaidedAI/EasyOCR)
- [EasyOCR ONNX](https://github.com/Kromtar/EasyOCR-ONNX)
- [PaddleOCR-VL HuggingFace](https://huggingface.co/PaddlePaddle/PaddleOCR-VL)
- [PaddleOCR-VL Deployment FAQ](https://github.com/PaddlePaddle/PaddleOCR/issues/16823)
- [RapidOCR GitHub](https://github.com/RapidAI/RapidOCR)
- [PaddleOCR Model Convert](https://github.com/RapidAI/PaddleOCRModelConvert)
- [@gutenye/ocr-node](https://github.com/gutenye/ocr)
- [Multilingual PureJS OCR](https://github.com/VrajVyas11/Multilingual_PureJS_Based_OCR)
- [PP-OCRv5 ONNX Conversion](https://github.com/HoVDuc/ppocrv5-onnx)
- [OmniDocBench (CVPR 2025)](https://github.com/opendatalab/OmniDocBench)
- [Open-Source OCR Comparison (E2E Networks)](https://www.e2enetworks.com/blog/complete-guide-open-source-ocr-models-2025)
- [PP-OCRv5 Documentation](https://www.paddleocr.ai/main/en/version3.x/algorithm/PP-OCRv5/PP-OCRv5.html)
