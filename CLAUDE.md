# CLAUDE.md

项目编码原则和约定。所有 agent 和开发者必须遵守。

## 第一原则

以下原则从 29 条架构教训中归纳而来，是所有具体规则的根源。遇到新场景时先对照这些原则判断方向。

**0. 先问"该不该做"，再问"怎么做"**
任何功能、重构、新模块启动前，过三关：(1) 解决什么问题？(2) 有没有已有方案已经解决了？(3) 我们的差异化在哪？过不了这三关就不启动。AI 降低的是执行成本，不是思考成本——"能做"不等于"该做"。调研的首要价值是确认方向正确，其次是排除死路，最后才是借鉴细节。深度优于广度：一个做透的方案 > 十个半成品。（详见 `docs/research/2026-04-06-depth-vs-breadth-reflections.md`）

**1. 修根因，不治表面**
遇到问题先排查根因架构问题（如 N+1 查询、抽象泄漏、管线重复），不做表面修复（如限制结果数量、加 try/catch 吞错误、硬编码特殊情况）。提出修复方案前，先说明根因是什么。如果不确定根因，先调查再动手。

**2. 改一处，grep 全局**
任何重命名、提取、删除操作都有爆炸半径。改完后立刻 `grep` 全项目搜索旧名称/旧值/旧格式，确认所有引用已同步更新。"应该没有别的地方用到"不是证据——grep 结果才是。（教训 #9, #21, #28, #29）

**3. 重构要么完整迁移，要么不开始**
半成品重构比不重构更危险——旧路径绕过新抽象、旧函数变死代码但功能丢失、两套实现行为分叉。启动重构前列出所有受影响路径，逐条核对迁移状态，全部迁移完才能删旧代码。（教训 #1, #2）

**4. 代码按领域归属放置，不按第一个调用者**
新建函数前先问"这个操作属于哪个领域？"而非"谁第一个需要它？"。通用逻辑放 `Lib/`，领域操作放对应 `Services/`，编排层只做编排。编排层不碰底层 `db.*`，纯函数不住在 Service 文件，注册表不做业务逻辑。（教训 #3, #5, #6, #8）

**5. 复用已有能力，不复制一份改**
需要已有管线的能力时，给已有函数加 options 参数扩展，不另起一套。两套并行实现 = 两份 bug、两份维护、行为分叉的定时炸弹。（教训 #1, #17）

**6. 面向用户心智建模，不面向实现**
数据模型和 API 先问"用户怎么理解这个概念？"，再考虑存储优化。用户认为是一个东西就不拆成两个。API 设计先画 UI 草图（哪个页面、什么操作、一次请求发什么），再定端点——不从数据模型正向推导 API。（教训 #15, #16）

**7. 管线流式连接，不设批处理边界**
多阶段管线（获取→处理→入库）按条目流式推进：Paper A 获取完立刻入库，不等 Paper Z 下载完。"先全部获取，再全部处理"是性能陷阱——Paper A 在 t=2s 拿到 fulltext，要等 Paper Z 在 t=30s 才开始入库。同理，DB 事务内零网络 I/O：先收集所有外部调用结果到数组，再用单个 `db.transaction()` 批量写入。（教训 #4, #14）

**8. 取消信号端到端穿透，不能断在中间层**
abort signal 必须沿调用链每层都传。具体地：`withRetry` 必须传 `shouldRetry` 排除 `AbortError`（否则用户取消后还重试 3 次）；`Promise.allSettled` 之后必须检查并 re-throw `AbortError`（否则取消信号被吞）；并发 quota 用"先 count++ 预约再 await 执行"模式（否则 await 让出控制权导致超额）。新增函数签名时 checklist：调用者有 signal 吗？被调用者接受 signal 吗？中间层透传了吗？（教训 #23, #24, #25, #26）

**9. 缓存/聚合的 key 必须包含所有区分维度**
写 cache 时列出所有入参，逐个确认"如果这个参数变了，缓存还有效吗？"不确定就加进 key。存聚合"代表"时必须同时存选择依据（如分数），后续比较用存的依据——不重新计算，因为计算参数可能已经变了。（教训 #20, #22）

**10. 搬迁代码是修旧债的最佳时机**
把函数从 A 文件搬到 B 文件时，不要原样复制粘贴。逐函数过一遍编码规则（Zod 验证、错误处理、类型安全），顺手修正旧代码中的违规。如果搬迁时不修，这些旧债会在新位置扎根，下次再改成本更高。（教训 #7）

**11. 用对的工具做对的事**
如果任务本质是信息检索（排序、打分、匹配），优先用 reranker/embedding 等专用模型（快、便宜、确定性高），不用通用 LLM。LLM 用于需要推理和生成的任务。同理：prompt 里的示例 ID 由代码常量生成而非手写字面量；工具注册表的压缩策略默认是压缩，`identity` 只用于结果本身就很小的工具。每个组件做且只做它擅长的事。（教训 #19, #21, #27）

**12. 代码管不变量，prompt 管质量——两者协同，非替代**
LLM 是概率性的——二值不变量（格式校验、资源限制、空数据拦截、工具权限）必须在代码层面强制，不能靠 prompt 的 "MUST NOT"。但质量判断（写作风格、证据充分性、领域解读、矛盾综合）是 prompt 的正当职责——代码写不出"好的学术写作"的通用规则，硬编码阈值反而有害。判断标准：如果违规是二值的（发生/未发生）→ 代码；如果违规需要语义理解 → prompt 引导 + 可选的代码兜底。组件间传递数据用结构化通道（类型安全的参数 / context 对象），不从另一个组件的文本输出用正则反向解析。（教训 #35, #37, #38）

**13. 外部数据先全收，再按需用——丢弃数据的隐性成本是额外的网络往返**
normalize/extract 阶段拿到的 API 数据，如果丢弃了某个字段，下游每次需要该字段都要再发一次 API 请求恢复。典型案例：PubMed 直接返回 pmcid 但被丢弃 → FullTextExtractor 每次都要额外查 DOI→PMCID；Unpaywall 返回 4 个 oa_locations 但只取 best → 被 CF 拦截后整条链路失败。外部 API 返回的结构化数据用 standard library 解析（XML 用 `fast-xml-parser`，JSON 用 Zod），不手写正则。NormalizedPaper 用 optional 并集承载差异化字段——optional 字段零成本，网络往返不是。（教训 #30, #31, #32）

**14. 看到连锁修补就追溯第一个决策——补丁螺旋 = 地基错了**
如果一个系统里有一串"功能"，每个都在修上一个的副作用，说明第一个架构决策就错了。诊断方法：假设去掉第一个决策，后面的"功能"是否全部不需要存在？如果是，第一个决策就是 bug。CiteMine 案例：Online 搜索管线若不断叠加加速补丁（缓存→预取→优先级队列→超时启发式→渐进展示），应反问"按需获取全文这个前提本身是否需要重审"。外部案例：OfficeCLI（CLI 封装 → Resident Server → Watch Server → Levenshtein → Batch → Raw 层，6 个"功能"全在擦第一个决策的屁股，10 万行里 1.6 万行纯架构补丁）。（教训来源：OfficeCLI 竞品调研）

**15. 在约束框内评估，不在真空中比较——SOTA 违反一条硬约束就等于零**
评估方案前先画约束框（成本、延迟、依赖、用户硬件、部署形态），框内帕累托最优才是答案。CiteMine 约束框：零 Python 依赖、CPU-only、体积 <250MB、<1s/页、离线可用——框内 Docling（表格 SOTA 100% 但 500MB+Python）/ MinerU（90.67% 但需 GPU）/ Marker（CPU 7 页 10min）各违反一条硬约束出局，最终 MuPDF+DocLayout-YOLO+TATR（82MB / 20ms/页 / 表格 95.8%）胜出——任何 benchmark 论文里都找不到这个解，因为没 benchmark 测这组约束。同理：DR 模型选型考虑每次研究总成本，Embedding/Reranker 考虑自部署 vLLM 显存。无约束的 benchmark 是真空中的球形鸡。（详见 `docs/research/2026-03-25-pdf-extraction-benchmark.md`、`docs/research/2026-04-06-docling-evaluation.md`）

**16. 积累领域知识，不积累工具知识——选能教你领域的方案**
选技术方案时，优先选让你积累可迁移领域知识的方案，而非工具特有 workaround。判断标准：换掉这个工具，踩过的坑还有价值吗？有价值（PubMed MeSH 体系、S2 citation graph、RRF 融合、BM25 调参；OpenXML numbering 模型）= 领域知识，换工具仍能用；废了（某框架 config 参数冲突、某 CLI `--prop field=page` 静默失败）= 工具知识。投入时间学前者。（教训来源：OfficeCLI 竞品调研——pitfalls 20+ 条全是工具 bug，officedit 的全是 OpenXML 结构知识）

**17. 能用用户已有条件就优先用——默认值按"谁付代价"决定**
如果某个操作可以利用用户已经具备的资源（浏览器 session、机构订阅、个人 API key、本地存储、本地算力、已登录的账号等），优先走这条路径而非系统侧兜一份。用户的资源对用户本人是"免费"的（他已经付过代价），系统替他走同样的事意味着系统付额外代价（API quota、带宽、法律/合规风险）。但这个原则的**默认优先级必须按部署形态（谁付代价）决定**：

- **用户付代价的场景**（本地开源版）：即使能利用用户条件，也要评估是否引入新风险（封账号、封 IP、触发反爬）。有风险时 opt-in + 默认兜底（先走安全路径，失败才用用户条件）
- **系统付代价的场景**（云端托管）：用户条件优先（用户已授权即代表愿意承担代价），系统资源兜底
  同一功能在两种场景下的默认配置可以完全相反。

CiteMine 案例：Browser Download Provider 优先级——本地版默认 `fallback`（API 管线优先、Extension 兜底，因其引入 IP/账号封禁风险），云端版默认 `primary`（Extension 优先省运营方 quota）；同理用户 API key / 本地 vLLM / 自有 PDF 库优先于系统侧。判断 checklist：(1) 用户已有什么条件？(2) 用它有什么额外风险？(3) 代价归属哪一边？详见 `docs/plans/2026-04-24-browser-download-design.md` §3.8。

**18. 能力矩阵判断法——独占某格才有理由存在，否则就是造轮子**
引入新依赖/provider/内核/模式前先画矩阵：(1) 列已有方案 (2) 列场景维度（用例/约束/失败模式）(3) 每格填"能/不能"(4) 候选放进去看是否独占至少一格。独占 → 有理由存在；非独占 → 造轮子。这方法不依赖领域知识、也抗营销话术（benchmark 数字放进矩阵会暴露"测的是哪一格、该格已有方案是什么"）。CiteMine 案例：Lightpanda 的"能"格（静态 HTML/SPA）全被 fetch/Patchright 覆盖 → 造轮子；Camoufox 独占 DataDome+CF 中档 → 有理由存在但 CiteMine 用不上（学术主战场是 CF Turnstile+机构鉴权）。适用：选 Provider/ORM/reranker/OCR/search source/infra，甚至开新项目。详见 `docs/research/2026-04-25-anti-detect-browser-evaluation.md` §6。

**19. 伪需求三问——独占的格子里需求得真实存在**
矩阵只看"是否独占某格"，但独占的格子里可能是伪需求。引入前再问三问：(1) 它号称解决的"问题"是不是用户系统的**正常状态**被贴上贬义标签？(2) 解决方案复杂度（依赖/磁盘/维护/锁定）是不是比原"问题"还大？(3) 资深从业者会不会觉得这是问题？三问 yes/yes/no → 营销陷阱。CiteMine 案例：HolyClaude（Docker 化 Claude Code 工作站）独占格子但三问全跪——装多工具是开发机正常状态、Docker Desktop 5GB+ 比 brew install 重 10 倍、资深开发不觉得是污染。**矩阵 + 三问配对**：独占+伪需求=营销陷阱，独占+真需求=值得引入，非独占=造轮子。配置/部署类工具额外启发：方案是"封装"（容器/镜像，依赖更新就失效）还是"延伸已有协议"（SSH/Git/HTTP，永久有效）——VS Code Remote SSH 是后者范式，HolyClaude 是前者反例。详见 `docs/research/2026-04-25-anti-detect-browser-evaluation.md` §5-6。

**20. 前提漂移检测——改变前提时必须追溯所有依赖该前提的下游决策**
系统中每个设计决策都隐式依赖某些前提。前提被后续改动废除但下游决策没同步更新时，系统处于"隐性不一致"——每个组件孤立看都正确，但组合产生非预期行为。极隐蔽：单次 code review 看不到，只在跨多 commit 追溯时暴露。**诊断方法**：某行为被修改（如搜索范围"只搜本库"→"搜全库"）时，立刻 grep 全项目所有依赖旧行为的代码和文档，逐条确认是否需同步更新。**预防方法**：关键前提变更时在 commit/PR 显式列出"受影响的下游假设"清单。CiteMine 案例：search_library 从第一天就搜全库（偏离"只搜 DR library"设计），但 per-library 物理复制/metadata/corpus overview 都假设"只搜本库"，2 个月后以"38% 存储重复"和"Unknown 作者"暴露。**这不是特定领域 bug，而是组合系统的固有属性**——"局部正确性不能组合出全局正确性"（形式验证称 compositionality problem，经济学称合成谬误，安全工程称 Normal Accident Theory），跨 5 个维度同构：跨时间（Linux CVE-2025-0927，9 年 3 commit）/ 跨组织（npm Shai-Hulud，4 产品信任链）/ 跨执行阶段（NGINX CVE-2026-42945，同一请求内）/ 跨文化（乌伯林根空难，TCAS vs 空管）/ 跨抽象层（Akari，git+fs+agent）。**启示**：单库内前提漂移靠 grep + commit 纪律防御；跨组织/文化的没有等价工具，最终防线是理解整条链路的人做最小权限配置（航空业经验：不消除组合风险，而在每个接口加独立交叉检查降低"所有洞对齐"概率）。5 个案例全文详见 `docs/research/2026-05-15-premise-drift-cross-domain-case-study.md`。

## 项目概况

**CiteMine** — 药学/生医研究者的跨源证据检索引擎（论文 + 领域数据库交叉检索）。纯开源，自用驱动，专注 Deep Research + 快速搜索。TypeScript（Hono + Drizzle + SQLite + LanceDB）。运行时：Node.js（tsx）。包管理器：**yarn**。

### 产品定位

**核心能力：** (1) 发现未知文献——跨库检索、全文获取、质量筛选 (2) 检索已有文献——段落级语义检索、证据溯源 (3) 跨源证据交叉验证——论文 + 临床试验 + 监管数据（FDA/ClinicalTrials.gov/PubChem/ChEMBL）

**快搜 vs DR：** 快搜 = 帮用户找到信息（evidence list + 简短回答）；DR = 帮用户理解一个领域（叙事综述，识别争论、裁决矛盾、加权证据）。DR 的价值不是"替你写综述"（生成的综述永远差一截——缺作者的判断力和品味），而是"替你读文献"——用 50 分钟完成一个月的文献阅读量，用户拿到地图后去做只有自己能做的事（跨领域推论、精读关键论文、形成自己的研究想法）。对标物：高年级博士生花两周做的 journal club presentation，不是 Nature Reviews 专家综述。

**运营模式：** 核心代码 100% 开源；高级全文 Provider + 期刊数据闭源（法律隔离 + 维护成本）；SiliconFlow 为默认一键 provider。不在 0 用户阶段实施商业化。详见 `docs/research/2026-04-10-commercial-model-revision.md`。

**差异化壁垒：** PDF 提取质量（`@citemine/docext`：MuPDF + PP-DocLayoutV3 + TATR + GPU 加速，跨平台预编译）/ 跨源关联智能 / 检索引擎质量（entity-aware FTS + RRF + Reranker）/ 高级 Provider + 策展期刊数据。

**设计原则：**

- 事实声明必须可溯源到原文段落；领域常识和分析性综合不要求引用
- 论文是存储介质，不做单篇阅读（通用 LLM 已商品化）
- 用户要可控性（语言、深度、范围、LLM），不是黑盒
- 检索基础设施模块化，为未来产品（AI 科研写作助手）留接口
- 设计决策由领域痛点驱动，不由技术可行性驱动

**不做：** AI 单篇阅读 / 论文 Feed / 学者画像 / 引用可视化 / 不参考 Python 旧实现

**DR 写作质量参考基线：** `docs/research/refs/` 内 4 篇高被引综述（Hou 2021 / Pardi 2018 / Mitchell 2021 / Lazebnik 2002）。

**用户画像：** 自己（药学本硕，主力测试者）→ 实验室同学 → 开源社区。

### 核心文档

- 实施总计划：`docs/plans/2026-03-13-implementation-plan.md`（Phase 索引、文件清单）
- 初始设计：`docs/plans/2026-03-12-initial-design-document.md`
- 调研报告索引：`docs/research/INDEX.md`
- 已完成计划归档：`docs/plans/completed-archive.md`
- 架构教训完整版：`docs/architecture-lessons.md`
- 最近 handoff：`docs/plans/2026-10-22-post-july-review-followups.md`（审查决定 / 已实施 / 待做）、`docs/plans/2026-10-21-query-understanding-followup.md`
- DR 评估与信息架构：`docs/plans/2026-04-27-dr-evaluation-report.md`、`docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`
- Provenance 追踪 handoff：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

### 当前进展

**阶段：核心引擎 + 前端 MVP + SEA 单 exe 打包已完成。10 月做了主分支整合、检索质量一轮、领域源扩展、浏览器连接器和本地提取质量修复。**

后端功能全部就绪；前端 MVP（快搜/DR/论文库/设置/onboarding 五页 + i18n + SSE 实时流）已构建并浏览器实测。完成清单（含 2026-06~07 与 2026-10 批次）见 `docs/plans/completed-archive.md`。

**最近完成（2026-10）：**

- **主分支整合 + AGPL-3.0**（10-20）：三条开发分支合入 main，Elasticsearch 实验撤除。`docs/plans/2026-10-20-main-branch-integration.md`
- **检索质量一轮**（10-16~18）：向量错配修复、正文重排、结构噪声过滤、同文去重、表格证据补全；日常运行时切到 Qwen3-Embedding-8B 文本模型。`docs/reports/2026-10-17-retrieval-quality-decision.md`
- **领域源扩展**（10-19~20）：9 个生命科学源 + CTIS / EUCTR / Drugs@FDA / EMA / Union Register 接入 MCP/CLI/DR。`docs/plans/2026-10-19-domain-expansion-implementation.md`
- **浏览器连接器**（10-18~20）：ScienceDirect 实下载验证、接入入库管线、HTML-first；Patchright 渲染回退退役。`docs/plans/2026-10-20-connector-html-first.md`
- **查询理解三轮**（10-21）：结构化拆解、概念组检索、planner 选型、在线零结果放宽。`docs/plans/2026-10-21-query-understanding-followup.md`
- **7 月后提交审查修复**（10-22）：入库门槛 Unicode 计词、DR 去重排、数据库指南拆分、实验残留清理。`docs/plans/2026-10-22-post-july-review-followups.md`
- **本地提取 P0 字形修复 + 阅读顺序 + CoreML 提速**（10-22，docext 0.3.x → 0.4.1）。`docs/reports/2026-10-22-pdf-glyph-repair.md`、`docs/reports/2026-10-22-coreml-layout-performance.md`

**下一步：** 见下文「当前决策」。

## 计划状态追踪

> 定期更新：已完成的移入 `docs/plans/completed-archive.md`，取消的标注原因，进行中的标注当前步骤。状态条目只写结论和指针，数字和过程写在被引用的文档里。

### 当前决策（2026-10-23 更新）

**10 月的投入在检索质量、领域源和本地提取质量；7 月定的三条主线（前端 polish / Phase 3 快搜领域面 / 开源准备）没有推进。** 当前开放的方向（先后顺序未重新排定）：

1. **课题反馈学习** — 用户 10-20 确认方向，从 F0 交互与标签起步，产品实现待启动。`docs/plans/2026-10-20-feedback-learning-roadmap.md`
2. **查询理解后续验收** — 冻结多语言问题集 + 新留出题、条件逐项证据核对、RCT 标成 article 等元数据问题。`docs/plans/2026-10-21-query-understanding-followup.md`
3. **前端 polish + 缺失页面** — 阅读页（PDF viewer + HTML fallback）、独立聊天页（结果页追问 10-25 已做）
4. **领域数据库 Phase 3** — 快搜接领域工具 + 独立证据卡
5. **开源准备** — `package.json` 去 `private` / 改名 / 加 `bin`。AGPL-3.0 已加（10-20）；patchright/playwright 与四个浏览器 provider 已删（10-23）
6. **Zotero 前端入口（用户 10-25 定为下一次做）** — 后端 import / export / sync / status / collections 已就绪，前端没有入口：论文库「从 Zotero 导入」、导出到 Zotero（论文库 / 快搜证据 / DR 参考文献）、同步、Zotero 连接状态。范围见 `docs/plans/2026-10-23-zotero-integration-followup.md`「下一步」第 4 条

### 进行中

- **前端开发** — `docs/plans/2026-06-04-frontend-fix-session-handoff.md`。MVP 完成（06-10）：五页 + i18n + SSE，浏览器实测。10-23 polish：DrPage 拆分（975 → 372 + `pages/dr/` 四文件，全部 <600 行）、settings/library store 并发去重（整页加载 settings 4→1 次）、provider 卡片 Test 按钮（复用模型发现端点）、快搜/DR 回放恢复真实问题、去掉 Demo 标题。**快搜体验（10-23 实测后修）**：检索完即推初排证据（首证据 21 s → 8 s，重排后原位替换）、证据正文去掉存储层的「标题 > 章节:」前缀并把章节作为独立字段（contexts 加 `section` 列）、卡片不再显示饱和的 1.00 分、引用 chip 点击高亮并滚动到右侧卡片（Inspect 仍开抽屉）、完成后收起状态日志、`remark-cjk-friendly` 修中文粗体。剩余：首证据仍受 planner 3 s + 检索 5 s 限制（更快只能换更快的 planner 模型，Settings → 模型角色）。10-23 下午：上传面板文案 i18n、取消≠失败、预设读取失败可见、详情页原文链接；`frontend/src` 纳入根 ESLint（`yarn lint` 两棵树都查）。**10-25 视觉与交互改版**（`docs/research/2026-10-25-frontend-competitor-ui-review.md`）：对照 Consensus / Perplexity / Elicit / Undermind / scite / OpenEvidence 截图后，全部颜色改为语义化设计令牌（`index.css` `@theme inline`，暖白纸色 + 钴蓝，紫色全去掉）并加浅色 / 深色 / 跟随系统；引用 chip 改为作者年份（`Molica 2025`）；快搜加自动增高输入框、IME 安全的 Enter、⌘K、答案标题与元信息、复制 / 重跑 / 转 DR、证据筛选、空回答说明；DR 指标块、报告目录、自动切报告；论文库 / 设置 / 引导页同步换肤，中文文案补齐；共享 UI 原语在 `components/ui.tsx`。浏览器实测通过。快搜回答模型空返回的根因（思考占满 max_tokens）已修，见「思考模式按角色默认」。**10-25 下午逐项点击复查**（同文档 §5.1）：流式 / 取消后的 `[E<n>]` 标签按 rank 渲染成 chip、⌘K 全选、去掉重复 H1、徽章布局、DR 假「新更新」、引文 tab 错误 + 重试、取消的部分回答提示。**10-25 晚 DR 报告引用渲染**：参考文献表原来被 Markdown 折成一段（装配时单换行拼接），改为每条一段并在前端按 `[n]` 前缀加 `id=ref-n` 与悬挂缩进（旧报告的同段多条也拆开）；正文 `[n]` 保留数字、渲染成 chip（悬停显示作者年份 / NCT 号 / 药名与标题），点击和点击参考文献条目都在右侧抽屉（`Layout` 的 `setDrawer`）打开出处：作者、期刊与分区、DOI / PubMed / 原始记录链接、被引用的段落（`dr_writing_facts` 冻结的 references）；试验引用的抽屉与文末「临床试验证据快照」卡片都显示冻结快照的事实（适应症 / 干预 / 设计 / 入组 / 申办方 / 起止 / 终点），有已发布结果时按组显示数值与组间统计（卡片只列主要终点，抽屉列全部并加不良事件表），没有结果时显示摘要；抽屉另有入排标准与关联发表，数据库记录显示冻结章节；快搜的 `[ctx-…]` chip 不变（用户 10-25：保留数字引用、chip 不带中括号、点击侧边看出处、试验卡片不能只有标题）。**10-25 晚续（用户点击复查）**：点引用时页面抽动的根因是 `Markdown` 的 react-markdown 组件表每次渲染都新建（新函数 = 新元素类型 → 整棵子树重挂载、Mermaid 图重画），改为 `useMemo`，快搜的引用上下文同样 memo；数据库记录（EMA / UniProt / Drugs@FDA / CTIS / EUCTR）不再直接展示 JSON，`DatabaseRecordView` 把字段值按文本 / 列表 / 表格 / 键值对排版（UniProt `{value, evidences}` 解包、子章节、行数上限、超大值折叠为原始数据），卡片与抽屉共用；试验结果按主要 / 次要 / 其他分组，统计写成「估计值 (95% CI), p, 方法」，>4 组转置，卡片有「查看全部结果与不良事件」进抽屉；报告页加载后顶部输入框折叠成一行（问题 + 用时/成本/agent/token + 状态 + 新研究），点问题展开、可收起；Drugs@FDA 标题品牌名去重。**10-25 晚全页面体验**（快搜实跑混合检索、论文库、设置、引导、英文、深色）：快搜模式切换的选中态太淡（我自己把默认的「混合」看成「本库」），`Segmented` 选中项改为强调色 + 描边；快搜回答列没有自己的滚动条，整页在外层滚动把证据面板带走，回答 `article` 加 `overflow-y-auto`；作者为 PubMed 格式「Barth RF」时 chip 显示成「RF 2024」，`surnameOf` 把末尾缩写识别为缩写并补测试；证据抽屉去掉饱和的重排分 1.00；论文库段落去掉存储层「标题 > 章节:」前缀（`stripContextPrefix`，读取路由）；`/papers/:id/similar` 遇 S2 429 原来报成 500，改为 429 `RateLimitError`（界面可重试）；论文库筛选无结果时显示「没有匹配的论文 / 清除筛选」而非「上传 PDF」；设置页 API Key 密码框加 `autoComplete=off` 与密码管理器忽略标记（我的浏览器被密码管理器弹层挡住，设置各分区只做了文本级检查）。后端改动需重新构建并重启 `dist/citemine.js` 才生效。**作者 / 期刊缺失（10-25 查明）**：库内缺作者 / 期刊的论文集中在 2026-09-27 的 bnct3 / bnct4 批量导入（68 篇缺期刊、43 篇缺作者）与 10-23 以前的本地 PDF 上传（本地元数据恢复 10-23 才加入），现行在线管线 10-19 / 10-24 共 356 篇只有 4 篇缺期刊、0 篇缺作者；唯一仍存在的缺口是浏览器连接器导入只带页面上的 DOI 与标题（10-18 测试下载 22 篇全缺），已改为导入前按 DOI 走 Crossref + OpenAlex 补齐。存量是否回填待用户决定。**10-25 晚运行后的问题栏**（同文档 §5.2，用户决定）：快搜与 DR 跑完后都折叠为只读问题栏（共用 `components/RunHeader.tsx`，「展开」标签可见，展开只读不可编辑），新问题统一从空白页开始（新搜索 / 新研究）；回放恢复检索范围；顺带修掉 `tsc` 10 个报错（设置页密钥框的 `autoComplete` 等属性原来被 `Field` 丢掉）。**10-25 晚设置页核对**（同文档 §5.3）：补上 S2 推荐扩展与模型能力匹配名两个缺失控件；联系邮箱 / 期刊分区移到在线检索，入库门槛 / 跳过图片随 OCR 并入「入库与提取」，DR 独立成「研究」组，保存接口随分节（`/settings/ocr` → `/settings/ingestion`）。`asRecord` / `readError` / `isAbortLike` 合并到 `lib/records.ts`、`lib/errors.ts`（用户决定全部迁移）。**10-26 出处抽屉统一**（用户 10-26：快搜与 DR 的证据卡片是两套，统一成一套；过长作者列表折叠）：快搜证据、追问证据、DR 参考文献都用 `components/SourceInspector.tsx`（`SourceView` + 两个适配器），抽屉标题只放标题，编号与页码进徽章行；`AuthorList` 超过 8 人折叠为前 6 人 + 展开，同名只列一次（库内 26 篇作者列表有重名，如 STEP 4 写作组与研究者名单），论文库详情同用；DR 引用段落改取同一事件 `evidenceChunks` 的完整段落（参考文献只冻结前 500 字）并按标题拆出章节，旧报告同样生效；新 DR 运行的论文参考文献另冻结 `chunkType` / `fulltextSource` / `pdfUrl`，PDF 链接规则收为 `Lib/StoredPdfUrl.ts`（原四处内联）。待做：阅读页 / 追问聊天 / chip hover 浮卡 / 目录 scroll spy / **每个快搜与 DR 生成一个标题**（用户 10-26：Word 导出与历史列表好看、好查找，后面做；目前导出标题取问题，DR 长需求取第一句，见 `docs/plans/2026-10-26-answer-copy-and-export.md` §8）/ **出处卡片「Q」徽章口径待用户定**：快搜证据显示的是综合档位 `sourceQuality`（影响因子 + 分区，tier 1–4），DR 参考文献与追问证据显示的是 JCR 分区，两者同标「Q」、提示都写「期刊分区」，Q1 期刊低影响因子时会显示 Q2 / **abstract_only 论文的 PDF 链接是死链**：`storedPdfUrl` 只排除 `html_api`，库内 111 篇 abstract_only 有 103 篇文件位置是网址，路由返回 404 / 段落前缀里的标题与论文当前标题不一致时（如 STEP 4：前缀到「…Obesity」为止，论文标题后面还有「The STEP 4 Randomized Clinical Trial」）拆不掉「标题:」前缀，正文开头仍是标题，原因未查
- **领域数据库接入** — 设计 `docs/plans/2026-07-20-domain-database-integration-design.md`；扩展 `docs/plans/2026-10-19-domain-expansion-implementation.md`、`docs/plans/2026-10-20-regional-regulatory-databases.md`。Phase 0 / 1a / 1b / 2 已完成并经 fresh DR E2E 验证（CT.gov + openFDA + RxNorm，typed reference 持久化 exact match，前端试验/FDA 卡）。10-19~20 新接 jRCT / PMDA / UniProt / HPA / PubChem / ChEMBL / Reactome / GEO / Open Targets + CTIS / EUCTR / Drugs@FDA / EMA / Union Register，CT.gov / FDA 分页与完整续读；10-22 数据库指南拆为原则常驻 + `database_guide` 按需。未跑 LLM DR 测试。**下一步 Phase 3**：快搜领域面 + 前端证据卡
- **检索质量** — `docs/reports/2026-10-17-retrieval-quality-decision.md`、`docs/reports/2026-10-18-text-model-daily-deployment.md`。已修：向量错配、标题干扰重排、结构噪声进候选、过早限制每篇段落数；日常运行时 10-18 起用 Qwen3-Embedding-8B 文本模型。**"直接相关率 > 80% 且保留来源多样性"未达成**（42 问开发集前十精确率 42.86%，判据为 AI 暂定标签，不是独立测试集）。下一步判据和复查入口见报告 §当前瓶颈
- **查询理解** — `docs/plans/2026-10-21-query-understanding-followup.md`。三轮已落地并在正式版验收（planner `deepseek-flash` 关思考、概念组检索、在线零结果放宽、答案模型可见标题与文献类型、`scripts/test-search-pipeline.ts` 22/24）。剩余：冻结问题集与留出题、条件逐项证据核对、"转述 ≠ 独立重复"、黑盒发现的元数据/提取问题
- **浏览器连接器** — 设计 `docs/plans/2026-04-24-browser-download-design.md`；验证 `docs/reports/2026-10-18-browser-connector-live-validation.md`；`docs/plans/2026-10-20-connector-html-first.md`。0.2.0 ScienceDirect 实下载两篇通过并接入入库管线（10-18）；0.4.0 HTML-first，不够格再回退 PDF（10-20）。10-23：机构代理域名改为弹窗设置项，EZproxy 域名通用还原（0.4.1）。剩余：Elsevier/T&F 之外出版商覆盖按需扩
- **Online 快搜速度优化** — `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5。MCP 指定源 p50=10-16s / 全源 p50=88s。6 项管线优化 + 06-21 acquisition 提速 + 10-18 Sci-Hub 镜像刷新与失败重试。剩余瓶颈非代码层面
- **本地 PDF 提取质量（库内抽检）** — `docs/reports/2026-10-22-library-visual-review.md`（30 篇目视：16✅/8⚠️/6❌，正文无丢失）、`docs/reports/2026-10-22-pdf-glyph-repair.md`、`docs/reports/2026-10-22-local-extraction-jats-eval.md`。**P0 符号静默替换已修**（docext 0.3.x：核对过的轮廓指纹 + 字形名 + Symbol 族编码，四轮 PMC JATS 学习，771 轮廓一致率 99.60%；乱码文字层回退 OCR）。**300 篇 JATS 评测后已修**：阅读顺序按版面模型 `readOrder`、断行连字符按本文用法再查词典，正文召回 0.960→0.977，表格邻接 F1 0.923→0.929。表格换行规则四版无净收益已回退（教训 #70）。**已入库论文重提取**（10-23）：开发用脚本 `scripts/reextract-works.ts`（逻辑在 `Services/Ingestion/Reextraction.ts`，保留 works 行只换证据块和向量），BNCT 库 57 篇 pdf_ocr 已重做（56 更新 / 1 勘误跳过，U+FFFD 516→17、断行连字符 496→53，XML/HTML 路径 299 篇不重拉），`docs/reports/2026-10-23-bnct-reextraction.md`；其余 468 篇 pdf_ocr 是否重做待用户决定。**剩余**（两份报告各有"下一步"节）：长尾字形按出版社扩 JATS 样本；P1 表格单元格换行拆行（无可靠信号，搁置）、文字行合并未标记；**跨整行单元格每列重复已修（10-25）**：纯数字 run 跨列时按列拆开、表内标题行与表注只写一次、标题跨列不得互相覆盖（覆盖曾静默丢字，现在记为 issue），300 篇 JATS 邻接 F1 均值 0.805 → 0.806，变化的 18 张表全部是「表内标题只写一次」与评分器把跨列单元格计入每列的约定之差，见 `2026-10-22-local-extraction-jats-eval.md` 同名节；库内论文需重提取才生效；P2 表头混入标题 / 横排表局部识别；P3 引文块后段落错位、表格框输给 content 框（556 张 1 例）
- **本地提取速度与内存（CoreML）** — `docs/reports/2026-10-22-coreml-layout-performance.md`。**10-22 已修（docext 0.4.0/0.4.1）**：版面模型改 ML Program + ORT 1.31 + 会话创建时固定批维度，1,097/1,215 节点 17 分区 fp32；版面 376–413 → 140–201 ms/页，CPU 后端 956 → 359 ms/页，常驻 5.5 → 3.2 GB，300 篇每篇中位 15.4 → 6.0 s，结果不变（教训 #71）。Windows / Intel Mac 留在 ORT 1.22。剩余：进程启动 5 → 12 s（CoreML 编译 17 分区，`ModelCacheDirectory` 可缓存，P3）；Linux 未实测；空闲释放会话、内存紧张回退 CPU 待评估
- **结构化全文提取质量（html_api，占库 71%）** — `docs/reports/2026-10-23-fulltext-path-audit.md`。当前 JATS 解析器正文召回与本地提取持平；库内存量明显更差，几乎全部是 10-17 解析器修复前入库。**10-23 已修**：JATS `floats-group` 与 Elsevier `ce:floats` 中的图注、表注写入正文（JATS 173 篇、Elsevier 实取 4 篇验证）。**决定（10-23）**：图片暂不提取、不保存，近期无多模态检索；图注、表注必须进索引。**决定（10-24）**：保留原有获取顺序与降级逻辑（单源重取已撤回），只改进各来源本身的提取与获取。**10-24 已做**：存量重处理入口 `scripts/reextract-works.ts --source html_api`（dry-run / 付费墙降级 / 并发与抓取缓存），已写入 60 篇更新、33 篇降为 `abstract_only`；付费墙预览判定与检索端出版社界面章节过滤；网页表格四处修复（Springer Nature 表格页、T&F 页内脚本数据、PLOS 文章 XML、Defuddle 删掉只含表格的短节）+ JATS `<alternatives>` 内表格。复核结论：网页正文与 JATS 持平（之前的 Nature 差距是指标偏差）；API 路由基本不丢表格，丢表格集中在网页入库的 147 篇（发现五的 Springer 结论已推翻）。**10-24 下午：逐来源表格/表题/表注/图注清查**（`docs/reports/2026-10-24-tables-captions-notes-audit.md`，真值为 PMC JATS；ACS/Wiley/MDPI/ScienceDirect 用户批准经浏览器与学校代理单篇实测）：修了 PMC 网页图表标签劫持章节与公式表格、Frontiers 图注、两段式表标签、Spandidos/MDPI 灯箱表格、Dovepress/arXiv 布局与公式表格、ACS 选择器、Wiley `<header>` 表题、JATS 附录与 back 区图表、floats-group 与 Elsevier 图表就位（按引用位置）、多 `<table>` 表格、图内替代文字、Elsevier `figures[]` 图注顺序；JATS 路由表格 241/241、图注 430/430。缺表格 147 篇已写入 139 篇（表格 0 → 435，1 篇因库内含补充材料方法保留原文）。**10-24 晚：OUP、RSC 浏览器实测 + Defuddle 三处静默改写**（同一报告"Defuddle 的静默改写"节）：图的重建对图注逐文本节点去重，所有网页来源的图注都会缺词，PMC 网页最重，已改为图注整体通过；出版社选择器内不再执行低分移除（它删的是含导航词的表题和短节），Silverchair 参考文献与 Figshare 预览改为显式删除；RSC 走 Silverchair 选择器，章节标题、图标签、表注字母已修；节名去掉 Markdown 转义；浏览器扩展注入的链接删除。上下标前后被插空格未改（检索分词不受影响）。**10-24 晚续：JAMA、Science/AAAS、LWW、BMJ Open 浏览器实测**（同一报告逐来源表）：JAMA 节标题、AMA 单表/单图无编号标签、图片签名链接，Science/SPJ 表题在表后，LWW 表注在 `<footer>` 里，均已修；JAMA 表注网页上本来没有；库里这些出版社的论文都是 PDF 入库，不涉及存量。HighWire（BMJ、eNeuro）表格点开才加载，HTTP 路由按 Springer Nature 单独表格页的方式逐张取回（实时对照 JATS 0 → 18/18），对 HTTP 403 的子站（bmjopen、jneurosci）照旧落到 PMC JATS / PDF。**10-24 晚：Elsevier API 正文召回 + 浏览器付费墙样本**（同一报告两节）：40 篇对照 JATS，正文段落 99.1% → 99.7%（节外段落与 Lancet "Research in context" 栏、附录、多段表格、表格来源已修，剩余为比对假象）；付费墙预览（Wiley、T&F）与短页都被连接器判定拒收，有权限的 Lancet 全文正确收录。**10-24 夜：Cell Press / The Lancet 网页**（同一报告同名节）：两站改走 `section#bodymatter` 选择器，引用内嵌的参考文献预览、作者块、AI 摘要控件、图表控件不再进正文，Cell 表题移到表前，Lancet 表注字母并入注文；Atypon `div[role=paragraph]` 里的引用链接改为受保护（Science 的引用编号原被 Defuddle 改成它自己的脚注序号）。顺带查出网页提取两层字数判断少算正文（表格、链接、图注占位），改为按门槛计法数还原后的文本；门槛去标签正则误吞 "p < 0.001 … >" 一并修。后果：网页短文不再靠页面杂项凑过 1,000 词，归入方案 C。**待做**（两份报告末"下一步"）：网页路径存量重处理（图注去重；PMC 网页约 157 篇等，待用户决定）；CMAJ 未实测；其余批次（Springer 257、PMC 107、Elsevier 约 351，Elsevier 存量也缺上述正文）；ACS/Wiley 已写入 12 篇经连接器重取；上下标空格；旧 Springer 页面 Open Access 许可声明入库。`2026-10-18-fulltext-channel-audit.md` 的 `requirePdfText=true` 一段已过期
- **DR 成本优化** — `llmRoleAssignments` 基础设施就位（06-23，按角色解析 LLM）；Semaphore(3)：$37→$7；10-21 一键 SiliconFlow 配置已给 planner 配快模型。剩余：其余角色配便宜模型
- **DR Writer 综合分析** — `docs/plans/2026-05-07-writer-context-bloat-analysis.md`。待优化：Context 膨胀（单 step 265K / total 9.3M tokens，topK 降级 / 摘要模式）+ 写作时间占比过高（60min）。chunk 长度上限、MiMo tool call 格式已修
- **Handoff Notes 作为研究产物** — `docs/plans/2026-05-07-handoff-notes-as-research-artifact.md`。(1) 前端 Research Notes 折叠面板 (2) section 重写 context。随前端 DR 页
- **HTML 提取内容前端展示** — `docs/plans/2026-05-06-html-content-display-notes.md`。PDF 走 viewer / HTML 走 Markdown 渲染（按 `fulltextSource` 切换）。随前端阅读页
- **打包与分发** — `docs/research/2026-04-01-single-executable-packaging.md` §Session 3-5。L1+L2+L3(SEA) + CI 完成（06-18~19），只发 SEA 单 exe 三平台；docext 改 npm trusted publishing，0.4.1 已发布（10-22）。剩余见「当前决策」开源准备
- **Docker 兜底分发 + 远程后端** — `docs/plans/2026-04-24-deployment-forms-and-defaults.md`。决策（06-18）：原生 zip 主分发，Docker（linux-x64 后端镜像）兜底跑不了原生的平台。落地待前端成熟：Hono 托管 `frontend/dist` + Dockerfile + data 卷 + bind `0.0.0.0`
- **代码保护 + Native 核心模块** — `docs/research/2026-04-24-code-protection-and-distribution-strategy.md`。OCR 已提取为 `@citemine/docext`。检索 + 文本处理 native 迁移待评估
- **商业模式与分发形态再评估** — `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md`。单次 DR ¥3-5（LLM 81%）。方向：开源 + BYOK + 学术服务订阅。条件：前端完成 + 前 10 用户反馈
- **课题反馈学习** — `docs/plans/2026-10-20-feedback-learning-roadmap.md`；调研 `docs/research/2026-10-20-feedback-learning-asreview.md`。用户 10-20 确认方向；调研及小规模机制复现完成，F0 交互与标签 → F1 学习原型 → F2 课题队列，产品实现待启动。约束：零 Python 依赖 + SEA 分发
- **遥测 + 用户反馈收集** — `docs/plans/2026-06-30-backlog-design-notes.md`。Sentry + Mixpanel + 自建 Tracer。先收集，opt-out 后加
- **日志 / Tracing 埋点策略复审** — `docs/plans/2026-06-30-backlog-design-notes.md`。trace event optional chaining 未启用时静默；待统一 log/trace 取舍 + module 覆盖 + attrs taxonomy
- **前端聊天 + 追问** — `docs/plans/2026-10-25-follow-up-questions.md`（设计记录在 `2026-06-30-backlog-design-notes.md`）。**结果页追问 10-25 已做**：复用 DR `runAgentLoop` + 库工具（不引 Vercel AI SDK），后台任务 + SSE，`followups` 表持久化；一页内编号唯一（快搜证据 rank 固定、DR 跳过参考文献号）；答案下方小按钮、追问框、选中文字引用追问；每个答案可复制 / 重新生成（快搜原地重跑同一 id；重新生成删除其后的追问，二次确认），快搜每个答案可转 DR（用户 10-25 决定）。剩余：独立聊天页（同一循环）、DR 追问接数据库工具（等领域证据卡）。**复制与导出（10-26 用 research-driven-design 调研 + 讨论定稿，三阶段 10-26 全部完成）**：`docs/plans/2026-10-26-answer-copy-and-export.md`（调研 `docs/research/2026-10-26-answer-copy-and-export.md`）——复制双写 Markdown + HTML；一键导出 Word（docx + docx/html，含追问，Mermaid 转 PNG），不做 PDF；参考文献单独导出 RIS / BibTeX（后端用 works 完整题录，以后可与 Zotero 集成联动，见 Zotero 复查文档下一步 5）；三阶段实施。阶段 1：`frontend/src/features/export/`，四处复制按钮写 text/plain + text/html，DR 追问沿用页面编号，报告参考文献每条一段；真实粘贴矩阵待用户确认。阶段 2（10-26）：顶部问题栏「导出 Word」，宋体 + Times New Roman（用户 10-26），在 Word 中逐页实看后修了标题、字体、表格行距、同一论文多次列出；Notion 粘贴实测（标题、粗体、表格、DOI 链接都保留）。阶段 3（10-26）：`POST /api/papers/citations` + 快搜证据面板 / DR 参考文献标题旁的「导出参考文献 ▾」，经 Debug Bridge 用 Zotero 10 自己的导入器只解析不保存地核对（40 篇抽样 + 两次真实导出）。**待做**：库内 12/2119 篇标题存的是转义 HTML（`&lt;i&gt;in vivo&lt;/i&gt;`，来自 PubMed / Crossref），应用内与 Word 导出原样显示，应在入库时解码并回填存量（导出 RIS / BibTeX 已自行解码）
- **DR 质量回归修复 + 稳定性** — `docs/research/2026-05-12-dr-quality-regression-investigation.md`。一轮（06-04）+ 二轮稳定性（06-23~25）完成，06-23 E2E 18/22 零 crash。未修：evaluator 阈值（不紧迫）
- **DR 信息架构与跨题型适应性** — `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`。07-23 已实施并通过 fresh E2E（9 节 / 25 refs / Unknown·重复 DOI 为 0）。残余：篇幅超 editorial ceiling、少量 table/prose replay、成本约 $81
- **DR 实测复盘与改进（10-24）** — 复盘 `docs/research/2026-10-24-dr-semaglutide-run-review-and-next-steps.md`；文风对比与规则清理 `docs/research/2026-10-24-dr-writing-quality-vs-human-reviews.md`；**修复追踪 `docs/plans/2026-10-24-dr-fix-tracker.md`**。用户 10-24：复盘条目全部做；评价金标准是与优秀人类综述对比；可用性披露归集到单独一章；少用代码限制、语义交给 Reviewer。已做：删 7 月单题正则门禁、来源规则拆为核心 + 按需领域层、写作 Prompt 按人类综述翻新（Revision 同规则）、"数据与证据可用性"一节、07-27 Phase 4（结构化 issue + disposition，代码不强制）、DailyMed 原研标签与再包装标记、同来源数值先查行列、论文检索进台账、产品内阶段续跑。验证用冻结写作回放（`outputs/semaglutide-20261020/dr-test/writer-replay-input.json`），未跑完整 E2E。剩余见追踪表
- **DR Research provenance / 方法透明度（暂缓）** — 同上 §7。候选两层方案需先比较 Run Manifest、persisted events + projection、versioned run record。当前不实施、不 E2E
- **DR 引用广度** — `docs/research/2026-10-24-dr-citation-breadth-review.md`。10-24 诊断修正：库大小已不是瓶颈（库 ≥138 篇时引用停在 66–84，BNCT 189 篇只引 38%），瓶颈在写作侧（每位点 1.16 篇引文对 Hou 2.25、`search_library` 页面小且无每篇上限、写作者看不到库清单）。已做（10-24）：写作检索页面下限 10 块、每篇 1 块（A）、每节库内论文清单（B）、`get_references` 共引排序与引文扩展列为核心步骤（C）、写作结构改为"先概括再锚定"（用户决定，更接近人类综述）、摘要名下点名正文节的问题进修订且修订循环至多 3 轮。五次 BNCT 写作回放：引用 76 → 94 篇、每句引用 0.61 → 0.81、并引位点 15% → 24%；代价是正文 8,971 → 10,457 字、表格 1 → 6。C 等完整 E2E。 **图表（10-25）**：报告可带 Mermaid 图（flowchart / graph / timeline / quadrantChart / mindmap），大纲阶段规划（每节可选、≤3 张），节写作者画出，代码管二值规则（白名单、≤12 节点、标签 ≤24 字、图注带引用、`mermaid.parse`，`Lib/Mermaid` 用 jsdom 只在导入期间），审稿人 D1 判断图是否多余、修订可按其意见删图，装配时图注重编号，前端 strict 模式渲染并随主题。BNCT 回放 3 规划 / 3 画出 / 审稿删 1，`docs/research/2026-10-25-dr-figures-mermaid-evaluation.md` §5.1。数值图待 Phase 2。旧条目"搜索覆盖率不足（researcher 选择性 + evaluator 阈值）"已过期
- **代码全面审计** — `docs/research/2026-05-29-comprehensive-code-audit.md`（127 条：06-03 修 57，10-23 再修 30，另 19 条已被后续工作覆盖；剩余是结构性项——15 个超 600 行文件、Registry 层级、daemonFetch 泛型——和按设计保留项，见文档 10-23 进展块）；7 月后提交审查 `docs/research/2026-10-21-post-july-commit-review.md`
- **Zotero 集成复查** — `docs/plans/2026-10-23-zotero-integration-followup.md`。10-23 在 Zotero 10 实测后已修：export 返回值双重编码、集合归属改 `setCollections`、按 DOI/标题查重、三个动作接受 `libraryId`、附件选择排除 pdf2zh 派生件、sync 游标带 `Zotero-Server-ID`、abort 信号贯穿；新增 CLI `zotero export`。写入路径暂只用 Debug Bridge 3.0.1（Zotero 7–12），本地写 API（≥10）待定。剩余：无 PDF 条目仅元数据入库与「摘要入库方案 B」一起决定；MCP `import_from_zotero`；前端入口下一次做（用户 10-25，见「当前决策」第 6 条）
- **库作为标签的界面** — `docs/plans/2026-10-25-library-tags-ui.md`。第一步（10-25）已实施：去掉全局库切换器，论文库页全库列表 + 库标签 + 按库筛选，上传 / 快搜范围 / 在线入库目标在用时选库（用户库优先、DR 运行分组在后），最近查询跨库带库标签；后端 `libraries.origin`、跨库列表与统计、查询范围。**第二步待拍板**：DR 运行改为打运行标签而非建库、允许无库论文（先改孤儿清理）、`queries.library_id` 允许为空；文档里列了前提漂移核对清单
- **7 月后提交审查后续** — `docs/plans/2026-10-22-post-july-review-followups.md`。已实施 10 项（10-22）。10-23 又做了：Lib→Services 三处反向引用（`ShortTags` / `WorkIdentity` 移入 Lib，`Lib/Daemon` 改为 `src/Server`）、代理域名配置化、健康检查 search 改报「未探测」。待做：入库门槛方案 C（正文检测与短文取舍拆分）+ 摘要入库方案 B；MCP `search_library` 是否保留重排；旧向量库重建前入库回滚（用户决定暂不处理）

### 持续

> 没有"完成"状态的长期任务。周期性执行，每轮结果追加到对应文档。

| 计划             | 文档                                                           | 节奏与方法                                                                                                                                                                                                                            |
| ---------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **社媒痛点调研** | `docs/research/2026-04-14-social-media-pain-point-research.md` | **触发**：每次功能上线前搜一轮。**方法**：Playwright 自动访问小红书/知乎/Reddit。**进度**：第二轮 50 篇（2026-05-08）。核心发现：引用幻觉 56% 提及率（第一痛点）/ 验证开销=自己做（30%）/ 中文 DIY skill 生态爆发。下一轮：前端上线前 |
| **竞品复查**     | `docs/research/2026-10-20-competitor-recheck.md`               | 最近一轮 2026-10-20。配合调研纪律的已调研清单                                                                                                                                                                                         |

### 搁置

| 计划                              | 文档                                                          | 原因                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 中文注册/监管源（ChiCTR / NMPA / CDE） | `docs/plans/2026-10-20-regional-regulatory-databases.md`   | 2026-10-20 实测：HTTP 405 / 412 / JS 安全挑战，没有可用的官方查询路径。不注册空 provider，不用 CT.gov China 记录冒充                        |
| Cloud-First 战略                  | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`         | 2026-04-10 修正：技术架构部分恢复参考价值；摩擦转化漏斗仍废弃（详见 `docs/research/2026-04-10-commercial-model-revision.md`）               |
| Go-to-Market 策略                 | `docs/plans/2026-03-30-go-to-market-strategy.md`              | 2026-04-10 修正：多渠道分发（npm/MCP/OpenClaw/Docker）恢复参考价值；数据飞轮仍废弃                                                          |
| Provider 插件化                   | `docs/research/2026-04-01-provider-plugin-architecture.md`    | 2026-04-10 修正：不做 Open Core，但高级 provider 独立包/仓库（法律隔离 + 维护成本），核心代码单仓库开源                                     |
| Phase 7 OHR-Bench 评测            | `docs/plans/phase-7-ohr-bench.md`                             | 召回效果已满足当前需求，后续需要量化改进时再启动                                                                                            |
| Electron 打包                     | `docs/plans/2026-03-14-electron-architecture.md`              | 功能开发优先，桌面分发延后；打包方案见单文件打包调研                                                                                        |
| API 文档                          | `docs/plans/2026-03-14-api-documentation.md`                  | 前端开发前再写                                                                                                                              |
| 期刊推荐                          | `docs/plans/2026-03-24-journal-recommendation.md`             | 数据已就绪（本地 23,442 本期刊），自用功能，优先级低                                                                                        |
| Query Routing + Library Analysis  | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据，手动选快搜/DR 够用；Library Analysis 等前端上线后评估                                                               |
| **存量 chunk 清洗方案**           | `docs/plans/2026-05-06-chunk-cleanup-design.md`               | DB 已重建（空库），存量问题暂不存在；projection_version 惰性重投影机制仍有长期价值。前端 PDF 阅读页后继续                                   |
| Cross-contamination（跨查询污染） | —                                                             | 同 library 旧查询论文被新查询召回（rerank=0.064 仍出现）。待评估：per-query 隔离 / library auto-cleanup / rerank 最低阈值                   |
| CLI `dr status` UX 差             | —                                                             | 前端上线后 CLI 监控需求消失                                                                                                                 |
| Provenance funnel `citedInAnswer` | —                                                             | funnel 前半段 + 后半段 2/3 已完成。剩余 A5 需解析 LLM 引用标记 + funnel dump 时序后移。可观测性增强，不影响功能                             |
| MuPDF stderr 警告噪声             | —                                                             | native addon 内可通过 `fz_set_warning_callback` 重定向。P3                                                                                  |
| Watermark detection v2            | —                                                             | PPV3 布局检测已排除 header/footer/page-number，前缀检测升级不紧迫。P4                                                                       |

### 放弃

> 明确不做。记录原因避免未来（包括未来的自己）重新考虑。

| 计划                                        | 文档                                                          | 放弃原因                                                                                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elasticsearch 检索后端                      | `docs/plans/2026-10-20-elasticsearch-retirement.md`           | **2026-10-20 用户确认放弃**。同语料严格 Precision@10 与原后端持平（32.69%），混合检索 P50/P95 +51%/+57%，另加独立服务 + JVM + 增量同步工程量。质量提升来自向量/提取/过滤/重排修复，与 ES 无关。代码已删 |
| Patchright 内置浏览器渲染回退               | `docs/plans/2026-10-20-browser-fallback-retirement.md`        | **2026-10-20 退役**。慢且绕过 CiteMine Connector；两条渲染分支与 Settings 开关已删，`browserFallback` / `capsolverApiKey` 保留为被忽略的旧字段。全文获取走 HTTP 抽取 / Europe PMC XML / PDF / Connector |
| Benchmark 评测（LitQA2/LAB-Bench/PubMedQA） | `docs/research/2026-03-29-academic-agent-benchmark-survey.md` | **2026-04-24 确认放弃**。类目错配：benchmark 测单问-单答事实 QA，CiteMine 价值在多段叙事 + 可溯源 + 跨源关联，无标准答案可判分（详见第一原则 #15）。改用：自用信号 + 实验室盲评 + 20-30 query 固定回归集 |
| Google Scholar / arXiv 浏览器 / S2 浏览器搜索、Patchright 浏览器下载 | `docs/research/2026-04-15-google-scholar-investigation.md` | **2026-10-23 代码已删**。Google Scholar 所有自动化方案不可靠（JS 渲染 + reCAPTCHA + IP 检测，业界方案本质是代理池），与现有 7 源高度重叠；另外三个是 API/Connector 已覆盖的浏览器兜底。patchright/playwright 随之移出依赖；旧设置和预设里的这些条目在读取时被静默丢弃 |
| `serve --config` 只接受 JSON                | —                                                             | dev-only 场景，自己转 JSON 即可，不值得支持 .env 解析                                                                                                                                                    |

### 已完成

完整清单见 `docs/plans/completed-archive.md`。

## 架构约束

### 技术栈

- 运行时：Node.js（tsx），**不使用 Bun**；包管理器：**yarn**
- 存储：SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis/Postgres/消息队列/Elasticsearch**（ES 2026-10-20 实验后放弃，见「放弃」表）
- ML 推理：Embedding（默认 Qwen3-VL-Embedding-8B；日常运行时 10-18 起用 Qwen3-Embedding-8B 文本模型，见 `docs/reports/2026-10-18-text-model-daily-deployment.md`） + Reranker (Qwen3-Reranker-8B) + LLM 通过 API（SiliconFlow 默认，本地 vLLM 可选）
- 本地 OCR：`@citemine/docext` npm 包（C++ native addon），内含 ORT DML (PPV3 布局检测) + NCNN Vulkan (TATR 表格) + MuPDF (PDF 渲染/文字/图片提取) + stb_image (图片编码)
- 图片 embedding：`provider.supportsVisual` 自动检测。VL 模型（Qwen3-VL-Embedding）发送图片+文本联合 embedding；纯文本模型（OpenAI/SiliconFlow text embedding）静默跳过 visual_embedding，仅 embed caption 文本。图片文件始终保存在 `data/media/`（结构化全文路径例外：2026-10-23 决定不提取、不保存图片，图注与表注以文本入索引）

### 本地 OCR 管线（`@citemine/docext` npm 包）

```
PDF 文件
  ↓
MuPDF C API (native addon, sync)
  ├─ 页面渲染 → raw RGB buffer (~12ms/page)
  ├─ 结构化文字 → blocks[] + textLines[] (PDF coords)
  └─ 嵌入图片提取 → JPEG 保存到 data/media/ (原始分辨率)
  ↓
PP-DocLayoutV3 (ONNX Runtime + DML / CoreML ML Program / CPU, async)
  ├─ 25 类别检测 (~39ms/page GPU)
  └─ 排除 header/footer/number → 表格/图片/文本分类
  ↓
TATR (NCNN + Vulkan/Metal/CPU, async)
  ├─ 行/列/表头/spanning cell 检测 (~25ms/table GPU)
  └─ MuPDF 文字中心点匹配 → Markdown 表格
  ↓
PostProcessor → ParaSplit → TextAssembler → ContentRegion[]
```

**包结构**：`packages/docext/`（独立 npm 包 `@citemine/docext`），GitHub Actions 跨平台预编译（win-x64 / darwin-arm64 / darwin-x64 / linux-x64）
**模型文件**：`resources/models/`（pp_doclayoutv3.onnx + tatr-structure/\*.ncnn，Git LFS 追踪）
**GPU 自动检测**：有 GPU 用 GPU（DML/Vulkan/CoreML/Metal），无 GPU fallback CPU。`CITEMINE_FORCE_CPU=1` 强制 CPU。macOS arm64 / Linux 用 ORT 1.31（CoreML 走 ML Program，会话创建时固定批维度）；Windows / Intel Mac 留在 ORT 1.22，行为不变（`docs/reports/2026-10-22-coreml-layout-performance.md`）。

### Library 数据模型（Tag 模型，2026-04-30 重构）

**论文全局唯一，Library 是标签**（Zotero collectionItems 模型）。一篇论文可以属于多个 library。

```
works (id, ...)                    ← 全局唯一，一篇论文一行
library_works (library_id, work_id) ← junction table，多对多
evidence_objects (work_id, ...)    ← 只有一份
retrieval_views (work_id, ...)     ← 只有一份
LanceDB: embeddings (workId, ...)   ← 一份向量，无 libraryId 字段
queries (library_id, ...)          ← 一对一，查询属于一个 library（保留）
```

- `add_to_library` = INSERT junction 行（零数据复制）
- `remove_paper` = DELETE junction 行（论文本身不删）
- `deleteLibrary` = 删 junction 行 + 孤儿 works 启动时清理
- 快搜按用户选择的范围过滤：全部论文或某个库（workId IN 多库 subquery），DR 搜全库（不过滤）；`queries.library_scope` 记录是否全库，`library_id` 在全库时是在线论文的入库目标
- `libraries.origin`：`user` 用户建的，`deep_research` 每次 DR 运行建的论文集；界面选库时分组、用户库优先
- **界面不再有全局「当前库」**（2026-10-25）：论文库页默认全部论文带库标签并可按库筛选，上传与快搜在需要时选库，最近查询跨库。守护进程的「当前库」只剩 CLI / MCP 在用。设计与第二步（DR 不建库、允许无库论文）见 `docs/plans/2026-10-25-library-tags-ui.md`
- LanceDB ANN 过滤用 workId BTree 标量索引（pre-filter）
- 启动时自动 compaction（`table.optimize()`）回收 Lance 版本碎片

### 检索管线

```
用户问题 → Planner（coreEntities + 跨语言 rewrites）→ FTS(AND/OR + entity-only) + ANN 双路召回 → RRF 融合 → 正文质量过滤/对象去重 → Reranker 全候选打分 → 按重排分数选择每篇最多两段（快搜）→ Evidence → 流式回答
```

### 依赖方向

```
@citemine/docext (npm) ← Lib/ ← Providers/ ← Services/ ← Routes/
```

严禁反向。Native addon 通过 `Providers/OCR/LocalExtractor.ts` 封装（import `@citemine/docext`），其他模块不直接引用 native 包。Provider 逻辑不入侵编排层，所有 provider 通过 `Lib/ProviderRegistry.ts` 注册，禁止 switch/case dispatch（例外：LLM / Embedding / Reranker 三个 ML factory 按类型穷举分发，未知类型必须 throw），禁止动态 import（例外：`Lib/Logger.ts` 懒加载 pino-roll、`HtmlContentExtractor.ts` 懒加载 defuddle，两者启动开销大且不在核心路径）。

### 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，通过 `Services/*/Repository.ts` 操作
- SSE/timing/abort 通过 `Lib/PipelineContext.ts` 集中管理
- download+OCR+embed 管线统一在 `IngestionPipeline.ts`，不在其他地方重建

### LLM / Embedding / Reranker 配置

Provider 模式（Cherry Studio 风格）：一个 Provider = 连接配置 + 内嵌 models[]。Embedding / Reranker 自包含（无 connectionId 间接引用）。

配置源分层（2026-04-25 重构后）：

| 层          | 位置                                                    | 内容                                        | 何时读取                       |
| ----------- | ------------------------------------------------------- | ------------------------------------------- | ------------------------------ |
| 空模板      | `src/Lib/DefaultSettings.ts` `DEFAULT_RUNTIME_SETTINGS` | schema 完整、credentials 全空               | 仅 seed / `settings reset`     |
| 运行时数据  | DB `settings` 表                                        | 用户实际配置（含 credentials）              | 每次 `getSettings()`           |
| 用户预设    | `${DATA_DIR}/presets/<name>.json`                       | 完整 RuntimeSettings 快照（含 credentials） | `preset apply` / `preset save` |
| Bundle 资源 | `resources/model_capabilities.json`                     | OpenRouter 模型能力快照（只读）             | ModelCapabilities fallback     |

**强制约束：**

- 运行时代码禁止直接读 JSON 文件，**例外**：`ModelCapabilities.ts` 的 cache→bundle 加载、`preset apply --file <path>` 用户主动触发
- 所有组件通过 `getSettings()` 读取运行参数
- Git 不追踪 `presets/`（在 `.gitignore`）；用户预设文件含凭证，永远只在用户磁盘上

模型能力（context window / pricing）两层加载：`${DATA_DIR}/model_capabilities.json` cache → `resources/model_capabilities.json` bundle；两者都不可读时为空并 warn（token 预算与成本估算关闭）。启动时后台从 OpenRouter 刷新 cache。

**思考模式按角色默认（2026-10-25）**：模型条目的 `thinking` 字段缺省时，`resolveAllRoles` 填入角色默认——快搜三角色（planner / answer / summarizer）关、DR 四角色开；条目三态「开启 / 关闭 / 不配置」：前两者对 OpenAI 兼容端点直接发送 `thinking: {type}`（不按主机白名单），「不配置」不发参数、随模型默认；没选过的条目按角色默认（界面显示为「开启/关闭（默认）」，只给 DR 用的条目显示开启）。原因：这些模型的推理 token 计入 `max_tokens`，大证据提示词会把 16K 预算全部用在推理上、正文为空（教训 #73）。回答阶段遇到空流会抛 `ProviderError`（附 finish_reason），不再把空答案标成 done。

**`CITEMINE_API_KEY` 环境变量**：这是 **SiliconFlow 一键配置快捷方式**，不是 HTTP 认证 token。Daemon 启动时检测到该 env var 后自动创建/更新 SiliconFlow provider，将 apiKey 填入 LLM providers + Embedding + Reranker 配置。用途是让用户只需设一个 key 就能跑通全部 ML 管线。详见 `src/Server.ts（原 Lib/Daemon.ts）` 和 `docs/plans/2026-04-09-distribution-design.md` §4。**不要将其误用于 HTTP 路由鉴权**。

### API 设计原则

- **两个动词**：读取用 GET，资源标识放路径（`/:id`、`/:id/stream`、`/:id/pdf`）；一切写入和动作用 POST + body（`/:id/cancel`、`/:id/respond`、`{ action: "list" }`）。不用 PUT / PATCH / DELETE，不把动作塞进 HTTP 动词（2026-10-23 修订，原规则"POST 处理一切、不用 URL params"与实际路由不符）
- **前端全权负责编辑**：GET 拿完整对象 → 用户编辑 → POST 完整对象覆盖
- **Zod 验证一切**：`zValidator("json", schema)` 中间件，handler 里零 `as`
- **后台任务**：长任务通过 `Lib/TaskRegistry.ts` 运行，SSE 只是观察者，断开不取消任务。`cancelTask(taskId)` 是唯一取消方式

详细端点列表见 `docs/api-endpoints.md`。

### 性能 SLO

首条证据 < 5s (p95)，Local 完成 ≤ 30s，Online 完成 ≤ 60s，证据展示不被回答生成阻塞。

| 模式                | 当前实测                    | SLO 目标 | 瓶颈                                          |
| ------------------- | --------------------------- | -------- | --------------------------------------------- |
| Local 快搜          | **9.1s** (p50)              | ≤ 30s    | planning 4.5s + reranking 3.1s                |
| Online 快搜         | **88.3s** (p50)             | ≤ 60s    | fulltext API 超时 + Sci-Hub 延迟              |
| 本地 PDF 提取 (GPU) | **2.7s** / 11 页            | —        | PPV3 DML 39ms/page (60%)                      |
| 本地 PDF 提取 (CPU) | **7.4s** / 11 页            | —        | PPV3 CPU 575ms/page                           |
| 本地 PDF 提取 (CoreML) | **~3s** / 12 页（docext 0.4.0） | —        | 版面 ML Program 179–213 ms/页；进程首篇预热 16 s      |
| Deep Research       | **90 min** (2026-06-04 E2E) | 未定义   | 30 min 调查 + 60 min 写作；写作占比过高待优化 |

### Electron 运行时约束

SSE 必须用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`；`@hono/node-server >= 1.19.10`；`better-sqlite3` 需 `@electron/rebuild`；`.node` 文件必须 `asarUnpack`；绑定 `127.0.0.1`，`requestSingleInstanceLock()`，`contextIsolation: true`。


## 编码原则

### 类型安全：Zod 是唯一类型来源

- `tsconfig.json` 必须 `strict: true`，禁止 `any` / `as any` / `@ts-ignore`
- ESLint 必须包含 `@typescript-eslint/no-explicit-any: error`
- 定义 Zod schema → `export type T = z.infer<typeof schema>` → 函数签名用 `T`
- 外部数据入口（JSON.parse / DB / 文件）：`schema.parse(data)` 一次验证，后续全程类型安全
- 对象合并/转换：先 spread，再 `schema.parse()` 验证结果
- Route 验证：`zValidator("json", importedSchema)` + `c.req.valid("json")`，handler 里零 `as`、零手动校验
- LLM 输出：`jsonrepair` → `JSON.parse` → lenient schema（全 `.optional()` + `.passthrough()`）→ 业务 schema

**禁止模式（发现必须修正）：**

1. `Record<string, unknown>` 代替真实类型
2. `as unknown as T` 双重转换
3. 手写 interface 重复 Zod schema
4. `JSON.parse(...) as T` 无验证
5. 手动 null 检查代替 schema 约束
6. Route 文件内重新定义 schema（应引用 `Types/` 目录导出的 schema）
7. `as Record<string, unknown>` 绕过类型窄化
8. 手动对象拼装不过 Zod parse

### 错误处理

**两种合法方式：** throw（不可恢复错误）或 `Result<T>`（预期失败、provider 降级）。

**禁止：** `catch { return defaultValue }`、空 `catch {}`——掩盖错误而非修复。唯一例外：顶层 HTTP handler 可以 catch 并返回 error response。

**业务降级（允许）**：Provider 级联（Unpaywall→SciHub→WileyTDM）、检索降级（ANN→FTS-only）等有明确策略优先级的备选路径。每次降级必须 `console.warn` 记录原因。

**Fail fast**：配置缺凭证 → 加载时 disable + warn；参数非法 → 入口 Zod 拒绝；依赖不可用 → preflight 报错。

**重试**：外部 API 调用用 `withRetry` 指数退避，耗尽后 throw 或返回 `Result.fail`。

### 文件与结构

- 单文件不超过 600 行，单一职责
- 无状态逻辑用纯函数；只有需要管理状态/生命周期才用 class
- 纯函数（无 I/O、无状态）属于 `Lib/`，不住在编排层 Service 文件中
- 必须使用 path alias（`@/`），禁止跨目录 `../../` 相对路径

### 不过度工程

不写当前不需要的抽象，不为假设的未来需求预留扩展点，不加 feature flag，不加 backward-compat shim。改动必须 surgical，复用优先，不造轮子。

### 验证策略

**不做 TDD，不写单元测试。** 质量验证以端到端实际效果为准。类型安全（strict TS + Zod + Drizzle）承担正确性保障。

**MCP 工具黑盒测试：无关 Agent 真实任务法。** 每次后端改完一批后，在一个**不含 CiteMine 代码上下文的项目**中让 agent 通过 MCP 工具完成一个真实文献任务（搜索→入库→写作/修改段落）。Agent 只看到 tool name + description + parameter schema，和新用户看 API 文档的信息量一致。收集 agent 的原始反馈文档（参考 `docs/research/citemine_feedback.md`），逐 issue 追踪根因。

为什么有效：(1) agent 用最直接的方式调工具，不会脑补"正确姿势"，暴露底层函数隐式假设上层编排存在的 bug（前提漂移，第一原则 #20）；(2) agent 不会绕坑——返回空就报告，不像人类换词重试后忘了第一次失败；(3) 批量调用更激进（一次 7 条 query），测到人类不常触发的边界。首次测试（2026-05-11）一个 session 发现 5 issue 含 2 P0。详见 `docs/research/2026-05-11-mcp-tool-feedback-investigation.md`。

**故意降级模型测试**：用 Sonnet 甚至 Haiku 而非 Opus 跑测试 session。Opus 会推断工具设计者的意图——返回空时自己猜"可能过滤太严"然后主动放宽重试，替工具掩盖 bug。更笨的模型更老实：工具返回什么就信什么，不会脑补 workaround，暴露的问题更真实。模型越笨 ≈ 用户越普通。


## 架构演进教训（精简版）

> 完整版含 72 条教训 + 案例分析见 `docs/architecture-lessons.md`。教训 #1-#9, #15-#17, #19-#22, #29-#33, #37 的核心规则已蒸馏入第一原则 #1-#13，此处只列第一原则未覆盖的具体执行规则。

### DB 规范 (#10-#14)

- 子表外键必须带 `ON DELETE CASCADE`，Schema.ts 和 Seed.ts 同步
- Drizzle 查询必须 `.select({ col })` 列投影（例外：单行 `.get()` 或 ≤8 列小表）
- WHERE + ORDER BY + JOIN 的列组合必须有复合索引
- 批量 INSERT/UPDATE：`BATCH = Math.floor(900 / 列数)`，尊重 SQLite 999 参数上限
- 事务内零网络 I/O：先收集外部结果到数组，再单个 `db.transaction()` 批量写入

### Abort Signal 端到端 (#23-#26)

- `Promise.allSettled` 后遍历结果，发现 `AbortError` 立即 re-throw
- 并发 quota 先 `count++` 预约再 await，失败 `count--` 归还（try/finally）
- `withRetry` 必须传 `shouldRetry` 排除 AbortError + 传 signal
- 新函数签名 checklist：调用者有 signal？被调用者接受？中间层透传？

### Agent / Prompt 规范 (#21, #28, #34-#36, #38-#40)

- prompt 示例 ID / 工具名必须与代码常量同步，改后 grep 全部 prompt 文件
- 组件间传递数据用结构化通道（typed Map/Registry），不从文本输出正则反向解析
- ID 格式全链路一致：生成→存储→展示→引用→匹配
- Agent 流程匹配其自然行为（一口气完成），多阶段用 tool call 做边界，不靠 harness 追加指令
- 工具隔离双防御：prompt 按角色分拆 + `executeTool` 检查 `allowedTools`
- LLM 输出 schema：非核心字段全 `.optional()` + `.transform()`，只有驱动业务逻辑的字段 required
- Zod `.default()` 只用于输入 schema（config/API/LLM params），数据 schema 必须 required

### 截断 / Context (#18, #27, #41-#43)

- Context 管理：append-only 到阈值 → 一次性 LLM compaction，不做渐进压缩（破坏前缀缓存）
- 用户/LLM 消费的内容不 `.slice()`，只有硬性技术约束（模型上限/DB 字段/安全掩码）才截断
- 传递已有内容给 LLM 优先全量传入，不手写正则/首尾句摘要（信息失真）
- 多信号融合管线：中间步骤只评分不淘汰，最终截断在所有信号合并后执行一次

### 检索管线 (#44-#45)

- 归一化公式代入实际数据 min/max 验证 — signal scale 不匹配 = 无话语权
- 检索质量需 E2E 回归测试（固定查询集 + 预期命中），不能只靠组件级验证

### 性能 (#46-#48)

- 优化前先 `--trace` 量化每步，用数据定位瓶颈，不凭直觉
- 遇到反爬/限流先找替代路径（镜像/fallback），不搞 TLS 对抗
- 性能配置值（并发/超时/队列）必须有实测数据支撑，定期用 tracing 复验

### LLM Agent Loop 与 Prefix Cache (#50-#55, #69)

> 2026-04-29 DR 成本优化中发现。一行 `injectTodoReminder` 修复使 cache hit 从 40% → 81.5%，成本从 ¥7 → ¥1.2（-83%）。

- **#50 绝对不修改历史消息**：LLM prefix cache（DeepSeek/OpenAI/Anthropic）是精确前缀匹配。修改 `messages[i]`（i < messages.length-1）会使 i 之后的所有 tokens cache 失效。任何需要更新的状态信息（todo status、budget warning）必须 append 新消息到末尾，不能 in-place 修改。反面案例：`injectTodoReminder` 在 messages 中间找到旧 todo 消息并替换内容 → 每次 todo 状态变化时几万 tokens 的 cache 全部失效。
- **#51 事件/变量命名必须匹配实际语义**：`dr_agent_thinking` 实际携带的是 `content`（正式输出）而非 thinking → 直接导致分析时误判 section prose 在 reasoning 里。改为 `dr_agent_text`（content）和 `dr_agent_thinking`（reasoning_content）。命名骗人比没有注释更危险。
- **#52 LLM-to-LLM 通信用 free-text，code 控制流用结构化**：Agent 之间传递信息时，如果消费者是 LLM → 直接传 free-text（LLM 读原文比读解构后的碎片更有效）。只有代码需要做布尔决策/任务路由时才需要结构化字段。反面案例：`buildWriterHandoff` 把 evaluator 的 rich free-text 解构成 `conflicts[]`、`weakAreas[]`、`keyFindings[]`，再在 Writer 里拼回文本 → 叙事结构建议、信心评估等高价值信息全部丢失。
- **#53 Agent loop 的 prose 输出必须有显式步骤**：DeepSeek reasoning 模型在 tool-calling step 的 content 输出不可预测——有时 prose 在 content，有时只有 tool call 参数。不能依赖"最后一步碰巧输出了 prose"。解法：todo 完成后插入显式 prose step（`preSummaryPrompt`），和 handoff summary step 分离。两步各司其职：prose step 输出正文，summary step 输出交接笔记。
- **#54 Prefix cache 优化的优先级**：(1) 不修改历史消息（收益最大，我们从 40→81%）(2) 静态内容前置、动态内容后置（user message 结构优化）(3) 减少单步 tool result 体积（`read_paper` 限页）(4) tools 定义保持顺序一致。参考论文 arXiv:2601.06007 "Don't Break the Cache"。
- **#55 不在当前步骤的 prompt 里剧透后续步骤**：system prompt 提到"后面会有 X 步骤"，attention 把 X 混入当前输出分布，导致提前生成。修法：后续步骤指令只在执行时注入，system prompt 不提及其存在。"Do not do X"反而强化 X——不如不提。
- **#69 输入中的格式样本会通过 in-context learning 被复制到输出**：与 #55 不同，污染源是输入中包含的格式样本（如前一 section 的 handoff note 作为 context 注入）。模型从样本学到模式并复制，即使指令明确禁止——instruction following 和 in-context learning 竞争时，长 context 中后者常胜。**规则**：输入必须含格式样本但不想输出复制时，三层防御：(1) prompt 禁令降低概率 (2) 结构化标记（`FENCE_START`/`FENCE_END`）使代码可靠切割 (3) 输出端 strip 兜底。只靠 prompt ~30% 失败率。

### 接口契约完整性 (#56-#57)

> 2026-05-07 MiMo DR 测试中发现。同一 interface 的多条构造/发射路径，部分路径字段残缺，下游消费者拿到"形状正确但内容为空"的数据。

- **#56 同一 interface 的所有构造路径必须满足相同的字段完整度契约**：当一个类型（如 `RetrieveResult`）有多个构造函数/工厂时，每个路径都必须填充下游消费者依赖的字段。检查方法：grep 所有返回该类型的函数，逐个对比哪些字段是从权威数据源查询的、哪些是硬编码默认值。硬编码 `[]` 或 `""` 的字段 = 隐性数据丢失，只在特定使用模式下暴露。反面案例：`executeSearchLibrary` 调用 `batchGetPaperMetadata` 填充 authors/journal/IF，但 `executeReadPaper` 硬编码 `authors: []`——DeepSeek 不用 `read_paper` 所以没暴露，MiMo 大量使用后引用全部显示 "Unknown"。
- **#57 所有经过 agent loop 的角色必须发射相同的生命周期事件**：如果 coordinator/researcher/evaluator 都发 `dr_agent_done`（含 token stats），那 writer sections/reviewer/revision 也必须发。遗漏不会导致功能故障——数据只是静默消失——所以不会被常规测试捕获。检查方法：新增 agent 角色时 grep `dr_agent_done` 确认所有使用 `runAgentLoop` 的调用点都有对应的 emit。推广：任何"可选但预期存在"的事件（metrics、trace spans、progress updates）都应在 agent 注册时强制，而非靠开发者记忆。

### 数据传递完整性 (#58)

> 2026-05-08 Metadata 管线修复中发现。中间层手拼字段子集 = 给上游每次扩展埋一个静默丢失的地雷。

- **#58 Pass-through 层不能手拼字段子集——用 spread 传引用**：中间层传递数据对象时，用 `{ ...input.metadata, extraField }` 或直接传引用，不手写字段列表。手拼 = 静默地声明"我知道下游只需要这些字段"，但中间层没有资格做这个判断。判断标准：**上游加了一个字段，中间层是否需要改代码？需要 → 设计有问题。** 反面案例：`runFullTextPath` 手工构造 7 字段 metadata，上游 `IngestionMetadata` 扩展到 20+ 字段后 fulltext 路径入库的论文 metadata 全部残缺——审计文档本身都漏掉了这个最严重的泄漏。唯一例外：有意的字段过滤（安全掩码、API 投影），必须注释为什么要过滤。

### 调用者约定 (#59)

> 2026-05-12 MCP paperIds post-hoc filter 修复中发现。推论自第一原则 #12（代码管不变量）+ #20（前提漂移检测）。

- **#59 调用者约定不是不变量——函数必须自己验证前提，不能信任调用者的行为模式**：如果函数的正确性依赖输入满足某个条件（如 `paperIds ∈ library`），必须在函数内部验证——不能因为"当前所有调用者恰好都传了合法值"就省略检查。调用者约定是隐性契约：不在类型签名里，不在 Zod schema 里，只存在于"恰好所有调用路径都这么做"的巧合中。新调用者（MCP、前端、测试脚本）不知道这个约定。**判断标准**：新增一个只看函数签名和文档的调用者，能不能传出违反约定的值？能 → 函数内部必须防御。**与 #20 的区分**：#20 是时间维度——前提被后续改动废除；#59 是空间维度——新调用者从一开始就不知道有这个约定。反面案例：`localRetrieval(paperIds)` 假设 paperIds 来自 library 内部搜索结果，MCP 上线后 agent 可传任意 paperIds，library 边界被静默绕过。修法：函数内部做 `paperIds ∩ libraryWorkIds` 交集。

### 证据原子性与模块初始化 (#60-#61)

> 2026-05-12 MCP Issue 5（table chunk 霸占搜索结果）修复 + 空库启动崩溃修复中发现。

- **#60 检索单元必须是可独立消费的证据——子结构拆分破坏消费者价值**：如果一个 evidence object（段落、表格、图片）被拆成子结构（单行、单列、单句）作为独立检索单元，消费者拿到子结构后无法理解其在原始上下文中的角色。表格的一行没有表头 = 无法解读，段落的一句没有论证链 = 断章取义。检索单元的粒度应该是**消费者能独立使用的最小单位**。对于超大 evidence object（如 100K chars 的表格），按边界切分（行边界 / 段落边界）+ 复制上下文（表头 / section heading）——学术论文"续表"模式。反面案例：一个 20 行表格生成 22+ views（`lexical_text` + `structure_summary` + 20 × `table_row`），28:1 表示膨胀导致 BM25 短文档偏好 + RRF 同 objectId 多次命中，表格挤占所有文本结果。
- **#61 模块顶层不执行依赖运行时状态的操作——静态 import 的副作用必须是幂等的**：`sqlite.prepare()` 在模块顶层执行时会验证表是否存在。如果该模块通过 import 链在 `initializeDatabase()` 之前被加载（空库首次启动），立即崩溃。所有依赖 DB schema 的 prepared statement 必须惰性初始化（`??=` 模式），不在模块顶层 `const stmt = sqlite.prepare(...)`。推广：模块顶层代码只能做纯声明（类型、常量、函数定义），不能做 I/O（DB 查询、文件读取、网络请求）——import 顺序不是你能控制的。

### 逆向工程纪律 (#62-#68)

> 2026-05-17 Elsevier ScienceDirect 浏览器扩展 PDF 下载调试中总结。8 小时、9 种方法失败后成功。详见 `docs/research/2026-05-17-browser-extension-elsevier-handoff.md`。

- **#62 逆向的第一原则是精确复现，不是理解后改进**：有参考实现（开源代码）时，先逐行复制跑通，只做最小适配（如 `browser.*` → `chrome.*`）。确认行为一致后再理解原理，理解原理后才考虑简化。在复现成功之前的任何"改进"都是在没有基准的情况下引入变量——出了问题无法区分是"改进"的 bug 还是复现本身的 bug。反面案例：Zotero 用 messaging 传 URL，我们"改进"为 hash 传参 → 多了一次 `tabs.update` 导航；Zotero 不对导航注入 header，我们"改进"为注入 Cookie+Referer+Sec-Fetch → 冻结了 cookie 快照破坏 challenge 流。两次"改进"各浪费 1-2 小时。

- **#63 有源码就读源码，不要猜测行为**：Zotero 是开源项目，源码全程在手（`docs/research/refs/zotero-connectors/`），但前 5 小时一直在猜测"Zotero 可能做了什么"而不是逐行阅读。用户多次提醒"你不是有源码吗"才开始认真读。**当参考实现可读时，任何对其行为的猜测都是浪费时间。**

- **#64 错误码的含义要通过对照实验确认，不要望文生义**：CPE00001 被反复误判为"IP 封禁"，导致多次无意义的换 IP 操作。但 Zotero 在同一 IP 上每次成功——一次对照实验就能排除 IP 因素。CPE00001 实际等价于 HTTP 400（请求不合法：URL 缺 session token），不是 IP 级封禁。**判断错误码含义的方法：找一个已知成功的实现（Zotero），在完全相同的环境下对比，控制变量。**

- **#65 复刻外部系统时，先完整追踪链路再动手**：Zotero 的 PDF 下载链路从用户点击开始：图标 → Translator（content script 在页面内提取带 session token 的 PDF URL）→ \_fetchAttachment → bot bypass。我们跳过了 Translator 这一步，直接构造裸 URL，导致后续所有步骤（SW fetch、iframe、popup）全部失败。**在开始复刻之前，必须把参考实现的完整链路画出来，识别每一步的输入输出，不能只复刻最后几步。**

- **#66 调试时优先使用用户的观察而非自己的推理**：用户说"Zotero 打开一个页面就下下来了"（→ 走的是 popup path）、"Translator 扮演什么作用"（→ 我们缺了 URL 提取步骤）、"IP 一直没被标记"（→ CPE00001 不是 IP 封禁）。每次都是用户的观察推动了突破，而我的推理（"可能是 IP 累积"、"可能是 header 差异"、"可能是 cookie 分区"）全部错误。**在逆向调试中，用户能看到真实行为（Zotero 的 popup、错误页面的内容），这比任何推理都可靠。**

- **#67 逆向教训必须在下次逆向前重读——写了不执行等于没写**：S2 WAF 逆向（2026-04-27）已总结三条教训：单变量控制、相关性≠因果性、检查隐含行为。20 天后 Elsevier Akamai 逆向（2026-05-17）完全重复了同样的错误。**每次开始新的逆向/调试任务前，必须先读 `docs/research/2026-04-27-s2-internal-api-reverse-engineering.md` §5.3 和 `docs/research/2026-05-17-browser-extension-elsevier-handoff.md` §10。**

- **#68 相关性不是因果性——逆向排错必须做单变量控制实验**：两次逆向（S2 WAF 和 Elsevier Akamai）都犯了同一个错误：观察到差异 A（TLS 指纹 / IP 地址），假设 A 是根因，围绕 A 花大量时间排查，最终发现根因是不相关的 B（缺 headers / 缺 URL 参数）。正确的排错方法：**找到一个已知成功的实现（Zotero / Python curl_cffi），用控制变量法逐个对比差异**。S2 那次如果一开始就做"Python 数据 + impit headers 测试"就能 30 分钟内定位。Elsevier 这次如果一开始就在 Console 对比 Zotero 的 PDF URL 和我们的 URL，10 分钟就能发现 md5+pid 差异。**逆向排错的第一步永远是：对比已知成功实现和自己的实现，找最小差异集。**

### 验证纪律与加速器后端 (#70-#71)

> 2026-10-22 本地 PDF 提取修复中总结。完整文字与数据见 `docs/architecture-lessons.md`。

- **#70 歧义信号上的规则只能交换误差——补丁螺旋在验证阶段就该停下**：修复前先找反例（同一观测、相反真相）；有反例，规则就只能在"误并真行"和"什么也没修"之间交换。迭代修复事先定通过线（对照组零回归 + 目标组净收益），连续两版不过线就停，回到起点换信号；优先用页面上的事实（PDF 绘制的表格线）而非推断。案例：表格换行四版规则在 80 篇对照上无净收益，已回退，补丁留在仓库外。
- **#71 加速器后端不等于快——先数模型有多少落在加速器上**：接入加速后端后先从运行时日志读分区数和节点覆盖率，再看毫秒数；分阶段计时定位；运行时不变的输入形状固定下来，让转换器看到静态图；换精度的后端要和 CPU 逐框比对（fp16 漂移在端到端评测看不出，在索引运算上会炸）；转换器阻塞时先换运行时版本再改模型。案例：CoreML 只跑 770/1,400 节点、144 分区；改 ML Program + ORT 1.31 + 固定批维度后 1,097/1,215 节点、17 分区，版面 609 → 190 ms/页。

### 流式 LLM 调用的终止原因 (#73)

> 2026-10-25 快搜空回答排查。`docs/research/2026-10-25-frontend-competitor-ui-review.md` §6。

- **#73 流式调用必须看 `finish_reason`，空正文不是成功**：OpenAI 兼容流只透传 `delta.content` 时，推理占满 `max_tokens` 的流会以 `finish_reason: "length"` 正常结束、正文为零，上层若只检查"流结束了"就把空答案标成 done，日志里什么也没有。规则：适配器回传 finish reason；消费端对空输出抛错并带上 finish_reason / 预算 / usage；混合思考模型的思考按角色默认（交互式快搜关、DR 开），条目可显式覆盖。排查方法：用同一提示词直接重放 API，对照 `completion_tokens` 与 `reasoning_tokens`。

### 并行 agent 与前缀缓存 (#72)

> 2026-10-24 DR 缓存第 8 轮，trace 逐步归因。详见 `docs/research/2026-10-24-dr-cache-round-8.md`。

- **#72 共享前缀的并行 agent 不能同一毫秒起跑，共享块必须排在私有内容之前**：前缀缓存由第一个完成 prefill 的请求写入，同时到达的请求全部 miss（第二轮 5 个 researcher 各 55K）；消息里共享的大块放在私有内容之前，多轮累积只在尾部追加（评估者第二轮把新台账插在旧报告前，40K 作废）。命中率到结构上限后看未命中的绝对量与单价，按 agent × step 归因，聚合比率看不见这些。

## 编辑纪律

- **禁止"后续实现"**：发现缺口时，如果 < 10 分钟能修就立刻修；否则立刻写入 `CLAUDE.md` 计划追踪或 `docs/plans/`，不准只在聊天里说"后续实现"然后一起忘掉。代码注释里的 TODO 同理——写了 TODO 就必须有对应的追踪条目。未追踪的 TODO = 技术债。
- 编辑任何文件前必须先完整读取，不凭记忆改代码
- 单次修改控制在 50 行以内，超过就拆成多步
- 不随意改动请求范围之外的代码
- 编辑后立即清理：删除未使用的 import、变量、死代码
- 不留注释墓碑（`// removed`、`// deprecated`）

## Git 安全纪律

本项目在 Windows 大小写不敏感文件系统上进行过文件名大小写 rename，`git stash`/`git checkout -- <旧路径>` 会覆盖未提交的工作且难以恢复。

**规则：**

1. 做完一批修改通过 tsc/lint 后立即提交，不攒多批未提交改动
2. 禁止在有未提交更改时执行 `git stash`
3. 对比历史版本用 `git diff` 或 `git show <ref>:<path>`，不操作工作区
4. 禁止 `git checkout`，用 `git switch`（切分支）/ `git restore`（恢复文件）
5. 禁止对旧路径执行任何写操作（大小写不敏感 FS 上旧路径=新文件）
6. 破坏性命令黑名单：`git reset --hard`、`git clean -f`、`git rm --cached`（大小写冲突路径）
7. git 命令出错后禁止连锁操作，立即用只读命令（`git status`、`git log`）分析状态
8. 恢复用 `git reflog` / `git fsck --unreachable` 查找对象，`git show <hash>:<path>` 只读提取
9. 原子提交，每个 commit 只包含一个逻辑主题
10. **绝对禁止提交 .gitignore 中的文件，包括使用 `git add -f`**。如果 `git add` 提示文件被 ignore，说明该文件不应提交——检查是否路径错误或需要修改 `.gitignore`，而不是强制添加

## 文档纪律

- 架构决策写入 `docs/plans/`，调研报告写入 `docs/research/`，不留在聊天记录里
- 每个决策文档包含 why + how + 当前状态 + 下一步
- 用户的中途修正也要持久化到文件

## 调研纪律

- **调研前先查已调研清单**：`docs/research/INDEX.md` 末尾有完整的已调研项目清单（90+ 项目），避免重复调研
- **代码和领域知识同等重要**：评估开源项目时分两个维度独立打分——(1) 代码/架构参考价值，(2) prompt/skill 中沉淀的领域知识。Skill-only 项目（零代码，纯 SKILL.md）代码价值为零，但可能包含有价值的学术方法论、数据库查询技巧、证据评估框架、写作规范等领域知识。不能因为"没有代码"就跳过——领域知识是几十年学术实践的积累，比代码更难自行发现
- **蒸馏的知识按消费者分类存储**：从外部项目提取的领域知识按 CiteMine 组件归档（Writer prompt 改进 / Evaluator 评估框架 / Researcher 搜索策略 / Domain DB 集成参考），不按来源项目归档。同一条知识可能来自多个项目——去重后保留最完整版本
- **区分"prompt 该管的"和"代码该管的"**（教训 #12）：二值不变量（格式校验、空数据拦截、资源限制、工具权限）→ 代码强制；质量判断（写作风格、证据充分性、领域解读、矛盾综合）→ prompt 引导；搜索策略/fallback 链 → 编码为工具逻辑。两者协同：代码做兜底，prompt 做引导
