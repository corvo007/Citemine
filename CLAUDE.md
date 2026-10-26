# CLAUDE.md

项目编码原则和约定。所有 agent 和开发者必须遵守。本文件每个会话都会读入：这里只放规则、现状和指针，论述、案例、数字与过程写在被引用的文档里。

## 第一原则

所有具体规则的根源，遇到新场景先对照这些原则判断方向。带论述与案例的全文见 `docs/first-principles.md`。

**0. 先问"该不该做"，再问"怎么做"** — 启动前过三关：解决什么问题？已有方案是否已经解决？差异化在哪？过不了就不启动。AI 降低的是执行成本，不是思考成本；深度优于广度。（`docs/research/2026-04-06-depth-vs-breadth-reflections.md`）

**1. 修根因，不治表面** — 先排查根因（N+1 查询、抽象泄漏、管线重复），不限制数量、不吞错误、不硬编码特例。提方案前先说明根因；不确定就先调查。

**2. 改一处，grep 全局** — 重命名、提取、删除后立刻 grep 旧名称 / 旧值 / 旧格式。"应该没有别的地方用到"不是证据，grep 结果才是。（教训 #9 #21 #28 #29）

**3. 重构要么完整迁移，要么不开始** — 先列出所有受影响路径，逐条核对迁移状态，全部迁完才删旧代码。（#1 #2）

**4. 代码按领域归属放置，不按第一个调用者** — 通用逻辑放 `Lib/`，领域操作放对应 `Services/`；编排层只编排、不碰 `db.*`，纯函数不住 Service 文件，注册表不做业务。（#3 #5 #6 #8）

**5. 复用已有能力，不复制一份改** — 给已有函数加 options 扩展，不另起一套；两套并行实现 = 两份 bug、行为分叉。（#1 #17）

**6. 面向用户心智建模，不面向实现** — 用户认为是一个东西就不拆成两个；API 先画 UI 草图（哪个页面、什么操作、一次请求发什么）再定端点。（#15 #16）

**7. 管线流式连接，不设批处理边界** — 获取一篇立刻入库，不等最后一篇；DB 事务内零网络 I/O，先收集外部结果再单个 `db.transaction()` 写入。（#4 #14）

**8. 取消信号端到端穿透** — `withRetry` 传 `shouldRetry` 排除 `AbortError`；`Promise.allSettled` 后 re-throw `AbortError`；并发 quota 先 `count++` 预约再 await，失败归还。新签名检查：调用者有 signal？被调用者接受？中间层透传？（#23–#26）

**9. 缓存 / 聚合的 key 包含所有区分维度** — 逐个入参问"它变了缓存还有效吗"，不确定就加进 key；存聚合代表时同时存选择依据，比较时用存的依据。（#20 #22）

**10. 搬迁代码是修旧债的最佳时机** — 搬函数时逐个过一遍编码规则，不原样复制。（#7）

**11. 用对的工具做对的事** — 排序、打分、匹配用 reranker / embedding，LLM 只做推理与生成；prompt 示例 ID 由代码常量生成；工具结果默认压缩。（#19 #21 #27）

**12. 代码管不变量，prompt 管质量** — 二值违规（格式、资源上限、空数据、工具权限）由代码强制；需要语义判断的（文风、证据充分性、领域解读、矛盾综合）由 prompt 引导，代码可兜底。组件间用结构化通道传数据，不从文本输出正则反解析。（#35 #37 #38）

**13. 外部数据先全收，再按需用** — normalize 时丢字段 = 下游每次多一次网络往返；结构化数据用标准库解析（XML 用 `fast-xml-parser`，JSON 用 Zod），不手写正则；NormalizedPaper 用 optional 并集。（#30–#32）

**14. 看到连锁修补就追溯第一个决策** — 一串"功能"都在修上一个的副作用 = 地基错了。诊断：去掉第一个决策，后面的是否都不必存在？

**15. 在约束框内评估，不在真空中比较** — 先画约束框（成本、延迟、依赖、用户硬件、部署形态），框内帕累托最优才是答案；违反一条硬约束的 SOTA 等于零。（`docs/research/2026-03-25-pdf-extraction-benchmark.md`）

**16. 积累领域知识，不积累工具知识** — 问"换掉这个工具，踩过的坑还有价值吗"，优先选让人学到可迁移领域知识的方案。

**17. 能用用户已有条件就优先用，默认值按"谁付代价"定** — 用户的订阅、浏览器会话、API key、本地算力优先于系统侧兜底；本地开源版有封号 / 封 IP 风险时 opt-in + 安全路径兜底，云端版用户条件优先。（`docs/plans/2026-04-24-browser-download-design.md` §3.8）

**18. 能力矩阵判断法** — 引入新依赖 / provider / 模式前画"已有方案 × 场景"矩阵，候选独占至少一格才有理由存在，否则是造轮子。（`docs/research/2026-04-25-anti-detect-browser-evaluation.md` §6）

**19. 伪需求三问** — 独占的格子里需求得真实：所谓问题是不是正常状态被贴了贬义标签？方案是否比问题更重？资深从业者会觉得这是问题吗？（同上 §5–6）

**20. 前提漂移检测** — 改变一个前提（如"只搜本库"→"搜全库"）时，立刻 grep 所有依赖旧前提的代码和文档逐条核对；关键前提变更在提交里列出"受影响的下游假设"。局部正确不能组合出全局正确。（`docs/research/2026-05-15-premise-drift-cross-domain-case-study.md`）

## 项目概况

**CiteMine** — 药学/生医研究者的跨源证据检索引擎（论文 + 领域数据库交叉检索）。纯开源，自用驱动，专注 Deep Research + 快速搜索。TypeScript（Hono + Drizzle + SQLite + LanceDB），运行时 Node.js（tsx），包管理器 **yarn**。

### 产品定位

**核心能力：** (1) 发现未知文献——跨库检索、全文获取、质量筛选 (2) 检索已有文献——段落级语义检索、证据溯源 (3) 跨源证据交叉验证——论文 + 临床试验 + 监管数据（FDA/ClinicalTrials.gov/PubChem/ChEMBL）

**快搜 vs DR：** 快搜帮用户找到信息（证据列表 + 简短回答）；DR 帮用户理解一个领域（叙事综述，识别争论、裁决矛盾、加权证据）。DR 的价值不是"替你写综述"，而是"替你读文献"：用户拿到地图后去做只有自己能做的事（跨领域推论、精读关键论文、形成研究想法）。对标高年级博士生两周做的 journal club，不是 Nature Reviews 专家综述。

**运营模式：** 核心代码 100% 开源；高级全文 Provider + 期刊数据闭源（法律隔离 + 维护成本）；SiliconFlow 为默认一键 provider；0 用户阶段不做商业化。（`docs/research/2026-04-10-commercial-model-revision.md`）

**差异化壁垒：** PDF 提取质量（`@citemine/docext`）/ 跨源关联 / 检索引擎质量（entity-aware FTS + RRF + Reranker）/ 高级 Provider + 策展期刊数据。

**设计原则：** 事实声明可溯源到原文段落（领域常识与分析性综合不要求引用）；论文是存储介质，不做单篇阅读；用户要可控性（语言、深度、范围、LLM），不是黑盒；检索基础设施模块化，为 AI 科研写作助手留接口；设计决策由领域痛点驱动，不由技术可行性驱动。

**不做：** AI 单篇阅读 / 论文 Feed / 学者画像 / 引用可视化 / 不参考 Python 旧实现

**DR 写作质量基线：** 与优秀人类综述对比，参考 `docs/research/refs/` 内 4 篇高被引综述。**用户画像：** 自己（药学本硕，主力测试者）→ 实验室同学 → 开源社区。

### 核心文档

- 代码 Wiki：`docs/code-wiki.md`（各模块行数、进程模型、主要流程、改什么去哪找）
- 第一原则全文：`docs/first-principles.md`；架构教训全文：`docs/architecture-lessons.md`
- 已完成计划归档：`docs/plans/completed-archive.md`；调研索引：`docs/research/INDEX.md`；API 端点：`docs/api-endpoints.md`
- 实施总计划与初始设计：`docs/plans/2026-03-13-implementation-plan.md`、`docs/plans/2026-03-12-initial-design-document.md`
- 最近 handoff：`docs/plans/2026-10-24-dr-fix-tracker.md`（DR 修复追踪）、`docs/research/2026-10-25-frontend-competitor-ui-review.md`（前端改版与复查）
- DR 评估与信息架构：`docs/plans/2026-04-27-dr-evaluation-report.md`、`docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`；Provenance：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

## 计划状态追踪

> 核心引擎、前端 MVP、SEA 单 exe 打包已完成；10 月两批明细见归档。维护规则：做完的移入 `docs/plans/completed-archive.md`；取消的标注原因；每条「进行中」只留文档指针、一句现状和剩余待做，数字与过程写进被引用的文档。

### 当前决策（2026-10-26）

开放方向（先后未重排；第 6 条是用户 10-25 定的下一次要做的）：

1. **课题反馈学习** — 方向已确认（10-20），从 F0 交互与标签起步。`docs/plans/2026-10-20-feedback-learning-roadmap.md`
2. **查询理解后续验收** — `docs/plans/2026-10-21-query-understanding-followup.md`
3. **前端缺失页面** — 阅读页（PDF viewer + HTML fallback）、独立聊天页
4. **领域数据库 Phase 3** — 快搜接领域工具 + 独立证据卡
5. **开源准备** — `package.json` 去 `private` / 改名 / 加 `bin`（AGPL-3.0 已加）
6. **Zotero 前端入口** — 后端已就绪；论文库「从 Zotero 导入」、导出到 Zotero、同步、连接状态。范围见 `docs/plans/2026-10-23-zotero-integration-followup.md`「下一步」第 4 条

### 进行中

- **前端** — `docs/plans/2026-06-04-frontend-fix-session-handoff.md`、`docs/research/2026-10-25-frontend-competitor-ui-review.md`。后端改动需重新构建并重启 `dist/citemine.js` 才生效。待做：DR 时间线分组的两处后端修复待真实 DR 运行核对（复查文档 §5.4）/ 阅读页 / chip hover 浮卡 / 目录 scroll spy / 首证据受 planner 3 s + 检索 5 s 限制（只能换更快的 planner 模型）/ 段落前缀标题与论文当前标题不一致时（如 STEP 4）拆不掉「标题:」前缀，原因未查 / 设置各分区只做过文本级检查。**待用户决定**：存量 166 条运行补标题（`scripts/name-queries.ts`）；缺作者、期刊的存量（bnct3 / bnct4 批量导入与 10-23 前本地上传）回填；10-26 前结束的 96 条 DR 运行补 `duration` / `completed_at` / `cost`（可按 `dr_events` 时间与各 agent 费用算）
- **前端聊天 + 追问** — `docs/plans/2026-10-25-follow-up-questions.md`、`docs/plans/2026-10-26-answer-copy-and-export.md`。剩余：独立聊天页、DR 追问接数据库工具（等证据卡）、复制粘贴矩阵待用户确认；库内 12 篇标题存的是转义 HTML（来自 PubMed / Crossref），应在入库时解码并回填
- **领域数据库** — 设计 `docs/plans/2026-07-20-domain-database-integration-design.md`，扩展 `docs/plans/2026-10-19-domain-expansion-implementation.md`、`docs/plans/2026-10-20-regional-regulatory-databases.md`。Phase 0–2 已经 E2E 验证，扩展源未跑 LLM DR 测试。下一步 Phase 3
- **检索质量** — `docs/reports/2026-10-17-retrieval-quality-decision.md`、`docs/reports/2026-10-18-text-model-daily-deployment.md`。日常用 Qwen3-Embedding-8B 文本模型；"直接相关率 > 80% 且保留来源多样性"未达成。下一步见报告 §当前瓶颈
- **查询理解** — `docs/plans/2026-10-21-query-understanding-followup.md`。三轮已验收（`scripts/test-search-pipeline.ts` 22/24）。剩余：冻结问题集与留出题、条件逐项证据核对、"转述 ≠ 独立重复"、黑盒发现的元数据 / 提取问题
- **本地 PDF 提取质量** — `docs/reports/2026-10-22-pdf-glyph-repair.md`、`docs/reports/2026-10-22-local-extraction-jats-eval.md`、`docs/reports/2026-10-23-bnct-reextraction.md`。**待用户决定**：其余 468 篇 pdf_ocr 是否用 `scripts/reextract-works.ts` 重做（10-25 跨列修复也要重提取才生效）。剩余见报告「下一步」：长尾字形、表头混入标题 / 横排表、引文块后段落错位；单元格换行拆行搁置（教训 #70）
- **本地提取速度（CoreML）** — `docs/reports/2026-10-22-coreml-layout-performance.md`。剩余：启动 5 → 12 s（`ModelCacheDirectory` 可缓存）、Linux 未实测、空闲释放会话 / 内存紧张回退 CPU 待评估
- **结构化全文提取（html_api，占库 71%）** — `docs/reports/2026-10-23-fulltext-path-audit.md`、`docs/reports/2026-10-24-tables-captions-notes-audit.md`。决定：图片不提取不保存，图注表注必须进索引（10-23）；保留原获取顺序与降级，只改各来源本身（10-24）。待做见报告末「下一步」：存量重处理其余批次（Springer 257、PMC 107、Elsevier 约 351，Elsevier 存量也缺 10-24 补上的正文；PMC 网页约 157 篇待用户决定）、CMAJ 未实测、上下标空格、旧 Springer 页面许可声明入库。`2026-10-18-fulltext-channel-audit.md` 的 `requirePdfText=true` 一段已过期
- **浏览器连接器** — `docs/plans/2026-04-24-browser-download-design.md`、`docs/plans/2026-10-20-connector-html-first.md`。0.4.1 已完成；剩余：Elsevier / T&F 之外的出版商按需扩
- **Online 快搜速度** — `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5。全源 p50 88 s，剩余瓶颈不在代码
- **DR 实测复盘与改进** — 复盘 `docs/research/2026-10-24-dr-semaglutide-run-review-and-next-steps.md`、文风 `docs/research/2026-10-24-dr-writing-quality-vs-human-reviews.md`、**追踪 `docs/plans/2026-10-24-dr-fix-tracker.md`**。用户 10-24 定：评价金标准是优秀人类综述；可用性披露归一章；少用代码限制、语义交给 Reviewer。剩余见追踪表
- **DR 引用广度** — `docs/research/2026-10-24-dr-citation-breadth-review.md`。剩余：C 等完整 E2E；数值图待 Phase 2
- **DR 写作上下文** — `docs/plans/2026-05-07-writer-context-bloat-analysis.md`。待优化：context 膨胀（topK 降级 / 摘要模式）
- **DR 信息架构** — `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`。残余：篇幅超 editorial ceiling、少量 table / prose replay
- **DR 成本** — 按角色配模型已就位（`llmRoleAssignments`），planner 已配快模型；剩余：其余角色配便宜模型
- **Handoff Notes / HTML 内容展示** — `docs/plans/2026-05-07-handoff-notes-as-research-artifact.md`、`docs/plans/2026-05-06-html-content-display-notes.md`。随 DR 页与阅读页做
- **库作为标签** — `docs/plans/2026-10-25-library-tags-ui.md`。**第二步待拍板**：DR 打运行标签而非建库、允许无库论文（先改孤儿清理）、`queries.library_id` 允许为空
- **Zotero** — `docs/plans/2026-10-23-zotero-integration-followup.md`。写入暂只用 Debug Bridge 3.0.1。剩余：前端入口（当前决策 6）、无 PDF 条目仅元数据入库（与摘要入库方案 B 一起定）、MCP `import_from_zotero`
- **7 月后提交审查后续** — `docs/plans/2026-10-22-post-july-review-followups.md`。待做：入库门槛方案 C + 摘要入库方案 B；MCP `search_library` 是否保留重排；旧向量库重建前入库回滚（用户决定暂不处理）
- **代码审计** — `docs/research/2026-05-29-comprehensive-code-audit.md`（剩结构性项：超 600 行文件、Registry 层级、daemonFetch 泛型）；`docs/research/2026-10-21-post-july-commit-review.md`
- **课题反馈学习** — `docs/plans/2026-10-20-feedback-learning-roadmap.md`、`docs/research/2026-10-20-feedback-learning-asreview.md`。F0 交互与标签 → F1 学习原型 → F2 课题队列；约束：零 Python 依赖 + SEA 分发
- **分发** — SEA 单 exe 三平台 + CI 已完成（`docs/research/2026-04-01-single-executable-packaging.md`），剩余见当前决策 5；Docker 兜底 + 后端托管前端待前端成熟（`docs/plans/2026-04-24-deployment-forms-and-defaults.md`）；检索与文本处理 native 迁移待评估（`docs/research/2026-04-24-code-protection-and-distribution-strategy.md`）
- **商业模式** — `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md`。开源 + BYOK + 学术服务订阅；条件：前端完成 + 前 10 用户反馈
- **遥测与日志** — `docs/plans/2026-06-30-backlog-design-notes.md`。遥测先收集、后加 opt-out；log / trace 取舍与 attrs taxonomy 待统一

### 持续

| 计划 | 文档 | 节奏 |
| --- | --- | --- |
| 社媒痛点调研 | `docs/research/2026-04-14-social-media-pain-point-research.md` | 每次功能上线前一轮；下一轮：前端上线前 |
| 竞品复查 | `docs/research/2026-10-20-competitor-recheck.md` | 最近一轮 10-20，配合调研纪律的已调研清单 |

### 搁置

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| 中文注册 / 监管源（ChiCTR / NMPA / CDE） | `docs/plans/2026-10-20-regional-regulatory-databases.md` | 10-20 实测无可用官方查询路径（405 / 412 / JS 挑战）；不注册空 provider，不用 CT.gov China 记录冒充 |
| Cloud-First / Go-to-Market | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`、`docs/plans/2026-03-30-go-to-market-strategy.md` | 04-10 修正：技术架构与多渠道分发仍有参考价值，摩擦漏斗与数据飞轮废弃 |
| Provider 插件化 | `docs/research/2026-04-01-provider-plugin-architecture.md` | 不做 Open Core；高级 provider 独立包，核心单仓库开源 |
| Phase 7 OHR-Bench 评测 | `docs/plans/phase-7-ohr-bench.md` | 召回已够用，需量化改进时再启动 |
| Electron 打包 | `docs/plans/2026-03-14-electron-architecture.md` | 桌面分发延后，见单文件打包调研 |
| API 文档 | `docs/plans/2026-03-14-api-documentation.md` | 前端开发前再写 |
| 期刊推荐 | `docs/plans/2026-03-24-journal-recommendation.md` | 数据已就绪，自用功能，优先级低 |
| Query Routing + Library Analysis | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据；Library Analysis 等前端上线后评估 |
| 存量 chunk 清洗 | `docs/plans/2026-05-06-chunk-cleanup-design.md` | DB 已重建；惰性重投影机制有长期价值，阅读页后继续 |
| 跨查询污染 | — | 同库旧查询论文被新查询召回；待评估 per-query 隔离 / 自动清理 / rerank 阈值 |
| Provenance funnel `citedInAnswer` | — | 剩 A5（解析 LLM 引用标记），可观测性增强 |
| MuPDF stderr 噪声 / Watermark v2 / CLI `dr status` | — | P3–P4，不紧迫 |
| DR evaluator 阈值 | `docs/research/2026-05-12-dr-quality-regression-investigation.md` | 质量回归两轮修复后唯一未修项，不紧迫 |
| DR 方法透明度（Run Manifest 等） | `docs/research/2026-10-24-dr-semaglutide-run-review-and-next-steps.md` §7 | 暂缓，先比较候选方案 |

### 放弃

> 明确不做，记录原因避免重新考虑。

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| Elasticsearch 检索后端 | `docs/plans/2026-10-20-elasticsearch-retirement.md` | 10-20 用户确认：精确率与原后端持平，延迟 +51%/+57%，另加独立服务与同步；代码已删 |
| Patchright 内置浏览器渲染回退 | `docs/plans/2026-10-20-browser-fallback-retirement.md` | 10-20 退役：慢且绕过 Connector；`browserFallback` / `capsolverApiKey` 是被忽略的旧字段 |
| Benchmark 评测（LitQA2 等） | `docs/research/2026-03-29-academic-agent-benchmark-survey.md` | 类目错配（单问单答 vs 多段叙事 + 溯源）；改用自用信号 + 盲评 + 固定回归集 |
| Google Scholar / 浏览器搜索与下载 | `docs/research/2026-04-15-google-scholar-investigation.md` | 10-23 代码已删：自动化不可靠且与现有源重叠；patchright / playwright 移出依赖 |
| `serve --config` 支持 .env | — | dev-only，自己转 JSON 即可 |

## 架构约束

### 技术栈

- 运行时 Node.js（tsx），**不使用 Bun**；包管理器 **yarn**
- 存储：SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis / Postgres / 消息队列 / Elasticsearch**
- ML：Embedding（默认 Qwen3-VL-Embedding-8B，日常用 Qwen3-Embedding-8B 文本模型）+ Reranker（Qwen3-Reranker-8B）+ LLM，都走 API（SiliconFlow 默认，本地 vLLM 可选）
- 本地 OCR：`@citemine/docext`（C++ native addon：MuPDF + ORT 版面检测 + NCNN 表格）
- 图片 embedding：`provider.supportsVisual` 自动检测，纯文本模型只 embed 图注。图片存 `data/media/`；结构化全文路径不提取、不保存图片（10-23），图注表注以文本入索引

### 本地 OCR 管线（`@citemine/docext` npm 包）

```
PDF → MuPDF（渲染 / 结构化文字 / 嵌入图片）
    → PP-DocLayoutV3（ORT：DML / CoreML ML Program / CPU，25 类版面）
    → TATR（NCNN：Vulkan / Metal / CPU，表格结构）+ MuPDF 文字匹配 → Markdown 表格
    → PostProcessor → ParaSplit → TextAssembler → ContentRegion[]
```

包在 `packages/docext/`，GitHub Actions 四平台预编译；模型在 `resources/models/`（Git LFS）。有 GPU 用 GPU，否则 CPU，`CITEMINE_FORCE_CPU=1` 强制 CPU。macOS arm64 / Linux 用 ORT 1.31，Windows / Intel Mac 留在 1.22（`docs/reports/2026-10-22-coreml-layout-performance.md`）。

### Library 数据模型（Tag 模型）

**论文全局唯一，Library 是标签**（Zotero collectionItems 模型）：`works` 一篇一行，`library_works` 多对多，证据对象、检索视图、LanceDB 向量各一份（向量无 libraryId）。

- 加入库 = 插 junction 行；移出 = 删 junction 行；删库 = 删 junction 行 + 启动时清孤儿 works
- 快搜按用户选的范围过滤（全部或某库），DR 搜全库；`queries.library_scope` 记录是否全库，全库时 `library_id` 是在线论文的入库目标
- `libraries.origin`：`user` / `deep_research`。界面没有全局「当前库」（10-25），守护进程的当前库只剩 CLI / MCP 在用；第二步见 `docs/plans/2026-10-25-library-tags-ui.md`
- LanceDB ANN 用 workId BTree 标量索引预过滤；启动时 `table.optimize()` 回收版本碎片

### 检索管线

```
问题 → Planner（核心实体 + 跨语言改写）→ FTS(AND/OR + entity-only) + ANN → RRF → 正文质量过滤 / 对象去重 → Reranker 全候选打分 → 每篇最多两段（快搜）→ Evidence → 流式回答
```

### 依赖方向

```
@citemine/docext (npm) ← Lib/ ← Providers/ ← Services/ ← Routes/
```

严禁反向。Native addon 只经 `Providers/OCR/LocalExtractor.ts` 引用。所有 provider 经 `Lib/ProviderRegistry.ts` 注册，禁止 switch/case dispatch（例外：LLM / Embedding / Reranker 三个 factory 按类型穷举，未知类型 throw）；禁止动态 import（例外：`Lib/Logger.ts` 懒加载 pino-roll、`HtmlContentExtractor.ts` 懒加载 defuddle）。

### 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，经 `Services/*/Repository.ts`
- SSE / 计时 / abort 经 `Lib/Pipeline/PipelineContext.ts` 集中管理
- download + OCR + embed 管线只在 `IngestionPipeline.ts`，不在别处重建

### LLM / Embedding / Reranker 配置

Provider 模式（Cherry Studio 风格）：一个 Provider = 连接配置 + 内嵌 models[]；Embedding / Reranker 自包含。

| 层 | 位置 | 内容 | 何时读取 |
| --- | --- | --- | --- |
| 空模板 | `src/Lib/DefaultSettings.ts` | schema 完整、credentials 全空 | 仅 seed / `settings reset` |
| 运行时数据 | DB `settings` 表 | 用户实际配置（含 credentials） | 每次 `getSettings()` |
| 用户预设 | `${DATA_DIR}/presets/<name>.json` | 完整快照（含 credentials），不进 Git | `preset apply` / `preset save` |
| Bundle 资源 | `resources/model_capabilities.json` | OpenRouter 模型能力快照（只读） | ModelCapabilities fallback |

- 所有组件经 `getSettings()` 读运行参数；运行时代码禁止直接读 JSON 文件（例外：`ModelCapabilities.ts` 的 cache → bundle、用户主动的 `preset apply --file`）
- 模型能力：`${DATA_DIR}/model_capabilities.json` cache → bundle，都不可读时为空并 warn；启动时后台刷新
- **思考模式按角色默认**（10-25，教训 #73）：条目未设 `thinking` 时快搜三角色关、DR 四角色开；条目三态「开启 / 关闭 / 不配置」，前两者对 OpenAI 兼容端点直接发 `thinking: {type}`。回答阶段空流抛 `ProviderError`（附 finish_reason）
- **`CITEMINE_API_KEY` 是 SiliconFlow 一键配置**，守护进程启动时据此填好 LLM / Embedding / Reranker（`src/Server.ts`）。**不是 HTTP 鉴权 token，不要用于路由鉴权**

### API 设计原则

- **两个动词**：读取用 GET，资源标识放路径（`/:id`、`/:id/stream`）；一切写入和动作用 POST + body（`/:id/cancel`、`{ action: "list" }`），不用 PUT / PATCH / DELETE
- 前端全权负责编辑：GET 完整对象 → 编辑 → POST 完整对象覆盖
- Zod 验证一切：`zValidator("json", schema)`，handler 里零 `as`
- 长任务经 `Lib/Pipeline/TaskRegistry.ts` 运行，SSE 只是观察者，断开不取消；`cancelTask(taskId)` 是唯一取消方式

端点列表见 `docs/api-endpoints.md`。

### 性能 SLO

首条证据 < 5 s（p95），Local 完成 ≤ 30 s，Online 完成 ≤ 60 s，证据展示不被回答生成阻塞。

| 模式 | 当前实测 | SLO | 瓶颈 |
| --- | --- | --- | --- |
| Local 快搜 | 9.1 s（p50） | ≤ 30 s | planning 4.5 s + reranking 3.1 s |
| Online 快搜 | 88.3 s（p50） | ≤ 60 s | 全文 API 超时 + Sci-Hub 延迟 |
| 本地 PDF 提取 | GPU 2.7 s / CPU 7.4 s（11 页）；CoreML ~3 s（12 页） | — | 版面检测：DML 39 / CPU 575 / CoreML 179–213 ms/页；CoreML 进程首篇预热 16 s |
| Deep Research | 40 min（10-26 BNCT 完整运行） | 未定义 | 调查与评估约 24 min + 写作与审稿约 16 min |

### Electron 运行时约束

SSE 用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`；`@hono/node-server >= 1.19.10`；`better-sqlite3` 需 `@electron/rebuild`；`.node` 文件 `asarUnpack`；绑定 `127.0.0.1`，`requestSingleInstanceLock()`，`contextIsolation: true`。

## 编码原则

### 类型安全：Zod 是唯一类型来源

- `strict: true`，禁止 `any` / `as any` / `@ts-ignore`；ESLint `@typescript-eslint/no-explicit-any: error`
- 定义 Zod schema → `export type T = z.infer<typeof schema>` → 函数签名用 `T`
- 外部数据入口（JSON.parse / DB / 文件）`schema.parse(data)` 验证一次；对象合并先 spread 再 parse
- Route：`zValidator("json", importedSchema)` + `c.req.valid("json")`，handler 里零 `as`、零手动校验
- LLM 输出：`jsonrepair` → `JSON.parse` → lenient schema（全 `.optional()` + `.passthrough()`）→ 业务 schema

**禁止模式（发现必须修正）：** `Record<string, unknown>` 代替真实类型 / `as unknown as T` / 手写 interface 重复 Zod schema / `JSON.parse(...) as T` / 手动 null 检查代替 schema 约束 / Route 文件内重新定义 schema（应引用 `Types/`）/ `as Record<string, unknown>` 绕过窄化 / 手动拼装对象不过 Zod parse

### 错误处理

- 两种合法方式：throw（不可恢复）或 `Result<T>`（预期失败、provider 降级）
- 禁止 `catch { return defaultValue }` 和空 `catch {}`；唯一例外是顶层 HTTP handler 返回 error response
- 业务降级允许（Provider 级联、ANN → FTS-only 等有明确优先级的备选），每次降级必须 warn 记录原因
- Fail fast：缺凭证加载时 disable + warn；参数非法入口 Zod 拒绝；依赖不可用 preflight 报错
- 外部 API 用 `withRetry` 指数退避，耗尽后 throw 或 `Result.fail`

### 文件与结构

- 单文件不超过 600 行，单一职责
- 无状态逻辑用纯函数；只有管理状态 / 生命周期才用 class
- 纯函数（无 I/O、无状态）属于 `Lib/`，不住在编排层 Service 文件中
- 用 path alias（`@/`），禁止跨目录 `../../`

### 不过度工程

不写当前不需要的抽象，不为假设的未来预留扩展点，不加 feature flag，不加 backward-compat shim。改动 surgical，复用优先。

### 验证策略

- **不做 TDD，后端不写单元测试**，以端到端实际效果为准；类型安全（strict TS + Zod + Drizzle）承担正确性保障
- **MCP 工具黑盒测试**：每批后端改完，在不含 CiteMine 代码的项目里让 agent 只凭工具名、描述和参数 schema 完成真实文献任务（搜索 → 入库 → 写作），收集原始反馈逐条追根因。它不脑补正确用法、返回空就报告，能暴露前提漂移（`docs/research/2026-05-11-mcp-tool-feedback-investigation.md`）
- **故意用较弱的模型跑测试**（Sonnet / Haiku）：强模型会替工具脑补 workaround、掩盖 bug

## 架构演进教训（精简版）

> 每条一句规则；73 条全文与案例见 `docs/architecture-lessons.md`。#1–#9、#15–#17、#19–#26、#29–#33、#37 的核心规则已蒸馏入第一原则，这里只列第一原则未覆盖的执行规则。

### DB 规范（#10–#14）

- 子表外键必须 `ON DELETE CASCADE`，Schema.ts 与 Seed.ts 同步
- Drizzle 查询用 `.select({ col })` 列投影（例外：单行 `.get()` 或 ≤8 列小表）
- WHERE + ORDER BY + JOIN 的列组合必须有复合索引
- 批量 INSERT/UPDATE：`BATCH = Math.floor(900 / 列数)`，尊重 SQLite 999 参数上限

### Agent / Prompt（#21 #28 #34–#36 #38–#40 #50–#55 #69 #72）

- prompt 示例 ID / 工具名与代码常量同步，改后 grep 全部 prompt 文件；ID 格式全链路一致（生成 → 存储 → 展示 → 引用 → 匹配）
- Agent 流程匹配其自然行为，多阶段用 tool call 做边界，不靠 harness 追加指令
- 工具隔离双防御：prompt 按角色分拆 + `executeTool` 检查 `allowedTools`
- LLM 输出 schema 非核心字段全 optional + transform；`.default()` 只用于输入 schema，数据 schema 必须 required
- **#50 不修改历史消息**：prefix cache 是精确前缀匹配，需要更新的状态 append 到末尾
- **#51 事件 / 变量命名匹配实际语义**：命名骗人比没有注释更危险
- **#52 LLM 之间传 free-text**，只有代码要做分支决策时才结构化
- **#53 Agent loop 的正文输出要有显式步骤**，不依赖最后一步碰巧输出
- **#54 前缀缓存优先级**：不改历史 > 静态前置、动态后置 > 减小单步工具结果 > 工具定义顺序稳定
- **#55 不在当前步骤的 prompt 里提后续步骤**；"Do not do X" 反而强化 X
- **#69 输入里的格式样本会被复制**：prompt 禁令 + 结构化标记切割 + 输出端 strip 三层防御
- **#72 共享前缀的并行 agent 错开起跑**，共享块排在私有内容之前，多轮累积只在尾部追加

### 截断 / Context（#18 #27 #41–#43）

- Context：append-only 到阈值后一次性 LLM compaction，不做渐进压缩
- 用户 / LLM 消费的内容不 `.slice()`，只有硬性技术约束才截断；给 LLM 的已有内容优先全量，不手写摘要
- 多信号融合管线中间步骤只评分不淘汰，最终截断在所有信号合并后执行一次

### 检索与性能（#44–#48）

- 归一化公式代入实际数据 min/max 验证；检索质量靠固定查询集 E2E 回归，不只靠组件验证
- 优化前先 `--trace` 量化每步；遇到反爬 / 限流先换路径，不搞对抗；并发 / 超时等配置值要有实测支撑

### 接口与数据契约（#56–#61）

- **#56** 同一类型的所有构造路径都填满下游依赖的字段：grep 每个构造点，硬编码 `[]` / `""` = 隐性数据丢失
- **#57** 所有走 agent loop 的角色都发同样的生命周期事件（如 `dr_agent_done`）
- **#58** Pass-through 层用 spread 传引用，不手拼字段子集（有意过滤要注释原因）
- **#59** 函数自己验证前提，不信任调用者约定：只看签名的新调用者能传出违约值，函数内就必须防御
- **#60** 检索单元是可独立消费的证据；超大对象按边界切分并复制上下文（表头、节标题）
- **#61** 模块顶层只做纯声明，依赖运行时状态的操作（prepared statement 等）惰性初始化

### 逆向工程（#62–#68）

- **开始任何逆向 / 调试前，先读** `docs/research/2026-04-27-s2-internal-api-reverse-engineering.md` §5.3 和 `docs/research/2026-05-17-browser-extension-elsevier-handoff.md` §10（#67）
- 有参考实现就先逐行复现跑通，再理解、再改进；有源码就读源码，不猜行为（#62 #63）
- 复刻前先画出参考实现的完整链路（#65）；错误码含义靠对照实验确认（#64）
- 与已知成功的实现做单变量对比，找最小差异集；相关不是因果（#68）；用户看到的真实行为优先于推理（#66）

### 验证与运行时（#70 #71 #73）

- **#70** 歧义信号上的规则只能交换误差：修前找反例，事先定通过线，连续两版不过线就停，回到起点换信号
- **#71** 加速后端先看节点覆盖率与分区数，再看毫秒；换精度的后端与 CPU 逐框比对
- **#73** 流式调用必须看 `finish_reason`，空正文不是成功；排查用同一提示词直接重放 API

## 编辑纪律

- **禁止"后续实现"**：发现缺口 < 10 分钟能修就立刻修；否则立刻写入本文件计划追踪或 `docs/plans/`。代码 TODO 必须有对应追踪条目
- 编辑任何文件前先完整读取；单次修改控制在 50 行以内；不改请求范围之外的代码
- 编辑后立即清理未使用的 import、变量、死代码；不留注释墓碑（`// removed`、`// deprecated`）

## Git 安全纪律

本项目在 Windows 大小写不敏感文件系统上做过文件名大小写 rename，`git stash` / `git checkout -- <旧路径>` 会覆盖未提交的工作且难以恢复。

1. 一批修改通过 tsc / lint 后立即提交，不攒多批未提交改动
2. 禁止在有未提交更改时执行 `git stash`
3. 对比历史版本用 `git diff` 或 `git show <ref>:<path>`，不操作工作区
4. 禁止 `git checkout`，用 `git switch`（切分支）/ `git restore`（恢复文件）
5. 禁止对旧路径执行任何写操作（大小写不敏感 FS 上旧路径 = 新文件）
6. 破坏性命令黑名单：`git reset --hard`、`git clean -f`、`git rm --cached`（大小写冲突路径）
7. git 命令出错后禁止连锁操作，立即用只读命令（`git status`、`git log`）分析状态
8. 恢复用 `git reflog` / `git fsck --unreachable` 查找对象，`git show <hash>:<path>` 只读提取
9. 原子提交，每个 commit 只包含一个逻辑主题
10. **绝对禁止提交 .gitignore 中的文件，包括 `git add -f`**。被 ignore 说明不该提交：检查路径或修改 `.gitignore`，不强制添加

## 文档纪律

- 架构决策写入 `docs/plans/`，调研报告写入 `docs/research/`，不留在聊天记录里
- 每个决策文档包含 why + how + 当前状态 + 下一步
- 用户的中途修正也要持久化到文件

## 调研纪律

- **先查已调研清单**：`docs/research/INDEX.md` 末尾（90+ 项目），避免重复调研
- **代码和领域知识分开打分**：评估开源项目时 (1) 代码 / 架构参考价值 (2) prompt / skill 中沉淀的领域知识各自独立；Skill-only 项目代码价值为零，但可能有学术方法论、数据库查询技巧、证据评估框架、写作规范
- **蒸馏的知识按消费者归档**（Writer prompt / Evaluator 框架 / Researcher 策略 / Domain DB 参考），不按来源项目；去重后保留最完整版本
- **区分 prompt 该管的和代码该管的**（第一原则 #12）：二值不变量 → 代码；质量判断 → prompt；搜索策略 / fallback 链 → 工具逻辑
