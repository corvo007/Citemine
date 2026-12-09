# CLAUDE.md

本项目工程规范与架构约定，所有协作代理与开发者均须遵守。本文件在每个会话启动时加载，因此仅保留核心规则、项目现状与文档索引；完整论述、案例与过程记录均归档于对应引用文档。

## 第一原则

以下原则为所有具体规范的上位依据，处理新场景时应优先对照判断。完整论述与案例见 `docs/first-principles.md`。

**0. 先论证必要性，再讨论实现方案**：启动前须依次审视三个问题：拟解决的核心问题是什么、现有方案是否已充分覆盖、本方案的差异化价值何在。未能通过论证则不启动。人工智能降低的是执行成本而非思考成本，深度优先于广度（`docs/research/2026-04-06-depth-vs-breadth-reflections.md`）。

**1. 根治问题，不作表层掩盖**：优先排查根本原因（如 N+1 查询、抽象泄漏、管线重复），不通过截断数量、静默吞错或硬编码特例掩盖缺陷。提出方案前应先阐明根因；尚未明确时先行调查。

**2. 修改一处，全局检索**：完成重命名、提取或删除后，立即全局检索旧名称、旧值与旧格式。仅凭推测不足为据，须以实际检索结果为准（教训 #9、#21、#28、#29）。

**3. 重构须完整迁移，否则不予启动**：先行列出全部受影响路径并逐项核对迁移状态，待全部迁移完成后方可删除旧代码（#1、#2）。

**4. 代码按领域归属组织，不按首个调用方放置**：通用逻辑置于 `Lib/`，领域操作置于对应 `Services/`；编排层仅负责编排而不直接访问 `db.*`，纯函数不驻留于 Service 文件，注册表不承载业务逻辑（#3、#5、#6、#8）。

**5. 复用既有能力，不复制改造**：通过为既有函数扩展配置项实现需求，避免另起并行实现；并行副本会导致缺陷加倍与行为分叉（#1、#17）。

**6. 面向用户心智建模，不面向底层实现**：用户认知为单一概念的对象不得强行拆分；设计接口前先明确页面交互草图（涉及页面、具体操作及单次请求载荷），再确定端点定义（#15、#16）。

**7. 管线流式衔接，不设人为批处理边界**：获取单篇文献后即刻入库，不等待整批结束；数据库事务内严禁网络 I/O，须先收集外部结果再通过单一 `db.transaction()` 写入（#4、#14）。

**8. 取消信号端到端穿透**：`withRetry` 须传入 `shouldRetry` 以排除 `AbortError`；`Promise.allSettled` 之后须重新抛出 `AbortError`；并发配额须先 `count++` 预约再 `await`，失败时归还；存在排序时名额按排名分配（#76）。新增异步签名时须核查调用方是否传入 `signal`、被调用方是否接收以及中间层是否透传（#23–#26）。

**9. 缓存与聚合键须涵盖全部区分维度**：逐一审视入参变化是否导致缓存失效，存疑时均纳入键值；存储聚合代表项时须同步保存选择依据，后续比较均以所存依据为准（#20、#22）。

**10. 代码迁移即偿还技术债的时机**：迁移函数时须逐项对照编码规范重构，不得原样复制（#7）。

**11. 选用适配的工具处理对应任务**：排序、评分与匹配交由重排器或向量检索处理，大语言模型仅承担推理与生成；提示词中的示例标识符由代码常量生成（#19、#21）。

**12. 代码约束不变量，提示词引导质量**：二值违规（格式、资源上限、空数据、工具权限）由代码强制校验；需要语义判断的维度（文风、证据充分性、领域解读、矛盾综合）由提示词引导并辅以代码兜底。组件间通过结构化通道传递数据，不从自然语言输出中以正则反解析（#35、#37、#38）。

**13. 外部数据先完整接收，再按需使用**：归一化阶段丢弃字段会导致下游增加额外网络往返；结构化数据须采用标准库解析（XML 用 `fast-xml-parser`，JSON 用 Zod），禁止手写正则；`NormalizedPaper` 采用可选字段并集（#30–#32）。

**14. 出现连锁修补时须回溯首个决策**：若一连串新增机制均在修补前一项决策的副作用，通常意味着底层假设有误。诊断方法为：假设撤回首个决策，后续补丁是否均无存在必要。

**15. 在约束框架内评估方案，不在真空中比较**：先界定约束边界（成本、延迟、依赖、用户硬件与部署形态），边界内的帕累托最优解即为目标方案；违反硬约束的最优指标无效（`docs/research/2026-03-25-pdf-extraction-benchmark.md`）。

**16. 沉淀领域知识，而非工具细节**：审视更换工具后既有经验是否仍有价值，优先选择能够积累可迁移领域知识的方案。

**17. 优先复用用户既有条件，默认值按风险承担方设定**：优先利用用户的文献订阅、浏览器会话、API 密钥与本地算力，其次再启用系统侧兜底；本地运行存在封号或封禁 IP 风险时须采用显式开启（opt-in）并提供安全兜底路径，云端部署则优先复用用户条件（`docs/plans/2026-04-24-browser-download-design.md` §3.8）。

**18. 能力矩阵评估法**：引入新依赖、提供方或模式前，先构建「既有方案 × 使用场景」能力矩阵；候选方案须至少独占一个真实场景格位方有引入必要，否则属于重复造轮子（`docs/research/2026-04-25-anti-detect-browser-evaluation.md` §6）。

**19. 伪需求三问**：对独占格位的需求须检验其真实性：所谓问题是否系正常状态被赋予贬义标签？解决方案是否比问题本身更沉重？资深从业者是否认可其为真实问题？（同上 §5–6）。

**20. 前提漂移核查**：变更基础前提（如由「仅检索当前库」改为「检索全库」）时，立即全局检索所有依赖旧前提的代码与文档并逐条核对；关键前提变更须在提交说明中列明受影响的下游假设。局部正确无法自动组合出全局正确（`docs/research/2026-05-15-premise-drift-cross-domain-case-study.md`）。

## 项目概况

**CiteMine**：面向药学与生物医学研究者的跨源证据检索引擎（学术论文与领域数据库交叉检索），以自用需求为驱动，聚焦深度研究（Deep Research，DR）与快速搜索。2026-11-23 已确定采用完全开源模式（见 `docs/plans/2026-11-23-open-source-release.md`）。技术栈为 TypeScript（Hono、Drizzle、SQLite、LanceDB），运行时为 Node.js（tsx），包管理器为 **yarn**。

### 产品定位

**核心能力**：(1) 未知文献发现，涵盖跨库检索、全文获取与质量筛选；(2) 既有文献检索，支持段落级语义检索与证据溯源；(3) 跨源证据交叉验证，整合学术论文、临床试验与监管数据（FDA、ClinicalTrials.gov、PubChem、ChEMBL 等）。

**快速搜索与深度研究的边界**：快速搜索旨在帮助研究者定位信息（证据列表与简明回答）；深度研究旨在帮助研究者建立领域认知（叙事综述，识别学术争论、评估矛盾证据并按研究严谨度加权）。深度研究的定位是「辅助阅读文献」而非「替代撰写综述」：研究者获得领域图谱后，将精力投入跨领域推论、精读关键文献与形成研究假设。写作目标对标高年级博士生两周完成的文献研读报告（journal club），而非 Nature Reviews 级专家约稿综述。

**开源与运营模式**：已确定完全开源且不做商业化运营；策展期刊数据保持闭源；SiliconFlow 为默认一键模型服务商；零用户阶段不启动商业化（`docs/research/2026-04-10-commercial-model-revision.md`）。

**差异化优势**：PDF 解析质量（`@citemine/docext`）、跨源证据关联、检索引擎质量（实体感知全文检索、倒数排名融合与重排器），以及高级提供方集成与策展期刊数据。

**设计原则**：事实性陈述须可溯源至原文段落（领域常识与分析性综合不强制标注引用）；论文仅作为存储介质，不做单篇阅读器；向用户提供语言、深度、检索范围与模型的可控性，而非黑盒输出；检索基础设施保持模块化，为科研写作助手预留接口；设计决策由领域痛点驱动，而非技术可行性驱动。

**明确不做的范围**：人工智能单篇精读、论文信息流、学者画像、引用关系可视化，以及参考 Python 旧实现。

**深度研究写作基线**：以优秀人类学术综述为参照，样本见 `docs/research/refs/` 内 4 篇高被引综述。**目标用户演进**：本人（药学背景，主力测试者）→ 实验室同门 → 更广泛的研究者群体。

### 核心文档

- 第一原则全文：`docs/first-principles.md`；架构演进教训全文：`docs/architecture-lessons.md`
- 已完成计划归档：`docs/plans/completed-archive.md`（按模块索引，含详细历史记录入口）；调研索引：`docs/research/INDEX.md`；API 端点说明：`docs/api-endpoints.md`
- 实施总计划与初始设计：`docs/plans/2026-03-13-implementation-plan.md`、`docs/plans/2026-03-12-initial-design-document.md`
- 深度研究评估与信息架构：`docs/plans/2026-04-27-dr-evaluation-report.md`、`docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`；溯源机制：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

## 计划状态追踪

> 维护规则：做完的并入 `docs/plans/completed-archive.md` 对应模块（含「主体完成、只剩尾巴」表）；搁置的写 `docs/plans/shelved.md`，放弃的写 `docs/plans/abandoned.md`，都写原因。每条「进行中」只留文档指针、一句现状和剩余待做，数字与过程写进被引用的文档。

### 待决定

- **入库门槛方案 C 与摘要入库方案 B**（含 Zotero 无 PDF 条目仅元数据入库）：见 `docs/plans/2026-10-22-post-july-review-followups.md`。
- **订阅接入评估**（未排期）：见 `docs/plans/2026-10-27-chatgpt-sign-in-evaluation.md`；12-05 核对各家条款后建议只评估 ChatGPT（SIWC 直连 Responses）与 GitHub Copilot（官方 SDK），其余订阅不接、不做 ACP 宿主。
- **个人博客**（不纳入 `website/`）：确定首批三篇选题与中文先行后建站，见 `docs/plans/2026-11-28-personal-blog-topics.md`。

### 进行中

- **领域数据库**（`docs/plans/2026-07-20-domain-database-integration-design.md`、`2026-11-23-self-contained-domain-databases.md`）：Phase 0–2、3a 与 14 个自包含库格式化及 MCP 黑盒验证已完成；剩余扩展源 LLM DR 实测、真实 DR 工具报错率统计及按自用信号启动 3b（快搜接入）。
- **桌面版**（`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`、`2026-12-05-local-models-first-use-download.md`、`docs/reports/2026-11-22-desktop-first-install-oobe.md`、`docs/reports/2026-12-09-cloud-cross-platform-validation.md`）：三平台首装冒烟、模型首次使用按需下载、macOS ULMO 瘦身打包、`docext 0.5.3`（Linux `manylinux_2_28` 与 Windows VC++ CRT 随包）及 12-09 云端三平台实机验收（含零 VC++ Redist 干净 Windows 2022 中文 CP936 路径 `docext`/`discourse` 与 SEA `PATH` 自包含修复、Linux/Windows/国内模型下载与 10 s 快速回退）均已落地；剩余消费级 x64 Windows（DirectML GPU 与 NSIS 安装界面）实测、国内高速模型镜像（`hf-mirror.com` LFS 实测仅 ~95 KB/s，评估 R2 自定义域名或 ModelScope）、阶段 3 自动更新、§8.4 其余待定项及未排期的 Tauri 壳原型。
- **开源发布**（`docs/plans/2026-11-23-open-source-release.md`、`2026-11-24-public-docs-website.md`）：已定完全开源与双仓分离方案，`docext 0.5.2` 已拆至独立公开仓库 `corvo007/docext`（`package.yml` 与 `.circleci/config.yml` 改为直接消费 npm 预编译包、不再编译 C++），`collector` 与 `video` 已拆至独立仓库，模型迁至 Hugging Face（去 Git LFS）、中英双语官网与文档站（`website/`，含样例报告与环境变量页）及公开版 `CLAUDE.public.md` 已就绪；剩余清理源码及各子目录 `CLAUDE.md` 对私有 `docs/` 的引用、密钥扫描、核对站点剩余文案细节与部署、确认公开仓库 PR/main 构建触发，以及致谢与上游署名（`docs/research/2026-12-05-credits-and-references.md` §4，含一处 CC BY-NC 许可证冲突待定）。
- **远程部署（双机接力阶段 1）**（`docs/plans/2026-11-23-multi-device-sync-design.md`、`docs/reports/2026-12-09-cloud-cross-platform-validation.md`）：单服务器远程部署与鉴权已实施并修订，已在云端 Ubuntu 22.04 实测 `0.0.0.0` + `CITEMINE_AUTH_TOKEN` 鉴权（401/200 与 `/health authRequired`）；剩余执行 §5 阶段 1 完整验收、按 token 方案更新 §4.1 文档，以及未排期的移动端 PWA 与同步盘数据目录风险提示（阶段 2 S3 同步搁置）。
- **遥测与故障上报**（`docs/plans/2026-11-29-telemetry-and-crash-reporting.md`、`2026-12-03-native-crash-local-unwind.md`、`2026-12-09-telemetry-schema-and-privacy-redesign.md`、`docs/reports/2026-12-08-telemetry-review.md`、`docs/reports/2026-12-09-cloud-cross-platform-validation.md`）：12-08 联合审查项、12-09 隐私与事件精简重构、`docext 0.5.3` 三平台调试符号上传、`collect.citemine.app` 自定义域名绑定，以及 12-09 国内无代理与干净 Windows 实机真线上三方贯通（R2 `country: CN` 与 outbox 续传、Mixpanel `?ip=1` + `$os` 返回 `CN`/`Linux`、Sentry `corvo007/citemine` 收到 Linux 与 Windows 原生崩溃且 0 minidump）均已验证；剩余配置公开仓 CI secrets（§8.5）、独立 `citemine-collector` 线上 CPU 上限与每日预算复核、发行包 `docext.node` C++ 栈帧线上符号化抽检与 `subfield` 收敛度观察、`corvo007/docext` Windows manifest 核对、跨境告知口径，以及 §11 待定项。
- **机构代理预设**（`docs/plans/2026-11-30-institution-proxy-presets.md`）：扩展 v0.5.0 高校预设、自定义代理还原与 SSO 登录墙检测已实施并通过离线验证；剩余登录中国药科大学 WebVPN 真机实测 Nature / Springer / Wiley 自动回退后归档。
- **新手引导重设计**（`docs/plans/2026-11-30-onboarding-redesign.md`、`docs/reports/2026-12-09-cloud-cross-platform-validation.md`）：三平台固定安装/遥测目录、数据目录切换、全局 HTTP/SOCKS5 代理热更新、4 步首启与分家模型校验及空库示例题已实施，并在云端实机完成干净空库首次在线快搜与国内 `hf-mirror.com` 10 s 快速回退验证；剩余干净空库桌面图形界面 4 步引导手测后归档。
- **快搜与 DR 提速**（`docs/reports/2026-12-07-dr-and-quick-search-latency-work.md`）：Tier 1 并发与流水线优化、六项主路径提速、截断续写、去终止栅栏、子节失败隔离、两阶段判读与修订阶段重构均已落地并归档；剩余跑一轮含调研入库的端到端完整 DR，验证搜索截止与获取重叠收益并观察子节重试率。
- **YouTube 宣传片**（`docs/plans/2026-12-05-youtube-promo-video.md`，已拆至独立私有仓 `corvo007/citemine-video` / `../citemine-video`）：81.4 秒 11 镜英文有声防眩晕版及英文字幕（`src/Promo/`、`out/promo.en.srt`）已定稿通过；剩余 YouTube 缩略图与简介、README / 官网衍生短片及中文 B 站版。

### 持续

- **社媒痛点调研**（`docs/research/2026-04-14-social-media-pain-point-research.md`）：每次功能发布前执行一轮（最近 11-25）。
- **竞品复查**（`docs/research/2026-10-20-competitor-recheck.md`）：最近 11-25，待核对的 4 项细节见 `2026-11-25-round3-social-competitor-scan.md` §5。
- **DR 写作质量**（`docs/plans/2026-10-24-dr-fix-tracker.md`）：每次完整 DR 运行后对照人类综述复查。
- **全文提取质量**（`docs/reports/2026-10-23-fulltext-path-audit.md`）：按出版社与版式抽检修复。
- **检索质量**（`docs/plans/2026-11-07-second-stage-evidence-selection.md`）：变更检索或重排后运行 `yarn test:retrieval` 配对比较；中文段落 FTS 分词待核查项记于该文档。
- **语篇标签抽检**（`docs/plans/2026-11-14-discourse-label-usage.md`）：定期抽检新入库论文的「局限」标签。

### 搁置与放弃

- **搁置**：待前提满足后重启的事项见 `docs/plans/shelved.md`，重启时移回「进行中」。
- **放弃**：提出新方向前须先查阅 `docs/plans/abandoned.md`（涵盖 Elasticsearch、Patchright 浏览器回退、公开 benchmark、Google Scholar 抓取、单篇阅读页、全文翻译、独立聊天页、跨语言搜索、中文注册源、期刊推荐、Provider 运行时插件化、在线 `field_cascade`、快搜 `s2Recommendations` 与 DR/MCP `find_similar`、单体多章 DR 修订围栏等全部否决项及理由）。

## 架构约束

现状展开（数据模型细节、配置分层、性能实测）见 `docs/architecture.md`，检索管线细节见 `docs/retrieval-pipeline.md`；只属于一个目录的约束写在该目录的 `CLAUDE.md`（`desktop/`、`website/`、`src/Services/Query/`、`src/Providers/`、`src/Providers/Domain/`、`scripts/`、`docs/research/`），读到该目录的文件时自动加载。这里只列跨目录的硬约束。

### 技术栈

- Node.js（tsx），**不使用 Bun**；包管理器 **yarn**
- 存储只用 SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis / Postgres / 消息队列 / Elasticsearch**
- Embedding / Reranker / LLM 都走 API（SiliconFlow 默认，本地 vLLM 可选）；本地 PDF 提取用 `@citemine/docext`（独立仓库 `corvo007/docext`，经 npm 预编译包引入，C++ native addon）；本地模型（版面、表格、字形、语篇）一律经 docext 的 ONNX Runtime 跑，不另引推理运行时（12-01）

### 数据模型

- **论文全局唯一，Library 是标签**：`works` 一篇一行，`library_works` 多对多，证据对象与向量各一份（向量无 libraryId）
- 没有全局「当前库」：读取默认全库，写入显式给出目标库；快搜按用户选的范围，DR 搜全库；`origin = deep_research` 的 DR 隐藏库不在选库处列出
- LanceDB：`table.optimize()` 追加的增量索引永不合并、挡住碎片回收，要合并只能 `createIndex(replace: true)` 重建；版本停在 0.26.2

### 检索管线

问题 → Planner → FTS + ANN → RRF → 正文质量过滤 / 去重 → Reranker → 证据列表 → 回答流式生成与后台判读并行；在线 / 混合时再走 OnlineSearch 获取入库。改检索行为前先读 `docs/retrieval-pipeline.md`，尤其：摘要附在哪些阶段（撤掉前读教训 #80）、名额按排名给（#76）、@ 引用论文走结构化通道（#78）。

### 依赖方向

```
@citemine/docext (npm) ← Lib/ ← Providers/ ← Services/ ← Routes/
```

- 严禁反向；native addon 只经 `Lib/Native/Docext.ts` 加载、只在 `Providers/OCR/`（抽取）与 `Providers/Discourse/`（语篇模型的 ONNX 会话）内使用
- provider 一律经 `Lib/ProviderRouting/ProviderRegistry.ts` 注册，禁止 switch/case dispatch（例外：LLM / Embedding / Reranker 三个 factory 按类型穷举，未知类型 throw）
- **provider 自包含**（11-21 用户决定，不做插件化）：provider 之间不互相 import，共用的外部服务客户端放 `Providers/Clients/`，跨类别的能力由注册表传入；provider 的默认值、凭证（`.meta({ secret })`）、必填项（`.meta({ required })`）和名字（`.meta({ title })`）只写在它的 schema 上（`Types/ProviderSettings.ts`），核心代码经 `Lib/ProviderRouting/ProviderFields.ts` 读取，不按 provider 名字分支（例外：`browser_extension`，见 `docs/plans/2026-11-21-self-contained-providers.md` §6.4）
- 动态 import 只用于启动入口分流、SEA 下加载 ESM 原生包和不在核心路径上的懒加载（清单见 `docs/architecture.md`）

### 核心模块入口

以下仅列举非直观的功能入口，其余目录结构可直接查阅源码树。

- 文献搜索源与领域数据库：`Providers/Search/`、`Providers/Domain/`，统一注册于 `Lib/ProviderRouting/ProviderRegistry.ts`；出版商正文抽取位于 `Providers/FullText/`；跨提供方复用的外部服务客户端（Europe PMC、Crossref、OpenAlex、Semantic Scholar、Drugs@FDA）置于 `Providers/Clients/`。
- 快速搜索、追问与深度研究提示词：`Services/Query/`（`LanguageStyleRules.ts`、`PlannerPrompt.ts`、`AnswerPrompt.ts`、`EvidenceRationale.ts`、`FollowUp/`、`DeepResearch/`）。
- 新增设置项：`Types/Settings.ts`（各提供方配置位于 `Types/ProviderSettings.ts`）→ `Lib/DefaultSettings.ts` → `Routes/Settings.ts` → `frontend/src/Pages/Settings/`。
- 新增 HTTP 端点：`Routes/`，校验模式置于 `Types/`，挂载于 `App.ts`，同步更新 `docs/api-endpoints.md`。
- 前端国际化文案与 SSE 事件：`frontend/src/Lib/I18n/`（中英文键值保持一致）、`frontend/src/Lib/Sse/EventRegistry.ts`。
- 语篇标签模块：`Lib/Discourse/`、`Providers/Discourse/`、`Services/Discourse/`、`frontend/src/Features/Discourse/`。
- 日志与追踪：`Lib/Logger.ts`、`Lib/Pipeline/Tracer.ts`。

### 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，经 `Services/*/*Repository.ts`
- SSE / 计时 / abort 经 `Lib/Pipeline/PipelineContext.ts` 集中管理
- download + OCR + embed 管线只在 `IngestionPipeline.ts`，不在别处重建

### 模型配置

- 8 个模型角色各选各的、不互相兜底（规划、回答、判读、压缩、DR 四个；判读与压缩可不配置）
- 运行参数一律经 `getSettings()` 读，运行时代码不直接读 JSON 配置文件（例外与配置分层见 `docs/architecture.md`）
- **思考与生成参数默认不配置**：用户没显式设置就不补参数，用服务端默认（Anthropic 的 max_tokens 读本地模型表）
- **`CITEMINE_API_KEY` 是 SiliconFlow 一键配置，不是 HTTP 鉴权 token**，不要用于路由鉴权

### API 设计原则

- **两个动词**：读取用 GET，资源标识放路径（`/:id`、`/:id/stream`）；一切写入和动作用 POST + body（`/:id/cancel`、`{ action: "list" }`），不用 PUT / PATCH / DELETE
- 前端全权负责编辑：GET 完整对象 → 编辑 → POST 完整对象覆盖
- Zod 验证一切：`zValidator("json", schema)`，handler 里零 `as`
- 长任务经 `Lib/Pipeline/TaskRegistry.ts` 运行，SSE 只是观察者，断开不取消；`cancelTask(taskId)` 是唯一取消方式

### 性能 SLO

首条证据 < 5 s（p95），Local 完成 ≤ 30 s，Online 完成 ≤ 60 s，证据展示不被回答生成阻塞；当前实测与瓶颈见 `docs/architecture.md`。

### 守护进程

- 守护进程绑定 `127.0.0.1`；SSE 用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`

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
- 纯函数（无 I/O、无状态）属于 `Lib/`，不住在编排层 Service 文件中；`Lib/` 按领域分子目录（11-21：`Evidence/`、`Paper/`、`Acquisition/`、`Report/` 等），顶层只留各层都用的基础件（Logger、Paths、Result、HttpClient 等），新文件放进对应子目录
- 用 path alias（`@/`），禁止跨目录 `../../`
- 文件与目录名一律 PascalCase（10-31 用户决定，`src/` 与 `frontend/src/`）：组件、模块、目录都是每个词首字母大写（`Pages/Search/EvidencePanel.tsx`、`Lib/Api/Types.ts`）。按惯例保留：`index.*`、`main.*`、`use` 开头的 hook、`*.d.ts`；`scripts/`、`desktop/` 保持现名。前端自己的类型在 `Lib/Api/Types.ts`，`@/Types` 留给后端 `src/Types`，前端引用后端 `src/Lib` 用 `@backend/Lib`，不写 `../../src/` 相对路径。macOS 大小写不敏感：只改大小写的重命名用两步 `git mv`（先改成临时名）

### 不过度工程

不写当前不需要的抽象，不为假设的未来预留扩展点，不加 feature flag，不加 backward-compat shim。改动 surgical，复用优先。

### 验证策略

- **不做 TDD，后端不写单元测试**，以端到端实际效果与类型安全（strict TS + Zod + Drizzle）为保障；后端改动须 `yarn build` 并重启 `dist/citemine.js`（:3000）生效，前端（:5173）热更新。
- **MCP 黑盒测试**：在不含源码的环境用较弱模型（Sonnet / Haiku）仅凭工具定义完成真实检索入库任务以暴露前提漂移（`docs/research/2026-05-11-mcp-tool-feedback-investigation.md`）。
- **提示词与材料按机制推理与配对输出定**（#86）：输出里的具体错误是反证，判官分数差不作一票否决（`docs/reports/2026-11-15-judge-gated-decisions-review.md`）；判官评测方法见 `docs/plans/2026-11-07-second-stage-evidence-selection.md`，代码类问题仍按客观指标与事先定线（#70）。
- **带注入代理与自定义 CA 的代理终端环境**（如 Antigravity 内置命令终端同时注入 `HTTP_PROXY`、`HTTPS_PROXY`、`SSL_CERT_FILE` 与 `NODE_EXTRA_CA_CERTS`）：启动 Node / `tsx` 脚本或守护进程时须附带 `NODE_USE_ENV_PROXY=1 NO_PROXY=127.0.0.1,localhost`。Node 24 原生 `fetch` 默认忽略环境变量代理直连外网，但底层 OpenSSL 仍读取 `SSL_CERT_FILE`，不加 `NODE_USE_ENV_PROXY=1` 会触发 `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`；`NO_PROXY` 用于确保本机回环服务（守护进程、本地网关、Zotero）直连（`HttpClient.ts` 检测到 `NODE_EXTRA_CA_CERTS` 时已自动切换至 Node TLS）。

## 架构演进教训（精简版）

> 88 条全文与案例见 `docs/architecture-lessons.md`；已并入第一原则者不重复列出。

### DB 规范（#10–#14）

- 表结构仅在 `DB/Schema.ts` 定义：变更后执行 `yarn db:sql` 与 `yarn db:push`（迁移策略见 `docs/plans/2026-10-31-schema-single-source.md` §6）；设置解析失败时启动报错，`CITEMINE_RESET_SETTINGS=1` 重置。
- 子表外键须设 `ON DELETE CASCADE`；查询使用 `.select({ col })` 列投影；`WHERE + ORDER BY + JOIN` 组合建复合索引；批量写入遵循 `BATCH = Math.floor(900 / 列数)`。

### Prompt 与 LLM 输出（#21 #28 #36 #38–#40 #51 #52 #55 #69 #81 #88；代理循环见 `src/Services/Query/CLAUDE.md`）

- 提示词示例 ID 与工具名须与代码常量同步，改后全局检索；非核心输出字段全 `optional + transform`，数据 schema 必为 required。
- **#51** 事件与变量命名须如实反映语义；**#52** 模型间传自由文本，仅代码分支处结构化；**#55** 当前步骤不提后续步骤，避免反强化禁令。
- **#69** 输入格式样本会被复制，采用提示词禁令、结构化边界与输出清理三层防御；**#81** 仅向模型提供原文与可核对事实，外部判断须标明出处。
- **#88** 提示词自身即最强风格示范：直接以自然克制的科研语域编写（禁用工程黑话、审计腔与 `—`）；修问题优先删改合并而非末尾叠加补丁；通用语言规则集中于 `LanguageStyleRules.ts`。

### 截断与上下文（#18 #27 #41–#43）

- 上下文仅追加，达阈值后一次性压缩；不随意 `.slice()` 截断已有内容；多信号融合先合并再统一截断。

### 检索与性能（#44–#48 #76 #78）

- 归一化以真实数据验证，优化前先 `TRACE=1` 量化耗时，并发与超时须有实测依据（`docs/reports/2026-11-08-quick-search-latency-tuning.md`）。
- **#76** 有限名额按排名分配而非到达顺序；**#78** 各阶段仅获取所需信息，点名对象走结构化通道，判读阶段须提供完整对象。

### 接口与数据契约（#56–#61）

- **#56** 同一类型的所有构造路径填满下游依赖字段；**#57** 所有代理角色发送一致生命周期事件；**#58** 透传层用 spread 传引用；**#59** 函数内部自行校验前提；**#60** 超大证据按边界切分并保留表头/节标题；**#61** 运行时依赖惰性初始化。

### 逆向工程（#62–#68）

- 排查或逆向外部站点链路前先读 `docs/research/2026-04-27-s2-internal-api-reverse-engineering.md` §5.3 与 `2026-05-17-browser-extension-elsevier-handoff.md` §10（#67）：先复现再改进、读源码不猜测、单变量对照，以真实行为为准。

### 验证与运行时（#70 #73 #74 #77 #80 #84–#87；原生库见独立仓库 `corvo007/docext` 的 `CLAUDE.md`，批任务见 `scripts/CLAUDE.md`）

- **#70** 代码规则在歧义信号上须事先定线，两版不过即换信号；**#73** 流式调用须核查 `finish_reason`；**#74** 多步契约在每条退出路径走完。
- **#77** 判官与被评对象须读同一材料，测耗时/限流逐个串行；**#80** 撤输入前先 `git log -S` 核对全部用途。
- **#84–#85** 线上精确率在线上预测按类抽样度量，定阈值与验收用独立样本，小桶退步先复现再下结论；**#86** 提示词与材料按机制推理和配对输出定；**#87** 分类器改动须在全库逐条比对翻转再发布，稀有类优先用上游信号。

## 编辑纪律

- **禁止"后续实现"**：发现缺口 < 10 分钟能修就立刻修；否则立刻写入本文件计划追踪或 `docs/plans/`。代码 TODO 必须有对应追踪条目
- 编辑任何文件前先完整读取；单次修改控制在 50 行以内；不改请求范围之外的代码
- 编辑后立即清理未使用的 import、变量、死代码；不留注释墓碑（`// removed`、`// deprecated`）
- **多代理职责边界**：Codex 仅承担只读审阅（代码与方案审查、缺陷与边界排查），严禁由 Codex 直接修改代码、提示词或文档；所有修改均由其他协作代理执行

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
- **文档与提示词禁用计算机黑话与工程表达习惯**：撰写文档（设计稿、调研报告、说明文档）与 LLM 提示词时，须采用自然、克制的学术与书面表达，不得使用软件工程或计算机圈的惯用修辞与行文模式（如 `tuple`、`stress test`、`pipeline`、`audit`、`schema-driven` 等非必要工程隐喻与电报式缩写；确属无法替代的技术术语除外）。代码注释不受此限。

## 调研纪律

- **先查已调研清单**：`docs/research/INDEX.md` 末尾（90+ 项目），避免重复调研；其余调研纪律在 `docs/research/CLAUDE.md`（读 `docs/research/` 下文件时自动加载）
