# Completed Plans Archive

Moved from CLAUDE.md to keep the main file concise. Only doc paths preserved.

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
- **Provenance funnel 后半段 2/3**：`rerank_below_threshold` death state 触发、`recalledChunkCount` 赋值。`citedInAnswer` 搁置（funnel dump 时序问题）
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
