# Phase 1 验证结果：Local PDF Extraction ONNX

> 日期：2026-03-25

## 验证环境

- Node.js v22.18.0, onnxruntime-node 1.24.3, sharp 0.34.5
- Windows 11 Pro, CPU-only
- PDF 渲染：PyMuPDF 子进程（Phase 1 临时方案）

## 1. Layout Heron ONNX ✅ 通过

| 指标 | 结果 |
|------|------|
| 模型加载 | **851ms** |
| 推理速度 | **~455ms/页**（含 sharp 预处理） |
| 检测类别 | Text, Section-header, Formula, Picture, Table, Caption, Page-header/footer 等正确检出 |

**对比 Python**：

| | Python ONNX (ort) | Node.js ONNX (ort-node) |
|---|---|---|
| 模型加载 | 910ms | 851ms |
| 推理/页 | 305ms | 455ms |

Node.js 比 Python 慢 ~150ms/页，差距主要来自 sharp 图像预处理（resize + normalize + HWC→CHW 在 JS 循环中做的）。可以后续用 sharp raw pipeline 优化。

**全量速度测试**：

| 论文 | 页数 | 总耗时 | 每页 |
|------|------|--------|------|
| physics_math | 13 | 6.0s | 460ms |
| chinese_bio | 7 | 3.2s | 460ms |
| medical_img | 11 | 5.0s | 452ms |
| protein_tbl | 16 | 7.3s | 459ms |
| review_long | 26 | 11.4s | 439ms |

**对比当前 OCR API**：快 60-250x。

## 2. PDF 文字提取 (pdfjs-dist by bbox) ⚠️ 需要修正

**问题**：
- bbox 坐标转换有偏移，中文论文首字丢失
- Layout 模型输出重叠的低置信度检测框，导致文字重复
- 双栏排序算法不够好（左右栏交错）

**根因分析**：
1. pdfjs-dist 的坐标系（y 轴翻转 + 不同 scale）和 Layout 模型输出坐标之间的映射需要更精确的计算
2. 需要加 NMS 或面积重叠过滤去除重复检测（虽然 RT-DETR 号称 NMS-free，但实测有重叠）
3. 阅读顺序排序需要改用 column-aware 算法

**Phase 2 解决方案**：
- 使用 text block 聚合而非单个 text item 匹配
- 对检测结果做 IoU > 0.5 的去重
- 实现正式的双栏排序算法（按列分组后按 y 排序）

## 3. TableFormer ONNX ✅ 自行导出成功

**社区模型不可用**：`asmud/ds4sd-docling-models-onnx` 是占位模型（`[1,10] int64` 输入），不是真正的 TableFormer。

**自行导出成功**：从 `docling-project/docling-models` 的 safetensors 权重导出了两个 ONNX 模型：

| 模型 | 输入 | 输出 | 大小 | 推理速度 |
|------|------|------|------|---------|
| `tableformer_full_encoder.onnx` | `[1, 3, 448, 448] float32` | `[784, 1, 512] float32` | 91.2 MB | ~500ms |
| `tableformer_decoder.onnx` | `[seq_len, 1] int64 + [784, 1, 512] float32` | `[1, 13] float32` (logits) | 75.0 MB | ~14ms/step |

**真实表格测试**（protein_tbl Table 1, 6行6列）：
- Layout 检测到表格区域 → 裁剪 → Encoder → Decoder loop
- 正确输出 OTSL token：`ched`（表头）+ `fcel`（数据单元格）+ `nl`（换行）
- 检测到 6 行，与论文中实际表格结构一致
- **总耗时 ~7.6s**（500 token，含噪声 token）；典型表格（50-200 token）预估 **1-3s**

**OTSL token 词表**（13 个 token）：
```
<pad>:0  <unk>:1  <start>:2  <end>:3
ecel:4   fcel:5   lcel:6     ucel:7   xcel:8
nl:9     ched:10  rhed:11    srow:12
```

**图像预处理**：resize 448x448 → ÷255 → ImageNet-like normalization（mean=[0.942, 0.943, 0.943], std=[0.179, 0.179, 0.179]）→ HWC→CHW

**导出的模型保存在**：`models/tableformer_full_encoder.onnx` + `models/tableformer_decoder.onnx`

**Phase 2 需要做的**：
- 移植 OTSL token → Markdown 表格的解码逻辑（~400 行 Python → TypeScript）
- 实现结构纠错规则（xcel→lcel in first row, ucel+lcel→fcel）
- 实现 cell bbox 预测和文字匹配（decoder hidden state → bbox decoder）
- 优化 decoder 速度（当前无 KV cache，每步重算全序列）

## 4. 总体评估

| 组件 | 状态 | Phase 2 可行性 |
|------|------|---------------|
| Layout ONNX 推理 | ✅ 通过 | 直接可用 |
| 推理速度 | ✅ ~455ms/页 | 可优化到 ~350ms（预处理优化） |
| 文字提取 (pdfjs-dist) | ⚠️ 坐标偏移 | 可修复（坐标映射 + IoU 去重） |
| 阅读顺序 | ⚠️ 需改进 | 算法层面，可修复 |
| TableFormer ONNX | ✅ 自行导出成功 | Encoder 91MB + Decoder 75MB，真实表格测试通过 |
| OTSL 解码 | 未实现 | Phase 2 移植 ~400 行 Python → TypeScript |

**Phase 2 启动条件**：全部满足。Layout + TableFormer ONNX 链路已验证可行。
