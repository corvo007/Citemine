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

**短期优先级：** 前端 polish → Phase 3 快搜领域面 + 前端证据卡 → 开源准备。

### 核心文档

- 实施总计划：`docs/plans/2026-03-13-implementation-plan.md`（Phase 索引、文件清单）
- 初始设计：`docs/plans/2026-03-12-initial-design-document.md`
- 调研报告：`docs/research/INDEX.md`
- 最近 session handoff：`docs/plans/2026-04-27-session-handoff.md`（Compaction + DR 基线 + 模拟审稿）
- DR 评估报告：`docs/plans/2026-04-27-dr-evaluation-report.md`（P0 引用映射 + 13 项改进清单）
- Provenance 追踪 handoff：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

### 当前进展

**阶段：核心引擎 + 前端 MVP + SEA 单 exe 打包全部完成，进入前端 polish + 开源准备**

后端功能全部就绪；前端 MVP（快搜/DR/论文库/设置/onboarding 五页 + i18n + SSE 实时流）已构建并浏览器实测。详细完成清单见 `docs/plans/completed-archive.md`。

**最近完成（2026-06~07）：**

- **前端 MVP**（06-04~10）：五页接线 → 响应式/重连/DR timeline/设置 bug 修复 → P3 polish（evidence media 渲染 / 全量 i18n / PDF upload 进度恢复 / 快搜 live status / 稳健引用 E# tag）。`docs/plans/2026-06-04-frontend-fix-session-handoff.md`
- **SEA 打包 + CI**（06-18~19）：L1 esbuild 单入口 + L2 解压即用 + L3 SEA 单 exe，3 平台 GitHub Release
- **Acquisition 提速**（06-21）：Sci-Hub 并行竞速 + SciBban 镜像 + Nature direct/EuropePMC/S2 OA 源 + EMA 自适应源打分 + 可疑 PDF 门控
- **DR 稳定性二轮**（06-23~25）：HANDOFF fence（教训 #69）+ ingestion/LLM gate/agent per-step 多层超时 + abort signal 端到端 + lance 写锁。06-23 E2E：106min / $8.17 / 18/22 checks / 41K words / 零 crash
- **ClinicalTrials.gov 完整闭环**（07-20~23）：Phase 0 引用 remap + Phase 1a client/daemon/MCP + Phase 1b DR run-scoped 快照、Researcher→Evaluator→Writer→Reviewer 角色流、typed `clinical_trial` reference、重连与 DR 前端试验卡。07-23 fresh E2E：7 次 search / 30 次 detail / 12 agents / 2 条 CT.gov 最终引用，`queries.references` 与 `dr_writing_facts` exact match。
- **openFDA + RxNorm 完整闭环**（07-23~24）：实时 label/FAERS + 内部药物身份归一化、daemon/MCP/Settings、四类 DR agent 共享冻结快照、typed `fda_label`/`fda_safety` reference 与前端证据卡均完成。fresh DR 中断后从 27 次 Researcher 工具调用恢复，Evaluator 独立复核并产出 5,954 words / 23 references（19 paper + 2 trial + 1 label + 1 FAERS）；208/208 专项/集成检查通过。
- **DR 跨题型自适应 Review**（07-23）：role 只表示叙事功能，题型/来源示例均非穷举；Foundation/Implications 可选，4–12 节 evidence-dependent；claim/target-system matched evidence；105 项专项检查 + build/lint 通过。

**下一步：** Phase 3 快搜领域面 + 前端证据卡 → 前端阅读页/追问 → 开源准备（npm 发布 + patchright/playwright 移除）

## 计划状态追踪

> 定期更新：已完成的删除，取消的标注原因，进行中的标注当前步骤。

### 当前决策（2026-07-24 更新）

**前端 MVP + SEA 打包完成 → 前端 polish + 开源准备。** 前端五页 MVP 已构建并浏览器实测（响应式/重连/i18n/evidence media 全部修复）；SEA 单 exe 三平台 CI 发布完成；acquisition 提速（06-21）+ DR 稳定性二轮修复（06-23~25）完成。后续重心：

1. **前端 polish + 缺失页面** — 文件拆分、阅读页（PDF viewer + HTML fallback）、追问聊天、Settings Test 按钮
2. **领域数据库 Phase 3** — CT.gov + openFDA + RxNorm 的 DR/MCP/前端引用闭环已完成；下一步给快搜接领域工具和独立证据卡
3. **开源准备** — npm 发布（package.json 去 `private` + 改名 + 加 `bin`）+ patchright/playwright 从 deps 彻底移除

### 进行中

| 计划                                            | 文档                                                                                                                                     | 状态                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **前端开发**                                    | `docs/plans/2026-06-04-frontend-fix-session-handoff.md`                                                                                  | **MVP 完成**（06-10）：五页（快搜/DR/论文库/设置/onboarding）+ i18n + SSE，浏览器实测。进行中：文件拆分 + P2/P3 polish。待做：阅读页 / 追问聊天 / Settings Test 按钮                                                                                                                                                                                                                                                                         |
| **领域数据库接入**                              | `docs/plans/2026-07-20-domain-database-integration-design.md`（设计完成）；API 调研 `docs/research/2026-03-30-domain-database-survey.md` | **Phase 0 / 1a / 1b / 2 已完成并经 fresh DR E2E 验证**：CT.gov + openFDA label/FAERS + 内部 RxNorm identity normalization；论文/试验/FDA 统一 `E#`→canonical remap；四类 DR agent 共享 run-scoped frozen snapshot；`clinical_trial` / `fda_label` / `fda_safety` typed reference 持久化到 `queries.references`/`dr_writing_facts` 并 exact match；前端试验/FDA 卡已完成。**下一步 Phase 3**：快搜领域面 + 前端证据卡。    |
| **Online 快搜速度优化**                         | `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5                                                               | MCP 指定源 p50=10-16s / 全源 p50=88s。6 项管线优化 + 06-21 acquisition 提速（Sci-Hub 竞速 / SciBban / Nature·EuropePMC·S2 OA 源 / EMA 打分 / 可疑 PDF 门控）。剩余瓶颈非代码层面                                                                                                                                                                                                                                                             |
| **本地 PDF 提取质量（库内抽检）**               | `docs/reports/2026-10-22-library-visual-review.md`；符号修复 `docs/reports/2026-10-22-pdf-glyph-repair.md`；300 篇 JATS 版面评测 `docs/reports/2026-10-22-local-extraction-jats-eval.md`；提取性能 `docs/reports/2026-10-22-coreml-layout-performance.md` | 30 篇目视：16✅/8⚠️/6❌，全部提取成功、正文无丢失。**P0 符号静默替换已修**（docext 字形层：核对过的轮廓指纹（含 Calibri "ti" 等一换多连字）+ Linotype/TeX/`uniXXXX.后缀` 字形名 + Advent 数学字体作用域字形名 + Symbol 族编码；单独重音按几何合成；未知 Pi 字体字形按形状比对后标记 `unrecognized_glyphs`；疑似字形按篇数加权 16.8k→10.5k，抽检 3 篇的 ≥ × μ ± ° 全部恢复）。PMC JATS 对齐学习已完成四轮（3,025 篇开放获取文章、410 个 DOI 前缀；表内共 771 个核对过的轮廓，与 JATS 一致率 99.60%，并新增 Advent OT/Ligature 连字、AFII 希腊字母名、URW Symbol 编码等规则；顺带修复了 Windows-1252 标点、环形度数符号、连字 use-after-free 和 XML 实体上限）。乱码文字层（含 `�` 的词超过 10%）回退 OCR，ActualText 写成 U+FFFD 的字形改用字体自身字符（docext 0.3.1）。**300 篇 JATS 评测（10-22）及修复后复测**：阅读顺序改用 PP-DocLayoutV3 的 `readOrder`（标题排在正文后 16→0 篇，首页摘要错位 33→4 篇，正文顺序 <95% 8→3 篇）；断行连字符改为先看本文用法再查词典（残留 7,553→587，误合并 77→122）；正文召回 0.960→0.977；表格识别 96.8%，邻接 F1 中位数 0.923→0.929（评分器改为"区域归最佳匹配的表，并同时归它持有过半单元格的表"之后的数字；之前按唯一归属把合并印刷的多张表和同类表判成了漏检）。表格换行单元格按行距推断的四版规则没有通过验证，已回退（教训 #70，补丁在仓库外）。字形层剩余：证据不足的长尾字形由可疑标记兜底，可以按出版社定向扩大 JATS 样本；已入库 517 篇本地提取论文的重新提取（含重新嵌入，待决定）。其余待修：P1 表格单元格内换行被拆成新行（已量：104 张拆行表里 21 张画了行线、17 张用底纹分行、57 张只有顶/表头/底三条线、9 张什么都没画，行线+底纹最多覆盖 37%，不能单独作为方案，暂无可靠信号，搁置）、文字行合并未标记、跨整行单元格每列重复；P2 表头混入标题/续表占位表头、横排表局部识别；P3 缩进引文块后的一段偶尔排到引文前（每篇约 33 个词）；P3 表格检测框与通用 content 框重叠时只按分数取舍，真表格（0.71）输给 content 框（0.81），556 张里 1 例（PMC12895139） |
| **本地提取速度与内存（CoreML）**              | `docs/reports/2026-10-22-coreml-layout-performance.md`                                                                                 | **10-22 已修（docext 0.4.0）**：版面模型原来只有 770/1,400 个节点在 CoreML 上，切成 144 个分区（NeuralNetwork 格式不接受解码器的 MatMul，~260 个形状节点是动态输入，还在 fp16 下算）。ML Program 格式 + ORT 1.31 + 会话创建时固定批维度（模型文件只去掉 MaxPool 的 `ceil_mode`；维度写死在文件里会让 NeuralNetwork 路径的索引运算进 fp16 而越界）后：1,097/1,215 节点、17 个分区、fp32。同条件对比版面检测 376–413 → 140–201 ms/页，CPU 后端 956 → 359 ms/页，进程常驻 5.5 → 3.2 GB，300 篇每篇中位数 15.4 → 6.0 s，提取结果不变。Windows 和 Intel Mac 留在 ORT 1.22（DirectML 包止于 1.24 且 1.24 有回归；Intel Mac 没有新包），行为不变。剩余：进程启动 4.5–5 → 12 s（CoreML 编译 17 个 ML Program 分区）；提取只在 daemon 进程里跑，MCP 和 CLI 都经由 daemon，所以每次 daemon 启动付一次，P3：`ModelCacheDirectory` 可缓存编译结果；Linux 未实测（预期 CPU 内核 2.7 倍）；空闲时释放会话、内存紧张时改用 CPU 仍待评估 |
| **本地 PDF 导入元数据补全**                     | `docs/plans/2026-06-30-backlog-design-notes.md`                                                                                          | 本地 PDF 只提全文+chunk，不补元数据 → 损检索质量 + DR 引用 + 期刊评分。待定是否做 + 方案                                                                                                                                                                                                                                                                                                                                                     |
| DR 成本优化                                     | —                                                                                                                                        | `llmRoleAssignments` 基础设施就位（06-23，按角色解析 LLM）→ 分便宜模型已是配置问题。Semaphore(3)：$37→$7。剩余：实际为各角色配置便宜模型                                                                                                                                                                                                                                                                                                     |
| **DR Writer 综合分析**                          | `docs/plans/2026-05-07-writer-context-bloat-analysis.md`                                                                                 | 待优化：Context 膨胀（单 step 265K / total 9.3M tokens，topK 降级 / 摘要模式）+ 写作时间占比过高（60min；section 重复搜索仍是成本问题，但报告重复的当前主诊断已改为 outline job overlap，见 07-23 信息架构文档）。chunk 长度上限、MiMo tool call 格式已修                                                                                                                                                                                    |
| **Handoff Notes 作为研究产物**                  | `docs/plans/2026-05-07-handoff-notes-as-research-artifact.md`                                                                            | Writer section 间 handoff note 质量高 → (1) 前端 Research Notes 折叠面板 (2) section 重写 context（价值更高）。随前端 DR 页                                                                                                                                                                                                                                                                                                                  |
| **HTML 提取内容前端展示**                       | `docs/plans/2026-05-06-html-content-display-notes.md`                                                                                    | PDF 走 viewer / HTML 走 Markdown 渲染（按 `fulltextSource` 切换）。随前端阅读页详细设计                                                                                                                                                                                                                                                                                                                                                      |
| **Settings Health Check**                       | `docs/plans/2026-05-09-settings-healthcheck-design.md`                                                                                   | 后端端点已实现（`POST /api/settings/healthcheck`，供 CLI `settings test`）。剩余：前端 provider 卡片 "Test" 按钮                                                                                                                                                                                                                                                                                                                             |
| **打包与分发**                                  | `docs/research/2026-04-01-single-executable-packaging.md` §Session 3-5                                                                   | **L1+L2+L3(SEA) + CI 完成（06-18~19，详见归档）**。只发 SEA 单 exe，3 平台 GitHub Release。**剩余（开源前）**：(1) npm 发布（package.json 去 `private` / 改名 / 加 `bin`）(2) patchright/playwright 从 deps 移除                                                                                                                                                                                                                             |
| **Docker 兜底分发 + 远程后端**                  | `docs/plans/2026-04-24-deployment-forms-and-defaults.md`                                                                                 | 决策（06-18）：原生 zip 主分发，Docker（linux-x64 后端镜像）**兜底**跑不了原生的平台（Intel Mac/musl/ARM）。thin-client 架构把平台绑定 native 隔离在后端 → 容器化后端+浏览器 UI=全功能，同架构支持远程/自托管后端。落地待前端成熟：Hono 托管 `frontend/dist` + Dockerfile + data 卷 + bind `0.0.0.0`。Docker-on-Mac 走 CPU（docext 一等形态，非妥协）                                                                                        |
| **代码保护 + Native 核心模块**                  | `docs/research/2026-04-24-code-protection-and-distribution-strategy.md`                                                                  | OCR 已提取为 `@citemine/docext`（C++ addon，strip+LTO，CI 预编译）。检索 + 文本处理 native 迁移待评估                                                                                                                                                                                                                                                                                                                                        |
| **商业模式与分发形态再评估**                    | `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md`                                                                          | 成本建模：单次 DR ¥3-5（LLM 81%），纯 API 转售薄利。方向：开源 + BYOK + 学术服务订阅（OCR API / 扩展+出版商规则 / 期刊数据 / 全文 Provider，高毛利）。条件：前端完成 + 前 10 用户反馈                                                                                                                                                                                                                                                        |
| **遥测 + 用户反馈收集**                         | `docs/plans/2026-06-30-backlog-design-notes.md`                                                                                          | 随前端设计：Sentry（错误）+ Mixpanel（行为）+ 自建 Tracer（管线 p50/p95）。先收集，opt-out 后加                                                                                                                                                                                                                                                                                                                                              |
| **日志 / Tracing 埋点策略复审**                 | `docs/plans/2026-06-30-backlog-design-notes.md`                                                                                          | trace event optional chaining 未启用时静默；待统一 log/trace 取舍 + module 覆盖 + attrs taxonomy + 文件体积。配合前端 trace UI                                                                                                                                                                                                                                                                                                               |
| **Browser Download**                            | `docs/plans/2026-04-24-browser-download-design.md`                                                                                       | 设计+PoC（MV3+WebSocket+DNR，5/7 出版商；Elsevier/T&F 被 Akamai/CF 拦截）。Patchright 已移除，主走 API 管线+Extension。实施待前端                                                                                                                                                                                                                                                                                                            |
| **前端聊天 + 追问**                             | `docs/plans/2026-06-30-backlog-design-notes.md`                                                                                          | 快搜/DR 追问 + 独立聊天 = 同一套（LLM function calling + 14 工具）。后端端点已就绪，工作量在前端 UI（Vercel AI SDK）                                                                                                                                                                                                                                                                                                                         |
| **DR 质量回归修复 + 稳定性**                    | `docs/research/2026-05-12-dr-quality-regression-investigation.md`                                                                        | 一轮（06-04，7 bug）+ 二轮稳定性（06-23~25：HANDOFF fence #69 / 多层超时 / abort signal / lance 写锁 / chatComplete 重试）。06-23 E2E 18/22 零 crash。未修：evaluator 阈值（不紧迫）；报告信息架构问题见下一项                                                                                                                                                                                                                               |
| **DR 信息架构与跨题型适应性**                   | `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`                                                             | **07-23 已实施并通过 fresh full-pipeline E2E**：唯一 terminal Discussion、无 Conclusion；来源不是 section axis；Foundation/Implications 可选；4–12 节随证据伸缩；题型和来源示例均非穷举，由 Agent 自主判断。105 项专项检查 + build/lint 通过。fresh 报告 9 节/25 refs/58,512 chars；Unknown/重复 DOI/internal tags 为 0；Top-1 share 9.0%，effective sources 20.1。残余：篇幅普遍超 editorial ceiling、少量 table/prose replay、成本约 $81。 |
| **DR Research provenance / 方法透明度（暂缓）** | `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md` §7                                                          | 用户决定后续再讨论。当前可基于稳定配置/最终产物做有限方法说明，但不能诚实生成完整 query/provider/result/selection history。候选两层方案需先比较 Run Manifest、persisted events + projection、versioned run record，并设计跨 resume、隐私和展示边界。当前不实施、不 E2E                                                                                                                                                                       |
| **DR 搜索覆盖率不足**                           | `docs/plans/2026-06-30-backlog-design-notes.md`                                                                                          | 根因：researcher 选择性过高 + evaluator 阈值过低（search-as-you-write 不解此问题）。修法见 DR 质量回归条目                                                                                                                                                                                                                                                                                                                                   |
| **代码全面审计**                                | `docs/research/2026-05-29-comprehensive-code-audit.md`                                                                                   | 127 条（20 P1 / 42 P2 / 65 P3），已修 57（DR 质量 / abort signal ~22 条 / 数据正确性 / 类型安全 / DB schema / Round 2 handoff）。未修条目及原因见原文档                                                                                                                                                                                                                                                                                      |
| **7 月后提交审查后续**                          | `docs/plans/2026-10-22-post-july-review-followups.md`                                                                                    | 10-22 已实施：Unicode 计词 + `retrieval.minArticleWords`、DR search_library 去重排、数据库指南原则常驻/细节按需、ES 实验残留与未启用来源快照清理、重排无条件拼标题、一次性脚本清理、数据库参考文献可读化（库名/版本/标题）、ProviderRegistry 去掉对 Services 的依赖。待做：入库门槛方案 C（正文检测与短文取舍拆分）+ 摘要入库、MCP 搜索是否保留重排、其余 3 处 Lib→Services 引用、docext 0.2.0 发布到 npm（用户决定暂缓）                                                                                                       |

### 持续

> 没有"完成"状态的长期任务。周期性执行，每轮结果追加到对应文档。

| 计划             | 文档                                                           | 节奏与方法                                                                                                                                                                                                                            |
| ---------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **社媒痛点调研** | `docs/research/2026-04-14-social-media-pain-point-research.md` | **触发**：每次功能上线前搜一轮。**方法**：Playwright 自动访问小红书/知乎/Reddit。**进度**：第二轮 50 篇（2026-05-08）。核心发现：引用幻觉 56% 提及率（第一痛点）/ 验证开销=自己做（30%）/ 中文 DIY skill 生态爆发。下一轮：前端上线前 |

### 搁置

| 计划                              | 文档                                                          | 原因                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloud-First 战略                  | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`         | 2026-04-10 修正：技术架构部分恢复参考价值；摩擦转化漏斗仍废弃（详见 `docs/research/2026-04-10-commercial-model-revision.md`）               |
| Go-to-Market 策略                 | `docs/plans/2026-03-30-go-to-market-strategy.md`              | 2026-04-10 修正：多渠道分发（npm/MCP/OpenClaw/Docker）恢复参考价值；数据飞轮仍废弃                                                          |
| Provider 插件化                   | `docs/research/2026-04-01-provider-plugin-architecture.md`    | 2026-04-10 修正：不做 Open Core，但高级 provider 独立包/仓库（法律隔离 + 维护成本），核心代码单仓库开源                                     |
| Phase 7 OHR-Bench 评测            | `docs/plans/phase-7-ohr-bench.md`                             | 召回效果已满足当前需求，后续需要量化改进时再启动                                                                                            |
| Electron 打包                     | `docs/plans/2026-03-14-electron-architecture.md`              | 功能开发优先，桌面分发延后；打包方案见单文件打包调研                                                                                        |
| API 文档                          | `docs/plans/2026-03-14-api-documentation.md`                  | 前端开发前再写                                                                                                                              |
| 期刊推荐                          | `docs/plans/2026-03-24-journal-recommendation.md`             | 数据已就绪（本地 23,442 本期刊），自用功能，优先级低                                                                                        |
| Query Routing + Library Analysis  | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据，手动选快搜/DR 够用；Library Analysis 等前端上线后评估                                                               |
| Google Scholar Provider           | `docs/research/2026-04-15-google-scholar-investigation.md`    | 所有自动化方案不可靠（JS 渲染 + reCAPTCHA + IP 检测），业界方案本质是代理池（~$50/月）。与现有 7 源高度重叠，边际价值低。代码保留但默认禁用 |
| **存量 chunk 清洗方案**           | `docs/plans/2026-05-06-chunk-cleanup-design.md`               | DB 已重建（空库），存量问题暂不存在；projection_version 惰性重投影机制仍有长期价值。前端 PDF 阅读页后继续                                   |
| Cross-contamination（跨查询污染） | —                                                             | 同 library 旧查询论文被新查询召回（rerank=0.064 仍出现）。待评估：per-query 隔离 / library auto-cleanup / rerank 最低阈值                   |
| CLI `dr status` UX 差             | —                                                             | 前端上线后 CLI 监控需求消失                                                                                                                 |
| Provenance funnel `citedInAnswer` | —                                                             | funnel 前半段 + 后半段 2/3 已完成。剩余 A5 需解析 LLM 引用标记 + funnel dump 时序后移。可观测性增强，不影响功能                             |
| MuPDF stderr 警告噪声             | —                                                             | native addon 内可通过 `fz_set_warning_callback` 重定向。P3                                                                                  |
| Watermark detection v2            | —                                                             | PPV3 布局检测已排除 header/footer/page-number，前缀检测升级不紧迫。P4                                                                       |

### 放弃

> 明确不做。记录原因避免未来（包括未来的自己）重新考虑。

| 计划                                        | 文档                                                          | 放弃原因                                                                                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Benchmark 评测（LitQA2/LAB-Bench/PubMedQA） | `docs/research/2026-03-29-academic-agent-benchmark-survey.md` | **2026-04-24 确认放弃**。类目错配：benchmark 测单问-单答事实 QA，CiteMine 价值在多段叙事 + 可溯源 + 跨源关联，无标准答案可判分（详见第一原则 #15）。改用：自用信号 + 实验室盲评 + 20-30 query 固定回归集 |
| `serve --config` 只接受 JSON                | —                                                             | dev-only 场景，自己转 JSON 即可，不值得支持 .env 解析                                                                                                                                                    |

### 已完成

完整清单见 `docs/plans/completed-archive.md`。

## 架构约束

### 技术栈

- 运行时：Node.js（tsx），**不使用 Bun**；包管理器：**yarn**
- 存储：SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis/Postgres/消息队列**
- ML 推理：Embedding (Qwen3-VL-Embedding-8B) + Reranker (Qwen3-Reranker-8B) + LLM 通过 API（SiliconFlow 默认，本地 vLLM 可选）
- 本地 OCR：`@citemine/docext` npm 包（C++ native addon），内含 ORT DML (PPV3 布局检测) + NCNN Vulkan (TATR 表格) + MuPDF (PDF 渲染/文字/图片提取) + stb_image (图片编码)
- 图片 embedding：`provider.supportsVisual` 自动检测。VL 模型（Qwen3-VL-Embedding）发送图片+文本联合 embedding；纯文本模型（OpenAI/SiliconFlow text embedding）静默跳过 visual_embedding，仅 embed caption 文本。图片文件始终保存在 `data/media/`

### 本地 OCR 管线（`@citemine/docext` npm 包）

```
PDF 文件
  ↓
MuPDF C API (native addon, sync)
  ├─ 页面渲染 → raw RGB buffer (~12ms/page)
  ├─ 结构化文字 → blocks[] + textLines[] (PDF coords)
  └─ 嵌入图片提取 → JPEG 保存到 data/media/ (原始分辨率)
  ↓
PP-DocLayoutV3 (ONNX Runtime + DML/CoreML/CPU, async)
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
**GPU 自动检测**：有 GPU 用 GPU（DML/Vulkan/CoreML/Metal），无 GPU fallback CPU。`CITEMINE_FORCE_CPU=1` 强制 CPU。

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
- 快搜按 library 过滤（workId IN subquery），DR 搜全库（不过滤）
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

严禁反向。Native addon 通过 `Providers/OCR/LocalExtractor.ts` 封装（import `@citemine/docext`），其他模块不直接引用 native 包。Provider 逻辑不入侵编排层，所有 provider 通过 `Lib/ProviderRegistry.ts` 注册，禁止 switch/case dispatch，禁止动态 import（除 `Lib/Browser.ts` 内 patchright 懒加载）。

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

模型能力（context window / pricing）三层加载：`${DATA_DIR}/model_capabilities.json` cache → `resources/model_capabilities.json` bundle → 代码内 12 个常用模型 FALLBACK。启动时后台从 OpenRouter 刷新 cache。

**`CITEMINE_API_KEY` 环境变量**：这是 **SiliconFlow 一键配置快捷方式**，不是 HTTP 认证 token。Daemon 启动时检测到该 env var 后自动创建/更新 SiliconFlow provider，将 apiKey 填入 LLM providers + Embedding + Reranker 配置。用途是让用户只需设一个 key 就能跑通全部 ML 管线。详见 `src/Lib/Daemon.ts:94-150` 和 `docs/plans/2026-04-09-distribution-design.md` §4。**不要将其误用于 HTTP 路由鉴权**。

### API 设计原则

- **不用 REST 语义**：POST + body 处理一切，不用 URL params / PUT / PATCH / DELETE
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

> 完整版含 58 条教训 + 案例分析见 `docs/architecture-lessons.md`。教训 #1-#9, #15-#17, #19-#22, #29-#33, #37 的核心规则已蒸馏入第一原则 #1-#13，此处只列第一原则未覆盖的具体执行规则。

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

### 配置 (#49)

- ~~`settings reset` 区分"配置"和"凭证"，reset 不覆盖 apiKey/token/email~~ [已过时] preset 改为完整快照后，reset 擦除凭证 = 恢复出厂，语义正确。用户可先 `preset save` 备份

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

### 逆向工程纪律 (#62-#66)

> 2026-05-17 Elsevier ScienceDirect 浏览器扩展 PDF 下载调试中总结。8 小时、9 种方法失败后成功。详见 `docs/research/2026-05-17-browser-extension-elsevier-handoff.md`。

- **#62 逆向的第一原则是精确复现，不是理解后改进**：有参考实现（开源代码）时，先逐行复制跑通，只做最小适配（如 `browser.*` → `chrome.*`）。确认行为一致后再理解原理，理解原理后才考虑简化。在复现成功之前的任何"改进"都是在没有基准的情况下引入变量——出了问题无法区分是"改进"的 bug 还是复现本身的 bug。反面案例：Zotero 用 messaging 传 URL，我们"改进"为 hash 传参 → 多了一次 `tabs.update` 导航；Zotero 不对导航注入 header，我们"改进"为注入 Cookie+Referer+Sec-Fetch → 冻结了 cookie 快照破坏 challenge 流。两次"改进"各浪费 1-2 小时。

- **#63 有源码就读源码，不要猜测行为**：Zotero 是开源项目，源码全程在手（`docs/research/refs/zotero-connectors/`），但前 5 小时一直在猜测"Zotero 可能做了什么"而不是逐行阅读。用户多次提醒"你不是有源码吗"才开始认真读。**当参考实现可读时，任何对其行为的猜测都是浪费时间。**

- **#64 错误码的含义要通过对照实验确认，不要望文生义**：CPE00001 被反复误判为"IP 封禁"，导致多次无意义的换 IP 操作。但 Zotero 在同一 IP 上每次成功——一次对照实验就能排除 IP 因素。CPE00001 实际等价于 HTTP 400（请求不合法：URL 缺 session token），不是 IP 级封禁。**判断错误码含义的方法：找一个已知成功的实现（Zotero），在完全相同的环境下对比，控制变量。**

- **#65 复刻外部系统时，先完整追踪链路再动手**：Zotero 的 PDF 下载链路从用户点击开始：图标 → Translator（content script 在页面内提取带 session token 的 PDF URL）→ \_fetchAttachment → bot bypass。我们跳过了 Translator 这一步，直接构造裸 URL，导致后续所有步骤（SW fetch、iframe、popup）全部失败。**在开始复刻之前，必须把参考实现的完整链路画出来，识别每一步的输入输出，不能只复刻最后几步。**

- **#66 调试时优先使用用户的观察而非自己的推理**：用户说"Zotero 打开一个页面就下下来了"（→ 走的是 popup path）、"Translator 扮演什么作用"（→ 我们缺了 URL 提取步骤）、"IP 一直没被标记"（→ CPE00001 不是 IP 封禁）。每次都是用户的观察推动了突破，而我的推理（"可能是 IP 累积"、"可能是 header 差异"、"可能是 cookie 分区"）全部错误。**在逆向调试中，用户能看到真实行为（Zotero 的 popup、错误页面的内容），这比任何推理都可靠。**

- **#67 逆向教训必须在下次逆向前重读——写了不执行等于没写**：S2 WAF 逆向（2026-04-27）已总结三条教训：单变量控制、相关性≠因果性、检查隐含行为。20 天后 Elsevier Akamai 逆向（2026-05-17）完全重复了同样的错误。**每次开始新的逆向/调试任务前，必须先读 `docs/research/2026-04-27-s2-internal-api-reverse-engineering.md` §5.3 和 `docs/research/2026-05-17-browser-extension-elsevier-handoff.md` §10。**

- **#68 相关性不是因果性——逆向排错必须做单变量控制实验**：两次逆向（S2 WAF 和 Elsevier Akamai）都犯了同一个错误：观察到差异 A（TLS 指纹 / IP 地址），假设 A 是根因，围绕 A 花大量时间排查，最终发现根因是不相关的 B（缺 headers / 缺 URL 参数）。正确的排错方法：**找到一个已知成功的实现（Zotero / Python curl_cffi），用控制变量法逐个对比差异**。S2 那次如果一开始就做"Python 数据 + impit headers 测试"就能 30 分钟内定位。Elsevier 这次如果一开始就在 Console 对比 Zotero 的 PDF URL 和我们的 URL，10 分钟就能发现 md5+pid 差异。**逆向排错的第一步永远是：对比已知成功实现和自己的实现，找最小差异集。**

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
