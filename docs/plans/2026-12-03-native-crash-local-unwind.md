# 原生崩溃改为本机回溯、只发调用栈

> 日期：2026-12-03
> 状态：计划，待用户定（§6）。未动代码
> 上游：`docs/plans/2026-11-29-telemetry-and-crash-reporting.md` §10（11-29 可行性验证）、§8.2「环境变量（12-03 起不处理）」
> 依据：sentry-native 0.17.7 源码（`packages/docext/native/build/_deps/sentry-src`，即 CMake 拉下来的那一份）、docs.sentry.io「Backend Tradeoffs」与「Native backend」两页

## 1. 为什么

现在 docext 里的 crashpad 在崩溃时写 minidump，并由 `crashpad_handler` 直接上传。minidump 带崩溃附近的栈内存和进程的初始环境区，所以 shell 里别的程序的密钥（`OPENAI_API_KEY`、`AWS_*`）、用户名和工作目录都会跟着出去（遥测计划 §8.2、§10.2）。12-03 删掉环境变量清零之后，这个问题又回来了。

按第一原则 #14 往回追，根子在「把原始内存发出去」这个决定上，所以不再加补丁，改成在本机把调用栈展开，只发「模块 + debug ID + 偏移」。这样内存不出本机，Sentry 里「Store Native Crash Reports」也不用关了（§8.5 第 1 条）。

## 2. 约束

- 不新增推理运行时之类的大依赖。安装包已经约 1.1 GB（桌面版 §8.4），每多一个随包可执行文件都要算体积。
- 崩溃事件要能在 Sentry 里按已上传的 dSYM / PDB / `.debug` 符号化（`docext-publish.yml` 已经在传）。后端以后换成 GlitchTip 之类，由 §11.1 另定。
- 原生侧不发网络请求。上报统一由守护进程发，这样开关、凭证清洗、以后的 Worker 入口都只有一处。
- Linux 上不能和 Node 的 WebAssembly trap handler 冲突（§8.5 提到的 electron#56047）。

## 3. 两条路

### A. 保留 crashpad，随包带 `minidump-stackwalk`（遥测计划 §10.4 原方案）

- crashpad 改为**不传 DSN**。源码核对：没有 DSN 时 `sentry__dsn_get_minidump_url` 返回空，`crashpad_handler` 以空 URL 启动，根本不建上传线程（crashpad `handler_main.cc` 的 `if (!options.url.empty())`）。这比「同意固定关」更彻底：一开始就没有上传通道。
- 下次启动时走 `sentry_options_set_on_crashed_last_run`：`sentry_init` 期间同步回调，交给应用一个 envelope，里面是上一轮的事件（release / user / tags）、已合并的面包屑和 minidump 附件（`sentry_backend_crashpad.cpp` 的 `crashpad_backend_process_old_run` → `report_to_envelope`）。回调前会删掉 `__sentry-event`，不会重复回调。这样 JS 侧不用自己去解析 msgpack。
- 守护进程拿 dump 的路径，跑 `minidump-stackwalk --json --use-local-debuginfo`，把结果转成 Sentry 事件（线程、帧、`debug_meta.images`），再删掉 dump。
- 代价：
  - 每个平台多带一个约 11 MB 的预编译程序（xz 压缩后 3.2 MB），macOS 上还要签名。
  - stackwalk JSON 转 Sentry 事件要自己写，估计 150–200 行。
  - CI 要按平台下载并钉住 stackwalk 版本。
- 已验证：11-29 只在 macOS arm64 验证过（§10.2）。崩溃线程 47 帧中 46 帧靠 CFI 展开，只发栈时 18 KB，问题、key、用户名、`HOME=`、`PATH=` 都是 0 次。Windows 与 Linux 没测。

### B. 把 sentry-native 的后端从 `crashpad` 换成 `native`，模式设为 `SENTRY_CRASH_REPORTING_MODE_NATIVE`

0.17.7 自带一个 `native` 后端：崩溃时由随包的 `sentry-crash` 守护程序在进程外展开调用栈，直接生成 Sentry 格式的事件。`NATIVE` 模式下**不写 minidump**（`sentry_crash_daemon.c` 的 `sentry__process_crash`：`need_minidump` 只在 `MINIDUMP` 与 `NATIVE_WITH_MINIDUMP` 两种模式下为真）。

源码核对：

- **事件内容**：异常与信号、每个线程的帧（`instruction_addr`、模块、`trust`）、寄存器、`debug_meta.images`（`code_file`、`debug_id`）、合并后的面包屑，还会读进父进程写的 `__sentry-event`（release / user / tags）。Sentry 按 `debug_id` 和已上传的符号文件做符号化。
- **不发网络**：我们编译时用 `SENTRY_TRANSPORT=none`，`sentry-crash` 拿到的是空传输。配了 `on_crashed_last_run` 时，`__sentry-crash.envelope` 会留在运行目录里，下次启动时在 `sentry_init` 里回调交给应用，回调前先删文件（`sentry_backend_native.c` 的 `native_backend_process_old_run`）。
- **各平台怎么展开**：
  - macOS：信号处理函数把各线程的栈写进运行目录，再由守护程序按帧指针展开。arm64 的 ABI 规定保留帧指针，11-29 只靠帧指针也展开了 48 帧中的 45 帧，链与 CFI 相同（§10.2）。
  - Linux：用 libunwind 经 ptrace 远程读 DWARF（已调用 `PR_SET_PTRACER`）。
  - Windows：用 StackWalk64 读 PE 的展开信息；`sentry-wer.dll` 负责接 fast-fail 崩溃。
- **Linux 上的 trap handler**：有一个 `SENTRY_HANDLER_STRATEGY_CHAIN_AT_START`（实验接口，仅 Linux），先调用之前装的信号处理函数。如果它改了 IP / SP，就当作运行时自己处理掉的异常、不算崩溃。这个接口正是给 V8 / Mono 这类自带 trap handler 的运行时准备的，可能让我们不再需要 `--disable-wasm-trap-handler`（未实测）。
- **代价与风险**：
  - 0.13.2 引入时标注为实验性。Sentry 文档现在说它是「开发最活跃、打算以后作为默认」的后端，但成熟度仍不如 crashpad。
  - macOS 上它靠 POSIX 信号接崩溃，接不到 crashpad 能接的 `EXC_CRASH` Mach 异常（文档 Backend Tradeoffs）。
  - macOS 上信号处理的先后顺序与 Node 的 WASM trap handler 是否冲突，要实测（见 §4 第 4 条）。
  - 帧里带寄存器值，每个 8 字节，不是内存块。

### 对照

| | A：crashpad + stackwalk | B：native 后端 |
|---|---|---|
| 随包程序 | `crashpad_handler`（1.3 MB）+ `minidump-stackwalk`（约 11 MB） | `sentry-crash`（替换 `crashpad_handler`），Windows 加 `sentry-wer.dll` |
| 本机是否写 minidump | 写，回溯后删掉 | 不写 |
| 事件格式 | 自己把 stackwalk JSON 转成 Sentry 事件 | sentry-native 直接给出 Sentry 事件 |
| macOS 展开 | CFI（46/47） | 帧指针（11-29 参照 45/48） |
| 成熟度 | 两个都成熟，组合是我们自己拼的 | 后端较新 |
| 已验证 | macOS arm64 | 未验证 |
| 工作量 | docext 少量 + JS 约 200 行 + CI 三平台取工具 | docext 改后端与回调 + JS 约 60 行 + CI 换文件名 |

推荐 **B 先做半天验证（§4）**，事先定好的必过项全过就按 §5 实施，有一条不过就退回 A。B 少一个大的随包程序，也省掉自己转换格式那一步。A 已经验证过，作退路是稳的。

## 4. B 的验证（macOS 本机，事先定的通过线）

用本机源码构建 docext（`SENTRY_BACKEND=native`），像 11-29 那样用测试 addon 真实解引用 `0x8`，不用外部 `kill -SEGV`（§10.3：加载 CoreML 后外部信号测试不可靠）。

必过：

1. 下次启动时 JS 收到这一次崩溃的事件，只收到一次。崩溃线程从 MuPDF / docext 的帧一直连到 `Builtins_JSEntry`，帧数不少于 11-29 帧指针那一组。
2. 在事件 JSON 里搜 `HOME=`、`PATH=`、shell 里设的标记密钥和堆上的标记串，都是 0 次。运行目录里没有 `.dmp`。
3. 崩溃前后 `sentry-crash` 没有任何网络连接（`lsof -i`）。
4. Node 里 WASM 越界访问照常抛 `RuntimeError`，进程不退出，也不产生崩溃事件。

记录但不卡：守护进程启动多花的时间；裁剪后 docext 的帧有没有函数名（本机符号化只看 Mach-O 自带的符号表，名字主要靠 Sentry 服务端补）。

Linux（Docker 或阿里云）与 Windows（阿里云 A10 / 虚拟机）的同样四项，放到实施后的 CI 首跑时做。Linux 第 4 项不过时，先试 `CHAIN_AT_START`，还不过就沿用 `--disable-wasm-trap-handler`。

## 5. B 的实施

**docext（native API 升一版）**

- `native/CMakeLists.txt`：`SENTRY_BACKEND` 改为 `native`；拷贝目标从 `crashpad_handler` / `crashpad_wer` 改为 `sentry-crash` / `sentry-wer`。
- `crash_reporting.cpp`：
  - `initCrashReporting` 去掉 `dsn` 参数，改设 `crash_reporting_mode = NATIVE` 和 `on_crashed_last_run`。
  - 回调里用 `sentry_envelope_get_event` + `sentry_value_to_json` 把事件收进一个列表；`sentry_init` 返回后作为 `{ started, previousCrashes: string[] }` 交给 JS。
  - 没有上传通道之后，同意开关就没有用了，删掉 `setCrashConsent`。
- `src/loader.ts` `resolveCrashHandlerPath`、`src/types.ts`、`scripts/stage-docext.mjs`、`docext-publish.yml`（拷贝、`dsymutil` / `objcopy`、签名、调试文件上传）里的文件名一起改。改完后 grep `crashpad`，确认没有漏掉的引用。
- 这些改动和 Gemini 删掉的 `scrubEnvironmentValues` 导出（工作区里未提交）一样，都要随一次 docext 发版才能到用户手里，见 §6 第 2 条。

**守护进程**

- `Lib/Native/CrashReporting.ts`：不再传 DSN，把 `previousCrashes` 存起来，供后面读取。
- `Services/Telemetry/Startup.ts` `reportPreviousCrash`：
  - 有原生事件时，把它作为主事件发出：解析事件 JSON，并入 `daemon_exit` 上下文和 stderr 尾巴附件，经 `Lib/Telemetry/Sentry.ts` 新增的一个发事件入口发出（现在的 `captureReport` 只收 `Error`），照样过 `scrubEvent`，fingerprint 交给 Sentry 按栈聚合。
  - 没有原生事件时，照旧发 `DaemonCrash`。
  - 两种情况都用 `reportedExitAt` 防重。
- 遥测关着时启动，删掉数据目录下的 `crash-reports/`。不这样做，关遥测期间留下的崩溃会在以后重新打开时补报（约 1 行）。

**要先确认的一点**：`@sentry/node` 的 `captureEvent` 发出一个 `platform: "native"`、带 `debug_meta` 的事件后，Sentry 会不会照常做原生符号化。这要等用户建好 Sentry 项目后才能用真实项目验证（§8.5 第 1 条）。如果不行，就改为守护进程把 sentry-native 原样的 envelope 经 `fetch` 发到 DSN 的 envelope 端点。

**文档**：完成后更新遥测计划的 §8.2（环境变量一段）、§8.5（「Store Native Crash Reports」这条不再需要）和 §10.4，以及 CLAUDE.md 的遥测条目。

**这次不做**：

- `dump_syms` → `.sym` → R2 的自建符号化：Sentry SaaS 用现有的调试文件上传就能符号化，换后端时随 §11.1 一起定。
- 「反馈时附带原始 dump」：B 不写 dump，真有需要再改用 `NATIVE_WITH_MINIDUMP` 加 `STACK_ONLY`，只留在本地。

## 6. 待用户定

1. 按推荐先验证 B、不过再做 A，还是直接做 A。
2. 发版时机：随 docext 0.5.2 一起发（0.5.2 在等 GitHub Actions 额度，统一推理运行时计划 §7），还是之后单独发 0.5.3。验证可以现在在本机做，不占 CI 分钟。
