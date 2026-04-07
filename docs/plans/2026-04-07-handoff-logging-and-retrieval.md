# 交接文档：日志改造 + 检索质量修复

> 日期：2026-04-07
> 状态：日志完成，检索大部分完成，2 个待办

## 已完成

### 日志系统改造（全 5 阶段）

pino + AsyncLocalStorage + SplitTransport，替换 350+ console 调用。

- `src/Lib/Logger.ts` — pino multistream（stderr pino-pretty + pino-roll JSON 文件），ALS proxy，`out()`/`log`/`runWithLogContext`
- `src/Lib/SplitTransport.ts` — 自定义 stream：诊断日志 → stderr，`output:true` → 跳过
- `src/Lib/RequestLogger.ts` — Hono 中间件注入 requestId 到 ALS
- `src/Lib/PipelineContext.ts` — `runInPipelineContext` wrapper
- ALS 注入点：QueryExecutor、Orchestrator、Routes/Papers、CLI search/dr
- CLI：`--quiet`/`--silent`/`--verbose` 映射到 pino level
- CLI 启动时 `cleanupOrphanQueriesOnStartup` 防止孤儿查询阻塞 library switch
- 额外修复：Zod v4 `toJSONSchema` transform 兼容（`io: "input"`）
- 额外修复：pino-pretty 时间格式 `SYS:HH:mm:ss.l`（本地时区 + 正确毫秒）

### 检索质量修复

| 修复 | 文件 | commit |
|------|------|--------|
| FTS5 精确短语 → per-word OR | `LocalRetrieval.ts` | `5f6caed` |
| per-work 多样性上限移到 reranker 前 + MAX_PER_WORK 3→2 | `QueryExecutor.ts`, `CandidateFusion.ts` | `a2aca4f` |
| text region 不生成 caption_text view | `ObjectProjection.ts` | `fa41add` |
| filterShortChunks 共享函数 | `LocalRetrieval.ts`, `QueryExecutor.ts` | `3d38869` |
| isLikelyHeading 启发式（编号前缀 + 句末标点） | `Lib/ChunkFilter.ts` | `4de6254`, `6e711e2` |
| 过滤 References/参考文献/Keywords/关键词/文章信息/致谢/Author 等 | `Lib/ChunkFilter.ts` | `240b19e`, `507f41e`, `1f50107` |
| 无 caption 图片不生成占位符 view | `ObjectProjection.ts` | `d87ab4a` |
| CLI evidence 显示 contextId + snippet + 去 prefix | `CLI.ts` | `a2aca4f` |

## 待办（2 个）

### 1. 跨语言召回优化

**问题**：英文查询搜不到库里有中文全文的论文。

**复现**：test-final 库有 3 篇 apoferritin 论文（6dcb5065, 14c55a21, abdc88a7），其中 2 篇有中文全文（通过 OCR 翻译入库），共 79 个包含 "apoferritin" 的 chunk。

**查询对比**：

| 查询 | 语言 | 结果 |
|------|------|------|
| `去铁铁蛋白纳米笼在肿瘤治疗中的药物递送机制` | 中文 | top-4 全是 apoferritin 论文 ✅ |
| `apoferritin drug delivery mechanisms in cancer therapy` | 英文 | top-10 无一篇 apoferritin 论文 ❌ |

**根因排查（已做）**：

1. **FTS 层**：英文查询 `"apoferritin" OR "drug" OR "delivery"` scoped to test-final，FTS 只返回 2 个 online- 前缀的 work。原因：
   - "apoferritin" 在中文 chunk 中存在（专有名词不翻译），FTS 能匹配
   - 但 "drug" 和 "delivery" 在中文 chunk 中是 "药物" 和 "递送"，FTS 匹配不到
   - 验证命令：`node -e` 直接查 retrieval_views_fts，确认 apoferritin 论文的 chunk 只有 "apoferritin" 匹配，缺少 "drug"+"delivery" 的共现

2. **ANN 层**：英文 query embedding 和中文 chunk embedding 的向量相似度低。当前 embedding 模型是 Qwen3-VL-Embedding-2B，虽然支持多语言，但英文 query "apoferritin drug delivery" 和中文 chunk "去铁铁蛋白纳米笼的药物递送" 的 embedding 距离远于同语言匹配。

3. **Planner 层**（核心缺口）：
   - `PlannerPrompt.ts` L17-21：`If the input is in English, omit sourceLanguage, nativeRewrites, and nativeKeyphrases entirely.`
   - 中文查询时 planner 生成英文 rewrites + 中文 nativeRewrites → FTS 和 ANN 都搜两种语言
   - 英文查询时 planner 只生成英文 rewrites → FTS 和 ANN 只搜英文 → 中文 chunk 被完全忽略

4. **Reranker 层**：即使 FTS/ANN 召回了少量 apoferritin chunk，reranker（Qwen3-Reranker-0.6B）给 "drug delivery in cancer" 通用英文论文打分 0.884，给 apoferritin 中文论文打分低于 cutoff 0.644 → 被排出 top-10。

**验证数据**：
```
# FTS 层验证
query: "apoferritin" OR "drug" OR "delivery" (scoped to test-final)
→ 只返回 2 个 online- 前缀的 work（不是 apoferritin 论文）

# 中文 chunk 内容验证
6dcb5065 (apoferritin 论文): 39 chunks 含 "apoferritin", 0 chunks 含 "drug"
14c55a21 (apoferritin 论文): 40 chunks 含 "apoferritin", 40 chunks 含 "drug", 0 chunks 含 "delivery"
→ 英文 "delivery" 在中文 chunk 中不存在（对应中文是 "递送"）

# Reranker 层验证
verbose 模式: "95 in → 10 out, cutoff=0.644"
apoferritin 论文的 chunk 分数低于 0.644 → 全部被过滤
```

**难点**：不能硬编码 "英文查询→生成中文 rewrites"——库里可能有日文/韩文/德文论文。需要库语言感知。

**候选方案**：

| 方案 | 描述 | 优点 | 缺点 |
|------|------|------|------|
| A. Planner 感知库语言 | 查询库的语言分布统计，传给 planner，让它生成对应语言的 rewrites | 精确，按需生成 | 需要维护语言统计，planner prompt 更复杂 |
| B. 始终生成多语言 rewrites | planner 无论查询语言都生成英/中 rewrites | 简单，无需库感知 | 浪费 token（库里没中文论文时白生成），硬编码中文 |
| C. 多语言 embedding 模型 | 换用跨语言对齐更好的 embedding（如 multilingual-e5-large） | 根本解决，无 prompt 改动 | 需要重新 embed 全库，模型可能不如 Qwen3 |
| D. 入库时双语索引 | 中文论文入库时同时存英文翻译 chunk（用 LLM 翻译） | FTS 层直接解决 | 存储翻倍，翻译成本高，翻译质量影响检索 |

**建议优先级**：A > C > B > D。方案 A 改动最小（只改 planner prompt + 传库语言统计），效果精确。

**CLAUDE.md 已记录**：`跨语言召回优化` 条目在进行中表格。

### 2. Reranker 偏好通用论文

**问题**：英文查询时，即使 apoferritin 论文的 chunk 进入了候选集，reranker 也给通用论文打更高分。

**复现**：

```
查询: "apoferritin drug delivery mechanisms in cancer therapy"
reranker 输入: 95 candidates
reranker 输出: 10 candidates (cutoff=0.644)

top-10 中的论文（无一篇 apoferritin 论文）:
[1] Overcoming the stability... of inorganic nanoparticles (0.884)
[2] same paper, different chunk (0.884)
[3] Polyglycerol Functionalized boron carbide nanoparticle (0.718)
[5] Differential uptake of nanoparticles by endothelial cells (0.702)
[7] Genetically engineering encapsulin protein cage (0.689) ← 最接近但不是 apoferritin
[9] Taste masking of granulated acetaminophen (0.682) ← 完全不相关

apoferritin 论文的 chunk 分数: 低于 0.644（被 cutoff 淘汰）
```

**分析**：

Qwen3-Reranker-0.6B 是通用语义相关性模型。查询 "apoferritin drug delivery mechanisms in cancer therapy" 中：
- "drug delivery mechanisms in cancer therapy" 占 6/7 个实词 → reranker 按这部分匹配
- "apoferritin" 只占 1/7 → 权重低
- 通用 drug delivery 综述论文覆盖了 6/7 的关键词 → 高分
- apoferritin 论文只覆盖 "apoferritin" + 部分 "delivery" → 低分

对比中文查询 "去铁铁蛋白纳米笼靶向递送"：
- "去铁铁蛋白" + "纳米笼" + "靶向" + "递送" → 4 个实词全是 apoferritin 特有的
- reranker 给 apoferritin 论文打高分（0.623, 0.579, 0.566）→ 正确进入 top-4

**结论**：这不完全是 reranker 的 bug——英文查询本身太泛（"drug delivery in cancer" 是一个大领域），而 "apoferritin" 只是其中一个具体载体。reranker 按语义相关性排序是合理的。

**但用户的意图**是搜 apoferritin，不是搜 drug delivery 综述。问题的核心是：**查询中的低频专有名词（apoferritin）应该比高频通用词（drug, delivery, cancer）有更高权重。**

**可能的改进方向**：

1. **Keyword boost（推荐）**：在 reranker 之前，检测查询中的低频专有名词（在库里出现频率低的词），给包含这些词的 chunk 加一个 RRF 分数 bonus。这样 apoferritin chunk 在进入 reranker 时排名更高，更可能进入 top-N。
   - 实现：统计每个查询 keyword 在 FTS 索引中的 document frequency，低 DF 的词权重更高
   - 类似 BM25 的 IDF 思想，但应用在 RRF 融合阶段

2. **Reranker topN 调大**：当前 reranker 输出 top-10，如果调到 top-20，apoferritin chunk 可能在 11-20 位。但这会增加 evidence 数量，answer 生成成本更高。

3. **Query reformulation**：检测到查询包含专有名词时，生成一个 focused 子查询只搜该名词（"apoferritin"），和原查询的结果合并。类似 query decomposition。

4. **不改**：接受这是正确行为。用户如果只想搜 apoferritin，应该用更精确的查询 "apoferritin"，而不是 "apoferritin drug delivery mechanisms in cancer therapy"。

**注意**：修复问题 1（跨语言召回）后，中文 apoferritin chunk 会被召回，reranker 可能给中文 chunk 打不同的分——问题 2 可能自动缓解。建议先修问题 1 再评估问题 2 是否仍需单独修复。

## 关键文件

| 文件 | 作用 |
|------|------|
| `src/Lib/Logger.ts` | pino 核心 + ALS proxy + out() |
| `src/Lib/SplitTransport.ts` | stderr pino-pretty stream |
| `src/Lib/ChunkFilter.ts` | isLikelyHeading + isNonEvidenceSection |
| `src/Lib/ObjectProjection.ts` | 入库时 region → view 转换 |
| `src/Lib/CandidateFusion.ts` | per-work 多样性 MAX_PER_WORK=2 |
| `src/Services/Query/LocalRetrieval.ts` | FTS OR 查询 + filterShortChunks |
| `src/Services/Query/QueryExecutor.ts` | fuseCandidates 在 reranker 前 |
| `src/Services/Query/PlannerPrompt.ts` | 双语 rewrite 逻辑（待改） |
