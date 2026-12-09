# 统一推理运行时：一份 ONNX Runtime，去掉 NCNN

状态：**已合入 `main` 并归档**（`docs/plans/completed-archive.md`）：12-02 发布 `docext 0.5.1`，12-08 `feat/unified-ort` 合入 `main`，12-09 `docext 0.5.2` 拆出独立公开仓库 `corvo007/docext` 并发布三平台 npm 预编译包，主仓 `package.json` 已切至 `@citemine/docext@0.5.2`。macOS 本机与阿里云 Linux / Windows A10 实机验证通过，docext-build 与 docext-publish 在 GitHub 三平台全绿。用户定：Intel Mac 停发 docext 的 darwin-x64；去掉 `onnxruntime-node` 依赖，四个模型都走 docext；ORT 库取自 `onnxruntime-node` 的 npm 包（不是 NuGet，见 §2）；Linux 有 GPU 时默认试 WebGPU（12-02）。

## 1. 为什么

12-01 之前进程里有三套推理运行时：

| 运行时 | 跑什么 | 来源 |
|---|---|---|
| docext 自带的 ORT（macOS arm64 / Linux 1.31.0，Windows / Intel Mac 1.22.0） | 版面模型 PP-DocLayoutV3、字形 CNN | `setup-deps.mjs` 从 NuGet 取，随 `@citemine/docext-<平台>` 发 |
| `onnxruntime-node` 1.31.1 | 语篇分类器（只用 CPU，`Providers/Discourse/DiscourseInference.ts`） | npm |
| NCNN 20260113 | TATR 表格结构 | 静态链进 `docext.node`；macOS / Linux 从源码编（约 5 分钟），连带 Vulkan SDK、glslang 五个静态库 |

- **两份 ORT 重复**：安装包多一份 ORT（macOS 约 45 MB，Windows 约 34 MB 外加重复的 DirectML.dll 18 MB），同进程两份不同版本的 ORT 有符号冲突隐患。
- **NCNN 只剩一格**（第一原则 #18）：它当初的理由是「TATR 能在 Vulkan 上跑」，但 macOS 发行版从没加载上 Vulkan（没带 MoltenVK，`docs/reports/2026-11-08-local-extraction-speedup-candidates.md` §2.1），11-08 多线程修好后 TATR 每页约 19 ms、已藏在版面推理后面，GPU 收益上限接近 0（同文 §7）。NCNN 的代价却在每次构建上：源码编译、Vulkan SDK、正卡着的 manylinux 构建里最重的一块。
- **05 月没统一的两条理由都不成立了**（`2026-05-06-ocr-pipeline-upgrade-design.md` §3.3、`2026-05-06-ncnn-tatr-table-session-handoff.md`「DirectML 讨论」）：
  - TATR 在 DirectML 上失败于动态形状 Reshape；11-11 起 TATR 导出的是静态 `[1,3,800,800]` ONNX（`scripts/train_tatr_pubtables_v2_kaggle.py:345`），根因大概率已去掉，**未实测**。
  - Rust `ort` crate 加载 CUDA DLL 卡住；早已改为 C++ 直接调 ORT C API，不再相关。
  - 反方向（版面模型转 NCNN）仍是死路：RT-DETR 的 TopK 在 NCNN 没有实现。所以只能统一到 ORT。

## 2. 形态（12-01 实施）

整个进程只有一份 ORT 1.31.1，由 docext 加载；版面、表格、字形三个模型在 docext 里，语篇分类器经 docext 的会话接口（`createSession` / `runSession`）跑，`onnxruntime-node` 不再是依赖，NCNN 与 Vulkan SDK 都去掉了。

- **库从哪来**：头文件取 NuGet `Microsoft.ML.OnnxRuntime` 1.31.1；**库取 `onnxruntime-node` 1.31.1 的 npm 包**（`setup-deps.mjs` 下载 tgz、sha256 钉住、只解出本平台的文件，放进 `native/lib/onnxruntime/lib/`，CMake 构建后拷到 `docext.node` 旁，平台包带上）。不用 NuGet 的库：NuGet 的 Windows / Linux 版是纯 CPU 构建（`strings` 查：DirectML、WebGPU 各只有一处名字），而 npm 版 Windows 编进了 DirectML（109 处）、三平台都编进了 WebGPU；DirectML 的 NuGet 包只到 1.24.4。用户 12-01 选的这条。
- **各平台带的文件**：Windows `onnxruntime.dll` + `DirectML.dll`（1.15.4）+ `dxcompiler.dll`；macOS `libonnxruntime.1.dylib`；Linux `libonnxruntime.so.1`（只依赖 libc / libstdc++，最高 GLIBC_2.28，无 libvulkan）。
- **addon 结构**：`ort_runtime.cpp` 管库的加载（`dlopen` / `LoadLibraryW` 后按名字取 `OrtGetApiBase`，运行库低于头文件版本时报错）、进程唯一的 `Ort::Env`、每种后端的会话选项（CoreML ML Program 与编译缓存、DirectML 关内存模式与并行、WebGPU）、「要 GPU 时先试、不行退 CPU 并记原因」，以及给宿主用的会话导出。`layout.cpp`、`tatr.cpp`、`glyph_model.cpp` 只管各自模型的前后处理。原来用 NCNN 的三处都换掉了：版面与表格的缩放改为 `model_input.cpp`（照抄 NCNN `from_pixels_resize` 的定点双线性，结果逐字节相同）；CPU 特性改为 `cpu_info.cpp`（x86 cpuid、macOS sysctl、Linux hwcap）；GPU 列表改为 ORT 的 `GetHardwareDevices`。
- **多线程加载**：守护进程里抽取线程、语篇线程、主线程（崩溃上报）各自加载 addon（各是一个 Node 环境），native 状态是进程级的。抽取模型与 MuPDF 归调用 `initLayout` 的环境，别的环境退出不碰它们；宿主会话按环境记账、随环境释放；ORT 环境与库在最后一个用过它的环境退出后才释放。以前 `release_all` 不分环境，语篇线程若加载过 addon，退出时会把抽取线程的模型删掉。
- **表格模型文件**：`resources/models/tatr_structure.onnx`（58 MB，LFS），取代 `tatr-structure/model_merged.ncnn.{param,bin}`。来源：Kaggle `oscarlong/tatr-pubtables-finetune` 第 4 版的 `tatr_structure_800.onnx`（同版输出的 NCNN 权重与仓库现行 MD5 相同 `5e54ef59…`，即线上模型的原件），大于 1024 元素的权重改存 fp16、加 Cast 转回 fp32（计算仍是 fp32）。训练脚本 `scripts/train_tatr_pubtables_v2_kaggle.py` 改为直接导出这种文件，不再经 pnnx。
- **native API v6**（原 v5）：`initOnnxRuntime(libraryPath)`、`createSession` / `runSession` / `releaseSession` 新增；`initLayout(modelPath, useGpu, cacheDir?)`、`initTatr(modelPath, useGpu, cacheDir?)` 改签名；`getGpuInfo` 去掉；`getSystemInfo` 必有，`gpus` 改为 ORT 看到的设备，新增 `tableFallbackReason`。`InitOptions.cacheDir` 改为 `{ layout, table }`，表格模型的 CoreML 编译缓存在数据目录 `cache/table-model/<hash>/`。

## 3. 各平台版本

| 平台 | 现在 | 之后 |
|---|---|---|
| macOS arm64 | 1.31.0 | 1.31.1（npm 包里的库，见 §2） |
| Linux x64 | 1.31.0 | 同上 |
| Windows x64 | 1.22.0 DirectML（NuGet）+ DirectML.dll 1.15.4 | 同上，前提是 §4 验证通过 |
| Intel Mac | 1.22.0 | **停发**（用户 12-01 定） |

**Intel Mac 停发的依据**：应用本身就不支持 Intel Mac。SEA 只构建 `win32-x64 · darwin-arm64 · linux-x64`，因为 lancedb 不发 darwin-x64（`.github/workflows/package.yml:7-9`，12-01 查 0.26.2 的 optionalDependencies 确认）；`onnxruntime-node` 1.31.1 也没有 darwin/x64。docext 的 darwin-x64 包只服务一个装不起 CiteMine 的平台。lancedb 将来支持 Intel Mac 时，按那时的 ORT 另行评估。

## 4. Windows：「1.24 回归」的说法很可能记错了原因

`setup-deps.mjs:17` 写「ORT 1.24 DML 对 PP-DocLayoutV3 有 FusedMatMulActivation 回归，所以 Windows 停在 1.22」，这句后来被抄进 `docs/reports/2026-10-22-coreml-layout-performance.md:57` 与桌面版计划 §8.4。追到原始记录（`2026-05-06-ocr-pipeline-upgrade-design.md` §8.6.3 踩坑 6）：

1. 先试 NuGet 1.24.4，崩（`Exception(3) 80070057`）；
2. **降到 1.22.0，同样崩**；
3. 根因：NuGet 的 DirectML 包不带 `DirectML.dll`，ORT 加载了系统里不兼容的旧版；
4. 补上 `Microsoft.AI.DirectML` 1.15.4 的 `DirectML.dll` 后正常。

修好问题的是补 DirectML.dll，不是降到 1.22；1.24 在补齐 DirectML.dll 之后从没重测。「`Microsoft.ML.OnnxRuntime.DirectML` 只到 1.24.4」也不再是障碍：`onnxruntime-node` 的 `onnxruntime.dll` 自己编进了 DirectML 后端，不需要那个 NuGet 包。

**验证**：用 docext 带的 1.31.1（npm 包里的那份 DirectML 构建）跑版面与表格模型，与 CPU 逐框比对（教训 #71：先看节点覆盖率与分区数，再看 IoU，最后看毫秒）。可在中文 Windows 虚拟机或 CircleCI Windows 任务上跑；两处都没有真 GPU（DirectML 可能落到 WARP 软件实现），测得出对错、测不出速度，速度并入桌面版「真实 x64 Windows 对照」。

| 结果 | 做法 |
|---|---|
| 与 CPU 一致 | Windows 用 DirectML，不改 |
| 确有融合回归 | 仍用 1.31，对版面会话禁用该融合（ORT 可按名字禁用图优化器），或 Windows 版面改走 WebGPU |
| DirectML 整体不行 | Windows 上版面与 TATR 走 WebGPU 或 CPU |

**比对脚本**：`scripts/compare-backends.mjs`。用 docext 的会话接口（即发布的那份运行时）在每个后端上跑版面与表格两个模型，与 CPU 逐框比：版面比高置信度框，表格用 CPU 跑出的表格框裁图，比行列数与各类框的 IoU。Windows 上：

```
git switch feat/unified-ort && git lfs pull && yarn install
cd packages/docext && npm install --ignore-scripts --omit=optional --package-lock=false
node scripts/setup-deps.mjs && npx cmake-js build -d native -O native/build && node scripts/smoke-test.mjs && npx tsc
cd ../.. && node scripts/compare-backends.mjs --ep dml --ep webgpu --pages 8 --out win.json <几篇带表格的 PDF>
```

**12-01 macOS arm64 实测**（8 篇 PDF、86 页、20 张表；CPU 基准版面 381 ms/页、表格 121 ms/表）：

| 后端 | 加载两个模型 | 版面 ms/页 | 版面框 IoU ≥ 0.9 | 表格 ms/表 | 表格行×列相同 | 表格框 IoU ≥ 0.9 |
|---|---|---|---|---|---|---|
| CoreML（ML Program） | 35 s（首次编译；有缓存约 12 s） | **125** | 1992/1992 | **25** | 20/20 | 540/540 |
| WebGPU（Metal） | 0.5 s | 203 | 1992/1992 | 67 | 20/20 | 540/540 |

两个后端在 Mac 上都与 CPU 完全一致。Windows 上 `--ep dml --ep webgpu` 一起跑；DirectML 不行时 WebGPU 是同一份库里的现成替代。

**租用真 GPU 的 Windows（12-01 查价，按量、未含存储与流量，以官网为准）**：

| 类别 | 选项 | 价格 | 适合 |
|---|---|---|---|
| 云电脑（消费级显卡、Windows 10/11） | 青椒云 3060 / 4060Ti 计时机 | 3.1 / 3.4 元/时 | 真实用户环境下的速度与首装体验 |
| | ToDesk 4070 | 约 2.5 元/时（第三方转载，未核实；有 2025-10「疑似跑路」传闻） | |
| 国内云（数据中心卡、Windows Server） | 阿里云 gn6i T4 | 约 3.55 元/时，抢占式约 1.42 | DirectML 逐框对错 |
| | 腾讯云 GN7 T4 8 核 32G | 约 1.7 元/时（2024 年价，或已变） | |
| 海外云 | AWS g4dn.xlarge（T4，Windows） | 0.71 美元/时（美东） | 同上 |
| | AWS g4ad.xlarge（AMD Radeon Pro V520） | Linux 0.379 美元/时，Windows 约 0.56（按 vCPU 许可费估） | **AMD 显卡的 DirectML** |
| | Azure NV4ads V710 v5（1/6 张 AMD V710，Windows） | 0.517 美元/时（美东） | 同上 |
| CI | CircleCI `windows.gpu.nvidia.medium`（T4） | 500 credits/分 ≈ 18 美元/时 | **只在 Scale 套餐提供**，免费 / Performance 用不了 |

一次验证约 1–2 小时：用一台云电脑测速度与首装，再用一台 AMD 云机测厂商差异，合计约 10 元加 1 美元。Intel 核显云上租不到。

三种结果都不再保留第二个 ORT 版本。`setup-deps.mjs` 里那句注释已随 1.22 一起删掉；10-22 报告里那句验证后改正（第一原则 #20）。

## 5. 实施记录（12-01）

提交顺序：先把 docext 改为加载 `onnxruntime-node` 的库（中间态，`547917b0`），再按用户要求去掉 `onnxruntime-node`、TATR 搬到 ORT、去掉 NCNN（本节）。

**验证（macOS arm64，本机）**：

- 版面：4 篇 23 页，新旧版逐框完全一致（CoreML、CPU 各 532/532 @IoU 0.9，分数差 0）；CoreML 约 125–133 ms/页、CPU 约 330–380 ms/页（随机器负载）。
- 表格：8 篇 20 张表，与 NCNN 版比 19/20 张行列数相同、538/538 框 IoU ≥ 0.9；唯一不同的是 `8f545c28` 第 11 页第 2 张，ORT 多一个列框（概率 0.504，刚过线），是 NCNN fp16 权重与原件之差，CPU / CoreML / WebGPU 三个后端在这张上一致。CoreML 与 CPU 20/20、540/540 完全一致。`ocr:tatr` 从 74 ms 降到约 20 ms（CoreML），CPU 约 120 ms（NCNN 4 线程 74–130 ms，同机负载下）。
- 试过不用的：INT8 动态量化（框明显漂移：292/538，也不更快）；整图 fp16（`onnxconverter-common` 出的图加载失败，ORT 自带的转换能加载但 CPU 上 150 ms/表、537/538）。
- 语篇模型：3,000 句标签与 `onnxruntime-node` 版逐条相同、置信度差 0；同批 32 句 × 128 token 两边交替跑 3 轮，每批 814–1058 对 873–904 ms，持平。
- 同进程：抽取线程（版面 + 表格 + 字形）与语篇线程同时跑一篇 11 页 PDF 和 200 句，都完成，两线程都能正常停。
- 冒烟：`smoke-test.mjs` 新增加载 ORT 库并跑一个单节点模型（`test/add.onnx`，86 字节），非 ASCII 路径改为从中文目录加载 ORT 库与模型。
- 打包：`dist/` 与 SEA 都能构建，SEA 旁 `node_modules` 少 54 MB（299 → 245 MB，106 个包），整包 749 → 698 MB；SEA 目录里的 docext 能加载 ORT、跑版面与语篇会话。SEA 守护进程本身没在本机跑（Homebrew Node 没有 SEA fuse）。

**Linux 实测（12-01，阿里云东京 `ecs.sgn7i-vws-m8.4xlarge` 抢占式：16 vCPU、1/3 张 A10（A10-8Q）、Ubuntu 20.04、GCC 9、glibc 2.31）**：

- 从源码构建通过、`smoke-test.mjs` 全过。两处要改才编得过，都已提交：GCC 9 的 `__builtin_cpu_supports` 不认 `f16c` / `avxvnni`，`cpu_info.cpp` 改为直接读 cpuid；sentry-native 的 crashpad 在 Linux 上要 libcurl 头文件，CI 与 manylinux 脚本加装 `libcurl4-openssl-dev` / `libcurl-devel`（原来用 NCNN 时 glslang 等包顺带装上了，所以没暴露）。cmake 3.16 不认 `FetchContent` 的 `DOWNLOAD_EXTRACT_TIMESTAMP`，要 3.24+（CI 的 ubuntu-24.04 是 3.28，不受影响）。
- `docext.node` 在 Ubuntu 20.04 上编出来最高要 GLIBC_2.29（`log` / `pow` / `log2`），ORT 库 2.28；manylinux_2_28 构建照计划另做。
- `compare-backends.mjs`（同 8 篇 86 页、20 张表）：CPU 版面 453 ms/页、表格 123 ms/表。WebGPU 需要先装 GRID 驱动（470.256，云助手 `grid_driver_install` 插件）和 `libvulkan1`，之后 Dawn 走 Vulkan：版面 **166 ms/页、1992/1992**，表格 **60 ms/表、20/20、540/540**，与 CPU 完全一致。没装驱动时 WebGPU 报「No supported adapters」，会话创建失败，退 CPU 即可。
- **12-02 改为 Linux 默认试 WebGPU**（用户定，`7d97dde1`），三层兜底：
  1. 只在 ORT 列出 NVIDIA / AMD / Intel 的 GPU 时才试（`GetHardwareDevices` 按 PCI 列；阿里云无 GPU 机只有虚拟显卡 Cirrus 0x1013，Mesa 的软件 Vulkan 不算设备），无 GPU 的机器不付任何代价。12-02 再加一条：该厂商自己的 Vulkan 驱动清单也要在（`VK_DRIVER_FILES` / `VK_ICD_FILENAMES` 指定的，否则 `/etc/vulkan/icd.d`、`/usr/share/vulkan/icd.d` 等目录里的 `nvidia*` / `nouveau*`、`radeon*` / `amd*`、`intel*`），只有 llvmpipe（`lvp_icd`）时直接用 CPU，省掉下面第 3 层在「有卡没驱动」机器上约 20 s 的启动代价；第 3 层保留，兜「驱动清单在但驱动坏了」。
  2. GPU 会话建好后先跑一次空白输入，抛错就关掉、用 CPU，并记原因（`8c266953`；Windows WebGPU 那种「会话能建、推理报错」也接住，同时保护 Windows 的 DirectML）。
  3. WebGPU 再跑一次（着色器已编译）与 CPU 比时间，慢就用 CPU：有 GPU 但没装它的 Vulkan 驱动时，Dawn 会拿到 Mesa 的 llvmpipe（软件实现），结果对、但比 CPU 慢 12–16 倍。
- 实测（阿里云东京，12-02）：A10 + GRID 驱动 → 版面与表格都在 WebGPU，版面 231–243 ms/页（同机 CPU 约 500）；同机只留 lavapipe（Ubuntu 20.04 的 Mesa 21）→ Dawn 拒绝该适配器，退 CPU；同机无 Vulkan ICD → 退 CPU；Ubuntu 24.04（Mesa 25，Dawn 接受 llvmpipe）→ 第 3 层生效，版面 6,445 对 542 ms、表格 1,694 对 130 ms，退 CPU，代价是初始化多 20 s 左右（只在「有 GPU 没驱动」这种机器上）；8 核 `ecs.g8a.2xlarge`（无 GPU，Ubuntu 24.04 + Mesa）→ 第 1 层直接走 CPU。另在该机上手动跑 WebGPU（llvmpipe）验了对错：72/72、85/85，版面 8,285 ms/页、表格 3,039 ms/表，即软件实现确实不能用。
- 没测的：Intel / AMD 消费级显卡（阿里云东京没有这类实例，AMD 的 ga1 在已查的 9 个地域都无货）。第 2、3 层对它们同样成立，驱动不对时最坏是退 CPU。

**Windows 实测（12-01，同规格 `ecs.sgn7i-vws-m8.4xlarge` 抢占式，Windows Server 2022、GRID 475.14（A10-8Q）、只装 VS 2022 Build Tools）**：

- 干净机器上从源码构建要改两处，都已提交：`setup-deps.mjs` 找不到单独安装的 Build Tools 的 MSBuild（vswhere 少 `-products *`，回退路径按 `17/` 而 VS 2022 装在 `2022/`）；MuPDF 1.27 的工程写死 v142 工具集，只有 v143 时 MSBuild 报 MSB8020，改为没有 v142 就用 MSBuild 带的最新工具集（CircleCI 镜像两个都有，所以没暴露过）。
- `smoke-test.mjs` 一开始在最后删临时目录时报 EBUSY：只读 PDF、没加载模型的线程 `dispose()` 不关 MuPDF 的文档（抽取模型与 MuPDF 归调用 `initLayout` 的线程），Windows 删不掉打开着的文件。改为归第一个加载模型或打开文档的线程，已提交。之后冒烟全过，改名的 node.exe（模拟 SEA）也全过。
- `compare-backends.mjs`（同 8 篇 86 页、20 张表），CPU 版面 469 ms/页、表格 130 ms/表：
  - **DirectML（1.31.1，即 §4 要验的）：版面 100 ms/页、1992/1992；表格 44 ms/表、20/20、540/540，与 CPU 完全一致。** 「1.24 起 DirectML 回归」在 1.31.1 上不存在，§4 的推断成立；Windows 默认后端保持 DirectML。
  - WebGPU：版面模型推理失败（`GatherND.2 invalid index 797`），Windows 上不能用作版面后端。
- 默认路径（`init()` 不加参数）：版面与表格都落在 DML，没有回退原因；`getSystemInfo` 报 GPU「NVIDIA A10-8Q」、AVX-512 等 CPU 特性；一篇 33 页 PDF 走完版面 + 表格后 `dispose()` 正常。

**顺带修的**：`extractImages` 在只有 alpha 的图像遮罩上让进程崩溃（MuPDF 1.27 `fast_gray_to_rgb` 越界读，`5f8866da` 第 2 页可复现，0.4.2 与本分支改动前同样崩），改为跳过没有颜色空间的像素图。

**发布（12-02）**：

- 本地先用 act 在阿里云 Linux 机上跑了 `docext-build`（Linux 任务各步都过，只有 upload-artifact 因不在 GitHub 而失败）、`docext-publish` dry run（Linux 平台包内容正确：`docext.node`、`libonnxruntime.so.1`、`crashpad_handler`，50.5 MB）、`package`（到 SEA 冒烟都过）。
- GitHub：`docext-build` 三平台过（Windows 一次因 GitHub 下载 sentry-native 返回 618 失败，重跑过）；`docext-publish` dry run 三平台过；正式发布 run 46696028045 三平台 + 主包全过。npm 上 `@citemine/docext@0.5.1`（optionalDependencies 三个平台包）、`docext-darwin-arm64` 89 MB、`docext-linux-x64` 94 MB、`docext-win32-x64` 111 MB（解包）。macOS 上从 npm 全新安装后 `init()`、版面、会话都跑通（CoreML）。
- `package` 工作流（SEA + 桌面安装包 + 两种冒烟）12-02 **首次三平台全绿**（run 46711631748）。桌面冒烟自 10-28 加入以来在 GitHub 上没有成功过，修的都是测试与 CI，不是应用：
  - 窗口先显示 data: 起始页（也含「CiteMine」），测试没等服务页就查 `/health`；macOS 在 Dock 重开后同样要等服务页（`442c9c78`、`f839ec50`）。
  - Linux：Ubuntu 24.04 限制非特权用户命名空间，Chromium 退回 setuid 沙箱，解包出的 `chrome-sandbox` 不是 root 4755，第二个实例被 SIGTRAP 终止；CI 在冒烟前 `chown root` + `chmod 4755`（装好的 AppImage 自己处理）。
  - 退出 Electron：Playwright 的 `close()` 要等它的管道关闭，而壳启动的守护进程继承了这些管道，`close()` 直到守护进程空闲超时退出才返回（Linux 27 s），之后已无守护进程可查；改为在壳里 `app.quit()` 并等 Electron 进程本身退出（macOS 132 ms）。另给 `close()` 加 30 s 上限、冒烟步骤 15 分钟超时，免得一次卡住占满一小时。
  - SEA 冒烟失败时打出守护进程日志（Windows 有一次只报「Unable to start the CiteMine service」，前后两次同步骤都过，像偶发）。

**发布（12-02）**：

- 本地先用 act 在阿里云 Linux 机上跑了 `docext-build`（Linux 任务各步都过，只有 upload-artifact 因不在 GitHub 而失败）、`docext-publish` dry run（Linux 平台包内容正确：`docext.node`、`libonnxruntime.so.1`、`crashpad_handler`，50.5 MB）、`package`（到 SEA 冒烟都过）。
- GitHub：`docext-build` 三平台过（Windows 一次因 GitHub 下载 sentry-native 返回 618 失败，重跑过）；`docext-publish` dry run 三平台过；正式发布 run 46696028045 三平台 + 主包全过。npm 上 `@citemine/docext@0.5.1`（optionalDependencies 三个平台包）、`docext-darwin-arm64` 89 MB、`docext-linux-x64` 94 MB、`docext-win32-x64` 111 MB（解包）。macOS 上从 npm 全新安装后 `init()`、版面、会话都跑通（CoreML）。
- `package` 工作流（SEA + 桌面安装包 + 两种冒烟）12-02 **首次三平台全绿**（run 46711631748）。桌面冒烟自 10-28 加入以来在 GitHub 上没有成功过，修的都是测试与 CI，不是应用：
  - 窗口先显示 data: 起始页（也含「CiteMine」），测试没等服务页就查 `/health`；macOS 在 Dock 重开后同样要等服务页（`442c9c78`、`f839ec50`）。
  - Linux：Ubuntu 24.04 限制非特权用户命名空间，Chromium 退回 setuid 沙箱，解包出的 `chrome-sandbox` 不是 root 4755，第二个实例被 SIGTRAP 终止；CI 在冒烟前 `chown root` + `chmod 4755`（装好的 AppImage 自己处理）。
  - 退出 Electron：Playwright 的 `close()` 要等它的管道关闭，而壳启动的守护进程继承了这些管道，`close()` 直到守护进程空闲超时退出才返回（Linux 27 s），之后已无守护进程可查；改为在壳里 `app.quit()` 并等 Electron 进程本身退出（macOS 132 ms）。另给 `close()` 加 30 s 上限、冒烟步骤 15 分钟超时，免得一次卡住占满一小时。
  - SEA 冒烟失败时打出守护进程日志（Windows 有一次只报「Unable to start the CiteMine service」，前后两次同步骤都过，像偶发）。

**未做 / 待验证**：

- manylinux_2_28 构建脚本还没跑。
- Intel / AMD 消费级显卡上的 Linux WebGPU 与 Windows DirectML。

## 6. 影响到的其他计划

- 桌面版 §8.4 第 1 条（合并 ORT）：并入本文。
- 开源发布 §8：docext 预编译包随 0.5.1 对齐、「不编原生库也能构建」的 CI 作业。本文会改 docext 的原生接口与依赖，0.5.1 的范围要和这里一起定。
- Linux 降 glibc 门槛：manylinux 构建去掉 NCNN 后只剩 MuPDF 要编；带的 `libonnxruntime.so.1` 最高要 GLIBC_2.28（12-01 用 `objdump -T` 查），低于 impit 的 2.34，不抬高门槛。
- 安装体积：SEA 整包 749 → 698 MB（macOS）；TATR 权重 55 MB（NCNN）→ 58 MB（ONNX，fp16 存）。
- Docker 镜像：不再装 libvulkan1、libgomp1。
- 公开文档：README 与网站「本地加速」表里 Linux 改为「WebGPU（需显卡的 Vulkan 驱动）或 CPU」，致谢里去掉 ncnn。

## 7. 下一步

GitHub 上 `docext-build`、`docext-publish`、`package` 三平台全绿。用户 12-02 定：`feat/unified-ort` 快进合入 `feat/telemetry`，之后在遥测分支上继续调整遥测；暂不合并 main，等遥测定了再一起合。

**待办：发 docext 0.5.2（12-02 记入，GitHub Actions 当月额度用完，等额度重置或仓库公开后再做）。** 内容是 GPT-6.2-Astra 审查后的 native 修复（`docs/reports/2026-12-02-unified-ort-review.md` §5）：会话与在跑的推理持有 ORT（0.5.1 上最后一个用户 `dispose()` 时段错误）、GPU 探测失败退 CPU、Vulkan 清单按 loader 规则搜索、1 像素输入越界读、TATR 预热查 NaN、`init()` 失败后可重试。已在 `package` 工作流（run 46795503185）三平台从源码构建并通过全部冒烟；docext-build 与 docext-publish dry run 为省分钟数取消，未跑。步骤：

1. `docext-publish` 以 `version=0.5.2`、`dry_run=false` 跑一次（三平台各编一遍，macOS 约 10 分钟按 10 倍计；npm 版本号发布后不能重用）。不再单跑 dry run：正式发布本身逐件复制平台包，缺件即失败。
2. 根目录 `package.json` 改 `@citemine/docext` 0.5.2，`yarn install` 更新 lockfile 后提交。
3. 本机全新安装 0.5.2 后跑 `node scripts/test-docext-lifecycle.mjs`（默认测 `node_modules` 里装的版本）：宿主会话上排 3 个版面推理后立即 `dispose()`、`init()` 失败后重试、1 像素裁剪。12-02 本地构建全过，npm 0.5.1 在第一项段错误（exit 139）。

**12-02 本机端到端实测**（`scripts/time-local-extraction.ts --rounds 2`，11-09 同 6 篇 156 页，第二轮作数，npm 0.5.1，负载 2.3–3.4）：每页墙钟 124 ms（11-09 为 125），`ocr:layout` 124 ms/页（121），`ocr:tatr` 每次 41 ms（92），66 页论文 8.3 s（8.4）。版面本来就在 ORT CoreML 上，整页仍由它决定；TATR 快一倍多，但已藏在下一页版面推理后面（「页 − 叶子」−20 ms/页），只在表格密集的文档上体现。TATR 调用数 33 对 11-09 的 68：此后表格代码改过数次，调用数与 region 数不可比，每次耗时可比。
