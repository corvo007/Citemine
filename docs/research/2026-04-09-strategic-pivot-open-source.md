# 战略转向：纯开源 + 自用驱动

> 日期：2026-04-09
> 状态：决策完成 → **2026-04-10 部分修正**（详见 `docs/research/2026-04-10-commercial-model-revision.md`）
> 修正要点：核心代码仍开源，但高级 provider + 期刊数据闭源（法律隔离 + 维护成本）；全文获取对批量流程有真实价值（非伪需求）；开源版包含 OA provider（arXiv/PMC）；托管服务 = 未来商业路径
> 前置讨论：`docs/plans/2026-03-29-cloud-first-strategy-pivot.md`、`docs/plans/2026-03-30-go-to-market-strategy.md`、`docs/plans/2026-03-21-product-roadmap.md`

## 1. 问题定义

CiteMine 的产品定位和商业模式在 0 用户阶段经过了多轮策略设计（Cloud-First、Open Core、GTM、三仓库拆分、定价），但在审视 SiliconFlow API 兼容性时发现整个商业叙事的前提存在根本性错误。本次讨论从技术兼容性检查开始，最终推翻了此前所有商业化策略，转向纯开源 + 自用驱动模式。

## 2. 调研发现

### 2.1 SiliconFlow API 兼容性（触发点）

SiliconFlow 的 Chat/Embedding/Reranker API 与现有代码 100% 兼容，零代码改动。唯一注意：Embedding batchSize 上限 32（默认 64 需配置调整）。

**设计含义**：用户只需一个 SiliconFlow API key 就能跑通 LLM + Embedding + Reranker 全套。原来假设的"组件太多配起来麻烦"完全不成立。

### 2.2 学术搜索工具商业可行性（后台调研）

| 公司 | 融资 | 收入 | 团队 | 模式 |
|------|------|------|------|------|
| Elicit | $33M | $18-22M ARR | 较大 | Freemium SaaS |
| Undermind | $500K | $440K ARR | 4 人 | Freemium + 企业客户 |
| Consensus | $19.2M | $1.5M ARR | 6 人 | Freemium SaaS |
| Scite | $2.15M | $3.6M ARR → 被收购 | 小团队 | 订阅 → 被收购退出 |
| Connected Papers | $0 | 覆盖成本 | 极小 | Lifestyle business |
| ResearchRabbit | Grants | → 被 Litmaps 合并 | 小团队 | 免费 → 被收购 |
| Zotero | 非营利 | 云存储订阅自给 | 极小 | 非营利 |

**API Provider Affiliate 模式**：调研了 LangChain、LlamaIndex、OpenRouter、SiliconFlow——**没有任何成功案例**。SiliconFlow 的推荐官计划给代金券不给现金。LangChain/LlamaIndex 都走 Open Core + 托管云服务（LangSmith/LlamaCloud）。

**设计含义**：Aff 变现路不通。成功的学术工具要么有 VC 钱烧（Elicit），要么被收购退出（Scite），要么非营利自给（Zotero）。Solo founder + $100/月 + 即将读博 = 商业化不现实。

### 2.3 用户存储成本

532 篇论文 = 6.7 GB，每篇约 13 MB（PDF 54% + 图表 30% + 向量 13% + SQLite 3%）。全云端 100 用户 × 5000 篇 = ~6.3 TB。存储本身不贵（R2 ~¥680/月），但入库计算费（OCR + Embedding）是一次性沉没成本，约 ¥100K-300K。

## 3. 设计讨论过程

### 3.1 "Provider 是壁垒"叙事的崩塌

起因：检查 SiliconFlow 兼容性时发现，用户只需一个 API key 就能跑通全套——原来 GTM 文档（2026-03-29）假设的"开箱即劝退"完全不成立。

用户指出："仔细想了一下之后发现都有问题，我真正花时间的确实不是 provider，那个半小时就调好了，反而是 DR 和检索引擎还有 PDF 提取调了很久，那这些就是我的核心资产。"

进一步分析：provider（全文获取）是用户可以手动替代的——学术用户每天都在手动下载论文（SciHub 书签、图书馆代理等），自动化的边际价值不足以驱动付费。真正有价值的是：
1. PDF 提取和清洗（MuPDF + DocLayout-YOLO 混合管线，ParaSplit 6 个 bug 修复）
2. 多模态检索（图表嵌入和召回，计划中）
3. 跨源关联智能（领域数据库交叉验证，计划中）

**结论**：Open Core 的边界画反了——计划闭源保护的 provider 是用户可绕过的，计划开源的检索引擎才是核心资产。

### 3.2 "摩擦驱动付费"前提的错误

Cloud-First 文档（§4.5）设计的转化漏斗：
> "搜到段落 → 显示前 20 字 + 模糊 → 操作痛苦 → 付费"

同一份文档的自相矛盾：
- §2.2 说"配置难 → 用户不会自建"
- §1 说"一个 key 跑通 → 零决策成本"

两者不能同时为真。配置难不会驱动付费，只会驱动流失——用户会去用 Elicit/Consensus（注册就能用），不会为了消除摩擦付费给一个新工具。

用户洞察："如果不介绍这个方法，让他们自己配，他们不会说难配就付费，而是会去找其他工具，所以这个叙事一开始就是错的。"

### 3.3 GTM 和产品文档的系统性问题

审查了三份核心策略文档，发现都建立在错误前提上：

**产品路线图（3-21）**：
- "卖 ML 推理 API" 本质上是帮硅基流动卖 API
- "开源不损害竞争力"的论证是自我说服——数据飞轮需要用户量（0 用户），运营 know-how 价值不大

**Cloud-First（3-29）**：
- 转化漏斗依赖人为制造的摩擦（模糊显示 + 不给跳转），但用户的反应不是付费，是反感
- LinkedIn 类比错误——LinkedIn 的 paywall 建立在社交关系链锁定之上，新工具没有这个基础

**GTM（3-30）**：
- 数据飞轮在 0 用户时是幻想——先有用户才有数据，因果倒置
- "Python 竞品做不到 npx"——学术用户不用 npx，他们用浏览器

**深度优于广度（4-06）** 是唯一经得起检验的文档。讽刺的是，其核心原则（"先问该不该做"）正是之前的策略文档所违反的——在 0 用户阶段就设计了完整的商业模式。

用户洞察："那些 GTM 产品战略什么的，都是在错误的前提上推理的。"

### 3.4 商业化 vs 开源的决策

用户推理过程：
1. 引擎是核心资产 → 开源就没有商业壁垒
2. "要么开源赚 star，要么直接一口气做成 cloud 商业版"
3. 商业版需要：支付系统、防刷、用户系统、多租户、SLA、客服、合规——每一个都不产生用户价值但都要花时间和钱
4. "这个赛道也有很多博士生和独立开发者，做差不多的事"——但他们也赚不到钱
5. 如果竞品也赚不到钱，那"被抄走"的恐惧就不成立
6. "做锤子，选 A 得了"——纯开源，零收入

**中间尝试的 Aff 方案**："那就改成赚 aff 得了"——被调研推翻，SiliconFlow 给代金券不给现金，没有成功案例。

### 3.5 方向收窄：药学垂直

用户洞察："vibe coding 时代做通用产品没有竞争力，得做垂直的。"

砍掉通用 provider（arXiv 等），聚焦医学药学。核心差异化来自领域知识（知道该查哪些数据库、怎么关联、结果意味着什么），不来自代码。

用户指出三层价值：
1. PDF 提取和清洗 → 工程壁垒
2. 图片嵌入和召回 → 能力壁垒
3. 跨源关联智能（论文 + FDA + 临床试验 + 药物信息）→ 领域壁垒（"做不到 ≠ 不想做，是真的做不到"）

### 3.6 期刊推荐：保留为自用功能

用户确认期刊推荐值得做——"因为这个是靠数据的，有数据才有用"。本地已有 23,442 本期刊数据。作为自用功能保留，不涉及商业化。

## 4. 设计方案

### 新定位

**CiteMine — 药学研究者的跨源证据检索引擎**。纯开源，自用驱动，不追求商业化。

### 运营模式

```
旧模式：Open Core + Cloud SaaS + 三仓库
新模式：全开源 + 自用 + 社区
```

### 代码方向

| 决策 | 旧 | 新 |
|------|-----|-----|
| 仓库 | 三仓库（public + providers-pro + cloud） | 单仓库全开源 |
| 定位 | 通用学术搜索 | 药学/生医垂直 |
| 商业模式 | Open Core + 云服务 | 无（纯开源） |
| 默认 provider | SiliconFlow（转化入口） | SiliconFlow（降低使用门槛） |
| 前端 | 主力获客渠道 | 自用 + 开源时的基本体验 |
| MCP server | Cloud API 代理 | 本地运行，自用 + 开源分发 |
| 领域数据库 | 付费壁垒 | 核心差异化（开源） |

### 优先级（读博前）

1. MCP server（自用，读博时 IDE 内搜文献）
2. 收窄定位（砍 arXiv 等通用 provider，聚焦 PubMed/PMC/S2/CrossRef/OpenAlex）
3. ClinicalTrials.gov 接入（第一个跨源能力）
4. 期刊推荐（自用，数据已就绪）
5. 最小前端（开源时别人能用）
6. TUI / Skill（有用户后再说）

## 5. 被废弃的策略文档

以下文档的**商业化相关部分**不再有效，但**技术架构和产品洞察**仍可参考：

| 文档 | 仍有效的部分 | 废弃的部分 |
|------|------------|-----------|
| `2026-03-21-product-roadmap.md` | 成本估算、用户画像 | 定价、API Gateway、OpenClaw 转化漏斗 |
| `2026-03-29-cloud-first-strategy-pivot.md` | 技术架构约束、provider 调研成果 | 三仓库拆分、转化漏斗、定价、Cloud-first 策略 |
| `2026-03-30-go-to-market-strategy.md` | SiliconFlow 默认 provider、多渠道分发思路 | 数据飞轮、遥测策略、PMF 声明 |

## 6. 开放问题

1. 开源时机——没前端就开源没人试，但前端要花几周。先做 MCP 可以更早让人用起来？
2. 药学垂直的社区规模——药学 + 开源的交集可能非常小，star 获取可能不如通用工具
3. 读博方向如果和学术检索相关——CiteMine 可以写成 system paper，学术价值 > star 价值
4. 领域数据库的维护成本——FDA/ClinicalTrials API 的 schema 变更、数据质量问题

## 7. 信息来源

**竞品数据：**
- Elicit Series A 公告、定价页、Creativerly 报道
- Undermind: GetLatka ($440K ARR)、YC 页面、GSK 案例
- Consensus: Series A 公告、Bloomberg 报道
- Scite: Research Solutions 收购公告、GetLatka
- ResearchRabbit/Litmaps: 收购公告
- 氢离子: 搜狐/量子位/界面新闻报道

**API 文档：**
- SiliconFlow: Embedding（input max 32）、Rerank（/v1/rerank）、Chat Completions
- SiliconFlow 推荐官计划：代金券 16 元/人，非现金返佣

**项目内部：**
- 本项目 `data/` 目录：532 篇论文 = 6.7 GB，每篇 ~13 MB
- `src/Providers/Embedding/OpenAICompatible.ts`：batchSize 分批逻辑
- `src/Providers/Reranker/OpenAICompatible.ts`：/rerank endpoint 兼容
- `presets/providers.json`：当前 provider 配置

**用户领域知识：**
- 药学本硕背景，亲身体验学术检索痛点
- "不是 provider 是壁垒，是提取、检索、跨源关联才是壁垒"
- "不要把用户的摩擦当作付费动力，摩擦只会导致流失"
- "在没有用户的情况下设计商业模式 = 在错误前提上推理"
- 第一原则 #0 是从这些策略文档的错误中归纳出来的
