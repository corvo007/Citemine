# 本地 PDF 提取方案：Docling ONNX + Node.js 集成

> 日期：2026-03-25 | 前置：[PDF 提取横评](../research/2026-03-25-pdf-extraction-benchmark.md)

## 一、背景与动机

当前 OCR 管线（PaddleOCR/MinerU API）质量好但 **30-120s/页**，Deep Research 批量入库 20-50 篇论文时 OCR 是主要瓶颈（260-520s）。

横评实测发现：
- 我们的 PDF 100% 是 born-digital（有文字层），不需要 OCR
- 公式和表格在 RAG 中靠周围说明文字召回，不需要 LaTeX 级精度
- **Docling (layout+table, no OCR) 在 CPU 上 ~1s/页**，比 OCR 快 30-60x
- 表格结构化是刚需（需要展开展示），Docling 表格质量最佳（97.9% TEDS）
- 公式区域可用 PyMuPDF 从 bbox 提取 Unicode 文字，不丢弃

**关键发现**：Docling 官方已提供 ONNX 导出模型，可以完全去掉 Python + PyTorch 依赖。

## 二、ONNX 模型资产

### 主方案（推荐）

| 模型 | HuggingFace Repo | 大小 | 用途 |
|------|------------------|------|------|
| Layout Heron | `docling-project/docling-layout-heron-onnx` | **161 MB** | 17 类版面检测（RT-DETR v2，官方导出） |
| TableFormer Accurate | `asmud/ds4sd-docling-models-onnx` | **1 MB** | 表格结构识别（JPQD INT8 量化，93.6 TEDS） |
| TableFormer Fast | `asmud/ds4sd-docling-models-onnx` | **1 MB** | 快速表格识别（备选） |
| **总计** | | **~163 MB** | |

### 备选 Layout 模型（更小体积）

| 模型 | HuggingFace Repo | 大小 | 类别数 | 备注 |
|------|------------------|------|--------|------|
| YOLOv10m DocLayNet | `Oblix/yolov10m-doclaynet_ONNX_document-layout-analysis` | **~25 MB** | 11 | 有 Transformers.js 现成示例 |
| YOLOv10b DocLayNet | `Oblix/yolov10b-doclaynet_ONNX_document-layout-analysis` | **~50 MB** | 11 | 更大更准 |
| DocLayout-YOLO | `wybxc/DocLayout-YOLO-DocStructBench-onnx` | **75 MB** | 10 | imgsz=1024 |

Oblix YOLOv10m 值得评估：体积只有 Heron 的 1/6，且有 [Transformers.js](https://huggingface.co/docs/transformers.js) 开箱即用支持。但只有 11 类（DocLayNet 标准），缺少 Heron 的 Code、Checkbox、Form、Key-Value Region 等类别。对学术论文场景 11 类足够。

### 表格结构补充方案

| 模型 | 来源 | 说明 |
|------|------|------|
| RapidAI TableStructureRec | `github.com/RapidAI/TableStructureRec` | ONNX，支持有线+无线表格，有 C++ 实现 |

### Layout Heron 模型规格（实测验证）

```
架构: RT-DETR V2 (42.9M 参数)
输入: images [N, 3, 640, 640] float32 + orig_target_sizes [N, 2] int64
输出: labels [N, 300] int64, boxes [N, 300, 4] float32, scores [N, 300] float32

17 个检测类别:
  0: Caption        5: Page-header     10: Title           15: Form
  1: Footnote       6: Picture         11: Document Index  16: Key-Value Region
  2: Formula        7: Section-header  12: Code
  3: List-item      8: Table           13: Checkbox-Selected
  4: Page-footer    9: Text            14: Checkbox-Unselected
```

### 实测性能（CPU, Windows 11）

| 指标 | Python Docling | ONNX Runtime (Python) | 预估 Node.js |
|------|---------------|----------------------|-------------|
| 模型加载 | 12s（含 PyTorch） | **0.91s** | ~0.5-1s |
| 推理/页 | 0.65s | **0.305s** | ~0.3s |
| 依赖体积 | ~870MB (PyTorch+模型) | ~213MB (ORT+模型) | ~213MB |

## 三、架构方案

### 3.1 总体流程

```
                    ┌─ 有 FullText HTML（13 出版商）→ HTML 提取（现有）
                    │         ↓ 失败
PDF 到达 ──────────→├─ 本地提取（新增）
                    │    ├─ 1. PDF → 页面图像（mupdf/sharp）
                    │    ├─ 2. Layout ONNX 推理 → 版面区域
                    │    ├─ 3. PDF 文字层提取（按区域裁剪）
                    │    ├─ 4. 表格区域 → TableFormer ONNX → Markdown 表格
                    │    └─ 5. 组装 ContentRegion[]
                    │
                    └─ OCR API（降级备选，扫描件专用）
                         ├─ PaddleOCR API
                         └─ MinerU API
```

### 3.2 Node.js 集成方案

有两种集成路径：

#### 路径 A：raw onnxruntime-node（推荐，最大控制力）

| 组件 | npm 包 | 版本 | 用途 | 大小 |
|------|--------|------|------|------|
| ONNX 推理 | `onnxruntime-node` | 1.24.3 | 加载和运行 ONNX 模型 | ~220MB(全平台)，~40MB(单平台) |
| PDF 渲染 | `pdf-to-img` | 5.0.0 | PDF 页面 → PNG (pdfjs-dist) | + `canvas` native addon |
| 图像预处理 | `sharp` | latest | resize 640x640 + normalize + HWC→CHW | ~25MB (libvips) |
| PDF 文字提取 | `pdfjs-dist` | 5.x | 按 bbox 区域提取文字层 | (pdf-to-img 已含) |

#### 路径 B：Transformers.js（更简单，但灵活度低）

| 组件 | npm 包 | 用途 |
|------|--------|------|
| 全家桶 | `@huggingface/transformers` | 封装 onnxruntime-node + 模型加载 + 预处理 |
| PDF 渲染 | `pdf-to-img` | 同上 |

Transformers.js 已有 YOLOv10m DocLayNet ONNX 的现成示例（`Oblix/yolov10m-doclaynet_ONNX`），API 更简洁：
```typescript
import { AutoModel, AutoProcessor } from "@huggingface/transformers";
const model = await AutoModel.from_pretrained("Oblix/yolov10m-doclaynet_ONNX_document-layout-analysis");
const processor = await AutoProcessor.from_pretrained("Oblix/yolov10m-doclaynet_ONNX_document-layout-analysis");
const { pixel_values } = await processor(image);
const output = await model({ images: pixel_values });
```

**但缺点**：底层仍是 onnxruntime-node，额外封装增加了体积和调试难度；TableFormer 没有 Transformers.js 集成，还是要手写 ONNX 调用。

**推荐路径 A**：统一用 raw onnxruntime-node，Layout + TableFormer 用同一套代码模式。

**onnxruntime-node 关键配置**：
- Node.js v20+ / Electron v28+
- N-API C++ addon，与 Python onnxruntime 共享同一个 C++ 推理引擎
- **仅 CPU**（不做 GPU 加速：0.3s/页已够快，GPU fallback 逻辑复杂度远大于收益）
- 支持 dynamic input shapes（batch 维度动态，图像维度固定 640x640）
- `intraOpNumThreads: 4` 控制算子内并行，`graphOptimizationLevel: 'all'` 启用全优化

**图像预处理流程**（sharp）：
```
PDF page → pdf-to-img (PNG buffer, scale=2)
         → sharp(pngBuffer)
            .resize(640, 640, { fit: 'fill' })
            .removeAlpha()
            .raw()
            .toBuffer()                          // → Uint8Array HWC RGB
         → Float32Array (÷255.0)                 // → [0, 1] 归一化
         → HWC→CHW transpose                     // → [1, 3, 640, 640]
         → new ort.Tensor('float32', data, [1,3,640,640])
```

注意：Layout Heron 是 **RT-DETR v2**，只需 `÷255` 归一化，**不需要 ImageNet mean/std**。

**推理流程**（TypeScript）：

```typescript
// 1. 加载模型（一次性，应用启动时）
const layoutSession = await ort.InferenceSession.create("models/layout_heron.onnx", {
  executionProviders: ["cpu"],  // CPU-only，不做 GPU fallback
  graphOptimizationLevel: "all",
  intraOpNumThreads: 4,
});
const tableSession = await ort.InferenceSession.create("models/tableformer_accurate.onnx");

// 2. 每页处理
async function extractPage(pdfPath: string, pageNum: number): Promise<ContentRegion[]> {
  // 2a. 渲染 PDF 页面为图像
  const pageImage = await renderPdfPage(pdfPath, pageNum, { scale: 2 });

  // 2b. 预处理：resize 640x640, normalize, NCHW (sharp)
  const tensor = await preprocessImage(pageImage, 640, 640);
  const origSize = new ort.Tensor("int64", BigInt64Array.from([
    BigInt(pageImage.height), BigInt(pageImage.width)
  ]), [1, 2]);

  // 2c. Layout 推理（RT-DETR v2, NMS-free，输出已是原图像素坐标）
  const results = await layoutSession.run({
    images: tensor,
    orig_target_sizes: origSize,
  });

  // 2d. 解析检测结果，过滤低置信度（无需 NMS）
  const regions = parseDetections(results.labels, results.boxes, results.scores, 0.25);

  // 2e. 按阅读顺序排序（单栏/双栏自动判断）
  const ordered = sortReadingOrder(regions, pageImage.width);

  // 2f. 从 PDF 文字层提取每个区域的文本
  const contentRegions = await extractTextFromRegions(pdfPath, pageNum, ordered);

  // 2g. 表格区域走 TableFormer
  for (const region of contentRegions) {
    if (region.type === "table") {
      region.content = await recognizeTableStructure(pageImage, region.bbox, tableSession);
    }
  }

  return contentRegions;
}
```

### 3.3 接入点

**新增文件**：
```
src/Providers/OCR/LocalExtractor.ts    ← ONNX 推理 + 文字提取 + 组装 ContentRegion[]
src/Providers/OCR/TableRecognizer.ts   ← TableFormer ONNX 推理 + OTSL 解码
src/Lib/ImagePreprocess.ts             ← sharp 预处理（resize + normalize + HWC→CHW）
src/Lib/OnnxSessionManager.ts          ← 模型单例管理（启动时加载，全局共享）
```

**接入方式**：注册为新的 OCR provider，与现有 PaddleOCR/MinerU/GLM-OCR 并列。

需要修改的现有文件：
- `src/Types/Settings.ts`：ocrProviderSchema discriminated union 新增 `local_docling` variant
- `src/Lib/ProviderRegistry.ts`：`registerOcrProviders()` 新增注册
- `src/Services/Ingestion/OCR.ts`：`parsePdf()` 新增本地提取优先路径

```typescript
// Types/Settings.ts — 新增
z.object({
  provider: z.literal("local_docling"),
  enabled: z.boolean().default(true),
  layoutModel: z.string().default("layout_heron"),  // 或 "yolov10m_doclaynet"
  tableModel: z.string().default("tableformer_accurate"),
  confidenceThreshold: z.number().default(0.25),
})

// ProviderRegistry.ts — 新增注册
registerOcr("local_docling", (config, pdfPath) => {
  return extractWithLocalDocling(pdfPath, config);
});
```

**优先级逻辑**（`OCR.ts` 修改）：
```
1. local_docling（默认，无网络依赖）
2. 如果检测到扫描件 → 降级到 PaddleOCR/MinerU API
3. 如果 local_docling 未启用 → 走现有 race/fallback 逻辑
```

### 3.4 阅读顺序算法

```
1. 检测所有 text/title/formula/table 区域（忽略 page-header/footer/abandon）
2. 判断单栏/双栏：
   - 如果所有文字区域的 x_center 都在页面中线 ±20% 内 → 单栏
   - 否则 → 双栏
3. 单栏：按 y 坐标排序
4. 双栏：
   a. 全宽区域（x 跨越中线）→ 按 y 排序，插入顶部
   b. 左栏区域 → 按 y 排序
   c. 右栏区域 → 按 y 排序
   d. 合并：全宽 → 左栏 → 右栏（同 y 位置的先左后右）
```

### 3.5 公式处理

公式区域（Layout 类别 `Formula`）：
- 从 PDF 文字层按 bbox 提取 Unicode 文字（如 `Fχ = (3Fav −1)/2`）
- 作为 `type: "text"` 的 ContentRegion 保留（不标记为公式类型，因为不影响检索）
- 公式前后的说明文字才是 RAG 检索的目标

### 3.6 表格处理

表格区域（Layout 类别 `Table`）：
1. 从页面图像裁剪表格区域
2. 送入 TableFormer ONNX → 输出 OTSL token 序列 → 解码为 HTML/Markdown
3. 作为 `type: "table"` 的 ContentRegion，`content` 字段为 Markdown 表格
4. 表格 caption（Layout 类别 `Table caption`）关联到对应表格

## 四、分阶段实施

### Phase 1：Node.js ONNX 推理验证（1-2 天）

- 安装 `onnxruntime-node` + `sharp`
- 验证 Layout Heron ONNX 在 Node.js 中的推理速度和准确率
- 验证 TableFormer ONNX 在 Node.js 中能否正确识别表格
- 确定 PDF → 图像的最佳方案（mupdf N-API vs pdf-to-img vs 子进程 PyMuPDF）

### Phase 2：核心提取管线（2-3 天）

- 实现 `LocalExtractor.ts`：ONNX 推理 + 文字区域提取
- 实现 `TableRecognizer.ts`：表格结构识别
- 实现阅读顺序算法
- 注册为 OCR provider，接入现有 ingestion pipeline
- 端到端测试（5 篇测试论文）

### Phase 3：优化与 Electron 打包（1-2 天）

- 模型文件随应用分发（`resources/models/` 目录）
- Electron 打包注意事项：
  ```json
  // electron-builder config
  {
    "asarUnpack": [
      "**/*.node",    // onnxruntime-node, sharp, canvas native addons
      "**/*.onnx"     // 模型文件（大文件不适合 ASAR 随机读取）
    ]
  }
  ```
- **Electron 并发限制**：onnxruntime-node 在多 Worker Thread 中并发初始化会 crash（Issue #20084）。方案：
  - 在主进程或**单一 dedicated worker** 中加载模型
  - 如需多 worker，必须顺序初始化（前一个 ready 后再启动下一个）
  - 设置 `enableMemPattern: false`, `intraOpNumThreads: 1`（per session）
- **推荐架构**：主进程启动时加载 layoutSession + tableSession（~1s），后续所有 ingestion 请求共享同一 session
- 首次启动模型预加载（后台初始化）
- 配置项：启用/禁用本地提取、OCR 降级开关
- 单平台打包可裁剪 onnxruntime-node 到 ~40MB（去掉其他 5 个平台的 binary）

### Phase 4（远期）：C++ N-API Addon

目标：去掉所有 JS 层的 native 依赖（onnxruntime-node、sharp、canvas），统一为一个 C++ addon。

```
Node.js N-API addon (C++)
  ├─ docling-parse (C++ 库)        ← PDF 文字+坐标提取
  ├─ ONNX Runtime C++ API          ← 模型推理
  ├─ 图像预处理 (stb_image/OpenCV) ← PDF页面渲染+resize+normalize
  └─ 后处理 (C++)
       ├─ 检测结果 → 区域排序
       ├─ 文字块 → 区域映射
       └─ 表格 OTSL 解码 → Markdown
```

#### docling-parse C++ 独立构建

```
仓库: https://github.com/docling-project/docling-parse
构建: CMake (cmake -B build; cd build; make)
C++ 依赖:
  - QPDF (v12+) — PDF 结构解析
  - nlohmann::json — JSON 序列化
  - utf8proc — Unicode 归一化
  - loguru — 日志（header-only）
  - pybind11 — 仅 Python 绑定用，C++ standalone 不需要

独立 CLI: parse.exe -i <input.pdf> -p <pages> -o <output.json>
输出格式: JSON，含 char_cells / word_cells / textline_cells（各带 bbox 坐标）
         + bitmap resources + vector paths + 文档元数据

核心 C++ 库: parse_v1 (旧) / parse_v2 (默认，更好质量)
关键限制: 只处理 programmatic PDF（有文字层），不做 OCR
```

N-API addon 需要做的：
1. 去掉 pybind11 绑定，改为 node-addon-api 绑定
2. 将 parse_v2 库链接到 addon
3. 添加 ONNX Runtime C++ 调用（layout + tableformer）
4. 用 stb_image 或 libvips 替代 sharp 做图像预处理
5. CMake 统一构建，prebuild-install 分发预编译 binary

#### C++ 表格识别备选

除 TableFormer ONNX 外，[RapidAI/TableStructureRec](https://github.com/RapidAI/TableStructureRec) 提供了完整的 C++ ONNX 表格识别方案（有线+无线表格），[RapidOcrOnnx](https://github.com/RapidAI/RapidOcrOnnx) 提供了 C++ ONNX OCR 推理框架（可复用预处理/后处理代码）。

#### 预估工作量

Phase 4 工程量较大（2-4 周），优先级低于 Phase 1-3。触发条件：
- Electron 打包体积需要进一步压缩（去掉 sharp/canvas 的重复 native 依赖）
- Node.js ONNX 推理成为性能瓶颈（目前 0.3s/页已足够快，大概率不会）
- 需要支持无 Node.js 环境的独立部署

## 五、体积与性能预估

### Node.js 方案（Phase 1-3）

| 组件 | 体积 | 备注 |
|------|------|------|
| onnxruntime-node | ~40 MB | 单平台裁剪后 |
| Layout Heron ONNX | 161 MB | 或 Oblix YOLOv10m 仅 25 MB |
| TableFormer ONNX | 1 MB | INT8 量化 |
| sharp | ~25 MB | libvips |
| pdf-to-img + canvas | ~15 MB | pdfjs-dist + Cairo |
| **总计** | **~242 MB** | 用 YOLOv10m 可降至 ~106 MB |

**不做 GPU 加速**：CPU 0.3s/页已满足需求（比 OCR API 快 100x），GPU fallback 逻辑（驱动兼容性、算子覆盖不全、EP 检测）复杂度远大于收益。

### C++ Addon 方案（Phase 4）

| 组件 | 体积 |
|------|------|
| ONNX Runtime (C++) | ~50 MB |
| docling-parse (C++) | ~10 MB |
| Layout Heron ONNX | 161 MB |
| TableFormer ONNX | 1 MB |
| **总计** | **~222 MB** |

### 性能对比

| 方案 | 模型加载 | 推理/页 | 16 页论文 | 20 篇论文(avg 15p) |
|------|---------|--------|----------|-------------------|
| 当前 OCR API | — | 30-120s | ~8-30 min | **3-10 小时** |
| Python Docling | 12s | 1.0s | ~16s | ~5 min |
| Node.js ONNX | ~1s | ~0.3s | **~5s** | **~1.5 min** |
| C++ Addon | ~0.2s | ~0.2s | **~3s** | **~1 min** |

## 六、风险与降级

| 风险 | 缓解 |
|------|------|
| ONNX 模型精度损失 | 实测验证 Layout 检测准确率；TableFormer 已是 JPQD 量化，官方验证过 |
| TableFormer ONNX 前后处理复杂 | 需移植 OTSL 解码逻辑（~200 行 Python → TypeScript） |
| PDF 渲染方案选择 | `pdf-to-img` 依赖 `canvas` native addon（Cairo），打包复杂；备选 `@aspect-build/mupdf`（N-API 绑定）或 pdfjs-dist 自带 canvas 模拟。Phase 1 验证时确定 |
| 扫描件 PDF（无文字层） | 自动检测后降级到现有 OCR API |
| 某些出版商 PDF 文字提取异常 | 监控提取字符数，过低时自动降级到 OCR |

**降级判断逻辑**：
```
每页提取后检查：
  - 文字字符数 < 100 → 扫描件，整篇走 OCR
  - Layout 检测到的 text 区域 < 2 → 异常 PDF，走 OCR
  - 否则 → 本地提取结果有效
```

## 七、参考

**ONNX 模型**：
- Docling Layout Heron ONNX（官方）: https://huggingface.co/docling-project/docling-layout-heron-onnx
- Oblix YOLOv10m DocLayNet ONNX（更小）: https://huggingface.co/Oblix/yolov10m-doclaynet_ONNX_document-layout-analysis
- DocLayout-YOLO ONNX: https://huggingface.co/wybxc/DocLayout-YOLO-DocStructBench-onnx
- TableFormer ONNX (JPQD): https://huggingface.co/asmud/ds4sd-docling-models-onnx
- docling-onnx-models (Python drop-in): https://pypi.org/project/docling-onnx-models/

**C++ 库**：
- docling-parse C++: https://github.com/docling-project/docling-parse
- RapidOcrOnnx (C++ ONNX OCR): https://github.com/RapidAI/RapidOcrOnnx
- RapidAI TableStructureRec: https://github.com/RapidAI/TableStructureRec

**Node.js 集成**：
- onnxruntime-node: https://www.npmjs.com/package/onnxruntime-node
- Transformers.js: https://huggingface.co/docs/transformers.js
- sharp: https://sharp.pixelplumbing.com/
- pdf-to-img: https://github.com/k-yle/pdf-to-img

**Runtime & 推理**：
- ONNX Runtime C++ API: https://onnxruntime.ai/docs/api/c/
- ONNX Runtime JS API: https://onnxruntime.ai/docs/api/js/
- Electron Worker Thread crash (Issue #20084): https://github.com/microsoft/onnxruntime/issues/20084
- Electron backend detection (Issue #13086): https://github.com/microsoft/onnxruntime/issues/13086

**论文 & 技术报告**：
- Docling 技术报告: https://arxiv.org/abs/2408.09869
- Heron Layout 技术报告: https://arxiv.org/abs/2509.11720
- TableFormer 论文: https://doi.org/10.1109/CVPR52688.2022.00457
- RT-DETR ONNX export: https://gist.github.com/whdlgp/4cf8b9b366727ea8875ba03217803522
