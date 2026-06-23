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
系统中的每个设计决策都隐式依赖某些前提。当前提被后续改动废除但下游决策没有同步更新时，系统处于"隐性不一致"状态——每个组件孤立看都正确，但组合产生非预期行为。这类 bug 极其隐蔽：不会在单次 code review 中被发现，只在时间维度上跨多个 commit 追溯时才能看到。**诊断方法**：当某个行为被修改（如搜索范围从"只搜本库"→"搜全库"），立刻 grep 全项目搜索所有依赖旧行为的代码和文档，逐条确认是否需要同步更新。**预防方法**：关键前提变更时在 commit message 或 PR 中显式列出"受影响的下游假设"清单。CiteMine 案例：search_library 从第一天起就搜全库（偏离了"只搜 DR library"的设计文档），但 per-library 物理复制、per-library metadata 查询、per-library corpus overview 都假设"只搜本库"——2 个月后以"38% 存储重复"和"Unknown 作者"的形式暴露。外部案例 1：Linux 内核 CVE-2025-0927（xint.io/blog/copy-fail-linux-distributions）——2011 年 AF_ALG splice 引用 page cache、2015 年 authencesn 写 scratch 到 dst、2017 年 src=dst 优化，三个独立正确的 commit 组合成提权漏洞，9 年后才暴露。维护者 Herbert Xu 的修复是**回退前提**（恢复 src≠dst），而非在错误前提上叠补丁——这是教训 #14 的正面教材。外部案例 2：npm 供应链蠕虫 Shai-Hulud（2026-05，stepsecurity.io/blog/mini-shai-hulud）——跨 4 个独立产品的信任假设组合失效：GitHub 假设 workflow 代码可信（被 `pull_request_target` + checkout fork 打破）→ Actions Cache 假设写入者可信（cache 跨 workflow 共享，投毒 pnpm store）→ Linux 假设同 uid = 同信任域（`/proc/pid/mem` 读 Runner.Worker 内存偷 OIDC token）→ npm 假设合法 token = 合法意图（用偷来的 token 发布带毒包，甚至带有效 SLSA provenance 签名）。每一步都利用上一步的隐含信任假设，蠕虫沿依赖链自动传播。外部案例 3：NGINX CVE-2026-42945（depthfirst.com/research/nginx-rift，18 年 heap overflow → RCE，CVSS 9.2）——**跨执行阶段**的前提漂移，同一请求内四个独立正确的机制组合成致命溢出：rewrite 的 `is_args=1` 设在主引擎上 → `set` 触发 `complex_value_code` → length pass 用零化 sub-engine（`le.is_args=0`，不 escape，返回原始长度）→ copy pass 用主引擎（`e.is_args=1`，escape 每字节扩展 3×）→ 100 bytes buffer 写入 300 bytes。修复一行（`le.is_args = e.is_args`），发现需要同时理解四个子系统。潜伏 18 年的原因：code review 按文件/模块组织，天然看不到跨模块的不变量违反。外部案例 4：乌伯林根空难（2002，71 人遇难）——**跨文化**的前提漂移：TCAS 配对协调算法的前提是"两架飞机都遵从 TCAS"，但俄航训练手册规定"空管优先于 TCAS"。图-154 听空管下降 + DHL 听 TCAS 下降 → 相撞。两个执行者对同一个条件的判断不同，且没有机制检测分歧——和 NGINX CVE 中 length pass 与 copy pass 对 `is_args` 的判断不同是精确同构。修复：ICAO 强制 TCAS RA 绝对优先于空管指令。**维度总结**：CVE-2025-0927 是**跨时间**（9 年 3 commit），Shai-Hulud 是**跨组织**（4 个产品），CVE-2026-42945 是**跨执行阶段**（同一请求内），乌伯林根是**跨文化**（训练标准不同），Akari 数据丢失是**跨抽象层**（git+fs+agent，13 分钟内）。五个维度覆盖说明前提漂移不是特定领域的 bug 模式，而是组合系统的固有属性——"局部正确性不能组合出全局正确性"（形式验证称 compositionality problem，经济学称合成谬误，安全工程称 Normal Accident Theory）。**启示**：单一代码库内的前提漂移可以靠 grep + commit message 纪律防御；跨组织/跨文化的前提漂移没有等价工具，最终防线只能是理解整条链路的人做最小权限配置。航空业的 70 年经验：不是消除组合风险（不可能），而是在每个接口加独立交叉检查（CRM/readback/TCAS 优先/指差確認），降低"所有洞同时对齐"的概率。详见 `docs/research/2026-05-15-premise-drift-cross-domain-case-study.md`。



## 项目概况

**CiteMine** — 药学/生医研究者的跨源证据检索引擎（论文 + 领域数据库交叉检索）。纯开源，自用驱动，专注 Deep Research + 快速搜索。TypeScript（Hono + Drizzle + SQLite + LanceDB）。运行时：Node.js（tsx）。包管理器：**yarn**。

### 产品定位

**核心能力：** (1) 发现未知文献——跨库检索、全文获取、质量筛选 (2) 检索已有文献——段落级语义检索、证据溯源 (3) 跨源证据交叉验证——论文 + 临床试验 + 监管数据（FDA/ClinicalTrials.gov/PubChem/ChEMBL）

**快搜 vs DR：** 快搜 = 帮用户找到信息（evidence list + 简短回答）；DR = 帮用户理解一个领域（叙事综述，识别争论、裁决矛盾、加权证据）。DR 的价值不是"替你写综述"（生成的综述永远差一截——缺作者的判断力和品味），而是"替你读文献"——用 50 分钟完成一个月的文献阅读量，用户拿到地图后去做只有自己能做的事（跨领域推论、精读关键论文、形成自己的研究想法）。对标物：高年级博士生花两周做的 journal club presentation，不是 Nature Reviews 专家综述。

**运营模式：** 核心代码 100% 开源；高级全文 Provider + 期刊数据闭源（法律隔离 + 维护成本）；SiliconFlow 为默认一键 provider。不在 0 用户阶段实施商业化。详见 `docs/research/2026-04-10-commercial-model-revision.md`。

**差异化壁垒：** PDF 提取质量（`@citemine/docext`：MuPDF + PP-DocLayoutV3 + TATR + GPU 加速，跨平台预编译）/ 跨源关联智能 / 检索引擎质量（entity-aware FTS + RRF + Reranker + blending）/ 高级 Provider + 策展期刊数据。

**设计原则：**
- 事实声明必须可溯源到原文段落；领域常识和分析性综合不要求引用
- 论文是存储介质，不做单篇阅读（通用 LLM 已商品化）
- 用户要可控性（语言、深度、范围、LLM），不是黑盒
- 检索基础设施模块化，为未来产品（AI 科研写作助手）留接口
- 设计决策由领域痛点驱动，不由技术可行性驱动

**不做：** AI 单篇阅读 / 论文 Feed / 学者画像 / 引用可视化 / 不参考 Python 旧实现

**DR 写作质量参考基线：** `docs/research/refs/` 内 4 篇高被引综述（Hou 2021 / Pardi 2018 / Mitchell 2021 / Lazebnik 2002）。

**用户画像：** 自己（药学本硕，主力测试者）→ 实验室同学 → 开源社区。

**短期优先级：** 前端开发 → ClinicalTrials.gov 接入 → 打包分发。

### 核心文档

- 实施总计划：`docs/plans/2026-03-13-implementation-plan.md`（Phase 索引、文件清单）
- 初始设计：`docs/plans/2026-03-12-initial-design-document.md`
- 调研报告：`docs/research/INDEX.md`
- 最近 session handoff：`docs/plans/2026-04-27-session-handoff.md`（Compaction + DR 基线 + 模拟审稿）
- DR 评估报告：`docs/plans/2026-04-27-dr-evaluation-report.md`（P0 引用映射 + 13 项改进清单）
- Provenance 追踪 handoff：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

### 当前进展

**阶段：核心引擎完成 + OCR native addon 独立发包，待前端开发**

后端功能全部就绪。详细完成清单见 `docs/plans/completed-archive.md`。

**最近完成（2026-06-04）：** DR 稳定性修复（5 轮 E2E 测试驱动）。
- MiMo manage_todo 兼容（z.preprocess：todos→items / output null/string）— 失败 15+ → ~1/run
- LLM 400/422 retryable + chatWithTools 退避 1s→3s — agent 死亡 10+ → 0
- LLM Semaphore(3) 防 429 风暴 — R1 存活 3/7 → 7/7，跳过 R2，成本 $37→$7
- LLM timeout 5→10min — revision prose 不再截断
- Revision per-section title matching — section 丢失 4 → 0
- Writer section catch+retry（retryable 判断 + 5s 等待）— 单 section 失败不杀整个 DR
- DR orphan threshold 60→180min — daemon 不再误杀长运行 DR

**下一步：**
1. **后端批 1 清理**（`docs/plans/2026-04-26-frontend-prep-backend-fixes.md`）— ✅ 2026-06-04 全部实施
2. **前端开发**继续

## 计划状态追踪

> 定期更新：已完成的删除，取消的标注原因，进行中的标注当前步骤。

### 当前决策（2026-06-04 更新）

**DR 稳定性修复完成 → 前端开发。** 代码审计 127 条已修 57 条 + DR E2E 5 轮测试修复 7 个 bug（manage_todo MiMo 兼容 / LLM 400 retryable / timeout 10min / revision per-section matching / orphan 180min / LLM semaphore(3) / writer section catch+retry）。DR 稳定：$7.23 / 90min / 19/22 checks / 24.7K words / 85 refs / 零 crash。

1. **DR 稳定性修复**（2026-06-04）— **完成**，7 commits。详见下方 DR 质量回归修复 + DR 引用多样性条目。
2. **后端批 1 清理**（`docs/plans/2026-04-26-frontend-prep-backend-fixes.md`）— ✅ 2026-06-04 全部实施（evidence pageNum + media URL + dr_ask_user options + listLibraryPapers journal quality + status step enum）。
3. **前端开发**已启动脚手架，继续开发。

### 进行中

| 计划 | 文档 | 状态 |
|------|------|------|
| **前端开发** | `docs/plans/2026-04-27-frontend-initial-design.md` | **脚手架已搭建**（2026-04-27）：`frontend/` 目录，Vite + React 19 + 基础路由（SearchPage/DrPage/SettingsPage）+ Layout + mock data。基于 4 维度 RDD 调研：Linear sidebar / Consensus 二栏快搜 / DR 主时间线方案 C / Cherry Studio + 3 步 wizard 设置。**开发中** |
| **前端开发前置：后端 schema/协议清理** | `docs/plans/2026-04-26-frontend-prep-backend-fixes.md` | 完整后端审计 + 前端调研发现的 11 个 gap。批 1 schema 一致性 5 项 ~95 行（evidence shape/media URL/dr_ask_user options/journal quality JOIN/progressStep enum）；批 2 协议语义 5 项依赖前端实施决定（含调研产出：dr_agent_status / dr_writing_facts payload / DR 累计 cost）；批 3 架构清理含 LLM 引用模式 + defaultProfile + preset partial。前端开发前 1-2 天清理批 1 |
| **i18n 国际化** | `docs/plans/2026-04-22-i18n-strategy.md` | 设计完成，随前端一并实施 |
| 领域数据库接入 | `docs/research/2026-03-30-domain-database-survey.md` | ClinicalTrials.gov 优先 |
| **Online 快搜速度优化** | `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5 | **基线（04-26）**：p50=97s → **当前（05-09）**：MCP 指定源 p50=10-16s，全源 p50=88s。6 项优化全部完成（s2_rec 禁用 / enrich 跳过 / Race 模式 / metadata 过滤 / sources 过滤 / Semaphore(3)）。**剩余瓶颈**：fulltext API 超时 + Sci-Hub 延迟（非代码层面可解，暂不实施 per-paper timeout） |
| **本地 PDF 导入元数据补全** | — | 通过 `papers/upload` 导入本地 PDF 时，只提取全文和 chunk，不补全元数据（标题、作者、DOI、期刊、年份等）。影响：检索质量（FTS 缺标题/作者字段、Planner 无法生成精确 entity）、DR 引用格式不完整、期刊质量评分缺失。**后续考虑**（本次清理批不动）：(1) 是否需要做——自用场景是否足够痛 (2) 如何做——PDF 内提取（首页启发式/GROBID）vs 外部 API 反查（CrossRef/S2 用提取的标题搜）vs 两者结合 (3) 优先级——前端开发前还是后 |
| DR 成本优化 | — | **2026-06-04 部分实现**：LLM semaphore(3) 消除 R1 429 → 跳过 R2 → 成本从 $37 降至 $7。**剩余**：按角色分模型（coordinator/evaluator 用便宜模型）|
| **DR Writer 综合分析** | `docs/plans/2026-05-07-writer-context-bloat-analysis.md` | **三个问题**：(1) **Context 膨胀**：Writer 单 step input 最高 265K tokens，batch_execute 多路 search_library（topK=8-15）返回完整段落原文，Writer total 9.3M tokens 占 58%。优化：topK 降到 5 / 摘要模式 / result 预算。(2) **Chunk 异常**：~~table/lexical_text 无长度上限（max 102K chars）~~ **已修复（2026-05-12）**。(3) **MiMo tool call 格式错误**：~~`todos` vs `items` key 名、批量 check、嵌套 manage_todo 共 4 种模式~~ **已修复（2026-06-04）**：`manageTodoParamsSchema` 增加 `z.preprocess` 兼容 todos→items / output null/string / items:number→itemId。失败从 15+/run 降至 ~1/run。(4) **写作时间占比过高**：第五次 E2E 测试 30 min 调查 + 60 min 写作，理想应反过来。根因：writer 每个 section 重新 search_library 搜到同一批综述。改进方向见 DR 引用多样性条目 |
| **Handoff Notes 作为研究产物** | `docs/plans/2026-05-07-handoff-notes-as-research-artifact.md` | DR Writer 各 section 间的 handoff note 质量高于预期（论证衔接、证据强度分级、矛盾标注、跨 section 线索编织），本质是结构化研究笔记。两个应用方向：(1) 前端展示为"Writer's Research Notes"折叠面板（零后端改动，从 events 解析）(2) 作为 section 重写的 context（handoff + evaluator 评估 + reviewer 反馈喂给单个 writer agent，不用重跑整个 DR）。方向 2 实用价值更高。随前端 DR 页面开发时实施 |
| **HTML 提取内容前端展示** | `docs/plans/2026-05-06-html-content-display-notes.md` | **初步讨论**（2026-05-06）。PDF 提取的论文用 PDF viewer，HTML 提取的论文无 PDF 文件如何展示？倾向方案：优先 PDF viewer + fallback Markdown 渲染。根据 `fulltextSource` 字段切换。随前端阅读页面开发时详细设计 |
| **Settings Health Check** | `docs/plans/2026-05-09-settings-healthcheck-design.md` | **设计完成**（2026-05-09）。`POST /api/settings/healthcheck` 端点，对每个启用的 provider 发最小请求验证连通性（LLM: 1-token completion / Embedding: embed 短文本 / Search: 单条查询等）。前端每个 provider 卡片 "Test" 按钮。不做定时自动检查。随前端配置页一并实施，后端可先实现供 CLI `citemine settings test` 使用 |
| **打包与分发** | `docs/research/2026-04-01-single-executable-packaging.md` §Session 3-5 | **L1+L2+L3(SEA) + CI 完成（2026-06-18）。分发只发 SEA 单 exe**（用户要求）。L1：esbuild bundle 去 tsx——**单入口 `scripts/build.mjs` → dist/citemine.js**（CLI/daemon/MCP 由 `src/Entry.ts` 按 `CITEMINE_ROLE`/argv 分发，无 chunk 散落，SEA-ready 形态），daemon spawn 改 `__CITEMINE_PACKAGED__` 构建期常量分支（dev 走 tsx Entry.ts / packaged 走 citemine.js + `CITEMINE_ROLE=daemon`，minifySyntax 消除 dead 分支），4 处资源路径（DoiPrefix/ModelCapabilities/TextAssembler/LocalExtractor）统一走 `Lib/Paths.ts` `resolveResource()`。L2：`scripts/package.mjs` 产出"解压即用"包（自带 node 运行时 + 裁剪 node_modules + 启动器），实测仓库外隔离运行 4 个 native（lancedb/better-sqlite3/impit/docext）全通（impit 实网拉 OpenRouter 678 models）。产物：zip 313MB（含 130MB OCR 模型）/142MB（`--no-models` 核心版）。**裁剪关键坑**：lancedb 的 apache-arrow 是 peerDependency，dep-walker 必须纳入已装 peer（否则隔离运行崩 `Cannot find module 'apache-arrow'`）。**跨平台 + CI 发布（完成）**：`.github/workflows/package.yml` 矩阵产 **3 平台**（win32-x64 / darwin-arm64 / linux-x64）——**darwin-x64（Intel Mac）无法打包**：`@lancedb/lancedb` 上游只发 darwin-arm64、无 Intel Mac 二进制，lancedb 不可替代故 Intel Mac 出局（Apple Silicon 覆盖所有现代 Mac；详见 §Session 4「平台边界订正：lancedb 才是约束不是 docext」）。分发走 **GitHub Release**（独立存储，绕开已满的 artifact 配额）：tag `v*` 含模型+LFS，分支推送 `--no-models` 快验证。`scripts/smoke.mjs` 覆盖 CLI+server+MCP（包内 bundled node，证明无 Node 环境可跑）。**CI 踩坑已修**：docext-build.yml 误触发（`push` 无 `branches` → tag 绕过 paths 过滤）+ GHA 空串 `||` 陷阱致 tag 漏模型。**L3 SEA（完成）**：`scripts/build-sea.mjs`——CJS bundle（去顶层 TLA：Daemon/Seed/CLI）→ postject 注入 → 单 `citemine.exe` + sidecar resources/node_modules。native 经 `createRequire(__filename)`（SEA 里 =execPath）解析、资源经 `dirname(process.execPath)`，`__CITEMINE_SEA__` 构建期分支切换；daemon 自启 = 重跑 exe（`CITEMINE_ROLE=daemon`）。**关键坑：docext 是 ESM-only**（`type:module` + 仅 `import` export）→ CJS `require` 崩 `ERR_PACKAGE_PATH_NOT_EXPORTED`，新增 `Lib/Docext.ts` 动态 `import()` 懒加载（CJS-safe + 优雅降级）；`empty-import-meta` 警告无害（dead 非 SEA 分支，已 `logOverride` 静音）。实测 Win + CI 三平台 build+smoke 全过，真实在线快搜返回 10 条全文+rerank 证据（仅 answer-gen 撞 402 余额，非打包问题）。Release `v0.0.0-pkgtest`：3 平台 SEA（`citemine-<target>.{zip,tar.gz}`，含模型 287-353MB）。**剩余**：(1) npm 发布——package.json 仍 `private`/name `paper-qa-ui`/无 `bin`；(2) patchright/playwright 彻底从 deps 删除（当前仅 external 规避）。优先级：开源之前 |
| **Docker 兜底分发 + 远程后端（架构红利）** | `docs/plans/2026-04-24-deployment-forms-and-defaults.md` | **决策（2026-06-18）**：原生 zip 是主分发；**Docker（linux-x64 后端镜像）是兜底**——给原生后端跑不了的平台：Intel Mac（lancedb 0.23 起无 darwin-x64，连 dev 模式都装不上原生）、Alpine/musl、Linux ARM、任何没出原生包的平台。**为什么成立**：daemon + thin-HTTP-client 架构把平台绑定的 native（lancedb/better-sqlite3/impit/docext）隔离在后端，UI 是平台无关的 HTTP 客户端 → 容器化 linux-x64 后端 + 浏览器 UI = 任何能跑 Docker 的平台都能用全功能（Intel Mac 跑 x64 Linux 容器是原生速度，无翻译开销）。**同一架构还支持**：远程/自托管后端（后端放 GPU 机器跑本地 OCR/embedding，笔记本只开 UI，HTTP+SSE 已支持），并为托管/cloud 留门。**落地待做（依赖前端成熟）**：(1) daemon 用 Hono static 中间件托管 `frontend/dist` → 一条 `docker run` = 后端+UI 同一 URL (2) Dockerfile（linux-x64 后端镜像）(3) data 卷 `-v` + 容器内 bind `0.0.0.0`（当前 daemon bind 127.0.0.1）(4) README 写明"Intel Mac/非常规平台走 Docker"。**注意**：Docker 是兜底**不是默认**（原生 zip 体验更好，Docker Desktop 本身 5GB+ 重）；Docker-on-Mac 不透传 GPU → 容器内 docext 走 CPU，但这是 docext **一等部署形态**（GPU 自动检测+CPU fallback 内建；~0.67s/页对批量入库够用；计划中的商业 OCR API 服务本就跑 CPU 服务器）——GPU 只是 ~2.7x 加速、非必需，不算 Docker 妥协。Linux 主机仍可 `--gpus`。**时机**：前端做完一起做 |
| **代码保护 + Native 核心模块** | `docs/research/2026-04-24-code-protection-and-distribution-strategy.md` | 设计完成。**2026-05-10 更新**：OCR 管线已提取为 `@citemine/docext` npm 包（C++ node-addon-api，strip+LTO，跨平台 CI 预编译）。OCR 部分完成。检索管线 + 文本处理的 native 迁移待评估 |
| **商业模式与分发形态再评估** | `docs/plans/2026-04-24-deployment-forms-and-defaults.md` + `docs/plans/2026-05-09-commercial-viability-and-demo-first.md` + `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md` | **（2026-05-12 更新）**：完成成本建模——单次 DR API 成本 ¥3-5（LLM 占 81%），embedding 复用率仅 10-30%（不 amortize）。纯 API 转售 SaaS 结构性薄利（"辛苦钱"）。**新方向：开源 + BYOK + 学术服务订阅**——核心免费开源用户自带 key；收费服务：(1) OCR API（docext 服务端部署，CPU ¥0.03-0.05/页，毛利 95%+）(2) 浏览器扩展+出版商适配规则（服务端下发，天然 gate）(3) 期刊数据 (4) 全文 Provider 维护。学术服务全是高毛利低边际成本，不是 API 转售。docext 竞争定位：不是"更快的 OCR"，是"学术 PDF 特化提取"——直接读 PDF 文字层，不做渲染→识别（通用 OCR 的路径对 born-digital PDF 是逻辑浪费）。托管快搜/DR 作为可选第二阶段。**实施条件**：前端完成 + 前 10 用户反馈后讨论 |
| **遥测 + 用户反馈收集** | — | 随前端一并设计。内容：pipeline tracing（p50/p95）、Sentry 错误上报、prompt/结果/用户评价三元组、使用情况 + 配置情况收集。先收集，opt-out 等有需求再加。**三层架构**：Sentry（错误上报）+ Mixpanel（产品分析/用户行为）+ 自定义 Tracer（管线性能）。**远期想法**：自建 tracer 收集系统，客户端上报 trace 到我们的后端，用日志处理框架做聚合分析 |
| **日志 / Tracing 埋点策略复审** | — | **2026-04-25 提出**。当前 `provider_skip` 等 trace event 用 `traceOpts?.tracer?.event(...)` optional chaining，**未启用 tracing 时完全静默**——用户没法从日志看到管线行为决策。需讨论：(1) 哪些事件值得同时打 log.warn / log.info，哪些只做 trace（区分"需要用户感知 vs 调试用"）(2) 现有 log 的 module 字段是否覆盖完整 (3) trace event 的 attrs schema 是否一致（DOI routing 已加 `provider_skip`、provenance 设计计划加 `provider_hit`/`provider_fail`/`provenance:funnel` 等，需要统一 taxonomy）(4) trace 文件的体积控制（每查询 ~150KB，长期会大）。配合前端日志/trace 查看 UI 一并实施 |
| **Browser Download** | `docs/plans/2026-04-24-browser-download-design.md` | **设计完成 + PoC 验证**（2026-04-24）。核心抽象：Extension = session-agnostic 浏览器借用通道（webvpn/sso/carsi 无关）。MV3 Extension + WebSocket + DNR 注入 Referer 架构稳定（14 任务零丢失）。7 出版商测试覆盖 5/7：Nature（19MB PDF）/Springer/Wiley 经 WebVPN + ACS/RSC 直连 OA；Elsevier/T&F 因 Akamai + CF bot detection 拦截 SW fetch 短期无法突破。速率控制 opt-in（每域名 1 并发 + 5-10s 间隔 + 每小时 30 篇上限）。实施路线图：Phase 1 MVP（前端完成后）+ Phase 2 Chrome Web Store 分发 + Phase 3 增强（content script fetch 等）。**2026-05-15**：Patchright（自动化浏览器）已从核心依赖中移除，全文下载主要依赖 API 管线 + Browser Extension |
| **前端聊天 + 追问** | — | 快搜/DR 出结果后支持追问（follow-up chat），与独立聊天功能是**同一套逻辑**：LLM function calling + 14 个原子工具。两个入口：(1) 结果页追问（带上下文）(2) 独立聊天页（无初始 context）。后端端点已就绪（MCP 原子工具实施时新增 7 个端点），核心工作量在前端 UI（聊天气泡、工具调用可视化、证据卡片）。框架选型：Vercel AI SDK 或类似，不自建 agent loop。随前端开发实施 |
| **S2 公开 API 429 限流** | — | ~~DR 期间多 agent 并发调频繁触发 429。~~ **2026-06-03 已缓解**：S2 API key + relevance 端点 + ServiceHealth 熔断。**2026-06-04 进一步缓解**：全局 LLM Semaphore(3)（`0289fab`）消除 chatWithTools 429 风暴（R1 agent 死亡 4/7 → 0/7），搜索 API 429 仍偶发但 provider 层重试处理，不影响 agent |
| **DR 质量回归修复（P0）** | `docs/research/2026-05-12-dr-quality-regression-investigation.md` | **大部分修复**（2026-06-04）。**已修**：(1) Revision per-section title matching 替代 all-or-nothing count（`4c90423`）(2) Reviewer 评分默认值 + D5 维度（P1-1）(3) Evaluator gaps 用 item.description（P2-32）(4) Round 2 context handoff (5) Writer section catch+retry 防单 section crash (6) LLM timeout 5→10min 防 revision 截断 (7) `[N][N]` 相邻重复——assembleReport 仍有此 bug（见引用多样性条目）。**未修**：evaluator 阈值 `sq×12`（第五次测试 evaluator 正确判 sufficient，阈值问题已不紧迫）/ R15 "prefer uncited papers"（合并到引用多样性改进）|
| **DR 引用多样性不足** | — | **2026-06-04 E2E 测试发现**。第五次 DR 测试（$7.23, 90min, 19/22 checks）报告质量高但引用集中度偏高：top 1 ref（Fang et al. stimuli-responsive 综述）被引 33 次（占总引用 9%），top 5 占 23%，top 10 占 38%。33/85 refs 被引 4+ 次。Section 6 (Miniature CRISPR) 44 cites / 10 unique = 平均每篇被引 4.4 次。**根因**：writer 的 `search_library` 每个 section 都搜到同一批高分综述（reranker 分数高），writer 用不同 ctx chunk 绕过"each ctx once"规则但实际引的是同一篇论文。**改进方向**：(1) per-paper citation cap（同一篇论文整篇报告最多引 5 次）(2) search_library 在 writer 阶段降权已引用论文的 paperId（reranker score 打折）(3) evaluator 把每个 SQ 的 top evidence 预分配给 writer sections，减少 writer 自己搜索时反复命中同一批综述 (4) `[N][N]` 相邻重复合并（assembleReport 的 dedup bug）。方向 2 和 3 同时减少 writer 的搜索 step 数（当前写作 60 min 占比过高，理想应 <30 min）。随 DR 质量优化批次实施 |
| **DR 搜索覆盖率不足** | — | ~~模拟审稿标为 CRITICAL：单次 DR 仅搜到 ~33 篇论文，应 100+。~~ **2026-05-12 更新**：05-12 测试 library=48 篇（历史同 topic 138-323），根因已查明——researcher 选择性过高 + evaluator 阈值过低。search-as-you-write 没有改善 library 大小（它只增加 writer 阶段的搜索，不增加 research 阶段的入库量）。修法见 DR 质量回归修复条目 |
| **代码全面审计** | `docs/research/2026-05-29-comprehensive-code-audit.md` | **主体修复完成**（2026-06-03）。43 agent workflow 产出 166 条发现（去重 127 条：20 P1 / 42 P2 / 65 P3）。已修复 57 条（7 commits）：DR 质量（P1-1/2 reviewer scoring + revision fallback）、abort signal 端到端穿透（~22 条跨所有 Provider 层）、数据正确性（CrossRef fields / S2 relevance endpoint / PubMed citationCount / XML entities）、类型安全（MinerU Zod / EasyScholar schema.parse）、DB schema（zoteroSyncVersion / CASCADE）、Round 2 context handoff。**未修条目及原因**：P1-9 BrowserDownload signal（Patchright 已移除）/ P1-15 SSRF redirect（单用户桌面低风险）/ P2-2 MCP daemonFetch schema（大重构）/ P2-4 Daemon.ts 位置（composition root 命名问题）/ P2-19 BrowserDownload timeout（需实测）/ P2-21 LLM usage 双转换（仅遥测）/ P2-24 stream 重试重复（需缓冲层）/ P2-27 embedding batch 竞态（触发条件窄）/ P2-30 searchLibraryCache scope（单用户很少并发）/ P2-34 query_filters 缺列（随前端）/ P2-36 per-work cap（有意权衡需回归集）/ P2-39 references 缓存字段（随前端）/ P2-40 Media route layering（价值低）/ P1-18 resetSettings 擦凭证（前提漂移，设计合理，已标注文档） |
| **MCP 工具质量修复** | `docs/research/2026-05-11-mcp-tool-feedback-investigation.md` | **全部修复完成**（2026-05-12）。P0 `paperIds` pre-filter（`0dc8dbe`）→ P1 ingest 静默失败（`eb51eca`）→ P1 queries[0] dispatch（`318efcd`）→ P2 table chunk 霸占（本次：删除 `table_row`/`structure_summary` views，表格=原子 chunk，续表切分）→ P2 `citationCount: null` 放行（本次：null=未知≠零，不排除，排序自然降权）。附带修复：HTML 表格 FTS 索引质量（`htmlTableToMarkdown` 归一化）+ 空库首次启动崩溃（`ReindexPipeline` 顶层 `sqlite.prepare` 惰性化）。原始反馈: `docs/research/citemine_feedback.md` |

### 持续

> 没有"完成"状态的长期任务。周期性执行，每轮结果追加到对应文档。

| 计划 | 文档 | 节奏与方法 |
|------|------|-----------|
| **社媒痛点调研** | `docs/research/2026-04-14-social-media-pain-point-research.md` | **触发**：每次功能上线前搜一轮（验证命中 + 收集新痛点）。**方法**：Playwright 全程自动化访问小红书/知乎/Reddit，JS 提取正文+评论。**当前进度**：第二轮 50 篇完成（2026-05-08），覆盖 r/labrats/bioinformatics/GradSchool/AskAcademia/pharmacy + 小红书 + 知乎。核心发现：引用幻觉 56% 提及率（全学科第一痛点）、验证开销=自己做（30%）、中文 DIY skill 生态爆发（7+ 独立项目）、审稿人视角新维度。**下一轮目标**：前端上线前搜一轮验证命中 |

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
| **存量 chunk 清洗方案** | `docs/plans/2026-05-06-chunk-cleanup-design.md` | 核心方向已确认（L2 fulltext 缓存 + 单 projection_version + 惰性执行）。**2026-05-12**：DB 已重建（空库），存量问题不存在；但 projection_version 机制仍有长期价值（未来 view 生成逻辑再变时自动惰性重投影）。前端 PDF 阅读页做完后继续 |
| Cross-contamination（跨查询污染） | — | 同 library 旧查询论文被新查询召回（rerank=0.064 仍出现）。待评估：per-query 隔离 / library auto-cleanup / rerank 最低阈值 |
| CLI `dr status` UX 差 | — | 前端上线后 CLI 监控需求消失 |
| Provenance funnel `citedInAnswer` | — | funnel 前半段 + 后半段 2/3 已完成。剩余 A5 需解析 LLM 引用标记 + funnel dump 时序后移。可观测性增强，不影响功能 |
| MuPDF stderr 警告噪声 | — | native addon 内可通过 `fz_set_warning_callback` 重定向。P3 |
| Watermark detection v2 | — | PPV3 布局检测已排除 header/footer/page-number，前缀检测升级不紧迫。P4 |

### 放弃

> 明确不做。记录原因避免未来（包括未来的自己）重新考虑。

| 计划 | 文档 | 放弃原因 |
|------|------|---------|
| Benchmark 评测（LitQA2/LAB-Bench/PubMedQA） | `docs/research/2026-03-29-academic-agent-benchmark-survey.md` | **2026-04-24 确认放弃**。类目错配：这些 benchmark 测单问题-单答案的事实 QA，CiteMine 的价值在多段叙事构建 + 可溯源 + 跨源关联，没有标准答案可判分。在这些 benchmark 上跑赢 Undermind 0.5 分不说明 CiteMine 在药学叙事综述场景有优势——CS benchmark 不包含传统学科需要的约束（详见第一原则 #15「在约束框内评估」）。**实际能评估 CiteMine 的三件事**：(1) 自用信号——写综述顺不顺手；(2) 小范围盲评——实验室同学对比 CiteMine 生成的 introduction vs 手写；(3) 固定回归集——20-30 query top-10 命中防退化（教训 #45）。这三个够了，不需要 benchmark |
| `serve --config` 只接受 JSON | — | dev-only 场景，自己转 JSON 即可，不值得支持 .env 解析 |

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
**模型文件**：`resources/models/`（pp_doclayoutv3.onnx + tatr-structure/*.ncnn，Git LFS 追踪）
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
用户问题 → Planner（coreEntities + 跨语言 rewrites）→ FTS(AND/OR + entity-only) + ANN 双路召回 → RRF 融合 → Reranker 打分（不截断）→ Position-aware Blending（min-max RRF + reranker）→ Evidence → 流式回答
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
- **后台任务**：长任务通过 `Lib/TaskRegistry.ts` 运行，SSE 只是观察者，断开不取消任务。`cancelTask(taskId)` 是唯一取消方式

详细端点列表见 `docs/api-endpoints.md`。

### 性能 SLO

首条证据 < 5s (p95)，Local 完成 ≤ 30s，Online 完成 ≤ 60s，证据展示不被回答生成阻塞。

| 模式 | 当前实测 | SLO 目标 | 瓶颈 |
|------|---------|---------|------|
| Local 快搜 | **9.1s** (p50) | ≤ 30s | planning 4.5s + reranking 3.1s |
| Online 快搜 | **88.3s** (p50) | ≤ 60s | fulltext API 超时 + Sci-Hub 延迟 |
| 本地 PDF 提取 (GPU) | **2.7s** / 11 页 | — | PPV3 DML 39ms/page (60%) |
| 本地 PDF 提取 (CPU) | **7.4s** / 11 页 | — | PPV3 CPU 575ms/page |
| Deep Research | **90 min** (2026-06-04 E2E) | 未定义 | 30 min 调查 + 60 min 写作；写作占比过高待优化 |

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

- **#65 复刻外部系统时，先完整追踪链路再动手**：Zotero 的 PDF 下载链路从用户点击开始：图标 → Translator（content script 在页面内提取带 session token 的 PDF URL）→ _fetchAttachment → bot bypass。我们跳过了 Translator 这一步，直接构造裸 URL，导致后续所有步骤（SW fetch、iframe、popup）全部失败。**在开始复刻之前，必须把参考实现的完整链路画出来，识别每一步的输入输出，不能只复刻最后几步。**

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
