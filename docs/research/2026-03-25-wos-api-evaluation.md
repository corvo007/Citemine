# Web of Science API 评估报告

> 日期：2026-03-25
> 结论：**不集成为主力搜索源，API Key 备用**

## 背景

调查 Clarivate Developer Portal 上的 WoS API，评估是否值得接入 CiteMine 搜索管线。

## 可用 API 清单

| API | 费用 | 对 CiteMine 的价值 |
|-----|------|-------------------|
| **Starter API** | 免费计划（50 req/day）/ 机构订阅（5000/day） | 论文元数据搜索 |
| **API Expanded** | 付费 + 机构订阅 | 完整元数据 + 引用计数 + 单位/资助 |
| **Journals API** | 付费 + JCR 订阅 | 期刊 IF + JCR 分区 |
| **Researcher API** | 付费 + 机构订阅 | 学者画像，不需要 |
| Cortellis / Derwent / IP Data 等 | — | 药物/专利情报，完全无关 |

## 不集成的原因

### 1. 免费计划额度不足

50 req/day 对搜索引擎是根本性限制——用户一次 Deep Research 就可能触发几十次搜索。无法作为实时搜索源使用。

### 2. 核心价值字段需付费

WoS 最有价值的数据是**引用计数（Times Cited）**，免费计划不返回该字段。而 Semantic Scholar API 提供同等质量的引用数据（`citationCount` + `influentialCitationCount`），完全免费无限制。

### 3. 无全文访问

WoS 只提供元数据，无法获取 PDF 或全文，与 CiteMine 的全文检索核心价值无关。

### 4. 搜索结果高度重叠

WoS Core Collection 的论文大部分也被 Semantic Scholar / OpenAlex 覆盖，搜索结果增量有限。

### 5. 期刊指标本地已有

本地 `journal_data/jrec_dump/` 包含 23,442 本期刊的 IF、JCR 分区、中科院分区数据，无需 Journals API。

## 唯一有增量价值的场景

**按 DOI 验证 WoS Core Collection 收录状态**（"这篇论文是否被 SCI 收录"），这对中国用户评职称有意义。

但该需求可通过本地期刊数据库的 `category` 字段（SCIE/SSCI/AHCI/ESCI）间接覆盖，无需实时 API 调用。

## 注册状态

- 已注册应用：`citemine`（Standard 计划）
- 状态：Subscription approval is pending（2026-03-25）
- API Key 下发后备用，待机构订阅场景再评估是否正式接入

## 结论

当前阶段不集成。如果未来有机构客户订阅了 WoS（5000 req/day + 引用计数），可以作为第四搜索源补充接入（S2 → OpenAlex → CrossRef → WoS）。
