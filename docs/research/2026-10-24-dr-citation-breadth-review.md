# DR 引用广度：历史回溯、当前瓶颈与增强方案

> 日期：2026-10-24
> 状态：调研与诊断完成，方案待用户决定
> 起因：BNCT 回放稿评分（`2026-10-24-dr-writing-quality-vs-human-reviews.md` §7）给"证据与引用"15/20：每句引用 0.61（Hou 0.99 / Müller 1.01），76 篇引用对 Hou 250 篇。用户指出这个问题"反复讨论了很多次"，要求先回溯再调研。

## 1. 结论先行

**诊断变了。** 5 月的根因是库太小（48 篇），这一点已经修好：BNCT 运行入库 189 篇、1,212 个证据块。但 14 次有记录的运行给出同一条上限：只要库 ≥ 138 篇，最终引用数就停在 66–84 篇，与库再大无关（138 → 67，155 → 66，182 → 84，301 → 69，323 → 69，189 → 71）。**瓶颈已经从研究阶段挪到写作阶段的证据浮现和引用方式**，而追踪表里仍写着"根因在研究阶段覆盖率"（W-14），这是一次前提漂移（第一原则 #20）。

两条量化证据：

| 指标 | BNCT 回放稿 | Hou 2021 |
|---|---|---|
| 每个引用位点的平均引文数 | 1.16 | 2.25 |
| ≥2 篇并引的位点占比 | 15% | 51% |
| ≥3 篇并引的位点占比 | 1% | 24% |
| 库内论文被引比例 | 71 / 189 = 38% | — |

Hou 的 250 篇不是搜得更多，是**同一个论断后面并引 2–5 篇**。我们的写作者每个论断引一篇，122 个位点只装得下 1.16 × 122 ≈ 141 次引用、76 篇论文。把并引做到 Hou 的水平，同一个库就能产出 110–130 篇引用，每句引用从 0.61 升到 1.0 左右，**不需要多搜一篇论文**。

## 2. 历史回溯

| 时间 | 来源 | 当时的判断与做法 | 结果 |
|---|---|---|---|
| 03-26 ~ 03-30 | session f5300697、`2026-03-30-dr-next-improvements.md` | `search_online` 上限 30 篇；子问题"≥5 篇" | 库 33–50 篇，引用 = 库大小（100% 被引） |
| 04-27 | session 1d40f6c5 | 梳理出 6 层限制链（maxRounds / maxStepsPerAgent / DR_MAX_SEARCH_RESULTS / 并行数 / 每节证据上限 / 80% context）。用户要求"看看引用 100 篇是什么样"，maxSteps 改 999、每节证据 15 → 30 | 库 158–323 篇，引用 41–69 篇，被引比例跌到 13–26%。**库大了，引用没有同比例涨**——这是第一次出现写作侧上限，当时没有识别 |
| 05-11 | session c2904f7e、`2026-05-11-dr-writing-quality-pipeline-design.md` | 用户："一篇一引也适用……10 篇文章就写完了，这是 review 吗"；"LLM 天生会偷懒……需要修改 researcher？让上下游联动"。设计了五段联动：Coordinator 文献池不重叠 → Researcher ≥8 篇 ≥4 组 → Evaluator 跨子问题去重审计 → Writer R15 "每个 ctx 只引一次" → Reviewer D4 集中度检查 | 全部实施 |
| 05-12 | `2026-05-12-dr-quality-regression-investigation.md` | 引用跌到 27 篇。三个根因：(1) Researcher 更挑剔 + Evaluator 阈值 ×5 太低，库只有 48 篇；(2) R15 让写作者在**同一篇论文的不同块之间跳**（89 个 ctx → 27 篇）；(3) 修订因结构不匹配被整体丢弃 | 阈值与 R15 调整，CLAUDE.md 记"DR 搜索覆盖率不足——根因：researcher 选择性过高 + evaluator 阈值过低" |
| 06-25 | session f618d7cb | "寒门难出贵子" 17 篇引用、库 39 篇、只跑 1 轮。判断：库太小、evaluator 判 sufficient 太快、中文题英文库覆盖差 | 建议未落地 |
| 10-21 | `2026-10-21-asta-search-insights-positioning.md` | Asta paper-finder 快搜沿片段中的引用补找论文（`snippet_snowball`），CiteMine 的引用追踪主要供 DR 调用 | 记为可借鉴，未实施 |
| 10-24 | BNCT E2E + 回放 | 库 189 篇（研究两轮、13 个 agent、37 次 `ingest_papers` 请求 191 个候选）、引用 71 → 76 篇、被引 38% | 本文 |

**要点**：05-11 的"一篇一引"方向是对的（引用广度是质量信号），但执行成了"不许重复引用"，被 R15 的块跳跃反噬；之后注意力全部回到研究阶段的库大小，而 04-27 就出现过的"库 300 篇只引 69 篇"从未被当作独立问题。

## 3. 当前做法（代码事实）

**研究阶段**（`Prompts.ts`、`Tools.ts`）：

- 协调者 3–8 个子问题；每个 Researcher 目标"成熟主题 6–8 篇、3–4 个独立研究组"，`maxStepsPerAgent` 23，`search_online` 每次最多 40 个候选，`ingest_papers` 每次 ≤50 个候选 ID。
- 引文追踪：`get_references`（前向/后向，`References.ts` 走 S2 → OpenAlex → Crossref/OpenCitations，上限 100）和 `find_similar`（S2 推荐）。协议第 4 步"若发现关键论文，`get_references` 1–2 次"，但"预算优先级"一节明确写**"先跳过 get_references"**。BNCT 13 个 Researcher 共调 10 次，全部是后向引用，没有前向。
- 两轮上限（`maxRounds` 2）。BNCT 第一轮 Evaluator 判不充分（22 个冲突），第二轮 5 个 agent 补齐后判充分。

**写作阶段**（`Writer.ts`、`WriterPrompts.ts`）：

- 每节一个独立 agent，`maxWriterSteps` 25，工具是 `search_library` / `read_paper` / 领域记录工具。BNCT 每节 4–10 次 `search_library`。
- `search_library` 的 `topK` 默认 **5**，DR 路径走融合排序、不重排、**没有每篇论文的块数上限**（快搜有"每篇最多两段"，DR 没有）。5 个块经常来自 2–3 篇论文。
- Prompt 里关于引用的规则：找最能回答本节论断的证据；"优先独立研究，但不要为了避免重复引用而换弱源"；同一研究的两条记录不算独立证据。**没有任何一句说"几篇研究支持同一论断时并引"**。
- 写作者拿到的 handoff 有 `keyPaperIds` 和 Evaluator 自由文本，没有"本节可用的论文清单"。库里 189 篇，每节写作者只看见自己搜到的 20–50 个块。
- Reviewer D4 查引用是否支持论断、是否集中；不查"该并引处只引了一篇"。

## 4. BNCT 运行拆解

| 阶段 | 数字 |
|---|---|
| 研究两轮 | 13 个 agent，`search_online` 41 次，`ingest_papers` 37 次 / 191 个候选，`get_references` 10 次 |
| 入库 | 165 篇在 DR 库（审计口径 189 篇含跨库），1,212 个证据块；139 篇有 20+ 块、15 篇 5–19 块、11 篇 0 块 |
| 写作 | 10 节 × 4–10 次 `search_library` × topK 5 ≈ 350 个块位，高度重叠 |
| 引用 | 71 篇（回放 76 篇），122 个位点，1.16 篇/位点 |
| 未被引 | 118 篇（62%）。其中一部分是入库时就偏题的，但没有数据说多少 |

可用性一章显示研究阶段并不缺来源：7 个文献库 + 3 个注册/监管库都搜了，缺的 11 条全是具体论文取不到全文。

## 5. 外部调研

- **引文扩展是公认最大的召回杠杆**。arXiv 2605.29234（2026）："Rethinking Literature Search Evaluation"：在 250 篇的 RollingEval-Jun25 上，纯 API 搜索召回 <20%，加上"沿参考文献广度优先扩展"的 Deep Research 管线 >80%。同文另一个结论对我们有用：**人类引用列表不是金标准**——中立 LLM 评审只认为 51% 的人类引文"中等以上相关"，人类引直接合作者的概率是 AI 重排器的 2.5 倍。所以"引用数追平 Hou"不该是目标，"每个论断的支持源都被引出来"才是。
- **PaSa**（ByteDance，ACL 2025，arXiv 2501.10120）：Crawler 在"搜索 / 扩展引文 / 停止"三个动作间选择，Selector 逐篇判定是否满足查询条件。真实查询集 Recall@50 比 Google+GPT-4o 高 39.9%。
- **Undermind**（2024 白皮书）：自适应循环沿引文链走，并**用相关结果的增长速率判断搜索是否已穷尽**——发现率降到接近零才停。这是一条可以写成代码的停止规则。
- **Asta paper-finder**（Ai2，10-21 已调研）：`snippet_snowball` 沿检索到的片段里的引用位置补找被引论文，然后重排 + 逐篇 LLM 相关性判定。
- **"Patience is all you need"**（arXiv 2504.08752）：不用引文网络，而是把草稿里约 10 条关键论断转成问题再检索一轮，10 篇 Nature 综述的参考文献覆盖率提升 6–25%。这是"写作时按论断补搜"的证据。
- **系统综述方法学**：两篇 2025–2026 的综述报告后向雪球各补 34 篇和 29 篇，前向雪球补 7 篇；经典自动雪球研究精确率 97.7%、召回 66.7%。后向比前向产出高得多，与我们 Researcher 的实际用法一致。

## 6. 三个杠杆（按收益 / 成本排序）

### 杠杆 A：写作者并引（零研究成本，收益最大）

**改什么**：

1. 写作 prompt 加一条引用规则：当检索结果里有多篇**独立**研究支持同一论断，把它们都引出来（`[3][7][12]`），引文的职责是告诉读者这个论断有几组证据；只有一篇时引一篇并说明。这是人类综述的默认写法（Hou 51% 的位点并引），不是"每篇只引一次"的反面。
2. 写作者的 `search_library` 默认 `topK` 5 → 8–10，并在 DR 路径加"每篇论文最多 1 块、除非 `paperIds` 指定"的多样性约束，让 10 个块来自 10 篇不同论文。研究阶段和 Evaluator 保留现有行为。
3. Reviewer D4 加一条检查：论断明显有多组证据（库里能搜到）却只引一篇。

**预期**：位点均值 1.16 → 1.8–2.2，引用篇数 76 → 110–130，每句引用 0.61 → 0.9–1.1。可以用冻结写作回放直接验证，不花研究阶段的钱。

**风险**：并引要求每篇都真支持该论断。R15 的教训是规则一旦变成"必须 N 篇"写作者就凑数。所以规则写成"把检索到的支持源都引出来"，而不是定数量；D4 抽查并引里的弱源。

### 杠杆 B：每节论文清单（低成本，让 62% 未被引的库被看见）

**改什么**：大纲定稿后，代码对每节论题做一次 `localRetrieval`（topK 30、每篇 1 块、不调 LLM），生成"本节可用论文"清单（标题、年份、一句话），随 handoff 发给该节写作者。写作者仍然自己决定引什么，但知道库里有什么。

**预期**：解决"写作者只看见自己 5 个关键词搜到的东西"。无法事先量化，需要一次回放对比被引比例。

**风险**：清单变成格式样本被复制进正文（教训 #69）——只给元数据不给段落，并放在 handoff 的结构化区域。

### 杠杆 C：研究阶段的引文扩展（有网络成本，解决库的盲区而非引用数）

**改什么**：

1. 删掉"预算优先级"里"先跳过 get_references"这句，把引文扩展从可选步骤改成每个 Researcher 的常规步骤：对已入库的 2–3 篇关键论文各拉一次后向引用。
2. 代码侧做**共引计数**：把本轮所有 `get_references` 结果合并，按"被几篇已入库论文共同引用"排序后返给 agent，而不是逐篇返回原始列表。被 3 篇以上入库论文共引而自己没入库的论文，几乎一定是该领域的基础文献（BNCT 稿里 1985 年剂量学那篇就是这类）。
3. 前向引用只对"方法 / 判据"类关键论文做（谁在用这个阈值），不对所有论文做。

**预期**：库从 189 → 230–280，但按历史数据，**这不会直接增加引用数**，除非杠杆 A 先做。它的价值是补基础文献和跨课题组的独立复现，也就是评分里"缺多组独立复现这一层"。

**停止规则**（借 Undermind）：一轮扩展带回的新候选里，被 agent 选中入库的比例低于 10% 就停。

### 不建议做的

- 再提高 `maxRounds` / `maxStepsPerAgent`：04-27 已试过，库翻倍、引用不变、成本翻 3 倍。
- 给 Evaluator 加"每节至少 N 篇引用"的门禁：05-12 的 R15 证明数量规则会被凑数绕过，违反第一原则 #12。
- 以 Hou 的 250 篇为目标：2605.29234 说明人类引用列表本身一半不相关。目标是"每个论断的支持源都引出来"，引用数是结果不是指标。

## 7. 建议顺序

A（prompt + topK + 每篇 1 块）→ 用 BNCT 冻结写作回放验证并引率和每句引用 → B（每节清单）再回放一次看被引比例 → C 等下一次完整 E2E 一起做。A 和 B 都能在 `scripts/resume-dr.ts --mode write` 上验证，不需要新的研究阶段。

## 8. 需要同步的记录

- 追踪表 W-14 的"根因在研究阶段覆盖率"改为本文 §1 的诊断。
- CLAUDE.md「DR 搜索覆盖率不足」条目（根因：researcher 选择性过高 + evaluator 阈值过低）已过期：库大小已不是瓶颈。

## 9. 信息来源

- 历史会话：c2904f7e（05-11 一篇一引与上下游联动）、1d40f6c5（04-27 限制链）、1e1cc1c8（05-12 回归调查）、f618d7cb（06-25 寒门报告）
- 项目文档：`2026-05-11-dr-writing-quality-pipeline-design.md`、`2026-05-12-dr-quality-regression-investigation.md`、`2026-10-21-asta-search-insights-positioning.md`、`2026-04-05-domain-knowledge-distillation.md` §3.4
- 运行数据：`dr-test-1792806326416` 的 `dr_events`（954 次工具调用）、`dr_evidence_audit`
- 外部：[Rethinking Literature Search Evaluation (arXiv 2605.29234)](https://arxiv.org/abs/2605.29234)、[PaSa (arXiv 2501.10120)](https://arxiv.org/abs/2501.10120)、[Undermind whitepaper](https://www.undermind.ai/whitepaper.pdf)、[Aaron Tay on Undermind](https://aarontay.substack.com/p/undermindai-different-type-of-ai-agent?open=false)、[Patience is all you need (arXiv 2504.08752)](https://arxiv.org/html/2504.08752v1)、[LitLLMs (arXiv 2412.15249)](https://arxiv.org/abs/2412.15249v2)、[Automated citation snowballing evaluation (JMIR 2014)](https://jmir.org/2014/10/e223)、[Asta paper-finder snippet_snowball](https://github.com/allenai/asta-paper-finder/blob/0623cce6ff61b0a1a637c78d352c4f4d431d0364/agents/mabool/api/mabool/agents/snowball/snippet_snowball.py)
