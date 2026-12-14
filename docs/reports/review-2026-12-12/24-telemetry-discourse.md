# 遥测、故障上报、反馈与语篇标签模块 审查报告

审查基线：main，HEAD 76380914。范围：`src/Lib/Telemetry/**`、`src/Services/Telemetry/**`、`src/Services/Feedback/**`、`src/Types/Telemetry.ts`、`src/Lib/Server/LogRedaction.ts`、`src/Lib/Discourse/**`、`src/Providers/Discourse/**`、`src/Services/Discourse/**`。另外追了调用方：`Routes/Telemetry.ts`、`Routes/Feedback.ts`、`Server.ts`、`Lib/Logger.ts`、`TaskRegistry.ts`、前端 `Features/Telemetry/`。

方法说明：Sentry 相关结论多数用已安装的 `@sentry/node` 11.20.0 实际运行或读源码核实（探针与基准脚本只放在报告目录的临时文件里，仓库未改动）。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 2 |
| P2 | 6 |
| P3 | 9 |

总评：Mixpanel 与 R2 两条通道已按 12-09 收口，事件属性有 Zod 白名单，反馈通道独立于开关，网络失败不会抛到用户路径，队列有界。主要问题在 Sentry 通道：主机名没有被剔除，日志消息文本（论文标题、检索词）经面包屑与 Sentry Logs 外发，与 12-09 文档的"禁止外发"口径不符。语篇模块的主要问题是 `discourseModel()` 在没有可用模型时不缓存结果，且清单文件解析没有保护。

## 发现

### [TEL-01] P1 · 隐私（D/A） · Sentry 事件与日志携带本机主机名，`includeServerName: false` 被无记录地去掉

- 位置：`src/Lib/Telemetry/Sentry.ts:28-83`；`src/Lib/Telemetry/Scrub.ts:110-158`；对照 `docs/plans/2026-11-29-telemetry-and-crash-reporting.md:97,100`；`git show aab6ae7c -- src/Lib/Telemetry/Sentry.ts` 中 `-    includeServerName: false,`
- 证据：`Sentry.init` 没有传 `includeServerName: false`，也没有 `serverName`。`@sentry/node` 的 `NodeClient` 构造函数是这样取值的：

  ```js
  const serverName = options.includeServerName === false ? void 0 : options.serverName || process.env.SENTRY_NAME || node_os.hostname();
  ```

  `ServerRuntimeClient._prepareEvent` 把它写入 `event.server_name`。Sentry Logs 的每条日志也会被加上 `server.address` 属性（`node/build/cjs/index.js:3042-3046`）。我用同样的 `dataCollection` 配置做了探针，捕获一个异常后，`beforeSend` 收到的事件里是 `server_name: "OscardeMacBook-Air.local"`。`scrubEvent` 不处理 `server_name`，`beforeSendLog` 的 `scrubAttributes` 也不处理 `server.address`。
- 分析：11-29 计划 §2.5 明确写"不收…主机名、用户名"，并列出 `includeServerName: false`，还要求 `beforeSend` 删除 `server_name`。aab6ae7c 把 Sentry 改为收更多上下文时删掉了这一行，提交说明和后续文档（12-08 复查、12-09 收口）都没有记录这个决定。macOS 和 Windows 的默认主机名常含真实姓名（如 "张三的 MacBook Air"）。12-09 开关解耦后，用户关闭遥测或设置 `CITEMINE_TELEMETRY_DISABLED=1` 都不会停止 Sentry，所以每个官方构建用户的每条错误和 warn/error 日志都会带主机名。
- 建议：`Sentry.init` 加 `includeServerName: true` 的反面，即 `includeServerName: false`。同时在 `scrubEvent` 里 `delete event.server_name`，在 `beforeSendLog` 里去掉 `server.address` 属性作兜底。
- 置信度：高（已运行探针复现）。

### [TEL-02] P1 · 隐私（D） · 日志消息文本里的论文标题、检索词经面包屑、Sentry Logs 和崩溃附件外发

- 位置：
  - `src/Lib/Telemetry/LogBridge.ts:21-69`（只按字段名过滤，`msg` 整条保留）
  - 带研究文本的日志点：
    - `src/Services/Online/SearchDispatch.ts:262`：`` `${config.provider} query "${label.slice(0, 60)}" failed: ${err}` ``，`label` 就是改写后的检索词（`SearchDispatch.ts:168-171` 传入 `plain`）
    - `src/Services/Query/FtsSearch.ts:58`：`` `FTS query failed for "${label}"` ``，`label` 是检索短语（`FtsSearch.ts:147`）
    - `src/Providers/FullText/FullTextExtractor.ts:204,222`：info 级，含 `paper.title.slice(0, 50)`
    - `src/Services/Ingestion/AcquisitionPipeline.ts:116`：error 级，含论文标题
    - `src/Services/Online/OnlineSearch.ts:172`：warn 级，含论文标题
    - `src/Services/Zotero/Export.ts:144` 与 `Import.ts:174,191`：含论文标题
    - `src/Services/Query/DeepResearch/Writer.ts:178` 与 `WriterSections.ts:197`、`WriterSubsections.ts:306`：含综述章节标题
- 证据：`LogBridge.sentryLogStream` 对每条 info 及以上日志建一条面包屑，warn/error 另发 Sentry Log。`RESEARCH_TEXT_FIELDS` 只剔除结构化字段（`title`、`query` 等），`message` 原样进入 `breadcrumb.message` 和 `sentryLog(..., message, ...)`。`scrubEvent` 只清凭证和家目录。`Startup.ts:96` 的 `daemon-stderr.log` 附件取 stderr 末尾 8 KB，其中也是同样的日志行。
- 触发路径：任何检索源失败（`searchOneQuery` 的 warn，最常见）都会产生一条含检索词的 Sentry Log。其后同一进程的任意一次错误上报，都会带着最近 200 条面包屑，其中包括 `FullTextExtractor` 的 info 行（每篇论文一行）。
- 分析：12-09 文档 §4.1 表格对 Sentry 的"明确禁止外发"包含"用户提问与论文标题"，§4.4 第 4 点说剥离已知携带文本的日志字段"避免通过日志旁路泄露科研文本"。当前实现只管字段，不管消息。Sentry 不受遥测开关控制，所以关了"协助改进"的用户同样外发。检索词可能暴露未发表工作，这是项目对遥测"不收什么"最看重的一类（11-29 §2.5）。
- 建议：根治办法是日志点不要把研究文本写进消息，改成 `{ paperId }` 之类的标识加固定文案。至少先改 `SearchDispatch.ts:262`、`FtsSearch.ts:58` 和 `FullTextExtractor.ts`。兜底可以让 `LogBridge` 对 `module` 在白名单之外的 info 级消息只保留 `module` 与级别，不发 `message`。
- 置信度：高（代码路径均已读到）。具体外发条数取决于运行情况。

### [TEL-03] P2 · 隐私（D） · 页面端 Sentry 的 DOM 点击面包屑会带上 `title`、`aria-label` 里的回答标题

- 位置：`frontend/src/Features/Telemetry/Telemetry.ts:38-58`（`integrations: (defaults) => [...defaults...]` 保留默认 `Breadcrumbs`，`dom` 默认开）；带标题的元素：`frontend/src/Features/History/RecentQueryRow.tsx:21`（`<NavLink title={name}>`，`name = query.title ?? query.question`）、`RecentQueryRow.tsx:28` 与 `HistoryMenu.tsx:25`（`aria-label={label}`、`title={label}`，`label` 为 "管理回答：{{name}}"）、`MentionPanel.tsx:156`（`title={item.title}` 论文标题）
- 证据：`@sentry/browser-utils/build/esm/htmlTreeAsString.js:85-93` 对每个元素固定追加 `[aria-label="…"]`、`[title="…"]`、`[alt]`、`[name]`，浏览器端 `breadcrumbs.js` 的 `ui.click` 用它生成 `message`。页面事件经 `/api/telemetry/sentry` 隧道进入 `forwardSentryEnvelope`，只调用 `scrubEvent`（凭证与家目录），不处理面包屑里的这类文本。
- 触发条件：页面出现一次错误上报（渲染错误、5xx 请求），且之前点击的是历史列表项或其菜单按钮本身。点击子元素时 Sentry 按 80 字符上限截断祖先链，父级 `a` 的类名很长，通常被截掉，所以主要在点击元素自身时泄露。
- 分析：12-09 已让 `ui_clicked` 不读 DOM 文本，但同一份 DOM 文本还通过页面 Sentry 面包屑出去。回答标题由规划模型从提问生成，等同于提问原文。
- 建议：页面 `Sentry.init` 加 `beforeBreadcrumb`，对 `category` 以 `ui.` 开头的面包屑去掉 `message`，改记 `data-telemetry-id`；或把 `Breadcrumbs` 的 `dom` 关掉。
- 置信度：中（源码已核对，没有在浏览器里实际点出一条面包屑）。

### [TEL-04] P2 · Bug/隐私（A） · 遥测状态文件读不出来时按"已同意"处理，同意状态失败时放行

- 位置：`src/Lib/Telemetry/State.ts:19-28`
- 证据：

  ```ts
  } catch (err) {
    log.warn({ module: "Telemetry", path, err }, "Telemetry state file could not be read; using defaults");
    return telemetryStateSchema.parse({});
  }
  ```

  `enabled` 的默认值是 `true`（`src/Types/Telemetry.ts:13`）。
- 触发条件：`telemetry.json` 被截断、手工改坏，或将来版本写入了当前 schema 不接受的值（比如 `installId` 不是 UUID）。此时原来关闭遥测的用户在下一次读取时被当作开启，`startTelemetry` 会启动 Mixpanel，并重新生成安装 ID（`ensureInstallId` 读到 `installId: null`）。
- 分析：文件缺失时默认开启是文档确定的产品决定（11-29 §9.1）。文件存在但不可读，是另一种情况：用户的选择丢失而不是从未选择，应当不外发。
- 建议：文件存在但解析失败时返回 `{ enabled: false, installId: null, ... }`，并 warn；只有文件不存在才用默认值。
- 置信度：高（逻辑直接可见），触发概率低。

### [TEL-05] P2 · 隐私（D/#74） · 升级前遗留在 outbox 里的 `query`/`follow_up` 运行文件仍会被上传

- 位置：`src/Lib/Telemetry/RunUpload.ts:154-189`；`src/Lib/Telemetry/RunUpload.ts:195-200`（`startRunUploads` 在启动时立即 `flushRunFiles`）
- 证据：`sendAll` 的唯一过滤是 `holdRunFiles && !key.startsWith("feedback/")`，而 `holdRunFiles` 只在 `telemetryDisabledByEnv() != null` 时为真。其他情况下 outbox 里所有 `.json.gz` 都会发出。12-09 之前的版本在 collector 不可达时会把含提问原文、命中论文标题的 `local/…`、`deep_research/…`、`follow_up/…` 文件留在 `<telemetryDir>/telemetry-outbox/`。
- 分析：12-09 的收口只停止了新文件的产生（`Runs.ts` 里已没有 `queueRunFile`），没有处理已排队的旧文件。用户升级后第一次联网，旧文件会被发往 R2，与"R2 仅接收主动反馈"不符。官方发版尚未做，影响面目前限于开发与内测构建，发版后风险消失，所以定 P2。
- 建议：`sendAll` 只发 key 以 `feedback/` 开头的文件；`startRunUploads` 时删除其余文件并记 info。
- 置信度：中（代码路径明确，是否真有用户带着旧文件取决于发版前的测试分发情况）。

### [TEL-06] P2 · Bug/性能（A/B） · `discourseModel()` 在没有可用模型时不缓存，热路径上每次重读磁盘并反复写 warn/error

- 位置：`src/Providers/Discourse/DiscourseModel.ts:70-74`；调用方 `src/Routes/Discourse.ts:10`（前端每展开一条证据段落请求一次）、`src/Services/Query/DeepResearch/ToolSpecs.ts:340`（`resolveTools` 默认参数，每个代理角色每次构造工具表都调用）、`src/Routes/Queries.ts:574`、`DiscourseTagger.wake()`（`Ingestion.ts:244,419` 每入库一篇论文调用一次）
- 证据：

  ```ts
  let cached: DiscourseModel | null | undefined;
  if (cached === undefined && !localModelsInstalled("discourse")) return null;
  cached ??= readDiscourseModel(discourseModelDir());
  ```

  `??=` 在值为 `null` 时也会重新赋值（我用 `let c=null; c??=5` 确认结果是 5）。`readDiscourseModel` 在没有清单时返回 `null` 并 `log.warn("No discourse model is installed…")`，在文件缺失或标签不一致时返回 `null` 并 `log.error(...)`。
- 触发条件：`CITEMINE_MODELS_DIR` 指向一个没有 `discourse/` 的目录。这正是文档里服务器离线部署的做法（`Dockerfile:29`、`docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md:60`）。此时 `localModelsInstalled` 对非 `downloaded` 来源恒为真，early return 不生效，每次调用都读一次 `manifest.json`，并产生一条 warn。warn 会通过 `LogBridge` 变成 Sentry Log 和面包屑。下载来源下"已安装但契约不符"也是同样行为，且是 error 级。
- 分析：函数注释写的是"Read once, except while a download…has not delivered it yet"，实现与注释不符。结果是日志刷屏、每次同步读盘、Sentry Logs 配额被占。
- 建议：用独立的 `loaded` 标志，或者用 `cached === undefined` 判断后赋值（`if (cached === undefined) cached = read…`）。仍要保留"下载来源尚未安装时不缓存"的分支，只是不能把 `null` 当作"未读"。
- 置信度：高。

### [TEL-07] P2 · Bug（A） · `readDiscourseModel` 对 `manifest.json` 的 `JSON.parse` 没有保护，损坏的清单会抛进启动流程和入库流程

- 位置：`src/Providers/Discourse/DiscourseModel.ts:38`；调用链 `DiscourseTagger.wake()`（`DiscourseTagger.ts:150-160`）→ `startDiscourseLabelling()`（`Server.ts:217`）与 `requestDiscourseLabelling()`（`Ingestion.ts:244`、`:419`）
- 证据：`discourseManifestSchema.safeParse(JSON.parse(readFileSync(manifestPath, "utf8")))`。`JSON.parse` 抛 `SyntaxError` 时没有 catch。`wake()` 里 `discourseModel()` 在 `draining = true` 之前同步执行，异常直接向调用方传播。
- 触发条件：清单存在但内容不是合法 JSON，实际只可能出现在 `CITEMINE_MODELS_DIR` 用户自管目录（下载来源的文件在 `localModelsInstalled` 里校验过 sha256）。结果：守护进程启动时 `startDiscourseLabelling()` 抛出，`startServer` 失败；或者某篇论文入库在已写库之后、`finally` 之前抛错，导致该篇入库被报告为失败。
- 分析：设计目标是"没有可用模型时句子标注关闭，其余不受影响"（`DiscourseModel.ts` 文件头注释）。其他失败分支都返回 `null` 并 log，唯独这一处抛异常。
- 建议：把 `JSON.parse` 放进 try，失败时 `log.error` 并返回 `null`；或先 `safeParse` 一个 `z.string().transform(JSON.parse)` 的 schema。
- 置信度：高。

### [TEL-08] P2 · 性能（B） · `queryRunSettled` 在遥测关闭且无错误时仍完整读取整次运行

- 位置：`src/Services/Telemetry/Runs.ts:98-120`
- 证据：第 102 行 `const stored = getQueryWithContexts(run.queryId);` 在第 120 行 `if (!telemetryOn && !reportError && !severeDegradation) return;` 之前。`getQueryWithContexts`（`QueryRepository.ts:513-560`）读取全部 `contexts` 整行、论文摘要、媒体行。`stored` 在提前返回的路径上只用于算 `outcome`，而 `outcome` 只传给 `takeRunMetrics` 的 `finalOutcome`，该结果在提前返回时被丢弃。
- 影响：每次快搜、DR 结束（`TaskRegistry` 的 `setImmediate` 里，主线程同步执行）都做一次与结果无关的大读取。关闭遥测的用户占比不会小，且 12-09 之后这类用户还保留 Sentry。DR 运行的 `contexts` 行数可达数百。
- 建议：先判断 `telemetryOn || reportError || severeDegradation` 的可提前确定部分。`severeDegradation` 只依赖 `metrics.degradations`，可以先 `takeRunMetrics` 再决定是否读库；`outcome` 只在需要上报时再计算。
- 置信度：高（顺序明确）；耗时量级没有实测，所以不标 P1。

### [TEL-09] P3 · 性能（B） · FTS 触发器对 `retrieval_views` 的任意 UPDATE 都重建索引条目，语篇掩码更新因此被放大

- 位置：`src/DB/Seed.ts:91-94`（`rv_fts_update AFTER UPDATE ON retrieval_views`）；触发方 `src/Services/Discourse/DiscourseRepository.ts:118-120,148`
- 证据：`saveLabels` 在一个事务里先 `UPDATE ... SET discourse_mask = 0 WHERE work_id = ?`（整篇所有视图），再对每个有掩码的视图逐行 UPDATE。触发器不带 `OF content`，每次都执行一次 FTS `'delete'` 加一次插入。我用 1500 行、每行约 1 KB 的内存库测了与此等价的 2100 次更新：触发器不限列 53 ms，限定 `UPDATE OF content` 为 1 ms。`recomputeDiscourseMasks`（脚本）会对全库所有已标注视图做同样的整表重写。
- 分析：单篇影响在十几到几十毫秒，同步阻塞事件循环，对 5 小时的全库回填影响很小，因此 P3。但这是纯浪费，且让 FTS 段碎片更多。
- 建议：触发器改成 `AFTER UPDATE OF content ON retrieval_views`（`Seed.ts` 的 `CREATE TRIGGER IF NOT EXISTS` 不会替换已有触发器，需要走 `DB/MigrationRunner`，按 DB 规范经 `Schema.ts` 与迁移处理）。
- 置信度：高（有测量）。

### [TEL-10] P3 · Bug（A） · `redactHomeDir` 的通用正则误伤 URL 路径，同时对双反斜杠路径失效

- 位置：`src/Lib/Telemetry/Sanitize.ts:48`
- 证据：我用 `Scrub` 里的同一组正则测试：
  - `GET http://127.0.0.1:23119/api/users/0/items?limit=1 -> 500` 变成 `GET http://127.0.0.1:23119/api~/items?limit=1 -> 500`。正则带 `i` 标志，`/Users/` 匹配了 Zotero 本地 API 的 `/api/users/0`（`Providers/Zotero/Client.ts:31`）。
  - `https://example.org/home/dashboard` 变成 `https://example.org~`（`\/home\/[^/]+` 没有锚点）。
  - `path: 'C:\\Users\\张三\\Documents\\a.pdf'`（消息里是 JSON 转义后的双反斜杠）不被替换，因为 `[^\\/…]+` 在 `Users\\` 之后遇到第二个反斜杠，匹配为空。
- 影响：Zotero 报错在 Sentry 里被改坏，不利于排障（12-09 设计强调保留完整路径结构以便排障）。双反斜杠情形可能漏掉 Windows 用户名，但需要错误文本里嵌了 JSON 序列化后的路径，我没有在现有代码里找到稳定的触发点，所以只当作低概率项。
- 建议：正则要求前一个字符是行首、空白、引号或盘符冒号（`(?<![\w.])`），去掉 `i`，对 `(?:\\{1,2}|\/)` 容许双反斜杠。URL 中的路径用 `://` 之后的片段先排除。
- 置信度：高（误伤已复现）；漏洞部分置信度低。

### [TEL-11] P3 · Bug（A） · 旧语篇线程的迟到 `exit` 事件会拒绝新线程的在途批次

- 位置：`src/Providers/Discourse/DiscourseThread.ts:215-219,226-234`
- 证据：`fail(thread, error)` 的最后一行 `for (const batch of [...pending.values()]) batch.reject(error)` 针对全局 `pending`，不区分批次属于哪个线程。看门狗路径是 `fail(old)` 后 `void old.terminate()`（`:75-76`），`running` 已置空，下一批会启动新线程；之后旧 worker 的 `exit` 事件到达，执行 `fail(oldThread, err)`，此时 `running !== oldThread`，但仍然拒绝了新线程的在途批次。
- 触发条件：旧线程卡在原生推理里，`terminate()` 延迟很久才完成，而 `DiscourseTagger` 在 30 秒后重试启动了新线程并有批次在途。
- 影响：在途那批被拒为 `DiscourseUnavailableError`，该篇论文回到 `pending`，之后再试，无数据损坏。
- 建议：给 `PendingBatch` 记录所属的 `Worker`，`fail(thread, …)` 只拒绝属于该线程的批次。
- 置信度：中（时序推导，没有实际复现）。

### [TEL-12] P3 · Bug（A/#41） · `stage_trace` 到 60 条后静默丢弃，最后的终止条目也会被丢

- 位置：`src/Lib/Telemetry/RunAccumulator.ts:14,155-158,505-510`
- 证据：`pushStageTrace` 在 `length >= 60` 时直接 `return`。`takeRunMetrics` 把当前打开的阶段以 `finalOutcome`（`error`/`cancelled`）补进去时也走这个函数。
- 影响：设计的目的是"还原卡点"（12-09 §3.4）。轮数调高的 DR 运行阶段切换超过 60 次时，最关键的终止阶段条目被丢。`last_stage` 仍然正确，所以影响有限。
- 建议：超过上限时保留首 N−1 条加最后一条，或把终止条目绕过上限。
- 置信度：中（默认 `maxRounds: 2` 下很难达到 60，需要用户调高轮数）。

### [TEL-13] P3 · 性能（B） · 每次清洗都会同步读取并解析全部设置，注释说的是"每次变更读一次"

- 位置：`src/Lib/Telemetry/Scrub.ts:23-45`；`src/Services/Settings.ts:464-483`（`configuredSecrets` → `getStoredWithVersion` 查库并 `storedSettingsSchema.parse`）
- 证据：`redactor()` 每次调用都执行 `secretsProvider()`，缓存只避免了重建正则。调用点：`Mixpanel.push` 每个事件一次、`beforeSendLog` 每条日志两次（`scrubSentryText` 默认参数加 `scrubAttributes`）、`scrubEvent` 每个事件一次。默认设置解析一次约 0.08 ms，供应商多时会更多。
- 影响：日志风暴时（每篇论文一条 warn）每条日志两次查库加解析。量级小，P3。
- 建议：`beforeSendLog` 里只取一次 `redactor()` 并传给两个调用；或在 `saveSettings` 时让 Scrub 失效缓存，调用时不再读库。
- 置信度：高。

### [TEL-14] P3 · 性能（B） · `LogBridge` 在 Sentry 未启用时仍逐行解析每条日志

- 位置：`src/Lib/Telemetry/LogBridge.ts:47-71`；注册处 `src/Lib/Logger.ts:67`
- 证据：`write` 先 `JSON.parse(line)`、`Object.fromEntries`、遍历字段，最后才由 `sentryBreadcrumb` 检查 `active`。`Logger.ts:63` 的注释说"it does nothing while Sentry is off"。
- 建议：在 `write` 开头检查 `isSentryActive()`，未启用时直接返回（需要避免循环依赖，可以由 `Sentry.ts` 导出）。
- 置信度：高；影响很小。

### [TEL-15] P3 · 规范（D/原则 12） · 用错误消息子串控制重试逻辑

- 位置：`src/Services/Discourse/DiscourseTagger.ts:188`
- 证据：`!err.message.includes("could not be loaded") && unavailableRetries < 1`。消息文本来自 `DiscourseThread.ts:195` 的模板字符串。
- 分析：控制流依赖自然语言消息，改文案会静默改变行为。`DiscourseUnavailableError` 可以带一个 `reason` 字段（`"load_failed" | "stalled" | "stopped"`）。
- 置信度：高。

### [TEL-16] P3 · Bug（A） · `startTelemetry` 在 `await` 之前判断状态，并发调用会重复初始化

- 位置：`src/Lib/Telemetry/Telemetry.ts:127-182`
- 证据：`wantUsage`、`wantSentry` 在第 128-129 行计算，之后 `await citemineBuildId()`（SEA 构建下对整个可执行文件求 sha256，耗时可观），`telemetryStarted = true` 与 `active = true` 要到之后才置位。两次几乎同时的 `setTelemetryEnabled(true)`，或启动时的 `startTelemetry()` 与 About 页开关，会都通过判断：创建两个 `MixpanelSink`（第一个被覆盖但定时器仍在，持续把共享的聚合计数发出去）、`Sentry.init` 调用两次。
- 影响：界面在保存期间禁用开关（12-08 复查第 11 项已提到类似竞态），触发难度高。
- 建议：把 `startTelemetry` 包成单飞（保存进行中的 promise）。
- 置信度：低。

### [TEL-17] P3 · 规范（C） · 12-09 之后遗留的陈旧注释与未使用的取值

- 位置：`src/Types/Telemetry.ts:3-7,75-77`（头注释仍写"run files (each finished search, Deep Research run or follow-up…)"，`runKindSchema` 仍含 `"query"`、`"follow_up"`）；`src/Lib/Telemetry/RunUpload.ts:49`（`mode` 注释仍写"The search mode, 'follow_up' or 'feedback'"）；`src/Lib/Telemetry/Sentry.ts:6-9`（"Only credentials are removed"，实际还替换了家目录用户名）
- 证据：`grep -rn "queueRunFile" src` 只有 `Feedback.ts` 一处调用，`kind: "feedback"`。
- 分析：`"query"`、`"follow_up"` 已无任何构造点，属于半成品清理（原则 3）。同时它们让 [TEL-05] 的旧文件看上去仍是合法类型。
- 建议：`runKindSchema` 缩为 `z.literal("feedback")` 或直接删掉 `kind` 的联合；更新三处注释。
- 置信度：高。

## 已检查未发现问题的方面

- 遥测开关范围：`setTelemetryEnabled(false)` 后 `track`、`recordProviderAttempt`、`recordApiRequest`、`reportStartup`、`reportMachine` 都以 `isTelemetryActive()` 或 `mixpanel == null` 提前返回；`CITEMINE_TELEMETRY_DISABLED` 与 `CI` 同样生效。R2 上只有 `feedback/` 文件，`Runs.ts` 已不再排队运行文件。Sentry 与原生崩溃在开关关闭后仍保留，这是 12-09 §12 记录的用户决定，没有当作缺陷。
- 网络失败不进入用户路径：`MixpanelSink.enqueue` 只入队、不 await、不抛；`send` 单次 5 秒超时，失败只计数、首次 warn，后续降为 debug，不重试；队列上限 500，丢弃最旧的；批大小 50、分块 2000 与 Mixpanel 限额一致。`RunUpload` 失败后只留文件，10 分钟再试，outbox 上限 200 MB，一个失败就整轮 `return`，不会重试风暴。`flushTelemetry` 与 `shutdownTelemetry` 都有超时。
- 凭证清洗：`createLogRedactor` 覆盖按值替换（含 URL 编码）、Bearer、Basic、URL 内联凭证、常见前缀 key、URL 查询参数里的 `key`/`api_key`/`token`/`password` 等；`CREDENTIAL_KEY` 按字段名整值替换；配置的密钥来自 schema 的 `secret` 元数据（`configuredSecrets`），`insttoken`、Unpaywall 的 `email` 等都在内。`scrubEvent` 覆盖消息、异常值、栈帧路径、面包屑、`extra`、`contexts`（含 `extraErrorData` 生成的上下文）与请求头；`sentryCapture` 对文本附件单独清洗；页面事件经隧道同样走 `scrubEvent`。
- Sentry SDK 采集面：`dataCollection` 已关闭 `httpBodies`、`urlQueryParams`、`genAI`、`mcp`、`databaseQueryData`、`stackFrameVariables`，`defaultIntegrations: false`，`childProcessIntegration` 不带参数，没有 HTTP 服务端集成，因此事件里不会有 `request` 请求体。
- Mixpanel 属性：`eventPropertiesSchema` 限定为扁平标量与标量列表，键名正则限制，字符串按 UTF-8 字符边界截断，所有属性再过一次 `redactor`。`Runs.ts`、`Startup.ts`、`Feedback.ts` 里的 `track` 调用逐个核对过，没有提问、标题、库名、原始路径、原始 URL。`MCP/Telemetry.ts` 只发白名单参数且字符串不超过 32 字符。
- `RunAccumulator` 内存：`MAX_TRACKED_RUNS = 100` 有界淘汰；`queryRunSettled`、`followUpSettled`、`ingestSettled`、`reindexSettled`、`explainSettled` 都先 `takeRunMetrics` 再决定是否上报，运行结束即清理；各路由的 `initRunMetrics` 与 `onSettled` 成对出现（Zotero 的 import 与 sync 路径、MCP ingest 的 `finally` 已核对）。
- 语篇运行时：线程懒启动（#61）；ONNX 会话经 `docext.createSession` / `runSession`，线程结束时由 docext 释放；批大小 32、按长度排序；`DiscourseTagger` 一次一篇、每 96 句一条消息，前台检索时暂停；阈值来自模型自带的 `manifest.thresholds` 而非硬编码（#87），标签顺序与 `DISCOURSE_FUNCTIONS` 不一致时拒绝加载；`SPAN_BATCH = floor(900/7)` 与 7 列一致；读取使用列投影；`saveLabels` 在单个事务里完成且事务内无网络 I/O；看门狗与崩溃隔离（`quarantinePoisonWorks`）逻辑自洽。
- 反馈：`Feedback.ts` 不依赖遥测开关；文件未能入队时按 500 报错，不记为已发送；`feedback` 表有 `ON DELETE CASCADE`，仓库层用列投影与 Zod 解析。
- 取消信号：本范围内没有 `withRetry` 或 `Promise.allSettled` 用法，不涉及 #8。

## 说明

- 审查期间我在报告目录写了若干探针与基准脚本，还曾在仓库根目录临时放过两个 `.tmp-bench` 文件，均已删除。`git status` 里仓库根目录有 `DB`、`Registry`、`Types`、`check`、`svc` 五个未跟踪的小文件（修改时间 12-12 22:35–22:40）。我没有有意创建它们，也没有改动或删除，请主会话自行确认来源。
