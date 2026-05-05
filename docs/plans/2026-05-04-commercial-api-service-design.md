# CiteMine 商业 API 服务设计文档

> 日期：2026-05-04
> 状态：设计完成，待实施
> 前置依赖：前端基本完成后启动
> 关联文档：`docs/research/2026-04-10-commercial-model-revision.md`、`docs/plans/2026-04-24-deployment-forms-and-defaults.md`

## 1. 问题定义

CiteMine 当前是纯本地架构：客户端直接调 SiliconFlow 等通用 LLM API（发送完整 prompt），直接调学术 API（PubMed/S2/OpenAlex）。商业化需要一个云端 API 服务层，提供：

1. **Prompt 保护**——提示词模板是核心 IP，不应暴露在客户端代码中
2. **防滥用**——防止用户利用学术订阅的 LLM quota 做无关用途（聊天/翻译/写作）
3. **服务端迭代**——prompt 优化只需更新服务端，无需客户端发版
4. **统一计费**——一个订阅覆盖 LLM + Embedding + Reranker + OCR + 学术 API

成功标准：客户端改动最小化（只改 baseUrl + 删除 prompt 合成代码），服务端无状态，用 Go 实现高性能低内存。

## 2. 调研发现

### 2.1 开源 LLM 网关生态

| 项目 | 定位 | 技术栈 | 与 CiteMine 适配度 |
|------|------|--------|-------------------|
| **One-API** | 通用 LLM API 网关（渠道管理+计费+用户管理） | Go + MySQL/SQLite/Postgres | **高**：成熟的 auth/billing/admin UI，15k+ star |
| **New-API** | One-API 社区 Fork（+Midjourney+更好 UI） | Go + MySQL/Postgres | 中：功能更多但偏离学术场景 |
| **Sub2API** | 订阅拼车平台（拆分 Claude Code 订阅给多人） | Go + Postgres + Redis | **低**：核心设计围绕 quota distribution，不匹配 |
| **LiteLLM** | Python SDK + Proxy Server | Python | 不考虑：Python 栈，性能不满足 |

**结论**：Fork One-API 作为底座。它的 auth + billing + admin UI + 渠道管理是成熟组件，CiteMine 只需在请求链路中加一层 prompt 合成拦截。

### 2.2 CiteMine Prompt 模块盘点

服务端需要移植的所有 prompt 模板：

**快搜（2 个模块，~262 行模板）**：

| 模块 | 源文件 | Builder 函数 | 客户端 params |
|------|--------|-------------|--------------|
| Planner | `PlannerPrompt.ts` | `buildPlannerSystemPrompt` | `{ question, libraryLanguages? }` |
| Answer（system） | `AnswerPrompt.ts` | `buildSystemPrompt` | `{ customPrompt? }` |
| Answer（user） | `AnswerPrompt.ts` | `buildUserPrompt` | `{ evidence[], plan, docMeta, metadataFallbacks?, searchContext? }` |

**Deep Research（10+ 个模块，~700+ 行模板）**：

| 模块 | 源文件 | Builder 函数 | 客户端 params |
|------|--------|-------------|--------------|
| Coordinator | `DeepResearch/Prompts.ts` | `buildCoordinatorPrompt` | `{ }` (无参，currentYear 服务端注入) |
| Researcher | `DeepResearch/Prompts.ts` | `buildResearchAgentPrompt` | `{ maxSteps }` |
| Evaluator（system） | `DeepResearch/Prompts.ts` | `buildEvaluatorPrompt` | `{ }` |
| Evaluator（user） | `DeepResearch/Evaluator.ts` | `formatEvaluatorTask` | `{ question, agentStatuses[] }` |
| Writer（section system） | `DeepResearch/Prompts.ts` | `buildWriterSectionPrompt` | `{ }` |
| Writer（section user） | `DeepResearch/Writer.ts` | inline | `{ question, handoff, outline, sections[], currentSection }` |
| Writer（outline） | `DeepResearch/Writer.ts` | `generateOutline` | `{ question, handoff }` |
| Writer（abstract） | `DeepResearch/Writer.ts` | `generateAbstract` | `{ question, sections[] }` |
| Writer（revision） | `DeepResearch/Prompts.ts` | `buildRevisionPrompt` | `{ question, sections[], reviewerFeedback }` |
| Reviewer | `DeepResearch/Prompts.ts` | `buildReviewerPrompt` | `{ question, sections[], abstract }` |
| Context Compaction | `DeepResearch/ContextCompression.ts` | `COMPACTION_PROMPT` | `{ historyText }` |

### 2.3 LLM 调用方式盘点

客户端当前使用 4 种 LLM 调用模式，全部需要服务端支持：

| 调用模式 | 用途 | OpenAI 兼容格式 |
|---------|------|----------------|
| `chatComplete` | Planner（非流式，收集完整 JSON） | `/v1/chat/completions` stream=false |
| `streamChat` | Answer（流式回答） | `/v1/chat/completions` stream=true |
| `streamChatWithHistory` | Writer agent（带历史的流式） | `/v1/chat/completions` stream=true + messages[] |
| `chatWithTools` | DR agent loop（tool calling） | `/v1/chat/completions` + tools[] + tool_choice |

## 3. 设计讨论过程

### 3.1 为什么不用 Sub2API / New-API

Sub2API 的核心场景是"拼车"——把别人的订阅拆给多人用（quota distribution + mid-session 拦截 + service tier 策略）。CiteMine 是自己做 provider，不是转售订阅。定位根本不匹配。

New-API 是 One-API 的 Fork，加了 Midjourney 和更好的 UI。但 Midjourney 与学术场景无关，额外功能增加维护负担。One-API 更稳定、更简洁。

### 3.2 为什么不用纯 TS 自建

服务端是独立部署在租用服务器上的 Web 服务，性能和内存是首要考量。Go 在 API 网关场景下远优于 Node.js（内存占用低一个数量级，并发性能高）。且 One-API 的 auth + billing + admin UI 代码量约 10000+ 行，自建是造轮子。

### 3.3 服务端合成 prompt 的三重价值

用户提出的核心设计——客户端不发完整 prompt，只发参数 dict，服务端合成后调 LLM。三重价值：

1. **Prompt 保护**：提示词模板是持续迭代的核心 IP，不暴露在客户端代码中
2. **防滥用**：用户只能发结构化参数，无法注入任意 system prompt 把学术 LLM quota 用于通用聊天。即使尝试在 `question` 字段做 prompt injection：(a) 92 行领域 system prompt 稀释注入效果 (b) 要求结构化 JSON 输出，非预期内容过不了 Zod 验证 (c) 即使绕过，输出是乱 JSON，攻击者 ROI 极低
3. **服务端迭代**：prompt 优化只改服务端 Go 模板，客户端零更新

### 3.4 计费时机：上游返回即扣费

用户明确：**上游 LLM 开始返回数据的那一刻就扣费**，无关后续客户端是否断连、Zod 验证是否通过、请求是否被取消。原因：上游 LLM 已经产生了成本（token 已消耗），这个成本不应由运营方承担。

实现：Go 拿到上游第一个 chunk（流式）或完整响应（非流式）后立刻写 billing record，然后再转发给客户端。

### 3.5 DR 编排留在客户端

DR 的多 agent 循环（Coordinator → Researcher → Evaluator → Writer → Reviewer）是复杂的有状态编排。如果搬到服务端需要管理长连接、任务状态、超时恢复等，复杂度剧增。

用户的设计：**编排逻辑留在客户端，每一步 agent 调用都是一次独立的流式请求**。服务端仍然是无状态的"模板引擎 + 流式代理"——收到 `model: "citemine-researcher"` + params → 合成 prompt → 流式调 LLM → 流式返回。服务端不知道也不需要知道 DR 的整体进度。

### 3.6 学术 API 透传

学术 API（PubMed/S2/OpenAlex）作为透传代理。客户端的请求原样转发到上游，服务端只做：auth 验证 + rate limit + 计费。不修改请求或响应内容。

### 3.7 只做学术，不做通用 LLM 中转

用户明确：**不暴露通用 `/v1/chat/completions` 端点**。只接受 `citemine-*` model ID，所有其他 model ID 拒绝。这既简化架构，也避免成为另一个 OpenRouter 竞品。

## 4. 设计方案

### 4.1 总体架构

```
客户端（本地运行）                         服务端（云端部署）
┌─────────────────────┐                  ┌─────────────────────────────┐
│ CiteMine App        │                  │ One-API Fork (Go)           │
│                     │                  │                             │
│ DR 编排逻辑         │  改 baseUrl       │ Auth + Quota + Admin UI     │
│ 检索管线            │ ──────────────>   │           │                 │
│ 本地 SQLite/LanceDB │  params dict     │   ┌───────▼──────────┐      │
│                     │  (非完整 prompt)  │   │ Model Router     │      │
│ 删除:               │                  │   │                  │      │
│  - PlannerPrompt.ts │  <──────────────  │   │ citemine-* →     │      │
│  - AnswerPrompt.ts  │  流式 LLM 响应    │   │   Prompt Synth   │      │
│  - DR Prompts.ts    │                  │   │   → 上游 LLM     │      │
│  - ...              │                  │   │                  │      │
│                     │  学术 API 请求     │   │ academic/* →     │      │
│                     │ ──────────────>   │   │   透传代理       │      │
│                     │  <──────────────  │   │   → PubMed/S2/OA │      │
│                     │  学术 API 响应     │   └──────────────────┘      │
└─────────────────────┘                  │                             │
                                         │ Billing: 上游返回即扣费     │
                                         └─────────────────────────────┘
                                                    │
                                         ┌──────────▼──────────┐
                                         │ 上游服务             │
                                         │ - SiliconFlow / DS   │
                                         │ - PubMed / S2 / OA   │
                                         └─────────────────────┘
```

### 4.2 请求格式（魔改 OpenAI 格式）

**LLM 请求**——与 OpenAI `/v1/chat/completions` 格式兼容，但 `messages` 内容是 params dict 而非完整 prompt：

```json
POST /v1/chat/completions
{
  "model": "citemine-planner",
  "stream": true,
  "messages": [
    {
      "role": "user",
      "content": "{\"question\":\"CRISPR base editing in clinical trials\",\"libraryLanguages\":{\"en\":50,\"zh\":30}}"
    }
  ]
}
```

**服务端处理流程**：

```
1. Auth: 验证 API key → 检查 quota
2. Route: 解析 model ID → 查找 prompt 模板
3. Extract: 从 messages[0].content 解析 params dict
4. Validate: 用 Go 版 schema 验证 params（字段类型+长度限制）
5. Synthesize: 用模板 + params 合成完整 system prompt + user message
6. Forward: 调上游 LLM（SiliconFlow/DeepSeek/OpenAI）
7. Bill: 上游开始返回 → 立刻写 billing record
8. Stream: 流式返回给客户端（格式与 OpenAI SSE 一致）
```

**Tool calling 请求**（DR agent loop）——直接透传 tools[] 和 tool_choice，只替换 messages 中的 system prompt：

```json
POST /v1/chat/completions
{
  "model": "citemine-researcher",
  "stream": true,
  "messages": [
    { "role": "system", "content": "{\"maxSteps\":15}" },
    { "role": "user", "content": "..." },
    { "role": "assistant", "content": "...", "tool_calls": [...] },
    { "role": "tool", "content": "..." }
  ],
  "tools": [...],
  "tool_choice": "auto"
}
```

服务端只替换 `messages[0]`（system role）的 content 为合成后的完整 system prompt，其余 messages 原样透传。这样 DR 的多轮对话历史不需要服务端管理。

**学术 API 请求**——纯透传：

```
POST /v1/academic/pubmed/search
POST /v1/academic/s2/search
POST /v1/academic/openalex/works
...

→ 服务端：auth + rate limit → 原样转发 → 原样返回
```

### 4.3 Model ID 映射表

| Model ID | 模板函数（Go 移植自 TS） | 调用模式 | 上游路由 |
|----------|------------------------|---------|---------|
| `citemine-planner` | `BuildPlannerSystemPrompt` | chatComplete (非流式) | Planner LLM（便宜模型） |
| `citemine-answer` | `BuildAnswerSystemPrompt` + `BuildAnswerUserPrompt` | streamChat (流式) | Answer LLM |
| `citemine-coordinator` | `BuildCoordinatorPrompt` | chatWithTools (tool calling) | DR LLM |
| `citemine-researcher` | `BuildResearchAgentPrompt` | chatWithTools | DR LLM |
| `citemine-evaluator` | `BuildEvaluatorPrompt` | chatWithTools | DR LLM |
| `citemine-evaluator-task` | `FormatEvaluatorTask`（user msg） | chatComplete | DR LLM |
| `citemine-writer-outline` | `BuildWriterOutlinePrompt` | chatComplete | DR LLM（贵模型） |
| `citemine-writer-section` | `BuildWriterSectionPrompt` | streamChatWithHistory | DR LLM（贵模型） |
| `citemine-writer-abstract` | `BuildWriterAbstractPrompt` | chatComplete | DR LLM |
| `citemine-writer-revision` | `BuildRevisionPrompt` | streamChatWithHistory | DR LLM |
| `citemine-reviewer` | `BuildReviewerPrompt` | chatComplete | DR LLM |
| `citemine-compaction` | `CompactionPrompt`（常量） | chatComplete | Summarizer LLM（便宜模型） |

One-API 的渠道管理在此处发挥价值：不同 `citemine-*` model 可路由到不同上游渠道（planner/compaction 用便宜模型，writer 用贵模型），利用 One-API 已有的模型映射 + 渠道优先级功能。

### 4.4 防滥用机制

四层防御：

| 层 | 机制 | 防御目标 |
|---|------|---------|
| 1. 结构约束 | 只接受 params dict，不接受自定义 system prompt | 杜绝"替换 prompt 做通用聊天" |
| 2. Prompt 稀释 | 领域 prompt 92-325 行 >> 用户输入的几十字 | 降低 injection 成功率 |
| 3. 输出验证 | 服务端可选验证输出格式（结构化 JSON） | 非预期输出 = 攻击者浪费钱 |
| 4. 用量监控 | 请求频率 + 用量异常检测 | 发现异常行为封号 |

注：即使 prompt injection "成功"，输出是乱 JSON 或报 400——攻击者的 ROI 远低于直接买通用 LLM 中转（¥0.001/次）。

### 4.5 计费模型

**计费时机**：上游 LLM/API 开始返回数据时立刻计费，与客户端后续行为无关。

**计费粒度**（初期简化）：

| 服务 | 计费单位 | 备注 |
|------|---------|------|
| LLM 调用（快搜/DR） | token 数（按上游返回的 usage） | 不同 model ID 可设不同倍率 |
| 学术 API 代理 | 请求次数 | 每次透传请求计 1 次 |
| Embedding | token 数 | 同 LLM |
| Reranker | 请求次数 × 文档数 | 同上游计费方式 |

**One-API 已有的计费能力**：token 额度管理、兑换码、用户分组倍率、使用统计 Dashboard。直接复用。

### 4.6 客户端改动清单

```
改动：
  1. baseUrl 配置：增加"云端 API"选项 → 指向 api.citemine.cloud
  2. API key：增加 CiteMine 服务 API key 字段
  3. LLM 调用层：发 params dict 而非完整 prompt（改 chatComplete/streamChat 的调用方式）

删除（移到服务端）：
  - src/Services/Query/PlannerPrompt.ts（模板内容）
  - src/Services/Query/AnswerPrompt.ts（模板内容）
  - src/Services/Query/DeepResearch/Prompts.ts（全部 6 个 builder）
  - src/Services/Query/DeepResearch/Writer.ts 中的 inline prompt
  - src/Services/Query/DeepResearch/Evaluator.ts 中的 inline prompt
  - src/Services/Query/DeepResearch/ContextCompression.ts 中的 COMPACTION_PROMPT

保留不动：
  - DR 编排逻辑（Coordinator/Researcher/Evaluator/Writer/Reviewer loop）
  - 检索管线（FTS + ANN + RRF + Reranker blending）
  - 本地存储（SQLite + LanceDB）
  - 前端 UI
  - Tool calling 的 tool 定义和执行逻辑
```

### 4.7 One-API Fork 改动清单

在 One-API 基础上需要增加的代码：

| 模块 | 说明 | 估计代码量 |
|------|------|-----------|
| Prompt 模板注册表 | Go 版 prompt builder 函数，从 TS 移植 | ~1000 行（模板文本为主） |
| Model Router 拦截 | `citemine-*` model 走自定义 handler，解析 params → 合成 prompt → 转发 | ~300 行 |
| Params Schema 验证 | Go 结构体 + 验证（替代 Zod） | ~200 行 |
| 学术 API 代理路由 | `/v1/academic/*` 透传 + auth + rate limit | ~300 行 |
| 计费拦截 | 上游返回即扣费逻辑（修改现有 relay 链路） | ~100 行 |
| 删减 | 移除 Midjourney、通用模型路由等不需要的功能 | 减法 |
| **总计新增** | | **~1900 行** |

### 4.8 部署架构

```
VPS / Cloud VM
├── One-API Fork (Go binary)
│   ├── HTTP :3000 (API + Admin UI)
│   ├── Postgres（用户/billing/渠道数据）
│   └── Redis（可选，缓存 + rate limit）
├── Nginx (反向代理 + TLS)
└── 域名：api.citemine.cloud
```

单机部署即可。One-API 本身是单二进制，资源占用极低。后续用户量增长可水平扩展（One-API 支持 master/slave 多机部署）。

## 5. 实施路线图

### Phase 1: MVP（最小可运营版本）

**范围**：快搜 API（Planner + Answer）+ 学术 API 代理
**改动量**：~800 行 Go + 客户端适配
**验证标准**：客户端改 baseUrl 后快搜功能正常，计费正确

1. Fork One-API，搭建开发环境
2. 移植 `BuildPlannerSystemPrompt`、`BuildAnswerSystemPrompt`、`BuildAnswerUserPrompt` 到 Go
3. 实现 `citemine-planner` 和 `citemine-answer` 的 model router 拦截
4. 实现学术 API 代理路由（PubMed/S2/OpenAlex）
5. 修改计费逻辑（上游返回即扣费）
6. 客户端适配：baseUrl 切换 + LLM 调用层发 params dict
7. 端到端测试

### Phase 2: DR 支持

**范围**：全部 DR prompt 模板 + tool calling 透传
**改动量**：~800 行 Go
**验证标准**：客户端 DR 全流程走云端 API 正常完成

1. 移植全部 DR prompt builder 到 Go
2. 实现 tool calling 请求的 system prompt 替换逻辑
3. 实现 `streamChatWithHistory` 模式的 messages 处理
4. 端到端 DR 测试

### Phase 3: 运营就绪

**范围**：用户注册流程 + 定价 + 文档
**改动量**：One-API 配置 + 运营侧

1. 配置 One-API 用户注册 + 兑换码
2. 设定定价和 quota
3. API 文档（params dict 格式说明）
4. 部署到生产环境

## 6. 开放问题

1. **Embedding / Reranker / OCR 代理**——这些也走服务端代理吗？还是客户端直接调 SiliconFlow？如果走服务端需要额外的代理路由。
2. **Prompt 版本管理**——prompt 模板如何版本化？客户端不同版本可能期望不同的 params schema。需要考虑向前兼容。
3. **定价策略**——按 token（实际消耗）还是按请求次数（简单透明）？不同 citemine-* model 的倍率如何设定？
4. **学术 API 的计费**——透传 PubMed/S2/OpenAlex 这些本身是免费 API，代理它们是否收费？如果不收费，如何防止被当作免费代理滥用？
5. **客户端开源版与商业版的代码分支策略**——是条件编译（同一份代码，编译时选择本地/云端模式）还是两个分支？

## 7. 信息来源

**开源 LLM 网关调研：**
- [One-API GitHub (songquanpeng/one-api)](https://github.com/songquanpeng/one-api) — 15k+ star，Go + MySQL/SQLite/Postgres
- [Sub2API GitHub (Wei-Shaw/sub2api)](https://github.com/Wei-Shaw/sub2api) — AI 订阅拼车平台，Go + Postgres + Redis
- [One-API vs New-API 对比 (AtomGit)](https://gitcode.csdn.net/69b1090054b52172bc60822e.html) — 2026 年选型分析
- [大模型 API 中转平台选型指南 (SegmentFault)](https://segmentfault.com/a/1190000047680193) — One-API / LiteLLM / OpenRouter 对比
- [One-API 搭建教程 (腾讯云)](https://cloud.tencent.com/developer/article/2533593) — 功能架构详解

**项目内部文档：**
- `docs/research/2026-04-10-commercial-model-revision.md` — 商业模式修正（代码开源 + 服务分层）
- `docs/plans/2026-04-24-deployment-forms-and-defaults.md` — 三种部署形态定义
- `docs/plans/2026-04-09-distribution-design.md` — 分发设计（CITEMINE_API_KEY）

**Prompt 模块源码（移植基准）：**
- `src/Services/Query/PlannerPrompt.ts` — 92 行模板
- `src/Services/Query/AnswerPrompt.ts` — 170 行模板
- `src/Services/Query/DeepResearch/Prompts.ts` — 645 行模板（6 个 agent）
- `src/Services/Query/DeepResearch/Writer.ts` — inline prompt (~85 行)
- `src/Services/Query/DeepResearch/Evaluator.ts` — inline prompt (~16 行)
- `src/Services/Query/DeepResearch/ContextCompression.ts` — 35 行常量

**用户领域知识：**
- "防止滥用比 prompt 保护更重要"——结构化参数 + 领域 prompt 稀释 + JSON 输出验证 = 三层天然防御
- "上游返回即扣费"——与电信计费逻辑一致，成本由产生方承担
- "DR 编排留客户端"——服务端保持无状态，每次请求独立
- "只做学术不做通用中转"——专注垂直领域，不与 OpenRouter 竞争
