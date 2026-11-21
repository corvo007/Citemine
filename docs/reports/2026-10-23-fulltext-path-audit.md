# 全文获取路径系统审计（html_api，1,355 篇）

日期：2026-10-23。对象是 `fulltext_source='html_api'` 这条路径,即结构化全文（出版社 API / JATS XML / 出版社 HTML）,不含 PDF 提取。审计本身只读;审计中按用户决定做了一处解析器修复,见发现一。

## 全文提取质量相关文档（11-21 从 `CLAUDE.md` 移入）

本文档是「持续 · 全文提取质量」的入口。挂着的问题在本文末节。

- `docs/reports/2026-10-24-tables-captions-notes-audit.md`：表格、图注、表注
- `docs/reports/2026-10-22-local-extraction-jats-eval.md`：本地 PDF 提取对 JATS 的评测
- `docs/reports/2026-11-10-table-split-rows-source.md`：表格拆行
- `docs/reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md`：默认表格模型（PubTables-v2 微调版）
- `docs/reports/2026-11-10-glyph-classifier-comparison.md`：字形修复（原生层、只对拉丁文字；遗留见 §5.9.5，含 docext 0.5.0 未发布）
- `docs/research/2026-11-10-evidence-classifier-research.md` §9：非证据分类器

做法：发现问题或抽检时按出版社 / 版式修，只改各来源本身；表格改动在仓库外 `work/layout-eval/fresh600/` 的 600 篇上判定；分类器判错的新样例进训练集后用 `scripts/train-evidence-classifier.ts` 重训。

## 结论

- **当前 JATS 解析器本身没有问题。** 用 173 篇 PMC JATS 作标准答案,解析器输出（入库过滤之前）的正文召回均值 97.8%,与本地 PDF 提取的 0.977 持平。
- **库里存的那批文本明显更差**,因为样本里几乎全部是 10-17 解析器修复之前入库的。同一批论文,存储文本召回 82.8%–93.0%,用当前解析器重跑同一篇的 JATS 是 97.4%–98.4%。
- **图片按决定不提取、不保存;图注和表注必须进索引。** 审计发现两处图注、表注缺口（JATS `floats-group` 整块未读、Elsevier `ce:floats` 里的图注从未写入正文）,已修复并验证。
- **出版社 HTML 路由有一批付费墙页面被当成全文入库**:96 篇的证据视图含付费墙文字;有页码的 141 篇中 39 篇每页不足 1,000 字符,三条 API 路由这一项均为 0。
- 表格:有一批论文正文提到表格但没有表格对象,Springer 比例最高,原因只解释了一部分。**10-24 复核推翻了"Springer 最高"**:那次计数把 "Supplementary Table 1" 和大小写不符的匹配算了进去;API 路由基本不丢表格,丢表格集中在网页入库的论文,四个出版社的网页提取已修,见文末"后续"。
- **网页路径正文与 JATS 持平(10-24)。** 之前测得的 Nature 网页正文差距是指标偏差,不是内容缺失,见文末"后续"。

## 方法与边界

- 数据来自正式库 `data/app.db` 只读查询。路由取 `acquisition_trace` 里 `success=1` 且 provider 以 `fulltext:` 开头的条目,1,124 篇可归类。
- **JATS 对照**:从 Europe PMC 匿名下载开放获取子集的 JATS,标准文本流为标题 + 摘要 + 正文,排除表格、图、公式、参考文献等浮动体与后附内容,指标为标准流词级 5-gram 的命中率。方法与 `2026-10-22-local-extraction-jats-eval.md` 一致。抽样 210 篇（三条 API 路由各 60、PMC 路由 30,seed 20261023),37 篇不在开放获取子集被跳过,有效 173 篇。**结果只代表开放获取论文。**
- **两种召回要分开读。** "存储召回"测的是库内检索视图,在入库过滤之后;"解析器召回"是用当前代码的 `parsePmcXml` 直接解析缓存 JATS,在过滤之前。只有后者与本地提取的 0.977 可比。
- **上下标还原。** 当前解析器把上下标渲染成 `^(12)` / `_(2)`,标准流把它们连写。比较前把前者还原为连写,因为两者没有内容差异。解析器召回在不还原时为 96.5%,还原后 97.8%,两个数都列出。库内存储的视图只有 53 条用这种写法（旧解析器渲染方式不同）,所以这项还原对存储召回没有影响。
- **版本漂移**:Elsevier、Springer、出版社 HTML 路由的论文,存储文本来自出版社版本,而对照用的 PMC 版本可能是作者接受稿,措辞会有差异。这部分差距不等于丢失,本审计没有拆出来。
- 评测脚本和中间结果在仓库外 `work/fulltext-jats-eval-20261023/`:`eval.mts`（存储召回）、`verify.mts`（解析器召回与图注表注覆盖）、`jats-gold.mts`（共享的标准流构建与打分）、`elsevier-check.mts`（Elsevier 实取验证）。

## 路由分布

| 路由 | 论文数 | 平均正文字符 | 最小 | 平均块数 | 最大单块 |
| --- | --- | --- | --- | --- | --- |
| publisher_html | 390 | 51,212 | 1,473 | 35 | 3,395 |
| elsevier_api | 357 | 54,490 | 8,829 | 32 | 5,132 |
| springer_api | 259 | 57,212 | 10,443 | 33 | 6,522 |
| pmc_xml | 109 | 89,066 | 7,305 | 50 | 6,770 |
| ar5iv | 8 | 133,719 | 45,291 | 94 | 4,793 |

## 发现一：图片不提取不保存（已决定）;图注与表注已修复

### 决定

2026-10-23 用户决定:暂不提取、不保存图片,近期没有多模态检索计划;但图注、表注是检索价值很高的文字,必须进索引。`Ingestion.ts` 的区域转换分支处已加注释说明这一点。

### 图片为什么不进库

三条 API 路由都设置了 `markdown`（`sectionsToMarkdown` 生成,只含标题与正文）,`Ingestion.ts` 在 `markdown` 非空时走 `markdownToRegions`,唯一消费 `figures[]` 的 `convertToContentRegions` 不会执行。725 篇 API 路由论文图对象为零,10 月入库的 42 篇仍为零。按上述决定,这是有意保留的现状。

### 图注、表注的真实状况（入库存量）

带有 JATS 遍历产出的"标签: 图注"格式的论文:

| 路由 | 入库时间 | 论文数 | 带内联图注 |
| --- | --- | --- | --- |
| springer_api | 10-17 之后 | 13 | 13 |
| springer_api | 10-17 之前 | 246 | 0 |
| pmc_xml | 全部 | 109 | 2 |
| elsevier_api | 全部 | 357 | 0 |

图注内联是 10-17 的提交 `a782c5c` 加入的,之前入库的论文没有图注文字。Elsevier 解析器从来没有把图注写进正文,图注只进了下游不用的 `figures[]`。PMC 路由 10-17 之后的 9 篇里也只有 1 篇带图注,原因未查。

表注的处理此前就存在:JATS 表格带标签、标题和 `table-wrap-foot`,Elsevier 表格带标题、`ce:table-footnote` 和 `ce:legend`。前提是表格被解析器读到。

### 两处缺口与修复（`src/Providers/FullText/ApiExtractor.ts`）

1. **JATS `floats-group` 整块未读。** JATS 允许把图和表集中放在 `floats-group`,它与 `<body>` 平级,正文里只留交叉引用。解析器只遍历 `<body>`。109 篇缓存 JATS 里 11 篇用 `floats-group`;234 个表格中 200 个在正文、32 个在 `floats-group`、2 个在 `back`;8 篇论文的表格全部在正文之外。`floats-group` 的直接子节点只有 `fig`（54）和 `table-wrap`（34）两种,现在交给同一个正文遍历器处理,作为"Figures and tables"一节。Springer 与 PMC 路由共用这个解析器。
2. **Elsevier `ce:floats` 里的图注。** 原来的 `ce:floats` 循环只收表格,现在同时收图的 `ce:label` 与 `ce:caption`（保序解析),作为"Figures"一节写入 `markdown`。

### 验证

JATS,用当前解析器跑 173 篇缓存 JATS,改动前（去掉新增一节）与改动后:

| 项目 | 位置 | 总数 | 改动前 | 改动后 |
| --- | --- | --- | --- | --- |
| 图注 | 正文 | 622 | 99.8% | 99.8% |
| 图注 | floats-group | 54 | 0% | 100% |
| 表标题 | 正文 | 305 | 98.7% | 98.7% |
| 表标题 | floats-group | 34 | 0% | 100% |
| 表注 | 正文 | 179 | 98.3% | 98.3% |
| 表注 | floats-group | 15 | 0% | 100% |

Elsevier,用应用配置的 API key 与机构 token 实取 4 篇（不带机构 token 时返回 401）:

| DOI | 图 | 写入的图注 | 说明 |
| --- | --- | --- | --- |
| 10.1016/j.apradiso.2005.08.003 | 10 | 10 | 与旧路径图注逐条一致 |
| 10.1016/j.aed.2026.03.003 | 4 张有图注 | 4 | 新路径文本正确;旧路径文本乱序 |
| 10.1016/j.japh.2023.06.017 | 0 | 0 | |
| 10.1016/j.orcp.2025.03.001 | 0 | 0 | 2 张表 |

类型检查与改动文件的 lint 通过。

### 未覆盖与顺带发现

- **只对新入库生效。** 存量论文保留旧文本;按 DOI 去重,重新获取同一 DOI 不会重新入库。存量图注要补,需要一个结构化全文路径的重处理入口（`scripts/reextract-works.ts` 目前只处理 `pdf_ocr`）,而 Elsevier 与 Springer 存量要补就得重新调用出版社 API。
- **旧的 `figures[]` 在 Elsevier 路由上文本乱序。** `extractElsevierFigures` 用不保序解析取图注,行内元素被挪到开头,例如 `P OR GLP-1RA Funnel plot for publication bias assessment...`。`figures[]` 目前下游不用,不影响索引;以后做多模态时要改成保序解析。

## 发现二：HTML 路由的 image 对象是空壳（归入发现一的决定）

855 个 html_api image 对象全部没有本地文件（`Ingestion.ts` 传入空的 `imageMap`）。其中 336 个 caption 为空且零检索视图;519 个有 alt 文本转成的 `keywords` 视图。按"不提取不保存图片"的决定,这部分维持现状;336 个零视图空行无检索影响,仅占数据库行。

## 发现三：70 篇旧数据带 Springer/Nature 版权与参考文献污染（已修未重处理）

html_api 共 56,496 条视图,命中 `Rights and permissions` 1,230 条、`Google Scholar` 2,447 条、`Article / CAS / PubMed` 链接块 832 条;CSS 或脚本 4 条、cookie 1 条、付费墙登录提示 60 条。抽样确认是真污染,例如一条视图同时含图注、版权声明和脚注格式的参考文献条目。

当前代码已干净:`extractHtmlContent` 在两层 Defuddle 之前执行 `removeElements(html, NON_BODY_SELECTORS)`,排除列表含 Springer/Nature 的版权与参考文献容器。污染全部是旧数据,按入库月份 5 月 6 篇、6 月 56 篇、7 月 1 篇、9 月 7 篇、10 月 0 篇,共 70 篇。这与 BNCT 重提取时"XML/HTML 路径不重拉"的判断冲突,那次的依据（无巨型 chunk）经核实是对的,但污染症状存在。

下游过滤器在这里没有失职:版权标签的正则锚定整行,污染是嵌在图注后的行内文本;参考文献密度阈值要求通篇是引文,这些块是混合内容。

## 发现四：付费墙页面的摘要被当成全文入库（已核实）

最初发现的 32 篇正文不足 4,000 字符的 HTML 路由论文,`publisher_domain` 全是 `doi.org`。逐篇看页码与内容后确认不是短文:例如 475–502 页共 28 页的论文只存了 1,692 字符,内容只有两个块,一块是摘要,一块是 `Access this article: Log in via an institution    Institutional subscriptions`。32 篇里 31 篇含付费墙文字。

扩大到全库后范围约为原来的三倍:**96 篇 html_api 论文的视图含付费墙文字块**,31 篇在 4,000 字符以下,65 篇在以上。按每页字符密度区分（期刊页面正文约 3,000–4,500 字符）:

| 路由 | 有页码 | 平均字符/页 | <1000 | 1000–2000 | ≥2000 |
| --- | --- | --- | --- | --- | --- |
| publisher_html | 141 | 4,707 | 39 | 21 | 81 |
| elsevier_api | 136 | 4,952 | 0 | 3 | 133 |
| springer_api | 74 | 4,633 | 0 | 3 | 71 |
| pmc_xml | 47 | 10,511 | 0 | 3 | 44 |

这些论文本应进入 `abstract_only` 状态（库内已有 16 篇),但字数过了入库门槛。付费墙登录提示还被存成了可检索的证据视图。只有 141 篇有可解析页码,没有外推到全部 390 篇。

## 发现五：表格（部分核实;10-24 复核推翻 Springer 结论,见后续）

用"正文提到 Table 1/2/I 但表格对象为零"交叉验证:

| 路由 | 无表格 | 其中正文提到表格 | 占无表格的 |
| --- | --- | --- | --- |
| publisher_html | 225 | 79 | 35% |
| springer_api | 95 | 56 | 59% |
| elsevier_api | 110 | 24 | 22% |
| pmc_xml | 21 | 3 | 14% |

正文提到表格也可能是引用别人的表或出现在图注里,PMC 的 14% 可作为误报的参照。`floats-group` 解释了一部分（缓存 JATS 中 7% 的论文表格全在正文外,新入库已修复）,但解释不了 Springer 的 59%。Springer 自家 API 返回的 XML 与 PMC 规范化版本的浮动体位置可能不同,需要取 Springer API 的原始响应确认。

## 发现六：正文召回

存储召回（库内检索视图,入库过滤之后）:

| 路由 | n | 平均 | 中位 | 第 10 百分位 | <0.80 |
| --- | --- | --- | --- | --- | --- |
| elsevier_api | 40 | 92.0% | 93.6% | 86.8% | 2 |
| pmc_xml | 26 | 93.0% | 98.2% | 81.4% | 1 |
| springer_api | 60 | 88.7% | 89.7% | 81.9% | 4 |
| publisher_html | 47 | 82.8% | 90.4% | 73.0% | 6 |

当前 JATS 解析器召回（173 篇,过滤之前,上下标还原后）:均值 97.8%,中位 98.8%,第 10 百分位 96.2%,低于 0.80 的 1 篇。不还原上下标时均值 96.5%。

同一批论文逐篇配对:

| 实际入库路由 | n | 库内存储 | 当前解析器 | 差距 | 10-17 前入库 |
| --- | --- | --- | --- | --- | --- |
| elsevier_api | 40 | 92.0% | 98.4% | 6.5 | 37 |
| pmc_xml | 26 | 93.0% | 97.8% | 4.8 | 24 |
| springer_api | 60 | 88.7% | 97.6% | 8.9 | 60 |
| publisher_html | 47 | 82.8% | 97.4% | 14.6 | 45 |

差距由几部分混合而成,本审计没有逐项拆开:入库时用的是 10-17 修复之前的解析器;入库过滤按设计删除致谢、基金、数据可用性、伦理等章节;Elsevier、Springer、HTML 路由的存储文本来自出版社版本而非这份 JATS;HTML 路由还叠加了付费墙部分提取。

对 Elsevier 与 HTML 路由,"当前解析器"一列测的是 JATS 解析器,不是这两条路由实际使用的解析器。它说明的是:**这些论文如果走 PMC JATS,能拿到更完整的正文**,HTML 路由差距最大。出版社 HTML 路由里有 220 篇论文带 PMCID,获取顺序是否应优先 PMC JATS,值得单独评估。

Elsevier 解析器本身的召回没有测。代码层面可见两处可能丢正文的路径:没有标题或标题超过 200 字符的 `ce:section` 会连同其段落被跳过;直接位于 `ce:sections` 下、不在任何 `ce:section` 里的段落不会被遍历。实际发生频率未测量。可行的测法是对 40 篇有 PMC JATS 的 Elsevier 路由论文实取 Elsevier XML,以 JATS 为标准答案打分;这需要 40 次机构访问,未做。

## 顺带确认：一处文档已过期

`2026-10-18-fulltext-channel-audit.md` 记录 PMC XML 恢复走 `requirePdfText=true` 并列为路由限制。当前 `FullTextExtractor.ts` 调用 `parsePmcXml(await response.text(), pmcid)`,用默认值 `false`,全仓库没有传 `true` 的调用点。

## 本次审计过程中被推翻的结论

审计过程中先后给出的四条判断,后来被数据推翻,保留在此避免被引用:

1. **"API 路由图注没丢,Elsevier 335/357 含图注"——错。** 当时按 `Fig.` / `Figure` 关键词计数,把正文里的"见图 2"也算了进去。按"标签: 图注"格式精确计数后,Elsevier 0/357,Springer 只有 10-17 之后的 13 篇。
2. **"存储召回被上下标渲染格式压低"——对存储文本不成立。** 库内只有 53 条视图用 `^()` 写法,还原后存储召回不变。这项格式差异只出现在当前解析器的输出里。
3. **"出版社 HTML 路由丢表格最严重"——只对一半。** 按正文提及交叉验证,按比例最高的是 Springer API。
4. **"32 篇疑似部分提取"——范围低估。** 4,000 字符这条线只抓到三分之一,含付费墙文字的是 96 篇。

## 后续（10-23 晚—10-24）

### 用户决定

- **保留原有获取顺序与降级逻辑**(10-24)。重处理曾改成"PMC 来源的论文只从 PMC 重取、失败不降级"(`5a8d474`),用户否决:网页能取到就该用,降级正是为此存在。已用 `0154dbc` 完整撤回,重处理与首次入库走同一个 `tryExtractFullText`。改进方向是各来源本身的提取与获取,不是路由。
- 图片不提取、不保存;图注、表注进索引(10-23,见发现一)。

### 存量重处理入口(仅开发用)

`scripts/reextract-works.ts --source html_api`,逻辑在 `Services/Ingestion/Reextraction.ts`(`47a26ee`)。按首次入库的获取顺序重取;`--dry-run` 只出差异;重取失败时用库内文本判断是否付费墙预览,`--demote` 时降为 `abstract_only`。提速(`94ecc75`):并发 4、全局请求间隔 1 s(先占位再等待)、dry-run 抓取缓存(键含 `src` 与 docext 源码树状态、设置和论文标识,24 h 过期)、写入沿用入库管线的 embedding 批量 flusher;同一批前后结果一致。

付费墙预览判定(`aeae27a`、`691356c`、`52ef31b`):页面含出版社访问提示,且去掉摘要、注释/要点/术语表等非正文块、图表说明和非证据章节后正文不过门槛。检索端把出版社界面章节(Access this article、Rights and permissions、About this article 等)当作非证据(`9e0eb7b`)。

已写入正式库(写前备份 `work/fulltext-jats-eval-20261023/app-before-reextract-20261024.db`):样本 5 篇更新;付费墙批 11 篇更新、28 篇降级;污染批 38 篇更新、5 篇降级、17 篇跳过;Elsevier 6 篇更新。写后逐篇核对视图数等于向量数。

### Springer API 日配额

Springer 批 dry-run 时 API 返回 429 "You have exceeded your API request limit",`Retry-After` 27,892 s,约在日本时间 09:00 重置(推断为 UTC 0 点的日配额)。配额用尽后按原顺序降级到出版社网页:257 篇里 128 篇走了 API,129 篇走了网页(link.springer.com 78、nature.com 51)。这是降级在正常工作;当时网页没有表格,下面已修。

### 网页提取修复(10-24)

| 来源 | 表格丢在哪 | 修复 | 验证 |
| --- | --- | --- | --- |
| Springer Nature 网页 | 每张表在单独的 `/tables/N` 页面 | 从正文里的表格链接逐页读取,放回原位(`7378eac`) | 14 篇有 PMC JATS:网页表格 0 → 42/43,一篇 7 表 426 个正文单元格全部与 JATS 一致;付费墙页面正文里没有表格链接,不发额外请求 |
| 所有网页(Defuddle 前的表格保护) | 表格换成一个词的占位段落,只含一张表的短节(如附录)被当成"末尾空节"删除 | 占位改为单格表格,Defuddle 的删除规则看得到表格,标准化时拆开,Markdown 不变(`2644a6b`) | 78 个保存页面(84 张表)只有这一页变化,其余字节一致;该篇 4/4 |
| Taylor & Francis 网页 | 表格 HTML 在页内脚本数据 `tandf.tfviewerdata` 里,脚本在提取前被删 | 删脚本之前把表格放回按钮位置(`b962f69`),零额外请求,浏览器连接器路径同样受益 | 3 篇实取:0 → 1、1、3 张表,带表注 |
| PLOS 网页 | 网页只有表格图片 | 有表格图片时读一次页面链接的文章 XML,按表格 DOI 放回标题下(`f377cf8`) | 2 篇实取:0 → 6、0 → 1(各 2 个请求) |
| JATS 解析器(PMC 路由的 PLOS) | 表格在 `<alternatives>` 里,单元格被渲染成 "[unresolved formula]" | 也在 `<alternatives>` 内找表格(`123df00`) | 220 份缓存 JATS:表格 355 → 370/377,PLOS 6 篇 8 → 23/23 |

MDPI 网页对应用 HTTP 客户端返回 403 Access Denied(Akamai);ACS、OUP、Wiley 同样不可直接取。这些按原顺序走其他来源,不做反爬对抗(教训 #47)。

### 网页正文与 JATS 持平(修正发现六的读法)

此前测得 Nature 网页正文召回 88–94%、JATS 96–98%,差距是指标偏差:

1. 标准流把上标引用号连写进前一个词(`behaviors12`),网页文本是 `behaviors [12]`,每处引用都让附近几个 5-gram 失配。
2. Europe PMC 的 JATS 把致谢、作者贡献、基金、利益冲突放在正文节里,网页路径按设计删除这些节。

两侧同样处理后(去掉纯数字 token、去掉词尾数字;标准流去掉上述非证据节),Nature 4 篇:网页 97.3%,JATS 97.4%;Springer/BMC 10 篇:网页 96.9%,JATS 97.0%。剩下的差异是伦理与知情同意声明、作者邮箱、关键词,都属按设计删除。**网页路径没有需要修的正文缺口。** 脚本:`work/fulltext-jats-eval-20261023/tmp/html-vs-jats-fair.mts`(保存页面离线评测)。

### 表格缺失重新核对(推翻发现五的 Springer 结论)

发现五按"正文提到 Table 1/I"交叉验证,但 SQL `LIKE` 不区分大小写("suitable i…" 也算),又把 "Supplementary Table 1" 算了进去。改为大小写敏感、排除 Supplementary/Supplemental/Extended Data/Additional file/Online Resource 后:

| 路由 | 无表格 | 原规则 | 严格规则 |
| --- | --- | --- | --- |
| elsevier_api | 110 | 24 | 1 |
| springer_api | 97 | 56 | 2 |
| pmc_xml | 42 | 16 | 2 |
| publisher_html | 145 | 65 | 44 |
| 无获取记录(多为 9 月 BNCT 批量导入) | 231 | 158 | 103 |

API 路由基本不丢表格。Springer 批 dry-run 经 API 重取的 128 篇里 72 篇无表格,重取后仍无,严格规则下其中 0 篇提到正文表格:这些论文只有补充表格。丢表格集中在网页入库的 147 篇:PLOS 34、MDPI 26、Nature 20、ACS 17、T&F 8、OUP 8、Wiley 5、Frontiers 5,其余零散。PLOS、Springer Nature、T&F 的网页提取已修;Frontiers 当前提取器能取到表格(保存页面 2/2),是旧数据。

## 下一步(10-24 更新)

1. **重处理其余批次。** 先 dry-run、核对缩水与降级,再写入、写后核对:Springer 257 篇(配额已重置,网页降级现在也有表格);PMC 路由 107 篇(按原获取顺序重做 dry-run);Elsevier 约 351 篇;出版社网页其余。网页入库缺表格的 147 篇已于 10-24 写入 139 篇,见 `2026-10-24-tables-captions-notes-audit.md`。
2. ~~图形摘要显示为 "[unresolved formula]"~~ 10-24 已修(`813b692`):只含图片的 `<alternatives>` 不再输出公式标记。
3. **旧版 Springer 页面的 "Open Access" 许可声明**作为一条文本证据入库(每篇一条)。可用许可句式的内容规则过滤,注意不要误删混在同一块里的正文。
4. **Elsevier 解析器召回**仍未测,方法同上(约 40 次机构访问,需用户同意)。
5. 原"获取顺序:有 PMCID 的论文是否优先走 PMC JATS"按 10-24 用户决定关闭,不改获取顺序。

## 挂着的问题（11-02 从 CLAUDE.md「持续 · 全文提取质量」移入）

发现问题或抽检时按出版社 / 版式修，保留原获取顺序与降级、只改各来源本身（10-24）。仍挂着：

- 本地 PDF：长尾字形（`docs/reports/2026-10-22-pdf-glyph-repair.md`）；表头混入标题、横排表；引文块后段落错位。单元格换行拆行搁置（教训 #70）。
- 本地 PDF 段落断在句中（11-02 用户发现，bioRxiv `10.1101/2025.04.02.646946`，10-23 重提取，v20 缓存；段落拼接代码此后未改，现行代码同样）：
  - 跨页 / 跨栏不合并：`ParaSplit.spatiallyAdjacent` 不同页直接判否，`crossPage` 字段从未使用。现行代码重提取另外 4 篇 bioRxiv，每篇跨页断段 3–11 处；这篇 16 处。
  - 段尾短行合不回段落：版面模型把段落最后一行单独框出时，`tryMergeTextBlocks` 的宽度差条件（`|w1−w2| < min(w1,w2)`）拒绝合并（实例：宽 224 对 487、145 对 487）。这篇 33 处，另外 4 篇为 0，取决于版式。
  - 这篇 287 个正文块中有 110 处断在句中。11-02 已修（OCR 缓存 v21，新入库生效）：300 篇对照集上被拆开的段落从 29.8% 降到 11.8%，段落边界合并不变。见 `docs/plans/2026-11-02-paragraph-continuation.md`。
- 网页 / API：CMAJ 未实测；旧 Springer 页面的许可声明被入库。上下标空格与 ScienceDirect 链接残留 11-01 已修，新入库生效。
- `docs/reports/2026-10-18-fulltext-channel-audit.md` 中 `requirePdfText=true` 一段已过期。
