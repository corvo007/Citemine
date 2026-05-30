# CiteMine 性能审计报告（静态反模式）

> **生成方式**:13 个 Opus agent 的性能专项 workflow(6 维度静态反模式扫描 + 对抗式验证 + 综合)。后端/CLI/MCP only,前端排除。消耗 ~1.9M tokens / 252 工具调用 / ~20 分钟。**关键诚实声明:静态审计只能定位结构性反模式,真实瓶颈需 `--trace`(教训 #46);本报告 34 条中 17 条标 `needs-trace`,影响需实测确认。** 完整机读发现见同目录 `2026-05-29-performance-audit-findings.json`。
>
> **📊 2026-05-31 trace 回填**:用既有 trace(`data/traces/dr-test-1778581682941`,2026-05-12 MiMo DR run)对关键项做了实测核对 —— **PERF-LLM-1 已实测确认**(各 section step_1 input 9.4K→27.3K,2.9×;Writer 阶段 6.27M token / `$6.61`/run);**PERF-ALGO-2/3 经 trace 反驳**(OCR `regionCount≈45-52/页`,O(n²) 在 ML 推理主导下可忽略,可不修)。结论:既有 trace 的埋点粒度(per-step token/cost、OCR regionCount、`sqlite` span、快搜阶段计时)足够核对这些发现;局限仅在 trace 是**过去运行**,测当前代码或修复效果需跑新 trace。各条详见 📊 标记。


## 范围与方法

**审计对象**：CiteMine 后端 + CLI + MCP（`src/`、`packages/docext/src/`）。`frontend/` 完全排除（一次性原型）。

**方法**：6 维度静态反模式扫描——algorithmic / db-query / network-roundtrip / pipeline-concurrency / memory / llm-cost。每条发现都经过对抗式复核（adversarial verification）：独立重读引用代码、核对调用点、追溯每个调用站点的实际参数（V / L / K / topK / batch size），并与已知主审计文件 `docs/research/2026-05-29-comprehensive-code-audit-findings.json` 交叉比对重叠。

**静态审计的边界（教训 #46）**：静态扫描能确定**结构性低效是否存在**（static-certain），但**真实运行时影响**——某段代码实际执行频率、某个分支命中率、某个 Map 实际增长到多大——只能用 `--trace` 实测确认（needs-trace）。本报告诚实区分两者：把"结构确定存在但量级取决于运行时数据"的发现明确标注 needs-trace，不夸大热度。这正是教训 #46「优化前先 `--trace` 量化，用数据定位瓶颈」的纪律。

本审计共复核 **34 条** 性能发现（去重前）。

---

## 执行摘要

### 按 finalSeverity 分布（去重后 33 条 — PERF-LLM-3 与已追踪 context-bloat 计划重叠但保留为代码定位）

| Severity | 数量 | 占比 |
|---|---|---|
| **P1** | 2 | 6% |
| **P2** | 8 | 24% |
| **P3** | 23 | 70% |

### 按 perfClass 分布

| perfClass | 数量 | P1 | P2 | P3 |
|---|---|---|---|---|
| llm-cost | 7 | 2 | 1 | 4 |
| memory | 7 | 0 | 2 | 5 |
| db-query | 7 | 0 | 3 | 4 |
| network-roundtrip | 6 | 0 | 1 | 5 |
| algorithmic | 5 | 0 | 0 | 5 |
| pipeline-concurrency | 1（PERF-PIPE 5 条中 1 条独立计入 concurrency，其余归 algorithmic/memory/db-query/concurrency） | 0 | 1 | 4 |

> 注：PERF-PIPE-1（concurrency）、PERF-PIPE-2（algorithmic）、PERF-PIPE-3（concurrency）、PERF-PIPE-4（db-query）、PERF-PIPE-5（memory）按各自 perfClass 计入上表。

### static-certain vs needs-trace

| 类别 | 数量 | 占比 |
|---|---|---|
| **static-certain**（结构确定 + 量级可静态估算） | 18 | 53% |
| **needs-trace**（结构确定，量级须实测） | 15 | 44% |
| **uncertain**（是否构成成本取决于 provider 行为） | 1（PERF-LLM-2） | 3% |

### 与已知/已追踪性能项的重叠

- **2 条**明确重叠已追踪计划：PERF-LLM-3（重叠 `docs/plans/2026-05-07-writer-context-bloat-analysis.md`）、PERF-DB-Q-5（重叠主审计 P3 un-projected select）。
- **6 条**与主审计同文件/同代码区但角度正交（perf 角度 vs 主审计的 correctness/concurrency 角度）：PERF-PIPE-1、PERF-MEMO-1、PERF-MEMO-3（SERV-4）、PERF-MEMO-6、PERF-DB-Q-6、PERF-LLM-4（SERV-3）、PERF-LLM-5。
- **其余 ~25 条为全新发现**，主审计未覆盖（特别是 network round-trip 整个维度——主审计的 PROV-5/6/7/8、SW-ABOR-8 均不涉及网络往返冗余）。

### 整体判定

**CiteMine 后端的性能反模式呈两极分布：少数真问题集中在 DR Writer 的 LLM context 成本上，绝大多数是 micro-opt。**

- 真正影响共性热路径的**只有 2 条 P1，均在 DR Writer/LLM context 维度**（PERF-LLM-1 跨 section O(n²) prose 重发、PERF-LLM-3 search_library 全文 topK 无预算）。这与项目已知的 265K-token/step 问题同源。
- **检索/采集管线（Online quick-search）的代码层反模式已基本被既有优化清除**——剩余瓶颈（fulltext API 超时、Sci-Hub 延迟）是非代码层，与 SLO 表一致。本次新发现的网络往返冗余（PERF-NETW 系列）全部是 P2/P3，且大多 needs-trace（命中率取决于运行时）。
- **DB 层无 N+1 灾难**——最严重的 PERF-DB-Q-2（ingest 后 per-paper getPaperMetadata）是已有 batch helper 未被复用的 2 行修复，且所有查询走索引。
- **内存层有 4 个无界 Map/数组**集中在 DR 运行期（CandidateCache、searchLibraryCache、Tracer spans），单次 run 结束即释放，非泄漏，P2/P3。
- **algorithmic 维度 5 条全部 P3**——对抗复核后，原报告夸大的 O(n²)/O(V*L) 在实际调用点都被参数边界（per-page region 数、V=2、tiny Set）压成 micro-opt。

**结论**：优先修 PERF-LLM-1 与 PERF-LLM-3（共性热路径 + 直接降本），其余按需。所有"修复前先 `--trace`"的发现严格遵守教训 #46，不凭直觉投入。

---

## P1 — 高影响

### P1-1. Writer 每写一个 section 都把之前所有 section 全文重发——8-12 section 上 O(n²) prompt 膨胀
- **文件:行**：`src/Services/Query/DeepResearch/Writer.ts:288-290`（构建 `previousSectionText`）、`316-318`（拼入 userMessage）、`63-84`（section 循环）
- **perfClass**：llm-cost
- **热路径频率**：per-dr-step（DR 写作阶段，DR 最长阶段）
- **量级**：O(n²) 累积，n = section 数。Outline 强制 8-12 section（`Prompts.ts:503`）。`previousSectionText` 由**全部**前序 section 拼接（`map((s) => "### ${s.title}\n${s.text}"`），对**每个** section 都重新拼入 userMessage。第 i 个 section 的种子 prompt 携带 section 1..i-1 的完整 prose，累加 ≈ sum(1..n-1) ≈ 45-66 个 section-equivalent 的 prose 被重复发送。代码注释（`Writer.ts:293-306`）明确把该块放在 "prefix cache diverges" 标记（306）**之后**——即这块是**故意 cache-cold 的可变内容，每个 section 全额重新计费**。
- **static-certain / needs-trace**：**static-certain**（结构确定；token 估算因 section 实际长度浮动但 O(n²) 不变）
- **影响**：是已知 Writer 265K-token/step 问题的主要结构性成因。每个 section 的首个 LLM step 都把"目前为止的整篇报告"作为**未缓存输入**重读，且这块在该 section 整个 agent loop 的 prefix 里，所以乘以该 section 的每一步。10-12 section 时这是每 section 数万冗余输入 token。
- **📊 已实测确认(2026-05-31 回填,trace `data/traces/dr-test-1778581682941.trace.json`,2026-05-12 MiMo run,10 section)**：各 section **首步 `step_1` 的 input token 随 section 序号单调递增** —— section 1 = **9,381** → section 10 = **27,254**(**2.9×,+17,873 token**),正是 `previousSectionText` 逐节累加的签名,跨 10 节即 O(n²)。Writer 整阶段 **6.27M input token / 80% 命中缓存 / 单次 DR ≈ `$6.61`**;step_1 的这块前序正文是 cache-cold 的**未缓存增量**(每 section 全额计费)。**本条已从"static 推断"升级为"实测确认 + 量化"。**
- **修复**：把 `previousSectionText` 砍到最多最近 1-2 个 section，或**直接替换为 `prevSectionHandoff` note**（已在 `Writer.ts:82, 313-315` 计算好的紧凑替代品）+ 紧凑的 `outlineSummary`（281-286，已标 [done]）。handoff note 正是为"不带全文 prose 承载跨 section 线索"而设计的。
- **是否重叠已知**：与 `docs/plans/2026-05-07-writer-context-bloat-analysis.md` **相邻但正交**——该计划针对 search_library tool-result 膨胀（topK→5），本条是跨 section 全文重注入，是独立的成本轴，**主审计 JSON 未覆盖，全新**。

### P1-2. search_library 默认 topK=10 把每个 chunk 全文塞进 Writer/agent context，无 per-result 长度预算
- **文件:行**：`src/Services/Query/DeepResearch/Tools.ts:305-327`（search_library handler）、`src/Lib/LlmHelpers.ts:42`（`formatEvidenceBlocks` 原样输出 `r.content`）、`src/Types/DeepResearch.ts:89`（topK 默认 10）
- **perfClass**：llm-cost
- **热路径频率**：per-dr-step（每个 research/writing step 只要搜索就触发）
- **量级**：topK 默认 10。`formatEvidenceBlocks` 逐结果原样渲染完整 `r.content`（`${header}\n${r.content}\n${source}`），**无任何长度上限**——对比候选 abstract 在 `Tools.ts:436` 有 2000 字符上限。`batch_execute` 允许单 step 最多 20 个 local 调用（`Tools.ts:806-808`，schema max 20），search_library 在 `LOCAL_READONLY` 中，所以**单 step 最多 20 × 10 = 200 段全文**。按 1-3K 字符/chunk，单 step 数万 token。
- **static-certain / needs-trace**：**static-certain**（200-passage 最坏情况结构上可达）
- **影响**：Writer/Reviewer/Revision/Evaluator 的**主导 per-step 输入 token 成本**，是 265K-token/step 的主驱动。
- **修复**：按已追踪计划——默认 topK 降到 5（`Types/DeepResearch.ts:89`），在 `formatEvidenceBlocks` 加 per-result 内容预算（超 N 字符截断/摘要），和/或 per-batch_execute 总 token 预算。镜像已对 abstract 应用的 2000 字符上限（`Tools.ts:436`）。
- **是否重叠已知**：**重叠** `docs/plans/2026-05-07-writer-context-bloat-analysis.md`（topK→5、summary mode、result budget）。此处仅钉死精确代码位置（`Tools.ts:305-327`、`LlmHelpers.ts:42`、`Types/DeepResearch.ts:89`），**不作为新发现主张**。

---

## P2 — 中影响

### P2-1. CandidateCache.cache 在整个 DR run 保留每一篇完整 NormalizedPaper，永不驱逐
- **文件:行**：`src/Services/Query/DeepResearch/CandidateCache.ts:10`（cache 声明）、`15-18`（存全量 paper）、`Orchestrator.ts:88`（每 DR run 一个实例）
- **perfClass**：memory ｜ **热路径**：per-dr-step ｜ **measurable**：needs-trace
- **量级**：无界 `Map<string,NormalizedPaper>`。每 DR run 一个实例，跨 coordinator + 所有 researcher + evaluator 共享，穿过每个 `executeSearchOnline`（DR_MAX_SEARCH_RESULTS=40）、`executeGetReferences`、`executeFindSimilar`。`addCandidates` 存**完整** `p`（title + authors + 完整 abstract，~1-3KB/篇）。多子问题 DR 做几十次搜索 × 40 + reference/citation 扩展，累积数千个完整 paper 对象（数量级 ~5-15MB），保留到 run 结束，即便只有传给 `ingest_papers` 的少数被读回。`counter` 单调递增不复位。**结构 static-certain；绝对 MB needs-trace**。
- **影响**：内存随 run 内见过的全部 paper 增长（不是工作集）。DR 热路径上最大的无界累积器，随研究广度扩展。非灾难（单 run，结束 GC 释放）。
- **修复**：用现成 `src/Lib/BoundedMap.ts`（几百条 LRU）封顶，或只存轻量 `SearchCandidate` + 最小 ingest 字段，ingest 时按需重取完整 paper。candidateIds 文档已说明在产出搜索后过期，所以 recency-keyed 有界 ring 安全。
- **是否重叠已知**：重叠主审计的笼统 "unbounded candidateStore" note；本条钉死到 `CandidateCache.cache`、per-run 生命周期、full-paper payload。

### P2-2. 模块全局 searchLibraryCache 存全文段落、无 scope、无界、跨 DR run 残留
- **文件:行**：`src/Services/Query/DeepResearch/Tools.ts:646`（声明）、`666/692`（读/写）、`648-650`（clear）；`toRetrieveResult` 全文拷贝在 `Tools.ts:731`
- **perfClass**：memory ｜ **热路径**：per-dr-step ｜ **measurable**：needs-trace
- **量级**：`const searchLibraryCache = new Map<string,RetrieveResult[]>()` 模块作用域。每条 entry 的 `content` 是**完整段落全文**。仅在 ingest_papers/add_to_library/remove_paper（`Tools.ts:279/363/369`）和 DR 结束（`Orchestrator.ts:300`）清除。mutating 事件之间，writer/researcher 阶段发大量不同 search_library query（batch_execute 扇出，topK ~15），为每个唯一 key 累积原始段落全文。模块全局 → 残留 entry 跨顺序 run 持续到下个 mutating tool。**重 payload static-certain；ingest 间 distinct query 数 needs-trace**。
- **影响**：持有 DR 中最重的瞬态 payload（原始段落全文），无 size cap。同样的大字符串还被写进 `ctx.evidenceRegistry`（`Tools.ts:310`）——**同一段落全文同时在两处保留**，与已知 DR Writer context-bloat 叠加。
- **修复**：把 cache 移入 `ToolContext`（per-run scope，同时修 SERV-4）并加 LRU 上限。更优：只 cache objectIds+scores，format 时从 evidenceRegistry/DB 重新水合 content，避免段落全文双重保留。
- **是否重叠已知**：**重叠** SERV-4（主审计 `Tools.ts:646-694`，concurrency/cross-run 角度）。本条是正交的 **memory 角度**（全文 payload + 无 cap + 与 evidenceRegistry 双重保留），独立报告。

### P2-3. getCorpusOverview 发 5 条独立全扫聚合查询，每条都重建 worksInLibrary 子查询
- **文件:行**：`src/Services/Library/PaperRepository.ts:151-194`（查询在 155, 157-161, 163, 167-172, 176-182）
- **perfClass**：db-query ｜ **热路径**：per-dr-run + per-agent-call ｜ **measurable**：static-certain
- **量级**：每次调用 **5 次 SQLite round-trip**，每条重建 `inArray(works.id, worksInLibrary(libraryId))`。该子查询在 SQLite planner 里是 semi-join/物化子查询（**不是** per-row 相关探测——原报告 "correlated, re-planned per row" 措辞过头）。真实代价：5 次 library 过滤集扫描 + **2 次在未索引列上的 GROUP BY 扫描**（`works.sourceQuality` 无索引、`works.journal` 无索引，已核对 `Schema.ts:62-70` 仅索引 year/citationCount/zoteroKey/titleFp/embedStatus/doi/hash）。~300 篇库：~5 次过滤扫描 + 2 次未索引 groupBy。可合并为 1-2 条查询。
- **影响**：每次 corpus overview 5 查询 + 2 未索引 groupBy 扫描。每 DR run 调一次（`buildWriterHandoff` `Orchestrator.ts:53`，**非每 writer section**，已核实）+ 每次 MCP `get_corpus_overview`（`Tools.ts:764`，agent 可能通过 batch_execute 反复调）。小库可忽略，随 corpus 线性。完全可避免的冗余。
- **修复**：一次性物化 library work-id 集（单 join 到 library_works），再跑**一条** `SELECT year, source_quality, journal, embedding_status, count(*) GROUP BY ...` 在 JS 聚合，topJournals 至多再加一条。5→1-2 查询。仅在 profiling 证明大库下未索引 groupBy 主导时才加 covering index（教训 #48）。
- **是否重叠已知**：无重叠，全新。

### P2-4. ingest 后在 per-paper 循环里调 getPaperMetadata（N 次 works + N 次 journal_quality 查询）而非一次 batchGetPaperMetadata
- **文件:行**：`src/Routes/Papers.ts:315-316`
- **perfClass**：db-query ｜ **热路径**：per-paper（每次 ingest 调用一轮）｜ **measurable**：static-certain
- **量级**：`result.ingested.map(id => getPaperMetadata(id, libraryId))` + `result.skipped.map(...)`。每个 `getPaperMetadata`（`PaperRepository.ts:87-108`）跑 **2 条查询**：works select（带 worksInLibrary 子查询）+ journal_quality_cache 主键点查。K 篇 = 2K round-trip。`batchGetPaperMetadata`（line 112）把两者批成 2 查询（works 按 52 分块，journal-quality 单 inArray），且已在 `Papers.ts:351`、`Tools.ts:689/700` 使用。教科书 N+1，batch helper 已存在且此调用点绕过。最坏 K 是 HTTP /ingest 路径（数十）；MCP ingest_papers 有 cap。
- **影响**：典型 10-50 篇 ingest 时 20-100 条单查询 vs 2 条 batched。每查询走索引（works.id PK、journalName PK）故单条便宜，但 N+1 形状是明确免费的优化。
- **修复**：两个 `.map(getPaperMetadata)` 换成单个 `const meta = batchGetPaperMetadata([...result.ingested, ...result.skipped])`，从 Map 读。2K → 2 查询。
- **是否重叠已知**：无重叠，全新。

### P2-5. DR 重连 replay 在每次 SSE 重连/事件轮询时重取全部持久化事件（不投影大 data blob，无上限）
- **文件:行**：`src/Services/Query/DeepResearch/DrEventRepository.ts:39-57`（getDrEvents）；replay 调用 `Routes/Queries.ts:301`，poll 调用 `Queries.ts:243`
- **perfClass**：db-query ｜ **热路径**：per-request（SSE 重连）｜ **measurable**：needs-trace
- **量级**：重连时 `/:id/stream` 从 `?after=` 读 afterSeq，默认 0（`Queries.ts:180`），传给 `replayFromDatabase → getDrEvents(queryId, afterSeq>0?afterSeq:undefined)`（`Queries.ts:301`）。无 `?after` 时 afterSeq=0 → undefined → WHERE 仅 `eq(queryId)` → **加载整个事件历史**。getDrEvents 选完整 `data` text 列（JSON blob，buffered dr_agent_text/thinking/answer_delta 聚合成行，每行数十 KB）。30-60min DR 累积数百事件共数 MB，全进一个 `.all()` 数组，每条在 `Queries.ts:304` JSON.parse 后重发。
- **影响**：无 `?after` 的全新重连一次性 load + parse 完整 DR 事件日志（长 run 数 MB），每次重连重复。直播 DR 期间前端重连（刷新、网络抖动）反复命中。增量 `/events` poll 受 afterSeq 限制，只有 afterSeq=0 重连路径是重的。
- **修复**：重连时只 replay UI 需要的快照（如最新 todo_update via getLastDrEvent + 客户端真实 last-seen seq 之后的事件），要求客户端发真实 afterSeq。getDrEvents 加 LIMIT/分页，流式发行而非 `.all()` 进单数组。
- **是否重叠已知**：无重叠，全新。needs-trace 因为是否走重路径取决于前端是否传真实 `?after`（前端 out-of-scope，无法静态确认）。

### P2-6. Embed flusher 见到首个 item 即排空而非累积到 flushSize——embed API 欠批 + 每 paper 串行 LanceDB 写
- **文件:行**：`src/Services/Ingestion/IngestionPipeline.ts:263-264`（runEmbedFlusher 调 queue.waitForDrain）、`BoundedQueue.ts:60-79`（waitForDrain 在 buf.length>0 即唤醒）、`EmbeddingWriter.ts:208`（每 batchEmbedChunk fire-and-forget maybeRebuildIndex）
- **perfClass**：pipeline-concurrency ｜ **热路径**：per-paper ｜ **measurable**：needs-trace
- **量级**：两个独立成本。**(1) 欠批**：`waitForDrain(64)` 在 buf.length>0 瞬间 resolve（`BoundedQueue.ts:61` 循环条件），然后 `drain(64)` 取 ≤64。provider 相关：`OpenAICompatible.embedBatch` 把数组切成 this.batchSize 子批 → 小 drain 产生更多更小的 HTTP 请求；`VLLMMessages.embedBatch` 每 text 一个 HTTP 调用，请求**数**不受影响，仅并发饱和度受影响。**(2) per-flush 固定开销（static-certain 部分）**：每次 flush → 一个 batchEmbedChunk → 一个全局 `lanceWriteLock(1)` 串行 mergeInsert + fire-and-forget `maybeRebuildIndex()`，后者在**每次 flush** 做 getLanceDb()+tableNames()+openTable()+listIndices()+indexStats()（`EmbeddingWriter.ts:230-240`）5 次 LanceDB metadata 探测。online query（~5-10 篇）N_flushes ~ O(N_papers)，即 N_papers ×（写锁 + 5 次 LanceDB metadata 探测）而非少数大批。
- **影响**：Online quick-search 和 Zotero 批量导入（`Zotero.ts:311` 整批一次传入）：OpenAI 系 provider 上更多更小 embed 请求 + N_papers 次 LanceDB 写锁获取 + 5-call index-stat 探测/flush。per-flush 探测开销 **static-certain**；embed 打包收益取决于 provider 和 flusher 合并时机。
- **修复**：**(a)** 把 maybeRebuildIndex 移出 per-flush 路径，在 pipeline 末尾（embedQueue.close()/embedDone resolve 后）按 unindexed-ratio 检查跑一次——消除 per-flush 5-call LanceDB 探测（**static-certain win**，同时减小 SERV-6 race surface）。**(b)** 可选给 BoundedQueue 加 waitForFullBatch 模式（仅在 buf≥batchSize 或 closed 或短 idle 超时 resolve），让 flush 向 flushSize 合并。先 `--trace` 看 embed_flush span 尺寸（教训 #46）。
- **是否重叠已知**：与 SERV-3、SERV-6 同代码区但那是 correctness/concurrency 角度，本条是 under-batching/per-flush-overhead 的 perf 角度，**非重复**。

### P2-7. Reviewer / Revision / Abstract 各自重建并重发整篇报告正文作为全新 prompt
- **文件:行**：`src/Services/Query/DeepResearch/Writer.ts:515-516,521-522`（reviewer fullReport）、`601,609-611`（revision fullDraft）、`439-440`（abstract bodySummary）
- **perfClass**：llm-cost ｜ **热路径**：per-paper（每 DR run 一次）｜ **measurable**：static-certain
- **量级**：每 DR run **三个全报告大小的 cold prompt**。`runReviewer` 把 abstract + 全 section 拼成 fullReport 嵌入 userMessage；`runTargetedRevision` 把全 section 拼成 fullDraft 嵌入；`generateAbstract` 把全 section body 拼成 bodySummary。10-section 报告 ~15-25K token 正文被作为全新输入发 3 次（3 个独立对话）。Reviewer 和 revision 随后跑多步 agent loop，正文在每步 prefix 里。
- **影响**：正常完成路径上的真实重复成本（每 DR 一次，比 PERF-LLM-1 的 per-section O(n²) 窄）。单 loop 内正文跨步 cache-hot；reviewer/reviser 确实需要完整 draft，不可避免。可避免部分：abstract step 只需 summary；revision 可只收 flagged section。
- **修复**：`generateAbstract` 传 section summary/topic sentence 而非全文。`runTargetedRevision` 只收 reviewer-flagged section + feedback（同时修 SERV-3 的 all-or-nothing）。reviewer 的全 draft 不可避免但已在其 loop 内共享 cache-hot prefix。
- **是否重叠已知**：与主审计 SERV-3（同函数 `runTargetedRevision` 的 all-or-nothing correctness 缺陷）相邻但本条是 prompt-size 成本，独立。

### P2-8. CORE normalizer 只保留 sourceFulltextUrls[0]，丢弃其余 repository PDF 链接——[0] 失败强制完整 DOI-provider 重解析（教训 #13）
- **文件:行**：`src/Providers/Search/Core.ts:116`（`pdfUrl: p.sourceFulltextUrls?.[0] ?? getPreprintPdfUrl(...)`）；schema line 42 默认保留完整数组
- **perfClass**：network-roundtrip ｜ **热路径**：per-paper（实为 per-failing-CORE-paper）｜ **measurable**：needs-trace ｜ **finalSeverity 原标 P3，影响窄于 P2**
- 说明：此条原报告为 P3，但作为 **lesson #13 的精确示例**列在 P2 末尾以提示系统性模式。每篇丢弃 N-1 个 CORE repository URL。重解析仅在 CORE 的 pdfUrl[0] 下载失败 **且** paper.doi != null（`DownloadStep.tryDownload` Attempt-2 gate `paper.pdfUrl === initial.url && paper.doi != null`）时触发，每次重解析走 Unpaywall(K 并行 HEAD)+SciHub(串行 mirror)+其他 = +1-3 次外部往返（~100-500ms 各）去重新发现 CORE 已免费返回的 URL。对比 `Unpaywall.getAllPdfUrls`（`Unpaywall.ts:41-78`）**刻意保留全部 oa_locations** 正是为此。
- **修复**：把 CORE 额外 repository URL 带进 NormalizedPaper 的可选 `pdfUrlAlternates: string[]`（零成本可选字段，第一原则 #13），DownloadStep 在新 DOI 重解析前先试 alternates。镜像 Unpaywall 的做法。
- **是否重叠已知**：无重叠，全新。

---

## P3 — 微优化

> P3 全部为 micro-opt：结构低效真实存在，但实际运行时代价被参数边界、缓存、罕见路径或非默认开关压到可忽略。按 perfClass 分组列出。

### Algorithmic（5 条，全 P3）

| ID | 标题 | 文件:行 | 热路径 | static/trace | 量级与判定 |
|---|---|---|---|---|---|
| PERF-ALGO-1 | LanceDB ANN 在每 vector 而非每 search 重建全库 workId IN-list 字符串 | `LocalRetrieval.ts:410-415` | per-dr-step | static-certain | 复核所有全库调用点 V=2（非 5-9）；高 V 的 Planner 路径只在 QueryExecutor:281 且 scope 是小的新入库集。最坏 V=2、L≤300 → 每 search 一次 ~7-9KB 字符串冗余。**修复**：把 idList 从 buildQuery hoist 到 vectors.map 外。 |
| PERF-ALGO-2 | removeDuplicateRegions 每页做 O(n²) 两两子串包含 | `PostProcessor.ts:263-282` | per-paper | **📊 trace 反驳·可不修** | **trace 实测(`dr-test-1778581682941`)`ocr:local_docling` span `regionCount≈45-52/页` → 每页 ~50²≈2500 次廉价子串操作,在 PPV3 39ms/页 ML 推理面前是噪声,确认可忽略。** n 是**单页** region 数(grouped by byPage),学术页 paraSplit 后仅数十个。**修复(如顺手)**：includes() 前加 `length <= longer*0.5` early-continue 短路。 |
| PERF-ALGO-3 | removeWatermarks 对每行重复算 normalizeForWatermark（URL pass 最多 3x，final filter 再算一次） | `PostProcessor.ts:196-221` | **📊 trace 反驳·可不修** | **trace 实测同源:OCR 每页 `regionCount≈50`,全文总行数有限(≈region×数行),cheap 字符串重算占比微乎其微,且 OCR 阶段被 ML 推理主导 → 可忽略。** 机制是 per-line 重算(非 O(n²)),final filter(line 216)对检测 pass 已归一化的每行再算一次。**修复(如顺手)**：每行算一次 `const norm = ...` 复用。 |
| PERF-ALGO-4 | buildFtsQuery 每个 phrase 重建 entityTokenSet | `LocalRetrieval.ts:153-188` | per-request | static-certain | 双重有界：coreEntities 空时 line 156 early return（MCP/DR 全库调用走 hand-built plan 无 coreEntities → 根本不触发）；只有 QueryExecutor expanded 路径触发，Set ≤~15 token 重建 ≤8x。trivial。**修复**：把 Set 构造 hoist 到 ftsSearchMulti 的 phrase loop 外。 |
| PERF-ALGO-5 | TextAssembler getDictionary 首次 dehyphenation 时同步加载解析 10k 词文件 | `TextAssembler.ts:166-182` | per-paper | static-certain | module-global memoize → **每进程一次**，非每 paper。仅 placement nit：一次性同步 readFileSync + Set 构建发生在 ingestion 中途而非 startup。内存有界（~10k 短字符串）。**修复**：preflight 时 eager 调 getDictionary() 预热。 |

### Memory（4 条 P3，其余 2 条 P2 见上）

| ID | 标题 | 文件:行 | 热路径 | static/trace | 量级与判定 |
|---|---|---|---|---|---|
| PERF-MEMO-2 | CandidateCache.queryCache 按 query hash 复制 SearchCandidate 数组，无界 | `CandidateCache.ts:11,58-60`；`Tools.ts:493` | per-dr-step | static-certain | 同 per-run cache 的第二个无界 Map，但存**轻量** SearchCandidate（非完整 paper）。服务于免重复 API 调用的合法目的，不可删只可有界。**修复**：LRU 限最近 K 个 query hash。 |
| PERF-MEMO-4 | Tracer spans[] 数组无界，DR run 30-60min 累积 span+event 无 cap | `Tracer.ts:149,201,219,225-238,543-544` | per-dr-step | needs-trace | **仅 TRACE=1 时活动**；默认路径用 nullTracer（零分配）。长 DR 在 trace 模式产生远超 ~150KB/quick-query 基线的 span，全持内存后 2-space indent pretty-print。**修复**：长 pid 增量 NDJSON 流式写 trace 文件；perfetto JSON.stringify 去 indent 减半峰值。与 CLAUDE.md 已追踪 "Tracing 埋点策略复审 / trace 文件体积" 对齐（内存层面确认）。 |
| PERF-MEMO-5 | LocalExtractor 在 post-process 前累积全文档所有 ContentRegion（含 per-line bbox/font 数组） | `LocalExtractor.ts:577,656-680,742-810,814-815` | per-paper | needs-trace | 每 TEXT region 同时存 `content`（拼接行文本）和 `lines: TextLine[]`（含 bbox+font）→ 文档文本 ~双重保留。per-page rgbBuffer **已驱逐**（pageCache.delete:583），大栅格不泄漏。10-30 页论文几 MB 可接受；100+ 页密表文档明显瞬态分配。lines[] 仅 mergeCrossPageTables（table 续表）和 PostProcessor 用。**修复**：layoutLabel 分配后丢弃非 table-候选 region 的 lines[]；或 per-page-group 流式 post-process（教训 #7）。 |
| PERF-MEMO-6 | LanceDB 写在 withRetry 内构建两份完整 record 数组副本，每次重试重复 | `EmbeddingWriter.ts:182,186`（`liveRecords.map((r) => ({ ...r }))`，在 withRetry:167 内） | per-chunk | static-certain | 浅拷贝**不**深拷 vector（float 数组共享引用），只多一个 O(batchSize) wrapper-对象数组分配 + 每次重试重复。重试是异常路径。**修复**：把 plain-object 数组在 withRetry 外构建一次，每次 attempt 传同引用。仅 profiling 证明有意义才做。 |

### DB-query（4 条 P3，其余 3 条 P2 见上）

| ID | 标题 | 文件:行 | 热路径 | static/trace | 量级与判定 |
|---|---|---|---|---|---|
| PERF-DB-Q-3 | findExistingWork 对每篇采集 paper 跑 correlated EXISTS（per-paper 去重探测） | `IngestionRepository.ts:6-25`（调用 `AcquisitionPipeline.ts:135`） | per-paper（采集） | needs-trace | 每 paper 1-2 查询（DOI 命中即返回，否则 + fingerprint）。DOI/titleFp 唯一索引 + library_works.workId 有 `idx_library_works_work` → 索引点查 + 索引 semi-join 探测 ~O(log n)，非扫描。采集被网络/下载/OCR（秒级/篇）主导，额外微秒级索引子查询在噪声里。streaming per-paper（教训 #7）故不可批。**修复**：低优先；如硬化可靠 startup orphan 清理后用纯索引 eq 点查去掉 EXISTS。 |
| PERF-DB-Q-5 | getQueryWithContexts 选 queries/contexts(21 列)/media(9 列) 全行，多行读无列投影 | `QueryRepository.ts:190,194,196` | per-request（重连 replay） | static-certain | 三个未投影读：queries 拉 answer/rawAnswer/timings/candidateTrace blob；contexts 21 列含每行大 sourceText；media 9 列。K(~30) contexts 加载全部全文。违反 >8 列投影约定。**修复**：只投影 replayFromDatabase 消费的列。**重叠主审计 P3** 'contexts/media un-projected .all() selects in QueryRepository.ts:194/196'。 |
| PERF-DB-Q-6 | EmbeddingWriter live-work guard 每 batch 用未分块 inArray 重查 works（潜在 >999 参数） | `EmbeddingWriter.ts:142-149` | per-embed-batch | static-certain | 每 batch distinct workId 小（几篇/批，typically 1-10），999 上限实际不可达，inArray 扫极小集打 works PK 索引。inArray 未分块（无 floor(900/cols) guard）但输入天然小。ingestion 被 embed API + LanceDB 写主导。**修复**：distinct-workId 集本就极小，仅为一致性/健壮性可防御性分块。最低优先。**重叠主审计 EmbeddingWriter（cleanupLanceDbForWorks 999-param）**，同文件不同行。 |
| PERF-PIPE-4 | Reindex 每 500 行 batch 把完整（且增长的）checkpoint JSON 重写到 SQLite | `ReindexPipeline.ts:244-245,44-49` | rare | static-certain | saveCheckpoint 每 batch 跑 `JSON.stringify(cp)` + UPDATE settings，checkpoint 内嵌 failedIds[]（每失败 batch 追加）→ O(F)/save、O(F×batches) 累积。V=100K → ~200 stringify+UPDATE 即使零失败。仅 reindex（罕见）路径。**修复**：每 K batch 或定时持久化；failedIds append-only 而非整列重序列化。 |

### Network-roundtrip（5 条 P3，其余 1 条 P2 见上 P2-8）

| ID | 标题 | 文件:行 | 热路径 | static/trace | 量级与判定 |
|---|---|---|---|---|---|
| PERF-NETW-N2 | tryExtractFullText 每 paper 在提取前最多发两次串行 doi.org HEAD，第二次解析同一 DOI | `FullTextExtractor.ts:67-71`（两次 `await resolveDoiUrl`，HEAD 在 32） | per-paper | needs-trace | 5/7 normalizer 把 landingPageUrl 设为 `https://doi.org/<doi>`，第一次返回 null（redirect 落回 doi.org）时第二次 `resolveDoiUrl(https://doi.org/<doi>)` HEAD **完全相同的 URL** → 最多 5s 超时的纯死等，在每篇采集 online paper 提取前。第一次成功则跳过第二次。**P2 级**（实为本组最高，因 per-paper 提取前热路径 + 常见 URL 形状重复 HEAD 结构确定）。**修复**：仅当 `doiUrl !== paper.landingPageUrl` 才发第二次；加 per-DOI doi.org HEAD 解析缓存。 |
| PERF-NETW-N3 | PDF-URL 解析 HEAD 校验中选 URL，DownloadStep 再 GET 同 URL——每篇多一次 HEAD | `PdfSourceDispatch.ts:356-367,319-322`；GET 在 `DownloadStep.ts:91` | per-paper | needs-trace | direct URL 跳过解析（`PdfSourceDispatch.ts:45-47` 无 HEAD）；Unpaywall 无 skipHeadValidation 时**并行 HEAD 所有未试 oa_locations**（356-365）只下第一个 valid → K-1 HEAD 白做。downloadWithFetch 已 content-sniff（`FetchDownload.ts:82-86`）部分重复 HTML 防护。**修复**：可信 repo PDF（Unpaywall repository / arXiv / PMC）设 skipHeadValidation；Unpaywall 惰性 HEAD（首个，失败再下一个）。 |
| PERF-NETW-N4 | OpenAlex journal-quality 解析每个未缓存 journal 一个 HTTP（per_page=1），不跨 journal 批 | `OpenAlexSource.ts:45-93`；driven by `JournalQuality.ts:60-65` | per-request | needs-trace | 冷缓存（DB rebuild 后当前状态）下 OpenAlex-only 路径每个 distinct uncached journal 一个 `/sources` 请求。enrichPapers 每 query 一次，覆盖最多 enrichCap=max(50, maxResults*5) papers 跨数十 journal → 首跑数十往返，随 per-journal DB cache 摊薄。OpenAlex-only 分支 **并行**（Promise.all）；easyScholar 分支 Semaphore(3) 串行 350ms/journal。OpenAlex `/sources` search 单字符串，无法真 N-in-1 名称批。**修复**：有 ISSN 时 `filter=issn:A|B|C` 一请求多 journal；保留 DB cache，可预热常见 journal。 |
| PERF-NETW-N5 | enrichPapers S2 batch 重取更富 provider 已返回的 abstract/journal/citationCount——dedup 代表按 citationCount 选可能是字段贫者 | `SearchDispatch.ts:93-110,195/210,176-180` | per-request | needs-trace | mergeProvenance **只**合并 sources/abstractFromProviders/fulltextUrlFromProviders 数组，**不**合并标量 abstract/journal/pmcid/pdfUrl。deduplicateByDoi 留高 citationCount 代表 → 若 S2 有 abstract 但同 DOI 高 cite 兄弟 abstract=null 赢 dedup，合并代表 abstract=null 被送回 S2 enrich 重取已在手字段。**不**新增往返（S2 batch 一次），但膨胀 needEnrich 集（lesson #13 在 dedup 层）。**修复**：mergeProvenance/deduplicateByDoi 中 `kept.abstract ??= dropped.abstract`（同 journal/pmcid/pmid/pdfUrl/citationCount）coalesce。 |
| PERF-NETW-N6 | Sci-Hub 解析串行取每 mirror landing HTML 直到命中，无 per-DOI negative cache——重复 DOI 重走 mirror 列表 | `SciHub.ts:97-117,149,106-110` | per-paper | needs-trace | 最坏每 DOI 6 次串行 GET（10s 超时各）当早 mirror alive-but-not_found。有 per-mirror（60s）+ global（exp backoff）cooldown，但**无 per-DOI 结果 memo**：not_found 分支不记录任何 DOI 级 memo，同 session 同 DOI 二解（DR re-touch / DownloadStep Attempt-2）重走全部可达 mirror。race 模式与 Unpaywall 并发掩盖串行延迟但仍发 GET。**修复**：加 TTL 有界 + size-capped per-DOI 结果 map（须有界避免无界 Map）。 |

### Pipeline-concurrency / 其他（4 条 P3）

| ID | 标题 | 文件:行 | 热路径 | static/trace | 量级与判定 |
|---|---|---|---|---|---|
| PERF-PIPE-2 | runIngestionPipeline 二次清理尾部 quadratic——failedWorkIds 循环内 downloadedFiles.some() | `IngestionPipeline.ts:237-239` | rare | static-certain | O(F×D)。仅 embedFailed 分支实质化（failedWorkIds 含不在 downloadedFiles 的 fulltext-path workId）；非 embedFailed 分支循环体恒为 no-op。embed 失败本身罕见 + 大 F+D 同时是唯一触发。**修复**：`const downloadedSet = new Set(downloadedFiles.map(d => d.workId))` 一次构建（函数已有同 idiom），`!downloadedSet.has(id)` 替换，尾部 O(F)。 |
| PERF-PIPE-3 | Reindex backfill 严格串行——DB batch 查询无法与当前 batch 的 embed 网络往返重叠 | `ReindexPipeline.ts:212-266` | rare | static-certain | 每 iter：同步 queryBatch（500 行 2× INNER JOIN）→ 全 await batchEmbedChunk（embed API + LanceDB 写）→ 同步 saveCheckpoint → 下一 queryBatch。无 batch N+1 预取。embed 端在每次 DB 查询+checkpoint 期间闲置。仅 embedding model/dimension 变化（罕见，isReindexRequired gate）。**修复**：await batchEmbedChunk 前先发 queryBatch 预取重叠；或喂进现有 BoundedQueue+runEmbedFlusher。先 `--trace`（教训 #46）。 |
| PERF-PIPE-5 | provenance:funnel dump 在 query 末把整个 funnel entry 列表序列化进单个 trace event | `QueryExecutor.ts:474-482`；`PaperFunnel.ts:111-113` | per-request | needs-trace | **仅 tracing 开时**。funnel.list() 返回每个 PaperFunnelEntry（每 deduped 候选一个，broad online query 可 100-300），整数组嵌入单 trace event attrs，进 ~150KB/query trace 文件。受 isTracingEnabled() gate，**默认关**。entry 数受 deduped 候选界（非 corpus），**非无界**。**修复**：dump 时只投影 analyze-provenance.ts 消费字段；或只 dump 到达 rank 阶段的 entry。 |
| PERF-LLM-5 | Context compaction 多跑一次 summarizer LLM 但传 undefined abort signal——不可取消 | `ContextCompression.ts:268,179-185,199-202` | per-dr-step | static-certain | compactMessages 在 utilization ≥0.75 触发，`chatComplete(..., undefined, ...)` 第 4 参 signal 硬编码 undefined，CompactOptions 无 signal 字段。仅 streamChat 内部 `AbortSignal.timeout(300_000)` 限制 → 用户取消时仍付全额 + 等满 300s。低频（仅 >75% utilization）。**修复**：CompactOptions 加 `signal?`，从 runAgentLoop（`AgentLoop.ts:158-163,311-316`）透传 ctx.signal 到 `ContextCompression.ts:268`。同 abort-threading 类（SERV-DR/SERV-8）但不同 call site。 |

### LLM-cost（2 条 P3，其余见 P1/P2）

| ID | 标题 | 文件:行 | 热路径 | static/trace | 量级与判定 |
|---|---|---|---|---|---|
| PERF-LLM-2 | 8-12 section 各跑全新 runAgentLoop 带完整 ~6KB writer system prompt——section 间无 prefix-cache 复用 | `Writer.ts:330,320-340`；`Prompts.ts:223-388`；`AgentLoop.ts:131-134` | per-dr-step | needs-trace ｜ **uncertain** | buildWriterSectionPrompt 每 section 重建并设为 messages[0]，但**字节相同且每 section 请求首位** → 是 DeepSeek/OpenAI/Anthropic **跨请求 prefix cache 的理想命中目标**。项目明确依赖跨请求缓存（lessons #50-54）。AgentLoop 已记录 cachedInputTokens（333,347,697-700）可确认命中。"forfeits prefix caching" 仅在**无跨请求缓存的 provider** 上成立，且即便如此可变后缀（PERF-LLM-1）才是主因。**修复**：trace 确认每 section step 1 的 cachedInputTokens>0；优先 PERF-LLM-1/3 而非合并 section loop。 |
| PERF-LLM-7 | 研究 agent 并行，但 Writer 的 8-12 section 严格串行写（尽管大体独立） | `Writer.ts:63-84`；`Orchestrator.ts:164-208` | per-paper | needs-trace | section loop await 每个 section。并发原语已存在（研究 agent 用 `pMap(concurrency: maxParallelAgents=5)`）。但 `prevSectionHandoff`（78→82）让 section i+1 依赖 i 的 handoff note 做叙事连续性，funnel 结构（intro→...→conclusion）天然有序，**并行会改变输出质量**。DR 30-60min 在 SLO 表中 explicitly 'expected'。结构性 over-serialization 记录在案，非缺陷。**修复**：若放松 handoff 耦合（给每 section 同 evaluator 评估+outline 而非前序 note），独立 body section 可用现有 pMap 有界并发——须先做质量权衡评估，intro/conclusion 保持串行。 |

---

## 系统性性能模式

复核 33 条发现后，浮现 5 个系统性模式：

**1. DR Writer 的 context 是唯一真正的成本中心。** 2 条 P1 + 1 条 P2（PERF-LLM-1/3/4）+ 1 条 P3（PERF-LLM-7）全在 DR 写作/评审/修订链路，且都是**把整篇报告/全文段落反复作为冷输入重发**的同一根因：跨 section 全文累积（O(n²)）、search_library 全文无预算（200-passage 最坏）、reviewer/revision/abstract 三次全报告重发。这与项目已知 265K-token/step 同源，是降本的唯一高杠杆点。**修复方向一致**：用已存在的紧凑替代品（prevSectionHandoff note、outlineSummary、per-result content budget、flagged-section-only revision）替换全文 payload。

**2. lesson #13（丢弃 API 字段 → 额外往返）在采集链路反复出现。** PERF-NETW-N1（CORE 只留 [0]）、N5（dedup 丢失 abstract/journal）、N2（重复 doi.org HEAD）都是同一反模式：normalize/dedup 阶段丢掉已在手的数据，下游再发请求恢复。正面参照系 `Unpaywall.getAllPdfUrls` 刻意保留全部 oa_locations——这套纪律应推广到 CORE normalizer 和 deduplicateByDoi。这些个体上是 P3（命中率低），但作为一类应统一用"可选字段并集承载差异化数据"（第一原则 #13）解决。

**3. 无界 Map/数组集中在 DR 运行期，但都是 per-run 生命周期而非真泄漏。** CandidateCache.cache（P2）、searchLibraryCache（P2）、queryCache（P3）、Tracer spans（P3）——全部 run 结束 GC 释放，且部分受 deduped 候选数（非 corpus）界定。系统性缺口是**缺乏统一的有界缓存原语应用**：项目已有 `src/Lib/BoundedMap.ts` 但这些热缓存未使用它。一次性把 DR 缓存迁到 BoundedMap + 移入 ToolContext（per-run scope）可同时解决多条。

**4. per-flush / per-batch 固定开销在 ingestion 管线被放大。** PERF-PIPE-6 的 maybeRebuildIndex 每 flush 5 次 LanceDB metadata 探测、PERF-PIPE-4 的每 batch checkpoint JSON 重写——都是把"应在管线末尾做一次"的操作放进了 per-item 循环。修复方向一致：hoist 到管线边界。

**5. algorithmic O(n²)/O(V*L) 在所有调用点都被参数边界压成 micro-opt。** 这是个**正面信号**：对抗复核逐站点追踪 V/n/L 后，5 条 algorithmic 全部 P3——说明检索/OCR 热路径的数据规模（per-page region 数、V=2、tiny entity Set）天然小，没有隐藏的复杂度炸弹。

---

## 与已知/已追踪性能项的关系

**重叠已追踪计划/SLO 表（非新）：**
- **PERF-LLM-3** 完全在 `docs/plans/2026-05-07-writer-context-bloat-analysis.md` 范围内（topK→5、summary mode、result budget），本报告仅钉死代码位置，不主张为新。
- **PERF-LLM-1 / PERF-LLM-4** 与该 context-bloat 计划**相邻但正交**——计划针对 tool-result（search_library）膨胀，这两条是跨 section 全文重注入 + reviewer/revision 全报告重发，是**独立的成本轴，计划未覆盖**。
- **PERF-MEMO-4 / PERF-PIPE-5** 与 CLAUDE.md 已追踪 "Tracing 埋点策略复审（trace 文件体积 ~150KB/query）" 对齐，在**内存层面**确认（非仅文件体积）。
- **Online quick-search 优化（已 DONE）**：本次新发现的 PERF-NETW-N1..N6 全部是在已完成的 6 项优化（s2_rec 禁用 / enrich skip / Race / metadata 过滤 / sources 过滤 / Semaphore(3)）**之外**的剩余网络往返冗余，主审计的 PROV-5/6/7/8、SW-ABOR-8 均不涉及网络往返，**全新维度**。剩余瓶颈（fulltext API 超时 + Sci-Hub 延迟）仍是非代码层，与 SLO 表一致。

**与主审计 perf-adjacent 同代码区但角度正交（非重复）：**
- **PERF-MEMO-3** ↔ SERV-4（searchLibraryCache）：主审计是 concurrency/cross-run，本条是 memory（全文 payload + 双重保留）。
- **PERF-LLM-4** ↔ SERV-3（runTargetedRevision）：主审计是 all-or-nothing correctness，本条是 prompt-size 成本。
- **PERF-PIPE-1 / PERF-MEMO-6 / PERF-DB-Q-6** ↔ SERV-3/6/7（EmbeddingWriter 同文件）：主审计是 correctness/concurrency/999-param，本条分别是 under-batching、retry-allocation、live-work-guard 的 perf 角度。
- **PERF-LLM-5** ↔ SERV-DR/SERV-8（abort threading）：同类但不同 call site（compaction summarizer）。

**明确重叠主审计的 P3（确认为已知）：**
- **PERF-DB-Q-5** = 主审计 P3 'contexts/media un-projected .all() selects in QueryRepository.ts:194/196'。

**全新发现（~25 条）：** 整个 network-roundtrip 维度（N1-N6）、getCorpusOverview 5-查询（DB-Q-1）、ingest 后 N+1（DB-Q-2）、DR 重连全历史 replay（DB-Q-4）、跨 section O(n²) prose（LLM-1）、reviewer/revision/abstract 全报告重发（LLM-4）、5 条 algorithmic micro-opt、reindex 串行+checkpoint（PIPE-3/4）等。

---

## 静态审计够不着的——建议用 `--trace` 实测的部分

以下 **15 条 needs-trace** 发现，结构低效 static-certain，但**真实影响取决于运行时数据，无法静态确认**（教训 #46 — 优化前先 `--trace` 量化）：

| 发现 | 需要实测确认的运行时量 |
|---|---|
| PERF-LLM-7 | 每 section 实际 step 数 → 串行写作的真实 wall-clock 占比 |
| PERF-LLM-2 | 每 section step 1 的 `cachedInputTokens` 是否 >0（确认跨请求缓存是否吸收 system prompt） |
| PERF-MEMO-1 | CandidateCache 实际峰值 MB（取决于 run 内搜索量） |
| PERF-MEMO-3 | searchLibraryCache 在 mutating tool 调用间累积的 distinct query 数 |
| PERF-MEMO-4 | TRACE=1 长 DR 的 spans 峰值内存 |
| PERF-MEMO-5 | 实际文档页数 → lines[] 双重保留的真实瞬态分配 |
| PERF-DB-Q-4 | 前端重连频率 + 是否传真实 `?after` + 实际事件日志大小 |
| PERF-PIPE-1 | `embed_flush` span 实际尺寸（flusher 是否真的每 paper 触发 vs 合并） |
| PERF-PIPE-3 | reindex `query/embed/write` 各 span 占比 |
| PERF-PIPE-5 | 典型 funnel entry 数 + trace 文件增长 |
| PERF-NETW-N1 | CORE paper 中 [0] 死链但 alternate 活的比例 |
| PERF-NETW-N2 | 第一次 doi.org HEAD 返回 null 的频率 |
| PERF-NETW-N3 | HEAD 真实 HTML-vs-PDF 命中率（HEAD 的净收益/损失） |
| PERF-NETW-N4 | 冷缓存 journal-quality enrich 的真实往返成本（`enrichPapers` span） |
| PERF-NETW-N5 | 高 cite 代表比丢弃副本字段更贫的频率 |
| PERF-NETW-N6 | 同一缺失 DOI 在 session 内被重复请求的频率 |

**建议先 `--trace` 的具体 span**：`embed_flush`（确认 PIPE-1 欠批）、Writer 各 section step 1 的 `cachedInputTokens`（确认 LLM-1/2 哪个是真成本）、`enrichPapers` + `dedup_check`（确认 NETW-N4 + DB-Q-3）、`/:id/stream` replay 行数（确认 DB-Q-4）。

---

## 总结与建议优化顺序

**第一梯队（高杠杆，static-certain，共性热路径，直接降本）：**
1. **PERF-LLM-1**（跨 section O(n²) prose 重发）——用已存在的 `prevSectionHandoff` note + `outlineSummary` 替换 `previousSectionText`。结构性消除 265K-token/step 的主成因。
2. **PERF-LLM-3**（search_library 全文无预算）——按已追踪计划 topK→5 + `formatEvidenceBlocks` per-result content budget，镜像 `Tools.ts:436` 的 2000 字符上限。

**第二梯队（确定的免费/低成本 win）：**
3. **PERF-DB-Q-2**（ingest 后 N+1）——2 行换成 `batchGetPaperMetadata`。
4. **PERF-DB-Q-1**（getCorpusOverview 5 查询）——合并为 1-2 条 grouped 查询。
5. **PERF-PIPE-1(a)**（maybeRebuildIndex per-flush 探测）——hoist 到 pipeline 末尾（同时减小 SERV-6 race surface）。
6. **PERF-LLM-4**（reviewer/revision/abstract 全报告重发）——abstract 用 summary，revision 只收 flagged section（同时修 SERV-3 all-or-nothing）。

**第三梯队（有界缓存系统性整改）：**
7. **PERF-MEMO-1/2/3**——DR 缓存统一迁到 `src/Lib/BoundedMap.ts` + 移入 ToolContext（per-run scope，同时修 SERV-4）。

**第四梯队（先 `--trace` 再决定，教训 #46 + #48）：**
8. PERF-NETW-N2（重复 doi.org HEAD，本组最高，per-paper 提取前热路径）——`--trace` 确认第一次 HEAD null 频率后加 `doiUrl !== landingPageUrl` 短路。
9. PERF-DB-Q-4（DR 重连全历史 replay）——确认前端重连行为后加分页 + 要求真实 afterSeq。
10. 其余 NETW-N1/N3/N4/N5/N6（lesson #13 系统性整改：保留 API 字段、coalesce dedup、有界 SciHub negative cache）。

**不投入（micro-opt，仅记录）：** 全部 algorithmic（ALGO-1..5，参数边界已压成 trivial）、PERF-MEMO-6（浅拷贝不复制 vector）、PERF-DB-Q-6（distinct workId 天然小）、PERF-PIPE-2/3/4（rare reindex 路径）、PERF-MEMO-4/PIPE-5（仅 TRACE=1）。除非 `--trace` 证明某条进入热路径，否则不值得投入（第一原则 #15 — 不在真空中比较，性能配置值须有实测支撑，教训 #48）。

**一句话判定**：CiteMine 后端没有隐藏的复杂度炸弹或 N+1 灾难；唯一值得立即投入的是 DR Writer 的 LLM context 成本（2 条 P1 同根因），其余按梯队推进，第四梯队严格遵守"先 trace 再优化"。

---

## 附录:全部 34 条性能发现(机读表)

| # | 严重度 | perfClass | 热路径 | 确定性 | 文件:行 | 标题 | 重叠已知 |
|---|--------|-----------|--------|--------|---------|------|---------|
| 1 | P1 | llm-cost | per-dr-step | static-certain | `src/Services/Query/DeepResearch/Writer.ts:288-290 (previousSectionText build), 316-318 (appended to userMessage), 63-84 (section loop)`[:60] | Writer re-sends ALL previously written sections in full as the prompt for every section —  | Adjacent to docs/plans/2026-05 |
| 2 | P1 | llm-cost | per-dr-step | static-certain | `src/Services/Query/DeepResearch/Tools.ts:305-327 (search_library handler); src/Lib/LlmHelpers.ts:42 (formatEvidenceBlocks emits full r.content); src/Types/DeepResearch.ts:89 (topK default 10)`[:60] | search_library default topK=10 returns full passage content per chunk into Writer/agent co | Tracked in docs/plans/2026-05- |
| 3 | P2 | network-roundtrip | per-paper | needs-trace | `src/Providers/FullText/FullTextExtractor.ts:67-71 (two sequential `await resolveDoiUrl(...)`); resolveDoiUrl HEAD at 32`[:60] | tryExtractFullText issues up to two serial HEAD round-trips to doi.org per paper before an | — |
| 4 | P2 | pipeline-concurrency | per-paper | needs-trace | `src/Services/Ingestion/IngestionPipeline.ts:263-264 (runEmbedFlusher loop calling queue.waitForDrain); BoundedQueue.ts:60-79 (waitForDrain wakes as soon as buf.length>0); EmbeddingWriter.ts:208 (maybeRebuildIndex fire-and-forget per batchEmbedChunk)`[:60] | Embed flusher drains on first available item instead of accumulating flushSize — under-bat | Same call sites as SERV-3 (Emb |
| 5 | P2 | llm-cost | per-paper | static-certain | `src/Services/Query/DeepResearch/Writer.ts:515-516,521-522 (reviewer fullReport), 601,609-611 (revision fullDraft), 439-440 (abstract bodySummary)`[:60] | Reviewer, Revision, and Abstract each rebuild and re-send the entire report body as a fres | Adjacent to comprehensive audi |
| 6 | P2 | memory | per-dr-step | needs-trace | `src/Services/Query/DeepResearch/CandidateCache.ts:10 (cache decl), 15-18 (store full paper); Orchestrator.ts:88 (one instance per DR run)`[:60] | CandidateCache.cache retains every full NormalizedPaper for the entire DR run, never evict | Overlaps the main audit's gene |
| 7 | P2 | memory | per-dr-step | needs-trace | `src/Services/Query/DeepResearch/Tools.ts:646 (decl), 666/692 (read/write), 648-650 (clear)`[:60] | Module-global searchLibraryCache stores full passage text and is unscoped/unbounded across | SERV-4 (main audit, src/Servic |
| 8 | P2 | db-query | per-dr-run + per-agent-c | static-certain | `src/Services/Library/PaperRepository.ts:151-194 (queries at 155, 157-161, 163, 167-172, 176-182)`[:60] | getCorpusOverview issues 5 separate full-scan aggregation queries, each re-evaluating the  | — |
| 9 | P2 | db-query | per-paper (once per inge | static-certain | `src/Routes/Papers.ts:315-316`[:60] | getPaperMetadata called in a per-paper loop after ingest (N separate works + N separate jo | — |
| 10 | P2 | db-query | per-request (SSE reconne | needs-trace | `src/Services/Query/DeepResearch/DrEventRepository.ts:39-57 (getDrEvents); replay caller Routes/Queries.ts:301, poll caller Queries.ts:243`[:60] | DR reconnect replay re-fetches ALL persisted events (no projection of the large data blob, | — |
| 11 | P3 | algorithmic | per-request | static-certain | `src/Services/Query/LocalRetrieval.ts:153-188`[:60] | buildFtsQuery rebuilds entityTokenSet from coreEntities on every phrase instead of once pe | — |
| 12 | P3 | network-roundtrip | per-request | needs-trace | `src/Providers/Metadata/OpenAlexSource.ts:45-93 (lookupOpenAlexSource, single-journal `search` + per_page:1); driven per-journal by JournalQuality.ts:60-65 (Promise.all over uncached) and resolveOpenAlexOnly at 240-257`[:60] | OpenAlex journal-quality resolution is one HTTP request per uncached journal (per_page=1), | — |
| 13 | P3 | network-roundtrip | per-request | needs-trace | `src/Services/Online/SearchDispatch.ts:93-110 (needEnrich filter `(abstract==null \|\| journal==null) && doi!=null`); dedup representative chosen by citationCount only at deduplicateByDoi 195/210; mergeProvenance 176-180 merges only provenance arrays`[:60] | enrichPapers S2 batch lookup re-fetches abstract/journal/citationCount that a richer provi | — |
| 14 | P3 | memory | per-request | needs-trace | `src/Services/Query/QueryExecutor.ts:474-482 (ctx.funnel.list() passed wholesale into tracer.event attrs); PaperFunnel.ts:111-113 (list() materializes all entries)`[:60] | provenance:funnel dump serializes the entire funnel entry list into a single trace event a | — |
| 15 | P3 | memory | per-chunk | static-certain | `src/Services/Ingestion/EmbeddingWriter.ts:182 and 186 (liveRecords.map((r) => ({ ...r }))) inside withRetry at 167`[:60] | LanceDB write builds two full record-array copies (mergeInsert/createTable map(...{...r})) | Same code region as SERV-3 (pa |
| 16 | P3 | algorithmic | per-paper | needs-trace | `src/Providers/OCR/PostProcessor.ts:263-282`[:60] | removeDuplicateRegions does O(n^2) pairwise substring-containment over text regions per pa | — |
| 17 | P3 | algorithmic | per-paper | static-certain | `src/Providers/OCR/PostProcessor.ts:196-221`[:60] | removeWatermarks recomputes normalizeForWatermark redundantly for every line (up to 3x per | — |
| 18 | P3 | memory | per-paper | static-certain | `src/Providers/OCR/TextAssembler.ts:166-182`[:60] | TextAssembler getDictionary loads and parses a 10k-word file synchronously, lazily, on the | — |
| 19 | P3 | network-roundtrip | per-paper | needs-trace | `src/Providers/Search/Core.ts:116 (normalizeCoreWork: `pdfUrl: p.sourceFulltextUrls?.[0] ?? getPreprintPdfUrl(...)`); schema line 42 keeps full array as default([])`[:60] | CORE normalizer keeps only sourceFulltextUrls[0], discarding all other repository PDF link | — |
| 20 | P3 | network-roundtrip | per-paper | needs-trace | `src/Services/Online/PdfSourceDispatch.ts:tryUnpaywallMulti 356-367 (parallel HEAD `validate`), tryProvider 319-322 (HEAD `validate`); winner GET at Services/Ingestion/Steps/DownloadStep.ts:91 -> downloadPdf -> FetchDownload.downloadWithFetch GET`[:60] | PDF-URL resolution HEAD-validates the winning URL and DownloadStep then GETs the same URL  | — |
| 21 | P3 | network-roundtrip | per-paper | needs-trace | `src/Providers/PdfSource/SciHub.ts:97-117 (serial `for (const m of mirrors) await tryMirror(...)`); tryMirror GET at 149; not_found path 106-110 records nothing`[:60] | Sci-Hub resolution fetches each mirror's landing HTML serially until one hits, with no per | — |
| 22 | P3 | memory | per-paper | needs-trace | `src/Providers/OCR/LocalExtractor.ts:577 (allRegions), 656-680 (text region push with lines[]), 742-810 (table/image push), 814-815 (merge+postprocess at end)`[:60] | LocalExtractor accumulates all ContentRegions (full text + per-line bbox/font arrays) for  | File is PROV-3 in the main aud |
| 23 | P3 | llm-cost | per-paper | needs-trace | `src/Services/Query/DeepResearch/Writer.ts:63-84 (sequential section loop); Orchestrator.ts:164-208 (research agents fan out via pMap)`[:60] | Research agents run in parallel but the Writer's 8-12 sections are written strictly sequen | — |
| 24 | P3 | algorithmic | per-dr-step | static-certain | `src/Services/Query/LocalRetrieval.ts:410-415`[:60] | LanceDB ANN rebuilds the full-library workId IN-list string once per query vector instead  | — |
| 25 | P3 | memory | per-dr-step | static-certain | `src/Services/Query/DeepResearch/CandidateCache.ts:11 (decl), 58-60 (write); Tools.ts:493 (caller)`[:60] | CandidateCache.queryCache duplicates SearchCandidate arrays per query hash, unbounded | — |
| 26 | P3 | memory | per-dr-step | needs-trace | `src/Lib/Pipeline/Tracer.ts:149 (spans decl), 201/219 (span push), 225-238 (event push), 543-544 (indented serialize)`[:60] | Tracer spans[] array is unbounded; a DR run accumulates spans+events for 30-60 min with no | Aligns with CLAUDE.md tracked  |
| 27 | P3 | llm-cost | per-dr-step | needs-trace | `src/Services/Query/DeepResearch/Writer.ts:330 (buildWriterSectionPrompt per section), 320-340; Prompts.ts:223-388 (buildWriterSectionPrompt); AgentLoop.ts:131-134 (fresh message array)`[:60] | Each of 8-12 sections runs a fresh runAgentLoop with the full ~6KB writer system prompt —  | — |
| 28 | P3 | llm-cost | per-dr-step | static-certain | `src/Services/Query/DeepResearch/ContextCompression.ts:268 (chatComplete 4th arg = undefined); 179-185 (CompactOptions has no signal); 199-202 (threshold trigger)`[:60] | Context compaction runs an extra summarizer LLM call but passes undefined abort signal — c | Same abort-threading class as  |
| 29 | P3 | db-query | per-paper (acquisition) | needs-trace | `src/Services/Ingestion/IngestionRepository.ts:6-25 (called per-paper at AcquisitionPipeline.ts:135)`[:60] | findExistingWork runs a correlated EXISTS subquery against library_works for every acquire | — |
| 30 | P3 | db-query | per-request (reconnect r | static-certain | `src/Services/Query/QueryRepository.ts:190 (queries SELECT *), 194 (contexts .all()), 196 (media .all())`[:60] | getQueryWithContexts selects full rows (SELECT *) of queries, contexts (21 cols) and media | comprehensive-audit P3 'contex |
| 31 | P3 | db-query | per-embed-batch | static-certain | `src/Services/Ingestion/EmbeddingWriter.ts:142-149`[:60] | EmbeddingWriter live-work guard re-queries works for every batch with an un-chunked inArra | comprehensive-audit services-i |
| 32 | P3 | algorithmic | rare | static-certain | `src/Services/Ingestion/IngestionPipeline.ts:237-239`[:60] | Quadratic cleanup tail in runIngestionPipeline — downloadedFiles.some() inside loop over f | — |
| 33 | P3 | pipeline-concurrency | rare | static-certain | `src/Services/Ingestion/ReindexPipeline.ts:212-266`[:60] | Reindex backfill is strictly serial — DB batch query cannot overlap the current batch's em | — |
| 34 | P3 | db-query | rare | static-certain | `src/Services/Ingestion/ReindexPipeline.ts:244-245 (saveCheckpoint each batch); 44-49 (JSON.stringify of whole checkpoint incl. failedIds[])`[:60] | Reindex rewrites the full (and growing) checkpoint JSON to SQLite on every 500-row batch | — |