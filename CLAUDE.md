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

**8. 取消信号端到端穿透** — `withRetry` 传 `shouldRetry` 排除 `AbortError`；`Promise.allSettled` 后 re-throw `AbortError`；并发 quota 先 `count++` 预约再 await，失败归还；有排序时名额按排名给（#76）。新签名检查：调用者有 signal？被调用者接受？中间层透传？（#23–#26）

**9. 缓存 / 聚合的 key 包含所有区分维度** — 逐个入参问"它变了缓存还有效吗"，不确定就加进 key；存聚合代表时同时存选择依据，比较时用存的依据。（#20 #22）

**10. 搬迁代码是修旧债的最佳时机** — 搬函数时逐个过一遍编码规则，不原样复制。（#7）

**11. 用对的工具做对的事** — 排序、打分、匹配用 reranker / embedding，LLM 只做推理与生成；prompt 示例 ID 由代码常量生成。（#19 #21）

**12. 代码管不变量，prompt 管质量** — 二值违规（格式、资源上限、空数据、工具权限）由代码强制；需要语义判断的（文风、证据充分性、领域解读、矛盾综合）由 prompt 引导，代码可兜底。组件间用结构化通道传数据，不从文本输出正则反解析。（#35 #37 #38）

**13. 外部数据先全收，再按需用** — normalize 时丢字段 = 下游每次多一次网络往返；结构化数据用标准库解析（XML 用 `fast-xml-parser`，JSON 用 Zod），不手写正则；NormalizedPaper 用 optional 并集。（#30–#32）

**14. 看到连锁修补就追溯第一个决策** — 一串"功能"都在修上一个的副作用 = 地基错了。诊断：去掉第一个决策，后面的是否都不必存在？

**15. 在约束框内评估，不在真空中比较** — 先画约束框（成本、延迟、依赖、用户硬件、部署形态），框内帕累托最优才是答案；违反一条硬约束的 SOTA 等于零。（`docs/research/2026-03-25-pdf-extraction-benchmark.md`）

**16. 积累领域知识，不积累工具知识** — 问"换掉这个工具，踩过的坑还有价值吗"，优先选让人学到可迁移领域知识的方案。

**17. 能用用户已有条件就优先用，默认值按"谁付代价"定** — 用户的订阅、浏览器会话、API key、本地算力优先于系统侧兜底；本地版有封号 / 封 IP 风险时 opt-in + 安全路径兜底，云端版用户条件优先。（`docs/plans/2026-04-24-browser-download-design.md` §3.8）

**18. 能力矩阵判断法** — 引入新依赖 / provider / 模式前画"已有方案 × 场景"矩阵，候选独占至少一格才有理由存在，否则是造轮子。（`docs/research/2026-04-25-anti-detect-browser-evaluation.md` §6）

**19. 伪需求三问** — 独占的格子里需求得真实：所谓问题是不是正常状态被贴了贬义标签？方案是否比问题更重？资深从业者会觉得这是问题吗？（同上 §5–6）

**20. 前提漂移检测** — 改变一个前提（如"只搜本库"→"搜全库"）时，立刻 grep 所有依赖旧前提的代码和文档逐条核对；关键前提变更在提交里列出"受影响的下游假设"。局部正确不能组合出全局正确。（`docs/research/2026-05-15-premise-drift-cross-domain-case-study.md`）

## 项目概况

**CiteMine** — 药学/生医研究者的跨源证据检索引擎（论文 + 领域数据库交叉检索）。自用驱动，是否开源未定（见「待你决定」），专注 Deep Research + 快速搜索。TypeScript（Hono + Drizzle + SQLite + LanceDB），运行时 Node.js（tsx），包管理器 **yarn**。

### 产品定位

**核心能力：** (1) 发现未知文献——跨库检索、全文获取、质量筛选 (2) 检索已有文献——段落级语义检索、证据溯源 (3) 跨源证据交叉验证——论文 + 临床试验 + 监管数据（FDA/ClinicalTrials.gov/PubChem/ChEMBL）

**快搜 vs DR：** 快搜帮用户找到信息（证据列表 + 简短回答）；DR 帮用户理解一个领域（叙事综述，识别争论、裁决矛盾、加权证据）。DR 的价值不是"替你写综述"，而是"替你读文献"：用户拿到地图后去做只有自己能做的事（跨领域推论、精读关键论文、形成研究想法）。对标高年级博士生两周做的 journal club，不是 Nature Reviews 专家综述。

**运营模式：** 是否开源未定（见「待你决定」）；期刊数据闭源；SiliconFlow 为默认一键 provider；0 用户阶段不做商业化（`docs/research/2026-04-10-commercial-model-revision.md`）。

**差异化壁垒：** PDF 提取质量（`@citemine/docext`）/ 跨源关联 / 检索引擎质量（entity-aware FTS + RRF + Reranker）/ 高级 Provider + 策展期刊数据。

**设计原则：** 事实声明可溯源到原文段落（领域常识与分析性综合不要求引用）；论文是存储介质，不做单篇阅读；用户要可控性（语言、深度、范围、LLM），不是黑盒；检索基础设施模块化，为 AI 科研写作助手留接口；设计决策由领域痛点驱动，不由技术可行性驱动。

**不做：** AI 单篇阅读 / 论文 Feed / 学者画像 / 引用可视化 / 不参考 Python 旧实现

**DR 写作质量基线：** 与优秀人类综述对比，参考 `docs/research/refs/` 内 4 篇高被引综述。**用户画像：** 自己（药学本硕，主力测试者）→ 实验室同学 → 更广的研究者群体（开源社区或付费用户，视开源决定）。

### 核心文档

- 代码 Wiki：`docs/code-wiki.md`（各模块行数、进程模型、主要流程、改什么去哪找）
- 第一原则全文：`docs/first-principles.md`；架构教训全文：`docs/architecture-lessons.md`
- 已完成计划归档：`docs/plans/completed-archive.md`（按模块索引，含详细历史记录入口）；调研索引：`docs/research/INDEX.md`；API 端点：`docs/api-endpoints.md`
- 实施总计划与初始设计：`docs/plans/2026-03-13-implementation-plan.md`、`docs/plans/2026-03-12-initial-design-document.md`
- DR 评估与信息架构：`docs/plans/2026-04-27-dr-evaluation-report.md`、`docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`；Provenance：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

## 计划状态追踪

> 维护规则：做完的并入 `docs/plans/completed-archive.md` 对应模块（含「主体完成、只剩尾巴的五条」）；搁置的写 `docs/plans/shelved.md`，放弃的写 `docs/plans/abandoned.md`，都写原因。每条「进行中」只留文档指针、一句现状和剩余待做，数字与过程写进被引用的文档。

### 待你决定

- 是否开源（完全开源 / 部分开源：获取层只在服务端 / 闭源），**要在获取层迁移开始前定**，完全开源不需要迁移；DR 放服务端还是本地。见 `docs/plans/2026-10-26-thin-client-server-acquisition.md` §4.8、§6
- 是否把本地 OCR 后处理（`src/Providers/OCR` 约 3,500 行 TS）搬进 docext 原生模块闭源：只在部分开源 / 闭源路线下有意义，且等提取启发式收敛再搬；只搬页级处理，编排留 TS。见同文档 §4.9
- 入库门槛方案 C + 摘要入库方案 B（连同 Zotero 无 PDF 条目仅元数据入库）（`docs/plans/2026-10-22-post-july-review-followups.md`）
- 复制粘贴矩阵：要你把复制的内容在 Word / WPS / 飞书 / Notion / Obsidian / 微信里各粘一次（`docs/plans/2026-10-26-answer-copy-and-export.md`）
- ChatGPT 订阅登录评估（`docs/plans/2026-10-27-chatgpt-sign-in-evaluation.md`，待评估，未排期）

### 进行中

标注「下一步」的是用户已定优先事项，其余未排先后。

- **领域数据库** — `docs/plans/2026-07-20-domain-database-integration-design.md`（扩展：`2026-10-19-domain-expansion-implementation.md`、`2026-10-20-regional-regulatory-databases.md`）。Phase 0–2 与 3a（追问接领域工具）已验收并归档；扩展源未跑 LLM DR 测试；3b（快搜管线接领域）等自用信号再启动；不做论文 / 数据库模式开关。
- **语篇标签的用法与接入** — `docs/plans/2026-11-14-discourse-label-usage.md`（设计与实施记录）、`docs/reports/2026-11-14-discourse-integration-audit.md`（接入代码审计）。用户 11-14 定：先验证再接入；重排校准器、证据卡徽章与色条、DR 的清单注入与强制矩阵表、夹带的 DR 写作规则撤掉（已撤）；改为证据列表筛选、来源抽屉只高亮精确率过线的类、`search_library` 按句子功能筛选。后台打标已按新模型契约重写并接进构建（模型与推理线程在 `Providers/Discourse/`，调度与存储在 `Services/Discourse/`，输入构造在 `Lib/Discourse/`），证据列表筛选与抽屉高亮已做（`frontend/src/Features/Discourse/`）；`search_library` 的 `sentenceFunctions` 筛选已在检索层、HTTP 接口与 MCP 做好；11-14 训练侧交付的模型与库内定阈值的清单 2026-11-14.3 已装入并验收（设计文档 §8.9–§8.11）：输入与推理和训练侧逐句一致，约每秒 55 句（全库约 5 小时、4 核），快搜时后台让出；第一版清单的阈值在库内抽检未过（考卷抽样高估了精确率），改为在库内随机样本上定阈值、另一批验收：空白 / 局限 / 未来工作过线，列表筛选、`search_library` 与抽屉默认点亮都是这三类；背景、目标、方法、结果也过线，作为抽屉开关；“解释”不过线，没有阈值、不出开关；“其他”没验、不显示；只换阈值时用 `scripts/discourse-remask.ts` 重算掩码。11-14 用户定合并并回填：已合进 main，线上库已按 §8.3 改表（备份 `data/backups/app-before-discourse-schema-2026-11-14.db`），2,976 篇 22:58 起回填（守护进程空闲 10 分钟退出时暂停，下次启动续标）。剩余：新入库论文定期抽检局限（跨学科新论文上偏低）、给 DR 代理与追问开放筛选参数（随 E3 和一次 DR 运行）、MCP 黑盒测试。两个实验 11-14 已做：章节沿用未过线（HTML 61%、PDF 73–76%，HTML 的顶层标题在解析时就丢了），改为 HTML 解析时保留标题路径、按路径归属（重测 98.8%），证据卡与抽屉在小节标题前显示所在章节，只对新入库的 HTML 全文，PDF 不做（设计文档 §8.8）；回答里的转述在线上（复核后 4.7%，原始 5.7%），不做。
- **桌面版** — `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`。macOS arm64 的 SEA 与 DMG 已实测；剩余：Windows / Linux 与下载隔离标记的首次安装实测、阶段 3 自动更新。
- **本地轻量级科学语篇分类器与 Research Gaps 挖掘** — `docs/plans/2026-11-12-discourse-classifier-integration.md`（Gemini 的接入设计）、`docs/reports/2026-11-14-discourse-classifier-audit.md`（模型审计：旧模型不可用，训练标签全是正则兜底）、`docs/plans/2026-11-14-discourse-classifier-retrain.md`（重训设计与实施记录 §8）。11-14 重训完成，模型已交付到 `resources/models/discourse/`（在分支 `claude/semantic-classification-audit-7a3a79` 上，未合并）：DeepSeek-V4.1-Flash 单教师标 18 万句，BiomedBERT INT8 逐通道量化；考卷分层多抽了稀有类、高估了线上精确率（教训 #84），阈值改为在库内预测上定、在另一批库内论文上验收：“空白”≥ 0.6、“局限”≥ 0.8、“未来工作”≥ 0.75 时精确率 0.91 / 0.91 / 0.88，三类都过线、都默认高亮，代价是只保留 60–77% 的预测（§8.7）；其余五类同法重定（用户 11-14“交给训练侧”）：背景 ≥ 0.75、目标 ≥ 0.85、方法与结果 ≥ 0 时精确率 0.87 / 0.83 / 0.89 / 0.88 都过线，“解释”在任何切点都过不了线、不给阈值（manifest `2026-11-14.3`，§8.8）。章节归属：新入库的 HTML 论文由接入分支按标题路径给出（顶层正确 98.8%），存量论文与本地 PDF 没有路径、不给（§3.4）。用户 11-14 定的不变：模型只判 9 类句子功能，验收看三类精确率 ≥ 0.80，打标绝不用规则兜底。剩余：“局限”在最新入库的跨学科论文上偏低（接入侧抽检 0.74，19 句），新入库论文要定期抽检；在 x86 上核对量化一致性（Windows / Linux 首次安装实测时跑 `scripts/discourse-accept.py`）；回填跑完后从线上库 `paper_discourse_spans` 抽样复核（11-14 两个分支已合进 main，线上库已改表，2,976 篇 22:58 起按 manifest `2026-11-14.3` 回填，守护进程开着时持续标注）。

### 持续

| 计划         | 文档                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 节奏                                                                                                                                                                                                                                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 社媒痛点调研 | `docs/research/2026-04-14-social-media-pain-point-research.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 每次功能上线前一轮；下一轮：前端上线前                                                                                                                                                                                                                                                                                                                  |
| 竞品复查     | `docs/research/2026-10-20-competitor-recheck.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 最近一轮 10-20，配合调研纪律的已调研清单                                                                                                                                                                                                                                                                                                                |
| DR 写作质量  | `docs/plans/2026-10-24-dr-fix-tracker.md`（开着的项以它为准）、`docs/research/2026-10-24-dr-citation-breadth-review.md` §9.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 每次完整 DR 运行后对照优秀人类综述复查；最近一轮 11-06 BNCT 已复查                                                                                                                                                                                                                                                                                      |
| 全文提取质量 | `docs/reports/2026-10-23-fulltext-path-audit.md`（末节挂着的问题）、`docs/reports/2026-10-24-tables-captions-notes-audit.md`、`docs/reports/2026-10-22-local-extraction-jats-eval.md`、`docs/reports/2026-11-10-table-split-rows-source.md`（表格拆行；遗留两项见文末）、`docs/reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md`（默认表格模型是 PubTables-v2 微调版，11-14 在 600 篇新论文上复核后保留，重训候选与双模型都不采用，见 §十–§十二）；字形修复见 `docs/reports/2026-11-10-glyph-classifier-comparison.md`（字形分类器在 docext 原生层，只对拉丁文字生效；遗留见 §5.9.5，其中 docext 0.5.0 未发布：要推 `docext-v0.5.0` tag、根依赖升到 0.5.0，其他三个平台未编译过）；非证据分类器见 `docs/research/2026-11-10-evidence-classifier-research.md` §9                                                                                                                                                                                                   | 发现问题或抽检时按出版社 / 版式修，只改各来源本身；表格改动在仓库外 `work/layout-eval/fresh600/` 的 600 篇上判定；分类器判错的新出版社样例进训练集后用 `scripts/train-evidence-classifier.ts` 重训                                                                                                                                                      |
| 检索质量     | `docs/plans/2026-11-07-second-stage-evidence-selection.md`（口径、协议、现状、「挂着的事」「重建口径」）、`docs/reports/2026-11-15-retrieval-regression-rebuild.md`（11-15 重建的 42 题回归集：口径、题集来源、第一轮基线）、`docs/reports/2026-11-07-second-stage-replay.md`（11-07 两版，旧口径）、`docs/reports/2026-11-07-simulated-users.md`（15 题模拟用户）。11-15 起测量「回答真正读到的前 30 段」的直接率与直接论文数：开发集 40.8%、困难集 9.6%（同轮前十 54.1% / 26.6%），判读 direct 段精度 79.7%，判定条件 rev b、标签覆盖 95.5%；不设绝对过线（11-15 用户决定）：旧的「≥ 80%」挂在 11-09 已不存在的分母上，回归只做配对比较（`compare` 子命令，协议见计划「配对回归协议」）；11-15 空对照（代码不动重放两遍）实测噪声底：开发集 0.8 pp、困难集 0.2 pp、直接论文数 0.04 篇，更小的差异读作噪声。标签是 Gemini 的 AI 标签（Claude 在 60 段上做过跨判官一致度），未经人工核对；Codex 审阅与处理见 `docs/reports/2026-11-15-retrieval-regression-codex-review.md` | 每次改检索 / 重排 / 判读后跑 `yarn test:retrieval`（重放 → 补标新段 → 打分，题集与标签在 `docs/reports/assets/retrieval-regression/`，脚本 `scripts/retrieval-regression.ts`），同题同标签配对比前后两版；每季度扩非 BNCT、非临床题进冻结集并人工抽检。挂着：人工锚点 40 段未标、key 恢复后用 gpt-6.1 重标一次做跨判官一致度、53 个位次因判官拒引文未标 |

### 搁置

条件满足再重启的事见 `docs/plans/shelved.md`；重启时移回「进行中」。

### 放弃

明确不做，原因见 `docs/plans/abandoned.md`，提议新方向前先查：Elasticsearch 检索后端；Patchright 内置浏览器渲染回退；LitQA2 等 benchmark 评测；Google Scholar / 浏览器搜索与下载；`serve --config` 支持 .env；存量回填与重处理；阅读页（PDF viewer / HTML 渲染）；存量 chunk 清洗；旧向量库重建前入库回滚；跨查询污染专项；Phase 7 OHR-Bench；检索 / 文本处理 native 迁移；引用段落的章节编号与完整标题路径；只列证据后补生成回答；独立聊天页；跨语言论文搜索；Query Routing 与 Library Analysis；课题反馈学习；DR 被打断 agent 的花费计入；中文注册 / 监管源（ChiCTR / NMPA / CDE）；期刊推荐（不在本产品做，可另做独立工具）；共同引用路径按发表年份放宽入选比例。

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
    → TATR（NCNN：Vulkan / Metal / CPU，表格结构；11-11 起默认 PubTables-v2 微调版，表头框按重叠去重）+ MuPDF 文字匹配 → Markdown 表格
    → PostProcessor → ParaSplit → TextAssembler → ContentRegion[]
```

包在 `packages/docext/`，GitHub Actions 四平台预编译；模型在 `resources/models/`（Git LFS）。有 GPU 用 GPU，否则 CPU，`CITEMINE_FORCE_CPU=1` 强制 CPU。macOS arm64 / Linux 用 ORT 1.31，Windows / Intel Mac 留在 1.22（`docs/reports/2026-10-22-coreml-layout-performance.md`）。

### Library 数据模型（Tag 模型）

**论文全局唯一，Library 是标签**（Zotero collectionItems 模型）：`works` 一篇一行，`library_works` 多对多，证据对象、检索视图、LanceDB 向量各一份（向量无 libraryId）。

- 加入库 = 插 junction 行；移出 = 删 junction 行；删库 = 删 junction 行 + 启动时清孤儿 works；限定该库的运行随库删除，全库运行（含所有 DR）保留、`library_id` 置空（ON DELETE SET NULL）
- 快搜按用户选的范围过滤（全部或某库），DR 搜全库；`queries.library_scope` 记录是否全库，全库时 `library_id` 是在线论文的入库目标（不入库为 null）
- 没有全局「当前库」：读取默认全库，写入显式给出目标库（`docs/plans/2026-10-27-remove-global-active-library.md`）；`libraries.origin = deep_research` 的是 DR 隐藏库，选库处与 `list_libraries` 不列出，论文上只以标签显示（`docs/plans/2026-10-25-library-tags-ui.md`）
- LanceDB ANN 用 workId BTree 标量索引预过滤；有新行时 `table.optimize()` 追加的增量索引永不合并、挡住碎片回收，只能 `createIndex(replace: true)` 重建；停在 0.26.2（升级与 float16 暂缓，见 `docs/plans/shelved.md`）

### 检索管线

```
问题 → Planner（核心实体 + 跨语言改写）→ FTS(AND/OR + entity-only) + ANN → RRF → 正文质量过滤（文本是不是证据由 `Lib/EvidenceClassifier.ts` 判定；另有过短、占位符、论文标题几条硬规则；版面标签为参考文献 / 侧栏 / 首页脚注的文本在提取时就删掉，入库时得分 > 0.95 的段落不建检索视图）/ 对象去重 → Reranker 全候选打分 → 每篇最多两段 → 前 100 段列表 → 回答读前 30 段（`retrieval.answerPassages`）立即流式生成，同时 EvidenceRationale 在后台判读整个列表（并发 `retrieval.judgeConcurrency`，默认 8，按批推到证据栏），两者都完成才结束；只列证据同一列表、不生成回答
```

论文摘要的去向（11-07 起）：判读给列表每一段附所在论文的摘要（`Study background`，段落本身是摘要时不附；摘句出自摘要就去掉摘要重判，标签沿用第一次）；回答给每篇论文第一段附摘要，后面的段指回第一段；段落重排不看摘要，在线候选排序看题名 + 摘要；来源抽屉在引用段落前显示可折叠的论文摘要，补上只出自摘要的数字的溯源（`docs/reports/2026-11-09-answer-abstract-provenance-spotcheck.md`）。附摘要对回答质量的作用未单独评测，撤掉前先读 `docs/plans/2026-11-07-second-stage-evidence-selection.md` 11-08 对照与回滚条（教训 #80）。

在线 / 混合时本地召回之后走 OnlineSearch：多源搜索（OpenAlex 与 S2 网页另按关键短语取被引最多的作品，不取撤稿；截止前到的候选全部入池，不按篇数截）→ 去重（同 DOI，或同题名且第一作者对得上；留正式版，再留较新的版本，引用数取两者较高）→ 补引用数 + enrich，同时取候选的参考文献 → 候选排序（logit 门控，引用与期刊质量在切题论文间起作用，撤稿不加分）→ 前 `topCandidates`（默认 10）篇获取、入库 `targetIngested`（默认 5）篇，名额按排名给（`Lib/Pipeline/RankedQuota.ts`，教训 #76）；共引另走一路（被至少四分之一候选共同引用、未撤稿的作品，按文献偏好：均衡 3 篇 / 经典优先 5 篇 / 新近优先只取近 3 年的 3 篇，已在相关度前列的不重复），不占相关度一路的名额、不受相关度下限约束、全部尝试获取（DR、追问与 MCP 的检索不走这一路，用户 11-10）；没成为全文的候选以摘要作证据 → 补检索新入库论文。文献偏好（均衡 / 经典优先 / 新近优先）随查询保存，见 `docs/plans/2026-11-10-classic-vs-recent-preference.md`。参考文献来源可在设置中排序（默认 OpenAlex → S2 网页 → S2 API → CrossRef），单篇参考文献查询共用（`docs/reports/2026-11-09-cross-discipline-spot-check.md`）。

问题里 @ 引用了论文时（三个输入框都能 @，最多 10 篇）：快搜把被引论文跨库、不加筛选召回，`keepCitedPapers` 保证它们的段落进列表，回答无论判读都读；规划与检索看「[cited paper N]」，规划器另读每篇的题名与摘要，问题本身是关于这些论文（对比、找类似研究）时围绕它们规划，问题有自己的主题时只按主题规划；重排看题名，判读看题名并在问题后另读被引论文的摘要（用来认出被引论文，与每段附的摘要不同；教训 #78）。追问与 DR 先读被引论文再检索。

### 依赖方向

```
@citemine/docext (npm) ← Lib/ ← Providers/ ← Services/ ← Routes/
```

严禁反向。Native addon 只经 `Lib/Docext.ts` 加载（由 `Providers/OCR/LocalExtractor.ts` 触发），只在 `Providers/OCR/` 内使用。所有 provider 经 `Lib/ProviderRegistry.ts` 注册，禁止 switch/case dispatch（例外：LLM / Embedding / Reranker 三个 factory 按类型穷举，未知类型 throw）；provider 分发不用动态 import。动态 import 只用于启动入口分流（`Entry.ts`、`CLI.ts`、`Lib/ServerStartup.ts`）、SEA 下加载 ESM 原生包（`Lib/Docext.ts`）和不在核心路径上的懒加载（pino-roll、defuddle、`Lib/DaemonClient.ts`）。

### 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，经 `Services/*/*Repository.ts`
- SSE / 计时 / abort 经 `Lib/Pipeline/PipelineContext.ts` 集中管理
- download + OCR + embed 管线只在 `IngestionPipeline.ts`，不在别处重建

### LLM / Embedding / Reranker 配置

Provider 模式（Cherry Studio 风格）：一个 Provider = 连接配置 + 内嵌 models[]；Embedding / Reranker 自包含。

| 层          | 位置                                | 内容                                 | 何时读取                       |
| ----------- | ----------------------------------- | ------------------------------------ | ------------------------------ |
| 空模板      | `src/Lib/DefaultSettings.ts`        | schema 完整、credentials 全空        | 仅 seed / `settings reset`     |
| 运行时数据  | DB `settings` 表                    | 用户实际配置（含 credentials）       | 每次 `getSettings()`           |
| 用户预设    | `${DATA_DIR}/presets/<name>.json`   | 完整快照（含 credentials），不进 Git | `preset apply` / `preset save` |
| Bundle 资源 | `resources/model_capabilities.json` | OpenRouter 模型能力快照（只读）      | ModelCapabilities fallback     |

- 模型角色 8 个，各选各的、不互相兜底：查询规划、回答、证据判读（`judge`，可选：不配置时证据不附说明，回答不受影响）、上下文压缩（`summarizer`，可选：DR 与追问不压缩）、DR 四个（coordinator / researcher / evaluator / writer）
- 所有组件经 `getSettings()` 读运行参数；运行时代码不直接读 JSON 配置文件（例外：`ModelCapabilities.ts` 的 cache → bundle、用户主动的 `preset apply --file`）。随包发布的模型与数据资源（分类器权重、tokenizer、DOI 前缀表等）不是运行参数，可以直接读
- 模型能力：`${DATA_DIR}/model_capabilities.json` cache → bundle，都不可读时为空并 warn；启动时检查新鲜度、运行时每 24 小时后台刷新，失败保留旧表，生成阶段只读本地
- **思考默认不配置**（11-03 用户修正，取代 10-25 按角色默认）：条目未设 `thinking` 或选「不配置」时，所有角色都不补思考参数，使用服务端默认；显式「开启 / 关闭」才发送对应参数。回答阶段空流仍抛 `ProviderError`（附 finish_reason）；见 `docs/plans/2026-11-03-model-test-and-discovery.md`。
- **生成参数可不配置**（11-03 用户决定）：`maxTokens` / `temperature` 留空时不补固定默认值；OpenAI / Gemini 省略参数，Anthropic 必填的 max_tokens 从本地模型表读取输出上限（支持 baseModel），生成时不查询官方 / 中转的 Models API；缺失上限保持未知、提示配置。官方 OpenAI GPT-5+ / o 系列走 Responses（`max_output_tokens`、原生 reasoning），工具历史保留加密 reasoning items；见 `docs/plans/2026-11-03-openai-native-api-and-optional-generation.md`。
- **`CITEMINE_API_KEY` 是 SiliconFlow 一键配置**，守护进程启动时据此填好 LLM / Embedding / Reranker（`src/Server.ts`）。**不是 HTTP 鉴权 token，不要用于路由鉴权**

### API 设计原则

- **两个动词**：读取用 GET，资源标识放路径（`/:id`、`/:id/stream`）；一切写入和动作用 POST + body（`/:id/cancel`、`{ action: "list" }`），不用 PUT / PATCH / DELETE
- 前端全权负责编辑：GET 完整对象 → 编辑 → POST 完整对象覆盖
- Zod 验证一切：`zValidator("json", schema)`，handler 里零 `as`
- 长任务经 `Lib/Pipeline/TaskRegistry.ts` 运行，SSE 只是观察者，断开不取消；`cancelTask(taskId)` 是唯一取消方式

端点列表见 `docs/api-endpoints.md`。

### 性能 SLO

首条证据 < 5 s（p95），Local 完成 ≤ 30 s，Online 完成 ≤ 60 s，证据展示不被回答生成阻塞。

| 模式          | 当前实测                                                                                                  | SLO    | 瓶颈                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Local 快搜    | 只列证据 15.6 s（p50）；重排端点变慢时 43 s（`docs/reports/2026-11-08-quick-search-latency-tuning.md`）   | ≤ 30 s | 重排（延迟离散）+ 判读 + planning；回答生成约 20 s；首条证据要等重排完                                                                          |
| Online 快搜   | 带回答中位 54.5 s，3/10 超 60 s（11-10，`docs/plans/2026-11-10-classic-vs-recent-preference.md` 文末）    | ≤ 60 s | 获取 + 入库；长尾为 reranker 超时重试与 PDF OCR                                                                                                 |
| 本地 PDF 提取 | 126 ms/页（Apple Silicon 热态，`docs/reports/2026-11-08-local-extraction-speedup-candidates.md` §7、§10） | —      | 版面检测，其余阶段已藏在页间流水后；未做的是 TATR 上 GPU。分阶段计时见 `docs/reports/2026-11-08-local-extraction-stage-timings.md`（`TRACE=1`） |
| Deep Research | 40 min（10-26 BNCT 完整运行）                                                                             | 未定义 | 调查与评估约 24 min + 写作与审稿约 16 min                                                                                                       |

### Electron 运行时约束

守护进程侧：SSE 用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`；`@hono/node-server >= 1.19.10`；绑定 `127.0.0.1`。桌面壳（10-26，`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`）：Electron 只做窗口，不加载任何原生模块、不跑后端；执行自带 SEA 的 `citemine serve --daemon` 复用 `ensureDaemon`，SEA 文件夹放 `extraResources`（不进 asar，无需 `@electron/rebuild`）；数据目录交给 SEA，不用 `app.getPath("userData")`；`requestSingleInstanceLock()`，`contextIsolation: true` + `sandbox: true`，非本源链接交给系统浏览器；退出壳不杀守护进程。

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
- 文件与目录名一律 PascalCase（10-31 用户决定，`src/` 与 `frontend/src/`）：组件、模块、目录都是每个词首字母大写（`Pages/Search/EvidencePanel.tsx`、`Lib/Api/Types.ts`）。按惯例保留：`index.*`、`main.*`、`use` 开头的 hook、`*.d.ts`；`scripts/`、`desktop/` 保持现名。前端自己的类型在 `Lib/Api/Types.ts`，`@/Types` 留给后端 `src/Types`。macOS 大小写不敏感：只改大小写的重命名用两步 `git mv`（先改成临时名）

### 不过度工程

不写当前不需要的抽象，不为假设的未来预留扩展点，不加 feature flag，不加 backward-compat shim。改动 surgical，复用优先。

### 验证策略

- **不做 TDD，后端不写单元测试**，以端到端实际效果为准；类型安全（strict TS + Zod + Drizzle）承担正确性保障
- 后端改动要 `yarn build` 并重启 `dist/citemine.js`（:3000）才生效；:5173 的开发前端热更新
- **MCP 工具黑盒测试**：每批后端改完，在不含 CiteMine 代码的项目里让 agent 只凭工具名、描述和参数 schema 完成真实文献任务（搜索 → 入库 → 写作），收集原始反馈逐条追根因。它不脑补正确用法、返回空就报告，能暴露前提漂移（`docs/research/2026-05-11-mcp-tool-feedback-investigation.md`）
- **故意用较弱的模型跑测试**（Sonnet / Haiku）：强模型会替工具脑补 workaround、掩盖 bug
- **质量评测就是 LLM-as-a-judge**（11-07 确认；放弃的是公开 benchmark，不是判官）：只比同一批题上的前后两版，判官与被评模型分开且跨公司，多判官分别报告，每轮抽 40 条人工核对一致率，低于 80% 不采信绝对数字（`docs/plans/2026-11-07-second-stage-evidence-selection.md`「评测方法」）

## 架构演进教训（精简版）

> 每条一句规则；85 条全文与案例见 `docs/architecture-lessons.md`。#1–#9、#15–#17、#19–#26、#29–#33、#37 的核心规则已蒸馏入第一原则，#49 已过时，这里只列第一原则未覆盖的执行规则。

### DB 规范（#10–#14）

- 子表外键必须 `ON DELETE CASCADE`
- 表只在 `DB/Schema.ts` 定义（10-31 用户决定）：改后 `yarn db:sql` 重新生成 `DB/SchemaSql.ts`（启动时执行，`yarn typecheck` 检查是否过期），再 `yarn db:push` 同步本机库（先备份；重建表的改动见计划 §5）。正式发布前不写迁移、启动不兼容老库；设置解析失败时启动报错，`CITEMINE_RESET_SETTINGS=1` 重置；带版本号的迁移在发布时再引入（`docs/plans/2026-10-31-schema-single-source.md`）
- Drizzle 查询用 `.select({ col })` 列投影（例外：单行 `.get()` 或 ≤8 列小表）
- WHERE + ORDER BY + JOIN 的列组合必须有复合索引
- 批量 INSERT/UPDATE：`BATCH = Math.floor(900 / 列数)`，尊重 SQLite 999 参数上限

### Agent / Prompt（#21 #28 #34–#36 #38–#40 #50–#55 #69 #72 #75 #81）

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
- **#75 前缀 = 服务端渲染的全部**（系统提示词 + 工具说明 + 历史）：循环内每次调用发同一份工具列表，只出文字的步骤也照发、调用不执行；每次 LLM 调用都要有带缓存 token 数的 trace 与日志
- **#81 给模型的材料是原文与能核对的事实**：别的模型的判断要写明出处、不用中性字段名包装，也不做逐条的闸门（截断按排序划可调的预算线）

### 截断 / Context（#18 #27 #41–#43）

- Context：append-only 到阈值后一次性 LLM compaction，不做渐进压缩
- 用户 / LLM 消费的内容不 `.slice()`，只有硬性技术约束才截断；给 LLM 的已有内容优先全量，不手写摘要
- 多信号融合管线中间步骤只评分不淘汰，最终截断在所有信号合并后执行一次

### 检索与性能（#44–#48 #76 #78）

- 归一化公式代入实际数据 min/max 验证；检索质量靠固定查询集 E2E 回归，不只靠组件验证
- 优化前先 `--trace` 量化每步（服务要以 `TRACE=1` 启动）；遇到反爬 / 限流先换路径，不搞对抗；并发 / 超时等配置值要有实测支撑（11-08 一轮见 `docs/reports/2026-11-08-quick-search-latency-tuning.md`）
- **#76 有排序的候选争有限名额时按排名给，不按到达顺序**：先到的可以先等、不能先占；等待有上限；每个候选不管怎么结束都要通知名额
- **#78 每个阶段只拿它判断所需的信息**：用户点名的对象走结构化通道，不写进检索文本（题名会把整个主题拉进候选）；判读这类要认对象的阶段要给全（只给占位符会张冠李戴）

### 接口与数据契约（#56–#61）

- **#56** 同一类型的所有构造路径都填满下游依赖的字段：grep 每个构造点，硬编码 `[]` / `""` = 隐性数据丢失
- **#57** 所有走 agent loop 的角色都发同样的生命周期事件（如 `dr_agent_done`）
- **#58** Pass-through 层用 spread 传引用，不手拼字段子集（有意过滤要注释原因）
- **#59** 函数自己验证前提，不信任调用者约定：只看签名的新调用者能传出违约值，函数内就必须防御
- **#60** 检索单元是可独立消费的证据；超大对象按边界切分并复制上下文（表头、节标题）
- **#61** 模块顶层只做纯声明，依赖运行时状态的操作（prepared statement 等）惰性初始化

### 逆向工程（#62–#68）

- **逆向外部站点 / 接口（WAF、反爬、登录与下载链路），或排查这类链路的故障前，先读** `docs/research/2026-04-27-s2-internal-api-reverse-engineering.md` §5.3 和 `docs/research/2026-05-17-browser-extension-elsevier-handoff.md` §10（#67）
- 有参考实现就先逐行复现跑通，再理解、再改进；有源码就读源码，不猜行为（#62 #63）
- 复刻前先画出参考实现的完整链路（#65）；错误码含义靠对照实验确认（#64）
- 与已知成功的实现做单变量对比，找最小差异集；相关不是因果（#68）；用户看到的真实行为优先于推理（#66）

### 验证与运行时（#70 #71 #73 #74 #77 #79 #80 #82 #83 #84 #85）

- **#70** 歧义信号上的规则只能交换误差：修前找反例，事先定通过线，连续两版不过线就停，回到起点换信号
- **#71** 加速后端先看节点覆盖率与分区数，再看毫秒；换精度的后端与 CPU 逐框比对
- **#73** 流式调用必须看 `finish_reason`，空正文不是成功；排查用同一提示词直接重放 API
- **#74** 多步完成契约（如正文 → 交接）在每条退出路径上都要走完；缺失时与"无内容"同形的可选产出，要在运行数据里按次统计出现率
- **#77** 判官读到的材料与被评对象相同，判官报"幻觉"先抽查是不是材料不一致；要用耗时 / 限流数据的评测逐个串行跑
- **#79** 构建选项不等于二进制能力：发布的原生二进制用 `nm` / `otool` / 反汇编核实关键能力（线程运行时、GPU 驱动链、动态库路径），构建日志里的 ON 和源码里的 `num_threads = 4` 都不是证据
- **#80** 撤掉一个输入前先 `git log -S` 查它服务的所有用途；评测（判官看到的材料）看不到的用途，评测证明不了它没用；有利有弊的输入先拆开，不在全给与全撤之间选
- **#82** DETR 类检测器（TATR）没有硬 NMS：对重叠会改变语义的类目（如表头），后处理按类目做几何去重、保留紧凑框；局部变差逐个看真实样例找机制，不打启发式补丁
- **#83** 远程批任务（Kaggle 等）：先查清并发、时长、输出保留与挂载规则；一开始就按并发上限分块并行；结果边写边进会保留的目录；每个重试循环在每条路径上都有出口；以"完成"收尾，下游才能挂载；平台行为先用命令核实
- **#84** 为召回分层多抽稀有类的考卷量不出线上精确率：精确率在线上预测里按类抽样量；定阈值与验收用两批独立论文，定阈值时给验收线留余量；加权只能核对、不能选切点；当随机样本用的批次要有自己的种子并核对构成
- **#85** 分桶之后先数每桶有多少个：几十个样本的桶上看到的退步，先在新抽的样本上复现，再当成根因去修或写成通过线；审计别人的结论时，自己的结论也过这一关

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
