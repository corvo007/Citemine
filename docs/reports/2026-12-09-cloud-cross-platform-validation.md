# 云端三平台与国内网络实机验收报告（2026-12-09）

本次验收在三台阿里云按量抢占式实例上集中完成了此前缺乏实机环境的项目：Linux `manylinux_2_28`、干净 Windows（无预装 VC++ Redist、中文系统代码页 CP936）、国内无代理通达度与模型下载、空库首次在线快搜与深度研究、异常触发与脱敏、以及真实线上三方遥测（Cloudflare R2、Mixpanel、Sentry）贯通验证。实测暴露的 4 项问题均已在原实机闭环修复并复测通过，三台实例验收完毕后已全部强制释放（东京与杭州地域均核验 `TotalCount: 0`）。

## 1. 测试环境

| 节点 | 地域 | 系统与运行特征 | 主要覆盖范围 |
|---|---|---|---|
| **Tokyo A** | `ap-northeast-1` | Ubuntu 22.04.5 LTS（x64、4C8G、glibc 2.35） | SEA / AppImage 打包、`docext 0.5.3` 提取、海外模型下载、非 root 沙箱、MCP CLI、远程部署鉴权、空库 DR、异常与脱敏、Linux 原生崩溃 |
| **Tokyo B** | `ap-northeast-1` | 干净 Windows Server 2022 中文版（x64、4C8G、CP936、**`System32` 无任何 VC++ CRT DLL**、仅便携 Node 22.21.1） | 零 VC++ Redist 自包含 SEA 打包与冒烟、海外模型下载、中文 CP936 路径 `docext` 与 `discourse`、Windows MCP CLI、Windows 原生崩溃（`sentry-crash.exe` + `sentry-wer.dll`） |
| **Hangzhou C** | `cn-hangzhou` | Ubuntu 22.04.5 LTS（x64、2C4G、**国内无代理直连**） | 国内端点通达度基准、国内模型下载自动回退 `hf-mirror.com`、国内空库首次在线快搜、真实线上 R2 / Mixpanel / Sentry 贯通与 `?ip=1` 地理反查 |

## 2. 国内无代理通达度基准（Hangzhou C，每项 10 次、10 s 超时）

| 目标端点 | 成功率 | 平均 TLS | 平均总耗时 | 实测结论 |
|---|---:|---:|---:|---|
| **`collect.citemine.app`**（CF 自定义域名，已绑定 `citemine-collector`） | **10/10** | 1069 ms | 1412 ms | `POST gzip` 直达 Worker，国内可用 |
| `citemine-collector.oscarlong.workers.dev` | **0/10** | — | 超时 | DNS 污染（`104.244.43.57`），国内不可用 |
| `o*.ingest.us.sentry.io` / `sentry.io` | **10/10** | 567 ms | 1021 ms | 美区直连可用且快于欧区 |
| `o*.ingest.de.sentry.io` / `de.sentry.io` | **10/10** | 1255 ms | 2121 ms | 欧区直连可用 |
| `api.mixpanel.com` / `api-eu.mixpanel.com` | **10/10** | 877 ms | 1566 ms | 美/欧区均直连可用（`HTTP 200`） |
| `huggingface.co` | **0/10** | — | 超时 | 国内完全黑洞不可达 |
| `hf-mirror.com` | **10/10** | 413 ms | 841 ms | API 可达，但实测模型 LFS 下载速率仅 **~95 KB/s**（整套 293.6 MB 约需 50 分钟） |

## 3. 跨平台功能与打包验证结果

| 验证项 | Tokyo A（Ubuntu 22.04） | Tokyo B（干净 Win Server 2022，CP936，零 VC++ Redist） | Hangzhou C（国内无代理） |
|---|---|---|---|
| SEA 打包 + `smoke.mjs`（CLI + `/health` + MCP 21 工具） | **PASS**（`tar.gz` 202 MB；AppImage 325 MB） | **修复后 PASS**（`zip` 160 MB；严格干净 `PATH` 下零 VC++ Redist 全通过） | 后端 bundle 构建 **PASS**（2.5 s） |
| `docext 0.5.3` 本地抽取与 ORT 1.31.1 | **PASS**（`manylinux_2_28`、API v6、42 页 PDF 首页抽取正常） | **PASS**（无 GPU 时 DirectML 优雅回退 CPU；中文路径 `C:\w\中文测试路径\数据\models` + `论文.pdf` 完整通过：42 页、28 行、8 版面框、`discourse.int8.onnx` 会话加载成功） | `docext 0.5.3` staging 自检 **PASS** |
| 本地模型首次按需下载（293.6 MB） | **PASS**（直连 HF **61.3 s**） | **PASS**（直连 HF **75.7 s**；中文路径二次下载 **52.4 s**） | 修复后 **10.1 s** 自动切 `hf-mirror.com`、**12.1 s** 收到首包；LFS 带宽约 95 KB/s |
| 一键配置 MCP（`citemine mcp install/uninstall claude-code`） | **PASS**（含备份还原） | **PASS**（含备份还原） | — |
| Linux 非 root 沙箱与远程部署鉴权 | **PASS**（`unprivileged_userns_clone=1`、`unshare -Ur` OK；`0.0.0.0` + `CITEMINE_AUTH_TOKEN`：无/错 token 401、Bearer 通过、`/health authRequired:true`） | — | — |
| 原生崩溃本地栈回溯（`sentry-crash`，无 minidump） | **PASS**（mock Sentry 收到 `14,692 B` envelope，`hasStack: true`、`hasMinidump: false`） | **PASS**（mock Sentry 收到 `26,027 B` envelope，`hasStack: true`、`hasMinidump: false`；中文路径 `sentry-db` 初始化 `true`） | 见 §6 真实线上 Sentry 验证 |

## 4. 空库首次快搜 / DR 与异常触发验证

1. **空库首次在线快搜（Hangzhou C，国内无代理 + SiliconFlow）—— PASS**
   - 提问：`"What are the main mechanisms of ferroptosis in cancer therapy?"`（`searchMode: "online"`）。
   - 从空库自动入库 **13 篇**（5 篇 Nature HTML 全文 + 8 篇元数据），写入 227 向量，FTS+ANN 156 ms，重排 102 段（最高 0.997、中位 0.996），首条证据 **58.9 s**，输出 **41 段证据与 5,404 字流式回答**（总耗时 173 s，其中 `answering` 114 s）；Mixpanel `query_completed` 完整记录 11 阶段有序 `stage_trace`。
   - 观察：国内节点直连 Europe PMC 全量 `TIMEOUT:8`（8/8），但 Nature HTML 抓取正常兜底（5/13）。
2. **空库首次 Deep Research（Tokyo A，SiliconFlow）—— PASS（研究者阶段按需取消）**
   - 提问：`"Compare the mechanisms and clinical progress of KRAS G12C inhibitors (sotorasib and adagrasib) in NSCLC"`。
   - Coordinator 4 步（9 次工具调用，91 → 40 篇，132.3 s，约 \$0.0131）后并发拉起全部 7 名研究者（`agent-r1-1` ~ `agent-r1-7`），空库完成入库 **34 篇**文献；调用 `POST /api/queries/:id/cancel` 在 **11 ms** 内干净取消（`status: cancelled`）。
3. **4 类异常触发与脱敏校验（Tokyo A SEA，debug 遥测）—— 全部符合设计**
   - **损坏 PDF 上传**：进程不崩溃，SSE 返回 `upload_result`（`failed: 1`、`MuPDF error: no objects found`）；Mixpanel `papers_ingested` 记 `error_kind: "parse_error"`、`sentry_event_id: null`，不向 Sentry 刷噪音。
   - **客户端 404 / 422 噪音**：`api_requests` 准确计入 `client_errors: 1`、`errors: 0`，0 条 Sentry 上报。
   - **无效上游 API Key（401）**：SSE 精准透出 `[QuickSearch/planning] [LLM · SiliconFlow · deepseek-ai/DeepSeek-V4.1-Flash] 401 status code (no body)`（`code: AUTH_ERROR`）；Mixpanel `query_completed` 记 `stage_trace: ["planning:error:246"]`；全日志 0 处泄露原始 key。
   - **主动反馈携带敏感 token**：`POST /api/feedback` 返回 `200`，生成 gzip 反馈包且主日志未泄露明文 key。

## 5. 实机暴露并当场闭环修复的 4 项问题

1. **Windows 零 VC++ Redist 环境下 `impit` / `@lancedb/lancedb` 启动报 `ERR_DLOPEN_FAILED`**
   - **根因**：实测 PE 导入表，`impit-node.win32-x64-msvc.node` 与 `lancedb.win32-x64-msvc.node` 同样动态依赖 `VCRUNTIME140.dll`。Node 的 `uv_dlopen` 在 Windows 上使用 `LOAD_WITH_ALTERED_SEARCH_PATH`，只搜索 `.node` 自身目录、`System32` 与 `PATH`，不搜索 `citemine.exe` 或 `docext-win32-x64` 目录。
   - **修复**：在 `scripts/build-sea.mjs`（三个 SEA bundle 的 esbuild banner）、`scripts/package.mjs`（Windows `citemine.cmd`）与 `desktop/src/backend.ts`（Electron 启动环境）中，在原生模块加载前将 `node_modules/@citemine/docext-win32-x64` 前置加入 `PATH`。
   - **复测**：在 Tokyo B 原地重新打包并在严格干净 `PATH = C:\node;C:\Windows\System32;C:\Windows`（确认 `System32\vcruntime140.dll = False` 且 `exe_dir\vcruntime140.dll = False`）下，`citemine.exe library list` 与 `scripts/smoke.mjs` 全部通过（**`SMOKE PASS`**）。
2. **国内模型下载从 `huggingface.co` 回退 `hf-mirror.com` 空等 ~98 s**
   - **根因**：`Download.ts` 对不可达主源按 30 s 停滞超时重试 3 次加退避后才切备用源。
   - **修复**：拆分 10 s 首响应超时 `CONNECT_TIMEOUT_MS`（流式传输中保持 30 s `STALL_MS`）；存在后续备用源时，遇 `EndpointConnectTimeoutError` 或网络不可达错误直接切源不再空等重试。
   - **复测**：Hangzhou C 实测 **10.1 s** 自动切至 `hf-mirror.com`，**12.1 s** 收到首包字节。
3. **`oa_direct` 无 OA 链接在遥测中被归入 `unknown`**
   - **修复**：`src/Services/Online/PdfSourceDispatch.ts` 将 `"no URL"` 改为 `"no PDF URL"`，与 `ErrorClassifier.ts` 的 `no_pdf_url` 规则对齐。
4. **Mixpanel `/track` 默认未开启 IP 地理反查且缺省 `$os` 预留字段**
   - **修复**：`src/Lib/Telemetry/Mixpanel.ts` 改为 `https://api.mixpanel.com/track?ip=1`（Mixpanel 仅解析粗粒度国家/地区后丢弃原始 IP），`src/Lib/Telemetry/Telemetry.ts` 在公共属性补齐 `$os` / `$os_version`。
   - **复测**：见 §6。

## 6. 真实线上三方贯通验收（非 debug 模式）

- **Cloudflare R2（`citemine-runs`，经 `https://collect.citemine.app`）**：Hangzhou C 主动反馈成功入桶 `feedback/2026-12-09/a4d9d2ab-25ee-456a-8f02-44bcd589eff7/q-1796828846256-2ur5xj-9bc05682.json.gz`（52,692 B，`custom_metadata.country = "CN"`），并实际验证了 `telemetry-outbox` 在下次启动后 11 s 内自动续传清空。
- **Mixpanel（项目 `4090885`）**：经 Export API 查回 Hangzhou C 完整事件流（`app_started`、`system_info`、`query_started`、`query_completed`、`feedback_submitted`、`provider_attempts`、`api_requests`、`daemon_stopped`，共 18 条，假 key 零泄露）；补上 `?ip=1` 与 `$os` 后二次复测查回 `mp_country_code: "CN"`、`$region: "Zhejiang"`、`$city: "Hangzhou"`、`$os: "Linux"`、`$os_version: "5.15.0-204-generic"`。
- **Sentry（`corvo007/citemine`）**：同时收到两条真实原生崩溃且均无 minidump 附件：
  - Hangzhou C（Linux 5.15.0）：`757259fd7fe441decb72b593b29f3821`（`SIGSEGV`，7 线程 / 22 栈帧，含 `docext.node` 镜像信息）；
  - Tokyo B（Windows 10.0.20348）：`0261578180724c2e029a52997c9aca05`（`EXCEPTION`，`sentry-crash.exe` 经 WinHTTP `HTTP/1.1 200` 直传，12 线程 / 74 栈帧 / 39 模块，含 `docext.node` 与随包 CRT DLL）。

## 7. 剩余待办（全部完成）

- ~~消费级 Windows 实体机（含 DirectML GPU 与 NSIS 安装器图形界面）及干净空库前端图形引导流程手测~~：已于 2026-12-10 实机完成，见 `docs/reports/2026-12-10-win-gpu-gui-sentry-collector-validation.md`。
- ~~国内模型下载镜像优化~~：已于 2026-12-10 将全部 8 个模型文件（293.6 MB）发布至 ModelScope 公开仓 `oscar15/citemine-models`（commit `3f661ca4bdeb8bfd0c2b651af1b77c5d6e32fc3d`），并接入 `resources/local-models.json`、`Manifest.ts`、`Download.ts`（回退顺序 `Hugging Face → ModelScope → hf-mirror.com`）与 `NetworkProbe.ts`，匿名下载、Range 206 断点续传与 SHA-256 全部校验通过。
- ~~发行包内 `docext.node` C++ 栈帧（而非仅 `node` 进程帧）的线上 Sentry 符号化抽检，以及独立 `citemine-collector` 线上 CPU 上限与每日预算复核~~：已于 2026-12-10 完成，见 `docs/reports/2026-12-10-win-gpu-gui-sentry-collector-validation.md`。
