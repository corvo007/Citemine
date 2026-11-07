# DR / MCP `search_library`：每篇上限与概念组的 T6 回放

日期：2026-11-07。背景：Antigravity 11-07 提案的 D5（DR 非 Writer 角色与追问补每篇上限）、MCP `search_library` 是否保留重排（CLAUDE.md「待你决定」）、B5 前半截（DR / MCP 的哑 `QueryPlan` 没有 `retrievalConcepts`，FTS 退成全词 OR）。方法：`scripts/t6-search-library-check.ts` 用 10-19 那次 DR 的 6 条真实 `search_library` 查询（T6，`git show acc760c:docs/research/assets/2026-10-21-post-july-review/t6-dr-queries.json`）只走本地检索，不调重排器与 LLM，比较三种页面：融合顺序原样、融合顺序每篇最多 2 条（召回 4 倍后限量）、手写概念组驱动 FTS 后每篇最多 2 条。

## 每篇最多 2 条（D5）

| 查询 | 原页面 | 每篇 ≤ 2 | 变化 |
| --- | --- | --- | --- |
| Q1 evaluator，8 条 | 5 篇 | 5 篇 | 同 |
| Q2 evaluator，6 条 | 2 篇（Lau 2015 占 5 条） | 4 篇 | Lau 2015 保留 2 条，补进 Knudsen 2019、2025 综述 |
| Q3 writer，6 条 | 3 篇 | 4 篇 | 多一篇 2026 综述 |
| Q4 writer，6 条 | 2 篇（PIONEER 1 占 5 条） | 4 篇 | 补进 PIONEER 2、PIONEER 4、estimand 指南综述 |
| Q5 reviewer，5 条 | 4 篇 | 4 篇 | 同，STEP 1 NEJM 原文仍第 1 |
| Q6 reviewer，5 条 | 2 篇（肾脏次要结局论文占 4 条） | 4 篇 | **补进 SOUL 主试验论文**（原页面没有） |

结论：4/6 页面变宽，原始研究一篇没丢，Q6 还找回了主试验。已落地：`Tools.ts` 的 `DEFAULT_SEARCH_LIBRARY_POLICY = { minTopK: 1, maxChunksPerPaper: 2 }`，对所有没有自定策略的角色与追问生效，带 `paperIds` 的调用不受影响；Writer 保持自己的 `{ 10, 1 }`。

## MCP `search_library`

11-07 重放标签下候选带内前十的直接率：重排顺序开发集 64.3%、困难集 33.1%；RRF 顺序 63.9%、26.9%。重排在困难题上更好，开发题打平，T6 担心的"原始研究被综述压下"在直接率上没有显现。决定：**保留重排**，`maxPerPaper` 默认 2（调用方可调大），并沿用快搜的 `retrieval.minRerankScore` 底线。CLAUDE.md「待你决定」里这一条关闭。

## 手写概念组（B5 前半截）

| 查询 | 与"每篇 ≤ 2"页面重合 | 变化 |
| --- | --- | --- |
| Q1 | 7/8 | 多一篇 SUSTAIN 2017 |
| Q2 | 4/6 | 混进替尔泊肽偏倚激动剂论文 |
| Q3 | 6/6 | 同 |
| Q4 | 4/6 | 同质 |
| Q5 | 3/5 | **STEP 1 NEJM 原文被挤掉**，混进撤药反弹与多激动剂综述 |
| Q6 | 2/5 | 找回 SOUL 主试验，丢了荟萃分析 |

结论：agent 的查询短而聚焦，全词 OR + BM25 + ANN + RRF 已是正常的混合检索基线；概念组 AND 阶梯只对多实体长问题有价值，手写组还会把关键原文挤掉。B5 前半截不做，不给工具加 `concepts` 参数。

## 未动

- B5 后半截（Planner 把结局词塞进第 3 个概念组，deepseek-flash 约 25%）：另开一轮，用 `scripts/evaluate-query-planning.ts` 的 14 例回归。
