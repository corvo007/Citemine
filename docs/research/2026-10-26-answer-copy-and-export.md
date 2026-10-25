# 答案复制与导出（PDF / Word）调研简报

> 日期：2026-10-26
> 状态：调研完成；讨论已收口，结论与设计见 `../plans/2026-10-26-answer-copy-and-export.md`（只做 Word，不做 PDF；参考文献单独导出 RIS / BibTeX；复制双写；不加复制图片按钮）
> 研究类型：Directional，附带验证「浏览器打印视图」这一方案
> 方法：3 个维度并行调研（竞品 / 剪贴板 / 文件生成），每个推荐都做一次对抗搜索，来源质量按 High / Medium / Low 标注

## 1. 背景

用户 10-25 提出两点：**复制要复制 Markdown**；**另做导出 PDF**。理由是复制带不了图片，PDF 由我们渲染好，就是"答案 + 参考文献块"。

当前代码：

- 快搜答案和追问的复制走 `features/search/export.ts` 的 `buildAnswerExport`。它保留答案的 Markdown，把 `[ctx-…]` 换成按首次出现编号的 `[n]`，末尾附带编号的参考文献列表。参考文献标题那一行不是 Markdown 标题，DOI 也不是链接。
- DR「复制报告」复制的是原始报告 Markdown，包括 Mermaid 代码块。
- 前端没有任何打印样式。
- Mermaid 图在前端用 `mermaid.render` 懒加载渲染，颜色跟随页面主题（`MermaidFigure.tsx`）。图里开了 `htmlLabels: true`，因此会输出 `foreignObject`。
- 体量参考：一篇实际的 DR 报告（BNCT）约 3.7 万字，含 2 张 Mermaid 图、91 条参考文献。

## 2. 历史回溯

- 2026-04-14 社媒痛点调研：用户在导出上的诉求是 **Word + Zotero 兼容性**，强度为中（`2026-04-14-social-media-pain-point-research.md`）。
- 2026-07-23 DR 信息架构：「导出报告是否包含 Research provenance」被用户**搁置待议**（`../plans/2026-07-23-dr-report-information-architecture-and-provenance.md` §5.3）。
- 在此之前没有关于复制格式或 PDF 导出的讨论与结论。

## 3. 硬约束与被挑战的假设

**硬约束**：

- 技术栈 Node.js + React（Vite）
- 零 Python
- SEA 单文件分发，离线可用
- 不引入无头 Chromium（playwright 已于 10-20 至 10-23 移除）
- 答案以中文为主
- DR 报告含 Mermaid 图和表格
- Electron 仍是搁置状态，所以目前没有 `printToPDF`

**被挑战的假设**：

1. **「浏览器打印视图就够了」（上一轮由我提出）**
   - 支持的一面：在约束内，它是唯一零成本、文字为矢量、能正确处理中文的 PDF 路径（见 §6）。
   - 反对的一面：主流竞品都是一键下载（见 §4）。
   - 结论：**部分成立**，需要用户在交互上拍板。
2. **「复制 = Markdown」（用户提出）**
   - 只写 Markdown，粘进 Word 会出现 `**`、`|` 等符号（见 §5）。
   - claude.ai 的做法是同时写 Markdown（`text/plain`）和 HTML（`text/html`），由目标应用自己挑。
   - 结论：**需要细化**。保留 Markdown，再加一份 HTML。
3. **「图片只能靠 PDF」（用户提出）**
   - DOCX 同样能嵌图，而且用户的痛点本来就是 Word。
   - 单张图可以单独「复制为 PNG」。
   - 整段复制时 HTML 里的 `data:` 图片在 Word 里能否显示，目前证据有冲突。
   - 结论：**部分推翻**。

## 4. 维度一：竞品的复制与导出做法

**推荐**：导出做成一键操作，至少提供 Word，最好同时提供 PDF；内容是"报告正文 + 编号参考文献"；复制时引用必须完整带上。[Medium]

**对抗检查**：

- ChatGPT DR 的 PDF 导出有零星失败报告：2026-04，一位 zh-CN 用户遇到 `Failed to export document`。
- 有说法称超长报告会被截断。
- Perplexity 的 PDF 超过约 90 页会丢内容（HN 帖子）。
- 以上都是低质量来源，但提醒了一点：**3 万字以上的长报告要专门测导出**。

| 产品 | 复制 | 导出格式 | 交互 | 导出内容（已证实部分） |
|---|---|---|---|---|
| ChatGPT Deep Research | 不明 | Markdown / Word / PDF | 一键（服务端生成） | 表格、图片、可点击引用、sources |
| ChatGPT 普通回答 | 版本间来回变：Markdown 或 rich text | 无单条导出；Canvas 支持 PDF / MD / DOCX | — | — |
| Perplexity | Markdown：正文 `[n]` + 末尾 URL 列表 | PDF / Markdown / DOCX | 一键 | 单条还是整个 thread、含不含 sources，说法冲突 |
| Claude（新版 Docs artifact） | Markdown（对话）；剪贴板同时写 HTML（见 §5） | Word / PDF / Markdown / Google Docs | 一键 | 只导出 artifact，不含对话 |
| Claude（旧版 artifact） | — | 原始 MD 下载 + Print as PDF | **走浏览器打印** | 宽表格被压缩或截断，可能把界面控件也印进去 |
| Gemini Deep Research | Copy Contents（粘贴效果差） | Export to Docs（无原生 PDF） | 一键 | 正文 + 上标编号 + Works cited，表格保留 |
| Elicit | — | 报告 PDF / Word；来源 RIS / BIB；表格 CSV / XLSX | 一键 | 报告 + 底部 references；supporting quotes 不明 |
| Consensus / Undermind / SciSpace | — | 论文列表 CSV / RIS / BibTeX | 一键 | 题录 |

关键来源：

- ChatGPT DR FAQ（Markdown / Word / PDF）：https://help.openai.com/en/articles/10500283-deep-research-faq [Medium]
- ChatGPT DR PDF 导出（2025-05-12）：https://alternativeto.net/news/2025/5/chatgpt-introduces-pdf-export-for-research-reports-with-full-formatting 、https://allthings.how/download-chatgpt-deep-research-reports-as-pdfs/ [High]
- Perplexity Export（PDF / Markdown / DOCX）：https://www.perplexity.ai/help-center/en/articles/10354769-what-is-a-thread [High]
- Claude artifact 导出：https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them [Medium]
- Claude 旧版打印的问题：https://www.freecodecamp.org/news/export-a-claude-conversation-as-pdf-complete-guide/ [Medium]
- Gemini Share & export：https://support.google.com/gemini/answer/15719111 [Medium]
- Elicit 导出：https://support.elicit.com/en/articles/1153857 [Medium]
- 复制时引用丢失、变成 `【9†source】`：https://community.openai.com/t/sources-urls-dont-show-up-when-copying-the-answer-from-chatgpt/932730 [Low]
- 2026-10 ChatGPT 复制格式回归：https://community.openai.com/t/chatgpts-copy-paste-is-broken-again-why-isnt-this-being-fixed/1404250 [Medium]

**设计含义**：竞品被骂得最多的是**复制时引用丢失**，其次是 Markdown 符号进了 Word。导出的主流是一键生成 Word 或 PDF，内容为报告加参考文献。参考文献另外导出成 RIS / BibTeX，正好对应「Zotero 兼容」这个诉求。

## 5. 维度二：剪贴板放 Markdown 还是富文本

**推荐**：一次复制写一个 `ClipboardItem`，里面同时放两份：

- `text/plain`：Markdown 原文。
- `text/html`：从同一份 Markdown AST 渲染出的精简语义 HTML，不拿页面 DOM，因为 DOM 里带着 chip、按钮、class。

整段复制时**不放** `image/png`。每张 Mermaid 图另设「复制图片（PNG）」按钮，只写 `image/png`。[Medium]

**对抗检查**：

- Safari 要求写剪贴板的调用离用户点击不能超过约 1 秒，正确写法是把 `Promise` 传给 `ClipboardItem`，但有人反映这样写也并非总能成功。
- Chromium 写入的 SVG 是 UTF-16 编码，Word 不收，所以图一律转 PNG。
- 整段 HTML 里用 `data:` 嵌入的图，在 Word 里能不能显示，证据互相矛盾 [Low]。
- Gmail 和经典 Outlook 的收件人基本看不到 `data:` 图 [Medium]。
- 剪贴板里同时有图片和文字时，不少应用会贴成一张图（Discord、Office 系应用）[Medium]。微信是否如此未验证。

主要发现：

- `ClipboardItem` 加 `clipboard.write()` 已是 Baseline 2024（Chrome 76 / Safari 13.1 / Firefox 127）。规范要求必须支持 `text/plain`、`text/html`、`image/png` 三种类型。来源：https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API 、https://w3c.github.io/clipboard-apis/ [High]
- 只在 secure context 可用。`localhost` 和 `127.0.0.0/8` 算安全上下文，但从局域网 IP 以 http 访问不算（对应 Docker 远程后端的场景），这时要回退到 `copy` 事件加 `clipboardData.setData`，回退方式不能写图片。来源：https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts [High / 局域网部分为推断]
- **2026-10-26 实测（一次快照，Medium）**：
  - claude.ai 复制按钮写入 `text/plain`（Markdown 原文）和 `text/html`（精简语义 HTML，不带 class 和 style）两份。
  - ChatGPT 写入 `text/html`（约 37 KB 的渲染 DOM，带 MathML）和 `text/plain`（Markdown，约 4 KB）两份。
- 各目标应用的行为：

  | 目标应用 | 行为 | 来源质量 |
  |---|---|---|
  | Word | 默认保留源格式，所以会取 HTML；粘贴纯文本 Markdown 时符号原样出现 | [Medium] |
  | Google Docs | 要手动开启 "Paste from Markdown" | [High] |
  | Typora | 粘贴时把 HTML 转成 Markdown；Shift 粘贴得到 Markdown 源码。它自己复制时也同时写 HTML 和纯文本，正是本方案的范式 | [Medium] |
  | Obsidian | 打开 Auto convert HTML 后，粘贴的 HTML 转成 Markdown，但会有损失 | [Medium] |
  | 飞书 / Notion | 粘贴 Markdown 时自动转换；飞书的转换关不掉 | [Medium] |
  | 微信 | 只取纯文本 | [Low] |

  来源：https://support.typora.io/Copy-and-Paste/ 、https://workspaceupdates.googleblog.com/2024/07/import-and-export-markdown-in-google-docs.html 、https://www.larksuite.com/hc/en-US/articles/235421657742-use-markdown-in-docs
- Mermaid 图转成 SVG 贴进 Office 会变形，转成 PNG 可用。Redmine 在 2026-10 把 Mermaid 的复制改成了 PNG；Joplin 的 Copy as HTML 插件默认也是 SVG 转 PNG。来源：https://www.redmine.org/issues/44605 、https://joplinapp.org/plugins/plugin/com.bwat47.copyashtml/ [Medium]
- 参考文献不能写成 `[1]: …`。按 CommonMark，这种写法会被当成链接引用定义，在 Markdown 工具里整行消失。现在的 `1. …` 列表写法是对的。[规范知识，未单独查证]

**设计含义**：用户要的 Markdown 保留，放在 `text/plain`；再补一份 `text/html`。这样 Word、WPS、Google Docs、邮件拿到的是排好格式的内容，Markdown 类工具要么自己转换，要么 Shift 粘贴拿原文。图片不要指望跟着整段一起复制。

## 6. 维度三：导出文件怎么生成

**推荐（待讨论）**：

- 做一个「导出视图」：语义化 HTML 加打印样式，作为唯一的内容来源。
- **PDF** 走 `window.print()`，弹出系统对话框，用户选「存储为 PDF」。将来上 Electron 后改用 `printToPDF`，即可一键。
- **Word** 用浏览器端的 `docx` 9.14 加 `docx/html`，把同一份 HTML 一键生成 .docx。
- Mermaid 在导出时用根级 `htmlLabels: false` 重新渲染一份，同时得到 SVG 和 PNG。[Medium]

**对抗检查**：

- `@page` 的页眉页脚边距框（margin box）只有 Chromium 131+ 支持，Firefox 和 Safari 只能用浏览器自带的页眉页脚 [High]。
- 浏览器自带的页眉页脚会把 `127.0.0.1` 的地址和日期印上去，只能在对话框里手动关掉 [Medium]。
- `window.print()` 不返回结果，无法知道用户是保存还是取消 [High]。
- Safari 打印时表头是否每页重复，证据旧且互相矛盾 [Low]。
- `docx/html` 才发布两周，不读 flex/grid 布局，图片宽度默认上限 601px；旧版 Word 和 Pages 需要 PNG 兜底；Word 遇到缺失字体时用相近字体替换 [Medium]。
- Mermaid 转 canvas 的 taint 问题，两维度证据冲突：
  - 剪贴板维度：只有 WebKit 会把画过 `foreignObject` 的 canvas 标为 tainted [Medium]。
  - 文件生成维度：Edge 154 上用 blob URL 也会 tainted，改用 data URL 不会 [Medium，本地实测]。
  - 关掉 `htmlLabels` 后两种情况都能避开，所以不影响设计。

方案对比（细节见附表来源）：

| 方案 | 矢量文字 | 中文与新增体积 | 表格 / 分页 | Mermaid | 交互 | 是否符合约束 |
|---|---|---|---|---|---|---|
| **A 打印视图 + print CSS** | ✅（实测） | 系统字体子集嵌入，**0 字节**（实测 2 页 158 KB） | `break-inside`、表头重复（Safari 存疑） | 原生 | 系统对话框 | ✅ |
| A + Paged.js | ✅ | 同上 | 跨浏览器支持页眉和页码 | 原生 | 同上 | ⚠️ npm 版本停在 2023 年，约 6 MB |
| html2pdf.js | ❌ 位图 | — | 近似分页 | 位图 | 一键 | ❌ 文字不可选 |
| pdfmake | ✅ | 需带 CJK TTF，每个字重约 8 MB；WOFF 格式会慢 5 倍到分钟级 | 好 | 不支持 `foreignObject` | 一键 | ⚠️ 字体体积大，且是第二套排版管线 |
| @react-pdf | ✅ | 同上，另有中文不换行的 bug 未修 | 无表格组件 | 只支持其自带图形元素 | 一键 | ❌ |
| typst.ts（WASM） | ✅ | 需自带字体，woff2 不可用 | 优秀 | SVG | 一键 | ❌ WASM 28 MB 加字体，还要写 MD 到 Typst 的转换 |
| Typst CLI / Pandoc（Node 端） | ✅ | 系统字体或引擎提供 | 优秀 | 好 | 一键 | ❌ 每平台 26–45 MB，SEA 里要释放到磁盘 |
| Electron `printToPDF`（将来） | ✅ | 0 字节 | 同 A | 同 A | **一键** | 将来可直接复用 A 的视图 |
| **`docx` + `docx/html`** | Word 文本 | 用 `eastAsia` 字体名，不嵌入，**0 字节** | 表头重复、合并单元格 | SVG 加 PNG 兜底 | **一键** | ✅（gzip 约 420 KB，可懒加载） |

关键来源：

- `@page` 支持情况：https://github.com/mdn/browser-compat-data/blob/main/css/at-rules/page.json 、https://developer.chrome.com/blog/print-margins [High]
- `window.print()`：https://developer.mozilla.org/en-US/docs/Web/API/Window/print [High]
- Chromium 分页实现：https://developer.chrome.com/docs/chromium/renderingng-fragmentation [Medium]
- html2pdf 输出为位图：https://github.com/eKoopmans/html2pdf.js [High]
- pdfkit 子集化：https://github.com/foliojs/pdfkit/blob/master/lib/font/embedded.js [High]
- WOFF 格式的 CJK 字体变慢：https://github.com/bpampuch/pdfmake/issues/2641 、https://github.com/diegomura/react-pdf/issues/3231 [Medium]
- react-pdf 中文换行：https://github.com/diegomura/react-pdf/issues/2917 [Medium]
- Noto CJK 字体体积：https://github.com/notofonts/noto-cjk [High]
- typst.ts 体积：unpkg 实测 [High]
- SEA 对外部资源的限制：https://nodejs.org/api/single-executable-applications.html [High]
- Electron printToPDF：https://www.electronjs.org/docs/latest/api/web-contents [Medium]
- docx/html：https://github.com/dolanmiu/docx/blob/master/docs/usage/html.md [High]
- docx 图片：https://github.com/dolanmiu/docx/blob/master/docs/usage/images.md [Medium]
- Office 云字体：https://support.microsoft.com/en-US/Office/fonts/cloud-fonts-in-office [Medium]
- Mermaid htmlLabels 配置：https://mermaid.js.org/config/schema-docs/config.html [Medium]

**设计含义**：在约束内，PDF 想同时满足"一键"和"零体积"，目前做不到。可选的路有三条：

- 接受打印对话框；
- 带上 8 MB 以上的字体，另建第二套排版；
- 等 Electron 的 `printToPDF`。

Word 是唯一既能一键、又不带字体的格式，而且和 PDF 共用同一份 HTML。

## 7. 跨维度校验

- 三个维度都指向同一个"语义化导出 HTML"中间产物：复制用的 `text/html`、PDF 打印视图、`docx/html` 的输入都是它，Markdown（`text/plain`）则来自同一份 AST。没有矛盾，并且符合第一原则 #5（复用已有能力，不复制一份）。
- 主要冲突在交互上：竞品主流是一键 PDF，而约束内的 PDF 要过对话框。这个取舍交给用户。
- 图片：整段复制带不了图（Word 能否显示 `data:` 图证据不足），这条与用户原本的判断一致；导出（PDF 和 Word）可以带图。

## 8. 证据台账（关键结论）

| 结论 | 来源与类型 | 读取日期 | 实际支持了什么 | 反证 | 适用性 | 质量 | 何时复核 |
|---|---|---|---|---|---|---|---|
| 主流竞品一键导出 Word / PDF，含参考文献 | OpenAI DR FAQ、Perplexity 帮助、Elicit 帮助（官方） | 2026-10-26 | 有哪些格式、入口一键 | Claude 旧版走打印；Gemini 无 PDF | 定义了用户预期 | Medium | 竞品改版时 |
| 打印视图 PDF 为矢量文字，CJK 零体积 | 本地 Edge 154 实测 + MDN / BCD | 2026-10-26 | 文字可提取，2 页 158 KB | Safari / Firefox 未测 | 本地 Web 分发 | Medium | 测完 Safari 后 |
| 页眉页脚边距框只有 Chromium 支持 | BCD + Chrome blog（官方） | 2026-10-26 | 支持矩阵 | 无 | 自定义页码只在 Chromium 有 | High | Safari / Firefox 发版时 |
| 一键 PDF 需带 CJK 字体（每字重约 8 MB） | noto-cjk 仓库 + pdfkit 源码 | 2026-10-26 | 字体体积、子集化 | 无 | 前端包体积 | High | — |
| `docx/html` 读 print 样式，支持表格、脚注、SVG | docx 官方文档 + release | 2026-10-26 | 能力与限制 | 发布仅两周 | Word 导出 | High | 实现前小样验证 |
| 复制双写 `text/plain` + `text/html` 是先例做法 | claude.ai / ChatGPT 实测 + MDN + Typora 文档 | 2026-10-26 | 两家都双写 | ChatGPT 复制行为曾回归 | 复制按钮 | Medium | — |
| Word 能显示 HTML 中 `data:` 的图片 | GitHub issue、撤回的 WebKit 报告 | 2026-10-26 | 证据冲突 | 邮件端不显示 | 整段复制带图 | Low | 需本地实测 |

## 9. 需要实测才能回答的问题

调研本身回答不了，留到实现前做小样实测：

1. 打印视图在 Safari、Firefox 下的效果：表头是否重复、CJK 字体、Mermaid 标签。
2. `docx/html` 生成的文件在 Word（Win / Mac）、WPS 里打开：中文字体回退、SVG 和 PNG 兜底、表格边框。
3. 复制的 `text/html` 粘贴到 Word、WPS、飞书、Notion、微信的实际效果，以及整段 HTML 里的 `data:` PNG 能否显示。
4. Mermaid 关掉 `htmlLabels` 后，中文标签的换行效果。

## 10. 调研过程说明

- 剪贴板维度在用户的 Chrome 里打开了 claude.ai 和 ChatGPT，把 `navigator.clipboard.write` 替换成拦截函数后点击复制，只观察写入了哪些格式，**没有写入系统剪贴板**，事后关闭了标签页。
- 文件生成维度用本机的 headless Edge 跑了 3 个小实验，临时文件放在 `/tmp/research-export/`，没有改动项目文件。
