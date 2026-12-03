# 原生崩溃改为本机回溯、只发调用栈

> 日期：2026-12-03
> 状态：12-03 用户定先验证 B（native 后端），macOS 验证见 §4.1；同日用户接受 `--disable-wasm-trap-handler`，按 §5 实施（提交 `6d0de3b6`），真实 docext 构建上的复测见 §5.1。同日在阿里云 Linux 与 Windows 上复测（§4.2）：Linux 全过；Windows 除工作线程栈溢出外都过，栈溢出已修（`0f39e62d`）但未在 Windows 上测。剩：随下一次 docext 发版到用户手里（§6 第 3 条）、Windows 栈溢出复测、真实 Sentry 项目上的符号化
> 上游：`docs/plans/2026-11-29-telemetry-and-crash-reporting.md` §10（11-29 可行性验证）、§8.2「环境变量（12-03 起不处理）」
> 依据：sentry-native 0.17.7 源码（`packages/docext/native/build/_deps/sentry-src`，即 CMake 拉下来的那一份）、docs.sentry.io「Backend Tradeoffs」与「Native backend」两页

## 1. 为什么

现在 docext 里的 crashpad 在崩溃时写 minidump，并由 `crashpad_handler` 直接上传。minidump 带崩溃附近的栈内存和进程的初始环境区，所以 shell 里别的程序的密钥（`OPENAI_API_KEY`、`AWS_*`）、用户名和工作目录都会跟着出去（遥测计划 §8.2、§10.2）。12-03 删掉环境变量清零之后，这个问题又回来了。

按第一原则 #14 往回追，根子在「把原始内存发出去」这个决定上，所以不再加补丁，改成在本机把调用栈展开，只发「模块 + debug ID + 偏移」。这样内存不出本机，Sentry 里「Store Native Crash Reports」也不用关了（§8.5 第 1 条）。

## 2. 约束

- 不新增推理运行时之类的大依赖。安装包已经约 1.1 GB（桌面版 §8.4），每多一个随包可执行文件都要算体积。
- 崩溃事件要能在 Sentry 里按已上传的 dSYM / PDB / `.debug` 符号化（`docext-publish.yml` 已经在传）。后端以后换成 GlitchTip 之类，由 §11.1 另定。
- 崩溃当时就发，不等下次启动（12-03 用户定）。下次启动才发的话，被崩溃劝退、关掉后不再打开的用户就一条也报不上来。崩溃的进程自己发不出去，守护进程这时也已经死了，所以由独立的崩溃处理进程来发，开关沿用 `setCrashConsent`。这条事件不经过 `Scrub.ts`，所以事件里本身不能有内存内容。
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
  - 只能下次启动时发：`crashpad_handler` 不会跑 stackwalk，要等守护进程重新起来。不满足 §2 的「崩溃当时就发」，除非让 supervisor 来回溯并发送，而那会违背遥测计划 §3.5「supervisor 保持最小」。
- 已验证：11-29 只在 macOS arm64 验证过（§10.2）。崩溃线程 47 帧中 46 帧靠 CFI 展开，只发栈时 18 KB，问题、key、用户名、`HOME=`、`PATH=` 都是 0 次。Windows 与 Linux 没测。

### B. 把 sentry-native 的后端从 `crashpad` 换成 `native`，模式设为 `SENTRY_CRASH_REPORTING_MODE_NATIVE`

0.17.7 自带一个 `native` 后端：崩溃时由随包的 `sentry-crash` 守护程序在进程外展开调用栈，直接生成 Sentry 格式的事件。`NATIVE` 模式下**不写 minidump**（`sentry_crash_daemon.c` 的 `sentry__process_crash`：`need_minidump` 只在 `MINIDUMP` 与 `NATIVE_WITH_MINIDUMP` 两种模式下为真）。

源码核对：

- **事件内容**：异常与信号、每个线程的帧（`instruction_addr`、模块、`trust`）、寄存器、`debug_meta.images`（`code_file`、`debug_id`）、合并后的面包屑，还会读进父进程写的 `__sentry-event`（release / user / tags）。Sentry 按 `debug_id` 和已上传的符号文件做符号化。
- **崩溃当时就发**：`sentry-crash` 是独立进程，主进程死了它还活着。它组好 envelope 后用 SDK 自己的传输发出（`sentry__process_crash` 末尾的 `sentry__capture_envelope`），开关是父进程经共享内存传过来的同意状态（`native_backend_user_consent_changed` → `ctx->user_consent`）。我们现在编译时用的是 `SENTRY_TRANSPORT=none`，要改成 macOS / Linux 用 curl、Windows 用 winhttp。Linux 上崩溃守护程序在运行时才加载 libcurl（`SENTRY_LINK_CURL=AUTO` 对守护程序等同 `OFF`，见 sentry-native README），所以不新增链接依赖。机器上没有 libcurl 时会怎样，还没验证。
- 如果仍想在下次启动时再拿一份，可以配 `on_crashed_last_run`：`__sentry-crash.envelope` 会留在运行目录里，下次 `sentry_init` 时回调（`native_backend_process_old_run`）。这次不用。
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
| 什么时候发 | 下次启动 | 崩溃当时 |
| 事件格式 | 自己把 stackwalk JSON 转成 Sentry 事件 | sentry-native 直接给出 Sentry 事件 |
| macOS 展开 | CFI（46/47） | 帧指针（11-29 参照 45/48） |
| 成熟度 | 两个都成熟，组合是我们自己拼的 | 后端较新 |
| 已验证 | macOS arm64 | 未验证 |
| 工作量 | docext 少量 + JS 约 200 行 + CI 三平台取工具 | docext 改后端与传输 + CI 换文件名，JS 基本不动 |

推荐 **B 先做半天验证（§4）**，事先定好的必过项全过就按 §5 实施。B 少一个大的随包程序，省掉自己转换格式那一步，而且只有 B 能在崩溃当时发。有一条不过就退回 A，接受下次启动才发。

## 4. B 的验证（macOS 本机，事先定的通过线）

用本机源码构建 docext（`SENTRY_BACKEND=native`），像 11-29 那样用测试 addon 真实解引用 `0x8`，不用外部 `kill -SEGV`（§10.3：加载 CoreML 后外部信号测试不可靠）。

必过：

DSN 指向本机的假 Sentry（11-29 用过的那种，`http://publickey123@127.0.0.1:3918/42`）。

1. 崩溃后几秒内，假 Sentry 收到这一次崩溃的事件，只收到一次，守护进程没有重启也一样。崩溃线程从 MuPDF / docext 的帧一直连到 `Builtins_JSEntry`，帧数不少于 11-29 帧指针那一组。
2. 在收到的 envelope 里搜 `HOME=`、`PATH=`、shell 里设的标记密钥和堆上的标记串，都是 0 次。envelope 里没有 `event.minidump` 附件，运行目录里没有 `.dmp`。
3. 调用 `setCrashConsent(false)` 后再崩一次：假 Sentry 什么也没收到。
4. Node 里 WASM 越界访问照常抛 `RuntimeError`，进程不退出，也不产生崩溃事件。
5. 在抽取线程上故意递归到栈溢出：能收到事件。收不到时，在 docext 的抽取线程启动时补配一块备用信号栈（`sigaltstack`），再测；还收不到，记为已知漏报，不卡。

记录但不卡：守护进程启动多花的时间；裁剪后 docext 的帧有没有函数名（本机符号化只看 Mach-O 自带的符号表，名字主要靠 Sentry 服务端补）。

### 4.1 macOS 验证结果（12-03）

做法与偏差：没有改 docext，也没有动仓库里的构建目录。用的是从仓库构建目录复制出来的同一份 sentry-native 0.17.7 源码，另编成 `native` 后端加 curl 传输（`$TMPDIR/opencode/native-probe/`）。测试 addon 是一个约 150 行的 C 文件：按 docext 的方式初始化，留一条面包屑和堆上的标记串，再分别在主线程、工作线程、栈溢出三种情况下崩溃。宿主是本机 Node 24.22.0，不是 SEA。

| 项 | 结果 | 依据 |
|---|---|---|
| 1. 崩溃当时就发 | 过 | 崩溃后约 0.8 s 收到一个 envelope（96 KB，只有 event 一项），重启后没有重复发送。主线程崩溃的调用栈有 24 帧：第 0 帧取自崩溃时的寄存器，其余 23 帧靠帧指针展开，从 `compare_and_crash` 一直连到 `Builtins_JSEntry`、`node::Start`。工作线程崩溃 7 帧，连到 `libsystem_pthread`。所有线程都附有调用栈和线程名（`V8Worker`、`sentry-http` 等），共 414 个模块，带 UUID。release、user、tags、面包屑都在 |
| 2. 不带内存内容 | 过 | `HOME=`、`PATH=`、`USER=`、环境变量里的标记密钥、堆上的标记串、用户名，各 0 次。没有 minidump 附件，运行目录里也没有 `.dmp`。带出去的只有寄存器值（33 个，每个 8 字节） |
| 3. 关掉后不发 | 过 | `sentry-crash` 的日志写着 `discarding envelope due to missing user consent`，什么也没收到；之后再打开，也不会补发 |
| 4. WASM 越界 | **不过** | 装了处理函数后，WASM 越界访问不再抛 `RuntimeError`，而是被当成崩溃：进程退出（138 / 0），并发出一条 SIGBUS 事件。不装处理函数时照常抛错。用 `--disable-wasm-trap-handler` 启动后照常抛错、进程不退出，原生崩溃也照常上报 |
| 5. 工作线程栈溢出 | 补一块备用栈后过 | 不补时，进程以 132（SIGILL）退出，什么也没发。工作线程补一块 64 KB 的备用信号栈后，能收到 SIGBUS 事件，崩溃线程只有第 0 帧（`recurse`），其余线程完整 |

另外量到的数字：
- 裁剪后的 `sentry-crash` 为 479 KB（`crashpad_handler` 为 1.3 MB），只链接系统库。
- 崩溃后进程退出所需时间：Sentry 可达时 0.4 s，端口拒绝连接时 0.4 s，主机不通时 2.7 s。也就是说，崩溃的进程要等上传结束才退出。
- 测试 addon 链接了系统的 `/usr/lib/libcurl.4.dylib`。在 docext 里，它会出现在 `docext.node` 的依赖里，macOS 上没有影响，Linux 上就是 §2 担心的那个依赖，要在 CMake 里改成 `SENTRY_LINK_CURL=OFF`（运行时加载）再核对。

**第 4 项为什么没过**：V8 在 macOS 上靠捕获 SIGBUS / SIGSEGV 来实现 WASM 的越界检查。sentry 的处理函数装在 V8 之后，先拿到信号，就把它当成崩溃。`CHAIN_AT_START`（先交给原来的处理函数）只在 Linux 上编进去，macOS 上没有这个选项。crashpad 在 macOS 上接的是 Mach 异常，V8 的信号处理照常先运行，所以 11-29 测 crashpad 时没有这个问题（遥测计划 §8.5）。

**影响**：我们的代码不跑 WASM，但依赖里有（`node_modules` 里有 `oxc-parser`、`sentry` 两个包带 `.wasm`），以后用不用 WASM 也说不准。一旦用了，越界访问本来只是一个可以接住的异常，现在会让整个守护进程退出。按通过线，这一项不过。

**出路**：在 SEA 的配置里加 `execArgv: ["--disable-wasm-trap-handler"]`（`scripts/build-sea.mjs`，Node 24 的 SEA 支持 `execArgv`）。V8 改为显式检查边界，WASM 越界照常抛错；代价是 WASM 代码稍慢，我们的代码不用 WASM，影响可以忽略。Linux 本来就因为 crashpad 计划这么做（§8.5），所以三个平台可以统一。开发模式（`tsx` 启动）和 `dist/citemine.js` 也要在 `selfInvocation` 里带上这个参数。我已在本机验证：带上这个参数后第 4 项通过。

### 4.2 Linux 与 Windows

Linux（Docker 或阿里云）与 Windows（阿里云 A10 / 虚拟机）的第 1–4 项，Linux 另加「没装 libcurl 时守护进程照常启动，只是发不出崩溃」，放到实施后的 CI 首跑时做。Linux 第 4 项不过时，先试 `CHAIN_AT_START`，还不过就沿用 `--disable-wasm-trap-handler`。

**Linux 实测（12-03，阿里云东京 `ecs.e-c1m2.xlarge` 抢占式，4 vCPU / 8 GB，Ubuntu 24.04、glibc 2.39、Node 24.22.0）**：在机器上用提交 `6d0de3b6` 的源码按发布工作流的做法从头构建 docext，用法与 §5.1 相同（真实 `docext.node` 在工作线程上用 MuPDF 渲染一页后崩溃），假 Sentry 跑在同一台机器上。

| 项 | 结果 |
|---|---|
| 链接 | `docext.node` 与 `sentry-crash` 都不链接 libcurl；`sentry-crash` 3.6 MB（带调试信息，未裁剪） |
| 1. 崩溃当时就发 | 过：崩溃线程 41 帧，40 帧靠 CFI（libunwind 远程读 DWARF）展开，比 macOS 的帧指针更可靠；面包屑、release、user、tags 都对 |
| 2. 不带内存内容 | 过：各个标记都是 0 次，没有 `.dmp` |
| 3. 关掉后不发 | 过 |
| 4. WASM 越界 | 带参数时过。不带参数时，Linux 上同样被当成崩溃（SIGSEGV，进程退出并发出事件），所以三个平台都要这个参数 |
| 5. 工作线程栈溢出 | 过：收到事件，崩溃线程 128 帧都展开了（macOS 上只有第 0 帧） |
| 没有 libcurl | 过：把系统里的 libcurl 都移走后，崩溃报告照常开启，WASM 与提取照常；崩溃时发不出去，envelope 留在运行目录里，不影响进程本身 |

`CHAIN_AT_START` 没有试：带参数后第 4 项已过，三个平台用同一个做法更简单。

**Windows 实测（12-03，阿里云东京 `ecs.u1-c1m2.2xlarge` 抢占式，8 vCPU / 16 GB，Windows Server 2022、VS 2022 Build Tools、Node 24.22.0）**：同一份源码按发布工作流的做法构建，做法同上，崩溃用的小 addon 用 MSVC 编。

| 项 | 结果 |
|---|---|
| 构建与链接 | 一次通过；`sentry-crash.exe` 217 KB、`sentry-wer.dll` 14 KB 都在 `docext.node` 旁边。两者都链接系统自带的 `WINHTTP.dll`，不需要 libcurl。MuPDF 照旧报 LNK4099（PDB 找不到），是遥测计划 §11.3 记过的老问题 |
| 1. 崩溃当时就发 | 过：访问冲突（0xC0000005）后收到事件；崩溃线程前 4 帧（`compare_and_crash ← qsort ← CrashHere ← node.exe`）由 StackWalk64 按 PE 展开信息给出，之后 7 帧没有模块，是 V8 JIT 代码，Windows 上 StackWalk64 走不过去。release、user、tags、面包屑都对；13 个线程、41 个模块带 PDB 的 debug ID |
| 2. 不带内存内容 | 过：各个标记都是 0 次，没有 `.dmp` |
| 3. 关掉后不发 | 过 |
| 4. WASM 越界 | 过，**不带参数也过**：Windows 上 V8 用向量化异常处理，排在 sentry 前面，所以不冲突。参数在 Windows 上不必要，但也不碍事，三个平台照旧统一带上 |
| 5. 工作线程栈溢出 | **不过**：进程以 0xC0000005 退出，没有事件。Windows 上备用信号栈的函数什么也不做；栈溢出时 sentry 的异常处理程序也没有栈可用。sentry-native 0.17.7 在调用初始化的线程上用 `SetThreadStackGuarantee` 保留了一段栈，但工作线程没有。修法是在 `install_signal_stack()` 的 Windows 分支里对当前线程调用 `SetThreadStackGuarantee`（约 64 KB），与 POSIX 分支对称。12-03 已实施（提交 `0f39e62d`）：线程已有保留就不动，线程栈不到保留的十倍也不动（照 sentry-native 的规则）；`GetCurrentThreadStackLimits` 用 `GetProcAddress` 取，因为 node.h 把 `_WIN32_WINNT` 设成 0x0600，头文件不声明它。按用户要求**没有在 Windows 上测**，只在 Mac 上对这段代码做了语法检查；下一次 Windows 构建或 CI 时补测第 5 项 |

V8 JIT 帧之后断链也只影响 Windows 上「崩溃发生在 JS 调用进原生代码」这一种情形的后半截：出事的原生帧都在，最关心的那几帧能看到。

## 5. B 的实施

**docext**（导出的函数与参数都不变，只换随包的程序，所以 native API 版本不用升）

- `native/CMakeLists.txt`：
  - `SENTRY_BACKEND` 改为 `native`。
  - `SENTRY_TRANSPORT` 从 `none` 改为平台默认（macOS / Linux 用 curl，Windows 用 winhttp）。
  - 拷贝目标从 `crashpad_handler` / `crashpad_wer` 改为 `sentry-crash` / `sentry-wer`。
- `crash_reporting.cpp`：`initCrashReporting` 的参数与 `setCrashConsent` 都不变，加一行 `sentry_options_set_crash_reporting_mode(SENTRY_CRASH_REPORTING_MODE_NATIVE)`。父进程的 SDK 现在也有了传输，但 docext 不调 `sentry_capture_*`，所以实际只有 `sentry-crash` 会发东西。
- `SENTRY_LINK_CURL=OFF`，让 libcurl 在运行时加载（§4.1：默认的 `AUTO` 会把 libcurl 链进 `docext.node`）。
- docext 的抽取线程启动时配一块 64 KB 备用信号栈（§4.1 第 5 项），线程退出时释放。
- 守护进程一律以 `--disable-wasm-trap-handler` 启动：SEA 写进 `scripts/build-sea.mjs` 的 `execArgv`，另外两种启动方式在 `Lib/Server/DaemonSpawn.ts` 的 `selfInvocation` 里加参数。
- 发版前用 `nm` / `otool -L` / `ldd` 核对：`docext.node` 不直接链接 libcurl，`sentry-crash` 在 Linux 上也不直接链接（教训 #79）。
- `src/loader.ts` `resolveCrashHandlerPath`、`src/types.ts`、`scripts/stage-docext.mjs`、`docext-publish.yml`（拷贝、`dsymutil` / `objcopy`、签名、调试文件上传）里的文件名一起改。改完后 grep `crashpad`，确认没有漏掉的引用。
- 这些改动和 Gemini 删掉的 `scrubEnvironmentValues` 导出（工作区里未提交）一样，都要随一次 docext 发版才能到用户手里，见 §6 第 2 条。

**守护进程**

- `Lib/Native/CrashReporting.ts`、`Server.ts` 里的启动与开关不变，只改注释里的 crashpad 字样。
- `Services/Telemetry/Startup.ts` `reportPreviousCrash`：照旧在下次启动时发 `DaemonCrash`（退出码 + stderr 尾巴）。这条不带调用栈，晚一点发影响不大。它和崩溃当时发的那条原生事件靠 installId 与时间对上。下一个守护进程的 `session_id` 是新的，对不上，要用 session_id 关联得让 supervisor 记下它，等真有需要再加。

**文档**：完成后更新遥测计划的 §3.5、§8.2（环境变量一段）、§8.5（「Store Native Crash Reports」这条不再需要；crashpad 实测那条改成 native 后端）和 §10.4，以及 CLAUDE.md 的遥测条目。

### 5.1 实施记录（12-03）

与上面的清单相比，有三处改动：

- **父进程不配传输**：`crash_reporting.cpp` 调了 `sentry_options_set_transport(nullptr)`，所以守护进程这边不会去加载 libcurl，`sentry-crash` 用自己的传输发送。`SENTRY_TRANSPORT` 沿用平台默认，不在 CMake 里写。
- **备用信号栈**：不只给抽取线程配，加载 addon 的每个线程（抽取、语篇、主线程）都配一块，在 addon 初始化时装上，环境结束时释放。线程原本已有备用栈的（Node 的主线程），就保留原来那块。sentry-native 在调用初始化的线程上会换成它自己的栈，这种情况下释放时不去动它。Windows 上这两个函数什么也不做。
- **Docker**：`ENTRYPOINT` 也带上 `--disable-wasm-trap-handler`。

**和 Gemini 未提交改动的关系**：`crash_reporting.cpp`、`addon.cpp`、`api.h`、`index.ts`、`types.ts`、`Lib/Native/CrashReporting.ts` 六个文件里，工作区还有 Gemini 删掉 `scrubEnvironmentValues` 的改动，没有提交。这次只提交了我自己改的部分，Gemini 的改动原样留在工作区，提交后的版本单独做过语法检查。

**在真实 docext 构建上复测**（macOS arm64，Node 24.22.0，带 `--disable-wasm-trap-handler`；构建在 `$TMPDIR/opencode/native-probe/docext-build`，没有动仓库里的构建目录和 :3000 上的服务）：做法与 §4.1 相同，只是用的是真的 `docext.node`。它在工作线程上加载，先用 MuPDF 渲染一页，再让同一线程崩溃。

| 项 | 结果 |
|---|---|
| 链接 | `docext.node` 与 `sentry-crash` 都只链接系统库，没有 libcurl；`sentry-crash` 614 KB（未裁剪）；`docext.node` 里只剩两个 crashpad 字样的空选项函数 |
| 1. 崩溃当时就发 | 过：工作线程崩溃 38 帧，从崩溃函数经 `node::worker::Worker::Run` 一直连到 `libsystem_pthread`；面包屑是「MuPDF page 0 at zoom 2.000000」，release、user、tags 都对；`docext.node` 的 debug ID 与 `dwarfdump --uuid` 一致，Sentry 可以按它找符号 |
| 2. 不带内存内容 | 过：各个标记都是 0 次，没有 `.dmp` |
| 3. 关掉后不发 | 过 |
| 4. WASM 越界 | 过：照常抛 `RuntimeError`，进程不退出，没有事件 |
| 5. 工作线程栈溢出 | 过：靠 addon 自动配的备用栈收到 SIGBUS 事件，崩溃线程只有第 0 帧 |

开发启动方式（`selfInvocation` 经 tsx）带上新参数后运行 `--version` 正常。类型检查、lint、格式检查都通过。

**这次不做**：

- `dump_syms` → `.sym` → R2 的自建符号化：Sentry SaaS 用现有的调试文件上传就能符号化，换后端时随 §11.1 一起定。
- 「反馈时附带原始 dump」：B 不写 dump，真有需要再改用 `NATIVE_WITH_MINIDUMP` 加 `STACK_ONLY`，只留在本地。

## 6. 待用户定

1. ~~先验证 B 还是直接做 A~~：12-03 定先验证 B，macOS 结果见 §4.1。
2. ~~是否接受守护进程一律以 `--disable-wasm-trap-handler` 启动~~：12-03 接受，已实施（§5.1）。
3. 发版时机：随 docext 0.5.2 一起发（0.5.2 在等 GitHub Actions 额度，统一推理运行时计划 §7），还是之后单独发 0.5.3。验证可以现在在本机做，不占 CI 分钟。
