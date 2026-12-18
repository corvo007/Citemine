# 交付记录：b3-extraction（抽取保真度修复）

分支：`fix/b3-extraction-fidelity`（基于 `129ecd7d`）
工作树：`.worktrees/b3-extraction`
临时脚本与输出目录：`/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b3-extraction/`

## 1. 处理的条目

| 编号 | 根因 | 做法 | 改动文件 |
| --- | --- | --- | --- |
| **OCR2-01（P1）** | `MarkdownToRegions.ts` 的 `flushText` 与 `readableCaption` 对任意命中 `/<[a-z][^>]*>/i` 的文本直接交给 linkedom 解析，导致药学正文中的 `<LLOQ`、`<LOD`、`<BLQ`、`<IC50` 与后文 `>` 跨段被吞并；且解析分支调用 `.replace(/\s+/g, " ")` 压平段落换行。 | 在 `HtmlParser.ts` 新增 `findInlineMarkupSpans`、`escapeNonMarkup` 与 `readableMarkupText`，仅将小写已知 HTML/JATS/SVG/MathML 标签与带命名空间前缀的标签识别为标记，非空标签要求存在闭合标签、带属性的空标签要求含 `=`、禁止跨空行匹配，对其余 `<`、`>` 与非严格实体 `&` 先行转义再解析；`flushText` 启用 `preserveNewlines: true` 保留段落边界；独立 `<img>` 判定同样先行转义非标记文本。 | `src/Lib/Html/HtmlParser.ts`、`src/Providers/OCR/MarkdownToRegions.ts` |
| **FT-02（P1）** | `JatsXml.ts` 的 `extractJatsSectionsOrdered` 仅处理 `sec`、`p`、`table-wrap`、`disp-formula`、`fig`，直接挂在 `sec` 或 `body` 下的 `list`、`boxed-text`、`disp-quote`、`statement`、`def-list`、`table-wrap-group`、`fig-group`、`speech`、`verse-group`、`code`、`preformat`、`array`、`supplementary-material` 等块级元素整块丢失且仍返回 `success`。 | 对照 JATS 1.4 `sec`/`body` 内容模型补全块级元素处理：新增 `list`、`def-list`、`verse-group`、`array` 的结构化文本转换；对 `boxed-text`、`disp-quote`、`statement`、`speech`、`table-wrap-group`、`fig-group`、`disp-formula-group`、`question-wrap`/`answer-set`/`explanation`、`glossary` 先输出标题或说明再递归子块；保留 `supplementary-material`、`media`、`chem-struct-wrap`、`graphic` 的直接标签与说明；对 `alternatives` 仅取首个产出内容的分支；跳过 `pmc-*` 前缀的 `preformat` 以保持既有 PDF/OCR 回退路径；在 `list` 中同样触发 `<floats-group>` 引用插位。 | `src/Providers/FullText/JatsXml.ts` |
| **DOM1-01（P2 高）** | `DailyMed.ts` 的 `textOf` 未处理 `<br/>`，导致相邻文本节点直接拼接（`10 mg<br/>or 20 mg` 变为 `10 mgor 20 mg`，`Week 1<br/>Week 2` 变为 `Week 1Week 2`）。 | 在 `textOf` 中显式处理 `br`：单元格（`td`/`th`）外输出 `\n`，单元格内输出空格，避免拆分同一表格行。 | `src/Providers/Domain/DailyMed.ts` |
| **DOM1-08（核对）** | `parseDailyMedSpl` 通过 `findAll(nodes, "section")` 逐节提取并递归子节点，父节（如 `12 CLINICAL PHARMACOLOGY`）包含已映射子节（如 `12.1 Mechanism`）文本。 | 核对确认其根因与 DOM1-01 不同，且与 openFDA 标签自身结构一致（openFDA 的 `clinical_pharmacology` 字段同样包含 12.1 全文，另单独提供 `mechanism_of_action`），符合 `DailyMed.ts` 与 openFDA 结构对齐的设计约定，故不修改选节逻辑。 | 无代码改动 |
| **FT-01（P2）** | `ArticleHtmlCleaning.ts` 的 `preserveArticleInline.restore` 与 `preserveTables.restoreTables` 使用字符串参数的 `replaceAll`，原文中的 `$&`、`$$`、`` $` ``、`$'` 被当作替换模式展开并导致内部占位符残留。 | 将两处 `replaceAll` 的第二参数改为返回字面量的函数 `() => replacement` 与 `() => \`\n\n${table}\n\n\``。 | `src/Lib/FullText/ArticleHtmlCleaning.ts` |
| **OCR2-02（P2）** | `TextAssembler.ts` 的 `assembleRegionText` 以整块区域的 `isCjkDominant`（占比 > 30%）决定行间空格与断词开关，导致中文为主区域中的英文换行被无空格粘连（`liquid` + `chromatography` 变为 `liquidchromatography`）且跳过连字符还原（`inflam-` + `mation`）。 | 移除区域级 `isCjkDominant`，改为按相邻行首尾字符逐边界判断：仅当两侧均为无空格 CJK 文字（汉字、平假名、片假名，不含使用空格分词的韩文谚文）或任一侧为全角 CJK 标点时不加空格，其余边界（含西文与汉字相邻）加空格；软连字符与行尾连字符断词在所有边界统一执行。 | `src/Providers/OCR/TextAssembler.ts` |
| **EVQ-04（P2）** | `TextCleaning.ts` 的 `cleanEvidenceText` 命中 `/<(?:a\|img)\b[^>]*>/i` 时将整段文本送入 linkedom 并以 `root.innerHTML` 重序列化，把正文中的 `<`、`>`、`&` 转义为 `&lt;`、`&gt;`、`&amp;`，将 `0 <a < 1 and b> 2` 改写为残缺属性并给 `<key>` 补齐闭合标签；同文件的 `cleanAbstractText` 存在同类裸 `<` 误解析缺陷。 | 新增 `replaceInlineAnchorsAndImages`，复用 `findInlineMarkupSpans` 仅定位真实 `<a>...</a>` 与 `<img>` 区间并只解析对应片段后原地拼接，保持其余文本与标签原样不变；`cleanAbstractText` 在送入 linkedom 前同样经 `findInlineMarkupSpans` 与 `escapeNonMarkup` 保护非标记文本。 | `src/Lib/Evidence/TextCleaning.ts` |

## 2. 回溯结果

1. **存量不回填决定**（`docs/plans/abandoned.md`「存量回填与重处理」，2026-10-26）：已明确新入库正确即可，不对存量数据编写回填脚本。本次严格遵守，未改动存量重抽路径。
2. **正式库只读统计**（基于 `data/app.db` 只读查询，脚本见临时目录 `db-census.mts` 与输出 `db-census.txt`）：
   - `evidence_objects` 总计 202,203 条（`html_api` 88,218 条，`pdf_ocr` 113,985 条）。
   - EVQ-04 痕迹：正文含 `&lt;`/`&gt;`/`&amp;` 残余 2 条，含 `=""` 残缺属性碎片 3 条。
   - 药学阈值符号统计：含 `LLOQ` 共 56 条（带 `<`/`>` 符号 0 条，说明带 `<LLOQ` 的段落此前易被吞并或丢失），`LOD` 59 条（带符号 5 条），`LOQ` 87 条（带符号 3 条），`BLQ` 2 条（带符号 0 条），`ULN` 53 条（带符号 3 条），`LLN` 30 条（带符号 0 条）。
   - 正文中形似标签的 `<字母` 片段主要为非 HTML 标记（如 `<answer>` 46、`<explanation>` 30、`<context>` 22、`<TOF>` 21、`<think>` 17、`<question>` 15、`<LOQ>` 3 等）。
   - `pdf_ocr` 含 CJK 文本证据 139 条。
   - `html_api` 含 `$` 符号的证据 1,799 条；泄漏 `CITEMINE` 内部占位符 0 条。
   - `mgor`/`mgand` 拼接痕迹在现有库中为 0 条（DailyMed SPL 按需在线读取，不长期落库）。
   - JATS 论文正文缺 `list`/`boxed-text` 无法直接从已入库纯文本反推，但对缓存的 431 篇 PMC JATS XML 普查（`jats-census-body.txt`）显示：`supplementary-material` 643 处（123 篇）、`disp-quote` 78 处（6 篇）、`list` 63 处（37 篇）、`boxed-text` 15 处（15 篇）、`def-list` 12 处（12 篇）、`graphic` 10 处（2 篇）、`statement` 5 处（1 篇）、`preformat` 5 处（5 篇）、`media` 1 处（1 篇）。
3. **领域数据库规范**（`src/Providers/Domain/CLAUDE.md`）：明确「只整理，不改写」原则；`DailyMed.ts` 注释明确其标签结构与 openFDA 保持一致，直接约束了 DOM1-01 的最小化修复与 DOM1-08 保持原状的决定。
4. **OCR 与全文解析既有能力**：`MarkdownToRegions.ts` 引入 HTML 解析器是为了保留 OCR 与出版商输出中的 `<table>`、`<sup>`、`<sub>`、`<br>`、`<img>`、`<a>` 等标记；修复必须完整保留这些能力。

## 3. 调研证据

| 主题 | 关键结论 | 来源 | 来源质量 | 反向检索与边界核查 |
| --- | --- | --- | --- | --- |
| **CommonMark 原始 HTML 与标签白名单** | CommonMark §6.6 原始 HTML 规则仅校验词法形态，`<LLOQ were set to zero and responders had >` 在词法上仍构成合法开放标签，仅靠词法规则无法防止吞字，必须结合已知小写标签名集合与闭合配对约束。 | CommonMark 0.31.2 规范（`spec.commonmark.org`）、WHATWG HTML 元素索引、`data/app.db` 普查 | 高 | 反向核查：`a < b > c` 因 `<` 后空格不匹配；`0 <a < 1 and b> 2` 因属性段含 `<` 不匹配；`<HR target ... >` 因大写标签名与空标签缺 `=` 被拒绝；残留极罕见边界为带闭合标签的小写非空正文（如 `<s>...</s>` NLP 句界符号），已记录。 |
| **linkedom 实体与序列化行为** | `innerHTML` 会将纯文本节点中的 `<`、`>`、`&` 全部转义，且 linkedom 会对无分号遗留实体（如 `&notin`、`&copy2020`）解码；因此必须在解析前转义非严格实体的裸 `&`，并在 `cleanEvidenceText` 中避免整段 `innerHTML` 重序列化。 | `node_modules/linkedom` 实测（`linkedom-probe.mts`） | 高 | 反向核查：严格分号实体（`&amp;`、`&lt;`、`&#160;`）在进入 HTML 解析分支时仍正常解码，`R&D` 保持原样。 |
| **JATS 1.4 `sec`/`body` 内容模型** | JATS Archiving 与 Authoring 1.4 允许 `sec` 下直接出现 `list`、`def-list`、`boxed-text`、`disp-quote`、`statement`、`speech`、`verse-group`、`code`、`preformat`、`array`、`table-wrap-group`、`fig-group`、`disp-formula-group`、`supplementary-material`、`media`、`chem-struct-wrap`、`graphic`、`alternatives`、`question-wrap`/`answer-set`/`explanation`、`related-article`/`related-object`、`address`、`mml:math`、`tex-math` 等块级元素。 | JATS 1.4 官方标签库（`jats.nlm.nih.gov`）、431 篇 PMC XML 普查（`jats-census-body.txt`） | 高 | 反向核查：`preformat-type="pmc-pdf-text"` 已由 `splitJatsPdfText` 处理，`pmc-ocr-text` 属扫描旧文回退路径，二者若直接由 `visit` 输出会造成重复或改变回退行为，故按 `pmc-*` 前缀排除；`ref-list`、`fn-group`、`notes`、`ack` 按既有正文过滤策略排除。 |
| **MDN `String.prototype.replace` 替换模式** | 当第二参数为字符串时，`$&`、`$$`、`` $` ``、`$'` 会被解释为替换模式；传入函数 `() => value` 时返回值按字面量插入，不做任何 `$` 解析。 | MDN Web Docs（`String.prototype.replace`） | 高 | 反向核查：全仓检索确认无其他把外部数据以字符串形式传入 `replaceAll` 的点位（`src/Lib/Report/SectionProse.ts` 的 `replace` 属另一代理范围，仅记录）。 |
| **CJK 与西文混排断行与空格** | W3C CLReq / JLReq 指出汉字与假名间不加空格，全角标点自带字身空白不额外加空格，韩文谚文以空格分词；西文与汉字换行边界加空格既符合排版习惯，也可避免 FTS5 将 `HPLC` 与 `测定` 粘连为单一词元。 | W3C 中文排版需求（CLReq）、日文排版需求（JLReq） | 高 | 反向核查：纯中文行衔接无多余空格；全角逗号后接英文不出现双空格；中文区域内 `TNF-` + `α` 保持 `TNF-α`，`inflam-` + `mation` 正常还原为 `inflammation`。 |

## 4. 实现决定

1. **共享标签扫描器置于 `src/Lib/Html/HtmlParser.ts`**
   - 备选方案：分别在 `MarkdownToRegions.ts` 和 `TextCleaning.ts` 各自写正则或引入完整 Markdown 解析器。
   - 理由：两处同属「纯文本混杂少量内联 HTML」的同一问题；复用一套基于小写已知标签集合与闭合配对的扫描器（`findInlineMarkupSpans` + `escapeNonMarkup`）可确保 OCR2-01、EVQ-04 与 `cleanAbstractText` 行为一致，且零新依赖。
2. **`flushText` 在 HTML 分支保留段落换行（`preserveNewlines: true`）**
   - 备选方案：沿用 `.replace(/\s+/g, " ")` 压平为单行。
   - 理由：原实现仅在章节碰巧含 `<sub>`/`<sup>` 时将整节所有段落压成一行，破坏下游 `ObjectProjection` 按 `\n\n` 切段的前提；按行归一化空白并保留 `\n\n` 使含标记分支与纯文本分支行为一致。
3. **`DailyMed.ts` 中 `<br/>` 区分表格单元格内外**
   - 备选方案：统一替换为 `\n` 或统一替换为空格。
   - 理由：正文段落中 `<br/>` 语义为换行，输出 `\n`；表格单元格（`td`/`th`）中各列以空格分隔、行以 `\n` 分隔，若单元格内输出 `\n` 会把 `Week 1<br/>Week 2 | 0.25 mg` 拆成两行导致列值错位，故单元格内输出空格。
4. **`JatsXml.ts` 中 `alternatives` 仅取首个有效分支，且排除 `pmc-*` `preformat`**
   - 备选方案：遍历 `alternatives` 全部子元素；或一并输出 `pmc-ocr-text`。
   - 理由：遍历全部 `alternatives` 会重复输出同一表格或公式；`pmc-pdf-text` 已有独立分页切分逻辑，`pmc-ocr-text` 涉及旧扫描文回退策略，保持原行为避免范围外回归。

## 5. 验证

1. **复现脚本前后对比**（`repro.mts` 对比 `before.txt` 与 `after.txt`，另运行 `abstract-probe.mts`）：
   - **OCR2-01**：`Concentrations <LLOQ were excluded in this study.\n\nSamples above ULN were flagged > threshold.` 由 `Concentrations threshold.` 恢复为完整双段原文；`<LOD`、`<BLQ`、`<IC50`、`<key>`、`p <0.05` 全部完整保留；`IC<sub>50</sub>`、`Ca<sup>2+</sup>`、`<br>`、`<i>`、`<table>`、`<img alt>`、`<div><span>` 均无退化。
   - **EVQ-04**：`Patients with p < 0.05 and R&D <a href="https://example.com/x">see</a> done. HR 1.2 > 1.` 不再产生 `&lt;`、`&gt;`、`&amp;`；`For 0 <a < 1 and b> 2 the bound holds.` 原样保留，无 `1="" <=""` 碎片；`<key>` 不再补齐 `</key>`；`cleanAbstractText` 对含 `<LLOQ ... >95%` 及双重转义实体的摘要均正确保留。
   - **OCR2-02**：`["采用高效液相色谱法 high performance liquid", "chromatography 测定含量，结果显示良好。"]` 正确拼出 `high performance liquid chromatography`；`["本研究测定了 inflam-", "mation 相关因子的表达，结果显示"]` 正确还原为 `inflammation`；`TNF-` + `α` 保持 `TNF-α`；纯中文行无多余空格；`HPLC` + `测定` 保留词元边界空格。
   - **FT-02**：合成 JATS 文档中 36 个块级标记（`list` 及嵌套列表、`boxed-text`、`disp-quote`、`statement`、`def-list`、`table-wrap-group`、`fig-group`、`speech`、`verse-group`、`code`、`preformat`、`array`、`supplementary-material`、`alternatives`、`media`、`chem-struct-wrap`、`question-wrap`/`answer-set`/`explanation`、`related-article`/`related-object`、`mml:math`/`tex-math`、`disp-formula-group`、`glossary`）由修复前 0/36 全部丢失恢复为 36/36 完整提取，且 `ack`、`fn-group`、`ref-list` 维持排除。
   - **DOM1-01**：`10 mg<br/>or 20 mg` 变为 `10 mg\nor 20 mg`，表格单元格 `Week 1<br/>Week 2` 变为 `Week 1 Week 2 0.25 mg`。
   - **FT-01**：`$&#160;5,000`、`US$'000`、`$$ x $$`、`a$\`b` 与 `$$ \\alpha = 1 $$` 全部按字面量恢复，无占位符残留与 `$` 模式展开。
2. **静态与格式检查**（在 `.worktrees/b3-extraction` 执行）：
   - `yarn typecheck`（后端 `tsc --noEmit` + `scripts/db-sql.mjs --check` + 前端 `tsc -b`）：通过。
   - `yarn lint`（`eslint src/ frontend/src/`）：通过。
   - `npx prettier --check`（全部 7 个改动文件）：通过（`yarn format:check` 仅余 main 基线既有的 `src/Providers/CLAUDE.md`）。
3. **检索回归说明**：本次修复提升了新入库证据的原文保真度，不改动检索排序算法或提示词，但涉及分块文本保真（尤其是 OCR2-01 保留段落换行与 FT-02 补齐列表/框体内容）；若后续重抽回归语料库，可按需运行 `yarn test:retrieval`（需真实模型额度，本次未执行）。

## 6. 提交

按条目原子提交（`git log --oneline 129ecd7d..HEAD`）：

1. `6bdfbbd4` `fix(fulltext): use replacer functions when restoring HTML placeholders`（FT-01）
2. `2f292891` `fix(domain): preserve line breaks for <br/> elements in DailyMed SPL text`（DOM1-01）
3. `eb6ea05f` `fix(ocr): decide CJK line-join spacing and dehyphenation per boundary`（OCR2-02）
4. `c1d51e02` `fix(ocr): parse only recognized inline HTML in MarkdownToRegions`（OCR2-01）
5. `4b0d32d1` `fix(evidence): splice inline anchors and images without re-serializing plain text`（EVQ-04）
6. `af72aaed` `fix(fulltext): extract block-level JATS elements under sec and body`（FT-02）

## 7. 未处理与风险

1. **全仓同类模式扫描（条目 7，仅记录未改）**：
   - `src/Lib/Report/SectionProse.ts` 第 57、63 行：`trimmed.replace(/^## .+$/mu, heading)` 与 `trimmed.replace(/^### .+$/mu, heading)` 将外部标题字符串作为 `replace` 第二参数，若标题含 `$` 字符会被当作替换模式展开（属 `b3-report-assembly` 范围，未改动）。
   - `src/Lib/Evidence/ChunkFilter.ts` 第 158–159 行：`hasMarkup = /<\/?[a-z][^>]*>|&(?:#\w+|\w+);/i.test(paperTitle)` 命中后直接调用 `htmlToText(paperTitle)`，若论文标题本身含 `<LLOQ ... >` 等非 HTML 尖括号文本可能影响标题去重匹配（影响面限于标题归一化比对，未顺手改动）。
   - `src/Providers/OCR/MarkdownToRegions.ts` 第 204 行：`abandonHtmlTable` 在未闭合 `<table>` 超过 400 行时调用 `htmlToText`，属异常截断兜底路径，风险较低。
2. **已知残余边界**：
   - 正文中若成对出现小写已知 HTML 标签名（如 NLP 论文中的 `<s>...</s>` 句界标记），仍会被识别为删除线标记并剥离标签（保留内部文本），与既有行为一致。
   - 5 篇 `preformat-type="pmc-ocr-text"` 的旧扫描 PMC XML 继续走既有回退路径，未纳入正文直接抽取；如后续决定直接接受 PMC 扫描 OCR 文本可单独评估。
3. **正式库同步**：本次未修改 `src/DB/Schema.ts`，无需数据库结构迁移；存量证据按 10-26 决定不回填。
