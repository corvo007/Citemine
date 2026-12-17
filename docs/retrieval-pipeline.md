# 检索管线细节

CLAUDE.md「检索管线」一节的展开：快搜管线、论文摘要的去向、在线 / 混合检索、@ 引用论文。改这些行为时同步本文档与 CLAUDE.md 的摘要；其余架构现状见 `docs/architecture.md`。

## 快搜管线

```
问题 → Planner（核心实体 + 跨语言改写）→ FTS(AND/OR + entity-only；12-08 42 题英文回归显示 `ftsEntitySearch` 中性，暂保留待补中问英基准复核) + ANN → RRF → 正文质量过滤（文本是不是证据由 `Lib/Evidence/EvidenceClassifier.ts` 判定；另有过短、占位符、论文标题几条硬规则；版面标签为参考文献 / 侧栏 / 首页脚注的文本在提取时就删掉，入库时得分 > 0.95 的段落不建检索视图）/ 对象去重 → Reranker 全候选打分 → 每篇最多两段 → 前 100 段列表 → 回答读前 60 段（`retrieval.answerPassages`，11-15 起默认 60；不足时尾巴摘要补位）立即流式生成，同时 EvidenceRationale 在后台分两阶段按需判读（`11eb3711`，Stage 1 先判读回答所读 60 段，并发 `retrieval.judgeConcurrency` 默认 8，答完后拖尾等待 1–25 ms；其余未读段落按需进入 Stage 2）；只列证据同一列表、全量判读、不生成回答
```

## 论文摘要的去向（11-07 起）

判读给列表每一段附所在论文的摘要（`Study background`，段落本身是摘要时不附；11-24 起只有表格段落摘句（摘相关数据行，连表头显示），正文不摘；因此不再按摘句判断说明是否出自摘要，改由 prompt 写明说明只讲段落本身）；回答给每篇论文第一段附摘要，后面的段指回第一段；DR 各角色的 `search_library` 结果同样每篇第一段附摘要、后面指回，每个 agent 每篇只给一次（11-15 用户决定，追问不附）；段落重排不看摘要，在线候选排序看题名 + 摘要；来源抽屉在引用段落前显示可折叠的论文摘要，补上只出自摘要的数字的溯源（`docs/reports/2026-11-09-answer-abstract-provenance-spotcheck.md`）。附摘要对回答质量的作用未单独评测，撤掉前先读 `docs/plans/2026-11-07-second-stage-evidence-selection.md` 11-08 对照与回滚条（教训 #80）。

## 在线 / 混合检索

在线 / 混合时本地召回之后走 OnlineSearch：多源搜索（常规改写检索 + OpenAlex 与 S2 网页另走 `most_cited` 按关键短语取被引最多的作品，不取撤稿，12-08 23 题消融证实其独占 60 篇相关性 >= 0.80 的中层支柱文献且供 DR `search_online` 复用故保留；12-08 移除零贡献的 `field_cascade`、快搜 `s2Recommendations` 及 DR / MCP `find_similar`，原因见 `docs/plans/abandoned.md`；截止前到的候选全部入池，不按篇数截）→ 去重（同 DOI，或同题名且第一作者对得上；留正式版，再留较新的版本，引用数取两者较高）→ 补引用数与摘要（缺的按 DOI 查 OpenAlex，补不上的再查 S2 网页前 10 篇，11-15 起含缺摘要的，`docs/reports/2026-11-15-missing-abstracts.md`）+ enrich，同时取候选的参考文献 → 候选排序（logit 门控，引用与期刊质量在切题论文间起作用，撤稿不加分）→ 前 `topCandidates`（默认 10）篇获取、入库 `targetIngested`（默认 5）篇，名额按排名给（`Lib/Pipeline/RankedQuota.ts`，教训 #76）；共引另走一路（统一由 `CoCitationPlan` 控制，快搜与 DR 共用同一套相对门槛：至少 20 篇有参考文献的候选、至少 8 篇共同引用且占 5% 以上，并达到被引最多者的六成 `TOP_FRACTION = 0.6`，不取撤稿，`docs/reports/2026-12-08-cocitation-methods-comparison.md` 与 `docs/plans/2026-12-08-retrieval-path-convergence.md`；快搜按文献偏好取名额：均衡 3 篇 / 经典优先 5 篇 / 新近优先只取近 3 年的 3 篇，保持 `missingOnly: false` 使池内低排经典仍占席位、不占相关度一路名额、不受相关度下限约束、全部尝试获取；DR、追问与 MCP 的检索不走这一路，用户 11-10；深度研究改在写作前对整个研究库由 `CoCitedRecall.ts` 补一次，复用同一 `0.6` 门槛、仅设 `missingOnly: true` 与 `limit: 10, pool: 100, sinceYear: null` 使已在库作品不占用补入名额，不过相关度、既能补出缺失核心试验又避免核心已齐时拉出低共引串题噪声，见 `docs/reports/2026-12-08-dr-recency-check.md`）；没成为全文的候选以摘要作证据（回答读这些）；排在获取名单之后、重排相关度 ≥ 0.5 的候选也以摘要列出，接在后面、列表总数不超过 `reranker.topN`，不再获取；判读两阶段覆盖整个列表（摘要也判），回答在 `retrieval.answerPassages` 条额度（默认 60）内用尾巴摘要补位（全文段落与获取名单的摘要不足额度时），其余尾巴摘要在证据栏折叠（用户 11-15：给模型什么材料由推理判断，证据多比少好，配对评测不作否决，`docs/reports/2026-11-15-low-evidence-count-obesity-testosterone.md`）→ 补检索新入库论文（只检索本次在线检索入库或复用的论文；一篇也没有时不再检索，在线模式只列候选摘要，混合模式另有本地召回的段落，入库目标库里的其他论文不会混入，12-18 审查 QS1-05）。文献偏好（均衡 / 经典优先 / 新近优先）随查询保存，见 `docs/plans/2026-11-10-classic-vs-recent-preference.md`。参考文献来源可在设置中排序（默认 OpenAlex → S2 网页 → S2 API → CrossRef），单篇参考文献查询共用（`docs/reports/2026-11-09-cross-discipline-spot-check.md`）。

## @ 引用论文

问题里 @ 引用了论文时（三个输入框都能 @，最多 10 篇）：快搜把被引论文跨库、不加筛选召回，`keepCitedPapers` 保证它们的段落进列表，回答无论判读都读；规划与检索看「[cited paper N]」，规划器另读每篇的题名与摘要，问题本身是关于这些论文（对比、找类似研究）时围绕它们规划，问题有自己的主题时只按主题规划；重排看题名，判读看题名并在问题后另读被引论文的摘要（用来认出被引论文，与每段附的摘要不同；教训 #78）。追问与 DR 先读被引论文再检索。
