# 追问（快搜与 Deep Research 结果上继续提问）

2026-10-25。用户要求：快搜和 DR 都能追问；答案下方原来的三个按钮改成小按钮；选中的文字可以附加到追问里。

## 为什么这样做

backlog（`2026-06-30-backlog-design-notes.md`「前端聊天 + 追问」）早定下：追问和独立聊天是同一件事，即 LLM + 原子工具的 function calling 循环，区别只在初始上下文。那份笔记写的是"框架选型 Vercel AI SDK 或类似，不自建 agent loop"，但写的时候 DR 还没有现在这套 `runAgentLoop`（前缀缓存、闸门重试、上下文压缩、并发只读工具、成本统计）和工具注册。按第一原则 #5 / #18，再引一个 SDK 等于第二套循环，不占任何独有格子，所以**复用 DR 的循环和工具**，不引新依赖。

## 怎么做

**后端**（`src/Services/Query/FollowUp/`、`src/Routes/FollowUps.ts`、`followups` 表）

- `POST /api/queries/:id/followups { question, quote? }`：只接受已结束且有答案的运行，同一运行同时只允许一个追问在跑（409）。后台任务 + SSE 观察者，与查询同一套 TaskRegistry；`GET …/followups` 列出、`GET …/:followUpId/stream` 重连或回放、`POST …/:followUpId/cancel` 取消；启动时把残留的 running 标为 cancelled。
- 循环：`runAgentLoop` + 三个库工具（`search_library` / `read_paper` / `get_paper_details`）+ DR 的领域工具（10-31 起）+ 在线论文搜索 / 获取（11-04 起，见下文），模型用 answer 角色，最多 12 步（10-31 前为 8），跑满时用收尾提示逼它就已有证据作答。快搜追问的检索范围沿用原查询（单库或全部），DR 追问搜全部库，与 DR 一致。
- 上下文：原问题、答案或报告、证据段落、之前追问读过的数据库记录（每条一行）、之前的追问、用户引用的选段。
- **编号**：快搜证据按原 rank 固定为 E1…En，之前追问找到的段落和记录保留原号，DR 报告的 [n] 参考文献号跳过（报告自己的记录以原号恢复，见下文），新段落和记录接在最大号之后（`FollowUpNumbering.ts`，基于 `ShortTagRegistry.reserve` / `skipPast`）。所以一页上的编号唯一：快搜的 89 号就是证据面板的第 89 张卡，DR 的追问证据从参考文献最大号 + 1 开始。
- **存储**：答案像快搜答案一样存规范 id（段落 `[ctx-…]`，记录 `[nct-…]` / `[fda-…]` / `[db-…]`；DR 的 [n] 保持原样），编造的标签由 `dropUnmappedCitations` 去掉；每轮只存它引用的新段落和记录：`followups.evidence` 为 `kind: "passage"`（与证据卡同形状）| `kind: "record"`（冻结快照，与 DR 报告参考文献同形状），`rank` 即编号；10-31 前的行没有 kind，按段落读。
- 流事件：`status`（`init` / `tool` + 检索词或查询对象、`source` / `answering`）、`evidence`（段落或记录）、`answer_delta`、最终 `answer`。回答流式输出中取消（11-01，验收 #5）：LLM 门面在信号触发后一律抛 `AbortError` / `TimeoutError`（SDK 中止时静默结束流，曾把截断的回答存成 done），这一轮存为 cancelled，保留最后一次工具步骤之后流出的文字及其引用的来源，`status: cancelled` 事件带上存储形式的 `answer`（实时与回放一致），页面显示"部分回答"提示，导出只收 done 的轮次。

**前端**（`frontend/src/Pages/FollowUp/`）

- `useFollowUps(queryId)` 读取、重连、发起、取消；`reduceFollowUpTurn` 纯 reducer，进 SSE 覆盖测试。工具步骤开始时清空已流出的文字（那是调工具前的自言自语）；最终答案到达时只留被引用的段落，与刷新后一致。
- 快搜：答案下方三个小按钮；追问轮接在答案后；追问框固定在回答列底部；追问段落和记录接在证据面板末尾、单独小标题，chip 点击滚动到卡片。DR：追问轮接在报告后（`ReportView` 移到 `Pages/Dr/ReportView.tsx`），追问框在报告标签底部，追问 chip 在侧边抽屉打开段落或记录；`Markdown` 同时渲染 [n] 与段落 / 记录 chip。
- 选中引用：在答案 / 报告 / 之前的追问里选中文字，浮出"引用追问"按钮（只在该区域内、≤ 8000 字）；引用显示在追问框上方，可去掉。chip 数字两侧加视觉隐藏的方括号，选中和复制得到 `[41][61]` 而不是 `4161`。

## 答案操作（10-25 晚续，用户决定）

用户：每个答案都应是"复制 / 重新生成"；重新生成前面的答案、后面的对话跟着失效是主流做法，不是不做的理由。

- **每个答案都有复制和重新生成**。快搜原始答案的"重新检索"改为原地"重新生成"：`POST /api/queries/:id/regenerate` 在同一 id 下按原问题、模式、范围重跑（先清 filters / 证据 / media / 答案），URL 不变。追问某一轮：`POST …/followups/:followUpId/regenerate` 同一问题和引用原地重答。DR 报告只加"复制报告"——重新生成报告是一次 30–90 分钟的运行，已有"新研究"和"续跑"。
- **重新生成会删掉它之后的追问**（它们问的是旧答案）。下面有追问时按钮先变成"清除下面 N 轮追问并重新生成"，4 秒内再点才执行。不做分支 / 版本。
- **转 DR**：快搜的每个答案都有（原始答案带原问题；追问带"追问 + 原问题作为背景"，DR 输入框可改后再开始）；DR 页的追问没有。
- 实测（本库测试查询 `q-1792939434942-5c8d7w`）：两轮追问后重新生成第一轮，第二轮在页面与库中都删除、第一轮原地重答；原始答案重新生成 16 s，URL 不变，追问清空，100 条证据无重复。

## 实测（2026-10-25，开发后端 3010 + 前端 5181）

- 快搜"BSH 与 BPA T/B"，追问头颈部 T/B：1 步、0 工具、7.2 s、前缀缓存 96%、约 $0.002；原证据里有 EORTC 11001 头颈数据，答案正确引用。追问 BPA 增溶剂型：检索本库后新段落 89–101 进入证据面板"追问找到的证据"，答案 chip 正确。
- DR"BNCT 硼递送"报告，追问 BPA-果糖 vs 山梨醇：6 次 `search_library`，新段落从 92 号起，存 19 条被引段落；答案明确"库里没有头对头研究"并列出可得数据。
- 修掉的问题：同一步并发工具调用导致证据事件重复（以已发送集合判重）；追问段落带存储层"标题 > 章节:"前缀（`splitContextPrefix`）；`server.close()` 等待 SSE 长连接导致 SIGTERM 后进程不退（关机时 `closeAllConnections`）。

## 标题转义 HTML 入库修复（2026-10-31）

- 起因：证据卡片、追问与 Word 导出里有论文标题显示成 `&lt;i&gt;in vivo&lt;/i&gt;`、`<sup>18</sup>F`（10-26 导出实测时记下）。
- 根因：10-23 的入库清洗（`6a01860`、`c87a4f3`）只写在 `CrossRef.ts` 里。PubMed 检索走 Europe PMC，其 JSON 标题带转义或字面的行内标签；CORE 有 `ex&nbsp;vivo`；OpenAlex 镜像 Crossref 的 `<i>`；S2 期刊名带 `&amp;`。这些源的标题原样入库。段落头部「标题 > 章节:」又用 `cleanAbstractText` 清洗（上下标写成 `^(18)`），与论文标题不是同一函数；10-23 的 SQL 清洗只改了 `works.title`，指纹与快搜证据快照没跟上。
- 修法：`src/Lib/MetadataText.ts` 的 `plainMetadataText`：解码改用 `entities` 包的完整实体表（`Lib/HtmlEntities.ts` 去掉手写表）；上下标并入正文（CO2、18F，沿用 Crossref 约定）；其余标签去掉、保留文字，夹在两个字母之间时补空格；只合并换行与 ASCII 空白，NBSP 等排版空格保留。调用点：Europe PMC / CORE / OpenAlex / S2（标题与期刊名）/ Crossref 归一化，写库（`IngestionWriter`、`MetadataOnly`、Zotero 同步），`computeTitleFingerprint`，`projectRegions` 的段落头部。
- 存量：`scripts/backfill-title-markup.ts`，默认只打印，`--apply` 单事务写入。正式库副本上：13 篇标题（12 篇来自 Europe PMC，其中 1 篇 bnct3 批量导入没有来源记录；1 篇 CORE），另有 30 个指纹过期（大多是 10-23 SQL 改了标题没重算，1 篇是作者后补），81 条证据快照（`contexts.doc_title` / `doc_journal`），3 条参考文献。`--apply` 后再跑一遍为 0；`integrity_check` 与 FTS `integrity-check` 通过。
- 不改的：标题已变的论文有 336 段 retrieval view，头部仍是入库时的写法；存量 chunk 清洗已放弃，FTS 与向量也保持原样（向量行不存标题）。读端改为：头部与标题只差标记时按字母数字匹配（`splitContextPrefix`、`displayBody`）。副本上首段能拆掉头部的论文从 1935 篇增至 1959 篇（共 2161 篇），没有一篇因此失效；只做精确匹配的话，回填后会降到 1929 篇。`queries.references`（6 条）与 `dr_events`（59 条）里冻结的 DR 参考文献 JSON 不改。
- 待定：BibTeX 导出原本把标题里的 `<i>` / `<sub>` / `<sup>` 转成 `\textit` 等，标题入库时去掉标签后，这条分支只有冻结的快照会用到。若要保留斜体和上下标，入库时须保留规范化后的标记、各展示面分别渲染，这次没做。
- 11-01 已在正式库执行（用户同意）：先只打印核对，再 `--apply`，写入 13 篇标题、另 30 个指纹、86 条证据快照（副本上是 81 条，其间又有快搜引用了这些论文）、3 条参考文献副本；再跑一次只打印，结果为 0。执行前用 `sqlite3 .backup` 备份了一份正式库。336 个检索视图的标题头仍是旧写法，按设计保留，读取时按字母匹配。

## 未做 / 下一步

### 追问搜索与获取新论文（2026-11-04，用户要求）

- **为什么**：追问中要求补充论文或现有证据不足时，需要在当前对话完成搜索、全文获取与引用。首版只有库内工具；本次接通已有的在线搜索和入库管线。
- **工具**：从 `RESEARCH_AGENT_TOOLS` 取原有库内 / 领域工具及 `search_online`、`ingest_papers`，同时保持执行侧白名单。每轮建立 `CandidateCache`，候选在搜索与下载之间可解析；继续使用原来的 12 步循环及 answer 模型。
- **目标库**：有原查询的 `libraryId` 时沿用。无目标库时，首次有效入库前按原查询标题（未命名则问题）创建库并关联查询；普通快搜创建用户可见库，DR 创建隐藏研究库。后续追问、重新生成沿用同一目标。只搜索 / 只解释时不建库；检索范围继续沿用原查询，DR 仍搜全部。
- **复用与引用**：下载、HTML / PDF 获取、OCR、去重与向量入库都走现有 `ingest_papers`。候选本身不提供可引用证据；入库后通过 `search_library` / `read_paper` 读取，新证据沿用追问编号、存储、复制和导出路径。提示词要求说明获取失败或仅摘要的限制。
- **进度**：追问显示在线搜索词、获取篇数以及原管线的来源与入库进度；切到下一工具时清除上一工具的进度，完成后不再接受迟到的进度更新。
- **前提变化**：无目标库的追问现在可写入；`attachResearchLibrary` 泛化为 `attachQueryLibrary`，DR 调用点同步迁移。没有新增 API、数据库字段、依赖或模式开关。
- **验证**：类型检查、lint、追问前端 9 项测试及完整构建通过。隔离目录中用当前 answer 模型 `claude-sonnet-5-5` 实跑：空库的全库快搜追问 4 步 / 3 次工具 / 36 秒，搜索 AlphaFold 3 的 Nature 2024 原论文，获取 HTML 全文并入库，读取并引用 2 段；指定库快搜、DR 各完成搜索 → 入库复用 → 读取 → 引用，保持原目标和检索范围。后两种各追加一轮追问，沿用原引用且不创建新库。已有全文只打目标库标签，未重复获取。
- **当前状态**：实现、真实链路验收及本地部署完成。实现提交 `140d80a3`；3000 已运行重建后的 `dist/citemine.js serve`，5173 保留 Vite，两个入口的页面与 API 均返回 200。部署前 SQLite 已备份；部署后 works / libraries / library_works / queries / followups 分别仍为 2479 / 61 / 3523 / 210 / 23，设置 payload 一致。未重打安装包，未推送。
- **下一步**：按自用情况观察搜索质量和获取渠道覆盖。

### 参数错误后过早作答（2026-11-04，用户反馈）

- **证据**：追问 `fu-1793777940931-z6hevh` 于日本时间 16:56 重新生成。第一轮同时调用两次 `search_library` 和一次 `search_online`；在线调用的 `queries` 是字符串，显示层 `toolArgsSchema.parse` 在进入公共工具执行器前报 `expected array, received string`。第二轮直接输出答案并结束，共 2 轮 / 3 次工具调用；未达到 12 轮上限，也没有在线请求实际执行。
- **用户修正**：应通过提示词要求模型充分搜索调查后作答。调查充分性与是否继续搜索由模型判断；保留确定的参数类型自动修复，不增加强制重试或禁止收尾的循环拦截。
- **实现**：追问显示层复用 `sanitizeLlmArgs` + `parseLlmArgs`。公共解析器按目标 schema 将单个基本类型值包装为数组，之后仍检查元素类型、枚举与长度；不拆分搜索词、不补缺失字段、不把 null 当作有效值。HTTP / MCP 输入验证保持严格。
- **提示词**：围绕问题关键方面、范围和时效调查；存在性 / 最新进展问题查相关在线来源；结果稀少时调整检索词或来源；参数错误修正重试，其他失败可换适当途径；完成必要调查后作答，对未解决的覆盖缺口说明其对结论的影响。
- **验证**：12 个参数回放、既有 120 项架构回归、typecheck、lint、完整构建通过。隔离库中注入一次缺少 `queries` 的调用后，真实 `deepseek-flash` 在新提示词下自行修正，随后搜索 → 入库 → 读取 → 引用，5 轮完成；注入 `queries` / `sources` 单字符串时自动修复，4 轮完成。同样得到 4 条被引用的原文证据。首轮注入错误、后续真实模型 / 来源 / 获取 / 检索的边界已明确，未加循环收尾拦截。
- **当前状态**：已重建并重启本地 3000 服务，5173 保留；两个入口页面和 API 正常，部署前后库、查询、追问数量及设置哈希一致。用户原有追问保留，未替换其历史答案。
- **下一步**：按实际追问观察调查覆盖与错误恢复质量。

### 其他剩余事项

- **复制与导出（10-26 讨论定稿，待实施）**：`2026-10-26-answer-copy-and-export.md`。复制双写 Markdown + HTML；一键导出 Word（含追问，不含被引原文与检索过程），不做 PDF（用户：想要 PDF 的在 Word 里自己导出）；参考文献单独导出 RIS / BibTeX。
- 独立聊天页（无初始上下文的同一套循环）未做。
- **追问接领域工具**（10-27 用户定：先于快搜管线接领域，见 `2026-07-20-domain-database-integration-design.md` Phase 3a）。**2026-10-31 代码已实现，待真实运行验收。** 做了什么：
  - 工具：快搜与 DR 追问都在库工具之外拿到 `search_clinical_trials` / `get_trial_details` / `get_drug_label` / `get_drug_safety` / `database_guide` / `search_database` / `get_database_record`（取自 `WRITER_TOOLS`），并设 `allowedTools`。
  - 证据类型：`followUpEvidenceSchema`（`Types/FollowUp.ts`）是 Zod discriminated union：`passage`（`sseEvidenceEventSchema` + kind）| `record`（`contextId` 为规范 id、`rank` 为编号、`reference` 为与 DR 报告同形状的冻结参考文献，新增 `Types/DomainReference.ts`；refine 保证 `reference.refNum = rank`、`canonicalId = contextId`）。旧行由仓储层按段落读。DR 报告参考文献的三个 interface 改为这些 schema 的 `z.infer`，Writer 里的快照→参考文献映射移到 `DeepResearch/DomainReference.ts` 共用。
  - 引用映射：`tagToContextId` 不再一律补 `ctx-`：工具键（段落 objectId、记录规范 id）在 `FollowUpNumbering.ts` 里登记到答案引用的 id，未登记的 `[E#]` 照旧被删。
  - DR 追问：从 `queries.references` 解析报告的领域参考文献，`restoreReportReferences` 灌回冻结快照，并按报告号预留；模型在工具结果里看到 `[E<n>]`（不发实时请求），存储时转成报告的 `[n]`，不另生成追问证据。之前轮次找到的记录同样恢复、沿用原号，并在上下文里各列一行。恢复失败的报告记录 warn 后按实时查询处理。
  - Prompt：何时查数据库、说明书先看候选再按 setId 取、FAERS 计数是报告信号不是发生率 / 风险 / 因果、记录读过才可引用并用结果里的标签；正面表述，未加格式样本（教训 #55 #69）。11-01（验收 #24）：回答曾直接写出试验检索结果里的 NCT 号、状态、例数而不引用；prompt 补明检索结果和候选列表只指向记录、不带标签，陈述记录内容（试验状态、例数、日期、设计或结果，说明书原文，数据库条目的值）前先读取该记录再引用。只有读过的记录有标签由代码保证；某句话是否在陈述记录内容属语义判断，归 prompt（第一原则 #12）。待真实追问复查。
  - 步数：`MAX_STEPS` 8 → 12。库查一次一到两步；领域查一次是两三步的链（试验搜索 → 详情、说明书候选 → setId、数据库说明 → 搜索 → 记录），一轮里查库 + 一个试验 + 一份说明书在作答前约需 8 步，8 已无余量。循环在模型作答时即结束，上限只防失控。
  - 前端：试验 / 说明书 / FAERS 卡与试验详情、抽屉的参考文献视图移到 `components/`（`DomainReferenceCards.tsx`、`TrialFacts.tsx`、`ReferenceInspector.tsx`），冻结参考文献的读取移到 `Lib/References.ts`。快搜证据面板「追问找到的证据」一节用同一套卡片显示记录（只在「全部」筛选下），「查看原文」与 chip 点击打开同一抽屉；`[nct-…]` / `[fda-…]` / `[db-…]` 与流式 `[E#]` 都能解析成记录 chip；页内查找能找到记录卡标题。DR 追问的新记录 chip 在抽屉里打开同一视图。活动行显示正在查的试验 / 药名 / 数据库。
  - 导出：Word / 复制的参考文献表包含追问引用的记录，条目为「名称. 标题. Accessed 日期. 链接」（报告自己的记录在单独复制追问时同样如此，不再是「Unknown.」）；RIS / BibTeX 照 DR 的处理把记录计为跳过，报告条目被追问再次引用时只计一次。
  - 验证：`yarn typecheck`、`yarn lint` 通过；前端测试 47 个文件 153 项全过（新增：`reduceFollowUpTurn` 的记录流式与回放、证据面板记录卡、记录 chip、记录引用解析、快搜 / DR 导出含追问记录）。另用临时脚本在隔离数据目录、假 OpenAI 兼容接口上把 `executeFollowUp` 跑通 13/13（未提交，无付费调用，只发一次 ClinicalTrials.gov 公开请求）：旧行按段落读；快搜追问新试验得下一个号、存 `[nct-…]`、编造标签被删；下一轮复用冻结快照、不重发证据；DR 追问对报告已引用的试验沿用 [2] 和冻结快照。
  - 剩余：真实运行验收（快搜与 DR 各追问一次涉及试验 / 说明书的问题：出卡、chip 跳转、刷新后回放一致、DR 沿用报告编号与冻结快照），需重新构建并重启后端。未改：DR 追问检索到报告已引用的论文段落时仍另得新号（与 10-25 相同；导出时按 paperId 并入报告条目）；DR 追问流式时报告记录的 `[E<n>]` chip 显示「?」，答案完成后变成 [n]。
- 追问不能编辑或删除单轮（重新生成会删除其后的轮次）；重新生成不保留旧版本；不支持在追问里换模型（用 answer 角色）。
- 原地重新生成快搜时，CLI / MCP 发起查询时传入的用户 filters 与 customPrompt 不保留（行里只存了合并后的 filters，分不出来源）；从前端发起的查询本来就没有这两项。
- 实测时在 `q-1792917218662-p7kawa`（3 轮）和 `dr-figures-replay-20261025b`（3 轮）上留下了测试追问。
