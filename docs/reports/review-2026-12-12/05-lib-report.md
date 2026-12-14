# DR 报告组装与引用处理（src/Lib/Report/）审查报告

审查基线：main，HEAD 76380914。范围为 `src/Lib/Report/` 全部 17 个文件（含 `Mermaid/`），并追踪了 `Services/Query/DeepResearch/Writer*.ts`、`FollowUp/FollowUpNumbering.ts` 等调用方。下列 RPT-01 至 RPT-04、RPT-07 的触发结果由本地只读脚本（`tsx` 加载仓库内模块，脚本放在临时目录，未改动仓库）实际运行得到。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 3 |
| P2 | 4 |
| P3 | 7 |

一句话评价：纯函数库整体结构清楚，依赖方向正确（Lib/Report 未 import Services/Providers），Assembly 的“拒绝未映射引用”契约扎实。主要问题集中在三处。其一，中文报告的全角括号与全角标点没有进入各道检查，造成引用静默丢失或标记泄漏。其二，Mermaid 代码块没有被后处理函数（引号配对、引用重映射、数字引用检查）排除在外。其三，`settleEmbeddedBlocks` 在重映射之后运行，却仍用 `[E#]` 判断，规则已经失效。

## 发现

### [RPT-01] P1 · A Bug · 中文报告的 `pairStraightQuotes` 会改写 Mermaid 代码块，使已通过校验的图无法解析

- 位置：`src/Lib/Report/CjkTypography.ts:5-19`；调用点 `src/Services/Query/DeepResearch/Writer.ts:89,264,286,400,409,501`
- 证据：

```ts
return line.replace(/"/gu, () => { const mark = open ? "“" : "”"; ... });
```

函数只跳过表格行和含 `](` 的行，对围栏代码块和行内代码没有任何处理。
- 触发路径：问题含 CJK，则 `typeset` 对整段 `section.text` 调用 `pairStraightQuotes`。段落里有 Mermaid 围栏时，节点标签的直引号会被改成弯引号。Mermaid 要求含括号等特殊字符的标签必须加引号。实测结果：
  - `flowchart LR\n A["IC50 (nM)"] --> B["受体结合"]` 原先解析通过，转换后解析失败：`Parse error on line 2: A[“IC50 (nM)”] --> B[“受体结合”]`。
  - 不含括号的标签 `A["抗体"]` 碰巧仍能通过。
- 后果：图在 `settleEmbeddedBlocks` 校验时是合法的，随后被 `typeset` 破坏。前端 `MermaidFigure` 渲染失败后退回源码块，报告里出现一段代码和一个孤立图注。违反第一原则 2/20：校验和破坏性后处理的顺序错了。
- 建议：`pairStraightQuotes` 先按围栏拆分（与 `renumberTableCaptions` 相同的 ``` 拆分方式，跳过奇数段），并跳过行内代码。
- 置信度：高（已复现）

### [RPT-02] P1 · A Bug / D 前提漂移 · 全角括号的压缩引用 `［E1,E2］` 会原样漏进终稿，`[E1，E2]` 则整章被拒

- 位置：`src/Lib/Report/CitationMapping.ts:9,110-126`；`src/Lib/Report/CitationRepair.ts:24-34`
- 证据：
  - `COMPRESSED_TAGS = /\[[ \t]*(E\d+(?:[ \t]*(?:,|;|、|and|与|及)[ \t]*E\d+)+)[ \t]*\]/gu` 只认 ASCII 方括号和 ASCII 逗号。
  - 残留检查 `/\[[^\]\r\n]*\b(E\d+)\b[^\]\r\n]*\]/gu` 同样只认 ASCII 方括号。
  - `normalizeCitationBrackets` 只把单个标签的全角括号转成 ASCII，压缩形式不在其匹配范围内。
- 触发路径与实测（`remapShortCitationsStrict`）：
  - `结论一致［E1,E2］。` 没有抛错，输出原样返回，两个标签未映射也未被拒绝。
  - `结论一致[E1，E2]。`（全角逗号）抛 `WriterCitationInvariantError`（retryable），整章重写。这正是该文件头注释里说的“一个逗号让整章重来”的代价。`bracketBareShortTags` 已经处理了 `[,，;；]`，这里没有。
  - 全角形式的 `［3］` 和 `［ctx-…］` 同样绕过 `remapShortCitationsStrict` 的“编号引用”“直接键入规范 ID”两项前置检查。这两项在规范化之前对原文用 ASCII 正则检查，而 `remapShortCitations` 随后会把全角括号规范成 ASCII。
- 后果：`assembleReport`（`Assembly.ts:198-204`）的 ASCII 前置检查也看不到 `［E1,E2］`。一个事实性断言就这样静默丢掉引用，违反 Assembly 自述的“no factual claim can lose its citation silently”和溯源原则。中文是主要使用语言，该文件注释也承认“Chinese prose often brackets a citation in full width”。
- 建议：在 `remapShortCitationsStrict` 开头先对全文调用 `normalizeCitationBrackets`，再做编号、规范 ID 和压缩标签的检查。同时给 `COMPRESSED_TAGS` 的分隔符加上 `，`、`；`，并让压缩标签和残留检查同时识别全角括号。
- 置信度：高（已复现）

### [RPT-03] P1 · A Bug · 短章节导语中的 `HANDOFF_START` 不会被剥离，协议标记和交接笔记进入正文

- 位置：`src/Lib/Report/WriterHandoff.ts:52-53`（对照 `:10-12`）；使用点 `SectionProse.ts:105-107,187-214`、`WriterSectionShared.ts:196`
- 证据：

```ts
const startIdx = text.indexOf(HANDOFF_START);
if (startIdx > 200) return text.slice(0, startIdx).trimEnd();
```

`extractHandoffFromText` 对任意位置的 `HANDOFF_START` 都会取出笔记，剥离函数却要求位置大于 200。
- 触发路径：`validateChapterLeadProse` 的最短门槛是 80 字符（`SectionProse.ts:211`），提示词要求中文导语 160 到 320 字。含标题的回复里 `HANDOFF_START` 落在 200 以内就足以触发。实测：163 字符的导语，`HANDOFF_START` 位于 120，`validate` 返回 `issue=null`，`text` 仍包含 `HANDOFF_START` 及其后的笔记（含 `UNAVAILABLE:` 行）。
  - `extractMatchedUnitFromMessages` 再做一次 `stripHandoffFromText` 同样无效。
  - 同时 `extractHandoffFromText` 又把同一笔记取走，因此笔记既在正文又在 handoff。
- 后果：终稿章节导语中出现 `HANDOFF_START` 和交接内容。`hasUnavailableProtocolLine` 只在修订路径的 `validateSingleRevisedSection` 里检查，初稿不检查。
- 建议：显式出现的 `HANDOFF_START` 标记不应套用 200 字符的启发式。`indexOf >= 0` 时直接截断，由调用方对“截断后正文为空”的情况报错。200 的限制只保留给策略 2、3 这两种无标记的回退。
- 置信度：中（需要模型把导语写得较短才触发，逻辑与实测一致）

### [RPT-04] P2 · D 前提漂移 · `settleEmbeddedBlocks` 在引用已重映射为规范 ID 之后运行，却用 `[E#]` 判断，图和框的规则整体失效

- 位置：`src/Lib/Report/Figures.ts:32,155,161`；`CalloutBoxes.ts:18,97`；`EmbeddedBlocks.ts:38-43`；调用点 `WriterSections.ts:185-199`、`WriterSubsections.ts:301-303`、`WriterReview.ts:951-973`
- 证据：三处调用都是先 `remapShortCitationsStrict`（把 `[E#]` 变成 `[ctx-…]`），再 `settleEmbeddedBlocks`。`figureRuleIssue` 却检查 `SHORT_TAG.test(figure.caption)`，`boxRuleIssue` 在 `EmbeddedBlocks.ts:43` 调用时没有传 `allowCanonicalCitations`。实测一张图注为 `图 1. 示意。[ctx-abc123]` 的合法图，返回 `issue="the figure caption carries no [E#] citation..."`。
- 后果：
  - 任何带图的章节都会产生“图注无引用”的误报，任何带专栏的章节同理产生“专栏无引用”误报，写入 `log.warn`。
  - `figureRuleIssue` 只返回第一条问题，且图注检查排在节点数、标签长度、时间轴列数、象限点之后的位置之前。这些后续规则永远轮不到。
  - 规则里“代码中不得出现 `[E#]`”同样在重映射后失去意义（代码里已经是规范 ID）。
- 该设计（12-08 提交 25187279）本意是“只报告不重写”，但报告本身是错的，等于关闭了图规则的诊断。
- 建议：让 `figureRuleIssue` 和 `boxRuleIssue` 的引用检查同时接受规范 ID，或让 `settleEmbeddedBlocks` 在重映射之前对 `[E#]` 文本运行。
- 置信度：高（已复现）

### [RPT-05] P2 · A Bug · 删除无法解析的图时，末尾图注残留，且图注匹配过宽会误删正文段落

- 位置：`src/Lib/Report/EmbeddedBlocks.ts:5,35`
- 证据：`/```mermaid[^\n]*\n([\s\S]*?)\n```[ \t]*\n*(?:[*_]*(?:图|Figure|Fig\.)[^\n]*\n)?/gu`
- 触发路径与实测：
  - 图注必须以 `\n` 结尾才会被一并删除。章节文本经 `trim()`，图加图注位于子节或章末时图注没有换行结尾。实测 `…\n\n正文。\n\n<bad mermaid>\n图 1. 示意。[ctx-abc123]` 输出保留了 `图 1. 示意。[ctx-abc123]`。该孤立图注不会被 `renumberFigureCaptions` 重编号（它只处理紧跟围栏的图注），终稿里留下一句没有图的“图 1.”。注释承诺“leaves with its caption”不成立。
  - 反方向，可选组 `(?:[*_]*(?:图|Figure|Fig\.)[^\n]*\n)?` 没有 `extractFigures` 使用的严格 `CAPTION` 约束（需要编号或标点）。图后紧跟以“图中……”或“Figure legends…”开头的正文段落且该图无法解析时，该段落被当作图注删除。
- 建议：复用 `Figures.ts` 的 `CAPTION` 判定，并允许行尾为 `$`。
- 置信度：高（第一点已复现，第二点由正则推得）

### [RPT-06] P2 · A Bug / 溯源 · 引用重映射与“编号引用”检查不排除 Mermaid 代码：节点标签被改写成规范 ID，`A[2018]` 触发整章或整份报告拒绝

- 位置：`src/Lib/Report/CitationRepair.ts:38-43`、`CitationMapping.ts:95-100,110`、`Assembly.ts:198-204,270-275`
- 证据与实测：
  - `splitCompressedShortTags` 和未解析检查特意跳过 Mermaid，`remapShortCitations` 却没有。实测 `A[E1] --> B[E2] --> C[E3]`（节点标签恰为 E 编号）被改成 `A[ctx-aaaa…] --> B[ctx-bbbb…]`。之后 `assembleReport` 的 `canonicalCitationRegex` 再把它们当引用，改成 `[N]`，并为这些仅出现在图代码里的证据新增引用条目。
  - 年份节点：`flowchart LR\n A[2018] --> B[2020]` 触发 `invented pre-assembly numbered citations: [2018], [2020]`。`remapShortCitationsStrict` 抛 retryable 错误导致整章重写，修订路径则丢弃修订。`assembleReport` 里同一检查是 `throw new Error`，对整份报告拒绝。
- 前提：图规则（`SHORT_TAG` 禁止出现在代码中）如今在 RPT-04 的作用下不会拦截，所以代码里的 `[E#]` 能走到这里。
- 建议：把 Mermaid 围栏作为一类“受保护片段”，在映射、编号检查、规范 ID 检查和 Assembly 的集群去重里统一跳过。可抽一个 `mapOutsideMermaid(text, fn)` 供 `splitCompressedShortTags` 复用。
- 置信度：高（已复现 `A[E1]` 和 `A[2018]` 两条路径）

### [RPT-07] P2 · D 前提漂移（#20） · 校验函数不认全角括号，而重映射器声称支持

- 位置：`src/Lib/Report/SectionProse.ts:49-51,134,178,208,364`；`CitationRepair.ts:23-26`
- 证据：`/\[E\d+\]/u` 是各 validator 的“含引用”门槛，`sectionProseIsComplete` 的 `trailingCitationPattern` 只剥离 ASCII 括号的结尾引用。`remapShortCitations` 却先把 `［E2］` 规范化。
- 触发：模型整节全用 `［E#］`，会被判“contains no cite-ready [E#] evidence tag”。句末为 `。［E3］` 时，因结尾引用没被剥离而判“does not end with a complete sentence”。两者都会让 AgentLoop 重试，用完次数后抛 `produced no valid post-evidence prose`，而规范化路径本来可以接住。
- 建议：对所有 validator 的输入先 `normalizeCitationBrackets`（与 RPT-02 一起处理）。
- 置信度：中（由代码对照得出，未单独运行）

### [RPT-08] P3 · A Bug · `stripInternalCandidateIds` 的 `work-` 前缀会删除普通英文词

- 位置：`src/Lib/Report/SectionProse.ts:276-280`；用于 `WriterAbstract.ts:115,118`
- 证据：`/\b(?:online|work|cand)-[A-Za-z0-9_-]+\b/gu`。仓库里只有 `online-…`（`AcquisitionPipeline.ts:251`）和 `cand-…`（`CandidateStore.ts:14`、`CandidateCache.ts:45`）的生成点，没有 `work-` 的生成点（`workId = generateId()` 得到 `ctx-…`）。
- 后果：交接笔记和未解决来源声明里的 “work-up”“work-related”“online-based” 被整词删掉，如 “the diagnostic work-up” 变成 “the diagnostic ”。只影响提供给摘要和可用性章节的材料，不直接进终稿，因此归 P3。
- 建议：去掉 `work`，或把模式收紧到实际生成格式（`cand-[0-9a-f]{8}|cand-\d+|online-\d{10,}-…`）。
- 置信度：高

### [RPT-09] P3 · D 并行副本（原则 5/#39） · 规范 ID 语法手抄多份，且前后端字符集已不一致

- 位置：`CalloutBoxes.ts:261`、`WriterHardChecks.ts:43`（后端手抄）；`frontend/src/Features/Search/Citations.ts:13`、`frontend/src/Lib/Outline.ts:13,33`（前端 `(?:ctx|meta)-[A-Za-z0-9_-]+` 含 `_`）
- 证据：权威定义在 `CitationRepair.ts:13`（`[A-Za-z0-9-]+`，不含 `_`）。当前生成器（`generateId` 的 `ctx-<hex>`、`metaId`、`canonicalDatabaseId`、`canonicalFdaLabelId`）都不产生 `_`，所以现在无实际影响。
- 后果：CitationRepair 的注释说 `fda-` 预留是为了避免“再次改正则”，可手抄副本会漏改。若出现带 `_` 的旧 ID，后端 `canonicalCitationRegex` 不认，`assembleReport` 的任何检查都看不到，会原样留在终稿。
- 建议：`CalloutBoxes` 和 `WriterHardChecks` 改用 `CANONICAL_CITATION_ID_SOURCE`；前端 `Outline.ts` 与 `Citations.ts` 对齐字符集。
- 置信度：中（现无已知触发 ID）

### [RPT-10] P3 · A Bug · `normalizeSectionHeading` 把标题当作替换模板

- 位置：`src/Lib/Report/SectionProse.ts:54-64`
- 证据：`trimmed.replace(/^## .+$/mu, heading)` 的第二个参数是字符串，含 `$&`、`` $` ``、`$'`、`$$` 的标题会被展开。实测标题 `Cost $& value` 得到 `## 1. Cost ## Old value`。`normalizeSubsectionHeading` 同理。
- 建议：改用函数形式 `replace(re, () => heading)`。
- 置信度：高（已复现，但触发需要标题含这些序列，概率低）

### [RPT-11] P3 · C 死代码 / 无效分支

- `Figures.ts:187` `validateFigures`：全仓库（src、scripts、frontend）无调用方，12-08 提交 25187279 后遗留；其注释“Rules first, then Mermaid’s parser”已不再描述任何运行路径。
- `Assembly.ts:403` `countWords`：无调用方（`BodyPresence.ts:44` 有自己的私有同名函数）。
- `Figures.ts:199` `plannedFigureNumber`：`src/` 内无调用方，仅被 `scripts/test-dr-report-architecture.ts` 引用。
- `Assembly.ts:384` `unmatchedCitations`：`assembleReport` 在 `Assembly.ts:216-221` 对未映射规范 ID 直接抛错，所以走到审计时恒为 0。`Writer.ts:556` 的 `else if (audit.unmatchedCitations > 0)` 分支是死分支，且排在 `citedPapers < 5` 之后。
- `CalloutBoxes.ts:70` `countBoxes`、`Figures.ts:16` `FIGURE_TYPES`、`:17` `MAX_FIGURES_PER_SECTION` 的 `export` 在外部无使用，可去掉 `export`。
- 建议：删除前请先 `git log -S` 核对（#80）；`plannedFigureNumber` 如要保留需有追踪条目。
- 置信度：高

### [RPT-12] P3 · A Bug · `insertCalloutBoxes` 的锚点按首个匹配落点，没有唯一性检查

- 位置：`src/Lib/Report/CalloutBoxes.ts:349-359`
- 证据：`norm.startsWith(anchor) || (anchor.length >= 12 && norm.includes(anchor))`，`findIndex` 取第一个满足的块；锚点最短只要求 4 个字符。
- 触发：模型给的锚点是“研究表明”之类短句时，专栏被插在最先以该短语开头的段落之后，可能不是预期位置。不影响引用溯源，只影响版面。
- 建议：匹配多于一处时记入 `skippedReasons` 并跳过，或把最小长度提到与 `includes` 分支相同的 12。
- 置信度：中

### [RPT-13] P3 · A Bug · 数据库记录按含 `dataCursor` 的规范 ID 去重，同一记录的不同数据页会生成重复参考文献

- 位置：`src/Lib/Report/Assembly.ts:124-125`；`src/Providers/Domain/DatabaseShared.ts:157-164`
- 证据：`evidenceSourceKey` 对 `database_record` 返回 `evidence.canonicalId`，而 `canonicalDatabaseId` 的哈希包含 `dataCursor`。同一 `source:id` 读取两页数据会得到两个规范 ID，`formatDomainReference` 渲染出标题、ID、版本完全相同的两条参考文献。
- 是否有意：数据页本身是可追溯单位，也可能是故意区分，因此未标为高。
- 置信度：低（还需核对 `snapshot` 在不同 cursor 下的 `title`、`version` 是否可区分）

### [RPT-14] P3 · B 性能 · 服务器启动路径静态加载 mermaid 和 jsdom

- 位置：`src/Lib/Report/Figures.ts:1` → `Mermaid/index.ts` → `DomShim.ts`；`Assembly.ts:7` 引入 Figures，`RunEvidenceRepository.ts:5` 引入 Assembly
- 证据：实测导入 `EmbeddedBlocks → Mermaid` 约 0.9 秒（tsx）。`Assembly.ts` 被追问和运行存储路径引入，所以进程启动时即加载 mermaid 和 jsdom，快搜用户用不到。
- 备注：`docs/research/2026-10-25-dr-figures-mermaid-evaluation.md` §6 把“是否允许按需加载”列为开放问题，而 CLAUDE.md 的动态 import 白名单没有它，当前静态加载是合规的。此条仅作性能记录，不是违规。
- 置信度：低（取决于是否要为此新增一条动态 import 例外）

## 已检查未发现问题的方面

- 依赖方向：`Lib/Report/*` 没有 import `Services/` 或 `Providers/`，无 `../../` 跨目录路径；`Types/DeepResearch.ts` 反向 import `CalloutBoxes` 常量，但不成环。
- 文件长度：最大为 `Figures.ts` 432 行，全部低于 600 行。
- ReDoS 与 O(n²)：`hasMarkdownTable`、`missingTableCaptionIssue`、`BOX_HEADER_LINE`、`handoffHeadingRegex`、`COMPRESSED_TAGS` 等正则逐一核对，无嵌套无界量词造成的灾难性回溯；`renumberFigureCaptions` 对每个图的 `slice` 在 V8 中是切片引用，规模为图数乘章节数，不构成问题。
- `Assembly.assembleReport`：同一文献的多个 chunk 合并为一个编号、集群内去重、缺映射抛错、H2 结构校验、预装配的编号或 `[E#]` 或 `[INVALID_CITATION:` 拒绝均按设计工作。
- `RevisionPatch`：未知、重复 `###`、多个 `##`、标题不匹配、`###` 在 `##` 之前均返回具体错误；部分补丁拼接保留未改子节原文。
- `MarkdownHeadings`：围栏开合（含 `~~~`、长度匹配）、setext、缩进代码的处理与 CommonMark 一致；`extractMarkdownHeadings` 在围栏内每行新建一次 `RegExp`，开销可忽略。
- `ShortTagRegistry`：`tagFor`、`reserve`、`skipPast` 的计数器单调；`toCanonicalMap` 与 `toTag` 一致。
- `SourceClaims`：对 DOI、PMID、NCT 的匹配保守，不会因子串误判为已解决。
- `Mermaid/DomShim`：shim 只在模块图求值期间存在，`uninstallDomShim` 后即移除（与文档一致）。
