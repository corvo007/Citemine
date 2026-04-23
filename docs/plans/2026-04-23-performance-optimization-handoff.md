# 性能优化 Handoff

**日期**: 2026-04-23
**范围**: Local 搜索速度优化 + Embedding/Reranker 切换 + Reindex 优化 + Code Review 修复

## 成果

Local 搜索从 58.2s 优化到 7.4s（7.8x），SLO 30s 达标 4x。

| 指标 | 优化前 | 优化后 |
|------|--------|--------|
| Local 搜索 | 58.2s | **7.4s** |
| ANN 向量搜索 | 41s（暴力扫描） | 0.06s（HNSW 索引） |
| Reranking | 15s（本地 vLLM 0.6B） | 2.7s（SiliconFlow 8B） |
| Planning | 10s（DeepSeek Chat） | 3.8s（Step-2-Mini） |
| Reindex 速度 | 16 chunks/s（顺序） | 40 chunks/s（并发） |
| Reranker 区分度 | 不相关 0.70 > 相关 0.53 | 不相关 0.000 vs 相关 0.88 |

## 代码变更清单

### 新增

| 文件 | 说明 |
|------|------|
| `src/Lib/EmbeddingTableRouter.ts` | 交替表名路由（embeddings ↔ embeddings_shadow） |
| `src/Routes/Reindex.ts` | Reindex API 路由 |
| `src/Services/Ingestion/ReindexPipeline.ts` | 6 阶段 reindex 管线（checkpoint + 早停 + HNSW 自动建） |
| `docs/research/2026-04-23-reranker-score-discrimination.md` | Reranker 分数区分度调研 |
| `docs/plans/completed-archive.md` | 已完成计划存档（从 CLAUDE.md 迁出） |

### 删除

| 文件 | 原因 |
|------|------|
| `src/Providers/Embedding/SiliconFlow.ts` | 合并到 OpenAICompatible（serviceName 参数） |
| `src/Providers/Reranker/SiliconFlow.ts` | 合并到 OpenAICompatible（serviceName 参数） |

### 核心修改

| 文件 | 变更 |
|------|------|
| `src/Providers/Embedding/OpenAICompatible.ts` | pMap 并发 batch + serviceName + shouldRetry |
| `src/Providers/Embedding/VLLMMessages.ts` | pMap 流水线替代 Promise.all 轮次 |
| `src/Providers/Reranker/OpenAICompatible.ts` | serviceName + top_n + instruction + 宽松结果解析 |
| `src/Services/Ingestion/EmbeddingWriter.ts` | 单次 embedBatch 调用（provider 自管 batch）+ signal 穿透 + tracer span + maybeRebuildIndex + 锁排序 |
| `src/Services/Query/QueryExecutor.ts` | minRerankScore 阈值过滤 + 降级兜底 + stopAllTimers |
| `src/Services/Query/LocalRetrieval.ts` | ann_embed + ann_lance 子 span + tracer 参数 |
| `src/Services/Query/Reranker.ts` | rerank_api span + tracer 参数 + debug 日志恢复 |
| `src/Services/Query/DeepResearch/AgentLoop.ts` | dr_llm_call/dr_tool_call 从 event 改为 addCompletedSpan |
| `src/DB/Seed.ts` | ensureVectorIndex（启动时自动建 HNSW） |
| `src/Lib/PipelineContext.ts` | stopAllTimers() 方法 |
| `src/Lib/PipelineConstants.ts` | 删除 EMBED_FLUSH_SIZE 硬编码 |
| `src/Lib/Tracer.ts` | TID_BACKGROUND 常量 + SUB_SPANS 过滤 stageBreakdown |
| `src/Lib/Daemon.ts` | CITEMINE_API_KEY auto-config 设置 provider type + --debug flag |
| `src/Lib/DaemonClient.ts` | ensureDaemon 传递 debug flag |
| `src/CLI.ts` | --debug / --data-dir / --api-key / --models-dir flags |
| `src/Types/Settings.ts` | siliconflow provider enum + instruction + minRerankScore |

### Tracing 系统修复（11 个文件）

所有 22 个 tracer span 加了 try/finally 保护：`Reranker.ts`、`LocalRetrieval.ts`、`EmbeddingWriter.ts`、`PipelineContext.ts`、`QueryExecutor.ts`、`IngestionPipeline.ts`、`Operations.ts`、`FullTextExtractor.ts`、`OCR.ts`、`PdfSourceDispatch.ts`、`DownloadDispatch.ts`

## 架构决策

### Provider 架构

不再为每个厂商建独立 Provider 文件。`OpenAICompatibleEmbedding(config, serviceName?)` 统一处理所有 OpenAI-compatible API，厂商差异通过 config 字段（batchSize/concurrency/instruction）和 Factory 的 serviceName 参数区分。

### Embedding 参数流

```
settings.embedding.batchSize → provider.embedBatch() 内部 pMap 切分
settings.embedding.concurrency → provider.embedBatch() 内部 pMap 并发度
```

`batchEmbedChunk` 不再切分，直接传全量给 provider。Provider 自己管 batch 边界和并发。

### HNSW 索引生命周期

三个触发点，全部后台非阻塞：
1. **启动**: `Seed.ts:ensureVectorIndex` — 无索引 + >256 行 → 建
2. **Reindex Phase 6**: cutover 后 → 建（acquireIndexBuildLock 协调）
3. **增量写入**: `EmbeddingWriter.ts:maybeRebuildIndex` — 未索引 >20% → 建

### Reindex 安全机制

- 连续 3 次 batch 失败 → 早停 rollback
- 永久失败 >= 5% → 拒绝 cutover
- `_indexRebuildInProgress` 锁协调 Phase 6 与 maybeRebuildIndex
- Reindex 期间 maybeRebuildIndex 跳过（isReindexRequired 检查）
- Cross-library copy 检查 read + write 双表

## Code Review 结果

6 个 reviewer 并行审查（3 feature-dev + superpowers + Codex + tracing 专项），发现 24 个 issue，22 个已修。

### 留后续的 2 个 trace 展示问题

- **M3**: `early_fts` 在 Perfetto 里视觉上嵌套在 `early_ann` 内（实际是兄弟）— 需要规划 pipeline span 的 tid 分配策略
- **M4**: search provider span 都从 `searchStart` 起算，丢失每个 provider 实际请求起始时间 — 需改 `streamSearchProviders` 接口传出 per-provider startTime

## 配置变更

当前生效的配置（非 preset，在 DB 中）：

| 配置 | 值 | 说明 |
|------|---|------|
| embedding.provider | siliconflow | 并发 batch 请求 |
| embedding.model | Qwen/Qwen3-VL-Embedding-8B | 4096 维 |
| embedding.batchSize | 64 | |
| embedding.concurrency | 16 | |
| reranker.provider | siliconflow | |
| reranker.model | Qwen/Qwen3-Reranker-8B | 32K context |
| retrieval.minRerankScore | 0.05 | 过滤不相关结果 |
| llm.planner | step_2_mini (Step-2-Mini) | 4s planning |

Preset 文件（`presets/*.json`）未提交（含 API key），当前 DB 配置为手动设置。

## 下一步

1. **Online 搜索速度**: 97s（SLO 60s），瓶颈在 acquisition（下载+OCR+嵌入），渐进式展示待前端
2. **前端开发**: React 19/Vite/shadcn，所有后端已就绪
3. **Trace 可视化优化**: M3 tid 分配 + M4 per-provider startTime
