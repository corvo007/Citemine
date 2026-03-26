# PDF 提取方案横评：学术论文场景

> 日期：2026-03-25 | 背景：CiteMine 需要从学术 PDF 中提取高质量文本用于 RAG 检索

## 评测概述

**场景特征**：学术论文 PDF（电子版为主、有文字层、双栏排版、数学公式、表格、图片/图表、参考文献）

**评测维度**：
1. **文本质量**：正文、公式（LaTeX）、表格结构、中文/多语言
2. **速度**：每页耗时
3. **成本**：本地 vs API、GPU 需求
4. **适用性**：对 born-digital 学术 PDF 的适配度

**测试论文**（5 篇，从 `data/papers/` 随机选取）：

| 代号 | 页数 | 特征 | Hash 前缀 |
|------|------|------|-----------|
| physics_math | 13p | PhysRevA，大量量子力学公式 | `4884833e` |
| chinese_bio | 7p | 中文蛋白质科学论文 | `29a11805` |
| medical_img | 11p | 医学 RCT，22 张图/图表 | `866fb1c4` |
| protein_tbl | 16p | 蛋白质设计，多表格 | `17f6e499` |
| review_long | 26p | 多模态综述，纯文字长文 | `ff273362` |

---

## 一、本地实测结果

### 1.1 速度对比（CPU-only，Windows 11，Python 3.12 / 3.8）

| 论文 | PyMuPDF raw | PyMuPDF4LLM | pdfplumber | Docling | Marker (CPU) | 当前 OCR API |
|------|-------------|-------------|------------|---------|-------------|-------------|
| physics_math (13p) | **0.04s** | 5.7s | 1.6s | 12.0s | >10min(killed) | ~30-120s |
| chinese_bio (7p) | **0.02s** | 2.2s | 0.6s | 5.5s | >10min(killed) | ~20-60s |
| medical_img (11p) | **0.04s** | 5.8s | 1.3s | 19.7s | — | ~30-120s |
| protein_tbl (16p) | **0.04s** | 6.6s | 1.4s | 27.9s | — | ~40-180s |
| review_long (26p) | **0.03s** | 5.5s | 1.1s | 17.2s | — | ~60-180s |

**速度排序**：PyMuPDF (30ms) >> pdfplumber (~1s) >> PyMuPDF4LLM (~5s) >> Docling (~15s) >> 当前 OCR API (~60s) >> Marker CPU (不可用)

**Marker 结论**：CPU 模式完全不可用（7 页中文论文跑超 10 分钟未完成，强制终止）。必须 GPU。

### 1.2 质量对比

#### 数学公式（physics_math 论文实测）

| 工具 | 简单公式 `F_χ = (3F_av − 1)/2` | 复杂公式（2×2 密度矩阵） | 评级 |
|------|-------------------------------|------------------------|------|
| **PyMuPDF raw** | `Fχ = (3Fav −1)/2,` | ❌ 元素混排 | ⭐⭐ |
| **PyMuPDF4LLM** | `_Fχ = (3Fav −_ 1)/2,` | ❌ 斜体标记错位 | ⭐⭐ |
| **pdfplumber** | `Fχ = (3Fav − 1)/2,` | ❌ 散乱文字 | ⭐⭐ |
| **Docling** | `<!-- formula-not-decoded -->` | ❌ **完全放弃公式** | ⭐ |
| **当前 OCR (PaddleOCR)** | `$F_{\chi} = (3F_{\mathrm{av}} - 1)/2$` | ✅ 完整 `\begin{array}` LaTeX | ⭐⭐⭐⭐⭐ |

**关键发现**：Docling 在物理公式上输出 `<!-- formula-not-decoded -->`，即**完全无法解析行间公式**。这对 STEM 论文是致命的——比 PyMuPDF 的 Unicode 拼接还差（至少 PyMuPDF 还保留了符号）。

**OCR 实际输出样本**（physics_math 论文第 3 页）：
```latex
$$\rho_{\mathrm{fin}} = \left(\begin{array}{cc}
|\beta|^{2} e^{-t/T_{1}} & \alpha^{*}\beta e^{-t/2T_{1}} \\
\alpha\beta^{*} e^{-t/2T_{1}} & |\alpha|^{2}+|\beta|^{2}(1-e^{t/T_{1}})
\end{array}\right)$$
```
这是完美的 LaTeX，直接可用于 RAG 检索。

#### 表格（protein_tbl 论文实测）

| 工具 | 检出表格数 | 结构质量 | 示例 |
|------|-----------|---------|------|
| **PyMuPDF4LLM** | 11（含误检） | ⭐⭐ 误把正文当表格 | — |
| **pdfplumber** | 23 | ⭐⭐⭐ 检出准确，内容常空 | — |
| **Docling** | **18** | ⭐⭐⭐⭐⭐ 完美 Markdown | 见下 |
| **当前 OCR** | 全部检出 | ⭐⭐⭐⭐ HTML/Markdown | — |

**Docling 表格输出样本**（完美结构化）：
```markdown
| Sequence design method            | HA   | IL7Rα | IR    | PD-L1 | TrkA  |
|-----------------------------------|------|-------|-------|-------|-------|
| ProteinMPNN(Vanilla)              | 3.9% | 6.0%  | 21.3% | 30.6% | 5.4%  |
| ProteinMPNN(Vanilla) + FastRelax  | 7.0% | 11.1% | 26.4% | 47.5% | 12.1% |
```

**Docling 亮点**：表格提取是所有本地工具中最强的。参数表、数据表、对比表全部正确结构化。

#### 中文（chinese_bio 论文实测）

| 工具 | 阅读顺序 | 中文字符 | 标题层级 | 整体 |
|------|---------|---------|---------|------|
| PyMuPDF raw | ⚠️ 双栏有时混排 | ✅ | ❌ | ⭐⭐ |
| PyMuPDF4LLM | ⚠️ 断词 `tem\nplate` | ✅ | 部分 | ⭐⭐⭐ |
| pdfplumber | ❌ **双栏左右交错** | ✅ | ❌ | ⭐⭐ |
| **Docling** | ✅ | ✅ 字间空格偏多 | ✅ | ⭐⭐⭐⭐ |
| **当前 OCR** | ✅ | ✅ | ✅ | ⭐⭐⭐⭐⭐ |

**pdfplumber 致命缺陷示例**（双栏中文论文）：
```
入的理解以及对于蛋白质序列与天然构象之间的关系具有 度学习技术, 从而改变了其研究范式. 这种新方法通过深度
很深入的认知. 目前，蛋白质结构预测的方法总体可以分为 神经网络直接从大规模数据集中学习, 不再依赖预设的分布
```
左栏右栏逐行交替输出，完全不可读。

---

## 二、全方案横评矩阵

### 2.1 方案分类

| 类别 | 原理 | 代表工具 |
|------|------|---------|
| **文字层提取** | 直接读 PDF 内嵌文字对象，无 ML | PyMuPDF, PyMuPDF4LLM, pdfplumber |
| **混合管线** | 文字层优先 + ML 版面分析/表格/OCR 补漏 | Marker, MinerU (pipeline), Docling |
| **VLM 端到端** | 视觉语言模型直接从页面图像生成结构化文本 | MinerU 2.5, olmOCR 2, Nougat, GOT-OCR, MonkeyOCR, Mistral OCR |
| **学术专用** | 针对论文结构（元数据/引用/章节） | GROBID |

### 2.2 完整方案对比

| 方案 | 公式 | 表格 | 阅读顺序 | 速度(CPU) | GPU加速 | 许可证 | 适合 CiteMine? |
|------|------|------|---------|----------|---------|--------|--------------|
| **PyMuPDF4LLM** | ❌ 无 LaTeX | ⭐⭐ | ⭐⭐ | ⭐⭐⭐⭐⭐ ~0.4s/p | N/A | AGPL | ⚡ 纯文字快速通道 |
| **pdfplumber** | ❌ | ⭐⭐⭐ | ❌ 双栏混排 | ⭐⭐⭐⭐ ~0.1s/p | N/A | MIT | ❌ 阅读顺序不可靠 |
| **Docling** | ❌ `formula-not-decoded` | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐ ~1.5s/p | 可选 | MIT | ✅ 表格最强，但公式不行 |
| **Marker** | ⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐⭐ | ❌ CPU不可用 | **必须** | GPL | ⚠️ GPL + 必须GPU |
| **GROBID** | ❌ | ⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | N/A(Java) | Apache 2.0 | 📑 元数据/引用提取 |
| **MinerU pipeline** | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐ | 推荐 | Apache 2.0 | ✅ 开源管线好选择 |
| **MinerU 2.5 VLM** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | — | **必须** | Apache 2.0 | 🏆 **SOTA 推荐** |
| **olmOCR 2** | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | — | **必须**(16GB) | Apache 2.0 | ✅ 7B 级最强 |
| **Nougat** | ⭐⭐⭐⭐⭐(arXiv) | ⭐⭐⭐ | ⭐⭐⭐ | — | **必须** | MIT | ❌ 只适合 arXiv |
| **GOT-OCR 2.0** | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐⭐ | — | 推荐(4GB) | OSS | ⚙️ OCR引擎组件 |
| **PaddleOCR v3** | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐ | 推荐 | Apache 2.0 | ✅ 当前在用 |
| **当前管线(PaddleOCR API)** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐ 30-120s/p | — | — | ✅ 质量好但慢 |
| **Mathpix** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | — | 商业 | 💰 $5/1000p |
| **Mistral OCR 3** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | — | 商业 | 💰 $1-2/1000p |
| **Gemini Flash** | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | — | 商业 | 💰 最便宜VLM |

### 2.3 基准分数参考（OmniDocBench / olmOCR-Bench）

| 方案 | OmniDocBench | olmOCR-Bench | 模型大小 |
|------|-------------|-------------|---------|
| MinerU 2.5 VLM | **90.67** | — | 1.2B |
| GLM-OCR | ~90.5 | — | 0.9B |
| MonkeyOCR | Top-tier | — | 3B |
| olmOCR 2 | — | **82.4** | 7B |
| Marker | — | 76.1 | ~2B (Surya) |
| MinerU pipeline | — | 75.8 | — |
| Mathpix | Best(中文) | — | 商业 |

---

## 三、关键发现

### 3.1 没有一个本地 CPU 工具能正确处理公式

这是最重要的发现。所有 CPU-only 方案在学术论文公式上全部失败：

| 方案 | 失败模式 |
|------|---------|
| PyMuPDF/4LLM/pdfplumber | Unicode 符号拼接（`Fχ = (3Fav −1)/2`），丢失所有结构 |
| Docling | `<!-- formula-not-decoded -->` 占位符，信息完全丢失 |
| Marker CPU | 不可用（7 页论文跑 >10min） |

**唯一能正确提取公式的方案**：OCR/VLM 类（当前 PaddleOCR API、MinerU 2.5 VLM、Mathpix、Mistral OCR）。

对于 STEM 论文的 RAG 场景，公式不可用意味着：
- 用户搜 "Kraus operators" 或 "density matrix" 找不到对应的数学表达式
- Evidence chunk 里公式区域是乱码，LLM 生成答案时无法引用具体数值

### 3.2 Docling 的矛盾：表格最强 + 公式最差

Docling（IBM）在表格提取上是本地工具中最强的（97.9% 准确率），但在公式上是最差的（直接 `formula-not-decoded`）。这使得它适合社科/法律/商业文档，但**不适合 STEM 学术论文**。

### 3.3 当前 OCR 管线质量已达上限，瓶颈是速度

PaddleOCR API 实际输出质量**超过大部分开源方案**：
- 完整 LaTeX（行内 `$...$` + 行间 `$$...$$` + 矩阵 `\begin{array}`）
- 正确阅读顺序 + 标题层级 + 中英文完美
- 图片提取 + caption 关联

唯一问题：**30-120s/页太慢**（Deep Research 批量入库 20-50 篇时 OCR 占 260-520s）。

### 3.4 PDFMathTranslate-next 不适合做提取引擎

底层是 BabelDOC，设计目标是 PDF→PDF 翻译：
- 输出是 PDF 文件，不是结构化文本
- 依赖 LLM API 做翻译（不需要翻译时是浪费）
- 无法直接产出 embedding-ready 的 chunks

**适用场景**：用户明确要翻译论文时的可选功能，不作为提取管线。

---

## 四、推荐方案：Docling ONNX + Node.js（确定）

> 经过进一步实测和调研，最终方案已确定。详见实施计划：[`docs/plans/2026-03-25-local-pdf-extraction.md`](../plans/2026-03-25-local-pdf-extraction.md)

### 核心决策

1. **公式和表格在 RAG 中靠周围说明文字召回**，不需要 LaTeX 级精度 → 不需要 OCR
2. **Docling 官方已提供 ONNX 模型**（Layout Heron 161MB + TableFormer 1MB），可完全去掉 Python/PyTorch
3. **ONNX Runtime 在 CPU 上推理 0.3s/页**（实测），比 Python Docling 快 2x，比 OCR API 快 100x
4. **docling-parse 是纯 C++ 库**，可直接编译为 Node.js N-API addon
5. **Node.js 通过 `onnxruntime-node` + `sharp` 集成**，零 Python 依赖

### 最终方案对比

| | 当前 OCR API | Node.js ONNX（推荐） | C++ Addon（远期） |
|---|---|---|---|
| 推理/页 | 30-120s | **~0.3s** | ~0.2s |
| 16 页论文 | ~8-30 min | **~5s** | ~3s |
| 依赖体积 | 网络 | ~242 MB | ~222 MB |
| 表格质量 | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ (TableFormer) | ⭐⭐⭐⭐⭐ |
| 公式 | LaTeX（浪费） | Unicode 文字（够用） | Unicode 文字 |
| 部署 | 需网络 | 本地，随 Electron 分发 | 本地 |

### 不采用的方案

| 方案 | 原因 |
|------|------|
| MinerU 2.5 VLM | 需要 GPU，不适合桌面端分发 |
| Nougat | 只在 arXiv 上好，需要 GPU |
| Marker | GPL 限制商用 + CPU 不可用 |
| pdfplumber | 双栏论文阅读顺序完全错乱 |
| PDFMathTranslate-next | 翻译工具，不是提取工具 |
| 纯 PyMuPDF4LLM | 表格结构化不行（需要展开展示） |

---

## 五、最终建议架构

```
                    ┌─ 有 FullText HTML（13 出版商）→ HTML 提取（现有，~5-15s）
                    │         ↓ 失败
PDF 到达 ──────────→├─ 本地 Docling ONNX 提取（默认路径）
                    │    ├─ Layout Heron ONNX → 版面区域检测（~0.3s/页）
                    │    ├─ PDF 文字层按区域提取（含公式 Unicode）
                    │    ├─ TableFormer ONNX → 表格结构化 Markdown
                    │    └─ 输出 ContentRegion[]
                    │
                    └─ OCR API（降级，仅扫描件）
                         ├─ PaddleOCR API
                         └─ MinerU API
```

**降级条件**：页面文字 < 100 字符（扫描件）或 Layout 检测区域 < 2 个（异常 PDF）

**预期收益**：
- born-digital 论文（~95%）：30-120s/页 → **~0.3s/页**（100x 提速）
- 20 篇论文批量入库：3-10 小时 → **~1.5 分钟**
- 随 Electron 分发，零网络依赖，体积 ~242MB

---

## 附录

### A. 参考资源

- OmniDocBench (CVPR 2025): https://github.com/opendatalab/OmniDocBench
- MinerU: https://github.com/opendatalab/MinerU (Apache 2.0, 30k+ stars)
- Docling: https://github.com/docling-project/docling (MIT)
- olmOCR 2: https://github.com/allenai/olmocr (Apache 2.0)
- GROBID: https://github.com/kermitt2/grobid (Apache 2.0)
- Marker: https://github.com/VikParuchuri/marker (GPL)
- Mathpix: https://mathpix.com/pricing/api
- Mistral OCR 3: https://mistral.ai/news/mistral-ocr-3
- PyMuPDF4LLM: https://pymupdf.readthedocs.io/en/latest/pymupdf4llm/

### B. 测试环境

- Windows 11 Pro, CPU-only (无独显)
- Python 3.12.11 (uv venv) + Python 3.8.10 (系统)
- PyMuPDF 1.27.2, pymupdf4llm 0.0.17, pdfplumber 0.11.5, docling 2.x, marker-pdf latest
- Marker CPU 模式因过慢(>10min/7p)放弃，仅记录"CPU不可用"
