# Fulltext 路径表格管线统一设计

> 日期：2026-05-06
> 状态：设计完成，待实施
> 前置依赖：无（独立于前端开发）

## 1. 问题定义

Fulltext 提取的三条路径（Defuddle / Patchright 浏览器 / Elsevier·Springer API）均未将表格内容路由到表格管线（`ObjectProjection.generateTableViews`），导致所有 fulltext 入库的论文不产生 `table_row` / `structure_summary` view，表格数据无法被逐行语义检索。

**严重程度分层**：
- **Defuddle 路径**：表格标记已保留（pipe table / raw `<table>` HTML），但 `convertToContentRegions` 硬编码 `type: "text"` 不解析
- **浏览器路径**：`EXTRACT_FN` 用 `.textContent` 碾碎表格结构
- **API 路径**：`extractElsevierSections` 只收集 `ce:para`、`extractJatsSections` 只收集 `p`——**表格被直接丢弃**，连碾碎后的文本都没有

**因果链**（从 cache hit rate 调查追溯至此）：
```
DR 成本 ¥7/次 → cache hit 40% → tool result 148K tokens → chunk 30K chars
  → HTML 无分割上限（已修：3000 chars）
  → 表格作为巨型 text chunk（为什么？）
    → convertToContentRegions 硬编码 type: "text"（为什么？）
      → 初始设计只为 OCR 路径设计表格管线
      → Defuddle 引入时未回溯补全
      → Fix 3 发现 gap 但 scope 缩窄 + 追踪丢失
```

**成功标准**：所有提取路径入库的论文，section 内含表格时产生 `type: "table"` 的 `ContentRegion`，下游生成 `table_row` + `structure_summary` + `lexical_text`（HTML 标签剥离）三种 view。

## 2. 调研发现

### 2.1 浏览器路径（`EXTRACT_FN`）

`HtmlExtractor.ts` 的 `EXTRACT_FN`（browser-side JS string）在 Phase 2 section 遍历中，用 `nx.textContent` 收集 heading 后的所有兄弟元素内容。`.textContent` 对 `<table>` 的输出是所有 cell 文本的无结构拼接（"Gene p-value TP53 0.001"），行列结构完全丢失。

**出版商表格 DOM 结构**：各出版商的表格普遍不是 heading 的直接兄弟，而是包在 wrapper div 里：
- Nature/Springer/BMC：`<div class="c-article-table-container"><table>...</table></div>`
- PMC：`<div class="table-wrap"><table>...</table></div>`
- MDPI：`<div class="article-table-wrap"><table>...</table></div>`
- ScienceDirect：`<div class="tables-container"><table>...</table></div>`
- PLOS：`<div class="table-wrap"><table>...</table></div>`

因此检测逻辑需要 `nx.querySelector("table")` fallback（先检查 `nx.tagName === "TABLE"`，再检查子元素）。

**边界情况**：
- **Nested layout tables**（Wiley/T&F）：外层 `<table>` 是布局，内层才是数据表。需要取最深层含 `<th>` 的表格
- **colspan/rowspan**：pipe table 无法表达，输出 `outerHTML` 由下游 `parseHtmlTable` 处理
- **ar5iv `<figure class="ltx_table">`**：可能与 figure 提取双重计数，需跳过已捕获的 figure 元素
- **PMC table footnotes**：`<div class="table-wrap-foot">` 需要额外捕获

### 2.2 API 路径（Elsevier / JATS XML）

**Elsevier XML 表格结构**（ce: namespace）：
```
ce:section
  ce:section-title
  ce:para[]          ← 当前收集
  ce:table           ← 当前忽略（直接丢弃）
    ce:label
    ce:caption → ce:simple-para
    ce:tgroup (@cols)
      ce:thead → ce:row → ce:entry
      ce:tbody → ce:row → ce:entry
```

**JATS XML 表格结构**（Springer/PMC）：
```
sec
  title
  p[]               ← 当前收集
  table-wrap         ← 当前忽略（直接丢弃）
    label
    caption → title
    table
      thead → tr → th
      tbody → tr → td
```

两者的 section 提取函数（`extractElsevierSections` / `extractJatsSections`）只收集段落元素，表格元素是同级兄弟但被完全跳过。

**fast-xml-parser 配置注意**：`isArray` 正则需扩展以包含 `ce:row|ce:entry|tr|td|th|table-wrap`，避免单行表格被解析为对象而非数组。

### 2.3 Defuddle 路径

Defuddle 使用 Turndown 引擎，对 HTML 表格有三种处理：

| 表格类型 | Defuddle 输出 |
|---------|-------------|
| 简单矩形数据表 | GFM pipe table `\| col \| col \|` |
| colspan/rowspan 复杂表格 | raw `<table>...</table>` HTML（`cleanupTableHTML` 保留结构属性） |
| Layout / 单列表格 | 纯文本（正确行为） |
| arXiv 公式表格 | LaTeX math 定界符 |

当前 `parseMarkdownSections()` 对表格完全不感知——pipe table 行和 `<table>` HTML 块都作为 section text 的一部分存储。

### 2.4 下游统一解析入口

`MarkdownToRegions.ts` 已有成熟的双格式表格检测：
- **MD pipe table**：`line.startsWith("|")` → 收集到 `currentTable[]` → flush 为 `type: "table"` region
- **HTML table**：`line.includes("<table")` → 收集到 `currentHtmlTable[]` → 等 `</table>` 后 flush 为 `type: "table"` region（附带 `caption: currentHeading`）

`ObjectProjection.generateTableViews()` 对 `type: "table"` 的 region 生成三种 view：
- `lexical_text`：HTML 标签剥离后的文本（FTS5 不索引 `<td>`/`<tr>`）
- `structure_summary`：caption + 前 200 字符摘要
- `table_row`：每行数据附带表头（`"header_row | data_row"` 格式），用于逐行语义检索

## 3. 设计讨论过程

### 3.1 上游输出格式

**选项 A**：上游全部转 MD pipe table。问题：colspan/rowspan 无法用 pipe table 表达。

**选项 B**：简单表格转 MD pipe table，复杂表格保留 raw HTML。

**结论**：选 B。Defuddle 对复杂表格输出 raw HTML 是合理的设计——pipe table 规范不支持合并单元格。下游 `markdownToRegions` 已有双格式检测，不增加额外工作。浏览器路径对 colspan/rowspan 表格也输出 `outerHTML`。API 路径对含 span 属性的 entry/td 同样保留 HTML。

### 3.2 下游解析入口

**选项 A**：在 `convertToContentRegions` 里加表格检测（扫描 section.text 找 `|...|` 和 `<table>` 边界 → 拆分成 text + table 混合 regions）。

**选项 B**：Defuddle 路径用 `markdownToRegions` 替代 `parseMarkdownSections` + `convertToContentRegions`。浏览器/API 路径仍走 `convertToContentRegions`。

**选项 C**：三条路径全部走 `markdownToRegions`。

**结论**：选 C。

用户指出："上次 OCR/fulltext 管线分叉已经坑了三次（Fix 3 丢失、chunk size 不一致、表格类型不识别），不该再制造第二套。"

方案 C 的 round-trip 成本（API 路径 XML → 结构化 → Markdown → regions）可忽略（纯字符串拼接 <1ms），但收益显著：一条路径维护、复用已验证的检测逻辑、符合教训 #5（复用已有能力，不复制一份改）。

**类型桥接方案**：`ingestFromFullText` 增加分支——如果上游提供了 `ContentRegion[]` 则直接使用，跳过 `convertToContentRegions()`。API 路径的 figures / references 独立提取，不受影响。

### 3.3 浏览器路径表格转换位置

**选项 A**：在 `EXTRACT_FN`（浏览器端）就地转 MD pipe table。

**选项 B**：`EXTRACT_FN` 返回 `outerHTML`，服务端用 linkedom 转换。

**结论**：选 A。减少一次 HTML 传输 + 解析。`EXTRACT_FN` 已经是纯 JS 字符串，加一个 `tableToMarkdown` helper 不复杂。对 colspan/rowspan 表格不转换，保留 `outerHTML`。

## 4. 设计方案

### 4.1 架构总览

```
修复前：
  Defuddle → parseMarkdownSections → ExtractedFullText → convertToContentRegions → all type:"text"
  Browser  → EXTRACT_FN (.textContent) → ExtractedFullText → convertToContentRegions → all type:"text"
  API      → extractSections (只收 para) → ExtractedFullText → convertToContentRegions → all type:"text"

修复后：
  Defuddle → markdown 字符串 → markdownToRegions → ContentRegion[] (text+table+image)
  Browser  → EXTRACT_FN (table→MD) → markdown 字符串 → markdownToRegions → ContentRegion[]
  API      → extractSections (收 para+table→MD) → markdown 字符串 → markdownToRegions → ContentRegion[]
           ↓
       projectRegions → table 走 generateTableViews（table_row + structure_summary）
```

### 4.2 上游修改

#### 4.2.1 浏览器路径 (`HtmlExtractor.ts`)

`EXTRACT_FN` 的 Phase 2 while 循环修改：

```javascript
while (nx && !nx.matches("h2, h3")) {
  var tbl = (nx.tagName === "TABLE") ? nx : nx.querySelector("table");
  if (tbl) {
    // colspan/rowspan → outerHTML; 简单表格 → pipe table
    var hasSpan = tbl.querySelector("[colspan], [rowspan]");
    if (hasSpan) {
      txt += "\n\n" + tbl.outerHTML + "\n\n";
    } else {
      txt += "\n\n" + tableToMarkdown(tbl) + "\n\n";
    }
  } else {
    if (nx.textContent) txt += nx.textContent + " ";
  }
  nx = nx.nextElementSibling;
}
```

`tableToMarkdown` helper（纯 JS，定义在 EXTRACT_FN 内部）：
- 遍历 `tbl.querySelectorAll("tr")`
- 每行的 `th`/`td` 提取 `.textContent`，cell 内 `|` 转义为 `\|`
- 第一行后插入 `| --- | --- |` separator

**返回值格式变更**：`sections[].text` 从纯文本变为"段落 + pipe table + 可能的 raw HTML table"混合 Markdown 字符串。

#### 4.2.2 API 路径 (`ApiExtractor.ts`)

**双 parser 策略**——同一份 XML 解析两次，保留元素文档顺序：

```typescript
// 现有 parser 不动（metadata / figures / references / section heading）
const parser = new XMLParser({ ignoreAttributes: false, ... });

// 新增 order-aware parser（只给 section body 用）
const orderParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  processEntities: false,
});
```

- **默认 parser**：title、abstract、figures、references、section heading 的提取——**全部现有代码不动**（`textOf`、`xmlGet`、`findNested`、`findAllNested`、`asArray`、`extractElsevierFigures`、`extractJatsFigures`、`extractJatsReferences` 零改动）
- **orderParser**：只用于 section body 内容。`preserveOrder: true` 输出嵌套数组格式，children 按文档顺序排列，同名 tag 不合并。遍历 children array 按顺序输出 para（`textOf`）和 table（转 MD pipe table），保留原文阅读顺序

**改动范围**：
- `parseElsevierContent` / `parseSpringerContent`：各加一行 `orderParser.parse(xml)`，将 order-aware root 传给 section 提取函数
- `extractElsevierSections`：~30 行重写 section body 提取（从 `asArray(obj["ce:para"])` 改为遍历 children array，按 tag name 分派 para/table）
- `extractJatsSections`：同上 ~30 行
- 其余函数：**零改动**

**`isArray` 扩展**（默认 parser，line 46）——只需覆盖新增的 table 相关 tag，用于 `textOf` 读取表格单元格时正确处理：
```typescript
isArray: (_name, jpath) =>
  /\.(ce:section|ce:para|ce:simple-para|ce:figure|ce:link|sec|p|fig|graphic|ref|ce:row|ce:entry|ce:table|tr|td|th|table-wrap)$/.test(jpath),
```

**新增 helper**：
- `elsevierTableToMarkdown(ceTable)` — 遍历 `ce:tgroup → ce:thead/ce:tbody → ce:row → ce:entry`
- `jatsTableToMarkdown(tableWrap)` — 遍历 `table → thead/tbody → tr → th/td`
- 两者都检测 colspan/rowspan，有则输出 raw HTML（用 `textOf` 重建简化 HTML），无则输出 pipe table
- `textOfPO(node)` — order-aware parser 格式的文本提取 helper（从 `#text` 节点收集文本）

#### 4.2.3 Defuddle 路径 (`HtmlContentExtractor.ts`)

**无上游修改**——Defuddle 已正确输出 pipe table / raw HTML。

### 4.3 下游修改

#### 4.3.1 `FullTextExtractor.ts` — 返回 markdown 字符串

Layer 1+2（Defuddle）已有 `httpContent.markdown`，直接传递。

Layer 3+4（浏览器）：`EXTRACT_FN` 的 section text 现在是混合 Markdown，拼接为完整 markdown 字符串：
```typescript
const markdown = data.sections
  .map(s => `## ${s.heading}\n\n${s.text}`)
  .join("\n\n");
```

API 路径同理：section text 已含 pipe table，拼接为 markdown。

在 `FullTextExtractor.tryExtractFullText` 的返回值中附带 markdown 字符串。

#### 4.3.2 `Ingestion.ts` — 双路径支持

`ingestFromFullText` 增加分支：

```typescript
// 优先用 markdown → markdownToRegions（表格感知）
const regions = content.markdown
  ? markdownToRegions(content.markdown, new Map())
  : convertToContentRegions(content);  // 降级路径（兜底）
const projected = projectRegions(regions, metadata?.title ?? content.title);
```

#### 4.3.3 `MarkdownToRegions.ts` — 小修

`flushTable()` 当前设 `caption: null`（pipe table 不附带 heading）。改为传入 `currentHeading`，与 `flushHtmlTable()` 行为一致。

#### 4.3.4 `convertToContentRegions` — 保留但不再是主路径

不删除，作为 `markdown` 字段缺失时的 fallback。未来可标记 deprecated。

### 4.4 `ExtractedFullText` 类型扩展

```typescript
export interface ExtractedFullText {
  // ... existing fields ...
  /** Raw Markdown (from Defuddle or reconstructed from sections). When present, ingestion uses markdownToRegions instead of convertToContentRegions. */
  markdown?: string;
}
```

## 5. 实施路线图

### Phase 1：上游修复（~200 行）

| 步骤 | 文件 | 改动 | 验证 |
|------|------|------|------|
| 1a | `HtmlExtractor.ts` | `EXTRACT_FN` 加 `tableToMarkdown` helper + while 循环表格检测 | 用 PMC/Nature 论文测试，确认 section.text 含 pipe table |
| 1b | `ApiExtractor.ts` | `isArray` 扩展 + `extractElsevierSections` 收集 `ce:table` + `extractJatsSections` 收集 `table-wrap` + 两个 tableToMarkdown helper | 用已有 API key 测试 Elsevier/Springer 论文 |
| 1c | `FullTextExtractor.ts` | 浏览器/API 路径拼接 markdown 字符串，附带到返回值 | 确认三条路径都返回 markdown |

### Phase 2：下游统一（~50 行）

| 步骤 | 文件 | 改动 | 验证 |
|------|------|------|------|
| 2a | `types.ts` | `ExtractedFullText` 加 `markdown?: string` | 类型检查 |
| 2b | `Ingestion.ts` | `ingestFromFullText` 加 markdown 分支 | tsc |
| 2c | `MarkdownToRegions.ts` | `flushTable` 传入 `currentHeading` | 确认 pipe table region 有 caption |

### Phase 3：验证（~0 行代码）

| 步骤 | 验证内容 |
|------|---------|
| 3a | 新入库论文：确认含表格的 section 产生 `table_row` + `structure_summary` view |
| 3b | 对比：同一篇论文 OCR 入库 vs fulltext 入库的 view 数量和类型 |
| 3c | 存量数据：reindex 后确认旧 chunk 更新 |

## 6. 开放问题

> 2026-05-06 验证结果已标注。

### 6.1 存量 chunk 清洗
**独立于本方案，另行处理。** 现有 fulltext 入库的论文需要重新入库才能产生 table view。现有 `reindex` 命令只做 re-embedding（换模型用），不重新运行 extraction/projection。`projection_version` 机制待设计（CLAUDE.md 单独追踪）。本方案只保证新入库论文自动受益。

### 6.2 ar5iv 双重计数
**验证结果：风险有限。** Phase 2（section walk）在 Phase 3（figure extraction）之前运行，两者都不移除 DOM 元素。但 Phase 3 有 `if (!img) continue` 保护——纯 HTML 表格的 `<figure class="ltx_table">` 没有 `<img>` 就会被跳过。只有同时含 `<img>` + `<table>` 的 figure 才可能双重计数。**修法**：在 while 循环里加 `nx.matches("figure")` 跳过 figure 元素。

### 6.3 PMC table footnotes
**决策（2026-05-06）**：实施时一并处理。浏览器路径在 `tableToMarkdown` 后追加 `nx.querySelector(".table-wrap-foot")?.textContent`。API 路径（JATS）从 `table-wrap-foot → fn` 提取 footnote 文本追加到表格末尾。改动量极小（各加 2-3 行）。

### 6.4 Nested layout tables（Wiley/T&F）
**验证结果：无现有处理。** Wiley/T&F selector 文件无 nested table 相关代码。**修法**：`tableToMarkdown` 里检测 `tbl.querySelector("table")`（嵌套），有则取最内层含 `<th>` 的表格；或用 `:scope > thead > tr, :scope > tbody > tr` 限制只取直接子行。

### 6.5 API 路径元素顺序
**验证结果：确认是问题。** fast-xml-parser 按 tag name 分组——同一 `ce:section` 里的 `ce:para` 和 `ce:table` 被放入不同数组，**原始文档顺序丢失**。

**决策（2026-05-06）**：采用**双 parser 方案**。用户认为表格在 section 段落末尾（而非原文位置）对阅读体验影响不可接受。新增 `orderParser`（`preserveOrder: true`）专门处理 section body，现有 parser 和所有非 section 提取代码不动。详见 §4.2.2

## 7. 信息来源

**代码库：**
- `src/Providers/FullText/HtmlExtractor.ts` — EXTRACT_FN browser-side JS
- `src/Providers/FullText/ApiExtractor.ts` — Elsevier/Springer XML parsing
- `src/Providers/FullText/HtmlContentExtractor.ts` — Defuddle integration
- `src/Providers/FullText/types.ts` — ExtractedFullText type + convertToContentRegions
- `src/Providers/OCR/MarkdownToRegions.ts` — table detection (OCR path)
- `src/Lib/ObjectProjection.ts` — generateTableViews (table_row + structure_summary)
- `src/Services/Ingestion/Ingestion.ts` — ingestFromFullText

**Defuddle 源码：**
- `node_modules/defuddle/dist/markdown.js` — Turndown table rule（三分支：layout → prose / colspan → raw HTML / simple → pipe table）
- [GitHub - kepano/defuddle](https://github.com/kepano/defuddle)

**出版商表格 DOM 结构：**
- 13 个 selector 文件（`src/Providers/FullText/selectors/`）中的 publisher-specific 表格 wrapper class

**项目历史：**
- `docs/plans/2026-04-18-chunk-quality-redesign.md` — Fix 3 首次发现 gap
- `docs/research/2026-04-30-cache-hit-rate-investigation.md` — 因果链起点
- 对话 session `bd2d34fd`(04-29)、`4bc6715a`(04-18)、`edabe3bd`(04-30) — 三次发现同一 gap
