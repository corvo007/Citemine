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
