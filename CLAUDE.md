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
如果一个系统里有一串"功能"，每个都在修上一个的副作用，说明第一个架构决策就错了。诊断方法：假设去掉第一个决策，后面的"功能"是否全部不需要存在？如果是，第一个决策就是 bug。CiteMine 案例：Online 搜索管线如果不断叠加加速补丁（缓存层 → 预取层 → 优先级队列 → 超时启发式 → 渐进展示），就该问"是不是按需获取全文这个前提本身需要重新审视"。外部案例：OfficeCLI 选了 CLI 封装 → 太慢加 Resident Server → 看不到结果加 Watch Server → 容易拼错加 Levenshtein → tool call 太多加 Batch → 表达力不够加 Raw 层。6 个"功能"全是在擦第一个决策的屁股，10 万行代码里 1.6 万行是纯架构补丁。（教训来源：OfficeCLI 竞品调研）

**15. 在约束框内评估，不在真空中比较——SOTA 违反一条硬约束就等于零**
评估方案前先画约束框（成本、延迟、依赖、用户硬件、部署形态），框内帕累托最优才是答案。CiteMine 的约束框：零 Python 依赖（随 Electron 分发）、CPU-only（用户没有独显）、体积 < 250MB、速度 < 1s/页、离线可用。在这个框内：Docling 表格 SOTA 100% → 但 500MB + Python → 出局；MinerU 2.5 OmniDocBench 90.67% → 但需要 GPU → 一句话出局；Marker CPU 模式 7 页中文论文 10 分钟强制终止 → 出局。最终选 MuPDF + DocLayout-YOLO + SLANet/TATR：82MB、20ms/页、表格 95.8%——任何 benchmark 论文里都找不到这个解，因为没有 benchmark 测这组约束。同理：DR 模型选型必须考虑每次研究的总成本（30-60min × 多 agent × 多步骤）；Embedding/Reranker 选型必须考虑自部署 vLLM 的显存约束。无约束的 benchmark 是真空中的球形鸡。（教训来源：PDF 提取 benchmark `docs/research/2026-03-25-pdf-extraction-benchmark.md`、Docling 评估 `docs/research/2026-04-06-docling-evaluation.md`）

**16. 积累领域知识，不积累工具知识——选能教你领域的方案**
选技术方案时，优先选让你在使用过程中积累可迁移的领域知识的方案，而不是积累工具特有的 workaround。判断标准：如果换掉这个工具，你踩过的坑还有价值吗？CiteMine 案例：学习 PubMed API 的 MeSH 术语体系、S2 的 citation graph 语义、RRF 融合理论、BM25 参数调优——这些是检索领域的知识，换任何工具都能用。反例：如果选了某个封装好的学术搜索框架，踩的坑是"这个框架的 config 参数 X 和 Y 冲突"——换框架就废了。同理：理解 OpenXML 的 numbering 模型是领域知识，理解某个 CLI 的 `--prop field=page` 会静默失败是工具知识。投入时间学前者，不学后者。（教训来源：OfficeCLI 竞品调研——其 pitfalls 文档 20+ 条全是工具特定 bug，officedit 的 pitfalls 全是 OpenXML 结构知识）

**17. 能用用户已有条件就优先用——默认值按"谁付代价"决定**
如果某个操作可以利用用户已经具备的资源（浏览器 session、机构订阅、个人 API key、本地存储、本地算力、已登录的账号等），优先走这条路径而非系统侧兜一份。用户的资源对用户本人是"免费"的（他已经付过代价），系统替他走同样的事意味着系统付额外代价（API quota、带宽、法律/合规风险）。但这个原则的**默认优先级必须按部署形态（谁付代价）决定**：
- **用户付代价的场景**（本地开源版）：即使能利用用户条件，也要评估是否引入新风险（封账号、封 IP、触发反爬）。有风险时 opt-in + 默认兜底（先走安全路径，失败才用用户条件）
- **系统付代价的场景**（云端托管）：用户条件优先（用户已授权即代表愿意承担代价），系统资源兜底
同一功能在两种场景下的默认配置可以完全相反。

CiteMine 案例：Browser Download 的 Provider 优先级——本地版默认 `fallback`（先走 OA/SciHub/API 管线，Extension 兜底，因为 Extension 引入 IP/账号封禁风险）；云端版默认 `primary`（Extension 优先，省运营方 API quota）。同理：用户的 API key 优先于系统共享 key；用户本地 vLLM 优先于云端 API；用户自己的 PDF 库优先于远程下载。判断 checklist：(1) 用户已有什么条件？(2) 用这条件有什么额外风险？(3) 代价归属在哪一边？三问之后才能定默认值。（教训来源：Browser Download 设计，用户洞察 "云端模式优先用用户下载，本地版应该先尝试现有管线"，详见 `docs/plans/2026-04-24-browser-download-design.md` §3.8）

**18. 能力矩阵判断法——独占某格才有理由存在，否则就是造轮子**
引入新依赖、新 provider、新内核、新模式之前，先画矩阵：(1) 列出当前已有方案（A、B、C），(2) 列出场景维度（用例 / 约束 / 失败模式），(3) 每格填"能/不能"，(4) 候选放进矩阵看是否独占至少一格。独占 → 有理由存在；非独占 → 造轮子。这套方法不依赖领域知识——不需要懂浏览器内核就能判断 Lightpanda 是造轮子，只问"fetch/Patchright 能拿的它有没有额外价值，它们不能拿的它能不能拿"。也抗营销话术——benchmark 数字漂亮的项目放进矩阵会暴露：这数字测的是哪一格？该格已有方案是什么？CiteMine 案例（2026-04-25 反检测浏览器评测）：Lightpanda 的"能"格子（静态 HTML / SPA 渲染）全被 fetch/Patchright 覆盖 → 造轮子；Camoufox 独占 DataDome + CF Bot Mgmt 中等档（Booking/NYT/WSJ/G2 实测）→ 有理由存在但 CiteMine 用不上（学术主战场是 CF Turnstile + 机构鉴权，不在 Camoufox 独占格子里）。适用范围：选 Provider、选 ORM、选 reranker、选 OCR 模型、选 search source、选 infra primitive、甚至开启新项目都先画矩阵。详见 `docs/research/2026-04-25-anti-detect-browser-evaluation.md` §6。

**19. 伪需求三问——独占的格子里需求得真实存在**
矩阵判断法只看"是否独占某格"，但独占的格子里可能是伪需求。引入工具/库/项目前再问三问：(1) 它号称解决的"问题"，是不是用户系统/工作流的**正常状态**，被重新贴上贬义标签？(2) 解决方案本身的复杂度（依赖、磁盘、维护成本、锁定）**是不是比原"问题"还大**？(3) 真正经验丰富的从业者（资深开发、运维、领域专家）会不会觉得这个"问题"是问题？三问全部 yes/yes/no → 营销陷阱，拒绝。CiteMine 案例：HolyClaude（Docker 化 Claude Code 工作站）独占"Docker + 浏览器 web UI + 50 工具预配"格子，但三问全跪——"装多个工具"是开发机正常状态、Docker Desktop 5GB+ 比 brew install 重 10 倍、资深开发不觉得这是污染。同理 CiteMine 自己评估每个新模块时也要过三问：比如"我们要不要做 LLM token 用量分析仪表盘"？(1) 用户在 OpenRouter/SiliconFlow 后台已经能看 → 是正常状态，(2) 自己实现要存 metrics + 画图 + 维护 → 比直接看 dashboard 重，(3) 资深 ML 工程师不会专门用第三方工具看 token 用量 → 伪需求。**矩阵判断法 + 伪需求三问必须配对使用**：独占格子 + 伪需求 = 营销陷阱（HolyClaude 模式），独占格子 + 真需求 = 值得引入（Camoufox 模式），非独占 = 造轮子（Lightpanda 模式，不必再问需求真伪）。配置/部署/管理类工具的额外启发：解决方案是"封装"（容器/镜像/打包）还是"延伸已有协议"（SSH/Git/HTTP）？前者有保质期（依赖更新就失效），后者永久有效——VS Code Remote SSH 是后者范式，HolyClaude 是前者反例。详见 `docs/research/2026-04-25-anti-detect-browser-evaluation.md` §5-6。

**20. 前提漂移检测——改变前提时必须追溯所有依赖该前提的下游决策**
系统中的每个设计决策都隐式依赖某些前提。当前提被后续改动废除但下游决策没有同步更新时，系统处于"隐性不一致"状态——每个组件孤立看都正确，但组合产生非预期行为。这类 bug 极其隐蔽：不会在单次 code review 中被发现，只在时间维度上跨多个 commit 追溯时才能看到。**诊断方法**：当某个行为被修改（如搜索范围从"只搜本库"→"搜全库"），立刻 grep 全项目搜索所有依赖旧行为的代码和文档，逐条确认是否需要同步更新。**预防方法**：关键前提变更时在 commit message 或 PR 中显式列出"受影响的下游假设"清单。CiteMine 案例：search_library 从第一天起就搜全库（偏离了"只搜 DR library"的设计文档），但 per-library 物理复制、per-library metadata 查询、per-library corpus overview 都假设"只搜本库"——2 个月后以"38% 存储重复"和"Unknown 作者"的形式暴露。外部案例：Linux 内核 CVE-2025-0927（xint.io/blog/copy-fail-linux-distributions）——2011 年 AF_ALG splice 引用 page cache、2015 年 authencesn 写 scratch 到 dst、2017 年 src=dst 优化，三个独立正确的 commit 组合成提权漏洞，9 年后才暴露。维护者 Herbert Xu 的修复是**回退前提**（恢复 src≠dst），而非在错误前提上叠补丁——这是教训 #14 的正面教材。


## 项目概况

**CiteMine** — 药学研究者的跨源证据检索引擎（论文 + 领域数据库交叉检索）。纯开源，自用驱动。TypeScript（Hono + Drizzle + SQLite + LanceDB）。
运行时：Node.js（tsx）。包管理器：**yarn**。

核心文档：
- 实施总计划：`docs/plans/2026-03-13-implementation-plan.md`（Phase 索引、文件清单）
- 初始设计：`docs/plans/2026-03-12-initial-design-document.md`
- 调研报告：`docs/research/INDEX.md`
- 最近 session handoff：`docs/plans/2026-04-27-session-handoff.md`（Compaction + DR 基线 + 模拟审稿）
- DR 评估报告：`docs/plans/2026-04-27-dr-evaluation-report.md`（P0 引用映射 + 13 项改进清单）
- Provenance 追踪 handoff：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

## 当前进展

**阶段：核心引擎完成，清理批基本结束，待前端开发**

后端功能全部就绪：快搜（Local 7s / Online 45s 单次 - 2026-04-24 基线，2026-04-25 清理批后待复测）+ DR + CLI + 后台任务 + Pipeline Tracing + Reindex。详细完成清单见 `docs/plans/completed-archive.md`。

**最近优化（2026-04-23 ~ 2026-04-25）：**
- 2026-04-23：SiliconFlow provider（Embedding 8B + Reranker 8B）、HNSW 自动索引、reranker 分数阈值过滤、planner 换 Step-2-Mini、reindex 并发 embedding + 早停。Local 58s → 7s。
- 2026-04-24：禁用 browser provider（dl:browser/ft:html:browser/s2_browser/arxiv_browser，ROI < 18%）。Online 70.8s → 45.2s（首次达 SLO 60s）。Trace 可观测性重设计（M3-M14）。
- 2026-04-25 清理批：DOI publisher routing（消除 wiley_tdm 0% 命中浪费）+ 预印本直接 URL 构造（bioRxiv/medRxiv/arXiv/Research Square）+ 语言代码规范化（ISO 639-2/locale → 639-1）+ PMC timeout 上限 10s + CLI settings reload + onlineSearch/contactEmail 可写。**已知问题表 7 项（#1/#5/#6/#7/#9/#11/#13）resolved**。

**最近完成（2026-04-25 ~ 2026-04-27）：**
- 2026-04-25→26：Preset / 配置源重构（详见 `docs/plans/2026-04-25-preset-refactor-and-testing-handoff.md`）
- 2026-04-26：Pipeline Provenance 追踪（详见 `docs/plans/2026-04-26-provenance-tracking-handoff.md`）。NormalizedPaper.sources + dedup merge + PaperFunnel + 7 provenance events + ErrorClassifier + analyze script。24 次 trace / 3994 篇论文漏斗数据。**关键发现**：enrich 是隐藏瓶颈（p50=9.3s, p95=31.4s）；s2_recommendations 0.2% survival（建议禁用）；crossref 只 37% 有 abstract 但排名最好。
- 2026-04-27：Context Compaction 重设计 + DR 基线复测 + 模拟同行评审（详见 `docs/plans/2026-04-27-session-handoff.md`）。Turn-based compaction 修复 evaluator crash + ModelCapabilities 别名（deepseek-reasoner→v4-flash 1M）+ DR 复测达 22/22 checks（字数+71%、覆盖率 100%、成本-86%）。5 位模拟审稿人全票 Reject（36/100）——识别出引用映射断裂（P0）、文献覆盖不足（33 vs 100+）、无原创框架、pro-LNP 偏向。13 项改进清单见评估报告 §9.2。

**最近完成（2026-04-30 ~ 2026-05-01）：**
- OCR/HTML 管线后处理统一（详见 `docs/plans/2026-04-30-session-handoff.md`）。chunk 切分/噪声过滤/非证据检测统一到 ObjectProjection 汇合点，消除 3 处重复。三层切分（段落→行→句子，≤3000）。per-chunk 编号体系 + sourcePage 列。read_paper 按 chunk 导航。排查过程见 `docs/research/2026-04-30-cache-hit-rate-investigation.md`
- batchGetPaperMetadata 移除 library filter（论文全局唯一，metadata 不依赖 library 归属）—— 修复 DR 报告 "Unknown" 作者问题
- LlmHelpers.ts 移到 Lib/（纯函数归属修正）
- 进程管理修复：Daemon/Semaphore/OCR pool 资源清理 + ServiceDownError 全链路传播
- tool 描述改进：candidateId vs paperId 区分 + corpus overview 搜索范围说明

**下一步：**
1. **存量 chunk 清洗方案设计**——现有 55 个巨型 chunk 需重投影，且清洗算法持续迭代需要 projection_version 机制。详见 `docs/plans/2026-04-30-session-handoff.md` §1
2. provenance 驱动的 3 项优化（禁用 s2_rec + enrich 扩展条件含 journal NULL + acquisition timeout 收紧）→ 预期 p50: 97s → 60s
3. 后端批 1 清理（`docs/plans/2026-04-26-frontend-prep-backend-fixes.md`）
4. 前端开发继续

## 产品哲学

**事实声明必须可溯源，领域知识允许不引用。** CiteMine 生成的每一条**事实声明**（数据、统计、研究结论）都必须可溯源到原文段落。但**领域常识**（定义、机制、公认事实）和**分析性综合**（比较、推断）不要求引用——这是学术写作的正常实践。如果证据不足以支撑某个话题，缩短该段并标注"证据有限"，不展开推测。拒答仅在全局证据极度不足时触发（< 5 条 evidence 或 < 2 篇论文）。

**论文是存储介质，不是阅读对象。** 单篇论文的理解（翻译、问答、摘要）已被通用 LLM（1M 上下文）彻底商品化，不需要专门产品。CiteMine 解决的是 LLM 单独做不到的三件事：
1. **发现未知文献**——跨库检索、全文获取、质量筛选、相关性排序
2. **检索已有文献**——段落级语义检索、证据溯源、跨文献知识提取
3. **跨源证据交叉验证**——论文 + 临床试验 + 监管数据 + 药物信息，多维度佐证

**SaaS 竞品（Undermind 等）是不可定制的黑盒：** 只出英文、只有一种深度模式、不能混合在线搜索与本地库、不能上传草稿结合论文库打磨、不能选 LLM、不能本地部署。CiteMine 全开源，用户完全控制检索范围、输出语言、研究深度、LLM 选择。

**快搜与 DR 的定位差异：**
- **快搜 = 搜索与整理**——帮用户找到、筛选、汇集信息。产出是 evidence list + 简短回答，像搜索引擎。用户已经知道要找什么，需要的是高效检索。
- **DR = 帮用户理解一个领域**——帮不懂该领域的人在一小时内建立领域认知框架。产出是叙事综述：识别核心争论、裁决矛盾、加权证据、连接跨主题关系、指出未解决问题。不是信息堆砌，而是认知构建——读完后用户理解"为什么"而非只知道"是什么"。

**DR 写作质量参考基线：** 4 篇高被引人类综述存放于 `docs/research/refs/`（Hou 2021 NatRevMat / Pardi 2018 NatRevDrugDiscov / Mitchell 2021 NatRevDrugDiscov / Lazebnik 2002 CancerCell）。评估 DR 产出质量时，对照这些范文确定差距——不是要求 AI 达到同等水平，而是识别哪些写作手法可以通过 prompt 改进、哪些超出了当前 AI 的能力边界。详见 `docs/research/INDEX.md` "综述写作参考范文"。

**创始人视角：** 药学本硕背景（生命科学），编程是业余爱好。产品洞察来自亲身经历——湿实验、脏数据、一年投稿周期、可复现性差、论文核心是从噪声数据中构建叙事。CS 背景的人做学术工具会觉得"搜几篇做个问答"就够了，因为 CS 的学术生态就是这样；但占学术界 90% 的传统学科需要的是**深度文献综述构建叙事脉络**，不是参考文献列表。CiteMine 的设计决策由领域痛点驱动，不由技术可行性驱动。

**北极星：迷失方向时回到这里——**
1. 论文是存储介质，不做单篇阅读，让通用 LLM 处理
2. 只打两个点：Deep Research + 快速搜索
3. 用户要的是可控性（语言、深度、范围、LLM），不是黑盒
4. DR 的目标是帮用户建立领域认知，不只是回答问题
5. 检索基础设施做模块化，为未来产品（AI 科研写作助手）留接口
6. 聚焦药学/生医垂直领域，跨源关联（论文 + 临床试验 + 监管数据）是核心差异化
7. 代码开源 + 服务分层——核心代码开源（信任），高级 provider + 期刊数据闭源（法律 + 维护 + 策展），托管版卖便利性不卖代码
8. 不在 0 用户阶段实施商业化——先用起来，有真实需求再启动

## 产品定位

**目标：药学/生医研究者的跨源证据检索引擎。** 纯开源，自用驱动，专注 Deep Research + 快速搜索。通过领域数据库（FDA/ClinicalTrials.gov/PubChem/ChEMBL）交叉检索超越纯论文搜索。

**运营模式：代码开源 + 服务分层**（2026-04-09 纯开源 → 2026-04-10 修正，详见 `docs/research/2026-04-10-commercial-model-revision.md`）
- 核心代码 100% 开源（信任 + 社区 + 声誉）
- 高级全文 Provider（SciHub/Unpaywall/Elsevier XML/Wiley TDM）+ 期刊数据 = 闭源（法律隔离 + 维护成本 + 策展数据）
- 开源版包含 OA 全文 Provider（arXiv + PMC），完整可用，不是阉割版
- 托管服务 = 未来商业化路径（卖便利性，不卖代码），但不在 0 用户阶段实施
- SiliconFlow 为默认 provider（一个 key 跑通 LLM + Embedding + Reranker）
- 开源用户和商业用户是两条独立获客渠道，不指望互相转化

**商业策略文档状态：**
- `docs/plans/2026-03-29-cloud-first-strategy-pivot.md` — 技术架构**部分恢复**参考价值；摩擦转化漏斗**仍废弃**
- `docs/plans/2026-03-30-go-to-market-strategy.md` — 多渠道分发**部分恢复**参考价值；数据飞轮**仍废弃**
- ~~`docs/plans/2026-03-21-product-roadmap.md`~~ — API Gateway、定价均不再有效（成本估算、用户画像仍可参考）

**差异化（2026-04-09 修正）：**
- 全文段落级检索（OCR + HTML 提取，不只搜摘要）
- 药学/生医垂直：PubMed/PMC + S2 + CrossRef + OpenAlex 为核心数据源
- **领域数据库交叉检索**（FDA/ClinicalTrials.gov/PubChem/ChEMBL/EMA 等）——论文 + 监管 + 临床试验三角验证
- Deep Research 报告引用可溯源到原文段落
- 全开源 + 可自建 + 可定制 LLM

**真正的壁垒（2026-04-10 修正）：**
1. PDF 提取和清洗质量——MuPDF + DocLayout-YOLO 混合管线，几个月打磨，竞品看代码能学但需要时间复现
2. 跨源关联智能——论文 + FDA + 临床试验 + 药物信息放在同一个检索空间，需要同时懂药学和工程
3. 检索引擎质量——entity-aware FTS + RRF + Reranker + position-aware blending，经过多轮调优
4. 高级全文 Provider + 期刊数据——持续维护成本（网站改版→修）+ 策展数据（23,442 本期刊），对非技术用户构成真实价值差

**用户画像（简化）：**
- **自己**（主力）：药学背景，读博期间自用，最严格的测试者
- **实验室同学**：相同痛点，前 5 个真实用户
- **开源社区**：有动手能力，会提 issue 和 PR

**本地 PDF 版面解析参考**：`PDFMathTranslate-next/`（本仓库同级目录）— 可选的本地 PDF 版面解析 + OCR 方案，待评估是否替代或补充当前 vLLM OCR 管线。

## 未来愿景

**下一个产品（读博期间探索）：AI 科研写作助手。** 上传原始实验数据、记录、参考论文 → AI 生成论文初稿。

核心挑战不在写作，在**数据准备**——标注缺失、前后矛盾、格式混乱的原始数据需要 Agent 自动审计、清洗、整理。技术前置条件：强 VLM（理解手写记录、仪器输出、图表含义）、统计分析、可视化生成。

**与 CiteMine 的关系：** 自然上下游——CiteMine 的论文库 + 段落级检索作为写作产品的文献引擎，用户不用重新搜文献。因此 CiteMine 的检索能力需保持模块化，可被未来产品作为 API 消费。

## 短期聚焦（2026-04-09 修正）

**药学垂直 + 自用驱动。只打两个点：Deep Research + 快速搜索。**

**做的事（按优先级）：**
1. MCP server（自用，读博时 IDE 内搜文献）
2. 收窄定位（聚焦 PubMed/PMC/S2/CrossRef/OpenAlex）
3. ClinicalTrials.gov 接入（第一个跨源能力，药学差异化）
4. 期刊推荐（自用，数据已就绪）
5. 最小前端（开源时别人能用）

**不做的事：**
- 功能层面：AI 单篇阅读（通用 LLM 已解决）、论文 Feed、学者画像、引用可视化
- 产品层面：~~摩擦转化漏斗~~、~~数据飞轮~~、~~防刷/风控~~（仍废弃）；Cloud 托管 + 服务分层 = 未来路径但不在 0 用户阶段实施
- 商业层面：路径已明确（代码开源 + 服务分层），但不在 0 用户阶段实施——先用起来，有真实需求再启动
- 工程层面：不参考 Python 旧实现，以 `docs/plans/` 文档为唯一权威来源

## 计划状态追踪

> 定期更新：已完成的删除，取消的标注原因，进行中的标注当前步骤。

### 当前决策（2026-05-01 更新）

**存量清洗 → provenance 优化 → 后端批 1 → 前端开发。**

1. **provenance 驱动的 3 项优化** — 禁用 s2_rec / enrich 扩展条件（含 journal NULL）/ acquisition timeout 收紧（~30 行，预期 p50: 97s → 60s）。**未实施**。
2. **后端批 1 清理**（`docs/plans/2026-04-26-frontend-prep-backend-fixes.md`）— schema 一致性 5 项 ~95 行。
3. **前端开发**已启动脚手架（`frontend/`，Vite + React 基础结构），继续开发。
4. **前端开发中发现的后端问题**：非阻断的**只记录到"已知问题"表，不修**。阻断前端功能的才修。
5. **存量 chunk 清洗方案** — 现有 55 个巨型 chunk 需重投影 + 清洗算法持续迭代需要 projection_version 机制。**待设计**。

**How to apply**：**剩余顺序**：(1) 存量 chunk 清洗方案设计 → (2) provenance 3 项优化 → (3) 后端批 1 → (4) 前端开发。

### 进行中

| 计划 | 文档 | 状态 |
|------|------|------|
| **前端开发** | `docs/plans/2026-04-27-frontend-initial-design.md` | **脚手架已搭建**（2026-04-27）：`frontend/` 目录，Vite + React 19 + 基础路由（SearchPage/DrPage/SettingsPage）+ Layout + mock data。基于 4 维度 RDD 调研：Linear sidebar / Consensus 二栏快搜 / DR 主时间线方案 C / Cherry Studio + 3 步 wizard 设置。**开发中** |
| **前端开发前置：后端 schema/协议清理** | `docs/plans/2026-04-26-frontend-prep-backend-fixes.md` | 完整后端审计 + 前端调研发现的 11 个 gap。批 1 schema 一致性 5 项 ~95 行（evidence shape/media URL/dr_ask_user options/journal quality JOIN/progressStep enum）；批 2 协议语义 5 项依赖前端实施决定（含调研产出：dr_agent_status / dr_writing_facts payload / DR 累计 cost）；批 3 架构清理含 LLM 引用模式 + defaultProfile + preset partial。前端开发前 1-2 天清理批 1 |
| **i18n 国际化** | `docs/plans/2026-04-22-i18n-strategy.md` | 设计完成，随前端一并实施 |
| 领域数据库接入 | `docs/research/2026-03-30-domain-database-survey.md` | ClinicalTrials.gov 优先 |
| **Online 快搜速度优化** | `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5 + `docs/plans/2026-04-26-provenance-tracking-handoff.md` §2-4 | **66 次查询基线（2026-04-26）**：p50=97s, p95=263s, avg=117s。SLO 60s 达标率 ~5%。时间构成：acquisition 31% + planning 24%（旧数据，新查询 4.5s）+ enrich 12% + search 12% + reranker 7%。**provenance 数据已就绪**，3 项可立即执行：(1) 禁用 s2_rec (2) enrich 跳过已有 abstract (3) acquisition timeout 收紧 15s/paper。预期 p50: 97s → 60s |
| **本地 PDF 导入元数据补全** | — | 通过 `papers/upload` 导入本地 PDF 时，只提取全文和 chunk，不补全元数据（标题、作者、DOI、期刊、年份等）。影响：检索质量（FTS 缺标题/作者字段、Planner 无法生成精确 entity）、DR 引用格式不完整、期刊质量评分缺失。**后续考虑**（本次清理批不动）：(1) 是否需要做——自用场景是否足够痛 (2) 如何做——PDF 内提取（首页启发式/GROBID）vs 外部 API 反查（CrossRef/S2 用提取的标题搜）vs 两者结合 (3) 优先级——前端开发前还是后 |
| **搜索过滤能力缺口** | `docs/plans/2026-04-28-search-filter-gap-analysis.md` | **2026-04-28 完整审计**。核心缺口：(1) paperType 5 个 provider 各自命名法，无归一化，过滤器未接入（P0）(2) search_library 零过滤参数——DR Writer agent 无法按年份/质量/类型过滤本地库（P1）(3) search_online 的 `databases` 和 `maxResultsPerQuery` 参数定义了但执行忽略（幽灵参数，P2）(4) language 字段已归一化存储但无过滤器（P3）。随前端一并实施 |
| DR 成本优化 | — | 待实施：按角色分模型 |
| **打包与分发** | — | 当前散装运行（`npx tsx src/CLI.ts`），需打包为可分发形态。**核心难点**：daemon spawn 依赖 `tsx/esm` loader + `.ts` 入口文件，打包后链路断掉。需解决：(1) daemon 入口定位（`import.meta.dirname` 在 bundle 后指向哪）(2) native 模块 external（better-sqlite3, patchright .node 文件）(3) `@/` path alias 解析（tsc-alias 或 esbuild）(4) CLI bin 入口（npm package 的 `bin` 字段）。路径：先 tsc 编译 → 测试 CLI + daemon 独立运行 → npm package 发布。优先级：前端开发之后、开源之前 |
| **代码保护 + Rust 核心模块** | `docs/research/2026-04-24-code-protection-and-distribution-strategy.md` | 设计完成（2026-04-24）。TS 骨架 + Rust napi-rs .node（检索管线 + OCR + 文本处理）。三层保护：L1 Rust strip+LTO / L2 V8 bytecode + JS 混淆 / L3 AES 加密。初期零成本。实施在前端之后、打包之前 |
| **商业模式与分发形态再评估** | `docs/plans/2026-04-24-deployment-forms-and-defaults.md` | **待调研**（2026-04-24 提出）。需重新评估：(1) 本地优先 vs 云端 vs 混合——存储成本（单用户 ~8GB）vs 云端去重可行性 (2) 向量压缩方案——当前 LanceDB HNSW-SQ 原始 float32 占 1.7GB，IVF_PQ/RaBitQ 可压缩 16-32x (3) media 可丢弃（纯文本 embedding）、PDF 可压缩入库 (4) 完全开源 vs 部分开源（TS 骨架开源 + .node 闭源）vs 完全闭源 (5) 获客渠道（B站/小红书/知乎 + 免费 API 额度）(6) 云端多租户去重架构（PDF/OCR/chunks/vectors 共享层 + 用户薄层）的工程复杂度 vs 收益。**（2026-04-24 更新）**：三种部署形态定义 + 默认值分层见 `docs/plans/2026-04-24-deployment-forms-and-defaults.md`——初期目标形态 ②（本地 + 运营方 API 代理，一揽子订阅）实施清单已列出 |
| **遥测 + 用户反馈收集** | — | 随前端一并设计。内容：pipeline tracing（p50/p95）、Sentry 错误上报、prompt/结果/用户评价三元组、使用情况 + 配置情况收集。先收集，opt-out 等有需求再加。**三层架构**：Sentry（错误上报）+ Mixpanel（产品分析/用户行为）+ 自定义 Tracer（管线性能）。**远期想法**：自建 tracer 收集系统，客户端上报 trace 到我们的后端，用日志处理框架做聚合分析 |
| **日志 / Tracing 埋点策略复审** | — | **2026-04-25 提出**。当前 `provider_skip` 等 trace event 用 `traceOpts?.tracer?.event(...)` optional chaining，**未启用 tracing 时完全静默**——用户没法从日志看到管线行为决策。需讨论：(1) 哪些事件值得同时打 log.warn / log.info，哪些只做 trace（区分"需要用户感知 vs 调试用"）(2) 现有 log 的 module 字段是否覆盖完整 (3) trace event 的 attrs schema 是否一致（DOI routing 已加 `provider_skip`、provenance 设计计划加 `provider_hit`/`provider_fail`/`provenance:funnel` 等，需要统一 taxonomy）(4) trace 文件的体积控制（每查询 ~150KB，长期会大）。配合前端日志/trace 查看 UI 一并实施 |
| **Browser Download** | `docs/plans/2026-04-24-browser-download-design.md` | **设计完成 + PoC 验证**（2026-04-24）。核心抽象：Extension = session-agnostic 浏览器借用通道（webvpn/sso/carsi 无关）。MV3 Extension + WebSocket + DNR 注入 Referer 架构稳定（14 任务零丢失）。7 出版商测试覆盖 5/7：Nature（19MB PDF）/Springer/Wiley 经 WebVPN + ACS/RSC 直连 OA；Elsevier/T&F 因 Akamai + CF bot detection 拦截 SW fetch 短期无法突破。速率控制 opt-in（每域名 1 并发 + 5-10s 间隔 + 每小时 30 篇上限）。实施路线图：Phase 1 MVP（前端完成后）+ Phase 2 Chrome Web Store 分发 + Phase 3 增强（content script fetch 等）|

### 已知问题

> 2026-04-30 更新：Writer Pipeline 重设计 resolve 3 项 DR 相关（引而不论 + answer_delta 重复 + 引用映射）+ HTTP 重试 resolve 1 项 + objectId 统一 resolve 1 项 + MDPI UA 三档 resolve 1 项。剩余按优先级：等 provenance 决策（s2_rec/enrich/fulltext）→ 等前端（大部分）。

| 问题 | 说明 |
|------|------|
| **PubMed 论文 journal 字段缺失（93%）** | Europe PMC API 对大量论文返回 `journalTitle: null`（已验证：直接 curl API 确认上游数据缺失，非 normalizer bug）。这些论文没有 `s2_id`，S2 enrich 没跑过，所以 journal 永远为 NULL。**影响**：DR 报告 References 显示 `*Unknown*`；期刊质量评分缺失。**修法**：enrich 条件从"没有 abstract"扩展为"没有 abstract **或** 没有 journal"——用 DOI 查 S2 回填 journal + s2_id。预期覆盖率：S2 对有 DOI 论文的 journal 填充率 >95% |
| **S2 Recommendations ROI 低** | **Provenance 数据已确认（2026-04-26）**：24 次查询、459 篇、仅 1 篇进 evidence（0.2% survival）、总耗时 81s。**决策：禁用**。详见 `docs/plans/2026-04-26-provenance-tracking-handoff.md` §3.1 |
| **S2 Enrich 耗时过长** | **Provenance 数据已确认（2026-04-26）**：enrich p50=9.3s p95=31.4s，是隐藏瓶颈（占 online_search 的 12%）。PubMed 92% / OpenAlex 80% 已有 abstract → 跳过这些 provider 来源论文可砍 50-80% enrich 时间。**决策：跳过已有 abstract 的论文**。预期 -5~15s |
| **Fulltext 信号量瓶颈** | `sem_wait:fulltext` p50=3.8s、p95=16.2s、max=20.3s。Provenance Table 2 显示 Elsevier 27 次失败（最大 paywall 源）、MDPI 7 次（OA 但 403）。per-span error.category 已就位，**下一步**：跑 10 次新 trace 分析 per-step timeout vs paywall 分布 |
| **Elsevier 子域名 FullText API 缺口** | `PublisherStrategies.ts` 只注册 `sciencedirect.com` + `cell.com` → Elsevier API 策略。`kireports.org`（Kidney International Reports）、`thelancet.com` 等 Elsevier 子品牌域名走不到 API。**修法**：用 DOI prefix `10.1016` 作为 fallback 路由，域名匹配不到时按 DOI prefix 查 `doi-prefixes.json` → 匹配 publisher → 选 API 策略。发现于 2026-04-25 trace 分析 |
| **SciHub 镜像可达性** | 2026-04-25 实测（中国大陆网络）：`sci-hub.se` DNS 失败、`sci-hub.ee`/`sci-hub.ren` 403、`sci-hub.ru`/`sci-hub.box` 302→`sci-hub.jp`（跟跳后可用）、`sci-hub.vg` 200 但返回 HTML 搜索页。当前配置 `sci-hub.se` 不可达，需更新 |
| **works 表 IF/quartile 缺失** | `works.impact_factor` / `works.sci_quartile` 全 null（`source_quality` tier 有值）。**根因**：ingestion 写 works 时只从 `NormalizedPaper.quality` 取（通常 null），没查 `journal_quality_cache`。**修法**：读 IF/quartile 时 JOIN `journal_quality_cache` 表（运行时查、不写死），保证数据随 easyScholar 刷新而更新。影响：ranking 公式 `paperQualityScore` 的 quartile/IF 两项、前端期刊标签展示、DR 报告引用质量标注 |
| **Cross-contamination（跨查询污染）** | 同 library 下旧查询入库的论文被新查询 retrieval 召回。Gastro IBD 查询混入 metformin 论文（rerank=0.064，低分但仍出现在 evidence #9）。**根因**：Online 模式先入库再检索，library 越大噪声越多。**待评估**：(1) per-query 隔离检索（只搜当次入库的 works）vs (2) library auto-cleanup vs (3) rerank score 最低阈值兜底 |
| **Reranker 细粒度语义区分不足** | Qwen3-Reranker-8B 无法区分 "base editing" vs "genome editing"（CRISPR 查询）、无关计量经济学论文拿到 rr=0.999（社科查询）。影响：偏弱领域的 evidence 质量。**待评估**：(1) 换更大 reranker（代价：延迟+成本）vs (2) query-specific negative examples vs (3) 接受现状（8/10 领域质量 OK）|
| **同一论文多 chunk 重复出现** | ann + fts 两路召回命中同一篇论文不同 chunk → evidence 里同一论文占 2-3 条。blending 层应限制 per-paper max evidence 数。**待实施**：`candidateFusion` 加 per-workId 去重或 cap |
| **Embed 背压导致 enqueue 等待** | Medical 查询 embed_enqueue avg=14.6s，SocSci avg=8.8s — embed_flush 3s/batch 跟不上入库速度。**根因**：embedding API 吞吐受限。**待评估**：(1) 增大 batchSize (2) embedding 并发 (3) 异步 embed（先返回 evidence，后台补 embed）|
| **CLI `dr status` UX 差** | `dr status` 输出不直观：(1) 状态标签太笼统（`searching`/`error`），看不到当前阶段（coordinator/researcher/evaluator/writer）、轮次、步数；(2) 无进度百分比、无已入库论文数、无耗时；(3) recent events 是原始 JSON，不可读；(4) 无 `--verbose` 选项。长时间 DR（maxStepsPerAgent=999）下只能读 DB 或日志才能判断进度。**优先级低**：前端上线后 CLI 监控需求消失 |
| **paperType / isOpenAccess 入库时未写入** | `NormalizedPaper` 上有 `paperType` 和 `isOpenAccess` 字段，各 provider normalizer 也填了值，但 `ingestPaper()` 写入 works 表时没有映射这两个字段。结果：1202 篇论文 paperType 全 NULL、isOpenAccess 全 0（默认值）。language 字段正常（99.9% 填充）。**影响**：paperType 过滤器（gap analysis P0）即使实现了也无数据可过滤；isOpenAccess 统计不可信。**修法**：在 ingestion 写入 works 的代码中补上 `paperType` 和 `isOpenAccess` 字段映射。已有论文需要 backfill（从 S2/OpenAlex enrich 回填，或 reindex 时修复） |
| **大表格 chunk 未走 table 管线** | Chunking 阶段未识别 Markdown/HTML 表格并路由到 table 管线（TATR）。导致大型比较表格作为单个 `lexical_text/text` chunk 存储，最大 13.6K chars（~3400 tokens）。Top 4 最长 chunks 全是表格（临床试验注册表、delivery system 比较矩阵等）。128 个 >3000 chars 的 chunks 占 1.6%。**影响**：search_library 命中这些 chunks 会导致 tool result 膨胀，增加 agent loop 的 context 和 LLM API 成本。**修法**：在 chunking 管线中加 Markdown 表格检测（`\|.*\|` 行模式）和 HTML `<table>` 标签检测，命中后走 table 管线拆成 `table_row` chunks（avg 248 chars / 62 tokens vs 当前 13K 单块）。发现于 2026-04-29 DR cache 优化分析。**复现**：`node -e "const db=require('better-sqlite3')('data/app.db'); const r=db.prepare('SELECT length(rv.content) as len, rv.view_type, rv.object_type, substr(rv.content,1,150) as preview FROM retrieval_views rv JOIN works w ON w.id=rv.work_id WHERE w.library_id LIKE \'dr-%\' ORDER BY len DESC LIMIT 20').all(); r.forEach((c,i)=>console.log((i+1)+'. '+c.len+'chars '+c.view_type+'/'+c.object_type+': '+c.preview.replace(/\\n/g,' ').slice(0,100)))"` — 查看最长 chunks，确认 top 结果含 `\|` 或 `<table>` 标记 |
| ~~**跨 Library 论文重复入库**~~ | **已 resolve**（2026-04-30 Library-as-Tag 重构）。works 全局唯一 + `library_works` junction table，论文不再物理复制。详见 `docs/plans/2026-04-30-library-as-tag-redesign.md` |
| **acquisitionTrace 记录不完整 + provider 未归一化** | 两个问题：(1) **记录时机不对**——`acquisitionTrace` 只记录了 fulltext HTML API 这一步的尝试，PDF 下载阶段的 provider 级联（SciHub → PMC PDF → DOI direct → Unpaywall 等）的逐步成功/失败没有记录到 trace 里，只出现在日志中。所以 `download: 279, 100%` 是假象——实际 PDF 下载过程中 SciHub 返回 null、PMC 403、Elsevier paywall 等失败都被 fallback 链吞掉了。(2) **provider 名称未归一化**——`provider` 字段存具体 URL（`fulltext:https://api.springernature.com/...`）而非 provider 名称（`springernature_api`）。**修法**：(a) PDF 下载的 provider 级联链也写入 `acquisitionTrace`，每步记录 provider 名称 + 成功/失败 + error category + 耗时 (b) 归一化 provider 名称 (c) 失败时必须填写 error category。`scripts/provider-stats.ts` 已有临时清洗逻辑可参考 |

### 持续

> 没有"完成"状态的长期任务。周期性执行，每轮结果追加到对应文档。

| 计划 | 文档 | 节奏与方法 |
|------|------|-----------|
| **社媒痛点调研** | `docs/research/2026-04-14-social-media-pain-point-research.md` | **触发**：每次功能上线前搜一轮（验证命中 + 收集新痛点）。**方法**：浏览器直接访问平台（小红书/知乎用 chrome MCP，Reddit 用 Playwright old.reddit.com），截图 + JS 提取 + 实时分析。**当前进度**：第一轮 8 篇（2026-04-14），核心发现：引用幻觉三层模型（L1 纯幻觉/L2 移花接木/L3 正确）、中英文社区态度鸿沟、学科痛点递增。**下一轮目标**：扩到 50 篇量化痛点提及率，覆盖药学子领域（药理/临床/药剂/药化），详见文档内模板和平台评估表 |

### 搁置

| 计划 | 文档 | 原因 |
|------|------|------|
| Cloud-First 战略 | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md` | 2026-04-10 修正：技术架构部分恢复参考价值；摩擦转化漏斗仍废弃（详见 `docs/research/2026-04-10-commercial-model-revision.md`） |
| Go-to-Market 策略 | `docs/plans/2026-03-30-go-to-market-strategy.md` | 2026-04-10 修正：多渠道分发（npm/MCP/OpenClaw/Docker）恢复参考价值；数据飞轮仍废弃 |
| Provider 插件化 | `docs/research/2026-04-01-provider-plugin-architecture.md` | 2026-04-10 修正：不做 Open Core，但高级 provider 独立包/仓库（法律隔离 + 维护成本），核心代码单仓库开源 |
| Phase 7 OHR-Bench 评测 | `docs/plans/phase-7-ohr-bench.md` | 召回效果已满足当前需求，后续需要量化改进时再启动 |
| Electron 打包 | `docs/plans/2026-03-14-electron-architecture.md` | 功能开发优先，桌面分发延后；打包方案见单文件打包调研 |
| API 文档 | `docs/plans/2026-03-14-api-documentation.md` | 前端开发前再写 |
| 期刊推荐 | `docs/plans/2026-03-24-journal-recommendation.md` | 数据已就绪（本地 23,442 本期刊），自用功能，优先级低 |
| Query Routing + Library Analysis | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据，手动选快搜/DR 够用；Library Analysis 等前端上线后评估 |
| Google Scholar Provider | `docs/research/2026-04-15-google-scholar-investigation.md` | 所有自动化方案不可靠（JS 渲染 + reCAPTCHA + IP 检测），业界方案本质是代理池（~$50/月）。与现有 7 源高度重叠，边际价值低。代码保留但默认禁用 |

### 放弃

> 明确不做。记录原因避免未来（包括未来的自己）重新考虑。

| 计划 | 文档 | 放弃原因 |
|------|------|---------|
| Benchmark 评测（LitQA2/LAB-Bench/PubMedQA） | `docs/research/2026-03-29-academic-agent-benchmark-survey.md` | **2026-04-24 确认放弃**。类目错配：这些 benchmark 测单问题-单答案的事实 QA，CiteMine 的价值在多段叙事构建 + 可溯源 + 跨源关联，没有标准答案可判分。在这些 benchmark 上跑赢 Undermind 0.5 分不说明 CiteMine 在药学叙事综述场景有优势——CS benchmark 不包含传统学科需要的约束（详见第一原则 #15「在约束框内评估」）。**实际能评估 CiteMine 的三件事**：(1) 自用信号——写综述顺不顺手；(2) 小范围盲评——实验室同学对比 CiteMine 生成的 introduction vs 手写；(3) 固定回归集——20-30 query top-10 命中防退化（教训 #45）。这三个够了，不需要 benchmark |
| `serve --config` 只接受 JSON | — | dev-only 场景，自己转 JSON 即可，不值得支持 .env 解析 |

### 已完成（仅保留参考文档路径，完整清单见 `docs/plans/completed-archive.md`）

- Phase 1-8、Pipeline/结构重构、FullText/Zotero/Multi-library/CAS/双语/元数据
- DR 全套：框架 + 工具 + 质量优化 5 阶段 + E2E + context management + 成本优化
- Settings 重构、CLI、日志系统改造、后台任务架构、Daemon + MCP
- 检索质量重设计：entity-aware FTS + RRF + reranker + position-aware blending
- Online 管线修复 5 项 + PDF 提取管线 + OCR 后处理 + 表格提取 TATR
- 重索引命令（2026-04-22）：交替表名 + checkpoint + 并发 embedding + 早停 + HNSW 自动建索引
- Pipeline Tracing（2026-04-23）：5 PID + ann_embed/ann_lance/embed_api/lance_write/rerank_api/dr_llm_call
- Chunk 质量修复 Fix 1-5（2026-04-22）
- SiliconFlow provider（2026-04-23）：embedding 并发 batch + reranker instruction
- 检索速度优化（2026-04-23）：Local 58s→7s（HNSW + 8B reranker + Step-2-Mini planner）
- Reranker 分数区分度（2026-04-23）：0.6B→8B + minRerankScore 阈值（`docs/research/2026-04-23-reranker-score-discrimination.md`）
- Trace 可观测性重设计（2026-04-24）：M3-M14 全部修复、LLM onUsage callback、Embedding/Reranker usage、Reindex tracer、span 安全审查修复（`docs/plans/2026-04-23-trace-observability-redesign.md`）
- Browser Download 架构设计 + PoC 验证（2026-04-24）：MV3 Extension + WebSocket + DNR；5/7 出版商覆盖；设计文档 `docs/plans/2026-04-24-browser-download-design.md`——实施（代码）待前端完成后启动
- **2026-04-25 清理批**（resolve 已知问题 7 项）：
  - **DOI publisher routing**（`docs/plans/2026-04-25-doi-publisher-routing.md`）：`resources/doi-prefixes.json` 3416 prefix → 3214 canonical publisher；`Lib/DoiPrefix.ts` + `Lib/ProviderScope.ts`；PdfSourceDispatch + FullText API 加 scope filter（`provider_skip` trace event）；ProviderRegistry 启动校验 PROVIDER_SCOPE 与 prefix 表一致。消除 wiley_tdm 0% 命中浪费 + Elsevier API 跨域调用浪费
  - **预印本直接 URL + 语言代码规范化**：`Lib/PreprintUrls.ts` 覆盖 bioRxiv/medRxiv（10.1101 by journal）/ arXiv（10.48550）/ Research Square（10.21203）；`Lib/LanguageNormalize.ts` ISO 639-2/locale → ISO 639-1（25+ 语种）；wired into 5 search providers（PubMed/S2/OpenAlex/CrossRef/Core）；`IngestionInput.metadata.language` + `resolveLanguage()` provider 优先 heuristic 兜底。修 bioRxiv 6/6 失败 + Chinese thesis with English abstract 误标 en
  - **PMC 超时上限 10s**：`FullTextExtractor.ts` `Math.min(scraperConfig.timeoutMs, PMC_TIMEOUT_MS)` 失败快速失败，尊重用户更紧的 timeout
  - **Settings reload + writable section 扩展**：`POST /api/settings/reload` + `citemine settings reload`（dev 工具）；CLI `WRITABLE_SECTIONS` 加 `onlineSearch` / `contactEmail`；`SECTION_TO_API` 映射处理 onlineSearch → search 和 contactEmail → retrieval body composition
- **Acquisition 管线优化**（2026-04-26）：路线图 7 项中 6 项完成（§2.4 放弃、§2.6 搁置需 3 个月数据）。UA 三档（§2.1）+ DOI 质量门控（§2.2）+ HtmlChallengeDetector CF/Akamai/paywall 检测（§2.3）+ ContentSniff PDF/HTML 嗅探（§2.5）+ SciHub 镜像更新 + 两级冷却退避（§2.7）+ Fast-fail hosts（§2.8）+ ErrorClassifier 12 分类。详见 `docs/plans/2026-04-25-acquisition-optimization-roadmap.md`
- DOI 去重大小写修复（2026-04-25）：`SearchDispatch.ts` dedup 用 `doi.toLowerCase()` 做 key
- OpenAlex 期刊元数据错误缓解（2026-04-25）：S2 enrich 回填 journal。根因是 OpenAlex 上游 ISSN 映射错误，无法彻底修复
- Preset / 配置源重构（2026-04-25→26）：`DEFAULT_RUNTIME_SETTINGS` 嵌入代码，preset 文件从 git 删除，用户 preset 存 `${DATA_DIR}/presets/`。详见 `docs/plans/2026-04-25-preset-refactor-and-testing-handoff.md`
- **Pipeline Provenance 追踪**（2026-04-26）：NormalizedPaper.sources + dedup merge + PaperFunnel 类 + 7 provenance events（plan/dedup/filter/rank/ingest/evidence/funnel）+ ErrorClassifier（12 分类）+ analyze-provenance.ts 分析脚本。24 次 trace / 3994 篇论文采集。详见 `docs/plans/2026-04-26-provenance-tracking-handoff.md`
- **Context Compaction 重设计**（2026-04-27）：Turn-based compaction + validateMessageStructure + circuit breaker + MODEL_ALIASES（deepseek-reasoner→v4-flash 1M）。修复 evaluator crash + compaction 后消息结构错误。详见 `docs/plans/2026-04-27-context-compaction-redesign.md`
- **DR 基线复测 + 模拟同行评审**（2026-04-27）：DR 复测 22/22 checks（字数+71%、覆盖率 100%、成本-86%）。5 位模拟审稿人全票 Reject（36/100）→ 识别 P0 引用映射断裂 + 13 项改进清单。详见 `docs/plans/2026-04-27-dr-evaluation-report.md`
- **前端初步设计**（2026-04-27）：4 维度 RDD 调研（Linear sidebar / Consensus 二栏 / DR 主时间线方案 C / Cherry Studio 设置 wizard）。详见 `docs/plans/2026-04-27-frontend-initial-design.md`
- **DR Writer Pipeline 重设计**（2026-04-28→30）：串行写作 + search-as-you-write + [ctx-xxx] 引用 + 独立 Reviewer（4 维 rubric D1-D4）+ targeted revision agent loop + 12 条写作规则 + 9 条风格原则 + handoff 隔离（教训 #55）+ ServiceDownError 传播。去掉 3 个补丁阶段 + 新增 3 个。`62df0f2` + `220dce4`。详见 `docs/plans/2026-04-28-writer-pipeline-redesign.md`
- **HTTP 重试 + 熔断 + 管线中止**（2026-04-30）：L1 withRetry defaultShouldRetry（AbortError + retryable=false 排除）+ 22 个 boilerplate shouldRetry 删除；L2 ServiceHealth 永久熔断（401/403 billing → ServiceDownError）+ resetHealth on settings reload；L3 ingestion rollback 覆盖 PDF+fulltext + preflight health check。`7f80f62`。详见 `docs/plans/2026-04-29-http-retry-middleware-redesign.md`
- **objectId 格式统一**（2026-04-30）：`generateId()` 提取到 `Lib/IdGenerator.ts`，Zotero + PaperRepository 改用 ctx- 前缀格式，消除 UUID / dr-copy-* 混用。`9f9fdd1`
- **2026-04-30 已知问题 resolve 批**（共 4 项）：
  - **DR Writer "引而不论" + 绝对性判断** — Writer Pipeline 重设计实施后 resolve。串行写作 + 12 条写作规则 + 独立 Reviewer rubric 检查 hedging + revision agent loop（`62df0f2` + `220dce4`）
  - **DR answer_delta 重复输出** — Writer Pipeline 重设计后 resolve。section 进度改用 `dr_writing_section` 事件，`answer_delta` 只在最终 fullReport 发一次
  - **MDPI PDF 403** — UA 三档策略实施后 resolve（`90d2f5d`）。`UA_BY_DOMAIN` 注册 MDPI → CURL_UA
  - **DR Writer Phase 2-5 非流式** — Writer Pipeline 大改后原描述不再适用（旧阶段已不存在）。流式需求待前端开发时按新架构重新评估
- **Library-as-Tag 数据模型重构**（2026-04-30）：`works.library_id` → `library_works` junction table。论文全局唯一，library 是标签。`copyPaperToLibrary`（120 行物理复制）→ `addPaperToLibrary`（5 行 INSERT junction）。消除 38% 存储重复。LanceDB 去 `libraryId` 字段 + workId BTree 标量索引。启动时 compaction + 孤儿清理。13 个 src 文件 + 5 个 scripts 文件改动。3 轮 review（内部 + superpowers + Codex gpt-5.5）。详见 `docs/plans/2026-04-30-library-as-tag-redesign.md`
  - 附带修复：`zotero_sync_version` 列缺失、`search_online` cache key 缺 filters、`search_library` cache mutations 后不失效、`switchLibrary` 去掉不必要的活跃查询限制、`getQueryWithContexts` 去掉 library_id 过滤（查询切库后不再消失）、`GET /api/papers` 加 `?libraryId=` 覆盖
- **LanceDB 存储压缩调研**（2026-04-30）：量化（PQ/RaBitQ）只压缩索引不压缩存储。1.7GB 主要是 Lance 版本碎片。启动时 `table.optimize()` compaction 预期回收 30-50%。详见 `docs/research/2026-04-30-lancedb-storage-compression.md`
- **OCR/HTML 管线后处理统一**（2026-04-30→05-01）：chunk 切分/噪声过滤/非证据检测统一到 ObjectProjection 汇合点。三层切分（段落→行→句子，≤3000 chars）通过递归 `greedySplit`。per-chunk 编号体系 + `sourcePage` 列保留原始页码。`read_paper` 按 chunk 导航（`start`/`end`）。非证据过滤增强（caption 双信号 + Harvard ref pattern）。`formatChunkLabel` 统一标签格式。详见 `docs/plans/2026-04-30-pipeline-post-processing-unification.md` + `docs/research/2026-04-30-cache-hit-rate-investigation.md`
- **batchGetPaperMetadata library filter 移除**（2026-05-01）：论文 metadata 查询不再按 library 过滤——修复 DR 报告 "Unknown" 作者/期刊。根因：`search_library` 搜全库但 metadata 只查当前 library set
- **LlmHelpers 移到 Lib/**（2026-05-01）：纯函数归属修正，`formatChunkLabel` / `formatEvidenceBlocks` / `sanitizeLlmArgs`
- **进程管理 + ServiceDown 传播**（2026-05-01）：Daemon/Semaphore/OCR pool 资源清理 + ServiceDownError 全链路传播到 search/ingestion pipeline

## 架构约束

### 技术栈

- 运行时：Node.js（tsx），**不使用 Bun**；包管理器：**yarn**
- 存储：SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis/Postgres/消息队列**
- ML 推理全部通过 API：SiliconFlow Embedding (Qwen3-VL-Embedding-8B) + Reranker (Qwen3-Reranker-8B) + OCR + LLM API。本地 vLLM 可选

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
用户问题 → Planner（coreEntities + 跨语言 rewrites）→ FTS(AND/OR + entity-only) + ANN 双路召回 → RRF 融合 → Reranker 打分（不截断）→ Position-aware Blending（min-max RRF + reranker）→ Evidence → 流式回答
```

### 依赖方向

```
Lib/ ← Providers/ ← Services/ ← Routes/
```

严禁反向。Provider 逻辑不入侵编排层，所有 provider 通过 `Lib/ProviderRegistry.ts` 注册，禁止 switch/case dispatch，禁止动态 import（除 `Lib/Browser.ts` 内 patchright 懒加载）。

### 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，通过 `Services/*/Repository.ts` 操作
- SSE/timing/abort 通过 `Lib/PipelineContext.ts` 集中管理
- download+OCR+embed 管线统一在 `IngestionPipeline.ts`，不在其他地方重建

### LLM / Embedding / Reranker 配置

Provider 模式（Cherry Studio 风格）：一个 Provider = 连接配置 + 内嵌 models[]。Embedding / Reranker 自包含（无 connectionId 间接引用）。

配置源分层（2026-04-25 重构后）：

| 层 | 位置 | 内容 | 何时读取 |
|---|------|------|---------|
| 空模板 | `src/Lib/DefaultSettings.ts` `DEFAULT_RUNTIME_SETTINGS` | schema 完整、credentials 全空 | 仅 seed / `settings reset` |
| 运行时数据 | DB `settings` 表 | 用户实际配置（含 credentials） | 每次 `getSettings()` |
| 用户预设 | `${DATA_DIR}/presets/<name>.json` | 完整 RuntimeSettings 快照（含 credentials） | `preset apply` / `preset save` |
| Bundle 资源 | `resources/model_capabilities.json` | OpenRouter 模型能力快照（只读） | ModelCapabilities fallback |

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

Settings API（per-page 保存，每个设置页面对应一个 POST）：
```
GET  /api/settings              完整配置（只读，前端一次加载）
POST /api/settings/providers    LLM 服务列表（Provider[] 完整覆盖，后端自动生成 ID）
POST /api/settings/embedding    嵌入模型配置
POST /api/settings/reranker     重排模型配置
POST /api/settings/search       搜索引擎 + PDF 源 + 下载 + 全文获取
POST /api/settings/retrieval    检索参数 + 期刊质量
POST /api/settings/ocr          OCR 配置
POST /api/settings/llm          LLM 角色分配（planner/answer/summarizer/dr.*）
POST /api/settings/deepResearch DR 步数限制（maxRounds、maxStepsPerAgent 等）
POST /api/settings/presets      预设 CRUD（data = 完整 RuntimeSettings 快照，存到 ${DATA_DIR}/presets/）
```

### 后台任务（TaskRegistry + Observer SSE）

长任务（查询、DR、论文导入、Zotero）通过 `Lib/TaskRegistry.ts` 在后台运行，不绑定 SSE 连接。SSE 只是观察者，断开不取消任务。

- **创建**：`startBackgroundTask(taskId, executor)` → 返回 AbortSignal
- **观察**：`attachObserver(taskId, write)` → 回放 ring buffer + 附加为实时观察者
- **取消**：`cancelTask(taskId)` → 唯一取消方式
- **重连**：各 Route 的 `GET /:id/stream` → 从 DB 回放 + 附加观察者
- **清理**：完成后 5 分钟自动从 registry 移除

API 端点模式：
```
POST /api/queries              → 创建查询 + 返回 SSE 观察流
GET  /api/queries/:id/stream   → 重连到运行中的查询
POST /api/queries/:id/cancel   → 显式取消
POST /api/papers/upload        → 上传 PDF + 返回 SSE 进度流
GET  /api/papers/tasks/:id/stream → 重连
POST /api/papers/tasks/:id/cancel → 取消
POST /api/zotero (import/export/sync) → 返回 SSE 进度流
GET  /api/zotero/tasks/:id/stream    → 重连
POST /api/zotero/tasks/:id/cancel    → 取消
```

### 性能 SLO

首条证据 < 5s (p95)，Local 完成 ≤ 30s，Online 完成 ≤ 60s，证据展示不被回答生成阻塞。

**实测性能（2026-04-26 更新，66 次 Online 查询统计）vs 目标：**

| 模式 | 当前实测 | SLO 目标 | 差距 | 瓶颈 |
|------|---------|---------|------|------|
| Local 快搜 | **9.1s** (p50) | ≤ 30s | **达标 3x** | planning 4.5s + reranking 3.1s |
| Online 快搜 | **97.3s** (p50, 66 次) | ≤ 60s | **超标 1.6x** | acquisition 31% + enrich 12% + search 12% |
| Online 快搜 | **263.1s** (p95, 66 次) | ≤ 60s | 超标 4.4x | 长尾 acquisition + 旧数据慢 planning |
| Deep Research | 30 ~ 60 min | 未定义 | — | 符合预期 |

**Local 优化历程**：58s → 14s（HNSW 索引 + SiliconFlow 8B reranker）→ 7.4s（Step-2-Mini planner）。

**Online 优化历程**：97s → 88.7s（禁用 browser）→ 45.2s 最佳单次 → p50=97.3s（66 次基线）。**下一步**：禁用 s2_rec + enrich 跳过 + timeout 收紧 → 预期 p50: 60s。详见 `docs/plans/2026-04-26-provenance-tracking-handoff.md` §4。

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

## 架构演进教训（精简版）

> 完整版含 49 条教训 + 案例分析见 `docs/architecture-lessons.md`。教训 #1-#9, #15-#17, #19-#22, #29-#33, #37 的核心规则已蒸馏入第一原则 #1-#13，此处只列第一原则未覆盖的具体执行规则。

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
- `settings reset` 区分"配置"和"凭证"，reset 不覆盖 apiKey/token/email

### LLM Agent Loop 与 Prefix Cache (#50-#54)

> 2026-04-29 DR 成本优化中发现。一行 `injectTodoReminder` 修复使 cache hit 从 40% → 81.5%，成本从 ¥7 → ¥1.2（-83%）。

- **#50 绝对不修改历史消息**：LLM prefix cache（DeepSeek/OpenAI/Anthropic）是精确前缀匹配。修改 `messages[i]`（i < messages.length-1）会使 i 之后的所有 tokens cache 失效。任何需要更新的状态信息（todo status、budget warning）必须 append 新消息到末尾，不能 in-place 修改。反面案例：`injectTodoReminder` 在 messages 中间找到旧 todo 消息并替换内容 → 每次 todo 状态变化时几万 tokens 的 cache 全部失效。
- **#51 事件/变量命名必须匹配实际语义**：`dr_agent_thinking` 实际携带的是 `content`（正式输出）而非 thinking → 直接导致分析时误判 section prose 在 reasoning 里。改为 `dr_agent_text`（content）和 `dr_agent_thinking`（reasoning_content）。命名骗人比没有注释更危险。
- **#52 LLM-to-LLM 通信用 free-text，code 控制流用结构化**：Agent 之间传递信息时，如果消费者是 LLM → 直接传 free-text（LLM 读原文比读解构后的碎片更有效）。只有代码需要做布尔决策/任务路由时才需要结构化字段。反面案例：`buildWriterHandoff` 把 evaluator 的 rich free-text 解构成 `conflicts[]`、`weakAreas[]`、`keyFindings[]`，再在 Writer 里拼回文本 → 叙事结构建议、信心评估等高价值信息全部丢失。
- **#53 Agent loop 的 prose 输出必须有显式步骤**：DeepSeek reasoning 模型在 tool-calling step 的 content 输出不可预测——有时 prose 在 content，有时只有 tool call 参数。不能依赖"最后一步碰巧输出了 prose"。解法：todo 完成后插入显式 prose step（`preSummaryPrompt`），和 handoff summary step 分离。两步各司其职：prose step 输出正文，summary step 输出交接笔记。
- **#54 Prefix cache 优化的优先级**：(1) 不修改历史消息（收益最大，我们从 40→81%）(2) 静态内容前置、动态内容后置（user message 结构优化）(3) 减少单步 tool result 体积（`read_paper` 限页）(4) tools 定义保持顺序一致。参考论文 arXiv:2601.06007 "Don't Break the Cache"。
- **#55 不在当前步骤的 prompt 里剧透后续步骤**：LLM 是自回归模型——system prompt 里提到"后面会有 X 步骤"，attention 机制会把 X 的概念混入当前输出的概率分布，导致模型提前生成后续步骤的内容。反面案例：section writer 的 system prompt 写了"You will be asked for a handoff note in a SEPARATE step"，结果模型在 prose step 就输出了 handoff note，正文丢失。修法：后续步骤的指令只在执行时通过 `summaryPrompt` 注入，system prompt 里不提及其存在。同理，"Do not do X"反而强化了 X 的存在——不如直接不提。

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
