# 统一推理运行时：一份 ONNX Runtime，去掉 NCNN

状态：12-01 与用户讨论后定方向，未实施。用户定：Intel Mac 停发 docext 的 darwin-x64；Windows 先验证 1.31 再定（见 §4）。本文取代桌面版计划 §8.4 第 1 条「合并两份 ORT」（`2026-10-26-desktop-app-and-hosted-frontend.md`），那一条只留指针。

## 1. 为什么

进程里现在有三套推理运行时：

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

## 2. 目标形态

整个进程只加载一份 ORT：`onnxruntime-node` 包里那份（`bin/napi-v6/<平台>/<架构>/`）。docext 不再带 ORT、不再链 NCNN；版面、字形、TATR、语篇四个模型都在这一份 ORT 上，共用同一套后端选择。

`onnxruntime-node` 1.31.1 各平台可用的后端（12-01 用 `strings` 查 binding 认的后端名，macOS 上用字形模型实建会话核实）：

| 平台 | 后端 | 备注 |
|---|---|---|
| macOS arm64 | cpu、coreml、webgpu | 本机实测 coreml、webgpu 都能建会话；字形模型 33/34 节点落 CoreML |
| Windows x64 | cpu、dml、webgpu | 自带 DirectML.dll **1.15.4**（读文件版本），与 docext 现用的同版 |
| Linux x64 | cpu、webgpu、tensorrt | tensorrt 要用户自装 NVIDIA 库，不算；WebGPU（Dawn，Linux 上走 Vulkan）跨厂商，DETR 类模型上未测 |

## 3. 各平台版本

| 平台 | 现在 | 之后 |
|---|---|---|
| macOS arm64 | 1.31.0 | `onnxruntime-node` 的 1.31.1 |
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

**验证**：用 `onnxruntime-node` 1.31.1 的 DirectML 跑版面模型，与 CPU 逐框比对（教训 #71：先看节点覆盖率与分区数，再看 IoU，最后看毫秒）。可在中文 Windows 虚拟机或 CircleCI Windows 任务上跑；两处都没有真 GPU（DirectML 可能落到 WARP 软件实现），测得出对错、测不出速度，速度并入桌面版「真实 x64 Windows 对照」。

| 结果 | 做法 |
|---|---|
| 与 CPU 一致 | 三平台全用 `onnxruntime-node` 那份 |
| 确有融合回归 | 仍用 1.31，对版面会话禁用该融合（ORT 可按名字禁用图优化器），或 Windows 版面改走 WebGPU |
| DirectML 整体不行 | Windows 上版面与 TATR 走 WebGPU 或 CPU |

**比对脚本**：`scripts/compare-layout-backends.mjs`。只用 `onnxruntime-node` 跑版面模型（页面由 docext 的 MuPDF 渲染，不加载 docext 的 ORT），各后端吃同一份输入，与 CPU 逐框比 IoU。Windows 上：

```
git lfs pull
yarn install
node scripts/compare-layout-backends.mjs --ep dml --ep webgpu --pages 8 --out dml.json <几篇 PDF>
```

加 `--verbose` 看节点落在哪个后端。

**12-01 macOS arm64 实测**（`onnxruntime-node` 1.31.1，3 篇 PDF 共 12 页，CPU 基准 324 ms/页）：

| 后端 | 加载 | 首次推理 | ms/页 | 高置信度框 IoU ≥ 0.9 | 说明 |
|---|---|---|---|---|---|
| WebGPU（Metal） | 0.5 s | 1.4 s | **178** | **176/176**，分数差 0.0000 | 1,103/1,290 节点在 WebGPU，其余 187 个是 CPU 上的形状运算 |
| CoreML（`onnxruntime-node` 只能用旧的 NeuralNetwork 格式） | 3.5 s | 1.2 s | 555 | 138/176（0.7 下 176） | fp16 漂移，与 10-22 报告一致；docext 走 C API 用 ML Program，不受此限 |

WebGPU 在 Mac 上结果与 CPU 完全一致，速度与 docext 现在的 CoreML ML Program（10-22 报告 140–201 ms/页）相当，加载还快得多（CoreML 编译约 12 s）。如果它在 Windows 上同样可靠，**WebGPU 可能成为三个平台共用的 GPU 后端**，DirectML 与 CoreML 都不再需要。Windows 上 `--ep dml --ep webgpu` 一起跑。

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

三种结果都不再保留第二个 ORT 版本。验证后改正 `setup-deps.mjs:17` 的注释和 10-22 报告里的那句（第一原则 #20）。

## 5. 实施步骤

### 步骤 1：合并 ORT（macOS arm64 / Linux，不动 TATR）

**12-01 已在分支 `feat/unified-ort` 实施，macOS arm64 本机验证通过**（Linux、Windows 待 CI / 实机）：

- `docext.node` 不再链接 ORT（`otool -L` 无 libonnxruntime），`initLayout` `dlopen` / `LoadLibraryW` 后 `dlsym` / `GetProcAddress` 取 `OrtGetApiBase`；运行库低于头文件版本时报错并卸载。版本串从该 base 取。Windows 去掉 `/DELAYLOAD:onnxruntime.dll` 与 import lib。
- `resolveOrtDllPath` 指向 `onnxruntime-node/bin/napi-v6/<平台>/<架构>/`；`onnxruntime-node` 成为 peerDependency。
- `setup-deps.mjs` 只取 1.31.1 头文件（版本从 `yarn.lock` 读，NuGet 包 sha256 钉住），不再下载 DirectML / 1.22；`layout.cpp` 删去 1.22 的旧 CoreML 分支。
- 发布与打包：`stage-docext.mjs`、`docext-publish.yml`、`docext-build.yml`、CircleCI 不再拷 ORT；发布前检查 `docext.node` 不依赖 ORT；Sentry 调试文件改传 `onnxruntime-node` 那份库。docext-build / publish 去掉 darwin-x64 矩阵。CircleCI Linux 桌面任务改为从源码编 docext（0.5.0 预编译包仍链接自带 ORT，与新打包不兼容）。
- 验证（4 篇 23 页）：新旧两版版面框逐框完全一致（CoreML、CPU 各 532/532 @IoU 0.9，分数差 0），CoreML 118–131 ms/页、CPU 约 330 ms/页不变；docext 与 `onnxruntime-node`（语篇模型）同进程两种加载顺序都能跑，`vmmap` 只有一份 libonnxruntime，`docext.dispose()` 后 `onnxruntime-node` 照常；`dist/` 构建里的守护进程本地提取走 CoreML 成功（上传失败只因临时数据目录没配 Embedding）；SEA 包少 45 MB（749 → 704 MB）。
- 未做：SEA 的守护进程实跑（本机 Homebrew Node 没有 SEA fuse，换官方 Node 22 能构建，但其原生模块是按 Node 24 装的，需在 CI 上跑）；docext 版本号与 `NATIVE_API_VERSION` 未动，发版时一起定（0.5.1）。

原计划：

- **docext 改为运行时取符号，不再链接期依赖 ORT**。现状：macOS / Linux 的 `docext.node` 在链接期依赖 ORT（`otool -L` 显示 `@loader_path/libonnxruntime.dylib`，Linux 是 `NEEDED libonnxruntime.so`），`resolveOrtDllPath` 传进来的路径只是又 `dlopen` 一次；`Ort::InitApi()` 与 `Ort::GetVersionString()` 里的 `OrtGetApiBase()` 绑定的是链接的那份。只改路径会变成同进程两份 ORT 且仍用旧的那份。改法：`dlopen` 后 `dlsym("OrtGetApiBase")`，`Ort::InitApi(base->GetApi(ORT_API_VERSION))`，版本串也从该 base 取；CMake 去掉 macOS / Linux 的 ORT 链接。Windows 本来就是 `/DELAYLOAD` + `LoadLibraryW`，可同样改成 `GetProcAddress`，去掉 delay-load。
- **`resolveOrtDllPath`**（`packages/docext/src/loader.ts`）改为解析 `onnxruntime-node/bin/napi-v6/<平台>/<架构>/` 下的库：macOS `libonnxruntime.1.dylib`（`scripts/native-copy.mjs` 发布时只留这一份）、Linux `libonnxruntime.so.1`、Windows `onnxruntime.dll`（同目录有 DirectML.dll，现有 `SetDllDirectoryW` 照用）。`onnxruntime-node` 成为 docext 的 peerDependency。
- **头文件**：`setup-deps.mjs` 只取 ORT 头文件，版本从根目录 `package.json` 的 `onnxruntime-node` 读，不手写；docext 的头文件版本不能高于运行时（C API 只向后兼容）。NuGet 有 1.31.1（12-01 查过）。
- **发布**：`docext-publish.yml` 不再把 ORT 拷进平台包（:134–137、:188–194、:199–201），调试文件里也去掉 ORT。
- **共用 OrtEnv**：同一份库里 ORT 的环境是进程单例，docext 与 `onnxruntime-node` 谁先建谁定日志级别。线程数是会话级设置（`SetIntraOpNumThreads`），不受影响；要实测确认版面会话仍是 4 线程、语篇线程照常。
- **验证**：同 6 篇 PDF 两轮，版面框与合并前逐框一致、`ortVersion` 报 1.31.1、`otool -L` / `objdump -p` 不再有 ORT 依赖、进程里只映射一份 libonnxruntime（`vmmap` / `/proc/<pid>/maps`）；语篇标注跑一批；SEA 冒烟（`scripts/smoke.mjs`）。

### 步骤 2：TATR 搬到 ORT，去掉 NCNN

**12-01 可行性对比（进行中）**。模型：Kaggle `oscarlong/tatr-pubtables-finetune` 第 4 版输出的 `tatr_structure_800.onnx`（113 MB fp32，静态 `[1,3,800,800]`，`in0` → `out0` [1,125,7] / `out1` [1,125,4]）；同一版输出的 `model_merged.ncnn.bin` 与仓库现行权重 MD5 相同（`5e54ef59…`），所以就是线上模型的 ONNX 原件。第 5、6 版是 11-13 重训，只有 NCNN 文件。脚本 `scripts/compare-table-backends.mjs`：用版面模型找表、docext 跑 NCNN 作基准，ORT 吃同一裁图，逐类比 IoU 与行列数。

8 篇 PDF、20 张表，macOS arm64，`onnxruntime-node` 1.31.1：

| 模型 / 后端 | ms/表 | 行×列与 NCNN 相同 | 框 IoU ≥ 0.9 | 说明 |
|---|---|---|---|---|
| NCNN fp16（现行，CPU 4 线程） | 82–93 | — | — | 基准 |
| ORT fp32 CPU（4 线程） | 98 | 19/20 | 538/538 | |
| ORT fp32 CoreML（NeuralNetwork） | 53 | 19/20 | 536/538 | 加载 4.2 s |
| ORT fp32 WebGPU（Metal） | 51 | 19/20 | 538/538 | 加载 0.4 s |
| ORT INT8 动态量化（MatMul/Gemm）CPU / WebGPU | 99 / 91 | 16/20 / 18/20 | 292/538 / 283/538 | **不可用**，框回归明显漂移，也不更快 |

- 三个 fp32 后端唯一的差异都是同一张表（`8f545c28` 第 11 页第 2 张，NCNN 8×3 → ORT 8×4）：ORT 多出一个列框，概率 0.504，刚过 0.5 线。这是 NCNN 的 fp16 权重与 fp32 原件之差，不是后端之差；哪个更对要看原表。
- fp32 113 MB 比 NCNN fp16 的 55 MB 大 58 MB，与去掉一份 ORT（45 MB）、NCNN 与 Vulkan 静态库大致相抵。fp16 ONNX 正在试（keep_io_types，位置编码留 fp32）。

- 模型：用训练脚本导出的静态 ONNX（`[1,3,800,800]`，输出 `out0` logits [125,7]、`out1` boxes [125,4]）；fp32 113 MB，另试 INT8 动态量化（约 30 MB）。
- 可行性对比（独立脚本，不动主代码）：同 6 篇，对比现行 NCNN 4 线程（74 ms/表）与 ORT 的 CPU（fp32、INT8）、CoreML ML Program、WebGPU 四组。每组看节点覆盖率与分区数、逐表行列数与框 IoU、耗时。
- 主要风险是 fp16：TATR 在 NCNN Vulkan 上开 fp16 会把 125 个 query 全判为背景；CoreML GPU 默认 fp16，要测 `MLComputeUnits` 取值，不行就 CPU。INT8 要逐表比对坐标（DETR 框回归对量化敏感），上线前按教训 #87 全量比对。
- 通过后：`tatr.cpp` 改用 ORT 会话；`layout.cpp` 的前处理换掉 `ncnn::Mat::from_pixels_resize`（用 stb 或已有 `image_ops`）；`getCpuInfo` / `getGpuInfo` 里的 NCNN 调用另行实现或删去；`index.ts:94` 的初始化顺序注释、`setup-deps.mjs` 的 NCNN 段、`CMakeLists.txt` 的 NCNN 与 Vulkan 段、CI 里的 Vulkan SDK 一并删；模型目录 `tatr-structure/` 换文件，LFS 与 Hugging Face 上传清单同步。

### 步骤 3：Windows

按 §4 验证版面与 TATR 在 1.31 DirectML 上的对错，按结果定 Windows 的后端选项。

### 步骤 4：停发 Intel Mac

`docext-publish.yml` 去掉 darwin-x64 矩阵与 :304 的版本条目，`package.json` 的 optionalDependencies 去掉 `@citemine/docext-darwin-x64`，`setup-deps.mjs` 与 `layout.cpp:252` 去掉 1.22 / NeuralNetwork 分支。npm 上已发的 darwin-x64 旧版不撤。

## 6. 影响到的其他计划

- 桌面版 §8.4 第 1 条（合并 ORT）：并入本文。
- 开源发布 §8：docext 预编译包随 0.5.1 对齐、「不编原生库也能构建」的 CI 作业。本文会改 docext 的原生接口与依赖，0.5.1 的范围要和这里一起定。
- Linux 降 glibc 门槛：manylinux 构建去掉 NCNN 后只剩 MuPDF 要编；`onnxruntime-node` 1.31.1 的 `libonnxruntime.so.1` 最高要 GLIBC_2.28（12-01 用 `objdump -T` 查），低于 impit 的 2.34，不抬高门槛。
- 安装体积：去一份 ORT 与 NCNN，TATR 权重 56 MB（NCNN fp16）→ 113 MB（fp32）或约 30 MB（INT8）。

## 7. 下一步

步骤 1 在本机（macOS arm64）开始。
