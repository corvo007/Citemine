# 大文件整理：超过 600 行的生产文件

> 日期：2026-11-17
> 状态：待办，未排期，没有动手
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

- 等用户排期。排期后第一步是读 `Writer.ts` 全文，确认 §3 第一条。
- 11-21 定的顺序：Lib 分子目录（已完成）→ 含糊 / 误导的文件名与放错层的文件（`Services/Library/Operations.ts`、`Lib/Query/QueryRoutes.ts`、`Providers/Search/DomainUtils.ts`、`Lib/Models/LlmHelpers.ts` 等）→ 本文的大文件拆分。
