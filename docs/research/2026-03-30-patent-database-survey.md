# 专利数据库接入调研报告

> 日期：2026-03-30
> 目的：调研可接入 CiteMine 的专利数据库，评估 API 可用性、论文-专利关联能力、药学专利场景适配
> 背景：领域数据库战略的扩展——专利与学术论文的交叉验证是药学研究的刚需（专利悬崖、仿制药立项、制剂工艺公开）
> 前置调研：`2026-03-30-domain-database-survey.md`（药学领域数据库总调研）

## 战略定位

**核心决策：优先接入 Lens.org 做论文-专利双向关联，这是 CiteMine 独特的差异化能力。**

- 专利搜索本身不是 CiteMine 的核心（那是专利工具的领域）
- CiteMine 的价值在于**论文和专利的交叉**——"你找到的这些论文中，哪些被专利引用了？哪些药物的专利引用了这些基础研究？"
- 药学场景驱动：专利悬崖预测、仿制药立项调研、制剂工艺文献-专利关联、靶点专利景观

**与现有领域数据库的关系：**

```
药物名（如 tirzepatide）
  → FDA Orange Book → 专利号列表 + 到期日期
    → Lens.org Patent API → 每个专利引用了哪些学术论文
    → Lens.org Scholarly API → 这些论文被多少专利引用（translational impact）
  → ClinicalTrials.gov → 相关临床试验
  → openFDA → 不良反应 + 标签
  → PubMed/S2 → 相关学术论文
```

---

## 总览矩阵

| 数据源 | API 类型 | 覆盖范围 | 免费额度 | 论文-专利关联 | 药学价值 | 优先级 |
|--------|---------|---------|---------|-------------|---------|--------|
| **Lens.org** | REST (Bearer) | 153M 专利 + 266M 论文 | 学术免费 | **预计算双向关联** | **核心** | **P0** |
| **FDA Orange Book** | 无 API（平面文件） | 美国批准药物 | 免费下载 | 药物→专利映射 | **核心** | **P0** |
| **EPO OPS** | REST (OAuth 2.0) | 130M+ 文档，100+ 管辖区 | 3.5GB/周 | 无 | **高** | P1 |
| **USPTO PatentsView** | REST (API Key) | 仅美国专利 | 免费 45 req/min | NPL 原始文本 | **中** | P2 |
| **WIPO PATENTSCOPE** | SOAP | 112M 文档，78 局 | CHF 600+/年 | 无 | 低 | 跳过 |
| **Google Patents** | 已废弃 | — | — | — | — | 跳过 |
| **PatCit 数据集** | 离线（BigQuery/Zenodo） | 40M NPL 引用 | 免费 | NLP 解析（90%准确率） | 中 | 备选 |
| **Reliance on Science** | 离线（TSV） | 历史专利-论文匹配 | 免费 | 标题+作者匹配 | 中 | 备选 |

---

## 详细调研

### 1. Lens.org（论文-专利桥梁）

**核心价值：全球唯一免费提供预计算双向论文-专利关联的 API。**

#### 基本信息

- **运营方**：Cambia（澳大利亚非营利组织）
- **覆盖**：153.2M 专利记录 + 266M 学术论文 + 488.3M 生物序列
- **管辖区**：105 个（80+ 有书目数据）
- **全文搜索**：AU, AT, EP, US, PCT
- **更新频率**：持续更新

#### API 访问

- **端点**：`POST https://api.lens.org/scholarly/search` / `POST https://api.lens.org/patent/search`
- **认证**：Bearer Token（最多 5 个并发 token，每个有效 1 年）
- **申请流程**：注册账号 → API 请求表单 → 人工审核 → 邮件通知
- **查询语法**：修改版 Elasticsearch Query DSL（term/terms/match/match_phrase/range/bool/query_string）

#### 定价

| 层级 | 费用 | 时长 | 用途 |
|------|------|------|------|
| 试用 | 免费 | 14 天 | 非商业/有限学术 |
| 机构 (ITK) | ~$1,000-$5,000/年 | 年度 | 研究机构、大学 |
| 非营利/公益 | 免费 | — | 非营利组织 |
| 商业 | 面议 | 年度 | 商业应用 |

#### 论文-专利双向关联（核心能力）

**方向 A：给定论文 → 找到所有引用该论文的专利**

```json
{
  "query": { "match": { "doi": "10.1038/nature12373" } },
  "include": ["lens_id", "title", "patent_citations", "patent_citations_count"]
}
```

响应包含 `patent_citations: [{lens_id: "198-832-374-467-397"}, ...]`。

**方向 B：给定专利 → 找到它引用的所有学术论文**

```json
{
  "query": { "terms": { "lens_id": ["031-156-664-516-153"] } },
  "include": ["biblio.references_cited"]
}
```

响应包含 `biblio.references_cited.citations[].nplcit`，每条 NPL 引用的 `lens_id`（已解析的论文 ID）和 `external_ids`（DOI, PMID）。

**方向 C：给定一组专利 → 找到被这些专利引用的论文**

```json
{
  "query": {
    "terms": {
      "patent_citation.lens_id": ["198-832-374-467-397", "092-513-162-449-806"]
    }
  }
}
```

**方向 D：批量发现有专利引用的论文**

```json
{
  "query": {
    "bool": {
      "must": [
        {"match": {"has_patent_citations": true}},
        {"match_phrase": {"author.affiliation.name": "Harvard University"}}
      ]
    }
  },
  "sort": [{"patent_citations_count": "desc"}]
}
```

#### Scholarly API 关键字段

| 类别 | 字段 |
|------|------|
| 标识符 | `lens_id`, `ids.doi`, `ids.pmid`, `ids.pmcid`, `ids.openalex` |
| 内容 | `title`, `abstract`, `full_text` |
| **专利桥梁** | `patent_citation.lens_id`, `patent_citation_count` |
| 主题 | `field_of_study`, `mesh_term.mesh_heading`, `keyword` |
| 化合物 | `chemical.substance_name`, `chemical.registry_number` |
| 临床试验 | `clinical_trial.registry`, `clinical_trial.trial_id` |
| 开放获取 | `open_access.colour`, `open_access.license` |
| 布尔过滤 | `has_patent_citations`, `has_mesh_term`, `has_chemical`, `has_clinical_trial` |

#### Patent API 关键字段

| 类别 | 字段 |
|------|------|
| 内容 | `title`, `abstract`, `claim`, `description`, `full_text` |
| 分类 | `class_cpc.symbol`, `class_ipcr.symbol` |
| 家族 | `family.simple.member.lens_id`, `family.extended.member.lens_id` |
| 法律状态 | `legal_status.granted`, `legal_status.grant_date`, `legal_status.application_expiry_date` |
| **NPL 桥梁** | `reference_cited.npl.lens_id`, `reference_cited.npl.external_id`(DOI/PMID), `reference_cited.npl.text`, `reference_cited.npl_count`, `reference_cited.npl_resolved_count` |
| 生物序列 | `sequence.count`, `sequence.type`, `sequence.organism.name` |

#### 生物序列搜索（PatSeq）

- 488.3M DNA/RNA/蛋白质序列
- BLAST+ (v2.15.0) 相似性搜索
- 数据源：NCBI GenBank Patent Division, USPTO GreenBook/RedBook, EPO/WIPO 序列列表
- 按物种索引搜索
- 基因组视图：人、小鼠、大豆、玉米、水稻

#### 速率限制

- 响应头返回：`x-rate-limit-remaining-request-per-minute`, `x-rate-limit-remaining-record-per-month`
- 具体数字按计划层级不同，未公开
- 每请求最大 1,000 条记录
- Offset 分页上限 10,000 条，更大结果集用 cursor scroll

#### CiteMine 接入价值

1. **DR 报告增强**：用户做完文献综述 → 查询 Lens "这些论文中哪些被专利引用了" → 增加"转化影响"维度
2. **反向发现**：从研究主题出发，通过论文-专利桥梁找到相关专利景观，无需用户构造专利专用查询
3. **药学领域富化**：MeSH 词、化合物、临床试验 ID 在 Scholarly API 中可搜可过滤
4. **生物序列-专利关联**：biotech/pharma 用户连接基因/蛋白序列到专利权利要求

---

### 2. EPO OPS（通用专利 API）

**核心价值：最全面的通用专利检索 API——家族追踪、法律状态、全文检索、多管辖区覆盖。**

#### 基本信息

- **URL**：`https://ops.epo.org/3.2/rest-services/`
- **覆盖**：130M+ 文档，通过 INPADOC 覆盖 100+ 管辖区
- **认证**：OAuth 2.0 Client Credentials（注册 developers.epo.org，免费）
- **Token 有效期**：~20 分钟
- **免费额度**：3.5 GB/周（交通灯系统：green/yellow/red/black）
- **付费**：EUR 2,800/年无限制

#### 核心端点

| 服务 | 功能 |
|------|------|
| **Published Data** | 搜索 + 书目 + 摘要 + 全文 + 权利要求 + 说明书 + 图片 + 等同物 |
| **Family** | INPADOC 扩展家族 + 书目 + 法律状态 |
| **Legal** | 法律状态事件（INPADOC） |
| **Register** | EP 专利的程序步骤（仅 EP） |
| **Classification** | CPC 层级浏览 |
| **Number** | DOCDB/EPODOC/原始格式转换 |

#### 搜索语法（CQL）

26 个搜索字段，支持 AND/OR/NOT、通配符（`*`, `?`, `#`）、邻近算符、日期范围、比较运算符。

| 类别 | 字段代码 |
|------|---------|
| 文本 | `ti`(标题), `ab`(摘要), `ta`(标题+摘要), `txt`(全文) |
| 当事人 | `pa`(申请人), `in`(发明人), `ia`(申请人+发明人) |
| 号码 | `pn`(公开号), `ap`(申请号), `pr`(优先权号) |
| 日期 | `pd`(公开日), `ad`(申请日), `prd`(优先权日) |
| 分类 | `ic`(IPC), `cpc`(CPC), `ecla`(ECLA) |
| 引用 | `ct`(被引), `rf`(引用), `ctc`(引用类别) |

**药学专利搜索示例：**
```
cpc=A61K31 AND ti="GLP-1" AND pd>=2020
```

#### 药学分类（CPC/IPC）

| 代码 | 范围 |
|------|------|
| **A61K** | 医药制剂（15+ 子类：A61K31 有机活性成分、A61K9 制剂、A61K38 多肽、A61K39 抗体/疫苗、A61K47 辅料、A61K48 基因治疗） |
| **A61P** | 特定治疗活性（23 子类：A61P3 代谢、A61P9 心血管、A61P25 神经、A61P31 抗感染、A61P35 抗肿瘤） |
| **C07C/C07D/C07K** | 有机化学（杂环化合物覆盖 80%+ 药物分子、多肽） |

#### 专利家族

- **INPADOC 扩展家族**：共享至少一个优先权的所有专利（最全面）
- **DOCDB 简单家族**：共享完全相同优先权组的专利（严格等同）
- `GetFamily` 端点返回完整家族树，包含所有国家阶段进入

#### CiteMine 接入价值

- 当用户需要**深入的专利检索**（特定化合物、特定公司、法律状态追踪）时使用
- 专利家族分析：全球提交模式识别
- 法律状态：专利到期日、SPC、INPADOC 事件
- 全文搜索：EP/WO/US 专利的描述和权利要求

---

### 3. USPTO PatentsView（美国专利）

**核心价值：免费的美国专利结构化数据 API，CPC/IPC 搜索，NPL 引用（需自行解析）。**

#### 基本信息

- **URL**：`https://search.patentsview.org/api/v1/`
- **覆盖**：仅美国专利
- **认证**：API Key（`X-Api-Key` header）
- **速率限制**：45 req/min
- **免费**：完全免费
- **注意**：API Key 发放**暂时暂停**；2026 年 3 月迁移到 USPTO Open Data Portal

#### 核心端点

| 端点 | 功能 |
|------|------|
| `/patent/` | 核心元数据：标题、日期、摘要、引用计数 |
| `/patent/us_patent_citation/` | 美国专利引用 |
| `/patent/other_reference/` | **NPL 引用**（非专利文献，关键但非结构化） |
| `/g_claim/` | 权利要求全文（Beta，仅 2023-2025） |
| `/g_brf_sum_text/` | 摘要（Beta，仅 2023-2025） |
| `/g_detail_desc_text/` | 详细描述（Beta，仅 2023-2025） |
| `/assignee/` | 消歧后的受让人 |
| `/inventor/` | 消歧后的发明人 |
| `/cpc_group/` | CPC 分类组 |

#### NPL 引用（论文-专利关联）

`/patent/other_reference/` 端点返回**原始文本字符串**：

```
"Yamamoto et al., J. Biol. Chem., 2003, 278(33):30813-30820"
"https://doi.org/10.1038/nature12373"
```

**数据质量问题：**
- 非结构化文本，无独立的 author/journal/DOI 字段
- 仅 ~5% 包含显式 DOI
- 混合学术和非学术引用（网站、技术标准等）
- 需要自行 NLP 解析

**推荐做法**：不自建 NPL 解析管线——直接用 Lens.org 的预计算关联（Lens 已做了这个工作）。PatentsView 的 NPL 数据作为补充。

#### 药物专利识别

```json
{
  "q": {
    "_or": [
      {"_begins": {"cpc_at_issue.cpc_subclass_id": "A61K"}},
      {"_begins": {"cpc_at_issue.cpc_subclass_id": "A61P"}}
    ]
  }
}
```

#### 批量数据

- TSV 格式下载：`patentsview.org/download/data-download-tables`
- `g_other_reference`：6M+ NPL 引用（2.7 GB 压缩）
- 历史全文需要 USPTO 批量 XML：`data.uspto.gov/bulkdata`（1976 至今）

---

### 4. FDA Orange Book（药物-专利映射）

**核心价值：唯一权威的"批准药物→专利号→到期日期"映射。**

#### 数据访问

- **下载地址**：`fda.gov/drugs/drug-approvals-and-databases/orange-book-data-files`
- **格式**：波浪线分隔文本文件（`product.txt`, `patent.txt`, `exclusivity.txt`）
- **关联键**：`Appl_No + Product_No`
- **更新频率**：月度
- **无 REST API**

#### 关键字段（patent.txt）

- `Appl_No`：NDA 号
- `Product_No`：产品号
- `Patent_No`：美国专利号
- `Patent_Expire_Date_Text`：到期日期（含 PTE）
- `Drug_Substance_Flag`：药物物质专利
- `Drug_Product_Flag`：药物产品专利
- `Patent_Use_Code`：方法专利代码
- `Delist_Flag`：除名请求标志

#### 交叉引用策略

```
Orange Book patent.txt → 专利号列表
  → PatentsView → 专利元数据 + NPL 引用
  → Lens.org → 双向论文-专利关联
  → EPO OPS → 专利家族 + 法律状态（国际）
```

#### 补充数据源

- **NBER Orange Book 历史数据**（1985-2016，Stata 格式）
- **openFDA API**：`/drug/drugsfda.json` 可获取审批历史
- **USPTO PTE 列表**：Excel 季度更新，含专利期限延长数据
- **FDA Para IV 认证**：PDF 格式，无 API

---

### 5. WIPO PATENTSCOPE（不推荐接入）

**评价：SOAP API + 无搜索能力 + 收费 = 不值得接入。**

- **API**：仅 SOAP（WSDL 端点），无 REST
- **关键限制**：SOAP API 只能按申请号**检索文档**，不能执行关键词搜索
- **费用**：CHF 600+/年（非营利 50% 折扣）
- **速率限制**：< 10 actions/min
- **同样的数据通过 EPO OPS 免费获取**

**唯一有价值的部分：**

1. **IPCCAT**（免费，无需认证）：自动将文本分类到 IPC 代码
   - 端点：`https://www3.wipo.int/ipccat/ipccatws`（SOAP + HTTP POST）
   - 输入文本 → 返回排名 IPC 预测 + 置信度分数
   - 可用于：将用户查询自动映射到药学 IPC 代码

2. **Pat-INFORMED**（免费 web）：WIPO + IFPMA 合作，14,000+ 专利覆盖 169 个 INN（药物通用名）
   - 按药物名搜索相关专利
   - 无 API，仅 web 界面
   - 数据由药企提供，覆盖有限

---

### 6. 补充数据源

#### PatCit 数据集

- **来源**：Google/Max Planck NLP 提取，40M NPL 引用
- **准确率**：~90%
- **格式**：BigQuery 公开数据集 + Zenodo 下载
- **内容**：从专利 NPL 引用文本中 NLP 提取的 DOI、PMID、作者、标题
- **用途**：历史批量分析

#### Reliance on Science（Matt Marx, Cornell）

- **来源**：学术数据集（Strategic Management Journal 2020 发表）
- **覆盖**：USPTO NPL 引用 → 学术论文匹配（MAG ID / PMID）
- **匹配方法**：4 阶段（标题词 + 作者姓氏 + Levenshtein 距离打分）
- **每条匹配含**：专利号、论文 ID、申请人/审查员标注、置信度分数 (1-10)
- **下载**：GitHub + Zenodo

#### Google Patents Public Data（BigQuery）

- 98M 专利记录在 BigQuery 上
- 免费 1TB/月查询
- 适合批量统计分析，不适合实时 API 集成

---

## 跨库关联架构

### 论文-专利-药物 三角关联

```
                    学术论文
                   /        \
          Lens.org/           \PubMed/S2
         (patent_citation)     (学术引用)
                /               \
           专利                  论文库
          / | \                   |
    EPO  USPTO  Lens            CiteMine
   (家族) (NPL) (双向)         (段落级检索)
          |
    Orange Book
     (药物→专利)
          |
      FDA/openFDA
     (审批+标签)
          |
    ClinicalTrials.gov
     (临床试验)
```

### CiteMine DR 中的专利集成场景

1. **文献综述增强**：用户搜完论文 → 自动查 Lens "这些论文中哪些被专利引用" → 在报告中标注 translational impact
2. **药物专利景观**：用户输入药物名 → Orange Book 查专利号 → Lens 查被引论文 → 构建"基础研究→专利→药物"链条
3. **专利文献追踪**：用户输入专利号 → Lens 查该专利引用的学术论文 → 拉入 CiteMine 库进行段落级检索
4. **研究影响评估**：用户的论文库 → 批量查 Lens `has_patent_citations` → 按 `patent_citations_count` 排序 → "你的哪些论文对产业界影响最大"

---

## 接入优先级建议

### Phase 1：论文-专利桥梁（P0）

| 数据源 | 工作量 | 理由 |
|--------|--------|------|
| **Lens.org Scholarly API** | 中 | 给定论文 DOI → 专利引用数 + 专利列表。REST JSON，学术免费。 |
| **Lens.org Patent API** | 中 | 给定专利 → 被引论文（DOI/PMID）。双向关联。 |
| **FDA Orange Book** | 小 | 药物→专利映射。月度下载 + 本地索引。已在 domain DB Phase 1 计划中。 |

### Phase 2：专利检索能力（P1）

| 数据源 | 工作量 | 理由 |
|--------|--------|------|
| **EPO OPS** | 中 | 专利全文搜索 + 家族追踪 + 法律状态。OAuth 2.0，3.5GB/周免费。 |
| **WIPO IPCCAT** | 小 | 用户查询 → 自动 IPC 分类 → 辅助专利检索。免费无认证。 |

### Phase 3：补充数据（P2）

| 数据源 | 工作量 | 理由 |
|--------|--------|------|
| **USPTO PatentsView** | 小 | 美国专利补充。REST JSON。CPC 搜索。 |
| **USPTO PTE 列表** | 小 | 专利期限延长数据。Excel 季度下载。 |

### 不做

| 数据源 | 原因 |
|--------|------|
| WIPO PATENTSCOPE SOAP API | 无搜索能力，收费，EPO OPS 已覆盖 |
| Google Patents | API 已废弃 |
| PatCit / Reliance on Science | 离线数据集，适合学术分析，不适合产品集成 |

---

## 架构考量

### Provider 实现模式

```typescript
// Lens.org Provider（论文-专利桥梁）
interface LensScholarlyProvider extends SearchProvider {
  // 给定 DOI 列表 → 返回专利引用信息
  getPatentCitations(dois: string[]): Promise<PatentCitation[]>
  // 给定专利 lens_id → 返回被引论文
  getCitedScholarlyWorks(patentLensId: string): Promise<ScholarlyWork[]>
}

// Lens.org Patent Search Provider
interface LensPatentProvider extends DomainProvider {
  // CPC 分类 + 关键词搜索
  searchPatents(query: PatentQuery): Promise<PatentResult[]>
}

// Orange Book Provider（本地索引）
interface OrangeBookProvider extends DomainProvider {
  // 药物名/NDA → 专利列表
  getPatentsByDrug(drugName: string): Promise<OrangeBookPatent[]>
  // 专利号 → 关联药物
  getDrugsByPatent(patentNumber: string): Promise<OrangeBookProduct[]>
}
```

### NormalizedDocument 扩展

专利不是论文，需要扩展文档类型：

```typescript
// 在 NormalizedDocument 中增加 optional 字段
interface NormalizedDocument {
  // ... 现有论文字段 ...
  documentType?: 'paper' | 'patent' | 'clinical_trial' | 'drug_label'
  // 专利特有字段
  patentNumber?: string
  applicant?: string[]
  inventor?: string[]
  cpcCodes?: string[]
  ipcCodes?: string[]
  filingDate?: string
  grantDate?: string
  expiryDate?: string
  patentFamily?: { simple: string[], extended: string[] }
  legalStatus?: string
  // 专利-论文关联
  citedScholarlyWorks?: { doi?: string, pmid?: string, lensId: string }[]
  patentCitationCount?: number
}
```

### 速率限制处理

| 数据源 | 策略 |
|--------|------|
| Lens.org | 响应头 `x-rate-limit-remaining-*`，动态调节。14 天试用期间保守使用。 |
| EPO OPS | 交通灯系统（`X-Throttling-Control` header），green→正常，yellow→减速，red→暂停。 |
| PatentsView | 45 req/min 固定，`Retry-After` header。 |

---

## 信息来源

### 官方文档
- Lens.org API: https://docs.api.lens.org/
- Lens.org Patent API: https://docs.api.lens.org/request-patent.html
- Lens.org Scholarly API: https://docs.api.lens.org/request-scholar.html
- EPO OPS: https://developers.epo.org/
- USPTO PatentsView: https://search.patentsview.org/docs/
- FDA Orange Book: https://www.fda.gov/drugs/drug-approvals-and-databases/orange-book-data-files
- WIPO PATENTSCOPE: https://www.wipo.int/en/web/patentscope
- WIPO IPCCAT: https://www3.wipo.int/ipccat/
- WIPO Pat-INFORMED: https://www.wipo.int/pat-informed/en/

### 学术/开源数据集
- PatCit: https://zenodo.org/records/ (Google/Max Planck, 40M NPL citations)
- Reliance on Science: https://github.com/mattmarx/reliance_on_science
- Google Patents Public Data (BigQuery): https://console.cloud.google.com/marketplace/product/google_patents_public_datasets/

### CPC/IPC 分类参考
- CPC A61K: https://www.uspto.gov/web/patents/classification/cpc/html/cpc-A61K.html
- CPC A61P: https://www.uspto.gov/web/patents/classification/cpc/html/cpc-A61P.html
- IPC A61K: https://www.wipo.int/classifications/ipc/en/
