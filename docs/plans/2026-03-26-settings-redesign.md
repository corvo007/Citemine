# Settings 系统重构设计

> 日期：2026-03-26
> 状态：设计确认，待实施
> 前置依赖：无（可与前端开发并行）
> 关联文档：`docs/plans/2026-03-18-frontend-preliminary.md`（前端选型）

## 1. 设计讨论过程

### Session 1 [2026-03-26]

> 本节记录从 DR 优化讨论中衍生出的 Settings API 重构决策链，保留推理链条和关键洞察。

### 1.1 模型上下文窗口追踪需求

DR 优化过程中需要追踪每个 agent 的 context window 占用率（用于触发压缩）。发现当前 `LlmProvider` 类型只有 `maxTokens`（output 上限），没有 context window size。需要从外部数据源获取模型能力信息。

决策：从 LiteLLM 的 `model_prices_and_context_window.json`（~1000+ 模型）lazy-fetch + 内存缓存，作为 model name → context window / pricing 的查询源。已实现 `Lib/ModelCapabilities.ts`。

### 1.2 请求模型名 vs 底层模型名

用户指出："得区分请求模型和底层模型，比如中转站名字叫【特价】gemini-3-pro，需要按这个名字请求，但是实际上是 gemini-3-pro-preview 这类的。"

这揭示了一个之前未考虑的层次：
- `model`（请求用）：发给 API 的名字，可能是中转站自定义的
- `baseModel`（查能力用）：真实模型名，用于 litellm 查 context window / pricing

决策：在 `llmModelSchema` 和 `llmProviderSchema` 上加 `baseModel?: string` 可选字段。已实现。

### 1.3 连接 ID 自动生成

用户说："链接ID应该是底层自动分配的吧，我可以给 provider 取名字，然后 model 也有两个名字。"

当前 `providers.json` 里 connection 和 model 的 key 既当 ID 又当名字（如 `"openai_proxy"`），前端做的时候需要分开。于是在 schema 上加了 `name` 可选字段，并讨论谁来生成 ID。

决策：后端生成 ID（`crypto.randomUUID()`），理由：
- 前端不需要额外引 nanoid
- 多端（桌面 + Web）格式一致
- ID 冲突检测在后端更可靠

我实现了 `POST /api/settings/connections` 和 `POST /api/settings/models` 两个单条 CRUD 端点。

### 1.4 API 端点膨胀问题

梳理全部 API 后发现 settings 下挂了 5 个 POST 端点，其中 `POST /providers`（全量覆盖）和 `POST /connections` / `POST /models`（单条 CRUD）功能重叠。用户说"直接删了吧"，删掉了全量覆盖端点。

但随后用户指出："你考虑一下后面前端UI怎么设计，怎么修改，怎么对应后端API呢，这是有点太复杂了。" 我提议把 connections + models 合并成一个 action+target 端点，用户否决："你把它改成 action 和 target 也没有降低复杂度。"

**关键洞察：问题不是 API 格式，而是数据模型太分散。** connection 和 model 分离存储导致前端需要理解两层引用关系（connectionId），而用户心智模型是"一个 LLM 服务"。

### 1.5 Cherry Studio 调研

用户建议调研 Cherry Studio 的设计。克隆仓库后发现其核心数据模型：

```typescript
// Cherry Studio: Provider 是一个整体
type Provider = {
  id: string          // uuid，前端生成（纯桌面应用）
  name: string        // 用户取的名字
  type: ProviderType  // "openai" | "anthropic" | "gemini" | ...
  apiKey: string
  apiHost: string
  models: Model[]     // 模型直接嵌在 provider 里
  enabled?: boolean
}
```

**关键设计发现：**
1. **Provider = 连接 + 模型列表**，不分离存储。一个 Provider 就是用户心智中的"一个 LLM 服务"
2. **没有"保存"按钮**——改了立即生效（Redux dispatch + debounce）
3. **模型嵌在 Provider 里**——`models: Model[]`，不需要 connectionId 引用
4. **UI 是左右分栏**——左边 Provider 列表（可拖拽排序），右边选中 Provider 的详情（API Key + Host + 模型列表）

### 1.6 其他设置的组织方式

用户问"那其他设置呢"。Cherry Studio 的设置页面是**按功能分页**的独立设置区：

- 模型服务（Provider 列表）
- 默认模型（角色分配）
- 通用（语言/主题/代理）
- 数据（备份/导入/导出）
- 网络搜索
- 文档处理
- ...

每个页面**独立保存**，不是统一"保存"按钮。这映射到 API 就是：每个页面对应一个 POST 端点，只发该页面的数据。

用户确认："这样简单很多。" 然后说"写个计划文档直接开干吧"。

### 1.7 需要回滚的代码

今天讨论过程中写的 connections/models CRUD 端点与新方向（Provider 合并）冲突，需要回滚：
- `Routes/Settings.ts`：`POST /connections`、`POST /models` 端点
- `Services/Settings.ts`：`addConnection`/`updateConnection`/`removeConnection`/`addModel`/`updateModel`/`removeModel`
- `Types/Settings.ts`：`connectionActionSchema`、`modelActionSchema`

保留的改动：
- `Types/Settings.ts`：`name` 字段（会演进为 Provider.name）、`baseModel` 字段（保持）
- `Lib/ModelCapabilities.ts`：litellm 模型能力查询（保持）
- `AgentLoop.ts`：context window 追踪（保持）

---

## 2. 新数据模型

### 2.1 LLM Provider（合并 connection + model）

```typescript
// 一个 Provider = 一个 API 连接 + N 个模型
const llmProviderConfigSchema = z.object({
  id: z.string(),                    // 后端生成 "prov_" + 8位UUID
  name: z.string(),                  // 用户取的名字（如 "我的中转站"）
  type: z.enum(["openai", "anthropic", "gemini"]),
  apiHost: z.string().url(),
  apiKey: z.string().default(""),
  enabled: z.boolean().default(true),
  models: z.array(llmModelEntrySchema),
});

const llmModelEntrySchema = z.object({
  id: z.string(),                    // 模型 ID（如 "gemini_pro"），后端生成 "model_" + 8位UUID
  name: z.string(),                  // 显示名（如 "Gemini Pro"）
  model: z.string(),                 // 请求用的模型名（发给 API）
  baseModel: z.string().optional(),  // 真实模型名（查 litellm 能力用，默认=model）
  maxTokens: z.number().default(4096),
  temperature: z.number().default(0.3),
});
```

### 2.2 角色分配（预设里引用模型）

预设中的角色→模型映射改为引用 `providerId:modelId` 复合键：

```typescript
const roleAssignmentsSchema = z.object({
  planner: z.string(),        // "prov_a1b2:model_x1y2"
  classifier: z.string(),     // 可能废弃（LLM filter 已改为 reranker）
  answer: z.string(),
  deepResearch: z.object({
    coordinator: z.string(),
    researcher: z.string(),
    evaluator: z.string(),
    writer: z.string(),
  }),
});
```

### 2.3 Settings 整体结构

```typescript
interface Settings {
  // Per-page sections (each has independent POST endpoint)
  providers: LlmProviderConfig[];          // POST /api/settings/providers
  search: SearchConfig;                     // POST /api/settings/search
  fulltext: FullTextConfig;                 // POST /api/settings/fulltext
  embedding: EmbeddingConfig;              // POST /api/settings/embedding
  reranker: RerankerConfig;                // POST /api/settings/reranker
  ocr: OcrConfig;                          // POST /api/settings/ocr
  retrieval: RetrievalConfig;             // POST /api/settings/retrieval
  presets: PresetConfig;                   // POST /api/settings/presets
}
```

## 3. API 设计

### 3.1 端点清单

```
GET  /api/settings                 ← 读全部（前端一次加载，路由分发到各页面）
POST /api/settings/providers       ← LLM 服务列表（Provider[] 整体覆盖）
POST /api/settings/search          ← 搜索引擎（开关 + API key）
POST /api/settings/fulltext        ← 全文获取（Unpaywall/SciHub/Elsevier）
POST /api/settings/embedding       ← 嵌入模型配置
POST /api/settings/reranker        ← 重排模型配置
POST /api/settings/ocr             ← OCR provider 配置
POST /api/settings/retrieval       ← 检索参数（RRF 权重/topK/过滤）
POST /api/settings/presets         ← 预设 CRUD（action-based: list/apply/save/delete）
```

### 3.2 Provider POST 规则

- Body 是 `Provider[]` 完整数组
- 前端 GET → 用户在 UI 上增删改 → POST 整个数组
- 新增的 Provider/Model 没有 `id` 字段 → 后端生成
- 已有的 Provider/Model 带 `id` → 后端更新
- 后端返回带完整 `id` 的数组

```typescript
// POST /api/settings/providers
// Request body:
[
  {
    // 已有 provider（有 id → 更新）
    id: "prov_a1b2c3d4",
    name: "我的中转站",
    type: "openai",
    apiHost: "https://api3.wlai.vip/v1",
    apiKey: "sk-...",
    enabled: true,
    models: [
      { id: "model_x1y2z3", name: "Gemini Pro", model: "gemini-3.1-pro-preview", maxTokens: 32768 },
      { name: "Flash Lite", model: "gemini-3.1-flash-lite-preview", maxTokens: 8192 },  // 没有 id → 新增
    ]
  },
  {
    // 新增 provider（没有 id → 后端生成）
    name: "本地 Ollama",
    type: "openai",
    apiHost: "http://localhost:11434/v1",
    models: [{ name: "Qwen3", model: "qwen3:32b", maxTokens: 8192 }]
  }
]

// Response: 同结构，所有 id 已填充
```

### 3.3 其他 POST 规则

Search / FullText / OCR / Embedding / Reranker / Retrieval 都是**完整对象覆盖**：

```typescript
// POST /api/settings/search
{
  providers: [
    { provider: "semantic_scholar", enabled: true, apiKey: "..." },
    { provider: "crossref", enabled: true },
    // ...
  ]
}
```

前端每个页面一个"保存"按钮 → 发一个 POST → 只保存该页面的数据。

## 4. 前端设置页面 UI

### 4.1 整体布局（Cherry Studio 风格）

```
┌──────────────┬─────────────────────────────────────────┐
│ 设置导航      │  内容区                                  │
│              │                                          │
│ ☁️ LLM 服务  │  [根据左侧选择显示对应页面]               │
│ 🔍 搜索引擎  │                                          │
│ 📄 全文获取   │                                          │
│ 🤖 嵌入&重排  │                                          │
│ 📷 OCR       │                                          │
│ ⚙️ 检索参数   │                                          │
│ 🎨 预设      │                                          │
└──────────────┴─────────────────────────────────────────┘
```

### 4.2 LLM 服务页面（核心页面，Cherry Studio 风格）

```
┌──────────────────┬──────────────────────────────────────┐
│ Provider 列表     │  我的中转站                  [开关]   │
│                   │  ─────────────────────────────────   │
│ 🟢 我的中转站     │  类型: OpenAI 兼容                   │
│    本地 Ollama    │  API Key: sk-****          [检测]   │
│                   │  API Host: https://api3...          │
│                   │  ─────────────────────────────────   │
│                   │  模型列表                            │
│                   │  ├ Gemini Pro       gemini-3.1-pro  │
│                   │  ├ Flash Lite       gemini-3.1-flash│
│                   │  └ [+ 添加模型]                      │
│ [+ 添加服务]      │                            [保存]   │
└──────────────────┴──────────────────────────────────────┘
```

### 4.3 其他页面（简单表单）

搜索引擎、全文获取、OCR 等页面是简单的开关 + API Key 表单，底部一个"保存"按钮。

## 5. 迁移方案

### 5.1 从当前 schema 迁移

当前（分离）：
```json
{
  "llmConnections": {
    "gemini_proxy": { "provider": "gemini", "baseUrl": "...", "apiKey": "..." }
  },
  "llmModels": {
    "gemini_pro": { "connectionId": "gemini_proxy", "model": "gemini-3.1-pro-preview", ... }
  }
}
```

目标（合并）：
```json
{
  "providers": [
    {
      "id": "prov_...",
      "name": "gemini_proxy",
      "type": "gemini",
      "apiHost": "...",
      "apiKey": "...",
      "models": [
        { "id": "model_...", "name": "gemini_pro", "model": "gemini-3.1-pro-preview", ... }
      ]
    }
  ]
}
```

迁移逻辑：按 connectionId 分组 models → 每组生成一个 Provider → 自动生成 id。

### 5.2 DB 迁移

`settings` 表存的是 JSON blob。迁移时：
1. 读出 JSON
2. 按新 schema 转换
3. 写回

旧 `presets` 表中的 role assignments 也需要从 `modelId` 改为 `providerId:modelId` 复合键。

## 6. 实施步骤

### Phase 1: 回滚 + Provider 数据模型（后端）

1. 回滚今天加的 connections/models CRUD 端点（Routes + Services + Types）
2. 定义新的 `llmProviderConfigSchema` + `llmModelEntrySchema`
3. 写迁移函数：旧 `llmConnections` + `llmModels` → 新 `providers[]`
4. `resolveModel()` 适配新数据结构
5. `providers.json` 格式迁移
6. 确保 `tsc` 通过 + 现有功能不受影响

### Phase 2: 拆分 Settings POST 端点（后端）

1. 按页面拆分 save 函数：`saveProviders()`, `saveSearch()`, `saveFulltext()` 等
2. 新增对应 route 端点
3. Provider POST 处理 ID 生成逻辑（有 id → 更新，无 id → 生成）
4. 删除旧的 `GET /providers`、`GET /globals`（统一用 `GET /settings`）

### Phase 3: 前端设置页面

1. 左侧导航 + React Router 按页面路由
2. LLM 服务页面（Cherry Studio 风格左右分栏）
3. 其他设置页面（简单表单 + 保存按钮）
4. Zustand store 管理设置状态

## 7. 开放问题

1. **classifier role 是否废弃？** — LLM filter 已改为 reranker，classifier 的 API key 检查已删除，但 settings schema 和 preset 里还有这个 role。Provider 合并时是否顺便删除？
2. **Embedding / Reranker 是否也合并到 Provider？** — 当前 embedding 和 reranker 各自有独立的 connection + model 配置。是否也用 Provider 模型包含？Cherry Studio 没有这个问题（它不管 embedding）。暂定：保持独立，因为 embedding/reranker 是固定的基础设施（通常只有一个），不像 LLM 可能有多个 provider。
3. **auto-save 还是手动保存？** — Cherry Studio 用 auto-save（每次 onChange 立即持久化）。我们是 C/S 架构，每次 onChange 都发 POST 太频繁。暂定：手动保存（页面底部"保存"按钮），但可以加 debounce auto-save 作为增强。
4. **presets/providers.json 是否保留？** — 迁移后 providers.json 格式变了。是否保留作为初始化 seed，还是改用新格式？暂定：迁移为新格式，保留 seed 功能。

## 8. 信息来源

- [Cherry Studio GitHub 仓库](https://github.com/CherryHQ/cherry-studio) — 源码分析，核心类型定义 `src/renderer/src/types/provider.ts`、UI 组件 `src/renderer/src/pages/settings/ProviderSettings/`
- [Cherry Studio 官方文档 - Model Service Settings](https://docs.cherry-ai.com/docs/en-us/pre-basic/settings/providers) — Provider 配置流程
- [Cherry Studio 官方文档 - Custom Provider](https://docs.cherry-ai.com/docs/en-us/pre-basic/providers/zi-ding-yi-fu-wu-shang) — 自定义 Provider 字段说明
- [DeepWiki - Cherry Studio LLM Integration](https://deepwiki.com/CherryHQ/cherry-studio/4-llm-integration) — 架构分析
- [LiteLLM model_prices_and_context_window.json](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json) — 模型能力数据源（~1000+ 模型）
- 项目 CLAUDE.md — 现有 Settings 架构文档、API 设计原则
- 项目 `docs/plans/2026-03-18-frontend-preliminary.md` — 前端技术选型
