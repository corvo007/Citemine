# 2026-05-06 NCNN TATR 表格提取接手记录

本文档记录本次接手 `bench-ncnn/2026-05-06-205042-ocr10.txt` 之后做过的排查、修改、验证和讨论结论。目的不是写最终方案，而是完整保留上下文，避免下个会话重复踩坑。

## 入口上下文

用户给出的入口文件：

- `bench-ncnn/2026-05-06-205042-ocr10.txt`

用户额外要求：

- 读取文件和命令输出要指定 UTF-8，否则中文会乱码。

执行约定：

- 后续 PowerShell 命令统一加：

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new()
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
```

- 读取文本统一用 `Get-Content -Encoding UTF8`。
- 之后尽量用 `login:false` 运行命令，避免 PowerShell profile 里的 `OpenSpecCompletion.ps1` 编码/语法噪音干扰输出。

## 初始理解与纠偏

我最开始把这份文档当成“本地 OCR 管线质量评估”来读，因为文件前半部分确实包含 10 篇 PDF 随机抽样的 OCR 质量评价。后来用户指出重点是“现在 ncnn 跑的这个模型的表格提取效果”，于是修正理解：

- 当前 `bench-ncnn` 不是完整 OCR 管线。
- 当前 `bench-ncnn` 跑的是 **TATR 表格结构模型的 NCNN 版本**。
- 它只输出表格结构，即 rows / columns / boxes，不直接生成带文本内容的 Markdown 表格。
- 带内容的表格需要额外做 MuPDF/OCR 文本框匹配，即 `TATR 结构检测 + text-line/cell matching`。

## 本地状态检查

查看到当前仓库存在大量已有改动和未跟踪文件：

```text
## main...origin/main [ahead 4]
 M CLAUDE.md
 M docs/plans/completed-archive.md
 M src/CLI.ts
 M src/Lib/DefaultSettings.ts
 M src/Services/Library/Operations.ts
 M src/Services/Online/OnlineSearch.ts
 M src/Services/Query/DeepResearch/Tools.ts
 M src/Types/Settings.ts
?? bench-layout/
?? bench-ncnn/
?? docs/plans/2026-05-06-chunk-cleanup-design.md
?? scripts/eval-extraction-quality.ts
?? scripts/extract-table-text.ts
?? scripts/render-table-pages.ts
?? scripts/render-test-pages.ts
...
```

说明：

- `bench-ncnn/` 是未跟踪目录，因此 `git diff -- bench-ncnn/...` 不会显示内容。
- 我没有回滚或触碰这些既有改动。

## 从日志中提取到的关键信息

### 表格提取的原始评估

文件前半部分显示随机 PDF 评估里，当前 SLANet 路径表现不稳定：

- `#01` 蛋白质结构预测论文：3 张表格提取为干净 Markdown，列对齐正确。
- `#02` Circulation GLP-1 RA 论文：Baseline Albuminuria 表格表头列合并错误，列名重复/混杂，部分数据溢出到表头。
- `#06` JCI gut microbiome 论文：Table 1 出现表头在每个单元格内重复、跨行合并错误。
- 系统性总结里明确写了：表格提取一致性是 P1，`2/4` 有表格的论文出问题，受影响组件为 `SlanetTableRecognizer.ts`。

### 后续专门表格模型对比

日志后半部分做过 TATR / SLANet+ / SLANet-1M 对比，结论很强：

```text
TATR 完胜。

Circulation 缩写表：TATR 11行×2列，内容完整；SLANet+/SLANet-1M 0 cells
Circulation 基线表：TATR 18行×4列，完美匹配文字；SLANet+ 1 cell，SLANet-1M 0 cells
Protein structure Table 1：TATR 15行×4列，Method/Year/Characteristics/Reference 完美；SLANet+/SLANet-1M 0 cells
JCI Table 1：TATR 23行×4列，细菌名/肿瘤/治疗/引用全部正确；SLANet+/SLANet-1M 0 cells
```

原日志判断：

- TATR 在无线框学术表格上完全有效。
- 行列检测 + 文字匹配混合方案工作良好。
- SLANet+/SLANet-1M 的序列生成方式对这类表格失败。

## 当前 `bench-ncnn` 代码状态

文件：

- `bench-ncnn/Cargo.toml`
- `bench-ncnn/build.rs`
- `bench-ncnn/src/main.rs`

当前 `bench-ncnn/src/main.rs` 做的事情：

1. 加载 `models/tatr-structure/model_merged.ncnn.param`
2. 加载 `models/tatr-structure/model_merged.ncnn.bin`
3. 读取 `data/bench-pages/` 下 3 张含表格的页面图
4. 按预设 bbox crop 表格区域
5. resize 到 `800x800`
6. 用 ImageNet mean/std 做归一化
7. 通过 NCNN C API 跑 TATR
8. 解码输出 `out0` logits 和 `out1` boxes
9. 当前只统计结构类别，输出 `detected: N rows x M cols`

当前测试样本：

```rust
("68220a5aa20d_p3.png", 217.0, 841.0, 952.0, 1368.0),
("76418d6e82bc_p2.png", 88.0, 112.0, 1099.0, 595.0),
("fd30c71ccd8d_p1.png", 67.0, 165.0, 720.0, 731.0),
```

对应含义：

- Circulation baseline table
- Protein structure Table 1
- JCI Table 1

## 排查与修改记录

### 1. 编译失败：错误的 NCNN C API 符号

首次执行：

```powershell
cargo build --release
```

失败在链接阶段：

```text
error LNK2019: unresolved external symbol ncnn_net_create_extractor
```

排查：

- 搜索 `models/ncnn-windows/.../include/ncnn/c_api.h`
- 头文件里真实 API 是：

```c
NCNN_EXPORT ncnn_extractor_t ncnn_extractor_create(ncnn_net_t net);
```

不是：

```c
ncnn_net_create_extractor
```

修改：

- 把 FFI 声明从 `ncnn_net_create_extractor` 改为 `ncnn_extractor_create`
- 调用点同步改为 `ncnn_extractor_create(net)`
- 去掉当时未使用的 `ncnn_mat_create_3d` / `ncnn_mat_get_c` 声明，减少 warning 噪音

结果：

```text
Finished `release` profile [optimized] target(s) in 2.80s
```

### 2. CPU 能跑通，但 GPU 初始输出全背景

CPU 验证：

```powershell
cargo run --release -- --cpu
```

输出正常：

```text
68220a5aa20d_p3.png: detected 18 rows x 4 cols
76418d6e82bc_p2.png: detected 15 rows x 4 cols
fd30c71ccd8d_p1.png: detected 23 rows x 4 cols
```

初始 GPU 验证：

```powershell
cargo run --release
```

现象：

```text
detected: 0 rows x 0 cols
```

但 logits / boxes shape 正常：

```text
logits: 7x125
boxes:  4x125
```

### 3. GPU 异常诊断：不是 shape 问题，是 FP16 路径把分类打坏

临时加过诊断：

- `ncnn_mat_get_c`
- `ncnn_mat_get_elemsize`
- `ncnn_mat_get_elempack`
- class confidence 分布
- class histogram

诊断结果：

```text
logits: 7x125 c=1 elem=4 pack=1
boxes:  4x125 c=1 elem=4 pack=1
class histogram: [0, 0, 0, 0, 0, 0, 125]
```

解释：

- 输出布局和数据类型没问题。
- Vulkan 默认 FP16 路径下，125 个 query 全部被预测为背景类。
- 这不是阈值问题，也不是 rows/cols 类别映射问题，而是 GPU FP16 计算路径导致分类头异常。

验证假设：

- 在 Vulkan 模式下关闭：

```rust
ncnn_option_set_use_fp16_packed(opt, 0);
ncnn_option_set_use_fp16_storage(opt, 0);
ncnn_option_set_use_fp16_arithmetic(opt, 0);
```

结果：

```text
68220a5aa20d_p3.png: detected 18 rows x 4 cols
76418d6e82bc_p2.png: detected 15 rows x 4 cols
fd30c71ccd8d_p1.png: detected 23 rows x 4 cols
```

结论：

- 根因确认：NCNN Vulkan FP16 路径会让 TATR 输出全背景。
- 当前修复：Vulkan 模式下禁用 FP16 packed/storage/arithmetic。
- 这是正确的根因修复，不是降低阈值的表面修复。

### 4. 清理诊断代码

确认 FP16 根因后，移除了临时诊断输出，只保留：

- `logits: 7x125`
- `boxes: 4x125`
- `detected: N rows x M cols`
- `timing: min / median`

### 5. 修复一次编码污染

后续检查文件时发现：

```rust
#[allow(non_camel_case_types)]？
```

其中 `？` 是 U+FF1F Fullwidth Question Mark，真实写进了文件，导致：

```text
error: unknown start of token: \u{ff1f}
```

修复：

```rust
#[allow(non_camel_case_types)]
```

再次编译通过：

```text
Finished `release` profile [optimized] target(s) in 2.78s
```

这也再次证明后续必须强制 UTF-8 并检查非 ASCII 污染。

## 当前最终验证结果

### Build

命令：

```powershell
cargo build --release
```

结果：

```text
Finished `release` profile [optimized] target(s) in 2.78s
```

### CPU

命令：

```powershell
cargo run --release -- --cpu
```

结果：

```text
NCNN TATR Benchmark
Backend: CPU

Loading model...
  0.11s (param=0, model=0)

68220a5aa20d_p3.png [735x527px]:
  logits: 7x125
  boxes:  4x125
  detected: 18 rows x 4 cols
  timing: min=146ms median=157ms (over 5 runs)

76418d6e82bc_p2.png [1011x483px]:
  logits: 7x125
  boxes:  4x125
  detected: 15 rows x 4 cols
  timing: min=147ms median=171ms (over 5 runs)

fd30c71ccd8d_p1.png [653x566px]:
  logits: 7x125
  boxes:  4x125
  detected: 23 rows x 4 cols
  timing: min=144ms median=150ms (over 5 runs)
```

### GPU / Vulkan

命令：

```powershell
cargo run --release
```

结果：

```text
NCNN TATR Benchmark
Backend: Vulkan (GPU)

Loading model...
  3.62s (param=0, model=0)

68220a5aa20d_p3.png [735x527px]:
  logits: 7x125
  boxes:  4x125
  detected: 18 rows x 4 cols
  timing: min=23ms median=90ms (over 5 runs)

76418d6e82bc_p2.png [1011x483px]:
  logits: 7x125
  boxes:  4x125
  detected: 15 rows x 4 cols
  timing: min=20ms median=21ms (over 5 runs)

fd30c71ccd8d_p1.png [653x566px]:
  logits: 7x125
  boxes:  4x125
  detected: 23 rows x 4 cols
  timing: min=20ms median=21ms (over 5 runs)
```

注意：

- 第一张 GPU 表 median 偶尔偏高到 `90ms`，但 min 是 `23ms`，可能是队列/首次稳定化噪音。
- 后两张稳定在 `20-21ms`。
- GPU 模型加载约 `3-3.6s`，CPU 模型加载约 `0.1s`。
- 加载时间是冷启动成本，不应摊入单页/单表 warm run。

## 对模型效果的判断

### TATR NCNN 模型本身

当前 NCNN TATR 对这 3 个表格 crop 的结构识别效果好：

- 输出 shape 正常：`logits 7x125`, `boxes 4x125`
- CPU/GPU 输出结构一致：
  - `18 rows x 4 cols`
  - `15 rows x 4 cols`
  - `23 rows x 4 cols`
- 与日志里 ONNX TATR 的判断一致：TATR 适合无线框学术表格结构识别。

### 不能直接输出带内容表格

当前 NCNN TATR 只做结构检测。

它不能单独一步生成带内容的 Markdown/HTML 表格，因为：

- TATR 不 OCR。
- TATR 不读取 PDF 内嵌文本。
- TATR 只预测行/列/结构框。

要生成带内容表格，必须封装混合管线：

```text
TATR table structure
  + MuPDF/OCR text lines with bbox
  + cell/text overlap or center-point matching
  -> Markdown / HTML table
```

对上层可以封装成一步：

```text
extractTableToMarkdown(tableCrop, pageTextLines)
```

但本质上不是 TATR 模型单独完成。

## 速度讨论结论

### 单表 TATR 结构识别

当前实测：

- CPU：约 `144-171ms/table crop`
- GPU/Vulkan：稳定样本约 `20-23ms/table crop`，偶发样本 median 可到 `90ms`
- GPU cold load：约 `3-3.6s`
- CPU cold load：约 `0.1s`

### 整页端到端估算

不算冷启动模型加载，按当前讨论估算：

```text
无表页：约 60-100ms/page
1 张表页：GPU/Vulkan TATR 约 100-150ms/page
每多 1 张表：额外约 25-50ms
CPU-only TATR：约 220-300ms/page，假设 1 张表
```

这里的整页端到端包含：

- 页面渲染 / 文本提取
- PP-layout 整页布局检测
- table crop
- TATR 表格结构识别
- cell text matching / Markdown 生成

但这个估算尚未用最终统一管线实测，需要后续 benchmark 验证。

## 关于 Rust / C++ / NCNN / ONNX 的讨论结论

### Rust vs C++

讨论结论：

- 不建议为了速度从 Rust 切到 C++。
- 主要耗时在模型 runtime，不在语言胶水。
- Rust 的价值是工程边界、线程管理、napi-rs 封装、安全性、分发和代码保护。
- 如果深度绑定 NCNN、长期写 Mat 操作、Vulkan 细节、自定义后处理，C++ 会更顺手，因为 NCNN 生态和示例主要是 C++。

当前建议：

```text
短期：TS 编排 + native PoC 验证
中期：Rust + napi-rs 封装 OCR/table native core
只有在决定全链路 NCNN 且深度贴近 NCNN API 时，再认真考虑 C++
```

### NCNN + ONNX 是否统一成 NCNN

当前状态：

- TATR 已经成功转 NCNN，且 Vulkan 速度和结构效果都可用。
- PP-layout 当前仍是 ONNX（`models/pp_doclayoutv3.onnx`）。
- 当前是 `PP-layout ONNX + TATR NCNN` 的混合 runtime。

判断：

- 值得做 PoC，但不能直接押注“一刀切 NCNN”。
- 关键不是 TATR，而是 **PP-DocLayoutV3 能不能稳定转 NCNN 并保持结果 parity**。

建议的验证矩阵：

| 项 | 通过标准 |
|---|---|
| `pp_doclayoutv3.onnx -> ncnn` 转换 | 能生成 `.param/.bin` 且加载成功 |
| 输出 parity | 同 15 张 bench page，`table/header/footer/text` 检测数量和 bbox 与 ONNX 大体一致 |
| 速度 | Vulkan warm run `<100ms/page`，CPU 不明显劣于 ONNX |
| 精度坑 | 重点查 FP16，TATR 已证明 FP16 可能导致全背景 |

如果 PP-layout NCNN PoC 通过：

- 统一 NCNN 是更优路线。
- 好处是一个 runtime、Vulkan 跨厂商 GPU、更少 ONNXRuntime/DML 依赖、打包更干净。

如果 PP-layout NCNN PoC 不通过：

- 保持 `PP-layout ONNX + TATR NCNN`。
- 不要为了统一 runtime 牺牲布局检测质量，因为 layout 是整页管线入口，错了后面全错。

### DirectML 讨论

从日志和讨论看：

- 表格模型 DirectML 兼容性差。
- TATR 的 DETR Reshape 动态形状和 SLANet 的 Loop/Cast 都是 DML 失败点。
- 不建议继续把 DML 作为表格识别主路径。
- NCNN Vulkan 比 DirectML 更现实。

## PDF 处理并发讨论结论

PDF 处理可以并发，而且应该并发，但必须分层限流，不能简单 `Promise.all(pages)`。

建议 pipeline：

```text
PDF pages
  -> render/text extract pool          concurrency 2-4
  -> layout inference queue            GPU 1-2
  -> table crop queue                  CPU cheap
  -> TATR inference queue              GPU 1-2
  -> cell text matching + markdown     high concurrency
```

关键约束：

- MuPDF `Document` 不要跨线程共享。
- worker 内可以自己打开 PDF，或串行访问同一个 document。
- GPU 推理并发不宜过高，`1-2` 通常比全开稳定。
- 正确模式是 page streaming：Page A 渲染完就进 layout，检测到 table 立刻进 TATR，不等整篇 PDF 全部完成。

粗估收益：

- 10 页、3 张表的论文，串行可能 `1.2-1.8s`。
- 合理并发后 warm run 可能压到 `500-900ms`。
- 需要最终 benchmark 验证。

## 当前遗留问题

1. `bench-ncnn` 只验证了 TATR 结构识别，尚未把 text-line matching 接入 NCNN PoC。
2. 当前 GPU 禁用了 FP16，速度仍可接受；但需要确认 PP-layout 如果转 NCNN 是否也需要禁 FP16。
3. 当前 benchmark 只跑 3 个 table crop，不是完整 PDF page pipeline。
4. 当前 `bench-layout/` 里之前有 ONNX/PP-layout/TATR/SLANet 对比实验，尚未整理成干净可复用基准。
5. `PP-DocLayoutV3 -> NCNN` 还没验证，这是是否统一 runtime 的关键。
6. 当前仓库有大量未跟踪实验脚本和目录，需要后续决定保留、归档还是删除。

## 推荐下一步

按 ROI 排序：

1. **补一个干净的 table end-to-end benchmark**：`TATR NCNN structure + MuPDF text matching -> Markdown`，直接验证带内容表格效果和耗时。
2. **做 PP-layout NCNN 转换 PoC**：只测 15 张 bench page 的 layout parity 和速度，不先接生产管线。
3. **整理 runtime 决策文档**：如果 PP-layout NCNN 通过，再决定 native core 是 Rust wrapper over NCNN C API，还是 C++ addon。
4. **再考虑生产接线**：不要在 PP-layout NCNN parity 未知前做大规模重构。

## 一句话结论

TATR NCNN 已经证明可用：结构识别效果好，GPU warm run 单表约 `20ms`，CPU 单表约 `150ms`；当前最大未知不是 TATR，而是 PP-layout 能否也稳定迁移到 NCNN，以及 TATR 结构结果如何与 MuPDF 文本回填组合成稳定的带内容 Markdown 表格。
