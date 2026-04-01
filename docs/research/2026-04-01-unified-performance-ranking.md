# 全仓库性能审计 — 统一优先级排序

> 2026-04-01 | Claude Code（31 条）+ Codex GPT-5.4（11 条）交叉审计合并
> 排序依据：正确性/可靠性 > 热路径性能 > 冷路径性能 > 代码卫生；同档内按"收益÷修复成本"排

---

## 排序总览

| 优先级 | 编号 | 来源 | 类别 | 问题 | 文件 | 影响 | 修复量 |
|--------|------|------|------|------|------|------|--------|
| **1** | I | Codex | 可靠性 | PDF render worker 崩溃后 pending 不 reject | `PdfRenderPool.ts:68-71` | 请求永久挂起 + 内存泄漏 | S |
| **2** | C | Codex | 可靠性 | 搜索超时只 race 不取消底层 provider | `SearchDispatch.ts:121-135` | socket/浏览器/API quota 泄漏 | M |
| **3** | F | Codex | 可靠性 | BaseStep 等 semaphore 不传 abort signal | `BaseStep.ts:56-59` | 取消后仍占并发槽位 | S |
| **4** | G | Codex | 可靠性 | Embed backpressure 等待不传 abort signal | `BoundedQueue.ts:42-49` | 取消尾延迟，worker 挂起 | S |
| **5** | D | Codex | 可靠性 | SSE 写队列无上限背压 | `SSE.ts:25-40` | 慢客户端致服务端内存膨胀 | M |
| **6** | H | Codex | 可靠性 | DR 事件序号缓存按 queryId 永久增长 | `DrEventRepository.ts:9-24` | 缓慢内存泄漏 | S |
| **7** | E | Codex | 运维 | SQLite WAL 无 checkpoint 策略 | `Client.ts:20-25` | WAL 文件无限增长，恢复慢 | S |
| **8** | #4 | Claude | DB | Journal Quality N+1 查询 | `PaperRepository.ts:99-109` | 70+ extra queries/batch | S |
| **9** | #5 | Claude | DB | Ingestion INSERT 逐条执行 | `Ingestion.ts:389-437` | 501 round trips/paper | M |
| **10** | K | Codex | 热路径 | `getSettings()` 每次同步查库 + JSON.parse | `Settings.ts:23-26` | 18 个调用点，热路径重复 I/O | S |
| **11** | #7 | Claude | SLO | Evidence DB 持久化阻塞 SSE 推送 | `EvidenceBuilder.ts:57-201` | 首条 evidence <5s SLO 风险 | M |
| **12** | #3 | Claude | 网络 | DOI HEAD 重定向无缓存 | `FullTextExtractor.ts:18-33` | +100s/session | S |
| **13** | #16 | Claude | 网络 | HEAD 检查结果无缓存 | `FetchDownload.ts:23-45` | 重复 HEAD 请求 | S |
| **14** | #17 | Claude | 网络 | DOI→PMCID 查询无缓存 | `FullTextExtractor.ts:189-235` | NCBI rate limit 浪费 | S |
| **15** | A | Codex | 扩展性 | LanceDB 无显式向量/标量索引 | `LocalRetrieval.ts:221-231` | 10K+ 论文 ANN 线性变慢 | M |
| **16** | #2 | Claude | 网络 | Unpaywall HEAD 验证串行 | `PdfSourceDispatch.ts:76-106` | 50 篇 worst +300s | S |
| **17** | #1 | Claude | 网络 | easyScholar 逐条串行查询 | `JournalQuality.ts:41-46` | 50 期刊 +27s | M |
| **18** | #25 | Claude | 热路径 | jsonrepair 在 JSON 有效时也运行 | `QueryPlanner.ts:42` | 10-50ms/query | S |
| **19** | #8 | Claude | DR token | search_library 无缓存，Evaluator 重复搜索 | `Tools.ts:556-579` | 100-150K tokens/pipeline | M |
| **20** | #20 | Claude | DB | DOI 查询未利用复合索引 | `IngestionRepository.ts:38` | 全表扫描 | S |
| **21** | #30 | Claude | DB | 复合索引只在 Seed.ts 不在 Schema.ts | Schema vs Seed | 一致性风险 | S |
| **22** | #18 | Claude | DB | SELECT * 无列投影 | `Management.ts:15,49,54` | 不必要数据传输 | S |
| **23** | #19 | Claude | DB | GROUP BY 全量 → JS filter/sort/slice | `PaperRepository.ts:156-172` | 大库内存膨胀 | S |
| **24** | #21 | Claude | DB | Works + JournalQuality 两次查询可 JOIN | `LocalRetrieval.ts:302-342` | 2 round trip → 1 | M |
| **25** | B | Codex | 启动 | 启动全量 cross-store consistency scan | `Seed.ts:376-448` | 冷启动 O(total_vectors) | M |
| **26** | J | Codex | 启动 | 启动急切导入全部 provider | `Entry.ts:12-13` | 冷启动慢、RSS 高 | M |
| **27** | #11 | Claude | DR token | AgentLoop 每步注入 4 条 system message 无去重 | `AgentLoop.ts:193-231` | 18K tokens/pipeline | M |
| **28** | #13 | Claude | DR token | Writer coherence review 全量运行 | `Writer.ts:241-252` | 18-22K tokens + 5-8s | H |
| **29** | #9 | Claude | DR token | batch_execute 使用率低（prompt 未强制） | `Prompts.ts:104-109` | 24-40K tokens（估） | M |
| **30** | #10 | Claude | DR token | Writer pre-fill 200 chunks 合计（非每篇） | `Orchestrator.ts:235-254` | 13-16K tokens | S |
| **31** | #26 | Claude | 热路径 | regex 循环内重新编译 | `ObjectProjection.ts:118` | 5-15ms/query | S |
| **32** | #24 | Claude | 热路径 | RRF 两次 object spread | `RRF.ts:27,37` | 2-3ms/query | S |
| **33** | #27 | Claude | 热路径 | journal name normalize 在 filter loop 重复 | `LocalRetrieval.ts:372` | 1-3ms | S |
| **34** | #22 | Claude | Ingestion | 下载无 stall detection | `AcquisitionPipeline.ts:54-56` | OCR 空等下载 | M |
| **35** | #23 | Claude | Ingestion | pMapConcurrency=50 但下载仅 3 并发 | `PipelineConstants.ts:13` | 47 worker 空等 | S |
| **36** | #31 | Claude | Ingestion | visual embedding 串行处理 | `EmbeddingWriter.ts:93-129` | 可并行加速 | M |
| **37** | #14 | Claude | DR token | DR prompt 全量每步重发（量级待遥测验证） | `Prompts.ts` | 108-200K tokens（估） | H |
| **38** | #12 | Claude | DR | Compaction 阈值 60%（经验判断，待验证） | `ContextCompression.ts:66-68` | 20-50K tokens（估） | M |
| **39** | #6 | Claude | 检索 | Early + Expanded Retrieval 两轮 embed（非纯重复） | `QueryExecutor.ts:82-148` | +1-2s，但合并破坏 overlap | H |
| **40** | #28 | Claude | Token | evidence block 格式含冗余元数据 | `LlmHelpers.ts:20-42` | 200-400 tokens/query | S |
| **41** | #29 | Claude | Token | FORMAT_INSTRUCTIONS 过于详细 | `AnswerPrompt.ts:56-113` | 100-150 tokens | S |
| **42** | #15 | Claude | 配置 | Coordinator/Evaluator 模型选择 | preset 配置 | ~~代码缺陷~~ 配置选择 | — |

> **修复量**: S = 小（<30 min）, M = 中（1-3 h）, H = 大（需设计）

---

## 分档说明

### P0 — 可靠性缺陷（#1-#7）

这 7 条不是"快一点慢一点"的问题，是**正确性和稳定性风险**：
- Worker 崩溃 → 请求永挂（#1）
- 取消不穿透 → 资源泄漏 + 并发槽浪费（#2-#4）
- SSE 无背压 → 服务端 OOM 风险（#5）
- Map 无清理 → 缓慢内存泄漏（#6）
- WAL 无 checkpoint → 磁盘增长 + 恢复慢（#7）

### P1 — 热路径性能（#8-#18）

每次用户查询或 ingestion 都走的路径上的浪费：
- DB N+1 / 逐条 INSERT / 重复 getSettings()
- SLO 关键路径（evidence SSE 被 DB 阻塞）
- 网络缓存缺失（DOI / HEAD / PMCID — 三个 Map cache 解决）
- LanceDB 无索引（10K+ 扩展性命门）
- 串行网络调用（Unpaywall / easyScholar）

### P2 — DR Token / 成本优化（#19, #27-#30, #37-#38）

DR pipeline 的 token 浪费，单次 pipeline 可省 200-300K tokens：
- search_library 缓存 + evidence dedup
- system message 去重
- coherence review 条件化
- prompt slim 变体（需要遥测验证量级）

### P3 — DB 卫生 + 微优化（#20-#26, #31-#36）

正确但不紧急的改善：
- 索引一致性、列投影、SQL 聚合
- 启动优化（cross-store scan / eager import）
- 热路径微优化（regex 预编译、RRF 原地赋值、journal normalize）
- Ingestion 调度（stall detection / pMap 调参）

### P4 — 低优先级 / 待验证（#39-#42）

- #39 合并 embed 会破坏 planning overlap，需设计权衡
- #40-#41 token 省量小
- #42 不是代码缺陷，是 preset 配置

---

## 推荐执行批次

**Batch 1 — Quick Wins（半天，13 条）**
#7 WAL + #8 N+1 + #9 INSERT batch + #10 getSettings cache + #12-14 三个 Map cache + #18 jsonrepair + #20 DOI 索引 + #21 Schema/Seed 同步 + #22 列投影 + #23 SQL 聚合 + #30 pre-fill limit + #35 pMapConcurrency

**Batch 2 — 可靠性修复（半天，6 条）**
#1 PdfRenderPool + #2 SearchDispatch abort + #3 BaseStep signal + #4 BoundedQueue signal + #5 SSE 背压 + #6 DR seq counter cleanup

**Batch 3 — 网络并行化 + SLO（1 天，4 条）**
#11 Evidence 先推后存 + #15 LanceDB 索引 + #16 Unpaywall 并行 + #17 easyScholar 并行

**Batch 4 — DR Token 优化（1-2 天，5 条）**
#19 search_library cache + #27 system message dedup + #28 coherence review + #29 batch_execute prompt + #37 prompt slim（需遥测）

**Batch 5 — 启动 + 微优化（择机）**
#25 cross-store lazy + #26 provider lazy import + #31-33 regex/RRF/normalize + #34 stall detection + #36 visual embed parallel
