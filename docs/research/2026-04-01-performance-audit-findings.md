# Performance Audit Findings (Claude Code, 2026-04-01)

> 以下是 Claude Code 用 6 路并行 subagent 扫描全仓库后发现的性能问题。
> 请 Codex 独立复审这些发现，并**额外寻找我遗漏的问题**。

## 审计范围

6 条扫描轨道：
1. DB & Query（Drizzle + SQLite + LanceDB）
2. Network I/O（Provider、下载、HEAD 验证、API 调用）
3. Search & Retrieval Pipeline（FTS + ANN → RRF → Reranker → Evidence → Answer）
4. Deep Research Pipeline（Orchestrator、Agent Loop、Tools、Writer、Evaluator）
5. Ingestion Pipeline（下载 → OCR → chunking → embedding → DB 写入）
6. LLM Helpers & Hot Path（prompt 构造、JSON 解析、对象分配、正则编译）

---

## TIER 1: 高优先级（直接影响 SLO / 成本）

### 1. easyScholar 串行查询 (+27s/50 journals)
- **File:** `src/Services/Online/JournalQuality.ts:41-46`
- 每个期刊串行 await + 550ms delay，50 期刊 = 27s+
- **Fix:** 并行 + stagger delay（`idx * 550ms`）

### 2. Unpaywall HEAD 验证串行 (+300s worst case)
- **File:** `src/Services/Online/PdfSourceDispatch.ts:76-106`
- 3-5 个 OA location 逐个 HEAD，50 篇 = 150-250 次 HEAD
- **Fix:** Promise.all 并行 HEAD，取第一个 valid

### 3. DOI HEAD 重定向无缓存 (+100s/session)
- **File:** `src/Providers/FullText/FullTextExtractor.ts:18-33`
- 每篇都做 doi.org HEAD → publisher redirect
- **Fix:** Map<doi, resolvedUrl> 缓存

### 4. Journal Quality N+1 查询 (70+ extra queries/batch)
- **File:** `src/Services/Library/PaperRepository.ts:99-109`
- loop 内对每篇查 journalQualityCache
- **Fix:** 先收集所有 journal name → 一次 inArray 查询 → Map 查找

### 5. Ingestion INSERT 逐条执行 (501 round trips/paper)
- **File:** `src/Services/Ingestion/Ingestion.ts:389-437`
- transaction 内 for 循环逐条 insert evidenceObjects + retrievalViews
- **Fix:** 收集 values[] → 批量 insert（respecting 999 variable limit）

### 6. Early + Expanded Retrieval 重复 embed (+1-2s)
- **File:** `src/Services/Query/QueryExecutor.ts:82-148`
- early ANN embed [question]，expanded ANN 再 embed [rewrites]（语义重叠）
- **Fix:** 合并为单次 embedBatch

### 7. Evidence DB 持久化阻塞 SSE 推送 (SLO 风险)
- **File:** `src/Services/Query/EvidenceBuilder.ts:57-201`
- insertContexts() 完成后才 write("evidence")
- **Fix:** 先推 SSE，后台异步持久化

### 8. DR search_library 无缓存，Evaluator 重复搜索 (100-150K tokens)
- **File:** `src/Services/Query/DeepResearch/Tools.ts:556-579`
- search_online 有缓存，search_library 没有
- Evaluator 同一论文出现 5+ 次，每次重新 format evidence blocks
- **Fix:** evidence dedup layer（Map<objectId, RetrieveResult>）

### 9. DR batch_execute 使用率仅 5% (24-40K tokens + 45-60s)
- **File:** `src/Services/Query/DeepResearch/Prompts.ts:104-109`
- prompt 建议但不强制 batch，agent 很少用
- **Fix:** prompt 重构为 batched-first workflow

### 10. Writer pre-fill 加载 200 chunks/paper，实际用 3 (13-16K tokens)
- **File:** `src/Services/Query/DeepResearch/Orchestrator.ts:235-254`
- readPaperChunks(ids, 200) "generous limit"
- **Fix:** top 3 by relevance per paper

---

## TIER 2: 中优先级

### 11. AgentLoop 每步注入 4 条 system message，无去重 (18K tokens)
- `src/Services/Query/DeepResearch/AgentLoop.ts:193-231`

### 12. Compaction 阈值 60% 过早触发 (20-50K tokens + 30s)
- `src/Lib/ContextCompression.ts:66-68`

### 13. Writer coherence review 全量运行，80% 无必要 (18-22K tokens)
- `src/Services/Query/DeepResearch/Writer.ts:241-252`

### 14. DR prompt 全量每步重发，无 slim 变体 (108-200K tokens)
- `src/Services/Query/DeepResearch/Prompts.ts`

### 15. Coordinator/Evaluator 用贵模型 ($2-4/run 可省)
- 所有角色用同一 LLM tier

### 16. HEAD 检查结果无缓存
- `src/Providers/Download/FetchDownload.ts:23-45`

### 17. DOI→PMCID 查询无缓存
- `src/Providers/FullText/FullTextExtractor.ts:189-235`

### 18. SELECT * 无列投影
- `src/Services/Library/Management.ts:15,49,54`

### 19. GROUP BY 全量 → JS filter/sort/slice
- `src/Services/Library/PaperRepository.ts:156-172`

### 20. DOI 查询未利用复合索引
- `src/Services/Ingestion/IngestionRepository.ts:38`

### 21. Works + JournalQuality 两次查询可 JOIN
- `src/Services/Query/LocalRetrieval.ts:302-342`

### 22. 下载无 stall detection
- `src/Services/Ingestion/AcquisitionPipeline.ts:54-56`

### 23. pMapConcurrency=50 但下载仅 3 并发
- `src/Lib/PipelineConstants.ts:13`

---

## TIER 3: 低优先级（微优化）

### 24. RRF 两次 object spread (2-3ms/query)
- `src/Lib/RRF.ts:27,37`

### 25. jsonrepair 在 JSON 有效时也运行 (10-50ms/query)
- `src/Services/Query/QueryPlanner.ts:42`

### 26. regex 在循环内重新编译 (5-15ms/query)
- `src/Lib/ObjectProjection.ts:118`

### 27. journal name normalize 在 filter loop 内重复 (1-3ms)
- `src/Services/Query/LocalRetrieval.ts:372`

### 28. evidence block 格式含冗余元数据 (200-400 tokens)
- `src/Lib/LlmHelpers.ts:20-42`

### 29. FORMAT_INSTRUCTIONS 过于详细 (100-150 tokens)
- `src/Services/Query/AnswerPrompt.ts:56-113`

### 30. 复合索引只在 Seed.ts 不在 Schema.ts
- Schema.ts vs Seed.ts 不一致

### 31. visual embedding 串行处理
- `src/Services/Ingestion/EmbeddingWriter.ts:93-129`

---

## Codex 复审任务

请基于以上发现做以下事项：

1. **验证**：逐条检查上述发现是否准确（行号、代码逻辑、影响评估）
2. **补充**：独立扫描全仓库，找出上述 31 条遗漏的性能问题，重点关注：
   - 我可能忽略的热路径
   - async/await 使用不当（不必要的 await、微任务调度开销）
   - 内存泄漏风险（Map/Set 无上限增长、事件监听器未清理）
   - 并发控制漏洞（Semaphore 实现、竞态条件）
   - SQLite WAL 相关性能（checkpoint 策略、busy timeout）
   - LanceDB 索引维护开销
   - SSE 连接生命周期
   - 启动时间（模块加载、数据库初始化）
   - 大型库（10K+ 论文）的扩展性瓶颈
3. **输出格式**：每个新发现包含 file:line、当前行为、影响、修复建议
