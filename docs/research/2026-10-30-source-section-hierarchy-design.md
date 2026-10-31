# 原文章节编号与完整标题路径：全来源调查及添加建议

日期：2026-10-30。状态：调研完成；10-30 先搁置，11-01 用户决定放弃（见 §8），未实施。以下建议保留供将来重新评估。范围：当前已接线的全文来源、对象存储、读取 / 检索、快搜 / DR 与共享来源抽屉。

## 1. 目标、约束与事实

用户要求调查全来源如何处理，并说明怎样添加。预期体验：引用段落上方显示来源实际提供的“上级标题 → 当前小节”，保留原文编号；图表仍显示各自图题 / 表题。定位用途不要求改检索算法或生成论文结构树。

- 用户已定：不按顺序编造编号；存量不批量回填或重提取；沿用现有获取顺序及降级路径。
- 当前事实：XML、HTML、在线 OCR 最终都可进入 `MarkdownToRegions`；只存当前 heading。native PDF 则独立产出平面 regions，不能靠修改 Markdown 转换器自动补齐。
- 需要纠正的旧假设：早期讨论把 OCR 能识别标题与已有完整层级混用。当前 docext 接口没有标题级别、PDF 标签树或书签树字段；完整 PDF 层级需要额外能力及验证。
- 待验证：各出版商真实 DOM 的编号样式和层级稳定性、在线 OCR 输出级别是否准确、本地 PDF 可用标签树的比例。本次没有宣称全部站点实时验收通过。

本机只读统计：2,284 篇 works，`html_api` 1,492、`pdf_ocr` 670、`abstract_only` 122；`html_api` 合并了 XML/API/HTML，不能拿它统计各具体接口的成功率。121,237 个 evidence objects 的 `raw_payload` 中，`sectionPath` / `sectionContext` 均为 0。162 个 reextract-cache 文件保存 4,661 个已转换 region，663 个有单个 `sectionHeading`，没有结构化标题路径；这些缓存不等于原始 XML / DOM 备份。

## 2. 全来源处理矩阵

“可保留”指来源格式和当前入口有条件提供，未表示所有文章都具备完整信息。

| 来源 / 入口 | 当前处理与丢失点 | 建议保留方式及边界 |
| --- | --- | --- |
| Elsevier API：ScienceDirect / Cell / Lancet，含 DOI 前缀路由 | `ce:section` 递归后压平；有 `ce:section-title` 时丢 `ce:label`；无直接正文的父节不产生记录 | 递归时把 label、title、id、祖先栈附到内容片段；父节无正文仍保留在后代路径内 |
| Springer / Nature Open Access JATS API | `parseSpringerContent` 共用 JATS 解析；只读取 sec/title，未保留 sec/label 和父级栈 | 按 sec 嵌套保留路径；标题 / 编号单独存储，不能依赖标题正文自带编号 |
| PMC / Europe PMC 标准 JATS fallback | 独立获取 fullTextXML，共用同一 JATS 解析；同样压平 | 与 Springer 共用结构解析；同时支持附录、仅 label 的节和无名 sec |
| PMC PDF-text JATS | `preformat-type=pmc-pdf-text` 切出页 / 行范围，生成 “PMC PDF …” 标题 | 页 / 行属于定位器；不得当作原文章节或完整标题树 |
| MDPI、PLOS、Frontiers HTML | HTTP → 正文 selector → Defuddle Markdown → regions | 在正文范围读取实际 heading rank；保留标题文本中的编号；不以 DOM id 的数字替代编号 |
| Nature、Springer、BMC HTML | 同上；DOM 还可能提供嵌套 section / data-title | 优先真实标题节点及已核对的正文 section；不能把所有容器嵌套深度都当章节级别 |
| ScienceDirect、Cell / Lancet HTML | API 失败后可走共享 HTML 路径 | 采用正文 HTML 的结构；不能把 API 中丢失的 label 假设为可从 HTML 自动补回 |
| Wiley、Taylor & Francis HTML | 正文 selector + 共享 HTML 提取 | 保留 h1–h6 / 合法语义 heading；具体模板或 CSS 生成编号需单独核对 |
| OUP、ACS、RSC（Silverchair selector）HTML | 仍进入同一 HTML 提取器 | 与通用 HTML 契约一致；图题 / 表题不可误入章节栈 |
| IEEE HTML | 策略存在，共用 HTML 提取 | 只保留实际取得的正文结构，不承诺付费墙 / 动态正文取得成功 |
| arXiv / ar5iv HTML | 按 URL 或 arXiv id 路由至 HTML 提取 | 保留可见节号及 heading 结构；文题不重复计入正文路径 |
| PMC HTML fallback | XML 不可用后共享 HTML 提取 | 与普通 HTML 一致；与 JATS 结果不做未经验证的跨版本路径拼接 |
| 未知出版商 generic HTML | Defuddle 通用模式，内容选择及层级保留不保证 | 保留实际输出，不能恢复已被删除的节点；必要时标为部分路径 |
| 浏览器连接器提交 HTML | 服务端仍调用共享 `extractHtmlContent`，并非另一套正文解析器 | 与 HTTP 共享字段及逻辑；浏览器快照未包含的 CSS 伪元素编号不得猜补 |
| PaddleOCR PDF | 页面 Markdown 拼接后调用 `markdownToRegions`；接口自身可能完成 title leveling | 保留服务输出的级别与编号，来源标为 OCR；跨页保留栈，但不能保证级别等于出版原文 |
| MinerU PDF | ZIP 中 Markdown / 图像 / 页定位信息 → 同一转换器 | 保留 Markdown 层级；页 / bbox 继续由 metadata 标注，不用页码构造章节 |
| GLM-OCR PDF | `md_results` → 同一转换器，另有结构化 pages 辅助页定位 | 保留服务实际返回的层级；当前无 Markdown 时会报错，不能把未接入的 pages 兜底当成已有能力 |
| local_docling / native docext PDF | MuPDF 文字 + PP-DocLayoutV3；paragraph_title / 字体启发式 → Section-header；普通正文 caption 通常为 null | 先保留标题块文字 / bbox / 物理页；最近标题只能标为 flat / 识别结果。完整层级需验证真实 PDF 标签或明确编号，不靠字号直接宣布完整 |
| 本地上传、下载 PDF、连接器下载 PDF、Zotero 有 PDF | 获取入口不同，最终使用配置的上述 PDF/OCR 管线 | 无需为入口各建一套章节算法；统一在实际提取器和 region 契约处理 |
| abstract-only、无全文记录 | 有摘要，没有原文正文结构 | 显示“摘要”来源类型，路径留空，不虚构 Methods / Results 等章节 |
| ClinicalTrials / FDA / 其他领域数据库记录 | typed evidence、字段定位或冻结记录，不属于论文章节结构 | 保留原记录的字段定位；不套用论文编号和标题栈 |

代码依据：`PublisherStrategies.ts` 的当前域名表；`FullTextExtractor.ts:44`、`:261`；`HtmlContentExtractor.ts:184`；`Services/BrowserConnector/Html.ts:20`；`PaddleOCR.ts:47`、`MinerU.ts:112`、`GlmOcr.ts:98`；`LocalExtractor.ts:67`、`:602`；`packages/docext/src/types.ts:1`、`:72`。

## 3. 复现与容易遗漏的反例

本次用现有公开解析函数做只读合成输入验证，没有调用模型、出版商接口或重写数据库：

1. Elsevier：父节 `3. Mechanisms` 无直接正文，子节 `3.4. Boron-delivering agents` 有正文 → 当前只得到子节纯标题，父标题和两级编号均丢失。
2. JATS 同样结构 → 当前结果相同。去掉子节 title、只保留 `<label>3.4.</label>` 后，子正文甚至被归到父节 `Mechanisms`。
3. Markdown `## 3.` → `### 3.4.` → `#### 3.4.1.` → `## 4.` → 当前各段只记录当前标题；文本中的编号还在，父级链和 level 均不保存。

因此仅在最终字符串上拆编号、从已有扁平 sections 重建树，无法覆盖无正文父节、无名 sec、重复标题、超过六级 XML。JATS Publishing 允许 label-only；Archiving 还允许 label 与 title 同时缺失。[官方 Publishing 规则](https://jats.nlm.nih.gov/publishing/tag-library/1.4/element/sec.html)、[Archiving 规则](https://jats.nlm.nih.gov/archiving/tag-library/1.4/element/sec.html)。

HTML 的 heading rank 表达层级，但页面也有导航 / 侧栏，且实际模板可能跳级。应只在已选定正文范围维护标题栈，遇到跳级保留已知节点和原 rank，不补“缺失的父标题”。[W3C heading 说明](https://www.w3.org/WAI/tutorials/page-structure/headings/)。

PDF 的正文标题、PDF 结构标签和书签是不同证据。当前 native 只暴露字形、字体、几何、版面标签与阅读顺序。MuPDF 上游有收集结构标签的能力，但本项目没有暴露这条路径，且未验证当前依赖版本及学术 PDF 覆盖率；不能写成已支持。[MuPDF structured-text API](https://github.com/ArtifexSoftware/mupdf/blob/master/include/mupdf/fitz/structured-text.h)、[PDF Association 标题及失败案例](https://pdfa.org/techniques-for-accessible-pdf-headings/)。

## 4. 推荐的统一数据契约

在 `Types/Retrieval.ts` 定义一份 Zod schema，各路传同一个可选 `sectionContext`。以下是形状建议，字段命名尚未定版：

```ts
sectionContext?: {
  path: Array<{
    title: string | null;
    label: string | null;
    level: number | null;
    sourceId?: string;
  }>;
  source: "xml" | "html" | "ocr_markdown" | "pdf_tags" | "pdf_layout";
  hierarchy: "explicit" | "partial" | "flat";
}
```

- `path` 从上级到当前节；XML 的 level 来自真实嵌套，HTML / Markdown 保留原 rank。XML 深度不受 Markdown 六级限制。
- label 只在来源明确单独提供时填写。HTML / OCR 标题已有 `3.4. …` 时可完整保留在 title，label 留空，避免再次拼接编号；不靠出现顺序算编号。
- 无名 XML 容器可保留 `title=null`、`label=null` 的结构节点和 id / level；展示跳过空文字，并标记可显示路径不完整，不能沿用父名冒充本节标题。
- `explicit` 只描述该提取来源明确给出了层级；`ocr_markdown` 仍显示其 OCR 来源，不暗示已经人工核对。缺级 / 结构矛盾用 partial，只有当前或附近标题用 flat；完全没有依据时省略整个字段。
- `caption` 保持现有语义：表格是表题、图片是图题；章节上下文独立存。暂保留旧 `section` 字符串供旧数据展示，不把它当完整路径。
- sourceId 是原节点身份，不保证可直接拼成出版社网页锚点；只有核对过的 URL / anchor 映射才能提供跳转。

### 4.1 XML / HTML / OCR 的接入方法

XML 推荐在 `extractElsevierSectionsOrdered` / `extractJatsSectionsOrdered` 递归时传祖先栈，给有序内容片段附结构上下文；父节点没有正文也进入栈。标准 JATS 与 PMC 复用该逻辑，同时覆盖 label-only、无名节、附录和非正文浮动表图。

需要同步修改 `fullTextRegions`：当前“有整篇 markdown 就优先解析”会再次丢掉 sections 的新增结构。建议让带结构上下文的有序片段逐段复用现有表格感知的 `markdownToRegions`，传入初始上下文；普通 HTML / OCR Markdown 则继续整篇解析并维护 heading 栈。不要复制第二套表格 / 图注解析器，也不把任意深 XML 强压回六级 Markdown。

HTML 先在正文 DOM 中收集标题 rank、原 label / text、id 和已知 section 关系，再确保 Defuddle 转换后的片段仍能携带这些信息。普通 h1–h6 可沿用 Markdown 栈；必须靠 DOM 关系才能区分的同级标题或 CSS 编号，按出版社实际模板验证，不能靠标题文本相同做全局匹配。HTTP 与 Connector 共用这条逻辑。

在线 OCR 用服务真实输出的 Markdown rank，并保留 source=ocr_markdown。跨页保持标题栈；图 / 表标题继续走现有 caption 识别，不能压栈。标题栈修改须同步处理代码围栏、标题里的 inline 标记、段落拆分与多页合并，避免将代码或图注当原文章节。

native PDF 建议分两层：先保存标题文字及可核对的页面 / bbox，给安全匹配的后续正文提供 flat / 附近标题；再单独验证 PDF 标签树或明确编号层级。字体大小、加粗和 paragraph_title 只能作为识别线索。书签不能单独决定所有段落归属，浮动图表也不能仅按离哪个标题近来认定原章节。

`Body`、`Figures and tables`、`PMC PDF printed page …` 等代码生成标签继续作为分组 / 定位说明，不进入“原文章节路径”。浮动表图若仅按首次引用段落就位，可以记录该显示上下文，不能把它宣称为作者原始所属章节。

### 4.2 存储与下游接线

推荐先把结构化字段保存在 `evidence_objects.raw_payload.sectionContext`，由统一 Zod schema 解析；现有表和 JSON 承载能力已经足够，当前展示需求无需专门建章节表或新增数据库列。retrieval view metadata 可作为派生投影，不能成为另一份独立真相。

| 环节 | 必须贯通的改动 |
| --- | --- |
| 提取、后处理、缓存 | `ContentRegion`、FullText sections；PostProcessor / ParaSplit / 超长 region 拆分和续表合并保留上下文；ContentStore、OCR cache、ReextractionCache 接受新字段 |
| 投影、对象读取 | `ObjectProjection.ts:154` 保存 JSON；按 objectId 批量取回、校验；不可为每个候选增加一次查询 |
| 检索、MCP / DR 工具 | `CandidateEvidence`、LocalRetrieval、`RetrievalResults.ts:7` / `RetrieveResult`；`PaperRepository.ts:358` 的 read_paper 路径也要补，不能只做 search_library |
| 快搜实时及历史 | `EvidenceBuilder.ts:47` / `:163` / `:285`、`SseEvidenceEvent`、持久化 contexts 和 `Replay.ts` 还原路径；追问冻结来源一起传递 |
| DR 工具结果、注册表及检查点 | `DrEvidenceItem` / tool results 到 EvidenceRegistry 的每条构造路径及 checkpoint schema，避免 Zod 在未声明处剥掉新字段 |
| DR 最终快照 | `Writer.ts:1507` 的 evidenceRegistryToChunks 与 `:2707` 的 assembledRefs 手动挑字段，必须显式保留；引用内容前 500 字的截取不能裁掉独立定位元数据 |
| 前端来源面板 | `report-references.ts:80`、`note-sources.ts:67` 优先结构化字段；旧前缀解析仅用于旧记录。`SourceInspector.tsx:176` 共用标题路径展示，表图来源也应显示路径 |

本次建议先保持 embedding / FTS / reranker 输入及 chunk ID 规则，避免把展示功能混进检索质量改动。路径首先是独立元数据；以后若希望把完整路径加入检索文本，再另做质量 / token 成本比较，不宣称本次已带来召回改进。

### 4.3 展示与旧数据

共享来源抽屉按父到子完整换行显示，避免一行省略掉中间级别。论文标题已在抽屉顶部，不重复加入路径。当前小节可加粗；原 label 和 title 通过统一 formatter 拼接，保持大小写和原文，不翻译成推测的标准 IMRaD 名称。

例如合成输入可显示 `3. Mechanisms → 3.4. Boron-delivering agents`。用户截图那篇论文的真实父标题尚未恢复，不能用本例替代它。只有 `Boron-delivering agents` 的旧对象继续显示已有字符串。

缓存按实际改变的解析 / 投影阶段更新版本。旧 processed-region 缓存即使 schema 校验通过，也不能被当作“已完成新层级提取”；缺字段仍为未知。更新版本只作用于用户正常触发的新处理，不启动全库重跑。旧 DR 快照保持冻结，不能悄悄关联后来改变的论文对象来补写路径。

只有从原始 XML、DOM、带结构的 Markdown 或 PDF 重新取得可靠证据，才可能修复缺失路径。现有 162 个 reextract-cache 主要是转换后的 regions，不能普遍恢复上级信息。实施时保留用户既定的“新入库正确，存量不批量回填”边界。

## 5. 建议实施顺序与验收

| 阶段 | 范围 | 完成标准 |
| --- | --- | --- |
| 1. 契约与闭环 | Zod、raw_payload、读取 / 检索结果、快搜 / DR / 追问、共享抽屉、缓存版本；同时保持旧数据可读 | 一条带完整结构的合成证据，在实时、刷新、续跑、最终报告及笔记中路径一致，无字段静默剥离 |
| 2. 结构化来源 | Elsevier、Springer / PMC JATS 解析及 structured sections → regions 入口 | 父节无正文、label-only、无名 sec、深层嵌套和正文 / 表图顺序通过；源无编号时绝不生成编号 |
| 3. HTML 与在线 OCR | 共用 Markdown 栈、正文 DOM 映射，HTTP / Connector、PaddleOCR / MinerU / GLM 同契约 | 每个真实模板至少一个可访问样本，另有缺级 / 同名 / CSS-only 标签反例；OCR 结果保留其来源限定 |
| 4. native PDF | 先验证 flat 标题关联，再验证标签树 / 真实编号是否足够 | 双栏、跨页、浮动图表、扫描件、混合字号的实际 PDF 通过归属核对；无法恢复时继续 flat / 留空 |

阶段 1–3 应作为一个功能的完整数据迁移验收，不宜只上线抽屉或只修改 Elsevier。阶段 4 可以先保持明确的能力边界，不能将它写成“所有来源均有完整路径”。本报告不提供未经实现验证的工时承诺。

验收样本至少包含：

1. 三层路径、有编号与无编号、父级无直接正文、重复标题但不同 sourceId。
2. JATS label-only、title / label 同时缺失的合法 Archiving sec、附录字母编号、XML 超过六层。
3. HTML 先降级再回到同级标题、导航 h2、文题 h1、同级 h 标记但明确嵌套的正文 section。
4. 图题 / 表题也被标成 heading、浮动表图放在首次引用段落、未引用的 floats-group。
5. Markdown 围栏中的 `#`、行内格式、跨页 OCR、caption 邻接规则保持正确。
6. 原生 PDF Title / Section-header、双栏续段、跨页、不同字号、书签与正文不完全对应。
7. 大段 / 续表拆分后上下文不丢；旧缓存 / 旧对象 / 旧 DR 继续可读且不冒充完整层级。
8. read_paper、search_library、快搜实时 / 回放、追问、DR 检查点 / 研究笔记 / 引用抽屉全覆盖，检查无 N+1 查询。

## 6. 证据账本与反例检查

| 关键判断 / 推荐 | 直接证据及类型（查看：2026-10-30，首轮查看含 10-29） | 反例 / 限制 | 适用性及来源质量 |
| --- | --- | --- | --- |
| XML 必须在递归时保存祖先 | `ApiExtractor.ts:519`、`:772`；合成 XML 复现；JATS 官方 sec 规则 | 无正文父节点、label-only、匿名 sec；扁平列表无法事后恢复 | 当前 Elsevier / Springer / PMC 共用路径；高 |
| HTML / OCR 保留已给出的 rank | `HtmlContentExtractor.ts:204`、`:243`、`MarkdownToRegions.ts:197`；合成 Markdown；W3C heading 规则 | 无名 section、坏层级、导航和 CSS-only 编号；不能以 DOM 深度普遍代替层级 | 适用共用转换；真实出版商覆盖仍待逐站验证；中 |
| native PDF 不能宣称已有完整树 | `LocalExtractor.ts:602`、`:1010`；`docext/src/types.ts:1`、`:72`；PDF Association 失败案例 | 字体线索、heading 标签、书签不是同一层证据；当前接口未暴露树 | 本地 PDF 当前能力结论强；恢复策略仍待实测；中 |
| raw_payload 可承载独立字段 | `ObjectProjection.ts:154`、`ContentStore.ts:120`、`IngestionWriter.ts:130` | schema / 手工投影未同步会丢字段；JSON 不自动贯通所有读取 | 当前只做显示，无章节筛选需求；推荐质量中 |
| DR 与工具读取必须显式传递 | `RetrievalResults.ts:25`、`PaperRepository.ts:371`、`Writer.ts:1507` / `:2707`、前端两个前缀反解析位置 | 快搜改完不等于 DR 快照、read_paper、旧运行都完整 | 代码直接确认的接线范围；高 |
| 不用旧缓存猜父级 | 只读 SQLite 与 162 个 region-cache 扫描；原单篇审计 | 已转换数据无原结构；编号文本不等于已知父标题 | 当前库快照；随未来新提取而变化；高 |

反例检索包括 JATS sec 缺 title / label、HTML empty sections / 跳级、PDF 标题标签失败案例和 MuPDF 当前结构收集接口。检索后打开上述官方页面核对，方案已据此允许匿名节点、partial / flat 结果，并将 native 树恢复列为待验证；没有采用“每个 sec 都有标题”或“标题字号就能决定全树”的假设。

## 7. 来源、范围与当前状态

主要实现证据均为本次查看的当前代码。XML 三个入口虽然来源不同，共用两类结构解析；HTTP 与 Connector 共用 HTML 提取；三家在线 OCR 共用 Markdown 转 region。OpenAlex、Semantic Scholar、PubMed、Crossref 等论文发现源按最终取得的全文格式进入这些路径，无需各建一套章节算法。

- 原现场：[2026-10-29 单篇存储核对](../reports/2026-10-29-source-section-hierarchy-audit.md)。
- [NLM JATS Publishing sec](https://jats.nlm.nih.gov/publishing/tag-library/1.4/element/sec.html)：嵌套、label / title。
- [NLM JATS Archiving sec](https://jats.nlm.nih.gov/archiving/tag-library/1.4/element/sec.html)：无标题、无编号 section 的合法边界。
- [W3C WAI Headings](https://www.w3.org/WAI/tutorials/page-structure/headings/)：heading rank、章节切换及页面分区。
- [PDF Association Headings](https://pdfa.org/techniques-for-accessible-pdf-headings/)：标题结构标签、正确与失败示例。
- [MuPDF structured-text.h](https://github.com/ArtifexSoftware/mupdf/blob/master/include/mupdf/fitz/structured-text.h)：上游结构收集选项；master 页面不证明本项目已接入。
- 只读复现脚本及结果保存在本聊天工作目录 `work/check-section-hierarchy.mts`、`work/section-hierarchy-fixtures.json`；不属于产品代码。

当前交付是来源矩阵、最小统一契约、接线范围、实施顺序与验收集。没有更改提取 / 入库 / 检索 / UI 运行代码，没有重启后端，没有重处理旧库，也没有发起付费查询。实施方案仍为建议；native 标签树可用性和各出版社真实模板覆盖率应在实施验收中实测。

## 8. 用户决定：先搁置，后放弃

2026-10-30 用户：“实现有点困难，先搁置吧”。本项已从 `CLAUDE.md`「进行中」移到 [搁置清单](../plans/shelved.md)。全来源调查、复现结果与方案保留；停止推进实现，待用户明确重启时再评估范围。继续保留不推算编号、不批量回填旧数据的决定。

2026-11-01 用户决定放弃（"放弃吧"），移入 `CLAUDE.md`「放弃」。理由：代价覆盖全部全文解析器与整条数据链；本地 PDF 约 3 成拿不到可靠层级；存量不回填，现有论文永远只有扁平标题；回原文定位已有小节标题、PDF 页码跳转与原文摘句。唯一有价值的子需求是知道段落出自「结果」还是「讨论」（影响证据分量），只需「所在章节类型」标签，不需要编号与完整路径；若 DR 复查发现因此误判，再单独评估。本调查保留备查。
