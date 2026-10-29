# 已完成计划历史记录（截至 2026-10-29）

来源：整理前的 `docs/plans/completed-archive.md`，main `39ebe9b`。以下保留原归档的实施过程、数字、验证边界与历史状态。

当前归档索引与结案决定见 [已完成计划归档](../completed-archive.md)；当前待做见 [CLAUDE.md](../../../CLAUDE.md)。历史“待做 / 暂缓 / 尚未实施”不自动构成新的待办。

## 2026-10-29：搁置清单核对后归档
- **DR 方法透明度：已完成，按当前能力结案**（用户 10-29 确认）。详细 agent 运行日志（完整工具参数与过程事件）、来源活动台账、跨续跑恢复、研究 / 写作笔记、最终引用审计及报告可用性披露已满足当前查看研究过程和追溯证据来源的需求。核对见 `docs/reports/2026-10-29-dr-method-transparency-audit.md`。原 §7 的完整 Run Manifest、逐候选选择档案、study-unit 汇总和统一导出保留为扩展方向，退出现有待办；未来有明确使用需求时另行立项。
- **DR evaluator 旧 corpus 阈值待办：已由后续机制替代，已结案**。`02bcbfc` 已移除 `subQuestions × 5` 的总库数量规则；当前 `Evaluator.ts` 按固定评估维度逐项形成 coverage，缺失 / 跳过 / 无效输出均记为 missing，`sufficient = allAdequate && blockingClaims.length === 0`；`Orchestrator.ts` 另核对累计阻塞来源缺口。原 `docs/research/2026-05-12-dr-quality-regression-investigation.md` 的 `×12` 备选不再单独推进。10-24 引用广度复查 §8 也已将旧阈值问题判为过期；判充分前消化引文扩展候选仍按该文 §9.1 留在「持续 · DR 写作质量」。本次为代码与历史核对，未新跑 DR。
- **API 文档：已完成**。`docs/plans/2026-03-14-api-documentation.md` 已标明实施；当前 `src/App.ts` 提供 `/api/doc`（OpenAPI JSON）与 `/api/ui`（Swagger UI），路由使用 `describeRoute()`。移除过期的「前端开发前再写」。本次只核对文档与代码，未重跑 HTTP 验收。
- **CLI `dr status`：已完成**。`src/CLI.ts` 已展示状态、耗时与最近 5 条 DR 事件；`e050ba9` 已修复事件摘要与吞掉事件请求错误的问题，共享格式化在 `src/CLI/DrEvents.ts`。从原合并条目拆出归档。本次未重跑 CLI 验收。
- **DR 写作上下文膨胀优化：已由后续实现覆盖**。`9b14b89` 已让同一 agent 的重复证据块只返回一行引用（`Tools.ts` → `formatEvidenceBlocks`，`shownEvidence` 每个 loop 重置）；`AgentLoop.ts` 已接入 turn-based compaction 和上下文预算控制。写作者前缀重排也已获 trace 验证，见 `docs/research/2026-10-24-dr-cache-round-8.md` §4。原 `docs/plans/2026-05-07-writer-context-bloat-analysis.md` 按已覆盖结案，旧 topK 降级 / 摘要模式等备选方案不再单独推进；重复折叠的完整运行收益仍按 W-18 记录观察。
- **`citedInAnswer` 的引用使用追踪：已由 DR 最终证据审计覆盖**。`Writer.ts` 在装配后执行 `auditEvidenceCoverage`，使用最终 references 与 evidence registry 统计 `citedPapers` / `coverageRatio` / `unmatchedCitations`，发送 `dr_evidence_audit`，CLI 与前端时间线均已消费。旧 Online `PaperFunnel` 的同名逐论文布尔字段未接线；这项旧待办按现有 DR 审计能力覆盖结案，不再要求补旧字段。
- **MuPDF stderr 降噪 / Watermark v2：实现变更后不再需要，已结案**（用户 10-29 澄清）。提取已迁到 C++ native docext，页眉页脚处理已有版面标签与页边重复文本过滤；旧 stderr 过滤与共享前缀检测方案按旧任务失效归档。

## 2026-10-27：运行目录与连接配置
- Docker 兜底分发：`docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md`。Linux amd64 / CPU 镜像与 Compose、本机端口、数据卷、CI smoke；本机 Colima + Rosetta 构建、PDF 原生提取、页面 / API 边界及重建容器后配置保留均通过。Electron 壳与自动更新仍待实施。
- 数据目录与空闲超时：`docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md`。统一数据路径、系统应用目录、超时覆盖 / 禁用 / 参数验证；隔离进程测试通过。
- Zotero 连接设置：同文档。地址 / token / 超时 / 双向路径映射、前端测试与预设凭据保留；真实 HTTP mock 服务导出与重启持久化通过。操作入口仍见 Zotero 后续计划。

## Core Infrastructure (Phase 1-6)
- `docs/plans/phase-{1..6}-*.md`

## Pipeline / Structural Refactors
- `docs/plans/2026-03-14-pipeline-refactor.md`
- `docs/plans/2026-03-17-structural-refactor.md`
- `docs/plans/2026-03-19-pipeline-restructure.md`
- `docs/plans/2026-03-20-library-layer-consolidation.md`

## Feature Implementations
- FullText 提取：`docs/plans/2026-03-17-fulltext-extraction-integration.md`
- Zotero 导入：`docs/plans/2026-03-14-zotero-integration.md`
- Multi-library：`docs/plans/2026-03-14-multi-library.md`
- Content-addressed storage：`docs/plans/2026-03-16-content-addressed-storage.md`
- 双语查询支持：`docs/plans/2026-03-23-bilingual-query-support.md`
- 论文元数据完善：`docs/plans/2026-03-19-paper-metadata-enhancement.md`
- Embedding/Reranker 多 Provider：`docs/plans/2026-03-18-embedding-reranker-provider-research.md`

## Deep Research
- Phase 8 框架：`docs/plans/2026-03-16-phase-8-design-document.md`
- 工具粒度细分 + ask_user + batch_execute：`docs/plans/2026-03-24-tool-granularity-refinement.md`、`2026-03-24-ask-user-tool.md`、`2026-03-24-tool-composition.md`
- 工具改进合并：`docs/plans/2026-03-25-dr-tool-improvements.md`
- Agent 行为优化：`docs/research/2026-03-25-dr-agent-behavior-optimization.md`
- 报告质量优化全 5 阶段：`docs/plans/2026-03-28-dr-quality-master-plan.md`
- Context Management：`docs/research/2026-03-25-agent-context-management.md`
- E2E 修复：`docs/plans/2026-03-30-dr-e2e-fixes.md`
- 下一轮改进 13 项：`docs/plans/2026-03-30-dr-next-improvements.md`
- 成本优化：LLM 缓存命中率 25%→85%+

## PDF / OCR
- PDF 提取管线重构：MuPDF + DocLayout-YOLO + ParaSplit 6 bug 修复（402 篇验证）
- OCR 后处理重写：`docs/plans/2026-04-01-ocr-post-processing-redesign.md`
- 表格提取 TATR：SLANet 失败回退原文文本
- Chunk 质量修复 Fix 1-5：`docs/plans/2026-04-18-chunk-quality-redesign.md`

## Settings / CLI / Logging
- Settings 重构 Provider 合并：`docs/plans/2026-03-26-settings-redesign.md`
- LLM filter → reranker 替换 + classifier role 删除
- CLI 工具：`src/CLI.ts`（全命令覆盖）
- 日志系统改造：`docs/plans/2026-04-06-logging-redesign.md`
- 端到端测试计划：`docs/plans/2026-03-25-e2e-test-plan.md`

## Online Pipeline
- Online 管线修复 5 项：`docs/plans/2026-04-09-online-search-pipeline-fixes.md`
- 后台任务架构：TaskRegistry + Observer SSE
- Pipeline 可观测性：acquisition trace + search funnel + cost estimation

## Distribution
- Daemon + CLI + MCP：`docs/plans/2026-04-09-distribution-design.md`

## Retrieval Quality
- 检索质量重设计：`docs/plans/2026-04-07-retrieval-quality-redesign.md`
- Reranker 分数区分度：`docs/research/2026-04-23-reranker-score-discrimination.md`

## Reindex / Performance (2026-04-22~23)
- 重索引命令：`docs/plans/2026-04-22-reindex-mechanism-design.md`
- Pipeline Tracing：`docs/plans/2026-04-22-pipeline-tracing-design.md`
- SiliconFlow provider：`src/Providers/Embedding/SiliconFlow.ts`、`src/Providers/Reranker/SiliconFlow.ts`
- HNSW 索引自动建：`src/DB/Seed.ts`、`src/Services/Ingestion/EmbeddingWriter.ts`
- 检索速度优化：Local 58s→7s（HNSW + 8B reranker + Step-2-Mini planner）
- 性能审计：`docs/research/2026-04-01-unified-performance-ranking.md`（42 条，25 条已实施）

## Trace / Observability (2026-04-24)
- Trace 可观测性重设计（M3-M14）：LLM onUsage callback、Embedding/Reranker usage、Reindex tracer、span 安全审查修复。`docs/plans/2026-04-23-trace-observability-redesign.md`
- Browser Download 架构设计 + PoC 验证：MV3 Extension + WebSocket + DNR；5/7 出版商覆盖。`docs/plans/2026-04-24-browser-download-design.md`（实施待前端完成后启动）

## 2026-04-25 清理批（resolve 已知问题 7 项）
- **DOI publisher routing**（`docs/plans/2026-04-25-doi-publisher-routing.md`）：`resources/doi-prefixes.json` 3416 prefix → 3214 canonical publisher；`Lib/DoiPrefix.ts` + `Lib/ProviderScope.ts`；PdfSourceDispatch + FullText API 加 scope filter（`provider_skip` trace event）；ProviderRegistry 启动校验 PROVIDER_SCOPE 与 prefix 表一致。消除 wiley_tdm 0% 命中浪费 + Elsevier API 跨域调用浪费
- **预印本直接 URL + 语言代码规范化**：`Lib/PreprintUrls.ts` 覆盖 bioRxiv/medRxiv（10.1101 by journal）/ arXiv（10.48550）/ Research Square（10.21203）；`Lib/LanguageNormalize.ts` ISO 639-2/locale → ISO 639-1（25+ 语种）；wired into 5 search providers（PubMed/S2/OpenAlex/CrossRef/Core）；`IngestionInput.metadata.language` + `resolveLanguage()` provider 优先 heuristic 兜底
- **PMC 超时上限 10s**：`FullTextExtractor.ts` `Math.min(scraperConfig.timeoutMs, PMC_TIMEOUT_MS)`
- **Settings reload + writable section 扩展**：`POST /api/settings/reload` + `citemine settings reload`；CLI `WRITABLE_SECTIONS` 加 `onlineSearch` / `contactEmail`

## Acquisition / Dedup / Metadata (2026-04-25~26)
- **Acquisition 管线优化**（路线图 7 项中 6 项完成）：UA 三档 + DOI 质量门控 + HtmlChallengeDetector CF/Akamai/paywall 检测 + ContentSniff PDF/HTML 嗅探 + SciHub 镜像更新 + 两级冷却退避 + Fast-fail hosts + ErrorClassifier 12 分类。`docs/plans/2026-04-25-acquisition-optimization-roadmap.md`
- DOI 去重大小写修复：`SearchDispatch.ts` dedup 用 `doi.toLowerCase()` 做 key
- OpenAlex 期刊元数据错误缓解：S2 enrich 回填 journal（根因 OpenAlex 上游 ISSN 映射错误）
- Preset / 配置源重构（2026-04-25→26）：`DEFAULT_RUNTIME_SETTINGS` 嵌入代码，preset 文件从 git 删除。`docs/plans/2026-04-25-preset-refactor-and-testing-handoff.md`

## Pipeline Provenance (2026-04-26)
- NormalizedPaper.sources + dedup merge + PaperFunnel 类 + 7 provenance events + ErrorClassifier（12 分类）+ analyze-provenance.ts。24 次 trace / 3994 篇论文。`docs/plans/2026-04-26-provenance-tracking-handoff.md`

## Context / DR / Frontend Design (2026-04-27)
- **Context Compaction 重设计**：Turn-based compaction + validateMessageStructure + circuit breaker + MODEL_ALIASES（deepseek-reasoner→v4-flash 1M）。`docs/plans/2026-04-27-context-compaction-redesign.md`
- **DR 基线复测 + 模拟同行评审**：22/22 checks（字数+71%、覆盖率 100%、成本-86%）。5 位模拟审稿人全票 Reject（36/100）→ P0 引用映射断裂 + 13 项改进清单。`docs/plans/2026-04-27-dr-evaluation-report.md`
- **前端初步设计**：4 维度 RDD 调研（Linear sidebar / Consensus 二栏 / DR 主时间线方案 C / Cherry Studio 设置 wizard）。`docs/plans/2026-04-27-frontend-initial-design.md`

## DR Writer / HTTP / Data Model (2026-04-28~30)
- **DR Writer Pipeline 重设计**（2026-04-28→30）：串行写作 + search-as-you-write + [ctx-xxx] 引用 + 独立 Reviewer（4 维 rubric D1-D4）+ targeted revision agent loop + 12 条写作规则 + 9 条风格原则 + handoff 隔离。`docs/plans/2026-04-28-writer-pipeline-redesign.md`
- **HTTP 重试 + 熔断 + 管线中止**：L1 withRetry defaultShouldRetry + 22 个 boilerplate shouldRetry 删除；L2 ServiceHealth 永久熔断；L3 ingestion rollback + preflight health check。`docs/plans/2026-04-29-http-retry-middleware-redesign.md`
- **objectId 格式统一**：`generateId()` 提取到 `Lib/IdGenerator.ts`，消除 UUID / dr-copy-* 混用
- **2026-04-30 已知问题 resolve 批**（4 项）：DR Writer "引而不论" / DR answer_delta 重复 / MDPI PDF 403 / DR Writer Phase 2-5 非流式
- **Library-as-Tag 数据模型重构**：`works.library_id` → `library_works` junction table。消除 38% 存储重复。附带修复 6 项。`docs/plans/2026-04-30-library-as-tag-redesign.md`
- **LanceDB 存储压缩调研**：量化只压缩索引不压缩存储。启动时 compaction 预期回收 30-50%。`docs/research/2026-04-30-lancedb-storage-compression.md`

## Pipeline Unification / Misc (2026-04-30 ~ 2026-05-01)
- **OCR/HTML 管线后处理统一**：chunk 切分/噪声过滤/非证据检测统一到 ObjectProjection 汇合点。三层切分（段落→行→句子，≤3000）。per-chunk 编号 + sourcePage 列。`docs/plans/2026-04-30-pipeline-post-processing-unification.md` + `docs/research/2026-04-30-cache-hit-rate-investigation.md`
- **batchGetPaperMetadata library filter 移除**：修复 DR 报告 "Unknown" 作者/期刊
- **LlmHelpers 移到 Lib/**：纯函数归属修正
- **进程管理 + ServiceDown 传播**：Daemon/Semaphore/OCR pool 资源清理 + ServiceDownError 全链路传播

## Race Mode + Known Issues Batch (2026-05-05)
- **Acquisition Race 模式**：`acquisitionMode: "fallback" | "race"` 默认 race。所有 enabled provider 并行 `Promise.race`，首个成功即返回 + AbortSignal.any() 取消其余。含 trace 支持（race_resolved/race_failed event）。`--debug` 自动启用 trace；`--fresh` 跳过 dedup。OA Direct provider（PLOS/Frontiers/MDPI/BMC/PNAS）+ DOI prefix 补全 +6
- **PubMed journal 字段缺失修复**：`enrichPapers` 条件从 `abstract==null` 扩展为 `abstract==null || journal==null`，用 S2 batch API 回填 journal + s2_id
- **Elsevier 子域名 DOI prefix fallback**：`FullTextExtractor.ts` 域名匹配不到 strategy 时按 DOI prefix 路由（`10.1016`→Elsevier, `10.1007`→Springer, `10.1038`→Nature）。`PublisherStrategies.ts` 新增 `getStrategiesByDoiPrefix()`
- **S2 Recommendations 配置化**：`onlineSearchConfigSchema` 新增 `s2Recommendations: z.boolean().default(false)`。`searchOnly` 从 config 读取，删除 `SearchOptions.s2Recommendations` 参数。快搜（`OnlineSearch.ts`）和 DR（`Tools.ts`）不再硬编码，统一由 `settings.onlineSearch.s2Recommendations` 控制。CLI `settings show` 展示该字段
- **Fulltext 信号量瓶颈缓解**：Race 模式并发提升 + stall detector 自动扩容（6→10），sem_wait 从 p50=3.8s 降到 avg=1.4-2.5s
- **SciHub 镜像可达性确认**：6 mirror fallback + per-mirror 冷却 + 全局指数退避已就位
- **PaperRepository DRY 重构**：提取共享 `paperColumns` + `mapRowToPaperMetadata()`，消除 3 处重复（-120 行）
- **Route schema 外移**：`removePaperBodySchema` / `respondBodySchema` 从 route 内联移到 `Types/`

## Fulltext Table Pipeline (2026-05-06)
- **三条 fulltext 路径表格提取统一**：浏览器 EXTRACT_FN 就地转 MD pipe table（含 wrapper div 检测、figure 跳过、footnote 捕获）+ API 双 parser（`preserveOrder: true` 保留文档序）+ Elsevier ce:floats 表格提取 + CALS morerows/colname 列映射填充 + XML entity 解码。下游统一走 `markdownToRegions` 替代 `convertToContentRegions`（表格感知路由）。`ExtractedFullText` 新增 `markdown?: string` 字段。`MarkdownToRegions.flushTable` 附带 heading caption。验证：PMC 4 表/30 行、Springer JATS 3 表/33 行、Elsevier ce: 3 表/59 行。6 文件 +440 行。`docs/plans/2026-05-06-fulltext-table-pipeline-design.md`
- **文档审计 + 遗漏追踪补全**：全量扫描 17 份计划/调研文档，发现 29 项未解决问题（7 项未追踪）。新增 CLAUDE.md 已知问题：S2 rec DR 路径仍启用、DOI prefix 覆盖缺口、Provenance funnel 后半段、MuPDF stderr、DR 搜索覆盖率、Watermark v2、Preflight median。更新过时条目：paperType/isOpenAccess、Fulltext 表格

## OCR Native Addon (2026-05-07)
- **C++ native addon 完成**：ORT DML + NCNN Vulkan + MuPDF（含 CJK 字体）+ stb_image。PPV3 25-class 布局检测 + TATR 表格（含 spanning cell）+ MuPDF 嵌入图片提取（JPEG）。6.8s → 2.7s（2.5× 加速）。消除 sharp/mupdf/onnxruntime-node。Online 快搜 OCR provider 优先级调整后 108s → 62.5s（-42%）。`docs/plans/2026-05-06-ocr-pipeline-upgrade-design.md`

## Known Issues Resolved (2026-05-08~09)
- **同一论文多 chunk 重复出现**：`CandidateFusion.ts` `MAX_PER_WORK = 2`，`fuseCandidates()` 在 reranking 前限制每篇论文最多 2 chunk
- **DOI prefix 覆盖缺口**：扫描 117 个 trace 文件提取 17 个 unknown publisher prefix，CrossRef API 反查补入 15 个。3422 → 3437
- **Preflight median 优化**：平均值改中位数（`perPageChars.sort → median`），封面/空白页不再拉低判断
- **Embed 性能背压**：embed_enqueue 从 avg=14.6s（Fallback 模式）降到 ≤12ms（Race 模式分散入库）。剩余优化 ROI 低

## Metadata Pipeline + Search Filters + Provenance (2026-05-08)
- **Metadata 管线 4 层泄漏修复**：IngestionMetadata +4 字段（pmid/pmcid/arxivId/primaryCategory）、buildMetadata +4、两个 writeProjectedToSqlite call site +10、runFullTextPath `{ ...input.metadata, sourceUrl }` 替代手拼 7 字段。ingestFromFullText inline type → `IngestionMetadata & { sourceUrl? }`。`docs/plans/2026-05-08-metadata-pipeline-fix.md`
- **IF/quartile cachedQ fallback**：`lookupCachedQuality()` 已查出 impactFactor/sciQuartile 但丢弃，改为 `workRow.impactFactor ?? cachedQ.impactFactor`（2 行）。存量 backfill 脚本 `scripts/backfill-quality.ts`（纯 SQL）
- **acquisitionTrace 归一化**：fulltext URL→hostname、download winning provider (`download:unpaywall` 等)、`ResolvedPdf { url, provider, attempts? }` 端到端传递。Fallback 模式 per-provider `ResolveAttempt[]` 记录中间失败
- **paperType 归一化**：`Lib/PaperTypeNormalize.ts`（13 种归一化值，4 家 API 文档验证——S2 13 types / CrossRef 30 types / OpenAlex 24 types / PubMed 172 MEDLINE types）。4 provider normalizer 接入。S2 幻影 `Preprint` filter 移除。PubMed 改读 `pubTypeList.pubType[]` 数组 + `pickBestPubType` 取第一个可归一化值
- **搜索过滤能力缺口 P0-P3 全部完成**：P0 paperType 过滤（includePaperTypes/excludePaperTypes）、P1 search_library 加 `filters: queryFiltersSchema.optional()`、P2 幽灵参数（databases 删除、maxResultsPerQuery 接线）、P3 language 过滤（online + local 双路径）。`mergeFilters` 同步传播新字段。TOOL_GUIDE_SEARCH prompt 更新。`docs/plans/2026-04-28-search-filter-gap-analysis.md`
- **Provenance funnel 后半段 2/3**：`rerank_below_threshold` death state 触发、`recalledChunkCount` 赋值。`citedInAnswer` 当时因 funnel dump 时序问题搁置，2026-10-29 核对后按 DR 最终证据审计已覆盖结案（见本文件当日归档）
- **架构教训 #50-#58**：#50-#57 从 CLAUDE.md 补全到 architecture-lessons.md，#58 新增（pass-through 层不能手拼字段子集）

## MCP 原子工具重新设计 (2026-05-09)
- **MCP server 全量重写**：4 个 monolithic 工具 → 14 个原子工具 + 3 个 MCP Prompts。`docs/plans/2026-05-09-mcp-atomic-tool-redesign.md`
- **14 工具**：search_online / search_library / ingest_papers（≤3 篇/批，同步）/ get_references / find_similar / read_paper / get_paper_details / get_corpus_overview / list_papers + library CRUD（list/create/switch）+ add_to_library / remove_paper
- **3 Prompts**：literature_search / evidence_check / citation_exploration
- **新增文件**：`Types/MCP.ts`（Zod schema）
- **新增函数**：`resolveAndIngest()`（Operations.ts）— DOI/S2ID/PMID → works 表查重 → S2 batch 解析 → ingestPapers()
- **新增 7 个 HTTP 端点**：Papers.ts 5 个（ingest / read / /:id/references / /:id/similar / add-to-library）+ Queries.ts 2 个（search/online / search/library）
- **MCP.ts**：558 行，named handler functions，daemonFetch 纯适配层
- **Review**：Claude 双轮 review（6 bug 修复：add_to_library UUID→专用端点、路由遮挡、failed 数组 UUID/DOI 误比较、abort signal 缺失、inverted range、PMID 漏查）+ Codex gpt-5.5 review（6 bug 修复：缓存 shape 不一致、search abort signal、batchLookupS2 null 过滤 index 偏移、failed null===null、query param 验证、空字符串标识符）

## MCP 增强 + arXiv + 搜索性能 (2026-05-09)
- MCP `search_online` 新增 `sources` 参数（指定搜索数据库）+ `domain→sources` 统一转换
- MCP `ingest_papers` 改用 CandidateCache（`BoundedMap(2000)`）——搜索结果缓存 candidateId，ingest 直接从缓存取 NormalizedPaper，无需标识符解析。arXiv/bioRxiv 等无 DOI 论文可正常入库
- arXiv 论文：合成 DOI `10.48550/arXiv.{id}` + `landingPageUrl` 直指 ar5iv + S2 normalize 补 pdfUrl fallback
- HTML 全文提取字数下限 200→1500 词（防 ar5iv 碎片误判为成功）；ar5iv 实测 5000-13000 词全文
- easyScholar 并发 Semaphore(1)→(3)，搜索从 72s→15s
- `createLibrary` ID 自动生成（`lib-{randomHex}`），不再手动指定
- `titleFingerprint` 去年份——preprint/正刊跨源去重
- DR 工具 14 个 schema 全部补 `.describe()`
- Browser search providers（`arxiv_browser`/`semantic_scholar_browser`）默认禁用 + deprecated
- `ingestPapers` 返回 `skipped[]`，MCP 正确报告 already-existed 论文

## @citemine/docext 包提取 + CI (2026-05-10)
- **Native addon 提取为独立 npm 包**：`packages/docext/` → 发布为 `@citemine/docext@0.1.1`。主项目通过 npm 依赖消费，不再本地编译
- **跨平台 CI 构建**：GitHub Actions workflow（win-x64 / darwin-arm64 / darwin-x64 / linux-x64），含 smoke test 验证 .node 加载 + MuPDF 功能
- **macOS 构建修复 12 项**：NCNN 从源码构建（prebuilt 只有 .framework）、ORT symlink 解引用、MuPDF HAVE_GLUT=no、cross-arch TARGET_ARCH env、ncnn 静态链接等
- **模型文件迁移至 `resources/models/`**：Git LFS 追踪（pp_doclayoutv3.onnx + tatr-structure/*.ncnn）
- **主项目依赖简化**：移除 cmake-js / node-addon-api / onnxruntime-node / sharp 等构建依赖，`@citemine/docext` 预编译交付

## 2026-05~06 完成批（前端 MVP / SEA 打包 / Acquisition / MCP / S2 限流）
- **前端 MVP**：快搜/DR/论文库/设置/onboarding 五页 + 全量 i18n（后端 `{key,params}` + 客户端本地化 + 语言持久化）+ SSE 实时流 + evidence media 渲染 + PDF upload 进度恢复 + 快搜 live status + 稳健引用 E# tag。响应式/重连/DR timeline/react-virtuoso 空数据 bug 全部修复并浏览器实测。`docs/plans/2026-06-04-frontend-fix-session-handoff.md`、`docs/plans/2026-04-22-i18n-strategy.md`
- **前端开发前置：后端 schema/协议清理**（批 1+2）：evidence shape / media URL / dr_ask_user options / journal quality JOIN / progressStep enum + dr_agent_status / dr_writing_facts payload / DR 累计 cost。`docs/plans/2026-04-26-frontend-prep-backend-fixes.md`
- **SEA 单 exe 打包 + CI**：L1 esbuild 单入口 `dist/citemine.js`（CLI/daemon/MCP 按 `CITEMINE_ROLE` 分发）+ L2 解压即用包 + L3 SEA `citemine.exe`（postject 注入 + sidecar，`Lib/Docext.ts` 动态 import 解 ESM-only）。3 平台（win32-x64/darwin-arm64/linux-x64）GitHub Release（Intel Mac 因 `@lancedb/lancedb` 无 darwin-x64 出局）。`docs/research/2026-04-01-single-executable-packaging.md` §Session 3-5
- **Acquisition 提速**：EMA 自适应源打分 + `raceFirstSuccess` + Sci-Hub 并行竞速 + SciBban 镜像 + Nature direct / EuropePMC / S2 OA 源 + 可疑 PDF 检测门控。`docs/plans/2026-06-21-scansci-pdf-architecture-comparison.md`（借鉴清单）
- **MCP 工具质量修复**（05-12）：paperIds pre-filter + ingest 静默失败 + queries[0] dispatch + table chunk 原子化（删 `table_row`/`structure_summary` views）+ citationCount null 放行 + 空库首启惰性 prepare。`docs/research/2026-05-11-mcp-tool-feedback-investigation.md`
- **S2 公开 API 429 限流缓解**（06-03~24）：S2 API key + relevance 端点 + ServiceHealth 熔断 + 全局 LLM Semaphore(3) + journal-quality OpenAlex Semaphore(5)

## 2026-06~07 完成批（DR 稳定性 / ClinicalTrials.gov / openFDA + RxNorm / DR 跨题型 Review）
- **DR 稳定性二轮**（06-23~25）：HANDOFF fence（教训 #69）+ ingestion/LLM gate/agent per-step 多层超时 + abort signal 端到端 + lance 写锁。06-23 E2E：106min / $8.17 / 18/22 checks / 41K words / 零 crash。`docs/research/2026-05-12-dr-quality-regression-investigation.md`
- **ClinicalTrials.gov 完整闭环**（07-20~23）：Phase 0 引用 remap + Phase 1a client/daemon/MCP + Phase 1b DR run-scoped 快照、Researcher→Evaluator→Writer→Reviewer 角色流、typed `clinical_trial` reference、重连与 DR 前端试验卡。07-23 fresh E2E：7 次 search / 30 次 detail / 12 agents / 2 条 CT.gov 最终引用，`queries.references` 与 `dr_writing_facts` exact match。`docs/plans/2026-07-20-domain-database-integration-design.md`
- **openFDA + RxNorm 完整闭环**（07-23~24）：实时 label/FAERS + 内部药物身份归一化、daemon/MCP/Settings、四类 DR agent 共享冻结快照、typed `fda_label`/`fda_safety` reference 与前端证据卡。fresh DR 中断后从 27 次 Researcher 工具调用恢复，Evaluator 独立复核并产出 5,954 words / 23 references（19 paper + 2 trial + 1 label + 1 FAERS）；208/208 专项/集成检查通过
- **DR 跨题型自适应 Review**（07-23）：role 只表示叙事功能，题型/来源示例均非穷举；Foundation/Implications 可选，4–12 节 evidence-dependent；claim/target-system matched evidence；105 项专项检查 + build/lint 通过。`docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`

## 2026-10 完成批（主分支整合 / 检索质量 / 领域源扩展 / 浏览器连接器 / 本地提取）
- **主分支整合**（10-20）：`codex/core-frontend`、`codex/elasticsearch-experiment`、`codex/fix-native-ci` 合入 main，AGPL-3.0 许可。`docs/plans/2026-10-20-main-branch-integration.md`
- **Elasticsearch 实验撤除**（10-20）：同语料 Precision@10 无收益、延迟 +51~57%，继续 SQLite FTS5 + LanceDB。`docs/plans/2026-10-20-elasticsearch-retirement.md`
- **检索质量一轮**（10-16~18）：向量错配修复（批次 8 条 + 一一对应校验）、正文重排、结构噪声过滤、同文去重、表格证据补全、选择顺序；日常运行时切到 Qwen3-Embedding-8B 文本模型。`docs/reports/2026-10-17-retrieval-quality-decision.md`、`docs/reports/2026-10-18-text-model-daily-deployment.md`
- **领域源扩展**（10-19~20）：jRCT / PMDA / UniProt / HPA / PubChem / ChEMBL / Reactome / GEO / Open Targets + CTIS / EUCTR / Drugs@FDA / EMA / Union Register 接入 MCP/CLI/DR 引用与恢复；CT.gov / FDA 分页与完整续读。`docs/plans/2026-10-19-domain-expansion-implementation.md`、`docs/plans/2026-10-20-regional-regulatory-databases.md`
- **浏览器连接器**（10-18~20）：ScienceDirect 实下载验证（0.2.0）、接入入库管线、HTML-first（0.4.0）；Patchright 内置渲染回退退役。`docs/reports/2026-10-18-browser-connector-live-validation.md`、`docs/plans/2026-10-20-connector-html-first.md`、`docs/plans/2026-10-20-browser-fallback-retirement.md`
- **查询理解三轮**（10-21）：结构化拆解、概念组检索、planner 选 deepseek-flash 关思考、在线零结果放宽、答案模型可见标题与文献类型。`docs/plans/2026-10-21-query-understanding-followup.md`
- **7 月后提交审查修复**（10-22）：Unicode 计词 + `retrieval.minArticleWords`、DR search_library 去重排、数据库指南原则常驻/细节按需、ES 残留与未启用来源快照清理、一次性脚本清理。`docs/plans/2026-10-22-post-july-review-followups.md`
- **本地提取 P0 字形修复 + 阅读顺序 + 连字符**（10-22，docext 0.3.x）：四轮 PMC JATS 学习、771 核对轮廓（一致率 99.60%）、乱码文字层回退 OCR、按版面模型 readOrder 读页。`docs/reports/2026-10-22-pdf-glyph-repair.md`、`docs/reports/2026-10-22-local-extraction-jats-eval.md`
- **前端 polish 一批**（10-23）：DrPage 拆分到 `pages/dr/`、store 并发去重、provider Test 按钮（Settings Health Check 前端收尾）、回放恢复问题、Demo 标题清理
- **CoreML ML Program 版面检测**（10-22，docext 0.4.0/0.4.1）：ORT 1.31 + 固定批维度，1,097/1,215 节点 17 分区，版面 376–413 → 140–201 ms/页，常驻 5.5 → 3.2 GB。`docs/reports/2026-10-22-coreml-layout-performance.md`
- **本地 PDF 导入元数据补全**（10-23）：前两页 DOI 投票（MuPDF 文字层含页眉页脚 + 版面区域）+ 版面标题守门 → Crossref + OpenAlex；无 DOI 走标题 / 首个 Section-header 搜索；Crossref 实体转义、行内标签与换行根因修复。`docs/plans/2026-06-30-backlog-design-notes.md` §本地 PDF 导入元数据补全

## 2026-10 完成批（续）（前端改版 / 追问与导出 / 全文提取 / DR 写作 / Zotero）

2026-10-26 从 CLAUDE.md「进行中」移出，原文基本照搬；各条未完成的部分留在 CLAUDE.md。

### 前端（`docs/plans/2026-06-04-frontend-fix-session-handoff.md`、`docs/research/2026-10-25-frontend-competitor-ui-review.md`）
- **前端 polish 细节**（10-23）：DrPage 975 → 372 行 + `pages/dr/` 四文件（全部 <600 行）、settings/library store 并发去重（整页加载 settings 4→1 次）、provider 卡片 Test 按钮复用模型发现端点、快搜/DR 回放恢复真实问题、去掉 Demo 标题
- **快搜体验**（10-23 实测后修）：检索完即推初排证据（首证据 21 s → 8 s，重排后原位替换）、证据正文去掉存储层的「标题 > 章节:」前缀并把章节作为独立字段（contexts 加 `section` 列）、卡片不再显示饱和的 1.00 分、引用 chip 点击高亮并滚动到右侧卡片（Inspect 仍开抽屉）、完成后收起状态日志、`remark-cjk-friendly` 修中文粗体。10-23 下午：上传面板文案 i18n、取消≠失败、预设读取失败可见、详情页原文链接；`frontend/src` 纳入根 ESLint（`yarn lint` 两棵树都查）
- **视觉与交互改版**（10-25）：对照 Consensus / Perplexity / Elicit / Undermind / scite / OpenEvidence 截图后，全部颜色改为语义化设计令牌（`index.css` `@theme inline`，暖白纸色 + 钴蓝，紫色全去掉）并加浅色 / 深色 / 跟随系统；引用 chip 改为作者年份（`Molica 2025`）；快搜加自动增高输入框、IME 安全的 Enter、⌘K、答案标题与元信息、复制 / 重跑 / 转 DR、证据筛选、空回答说明；DR 指标块、报告目录、自动切报告；论文库 / 设置 / 引导页同步换肤，中文文案补齐；共享 UI 原语在 `components/ui.tsx`。浏览器实测通过。快搜回答模型空返回的根因（思考占满 max_tokens）已修，见 CLAUDE.md「思考模式按角色默认」
- **逐项点击复查**（10-25 下午，同文档 §5.1）：流式 / 取消后的 `[E<n>]` 标签按 rank 渲染成 chip、⌘K 全选、去掉重复 H1、徽章布局、DR 假「新更新」、引文 tab 错误 + 重试、取消的部分回答提示
- **DR 报告引用渲染**（10-25 晚）：参考文献表原来被 Markdown 折成一段（装配时单换行拼接），改为每条一段并在前端按 `[n]` 前缀加 `id=ref-n` 与悬挂缩进（旧报告的同段多条也拆开）；正文 `[n]` 保留数字、渲染成 chip（悬停显示作者年份 / NCT 号 / 药名与标题），点击和点击参考文献条目都在右侧抽屉（`Layout` 的 `setDrawer`）打开出处：作者、期刊与分区、DOI / PubMed / 原始记录链接、被引用的段落（`dr_writing_facts` 冻结的 references）；试验引用的抽屉与文末「临床试验证据快照」卡片都显示冻结快照的事实（适应症 / 干预 / 设计 / 入组 / 申办方 / 起止 / 终点），有已发布结果时按组显示数值与组间统计（卡片只列主要终点，抽屉列全部并加不良事件表），没有结果时显示摘要；抽屉另有入排标准与关联发表，数据库记录显示冻结章节；快搜的 `[ctx-…]` chip 不变（用户 10-25：保留数字引用、chip 不带中括号、点击侧边看出处、试验卡片不能只有标题）
- **用户点击复查续**（10-25 晚）：点引用时页面抽动的根因是 `Markdown` 的 react-markdown 组件表每次渲染都新建（新函数 = 新元素类型 → 整棵子树重挂载、Mermaid 图重画），改为 `useMemo`，快搜的引用上下文同样 memo；数据库记录（EMA / UniProt / Drugs@FDA / CTIS / EUCTR）不再直接展示 JSON，`DatabaseRecordView` 把字段值按文本 / 列表 / 表格 / 键值对排版（UniProt `{value, evidences}` 解包、子章节、行数上限、超大值折叠为原始数据），卡片与抽屉共用；试验结果按主要 / 次要 / 其他分组，统计写成「估计值 (95% CI), p, 方法」，>4 组转置，卡片有「查看全部结果与不良事件」进抽屉；报告页加载后顶部输入框折叠成一行（问题 + 用时/成本/agent/token + 状态 + 新研究），点问题展开、可收起；Drugs@FDA 标题品牌名去重
- **全页面体验**（10-25 晚；快搜实跑混合检索、论文库、设置、引导、英文、深色）：快搜模式切换的选中态太淡，`Segmented` 选中项改为强调色 + 描边；快搜回答列没有自己的滚动条，回答 `article` 加 `overflow-y-auto`；作者为 PubMed 格式「Barth RF」时 chip 显示成「RF 2024」，`surnameOf` 把末尾缩写识别为缩写并补测试；证据抽屉去掉饱和的重排分 1.00；论文库段落去掉存储层「标题 > 章节:」前缀（`stripContextPrefix`，读取路由）；`/papers/:id/similar` 遇 S2 429 原来报成 500，改为 429 `RateLimitError`（界面可重试）；论文库筛选无结果时显示「没有匹配的论文 / 清除筛选」；设置页 API Key 密码框加 `autoComplete=off` 与密码管理器忽略标记（浏览器被密码管理器弹层挡住，设置各分区只做了文本级检查）
- **作者 / 期刊缺失查明**（10-25）：库内缺作者 / 期刊的论文集中在 2026-09-27 的 bnct3 / bnct4 批量导入（68 篇缺期刊、43 篇缺作者）与 10-23 以前的本地 PDF 上传（本地元数据恢复 10-23 才加入），现行在线管线 10-19 / 10-24 共 356 篇只有 4 篇缺期刊、0 篇缺作者；唯一仍存在的缺口是浏览器连接器导入只带页面上的 DOI 与标题（10-18 测试下载 22 篇全缺），已改为导入前按 DOI 走 Crossref + OpenAlex 补齐
- **运行后的问题栏**（10-25 晚，同文档 §5.2，用户决定）：快搜与 DR 跑完后都折叠为只读问题栏（共用 `components/RunHeader.tsx`，「展开」标签可见，展开只读不可编辑），新问题统一从空白页开始（新搜索 / 新研究）；回放恢复检索范围；顺带修掉 `tsc` 10 个报错（设置页密钥框的 `autoComplete` 等属性原来被 `Field` 丢掉）
- **设置页核对**（10-25 晚，同文档 §5.3）：补上 S2 推荐扩展与模型能力匹配名两个缺失控件；联系邮箱 / 期刊分区移到在线检索，入库门槛 / 跳过图片随 OCR 并入「入库与提取」，DR 独立成「研究」组，保存接口随分节（`/settings/ocr` → `/settings/ingestion`）。`asRecord` / `readError` / `isAbortLike` 合并到 `lib/records.ts`、`lib/errors.ts`（用户决定全部迁移）
- **DR 时间线按 agent 分组**（10-26，用户提出：显示不完整）：阶段 → 每次 agent 运行一张卡 → 该 agent 的叙述 / 思考 / 工具调用 / 逐项发现；根因两处在后端——工具参数入库前被截到 200 字符、并行 agent 的叙述共用一个缓冲被拼成一行且无 agentId，均已修（需重启后端，待真实运行核对），见 `docs/research/2026-10-25-frontend-competitor-ui-review.md` §5.4
- **出处抽屉统一**（10-26，用户：快搜与 DR 的证据卡片是两套，统一成一套；过长作者列表折叠）：快搜证据、追问证据、DR 参考文献都用 `components/SourceInspector.tsx`（`SourceView` + 两个适配器），抽屉标题只放标题，编号与页码进徽章行；`AuthorList` 超过 8 人折叠为前 6 人 + 展开，同名只列一次（库内 26 篇作者列表有重名，如 STEP 4 写作组与研究者名单），论文库详情同用；DR 引用段落改取同一事件 `evidenceChunks` 的完整段落（参考文献只冻结前 500 字）并按标题拆出章节，旧报告同样生效；新 DR 运行的论文参考文献另冻结 `chunkType` / `fulltextSource` / `pdfUrl`
- **「Q」徽章统一为 JCR 分区 + PDF 链接只给有本地 PDF 的论文**（10-26，用户决定）：快搜证据原来把综合档位 `sourceQuality`（tier 1–4）显示成 Q1–Q4，与 DR / 追问的 JCR 分区同标「Q」；证据加 `docQuartile`（论文记录 → 期刊缓存，与论文库同一来源），`sourceQuality` 仍是过滤用的档位，某次快搜 88 段里 43 段徽章变化。PDF 链接原来对所有非 `html_api` 论文都给，111 篇 abstract_only 有 107 篇是死链；`PaperMetadata.hasLocalPdf` 用 PDF 路由同一判断（`Lib/StoredPdfUrl.ts`），快搜证据与回放、追问、DR 参考文献、论文库详情都按它，4 篇有本地 PDF 的 abstract_only 论文反而补上链接；已存的追问在读取时按当前论文记录取分区与 PDF 链接
- **运行标题**（10-26，用户：Word 导出与历史列表好看、好查找；DR 主报告的复制与导出放在标题旁，快搜与 DR 追问不变；`docs/plans/2026-10-26-answer-copy-and-export.md` §8）：新建快搜与 DR 时与主流程并行，用 planner 角色模型由问题生成标题（`Services/Query/QueryTitle.ts`，30 s 上限，失败只记 warn、界面回落到问题），存 `queries.title`、发 `title` 事件、重连回放；侧栏历史显示标题（悬停看原问题），快搜与 DR 的 Word 导出以标题作 H1、完整问题引用在下、文件名用标题；DR 报告顶部加标题（28 px，高于报告自己的二级标题），「复制报告」「导出 Word」移到标题旁，复制带标题。40 个真实问题试跑全部成标题，每个 0.6–1.1 s；存量用 `scripts/name-queries.ts` 补
- **错误提示**（10-26，用户：DR 页问题栏胶囊里显示「Expected content-type to be text/event-stream」，顶部「Request failed (500)」）：起因是后端重启的几秒里 Vite 代理回了空的 500。根因三处：后端连不上时原样显示技术报错；页面把「这一页的流断了」记成「这次运行失败」（DR 因此给出「从上次完成的阶段继续」，快搜给出「重新生成」，都会重跑本来完好的运行）；错误塞在问题栏胶囊里被截断。改为：`ApiError.unreachable`（请求没有得到响应，或 5xx 且没有后端错误信息——后端自己的错误一定带 JSON message）显示「连不上 CiteMine 后端，它可能正在重启。」；七个 SSE 调用共用 `observe`（非事件流应答与网络错误都转成 `ApiError`）；两个 store 增加与运行 `error` 分开的 `connectionError`，页面用 `components/ErrorNotice.tsx` 在标签下 / 回答处完整显示并配「重新连接」（新运行没开始成功则「重试」），只有运行失败才给「从上次完成的阶段继续」，问题栏只留「失败」标签；DR 回复 checkpoint / 取消失败只提示、不结束对运行的跟随；重连时先清掉上一条运行的问题。同类的两处一并修：后端连不上时首次打开页面永远停在「正在加载配置…」（错误分支在 `settings == null` 之后走不到，失败后立刻重试成了请求循环），现在显示「没能读取设置」+ 重试；顶部 API 横幅加「重试」，后端恢复后自动消失。浏览器实测：Vite 代理指向无人监听的端口复现，转发到 3000 后「重新连接」恢复
- **结果页追问**（10-25，`docs/plans/2026-10-25-follow-up-questions.md`）：复用 DR `runAgentLoop` + 库工具（不引 Vercel AI SDK），后台任务 + SSE，`followups` 表持久化；一页内编号唯一（快搜证据 rank 固定、DR 跳过参考文献号）；答案下方小按钮、追问框、选中文字引用追问；每个答案可复制 / 重新生成（快搜原地重跑同一 id；重新生成删除其后的追问，二次确认），快搜每个答案可转 DR（用户 10-25 决定）
- **复制与导出三阶段**（10-26，`docs/plans/2026-10-26-answer-copy-and-export.md`，调研 `docs/research/2026-10-26-answer-copy-and-export.md`）：复制双写 Markdown + HTML；一键导出 Word（docx + docx/html，含追问，Mermaid 转 PNG），不做 PDF；参考文献单独导出 RIS / BibTeX（后端用 works 完整题录）。阶段 1：`frontend/src/features/export/`，四处复制按钮写 text/plain + text/html，DR 追问沿用页面编号，报告参考文献每条一段。阶段 2：顶部问题栏「导出 Word」，宋体 + Times New Roman（用户 10-26），在 Word 中逐页实看后修了标题、字体、表格行距、同一论文多次列出；Notion 粘贴实测（标题、粗体、表格、DOI 链接都保留）。阶段 3：`POST /api/papers/citations` + 快搜证据面板 / DR 参考文献标题旁的「导出参考文献 ▾」，经 Debug Bridge 用 Zotero 10 自己的导入器只解析不保存地核对（40 篇抽样 + 两次真实导出）
- **库作为标签的界面第一步**（10-25，`docs/plans/2026-10-25-library-tags-ui.md`）：去掉全局库切换器，论文库页全库列表 + 库标签 + 按库筛选，上传 / 快搜范围 / 在线入库目标在用时选库（用户库优先、DR 运行分组在后），最近查询跨库带库标签；后端 `libraries.origin`、跨库列表与统计、查询范围
- **报告图配色**（10-26）：思维导图与时间线图第 4 个以后的分支原来是 Mermaid 按色相旋转出的紫色、品红，下划线是反色出的棕、红，中心圆在深色主题被压成近黑；12 个色位与下划线循环用三组设计令牌，中心圆用强调色（`components/MermaidFigure.tsx`）
- **DR 页头用时**（10-26）：原来显示各 agent 循环时长之和，并行研究员重叠计算（BNCT 运行显示 71:18，实际 40:08）；改为按事件时间算：后端给每条持久化事件带 `at`（回放取 `dr_events.created_at`），续跑前的等待不计，运行中每秒走字，存量运行无需迁移

### 全文提取
- **已入库论文重提取**（10-23，`docs/reports/2026-10-23-bnct-reextraction.md`）：开发用脚本 `scripts/reextract-works.ts`（逻辑在 `Services/Ingestion/Reextraction.ts`，保留 works 行只换证据块和向量），BNCT 库 57 篇 pdf_ocr 已重做（56 更新 / 1 勘误跳过，U+FFFD 516→17、断行连字符 496→53，XML/HTML 路径 299 篇不重拉）
- **本地提取 300 篇 JATS 评测后修复**（10-22）：阅读顺序按版面模型 `readOrder`、断行连字符按本文用法再查词典，正文召回 0.960→0.977，表格邻接 F1 0.923→0.929。表格换行规则四版无净收益已回退（教训 #70）。`docs/reports/2026-10-22-local-extraction-jats-eval.md`；库内 30 篇目视 `docs/reports/2026-10-22-library-visual-review.md`（16✅/8⚠️/6❌，正文无丢失）
- **跨整行单元格每列重复**（10-25）：纯数字 run 跨列时按列拆开、表内标题行与表注只写一次、标题跨列不得互相覆盖（覆盖曾静默丢字，现在记为 issue），300 篇 JATS 邻接 F1 均值 0.805 → 0.806，变化的 18 张表全部是「表内标题只写一次」与评分器把跨列单元格计入每列的约定之差，见 `2026-10-22-local-extraction-jats-eval.md` 同名节
- **CoreML 速度细节**（10-22，docext 0.4.0/0.4.1）：CPU 后端 956 → 359 ms/页，300 篇每篇中位 15.4 → 6.0 s，结果不变（教训 #71）。Windows / Intel Mac 留在 ORT 1.22
- **结构化全文（html_api）提取质量**（10-23~24，`docs/reports/2026-10-23-fulltext-path-audit.md`、`docs/reports/2026-10-24-tables-captions-notes-audit.md`）：
  - 10-23：JATS `floats-group` 与 Elsevier `ce:floats` 中的图注、表注写入正文（JATS 173 篇、Elsevier 实取 4 篇验证）
  - 10-24：存量重处理入口 `scripts/reextract-works.ts --source html_api`（dry-run / 付费墙降级 / 并发与抓取缓存），已写入 60 篇更新、33 篇降为 `abstract_only`；付费墙预览判定与检索端出版社界面章节过滤；网页表格四处修复（Springer Nature 表格页、T&F 页内脚本数据、PLOS 文章 XML、Defuddle 删掉只含表格的短节）+ JATS `<alternatives>` 内表格。复核结论：网页正文与 JATS 持平（之前的 Nature 差距是指标偏差）；API 路由基本不丢表格，丢表格集中在网页入库的 147 篇（发现五的 Springer 结论已推翻）
  - 10-24 下午逐来源表格/表题/表注/图注清查（真值为 PMC JATS；ACS/Wiley/MDPI/ScienceDirect 用户批准经浏览器与学校代理单篇实测）：修了 PMC 网页图表标签劫持章节与公式表格、Frontiers 图注、两段式表标签、Spandidos/MDPI 灯箱表格、Dovepress/arXiv 布局与公式表格、ACS 选择器、Wiley `<header>` 表题、JATS 附录与 back 区图表、floats-group 与 Elsevier 图表就位（按引用位置）、多 `<table>` 表格、图内替代文字、Elsevier `figures[]` 图注顺序；JATS 路由表格 241/241、图注 430/430。缺表格 147 篇已写入 139 篇（表格 0 → 435，1 篇因库内含补充材料方法保留原文）
  - 10-24 晚 OUP、RSC 浏览器实测 + Defuddle 三处静默改写：图的重建对图注逐文本节点去重，所有网页来源的图注都会缺词，PMC 网页最重，已改为图注整体通过；出版社选择器内不再执行低分移除（它删的是含导航词的表题和短节），Silverchair 参考文献与 Figshare 预览改为显式删除；RSC 走 Silverchair 选择器，章节标题、图标签、表注字母已修；节名去掉 Markdown 转义；浏览器扩展注入的链接删除
  - 10-24 晚 JAMA、Science/AAAS、LWW、BMJ Open 浏览器实测：JAMA 节标题、AMA 单表/单图无编号标签、图片签名链接，Science/SPJ 表题在表后，LWW 表注在 `<footer>` 里，均已修；JAMA 表注网页上本来没有；库里这些出版社的论文都是 PDF 入库，不涉及存量。HighWire（BMJ、eNeuro）表格点开才加载，HTTP 路由按 Springer Nature 单独表格页的方式逐张取回（实时对照 JATS 0 → 18/18），对 HTTP 403 的子站（bmjopen、jneurosci）照旧落到 PMC JATS / PDF
  - 10-24 晚 Elsevier API 正文召回 + 浏览器付费墙样本：40 篇对照 JATS，正文段落 99.1% → 99.7%（节外段落与 Lancet "Research in context" 栏、附录、多段表格、表格来源已修，剩余为比对假象）；付费墙预览（Wiley、T&F）与短页都被连接器判定拒收，有权限的 Lancet 全文正确收录
  - 10-24 夜 Cell Press / The Lancet 网页：两站改走 `section#bodymatter` 选择器，引用内嵌的参考文献预览、作者块、AI 摘要控件、图表控件不再进正文，Cell 表题移到表前，Lancet 表注字母并入注文；Atypon `div[role=paragraph]` 里的引用链接改为受保护（Science 的引用编号原被 Defuddle 改成它自己的脚注序号）。顺带查出网页提取两层字数判断少算正文（表格、链接、图注占位），改为按门槛计法数还原后的文本；门槛去标签正则误吞 "p < 0.001 … >" 一并修。后果：网页短文不再靠页面杂项凑过 1,000 词，归入方案 C
- **浏览器连接器 0.4.1**（10-23）：机构代理域名改为弹窗设置项，EZproxy 域名通用还原

### Deep Research
- **DR 质量回归修复 + 稳定性**：一轮（06-04）+ 二轮稳定性（06-23~25），06-23 E2E 18/22 零 crash。`docs/research/2026-05-12-dr-quality-regression-investigation.md`
- **DR 实测复盘已做项**（10-24，`docs/plans/2026-10-24-dr-fix-tracker.md`）：删 7 月单题正则门禁、来源规则拆为核心 + 按需领域层、写作 Prompt 按人类综述翻新（Revision 同规则）、"数据与证据可用性"一节、07-27 Phase 4（结构化 issue + disposition，代码不强制）、DailyMed 原研标签与再包装标记、同来源数值先查行列、论文检索进台账、产品内阶段续跑。验证用冻结写作回放（`outputs/semaglutide-20261020/dr-test/writer-replay-input.json`）
- **DR 引用广度 A/B/C**（10-24，`docs/research/2026-10-24-dr-citation-breadth-review.md`）：诊断修正——库大小已不是瓶颈（库 ≥138 篇时引用停在 66–84，BNCT 189 篇只引 38%），瓶颈在写作侧（每位点 1.16 篇引文对 Hou 2.25、`search_library` 页面小且无每篇上限、写作者看不到库清单）。已做：写作检索页面下限 10 块、每篇 1 块（A）、每节库内论文清单（B）、`get_references` 共引排序与引文扩展列为核心步骤（C）、写作结构改为"先概括再锚定"（用户决定）、摘要名下点名正文节的问题进修订且修订循环至多 3 轮。五次 BNCT 写作回放：引用 76 → 94 篇、每句引用 0.61 → 0.81、并引位点 15% → 24%；代价是正文 8,971 → 10,457 字、表格 1 → 6
- **DR 报告图表**（10-25，`docs/research/2026-10-25-dr-figures-mermaid-evaluation.md` §5.1）：报告可带 Mermaid 图（flowchart / graph / timeline / quadrantChart / mindmap），大纲阶段规划（每节可选、≤3 张），节写作者画出，代码管二值规则（白名单、≤12 节点、标签 ≤24 字、图注带引用、`mermaid.parse`，`Lib/Mermaid` 用 jsdom 只在导入期间），审稿人 D1 判断图是否多余、修订可按其意见删图，装配时图注重编号，前端 strict 模式渲染并随主题。BNCT 回放 3 规划 / 3 画出 / 审稿删 1
- **DR 完成列**（10-26）：完成时写 `completed_at` 与 `cost`（各 agent 估算费用之和，从事件日志取，重启后续跑不漏算），每段运行结束累加 `duration`；写作回放脚本同样写入。10-26 前结束的 96 条用户决定不回填
- **DR 实测复盘结案**（10-26，`docs/plans/2026-10-24-dr-fix-tracker.md`）：复盘条目全部处理；S2 内部接口 405 修复已合并（`6207cf0`），10-26 BNCT 完整运行中正常；OpenAlex key 用户 10-26 已填。未完成行转入 CLAUDE.md「持续 · DR 写作质量」
- **DR 引用广度结案**（10-26，`docs/research/2026-10-24-dr-citation-breadth-review.md`）：写作侧 A/B/C 经 10-24 完整运行验证（库内被引 38% → 67%、并引 22%）；遗留的研究阶段供给问题（评估者判充分前至少消化一轮引文扩展候选）转入「持续 · DR 写作质量」
- **DR 研究笔记展示**（10-27，`docs/plans/2026-05-07-handoff-notes-as-research-artifact.md` §0）：先修节 handoff 退化（教训 #74：writer 直接输出正文时走的退出路径不跑交接，10-26 BNCT 0/9 节有 handoff；回放 9/9，UNAVAILABLE 清单重新进入可得性一节）。展示分两层：报告每个正文节标题旁「写作笔记」侧栏（写作意图、handoff、审稿意见及修订处理结论）；DR 页「研究笔记」标签（协调者、各研究员、评估者、审稿人的交接）。数据走结构化字段：summary 步骤文本带 `summary`、节草稿事件带 `handoff`、`dr_revision_done` 带 `dispositions` / `deferredIssueIds`。笔记里的段落、记录、论文 id 都成标签：报告引用的显示 `[N]`，未引用的是虚线「作者 年份」（用户定），点开看原文；交接与修订理由的 `[E#]` 由后端换成正式 id，handoff 提示词规定标签格式（用户建议）；`CitationRepair` 移入 `Lib/`；顺带修了数字开头的节标题匹配（`Lib/SectionTitle.ts`）。旧运行不回填。尾巴见文档 §0.5

### 其他
- **Zotero 集成复查修复**（10-23，`docs/plans/2026-10-23-zotero-integration-followup.md`）：Zotero 10 实测后修了 export 返回值双重编码、集合归属改 `setCollections`、按 DOI/标题查重、三个动作接受 `libraryId`、附件选择排除 pdf2zh 派生件、sync 游标带 `Zotero-Server-ID`、abort 信号贯穿；新增 CLI `zotero export`
- **主体完成、只剩尾巴的五条**（10-26 从 CLAUDE.md「进行中」移出，用户决定；尾巴照录）：
  - 浏览器连接器（`docs/plans/2026-04-24-browser-download-design.md`、`docs/plans/2026-10-20-connector-html-first.md`、验证 `docs/reports/2026-10-18-browser-connector-live-validation.md`）：0.2.0 实下载 → 0.4.0 HTML-first → 0.4.1 代理域名设置项。尾巴：Elsevier / T&F 之外的出版商按需扩
  - 本地提取速度与内存（`docs/reports/2026-10-22-coreml-layout-performance.md`）。尾巴：进程启动 5 → 12 s（CoreML 编译 17 分区，`ModelCacheDirectory` 可缓存，P3）、Linux 未实测、空闲释放会话 / 内存紧张回退 CPU 待评估
  - DR 成本：`llmRoleAssignments` 按角色配模型（06-23）、Semaphore(3) $37 → $7、10-21 一键 SiliconFlow 给 planner 配快模型。尾巴：其余角色配便宜模型
  - 代码全面审计（`docs/research/2026-05-29-comprehensive-code-audit.md`）：127 条中 06-03 修 57、10-23 再修 30、19 条被后续工作覆盖。尾巴：结构性项（超 600 行文件、Registry 层级、daemonFetch 泛型）与按设计保留项；另见 `docs/research/2026-10-21-post-july-commit-review.md`
  - 检索质量（`docs/reports/2026-10-17-retrieval-quality-decision.md`、`docs/reports/2026-10-18-text-model-daily-deployment.md`）：一轮修复完成，日常用 Qwen3-Embedding-8B 文本模型。"直接相关率 > 80% 且保留来源多样性"未达成（42 问开发集前十精确率 42.86%，AI 暂定标签），下一步并入 CLAUDE.md「检索与查询理解验收」
- **作者、期刊存量回填**（10-26，用户决定）：`scripts/backfill-work-metadata.ts` 按 DOI 查 Crossref + OpenAlex，复用 `enrichMissingWorkMetadata` 只填空字段，162 篇补上（顺带补了空着的 PMID、卷期页、出版社等）；缺作者 94 → 2、缺期刊 99 → 6，剩下的是预印本、勘误与无 DOI 的本地上传。同日决定其余存量（PDF 重提取、网页全文重处理、历史运行补标题、DR 补用时费用）不做
- **代码 Wiki 与 README**（10-26）：`docs/code-wiki.md`（各模块行数、进程模型、主要流程、改什么去哪找）；README 换成当前界面截图，示例为 10-26 BNCT 与 10-24 司美格鲁肽两次 DR
- **7 月后提交审查后续**（10-23，`docs/plans/2026-10-22-post-july-review-followups.md`）：Lib→Services 三处反向引用（`ShortTags` / `WorkIdentity` 移入 Lib，`Lib/Daemon` 改为 `src/Server`）、代理域名配置化、健康检查 search 改报「未探测」
