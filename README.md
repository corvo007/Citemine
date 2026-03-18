# CiteMine

学术多模态证据搜索引擎。从学术论文中检索、提取、融合证据，以流式方式生成带引用的研究回答。

TypeScript 全栈实现，单进程架构，SQLite + LanceDB 双存储，支持 OpenAI / Anthropic / Gemini 三家 LLM。

## 核心能力

- **混合检索**：FTS5 全文搜索 + LanceDB 向量近邻，RRF 融合排序，vLLM Reranker 精排
- **多模态 Ingestion**：PDF 下载 → OCR（MineU / PaddleOCR / GLM）→ 分块 → Embedding → 入库
- **全文提取**：13 家出版商 HTML 抓取 + Elsevier/Springer API，跳过 OCR 提速 10-20x
- **在线搜索**：Semantic Scholar + CrossRef + OpenAlex → Unpaywall PDF → 自动入库扩充语料
- **流式回答**：SSE 实时推送证据 + LLM 流式生成带 `[ctx-N]` 引用的回答
- **Zotero 导入**：从本地 Zotero 库批量导入论文及 PDF
- **动态并发**：stall 检测 + worker 自动扩容（3→6），异步重叠管线

## 技术栈

| 层 | 技术 |
|---|------|
| HTTP | [Hono](https://hono.dev) + @hono/node-server |
| 数据库 | SQLite (better-sqlite3) + FTS5 |
| 向量搜索 | [LanceDB](https://lancedb.com) (HNSW-SQ) |
| ORM | [Drizzle](https://orm.drizzle.team) |
| Embedding | vLLM — Qwen3-VL-Embedding-2B |
| Reranker | vLLM — Qwen3-Reranker-0.6B |
| LLM | OpenAI / Anthropic / Gemini（原生 SDK） |
| 浏览器自动化 | [Patchright](https://github.com/nicedayzhu/patchright) |
| 验证 | [Zod](https://zod.dev) (v4) |
| 运行时 | Node.js (tsx) / Electron（桌面分发） |

## 前置依赖

- **Node.js** ≥ 20
- **yarn**
- **vLLM** 两个实例：
  - Embedding 服务（端口 8080）：`Qwen3-VL-Embedding-2B`
  - Reranker 服务（端口 8081）：`Qwen3-Reranker-0.6B`
- **OCR 服务**（MineU / PaddleOCR / GLM 任选其一）
- **LLM API Key**（OpenAI / Anthropic / Gemini 任选其一）

## 快速开始

```bash
# 安装依赖
yarn

# 配置环境变量
cp .env.example .env
# 编辑 .env，填入 API key 等配置

# 配置 Provider（LLM 连接、模型参数）
# 编辑 presets/providers.json

# 启动开发服务器
yarn dev
# 服务运行在 http://127.0.0.1:3000
```

### 验证服务

```bash
# 健康检查
curl http://127.0.0.1:3000/health

# API 文档（Swagger UI）
open http://127.0.0.1:3000/api/ui
```

## 配置

三层配置，初始化后 DB 是唯一数据源：

| 文件 | 内容 |
|------|------|
| `presets/defaults.json` | 检索权重、期刊质量、OCR 模式 |
| `presets/providers.json` | LLM 连接 + 模型注册表 |
| `presets/balanced.json` 等 | 质量预设（topN / maxResults / 角色→模型映射） |

LLM 采用 connection + model 注册表：
- `llmConnections`：连接 ID → `{ provider, baseUrl, apiKey }`
- `llmModels`：模型 ID → `{ connectionId, model, maxTokens, temperature }`

## API

| 端点 | 说明 |
|------|------|
| `GET /health` | 健康检查 |
| `POST /api/queries` | 查询（返回 SSE 流） |
| `GET /api/papers` | 论文列表 |
| `GET /api/libraries` | 库列表 |
| `GET /api/media` | 媒体资源 |
| `GET /api/settings` | 完整配置 |
| `GET /api/settings/providers` | Provider 配置 |
| `POST /api/settings/providers` | 保存 Provider |
| `GET /api/settings/globals` | 通用设置 |
| `POST /api/settings/globals` | 保存通用设置 |
| `POST /api/settings/presets` | 预设 CRUD |
| `POST /api/zotero` | Zotero 导入 |

完整 OpenAPI 文档：`GET /api/doc`

## 项目结构

```
src/
├── Entry.ts              # 入口：dotenv → DB 初始化 → 服务启动
├── App.ts                # Hono 路由 + 中间件 + 错误处理
├── DB/                   # Drizzle schema + 初始化 + 种子数据
├── Lib/                  # 核心工具（ProviderRegistry, PipelineContext, Retry, RRF, SSE...）
├── Providers/            # 外部服务适配
│   ├── LLM.ts            #   OpenAI / Anthropic / Gemini 统一调用
│   ├── Search/           #   学术搜索（ArXiv, S2, OpenAlex, CrossRef）
│   ├── Download/         #   PDF 下载（浏览器 / Fetch）
│   ├── OCR/              #   OCR（MineU, PaddleOCR, GLM）
│   ├── FullText/         #   全文提取（13 家出版商 HTML + API）
│   └── Zotero/           #   Zotero 本地 API
├── Services/             # 业务编排
│   ├── Ingestion/        #   PDF → OCR → Embedding → 入库
│   ├── Query/            #   查询规划 → 检索 → 融合 → 精排 → 回答
│   └── Online/           #   在线搜索 → PDF 下载 → 自动入库
├── Routes/               # HTTP 端点
└── Types/                # Zod schema（唯一类型来源）
```

依赖方向：`Lib/ ← Providers/ ← Services/ ← Routes/`

## 检索管线

```
用户问题
  → LLM 多查询扩展
  → 并行：FTS5 全文搜索 + LanceDB ANN 向量搜索
  → RRF 融合排序
  → vLLM Reranker 精排
  → Evidence 组装（SSE 实时推送）
  → LLM 流式回答（带 [ctx-N] 引用）
```

## 开发

```bash
yarn dev          # 启动开发服务器（tsx --watch）
yarn typecheck    # 类型检查
yarn lint         # ESLint
yarn format       # Prettier 格式化
yarn db:generate  # 生成 Drizzle 迁移
yarn db:push      # 推送 schema 到数据库
```

Pre-commit hook 自动运行 lint-staged + Prettier。

## 性能目标

| 指标 | SLO |
|------|-----|
| 首条证据 | < 5s (p95) |
| Local 检索完成 | ≤ 30s (p95) |
| Online 检索完成 | ≤ 60s (p95) |

## License

Private
