# 证据、查询与论文纯函数库 审查报告

范围：`src/Lib/Evidence/**`、`src/Lib/Query/**`、`src/Lib/Paper/**`（HEAD 76380914，main）。
方法：通读范围内全部文件；对每条发现用 `tsx` 在隔离脚本里实际运行，或对 `data/app.db` 只读查询（`sqlite3 -readonly` / `better-sqlite3 readonly`）核实。未修改仓库文件。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 2 |
| P2 | 10 |
| P3 | 5 |

总体评价：范围内代码类型安全和结构规范，没有 any、`as unknown as`、空 catch，依赖方向正确，文件均未超 600 行。主要问题出在三类地方。第一，同一概念存在多份并行实现（DOI、标题、一作姓氏的归一化），彼此行为不一致，已在真实库里造成重复论文。第二，几处对自然语言或标记文本的启发式处理在边界输入上失效（`"> "` 截断、`": "` 切分、`<a` 触发整段重序列化、`registered trials` 子串匹配）。第三，DR 重复证据折叠优化（`shownEvidence`）的前提被上下文压缩推翻（原则 20）。

---

## 发现

### [EVQ-01] P1 · A/B · `collapseRepeatedPaste` 的正则超线性耗时，且 `/api/queries` 的 question 无长度上限

- 位置：`src/Lib/Query/InputNormalize.ts:11-21`（正则在第 14 行）；调用方 `src/Types/Query.ts:92`（`queryBodySchema.question`，无 `.max`）、`src/Types/FollowUp.ts:9`（`.max(4000)`）。
- 证据：
```ts
const pattern = /(.{15,}?)(?:\s*\1){2,}/su;
for (let i = 0; i < 10; i++) { const next = text.replace(pattern, "$1"); ... }
```
- 实测（Node 24，英文随机词文本）：4 000 字符 228 ms，10 000 字符 1.5 s，30 000 字符 8.0 s，60 000 字符 11.1 s。在 5 万字符的双字母文本上约 2.5 s。
- 分析：
  1. 惰性 `.{15,}?` 加反向引用对每个起点尝试所有长度，复杂度约 O(n²)。它在 Zod `transform` 里同步执行，期间事件循环被阻塞，守护进程上其他 SSE 和请求都会停。
  2. 触发路径：`POST /api/queries`（`Routes/Queries.ts:85` 的 `zValidator("json", queryBodySchema)`）。用户或 MCP 客户端提交 1 万字以上的问题（例如把整段全文粘进问题框）即可触发。追问有 4000 上限，最坏约 0.2 s，影响小。
  3. 次要问题：规则会静默改写合法输入。实测把三行 `| Yes | No | N/A |` 的表格行折叠成一行。被改写后的问题会被存为 `originalQuestion`。
- 建议：在 `queryBodySchema.question` 加 `.max(N)`（与追问对齐），并把折叠算法换成线性实现（按行或按段哈希比较相邻重复块），不要用回溯正则。
- 置信度：高（耗时已实测）。是否会有超过 1 万字的真实输入，取决于使用习惯。

### [EVQ-02] P1 · A/D · `computeTitleFingerprint` 的一作姓氏取法与另外两处实现不一致，跨源去重失效并造成重复入库

- 位置：`src/Lib/Paper/WorkIdentity.ts:127-135`（第 133 行）。对照 `src/Lib/Paper/AuthorName.ts:6-14`（`familyName`）、`src/Lib/Evidence/EvidenceIdentity.ts:72-83`（`normalizeFirstAuthor`）、`WorkIdentity.ts:69-87`（`sameFirstAuthor`）。
- 证据：
```ts
const firstAuthor = normalizeMetadataAuthors(authors)[0]?.split(/\s+/).pop()?.toLowerCase() ?? "";
return createHash("sha256").update(`${norm}:${firstAuthor}`)...
```
- 实测同一标题下：
  - `["Eun Chul Cho"]` 与 `["Cho EC"]` 指纹不同（前者取 `cho`，后者取 `ec`）。
  - `["Nidhi Bharti"]`、`["Bharti N"]`、`["Bharti, Nidhi"]` 得到三个不同指纹。
  - `["Cho EC"]` 与 `["Smith EC"]` 指纹相同，两个不同的一作被当成同一篇。
- 真实库验证（`data/app.db`，3 772 篇）：
  - 一作为 PubMed 式 "Family INITIALS" 的有 651 篇（约 17%）。
  - 标题归一化后相同的 6 组中，有 5 组指纹不同，原因都是作者格式不同。其中 Moreno-Layseca（`Paulina Moreno-Layseca` 与 `Moreno-Layseca P`）和 Cho（`Eun Chul Cho` 与 `Cho EC`）是"有 DOI 的记录 + 无 DOI 的记录"，已作为两篇独立论文入库。
- 调用链：`computeTitleFingerprint` → `AcquisitionPipeline.ts:210`、`Ingestion.ts:303`、`MetadataOnly.ts:15,70`、`CorpusMatches.ts:16` → `IngestionRepository.findExistingWork`（`eq(works.titleFingerprint, fingerprint)`）。无 DOI 时只靠指纹去重。
- 后果：
  - 漏判：Crossref/S2 的 "Given Family" 与 PubMed/EuropePMC 的 "Family Initials" 混用时，同一篇论文被重复下载、OCR 和嵌入。这正是该指纹要解决的"跨源去重"。
  - 误判：只要标题（归一化后至少 10 字符）相同且首字母缩写相同，两篇不同论文会被合并，后者被当成已有而不入库。
- 违反：原则 5（并行实现）、教训 #22。一作姓氏现有三份互不一致的实现（这里、`normalizeFirstAuthor`、`familyName`），去重语义已经分叉。
- 建议：指纹统一使用 `familyName`（它处理 "Family Initials"），并把 `normalizeFirstAuthor`、`sameFirstAuthor` 一并收敛到同一个函数。指纹格式变化后需要迁移已存的 `title_fingerprint`（`yarn db:push` 之外还要一次回填）。
- 置信度：高（单元输入和真实库都已核实）。

### [EVQ-03] P2 · D(#20/原则 20) · 上下文压缩后 `shownEvidence` / `givenAbstracts` 不重置，会让 agent 引用已不在上下文里的原文

- 位置：`src/Lib/Evidence/EvidenceBlocks.ts:54-63`、`:21-29`；状态在 `AgentLoop.ts:83-84` 创建，压缩点在 `AgentLoop.ts:158-166` 与 `:453-460`；`ContextCompression.ts:308-312`（`messages.length = 0` 后只放摘要）。
- 证据：
```ts
if (shown.has(r.objectId)) { return `${label} ... | shown above, full text unchanged`; }
shown.add(r.objectId);
```
  `grep shownEvidence|givenAbstracts` 显示重置只发生在 `AgentLoop.ts:83-84`（循环开始），压缩后没有任何清理。
- 分析：该优化（`9b14b892`，10-24）的前提是"这段文本还在本 agent 的上下文里"。压缩（`COMPACTION_THRESHOLD = 0.75`）把旧轮次换成摘要，`serializeTurns` 还把每个 TOOL 结果截成 800 字符。压缩后同一 agent 再次检索到已展示过的 chunk，只返回一行 `shown above, full text unchanged`，而原文已不在上下文，agent 只剩摘要里的一行主题。`Study context: same paper as [E3]` 同样指向已被压缩掉的摘要。agent 可能据此引用没有读到原文的段落。
- 触发条件：单个 DR agent 的上下文用量达到 75%。`docs/research/2026-10-24-dr-cache-round-8.md` 记录过一次 E2E 未触发压缩，所以平时不暴露，但路径可达。
- 建议：`compactMessages` 返回 true 的两个调用点后清空 `ctx.shownEvidence` 与 `ctx.givenAbstracts`。更稳妥的做法是让 `compactMessages` 接收一个 `onCompacted` 回调。
- 置信度：中高（代码路径核实，未实际跑出压缩场景）。

### [EVQ-04] P2 · A · `cleanEvidenceText` 含 `<a` / `<img` 的文本会整段经 `innerHTML` 重序列化，破坏 `<`、`>`、`&`

- 位置：`src/Lib/Evidence/TextCleaning.ts:95-111`。
- 证据：
```ts
if (/<(?:a|img)\b[^>]*>/i.test(text)) {
  const { document } = parseHTML(`<div id="evidence-cleaning-root">${text}</div>`);
  ...
  text = root.innerHTML;
}
```
- 实测输出：
  - `Patients with p < 0.05 and R&D <a href="https://example.com/x">see</a> done. HR 1.2 > 1.` → `p &lt; 0.05 and R&amp;D see (https://example.com/x) done. HR 1.2 &gt; 1.`
  - `For 0 <a < 1 and b> 2 the bound holds.` → `For 0 <a 1="" <=""  and="" b=""> 2 the bound holds.</a>`
  - `... <5 mg` 的 `<` 变成 `&lt;`。
- 真实库（202 203 个 evidence_objects）有若干受害样本。3 个对象含 `&lt;`/`&gt;`/`&amp;`（例如 `<em&gt;*Ictalurus punctatus* &lt;/em&gt;`、`4&lt;315::AID-DEV2&gt;`）。5 个对象含 `=""`（`<summary 5="" of="" Doc="">`、`<key #1="">`）。还有 `<svg xmlns="" ...>` 的 potrace 路径数据留在检索视图里（3 个 `retrieval_views`）。
- 分析：Markdown 和 OCR 文本里的比较号、泛型占位符很常见（`n > 10`、`<key>`）。只要同一段里还有一个 `<a` 或 `<img`，整段就被当作 HTML 重序列化。后果是 FTS 词、嵌入文本和展示文本被转义或扭曲，原文不可逆损失。这个路径是唯一对"文本里含 HTML 标签"做处理的入口，调用点包括 `MarkdownToRegions.ts:103` 与 `ObjectProjection.ts:274`。触发率低（约 5/20 万），但损害的是证据原文。
- 建议：只替换命中的 `<a>`、`<img>` 节点本身，不要用 `root.innerHTML` 回写整段。可以用 `linkedom` 定位节点范围后对原字符串做区间替换。
- 置信度：高（行为和库内样本都已核实）。

### [EVQ-05] P2 · A/D · `legacyTextBody` 用 `lastIndexOf("> ")` 取正文，正文含 `> ` 时被截断，262 条有效视图被首轮过滤丢弃

- 位置：`src/Lib/Evidence/EvidenceViewPolicy.ts:42-45`，被 `:57`（`isLegacyShortViewEligible`）和 `:111` 使用；首轮过滤在 `src/Services/Query/EvidenceQuality.ts:21-23`（`filterShortChunks`），调用点 `LocalRetrieval.ts:160`、`QueryExecutor.ts:390`。
- 证据：
```ts
const idx = view.content.lastIndexOf("> ");
return idx >= 0 ? view.content.slice(idx + 2).trimStart() : view.content;
...
return body.length >= 30 && !isExtractionPlaceholder(body);
```
- 分析：上下文前缀是 `Title > Section: `，但正文里可能还有 `> `（`n > 10 particles).`、`HR > 1.5`、`U > G)`）。这时 `lastIndexOf` 取到的是正文内部那一处，后面不足 30 字符就被判为"过短"。该检查在权威正文检查（`evaluateEvidenceView`）之前运行，被丢弃的视图没有机会被重新评估。该文件自己的注释也写明这一级"只保留二值不变量"。
- 真实库（175 066 条 text lexical 视图）验证：1 097 条按此规则得到不足 30 字符。其中 162 条的真实正文不少于 30 字符，126 条不少于 100 字符，示例结尾为 `...core diameter ... ( n > 10 particles).`。这些视图永远不会被召回，约占 0.09%。
- 违反：原则 1（根因：用启发式猜前缀边界）。`EvidenceQuality.ts` 注释也写着"never infer offsets from punctuation"，这里恰好在推断。
- 建议：对 `lexical_text` 文本视图，首轮长度检查不要从 `content` 反推正文。可直接去掉该轮对可映射视图的检查，由 `evaluateEvidenceView` 统一判定（它的 `fallbackEvaluation` 已经包含同一检查）。
- 置信度：高。

### [EVQ-06] P2 · A · `splitContextPrefix` 遇到含 `": "` 的章节名会把章节名切断，正文开头混入章节后半段

- 位置：`src/Lib/Evidence/ContextPrefix.ts:46-60`（正则在第 52-55 行）。
- 证据：前缀格式是 `Title > Section: `，章节名本身也可能含 `: `。实测：
```
title = "Folate receptor targeted BNCT agents"
content = title + " > Methods: Study design: Patients were enrolled between 2010 and 2015."
splitContextPrefix(...) → { section: "Methods", body: "Study design: Patients were enrolled ..." }
content = title + " > Table 2: Baseline characteristics: | a | b |"
→ { section: "Table 2", body: "Baseline characteristics: | a | b |" }
```
- 影响范围：库内有 4 061 个文本对象与 3 629 个非文本对象的 caption 含 `: `（如 `Step 2: Development of the translational QSP model in mice`）。调用方 `MCP/Format.ts:118`、`Routes/Papers.ts:420`、`FollowUpPrompt.ts:190` 会把被截断的 section 和被污染的正文交给 MCP 客户端、前端和追问提示词。`EvidenceBuilder.displayBody` 因为用 `candidate.caption` 精确构造前缀，不受影响，说明正确做法已存在。
- 建议：这些调用方有 section（`caption`）可用时，统一走 `buildContextPrefix(title, caption)` + `startsWith` 的精确路径（`displayBody`），`splitContextPrefix` 仅作无 caption 时的兜底。
- 置信度：高。

### [EVQ-07] P2 · D(原则 5/#2) · DOI 归一化有 2 份实现加至少 6 处内联版本，行为不一致且无格式校验

- 位置：`src/Lib/Evidence/EvidenceIdentity.ts:28-39`（`normalizeEvidenceDoi`）、`src/Lib/Paper/DoiIdentity.ts:2-14`（`normalizeDoiIdentity`）；内联：`Providers/Search/OpenAlex.ts:153,256`、`Services/Library/References.ts:33,134`、`Services/Library/PaperRepository.ts:389`、`Services/Online/SearchDispatch.ts:360`、`Lib/Evidence/AbstractEvidence.ts:20-22`。
- 实测对比：

| 输入 | `normalizeEvidenceDoi` | `normalizeDoiIdentity` |
|---|---|---|
| `https://www.doi.org/10.1000/abc` | 原样返回整串 URL（当作 DOI） | `null` |
| `doi.org/10.1000/abc` | `doi.org/10.1000/abc` | `null` |
| `DOI: https://doi.org/10.1000/abc` | `https://doi.org/10.1000/abc`（先剥 URL 再剥 `doi:`，顺序错） | 可识别 |
| `http://dx.doi.org/10.1000/abc%28x%29` | 保留 `%28` | 解码为 `(x)` |
| `10.1000/abc.` | `10.1000/abc`（尾点被剥） | `10.1000/abc.`（保留） |

- 分析：`normalizeEvidenceDoi` 不校验 `10.\d{4,9}/`，任何非空字符串都会成为强身份键。`resolvePaperIdentities` 对强 ID 无条件合并（第 223-235 行），一条值为 `n/a` 或某种 URL 的 DOI 会把不相关论文并成一组。库内目前 `works.doi` 都以 `10.` 开头，所以暂未触发，但属于函数自身没有防御前提（#59）。内联版本只处理 `https?://doi.org/`，不处理 `dx.`、`www.`、`doi:` 前缀，与 `DoiIdentity` 的 `^(dx\.)?doi\.org$` 也不一致。
- 建议：保留一个入口（以 `normalizeDoiIdentity` 的严格校验为准，补尾部标点策略），其余全部改为调用它；`normalizeEvidenceDoi` 作为薄封装。内联 `replace` 全部替换。
- 置信度：中高（差异已实测；库内尚无触发数据）。

### [EVQ-08] P2 · D(原则 5/#20) · 标题归一化有三份实现（`normalizeEvidenceTitle`、`normalizedTitleKey`、`workTitleKey`），各有不同缺口

- 位置：`src/Lib/Evidence/EvidenceIdentity.ts:50-61`；`src/Lib/Paper/WorkIdentity.ts:27-33`、`:57-66`；另有 `Lib/Zotero/ZoteroItemScript.ts:70` 的第四份。
- 实测：

| 输入 | `normalizeEvidenceTitle` | `normalizedTitleKey` |
|---|---|---|
| `Effect of &lt;i&gt;in vivo&lt;/i&gt; exposure ...` | `effectofiinvivoiexposure...`（`&lt;` 被替成空格后字母 `i` 残留，与字面 `<i>` 版本不相等） | 与字面版本相等 |
| `BMI <25 kg/m2 versus >30 kg/m2 in surgery` | `...bmi30kgm2insurgery`（`<25 kg/m2 versus >` 被当标签整段删除） | `...bmi25kgm2versus30kgm2...` |
| `Role of &alpha;-synuclein` 与 `Role of α-synuclein` | `alpha...` 与 `α...` 不相等（未解码实体） | 同样不解码，但 `plainMetadataText` 会解码为 `α` 后两者相等 |
| `Role of ﬁbroblast ...`（连字） | 经 NFKC 得 `fibroblast` | 不做 NFKC，保留 `ﬁ`，与 `fibroblast` 不相等 |

- 分析：`WorkIdentity.normalizedTitleKey` 的文档明确说"标记与字符引用不属于标题"，`EvidenceIdentity` 的版本却用 `<[^>]+>` 当标签，会误删含 `<` 与 `>` 的科学标题。反过来，`normalizedTitleKey` 缺 NFKC，`title_fingerprint` 对连字、全角字符敏感。DR 去重（`resolvePaperIdentities`）和入库去重（指纹）因此对同一对标题可能给出相反结论。库内目前仅有 3 个标题含 `<`/`>`，实际影响小。
- 建议：合并为一个 `normalizeTitle`，管线是 `plainMetadataText` → NFKC → 小写 → 去非字母数字；`workTitleKey` 在它之上叠加冠词和复数处理。
- 置信度：中高。

### [EVQ-09] P2 · A/D(#31) · `isStudyLinkedPublication` 用去符号后的子串匹配短缩写，无关文献被判为研究关联

- 位置：`src/Lib/Evidence/EvidenceIdentity.ts:446-478`（第 451-465 行）。
- 证据：
```ts
const citation = normalizeIdentityToken(publication.citation);   // 去掉全部非字母数字并小写
const acronym = normalizeIdentityToken(trial.acronym);            // 至少 3 字符
...[...namedMarkers].some((marker) => citation.includes(marker))
```
- 实测：试验缩写 `ACE`，引用 `Smith J. Surface plasmon resonance of gold nanoparticles. Nature. 2015`（type=RESULT）与 `Lee K. Place of residence and outcomes. Lancet 2010`（type=DERIVED），都返回 `true`（`surface`、`place` 含 `ace`）。
- 次要：标题里的 `\b([A-Z][A-Z0-9-]{3,})\s+Trial\b` 对全大写官方标题（`RANDOMIZED Trial`）会把 `randomized` 当成标记。
- 后果：`linkedTrialIdsForPaper` 把这些论文标上 `linkedNctIds`，`formatEvidenceBlocks` 随后告诉模型"论文与登记库是同一研究，不算独立证据"（`EvidenceBlocks.ts:82-85`）。这属于把分类放在代码正则里（原则 12），且误判会改变综述中的证据独立性论断。
- 触发条件：试验有 3 字母缩写，且 CT.gov 参考文献里有标题含该字母串的文献。
- 建议：标记匹配改为在原始引用文本上做词边界匹配（`\b` + 区分大小写的缩写），不要在已剥离分隔符的串上做 `includes`。
- 置信度：高（已实测）。

### [EVQ-10] P2 · A · BibTeX 引用键对非拉丁作者和标题退化为只有年份，超过 26 个后键重复

- 位置：`src/Lib/Paper/CitationFormats.ts:123-145`、`:153-162`（第 161 行 `String.fromCharCode(96 + Math.min(seen, 26))`）。
- 证据：`asciiWord` 用 `/[^A-Za-z0-9]/gu` 删掉所有非 ASCII，中文作者和中文标题得到空串，键为 `2021`。实测 30 篇中文论文（同年）得到键 `2021, 2021a, ... 2021z, 2021z, 2021z, 2021z`，30 个键只有 27 个不同。
- 后果：同一 `.bib` 里出现重复键，Zotero、BibTeX 导入时后者覆盖前者或报错；纯数字开头的键也不被部分工具接受。该库明确面向中文文献（CJK 检测、中文问答），这是预期输入。
- 建议：族名和标题词为空时回退到 `doi`、`pmid` 或 `paperId` 的 ASCII 化，重复时追加十进制序号（`2021-2`），不要用 `Math.min(seen, 26)`。
- 置信度：高。

### [EVQ-11] P2 · A · `titleSimilarity` 对 CJK 标题按"非字母数字切词"，整句成一个 token，近似标题相似度恒为 0

- 位置：`src/Lib/Paper/LocalPdfIdentity.ts:77-94`（`titleTokens`/`titleSimilarity`）、`:101-108`（`titleContains`，要求至少 6 个 token）、`:54-63`（`extractLayoutTitle` 用 `" "` 拼接多行标题）；使用点 `src/Services/Ingestion/LocalMetadata.ts:39-40`（DOI 守卫阈值 0.3）与 `:127`（标题检索阈值 0.85）。
- 实测：`titleSimilarity("基于深度学习的蛋白质结构预测：综述", "基于深度学习的蛋白质结构预测研究") = 0`；同一标题仅多一个换行空格（`"...蛋白质 结构预测研究"` 对 `"...蛋白质结构预测研究"`）也是 0；`titleContains(...)` 对中文恒为 false。只有两串完全相同才得 1。
- 分析：版面模型把长标题按行拆成多个 Title 区域，`extractLayoutTitle` 用空格拼接。中文标题因此被切成多个 token，而 Crossref 记录没有空格，Jaccard 为 0。后果：
  - 本地 PDF 上正确的 DOI 被 `printed DOI does not match title` 拒绝。
  - 标题检索路径几乎不会接受任何中文匹配。
  - 论文以无标题元数据入库。
- 建议：中日韩字符按字符二元组（bigram）分词，或比较前先去掉所有空白和标点。Latin 部分保持现有词级比较。
- 置信度：中（相似度为 0 已实测；真实 PDF 的版面拆行方式未逐一核对）。

### [EVQ-12] P2 · D(原则 12) · `detectRequestedDomainEvidence` 用子串正则触发硬性停止标志，`preregistered trials` 也会命中 ClinicalTrials.gov

- 位置：`src/Lib/Query/RequestedDomainEvidence.ts:19`；消费者 `src/Services/Query/DeepResearch/WriterHardChecks.ts:112-148`、`SourceActivity.ts:184`。
- 证据：`/clinicaltrials\.gov|ct\.gov|clinical trial registry|registered trials?/iu` 没有词边界。实测 `detectRequestedDomainEvidence("Are preregistered trials in psychology more reproducible?").clinicalTrials === true`。`fdaLabel` 里的 `\bSPL\b` 带 `i` 标志，小写 `spl` 以及声学的 SPL（声压级）也会命中。
- 后果：非临床领域（心理学、经济学的预注册研究）的问题会触发 `requested_domain_source_missing: clinical_trial` 停止标志，要求写作者去检索 NCT 并引用登记库快照。`domainSourcesInPlay` 还会激活临床监管规则层。该注册表的 docstring 写明是"用户明确点名数据源"，这里违背了"intentionally narrow"。
- 建议：给 `registered trials?` 加 `\b` 并限定语境（`registered (clinical )?trials? (on|in) ...`），或删除这个分支只保留明确的域名与登记库名；`SPL` 去掉 `i` 标志。
- 置信度：高（已实测）。

### [EVQ-13] P3 · A · `detectLanguage` 把片假名中点 U+30FB 算作假名，含它的中文问题被判为日语

- 位置：`src/Lib/Query/LanguageDetect.ts:22`、`:78`（`cp >= 0x3040 && cp <= 0x30ff`）。
- 实测：`约翰・史密斯在这项研究中报告了结果，患者的总生存期显著延长。` → `ja`；同句把 `・` 换成 `·`（U+00B7）→ `zh`。U+30FB、U+30FC 属于该区间，但是是通用标点。
- 后果：`EvidenceRationale.ts:176,337` 给模型的 `Label language` 变成 Japanese，证据标签和方面语言错位；`Coordinator.ts:125` 与遥测的 `sourceLanguage` 同样出错。触发条件是中文输入里出现 `・`，概率低。
- 建议：排除 U+30FB（以及单个假名占比过低时不判日语）。
- 置信度：中。

### [EVQ-14] P3 · A · `NON_EVIDENCE_RE` 没有词边界，`AUTHOR_AFFIL_RE` 带 `/i`，媒体正文与标题里的普通短语被当作非证据

- 位置：`src/Lib/Evidence/ChunkFilter.ts:89-90`、`:104-105`、`:185-190`（`isMediaBoilerplate`）、`src/Lib/FullText/BodyPresence.ts:131-137`（付费墙判定）。
- 实测 `isNonEvidenceSection` 对以下文本都返回 true：`Received doses by arm`、`Accepted versus rejected grafts by donor age`、`Study sites: 15 hospitals enrolled patients`（`AUTHOR_AFFIL_RE` 的 `/i` 让 `[A-Z][a-z]+` 匹配任意大小写）。`isSubstantiveMediaBody("Received signal strength versus distance for the three antenna designs, showing a 6 dB gain.", ...)` 与 `"Funding sources by country and year, showing growth of public grants after 2015."` 都返回 false。
- 分析：文件头注释说该层是"Exact publisher interface headings, never inferred from short scientific text"，与实现不符。当前库内 9 808 个非文本对象中没有被误伤的样本，所以实际影响为 0，属于潜在风险。
- 建议：给开头词加 `\b`，且要求紧跟 `[:：]` 或行尾；`AUTHOR_AFFIL_RE` 去掉 `/i`。
- 置信度：中（规则缺陷已实测，库内无实际受害数据）。

### [EVQ-15] P3 · A(#59) · `normalizeEvidencePmid` 不校验为数字，占位符会成为强身份键

- 位置：`src/Lib/Evidence/EvidenceIdentity.ts:41-48`，被 `resolvePaperIdentities` 的强别名（第 225-235 行）使用。
- 证据：只做 `trim`、去 `pmid:` 前缀、去空白。`"N/A"`、`"null"`、`"-"` 都会返回非空串，随后所有 pmid 相同的论文被无条件并成一组（与 EVQ-07 的 DOI 同类）。库内 `works.pmid` 目前全是纯数字，未触发。
- 建议：要求 `/^\d{1,9}$/`，不满足返回 null。
- 置信度：中。

### [EVQ-16] P3 · C · 死代码与过期注释

- `src/Lib/Query/LexicalConcepts.ts:21-23` 的 `englishConceptGroups` 全仓没有调用方（`27271d06` 删除 zero-gain 搜索路径后残留；`git log -S` 确认）。同文件的 `cleanConceptTerm` 仅内部使用，无需导出。
- `src/Lib/Query/CandidateFusion.ts:20-25` 的注释写"Merge local + online candidates"，且 `fuseCandidates(...lists)` 是可变参数，但两个调用点（`QueryExecutor.ts:541,575`）都只传一个列表。注释与用法不符，可变参数没有用途。
- 建议：删除 `englishConceptGroups`；`fuseCandidates` 改成单参数并更新注释。
- 置信度：高。

### [EVQ-17] P3 · A · `splitPersonName` / `familyName` 的缩写判定把全大写姓当成缩写

- 位置：`src/Lib/Paper/PersonName.ts:12`（`INITIALS = /^(?:\p{Lu}\.?-?){1,3}$/u`）、`src/Lib/Paper/AuthorName.ts:12`。
- 实测：`"Jun LIU"` → `family: "Jun", given: "LIU"`；`familyName("Jun LIU")` 为 `Jun`。库内有这种格式（`Joanna REJMAN`、`Jordan DA SILVA`），共 2 条。超过 3 个缩写字母的 "Smith ABCD" 也会误判。影响 RIS/BibTeX 导出的姓和名顺序，极少发生。
- 建议：缩写判定要求原串全部大写且长度不超过 3，并且前面的词不是全大写。
- 置信度：中。

---

## 已检查未发现问题的方面

- `RRF.ts`：公式 `w/(k+rank)`、按 viewId 累加、代表项取最大单路贡献并随之保存依据（教训 #22 已遵守）、`Array.prototype.sort` 稳定，名次加成（0.05 / 0.02）是 `docs/plans/2026-04-07-retrieval-quality-redesign.md` §4.4 记录的有意设计。调用方都先经 `uniqueRouteCandidates` 复制并重排名，原地修改 `rrfScore` 不会污染原列表。
- `OnlineRankScoring.ts`：logit 加门控的分数模型不对候选池归一化（符合 #44），`PROBABILITY_EPSILON` 防止 ±∞，`maxRelevancePerDocument` 对长度不一致 fail fast，`rankByCoCitation` 的阈值取三者最大值，未发现边界问题。
- `EvidenceRead.ts`：`pageEnd` 对 `maxChars ≥ 1000` 保证前进且不拆代理对；游标绑定内容哈希；`catch` 转为 `BadRequestError`，不属于被吞错误。
- `QuoteLocator.ts`：折叠按 UTF-16 单元保持区间对齐，`withMarkup` 对越界下标安全。
- `EvidenceClassifier.ts`：模型缺失时 fail loudly；权重加载经 Zod 校验；单次打分约 0.24 ms；`isLatinScript` 门控与注释一致。
- `resolvePaperIdentities`：并查集带路径压缩，标题桶内两两合并带冲突检查，标题不能桥接冲突的 DOI/PMID/年份/一作，`sourceUnit` 冲突加 variant 后缀。对库内规模无性能问题。
- 依赖方向：范围内三个目录没有 import `@/Services`、`@/Providers`、`@/Routes`，也没有 `../` 相对跨目录引用。
- 类型与错误处理：没有 `any`、`as any`、`as unknown as`、`@ts-ignore`、空 catch、无追踪的 TODO。`JSON.parse` 都紧跟 Zod 校验（`EvidenceClassifier`、`DoiPrefix`、`StoredAuthors`、`EvidenceRead`）。最大文件 `EvidenceIdentity.ts` 为 549 行，未超 600。
- `LexicalConcepts.ts`：`cleanConceptTerm` 去掉引号和反斜杠，`ftsConceptClause` 再转义 `"`，FTS5 语法注入面已封住。
- `DatabaseRecordText.ts`、`EvidenceDedup.ts`、`TableEvidence.ts`、`SectionKind.ts`、`SectionTitle.ts`、`EvidenceTags.ts`、`RunTitle.ts`、`QueryFilters.ts`、`PaperMentions.ts`、`PublicationYear.ts`、`DoiQuality.ts`、`DoiPrefix.ts`：逐行读过，未发现需要报告的缺陷。

## 过程说明

- 复核时在报告目录写了若干 `t*.ts`/`t*.cjs` 临时脚本，用于运行上述实测，均读取 `data/app.db` 的只读连接。
- 我曾误把一个临时文件复制到 `scripts/.tmp-review-t9.mts`，随后立即删除。`git status` 显示被修改的已跟踪文件为 0，未跟踪项（`DB`、`Registry`、`Types`、`check`、`svc`）在我操作前就存在。没有执行任何 git 写操作，也没有启动服务或访问外网。
