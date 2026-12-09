# 已完成计划归档

更新：2026-12-09。按模块记录已完成的结果、主要验证和详细文档；历史数字对应当时的测试条件。

- 当前待做与持续观察以 [CLAUDE.md](../../CLAUDE.md) 为准，搁置事项见 [搁置清单](shelved.md)。
- 历次实施过程、具体数字、提交和旧状态完整保存在 [历史记录](archive/completed-history-2026-10-29.md)。其中的“待做”按原日期理解。
- 归档状态分为：**已完成**、**后续实现已覆盖**、**旧任务失效**；已按现有能力结案的扩展设想有实际需求时另行立项。
- 新归档内容并入对应模块；每项保留结果、必要验证边界与文档指针，详细过程写入计划或报告。

导航：[Deep Research](#deep-research) · [检索与查询](#检索与查询) · [全文提取](#全文提取) · [获取与元数据](#获取与元数据) · [前端与导出](#前端与导出) · [领域数据库与 Zotero](#领域数据库与-zotero) · [分发与运行配置](#分发与运行配置) · [基础架构](#基础架构) · [后续事项](#主体完成只剩尾巴的六条)

## Deep Research

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| DR 修订阶段重构（Option 6b-2，12-08） | **已完成并隔离沙盒回放验证**。以两步结构化逐章修订取代单体多轮全文修订与退役围栏/章数上限：Step 1 协调器（`planRevision`）核验 `validate_before_edit` 议题、裁决 `dispositions` 并将跨章冗余拆分为无冲突单章 `sectionTasks`；Step 2 并发单章修订器（`reviseSectionsParallel`，遵循 `maxParallelAgents` 并发并共享前缀提示以复用 KV 缓存）逐章独立校验、自修与隔离回退；纯代码不变量修复直通 Step 2。隔离沙盒铜死亡（`dr-test-1796218457345`，9 章、8 项必办议题）原生 ESM 回放四项预注册指标全过：整轮丢弃 `0`、章节成功落地 `7/7 (100%)`（`8/8` 议题处置、`0` 未落地、`0` 工人重试）、8,192 截断续写 `0`、Phase 6 总墙钟耗时 `102.0s`（相对历史失败基线 `651.9s` 缩短 `84.4%`；`23,728` 输出 tokens、约 `$0.0293` 对比 `64,369` / `$0.0811`），Mermaid 解析 `0` 报错，终检 `0` stopFlags | [重构设计与验证](2026-12-08-revision-refactor.md) |
| DR 并发提速、截断续写、无终止栅栏与子节失败隔离（12-07～12-08） | **已完成并回放验证**。合入 Tier 1 并发与流水线 6 项、主路径非架构提速 6 项（移除 `WriterSections` 空转 `TodoState`、`search_library` 批量预热向量、大纲 `SectionInventory` 预取、工具软降级与前缀缓存断点）、`finishTruncatedProse` 段落边界截断续写（PROTAC 写作回放 21.6 分钟、`$0.36`、写作 `manage_todo` 归零，两处 8,192 截断接缝完整收尾）、清理 5 个旧输出终止栅栏（仅留真边界 `HANDOFF_START`）、`WriterSubsections.ts` 子节失败隔离与 `ServiceDownError` 整章快速中止，以及 273 个历史写作代理重跑归因（13/273，4.8%）。剩余端到端完整 DR 验证搜索截止与获取重叠及子节重试率观察见 CLAUDE.md「进行中 · 快搜与 DR 提速」 | [提速工作记录](../reports/2026-12-07-dr-and-quick-search-latency-work.md) |
| 小模型（Qwen4-35B-A3B）DR 写作回放评测（12-06） | **评测完成**。同检查点 `dr-test-1796276550955` 中文 PROTAC 写作阶段对照回放（18.3 分钟、约 `$1.08`、31,810 字、101 条引用）：结构、引用完整性与跨源核对达到可用水平，多出三成篇幅经核对均为有效证据；但长尾专业药名与方法名偶发自造译名，暂不能作免校对终稿主笔。租用免费 GPU（Colab / Kaggle）无可用算力，结案 | [实测报告](../reports/2026-12-06-qwen4-writing-and-inference.md)、[评测方案](2026-12-06-small-model-writing-and-inference-test.md) |
| DR 临床过拟合与历史正则清理（12-08） | **已完成并本地验证**。删去局限独立成段与摘要定量句两处正则硬检查（近 10 次完成运行前者 0 命中、后者 3 次在小数点处句中误切）；14 个数据库按临床监管（7 个）与生信化学（7 个）分档，`domainSourcesInPlay` 拆为三档并纳管 `toolGuideDomain` 与证据规则，清理通用提示词残留临床表述；删去恒为固定组合的 `mandatorySections`（14/14）及模型自填 `resolvedVerificationTargets`，改由代码核对文库与运行证据自动消解并去重。架构回归、临床/FDA 冒烟与存量 10 条检查点兼容解析全部通过 | [清理与核查记录](../reports/2026-12-08-dr-clinical-overfitting-cleanup.md) |
| DR 事件存储去重（11-23） | **已实施并回填本机库**。证据每个运行存一份（`dr_run_evidence`），章节 / facts 事件带 id、回放补回；检查点独立成表，done 运行 7 天后清；待办事件只带改动项。回填 108 个运行 0 处不一致，`dr_events` 371 → 109 MB（连新表 234 MB），回放帧最大 17.2 → 3.8 MB。剩：下一次真实 DR 核对实时与回放、记新运行体积 | [设计与实施](2026-11-23-dr-event-storage-dedup.md) |
| 表格生命周期、退役脑图与学术文风校准（11-06） | **已完成并全量验证**。W-15（反题计数注入）、W-16（表格入 outline、上限 5 表、编号自修复、避免正文提及表号）、W-17（内部候选 ID 拦截清洗与可用性披露）；思维导图正式退役。11-06 BNCT 报告 4.68 万字、121 条参考文献，破折号 0、中文分号 4（英文分号 6），11-07 按数据库核对 | [实施计划](2026-11-06-prompt-and-synthesis-calibration.md)、[修复追踪](2026-10-24-dr-fix-tracker.md) |
| 方法透明度（10-29 结案） | **已完成**。详细 agent 日志、来源台账、研究 / 写作笔记、引用审计与可用性披露满足当前需求；完整 Manifest、study-unit 汇总及统一导出退出待办 | [能力核对与结案决定](../reports/2026-10-29-dr-method-transparency-audit.md) |
| Evaluator 旧总库阈值（10-29 核对） | **后续机制已覆盖**。移除“子问题 ×5”，按固定维度覆盖与阻塞证据缺口判断；旧 ×12 方案结案。引文扩展候选消化仍持续追踪 | [旧问题与状态更新](../research/2026-05-12-dr-quality-regression-investigation.md)、[引用广度复查 §9.1](../research/2026-10-24-dr-citation-breadth-review.md) |
| 写作上下文优化（10-29 核对） | **后续实现已覆盖**。重复证据只回一行引用，配合上下文压缩、预算控制及已验证的写作者前缀重排；重复折叠的完整运行收益仍沿 W-18 观察 | [原分析与结案](2026-05-07-writer-context-bloat-analysis.md)、[缓存第 8 轮](../research/2026-10-24-dr-cache-round-8.md) |
| `citedInAnswer` 引用追踪（10-29 核对） | **DR 最终证据审计已覆盖**。统计实际引用、引用比例、未匹配标签及各类领域引用；旧 Online funnel 同名字段不再单独接线 | [Provenance handoff](2026-04-26-provenance-tracking-handoff.md) |
| 研究 / 写作笔记（10-27） | **已实现并归档**。修复正文退出路径漏交接，回放 9/9 节有 handoff；结构化审稿与修订处理可查看、点证据追溯。展示与完整运行的剩余核对见原文 §0.5 | [研究笔记](2026-05-07-handoff-notes-as-research-artifact.md) |
| 产品内阶段续跑与收尾检查点（10-24～27） | **已实现**。按研究员、正文节、审稿、修订、最终说明及摘要保存进度；故障注入回放通过，最终组装恢复无需模型调用。真实外部失败仍观察 | [修复追踪](2026-10-24-dr-fix-tracker.md)、[收尾检查点验证](../reports/2026-10-27-dr-finalization-checkpoints.md) |
| 引用广度 A/B/C（10-24～26） | **写作侧完成**。检索页面下限、每篇一块、节内论文清单和引文扩展；BNCT 回放引用 76→94，完整运行库内被引比例 38%→67%。研究供给另行持续追踪 | [诊断、回放与完整运行](../research/2026-10-24-dr-citation-breadth-review.md) |
| 质量复盘与修订闭环（10-24～26） | **本轮结案**。结构化 issue / disposition、摘要只接收相关问题、原研标签、同源数值查行列、论文来源台账与字数预算；未完成行转入持续追踪 | [修复追踪与验证](2026-10-24-dr-fix-tracker.md) |
| 报告 Mermaid 图表（10-25） | **Phase 1 完成**。大纲规划、语法与引用检查、审稿删图及主题渲染；BNCT 回放规划 3 张、终稿 2 张。数值图仍单独追踪 | [图表评测 §5.1](../research/2026-10-25-dr-figures-mermaid-evaluation.md) |
| 完成用时与费用（10-26） | **已完成**。完成时间、分段累计时长及跨重启费用入库；页头扣除续跑等待。旧运行不补历史费用 / 用时 | [修复追踪](2026-10-24-dr-fix-tracker.md)、[历史实施记录](archive/completed-history-2026-10-29.md) |
| 跨题型 Review 与信息架构（07-23） | **已完成当轮改动**。角色按叙事功能、4–12 节自适应、来源匹配与终端综合区；105 项专项检查及 build / lint 通过 | [信息架构与验证](2026-07-23-dr-report-information-architecture-and-provenance.md) |
| Writer、工具与稳定性基础（03～06） | **历史实施已归档**。Phase 8、原子工具、search-as-you-write、独立 Reviewer、局部修订、handoff 隔离、流式输出、超时与取消；06-23 E2E 18/22、零 crash | [Phase 8](2026-03-16-phase-8-design-document.md)、[Writer 重设计](2026-04-28-writer-pipeline-redesign.md)、[质量总计划](2026-03-28-dr-quality-master-plan.md)、[完整历史](archive/completed-history-2026-10-29.md) |

## 检索与查询

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| 检索路径收敛与共引参数统一（12-08） | **已完成并隔离沙盒验证**。基于 23 题生产消融、DR 6 历史池矩阵、42 题本地回归与 25 次在线 DR 工具归因：删除零独占贡献的在线 `field_cascade`（`CascadeSearch.ts` / `QueryBuilder.ts`）、快搜 `s2Recommendations` 与 DR / MCP `find_similar`（底层 `getS2Recommendations` 仅保留给论文详情页 `/api/papers/:id/similar`）；确认保留 `most_cited`（独占 60 篇 Top-10 非里程碑文献，60/60 相关性 >= 0.80）与 `ftsEntitySearch`（英文回归中性，待补中问英题集后复核）；在 `CoCitationPlan` 引入 `missingOnly` 并撤掉 `topFraction` 分叉，将快搜与 DR 写作前补入（`CoCitedRecall.ts`）统一至 `TOP_FRACTION = 0.6`。隔离沙盒铜死亡库（`lib-1fc07bcd5f6b`，128 篇）实测 `0` 篇 BNCT 串题误入（`1.55s`） | [收敛设计与验证](2026-12-08-retrieval-path-convergence.md)、[DR 近期文献核查](../reports/2026-12-08-dr-recency-check.md) |
| 快搜两阶段按需判读计时验证（D4，12-07～12-08） | **已完成并配对重放验证**（`11eb3711`）。5 条 12-07 基线查询按生产配置在隔离沙盒配对重放：4 条带回答查询 Stage 1 精准判读回答所读 60 段、`explaining` 全部缩短（`-0.76s` 至 `-5.40s`），回答完成后判读拖尾等待仅 `1–25 ms`；未读 `23–40` 段按需转入 Stage 2（`10.4s–16.3s`）；`listOnly=true` 保持全量 100 段判读 | [提速工作记录](../reports/2026-12-07-dr-and-quick-search-latency-work.md)、[收敛设计与验证](2026-12-08-retrieval-path-convergence.md) |
| 非证据段落识别（11-10） | **已完成并本地验证**。取代 `ChunkFilter` 里判断“是不是证据”的正则（能进检索的段落约 15% 不是证据，被过滤的 24% 是真证据）。三层：①版面标签直接删（PPV3 参考文献 / 侧栏 / 首页脚注，本地与在线 OCR 共用 `LayoutLabels`；结构化全文本来按标签只取正文）；②规则只留二值不变量（不足 30 字、占位符、论文标题）和页边水印、导航标签等结构清理；③n-gram + 结构特征的逻辑回归（`Lib/Evidence/EvidenceClassifier.ts`，金标 gold-1 780 段 + train-1 2,220 段）：入库时打包块在证据与确定非证据之间滞回切开、得分 > 0.95 不建视图（FTS 与向量都搜不到，对象照存可重投影），检索时按 Neyman-Pearson 定的 0.828 再判（独立检验全库加权误删证据 0.79%、拦下 91.7%）。验证：300 篇 PMC 本地提取逐词比对、300 篇 HTML 重投影、GLM / MinerU / PaddleOCR 各 3 篇；按标签删误伤 3 篇（要点框被标成参考文献、3 行表注与 1 个表题与框重叠）。重训见 CLAUDE.md「持续」 | [调研与实施](../research/2026-11-10-evidence-classifier-research.md)（§9 末）、[PDF 碎片报告](../reports/2026-11-10-pdf-chunk-fragments.md)、[OCR 与表格模型复查](../research/2026-11-10-ocr-and-table-models.md) |
| 模拟用户发现的三处修复（11-07） | **已完成并实测**。判读提示补表格题注（氯化表曾被读成氟化收率）；过滤器补参考文献格式（ACS 分组条目、零宽空格、Annual Reviews）、出版商样板、作者单位块与单独的表题，存量 13.05 万正文段多拦 1,135 条、没有新放行，每类抽样人工核对；回答里的裸 E 标签转引用（问题或证据里同名的词保留），存量 12 份可转。仍放行：Dovepress 文章头、图题、无作者单条引文、NMR 数据行 | [模拟用户报告](../reports/2026-11-07-simulated-users.md) |
| 概念与条件层级轻量透出及研究坐标系注入（11-07） | **已完成并实测验证**。解决文献检索中的“移花接木”痛点。纯函数研究层级分类器（Tier 1）；快搜回答、只列证据、DR 与追问全链路注入首切片摘要背景（消除全文切片丢失受试对象/物种的盲区；11-15 更正：用户 11-07 定的是摘要只进快搜回答与判读，DR 与追问靠标签提示，而标签当天被删，DR 与追问一度既无标签也无摘要；用户 11-15 定 DR 的 `search_library` 结果每篇第一段附摘要，追问不附，见 `docs/reports/2026-11-15-judge-gated-decisions-review.md` U2）；前端卡片依据语义色系（绿/临床、琥珀/动物体内警示、紫/体外模拟、轮廓/受试对象）透出小标签；BNCT 剂量题改前改后回答一致（均为 500 mg/kg 两步输注），只列证据模式改前已把动物段落判为 partial，这次改动显出的收益是卡片可见标签与 DR / 追问 / MCP 输出的同一份标签，未显出模型判断变化；11-07 review 修正分类器中文匹配失效、正文误报、tone 子串误报与摘要截断，并给 `RetrieveResult` 加 `studyTags` 覆盖 DR 与追问 | [实施计划](2026-11-07-study-condition-hierarchy-and-context-injection.md)、[调研借鉴点审计](../research/2026-10-29-research-implementation-audit.md) |
| 快搜 Prompt 体系重构与意图生成（11-04～11-06） | **已完成并批量评测**。7 种意图模板（对比、综述、事实、机制、趋势、争议、其他）格式化与字数预算对齐；跨模型 `finish_reason: length` 统一与 `answer_truncated` 截断优雅降级；重复粘贴清洗；证据理由解释（11-04）。10 领域批量评测 9 题完成、无截断降级；第 1 题（司美格鲁肽对比）回答模型推理用尽 16384 输出预算、零正文，记为失败 | [实施计划](2026-11-06-prompt-and-synthesis-calibration.md)、[评测报告](../reports/2026-11-06-batch-quicksearch-evaluation.md) |
| 查询理解三轮（10-21） | **实现与本轮验收完成**。结构化拆解、概念组检索、快速 planner、在线零结果放宽；22/24 用例。留出题与独立标签验收仍在进行中 | [后续与验收](2026-10-21-query-understanding-followup.md) |
| 检索质量一轮与日常模型（10-16～18） | **一轮修复完成**。向量错配、正文重排、结构噪声、同文去重与表格证据；日常切换文本 embedding。直接相关率目标尚未达成，见后续事项 | [决策与边界](../reports/2026-10-17-retrieval-quality-decision.md)、[日常部署](../reports/2026-10-18-text-model-daily-deployment.md) |
| 7 月后提交审查（10-22～23） | **已定修复完成**。Unicode 计词与门槛设置、DR 检索去重排、数据库指南按需、清理残留 / 未启用路径、反向依赖与代理硬编码；摘要入库等剩余事项仍按原计划追踪 | [决定、实现与后续](2026-10-22-post-july-review-followups.md) |
| 过滤与检索基础（03～05） | **已归档**。双语查询、混合检索重设计、重排分数区分度、paperType / language / library filters、同论文 chunk 去重、重索引和 HNSW 自动维护 | [检索重设计](2026-04-07-retrieval-quality-redesign.md)、[过滤缺口](2026-04-28-search-filter-gap-analysis.md)、[重索引](2026-04-22-reindex-mechanism-design.md)、[性能历史](archive/completed-history-2026-10-29.md) |

## 全文提取

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| 统一推理运行时与 docext 0.5.2 独立拆仓（12-01～12-09） | **已完成并发布**。版面、表格、字形与语篇四个本地模型统一收口至 docext 内置 ORT 1.31.1，移除 NCNN、Vulkan SDK 与 `onnxruntime-node`；macOS CoreML（125 ms/页、表格 25 ms/表）、Windows DirectML（阿里云 A10 实测版面 100 ms/页、表格 44 ms/表，确认不存在 1.31.1 回归）与 Linux WebGPU 三层兜底（阿里云 A10 与无驱/软件渲染对照）均已验证。12-09 拆出独立公开仓库 `corvo007/docext` 并发布 `@citemine/docext@0.5.2` 三平台 npm 包（含生命周期与 1 像素越界修复，三平台原生调试符号已上传 Sentry `corvo007/citemine`）。剩余 Linux `manylinux_2_28` 与消费级显卡实测转入 CLAUDE.md「进行中 · 桌面版」 | [统一运行时设计](2026-12-01-unified-inference-runtime.md)、[审查与生命周期修复](../reports/2026-12-02-unified-ort-review.md) |
| 中文 PDF 提取：标题切分、表题分离、全角字符归一与内置字体核查（12-05） | **已完成并验证**。36 篇知网电子版中文论文与 300 篇 PMC JATS 英文回归验证：将版面模型检出的标题从共用 MuPDF 块切出、`表 N` 行移出表格网格、全角拉丁字母与数字归一为 ASCII；扫描 158 篇未嵌中文字体 PDF 确认替换内置思源宋体会导致 93 篇共 806 个版面框类型翻转，定案保留思源宋体 | [核查与修复报告](../reports/2026-12-05-chinese-pdf-extraction.md) |
| TATR PubTables-v2 微调与表头去重（11-11，11-14 复核） | **已完成，默认模型已切换**。11-14 在 600 篇新论文上复核后保留：变好是变差的 2.2 倍；两次重训的候选与「基线的行 + 微调版的表头」双模型都不采用（见报告 §十–§十二）。PubTables-v2 结构微调 + `TableStructure.ts` 表头按垂直重叠去重（教训 #82）；300 篇 PMC 全集 F1 中位数 0.935→0.964，表头归属率 89.6%→98.0%，F1 ≥ 0.9 的表格 61.4%；基线模型留在本地、不进 Git | [PubTables-v2 评测](../reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md) |
| 在线 OCR 实测与修复（11-10） | **已修复，按真实服务验证**。GLM-OCR 正常。MinerU：`content_list_v2.json` 自 06-03 起按对象校验而它是数组，页码与参考文献标签一直丢失，改为数组；上传加重试与取消信号。PaddleOCR：改走 AI Studio jobs 接口 + PaddleOCR-VL-1.6（任何账号 token 可用，原同步服务是用户个人地址、只有 1.5）；解析按缓存结果验证，但从本机上传约 1 MB 的 PDF 常卡住或被重置（大陆服务器网络不稳），用户判断太慢，放在 OCR 回退链最后 | [调研文档 §9 末](../research/2026-11-10-evidence-classifier-research.md) |
| PDF 正文碎片与小节打包（11-10） | **已完成**。PPV3 参考文献 / 侧栏标签不再映射成 Text；ParaSplit 相邻判断改为水平重叠；PDF 正文按小节打包并带小节标题，与 Markdown 路径同一规则 | [PDF 碎片报告](../reports/2026-11-10-pdf-chunk-fragments.md) |
| MuPDF stderr / Watermark v2（10-29 结案） | **旧任务失效**。native docext 与版面标签 / 页边重复文本处理已改变原实现，旧降噪与共享前缀检测退出待办 | [水印方案 §6](2026-04-18-chunk-quality-redesign.md)、[native 管线](2026-05-06-ocr-pipeline-upgrade-design.md) |
| 结构化全文及网页表图（10-23～24） | **本轮修复完成**。JATS / Elsevier 图表就位，多出版商表题、表注、图注和动态表格获取，付费墙预览拒收；JATS 路由 241/241 表格、430/430 图注，Elsevier 正文召回 99.1%→99.7%。长尾问题持续追踪 | [全文路径核对](../reports/2026-10-23-fulltext-path-audit.md)、[表格与图注核对](../reports/2026-10-24-tables-captions-notes-audit.md) |
| 本地字形、阅读顺序与连字符（10-22～25） | **本轮修复完成**。字形修复、坏文字层回退 OCR、版面 readOrder、本文用法与词典断词；300 篇 JATS 评测正文召回 0.960→0.977，表格规则无净收益部分已回退 | [字形修复](../reports/2026-10-22-pdf-glyph-repair.md)、[JATS 评测](../reports/2026-10-22-local-extraction-jats-eval.md)、[30 篇目视](../reports/2026-10-22-library-visual-review.md) |
| CoreML 版面提速（10-22） | **已实现并评测**。ORT 1.31 ML Program、固定批维度，版面 376–413→140–201 ms/页，常驻约 5.5→3.2 GB；其他平台与启动开销见后续事项 | [速度与内存报告](../reports/2026-10-22-coreml-layout-performance.md) |
| BNCT 库定向重提取（10-23） | **已执行**。57 篇 pdf_ocr 中 56 更新、1 勘误跳过，U+FFFD 516→17；后续批量存量重处理已按用户决定停止 | [重提取记录](../reports/2026-10-23-bnct-reextraction.md) |
| OCR / 表格管线基础（04～05） | **历史实施已归档**。后处理重写、三条全文路径表格统一、native ORT / NCNN / MuPDF、TATR spanning cell、独立 docext 包与四平台 CI；各阶段未采纳项按后续决定处理 | [后处理](2026-04-01-ocr-post-processing-redesign.md)、[全文表格](2026-05-06-fulltext-table-pipeline-design.md)、[native 升级](2026-05-06-ocr-pipeline-upgrade-design.md)、[完整历史](archive/completed-history-2026-10-29.md) |

## 获取与元数据

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| Provider 自包含（11-21） | **已完成**（`d5cef73e`…`2fe51379`）。不做插件化（用户决定），改为仓库内自包含：外部服务客户端拆进 `Providers/Clients/`，provider 之间的 import 清零；provider 的默认值、凭证、必填项、名字只写在 schema 元数据上，删掉 `requiredCredentials` 表、`copyCredentials` 13 个分支、前端默认值 switch 与标签列表、PdfSource 的 unpaywall 分支。再加一个 PdfSource 只碰实现、schema、注册表三处。复制库上改前改后对照一致，设置页实测；未跑在线快搜 | [计划与结果](2026-11-21-self-contained-providers.md) |
| Provider 级联统一（11-21） | **已完成**（`4a845013`）。下载、PDF 解析顺序 / 竞速、全文提取四处的单次尝试记账统一到 `Lib/Pipeline/ProviderAttempt.ts`，循环留在各自调用方；全文阶段补上尝试记录并接进获取轨迹，取消改为抛出。改前改后对 4 个 DOI 直跑结果一致，未跑在线快搜 | [计划与结果](2026-11-21-provider-cascade-unification.md) |
| 在线排序的影响力与奠基论文（11-09～10） | **已完成并验收**。补引用数（OpenAlex → S2 API → S2 网页）、引用与期刊质量进入切题论文间的排序、OpenAlex 按关键短语取被引最多的作品、被候选共同引用的作品作第二条排序路径（RRF 融合；11-10 改为另走一路、不占相关度名额，见文献偏好计划）、参考文献来源做成可配置列表（新增 S2 网页，补官方 API 不给的列表并带 DOI）、同题异 DOI 记录合并。15 个领域的奠基论文题：至少一篇进前 10 的题 9 → 14/15，第二条路径多等 ≤ 2.1 s（OpenAlex 可用时；额度耗尽时改由 S2 网页取参考文献，11-10 起只读排前 60 篇候选的列表）；带进前 10 的 30 篇里 2 篇不切题（对照药、方法论文），用户接受 | [评测与过程](../reports/2026-11-09-cross-discipline-spot-check.md) |
| 文献偏好：均衡 / 经典优先 / 新近优先（11-10） | **已实现**（`98e42e83`，新近优先的近 3 年种子 `e598891f`）。快搜输入框底栏按方案 A 重排，偏好随查询保存；改变第二条路径名额、按引用数召回的年份窗口、影响力分与回答提示词一句。经典优先三条通过线都过；新近优先 R1、R3 过，R2 没过（lecanemab 标错年份，题集问题）。近 3 年种子的评测作废：运行时重排器因 SiliconFlow 余额耗尽而失效，需重跑（`docs/reports/2026-11-10-online-routes-review.md`）。撤回的后续改动（入选比例只算晚于作品的候选）记在 `abandoned.md` | [计划与评测](2026-11-10-classic-vs-recent-preference.md) |
| 向量写入失败即撤回（11-09） | **已修复并实测**。向量没写完的论文原先留在库里可被检索、被运行引用，重启时被当作崩溃残留删掉；改为队列跑完后当场撤回（批量入库与在线搜索两条路径），在线搜索改用其摘要作证据。模拟向量接口失败实测：8 篇撤回、无残留、运行证据不悬空 | [定位与实测](2026-11-09-pending-works-after-embedding-failure.md) |
| 在线获取名额按排名（11-07） | **已完成并重跑验证**。`RankedQuota`：下载完的论文只在排名更高、仍在局的候选不足 5 篇时入库，失败让位，下载超 20 s 不再挡人；旧的先到先得让 30 次运行里 27 篇被拒论文排名高于已入库的。6 题 `fresh` 重跑都正好入库排名最高的 5 篇可下载论文；耗时因 OCR 缓存不作结论。教训 #76 | [模拟用户报告「在线获取名额按排名」](../reports/2026-11-07-simulated-users.md) |
| 浏览器连接器并发门控与 0.4.5～0.4.6（11-03） | **已完成并真实小批量验收**。服务端域名并发门控（同域名 1、全局活跃 3、硬上限 6、停滞 15s 或等待让位）、从领取起算超时与排队超时分离、任务级日志与 Tracer 泳道；扩展 0.4.5～0.4.6 代理优先、45s 单篇期限。11-03 用 8 篇真实付费墙论文实测，同域名并发 ≤1、等待让位与代理回落符合预期；验证后改为代理优先（0.4.6）、单篇 45 s 与排队放宽；用户 11-07 确认结案，不再复测 | [连接器并发设计与验收](2026-11-03-connector-concurrency.md) |
| 本地上传与连接器元数据（10-23～25） | **已完成当轮改动**。DOI / 标题发现、Crossref + OpenAlex 补齐，作者 / 期刊与 HTML 实体恢复；连接器入库前按 DOI 补元数据 | [本地 PDF 方案](2026-06-30-backlog-design-notes.md)、[前端复查](../research/2026-10-25-frontend-competitor-ui-review.md) |
| 作者、期刊存量回填（10-26） | **已执行**。162 篇只填空字段，缺作者 94→2、缺期刊 99→6；其余存量回填 / 重处理按用户决定不做 | [回填脚本](../../scripts/backfill-work-metadata.ts)、[执行与停止范围](archive/completed-history-2026-10-29.md) |
| 浏览器连接器 0.2.0→0.4.1（10-18～23） | **主体完成**。ScienceDirect 实下载、入库管线、HTML-first、代理域名设置与元数据补齐；出版商扩展按需 | [实时验证](../reports/2026-10-18-browser-connector-live-validation.md)、[HTML-first](2026-10-20-connector-html-first.md) |
| 通用机构代理配置与连接器 0.4.2→0.4.4（10-30～11-01） | **已完成并验收**。扩展独立「机构访问」设置，保留通用出版社 / PDF 规则，修复旧 bundle 覆盖 core 与 tab helper 注入；0.4.3 补旧保存值、`--` 连字符与自建 EZproxy，0.4.4 弹窗记住所选库。11-01 用机构会话真实获取 ScienceDirect 全文入库可检索，旧 HTTP 集成脚本 31/31 | [实现、验证与边界](2026-10-29-connector-proxy-cleanup.md)、[11-01 验收](../reports/2026-11-01-feature-acceptance.md) |
| 获取提速与降级（04～06） | **历史实施已归档**。DOI publisher routing、挑战检测、内容嗅探、provider 冷却、race / fallback、Sci-Hub 竞速、自适应源打分、超时与背压改善 | [获取优化](2026-04-25-acquisition-optimization-roadmap.md)、[架构借鉴](../research/2026-06-21-scansci-pdf-architecture-comparison.md)、[完整历史](archive/completed-history-2026-10-29.md) |
| 元数据、身份与溯源（04～05） | **已归档**。metadata 字段端到端透传、DOI 大小写 / 标题指纹去重、publication type 与语言归一化、IF / JCR fallback、provider 来源合并、PaperFunnel 与错误分类 | [元数据修复](2026-05-08-metadata-pipeline-fix.md)、[Provenance](2026-04-26-provenance-tracking-handoff.md)、[DOI 路由](2026-04-25-doi-publisher-routing.md) |

## 前端与导出

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| DR 来源面板并排与连续核对（11-09） | **已完成**。用户反馈宽屏抽屉盖住报告没法读，调研（竞品、设计规范、阅读研究、本页实测）后改为：DR 页主区 ≥ 1000px 时来源面板并排在报告旁、不遮挡，可拖宽度并记住，并排时点正文不关（× / Esc 关），报告在打开 / 调宽 / 关闭时保住阅读位置（按被点的编号或视口顶部那个字）；从报告编号打开时有上一条 / 下一条与 ← / →，当前编号高亮。窄窗口与快搜仍是覆盖式、点外关闭。Playwright 在 Chromium / WebKit 五个宽度实测：零重叠、位置偏移 ≤ 1px、40 步连续核对无错位。未在真 Safari 与桌面版手测 | [调研、决策与实施记录](2026-11-09-dr-source-panel-side-by-side.md) |
| 只列证据可追问、输入框 @ 引用论文（11-08） | **已完成**。只列证据且有证据的运行可追问（模型拿到按名次排列的证据和用户看到的判读；页面第一次追问后换成两栏）；快搜 / DR / 追问三个输入框 @ 引用库内论文：快搜保证被引论文进入候选带且回答必读，DR 与追问先读被引论文；论文搜索按每个词、加年份，面板按作者 / 年份 / 题名词排序。端到端三种运行 + 桌面 / 手机截图验收。同日用户放弃冻结证据补生成回答、独立聊天页。遗留：中英混合问题的判读方面标签是英文 | [计划与验证](2026-11-08-list-only-follow-ups-and-paper-mentions.md) |
| 前端排版长尾细节与视口滚动优化（11-07） | **已完成并全量验证**。修复章节名跨行与长图表标题导致段落头部拆不掉的缺陷（`splitContextPrefix` 正则支持单换行与宽松末尾冒号，13 万条数据拆分失败数 1,522→34，成功恢复 1,482 条；`buildContextPrefix` 入口规范化空白）；研究笔记 Virtuoso 预渲染区从 360 px 扩到上下各 800 px，对白帧的效果未实测。离开 DR 页内存不回落但无持续增长（11-01 验收：桌面版 20 次来回每次增量收敛到约 0.06 MB），不视为泄漏；首证据延迟受 planner 与检索耗时限制，代码层无可做。三条观察用户 11-07 确认结案 | [11-01 验收](../reports/2026-11-01-feature-acceptance.md)、[第二轮](../reports/2026-11-01-feature-acceptance-round2.md) |
| 前端交互增强与响应式适配（11-06） | **已完成并验收**。CitationChip 150ms 浮卡预览与边缘防遮挡；目录 scroll spy 滚动高亮；非模态侧边抽屉（>=1280px 去掉遮罩；11-09 查明抽屉仍盖在正文上，DR 页改为并排，见上）；移动端折叠与紧凑表头；深浅色主题适配（提交 `1dc06c25`；原稿的「问题框失焦保护」在提交里找不到对应改动，11-07 划去） | [竞品复查](../research/2026-10-25-frontend-competitor-ui-review.md)、[11-01 验收](../reports/2026-11-01-feature-acceptance.md) |
| 结果页追问与领域工具对接（10-25～11-01） | **已完成闭环**。快搜与 DR 结果页追问、持久化与选中文字追问；对接 7 个领域工具（试验搜索 / 详情、FDA 标签 / FAERS、数据库指南 / 搜索 / 记录，Phase 3a）及摘要降级证据复用均实测通过；原稿写的「14 个」有误。独立聊天页移入待你决定，11-08 用户放弃 | [追问计划](2026-10-25-follow-up-questions.md)、[11-01 验收](../reports/2026-11-01-feature-acceptance.md) |
| 移除 Demo 模式（11-04） | **已完成并更新本机与安装包**。删除入口、模拟数据、假流与配置绕过，统一真实 API；249 项前端测试、中英文打包应用检查、8 项桌面 smoke、签名 / DMG / ZIP 校验通过 | [实现与验证](2026-11-04-remove-demo-mode.md) |
| 回答历史管理及界面改版（11-03） | **已完成并部署本机**。⋯ 下拉菜单、可搜索选组弹窗、可展开分组侧栏、独立全文搜索与有界片段，删除回答保留论文。分页 / 全文索引 / 虚拟化 / 请求隔离及焦点回归通过；249 项前端测试、隔离 HTTP / 1 万条性能检查、Safari 实际交互与部署前后数据核对通过；未重制安装包 | [实现与验证](2026-11-03-answer-history.md)、[Safari 调研](../research/2026-11-03-answer-history-chatgpt-ui.md) |
| LaTeX 公式显示（11-03） | **已完成并部署本机**。共用 Markdown 接入行内 / 块级公式与 math 围栏；保护公式中的引用样式、目录标题和代码字面量。238 项前端测试、类型 / lint / 构建通过，原 BNCT 回答在 Edge 显示 5 处公式且无错误；导出沿原管线，未重制安装包 | [实现与验证](2026-11-03-markdown-math.md) |
| 前端 MVP 与后端协议（05～06） | **已完成**。快搜 / DR / 论文库 / 设置 / onboarding，i18n、SSE、上传进度与引用；后端 schema、媒体 URL、状态与累计费用协议同步 | [前端 handoff](2026-06-04-frontend-fix-session-handoff.md)、[后端前置清理](2026-04-26-frontend-prep-backend-fixes.md)、[i18n 策略](2026-04-22-i18n-strategy.md) |
| 视觉、快搜与设置复查（10-23～26） | **本轮完成**。语义化主题、输入与快捷键、流式引用、首证据提速、筛选 / 空态、只读运行页头、设置分区与缺失控件、store 去重；未验证交互仍见当前追踪 | [竞品与点击复查](../research/2026-10-25-frontend-competitor-ui-review.md)、[详细历史](archive/completed-history-2026-10-29.md) |
| 引用与来源抽屉（10-25～26） | **已实现**。作者年份 chip / DR 数字引用、完整引用段落、冻结试验及数据库记录、完整作者、JCR 分区与有效 PDF 链接；Markdown 组件复用消除点击重挂载 | [复查记录](../research/2026-10-25-frontend-competitor-ui-review.md)、[详细历史](archive/completed-history-2026-10-29.md) |
| 复制、Word 与文献导出（10-26） | **三阶段完成**。Markdown + HTML 双写复制、含追问的 Word、Mermaid 转图、RIS / BibTeX；Word 逐页及 Notion 粘贴实看，Zotero 导入器核对；粘贴矩阵（Word / WPS / 飞书 / Notion / Obsidian / 微信）用户 11-17 确认已做完 | [实现与验收](2026-10-26-answer-copy-and-export.md)、[调研](../research/2026-10-26-answer-copy-and-export.md) |
| PNG 图片与报告复制（10-29） | **已完成**。放大预览按钮 / 右键复制 PNG，报告 HTML 与 Markdown 将 Mermaid 替换为 PNG；本机 Chromium 真剪贴板及四类中文图核对通过。跨软件粘贴矩阵、Safari 尚未复测 | [实现与验证](../reports/2026-10-29-png-clipboard.md) |
| 快搜正文标题一致性（10-29） | **已修复并部署**。正文优先显示生成标题，完整问题保留在页头展开区；截图对应记录及无生成标题的旧记录均经本机生产页面核对 | [修复与验证](../reports/2026-10-29-search-answer-title.md) |
| 查询错误来源（10-29） | **已实现并验收**。快搜错误携带阶段，LLM 错误携带配置中的服务名 / 模型（12-03 起不再显示接口域名），实时、持久化与回放一致；12-04 逐条补齐：服务不可用中止、单个代理失败、写作正文调用失败均显示服务商原文，连接失败附系统错误码，服务商拒绝密钥不再以 401 误触发令牌对话框；同日第二轮：空消息错误、HTTP 兜底、内置 HTTP 客户端连接报错、各降级提示与 DR 代理等待均显示原因，追问重开保留错误码；隔离 Mock 402 端到端通过，旧记录不猜测回填 | [修复与验证](../reports/2026-10-29-error-source-context.md) |
| 切页时查询进度隔离（10-29） | **已修复并部署**。快搜 / DR 切记录时关闭旧观察连接，迟到事件、报错、快照与续跑响应按连接归属隔离；后台任务继续。129 项前端测试、类型 / lint / 构建通过，生产资源核对通过 | [修复与验证](../reports/2026-10-29-query-stream-navigation-isolation.md) |
| 标题、断线恢复与 DR 时间线（10-26～28） | **已实现并完成相应检查**。自动运行标题、按 agent 展示、连接错误与运行错误分开、历史原子恢复及笔记滚动优化；Safari 长时堆与惯性滑动仍观察 | [标题与导出 §8](2026-10-26-answer-copy-and-export.md)、[历史与滚动验证](../reports/2026-10-28-dr-history-and-notes-scroll.md) |
| 库标签界面第一步（10-25） | **已完成**。全库列表与库标签、查询时选择范围及在线入库目标、DR 分组 | [标签界面](2026-10-25-library-tags-ui.md) |
| 库标签第二步（11-01） | **已完成**。用户改为 DR 的库作为隐藏库：选库下拉、MCP `list_libraries`、CLI `library list` 不再列出，论文上以「DR · 月-日 · 问题」标签显示，点标签筛选；不改数据模型 | [标签界面](2026-10-25-library-tags-ui.md) |
| 页内查找（10-31～11-01） | **已完成**。接管 ⌘F，可搜虚拟列表与折叠内容（快搜页、DR 页）；11-01 在 Chromium / WebKit / 桌面壳验收，定位、折叠、Esc、首处无高亮等问题已修，真 Safari 输入法用户手测通过。论文库列表未做 | [设计与实现](2026-10-31-in-page-find.md)、[验收](../reports/2026-11-01-feature-acceptance.md) |
| 逐项功能验收（11-01） | **已完成**。五轮浏览器实测（DR 时间线与追问、快搜只列证据、Zotero 与连接器、页内查找 / 滚动 / 内存 / 桌面版、设置、论文库、MCP 黑盒、DR 其余功能），第一轮 35 条缺陷与后续各轮可修缺陷、MCP A–P、性能审计 17 条均已修复合并并快速验证；默认模型去掉，每个角色显式配置。R7「被打断 agent 花费计入」11-08 用户放弃；第二轮报告末节另列待用户决定项 | [测试表](2026-11-01-feature-acceptance-rounds.md)、[第一轮](../reports/2026-11-01-feature-acceptance.md)、[第二至五轮](../reports/2026-11-01-feature-acceptance-round2.md)、[性能审计](../reports/2026-11-01-backend-performance-audit.md) |
| 结果页选择论文（11-02） | **已完成**。快搜两种模式（证据卡片，按论文选）、DR（报告引用条目）与论文库页共用一套选择条：导出参考文献（RIS / BibTeX / 写入 Zotero）与加入库；「已在库里」以后端 `added` 为准；换运行 / 换筛选清空已选。真实运行浏览器实测（临时库，测后删除） | [实现与验证](2026-11-02-paper-selection-everywhere.md) |
| 取消全局当前库（10-31） | **已完成**。读取默认全库、写入显式目标；查询库归属可空（真实数据副本迁移行数一致）；删除共享切换状态、`switch` 端点与 MCP `switch_library`；CLI / MCP / Zotero / 连接器 / 上传 / 前端统一 | [方案与实施记录](2026-10-27-remove-global-active-library.md) |

## 领域数据库与 Zotero

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| ClinicalTrials.gov（07-20～23） | **完整闭环已验证**。daemon / MCP / DR 冻结快照、角色共享、typed references、引用 remap 与试验卡；fresh E2E 和数据库 / 事件引用一致性核对通过 | [设计与验收](2026-07-20-domain-database-integration-design.md) |
| openFDA + RxNorm（07-23～24） | **完整闭环已验证**。label / FAERS、药物身份归一化、共享快照与引用卡；208/208 专项 / 集成检查，恢复成稿 23 条 references | [原始实施记录](archive/completed-history-2026-10-29.md)、[领域数据库设计](2026-07-20-domain-database-integration-design.md) |
| 领域源扩展（10-19～20） | **已接入**。日本 / 欧美注册监管及生物数据库接 MCP / CLI / DR 引用与恢复；CT.gov / FDA 完整分页。扩展源 LLM DR 验证与快搜接入边界见当前追踪 | [领域扩展](2026-10-19-domain-expansion-implementation.md)、[区域源](2026-10-20-regional-regulatory-databases.md) |
| Zotero 前端操作入口与真实验收（10-31～11-01） | **已完成并真实验收**。论文库侧栏连接状态、导入（集合树/目标库/重连/取消）、同步（集合游标/增量更新）、论文多选写入，以及快搜与 DR 导出参考文献写入 Zotero（按 DOI/标题去重、补挂 PDF）；10-31～11-01 真实 Zotero 10.0.6 验收，姓名解析、大小写比较等多项缺陷修复通过；11-01 晚最后一批修复只做了离线检查；整库导出、18 篇缺 PDF、MCP `import_from_zotero` 等尾巴用户 11-07 确认不再做 | [后续与前端实现](2026-10-23-zotero-integration-followup.md)、[11-01 验收](../reports/2026-11-01-feature-acceptance.md) |
| Zotero 导入与集成复查（03、10-23） | **后端与本轮修复完成**。import / export / sync / collections、去重、附件排除、游标与取消；Zotero 10 实测。前端操作入口另行进行 | [初始集成](2026-03-14-zotero-integration.md)、[复查与后续](2026-10-23-zotero-integration-followup.md) |
| Zotero 连接配置（10-27） | **已实现并验证**。地址 / token / 超时 / 路径映射与连接测试；HTTP mock 导出及重启持久化通过 | [运行与连接设置](2026-10-27-docker-distribution-and-runtime-settings.md) |

## 分发与运行配置

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| docext 0.5.3：Linux `manylinux_2_28` 与 Windows VC++ 运行库打包（12-09） | **已发布并接入主仓**（`corvo007/docext` `v0.5.3` / Actions `48312206243`，主仓 `95a04cb3`、`f4f758d0`）。Linux 改在 `quay.io/pypa/manylinux_2_28_x86_64` 容器编译，验证 `docext.node` 与 `sentry-crash` 最高依赖均降至 `GLIBC_2.27`（全应用 Linux 门槛由 `impit` 的 `2.34` 决定，覆盖 Ubuntu 22.04+）且未动态链接 `libstdc++` / `libcurl` / `onnxruntime`，宿主 Ubuntu 24.04 二次冒烟通过；Windows 新增 `scripts/bundle-vcruntime.mjs` 经 `dumpbin /dependents` 自动检出并随 `@citemine/docext-win32-x64@0.5.3` 打包 5 个 VC++ CRT DLL（`msvcp140*.dll`、`vcruntime140*.dll`），主仓 `scripts/stage-docext.mjs` 已接透传；macOS arm64 构建机器切换至 `macos-26`；三平台 npm 发版与 Sentry 调试符号上传全绿，本机 macOS `node scripts/test-docext-lifecycle.mjs` 与 `yarn build` 通过。干净 Windows 无预装 VC++ 实机运行随消费级 Windows 测试核验 | [桌面路线 §8.4](2026-10-26-desktop-app-and-hosted-frontend.md)、[统一运行时设计](2026-12-01-unified-inference-runtime.md) |
| 三模块独立拆仓（docext / collector / video，12-09） | **已完成**（`9d92b91c`）。将 `packages/docext`（公开仓 `corvo007/docext`）、`collector/`（`citemine-collector`）与 `video/`（私有仓 `corvo007/citemine-video`）迁出主仓；主仓 `package.json` 升至 `@citemine/docext@0.5.2`，`.github/workflows/package.yml` 与 `.circleci/config.yml` 改为直接消费 npm 预编译包而不再编 C++，同时从结构上消除 12-08 遥测审查第 9 项符号失配问题 | [开源发布](2026-11-23-open-source-release.md)、[宣传片计划](2026-12-05-youtube-promo-video.md) |
| 本地模型首次使用按需下载、去 Git LFS 与安装包瘦身（12-05） | **已实现并通过桌面与原生模块冒烟**。4 个本地 ONNX 模型迁至 Hugging Face `Corvo007/citemine-models`，首次使用时后台断点续传并校验 SHA-256，仓库移除 Git LFS；打包过滤 `node_modules` 非运行时文件且 macOS dmg 改用 ULMO (LZMA) 压缩，实测 dmg `506 → 252 → 182 MB`、SEA zip `393 → 133 MB`。Windows / Linux 与国内网络下载实测见 CLAUDE.md「进行中 · 桌面版」 | [模型按需下载计划](2026-12-05-local-models-first-use-download.md)、[桌面路线 §8.4](2026-10-26-desktop-app-and-hosted-frontend.md) |
| 一键配置 MCP（12-06） | **已实现并经 RBD 深度审计加固**。支持 10 家主流 AI 助手（Claude Code、Claude Desktop 含 Windows MSIX、Codex、OpenCode v1/v2、Cursor、Gemini CLI、Antigravity、Zed、VS Code、Windsurf），提供 CLI（`citemine mcp status/install/uninstall/json`）、后端 API 与设置页/引导可复用面板（自动监测、单行部分写入、一键全部配置与复制标准 JSON）；含 JSONC 无损编辑、非阻塞 Claude 锁、集中备份轮转、Windows 原子写重试、悬空软链/硬链接保护、更新保留自定义字段与 macOS App Translocation 拦截。类型检查、lint、前端 338 项单测、桌面冒烟与 10 客户端边界脚本通过；Windows MSIX 与 Linux 未实机手测 | [设计与验证](2026-12-05-one-click-mcp-setup.md) |
| 开源路线与架构边界决策（11-23） | **已定案**。确定完全开源、不做商业化运营：除开发文档外全部代码公开（含获取层与提示词），不实施瘦客户端获取层迁移，不将本地 OCR 后处理迁入原生模块闭源，DR 保留本地运行；`docs/`、私有版 `CLAUDE.md` 与 `rdd` skill 保留私有，策展期刊数据闭源。具体发布执行归入 `CLAUDE.md`「开源发布」 | [开源发布](2026-11-23-open-source-release.md)、[瘦客户端评估](2026-10-26-thin-client-server-acquisition.md) |
| 模型测试与发现（11-03） | **已修复并部署本机**。选择模型按当前草稿参数真实生成，展示回答与耗时；三种原生协议发现、分页与陈旧结果隔离。11 项前端测试、类型 / lint / 构建、HTTP 协议与异常、真实 OpenAI / Anthropic 页面和 API、弱模型 MCP 黑盒通过；Gemini 中转实际报账号迁移，协议用本地服务验证 | [实现与验证](2026-11-03-model-test-and-discovery.md) |
| 启动服务发现与占用提示（11-04） | **已完成并重制 macOS arm64 安装包**。动态端口发现、资料库所有权、结构化错误；缺少 i18n 的共享启动层及原生壳采用英文。源码 / bundle / portable / SEA、四种 MCP stdio 入口、原生英文弹窗、8 项桌面 smoke 和 6 项前端 i18n 测试通过；Docker 配置已核对，Windows / Linux 待对应环境验证 | [实现与验证](2026-11-04-startup-discovery.md) |
| OpenAI 原生接口与可选生成参数（11-03） | **已修复并部署本机**。官方根地址补 /v1，GPT-5+ / o 系列接 Responses，普通回答 / 历史 / 工具均实测；最大 Token 与温度可不配置。Anthropic 上限改读本地 OpenRouter 模型表，24 小时后台刷新，生成不查模型接口。相关前端测试、类型 / lint / 构建、生产快搜与重启持久化通过；未重制安装包 | [实现与验证](2026-11-03-openai-native-api-and-optional-generation.md) |
| Docker 分发与运行设置（10-27） | **已完成本轮验证**。Linux amd64 / CPU 镜像、Compose、数据卷、路径、空闲超时与配置保留；Colima + Rosetta 构建、PDF 原生提取、页面 / API smoke 通过 | [Docker 与配置](2026-10-27-docker-distribution-and-runtime-settings.md) |
| Electron 桌面壳（10-28） | **已实现并完成 macOS arm64 检查**。只读 DMG、进程和窗口验证；Windows / Linux 首装与自动更新仍在进行中 | [验证报告](../reports/2026-10-28-electron-shell-validation.md)、[桌面路线](2026-10-26-desktop-app-and-hosted-frontend.md) |
| SEA 单执行文件与 CI（05～06） | **已完成**。统一 CLI / daemon / MCP 入口、portable 与 SEA；win32-x64 / darwin-arm64 / linux-x64 Release。Intel Mac 受 LanceDB 依赖限制 | [打包调研与实施 §Session 3–5](../research/2026-04-01-single-executable-packaging.md) |
| CLI 与 API 文档（10-29 核对） | **已完成**。`dr status` 显示状态 / 耗时 / 最近事件，`e050ba9` 修复摘要与吞错；OpenAPI `/api/doc` 与 Swagger `/api/ui` 已接线。本次仅代码核对 | [API 文档方案](2026-03-14-api-documentation.md)、[CLI](../../src/CLI.ts) |
| MCP 原子工具与增强（05-09～12） | **历史实施已归档**。4 大工具拆为 14 原子工具与 3 Prompts、candidateId 缓存、来源选择、库成员操作、入库重复 / 失败报告与 schema 修复 | [原子工具设计](2026-05-09-mcp-atomic-tool-redesign.md)、[反馈修复](../research/2026-05-11-mcp-tool-feedback-investigation.md) |
| Settings / 日志 / 诊断（03～05） | **已归档**。Provider 合并、preset 入库、settings reload、writable sections、结构化日志、用量与 pipeline tracing | [Settings](2026-03-26-settings-redesign.md)、[日志](2026-04-06-logging-redesign.md)、[Preset](2026-04-25-preset-refactor-and-testing-handoff.md)、[Tracing](2026-04-23-trace-observability-redesign.md) |

## 基础架构

| 项目 | 归档结果与验证边界 | 详细文档 |
| --- | --- | --- |
| 遥测隐私收口、事件精简聚合与全流程关联（12-09） | **已实施并合入 `main`**（`8a018023`、`304d275d`、`79eaad6d`）。使用遥测开关与 Sentry 错误上报解耦（开关与 `CITEMINE_TELEMETRY_DISABLED` 仅停 Mixpanel，Sentry 仅在 `CI` 或无 DSN 时关闭）；打通 `installId` / `session_id` / `query_id` / `task_id` 四层标识关联；新增 `RunAccumulator.ts` 将高频步骤与模型调用在任务结束时聚合为 17 类低噪 Mixpanel 事件及有序 `stage_trace`；从 Mixpanel 剥离提问、标题、路径与私有地址，Sentry 恢复家目录 `~` 脱敏并保留完整后续路径；R2 收窄至主动 `feedback/` 并附内存 `trace`；快搜规划与 DR 协调者新增可选 `subfield`（及 DR `domain`）；前端改用静态 `data-telemetry-id` 与路由模板停留时长，剔除 DOM 原文采集。待配密钥与线上看板观察见 CLAUDE.md「进行中 · 遥测与故障上报」 | [精简与隐私收口设计](2026-12-09-telemetry-schema-and-privacy-redesign.md)、[遥测总计划](2026-11-29-telemetry-and-crash-reporting.md) |
| 主路径稳定性与原生模块容错加固（12-09） | **已实施并合入 `main`**（`133ccff6`、`efb6252c`）。服务侧补齐优雅退出任务排空（`Server.ts`、`TaskRegistry.ts`）、首 token 前流式重试、按主机共享 429 冷却（`HostCooldown.ts` 接入 Embedding 与 Reranker）及阶段状态准确度修复；原生与本地模型侧加固 `CrashReporting.ts`、为本地抽取与语篇打标工作线程增加卡死看门狗、在 `Download.ts` 与 `LocalExtractor.ts` 实现损坏模型 SHA-256 自校验与清缓存重下，并在 `DiscourseTagger.ts` 与 `OCR.ts` 隔离反复致崩的问题文献 | — |
| 快搜超时、并发与截止线（11-08） | **已完成并串行重跑**。入库嵌入并行、查询嵌入单独限流、去掉嵌套重试（查询嵌入、Planner）；全文请求一候选一槽；PDF 下载超时 20 s（重排器试过 20 s，同日撤回 30 s），html_scraper / Unpaywall / Sci-Hub 改读设置；enrich 15 s、全文一步 30 s、本地 OCR 30 s + 每页 5 s 截止；删除没人传的 `targetIngested`。两道新题的嵌入尾巴约 2 s（原中位 28.7 s）。未覆盖：单个 OCR 原生调用卡死、判读复查总上限 | [调参报告](../reports/2026-11-08-quick-search-latency-tuning.md) |
| 核心阶段与结构重构（03） | **Phase 1–6 与本轮重构已归档**。管线、结构、库领域、全文提取、多库、内容寻址与元数据基础 | [实施总计划](2026-03-13-implementation-plan.md)、[管线重构](2026-03-14-pipeline-refactor.md)、[结构重构](2026-03-17-structural-refactor.md)、[领域归属](2026-03-20-library-layer-consolidation.md)、[完整历史](archive/completed-history-2026-10-29.md) |
| Library-as-Tag 与管线统一（04～05） | **已完成当轮迁移**。全局唯一论文与 junction 标签、OCR / HTML 汇合后处理、对象 ID 统一、元数据读取与资源清理 | [标签数据模型](2026-04-30-library-as-tag-redesign.md)、[后处理统一](2026-04-30-pipeline-post-processing-unification.md) |
| HTTP 重试与上下文压缩（04） | **已实现**。共享重试、健康熔断、入库回滚 / 预检、turn-based compaction、消息结构验证与失败熔断 | [HTTP 重设计](2026-04-29-http-retry-middleware-redesign.md)、[上下文重设计](2026-04-27-context-compaction-redesign.md) |
| 文件整理（11-21） | **已执行**。`src/Lib` 按领域分 15 个子目录；含糊 / 误导的文件名改名、放错层的文件归位（`Services/Library/Operations` 拆进 Online / Ingestion）；17 个超 600 行文件拆了 14 个，`executeQuery`、`extractWithLocalDocling`、`runAgentLoop` 三个单一流程与两个页面组件、`Routes/Papers` 留着不拆。只搬位置，未跑 DR / 检索回放 | [大文件整理](2026-11-17-large-file-cleanup.md) §6 |
| 主分支整合与清理（10-20～23） | **已执行**。分支整合、AGPL-3.0、Elasticsearch 实验撤除、Patchright 回退退役、反向依赖整理、代码 Wiki 与 README。退役原因仍在 CLAUDE.md“放弃”表 | [分支整合](2026-10-20-main-branch-integration.md)、[ES 退役](2026-10-20-elasticsearch-retirement.md)、[浏览器回退退役](2026-10-20-browser-fallback-retirement.md)、代码 Wiki（手写版 11-17 已移除，改为 CLAUDE.md 的「改什么去哪找」表） |

## 主体完成、只剩尾巴的六条

前五项按 10-26 用户决定归档，语篇标签一项按 11-17 用户决定追加。下表保留后续事项及去向；具体数值与当时实施过程见历史记录。

| 项目 | 已归档结果 | 后续事项与追踪 |
| --- | --- | --- |
| 浏览器连接器 | 0.2.0 实下载 → 0.4.0 HTML-first → 0.4.1 代理配置 | Elsevier / T&F 之外的出版商按实际需要扩展；见 [连接器计划](2026-04-24-browser-download-design.md) |
| 本地提取速度与内存 | CoreML 速度 / 常驻内存优化已评测 | 历史边界：启动 5→12 s、Linux 未实测、空闲释放与内存紧张回退待评估；见 [性能报告](../reports/2026-10-22-coreml-layout-performance.md)。Docker CPU 验证另见分发模块 |
| DR 成本 | 按角色模型配置、并发限制及快速 planner | 其余角色采用便宜模型按需评估；见 [历史记录](archive/completed-history-2026-10-29.md) |
| 代码全面审计 | 127 条：06-03 修 57、10-23 再修 30、19 条被后续工作覆盖 | 超 600 行文件、Registry 层级、daemonFetch 泛型与按设计保留项；见 [审计](../research/2026-05-29-comprehensive-code-audit.md) |
| 检索质量 | 第一轮修复完成，日常使用文本 embedding | “直接相关率 >80% 且保留来源多样性”未达成；42 问开发集前十精确率 42.86%，AI 暂定标签。冻结留出题、独立标签及重测转入 CLAUDE.md「持续 · 检索质量」 |
| 语篇标签（句子功能分类器与用法，11-12～14；11-19 E3/S4） | **主体完成并上线**。BiomedBERT INT8 模型（DeepSeek-V4.1-Flash 单教师标 18 万句）与 manifest `2026-11-14.3` 阈值清单已装入并验收；后台打标接进构建，线上库已改表并回填完成（11-17 实测 2,976 篇：ready 2,733 / skipped 243 / pending 0，共 1,104,974 句）；证据列表筛选、来源抽屉高亮（空白 / 局限 / 未来工作默认点亮）、`search_library` 的 `sentenceFunctions` 筛选（检索层、HTTP、MCP）已做；11-19 完成跨五学科 E3 抽检（`LIMITATION` 可用率 86.7%、`GAP` 60.0% 过线，S4 已向 DR 各角色与追问开放 `sentenceFunctions: ["LIMITATION", "GAP"]` 并标明本地分类器出处，`FUTURE` 40.0% 未开放）；打标不用规则兜底 | “局限”在新入库跨学科论文上偏低，要定期抽检（已转入 CLAUDE.md「持续」）；剩余完整 DR 实跑观察、MCP 黑盒测试、Windows / Linux x86 量化一致性核对（`scripts/discourse-accept.py`）及线上库 `paper_discourse_spans` 抽样复核。见 [设计与实施记录](2026-11-14-discourse-label-usage.md)、[重训](2026-11-14-discourse-classifier-retrain.md)、[接入审计](../reports/2026-11-14-discourse-integration-audit.md)、[模型审计](../reports/2026-11-14-discourse-classifier-audit.md)、[Gemini 接入设计（用法部分已被取代）](2026-11-12-discourse-classifier-integration.md) |
