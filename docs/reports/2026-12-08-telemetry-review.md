# 遥测与故障上报联合审查（2026-12-08）

- **日期**：2026-12-08
- **对象**：`feat/telemetry` 分支 `3681f946`，范围与 `docs/plans/2026-11-29-telemetry-and-crash-reporting.md` §8–§9.5、`docs/plans/2026-12-03-native-crash-local-unwind.md` 一致
- **方式**：Claude 与 Codex 各自只读审查同一份文件清单（Codex 原文见 `2026-12-08-telemetry-review-codex.md`），Claude 再逐条核对 Codex 的结论；三条用脚本实测，其余为读代码确认或标明需实测
- **判断依据**：用户已定的规则（默认开启、只去凭证、回答与综述正文只随反馈上传、反馈独立于开关、不叠加防御层）不作为问题提出
- **状态**：问题已列出，尚未修复

## 1. 结论

共确认 13 项问题。其中 4 项属于高优先级，或违反用户已定的规则，或会泄露凭证、丢失大量数据：

1. Deep Research 的章节正文与摘要随默认 run 文件上传，违反「综述正文只随反馈上传」。
2. 删除排在末位的模型服务时，旧 API key 原文写进 `settings_changed`。
3. Mixpanel 在攒满 50 条时无限递归，整批事件丢失。
4. 用环境变量关闭遥测后，启动时仍会上传积压的 run 文件。

其余为中、低优先级。collector 尚未部署，第 6 项在部署前改即可。

## 2. 问题清单

### 高

**1. DR 章节正文与摘要进入默认 run 文件**（Codex 发现，已核对）
`RunRecord.ts:35` 按事件类型决定哪些载荷只留长度，名单里没有 `dr_writing_section` 与 `dr_progress`。写作阶段把整节正文写进 `dr_writing_section.text`（`Writer.ts:219`、`WriterSubsections.ts:116`），把最终摘要与可用性说明写进 `dr_progress.text`（`Writer.ts:549`）。本机库中带正文的 `dr_writing_section` 有 1,184 条，最长 28,894 字；`dr_progress` 有 142 条。因此一次普通 DR 的 run 文件实际上带着整篇综述。
反方向也有一处不一致（Claude 发现）：`DrEventRepository.ts:284` 的名单按类型和字段名判断，没有 `dr_ask_user`，于是 DR 向用户提的问题原文进入了 Mixpanel 的 `dr_event`，而 run 文件里的同一事件只留长度。
根因是两份名单各自维护，后来写作代码给新事件加了正文字段，两份名单都没跟上。修法：两处共用一条规则，以字段名（`text`、`content`、`markdown` 等）为准，不再按事件类型列举。

**2. 删除末位服务时旧 key 原文写进 `settings_changed`**（Codex 发现，读代码确认）
`Settings.ts:170` 的差异遍历遇到整个对象从有到无时，直接 `JSON.stringify` 旧对象，字段路径是 `llmProviders.<下标>`，凭证字段名判断不生效。此时数据库已更新，按值清洗读取的配置里已经没有这把 key，只有带固定前缀（`sk-`、`AIza` 等）的 key 能被正则清洗掉，无前缀的 key（例如部分自建网关、火山方舟）会原样留下。Mixpanel 属性截到 255 字节，但 Sentry 面包屑是完整的，会随之后任何一次错误报告发出。删除中间的服务不受影响（逐字段比较）；新增服务时新 key 已在配置里，按值清洗能挡住。检索、全文等其他带 key 的数组同样受影响。修法：在比较之前，先按 schema 把前后两份设置里的凭证字段替换掉。

**3. Mixpanel 攒满 50 条时无限递归，整批丢失**（双方都发现，Claude 实测）
`Mixpanel.ts:98` 在队列满 50 条时调用 `flush()`。`flush()` 在 `:104` 先调 `beforeFlush`（`Telemetry.ts:265` 的 `drainTallies`），然后才取走队列并设置 `sending`。`drainTallies` 对每个计数调用 `track`，`track` 又进入 `enqueue`；此时队列仍不少于 50 条，于是再次 `flush()`，又一次合并同一批尚未清空的计数，如此往复直到栈溢出。
实测（`CITEMINE_TELEMETRY_DEBUG=1`，1 条 API 计数加 50 条事件）：两次 `RangeError: Maximum call stack size exceeded`，50 条事件和计数事件到达 0 条，之后新加的 5 条正常发出，进程没有退出。几乎每个 API 请求都会留下计数，一次 DR 又会产生大量 `dr_event` 与 `llm_call`，所以这一路径在实际使用中常常触发，丢掉的正是最繁忙时段的数据，`delivery_failures` 也不会计数。正式发送路径同样递归，可能丢失，也可能带着重复的计数发出（推测，需实测）。修法：`flush()` 先取走队列和计数快照、设置 `sending`，再把计数直接并入本批，不再经过会触发发送的 `enqueue`。

**4. 环境变量关闭遥测后仍上传积压的 run 文件**（双方都发现，Claude 实测）
`Server.ts:146-167`：设置 `DO_NOT_TRACK`、`CITEMINE_TELEMETRY_DISABLED` 或 `CI` 时，`startTelemetry()` 直接返回，不会触发关闭回调，`dropQueuedRunFiles()` 也就不执行；`startRunUploads()` 不看开关，`sendAll()`（`RunUpload.ts:135`）把 outbox 里的文件全部发出。实测：outbox 中放一份上次会话留下的 `local/` run 文件，以 `DO_NOT_TRACK=1` 启动，`active` 为 false，本机模拟的 collector 仍收到了这份文件。collector 不可达（大陆网络、离线）或运行刚结束就退出时会产生积压，最多 200 MB。
Codex 补充一种情况：守护进程未运行时执行 `citemine telemetry disable`，CLI 会先以开启状态拉起守护进程，上一次的崩溃报告和积压文件会在关闭请求到达前发出。
修法：在唯一的出口 `sendAll()` 处判断，遥测未开启时跳过非 `feedback/` 文件；CLI 的关闭操作在守护进程未运行时直接写 `telemetry.json`。

### 中

**5. Sentry 附件不经过清洗**（双方都发现）
附件不经 `beforeSend`。`Startup.ts:86` 的 stderr 附件自行调用了 `scrubText`，`Runs.ts:202` 的 `papers.json` 没有，后者含每篇失败论文的原始错误文本，下载或出版社的报错可能带有 URL 里的 `api_key=`、`token=`。修法：在 `sentryCapture` 统一清洗文本附件，删去调用处各自的清洗。

**6. collector 的限流与解压没有实际上限**（双方都发现）
`collector/src/index.ts:57` 按客户端自报的安装 ID 限流，脚本每次换一个随机 UUID 即可绕过，没有全局上限，R2 的写入和存储费用由开发者承担。`:33` 把解压结果整段读入内存，8 MB 的 gzip 能解出远超 Worker 内存的内容。`RUNS.put` 不检查对象是否已存在，知道键名的人可以覆盖已有文件。修法：限流键加上 `cf-connecting-ip`，另设全局写入预算与 R2 生命周期规则；解压时按字节计数、超限即中止；写入改为对象不存在时才写（需先改第 7 项的键名，否则重新生成的文件会被拒）。另外，反馈文件可以伪造，§11.2 计划中让代理读取 R2 反馈时，文件内容须视为不可信数据。

**7. 重新生成与续跑覆盖 run 文件，旧评价留在新回答上**（Codex 发现，已核对）
重新生成和 DR 续跑沿用原来的查询 ID，run 文件键名为「模式/日期/安装 ID/查询 ID」，同一天内后一次执行会覆盖前一次的文件（连同 trace）。重新生成时 `clearQueryResults` 不清 `feedback` 表，旧回答的评价会显示在新回答上。修法：每次执行生成独立的执行 ID 用于命名 run 文件；重新生成时清掉该结果的评价。

**8. 调试模式仍会真实发送**（Codex 发现，读代码确认）
带真实 DSN 的构建加 `CITEMINE_TELEMETRY_DEBUG=1` 时，只有守护进程的错误事件在 `beforeSend` 里被拦下；Sentry Logs 走真实传输，页面拿到真实 DSN 并经隧道上报，outbox 积压照常上传。这与调试模式「只打印、不发送」的说明不符。修法：调试模式下 `telemetryKeys()` 一律返回空值，各通道自然只打印。

**9. 发行包里的 docext 与上传符号的不是同一次构建**（Codex 发现，需实测）
`package.yml:76` 从源码重新编译 docext 并打进安装包，dSYM / PDB / `.debug` 只由 `docext-publish.yml` 针对它自己那次构建上传。两次构建的 debug ID 很可能不同，安装包的原生崩溃将无法符号化。待真实 Sentry 项目建好后，用一次崩溃核对。

### 低

10. **局部变量采集实际没有启动**（Codex 发现，已核对）：SDK 11.20.0 的 `local-variables-async.js:61` 要求 `includeLocalVariables: true`，`Sentry.ts` 没有传，§8.2 所述的局部变量并未采集。若要打开，代价是调试器在每次抛出异常（包括被捕获的）时暂停主线程，每秒超过 20 次后降为只抓未捕获异常；不需要的话，删去该集成与文档中的说法即可。Claude 原先担心的「每次异常都暂停」因此并不存在，已撤回。
11. **关闭开关时 Sentry 会先把缓冲发完**（Codex 发现）：Mixpanel 关闭时丢弃队列，Sentry `close()` 却先 flush，两者不一致。开关在关闭过程中被再次打开的竞态，界面在保存期间禁用了开关，实际很难触发。
12. **反馈的「已发送」状态不可靠**（Codex 发现）：文件未能入队（超过 8 MB、写盘失败）或之后被 collector 永久拒收时，界面仍显示已提交。
13. **run 文件在任务结束时同步构建**（Codex 发现，需实测）：`onSettled` 在发出 `done` 之前同步读库、序列化、gzip、扫描 outbox，长 DR 可能推迟页面收到完成信号。可在 `TRACE=1` 下量一次。

另有两处属于语义选择，由用户决定：MCP 客户端自己设置的 `DO_NOT_TRACK` 不起作用，因为是否发送由守护进程的开关决定（双方都提到）；同一安装下以不同数据目录同时运行两个发行版守护进程时，两者各自持有开关状态、共用同一个 outbox（Codex 提出，这种情况很少见）。

## 3. 未采纳

- Codex 第 8 条后半部分，即持有远程 token 的调用方可借页面隧道向 Sentry 项目转发任意条目：持有 token 者本就能完全控制守护进程，这一层不构成新的威胁，按 12-03 不叠加防御层的决定不处理。
- Claude 原先关于局部变量采集带来性能开销的推测，见第 10 项，已撤回。

## 4. 双方各自的贡献

- 仅 Codex 发现：第 1 项主体（章节正文）、第 2、7、8、9、10、11、12、13 项。第 1 项和第 2 项是本轮最重要的发现，Claude 没有看到。
- 仅 Claude 发现：第 1 项的反方向（`dr_ask_user`）；第 3、4 项的实测结论（Codex 只验证了重入，没有观察到栈溢出与整批丢失）。
- 双方都发现：第 3、4、5、6 项，以及 MCP 的 `DO_NOT_TRACK`。

## 5. 确认没有问题的部分

凭证清洗覆盖了全部标记为 `secret` 的设置字段、代理密码和四个环境变量密钥；原生崩溃的同意状态保存在 `crash-reports/`，关闭后撤销；页面隧道只转发本构建的 DSN，事件条目在守护进程内清洗；在关于页关闭时，Mixpanel 丢弃队列，run 文件被删除，反馈文件保留；source map 只在 tag 构建中生成，上传后删除；遥测密钥只在 `refs/tags/` 构建中注入；Tracer 在内存中最多保留 20 份 trace；`/api/telemetry`、`/api/feedback` 与隧道都经过全局的 Host、Origin 和 token 校验。

## 6. 下一步

按第 2 节顺序修复第 1 至 8 项（第 6 项可与 collector 部署一起做），第 9 项待 Sentry 项目建好后实测；第 10 项与两处语义选择由用户定。
