# 统一推理运行时代码审查（2026-12-02）

> 状态：审查完成；用户 12-02 定修 §2 全部与 §3 除「运行期退 CPU」「CMake 增量补拷」外的各条，修复记录见 §5
> 范围：`feat/telemetry` 上 `40193a37..4a280d93` 的 50 个代码文件（不含 `docs/`、`website/`），即 `docs/plans/2026-12-01-unified-inference-runtime.md` 的实施：一份 ORT 1.31.1、TATR 从 NCNN 搬到 ORT、去掉 `onnxruntime-node`、native API v6、GPU 先试再退 CPU、多 Node 环境共用进程级 native 状态

## 1. 怎么审的

- 用 Codex CLI 0.171.0 派 GPT-6.2-Astra（`-s read-only`，推理强度 xhigh）三路并行：A 路 native C++，B 路构建 / 打包 / CI，C 路 TS 集成层。三份提示词共用一段要求：只报真实缺陷，给位置、触发条件与改法，不报风格、不建议写单测、不报计划里已写明的未做项
- 共报 31 条（A 13、B 8、C 10，A 与 C 有 3 条重合）。高、中两档逐条对照代码核实；涉及 Windows 依赖的一条拿 0.5.1 平台包的 PE 导入表（`objdump -p`）复核
- 审查员确认无问题的：x86 cpuid 先查 OSXSAVE 与 XCR0；宽高 ≥ 2 时缩放与 NCNN 20260113 的三通道定点实现逐项一致；TATR 前后处理与旧版一致；语篇模型输入 5,000 条 tokenizer 样例零差异；macOS `@rpath` / `@loader_path` 与 Linux `RUNPATH=$ORIGIN` 正确；三平台包内 ORT 文件与钉住的上游 tarball 逐字节相同；全仓无旧 API 残留，`tsc` 通过

## 2. 确定的缺陷（应用的真实路径上能触发）

| # | 问题 | 位置 | 触发条件 |
|---|---|---|---|
| 1 | 推理在跑时 ORT 可被卸载，进程崩溃 | `native/src/ort_runtime.cpp` `release_ort` | `RunWorker` 只持有 `Ort::Session`，不持有 Env 与库。语篇 worker 推理中被 `terminate()`（`DiscourseThread.ts`）且它是最后一个 ORT 用户时，`release_ort()` 删 Env、`dlclose`，之后在跑的 `Run()` 与 Session 析构调进已卸载的代码 |
| 2 | 模型加载失败后重试会崩溃 | `packages/docext/src/index.ts` `init` | 失败路径的 `dispose()` 注销了本环境，`runtimeAddon` 却留着；下次 `withRuntime()` 跳过 `initOnnxRuntime`，`session_options()` 构造 `Ort::SessionOptions` 时用的是已卸载库的 API 表（`open_session` 的「not loaded」检查在它之后） |
| 3 | 每篇抽取同步读文件并 SHA-256 两遍模型，约 376 MB | `src/Providers/OCR/LocalExtractor.ts` `warmUpLocalExtraction` | worker 的 `warmUp()` 与 `extractWithLocalDocling()` 各调一次，哈希在已缓存的 `init()` 之前；旧版只哈希版面模型，这次多了表格模型。函数注释写「每进程一次」与实际不符 |
| 4 | Windows VC++ 运行库待办清单少两个 DLL | 桌面版计划 §8.4 | 0.5.1 的 `onnxruntime.dll` 导入 `MSVCP140_1.dll`、`MSVCP140_ATOMIC_WAIT.dll`，计划只列 `MSVCP140` / `VCRUNTIME140` / `VCRUNTIME140_1` / `VCOMP140`。照计划做，干净 Windows 上仍加载失败 |
| 5 | 后端比对脚本测的不是产品的会话配置 | `scripts/compare-backends.mjs` | 脚本对所有后端固定三个动态维度，产品只对 CoreML 固定，所以计划 §5 里 DML / WebGPU / CPU 的「1992/1992」不是产品配置的结果；框匹配不是一对一，重复框不计差异 |
| 6 | 打包后的产物从没加载过 ORT | `scripts/stage-docext.mjs`、`scripts/smoke.mjs` | 暂存只调 `getApiVersion()`（ORT 延迟加载，不会打开库），SEA 与桌面冒烟不建会话；ORT 库在但打不开时 CI 仍全绿 |

## 3. 次要（边界情况与构建松动）

| 问题 | 位置 | 后果与多常见 |
|---|---|---|
| GPU 探测异常让 CPU 初始化也失败 | `ort_runtime.cpp` `open_preferring_gpu` | `gpu_provider()` 在判断 `wantGpu` 前、try 外执行；Linux 上 `std::filesystem::exists` 遇无权限路径抛错，`initTatr` 只接 `Ort::Exception`，本地抽取初始化失败，`CITEMINE_FORCE_CPU=1` 也救不了。少见 |
| 白名单漏 `VK_DRIVER_FILES`、`XDG_DATA_DIRS` | `src/Lib/Telemetry/Environment.ts` | 守护进程在原生层清掉它们，Vulkan loader 与预检都看不到非标准位置的驱动，退 CPU（A10 上版面约 166 → 450 ms/页）。`VK_DRIVER_FILES` 指向目录时预检只取最后一段匹配厂商名 |
| 宽或高为 1 的输入越界读 | `native/src/model_input.cpp` `axis_weights` | `s = srcSize - 2 = -1`；高为 1 时读缓冲区前一整行，可能跨未映射页段错误。NCNN 原样如此，几乎碰不到 |
| TATR 预热不查 NaN | `native/src/tatr.cpp` | 有限值检查只在真实推理路径；GPU 对 TATR 总出 NaN 时预热照过，之后每张表退到 PDF 文字几何重建，论文能入库但表格质量悄悄下降 |
| 遥测把 NPU 计入 `gpu_count` | `src/Lib/Telemetry/SystemInfo.ts` | Copilot+ PC 上多算一个；NPU 排第一时崩溃标签 `gpu` 是 NPU 名 |
| ORT npm 哈希缺失时跳过校验 | `packages/docext/scripts/setup-deps.mjs` | 下次升级只改版本号时，未校验的二进制进构建；NuGet 那条已会报错 |
| `|| true` 放过 Windows 缺件 | `.github/workflows/docext-build.yml` | 只影响该工作流上传的构件，正式发布走 `docext-publish.yml` 逐件严格复制 |
| 桌面冒烟不查 Electron 退出码 | `desktop/scripts/smoke.mjs` | 退出时崩溃会被掩盖（守护进程独立存活，后续断言照过） |
| vswhere 只要求 MSBuild | `setup-deps.mjs` | 12-02 `87c84e2c` 加 `-products *` 后，CircleCI 镜像里不带 C++ 编译器的 VS 2026 Build Tools 成了候选，`-latest` 会选中它（推断，未在 CircleCI 上跑） |
| CMake 增量构建不补拷 ORT 库 | `native/CMakeLists.txt` | 只影响本机开发；版本不符时 `initOnnxRuntime` 报清楚的错。**不修** |
| GPU 运行期失败不退 CPU | `layout.cpp` / `tatr.cpp` | 如 Windows TDR 后每次推理都失败。要给推理加状态，**不修**，等真遇到 |

## 4. 不处理

- 只有公开 API 能走到、应用走不到：同一 Session 上 DirectML 并发 `Run()`（应用的通用会话只用 CPU）；另一环境先调 MuPDF 抢走模型所有权；未初始化环境调 `getSystemInfo` 的竞态（修 #1 时一并让设备枚举持有运行时）；`Ort::Env` 创建失败后状态没回滚
- 只在换自定义模型时出现：字形模型不查输出 dtype；TATR 只核元素总数不核各轴；`runSession` 不查 TypedArray 种类
- Linux 桌面实际以 `--no-sandbox` 运行（Playwright 与 AppImage 的 AppRun 都会加），CI 却报沙箱通过：桌面壳原有问题，不属本次改动，AppRun 行为未核实，记入桌面版计划
- #5 重跑比对：要 Windows / Linux GPU 机，未排

## 5. 修复记录（12-02）

native 改动在仓库里，**要发 docext 0.5.2 才进应用**（根目录仍用 npm 的 0.5.1）；版本号与发布未做，待用户定。

| 条目 | 修法 | 验证 |
|---|---|---|
| §2 #1 | 新增 `OrtRuntime`（库句柄 + `Ort::Env`，析构时先删 Env 再关库）；每个会话是 `ModelSession { runtime, session }`，成员逆序析构，会话先于运行时释放。`RunWorker`、版面 / 表格 / 字形会话、宿主会话都持有它；`release_ort()` 只放掉进程的那份引用，在跑的推理与没关的会话撑着库直到结束。`initOnnxRuntime` 先用局部对象加载，成功才发布（顺带修了 §4 的 Env 创建失败不回滚）；仍被会话持有的运行时再 init 时复用，不加载第二份。`getSystemInfo` 的设备枚举全程持有运行时（顺带修了 §4 的竞态） | 宿主会话上排 3 个版面推理后立即 `dispose()`（最后一个用户）：修前 0.5.1 段错误（exit 139），修后 3/3 次都完成 |
| §2 #2 | `init()` 失败路径里 `dispose()` 后清空 `runtimeAddon` | `init({ modelDir: 不存在 })` 失败后 `createSession` + `runSession` 正常，再 `init` 成功（CoreML / CoreML） |
| §2 #3 | `warmUpLocalExtraction` 缓存整个 Promise，失败时清空以便重试；注释改为两份模型、每线程一次 | `yarn typecheck` |
| §2 #4 | 桌面版计划 §8.4 按 PE 导入表重列为五个 DLL（去掉已无的 `VCOMP140`，补 `MSVCP140_1`、`MSVCP140_ATOMIC_WAIT`） | 0.5.1 平台包 `objdump -p` |
| §2 #6 | `stage-docext.mjs` 暂存后在子进程里用暂存的 addon 打开暂存的 ORT 库、跑 `test/add.onnx` 断言 `[2,4,6]`。`build.mjs`、`build-sea.mjs`、`package.mjs` 都经这里 | 正常暂存通过；把 ORT 库换成假文件后暂存报「Failed to load ORT library」 |
| §3 GPU 探测 | `gpu_provider()` 挪进 `wantGpu` 分支的 try 内，探测失败记为 `fallbackReason` 走 CPU | 冒烟 |
| §3 Vulkan | 白名单加 `VK_DRIVER_FILES`、`VK_ADD_DRIVER_FILES`、`XDG_CONFIG_DIRS`、`XDG_DATA_DIRS`；清单搜索按 Khronos loader 规则：条目可为文件或目录，`VK_ADD_DRIVER_FILES` 追加，默认目录含 `XDG_CONFIG_*` / `XDG_DATA_*`，所有文件系统调用带 `error_code` | 仅 macOS 编译；Linux 未实测 |
| §3 1 像素 | 长度为 1 的轴权重 (1, 0)、两个邻点都取索引 0；宽高 ≥ 2 时与原实现逐字节相同 | 1×50、50×1、1×1 裁剪跑 TATR 正常 |
| §3 TATR NaN | 有限值检查挪进 `run_tatr()`，预热与真实推理共用 | 冒烟 |
| §3 NPU | `gpu_count` 与 `gpu` 标签只取 `type === "gpu"`，`gpus` 列表照旧全报 | `yarn typecheck` |
| §3 npm 哈希 | 缺 `ORT_NODE_SHA256[版本]` 时报错退出 | — |
| §3 `|| true` | 只在 win32 矩阵项复制两个 DLL，失败即失败 | 待 CI |
| §3 冒烟退出码 | 断言 Electron `code === 0 && signal === null`，退出后清掉 30 s 计时器 | 待 CI（三平台正常退出码是否为 0 未实测） |
| §3 vswhere | 要求 `Microsoft.VisualStudio.Component.VC.Tools.x86.x64`；手动回退也要求 `VC\Tools\MSVC` 存在；vswhere 失败时 warn 原因，不再空 catch | 待 Windows 构建 |

CI：`package`（run 46795503185）三平台从源码构建 docext 并通过全部冒烟，含暂存 ORT 推理检查与 Electron 退出码（71–259 ms 正常退出）；docext-build 与 0.5.2 dry run 为省分钟数取消。Windows 构件只复制两个 DLL 的那一行与 Linux 的 Vulkan 清单搜索未跑到；vswhere 只在没有 VS 2026 的 GitHub 镜像上过了。

剩：发 docext 0.5.2（GitHub Actions 当月额度用完，步骤见统一运行时计划 §7）；#5 重跑比对与 §8.4 VC++ DLL 打包仍未排。
