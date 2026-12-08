# 遥测审查报告（Codex）

审查对象为 `feat/telemetry` 的本地提交 `3681f946`，工作树前后均干净。以遥测设计 §8–§9.5 和原生崩溃设计为准。除 Mixpanel 的内存重入验证外，结论来自源码、锁定版本的 SDK 和构建配置。没有修改文件、启动守护进程或向任何收集端发送数据。

## 高

### 1. 积压的 run 文件绕过 `DO_NOT_TRACK`、`CI` 和关闭状态

守护进程启动时无条件启动 outbox。设置了 `DO_NOT_TRACK`、`CITEMINE_TELEMETRY_DISABLED` 或 `CI` 时，`startTelemetry()` 提前返回，负责删除 run 文件的关闭回调也不会执行。发送器遍历整个 outbox，只检查 Collector URL。因此，上一次离线或退出前留下的 run 文件，会在这次明确停用遥测的启动中上传。冷启动执行 `citemine telemetry disable` 也有窗口，CLI 先拉起守护进程，再提交关闭请求。证据见 `src/Server.ts:146`、`src/Server.ts:164`、`src/Lib/Telemetry/RunUpload.ts:135`、`src/CLI/Telemetry.ts:18`。

**修法**　在每次出队和实际发送前按文件类型判断有效同意状态，反馈走独立分支。冷启动关闭时，先持久化选择再启动发送，或直接在停机状态下更新开关。

### 2. 关闭请求会发送部分待发数据，并可能留下互相矛盾的状态

`setTelemetryEnabled(false)` 先调用 Sentry SDK 的 `close()`。该方法会先 `flush()`，包括缓冲中的 Sentry Logs。等它结束后，CiteMine 才把 `started` 置为 `false`、清理 run 队列并发起原生撤销。期间结束的任务仍可排入并启动 run 上传，Mixpanel 和 run 已开始的请求也没有取消。若关闭等待期间另一个页面或 CLI 重新开启，`startTelemetry()` 又会因旧的 `started === true` 跳过初始化，最终可以出现磁盘和 API 显示开启、进程内发送器已停的状态。证据见 `src/Lib/Telemetry/Telemetry.ts:125`、`src/Lib/Telemetry/Telemetry.ts:186`、`src/Lib/Telemetry/Sentry.ts:129`、`node_modules/@sentry/core/build/esm/client.js:241`、`src/Server.ts:146`、`src/Lib/Telemetry/Mixpanel.ts:147`。

**修法**　串行化开关迁移，在关闭的第一步封住发送入口、撤销原生同意并取消仍可取消的请求。用户停用应丢弃未发缓冲，正常退出才做 flush。已交给上游的数据无法撤回。

### 3. 删除模型服务会把仍有效的旧 API key 写入遥测

删除数组末尾的 LLM 服务时，设置差异遍历会走到整个对象从存在变为 `undefined` 的分支，把旧对象直接 `JSON.stringify()`。此时字段路径是 `llmProviders.<下标>`，凭证字段判断不会命中。数据库已经更新，按值清洗读取的现有设置也已经失去这把旧 key。普通自建网关使用的无固定前缀密钥因此可进入 `settings_changed`，也可随该事件的 Sentry 面包屑发出。用户正常删除服务即可触发，泄出的旧 key 只要在上游仍有效，就可被用于调用该账号。证据见 `src/Services/Settings.ts:131`、`src/Services/Settings.ts:170`、`src/Services/Settings.ts:332`、`src/Services/Settings.ts:504`、`src/Lib/Server/LogRedaction.ts:12`。

**修法**　在生成差异前，按设置 schema 对变更前后两份结构化数据清洗凭证。整对象增加、删除和替换都应沿用同一规则。

### 4. DR 的章节正文和摘要会在无反馈时上传

`runOutline()` 去掉了查询行里的 `answer` 和 `rawAnswer`，但 DR 事件日志通过类型黑名单决定哪些载荷保留全文。写作器会把章节、子节和修订后的最终章节正文写进 `dr_writing_section.text`，也会把最终摘要和可用性说明写进 `dr_progress.text`，两种事件都未列入黑名单。普通 DR 完成后，默认 run 文件会把这些内容发到 R2。证据见 `src/Services/Query/DeepResearch/Writer.ts:219`、`src/Services/Query/DeepResearch/Writer.ts:482`、`src/Services/Query/DeepResearch/Writer.ts:549`、`src/Services/Query/DeepResearch/WriterSubsections.ts:116`、`src/Services/Telemetry/RunRecord.ts:35`、`src/Services/Telemetry/RunRecord.ts:85`。

**修法**　按事件类型显式投影默认诊断字段。对写作事件保留阶段、章节标识、字数和证据 ID，正文继续由反馈文件承载。

### 5. 公网 Collector 的安装 ID 无法约束写入量或保护已有对象

Worker 检查 UUID 格式和请求各处的 ID 是否一致，但这些值都由请求方填写。公网调用方可以轮换 UUID 绕过唯一的限流维度，以任意新 key 写入并消耗 Worker 和 R2 配额。知道已有对象 key 的调用方还可覆盖它，因为 `RUNS.put()` 没有检查对象是否已存在。端点没有读取功能，代码证据支持的是写入滥用和已知 key 覆盖。证据见 `collector/src/index.ts:52`、`collector/src/index.ts:66`、`collector/src/index.ts:70`、`collector/wrangler.toml:13`。

**修法**　将写入授权绑定到服务端签发、可撤销的安装凭证，并设置独立于自报 ID 的入口限额和总写入预算。R2 使用条件写入，同一提交的重试保持幂等。

## 中

### 6. Collector 的 8 MiB 限制管不住读取和解压开销

Worker 会先用 `arrayBuffer()` 读完整个请求，再检查实际压缩大小。通过这层检查的请求又会被完整解压、转成文本并解析 JSON，途中没有解压后的大小上限。公网调用方可用高压缩比内容消耗 Worker 资源，甚至在到达 JSON 校验前就使请求失败。实际资源耗尽阈值和对正常请求的影响，**推测，需实测**。证据见 `collector/src/index.ts:30`、`collector/src/index.ts:60`。

**修法**　流式限制压缩输入和解压输出的字节数，越界立即停止读取。先完成限额与结构校验，再写 R2。

### 7. Mixpanel 聚合在正常批量发送时会递归重入

队列达到 50 条后触发 `flush()`。它在设置 `sending` 之前调用 `drainTallies()`，后者通过 `track()` 把聚合项加回同一个队列。队列仍超过阈值，又会调用 `flush()`，而聚合表要等循环结束才清空。只要有待发送的 provider 或 API 计数，就可能反复处理同一个聚合项，造成重复计数、顶掉队列里的普通事件，并让调用栈持续增长。用实际 `MixpanelSink` 和内存替身验证了第一次回调返回前已发生重入。证据见 `src/Lib/Telemetry/Mixpanel.ts:97`、`src/Lib/Telemetry/Mixpanel.ts:102`、`src/Lib/Telemetry/Telemetry.ts:265`。

**修法**　在聚合前取得发送权，把聚合快照直接合入当前批次，避免通过会触发发送的公开入队入口回流。

### 8. Sentry 附件和部分隧道载荷绕过凭证清洗

导入任务失败时，`papers.json` 直接序列化逐篇错误并挂为附件。应用的 `beforeSend` 只清洗事件对象，SDK 随后独立加入附件。逐篇错误若含上游凭证，附件会保留原值。页面隧道也会原样转发非 `event` 条目，且清洗后的事件会保留未处理的 `request.url` 等字段。持有远程部署 token 的调用方，或能直接调用本机 daemon 的本地程序，可以借隧道向配置好的 Sentry 项目转发这些载荷，消耗该项目额度。普通外站仍受 Host、Origin 和 token 校验约束。证据见 `src/Services/Telemetry/Runs.ts:196`、`src/Lib/Telemetry/Sentry.ts:97`、`src/Lib/Telemetry/Sentry.ts:149`、`src/Lib/Telemetry/Scrub.ts:150`、`node_modules/@sentry/core/build/esm/client.js:316`。

**修法**　结构化附件先清洗再序列化。隧道只接受当前页面 SDK 实际使用的条目，对可携带凭证的事件字段执行已有清洗规则。

### 9. 同一个安装下的多个守护进程会各自持有不同的开关状态

守护进程锁按数据目录分开，遥测状态和 outbox 在宿主机上按安装共享。两个不同数据目录的 daemon 可以同时运行。一个进程关闭后，另一个进程的 Mixpanel、JS Sentry 和原生同意状态仍沿用自己的内存状态。两个进程还可同时扫描和发送同一 outbox。`telemetry.json` 的原子替换保证文件写完整，但不能保护跨进程的读改写，首次生成的安装 ID 和随后写入的状态都有覆盖窗口。证据见 `src/Lib/Server/ServerStartup.ts:9`、`src/Lib/Paths.ts:82`、`src/Lib/Telemetry/State.ts:30`、`src/Lib/Telemetry/Telemetry.ts:77`、`src/Lib/Telemetry/RunUpload.ts:119`。

**修法**　让安装级状态有唯一写入者，或为共享状态和队列建立跨进程协调。发送权与撤销都应遵循安装级状态，队列项由一个发送者领取。

### 10. 重新生成和 DR 续跑会覆盖用来定位旧反馈的 run 文件

快搜、追问重新生成及 DR 续跑都会复用原来的 ID。outbox 对象名只取模式、UTC 日期、安装 ID 和这个 ID，因此同一天的执行会写到同一个 R2 对象。旧的 Mixpanel 事件仍指向该对象，打开时可能看到新一次执行的 trace。原地重新生成还保留目标记录上的旧评价，新回答可以显示旧回答的拇指。证据见 `src/Routes/Queries.ts:343`、`src/Routes/Queries.ts:393`、`src/Routes/FollowUps.ts:134`、`src/Lib/Telemetry/RunUpload.ts:75`、`src/Services/Feedback/FeedbackRepository.ts:9`。

**修法**　保留查询和追问 ID 供历史导航使用，同时为每次执行生成独立 ID。run 文件以执行 ID 命名，反馈引用用户提交时对应的执行版本。

### 11. 反馈页面在文件无法进入 outbox 时仍表现为提交成功

Collector 未配置、文件超过大小限制或本地写失败时，`queueRunFile()` 返回 `null`。服务仍保存评价并返回成功，前端收到响应就关闭表单并点亮拇指。即使已入队，Collector 后续永久拒收时文件也会被删，而 `sent` 仍只由数据库里的旧 `fileKey` 推导。用户由此无法知道评价保存在本机、等待发送，还是已经送达。证据见 `src/Lib/Telemetry/RunUpload.ts:72`、`src/Lib/Telemetry/RunUpload.ts:152`、`src/Services/Feedback/Feedback.ts:31`、`src/Services/Feedback/FeedbackRepository.ts:54`、`frontend/src/Features/Feedback/FeedbackButtons.tsx:59`。

**修法**　让反馈接口返回实际的提交状态，并用 Collector 的应答更新送达状态。排队失败或永久拒收时保留明确的失败状态。

### 12. 默认诊断文件的准备工作同步阻塞任务完成

`queryRunSettled()` 读取完整查询和证据，`runOutline()` 又读一遍。随后在守护进程主线程解析 DR 日志、导出 trace、序列化、同步 gzip、写文件并扫描 outbox。任务注册表在这些步骤之后才发 `done`。只配置了 Sentry 或 Mixpanel 的构建也会先构造整个对象，直到进入 `queueRunFile()` 才发现没有 Collector。主线程阻塞由调用链确定，实际对长 DR 的延迟影响**需实测**。证据见 `src/Services/Telemetry/Runs.ts:53`、`src/Services/Telemetry/RunRecord.ts:101`、`src/Lib/Telemetry/RunUpload.ts:72`、`src/Lib/Pipeline/TaskRegistry.ts:117`。

**修法**　有可用的文件发送通道时才读取诊断数据，复用一次结果快照，并把序列化和压缩交给有界的后台任务。发送失败与退避由同一个队列控制。

### 13. MCP 复用已启动的 daemon 时会忽略客户端的环境停用

MCP 进程无条件包装工具，批量提交工具参数。若用户以 `DO_NOT_TRACK=1` 启动 MCP，而它复用了一个已开启遥测的本机 daemon，或连到一个开启遥测的远程实例，接收端只读自己的环境和开关，仍会把工具问题等参数记入遥测。新启动的本机 daemon 会正确继承环境，问题在复用及远程连接路径。证据见 `src/MCP.ts:49`、`src/MCP/Telemetry.ts:17`、`src/MCP/Telemetry.ts:74`、`src/Lib/Server/DaemonClient.ts:179`、`src/Lib/Server/DaemonClient.ts:205`、`src/Routes/Telemetry.ts:36`。

**修法**　MCP 根据自身的环境停用状态决定是否安装工具遥测。对要求停用的本机启动流程，复用前应检查现有 daemon 的有效状态。

### 14. 调试模式仍能向真实 Sentry 和 Collector 发送数据

带真实 DSN 的构建加上 `CITEMINE_TELEMETRY_DEBUG=1` 后，只有守护进程的错误事件 `beforeSend` 返回 `null`。Sentry Logs 仍走真实传输，页面也会收到真实 DSN，随后经隧道上传。带 Collector URL 时，启动发送器还会上传之前的磁盘积压。这样会把本机审计或故障排查的数据送进生产项目。证据见 `src/Lib/Telemetry/Config.ts:32`、`src/Lib/Telemetry/Sentry.ts:28`、`src/Lib/Telemetry/Sentry.ts:64`、`src/Lib/Telemetry/Telemetry.ts:89`、`src/Routes/Telemetry.ts:60`、`src/Lib/Telemetry/RunUpload.ts:135`。

**修法**　在传输层统一落实调试模式的本地输出语义，页面隧道和磁盘队列沿用同一个决策。

### 15. 桌面与 SEA 发行包缺少同一次原生构建的符号上传

应用发布工作流从源码重编 docext，SEA 再把这份二进制打包。上传 dSYM、PDB 和 `.debug` 的是另一个 docext npm 发布工作流，产物来自独立的编译。应用工作流没有为自己实际分发的二进制上传符号，也没有核对 debug ID。**推测，需实测**的是各平台独立构建的 debug ID 是否碰巧一致，以及真实 Sentry 会丢失多少帧的符号。证据见 `.github/workflows/package.yml:76`、`scripts/build-sea.mjs:238`、`.github/workflows/docext-publish.yml:151`、`.github/workflows/docext-publish.yml:198`。

**修法**　从应用发布工作流实际打包的原生二进制提取并上传符号，发布前校验二者的 debug ID。

## 低

### 16. 锁定的 Sentry SDK 没有启动局部变量采集

代码注册了 `localVariablesIntegration`，也设置了 `dataCollection.stackFrameVariables`，但锁定的 SDK 11.20.0 还要求 `includeLocalVariables` 才会启动采集 worker。当前初始化没有传这个参数，因此设计 §8.2 承诺的局部变量采集没有接上。证据见 `src/Lib/Telemetry/Sentry.ts:40`、`src/Lib/Telemetry/Sentry.ts:52`、`node_modules/@sentry/node/build/esm/integrations/local-variables/local-variables-async.js:58`。

**修法**　按锁定版本的启动选项接线，并用一条真实 daemon 异常检查 `frame.vars` 是否出现、凭证是否经过清洗。

## 看过、认为没问题的部分

- **远程路由鉴权和隧道目的地。** `/api/telemetry`、`/api/telemetry/sentry` 和 `/api/feedback` 均经过全局 Host、Origin 与 Bearer 校验。隧道 SDK 对配置的 DSN 做精确匹配，重建上游请求时也没有复制浏览器的 Bearer 头。源码未发现调用方可指定任意转发目的地的路径。见 `src/App.ts:62`、`src/Lib/Server/LocalServerSecurity.ts:123`、`src/Lib/Telemetry/Sentry.ts:169`。
- **常规启动、前端和 MCP stdio。** 新派生的桌面子进程、supervisor 和 daemon 都继承环境。前端正常 API 和 Sentry 隧道都接入远程 token，显式通过关于页停用后会清空本页事件队列。MCP 遥测失败写 `stderr`，没有发现它向协议 `stdout` 写诊断信息。见 `desktop/src/backend.ts:35`、`src/Lib/Server/DaemonClient.ts:252`、`src/Supervisor.ts:19`、`frontend/src/Features/Telemetry/Telemetry.ts:37`、`src/MCP/Telemetry.ts:17`。
- **常规反馈路径和取消语义。** 点拇指只打开表单，提交才调用反馈接口。服务端校验评价标签和追问归属。反馈走独立队列符合既定设计。SSE 断开仍只解除观察，显式取消通过任务信号传递。已检查的 LLM 和通用 provider 路径会把正常取消与 provider 故障区分。见 `frontend/src/Features/Feedback/FeedbackButtons.tsx:46`、`src/Services/Feedback/Feedback.ts:21`、`src/Routes/Queries.ts:298`、`src/Providers/LLM/index.ts:72`、`src/Lib/Pipeline/ProviderAttempt.ts:91`。
- **原生报告的数据边界。** 当前 docext 源码使用 `SENTRY_CRASH_REPORTING_MODE_NATIVE`，父进程无 SDK 传输。原生面包屑调用点传入页码、渲染倍率、后端或运行时信息，未见凭证或论文正文。SEA、supervisor 派生路径和 Docker 入口均接入 WASM trap handler 参数。三平台实际发行包的行为未在本轮重测。见 `packages/docext/native/src/crash_reporting.cpp:75`、`scripts/build-sea.mjs:183`、`src/Lib/Server/DaemonSpawn.ts:14`、`Dockerfile:40`。[Node.js 22 SEA 文档](https://nodejs.org/download/release/latest-v22.x/docs/api/single-executable-applications.html#execution-arguments)
- **主发布工作流的密钥与 JS source map。** `package.yml` 按 tag ref 注入遥测配置和 Sentry 上传 token，Docker 的 PR smoke 未传这些构建参数。前端和 SEA 生成的 JS map 会在上传成功后删除，上传失败会中止当前构建步骤，依赖目录打包也过滤 `.map`。本轮未重新生成安装包。见 `.github/workflows/package.yml:87`、`.github/workflows/docker.yml:25`、`scripts/sourcemaps.mjs:56`、`scripts/resource-filter.mjs:15`。
