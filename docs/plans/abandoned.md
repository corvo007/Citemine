# 放弃的计划

> 明确不做的事，记录原因，避免重新考虑。2026-11-02 从 `CLAUDE.md`「计划状态追踪」移出，原表照搬；`CLAUDE.md` 只留名称。新放弃的条目加在这里并写清原因，同时在 `CLAUDE.md` 的名称列表里补上。暂时不做、条件满足再重启的事在 `shelved.md`。

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| Elasticsearch 检索后端 | `docs/plans/2026-10-20-elasticsearch-retirement.md` | 10-20 用户确认：精确率与原后端持平，延迟 +51%/+57%，另加独立服务与同步；代码已删 |
| Patchright 内置浏览器渲染回退 | `docs/plans/2026-10-20-browser-fallback-retirement.md` | 10-20 退役：慢且绕过 Connector；`browserFallback` / `capsolverApiKey` 两个旧字段 11-21 已从 schema 删除 |
| Benchmark 评测（LitQA2 等） | `docs/research/2026-03-29-academic-agent-benchmark-survey.md` | 类目错配（单问单答 vs 多段叙事 + 溯源）；改用自用信号 + 盲评 + 固定回归集（盲评由 LLM 判官完成，规则见 `docs/plans/2026-11-07-second-stage-evidence-selection.md`「评测方法」） |
| Google Scholar / 浏览器搜索与下载 | `docs/research/2026-04-15-google-scholar-investigation.md` | 10-23 代码已删：自动化不可靠且与现有源重叠；patchright / playwright 移出依赖 |
| `serve --config` 支持 .env | — | dev-only，自己转 JSON 即可 |
| 存量回填与重处理：468 篇 PDF 重提取、网页全文存量重处理、166 条历史运行补标题、96 条 DR 运行补用时与费用；11-02 又加上 115 篇页眉残留、旧 Markdown 转义段落（`docs/reports/2026-11-01-feature-acceptance-round2.md` 末节） | — | 10-26 用户决定：新入库的正确即可，存量不回填（作者、期刊已回填，见归档）。11-02 列入的「17 条 DR 事件去 `rawRecord`」由 11-23 DR 事件存储去重的一次性回填覆盖（用户 11-23 选回填，`docs/plans/2026-11-23-dr-event-storage-dedup.md` §3.6） |
| 阅读页（论文全文阅读：PDF viewer、HTML 入库论文的 Markdown 渲染） | `docs/plans/2026-05-06-html-content-display-notes.md` | 10-27 用户决定：文献阅读器已经很多，没必要再做一个；论文在本产品里是存储介质（见产品定位）。原先以它为前提的：存量 chunk 清洗（随之放弃，见下行）、报告图表的 PDF 导出 |
| 存量 chunk 清洗 | `docs/plans/2026-05-06-chunk-cleanup-design.md` | 10-27 用户决定：原定阅读页做完后再按高亮方案倒推，阅读页放弃后无从倒推；与 10-26「存量不回填」同类，新入库的正确即可 |
| 旧向量库重建前入库回滚 | `docs/plans/2026-10-22-post-july-review-followups.md` | 10-29 用户决定放弃修复；保留旧向量库的重建保护，不再挂起此项 |
| 跨查询污染的专项隔离 / 自动清理 / 阈值方案 | `docs/plans/2026-04-26-provenance-tracking-handoff.md` | 10-29 用户决定放弃该专项；当前 DR 检索全库，旧查询论文仍可被召回，未标记为已解决 |
| Phase 7 OHR-Bench 评测 | `docs/plans/phase-7-ohr-bench.md` | 10-29 用户决定放弃该评测计划；未实施的 baseline 不再作为重启条件 |
| 检索 / 文本处理 native 迁移 | `docs/research/2026-04-24-code-protection-and-distribution-strategy.md` | 10-29 用户决定放弃：现有 TypeScript 实现成熟，迁移到 Rust 没有明确收益；继续使用现有 TS 实现与 C++ docext，退出待评估清单 |
| 引用段落的章节编号与完整标题路径 | `docs/research/2026-10-30-source-section-hierarchy-design.md` | 11-01 用户决定放弃（10-30 先搁置）：要改全部全文解析器与整条数据链，本地 PDF（约 3 成）拿不到可靠层级，存量不回填又使现有论文永远是扁平标题；回原文定位已有小节标题、PDF 页码跳转与原文摘句。若 DR 复查发现因分不清「结果 / 讨论」而误判证据分量，再单独评估「所在章节类型」标签 |
| 只列证据后按原问题补生成回答（冻结证据的 answer-only 服务） | `docs/plans/2026-10-31-list-only-quick-search.md` §2 末、`docs/research/2026-10-30-list-only-quick-search.md` §5 | 11-08 用户决定：只列证据的运行改为可以追问，想要回答直接追问即可，不必另做一条生成路径 |
| 独立聊天页（无初始上下文的追问循环） | `docs/plans/2026-10-25-follow-up-questions.md` | 11-08 用户决定："没有人会单纯来聊天的"；追问已覆盖在结果上继续提问 |
| 跨语言论文搜索（中文词找英文论文：换中文分词器、规划器同义词对照、模型翻译、向量检索） | `docs/plans/2026-11-08-list-only-follow-ups-and-paper-mentions.md`「数据与接口」 | 11-08 用户决定：中文找中文、英文找英文就够了；找英文论文用作者 + 年份或英文词。分词器只把中文切得更准，帮不了跨语言 |
| Query Routing + Library Analysis（快搜内部按问题自动分发到 Tier 1–4 子管线；全库 context stuffing / map-reduce 分析与论文聚类） | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | 11-08 用户决定（原为搁置，依据 11-06 与 Gemini 的讨论）：自动路由让用户无法预期等多久、走哪条管线，研究者要的是可预测、自己选；快搜已有按问题意图切换的回答模板（`AnswerPrompt` 的 7 种格式），不需要另一层路由；路由器训练要的用户行为数据自用阶段不会有。Library Analysis 是路由 Tier 3/4 的后端，随之放弃；问「这几篇有什么共同点、缺口在哪」可以 @ 引用这些论文：快搜每篇最多 2 段、回答简短，适合具体问题；要通读比较用追问或 DR（先 read_paper 读完被引论文再检索） |
| 课题反馈学习（ASReview 式相关 / 不相关标注驱动重排） | `docs/plans/2026-10-20-feedback-learning-roadmap.md`、`docs/research/2026-10-20-feedback-learning-asreview.md` | 11-08 用户决定（10-26 先搁置，依据 11-06 与 Gemini 的讨论）：伪需求。ASReview 的场景是系统评价初筛，几千篇逐篇标注；本产品的用法是提问后查证，没人会为一个课题先标几十篇来训练临时排序，方案比问题重得多 |
| DR 被打断的 agent 花费计入（每次 LLM 调用落库用量） | `docs/reports/2026-11-01-feature-acceptance-round2.md` §4 R7 | 11-08 用户决定（11-01 先搁置）：投入产出不成比例。要修得改成每次调用落一条用量（设计变更），只补用户取消一条路径要改 `runAgentLoop` 每个出口、重启 / kill 仍修不到；少算的只是页头与 `queries.cost` 的展示数。每次调用的输入 / 缓存 / 输出 token 已逐条写进日志（`AgentLoop` 的 `log.info`）与 trace（`dr_llm_call`），真实花费需要时可以从日志加总 |
| 中文注册 / 监管源（ChiCTR / NMPA / CDE） | `docs/plans/2026-10-20-regional-regulatory-databases.md` | 11-08 用户决定（10-19 先暂缓，依据 11-06 与 Gemini 的讨论）：10-20 实测没有可用的官方查询路径（ChiCTR 405、NMPA 412、CDE JavaScript 安全验证），本地部署下跟反爬机制较劲是持续的维护成本；国内重要试验大多同步在 ClinicalTrials.gov 注册，重要批准也有期刊报道。仍然不注册空 provider，不用 CT.gov 的中国记录冒充 |
| 期刊推荐（在本产品里做） | `docs/plans/2026-03-24-journal-recommendation.md` | 11-08 用户决定：有价值，但不属于本产品。CiteMine 管找证据、读懂领域，期刊推荐管写完投哪里；推荐只拿摘要匹配期刊的 aims & scope，不用论文库和证据，共用的只有 embedding / 重排 / LanceDB；期刊数据每年随 JCR 重抓。可另做独立工具。数据问题：`journal_data/`（11-08 从 Game 盘拷回，git 忽略）按其《数据来源.md》是经 ai4scholar 的 Supabase 权限漏洞拉取的 `jrec_journals` 表，含爬取的 LetPub 用户评论与 Clarivate JCR 授权数据，不是公开来源，不能用于对外产品；另做时用公开来源重建（OpenAlex 期刊元数据 CC0、Scimago SJR CSV、DOAJ），审稿速度与录用率没有公开替代。另开项目时的做法（比已发表文章样本而非 aims & scope、PubMed / OpenAlex 数据、先试 JANE）见该文档「11-08 讨论」 |
| 共同引用路径的入选比例只算晚于作品发表的候选 | `docs/plans/2026-11-10-classic-vs-recent-preference.md` 文末 | 11-10 实现后撤回，同日用户指出是伪需求：奠基作品都已发表两三年以上，共识要时间积累；最近一年的作品没被四分之一候选共同引用是正常状态，近期研究靠相关度与年均引用（新近模式只给近 3 年加分）排上来，不靠第二条路径。撤回前另测得：新近模式下已跑两题无变化；均衡模式下会让近期作品补进约一半题目的空位，挤后相关度候选 |
| 全文翻译（整篇译文、双语对照 PDF） | `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §5、§6.2、§9 | 12-05 用户决定不做。docext 的阅读顺序、段落和表格明显好于 Agentero（§9 配对实测），用作译文的原文会更干净；但翻译的另一半是阅读界面和把译文排回 PDF（字体子集、按原版面回填、公式与图保留），docext 都不涉及，属于 10-27 放弃的阅读页一侧，论文在本产品里只是存储介质。现成工具已覆盖这一场景（BabelDOC / pdf2zh，用户的 Zotero 里已在用 pdf2zh 生成译文附件，见 `docs/plans/2026-10-23-zotero-integration-followup.md`） |
| Provider 插件化（运行时加载 / 卸载） | `docs/research/2026-04-01-provider-plugin-architecture.md` | 11-21 用户决定不做：动机（商业 provider 放私有仓库）随不做 Open Core 消失；从压缩包加载技术上可行，但要宿主注入 API、外部 schema 校验、重启才能卸载、第三方代码能读到用户密钥。改做仓库内的 provider 自包含（`docs/plans/2026-11-21-self-contained-providers.md`） |
