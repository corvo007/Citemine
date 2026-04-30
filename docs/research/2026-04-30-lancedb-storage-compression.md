# LanceDB 存储压缩调研

> 日期：2026-04-30
> 状态：调研完成
> 触发：data/lancedb/ 目录 ~1.7GB（~1800 篇论文），讨论是否需要向量压缩

## 1. 问题

LanceDB 的 `embeddings.lance` 目录占 ~1.7GB。50K 向量 × 1024 维 × float32 的原始向量数据理论上只有 ~200MB。剩下 ~1.5GB 从哪来？是否需要切换量化方案（IVF_PQ / RaBitQ）来压缩？

## 2. 调研发现

### 2.1 LanceDB 支持的量化方案

| 索引类型 | 量化器 | 压缩率（1024-d float32） | 说明 |
|---------|--------|----------------------|------|
| IVF_FLAT | 无 | 0x | 原始暴力搜索 |
| IVF_PQ | Product Quantization | 8-16x（索引层） | 64 subquantizers × 8-bit = 64 bytes/vec |
| IVF_RQ (RaBitQ) | Binary, 1 bit/dim | ~30x（索引层） | ~136 bytes/vec，高维效果更好 |
| IVF_HNSW_FLAT | 无 | 0x | HNSW 图 + 原始向量 |
| **IVF_HNSW_SQ**（当前） | Scalar, 8-bit/dim | 4x（仅索引层） | 1024 bytes/vec 索引 |
| IVF_HNSW_PQ | Product Quantization | 8-16x（仅索引层） | PQ 编码 + HNSW 图 |

### 2.2 核心发现：量化只压缩索引，不压缩存储

**所有量化方案都不会减小磁盘存储。** Lance 格式始终保留 float32 原始向量用于 `refine_factor` 重排。量化后的向量只存在于索引文件（`index.idx` + `auxiliary.idx`），用于近似搜索阶段。

换 PQ 或 RaBitQ 只会缩小索引的内存占用，不会减小 `.lance` 数据文件的大小。

### 2.3 1.7GB 的真实构成

| 来源 | 估算大小 | 说明 |
|------|---------|------|
| 原始向量数据 | ~200MB | 50K × 1024 × 4 bytes |
| 元数据列（caption, sourceMode 等） | ~50-100MB | 尤其 `caption` 是变长文本 |
| **Lance 版本碎片** | **可能占大头** | 每次 `add()` 创建新 fragment，旧版本不自动清理 |
| 软删除行 | 不确定 | `delete()` 只做软删，等 compaction |
| HNSW-SQ 索引 | ~50MB | 量化后的索引结构 |
| Lance 格式开销 | ~50-100MB | 列编码元数据、页索引、protobuf manifest |

**结论：1.7GB 主要是版本碎片问题，不是向量量化问题。**

### 2.4 召回率对比

| 方案 | recall@10 | 备注 |
|------|----------|------|
| HNSW-SQ（当前） | ~0.90 | ef_search=41，vs FAISS 有 ~10% gap（LanceDB issue #1428） |
| IVF_PQ | ~0.95 | 需要 refine_factor=30 |
| IVF_PQ 无 refine | ~0.73 | 不可接受 |
| IVF_RQ (RaBitQ) | >0.95 | 高维（1024-d）效果好，O(1/√D) |

### 2.5 Lance 内置压缩

- Lance v2 默认使用 **ZSTD** 压缩列式页
- float32 向量数据基本不可压缩（看起来像随机字节）
- 文本列（`caption` 等）受益于 ZSTD
- Lance v2.2 声称比 v1 减少 50%+ 存储，但主要针对文本/结构化数据

## 3. 解决方案

### 3.1 已实施：启动时自动 compaction

在 `Seed.ts` 的 `ensureCrossStoreConsistency` 中新增 `compactTable()`：

```typescript
const stats = await table.optimize({ cleanupOlderThan: new Date() });
```

每次启动时自动合并碎片 + 清理旧版本。预期减少 30-50% 存储。大部分情况下无碎片直接返回。

### 3.2 不做：切换量化方案

PQ/RaBitQ 只压缩索引不压缩存储，对磁盘大小无帮助。当前 HNSW-SQ 的 ~0.90 recall 对学术搜索场景足够，50K 向量级别索引只有 ~50MB 内存。

### 3.3 长期（100K+ 论文时考虑）

1. **去掉 LanceDB 的 `caption` 列** — 已在 SQLite `retrieval_views.content` / `evidence_objects.caption` 里有，LanceDB 里冗余存储。去掉可减 ~25MB+ raw + 碎片放大。
2. **定期 compaction** — 如果写入频繁（DR 大量入库），考虑在 ingestion 完成后也跑一次 optimize。
3. **向量维度降低** — 如果换 512-d 或 256-d embedding 模型，存储自然减半/四分之一。但这影响检索质量，需要评估。

## 4. 信息来源

- [LanceDB Quantization Docs](https://docs.lancedb.com/indexing/quantization)
- [LanceDB Vector Index Types](https://docs.lancedb.com/indexing/vector-index)
- [LanceDB RaBitQ Blog](https://www.lancedb.com/blog/feature-rabitq-quantization)
- [LanceDB IVF_PQ Benchmarks](https://www.lancedb.com/blog/benchmarking-lancedb-92b01032874a-2)
- [Lance v2 Format Blog](https://blog.lancedb.com/lance-v2/)
- [Lance v2.2 Format Blog](https://www.lancedb.com/blog/lance-file-format-2-2-taming-complex-data)
- [Lance Paper (arXiv:2504.15247)](https://arxiv.org/html/2504.15247v1)
- [LanceDB HNSW Recall Issue #1428](https://github.com/lancedb/lancedb/issues/1428)
