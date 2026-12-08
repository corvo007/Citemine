# 检索路径盘点、共引参数收敛与快搜判读计时设计文档

> Date: 2026-12-08
> Status: Implemented & Verified (2026-12-08)
> Research type: Comparative & Validatory
> Prerequisites: 隔离沙盒生产消融产物位于 [prod-ablation](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/)

## 1. 问题定义

自 2026 年 4 月至 12 月，CiteMine 围绕「漏掉高引奠基文献」「跨语言词表失配」「深度研究 (Deep Research, DR) 偏好新论文」先后叠加了多条检索子路径与共引阈值补丁（`ftsEntitySearch`、`most_cited`、`field_cascade`、`CoCitation`、`s2_recommendations`、DR `find_similar` 与未提交的写作前 `CoCitedRecall.ts`），并在 12-07 合入了快搜两阶段按需判读（`11eb3711`）。路径膨胀与阈值分叉带来了概念重叠、额外外部请求与 DR 共引串题污染风险。本次设计旨在基于**与生产完全一致配置**的隔离消融与全库历史归因数据，完成四项工作：(1) 核算每条检索路径的独占贡献并删除零贡献冗余路径；(2) 追因并收敛快搜与 DR 的共引参数契约；(3) 审定未提交的 [CoCitedRecall.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/CoCitedRecall.ts) 并消除串题拉取；(4) 验证快搜两阶段判读耗时收益并完成归档。

## 2. 调研发现

### 2.1 决策上下文

- **硬约束：** 仅使用 SQLite (FTS5) + LanceDB，不引入外部搜索引擎或缓存队列；在线搜索硬截止 `10,000 ms`，补全截止 `15,000 ms`；默认生产模型组合为 `opencode-go/deepseek-v4.1-flash`（规划/回答/判读，关闭思考）、`Qwen/Qwen3-Embedding-8B`（4096 维）与 `Qwen/Qwen3-Reranker-8B`（`topN = 100`，`minRerankScore = 0.05`，`answerPassages = 60`）；`getS2Recommendations` 仍为论文详情页相似推荐路由 [Papers.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Routes/Papers.ts#L166-L185) 所依赖，不能删客户端函数本身。
- **被挑战并推翻的初始假设：**
  1. *初始假设：`most_cited` 与 `co_citation` 同属经典文献召回，两者功能重叠，可能可删 `most_cited`。* -> **被推翻**：逐篇抽检 23 题中仅靠 `most_cited` 进入 Top-10 的 60 篇非里程碑文献，**60/60 (100%) 重排相关性 `>= 0.80`**（含 `VGGNet`、`KEYNOTE-006`、`STEP 3`、`2024 NEJM FLOW` 等支柱试验与近期重磅试验），填补了共引前 3 名额之外的第二梯队空缺，且并发于 10s 窗口内零超时；同时 DR `search_online` 关闭了 `coCitationPath: false`，实际借 `keyphrases: queries` 依赖 `most_cited`。
  2. *初始假设：DR 库内必须把共引相对门槛 `topFraction` 降为 `0`，否则 `0.6` 在 DR 库选不出缺失经典（如司美格鲁肽 `0` 篇）。* -> **被推翻**：回溯证实「司美格鲁肽选 0 篇」是被 `CoCitation.ts` 默认含入库文献计数并按 `limit = 10` 提前 `break` 所致；改按「只数缺库文献（`missingOnly`）」计数后，保留 `topFraction = 0.6` 即可在 `semaglutide` 精准补出 4 篇核心试验，而在核心已齐的 `cuproptosis` 与 `battery` 自然返回 0 篇，彻底避免 `topFraction = 0` 下挖出 BNCT 串题文献与 VASP/PBE 通用工具论文的污染。
- **实测证据摘要：** 在线 23 题生产消融（15 经典 `balanced` + 8 近期 `recent`）、DR 6 历史池共引阈值矩阵、42 题本地检索回归消融、25 次已完成在线 DR 工具归因、5 条 12-07 快搜基线两阶段重放。
- **用户已确认决策：** 保留 `most_cited` 与 `ftsEntitySearch`；删除 `field_cascade`、`s2Recommendations`（快搜）及 DR/MCP `find_similar`；以 `missingOnly` 语义统一快搜与 DR 的共引阈值至 `TOP_FRACTION = 0.6`；将 D4 两阶段判读纳入已完成归档；判读徽章长度提示词用户已自行修改（本次实施绝不触碰 [EvidenceRationale.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/EvidenceRationale.ts) 与 [EvidenceTags.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Evidence/EvidenceTags.ts)）。
- **剩余不确定性：** 42 题本地回归集全部为英文提问检索英文库，尚未建立大规模「中文提问 -> 纯英文正文」配对评测集；当前保留 `ftsEntitySearch` 并设为日后复核条件。

### 2.2 证据台账 (Evidence Ledger)

| 主张 | 来源与类型 | 访问日期 | 实际支撑 | 矛盾与边界 | 适用性 | 来源质量 (Source quality) | 复核触发条件 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 在线 `field_cascade` 零里程碑独占贡献且无收益 | [online-ablation-summary.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/online-ablation-summary.json)（23 题生产实测消融） | 2026-12-08 | Arm 2 (`- field_cascade`) 入围里程碑 `31/48` 与 Full (`31/48`) 完全相等；`field_cascade:arxiv` 仅独占 1 篇非里程碑入围；`pubmed`/`biorxiv` 因串行频繁触及 10s 超时 | 无反例 | 直接适用于快搜与 DR `search_online` | High | 若未来重写 PubMed 布尔检索语法时重测 |
| `co_citation` 是在线经典奠基文献召回的核心支柱 | 同上 `online-ablation-summary.json` | 2026-12-08 | Arm 3 (`- co_citation`) Classic 里程碑由 `21/31` 暴跌至 `6/31`；总计由 `31/48` 跌至 `15/48`；`co_citation` 独占 8 篇里程碑与 15 篇入围 | 依赖 OpenAlex/S2 引用覆盖率与 >=20 篇有引文候选门槛 | 直接适用于在线搜索 | High | OpenAlex 参考文献覆盖率或停用时 |
| `most_cited` 具明确正收益（不可与 `co_citation` 互替） | 同上 `online-ablation-summary.json` + [online-pools.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/data/online-pools.json)（本地原始缓存） | 2026-12-08 | 虽预设里程碑仅差 1 篇（`30/48` vs `31/48`），但独占贡献 60 篇 Top-10 非里程碑文献且 60/60 `rel >= 0.80`（如 VGGNet、KEYNOTE-006、FLOW 2024），OpenAlex/S2 Internal 零超时；DR `search_online` 亦依赖之 | 使平均候选池扩大约 37.5 篇（88.2 -> 125.7），增加下游补全与重排量 | 直接适用于快搜与 DR `search_online` | High | 若 OpenAlex 配额预算大幅收紧时再评估收窄 `MOST_CITED_PHRASES` |
| 快搜共引不可放弃 `in-pool` 语义，DR 不可把 `topFraction` 设为 `0` | 同上 `online-ablation-summary.json`（实时 23 题 + DR 6 历史池矩阵） | 2026-12-08 | 快搜若改 `0.6 × missing-only`，Classic 里程碑由 `21/31` 跌至 `15/31`（丢失 6 篇池内低排名经典）；DR 6 池下 `0.0 × missing-only` 在 `cuproptosis` 捞出 2 篇 BNCT 串题文 (`c=13/12`)、在 `battery` 捞出 3 篇 DFT/VASP 方法文；`0.6 × missing-only` 零串题且补出 13 篇真缺口（`protac`+2/`kv`+3/`bnct`+4/`sema`+4） | KV cache 类跨基石方法论文（如 FlashAttention-2 `vsTopAll=0.46`）在 `0.6` 下被截断，但在 `0.6` 下已补入最核心 H2O/SnapKV/LongBench | 直接适用于快搜与 `CoCitedRecall.ts` | High | `CoCitedRecall` 改为 `0.6 + missingOnly` 后需跑一次 `cuproptosis` 端到端核对 |
| 快搜 `s2Recommendations` 与 DR `find_similar` 为零独占冗余路径 | `online-ablation-summary.json` + [dr-and-writer-stats.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/dr-and-writer-stats.json)（25 次 DR / 1,311 引用） | 2026-12-08 | Arm 5 (`+ s2_recommendations`) 里程碑增量 `0/48`，池膨胀至 145.3；全库 3,780 篇 `works.sources` 中 `s2_recommendations = 0`；25 次 DR 中仅 6 个子代理调过 `find_similar` 且 `0/6` 触发入库/引用 | `/api/papers/:id/similar` 仍复用底层 `getS2Recommendations`，须保留客户端方法 | 仅移除快搜选项与 DR/MCP 工具 | High | N/A |
| 本地 `ftsEntitySearch` 在英文同语回归集上净增益为零 | [local-ablation.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/local-ablation.json)（42 题生产回归） | 2026-12-08 | `Full` 与 `Without entity_fts` 在 `@60` 均命中 295 段直接证据（`5.69 p/q`），`entityFtsGainedDirectSlots = 0`、`entityFtsLostDirectSlots = 0`；对比 `FTS-only` (206) 与 `ANN-only` (216)，双路协同不可互替 | 42 题均为英文问题，无法直接证伪极端跨语言（中问英）边界 | 仅证伪英文同语增益 | Medium（跨语言场景外推受限） | 补建 10~15 题中问英实体回归集后再决定去留 |
| 快搜两阶段判读 (`11eb3711`) 彻底消除回答后判读拖尾 | [rationale-timing.json](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/results/prod-ablation/rationale-timing.json)（5 条 12-07 基线配对重放） | 2026-12-08 | 4 条带回答查询 Stage 1 精准判读 `60` 段、`explaining` 全部缩短（-0.76s 至 -5.40s），`tailWaitAfterAnswerMs` 仅 `1~25 ms`；未读 `23~40` 段转至按需 Stage 2（10.4s~16.3s）；`listOnly=true` 保持全量判读 100 段 | 实测重放于本地 `127.0.0.1:3425` 代理健康条件下 | 直接适用于生产快搜 | High | 并发调整或更换 Judge 模型时复用脚本对比 |

### 2.3 核心分项发现与对抗性检验

- **在线路径能力矩阵（23 题生产消融）**：
  - `Arm 0 (Full Prod)`：`Classic Acq 21/31`、`Recent Acq 10/17`、`All 31/48`、均值池 `125.7`、入围 `11.1`。
  - `Arm 2 (- field_cascade)`：`31/48`（完全无损）；`Arm 3 (- co_citation)`：`15/48`；`Arm 4 (search + co_citation only)`：`30/48`（池 `85.5`）；`Arm 5 (+ s2_recommendations)`：`31/48`（池 `145.3`）。
  - *对抗性检验*：「如果删掉 `field_cascade`，PubMed / ArXiv / bioRxiv 专业查询是否会退化？」核查 [CascadeSearch.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Providers/Search/CascadeSearch.ts) 与 `QueryBuilder.ts`：三者均通过串行宽松重试触发，而在 10s 在线截止内，这三路几乎总与普通 `rewrites` 撞车或超时（`field_cascade:arxiv` 全 23 题仅独占 1 篇普通入围，PubMed/bioRxiv 独占为 0）。常规 `provider.search(rewrites)` 已完整保留。无实质反对风险。
- **共引配置分叉追溯与统一**：
  - 在 2026-11-10 (`c18e135b`) 至 12-08 (`870fcdec`) 演进中，快搜逐渐积累了 5 个参数：`MIN_CITING = 20`、`MIN_CITED_BY = 8`、`SHARE = 0.05`、`TOP_FRACTION = 0.6`、`LIMIT = { balanced: 3, classic: 5, recent: 3 }`（其中 `recent` 另设 `CO_CITATION_RECENT_POOL = 15`）。
  - 同日编写的 DR [CoCitedRecall.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/CoCitedRecall.ts) 已沿用 `rankByCoCitation` 前 3 个参数，但因 `CoCitation.ts` 的 `ranked.length === plan.limit` 把已在库文献算作占位，导致 DR 在 4 个研究库试跑时被库内文献挤成 0 名额；当时误判 `0.6` 过严，从而在 `CoCitationPlan` 额外开了 `topFraction?: number` 设为 `0`，并用 `pool: 100` 绕过计数，由此造成两套行为与参数分叉，且在 `cuproptosis` 等核心已齐的库中下探出 BNCT 串题文献与通用 DFT 方法文。
  - *对抗性检验*：「统一为 `0.6` 后，DR 遇到像 KV cache 那样高引基础论文多的领域会不会补太少？」核查 `multi_runs.json`：在 `0.6 + missingOnly` 下，`kv` 仍精准补出最关键的 3 篇缺失核心方法（H2O、SnapKV、LongBench），`semaglutide` 补出 SUSTAIN-6/LEADER/SELECT/REWIND 4 篇核心结局试验，`bnct` 补出 4 篇奠基文，`protac` 补出 Ciulli 2017 与 Crews 2001，已足够覆盖主要认知缺口，同时彻底免疫低共引尾部噪声。
- **快搜两阶段判读（D4）**：
  - Stage 1 并发判读恰好在回答 LLM 吐完前收敛（答完拖尾等待 `1~25 ms`），彻底验证「判读不拖累总响应时长」的初始工程目标。

## 3. 设计讨论

在研究简报与后续追问中，用户首先对「删除 `most_cited`」提出审慎质疑：**User Insight**（用户追问 `"most cited 目前是什么样一个模式"`），促使我们从候选池明细层拆解了 `most_cited` 与 `co_citation` 的交互关系及 DR `PaperTools.ts` 耦合情况，最终发现 `most_cited` 单独贡献的 60 篇 Top-10 非里程碑论文相关性全在 `>= 0.80` 区间，证明其并非重复造轮子，而是处于「相关性检索第 1~3 页之后」与「共引 3 名额之外」的中层支柱召回。

随后用户针对共引参数提出第二个关键追问：**User Insight**（用户追问 `"能否追溯为什么配置分叉"`），指出应在删除或修改分叉前弄清它是被底层代码语义逼出来的还是方法差异。回溯历史提交与 6 个 DR 历史池分布后证实，分叉的根本原因在于 `CoCitation.ts` 将「池内文献占名额」耦合进 `plan.limit`，进而诱导外部以 `pool: 100` + `topFraction: 0` 硬绕；用 `missingOnly` 语义替代 `topFraction` 分叉即可一举收敛两处。

对于本地 `ftsEntitySearch`、D4 判读与日志警告，用户明确确认：**User Insight**（`"2。可以暂时不动 3.能否追溯为什么配置分叉 4.认可 5.已经修改 所以就1我还有点纠结"`），并在看到 `most_cited` 逐篇数据与分叉归因后以 `"ok"` 确认了完整收敛方案。据此，被否决的替代方向包括：(1) 删除 `most_cited`（代价过大，损害中层高引与 DR 子检索）；(2) 立即删除 `ftsEntitySearch`（缺少跨语言基准证据）；(3) 将快搜默认改造成跳过池内文献的 `missingOnly`（会导致 6 篇池内低排经典跌出 Top-10+coCited 列表）。

## 4. 技术方案

### 4.1 清理零贡献在线子路由 (`field_cascade`)
1. 在 [ArXiv.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Providers/Search/ArXiv.ts)、[BioRxiv.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Providers/Search/BioRxiv.ts)、[PubMed.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Providers/Search/PubMed.ts) 中移除 `searchPlan` 方法及对 `CascadeSearch`、`QueryBuilder` 的导入（保留三者的正常 `adapter.search` 改写检索路线，及 OpenAlex 与 S2 Internal 的 `most_cited` `searchPlan`）。
2. 全局检索确认无其他生产调用后，删除 `src/Providers/Search/CascadeSearch.ts`；若 `src/Providers/Search/QueryBuilder.ts` 仅余测试脚本引用，按第一原则 #2/#3 决定是否同步清理 `QueryBuilder.ts` 及 `scripts/{evaluate-query-planning,test-search-pipeline}.ts` 内过期单测并更新 [src/Providers/CLAUDE.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Providers/CLAUDE.md)。

### 4.2 清理零独占路径 (`s2Recommendations` 与 DR/MCP `find_similar`)
1. **快搜推荐开关**：从 [ProviderSettings.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Types/ProviderSettings.ts)（注意保留反序列化对历史 JSON 多余键的 `.passthrough()` 或安全忽略以防旧库 `app.db` 解析报错）、[Settings.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Types/Settings.ts)、[CandidateSearch.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Online/CandidateSearch.ts#L268-L315)、前端设置页 [Payloads.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/frontend/src/Pages/Settings/Payloads.ts)、[SectionsSources.tsx](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/frontend/src/Pages/Settings/SectionsSources.tsx) 与 `I18n/Settings.ts` 移除 `s2Recommendations` 配置与执行分支。
2. **DR 与 MCP `find_similar` 工具**：从 [DrTools.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Types/DrTools.ts)、[ToolSpecs.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/ToolSpecs.ts)、[PaperTools.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/PaperTools.ts)、[Tools.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/Tools.ts)、[ToolCallSchedule.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/ToolCallSchedule.ts)、[PromptRules.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/PromptRules.ts)、[CandidateCache.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/CandidateCache.ts)、[MCP.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/MCP.ts)、[MCP/Prompts.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/MCP/Prompts.ts)、[MCP/Format.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/MCP/Format.ts) 与 [EvidenceBlocks.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Evidence/EvidenceBlocks.ts) 移除 `find_similar` 工具定义与提示词。
3. **保留底层客户端**：`src/Providers/Clients/SemanticScholar.ts` 中的 `getS2Recommendations` 仍供论文详情页「相似论文」标签的交互路由 [Papers.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Routes/Papers.ts#L166-L185)（`GET /api/papers/:id/similar`）调用（经全局检索确认，由 [Client.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/frontend/src/Lib/Api/Client.ts#L354)、[PapersPage.tsx](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/frontend/src/Pages/PapersPage.tsx#L191) 与 [Detail.tsx](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/frontend/src/Pages/Papers/Detail.tsx#L189) 活跃调用），予以保留。检索管线侧淘汰 `s2Recommendations` 与 `find_similar` 不仅基于实证零贡献，还出于架构判断：Semantic Scholar `/recommendations/v1/papers/` 是脱离研究问题的静态向量黑盒，只接收种子 `paperIds`、无法引入问题语境、结果不可解释，在铜死亡等运行中实测拉出共享表层词的无关临床试验，且强绑定 `s2Id` 与 S2 公共 429 限流；在原理与可控性上全面劣于自研可溯源的引文图共引算法（`CoCitation.ts` / `get_references`）配合问题锚定重排器。

### 4.3 统一共引参数契约 (`CoCitationPlan`)
修改 [OnlineRankScoring.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Query/OnlineRankScoring.ts)、[CoCitation.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Online/CoCitation.ts) 与 [CoCitedRecall.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/CoCitedRecall.ts)：

```ts
export interface CoCitationPlan {
  /** 最终纳入或补入的上限（快搜为 3/5；DR 写作前补入为 10）。 */
  limit: number;
  /** 扫描候选共引作品时的窗口上限（recent 为 15；missingOnly 时取批量解析上限 100）。 */
  pool: number;
  /** 仅纳入该年份及之后的作品；null 表示不限年份。 */
  sinceYear: number | null;
  /**
   * 为 true 时仅把库/池中尚未拥有的新增作品计入 `limit`，已在库作品不占用名额（DR 补入使用）；
   * 为 false（默认）时池内与新增作品共同计入 `limit`（快搜维持不变以保低排经典）。
   */
  missingOnly?: boolean;
}
```

- **撤掉 `topFraction?: number` 分叉**：`rankByCoCitation(referenceLists, limit)` 两处一律使用 `CO_CITATION_TOP_FRACTION = 0.6`（`MIN_CITING = 20`、`MIN_CITED_BY = 8`、`SHARE = 0.05`）。
- **`CoCitation.ts` 循环逻辑**：当 `plan.missingOnly === true` 时，`candidate != null` 不推入 `ranked`（或只统计 `added.length === plan.limit` 作为 `break` 条件，从而不消费缺库名额）；快搜 `coCitationPlan()` 保持 `missingOnly: false`。
- **`CoCitedRecall.ts` 调用**：改为 `findCoCitationPath(candidates, { limit: RECALL_LIMIT, pool: RECALL_POOL, sinceYear: null, missingOnly: true }, signal)`，直接取 `path.added`（不再设置 `topFraction: 0`）。

### 4.4 文档归档
- 将「删除 `field_cascade`、快搜 `s2Recommendations`、DR/MCP `find_similar`」附本次生产消融数据写入 [abandoned.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/plans/abandoned.md)。
- 更新 [retrieval-pipeline.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/retrieval-pipeline.md) 与 [CLAUDE.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/CLAUDE.md)；将已验证通过的 D4 快搜两阶段判读收尾并入 [completed-archive.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/plans/completed-archive.md)。

## 5. 实施路线图

| 阶段 | 范围与预计改动 | 验收标准 |
| --- | --- | --- |
| Phase 1：共引参数收敛 | 改动 `OnlineRankScoring.ts`、`CoCitation.ts`、`CoCitedRecall.ts`（约 50 行） | 运行 `yarn typecheck` 通过；对 `cuproptosis` 与 `semaglutide` 历史库验证：`cuproptosis` 补入 0 篇 BNCT 串题，`semaglutide` 精准补入核心 CVOT 文献 |
| Phase 2：移除零贡献检索路径 | 移除 `field_cascade`（3 个搜索适配器 + `CascadeSearch.ts` + 评估 `QueryBuilder.ts`）、`s2Recommendations`（配置/前端/检索）、`find_similar`（DR/MCP 工具与提示） | 全局 `grep` 确认零残留标识符；`yarn typecheck && yarn lint` 全绿；端到端在线检索与 DR `search_online` 单测通过 |
| Phase 3：文档沉淀 | 更新 `abandoned.md`、`completed-archive.md`、`retrieval-pipeline.md`、`CLAUDE.md` | 全部链接与状态同步 |

## 6. 开放问题

1. 未来补充一组「中文提问 -> 纯英文论文库」10~15 题配对评测集后，重新运行 `ablation-local-prod.ts` 评估 `ftsEntitySearch` 在跨语言长尾场景下的真实独占增量，再最终决定是否删除该本地路径。

## 7. 参考来源

- **实测消融产物：** [ablation-online-prod.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/scripts/ablation-online-prod.ts)、[ablation-local-prod.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/scripts/ablation-local-prod.ts)、[analyze_dr_and_writer.py](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/scripts/analyze_dr_and_writer.py)、[ablation-rationale-timing.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/scripts/ablation-rationale-timing.ts)。
- **项目内部历史调研：** [2026-12-08-dr-recency-check.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/2026-12-08-dr-recency-check.md)、[2026-12-08-cocitation-methods-comparison.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/2026-12-08-cocitation-methods-comparison.md)、[2026-12-07-dr-and-quick-search-latency-work.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/2026-12-07-dr-and-quick-search-latency-work.md)。
- **核心代码实现：** [OnlineRankScoring.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Lib/Query/OnlineRankScoring.ts)、[CoCitation.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Online/CoCitation.ts)、[CoCitedRecall.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/CoCitedRecall.ts)、[PaperTools.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Services/Query/DeepResearch/PaperTools.ts)、[OpenAlex.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Providers/Search/OpenAlex.ts)、[SemanticScholarInternal.ts](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/src/Providers/Search/SemanticScholarInternal.ts)。

## 8. 实施与验收结果 (2026-12-08)

- **静态与单测验证**：`yarn typecheck`、`yarn lint`、`yarn test:frontend`（82/82 测试文件、350/350 用例）与 `scripts/test-dr-report-architecture.ts`（130/130 用例）全部通过；全局检索 `CascadeSearch`、`QueryBuilder`、`s2Recommendations`、`s2_recommendations`、`find_similar`、`executeFindSimilar`、`findSimilarParamsSchema`、`topFraction` 在 `src/`、`frontend/src/` 与 `scripts/` 均为 `0` 命中。
- **隔离沙盒共引回放（Check A，`cuproptosis` / `lib-1fc07bcd5f6b`）**：全库 `128` 篇论文（OpenAlex 查得 `120` 篇参考文献，最高共同被引 `73/120` 篇已在库）执行 `findCoCitationPath(..., { limit: 10, pool: 100, sinceYear: null, missingOnly: true })`，耗时 `1,549 ms`，结果 `addedCount = 0`、`rankedCount = 0`、`bnctOffTopicCount = 0`，彻底消除 `topFraction = 0` 时的 BNCT 串题误入。
- **归档闭环**：淘汰路径与架构理由已记入 [abandoned.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/plans/abandoned.md)，检索管线细节已更新至 [retrieval-pipeline.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/retrieval-pipeline.md)，本项与 D4 快搜两阶段判读计时验证均已归档至 [completed-archive.md](file:///Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/plans/completed-archive.md)。
