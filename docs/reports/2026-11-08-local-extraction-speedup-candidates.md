# 本地提取原生模块还能提速的地方（11-08）

> 日期：2026-11-08
> 前置：`2026-11-08-local-extraction-stage-timings.md`（每页 258 ms：版面 70%、TATR 24%、其余 6%）、`2026-10-22-coreml-layout-performance.md`（版面模型在 CoreML 上已做的事）
> 结论：**版面推理本身（172 ms/页中位）在当前模型与后端下没有廉价的余量；最大的一处浪费在 TATR：macOS 发行版里它既没跑在 GPU 上，也没跑在多线程上（NCNN 编译时没带 OpenMP，`num_threads=4` 是空操作），262 ms/表是单线程 CPU 的数字。** 按收益排：修 TATR 后端（单线程 → 多线程或 GPU，折算每页省 30–50 ms）> 页间流水（再藏约 30 ms/页）> 同图重试去重（≤ 11 ms/页）> CoreML 启动缓存（每进程省约 7 s，不影响每页）> PNG 压缩级别、前处理拷贝（各约 1%）。
> 两位审阅者：Claude（§1–4）与 Codex（独立的只读审阅，原文 `2026-11-08-local-extraction-speedup-codex-review.md`，与本文的对照在 §5）。
> **当日实施了 §6 的 1–3、5、6（结果见 §7）：热态每页 258 → 141 ms，66 页的论文 17.2 → 9.6 s，守护进程冷启动 13.4 → 2.8 s。** 未做：TATR 上 GPU（§2.1）、裁 mask 分支（§5.3）、内嵌图先过滤（§5.5）。

## 1. 数据（11-08 两轮 6 篇 312 页的 trace，模型已热）

| 阶段 | 次数 | p10 | p50 | p90 | max | 合计 |
| --- | --- | --- | --- | --- | --- | --- |
| `ocr:layout` | 312 | 148 | 172 | 210 | 953 | 56.0 s（70%） |
| `ocr:tatr` | 68 | 235 | 262 | 348 | 493 | 18.9 s（24%） |
| `ocr:page_text` | 360 | 3 | 7 | 13 | 114 | 3.0 s |
| `ocr:image_ops` | 414 | 0 | 1 | 19 | 64 | 2.3 s |
| `ocr:table_build` | 68 | 0 | 2 | 14 | 27 | 0.3 s |
| `ocr:page` | 312 | 155 | 189 | 480 | 959 | 80.1 s |

- 312 页里 54 页有表（17%）；无表页版面以外只剩 9 ms（p50），有表页版面以外 286 ms（p90）。
- 每篇第一页的版面 953 / 164 / 169 / 222 / 248 / 164 / … ms：只有进程里的第一页付 CoreML 首次预测的约 780 ms，之后每篇首页与其他页无异。
- `image_ops` 2.3 s 里 1.7 s 来自 74 次超过 10 ms 的调用，即 PNG 编码。
- 本机 10 核（4 性能 + 6 能效）、16 GB。

## 2. TATR 在这台 Mac 上跑的是单线程 CPU，不是 GPU

### 2.0 NCNN 没带 OpenMP：`num_threads=4` 不起作用（Codex 发现，Claude 复核）

`tatr.cpp:45` 设 `opt.num_threads = 4`，但发布的 `docext-darwin-arm64/docext.node`：`otool -L` 没有 libomp，`nm` 没有任何 `__kmpc_* / GOMP_* / omp_get_*` 符号，`ncnn::get_omp_num_threads()` 反汇编是 `mov w0, #1; ret`，`set_omp_num_threads` 是空函数。这是 NCNN 在 `NCNN_OPENMP` 不可用时的桩实现：`setup-deps.mjs` 在 macOS 上从源码编 NCNN，GitHub runner 的 Apple Clang 没有 libomp，CMake 的 `find_package(OpenMP)` 静默失败，NCNN 就按无 OpenMP 编（`platform.h` 里 `NCNN_SIMPLEOMP 0`、`NCNN_THREADS 1` 只说明有线程原语，不说明算子并行）。**所以 TATR 的 262 ms/表是单线程 CPU 的数字**，Windows 05-06 的 CPU 150 ms 是 4 线程的数字。

改法：NCNN 构建加 `-DNCNN_SIMPLEOMP=ON`（NCNN 自带的最小 OpenMP 运行时，不依赖 libomp，静态进 libncnn.a），或者 `brew install libomp` 后把 `libomp.dylib` 随包发并处理 rpath。前者改一行构建脚本、不加运行时依赖，先试它。预期：4 个性能核上 2–3×，TATR 从 61 ms/页折算到 20–30 ms/页，**省 30–40 ms/页（12–16%）；推测，需实测**。验证：同 6 篇两轮看 `ocr:tatr` p50，表结构逐表与现在比对（浮点归约顺序会变，容许 bbox 末位差）。Linux 的 CI 构建要一起查，Windows 用的是官方预编译包（带 OpenMP）不受影响。

### 2.1 Vulkan 驱动链在用户机器上不存在

**现状。** `tatr.cpp` 在 `getGpuInfo().vulkanGpuCount > 0` 时开 Vulkan，否则 CPU。本机运行日志（11-08 基线）：

```
dlopen failed dlopen(libvulkan.1.dylib, 0x0006): tried: ... '/Users/runner/vulkan-sdk/1.3.296.0/macOS/lib/libvulkan.1.dylib' (no such file) ...
no static linked moltenvk
load vulkan driver failed
```

`otool -L` 看发布的 `docext-darwin-arm64/docext.node`：`@rpath/libvulkan.1.dylib (weak)`。CI 在 GitHub runner 上装了 Vulkan SDK 1.3.296（`.github/workflows/docext-build.yml:54`），NCNN 以 `NCNN_SIMPLEVK=1` 编译，运行时去 dlopen 系统里的 `libvulkan.1.dylib`；用户机器上没有这个文件，也没有静态链进去的 MoltenVK。**也就是说 macOS 发行版的 TATR 从来没在 GPU 上跑过，`vulkanGpuCount` 永远是 0。** 文档里 `2026-05-06-ocr-pipeline-upgrade-design.md:371` 把 macOS 的 TATR 后端写成「Vulkan (MoltenVK)，待验证」，之后没有验证过。

**量级。** 05-06 在 Windows 上同一模型：CPU（4 线程）150–171 ms/表，Vulkan 20–23 ms/表（`2026-05-06-ncnn-tatr-table-session-handoff.md` §329–382）。本机单线程 CPU 262 ms/表。MoltenVK 把 Vulkan 翻译到 Metal，达不到原生 Vulkan 的倍数，且 TATR 在 Vulkan 上必须关 fp16（fp16 路径把 125 个 query 全判成背景，05-06 §207），所以保守估计每表 60–120 ms，省 150–200 ms/表，折算每页约 40–50 ms（15–20%）。**推测，需实测**：MoltenVK 上 NCNN 的 fp32 性能没有本机数据；§2.0 修好多线程之后 GPU 的相对收益会缩小，两者是替代关系，先做 §2.0 再决定要不要 GPU。

**改法。** 两条路：

- (a) 继续用 NCNN：在 macOS 构建里把 MoltenVK 静态链进 addon（NCNN 的 simplevk 支持 `-DNCNN_SIMPLEVK=ON` 下静态 MoltenVK：链接 `libMoltenVK.a` 并定义 `NCNN_SIMPLEVK` 的静态入口），或者随包发 `libvulkan.1.dylib` + `libMoltenVK.dylib` 并改 rpath 到 `@loader_path`。二进制大 10–20 MB。改 `setup-deps.mjs`、`CMakeLists.txt`、三个 workflow。
- (b) 把 TATR 换到 ORT 上跑（CoreML / DML / CPU 与版面模型同一套）：需要 TATR 的 ONNX 导出（HF `microsoft/table-transformer-structure-recognition` 可导出；`model_merged.ncnn` 当初就是从 ONNX 经 pnnx 转的），然后 NCNN、Vulkan SDK、glslang 五个静态库、MoltenVK 全部从构建里消失，四平台 CI 少一个 5 分钟的源码编译。能力矩阵（第一原则 #18）：NCNN 现在独占的格子只有「TATR 在 Vulkan 上」，而 macOS 上这格实际是空的。代价：DETR 解码器在 CoreML ML Program 上是否全部落到 GPU 没验证过（版面模型的解码器可以），fp16 精度问题会不会在 CoreML 上重现（CoreML GPU 默认 fp16！要测 `MLComputeUnits=CPUAndNeuralEngine` 或 CPU 兜底），Windows DML 上 TATR 比 NCNN Vulkan 的 21 ms 快还是慢不知道。

建议先做 (a) 的最小版本量一次（本机 `brew install molten-vk`，把 `libvulkan.1.dylib` 放到 rpath 能找到的地方跑 `scripts/time-local-extraction.ts`，一小时内能拿到数字），有数字再决定是发 MoltenVK 还是换 ORT。

**验证。** 同 6 篇 PDF 两轮，看 `ocr:tatr` p50；表格结构逐表与 CPU 结果比对（rows / cols 数量与 bbox IoU），不能只看时间。

**风险。** 精度（fp32 下应与 CPU 一致，fp16 已知不行）；Intel Mac 没有 MoltenVK 的 arm64 包问题但也不是重点平台；MoltenVK 版本与 macOS 27 的兼容性。

## 3. 页间没有流水：版面在推理时 JS 线程空等

**现状。** `LocalExtractor.ts` 主循环每页依次：`extractPage`（同步，MuPDF）→ `await detectLayout`（ORT 线程，约 172 ms，JS 空等）→ TATR（`await`，NCNN 线程）→ 裁图 → 组装。`g_layout_mutex` 与 `g_tatr_mutex` 互相独立，版面在 CoreML（GPU / NE 为主）、TATR 在 CPU，两者没有共享资源除了 ORT 的 4 个 intra-op 线程与 NCNN 的 4 个线程都想要性能核。

**改法。** 在处理第 N 页的表格与组装之前，先把第 N+1 页的 `extractPage` + `detectLayout` 发出去（promise 存起来，下一轮循环开头 `await`）。页缓存已经存在（`pageCache`），内存多一页像素图（约 6.5 MB）。输出顺序与内容不变，因为每页的结果仍按页号消费。纯 TS 改动，不用重编 addon。

**预期收益。** 上限是把每页版面以外的时间藏进下一页的版面里：无表页约 9 ms（5%），有表页 TATR 262 ms 中最多藏 172 ms。按 17% 的表页算，全文档约 8–12%；若 §2 先把 TATR 降到 60–120 ms，表页的 TATR 就能几乎全部藏进版面，两项叠加表页只剩版面时间。**推测，需实测**：CPU 争用（ORT intra-op 与 NCNN 都是 4 线程）可能吃掉一部分；预检抽样已经证明 `extractPage` 很便宜，提前一页不会撑爆内存。

**验证。** 同一 trace 看 `ocr:page` 合计与 `ocr:layout` 合计之差；比对 regions 的 JSON 完全相同。

**风险。** 取消 / 超时路径上有一个在途的 `detectLayout` promise 要 `await` 完再抛，否则 worker 退出时 ORT 还在跑；`deadlineAt` 检查位置要跟着挪。

## 4. 小项

### 4.1 CoreML 编译结果没缓存：每个进程启动付约 7 s

ORT 1.31 的 CoreML EP 有 `ModelCacheDirectory` 选项（`coreml_provider_factory.h:83`）：把 17 个分区编译出的 `.mlmodelc` 存到目录里，下次加载直接用；缓存键优先用模型 `metadata_props` 里的 `COREML_CACHE_KEY`，没有则用模型路径哈希，**它不检测模型文件是否变了**。10-22 报告量过：新构建启动 12.0 s，其中约 7 s 是编译。守护进程只付一次；`citemine` 一次性 CLI 调用、MCP 子进程、每次 `yarn build` 后重启都付。改法：`initLayout` 多收一个 `cacheDir` 参数（`${DATA_DIR}/cache/coreml/<模型文件哈希>/`，目录名带哈希就绕开了「不检测模型变化」），`layout.cpp` 在 ML Program 分支加 `{"ModelCacheDirectory", cacheDir}`。原生 API 版本号 +1。每页收益 0；启动约 −7 s。**需实测**缓存命中后的加载时间和首次预测是否仍要 780 ms。

### 4.2 进程内第一次版面预测多付约 780 ms

每进程第一页 953 ms，之后 172 ms。CoreML 首次预测要做设备端的 specialization。可以在 `initLayout` 末尾用一张 800×800 的空白图跑一次 `Run`，把这 780 ms 挪进 `warm_up`（在线快搜 / DR 开始时已提前做 `prewarmOcr`），用户看到的第一篇论文就不多等。每进程一次，收益固定 0.8 s。`SpecializationStrategy=FastPrediction`（同一头文件 :64）可能把每次预测再压一点、换更长编译——**推测，需实测**，和 4.1 一起量。

### 4.3 PNG 用 stb 默认压缩级别 8

`cropAndSavePng` 走 `stbi_write_png_to_func`，`stbi_write_png_compression_level` 默认 8（`stb_image_write.h:251`），stb 的 deflate 是朴素实现，74 次超过 10 ms 的调用占了 `image_ops` 的 1.7 s。设成 1–2 对无损 PNG 只影响文件大小（大约大 20–40%），编码时间降到三分之一左右；或者图注 / 表格图改存 JPEG 质量 90（`extractImages` 已经这样做）。每页约 1%，一行改动。

### 4.4 版面前处理的两次拷贝与 /255 循环

`DetectLayout` 把 6.5 MB 像素图复制进 `std::vector`，`Execute` 里 `from_pixels_resize` 到 800×800，再一个标量循环 /255 写进第二个 1.92M float 的 buffer。合计估计 3–6 ms/页（2–3%）。可用 ncnn 的 `substract_mean_normalize(nullptr, {1/255})`（SIMD）替掉标量循环，并直接把 ncnn::Mat 的 data 包成 ORT tensor（它已经是 CHW 连续 float）省一次拷贝。**推测，需实测**：没单独量过。更激进的「让 MuPDF 直接渲一张 800×800 非等比图给版面模型」省的是 resize（约 2 ms），不值得。

### 4.5 看过、不值得做的

- `intra_op 4`：等于性能核数，再多就上能效核，ORT 的 CPU 分区会变慢。
- `MLComputeUnits`：10-22 测过 ALL 191 对 CPU+NE 343，ALL 已是最优。
- 批处理两页：维度为了 ML Program 已冻结成 1，解冻就回到 144 个分区。
- 更小的版面模型 / 量化：是精度决策不是速度决策，PP-DocLayoutV3 的 25 类是表注 / 图注 / 公式分类的来源。
- TATR 一表最多三次推理：旋转表是另一张图，第二、三次只在几何重建失败后发生，68 次调用对 54 个表页，重试本身不多。
- 每字符 JS 对象封送：11-08 已量，R²=0.01，不做。
- 预检重读 4 页：30 ms/篇。

## 5. 与 Codex 审阅的对照

Codex 拿到的是同一份背景与同样的文件清单，独立跑（只读沙箱），原文见 `2026-11-08-local-extraction-speedup-codex-review.md`。

**两边都看到的：** TATR 没跑 GPU（§2.1）；页间流水能藏 TATR（§3，Codex 按 trace 逐页算出无争用上限 32.4 ms/页，与本文 8–12% 的估计一致）；CoreML 编译缓存只省冷启动（§4.1，Codex 核了 ORT 1.31 源码：命中 `compiled_model.mlmodelc` 时跳过 `compileModelAtURL`）；前处理拷贝只值 0–2 ms（§4.4，Codex 指出 /255 已和拷贝合在一个循环里，省的只是一份 7.68 MB 的存储）；预检重读 4 页约 1 ms/页。

**Codex 发现、本文漏掉的：**

1. **NCNN 无 OpenMP**（已复核，并入 §2.0）。这是最大的一条：它把 TATR 的基线从「4 线程 CPU」改成「单线程 CPU」，也改变了 GPU 方案的性价比。
2. **旋转表的加边距重试用的是同一张图**（`LocalExtractor.ts:749–771`）：旋转表的 `structureBox` 已是整张裁图 `[0,0,w,h]`，加 24 px 边距后被 `Math.max(0, …)` / `Math.min(width, …)` 夹回原范围，第二次 TATR 输入与第一次逐字节相同，结果必然相同，280 ms 白付。已复核 `prepareRotatedTable` 的 `newTableBox`。两轮 156 页里 6 次重试合计 11.1 ms/页是去重的上限，确定属于同图的那部分（如 `51ddc5dbb9b9` 第 22 页）约 1.8 ms/页。改法：重试前比较夹取后的实际输入，相同就复用第一次结果直接走 fallback；要新上下文就从原页扩边后再旋转。
3. **版面模型有一条没人消费的 mask 输出分支**：Run 只取 `fetch_name_0/1`，模型里 `fetch_name_2 [N,200,200]` 的 47 个独有节点（4 个 MatMul `[1,300,256]×[256,256]`、GatherND、Sigmoid 等）照算，因为 ORT 默认 `only_execute_path_to_fetches=false`。离线裁掉可省这段计算加它的分区与编译；毫秒数要 profile，节点占比不等于耗时占比。本文估计是个位数毫秒，排在 §2 §3 之后。
4. **提交侧也拿长锁**：`DetectLayout` / `DetectTableFromPage` 在 JS 线程上 `lock_guard(g_*_mutex)` 拷贝像素，而 `Execute` 在推理全程持同一把锁。单篇串行时无所谓；提取线程允许多篇 job 交错（`LocalExtractorWorker`），另一篇正在推理时本篇的提交调用会卡住整个提取线程。做 §3 的流水前要把「短提交 / 代际读取」和「长推理」拆成两把锁或改成原子代际。
5. **内嵌图先全部解码写 JPEG，之后才按覆盖过滤**（`LocalExtractor.ts:863–909`）：被整图 / 表格 / 排除区覆盖而丢弃的图已付了编码与写盘。上限是 `image_ops` 的 7.2 ms/页里的一部分，与 §4.3 的 PNG 压缩级别同量级。
6. **计数修正**：有表的页是 27/156（17.3%），34/156 是「调用数 / 页数」含重试；本文 §1 用的 312 页 trace 得 54/312，一致。

**本文有、Codex 没提的：** 进程内首次预测多付 780 ms 可挪进 warm-up（§4.2）；PNG 压缩级别 8（§4.3）；把 TATR 换到 ORT 上以消掉 NCNN 这整条依赖（§2.1 (b)）。

**Codex 看了、否定的，与本文 §4.5 一致：** `RequireStaticInputShapes` / `EnableOnSubgraphs` 预期零收益或负收益；CPU+NE 已有反证；TATR 旋转与拆分的触发条件都有文本方向 / 数字列依据，不能直接去掉；fp16 禁用有失败依据，没有证据推翻。

## 6. 建议的顺序

1. `-DNCNN_SIMPLEOMP=ON` 重编 NCNN，本机量 TATR（§2.0）。一行改动，最大的确定收益。
2. 同图重试去重（§5.2）。纯 TS，十几行。
3. 页间流水（§3），先把提交侧锁拆开（§5.4）。
4. 有了 1 的数字再决定 MoltenVK 还是换 ORT（§2.1）。
5. 启动缓存与 warm-up 内首次预测（§4.1 §4.2）一起做，一次 API 版本升级。
6. PNG 压缩级别、mask 分支、前处理拷贝、内嵌图先过滤：各 ≤ 1–2%，顺手做，不单独立项。

每一步都用 `scripts/time-local-extraction.ts --rounds 2` 同 6 篇对照，同一时段交替跑，波动 ±15–30%，小于这个幅度的差别不作数；表结构与 regions 逐项比对，不能只看时间。

## 7. 实施结果（11-08，用户决定「保持全平台可用的前提下大力优化」后）

同 6 篇 PDF、两轮、第二轮作数，三次运行在同一小时内串行；`ocr:layout` 本身没改，三次 180 / 141 / 139 ms 的差别是机器负载（基线那次守护进程在跑），比较时看 TATR 与「页 − 叶子」。

| 热态，156 页 | 基线 | 1. NCNN SIMPLEOMP | 2. 加页间流水、锁拆分、缓存、预热、PNG |
| --- | --- | --- | --- |
| 每页 | 257.9 ms | 169.0 ms | **141.5 ms** |
| `ocr:tatr` 每次 / 折算每页 | 282 / 61.4 ms | 74 / 16.1 ms | 89 / 19.4 ms（与下一页版面并行，略慢） |
| 页 − 叶子（负数 = 与版面重叠的部分） | −2.4 ms | +0.5 ms | **−27.7 ms** |
| `ocr:image_ops` 每页 | 7.2 ms | 5.6 ms | 5.0 ms |
| 66 页论文（`ff31b22722fa`） | 17.2 s | 10.8 s | **9.6 s** |
| 进程里第一篇的 `ocr:warm_up` | 15.9 s | — | 13.4 s（首次建缓存）/ **2.8 s（命中）** |
| 第一页版面（含首次预测） | 953 ms | — | 175 ms（首次预测挪进 warm_up） |

6 篇的 region 数三次完全相同（49 / 57 / 60 / 137 / 258 / 644），TATR 调用数同为 34。

做了什么（按提交）：

1. **NCNN 用自带的 SIMPLEOMP 运行时编译**（`packages/docext/scripts/setup-deps.mjs`，macOS 与 Linux 的源码构建）。TATR 从单线程变 4 线程，每次 282 → 74 ms。同时 `download()` 加 `curl -f --retry`：GitHub 发布资产返回 504 时，之前会把错误页存成 zip。Windows 用官方预编译包，本来就带 OpenMP。
2. **旋转表的加边距重试从原页扩边后再旋转**（`LocalExtractor.ts`）；无论旋转与否，重试的像素与第一次相同时直接走 fallback，不再调用 TATR。
3. **页间流水**（`LocalExtractor.ts`）：第 N 页的版面检测返回后立即提交第 N+1 页，第 N 页的表格、裁图、组装与它并行；第 N+1 页的 MuPDF 提取在第 N 页版面推理期间做。任一时刻只有一个版面推理在飞，提交不会等模型锁。`ocr:layout` span 仍是推理的墙钟（在 promise 落定时结束，不在 await 时）。
4. **原生侧**（docext 0.4.2，API 仍为 v4，`initLayout` 多一个可选的 `cacheDir`）：
   - 版面与 TATR 各拆成「状态锁」（指针与代际，JS 线程提交时短暂持有）和「推理锁」（整次推理）：多篇论文在提取线程里交错时，一篇的提交不再卡在另一篇的推理后面；`release` / 重新 `init` 两把都拿，锁序固定为推理 → 状态。
   - CoreML 编译结果缓存在 `${DATA_DIR}/cache/layout-model/<模型文件 sha256 前 16 位>/ort-<ORT 版本>/`：ORT 不检测模型或运行时变化，所以目录名带两者。命中后冷启动 13.4 → 2.8 s。ORT 把每个分区的转换包（`Data/`）和编译结果（`compiled_model.mlmodelc`）都留在缓存里，而命中时只读后者（ORT 1.31 `model.mm:439`、`model_builder.cc:494`），加载成功后删掉 `Data/` 与 `tmp/`，770 MB → 441 MB。
   - `initLayout` 末尾用一张空白页跑一次推理，首次预测的 0.8 s 挪进 warm-up。
   - 版面前处理：`/255` 用 NCNN 的 SIMD `substract_mean_normalize` 原地做，ORT tensor 直接读 Mat 内存，少一份 7.68 MB 的拷贝。
   - PNG：stb 压缩级别 8 → 2、固定 Sub 过滤器；无损不变，文件大一些。
5. `scripts/time-local-extraction.ts` 的「ts assembly」行改名「页 − 叶子」，流水之后它是负数。

没做、以及为什么：

- **TATR 上 GPU**（§2.1）：多线程之后 TATR 只占每页 19 ms 且已藏在版面后面，MoltenVK 随包发或换到 ORT 的收益上限是 0，除非表页密集。换到 ORT 消掉 NCNN 整条依赖的理由仍在（构建更简单、Windows DML 也能跑），但那是依赖整理不是提速，另立项。
- **裁掉版面模型的 mask 分支**（§5.3）：要改模型文件并在四个平台回归，收益未量；版面 139 ms 里它最多几毫秒。
- **内嵌图先过滤再导出**（§5.5）：要把 `extractImages` 拆成两个原生调用，上限不到 5 ms/页。
- `DetectLayout` 提交时的 6.5 MB 像素拷贝：≤ 1 ms，换成持 Buffer 引用要管生命周期，不值。

跨平台：SIMPLEOMP 在 macOS / Linux 源码构建里打开，Windows 用预编译包不变；两把锁与预热三平台通用；`ModelCacheDirectory` 只在 CoreML ML Program 分支传入，DML / CPU 会话不受影响；PNG 设置是 stb 全局变量，三平台同样。四平台二进制经 `docext-publish` 工作流发布为 0.4.2（§8），发布前本机以 `packages/docext/native/build` 的本地构建运行（loader 优先它）。

## 8. 发布 0.4.2（11-08）

发布方式：打 `docext-v<版本>` 标签推送即触发 `.github/workflows/docext-publish.yml`；四个平台 job 各构建、冒烟、`npm publish` 自己的 `@citemine/docext-<platform>-<arch>`，全部成功后再发主包 `@citemine/docext`。npm 侧是 trusted publishing（OIDC），仓库不存 NPM_TOKEN。已发布的版本会被跳过，所以同一标签可以 `gh run rerun --failed` 或重打。darwin-x64 不用 Intel 跑机：在 arm64 的 macOS 跑机上 `arch -x86_64 cmake-js build --arch x64` 交叉编译，冒烟只能验 API 与加载、不能跑模型；四个 job 的排队时间都是 2–3 s，没有排队问题。

这次跑了四遍才过，三个互不相干的原因，都已改进工作流（`docext-publish.yml` / `docext-build.yml` / `package.yml`）：

| 次 | 失败 | 修法 |
| --- | --- | --- |
| 1 | `macos-14` 跑机 2026-11-02 退役，Mac job 调度不出来（"configuration not supported"）；同时 Linux job 下载 NCNN 源码遇 GitHub release CDN 504 | 三个工作流改 `macos-15`，job 级 `MACOSX_DEPLOYMENT_TARGET=14.0`，二进制仍是 `minos 14.0`，和 0.4.1 一样能在 macOS 14 上加载 |
| 2 | Linux job 下载 ORT 包又 504；`fail-fast` 顺带取消了另外三个健康的构建 | `setup-deps.mjs` 的 `download()` 用 `curl -f --retry 30 --retry-delay 20 --retry-max-time 600 --retry-all-errors`（最多等 10 分钟）；矩阵 `fail-fast: false` |
| 3 | 四个平台包都已发到 npm，随后「Upload build artifact」全部失败：仓库 Actions 制品存储配额满（62 个 30 天保留的 docext 构建，3.1 GB）；主包因此没发 | 上传步骤 `continue-on-error: true`，制品保留改 7 天（build 工作流同） |
| 4 | 成功（run 42472059504，dd1b7b2d） | — |

发布后核实（教训 #79）：从 npm 拉下 `@citemine/docext-darwin-arm64@0.4.2`，`otool` 看 `get_omp_num_threads` 跳转到 `_omp_get_num_threads`（SIMPLEOMP 真的链进去了），`LC_BUILD_VERSION minos 14.0`，二进制含 `compiled_model.mlmodelc` 字符串（缓存逻辑在），API v4。根目录 `package.json` / `yarn.lock` 升到 0.4.2（3f08481a）。

挂着：那 62 个旧制品没删（都是已发到 npm 或已被取代的构建产物），配额按 GitHub 说法 6–12 小时后重算，要清用 `gh api repos/{owner}/{repo}/actions/artifacts` 逐个删。

## 9. 11-09 补测：GPU 是否在用、隔夜后的冷启动

- **GPU 在用**：66 页论文（`ff31b22722fa`）两轮提取期间每 0.25 s 读 `ioreg` 的 IOAccelerator「Device Utilization %」。空闲基线 39–49%（桌面与其他应用），提取进行中稳定在 64–82%。版面会话是 CoreML ML Program、`MLComputeUnits=ALL`，由 CoreML 在 GPU / ANE / CPU 间分配；ANE 占用不经 IOAccelerator，无 sudo 量不到。TATR 仍是 NCNN CPU 多线程（§2.1）。
- **分区**：编译缓存里每个模型路径一份，各 17 个 `<n>_dynamic_mlprogram`，与 `layout.cpp` 注释的「1,215 个节点中 1,097 个在 CoreML、17 个分区」一致；其余约 118 个节点在 CPU 上，分区之间来回切换。这曾是版面 139 ms/页的首要怀疑对象，§10 逐节点量过后排除。两份缓存分别属于仓库 `resources/models/` 与 `dist/resources/models/` 下的同一模型：ORT 按模型路径分键，同一内容两条路径各编一次。
- **隔夜冷启动**：当天第一个进程 `ocr:warm_up` 10.3 s，缓存目录没有任何新写入（命中）；紧接着第二个进程 3.5 s。命中后的 2.8 s 只在系统级缓存热的时候成立，机器闲置一夜后首次约 10 s。原因未查（推测是 CoreML 的设备特化或磁盘页缓存）。

## 10. 11-09 逐节点测量：版面模型的时间花在哪

方法：Python `onnxruntime` 1.31.1（插件为 1.31.0）按 `layout.cpp` 的会话配置复现（ML Program、`MLComputeUnits=ALL`、三个 DynamicDimension 固定为 1、4 线程），喂 66 页论文 `ff31b22722fa` 前 10 页的真实渲染图，热身 2 次后计 30 次。开 ORT verbose 日志看分区、ORT profiling 看每个分区与 CPU 节点的耗时、CoreML `ProfileComputePlan` 看每个算子被分到哪个设备。复现的每页 137–156 ms，与插件的 139 ms 一致。脚本在会话 scratchpad，未入库。

**计算单元**（每页 p50，同一台 M5，多轮）：

| 设置 | 每页 |
| --- | --- |
| `ALL`（现行） | 137–156 ms |
| `CPUAndGPU` | 179–202 ms |
| `CPUAndNeuralEngine` | 280 ms |
| CoreML `CPUOnly` | 252 ms |
| ORT CPU EP | 301 ms |

**结论一：分区间的 CPU 往返不是瓶颈。** 17 个 CoreML 分区合计 146.5 ms/页，分区之间留在 ORT CPU 上的 106 个节点合计 7.2 ms/页（5%）。分区里 CoreML 自己又把 1,100 个算子中的 1,057 个放 GPU、43 个放 CPU（形状与索引运算），神经引擎一个算子也没分到：模型是 fp32 ML Program，神经引擎只跑 fp16。`ALL` 比 `CPUAndGPU` 稳定快 20–25%，而计算计划里看不到神经引擎参与，原因未查明。

**结论二：没用到的 mask 分支占 15–25%。** 模型第三个输出 `fetch_name_2`（每个查询一张 200×200 mask）插件从不请求，但 ORT 照样计算整条分支；它是最后一个 CoreML 分区，单独 15.8 ms/页。用 `onnx.utils.Extractor` 只保留 `fetch_name_0` / `fetch_name_1` 两个输出，删掉 47 个节点（与 Codex 在 §5.3 的计数一致），分区 17 → 16：

| | 现行模型 | 去掉 mask 分支 |
| --- | --- | --- |
| CoreML `ALL`，五轮交替 p50 | 137 / 143 / 138 / 151 / 156 ms | 111 / 313\* / 109 / 109 / 123 ms |
| CoreML 开 profiling 的 model_run 均值 | 154.1 ms | 131.1 ms |
| ORT CPU EP（Linux 的路径） | 301 ms | 300 ms |

\* 那一轮最小值 117 ms、中位 313 ms，是同时段机器负载，其余四轮都在 109–123 ms。

10 页、阈值 0.25 下的检测结果：类别与阅读顺序逐条相同，分数与坐标最大差 1.2e-7。CPU EP 上不快也不慢。DirectML（Windows）与 Intel Mac 的 ORT 1.22 NeuralNetwork 路径未测。

**结论三：GPU 低精度累加没用。** `AllowLowPrecisionAccumulationOnGPU=1` 单独与叠加 mask 裁剪都不改变耗时（139–148 ms / 106–114 ms），输出也与 fp32 完全相同，说明这条选项在本模型上没有生效或 GPU 上本就如此。

**落地（11-09，用户决定上线）**：`resources/models/pp_doclayoutv3.onnx` 换成裁剪后的文件（LFS oid `397a1df87c` → `2aa03aa594`，130.50 → 130.49 MB）。裁剪只删 `fetch_name_2` 输出、只有它用到的 47 个节点和 25 个初始值，不做形状推断或其他改写：保留下来的节点逐字节与原文件相同，输入、opset、IR 版本不变（10-22 改输入形状曾让 Intel Mac 的 fp16 路径出错，见 e885c541，所以这次刻意不碰任何其他东西）。做法：从保留的两个输出往回走，收集所需节点和初始值，删掉其余，`onnx.checker` 通过后保存。编译缓存按模型 sha256 命名，换文件后自动重建，代码不用改；插件从来不请求第三个输出，旧版插件也能用新文件。

验证：

| 路径 | 方法 | 结果 |
| --- | --- | --- |
| macOS arm64 CoreML ML Program | 插件跑 6 篇 156 页 | region 数与字数六篇全同 |
| 同上，耗时 | 插件交替 A/B 三对（2 篇 89 页，机器逐轮降频）；arXiv 1706.03762 15 页 | 版面 169→137、199→175、221→196 ms；137→105 ms |
| macOS / Linux CPU | 插件 `CITEMINE_FORCE_CPU=1`，2 篇 | region 与字数全同，耗时不变 |
| Intel Mac CoreML NeuralNetwork | 本机 Python ORT 1.22 默认选项（同一 EP 路径）；CI `macos-15-intel` 跑 npm 上的 0.4.2 插件 | 类别与顺序全同，坐标差 ≤ 0.25 px（800 画布，fp16 切分差异；同模型重跑差 0）；CI 311 个框全同，2625 → 2464 ms/页 |
| Windows | CI `windows-latest` 跑 0.4.2 插件 | 311 个框全同；跑机没有 GPU，DML 报 "No devices detected" 退回 CPU，**DirectML 路径仍未测**，要在有显卡的 Windows 机器上跑一次 |

临时 CI 分支 `ci/layout-model-check`（run 42573920946）验证后已删除。

同口径整体（§7 的 6 篇、两轮、第二轮作数，11-09 上线后）：每页墙钟 141.5 → **126.3 ms**（基线 257.9），`ocr:layout` 139 → 122 ms，66 页论文 9.6 → **8.4 s**（基线 17.2），region 数不变。比单篇 A/B 的降幅小，是因为跨天、机器状态不同；同时段交替对比以上表为准。
