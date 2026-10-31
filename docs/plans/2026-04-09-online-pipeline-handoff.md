# Online Search Pipeline 修复 — Handoff 文档

> 日期：2026-04-09
> 状态：已实施，待提交
> 设计文档：`docs/plans/2026-04-09-online-search-pipeline-fixes.md`

## 实施概要

5 个问题全部修复，38 项自动化测试通过 + 4 个领域 E2E 验证通过。

| 问题 | 修复 | 验证 |
|------|------|------|
| #1 ranking 权重（已在之前提交） | relevance gate `079f3e7` | — |
| #2 HTML 全文提取垃圾 | Defuddle 三层 fallback + EXTRACT_FN 垃圾清理 + 3 家 selector 更新 | 28/28 测试通过 |
| #3 领域 provider 路由 | Planner `domain` 字段 + 静态权重矩阵 + binary gate | 16/16 测试 + 4 领域 E2E |
| #4 日志遗留 | 删除 MIN_LOG_LEVEL/shouldLog + env fallback | 7/7 测试通过 |
| #5 生命周期追踪 | `runWithLogContext({ paperId })` ALS 传播 | 3/3 测试 + E2E 日志确认 |

**附带修复**：CLI `--help` 支持 per-command help + `BOOL_FLAGS` 补全。

## 变更文件清单

### 新建
| 文件 | 功能 |
|------|------|
| `src/Lib/DomainProviderMatrix.ts` | 领域权重矩阵 + filterProvidersByDomain |
| `src/Lib/HtmlContentExtractor.ts` | Defuddle + linkedom HTTP 提取（Layer 1+2） |
| `scripts/verify-selectors.ts` | 13 家出版商 selector 验证脚本 |
| `scripts/test-pipeline-fixes.ts` | pipeline 修复自动化测试 |

### 修改
| 文件 | 变更 |
|------|------|
| `src/Types/Query.ts` | +`queryDomainSchema` + `domain` 字段 |
| `src/Services/Query/PlannerPrompt.ts` | +domain 输出指令 + 示例 |
| `src/Services/Query/QueryPlanner.ts` | +domain 解析（lenient safeParse）+ 输出 |
| `src/Services/Library/Operations.ts` | +`filterProvidersByDomain` 集成 |
| `src/Providers/FullText/FullTextExtractor.ts` | 三层 fallback：HTTP Defuddle → Patchright 浏览器 |
| `src/Providers/FullText/HtmlExtractor.ts` | EXTRACT_FN 垃圾清理（Nature/BMC recommendations 等） |
| `src/Providers/FullText/Selectors/Wiley.ts` | +`.article__body`（原 selector 失效） |
| `src/Providers/FullText/Selectors/Frontiers.ts` | +`.ArticleContent`（V4 重构） |
| `src/Providers/FullText/Selectors/Ieee.ts` | +`.document-main-left-trail-content`（Angular SPA） |
| `src/Lib/Logger.ts` | 删除 MIN_LOG_LEVEL/shouldLog 遗留 + initLogger 读 env |
| `src/Lib/ProgressReporter.ts` | 删除 shouldLog 依赖，pino 直接路由 |
| `src/Services/Ingestion/AcquisitionPipeline.ts` | +`runWithLogContext({ paperId })` 包裹 |
| `src/CLI.ts` | +per-command `--help` + `BOOL_FLAGS` 补全 |
| `package.json` | +defuddle +linkedom |

## E2E 验证结果

### Domain 路由

| 查询 | 推断领域 | arXiv | PubMed | bioRxiv | Papers |
|------|---------|-------|--------|---------|--------|
| PROTAC degradation | biomedical | ✅ 排除 | ✅ 包含 | ✅ 包含 | 214 |
| transformer attention | cs_math | ✅ 包含 | ✅ 排除 | ✅ 排除 | 150 |
| CRISPR off-target | life_sciences | ✅ 排除 | ✅ 包含 | ✅ 包含 | 219 |
| gravitational wave LIGO | physics | ✅ 包含 | ✅ 排除 | ✅ 排除 | 158 |

### Defuddle HTML 提取

| 出版商 | Layer 1（selector） | Layer 2（generic） |
|--------|-------------------|--------------------|
| PMC | 4644 words, 19 sections | 4644 words, 19 sections |
| PLOS | 3808 words, 16 sections | 3809 words, 17 sections |
| Nature | 5775 words, 13 sections | 5775 words, 13 sections |

三家出版商零垃圾内容，heading 结构正确（Abstract | Introduction | Methods...）。

### paperId 追踪

PROTAC E2E 日志确认 `paperId` 贯穿 PdfSource → Download → BrowserDownload → OCR → Ingestion 全链路。

## 测试期间发现的遗留问题

以下问题在本次修复范围之外，但 E2E 测试暴露了它们：

### P1: Chunk 质量 — 参考文献/版权声明混入 evidence

**现象**：CRISPR 查询的 evidence 中出现 `"Rights and permissions: Article CAS Google Scholar"` 和 `"[^51]: Lei S, Yi W..."` 等参考文献条目。

**根因**：PDF OCR 路径提取的全文没有区分正文 vs References section vs 版权声明。OCR 后处理（`PostProcessor.ts` / `TextAssembler.ts`）把所有文本平等对待。

**影响**：reranker 给这些 chunks 打了中等分数（因为它们包含相关关键词），挤掉了真正的正文 evidence。

**建议修复方向**：
1. `MarkdownToRegions.ts` 识别 References section 标记，下游过滤或降权
2. 版权声明模式匹配（"Rights and permissions", "Springer Nature or its licensor"）加入 `ChunkFilter.ts`
3. HTML 提取路径（Defuddle）不受此影响——推动更多论文走 HTML 路径而非 PDF

### P2: arXiv API 搜索效果差

**现象**：CS/ML 查询 "transformer architecture attention mechanism" 在 arXiv API 返回 0 篇。arXiv browser search（Patchright）也只返回 5 篇。

**根因**：arXiv API 的全文搜索功能有限，通用词匹配效果差。`arxiv_browser` 依赖 Patchright 打开 arXiv 搜索页面，受 headless 浏览器反检测影响。

**影响**：CS/ML 查询只有 6 条 evidence（目标 10），主要来自 S2/OpenAlex/CrossRef。

**建议**：对 CS/ML 领域，S2 已经聚合了 arXiv 内容（225M papers），arXiv API 的边际价值有限。长期可以考虑直接用 S2 的 arXiv category 过滤代替 arXiv API。

### P3: 同一论文多条 evidence 占比过高

**现象**：LIGO 查询中 `Barish (2000)` 占了 2/10 evidence，CRISPR 的 `Yang et al. (2023)` 占了 2/10。

**根因**：检索后的 evidence 去重策略只去除完全重复的 chunk，不限制同一论文的 evidence 数量。

**建议**：在 evidence selection 阶段加 per-paper 上限（如每篇论文最多 2 条 evidence），优先展示多样化来源。
