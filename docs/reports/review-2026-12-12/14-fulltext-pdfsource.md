# 出版商全文抽取、HTML 清洗、PDF 来源与下载提供方 审查报告

范围：`src/Providers/FullText/**`、`src/Lib/FullText/**`、`src/Lib/Html/**`、`src/Providers/PdfSource/**`、`src/Providers/Download/**`。基线 HEAD `76380914`（main）。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 2 |
| P2 | 10 |
| P3 | 11 |

总体评价：XML 与 HTML 均走 fast-xml-parser / linkedom，没有手写正则解析结构化数据的主路径问题，provider 之间没有互相导入，取消信号与 `withRetry` 的接线整体正确。主要问题有三类。第一，占位符回填用 `String.replaceAll(token, string)`，`$` 序列会改写表格与 TeX 文本。第二，JATS 顺序遍历丢弃 `list`、`boxed-text` 等整块容器。第三，PDF 来源路由有几处与数据不符：模板键 `nature`、`bmc` 在 DOI 前缀表中不存在，`link.springer.com` 黑名单自我矛盾，`packSectionText` 合并后页码归属错误。

**验证方式**：下列标注「已运行复现」的发现，都用 `tsx` 或 `node` 脚本在仓库之外的临时目录跑过，脚本直接导入仓库代码。唯一一次例外：第一个探针曾临时写入仓库根的 `.probe1.ts`，随即删除，`git status` 已确认该文件不存在。`git status` 里另有 5 个未跟踪文件（`DB`、`Registry`、`Types`、`check`、`svc`），修改时间早于我的探针，不是我创建的。未访问外网，因此涉及外部站点真实行为的条目标了置信度。

## 发现

### [FT-01] P1 · A Bug · 占位符回填用字符串替换，`$` 序列改写表格与 TeX 文本

- 位置：`src/Lib/FullText/ArticleHtmlCleaning.ts:393`（`restoreTables`）、`:272`（`restore`），受影响的写入点在 `:252`（`protect`）。
- 证据：
  ```ts
  for (const [token, table] of tables) markdown = markdown.replaceAll(token, `\n\n${table}\n\n`);
  ...
  markdown = markdown.replaceAll(token, replacement);
  ```
  `replaceAll(string, string)` 的第二个参数按 `$$`、`$&`、`` $` ``、`$'` 解释。
- 已运行复现：
  - 表格单元格 `<td>$&nbsp;5,000</td>` 回填后变成 `…<td>CITEMINETABLE6d44…END#160;5,000</td>`。`$&` 被替换成匹配到的占位符本身，原文丢失，内部占位符泄漏进证据文本。
  - PMC 图片 alt 里的 `\begin{document}$$ \alpha = 1 $$\end{document}` 经 `protect` 后回填成 `$ \\alpha = 1 $`，`$$` 塌成 `$`。
  - `node -e` 另验证 `"A TOK B".replaceAll("TOK","x$'y $`z")` 会把 `TOK` 之后与之前的整段文本插进替换结果。表格单元格出现 `US$'000` 这类写法就会触发，这时整篇文档的尾部被复制进表格。
- 触发路径：`extractHtmlContent` → `prepareArticleHtml` → Defuddle → `prepared.restoreContent(result.content)`（`HtmlContentExtractor.ts:205,218`）。所有 HTML 抽取都经过，包括 PMC、Frontiers 和浏览器连接器。
- 后果：含美元金额或带 `$$` 的 TeX 公式的页面，表格与公式文本被静默改坏或污染。这是证据引擎的核心产物，且不会报错。
- 建议：两处改成函数替换，`markdown.replaceAll(token, () => table)`。
- 置信度：高（已运行复现）。

### [FT-02] P1 · A Bug / 原则 13 · JATS 顺序遍历丢弃整块容器（`list`、`boxed-text`、`disp-quote`、`statement`、`def-list`、`table-wrap-group`、`fig-group`）

- 位置：`src/Providers/FullText/JatsXml.ts:229-273`（`extractJatsSectionsOrdered` 的 `visit`）。
- 证据：`visit` 只处理 `sec`、`p`、`table-wrap`、`disp-formula`、`fig` 五种标签，其余标签既不取文本也不递归：
  ```ts
  if (tag === "sec") {…} else if (tag === "p") {…} else if (tag === "table-wrap") {…}
  else if (tag === "disp-formula") {…} else if (tag === "fig") {…}
  ```
- 已运行复现：在同一个 `<sec>` 里分别放入上述 7 种容器，各带一个唯一标记词，经 `parsePmcXml` 后 7 种全部丢失（`DROPPED`）。
- 触发路径：`FullTextExtractor.tryPmcFallback` → `parsePmcXml` → `parseSpringerContent`。Springer OA API 与 `scripts/discourse-corpus.ts` 也走这里。`sec` 的直接子元素 `list` 在 PMC 与 JATS 里很常见，如入排标准、方法步骤；`boxed-text` 是综述的要点框。放在 `<p>` 内部的 `list` 会被 `textOfPO` 读到，所以只有「`list` 直接挂在 `sec` 下」的情况丢失。
- 后果：静默丢失正文证据，而且通过 `accepted()` 的字数门槛后不会触发回退到 HTML。违反「外部数据先完整接收」（原则 13）。
- 建议：在 `visit` 里加分支。`boxed-text`、`disp-quote`、`statement`、`table-wrap-group`、`fig-group` 递归 `visit(val)`；`list` / `def-list` 逐项取 `p` 或 `term`+`def` 文本。
- 置信度：高（丢失已复现）。出现频率依据对 JATS 结构的了解，未用语料统计。

### [FT-03] P2 · A Bug / 原则 20 · `OA_PDF_TEMPLATES` 的 `nature`、`bmc` 键永远不会命中，PLOS 子刊 slug 也不对

- 位置：`src/Providers/PdfSource/OaDirect.ts:15-29`、`:74-80`。
- 证据：模板按 `getPublisherByDoi(doi)` 的规范化出版商 id 取键。
  ```ts
  bmc: (doi) => `https://link.springer.com/content/pdf/${encodeDoiPath(doi)}.pdf`,
  nature: (doi) => `https://www.nature.com/articles/${doi.replace("10.1038/", "")}.pdf`,
  ```
  `resources/doi-prefixes.json` 中 `10.1038` 与 `10.1186` 的 `publisher` 都是 `"springer"`；3232 个出版商 id 里没有 `nature` 或 `bmc`。已用脚本核对：`10.1038 → springer`、`10.1186 → springer`。
- 同一函数里 PLOS 模板：
  ```ts
  const m = doi.match(/^10\.1371\/journal\.([a-z]+)\./);
  return `https://journals.plos.org/plos${m[1]}/article/file?id=…&type=printable`;
  ```
  `pone` 能得到 `plosone`，但 `pcbi`、`pbio`、`pgen`、`pmed`、`pntd`、`ppat` 得到 `plospcbi` 等，而不是 `ploscompbiol`、`plosbiology`、`plosgenetics`、`plosmedicine`、`plosntds`、`plospathogens`。这一点我没能联网验证站点是否会重定向，所以只对「模板按 DOI 机械拼接」这一事实有把握。
- 后果：`docs/research/2026-11-25-round3-social-competitor-scan.md:62` 声称 Nature 直链「已在 OaDirect.ts 落地」，实际是死代码。对 Springer、Nature、BMC 论文，`oa_direct` 一律退到 Europe PMC / S2 竞速。命中模板的 PLOS 非 `pone` 论文会拿到一个很可能 404 的 URL，而且模板命中后直接 `return [url]`，不再尝试 Europe PMC 与 S2。
- 建议：先在 `getPublisherByDoi` 之前按 DOI 前缀（`10.1038`、`10.1186`）取模板，或把键改成 `springer` 并按前缀分支；PLOS 加 `pbio/pcbi/…` → 站点 slug 的映射。模板命中后与竞速结果合并返回多个候选。
- 置信度：`nature`、`bmc` 失效为高；PLOS slug 为中（未联网验证）。

### [FT-04] P2 · A Bug / 原则 20 · `link.springer.com` 整站黑名单在内容嗅探加入后已过时，并与自家 `bmc` 模板冲突

- 位置：`src/Providers/Download/FetchDownload.ts:13-22,37,69`。
- 证据：
  ```ts
  /** Hostnames that serve HTML login pages while claiming Content-Type: application/pdf */
  const PDF_URL_BLACKLIST = new Set(["link.springer.com"]);
  ...
  if (isPdfUrlBlacklisted(url)) throw new Error(`Blacklisted PDF host: …`);
  ```
  黑名单在 `9134e217`（2026-03-16）加入。按魔数识别 PDF 与 HTML 的 `sniffContent` 在 `90d2f5d8`（2026-04-26）才加入。它已经能拦下「声称是 PDF 的 HTML 登录页」，黑名单的前提不再成立。
- 触发路径：`headCheckPdfUrl` 对该主机恒返回 `false`（`:37`），`downloadWithFetch` 直接抛错。Unpaywall、S2、Europe PMC 给出的 `link.springer.com/content/pdf/…pdf` 全部走不通，只能依赖浏览器下载提供方。此外，`OaDirect` 的 `bmc` 模板指向该主机，自己把自己挡死。
- 后果：Springer 与 BMC 的 OA 论文无法经 fetch 路径下载。我没联网确认 OA 文章此刻能否匿名下载该 URL，这个事实依据是我对该站点的了解，没有当场验证。
- 建议：删除黑名单，让 `sniffContent` 与 `classifyHtmlBytes` 判定。若确有实测的登录页案例，改成按路径或响应特征排除，并在 `docs/plans/` 记录依据。
- 置信度：中。

### [FT-05] P2 · A Bug / 溯源 · `packSectionText` 合并跨页段落后沿用首段 `sourcePage`，切块后所有块都标成第一页

- 位置：`src/Lib/FullText/ObjectProjection.ts:184-198`（合并），`:24-26`（切块 `{ ...r, content: chunk }`）。
- 证据：
  ```ts
  const merged: ContentRegion = {
    ...open,
    content: `${open.content}\n\n${region.content}`,
    lines: [...open.lines, ...region.lines],
    ...
  };
  ```
  `sourcePage` 与 `bbox` 来自 `open`（首段），后续区域的页码被忽略。`splitOversizedRegions` 再把长文按 3000 字切开，每块继承同一个 `sourcePage`。
- 触发路径：PDF（`OcrAdapter`）每个区域带 `sourcePage = pageNum`。同一小节横跨 3–6 页时，合并后的区域与其所有切块都标成第 3 页。`EvidenceBuilder.ts:159-185` 把 `sourcePage` 当作 `pageNum` 展示和引用。
- 后果：证据卡显示的页码对后面的内容是错的，违背「事实性陈述须可溯源至原文段落」。`src/Types/Retrieval.ts:142` 注释写明 `sourcePage` 是「Verified physical page」，`docs/plans/2026-10-20-extraction-audit-fixes.md:37` 规定「没有可信单页范围时 `sourcePage` 为 null」。合并跨页段落恰好违反这一约定。
- 建议：合并时若 `region.sourcePage !== open.sourcePage`，把 `sourcePage` 置 `null`（或以后引入页范围）。
- 置信度：中高。我读到的是代码，没能在探针里跑 `projectRegions`（资源根目录在脱离应用的环境下未设置）。

### [FT-06] P2 · A Bug / 原则 9 · SciHub 把「部分镜像不可用」的结果当作「DOI 不存在」写入会话级负缓存

- 位置：`src/Providers/PdfSource/SciHub.ts:107-108,161-167`。
- 证据：
  ```ts
  const available = allMirrors.filter((m) => !isMirrorOnCooldown(m, now));
  ...
  if (blockedCount === ranked.length) { recordAllMirrorsFailed(Date.now()); }
  else { recordSuccess(); doiResultCache.set(doi, null); }
  ```
- 触发条件：只要不是「全部可用镜像都 blocked」，就把 `null` 写进缓存，缓存键只有 `doi`，没有 TTL，容量 500，生命周期是守护进程。具体情形：
  - 8 个镜像里 7 个超时（`blocked`）、1 个返回 `not_found`。
  - 6 个镜像在冷却中被 `available` 排除，剩下 2 个都返回 `not_found`。两种情形下，被跳过或失败的镜像并未查询过这个 DOI，却已把结果缓存为「不存在」。
- 次要问题：同一分支调用 `recordSuccess()`，重置 `globalFailureCount` 与全局冷却，所以多数镜像宕机的一轮扫描会清掉退避状态。
- 建议：只有在「所有被查询的镜像都明确返回 `not_found`、且没有任何冷却中被跳过的镜像」时才写负缓存；有 `blocked` 或被跳过的镜像时不缓存。负缓存加 TTL。`recordSuccess()` 只在真有镜像成功响应时调用。
- 置信度：高（逻辑直接）。

### [FT-07] P2 · A Bug · `stripDoctype` 的正则在无内部子集的 DOCTYPE 后会吞到文档中第一个 `]>`

- 位置：`src/Providers/FullText/PublisherXml.ts:26-28`。
- 证据：`xml.replace(/<!DOCTYPE[\s\S]*?]>/, "")`。典型 JATS 的 DOCTYPE 以 `">` 结束，没有 `[…]`，懒匹配会一直找下去，直到正文里第一个 `]>`（例如 `<![CDATA[…]]>` 的结尾，或文本里的 `]>`）。
- 已运行复现：
  - DOCTYPE 后面有 `<tex-math><![CDATA[…]]></tex-math>` 时，`stripDoctype` 的输出变成 `<?xml …?></tex-math> more</p>…`，前部 front 与正文被整段删掉，`parsePmcXml` 返回「PMC article identity mismatch」。
  - 正文文本里有 `[a]> b` 时，fast-xml-parser 抛 `Cannot read properties of undefined (reading 'addChild')`。
  - 文档里没有任何 `]>` 时正则不匹配，DOCTYPE 原样留下，解析正常。
- 影响与调用链：`parsePmcXml`、`parseSpringerContent`、`jatsTablesByDoi` 都调用它。抛出的异常被 `tryPmcFallback` 的 try/catch 接住并以 debug 级别记录，随后退回 HTML，没有崩溃，但本来可用的 JATS 全文丢失。
- 不确定点：我没有在仓库里找到带 DOCTYPE 的真实 Europe PMC 响应样本，不确定线上响应是否带 DOCTYPE，也不确定出现 `]>` 的频率，所以只有机制确认。
- 建议：锚定在序言处，只删 `<!DOCTYPE …>`，并区分是否有内部子集：`/^\s*(?:<\?xml[^>]*\?>\s*)?<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>/`。替换时保留 XML 声明。
- 置信度：中（机制已复现，触发频率未知）。

### [FT-08] P2 · A Bug · Elsevier 顺序抽取静默丢弃 ≤50 字符的小节和无标题嵌套小节

- 位置：`src/Providers/FullText/ElsevierXml.ts:212,244-254`；回退路径 `:99-105`。
- 证据：
  ```ts
  if (text.length > 50) { sections.push({ heading, text, path }); … }   // :250
  if (heading.length < 2) heading = label.length >= 2 ? label : (loose ?? heading);  // :244
  ```
  嵌套小节调用时 `loose` 为 `undefined`；标题和标签都缺失时 `titled` 为 `false`，整个小节的文本不入库。JATS 对应函数 `extractJatsSectionsOrdered` 没有这个长度门槛，同一类型的两条路径行为分叉（教训 #56）。
- 已运行复现：构造 `ce:section`（有标题）下含 `ce:para "Dose was 5 mg daily."`（≤50 字符）的子节，以及无标题嵌套 `ce:section` 的 `ce:para`，两者在 `sections` 与 `markdown` 里都不存在。
- 后果：短的引导句（如「结果见表 2。」）和无标题小节里的段落被丢弃。丢弃发生在抽取层，下游没有告警。
- 建议：去掉 `> 50` 门槛，或与 JATS 路径统一阈值并说明依据；无标题嵌套小节沿用父标题，像 JATS 的 `title || heading` 那样。
- 置信度：高（已运行复现）。真实出现频率未统计。

### [FT-09] P2 · 安全 · 「SSRF guard」只校验协议，不校验目标地址和重定向

- 位置：`src/Lib/Acquisition/UrlValidation.ts:4-9`；调用点 `FullTextExtractor.ts:73-78`、`FetchDownload.ts:32`、`DownloadDispatch.ts:25`。
- 证据：`validateDownloadUrl` 只检查 `http:` 或 `https:`。`FullTextExtractor.ts:72` 的注释写「SSRF guard」，实际不拦 `127.0.0.1`、`169.254.169.254` 或内网地址。`http.fetch` 默认 `redirect: "follow"`，最多 10 跳，`fetchWithNodeTls` 的每一跳都不再校验。
- 触发路径：URL 来自第三方元数据（S2 `openAccessPdf`、Unpaywall `url_for_pdf`、搜索结果的 `landingPageUrl`），以及 Sci-Hub 镜像页面里的 `iframe src` 或 `<a href>`（`SciHub.ts:221-236`，由镜像页面内容决定）。这些值先经 `downloadPdf` 再进 `downloadWithFetch`，或进入 `extractHtmlViaHttp`，都只做协议检查。
- 后果：项目已有云端部署（`docs/plans/completed-archive.md:132` 记录了阿里云 Ubuntu 与远程鉴权），元数据里可以带内网 URL 或指向内网的重定向，引发服务端请求。本机桌面版里同类 URL 可以打到 `127.0.0.1:3000` 的守护进程（只读 GET，写入需要 POST）。
- 我没有找到文档说明这是已接受的取舍。
- 建议：解析主机名并拒绝回环、链路本地、私有网段，在 `fetchWithNodeTls` 的每一跳重复检查，按需放开桌面版的 localhost 白名单。
- 置信度：中（威胁模型取决于部署形态，代码事实确定）。

### [FT-10] P2 · B 性能/内存 · fetch 下载没有大小上限，整个响应读进内存

- 位置：`src/Providers/Download/FetchDownload.ts:78-98`。
- 证据：
  ```ts
  const buffer = await response.arrayBuffer();
  ...
  const sniffed = sniffContent(bytes);   // 嗅探在读完整个响应之后
  await writeFile(savePath, Buffer.from(buffer));
  ```
  不看 `Content-Length`，也不流式读取。`Services/BrowserConnector/Bridge.ts:16` 已有 `MAX_PDF_BYTES = 100 * 1024 * 1024`，但 fetch 路径没有对应约束（同类路径行为不一致，教训 #56）。
- 后果：超大文件或恶意流式响应在超时（默认 20 s，`AbortSignal.timeout` 覆盖响应体）内能占满带宽并驻留内存；若多个下载并发，内存峰值叠加。嗅探发现是 HTML 时，整个响应体已经读完。
- 建议：先读前若干字节做嗅探；用 `Content-Length` 与流式计数设上限（例如沿用 `MAX_PDF_BYTES`），超限即中止；以流方式写入文件。
- 置信度：中。

### [FT-11] P2 · C 规范 / 原则 5 · `OaDirect` 内联 S2 请求，绕开 `Clients/SemanticScholar.ts`，无 `withRetry`，429 静默

- 位置：`src/Providers/PdfSource/OaDirect.ts:50-69`。
- 证据：
  ```ts
  const resp = await http.fetch(`https://api.semanticscholar.org/graph/v1/paper/DOI:…?fields=openAccessPdf`, { timeout: 6_000, signal });
  if (!resp.ok) return null;
  ```
  `Providers/CLAUDE.md` 规定外部 API 一律经 `withRetry` + `shouldRetry`，预期失败须告警。`Clients/SemanticScholar.ts` 已有封装（`s2Headers`、API key、401/403 回退、`openAccessPdf` 字段）。未带 API key 的 S2 匿名调用很容易返回 429。
- 后果：S2 限流或 403 时直接返回 `null`，既不重试也不记录原因；API key 配置对此路径无效；与搜索提供方并行维护两份 S2 调用逻辑。
- 建议：在 `Clients/SemanticScholar.ts` 增加按 DOI 取 `openAccessPdf` 的函数，沿用其 key 与回退逻辑，`OaDirect` 调它；对 `!resp.ok` 至少 warn 状态码。
- 置信度：高（规则对照明确）。

### [FT-12] P2 · C 规范 / A Bug · Wiley TDM 只认 302，凭证被拒或限流时静默返回 null

- 位置：`src/Providers/PdfSource/WileyTdm.ts:21-38`。
- 证据：
  ```ts
  if (response.status === 302) {
    const location = response.headers.get("location");
    if (location != null && location.length > 0) return location;
  }
  return null;
  ```
- 问题：
  - 401、403、429 与其他状态都落到 `return null`，没有任何日志。`Providers/CLAUDE.md` 要求「凭证被拒」要记录告警。令牌失效时每篇论文都静默失败。
  - 只接受 302，301、303、307、308 都被当作失败。我不确定 Wiley TDM 实际使用哪些重定向码，这一点没有联网核实。
  - `Location` 若是相对路径，未按响应 URL 解析。
- 建议：对非重定向状态 warn 状态码（401/403 明确点出令牌被拒）；接受所有 3xx 重定向码，并用 `new URL(location, url).href` 解析。
- 置信度：静默失败为高；重定向码范围为低。

### [FT-13] P3 · A Bug · 实体被解码两次：fast-xml-parser 先解一次，`clean()` 又解一次

- 位置：`src/Providers/FullText/PublisherXml.ts:35-49,60,79-81`；`src/Lib/Html/HtmlEntities.ts:3-9`。
- 证据：解析器配置 `processEntities` 与 `htmlEntities: true`，`#text` 已是解码后的文本；`clean()` 再调用 `decodeHtmlEntities`。`HtmlEntities.ts` 的注释强调「一次解码，`&amp;lt;` 得到 `&lt;`」，管线却解了两次。这是 2026-05-29 审计时 `processEntities: false` 那个前提改变后留下的残余（原则 20）。
- 已运行复现：源 XML 文本 `write the tag as &amp;lt;br&amp;gt; in HTML and AT&amp;amp;T.` 经 `parsePmcXml` 得到 `…<br> in HTML and AT&T.`，按 XML 语义应为 `&lt;br&gt;` 与 `AT&amp;T`。
- 影响：只在正文含字面实体样文本时发生，生医文献里少见，但会改变用户可见的原文。
- 建议：对 XML 文本路径提供不再解码的 `clean`，只保留空白折叠。
- 置信度：高（已运行复现）；影响面小。

### [FT-14] P3 · C 规范 · 失败原因被压成 `null` 或只写 debug，`attempts` 里得不到真实原因

- 位置：`src/Providers/FullText/HtmlContentExtractor.ts:112-124,127`；`FullTextExtractor.ts:157-163,277-292`（`quiet: true`）；`ApiExtractor.ts:41-52,66-91`。
- 证据：`extractHtmlViaHttp` 对 403、404、超时、非 HTML、Cloudflare 挑战页全部 `return null`，只有 `log.debug`；调用方 `accepted(null)` 得到通用的 `"no article text"`。`attempt` 用 `quiet: true`，API 失败也不会 warn。`FullTextExtractor.ts` 里 `attempts` 注释写的是「so a caller can say why full text failed」，这条链路没有传下真实原因。
- 后果：Elsevier 或 Springer 凭证失效时每篇论文都只是静默落到 HTML；排查时看不到 401/403/429。违背「降级须 warn 并记录原因」。
- 建议：让 `extractHtmlViaHttp` 返回 `Result`（带状态码或类别），`attempt` 里传出；凭证类失败（401/403）改为 warn，限流可降级为 info。
- 置信度：高。

### [FT-15] P3 · B 性能 · 同一份 XML 与 HTML 被重复解析，全部在事件循环上同步执行

- 位置：
  - `JatsXml.ts:352,115,125`：`parsePmcXml` 的 `parser.parse` 一次，再进 `parseSpringerContent`，那里 `parser.parse` 和 `orderParser.parse` 各一次，共 3 遍，每遍都先执行 `stripDoctype`。
  - `ElsevierXml.ts:80,94`：`parser.parse(xml)` 整篇解析，仅用于取 `dc:title`、`dc:description`、`pii`（回退路径恒为空，见 FT-18）。
  - HTML：`withLinkedTables`（`removeElements` 解析加序列化，再 `linkedTablePages` 解析）、`withPlosTables`（`plosArticleXmlUrl` 解析）、`extractHtmlContent`（`inlineEmbeddedTables`、`removeElements`、`prepareArticleHtml`）、Defuddle 自己再解析，一页前后约 5–6 轮解析与序列化。
- 实测：构造 2.48 MB 的 JATS，`parsePmcXml` 耗时 211 ms；linkedom 对 0.4 MB 页面解析约 36 ms，序列化 5 ms，二次解析约 24 ms。大篇 PMC（5–10 MB）折算约 0.4–1 s 的同步阻塞，且不让出事件循环。
- 建议：Elsevier 的标题等从 ordered 树中取，去掉整篇 plain 解析；`parsePmcXml` 把身份检查并进 `parseSpringerContent` 共用一次解析结果；HTML 路径复用同一个 `document`，不要反复 `parseHTML`。
- 置信度：中（耗时数据来自合成样本）。

### [FT-16] P3 · B 性能 · linked table 逐个串行请求，且 30 s 步骤超时会丢掉已取得的整页

- 位置：`src/Providers/FullText/HtmlContentExtractor.ts:165-181`。
- 证据：最多 100 个表格页，循环内逐个 `await http.fetch(...)`，每个带 `timeoutMs`（默认 15 s）。步骤级 `deadlineMs = 30_000`（`FullTextStep.ts:33`）通过 `signal?.throwIfAborted()` 中断整个抽取。
- 后果：表格很多的 Springer 或 BMJ 页面，串行请求累计超过 30 s 时，主页面已经取回的正文也被一并丢弃，退到 PDF；本来可以只丢表格、保留正文。`FullTextStep.ts` 注释自述最长 15.6 s，所以这是少数大表格文献的尾部风险。
- 建议：用有限并发（如 4）取表，或在步骤超时时带着已抓到的表继续渲染；不要把表格抓取的超时算进整页抽取的失败。
- 置信度：低到中。

### [FT-17] P3 · A Bug · 子域名匹配用未锚定的正则，`stemcell.com` 会命中 `cell.com` 策略

- 位置：`src/Providers/FullText/PublisherStrategies.ts:123-131`，域名正则如 `/cell\.com/`、`/nature\.com/`、`/wiley\.com/`。
- 已运行复现：`getStrategiesForDomain("stemcell.com")` 与 `"novocell.com"` 返回 `api:elsevier_api,html`；`"notnature.com"` 返回 `api:springer_api,html`；`"mdpi.com.evil.example"` 返回 mdpi HTML 策略。
- 后果：未知站点被套上 Elsevier 或 Springer 的 API 策略，浪费一次 API 调用（占用付费配额），并使用错误选择器。
- 建议：`domain === d || domain.endsWith("." + d)`，用 `PUBLISHER_STRATEGIES` 的键本身比较，不必再用正则。
- 置信度：高。

### [FT-18] P3 · C 规范 · 死代码与不可达回退

- `Selectors/*.ts` 共 15 个文件，除 `body[0]` 外的 `title`、`abstract`、`figures`、`references` 选择器在 `src` 与 `scripts` 里没有读取方（`grep` 仅见 `FullTextExtractor.ts:176` 与 `BrowserConnector/Html.ts:43` 读 `body[0]`）。
- `canExtractFullText`（`FullTextExtractor.ts:253`）仅在 `index.ts` 导出，无调用方。
- `extractJatsSections`（`JatsXml.ts:182`）只在 `orderedBody == null` 时调用，此时 plain 解析的 `body` 也是空，必然返回 `[]`。`ElsevierXml.ts:102-105` 的 `xmlGet(...) ?? findNested(...)` 里 `xmlGet` 永远返回对象（至少 `{}`），`??` 右侧永远不执行；`ordered` 找不到 `ce:sections` 时 plain 树里也找不到。
- 附带发现：`extractJatsReferences`（`JatsXml.ts:328-334`）用 plain 树的 `back["ref-list"]`，`ref-list` 不在 `isArray` 列表里，出现多个 `ref-list` 时是数组，`(refList).ref` 为 `undefined`，已运行复现为 `REFS multi 0`、`REFS single 1`。`ExtractedFullText.references` 在 `Services` 内没找到消费方，所以影响很小。
- 建议：删除未读取的选择器字段与类型成员、`canExtractFullText`、两个不可达回退；`references` 若不需要则删，若需要则改用 ordered 树。
- 置信度：高（引用检索）；`references` 无消费方的结论为中。

### [FT-19] P3 · C 规范 · 未配置 API 凭证时每篇论文都 warn 一次

- 位置：`src/Providers/FullText/FullTextExtractor.ts:157-161`。
- 证据：`log.warn(… "API provider … not configured — skipping")`，对 `nature.com`、`springer.com`、`sciencedirect.com`、`cell.com`、`thelancet.com` 的每篇论文都触发。
- 后果：这是用户未配置时的正常状态，却刷屏 warn，淹没真正的告警。`CLAUDE.md` 规定「缺凭证加载时 disable + warn」，是启动时一次。
- 建议：降为 debug，或在设置加载时一次性提示；同时在 `attempts` 里记一条 skip 原因。
- 置信度：高。

### [FT-20] P3 · D 原则 8、12 · 下载重试靠错误消息子串判断，HEAD 校验不接收 `signal`

- 位置：`src/Providers/Download/FetchDownload.ts:30-60,105-112`。
- 证据：
  - `shouldRetry` 用 `msg.includes("is not a PDF")`、`msg.includes(": 403")`、`msg.includes(": 404")` 判断，而这些消息正是同一文件里拼出来的（原则 12：不从自然语言反解析）。401、410 等永久性错误仍会重试。
  - `headCheckPdfUrl(url, timeoutMs)` 没有 `signal` 参数（原则 8）。`PdfSourceDispatch` 竞速模式下，落败方的 HEAD 请求在取消之后仍会跑到超时（≤5 s）。
  - HEAD 网络错误时 `return true` 只写 `debug`（`:56-59`），属于未告警的降级。
- 建议：抛带 `status` 字段的结构化错误（可参考 `responseError`），`shouldRetry` 按状态码判断；`validate` 回调签名加 `signal`。
- 置信度：中。

### [FT-21] P3 · C 规范 · SciHub 页面解析：同一页面解析 4 次，兜底用正则匹配 HTML

- 位置：`src/Providers/PdfSource/SciHub.ts:221-236`。
- 证据：`querySelectorAttr` 每次都 `parseHTML(html)`，连续 4 次；之后用 `html.match(/<a[^>]+href=…\.pdf…/i)` 取链接。`src/Lib/Html/HtmlParser.ts:3` 的注释自己写「Replaces regex-based HTML manipulation (lesson #31)」。
- 附带风险：`<a href=….pdf>` 取到的是页面里第一个 `.pdf` 链接，可能是侧栏或相关文章，且之后只校验是不是 PDF，不校验是不是这篇论文。
- 建议：解析一次，在同一个 `document` 上依次 `querySelector`，包含 `a[href$='.pdf']`；`location.href=` 脚本片段保留正则（DOM 无法解析）。
- 置信度：中。

### [FT-22] P3 · A Bug（低置信度）· `splitAtBoundaries` 在最后一级没有硬切，超长无标点文本会产生超过 3000 字的块

- 位置：`src/Lib/FullText/ObjectProjection.ts:114-145`。
- 证据：`greedySplit(oversizedLine, SENTENCE_END_RE, max)` 最后一级没有 `onOversized`，`buf.length === 0 && part.length > max` 时落到 `buf += part`，整段原样放进一个块。
- 触发：一段超过 3000 字且没有 `.!?。！？` 加空白的文本，例如缺空格的 PDF 文字或长基因列表。
- 后果：超长块进入嵌入请求，可能被嵌入服务截断或拒绝。我没有构造实际样本，概率低。
- 建议：最后一级加按字符数的硬切并在词边界回退；需先确认 `splitOversizedRegions` 的上限契约（`MAX_REGION_CHARS`）是否被下游依赖。
- 置信度：低。还需要核对下游嵌入器对超长块的处理。

### [FT-23] P3 · C 规范 · API 提供方拼 URL 时 DOI 未编码

- 位置：`src/Providers/FullText/ApiExtractor.ts:43,68,84`。
- 证据：
  ```ts
  const url = `${endpoint}/doi/${doi}`;
  const url = `${endpoint}?q=doi:${doi}&api_key=${apiKey}`;
  ```
  同目录的 `Unpaywall.ts`、`WileyTdm.ts`、`OaDirect.ts` 都对 DOI 做 `encodeURIComponent` 或 `encodeDoiPath`。DOI 含 `#`、`?`、`&`、`;` 时请求目标会改变；Springer 的查询串里 `&` 还可以注入额外参数。
- 后果：少数 DOI 请求错误或查不到。
- 建议：Elsevier 用路径编码，Springer 用 `URLSearchParams`；不要把 `api_key` 放进手拼的字符串。
- 置信度：中。

## 已检查未发现问题的方面

- **取消信号与重试**：`Unpaywall` 的 `withRetry` 传了 `signal` 并用 `shouldRetry` 排除 `AbortError`；`downloadWithFetch` 同样；`OaDirect` 与 `SciHub` 的竞速在 `raceFirstSuccess` 后 `signal?.throwIfAborted()`，失败方的 `AbortError` 被 `raceFirstSuccess` 吃掉，没有未处理的拒绝。`extractHtmlViaHttp`、`withLinkedTables`、`withPlosTables`、两个 API 提取函数的 `catch` 里先 `signal?.throwIfAborted()` 再降级。
- **依赖方向与自包含**：`Lib/FullText`、`Lib/Html` 没有导入 `Providers`；`Providers/FullText` 只依赖 `Clients/EuropePmc` 与注册表（`getApiExtractor`）；`OaDirect` 只导入 `Clients/EuropePmc`；provider 之间没有互相导入。`ApiExtractor` 的穷举 `switch` 是文档化例外，未报告。
- **结构化数据解析**：XML 用 fast-xml-parser，HTML 用 linkedom，内嵌 JSON（`EmbeddedTables.ts`）经 Zod 校验，没有 `JSON.parse(...) as T`。`HtmlContentExtractor.parseMarkdownSections` 的正则是对自己生成的 Markdown 取标题，可接受。
- **`.meta({ publishers })` 路由**：`wiley_tdm` 的 `publishers: ["wiley"]`，`doi-prefixes.json` 中 Wiley 的 27 个前缀含 `10.1002`、`10.1111`、`10.1113`；`isScopeMismatch` 对未知出版商（`null`）默认跳过，与 `ProviderScope.ts` 的注释一致。`validateProviderScope` 启动时校验出版商 id。
- **空 catch**：范围内只有 4 处 `catch {`，`PublisherStrategies.ts:140`（URL 解析失败返回 `[]`）、`FullTextExtractor.ts:75`（SSRF 拦截并 warn）、`SciHub.ts:244`（回退到镜像源）、`FetchDownload.ts:19`（URL 非法视为黑名单），都有后续处理，无静默吞错。
- **文件大小**：范围内最大文件 `ObjectProjection.ts` 403 行，低于 600。
- **表格渲染**：`tableRowsToMarkdown` 对列宽（256）、`rowSpan`、`colSpan` 有上限，冲突时整表放弃并回退为纯文本。
- **类型转换**：`PublisherXml.ts` 与 `JatsXml.ts`、`ElsevierXml.ts` 中有约 60 处 `as PONode` / `as unknown[]` 用于遍历 fast-xml-parser 的动态树，仓库规范禁止的是 `as any` 与 `JSON.parse(...) as T`，这里没有；可以用一个 `isPONode` 守卫统一收口，但属于风格，未列为发现。
- **未联网验证**：PLOS、Frontiers、MDPI 的直链模板（Frontiers 的 `/journals/articles/{doi}/pdf` 路径缺少期刊 slug，MDPI 用 DOI 后缀作路径）、Wiley TDM 的实际重定向码、Springer OA 的匿名下载行为。这些需要在有网络的环境下按 `Providers/CLAUDE.md` 的验证清单第 3 条实测。
