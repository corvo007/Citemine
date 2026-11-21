# 大文件整理：超过 600 行的生产文件

> 日期：2026-11-17
> 状态：11-21 已执行（分支 `claude/file-organization-naming-42993b`），结果与留下不拆的文件见 §6；§2–§5 是 11-17 的原始评估
> 来源：11-17 评估自动生成 codewiki 的工具（CodeWiki、deepwiki-open、deepwiki-by-cc）时，对 CiteMine 做规模测量发现的。手写的 `docs/code-wiki.md` 同日已移除，改为 CLAUDE.md 里的「改什么去哪找」表。

## 1. 为什么要做

CLAUDE.md 有两条相关规则：单文件不超过 600 行、单一职责；纯函数属于 `Lib/`，不住在编排层 Service 文件里（第一原则 #4）。11-17 在 main（`6dac13b8`）上测量，生产代码（`src/`、`frontend/src/`、`desktop/src/`，不含测试和 `.d.ts`）579 个文件里，**17 个超过 600 行**。

大文件的代价不只是难读：评估 CodeWiki 时，它按代码 token 数拆模块，大文件直接把 DR 这一块拆成了很多页；人读起来也一样，一个文件里混着几种职责，改一处要翻很远。

## 2. 当前状态

17 个文件（行数 = 11-17 实测）：

| 行数 | 文件 |
| --- | --- |
| 2877 | `src/Services/Query/DeepResearch/Writer.ts` |
| 1717 | `src/CLI.ts` |
| 1196 | `src/Services/Query/DeepResearch/Orchestrator.ts` |
| 1172 | `src/Providers/OCR/LocalExtractor.ts` |
| 1111 | `src/Services/Query/DeepResearch/Tools.ts` |
| 1064 | `src/Providers/FullText/ApiExtractor.ts` |
| 1023 | `src/Services/Query/DeepResearch/AgentLoop.ts` |
| 993 | `src/Services/Library/Operations.ts` |
| 975 | `src/Types/DeepResearch.ts` |
| 929 | `src/Services/Query/QueryExecutor.ts` |
| 741 | `src/Types/Settings.ts` |
| 740 | `src/Services/Query/LocalRetrieval.ts` |
| 649 | `frontend/src/Pages/SearchPage.tsx` |
| 642 | `src/Services/Query/EvidenceRationale.ts` |
| 609 | `src/Services/Library/PaperRepository.ts` |
| 609 | `frontend/src/Pages/DrPage.tsx` |
| 602 | `frontend/src/Pages/Settings/SectionsModels.tsx` |

`Writer.ts` 的结构（只按导出名和行号看过，没读函数体）：29 条 import（多行写法占约 110 行）、15 个导出、47 个顶层函数。里面至少有四类东西：

- 写作主流程：`runWriter`（第 161 行起，约 570 行）。
- 章节与修订稿的校验：`validateWriterSectionProse`、`sectionHasSingleExpectedH2`、`validateRevisionProse`。
- 引用处理：`remapShortCitationsStrict`、`formatEvidenceUnitMap`、`findBracketedSectionCrossReferences`、`stripKnownRevisionTransportResidue`。
- 报告组装：`assembleReport`、`AssemblyResult`、`countWords`。

`src/Lib/` 原先顶层平铺 103 个文件；11-21 已按领域分成子目录（只搬位置、不改文件名），拆大文件时搬出的纯函数放进对应子目录。

## 3. 还没验证的

- `Writer.ts` 里的校验、引用重映射、残留清理，签名看像纯函数，**没有读函数体确认没有 I/O**。是纯函数才适用第一原则 #4，搬到 `Lib/`。
- 17 个文件里哪些是内聚的单一流程（拆开反而更难读），哪些是混了职责，没逐个看过。行数超限不等于该拆。
- `Types/DeepResearch.ts`、`Types/Settings.ts` 是 Zod schema 集合，超 600 行是否该按领域分文件，没有评估过。

## 4. 做法（建议，未定）

1. 先做 `Writer.ts`：读全文，把纯函数和有 I/O 的分开，纯函数搬 `Lib/`（第一原则 #10：搬迁时逐个过一遍编码规则，不原样复制；#3：要么完整迁移，要么不开始；#2：搬完 grep 旧位置的 import）。
2. 再按「混职责程度」排序处理其余文件，每个文件独立一批提交。
3. 不为凑 600 行硬拆内聚的单一流程；拆之前先确认拆出来的部分有清晰的名字和归属。
4. 验证：只搬函数、不改行为，所以 `yarn typecheck` 和 lint 加一次 DR 轻量抽查即可，不单独为整理跑完整 DR（按「验证与风险成比例」）。

## 5. 下一步

- 已执行，见 §6。剩下的只有 §6.4 里留着不拆的文件；要动它们，各自单独做、配 DR / 快搜回放。

## 6. 11-21 执行结果

用户 11-21 定的顺序：Lib 分子目录 → 含糊 / 误导的文件名与放错层的文件 → 大文件拆分；「部分是一个整体的、关系紧密的或者难以拆分的不拆」（用户 11-21）。全部在分支 `claude/file-organization-naming-42993b` 上，一个主题一个提交，做完整理再合并（用户 11-21）。

### 6.1 Lib 分子目录

`src/Lib/` 107 个顶层条目中 95 个按领域进了 15 个子目录（`Errors/`、`Concurrency/`、`Server/`、`ProviderRouting/`、`Models/`、`Native/`、`Vector/`、`Acquisition/`、`Html/`、`FullText/`、`Paper/`、`Evidence/`、`Query/`、`Report/`、`Zotero/`），顶层只留各层都用的 10 个基础件（Logger、Paths、Result、HttpClient 等），`Discourse/`、`Pipeline/` 不动。只搬位置不改名；唯一的代码改动是 `Lib/Server/DaemonClient.ts` 开发模式下相对自身目录找 `Entry.ts` 与 `tsconfig.json` 的路径多一层 `..`。

### 6.2 改名与归位

- 误导 / 含糊的名字：`Lib/Query/QueryRoutes` → `RouteDedup`；`Providers/Search/SearchHelpers` → `CascadeSearch`；`Providers/Search/DomainUtils` 拆成 `Lib/Acquisition/UrlHost`（`urlHostname`，同时替掉 `FullTextExtractor` 里的私有副本；「domain」和领域数据库撞名）与 `Lib/Paper/PublicationYear`；`Services/Library/Management` → `Libraries`；`Lib/Models/LlmHelpers` 拆成 `Lib/Evidence/EvidenceBlocks` 与 `Lib/Models/LlmToolArgs`；`Services/Query/Evidence` 的纯函数拆进 `Lib/Evidence/ContextIds`、`Lib/Evidence/EvidenceScore`、`Lib/Paper/StoredAuthors`。
- `Services/Library/Operations.ts`（993 行，名为 Library，实际是在线搜索 + 排序 + 入库）：拆成 `Services/Online/{CandidateStore,CandidateSearch,CandidateRanking,SearchProvenance}`、`Services/Ingestion/IngestPapers`，`addPaperToLibrary` 进 `Services/Library/Libraries`。
- Services 里无状态、无 I/O 的搬进 Lib：`RRF`、`CandidateFusion`（→ `Lib/Query`），DR 的 `DomainEvidenceIdentity`、`EvidenceIdentity`（→ `Lib/Evidence`），`DomainReference`、`Figures`（→ `Lib/Report`）。有状态的（ThreadNumbering、SourceActivityLog、TodoState、各 registry / ledger）留在 Services；`ReviewIssues` 依赖 Services 侧的 `TodoItem` 类型，也留下。
- 前端：后端 `Lib` 改经 `@backend/Lib` 别名、后端类型经 `@/Types` 引入，不再写 `../../../../src/...`；`Pages/Dr/Shared` → `WritingFacts` + `RunFormat`，`Pages/Papers/Shared` → `LibraryFilter`（`CHUNK_WINDOW` 归 `Papers/Detail`），`Pages/Search/Components` → `ComposerOptions` + `Stepper` + `EvidenceCard`，`Pages/Settings/SectionsMisc` → 按设置节分成五个文件。

### 6.3 大文件拆分

做法：按顶层声明搬（连同前导注释），代码不改，只加 `export` 与 import；每个文件拆完用「去掉 import 后逐行排序比对」确认前后内容一致，再 `tsc` / eslint / 前端测试。纯函数进 `Lib/`，有 I/O 或状态的留在原目录。

| 原文件（行数） | 拆后 |
| --- | --- |
| `DeepResearch/Writer.ts`（2972） | `Writer.ts` 只留 `runWriter`（561）；阶段进 `WriterSections`、`WriterAbstract`、`WriterHardChecks`、`WriterReview`、`WriterMaterials`；纯函数进 `Lib/Report/{SourceClaims,SectionProse,WriterHandoff,CitationMapping,Assembly}` |
| `CLI.ts`（1724） | 每个命令组一个 `CLI/*.ts` 的 `register<Group>Commands`（与已有的 `registerDomainCommands` 同形），输出工具进 `CLI/Output`，Ctrl+C 状态进 `CLI/Abort`（导入的绑定不能赋值，改成 `setActiveCancel`）；各命令组 `--help` 前后逐字相同 |
| `DeepResearch/Orchestrator.ts`（1196） | `VerificationLedger`、`RoundPlanning`、`Coordinator`、`Redecompose`、`UserCheckpoint` |
| `DeepResearch/Tools.ts`（1149） | `ToolSpecs`（工具定义与角色工具集）、`PaperTools`（论文与库工具实现），`Tools.ts` 留分发与 batch |
| `FullText/ApiExtractor.ts`（1064） | `PublisherXml`（共用解析）、`ElsevierXml`、`JatsXml` |
| `OCR/LocalExtractor.ts`（1172） | `BlockLabels`、`DetectionText` |
| `DeepResearch/AgentLoop.ts`（1023） | `AgentLoopTypes`、`AgentLoopSupport` |
| `Types/DeepResearch.ts`（1010） | `Types/DrTools`、`Types/DrCheckpoints` |
| `Types/Settings.ts`（741） | `Types/ProviderSettings` |
| `Query/LocalRetrieval.ts`（749） | `RetrievalScope`、`FtsSearch`、`AnnSearch`、`RetrievalFilters` |
| `Query/EvidenceRationale.ts`（642） | `Lib/Evidence/EvidenceTags`、`Query/RunRationale` |
| `Query/QueryExecutor.ts`（932） | 过滤条件合并进 `Lib/Query/QueryFilters` |
| `Library/PaperRepository.ts`（609） | `Library/CorpusStats` |
| `Pages/Settings/SectionsModels.tsx`（617） | `SectionsEmbeddingReranker` |

### 6.4 留着不拆的（仍超 600 行）

| 文件 | 行数 | 原因 |
| --- | --- | --- |
| `Services/Query/QueryExecutor.ts` | 881 | `executeQuery` 一个函数约 800 行，是快搜的整条流程 |
| `Providers/OCR/LocalExtractor.ts` | 799 | `extractWithLocalDocling` 约 670 行，逐页提取的整条流程 |
| `Services/Query/DeepResearch/AgentLoop.ts` | 767 | `runAgentLoop` 716 行，靠闭包共享循环状态；拆要把状态改成参数，是行为层面的重构 |
| `frontend/src/Pages/SearchPage.tsx` | 650 | 一个页面组件，状态与 hook 都在组件里 |
| `frontend/src/Pages/DrPage.tsx` | 616 | 同上 |
| `src/Routes/Papers.ts` | 601 | 一个路由文件，只超 1 行 |

这三个大函数在两条生成回答的路径上（快搜、DR）或入库提取上，要动就单独做、配回放（按「验证与风险成比例」）。

### 6.5 没做的验证

- 没跑 DR 轻量抽查与 `yarn test:retrieval`：全部是搬位置，类型检查、lint、前端 288 个测试和 CLI `--help` 比对覆盖了引用关系，没覆盖运行时行为。
- 完整打包在 worktree 里跑不了（worktree 的 docext 原生包是旧版，要求 API v5，与本次改动无关）；合并后在 main 上补做了：`yarn build:backend` 通过，打包出的守护进程能启动，`scripts/time-local-extraction.ts` 跑 `packages/docext/test/sample.pdf` 走通了拆分后的本地提取路径。

### 6.6 和 03-19 管线重构的关系

[`2026-03-19-pipeline-restructure.md`](2026-03-19-pipeline-restructure.md) 修的第 1 个问题是「`OnlineSearch.ts` 搜索编排 + 论文获取 + 管线调度三合一」。这次拆的 `Services/Library/Operations.ts` 是同一种腐化又长了一轮：名为 Library，装的是在线搜索、候选排序和入库。03-19 定下的分层（流式连接、BaseStep 统一横切、下载 + OCR + 入库只在 `IngestionPipeline.ts`）一直在用，后来的名额按排名给、浏览器扩展回退、溯源与 tracing 都是往这个骨架里加；它管不到的是「新功能写进第一个调用它的文件」（第一原则 #4）。所以文件归属要随功能增长定期复查，不是一次整理就够。03-19 第 1 层的 `runWithFallback` 级联已在 05-05 换成并发竞速（`Lib/Concurrency/RaceFirstSuccess`），分层没受影响。
