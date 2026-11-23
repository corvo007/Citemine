# 领域数据库自包含与记录格式化 — 计划

**日期：** 2026-11-23
**状态：** §2.3 三步已实施，14 个库都有了自己的格式化，两轮 MCP 黑盒已过（11-23，`076d759b`…`40e93af3`），结果与偏离见 §7。剩余：等真实 DR 运行统计工具报错比率
**决定（用户 11-23）：**
- 领域数据库也按 11-21 的做法自包含；每个库自带记录格式化，与自包含一起做。
- 记录的默认读法是「核心节原文 + 目录」，核心节由各库的 provider 决定（§6.3 决策 1）。
- 无损检查与冒烟样例、能力清单校验、工具报错入 DR 事件、按实测比率决定分层，四点按推荐采纳（§6.3 决策 2–5）。

**相关：** `docs/plans/2026-11-21-self-contained-providers.md`（11-21 自包含，没有覆盖领域库）；`docs/plans/2026-07-20-domain-database-integration-design.md`、`2026-10-19-domain-expansion-implementation.md`（领域库接入）；`docs/research/2026-10-19-official-bioscience-plugin-review.md`（「完整快照、无损续读」原则的来源）；`docs/research/2026-10-19-domain-query-skills-and-open-source-review.md`（10-19 开源实现复核）。

## 1. Why：现状（11-23 读代码与实测）

### 1.1 一个库的描述散在核心文件里

经 `search_database` / `get_database_record` 调用的 14 个库，各库之间不互相 import（PMDA 用的本地 PDF 提取由注册表传入），但加一个库要碰 5 处：

1. 实现文件 `src/Providers/Domain/<名字>.ts`
2. `src/Types/Database.ts`：`databaseSourceSchema` 的 enum 与 `DATABASE_SOURCE_NAMES`
3. `src/Lib/ProviderRouting/ProviderRegistry.ts`：`databaseRegistry` 一行
4. `src/Lib/Query/RequestedDomainEvidence.ts`：识别用户点名这个库的正则（DR 用它保证点名的库至少查一次）
5. `src/Providers/Domain/Databases.ts` 的 `DATABASE_SOURCE_GUIDE`：手写的覆盖范围、查询语法和建议查询顺序

第 2–4 步是 `Record<DatabaseSource, …>`，漏了编译报错；第 5 步漏了不报错，模型只是不知道这个库怎么用。

按库名的特判：`Databases.ts` 的 `searchDatabase` / `readDatabase` 里 4 处，校验共享参数只对哪些库有效（`resource` 只给 ChEMBL / Open Targets，`taxonId` 只给 UniProt / ChEMBL / GEO，`dataCursor` 只给 Open Targets association）。这些字段都在共享的 `databaseSearchSchema` / `databaseReadSchema` 上，新库有自己的参数就得继续往共享 schema 加字段、往核心加按名字的判断。

不在本计划内：ClinicalTrials.gov 与 openFDA 是独立工具（`search_clinical_trials`、`get_drug_label` 等），Services 直接 import，本来就有自己的格式化（`ClinicalTrialsFormat.ts`、`OpenFdaFormat.ts`）。

### 1.2 大部分库的记录没有格式化

14 个库中 11 个的 read 直接调 `recordFromJson`（`DatabaseShared.ts`）：上游 JSON 的每个顶层键成一节，节名就是键名，内容是 `JSON.stringify(value, null, 2)`。只有 jRCT、EUCTR、PMDA（上游是 HTML / PDF）自己拆分节。

11-23 实测（`formatDatabaseRecord` 的输出，即 agent 拿到的文本）：

| 记录 | 分节数 | 总字符 | 压成单行 | 只算叶子值 | 最大的几节 |
|---|---|---|---|---|---|
| UniProt Q01650 | 17 | 165,202 | 101,922 | 43,921（3,716 个） | `uniProtKBCrossReferences` 50,266、`comments` 42,206、`features` 36,203、`references` 31,055 |
| Drugs@FDA NDA021436 | 5 | 39,909 | 30,428 | 15,762（836 个） | `submissions` 36,577 |
| PubChem CID 2244 | 1 | 11,456 | 5,529 | 2,375（377 个） | `PC_Compounds` 一节 |
| Reactome R-HSA-352230 | 24 | 30,481 | | | `hasEvent` 19,726、`orthologousEvent` 7,444 |
| ChEMBL target:CHEMBL4459 | 8 | 14,973 | | | |

UniProt 记录里 73% 的字符是键名、引号、缩进和括号。读起来的问题：节名是 JSON 键（`uniProtKBCrossReferences`、`entryAudit`）；`comments` 里的功能描述前面先是 40 个证据对象；顺序按上游 JSON，前 3,286 字符是 `entryType`、登录号、物种分类，功能描述从第 5,303 字符开始，亚细胞定位、组织分布、疾病在 4.5 万字符之后。

### 1.3 agent 几乎只读第一页（11-23 本机 DR 日志）

`data/app.db` 的 `dr_events` 里共 71 次 `get_database_record`：只有 1 次用了 cursor 续读；`section` 缺省 22 次、`all` 37 次、`index` 6 次、具名节 6 次；多数请求 `maxChars` 9,000。5 次有效的司美格鲁肽 DR 每次引用 6–11 条数据库记录，其中一份报告写着「PubChem 仅确认化合物身份……其结构属性未读到可用形式，本处不以之作结构核验」。

所以默认第一页给什么，就是 agent 能看到的全部。局限：样本全是同一个题目，偏监管与药物；`dr_events` 不存工具返回结果，选错库、参数非法的比率量不出来（§2.4）。

根因：10-19 定的原则是「完整快照、无损续读」，对照的是 OpenAI 辅助函数把字符串截到 240 字符。原则针对的是截断，实现时变成了不处理。CT.gov / openFDA 先做的格式化（默认有边界的摘要，`section=all/raw` 无损）没有被后来的 11 个库沿用；扩展源也从未跑过 LLM DR 测试。

### 1.4 规模到 100 个库时

库都走同一对工具，工具数量不随库数增长；DR 的工具描述只放 `DATABASE_PRINCIPLES`（约 2,100 字符），各库细节在模型调 `database_guide` 时整份返回。14 个库的 `DATABASE_SOURCE_GUIDE` 约 8,250 字符，每库约 450 字符，100 个库会到 4–6 万字符（约 1.2–1.8 万 token），越过 Anthropic 建议启用分层加载的 1 万 token 线（§6.1 维度 3）。

## 2. How

### 2.1 一个库的完整描述

与 11-21 的分法一致：纯数据的描述放 `Types/`（核心、前端、持久化快照都要读，依赖方向不允许它们 import Providers），行为放 provider 文件，注册表一行把两者接上。

`src/Types/Database.ts`，每个库一个条目：
- `name`（enum 成员，持久化的快照与检查点用它解析，保持封闭的静态列表）
- `displayName`（现 `DATABASE_SOURCE_NAMES`，引用列表、证据卡片、追问、DR 硬检查都在用）
- `mentionPattern`（现 `RequestedDomainEvidence.ts` 里的正则）
- `category`、`summary`（一句话；给 §4 的分层目录用，这次就写上）
- 能力清单：它支持哪些共享可选参数（`taxonId` 是否支持、`resource` 的取值、是否有 `dataCursor`）。核心按清单统一校验，去掉 `Databases.ts` 的 4 处按名字判断；不支持时报错写明这个库支持什么、该怎么改（§6.3 决策 3）

provider 文件（`src/Providers/Domain/<名字>.ts`）导出：
- `search`、`read`
- `guide`：现 `DATABASE_SOURCE_GUIDE` 里属于它的那一段，只写「这个库怎么用」
- `format(raw) → { sections, coreSections }`：§2.2
- `examples`：1–2 条真实 ID 的冒烟样例（§3）

「先查哪个库、怎么组合」不属于任何一个库：通用原则、跨库的建议查询顺序、相关工具说明、怎么读记录，继续作为一段手写的共享文本（同类系统都这样放，§6.1 维度 2）。`database_guide` 由代码拼：共享文本 + 各库的 `guide`。

改完加一个库碰 3 处：实现文件、`Types/Database.ts` 一个条目、注册表一行。共用逻辑（请求重试、cursor、渲染辅助）留在 `DatabaseShared.ts`，不复制进各库文件。

**不在这次做：** 新库独有的参数（例如社科库的国家、年份、指标）。两种做法：往共享 schema 加字段；或共享 schema 只留 `source`、`query`、分页，加一个 `params` 对象由该库自己的 Zod schema 校验。选后者时，§4 的第二层说明必须返回该库的参数与 1–3 个调用示例，否则模型调用前看不到约束。等第一个真有独有参数的库出现时再定。现有的 `taxonId` / `resource` / `dataCursor` 不搬，工具接口不变。

### 2.2 记录格式化与默认读法

输出契约不变：仍是 `DatabaseRecord.sections`，证据存储、引用编号、DR 交接、section 分页与 cursor、前端 `DatabaseRecordView` 都不改。

**`format` 的规则**（不违反 #81「给模型原文，可以少给，不能改写」的条件，§6.3 决策 1）：
- 叶子文本逐字照抄，ID 原样保留（`ECO:0000269`、`PubMed 10049700`）；
- 按含义分节，节名是映射出来的（UniProt：功能 / 亚细胞定位 / 疾病与变异 / 结构域与位点 / 序列 / 文献 / 交叉引用），能从节名找回原始键；
- 重复结构紧凑渲染（证据跟在它支持的那句后面，表格型列表一行一条），收益来自更短、核心在前；不用 Markdown 以外的自造记法；
- 不删内容；`raw` 照旧保存完整原始 JSON，`section=raw` 可核对。

没写 `format` 的库继续用 `recordFromJson` 兜底，`coreSections` 为空时默认读法退回 `all`。

**默认读法（`section` 缺省时）：** 返回 provider 声明的核心节（逐字渲染）+ 全部分节的目录与每节字数。哪几节算核心由各库自己定，例如 UniProt 可以是功能、亚细胞定位、疾病，Drugs@FDA 可以是产品与原始批准。其余读法不变：具名节、`all`（无损全文）、`raw`、`index`。这是 CT.gov 已有的做法，工具描述与 `database_guide` 里「怎么读记录」那段同步改写。

旧快照：DR 报告和追问里冻结的记录保存的是当时的 `sections`，恢复时照旧，不回填（存量回填已放弃）。

### 2.3 顺序

1. 自包含（§2.1）：搬描述、拼 guide、按能力清单校验参数、各库补冒烟样例。纯搬迁，不改模型看到的内容（报错文案除外）。
2. 工具报错入 DR 事件（§2.4）：先上，让第 3 步的效果和以后的分层判断有基线。
3. 格式化与默认读法（§2.2）按记录体量与使用频率先做：UniProt、Drugs@FDA、PubChem、Reactome、Open Targets、ChEMBL；其余读过真实记录再决定要不要写 `format`。

三步分开提交。

### 2.4 工具报错记进 DR 事件

`dr_events` 现在只记调了什么工具（`dr_agent_tool`），不记结果。数据库工具返回后补记结果状态：成功 / 参数非法 / 查不到 / 上游不可用，加报错信息，不存记录全文。用途：统计选错库、参数非法的比率（§4 的分层触发条件），以及第 3 步改默认读法前后对比 `index` / 具名节 / cursor 的使用。走现有的事件通道，不另建统计脚本。

## 3. 验证

**每个库的冒烟样例**（`examples`，连上游真跑，可单独跑某个库）：
- 原始 JSON 的每个叶子值都出现在渲染后的 `all` 里，有意不出现的逐条列出并写明原因（无损的客观指标，事先定线：100%）；
- 核心节不为空；目录与实际分节一致；
- 校验非法参数组合时报预期的错。

**第 1 步（自包含，零行为变化）：**
- `yarn typecheck`、相关文件 eslint、`yarn build`；
- 拼出的 `DATABASE_GUIDE` 与改前逐字比对，除顺序外一致；
- 14 个库各跑冒烟样例，改前改后的记录逐字一致；4 种按名字拦截的非法参数组合改前改后都被拦下（报错文案可以不同）。

**第 2 步（报错入事件）：** 跑一次追问或 DR，确认成功与报错两种结果都写进了 `dr_events`。

**第 3 步（改了给回答模型的材料）：**
- 冒烟样例全部过线；
- 按 #86 读配对输出：追问接了领域工具（3a），比 DR 便宜。至少一个蛋白靶点（UniProt → Reactome / ChEMBL）、一个药的审批历史（Drugs@FDA）、一个化合物身份与结构（PubChem），改前改后同题各跑，逐条核对引用的事实是否对得上原记录；看事件里 agent 是否开始按目录读具名节；
- MCP 黑盒：在不含 CiteMine 代码的项目里用较弱模型做一次真实的数据库查证任务；
- 是否另跑 DR 配对（每轮有花费）交用户定。

## 4. 不做 / 以后再说

- **`database_guide` 两层化**：无参时返回按 `category` 分组、每库一行 `summary` 的目录；带 `sources` / `category` 时返回完整说明（若已有独有参数，附参数与 1–3 个示例）。触发条件：§2.4 上线后，实测选错库比率升高；整份说明的长度（约 2 万字符）只作辅助信号。第一层必须是目录，只给语义搜索时模型「看不到有哪些工具」。不用原生 tool search：DR 默认跑在 SiliconFlow 上，那是 Anthropic 模型专属功能。到几百上千个库、目录也放不下时才考虑按问题检索库描述，那一步用 embedding / reranker（原则 #11），并注意工具检索本身召回不高（ToolRet nDCG@10 ≤ 46）。
- **MCP `structuredContent`**：规范允许文本与结构化数据并存；外部 agent 有需要时再加。
- 社科等非生医数据库：产品定位是药学 / 生医，共享原则（物种、组织、化合物形态、适应症、辖区）也按生医写。要不要扩，先过原则 #0，不在本计划内。「拿数据集做分析」超出「读一条记录」的契约，也不在本计划内。

## 5. 下一步

- 等 `dr_agent_tool_result` 积累了真实 DR 运行，统计数据库工具的报错与选错库比率（§2.4、§4 的分层触发条件）。

---

## 6. 第二轮调研与讨论（2026-11-23）

> 接 §1–§5 的初版，用户要求「再调研看看」。用 research-driven-design 走了一轮：回溯历史、三个子代理并行查外部实现与研究、本机日志实测（§1.3）、逐点讨论。本轮修订：§2.1 加能力清单报错、冒烟样例、共享文本的边界；§2.2 定默认读法；新增 §2.4；§3 加冒烟样例；§4 改分层触发条件。

### 6.1 调研结论

**维度 1：同类系统给模型的记录长什么样**（代码均已打开；来源质量：高）

| 系统 | 给模型的是什么 | 丢不丢内容 |
|---|---|---|
| BioMCP | 模板渲染 markdown，按含义命名分节（「Function (UniProt)」），默认一张摘要卡，`json: true` 返回完整结构 | 丢：UniProt 只请求 9 个字段，功能只取第一段且去掉证据，列表截到 5–10 条 |
| ToolUniverse | JSON；UniProt 拆成约 10 个窄工具；`compact` 默认分页，另有 LLM 改写长结果的 hook | 丢：代码注释记录过 compact 视图漏掉临床相关的 Fe(2+) 辅因子与 ECO 证据 |
| OpenAI 生命科学插件 | 通用 REST 助手，字符串截到 240、列表 5 条、嵌套 3 层，SKILL 要求返回简短 markdown | 按设计丢，原始 JSON 只在 `save_raw` 时存文件 |
| K-Dense database-lookup | 无格式化，agent 自己 curl 原始 JSON；要求不要默认展示原始 JSON | 不丢，也不整理 |

没有一家「渲染了但不丢」：渲染的都丢，不丢的都没渲染。我们走中间这条路没有先例，ToolUniverse 的漏字段历史说明必须有机械检查（§3）。

格式本身（来源质量：中）：Anthropic 工具指南要求返回高信号内容、用有意义的名字代替技术标识，但说格式「没有放之四海皆准的方案」。格式研究的结论随模型变、会反号（Sui et al. 里 Markdown 垫底，TQA-Bench 里第一）；长度影响更大（GPT-4o 读 Markdown 表格 8K 时 78.7%，64K 时 63.4%）；自造压缩记法（TOON / TRON）掉 9–14 个百分点。

**维度 2：自描述注册表**（来源质量：高）
- 「先查哪个库、怎么组合」三家都集中放一处（OpenAI 路由 skill、K-Dense 选库指南、BioMCP SKILL.md），各库只写怎么用；ToolUniverse 把路由提示散进各工具描述，彼此可能矛盾且无人校验。
- BioMCP 每个来源声明能力清单，取数前校验，不支持就报错并附修正提示，区分「不支持 / 查不到 / 不可用」。
- ToolUniverse 每个工具带 `test_examples`，`tu test` 连真实 API 跑并按 `return_schema` 校验；它自己的测试记录了占位样例掩盖 10 处 schema 不符、221 个字段类型仍为 null。
- 风险：OpenAI 插件把同一个 REST 助手复制了 30 份，第 31 份已漂移（来源质量：中）。

**维度 3：规模**（来源质量：高 / 中）
- Anthropic tool search 解决的是独立工具定义过多：建议在 10 个以上工具或定义超过 1 万 token 时启用，少于 10 个不用；内部评测 Opus 4.5 79.5% → 88.1%。DR 默认跑在非 Anthropic 模型上，用不了。
- 「一个调用工具 + 目录 + 按需说明」已有人在用（Speakeasy、ToolUniverse compact 模式、Agent Skills）；Speakeasy 只给语义搜索时模型「看不到有哪些工具」，调用次数多 2–3 倍、耗时多约 50%。
- Anthropic 内部测试：给工具加调用示例，复杂参数正确率 72% → 90%。
- 工具选择正确率随候选数下降（RAG-MCP：30 个以下 >90%，约 100 个以上大多失败；MCPVerse：Claude-4-Sonnet 220 个工具时持平，552 个时 62.3 → 44.2）。这些阈值是按完整定义测的；一行摘要更省，但不会让重叠的库更好区分。
- 没有找到「enum 调度工具 vs 每库窄工具」的对照研究。

### 6.2 证据台账

| 论断 | 来源与类型 | 访问 | 实际支持 | 反证 | 适用性 | 质量 | 复查条件 |
|---|---|---|---|---|---|---|---|
| agent 几乎不续读数据库记录 | 本机 `dr_events`（直接测量） | 11-23 | 71 次读取 1 次用 cursor | 无 | 单一题目、偏监管 | 中 | 改默认读法后、换题目后 |
| JSON 直出损害了报告 | 本机 DR 报告原文 | 11-23 | PubChem「结构属性未读到可用形式」 | 无 | 一例 | 中 | 第 3 步配对输出 |
| 同类系统渲染即丢 | BioMCP、ToolUniverse、OpenAI 插件代码 | 11-23 | 直接 | K-Dense 不渲染不丢 | 高 | 高 | 同类加无损模式 |
| 投影 / 压缩会悄悄丢字段 | ToolUniverse 代码注释 | 11-23 | 记录在案的回归 | 无 | 高 | 中 | — |
| 格式效果随模型变、长度影响更大 | Sui et al.、TQA-Bench、Notation Matters | 11-23 | 表格 / 合成数据 | 两研究 Markdown 名次相反 | 中：都不是嵌套生医记录 | 中 | 出现嵌套记录阅读研究 |
| 跨库路由集中放 | OpenAI、K-Dense、BioMCP | 11-23 | 三家一致 | ToolUniverse 分散 | 高 | 高 | 共享文本与各库说明漂移 |
| 能力清单 + 先校验报错 | BioMCP 设计文档与代码 | 11-23 | 直接 | 无 | 高：对应 4 处按名字判断 | 高 | 共享参数增多 |
| 样例要真跑真断言 | ToolUniverse cli.py 与测试 | 11-23 | 直接 | 无 | 高 | 高 | — |
| tool search 的适用阈值 | Anthropic 文档与工程博客 | 11-23 | 官方建议与内部评测 | MCPVerse：Claude 到 220 个工具持平 | 只针对独立工具 | 高 / 中 | 新一代模型 |
| 调用示例提升参数正确率 | Anthropic 工程博客 | 11-23 | 内部测试 72% → 90% | 无 | 有独有参数时 | 中 | — |
| 只给搜索不给目录会失败 | Speakeasy 博客 | 11-23 | 实测观察 | — | 支持第一层是目录 | 中 | — |
| enum 调度 vs 窄工具 | 未找到研究 | — | — | — | 核心未知 | 低 | §2.4 的实测比率 |

### 6.3 讨论与决定

**决策 1：默认读法。** 研究对「默认给多少」最关键：agent 只读第一页（§1.3），长度对正确率的影响又大于格式。我给了两个选项：A 核心节原文 + 目录（CT.gov 的做法）；B 默认仍给渲染后的全文、核心在前。我推荐 A，B 的问题是 UniProt 渲染后估计仍有 5–6 万字符，第一页之后照样看不到。A 的代价是要有人判断哪几节算核心。用户选 A，并定了由谁判断：「核心节原文+目录，由这个provider决定给什么核心节」。这和用户在 Sciverse 调研里说的「给模型原文：可以少给，不能改写」一致：默认少给，全文无损，逐字照抄不算改写。

**决策 2：「不丢」怎么保证。** 同类系统渲染即丢，ToolUniverse 的占位样例掩盖过问题。推荐每个库带真实 ID 的冒烟样例，连上游跑并检查叶子值全覆盖。用户采纳。

**决策 3：参数校验。** 推荐按 BioMCP 的能力清单统一校验，报错附修正提示；分层后第二层附参数与示例。用户采纳。

**决策 4：工具报错入 DR 事件。** 调研里多处结论（何时分层、改默认读法是否有效）都需要选错库、参数非法的比率，本机日志量不出来。推荐只记结果状态与报错信息。用户采纳。

**决策 5：分层的触发条件。** 原写「超过约 2 万字符或读到选错库」，推荐改为看决策 4 上线后的实测比率，长度只作辅助；第一层必须是目录；不用原生 tool search。用户采纳。

**放弃的备选：**
- 默认给全文（决策 1 的 B）：用户选了 A。
- 像 BioMCP / OpenAI 那样渲染时删减字段：违反「不能改写」之外，还违反 CLAUDE.md「给 LLM 的内容不 `.slice()`」；我们的「少给」只发生在默认读法，全文仍无损。
- 自造压缩记法：研究显示掉正确率。
- 原生 tool search：DR 默认模型用不了，且我们只有 2 个工具。
- 把跨库路由写进各库说明：同类系统多不这样做，ToolUniverse 的做法会自相矛盾。

### 6.4 未决

1. enum 调度工具与每库窄工具哪个更准，没有研究；等 §2.4 有了实测比率，如果比率高，再用较弱模型做配对对照。
2. 各库核心节定得好不好，只能在第 3 步读配对输出时看：看 agent 是否开始按目录读具名节、引用的事实是否来自核心节之外。

### 6.5 来源

- 代码：[BioMCP protein.md.j2 @561d3fe0](https://github.com/genomoncology/biomcp/blob/561d3fe06d9dff5485f13a82a4108371f6fdfe88/templates/protein.md.j2)、[BioMCP source-integration.md](https://github.com/genomoncology/biomcp/blob/561d3fe06d9dff5485f13a82a4108371f6fdfe88/architecture/technical/source-integration.md)；[ToolUniverse uniprot_tool.py @df5ee941](https://github.com/mims-harvard/ToolUniverse/blob/df5ee941a89c6b5698c1cdd358a6c3069d004d31/src/tooluniverse/uniprot_tool.py)、[ToolUniverse chembl_tools.json](https://github.com/mims-harvard/ToolUniverse/blob/df5ee941a89c6b5698c1cdd358a6c3069d004d31/src/tooluniverse/data/chembl_tools.json)；[OpenAI life-science-research rest_request.py @981b02c0](https://github.com/openai/plugins/blob/981b02c0c44058b595f3b4180002c3ae3c806d40/plugins/life-science-research/skills/uniprot-skill/scripts/rest_request.py)；[K-Dense database-lookup @ec59a29a](https://github.com/K-Dense-AI/scientific-agent-skills/blob/ec59a29a03d5c40f73ab40878df04860bc00e876/skills/database-lookup/SKILL.md)
- 官方文档：[Anthropic: Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)、[Anthropic: Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)、[Tool search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)、[Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview)、[OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling)、[MCP tools 规范 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)
- 论文：[ToolUniverse](https://arxiv.org/abs/2509.23426)、[Sui et al. Table Meets LLM](https://arxiv.org/html/2305.13062v5)、[TQA-Bench](https://arxiv.org/html/2411.19504v1)、[Notation Matters](https://arxiv.org/abs/2605.29676)、[Sclar et al.](https://arxiv.org/abs/2310.11324)、[RAG-MCP](https://arxiv.org/html/2505.03275)、[MCPVerse](https://arxiv.org/html/2508.16260v2)、[MCP-Zero](https://arxiv.org/abs/2506.01056)、[ToolRet](https://arxiv.org/html/2503.01763)
- 实践：[Speakeasy dynamic toolsets](https://www.speakeasy.com/blog/how-we-reduced-token-usage-by-100x-dynamic-toolsets-v2)
- 本机：`data/app.db` 的 `dr_events` 与 `queries`（只读打开）
- 用户领域知识：默认读法与核心节归属（决策 1）；「可以少给，不能改写」（11-10）

---

## 7. 实施结果（2026-11-23）

### 7.1 三步

| 步 | 提交 | 内容 | 核对 |
|---|---|---|---|
| 1 自包含 | `076d759b` | `Types/Database.ts` 每库一个 `DATABASE_SOURCES` 条目（显示名、点名正则、能力清单）；各 provider 导出自己的 `guide`，注册表带上；`database_guide` 由代码拼出；4 处按名字的参数判断换成按能力清单校验，报错写明改法 | 14 个库样例记录与改前逐字一致；说明 38 行内容相同，两行共享文本换了位置；6 种非法参数组合都被拦下，ChEMBL `resource=disease` 原来抛裸 ZodError，现在是正常的参数错误 |
| 2 报错入事件 | `6311782c` | `executeTool` 每次调用后发 `dr_agent_tool_result`（`ok` 或报错，含返回 `ERROR:` 的情形，截 500 字符；中止不记），前端不消费 | 直接调 `executeTool`：成功、抛错、角色无权三种都发了事件 |
| 3 格式化 | `2ce71db1`、`80955136` | `Lib/Evidence/DatabaseRecordText.ts` 共用渲染（缩进 `key: value`，叶子逐字、键名不改、短对象一行、同一列表形式一致）；UniProt、Drugs@FDA、PubChem、ChEMBL、Reactome、Open Targets 各写 `format` 与核心节；`section` 缺省时先给全部分节的目录（含字数），再给核心节 | 见 §7.2、§7.3 |
| 样例 | `79a83b06` | 各 provider 导出 `examples`，`yarn test:domain`（`scripts/domain-smoke.ts`）连上游跑 | 14 个库、20 条样例全部通过 |

### 7.2 体积与无损

叶子值检查：6 个库的样例里，原始 JSON 的每个非空叶子值都出现在渲染后的文本中，唯一例外是 UniProt 默认的位置修饰 `EXACT`（声明为隐含值）。

| 记录 | 改前 | 改后全文 | 核心节 |
|---|---|---|---|
| UniProt Q01650 | 165,202 | 76,147 | 7,974（总览、功能、定位与表达） |
| PubChem CID 56843331 | 100,046 | 43,496 | 12,119（身份、计算性质，短值在前） |
| Drugs@FDA NDA021436 | 39,909 | 29,242 | 3,119（申请、产品、原始批准） |
| Reactome R-HSA-381676 | 21,357 | 17,321 | 3,676 |
| ChEMBL target:CHEMBL1784 | 14,073 | 7,608 | 637 |

### 7.3 配对追问（同一份司美格鲁肽 DR，改前 `6311782c` 与改后，各在克隆库上跑）

输出与脚本：`docs/reports/assets/2026-11-23-domain-record-format-pairs/`。

| 题 | 改前 | 改后 | 事实核对（对原始记录） |
|---|---|---|---|
| GLP1R 的亚细胞定位、组织分布、功能（UniProt P43220） | 先读 index，再读 `comments` 并翻页，再读 keywords | 默认读一次，再读 other_annotations、keywords、features | 两边都正确指出该条目没有 TISSUE SPECIFICITY、转向 HPA；改后多给的拓扑与残基位置（信号肽 1–23、7 段跨膜、N63/N82/N115 糖基化、C341/R348、121/128、352–355）逐个对上 |
| 司美格鲁肽的分子式、分子量、XLogP、氢键供受体（PubChem） | 8 次读取，其中 6 页 cursor 翻原始 JSON | 默认读一次，再读 property_provenance | 两边数值都对；改前把「文献和说明书常写 4113.58」挂在 PubChem 记录的引用上，记录里没有这个数 |
| Ozempic 原始批准与疗效补充（Drugs@FDA） | 读 index、submissions、products、raw | 默认读一次，再读 supplements | 两边日期与类别都对；改后误称记录「只包含 15 条」申报（实为 16，原始批准在另一节），已在 `80955136` 把条数写进两节标题；改前对 s009 的事由下了比证据更强的归类，改后标为未核实 |

读法变化：改前 agent 要靠 index 和 cursor 才拿到内容，PubChem 那题翻了 6 页；改后 agent 读默认视图后按目录读具名节，三题都没有用 cursor。

### 7.4 偏离计划与未做

- `category`、`summary` 没有写：§4 的分层目录还没做，字段写了没有读者（「不写当前不需要的抽象」）。分层时再加。
- 核心节的取舍按第一页（默认 8,000 字符）定：UniProt 的动力学参数（BIOPHYSICOCHEMICAL PROPERTIES）单列一节不进核心；Drugs@FDA 的补充申请不进核心（大申请上 2.5 万字符）；目录放在核心节之前，第一页被截断时仍能看到有哪些节。
- PubChem 的长字符串（IUPAC 名、InChI、SMILES、指纹，单行超过 120 字符）另成一节 `names_and_notations`，司美格鲁肽的核心节从 12k 降到 600 字符（`11477312`，§7.5）。
- 渲染不做二次截断。其余 8 个库也已写了格式化（§7.6），`recordFromJson` 已删；只有 11-23 之前冻结的快照没有 `coreSections`，默认仍读 `all`。
- 没有跑 DR 配对（有花费，按计划交用户定）。

### 7.5 MCP 黑盒（Haiku，空文件夹，只用 `mcp__citemine__*`）

原始反馈：`docs/reports/assets/2026-11-23-domain-record-format-pairs/mcp-blackbox-1-stale-process.md`、`mcp-blackbox-2.md`。题目：GLP1R 定位与跨膜区段、LAT1 的 L-leucine Km（不在核心节）、司美格鲁肽 PubChem 性质、Ozempic 的批准与补充申请。

- **第一轮测的是旧进程。** 默认读取一直返回 `Section: all`。监听 `:3000` 的连接查明，所有请求来自 Claude App 13:38 启动的 MCP 进程（重建 `dist/` 之前）；新会话自己拉起的 MCP 进程没被用上。守护进程是新的，所以分节是新的，MCP 一侧的旧格式化丢了 `coreSections`。App 重启后重测。记进了记忆：改 MCP 一侧的代码后要重启 App 里的 MCP，开新会话不够。
- **第二轮（新进程）：** 默认读取返回 `Section: core`，目录与核心节如设计；4 题答案与原始记录一致。PubChem 一题只用默认读取；LAT1 的 Km 与 Ozempic 的疗效补充按目录读 `kinetics`、`supplements` 一次找到；GLP1R 的跨膜区段要读 `features`，agent 说是猜到的。
- **据反馈修了三处（`11477312`）：** UniProt `features` 的标题列出该条目有的特征类型（Transmembrane 等）；PubChem 长字符串另成一节，核心节回到一页内；PubChem 的 coverage 写明分子量与质量单位为 g/mol。
- **反馈里没改的：** 核心节超过一页时（UniProt Q01650 核心 8.8k）agent 没有跟 cursor，页尾已有 `complete: false` 与续读提示；Drugs@FDA 搜索结果的 description 把各产品的上市状态用斜杠连成一串，看不出对应哪个产品，这是改动前就有的写法，留待 Drugs@FDA 搜索结果改版时一起处理。

### 7.6 其余 8 个库（`810a0b9d`、`40e93af3`）

用户 11-23 要求其余 8 个库也做格式化，改完同样让 agent 自测。

| 库 | 做法 | 核心节 | 体积（样例） |
|---|---|---|---|
| CTIS | 所有 `*Translations` 字段连同路径挪到「译文」一节 | 状态与成员国、标题与编号、设计 / 目标 / 终点 / 人群 | 282k → 196k，核心 5.8k |
| EMA、EU Union | 按顶层键分节（`recordFromKeys`） | 总览；EU Union 另加适应症、持有人、ATC | 1.8k、4.0k |
| HPA | 136 个扁平字段按证据类型分组 | 身份、人体 RNA、蛋白与抗体、亚细胞定位 | 8.6k，核心 2.9k |
| jRCT | 抽取时记下每个字段所在的 h2 / h3 标题，按标题分组 | 登记信息、管理的事項、名称、目的及び内容、進捗状況（按最后一级标题匹配，两种 jRCT 都验证） | 11.9k，核心 6.6k |
| EUCTR | 协议表格按行输出、单元格以「 \| 」分隔（原来标签与值连在一起），嵌套表的行不重复；有结果页时 coverage 写明结果页 ID | 摘要与 A、E、P 节；结果页不设核心，整页读 | 协议 14k；结果 67k → 44k |
| GEO | SOFT 行原样保留，按属性分组；样本节标题带样本数 | 总览、摘要、设计 | 3.3k，核心 2.1k |
| PMDA | 审评 PDF 的文本块按页合并；落地页的 PDF 链接按表格行与列命名 | 前两页；落地页整页 | 57k |

冒烟检查改为多行值逐行核对，节 ID 与标题也算作读者看得到的内容；14 个库 23 条样例全部通过。

**MCP 黑盒（Haiku，8 题各对一个库）：** 原始反馈 `docs/reports/assets/2026-11-23-domain-record-format-pairs/mcp-blackbox-3-eight-sources.md`。8 题答案逐项对过原始记录，都对（EUCTR 结果的置信下限记录写 −16，agent 写 −16.0）。默认读取在 jRCT、EMA、EU Union、HPA、PMDA 五题够用；CTIS 的排除标准、GEO 的样本数、EUCTR 的结果按目录读具名节一次找到。据反馈修了四处（`40e93af3`）：

- jRCT 按登记号搜索返回无关试验（官方检索不匹配登记号）：登记号改为直接读出那条记录作为唯一结果；
- EUCTR 协议记录不指向结果页，agent 是从链接拼出 ID 的：coverage 写明「Posted results exist: read id …/results」；
- PMDA 落地页的 PDF 标题只有「表示1」：按表格行的产品名与所在列命名；
- GEO 样本节标题带样本数。

没改的：GEO 检索的相关性来自 NCBI Entrez，命中里有标题不含 SLC7A5 的数据集；cursor 按记录与节绑定，报错已写明改法。

