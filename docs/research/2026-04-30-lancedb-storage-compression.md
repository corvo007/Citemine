# LanceDB 存储压缩调研

> 日期：2026-04-30；第 2 轮复核 2026-10-31～11-01（见文末 Session 2）
> 状态：调研完成；第 2 轮的方案与 LanceDB 升级 11-01 用户决定暂缓（`docs/plans/shelved.md`）
> 触发：data/lancedb/ 目录 ~1.7GB（~1800 篇论文），讨论是否需要向量压缩
>
> **前提已过期**：本轮按 1024 维、"碎片为主"计算；10-18 起为 4096 维（Qwen3-Embedding-8B），碎片已不是问题，大头是原始向量本身。现状与结论以 Session 2 为准。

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

---

## Session 2 [2026-10-31～11-01] 4096 维下的复核与 LanceDB 升级评估

> 起因：数据目录 5.4 GB，其中向量库 2.5 GB；用户要求重新调研。方法：两个调研 agent（MRL 降维；LanceDB 存储与索引）+ 一个升级评估 agent，加本机实测。测量脚本是一次性的，未入库；方法写在各节，可复现。

### S2.1 现状（实测，10-31）

| 部分 | 大小 | 说明 |
| --- | --- | --- |
| 数据文件 | 1.94 GB | = 118,323 × 4096 × 4 B，几乎全是原始向量（Qwen3-Embedding-8B，SiliconFlow `dimensions: 4096`） |
| 其余列（id、workId、caption 等） | 约 0.15 GB | 去掉 `caption` 不值得，ANN 结果还在读它 |
| `_indices` | 521 MB | IVF_HNSW_SQ **31 段**（SQ 每行约 dim + 8 B，加 HNSW 图，实测 4.4 KB/行）+ workId BTree |
| 版本 / 碎片 | 2 个版本、30 个小碎片 | 启动时的 `optimize()` 在清旧版本，**碎片已不是问题**（更正 §2.3） |

**新发现：增量索引段永不合并，并挡住碎片合并。**
- Node 的 `optimize()` 按"整理碎片 → 清旧版本 → 更新索引"的顺序跑，参数全用默认值。有新行时，更新索引这一步会追加一段增量索引。
- HNSW-SQ 的默认分区目标是 2^20 行，所以全表只有一个分区；分区不分裂（要到约 4.2M 行才分裂），增量段就不合并。
- 碎片整理只合并被同一组索引段覆盖的相邻碎片，所以每段各管一个碎片，30 个小碎片一直合不了。
- JS 接口里唯一的合并办法是 `createIndex("vector", { config, replace: true })`。修复在 Lance PR #8742（Lance 15），截至 10-31 还没有任何 LanceDB 版本包含它。
- 实测（副本）：31 段与 1 段的检索延迟相同（14.5 vs 14.9 ms）。0.26.2 重建只要 21.6 s，峰值内存 4.2 GB；重建后 `optimize` 把碎片 30 → 1，并清掉 540 MB 旧版本。

### S2.2 本机实测：各方案与 4096 维 float32 精确检索的前 50 名重合度

方法：
- **查询**：304 条——54 条不重复的用户提问，加 250 条随机抽取的 DR `search_library` 检索词；用应用自己的嵌入代码按 query 模式嵌入。
- **基准**：对全部 118,323 个向量做精确余弦检索，取前 50 名（快搜每条查询的 ANN 候选数就是 `maxCandidates=50`）。
- **截断**：取前 k 维后重新归一化。
- **float16**：把存储的向量就地舍入成 f16 再精确检索。
- **生产路径**：和 `LocalRetrieval` 一样调用 `search(v).limit(50).where("workId IN (…)")`。

| 方案 | 前 50 名重合度（均值） | 最差 10% | 前 10 名重合度 | 用户提问 / DR 检索词（@50） |
| --- | --- | --- | --- | --- |
| float16（4096 维） | **100%** | 100% | 100% | 100% / 100% |
| 截断 2048 维 | 90.3% | 84% | 89.2% | 87.8% / 90.9% |
| 截断 1024 维 | 83.8% | 74% | 82.0% | 80.3% / 84.6% |
| 截断 512 维 | 76.6% | 64% | 74.0% | 72.6% / 77.4% |
| 截断 256 维 | 66.9% | 48% | 64.2% | 61.2% / 68.1% |
| 现有 HNSW-SQ 索引 | 98.7% | 98% | 98.4% | 98.1% / 98.8%；延迟 p50 15 ms、p95 20 ms |

- **API 低维输出 = 截断后再归一化。**20 段文本（10 条查询 + 10 段正文），`dimensions=1024/512` 的结果与 4096 维截断再归一化的余弦 ≥ 0.99987；同一文本请求两次的余弦是 0.99992，差异在 API 自身波动范围内。Qwen 官方示例代码也是"切片 + L2 归一化"，模型没有投影层。所以降维不用重新嵌入（真要重新嵌入，全库约 3,300–6,000 万 token、¥9–17）。
- **重合度不等于质量。**换进来的段落可能同样相关；用户提问（中文多）的变化比 DR 检索词大约 4–5 个百分点。外部英文基准：2048 维几乎无损（SciFact 99.9%），512 维保留 97–99%，256 维在难领域只剩约 93%；1024 维和中文都没有直接数据。

### S2.3 LanceDB 升级评估（0.26.2 → 0.40.0）

**版本：**
- 我们一直装的是 0.26.2（2026-02-09，Lance 2.0.0）：`package.json` 自 03-13 起写 `^0.26.2`，对 0.x 只放行 0.26.x 补丁，所以从没跟进。
- 之后已发 12 个版本，0.40.0（10-07）用 Lance 13.0.0，0.41.0（10-29）用 Lance 14.0.2。
- Lance 的大版本号几乎随每次 LanceDB 发版跳一次，"2.0 → 14"并不意味着差了好几年。

**副本实测**（`cp -c` 克隆的三份副本，0.40.0 装在 scratch，跳过可选依赖和安装脚本）：

| 项目 | 结果 |
| --- | --- |
| 数据兼容 | 0.40 直接读旧表：行数、表结构不变，40 条精确检索结果与 0.26 完全一致；`toArray()` 返回值类型一致，Zod 解析不受影响 |
| **旧向量索引** | **被 0.40 悄悄丢弃**（`Index vector_idx has unrecognized type /lance.table.VectorIndexDetails, ignoring it`），检索退化为全表扫描：p50 206 ms、p95 370 ms（原 14.5 / 16 ms）。升级 agent 读源码推断"旧索引可直接用"，被实测推翻 |
| 照常启动能否自愈 | 能。模拟启动流程：`ensureVectorIndex` 看不到索引就新建（23 s，没有重名冲突），随后 `optimize` 把碎片 30 → 1、清掉 540 MB；之后检索 8.5 ms，不再有警告 |
| 重建后的检索 | 0.40 单段索引：召回 98.1% / 95.3%（两次重建），p50 8.4 ms。0.26.2 单段对照：召回 97.8%，14.9 ms。**提速来自新引擎，与合并分段无关**；单次省 6 ms，用户感觉不到（快搜本地中位约 9 s） |
| 退回旧版 | 可行：0.40 写入、删除、整理、新建表（默认 2.2 格式）后，0.26.2 仍能读、能检索，也能读 0.40 新建的表；0.26.2 读 0.40 建的索引召回 95.1%、13.8 ms。上游不测这么远的降级，所以以实测为准，退回前要先备份 |

**代码与打包：**
- **代码不用改。**我们的调用都在（含 `EmbeddingWriter` 的 `mergeInsert`）；`tableNames` 从 0.38 起被标记弃用，但仍可用。
- **Node ≥ 22。**SEA 复制构建机的 Node：本机 24、CI 22，都满足。
- **原生库变大：**macOS arm64 100 → 254 MB，Windows x64 151 → 340 MB，Linux x64 139 → 212 MB。macOS 和 Windows 主要因为 0.33 / 0.37.1 改用 ThinLTO 编译，不是调试信息。
- **可选依赖：**0.31 起发布的包把 `openai@4.29.2`、`@huggingface/transformers@3.0.2` 列为可选依赖，默认会装，后者再带上 onnxruntime-node（188 MB）、onnxruntime-web 和 sharp；Linux 上 onnxruntime 的安装脚本还会下载 CUDA 包。它们只在 LanceDB 的嵌入函数里被懒加载，我们不用这个功能。
  - 问题在于 `scripts/package.mjs` 和 `build-sea.mjs` 会把装上的可选依赖全部打进发布包，每个平台多约 340 MB。
  - 不能用 `--ignore-optional`，否则各平台原生库也会被跳过；要在两个脚本里加排除名单，CI 设置 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`。
- **小问题：**
  - Lance 13 / 14 读 2.0 格式表变慢（lance #10087，上游测得 2.7 倍；本机全表扫描只慢约 14%）；
  - 每次 `optimize()` 泄漏 1–2 个文件句柄（#9934）；
  - Windows 提交时会打一条无害警告（#10435）。
  - 前两个的修复都在 Lance 15。
- **0.41 不如 0.40：**它把 BTree 索引格式升到 v1，退回时 0.26.2 会跳过这个索引，过滤变慢，结果仍正确。

**升级的收益：**
- 向量检索快约 40%，用户感觉不到；
- IVF_RQ 在 4096 维可用了（0.39 起），但我们不打算换；
- 我们真正想要的修复（跨索引段的碎片合并、句柄泄漏、旧格式扫描变慢）都在 Lance 15，截至 11-01 还没有任何 LanceDB 版本用上它。

### S2.4 各方案结论

- **float16 存储（推荐，随升级一起做）：**
  - 精确检索无损，原始向量减半（1.94 → 0.97 GB），总量约 1.6 GB；SQ 索引大小不变。
  - 0.26.2 就支持 f16 向量列和在其上建索引（查询按 f32 发送，由引擎转换；Mac 版编译了 fp16 内核）。
  - 把现有列转成 f16 会丢索引，必须重建。
  - 还没测：f16 加 HNSW-SQ 索引后的真实召回（JS 没有对应测试，只有源码路径）。
  - 已知 bug：f16 的 k-means 在 L2 距离加大数值时会死循环（lance #8607），我们用余弦，不受影响。
- **索引分段重建（推荐，随升级一起做）：**在 `indexStats().numIndices` 超过阈值时 `replace: true` 重建。Lance 15 只修碎片合并，分段本身仍不合并，所以这个修复迟早要加。代价：118K 行重建约 20 s、峰值约 4 GB 内存。
- **降维（不做）：**截断已有向量就能降维，但 1024 维前 50 名平均变 16%，质量影响要靠重排后的证据加相关性标注才能判断；检索质量目标（直接相关率 > 80%）尚未达成，不拿质量换空间。
- **IVF_RQ / RaBitQ（不做）：**0.26.2 在 4096 维下 16 位累加器溢出，结果近乎随机（lance #7157，修复在 Lance 12 / lancedb 0.39+，#8908 仍开着）；即使可用也只省索引那 0.5 GB，而现在召回 98.7%、15 ms。
- **不存原始向量：**做不到。Lance 始终保留原始向量列，FLAT 类索引还要再存一份。

| 方案 | 现在（11.8 万向量） | 1 万篇（约 52 万向量，按比例推算） |
| --- | --- | --- |
| 现状 | 2.5 GB | 约 11 GB |
| float16 + 重建索引 | 约 1.6 GB | 约 7 GB |
| float16 + 1024 维 | 约 0.5 GB | 约 2.3 GB |

### S2.5 决定（11-01）

- **用户："后面再做吧"**：LanceDB 升级、float16、索引分段重建都暂缓，记入 `docs/plans/shelved.md`。
- **建议的重启条件**：首个基于 Lance ≥ 15 的 LanceDB 发布满两周；或者向量库空间成为问题。届时三件事合成一次迁移。
- **升级检查单：**
  1. 先备份 `data/lancedb`（迁移时旧数据和旧索引要等下一次启动整理才删除，要预留约 2 倍空间）；
  2. 两个打包脚本加可选依赖排除名单（`openai`、`@huggingface/transformers` 及其依赖、`@types/*`），CI 设置 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`；核对新版本的依赖清单有没有又多了什么；
  3. 首次启动确认向量索引已自动重建，没有 `unrecognized type` 警告，检索恢复毫秒级；
  4. 跑 `scripts/test-search-pipeline.ts` 回归，并用 `--trace` 记录启动耗时；
  5. 三个平台做 SEA 冒烟测试；
  6. 如果做 float16：先在副本上测 f16 加 HNSW-SQ 的召回，再迁移，同时加上分段重建的阈值。

### S2.6 仍不确定

- HNSW 每次建出来的召回在 95–98% 之间浮动（40 条查询估计），需要更多查询确认；
- f16 加 HNSW-SQ 索引后的真实召回；
- 规模上来后重建的峰值内存：118K 行用了 4 GB，若随行数线性增长，52 万行会超过 16 GB（推测）；
- 降维对最终证据质量的影响。

### S2.7 证据台账

| 结论 | 来源与类型 | 支撑 | 反证 | 证据强度 | 何时复核 |
| --- | --- | --- | --- | --- | --- |
| f16 对精确检索前 50 名无影响 | 本机实测，304 条查询 | 全部 100% 一致 | 无 | 高 | 换嵌入模型时 |
| API 低维输出 = 截断后再归一化 | 本机实测；Qwen 示例代码、HF modules.json | 余弦 0.9999 ≈ API 波动；官方切片 + 归一化 | SiliconFlow 未公开实现 | 高 | 换服务商时 |
| 截断后重合度 2048 / 1024 / 512 维为 90 / 84 / 77% | 本机实测 | 如表 | 只说明重合度，不代表质量 | 高（重合度） | — |
| 现有索引召回 98.7%、15 ms | 本机实测 | 304 条查询 | — | 高 | 重建索引后 |
| 0.40 丢弃旧向量索引，启动时会自愈 | 本机实测（副本） | 警告原文；扫描 206 ms；自动重建后 8.5 ms | 升级 agent 读源码推断可直接用 | 高 | 实际升级时 |
| 0.26.2 能读 0.40 写过的表和新表 | 本机实测（副本） | 读取、检索、新表行数都正常 | 上游不测这么远的降级 | 中（只测了基本操作） | 实际升级时 |
| 增量段永不合并、挡住碎片合并 | lancedb nodejs/src/table.rs、lance optimize.rs、PR #8742；本机重建后碎片 30 → 1 | 源码与实测一致 | 无 | 高 | 用上 Lance 15 的版本 |
| 0.26.2 支持 f16 列并可在上面建索引；转换列类型会丢索引 | lancedb utils.rs、lance sq / pq / bq builder、schema_evolution.rs 测试 | 代码路径；Python 有 IVF_PQ-on-f16 测试 | JS 没有 HNSW_SQ-on-f16 测试 | 中 | 做 f16 前在副本实测 |
| IVF_RQ 在 4096 维、lancedb 0.39 以下不可用 | lance #7157、#9280、PR #8842、dist_table.rs | 16 位饱和累加 | #8908 仍开着 | 高 | 想用 RaBitQ 时 |
| 0.40 默认装 openai / transformers，只在嵌入函数里懒加载 | npm 元数据；0.40 dist/embedding/*.js | 已核对 | 无 | 高 | 每次升级 |
| 原生库变大主要因为 ThinLTO | lancedb PR #3634、#3735，otool / size 对比 | 体积跳变与 CI 改动时间吻合 | Linux（仍用 fat LTO）也增大了 52% | 高 | lancedb #3012 |
| 英文基准：2048 维近乎无损，512 维保留 97–99% | AWS Neuron 配方、Castillo 博客、arXiv 2605.24297 | 第三方表格 | 一条 GitHub 评论称截到 1024 维"不太好"，没给数据 | 中 | 有中文数据时 |
| 重新嵌入约 ¥9–17 | SiliconFlow 定价（¥0.28 / 百万 token）；token 数为估算 | — | 每 token 字数是经验值 | 中 | 价格变动时 |

### S2.8 来源（Session 2）

- Qwen3-Embedding：<https://huggingface.co/Qwen/Qwen3-Embedding-8B>、<https://arxiv.org/html/2506.05176v3>、<https://github.com/QwenLM/Qwen3-Embedding/blob/main/examples/qwen3_embedding_transformers.py>、<https://github.com/QwenLM/Qwen3-Embedding/issues/21>、<https://github.com/QwenLM/Qwen3-Embedding/issues/111>
- 降维的质量数据：<https://awsdocs-neuron.readthedocs-hosted.com/en/latest/vllm-neuron/docs/model-recipes/qwen3-embedding-8b.html>、<https://dylancastillo.co/posts/matryoshka-vs-pca.html>、<https://arxiv.org/html/2605.24297>、<https://arxiv.org/html/2205.13147>、<https://arxiv.org/html/2506.20923>
- SiliconFlow：<https://docs.siliconflow.com/en/api-reference/embeddings/create-embeddings>、<https://www.siliconflow.cn/pricing>
- LanceDB / Lance 存储与索引：<https://docs.lancedb.com/indexing/vector-index>、<https://github.com/lance-format/lance/blob/main/docs/src/guide/performance.md>、<https://github.com/lance-format/lance/issues/7157>、<https://github.com/lance-format/lance/pull/8842>、<https://github.com/lance-format/lance/issues/8607>、<https://github.com/lance-format/lance/pull/8742>、<https://lancedb.com/blog/feature-rabitq-quantization/>
- 升级：<https://github.com/lancedb/lancedb/pull/4041>、<https://github.com/lancedb/lancedb/pull/3634>、<https://github.com/lancedb/lancedb/pull/3735>、<https://github.com/lance-format/lance/issues/10087>、<https://github.com/lance-format/lance/issues/9934>、<https://github.com/lance-format/lance/issues/10435>、<https://github.com/lance-format/lance/pull/8657>、<https://github.com/lance-format/lance/pull/9481>
