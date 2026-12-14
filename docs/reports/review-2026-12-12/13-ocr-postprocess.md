# OCR 版面与表格后处理（纯 TS 算法）审查报告

范围：`src/Providers/OCR/{TableStructure,ParaSplit,TableBandRepair,TextAssembler,MarkdownToRegions,PostProcessor,DetectionText,BlockLabels,CaptionMatching,TableContinuation,TableRunSplit,TableTitle,TableTextFallback,ReadingOrder,LeadingText,LayoutLabels}.ts`，HEAD 76380914。

方法：通读全部 16 个文件，追到调用方（`LocalExtractor.ts`、`PaddleOCR.ts`、`MinerU.ts`、`GlmOcr.ts`、`Ingestion.ts`）确认可达性。标注「已复现」的条目，是用只读的 tsx 小脚本直接调用导出函数得到的实际输出。脚本只放在报告目录，已在写完报告后删除。没有修改仓库文件，没有启动服务，没有联网。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 3 |
| P2 | 12 |
| P3 | 10 |

整体评价：表格重建与段落合并的主体逻辑有大量实测痕迹，结构清楚。问题集中在三处。第一，两条文本路径各有一个会静默丢内容或粘词的缺陷：`<LLOQ` 这类文本被当作 HTML 标签吞掉，以及中文为主的段落里英文行被无空格拼接。第二，#82「DETR 去重」只补了表头，列框没有同样处理。第三，若干启发式的边界字符与方向只覆盖了一半，例如破折号、U+2212、U+2010、单一旋转方向。

位置与教训核对：`docs/architecture.md` 已写明 `PostProcessor → ParaSplit → TextAssembler` 驻留在 `src/Providers/OCR/`，所以「纯后处理放 Providers/OCR」属于文档记载的有意放置，不报告。`MarkdownToRegions` 被 `Services/Ingestion/Ingestion.ts:280` 用于出版商全文路径，不只服务 OCR，但文档没有明确约定它的位置，仅在末尾备注。

---

## 发现

### [OCR2-01] P1 · A 数据丢失 · `<LLOQ`、`<LOD`、`<ULN` 等文本被当作 HTML 标签吞掉

位置：`MarkdownToRegions.ts:106-109`（`flushText`），同类写法在 `:59-61`（`readableCaption`）。

```ts
if (text.includes("<") && /<[a-z][^>]*>/i.test(text)) {
  const { document } = parseHTML(text);
  text = [...document.childNodes].map(readableInlineText).join("").replace(/\s+/g, " ").trim();
}
```

证据（已复现）：

| 输入 | 输出 |
| --- | --- |
| `"Plasma levels were <LLOQ in 3 subjects.\n\nConcentrations >50 ng/mL were reported."` | `"Plasma levels were 50 ng/mL were reported."` |
| `"Values <LLOQ were set to zero and responders had >95% inhibition."` | `"Values 95% inhibition."` |
| `"## Methods\n\nSamples with levels <LOD were excluded.\n\nA second paragraph here.\n\nResponse rate >ULN in 12%."` | `"Samples with levels ULN in 12%."` |

对照：`cleanEvidenceText` 对同一输入保留 `<LLOQ ... >95%`。丢失发生在这个分支，而不是清洗阶段。`Rate was <0.5 and >2.` 因为 `<` 后面是数字，不触发。

分析：触发条件是同一个 section 的 `currentParagraphs` 里出现 `<字母...` 且之后任意位置有 `>`。`flushText` 一次处理整个 section 的段落，所以一个 `<LLOQ` 到下一个 `>` 之间可以吞掉多个段落，包括段落分隔。该函数被在线 OCR 三家（MinerU、PaddleOCR、GlmOcr）和出版商全文路径（`Ingestion.ts:280` 的 `fullTextRegions`）共用。药学文献里 `<LLOQ`、`<LOD`、`<BLQ`、`>ULN`、`<IC50` 很常见，被吞掉的是检测限、阈值和不良事件分级这类关键数值。违反第一原则 13，结构化解析要用标准库，但这里把无标签的普通文本交给了 HTML 解析器。

建议：只在确有成对的已知内联标签时才走 `parseHTML`。例如先用白名单正则 `/<\/?(?:sub|sup|i|b|em|strong|span|a|img|br|svg|math|mi|mo|mn|msup|msub|…)\b[^>]*>/i` 判断，或者在送入解析器前把 `<` 后紧跟「非白名单标签名」的 `<` 转义成 `&lt;`。`readableCaption` 同样处理。

置信度：高。

---

### [OCR2-02] P1 · A 文本粘连 · 中文为主的段落里，英文行尾被无空格拼接

位置：`TextAssembler.ts:281`、`:287`、`:306`（`assembleRegionText`）。

```ts
const cjk = isCjkDominant(texts.join(""));   // 整个区域一次判定，阈值 CJK 字符 > 30%
let separator = cjk ? "" : " ";
```

证据（已复现）：两行 `["采用高效液相色谱法 high performance liquid", "chromatography 测定含量，结果显示良好。"]`，输出为 `"采用高效液相色谱法 high performance liquidchromatography 测定含量，结果显示良好。"`。

分析：分隔符按整个区域决定，而不是按行边界相邻的两个字符决定。中文论文里英文术语、基因名、药名在行尾断开很常见。一旦区域被判为 CJK 主导，英文单词边界处的行间空格就被去掉，生成 `liquidchromatography` 这类不存在的词。FTS 和嵌入都会匹配不到。CJK 主导区域也完全跳过了断词处理（`!cjk &&`）。`docs/reports/2026-12-05-chinese-pdf-extraction.md` 说明中文论文是正式支持的输入。

建议：按边界判断。仅当上一行末字符与下一行首字符都是 CJK 或全角标点时，才用空字符串连接；否则用空格，并让断词逻辑照常运行。

置信度：高。

---

### [OCR2-03] P1 · D 第一原则（#82 只做了一半）· TATR 列框没有去重，重叠列框产生空列且 `issues` 为 0

位置：`TableStructure.ts:89`（只对 `headers` 调用 `keepTightestHeaders`）与 `:101-103`（`cols` 直接取 `detectedColumns`）。

证据（已复现）：构造 `model` 策略输入，列框为 `[0,95]`、`[2,98]`、`[110,200]`，第一列重复检测。输出：

```
| Drug | Column 2 | Dose |
| Aspirin |  | 75 mg |
...
attempts: [["model", 0 issues]]
```

多出一个全空的 `Column 2`，`reconstructTable` 在第一个策略就以 0 个 issue 返回，后面的 `repaired-model`、`aligned-*` 不会再试。

分析：教训 #82 的规则 (1) 是「对重叠敏感的类目，后处理必须做几何 NMS」。实现只补了 `column_header`。列框同样来自 DETR 且同样没有硬 NMS。`docs/research/2026-03-26-final-pdf-extraction-evaluation.md:73,106,121` 早已指出「TATR column 检测有时重叠 → 同一文字被分配到两列」，并把「column NMS」列为最重要的修复，但全仓检索没有任何实现。行框只有 `isDuplicateRow` 在 `model` 策略下登记为 issue，列框连这一步都没有。重叠量更大时，文字会被拆到两列，或者被 `Column boundary cuts run` 拒绝，退化为后续策略。

建议：在 `parseCandidate` 里对 `detectedColumns` 做与 `keepTightestHeaders` 对称的水平 NMS，重叠超过较窄者 50% 就只留紧凑的一个。同时在 `model` 策略对重叠列登记 issue。若有意不做，请在 `docs/plans/abandoned.md` 记录依据。

置信度：中高。合成输入已复现，真实 TATR 输出中的频率以 03-26 评测文档为准，没有重新跑模型。

---

### [OCR2-04] P2 · A 逻辑 · `removeOverlappingDetections` 与类别无关且用较小框面积做分母，包含关系会让高分小框删掉整张表或图

位置：`DetectionText.ts:71-103`。

```ts
const minArea = Math.min(areaA, areaB);
if (interArea / minArea > OVERLAP_THRESHOLD) {   // 0.6
  if (detections[i]!.score < detections[j]!.score) toRemove.add(i);
  ...
```

证据（已复现）：`table` 框 `[0,0,500,400]` 分数 0.80，加框内的 `footnote` 框 `[20,380,480,395]` 分数 0.93。输出只剩 `footnote`。`chart` 0.80 包含 `text` 0.93，结果只剩 `text`。

分析：该函数在 `LocalExtractor.ts:322` 对整页检测结果执行，早于按类别分流。用 `min(areaA, areaB)` 做分母，任何完整落在大框内的小框重叠率都是 1.0。分数更高的小框（表内脚注、图内文字标签、表中夹带的 `text`）会删除大框，表或图整个消失，表内文字改作为普通段落读出。#82 的规则 (1) 与 (2) 都强调按类目去重、优先保留紧凑框，而这里对不同类别之间的包含关系没有区分。对 `table`、`image`、`chart` 与 `text` 之间的包含，应保留大框。

建议：只对同类别框做去重；跨类别时，若小框被 `table`、`image`、`chart` 完整包含，不删除任何一方，交给下游的 `excludeBoxesPdf` 处理。

置信度：中。函数逻辑已复现，PPV3 是否经常在表或图内部输出高分 `text` 框，需要抽样核对（建议在 18 篇本地 PDF 上统计「被删框的标签」）。

---

### [OCR2-05] P2 · A 逻辑 · 去重结果依赖检测输出顺序，不是标准按分数排序的 NMS

位置：`DetectionText.ts:75-101`。

证据（已复现）：框 A（分数 0.9，`[0,0,100,100]`）、B（0.5，`[0,30,100,130]`）、C（0.4，`[0,60,100,160]`）。顺序 `A,B,C` 输出 `[0.9, 0.4]`，顺序 `B,A,C` 输出 `[0.9]`。

分析：该实现是按输入顺序做两两比较。当 B 先压掉 C，随后 B 自己被 A 压掉，C 就白白丢了，因为压制它的框已不存在。标准 NMS 先按分数降序，只有被保留的框才有权压制别人。检测器输出顺序不保证稳定。C 若是相邻的真实段落或表，会被误删。

建议：先按分数降序（同分按面积升序）排序，再遍历。已被保留的框才压制后面的框，被压制的框不再压制别人。

置信度：高。

---

### [OCR2-06] P2 · A 逻辑 · `repairVerticalSpans` 在同一个跨度属于多列分组时，`splice(-1)` 删掉最后一个元素

位置：`TableBandRepair.ts:388-427`，具体在 `:425`。

```ts
for (const span of group) result.splice(result.indexOf(span), 1);
result.push(...fitted.map(...));
```

证据（已复现）：两个垂直跨度宽 140，覆盖两个列的中心 50 和 150，且上下重叠。每个列各有两个标签。输出为 `[{"x1":100,...,"y1":0,"y2":30},{"x1":100,...,"y1":30,"y2":180}]`，只剩第二列的结果，第一列刚拟合出的两个带被删掉了。

分析：候选条件是 `span.x1 <= center && span.x2 >= center && 宽度 < 1.5×列宽`。宽度在 1.0–1.5 倍的跨度，会同时是相邻两列的候选。第一列处理完后，该跨度已经从 `result` 里移除。第二列再处理同一个 span 时，`indexOf` 返回 `-1`，`splice(-1, 1)` 删除的是 `result` 的最后一个元素，也就是第一列刚 push 的拟合带。静默丢失一列的修复，并且没有 issue。

建议：先判断 `const i = result.indexOf(span); if (i >= 0) result.splice(i, 1);`。更稳妥的做法是用 `Set` 收集要删的跨度，循环结束后一次过滤。

置信度：高。

---

### [OCR2-07] P2 · A 逻辑 · 表内旋转的行组标签（竖排文字）把后续行吸进同一行带

位置：`TableBandRepair.ts:222-228`（`reconstructBands`）与 `TableTextFallback.ts:15-18`（`tableTextInReadingOrder`）。

```ts
const row = grouped.find((group) => group.some((other) => center >= other.y && center <= other.y + other.h));
```

证据（已复现）：一个竖排的 `Group`（`direction=(0,-1)`，`y=0,h=100`）加四行 `A|1.2`、`B|3.4`、`C|5.6`、`D|7.8`，行距 25。`reconstructBands` 得到 `[[0,10],[25,35],[0,100]]`，第三个带 `[0,100]` 吞掉 C、D 两行。`tableTextInReadingOrder` 的最终回退文字是 `A | 1.2` / `B | 3.4` / `Group | C | D | 5.6 | 7.8`，行被打乱。

分析：行分组用「中心点落在某个已有成员的 y 区间内」来判断，没有限制成员高度。表内竖排行组标签在药学和化学表里常见（例如 `Treatment group`、`Species` 竖排于表的左侧），它的竖向跨度覆盖整组行，之后所有中心落入这个区间的行都并进来，形成滚雪球。`TableTitle.ts:15` 已经用 `|direction.x| >= |direction.y|` 过滤了非水平行，这里没有。这两处是策略 3、4（`aligned-columns`、`aligned-grid`）和「最后兜底文本」的输入，会影响全部兜底路径。

建议：分带前把竖排文字（`|direction.y| > |direction.x|`）单独处理，不参与带的合并。也可以让成员只在高度相近（例如 `h < 2×组内中位 h`）时才扩展带。

置信度：高。

---

### [OCR2-08] P2 · D 第一原则 3 · 合并后的区域丢失 bbox 与页内定位，`flagSuspectGlyphs` 对合并表永远不命中

位置：`TableContinuation.ts:63-65`；下游 `PdfNativeText.ts:235-243`（`flagSuspectGlyphs`，不在本范围，但依赖这里的 bbox）。同类的还有 `ParaSplit.ts:424-437`（`appendContinuation`）。

```ts
sourcePage: null,
bbox: { ...ZERO_BBOX },
```

证据（已复现）：两张同表续接的表，第 1 页 bbox `[50,100,300,400]`，合并后 `bbox = {0,0,0,0}`。用同一个 suspect 框 `{60,120,70,130}` 调用 `flagSuspectGlyphs`：未合并的表被标记（`extractionIssue != null`），合并后的表没有被标记。

分析：`flagSuspectGlyphs` 用 `region.bbox` 与 `suspects.get(region.pageNum)` 判断符号字体不可靠的字符，对零 bbox 的区域恒为 0。合并表的第二页部分的 suspect 字符（正是 `≥`、`×`、`±` 被错映射的高发场景）永远不会触发警告，用户会把「`5` 可能是 `=`」当作可信数据。`appendContinuation` 把跨页段落的续接部分并入首页的 bbox，同样让第二页的 suspect 字符无法命中。此外 `TableContinuation` 只保留 `current` 的 `extractionIssue`，丢弃 `next` 的。

建议：合并表时把各片段 bbox 保留为列表，或让 `flagSuspectGlyphs` 在合并前执行。更简单的做法是调整 `LocalExtractor.ts:821-823` 的顺序，先 `flagSuspectGlyphs`，再 `mergeCrossPageTables`，并在合并时合并两边的 `extractionIssue`。

置信度：高（表合并路径已复现，段落续接路径由代码推出）。

---

### [OCR2-09] P2 · A 逻辑 · 列表合并写入的 `\n` 被 `assembleAllRegionTexts` 覆盖，列表项连成一行

位置：`ParaSplit.ts:440-449`（`mergeListBlocks`，`block2.content + "\n" + block1.content`）与 `TextAssembler.ts:275-309`（用 `region.lines` 重新生成 `content`）。

证据（已复现）：两个相邻块各含三行列表项，`paraSplit` 后 `content` 为 `"1. Item one is here;\n2. ...\n6. Item six ends."`，经 `assembleAllRegionTexts` 后变成 `"1. Item one is here; 2. Item two is here; 3. Item three is here. 4. ..."`。

分析：本地路径里，`assembleAllRegionTexts` 对所有有 `lines` 的文本区域重新用空格连接各行，因此 ParaSplit 里为列表保留换行的写入完全失效。`classifyBlock` 对 `list`、`index` 的判定只剩下「是否合并」这一个作用。列表项（纳入标准、药物清单、编号方法步骤）被拼成一行，检索片段边界和可读性都变差。`ParaSplit.ts:335`、`:427` 的 `content` 拼接同样是死写入。

建议：`assembleRegionText` 对 `blockClass === "list"` 的区域按行用 `\n` 连接，或者在 `ParaBlock` 上记录每行的分隔符，由 `assembleRegionText` 使用。若决定不保留列表结构，则删掉 `mergeListBlocks` 与 `classifyBlock` 里不再起作用的分支。

置信度：高。

---

### [OCR2-10] P2 · A 逻辑 · `isNumericRun` 对 ASCII 连字符区间、en dash、前导 U+2212 与前导小数点判定不一致

位置：`TableBandRepair.ts:5`。

```ts
export const isNumericRun = (text: string) => /^[<>≤≥+-]?\d[\d.,%()+−±/:\s]*$/u.test(text.trim());
```

证据（已复现）：

| 输入 | 结果 |
| --- | --- |
| `12-15`、`0.5–1.2`、`(0.5-1.2)` | `false` |
| `12−15`（U+2212） | `true` |
| `−0.45`（前导 U+2212） | `false` |
| `-0.45`（ASCII） | `true` |
| `.05`、`<.001` | `false` |

分析：重复字符类只包含 U+2212 `−`，不含 ASCII `-` 和 en dash `–`。前导类只含 ASCII `-`，不含 `−`。置信区间 `1.2 (0.5-1.2)`、区间 `10-20`、负值 `−0.45` 是临床和药学表格里最常见的数值格式，哪一种被判成非数值，取决于排版字符。该函数是下游多个判断的唯一依据：`stacksNumbers`、`mergeWrappedBands`（是否合并行带）、表头是否多一层（`TableStructure.ts:457-458`）、`Overlapping distinct numeric runs`、`aboveGrid` 行补充（`:124`）。误判会让数据行被当作表头延续，或让两个堆叠数值被错合并到同一单元格。

建议：统一字符类为 `[-−–—]`，前导允许 `[<>≤≥±+\-−–]?\.?\d`，区间用 `[-−–—]` 连接。改完在含 CI 的真实表上跑一次 `docs/reports` 里的表格评测回归。

置信度：高（正则行为已复现，下游影响由代码推出）。

---

### [OCR2-11] P2 · A 逻辑 · 图注标签正则 `Table\s*\w` 把 "Tablet …" 当作表标题，图注被指向表

位置：`CaptionMatching.ts:3-4`、`:21`；相同写法在 `LocalExtractor.ts:756`。

```ts
const TABLE_HEAD = /^\s*(?:Table|Tab\.|表)\s*\w/i;
```

证据（已复现）：图注 `"Tablet dissolution profiles in pH 6.8 buffer"`，一个 `table` 检测在上方，一个 `image` 检测在下方，间距相同。`captionMap.has(tab) === true`，`has(img) === false`，图注被给了表，且进入 `tableCaptionDets`（不会作为正文再出现）。`"Figure 2. Dissolution profiles"` 正常指向图。

分析：`Table` 后面 `\s*` 允许零空白，`\w` 匹配 `t`，所以 `Tablet`、`Tables`、`Tabular`、`Tabulated` 都被当作表标签。药剂学论文里以 "Tablet(s)" 开头的图注很常见。`FIGURE_HEAD` 同理，`Figurative`、`Schemes` 也会匹配。后果是图丢图注，表被塞进错误图注并从正文中剔除。`TableTitle.ts:9` 和 `MarkdownToRegions.ts:72` 的正则已经用 `\b` 或表号语法正确处理，这里是同一类规则的另一份较松的副本（第一原则 5）。

建议：复用 `TABLE_TITLE`（`TableTitle.ts`）的写法：`(?:table|tab\.)\s*S?(?:\d+|[ivxlc]+)\b`；图注同理要求 `Fig(?:ure)?s?\.?\s*S?\d`。`LocalExtractor.ts:756` 改为引用同一常量。

置信度：高。

---

### [OCR2-12] P2 · A 逻辑 · 行尾 U+2010 / U+2011 连字符不会参与断词合并

位置：`TextAssembler.ts:183-186`（`isHyphenAtLineEnd` 只认 ASCII `-`），对比 `:202`（证据收集认 `[-\u00ad\u2010\u2011]`）与 `ParaSplit.ts:317`（认 `\u2010`、`\u2011`）。

证据（已复现）：`["the pro\u2010", "tein was"]` 得到 `"the pro‐ tein was"`；同样的 `"the pro-"` 得到 `"the protein was"`。

分析：同一目录下三处对「什么算行尾连字符」的定义不一致。ParaSplit 把 U+2010 视为连字符（决定是否合并块），`collectHyphenEvidence` 把它视为断词片段（不计入词频），但到了真正拼接时却不处理，最终保留 `pro‐ tein`，既没合并也没保留复合词。许多 Word、InDesign 导出的 PDF 用 U+2010 作断行连字符。`docs/reports/2026-10-23-bnct-reextraction.md` 记录的 53 处 `pro- tein` 残留可能与此有关。

建议：把连字符字符类提成一个常量 `LINE_END_HYPHEN = /[-\u2010\u2011]$/u`，三处共用。`:285` 的软连字符处理保持不变。

置信度：高。

---

### [OCR2-13] P2 · A 逻辑 · 悬挂连字符（`pre- and post-`）被粘成 `pre-and`

位置：`TextAssembler.ts:292-300`。

```ts
if (shouldDehyphenate(lastWord, firstWord, evidence)) current = before;
// Keep a genuine or uncertain compound's hyphen, without a spurious space.
separator = "";
```

证据（已复现）：`["activation of pre-", "and post-synaptic receptors"]` 得到 `"pre-and post-synaptic"`；`["in T-", "and B-cell lines"]` 得到 `"T-and B-cell"`；`["the intra-", "and inter-individual"]` 得到 `"intra-and inter-individual"`。

分析：保留连字符时一律取消空格。对 `self-` / `driving` 这类复合词是对的，对悬挂连字符 `pre- and post-`、`T- and B-`、`intra- and inter-`（后一个词是连词 `and`、`or`、`to`、`und`）就错了：原文里这个空格是真实存在的，粘连后 `pre-and` 无法匹配 `pre` 与 `post` 的检索。

建议：下一行第一个词是连词（`and`、`or`、`to`、`vs`）时保留空格，并保留连字符。

置信度：高。

---

### [OCR2-14] P2 · A 边界 · `isTableRotated` 只识别一个旋转方向，另一方向的横置表走不进旋转路径

位置：`DetectionText.ts:114-129`（`isTableRotated`）与 `:131-190`（`prepareRotatedTable` 固定 `cropRotateRgb(..., 90)`）。

```ts
if (line.direction.y < -Math.abs(line.direction.x)) rotated++;
else normal++;
```

分析：只有书写方向向上（`direction.y < 0`，文字从下往上读）才算旋转。期刊横置表在奇数页与偶数页常常旋转方向相反，书写方向向下（`direction.y > 0`）的表被计入 `normal`，不旋转直接做 TATR。`docs/reports/2026-10-22-library-visual-review.md:85` 也记录过「先检测整页文字方向再旋转」的建议。`cropRotateRgb` 本身支持 `rotateCW` 参数，所以补 270° 不需要改原生代码。

建议：增加 `direction.y > |direction.x|` 的计数，旋转 270°（相应调整 `prepareRotatedTable` 的坐标变换和 `rotatedTableBox`）。

置信度：低。需要核对 docext 的 `direction` 符号约定，以及用一篇向下旋转的横置表 PDF 验证。

---

### [OCR2-15] P2 · D 第一原则 20（前提漂移）· 在线路径里「页内去重」退化成全文去重，丢失每张表各自的注释

位置：`PostProcessor.ts:179-216`（`removeDuplicateRegions`），入口 `:49-57`（`postProcessOnlineRegions`），与 `MarkdownToRegions.ts:80`（`pageNum = 1`）。

证据（已复现）：两张表各自后面接 `*P < 0.05 versus control.`，经 `markdownToRegions` 与 `postProcessOnlineRegions`（两张表本身因为过小被 `filterEmptyTables` 删除，不影响结论）后，第二条注释被删，只留一条。

分析：函数文档说「同一文本在页面其他位置不算重复」，前提是 `byPage` 按页分组。在线 OCR 的区域 `bbox` 为 `ZERO_BBOX`、`pageNum` 初值为 1，仅当 `annotateWithMetadata` 成功唯一匹配锚点时才改写页码，匹配失败的区域全留在第 1 页。此时 `samePlace` 对无框区域恒为 true，等价于全文逐字去重。每张表下重复的注释（`*P < 0.05`、`Data are mean ± SD.`、`Abbreviations: …`）本是各自表的证据，第二张以后会被删掉。更长的区域包含检查（`:229-232`）也会在全文范围内触发。

建议：对没有 bbox 的区域，只在相邻（在 `regions` 数组中相隔不超过几个区域）时才视为重复，或者仅对 `pageNum` 来源可信的区域去重。

置信度：中。取决于 MinerU、Paddle、GLM 的锚点匹配成功率（`OcrMetadataAnnotator.ts:21-39` 要求唯一匹配，失败率未知，需统计）。

---

### [OCR2-16] P3 · A 逻辑 · `computeModeFontSize` 的回退条件有误，且被命名为 median

位置：`BlockLabels.ts:164-186`，调用方 `LocalExtractor.ts:266`（变量名 `medianBodySize`）。

```ts
let bodySize = 10;
for (const [s, c] of freq) if (c >= threshold && s > bodySize) bodySize = s;
if (bodySize === 10 && !freq.has(10)) { /* 回退取众数 */ }
```

证据（已复现）：80 行 9pt、5 行 10pt、15 行 8pt，返回 10，而真实正文是 9pt（`threshold=15`，只有 9 和 8 达标，但都不大于 10；`freq.has(10)` 为真，所以不回退）。

分析：只要文档里有任意一行 10pt（摘要、图注、页码常见），回退到众数就会被跳过，返回的是种子值 10，不是正文字号。`detectFontLayoutLabel` 的标题阈值 `fontSize > body × 1.25`、`× 1.5`、`× 1.6` 随之错位。该路径只用于没有 PPV3 检测覆盖的块，影响面有限。种子值 10 没有注释依据，函数名与调用方变量名都写 median，实际不是。

建议：改为取 `count >= 15%` 的字号中的最大值，没有则取众数，种子用 `-Infinity` 而不是 10；变量改名为 `bodyFontSize`（教训 #51）。

置信度：高。

---

### [OCR2-17] P3 · A 逻辑 · `MAX_REGION_CHARS` 保护在逆序合并下基本失效

位置：`ParaSplit.ts:259`、`:284`，合并循环 `:469-483`。

证据（已复现）：60 个单行块（总长约 4700 字符，行末无句号）合并成 1 个 4736 字符的区域。

分析：`tryMergeTextBlocks(current, prev)` 把下方块并入上方块，只检查接收者 `block2.content.length >= 2000`。逆序遍历时，`current` 是已经合并过的大块，`prev` 是新的单行块，接收者永远很短。注释写的是「防止整页塌成一个区域」，实际没有起到作用。`ObjectProjection.ts:14` 另有 `MAX_REGION_CHARS = 3000` 的二次切分兜底，所以后果不严重。两处常量也不一致（2000 与 3000）。

建议：检查 `block1.content.length + block2.content.length`。或者直接删除此处守卫，只保留 ObjectProjection 的切分，避免同名异值的两个常量。

置信度：高。

---

### [OCR2-18] P3 · C 死代码与重复步骤

位置与证据：

- `PostProcessor.ts:155`：`/^(?:Header|Footer|Page-header|Page-footer)$/i.test(region.layoutLabel)`。区域的 `layoutLabel` 只可能来自 `ppv3ToLayoutLabel`（`Title`、`Section-header`、`Abstract`、`Formula`、`Text`、`Footnote`、`Caption`）、`detectFontLayoutLabel`、检测原始标签（`table`、`image`、`chart`）与在线路径的 `"Text"`、`"Table"`、`"Picture"`。全仓没有任何地方赋值这四个标签，该分支不可达。页眉页脚在 `EXCLUDE_LABELS` 阶段已经被剔除。
- `BlockLabels.ts:31`：`content: "Text"` 不可达，`content` 已在 `LayoutLabels.ts:12` 列为非证据标签，在 `LocalExtractor.ts:354` 被排除。
- `TextAssembler.ts:330-334`（`filterShortRegions`）与 `PostProcessor.ts:61-66`（`removeEmptyRegions`）条件完全相同，且在两条管线中都紧随其前或其后。名字「Short」与行为不符（教训 #51），且是并行副本（第一原则 5）。
- 仅文件内使用却导出：`removeWatermarks`、`assembleRegionText`、`endsMidValue`。
- `ParaSplit.ts:133`：`TEXT_LABELS.has(b.layoutLabel) ||` 在 `!GROUP_BREAKING_LABELS.has` 之前是冗余的。

建议：删除不可达分支与 `filterShortRegions`，并去掉不必要的 `export`。

置信度：高。

---

### [OCR2-19] P3 · D 第一原则 5 · 并行副本

位置与证据：

- `CJK_RE` 有三份且字符范围不同：`ParaSplit.ts:50`、`TextAssembler.ts:18`、`BlockLabels.ts:189`（第三份用 `一-鿿` 范围写法），`isCjkDominant` 在 `TextAssembler.ts:20` 与 `BlockLabels.ts:191` 各一份。都不含扩展 A 区（`\u3400-\u4dbf`），而 `Lib/Report/CalloutBoxes.ts:19` 的版本含扩展 A 区。
- `TableBandRepair.ts:42-51` 与 `:120-128`：`linesIn`、`numericIn`、`stacksNumbers` 两份逐字相同的闭包。
- `LocalExtractor.ts:756`：表标题正则的另一份副本（见 OCR2-11）。

建议：把 CJK 判定提到 `Lib/` 下的文本工具里统一；把 `stacksNumbers` 提成模块级函数。

置信度：高。

---

### [OCR2-20] P3 · D 浮点阈值缺少实测依据注释

位置与数值：

- `PostProcessor.ts:134-135`：页边带 `0.08` / `0.92`，`:151` 重复阈值 `max(3, ceil(pageCount × 0.15))`。
- `TableBandRepair.ts:54-61`：说明文字带的 `0.3`、`0.6`；`:292-301`：并排表拆分的 `5`、`2`、`0.65`、`0.2`。
- `TableStructure.ts:221`：跨度覆盖 `0.25`；`:521`、`DetectionText.ts:50`：行排序容差 `2`、`3`。
- `ReadingOrder.ts:21`：区域归属 `0.3`。
- `ParaSplit.ts:276`：`1.6`、`0.2`、`0.8`（这一处有部分背景说明，没有数据）。

分析：项目约定「并发数与超时默认值须有实测依据」；阈值同理，部分已在 `docs/reports/` 里有记录（如 `ParaSplit.ts:262-264` 引用 11-10 的修复），但上列位置没有指向任何评测。

建议：每个阈值旁用一句话注明来源（评测文档、样本数量）。查不到来源的，登记为「未验证」。

置信度：中（我没有逐个核对 `docs/` 是否另有记录）。

---

### [OCR2-21] P3 · C 规范 · 词典缺失时静默降级且不记录

位置：`TextAssembler.ts:165-181`（`getDictionary`）。

```ts
if (!existsSync(dictPath)) { dictionary = new Set(); return dictionary; }
```

分析：`english-words-10k.txt` 缺失时，Tier 1 词典判断整体跳过（`dict.size > 0` 为假），断词改为只靠文档内证据和前缀规则，质量悄悄下降。项目规范要求「每次降级必须 warn 记录原因」。打包产物缺文件（SEA、Windows 路径）时，运维无法发现。

建议：缺失时 `log.warn` 一次。

置信度：高。

---

### [OCR2-22] P3 · A 逻辑 · 表格单元格内多行文字用空格连接，不做 CJK 与断词处理

位置：`TableStructure.ts:520-523`。

```ts
const text = cell.lines.sort(...).map((l) => l.text).join(" ");
```

分析：表格区域的类型是 `table`，不会进入 `assembleAllRegionTexts`。单元格里折行的中文被拼成 `高效 液相色谱`，英文断词留成 `inflam- mation`。表格内容走 FTS 与嵌入，会受影响，尤其是中文分词不一致。此问题与 OCR2-02、OCR2-12 同源，只是出现在另一条路径。

建议：把 `TextAssembler` 里的行连接逻辑抽成可复用的纯函数，单元格也使用它。

置信度：中。

---

### [OCR2-23] P3 · A 逻辑 · 带容差的排序比较器不满足传递性

位置：`DetectionText.ts:48-52`（`matchTextLinesInBox`，容差 3），`TableStructure.ts:521`（容差 2）。

```ts
const dy = a.y - b.y;
if (Math.abs(dy) > 3) return dy;
return a.x - b.x;
```

分析：三行 a(y=0,x=50)、b(y=2.5,x=10)、c(y=5,x=0)：b 排在 a 前（同一行，按 x），c 排在 b 前，a 排在 c 前，形成环。JS 的排序对不一致比较器不抛错，但结果取决于输入顺序。上标、下标、带小字号的行常出现几点的 y 差，这些行的阅读顺序会不稳定。本条由代码推理得出，没有单独复现。

建议：先按行带（`y` 聚类）分组，再在行内按 `x` 排序，保证比较器是全序。

置信度：中。

---

### [OCR2-24] P3 · B 性能 · `parseCandidate` 在大表上超线性

位置：`TableStructure.ts:181-182`（`rowAt`、`columnAt` 为线性 `findIndex`）、`:332-361`（每行文字再对整个 `lines` 做 `some(... rowAt ...)`）、`:477-483`（每对文字再扫描整个 `lines`）。

证据（实测，合成表，10 列，每 3 行一个行组标签）：

| 行数 | 文字行数 | 耗时 |
| --- | --- | --- |
| 100 | 934 | 29 ms |
| 300 | 2800 | 195 ms |
| 600 | 5600 | 1308 ms |

每次翻倍约 6.7 倍，约为 n^2.7。每张表最多四个策略各跑一次。

分析：`docs/reports/2026-11-08-local-extraction-speedup-candidates.md` 的实测 `ocr:table_build` p90 是 14 ms，max 27 ms，所以对常规论文不是问题。长药物清单、附录里的 600 行表会占秒级，且在 OCR 线程里同步执行，影响取消响应和 `deadlineAt` 预算。

建议：每个文字行预先算好 `(row, column)` 并缓存，把 `lines.some(...)` 改为按行建索引。属于优化项，等有实际慢样本再做。

置信度：高（测量），影响面低。

---

### [OCR2-25] P3 · A 逻辑 · `filterEmptyTables` 对 HTML 表无效

位置：`TextAssembler.ts:314-321`。

```ts
const stripped = r.content.replace(/[|\-\s:]/g, "").trim();
return stripped.length > 5;
```

证据（已复现）：`<table><tr><td></td></tr></table>` 被保留（标签字符本身就超过 5 个）。

分析：在线 OCR（MinerU 等）输出的是 HTML 表，该过滤只对 Markdown 管道表起作用，空 HTML 表会进入入库。阈值 `> 5` 也没有依据，另一方面，合法的小表（例如 `| a | b |` / `| 1 | 2 |`，去掉结构字符后只有 4 个字符）会被删。

建议：先转成纯文本（`htmlToText`）再判断；阈值改为「没有任何非空单元格」。

置信度：高。

---

## 已检查未发现问题的方面

- `keepTightestHeaders`（`TableBandRepair.ts:101`）：#82 的表头去重。边界是垂直重叠超过较矮框 50%，行为与 `docs/reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md` §七一致，无零宽、空数组问题。
- `TextLineIndex`（`DetectionText.ts:16-41`）：前缀最大值加二分查找，复杂度正确，旋转行与零宽框不会越界。
- `findPpv3LabelForBlock`、`bboxOverlapRatio`：零面积框走 `areaA > 0` 守卫，不会产生 NaN。
- `ReadingOrder.orderByLayout`：零面积区域归属 0，不会出现 NaN；排序稳定，未分区域跟随前一个区域的顺序，行为与注释一致。
- `CaptionMatching` 的投票与按侧选择逻辑：自洽。仅标签正则有问题（OCR2-11）。
- `TableTitle.tableTitleLines`：只用水平行，续行条件完整，`slice(0, 8)` 是搜索窗口，不是截断已有内容，不违反 #41。
- `TableRunSplit`：`runFromChars` 对无墨迹字符返回 null，`splitAtColumnEdge` 的边界索引受 `k` 范围保护。
- `MarkdownToRegions`：未闭合 HTML 表有 400 行上限并 `warn`；`MATH_SPAN` 保护 TeX 反斜杠。
- `mergeContinuedTables` 的合并条件（相邻页、续标记、表头一致、宽度比较、表号冲突排除）足够保守，不会把相似表误合并。合并后的表在 `ObjectProjection.splitTableAtRows` 里会重复表头（#60 满足）。
- `LeadingText.ts`：注释说「不跑版面与表格模型」，但 `warmUpLocalExtraction()` 会加载并初始化两个 ONNX 模型。原因是 docext 的 `ensureInit()` 要求所有调用先 `init`，属于 API 限制，不是本文件的缺陷，只是首次元数据读取要承担模型加载延迟。
- 文件大小：本范围内最大是 `TableStructure.ts` 558 行，均小于 600 行。范围外提示：`LocalExtractor.ts` 829 行，超过 600 行的单文件上限。
- 位置：`MarkdownToRegions.ts` 被出版商全文路径（`Ingestion.ts:280`）共用，但文档没有约定它必须放在 `Providers/OCR/`。是否迁到 `Lib/` 属于风格层面的建议，未作为问题列出。
- 取消信号（第一原则 8）：本范围内全是同步纯函数，没有 `withRetry` 或 `Promise.allSettled`，不适用。
