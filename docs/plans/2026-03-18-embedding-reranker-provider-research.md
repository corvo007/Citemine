# Embedding & Reranker Multi-Provider API 研究报告

日期：2026-03-18
状态：研究完成，待架构设计

## 目的

当前 CiteMine 使用自托管 vLLM（Qwen3-VL-Embedding-2B :8080 + Qwen3-Reranker-0.6B :8081）。
本文档调研主流 embedding/reranker 云 API 的精确格式、批量支持、速率限制和定价，
为后续多 provider 适配层设计提供依据。

---

## 一、Embedding API 详细对比

### 1. OpenAI

**模型**: `text-embedding-3-small`, `text-embedding-3-large`, `text-embedding-ada-002`

**端点**: `POST https://api.openai.com/v1/embeddings`

**请求格式**:
```json
{
  "model": "text-embedding-3-small",
  "input": ["text1", "text2"],
  "encoding_format": "float",
  "dimensions": 512,
  "user": "user-123"
}
```

**响应格式**:
```json
{
  "object": "list",
  "data": [
    { "object": "embedding", "embedding": [0.1, 0.2, ...], "index": 0 }
  ],
  "model": "text-embedding-3-small",
  "usage": { "prompt_tokens": 8, "total_tokens": 8 }
}
```

**关键参数**:
- `input`: string 或 string[]，单请求最多 2048 个文本
- `dimensions`: 可选，text-embedding-3 系列支持降维（small: 512/1536, large: 256/1024/3072）
- `encoding_format`: `"float"` 或 `"base64"`
- 上下文长度: 8,192 tokens

**批量支持**: 单请求可发送数组（最多 2048 条）。另有 Batch API（异步，50% 折扣）。

**速率限制** (Tier 1 → Tier 5):
| 指标 | Tier 1 | Tier 3 | Tier 5 |
|------|--------|--------|--------|
| RPM  | 3,000  | 5,000  | 10,000 |
| TPM  | 1M     | 5M     | 10M    |

**定价** (per 1M tokens):
| 模型 | 标准 | Batch |
|------|------|-------|
| text-embedding-3-small | $0.02 | $0.01 |
| text-embedding-3-large | $0.13 | $0.065 |
| text-embedding-ada-002 | $0.10 | $0.05 |

**兼容性**: 这是事实标准格式。Voyage、Together、vLLM 等都兼容此格式。

---

### 2. Google Gemini

**模型**: `gemini-embedding-001`（文本，取代 text-embedding-004）, `gemini-embedding-2-preview`（多模态）

**端点**:
- 单条: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:embedContent`
- 批量: `POST .../models/{model}:batchEmbedContents`

**请求格式** (embedContent):
```json
{
  "model": "models/gemini-embedding-001",
  "content": {
    "parts": [{ "text": "your text here" }]
  },
  "taskType": "RETRIEVAL_DOCUMENT",
  "outputDimensionality": 768
}
```

**请求格式** (batchEmbedContents):
```json
{
  "requests": [
    {
      "model": "models/gemini-embedding-001",
      "content": { "parts": [{ "text": "text1" }] },
      "taskType": "RETRIEVAL_QUERY",
      "outputDimensionality": 768
    },
    {
      "model": "models/gemini-embedding-001",
      "content": { "parts": [{ "text": "text2" }] },
      "taskType": "RETRIEVAL_DOCUMENT"
    }
  ]
}
```

**响应格式**:
```json
{
  "embedding": {
    "values": [0.1, 0.2, ...]
  }
}
```
批量响应: `{ "embeddings": [{ "values": [...] }, ...] }`

**关键参数**:
- `taskType`: `RETRIEVAL_QUERY`, `RETRIEVAL_DOCUMENT`, `SEMANTIC_SIMILARITY`, `CLASSIFICATION`, `CLUSTERING`, `CODE_RETRIEVAL_QUERY`, `QUESTION_ANSWERING`, `FACT_VERIFICATION`
- `outputDimensionality`: 128–3072（推荐 768/1536/3072）
- `title`: 可选，仅 RETRIEVAL_DOCUMENT 时使用
- 上下文长度: gemini-embedding-001 = 2,048 tokens; gemini-embedding-2-preview = 8,192 tokens

**批量支持**: `batchEmbedContents` 端点。另有 Batch API（异步，50% 折扣，24h SLO）。

**速率限制**: 按 tier 动态调整，具体值需在 AI Studio 查看。Batch API 排队限制: Tier 1 = 500K tokens, Tier 3 = 10M tokens。

**定价** (per 1M tokens):
| 模型 | 免费层 | 付费层 | Batch |
|------|--------|--------|-------|
| gemini-embedding-001 | 免费 | $0.15 | $0.075 |
| gemini-embedding-2-preview (text) | 免费 | $0.20 | $0.10 |

**兼容性**: 独有格式（非 OpenAI 兼容）。需要专门适配。Google 的 Batch API 现在也支持 OpenAI SDK 提交。

---

### 3. Voyage AI（现属 MongoDB）

**模型**: `voyage-4-large`, `voyage-4`, `voyage-4-lite`（最新）; `voyage-3.5`, `voyage-3.5-lite`（上代）; `voyage-code-3`（代码专用）

**端点**: `POST https://api.voyageai.com/v1/embeddings`

**请求格式**:
```json
{
  "input": ["text1", "text2"],
  "model": "voyage-4-large",
  "input_type": "document",
  "truncation": true,
  "output_dimension": 1024,
  "output_dtype": "float",
  "encoding_format": "base64"
}
```

**响应格式**:
```json
{
  "object": "list",
  "data": [
    { "object": "embedding", "embedding": [0.1, ...], "index": 0 }
  ],
  "model": "voyage-4-large",
  "usage": { "total_tokens": 10 }
}
```

**关键参数**:
- `input`: string 或 string[]，最多 1,000 条；总 token 限制因模型而异（lite: 1M, 标准: 320K, large: 120K）
- `input_type`: `"query"` 或 `"document"`（推荐始终指定）
- `output_dimension`: 支持 Matryoshka 降维（2048/1024/512/256）
- `output_dtype`: `"float"` | `"int8"` | `"uint8"` | `"binary"` | `"ubinary"`
- `truncation`: 默认 true
- 上下文长度: 32K tokens

**批量支持**: 单请求最多 1,000 条文本。建议按 128 条分批。

**速率限制** (Usage Tier 1 → Tier 3):
| 模型 | Tier 1 TPM | Tier 1 RPM | Tier 3 TPM | Tier 3 RPM |
|------|-----------|-----------|-----------|-----------|
| voyage-4-lite | 16M | 2,000 | 48M | 6,000 |
| voyage-4 | 8M | 2,000 | 24M | 6,000 |
| voyage-4-large | 3M | 2,000 | 9M | 6,000 |

**定价** (per 1M tokens):
| 模型 | 价格 | 免费额度 |
|------|------|---------|
| voyage-4-large | $0.12 | 200M tokens |
| voyage-4 | $0.06 | 200M tokens |
| voyage-4-lite | $0.02 | 200M tokens |
| voyage-code-3 | $0.18 | 200M tokens |

**兼容性**: 响应格式与 OpenAI 兼容（`object: "list"`, `data[].embedding`）。请求格式多了 `input_type`、`output_dimension`、`output_dtype` 等字段。

---

### 4. Jina AI

**模型**: `jina-embeddings-v3`（570M 参数，多语言）, `jina-embeddings-v4`（最新，吞吐量受限）

**端点**: `POST https://api.jina.ai/v1/embeddings`

**请求格式**:
```json
{
  "model": "jina-embeddings-v3",
  "input": ["text1", "text2"],
  "task": "retrieval.passage",
  "dimensions": 1024,
  "late_chunking": false,
  "normalized": true,
  "embedding_type": "float"
}
```

**响应格式**: OpenAI 兼容
```json
{
  "object": "list",
  "data": [
    { "object": "embedding", "embedding": [0.1, ...], "index": 0 }
  ],
  "model": "jina-embeddings-v3",
  "usage": { "prompt_tokens": 25, "total_tokens": 25 }
}
```

**关键参数**:
- `task`: `"retrieval.query"`, `"retrieval.passage"`, `"separation"`, `"classification"`, `"text-matching"`（LoRA 适配器选择）
- `dimensions`: 支持 Matryoshka（64–1024），默认 1024
- `late_chunking`: 布尔值，启用时所有 input 的总 token ≤ 8192
- `normalized`: 布尔值，是否 L2 归一化
- `embedding_type`: `"float"`, `"base64"`, `"binary"`, `"ubinary"`
- 上下文长度: 8,192 tokens
- **无批量大小限制**：API 内部按 token 数自动分批

**速率限制**:
| 层级 | RPM | TPM | 并发 |
|------|-----|-----|------|
| Free | 100 | 100K | 2 |
| Paid | 500 | 2M | 50 |
| Premium | 5,000 | 50M | 500 |

**定价**: jina-embeddings-v3 约 $0.02/1M tokens（按 token 计费，非按请求）

**兼容性**: 响应格式 OpenAI 兼容。请求多了 `task`、`late_chunking`、`normalized` 等 Jina 专有字段。

---

### 5. Cohere

**模型**: `embed-v4`（多模态，1024 维）, `embed-english-v3.0`, `embed-multilingual-v3.0`

**端点**: `POST https://api.cohere.com/v2/embed`

**请求格式**:
```json
{
  "model": "embed-v4",
  "texts": ["text1", "text2"],
  "input_type": "search_document",
  "embedding_types": ["float"],
  "truncate": "END",
  "output_dimension": 1024
}
```

**响应格式**（非 OpenAI 兼容）:
```json
{
  "id": "abc-123",
  "embeddings": {
    "float": [[0.1, 0.2, ...], [0.3, 0.4, ...]]
  },
  "texts": ["text1", "text2"],
  "meta": {
    "api_version": { "version": "2" },
    "billed_units": { "input_tokens": 10 }
  }
}
```

**关键参数**:
- `texts`: string[]（必填，用 `texts` 不是 `input`）
- `input_type`: `"search_document"` | `"search_query"` | `"classification"` | `"clustering"` | `"image"`（必填）
- `embedding_types`: `["float"]` | `["int8"]` | `["uint8"]` | `["binary"]` | `["ubinary"]` | `["base64"]`（可多选）
- `truncate`: `"NONE"` | `"START"` | `"END"`
- `output_dimension`: 可选降维
- `images`: base64 图片数组（embed-v4 多模态）
- 上下文长度: embed-v4 = 128K tokens; v3 = 512 tokens

**批量支持**: 单请求可发送多条文本（推荐 ≤ 1,000）。另有 EmbedJob 异步批量。

**速率限制**:
| 端点 | Trial | Production |
|------|-------|------------|
| Embed (text) | 2,000 inputs/min | 2,000 inputs/min |
| Embed (image) | 5 inputs/min | 400 inputs/min |
| EmbedJob | 5 req/min | 50 req/min |

**定价** (per 1M tokens):
| 模型 | 文本 | 图片 |
|------|------|------|
| embed-v4 | $0.12 | $0.47 |
| embed-english-v3.0 | $0.10 | — |

**兼容性**: 完全独有格式。字段名不同（`texts` vs `input`），响应结构不同（`embeddings.float[][]` vs `data[].embedding`）。需要专门适配。

---

### 6. Together AI

**模型**: BGE-Base-EN v1.5, BGE-Large-EN v1.5, GTE ModernBERT base, M2-BERT 80M 32K Retrieval, Multilingual e5 large instruct

**端点**: `POST https://api.together.xyz/v1/embeddings`

**请求/响应格式**: 完全 OpenAI 兼容

```json
{
  "model": "togethercomputer/m2-bert-80M-32k-retrieval",
  "input": ["text1", "text2"]
}
```

**定价** (per 1M tokens):
| 模型 | 价格 |
|------|------|
| BGE-Base-EN v1.5 | $0.01 |
| BGE-Large-EN v1.5 | $0.02 |
| GTE ModernBERT base | $0.08 |
| M2-BERT 80M 32K | $0.01 |

**兼容性**: 100% OpenAI 兼容，可直接用 OpenAI SDK 切换 base_url。

---

### 7. vLLM 自托管

**端点**: `POST http://localhost:8080/v1/embeddings`

**标准请求格式** (OpenAI 兼容):
```json
{
  "model": "Qwen/Qwen3-VL-Embedding-2B",
  "input": ["text1", "text2"],
  "encoding_format": "float"
}
```

**多模态请求格式** (messages 格式):
```json
{
  "model": "TIGER-Lab/VLM2Vec-Full",
  "messages": [{
    "role": "user",
    "content": [
      { "type": "image_url", "image_url": { "url": "https://..." } },
      { "type": "text", "text": "Represent the given image." }
    ]
  }],
  "encoding_format": "float"
}
```

**响应格式**: OpenAI 兼容
```json
{
  "object": "list",
  "data": [{ "object": "embedding", "embedding": [...], "index": 0 }],
  "model": "...",
  "usage": { "prompt_tokens": 10, "total_tokens": 10 }
}
```

**关键特性**:
- 完全 OpenAI 兼容，可用 OpenAI SDK
- 多模态需要自定义 chat template + `messages` 字段
- 无外部速率限制（取决于 GPU 吞吐量）
- 无定价（自托管成本）

---

## 二、Reranker API 详细对比

### 1. Cohere

**模型**: `rerank-v4.0-pro`, `rerank-v4.0-fast`, `rerank-v3.5`

**端点**: `POST https://api.cohere.com/v2/rerank`

**请求格式**:
```json
{
  "model": "rerank-v3.5",
  "query": "What is deep learning?",
  "documents": [
    "Deep learning is a subset of machine learning...",
    "The history of AI dates back to the 1950s..."
  ],
  "top_n": 3,
  "max_tokens_per_doc": 4096
}
```

**响应格式**:
```json
{
  "id": "07734bd2-...",
  "results": [
    { "index": 0, "relevance_score": 0.999071 },
    { "index": 1, "relevance_score": 0.327130 }
  ],
  "meta": {
    "api_version": { "version": "2" },
    "billed_units": { "search_units": 1 }
  }
}
```

**关键参数**:
- `documents`: string[]，推荐 ≤ 1,000 条
- `top_n`: 可选，返回前 N 个结果
- `max_tokens_per_doc`: 默认 4096，超长文档自动分块（每块算一个文档）
- `return_documents`: v1 API 支持，v2 不在 schema 中
- 上下文长度: 4,096 tokens/doc

**速率限制**:
| 层级 | 限制 |
|------|------|
| Trial | 10 req/min |
| Production | 1,000 req/min |

**定价**: $2.00 per 1,000 searches（一次 search = 一个 query + 最多 100 docs）

**兼容性**: 独有格式。响应用 `results[].relevance_score`，不同于其他 provider。

---

### 2. Jina AI

**模型**: `jina-reranker-v2-base-multilingual`

**端点**: `POST https://api.jina.ai/v1/rerank`

**请求格式**:
```json
{
  "model": "jina-reranker-v2-base-multilingual",
  "query": "Organic skincare products for sensitive skin",
  "documents": [
    "Organic skincare for sensitive skin with aloe vera...",
    "New makeup trends focus on bold colors..."
  ],
  "top_n": 3,
  "return_documents": false
}
```

**响应格式**:
```json
{
  "model": "jina-reranker-v2-base-multilingual",
  "results": [
    {
      "index": 0,
      "relevance_score": 0.95,
      "document": { "text": "..." }
    }
  ],
  "usage": { "total_tokens": 120 }
}
```

**关键参数**:
- `documents`: string[]，**无批量大小限制**（API 内部按 token 自动分批）
- `top_n`: 可选
- `return_documents`: 布尔值
- 上下文长度: 1,024 tokens/doc

**速率限制**: 与 embedding 共享（Free: 100 RPM, Paid: 500 RPM, Premium: 5,000 RPM）

**定价**: ~$0.02/1M tokens（按 token 计费）

**兼容性**: 格式与 Cohere 类似但响应多了 `document.text` 和 `usage` 字段。vLLM 的 /v1/rerank 兼容此格式。

---

### 3. Voyage AI

**模型**: `rerank-2.5`, `rerank-2.5-lite`, `rerank-2`（旧版）

**端点**: `POST https://api.voyageai.com/v1/rerank`

**请求格式**:
```json
{
  "query": "What is deep learning?",
  "documents": ["doc1", "doc2", "doc3"],
  "model": "rerank-2.5",
  "top_k": 3,
  "return_documents": false,
  "truncation": true
}
```

**响应格式**:
```json
{
  "object": "list",
  "data": [
    { "index": 1, "relevance_score": 0.95, "document": "..." }
  ],
  "model": "rerank-2.5",
  "usage": { "total_tokens": 500 }
}
```

**关键参数**:
- `documents`: string[]，最多 1,000 条
- `top_k`: 可选（注意是 `top_k` 不是 `top_n`）
- `return_documents`: 布尔值
- `truncation`: 默认 true
- query+doc 总 token 限制: rerank-2.5 = 32K, rerank-2 = 16K

**速率限制** (Tier 1):
| 模型 | TPM | RPM |
|------|-----|-----|
| rerank-2.5 | 2M | 2,000 |
| rerank-2.5-lite | 4M | 2,000 |

**定价** (per 1M tokens): 按 `(query_tokens × num_docs) + sum(doc_tokens)` 计算
| 模型 | 价格 | 免费额度 |
|------|------|---------|
| rerank-2.5 | $0.05 | 200M tokens |
| rerank-2.5-lite | $0.02 | 200M tokens |

**兼容性**: 响应格式类似 OpenAI list 风格（`object: "list"`, `data[]`），但字段名有差异。

---

### 4. vLLM 自托管

vLLM 提供两个 reranker 端点：

#### /v1/score（底层评分）

**请求格式**:
```json
{
  "model": "BAAI/bge-reranker-v2-m3",
  "text_1": "What is the capital of France?",
  "text_2": [
    "The capital of Brazil is Brasilia.",
    "The capital of France is Paris."
  ]
}
```

**响应格式**:
```json
{
  "id": "score-request-id",
  "object": "list",
  "model": "BAAI/bge-reranker-v2-m3",
  "data": [
    { "index": 0, "object": "score", "score": 0.001 },
    { "index": 1, "object": "score", "score": 1.0 }
  ],
  "usage": {}
}
```

**批量**: `text_1` 可以是 string（广播到所有 text_2），也可以是 string[]（与 text_2 zip 配对）。

#### /v1/rerank（Jina/Cohere 兼容）

**请求格式**:
```json
{
  "model": "BAAI/bge-reranker-base",
  "query": "What is the capital of France?",
  "documents": [
    "The capital of Brazil is Brasilia.",
    "The capital of France is Paris."
  ]
}
```

**响应格式**:
```json
{
  "id": "rerank-...",
  "model": "BAAI/bge-reranker-base",
  "results": [
    {
      "index": 1,
      "document": { "text": "The capital of France is Paris." },
      "relevance_score": 1.0
    }
  ],
  "usage": { "total_tokens": 56 }
}
```

**兼容性**: `/v1/rerank` 同时兼容 Jina AI v1 和 Cohere v1/v2 的 rerank API 格式。`/v2/rerank` 也可用。

---

### 5. Together AI

**模型**: Mxbai Rerank Large V2, Salesforce LlamaRank

**端点**: `POST https://api.together.xyz/v1/rerank`（Cohere 兼容格式）

**定价**: $0.10/1M tokens

**兼容性**: Cohere rerank API 兼容。

---

## 三、格式兼容性总结

### Embedding API 格式分类

| 分类 | Provider | 请求字段 | 响应结构 |
|------|----------|---------|---------|
| **OpenAI 兼容** | OpenAI, Together, vLLM | `input`, `model`, `dimensions`, `encoding_format` | `data[].embedding` |
| **OpenAI 近似** | Voyage AI | `input`, `model`, `input_type`, `output_dimension`, `output_dtype` | `data[].embedding`（兼容） |
| **OpenAI 近似** | Jina AI | `input`, `model`, `task`, `dimensions`, `late_chunking`, `normalized` | `data[].embedding`（兼容） |
| **独有格式** | Cohere | `texts`(非input), `input_type`(必填), `embedding_types` | `embeddings.float[][]`（不兼容） |
| **独有格式** | Gemini | `content.parts[].text`, `taskType`, `outputDimensionality` | `embedding.values`（不兼容） |

**关键发现**: OpenAI 格式是事实标准。Voyage 和 Jina 的响应格式兼容 OpenAI，只是请求多了 provider 专有参数。Cohere 和 Gemini 完全不兼容。

### Reranker API 格式分类

| 分类 | Provider | 请求字段 | 响应结构 | top-N 参数名 |
|------|----------|---------|---------|-------------|
| **Jina 兼容** | Jina, vLLM /v1/rerank | `query`, `documents`, `top_n`, `return_documents` | `results[].relevance_score` + `document.text` | `top_n` |
| **Cohere 兼容** | Cohere, vLLM /v1/rerank, Together | `query`, `documents`, `top_n`, `max_tokens_per_doc` | `results[].relevance_score` | `top_n` |
| **Voyage 风格** | Voyage AI | `query`, `documents`, `top_k`, `return_documents` | `data[].relevance_score` | `top_k` |
| **vLLM Score** | vLLM /v1/score | `text_1`, `text_2` | `data[].score` | — |

**关键发现**: Reranker 格式比 embedding 更统一。核心字段都是 `query` + `documents`，差异主要在响应结构和参数命名。vLLM 的 /v1/rerank 同时兼容 Jina 和 Cohere 格式。

---

## 四、定价对比总结

### Embedding 定价 (per 1M tokens, USD)

| Provider | 最便宜模型 | 价格 | 最强模型 | 价格 | 免费额度 |
|----------|-----------|------|---------|------|---------|
| OpenAI | text-embedding-3-small | $0.02 | text-embedding-3-large | $0.13 | — |
| Gemini | gemini-embedding-001 | $0.15 | gemini-embedding-2-preview | $0.20 | 免费层无限 |
| Voyage | voyage-4-lite | $0.02 | voyage-4-large | $0.12 | 200M tokens |
| Jina | jina-embeddings-v3 | ~$0.02 | — | — | 1M tokens |
| Cohere | embed-english-v3.0 | $0.10 | embed-v4 | $0.12 | Trial 1K calls/mo |
| Together | BGE-Base-EN v1.5 | $0.01 | GTE ModernBERT | $0.08 | — |
| vLLM | 自托管 | GPU 成本 | — | — | — |

### Reranker 定价

| Provider | 模型 | 定价模式 | 价格 | 免费额度 |
|----------|------|---------|------|---------|
| Cohere | rerank-v3.5 | per 1K searches | $2.00 | Trial 10 req/min |
| Jina | jina-reranker-v2 | per 1M tokens | ~$0.02 | 1M tokens |
| Voyage | rerank-2.5 | per 1M tokens | $0.05 | 200M tokens |
| Voyage | rerank-2.5-lite | per 1M tokens | $0.02 | 200M tokens |
| Together | Mxbai Rerank Large V2 | per 1M tokens | $0.10 | — |
| vLLM | 自托管 | GPU 成本 | — | — |

---

## 五、现有抽象方案调研

### LiteLLM

LiteLLM 是目前最成熟的多 provider 抽象层：
- **Embedding**: 统一 `litellm.embedding(model, input)` 接口，支持 OpenAI/Cohere/Voyage/Jina/Together/Bedrock 等
- **Rerank**: 统一 `litellm.rerank(model, query, documents)` 接口，支持 Cohere/Voyage/Together/Jina
- **格式**: 所有响应归一化为 OpenAI 格式
- **Provider 前缀**: `cohere/embed-v4`, `voyage/voyage-4-large`, `jina_ai/jina-embeddings-v3`
- **Provider 专有参数**: 非 OpenAI 参数作为 kwargs 透传

**问题**:
- Python 库，不适合 TS 项目直接使用
- 可作为 proxy server 部署（OpenAI 兼容端点），但引入额外基础设施
- 违反项目"单进程优先"原则

### Cherry Studio

Cherry Studio 的 provider 配置模式：
- 每个 provider 配置: `{ name, type: "OpenAI"|"Gemini"|"Anthropic"|..., apiKey, baseUrl }`
- 模型手动添加: 用户输入 model ID
- 支持 vLLM 作为自定义 OpenAI 兼容 provider
- **不支持 embedding/reranker 专门配置**——只做 chat completion

### 通用抽象模式

从 LiteLLM 和各 provider SDK 中提炼的共同模式：

1. **Provider 前缀路由**: `"openai/text-embedding-3-small"` → 选择 OpenAI adapter
2. **请求归一化**: 将统一接口参数映射到 provider 专有字段
3. **响应归一化**: 将 provider 响应映射回 OpenAI 格式
4. **Provider 专有参数透传**: 非标准参数作为 extra kwargs 传递

---

## 六、架构设计建议

### 核心发现

1. **Embedding**: OpenAI 格式是事实标准。5/7 个 provider 的响应格式兼容 OpenAI。只有 Cohere（`texts` + `embeddings.float[][]`）和 Gemini（`content.parts` + `embedding.values`）需要完整适配。

2. **Reranker**: 格式更统一。核心都是 `query` + `documents` → `relevance_score`。差异在响应包装和参数命名。

3. **vLLM 已经是最佳抽象层**: 自托管 vLLM 的 `/v1/embeddings` 和 `/v1/rerank` 端点已经兼容 OpenAI/Jina/Cohere 格式。当前架构（vLLM 自托管）天然支持模型切换。

4. **不需要 LiteLLM**: 引入 LiteLLM proxy 违反单进程原则。provider 数量有限（~5 个 embedding + ~4 个 reranker），自建薄适配层更合适。

### 建议的适配层设计

```
EmbeddingProvider (interface)
├── OpenAICompatibleEmbedding  ← OpenAI, Together, vLLM, Voyage*, Jina*
├── CohereEmbedding            ← Cohere (独有格式)
└── GeminiEmbedding            ← Gemini (独有格式)

RerankerProvider (interface)
├── OpenAICompatibleReranker   ← vLLM /v1/rerank (Jina/Cohere 兼容)
├── CohereReranker             ← Cohere API
├── JinaReranker               ← Jina API
└── VoyageReranker             ← Voyage API
```

**OpenAICompatibleEmbedding** 处理 80% 的 provider（OpenAI/Together/vLLM 完全兼容，Voyage/Jina 只需在请求中追加 provider 专有字段如 `input_type`/`task`）。

**Reranker 适配更简单**: 请求格式几乎一致（`query` + `documents`），主要差异在响应解析。可以用一个基类 + 响应映射函数覆盖。

### 与现有架构的集成

当前 `Providers/` 目录已有 `ProviderRegistry` 模式。Embedding/Reranker provider 应：
1. 在 `Providers/Embedding/` 和 `Providers/Reranker/` 下创建适配文件
2. 在 `ProviderRegistry.registerAllProviders()` 中注册
3. 连接配置复用现有 `llmConnections` 模式（`{ provider, baseUrl, apiKey }`）
4. 模型配置扩展 `llmModels` 或新建 `embeddingModels` / `rerankerModels` 注册表

### 配置 schema 建议

```typescript
// 复用 LLM connection 模式
const embeddingConnectionSchema = z.object({
  provider: z.enum(["openai", "gemini", "voyage", "jina", "cohere", "together", "vllm"]),
  baseUrl: z.string().url(),
  apiKey: z.string(),
});

const embeddingModelSchema = z.object({
  connectionId: z.string(),
  model: z.string(),
  dimensions: z.number().optional(),
  // provider 专有参数
  inputType: z.string().optional(),      // Voyage/Cohere: "document"/"query"
  taskType: z.string().optional(),        // Jina: "retrieval.passage" / Gemini: "RETRIEVAL_DOCUMENT"
});
```

---

## 七、下一步

1. 确认是否需要支持所有 7 个 embedding provider，还是只支持 OpenAI 兼容 + vLLM
2. 设计 `EmbeddingProvider` / `RerankerProvider` 接口和 Zod schema
3. 实现适配层，优先支持 vLLM（当前）+ OpenAI（最通用）
4. 扩展 Settings API 支持 embedding/reranker 连接配置
