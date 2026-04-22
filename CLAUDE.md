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

## 项目概况

**CiteMine** — 药学研究者的跨源证据检索引擎（论文 + 领域数据库交叉检索）。纯开源，自用驱动。TypeScript（Hono + Drizzle + SQLite + LanceDB）。
运行时：Node.js（tsx）。包管理器：**yarn**。

核心文档：
- 实施总计划：`docs/plans/2026-03-13-implementation-plan.md`（Phase 索引、文件清单）
- 初始设计：`docs/plans/2026-03-12-initial-design-document.md`
- 调研报告：`docs/research/INDEX.md`

## 当前进展

**阶段：核心引擎完成（快搜 + DR + CLI + 后台任务），待前端开发**

DR 管线大改造完成（2026-03-30）：fact extraction 删除、阈值 compaction、evidence handoff、coherence 全文重写。CLI 工具完成（2026-04-01）：`src/CLI.ts` 覆盖 library/zotero/papers/search/dr/query/settings 全命令，支持无前端调试。PDF 提取管线重构完成（2026-04-01）：MuPDF 文本 + DocLayout-YOLO 混合管线，ParaSplit 6 个 bug 修复，402 篇 PDF 验证通过（97% 成功率，avg 737 chars/region）。后台任务架构完成（2026-04-02）：TaskRegistry + Observer SSE，页面刷新不取消任务，查询/上传/Zotero 全覆盖。竞品调研完成（2026-04-06）：90+ 开源项目 + 49 SaaS 筛选，领域知识蒸馏。日志系统改造完成（2026-04-07）：pino + ALS + SplitTransport，全 5 阶段实施。检索质量重设计完成（2026-04-08）：entity-aware FTS + RRF/reranker 架构修正 + 跨语言 planner + chunk 噪声过滤扩展，9 组查询验证无退化。Online 管线修复完成（2026-04-09）：HTML Defuddle 三层 fallback + 领域路由（Planner domain + 静态权重矩阵）+ 3 家出版商 selector 更新（Wiley/Frontiers/IEEE）+ EXTRACT_FN 垃圾清理 + 日志遗留清理 + paperId 生命周期追踪，4 领域 E2E 验证通过。Chunk 质量修复 Stage 1+2 完成（2026-04-22）：OCR 元数据增强（文本锚点分页 + reference_content/reference_list 过滤）、fallback 路径删除、PostProcessor 拆分（local/online）、HTML 提取清理（style strip + Nature DOM selectors）、ChunkFilter 扩展（+13 pattern + isReferenceContent density heuristic + 80 char 下限）、水印阈值 40%→15%、preflight 500→300。Embedding 重索引机制完成（2026-04-22）：交替表名（embeddings ↔ embeddings_shadow）零停机切换 + FTS-only 查询降级 + SQLite checkpoint 断点恢复 + EmbeddingTableRouter 统一 16 处表名引用 + CLI `citemine reindex` + API `POST /api/reindex`，5 reviewer 审查修复 10+ issue。下一步：前端开发。

## 产品哲学

**事实声明必须可溯源，领域知识允许不引用。** CiteMine 生成的每一条**事实声明**（数据、统计、研究结论）都必须可溯源到原文段落。但**领域常识**（定义、机制、公认事实）和**分析性综合**（比较、推断）不要求引用——这是学术写作的正常实践。如果证据不足以支撑某个话题，缩短该段并标注"证据有限"，不展开推测。拒答仅在全局证据极度不足时触发（< 5 条 evidence 或 < 2 篇论文）。

**论文是存储介质，不是阅读对象。** 单篇论文的理解（翻译、问答、摘要）已被通用 LLM（1M 上下文）彻底商品化，不需要专门产品。CiteMine 解决的是 LLM 单独做不到的三件事：
1. **发现未知文献**——跨库检索、全文获取、质量筛选、相关性排序
2. **检索已有文献**——段落级语义检索、证据溯源、跨文献知识提取
3. **跨源证据交叉验证**——论文 + 临床试验 + 监管数据 + 药物信息，多维度佐证

**SaaS 竞品（Undermind 等）是不可定制的黑盒：** 只出英文、只有一种深度模式、不能混合在线搜索与本地库、不能上传草稿结合论文库打磨、不能选 LLM、不能本地部署。CiteMine 全开源，用户完全控制检索范围、输出语言、研究深度、LLM 选择。

**DR 的核心价值是帮用户建立领域认知：** 不只是"搜索+回答"——批量提取论文中的关键发现、方法演进、学术争议、未解决问题，让不懂该领域的人在几分钟内获得 domain knowledge。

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

### 进行中

| 计划 | 文档 | 状态 |
|------|------|------|
| **重索引命令** | `docs/plans/2026-04-22-reindex-mechanism-design.md` | **实现完成（2026-04-22）**：交替表名 + FTS-only 降级 + SQLite checkpoint 断点恢复 + 全局重索引。5 阶段管线。CLI `citemine reindex` / `--status` / `--cancel` + API `POST /api/reindex`。5 reviewer（3 feature-dev + superpowers + Codex）审查，修复 10+ issue（含 1 data-loss、1 SIGINT bug）。待 E2E 验证 |
| **Pipeline Tracing** | `docs/plans/2026-04-22-pipeline-tracing-design.md` | **实现完成（2026-04-22→04-23）**：Tracer.ts ~290 行 + 15 个文件修改。5 PID 全覆盖 + 19/19 事件 + 12 PID=1 子 span + per-provider sub-span（ft:api/html/browser、resolve:scihub/unpaywall、dl:fetch/browser、ocr:mineru/docling）。`--trace` daemon 启动 flag。6 次查询验证 + 性能分析报告 `docs/research/2026-04-22-pipeline-performance-analysis.md`。3 轮 review（Claude ×3 + Codex）修复 10+ issue |
| **Acquisition 管线优化** | `docs/research/2026-04-23-scihub-ddos-guard-and-acquisition-optimization.md` | **部分实施（2026-04-23）**：SciHub 3 镜像轮转（mk/vg/ru，避开 DDoS-Guard）+ 并发 3→6 + browser timeout 60→20s + mineru timeout 180→60s + stall 阈值 15→10s。待实施：域名级 UA 切换、低置信度 DOI 跳过、challenge/paywall 快速检测、出版商 URL 转换规则（参考 scihub-cli） |
| **前端开发** | `docs/plans/2026-03-18-frontend-preliminary.md`、`docs/plans/2026-03-26-settings-redesign.md` | 选型完成（React 19/Vite/shadcn/Tailwind v4/Zustand），Settings 后端完成，待开发。开源时需要最小前端 |
| **i18n 国际化** | `docs/plans/2026-04-22-i18n-strategy.md` | 设计完成（2026-04-22）：方案 B — 后端发 `{ key, params }` 结构化消息，CLI + Web 共享翻译表（`locales/en.json` + `zh.json`），react-i18next。~113 个字符串（SSE ~25 + API ~18 + CLI ~70）。随前端开发一并实施 |
| 领域数据库接入 | `docs/research/2026-03-30-domain-database-survey.md` | 调研完成：20+ 数据源评估。ClinicalTrials.gov 优先（REST API，最简单）|
| DR 成本优化：按角色分模型 | — | 待实施：Researcher/Writer 换 V3/Flash，Coordinator 保留 R1，Evaluator 用 2.5 Flash |
| **Chunk 质量修复（5 项）** | `docs/plans/2026-04-18-chunk-quality-redesign.md` | **Fix 1-5 全部实施（2026-04-22）**。Fix 1: OCR 元数据增强——文本锚点分页 + reference 过滤 + fallback 删除 + PostProcessor 拆分 + 水印 40%→15% + preflight 500→300。Fix 2: GLM-OCR imageMap（合并到 Fix 1）。Fix 3: MarkdownToRegions HTML table/img/div 识别 + linkedom 替换全部 HTML 正则（ObjectProjection/SciHub/HtmlContentExtractor/GlmOcr）。Fix 4: HTML style/script 清除（linkedom DOM API）+ Nature DOM selectors。Fix 5: isNonEvidenceSection 扩展 + isReferenceContent（22 pattern + 80% 字符密度）+ isLikelyHeading 从 ingestion gate 移除（仅保留 retrieval 层软兜底）。待验证：重入库测试 |
| **arXiv API 搜索效果差** | `docs/plans/2026-04-09-online-pipeline-handoff.md` §P2 | CS/ML 查询 arXiv API 返回 0 篇。S2 已聚合 arXiv 内容，arXiv API 边际价值有限 |
| **Compaction 改进（4 项）** | `docs/research/2026-03-30-open-source-landscape-survey.md` | 待实施：tool output pruning / 尾部按 token 预算保护 / summary budget 比例化 / iterative summary update |
| **DR Gate/Rollback 机制** | `docs/research/2026-03-30-open-source-landscape-survey.md` | 待实施：Evaluator 区分三种回退路径（重搜/重写/补引用），`MAX_RETRY = 2` |
| **单文件打包** | `docs/research/2026-04-01-single-executable-packaging.md`、`docs/research/2026-04-17-bun-runtime-compatibility.md` | 调研完成：Node.js SEA 可行。2026-04-17 Bun 1.3.12 重新评估：5/7 native addon 通过、bun:sqlite + Drizzle 完全兼容、WebView 弹窗可绕过。**当前不迁移**（前端优先），结论存档 |
| **性能审计修复** | `docs/research/2026-04-01-unified-performance-ranking.md` | 42 条发现（Claude 31 + Codex 11），已实施 25 条，剩余：#37 prompt slim（待遥测）、#26 provider 懒加载（并入插件化） |
| **检索质量重设计** | `docs/plans/2026-04-07-retrieval-quality-redesign.md` | 已实施（2026-04-08）：entity-aware FTS + RRF min-max 归一化 + reranker 不截断 + position-aware blending + 跨语言 planner + chunk 噪声过滤扩展 + language 回填。9 组查询验证通过。待办：三语 nativeRewrites 扩展（开放问题 #6） |
| **Online 快搜速度优化** | `docs/research/2026-04-15-online-search-competitive-analysis.md`、`docs/research/2026-04-22-pipeline-performance-analysis.md` | 实测 60s~276s，SLO 目标 ≤ 60s。2026-04-22 Tracing 分析：瓶颈 = acquisition 排队（sem_wait 40-80%）+ download 失败浪费（85% 时间）+ OCR（单篇 95s）。2026-04-23 优化：并发 3→6、browser timeout 60→20s、mineru 180→60s、SciHub 镜像修复。待验证优化效果。渐进式展示（先快后深）待前端 |
| **Browser Download（Zotero 模式）** | `docs/research/2026-04-15-online-search-competitive-analysis.md` §3.2 | 优先级因 API key 摩擦分析提升：开源用户默认只有 OA，S2/Wiley/Elsevier key 均有申请摩擦。Browser download 是唯一不依赖 API key 的全文获取路径 |
| **Settings reset 丢失 API key** | — | `settings reset` / `settings preset apply` 会用 preset 文件覆盖 DB 中的 provider 配置。如果 preset 文件里没有 API key（之前默认为空），reset 后所有 key 丢失。临时修复：把 key 写进 preset 文件。正确修复：reset 只覆盖模型映射和参数，不覆盖 credentials（apiKey/token/email）|
| **CLI `settings set` 不支持 onlineSearch 子字段** | — | `settings set onlineSearch.initialConcurrency 6` 报错 "not writable"。需要通过 API POST /api/settings/search 完整 body 才能改，或直接改 DB |
| **`serve --config` 只接受 JSON** | — | `serve --config .env` 报 "not valid JSON"。应支持 .env 格式或至少给清晰报错 |
| **Daemon 不热重载 settings** | — | 直接改 SQLite payload 后 daemon 不会重新读取 settings，必须重启。对于 API 修改（POST /api/settings/*）是正常的（API 内部会更新缓存），但 DB 直接修改不触发刷新 |
| **works.language 标注不准确** | — | 2026-04-22 chunk 质量测试中发现：中文学位论文标为 `en`，英文论文标为 `zh`。`language` 字段影响跨语言检索（Planner 的 nativeRewrites）和 chunk 过滤阈值。当前来源：搜索 provider normalize 时从 API 响应提取（S2/CrossRef/PubMed），缺失时无回填。需要：(1) 排查各 provider 的 language 提取逻辑 (2) 对已入库论文做 language 检测回填（可用标题/摘要的 CJK 字符占比启发式）(3) 考虑是否需要在 ingestion 层基于全文内容自动检测 |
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
| Benchmark 评测（LitQA2/LAB-Bench/PubMedQA） | `docs/research/2026-03-29-academic-agent-benchmark-survey.md` | 调研完成，待 DR 质量优化后实施评测 |
| Electron 打包 | `docs/plans/2026-03-14-electron-architecture.md` | 功能开发优先，桌面分发延后；打包方案见单文件打包调研 |
| API 文档 | `docs/plans/2026-03-14-api-documentation.md` | 前端开发前再写 |
| 期刊推荐 | `docs/plans/2026-03-24-journal-recommendation.md` | 数据已就绪（本地 23,442 本期刊），自用功能，优先级低 |
| Query Routing + Library Analysis | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据，手动选快搜/DR 够用；Library Analysis 等前端上线后评估 |
| Google Scholar Provider | `docs/research/2026-04-15-google-scholar-investigation.md` | 所有自动化方案不可靠（JS 渲染 + reCAPTCHA + IP 检测），业界方案本质是代理池（~$50/月）。与现有 7 源高度重叠，边际价值低。代码保留但默认禁用 |

### 已完成（仅保留参考文档路径）

- Phase 1-6：`docs/plans/phase-{1..6}-*.md`
- Pipeline / 结构重构：`docs/plans/2026-03-14-pipeline-refactor.md`、`2026-03-17-structural-refactor.md`、`2026-03-19-pipeline-restructure.md`、`2026-03-20-library-layer-consolidation.md`
- FullText 提取：`docs/plans/2026-03-17-fulltext-extraction-integration.md`
- Zotero 导入：`docs/plans/2026-03-14-zotero-integration.md`
- Multi-library：`docs/plans/2026-03-14-multi-library.md`
- Content-addressed storage：`docs/plans/2026-03-16-content-addressed-storage.md`
- 双语查询支持：`docs/plans/2026-03-23-bilingual-query-support.md`
- 论文元数据完善：`docs/plans/2026-03-19-paper-metadata-enhancement.md`
- Embedding/Reranker 多 Provider：`docs/plans/2026-03-18-embedding-reranker-provider-research.md`
- DR 工具粒度细分 + ask_user + batch_execute：`docs/plans/2026-03-24-tool-granularity-refinement.md`、`2026-03-24-ask-user-tool.md`、`2026-03-24-tool-composition.md`
- DR 工具改进合并：`docs/plans/2026-03-25-dr-tool-improvements.md`
- 端到端测试计划：`docs/plans/2026-03-25-e2e-test-plan.md`
- DR Agent 行为优化：`docs/research/2026-03-25-dr-agent-behavior-optimization.md`（P0-P2 + 管线统一已实施）
- PDF 提取管线重构：MuPDF 文本 + DocLayout-YOLO 混合管线 + ParaSplit 6 bug 修复（402 篇验证）
- OCR 后处理重写：`docs/plans/2026-04-01-ocr-post-processing-redesign.md`（MinerU para_split 移植 + TextAssembler）
- Phase 8 Deep Research 框架：`docs/plans/2026-03-16-phase-8-design-document.md`（agent 优化已实施，质量优化转入新计划）
- LLM filter → reranker 替换 + classifier role 删除
- Settings 重构 Provider 合并：`docs/plans/2026-03-26-settings-redesign.md`（后端 per-page API 已实施）
- DR 报告质量优化（全 5 阶段）：`docs/plans/2026-03-28-dr-quality-master-plan.md`（Stage 1-5 + E2E 验证通过）
- DR Context Management：阈值 compaction 方案替代（`docs/research/2026-03-25-agent-context-management.md`）
- DR 成本优化：LLM 缓存命中率（阈值 compaction，25% → 85%+ 命中率）
- DR E2E 修复：`docs/plans/2026-03-30-dr-e2e-fixes.md`（10 项 + DOI 格式 + Evaluator lenient schema）
- DR 下一轮改进：`docs/plans/2026-03-30-dr-next-improvements.md`（13 项全部实施）
- 表格提取 TATR：`TatrTableRecognizer.ts` 实现 + Settings 可选 slanet/tatr，SLANet 失败回退原文文本
- Pipeline 可观测性：acquisition trace + search funnel + cost estimation
- CLI 工具：`src/CLI.ts`（library/zotero/papers/search/dr/query/settings 全命令）
- Online 管线修复（5 项）：`docs/plans/2026-04-09-online-search-pipeline-fixes.md`（HTML Defuddle 三层 fallback + 领域路由 + EXTRACT_FN 垃圾清理 + 3 家 selector 更新 + 日志遗留清理 + paperId 生命周期追踪 + CLI --help）
- 日志系统遗留清理：删除 MIN_LOG_LEVEL/shouldLog + initLogger 读 env fallback
- 后台任务架构：TaskRegistry + Observer SSE，页面刷新不取消任务（详见 `docs/plans/2026-03-29-cloud-first-strategy-pivot.md` §4.8）
- 日志系统改造：pino + ALS proxy + SplitTransport，全 5 阶段（`docs/plans/2026-04-06-logging-redesign.md`）
- 检索质量重设计：entity-aware FTS + RRF/reranker 架构修正 + 跨语言 planner + chunk 噪声过滤（`docs/plans/2026-04-07-retrieval-quality-redesign.md`）
- Daemon + CLI + MCP：4 工具 + abort signal 端到端穿透 + DR 异步命令 + SKILL.md（`docs/plans/2026-04-09-distribution-design.md`）

## 架构约束

### 技术栈

- 运行时：Node.js（tsx），**不使用 Bun**；包管理器：**yarn**
- 存储：SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis/Postgres/消息队列**
- ML 推理全部通过 API：vLLM Embedding (:8080) + Reranker (:8081) + OCR + LLM API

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

三层配置 + DB 运行时：

| 层 | 文件 | 内容 | 何时读取 |
|---|------|------|---------|
| 通用设置 | `presets/defaults.json` | retrieval 权重、journalQuality、OCR 模式 | 仅初始化 |
| Provider 设置 | `presets/providers.json` | LLM providers[]（含 models）、embedding、reranker、OCR、搜索、PDF 源 | 仅初始化 |
| 预设 | `presets/balanced.json` 等 | 质量调优（maxResults/topCandidates）+ 角色→模型 ID 映射 | 仅初始化（种入 DB） |

初始化后 DB 是唯一数据源，运行时不读写文件。模型能力（context window / pricing）从 `presets/model_capabilities.json`（LiteLLM 数据）查询，启动时后台更新。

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
POST /api/settings/presets      预设 CRUD（body = { action, name?, data? }）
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

**实测性能（2026-04-09）vs 目标：**

| 模式 | 当前实测 | SLO 目标 | 差距 | 瓶颈 |
|------|---------|---------|------|------|
| Local 快搜 | ≤ 30s | ≤ 30s | 达标 | — |
| Online 快搜 | 60s ~ 240s | ≤ 60s | **严重超标** | 全文下载/OCR 阻塞，取决于论文获取成功率和速度 |
| Deep Research | 30 ~ 60 min | 未定义 | — | 大量下载 + 多 Agent + 多步骤，符合预期但仍需优化 |

**竞品参考**：氢离子（阿里健康）预建 4000 万篇全文库，段落级检索 + 可溯源回答在 5-8 秒内完成。CiteMine 按需获取全文的路径决定了无法达到同等速度，但 Online 快搜 240s 仍然过慢——需要优化全文获取管线（并发度、缓存命中、provider 优先级）和渐进式结果展示（先出已有结果，后台继续获取）。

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

## 架构演进教训

> 完整复盘见 `docs/plans/2026-03-19-pipeline-restructure.md` 和 `2026-03-20-library-layer-consolidation.md`

**1. 抽象必须贯彻，否则比没有更糟**
`BaseStep` 设计了 semaphore/abort/timing/progress/fallback 五个横切关注点，但只有 PDF→OCR 路径接入；fulltext 路径绕过 BaseStep 直接调底层，download 路径在 OnlineSearch 里手写并发控制。结果：同样的横切关注点三处各写一遍，行为不一致，fulltext 路径无 semaphore（50 篇并发打 HTML 无限流）。
**规则：引入抽象后所有同类路径必须接入。"暂时不需要"要么现在接（成本低），要么不引入这个抽象。**

**2. 流式改造必须完整迁移**
`searchAcademicDatabases`（search + dedup + S2 enrich + journal quality + filter 一体化）改成流式 `streamSearchProviders` 后，enrichment 和 filter 步骤没有同步迁移，旧函数变成死代码。结果：`onlineSearch` 缺 S2 batch enrichment + journal quality，用户过滤条件完全失效，去重质量下降。
**规则：重构旧函数时逐条核对每个步骤是否在新流程中有对应，删旧函数前确认所有功能已迁移。**

**3. 编排层不能跨层访问底层**
`OnlineSearch.ts` 直接 `db.select(works)` 做 cross-library 复用检查，直接调 `IngestionRepository`、`ContentStore`、`Ingestion` 的内部函数。结果：540 行，5 个跨层 import，改任何一层都可能破坏它。
**规则：编排层只调同层或下一层的公开接口，需要底层数据通过 Repository，不直接 `db.*`。**

**4. 两阶段批处理是性能陷阱**
获取阶段（fulltext/download）全部完成后才开始入库阶段（OCR/embed）。Paper A 在 t=2s 拿到 fulltext，要等 Paper Z 在 t=30s 下载完才能开始入库。
**规则：多阶段管线流式连接（获取一篇立刻入库），不在阶段之间设批处理边界。**

**5. 注册表只做注册，不做业务**
`ProviderRegistry.ts` 混入了 4 个 normalize 函数 + 工具函数，每加一个 search provider 都要改注册表。
**规则：注册表只负责 name → factory 映射，数据转换（normalize）、工具函数属于各自的 Provider 文件。**

**6. 代码住在抽象所属位置，不是第一个调用者处**
`DeepResearchRepository.ts` 包含 8 个通用库操作函数（getPaperMetadata、listLibraryPapers 等），因为 DR 是第一个需要它们的功能就放在 DR 路径下。结果：前端、CLI、评测框架都必须 import `Services/Query/DeepResearch/`。
**规则：新建函数前先问「这个操作属于哪个领域？」，通用库操作属于 `Services/Library/`，不属于第一个消费者。**

**7. 搬迁代码不复制粘贴**
`getCachedReferences` 搬迁时原样复制了 `JSON.parse(r.citedAuthors) as string[]`（违反 Zod 规则 #4），代码审查才发现。
**规则：搬迁是修正旧债的最佳时机，逐函数过一遍编码规则（Zod 验证、错误处理、类型安全）。**

**8. 纯函数不住在 Service 文件**
`dedup()`（无状态纯函数）定义在 `OnlineSearch.ts`（编排层），把 `searchAndIngestPapers` 搬到 `Library/Operations.ts` 时产生侧向跨服务依赖。
**规则：纯函数（无 I/O、无状态）属于 `Lib/`，不混在编排层 Service 中。**

**9. 提取常量后全局搜索所有副本**
提取 `EMBED_FLUSH_SIZE` 到 `Lib/PipelineConstants.ts` 后，`IngestionPipeline.ts` 里还有一份独立的 `const EMBED_FLUSH_SIZE = 64` 没被发现，日后改值产生无声分歧。
**规则：提取常量后立刻 `grep -r "常量名"` 全项目搜索，确保所有副本已替换。**

> 以下来自 2026-03-26 数据库专项审计

**10. 每张子表都必须有 FK CASCADE，无例外**
`media` 表的 `query_id` 没有 `REFERENCES queries(id) ON DELETE CASCADE`，导致 `deleteLibrary` 不能依赖 CASCADE 级联删除，被迫先查询所有 queryId 再循环逐条 DELETE media — 经典 N+1。一个 500 篇论文 + 100 条查询的库产生 ~1300 条 SQL。
**规则：新建表时，所有指向父表的外键必须带 `ON DELETE CASCADE`（或明确的 `ON DELETE SET NULL` / `RESTRICT`，但不能留空）。Schema.ts 和 Seed.ts 必须同步。写完表后 review checklist：每个 NOT NULL 外键列是否有 REFERENCES + ON DELETE？**

**11. 禁止 `db.select().from(table)`（SELECT *），必须列投影**
`getCorpusOverview` 用 `db.select().from(works)` 拉取全表 20+ 列到内存再 `.filter().length` 聚合；`listLibraryPapers` 同样 SELECT * 但只用 10 列；`applyFilters` SELECT * 但只用 6 列。大库（千篇以上）序列化成本显著。
**规则：所有 Drizzle 查询必须 `.select({ col1: table.col1, ... })` 显式列出所需列。聚合用 SQL `COUNT` / `GROUP BY`，不拉行到 JS 计数。例外：单行 `.get()` 返回完整对象（如 `getPaperMetadata`），或小表（≤8 列）全量查询（如 `libraries`/`settings`/`presets`/`media`）。** 2026-04-02 审计：原始违规已修复，剩余 SELECT * 均属于例外场景（单行查询或小表）。

**12. 组合查询必须有复合索引**
`WHERE library_id = ? ORDER BY created_at DESC LIMIT 50` 只有单列索引 `idx_queries_library` 和 `idx_queries_created`，SQLite 不会自动合并两个单列索引，导致 filesort。类似的还有 `(status, library_id)`、`(work_id, page_num)`、`(journal_name, fetched_at)` 等组合查询。
**规则：写完查询后检查 WHERE + ORDER BY + JOIN 涉及的列组合，确保有覆盖的复合索引。在 Schema.ts（Drizzle 元数据）和 Seed.ts（实际 DDL）两处同步添加。DESC 排序的列在 Seed.ts 的 raw SQL 中标注。**

**13. 批量 INSERT/UPDATE 必须尊重 SQLITE_MAX_VARIABLE_NUMBER（999）**
Drizzle `.values([...])` 生成 `INSERT INTO ... VALUES (?,?,...), (?,?,...)` 每个值一个参数。如果 10 列 × 100 行 = 1000 参数就会超限。`cacheReferences`（10 列）、`contexts`（16 列）、`media`（8 列）、`evidenceObjects`（7 列）都需要按 `列数 × 行数 < 999` 分批。
**规则：批量写入使用 `const BATCH = Math.floor(900 / 列数)` 计算安全批大小，循环 `.slice(i, i + BATCH)`。事务内逐条 INSERT 不受此限但性能差——优先用 `.values([...])` 多行插入。**

**14. 网络 I/O 不得在 DB 事务/写入循环内执行**
Zotero Export 在 `for` 循环内交替执行 `executeBBT()`（HTTP 请求）和 `db.update()`，每次网络往返都触发一次独立的 DB 写操作。网络延迟 × N 次放大了整体耗时，且每个 UPDATE 各自提交一次 WAL。
**规则：先收集所有外部调用结果到数组，再用单个 `db.transaction()` 批量写入。transaction 内只做纯 DB 操作，零网络 I/O。**

> 以下来自 2026-03-26 DR 优化 + Settings 重构

**15. 配置 schema 跟用户心智模型对齐，不跟实现对齐**
`llmConnections` + `llmModels` 分离存储是"后端复用优化"（多模型共享一个连接），但用户心智是"一个 LLM 服务"。结果：前端需要理解 connectionId 引用关系，新增 provider 要发两条请求，ID 生成需要前后端协调。Cherry Studio 的 Provider = 连接 + models[] 一体化设计更简单。
**规则：数据模型先问"用户怎么理解这个概念？"，再考虑存储优化。如果用户认为是一个东西，不要拆成两个。**

**16. 不要在理解 UI 之前设计 API**
先实现了 `POST /connections` + `POST /models` 单条 CRUD 端点，随后调研 Cherry Studio 才发现应该是 Provider 合并 + per-page 保存。CRUD 端点全部回滚重写。
**规则：API 设计先画 UI 草图（哪个页面、什么操作、一次请求发什么），再定端点。不要从数据模型正向推导 API。**

**17. 新功能复用已有管线，不重建**
DR 的 `search_online` 手动调 `searchOnly()` + 缓存，和主 pipeline 的 `searchAndRank()` 做同样的事。DR 的 `search_library` 手动拼 `ftsSearch` + `annSearch` + `rrfFuse`，和 `localRetrieval()` 做同样的事。两套并行实现一模一样的逻辑。
**规则：新功能需要已有能力时，给已有函数加 options 参数（如 `maxResults`、`libraryIds`），不复制一份改。统一入口 + options 模式 > 两个独立函数。**

**18. 不修改消息历史直到必须全量替换——阈值 compaction 替代渐进压缩**
~~旧规则：就地修改 messages[] 保护前缀。~~ 实测发现滑动窗口每步压缩 1 条旧 tool result → 每步破坏前缀 → 仅 25% 缓存命中。正确策略是参考 Claude Code/Codex 的 compaction 模式：append-only 直到 context 使用率 > 阈值（60%），然后一次性 LLM summary 替换全部旧消息 + 保留最近 N 条。compaction 前 100% 命中，compaction 后从新 prefix 重建。
**规则：Agent context 管理要么不动（append-only），要么全换（LLM compaction）。不要做"改一半"的渐进压缩——每次修改都破坏前缀缓存。**

**19. 用专用模型替代通用 LLM 做检索任务**
论文级别的相关性排序用 `chatComplete` 做 LLM filter（$0.01/次、3-5s、JSON 解析可能失败需要 keyword fallback），而 reranker（Qwen3-Reranker-0.6B）做同样的事：$0、1-2s、返回数值分数不需要解析。
**规则：如果任务本质是信息检索（排序、打分、匹配），优先用 reranker/embedding 等专用模型，不用通用 LLM。LLM 用于需要推理和生成的任务。**

> 以下来自 2026-03-26 全面代码审计（9 轨道、53 处修复）

**20. 存"代表"时必须同时存选择依据，比较时用存的依据**
`RRF.ts` 对每个 viewId 保留一个"代表 candidate"（最佳来源），但比较新来者时用 `1 / (k + existing.rank)` — 这是 weight=1 的默认值，而原始 incumbent 可能是 weight=0.5 存进去的。ftsWeight ≠ annWeight 时选错代表，`strategy`/`rank` 元数据失真，影响下游 Reranker 切片和 UI 展示。
**规则：scoreMap 等聚合结构存入 candidate 时，必须同时存入选择该 candidate 的量化依据（如 `incumbentIncrement`），后续比较用该依据，不重新计算。**

**21. prompt 里的示例 ID 必须与运行时生成的 ID 格式一致**
`AnswerPrompt.ts` 示例写 `[meta-0]`，但 `metaId(0)` 返回 `meta-1`（1-indexed）。LLM 学了示例后生成 `[meta-0]`，DB 无此行，前端引用 lookup 失败——用户看到 broken citation。三处示例只改了两处，第三处在 `FORMAT_INSTRUCTIONS.comparison` 里漏掉。
**规则：prompt 里任何 ID/格式示例必须由代码常量生成或引用（如 `metaId(0)` 的实际值），不手写字面量。修改 ID 生成逻辑后 `grep` 全部 prompt 文件。**

**22. cache key 必须包含所有区分维度**
`get_references` 按 `paperId` 缓存结果，但 references（被引）和 citations（引用）共用同一个 cache key。先查 references 缓存后，查 citations 命中同一条缓存返回错误数据。
**规则：缓存 key 必须包含影响结果的全部参数。写 cache 时列出所有入参，逐个确认"如果这个参数变了，缓存还有效吗？"不确定就加进 key。**

**23. `Promise.allSettled` 后必须显式传播 AbortError**
`batch_execute` 用 `Promise.allSettled` 并发执行多个 tool call，AbortError 被收集为 `rejected` 但不传播。用户取消后 agent loop 继续运行，浪费 token 和 API 调用。
**规则：`Promise.allSettled` 之后立刻遍历结果，发现 `AbortError` 立即 re-throw。对于非 abort 的 rejected 结果可以降级处理。**

**24. 并发 quota 控制：check-and-increment 之间不能有 await**
`ingestedCount >= TARGET` 检查（L102）和 `ingestedCount++` 递增（L123）之间隔了一个 `await runSingleItem()`。虽然 JS 单线程，但 await 让出控制权后其他 pMap worker 也通过检查，导致超额。`OnlineSearch` 有同样问题。
**规则：并发 quota 用"先预约再执行"模式——`count++` 在 await 之前（预约名额），失败后 `count--`（归还名额）。用 try/finally 确保异常时也归还。**

**25. `withRetry` 必须传 `shouldRetry` 排除不可重试错误**
`chatWithTools` 的 `withRetry` 没传 `shouldRetry`，AbortError 被重试 3 次。用户取消后等 3 × backoff 才真正停止。
**规则：所有 `withRetry` 调用必须传 `shouldRetry: (err) => err.name !== "AbortError"`，并传 `signal` 以便退避期间也能中断。**

**26. abort signal 必须端到端穿透，不能断在中间层**
`IngestStep` 有 signal 但没传给 `parsePdf`，`DownloadDispatch` 没传给 download provider。用户取消查询后，OCR 继续跑完整个 PDF（120s+），下载继续到完成。
**规则：signal 沿调用链每层都传。新增函数签名时 checklist：调用者有 signal 吗？被调用者接受 signal 吗？中间层透传了吗？**

**27. Context 管理不靠 per-tool 策略，靠全局 compaction**
~~旧规则：每个工具在 TOOL_COMPRESSOR 注册表中指定压缩策略。~~ 12 个 per-tool 压缩器维护成本高，且每个工具输出格式变了就要更新压缩器（踩过坑——格式变化导致正则解析失败）。改为全局阈值 compaction：所有工具结果原样保留（append-only），到阈值一次性 LLM summary。一个 compaction prompt 替代 12 个 per-tool 压缩器。
**规则：context 管理用全局策略（阈值 compaction），不维护 per-tool 压缩注册表。参考 Claude Code 的 session memory compaction 设计。**

**28. prompt 里引用的工具名必须与工具定义同步**
`Evaluator.ts` prompt 写 `Use retrieve for each sub-question`，但工具重命名为 `search_library` 后 prompt 没更新。LLM 尝试调用不存在的 `retrieve` → `executeTool` throw `Unknown tool` → agent 浪费一步。
**规则：工具重命名/删除后，`grep -rn "旧工具名" src/` 搜索所有 prompt 文件，包括多行字符串和模板字面量。工具名在 prompt 中应引用常量而非硬编码字符串。**

**29. 死代码不会自动消失，必须定期清扫**
本次审计发现 7 个 exported 但从未 import 的函数/类（`getProgress`、`createBackgroundContext`、`withContext`、`runWithFallback`、`QuotaExceededError`、`invalidateModelCapabilities`、`getSupportedDomains`），合计 ~130 行。它们通过 tsc 编译、通过 lint，静静占据代码库增加认知负担。
**规则：每次重构/功能完成后，`grep -rn "export.*function\|export class\|export const" src/Lib/ src/Services/` 抽查导出是否有消费者。考虑加入 CI 的 `knip` 或 `ts-prune` 检查 unused exports。**

> 以下来自 2026-03-26 Provider 数据完整性审计 + API 全文提取重写

**30. API 返回的数据不能"先丢后补"——normalize 阶段必须保留所有可用字段**
`ApiExtractor.ts` 拿到 Elsevier 585KB 完整 XML（含 abstract + body sections + figures + captions），但只解析了 abstract，`sections: []` 直接丢弃正文。Unpaywall 返回 4 个 `oa_locations`（PMC/eScholarship/OSTI/publisher），但只取 `best_oa_location`（publisher URL），被 Cloudflare 拦截后整条链路失败——而 PMC 版本就在返回数据里，无需额外 API 调用。PubMed 直接返回了 `pmcid`，但 normalize 丢掉了，后面又花一次 API 调用查 DOI→PMCID。
**规则：写 normalizer/extractor 时，先列出原始数据的所有字段，逐个判断"丢弃是否会导致下游需要额外 API 调用来恢复"。如果答案是 yes，必须保留。NormalizedPaper 可以用 optional 字段承载不同 provider 的差异化数据——optional 字段的成本远低于一次额外的网络往返。**

**31. 不手写 XML/JSON 解析——用标准库**
`ApiExtractor.ts` 原始版本用 30+ 行正则手动解析 Elsevier XML（`<ce:section>` + `<ce:para>`），`ArXiv.ts` 用 `split(/<entry>/)` + `extractTag()` 正则解析 Atom XML。结果：regex 无法处理嵌套标签、命名空间、CDATA、实体引用；新增字段时要写新 regex 而不是访问属性；类型安全为零（所有 capture group 都是 `string | undefined`）。换成 `fast-xml-parser` 后代码更短、更健壮、自动处理嵌套和命名空间。
**规则：XML 用 `fast-xml-parser`（已安装），JSON 用 `JSON.parse` + Zod `.parse()`。唯一例外：从 HTML 中提取特定属性值（如 SciHub 的 iframe src）可以用正则——这是模式匹配不是结构化解析。判断标准：如果你需要遍历子节点或提取嵌套结构，用解析库；如果只是找一个特定 attribute 的值，regex 可以。**

**32. NormalizedPaper 是跨 provider 的数据汇合点——字段设计要面向"全部 provider 的并集"**
最初 NormalizedPaper 只有 12 个字段，是所有 provider 的"最小公分母"。结果：CrossRef 有 volume/issue/pages 但 NormalizedPaper 没有 → 引用格式缺页码；PubMed 有 pmid/pmcid 但被丢弃 → PMC 全文获取需要额外 API 调用；arXiv 有 arxivId 但被丢弃 → 无法构建 ar5iv HTML URL。
**规则：NormalizedPaper 应该是所有 provider 返回数据的 optional 并集，不是最小公分母。新增 provider 时检查它返回了哪些 NormalizedPaper 没有的有用字段，及时扩展类型。optional 字段不增加运行时成本，但丢失字段的恢复成本是一次额外 API 调用。**

> 以下来自 2026-03-29 DR 质量优化 Stage 1+2 实施

**33. 改数据格式时必须检查所有下游消费者的字段需求**
`search_library` 返回从 JSON 改为语义化 text format 时，只输出了 `objectId` 没输出 `paperId`。Evaluator 需要调 `get_paper_details(paperId)` 但手里只有 `objectId` → 反复用错误 ID 调用失败 → 994K tokens 浪费。改动影响的不只是直接调用方，还包括所有读取该输出的下游 agent。
**规则：改变工具返回格式时，先列出所有消费该输出的角色/工具，逐个确认"它需要哪些字段？新格式提供了吗？"。遗漏一个字段 = agent 在该字段上空转。**

**34. 不要设计需要 Agent "等待 harness 指令"的流程**
Writer 设计为两阶段：Phase 1 工具收集证据 → AgentLoop 退出 → Phase 2 harness 追加"现在写报告" → 重新调 LLM。但 Agent 在 Phase 1 最后一步不调工具时直接输出了完整报告（thinking 流），Phase 2 又生成一遍 → 重复 + 截断。Agent 的行为是"不调工具 = 输出最终结果"，它不知道还有 Phase 2。
**规则：Agent 流程设计要匹配 Agent 的自然行为——Agent 总是试图一口气完成任务。如果需要多阶段，用 tool call 作为阶段边界（如 manage_todo），不要依赖 "Agent 输出空文本然后 harness 接管"。**

**35. 工具隔离必须 prompt 层 + 执行层双防御**
TOOL_GUIDE 描述了所有工具但 COORDINATOR_TOOLS 只包含 5 个。LLM 从 prompt 学到 `search_online` 的存在后直接调用——`chatWithTools` 的 tool list 限制被绕过（模型 hallucinate 了不在列表中的 tool call），`executeTool` 的 switch/case 直接执行了。
**规则：(1) Prompt 中的工具描述必须按角色分拆，Agent 看不到不属于它的工具；(2) `executeTool` 入口必须检查 `ctx.allowedTools`，拒绝不在集合中的调用。两层同时做，任何一层单独都不够。**

**36. data schema 的 .default() 掩盖编译期错误——只有输入 schema 才该用 default**
`metadataFallbackSchema.keywordScore.default(0)` 让代码构造时可以省略 `keywordScore`，tsc 不报错。但这是内部数据对象，不是外部输入——省略意味着代码逻辑有缺失。配置文件 / API 参数 / LLM 工具参数用 `.default()` 合理（外部可能省略），代码构造的数据对象用 `.default()` 是 bug 掩盖器。
**规则：区分"输入 schema"（config / API params / tool params → default 合理）和"数据 schema"（代码内部构造的对象 → 必须 required，靠 tsc 抓遗漏）。**

> 以下来自 2026-03-30 DR E2E 测试

**37. 不可接受的行为用代码阻止，可优化的行为用 prompt 引导**
Writer 被告知"如果没有证据就拒答"，但代码仍然把 evidence=0 的 section 发给 LLM 生成。LLM 是概率性的——任何 "MUST NOT" 指令都可能被忽略。但"不使用自身知识"是过度约束——领域定义和分析综合不需要引用，这是正常的学术写作。
**规则：区分"不可接受"（代码强制）和"不理想"（prompt 引导）。无证据 topic section → 代码层插入占位符（不调 LLM）。有证据但引用不足 → prompt 引导 + Phase 3.5 打回重写。领域知识和分析综合 → prompt 明确允许。**

**38. 结构化数据在组件间传递，不从文本输出反向解析**
Writer 从 LLM message history 中用正则 `objectId:\s*(ctx-[^\s|]+)` 解析 search_library 的文本输出来提取证据列表。objectId 从 `ctx-N` 改成 UUID 后正则匹配不到，context compression 改变了文本格式后也解析不到——提取 0 条证据，Writer crash。同一条数据在组件间经历了"结构化 → 序列化为文本 → 正则反向解析"的无谓往返。
**规则：组件间传递数据用结构化通道（如 `ctx.evidenceRegistry: Map<string, RetrieveResult>`），不从另一个组件的文本输出用正则反向提取。如果你发现自己在写正则解析另一个函数的输出，说明应该让那个函数直接返回结构化数据。文本格式是给 LLM 看的，程序间通信永远用类型安全的结构。**

**39. ID 格式必须端到端一致——生成、存储、展示、引用、匹配全链路用同一个格式**
`Ingestion.ts` 生成 UUID 格式 objectId（`1c317a75-f625-...`），但所有 prompt 告诉 LLM 用 `[ctx-N]` 格式引用，Writer 的 citation 正则也只匹配 `ctx-` 前缀。LLM 看到 UUID 但被教导用 `ctx-N` → 编造不存在的 citation tag → coverage 0%。
**规则：ID 格式在设计时确定一次，全链路贯彻——生成（`generateId`）、DB 存储（evidence_objects.id）、工具输出（formatEvidenceBlocks）、prompt 示例、LLM 引用格式、citation 提取、reference 构建——全部用同一个格式。改了生成器就必须 grep 全链路所有消费者。**

> 以下来自 2026-03-30 DR 优化迭代

**40. LLM 输出 schema 必须 lenient——全 optional + transform，不用 required**
`evaluatorTodoOutputSchema` 的 `unverifiedClaims` 要求 `verificationQuery: z.string()` 和 `reason: z.string()`，但 DeepSeek R1 偶尔省略这些字段。Zod 验证失败 → Evaluator 5 个子问题的 todo output 全部丢失 → `parsedCount === 0` → 降级为 "insufficient" → 触发不必要的第 2 轮研究（多花 5 分钟 + 数万 tokens）。
**规则：LLM 输出的 schema 是"输入 schema"（外部数据入口），必须用 lenient 模式：所有非核心字段 `.optional()` + `.transform(v => v ?? defaultValue)`；数组字段用 `z.union([z.array(...), z.string().transform(s => [s])])` 兼容 LLM 输出 string 而非 array 的情况。只有 `claim`、`covered` 等驱动业务逻辑的字段才 required。这和教训 #36 是对偶关系——内部数据对象用 required（靠 tsc 抓遗漏），LLM 输出用 lenient（靠 transform 兜底）。**

> 以下来自 2026-04-01 CLI 测试 + 全仓库截断审计

**41. 如无必要，切勿截断——`.slice(0, N)` 是信息黑洞**
CLI 中论文标题截断 60 字符、query 问题截断 60 字符；`Tools.ts` 摘要截断 100 字符让 DR agent 看不到完整摘要；`LlmHelpers.ts` 证据内容截断 500 字符让 `search_library` 返回不完整证据；`Writer.ts` 大纲生成时证据截断 150 字符。截断看似节省 token，实际丢失信息——用户/LLM 无法基于不完整数据做出好判断。
**规则：写 `.slice(0, N)` 前先问"这是给谁看的？"。用户或 LLM 消费的内容不截断。只有硬性技术约束（模型输入上限、DB 字段长度、hash 生成）才截断。调试日志可以截断。截断的合理场景：Reranker `maxInputChars`（模型上限）、OCR title 200 chars（标题物理长度上限）、API key 显示 12 chars（安全掩码）。**

**42. 总结不是压缩——丢失细节的总结是信息失真**
`summarizeSection` 用手写正则把 2000 字 section 压成"前 2 句 + 最后 1 句"再截断 400 字符，喂给 LLM 写后续 section 和 Abstract。结果：Discussion 3 个关键发现只保留 1 个，后续 section 重复讨论已覆盖的内容。同理，回复用户时把具体的文件名、行号、函数名、前后对比压缩成模糊描述也是信息失真。
**规则：需要传递已有内容给 LLM 时，优先全量传入，让模型自己判断哪些重要。如果 token 预算确实不够，用 LLM compaction（教训 #18/#27）而非手写规则丢信息。手写摘要（正则/截断/取首尾句）永远比 LLM 理解差。对用户的回复同理——宁可不总结，也不要丢细节的总结。**

> 以下来自 2026-04-08 检索质量重设计实施

**43. 中间步骤不做最终截断——截断必须在所有信号融合之后**
Reranker `sorted.slice(0, topN)` 在 position-aware blending 之前执行，导致 blending 永远看不到跨语言候选。设计了精巧的 blending 公式来保护 RRF 信号，但需要保护的候选在 blending 之前就被丢弃了。
**规则：多信号融合管线中，每个中间步骤只做评分/标注，不做淘汰。最终截断在所有信号合并后执行一次。如果中间步骤需要减少候选量（性能原因），截断阈值必须远大于最终输出量（如 3× topN），且必须端到端验证截断不丢失目标候选。**

**44. 归一化公式必须代入实际数据验证——理论性质不等于实际效果**
`x/(1+x)` saturation 在理论上是"simple, parameter-free"的好选择，但 RRF 分数范围 0.01-0.16 → 归一化后 0.01-0.14，和 reranker 0.3-0.95 差一个量级。60% 权重 × 0.14 = 0.084，无法对抗 40% × 0.92 = 0.368。min-max 归一化后 RRF 信号才有实际话语权。
**规则：选择归一化方案后，代入实际数据的 min/max/median 计算，验证两个信号归一化后的数值范围重叠度。如果 signal_A 归一化后 max < signal_B 归一化后 median，说明 A 永远没有话语权——归一化方案无效。**

**45. 每个组件"正确"不等于系统正确——通用方案的交互效应只有领域数据能验证**
检索管线四个问题——language null 不生效、FTS AND 跨语言失败、reranker 截断丢候选、saturation 归一化 scale 不匹配——每个单独看都是教科书正确的工程决策（null 不 crash、AND 提精度、topN 减计算、无参数归一化）。四个"正确"叠在一起 = 英文查询对中文论文召回率为零。
**规则：检索/排序管线的质量不能依赖组件级正确性验证。必须建立端到端回归测试（固定查询集 + 预期命中 + 自动化比对）。每次修改排序/融合/归一化逻辑后，跑完整查询集确认无退化。**

> 以下来自 2026-04-22 ~ 2026-04-23 Pipeline Tracing 实施 + 性能优化

**46. "感觉慢"不是诊断——用 tracing 量化每一步，再决定优化方向**
Online 查询 60-276s，团队共识是"OCR 太慢"。Tracing 数据显示：OCR 只占 7-42%，真正的瓶颈是信号量排队（40-80%）+ download 失败等待（85% 时间浪费）。如果凭直觉优化 OCR，ROI 远不如提升并发度。
**规则：性能优化前必须先用 `--trace` 跑一次，用数据定位瓶颈。Perfetto 瀑布图 + trace-analysis.json 的 stageBreakdown/slowestSpans 是诊断依据，不是"我觉得慢"。**

**47. 绕过障碍比突破障碍成本低——优先换路径，不搞对抗**
SciHub DDoS-Guard 调研花了大量时间尝试 TLS 指纹伪装（impit impersonate、@ossiana/node-libcurl、curl_cffi），最终发现 `sci-hub.mk` 等镜像完全没有 DDoS-Guard，普通 HTTP 请求就能用。从 scihub-cli 项目学到镜像分 EASY/HARD 两层。同理：PMC fallback 在 browser 之前尝试（8s 成功 vs 18s 失败），OCR race 模式让 local_docling 7s 抢赢 mineru 86s。
**规则：遇到外部服务的反爬/限流，第一反应不是"怎么绕过"，而是"有没有不需要绕过的替代路径"。查竞品项目的配置/mirror list 往往比研究 TLS 指纹更高效。**

**48. 配置值的默认值必须经过实测验证——不能拍脑袋**
`initialConcurrency: 3` 导致 10 篇论文的 sem_wait 累计 215s（占管线 40-80%），`browser timeoutMs: 60000` 让每次失败等满 62s，`mineru timeoutMs: 180000` 让一次 OCR 超时等 185s。这些默认值都是最初"保守起见"拍的，从未用真实数据验证过。Tracing 后一次性改了 5 个配置值（并发 3→6、browser 60→20s、mineru 180→60s、stall 15→10s、OCR fallback→race），Online 查询从 276s 降到 89s。
**规则：性能相关的配置值（并发度、超时、队列大小、flush 阈值）必须有实测数据支撑。新增配置值时在注释里写明"基于什么场景选择这个值"。定期用 tracing 验证这些值是否仍然合理。**

**49. Settings reset 不能覆盖用户凭证——区分"配置"和"凭证"**
`settings reset` / `preset apply` 用 preset 文件覆盖整个 settings 对象，包括所有 API key。如果 preset 里 key 为空（默认），reset 后全部 provider 不可用。用户需要重新配置所有 key。
**规则：区分"可 reset 的配置"（模型映射、参数、阈值）和"不可 reset 的凭证"（apiKey、token、email）。Reset 时保留凭证字段不覆盖，或至少在覆盖前备份。**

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
