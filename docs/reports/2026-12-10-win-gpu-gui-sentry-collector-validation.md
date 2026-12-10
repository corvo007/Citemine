# Windows GPU / 图形安装引导、Sentry C++ 符号化与 Collector 线上复核报告（2026-12-10）

本报告补齐 `docs/reports/2026-12-09-cloud-cross-platform-validation.md` §7 列出的全部三项实机与线上复核任务：
1. 独立 `citemine-collector` 线上 CPU 上限压测与每日预算 / R2 生命周期复核；
2. 发行包内 `docext.node` 真实 C++ 栈帧（非仅 `node` 进程帧）的线上 Sentry 符号化抽检（macOS arm64 + Windows x64 双平台）；
3. 云端 Windows Server 2022 + **NVIDIA A10-4Q（WDDM）** 实机 DirectML GPU 推理对照、NSIS 安装器图形界面实操截图，以及干净空库 5 步前端图形引导至空库主搜索页的全流程视觉验收。

全部临时云资源已于验收结束时当场释放并核验零残留（`cn-hangzhou` ECS `TotalCount: 0`、临时 VSwitch `vsw-bp1i7op66jiakayyowdvt` 已删除、临时 TCP 22 安全组规则已撤销、R2 压测对象已全部删除）。

---

## 1. 独立 `citemine-collector` 线上 CPU 上限与每日预算复核

### 1.1 线上解压 CPU 上限与防炸弹实测（`https://collect.citemine.app/runs`）

使用逼真 JSON 语料（gzip 压缩比 4.6–5.9×，贴近真实 DR 反馈文件）与 73.4 MB 压缩炸弹直打线上 `collect.citemine.app`，结果全部符合设计且**零 `1102` Worker CPU 超限错误**：

| 用例 | 原始 JSON 大小 | Gzip 体积 | HTTP 状态 | 端到端耗时 | 响应 / 结论 |
|---|---:|---:|---:|---:|---|
| A：常规快搜 run | 0.31 MB | 63.3 KB | **201** | 490 ms | 写入成功 |
| A 重试（幂等性） | 0.31 MB | 63.3 KB | **200** | 102 ms | `already stored`（`If-None-Match: *` 生效，不覆盖原对象） |
| B：最大真实 DR 反馈规模 | 15.73 MB | 3.44 MB | **201** | 1,191 ms | `DecompressionStream("gzip")` 顺利通过，未触及 CPU 上限 |
| C：近上限压力测试 | 39.85 MB | 6.71 MB | **201** | 3,105 ms | 逼近 8 MB 压缩 / 64 MB 解压上限仍稳定通过 |
| D：Gzip 炸弹（超 64 MB） | 73.40 MB | 71.4 KB | **413** | 863 ms | 精准返回 `too large once decompressed`，流式计数截断生效 |

（注：用例 A/B/C 写入的 3 个测试对象已通过 Cloudflare API 从 `citemine-runs` 桶立即删除。）

### 1.2 每日预算、R2 生命周期与成本边界复核

核查线上 Worker 配置与 R2 桶状态（账户 `268c45d40f5984ad79254d035a90ce2f`）：
- **线上限流与预算配置**：`INSTALL_LIMIT = 60/60s`、`IP_LIMIT = 300/60s`、`MAX_BYTES = 8 MB`、`MAX_RAW_BYTES = 64 MB`、`DAILY_MAX_FILES = 早期默认 20,000`、`DAILY_MAX_BYTES = 1 GB`（由单例 SQLite Durable Object `DailyBudget` 记账），`usage_model = standard`（未显式设 `limits.cpu_ms`）。
- **发现 1 项缺失配置**：`citemine-runs` R2 桶当前**仅存在默认规则 `Default Multipart Abort Rule`（7 天清理未完成分片）**，**尚未配置 `citemine-collector/README.md` 所述的 180 天对象自动删除生命周期规则**。
- **最坏情况费用边界**：
  - 写入次数：20,000 文件/天 = 60 万次 Class A 写入/月，在 R2 免费额度（100 万次/月）内；
  - 存储容量：若无生命周期规则或按 1 GB/天打满，180 天稳态上限 180 GB（超 10 GB 免费额度约 \$2.55/月）；若希望零用户/小规模阶段严格控制在 R2 10 GB 免费额度内，建议**补配 180 天（或 90 天）R2 对象删除规则**，并将 `DAILY_MAX_BYTES` 先收紧至 `200–300 MB`（单日仍可容纳数百次完整 DR 反馈）。

---

## 2. 发行包内 `docext.node` C++ 栈帧线上 Sentry 符号化抽检

使用 npm 正式包 `@citemine/docext@0.5.3`（与上传至 Sentry `corvo007/citemine` 的调试符号为同一次构建），在同步执行 `extractPage`（MuPDF C++ 渲染与字形提取）期间触发真实崩溃，直接经 `sentry-crash` 上报至线上 Sentry 并经 API 复查：

| 平台 | Sentry Event ID | Minidump 附件 | `docext.node` Debug ID & 状态 | 线上符号化还原结果 |
|---|---|---:|---|---|
| **macOS arm64** | `5de67d6fe56f441c1786658771c50c99` | **0** | `7bcc95bb-afa2-3c56-90c1-6c711b0fd05a`（**`found`**，`has_debug_info / has_sources / has_symbols / has_unwind_info` 全为 `true`） | 还原 **25 层 `docext.node` C++ / MuPDF 栈帧**，含 `checked_callback (native_validation.h:82)`、`owning (addon.cpp:55)`、`ExtractPage (pdf_page.cpp:225)`、`mupdf::guarded (mupdf_context.h:45)` 直至 `get_gid_bbox (font.c:1326)`，并附 **11 行内联源码上下文** |
| **Windows x64** | `580c4984a30f449125741034a347296c` | **0** | `48d475aa-b886-40dc-8cb6-679f472be9ec-2`（**`found`**，`has_debug_info / has_sources / has_symbols` 均为 `true`） | 经 `docext.pdb` 命中并还原工作线程内 `docext.node` 帧 `fz_paint_over_pixmap_with_mask`（同轮 `b54358bcf2c44b4413a2294ecaecdb47` 亦验证 `onnxruntime.dll` 与 `MSVCP140.dll` 符号化） |

结论：`corvo007/docext` 0.5.3 独立仓库发布流产出的预编译 `docext.node` 与上传至 Sentry 的 dSYM / PDB / sourcebundle 严格匹配，macOS 与 Windows 均可在零 minidump 前提下还原 C++ 函数名与源码行号。

---

## 3. Windows GPU（DirectML）实机测试

- **环境**：阿里云杭州 `ecs.vgn7i-vws-m4.xlarge`（4 vCPU / 30 GB RAM / **NVIDIA A10-4Q 4 GB vGPU**，Windows Server 2022 中文版 CP936，经 `grid_driver_install` 安装 NVIDIA GRID 475.14 驱动，重启后 `nvidia-smi` 确认 **`WDDM` 模式、`Disp.A = On`**、2560×1600 交互式桌面 Session 1）。
- **测试对象**：现场按 CI 流程构建的 `release-sea\citemine\node_modules\@citemine\docext`（0.5.3，ORT 1.31.1）+ 293.6 MB 完整本地模型 + 36 页真实论文 PDF。
- **`getSystemInfo()` 硬件与后端识别**：
  - `gpus`: `[{"name":"NVIDIA A10-4Q","vendor":"NVIDIA","vendorId":4318,"deviceId":8758,"type":"gpu"}]`
  - `layoutBackend`: **`"DML"`**（`layoutFallbackReason: null`）
  - `tableBackend`: **`"DML"`**（`tableFallbackReason: null`）
- **DirectML GPU vs 强制 CPU 推理对比（同 4 页，稳态取第 1–3 页均值）**：

| 模式 | 初始化耗时 | Page 0 | Page 1 | Page 2 | Page 3 | 稳态均值（P1–P3） | 检测框数（P0–P3） |
|---|---:|---:|---:|---:|---:|---:|---|
| **DirectML GPU (`forceCpu: false`)** | 9,850.6 ms | 264.8 ms | 255.3 ms | 257.2 ms | 251.4 ms | **254.6 ms/页** | 10, 3, 9, 11 |
| **强制 CPU (`forceCpu: true`, 4c AVX-512)** | 8,666.2 ms | 4,376.5 ms | 4,370.5 ms | 2,564.2 ms | 2,197.4 ms | **3,044.0 ms/页** | 10, 3, 9, 11 |

- **提速比**：DirectML GPU 相对 4 核 AVX-512 CPU 提速 **12.0×**，且检测框数完全一致；`discourse.int8.onnx` 会话同步加载通过。

---

## 4. Windows NSIS 安装器图形界面与干净空库 5 步前端引导实测

在干净环境（确认 `%LOCALAPPDATA%\CiteMine`、`%APPDATA%\CiteMine`、`%LOCALAPPDATA%\Programs\CiteMine`、`C:\Program Files\CiteMine` 均不存在）的交互式桌面 Session 1 中，现场打包 `CiteMine-0.1.0-win-x64.exe`（238.5 MB）并完成端到端图形界面操控与 13 张实机截图视觉审查：

1. **NSIS 安装向导（`01-nsis-page1.png` → `04-nsis-finish.png`）—— PASS**
   - 第 1 页「安装选项」：清晰呈现所有用户 / 仅当前用户单选，图标与中文排版无乱码；
   - 第 2 页「选定安装位置」：默认路径 `C:\Users\Administrator\AppData\Local\Programs\CiteMine`，提供「浏览(B)...」（验证 `allowToChangeInstallationDirectory: true`），显示所需空间 `756.3 MB`；
   - 第 3 页「正在安装」：进度条平滑推进，约 38 秒完成解压安装；
   - 第 4 页「正在完成 CiteMine 安装向导」：默认勾选「运行 CiteMine(R)」，点击「完成(F)」后 2 秒内自动拉起已安装的 `CiteMine.exe`。
2. **首次启动与干净空库 5 步图形引导（`05-app-autolaunch-step1.png` → `11b-main-empty-search-os.png`）—— PASS**
   - **启动过渡页**：原生 Windows 标题栏 + 中文化菜单栏（`文件 编辑 显示 窗口`）与暖米白过渡页（「正在启动 CiteMine... 首次启动需初始化本地组件，预计耗时约 30 秒。」）渲染正常；
   - **Step 1（欢迎与数据目录）**：5 步进度条清晰，正确展示 Windows 默认数据目录 `C:\Users\Administrator\AppData\Local\citemine\Data` 与「选择文件夹」按钮，无截断；
   - **Step 2（网络与连通性）**：全局出站代理开关与自动连通性探测（「探测中...」）布局完整；
   - **Step 3（配置研究引擎）**：呈现 SiliconFlow 一键配置与自定义服务（支持 LLM 与嵌入/重排分家），底部同步自动启动本地模型下载条（「正在下载本地 PDF 解析模型: 0 / 308 MB」）；自定义服务表单完整填写并保存推进至下一步（**细微视觉记录**：双栏布局下 `Embedding 模型` 输入框内较长模型名 `Qwen/Qwen3-VL-Embedding-8B` 末尾字母 `B` 轻微超出可见宽，可水平滚动，属轻微外观项）；
   - **Step 4（MCP）与 Step 5（Zotero）**：空机器未检测到客户端时折叠提示「显示未检测到的助手 (10)」，Zotero 双向连接检测与可选 Debug Bridge Token 表单排版整洁；
   - **空库主搜索页（`/search`）**：左侧导航栏、顶部搜索框与模式选择器、3 道药学/生物医学空库示例题（GLP-1 / PROTAC / mRNA-LNP）、Windows `Ctrl K` 快捷键徽标、右侧「证据将出现在这里」空态均清晰完整；且底部本地模型下载条已在国内无代理环境下自动回退 `hf-mirror.com` 并实时推进至 `13 / 308 MB`。
