# CiteMine：既有调研与实现状态核对

核对日期：2026-10-29（日本时间）。源码基线：本地 `main`，`a81cc8b`；当时领先 `origin/main` 5 个提交，工作区无未提交改动。

本次回查历史会话、调研索引、实施与验收报告，并抽查当前源码入口。没有修改应用、重启服务、运行付费 DR 或重新测试全部外部接口。因此“已实现”表示当前源码及已有验证记录支持，不表示本次重新完成了线上验收。以下按主要能力核对，未把所有历史建议拆成等权项目，也不据此计算完成率。

## 结论

我们做过多轮领域数据库、商业产品、开源科研 agent、领域方法论、检索及全文提取调研。已落地相当多能力，仍有部分只完成研究、部分未接通所有入口、部分已决定暂缓或放弃。现有材料不支持“已经全部实现”或“所有借鉴点都已吸收”。

目前最明确的差距：领域工具尚未进入普通快搜管线（追问已于 10-31 接入并验收）；扩展数据库缺少完整 LLM DR 验收；ASReview 反馈学习按用户决定暂缓；完整方法档案与统一导出尚未实现；早期专利、指南和若干药学库仍无专用接入。（注：Asta 关键借鉴点「概念与条件层级透出」已于 11-07 以轻量卡片标签与首切片摘要注入形式落地）。

## 一、以前调研过什么

| 主线 | 时间与范围 | 已查到的主要归档 |
|---|---|---|
| 领域数据库总览 | 3 月：生物医药、监管、注册试验、药理、名称归一化，综合报告覆盖 20 多个候选来源 | `2026-03-29-biomedical-pharma-database-survey.md`、`2026-03-30-domain-database-survey.md` |
| 专利及论文关联 | 3 月：Lens、Orange Book、EPO OPS、PatentsView、专利家族与非专利文献关联 | `2026-03-30-patent-database-survey.md`、`2026-03-30-patent-pharma-linkage-survey.md`、`2026-03-30-epo-ops-api-evaluation.md` |
| Cochrane / Campbell | 4 月：系统综述数据、结构化内容和方法论工具链；纠正早期资料对 Cochrane API 的判断 | `2026-04-06-cochrane-campbell-ecosystem-survey.md` |
| 数据库实际接入 | 7 月确定 CT.gov、openFDA 与 RxNorm 的接入和证据模型；10 月复核生化库、日本、欧美监管及中国来源 | `2026-07-20-domain-database-integration-design.md`、`2026-10-19-domain-database-revalidation-and-integration.md`、`2026-10-20-regional-database-integration.md` |
| 数据库查询方法与工具设计 | K-Dense、BioMCP、ToolUniverse；OpenAI 官方生命科学插件源码、Anthropic Bio Research 公开配置，以及按需领域指南、实体消歧、完整读取、分页与来源边界 | `2026-10-19-domain-query-skills-and-open-source-review.md`、`2026-10-19-official-bioscience-plugin-review.md` |
| 商业与 SaaS 产品 | 4 月全景报告列出 49 个产品；另对 Noah、AMiner、氢离子、Acadwrite、Claude Science 等做专项分析，10 月复核竞争判断 | `2026-04-06-commercial-competitive-landscape.md`、专项竞品报告、`2026-10-20-competitor-recheck.md` |
| 开源科研 agent 与知识蒸馏 | 3 月报告审查 30 个项目，4 月又深查 OpenClaw 生态项目；按 Writer / Evaluator / Researcher / Domain DB 整理知识 | `2026-03-30-open-source-landscape-survey.md`、`2026-04-04-openclaw-ecosystem-survey.md`、`2026-04-05-domain-knowledge-distillation.md`、`2026-04-05-distillation-gap-analysis.md` |
| OpenScholar / Asta / ASReview | 10 月：检索、嵌入、重排、回答反馈、引用关联、条件拆解、Insights、课题内主动学习与标签闭环 | `2026-10-20-openscholar-component-integration.md`、`2026-10-21-asta-search-insights-positioning.md`、`2026-10-20-feedback-learning-asreview.md` |
| 前端体验 | 10 月实地查看 Consensus、Perplexity、Elicit、Undermind、scite、OpenEvidence、Semantic Scholar；部分产品只看到公开首页 | `2026-10-25-frontend-competitor-ui-review.md` |
| 检索、提取与 DR 质量 | 分块、FTS/向量融合、模型对照、PDF/OCR/表格、上下文压缩、缓存、人类综述写法、审稿修订与恢复 | 调研索引的相关专项；10 月检索验收、提取报告与 DR 修复追踪 |

历史会话曾统计“90+ 项目”等覆盖量。这属于当时的广度清单；49 个产品也不意味着逐个完成登录后体验、源码审查和实现迁移。

## 二、领域数据库现在做到哪里

### 已有产品接入

| 类别 | 当前能力 | 已有验证与边界 |
|---|---|---|
| 注册试验 | ClinicalTrials.gov、jRCT、CTIS、旧 EUCTR | CT.gov 已有完整 DR 运行记录；其余扩展源有真实接口、MCP/CLI、分页、冻结证据及引用恢复验证；缺少扩展源完整 LLM DR 验收 |
| 美国监管与安全 | openFDA 说明书、FAERS、Drugs@FDA；DailyMed 作为说明书获取补充 | openFDA/FAERS 已有 DR E2E；Drugs@FDA 属扩展来源。说明书、批准记录、自发报告在工具与证据中保留不同角色 |
| 日本及欧洲监管 | PMDA、EMA、EU Union Register | 已接入。PMDA 需要官方产品落地页 URL，尚无全站药名发现；欧洲来源保留各自覆盖范围 |
| 蛋白、化合物、实验与通路 | UniProt、HPA、PubChem、ChEMBL、Reactome、GEO、Open Targets | 已接入统一检索与记录读取；GEO 读取元数据，不做表达矩阵分析；Reactome 以 accession 映射发现；Open Targets 分开数据页和文本续读 |
| 药物身份 | RxNorm | 已用于 FDA 内部药名与身份归一化；不作为独立引用源。现有实现不声称已建立 CT.gov 与 FDA 的直接 RxCUI 等值关联 |

当前 `databaseSourceSchema` 明确注册 14 个通用源；CT.gov、openFDA 说明书和 FAERS 另走专用工具。`src/MCP.ts` 与 DR `Tools.ts` 均有 `database_guide`、`search_database`、`get_database_record`。

已吸收的数据库设计包括：按问题选必要来源、先确认实体和物种、搜索与读取分开、记录章节与无损续读、稳定身份和冻结快照、来源归属与版本信息、错误和空结果分开、保留不同证据类型的解释边界。

### 尚未接通或尚未完成验证

1. **追问接领域工具：代码已实现，待真实运行验收（10-31 更新）。** 10-29 核对时追问只有三个论文库工具；10-31 已接入试验 / 说明书 / FAERS / 数据库工具、领域证据卡、跨轮与报告编号沿用和导出适配，见 `docs/plans/2026-10-25-follow-up-questions.md`「追问接领域工具」。剩快搜与 DR 各一次真实追问验收。
2. **普通快搜管线尚未整合领域查询。** 最新计划把 Phase 3 拆为 3a 先接追问，3b 根据自用信号再决定启动快搜接入。
3. **扩展源完整 DR 行为未验收。** 接口与引用恢复通过，尚需验证模型实际如何选源、读取、比较和写入报告。
4. **跨库研究单元归并未完整贯通。** 已有身份、部分 study-unit 信息与提示规则；候选发现、合并、入库、评估、引用或未引用的完整持久化关联和独立研究汇总仍有缺口。

### 历史调研有记录，但没有专用完整接入

| 状态 | 来源或方向 | 说明 |
|---|---|---|
| 用户允许暂缓 | ChiCTR、CDE、NMPA | 10 月实测遇到 405、412 或安全挑战；当前仍未注册可用 provider。本次未重试上游 |
| 未见专用 provider | DrugBank、KEGG、Cochrane 结构化数据、临床指南多源查询 | 已调研；不能按已完整接入记账。相关论文仍可能由既有论文渠道获得 |
| 未见专利检索及关联产品链 | Lens、Orange Book、EPO OPS、PatentsView | 早期报告有完整候选与架构建议，当前领域 provider / schema 中没有相应实现 |
| 仅部分覆盖原设想 | 全自动跨库 ID bridge、药物互作/毒理/药物基因组知识链 | 当前有 RxNorm 和具体源 ID 衔接，不构成早期所有知识链的实现 |

“未实现”在这里描述盘点结果，不自动等于已批准开发或应当全部开发。

## 三、其他产品的借鉴点是否已经吸收

| 来源或方向 | 已吸收/已有对应能力 | 剩余状态 |
|---|---|---|
| OpenScholar | 重排模型已做本机与冻结候选对照；论文标题进入重排输入；保留 Qwen。DR 原有评估、补查、审稿与定向修订覆盖部分相同职责 | 远程 snippet 召回未接入；普通快搜的生成后反馈、补检索、定向改写没有完整实现；模型评估仍需独立题与人工核验 |
| Asta 问题理解与条件层级 | 必要条件、偏好、排除项、未知项拆解，OR/AND 概念组，多语言术语和零结果放宽已落地；11-07 完成概念/条件层级轻量透出（Tier 1 规则分类 + Tier 2 LLM 补全，打通卡片 Badge 与全链路首切片摘要背景注入） | 动态 Facets 筛选器按用户决定不做（轻量标签替代）；快搜有限引用扩展仍属候选 |
| ASReview | 完成源码研究、设计与单数据集小规模机制复现；明确论文课题分与当前问题证据分分开 | 产品标签、训练器、课题队列和共享排序均未启动。用户 10-26 明确暂缓，等待实际界面使用后确定反馈方式 |
| 官方生命科学插件、K-Dense、BioMCP、ToolUniverse 等 | 来源指南、实体与物种约束、搜索/读取分工、分页、完整记录、冻结引用，以及 FAERS 查询范围修复 | 不代表接入参考项目的全部数据库、全部 skill 或全部科学工作流；扩展源的综合质量仍待完整运行验证 |
| Consensus / Perplexity 等界面 | 作者年份引用 chip、右侧证据面板、可展开步骤、状态展示、追问、主题配色和排版等已经改版 | chip hover 浮卡与目录 scroll spy 已于 11-06 完成（`1dc06c25`）；来源错误反馈入口仍缺。Elicit / Undermind 应用内部并未完整体验 |
| 开源知识蒸馏与人类综述 | 当前 Writer 有论证推进、主张与引文、过渡、证据角色、按设计匹配证据和矛盾分析规则；Reviewer 与定向修订、研究笔记、引用审计与恢复已实现 | 提示规则需要按真实报告持续验证；完整方法档案和统一导出未实现；不把全部统计、药物发现、投稿和临床工作流移植进产品 |

对 OpenScholar 的当前判断额外依据：`EvidenceQuality.ts` 的 `buildRerankerDocuments` 使用权威论文标题与证据正文；共享重排入口调用它。模型比较没有建立“OpenScholar 全面优于 Qwen”的结论，旧报告中的“未实施”需要结合后续记录阅读。

## 四、哪些未做属于主动选择

- **课题反馈学习**：用户明确暂缓，原因和重启条件已有追踪。
- **阅读器**：用户 10-27 明确放弃单篇全文阅读页。
- **Elasticsearch**：做过实验后确认收益不足、复杂度和延迟增加，已经退役。
- **部分专业科学工作流**：统计检验、计算化学、靶点优先级、PGx 等知识有参考价值，尚未成为当前产品范围。
- **Consensus Meter 等界面**：调研中明确决定不照搬。
- **大规模预建全文语料**：依赖数据权限、索引和服务条件，当前不具备通过迁移编排直接获得同等能力的证据。

## 五、调研管理本身的缺口

当前有研究索引、实施计划、已完成归档、搁置和放弃记录，但没有一份持续更新、覆盖全部借鉴项的统一清单，把“来源 → 具体建议 → 用户决定 → 当前实现 → 验证证据 → 剩余问题”逐项关联起来。

本次发现几种状态漂移：

- 4 月差距分析的“Domain DB 0/18”已被后续接入覆盖，不能用于判断今天的完成情况。
- OpenScholar 初始文档及索引仍写“未实施”，后续已经完成模型对照与标题输入改进；其中远程片段和快搜反馈建议仍未落地。
- Asta 原始报告写“候选未实现”，后续查询理解已吸收部分做法；Insights 和逐条件解释仍待评估。
- 早期“竞品都没有段落检索/跨源证据”的概括，10 月复核已经纠正。历史调研的竞争判断需要结合修订记录。
- 有些旧任务已被新实现覆盖：10-29 核对已把写作上下文优化与最终引用使用审计归档。仅看旧待办会重复计算缺口。
- 方法透明度已具备来源台账、研究笔记、续跑和最终引用审计，状态是部分完成；完整 Run Manifest、逐次获取/选择档案与统一导出仍暂缓。

最需要补充的是仍符合当前定位的未完成链路及验收证据。广度清单、研究归档、产品实现和真实使用效果应分别记录。

## 后续追踪

用户 2026-10-29 要求将本核对归档到 `docs/research/`，并在 `CLAUDE.md` 加入待办「调研借鉴点落地追踪」。下一步逐项关联来源、具体借鉴点、用户决定、实现位置、验收依据和剩余问题，修正过期状态，再按当前产品定位整理后续优先级。已有功能计划、暂缓条件和放弃决定继续有效；本次归档未启动功能开发。

## 核对依据

仓库根目录：`/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos`。

主要状态依据：

- `CLAUDE.md` 的“进行中”“持续”“放弃”。
- `docs/research/INDEX.md`、`docs/plans/completed-archive.md`、`docs/plans/shelved.md`。
- `docs/research/2026-10-20-domain-database-integration-acceptance.md`。
- `docs/plans/2026-10-19-domain-expansion-implementation.md`、`docs/plans/2026-10-20-regional-regulatory-databases.md`。
- `docs/plans/2026-10-21-query-understanding-followup.md`。
- `docs/plans/2026-10-20-feedback-learning-roadmap.md`，包含 10-26 用户暂缓决定。
- `docs/plans/2026-10-25-follow-up-questions.md` 的领域工具缺口。
- `docs/reports/2026-10-29-dr-method-transparency-audit.md`。
- `src/Types/Database.ts`、`src/Providers/Domain/Databases.ts`、`src/MCP.ts`、DR `Tools.ts`。
- `src/Services/Query/FollowUp/FollowUpExecutor.ts`。
- `src/Services/Query/QueryPlanner.ts`、`PlannerPrompt.ts`、`EvidenceQuality.ts`、`Reranker.ts`。
- DR `Prompts.ts`、`WriterPrompts.ts`、`Writer.ts`。
- 2026-04-06 历史会话 `4e4ffc6c-2a22-481c-82dd-15858e416a76` 第 73–75 轮：五类调研盲区与 49 产品全景的当时口径。
- 10-20/21 OpenScholar、Asta 与 ASReview 历史记录；实现状态优先按当前源码及后续计划校正。
