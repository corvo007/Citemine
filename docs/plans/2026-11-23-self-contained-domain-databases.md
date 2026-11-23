# 领域数据库自包含与记录格式化 — 计划

**日期：** 2026-11-23
**状态：** 未启动。只读代码与实测，没有改代码
**决定（用户 11-23）：** 领域数据库也按 11-21 的做法自包含；每个库自带记录格式化，与自包含一起做。
**相关：** `docs/plans/2026-11-21-self-contained-providers.md`（11-21 自包含，没有覆盖领域库）；`docs/plans/2026-07-20-domain-database-integration-design.md`、`2026-10-19-domain-expansion-implementation.md`（领域库接入）；`docs/research/2026-10-19-official-bioscience-plugin-review.md`（「完整快照、无损续读」原则的来源）。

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

| 记录 | 分节数 | 总字符 | 最大的几节 |
|---|---|---|---|
| UniProt Q01650 | 17 | 165,202 | `uniProtKBCrossReferences` 50,266、`comments` 42,206、`features` 36,203、`references` 31,055 |
| Drugs@FDA NDA021436 | 5 | 39,909 | `submissions` 36,577 |
| Reactome R-HSA-352230 | 24 | 30,481 | `hasEvent` 19,726、`orthologousEvent` 7,444 |
| ChEMBL target:CHEMBL4459 | 8 | 14,973 | |
| PubChem CID 2244 | 1 | 11,456 | |

UniProt 读起来的问题：
- 节名是 JSON 键（`uniProtKBCrossReferences`、`entryAudit`），看不出哪节是核心内容；
- `comments` 里的功能描述前面先是 40 个 `{"evidenceCode", "source", "id"}` 对象，每个 5 行；
- 顺序按上游 JSON：`entryType`、`annotationScore` 在前，交叉引用占最大的一节，`all` 按 16k 一页要翻十来页。

根因：10-19 定的原则是「完整快照、无损续读」，对照的是 OpenAI 辅助函数把字符串截到 240 字符。原则针对的是截断，实现时变成了不处理。CT.gov / openFDA 先做的格式化（默认有边界的摘要，`section=all/raw` 无损）没有被后来的 11 个库沿用；扩展源也从未跑过 LLM DR 测试，读起来是否顺手没人验证过。

### 1.3 规模到 100 个库时

库都走同一对工具，工具数量不随库数增长；DR 的工具描述只放 `DATABASE_PRINCIPLES`（约 2,100 字符），各库细节在模型调 `database_guide` 时整份返回。14 个库的 `DATABASE_SOURCE_GUIDE` 约 8,250 字符，每库约 450 字符，100 个库会到 4–6 万字符。现在不用分层（§4）。

## 2. How

### 2.1 一个库的完整描述

与 11-21 的分法一致：纯数据的描述放 `Types/`（核心、前端、持久化快照都要读，依赖方向不允许它们 import Providers），行为放 provider 文件，注册表一行把两者接上。

`src/Types/Database.ts`，每个库一个条目：
- `name`（enum 成员，持久化的快照与检查点用它解析，保持封闭的静态列表）
- `displayName`（现 `DATABASE_SOURCE_NAMES`，引用列表、证据卡片、追问、DR 硬检查都在用）
- `mentionPattern`（现 `RequestedDomainEvidence.ts` 里的正则）
- `category`、`summary`（一句话；给 §4 的分层目录预留，这次就写上，因为写说明时顺手）
- 它支持的共享可选参数：`taxonId` 是否支持、`resource` 的取值、是否有 `dataCursor`。核心按声明统一校验，去掉 `Databases.ts` 的 4 处按名字判断。

provider 文件（`src/Providers/Domain/<名字>.ts`）导出：
- `search`、`read`
- `guide`：现 `DATABASE_SOURCE_GUIDE` 里属于它的那一段
- `format(raw) → sections`：§2.2

`database_guide` 的文本由代码拼：各库的 `guide` 按注册顺序排，加上共享的「RELATED TOOLS」「SUGGESTED QUERY ORDER」「READING RECORDS」。跨库的建议查询顺序不属于任何一个库，留在共享文本里。

改完加一个库碰 3 处：实现文件、`Types/Database.ts` 一个条目、注册表一行。

**不在这次做：** 新库独有的参数（例如社科库的国家、年份、指标）。两种做法：往共享 schema 加字段；或共享 schema 只留 `source`、`query`、分页，加一个 `params` 对象由该库自己的 Zod schema 校验、非法时报错说明怎么填（代价是模型调用前看不到参数约束，只能读说明）。等第一个真有独有参数的库出现时再定，不为假设的库预留。现有的 `taxonId` / `resource` / `dataCursor` 不搬，工具接口不变。

### 2.2 记录格式化

输出契约不变：仍是 `DatabaseRecord.sections`，证据存储、引用编号、DR 交接、section 分页与 cursor、前端 `DatabaseRecordView` 都不改。

各库的 `format` 只改写和重排，不删内容（教训 #81；CLAUDE.md「给 LLM 的内容不 `.slice()`」）：
- 按含义分节、用可读节名（UniProt：功能 / 亚细胞定位 / 疾病与变异 / 结构域与位点 / 序列 / 文献 / 交叉引用）；
- 紧凑渲染重复结构（证据写成句后的 `[PubMed 10049700, ECO:0000269]`，表格型列表一行一条）；
- 核心节在前，交叉引用这类大块在后；
- `raw` 照旧保存完整原始 JSON，`section=raw` 可核对。

没写 `format` 的库继续用 `recordFromJson` 兜底。

默认读什么（`section` 缺省时给 `all` 还是有边界的摘要 + 目录，沿用 CT.gov 的做法），读了配对输出再定；这会改工具语义，要连同 MCP 黑盒一起验。

旧快照：DR 报告和追问里冻结的记录保存的是当时的 `sections`，恢复时照旧，不回填（存量回填已放弃）。

### 2.3 顺序

1. 自包含（§2.1）：搬描述、拼 guide、按声明校验参数。纯搬迁，不改模型看到的内容。
2. 格式化（§2.2）按记录体量与使用频率先做：UniProt、Drugs@FDA、Reactome、Open Targets、ChEMBL；其余读过真实记录再决定要不要写 `format`。

两步分开提交：第 1 步应当是零行为变化，便于和第 2 步的效果分开看。

## 3. 验证

**第 1 步（零行为变化）：**
- `yarn typecheck`、相关文件 eslint、`yarn build`；
- 拼出的 `DATABASE_GUIDE` 与改前逐字比对，除顺序外一致；
- 14 个库各跑一次 search / read，改前改后的记录逐字一致；4 种按名字拦截的非法参数组合，改前改后报同样的错。

**第 2 步（改了给回答模型的材料）：**
- 代码检查：raw 里每个标量叶子值都出现在格式化后的 sections 文本里（无损的客观指标，事先定线：100%，例外逐条列出并说明）；
- 按 #86 读配对输出：追问接了领域工具（3a），比 DR 便宜。准备几道题，至少一个蛋白靶点（UniProt → Reactome / ChEMBL）、一个药的审批历史（Drugs@FDA），改前改后同题各跑，逐条核对引用的事实是否对得上原记录；
- MCP 黑盒：在不含 CiteMine 代码的项目里用较弱模型做一次真实的数据库查证任务，看它是否能顺利找到并读对节；
- 是否另跑 DR 配对（每轮有花费）交用户定。

## 4. 不做 / 以后再说

- `database_guide` 两层化（无参时返回按 `category` 分组、每库一行 `summary` 的目录，带 `sources` / `category` 时返回完整说明）：整份说明超过约 2 万字符，或读到模型选错库的输出时再做。到几百上千个库、目录也放不下时才需要按问题检索库描述，那一步用 embedding / reranker（原则 #11）。
- 社科等非生医数据库：产品定位是药学 / 生医，共享原则（物种、组织、化合物形态、适应症、辖区）也按生医写。要不要扩，先过原则 #0，不在本计划内。「拿数据集做分析」超出「读一条记录」的契约，也不在本计划内。

## 5. 下一步

未排期。启动时从 §2.3 第 1 步开始。
