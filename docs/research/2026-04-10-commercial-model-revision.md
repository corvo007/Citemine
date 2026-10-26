# 商业模式修正：代码开源、服务分层

> **2026-10-26**：获取层的保护与分发方式改由 `docs/plans/2026-10-26-thin-client-server-acquisition.md` 决定（客户端只取件、出版商知识只在服务端），本文中相应结论以该文为准。

> 日期：2026-04-10
> 状态：讨论完成，方向确认，待有用户后验证
> 前置文档：`docs/research/2026-04-09-strategic-pivot-open-source.md`（纯开源决策）
> 触发：Poke vs OpenClaw 竞品分析 → AI 产品经济学讨论 → 学术用户画像重审

## 1. 问题定义

2026-04-09 的纯开源决策基于"0 用户阶段设计商业模式是过早优化"。这个判断仍然成立——但对话中发现几个被忽视的结构性事实，使得"未来的商业路径"需要重新评估，而非完全放弃思考。

核心问题不是"现在要不要商业化"（不要），而是"如果未来商业化，哪些架构决策需要现在就做对"。

## 2. 讨论发现

### 2.1 AI 产品的边际成本结构与传统 SaaS 根本不同

传统 SaaS 的 gross margin 80-90%，规模越大越赚——边际成本趋零。AI 产品每个用户都有固定的推理成本（Poke ~$50/用户/月），用户增长 = 亏损增长，与传统 SaaS 完全相反。

整条 AI 利润链只有 NVIDIA 赚钱：云厂商靠传统业务补贴 AI 算力，模型厂商巨亏（OpenAI 2025 年亏 $50 亿），应用层巨亏（Poke 每用户每月净亏 $20-30），用户享受补贴价。

GPU 折旧是隐藏的成本炸弹：H100 按 5 年折旧记账，但真实经济寿命 12-18 个月（B200 出来后就不够竞争力）。3-5 倍的折旧差距意味着利润表好看但资产负债表在骗人。

Claude Code Max $100/月用户实际消耗数千刀 API——模型厂商自己就在烧钱补贴。

**设计含义**：AI 产品不能照搬传统 SaaS 的"规模化盈利"逻辑。只有控制每用户推理成本才有正毛利的可能。

### 2.2 CiteMine 的成本结构与 Poke 根本不同

CiteMine 的核心价值链是 `检索 → 排序 → 溯源`，大量工作由 reranker/embedding（专用小模型）完成。LLM 只在生成回答和 DR 时才用。

预估成本：
- 快搜：FTS + Embedding + Reranker + 1 次 LLM 生成 ≈ $0.01-0.05/次
- DR：多 Agent + 多轮 ≈ $1-5/次，但用户一个月可能就跑几次
- 预估 $2-10/用户/月（中等活跃）

如果订阅定价 $15-20/月（≈ ¥100-140，学术用户课题组可报销的范围），**有正毛利的可能性**。

### 2.3 基础设施依赖风险

用户指出："万一他们不玩了，直接涨价了，你怎么办，这可是基础设施。"

当前 SiliconFlow 等 API 的定价大概率是补贴价。如果推理成本翻 5 倍，所有依赖 API 的应用都要面对成本冲击。"用户自带 key"模式把这个风险转嫁给用户（最诚实），但也意味着用户要自己承受价格波动。

CiteMine 的架构天然缓解此风险：ProviderRegistry 不绑定单一厂商，reranker/embedding 可本地部署（vLLM）。

### 2.4 学术用户技术能力分布

```
能自己配 API key + 自建     < 5%   (CS 背景)
能装个 App 点开就用          ~80%  (大多数研究者)
连 App 都不想装             ~15%  (习惯 Web)
```

80% 的目标用户需要"打开就能用"，且**愿意为此付费**——学术用户习惯订阅制（Endnote ~$250/年、Overleaf $199/年），课题组报销 $100-200/年不需要审批。且这个群体不会破解软件。

### 2.5 自建用户不会转化为商业版用户

用户指出这两个群体基本不重叠：
- 能自建的人 → 技术能力强 → 不需要托管版
- 需要托管版的人 → 技术能力弱 → 不会发现开源版

CiteMine 是单用户 SQLite 工具，自建运维成本极低——不像 Supabase/GitLab 那样因运维负担驱动转化。

**结论**：开源版和商业版是两条独立的获客渠道，不指望互相转化。

### 2.6 全文自动获取不是伪需求

2026-04-09 的结论是"用户可以手动替代全文获取，provider 不构成壁垒"——这对**单篇下载**成立，但对**批量检索流程**不成立。

当检索返回 200 篇 → 初筛 40 篇 → 精选 10 篇时：
- 无 provider：200 篇摘要排序 → 选 10 篇 → 手动逐篇下 → 导入 → 再做全文检索
- 有 provider：200 篇 → 自动获取全文 → 全文段落级排序 → 直接出结果

手动下载打断了检索流程——用户从"思考问题"模式切换到"手动搬运"模式。这是真实的体验断裂。

**结论**：全文自动获取对批量检索流程有真实价值。但不是所有 provider 都需要闭源——合法 OA 内容的 provider 可以开源。

### 2.7 Poke vs OpenClaw 的启示

用户观察到 Manus vs Claude Code、Poke vs OpenClaw 是同一个模式：技术上可被周末复刻，估值差几个数量级，差距全在叙事、圈层、融资飞轮。

用户结论："这些全是烂炒，毫无借鉴价值"——对 CiteMine 而言确实如此。Poke 的"成功"要素（23 岁投 Anthropic 的社交资本、$1500 万烧钱权、Her 风格短片）完全不可复制也不值得复制。

但这个对比确认了一个有用的事实：**产品价值 ≠ 商业价值，叙事能力 ≠ 技术能力**。CiteMine 应该在技术壁垒上投入，不在叙事上投入。

## 3. 设计讨论过程

### 3.1 "代码不分层、服务分层"的提出

讨论从"学术用户不会自建"出发，推导出订阅模式可行。但之前的 Open Core 模式（闭源 provider 代码）因为"provider 不是壁垒"被废弃。

转折点：用户意识到"provider 不是壁垒"是对技术用户说的。对 80% 不会配环境的用户来说，**预配置好的 provider 本身就是产品**。

新的分层逻辑：
- 之前（废弃）：闭源 provider 代码 → 逼用户付费 → 用户跑了（人为制造摩擦）
- 现在：代码全开源 → 商业版预配置 + 托管 + 维护 → 卖真实便利性

类比：Supabase 模式——Postgres 开源谁都能自建，但 99% 用户选择付费用 Supabase 因为不想运维。

### 3.2 Provider 闭源的重新论证

用户指出高级 provider 和期刊数据可以不开源，理由完全变了：

| 之前（废弃）的理由 | 现在的理由 |
|-------------------|-----------|
| "防抄" → 不成立 | 法律风险隔离：SciHub/Cloudflare bypass 不适合放开源仓库 |
| "壁垒" → 不成立 | 维护成本是真实的持续劳动：网站改版 → 你来修 |
| — | 期刊数据是策展产品（数据 ≠ 代码），不开源是标准做法 |

用户洞察：动机从"防御性"变成了"这些东西本来就不适合开源"。

### 3.3 开源版应包含基本 OA 全文 Provider

用户提出：开源版放几个最常见的全文 provider，比如 arXiv 和 PubMed（PMC）。

分层逻辑清晰：
- 开源 provider：访问**合法公开**的全文（arXiv 全 OA、PMC OA 子集）
- 商业 provider：处理**付费墙和灰色地带**（Unpaywall 多源、SciHub、Elsevier XML、Wiley TDM、Patchright 浏览器抓取）

这样开源版不是"只能看摘要的阉割版"，而是**一个能做全文检索的完整工具，只是覆盖范围限于 OA 内容**。解释起来也自然——"开源版只包含合法公开获取的 provider"。

### 3.4 商业版的获客渠道

自建用户不会转化，所以商业版需要独立的获客路径：
1. OpenClaw Skill → 聊天内快搜体验 → "下载完整版"
2. 同实验室口碑 → "我同学在用，给我看看"
3. 机构推荐 → 导师/图书馆推荐
4. 学术社区 → 小红书/知乎/Twitter 展示

开源版的价值不是转化漏斗，而是：信任背书（学术用户看到代码开源更放心）、社区贡献（有人帮修 bug）、技术声誉。

### 3.5 什么时候开始做商业化

共识：**不是现在**。当前阶段的任务仍然是"先用起来"——MCP、前端、开源发布。但这轮讨论的价值在于明确了**哪些架构决策需要现在做对**：

1. ProviderRegistry 的插件化设计要保留（支持 provider 分层部署）
2. 推理调用要持续压缩（reranker 替代 LLM，这不只是技术优化，是商业模式前提）
3. 期刊数据作为独立数据包管理（不硬编码进核心代码）
4. 全文 provider 接口保持统一（方便未来拆分开源/商业）

## 4. 设计方案

### 修正后的产品分层

```
开源版（完整可用，单仓库）:
  ├── 核心引擎：FTS + Embedding + Reranker + RRF + DR
  ├── 基础 Provider：PubMed API / CrossRef / OpenAlex / S2 API
  ├── OA 全文 Provider：arXiv（PDF + ar5iv HTML）/ PMC（OA 全文）
  ├── 用户手动导入 PDF → 全文段落级检索
  ├── CLI / MCP / 前端
  └── 用户自带 API key（SiliconFlow 等）

商业版（增值，独立仓库 or 独立包）:
  ├── 以上全部 +
  ├── 高级全文 Provider：Unpaywall 多源 / SciHub / Elsevier XML / Wiley TDM / Patchright
  ├── 期刊推荐 + 质量分级数据（23,442 本）
  ├── 领域数据库：FDA / ClinicalTrials.gov / PubChem / ChEMBL
  ├── 内置推理（无需配 key，月度配额）
  ├── Provider 持续维护
  └── "下载 → 登录 → 使用"体验
```

### 运营模式修正

```
2026-04-09 纯开源决策：全代码开源 + 零收入 + 自用驱动
2026-04-10 修正：
  ├── 核心代码仍 100% 开源（信任 + 社区 + 声誉）
  ├── 高级 provider + 期刊数据 = 闭源（法律隔离 + 维护成本 + 策展数据）
  ├── 托管服务 = 未来商业化路径（卖便利性，不卖代码）
  └── 时机：有用户验证后再启动，不在 0 用户阶段搭建
```

### 成本结构对比

| | Poke | CiteMine（预估） |
|---|---|---|
| 推理架构 | 每条消息过 LLM | 大部分走 reranker/embedding |
| 每用户每月成本 | ~$50 | ~$2-10 |
| 订阅定价 | $20-30（亏损） | $15-20（有正毛利） |
| 盈亏 | 每用户亏 $20-30 | 每用户赚 $5-15 |
| 需要 VC 补贴 | 是 | 否 |

### 与之前废弃文档的关系

| 文档 | 现在的状态 |
|------|-----------|
| Cloud-First 技术架构（3-29） | **部分恢复**：Hono pod + GPU pod 分离、部署架构仍可参考 |
| Cloud-First 摩擦转化漏斗（3-29） | **仍然废弃**：不制造摩擦 |
| GTM 多渠道分发（3-30） | **部分恢复**：npm/MCP/OpenClaw/Docker 分发思路有效 |
| GTM 数据飞轮（3-30） | **仍然废弃**：0 用户前提不成立 |
| 产品路线图三档定价（3-21） | **需重新设计**：基于新的成本结构 |
| 三仓库拆分（3-21） | **部分恢复**：核心开源 + 高级 provider 独立包（但不是 Open Core 思路）|
| Daemon + CLI + MCP（4-09） | **完全有效**：分发层已设计好 |

### 之前结论的修正

| 原结论（2026-04-09） | 修正（2026-04-10） | 修正原因 |
|---------------------|-------------------|---------|
| "Provider 不是壁垒" | 对技术用户成立，对非技术用户不成立 | 80% 学术用户不会配 provider |
| "全文获取是伪需求" | 单篇下载是，批量检索流程不是 | 200→40→10 篇的工作流被打断 |
| "全代码单仓库开源" | 核心代码开源 + 高级 provider/数据闭源 | 法律风险隔离 + 维护成本 + 策展数据 |
| "不设计商业模式" | 不在 0 用户阶段实施，但明确路径 | 学术用户画像 + 正毛利可能性 |
| "期刊推荐优先级低" | 作为商业版差异化功能，优先级上升 | 策展数据是天然的商业化素材 |

## 5. 当前行动项

**不改变短期优先级**——MCP、前端、开源发布仍然是读博前的任务。

**需要现在做对的架构决策：**
1. Provider 接口保持统一，支持未来拆分开源/商业部署
2. 期刊数据作为独立数据包（不硬编码进核心）
3. 持续压缩 LLM 调用（商业模式前提）
4. 全文 provider 区分 OA（arXiv/PMC）和非 OA（其余），接口一致但可独立部署

**商业化启动条件**（全部满足才考虑）：
1. 前端完成 + 开源发布
2. 实验室同学（前 5 个用户）验证产品价值
3. 有人主动问"能不能不用自己配"
4. 读博安定后有精力

## 6. 开放问题

1. 高级 provider 的具体分发形式——独立 npm 包 / 独立仓库 / 服务端 API？
2. 期刊数据的更新频率和格式——静态 JSON / SQLite / API？
3. 商业版的用户身份系统——最小实现是什么？
4. 推理成本如果翻 5 倍，CiteMine 能否仍然可用？需要压测
5. 开源版 arXiv + PMC provider 的实现优先级——是否在首次开源发布时就包含？

## 7. 信息来源

**Poke AI 竞品分析（本次触发）：**
- [Poke makes using AI agents as easy as sending a text | TechCrunch](https://techcrunch.com/2026/04/08/poke-makes-ai-agents-as-easy-as-sending-a-text/)
- [Seeding the Future with The Interaction Company | General Catalyst](https://www.generalcatalyst.com/stories/seeding-the-future-with-the-interaction-company-of-california)
- [OpenPoke: Recreating Poke's Architecture | Shlok Khemani](https://www.shloked.com/writing/openpoke)
- [OpenPoke GitHub](https://github.com/shlokkhemani/openpoke)
- [A Week with Poke Review | Product Hunt](https://www.producthunt.com/p/poke-by-interaction-co/a-week-with-poke-review-a-promising-start-for-a-proactive-ai-assistant)
- [EU investigating Meta over WhatsApp AI ban | TechCrunch](https://techcrunch.com/2025/12/04/eu-investigating-meta-over-policy-change-that-bans-rival-ai-chatbots-from-whatsapp/)
- [Meta will allow rival AI chatbots in EU, but for a fee | TechCrunch](https://techcrunch.com/2026/03/05/meta-will-allow-rival-ai-chatbots-on-whatsapp-in-europe-but-for-a-fee/)
- 知乎文章：SimonAKing《深度分析 Poke》

**AI 产品经济学：**
- Poke 系统 prompt 泄漏：每用户每月运行成本 ~$50
- OpenAI 2025 年亏损报告
- GPU 折旧分析：H100 会计折旧 5 年 vs 实际经济寿命 12-18 个月

**学术软件定价参照：**
- Endnote ~$250/年、Overleaf Pro $199/年、Scite.ai 机构订阅、Consensus $100/年、Elicit $10/月起

**项目内部：**
- `docs/research/2026-04-09-strategic-pivot-open-source.md`（被修正的前置文档）
- `docs/plans/2026-04-04-openclaw-ecosystem-survey.md`（OpenClaw 10 项目调研）
- `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`（技术架构部分恢复参考价值）
- `docs/plans/2026-03-30-go-to-market-strategy.md`（多渠道分发思路恢复参考价值）

**用户领域知识：**
- "这不就是 openclaw 的商业版吗，完全是营销问题"——Poke 的技术可被周末复刻（OpenPoke），$3 亿估值买的是叙事和人脉
- "AI App 边际成本巨大，大量用户不能摊薄成本"——区别于传统 SaaS 的核心经济特征
- "自建的用户不会转化成商业版的用户"——两个群体基本不重叠
- "高级 provider 和期刊数据不开源"——理由是法律隔离 + 维护成本 + 策展数据，不是防抄
- "开源版放几个最常见的全文 provider，比如 arXiv、PubMed"——OA 内容零法律风险，让开源版完整可用
