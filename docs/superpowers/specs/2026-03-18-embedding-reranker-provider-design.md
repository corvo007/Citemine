# Embedding & Reranker 多 Provider 适配层设计

日期：2026-03-18
状态：设计中

## 背景

当前 embedding 和 reranker 硬编码为 vLLM 单 provider：
- Embedding：`/v1/embeddings` messages 格式，16 并发逐条请求
- Reranker：`/v1/score`，`text_1 + text_2[]` 格式

问题：
1. **并发风险**：64 条 chunk = 64 个 HTTP 请求，商业 API（OpenAI 3000 RPM）几秒就打满
2. **格式不兼容**：OpenAI 用 `input: string[]` 批量，Gemini 完全不同，Cohere 用 `texts`
3. **无法切换 provider**：换模型需要改代码

## 设计决策

| 决策 | 选择 | 理由 |
|------|------|------|
| 抽象方式 | Class provider（非函数式） | 需要配置绑定、能力发现、批量策略封装、未来 rate limiter |
| 配置模式 | 共享 llmConnections，独立 embeddingModels/rerankerModels | 同一个 provider 可能同时提供 LLM + embedding |
| 第一版范围 | vLLM + OpenAI 兼容（embedding & reranker） | 覆盖 80% 场景（OpenAI/Voyage/Jina/Together 都兼容） |
| 多模态 embedding | base64 传输，provider 内部适配格式差异 | vLLM 和 Gemini 都用 base64，不需要 URL 传递 |
| query/document 区分 | 接口级支持 `mode` 参数 | Voyage/Jina/Gemini 区分后检索质量提升 2-5% |
| 批量/并发 | provider 内置默认值，model 注册表可覆盖 | 自建 vLLM 高并发，商业 API 大批量低 QPS |
| Settings API | 复用现有 `/api/settings/providers` | 最小改动 |
| 现有 provider 迁移 | 不迁移 search/download/ocr | 它们无状态、签名统一，函数式够用 |

## 一、Provider 接口

### EmbeddingProvider

```typescript
interface EmbeddingProvider {
  /**
   * 批量文本 embedding。
   * provider 内部决定批量/并发策略——调用方不关心是合并成一个 HTTP 请求还是逐条并发。
   * @param texts - 待 embed 的文本数组（任意长度，provider 内部分批）
   * @param mode - 'query'（检索时）或 'document'（入库时），不支持的 provider 忽略
   */
  embedBatch(texts: string[], mode: 'query' | 'document', signal?: AbortSignal): Promise<number[][]>

  /**
   * 多模态 embedding（图片+文本）。仅部分 provider 支持。
   * 不支持的 provider 不实现此方法，调用方通过 supportsVisual 检查。
   */
  embedVisual?(text: string, imagePath: string, signal?: AbortSignal): Promise<number[]>

  /** 是否支持多模态 embedding */
  readonly supportsVisual: boolean
}
```

### RerankerProvider

```typescript
interface RerankerProvider {
  /**
   * 对 documents 按 query 相关性评分。
   * 返回与 documents 等长的 score 数组（按原始顺序），排序和截断由调用方负责。
   */
  rerank(query: string, documents: string[], signal?: AbortSignal): Promise<number[]>
}
```

### 设计要点

- `EmbeddingProvider` 和 `RerankerProvider` 是行为契约（方法签名），不是数据 schema，因此不用 Zod 定义（Zod 无法表达方法）
- config（baseUrl/apiKey/model/dimensions 等）在构造时绑定，接口方法里不出现
- `embedBatch` 接受任意长度 `texts[]`，provider 内部分批——OpenAI 兼容用 `input: string[]` 合并请求，vLLM messages 用并发
- `mode` 参数：Voyage 映射到 `input_type`，Jina 映射到 `task`，OpenAI/vLLM 忽略
- `rerank` 返回原始顺序的 score 数组，与现有 `Reranker.ts` 的消费方式一致。`topN` 截断仍由调用方（`Services/Query/Reranker.ts`）负责，从 `getSettings().reranker.topN` 读取——provider 只管评分

## 二、Provider 实现

### Embedding Providers

#### 1. OpenAICompatibleEmbedding

覆盖：OpenAI、Voyage、Jina、Together、vLLM（input 格式）

```
POST {baseUrl}/embeddings
{
  "model": "text-embedding-3-small",
  "input": ["text1", "text2", ...],   // 批量，一个请求 N 条
  "dimensions": 1024,                  // 可选
  ...extraParams                       // provider 专有字段注入
}
```

响应归一化：`data[].embedding` → `number[][]`（所有兼容 provider 响应格式一致）

provider 专有字段通过 `extraParams` 注入：
- Voyage：`{ input_type: mode === 'query' ? 'query' : 'document' }`
- Jina：`{ task: mode === 'query' ? 'retrieval.query' : 'retrieval.passage' }`
- OpenAI/Together/vLLM(input)：无额外字段

批量策略：
- 默认 `batchSize = 64`（一个请求最多 64 条文本）
- model 注册表可覆盖（商业 API 可能需要调小到 32）
- 超过 batchSize 的文本分多个请求，顺序发送（不并发——已经是批量了，QPS 很低）

`supportsVisual = false`

#### 2. VLLMMessagesEmbedding

覆盖：vLLM + Qwen3-VL-Embedding（messages 格式，保证 chat template 向量空间一致）

```
POST {baseUrl}/embeddings
{
  "model": "Qwen/Qwen3-VL-Embedding-2B",
  "messages": [{ "role": "user", "content": [{ "type": "text", "text": "..." }] }]
}
```

批量策略：
- 逐条发送，并发控制（默认 `concurrency = 16`，GPU continuous batching）
- model 注册表可覆盖（如果 GPU 显存不够可以调低）

`supportsVisual = true`，实现 `embedVisual`：
- 读取图片 → base64 → data URL
- messages 中加 `{ type: "image_url", image_url: { url: dataUrl } }`
- 400/422 时 fallback 到纯文本（现有逻辑保留）

#### 3. GeminiEmbedding（第二版扩展）

覆盖：Gemini Embedding 2（gemini-embedding-exp-03-07 等）

Gemini 是目前唯一支持多模态 embedding 的商业 API。第一版不实现，但接口已预留 `embedVisual`。

```
POST {baseUrl}/models/{model}:embedContent
{
  "content": {
    "parts": [
      { "text": "描述文本" },
      { "inline_data": { "mime_type": "image/png", "data": "<base64>" } }
    ]
  },
  "taskType": "RETRIEVAL_DOCUMENT"
}
```

关键差异：
- 图片传输：`inline_data: { mime_type, data: base64 }`（不是 URL，不是 data URL）
- 每请求最多 6 张图片
- `taskType` 映射：`mode === 'query'` → `RETRIEVAL_QUERY`，`mode === 'document'` → `RETRIEVAL_DOCUMENT`
- 批量端点：`batchEmbedContents`（一次请求多条）
- 响应格式完全不同：`embedding.values` → `number[]`

`supportsVisual = true`

### 多模态 embedding 图片传输策略

两个支持多模态的 provider 都使用 base64 传输本地图片，不需要 URL：

| Provider | 图片格式 | 包装方式 |
|----------|---------|---------|
| vLLM (Qwen3-VL) | base64 → data URL | `image_url: { url: "data:image/png;base64,..." }` |
| Gemini Embedding 2 | base64 裸数据 | `inline_data: { mime_type: "image/png", data: "<base64>" }` |

`embedVisual` 接口统一接受本地文件路径（`imagePath: string`），provider 内部负责：
1. 读取文件 → base64 编码
2. 按各自 API 格式包装（data URL vs inline_data）

不需要考虑 URL 传递——OCR 提取的图片都在本地 `data/media/` 目录，没有公网 URL。

### Reranker Providers

#### 1. VLLMScoreReranker

覆盖：vLLM `/v1/score`（当前实现）

```
POST {baseUrl}/score
{
  "model": "Qwen/Qwen3-Reranker-0.6B",
  "text_1": "query",
  "text_2": ["doc1", "doc2", ...]
}
```

响应：`data[].score` → 按 index 排序 → `number[]`

#### 2. JinaCompatibleReranker

覆盖：Jina、Cohere、vLLM `/v1/rerank`、Together

```
POST {baseUrl}/rerank
{
  "model": "jina-reranker-v2-base-multilingual",
  "query": "...",
  "documents": ["doc1", "doc2", ...],
  "top_n": N                           // 可选
}
```

响应归一化：`results[].relevance_score` → 按 index 排序 → `number[]`

注意：请求中不传 `top_n`/`top_k` 参数——provider 返回所有 documents 的 score，截断由调用方负责。

Voyage 差异处理：
- 参数名差异（`top_k` vs `top_n`）——但运行时都不传，无影响
- 响应 `data[].relevance_score`（非 `results[]`）
- 通过 `config.provider` 区分（`"jina"` vs `"voyage"`），不需要额外 variant 参数

## 三、配置 Schema 变更

### 新增 Model 注册表

复用 `llmConnections`（共享连接），新增独立的 model 注册表：

```typescript
// --- Embedding Model (registry entry) ---
const embeddingModelSchema = z.object({
  connectionId: z.string().min(1),       // ref to llmConnections key
  model: z.string().min(1),
  dimensions: z.number().int().positive().default(1024),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
  // 批量/并发控制（provider 有默认值，这里可覆盖）
  batchSize: z.number().int().positive().optional(),     // OpenAI 兼容：每请求文本数
  concurrency: z.number().int().positive().optional(),   // vLLM messages：并发请求数
})
type EmbeddingModel = z.infer<typeof embeddingModelSchema>

// --- Reranker Model (registry entry) ---
// 注意：topN 不在 model 注册表里——它是预设级别的调优参数，
// 由 preset 的 reranker.topN 在 applyPresetToSettings 时合并到 resolved config
const rerankerModelSchema = z.object({
  connectionId: z.string().min(1),
  model: z.string().min(1),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
})
type RerankerModel = z.infer<typeof rerankerModelSchema>
```

### llmConnections 扩展

现有 `llmConnectionSchema` 的 `provider` 枚举需要扩展：

```typescript
// 现有
provider: z.enum(["openai", "anthropic", "gemini"])

// 扩展后
provider: z.enum([
  "openai", "anthropic", "gemini",           // LLM chat
  "vllm", "voyage", "jina", "cohere", "together",  // embedding/reranker
])
```

同一个连接可以同时被 LLM model、embedding model、reranker model 引用。例如：
- `openai_official` 连接 → 被 `gpt-4o` (LLM) 和 `text-embedding-3-small` (embedding) 共用
- `vllm_embed` 连接 → 只被 embedding model 引用
- `vllm_rerank` 连接 → 只被 reranker model 引用

### baseUrl 约定

`baseUrl` 包含版本前缀（如 `/v1`），provider 实现追加资源路径：
- `${baseUrl}/embeddings` → `http://localhost:8080/v1/embeddings`
- `${baseUrl}/rerank` → `https://api.jina.ai/v1/rerank`
- `${baseUrl}/score` → `http://localhost:8081/v1/score`

这与现有 `llmConnections` 的约定一致（`https://api.openai.com/v1`）。

特殊情况：Cohere API 使用 `/v2`（如 `https://api.cohere.com/v2`），连接的 `baseUrl` 应设为 `https://api.cohere.com/v2`。每个 provider 的 API 版本由连接 URL 决定，不由 provider class 硬编码。

### Resolved Config（运行时）

provider 实例化时需要 resolved config（connection + model 合并）：

```typescript
// Embedding resolved config（第一版不含 cohere/gemini，以后按需扩展）
const resolvedEmbeddingConfigSchema = z.object({
  provider: z.enum(["openai", "vllm", "voyage", "jina", "together"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  dimensions: z.number().int().positive().default(1024),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
  batchSize: z.number().int().positive().optional(),
  concurrency: z.number().int().positive().optional(),
})

// Reranker resolved config
const resolvedRerankerConfigSchema = z.object({
  provider: z.enum(["vllm", "jina", "cohere", "voyage", "together"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  topN: z.number().int().positive().default(10),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
})
```

### resolve 函数

复用 LLM 的 `resolveModel` 模式：

```typescript
function resolveEmbeddingModel(
  modelId: string,
  connections: Record<string, LlmConnection>,
  models: Record<string, EmbeddingModel>,
): ResolvedEmbeddingConfig {
  const model = models[modelId]
  if (model == null) throw new Error(`Unknown embedding model: ${modelId}`)
  const conn = connections[model.connectionId]
  if (conn == null) throw new Error(`Unknown connection: ${model.connectionId}`)
  const { connectionId: _, ...modelFields } = model
  return resolvedEmbeddingConfigSchema.parse({ ...conn, ...modelFields })
}

// reranker resolve：topN 由 preset 提供，不从 model 注册表来
function resolveRerankerModel(
  modelId: string,
  topN: number,
  connections: Record<string, LlmConnection>,
  models: Record<string, RerankerModel>,
): ResolvedRerankerConfig {
  const model = models[modelId]
  if (model == null) throw new Error(`Unknown reranker model: ${modelId}`)
  const conn = connections[model.connectionId]
  if (conn == null) throw new Error(`Unknown connection: ${model.connectionId}`)
  const { connectionId: _, ...modelFields } = model
  return resolvedRerankerConfigSchema.parse({ ...conn, ...modelFields, topN })
}
```

### RuntimeSettings 变更

```typescript
// 现有
embedding: embeddingConfigSchema,
reranker: rerankerConfigSchema,

// 变更后
embeddingModels: z.record(z.string(), embeddingModelSchema).default({}),
rerankerModels: z.record(z.string(), rerankerModelSchema).default({}),
embedding: resolvedEmbeddingConfigSchema,   // resolved，业务逻辑直接用
reranker: resolvedRerankerConfigSchema,     // resolved，业务逻辑直接用
```

### PresetData 变更

预设需要引用 embedding/reranker model ID：

```typescript
// 新增字段
embedding: z.object({ modelId: z.string().min(1) }),
reranker: z.object({
  modelId: z.string().min(1),
  topN: z.number().int().positive(),  // 已有，保留
}),
```

## 四、Provider 注册与实例化

### 工厂函数

不用 ProviderRegistry（那是给函数式 provider 的），用简单的工厂函数。
工厂函数放在 `Providers/` 目录下（因为它们 import 具体 provider class，属于 provider 层逻辑）：

```typescript
// Providers/Embedding/Factory.ts
function createEmbeddingProvider(config: ResolvedEmbeddingConfig): EmbeddingProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMMessagesEmbedding(config)
    case "openai":
    case "voyage":
    case "jina":
    case "together":
      return new OpenAICompatibleEmbedding(config)
    default:
      throw new Error(`Unsupported embedding provider: ${config.provider}`)
  }
}

// Providers/Reranker/Factory.ts
function createRerankerProvider(config: ResolvedRerankerConfig): RerankerProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMScoreReranker(config)
    case "jina":
    case "cohere":
    case "voyage":
    case "together":
      return new JinaCompatibleReranker(config)
    default:
      throw new Error(`Unsupported reranker provider: ${config.provider}`)
  }
}
```

注：factory 中的 switch/case 不违反"禁止 switch/case dispatch"原则——该原则针对的是编排层（QueryExecutor 等），factory 是 provider 层内部的构造逻辑。

### 单例管理

Provider 实例由独立的 `Services/ProviderInstances.ts` 管理（不放 Settings.ts——Settings.ts 是纯数据 CRUD，不持有运行时对象）：

```typescript
// Services/ProviderInstances.ts
import { createEmbeddingProvider } from "@/Providers/Embedding/Factory"
import { createRerankerProvider } from "@/Providers/Reranker/Factory"
import { getSettings } from "@/Services/Settings"
import type { EmbeddingProvider } from "@/Providers/Embedding/types"
import type { RerankerProvider } from "@/Providers/Reranker/types"

let embeddingProvider: EmbeddingProvider | null = null
let rerankerProvider: RerankerProvider | null = null

export function getEmbeddingProvider(): EmbeddingProvider {
  if (embeddingProvider == null) {
    embeddingProvider = createEmbeddingProvider(getSettings().embedding)
  }
  return embeddingProvider
}

export function getRerankerProvider(): RerankerProvider {
  if (rerankerProvider == null) {
    rerankerProvider = createRerankerProvider(getSettings().reranker)
  }
  return rerankerProvider
}

/** POST /api/settings/providers 后调用，清空单例使下次 get 时重建 */
export function invalidateProviders(): void {
  embeddingProvider = null
  rerankerProvider = null
}
```

依赖方向：`Providers/ ← Services/ProviderInstances.ts ← Routes/Settings.ts`，合规。

## 五、调用方变更

### Ingestion（batchEmbedChunk）

```typescript
// 现有
import { embedTexts, embedVisual } from "@/Providers/LLM"
const vectors = await embedTexts(slice.map(e => e.text), embedding)

// 变更后
import { getEmbeddingProvider } from "@/Services/ProviderInstances"
const provider = getEmbeddingProvider()
const vectors = await provider.embedBatch(slice.map(e => e.text), 'document', signal)

// visual embedding
if (provider.supportsVisual && provider.embedVisual != null) {
  const vector = await provider.embedVisual(emb.text, imagePath, signal)
} else {
  // fallback to text-only
  const vectors = await provider.embedBatch([emb.text], 'document')
  vector = vectors[0]
}
```

### Query（annSearch）

```typescript
// 现有
import { embedTexts } from "@/Providers/LLM"
const vectors = await embedTexts(trimmed, embeddingConfig ?? getSettings().embedding, signal)

// 变更后
import { getEmbeddingProvider } from "@/Services/ProviderInstances"
const provider = getEmbeddingProvider()
const vectors = await provider.embedBatch(trimmed, 'query', signal)
```

### Reranker

```typescript
// 现有
import { rerankCandidates } from "@/Providers/LLM"
const scores = await rerankCandidates(query, documents, reranker, signal)

// 变更后
import { getRerankerProvider } from "@/Services/ProviderInstances"
const provider = getRerankerProvider()
const scores = await provider.rerank(query, documents, signal)
// topN 截断仍由本文件负责：.slice(0, getSettings().reranker.topN)
```

## 六、providers.json 变更

```json
{
  "llmConnections": {
    "openai_proxy": {
      "provider": "openai",
      "baseUrl": "https://api3.wlai.vip/v1",
      "apiKey": ""
    },
    "vllm_embed": {
      "provider": "vllm",
      "baseUrl": "http://localhost:8080/v1",
      "apiKey": ""
    },
    "vllm_rerank": {
      "provider": "vllm",
      "baseUrl": "http://localhost:8081/v1",
      "apiKey": ""
    }
  },
  "llmModels": { ... },
  "embeddingModels": {
    "qwen3_vl_embed": {
      "connectionId": "vllm_embed",
      "model": "Qwen/Qwen3-VL-Embedding-2B",
      "dimensions": 1024,
      "maxInputChars": 4000,
      "timeoutMs": 30000,
      "concurrency": 16
    }
  },
  "rerankerModels": {
    "qwen3_reranker": {
      "connectionId": "vllm_rerank",
      "model": "Qwen/Qwen3-Reranker-0.6B",
      "maxInputChars": 4000,
      "timeoutMs": 30000
    }
  },
  ...
}
```

切换到 OpenAI embedding 只需加一条连接 + 一条模型：

```json
{
  "llmConnections": {
    "openai_official": {
      "provider": "openai",
      "baseUrl": "https://api.openai.com/v1",
      "apiKey": "sk-..."
    }
  },
  "embeddingModels": {
    "openai_small": {
      "connectionId": "openai_official",
      "model": "text-embedding-3-small",
      "dimensions": 512,
      "maxInputChars": 8000,
      "timeoutMs": 30000,
      "batchSize": 64
    }
  }
}
```

## 七、预设中的 embedding/reranker 引用

预设通过 model ID 引用，切换预设自动切换 embedding/reranker：

```json
// presets/balanced.json
{
  "llm": { "planner": "gemini_flash_lite", ... },
  "embedding": { "modelId": "qwen3_vl_embed" },
  "reranker": { "modelId": "qwen3_reranker", "topN": 10 },
  ...
}
```

## 八、文件结构

```
src/
├── Types/
│   └── Settings.ts              # 新增 embeddingModelSchema, rerankerModelSchema,
│                                #   resolvedEmbeddingConfigSchema, resolvedRerankerConfigSchema
│                                #   resolveEmbeddingModel(), resolveRerankerModel()
│                                #   扩展 llmConnectionSchema provider 枚举
│                                #   变更 providersFileSchema, providerBodySchema, presetDataSchema
│                                #   变更 runtimeSettingsSchema
├── Providers/
│   ├── Embedding/
│   │   ├── types.ts             # EmbeddingProvider 接口（行为契约，非 Zod schema）
│   │   ├── Factory.ts           # createEmbeddingProvider() 工厂函数 (~30 行)
│   │   ├── OpenAICompatible.ts  # OpenAICompatibleEmbedding class (~120 行)
│   │   └── VLLMMessages.ts      # VLLMMessagesEmbedding class (~150 行，含 embedVisual)
│   ├── Reranker/
│   │   ├── types.ts             # RerankerProvider 接口（行为契约，非 Zod schema）
│   │   ├── Factory.ts           # createRerankerProvider() 工厂函数 (~25 行)
│   │   ├── VLLMScore.ts         # VLLMScoreReranker class (~60 行)
│   │   └── JinaCompatible.ts    # JinaCompatibleReranker class (~80 行)
│   └── LLM.ts                   # 删除 embedTexts, embedVisual, rerankCandidates
│                                #   保留 chatComplete, streamChat（LLM chat 不变）
├── Services/
│   ├── ProviderInstances.ts     # getEmbeddingProvider(), getRerankerProvider()
│   │                            #   invalidateProviders()（单例管理，独立于 Settings.ts）
│   ├── Settings.ts              # 纯数据 CRUD，不持有 provider 实例
│   ├── Ingestion/
│   │   └── Ingestion.ts         # batchEmbedChunk: embedTexts → provider.embedBatch
│   │                            #   embedVisual → provider.embedVisual
│   └── Query/
│       ├── LocalRetrieval.ts    # annSearch: embedTexts → provider.embedBatch('query')
│       └── Reranker.ts          # rerank: rerankCandidates → provider.rerank
│                                #   topN 仍从 getSettings().reranker.topN 读取
└── Routes/
    └── Settings.ts              # providerBodySchema 变更（embeddingModels/rerankerModels 替代旧字段）
                                 #   saveProviders 后调用 invalidateProviders()
```

## 九、迁移策略

### 向后兼容

旧的 `providers.json`（没有 `embeddingModels`/`rerankerModels`）需要兼容处理。

`providersFileSchema` 同时接受新旧两种格式（新旧字段都 `.optional()`）：

```typescript
// providersFileSchema 变更
const providersFileSchema = z.object({
  llmConnections: z.record(z.string(), llmConnectionSchema),
  llmModels: z.record(z.string(), llmModelSchema),
  // 新格式
  embeddingModels: z.record(z.string(), embeddingModelSchema).optional(),
  rerankerModels: z.record(z.string(), rerankerModelSchema).optional(),
  // 旧格式（向后兼容，新文件不再使用）
  embedding: embeddingConfigSchema.optional(),
  reranker: rerankerConfigSchema.omit({ topN: true }).optional(),
  // 其余不变
  ocr: z.object({ providers: z.array(ocrProviderSchema) }),
  search: z.record(z.string(), z.record(z.string(), z.unknown())),
  download: z.record(z.string(), z.object({ timeoutMs: z.number().int().positive() })),
  pdfSources: z.record(z.string(), z.record(z.string(), z.unknown())),
  fullText: z.array(fullTextProviderSchema).optional(),
})
```

PresetLoader.ts 初始化时，检测旧格式并自动迁移：

```typescript
// PresetLoader.ts 初始化时
if (providersFile.embeddingModels == null && providersFile.embedding != null) {
  // 旧格式：从 embedding flat config 自动生成 connection + model
  const connId = "vllm_embed_auto"
  connections[connId] = { provider: "vllm", baseUrl: providersFile.embedding.baseUrl, apiKey: providersFile.embedding.apiKey ?? "" }
  embeddingModels["default_embed"] = {
    connectionId: connId,
    model: providersFile.embedding.model,
    dimensions: providersFile.embedding.dimensions,
    maxInputChars: providersFile.embedding.maxInputChars,
    timeoutMs: providersFile.embedding.timeoutMs,
  }
}
// reranker 同理
```

### providerBodySchema 变更

Settings API 的 `GET/POST /api/settings/providers` body 同步更新：

```typescript
const providerBodySchema = z.object({
  llmConnections: z.record(z.string(), llmConnectionSchema),
  llmModels: z.record(z.string(), llmModelSchema),
  embeddingModels: z.record(z.string(), embeddingModelSchema),   // 新增
  rerankerModels: z.record(z.string(), rerankerModelSchema),     // 新增
  ocr: z.array(ocrProviderSchema),
  searchProviders: z.array(searchProviderSchema),
  pdfSourceProviders: z.array(pdfSourceProviderSchema),
  downloadProviders: z.array(downloadProviderSchema),
  fullTextProviders: z.array(fullTextProviderSchema),
})
// 删除旧的 embedding: embeddingConfigSchema 和 reranker: rerankerConfigSchema
```

`extractProviders()` 和 `saveProviders()` 相应更新：
- `extractProviders()`：从 DB 读取 `embeddingModels` 和 `rerankerModels` 注册表
- `saveProviders()`：写入 `embeddingModels` 和 `rerankerModels` 到 DB，并调用 `invalidateProviders()` 清空单例

### applyPresetToSettings 变更

应用预设时需要 resolve embedding/reranker model ID：

```typescript
// applyPresetToSettings() 新增逻辑
const embeddingResolved = resolveEmbeddingModel(
  preset.embedding.modelId, connections, embeddingModels
)
const rerankerResolved = resolveRerankerModel(
  preset.reranker.modelId, preset.reranker.topN, connections, rerankerModels
)
// 写入 DB settings
// 调用 invalidateProviders() 清空单例
```

`loadAndMergePreset()`（初始化时）同理——用 `resolveEmbeddingModel` / `resolveRerankerModel` 替代旧的 `providers.embedding` 直接赋值。

### 预设文件迁移

所有预设 JSON 文件（`balanced.json`、`high_quality.json`、`fast.json`）需要新增 `embedding.modelId` 和 `reranker.modelId` 字段，否则 `presetDataSchema` 校验会失败：

```json
{
  "embedding": { "modelId": "qwen3_vl_embed" },
  "reranker": { "modelId": "qwen3_reranker", "topN": 10 }
}
```

### 不变的部分

- LLM chat（streamChat/chatComplete）完全不动
- ProviderRegistry（search/download/ocr/fulltext/pdfsource）完全不动
- LanceDB 写入逻辑不变（batchEmbedChunk 的 LanceDB 部分不动）
- FTS5 检索不变

## 十、批量/并发策略对比

| Provider | 策略 | 默认值 | 64 条 chunk 的请求数 |
|----------|------|--------|---------------------|
| OpenAI 兼容 | `input: string[]` 批量 | batchSize=64 | **1 个请求** |
| Voyage | `input: string[]` 批量 | batchSize=64 | **1 个请求** |
| Jina | `input: string[]` 批量 | batchSize=64 | **1 个请求** |
| vLLM messages | 逐条并发 | concurrency=16 | **4 轮 × 16 = 64 个请求** |

OpenAI 兼容 provider 的 QPS 从 64 降到 1，网络 IO 开销大幅减小。

## 十一、错误处理

- 所有 provider 内部使用 `withRetry` 指数退避（复用现有 `Lib/Retry.ts`）
- HTTP 错误直接抛出（`throw new Error`），不做 silent fallback
- visual embedding 失败时 fallback 到纯文本（现有行为保留，有日志）
- provider 构造时验证 config（Zod parse），配置错误立即报错
