# 遥测事件精简、隐私边界收口与全流程关联设计

> 日期：2026-12-09
> 状态：已实施，待真机与线上看板观察
> 调研类型：Directional（在既定 Mixpanel / Sentry / R2 架构上收敛事件粒度、隐私边界与排障关联方式）
> 前置文档与已落地变更：`docs/plans/2026-11-29-telemetry-and-crash-reporting.md`、`docs/reports/2026-12-08-telemetry-review.md`，以及本会话已实施完成的「遥测开关仅关闭使用遥测、保留 Sentry 上报」解耦与四层 ID 全通道串联（`installId`、`session_id`、`query_id`/`follow_up_id`、`task_id`/`request_id`）

## 1. 问题定义

CiteMine 现行的遥测实现演进自 2026-11-29 的「只去凭证、内容全收」口径（`docs/plans/2026-11-29-telemetry-and-crash-reporting.md` §8），虽已在 §9 将回答、综述正文与证据段落原文收口到用户主动触发的反馈通道（`feedback/`），且已在 12-09 将开关语义收窄为「仅关闭使用遥测、保留 Sentry 错误上报」并打通四层 ID 串联，但使用遥测与默认上传路径仍存在三类突出问题：

1. **事件噪音与额度压力**：单次 Deep Research 会触发数百至上千条逐步骤 `pipeline_step` 与 `dr_event` 事件，加上每次界面改设置的 `settings_changed`、逐次 `llm_call`/`embedding_call`/`rerank_call`/`ocr_call` 以及抓取 DOM 按钮文本的 `ui_clicked`，Mixpanel 既难以做漏斗分析，又迅速消耗免费额度。
2. **默认静默通道仍暴露科研与个人隐私**：Mixpanel 仍携带 `question`、`title`、`rerank_call.query`、`dr_event` 子问题、`mcp_tool_called` 全部参数、`app_started.libraries`、`papers_ingested.papers`、`data_dir` 与 `ocr_call.path`；R2 仍默认静默上传含问题原文、检索计划、命中论文列表与 DR 事件日志的 `query`/`follow_up` run 文件；Sentry 仍开启包含请求体与参数在内的 `dataCollection` 并附带 `papers.json` 附件。
3. **跨平台中文路径排障诉求与隐私的张力**：中国大陆用户频繁遇到中文目录、空格、Windows `MAX_PATH` 限制与云盘占位符故障，但 Mixpanel 的 255 字节字符串硬截断反而会切掉长中文路径尾部，只留下暴露系统用户名的前缀。

本设计旨在确立一套同时满足四项成功标准的收敛方案：(1) 保持前后端 Sentry、原生崩溃、Mixpanel 与 R2 主动反馈之间的四层 ID 双向联调能力；(2) Mixpanel 保留足量的用户配置偏好、学科/意图分布、行为采纳代理与端到端流水线过程还原能力（包括阶段耗时与卡点）；(3) 除用户主动提交反馈外，遥测中不再外传科研文本、书库与论文清单、DOM 点击文本与私有地址，同时在 Sentry 中保留排查中文路径所需的完整路径结构（仅将家目录用户名脱敏为 `~`）；(4) 不增加额外 LLM 请求延迟或显著 API 费用。

## 2. 调研发现

### 2.1 决策上下文

- **硬约束：**
  - 既有通道与技术栈已固定：Mixpanel（受用户遥测开关与 `CITEMINE_TELEMETRY_DISABLED` 控制；官方规范限制单事件最多 255 个属性、嵌套最多 3 层、对象上限 8 KB、字符串上限 255 字节、UI 分组基数上限约 3,000）、Sentry（常开，仅 `CI` 环境变量或未注入 DSN 的自编译构建关闭）、R2 collector（Cloudflare Worker + R2）。
  - 项目采用 AGPL 完全开源模式，所有埋点字段、提示词与清洗逻辑对用户公开可审计。
  - 目标用户包含大量中国大陆研究者，存在 Windows 中文路径（系统代码页 CP936 与 UTF-8 错配）、260 字符路径上限、OneDrive/iCloud 同步占位符、以及用户自配小参数或本地模型（BYOK）的现实条件。
  - 不允许为遥测分类单独增加一次串行 LLM 调用或明显推高用户的 API 开销。
- **待检验假设（含已推翻或修正项）：**
  1. **用户假设「取消 `settings_changed`，改为在启动快搜或 DR 时附带配置快照」**：经 Goose 与 AnythingLLM 源码核验，该方向优于每次改设置都发事件的流水账模式，但存在两项局限：(a) 若彻底不发启动快照，卡在新手引导或模型校验失败阶段、从未发起检索的用户会形成幸存者偏差；(b) 若直接序列化完整 `settings` 对象，会触发 Mixpanel 3 层嵌套与 8 KB 限制，并泄露私有 API host 与邮箱。因此修正为「保留极简 `app_started` + 在快搜/DR/入库任务附带扁平白名单配置投影」。
  2. **用户假设「保留路径原文以排查中文路径问题」**：盲探与调研发现 Mixpanel 的 255 字节截断会导致约 85 个汉字以上的中文路径截丢尾部，且直接发送路径原文违反「除主动反馈外看不到隐私」的目标。经三轮讨论权衡后，确定将两通道分层：Mixpanel 仅发路径粗特征，Sentry 保留完整路径（仅将家目录用户名脱敏为 `~`）。
  3. **代理假设「往 `PlannerPrompt` 加封闭 `subfield` 枚举，并将 `QueryTitle` 改为 JSON 顺手输出分类」**：被本仓代码核查（`PlannerPrompt` 仅跑在快搜、DR 根本不调用；`QueryTitle` 特意采用纯文本输出，且重生成与 DR 续跑时跳过）以及 Tam et al. (2024)、Anthropic Clio、Enterpret 证据推翻。随后根据用户对学科覆盖的需求，收敛为快搜 `PlannerPrompt` 与 DR `Coordinator` 顺手在既有 JSON 输出中新增可选的、非枚举英文短词 `subfield`（以及 DR 的 `domain`）。
- **已观察证据：** 见 §2.2 证据账本（涵盖 Goose、AnythingLLM、Continue、Zed、VS Code、Next.js、Homebrew、Mixpanel、Sentry、Microsoft Windows 文件系统规范、OTel GenAI、PostHog、GitHub Copilot、Anthropic Clio、Tam et al. 2024 与 Enterpret 共 14 项一级来源与本仓代码核查）。
- **已有用户决定：**
  - 前置已落地决定：遥测开关与 `CITEMINE_TELEMETRY_DISABLED=1` 仅关闭使用遥测，保留 Sentry（2026-12-09）；四层 ID 全通道串联（2026-12-09）。
  - 本次讨论确认的 4 项核心决定：路径采选「Sentry 脱敏家目录后保留完整路径、Mixpanel 不发原路径」（方案 C）；取消 `settings_changed` / `pipeline_step` / `dr_event` 与逐次调用事件，改为任务结束聚合汇总与有序 `stage_trace`，前端改用静态 `data-telemetry-id` 与路由停留时长；快搜与 DR 各自顺手产出非枚举 `subfield`（温和归一化，不做含数字丢弃），并补足复制/导出等行为代理；停用默认静默上传的 R2 `query`/`follow_up` run 文件，R2 仅接收主动反馈 `feedback/`（并附带内存 `trace`）。
- **剩余不确定性：**
  - `docext`（独立仓库 `corvo007/docext`）在 Windows 上读取 PDF 与 ONNX 模型时是否全部使用宽字符（`wchar_t` / `_wfopen`）路径，以及发行包 exe manifest 是否已声明 `<activeCodePage>UTF-8</activeCodePage>` 与 `longPathAware`。
  - 非枚举 `subfield` 在不同用户自配模型下的自由词收敛程度（是否会出现过散的长尾词导致看板需要别名归并），需待实际数据回来后观察。

### 2.2 证据账本（Evidence Ledger）

| 结论 | 来源与类型 | 访问日期 | 实际支持 | 反证与局限 | 适用性 | 质量 | 复核触发 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Goose 注释禁用细粒度事件，仅在 `session_started` 附带扁平配置白名单且默认 opt-in | `block/goose` [`posthog.rs`](https://raw.githubusercontent.com/block/goose/main/crates/goose/src/posthog.rs)（开源源码） | 2026-12-09 | 源码明确注释禁用 `error` 与斜杠命令细事件，`send_session_event` 携带 provider/model/mode/extensions 扁平字段 | 注释标注为暂时禁用，未来版本可能放开部分任务事件 | 直接适用（同为本地 AI 桌面与 CLI 工具） | High | Goose 调整 `posthog.rs` 时 |
| AnythingLLM 对高频对话与工具事件设 1800s 冷却，并在 `sent_chat` 附带 7 个扁平配置字段 | `Mintplex-Labs/anything-llm` [`telemetry.js`](https://raw.githubusercontent.com/Mintplex-Labs/anything-llm/master/server/models/telemetry.js)、[`chat.js`](https://raw.githubusercontent.com/Mintplex-Labs/anything-llm/master/server/endpoints/chat.js)（开源源码） | 2026-12-09 | 无 `settings_changed` 事件；`TelemetryCooldown` 对高频 AI 事件冷却 1800s，文档解析冷却 30s；`sent_chat` 附带 7 个枚举/模型名字段 | 内存 Map 重启即清，且长冷却会丢弃单会话多次查询频次，故 CiteMine 采用「结束聚合」而非长冷却丢弃 | 直接适用（同为 Electron + Node + LanceDB 本地 RAG） | High | 调整冷却或聚合策略时 |
| Continue 通过 `TokensBatchingService` 在内存中按模型聚合批处理上报 | `continuedev/continue` [`TokensBatchingService.ts`](https://raw.githubusercontent.com/continuedev/continue/main/core/util/TokensBatchingService.ts)、[`posthog.ts`](https://raw.githubusercontent.com/continuedev/continue/main/core/util/posthog.ts)（开源源码） | 2026-12-09 | 源码验证每 25 次调用或 10 分钟汇总为一条 `tokens_generated_batch` | 全局按模型汇总会丢失单次检索 `query_id` 归因，故 CiteMine 改为按单次任务结束汇总 | 高（聚合降噪思路一致，挂载点按 CiteMine 需求调整） | High | 调整调用聚合粒度时 |
| Zed 用时间窗合并编辑事件、静态 `"Noun Verbed"` 追踪点击并提供本地审计日志 | `zed-industries/zed` [`telemetry.rs`](https://raw.githubusercontent.com/zed-industries/zed/main/crates/client/src/telemetry.rs)、[`event_coalescer.rs`](https://raw.githubusercontent.com/zed-industries/zed/main/crates/client/src/telemetry/event_coalescer.rs)、[`agent_panel.rs`](https://raw.githubusercontent.com/zed-industries/zed/main/crates/agent_ui/src/agent_panel.rs)、[`settings_ui.rs`](https://raw.githubusercontent.com/zed-industries/zed/main/crates/settings_ui/src/settings_ui.rs)（开源源码） | 2026-12-09 | `EventCoalescer` 20s 合并与 10m 限流；UI 点击均为静态事件名与枚举属性 | `settings_ui.rs` 中 `"Settings Searched"` 漏带搜索词文本，且默认 opt-out 曾在社区引发争议 | 静态 UI 事件命名可直接借鉴，并警惕搜索词漏出 | High | Zed 更新遥测规范时 |
| VS Code 启动时按白名单仅收集 number/boolean/enum 设置，动作用 `{ id, from }` | `microsoft/vscode` [`telemetry.contribution.ts`](https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/workbench/contrib/telemetry/browser/telemetry.contribution.ts)、[`telemetry.md`](https://raw.githubusercontent.com/microsoft/vscode-docs/main/docs/configure/telemetry.md)（源码与官方文档） | 2026-12-09 | `getValueToReport` 明确丢弃自由文本设置；`workbenchActionExecuted` 只上报静态 command ID 与入口枚举 | 另有编辑配置文件的文件类型事件，并非不感知配置活动 | 对配置投影字段类型约束有强参考价值 | High | 长期有效 |
| Next.js 与 Homebrew 仅上报配置布尔、计数或三态标记，不报具体值 | `vercel/next.js` [`version.ts`](https://raw.githubusercontent.com/vercel/next.js/canary/packages/next/src/telemetry/events/version.ts)、[`docs.brew.sh/Analytics`](https://docs.brew.sh/Analytics)（源码与官方文档） | 2026-12-09 | Next.js 投影配置为布尔/计数；Homebrew 仅记 `unset`/`default`/`non-default` | 短生命周期 CLI 无需应对桌面端未触发任务即流失的场景 | 支持配置最小化投影原则 | High | 长期有效 |
| Mixpanel 硬性限制字符串 255 字节、嵌套 ≤3 层、对象 ≤8 KB、Breakdown 基数 ~3,000 | [Mixpanel 数据类型文档](https://docs.mixpanel.com/docs/data-structure/property-reference/data-type)摘要 + 本仓 [`Mixpanel.ts`](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Telemetry/Mixpanel.ts#L6-L17)（官方文档摘要与仓库源码） | 2026-12-09 | 官方文档明确 255 字节截断与字符限制，中文约 85 字即截断；本仓代码已实现边界切分 | Mixpanel SPA 文档依赖检索摘要与本仓实测交叉印证 | 硬约束，直接否定在 Mixpanel 传完整路径或嵌套大对象 | High | 更换分析平台或 Mixpanel 调整限额时 |
| VS Code 路径正则 `\w` 漏掉中文与空格；过度脱敏会抹除堆栈；Sentry 服务端默认不洗栈帧路径 | `vscode` [`telemetryUtils.ts`](https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/platform/telemetry/common/telemetryUtils.ts)、[vscode#302289](https://github.com/microsoft/vscode/issues/302289)、[Sentry `RewriteFrames`](https://docs.sentry.io/platforms/javascript/guides/node/configuration/integrations/rewriteframes/)、[Event PII Fields](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/event-pii-fields/)（源码、Issue 与官方文档） | 2026-12-09 | L337 源码证实 `\w` 不识别非 ASCII 与空格；#302289 证实未区分根路径导致堆栈不可读；Sentry 文档证实 `**` 不覆盖 `$frame.abs_path` 且 `RewriteFrames` 不改错误消息 | 位于 `userHome` 下的路径会被 VS Code `userContentRootPatterns` 整段命中替换 | 指导 `Scrub.ts` 使用 Unicode 安全根替换而非 `\w` 正则，且清洗在 SDK 端完成 | High | 升级 Sentry SDK 或调整 `Scrub.ts` 时 |
| Windows 默认 `CP_ACP` 非 UTF-8，C++ 需 `wchar_t`；`MAX_PATH` 为 260 需 `\\?\` 且禁 `/` | [MS UTF-8 Code Pages](https://learn.microsoft.com/en-us/windows/apps/design/globalizing/use-utf8-code-page)、[MS MAX_PATH](https://learn.microsoft.com/en-us/windows/win32/fileio/maximum-file-path-limitation)、[onnxruntime#15889](https://github.com/microsoft/onnxruntime/issues/15889)、[MuPDF `stream-open.c`](https://raw.githubusercontent.com/ArtifexSoftware/mupdf/master/source/fitz/stream-open.c)、[sentry-native `sentry_path_windows.c`](https://raw.githubusercontent.com/getsentry/sentry-native/master/src/path/sentry_path_windows.c)（官方文档与上游源码） | 2026-12-09 | 微软文档证实 Win1903+ 需 manifest 声明否则走 CP936 等传统代码页；ORT 要求 `wchar_t*`；MuPDF 与 sentry-native 使用 `_wopen` | 若用户手动开启 Windows Beta 全局 UTF-8 区域设置可规避 ACP 问题，但默认未开 | 解释为何保留路径长度与非 ASCII 粗特征，以及 Sentry 保留完整脱敏路径的排障依据 | High | 升级 `docext` 或 Windows 打包配置时 |
| OTel GenAI、PostHog、Goose 与 GitHub Copilot 默认不收原文，以模型/token/耗时/采纳行为作代理 | [OTel GenAI](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/gen-ai-spans.md)、[PostHog Privacy Mode](https://posthog.com/docs/llm-analytics/privacy-mode)、[Goose](https://raw.githubusercontent.com/block/goose/main/documentation/docs/guides/usage-data.md)、[Copilot Metrics](https://raw.githubusercontent.com/github/docs/main/content/copilot/reference/copilot-usage-metrics/metrics-api-fields.md)（规范与官方文档） | 2026-12-09 | 原文属性均标 `Opt-In`；Copilot 以 Accept 与 Copy 按钮点击率衡量采纳；Goose 仅报工具名不报参数 | 无原文在非反馈场景下无法做语义错误归因，需靠主动反馈补足 | 直接指导 CiteMine 去除全文参数并补齐行为代理指标 | High | OTel GenAI 进入 Stable 时 |
| Anthropic Clio 单条 LLM 摘要仍有 ~1.5% 隐私残留；JSON 约束在推理任务上伤及中小模型 | [Anthropic Clio (`arXiv:2412.13678`)](https://arxiv.org/html/2412.13678v1)、[Tam et al. (`arXiv:2408.02442v3`)](https://arxiv.org/html/2408.02442v3)（学术论文） | 2026-12-09 | Clio Table 6 给出单条去隐私摘要后仍残留 ~1.5%，需靠大 N 聚类阈值丢弃小簇；Tam et al. Table 1–3 证实推理任务叠加 JSON 约束导致中小模型掉点与高解析错误 | 未直接测量 CiteMine 既有 JSON 输出再追加 1–2 个简单可选字段的边际影响 | 否定自由文本摘要，并要求新增字段保持 `.optional()` 且尽量简短 | High | 接入新弱模型或跑 `test:retrieval` 基准对比时 |
| 静态细分枚举存在 Taxonomy Drift 与 Cross-Branch Leakage 风险 | [Enterpret Blog](https://www.enterpret.com/blog/what-is-a-feedback-taxonomy-and-why-most-teams-get-it-wrong)（行业实践） | 2026-12-09 | 阐述静态细分标签在交叉领域下出现标签重叠与静默归入旧类的问题 | 属于商业分类平台方法论总结，部分比例数据为平台内部经验 | 说明为何 `subfield` 需搭配可控归一化并在看板层面容忍长尾 | Medium | 上线后复核 `subfield` 唯一值分布时 |
| CiteMine 本仓现行代码：Planner 仅跑快搜、DR 用 Coordinator、`QueryTitle` 跳过重生成 | 本仓 [`QueryPlanner.ts`](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/QueryPlanner.ts)、[`Coordinator.ts`](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Coordinator.ts)、[`QueryTitle.ts`](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/QueryTitle.ts)、[`Runs.ts`](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Telemetry/Runs.ts)（仓库源码） | 2026-12-09 | 代码实证 `planQuery` 已产出 `domain`/`queryIntent`/`sourceLanguage` 但未入库遥测；DR 由 Coordinator 负责拆解；`QueryTitle` 重生成与续跑时跳过 | 无 | 决定学科字段挂载在 `PlannerPrompt` 与 DR `Coordinator` 而非 `QueryTitle` | High | 现行代码快照 |

### 2.3 维度一：开源桌面端与本地 AI 工具的埋点 Schema 与事件粒度

**推荐：** 收口到「极简启动快照 + 任务起止配对事件 + 任务结束全流程聚合 + 静态动作 ID」四件套，废弃逐步骤流水事件（`pipeline_step`、`dr_event`）、`settings_changed` 与 DOM 文本点击。`[Source quality: High]`

**对抗检查：** Mixpanel 硬限制单事件 ≤255 属性、嵌套 ≤3 层、对象 ≤8 KB、字符串 ≤255 字节与约 3,000 个分组基数上限；直接传递完整配置对象或自定义域名会导致属性截断与基数溢出。同时，完全取消启动事件会导致新手引导流失盲区，故保留极简 `app_started`。开源工具即使自带本地日志查看器（如 Zed），若无意采集动态文本仍会损害社区信任。

### 2.4 维度二：跨平台桌面应用的路径与错误隐私安全诊断实践

**推荐：** 结合「Windows 非 ASCII 编码（CP_ACP vs UTF-8）、260 字符 `MAX_PATH` 与 `\\?\` 规则、OneDrive/iCloud 占位符锁冲突」机理与「Mixpanel 255 字节截断 + Sentry 服务端不洗帧路径」实证，建议将 Mixpanel 与 Sentry 解耦分层处理。`[Source quality: High]`

**对抗检查：** VS Code 路径脱敏正则因 `\w` 仅匹配 ASCII 而漏脱敏外置盘中文目录与带空格目录；另一方面，过度脱敏会像 `microsoft/vscode#302289` 那样将整条堆栈抹成不可排障的占位符；且 Sentry `RewriteFrames` 仅处理堆栈帧而不清洗错误消息与面包屑，必须在 SDK `beforeSend` 与 `beforeSendLog` 阶段统一替换。

### 2.5 维度三：不收原文下的 AI 习惯分析与 LLM 受控分类实践

**推荐：** 对齐 OTel GenAI 与 PostHog Privacy Mode 基线，默认不收集检索词、子问题、MCP 原文参数与论文标题；以复制/导出/引用点击/重生成/追问深度/取消阶段/Rerank 分数分布作为效果代理指标，并透传 `Planner` 已算出的枚举。`[Source quality: High]`

**对抗检查：** Anthropic Clio 证实单条 LLM 脱敏摘要仍残留 ~1.5% 隐私；Tam et al. (2024) 证实向复杂推理 JSON 强加长 Schema 会拉低中小模型准确率并抬高解析失败率；`QueryTitle.ts` 刻意保持纯文本且在重生成时跳过。因此不应新增自由文本摘要或重度改造 `QueryTitle`。

## 3. 设计讨论

> 本节记录完整推理与多轮权衡过程，保留用户明确表态与原话归因。

### 3.1 决策 1：路径与错误诊断策略（由 B+C 收敛至方案 C）

在初始分析中，代理提出在 Mixpanel 发送路径特征向量（方案 B），在 Sentry 发送基于字符类的保形脱敏路径（方案 C，例如将非拉丁文字折为 `<cjk:n>`、仅保留标点与少量地标词）。

用户第一时间指出纯粹枚举特征覆盖面不足：「那感觉路径特征枚举不完啊」（User Insight）。代理据此修正为「不枚举故障，仅保留根标签、前缀、分隔符、空格标点、乱码与少数系统/云盘地标词，其余折叠为字符类占位符」。用户随即进一步追问可操作边界：「或者从第x层目录开始脱敏 这样无论前面在哪 我们都知道」，并在代理展示第 1/2/3 层各自会漏用户名或丢失 `AppData`/`OneDrive` 位置后，对地标白名单本身也给出关键否定判断：「那问题是我们也枚举不完啊」（User Insight）。

在「任何不查表的算法都无法区分未知文件夹是网盘名还是课题名」这一本质约束下，代理摆出三选一权衡：选项 A（零白名单、仅替换 4 个动态根后全段保形折叠）、选项 B（极小系统词表 + 保形折叠）、选项 C（Sentry 仅替换家目录用户名为 `~`，保留完整路径供排障；Mixpanel 不发原路径）。用户明确拍板选择选项 C：「只能是c了 排障需要完整路径 遥测不用」。

**最终决议：** Mixpanel 彻底移除 `data_dir`、`ocr_call.path` 与 `ocr_call.file` 原文，仅保留 4 个粗特征字段；Sentry 恢复家目录用户名脱敏为 `~` 并保留其余路径片段与文件名原文，满足中文路径与编码排障需要。

### 3.2 决策 2：配置快照时机、全流程结束聚合与前端交互（2A 至 2D）

针对「配置变更如何上报」与「如何消除高频事件噪音」，讨论按四个子项收敛：

- **2A 配置快照时机**：用户提出设置切换时不发事件，启动 DR 或快搜时再发。结合调研揭示的「引导阶段流失盲区」与「Mixpanel 嵌套/基数限制」，双方确认：删掉 `settings_changed`；保留极简 `app_started`（系统环境、库与论文规模分档、是否自定义数据目录）；新增 `query_started` 携带扁平白名单配置投影（用 `host_kind` 枚举替代原始 `baseUrl`/`apiHost`）；`papers_ingested` 附代入库相关配置（`ocr_mode`、`ocr_providers`、`has_proxy`、`zotero_bridge`）。
- **2B 全流程结束聚合**：代理在比较「保留单次调用事件（口径 1）」与「聚合上报（口径 2）」时，用户明确选择任务结束聚合：「2b 直接结束（成功/失败/终止）时聚合上报方便我们分析具体的用时和卡点」（User Insight）。据此，不仅砍掉逐条的 `pipeline_step` 与 `dr_event`，连同逐次的 `llm_call`、`embedding_call`、`rerank_call`、`ocr_call` 也改为在内存收集、随 `query_completed` / `follow_up_completed` / `papers_ingested` 在结束时（无论成功、失败还是手动取消）一次性汇总上报，包含检索、重排、下载、入库与模型调用全流程的无隐私元数据与卡点阶段 `last_stage`。
- **2C 前端页面与点击**：用户确认「2c 知道用户点了什么 停留了多久就行了」。结合 Zed/VS Code 实践，确定 `ui_clicked` 彻底停读 DOM `textContent` 与 `href`，只在关键交互控件标注静态 `data-telemetry-id`；`page_viewed` 剥离具体查询/论文路径与 `search` 参数，仅保留路由模板 `route`/`from_route` 与上页停留毫秒数 `previous_ms`。
- **2D 起止配对漏斗**：用户确认引入 `query_started` 与 `query_completed` 配对，用于精确统计取消率与进程中途崩溃未完成率。

### 3.3 决策 3：无原文下的学科分类与行为代理指标

代理最初基于 Clio、Tam et al. (2024) 与 Enterpret 的证据，建议不往 LLM 新增任何纯遥测分类字段，仅透传 `Planner` 已算出的 `domain`/`queryIntent`/`sourceLanguage`。

用户从实际产品运营视角提出明确修正：「话说我们不是已经有主动反馈功能了吗 如果不反馈的话：然后让快搜再生成一个子学科（不枚举） dr也差不多 让协调者多生成两个字段 然后复制导出操作什么的 也可以做」（User Insight）。随后在代理提出「含数字编号如 `G12C` 直接丢弃为 null」的清洗规则时，用户进一步纠正：「丢弃倒不至于 会误伤」（User Insight）。

**最终决议：** 尊重用户领域判断，确定以下折中方案：
1. 快搜在 `PlannerPrompt.ts` 中透传既有的 `domain`（8 枚举）、`queryIntent`（7 枚举）、`sourceLanguage` 与筛选开关，并在既有 JSON 中增加 1 个可选字段 `subfield`（不预设枚举，提示词引导模型输出 1 至 3 个英文标准二级学科词）。
2. Deep Research 利用既有 `Coordinator`（同时覆盖主路径 `coordinatorTodoOutputSchema` 与兜底 `decompositionResultSchema`）顺手多生成 2 个可选字段：`domain`（与快搜共享同一套 8 枚举）与 `subfield`（同上）。所有新增字段在 Zod schema 上均为 `.optional()`，即便用户自配的小模型漏掉或未产出，绝不影响规划与研究主流程。
3. 代码侧对 `subfield` 仅做温和归一化（小写、合并多余空白、截断至 40 字符），不做基于数字的粗暴丢弃；同时补齐复制、导出 Word、引用卡片点击、重生成、追问深度与取消卡点等行为代理指标。

### 3.4 决策 4：R2 仅接收主动反馈文件与流水线还原能力

在核查当前默认 `run` 文件的真实载荷后，确认其虽已移除回答与段落原文，但仍包含提问原文、检索计划、命中论文标题/DOI 与 DR 子问题/工具参数。用户据此决定：「把元数据合并到mixpenal 包括检索等全流程 让run只接受反馈文件」（User Insight）。同时用户关切这一改动对全流程排查的影响：「我们应该还是能还原出流水线的运行过程吧」。

**最终决议：**
1. 停用 `Runs.ts` 中默认静默上传 `query` 与 `follow_up` run 文件的逻辑，R2 collector（`collector/`）只接收用户主动提交的 `feedback/` 文件。
2. `Tracer.ts` 在 `Feedback.ts` 提交主动反馈时将对应运行的内存 `trace` 合并写入 `feedback/` 文件，保证主动反馈的毫秒级 span 甘特图零损失。
3. 为确保场景 1（纯 Mixpanel、无报错无反馈）仍能清晰还原流水线运行顺序与卡点，在 `query_completed` 中新增紧凑有序数组 `stage_trace`（每项格式为 `阶段:状态:耗时ms`，例如 `["planning:ok:1180", "online_search:ok:14200", "reranking:ok:760", "answering:cancelled:3800"]`），配合检索获取漏斗计数、模型聚合指标、DR 工具调用计数与 Sentry 的 200 条有序 pino 面包屑，实现三档清晰分工的流水线过程还原。

## 4. 设计

### 4.1 三通道职责与隐私边界总表

| 通道 | 定位 | 开关控制 | 允许外发的内容 | 明确禁止外发的内容 |
| --- | --- | --- | --- | --- |
| **Mixpanel** | 习惯调查、性能统计、无隐私全流程流水线还原 | 用户开关 + `CITEMINE_TELEMETRY_DISABLED` + `CI` | 四层 ID、硬件与配置投影、路径粗特征、`domain`/`subfield`/`query_intent`/`source_language`、`stage_trace`、全流程数量/耗时/分数/token 聚合、行为代理、静态 `data-telemetry-id` | 提问与追问原文、标题、检索词、论文标题/DOI/文件名、书库名、`data_dir`/路径原文、私有 URL/邮箱、MCP 原文参数、DOM 文本、自由文本日志与完整错误字符串 |
| **Sentry** | 故障追踪、500 与原生崩溃排障（保留路径结构） | 常开；仅 `CI` 或无 DSN 构建关闭（`CITEMINE_TELEMETRY_DEBUG=1` 仅打印） | 四层 ID tag、异常堆栈、阶段/状态面包屑（200 条）与 warn/error Logs、已将家目录替换为 `~` 的完整路径、脱敏凭证后的错误上下文、原生崩溃栈 | HTTP 请求体、URL Query 参数、GenAI/MCP 输入输出、SQL 查询参数、用户提问与论文标题、`papers.json` 附件、家目录用户名、API Key/Token |
| **R2 (`feedback/`)** | 回答与综述质量深度排查（唯一完整现场通道） | 与遥测开关独立；仅用户主动点 👍/👎 提交时入队 | 评分、标签、评论、完整提问与回答/综述、证据段落原文、完整 DR 事件日志、内存 `trace`、`installId` + `sessionId` + `runId` | 非用户主动提交的静默 `query`/`follow_up` 运行文件 |

### 4.2 四层串联 ID 契约

延续 12-09 已落地实现，所有通道共用以下 4 个核心标识（另加辅助执行标识）：

- `installId`：安装级持久化随机 UUID（`<telemetryDir>/telemetry.json`），对应 Mixpanel `distinct_id`、JS/页面/原生 Sentry `user.id` 与 R2 路径前缀及顶层 `installId`。
- `session_id`：进程级随机 UUID（守护进程单次运行周期恒定），对应 Mixpanel 公共属性 `session_id`、JS/页面/原生 Sentry `session_id` tag、R2 顶层 `sessionId`。
- `query_id` / `follow_up_id`（R2 反馈里作 `runId`）：问题/追问级 ID，覆盖 Mixpanel 相关事件、`captureError` 与 `LogBridge` 的 Sentry tag 及 R2 反馈字段。
- `task_id` / `request_id`：单次后台任务或 HTTP 请求 ID，写入 Sentry tag/日志与 Mixpanel 结束聚合事件。
- 关联反馈标识：`sentry_event_id`（关联 Mixpanel 失败事件与 Sentry Issue）、`feedback_file`（关联 `feedback_submitted` 与 R2 对象键）。

### 4.3 最终 Mixpanel 事件清单与核心属性

精简合并后，Mixpanel 收敛为 **17 个低噪音、无自由文本的核心事件**（彻底移除 `settings_changed`、`pipeline_step`、`dr_event` 与逐次 `llm_call`/`embedding_call`/`rerank_call`/`ocr_call`）：

| 类别 | 事件名 | 触发时机 | 核心属性（全部受 Zod 校验，字符串 ≤255 字节） |
| --- | --- | --- | --- |
| **环境与生命周期** | `app_started` | 守护进程启动 | `library_count`、`dr_library_count`、`paper_count`（不再发 `libraries` 名称列表）；`custom_data_dir`、`data_dir_cloud_sync`、`data_dir_has_non_ascii`、`data_dir_over_260`（不再发 `data_dir`）；各角色模型名、provider 类型与 `host_kind` 枚举（不再发私有 `baseUrl`/`apiHost`）；`ocr_mode`、`ocr_providers`、启用的搜索与领域源列表、`zotero_configured`、`zotero_bridge`、`remote_access`、`has_proxy`、`locale`、`time_zone`、`onboarding_completed` |
| | `system_info` | 守护进程启动 | `os_product`、`os_release`、`arch`、`translated`、`virtual_machine`、`cpu_model`、`cpu_count`、`memory_gb`、`free_memory_gb`、`data_disk_free_gb`、`node_version`、`electron_version` |
| | `local_extraction_system` | 本地 OCR 模型就绪 | `layout_backend`、`layout_fallback_reason`、`table_backend`、`table_fallback_reason`、`ort_version`、`cpu_features`、`gpu_count`、`gpus` |
| | `daemon_stopped` | 守护进程优雅退出 | `uptime_s`、`delivery_failures` |
| | `local_models_download` | 本地模型下载结束 | `outcome`、`endpoint`、`duration_ms`、`received_mb`、`error_kind` |
| **核心任务漏斗与全流程聚合** | `query_started` | 快搜或 DR 启动 | `query_id`、`mode`、`trigger`、`list_only`、`scope_all`、`preference`、`mention_count`、`client`、`has_proxy`、`max_candidates`、`answer_passages`、`dr_max_rounds`、实际生效的 `model_*` 与 `host_kind`、`enabled_search_providers`、`enabled_domain_providers` |
| | `query_completed` | 快搜或 DR 结束（ok/error/cancelled） | `query_id`、`mode`、`trigger`、`outcome`、`error_kind`、`last_stage`、`duration_ms`、`stage_trace`（有序 `stage:status:ms` 列表）、`domain`、`subfield`、`query_intent`、`source_language`、`question_chars`、`has_filters`；**检索与获取漏斗**（`local_hits`、`online_candidates`、`acquired_papers`、`ingested_ok`、`ingested_failed`、`evidence_count`、`evidence_papers`、`full_text_evidence`、`read_by_answer_papers`、`zero_evidence`、`top_rerank_score`、`median_rerank_score`）；**阶段耗时**（`ms_*`）；**全流程汇总**（`llm_calls`、`llm_errors`、`llm_input_tokens`、`llm_output_tokens`、`llm_cached_tokens`、`llm_avg_ttft_ms`、`embedding_calls`、`embedding_tokens`、`rerank_calls`、`rerank_docs`、`ocr_calls`、`ocr_pages`）；**DR 专属**（`dr_rounds`、`dr_subquestions`、`dr_tool_counts` 工具名计数数组、`dr_citations`、`cost_usd`）；`answer_chars`、`sentry_event_id`（**不再发 `question`、`title`、`library_id`、`error_message`、`run_file`**） |
| | `follow_up_completed` | 追问结束（ok/error/cancelled） | `follow_up_id`、`query_id`、`seq`、`outcome`、`error_kind`、`duration_ms`、`has_quote`、`mention_count`、`question_chars`、`language`、`evidence_count`、`answer_chars`、`llm_calls`、`llm_input_tokens`、`llm_output_tokens`、`llm_avg_ttft_ms`、`sentry_event_id`（**不再发 `question`、`error_message`、`run_file`**） |
| | `papers_ingested` | 上传、Zotero 或同步入库结束 | `source`、`outcome`、`error_kind`、`duration_ms`、`total`、`ingested`、`failed`、`ocr_mode`、`ocr_providers`、`has_proxy`、`zotero_bridge`、`ocr_calls`、`ocr_pages`、`ocr_total_ms`、`embedding_calls`、`embedding_tokens`、`path_has_non_ascii`、`path_over_260`、`sentry_event_id`（**不再发 `papers`、`failed_papers`、`library_id`、`error_message`**） |
| **聚合与 MCP** | `provider_attempts` | 每批发送聚合（按 stage × provider） | `stage`、`provider`、`attempts`、`ok`、`failed`、`success_rate`、`failure_kinds`、`total_ms`、`avg_ms`、`max_ms`（**去掉自由文本 `last_errors`**） |
| | `api_requests` | 每批发送聚合（按 client × route） | `client`、`route`、`count`、`errors`、`client_errors`、`avg_ms`、`max_ms` |
| | `mcp_tool_called` | MCP 工具调用结束 | `tool`、`outcome`、`duration_ms`、`result_chars`、`error_kind`、受控非文本枚举参数白名单（如 `mode`/`limit`，**不再发任意 `arg_*` 与 `error_message` 原文**） |
| **前端交互与质量代理** | `page_viewed` | 前端路由切换 | `client`、`route`（模板如 `/search/:id`）、`from_route`、`previous_ms`、`language`、`viewport`、`theme`（**去掉具体 `path`、`search` 与 `from` 原文**） |
| | `ui_clicked` | 标注了静态 `data-telemetry-id` 的控件点击 | `client`、`action_id`（静态白名单标识，如 `copy_answer`、`export_word`、`open_citation`、`regenerate_query`、`test_provider`）、`route`、`section`、`disabled`（**彻底停读 `textContent`、`aria-label` 与 `href`**） |
| | `export_completed` | 复制或导出 Word | `client`、`route`、`format`（`copy`/`word`）、`surface`（`answer`/`report`/`follow_up`） |
| | `error_shown` | 前端展示错误提示 | `client`、`route`、`where`、`error_code`（仅规范错误码或分类，**不发含用户文本的 `message`**） |
| | `feedback_submitted` | 用户主动提交 👍/👎 | `query_id`、`follow_up_id`、`mode`、`target`、`rating`、`tags`、`has_comment`、`feedback_file` |

### 4.4 Sentry 脱敏与排障规范

1. **路径清洗策略（决策 1 选项 C）**：在 `src/Lib/Telemetry/Scrub.ts` 中恢复家目录用户名脱敏（`os.homedir()` 精确前缀与通用的 `/Users/<name>/`、`C:\Users\<name>\`、`/home/<name>/` 用户名段替换为 `~`），同时保留其后的完整目录名与文件名（包括中文、空格、标点与乱码形态），便于定位中文路径、长路径与云盘同步异常；继续复用 `LogRedaction` 清洗全部凭证与 URL 敏感参数。
2. **SDK 采集收敛（`src/Lib/Telemetry/Sentry.ts`）**：关闭 `dataCollection` 中的 `httpBodies`、`urlQueryParams`、`genAI`、`mcp`、`databaseQueryData` 与 `cookies`，避免将接口提问参数与 SQL 变量自动附着到报错事件；移除 `childProcessIntegration({ includeChildProcessArgs: true })` 的命令行参数采集或确保过清洗。
3. **上下文与附件收敛**：`Runs.ts` 中 `captureError` 仅保留 `query_id`、`follow_up_id`、`mode`、`trigger`、`status`、`errorCode`、`durationMs`、`timings` 与 `last_stage`，移除 `contexts.run.question`、`title`、`follow_up.question` 与 `ingestSettled` 的 `papers.json` 附件。
4. **日志与面包屑过滤**：`LogBridge.ts` 保留 200 条面包屑与 warn/error Sentry Logs 以维持近 1:1 过程回放，同时在进入 Sentry 前剥离已知携带提问原文或论文标题的结构化日志字段，避免通过日志旁路泄露科研文本。

### 4.5 R2 主动反馈与内存 Trace 衔接

1. 移除 `src/Services/Telemetry/Runs.ts` 中 `queryRunSettled` 与 `followUpSettled` 的 `queueRunFile(...)` 调用，不再向 R2 上传默认 `query` 或 `follow_up` run 文件。
2. `src/Lib/Pipeline/Tracer.ts` 保留内存最近 20 份 trace，新增非破坏性读取方法 `peekTrace(queryId)`（或与 `takeTrace` 共用内存缓存，避免一次查询只能读一次），供 `src/Services/Feedback/Feedback.ts` 在用户主动提交反馈时将完整 `trace` 一并写入 `feedback/` 文件。
3. `collector/` 维持现有 `feedback/` 校验、限流与每日预算机制；是否收紧路径白名单拒绝非 `feedback/` 前缀可在部署侧按兼容性决定（保留现有 `feedback/` 格式即可无缝读取）。

### 4.6 `PlannerPrompt` 与 DR `Coordinator` 可选学科字段契约

1. **快搜（`src/Types/Query.ts`、`src/Services/Query/PlannerPrompt.ts`）**：
   - 在 `researchPlanSchema` 中新增 `subfield: z.string().optional()`（在 lenient parse 阶段同样为可选）。
   - 在 `PlannerPrompt.ts` 中补充一行精简提示：输出 1 至 3 个英文标准二级学科词（例如 `pharmacology`、`medicinal chemistry`、`neuroscience`），严禁出现具体药物名、靶点、基因或项目缩写；省略不确定的长描述。
2. **Deep Research（`src/Types/DeepResearch.ts`、`src/Services/Query/DeepResearch/Prompts.ts`、`Coordinator.ts`）**：
   - 在 `coordinatorTodoOutputSchema` 与 `decompositionResultSchema` 中新增可选的 `domain: queryDomainSchema.optional()` 与 `subfield: z.string().optional()`（从首个成功项提取并保存在 `Coordinator` 返回结果或运行上下文中）。
   - 在 Coordinator 输出提示词末尾增加对应可选字段说明，明确缺失时不影响任务拆解。
3. **温和归一化（`normalizeSubfield`）**：在进入遥测前统一转为小写、折叠空白字符、截取前 40 字符，空串转为 `null`；按用户指示不做含数字丢弃，避免误伤正常学科表述。

## 5. 分阶段实施路线图

| 阶段 | 范围与核心文件 | 改动量估 | 验收标准 |
| --- | --- | --- | --- |
| **Phase 1：隐私裁剪、Sentry 路径脱敏与 R2 收口** | `Scrub.ts`（家目录 `~` 替换）、`Sentry.ts`（收敛 `dataCollection`）、`LogBridge.ts`（剥离文本日志字段）、`Runs.ts`（去掉默认 `queueRunFile`、`papers.json` 附件与文本 context）、`Feedback.ts` + `Tracer.ts`（`feedback/` 附带 `trace`）、`Startup.ts`（`app_started` 去掉 `libraries`/`data_dir`/原始 URL，改为 `host_kind` 与路径粗特征）、`MCP/Telemetry.ts`、`Settings.ts`（移除 `settings_changed`） | 中（约 8–10 个后端文件） | `CITEMINE_TELEMETRY_DEBUG=1` 下跑一次快搜、DR 与入库：Mixpanel 与 Sentry 输出中问题原文、论文标题、书库名、私有域名与家目录用户名出现 0 次；Sentry 仍保留 `~/` 之后的完整路径；R2 仅在主动提交反馈时入队 `feedback/` 文件且内含完整 `trace` |
| **Phase 2：`query_started`、结束全流程聚合与 `stage_trace`** | 新增 `Lib/Telemetry/RunAccumulator.ts`（按 `queryId`/`taskId` 内存中累积 `stage_trace`、检索漏斗计数、LLM/Embedding/Rerank/OCR 汇总、DR 工具调用计数）、`Types/Telemetry.ts`、`Telemetry.ts`、`ProgressReporter.ts`、`DrEventRepository.ts`、`CallTelemetry.ts`、`Counted.ts`、`OCR.ts`、`Runs.ts` | 中大（约 10–12 个后端文件） | 一次快搜与一次 DR 在成功、失败、手动取消三种结局下均只发出 `query_started` + `query_completed`，且 `stage_trace`、`ms_*`、模型聚合与工具计数完整准确；`pipeline_step`、`dr_event` 与逐次调用事件归零 |
| **Phase 3：`Planner` 与 DR `Coordinator` 学科字段透传与新增** | `Types/Query.ts`、`PlannerPrompt.ts`、`Types/DeepResearch.ts`、`DeepResearch/Prompts.ts`、`Coordinator.ts`、`Runs.ts` | 小（约 6 个文件） | 快搜 `query_completed` 正确透传 `domain`/`query_intent`/`source_language`/`subfield`；DR 正确带出 `domain`/`subfield`；`yarn test:retrieval` 验证规划质量与解析成功率无回退 |
| **Phase 4：前端静态点击 ID、停留时长与全量回归** | `frontend/src/Features/Telemetry/`（`usePageTelemetry.ts`、`Telemetry.ts`、`Telemetry.test.tsx`）、核心交互组件加 `data-telemetry-id`（导出、复制、引用卡片、重生成、模式切换、模型测试、MCP 一键配置） | 小中（前端遥测模块 + 少量组件属性） | `ui_clicked` 不再包含任何 DOM 文本或 `href`，仅传静态 `action_id`；`page_viewed` 仅传路由模板与 `previous_ms`；`yarn typecheck`、`yarn lint`、`yarn test:frontend` 全通过 |

## 6. 开放问题

1. **`docext` Windows 宽字符路径与 manifest 核对（2026-12-11 已完成源码核查并补齐 SEA manifest）**：
   - 逐文件核查独立仓库 `corvo007/docext`（`v0.5.3`）全部 6 处 Windows 路径入口：`ort_runtime.cpp`（`SetDllDirectoryW` + `LoadLibraryW`、`Ort::Session` 宽字符构造）、`mupdf_context.cpp`（MuPDF 1.27.0 内部 `fz_fopen_utf8` → `_wfopen`）、`image_ops.cpp`（`std::filesystem::u8path` + `_wfopen` + `MoveFileExW`）、`crash_reporting.cpp`（`sentry_options_set_database_pathw` / `handler_pathw`）已 100% 宽字符化，无需修改 `corvo007/docext`。
   - 因 Windows 忽略 DLL 自身 manifest，仅对宿主 `.exe` 生效，且 Node 22 原生 `node.exe` 未声明 `longPathAware` / `activeCodePage`，已在主仓新增 `scripts/citemine.win.manifest` 与 `scripts/win-manifest.mjs` 并接入 `scripts/build-sea.mjs`：Windows SEA 构建在 `postject` 注入前通过 Windows SDK `mt.exe` 合并 `<longPathAware>true</longPathAware>` 与 `<activeCodePage>UTF-8</activeCodePage>`，并在 `postject` 之后回读验证。已于 2026-12-11 在阿里云 Windows Server 2022 中文版（CP936）实机验收通过：`CI=1` 下自动从 `Windows Kits\10\bin\10.0.22621.0\x64\mt.exe` 发现工具并合并 manifest，`postject` 注入 `NODE_SEA_BLOB` 后回读 RT_MANIFEST 完整保留原 `trustInfo`/`supportedOS` 与两项新声明；`scripts/smoke.mjs` 3/3 通过，319 字符多级中文长路径 `CITEMINE_DATA_DIR` 下 `citemine.exe serve --daemon --json` 成功启动建库。
2. **非枚举 `subfield` 的实际基数收敛度**：在用户自配的多样化模型下，自由词 `subfield` 上线后可能出现同义变体或长尾词，需上线收集首批 Mixpanel 数据后观察唯一值数量，决定是否在看板层做别名映射或后续收敛策略。

## 7. 来源

- **学术论文：** Tamkin et al., *Clio: Privacy-Preserving Insights into Real-World AI Use* (`https://www.anthropic.com/research/clio`, `https://arxiv.org/html/2412.13678v1`)；Tam et al., *Let Me Speak Freely? A Study on the Impact of Format Restrictions on Performance of Large Language Models* (`https://arxiv.org/html/2408.02442v3`)
- **竞品与同类开源产品：** Block Goose (`https://raw.githubusercontent.com/block/goose/main/crates/goose/src/posthog.rs`, `https://raw.githubusercontent.com/block/goose/main/documentation/docs/guides/usage-data.md`)；AnythingLLM (`https://raw.githubusercontent.com/Mintplex-Labs/anything-llm/master/server/models/telemetry.js`, `https://raw.githubusercontent.com/Mintplex-Labs/anything-llm/master/server/endpoints/chat.js`)；Continue (`https://raw.githubusercontent.com/continuedev/continue/main/core/util/TokensBatchingService.ts`, `https://raw.githubusercontent.com/continuedev/continue/main/core/util/posthog.ts`, `https://raw.githubusercontent.com/continuedev/continue/main/docs/customize/deep-dives/development-data.mdx`)；Zed (`https://raw.githubusercontent.com/zed-industries/zed/main/crates/client/src/telemetry.rs`, `https://raw.githubusercontent.com/zed-industries/zed/main/crates/client/src/telemetry/event_coalescer.rs`, `https://raw.githubusercontent.com/zed-industries/zed/main/crates/agent_ui/src/agent_panel.rs`, `https://raw.githubusercontent.com/zed-industries/zed/main/crates/settings_ui/src/settings_ui.rs`)；VS Code (`https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/workbench/contrib/telemetry/browser/telemetry.contribution.ts`, `https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/platform/telemetry/common/telemetryUtils.ts`, `https://raw.githubusercontent.com/microsoft/vscode-docs/main/docs/configure/telemetry.md`, `https://github.com/microsoft/vscode/issues/302289`)；Next.js (`https://raw.githubusercontent.com/vercel/next.js/canary/packages/next/src/telemetry/events/version.ts`)；Homebrew (`https://docs.brew.sh/Analytics`)；GitHub Copilot Metrics (`https://raw.githubusercontent.com/github/docs/main/content/copilot/reference/copilot-usage-metrics/metrics-api-fields.md`)；Cursor (`https://cursor.com/security`)
- **技术文档：** OpenTelemetry GenAI Semantic Conventions (`https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/gen-ai-spans.md`, `client-inference.md`, `retrieval.md`)；PostHog LLM Privacy Mode (`https://posthog.com/docs/llm-analytics/privacy-mode`)；Sentry Docs & SDK (`https://docs.sentry.io/platforms/javascript/guides/node/configuration/integrations/rewriteframes/`, `https://raw.githubusercontent.com/getsentry/sentry-javascript/develop/packages/core/src/integrations/rewriteframes.ts`, `https://docs.sentry.io/security-legal-pii/scrubbing/advanced-datascrubbing/`, `https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/event-pii-fields/`)；Microsoft Windows Docs (`https://learn.microsoft.com/en-us/windows/apps/design/globalizing/use-utf8-code-page`, `https://learn.microsoft.com/en-us/windows/win32/fileio/maximum-file-path-limitation`)；ONNX Runtime (`https://github.com/microsoft/onnxruntime/issues/15889`)；MuPDF (`https://raw.githubusercontent.com/ArtifexSoftware/mupdf/master/source/fitz/stream-open.c`)；sentry-native (`https://raw.githubusercontent.com/getsentry/sentry-native/master/src/path/sentry_path_windows.c`)；Enterpret (`https://www.enterpret.com/blog/what-is-a-feedback-taxonomy-and-why-most-teams-get-it-wrong`)
- **本仓代码与历史设计：** `docs/plans/2026-11-29-telemetry-and-crash-reporting.md`、`docs/reports/2026-12-08-telemetry-review.md`、`src/Lib/Telemetry/`、`src/Services/Telemetry/`、`src/Services/Query/PlannerPrompt.ts`、`src/Services/Query/DeepResearch/Coordinator.ts`、`src/Services/Query/QueryTitle.ts`、`frontend/src/Features/Telemetry/`
- **用户领域知识：** 「只能是c了 排障需要完整路径 遥测不用」（路径隐私分级判断）；「2b 直接结束（成功/失败/终止）时聚合上报方便我们分析具体的用时和卡点」（结束全流程聚合判断）；「话说我们不是已经有主动反馈功能了吗 如果不反馈的话：然后让快搜再生成一个子学科（不枚举） dr也差不多 让协调者多生成两个字段 然后复制导出操作什么的 也可以做」（无反馈场景学科补充与行为代理判断）；「丢弃倒不至于 会误伤」（反对含数字粗暴丢弃规则）；「把元数据合并到mixpenal 包括检索等全流程 让run只接受反馈文件」（R2 职责收口）；「我们应该还是能还原出流水线的运行过程吧」（推动补充有序 `stage_trace` 字段）
