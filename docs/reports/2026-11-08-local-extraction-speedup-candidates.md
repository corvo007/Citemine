# 本地提取原生模块还能提速的地方（11-08）

> 日期：2026-11-08
> 前置：`2026-11-08-local-extraction-stage-timings.md`（每页 258 ms：版面 70%、TATR 24%、其余 6%）、`2026-10-22-coreml-layout-performance.md`（版面模型在 CoreML 上已做的事）
> 结论：**版面推理本身（172 ms/页中位）在当前模型与后端下没有廉价的余量；最大的一处浪费在 TATR：macOS 发行版里它既没跑在 GPU 上，也没跑在多线程上（NCNN 编译时没带 OpenMP，`num_threads=4` 是空操作），262 ms/表是单线程 CPU 的数字。** 按收益排：修 TATR 后端（单线程 → 多线程或 GPU，折算每页省 30–50 ms）> 页间流水（再藏约 30 ms/页）> 同图重试去重（≤ 11 ms/页）> CoreML 启动缓存（每进程省约 7 s，不影响每页）> PNG 压缩级别、前处理拷贝（各约 1%）。
> 两位审阅者：Claude（§1–4）与 Codex（独立的只读审阅，原文 `2026-11-08-local-extraction-speedup-codex-review.md`，与本文的对照在 §5）。所有建议都未实施。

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
