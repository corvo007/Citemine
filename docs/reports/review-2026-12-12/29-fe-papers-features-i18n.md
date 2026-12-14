# 前端论文库页、功能模块与国际化 审查报告

审查范围：`frontend/src/Pages/Papers/**`、`Pages/PapersPage.tsx`、`Features/{Zotero,History,Export,Find,Mentions,Papers,Discourse,Search}/**`、`App.tsx`、`Layout.tsx`、`main.tsx`、`Lib/I18n/**`、`Lib/{Libraries,PaperLabel,SectionKind}.ts`。
基线：main 分支 HEAD 76380914。全程只读。仅在报告目录写了几个一次性核对脚本（`i18n-check.mts`、`i18n-dead2.mts`、`missing.mts`、`bib.mts`、`men.mts`、`nfc.mts`、`fam.mts`），未改动仓库。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 2 |
| P2 | 5 |
| P3 | 13 |

整体评价：国际化键集合、插值字段与字面量键引用都完整，上传、Zotero、查找模块的清理与取消处理得当。主要问题有两个。第一，论文详情面板的异步请求缺少过期保护。第二，「论文移出最后一个库」后，在默认的「全部库」视图里仍会显示，与确认框的文案和检索范围不一致（原则 20）。此外还有若干导出与 @引用 的边界问题，以及残留的死键与并行副本。

## 发现

### [FE4-01] P1 · D（前提漂移）/ A · 论文移出最后一个库后仍留在「全部库」列表与统计中，与确认框文案矛盾

- 位置：
  - `frontend/src/Pages/Papers/Detail.tsx:78-80, 199-217`
  - `frontend/src/Pages/PapersPage.tsx:204-218`
  - `src/Services/Library/PaperRepository.ts:20-21, 418`
  - `src/Services/Library/CorpusStats.ts:14`
- 证据：
  ```ts
  // PaperRepository.ts:20
  export function libraryFilter(libraryId: string | string[] | null) {
    if (libraryId == null) return undefined;            // 全库：不过滤，孤儿论文也在内
  // PapersPage.tsx:209-212
  await api.removePaper(selected.paperId, libraryId);
  if (remaining.length === 0 || libraryFilter === libraryId) setSelected(null);
  refresh();
  ```
  `Detail.tsx` 的确认框写「其 PDF 与正文索引将被永久删除且无法恢复」，对应文案是 `papers.removeLastBody`。
- 分析：
  - 触发路径：论文库页默认 `libraryFilter = null`（「全部库」）。用户打开一篇只属于一个库的论文，点标签上的垃圾桶，确认「确认移出并删除」。
  - 后端 `removePaperFromLibrary` 只删 `library_works` 行，作品本身要等「下次守护进程启动」才被 `WorkMaintenance` 清理（`WorkMaintenance.ts:20`）。
  - `refresh()` 重新读列表时，`libraryFilter(null)` 返回 `undefined`，孤儿作品仍在 `/api/papers` 与 `/api/papers/stats` 的结果里。该行没有库标签（`LibraryTags` 对空数组返回 null），点开后详情里也没有移除按钮，PDF 仍可打开。
  - 检索侧已特意排除孤儿：`RetrievalScope.annScopeFilter`（`RetrievalScope.ts:33-35`）用 `listOrphanWorkIds` 排除它们。论文库页与检索对「库里有什么」的前提不一致。
  - 删除整个库（`DeleteDialog` 的 `onlyHere`）会产生同样的孤儿，也受影响。桌面版常驻时，「下次启动」可能是几天后。
  - 属于原则 20 的前提漂移：「没有库标签的论文不算库内论文」只在检索路径被执行。
- 建议：在 `PaperRepository` 的列表与 `CorpusStats` 里，全库视图也排除无标签作品，复用 `IngestionRepository.untagged()` 的条件。这样界面与确认框文案、检索范围一致。
- 置信度：高（由代码阅读与调用链确认，未起服务实测）。

### [FE4-02] P1 · A（竞态）· 论文详情的关联论文、段落请求没有过期保护，会把上一篇论文的数据显示在当前论文下

- 位置：`frontend/src/Pages/PapersPage.tsx:142-198`
- 证据：
  ```ts
  void request
    .then((result) => setRelations((current) => ({ ...current, [relationTab]: result.papers })))
    .catch((error) => setRelationError(relationFailure(error)))
    .finally(() => setRelationsLoading(false));
  // loadChunks：setChunks(result.chunks) 无任何请求序号判断
  ```
  `relations` 的键只有标签页（references/citations/similar），不带论文 id。
- 分析：
  1. 打开论文 A，切到「参考文献」标签。该请求走 Semantic Scholar 等外部源，可能耗时数秒。
  2. 在响应返回前点击论文 B。`openPaper(B)` 把 `relations` 重置为 null、`relationTab` 重置为 `chunks`，但没有取消 A 的请求。
  3. A 的响应到达后，写入 `relations.references = A 的参考文献`。
  4. 用户在 B 上点「参考文献」，effect 因 `relations["references"] != null` 直接返回，B 下显示的是 A 的参考文献。A 的失败同理，错误会显示在 B 下。
  - `loadChunks` 同样没有保护：A 的段落响应晚于 B 到达时，`setChunks` 会把 A 的段落放在 B 的详情里。
  - `openPaper` 里 `getPaper` 的结果也没有核对论文 id，乱序时会把 A 写回 `selected`。
  - 另有重复请求：`openPaper` 先后两次 `setSelected`（桩对象、完整对象）。`selected` 在 effect 依赖中，每次打开一篇论文会触发两次 `readPaper`。
- 建议：给 `openPaper`、`loadChunks` 与关联论文请求各加请求序号或 `AbortController`，在 effect cleanup 中取消。或者让 `relations` 与 `chunks` 的状态带上 `paperId`，渲染时只取与 `selected.paperId` 一致的数据。effect 依赖里用 `selected?.paperId` 代替整个 `selected`。
- 置信度：高（关联论文竞态）；中（段落与乱序，取决于响应时序）。

### [FE4-03] P2 · A · BibTeX 引用键冲突：中文题录的键退化为「年份」，后缀在 `z` 封顶后重复

- 位置：`src/Lib/Paper/CitationFormats.ts:123-145, 157-161`（BibTeX 导出，由 `Routes/Citations.ts` 调用）
- 证据：
  ```ts
  const asciiWord = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]/gu, "").toLowerCase();
  ...
  const key = seen === 0 ? base : `${base}${String.fromCharCode(96 + Math.min(seen, 26))}`;
  ```
  实测（`bib.mts`）：30 篇「作者张三、2022、中文标题」的题录，键为 `2022`、`2022a`、`2022b` … `2022z`，末尾 4 条都是 `2022z`。30 个键中只有 27 个互不相同。
- 分析：
  - `asciiWord` 会删掉所有非 ASCII 字符，所以中文作者与中文标题对键没有贡献，键只剩年份。
  - 目标用户以药学研究者为主，导出含大量中文文献是常态。同一年的中文文献超过 27 篇时，同一个 `.bib` 里会出现重复键。LaTeX 会警告，Zotero 导入则可能合并或覆盖条目。
  - 非中文文献在「同作者、同年份、同首词」的情形下也有同样的 27 条上限。
- 建议：
  - 后缀在 `z` 之后改为 `aa`、`ab`…，或用数字序号，保证全局唯一。
  - 无 ASCII 键时回退到 DOI、PMID 或 `paperId` 的前若干位，而不是只用年份。
- 置信度：高（已脚本复现）。

### [FE4-04] P2 · A · 勾选超过 2000 篇后「导出参考文献」被后端 Zod 拒绝，界面只显示原始校验错误

- 位置：
  - `src/Types/Library.ts:105-108`（`paperIds: ...max(2000)`）
  - `frontend/src/Features/Papers/Selection.tsx:157`
  - `frontend/src/Features/Export/CitationExportMenu.tsx:57-77`
- 证据：
  ```ts
  // Selection.tsx
  collect={() => ({ paperIds: [...selection.ids], skipped: 0 })}
  // Library.ts
  paperIds: z.array(z.string().min(1)).min(1).max(2000),
  ```
- 分析：
  - 论文库页的「全选已加载」会逐页累积，用户滚到底就能选上全部已加载行。文档中提到的库规模为 2.3k 篇，已经超过 2000 的上限。
  - 导出请求返回 400，`export.failed` 会把 Zod 报错原文显示在一个 `max-w-64 truncate` 的小提示里。写入 Zotero 的路径（`workIds`）没有这个上限。
  - 同一份选择，「写入 Zotero」成功而「导出 RIS」失败，体验不一致。
- 建议：服务端去掉或放宽 2000 的上限（本地内存操作，没有外部 I/O）。若要保留上限，前端提前判断并给出可读提示。不要在前端分块拼接，因为 BibTeX 键去重是按单次调用计算的。
- 置信度：高。

### [FE4-05] P2 · B · 「加入库」逐篇串行请求，无法取消，大选择时长时间锁住对话框

- 位置：`frontend/src/Features/Papers/AddToLibraryDialog.tsx:47-72`；后端 `src/Routes/Papers.ts:439-463`
- 证据：
  ```ts
  for (const paperId of paperIds) {
    await api.addPaperToLibrary(paperId, target)...
    setProgress(...)
  }
  ```
- 分析：
  - 选 N 篇就发 N 个串行 HTTP 请求（循环内 I/O），每次都经过路由校验与 `getLibrary`。
  - 对话框在 `busy` 时 `close()` 被禁用，也没有取消按钮。用户离开页面后循环仍会继续，并在已卸载的组件上调用 `setProgress`。
  - 代码注释说「每个都是本地插入」，这一点属实，但没有批量接口，N 在上千时耗时可见。
- 建议：新增接受 `paperIds[]` 的单次接口，在一个事务内插入并返回 `added` 计数。至少给循环加 `AbortController`，卸载时中止。
- 置信度：高（现状）。严重度依赖实际选择规模，故定 P2。

### [FE4-06] P2 · A · @引用：删除 `@label` 文本后再选同名标签的论文，会让两篇论文同时被当作被引论文

- 位置：
  - `frontend/src/Features/Mentions/usePaperMentions.ts:54, 121-138`
  - `frontend/src/Features/Mentions/Mentions.ts:64-84`
- 证据：`mentionLabel(paper, cited)` 的 `others` 只取 `cited`（文本里仍存在的），而 `picked` 里保留着已删除文本的条目。
  实测（`men.mts`）：先选 A（`John Smith 2020` → 标签 `Smith 2020`），把 `@Smith 2020` 从文本里删掉，再选 B（`Jane Smith 2020`）。B 的标签也是 `Smith 2020`。文本为 `compare @Smith 2020 `，`activeMentions` 返回 `['A','B']`。
- 分析：
  - `picked` 从不清理，只在 `reset` 时清空。`activeMentions` 靠标签正则匹配文本，所以 A 因标签与 B 相同而被「复活」。
  - 请求会带上两篇论文（同标签）。后端 `PaperMentions.ts` 的 `replaceMentions` 对重复标签只替换第一篇，两篇都进入 planner 的上下文。
  - 界面上 chips 也会同时出现 A 和 B，用户并不想引用 A。
  - 这是真实路径：先选后删再选，加上同作者同年份的两篇论文。
- 建议：`pick` 时把 `picked` 中不在文本里的条目一并剔除（先 `setPicked(cited ...)`）。或者让 `mentionLabel` 取 `picked` 而不是 `cited` 判断冲突。
- 置信度：高（已脚本复现 `activeMentions`）。

### [FE4-07] P2 · A / D（原则 5）· 作者姓氏有三套并行实现，`familyName` 对「Family, Given」格式返回名而不是姓

- 位置：
  - `src/Lib/Paper/AuthorName.ts:7-16`（`familyName`，被前端 `Mentions.ts:2` 引用）
  - `frontend/src/Lib/PaperLabel.ts:6-19`（`surnameOf`）
  - `src/Lib/Paper/PersonName.ts:30-47`（`splitPersonName`）
- 证据：实测（`fam.mts`）
  | 输入 | familyName | surnameOf |
  |---|---|---|
  | `Smith, John` | `John` | `Smith` |
  | `van der Berg, Anna` | `Anna` | `van der Berg` |
  | `Barth RF` | `Barth` | `Barth` |
- 分析：
  - `PersonName.ts` 的注释明确写了存储的作者名有三种形式：「Given Family」「Barth RF」「Family, Given」。`familyName` 不识别逗号形式。
  - 对这类论文，@引用的标签会是 `John 2020`（`mentionLabel`），后端 `PaperMatch` 的相关度打分也会拿名当姓比对。
  - 三份相近逻辑各自演化，已经出现行为分歧，违反原则 5「复用既有能力，不复制改造」。
- 建议：以 `splitPersonName` 为唯一实现（它已处理逗号、首字母、小品词、团体作者）。`familyName` 与 `surnameOf` 都改为对它的薄封装。
- 置信度：中（已验证行为分歧；「Family, Given」在库里的实际占比未统计）。

### [FE4-08] P3 · A · `removeFromLibrary` 用旧闭包的 `selected` 回写，且忽略服务端返回的 `libraryIds`

- 位置：`frontend/src/Pages/PapersPage.tsx:204-218`
- 证据：
  ```ts
  const remaining = (selected.libraryIds ?? []).filter((id) => id !== libraryId);
  await api.removePaper(selected.paperId, libraryId);
  if (remaining.length === 0 || libraryFilter === libraryId) setSelected(null);
  else setSelected({ ...selected, libraryIds: remaining });
  ```
- 分析：
  - `await` 期间用户若点开另一篇论文 B，之后 `setSelected({ ...selected, ... })` 会把详情面板覆盖回 A，或在 `remaining.length === 0` 时把 B 关掉。
  - 后端 `RemovePaperResponse` 已返回最新的 `libraryIds`，前端没用，而是本地计算，其他标签页或 MCP 改过标签时会不一致。
- 建议：用函数式 `setSelected((cur) => cur?.paperId === paperId ? {...cur, libraryIds: response.libraryIds} : cur)`，并以响应的 `libraryIds` 为准。
- 置信度：中（本机请求很快，窗口很小）。

### [FE4-09] P3 · B · 关键词、排序每次变化都重新请求不受其影响的统计；IME 输入过程也逐键请求

- 位置：`frontend/src/Pages/PapersPage.tsx:88-95, 120-126, 301-306`
- 证据：
  ```ts
  useEffect(() => {
    const timer = setTimeout(() => { void fetchPapers(0); void loadStats(); }, 120);
    ...
  }, [fetchPapers, loadStats]);   // fetchPapers 随 q/sortBy/sortDir/fullText 变化
  ```
  `loadStats` 只依赖 `libraryFilter`。
- 分析：
  - 改排序方向或每输入一个词，都会重算 `getCorpusOverview`（多条聚合）。
  - 搜索框没有像 `HistorySearch` 那样处理 IME 组合输入，拼音中间态（`s`、`sh`…）也会各触发一次列表请求。后端 `listLibraryPapersPage` 每次都把全表读入内存再过滤排序（该文件注释自己写了约 120 ms / 2.3k 篇）。
  - `loadStats` 没有请求序号，乱序时会显示旧库的数字，失败时还会写 `listError`。
- 建议：把统计的 effect 单独依赖 `[libraryFilter]`。搜索框参照 `HistorySearch` 在组合输入期间不发请求。
- 置信度：高（现状）。严重度因本地后端而低。

### [FE4-10] P3 · C / D（原则 2、3）· 国际化死键、重复键与仅测试使用的导出

- 位置：
  - `frontend/src/Lib/I18n/Resources.ts`（含 `Search.ts`、`Dr.ts`、`DrNotes.ts`、`Papers.ts`）
  - `frontend/src/Features/Export/Render.ts:131`（`markdownToHtml`）
- 证据：以脚本 `i18n-check.mts` 加人工 grep 复核，下列 24 个键在非测试代码里零引用（zh、en 各一份）：
  - onboarding（17）：`useSiliconFlow`、`useSiliconFlowDesc`、`customProvider`、`customProviderDesc`、`skipWizard`、`name`、`llmModel`、`embeddingModel`、`rerankerModel`、`doneTitle`、`getStarted`、`saveConfig`、`getSiliconFlowKey`、`siliconFlowSite`、`siliconFlowSiteHint`、`siliconFlowCn`、`siliconFlowGlobal`
  - 其他（7）：`nav.recent`（仅出现在 `Layout.recent.test.tsx` 的 mock 里）、`shell.loadOlder`、`shell.scopeAll`、`search.sampleBtk`、`dr.reportPlaceholder`、`drNotes.emptyRunning`、`drNotes.emptyFinished`
- 分析：
  - onboarding 的 17 个键来自 `d0bcf9a2`（重做为 4 步向导）之前的旧流程。其余 7 个也找不到任何调用。
  - `papers.unknownJournal` 与 `papers.journalUnknown`（`Papers.ts:44, 47`，英文 `156, 159`）含义相同，分别被 `List.tsx:101` 与 `Detail.tsx:103` 使用，属于重复键，同一语义两种文案。
  - `markdownToHtml` 在生产代码里没有调用，只被 2 个测试使用。
  - 我排除了动态拼接的键：`feedback.tag.*`（10 个，与后端枚举 `feedbackTagSchema` 完全对应）、`export.risHint`/`bibtexHint`、`search.mode*`、`progress.*`，它们是被使用的，不算死键。
- 建议：删除上述死键，合并 `unknownJournal` 与 `journalUnknown`，删除 `markdownToHtml` 或把它挪进测试。
- 置信度：高。

### [FE4-11] P3 · C · 界面文案绕过 i18n

- 位置：
  - `frontend/src/Features/Settings/NetworkProxyPanel.tsx:185`：`placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:10808"`（英文界面也显示「或」）
  - `frontend/src/Pages/Dr/ResearchNotes.tsx:124`、`Pages/Dr/ReportView.tsx:376`：`t("dr.viewTimeline", "查看时间线")`。键在 zh、en 中都存在，硬编码的中文默认值是多余的，且在键缺失时会向英文用户显示中文。
  - `frontend/src/Features/Export/Document.ts:275, 284`、`Render.ts`、`Figures.ts`：导出文档里写死 `"Unknown"`、`Accessed `、`Figure N`。`ExportLabels` 只有 `references` 一项，中文报告导出到 Word 或剪贴板后，会出现「Unknown (2022). 标题」「Accessed 2026-…」。
- 分析：导出文本属于用户产物，应随界面语言。
- 建议：把这几个词加入 `ExportLabels`，由调用方传入 `t(...)`；其余两处改用纯 `t(key)`。
- 置信度：高。严重度 P3，因为都是展示细节。
- 备注：`Layout.tsx:287` 的 `"English" : "中文"` 是语言自称，约定俗成，不算问题。`Features/Backend/Feedback.ts` 的中英双份正文是按界面语言选择的，也可接受。

### [FE4-12] P3 · C · `Resources.ts` 799 行，超过 600 行上限且无追踪条目

- 位置：`frontend/src/Lib/I18n/Resources.ts`
- 证据：`wc -l` 为 799。`docs/reports/2026-11-01-feature-acceptance.md:293` 已记载「`Lib/I18n/Resources.ts`（605+），需拆分」，但 `CLAUDE.md` 的计划追踪与 `docs/plans/` 没有对应条目。
- 分析：已经拆出 `Papers.ts`、`Search.ts`、`Settings.ts` 等，剩下 `onboarding`（约 95 行）、`network`、`auth`、`localModels`、`find`、`export`、`followUp` 等仍在里面。这是半完成的拆分（原则 3），也违反「代码 TODO 必须有追踪条目」。同目录之外还有 `StepModels.tsx` 704、`SearchPage.tsx` 681、`DrPage.tsx` 622、`SettingsPage.tsx` 616 行也超限，但不在本范围。
- 建议：按现有模式把 `onboarding`、`network` 等再拆成独立模块，并在计划追踪里登记。
- 置信度：高。

### [FE4-13] P3 · A · 路由没有兜底：未知路径渲染空白页

- 位置：`frontend/src/App.tsx:49-95`、`main.tsx:18-28`
- 证据：`App` 的 `<Routes>` 只声明了 `/onboarding` 与 Layout 下的 `/search`、`/dr`、`/papers`、`/settings` 等；全局搜索 `path="*"` 只在 `main.tsx` 的外层路由出现（它把一切交给 `App`）。
- 分析：访问 `/library`、`/papers/xyz` 或过期的书签时，`App` 的 `Routes` 无匹配，不渲染任何内容，也没有跳转或提示（react-router 只在控制台警告）。
- 建议：在 `Layout` 路由组内加 `<Route path="*" element={<Navigate to="/search" replace />} />`。
- 置信度：高。

### [FE4-14] P3 · A · 页面内查找：预组合与分解形式的重音字符互相匹配不上

- 位置：`frontend/src/Features/Find/Match.ts:63-115`
- 证据：实测（`nfc.mts`）：
  - 文本为分解形式（`Mu\u0308ller`）、查询为预组合（`Müller`）：0 处匹配。
  - 反过来文本预组合、查询分解：也是 0 处匹配。
  - 原因：`fold` 逐字符做 NFKC。分解形式里的 `u` 与组合附加符 `\u0308` 被当作两个字符分别折叠，从不组合成 `ü`。
- 分析：PDF 提取的文本里分解形式并不少见（macOS 来源、OCR）。注释写着「as the browser's own find does」，浏览器原生查找确实会匹配两种形式。
- 建议：按「基字符 + 组合标记」序列（或字素簇）为单位做 NFKC，再保留偏移映射。
- 置信度：中（已复现，实际影响范围取决于文本来源）。

### [FE4-15] P3 · B · 页面内查找：命中数不设上限，每次 DOM 变化都重建全部 Range 并展开成参数

- 位置：
  - `frontend/src/Features/Find/FindProvider.tsx:213-222`
  - `frontend/src/Features/Find/Match.ts:188-190, 196-225`
- 证据：
  ```ts
  highlights.set("find-match", new Highlight(...ranges));   // ranges 是全部命中
  export function renderedCount(root, query) { return occurrences(renderedText(root).text, query).length; }
  ```
- 分析：
  - 单字符查询（`e`、`a`）在长篇报告加证据面板里可到数万处。`new Highlight(...ranges)` 受引擎的参数个数限制（JSC 约 6.5 万），超过会抛 `RangeError`，在 effect 里抛出会触发 ErrorBoundary。
  - 流式输出时，每 150 ms 一次的 DOM 稳定回调会为每个命中重建 `Range` 对象。
  - `renderedCount` 只要计数，却走了 `fold(..., mapped=true)`，白分配 `from/to` 数组。
  - 未做实测，上限是否真被触发取决于文本规模，所以只定 P3。
- 建议：高亮超过某个阈值（如 5000）时只高亮可视范围附近的，或用循环 `highlight.add(range)`；`renderedCount` 改走 `mapped=false` 的快路径。
- 置信度：低（需实测 Chromium 与 WebKit 的实际上限）。

### [FE4-16] P3 · C / D（原则 5）· 前后端常量与小函数的并行副本

- 位置：
  - `frontend/src/Features/Mentions/Mentions.ts:5`（`MAX_MENTIONS = 10`）与 `src/Types/Library.ts:164`（`MAX_PAPER_MENTIONS = 10`）。前后端当前同值，但前端只靠注释同步，而 `@/Types/Library` 前端本来就能引用（`LibrarySection.tsx:10`、`Detail.tsx:10`）。
  - `frontend/src/Features/Onboarding/StepZotero.tsx:30` 写死 `"citemine.zoteroTaskId"`，与 `Pages/Papers/ZoteroPanel.tsx:19` 导出的 `ZOTERO_TASK_KEY` 是同一个值的两个字面量。该常量还放在 Pages 目录里，Features 无法反向引用。
  - `frontend/src/Pages/Papers/usePaperUpload.ts:23-27`（`isCleanSuccess`）与 `Pages/Papers/UploadPanel.tsx:48-56` 重复同一判定。一边决定自动关闭，一边决定显示哪种横幅，改一处会让两者不一致。
  - `readError`/`readMessage` 读取 `["detail","message","error"]` 的循环有四份：`Features/Papers/Upload.ts:104`、`Features/Zotero/Task.ts:125`、`Stores/QueryStore.ts:166`、`Stores/DrStore.ts:358`。
  - 默认库 id `"default"` 在前端有两处硬编码：`LibrarySection.tsx:56`、`StepZotero.tsx:165`。
- 建议：`MAX_MENTIONS` 直接引用后端常量；任务键常量移到 `Features/Zotero/`；`isCleanSuccess` 提到 `Features/Papers/Upload.ts` 并导出；`readError` 合并为 `Lib/Errors.ts` 的一个函数。
- 置信度：高。

### [FE4-17] P3 · D（原则 20、2）· `lastAccessedAt` 已无人写入，前端排序仍依赖它

- 位置：
  - `src/DB/Schema.ts:15`、`src/Types/Api.ts:223`
  - `frontend/src/Lib/Libraries.ts:40-42`
- 证据：`git show 5dda62d1`（「there is no shared current library」）删除了写入 `lastAccessedAt` 的代码；现在 `src` 里只剩 Schema 与 Types 两处引用，没有任何写入。前端 `byRecent` 仍按 `lastAccessedAt ?? createdAt` 排序，`defaultTargetLibrary` 靠它选默认库。
- 分析：「最近访问的库」这个前提在去掉全局当前库时已经失效。现在该字段等于建库时间（默认值 `datetime('now')`），排序实际按创建时间，名不副实。字段名与注释误导读者。
- 建议：要么重命名并只保留 `createdAt` 排序、删除该列，要么明确恢复写入语义。
- 置信度：高。

### [FE4-18] P3 · A · 论文库页的 `libraryFilter` 不随库列表刷新而校正

- 位置：`frontend/src/Pages/PapersPage.tsx:50, 84-86, 136-140`；后端 `src/Routes/Papers.ts:71-73`
- 证据：上传目标有 `validTargetLibrary` 的校正 effect，筛选没有。后端对不存在的 `libraryId` 直接 `getLibrary` 抛 404。
- 分析：筛选的库在其他标签页、MCP 或 DR 运行里被删除后，本页面的 `loadLibraries` 刷新不会重置 `libraryFilter`。之后列表一直报错，「重试」用的仍是同一个筛选，只能手动改选「全部库」。`LibraryPicker` 里该 id 已不在选项中，`<select>` 显示空白。
- 建议：在库列表刷新后，若 `libraryFilter` 不在库中则置为 `null`。
- 置信度：低（需要库在页面打开期间被他处删除）。

### [FE4-19] P3 · C · 未受校验的 `as` 断言与 Virtuoso 内联组件

- 位置：`frontend/src/Pages/PapersPage.tsx:318, 326, 468-470`
- 证据：
  ```tsx
  onChange={(value) => setFullText(value as PaperFullTextFilter)}
  onChange={(event) => setSortBy(event.target.value as PaperSortBy)}
  components={{ Footer: () => <ListFooter loading={loading} hasMore={hasMore} /> }}
  ```
- 分析：
  - 两处是对 DOM 字符串的无校验断言，与「Zod 是唯一类型来源」的方向不符。选项都来自常量，实际不会出错，改成按选项数组取值即可避免 `as`。
  - `Footer` 是每次渲染新建的内联组件，Virtuoso 的 `components` 应保持引用稳定，否则页脚每次渲染都会卸载再挂载（加载圈动画重置）。
- 建议：用 `options.find` 取得带类型的值，把 `Footer` 提到模块级或用 `useMemo`。
- 置信度：高。

### [FE4-20] P3 · C · `readPreferredLibraryId`/`writePreferredLibraryId` 的静默 catch

- 位置：`frontend/src/Lib/Libraries.ts:72-86`
- 证据：
  ```ts
  } catch {
    return null;
  }
  ...
  } catch {
    /* private window or blocked storage: the choice just is not remembered */
  }
  ```
- 分析：违反「禁止 `catch { return defaultValue }` 和空 `catch {}`」，且降级时没有 `warn`。该项目其余的 `localStorage` 用法（`useHistoryKind.ts`、`usePaperUpload.ts`、`useZoteroTask.ts`、`Composer.tsx`）都没有 try/catch，处理不一致。
- 建议：统一做一个带 `console.warn` 的存储读写封装，或者与其他调用一样去掉保护。
- 置信度：高。

## 已检查未发现问题的方面

- **国际化键集合**：用脚本展开 `resources.zh/en` 全部键比对，`zh-only` 与 `en-only` 均为空。`Resources.test.ts` 还校验了插值字段一致。我另写脚本扫描所有非测试源码里形如 `ns.key` 的字面量，没有引用不存在的键。动态键（`feedback.tag.*`、`export.${format}`、`search.mode*`、`progress.*`、`settings.*`）所需的键也都齐全。
- **论文库的标签模型**：`LibraryPicker` 只列用户库，DR 库仅在被选中时出现；上传、加入库、Zotero 导入的目标库都用 `defaultTargetLibrary`/`validTargetLibrary`，排除了 DR 库；没有全局「当前库」的残留。唯一的偏差是 FE4-01 与 FE4-17。
- **列表分页**：`fetchPapers` 用 `listRequest` 序号丢弃过期页，大列表用 Virtuoso 虚拟化，每页 100 条。选择集在筛选变化时通过 `usePaperSelection(list)` 清空。
- **上传与 Zotero 任务**：重连、`AbortController`、404 清理本地任务键、`lost` 状态下保留任务 id 的处理一致，effect 清理完整。
- **页面内查找的清理**：`MutationObserver`、`keydown` 监听、`requestAnimationFrame`、`data-find-open` 属性、`CSS.highlights` 在关闭或卸载时都有清理。
- **导出**：文件名过滤了 `\\/:*?"<>|` 与空白并按码点截断到 40，没有路径注入面；RIS 每字段单行（`oneLine`）；BibTeX 对 `\ { } % & $ # _ ~ ^ < >` 转义，行内 HTML 标签配对检查、不配对时降级为纯文本；Word 导出里 `docx` 为动态导入，Mermaid 图单个失败不影响整体。
- **@引用的取消与竞态**：搜索请求以 `stale` 标志加定时器清理，Escape、IME 按键、`onMouseDown` 阻止失焦的处理都正确。
- **规范项**：本范围内没有 `any`、`as unknown`、`@ts-ignore`、`../../` 相对路径，也没有 `JSON.parse(...) as T`；除 `Resources.ts` 外无文件超 600 行（`PapersPage.tsx` 501、`Layout.tsx` 499）；没有无追踪的 TODO。
- **历史列表**：`useHistoryPages` 的 `AbortController`、游标分页与首页刷新时的保留逻辑合理，已有测试覆盖（StrictMode、首页边界、变更后重置）。
