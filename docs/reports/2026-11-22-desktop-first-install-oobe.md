# 桌面版首次安装实测（OOBE）：macOS / Linux / Windows

> 日期：2026-11-22。目的：以新用户身份走一遍「下载 → 安装 → 首次启动 → 引导页 → 第一次快搜」，看是否顺畅。对应 `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` 阶段 2 的「跨平台首次安装实测」。状态：三平台都已测并在 `ci/oobe-build` 上修复；11-23 在 Windows 虚拟机上用修复版（`289def2d`）重装复测，快搜跑通，见文末「11-23 Windows 复测」。

## 怎么测

- **构建**：main `5a010eab` 上的代码。macOS arm64 在本机 `yarn build:desktop`；Linux x64、Windows x64 在 CircleCI（分支 `ci/oobe-build`，只加了两个作业，含 OCR 模型；Linux 用已发布的 docext 0.5.0 原生包，Windows 从源码编 docext 以带上 11-16 的宽路径修复）。
- **Windows 环境**：Fusion 里的中文 Windows 11 专业版 arm64 虚拟机（x64 程序经 Prism 转译），用户 oscar，没装过 CiteMine。安装包经 scp 拷入「下载」并写上 `Zone.Identifier`（ZoneId=3），与浏览器下载一致；界面经 SSH 在控制台会话里起计划任务截屏、发鼠标键盘事件（Fusion 界面反复崩溃，见文末）。安装目录手动改成 `…\Programs\CiteMine 文献`，覆盖计划里「中文路径」一项。
- **新用户**：macOS 把默认目录 `~/Library/Application Support/CiteMine`（及 Logs / Preferences）临时移走，测完恢复；Linux 是全新的 Ubuntu 24.04 amd64 容器（XFCE + noVNC，colima vz + Rosetta），普通用户 `researcher`，默认不带 libfuse2。
- **操作**：全部经界面点击完成（macOS 用 computer use，Linux 在 noVNC 里点）。引导页按真实流程填一个假 key 保存，再经设置 API 把本机 SiliconFlow key 换进去（key 不显示、不落盘），然后点示例问题搜索。
- **下载隔离**：macOS 的 DMG 打上 Safari 样式的 `com.apple.quarantine`，`spctl` 判为 rejected，与真实下载一致。

## 结果

| 平台 | 安装到首屏 | 引导页 | 第一次快搜（混合，空库） |
| --- | --- | --- | --- |
| macOS 27.2 arm64 | DMG → 拷入 Applications → 双击；Gatekeeper 拦截，用户在「隐私与安全性」放行后以 AppTranslocation 路径启动 | 正常 | GLP-1 心血管结局：2 m 01 s，61 条证据 / 54 篇，回答带引用 |
| Ubuntu 24.04 x64 | 下载 → 双击（弹「打开方式」）→ 属性里勾「允许作为程序运行」→ 双击；无 libfuse2 时静默失败，装 `libfuse2t64` 后正常 | 正常 | PROTAC 临床试验：4 m 21 s，48 条证据 / 43 篇，回答带表格与引用（Rosetta 转译 + 当时 SiliconFlow 慢） |
| Windows 11 arm64（x64 转译） | 双击 → SmartScreen「已保护你的电脑」→ 更多信息 → 仍要运行 → NSIS 中文向导（仅为我安装，1.1 GB，约 5 分钟）→ 勾「运行 CiteMine」完成；**首次启动报「service did not start in time」**，再双击桌面图标才进 | 正常（含中文安装路径） | **失败**：点搜索 2 秒后后端进程退出（0xC06D007E），页面停在「连不上 CiteMine 后端，它可能正在重启」，无自动恢复 |

截图在 `docs/reports/assets/2026-11-22-desktop-oobe/`。

## 发现的问题（按对新用户的影响排序）

### Windows（阻断）

W1. **第一次处理 PDF 时后端进程直接退出**。快搜（混合模式）一开始、或 CLI `papers upload` 一个小 PDF，后端都在本地提取预热（`warmUpLocalExtraction` → `docext().init()`）时退出，退出码 `0xC06D007E`（MSVC 延迟加载「找不到模块」），JS 日志与 Windows 应用程序日志都没有记录，`Data\cache\layout-model\<hash>` 已建但为空。已排除：中文路径（拷到纯英文 `C:\oobe\cm-ascii` 照样崩）、DirectML（`CITEMINE_FORCE_CPU=1` 照样崩）、DLL 缺失（`onnxruntime.dll` 就在 `docext.node` 旁边；docext 对 `LoadLibraryW` 失败有检查、会抛 JS 错误）。`docext.node` 的延迟导入只有 `node.exe` 与 `onnxruntime.dll`；ORT 自己延迟加载的 DirectML / d3d12 / dxgi / dxcore 用 x64 进程逐个 `LoadLibrary` 都能载入，也排除。
**根因**：cmake-js 在 Windows 上给插件加 `/DELAYLOAD:NODE.EXE`（`cmake-js/lib/toolset.js`），并把能把这些调用绑回宿主进程的 `win_delay_load_hook.cc` 放进 `CMAKE_JS_SRC` 交给项目编译（`cMake.js` 的 `getCmakeJsSrcString`）；docext 的 `CMakeLists.txt` 的 `add_library` 没带 `${CMAKE_JS_SRC}`。用 `node.exe` 跑时延迟加载按名字找到的正是宿主，碰巧能用；SEA 的宿主叫 `citemine.exe`，docext 是预热时才首次 import，第一次调用 Node-API 时去找磁盘上的 `node.exe`，找不到就以 `0xC06D007E` 终止进程。因此**不限于 arm64 转译**，真实 x64 上的桌面版 / CLI 版一样会在第一次本地提取时崩溃（在线检索入库、上传 PDF 都走这里）；macOS / Linux 不用延迟加载，不受影响。11-16 的 Windows 实测与 CI 的 docext 冒烟都用 `node.exe`，SEA 冒烟（CLI / health / MCP）不加载 docext，所以都没测到。已发布的 `@citemine/docext-win32-x64@0.5.0` 用同一份 CMake，也缺这个 hook。
**修复**（`ci/oobe-build`）：先试 `add_library` 加 `${CMAKE_JS_SRC}`（`57f15172`），docext 自带冒烟的「非 ASCII 路径加载 ORT」子进程随即以 `0xC0000005` 崩溃——cmake-js 的 hook 在每次延迟解析函数时（`dliNotePreGetProcAddress`）都先到 `node.dll` / `nw.dll` 里找，ORT 的 `OrtGetApiBase` 也被拦下。改为 docext 自己的 `src/win_delay_load_hook.cpp`（`b6f4af24`），与 node-gyp 的一样只在加载 `node.exe` 时返回宿主进程、其余交给默认流程。CircleCI 的 Windows 作业加一步「把 node.exe 复制成改名的 exe 跑 docext 冒烟」防回归；该轮 Windows 作业整轮通过。虚拟机复测待做。
W2. **首次启动超时**。壳拉起后端后只等 10 秒（`src/Lib/Server/DaemonClient.ts` 的 `deadline = Date.now() + 10_000`），这台机器首次启动后端用了 28 秒（20:31:04 进程起 → 20:31:32 监听；第二次启动约 1 秒，差额主要是首次扫描 / 初始化），于是弹「The CiteMine service did not start in time」。后端其实随后起来了，再双击图标就能进。arm64 转译放大了这个问题，但 10 秒对首次安装（Defender 扫描新装的原生模块）本身就偏紧。
W3. **后端中途退出后界面不会自己恢复**。页面横幅写「它可能正在重启」，但壳只在页面加载失败与系统唤醒时重新拉起后端（`desktop/src/main.ts`），「重试 / 重新连接」只重发请求，用户只能退出再开。崩溃原因也无处可查：后端是分离进程，拉起它的 `serve --daemon` 就绪后就退出，退出码没人接；原生崩溃不留 JS 日志。
**处理**（`ci/oobe-build`，用户 11-22 定）：文案改为「后端没有响应，它的进程可能已经退出」，桌面版在横幅和运行状态卡片上给「重启后端」（重载页面，借壳已有的加载失败恢复拉起后端；浏览器里改为提示运行 `citemine serve`），macOS 上杀掉后端后按下 2 秒恢复（`6218b399`）。`ensureDaemon` 改为分离出 supervisor（`f981aefd`），由它启动后端并等待：非正常退出时写下退出码 / 信号、时间与 stderr 末尾（`daemon.last-exit.json`、`logs/daemon-exit.log`），新后端起来后界面提示「后端上次异常退出（退出码 …）」，可展开 stderr、可关闭；本机 `kill -9` 验证记录与提示正确，`citemine stop` 正常退出不记录。

### 全平台

1. **引导页不校验 key**（全平台）。假 key 直接「配置已保存」，到第一次搜索才失败。粘错 key 是新用户最常见的错。根因：`OnboardingPage.tsx` 的 `persistConfig` 只保存四组设置，没调用后端现成的连通性检查（`POST /api/settings/healthcheck` 读各服务的模型列表，`POST /api/settings/test-model` 做一次简短生成；设置页的「健康检查」已在用）。（初稿误写成「没有这类端点」，11-23 更正。）
   **已修**（`0e91ab58`）：保存前用表单里的值、以 planner 那个模型做一次简短生成（`test-model`）；被拒（401/403）就不保存并提示检查 key，其他失败（网络、超时）显示原因并给「不验证，直接保存」。
2. **key 无效时报错是原始技术信息**（全平台）。快搜显示 `[QuickSearch/planning] [LLM · SiliconFlow · api.siliconflow.cn · deepseek-ai/DeepSeek-V4.1-Flash] 401 status code (no body)`，只给「重新生成」，没有「key 无效，去设置检查」的指引；401 重试无意义。根因：`Providers/LLM/Errors.ts` 已把 401/403 归为 `AuthError`，但 `QueryExecutor.ts:868` 只把拼好的消息字符串写进 `setQueryError` 推给前端，错误类别在这里丢了，前端无从区分。
   **已修**：运行中（`d6de3128`）——TaskRegistry 与 DR 的 `error` 事件带上 ApiError 的 `code`，`AUTH_ERROR` 时快搜 / DR / 追问显示「模型服务拒绝了 API key，到设置 → LLM 服务检查」，原始回复留作括号里的细节；重新打开（`b24dd9d5`，用户 11-23 定）——`queries` 加 `error_code` 列，失败时存下代码，重放的 `error` 事件带上它，前端走同一段提示。本机库已同步：先在 APFS 克隆上试跑（drizzle 执行加列，外加每次都会重建的表达式索引 `idx_works_doi_nocase`，定义不变），核对行数与 `integrity_check` 后，`VACUUM INTO data/backups/app-2026-11-23-pre-error-code.db` 备份，再 `db:push`，`quick_check` 通过。
3. **Linux：没有 libfuse2 时双击 AppImage 什么都不发生**。Ubuntu 22.04+ 默认不装 libfuse2；electron-builder 的运行时这时退回到「解压后运行」，在 /tmp 静默解压约 2 GB、每次启动都解压，界面上没有任何反馈。README 只写了「给可执行权限后打开」，没提 `libfuse2t64`。
   **已修文档**（`289def2d`）：`desktop/README.md` 写明 `libfuse2t64` / `libfuse2`，以及不装时的现象。
4. **引导页没有「去哪拿 key」**。SiliconFlow 表单只有 Host 与 Key，没有注册 / 获取 key 的链接。
   **已修**（`0e91ab58`）：SiliconFlow 表单下加「还没有 key？到 SiliconFlow 获取」，指向 `cloud.siliconflow.cn/account/ak`（未登录先到登录页再回来），壳交给系统浏览器打开。
5. **默认开着无 key 的 Semantic Scholar 官方 API**，空库第一次在线搜就碰 429，进度区显示原始 JSON（`429 Too Many Requests… apply for a key`）。不影响出结果，但第一印象是报错。
   **已修**（`be45d443`）：根因是各客户端把响应正文拼进错误消息。新的 `Lib/Errors/ResponseError.ts` 让消息只留「标签: 状态码」（重试、错误分类、永久失败判断都靠这段文字，格式不变），正文放进 `cause` 供日志查；429 成为 `RateLimitError`。S2、Europe PMC、CrossRef、OpenAlex、arXiv、Unpaywall 与三个 OCR 服务共 14 处一起改。默认是否继续开着无 key 的 S2 未动。
6. **原生菜单是英文**（三平台）：页面中文，菜单栏 File / Edit / View / Window。README 已注明原生壳未接 i18n。
   **已修**（`6e2fd591`）：`desktop/src/menu.ts` 给每个菜单项写中英文标签；页面加载时读它存的语言，页面切换语言时经新加的 preload（`src/preload.cts`，只暴露 `languageChanged`）通知壳，菜单当场切换。macOS 开发版里实测中→英即时生效。启动失败弹窗仍是英文。
7. **Linux / Windows 上快捷键提示仍显示 ⌘ K**，应为 Ctrl+K。
   **已修**（`dccd96b6`）：非 Apple 系统显示 Ctrl K。
8. **系统语言 en-US 时界面默认中文**（Linux 容器）。若目标是中文用户可接受，记一笔。
   **已修**（`ee0840ab`，用户 11-23 定）：没选过语言时按系统首选语言（第一个中文或英文的偏好，其他语言用英文）；桌面壳的菜单读页面实际的 `<html lang>`，加载前按系统语言。测试环境固定为中文系统，原有断言不变。
9. **Windows 安装向导完成页用的是 NSIS 默认侧边图**，没有 CiteMine 的图。中文路径本身正常：安装、日志、模型路径都对（PowerShell 5 按 GBK 读 UTF-8 日志时显示成「鏂囩尞」是读法问题，不是产品问题）。
   **未改**：需要一张 164×314 的品牌侧边图（`installerSidebar`），是设计素材，不是代码。

## 不是产品问题的现象（模拟环境所致）

- colima 的 Rosetta binfmt 规则按完整 ELF 头匹配，AppImage 在 ELF 头填充字节里的魔数 `AI\x02` 让它不被识别为 x86-64 程序，内核把它当 shell 脚本执行。真实 x86-64 Linux 上不会发生。测试时把这 3 个字节清零后照常双击。
- macOS 拖入 Applications 时一个第三方工具（Vorssaint）的窗口挡住了拖拽，改用 `ditto` 拷贝，隔离标记照样保留。

- VMware Fusion 在本机反复崩溃（AppKit 在更新窗口约束时抛异常），虚拟机窗口尺寸记录（`singleWindowFrame`）一路缩到 320×250；改回 1024×806 后能打开，开机后又缩小并退出界面，虚拟机本身在后台照常运行。虚拟机网卡 MAC 也变了，IP 从 .128 变成 .129。
- Windows 的下载链接是 CircleCI 产物的 S3 签名地址，十几分钟就过期；FDM 接管时下载框挂着不点会 403。

## 11-23 Windows 复测（`289def2d` 的安装包，全新用户：先卸载旧版、删数据目录）

| 项 | 结果 |
| --- | --- |
| 安装 | SmartScreen → 仍要运行 → 默认路径，约 1 分 20 秒（上次 5 分钟） |
| 首次启动（W2） | 仍超时：壳 00:13:54 → supervisor 00:14:01 → 后端 00:14:02 → 监听 00:14:22，就绪用 21 s。该版仍是 10 s 上限；之后 `b5b150a6` 改为 60 s（壳等启动器 90 s），待下一版安装包确认 |
| 中文菜单 / Ctrl K | 菜单「文件 / 编辑 / 显示 / 窗口」，提示「Ctrl K」 |
| 引导页 | 有「到 SiliconFlow 获取」链接；假 key 被拦下，提示「这个 API key 没有通过验证」，不保存、不给「直接保存」 |
| 快搜（W1） | mRNA 稳定性：1 m 57 s，26 条证据 / 21 篇，回答带引用；日志有 `Local extraction models ready ahead of the first PDF`（上次正是这里崩溃），后端全程存活 |
| 杀掉后端（W3） | `taskkill /F` 后横幅「后端无响应」+「重启后端」；按下后新 supervisor + 后端起来、页面刷新；顶部「后端上次异常退出 退出码 1，00:22:22」，可展开 stderr、可关闭 |

复测中新发现两点：
- 详情里的 stderr 夹着终端颜色码：日志的 pino-pretty 写死 `colorize: true`，写进文件也上色。改为只在 TTY 上色（`83c6a273`），本机验证写入文件不再有转义字符。
- 后端被杀时这条运行正在做相关性判读，回答已经写完；重启后它被标成「检索已取消，下面是中断前生成的部分回答」。用户没取消，是后端中断了，说法有误导。**已修**（`0142b555`）：后端在启动时把中断的运行标成 cancelled 并带原因（"Server restarted"），用户自己取消的不带原因；前端按有无原因区分，快搜显示「已中断 · 检索没有跑完：后端在运行途中退出了，不是你取消的」，追问同理（原先也会显示「追问已取消」）。
- 用户反馈（11-23）：首次启动要等约 20 秒，期间窗口不出现，像点了没反应。**已改**（`a6547c6d`）：窗口立刻打开，显示「正在启动 CiteMine… 第一次打开要准备本地组件，可能要半分钟左右」（跟随系统语言与深浅色），后端就绪后再载入页面；启动失败时关掉这个窗口再弹错误。
- 用户反馈（11-23）：SiliconFlow 有国内版（siliconflow.cn）与国际版（siliconflow.com）两个平台，账号与 key 互不通用，引导页原先写死国内版。**已改**（`5a5c1ba8`）：引导页可选站点（界面中文默认国内版，否则国际版），API Host 与「获取 key」链接（`cloud.siliconflow.{cn,com}/account/ak`）随之切换。国际版上模型（DeepSeek V4.1 Flash、Qwen3-VL-Embedding-8B、Qwen3-Reranker-8B）是否都有，手头没有国际版 key，未实测；`CITEMINE_API_KEY` 一键配置仍只配国内版。

## 11-23 Windows 第二轮复测（`5a5c1ba8` 的安装包，全新用户）

| 项 | 结果 |
| --- | --- |
| 安装 | 默认路径约 1¼ 分钟。这轮没走 SmartScreen：先前一次 SSH 静默安装把 SmartScreen 检查卡住，资源管理器双击不再响应，于是去掉下载标记、在桌面会话里直接启动安装程序（SmartScreen 一步前两轮已测） |
| 加载页 | 安装完成页勾「运行 CiteMine」点完成，3 秒内窗口出现「正在启动 CiteMine… 第一次打开要准备本地组件，可能要半分钟左右」，中文菜单（`win-retest2-loading.png`） |
| 首次启动（W2） | **通过**：11:27:36 点完成 → 11:28:12 仍是加载页 → 11:28:21 已进引导页，约 40 s，没有超时弹窗 |
| 引导页站点 | 默认「国内版 siliconflow.cn」，切「国际版」后 API Host 变为 `https://api.siliconflow.com/v1`（`win-retest2-sf-cn.png`、`win-retest2-sf-global.png`）；分段按钮与说明挤在一行、不好看（用户 11-23），改为下拉框，说明放在下拉框下面（`b67f6420`；本机截图 `onboarding-site-dropdown.png` 核对，未再出安装包） |
| 中断标注 | GLP-1 快搜进入回答阶段后 `Stop-Process` 杀后端 →「重启后端」→ 运行显示「已中断」与「检索没有跑完：后端在运行途中退出了，不是你取消的。可以重新生成。」（`win-retest2-interrupted.png`）。这次杀在回答文字出来之前，「已中断 + 部分回答」那条提示只有单元测试覆盖 |
| 退出记录 | 「后端上次异常退出 退出码 0xFFFFFFFF」（`Stop-Process` 即 TerminateProcess(-1)），展开的 stderr 已是纯文字，无颜色码（`win-retest2-details.png`） |

## 下一步

11-23 W1–W3、问题 1–8 的修复并入 main（`caee9972`），Windows 虚拟机上两轮复测通过（见上两表）。剩下：

- docext 发 0.5.1：已发布的 `@citemine/docext-win32-x64@0.5.0` 仍缺延迟加载 hook，用它打包的 Windows 版会在第一次本地提取时崩溃；CircleCI 的 Windows 作业是从源码编译，所以不受影响。GitHub Actions 的 `docext-build` / `package` 工作流加同样的改名 Node 冒烟。
- CircleCI 的 `desktop-linux-x64` / `desktop-win32-x64` 只在 `ci/oobe-build` 分支跑，要不要对 main 也跑待定。
- 在真实 x64 Windows 上对照一次（这两轮都是 arm64 转译）；SmartScreen 一步在第二轮没走。
- 国际版 SiliconFlow 的模型可用性未实测（没有国际版 key）；`CITEMINE_API_KEY` 一键配置只配国内版。
- 问题 9（NSIS 侧栏图）需要设计素材，暂不做。
