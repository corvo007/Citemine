# CiteMine 产品路线图

> 日期：2026-03-21
> 状态：**部分修正** — 见 `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`
> 修正内容：产品优先级从"桌面端主力+云版扩展"改为 Cloud-first；代码从 100% 开源改为框架开源 + provider 闭源；新增三仓库架构和转化漏斗设计。本文档的定价策略、基础设施演进、OpenClaw Skill 策略、用户画像等内容仍然有效。

## 核心定位

开源学术多模态证据搜索引擎，Undermind 的开源竞品。
两条产品线并行：**本地桌面端**（核心体验）+ **云托管版**（扩展市场）。

## 商业模式：开源核心 + 托管服务

```
CiteMine 代码 100% 开源（MIT）
                 ↓
变现点：ML 推理 API（OCR / Embedding / Reranker）
                 ↓
用户选择：买 API 额度（省事） or 自建 vLLM（省钱）
```

类比：GitLab / Supabase / PostHog —— 开源核心 + 托管服务。

### API Gateway 架构

```
用户机器                        citemine.cloud                   GPU 服务器
   │                               │                               │
   ├── PDF 页面 ──────→  auth + 计量 ──────→  OCR 推理  ──────→   │
   │              ←────── 返回文本 ←──────── 结果返回   ←──────   │
   │                               │                               │
   ├── 文本片段  ──────→  auth + 计量 ──────→  Embedding ──────→   │
   │              ←────── 返回向量 ←──────── 结果返回   ←──────   │
   │                               │                               │
   ├── query+docs ─────→ auth + 计量 ──────→  Reranker  ──────→   │
   │              ←────── 返回分数 ←──────── 结果返回   ←──────   │
   │                               │                               │
   ↓                               ↓                               │
数据在用户机器                 无状态 proxy                     算力在这里
SQLite / LanceDB              不存任何用户数据
                              只记录：key → 用量
```

**关键优势**：
- Gateway 是纯 proxy，不处理/不存储用户数据
- 无 GDPR / 数据合规负担
- 维护简单，利润高（卖的是 GPU 算力）
- 后端换模型、升级 OCR，用户完全无感

### 定价策略：全打包，不拆卖

**核心原则：打包卖体验，不拆卖资源。** 用户不需要知道背后有 OCR、Embedding、Reranker、LLM 四个服务——他只关心"问问题有答案"。

打包的好处：
- 用户无法逐项核算成本（OCR 多少、Embedding 多少、LLM 多少），定价权在我们手里
- 用户感知的是"回答质量"而非"模型名称"
- 简化用户决策：选套餐，不选技术栈

| 套餐 | 价格 | 查询 | Deep Research | LLM | OCR | Library |
|------|------|------|--------------|-----|-----|---------|
| 免费 | ¥0 | 10 次/月 | 1 次/月 | DeepSeek Lite | 50 页 | 1 个/100 篇 |
| 标准 | ¥49/月 | 200 次/月 | 10 次/月 | DeepSeek | 5000 页 | 5 个/2000 篇 |
| 专业 | ¥149/月 | 无限 | 50 次/月 | Claude/GPT-4o | 无限 | 无限 |
| 自建 | ¥0 | 无限 | 无限 | 自选 | 自选 | 无限 |

- 便宜套餐用便宜模型（DeepSeek，¥2/M token input），贵套餐用贵模型（Claude/GPT-4o）
- 用户感知到的是回答质量差异，不是模型差异
- 想自选模型精打细算？请自建部署——代码开源，文档齐全

**免费套餐定位：获客钩子，不是产品策略。**
- 主要通过 OpenClaw Skill 导流进来的新用户，体验一次完整的"搜索 → 证据 → 回答"流程
- 额度设计让用户能走完完整体验，但不够长期白用（10 次查询 ≈ 1-2 个学术问题）
- LLM 用最便宜的模型（DeepSeek Lite），OCR 限页数，单用户获客成本 < ¥1
- 不给免费额度就没有体验入口；给太多就是在补贴白嫖用户

#### 单次查询成本估算

```
一次 Deep Research 查询：
  OCR：20 篇 × 10 页 = 200 页            ¥0.02（自建 GPU）
  Embedding：~50K token                   ¥0.001
  Reranker：~500 次打分                    ¥0.001
  LLM（DeepSeek）：
    输入 ~30K token × ¥2/M  = ¥0.06
    输出 ~2K token  × ¥8/M  = ¥0.016
  ──────────────────────────────────────
  总成本：~¥0.1 / 次查询

  ¥49 标准套餐，用户月查 200 次 = 成本 ¥20，毛利 ¥29（60%）
  ¥149 专业套餐用 Claude，单次成本 ~¥0.5，月查 300 次 = 成本 ¥150
    → 专业套餐需要限制查询量或提价，重度用户推自建
```

LLM 不看原文——拿到的只是证据片段（几万 token），成本极低。

### 基础设施策略

**核心原则：全部打包，LLM 也包进去（用最便宜的 DeepSeek），Embedding/Reranker/OCR 自建。**

```
全部由 CiteMine 提供（一个 API key 搞定）
───────────────────────────────────────
LLM（DeepSeek，按量外采，成本极低）
Embedding（Qwen3-VL-Embedding-2B，自建 GPU）
Reranker（Qwen3-Reranker-0.6B，自建 GPU）
OCR（开源模型，自建 GPU）

用户只需要：注册 → 拿 key → 用
不需要自己有任何 API key
```

**为什么 LLM 也打包**：
- DeepSeek input ¥2/M token，output ¥8/M token，一次查询 LLM 成本 < ¥0.1
- 打包后用户无法逐项核算成本，定价权在我们手里
- 用户零配置，注册就能用——**转化率远高于"请先去申请 OpenAI key"**
- 贵套餐换 Claude/GPT-4o 提升体验，用户感知到的是质量差异
- 想自选模型？请自建——开源代码就在那里

**自建 Embedding/Reranker/OCR 的理由不变**：
- 模型小（总共 ~3B 参数），一台 GPU 全装下
- 开源模型 + vLLM 标准部署流程
- 边际成本接近零

#### 单服务器架构（初期）

```
一台 L4 GPU 服务器（24GB 显存 + 16 核 CPU + 64GB RAM + 200GB SSD）
~¥2500/月

GPU 跑：
  ├── Qwen3-VL-Embedding-2B     ~4 GB
  ├── Qwen3-Reranker-0.6B       ~2 GB
  └── OCR 模型                   ~4-6 GB
  总 ~12 GB / 24 GB 显存

CPU 跑：
  ├── Hono API Gateway（auth + 计量 + proxy）
  ├── PostgreSQL（云版用户数据）
  └── 或 SQLite（初期够用）

SSD 存：
  ├── 数据库
  └── OCR 缓存

外部调用：
  └── DeepSeek API（LLM，按量付费）

52 个 ¥49 套餐 = ¥2548 → 覆盖服务器成本
之后全是利润
```

**一台机器搞定一切：推理 + 网关 + 数据库 + 缓存。**
初期运维极简，出问题重启就行。

#### 基础设施演进

```
阶段 1（0-50 用户）       一台 GPU 服务器搞定一切（Docker Compose）
───────────────────     Gateway + vLLM + DB 全在一台机器
                        ¥2500/月固定成本，52 个用户回本

阶段 2（50-500 用户）     同一台机器，优化并发
───────────────────     GPU 利用率远未打满
                        收入线性增长，成本不变
                        毛利从 0% → 90%+

阶段 3（500+ 用户）       Docker → K8s，按需扩容
───────────────────     OCR / Embedding / Reranker 各自独立容器
                        GPU 节点按需加
                        Gateway 无状态，水平扩展
                        数据库迁移 PG（如果还没迁的话）
```

**Docker 是天然的迁移路径**：vLLM、Hono、PG 都有成熟的 Docker 镜像。
初期 Docker Compose 单机跑，后期直接搬进 K8s，应用代码零改动。

## 两条产品线

### 产品线 A：Electron 桌面端 + ML API

**主力产品线。** 研究者的日常工具在桌面端。

```
Electron App（本地安装）
├── 完整 Web 前端（React 19 + shadcn）
│   ├── 搜索界面 + 流式证据卡片
│   ├── PDF 侧边预览 + 原文高亮
│   ├── Deep Research 结构化报告
│   ├── Library 管理 + 论文浏览
│   └── 引用关系图谱
├── 后端（Hono + SQLite + LanceDB）
│   └── 数据 100% 本地
└── ML 推理 → citemine.cloud API（或自建 vLLM）
```

**卖点**：
- 数据不出本机（学术机构/企业 care）
- 全文检索（不只搜摘要，段落级证据定位）
- 多源聚合（S2 + CrossRef + OpenAI + Unpaywall）
- 可选 LLM（OpenAI / Anthropic / Gemini / 本地模型）

### 产品线 B：云托管版

**扩展市场。** 解决两个问题：随时随地访问 + 团队协作。

```
citemine.cloud（多租户 SaaS）
├── Web 前端（同一套代码）
├── 后端（同一套代码）
│   ├── 数据按 userId 隔离
│   ├── SQLite → PostgreSQL（多租户需要时迁移）
│   ├── LanceDB → Qdrant（多租户需要时迁移）
│   └── 本地文件 → S3（PDF 缓存、OCR 缓存）
├── ML 推理（同一套服务）
└── 协作功能
    ├── 分享 Library / 研究报告
    ├── 团队空间
    └── 评论 / 标注
```

**新增卖点**：
- 浏览器打开就用，零安装
- 随时随地访问（不限于本机）
- 团队协作（研究者不是一个人在做研究）
- 分享 Deep Research 报告

**额外成本极低**：
- 存储 ~1 GB / 用户，~¥0.15/月，可忽略
- 计算（FTS5 / 向量检索）很轻量
- 贵的部分（ML 推理）已经在收费

**迁移路径（按需，不提前做）**：
- 当前架构：Repository 层 + Provider 模式，换驱动上层不改
- SQLite → PostgreSQL：Drizzle ORM 换 driver
- LanceDB → Qdrant：向量操作封装层换实现
- 本地文件 → S3：ContentStore 换存储后端
- **不要提前迁移，SQLite 单机扛几千用户没问题**

## 获客渠道：OpenClaw Skill

**OpenClaw = 分发渠道，不是核心产品。**

```
获客层     OpenClaw Skill（免费安装）    → 聊天界面 = 钩子
           ↓
体验层     Web 前端 / Electron App       → 完整体验 = 留住用户
           ↓
变现层     citemine.cloud ML API         → 算力套餐 = 收入
```

### OpenClaw Skill 定位

聊天界面的天然局限：无法渲染引用卡片、PDF 预览、结构化报告。
所以 Skill 的职责是：

1. **快速回答**：摘要 + top-3 关键发现（文本足够）
2. **附带链接**：`http://localhost:3000/q/abc123` 跳转到 Web 前端看完整结果
3. **移动端场景**：手机上问个问题，证据片段直接附在回复里，够用

**不要试图在聊天界面里重建完整的学术搜索体验。**

### OpenClaw Skill 里的 Deep Research：故意做到"够用但不够好"

Skill 可以把 Deep Research 暴露给 OpenClaw 的通用 AgentLoop——让它调用 CiteMine 的 9 个 tool（search/retrieve/cite 等）自己编排。

```
OpenClaw 通用 AgentLoop          CiteMine 专用 AgentLoop
─────────────────────           ──────────────────────────────
OpenClaw 的 agent 自行决策        Coordinator → Researcher ∥ → Evaluator → Writer
调用 CiteMine 暴露的 9 个 tool    固定 4 角色，角色间显式状态传递

效果：6-7 分                      效果：8-9 分
开发成本：近零                     开发成本：已经写好了
```

**为什么通用 AgentLoop 效果差**：
- 无法保证 Coordinator → Researcher 的分解质量
- parallel Researcher 变成串行（OpenClaw 不知道要并行）
- 没有 Evaluator 这层覆盖度把关
- Writer 拿不到结构化的中间态，只能看 tool call 历史

**这恰好是正确的产品决策**：Skill 里的 Deep Research 做得"够用但不够好"，作用是让用户感受到"比 Google Scholar 强"，然后推向 CiteMine 原生体验——而不是替代它。效果太好反而没有迁移动力。

### 安装流程

```
$ clawhub install citemine

📦 CiteMine installed.
🔑 Visit https://citemine.cloud/signup to get your free API key
   Free tier: 10 queries + 1 Deep Research / month — no credit card needed

Paste your API key: cm_sk_xxxxxxxxxxxx
✅ Ready. Try: "搜一下 transformer attention 最新进展"
```

**零配置**：一个 key 搞定 OCR + Embedding + Reranker + LLM，用户不需要自己有任何 API key。
注册就能用——比"请先去申请 OpenAI key"的转化率高一个数量级。

### 开源策略

**Open Core，不是全开源。** 开源骨架代码，壁垒在数据飞轮和运营 know-how。

#### 什么开源，什么不开源

```
开源（主仓库 MIT）                          不开源（数据资产 / 运营 know-how）
──────────────────                         ─────────────────────────────────
检索管线骨架（FTS + ANN + RRF + Reranker）   路由质心数据 + RL 路由模型权重
Query Router 框架（4 级分类 + 语义路由）      训练好的路由分类器（Phase 3/4 产物）
Tier 3/4 管线骨架（context stuffing / MR）   精调后的 Prompt 模板
聚类基建（mean pooling + UMAP + HDBSCAN）    聚类调优参数（经验值）
Deep Research 多 Agent 编排                  用户 query 数据 + 反馈信号
反馈信号采集框架（埋点接口定义）
合法 provider（arXiv/PMC/Unpaywall/OAlex）   HTML scraper（13 家出版商）
                                            Cloudflare 绕过 / S2 内部 API 拦截
                                            → 私有包 @citemine/pro-providers
```

#### 为什么开源不损害竞争力

1. **壁垒在数据飞轮，不在代码**：路由器越用越准（query log → RL），竞品拿到代码也只有 Phase 1 水平
2. **运营 know-how 不在代码里**：vLLM batch size、HDBSCAN min_cluster_size、prompt 怎么调效果最好——这些是试出来的，不是读代码能学到的
3. **开源设定"足够好"的门槛**：竞品要做同样的东西必须比你更好，否则用户直接用你的
4. **飞轮加速**：开源 → 吸引用户 → 用云服务 → 积累数据 → 训练更好的模型（不开源）→ 体验更好 → 更多用户

类比：Redis / Elasticsearch / MongoDB 全部开源，但 Redis Labs / Elastic / MongoDB Inc 各自几十亿美金。Supabase 开源了 Postgres 全套工具链，壁垒在托管服务的运维和规模。

#### 私有 provider 包

- **`@citemine/pro-providers`**：HTML scraper（13 家出版商）/ Cloudflare 绕过 / S2 内部 API 拦截
- 订阅用户通过 npm 私有包访问
- ProviderRegistry 插件架构天然支持这个分离，主仓库代码零改动

**为什么不全开源 provider**：这些 scraper 是踩坑踩出来的核心竞争力，独立开发者最缺的就是这个。开放等于把最有价值的部分直接送出去。合规层面：出版商 ToS + Cloudflare 绕过属于灰色地带，不放主仓库也降低了法律风险。

**防破解**：私有 provider 的 API 调用走服务端验证 license，本地无任何可破解内容，不需要 DRM / 混淆。

### Demo 策略

**开源发布前必做：预录 demo 网页。**

- 预录几个领域的完整 SSE 流（医学 / CS / 社科），前端 replay 动画
- 用户看到的效果和真实使用完全一样：证据卡片逐条弹出 → 引用高亮 → 流式生成回答
- 零后端成本，零 API 消耗，永远是最佳效果展示
- 比给免费额度让用户自己试强得多——用户自己试可能问了个烂问题，体验很差就走了

### 宣传策略

**传播效果而非技术栈**：

| 开发者视角（没人关心） | 用户视角（有吸引力） |
|---|---|
| 开源学术搜索引擎，Hono+Drizzle+SQLite | 一句话搜完 100 篇论文，自动读全文给你找证据 |
| 支持 S2 + CrossRef + OpenAI | 比 Google Scholar 多找到 3 倍相关论文 |
| 多 Agent Deep Research 架构 | 10 分钟生成带引用的文献综述，每个引用可溯源到原文段落 |
| 本地部署，数据不出本机 | 你的论文数据只在你自己电脑上 |

**传播渠道**：
- 英文：Reddit r/openclaw、Hacker News、Twitter/X（@学术 AI 大V）
- 中文：小红书、即刻、知乎（对标秘塔 AI，强调开源 + 全文检索 + 可私有部署）
- ClawHub 发布 + awesome-openclaw-skills PR
- Demo 视频（30 秒 GIF + 2-3 分钟完整演示）

## 用户画像

```
┌────────────────────────────────────────────────────────────────────┐
│  轻量用户（OpenClaw 聊天入口来的）                                   │
│  ─────────────────────────────────                                  │
│  配置：1 个 CiteMine API key                                        │
│  体验：聊天里搜论文 → 看摘要 → 点链接看完整结果                        │
│  价值：免费额度体验 → 被说服 → 下载 Electron App 或升级付费            │
└────────────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────────────┐
│  桌面用户（Electron App，主力用户群）                                │
│  ─────────────────────────────────                                  │
│  配置：Electron App + CiteMine API key（或自建 vLLM）               │
│  体验：完整 Web UI，全文检索 + Deep Research + Library 管理           │
│  价值：日常科研工具，付费套餐                                        │
└────────────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────────────┐
│  团队用户（云托管版，未来）                                          │
│  ─────────────────────────────────                                  │
│  配置：浏览器访问 citemine.cloud                                    │
│  体验：协作 Library + 分享报告 + 团队空间                             │
│  价值：实验室/机构 license                                           │
└────────────────────────────────────────────────────────────────────┘
                          ↓
┌────────────────────────────────────────────────────────────────────┐
│  自建用户（完全本地部署）                                            │
│  ─────────────────────────────────                                  │
│  配置：自建 vLLM + OCR，零云端依赖                                   │
│  体验：同上，但一切在自己服务器                                       │
│  价值：隐私敏感的机构、军工/医疗/政府                                 │
└────────────────────────────────────────────────────────────────────┘
```

## 执行优先级

### 近期（当前 → 4 周）

| # | 任务 | 前置条件 | 产出 |
|---|------|---------|------|
| 1 | Embedding/Reranker 多 Provider 实施 | 设计已完成 | CiteMine 可连云端 API |
| 2 | OCR 云端 Provider（可选） | — | OCR 可连远程服务 |
| 3 | API Gateway（auth + 计量 + proxy） | #1 #2 | citemine.cloud 上线 |
| 4 | 注册页面（发 key + 看用量） | #3 | 用户可注册 |
| 5 | OpenClaw Skill | #3 #4 | ClawHub 发布，开始获客 |

### 中期（1-2 月）

| # | 任务 | 说明 |
|---|------|------|
| 6 | Web 前端（React 19 + shadcn） | 核心产品体验 |
| 7 | Electron 打包 | 桌面分发 |
| 8 | 宣传推广 | 博客 + Reddit + Twitter + 中文社区 |

### 远期（验证需求后）

| # | 任务 | 触发条件 |
|---|------|---------|
| 9 | 云托管版（多租户） | 有用户反馈需要随时访问 / 协作 |
| 10 | 协作功能 | 有团队用户需求 |
| 11 | PG + Qdrant + S3 迁移 | SQLite 扛不住（几千用户以上） |
| 12 | 付费套餐 / Stripe 集成 | 免费用户转化率数据出来后定价 |

## 架构演进路径

```
Phase 现在     SQLite + LanceDB + 本地文件 + 自建 vLLM
                        ↓  加 云 Provider 支持
Phase 近期     SQLite + LanceDB + 本地文件 + citemine.cloud API
                        ↓  加 多租户
Phase 中期     SQLite + LanceDB + S3       + citemine.cloud API（单机多租户）
                        ↓  扛不住了再迁移
Phase 远期     PgSQL  + Qdrant   + S3       + citemine.cloud API（分布式）
```

**原则：不提前迁移。每一步都要有真实的用户量/性能瓶颈驱动。**
