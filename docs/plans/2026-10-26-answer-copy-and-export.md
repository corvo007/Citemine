# 答案复制、Word 导出与参考文献导出 设计文档

> 日期：2026-10-26
> 状态：三个阶段均已完成（10-26）；进展与实测见 §8
> 研究类型：Directional（附带验证「浏览器打印视图」）
> 调研简报：`../research/2026-10-26-answer-copy-and-export.md`（完整发现、证据台账、来源）
> 前置依赖：结果页追问（`2026-10-25-follow-up-questions.md`）

## 1. 问题定义

快搜答案、追问回答和 DR 报告复制或导出到 CiteMine 之外时，格式要保持完好，图和参考文献要带上；参考文献还要能导入 Zotero。

现状：

- 复制只放了一份 Markdown，粘进 Word 会出现 `**` 和 `|`。
- 没有任何文件导出。
- 参考文献无法进 Zotero。

成功标准：

- 复制到 Word、WPS、飞书、Notion、Obsidian 时格式可用。
- 一键得到 Word 文件，内容包括问题、答案、追问、图和编号参考文献，3.7 万字级别的 DR 报告也能导出。
- 一键得到 RIS 或 BibTeX，能被 Zotero 导入。

**硬约束**：

- 技术栈：Node.js + React（Vite）
- 零 Python 依赖
- SEA 单文件分发
- 离线可用
- 不引入无头 Chromium
- 答案以中文为主
- DR 报告含 Mermaid 图和表格
- Electron 打包仍搁置（当时如此；同日稍后转为进行中，见 `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`。本文结论不变：PDF 已从需求中去掉，桌面壳的 `printToPDF` 不用来恢复它）

**被挑战的假设**：

- **「复制 = Markdown」**：只放 Markdown 会在 Word 里露出符号。改为在剪贴板里同时放 Markdown 和 HTML 两份。
- **「图片只能靠 PDF」**：Word 同样能带图，而且用户在导出上的诉求本来就是 Word。
- **「浏览器打印视图就够了」（agent 提出）**：这是零成本做矢量 PDF 的办法，但要经过打印对话框；竞品主流是一键下载。最终连 PDF 本身也不做了，见 §3.3。

## 2. 调研发现

### 2.1 竞品的复制与导出

**推荐**：导出一键完成，提供 Word，内容为正文加编号参考文献；复制时引用必须完整带上。[Medium]

**对抗检查**：

- ChatGPT DR 的 PDF 导出有零星失败报告。
- Perplexity 的 PDF 超过约 90 页会丢内容。
- 来源都是低质量的，但说明超长内容要专门测。

**关键发现**：

- ChatGPT Deep Research 可导出 Markdown / Word / PDF，一键在服务端生成。[High/Medium]
- Perplexity 每条答案都有 Export，支持 PDF / Markdown / DOCX。[High]
- Elicit 报告可导出 PDF / Word，来源可导出 RIS / BIB。[Medium]
- Claude 新版 Docs 可导出 Word / PDF / Markdown / Google Docs；旧版 artifact 走浏览器打印，被吐槽宽表格被压缩。[Medium]
- Gemini 只能 Export to Docs。[Medium]
- 竞品最常被骂的是复制时引用丢失（`【9†source】`、只剩编号）和 Markdown 符号进了 Word。[Low/Medium]
- Consensus、Undermind、SciSpace 的论文列表可导出 RIS / BibTeX，供文献管理器使用。[High/Low]

**设计含义**：Word 加参考文献是标配；导出参考文献为 RIS / BibTeX 对应「Zotero 兼容」这一用户痛点。

### 2.2 剪贴板

**推荐**：一次复制写一个 `ClipboardItem`，内含两份：

- `text/plain`：Markdown 原文。
- `text/html`：由同一份 Markdown 渲染的语义 HTML，不直接拿页面 DOM。

[Medium]

**对抗检查**：

- 整段 HTML 里 `data:` 图片在 Word 能否显示，证据互相冲突。[Low]
- 邮件收件人基本看不到 `data:` 图片。[Medium]
- 剪贴板同时有图有文时，不少应用会贴成一张图。[Medium]
- 从局域网 IP 以 http 访问时 `navigator.clipboard` 不存在，需要回退方案。[High]

**关键发现**：

- `ClipboardItem` 是 Baseline 2024，规范要求必须支持 `text/plain`、`text/html`、`image/png`。[High]
- 2026-10-26 实测：claude.ai 正是双写 Markdown 与精简 HTML；ChatGPT 双写渲染后的 DOM 与 Markdown。[Medium]
- Word 默认保留源格式，因此会取 HTML。[Medium]
- Typora 自身也是双写，Shift 粘贴取源码。[Medium]
- 飞书、Notion 粘贴 Markdown 时自动转换。[Medium]
- 参考文献不能写成 `[1]: …`：CommonMark 会把它当作链接定义，导致整行消失。

### 2.3 导出文件的生成

**推荐（被采纳的部分）**：用浏览器端的 `docx`（9.14）配合 `docx/html` 一键生成 .docx。

- 不嵌入字体，用 `eastAsia` 指定中文字体名，新增 0 字节。
- 包体 gzip 约 420 KB，可懒加载。
- 读 print 样式，支持表格、表头重复、脚注、SVG。

[High]

**对抗检查**：

- `docx/html` 刚发布两周。
- 不读 flex/grid 布局。
- 图片宽度默认上限 601 px。
- 旧版 Word 和 Pages 需要 PNG 兜底。
- Word 遇到缺失字体会用相近字体替换，云字体需要 M365 订阅并联网。

[Medium]

**被放弃的方向（理由见 §3）**：

| 方向 | 放弃理由 |
|---|---|
| 浏览器打印视图 PDF | 零体积，文字矢量（实测），但要过对话框 |
| pdfmake / jsPDF 一键 PDF | 要带 8 MB 以上 CJK 字体，还要维护第二套排版 |
| html2pdf | 输出位图 |
| typst.ts / Typst CLI / Pandoc | 体积 28–61 MB，或需在 SEA 中释放二进制 |

**Mermaid**：前端 `MermaidFigure.tsx` 开了 `htmlLabels: true`，生成的 SVG 带 `foreignObject`，转 PNG 时有 canvas 污染风险。

- 剪贴板一维的调研认为只有 WebKit 有此问题。
- 文件生成一维在 Edge 154 实测：blob URL 也会污染，data URL 不会。
- 两边证据不一致，但导出时用根级 `htmlLabels: false` 重新渲染即可同时避开。

## 3. 设计讨论过程

### 3.1 起点：用户要「复制 Markdown + 导出 PDF」

2026-10-25，用户在审视答案操作按钮时提出：

> 「复制要复制markdown 然后另外做一个导出pdf功能（因为复制无法复制图片，导出pdf就我们直接给他渲染好，就答案+参考文献块那样子） 如果有不清楚的可以再讨论」

agent 当时给出的方案是浏览器打印视图，并列了 4 个开放问题：

1. 是否包含追问；
2. 是否附被引原文；
3. DR 是否附试验卡片和图；
4. 能否接受打印对话框。

用户没有直接拍板，而是要求先调研再讨论：

> 「讨论之前先用 ddd 这个skill调研一下」

这里指的是 research-driven-design。它随后从 Windows 盘复制到 Mac，并与 Codex 版合并。

### 3.2 调研推翻了两个假设，保留了一个取舍

盲探阶段就发现，主流竞品的导出都是一键的，而且 Word 几乎是标配。历史回溯里的痛点调研也显示，用户在导出上的诉求是 **Word + Zotero 兼容**，而不只是 PDF。

三个维度并行调研后，主要冲突落在交互上。竞品是一键 PDF，但在我们的约束下：

- 零成本、矢量文字、中文正确的 PDF 只有打印对话框一条路；
- 一键 PDF 要么带上 8 MB 以上的字体并建第二套排版，要么等 Electron。

同时，Word 是唯一既能一键、又不用带字体的格式，还能和 PDF 共用同一份导出 HTML。agent 据此建议「一键 Word + 打印视图 PDF」。

复制方面，调研把用户的「复制 = Markdown」细化为双写：Markdown 原文仍然保留在 `text/plain` 里，`text/html` 用来满足 Word、WPS 和邮件。整段复制时图片不可靠，agent 建议给每张 Mermaid 图单独加「复制图片（PNG）」按钮。

### 3.3 「Word 比 PDF 更简单？」：转折点

用户问：

> 「所以导出word比pdf更简单是吗」

agent 把「简单」拆成两面：

- **对用户**：Word 一键下载，PDF 打印要多两三步。
- **对开发**：打印视图 PDF 只要一套打印样式，最省事；Word 要引入库、把图转成 PNG、在 Word 和 WPS 里实测。

两者都不简单的是「一键 PDF」。

**用户洞察**：

> 「那就word 想要pdf的自己编辑好之后用word去导出」

这一句让 PDF 整个从需求里消失了。Word 本身就能导出 PDF，用户在 Word 里改完再导，得到的 PDF 还更符合他们自己的需要。于是打印视图、打印样式、`window.print()` 的种种限制（Safari 表头重复存疑、浏览器页眉页脚、页码只有 Chromium 支持）全都不需要处理。代价只有一个：要 PDF 的用户多一步。

### 3.4 参考文献导出：单独做，放在参考文献列表处

> 「然后一键导出参考文献为 RIS / BibTeX，对应「Zotero 兼容」这个诉求 这个 单独做 可以在参考文献列表那里做」

agent 补充了范围和位置，用户确认：

- **范围**：只导论文，即答案和追问里实际引用过的那些，按 DOI 去重，与 Word 参考文献表是同一批。试验、标签、数据库记录跳过，并提示跳过了几条。
- **位置**：快搜放在右侧证据面板标题栏；DR 放在报告「参考文献」节的标题处。

前端证据只有标题、作者、年份、期刊、DOI，所以由后端用 works 表的完整题录（卷、期、页码、PMID）来生成。

### 3.5 不加「复制图片」按钮

agent 的提议被否决：

> 「没必要单独加这个按钮 没有复制上自己手动复制一下好了」

整段复制不保证带上图，用户自己会处理。导出的 Word 里一定有图。

### 3.6 导出范围：要追问，不要原文和检索过程

- 追问是否一起导出：

  > 「要」

- 被引原文段落、DR 检索过程（provenance）：

  > 「两个都不要 后面觉得确有必要再加」

DR 的 provenance 是 2026-07-23 搁置的问题，这次对导出给出了「暂不包含」的结论。

### 3.7 收口：三处细节由 agent 提议、用户确认

用户对下面三处回答「好」：

- **复制格式**：双写 Markdown 与 HTML。
- **导出按钮**：每个运行页一个「导出 Word」，放在顶部问题栏的「新搜索 / 新研究」旁边。因为导出的是整段对话，每条答案下的「复制」保持不变。
- **导出内容**：
  - 快搜：问题 → 答案 → 各轮追问 → 一份合并的参考文献表，全文统一按 `[1][2]` 编号，DOI 做成链接。
  - DR：报告正文（Mermaid 转成图片）→ 追问；沿用报告自带的参考文献表，追问新增的段落接在表后。试验 / FDA 卡片不放，因为它们已经在参考文献里了。

## 4. 设计方案

### 4.1 一份内容，三种输出

```
运行数据（答案 / 报告 + 追问 + 证据或 DR 参考文献）
        │  buildCitedDocument()（快搜） / buildReportDocument()（DR）
        ▼
ExportDocument { title, meta, sections[], referencesPreamble, references[] }   ← 引用已统一编号为 [n]
        ├── toMarkdown()      → 剪贴板 text/plain      （单条答案的复制也走这里）
        ├── markdownToHtml()  → 剪贴板 text/html；也是 Word 的输入
        └── toDocx()      → .docx（docx/html，Mermaid 先转 PNG）
后端：POST /api/papers/citations { paperIds, format: "ris" | "bibtex" } → 文本文件
```

- **代码位置**：`frontend/src/Features/Export/`。原 `features/search/export.ts` 已删除，`buildAnswerExport` 由 `buildCitedDocument` / `toMarkdown` 取代，不留两套实现。
- **编号规则**：
  - 快搜：所有 section（答案和各轮追问）共用一套编号，按首次出现排序；`[ctx-…]` 和 `[E#]` 都映射成 `[n]`。
  - DR：报告的 `[n]` 保持不变；追问里的段落引用沿用页面上的线程编号（接在参考文献最大号之后），并追加到参考文献表末尾。
- **参考文献条目**：`作者（前三位 + et al.）. (年份). 标题. 期刊. https://doi.org/…`。
  - 标题用 `## 参考文献`；每条写成以 `[n]` 开头的独立段落，不用有序列表（有序列表从第一项重新编号，而 DR 追问段落的号是 92、106 这样接在报告之后的），也不用 `[1]:` 语法（会被当成链接定义吞掉）。
  - DR 报告自带的参考文献表原样保留，但每行拆成独立段落（报告里是单换行分隔，Markdown 会并成一段），`DOI: 10.…` 改成 doi.org 链接，与生成的条目一致。
  - HTML 和 Word 中 DOI 是链接。

### 4.2 复制（所有「复制」按钮）

- 用 `navigator.clipboard.write([new ClipboardItem({ "text/plain", "text/html" })])` 写入，并在点击处理函数里同步调用（照顾 Safari 的用户手势要求）。
- 当 `navigator.clipboard` 不存在时（非安全上下文，如局域网 IP），回退到 `copy` 事件的 `clipboardData.setData` 双写。
- 不写 `image/png`。Mermaid 在 HTML 里保留成代码块。
- HTML 由 unified 生成：`remark-parse` + `remark-gfm` + `remark-rehype` + `rehype-stringify`。`unified`、`remark-parse`、`remark-rehype` 目前只是 react-markdown 的传递依赖，使用时要在 `package.json` 里显式声明；`rehype-stringify` 需要新增。
  - 表格加 `border="1"` 和内联 collapse 样式。
  - 引用写成纯文本 `[n]`。

### 4.3 导出 Word

- **按钮**：顶部问题栏，运行进行中时禁用，追问进行中时也禁用。
- **文件名**：`问题前 40 字-日期.docx`。
- **加载方式**：`docx` 懒加载（`import("docx")`），不进首屏包。
- **Mermaid 处理**：
  - 导出时用根级 `htmlLabels: false`、浅色主题重新渲染一份 SVG；
  - 通过 data URL 转成 2x PNG（同时避开 blob URL 和 `foreignObject` 的 canvas 污染）；
  - 在 HTML 里以 `<img>` 放进 `figure`。
- **文档样式**：
  - 正文 `ascii/hAnsi` = Calibri，`eastAsia` = 微软雅黑（Word 缺字体时自动替换）；
  - 标题用 Heading 1–3；
  - 表头每页重复；
  - 图片宽度不超过版心。
- **页首**：标题（问题），一行元信息（CiteMine · 日期 · 模式与范围 / 或 Deep Research），然后是正文。

### 4.4 导出 RIS / BibTeX

- **后端**：新增 `POST /api/papers/citations`，body 为 `{ paperIds: string[], format: "ris" | "bibtex" }`，返回带文件名的文本。
  - 格式化是纯函数，放在 `src/Lib/CitationFormats.ts`。
  - 数据来自 works 表：title、authors、year、journal、volume、issue、pages、doi、pmid、arxivId。
  - 文献类型按 `paperType` 映射：RIS 为 `JOUR`、`BOOK`、`CHAP` 等，BibTeX 为 `@article`、`@misc` 等。
  - BibTeX key 取 `第一作者姓 + 年份 + 标题首词`，重名时加后缀。
- **前端**：一个小下拉按钮「导出参考文献 ▾ RIS / BibTeX」。
  - 快搜：放在证据面板标题栏。导出的论文 = 答案和各轮追问里引用过的 `paperId`，去重。
  - DR：放在报告「参考文献」节的标题处（由 Markdown 的 h2 渲染识别该节）。导出的论文 = 报告参考文献中 kind 为 paper 的条目，加上追问引用的论文。
  - 试验、标签、数据库记录跳过，用 toast 提示跳过的数量。
- **以后（用户 10-26）**：导出 RIS / BibTeX 或许可以和已有的 Zotero 集成联动（直接写入 Zotero 而不是下载文件再导入），后面再做；追踪在 `2026-10-23-zotero-integration-followup.md`。

## 5. 实施路线图

| 阶段 | 范围 | 规模估计 | 验证 |
|---|---|---|---|
| 1 复制双写 | `Features/Export` 的模型和 Markdown/HTML 渲染；所有复制按钮改用双写；`## 参考文献` 标题与 DOI 链接；迁移 `buildAnswerExport` | 约 200 行，新增 `rehype-stringify`，显式声明 unified 三件套 | 手动粘贴到 Word（Mac）、WPS、飞书、Notion、Obsidian、微信，各一次 |
| 2 导出 Word | 顶部「导出 Word」；`toDocx`；Mermaid 转 PNG；快搜和 DR 的导出内容（含追问） | 约 300–400 行，新增 `docx`（懒加载） | 在 Word（Mac）和 WPS 打开：一条快搜加 2 轮追问；BNCT DR 报告（3.7 万字、2 张图、91 篇文献） |
| 3 参考文献导出 | `Lib/CitationFormats.ts`、`/api/papers/citations`、两处下拉按钮 | 约 250 行 | 导入 Mac 上的 Zotero 10：条数一致，作者、期刊、卷期页、DOI 正确；BibTeX 用 Zotero / BBT 解析 |

每个阶段单独提交并在浏览器中实测。阶段 2 先用一个小样验证 `docx/html` 对我们的 HTML 是否可用（见 §6）。

## 6. 开放问题

1. `docx/html` 刚发布两周，对我们的 HTML（长表格、中文、`<img>` data URL）是否稳定，只能在阶段 2 的小样中验证。不行就改为自己写 mdast → `docx` 的转换，内容模型不受影响。
2. 剪贴板里的 HTML 粘进 WPS 和微信后的实际效果，只能靠阶段 1 的手动粘贴矩阵确认。效果差时只影响粘贴质量，不影响方案。

## 7. 信息来源

完整的来源列表、来源质量标注和证据台账见 `../research/2026-10-26-answer-copy-and-export.md` §4–§8。此处只列决定性来源。

**竞品/产品**

- https://help.openai.com/en/articles/10500283-deep-research-faq
- https://alternativeto.net/news/2025/5/chatgpt-introduces-pdf-export-for-research-reports-with-full-formatting
- https://www.perplexity.ai/help-center/en/articles/10354769-what-is-a-thread
- https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them
- https://support.elicit.com/en/articles/1153857
- https://support.google.com/gemini/answer/15719111

**技术文档**

- https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API
- https://w3c.github.io/clipboard-apis/
- https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts
- https://support.typora.io/Copy-and-Paste/
- https://github.com/dolanmiu/docx/blob/master/docs/usage/html.md
- https://github.com/dolanmiu/docx/blob/master/docs/usage/images.md
- https://mermaid.js.org/config/schema-docs/config.html
- https://github.com/notofonts/noto-cjk
- https://developer.chrome.com/blog/print-margins

**代码库**

- `frontend/src/Pages/Search/Export.ts`
- `frontend/src/Components/MermaidFigure.tsx`（`htmlLabels: true`）
- `src/DB/Schema.ts`（works：volume / issue / pages / pmid）
- 实测：BNCT DR 报告 3.7 万字、2 张 Mermaid 图、91 条参考文献

**用户领域知识**

- 2026-04-14 痛点调研中的「Word + Zotero 兼容性」
- 本次讨论中用户的决定（§3 引用原话）

## 8. 实施进展

### 阶段 1 复制双写（2026-10-26 完成）

- `frontend/src/Features/Export/`：`Document.ts`（内容模型与两种编号）、`Render.ts`（Markdown 与 HTML）、`Clipboard.ts`（双写与非安全上下文回退）；单元测试 `Document.test.ts`。
- 快搜答案、快搜追问、DR 报告、DR 追问四处「复制」都改为双写。DR 追问单独复制时沿用页面编号（报告 `[n]` 加段落号），并列出它引用的报告条目和段落；以前它从 [1] 重新编号，会和报告的号撞车。
- 浏览器实测（拦截 `navigator.clipboard.write`，不动真实剪贴板）：快搜答案写入 text/plain 与 text/html，`## 参考文献` 加 `[n]` 段落，HTML 表格带边框、DOI 是链接；BNCT DR 报告 91 条参考文献在 HTML 中是 91 个段落（修复前全挤在一段）。顺带修了条目里的双句号（`et al..`）。
- 真实粘贴矩阵（Word / WPS / 飞书 / Notion / Obsidian / 微信）：用户 11-17 确认已做完。各应用的具体效果没有记入文档。

### 阶段 2 导出 Word（2026-10-26 完成）

- `Features/Export/Word.ts`（`docx` + `docx/html`，`docx` 懒加载）、`Figures.ts`（每张 Mermaid 图以 neutral 主题、SVG 文本标签重画，2 倍 PNG）、`Download.ts`（文件名与下载）、`WordExportButton.tsx`；快搜按钮在 `Pages/Search/RunHeader.tsx`，DR 在 `DrPage` 问题栏，内容由 `Pages/Dr/Export.ts` 组装。
- 在 Mac 上的 Word 中打开实看（computer use，用户 10-26 要求），按看到的问题改：
  - **标题**：DR 的问题是一整段写作要求，整段当 H1 占了六行。现在问题不超过 80 字且单行时作标题；更长时取第一句作标题，完整问题以引用块放在元信息下。
  - **字体**：先用微软雅黑，标题行距过松、和正文不一致；不指定字体时 docx 的主题没有东亚字体，Word 回落到 Times New Roman 和宋体。最终按用户要求「不要等线 就要宋体」「英文也要 tnr」：中文宋体（SimSun），西文 Times New Roman，标题继承并加粗。
  - **表格**：单元格继承了正文段后距，每行底部空一截；改为段距只给正文段落（docx/html 的 stylesheet），单元格紧凑。
  - **同一论文多次列出**：快搜按段落编号，一篇论文的两个段落占两个号；DR 追问的段落同理（一篇综述占了 [141][145][151]）。现在导出与复制都按论文编号：快搜同一论文一个号，相邻重复合并；DR 追问段落若来自报告已引的论文就用报告的号。报告自身参考文献表里同一 DOI 出现两次（如 Henriksson 2008）是 DR 写作端的问题，导出照原样保留。
  - **期刊名里的星号**：「Oncology*Biology*Physics」被当成 Markdown 斜体，生成的条目现在转义 Markdown 字符。
  - 图注、表注、表头行重复、DOI 链接、追问小节（`追问：…` 为二级标题、其内标题降一级）均已核对。
- 结果：BNCT DR 报告 22 页（两张图、6 张表、追问 3 轮）；快搜一条加 3 轮追问 8 页、51 条参考文献。
- 已知：Chrome 对同一标签页的连续自动下载会拦截并在地址栏询问（我用脚本点击时遇到，真实点击在新标签页正常下载）。
- 以后：为每个快搜与 DR 生成一个标题（用户 10-26，见 CLAUDE.md 前端开发待做），有了以后导出标题直接用它。→ 已做，见下文「运行标题」。

### 运行标题与 DR 报告标题栏（2026-10-26 完成）

- **用户要求**（10-26）：生成标题；DR 主报告把导出和复制放在标题旁边；快搜和 DR 追问保持不变。此前（阶段 2）标题取问题，DR 长需求取第一句，Word 导出与侧栏历史都难看、难找。
- **生成**：`POST /api/queries` 新建的快搜与 DR，在后台任务里与主流程并行调用 planner 角色模型（快搜角色默认关思考）由问题写标题（`src/Services/Query/QueryTitle.ts`，提示词要求：像综述 / 报告那样命名主题，去掉「请撰写综述」「用中文」「包含比较表」这类交付要求；用回答的语言；中文约 20 字、英文不超过 12 词、句首大写；不回答问题）。`src/Lib/RunTitle.ts` 去掉 Markdown、「标题：」标签、包裹的引号与句末标点，超过 100 字符视为不是标题。存入 `queries.title`，发 `title` 事件 `{ queryId, title }`，重连时从库回放；`GET /api/queries` 与 `GET /api/queries/:id` 带 `title`。
- **不拖住运行**：标题限时 30 s；运行先失败时立即结束（标题来了照样存库），运行先完成时等标题。生成失败只记 warn，界面回落到问题（`titleFromQuestion`，即阶段 2 的取第一句规则）。快搜「重新生成」保留已有标题，没有标题的旧运行这时补上。
- **前端**：侧栏历史显示标题、悬停显示完整标题，标题到达时刷新列表；快搜与 DR 顶栏折叠时也显示标题、悬停显示完整标题，展开后显示原问题（10-27 用户修正，见下文）。快搜与 DR 的 Word 导出以标题作 H1、元信息下引用完整问题、文件名用标题；参考文献导出的文件名同样用标题。DR 报告页顶部加标题（`Pages/Dr/ReportView.tsx`，28 px，高于报告自己的 `## Abstract` 等 24 px 二级标题），「复制报告」「导出 Word」从报告底部与顶部问题栏移到标题右侧；复制的内容以 `# 标题` 开头，与页面一致。快搜与 DR 追问的按钮不变。
- **验证**：库里 40 个不同问题（中英文、快搜与 DR）试跑，40 个都给出标题，每个 0.6–1.1 s。工作区后端连 APFS 克隆出的数据副本（不碰 `data/`）：新建快搜的 `title` 事件在第一批证据之前到达，列表、详情、重连回放都带标题；界面上新开一次快搜 1.5 s 后侧栏换成标题；BNCT DR 报告标题栏的复制以 `# 硼中子俘获治疗硼递送体系的发展路径与展望` 开头，Word 里依次是标题、元信息、完整问题、报告，文件名为标题；快搜 Word 同样以标题开头。前端 73 个测试、两端 typecheck、lint 通过。
- **存量**：已有运行没有标题，界面按问题显示。`npx tsx scripts/name-queries.ts [--dry-run] [--limit N]` 按新运行的同一方法补；需守护进程用新版本启动过一次（启动时加 `title` 列）。在数据副本上补了 8 条核对过。
- 顺带修的（与标题无关，测试时发现）：OpenAlex 现在把 `search` 参数里的 `?` `*` 当通配符并对默认检索返回 400，规划器的问句改写都以问号结尾，这一路每次重试后失败。`src/Providers/Search/OpenAlex.ts` 去掉这两个字符；同一问句修复后返回结果。

### 顶栏与 DR 库名同步（2026-10-27）

- **用户修正**：侧栏和折叠顶栏都使用生成标题，悬停显示完整标题；展开顶栏后显示完整原问题。快搜与 DR 共用 `RunHeader`，两处均传入 store 的 `title`；标题尚未生成或失败时回落到问题。
- **根因**：`RunHeader` 未接入标题；侧栏的 tooltip 仍用 `query.question`。此外 DR 建了自己的论文集，却没有将实际 ID 写回 `queries.library_id`，因此侧栏标签显示守护进程此前选中的库。
- **库名**：标题存库后用该运行的 `dr_library_created` 事件定位实际论文集，复用 `renameLibrary` 改为 `DR: 标题`。标题早于建库时，建库流程读取已存标题；续跑保留 checkpoint 的库 ID，并恢复查询关联。库名同步失败会单独记录 warn，标题仍正常发送。
- **影响**：改显示名保持库 ID、论文标签和 checkpoint 不变，入库、检索、续跑按 ID 继续。DR 查询关联自己的入库论文集，检索范围保持全库；前端在标题到达时重读库名。
- **验证**：原前端全量 94 项通过，新增快搜标题到达及展开/折叠回归通过；两端类型检查、lint 和前端生产构建通过。SQLite 一致性副本验证标题先到/后到、同库续跑、用户库不被误改、旧查询关联修复与论文标签保留；真实 planner 生成标题并发出 SSE，论文集同步采用该标题。
- **当前运行**：仅修复 Safari 所开的 `q-1793069247638-7t29dy`，将查询关联恢复为实际论文集 `lib-0566c8cb6745` 并采用其已生成标题。其他旧运行不批量回填。正在进行的 DR 无需重启即可使用正确名称；新运行的自动同步需守护进程加载新构建，待本次运行结束后重启。

### 阶段 3 导出 RIS / BibTeX（2026-10-26 完成）

- 后端：`src/Lib/CitationFormats.ts`（纯函数）、`POST /api/papers/citations`（`src/Routes/Citations.ts`，复用 `batchGetPaperMetadata`，返回 `{content, count, missing}`）。前端：`Features/Export/CitationExportMenu.tsx`，快搜在证据面板标题栏，DR 在报告参考文献标题旁（`Markdown` 新增 `headingAction`）；导出的论文 = 引用过的论文按 paperId 去重，试验 / 标签 / 数据库记录跳过并提示条数。
- **验证方式**：不往用户的 Zotero 库里写条目，而是经 Debug Bridge 让 Zotero 10.0.6 自己的导入器解析我们的文件（`translate({ libraryID: false })`，只解析不保存），逐字段与 works 表对照。库内分层抽 40 篇（PubMed 式作者、团体作者、姓氏前缀、会议论文、预印本、无 DOI、页码区间、带转义 HTML 的标题），再加两次真实导出（快搜 39 篇 RIS、BNCT DR 102 篇 BibTeX，跳过 2 条试验）。
- 实测后修的问题：
  - 作者统一写成「姓, 名」：没有逗号时参考文献管理器把最后一个词当姓，PubMed 式「Barth RF」会被拆反；团体作者（「SURMOUNT-OSA Investigators」）整体当姓，姓氏前缀（van、de）归入姓。
  - 会议论文的会议名 RIS 用 `C3`（Zotero 读 `T2` 时丢掉）。
  - RIS 没有一个 Zotero 会读成 PMID 的字段（`AN` 进「档案位置」，`N1` 变成子笔记，`C2` 被丢），只靠 DOI / 链接；BibTeX 的 `pmid` 进 Zotero 的 Extra。
  - 标题里的转义 HTML（库内 12/2119 篇，如 `&lt;i&gt;in vivo&lt;/i&gt;`、`&lt;sup&gt;2&lt;/sup&gt;`）：RIS 解码后去标签，BibTeX 转成 `\textit` / `\textsubscript` / `\textsuperscript`（标签不成对时退回纯文本）。
  - BibTeX 里裸的 `<` `>` 在 TeX 默认字体中印成 ¡ ¿，改为 `\textless{}` / `\textgreater{}`。
  - 一篇的页码字段带换行，会打断 RIS 的单行字段；所有 RIS 字段收成一行。
  - PubMed 标题末尾的句号去掉（参考文献管理器自己导入时也会去）。
- 结果：40 篇抽样 RIS 全部字段一致；BibTeX 剩余差异都是 Better BibTeX 的导入行为：标题与会议名转句首大写（Zotero 推荐的存法，`{{…}}` 也挡不住）、期刊缩写展开、`\textsubscript` 还原成下标字符。菜单里 RIS 标给 Zotero / EndNote / Mendeley，BibTeX 标给 LaTeX。
- 发现（未改，已记入 CLAUDE.md）：标题里的转义 HTML 是入库端的问题，应用内和 Word 导出里也原样显示，应在入库时解码并回填存量。10-31 已在入库端修复并备好回填脚本，见 `2026-10-25-follow-up-questions.md`「标题转义 HTML 入库修复」；此后库内标题不再带标签，上面 BibTeX 的 `\textit` 转换只对冻结快照起作用。

