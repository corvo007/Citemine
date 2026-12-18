# b3-report 交付记录（DR 报告组装与核素标记误报修复）

工作区：`.worktrees/b3-report`（分支 `fix/b3-report-assembly`，基线 `129ecd7d`）

## 1. 处理的条目

| 条目 | 根因 | 做法 | 改动文件 |
| --- | --- | --- | --- |
| **RPT-01** | `pairStraightQuotes` 未跳过围栏代码块与行内代码，将 Mermaid 节点标签中的直引号改写为中文弯引号，导致含括号等特殊字符的标签（如 `A["IC50 (nM)"]`）无法通过解析。 | 新增统一 CommonMark 代码段扫描模块 `MarkdownCode.ts`（覆盖反引号/波浪号围栏与行内代码），`MarkdownHeadings.ts` 复用同一围栏扫描器；`pairStraightQuotes` 跳过全部围栏代码块与行内代码，仅在正文段内配对替换直引号。 | `src/Lib/Report/MarkdownCode.ts`、`src/Lib/Report/MarkdownHeadings.ts`、`src/Lib/Report/CjkTypography.ts` |
| **RPT-02 / RPT-07** | 全角括号压缩引用（`［E1,E2］`、`［E1，E2］`）与全角逗号（`[E1，E2]`）未被压缩拆分或残留检查覆盖，导致引用静默丢失或触发整章重写；全角编号/规范 ID（`［3］`、`［ctx-…］`）绕过前置检查；`SectionProse.ts` 校验器与句末引用剥离仅认 ASCII 方括号。 | 在 `CitationRepair.ts` 抽离 `SHORT_TAG_BRACKET_SOURCE`、`hasShortCitationTag`、`hasCitationTag`；`remapShortCitationsStrict` 先对围栏外正文规范化全角括号（含编号标签）再做前置检查，压缩标签拆分扩展支持全角括号与 `，`、`；` 分隔符，残留检查覆盖全角括号；`SectionProse.ts` 与 `Assembly.ts` 统一使用全角兼容匹配。 | `src/Lib/Report/CitationRepair.ts`、`src/Lib/Report/CitationMapping.ts`、`src/Lib/Report/SectionProse.ts`、`src/Lib/Report/Assembly.ts` |
| **RPT-03** | `stripHandoffFromText` 要求 `HANDOFF_START` 位于 200 字符之后，而 `extractHandoffFromText` 对任意位置均提取；短章节导语（最低门槛 80 字符）中的 `HANDOFF_START` 与 `UNAVAILABLE:` 交接笔记因此直接泄漏进正文。 | 显式 `HANDOFF_START` 标记在任意偏移（`>= 0`）均直接截断（仅含交接笔记的回复返回空串，由上层长度校验拒收）；200 字符门槛仅保留给无标记的启发式回退策略。`hasUnavailableProtocolLine` 改用 `stripFencedCode`。 | `src/Lib/Report/WriterHandoff.ts` |
| **RPT-04** | `settleEmbeddedBlocks` 在 `remapShortCitationsStrict` 将 `[E#]` 映射为规范 ID 之后执行，但 `figureRuleIssue` 仅检测 `[E#]`、`EmbeddedBlocks.ts` 调用 `boxRuleIssue` 未传 `allowCanonicalCitations: true`，致使全部已映射的图注与专栏均误报“无引用”，并屏蔽后续节点数、标签长度与象限点规则。 | `figureRuleIssue` 改用 `hasCitationTag` 同时接受短标签与规范 ID，并在图代码检查中覆盖全角短标签与规范 ID；`EmbeddedBlocks.ts` 调用 `boxRuleIssue` 时传入 `{ allowCanonicalCitations: true }`；`boxRuleIssue` 同步支持全角短标签。并在 12-10 验证报告 §2.5 第 5 条追加带日期的更正说明。 | `src/Lib/Report/Figures.ts`、`src/Lib/Report/CalloutBoxes.ts`、`src/Lib/Report/EmbeddedBlocks.ts`、`docs/reports/2026-12-10-remote-phase1-and-dr-validation.md` |
| **RPT-05** | `EmbeddedBlocks.ts` 删除无法解析的 Mermaid 图时使用宽松正则 `FENCE_WITH_CAPTION`，既要求图注行尾必有 `\n`（章末/节末图注残留），又未复用 `CAPTION` 严格规则（可能误删以“图中”或“Figure”开头的正文段落）。 | `extractFigures` 改用 `fencedCodeBlocks` 并记录精确 `start`/`end` 字符区间（含严格匹配 `CAPTION` 的图注行，支持 EOF 无换行）；`settleEmbeddedBlocks` 按区间逆序精确裁除坏图，移除旧正则。 | `src/Lib/Report/Figures.ts`、`src/Lib/Report/EmbeddedBlocks.ts` |
| **RPT-06** | `remapShortCitationsStrict`、`convertCanonicalCitationsToRevisionTags`、`assembleReport` 与 `runHardChecks` 未排除围栏代码块，Mermaid 节点标签 `A[E1]` 被改写成规范 ID 并新增虚假参考文献，`A[2018]` 被拒为预装配编号引用。 | 通过 `mapOutsideFencedCode` 与 `stripFencedCode` 统一保护所有围栏代码块，使引用检查、映射、修订标签回转、装配去重与覆盖率审计均只在正文区运行。 | `src/Lib/Report/CitationMapping.ts`、`src/Lib/Report/Assembly.ts`、`src/Services/Query/DeepResearch/WriterHardChecks.ts` |
| **RPT-10** | `normalizeSectionHeading` 与 `normalizeSubsectionHeading` 将标题直接作为 `String.prototype.replace` 的第二参数，标题含 `$&`、`$' ` 等序列时会被当作替换模板展开。 | 两处全部改为函数形式 `() => heading`。AST 扫描 `src/Lib/Report/` 与 `src/Services/Query/DeepResearch/` 确认无其他数据来源的字符串替换模板（`Figures.ts:279` 仅插值数字 `ordinal`，安全）。 | `src/Lib/Report/SectionProse.ts` |
| **DR3-03** | `findBracketedSectionCrossReferences` 使用 `title.includes(normalizedLabel)` 子串匹配，将 `[177Lu]Lu`、`[99mTc]`、`[HbA1c]`、`pyrrolo[2,3-d]pyrimidine` 等科研方括号记法误判为章节伪引用；该检查在 `Writer.ts` 为致命项，会直接导致整次 DR 失败。 | 改用 `stripCode` 排除围栏与行内代码；跳过 Markdown 链接及与 ASCII 字母/数字/电荷紧邻的化学记法；跳过独立核素/同位素描述符与带电离子记法；复用 `CANONICAL_CITATION_ID_SOURCE`；标题匹配改为“全称相等、冒号分段相等、或不少于 6 字符且覆盖原题 >= 60% 的前缀匹配”，同时覆盖全角括号。 | `src/Services/Query/DeepResearch/WriterHardChecks.ts` |

## 2. 回溯结果

- **12-08 提交 `25187279`（`fix(dr): report an embedded block's problems instead of rewriting the chapter`）**：确立 `settleEmbeddedBlocks` 采用“只报告不重写、坏图连同图注移除”的策略。本次保持该架构与函数签名不变，仅修复引用判定失效与坏图裁除范围。
- **12-07 提交 `4c2e9262`（`fix(dr): split compressed citation tags instead of rewriting the chapter`）与 `b9264258`**：确立压缩引用标签尽量无损拆分为原子 `[E#]` 而非触发整章重写，且取消了 `HANDOFF_END` 等多余围栏，仅保留 `HANDOFF_START` 作为正文与交接笔记的唯一边界（`claude-history` 2026-12-07 会话 `392e2fa2` turn 14 亦印证此决定）。本次据此扩展全角压缩标签拆分，并对显式 `HANDOFF_START` 在任意偏移执行截断。
- **12-10 验证报告（`docs/reports/2026-12-10-remote-phase1-and-dr-validation.md` §2.5 第 5 条）**：原文将 4 条非阻塞 warn 归因于提示词待微调；结合本次复现与代码追踪，确认根因为 RPT-04，已在原文处追加带日期的更正说明而未删除原文。
- **协作边界约束**：未修改 `Writer.ts`、`WriterReview.ts`、`WriterSections.ts`、`WriterSectionShared.ts`、`WriterSubsections.ts`、`WriterBoxes.ts`、`Prompts.ts`、`AgentLoop.ts` 等调用方与并行代理负责文件，全部改动收敛在 `src/Lib/Report/` 与 `src/Services/Query/DeepResearch/WriterHardChecks.ts`。

## 3. 调研证据

1. **Mermaid Flowchart 节点引号与转义规则**
   - 结论：Mermaid 解析器将未加引号标签内的 `()`、`[]`、`{}` 解析为节点形状语法（如 `PS`/`PE` 解析错误），因此含括号的标签必须以 ASCII 双引号 `""` 包裹；将其替换为中文弯引号 `“”` 会破坏引号定界，导致带括号节点解析失败，而无括号简单节点因退化为无引号文本恰好通过。
   - 来源：Mermaid 官方语法文档与实际内置解析器（`validateMermaidSyntax`）实测；来源质量：高。
   - 反向检索（`mermaid flowchart node label quotes escaping parentheses syntax pitfalls`）：确认仅 ASCII 双引号起定界作用，内部字面引号需使用 `#quot;`，故排版后处理必须完整跳过围栏代码块。
2. **CommonMark 围栏代码块与行内代码规范**
   - 结论：围栏块支持 0 至 3 空格缩进、3 个及以上反引号（info string 不含反引号）或波浪号（info string 无限制），闭合围栏须使用同字符且长度不少于开围栏，未闭合围栏延续至文末；行内代码以等长反引号串开合且不跨段落（空行）。
   - 来源：CommonMark 规范（§4.5、§6.1）及仓库现有 `MarkdownHeadings.ts`；来源质量：高。
   - 反向检索（`CommonMark spec fenced code blocks inline code spans backticks pitfalls`）：确认反斜杠在代码内不转义、多反引号定界与未闭合单反引号回溯风险。据此，行内代码扫描采用线性扫描并限定不跨空行；引用映射仅跳过围栏代码块而不跳过行内代码，避免正文孤立反引号意外吞掉真实引用，而排版引号配对同时跳过围栏与行内代码。
3. **核素、同位素与 IUPAC 方括号记法**
   - 结论：Coenen 等 2017 年放射药物化学国际共识命名规则（与 IUPAC Red Book 一致）规定放射性核素标记必须以方括号紧贴化合物名称书写，中间无空格与连字符（如 `[18F]FDG`、`[177Lu]Lu-PSMA-617`、`[68Ga]Ga-DOTATATE`、`[11C]PiB`、`[99mTc]Tc-MDP`）；此外有机稠环定位符（`pyrrolo[2,3-d]pyrimidine`）、离子浓度（`[Ca2+]i`、`[Ca2+]`）和配合物（`[Ru(bpy)3]2+`）均广泛使用方括号。
   - 来源：Coenen et al. (2017) *"Consensus nomenclature rules for radiopharmaceutical chemistry"*（EANM/SNMMI/IUPAC 共识）；来源质量：高。
   - 反向检索与边界分析：中文语境下章节伪引用常紧邻汉字（如 `见[引言：研究范围]的讨论`），因此上下文排除仅针对紧邻 ASCII 字母、数字、电荷符号或链接括号，不排除汉字邻接；同时对独立出现的 `[177Lu]`、`[Ca2+]` 叠加内容形态排除，并取消宽松子串匹配，避免任何合法科研缩写（如 `[HbA1c]`）因恰好出现在章节标题内而被误杀。

## 4. 实现决定

1. **统一保护机制与保护范围分层**：新建 `src/Lib/Report/MarkdownCode.ts` 集中实现 CommonMark 围栏与行内代码扫描，而非在各文件复制正则。备选方案是仅保护 ```` ```mermaid ```` 围栏；选择保护所有 CommonMark 围栏的原因是数学块（如 `\sqrt[3]{x}`）与普通代码块同样不应被引号配对或引用映射改写，且前端渲染器本就忽略所有代码块内的引用替换。对于引用映射，选择仅跳过围栏块而不跳过行内代码，以避免未闭合反引号静默吞掉正文引用。
2. **`pairStraightQuotes` 跨行内代码配对**：备选方案是将每行按行内代码拆段后分别计数，但会导致跨越行内代码的合法引号对（如 `他说"把 `x` 改掉"`）因每段只剩单个引号而无法配对。因此改为单行先定位全部行内代码区间，只收集区间外的直引号位置并按 UTF-16 切片替换（兼容代理对字符）。
3. **RPT-04 兼容双阶段而非调整调用顺序**：备选方案是将各调用点改为先 `settleEmbeddedBlocks` 再 `remapShortCitationsStrict`，但会触及 `WriterSections.ts`、`WriterSubsections.ts`、`WriterReview.ts`（与其他并行代理存在冲突）。改为让 `figureRuleIssue` 与 `EmbeddedBlocks.ts` 的 `boxRuleIssue` 同时接受规范 ID 后，零改动调用方即可完全恢复规则检查，且不破坏预映射阶段的独立调用。
4. **DR3-03 标题匹配收紧规则**：备选方案是仅做全称精确匹配，但会漏掉 `[Introduction]` 指向 `"Introduction: Scope and framing"` 或 `[引言：研究范围]` 指向 `"引言：研究范围与框架"` 的真实伪引用。最终采用“全称相等 OR 冒号分段相等 OR 不少于 6 字符且长度占比 >= 60% 的前缀匹配”，在零误报前提下完整覆盖真实伪引用形态。

## 5. 验证

### 5.1 专项复现对比（`repro.mts` 修复前 vs 修复后）

复现脚本：`/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b3-report/repro.mts`（修复前基线 `repro-before.txt`，修复后 `repro-after.txt`）。

| 检查项 | 修复前 | 修复后 |
| --- | --- | --- |
| RPT-01 `A["IC50 (nM)"]` 排版后 Mermaid 解析 | `false`（解析失败） | `true` |
| RPT-01 行内代码 `` `x = "a"` `` 与 `~~~` 围栏 | 引号被改为弯引号 | 保持直引号，仅正文配对为弯引号 |
| RPT-02 `［E1,E2］` / `[E1，E2]` / `［E1，E2］` | 静默漏过或抛错重写 | 全部正确映射为 `[ctx-aaaa1111][ctx-bbbb2222]` |
| RPT-02 `［3］` / `［ctx-aaaa1111］` | 绕过前置检查 | 分别抛出编号引用错误与直写规范 ID 错误 |
| RPT-07 仅含 `［E1］` 或句末 `。［E3］` 校验 | 误报无引用 / 句末不完整 | `issue: null`，`complete: true` |
| RPT-06 Mermaid 节点 `A[E1]`、`A[2018]` | 被改写为规范 ID 或抛预装配编号错 | 围栏内保持原样，不触发编号拒绝 |
| RPT-04 重映射后图注与专栏校验 | 误报无 `[E#]`，屏蔽 16 节点超限 | 合法图/框返回 `null`；16 节点图正常报超限 |
| RPT-05 坏图移除（章末无换行图注 / 正文“图中…” / 粗体图注） | 章末图注残留 | 章末图注清除，“图中…”正文保留，粗体图注清除 |
| RPT-03 位置 89 与位置 0 的 `HANDOFF_START` | 标记与交接笔记残留正文 | 位置 89 干净剥离，位置 0 返回空串 |
| RPT-10 含 `$&`、`$' ` 的标题规范化 | 展开为旧标题 / 后续正文 | 原样保留 `Cost $& value`、`Price $' tail` |
| DR3-03 `[177Lu]Lu`、`177Lu-PSMA`、`[HbA1c]`、`[99mTc]`、`pyrrolo[2,3-d]`、链接 | 误报 5 项 | 全部 `[]`（0 误报）；4 组真实伪引用全部命中 |

### 5.2 历史 68 份真实 DR 报告回归

脚本：`/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b3-report/regression.mts`（只读导出自本机 `data/app.db`）：

- 覆盖报告数：68 份已完成 DR 报告
- Mermaid 图块解析：59 / 59 原始通过，59 / 59 经 `pairStraightQuotes` 后通过
- 引用数量守恒：21,368 → 21,368（零丢失）
- 图注与专栏提取：59 / 59 图含图注，54 个专栏正常提取
- `findBracketedSectionCrossReferences` 命中数：1 条（`dr-resume-1784875542338` 中真实伪引用 `[Introduction]`），零新增误报

### 5.3 工程检查

- `npx tsx scripts/test-dr-report-architecture.ts`：129 passed, 1 failed（与基线 `arch-baseline.txt` 完全一致，唯一失败项为未触及的 `Prompts.ts` 既有断言）
- `yarn typecheck`（后端 + 前端 + `db-sql --check`）：通过
- `yarn lint`（`eslint src/ frontend/src/`）：通过
- `yarn format:check`：仅报 main 基线既有的 `src/Providers/CLAUDE.md`，本次改动文件零格式问题

## 6. 提交

- `8188c8e5` `fix(report): protect fenced and inline code in CJK quote pairing`
- `dcc844dd` `fix(report): handle full-width citations, skip fenced code in citation checks, and use function replacements for headings`
- `11f37f6e` `fix(report): accept canonical citations in embedded block rules and remove unparsable figures by exact span`
- `2d925852` `fix(report): strip HANDOFF_START marker at any offset`
- `15ec937e` `fix(dr): exclude nuclide, ion, and IUPAC bracket notation from section cross-reference checks`

## 7. 未处理与风险

- **RPT-08 / RPT-09 / RPT-11 / RPT-12 / RPT-13 / RPT-14**：不在本批清单内，未顺手改动（其中 `WriterHardChecks.ts` 已顺便改用 `CANONICAL_CITATION_ID_SOURCE`，`CalloutBoxes.ts:261` 与前端 `Citations.ts`/`Outline.ts` 的字符集对齐留待后续处理）。
- **修订路径 `stripSingleSectionRevisionPreamble` 与 `withoutWriterFences` 顺序**：`withoutWriterFences` 会先清除 `HANDOFF_START` 行再调用 `stripHandoffFromText`，若修订模型意外附带交接笔记，标记行消失后将依赖 200 字符启发式回退；因修订提示词本身不要求交接块且属原问题范围外，暂记录备查。
- **`section_cross_reference_labels` 致命级别评估（DR3-03）**：`Writer.ts:391-397` 仍将其作为致命检查（未改 `Writer.ts` 以遵守协作边界）。收紧匹配并排除化学记法后误报风险已大幅降低，是否降级为非致命警告留待主会话或用户决定。
- **其余围栏剥离点**：`renumberTableCaptions`、`renumberBoxTitles`、`deduplicateChapterBilingualAbbreviations` 仍使用 `text.split(/(```[\s\S]*?```)/gu)`，已覆盖反引号围栏但未覆盖 `~~~` 围栏；未在本次范围扩大重构，后续可统一迁至 `mapOutsideFencedCode`。
- **正式库同步**：本次未修改 `src/DB/Schema.ts`，正式库无需迁移。
