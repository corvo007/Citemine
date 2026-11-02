# 本地提取性能：版面模型在 CoreML 上的运行方式

日期：2026-10-22。机器：Apple Silicon，16 GB，macOS 27.0.1。代码：docext 0.4.1（ONNX Runtime 1.31.0）。

## 问题

300 篇 JATS 评测跑完后量了一次提取速度：整条管线 1.7 s/页，其中版面检测（PP-DocLayoutV3）占 1.25 s/页，MuPDF 文字加字形修复只占 38 ms/页，表格和后处理在表多的论文上约 0.4 s/页。当时机器被系统进程占了 3 个核（NotificationCenter 失控），重启它之后版面检测仍要 667 ms/页，CPU 后端 1,164 ms/页。CoreML 只比 CPU 快 1.7 倍，而同一个模型在 Windows 的 DirectML 上是 39 ms/页。

## 诊断

- ORT 的日志给出了原因：模型 1,400 个节点里只有 770 个落在 CoreML 上，而且被切成 **144 个分区**。CPU 和 CoreML 在每个分区边界都要交换数据并同步，边界越多越慢，对 CPU 竞争也越敏感。
- 开 verbose 日志看 CoreML 拒绝了哪些节点（NeuralNetwork 格式）：
  - `MatMul` 123 个，全部拒绝。旧的 NeuralNetwork 格式只接受权重是常量的矩阵乘法；解码器里 query 和 key 相乘的那种都不行，所以整个 transformer 解码器留在 CPU 上。
  - `Reshape` 140、`Unsqueeze` 46、`Slice` 19、`Concat` 16：节点本身支持，但输入是动态形状。模型导出时输入尺寸是符号维度，形状运算（Shape → Slice → Concat → Reshape）在运行时才算出来，CoreML 不接受。
  - `GridSample` 18、`Softmax` 13、`Resize` 6、`ArgMax` 3 等：NeuralNetwork 格式没有实现。
- NeuralNetwork 格式还在 fp16 下计算：和 CPU 结果比，917 个高置信度检测框里只有 714 个在 IoU ≥ 0.9 上一致（IoU ≥ 0.7 上 907 个）。框会轻微漂移。
- 把 CoreML 限制为 CPU+GPU（不用 Neural Engine）时，NeuralNetwork 格式算出 NaN，整页检测失败。

## 尝试过的配置

每个配置在同样 4 篇论文（43 页）上计时，并把检测框和 ORT 1.22 CPU 后端的结果逐框比对。"分区"和"节点"来自 ORT 的 GetCapability 日志。

| ORT    | 模型       | 后端                          | 分区 | CoreML 节点 | 版面 ms/页 | 结果                                                                                   |
| ------ | ---------- | ----------------------------- | ---- | ----------- | ---------- | -------------------------------------------------------------------------------------- |
| 1.22   | 原模型     | CPU                           | —    | —           | 956        | 基准                                                                                   |
| 1.22   | 原模型     | CoreML NeuralNetwork, ALL     | 144  | 770/1400    | 609        | 714/917 @IoU 0.9                                                                       |
| 1.22   | 原模型     | CoreML NeuralNetwork, CPU+GPU | 144  | 770/1400    | —          | NaN                                                                                    |
| 1.22   | 原模型     | CoreML ML Program             | 64   | 997/1400    | —          | 编译失败：`MaxPool.0: ceil_mode must be False when pad_type is same`                   |
| 1.22   | 原模型     | NeuralNetwork, 要求静态形状   | 19   | 78/1400     | 1,247      | 几乎全在 CPU                                                                           |
| 1.22   | 改 MaxPool | ML Program                    | 64   | 997/1400    | —          | 编译失败：`mps.matmul contracting dimensions differ 1 & 256`（转换器把一个动态维推错） |
| 1.22   | 冻结形状   | ML Program                    | 18   | 1070/1215   | —          | 编译失败：某个分区没有输出                                                             |
| 1.22   | 冻结形状   | NeuralNetwork                 | 61   | 958/1215    | —          | `GatherND index = 300`：索引运算进了 fp16，299.96 被舍成 300                           |
| 1.31   | 原模型     | CPU                           | —    | —           | 359        | 与基准一致                                                                             |
| 1.31   | 原模型     | NeuralNetwork                 | 123  | 757/1400    | 450        | fp16 漂移                                                                              |
| 1.31   | 冻结形状   | ML Program, ALL               | 17   | 1097/1215   | **191**    | **917/917 @IoU 0.9**                                                                   |
| 1.31   | 冻结形状   | ML Program, CPU+Neural Engine | 17   | 1097/1215   | 343        | 一致                                                                                   |
| 1.24.4 | 原模型     | CPU                           | —    | —           | 481        | 一致                                                                                   |
| 1.24.4 | 冻结形状   | ML Program, ALL               | 18   | 1087/1215   | 150–197    | 917/917 @IoU 0.9                                                                       |
| 1.24.4 | 冻结形状   | NeuralNetwork                 | 144  | 783/1400    | 492        | fp16 漂移                                                                              |

注：

- "冻结形状"指下文的模型文件改动。离线把常量折叠进文件（339 MB）和只冻结维度让 ORT 在加载时折叠（130 MB）两种做法交替各测两轮：155 / 153 / 161 / 197 ms/页，没有可分辨的差别，所以发布的是 130 MB 的文件。
- 这台机器的运行间差异约 ±30%（后台负载），表里的差别小于这个幅度的不要当作结论。1.31 和 1.24.4 在 CoreML 上看不出差别，但 1.31 的 CPU 内核明显更快（359 对 481 ms/页），这是 Linux 和 CPU 回退路径得到的收益，所以选 1.31。
- 新旧两个构建在同一时段交替各测两轮（负载 4.5）：旧的 NeuralNetwork 路径 376–413 ms/页，新的 ML Program 路径 140–201 ms/页，约 2 倍。表里 609 对 190 的差距有一部分来自不同时段的负载差异。
- 进程启动：旧构建 4.5–5.1 s，新构建 12.0 s。多出的约 7 s 是 CoreML 编译 17 个 ML Program 分区（旧格式的 144 个分区编译很快）。每篇论文按每页省 0.2 s 算，约 35 页回本；daemon 和 MCP 进程只付一次，一次性的 CLI 调用每次都付（见残留）。

## 改动

1. **模型文件**（`resources/models/pp_doclayoutv3.onnx`）：唯一的 MaxPool（2×2、步长 1、SAME 填充）去掉 `ceil_mode` 标志，其余不变，输入的批维度仍是符号维度。权重不变，文件大小不变（130 MB）。
   - 第一版把输入维度直接写死在文件里（`bb130fa`）。那样 ORT 在所有后端上都会折叠形状运算，而静态形状会把解码框索引的运算推到 NeuralNetwork 路径的 fp16 里：299.96 舍成 300，`GatherND` 越界，整页失败。旧的 docext 0.3.1 和 0.4.0 的 Intel Mac 构建都走这条路径，Windows 的 DirectML 也会拿到不同的图。所以文件改回符号维度，固定维度的事放到 addon 里只对 ML Program 路径做。
   - 等价性：随机输入下，去掉 `ceil_mode` 的文件输出和原文件逐元素相同（SAME 填充、步长 1 时该标志不影响输出尺寸）；旧构建在这个文件上的 43 页结果与原文件一致。
   - 没有量化、剪枝或重训练。
2. **addon**（`packages/docext/native/src/layout.cpp`）：CoreML 用 `ModelFormat=MLProgram`、`MLComputeUnits=ALL`，并用 ORT 的 `AddFreeDimensionOverrideByName` 把三个输入的批维度固定为 1——ORT 随即在加载时折叠形状运算，转换器看到的是静态图（17 个分区、1,097/1,215 个节点，和离线冻结的文件一样）。按 `ORT_API_VERSION` 选择格式，老 ORT 保持 NeuralNetwork 且不改维度；GPU 会话建立失败时回退到 CPU 并记录原因。
   - 4 篇 43 页上，917 个高置信度检测框全部在 IoU ≥ 0.9 上与 CPU 基准一致，比现有的 fp16 路径更接近基准。
3. **ONNX Runtime 版本**（`setup-deps.mjs`）：macOS arm64 和 Linux 1.31.0；Windows 和 macOS x64 留在 1.22.0。
   - Windows：`Microsoft.ML.OnnxRuntime.DirectML` 包到 1.24.4 为止，且脚本里早有记录：1.24 的 DirectML 对这个模型有 FusedMatMulActivation 回归。
   - macOS x64：ORT 1.22 之后不再发 Intel Mac 包。
   - 这两个平台的行为和之前完全一样。

## 端到端

同样 300 篇、两个进程并行（和下午的复测一样的条件）：

| 指标                            | 改动前（docext 0.3.1，ORT 1.22） | 改动后                |
| ------------------------------- | -------------------------------- | --------------------- |
| 每篇耗时中位数 / p90            | 15.4 s / —                       | **6.0 s / 13.3 s**    |
| 单进程版面检测                  | 609–667 ms/页                    | 179–213 ms/页         |
| 单进程 CPU 后端版面检测         | 956–1,164 ms/页                  | 359 ms/页             |
| 进程常驻内存                    | ~5.5 GB                          | **3.1–3.3 GB**        |
| 正文召回率                      | 0.977                            | 0.977                 |
| 断行连字符残留 / 误合并         | 587 / 122                        | 587 / 122             |
| 正文顺序完全正确 / < 95%        | 263 / 3 篇                       | 262 / 3 篇            |
| 标题或摘要排在正文后（第 1 页） | 13（4）篇                        | 13（4）篇             |
| 表格识别 / F1 中位数 / F1 平均  | 538/556，0.929，0.802            | 536/556，0.930，0.805 |

提取结果和改动前一致。表格少识别 2 张：一张 4 行的小表少了一列（已标记 `table_structure_unverified`），另一张的区域内容完全相同，只是评分器的单元格匹配落到了阈值另一边。框边缘有像素级差异时，TATR 的列切分可能变化，整体 F1 反而略升。

## 残留

- **进程首篇预热约 16 s**（加载 130 MB 模型、内存里折叠常量、编译 17 个 CoreML 分区），之后每篇 3–6 s。常驻的 daemon 只付一次；一次性的 CLI 调用每次都付。ORT 的 `ModelCacheDirectory` 可以缓存编译结果，待做。
  - 11-02 更正与复测：CLI 和 MCP 都只经守护进程（`DaemonClient`），自己不加载 docext，所以不会每次调用都预热。付预热的只有守护进程：每次启动后的第一篇 PDF。提取线程启动后一直保留，取消任务不会结束它（`LocalExtractorThread.ts`）。另外就是直接在进程里调用提取的开发脚本。同一台机器上冷启动第一篇（11 页）14.2–14.7 s、预热后 1.8–1.9 s，所以预热约 12.5 s；按上文估计，其中编译约 7 s，是缓存能省掉的部分。
  - 11-02 改为提前加载：在线 / 混合快搜、DR 开始时，以及 `ingestPapers` 下载论文时，提取线程就加载模型（`prewarmOcr()` → 本地提取的 `prewarm`，只预热会先用到的 OCR 提供方）。单独加载 12.3 s，之后第一篇 11 页 2.4 s，第二篇 1.8 s。守护进程里一次在线只列证据快搜：开始约 0.5 s 后发出预热，12.7 s 时模型就绪（加载 12.2 s），新论文约在 23 s 后到达；那次 5 篇都走结构化全文，没有用到 PDF 提取。加载后守护进程 RSS 0.35 GB。`ModelCacheDirectory` 不再需要：这 12 s 已经藏在检索阶段里。上传、连接器、Zotero 导入这类文件已在本地的路径不预热，第一篇照旧等模型加载。
- Linux 没有实测，预期收益来自 CPU 内核（2.7 倍）。Windows 和 Intel Mac 不变。
- 这台机器上计时的运行间差异约 ±30%，上面的绝对数字只在同一轮比较内可靠。

## 工具

都在仓库外的 `work/layout-eval/scripts/`：`phases.mts`（分阶段计时）、`timing.mts`（整管线计时）、`coreml-exp.mts` 和 `run-coreml-exp.sh`（按环境变量切换 CoreML 配置、记录检测框）、`rss.mts`（常驻内存）。模型改动用一次性的 venv 里的 `onnx` 完成，不进入运行时依赖。
