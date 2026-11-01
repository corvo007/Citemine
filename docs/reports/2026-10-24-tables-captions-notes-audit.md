# 表格、表题、表注、图注提取清查（所有支持的来源）

日期：2026-10-24。用户要求：把支持的每个出版商（网页、JATS、API）的表格、图注、表注的提取情况和位置都清查一下；同日另提出：Elsevier `figures[]` 的图注顺序要修（图注是文字，顺序重要），有替代文字的应进索引。本文是清查结果与已做修复，接续 `2026-10-23-fulltext-path-audit.md`。

## 结论

- **位置错误比缺失更普遍，且都是静默的。** PMC 网页每个图表的标签是一个标题（`obj_head`），在 Markdown 里另起一节：图注只剩标题、不进正文，图后的段落被归到"Figure N"名下（96 个保存页面 246 处）。Elsevier API 的表格和图注全部附在最后一节之后，被归到"Disclosures""Data Analysis"之类的节名下（同节 0/4）。JATS `floats-group` 的图表全部堆在文末一节。三处都已修。
- **漏提集中在几种页面写法。** Frontiers 图注 0/10（整个图在灯箱按钮里，被 Defuddle 当按钮删掉）；OUP、Theranostics 表题不附着（"Table 1"与表题分成两段）；Spandidos 表格在隐藏的灯箱副本里；Dovepress 表格只有图片，缩略图布局表被当成 14 个无表题"表格"；JATS 附录和 back 区图表不读（220 份缓存 JATS 中 15 份有附录）；一个 `table-wrap` 有多个 `<table>` 时只取第一个（12 个）。均已修。
- **公式被当表格。** PMC 网页把行间公式排成单行表格，保存页面 86 张"表格"里 57 张是公式；arXiv（LaTeXML）同理，一篇 39 张"表格"里 35 张是公式。已改为正文/数学。
- **替代文字。** Frontiers 的描述性 alt 原来随按钮一起丢；JATS 嵌在 `graphic` 里的描述性 alt（19 处）没读，只重复标签的 alt 却被当正文索引（25 行"Figure 1 (alt-text): Figure 1"）；Elsevier 样本的 `ce:alt-text` 全是标签。现在只收比标签和图注多出内容的替代文字。
- **修复后，JATS 路由表格 241/241、图注 430/430 都在**（评测脚本报的剩余"未匹配"逐个核对过，是单元格内 `<break/>`、TeX 前导、上下标写法造成的匹配假象）。网页各来源的修复前后数字见逐来源表。
- **浏览器实测补上了 HTTP 取不到的出版社**（用户批准用浏览器和学校代理做单篇验证）：在浏览器里打开全文页、保存渲染后的 DOM（与连接器发送的 `document.documentElement.outerHTML` 相同），离线用同一提取器跑、对照 PMC JATS。ACS 原来整篇提取失败（0 区域），Wiley 表题全丢，MDPI 表格只在隐藏弹窗里；三处已修。OUP（用户通过机器人验证后）与 ScienceDirect 无需改动。RSC 三篇抽样：章节标题全丢、表格都归到"Visual Abstract"、表题和图标签缺失，已修到满分。见文末"浏览器实测"。
- **Defuddle 在网页路径上有三处静默改写，下午查清**（见"Defuddle 的静默改写"）：(1) 图的重建对图注逐文本节点去重，重复出现的下标、斜体 *n*、分图字母、逗号被删。101 个保存页面 471 个图注中 279 个缺词，PMC 网页最重（200/352）。对照 JATS，缺词从 448 降到 11（共 8,752 词），剩下的是评测假象。(2) 低分移除把与导航词同形的正文当导航删掉，如 RSC 表题里的 "related"、ScienceDirect 整节 "Recommended phase 2 dose"。出版社选择器内已不再执行这一步。(3) 上下标前后被插空格（"B<sub>4</sub>C" 变成 "B _(4) C"）。全文检索的分词不受影响，待定。
- **网页提取的字数判断少算正文（10-24 晚，`1445235`）。** 提取器先在出版社选择器内取正文，不足 1,000 词再整页通用提取；判断用的是 Defuddle 自己的字数，而表格、行内链接（10-20 起）和图注（`cc59eed` 起）在 Defuddle 运行时都只是一个占位词。一篇 Lancet Comment 按入库门槛的计法 1,186 词，Defuddle 只计 970，于是落到整页通用提取，靠作者块、参考文献列表这类页面杂项凑够字数。现在两层都按入库门槛的计法数还原后的文本。门槛自己的去标签正则 `<[^>]+>` 会把 "p < 0.001 … >" 当成一个标签、吃掉中间的字，一并修了（`37daadc`；整篇 PLOS Medicine 一次计数时只剩 300/5,955 词）。137 个保存页面里只有这篇 Comment 的提取层和入库结果变了。
- **付费墙检测**：本轮抽到的页面在用户网络下都有全文权限（ACS、Wiley 不经代理也是全文），没有拿到浏览器端付费墙样本；四个全文页都通过入库判定，没有误判为付费墙预览。

## 方法

- **真值：** PMC JATS（Europe PMC 匿名开放获取接口，按论文 PMCID 取）。每个含 `<table>` 的 `table-wrap` 与每个非图形摘要的 `fig`：标签、表题（`caption > title`，无则整个 caption）、表注（`table-wrap-foot`）、单元格、所在章节（`floats-group` 中的取首个引用它的段落所在章节）。
- **被测：** (1) 重处理 dry-run 的抓取缓存：当前代码从实时来源取到的区域，140 篇；(2) JATS 路由本身（`parsePmcXml`），84 篇；(3) 保存页面离线提取，98 页（PMC 59、Springer 10、Nature 4 及其他）；(4) Elsevier 保存 XML 2 篇。
- **指标：** 表格按单元格匹配（JATS 单元格 ≥60% 出现在同一表格区域）；表题附着（区域 caption 含 JATS 表题）；同节（表格区域章节 = JATS 章节）；表注出现、且在表格后两个区域内；图注作为正文出现（5-gram ≥60%，比较前还原上下标写法）；标签劫持章节（正文区域的章节名形如"Figure N"）；图片链接残留。
- **改动验证：** 每处修复都对比改前（HEAD 拷贝）与改后：保存页面整页提取、220 份缓存 JATS、旧文本 5-gram 覆盖率（确认去掉的只是标签、链接、文件名等残渣）。
- 脚本在 `work/fulltext-jats-eval-20261023/tmp/`：`float-audit.mts`（清查主脚本）、`extract-ab.mts` / `coverage-ab.mts`（网页改前改后与文本覆盖）、`m2r-jats-ab.mts` / `jats-additions.mts` / `jats-lines.mts`（JATS 改前改后）、`elsevier-ab.mts`。结果 `float-audit-v1.json`（改前）、`float-audit-v2.json`（改后）。

## 逐来源结果

数字格式：改前 → 改后。

| 来源 | 发现 | 修复 | 验证 |
| --- | --- | --- | --- |
| PMC 网页 | 图表标签是 h2–h5 `obj_head` 标题：图注只在标题里，图后段落被归到"Figure N"；放大链接留下"Figure 4 (url)"；公式排成单行表格；表题不附着 | `3383702` | 96 个保存页面（PMC 59 页）：标签劫持 246 → 0，链接残留 264 → 0，"表格" 90 → 33（57 张是公式），有表题 3 → 30（剩下 3 张源页面就没有标签：Springer 附录表两份、一个政府网页；PMC 页面的表格全部有表题） |
| Frontiers 网页 | 图（含 figcaption 与描述性 alt）在灯箱按钮里，被删；表题在表格之后 | `3383702` | 保存页：图注与 alt 进正文，2/2 表有表题；dry-run 缓存（改前）图注 0/10 |
| OUP 网页 | "Table 1"与表题分两段（0/23 有表题）；"Download slide"控件文字 | `9b49190`、`3383702` | 页面现返回 403，用同型的 Theranostics 页验证；OUP 待可取时复核 |
| Theranostics（通用提取） | "**Table 1**"加粗标签两段式 | `9b49190` | 0 → 3/3 有表题 |
| Spandidos | 表格在隐藏的灯箱副本里被删；图标布局表成"表格" | `cfa1d2c` | 表格 0 → 2/2（有表题、表注） |
| Dovepress | 表格只有图片；缩略图布局表成 14 个无表题"表格"，表题不进正文 | `cfa1d2c`、`27803e6` | 布局"表格" 14 → 0，表题 5/5 进正文（表格数据只在图片里，取不到）。先改成纯文本时，排在正文末尾的 Table 5 表题被当成末尾空节删掉，改为图加 figcaption 后保住 |
| arXiv（ar5iv） | LaTeXML 公式表格被保护成表格对象 | `2109224` | 一篇 39 → 4 张（4/4 有表题），公式成 LaTeX |
| Springer Nature 网页 | 表格在 `/tables/N` 页面；只含一张表的短节（附录）被当末尾空节删除 | `7378eac`、`2644a6b` | 14 篇：表格 0 → 43/43（42 张在逐页读取后实测；第 43 张是附录表，修复后在该篇单独核对） |
| T&F 网页 | 表格在页内脚本数据里 | `b962f69` | 3 篇实取：0 → 1、1、3 张，带表注 |
| PLOS 网页 | 网页只有表格图片，数据在文章 XML | `f377cf8` | 实时 31 篇：表格 98/103，表题 97，表注 67/67，图注 97/97。其余 5 张逐张核对都在（单元格匹配假象）；其中 PMC3131304 的表分两部分，第二部分原来丢失，由 `b5b925f` 补上 |
| JATS（PMC、Europe PMC、Springer API） | `<alternatives>` 里的表格丢单元格；附录与 back 区图表不读；`floats-group` 图表在文末；多 `<table>` 只取第一个；嵌在 `graphic` 的描述性 alt 没读，标签式 alt 当正文；图形摘要显示为"[unresolved formula]" | `123df00`、`813b692`、`516a689`、`9fb54e0`、`b5b925f`、`4fa88b4` | 82 篇：表格匹配 222 → 233/241，有表题 210 → 228，同节 196 → 225，表注 137/141（相邻 137），图注 404 → 425/430；未匹配的逐个核对都在 |
| Elsevier API | 图表附在最后一节之后，节名错；`figures[]` 用不保序解析，图注行内元素被挪到开头；`ce:alt-text` 只有标签。正文召回实测（见"Elsevier API 正文召回"）：节外段落（无标题引言、Lancet "Research in context" 栏）、附录、多段表格的后续部分、表格来源说明没读到 | `4fa88b4`、`edcb744`、`49b12b9` | 同节 0/4 → 4/4，`figures[]` 图注与正文同序；40 篇正文段落 99.1% → 99.7%，表注 45/45，图注 169/169 |
| MDPI、ACS、OUP、Wiley 网页 | 对 HTTP 客户端 403（MDPI 为 Akamai），HTTP 路径按原顺序走其他来源；浏览器路径：ACS 整篇提取失败、Wiley 表题丢失、MDPI 表格只在隐藏弹窗里 | `4c10870`、`43a0391`、`5f1cd84` | 浏览器保存页面实测，见"浏览器实测" |
| ScienceDirect（浏览器连接器） | 与 HTTP 路径共用 `extractHtmlContent`；低分移除删掉一整节（"Recommended phase 2 dose"） | `f3f2579` | 浏览器保存页面实测：表格 3/3 有表题且同节，表注 3/3，图注 3/3；该节恢复 |
| RSC（浏览器连接器，Silverchair 模板） | 无出版社策略；章节标题带 `jumplink-heading` 类被删，表格全归"Visual Abstract"；表题含 "related" 被低分移除；图标签在 figcaption 外被丢；表注字母另成一行；图形摘要留下放大链接 | `2434df1`、`31c3543`、`f3f2579`、`d0908ed`、`66b8a9d` | 三篇保存页面：表格 4/4，有表题 2 → 4，同节 0 → 4，表注 2/2 紧随表格，图注 29 → 30/30，图片链接 3 → 0 |
| 所有网页来源的图注 | Defuddle 重建图时对图注逐文本节点去重 | `cc59eed` | 见"Defuddle 的静默改写" |
| JAMA Network（浏览器连接器；HTTP 遇 Cloudflare 403） | 节标题是 `div.hN section-type-*`，只有 `section` 被转成标题：摘要、要点、Article Information、参考文献没有标题，Article Information（日期、贡献、通讯作者）归到"Conclusion"；图片包在指向签名 CDN 地址的链接里，地址进了正文并把图题与图说隔开；AMA 体例的单表"Table."、单图"Figure."没有编号，被当成节标题 | `6e29960`、`caa8b50` | 四篇保存页面：表格 13/13，有表题且同节 12 → 13，图注 6 → 7/7，正文段落 111/111。表注 0/13：页面里没有表注（表格是 PNG 图片，HTML 只有读屏用的表格副本，表注只画在图片里），网页路径取不到 |
| Science / AAAS、SPJ（浏览器连接器；HTTP 遇 Cloudflare 403） | Atypon 把表题放在表格后的 figcaption 里（表题之后是表注），表题成了表后的一段，表格都没有表题。编号引用被 Defuddle 改成它自己的脚注序号："(40–42)" 存成 "(31 – 32)" | `4e22392`、`0190014` | 四篇保存页面：表格 4/4，有表题 0 → 4，同节 4/4，SPJ 表注紧随表格；图注 19/19，正文段落 152/152；引用编号与 PMC JATS 一致 |
| Wolters Kluwer（journals.lww.com，HTTP 可取） | 表注放在表格后的 `<footer>` 里，被 Defuddle 当页脚删掉 | `c3fda4f` | 浏览器页面与 HTTP 页面各一：表注 0 → 1/1 紧随表格，表格有表题且同节，图注 3/3，正文段落 28/29（缺的是通讯作者邮箱一行） |
| HighWire（BMJ、eNeuro；J Neurosci、BMJ Open 子站对 HTTP 是 Cloudflare 403） | 表格不在文章页里：只有表题和"View inline / View popup"，点开时才从 `/highwire/markup/<id>/expansion` 取。HTTP 能取到的站点（www.bmj.com、eneuro.org）获取链停在出版社网页，入库的全文一张表格都没有，PMC JATS 和 PDF 里的完整表格轮不到 | `fe78182`（与 Springer Nature 单独表格页共用逐张取回） | 实时经 HTTP 路由对照 PMC JATS：BMJ 3 篇 0 → 8/8，eNeuro 3 篇 0 → 10/10，都有表题、同节，表注紧随；Springer Nature 16 个保存页面不变。403 的子站网页本来就失败，按原顺序落到 PMC JATS / PDF。连接器抓的 BMJ Open 页面仍无表格（扩展侧未改；连接器对这几家实际下载的是 PDF） |
| Cell Press、The Lancet（cell.com、thelancet.com，Elsevier 自有平台；浏览器连接器） | cell.com 用的是 ScienceDirect 选择器，thelancet.com 没有策略，都走整页通用提取：每个引用内嵌的参考文献预览夹在正文段落之间（Cell 两段正文因此在句中被切开）；作者块（邮箱、"Search for articles by this author"）和 "Summarize this article" AI 控件进正文；"Show full caption""Figure viewer" 并进每个图注，"Open table in a new tab" 跟在每张表后。Cell Press 表题没有包裹，在表格之后；Cell 的作者-年份引用链接被 Defuddle 连同人名删掉；上标引用存成 "[^(8)](…)"；Lancet 表注字母单独成段 | `561e030`、`1445235`、`0190014`、`c85cc7c` | 五个保存页面（四篇对照 PMC JATS）：参考文献预览标记 809 → 0，邮箱 10 → 0，作者检索链接 42 → 0，AI 控件 5 → 0，图表控件 57 → 0；正文段落 Cell 88 → 90/90，其余 39/39、40/40、99/99；Cell 有表题 2 → 5/5；表格 9/9 同节，表注 4/4，图注 29/29 |

## 规则层面的改动（所有 Markdown 来源共用）

`markdownToRegions`（`9b49190`、`cfa1d2c`）：标题形式的图标签（"Figure 3. …"、"Fig. 9."、链接形式"[Figure 1](…)"）作为当前节的正文，不另起一节；单独一段的表标签加下一段表题合成表题；标签识别忽略强调符号，接受罗马数字（"Table II"）。在 257 份缓存 JATS 上区域不变，只多出两个"Table I/II"表题。

## 替代文字

- **网页：** 能保住的已保住（Frontiers 描述性 alt 现在作为图片区域的正文视图索引）。只是图名或文件名的 alt（"Figure 2 |"、"graphic file with name …"、"thumbnail"）清空：这类 alt 不仅无信息，还会让 Defuddle 用它顶替图内的图注段落（PMC6546286 的图注因此丢失，已修）。
- **JATS：** 读取图内任意位置的 `alt-text` / `long-desc`（图本身、`graphic`、`alternatives`），只重复标签或图注的跳过：+18 条描述，-25 条标签噪音。`table-wrap` 上的 alt（34 个，如"Table 1 dummy alt text"）和多媒体的 alt（"Multimedia component 1"）不收。
- **Elsevier：** 样本里 `ce:alt-text` 都是"Figure 1""Table 1"，按"比标签多才收"处理，以后出现描述性内容会自动进来。
- 图片本身仍不提取、不保存（10-23 决定）。

## 浏览器实测（10-24，连接器路径）

做法：浏览器打开文章页（付费内容走学校 EZproxy），保存渲染后的整页 DOM；离线用 `extractHtmlContent` 跑（URL 还原为出版社地址，与连接器一致），按上文方法对照 PMC JATS。

| 来源 | 页面 | 改前 | 改后 | 修复 |
| --- | --- | --- | --- | --- |
| ACS（Biomacromolecules） | 全文（经代理、直连均可） | 0 区域：无出版社策略，通用提取选中 147 词的引文块，整篇不过门槛 | 34 区域；Table 1 匹配、有表题、同节；图注 14/14 | `4c10870`（ACS 选择器，与 OUP 同模板）、`43a0391`（表题里的行内标记转可读文本） |
| Wiley（Cancer Medicine） | 全文 | 表格 3/3，有表题 0/3（表题在 `<header>` 里，被当页面框架删掉） | 有表题 3/3，表注 3/3 紧随表格，图注 4/4 | `5f1cd84` |
| ScienceDirect（Adv Radiat Oncol） | 全文 | 表格 3/3 有表题且同节，表注 3/3，图注 3/3 | 不需要改 | — |
| MDPI（Cells） | 全文 | 表格 0/1（只在隐藏弹窗副本里） | 1/1，有表题、同节；图注 8/8 | `5f1cd84` |
| OUP（J Radiat Res） | 全文（用户通过机器人验证后保存） | 表格 3/3 有表题且同节，表注 2/2 紧随表格，图注 6/6 | 不需要改；参考文献残片（"Int J Radiat Oncol Biol Phys"）不再进正文 | `f3f2579`（`.ref-list`） |
| RSC（Nanoscale Adv、RSC Adv、Chem Soc Rev） | 全文三篇 | 表格 4/4，有表题 2，同节 0（章节标题全丢），表注 1/2，图注 29/30，图片链接 3 | 有表题 4，同节 4，表注 2/2 紧随表格，图注 30/30，图片链接 0 | 见逐来源表 RSC 行 |
| JAMA（JAMA Netw Open ×2、JAMA Intern Med、JAMA Pediatr） | 全文四篇 | 表格 13/13，有表题且同节 12，图注 6/7，表注 0/13 | 有表题且同节 13，图注 7/7；表注页面里没有 | `6e29960`、`caa8b50` |
| Science Advances ×3、Biomaterials Research（SPJ） | 全文四篇 | 表格 4/4 同节，有表题 0 | 有表题 4/4，表注紧随表格 | `4e22392` |
| Hepatology Communications（LWW） | 全文 | 表注 0/1 | 1/1 | `c3fda4f` |
| BMJ Open | 全文 | 表格 0/1（点开才加载） | 连接器页面未改；HTTP 路由的 HighWire 表格已补（www.bmj.com、eneuro.org），bmjopen 子站对 HTTP 是 403 | `fe78182` |
| eClinicalMedicine、Lancet Regional Health – Europe、Lancet Diabetes & Endocrinology（Comment）、Cell、iScience | 全文五篇 | 正文都在，但参考文献预览、作者块、AI 控件、图表控件文字夹在正文里；Cell 有表题 2/5 | 页面杂项 0，Cell 有表题 5/5 | 见逐来源表 Cell Press / The Lancet 行 |
| CMAJ | 未保存 | 页面能打开，但保存脚本连续三次在页面跳转时失败，标签页随后回到新标签页；没有继续重试 | — | — |

- 之前缓存里看到的"ACS 表题并进前一段"来自 HTTP 客户端拿到的页面，浏览器全文页没有这个问题；Wiley 表题缺失原因查清（`<header>`）。
- 上午记下的 ACS 小问题已修：表注字母另成一行（`d0908ed`），"eq 4"交叉引用整段文字被删（`javascript:` 链接带 `split-view-modal` 类，命中 Defuddle 的 `-modal` 部分选择器；`d0908ed`），图注上下标被压平、重复标签（图的重建，`cc59eed`、`7115256`）。
- **连接器抓的是用户浏览器里的页面，扩展加的东西也在。** 保存页面里有 easyScholar（每个 DOI 后插一个指向 sci-hub 的图标链接，进了 Wiley 图注行和 RSC/ACS 正文，已删，`7115256`）、scite（徽章在参考文献里，随参考文献删掉）、沉浸式翻译（只有弹窗；若用户在页面上开了翻译，译文会混进正文，本轮样本没有，未处理）。
- Medical Physics（Wiley/AAPM）页面已在浏览器打开，保存的文件等待浏览器下载确认，未纳入本表。

## Defuddle 的静默改写（10-24 下午）

RSC 抽样时发现的三处都是 Defuddle 的通用规则，在网页路径上普遍存在，评测指标（5-gram ≥60%）大多看不出来。用 101 个保存的真实页面量化（PMC 59、Nature 11、Springer 11 及其他；`lowscore-removals.mts`、`lowscore-diff.mts`、`caption-dedup-loss.mts`、`caption-completeness.mts`、`space-trace.mts`）。

- **图注逐文本节点去重（`cc59eed`）。** 页面里的 `<figure>` 只要有图片和图注，Defuddle 就重建这个图：图注拆成文本节点，每种文本只留第一次，行内标记全部丢掉。于是 "CDCl<sub>3</sub>. * = CDCl<sub>3</sub>" 变成 "CDCl 3. * = CDCl."，"(B, D)" 变成 "( B D )"，PMC10160970 每个图注里第二次出现的 "SRC2fl/fl/CD4Cre" 都没了。101 页 471 个图注中 279 个缺词，共缺 2,149 词。分来源：PMC 200/352、RSC 32/48、ACS 26/28、Dovepress 8/14、OUP 6/6、Wiley 4/4、Spandidos 3/3；Nature 0/5、Frontiers 0/11，因为它们的图注是单个文本节点。修法：这样的图注整体作为一段文字通过（与公式、链接共用占位还原机制），仍由 Defuddle 丢掉图内其他控件。对照 PMC JATS（有真值的 80 个图）：缺词 448 → 11（共 8,752 词），缺词的图注 35 → 5，找不到的图注 4 → 0。剩下 11 个逐个核对，都是评测把 "^(10)B" 前的空格去掉造成的假象。
- **低分移除（`f3f2579`）。** 按文字里的导航词（related、recommended、terms、share……）、链接密度和类名给块打分，负分删除。出版社选择器选中的正文里，它在 101 页上只删了两类东西：一类是正文，即 RSC 两个表题、ScienceDirect 一整节；另一类是 Silverchair 的参考文献列表、ACS 渲染后的 Figshare 补充材料预览（补充 PDF 前几页的文字）。PMC、Nature、Springer、PLOS、MDPI、Frontiers、Wiley、T&F 关掉前后输出相同。改为选择器内不执行这一步，后两类改用显式选择器删除（`.ref-list`、`figshare-widget`）。通用提取（第二层）照旧执行，那里它删的是"Subscribe to this journal""Access through your organization"之类。
- **上下标前后插空格（未改）。** standardize 的空白整理会在任何行内元素与相邻文字之间补空格。RSC 一页上紧贴字母的上下标 159 处，经过后剩 0 处，"B<sub>4</sub>C" 存成 "B _(4) C"，JATS 路由则是 "B_(4)C"。全文检索不受影响：FTS5 `unicode61` 在 `_` 和括号处本来就切词。受影响的是显示和两条路由的一致性。要改需要再保护一类行内元素，留待决定。
- **小节名里的 Markdown 转义（`66b8a9d`）。** 编号标题被转义成 "1\. Introduction" 存进节名（MDPI、RSC），带编号的非证据节（"8\. References"）也因此认不出来。节名改为纯文本。正文按 Markdown 存储、按 Markdown 显示，转义保留。

## Elsevier API 正文召回（10-24 晚）

- **样本与做法**：库内经 Elsevier API 入库、Europe PMC 有 JATS 的 76 篇中按期刊各取一篇，共 40 篇（40 种期刊）。XML 经应用自己配置的 Elsevier provider（API key + insttoken）取得，40 次请求、间隔 2 秒，用户批准。以 `parseElsevierXml` 输出对照 JATS 正文段落（≥8 词，≥60% 的 5-gram 出现即算找到；JATS 段落里内嵌的表格/图不计入段落文字；致谢、基金、利益冲突、作者贡献、邮箱这类两条路由都不进正文的说明不计）。脚本 `tmp/els-recall.mts`。
- **结果**：正文段落 2,402/2,423（99.1%）→ 2,415/2,423（99.7%，按词 99.9%）。剩下 8 段逐个核对，文字都在输出里（列表符号被 JATS 粘连、公式写法不同），是比对假象。
- **修复（`edcb744`）**：直接挂在 `ce:sections` 下、不在任何 `ce:section` 里的段落原来被跳过（JACC、Biological Psychiatry GOS 的无标题引言整段丢失；Lancet 系期刊的 "Research in context" 栏就嵌在这样的段落里），现在归到 "Body"，与 JATS 正文段落一致。`ce:appendices` 原来不读：24 篇有附录，其中 4 篇是正文内容（术语表、纳入研究与质量评价表、补充回归表），其余是补充文件条目；现在像 JATS app-group 一样读，去掉 `ce:e-component`（补充文件），只有标签的附录节用标签作节名，段落里内嵌显示的表格和图按浮动体放在段后。一张表分多个 tgroup 时后面几段原来没有表题，现在标为 "Table N (continued)"，与 JATS 路由一致（40 篇中 4 张）。表格的 `ce:source`（"Source. …"）随表注保留。
- **"Chart N" 表题（`49b12b9`）**：Obesity Pillars 把部分表格标为 "Chart 2"，表题规则不认，Elsevier 与 JATS 两条路由都没有表题；表格前一段以 "Chart N" 开头即作表题（标题行先过图标签规则，不受影响）。缓存 JATS 314 篇不变、1 篇多出两个表题；保存的网页不变。
- **浮动体（40 篇）**：表格 96/98 匹配（另 2 张是分多段的表，评测按单个区域匹配，无法整表匹配；内容都在），有表题 94，同节 92（其余 4 张在 JATS 里没有所在节可比），表注 45/45 紧随表格，图注 169/169。
- **存量**：库内约 380 篇 Elsevier API 论文是旧解析器写入的，以上缺口在存量里都在；与 Elsevier 那批（约 351 篇）重处理一起做。

## 浏览器端付费墙样本（10-24 晚）

做法同浏览器实测，不经学校代理，直接用连接器的入库判定 `extractBrowserHtml`（身份核对 → `extractHtmlContent` → `isValidContent`）跑保存的页面（`tmp/paywall-gate.mts`）。

| 页面 | 实际情况 | 提取 | 连接器判定 |
| --- | --- | --- | --- |
| Wiley（Medicinal Research Reviews 2023） | 无权限，摘要 + 租借/购买 | 163 词（DOM 里另有约 4,000 词是参考文献，已正确排除） | 拒收 |
| Taylor & Francis（Nanomedicine 2026） | 无权限，"Get Access" | 446 词 | 拒收 |
| ScienceDirect（IJPT 两篇） | 会议摘要，本身就短（开放） | 337、356 词 | 拒收 |
| The Lancet Diabetes & Endocrinology | Cloudflare 校验页（等待后自动通过） | 47 词 | 拒收 |
| 同上，校验通过后 | 用户有订阅，Comment 全文 | 1,815 词（含作者块、参考文献列表等页面杂项）；修复后正文 1,186 词 | 收录（正确） |

- 这几个预览页都因为正文字数不够被拒收，付费墙预览判定（`isPaywallPreview`，针对很长的预览页）没有被触发，也没有误判。用户网络下没找到 ScienceDirect 的付费墙页（库内几篇摘要入库的 IJPT 论文实为会议摘要）。
- 顺带发现的 thelancet.com / cell.com 页面杂项问题已修，见下节。

## Cell Press 与 The Lancet 网页（10-24 晚）

- **样本**：浏览器保存的五个全文页：eClinicalMedicine、Lancet Regional Health – Europe、Lancet Diabetes & Endocrinology 的一篇 Comment（无 PMC 版）、Cell、iScience。两站是同一平台，用 Atypon 的 core 模板，与 Science 相同。
- **正文选择器与页面杂项（`561e030`）**：新增 `cellLancet` 选择器（正文 `section#bodymatter`），两站的 Elsevier API 仍排第一。每个引用里隐藏的参考文献预览（`.reference-citations .dropBlock__holder`）按非正文删除。正文不足门槛、改读整页时，头部的作者列表与联系方式弹层、引用/单位/出版历史/关联文章面板、AI 助手和 `section#references` 也删掉。Cell Press 的表题（标签加表题段）没有包裹，放在表格后的 figcaption 里，现在移到表格前，与 The Lancet、Science 一致。"Show full caption""Figure viewer""Open table in a new tab" 按控件文字删除。
- **引用（`0190014`）**：三站的段落都是 `div[role=paragraph]`，原来不在链接保护范围内。Defuddle 于是把 Cell 的作者-年份引用链接（`a[href^="#"]`，类名含 "reference"）连同人名删掉；Science 的编号引用被改成 Defuddle 自己的脚注序号，"(40–42)" 存成 "(31 – 32)"，SPJ 的 "[25–27]" 存成 "23 – 25"，四篇 Science/SPJ 的引用编号都与原文不符。链接里只包一个上标数字的写法（The Lancet、Cell Press、较早的 PMC 文章）存成 "[^(6)](…)"，形同脚注语法，像指数；现在与上标里的链接一样记为 " [6]"。137 个保存页面里另有 5 篇 PMC 页面只有这一处变化。
- **表注字母（`c85cc7c`）**：The Lancet 表注的字母放在注文旁的 `div.label` 里，原来单独成段，现在并入注文，与 Silverchair 一致。同样的写法在 Cell、Science 用于作者注（"Lead contact"），不动。
- **字数判断（`1445235`、`37daadc`）**：见"结论"。这篇 Comment 去掉页面杂项后，按 Defuddle 的字数两层都不足 1,000，会被拒收；改为数还原后的文本后，从正文选择器取得（1,186 词）。
- **短文**：正文确实不足 1,000 词的 Lancet / Cell 短文（Comment、Correspondence），以前可能靠页面杂项凑够字数入库，现在按正文计，和其他出版社一样被门槛拒收。短文取舍归入待定的入库门槛方案 C（`docs/plans/2026-10-22-post-july-review-followups.md`）。
- **存量**：库内没有从 cell.com / thelancet.com 网页入库的论文（着陆页在 cell.com 的 1 篇是 PDF 入库）；库内 Lancet / Cell 论文走 Elsevier API。不需要重处理。
- **验证**：137 个保存页面整页提取，HEAD 快照与改后各在独立进程里跑，各用自己的 `@/` 路径（`tmp/ab-dump.mts`、`tmp/ab-compare.mts`；旧的 `extract-ab.mts` 手工重放 HEAD 逻辑，已落后于 `f3f2579`，也看不到出版社策略的变化）。122 页输出完全相同；变化的页面逐页核对，Science 与 PMC 页面只有引用写法和编号不同。

## 写入网页入库缺表格的 147 篇（10-24）

- 第二次 dry-run（含上午至中午的修复）：140 篇可更新，7 篇重取无全文、保留库内文本；134 篇获得表格（0 → 438 张）。17 篇缩水超过 15%，逐篇分类：多数丢的是参考文献、作者单位、页面样板、旧 TeX 前导和旧标题标记；PMC9494546 的"丢失"是公式写法变化，正文都在。
- **一篇不写入**：bnct4-2a05349c446d 库内文本（9 月导入、来自 PDF）含补充材料里的合成步骤约 2.1 万字符，出版社 XML 没有；写入会拿 8 张表换掉这些方法细节，保留原文本。
- 写入 146 篇（写前备份 `work/fulltext-jats-eval-20261023/app-before-notables-20261024.db`）：139 篇更新、7 篇跳过，表格 0 → 435 张。OUP 的论文因 OUP 网页 403 按原顺序改走 Europe PMC JATS。写后核对：139 篇 4,916 个视图对应 4,916 个向量，无问题。
- 这批写入早于 ACS 选择器、表题行内标记、Wiley、MDPI 四处修复。其中 ACS 9 篇、Wiley 3 篇来自写入时 HTTP 能取到的页面，表题可能不全；这些出版社现在对 HTTP 客户端 403，要更新需走连接器。

## 下一步

1. **网页路径存量重处理（待用户决定）**：图注去重影响所有经网页入库、带图的论文。按库内取得来源计：PMC 网页约 157 篇（受影响最重）、Wiley 约 71、PLOS 45、OUP 33、T&F 24、Dovepress 5 等；Frontiers 126 篇、Nature 网页样本未受影响。JATS 和 XML API 路由（Elsevier 380、Springer Nature 286、Europe PMC 68）不涉及。需要按批重取页面，与之前几批一样先 dry-run。ACS、Wiley 中 HTTP 现在 403 的 12 篇需走连接器。
2. ~~**上下标空格**~~ 11-01 已修（`c1b2664`），连同 "η [^2]"，见文末"11-01：验收 #34"。
3. **HighWire 表格（HTTP 路由已补，`fe78182`）**：浏览器扩展侧（连接器抓取前展开表格）没做，连接器对这几家实际下载的是 PDF，暂无收益。CMAJ 页面本轮没保存成功，模板待核实。
4. JAMA、Science、LWW 这几处修复只影响网页路径：库里这些出版社的论文目前都是 PDF 入库（结构化路径曾返回无全文），不需要重处理。JAMA 表注在网页上本来就没有，只在 PDF / JATS 里。
5. **Lancet / Cell 平台网页（thelancet.com、cell.com）已修**（见"Cell Press 与 The Lancet 网页"）。正文不足 1,000 词的短文现在被门槛拒收，随入库门槛方案 C 一起决定。付费墙判定已用真实页面验证（见上），长预览页样本仍缺。
6. **浏览器扩展注入**：沉浸式翻译开启时，译文会被连接器一并抓走，需要一份开着翻译的样本再定怎么处理。
7. **评测工具的已知假象**：单元格匹配对 `<break/>`、上下标、TeX 前导敏感；`unglue` 去掉 "^(x)" 前的空格，会把 "of ^(10)B" 判成缺词；JATS 必须按 XML 解析，按 HTML 解析时 `<title>` 里的标记会变成文字。数字偏低时先逐个核对再下结论。

## 11-01：验收 #34（网页路径，只对新入库生效）

来自 `docs/reports/2026-11-01-feature-acceptance.md` 缺陷 #34。存量按 10-26 决定不回填。验证都是离线的：137 个保存页面（`work/fulltext-jats-eval-20261023/tmp/ab-all-args.txt`）整页提取 + 投影，改前改后逐页对比（各树独立进程）。

| 问题 | 根因 | 修复 | 验证 |
| --- | --- | --- | --- |
| ScienceDirect 段落留主题页网址、引用删后留 "[,, ]" | ScienceDirect 的段落是 `div.u-margin-s-bottom`，不在链接保护范围内；Defuddle 把所有页内链接连同文字删掉（引用、"Fig. 1"、"Table 1"，保存页面上是 "alternatives.,,,,"、"as shown in."），主题页链接转成 "术语 (网址)" | 该段落与 Atypon 的 `div[role=paragraph]` 一样受保护；嵌在 span 里的上标引用认作引用（" [6]"）；指向 ScienceDirect `/topics/` 的链接只留术语（`01c1384`） | 保存的 ScienceDirect 页面及加入主题链接、方括号引用组的副本：引用、图表引用恢复，网址不再出现；其余 136 页逐字节不变。主题链接的写法是按报告里的网址补的样本，真实页面待下次连接器取到时核对 |
| 上下标前多空格（"C _(8) G _(2)"） | Defuddle 的 Markdown 在 `<sub>`/`<sup>` 两侧各加一个空格；留在段落里的 HTML 上下标还让 `markdownToRegions` 走标签清理，整节换行被压成空格，字面的 "<" 被当成标签吃掉后文 | 正文里的上下标在 Defuddle 之前按 JATS 路由的写法写好（"C_(8)G_(2)"，去掉内侧空白）；表格单元格各自渲染，含链接的上标交给 Defuddle 的脚注处理；放在图注步骤之后（它们比较图注与 alt 文本）（`c1b2664`） | 去掉空白后只有 3 页文字变化，都是找回的内容（"(blood<distal LN<TDLN<tumor)…"、PLOS "η^(2)"、arXiv "IBM HR Analytics^(1)"）；带空格的上下标 6,899 → 1,226（其余是源页面自己的空格与表格）；98 页恢复段落分隔，没有一页减少 |
| 证据卡片显示 `*in vitro*` | 网页路径把强调存成 Markdown；JATS、出版社 API、PDF 路径都存纯文字，卡片按存储文字显示 | 定为入库端：网页正文的粗体、斜体、下划线在转换前去掉标签，与其他路径一致，卡片不改（`f567643`）。存量里的星号保留；摘句核对已不计星号（`ccf553e`） | 星号 14,675 → 795（其余是显著性标记、"T2\*-weighted"、表注等字面星号）；不计星号与空白时只差 3 处不再需要的转义 |
| 同一张表存成两个证据对象（`online-1784645927173-1s-c1ed`，07-21 入库） | 当时 PMC 走浏览器 `HtmlExtractor`：每个 h2/h3 收集到下一个同级标题为止的兄弟节点，嵌套的子节 `<section>` 整个算进父节，子节标题再收一次，子节正文和表格各存两份（同一篇里 5.x、6.x、7.x、12.x、16.x 都重复） | 不用改：该提取器已于 10-20 随浏览器回退退役（`b4d2be8`），现在 PMC 走 Defuddle 或 JATS | 当前代码跑 137 个保存页面（含 PMC 59 页）：重复表格 0、重复段落（≥ 80 字）只有 4 页且都是源页面自身重复。库内 10-20 之后入库的重复表格只剩 Cochrane 综述按结局重复的偏倚风险表和 KDIGO 指南，属原文重复 |

剩余：ScienceDirect 没有上标的引用组照原样存成 "alternatives.1, 2, 3, 4, 5"（编号紧贴句号）；上标里只有逗号的写法存成 "[12]^(,) [13]"；Markdown 转义（`\[95% CI`）仍留在网页正文里，只在摘句核对时忽略。
