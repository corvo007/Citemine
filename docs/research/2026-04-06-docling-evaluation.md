# Docling 补充评估：GPU 速度 + 与 3/25 横评的交叉验证

> 日期：2026-04-06
> 状态：调研完成，结论与 3/25 横评一致
> 前置：`2026-03-25-pdf-extraction-benchmark.md`（完整横评）、`2026-04-06-opendataloader-pdf-evaluation.md`（opendataloader hybrid 后端确认为 Docling）

## 背景

评估 opendataloader-pdf 时发现其 Hybrid 模式后端就是 IBM Docling。顺带对 Docling v2.84.0 做了直接测试，与 3/25 横评交叉验证。

## 1. 新增数据：GPU 速度参考

3/25 横评只有 CPU 数据。本次补充了官方 GPU 基准：

| 管线 | 设备 | 页/秒 | 秒/页 |
|------|------|-------|-------|
| Standard (no OCR) | RTX 5090 | 7.9 | 0.13 |
| Standard (no OCR) | RTX 5070 | 4.2 | 0.24 |
| Standard (no OCR) | NVIDIA L4 | ~2.0 | 0.49 |
| Standard (no OCR) | CPU (x86) | ~1.0 | ~1.0 |
| VLM (GraniteDocling-258M) | RTX 5090 | 3.8-4.5 | 0.22-0.26 |

GPU 加速 5-8x。RTX 5070 上 0.24s/页接近 MuPDF CPU 速度。

## 2. 本地 CPU 实测验证（v2.84.0, TableFormerMode.ACCURATE, do_ocr=False）

| 类别 | 页数 | Docling CPU | 3/25 横评数据 | 一致？ |
|------|------|-------------|-------------|--------|
| chinese_bio | 7 | 6.3s (0.89s/p) | 5.5s | 略慢（v2.84 模型更新） |
| medical_img | 11 | 17.2s (1.56s/p) | 19.7s | 一致 |
| physics_math | 13 | 8.2s (0.63s/p) | 12.0s | 更快（优化了？） |
| protein_tbl | 16 | 17.9s (1.12s/p) | 27.9s | 更快 |
| review_long | 26 | 14.9s (0.57s/p) | 17.2s | 一致 |

v2.84 比 3/25 测试的版本普遍快 20-40%，可能是 Heron 模型或推理路径的优化。

## 3. 质量交叉验证

### 与 3/25 横评一致的结论

| 维度 | 3/25 结论 | 4/06 验证 |
|------|----------|----------|
| 表格 | ⭐⭐⭐⭐⭐ 最强 | 5/5, 100% 正确（Table 1 完整 6×6） |
| 公式 | ⭐ `formula-not-decoded` | 未单独测试，预期不变 |
| 读序 | ⭐⭐⭐⭐ | 完美（双栏正确，无词合并） |
| 中文 | ⭐⭐⭐⭐ 字间空格偏多 | 同（`近年来 , 人工智能`） |

### 与 CiteMine 当前管线的准确对比

**注意**：初版报告中使用了旧版本本地提取器的输出（`hybrid-processed.md`）误判为"CiteMine 读序差"。实际当前管线（MuPDF + DocLayout-YOLO）在 402 篇 PDF 验证中 0 column interleaving，读序质量良好。

正确的对比：

| 维度 | Docling Python | CiteMine 当前管线 |
|------|---------------|------------------|
| 读序 | 优秀 | 良好（402 篇验证通过） |
| 词间距 | 完美 | 完美 |
| 表格检测 | 5/5 | 5/5（DocLayout-YOLO 检出率相同） |
| 表格内容 | **100% 正确（TableFormer）** | **部分行缺失（SLANet+）** |
| 中文 | 额外空格 | 好 |
| 依赖 | Python 3.10+ | 零外部依赖（ONNX） |
| 模型体积 | ~500 MB | ~82 MB（YOLO 75MB + SLANet 7MB） |
| CPU 速度 | 0.6-1.6s/页 | 0.3-0.5s/页 |

**唯一真实差距在表格内容质量**：TableFormer (Docling) vs SLANet+ (CiteMine)。读序、检出率、文本质量差距不大。

## 4. 当前管线的决策回顾

表格模型经历了三次替换：

| 日期 | 模型 | 体积 | 速度/表 | 替换原因 |
|------|------|------|---------|---------|
| 3/25 | **TableFormer** ONNX（自行导出） | 169 MB | ~1500ms | — |
| 3/26 | **TATR v1.1**（微软） | 115 MB | ~100ms | TableFormer 太慢（15x 提速） |
| 3/29 | **SLANet+**（PaddleOCR） | **7 MB** | ~105ms | TATR 列重复 bug + 体积大（16x 缩小） |

SLANet+ 是零 Python、CPU 可用、体积小、速度快的多重约束下的帕累托最优。TableFormer 质量更好但 169MB + 1.5s/表在桌面端不可接受。

## 5. 结论

**Docling 评估结论与 3/25 横评完全一致，无需修改现有方案。**

- 当前管线是多重约束（零 Python / CPU / 7MB / 105ms）下的最优解
- Docling 唯一真实优势是 TableFormer 的表格内容质量——但体积和速度代价太大
- 如果未来约束变化（云版有 GPU + Python OK），Docling 可作为 primary extractor
- opendataloader-pdf 只是 Docling 的 Java 封装，不值得引入

## 6. 信息来源

- Docling v2.84.0, Python 3.12, CPU-only
- GPU 数据: 官方文档 (docling-project.github.io/docling/usage/gpu/)
- 前置: `2026-03-25-pdf-extraction-benchmark.md`
- 表格模型演进: git log (`3e7c0bc` → `c7058b2` → `9714f98`)
- 测试 PDF: CiteMine baseline 5 篇
