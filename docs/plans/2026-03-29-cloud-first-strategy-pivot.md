# Cloud-First 战略转向：从桌面端主力到 Web 优先

> 日期：2026-03-29
> 状态：设计完成，待实施
> 前置依赖：核心引擎质量打磨完成、前端开发完成
> 修订对象：`docs/plans/2026-03-21-product-roadmap.md`（原路线图仍有效，本文档修正优先级和架构拆分）

## 1. 问题定义

CiteMine 原路线图（2026-03-21）定义了"桌面端（主力）+ 云托管版（扩展）"的产品策略，代码 100% 开源（MIT）。本次讨论重新审视了这个策略，基于以下观察：

1. 几乎所有学术搜索/阅读产品都是 Web 版（包括大产品和独立开发者），为什么？
2. CiteMine 的 Open Core 模式下，用户必须连接 CiteMine 服务器（数据源 API + ML 推理），桌面端的"数据本地"优势被削弱
3. Provider/scraper 是核心竞争壁垒，100% 开源会直接让独立开发者竞品拿走最有价值的部分

**核心问题**：产品形态（Web vs Desktop）、开源范围（全开源 vs 部分开源）、商业架构（三仓库拆分）如何调整才能最大化获客效率和竞争壁垒？

**成功标准**：架构支持 Web/桌面/开源三种产品形态共用一套前端，provider 闭源保护竞争优势，转化漏斗零摩擦。

## 2. 讨论发现

### 2.1 为什么学术工具全是 Web 版

从供给侧和需求侧分别分析：

**供给侧（开发者/商业）：**
- SaaS 变现模型压倒性优势——订阅制 + 用量计费 + 数据锁定，VC 要的是 MRR/ARR
- 独立开发者的经济学——Next.js + Vercel 几小时上线，Electron 要处理 native modules、代码签名、auto-update
- 迭代速度——Web 部署秒级，桌面端发版要构建→签名→分发→用户更新
- 跨平台零成本——Web 覆盖 Mac/Windows/Linux/Chromebook

**需求侧（用户）：**
- 大多数研究者心智模型是"搜一下→下载→扔 Zotero"，不觉得"本地"是优势
- 实验室是团队工作，协作需求天然适合 Web
- 换台电脑就没了是劣势，Zotero 自己也加了 WebDAV 同步

**被忽视的用户群（桌面端空间）：**
- 隐私敏感机构（军工、制药、企业 R&D）
- 网络受限环境（中国高校国际网络）
- 重度用户的成本敏感
- 可控性需求（选 LLM、搜索源、语言、参数）

### 2.2 Cloud-First 的逻辑链

关键转折点：用户意识到 CiteMine 的 Open Core 模式本质上也是 SaaS——

> "我走 Open Core，其实也是 SaaS 啊，只不过我可以白嫖用户的存储空间和算力（比如 OCR）。"

进一步分析"白嫖"的实际内容：
- 存储：PDF、SQLite、LanceDB 在用户硬盘 ✓
- CPU：文本处理、FTS5、RRF 融合等轻量计算 ✓
- OCR：需要 GPU，轻薄本体验差 ✗ → 实际上当前架构 OCR 已经走 API，不在本地

**既然用户必须连服务器（数据源 + ML 推理），桌面端的"数据本地"优势被削弱。** 用户本地真正独占的只剩三样：LLM key 管理、文件存储、Zotero 集成。

如果上云托管，LLM 也全包（不让用户自带 key），那桌面端的独占优势进一步缩小。

> "如果上云托管，那肯定是全包了，那这样的话，现在的只能算是 prototype，效果优化好了还得开发，我估计要开发很久。"

对此的反驳是：当前代码不是 prototype，是**核心引擎**。Cloud 版和开源版的区别不在引擎，在外壳。搜索管线、DR agent loop、retrieval pipeline、prompt 优化——这些是两个版本共用的核心，也是最难的部分。Cloud 版额外需要的（Auth/多租户/计费/对象存储/LLM 代理）都是已解决的工程问题，各个都有成熟 SaaS 可直接用（Clerk、Stripe、Turso、R2、LiteLLM）。

此外，用户指出 Zotero 集成不一定依赖本地 DB 读取——Zotero 提供 Web API，网页版也可以集成：

> "zotero 直连的话我想到可以使用 web api。"

这进一步削弱了"必须桌面端才能做 Zotero 集成"的论点。

用户还指出开源版的获客效果有限，因为自建门槛太高：

> "实际上我觉得开源版纯引流，因为组件太多了，配起来非常麻烦。"

用户需要自己搞 S2 API key + Unpaywall + vLLM embedding + reranker + OCR 服务 + LanceDB，任何一个环节配错就不能用。这不是"开箱即用"，是"开箱即劝退"——进一步支持了 Cloud-first 作为主力获客渠道的决策。

### 2.3 TS 性能与浏览器爬虫

**TS/Node.js 性能：不是瓶颈。** Node.js 在此场景下是纯 I/O 调度器——接收 HTTP 请求、调学术 API、调 ML API、SQLite 查询、文本 chunking。真正吃算力的全在 GPU 服务上。Promise 对象 ~200 bytes，1000 个 = 200KB。

**浏览器爬虫（Patchright）：唯一的资源瓶颈。** 每个 Chromium 实例 ~200MB RAM，datacenter IP 容易被封。但商业版不需要浏览器爬虫——用 S2 Partner API（免费申请）替代 browser search，SciHub 因法律风险在商业版砍掉，PDF 下载走合法 API。

> "商业版不是'阉割 provider'，是升级到合法的商业级数据源。"

早期用户少时，Patchright 在云端跑也可以——$20/月 VPS 开 2-3 个浏览器实例扛得住。

### 2.4 Provider 保护策略

> "我的 provider 其实我并不想全部开源，因为竞品太多了，很多独立开发者，我一开源肯定马上来抄走，骨架是其次的，这些 scraper 才是最关键的。"

Provider/scraper 的价值：
- Elsevier Text Mining API（insttoken 免费申请，返回完整 XML 含正文）
- Wiley TDM（机构授权，直接拿全文）
- Unpaywall 返回多个 oa_locations（不只是 best）
- PubMed 直接返回 pmcid（不需要额外查 DOI→PMCID）
- S2 Partner API 免费申请
- ar5iv 把 arXiv PDF 转成 HTML

每一条都是调研成果——放在代码里只有几行 URL + header，抄走成本为零。

> "因为其他人可能没有我这种喜欢充分调研的习惯，他们不会意识到，哦，原来爱思唯尔和 Wiley 居然有免费 API，让他们知道就坏了。"

### 2.5 学术 API 成本

担心 Partner API 年费几千刀负担不起。实际调查发现大部分学术 API 免费：

| API | 费用 | Rate Limit |
|-----|------|------------|
| OpenAlex | 免费 | 10 req/s |
| CrossRef | 免费 | Polite pool 50 req/s |
| S2 Partner | 免费申请 | 远高于普通 tier |
| Unpaywall | 免费 | 100K/天 |
| CORE | 免费 | 需注册 |
| PubMed/PMC | 免费 | API key 10 req/s |

真正花钱的只有 Elsevier/Wiley/Springer 全文 API，但这些不是必需——Unpaywall + PMC + CORE 已覆盖大量 OA 论文。有收入后再接入。

### 2.6 全文检索的竞争真空

> "大部分工具一看，全都是 arXiv，我就知道怎么回事了。"

arXiv = 免费全文 + 结构化好 + LaTeX 可解析 + 无反爬 + CS 人自己的论文。所有学术 AI 工具的"全文检索"实际上是 arXiv 检索。

CS 背景的人做学术工具，思路是 S2 API 拿 abstract → embedding → 搜索。他们不知道生命科学的论文里关键数据藏在 Results 第三段的某个表格注释里。

**做搜索的人不读论文，读论文的人不做搜索。** 创始人恰好两边都占：药学本硕背景 + 编程能力。

### 2.7 引擎复用：一套基础设施多种查询

全文检索引擎到位后，推荐/发现/追踪都是同一套 embedding + reranker 的不同查询方式：

- **全文检索**：query embedding → 搜 chunks → rerank → 段落
- **论文推荐**：paper embedding → 搜 papers → rerank → 相似论文
- **论文发现**：library centroid → 搜 new papers → rerank → 你可能感兴趣
- **引用网络**：paper A 的 refs → 搜 library → 哪些你已有的论文被它引了

而且全文级别的推荐能做到摘要级做不到的事：

> "注意到你库中有 xx 和 xx 和 xx 三个课题组的文章，他们最近发表了 xx 研究，相比他们之前的研究，效果好了 xx%，而且和你看过的 xx 文章方法相似但是进行了 xxx 改善。"

这种级别的洞察直接拿去组会汇报，定价锚点是：99 RMB/月 vs 每周省 3-5 小时翻文献。

## 3. 设计讨论过程

### 3.1 桌面端 vs Web 优先

**起因**：观察到所有学术产品都是 Web 版，质疑桌面端主力策略。

**第一轮讨论**：分析了 Web 优势（distribution）和桌面端优势（differentiation）。初步结论是桌面端优势在于隐私/离线/可控性，但这些对大多数学术用户不是刚需。

**转折点**：用户指出"我走 Open Core 其实也是 SaaS"——桌面端的"数据本地"优势在用户必须连服务器的架构下被削弱。

**第二轮讨论**：如果云托管版 LLM 也全包，桌面端独占优势只剩 Zotero 本地集成和离线查已有库。用户指出 Zotero 可以通过 Web API 集成，不依赖本地 DB 读取——桌面端的最后一个独占优势被进一步削弱。

**第三轮讨论**：用户担心"现在的代码只能算是 prototype，还得开发很久"。反驳：当前代码是核心引擎，Cloud 版额外需要的组件（auth/billing/多租户）都是已解决的工程问题。同时用户指出开源版自建门槛太高（"组件太多了，配起来非常麻烦"），进一步支持 Cloud 作为主力获客渠道。

**用户洞察**："考虑到学术用户的计算机水平相对较差，网页版似乎是比较简单的，因为甚至不需要安装。"

**结论**：Cloud-first，Web 为主要获客和使用入口。桌面开源版定位为引流和社区生态入口，不是主力产品。

### 3.2 开源范围：全开源 vs Provider 闭源

**起因**：用户明确表示不想全部开源 provider。

**核心论据**：
- 独立开发者竞品多，一开源马上来抄
- Scraper 是最有价值的部分，不是框架
- 每个 provider 都是调研成果，代码只有几行但知识密度极高
- "因为其他人可能没有我这种喜欢充分调研的习惯"

**与原路线图的差异**：原路线图已经提到 `@citemine/pro-providers` 私有包，但本次讨论进一步明确了范围——不只是 HTML scraper，而是所有非 trivial 的 API 集成（Elsevier XML 解析、Unpaywall 多 location、PubMed pmcid 保留等）。

**结论**：三仓库拆分。公开仓库只包含 OpenAlex/CrossRef/PubMed 等纯 REST 的简单 provider + 完整框架。

### 3.3 代码仓库管理

**讨论了四种方案**：

| 方案 | 优点 | 缺点 |
|------|------|------|
| 两个仓库 + yarn link | 简单、权限清晰 | 接口变更要同步 |
| 单仓库 + gitignore | 开发方便 | 一次误操作就泄露 |
| 单私有仓库 + 公开 mirror | 一处开发 | mirror 脚本维护烦 |
| monorepo（turborepo） | 一处开发 + 权限隔离 | 对一个人过度工程 |

**结论**：两个仓库（公开 core + 私有 providers-pro），开发时 `yarn link`，运行时动态 `import()`。后续加第三个仓库 `citemine-cloud`（auth/billing/多租户）。

### 3.4 产品形态与前端复用

**用户洞察**："那我就把这个当成 core，外加 provider，外加外壳（开源版或云），这样商业版本地完全不需要 provider，只需要云端 API。"

讨论后进一步简化——不需要"重新下载"，桌面版加一个设置项切换后端模式：

```typescript
const apiBase = settings.mode === 'cloud'
  ? 'https://api.citemine.cloud'
  : 'http://127.0.0.1:3000'
```

三种产品形态共用同一套前端：
- 桌面开源版：Electron + 前端 + 本地后端
- 桌面云端版：Electron + 前端 → cloud API
- 网页版：纯前端 → cloud API

**用户确认**："好像不赖……相当于是可插拔。"

### 3.5 定价与转化漏斗

**三档定价**：

| 档位 | 搜索 | 检索深度 | Deep Research |
|------|------|----------|---------------|
| Free | 每天 N 次 | 摘要级 | ✗ |
| Pro | 无限 | 段落级 | ✓ |
| Team | 无限 | 段落级 | ✓ + 协作 |

DR 放第二档——最贵的功能（多轮 LLM + 大量搜索 + embedding），也是最有感知价值的功能。

**用户洞察——摘要级 vs 段落级的卡点**："免费用户搜到了段落但显示需要付费升级。"

进一步细化：
- 真搜到，显示前 20 字 + 模糊，不假装
- 不提供跳转链接，用户想验证要自己去找原文
- 用户手动验证后确认结果准确但操作痛苦 → 付费

**用户洞察**："也不提供跳转，他们想看是哪句就自己去对比，多看几篇就受不了了。"

**Demo 策略**：
- Landing page 预录制 demo（快速搜索 + DR 全过程）
- 预缓存 100-200 篇论文的示例库，用户可真实交互搜索（零边际成本）
- 选一个所有学科都能看懂的话题（如 "AI in drug discovery"）
- 用户体验完整功能后，搜自己的课题 → 发现只有摘要级 → 注册付费

### 3.6 开发节奏

**用户立场**："我还是希望打磨好再先发布开源版，然后再改和做商业版，再拉用户体验，最后再正式收费，稳扎稳打。"

确认路径：
1. 核心引擎质量打磨（检索、DR、prompt 优化）
2. 前端开发（两版共用）
3. 开源版发布（引流 + 社区反馈）
4. Cloud 版加壳（auth/billing/多租户）
5. 网页版上线
6. 正式收费

**不提前为规模优化，不提前迁移基础设施。**

## 4. 设计方案

### 4.1 产品形态矩阵

```
                    ┌────────────────────┐
                    │   前端（共用）       │
                    │ React + shadcn      │
                    └────┬──────────┬────┘
                         │          │
              本地模式    │          │  云端模式
              ┌──────────┴──┐  ┌───┴──────────────┐
              │ 本地 Hono    │  │ citemine.cloud    │
              │ + 基础 prvdr │  │ + 全部 provider   │
              │ + SQLite     │  │ + Postgres        │
              │ + LanceDB    │  │ + LanceDB Cloud   │
              │ + 用户LLM key│  │ + 统一 LLM        │
              └─────────────┘  └──────────────────┘
```

| 产品 | 壳 | 后端 | Provider | 用户 |
|------|----|------|----------|------|
| 桌面开源版 | Electron | 本地 Hono | 基础（OpenAlex/CrossRef/PubMed） | 开发者、自建用户 |
| 桌面云端版 | Electron | cloud API | 全部（服务端运行） | 隐私敏感 + 离线需求 |
| 网页版 | 浏览器 | cloud API | 全部（服务端运行） | 主力用户群 |

### 4.2 三仓库架构

```
公开仓库: citemine/citemine
├── src/Lib/                    框架核心
├── src/Services/               业务逻辑
├── src/Routes/                 API 路由
├── src/Types/                  类型定义
├── src/Providers/
│   ├── interfaces.ts           Provider 接口（开源）
│   ├── Search/OpenAlex.ts      简单 REST provider
│   ├── Search/CrossRef.ts
│   └── Search/PubMed.ts
├── frontend/                   共用前端
└── package.json

私有仓库: citemine/providers-pro
├── src/
│   ├── Search/S2Browser.ts     反爬 provider
│   ├── Search/ElsevierApi.ts   需要 insttoken
│   ├── Download/SciHub.ts      法律灰色地带
│   ├── Fulltext/ElsevierXml.ts XML 深度解析
│   ├── Fulltext/WileyHtml.ts   TDM 授权
│   └── index.ts                registerAll(registry)
├── package.json                peerDep: "citemine"
└── tsconfig.json

私有仓库: citemine/citemine-cloud
├── src/
│   ├── auth/                   认证
│   ├── billing/                计费（Stripe）
│   ├── multi-tenant/           多租户隔离
│   └── deployment/             Docker/K8s 配置
└── package.json
```

**运行时加载**：

```typescript
// 公开仓库 bootstrap.ts
export async function loadProProviders(registry: ProviderRegistry) {
  try {
    const pro = await import('@citemine/providers-pro')
    pro.registerAll(registry)
    console.log(`Loaded ${pro.providerCount} pro providers`)
  } catch {
    // 没装 pro 包，静默跳过，用基础 provider
  }
}
```

### 4.3 Provider 分层

**公开（框架价值，无竞争壁垒）**：
- OpenAlex — 纯 REST，文档公开
- CrossRef — 纯 REST，文档公开
- PubMed/PMC — 纯 REST，文档公开
- ClinicalTrials.gov — 纯 REST v2，文档公开（示范性领域 Provider）

**社区贡献（开放 Provider 接口）**：
- 其他领域的数据库（金融、法律、材料科学等），由社区按需实现
- 框架提供 Provider 接口 + 示范实现，降低贡献门槛

**私有（调研成果，核心壁垒）**：
- S2 Browser Search — Patchright 拦截内部 API
- Elsevier API + XML 解析 — insttoken 免费申请 + `ce:section` 嵌套结构解析
- Wiley TDM — 机构授权全文获取
- Unpaywall 多 location fallback — 不只取 best，PMC/eScholarship/OSTI 备选
- PubMed pmcid 保留 — 避免额外 DOI→PMCID API 调用
- SciHub — 法律灰色地带，不放公开仓库
- 出版商 HTML scraper — cell.com 等特定站点解析
- ar5iv HTML 提取 — arXiv PDF → HTML 全文
- 药学领域数据库深度集成（2026-03-30 补充）— openFDA 不良反应 + 标签全文、RxNorm 跨库关联、MeSH 查询扩展、PubChem/ChEMBL 药理学数据、EMA 审批数据等。这些 Provider 的价值在于领域知识（哪些字段对研究者有用、怎么跟论文证据对应），不在于 API 调用本身

### 4.4 三档定价

| 档位 | 搜索 | 检索深度 | Deep Research | 领域数据库 | 入库量 | 价格 |
|------|------|----------|---------------|-----------|--------|------|
| Free | 每天 N 次 | 摘要级 | ✗ | ✗ | 100 篇 | ¥0 |
| Pro | 无限 | **段落级** | ✓ | ✓（基础：ClinicalTrials.gov + openFDA） | 5000 篇 | ~¥99/月 |
| Research | 无限 | 段落级 | ✓（更多额度） | ✓（全部：+ PubChem/ChEMBL/DrugBank/EMA 等） | 无限 | ~¥199/月 |
| Team | 无限 | 段落级 | ✓ | ✓（全部）+ 协作 | 无限 | 待定 |

**卡点设计**：
- Free → Pro：段落结果显示前 20 字 + 模糊，不提供跳转。用户验证结果准确后因操作痛苦付费
- Pro → Team：协作需求（实验室/机构）

### 4.5 转化漏斗

```
Landing Page → 预录制 demo（零成本）
     ↓
示例库交互 → 预缓存 100-200 篇，真实 embedding 检索（零边际成本）
     ↓
自由搜索 → 段落结果模糊显示，前 20 字可见
     ↓
用户手动验证 → 确认结果准确但操作痛苦
     ↓
注册付费
```

示例库话题选择：所有学科都能看懂的交叉领域（如 "AI in drug discovery"）。

### 4.6 竞争壁垒分析

**可开源的（非壁垒）**：
- 框架：Hono + SQLite + LanceDB + agent loop + retrieval pipeline
- 前端：React + shadcn
- 基础 provider：OpenAlex/CrossRef/PubMed

**不可开源的（壁垒）**：
- 非 arXiv 全文获取管线
- 出版商 API 集成
- 反爬策略
- Prompt 工程（DR 角色 prompt、检索 prompt）

**不可复制的（终极壁垒）**：
- 创始人的跨学科背景（药学 + 编程）→ 知道传统学科的真实痛点
- 大部分竞品只做 arXiv 检索，因为"做搜索的人不读论文，读论文的人不做搜索"
- 引擎复用为推荐/发现/追踪等功能提供基座，同一套基础设施的 ROI 是乘数级的
- **跨源证据交叉验证**（2026-03-30 补充）：论文 + FDA/EMA + 临床试验 + 药物数据库，多维度佐证。对标 Cortellis/Evaluate（年费数万美元）的功能，十分之一的价格。开源飞轮：社区贡献 Provider 覆盖更多领域，引擎（DR agent + 交叉验证）闭源。详见 `docs/research/2026-03-30-domain-database-survey.md`

### 4.7 云端部署架构：控制面 + GPU 数据面（2026-04-01 补充）

CiteMine 的 workload 天然分为两类：轻量编排（控制面）和重计算推理（数据面），适合 k8s 分离部署。

#### 架构图

```
┌─────────────────────────────────────────────────────────┐
│  Control Plane（1 pod，几乎不扩）                         │
│  Hono Server + Auth + 业务编排 + PostgreSQL               │
│  CPU: ~闲置    内存: ~256MB    瓶颈: DB 写入              │
└──────────────┬──────────────────────────────────────────┘
               │ HTTP
    ┌──────────┼──────────┬───────────────┐
    ▼          ▼          ▼               ▼
┌────────┐┌────────┐┌──────────┐┌──────────────┐
│Embedding││Reranker││ OCR      ││ LLM API      │
│vLLM    ││vLLM    ││(外部/自建)││(DeepSeek 等) │
│:8080   ││:8081   ││          ││              │
│GPU pod ││GPU pod ││GPU pod   ││ 第三方服务    │
│HPA 扩缩 ││HPA 扩缩 ││HPA 扩缩  ││              │
└────────┘└────────┘└──────────┘└──────────────┘
```

**为什么控制面一个 pod 就够（百万用户之前）：** 控制面做的事是收 HTTP 请求、编排调用顺序、写 DB、返回 SSE 流——全是 I/O 等待，CPU 基本在睡觉。Node.js 的事件循环恰好为此设计。10 QPS（初期）到 1000 QPS（增长期）对 Node.js 都不是问题，真正的并发瓶颈在外部 API 的 rate limit 和 DB 写入吞吐。

**贵的资源（GPU）独立扩缩，便宜的资源（控制面 CPU）不需要扩：**

```yaml
# 白天高峰
embedding: 3 replicas (GPU)
reranker:  2 replicas (GPU)
control-plane: 1 replica (CPU)

# 凌晨低谷
embedding: 1 replica
reranker:  1 replica
control-plane: 1 replica  # 始终不变
```

#### 存储迁移路径

控制面通过 Repository 抽象层（Drizzle ORM）访问存储，换存储不改业务代码：

| 阶段 | 用户量 | 元数据 | 向量 | 文件 | 触发条件 |
|------|--------|--------|------|------|---------|
| 现在 | 单用户 | SQLite | LanceDB | 本地 CAS | — |
| Cloud 初期 | ~100 | SQLite (per-tenant) | LanceDB | **S3** | 文件先上云，最简单 |
| 增长期 | ~1000 | **PostgreSQL** | LanceDB | S3 | SQLite WAL 单写者撑不住 |
| 规模化 | 10000+ | PostgreSQL | **Qdrant** | S3 | 向量检索需独立扩缩容 |

Drizzle 原生支持多 driver（better-sqlite3 → node-postgres），Schema 定义和查询语法不变，只改 driver 初始化。每步只换一个组件，风险可控。

#### Helm Chart：企业私有部署

大客户私有部署场景下，提供 Helm chart 作为 k8s "安装包"：

```yaml
# values.yaml — 客户只改这个文件
controlPlane:
  image: citemine/server:latest
  database: postgresql://...
  s3Bucket: citemine-prod
  replicas: 1

embedding:
  image: citemine/embedding:latest
  replicas: 2
  gpu: 1

reranker:
  image: citemine/reranker:latest
  replicas: 1
  gpu: 1
```

```bash
helm install citemine ./chart -f customer-values.yaml  # 一条命令部署
helm upgrade citemine ./chart -f customer-values.yaml   # 改配置后升级
```

chart/ 目录含 Deployment、Service、ConfigMap、Ingress、PVC 等模板，变量化后客户不需要理解 k8s YAML 细节。这是 GitLab / Supabase 等 Open Core 产品的标准做法。

**时机：** 等有企业客户需要私有部署时再做。当前阶段 Docker Compose 单机部署即可。

### 4.8 后台任务架构：SSE 解耦 + 页面刷新容忍（2026-04-02 补充）

长任务（查询、DR、论文导入、Zotero 同步）必须在页面刷新后继续运行，而非随连接断开而取消。

#### 架构：Observer 模式

```
任务生命周期                SSE 连接生命周期
┌─────────────┐            ┌──────────┐
│ TaskRegistry │◄──attach──│ Observer │  ← 第一个 SSE 连接
│              │            └──────────┘
│  Background  │            （用户刷新页面）
│  Task        │            ┌──────────┐
│  (running)   │◄──attach──│ Observer │  ← 重连 SSE
│              │            └──────────┘
│              │◄──cancel──  POST /:id/cancel  ← 唯一取消方式
└─────────────┘
```

**核心组件：**
- `Lib/TaskRegistry.ts`：内存中的任务注册表，管理 AbortController + 观察者 Set + Ring Buffer（500 事件）
- `Lib/SSE.ts` 的 `createObserverSseResponse()`：SSE 断开 = detach 观察者，不触发 abort
- 各 Route 的 `GET /:id/stream`：重连端点，从 DB 回放状态 + 附加为实时观察者
- 各 Route 的 `POST /:id/cancel`：显式取消

**回放策略（重连时）：**
- Query：DB 中的 evidence + 部分答案（每 2000 字符持久化一次）+ DR 事件（有序列号）
- Paper/Zotero：TaskRegistry 内 Ring Buffer（500 事件，无 DB 持久化，因为是一次性操作）

#### 扩展路径

| 阶段 | 并发任务 | TaskRegistry | 瓶颈 |
|------|---------|-------------|------|
| 单实例（当前） | ~10 | 内存 Map | 无——LLM API 限额先到 |
| 多租户单实例 | ~50 | 内存 Map | SQLite 写锁（WAL 可承受） |
| 多实例 | ~200+ | **Redis** adapter | 需要跨实例广播事件 |
| Worker 分离 | ~1000+ | **BullMQ** 任务队列 | DR 独立 worker 进程 |

当前 TaskRegistry 的接口（`startBackgroundTask` / `attachObserver` / `cancelTask`）已抽象化，迁移到 Redis 只改实现，Routes 和 Services 层零改动。

#### 性能分析

- **Ring Buffer 内存**：500 事件 × ~10KB/事件 × N 并发任务。100 个并发 DR ≈ 500MB，但实际不会到这个量级
- **SQLite 冷启动**（多租户场景）：打开文件 1-5ms + LanceDB 索引 50-200ms + 首次 ANN 100-300ms ≈ **总计 ~500ms**，之后热路径 <5ms
- **DB 连接池**：LRU 缓存（max 200 连接 × ~1MB ≈ 200MB），30 分钟无活动自动关闭
- **真正的天花板**：LLM API 成本/限额远早于架构瓶颈——10 个并发 DR 的月账单已是数千美元

#### 租户 vs 用户隔离

```
租户（Tenant）= 组织单位（实验室、部门）
├── 用户 A（PI）
├── 用户 B（博士生）
└── 共享：同一个论文库、同一套 DR 报告、同一个 SQLite/PostgreSQL
```

- **数据隔离在租户级别**，不在用户级别——同实验室的人需要共享论文库
- **计费在租户级别**——一个实验室一个订阅（Notion/Slack/GitLab 模式）
- **存储隔离**：Cloud 初期每个租户一个 SQLite 文件，增长期改为 PostgreSQL + tenant_id scope

### 4.9 Core 即平台：一个引擎多个产品（2026-04-01 补充）

Core Engine 不假设运行环境——不假设有浏览器窗口、不假设是单用户、不假设存储是本地的。这使得同一份代码支持多种产品形态：

```
Core Engine (Routes/ + Services/ + Lib/ + Providers/)
  ├── 桌面版（Electron 壳 + 本地存储）
  ├── 云版（Auth 中间件 + 云存储 driver）
  ├── CLI（src/CLI.ts，直接调 Service 层）
  └── 未来写作产品（调 Core 的检索 API 做文献引用）
```

**维护三个产品实际上只需要维护一个主项目 + 一堆薄的中间层：**
- Auth 是标准中间件（Clerk / Lucia）
- 存储 driver 是换个 import（Drizzle SQLite → PostgreSQL）
- 计费是请求计数（Stripe webhook）
- 多租户是 tenant_id scope

95% 的开发精力在 core 上，中间层都是已解决的工程问题。核心引擎改一次，三个产品同时受益。

这个架构依赖 TS 全栈类型共享——前端和后端 import 同一份 Zod schema，不需要 protobuf codegen 或 OpenAPI 中间层。如果 core 用 Go/Rust 写、前端用 TS，每次改类型要同步两份定义，中间层的翻译损耗和同步风险会大幅增加维护成本。详见初始设计文档 §7.1.3。

## 5. 实施路线图

### Stage 0：核心引擎打磨（当前）

- DR 质量优化（Stage 1-5 已完成，待 E2E 验证）
- 检索质量优化（embedding、chunking、reranker 调优）
- 前端开发（React 19 + shadcn，两版共用）
- **验证标准**：搜一次就让用户信了

### Stage 1：开源版发布

- 三仓库拆分（公开 core + 私有 providers-pro）
- 运行时 provider 加载机制
- 开源版包含完整框架 + 基础 provider（OpenAlex/CrossRef/PubMed）
- GitHub 发布 + README + 安装文档
- **验证标准**：有人 star、有人提 issue、有人贡献 provider

### Stage 2：Cloud 版加壳

- Auth（Clerk / Lucia）
- 计费（Stripe）
- 多租户（Postgres + tenant_id 或 Turso per-tenant SQLite）
- 对象存储（R2/S3）
- LLM 代理（LiteLLM proxy + 用量计量）
- 部署（Fly.io / Railway / 单机 Docker Compose）
- **验证标准**：$20/月 VPS 跑起来

### Stage 3：网页版 + 正式收费

- Landing page + 预录制 demo
- 预缓存示例库
- 三档定价上线
- 段落级检索 paywall
- **验证标准**：有付费用户

### Stage 4：增长

- S2 Partner API 申请（免费，应尽早）
- 宣传推广（Reddit/HN/小红书/知乎）
- OpenClaw Skill 导流
- 协作功能（Team 版）
- **验证标准**：52 个标准版用户 = 覆盖服务器成本

## 6. 开放问题

1. **开源协议选择**：AGPL（强制 fork 开源，防竞品闭源使用）vs MIT（更宽松，生态更好）？
2. **SciHub 在开源版的处理**：做成 opt-in 插件？用户自己安装？还是完全不提供？
3. **本地→云端数据迁移**：用户从开源版切到云端模式时，本地库（SQLite + LanceDB + PDF）怎么上传？
4. **Zotero Web API 集成**：替代本地 Zotero DB 读取，需要调研 API 能力和 rate limit
5. **示例库话题选择**：需要测试几个候选话题的检索效果和用户理解度

## 7. 与原路线图的关系

本文档**修正**了 `docs/plans/2026-03-21-product-roadmap.md` 的以下内容：

| 维度 | 原路线图 | 本次修正 |
|------|---------|---------|
| 产品优先级 | 桌面端（主力）+ 云版（扩展） | **Cloud-first**，桌面开源版引流 |
| 开源范围 | 代码 100% 开源（MIT） | **框架开源，provider 闭源** |
| 仓库架构 | 单仓库 + 私有 pro-providers 包 | **三仓库**（core + providers-pro + cloud） |
| 前端复用 | 同一套代码，不同部署 | 同一套代码 + **apiBase 切换**（更明确） |
| 转化漏斗 | 预录制 demo | 预录制 demo + **预缓存示例库** + **段落模糊显示** |

原路线图的以下内容**仍然有效**：
- 定价策略（打包卖体验、三档定价、成本估算）
- 基础设施演进路径（单机 → Docker Compose → K8s）
- OpenClaw Skill 获客策略
- 用户画像
- 商业模式（Open Core + ML API）

## 8. 信息来源

**用户领域知识：**
- 学术用户计算机水平较差，安装门槛是转化漏斗的重大流失点
- 传统学科（药学/生物/临床）的论文关键数据藏在 Results/Methods 深处，abstract 不够用
- 组会汇报场景：前沿动态追踪 = 每周 3-5 小时翻文献
- "做搜索的人不读论文，读论文的人不做搜索" — 竞品全做 arXiv 的根本原因
- 出版商 API 的调研成果（Elsevier insttoken、Wiley TDM、Unpaywall 多 location 等）是核心壁垒

**产品类比：**
- GitLab / Supabase / PostHog：Open Core + 云托管，开源引流、云服务变现
- Zotero：桌面端开源非营利，证明桌面端有市场但变现难
- LinkedIn：展示有价值信息但模糊关键部分，驱动付费转化
- Figma / Notion / Linear：Web 先行获客，桌面端后补体验
