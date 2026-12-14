# 核对结论（主代理逐条复核）

图例：✅ 接受（已亲自核实）｜⚠️ 部分接受（调整严重度或范围）｜❌ 驳回（附理由）

## 07 判读、仓储与追问（QS2）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| QS2-01 | ✅ | P1 | `generateId()` 产出 `ctx-xxxxxxxxxxxx`，`evidence_objects` 20.2 万行全为 `ctx-` 前缀、无 UUID 旧格式；工具侧以 `objectId`（即 `ctx-…`）为键，`reservePassage` 却去前缀。只读查库复现：`fu-1794103455150-wo08id` 中 `ctx-c1873d04cd04` 页面 rank 6、追问存 20 |
| QS2-02 | ✅ | P1 | 宽限期中止的是 `readByAnswer=1` 段落；前端唯一调用 `scope:"unread"`（`Stream.ts:77`），`"missing"` 仅出现在 cancelTask；`count` 用全部 explainCount |
| QS2-03 | ✅ | P2 | `askAspects` 用 `input.signal`，`await aspects` 在 `explainEvidence` 之前且不受 grace 约束；`CALL_TIMEOUT_MS=120s`×3 次 |
| QS2-04 | ✅ | P2 | `earlier` 过滤 `status==="done"`，而取消轮次经 `cite(draft)` 保存证据，前端 `useFollowUps` 平铺全部轮次证据 |
| QS2-05 | ✅ | P2 | 第二阶段 `analysis: undefined`、`question: query.question`；第一阶段用 `plan.questionAnalysis` 与 `judgedQuestion`；`queries` 无问题分析列 |
| QS2-06 | ✅ | P3 | 第二阶段只 `write` 不 `setQueryRationaleNotice`，也不清旧提示 |
| QS2-07 | ✅ | P3 | 自定义 `shouldRetry` 覆盖 `defaultShouldRetry`，丢掉 `!err.retryable` 判断 |
| QS2-08 | ✅ | P3 | `meta-` 行 664 条 `work_id` 为空，回放 `fulltextSource` 为 null，前端 `passageIsAbstract` 依赖 `"abstract_only"`（`objectType` 为 `text`，不触发另一条件） |
| QS2-09 | ✅ | P3 | `explainWithRecheck` 仅 `scripts/experiment-judge-stability.ts` 调用，与线上 `recheckOne` 并行实现 |
| QS2-10 | ✅ | P3 | 纯函数位于 Service 文件；低优先级 |
| QS2-11 | ✅ | P3 | `recheckOne` 吞错返回 false，`outcome.error` 不含复查失败原因 |

## 31 全仓禁止模式扫描（X1）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| X1-01 | ✅ | P1 | `Papers.ts:496` `entry.name.endsWith(".pdf")` 区分大小写；前端 `usePaperUpload.ts:130` 用 `toLowerCase()` |
| X1-02 | ✅ | P2 | `Paths.ts:119-130` 指针文件损坏时静默回落默认目录，无日志 |
| X1-03 | ⚠️ | P3 | 结构属实（`clearInterval` 不在 finally）；pMap 回调全包 try/catch，`reuseIndexedWork` 同步抛错概率很低，降为 P3 |
| X1-04 | ✅ | P2 | `QueryStore.ts:95`、`Turn.ts:110` 的 `as unknown as`，同文件其他事件已用 safeParse；`apiFetch` 的 `as T` 仅记录不判定 |
| X1-05 | ✅ | P2 | `extractStats` 的 `as unknown as AgentLoopStats` 属实，`AgentLoopStats` 为手写 interface |
| X1-06 | ✅ | P2 | `CLI/Settings.ts` 63 处 ` as `；`CLI.ts:168` `(x as string) ?? y` |
| X1-07 | ✅ | P2 | `/pair` 内联 schema + `catch {}` 统一转 403；`Bridge.ts:240` 的「Use the CiteMine extension to pair」错误也被改写成「code incorrect」 |
| X1-08 | ⚠️ | P3 | 截断属实，但 `docs/plans/2026-04-27-context-compaction-redesign.md` §6.3 明确记为有意决定；`summarizerCtx` 保护与之同批提交（`6698507e`），并非后加。转为「复核建议」，不作缺陷 |
| X1-09 | ✅ | P2 | 14 个超 600 行文件属实；未登记者需拆分或补登记 |
| X1-10 | ✅ | P2 | `AgentLoop.ts:619` `Promise.race` 超时后 `executeTool` 无独立 AbortController 继续运行 |
| X1-11 | ✅ | P2 | 上传先 `formData()` 后检查大小，无 `bodyLimit`；本机绑定，P2 合理 |
| X1-12 | ✅ | P2 | `normalizeLinkedPublications` 保持 API 原序；`WriterSectionShared.ts:57` `.slice(0, 8)` 不做 RESULT 优先，`ClinicalTrialsFormat.ts:326` 已有该逻辑（原则 5） |
| X1-13 | ✅ | P3 | `as unknown as Record` 读 usage 扩展字段属实；降为 P3（无功能后果） |
| X1-14 | ✅ | P2 | `GlmOcr.ts:93` 串行 `downloadImage` 无 signal；`PaddleOCR.ts:191 saveImages` 签名无 signal |
| X1-15 | ⚠️ | P3 | TaskRegistry 观察者吞错、EmbeddingProvenance、ToolSpecs、WriterReview:417/694、QueryExecutor:686、SearchPage:258 属实；`Server.ts` 关机路径与 CLI 自动回复可接受，剔除 |
| X1-16 | ✅ | P3 | `PaperTools.ts:161` 唯一 TODO 无追踪条目 |
| X1-17 | ✅ | P3 | 17 个文件首行整文件禁用 non-null 规则，`WriterSections.ts` 仅 2 处 `!.` |
| X1-18 | ✅ | P3 | `WafInputs` 与 `wafInputsSchema` 重复且 `as WafInputs`；`TrialAnalysis`/`TrialAeGroup` 手写；`Platform.ts` 与 `updater.ts` schema 重复 |
| X1-19 | ⚠️ | P3 | 合并入 X1-13 同类处理；`PONode` 通用节点可接受 |
| X1-20 | ✅ | P3 | `AgentLoopSupport.ts:74` 手写可取消 sleep，与 `abortableSleep` 重复，`new Error("aborted")` 非 AbortError；`UserInteraction` 监听器不移除 |
| X1-21 | ✅ | P2 | 已读 `backend.ts`：守护进程由 SEA `serve --daemon` 独立启动，不随 Electron 退出。`restart-app` 不看 409 即重启，忙时新窗口重连旧守护进程，切换数据目录不生效；`updater.stopDaemonIfIdle` 把超时当 stopped。升为 P2 |
| X1-22 | ✅ | P3 | `ClinicalTrialsFormat.ts:100-101` 无 "+N more" 标记 |
| X1-23 | ⚠️ | P3 | `Ingestion.ts:71,98,313,325`、`Reextraction.ts:111` 取整行属实；单行按主键/哈希读取，性能影响小 |
| X1-24 | ✅ | — | 根目录 `DB`、`Registry`、`Types`、`check`、`svc` 五个未跟踪文件，内容为 `LIB-`、`PROV-` 等审查笔误；需用户确认后删除 |

## 25 浏览器连接器与本地模型下载（CON）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| CON-01 | ⚠️ | P2（需用户定威胁模型） | `localConnectorId` 只校验 `chrome-extension://[a-p]{32}`；830fcfd4（12-03）有意放开免配对。属设计取舍，转为决策项 |
| CON-02 | ✅ | P2 | `Bridge.ts:61` 模块加载时 `parse` 抛错即守护进程起不来；`saveConnectors` 直接 `writeFileSync` |
| CON-03 | ✅ | P2 | 与 X1-07 合并；另确认 `connectors.push` 先于 `saveConnectors()` |
| CON-04 | ✅ | P2 | `restartLocalModelDownload` 先置空 `running` 再 abort；`extractionModelsReady` 每 500 ms 见 `running==null` 即启动 |
| CON-05 | ✅ | P2 | 正向 `hostname.replace(/\./g,"-")` 不转义原有 `-`，反向 `replace(/-/g,".")` 有损；`thieme-connect.de` 在 `PROXY_PUBLISHERS` 内；两份实现同缺陷 |
| CON-06 | ⚠️ | P3 | 每秒一轮、仅哈希去重属实；单任务最长 120 s，影响有限 |
| CON-07 | ✅ | P3 | `parts` + `Buffer.concat` 双份内存属实；本机单用户，降为 P3 |
| CON-08 | ✅ | P2 | 与 X1-07 合并；`Imports.ts:65` `as NonNullable<...>` 属实 |
| CON-09 | ⚠️ | P3（待实测） | 推理成立但未实测；回环 HTTP/1.1 6 连接限制需验证 |
| CON-10 | ⚠️ | P3 | 回退取首个 `doi.org/10.` 链接属实，仅在无 meta DOI 时触发 |
| CON-11 | ✅ | P3 | `test-browser-connector` 未接入 `package.json` 与 CI |
| CON-12 | ✅ | P3 | 500 条上限只清 24 h 前记录 |
| CON-13 | ✅ | P3 | `repairCorruptedModelGroup` 在 `await fileSha256` 前读、后写 `.checked.json` |
| CON-14 | ✅ | P3 | `stopLocalModelDownloadForTest`/`clearModelRepairCooldownForTest` 无调用方；`connectionError` 无读取方；`GET /next` 去留需对照扩展 |
| CON-15 | ✅ | P3 | 心跳一次失败即 `controller.abort()`，无原因 |
| CON-16 | ✅ | P3 | `host_permissions` 含 `http://*/*` |

## 05 Lib/Report 报告组装（RPT）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| RPT-01 | ✅ | P1 | 本地复现：`A["IC50 (nM)"]` → `A[“IC50 (nM)”]`；`typeset` 对整章调用 `pairStraightQuotes`，无围栏判断 |
| RPT-02 | ✅ | P1 | 本地复现：`［E1,E2］` 原样通过 `remapShortCitationsStrict`（引用静默丢失）；`[E1，E2]` 抛 retryable 整章重写 |
| RPT-03 | ✅ | P1 | 本地复现：`HANDOFF_START` 在 94 字符处，剥离后仍含标记 |
| RPT-04 | ✅ | P2 | `WriterSections.ts:183-192` 先 `remapShortCitationsStrict` 再 `settleEmbeddedBlocks`；`figureRuleIssue` 查 `SHORT_TAG`，`boxRuleIssue` 未传 `allowCanonicalCitations`。**旁证**：`docs/reports/2026-12-10-remote-phase1-and-dr-validation.md` 第 5 条「3 个 callout box 与 1 个图注未带 `[E#]` 引用，可纳入后续提示词微调」正是这一误报，被误判为提示词问题（原则 1） |
| RPT-05 | ✅ | P2 | `FENCE_WITH_CAPTION` 图注要求 `\n` 结尾 |
| RPT-06 | ✅ | P2 | 本地复现：Mermaid 内 `A[2018]` 触发 `invented pre-assembly numbered citations` |
| RPT-07 | ✅ | P2 | 与 RPT-02 合并修复（validator 先 `normalizeCitationBrackets`） |
| RPT-08 | ✅ | P3 | 无 `work-` 前缀 ID 生成点（`generateId` 产 `ctx-`） |
| RPT-09 | ✅ | P3 | 手抄规范 ID 正则；现无触发 ID |
| RPT-10 | ✅ | P3 | `replace(re, heading)` 字符串模板展开 `$&` |
| RPT-11 | ✅ | P3 | `validateFigures`、`Assembly.countWords` 无调用方；`plannedFigureNumber` 仅脚本引用 |
| RPT-12 | ✅ | P3 | 首个匹配落点，最短 4 字符 |
| RPT-13 | ⚠️ | P3（待定） | 可能为有意区分数据页，需看快照是否可区分 |
| RPT-14 | ❌ | — | 报告自述合规；动态 import 白名单不含它，属性能记录非缺陷 |

## 32 架构分层与重复实现（X2）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| X2-01 | ✅ | P2 | `Reextraction.ts:187` 删 views（级联删 `paper_discourse_spans`）后不调 `requestDiscourseLabelling`，`discourse_status` 保持 `ready`；仅 `scripts/reextract-works.ts` 触发 |
| X2-02 | ✅ | P2 | `MinerU.ts:186` 轮询 `http.fetch` 无 signal，`:375` 本地 `sleep` 不可中断，`requestUploadUrl` 无 signal |
| X2-03 | ✅ | P2 | `Assembly.ts:53` `.replace(/<[^>]+>/gu," ")` + 先 `&amp;` 后 `&lt;` 二次解码；`plainMetadataText` 已有正确实现；本库现无触发样本 |
| X2-04 | ⚠️ | P3 | 三套 DOI 规范化分叉属实；本库 `works.doi` 带前缀为 0 条，降为 P3 |
| X2-05 | ⚠️ | 决策项 | 两处注释各自声明政策（在线「无数据排除」、本地「lenient」），需用户定语义 |
| X2-06 | ✅ | P2 | `getPaperCitations` 写死三家并忽略 `enabled`；`getPaperReferences` 走 `referenceSources()` |
| X2-07 | ✅ | P2 | 编排层 `db.*` 与 `library_works` 内联插入属实 |
| X2-08 | ✅ | P2 | `DB/Seed.ts:12,14,16` import `Services` |
| X2-09 | ✅ | P2 | `Coordinator.ts:144` 兜底仅 `stripMarkdownFences`（`Redecompose.ts:126`），前导说明文字时 `jsonrepair` 得数组 |
| X2-10 | 🔁 | — | 与 X1-09 重复 |
| X2-11 | ✅ | P3 | `SearchDispatch` 纯函数与类型再导出 |
| X2-12 | ✅ | P3 | `Tracer`、`ModelCapabilities`、三个在线 OCR 为取 `DATA_DIR` import `DB/Client`（加载即开 SQLite） |
| X2-13 | ✅ | P3 | 文档化需求，无环 |
| X2-14 | ✅ | P3 | `Settings.ts:24` ↔ `ProviderInstances.ts:3` 互相 import |
| X2-15 | ✅ | P3 | `Types` → `Lib` 反向 import |
| X2-16 | ✅ | P3 | `OCR.ts:226` 按 `local_docling` 名字分支 |
| X2-17~X2-22 | ✅ | P3 | 客户端放置、入库双份映射、小工具副本、AbortError 散落、路由直连 S2、纯函数位置 |
| X2-23 | ✅ | P3 | 只需补文档例外 |
| X2-24 | ❌ | — | 文档已记录（与 X1 扫描结论一致） |
| X2-25 | ✅ | P3 | 透传再导出 |

## 27 前端搜索页与组件（FE2）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| FE2-01 | ⚠️ | P2（安全） | `Markdown.tsx:360` img 放行任意 `src`，前端与 Electron 无 CSP（仅 `loading.ts`）。需提示注入才触发，本库回答与证据中 `![…](http…)` 为 0 条，降为 P2 但列入安全优先 |
| FE2-02 | ✅ | P2 | `SearchPage.tsx:56-66` `useQueryStore()` 无 selector；`Markdown.tsx:427` `rehypePlugins` 每次新建数组 |
| FE2-03 | ✅ | P2 | `EvidenceCard.tsx:81`、`ReferenceEntry.tsx:55` `onKeyDown` 未判断 `event.target === currentTarget` |
| FE2-04 | ✅ | P2 | `headingId` 不去重，`readOutline` 加 `-N` 后缀 |
| FE2-05 | ✅ | P2 | 追问任务默认 `buffered`，`MAX_BUFFER=500`，超 1000 截为 500；路由注释「答案由 deltas 重建」 |
| FE2-06 | 🔁 | P2 | 与 X1-15（SearchPage:258）合并 |
| FE2-07 | ✅ | P3 | 有意 best-effort，补 warn 即可 |
| FE2-08 | 🔁 | — | 与 X1-09 重复 |
| FE2-09 | 🔁 | — | 与 X1-04 重复 |
| FE2-10~FE2-18 | ✅ | P3 | 已抽查 FE2-12（`window.open` 无协议校验，桌面壳拦截）、FE2-18（`turn.id==null` 时只改本地状态）属实 |

## 16 临床与科学数据库（DOM2）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| DOM2-01 | ✅ | P2 | `databaseJson` 的 `z.json().parse` / 各库 `.parse` 抛裸 ZodError；`App.ts:139` 映射 422，`formatToolError` 对 ZodError 提示「修参数重试」；`counted()` 未转换 |
| DOM2-02 | ✅ | P2 | `trialSectionContent` 末尾 `JSON.stringify(t)` 含 `rawRecord`；`DomainReference.ts:73` 已有剥离写法可复用 |
| DOM2-03 | ⚠️ | P3（待实网） | 代码路径属实；PubChem/Reactome 404 语义未实测 |
| DOM2-04 | ⚠️ | P3（待实网） | `view=full` 属实；含数据表与否未实测 |
| DOM2-05 | ✅ | P2 | `rawDateStruct` 仅 `date`、`enrollmentInfo` 仅 `count`、全仓无 `whyStopped`/`nonInferiority`；`rawRecord` 保底，默认视图误导 |
| DOM2-06 | ✅ | P2 | `TrialSearchParams` 与 `searchTrialsBodySchema` 重复，入口校验重复 |
| DOM2-07 | ✅ | P3 | jRCT 主路径与 portal 抽取重复；分叉属实，影响限于 jRCT 停服期 |
| DOM2-08 | ⚠️ | P3 | 判定准确；文案「不要重试」基于已核实的官方停服（12-10 报告 §4），偶发 503 过强属取舍 |
| DOM2-09 | ✅ | P2 | portal 路径 `fields.unshift({ name: "Registration ID" ... })` 违反 `Domain/CLAUDE.md:26`「raw 不混入自造标识」 |
| DOM2-10 | ✅ | P2 | 429 一律 `Math.max(30000, retryAfterMs ?? 0)` 锁主机，`retryAfterMs` 无上限 |
| DOM2-11 | 🔁 | P3 | 与 X2-17 合并 |
| DOM2-12 | ✅ | P3 | Jrct、OpenTargets `JSON.parse(token)` 无保护，EUCTR 有 |
| DOM2-13 | 🔁 | P3 | 与 X1-22 合并 |
| DOM2-14 | ✅ | P3 | `searchTrials`/`getTrial` 注释互换属实 |
| DOM2-15 | ✅ | P3 | 预约后 abort 不归还；节流间隔无依据注释 |
| DOM2-16 | ⚠️ | P3（待实网） | 列 `g,gs,eg` 与读取 `Gene description` 不一致属实，列代码含义待核 |
| DOM2-17 | ⚠️ | P3（待实网） | 需真实样本 |
| DOM2-18 | ✅ | P3 | `new URL(href)` 无保护 |
| DOM2-19 | ✅ | P3 | 文档债 |

## 20 守护进程与桌面壳（SRV）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| SRV-01 | ✅ | P1 | `main.ts:220` `before-quit` 里 `void updater?.prepareBeforeQuit()` 不等待；`prepareBeforeQuit` 丢弃 `"busy"`；`autoInstallOnAppQuit = !isMac`；NSIS `customInit` 无条件 `taskkill /F /T`。关窗即可能强杀运行中任务（自 fc8a738f 引入） |
| SRV-02 | ✅ | P2 | `/health` 在 `server.close()` 后即不可达，此后仍有 `cancelAllTasksAndWait`、`shutdownTelemetry`、checkpoint；`DaemonClient.ts` 已有「等 `daemon.port` 删除」契约未复用；`catch { return "stopped" }` |
| SRV-03 | ✅ | P2 | 与 BLD-17 合并。`/IM` 映像名不区分大小写，`productName: "CiteMine"` → 壳 `CiteMine.exe` 也匹配；`/T` 杀进程树；`customInit` 早于用户确认 |
| SRV-04 | ✅ | P2 | `/shutdown/idle` 与 `IdleClock` 只看 `getRunningTaskIds()`；`/api/papers/ingest` 请求内 await、浏览器导入 `void runWithLogContext` 不入 TaskRegistry |
| SRV-05 | ⚠️ | P3 | `shutdown()` 无总期限属实；`terminate()` 能否中断原生调用未实测 |
| SRV-06 | ✅ | P2 | `checkRemoteExposure()` 不看 hostname；`CITEMINE_HOST=0.0.0.0` 且无令牌时无告警 |
| SRV-07 | ✅ | P3 | `Supervisor.ts:17` `openSync(stderrPath, "w")` 在拿锁前；影响仅诊断记录，降 P3 |
| SRV-08 | 🔁 | P2 | 与 X1-21 合并 |
| SRV-09 | 🔁 | P2 | 与 X1-06/X1-04 合并 |
| SRV-10 | ✅ | P3 | |
| SRV-11 | ✅ | P3 | `quitAndInstall` 失败留死窗口；非静默向导路径未验收 |
| SRV-12 | ⚠️ | P3 | 需确认远程客户端是否用 `dataDir` |
| SRV-13 | ⚠️ | 决策项 | 本机任意端口可信，可能为 Vite 开发有意折中，需确认 |
| SRV-14 | ✅ | P3 | `html_url: z.string().url()` 接受任意协议，前端直接渲染为 href；失败不缓存 |
| SRV-15 | ✅ | P3 | SiliconFlow 预设前后端两份 |
| SRV-16 | ⚠️ | P3 | 防御纵深不一致，`file_location` 不受外部控制 |

## 30 构建打包与 CI（BLD）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| BLD-01 | ✅ | P1 | 本地 bash 复现：`(release-desktop/CiteMine-* release-desktop/latest*.yml release-desktop/*.blockmap)` 展开后 `.exe.blockmap` 出现两次；fc8a738f 引入 |
| BLD-02 | ✅ | P1 | 三个矩阵作业各自 `gh release create`（非草稿），`fail-fast: false`；首个完成即为 latest，其他平台 yml 缺失时 electron-updater 404 |
| BLD-03 | ✅ | P2 | `2>/dev/null \|\| true` 吞全部错误 |
| BLD-04 | ✅ | P2 | 无 tag 与 `package.json` 版本校验 |
| BLD-05 | ✅ | P2 | `SENTRY_AUTH_TOKEN` 覆盖 `frontend install` |
| BLD-06 | ✅ | P2 | `npx --yes postject` 未入 lockfile（`grep postject package.json yarn.lock` 无结果） |
| BLD-07 | ✅ | P2 | 触发分支 `codex/core-frontend` 已并入 main 不再使用；CI 无 typecheck/lint；属 CLAUDE.md「CI 触发确认」待办 |
| BLD-08 | ⚠️ | P3 | Windows `.bin/drizzle-kit` 无 shell 执行，未实测 |
| BLD-09 | ✅ | P2 | 开源后 ZIP 下载用户 `yarn install` 失败 |
| BLD-10 | ⚠️ | 决策项 | lint-staged 内部 `git stash create/store` 与 `checkout --force`；本次提交时已观察到 `Backing up original state in git stash`。与 Git 安全纪律字面冲突，需用户定取舍 |
| BLD-11 | ✅ | P3 | `dmg-ulmo.mjs` 重压缩后未更新 `latest-mac.yml`；mac 走 zip 不影响更新 |
| BLD-12 | ✅ | P3 | |
| BLD-13 | ✅ | P3 | |
| BLD-14 | ✅ | P3 | |
| BLD-15 | ✅ | P3 | `test-win-manifest.mjs` 无入口 |
| BLD-16 | ✅ | P3 | |
| BLD-17 | 🔁 | — | 与 SRV-03 合并 |
| BLD-18 | ✅ | P3 | 仅事实 |

## 15 监管类领域数据库（DOM1）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| DOM1-01 | ✅ | P1 | 本地复现：`<paragraph>Take 10 mg<br/>or 20 mg</paragraph>` 经 linkedom 得 `"Take 10 mgor 20 mg"`（DailyMed 的 `textOf` 同理，`br` 不在 `BLOCK_TAGS`）。违反 `Domain/CLAUDE.md` 「只整理，不改写」，且进入 DR 冻结快照与引用 |
| DOM1-02 | ✅ | P2 | `regulatoryData` 解析失败只删 `cache`，`textCache` 保留 10 分钟（bfc8e644 引入） |
| DOM1-03 | ✅ | P2 | `labelerMatchesApplicant` 只比第一个有效词，`American Health Packaging` vs `AMERICAN REGENT` 为 true |
| DOM1-04 | ✅ | P3 | MCP 路径读 PMDA 每次全量下载加抽取；DR 有缓存，降 P3 |
| DOM1-05 | ✅ | P3 | 每次 `load()` 重跑 `datasetSchema.parse`；性能级别，降 P3 |
| DOM1-06 | ✅ | P3 | 产品页分支 `new URL` 无 try/catch、无 protocol 检查（原则 5） |
| DOM1-07 | ✅ | P2 | 短语回退 `fetched = phraseFetched` 后进入 `totalMatches===1` 单条直返分支，违反「Multiple SPL sets … never selected silently」 |
| DOM1-08 | ✅ | P2 | `findAll(nodes,"section")` 递归收集，`textOf` 又递归子节，嵌套小节重复 |
| DOM1-09 | ✅ | P3 | 版面变化静默 0 命中，PMDA 无 log |
| DOM1-10 | ✅ | P3 | 回退不关校验（Impit webpki-roots 严格）；对所有主机生效，与文档描述一致；仅诊断改进 |
| DOM1-11 | 🔁 | P3 | 与 DOM1-02 一并处理 |
| DOM1-12 | ✅ | P3 | 共享 promise 绑首个调用方 signal |
| DOM1-13 | ✅ | P3 | `omitted = totalMatches - shown` 未减 offset |
| DOM1-14 | ✅ | P3 | `CITEMINE_OPENFDA_API_KEY` 未用于 `Clients/DrugsFda.ts` |
| DOM1-15 | ⚠️ | P3（待实网） | |
| DOM1-16 | ⚠️ | P3 | 加固建议，未发现可利用路径 |
| DOM1-17 | ✅ | P3 | |
| DOM1-18 | ✅ | P3 | `remainingKeySections(raw, [全部键, ...PLACED])` 恒为空 |
| DOM1-19 | ✅ | P3 | `JSON.stringify(r)` 含键名，查询 `medicine` 命中全部 |
| DOM1-20 | 🔁 | P3 | 与 X2-17、DOM2-11 合并 |
| DOM1-21 | ✅ | P3 | |

## 03 DR 写作与审稿（DR3）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| DR3-01 | ✅ | P1 | `runTextCall` 把截断的 msg1 与续写片段 msg2 分别 push 进 messages；`finishTruncatedProse` 拼接结果只在返回值里，只用于 `preSummaryValidator`；`WriterSections.ts:172` 等仍调用 `extractMatchedUnitFromMessages(result.messages, …)` 自后向前取。5819a36a（12-07）引入的续写机制未接到下游。长章节正文可能只剩续写尾段（自动补 H2 后通过 500 字符阈值） |
| DR3-02 | 🔁 | P1 | 与 RPT-01 同一问题 |
| DR3-03 | ✅ | P2 | `title.includes(normalizedLabel)` 子串匹配；`section_cross_reference_labels` 在 `Writer.ts:397` 致命列表中，修复一轮后仍命中即抛错终止整次运行 |
| DR3-04 | 🔁 | P2 | 与 RPT-08 合并（四处副本，`work-` 无生成点） |
| DR3-05 | ✅ | P2 | `collectReviewIssues` 缺失维度保持 1 分无 issue；`missingDimensions` 不进 `WriterReviewFeedback`，检查点永久采用 |
| DR3-06 | ✅ | P2 | `WriterReview.ts:995` `pMap` 并发启动全部修订工人，无错峰（#72） |
| DR3-07 | ✅ | P3 | 原则 12 规范问题，错归属概率低 |
| DR3-08 | ⚠️ | P3 | 未实测规模 |
| DR3-09 | 🔁 | — | 与 X1-09 合并 |
| DR3-10 | 🔁 | — | 与 X1-15 / X2-09 合并 |
| DR3-11 | ✅ | P3 | `deferredIssues`、`readDispositions` 仅脚本引用；三个写作函数后处理重复 |
| DR3-12 | ✅ | P3 | `affectedClaims: claim.affectedClaims ?? []` 别名后原地 push，与注释相反 |
| DR3-13 | ✅ | P3 | `Promise.all` 一方失败另一方成功结果不落检查点 |
| DR3-14 | ⚠️ | P3 | 仅降级路径 |
| DR3-15 | ✅ | P3 | |
| DR3-16 | ⚠️ | P3 | |
| DR3-17 | ✅ | P3 | |

## 10 入库管线编排（ING1）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| ING1-01 | ✅ | P1 | `IngestPapers.ts:120-126` 只在 `!embed.ok` 时清理且只看 `ingested`；`cleanupLanceDbForWorks` 返回值未检查；对照 `IngestionPipeline.ts` 的 `withdrawUnembeddedWorks`。11-09 修复只覆盖了两条路径，DR 第三条漏掉（原则 3/5） |
| ING1-02 | ✅ | P1 | `EmbeddingWriter.ts:253-256` 每批写完即把该批涉及的 work 置 `ready`；`EmbedFlusher` 按 `batchSize=64` 切批、并发 `embedding.concurrency`；论文跨批时首批成功即 ready，后批失败不撤回。与 `docs/plans/2026-11-09-pending-works-after-embedding-failure.md:15`「向量全部写完才改成 ready」前提不符（原则 20），`IngestionPipeline.ts:192` 注释自承此行为 |
| ING1-03 | ✅ | P2 | `idx_works_doi` 唯一索引；`findIndexedWorkByDoi` 只认 `ready`；`onConflictDoUpdate` target 仅 `works.id` |
| ING1-04 | ✅ | P2 | 摘要升级时 `ingestionWorkId` 返回已存 id，失败结果带传入 id，撤回漏掉 |
| ING1-05 | ✅ | P2 | `Ingestion.ts:97` `await active.done` 无 signal；先到者失败即抛 `Concurrent ingestion failed` |
| ING1-06 | ✅ | P2 | 超时/取消时 `return` 不记任何列表 |
| ING1-07 | 🔁 | P2 | 与 X2-07 合并 |
| ING1-08 | 🔁 | P3 | 与 X1-03 合并；补充 `ingestPapers` 在 `acquirePapers` 抛错时不关队列 |
| ING1-09 | ✅ | P3 | 死字段与 tracer 未传 |
| ING1-10 | ⚠️ | P3（待复核） | 需真实多页对象流小 PDF |
| ING1-11 | ✅ | P3 | `err.message.includes(": 404")` |
| ING1-12 | ✅ | P3 | `throwIfAborted` 抛 `TimeoutError` 被 `acquirePapers` 当意外错误 |
| ING1-13 | ✅ | P3 | |
| ING1-14 | 🔁 | P3 | 与 X2-18 合并 |
| ING1-15 | ✅ | P3 | `retrieval_views` 实为 9 列，注释写 8 列，1008 变量（better-sqlite3 上限 32766 不会失败） |

## 28 前端设置与引导页（FE3）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| FE3-01 | ✅ | P2 | `SECTION_PARTS.network = null`，`onSaved` 只 `load()` 不更新 `drafts.network`；`NetworkProxyPanel` 按 `initial` 初始化。属实但需用户再点保存才回写，降 P2 |
| FE3-02 | ✅ | P1 | `TelemetrySetting.tsx:14-16` effect 依赖 `onError`，而 `SettingsPage.tsx:117` `showError` 每次渲染新建；失败 → `setToast` → 重渲染 → 新 `onError` → 再请求，死循环 |
| FE3-03 | ✅ | P2 | `crypto.randomUUID` 仅安全上下文可用，远程部署（12-10 已验收）经 HTTP 访问时添加模型抛错 |
| FE3-04 | ✅ | P2 | 后端 GitHub 失败返回 200 + `error`，前端 `.catch` 不触发，`daemonUpdate.error` 直接红字显示（fc8a738f） |
| FE3-05 | ✅ | P2 | `DOCKER_UPGRADE_CMD` 缺 `CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD)`，README 有（fc8a738f） |
| FE3-06 | 🔁 | P2 | 与 X1-18 合并 |
| FE3-07 | 🔁 | P2 | 与 X1-04 合并 |
| FE3-08 | 🔁 | — | 与 X1-09 合并 |
| FE3-09 | ✅ | P3 | |
| FE3-10 | ✅ | P2 | 引导页四个 save 串行，中途失败留半成品（#74） |
| FE3-11 | ✅ | P3 | `concurrency ?? 1` 而 `DefaultSettings` 为 4；schema `.optional()` 无 default |
| FE3-12 | ⚠️ | P3（低） | |
| FE3-13~FE3-22 | ✅ | P3 | 已抽查 FE3-16（href 未限协议，与 SRV-14 合并） |

## 01 DR 代理循环（DR1）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| DR1-01 | ✅ | P1 | `Orchestrator.ts:342-356` 兄弟 `roundAbort` 连带终止的研究员走 `recordRoundStatus(i, failedStatus)` 落盘；续跑 `completedByIndex` 跳过 |
| DR1-02 | ✅ | P1 | `UserInteraction.ts:33-36` 超时 **resolve** `freeText: "No response (timeout)"`（21 字符）；`askUserCheckpoint` 的 `defaultResponse` 只在 catch 中用；`Orchestrator.ts:199` `freeText.length > 10` 即 redecompose 并替换计划、标记 `revisedByUser: true`。用户离开页面必触发 |
| DR1-03 | ✅ | P1 | `peakUtilization` 只升不降（全仓无重置）；`compactMessages` 用 peak 判断，压缩后 turn 数满 `3+4=7` 即再压；二次压缩 `serializeTurns` 把上次摘要截到 500 字符。仅当上下文窗口较小（≥75%）时触发 |
| DR1-04 | 🔁 | P1 | 与 DR3-01 同一问题 |
| DR1-05 | ⚠️ | 决策项（倾向 P2） | `givenAbstracts` 全仓仅 `Coordinator.ts:78` 赋值；`docs/retrieval-pipeline.md:13` 写「DR 各角色……每篇第一段附摘要」，`07aa52ea` 评审记录写「只在 DR 的上下文里设」。文档与实现不符，需用户确认意图 |
| DR1-06 | ✅ | P2 | `validateMessageStructure` 禁连续 user，循环在压缩前常 push 多条 user（stuck、预算、todo 提醒） |
| DR1-07 | ✅ | P2 | `AgentLoop.ts:379-384` 预算触顶且最后一步直接 return，跳过 prose 与交接（#74） |
| DR1-08 | ✅ | P2 | 独白检测 `consecutiveTextSteps >= 3` 前两个 continue 分支外不可达；普通纯文字第一次即 `return no_tools`（#51 注释与语义不符）；是否改行为需用户确认 |
| DR1-09 | ✅ | P2 | `Redecompose.ts:103` catch 吞 AbortError/ServiceDownError，`(err as Error).message.slice` |
| DR1-10 | 🔁 | P2 | 与 X1-10 合并 |
| DR1-11 | 🔁 | P2 | 与 X1-20 合并；补充：abort 时 reject 普通 Error 使 `askUserCheckpoint` 返回默认值而非抛出 |
| DR1-12 | ⚠️ | 决策项 | 研究任务数无代码上限，需用户定值 |
| DR1-13 | ✅ | P2 | `terminalTools` 全部调用点传 `[]`，死代码 |
| DR1-14 | ✅ | P1（经 MDL-01 补证后升级） | 主循环不查 `stopReason === "length"`，截断的工具参数经 jsonrepair 执行（#73） |
| DR1-15 | 🔁 | P3 | 与 X1-20 合并 |
| DR1-16 | ✅ | P3 | #75 |
| DR1-17 | ✅ | P3 | |
| DR1-18 | ✅ | P3 | |
| DR1-19 | ✅ | P3 | |
| DR1-20 | ✅ | P3 | |
| DR1-21 | 🔁 | P3 | 与 X2-09 合并 |
| DR1-22 | ✅ | P3 | |

## 33 取消信号与并发（X3）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| X3-01 | 🔁 | P1 | 与 ING1-01 同一问题（第二份独立审查得出同一结论） |
| X3-02 | 🔁 | P2 | 与 ING1-06 合并 |
| X3-03 | ✅ | P2 | `OCR.ts:69-106` race 用 `Promise.any`，无 `raceAc.abort()`；对照 SciHub/OaDirect/PdfSourceDispatch 均有。仅 `ocrMode=race` 且 ≥2 个 provider 时触发（默认 fallback） |
| X3-04 | ✅ | P2 | `judgeGraceAc` 在 try 内，回答流非取消失败跳到 catch 后判读继续调 LLM 并写库 |
| X3-05 | ✅ | P2 | `cleanupLanceDbForWorks` 的 `lanceWriteLock.acquire(AbortSignal.timeout(30_000))` 在 try 外，超时抛 `name="AbortError"`，违背 `Result<void>` 签名；`TaskRegistry` 因 name 为 AbortError 不发 `error` 事件，前端只收到无答案的 `done` |
| X3-06 | ⚠️ | P3 | `IngestionPipeline.ts:166` 注释写明有意等待已入队向量写完；延迟上界未实测 |
| X3-07 | 🔁 | P2 | 与 X1-14、X2-02 合并；补充 `headCheckPdfUrl` 无 signal |
| X3-08 | ✅ | P2 | `EmbeddingWriter.ts:134` 视觉嵌入 `Promise.allSettled(map)` 无并发上限，`embedVisual` 不走 `embeddingRequestLimiter`（对照 `OpenAICompatible.ts:64`）。默认模型 Qwen3-VL-Embedding-8B，仅 `skipImages=false` 时触发 |
| X3-09 | ✅ | P3 | |
| X3-10 | 🔁 | — | 与 X1-10 合并 |
| X3-11 | 🔁 | — | 与 X1-20/DR1-11 合并 |
| X3-12 | 🔁 | P3 | 与 DOM2-15 合并 |
| X3-13 | ✅ | P3 | |

## 26 前端 DR 页与状态（FE1）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| FE1-01 | ✅ | P2 | `DrPage.tsx:41` `useDrStore()` 无 selector；`DrStore.ts:397` 每个分片新建 `notes`；`buildTimeline` 全量排序；时间线组件无 memo。`docs/reports/2026-10-27-research-notes-memory-audit.md` §4 自承时间线未处理。结构确定、掉帧程度未实测，按 FE2-02 同级定 P2 |
| FE1-02 | ✅ | P1 | `DrStore.ts:174-179` 任何 seq 更大的持久化事件即清除 `pendingInteraction`；`TOOL_ASK_USER` 在 RESEARCH_AGENT/EVALUATOR/WRITER_TOOLS 中（`ToolSpecs.ts:239,255,277`），并行兄弟事件立即清卡，后端阻塞到 5 分钟超时，再经 DR1-02 的超时 resolve 变成「No response (timeout)」 |
| FE1-03 | ✅ | P2 | 恢复按钮无处理中状态，二次点击后前一 controller 被弃、后一个被后端拒绝 |
| FE1-04 | ⚠️ | P3 | 断线恢复的边界路径，重载可恢复 |
| FE1-05 | 🔁 | P2 | 与 FE2-04 合并 |
| FE1-06 | ✅ | P2 | `Stream.ts:160` `querySnapshotSchema.parse` 整体 parse，`sseEventTypeSchema` 为 `z.enum`，前后端版本不一致（远程部署、桌面壳先于后端更新）即整页失败 |
| FE1-07 | 🔁 | P2 | 与 X1-04 合并 |
| FE1-08~FE1-14 | ✅ | P3 | |

## 29 前端论文页与国际化（FE4）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| FE4-01 | ✅ | P2 | `PaperRepository.libraryFilter(null)` 返回 undefined，列表与 `CorpusStats` 含孤儿作品；检索侧 `RetrievalScope.ts:33` 已排除孤儿（原则 20 前提漂移）。用户可见但数据不受损，降 P2 |
| FE4-02 | ✅ | P1 | `PapersPage.tsx:142-198` 关联论文 effect 无请求序号/取消，`relations` 键只有标签页无 paperId；A 的晚到响应写入后，B 打开同标签时 `relations[tab] != null` 直接复用。**用户看到错误论文的参考文献**，直接误导文献判断 |
| FE4-03 | ✅ | P2 | `asciiWord` 删除所有非 ASCII，中文题录键退化为年份；后缀 `Math.min(seen, 26)` 封顶在 `z` 后重复 |
| FE4-04 | ✅ | P2 | `Types/Library.ts:106` `max(2000)` |
| FE4-05 | ✅ | P3 | |
| FE4-06 | ✅ | P2 | `activeMentions` 按 label 匹配；删除文本后 `picked` 仍保留，再选同 label 论文 `mentionLabel` 排除自身后得同 label |
| FE4-07 | ✅ | P3 | `familyName("Family, Given")` 取最后一词（名）；三套实现（原则 5） |
| FE4-08~FE4-20 | ✅ | P3 | FE4-12 与 X1-09 合并；FE4-20 与 FE2-15 合并 |

## 23 数据库与仓储层（DB）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| DB-01 | ✅ | P1 | `Seed.ts:90` `rv_fts_update AFTER UPDATE ON retrieval_views` 无列限定；`DiscourseRepository.ts:118,120,148` 每篇论文先全置 0 再逐视图写 `discourseMask`，每行触发一次 FTS 删+插。对照 `QueryHistoryFts.ts:17` 已用 `AFTER UPDATE OF … WHEN old.x IS NOT new.x`。只读查得本机 `retrieval_views_fts_data` 约 188 MB / 19.2 万行。原则 1。修复需走 `MIGRATIONS`（`CREATE TRIGGER IF NOT EXISTS` 不替换已存在的） |
| DB-02 | 🔁 | P1 | 与 ING1-02 同一问题；本报告补充本机已有 5 篇 `ready` 论文向量数少于视图数（如 195 视图仅 26 向量），产生于 11-09 前，现路径仍可产生 |
| DB-03 | ✅ | P2 | `idx_rv_type` 97% 同值（lexical_text 186,302 / 191,715），无统计时被优选；`PRAGMA optimize` 仅优雅关停时执行 |
| DB-04 | ✅ | P2 | `Sync.ts:157-165` 更新 title/authors 不更新 `titleFingerprint` |
| DB-05 | 🔁 | P2 | 与 X2-01 合并 |
| DB-06 | ✅ | P2 | `ensureCrossStoreConsistency` 延迟 5 s 后 `ensureIndexes`/`compactTable`（`createIndex`、`optimize`）不持 `lanceWriteLock`；此时入库与语篇标注已启动（`Server.ts:217`）。`EmbeddingWriter.ts:338` 注释「concurrent delete + mergeInsert corrupts the native index」 |
| DB-07 | 🔁 | P2 | 与 X1-05 合并 |
| DB-08 | 🔁 | P2 | 与 X2-07/X2-08 合并 |
| DB-09 | 🔁 | P3 | 与 X1-23 合并 |
| DB-10 | ✅ | P3 | |
| DB-11 | 🔁 | P3 | 与 ING1-15 合并 |
| DB-12~DB-14 | ✅ | P3 | |

## 08 证据与查询纯函数库（EVQ）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| EVQ-01 | ✅ | P2 | 本地复现：1 万字中文 334 ms、5 千字 67 ms，近平方增长（报告英文文本 1 万字 1.5 s）；`queryBodySchema.question` 无 `.max`（追问有 4000）。同步阻塞事件循环。需要粘贴超长问题才触发，降 P2 |
| EVQ-02 | ✅ | P1 | `computeTitleFingerprint` 用 `split(/\s+/).pop()` 取姓，`"Cho EC"` 得 `ec`、`"Eun Chul Cho"` 得 `cho`；只读查库复现 2 组同题异指纹重复入库（`Blocking lithium dendrite growth…`、`From Source to Target: The Neutron Pathway…`）。无 DOI 时只靠指纹去重（原则 5、#22）。修复需回填已存指纹 |
| EVQ-03 | ✅ | P2 | 压缩后 `shownEvidence`/`givenAbstracts` 不重置（原则 20），agent 收到「shown above」而原文已被压缩；仅压缩发生时触发 |
| EVQ-04 | ✅ | P2 | 含 `<a`/`<img` 时整段 `innerHTML` 重序列化，`<`/`>`/`&` 被转义；库内少量受害样本 |
| EVQ-05 | ✅ | P2 | `lastIndexOf("> ")`；本库 2,361 条 lexical_text 视图含两处以上 `> `（报告称 162 条被误丢弃，未复核具体数） |
| EVQ-06 | ✅ | P2 | |
| EVQ-07 | 🔁 | P3 | 与 X2-04 合并 |
| EVQ-08 | 🔁 | P3 | 与 X2-04 同类（原则 5） |
| EVQ-09 | ✅ | P2 | |
| EVQ-10 | 🔁 | P2 | 与 FE4-03 同一问题 |
| EVQ-11 | ✅ | P2 | CJK 标题相似度恒为 0 |
| EVQ-12 | ✅ | P2 | `registered trials?` 无词边界，`preregistered trials` 命中；结果进入 `Writer.ts:396` 致命标志列表，与 DR3-03 同类风险：可使整次 DR 在末尾失败 |
| EVQ-13~EVQ-17 | ✅ | P3 | EVQ-17 与 FE4-07 合并 |

## 13 OCR 版面后处理（OCR2）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| OCR2-01 | ✅ | P1 | 本地复现：`"Concentrations <LLOQ were excluded…\n\nSamples above ULN were flagged > threshold."` → `["Concentrations threshold."]`，跨段吞掉检测限与整句。`MarkdownToRegions.ts:106` 对含 `<字母` 的整节 `parseHTML`；三个在线 OCR 与出版商全文路径共用。药学文献 `<LLOQ`/`<LOD`/`>ULN` 常见，丢的是关键数值 |
| OCR2-02 | ✅ | P1 | 本地复现：`liquid` + `chromatography` → `liquidchromatography`；`TextAssembler.ts:281` 按整个区域判定 CJK，中文为主时所有行无空格拼接且跳过断词 |
| OCR2-03 | ✅ | P2 | `TableStructure.ts:89` 只对 headers 做 `keepTightestHeaders`，`detectedColumns` 无 NMS（#82 只做一半）；报告用合成输入复现空列。真实 TATR 重叠频率未统计，降 P2 |
| OCR2-04~OCR2-15 | ✅ | P2 | 抽查 OCR2-04（类别无关去重）、OCR2-11（`Table\s*\w` 命中 "Tablet"）属实；OCR2-14、OCR2-15 置信度低中 |
| OCR2-16~OCR2-25 | ✅ | P3 | OCR2-19 与 X2-19 合并 |

## 14 全文抽取与 PDF 来源（FT）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| FT-01 | ✅ | P1 | 本地复现：`"before PLACEHOLDER_0 after".replaceAll(s, "Price $& tax $$")` → `"before Price PLACEHOLDER_0 tax $ … after"`；函数形式不受影响。`ArticleHtmlCleaning.ts:272,393` 两处字符串替换，所有 HTML 抽取（PMC、Frontiers、浏览器连接器）都经过。美元金额、TeX `$$` 被改写，占位符泄漏进证据 |
| FT-02 | ✅ | P1 | `JatsXml.ts:229-273` `visit` 只处理 sec/p/table-wrap/disp-formula/fig，`list`、`boxed-text` 等直接挂在 sec 下时整块丢失且不触发回退（原则 13）。入排标准、要点框是药学文献常见结构 |
| FT-03 | ✅ | P2 | `doi-prefixes.json` 中 `10.1038` 与 `10.1186` 的 publisher 都是 `springer`，`OA_PDF_TEMPLATES` 的 `nature`/`bmc` 键永不命中（死代码，原则 20）；`docs/research/2026-11-25-round3-social-competitor-scan.md:62` 声称已落地 |
| FT-04 | ✅ | P2 | |
| FT-05 | ✅ | P2 | `ObjectProjection.ts:188` `{...open, content: …}` 合并后沿用首段 `sourcePage`，跨页块页码错误（溯源） |
| FT-06 | ✅ | P2 | |
| FT-07 | ✅ | P2 | |
| FT-08 | ✅ | P2 | |
| FT-09 | ✅ | P2 | `validateDownloadUrl` 只查协议，不查内网地址与重定向；本机单用户，风险在远程部署（下载 URL 来自外部 API） |
| FT-10 | 🔁 | P2 | 与 CON-07 同类（整包入内存） |
| FT-11 | ✅ | P2 | |
| FT-12 | ✅ | P2 | |
| FT-13~FT-23 | ✅ | P3 | FT-17（`stemcell.com` 命中 `cell.com`）属实；FT-20 与 X3-07 合并 |

## 12 本地抽取与 OCR 接入（OCR1）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| OCR1-01 | ✅ | P1 | `failAll(worker, err)` 仅在 `thread === worker` 时重置，但始终遍历全局 `pending` 全部 fail；`native_op` 分支 `armWatchdog(worker, …)` 不判断 `worker === thread`。看门狗重启后旧 worker 迟到的 `exit` 会失败新 worker 上的任务 |
| OCR1-02 | ✅ | P2 | |
| OCR1-03 | 🔁 | P2 | 与 SRV-05 合并 |
| OCR1-04 | ✅ | P2 | `MinerU.ts:33` `MAX_POLL_ATTEMPTS = 60` 写死；schema 有 `timeoutMs` 默认 180000，从未读取 |
| OCR1-05 | 🔁 | P2 | 与 X2-02 合并 |
| OCR1-06 | 🔁 | P2 | 与 X1-14 合并 |
| OCR1-07 | ⚠️ | P3 | 本机 `data/cache` 3.1 GB：layout 与 table 各 4 份（每份 439 MB / 358 MB），位于同一模型哈希、同一 `ort-1.31.1` 下的 4 个不同子目录，由 ORT/CoreML 自行生成。源码层 `compiledModelCacheDir` 按模型哈希分目录、失败时 `rmSync`，未见只增不删的旧哈希。增长发生在 ORT 内部子目录，非 CiteMine 代码直接控制，降 P3，需核对 docext 是否可指定单一缓存键 |
| OCR1-08~OCR1-14 | ✅ | P3 | OCR1-11 与 X2-12 合并；OCR1-13（`shouldRetry` 对 Zod 解析错误也重试并重传整份 PDF）属实 |

## 06 快搜检索核心（QS1）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| QS1-01 | ✅ | P1 | `QueryExecutor.ts:266` 先 `await earlyAnnPromise`，之后才在 `:290` 起 `annSearchRoutes(expandedAnnQueries…)`；扩展 ANN 只依赖 `plan`，与早期 ANN 结果无关。注释「Start batched expanded ANN before synchronous FTS queries so remote embedding overlaps」意图是重叠，实际被前一个 await 挡住。报告用 119 条 trace 估计 15% 运行多等中位 1.7 s、最大 9.5 s（违反首条证据 5 s SLO，原则 7） |
| QS1-02 | ✅ | P2 | `QueryExecutor.ts:205` `ftsSearch([searchQuestion], limit, scopeIds)` 无 concepts，`ftsPhraseLevels` 返回 `words.join(" OR ")`，停用词未过滤；长问题同步阻塞（报告实测 173 词 4.6–5.0 s） |
| QS1-03 | 🔁 | P2 | 与 EVQ-05 同一问题（报告补充：162 条被误删、违背 `EvidenceQuality.ts:25`「never infer offsets from punctuation」） |
| QS1-04 | 🔁 | P2 | 与 X3-04 / QS2-03 合并；补充两条新路径：`finishWithoutEvidence` 提前 return 时 aspects 调用继续；「重新生成」后旧判读按确定性 `ctxId` 写入新运行的同名行 |
| QS1-05 | ✅ | P2 | `QueryExecutor.ts:470` `paperIds: ingested.length > 0 ? ingested : undefined`，绕过 `LocalRetrieval.ts:70` 的 `paperIds?.length === 0 → []` 保护，退化为目标库全库召回；与注释「Re-retrieve only newly ingested papers」不符 |
| QS1-06 | ✅ | P2 | 元数据过滤（`applyFiltersWithRelaxation`）在各路 top-50 截断与 RRF 之后，原则 1；报告实测 `CRISPR delivery` 年份 ≥2024 仅 5/50 |
| QS1-07 | ⚠️ | 决策项 | 首条证据 p95 约 13.7 s（以 `rerank_api` 起点近似）；是否先用早期 FTS 出预览属质量与延迟取舍，需用户定 |
| QS1-08 | ✅ | P2 | `QueryPlanner.ts:24-42` `llmPlanSchema` 中 `cleanedQuestion`、`rewrites` 等为 `.optional()` 不接受 `null`，`llmPlanSchema.parse(raw)` 遇 null 抛错使快搜整体失败；违反 #40 lenient schema |
| QS1-09 | ✅ | P2 | `EvidenceBuilder.ts:289` 证据入库失败只 warn，页面照常推送，判读读空表 |
| QS1-10~QS1-16 | ✅ | P3 | QS1-14 与 X1 同类；QS1-16 与 X2 同类（原则 5） |

## 17 搜索源与外部客户端（SRC）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| SRC-01 | ✅ | P2 | `Clients/OpenAlex.ts:11` `let pausedUntil = 0` 模块级，keyed/keyless 共用；文件内无重置路径；`docs/plans/2026-10-24-dr-fix-tracker.md:71` 记录的正是「无 key 耗尽 → 用户补填 key」场景。重启即恢复，降 P2 |
| SRC-02 | ✅ | P2 | `ArXiv.ts:52-78` 直接 `http.fetch` 无节流；限流下限 10 s 起，provider 超时 15 s，重试几乎必被截断。`dr-fix-tracker.md:71` 记录 arXiv 429（534 次）。arXiv 只是多源之一，降 P2 |
| SRC-03 | ✅ | P2 | `getCrossRefReferenceDois` 对全部候选 DOI `pMap` 逐个请求、无上限；违反 `References/Types.ts` 契约「按篇计费的来源只读前若干篇」（S2 网页已封顶 60）。仅在其他参考来源不足时走到，降 P2 |
| SRC-04 | ✅ | P2 | 原则 3：`responseError` 迁移未完成 |
| SRC-05 | ✅ | P2 | `OpenAlexSource.ts:93` `a.includes(b) \|\| b.includes(a)` 且 `per_page: "1"`；`nature` 可匹配 `Nature Communications` 并缓存 30 天，影响默认用户的期刊质量分 |
| SRC-06 | ✅ | P3 | |
| SRC-07 | ✅ | P2 | 原则 13 |
| SRC-08 | ✅ | P2 | |
| SRC-09~SRC-12 | ✅ | P2 | SRC-10、SRC-11 属原则 13（落地页当 pdfUrl） |
| SRC-13 | 🔁 | P3 | 与 X2-04 合并 |
| SRC-14 | ⚠️ | P3（低） | |
| SRC-15~SRC-19 | ✅ | P3 | SRC-16 与 X1-18 合并 |
| SRC-20 | ✅ | P3 | `easyScholarConfigSchema.secretKey` 无 `.meta({ secret })`，`Services/Settings.ts:437,473` 按名字手写保留与脱敏，违反 `Providers/CLAUDE.md`「凭证只声明于 schema」 |
| SRC-21 | 🔁 | P3 | 与 X2-17 / DOM2-11 合并 |

## 24 遥测与语篇（TEL）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| TEL-01 | ✅ | P1（隐私） | `git log -S includeServerName`：144605de 加入、aab6ae7c（11-29）删除，提交说明无记录。已安装 `@sentry/node` 11.20.0 `NodeClient` 构造取 `options.includeServerName === false ? undefined : … os.hostname()`，并给每条 Sentry Log 加 `server.address`。`Scrub.ts` 不删 `server_name`。违反 `docs/plans/2026-11-29-telemetry-and-crash-reporting.md:97,101`（「不收…主机名」「删除 server_name」）。12-09 后 Sentry 常开、不受用户开关控制，所有官方构建用户都受影响。**发版前必须修** |
| TEL-02 | ✅ | P1（隐私） | `LogBridge.ts` 只按 `RESEARCH_TEXT_FIELDS` 剔除结构化字段，`msg` 整条保留进 breadcrumb 与 Sentry Log；`SearchDispatch.ts:262` 消息含检索词 `label.slice(0, 60)`，`FtsSearch.ts:58` 含检索短语。违反 `docs/plans/2026-12-09-telemetry-schema-and-privacy-redesign.md:125` Sentry「明确禁止外发：用户提问与论文标题」与 §4.4「避免通过日志旁路泄露科研文本」。**发版前必须修** |
| TEL-03 | ✅ | P2 | 页面 Sentry 默认 DOM 面包屑带 `title`/`aria-label` |
| TEL-04 | ✅ | P2 | `State.ts:25` 文件存在但解析失败时 `telemetryStateSchema.parse({})`，`enabled` 默认 true，已关闭的用户被重新开启 |
| TEL-05 | ✅ | P2 | `RunUpload.ts` `sendAll` 仅在 env 禁用时 hold，否则发送 outbox 内全部旧 run 文件（含 12-09 前的提问原文） |
| TEL-06 | ✅ | P2 | |
| TEL-07 | ✅ | P2 | |
| TEL-08 | ✅ | P3 | |
| TEL-09 | 🔁 | P1 | 与 DB-01 同一问题 |
| TEL-10~TEL-17 | ✅ | P3 | TEL-11 与 OCR1-01 同模式（语篇线程） |

## 11 嵌入写入与重建索引（ING2）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| ING2-01 | 🔁 | P1 | 与 ING1-02 / DB-02 同一问题（第三份独立审查得出同一结论）；本报告补充零向量论文永远 `pending` 被撤回的反向缺口 |
| ING2-02 | ✅ | P2 | `Reextraction.ts:184` 先删向量（状态仍 ready）再在事务内置 `pending`；中断后 `WorkMaintenance.ts:22` `listStalePendingWorks` 把它当崩溃遗留，`removeWorks` 连 PDF 一起删除（`removeContentFiles`）。前提「pending 只来自崩溃」被重抽取打破（原则 20）。仅 dev 脚本触发 |
| ING2-03 | 🔁 | P2 | 与 X2-01 / DB-05 合并 |
| ING2-04 | 🔁 | P2 | 与 X3-05 合并；补充 `ReindexPipeline.ts:247,334` 把锁超时当「cancelled by user」 |
| ING2-05 | ✅ | P2 | `getOcrCache(contentHash)` 键只有 hash + `CACHE_VERSION`，不含 `skipImages` 与 provider；`docs/plans/2026-10-20-extraction-audit-fixes.md:51` 已记录「后续应将影响结果的配置纳入缓存身份」但无追踪条目（编辑纪律「禁止后续实现」）。原则 9 / #22 |
| ING2-06 | 🔁 | P2 | 与 X3-03 合并 |
| ING2-07 | 🔁 | P3 | 与 X2-16 合并 |
| ING2-08 | 🔁 | P2 | 与 X3-08 合并 |
| ING2-09 | ✅ | P2 | `EmbeddingWriter.ts:311` `if (vectorIndex == null) return;`，新装机会话内从 0 灌库永不建索引，只有重启后 `Seed.ts` `ensureIndexes` 才建 |
| ING2-10 | 🔁 | P2 | 与 DB-06 合并；补充 `ReindexPipeline.ts:397` Phase 6 忽略 `acquireIndexBuildLock()` 返回值 |
| ING2-11 | ✅ | P2 | `ReindexPipeline.ts:128` 闸只认 `upload`/`q-`/`zotero` 前缀，MCP 入库与浏览器导入不在 TaskRegistry（与 SRV-04 同根因：统一任务登记缺失） |
| ING2-12 | ✅ | P2 | `EmbeddingProvenance.ts:19-28` 三种失败都静默返回 null，触发整库 reindex 提示无原因 |
| ING2-13 | 🔁 | P3 | 与 X2-07 / X2-22 合并 |
| ING2-14 | ✅ | P3 | |
| ING2-15 | 🔁 | P3 | 与 ING1-15 / X1-23 合并 |
| ING2-16 | ⚠️ | P3（低） | |
| ING2-17 | ✅ | P3 | `OCR.ts:282` `includes("failed: 400")` 与 ING1-11 同类（原则 12） |

## 22 MCP、文献库与 Zotero（MCP）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| MCP-01 | ⚠️ | P2（待实测） | `Import.ts:322-329` 对 `linked_file` 直接 `client.localFilePath(att.path)` + `existsSync`；`mapZoteroFilePath` 只做前缀映射，`attachments:` 占位路径会原样返回。依据 Zotero 源码推断，未连真实 Zotero 实测，降 P2 |
| MCP-02 | ✅ | P2 | `Setup.ts:80-83` `isEphemeralExecutablePath` 只处理 darwin；Linux AppImage 的 `/tmp/.mount_*` 路径会被写入其他应用 MCP 配置，`syncOutdatedMcpClients` 每次启动静默重写并备份。Linux 实机未测（`docs/plans/2026-12-05-one-click-mcp-setup.md` 自述），降 P2 |
| MCP-03 | ✅ | P2 | 候选 ID 寿命为守护进程寿命（10 分钟空闲退出即清空），文案写「until the MCP server restarts」（原则 20） |
| MCP-04 | ✅ | P2 | `Types/MCP.ts` `topK`/`maxPerPaper` 无 `.max()`，同文件 `search_online` 有上限 |
| MCP-05 | ✅ | P2 | 缓存命中的 `get_references` `citationCount: null` 被 `?? 0` 打印成 `0 cit`；MCP 提示词又建议按引用数挑选 |
| MCP-06 | ✅ | P2 | 与 ING1-03（DOI 唯一索引冲突）同根因 |
| MCP-07 | 🔁 | P2 | 与 DB-04 合并（补充：同步用 Zotero 空值覆盖已补全的元数据） |
| MCP-08 | ✅ | P2 | |
| MCP-09 | ✅ | P2 | 已核实：`.claude/skills/citemine/SKILL.md:45`、`website/content/docs/{en,zh}/integrations.mdx:97` 仍列 `find_similar`；README 与 `integrations.mdx:91` 写「22 个 MCP 工具」，实际 `src/MCP.ts` 14 + `src/MCP/DomainTools.ts` 7 = 21。12-08 移除时漏改（原则 2、20），开源发版前的公开文档 |
| MCP-10 | ✅ | P2 | |
| MCP-11 | 🔁 | — | 与 X1-09 合并 |
| MCP-12~MCP-25 | ✅ | P3 | MCP-15（提示词缺「选目标库」，10-31 取消全局当前库后的前提漂移）、MCP-16（与 FE4-01 同根因）、MCP-13 属实 |

## 18 模型提供方与设置（MDL）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| MDL-01 | 🔁 | P1 | 与 DR1-14 同一问题，本报告补全了 provider 层证据：`LLM/index.ts:326` 只拒绝「无文本且无工具调用」；Anthropic SDK `finalMessage()` 在 `max_tokens` 时 `partialParse` 补全 `tool_use.input`；只有 `OpenAIResponses.ts:123` 拒绝 `incomplete` 的 function_call。一键配置 `maxTokens: 8192`（`Server.ts:262`）且 12-07 报告记录网关 8,192 硬停。升 P1（#73） |
| MDL-02 | ✅ | P2 | `Services/Settings.ts:397-398` `embedding.apiKey`、`reranker.apiKey` 无条件用当前值覆盖（含空值），LLM provider 按 `id || name:apiHost` 匹配 |
| MDL-03 | ✅ | P2 | LLM 适配器构造未设 `maxRetries`（仅 `Discovery.ts` 设 0），SDK 默认 2 次叠加外层 `withRetry` 3 次 |
| MDL-04 | 🔁 | P2 | 与 SRC-04 同类（`responseError` 迁移未完成） |
| MDL-05 | 🔁 | P3 | 与 X3-09 合并 |
| MDL-06 | ✅ | P2 | |
| MDL-07 | ✅ | P2 | 本地复现：`getModelCapabilities("claude-sonnet-4-5-20250929")` → null，`"claude-sonnet-4-5"` → ctx=1000000 out=64000；`claude-opus-4-1-20250805`、`claude-3-5-haiku-20241022` 均为 null。`lookupNames` 不剥日期后缀，Anthropic 的 max_tokens 依赖此表 |
| MDL-08 | 🔁 | P2 | 与 DR3-14 合并 |
| MDL-09 | ✅ | P2 | |
| MDL-10 | ⚠️ | 决策项 | 无密钥本地 LLM 的前后不一致，需用户确认意图 |
| MDL-11 | ✅ | P2 | `Server.ts:262-277` SiliconFlow 一键配置硬编码 `maxTokens: 8192`、`temperature: 0.3/0.2`，违反 CLAUDE.md「思考与生成参数默认不配置」；前后端各一份（与 SRV-15 合并） |
| MDL-12 | ✅ | P2 | |
| MDL-13 | 🔁 | P2 | 与 X3-08 合并 |
| MDL-14 | ⚠️ | P2（低） | 需真实 Gemini 验证 |
| MDL-15 | 🔁 | P3 | 与 X1-13 合并 |
| MDL-16~MDL-24 | ✅ | P3 | MDL-20、MDL-21 属原则 5 |
| MDL-25 | ✅ | P3 | 本机核实 `data/presets/dev.json` 权限 `-rwxr-xr-x`，含明文凭证 |

## 21 HTTP 路由与类型（RTE）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| RTE-01 | ⚠️ | P3 | `Media.ts:52-71` 缺 `existsSync` 属实，缺失文件走 App.ts 兜底 500 并上报 Sentry；但本库 1536 条 media 的 `file_path` 全为 null（表格存 markdown），走 `return c.json(row)` 分支，触发条件不在当前数据中出现，降 P3 |
| RTE-02 | ✅ | P2 | `Queries.ts:291-293` 非快照分支逐条 `await write` 后才 `attachObserver`，快搜 `buffer: false` 无环形缓冲，回放期间的事件丢失；`SearchPage.tsx:262` 不带 `onReplay` 走此分支 |
| RTE-03 | 🔁 | P2 | 与 X1-11 合并 |
| RTE-04 | 🔁 | P1 | 与 X1-01 合并（第二份独立审查） |
| RTE-05 | ✅ | P2 | |
| RTE-06 | ⚠️ | P3 | 手写 query 解析属实（与 X1-07 合并）；`fullText=all` 前端不发送（`Features/Papers/Params.ts` 仅 `!== "all"` 时设置），只影响直接调 API |
| RTE-07 | 🔁 | P2 | 与 X1-07 / CON-08 合并 |
| RTE-08 | 🔁 | P2 | 与 SRV-04 / ING2-11 合并（第三份指向同一根因：长任务未统一登记 TaskRegistry） |
| RTE-09 | ⚠️ | P3 | 同 RTE-01，当前数据无 file_path |
| RTE-10 | ✅ | P2 | `App.ts:144` 任何 `SyntaxError`（包括上游 provider 响应 JSON 解析失败）都报成「Invalid JSON in request body」400，与 DOM2-01 同类，且属 `EXPECTED_CODES` 不进 Sentry |
| RTE-11~RTE-12 | 🔁 | P3 | 与 MCP-04 / MCP-10 合并 |
| RTE-13~RTE-23 | ✅ | P3 | RTE-14（`docs/api-endpoints.md` 约 20 个端点缺失）属实，开源前需补；RTE-21：`eventNameSchema` 为正则 `^[a-z][a-z0-9_]{2,63}$`，非白名单，与 `docs/api-endpoints.md:92` 描述不符 |

## 19 基础设施与并发原语（INF）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| INF-01 | ✅ | P1 | `SSE.ts:45` `MAX_QUEUED_EVENTS = 500`；`TaskRegistry.attachObserver` 同步循环回放 `recentEvents`（最多 1000 条）不 await，队列一条也出不去即达上限 → `disconnect()`，不发 `done`。追问默认 buffered 且答案逐片段 `answer_delta`，长回答必超 500。前端 `onclose` 未见 done 抛错把该轮标 error，而后台仍在运行。与 FE2-05、INF-03 互为补充（截断 + 切断） |
| INF-02 | ✅ | P2 | 本地复现：`withErrorContext(new DOMException("x","TimeoutError"))` 抛 `TypeError: Cannot set property message … only a getter`；`AggregateError` 包装后 `"errors" in a` 为 false。`QueryExecutor.ts:909` 在 catch 内调用，抛错时 `setQueryError` 被跳过，查询停在 running |
| INF-03 | 🔁 | P2 | 与 FE2-05 合并 |
| INF-04 | 🔁 | P2 | 与 X1-02 合并 |
| INF-05 | ✅ | P2 | `LLM/index.ts:127,345` `service: "llm"` 全局键；`ServiceHealth.recordFailure` 对 AuthError 标记 60 s；8 个模型角色各选各的 provider（CLAUDE.md），一个 provider 401 让所有角色失败 60 s；全仓无设置保存时的重置 |
| INF-06 | ✅ | P2 | |
| INF-07 | ✅ | P2 | 本地复现：`isBypassedUrl("https://fda.gov/")` 与 `"https://fcm.googleapis.com/x"` 为 true（直连绕过代理）；`Proxy.ts:32` `host.startsWith("fc") \|\| host.startsWith("fd")` 未先判断是 IPv6 字面量。`api.fda.gov` 未命中（host 以 `api.` 开头），但 openFDA 外的 `fda.gov` 子域与 `fd*`/`fc*` 开头域名在需代理的网络环境下直连失败 |
| INF-08 | ✅ | P2 | `HttpClient.ts:46-50` 带 `mailto:<contactEmail>` 的 UA 发给所有主机（含 Sci-Hub 镜像、第三方 OCR），隐私 |
| INF-09 | 🔁 | P2 | 与 FT-10 / CON-07 合并 |
| INF-10 | 🔁 | P3 | 与 DOM2-10 合并 |
| INF-11~INF-19 | ✅ | P3 | INF-15 与 X1-09、X2-12 合并；INF-18 置信度低 |

## 09 在线搜索与获取（ONL）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| ONL-01 | ✅ | P2（安全，需用户确认意图） | `git show aa7221de`（12-03「support NODE_EXTRA_CA_CERTS…」）在 `UrlValidation.ts` 删除 36 行：localhost、IPv4 私网、IPv6 回环/ULA/链路本地、IPv4 映射地址拦截，只剩协议检查。提交说明未提及。`claude-history` 查得：该段改动当时是工作区里已有的未提交改动，被一并提交；当日对话审查的是 HttpClient 的 TLS 回退，未讨论 SSRF 删除。`FullTextExtractor.ts:71-76` 仍写「SSRF guard」「SSRF blocked」，`docs/plans/2026-10-26-thin-client-server-acquisition.md:147` 仍写「复用 UrlValidation 拒绝内网」。与 FT-09 合并，并升为 P2 安全：远程部署（12-10 已验收）下，外部 API 返回的 `landingPageUrl`/`pdfUrl` 可指向内网 |
| ONL-02 | ✅ | P2 | `OnlineSearch.ts:144` `attempted.set` 后 `:192` `withdrawUnembeddedWorks(attempted.keys())`；两个运行复用同一 work（同 DOI 去重）时，先结束的一方撤回另一方仍在写向量的 pending 论文 |
| ONL-03 | ✅ | P2 | |
| ONL-04 | ✅ | P2 | `SearchDispatch.ts:410-413` 同 DOI 分支直接 `mergeProvenance` 后 continue，不取较高 `citationCount`；同题分支有 `Math.max`。与 `docs/retrieval-pipeline.md`「引用数取两者较高」不符 |
| ONL-05 | ✅ | P2 | |
| ONL-06 | 🔁 | P3 | 与 X1-03 / ING1-08 合并 |
| ONL-07~ONL-14 | ✅ | P3 | ONL-12（`scripts/test-search-pipeline.ts` 导入已删除的 `deduplicateByDoi`）属原则 2 残留 |

## 04 提示词（PR）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| PR-01 | 🔁 | P2 | 与 DR1-03、X1-08 同一函数；补充：摘要器窗口不足时 `oldTurns.shift()` 静默丢最早轮次，无 warn |
| PR-02 | ✅ | P2（前提漂移，需用户确认意图） | `ToolSpecs.ts:96` `search_library` 描述写「Semantic search across ALL libraries」；`PaperTools.ts:400` `ctx.searchScope ?? [ctx.libraryId]`，全仓只有 `Coordinator.ts:68` 与 `Orchestrator.ts:458`（写作者）设 `searchScope: "all"`，研究员与评估员只搜本研究库。`0ad51573` 提交说明写「research agents and the evaluator still search the run's own library」，而 `CLAUDE.md:112` 与 `docs/architecture.md:22` 写「DR 搜全库」。原则 20 的教科书案例（`docs/first-principles.md` 原则 20 举的正是 search_library 范围） |
| PR-03 | ✅ | P2 | `ToolSpecs.ts:255,277` EVALUATOR/WRITER_TOOLS 含 `TOOL_ASK_USER`，`Prompts.ts:191` 评估员提示词附 `TOOL_GUIDE_ASK_USER`；`Orchestrator.ts` 只在协调者（:176）与研究员（:327）传 `userInteraction`；`executeAskUser` 遇 null 抛 `InternalError`。`docs/plans/2026-03-24-ask-user-tool.md:315` 写「Evaluator and Writer tool sets: unchanged (no `ask_user`)」。#35 双重隔离失效 |
| PR-04 | ✅ | P2 | 追问 `FOLLOW_UP_TOOLS` 过滤自 `RESEARCH_AGENT_TOOLS` 但描述未裁剪：`search_online`/`search_library`/`read_paper` 描述都要求 `batch_execute`，追问工具集没有它，`MAX_STEPS = 12` 下每次误调损失一步（#28） |
| PR-05 | ✅ | P2 | `QueryPlanner.ts:135-146` `sourceLanguage` 缺失时 `nativeRewrites/nativeKeyphrases` 全部丢弃无 warn；已有确定性 `detectLanguage` 未用于校验（原则 12） |
| PR-06 | ✅ | P2 | `plannedQuestion`（附被引论文清单）只给协调者（`Orchestrator.ts:94-98`），评估、第 2 轮 redecompose、写作拿裸 `@label` 问题（#78） |
| PR-07 | 🔁 | P2 | 与 QS2-05 同一问题 |
| PR-08 | ✅ | P2 | `EvidenceRationale.ts:90` `relevance: z.enum(...).catch("none")` 无日志，大小写漂移即把相关段落标为无关并清空 aspects/标签 |
| PR-09 | 🔁 | 决策项 | 与 DR1-12 同一问题 |
| PR-10 | 🔁 | P2 | 与 MCP-09 同一问题（第二份独立审查） |
| PR-11 | ✅ | P2 | `Prompts.ts:231` 续写提示词含 `—`，`Types/DrTools.ts:16` 工具描述含 `—`（#88 规则 1） |
| PR-12 | ✅ | P2 | `PromptRules.ts:46,61` 等写作者系统提示词自身用 `cite-ready`，而 `WriterPrompts.ts:36` 禁止正文出现 `cite-ready` / `snapshot` / `frozen`（#88「提示词是最强风格示范」） |
| PR-13 | ✅ | P2 | 套话词表与破折号规则在 `AnswerPrompt.ts:62`、`WriterPrompts.ts:56,68`、`ReviewPrompts.ts:183`、`FollowUpPrompt.ts:34` 各一份且列表不一致，未收口 `LanguageStyleRules.ts`（#88 规则 3） |
| PR-14 | ✅ | P2 | #55；`REVISION_SECTION_END` 已于 12-08 退役但提示词仍写「Do not output the end-of-section sentinel token」 |
| PR-15 | 🔁 | P3 | 与 DR3-14 / MDL-08 同类（#73） |
| PR-16~PR-23 | ✅ | P3 | PR-17（「~30 candidates」实为 40、`cand-abc123` 实为 `cand-1`）、PR-18（中文示范段 `[E1]`…`[E4]` 与真实短标签同形，照抄会被静默映射到前 4 条证据）、PR-21 死代码属实；PR-23 与 X1-15 合并 |
| PR-24 | ✅ | P3 | `WriterPrompts.ts:40` 源码 `\`\`\`\`mermaid\``，四个反引号，笔误 |
| PR-25 | ✅ | P3 | |

## 02 DR 工具与证据库（DR2）

| ID | 结论 | 终定级 | 核对要点 |
| --- | --- | --- | --- |
| DR2-01 | ✅ | P2 | `ToolSpecs.ts:77` 描述示例 `minYear: 2022, excludePaperTypes: [...]` 写成顶层键，`PromptRules.ts:18` 同；schema 要求在 `filters` 内，`z.object` 静默丢弃未知键，`parseLlmArgs` 不处理。DB 复核：1,580 次 `search_online` 中约 50 次只有顶层过滤键（如 `{"excludePaperTypes":["preprint"],"minYear":2015}`），过滤未生效 |
| DR2-02 | ✅ | P2 | `PaperTools.ts:369` `chunkType: "text"`、`:359` `score: 1.0`，`RetrievalResults.ts:50-55` 按 `objectType` 映射；`PaperEvidenceLedger.ts:78` 后写覆盖。DB 复核：182 条表格块被存成 `text`+`score=1.0`，分布在 41 个运行（#56） |
| DR2-03 | ⚠️ | P3（降级） | 竞态由代码成立（写回前只核对配置标识，失效时在途键不在表中）；但只在之后有完全相同的查询时才读到过期结果，DB 中同一运行内重复的 `search_library` 查询只有 13 组 14 次，实际影响小 |
| DR2-04 | 🔁 | P2 | 与 PR-03 合并（第二份独立审查）；DB 中 0 次 `ask_user` 调用，属潜伏问题 |
| DR2-05 | ✅ | P2 | `DomainEvidenceStore.ts:276-280` `safeParse` 失败 `break` 无日志，`DatabaseEvidenceStore.ts:88-91` `continue` 无日志；`Orchestrator.ts:142` 丢弃返回计数；`:272` `reference as Record<string, unknown>` 属禁止模式（#74） |
| DR2-06 | ✅ | P2 | `LocalRetrieval.ts:70` `paperIds?.length === 0` 直接返回 `[]`；DB 复核：110 次 `search_library` 带 `"paperIds":[]`，模型得到「No evidence found」 |
| DR2-07 | ✅ | P2（随 PR-02 决定） | `PaperTools.ts:268-271` `findExistingWork` 全库标「IN LIBRARY」，`:383` `getPaperMetadata` 限 `searchedLibraries(ctx)`；PR-02 的另一后果，修法取决于 PR-02 |
| DR2-08 | ✅ | P3 | `SourceActivity.ts:15-24` 手写 8 项显示名，与 schema `title` 措辞不同 |
| DR2-09 | ✅ | P3 | DB 复核：`dr_agent_status` 39,889/124,003 行、4.56 MB；前端 `DrStore.ts:299-300` 忽略 |
| DR2-10 | ✅ | P3 | 原则 4，与 X2-22 同类，位置不重复 |
| DR2-11 | 🔁 | P3 | 与 PR-04 同类（提示词点名角色没有的工具），位置不同；DB 中未见误调用 |
| DR2-12 | ✅ | P3 | |
| DR2-13 | ✅ | P3 | `Types/DrTools.ts:205,212` `z.coerce.string()`；DB 复核：运行 `q-1796387022725-lpyzat` 中有含 `"undefined"` 的 `manage_todo` 调用与 `dr_todo_update` |
| DR2-14 | ✅ | P3（置信度低） | `DatabaseEvidenceStore.ts:56` 按 `opentargets` 名字特判属实；UniProt 次级登录号错开未验证 |
| DR2-15 | ✅ | P3 | `CoCitedRecall.ts:82-89` 排除法得出 `titles`，`skipped` 与超时未完成者被列入 |
