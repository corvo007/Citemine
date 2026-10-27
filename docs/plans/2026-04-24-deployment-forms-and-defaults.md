# 部署形态与默认值分层

> 日期：2026-04-24
> 2026-10-27：单用户 Docker 分发已实施并通过容器验证，沿用本地单用户默认值；托管前端、持久化与网络配置见 `2026-10-27-docker-distribution-and-runtime-settings.md`。
> 状态：规划性文档，定义三种部署形态的默认值差异
> 前置：CLAUDE.md 第 17 条原则（能用用户已有条件就优先用——默认值按"谁付代价"决定）
> 关联计划：CLAUDE.md §进行中 "商业模式与分发形态再评估"、`2026-04-24-browser-download-design.md` §4.2

## 1. 问题定义

CiteMine 的设计默认值隐含了"本地单用户"假设——SiliconFlow 作为默认 provider、遥测默认不上报、Zotero 走 localhost、LanceDB 不做去重等。启动商业化时这些默认值可能需要按部署形态重新选择。本文档列出**三种部署形态**的定义，并对每条受部署形态影响的默认值给出对照表，避免未来踩雷。

## 2. 三种部署形态

### 形态 ① 本地开源版（当前）

- 用户在自己电脑装 CiteMine，**所有功能本地运行**
- 用户自配 API key / Embedding / Reranker / OCR provider（或自部署）
- 运营方完全不参与
- 付费点：无（纯开源）
- 数据、计算、存储：**全在本地**

### 形态 ② 本地 + 运营方 API 代理（Open Core 商业层，初期目标）

- 用户在自己电脑装 CiteMine 客户端，**数据 + 计算仍在本地**
- 订阅运营方后，以下 API 调用自动切换到运营方代理：
  - LLM（所有角色）
  - Embedding
  - Reranker
  - OCR（**可选**改用本地 PaddleOCR/MinerU 省额度）
  - 高级 Provider（Elsevier API / Wiley TDM / 期刊质量数据）
- 运营方卖"便利性"：一套订阅代替用户管理所有 API key + 策展数据
- 付费点：订阅制（月/年费，一揽子打包，**不支持混搭**单项）
- 数据、计算、存储：**仍全在用户本地**
- Zotero、Browser Extension、LanceDB 等都和形态 ① 一致

### 形态 ③ 云端全托管（SaaS，不在 0 用户阶段实施）

- 用户只用浏览器访问 web 服务
- 数据、计算、存储：**全部在云端**
- 多租户数据库 + PDF/向量去重 + 集中 OCR
- 付费点：订阅制 + 用量计费
- 架构重写级别的改动

## 3. 默认值对照表

### 有实质差异的（① vs ②，4 条）

| # | 维度 | 形态 ① | 形态 ② | 实现机制 |
|---|------|--------|--------|---------|
| 1 | 默认 LLM / Embedding / Reranker Provider | SiliconFlow（用户 key）| 运营方代理 baseUrl + 订阅 token | 订阅状态 = true 时覆盖 provider 的 baseUrl + apiKey |
| 2 | 遥测默认值 | **opt-out**（不上报） | **默认开**（订阅条款声明） | 订阅流程包含遥测同意；未订阅用户的遥测仍 opt-in |
| 6 | OCR | 用户配 MinerU token 或自部署本地 | 运营方 token（订阅付 MinerU 额度），可选切本地省额度 | 同 #1 的切换机制 + 额外"本地 OCR 模式"开关 |
| 7 | 期刊质量 / 模型能力数据 | bundled 静态文件 | 运营方 CDN 定期更新（订阅拿最新） | 订阅时启动时拉 CDN；未订阅时用 bundled |

### 无差异的（① vs ②，6 条）

| # | 维度 | 结论 |
|---|------|------|
| 3 | 速率控制 | 客户端仍是单用户调参。差异在运营方**服务端**的全局 quota 分配（per-user 配额），不影响客户端 |
| 4 | 错误处理 | 用户端仍 fail fast。运营方侧的 SLA/可用性监控是运营方自己的事 |
| 5 | 存储策略 | ①/② 都本地。形态 ③ 才需要多租户去重 |
| 8 | Zotero 集成 | 都走本地 127.0.0.1:23119 |
| 9 | 日志 | 都本地 pino。差异是"错误是否额外上报 Sentry"——跟 #2 合并处理 |
| 10 | Settings 作用域 | 都是单 SQLite 单用户。形态 ③ 才需要 global/per-user 两层 |

### 形态 ③ 启动前必须答复的问题（不在当前阶段实施）

| # | 问题 | 目前状态 |
|---|------|---------|
| 5 | 多租户存储架构：PDF/OCR/chunks/vectors 共享层 + 用户薄层 | 已在"商业模式再评估"里提及 |
| 10 | Settings 分层：global（运营方配置）+ per-user（用户偏好）| 待设计 |
| 8 | Zotero 集成：Web API？Extension 桥？| 待设计 |
| - | 认证 / 授权 / 账户系统 | 待设计 |
| - | 按使用量计费 vs 固定订阅 | 待选择 |
| - | 数据隐私合规（GDPR / 学术机构审查）| 待评估 |
| - | Browser Extension 模式改变：localhost → 云端 WebSocket | `browser-download-design.md` §6 已记录为开放问题 |

## 4. 形态 ② 实施清单（订阅状态切换）

所有差异点都可抽象为：**"订阅状态布尔值 + Provider 切换层"**。当"订阅激活"为 true 时：

### 切换机制（统一抽象）

```ts
// Settings 新增顶层字段
{
  subscription: {
    active: boolean,
    tier: 'free' | 'pro',         // 初期就 free/pro 两档
    expiresAt: number | null,
    // 运营方下发的配置（订阅激活时由运营方 API 返回并缓存）
    runtimeConfig?: {
      llmProxyBaseUrl: string,
      embeddingProxyBaseUrl: string,
      rerankerProxyBaseUrl: string,
      ocrProxyBaseUrl: string,
      advancedProvidersProxyBaseUrl: string,
      proxyToken: string,          // 订阅 token，服务端签发
    },
  },
}
```

客户端读取 provider 配置时套一层：

```ts
function resolveProvider(provider: Provider, settings: Settings): Provider {
  if (settings.subscription?.active && settings.subscription.runtimeConfig) {
    return {
      ...provider,
      baseUrl: settings.subscription.runtimeConfig.llmProxyBaseUrl,
      apiKey: settings.subscription.runtimeConfig.proxyToken,
    };
  }
  return provider; // 使用用户自配
}
```

### 逐项 TODO

- [ ] **#1 Provider 切换**：`ProviderRegistry.ts` 里所有 provider 查询点套 `resolveProvider()`；settings UI 新增"订阅状态"显示
- [ ] **#2 遥测**：`Telemetry` 模块检查 `subscription.active` 决定默认上报开关；未订阅用户保持 opt-in；订阅用户默认开但仍可关
- [ ] **#6 OCR**：OCR 配置新增 "bundle / local" 二选一；bundle 默认选 + 订阅时；用户可切"local"使用本地部署省额度
- [ ] **#7 静态数据 CDN 更新**：新增定期拉取任务（期刊数据 + 模型能力），订阅才启用；未订阅回落到 bundled 静态文件
- [ ] **账户系统**：登录 / 订阅状态查询 / 续订流程（依赖运营方 billing 系统选型）
- [ ] **运营方服务端**：API 代理层（rate limit + 计费 + 审计日志）—— 这是独立的工程，不在 CiteMine 客户端内

## 5. 设计原则提示

启动形态 ② 实施前，把所有新增配置项过一遍 CLAUDE.md 第 17 条的三问 checklist：

1. 用户已有什么条件？（用户 key / 用户本地 GPU / 用户 institutional 订阅...）
2. 用这条件有什么额外风险？
3. 代价归属在哪一边？

确认每个新配置的默认值选择是**符合这三问的结果**，而不是"抄一份本地版的默认值"。

## 6. 信息来源

- CLAUDE.md 第 17 条原则（2026-04-24）
- `docs/plans/2026-04-24-browser-download-design.md` §3.8、§4.2.1 — 按部署形态分的 Provider 优先级，为本文档提供了具体案例
- 用户决策（2026-04-24）：
  - "运营方 API 包括我们现在开发的所有 API，然后必须打包"
  - "初期先做 2 吧"（形态 ②）
  - "OCR 可以本地处理减少成本"
