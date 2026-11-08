# OCR 管线升级设计文档

> 日期：2026-05-06
> 状态：设计完成，待实施
> 前置依赖：无（可独立于前端开发实施）

## 1. 问题定义

本地 OCR 管线（MuPDF + DocLayout-YOLO + SLANet+）对英文论文已达 7-9/10 质量，但存在 4 个系统性短板。本次升级通过替换布局检测和表格识别模型、引入双 GPU 后端，在不增加 Python 依赖的前提下从根本上解决这些问题。

**成功标准**：
- 中文论文摘要不再碎片化（1 个 abstract 区域 vs 12 个碎片）
- 页眉/页脚/页码模型级检测，不依赖启发式
- 无线框学术表格完美提取（行列精确 + 文字匹配完整）
- 总分发体积 ≤ 250MB
- GPU warm 单页 ≤ 150ms，CPU warm 单页 ≤ 600ms

## 2. 调研发现

### 2.1 提取质量评估（10 篇随机 PDF）

使用 `scripts/eval-extraction-quality.ts` 对 922 篇 PDF 中随机抽取 10 篇执行完整本地提取管线，逐字逐句阅读评估。

**英文论文**（7 篇）平均 7.3/10：
- 文本流畅完整，引用格式正确，章节结构正确
- 主要短板：表格提取（2/4 有表格的论文出问题）和页眉残留

**中文论文**（2 篇）平均 4.5/10：
- 摘要严重碎片化（12 个独立 Section-header region）
- 编码问题（不间断空格显示为 `�`）

**4 个系统性问题**：

| 编号 | 问题 | 严重度 | 出现频率 |
|------|------|--------|---------|
| P0 | 中文论文段落碎片化 | 高 | 2/2 中文论文 |
| P1 | 表格提取一致性差 | 中 | 2/4 有表格的论文 |
| P2 | 页眉页脚未清除 | 低 | 9/9 所有论文 |
| P3 | 特殊字符编码丢失 | 中 | 2/9 论文 |

### 2.2 根因分析

**P0 中文碎片化**：`detectFontLayoutLabel()`（`LocalExtractor.ts:788-807`）将粗体/稍大字号的中文行误判为 `Section-header`。ParaSplit 的 `GROUP_BREAKING_LABELS` 拒绝合并任何 Section-header。**不是** DocLayout-YOLO 的问题——YOLO 没有 Section-header 类别，这个标签完全来自字体启发式。

**P1 表格提取**：SLANet+ 使用序列生成方式（自回归输出 HTML token），对无线框三线表失效——输出退化为重复的 `rowspan="25"` token。在 Node.js 和 Rust 中均复现。SLANet-1M（S-TEDS 97.36%）同样失效。

**P2 页眉残留**：`normalizeForWatermark()`（`PostProcessor.ts:132-139`）做精确字符串匹配，页眉中嵌入的页码（如 `...577`/`...578`）导致每页的 key 不同，永远达不到重复阈值。

**P3 特殊字符**：MuPDF WASM 对旧 PDF（2006 年前）的 Type1/Type3 字体无法做 ToUnicode 映射时输出 U+FFFD。我们的代码是纯透传。

### 2.3 布局检测模型对比

在 Rust 中用 `ort` crate 对 15 张测试页面做 head-to-head 对比。

| 指标 | DocLayout-YOLO (当前) | PP-DocLayoutV3 (新) |
|------|----------------------|---------------------|
| 架构 | YOLOv10 | RT-DETR (Transformer) |
| 类别数 | 10（粗粒度） | **25**（含 header/footer/number/abstract/paragraph_title） |
| ONNX 大小 | 72 MB | 125 MB |
| CPU warm | 448ms/page | **362ms/page（更快）** |
| DML GPU warm | 82ms/page | **74ms/page（更快）** |
| 中文支持 | 无专训 | **显式覆盖中英文学术论文** |
| 页眉检测 | ❌ 无此类别 | ✅ `header`/`footer`/`number` 每页正确检测 |
| 摘要检测 | ❌ 混入 Text | ✅ `abstract` 作为整体一个区域 |
| 章节标题 | ❌ 靠字体启发式 | ✅ `paragraph_title` 独立检测 |
| 脚注区分 | ❌ | ✅ `footnote` |
| 内联公式 | ❌ | ✅ `inline_formula` |

**来源**：PP-DocLayout 论文 arXiv:2503.17213，HuggingFace `alex-dinh/PP-DocLayoutV3-ONNX`，bench-layout 实测。

### 2.4 表格识别模型对比

三个模型在 5 张含表格的页面上做混合管线测试（模型出格子 + MuPDF 出文字 + 匹配填入）。

| 模型 | 架构 | 大小 | GPU warm | CPU warm | 无线框表格效果 |
|------|------|------|---------|---------|-------------|
| **SLANet+** (当前) | 序列生成 CNN | 7 MB | ❌ DML 不支持 | 42ms | ❌ 全部失败（0 cells） |
| **SLANet-1M** | 序列生成 CNN | 7.6 MB | ❌ DML 不支持 | 150ms | ❌ 全部失败（0 cells） |
| **TATR** (新) | DETR 行列检测 | 113 MB (ONNX) / **56 MB (NCNN FP16)** | ❌ DML 不支持 | 560ms (ONNX) / **142ms (NCNN)** | ✅ **完美**（行列精确 + 文字匹配完整） |

TATR 在 NCNN + Vulkan 下 **20ms/table**（GPU），在 NCNN CPU 下 **142ms/table**。

**来源**：Microsoft Table Transformer v1.1，pnnx 转换为 NCNN 格式，bench-ncnn 实测。

### 2.5 Rust 推理生态

| 框架 | 用途 | 状态 |
|------|------|------|
| `ort` crate 2.0.0-rc.12 | ONNX Runtime Rust 封装 | ✅ 生产就绪，支持 DML/CUDA/CPU |
| NCNN C API + Rust FFI | 表格推理 Vulkan 加速 | ✅ 手写最小 FFI，跑通 |
| `mupdf-rs` 0.6.0 | PDF 文字提取 + 渲染 | ✅ 编译通过（需 `MUPDF_MSVC_PLATFORM_TOOLSET=v145`） |
| candle/burn/tract | 原生 Rust ML | ❌ 不适合（算子覆盖不足或更慢） |

**PP-DocLayoutV3 NCNN 转换失败**：RT-DETR 的 TopK/Where 算子在 NCNN 中无原生实现，位于核心计算路径，无法裁剪绕过。尝试过 ONNX 图裁剪 + 算子替换（Where→Mul+Add, Mod→Floor+Div），但 TopK 在 encoder→decoder 的 proposal 选择中不可替代。

**CUDA ONNX Runtime 测试失败**：`ort` crate `load-dynamic` 特性与预编译 CUDA DLL 版本不匹配导致加载卡住。

### 2.6 端到端实测

Rust 完整管线：MuPDF-rs → PP-DocLayoutV3 (ONNX+DML) → TATR (NCNN+Vulkan) → 文字匹配 → Markdown。

**速度**（去掉首页冷启动）：

| 步骤 | CPU | GPU (DML+Vulkan) |
|------|-----|-------------------|
| MuPDF 文字提取 | 2-5ms | 2-5ms |
| MuPDF 渲染 | 5-22ms | 5-13ms |
| PPV3 布局检测 | **420ms** | **75ms** |
| TATR 表格（每张） | **142ms** | **20ms** |

| 论文 | 页/表 | CPU 均页 | GPU 均页 |
|------|-------|---------|---------|
| Circulation EN (5p, 3tbl) | 5/3 | 805ms | **125ms** |
| Protein structure EN (4p, 1tbl) | 4/1 | 499ms | **103ms** |
| Hydrogel ZH (3p, 0tbl) | 3/0 | 511ms | **154ms** |

**质量对比**：

| 维度 | Node.js (旧) | Rust (新) |
|------|-------------|----------|
| 简单表格 | ✅ | ✅ |
| 复杂表格（合并表头） | ❌ 列溢出、数据粘连 | ✅ **完美** |
| 密集表格（22行×4列） | ❌ 行合并、表头重复 | ✅ **完美** |
| 中文摘要 | ❌ 12 个碎片 | ✅ 1 个 abstract 区域 |
| 页眉页脚 | ❌ 残留在文本 | ✅ 独立检测可过滤 |

**来源**：`bench-ncnn/src/main.rs` 完整管线运行输出。

### 2.7 对在线管线的影响

当前 Online 快搜 p50=88.7s（SLO ≤ 60s）。OCR 步骤当前 4.0s/篇（`ocr:local_docling` trace 基线）。

| 场景 | 当前 | GPU | CPU |
|------|------|-----|-----|
| 快搜 Online (15篇) | 88.7s | **~55s（接近 SLO）** | ~85s |
| 快搜 Local | 9.1s | **~3s** | ~9s |
| DR (60-100篇) | 30-60min | -3min | ≈0 |
| 单篇导入 | 4.0s | **1.0s** | 5.0s |

瓶颈仍在网络（fulltext API 超时 + Sci-Hub 延迟），OCR 不再是瓶颈。

## 3. 设计讨论过程

### 3.1 修补现有管线 vs 换模型

讨论开始于是否应该在 Node.js 架构上逐点修补 4 个问题。

用户提出："如果把核心逻辑换成 Rust，是否有机会上更好的模型？"——这改变了讨论方向。调研表明 Rust 迁移不解锁新的模型能力（同样的 ONNX 模型在 Node.js 和 Rust 上等效），但 PP-DocLayoutV3 的 25 类别检测从根本上解决了 P0/P2 问题，TATR 从根本上解决了 P1 问题。这比逐点修补更彻底。

**结论**：换模型是正确路径。P0-P2 都可以通过模型升级从根本解决，不需要修补 `detectFontLayoutLabel` 或 `normalizeForWatermark`。

### 3.2 SLANet 家族 vs TATR

用户指出测试不应单独跑图像模型——我们的管线是"模型负责检测格子，然后把数字和文字填进去"的混合架构。在正确的混合管线测试下：

- SLANet+/SLANet-1M：对无线框表格的**结构**检测（HTML token 序列）全部失败，即使搭配 MuPDF 文字也无法生成正确表格
- TATR：行列检测完美，搭配 MuPDF 文字匹配生成的 Markdown 表格完全正确

**结论**：TATR 的 DETR 行列检测架构天然适合无线框学术表格。SLANet 的序列生成架构对这类表格存在根本性限制。

### 3.3 统一 runtime 的尝试与妥协

用户对"TATR 不支持 ONNX DML，PPV3 不支持 NCNN"的分裂状态不满意，要求统一。

**尝试过的统一路径**：
1. **ONNX Runtime + CUDA**：下载了 1.22.0 GPU 版 DLL，但与 `ort` crate 2.0.0-rc.12 的 `load-dynamic` 特性版本不匹配，加载卡住
2. **全 NCNN**：PPV3 ONNX → NCNN 转换。裁剪后处理（Where→Mul+Add 替换），但 TopK 算子在 encoder→decoder proposal 选择路径上不可替代，NCNN 无原生实现
3. **ONNX 图裁剪**：将 PPV3 截断到 raw decoder 输出 `[1, 300, 25]` class + `[1, 300, 4]` bbox，后处理在 Rust 做。但依赖链仍经过 TopK

**最终妥协**：双 runtime 共存——PPV3 走 ONNX+DML（Transformer 标准算子覆盖好），TATR 走 NCNN+Vulkan（DETR 动态算子覆盖好）。两个 GPU 后端（DML 和 Vulkan）不冲突。

用户接受了这一方案："那 DML+Vulkan runtime 一共加起来多大？"——247MB，刚好在 250MB 约束内。

### 3.4 MuPDF Rust 编译

`mupdf-rs` 0.6.0 的 build script 通过 msbuild 编译 MuPDF C 库，硬编码了 VS 2019 (v142) 工具集。用户的 VS Build Tools 2025 (v18) 不被识别。

尝试了 v142→v143→v144→v180→v145 多个工具集名。最终发现 VS 2025 的正确 Platform Toolset 是 **v145**（通过检查 `MSBuild/.../PlatformToolsets/` 目录确认）。`mupdf-sys` 支持 `MUPDF_MSVC_PLATFORM_TOOLSET` 环境变量覆盖自动检测。

**结论**：`MUPDF_MSVC_PLATFORM_TOOLSET=v145` 解决问题。VS 2025 用户需要设此环境变量。

### 3.5 NCNN Vulkan FP16 问题

TATR NCNN 在 Vulkan 模式下默认启用 FP16，导致 125 个 query 全部预测为背景类（0 行 0 列）。

通过 class histogram 诊断确认是 FP16 计算路径破坏了分类头的数值精度。禁用 FP16 packed/storage/arithmetic 后结果与 CPU 完全一致。

**结论**：NCNN Vulkan 下 TATR 必须禁用 FP16。速度仍然很快（20ms vs CPU 142ms）。

### 3.6 并发策略

测试了 serial vs prefetch（预提取所有页面再跑推理）两种模式。结论：**单篇论文内并发收益极有限**——MuPDF 提取只要 5ms，不是瓶颈；GPU 推理 75ms 是绝对耗时，无法通过 I/O 重叠隐藏。

真正有价值的并发在**多篇论文并行处理**，这在 Node.js 编排层已经可以做（TaskRegistry 多任务并行）。

## 4. 设计方案

### 4.1 架构

```
PDF 文件
  ↓
MuPDF-rs (Rust, 静态链接)
  ├─ 文字提取 → Vec<TextLine { text, x1, y1, x2, y2 }>  (~5ms/page)
  └─ 页面渲染 → RGB image buffer  (~10ms/page)
  ↓
PP-DocLayoutV3 (ONNX Runtime + DirectML)
  ├─ 输入: [1, 3, 800, 800] RGB /255, im_shape, scale_factor
  ├─ 输出: [N, 7] 检测 (class, score, x1, y1, x2, y2, read_order)
  └─ 25 类别分类  (~75ms/page GPU, ~430ms/page CPU)
  ↓
按类别处理:
  ├─ header / footer / number / header_image / footer_image → 过滤（不入文本）
  ├─ table (score > 0.5) → TATR 表格管线
  ├─ abstract / text / paragraph_title / footnote → MuPDF 文字归组
  ├─ image / chart → 图像提取
  ├─ display_formula / inline_formula → 公式区域标记
  └─ reference / reference_content → 参考文献区域标记
  ↓
TATR (NCNN + Vulkan, FP16 禁用)
  ├─ 输入: 表格 crop 800×800, ImageNet 归一化
  ├─ 输出: logits [125, 7] + boxes [125, 4] (cx, cy, w, h normalized)
  ├─ Softmax → 过滤 score > 0.5 → NMS
  └─ 行列检测 → cell grid → MuPDF 文字中心点匹配  (~20ms/table GPU, ~142ms/table CPU)
  ↓
ContentRegion[] 输出（与现有格式兼容）
```

### 4.2 双 Runtime 策略

| 组件 | Runtime | GPU 后端 | 原因 |
|------|---------|---------|------|
| PP-DocLayoutV3 | ONNX Runtime | DirectML | RT-DETR Transformer 标准算子，DML 覆盖好 |
| TATR | NCNN | Vulkan | DETR 动态 Reshape，DML 不支持；NCNN Vulkan 原生支持 |

两个 runtime 通过 C++ `node-addon-api` 封装为 `.node` addon，对 Node.js 编排层透明。C++ 直接使用 ONNX Runtime C++ API 和 NCNN C++ API，零 FFI 开销。

> **为什么不用 Rust？** 本次实测证明性能提升完全来自模型 + 推理框架，不来自语言。ONNX Runtime 和 NCNN 都是 C++ 原生库，Rust 通过 FFI 调用时增加了工具链摩擦（mupdf-sys VS toolset 问题、ncnnrs API 不兼容、ort load-dynamic 版本匹配），而 C++ 原生调用零摩擦。代码保护方面 C++ strip+LTO 与 Rust 等效。

### 4.3 模型文件

| 模型 | 格式 | 大小 | 来源 |
|------|------|------|------|
| pp_doclayoutv3.onnx | ONNX | 125 MB | PaddlePaddle 官方 |
| model_merged.ncnn.param + .bin | NCNN FP16 | 56 MB | pnnx 从 ONNX 转换 |

### 4.4 Runtime 依赖分发

| 文件 | 大小 | 说明 |
|------|------|------|
| onnxruntime.dll | 23 MB | ONNX Runtime 核心 |
| DirectML.dll | 18 MB | DirectML GPU 加速 |
| dxcompiler.dll | 18 MB | DML shader 编译器 |
| dxil.dll | 1.5 MB | DML 依赖 |
| ncnn (静态链接) | ~5 MB | 编入 Rust 二进制 |
| **总计** | **~247 MB** | 含模型 |

`vulkan-1.dll` 随 GPU 驱动安装，不需要分发。

### 4.5 预处理规格

**PP-DocLayoutV3**：
- Resize: 直接 stretch 到 800×800（不保持比例）
- 归一化: `/255` only（mean=[0,0,0], std=[1,1,1]，**不是** ImageNet）
- 颜色: RGB
- 额外输入: `im_shape=[800,800]`, `scale_factor=[800/orig_h, 800/orig_w]`
- 输出坐标: 原图像素空间（模型内部用 scale_factor 转换）

**TATR**：
- Resize: 直接 stretch 到 800×800
- 归一化: ImageNet（mean=[0.485,0.456,0.406], std=[0.229,0.224,0.225]）
- 颜色: RGB
- 输出: logits [125, 7] softmax → class + score；boxes [125, 4] cx,cy,w,h normalized to crop

### 4.6 NCNN Vulkan 注意事项

- 必须禁用 FP16：`ncnn_option_set_use_fp16_{packed,storage,arithmetic}(opt, 0)`
- 首次推理有 Vulkan shader 编译开销（~0.8s），后续 warm run 稳定 20ms
- 预编译 ncnn 静态库来自 `ncnn-20260113-windows-vs2022.zip`（x64）
- Vulkan SDK 需要安装（用户 GPU 驱动通常已包含 vulkan-1.dll）

### 4.7 VS 2025 兼容性

`mupdf-rs` 0.6.0 编译需要 `MUPDF_MSVC_PLATFORM_TOOLSET=v145`。在 `build.rs` 或 CI 环境变量中设置。

### 4.8 不依赖 Rust 的代码修复（可立即实施）

以下 3 项纯 TypeScript 修复不需要 Rust 管线升级即可在现有 Node.js 管线中实施。它们独立有效，且在 Rust 管线上线后作为兜底层继续保留价值。

**P0 代码修复——中文 Section-header 误判收紧**

根因：`detectFontLayoutLabel()`（`LocalExtractor.ts:788-807`）对 CJK 文本的 Section-header 判定条件过松。当前条件是 `fontWeight === "bold" && fontSize >= medianBodySize` + `lines.length <= 3` + `totalChars < 200`。MuPDF 对中文论文每行输出一个单行 block（`lines.length` 永远为 1），导致所有粗体行都命中。

**Fix A — 源头收紧**（`LocalExtractor.ts`，~10 行）：
- CJK 文本（`isCjkDominant()`）要求字号 `> medianBodySize * 1.5`（不是仅 bold-at-body-size）
- 或降低 `totalChars` 上限到 `< 80`（真正的章节标题很少超过 80 字）
- 这两个条件任一即可阻止摘要行被误判

**Fix B — 兜底合并**（`PostProcessor.ts`，~20 行）：
- 在 `paraSplit` 之前插入一步：扫描连续 3+ 个同页 `Section-header` blocks，每个 `< 150 chars`
- 全部重标为 `Text`，允许 ParaSplit 合并
- 插入点：`postProcessLocalRegions()` 的 `removePublisherBoilerplate` 和 `paraSplit` 之间

**推荐**：Fix A + Fix B 双保险。Fix A 阻止误判产生，Fix B 清理漏网的。

**P2 代码修复——watermark 数字归一化**

根因：`normalizeForWatermark()`（`PostProcessor.ts:132-139`）做精确字符串匹配。页眉 `"...Circulation...577"` 和 `"...Circulation...578"` 因嵌入页码不同而被视为不同 key，永远达不到重复阈值。

**修复**（`PostProcessor.ts:132-139`，~3 行）：
在 `normalizeForWatermark` 函数的 `.toLowerCase()` 之后添加：
```ts
.replace(/\d+/g, "#")
```
这样 `"...circulation...577"` 和 `"...circulation...578"` 都变成 `"...circulation...#"`，命中重复阈值后被过滤。

**风险**：极低。数字归一化只用于 watermark 检测的 Map key，不影响实际删除时的内容。纯数字行（如页码 "577"）归一化后都变成 "#"，也会被正确识别为跨页重复。

**P3 代码修复——U+FFFD preflight 检测**

根因：MuPDF WASM 对旧 PDF（2006 年前）Type1/Type3 字体无法做 ToUnicode 映射时输出 U+FFFD（替换字符）。我们的代码是纯透传。

**修复**（`LocalExtractor.ts` preflight 区域，~10 行）：
在现有的 chars/page 检查之后添加：
```ts
const replacementCount = [...text].filter(c => c === '�').length;
if (replacementCount / totalChars > 0.02) {
  throw new Error("PDF has >2% replacement characters, use OCR API instead");
}
```
超过 2% U+FFFD 时触发 OCR API fallback（图像识别绕过字体编码问题）。

**影响范围**：仅 2006 年前的旧 PDF（评估中 9 篇只有 1 篇严重受影响）。现代 PDF 的 U+FFFD 比例通常为 0%。

## 5. 实施路线图

### Phase 0：代码修复（可立即实施，~0.5 天）

**范围**：§4.8 的 3 项 TypeScript 修复，不依赖任何 Rust 基础设施。

- P0 Fix A + Fix B：收紧中文 Section-header 判定 + PostProcessor 兜底合并
- P2：watermark 数字归一化
- P3：U+FFFD preflight 检测

**验证**：
- 中文论文 bf30c3a0（水凝胶贴片）：摘要从 12 个碎片变为 1-2 个段落
- 英文论文 68220a5a（Circulation）：页眉 `Circulation...577` 被 watermark 检测清除
- 旧 PDF 1988 年 MRM 论文：U+FFFD > 2% → 触发 OCR fallback

**预估改动**：~45 行 TypeScript。可独立于 Phase 1-4 实施和提交。

### Phase 1：C++ native addon PoC + 多平台 GPU 验证（~3 天）

> **语言选择说明**：本次 Rust 实测证明性能提升来自**模型 + 推理框架**（PPV3、TATR、NCNN Vulkan），不来自 Rust 语言本身。ONNX Runtime 和 NCNN 都是 C++ 原生库——Rust 通过 FFI 调用它们时反而增加了工具链摩擦（mupdf-sys VS 2025 toolset 问题、ncnnrs API 不兼容、ort load-dynamic 版本匹配）。C++ 直接使用这些库的原生 API，零 FFI 开销，CMake 原生支持。代码保护方面 C++ strip+LTO 和 Rust 等效。因此 Phase 1 改用 C++ 实现，先验证端到端效果和多平台 GPU 支持。

**范围**：C++ `.node` addon（`node-addon-api`），封装完整推理管线。

- `node-addon-api` 封装 `extractLayout(pngBuffer) → Detection[]` (PPV3, ONNX Runtime C++ API)
- `node-addon-api` 封装 `extractTableStructure(pngBuffer, tableBox) → { rows, cols }` (TATR, NCNN C++ API)
- `node-addon-api` 封装 `extractText(pdfBuffer, pageNum) → TextLine[]` (MuPDF C API)
- 模型加载一次，Session/Net 全局复用
- AsyncWorker 让推理跑在 libuv 线程池上，不阻塞 event loop

**多平台 GPU 后端验证矩阵**：

| 平台 | PPV3 (ONNX Runtime) | TATR (NCNN) | 验证内容 |
|------|---------------------|-------------|---------|
| **Windows + NVIDIA** | DirectML | Vulkan | ✅ 已验证（bench-ncnn） |
| **Windows + AMD/Intel** | DirectML | Vulkan | 待验证：DML 跨厂商 + Vulkan 跨厂商 |
| **macOS Apple Silicon** | CoreML EP | Metal (NCNN 原生支持) | 11-08 核实：TATR 跑的是 NCNN CPU；0.4.1 之前还是单线程（NCNN 无 OpenMP），0.4.2 起 SIMPLEOMP 多线程；Vulkan / MoltenVK 驱动链没有随包发布，从未在用户机器上生效（`docs/reports/2026-11-08-local-extraction-speedup-candidates.md` §2） |
| **macOS Intel** | CPU | Vulkan (MoltenVK) | 待验证：MoltenVK 兼容性 |
| **Linux + NVIDIA** | CUDA EP | Vulkan | 待验证 |
| **CPU fallback (所有平台)** | CPU EP | NCNN CPU | ✅ 已验证 |

NCNN 的多平台 GPU 优势：原生支持 Vulkan（Windows/Linux/Android）+ Metal（macOS/iOS），无需额外配置。ONNX Runtime 通过 Execution Provider 切换：Windows=DirectML, macOS=CoreML, Linux=CUDA/CPU。

**GPU 后端选择逻辑**（运行时自动检测）：
```
PPV3 (ONNX Runtime):
  macOS → CoreML EP → CPU fallback
  Windows → DirectML EP → CPU fallback
  Linux + NVIDIA → CUDA EP → CPU fallback
  Linux 其他 → CPU

TATR (NCNN):
  有 Vulkan GPU → Vulkan (FP16 禁用)
  macOS 无 Vulkan → Metal
  无 GPU → CPU (4 threads)
```

**验证**：Node.js 调用 C++ addon 跑 15 张 bench page，结果与 bench-ncnn/Rust 一致。至少在 Windows + macOS 两个平台上验证 GPU 加速。

**预估改动**：新建 `native/` 目录，CMakeLists.txt + ~500 行 C++。

### Phase 2：LocalExtractor 重写 + 启发式代码清理（~3 天）

**核心变化**：PPV3 的 25 类别检测取代了大量字体启发式和后处理代码。文本分组架构从"MuPDF block → 字体启发式打标签 → ParaSplit 按标签分组"变为"PPV3 区域框住 → 框内 MuPDF 文字直接归组"。

**代码审计结果**（基于逐文件阅读）：

**整个文件删除**：

| 文件 | 行数 | 原因 |
|------|------|------|
| `SlanetTableRecognizer.ts` | 347 行 | SLANet+ 专用：VOCAB、preprocess、decode、matchTextInCell、tokensToMarkdown |
| `OtslDecoder.ts` | — | 审计确认**不存在**——OTSL 解码内联在 SlanetTableRecognizer 中 |

**整个文件重写**：

| 文件 | 行数 | 原因 |
|------|------|------|
| `LayoutDetector.ts` | 275 行 | DocLayout-YOLO 专用：10-class `LABEL_MAP`、YOLOv10 输出格式解析。PPV3 需要 25-class label map + RT-DETR `[N, 7]` 输出格式。保留 `iou()`/`dedup()`/`sortReadingOrder()` 几何工具（模型无关）|

**函数级删除**（LocalExtractor.ts 808 行）：

| 函数 | 行范围 | 原因 |
|------|--------|------|
| `detectionToContentType()` | 49-69 | 编码 YOLO 10-class 标签映射，PPV3 需全新映射 |
| `mergePictureDetections()` | 180-223 | 补偿 YOLO 图片欠分割的启发式合并，PPV3 图片检测更好不再需要 |
| `recognizeTableSlanet` import | 28 | SLANet 整文件删除 |
| `getSlanetSession` import | 26 | OnnxSessionManager 删除 |

**函数级修改**（LocalExtractor.ts）：

| 区域 | 行范围 | 改动 |
|------|--------|------|
| `LocalDoclingConfig.tableRecognizer` | 77 | 删除 `"slanet"` 选项或整个字段 |
| Phase 2-3 caption/abandon 分类 | 520-573 | YOLO 标签字符串 → PPV3 类别名 |
| Phase 5 table dispatch | 639-643 | 删除 SLANet 分支，只保留 TATR |
| `detectFontLayoutLabel()` | 788-807 | **保留但降级**——审计发现 ParaSplit 的 `GROUP_BREAKING_LABELS` 仍引用其返回值。PPV3 集成后此函数降级为 fallback，最终可删 |

**OnnxSessionManager.ts 删除项**（167 行中删 ~41 行）：

| 符号 | 行 | 动作 |
|------|-----|------|
| `slanetModelPath()` | 73-75 | 删除 |
| `slanetPromise` | 81 | 删除 |
| `getSlanetSession()` | 116-125 | 删除 |
| `disposeModels()` SLANet 分支 | 149-155, 165 | 删除 |
| `layoutModelPath()` | 54-67 | 修改：YOLO 路径 → PPV3 路径 |

**ImagePreprocess.ts 已有死代码**（201 行中 119 行是 TableFormer 遗留）：

| 符号 | 行范围 | 状态 |
|------|--------|------|
| `TF_MEAN`/`TF_STD` | 95-96 | 死代码（TableFormer 常量，无调用者） |
| `resizeBilinearOpenCV()` | 112-147 | 死代码 |
| `preprocessForTable()` | 159-200 | 死代码 |
| `YOLO_INPUT_SIZE` | 26 | 修改为 PPV3 输入尺寸 800 |

**PostProcessor.ts / ParaSplit.ts / TextAssembler.ts**：

审计结论与设计文档假设**不同**——这三个文件实际上**不直接引用 YOLO 标签字符串**。PostProcessor 调用的是 `paraSplit()` / `assembleAllRegionTexts()` 等函数，这些函数操作的是 `ContentRegion` 对象，不感知上游是哪个布局模型。`removePublisherBoilerplate()` 和 `detectAbstract()` 也不引用 YOLO 标签——它们匹配的是 region 的 `caption` 字段和文本内容的 regex。

因此：**PostProcessor/ParaSplit/TextAssembler 在 Phase 2 不需要大改**。改动集中在 LocalExtractor（上游标签映射）和 LayoutDetector（模型推理）。PostProcessor 的简化（删除 removeLineNumbers、removePublisherBoilerplate、detectAbstract）是**可选优化**，不是迁移必需。

**OCR 目录外受影响的文件**：

| 文件 | 行 | 改动 |
|------|-----|------|
| `Settings.ts` | 110 | `tableRecognizer: z.enum(["slanet", "tatr"])` → 删除 `"slanet"` |
| `DefaultSettings.ts` | 63 | `tableRecognizer: "slanet"` → `"tatr"` |
| `ContentStore.ts` | 88 | `CACHE_VERSION = 4` → bump 到 5（强制重提取） |
| `CLI.ts` | 1383 | `tableRecognizer` 显示逻辑——字段变化后同步 |

**新的文本分组逻辑**：

```
旧管线（启发式驱动）：
  MuPDF blocks
    → detectFontLayoutLabel() 按字号/粗体打标签
    → ParaSplit GROUP_BREAKING_LABELS 控制分组
    → removePublisherBoilerplate 18 regex 清理
    → detectAbstract caption 匹配
    → removeLineNumbers
    → caption association 最近邻匹配

新管线（模型驱动）：
  PPV3 detections (25 类别 + bbox)
    → header/footer/number/header_image/footer_image → 丢弃
    → table → TATR 管线
    → image/chart → 图像提取
    → 其余类别 → 取 bbox 内 MuPDF 文字行，按 y 坐标排序拼接
```

ParaSplit 的 `tryMergeTextBlocks()` 7 条件合并逻辑**仍然保留**——PPV3 的 text bbox 内可能包含多个 MuPDF block，仍需要段落级合并。但 `GROUP_BREAKING_LABELS` 的分组前置判断改为 PPV3 类别驱动。

**实施步骤**：

1. 删除 `SlanetTableRecognizer.ts` 整个文件（347 行）
2. 重写 `LayoutDetector.ts`：PPV3 25-class label map + RT-DETR `[N, 7]` 输出解析（保留 `iou`/`dedup`/`sortReadingOrder` 几何工具）
3. 修改 `OnnxSessionManager.ts`：删除 SLANet session（41 行），改 layout model path
4. 修改 `LocalExtractor.ts`：
   - 删除 `detectionToContentType()`（49-69）、`mergePictureDetections()`（180-223）
   - 新增 PPV3 25-class → ContentRegion 映射
   - caption/abandon 分类改用 PPV3 类别名（520-573）
   - table dispatch 删除 SLANet 分支（639-643）
5. 清理 `ImagePreprocess.ts`：删除 119 行 TableFormer 死代码，`YOLO_INPUT_SIZE` → 800
6. 修改 `Settings.ts`/`DefaultSettings.ts`：删除 `"slanet"` 选项
7. bump `ContentStore.ts` `CACHE_VERSION` 到 5

**注意**：审计发现 `detectFontLayoutLabel()`（788-807）被 `ParaSplit.ts` 的 `GROUP_BREAKING_LABELS` 引用——不能直接删除。Phase 2 保留此函数作为 fallback，Phase 3 在 PostProcessor 简化时再处理。

**验证**：对 10 篇评估 PDF 运行完整提取管线，与 Node.js 旧管线 A/B 对比。重点验证：
- 中文论文 bf30c3a0：摘要区域完整性
- Circulation 68220a5a：页眉过滤 + 表格质量
- JCI fd30c71c：密集表格行列精确度

**预估改动**：~150 行新增 + ~570 行删除（含 SlanetTableRecognizer 347 行 + ImagePreprocess 死代码 119 行 + LocalExtractor ~65 行 + OnnxSessionManager ~41 行）。净减 **~420 行**。

### Phase 3：PostProcessor 简化（~1 天，可选优化）

> **审计发现**：PostProcessor / ParaSplit / TextAssembler **不直接引用 YOLO 标签字符串**。它们操作 `ContentRegion` 对象，不感知上游布局模型。因此 Phase 2 完成后管线已经可以正确工作——Phase 3 是**可选的代码清理**，删除被 PPV3 类别检测架空的冗余逻辑。

**当前 10 步管线**：
```
removeEmptyRegions → removeLineNumbers → removeWatermarks →
removePublisherBoilerplate → paraSplit → assembleAllRegionTexts →
filterShortRegions → filterEmptyTables → removeDuplicateRegions → detectAbstract
```

**简化后**：
```
removeEmptyRegions → removeWatermarks(+数字归一化) → paraSplit →
assembleAllRegionTexts → filterShortRegions → filterEmptyTables → removeDuplicateRegions
```

**可删除的步骤**（PPV3 已在 Phase 2 的 LocalExtractor 中处理）：
- `removeLineNumbers`（PostProcessor.ts:71-111，40 行）：PPV3 `number`/`aside_text` 已在上游过滤
- `removePublisherBoilerplate`（TextAssembler.ts:276-304，18 regex）：PPV3 `header`/`footer` 已在上游过滤
- `detectAbstract`（PostProcessor.ts:278-318，40 行）：PPV3 `abstract` 已在上游标记

**修改**：
- `removeWatermarks`：添加数字归一化修复（`normalizeForWatermark` 加 `.replace(/\d+/g, "#")`，3 行）
- `detectFontLayoutLabel()`（LocalExtractor.ts:788-807）：此时可以安全删除——Phase 2 中 PPV3 类别已经完全替代了字体启发式标签。同步修改 ParaSplit 的 `GROUP_BREAKING_LABELS`，将引用从字体标签改为 PPV3 类别名

**保留不变**：
- `removeEmptyRegions`、`paraSplit`（段落合并逻辑仍需要）、`assembleAllRegionTexts`（CJK 拼接 + 去连字符）、`filterShortRegions`、`filterEmptyTables`、`removeDuplicateRegions`

**额外**：P3 U+FFFD preflight 检查加入 `LocalExtractor.ts` 的 preflight 区域。

**预估改动**：~100 行删除 + ~10 行修改。

### Phase 4：清理与归档（~0.5 天）

**Phase 2 已删除**（汇总确认）：

| 删除项 | 大小/行数 |
|--------|----------|
| `SlanetTableRecognizer.ts` 整个文件 | 347 行 |
| `ImagePreprocess.ts` TableFormer 死代码 | 119 行 |
| `LocalExtractor.ts` YOLO 启发式函数 | ~65 行 |
| `OnnxSessionManager.ts` SLANet session | ~41 行 |
| `models/doclayout_yolo_docstructbench.onnx` | 72 MB |
| `models/slanet-plus.onnx` | 7 MB |

**Phase 3 已删除**（如果执行了可选优化）：

| 删除项 | 行数 |
|--------|------|
| `removeLineNumbers()` | 40 行 |
| `removePublisherBoilerplate()` | 28 行 |
| `detectAbstract()` | 40 行 |
| `detectFontLayoutLabel()` | 20 行 |

**Phase 4 本身**：
- `LayoutDetector.ts`：确认旧 YOLO 代码已全部替换，无残留
- `OtslDecoder.ts`：审计确认文件不存在（OTSL 内联在已删的 SlanetTableRecognizer 中）
- `models/slanet_1m.onnx`：实验用模型，删除（7.4 MB）
- `models/tableformer_*.onnx`：Docling 遗留模型（7 个文件，~225 MB），确认无调用者后删除
- `CACHE_VERSION` bump（已在 Phase 2 完成）
- 更新 `CLAUDE.md` 架构约束、已知问题、计划状态

**保留不变的文件**（审计确认无需改动）：

| 文件 | 行数 | 状态 |
|------|------|------|
| `TatrTableRecognizer.ts` | 273 | 保留——TATR Node.js 推理路径（native addon 不可用时的 fallback） |
| `PdfTextExtractor.ts` | 297 | 保留——MuPDF 文字提取，模型无关 |
| `PdfRenderPool.ts` | 146 | 保留——页面渲染池，模型无关 |
| `TextAssembler.ts` | 377 | 保留——CJK 拼接 + 去连字符，模型无关（Phase 3 可选删除 `removePublisherBoilerplate`） |
| `PostProcessor.ts` | 319 | 保留——Phase 3 可选简化 |
| `ParaSplit.ts` | 374 | 保留——段落合并核心逻辑，Phase 3 可选修改 `GROUP_BREAKING_LABELS` |
| `PipelineConstants.ts` | 22 | 保留——`PDF_RENDER_ZOOM = 2.0`，模型无关 |

**实验目录归档**：
- `bench-layout/`：ONNX 对比实验 → 移入 `docs/experiments/` 或删除
- `bench-ncnn/`：Rust E2E PoC → 移入 `docs/experiments/` 或删除
- `scripts/eval-extraction-quality.ts` 等实验脚本 → 归档或删除

## 6. 开放问题

1. **多平台 GPU 验证（P0）**：当前仅在 Windows + NVIDIA RTX 4070 SUPER 上验证。需要在以下平台确认 GPU 加速和结果 parity：
   - macOS Apple Silicon：PPV3 CoreML EP + TATR NCNN Metal
   - macOS Intel：PPV3 CPU + TATR NCNN Vulkan (MoltenVK)
   - Windows AMD/Intel GPU：PPV3 DirectML + TATR NCNN Vulkan
   - Linux NVIDIA：PPV3 CUDA EP + TATR NCNN Vulkan

2. **C++ addon PoC 验证（P0）**：本次用 Rust bench-ncnn 验证了模型效果和速度，但生产 addon 计划用 C++。需要验证 C++ `node-addon-api` + CMake 在多平台上的构建和推理效果与 Rust PoC 一致。

3. **SLANeXt_wireless 评估**：paddle2onnx 在 Windows 上 C++ DLL 加载失败，未能转换。如果 SLANet 家族未来解决无线框表格问题，TATR 可能被替代（更小的模型）。低优先级——TATR 已经完美工作。

4. **PP-DocLayoutV3 的 instance segmentation 输出**（`[N, 200, 200]` masks）：当前未使用。未来可用于像素级精确的文字归组（而非 bounding box 级别）。

5. **ONNX Runtime 版本管理**：生产环境需要固定 ONNX Runtime 版本。C++ 直接链接比 Rust `load-dynamic` 更可控——CMake `find_package` 或 vendored lib。

6. **多篇并发策略**：单篇论文内并发收益有限（实测验证）。多篇并发在 Node.js TaskRegistry 层处理，native addon 端无需改动。

## 7. 信息来源

**论文：**
- PP-DocLayout: arXiv:2503.17213 (PaddlePaddle, 2025-03)
- TATR: Microsoft Table Transformer v1.1 (GitHub microsoft/table-transformer)
- SLANet-1M: SwissText 2025 (icosys.ch, University of Florence + Swiss AI Center)

**模型：**
- PP-DocLayoutV3 ONNX: HuggingFace `PaddlePaddle/PP-DocLayoutV3`，推理配置 `inference.yml`
- PP-DocLayoutV3 ONNX (社区): HuggingFace `alex-dinh/PP-DocLayoutV3-ONNX`
- TATR ONNX: HuggingFace `microsoft/table-transformer-structure-recognition-v1.1-all`
- SLANet-1M ONNX: HuggingFace `bdatdo0601/slanet-1m-onnx`
- NCNN 预编译: GitHub `Tencent/ncnn` release 20260113

**Native 推理：**
- ONNX Runtime C++ API: github.com/microsoft/onnxruntime (DirectML/CoreML/CUDA EP)
- NCNN C/C++ API: github.com/Tencent/ncnn (Vulkan/Metal GPU)
- MuPDF C API: mupdf.com (AGPL-3.0)
- node-addon-api: github.com/nodejs/node-addon-api (C++ N-API wrapper)
- Rust PoC (bench-ncnn): ort crate + ncnn C FFI + mupdf-rs（验证用，生产改 C++）

**项目内文档：**
- 提取质量评估: `data/eval-extraction/` (本次生成)
- bench-layout: `bench-layout/src/main.rs` (ONNX 对比)
- bench-ncnn: `bench-ncnn/src/main.rs` (完整 E2E 管线)
- 前次 NCNN 排查: `docs/plans/2026-05-06-ncnn-tatr-table-session-handoff.md`
- 性能基线 trace: `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §2

**用户领域知识：**
- "模型负责检测格子，然后把数字和文字填进去"——明确了混合管线的正确测试方式
- "能不能统一 runtime"——推动了 NCNN/CUDA/DML 全部尝试
- "VS 2025 的 Platform Toolset 是 v145"——通过实际检查 MSBuild 目录发现
- NCNN Vulkan FP16 导致全背景输出——上一个 session 诊断并修复

---

## 8. 实施记录（2026-05-07）

### 8.1 实施范围

用户决策："直接 B——全走 native addon，完整迁移"。原设计的 Phase 1-4 全部执行，并追加了设计文档未覆盖的 3 项扩展：消除 sharp 依赖、消除 mupdf npm 依赖、ORT 版本统一。

### 8.2 Phase 0：TypeScript 修复（~45 行）

按设计实施，零意外：
- **P0 Fix A**：`detectFontLayoutLabel()` CJK 收紧（`fontSize > medianBodySize * 1.5` + `totalChars < 80`）
- **P0 Fix B**：`collapseSpuriousSectionHeaders()` 新增，连续 3+ 个短 Section-header 重标为 Text
- **P2**：`normalizeForWatermark()` 加 `.replace(/\d+/g, "#")` 归一化嵌入页码
- **P3**：preflight 区域加 U+FFFD 比例检测（> 2% 触发 OCR fallback）

### 8.3 Phase 1：C++ Native Addon

**语言选择**：设计文档已决定用 C++ 而非 Rust。实施验证了这个判断——C++ 直接使用 ORT/NCNN 原生 API 零摩擦。

**构建系统**：cmake-js + VS 2026 MSBuild。用户问"能不能用 Ninja"——cmake-js 的 Ninja 生成器在 Windows 上有兼容问题，最终保留 VS 生成器。

**踩坑 1：MSVC 运行时不匹配**
NCNN 预编译库用 `/MD`（动态 CRT），cmake-js 默认 `/MT`（静态 CRT）→ 链接错误 LNK2038。修复：CMakeLists.txt 加 `set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreadedDLL" CACHE STRING "" FORCE)`。

**踩坑 2：ORT DLL 版本冲突**
初始方案：用 ort-cuda 1.22 的 headers + import lib 编译，运行时加载 onnxruntime-node 1.24 的 DLL。问题：addon 加载时 ORT C++ API 的静态初始化器 `OrtGetApiBase()->GetApi(22)` 在错误的 DLL 上执行（系统 PATH 上有旧版 ORT），报 "version 22 not supported, only version 1 to 10"。

调研了 `cpp-ort-aligner`（Gemini-Subtitle-Pro 子项目）的做法：headers 和 DLL 来自同一个包，DLL 复制到 exe 旁边。但我们是 .node addon，不是独立 exe。

修复：`#define ORT_API_MANUAL_INIT` 阻止静态初始化 + `LoadLibraryA(ortDllPath)` 在 `initLayout()` 里预加载正确的 DLL + 编译时 `/DELAYLOAD:onnxruntime.dll` 延迟绑定。调用链：JS 传 DLL 路径 → C++ `LoadLibraryA` → `Ort::InitApi()` → delay-load stub 复用已加载模块。

**踩坑 3：PPV3 模型输出名称**
设计文档假设输出名为 `reshape_1.tmp_0`（来自 Rust PoC 未显式指定输出名）。实际用 onnxruntime-node 查得：输出名是 `fetch_name_0`（[N,7] 检测）、`fetch_name_1`（[1] int32 计数）、`fetch_name_2`（[N,200,200] masks）。第一次推理直接 segfault，修正后正常。

**踩坑 4：退出时 Segfault**
NCNN `unique_ptr<Net>` 的析构器在进程退出时与 Vulkan 全局析构器竞争。修复：改用裸指针 + `std::atexit(cleanup_globals)` 控制清理顺序——先 `delete g_tatr_net`，再 `ncnn::destroy_gpu_instance()`。

**性能实测**：

| 组件 | GPU (DML+Vulkan) | CPU | Rust PoC GPU |
|------|:---:|:---:|:---:|
| PPV3 layout | 79ms p50 | 72ms p50 | 75ms |
| TATR table | 64ms p50 | 260ms p50 | 20ms |

PPV3 DML 加速不明显（模型小 + DML 调度开销抵消 GPU 加速）。TATR Vulkan 4× 加速是实质性的。C++ addon TATR 比 Rust PoC 慢（64ms vs 20ms）——原因：JS 测量的 64ms 包含 AsyncWorker 调度 + bilinear resize + 数据拷贝，Rust 的 20ms 只测纯 NCNN 推理。

### 8.4 Phase 2：LocalExtractor 全面重写

用户决策："直接 B——全走 native addon"，不保留 onnxruntime-node fallback。

**核心架构变化**：
- 旧：MuPDF blocks 为主 → YOLO 10-class 检测非文本区域 → SLANet/TATR 表格
- 新：PPV3 25-class 检测驱动 → MuPDF text 填充内容 → TATR 表格

**PPV3 标签映射**：
- 排除区：`header, footer, number, header_image, footer_image, seal, formula_number`
- 表格：`table`（score > 0.5）
- 图片：`image, chart`
- 标题：`figure_title`（用于 caption 匹配，匹配最近的 table/image）
- 文本：其余全部 → `ppv3ToLayoutLabel()` 映射到 ParaSplit 能理解的标签（Title/Section-header/Abstract/Formula/Footnote/Text）

**PPV3 标签 → MuPDF block 关联**：`findPpv3LabelForBlock()` 计算 block bbox 与每个 PPV3 text detection 的重叠率，> 30% 则采用 PPV3 标签。无匹配时 fallback 到 `detectFontLayoutLabel()`。

**删除的文件**（设计文档 Phase 2-4 合并执行）：SlanetTableRecognizer.ts（347 行）、LayoutDetector.ts（275 行）、TatrTableRecognizer.ts（273 行）、OnnxSessionManager.ts（167 行）。ImagePreprocess.ts 从 201 行简化为 12 行（只保留 BBox 类型）。

### 8.5 Phase 3：PostProcessor 简化

PPV3 25 类检测取代了 PostProcessor 中 3 个步骤：
- `removeLineNumbers()` → PPV3 `number`/`aside_text` 在 LocalExtractor Phase 2 过滤
- `removePublisherBoilerplate()` → PPV3 `header`/`footer` 在 LocalExtractor Phase 2 过滤
- `detectAbstract()` → PPV3 `abstract` 类直接赋 `layoutLabel: "Abstract"`

管线从 10 步简化为 7 步。

### 8.6 超出设计范围的扩展

#### 8.6.1 消除 sharp 依赖

用户指示："能不能把 sharp 这种图形操作也移动到 C++？最好只引入一个 addon。"

实施：在 addon 中集成 stb_image（header-only PNG 解码）+ stb_image_write（PNG 编码）。新增 C++ 函数：
- `detectLayout(pngBuffer, threshold)` — 内部解码 PNG，不再需要 JS 侧 `sharp(png).removeAlpha().raw()`
- `detectTableFromPage(pngBuffer, x1, y1, x2, y2)` — 内部解码 + 裁剪 + TATR 推理
- `cropAndSavePng(pngBuffer, x1, y1, x2, y2, filePath)` — 替代 `sharp(png).extract().toFile()`
- `cropRotatePng(pngBuffer, x1, y1, x2, y2, rotateCW)` — 替代 `sharp(png).extract().rotate(90).png()`（旋转表格用）

stb_image 只支持解码不支持旋转。90° CW 旋转用 25 行 C++ 像素转置实现（`rotate90cw_rgb`）。PNG 编码用 `stbi_write_png_to_func` 回调写入内存 buffer。

#### 8.6.2 消除 mupdf npm 依赖

用户指示："把 MuPDF 也合并进 addon。"

实施：链接 MuPDF C 静态库（从 mupdf-sys Rust 构建产物复用 libmupdf.lib + libthirdparty.lib + libresources.lib），新增 C++ 函数：
- `getPageCount(pdfPath)` — `fz_count_pages()`
- `extractPage(pdfPath, pageNum, zoom)` — 一次调用返回 `{ pngBuffer, width, height, pageWidth, pageHeight, textLines[], blocks[] }`

`extractPage` 同时返回 flat textLines（`{x,y,w,h}` PDF 坐标，用于表格文字匹配）和 grouped blocks（`{bbox, lines[{text, bbox, font}]}`，用于 ContentRegion 创建和段落分组）。两者来自同一次 `fz_new_stext_page_from_page` 提取。

**踩坑 5：MuPDF API 版本差异**
`fz_new_buffer_from_pixmap_as_png()` 在 1.27 版需要 3 个参数（含 `fz_color_params`），不是 2 个。`fz_buffer_storage()` 返回 `size_t`，第三个参数是 `unsigned char**` 不是 `size_t*`。

这个扩展消除了 `PdfTextExtractor.ts`（297 行）、`PdfRenderPool.ts`（146 行）、`PdfRenderWorker.ts`（worker_threads 渲染器），以及 `mupdf` npm 包依赖。

#### 8.6.3 ORT 版本统一 + 消除 onnxruntime-node

用户指示："编译时和运行时版本不一样？能不能统一，然后移除 onnxruntime-node？"

调查发现 ORT 的 DirectML 构建不在 GitHub releases 里（GitHub 只发 CPU 和 CUDA 构建），而是通过 NuGet 分发：`Microsoft.ML.OnnxRuntime.DirectML`。

**踩坑 6：ORT 1.24 DML 对 PPV3 模型有 regression**
先试 NuGet ORT DML 1.24.4 → `FusedMatMulActivation` 内核崩溃（`Exception(3) 80070057`）。降级到 NuGet ORT DML 1.22.0 → 同样崩溃。原因：NuGet DML 包不含 `DirectML.dll`，ORT 加载系统默认的 DirectML 版本不兼容。

修复：额外下载 `Microsoft.AI.DirectML` 1.15.4 NuGet 包获取 `DirectML.dll`，放到 `native/lib/onnxruntime/lib/` 旁边。addon `initLayout()` 中 `SetDllDirectoryA(dllDir)` 确保 ORT 能找到同目录的 DirectML.dll。

最终版本统一为：ORT DML 1.22.0（NuGet）+ DirectML 1.15.4（NuGet）。Headers + import lib + DLL 全来自同一个 NuGet 包。`onnxruntime-node` npm 包移除。

### 8.7 依赖清理

| npm 依赖 | 之前 | 之后 | 原因 |
|----------|------|------|------|
| `sharp` | dependencies | **移除** | PNG 操作移入 C++ addon（stb_image） |
| `mupdf` | dependencies | **移除** | PDF 渲染/文字提取移入 C++ addon（MuPDF C API） |
| `onnxruntime-node` | dependencies | **移除** | ORT DLL 从 NuGet 包直接获取，不再需要 npm 包 |

### 8.8 目录结构重组

用户指示："Node 要用的二进制放 resources/，addon 需要的三方库放 native/lib/。"

```
models/                          # 运行时模型文件（只放模型）
  pp_doclayoutv3.onnx            # PPV3 布局检测 (125MB)
  tatr-structure/                # TATR 表格识别
    model.onnx                   # ONNX fallback
    model_merged.ncnn.param      # NCNN 参数
    model_merged.ncnn.bin        # NCNN 权重 (56MB)
  ppocr/                         # PaddleOCR (在线 OCR)

native/
  lib/                           # C++ 编译依赖（gitignore，通过 setup 脚本获取）
    onnxruntime/                 # ORT DML 1.22 (NuGet): headers + lib + dll
    ncnn/                        # NCNN 20260113 (GitHub): headers + static libs
    mupdf/                       # MuPDF 1.27 (源码编译): headers + static libs
  src/                           # C++ 源码（入仓）
    addon.cpp                    # 主文件 (~750 行)
    stb_impl.cpp                 # stb_image 实现
    stb_image.h                  # vendored header
    stb_image_write.h            # vendored header
  build/Release/                 # 编译产物（gitignore）
    citemine_native.node
  CMakeLists.txt
  index.d.ts                     # TypeScript 类型声明
```

清理了 `models/` 下 ~2.5GB 实验文件（PNNX 转换产物、TableFormer 模型、旧 YOLO/SLANet 模型、zip 存档）。

### 8.9 非 ASCII 字面量修复

用户发现 `PostProcessor.ts` 中 fullwidth 字符用了字面量（`！`/`～`/`　`）而非 unicode escape（`！`/`～`/`　`）。排查全项目，4 个文件中的 regex/Set 字面量统一替换为 unicode escape：PostProcessor.ts、ParaSplit.ts、ChunkFilter.ts、ObjectProjection.ts。

**踩坑 7：JavaScript string escape 陷阱**
`String.replace(char, '\\u3002')` 不工作——`'\\u3002'` 在 JavaScript 中就是 `。` 即字符 `。` 本身。需要用 `String.fromCharCode(0x5c) + 'u3002'` 构造真正的 6 字节 ASCII 文本 `。`。

### 8.10 初始化脚本

`scripts/setup-native-deps.mjs`（Node.js 脚本，替代 bash）：
1. 从 NuGet 下载 ORT DirectML 1.22.0 + DirectML 1.15.4 → `native/lib/onnxruntime/`
2. 从 GitHub releases 下载 NCNN 20260113 → `native/lib/ncnn/`
3. 下载 MuPDF 1.27.0 源码 → MSBuild 编译 → `native/lib/mupdf/`

脚本顶部注释记录了 7 个踩坑点，供后续开发者参考。

### 8.11 E2E 验证

所有阶段均通过 E2E 测试（11 页 Circulation PDF，68220a5a...）：

| 验证点 | 结果 |
|--------|------|
| region 总数 | 54（52 text + 2 table） |
| PPV3 标签分布 | Title(1) Abstract(1) Section-header(4) Footnote(5) Text(41) table(2) |
| 表格 1 (p2) | 11r × 2c，缩写表，内容完整 |
| 表格 2 (p4) | 18r × 4c，临床数据表，标题行 + 数据行完整 |
| 总耗时 | 5.8-6.8s（含模型首次加载） |
| 退出 | 干净退出，无 segfault |

### 8.12 未完成项（2026-05-07 更新）

| 项 | 状态 | 说明 |
|----|------|------|
| **Native addon 发布 npm** | ❌ | 当前 addon 通过 `native/build/Release/citemine_native.node` 相对路径引用，丑且不可分发。目标：发布为 `@citemine/native` npm 包，prebuild 多平台二进制（win-x64, darwin-arm64, linux-x64），用 `prebuildify` 或 `@aspect-build/rules_prebuilt` 打包。需解决：(1) 模型文件分发（125MB PPV3 + 56MB TATR NCNN 不适合 npm，考虑首次运行下载）(2) ORT DLL 分发（Windows 需 onnxruntime.dll + DirectML.dll）(3) 多平台 CI（GitHub Actions win/mac/linux matrix）(4) MuPDF AGPL 许可证兼容性 |
| 更新 CLAUDE.md 架构约束 | ✅ | 已更新技术栈、OCR 管线、native addon 架构、性能 SLO、依赖方向 |
| 多平台验证 (macOS/Linux/AMD) | ❌ | C++ 条件编译 + CMake + setup 脚本已就绪，需实际硬件。macOS: CoreML + Metal, Linux: CPU + Vulkan |
| 实验脚本归档 | ❌ | `scripts/` 里仍有旧实验脚本（test-slanet-*.ts 等） |
| metadata 字段传递 | ⚠️ | IngestionMetadata schema 已扩展，但 `writeProjectedToSqlite` 两个 call site 未传 volume/issue/pages/pmid/pmcid/arxivId |
| MuPDF CJK 字体 | ✅ | 重新编译 MuPDF 不带 TOFU 宏，CJK 字体资源已包含（libresources.lib 1.4MB → 48.5MB）。大部分中文论文可正常提取（8/10 测试通过），极少数旧 PDF 仍有编码问题 |
| page-level parallelism | ❌ 不做 | Phase timer 实测：GPU 模式热路径 708ms/11 页，并行重叠仅省 132ms（<5%） |

### 8.13 追加实施记录（2026-05-07 下午）

#### 性能优化（6.8s → 2.7s，2.5× 加速）

| 优化 | 耗时变化 | 说明 |
|------|---------|------|
| TS page cache | 6.8s → 3.7s | `Map<number, NativePageData>` 缓存已提取页面，消除 font scan 重复提取 |
| PNG round-trip 消除 | 3.7s → 2.7s | `extractPage` 返回 raw RGB（不编码 PNG），`detectLayout`/`detectTableFromPage` 直接接受 RGB |
| NCNN SIMD resize | 含在上面 | PPV3 和 TATR 都用 `ncnn::Mat::from_pixels_resize`（替代 naive bilinear） |
| MuPDF document cache | 含在上面 | 同一 PDF 多次 `extractPage` 只 `fz_open_document` 一次 |
| Heap-free TATR softmax | <1ms | 不再 `new vector<float>` per query |
| TS TextLineIndex | <1ms | Y 排序 + binary search 替代全扫描 |
| Pre-scale detections | <1ms | PPV3 检测框每页只 `/zoom` 转换一次 |

Phase timer 实测（warm，11 页）：
- `extractPage`：avg 12ms/page，total 133ms
- `detectLayout` (PPV3 DML)：avg 39ms/page，total 424ms（占 60%）
- `detectTable` (TATR Vulkan)：avg 25ms/table，total 151ms
- 热路径合计：708ms
- E2E 2.7s（含模型加载 ~2s，一次性）

GPU vs CPU（warm）：

| 组件 | GPU | CPU | 加速比 |
|------|:---:|:---:|:---:|
| PPV3 | 39ms | 575ms | 14.7× |
| TATR | 25ms | 153ms | 6.1× |
| 热路径 | 708ms | 7375ms | 10.4× |

#### Code Review 修复

3 轮 review（Claude 3 agent + Codex GPT-5.5 + re-review）共发现并修复 20+ 项：

**C++ addon：**
- `utf8_to_wstring`：`MultiByteToWideChar` 分配 `len` → `resize(written-1)` 去 NUL（内存安全）
- `cleanup_globals`：加 `std::scoped_lock(g_layout_mutex, g_tatr_mutex, g_fz_mutex)` 防 race
- Worker null check 移入 mutex 保护内（lock → check → use）
- `fz_drop_context` 加入 cleanup（内存泄漏）
- `g_cached_doc_path.clear()` 加入 cleanup
- `g_tatr_vulkan` re-init 时正确重置
- `cropRotateRgb` 非 0/90 → throw error
- `napi_add_env_cleanup_hook` 替代 `std::atexit`
- CoreML EP 条件编译（`#ifdef __APPLE__`）
- 跨平台 DLL 加载（`LoadLibraryA` / `dlopen`）
- `font.family` 从 font name 派生（不再空字符串）
- `initLayout` useGpu 参数 + `CITEMINE_FORCE_CPU` 支持

**TypeScript：**
- `initPromise` retry：`p.catch(() => { addon=null; initPromise=null })` 模式
- 绝对路径：`resolve(pdfPath)` 替代 `join(cwd, pdfPath)`
- `DATA_DIR` 替代硬编码 `process.cwd()/data/media`
- bbox 单位统一：table/image regions 从 image pixels 转 PDF coords（`detBoxToPdfBbox`）
- 错误消息 "≥500" → "≥300"
- 未知 PPV3 标签 `log.warn`
- 死代码清理（decodePng、ImagePreprocess.ts、onnxruntime-node fallback）
- `pageCache.delete(pageNum-1)` 释放已处理页面 RGB 内存

**Library-as-Tag：**
- 空 library ANN 搜索提前返回 `[]`
- `AcquisitionPipeline` 全局已存在论文 call `onAcquired` 计入配额
- `readPaperChunks` 可选 `libraryId` 参数

#### 图片提取升级（PPV3 裁剪 → MuPDF 嵌入提取）

PPV3 图片检测质量差（碎片化、漏检、误检），MuPDF 嵌入图片提取 100% 精确：

| 对比 | PPV3 检测+裁剪 | MuPDF 嵌入提取 |
|------|:---:|:---:|
| Figure 1 (多 panel 图+统计表) | 碎片化为 3 个 chart | ✅ 完整一张 |
| Figure 3-4 (forest plot) | 完全漏检 | ✅ 检测到 |
| 分辨率 | 944×551 (2× 渲染) | 1313×764 (原始嵌入，+39%) |
| 格式/大小 | PNG ~800KB | JPEG 85% ~166KB |
| 速度 | PPV3 推理 + crop + encode | MuPDF `fz_get_pixmap_from_image`（更快） |

实现：C++ `ExtractImages()` 函数用 `FZ_STEXT_PRESERVE_IMAGES` 提取嵌入图片 → `fz_get_pixmap_from_image` 渲染 → `stbi_write_jpg` 保存。Caption 仍从 PPV3 `figure_title` 检测匹配。

#### TATR 表格结构增强

- 新增 `spanningCells`（class 5）和 `projectedRowHeaders`（class 4）返回
- `buildMarkdownFromStructure` 处理 spanning cells：检测覆盖的 row×col 范围 → 合并文本到左上角 → 清空其余格
- metadata 字段：`IngestionMetadata` schema 加 volume/issue/pages/paperType/isOpenAccess/publisher

#### 目录结构最终状态

```
native/
  lib/                     # 编译依赖（gitignore，setup-native-deps.mjs 获取）
    onnxruntime/            # ORT DML 1.22 (NuGet) + DirectML 1.15.4
    ncnn/                   # NCNN 20260113 (GitHub release)
    mupdf/                  # MuPDF 1.27 (源码编译)
  src/
    addon.cpp               # ~950 行：ORT+NCNN+MuPDF+stb_image
    stb_impl.cpp / stb_image.h / stb_image_write.h
  build/Release/
    citemine_native.node     # 编译产物（gitignore）
  CMakeLists.txt             # 跨平台（Win DML / macOS CoreML+Metal / Linux CPU+Vulkan）
  index.d.ts

models/                     # 运行时模型（gitignore）
  pp_doclayoutv3.onnx        # PPV3 布局检测 125MB
  tatr-structure/             # TATR 表格：model.onnx + model_merged.ncnn.{param,bin}
  ppocr/                      # PaddleOCR 在线 OCR

scripts/
  setup-native-deps.mjs       # 下载 ORT+NCNN，编译 MuPDF
  test-pipeline.ts             # E2E 测试 + --timers 模式
```

#### 消除的 npm 依赖

| 依赖 | 用途 | 替代 |
|------|------|------|
| `sharp` | PNG decode/crop/rotate/save | stb_image + C++ crop/rotate |
| `mupdf` | PDF render + text extraction | MuPDF C API (静态链接) |
| `onnxruntime-node` | ONNX inference + DML | ORT C++ API (delay-load DLL) |
