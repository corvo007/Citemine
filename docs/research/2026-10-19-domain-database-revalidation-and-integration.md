# 领域数据库复核与接入方案

日期：2026-10-19（JST）；项目：CiteMine；初轮调研基线：`codex/elasticsearch-experiment`，HEAD `0de981a345ce1fcf0714d534adaf60795cd3535e`。
更新：用户指出 jRCT 浏览器可访问后，已验证浏览器和直接 HTML 请求，并修正下文。FAERS 成分字段漏检已修复，新来源尚未加入 MCP/DR。后续变更与验收见 [skill/开源实现复核](2026-10-19-domain-query-skills-and-open-source-review.md)。本文初轮计数保留作修复前基线。

## 1. 决策摘要

现有的“论文检索 + 领域数据库按需查询 + DR 冻结证据快照”架构适合继续扩展。主要工作在实体消歧、数据语义、完整读取及引用追溯，无需更换 Elasticsearch/LanceDB 或批量向量化这些数据库。
本轮发现一个已复现的严重漏检：FAERS 查询 semaglutide 的 2024 年报告时，当前工具返回无匹配；官方 substance 字段在同一日期范围返回 14,310 条报告记录。ClinicalTrials.gov 与 FDA 标签还存在展示截断后缺少续读入口的问题。
建议先完成现有来源修复，再接 UniProt → HPA → PubChem → ChEMBL；Reactome、GEO、Open Targets 随后按问题启用。PMDA 对日本 BNCT 有直接价值，适合先做指定文档的证据读取；jRCT 已确认可用 HTML 路径，可与日本注册研究需求一起推进。
七个生物学/化学候选库均取得有效结构化响应；PMDA 下载到有效 PDF。jRCT 初轮请求优先接受 JSON 时返回 500；同 URL、同客户端改为 `Accept: text/html` 后返回 200 和正确内容。浏览器亦成功搜索并读取详情。这些结果验证了选定端点和样本，不代表全面覆盖、稳定性压测或已接入日常 DR。

## 2. 验证范围与证据

- 阅读现有 Provider、API、MCP、DR 工具、证据存储、引用组装及前端引用类型；对照 2026-03-30 调研和 2026-07-20 集成设计。
- 通过当前会话的 CiteMine MCP 实测试验搜索、试验详情、标签候选、指定标签及两种药物的 FAERS 查询。
- 用官方接口对照异常结果；新来源以 LAT1/SLC7A5、BPA 和 BNCT 为真实样本，继续读取实验/文献/样本元数据。
- 在独立 `CITEMINE_DATA_DIR` 中运行既有脚本：联网检查 37 项通过，离线 DR 集成检查 62 项通过。
- 没有重新运行付费 LLM 的完整 DR，也没有验收新源的 UI；因此不把接口可达和 fixture 通过解释为完整研究质量通过。
原始响应、请求元数据、MCP 输出和日志保存在[验证目录](/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/outputs/domain-db-audit-20261019)。各 `*.meta.json` 记录 URL、状态、时间、响应字节数；HTTP 200 还须核对正文/JSON 结构。本文延迟均为单次观测，不能用作性能排名。

## 3. 已接入来源：实际功能

| 来源 | 本轮真实结果 | 当前可用能力 | 尚存问题 |
|---|---|---|---|
| ClinicalTrials.gov | MCP 返回 5 条 BNCT 试验；NCT05737212 详情成功；带结果的 NCT01144338 经本地 API 返回 8 个结果指标 | 注册状态、设计、终点、部分结果与不良事件、关联论文 | 搜索不暴露总数/续页；详情有截断；归一化字段不是官方完整记录 |
| FDA SPL 标签 | semaglutide 识别后返回 5 个候选；指定 SPL setId 获取成功 | 成分身份、产品/途径/申请号、标签章节、版本与更新时间 | 候选上限 20 且无续页；章节每段最多 1,800 字符且无续读 |
| FAERS | metformin 2024：23,926 条记录；semaglutide 同窗返回无匹配 | 计数、严重/死亡报告、Top 反应、查询口径和警示 | semaglutide 已确认字段匹配漏检；缺少足够明确的覆盖状态 |
| RxNorm | semaglutide→1991302；metformin→6809；盐型/复方等既有联网检查通过 | FDA 查询前的身份归一化；复方限制；不静默接受未知药物的近似匹配 | 目前为内部组件；身份失败与 FDA 无匹配需在用户输出中明确区分 |

MCP 单次耗时：BNCT 搜索 5.243 秒、试验详情 0.644 秒、标签发现 12.093 秒、指定标签 0.428 秒、semaglutide FAERS 4.818 秒、metformin FAERS 3.910 秒。标签发现包含 RxNorm 与 FDA 多次调用；尚未分别测量冷/热缓存或并发容量。
现有设计中，独立 API/MCP 查询访问上游；DR 使用 run-scoped cache 和冻结快照。后者在恢复报告时复用已保存证据，避免同一报告前后引用不同版本。不能笼统说“领域数据库完全不保存”，也不能把这些记录计入论文数量。

## 4. 需要先修的缺口

### 4.1 FAERS：成分检索字段造成假阴性（P1，已修复；以下为诊断基线）

修复前 `OpenFda.ts:eventSearchField` 对 ingredient scope 使用 `patient.drug.openfda.generic_name.exact`。semaglutide 身份已正确解析，故本例根因不在 RxNorm，也不在日期格式。
固定 `receivedate:[20240101 TO 20241231]`，官方接口对照如下：

| 查询字段/值 | 结果 |
|---|---:|
| generic_name.exact = SEMAGLUTIDE（大小写均试） | HTTP 404，NOT_FOUND |
| substance_name.exact = SEMAGLUTIDE | 14,310 条报告记录 |
| brand_name.exact = OZEMPIC | 12,872 条报告记录 |
| medicinalproduct = SEMAGLUTIDE | 1,564 条报告记录 |

首条 substance 命中记录中，相应药物的 harmonized `generic_name` 为 `ORAL SEMAGLUTIDE`，`substance_name` 为 `SEMAGLUTIDE`，`brand_name` 为 `OZEMPIC`。原始字段事实已保存，不在本轮自行改写上游药品信息。当前通用名全词精确匹配漏掉了这类条目。
这些集合口径不同且可能重叠，不能相加；14,310 也不是经人工核实的病例数、药物致病数或发生率。原始报告还可含多种合并用药。官方说明：字段 harmonization 不覆盖所有记录，报告的药物与反应也不能据此建立因果关系。[openFDA 字段说明](https://open.fda.gov/apis/openfda-fields/)、[FAERS 数据说明](https://open.fda.gov/apis/drug/event/)
修复与待办：

1. **已完成：** 为成分身份建立 substance 查询策略，保留 IN/PIN、盐型及品牌/产品范围的分别处理；输出补充 harmonization 覆盖范围和 receivedate 说明。
2. **已完成：** 身份无法解析返回明确错误和纠正建议；有效聚合说明覆盖范围；已解析身份的空结果保留字段、日期、查询 URL 和访问日期，返回范围内零匹配快照。数据集更新时间缺失时保持未知，不伪造。
3. 原始 medicinalproduct 可作为明确标注的补充覆盖查询；不静默合并到主统计口径，不扩大成分匹配却继续使用原来的说明。
4. **已验证：** 现有缓存键已经含查询字段，切换字段会生成不同身份，无需为本次变更再加冗余版本字段；旧 generic_name 快照仍可恢复。未来改变同字段的查询语义时再增加策略版本。
5. **本轮回归：** 覆盖 semaglutide、metformin 盐型构建、品牌、复方拒绝、未来日期空快照、未知药名错误、聚合条件一致性与快照恢复。最终数量见配套报告。具体产品 scope 的新增真实样本仍列入后续完整验收。

### 4.2 ClinicalTrials.gov：检索范围与续读不足（P1/P2，已确认）

官方 BNCT 查询 `pageSize=1&countTotal=true` 返回 `totalCount=25` 和 `nextPageToken`。现有 Provider 虽解析这些字段，却只返回 studies 数组；工具不接受续页参数，默认 20、最大 50 条。25 是本次这一查询的命中数，不能等同于全球 BNCT 试验总数。
详情格式限制包括：摘要 700 字符、入排标准 900 字符、结果指标 8 项、每指标时点/子组 6 组、严重不良事件 10 行、论文链接 12 条、整体 7,900 字符。MCP 的 NCT05737212 输出已实际出现截断和省略提示；工具仅接受 NCT ID，无法按章节继续读回被截去的内容。
修复方案：搜索返回 `totalCount/nextCursor`；详情默认摘要，再按 `section + cursor` 读取结果、入排标准等。每页复制必要的组别、终点、时间窗和单位，保持可独立解读。截断发生在展示层，同时提供可恢复的证据指针。[官方 API](https://clinicaltrials.gov/data-api/api)
归一化阶段还筛掉了上游部分字段，例如逐项非严重事件；快照只能称为“已支持字段的冻结记录”。建议保留原始响应哈希及可回读原始对象，分层扩展类型化字段。
代码另有潜在语义错误：CI 展示硬编码为 95%，原始 schema 未保留置信水平。此次结果样本没有复现非 95% CI 的错误展示；后续应保留原始水平，缺失时不自行指定 95%。

### 4.3 FDA 标签：产品选择正确，但完整阅读不足（P2，已确认）

保留现在的多候选选择流程：同成分可能有不同途径、申请、厂商和版本，不能默认第一条。增加候选分页/筛选，并为单个长章节提供分页读取。本轮指定 `42bdd912-2393-44c4-b7e0-47672ca28991` 的 clinical_studies 已出现 omitted 提示。
SPL 描述的是所选产品标签。审批历史、审评理由、临床原始研究与该标签属于不同证据角色；不能将“已接入 openFDA”写成“所有 FDA 数据库都已接入”。Drugs@FDA 的独立接入不在本轮实测范围内。

## 5. 未接入来源：真实样本与接入价值

以下七库均为本轮直接请求获得有效结构化内容，尚未加入日常 MCP/DR。

| 数据库 | 实测样本/结果 | 对研究的新增价值 | 首版必须保留的语义 |
|---|---|---|---|
| UniProt | 人 LAT1 Q01650；按基因+物种检索确认；小鼠 Slc7a5 返回 Q9Z127 | 蛋白功能、转运、亚细胞定位、证据文献与跨库 ID | taxon、accession、isoform、reviewed 状态、注释证据码、版本 |
| HPA | ENSG00000103257 JSON；表达特异性、组织 RNA、定位与抗体可靠性 | 检查组织/细胞类型表达和定位线索 | 人体来源、RNA/蛋白分别记录、测量类型、组织/细胞系、可靠性 |
| PubChem | 4-borono-L-phenylalanine→CID 150315；属性和完整结构记录均成功 | 化学身份、结构、立体化学、跨库实体衔接 | CID/InChIKey、立体中心、同位素、盐/母体；属性出处 |
| ChEMBL | Q01650→CHEMBL4459；473 条 activity；继续读取 assay、molecule、document 成功 | 定量活性、实验条件、抑制剂/底物研究及原始论文 | assay ID、体系、物种、endpoint、关系符、单位、原始值/标准值 |
| Reactome | LAT1 映射 3 条人类通路；R-HSA-352230 详情成功 | 机制上下文、反应参与者、文献与假说线索 | stable ID + version、物种、反应层级、是否推断、引用 |
| GEO | BNCT 关键词命中 4 条记录；读取 3 个 GSE 元数据与一个 FTP 清单成功 | 发现可复用表达数据、样本分组和处理条件 | GSE/GSM、平台、模型、分组、处理/时间、样本数、文件与论文 |
| Open Targets | SLC7A5 返回 533 个疾病关联；进一步追溯一项关联的证据成功 | 靶点—疾病证据导航、分来源筛选和原文追溯 | Ensembl/EFO/MONDO、datasource、datatype、直接/间接关联、PMID、版本 |

### 5.1 以 LAT1 为例：可真正串联的查询链

UniProt 人 LAT1 记录给出 Ensembl Gene ID `ENSG00000103257.11`，可转换为 HPA/Open Targets 使用的无版本 ID，同时保留映射前的原值。ChEMBL 以 UniProt accession 映射到 `CHEMBL4459`；Reactome 使用同一蛋白 accession 找相关通路。这些 ID 映射本轮已经实际走通。
HPA 返回的定位包括 Vesicles、Plasma membrane、Cytosol，并提供 IHC/IF 可靠性字段。它可支持“该人类蛋白有哪些定位/表达线索”，不能直接证明 CT26 细胞或肿瘤中硼载体的具体位置。[HPA 数据访问](https://www.proteinatlas.org/about/download)、[LAT1 数据](https://www.proteinatlas.org/ENSG00000103257.json)
ChEMBL 抽到的活性包括 Km、Vmax 和 IC50，不能混合排序为“谁结合得最好”。一条 IC50=9,100 nM 的记录关联 assay `CHEMBL3811918`：HEK 细胞表达 human LAT1，读出为 3 分钟放射性 gabapentin 摄取的 cis-inhibition。原文 DOI 为 `10.1016/j.bmcl.2016.04.023`，PMID 27106710。数据库让我们定位实验，具体对 BPA 的推论仍需原文核对。[实验记录](https://www.ebi.ac.uk/chembl/api/data/assay/CHEMBL3811918.json)、[文献记录](https://www.ebi.ac.uk/chembl/api/data/document/CHEMBL3808321.json)
PubChem CID 150315 的结构信息用于核对 BPA 身份；该通用化合物记录不能单独证明实际药物的 ¹⁰B 富集比例、制剂组成或质量控制。[PubChem 结构记录](https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/150315/JSON)
GEO 命中的 GSE279293/GSE279292/GSE279291 分别涉及 U87-MG、SAS、HaCaT 的苯丙氨酸剥夺，每个元数据给出 4 个样本。它们不能被计为三个独立的 BNCT 照射研究；先核对样本设计和同一研究的系列关系。[GSE279293](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE279293)
Open Targets 对顶层疾病 MONDO_0002081 的证据下钻返回 `gwas_credible_sets / genetic_association` 和 PMID 36653562。这证明可追溯来源，同时说明宽泛关联分数不能直接转为“适合 BNCT 的靶点”结论。结果与 GraphQL 请求均已保存。[官方 GraphQL 说明](https://platform-docs.opentargets.org/data-access/graphql-api)

### 5.2 日本来源

**PMDA：有实际价值，适合先做定向文档接入。** 硼法仑/ステボロニン的审评入口 HTTP 200，链接的 PDF HTTP 200、960,764 字节、有效 `%PDF-1.7` 文件头。入口实际使用 UTF-16；不能只按 HTML 的 charset 字符串或 UTF-8 硬解码。此次验证到文件获取，未验收应用内 PDF 解析及逐页引用。[官方审评入口](https://www.pmda.go.jp/drugs/2020/P20200410001/navi.html)、[审评 PDF](https://www.pmda.go.jp/drugs/2020/P20200410001/370738000_5130108021353_A100_2.pdf)
首版按指定产品/官方链接收集审评报告、说明书等，保存产品标识、文档类型、日期、页码、原始 URL 与哈希；复用 PDF 提取能力，归类为监管文档，避免伪装成有 DOI 的论文。审批结论与原始临床数据保持明确关系。
**jRCT：浏览器和直接 HTML 获取已验证。** Edge 搜索 BNCT 返回 22 条注册记录，并打开 `jRCTs051220019`；研究涉及复发恶性胶质瘤 BNCT 后早期局部反应的 PET 探索。详情显示首次公开 2022-04-28、更新 2025-09-26、Phase 2、募集終了。
控制变量复测同一详情 URL：`Accept: application/json, text/html;q=0.9,*/*;q=0.8` 返回 500、96 字节 JSON 错误；改为 `Accept: text/html` 返回 200、129,863 字节有效 HTML。没有导出 Cookie。应使用 HTML 客户端及页面解析器，保留登记号、访问日期、版本和原始页面；浏览器作为页面变化排查手段。当前仅验证样本获取，搜索分页、字段解析及 DR 引用仍待实现。[实测详情](https://jrct.mhlw.go.jp/latest-detail/jRCTs051220019)
本轮未确认稳定公开 API。jRCT 首页的官方搜索索引提示大量程序化收集的限制；相关 rctportal 的条款明确限制自动巡回、要求全面收集前申请许可。两站条款不能互相替代，接入前需分别核实。[jRCT 首页](https://jrct.mhlw.go.jp/)、[rctportal 使用条款](https://rctportal.mhlw.go.jp/agreement)

## 6. 接口、配额和使用条件

| 来源 | 建议访问方式 | 已核查条件 / 实现注意 |
|---|---|---|
| ClinicalTrials.gov | REST v2 搜索+详情 | 无凭证样本已成功；实现分页、超时、退避和取消；不沿用旧调研“无限制”的表述 |
| openFDA | label/event REST | 无 key 的调用本轮成功；官方额度为 240 次/分钟、1,000 次/天；有 key 为 240 次/分钟、120,000 次/天；多次聚合共用额度 |
| RxNav | REST 身份解析 | 官方条款默认 20 次/秒；带 UTS key 可提高至 100 次/秒；特殊专有来源另有使用要求 |
| UniProt | REST search、entry、已有交叉引用 | CC BY 4.0；首版按需查实体，保留上游分页和重试信息 |
| HPA | 单基因 JSON/XML + 官方下载文件 | CC BY 4.0，含第三方约束；注明具体条目/数据 URL 和版本；详情缺字段再按需读数据文件 |
| PubChem | PUG REST；注释按需 PUG View | 不超过 5 次/秒；PUG REST 与 PUG View 数据职责不同；注释来源/许可按贡献者记录 |
| ChEMBL | REST target/activity/assay/molecule/document | 支持分页；CC BY-SA 3.0；具体版本和来源保留，不将旧调研的“约1次/秒”当成当前官方硬限制 |
| Reactome | Content Service | 数据 CC0，插图 CC BY 4.0；程序代码许可另列，避免把图许可当数据许可 |
| GEO | ESearch → ESummary → GEO/FTP 文件 | 与 PubMed 共用 NCBI 限速：通常无 key 3 次/秒、有 key 10 次/秒；搜索/文件获取应分开 |
| Open Targets | GraphQL 单实体/关联；大规模用官方文件 | 数据 CC0；第三方来源条件仍需保留；GraphQL HTTP 200 时也必须检查 errors |
| PMDA / jRCT | 官方页面、PDF、受支持导出 | jRCT 使用 Accept: text/html；不视作统一开放 REST API；下载成功不代表全文再分发权已验证；避免未经许可的全站采集 |

配额与使用条件依据：[openFDA](https://open.fda.gov/apis/authentication/)、[RxNav 条款](https://lhncbc.nlm.nih.gov/RxNav/TermsofService.html)、[UniProt](https://www.uniprot.org/api-documentation/support-data)、[HPA](https://www.proteinatlas.org/about/licence)、[PubChem](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest)、[PubChem 数据来源](https://pubchem.ncbi.nlm.nih.gov/sources/)、[ChEMBL API](https://chembl.gitbook.io/chembl-interface-documentation/web-services/chembl-data-web-services)、[ChEMBL](https://www.ebi.ac.uk/chembldb/)、[Reactome](https://reactome.org/license)、[GEO](https://www.ncbi.nlm.nih.gov/geo/info/geo_paccess.html)、[NCBI](https://eutilities.github.io/site/API_Key/usageandkey/)、[Open Targets](https://platform-docs.opentargets.org/licence)。
未做配额边界压力测试；数值为官方文档值。实现时按主机共享限速队列，遵循 Retry-After，失败结果不长期缓存为零结果。研究脚本使用 Python 仅为本轮外部验证；产品接入沿用 TypeScript/Node.js。

## 7. 接入后的架构与具体契约

沿用现有数据角色，按研究问题路由来源：
```text
用户问题 / DR 子问题
  ├─ 论文：搜索 → 获取全文 → 正文入库 → ES/向量检索
  └─ 领域来源：实体消歧 → 按需查官方接口 → 类型化证据快照
       ├─ UniProt / HPA：蛋白、表达与定位
       ├─ PubChem / ChEMBL：化学身份、活性与实验
       ├─ Reactome / GEO / Open Targets：通路、数据集、关联
       └─ CT.gov / FDA / PMDA：临床与监管
                   ↓
       DR 共享证据存储 → 按章节/游标回读
                   ↓
       Evaluator / Writer / Reviewer → 带原文或原记录引用的报告
```
证据快照共用元数据：`source, entityId, entityNamespace, organism, sourceVersion, accessedAt, sourceUrl, query, schemaVersion, contentHash, upstreamReferences`；具体 payload 仍使用按类型区分的 Zod schema。不同源不强行塞入一套“药物/论文”字段。
主键建议：UniProt accession+isoform+taxon+版本；HPA Ensembl+atlas版本+数据分支；PubChem CID+结构/记录哈希；ChEMBL activity/assay/document ID+release；Reactome stable ID+version+species；GEO accession+更新时间；Open Targets entity pair+datasource/evidence ID+release。来源不提供版本时标为未知，并保存访问时间和哈希，不伪造版本号。
每次 DR 冻结证据，后续来源更新不覆盖旧报告。跨运行可复用有限期缓存；缓存键覆盖筛选、物种、版本、页码和统计口径。大原始响应保留一次，以哈希引用；报告携带引用过的类型化证据和必要原始出处，避免把巨大 JSON 每次塞给 LLM。

### 7.1 分阶段工具接口（拟议）

| 阶段 | 工具能力/建议参数 | 输出契约 |
|---|---|---|
| 现有修复 | search_clinical_trials 增加 cursor/count；get_trial_details 增加 section/cursor；get_drug_label 增加候选与章节分页 | items、total、nextCursor、sourceVersion、查询口径、是否完整 |
| UniProt | search_proteins(query,taxonId,reviewed,cursor)；get_protein(accession,section,cursor) | 候选消歧；蛋白注释与证据文献 |
| HPA | get_expression_profile(ensemblId,dataset,tissue/cellType,cursor) | 数据分支限定、单位、来源与可靠性；字段缺失明确返回 |
| PubChem | resolve_compound(name/identifier)；get_compound(cid,section) | 多候选；立体/同位素敏感的化学身份和出处 |
| ChEMBL | search_bioactivities(targetId,moleculeId,endpoint,assayContext,cursor)；get_bioassay(assayId) | 每条活性保留条件；可继续读取 assay、molecule 和文献 |
| 第二阶段 | get_pathway_context；search_datasets/get_dataset；get_target_associations/get_association_evidence | 分页、实体 ID、原始证据下钻和版本 |
| 日本来源 | read_regulatory_document(documentId,pageRange)；受支持的注册记录导入 | 文档/注册类型、页码、登记号、版本、来源链接 |

这些是分批实现的功能契约，具体工具命名按现有命名规范落地；不会在每次 DR 中强制调用全部数据库。研究药物安全性时启用 FDA/临床来源；研究转运机制时优先蛋白/活性来源；没有相应科学问题时不调用。
实体自动解析遇到物种、多产品、多异构体或同义名歧义时返回候选；实体确定后才跨库查询。RxNorm 继续服务临床药品名称，不能把它当作所有科研化合物和蛋白的统一主键。
证据原文附带来源角色：实验测定、人工整理、计算推断、表达关联、临床注册、监管结论分别记录。数据库与其上游论文归入同一证据链；同一篇论文被 ChEMBL、UniProt、Open Targets 收录不会变成三次独立验证。

### 7.2 代码改动面

| 层 | 现有位置 | 接入工作 |
|---|---|---|
| 类型边界 | src/Types/Domain.ts、DeepResearch.ts | 新源 Zod schema、证据类型、分页、错误状态 |
| 外部客户端 | src/Providers/Domain/ | 各源薄客户端；身份映射、限速、取消、退避、原始出处 |
| 公共入口 | src/Routes/Domain.ts、src/MCP.ts | 同一业务服务的 API/MCP 契约，避免两套语义 |
| DR 工具 | src/Services/Query/DeepResearch/Tools.ts | 按问题/角色启用，完整回读入口与资源上限 |
| 快照/恢复 | src/Services/Query/DeepResearch/DomainEvidenceStore.ts | typed snapshot、版本、去重、缓存、恢复一致性 |
| 引用组装 | CitationRepair.ts 及 Writer/报告引用相关消费者 | canonical ID、短标签、参考文献和原始来源关联 |
| 前端 | src/pages/DrPage.tsx 及引用卡片消费者 | 区分证据类型；展示访问时间、版本、查询口径和细节入口 |

复用现有组件即可启动首个来源；等第二个来源确实复用同段逻辑时再提取共享函数。不先建设通用插件框架、全量 ETL 或独立知识图谱服务。需要检索的长监管文档可复用提取/分块模块，同时保持监管文档身份及页码。
实现前应全局搜索现有三类领域引用的所有分支，包含断线恢复、查询结果持久化和前端卡片。只添加 Provider 会留下“能查但无法引用/恢复”的半成品。

## 8. 优先级、工作量与验收

以下是基于当前代码改动面的工程估算，单位为单开发者人日，含 API/MCP/DR/引用集成与真实验证；不是测得工时，也不是日历交付承诺。不包括 RNA-seq 等原始数据分析、全库镜像或新增付费商业数据库授权。

| 批次 | 内容 | 估算 | 结束条件 |
|---|---|---:|---|
| P0 | FAERS 查询修复；CT.gov 与标签分页/续读；证据状态完善 | 3–5 | 假阴性案例修复，旧口径可追溯，省略内容可读回 |
| P1a | UniProt 首个完整新源 | 2–3 | 身份→详情→DR引用→恢复→MCP 全链路通过 |
| P1b | HPA + PubChem | 3–5 | RNA/蛋白与化学身份边界通过，存在/缺失/歧义均明确 |
| P1c | ChEMBL 活性+实验+原文关联 | 3–5 | 相同终点/体系可筛选，混合测量不被错误排序 |
| P2 | Reactome + GEO 元数据/清单 + Open Targets 证据下钻 | 6–10 | 可读回原始证据，避免跨物种、父级关联和重复研究混计 |
| 专项 | PMDA 指定文档索引与页码引用 | 2–4 | 真实审评 PDF 提取与引用验收 |
| 日本来源 | jRCT HTML 搜索/详情解析、注册快照与引用 | 待按页面字段细化 | 可访问路径已验证；需验证分页、字段完整性、版本变化及受支持使用范围 |

现有修复加前四个新库约 11–18 人日；其余可按实际问题逐项追加。自动化编码可缩短编辑时间，语义验证和外部接口的不确定性仍需留量。若先只做 UniProt 的完整纵向验证，投入约 2–3 人日，能尽早确认整个扩展路径。
运行成本以按需 HTTP 和小快照为主，首版无需自建模型、下载全库或重建论文向量。实际付费 LLM 成本取决于 DR 回合数及给模型的证据量，本轮未测量；采用摘要+续读的目的包括控制这部分成本。

### 8.1 必须通过的真实场景

1. **FDA 回归：** semaglutide 2024、metformin 盐型、明确品牌/产品、复方拒绝、无效日期及未来无匹配；保存最终查询字符串，复核总数与各分项。
2. **临床完整性：** BNCT 搜索遍历当前查询所有页且按 NCT 去重；长入排标准和多时点终点能按页读回；缺失/不同 CI 水平不自动写 95%。
3. **标签完整性：** 同成分多途径保留候选；选定 setId 后章节全文可读回；旧报告恢复不替换为新版本。
4. **机制问题：** 以 LAT1/BPA 完成蛋白→人体表达→化合物→生物活性→原始论文链；另用一个无关实体作对照，避免为 LAT1 写特例。
5. **身份边界：** 人 SLC7A5 与鼠 Slc7a5 保持独立；HPA 缺少对应小鼠实验时明确缺失；BPA 异构体/同位素不自动合并。
6. **证据语义：** Km/Vmax/IC50、RNA/蛋白、关联/因果、注册/发表结果各自保持标签；数据库与同一 PMID 不增加独立研究数。
7. **故障与恢复：** GraphQL errors、HTTP 429、超时、取消、缺失记录、分页中断、连接恢复；不把失败转为“无证据”，也不使其他来源失效。
8. **完整研究验收：** 固定实际研究问题，比较论文-only 与论文+领域源的可追溯事实、遗漏、误用、重复证据和总耗时/成本；先人工核对关键结论，再评价是否改善 DR。

FAERS 修复后已按仓库规则启动独立 MCP 黑盒验收，结果记录在配套复核文档。新源只有通过真实 MCP/DR 引用与恢复验证后才称为“接入完成”。

## 9. 复现与资料索引

本轮现有脚本结果：

| 脚本 | 方式 | 结果 | 证据文件 |
|---|---|---:|---|
| scripts/test-clinicaltrials.ts | 真实联网 Provider | 17/17 | ct-live.log |
| scripts/test-openfda.ts | 真实联网 Provider | 20/20 | openfda-live.log |
| scripts/test-dr-clinical-trials.ts | 隔离数据目录、fixture | 27/27 | dr-ct-fixture.log |
| scripts/test-dr-fda.ts | 隔离数据目录、fixture | 35/35 | dr-fda-fixture.log |

脚本全部通过仍不足以排除新问题：既有 FAERS 用例未覆盖 semaglutide 字段差异；fixture 验证的是流程/引用/恢复，不验证上游实际内容完整性。本文把这次真实对照结果作为扩充验收用例的依据。
复现命令模板（使用新的独立目录，避免污染用户数据）：
```sh
CITEMINE_DATA_DIR=/absolute/path/to/isolated-audit \
  /Users/oscarlong/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node \
  --import tsx scripts/test-openfda.ts
```
在项目根目录运行；其余脚本替换文件名。外部 API 数据会更新，历史计数仅对应本轮快照。
关键证据文件索引：

- `mcp-ct_bnct.json / mcp-ct_detail.json`：日常 MCP 的试验查询与截断展示。
- `mcp-fda_labels.json / mcp-label_detail.json`：候选消歧、选定标签和章节省略。
- `mcp-faers.json / mcp-faers_control.json`：semaglutide 无匹配及 metformin 阳性对照。
- `faers_generic_upper.body / faers_substance.body / faers_brand.body / faers_raw_name.body`：同窗口不同检索字段的上游对照。
- `ct_raw_pagination.body / ct_raw_results.body / api_ct_results.body`：官方分页、原始记录和本地归一化记录。
- `uniprot_*.body / hpa_lat1.body / pubchem_*.body / chembl_*.body`：身份、表达、结构、测定与文献记录。
- `reactome_*.body / geo_*.body / opentargets_*.body`：通路、研究数据集、关联及来源下钻。
- `pmda_borofalan.body / pmda_borofalan.decoded.html / pmda_review_pdf.body`：原始 UTF-16 页面、解码副本及 PDF。
- `jrct_*.meta.json`：初轮优先 JSON 请求的失败状态；新的 `../domain-db-ecosystem-20261019/jrct_*accept.*` 证明 HTML 获取可用。
- `probe.py / probe_followup.py`：首轮和追查请求；附加请求均有独立元数据，Open Targets 下钻另存 GraphQL 请求 JSON。

旧文档差异：2026-03-30 调研提出通用 NormalizedDoc/works 方向，而当前代码已实现按类型冻结的 DR 证据；本方案以当前实现为准。旧文档中的配额、许可与日本来源优先级不应直接沿用，本文仅对列明来源提供本轮核查结论。EMA、KEGG、DrugBank、WHO ICTRP、EPO 等旧清单中的其他项目未在本轮做接口验收。
本次交付是可复核的现状审计与实施方案。下一阶段应从 P0 修复和 UniProt 完整链路开始，逐源验收后再扩展。
