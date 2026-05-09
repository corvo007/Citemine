# Settings Health Check — 配置验证端点设计

**创建日期**：2026-05-09
**状态**：设计完成，待实施（随前端开发）
**优先级**：中（前端配置页依赖）

## 问题

用户配好 apiKey/baseUrl 后，无法在发起查询前验证配置是否正确。Preflight 只检查字段非空，不验证：
- 凭证是否有效（apiKey 过期、填错）
- 服务是否可达（baseUrl 拼写错误、provider 宕机）
- 模型是否存在（model name 拼错）

用户必须发一次真实查询才能发现配置问题——DR 模式下可能浪费 10+ 分钟才暴露。

## 端点设计

### `POST /api/settings/healthcheck`

**请求体**：
```json
{
  "targets": ["all"]
}
```

或指定检查某些服务：
```json
{
  "targets": ["llm", "embedding", "reranker", "search", "ocr", "easyScholar"]
}
```

**响应体**：
```json
{
  "results": [
    { "service": "llm:SiliconFlow/DeepSeek-V3.2", "status": "ok", "latencyMs": 1200 },
    { "service": "llm:MiMo/mimo-v2.5-pro", "status": "ok", "latencyMs": 800 },
    { "service": "embedding", "status": "ok", "latencyMs": 350 },
    { "service": "reranker", "status": "ok", "latencyMs": 420 },
    { "service": "search:semantic_scholar", "status": "ok", "latencyMs": 600 },
    { "service": "search:crossref", "status": "ok", "latencyMs": 900 },
    { "service": "search:pubmed", "status": "error", "error": "timeout after 15000ms" },
    { "service": "ocr:mineru", "status": "ok", "latencyMs": 200 },
    { "service": "easyScholar", "status": "error", "error": "invalid secretKey (code=40001)" }
  ],
  "summary": { "total": 9, "ok": 7, "error": 2 }
}
```

### 各服务验证方法

| 服务 | 验证请求 | 超时 | 预期成本 |
|------|---------|------|---------|
| LLM provider（每个 model） | `chatComplete({ messages: [{ role: "user", content: "hi" }] })` — 使用 model 配置的 maxTokens，不额外限制 | 10s | 几个 tokens |
| Embedding | `embed(["test"])` → 检查返回维度 = 配置的 `dimensions` | 10s | ~0 |
| Reranker | `rerank("test query", ["test document"], topN=1)` | 10s | ~0 |
| Search: S2 | `GET /graph/v1/paper/search?query=test&limit=1` | 10s | 免费 |
| Search: CrossRef | `GET /works?query=test&rows=1` | 10s | 免费 |
| Search: OpenAlex | `GET /works?search=test&per_page=1` | 10s | 免费 |
| Search: PubMed | `GET /esearch.fcgi?term=test&retmax=1` | 10s | 免费 |
| Search: arXiv | `GET /api/query?search_query=test&max_results=1` | 10s | 免费 |
| Search: bioRxiv | `GET /details/biorxiv/2024-01-01/2024-01-02` | 10s | 免费 |
| Search: CORE | `GET /search/works?q=test&limit=1` | 10s | 免费 |
| OCR: MinerU | API status 端点（如有）或提交空任务检查认证 | 15s | 免费 |
| OCR: GlmOcr | 发一个最小 PDF 页验证认证 | 15s | ~0 |
| OCR: local_docling | 检查 native addon 是否加载成功 | 1s | 免费 |
| EasyScholar | 查询已知期刊 "Nature" | 5s | 免费 |
| PDF Source: Unpaywall | `GET /v2/10.1038/nature12373?email=<configured>` | 10s | 免费 |
| PDF Source: SciHub | HEAD 请求配置的 mirror URL | 5s | 免费 |
| PDF Source: Wiley TDM | 验证 token 格式（UUID） | 1s | 免费 |
| FullText: Elsevier API | `GET /content/article/doi/10.1016/j.cell.2023.12.034` 带 apiKey+insttoken | 10s | 免费 |
| FullText: Springer API | `GET /openaccess/jats?q=doi:10.1038/s41586-024-07087-8&api_key=<key>` | 10s | 免费 |

### 实施要点

1. **并行执行**：所有检查并行发起（`Promise.allSettled`），总耗时 = 最慢单个服务的超时
2. **只验证启用的 provider**：disabled 的跳过，返回 `status: "skipped"`
3. **不修改状态**：health check 是只读操作，不改 DB、不改 ServiceHealth 状态
4. **LLM 检查覆盖所有 enabled provider 的所有 model**：不只是当前分配的角色
5. **Embedding 维度校验**：embed 返回的向量维度必须 = `settings.embedding.dimensions`，不一致说明模型不匹配
6. **前端集成**：配置页每个 provider 卡片右上角 "Test" 按钮 → 调 healthcheck 只传对应 target → 显示 ✅/❌ + latency

### 不做

- 不做定时自动 health check（增加 API quota 消耗，用户手动触发即可）
- 不做 health check 结果持久化（每次都实时验证）
- 不阻塞启动（启动时不自动 healthcheck，用户主动触发）

## 前端 UX 参考

```
┌─ LLM Providers ──────────────────────────────────┐
│  ✅ SiliconFlow    api.siliconflow.cn   [Test]   │
│     DeepSeek-V3.2  ✅ 1.2s                       │
│                                                   │
│  ✅ DeepSeek       api.deepseek.com     [Test]   │
│     deepseek-chat  ✅ 0.8s                       │
│     deepseek-reasoner  ✅ 0.9s                   │
│                                                   │
│  ❌ MiMo           xiaomimimo.com       [Test]   │
│     mimo-v2.5-pro  ❌ 401 Unauthorized           │
└───────────────────────────────────────────────────┘
│                              [Test All]           │
```

## 依赖

- 前端配置页开发时一并实施
- 后端端点可以先于前端实现（CLI `citemine settings test` 命令可先用）
