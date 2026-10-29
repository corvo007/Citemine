# Pipeline Provenance Tracking — 实施 Handoff

> 日期：2026-04-26
> 状态：实施完成 + 数据采集完成，待执行决策
> 设计文档：`docs/plans/2026-04-25-pipeline-provenance-tracking.md`（含 §8 修订）

> 2026-10-29 更新：跨查询污染的专项隔离 / 自动清理 / 阈值方案按用户决定放弃，当前 DR 仍检索全库。`citedInAnswer` 的引用使用追踪已由 DR 最终证据审计覆盖：`Writer.ts` 的 `auditEvidenceCoverage` 统计实际被引论文、引用比例与未匹配标签，发送 `dr_evidence_audit` 供 CLI / 前端展示；旧 Online funnel 的同名逐论文字段未接线，不再作为独立待办。两项均已移出搁置清单，下文数据与建议保留为历史记录。

## 1. 完成内容

### 1.1 新增文件
- `src/Lib/Pipeline/PaperFunnel.ts` — PaperFunnel 类 + DeathStage/AcquisitionStatus 类型 + funnelKey/unionStrings 导出
- `src/Lib/ErrorClassifier.ts` — classifyError(err, response?) → ErrorCategory（12 分类）+ shortErrorDetail 截断
- `scripts/analyze-provenance.ts` — 3 张 markdown 表（provider 漏斗 / 失败分类 / 论文特征），支持 `--single` / `--all` / `--limit N`

### 1.2 修改文件（17 文件，~550 行净增）
| 文件 | 变更 |
|------|------|
| `Types/Retrieval.ts` | NormalizedPaper +3 optional 字段（sources / abstractFromProviders / fulltextUrlFromProviders）+ IngestionMetadata.sources |
| `DB/Schema.ts` + `DB/Seed.ts` | works.sources TEXT 列 + ALTER 兼容 |
| `Services/Online/SearchDispatch.ts` | annotateProvenance（集中初始化）+ dedup/deduplicateByDoi 改 Map + mergeProvenance（sources union）+ unionStrings 从 PaperFunnel 导入 |
| `Services/Library/Operations.ts` | searchOnly 接收 funnel + provenance:plan/dedup/filter/rank 4 个 event + rankPapers 加 onScored 回调 + summarizeProviderBatch / countByProvider / emitDedupEvent / emitFilterEvent / emitRankEvent 辅助 |
| `Services/Online/OnlineSearch.ts` | funnel 透传 + quota_skipped override + provenance:ingest event |
| `Services/Ingestion/AcquisitionPipeline.ts` | funnel.bindWorkId + recordAcquisition（4 处：db_skipped / fulltext success / cross_library success / download success/failed）+ 单调 workId 计数器 |
| `Services/Ingestion/IngestionPipeline.ts` | AcquisitionTraceEntry.category + funnel.recordIngestion / recordIngestDuplicate / recordIngestFailure |
| `Services/Ingestion/Steps/IngestStep.ts` | objectCount 字段 + sources passthrough |
| `Services/Ingestion/DownloadDispatch.ts` | error.category span attr via classifyError |
| `Services/Online/PdfSourceDispatch.ts` | error.category span attr via classifyError |
| `Services/Query/QueryExecutor.ts` | provenance:evidence event + provenance:funnel dump（finalize + full entries） |
| `Services/Query/EvidenceBuilder.ts` | DocMeta.sources（works.sources SELECT + JSON.parse） |
| `Lib/Pipeline/PipelineContext.ts` | PipelineContext.funnel?: PaperFunnel，isTracingEnabled() 同步门控 |

### 1.3 设计修订（vs 原 §4 spec）
完整记录在 plan doc §8。关键差异：
- Death state 从 6 → 9 个（+early_termination / db_dedup_skip / ingest_failed）
- AcquisitionStatus 从 3 → 4 个（+quota_skipped）
- Funnel key = doi || titleFingerprint（不只 DOI）
- Provider list 动态（不硬编码 7）
- byProviderMultiCount 字段名（多源论文每个 provider 各计 1）
- per-provider 元数据来源：abstractFromProviders / fulltextUrlFromProviders
- qualityDataMissing 区分"无数据"vs"低分"
- publisherDomain 用 DOI prefix 查出版商（非 doi.org）

### 1.4 代码审查结果
4 个 reviewer agent 共发现 12 个问题，全部修复：
1. filteredKeys key 不匹配 funnelKey → 统一用 funnelKey()
2. agg.absent 变量名反了 → 改为 withAbstract
3. workId pMap 碰撞 → 加单调计数器
4. upsertFromPaper 赋值非 union → 改 unionStrings
5. unionStrings 两处重复 → 从 PaperFunnel 导出
6. quota_skipped 声明无调用 → 加 overrideAcquisitionByWorkId + OnlineSearch 接入
7. emitDedupEvent 冗余 upsertBatch → 删除
8. analyze script TODO 注释 → 删除
9. `as PaperFunnelEntry[]` cast → defensive filter
10. duplicate path 误标 ingest_failed → 加 recordIngestDuplicate
11. upsertFromPaper 不刷新 metadata → 高 citationCount paper 刷新
12. seedDois 字段名含义不准 → 改 seedPaperIds
13. provenance:filter 缺 per-reason 细分 → 加 filteredOutByYear/Quality/Other
14. funnel acquisitionErrorCategory 粗粒度 → 取最后失败 provider 的分类

## 2. 数据采集结果

### 2.1 采集规模
- 66 次 Online 查询（含历史），其中 52 次有 trace 文件
- 24 次有 provenance:funnel 事件（新实现后跑的）
- 3994 篇论文进入 funnel
- 覆盖领域：药学、医学、CS、物理、化学、材料、心理学、社科、AI

### 2.2 性能基线（66 次 Online 查询）

```
                     min    p25    p50    p75    p90    p95    max    avg
Total              45.2s  76.7s  97.3s 130.8s 211.3s 263.1s 313.1s 116.9s  SLO: 60s
online_search      24.8s  61.4s  83.9s 111.0s 167.6s 198.7s 262.4s  94.0s
```

**SLO 60s 达标率 ~5%**。p50 = 97s，差 1.6x。

### 2.3 时间构成（avg 108s）

```
acquisition+ingest  31.3%  34.0s  ← 最大，p50=28.6s p95=84.4s
planning            23.5%  25.4s  ← 含旧数据慢模型；新查询稳定 4.5s
enrich (S2+JQ)      11.9%  12.9s  ← p50=9.3s p95=31.4s，隐藏瓶颈
search providers    11.9%  12.9s  ← 并行，wall time 受最慢 provider 限制
reranker_scoring     7.1%   7.7s
other/overhead      11.2%  12.2s
retrieval            1.7%   1.8s
chunk reranking      1.5%   1.6s
```

### 2.4 Provider 价值排名（24 次 provenance 数据）

| Provider | 返回 | Evidence | Survival% | Avg 耗时 | 判定 |
|----------|------|----------|-----------|---------|------|
| semantic_scholar | 645 | 30 | **4.7%** | 23s | 最高效，保留 |
| openalex | 959 | 35 | 3.6% | 47s | 稳定第二，保留 |
| arxiv | 345 | 12 | 3.5% | 16s | CS/物理有价值，保留 |
| core | 37 | 1 | 2.7% | 15s | 样本太小，观察 |
| crossref | 960 | 23 | 2.4% | 60s | 绝对量大，保留 |
| pubmed | 618 | 5 | 0.8% | 38s | 量大但命中低，保留（最新文献来源） |
| s2_recommendations | 459 | **1** | **0.2%** | **81s** | **纯浪费，建议禁用** |
| biorxiv | 209 | **0** | **0.0%** | 25s | 药学不相关，考虑降优先级 |

### 2.5 Provider 元数据覆盖（Table 3 数据）

| Provider | %有Abstract | %有Quartile | Avg引用数 | Avg年份 |
|----------|------------|-------------|----------|--------|
| pubmed | 92.2% | 3.1% | 3 | 2025 |
| openalex | 80.1% | 53.7% | 1612 | 2019 |
| semantic_scholar | 78.8% | 44.2% | 413 | 2020 |
| s2_recommendations | 93.2% | 25.7% | 0 | 2026 |
| arxiv | 100% | 8.7% | 2 | 2021 |
| crossref | **37.4%** | 25.3% | 24 | 2021 |
| biorxiv | 100% | 0% | 0 | 2024 |

### 2.6 Acquisition 失败分布（Table 2 数据）

| Publisher | 失败次数 |
|-----------|---------|
| doi.org（DOI prefix 未识别） | 58 |
| elsevier | 27 |
| mdpi | 7 |
| wiley | 5 |
| ieee | 4 |
| oup | 4 |

### 2.7 引用质量评估（10 领域 × 人工 review）

| 领域 | 评分 | 主要问题 |
|------|------|---------|
| Physics | ✅✅ 很好 | 经典论文全命中，arXiv 全文 100% |
| MatSci | ✅✅ 很好 | 顶刊 5/5，0 偏题 |
| Medical | ✅ 好 | 综述+研究互补 |
| Pharma BBB | ✅ 好 | 覆盖面广 |
| AI RLHF | ✅ 好 | 奠基论文命中 |
| Psych CBT | ✅ 好 | RCT+综述搭配好 |
| Gastro IBD | ⚠️ 中等 | cross-contamination（metformin 论文混入）|
| Biotech CRISPR | ⚠️ 中等 | reranker 无法区分 base editing vs genome editing |
| CS Transformer | ⚠️ 偏弱 | landmark 缺失，低质量期刊混入 |
| SocSci | ⚠️ 偏弱 | 不相关论文 rr=0.999，crossref 唯一来源 |

**系统性问题**：
1. Cross-contamination：同 library 下旧查询入库的论文被新查询 retrieval 召回
2. Reranker 精度：Qwen3-Reranker-8B 无法区分细粒度语义（base editing vs genome editing）
3. 同一论文多 chunk 重复出现（ann + fts 两路命中）

## 3. 基于数据的决策建议

### 3.1 可立即执行（数据充分）

| 决策 | 数据支撑 | 预期收益 | 实施复杂度 |
|------|---------|---------|-----------|
| **禁用 s2_recommendations** | 0.2% survival, 81s 总耗时, 459 篇仅 1 进 evidence | -0~5s wall（并行，但减少 5 篇 acquisition）| ~5 行（config 改默认值）|
| **S2 enrich 跳过已有 abstract** | pubmed 92%, openalex 80% 已有 → enrich p50=9.3s 可砍 50-80% | **-5~15s**（最大杠杆） | ~20 行（filter needEnrich by sources） |
| **Acquisition timeout 收紧** | per-paper p95=28.7s max=34.2s，长尾严重 | -5~20s（截断 p95 长尾） | ~5 行 |

### 3.2 需要更多数据

| 决策 | 缺什么 | 怎么补 |
|------|--------|--------|
| biorxiv 是否降级/禁用 | 只跑了药学为主的查询，生物领域可能有价值 | 跑 20 次纯生物学查询 |
| fulltext 并发槽调优 | 当前 error.category 全标 all_providers_failed（coarse），需要 per-step 分类 | 新 trace 已有 per-span error.category，再跑 10 次分析 |
| crossref abstract 缺失是否值得额外 enrich | 37.4% 覆盖率，但 crossref 论文排名好（title-only 就能进 topN） | 对比 crossref 论文有/无 abstract 时的 rerank score 差异 |

## 4. 优化路线建议（按 ROI 排序）

| 优先级 | 项目 | 当前耗时 | 预期节省 | 累计 p50 |
|--------|------|---------|---------|---------|
| **P0** | planning 已优化（Step-2-Mini） | 旧 25s → 新 4.5s | -20s | 77s |
| **P1** | 禁用 s2_rec + enrich 跳过 | enrich 12.9s + acq 5 篇 | -10~15s | **62~67s** |
| **P2** | Acquisition timeout 15s/paper | acq p95 84s | -10~20s | **50~57s** |
| **P3** | Embedding 并发提升 | embed_flush 3s/batch | 减少背压等待 | ~50s |

P0 已完成。P1+P2 叠加预期 p50 从 97s → **50~67s**，接近 SLO 60s。

## 5. 遗留项

- `rerank_below_threshold` death state 声明但未接入（需 chunk-level retrieval tracking）
- `recalledChunkCount` 字段始终为 null（Local mode chunk retrieval 不在 funnel scope）
- `citedInAnswer` (A5) 已由 DR 最终证据审计覆盖，已结案（2026-10-29 核对；旧 Online funnel 字段不再单独接线）
- Acquisition error.category 在 funnel 层仍偏粗（`all_providers_failed`），per-span 级别已细化（paywall/timeout/404）
- `doi.org` 58 次失败 = DOI prefix 不在 `doi-prefixes.json` 里的论文，需要扩充 prefix 表覆盖
