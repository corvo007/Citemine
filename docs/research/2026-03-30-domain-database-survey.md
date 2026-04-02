# 领域数据库接入调研报告

> Date: 2026-03-30
> Purpose: 调研可接入 CiteMine 的领域数据库，评估 API 可用性、数据价值、接入难度
> Context: DR 报告需要论文之外的结构化领域数据（监管、临床试验、药物信息）做交叉验证

## 战略定位

**核心决策：深耕药学领域数据库，框架开放给社区扩展其他领域。**

- 药学/生物医学数据库由我们亲自接入（有领域知识判断数据质量）
- Provider 接口开放，社区可实现金融、法律、材料科学等领域的 Provider
- DR 先验证价值 → 成熟后下放到快速搜索

**与学术论文的关系：互补，不替代。**
- 论文 = 学术证据（meta-analysis 结论、机制研究）
- 监管数据 = 审批决策（FDA 审批理由、EMA 风险评估）
- 临床试验 = 原始数据（试验设计、主要终点、结果）
- 药物数据库 = 结构化知识（DDI、靶点、通路、不良反应）

---

## 总览矩阵

### Tier 1：API 成熟 + 免费 + 高价值（优先接入）

| 数据源 | API | 认证 | 限速 | 数据类型 | 药学价值 |
|--------|-----|------|------|---------|---------|
| **ClinicalTrials.gov** | REST v2 | 无 | 无硬限制 | 临床试验注册 + 结果 | **核心** |
| **openFDA** | REST | API key（免费） | 240 req/min | 不良反应/药品标签/审批 | **核心** |
| **PubChem** | PUG REST | 无 | 5 req/s | 化合物/生物活性 | **核心** |
| **ChEMBL** | REST | 无 | ~1 req/s | 生物活性/化合物/靶点 | **核心** |
| **EMA** | JSON 静态文件 + FHIR ePI | 无 | 无 | 药品审批/EPAR 元数据/ePI | **高** |
| **Health Canada** | REST（11 端点） | 无 | 无 | 药品审批/成分/分类 | **中** |
| **MeSH** | REST + SPARQL | 无 | 无 | 医学主题词层级 | **高**（查询扩展） |
| **RxNorm/RxNav** | REST（35+ 函数） | 无 | 无 | 药物名称标准化 | **高**（跨库关联） |

### Tier 2：有 API 但有限制

| 数据源 | API | 限制 | 数据类型 | 药学价值 |
|--------|-----|------|---------|---------|
| **DrugBank** | REST（Commercial/Discovery） | 学术 XML 免费，API 需商业授权 | DDI/靶点/通路/药理学 | **核心** |
| **UniProt** | REST | 免费，大流量 | 蛋白质/药物靶点 | **高** |
| **KEGG** | REST | 学术个人免费，商业付费 | 通路/药物互作 | **高** |
| **WHO ICTRP** | 无 API，CSV 月度下载 | 需 OneDrive 登录下载 | 全球临床试验聚合 | **高** |
| **TGA（澳洲）** | 非官方 JSON | 无文档，可能变更 | ARTG 药品注册 | **低** |
| **EPO OPS（专利）** | REST（OAuth 2.0） | 免费 4GB/week | 欧洲药物专利 | **中** |

### Tier 3：无 API，需爬取

| 数据源 | 访问方式 | 难度 | 数据类型 | 药学价值 |
|--------|---------|------|---------|---------|
| **NMPA/CDE（中国）** | 爬虫（HTTP 412 反爬） | **高** | 药品审批/临床试验审批 | **高**（中国市场） |
| **ChiCTR（中国临床试验）** | Web 搜索，无批量导出 | **中** | 中国临床试验注册 | **高** |
| **EUCTR/CTIS（欧盟）** | CTIS 有内部 JSON API | **中** | 欧盟临床试验 | **中** |
| **PMDA（日本）** | HTML 表格 + PDF | **中** | 药品审批/审评报告 | **低** |
| **Cochrane Library** | 无 API，摘要可通过 PubMed | **高** | 系统综述（金标准） | **高** |

---

## 详细调研

### 1. ClinicalTrials.gov（美国临床试验注册库）

**URL:** `https://clinicaltrials.gov/api/v2/`
**覆盖:** 500,000+ 临床试验，包含 220+ 国家的数据

#### API v2 端点

| 端点 | 功能 | 方法 |
|------|------|------|
| `/studies` | 搜索试验 | GET |
| `/studies/{nctId}` | 获取单个试验详情 | GET |
| `/stats/size` | 获取匹配试验数量 | GET |
| `/stats/fieldValues` | 获取字段可选值 | GET |
| `/version` | API 版本信息 | GET |

#### 搜索语法

```
# 基础搜索
GET /api/v2/studies?query.cond=diabetes&query.intr=metformin&pageSize=20

# 高级 AREA 语法
filter.advanced=AREA[Phase](PHASE3) AND AREA[OverallStatus](COMPLETED)
filter.advanced=AREA[ResultsFirstPostDate]RANGE[01/01/2020, MAX]
filter.advanced=AREA[Condition]COVERAGE[FullMatch](breast cancer)

# 字段选择
fields=NCTId,BriefTitle,Condition,InterventionName,Phase,OverallStatus,StartDate,PrimaryCompletionDate,EnrollmentCount,ResultsFirstPostDate

# 排序
sort=LastUpdatePostDate:desc
```

#### 关键能力
- **试验结果数据**：已完成试验可获取主要终点结果、统计分析、不良事件
- **结构化字段**：条件（MeSH）、干预措施、入排标准、赞助商、研究者、站点
- **无需认证**，无硬性限速（但建议合理使用）
- **JSON 响应**，分页支持（pageSize max 1000，nextPageToken）

#### 接入价值
- 用户搜"某药物安全性" → 直接拉该药的所有 Phase 3 试验结果
- 与 PubMed 论文交叉：论文引用 NCT 编号 → 直接关联试验数据
- 试验注册信息与发表论文的时间线对比（注册偏倚检测）

---

### 2. openFDA（美国食品药品监督管理局）

**URL:** `https://api.fda.gov/`
**认证:** 免费 API key（open.fda.gov 申请），无 key 也可用（限速更低）

#### 核心端点

| 端点 | 数据来源 | 记录数 |
|------|---------|--------|
| `/drug/event.json` | FAERS 不良反应报告 | 数百万条 |
| `/drug/label.json` | SPL 药品标签（全文） | ~14 万条 |
| `/drug/drugsfda.json` | Drugs@FDA 审批历史 | 自 1939 年起 |
| `/drug/ndc.json` | 国家药品编码目录 | — |
| `/drug/enforcement.json` | 召回/执法报告 | — |
| `/drug/drugshortages.json` | 药品短缺 | — |
| `/device/event.json` | MAUDE 医疗器械不良事件 | — |
| `/device/510k.json` | 510(k) 上市前通知 | — |
| `/device/pma.json` | PMA 上市前审批 | — |

#### 查询语法

```
# 搜索药品标签
GET /drug/label.json?search=openfda.brand_name:"aspirin"&limit=10

# 布尔运算
search=openfda.generic_name:"metformin"+AND+effective_time:[20200101+TO+20261231]

# 聚合计数
count=patient.reaction.reactionmeddrapt.exact

# 分页
limit=1000 (max), skip=25000 (max)
```

#### 药品标签全文（关键发现）

`/drug/label.json` 返回**完整药品标签**的结构化 JSON，字段包括：
- `indications_and_usage` — 适应症
- `dosage_and_administration` — 用法用量
- `contraindications` — 禁忌
- `warnings_and_cautions` / `boxed_warning` — 警告/黑框警告
- `adverse_reactions` — 不良反应（实测 Abilify 返回 31,505 字符）
- `drug_interactions` — 药物相互作用
- `clinical_pharmacology` / `mechanism_of_action` — 临床药理/作用机制
- `pharmacokinetics` / `pharmacodynamics` — 药代/药效动力学
- `clinical_studies` — 临床研究（实测 26,200 字符）
- `pregnancy` / `pediatric_use` / `geriatric_use` — 特殊人群

**交叉标识符**（`openfda` 子对象）：brand_name, generic_name, rxcui, spl_set_id, unii, pharm_class, ndc

#### FDA 审批文档（Drugs@FDA）

`/drug/drugsfda.json` 的 `submissions[].application_docs[]` 包含审评文档 PDF 的 URL：
- Review（综合审评报告）
- Summary Review（总审评摘要）
- Label（批准标签）
- Letter（审批函/行动函）
- Medication Guide（患者用药指南）
- 儿科审评文件（Medical/Statistical/Clinical Pharmacology Review）

**URL 模式：** `https://www.accessdata.fda.gov/drugsatfda_docs/nda/{YEAR}/{NDA}...pdf`
**覆盖：** 1998 年后的审批文档多数可用，之前需 FOIA 申请。

#### 批量下载

所有数据集均有分片 JSON ZIP 下载：`https://download.open.fda.gov/{category}/{endpoint}/`

---

### 3. DailyMed（NLM 药品标签库）

**URL:** `https://dailymed.nlm.nih.gov/dailymed/services/v2/`
**认证:** 无 | **限速:** 无文档限制

#### 端点

| 端点 | 功能 |
|------|------|
| `/spls.json` | 搜索所有 SPL（分页，可过滤） |
| `/spls/{SETID}.xml` | **完整 SPL XML**（HL7 v3 格式，全部标签内容） |
| `/spls/{SETID}/history.json` | 版本历史 |
| `/spls/{SETID}/media.json` | 关联媒体（图片等） |
| `/drugnames.json` | 所有药品名称 |
| `/rxcuis.json` | RxNorm 概念 ID |

#### 搜索参数
`drug_name`, `name_type`(generic/brand), `ndc`, `application_number`, `boxed_warning`(true/false), `dea_schedule_code`, `rxcui`, `unii_code`, `published_date`(+比较运算符)

#### 与 openFDA 的关系
- openFDA `/drug/label.json` 的 `openfda.spl_set_id` = DailyMed 的 SETID
- openFDA 返回结构化 JSON（按字段拆分），DailyMed 返回 HL7 v3 XML（完整文档结构）
- **建议**：用 openFDA label 做搜索和字段级检索，用 DailyMed 做完整文档获取

---

### 4. EMA（欧洲药品管理局）

**评价：监管机构中开放数据做得最好的。**

#### 数据访问方式

| 方式 | 格式 | 内容 |
|------|------|------|
| JSON 数据文件 | JSON | 所有集中审批药品、程序、孤儿药、安全数据 |
| FHIR ePI API | FHIR JSON | 电子产品信息（SmPC、标签、说明书） |
| EU Open Data Portal | CSV/RDF/SPARQL | EPAR 数据集 |
| Excel 下载 | XLSX | 与 JSON 相同数据 |

#### JSON 数据文件（主要接入方式）

**每日两次更新**（06:00 和 18:00 CET），无需认证。

关键数据集：
- 药品列表：名称、EMA 产品号、活性成分、ATC 代码、治疗领域（MeSH）、上市许可持有人、EC 决定日期
- EPAR 文档元数据：哪些药品有 EPAR、文档 URL、日期
- 上市后程序、转介、孤儿药认定、安全短缺、DHPC（安全通讯）

#### ePI FHIR API

**开发者门户：** `https://epi.developer.ema.europa.eu/`
- 4 个端点：ListBySearchParameter, BundleBySearchParameter, ListById, BundleById
- 返回 FHIR Bundle（SmPC、Annex II、标签、说明书）
- 无需 API key

#### 关键限制
- **EPAR 全文是 PDF**——结构化元数据很好，但科学评估内容需要 PDF 解析
- 适合做元数据索引 + PDF 按需下载/OCR

---

### 5. NMPA/CDE（中国国家药监局/药品审评中心）

**评价：无官方 API，所有数据需爬取，有反爬保护。**

#### 数据来源

| 来源 | URL | 数据 | API |
|------|-----|------|-----|
| NMPA 数据查询 | nmpa.gov.cn/datasearch | 批准药品（国产+进口）| **无** |
| CDE 信息公开 | cde.org.cn | 药品审评报告、受理信息 | **无** |
| 中国药物临床试验 | chinadrugtrials.org.cn | 临床试验注册 | **无** |

#### 爬取可行性
- nmpa.gov.cn：返回 HTTP 412（反机器人保护），需浏览器自动化或 cookie/session 处理
- cde.org.cn：类似情况，接口多次变更
- 审评报告为 PDF 附件，覆盖不完整

#### 第三方商业 API
- **摩熵数科 (MoRui Data)** `open.bcpmdata.com`：27 万+ 药品注册记录
  - POST 端点：`/cn_drug_evaluation/list`, `/baseinfo`, `/overview`
  - 60+ 字段，每日同步 CDE
  - 商业定价（未公开）

#### 接入建议
- **短期**：不接入（成本高，反爬风险）
- **中期**：如果有中国市场需求，考虑用 Patchright 浏览器自动化（CiteMine 已有此能力）
- **长期**：评估摩熵数科 API 的商业授权

---

### 6. WHO ICTRP（世界卫生组织国际临床试验注册平台）

**评价：无 API，但有 CSV 月度全量下载。**

#### 数据访问
- **搜索门户**：`https://trialsearch.who.int`，支持 XML 导出搜索结果
- **CSV 全量下载**：月度生成，通过 WHO OneDrive 分享（需 Microsoft 账号登录，链接 10 天有效）
- **增量更新**：可申请 Sharepoint 文件夹访问
- **更新频率**：每周更新数据

#### 聚合的注册库
包括但不限于：ChiCTR（中国）、DRKS（德国）、JPRN（日本）、CRiS（韩国）、IRCT（伊朗）、ReBec（巴西）、RPCEC（古巴），以及 ClinicalTrials.gov、EUCTR 等

#### 接入建议
- **不作为实时搜索源**（无 API）
- **可作为 ClinicalTrials.gov 的补充**：定期导入 CSV → 本地索引 → 覆盖非美国试验
- 特别是 ChiCTR 数据（中国临床试验）——chinadrugtrials.org.cn 无批量导出，ICTRP 是获取中国试验数据的最佳渠道

---

### 7. EUCTR/CTIS（欧盟临床试验注册）

**评价：旧系统 (EUCTR) 无 API，新系统 (CTIS) 有内部 JSON API 但未正式开放。**

#### 现状
- **EUCTR** (clinicaltrialsregister.eu)：搜索结果只能分页下载纯文本，每次限 20 条
- **CTIS** (euclinicaltrials.eu)：2022 年起新试验在此注册，内部 JSON API 被社区逆向工程（`JulHeg/euclinicaltrials.py`）
- **ctrdata R 包**：可从 EUCTR、CTIS、ClinicalTrials.gov、ISRCTN 批量抓取数据

#### 接入建议
- **不优先接入**——ClinicalTrials.gov 已覆盖大部分国际多中心试验
- 如需欧盟特有试验，用 CTIS 的非官方 JSON API 或 ctrdata 的方法

---

### 8. 生物医学/药理学数据库

#### PubChem（化合物/生物活性/生物分析）

**URL:** `https://pubchem.ncbi.nlm.nih.gov/rest/pug/`
**覆盖:** 110M+ 化合物
**认证:** 无 | **限速:** 5 req/s, 400 req/min

```
# 按名称搜索化合物
GET /rest/pug/compound/name/aspirin/JSON

# 获取药理学作用
GET /rest/pug/compound/cid/2244/property/MolecularFormula,MolecularWeight,IUPACName/JSON

# 获取生物活性
GET /rest/pug/compound/cid/2244/assaysummary/JSON
```

#### ChEMBL（生物活性数据库）

**URL:** `https://www.ebi.ac.uk/chembl/api/data/`
**覆盖:** 2M+ 化合物, 15M+ 生物活性测量
**认证:** 无 | **限速:** ~1 req/s

40+ 端点，涵盖：molecule, target, activity, assay, mechanism, drug_indication, metabolism 等

#### DrugBank

**学术 XML 免费**（CC BY-NC 4.0）：DDI、靶点、通路、药理学数据
**商业 API 付费**：Clinical API + Discovery API

#### RxNorm/RxNav（药物名称标准化）

**URL:** `https://rxnav.nlm.nih.gov/REST/`
**35+ 函数**，完全免费。核心能力：
- 不同命名系统间的映射（品牌名 ↔ 通用名 ↔ NDC ↔ ATC）
- 与 DrugBank、NDF-RT、MeSH 的交叉引用

**接入价值**：作为**跨库关联的枢纽**——用户搜药物名 → RxNorm 标准化 → 同时查 openFDA + ClinicalTrials.gov + PubChem + DrugBank

#### MeSH（医学主题词表）

**URL:** `https://id.nlm.nih.gov/mesh/`（REST + SPARQL）
**30,000 控制术语**，树形层级结构

**接入价值**：**查询扩展**——用户搜"糖尿病" → MeSH 展开为 "Diabetes Mellitus" + "Diabetes Mellitus, Type 1" + "Diabetes Mellitus, Type 2" + ...

---

### 9. Health Canada（加拿大卫生部药品数据库）

**URL:** `https://health-products.canada.ca/api/drug/`
**评价：所有监管机构中 API 做得最好的——完整 REST、无认证、良好文档。**

11 个端点：drugproduct, activeingredient, company, form, packaging, route, schedule, status, therapeuticclass 等
- 双语支持（英/法）
- 批量数据也在 Open Canada 门户可下载

#### 接入建议
- API 质量好但数据范围仅限加拿大
- **低优先级**——除非有加拿大市场需求

---

### 10. 其他（PMDA 日本 / TGA 澳洲 / 专利）

#### PMDA（日本）
- **无 API**，数据主要是 PDF
- 不良反应报告有 CSV 下载但需 CAPTCHA
- 审评报告（英文）仅覆盖新活性成分，按字母排列
- **不建议优先接入**

#### TGA（澳洲）
- 非官方 JSON API：`https://data.tga.gov.au/ARTGSearch/ARTGWebService.svc/JSON/`
- 无认证，分页支持
- **低优先级**

#### 专利数据库
- **EPO OPS**：OAuth 2.0，免费 4GB/week，130M+ 文档
- **USPTO PatentsView**：免费，美国专利
- **Lens.org**：免费用于研究，140M+ 记录
- Google Patents API 已弃用
- **中期考虑**——药物专利景观分析有价值，但不是核心需求

---

## 跨库关联能力（核心差异化）

关键发现：这些数据库之间存在丰富的交叉引用关系，可以构建**药物为中心的知识图谱**：

```
药物名称
  → RxNorm 标准化 (rxcui)
    → openFDA: 不良反应统计 + 药品标签全文
    → DrugBank: DDI + 靶点 + 通路
    → PubChem: 化学结构 + 生物活性
    → ChEMBL: 临床前活性数据
    → UniProt: 靶蛋白详情
    → KEGG: 代谢通路
    → ClinicalTrials.gov: 所有相关临床试验
    → PubMed: 相关论文
    → EMA: 欧洲审批状态
```

**没有任何现有学术搜索工具提供这种药物中心的上下文增强。** 这是 CiteMine 在药学领域最大的差异化机会。

---

## 接入优先级建议

### Phase 1：核心药学数据（API 成熟，零认证成本）

| 数据源 | 工作量 | 理由 |
|--------|--------|------|
| **ClinicalTrials.gov** | 中 | 药学核心需求，JSON API 完善，试验结果可获取 |
| **openFDA** | 中 | 不良反应 + 药品标签全文 + 审批历史，一个 provider 覆盖三类数据 |
| **RxNorm** | 小 | 跨库关联枢纽，标准化药物名称是其他 provider 的前置条件 |
| **MeSH** | 小 | 查询扩展，提升所有搜索的召回率 |

### Phase 2：深度药理学数据

| 数据源 | 工作量 | 理由 |
|--------|--------|------|
| **PubChem** | 中 | 化合物级数据，与论文交叉验证 |
| **ChEMBL** | 中 | 临床前活性数据，药物发现场景 |
| **EMA JSON** | 小 | 欧洲审批元数据，补充 FDA 数据 |

### Phase 3：扩展数据源

| 数据源 | 工作量 | 理由 |
|--------|--------|------|
| **DrugBank XML** | 中 | 学术免费，DDI/靶点/通路数据最全 |
| **DailyMed** | 小 | openFDA label 的补充，SPL XML 格式 |
| **WHO ICTRP CSV** | 中 | 非美国临床试验覆盖（特别是 ChiCTR） |
| **Health Canada** | 小 | API 质量好，接入成本低 |

### 不做 / 社区贡献

| 数据源 | 原因 |
|--------|------|
| NMPA/CDE | 反爬成本高，等商业 API 或社区贡献 |
| PMDA | 无 API，PDF 为主 |
| EUCTR/CTIS | ClinicalTrials.gov 已覆盖大部分 |
| 专利数据库 | 非核心需求，社区可贡献 |
| Cochrane | 无 API，摘要已通过 PubMed 可获取 |

---

## 架构考量

### 类型系统设计：Discriminated Union + Base Type

临床试验、FDA 标签、药物信息不是"论文"——专利有 patentNumber，临床试验有 nctId，它们的必填字段完全不同。需要一个类型系统同时满足：
1. **通用代码不需要关心文档类型**（检索、嵌入、重排只用 title/authors/abstract）
2. **类型特化场景有编译期保证**（专利一定有 patentNumber，临床试验一定有 nctId）

#### 三种方案对比

| 方案 | 优点 | 缺点 | 适合场景 |
|------|------|------|---------|
| **Flat optional**（现状） | 简单，不改代码 | 无编译期保证，字段膨胀成 optional 沼泽 | 只有一种文档类型 |
| **Full discriminatedUnion** | 完全类型安全 | 80% 消费者不关心 docType 但签名得接受 union | 消费者都需要区分类型 |
| **Hybrid: Base + discriminatedUnion** | 通用代码用 Base，特化代码用 Union | 两个类型需要维护 | ✅ CiteMine |

#### 推荐方案：Hybrid

```typescript
// ── 1. Base：所有文档类型共享的字段 ──────────────────
// 搜索、嵌入、重排、检索管线只用这个类型
const baseDocFields = {
  doi: z.string().nullable(),
  title: z.string(),
  authors: z.array(z.string()),
  year: z.number().nullable(),
  citationCount: z.number().nullable(),
  abstract: z.string().nullable(),
  pdfUrl: z.string().nullable(),
  landingPageUrl: z.string().nullable().default(null),
  publisherDomain: z.string().nullable().default(null),
  s2Id: z.string().optional(),
  quality: journalQualitySchema.optional(),
  language: z.string().nullable().optional(),
  primaryCategory: z.string().nullable().optional(),
};

export const baseDocSchema = z.object(baseDocFields);
export type BaseDoc = z.infer<typeof baseDocSchema>;

// ── 2. Discriminated Union：需要区分类型时用 ────────
export const normalizedDocSchema = z.discriminatedUnion("docType", [

  // 学术文章（现有 NormalizedPaper 的全部字段）
  baseDocSchema.extend({
    docType: z.literal("article"),
    journal: z.string().nullable(),
    isRetracted: z.boolean(),
    pmid: z.string().nullable().optional(),
    pmcid: z.string().nullable().optional(),
    arxivId: z.string().nullable().optional(),
    volume: z.string().nullable().optional(),
    issue: z.string().nullable().optional(),
    pages: z.string().nullable().optional(),
    paperType: z.string().nullable().optional(),  // review / preprint / ...
    isOpenAccess: z.boolean().optional(),
    publisher: z.string().nullable().optional(),
  }),

  // 临床试验（ClinicalTrials.gov / WHO ICTRP / ChiCTR）
  baseDocSchema.extend({
    docType: z.literal("clinical_trial"),
    nctId: z.string(),                              // NCT03456789
    phase: z.string().nullable(),                   // Phase 1 / Phase 2/3 / N/A
    status: z.string().nullable(),                  // Recruiting / Completed / Withdrawn
    enrollment: z.number().nullable(),              // 目标入组人数
    conditions: z.array(z.string()),                // MeSH 术语
    interventions: z.array(z.string()),             // 干预措施
    sponsor: z.string().nullable().optional(),
    startDate: z.string().nullable().optional(),
    completionDate: z.string().nullable().optional(),
    studyType: z.string().nullable().optional(),    // Interventional / Observational
    primaryEndpoints: z.array(z.string()).optional(),
  }),

  // FDA 药品（openFDA drug/label + drug/drugsfda）
  baseDocSchema.extend({
    docType: z.literal("fda_drug"),
    applicationNumber: z.string(),                  // NDA/ANDA/BLA 编号
    brandName: z.string().nullable(),
    genericName: z.string().nullable(),
    rxcui: z.string().nullable().optional(),        // RxNorm 标识符（跨库关联）
    approvalDate: z.string().nullable().optional(),
    indications: z.string().nullable().optional(),  // 适应症全文
    boxedWarning: z.string().nullable().optional(), // 黑框警告
    adverseReactions: z.string().nullable().optional(),
    labelSections: z.record(z.string()).optional(), // 其他标签章节 key→text
  }),

  // 专利（EPO OPS / 社区贡献）
  baseDocSchema.extend({
    docType: z.literal("patent"),
    patentNumber: z.string(),                       // US11234567B2 / EP3456789A1
    filingDate: z.string().nullable(),
    grantDate: z.string().nullable(),
    assignee: z.string().nullable(),                // 专利权人
    jurisdiction: z.string().nullable(),            // US / EP / WO / CN
    claims: z.array(z.string()).optional(),         // 权利要求
    ipcCodes: z.array(z.string()).optional(),       // 国际专利分类
  }),

  // 药物/化合物（PubChem / ChEMBL / DrugBank）
  baseDocSchema.extend({
    docType: z.literal("compound"),
    compoundId: z.string(),                         // CID / ChEMBL ID / DrugBank ID
    inchiKey: z.string().nullable().optional(),     // 标准化学标识
    smiles: z.string().nullable().optional(),
    molecularWeight: z.number().nullable().optional(),
    targets: z.array(z.string()).optional(),        // 靶点列表
    mechanisms: z.array(z.string()).optional(),     // 作用机制
    sourceDb: z.string(),                           // "pubchem" | "chembl" | "drugbank"
  }),
]);

export type NormalizedDoc = z.infer<typeof normalizedDocSchema>;
// 单个分支类型（按需 extract）
export type ArticleDoc = Extract<NormalizedDoc, { docType: "article" }>;
export type ClinicalTrialDoc = Extract<NormalizedDoc, { docType: "clinical_trial" }>;
```

#### 使用模式

```typescript
// 大部分代码：只接受 BaseDoc，不关心类型
async function embedDocument(doc: BaseDoc): Promise<number[]> { ... }
async function rerankResults(query: string, docs: BaseDoc[]): Promise<BaseDoc[]> { ... }

// TS 结构化类型保证：NormalizedDoc 的每个分支都满足 BaseDoc
// 所以 NormalizedDoc 可以直接传给接受 BaseDoc 的函数，无需转换

// 少数需要区分类型的场景：switch + 编译期窄化
function formatCitation(doc: NormalizedDoc): string {
  switch (doc.docType) {
    case "article":
      return `${doc.authors[0]} et al. ${doc.journal} (${doc.year})`;
    case "clinical_trial":
      return `${doc.nctId} — Phase ${doc.phase} (${doc.status})`;
    case "fda_drug":
      return `${doc.brandName} (${doc.applicationNumber})`;
    case "patent":
      return `Patent ${doc.patentNumber} — ${doc.assignee}`;
    case "compound":
      return `${doc.title} (${doc.compoundId})`;
  }
}
```

#### 迁移路径

1. 把 `normalizedPaperSchema` 的字段拆为 `baseDocFields`（共享）+ article 特有
2. 给现有 schema 加 `docType: z.literal("article")`，DB `works` 表加 `doc_type TEXT DEFAULT 'article'`
3. 全局 `grep NormalizedPaper`：只用共享字段的函数签名改为 `BaseDoc`，需要区分类型的改为 `NormalizedDoc`
4. 新 domain provider 返回自己的 discriminated 分支

**时机**：第一个领域数据库 provider（ClinicalTrials.gov）真正接入时做。目前只有 article 类型，过早引入是过度工程。

#### DB 存储

works 表加 `doc_type TEXT NOT NULL DEFAULT 'article'`，类型特有字段两种策略：
- **方案 A**：works 表加 `extra_fields TEXT`（JSON），用 Zod parse 确保类型安全。简单，但查询不便。
- **方案 B**：每种类型一张扩展表（`clinical_trials`、`fda_drugs`），通过 `work_id FK CASCADE` 关联。查询友好，但表多。
- **推荐 A**：领域特有字段主要用于展示和 DR 交叉验证，不需要 SQL WHERE 过滤。需要过滤的通用字段（year、docType）留在 works 表。

### Provider 实现模式

```typescript
// 与现有 SearchProvider 相同接口
interface DomainProvider extends SearchProvider {
  // 搜索返回 NormalizedDocument[]
  search(queries: string[], options?: SearchOptions): AsyncGenerator<NormalizedDocument>

  // 领域特有的结构化查询（可选）
  structuredQuery?(params: Record<string, unknown>): AsyncGenerator<NormalizedDocument>
}
```

### RxNorm 作为查询预处理

```
用户查询 "metformin safety"
  → RxNorm: 标准化为 rxcui=6809
    → ClinicalTrials.gov: InterventionName=metformin
    → openFDA: openfda.rxcui=6809
    → PubMed: metformin[MeSH]
```

---

## 参考链接

### API 文档
- [ClinicalTrials.gov API v2](https://clinicaltrials.gov/data-api/api)
- [openFDA API](https://open.fda.gov/apis/)
- [openFDA 查询语法](https://open.fda.gov/apis/query-syntax/)
- [DailyMed Web Services](https://dailymed.nlm.nih.gov/dailymed/app-support-web-services.cfm)
- [EMA 下载数据](https://www.ema.europa.eu/en/medicines/download-medicine-data)
- [EMA ePI 开发者门户](https://epi.developer.ema.europa.eu/)
- [Health Canada DPD API](https://health-products.canada.ca/api/documentation/dpd-documentation-en.html)
- [PubChem PUG REST](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest)
- [ChEMBL API](https://www.ebi.ac.uk/chembl/api/data/docs)
- [RxNav API](https://rxnav.nlm.nih.gov/REST/)
- [MeSH RDF](https://id.nlm.nih.gov/mesh/)
- [DrugBank 文档](https://docs.drugbank.com/)

### 数据下载
- [openFDA 批量下载](https://download.open.fda.gov/)
- [DailyMed SPL 资源](https://dailymed.nlm.nih.gov/dailymed/spl-resources-all-drug-labels.cfm)
- [FDA Orange Book 数据文件](https://www.fda.gov/drugs/drug-approvals-and-databases/orange-book-data-files)
- [Health Canada Open Data](https://open.canada.ca/data/en/dataset/bf55e42a-63cb-4556-bfd8-44f26e5a36fe)
- [WHO ICTRP 数据下载](https://www.who.int/tools/clinical-trials-registry-platform/network/who-data-set/downloading-records-from-the-ictrp-database)

### 第三方工具
- [ctrdata R 包](https://cran.r-project.org/package=ctrdata)（EUCTR/CTIS/ClinicalTrials.gov 数据抓取）
- [euclinicaltrials.py](https://github.com/JulHeg/euclinicaltrials.py)（CTIS 爬虫）
- [MoRui Data API](https://open.bcpmdata.com/api/11.html)（NMPA/CDE 第三方商业 API）
- [ClinicalTrials.gov MCP Server](https://github.com/cyanheads/clinicaltrialsgov-mcp-server)
