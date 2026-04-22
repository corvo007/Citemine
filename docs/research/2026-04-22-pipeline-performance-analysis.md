# Pipeline Performance Analysis Report

> Date: 2026-04-22
> Tool: Pipeline Tracing (`--trace` flag)
> Environment: Windows 11, Node.js 22, vLLM Embedding :8080, Reranker :8081 (intermittent), SiliconFlow LLM
> Sample: 5 queries (1 local, 2 online, 2 hybrid), 40 papers attempted

## 1. Test Matrix

| # | Query | Mode | Duration | Evidence | Bottleneck |
|---|-------|------|----------|----------|------------|
| Q1 | PROTAC degrader selectivity | local | 68s | 10 | reranking 72.2% (reranker timeout) |
| Q2 | PROTAC degrader selectivity | online | 214s | 6 | online_search 92.7% |
| Q3 | PD-L1 checkpoint inhibitor resistance | online | 268s | 4 | planning 60.8% (LLM anomaly 163s) |
| Q4 | lipid nanoparticle mRNA vaccine delivery | hybrid | 231s | 10 | online_search 80.2% |
| Q5 | apoferritin drug delivery | hybrid | 196s | 10 | online_search 92.4% |

## 2. Critical Path Analysis

**每次查询的总时间由一篇论文决定。** 这篇"关键路径论文"走完最慢的 acquisition→ingestion 路径后，整个查询才能结束。

| Query | Critical Paper | Ends at | Last Span | % of online_search |
|-------|---------------|---------|-----------|-------------------|
| Q2 | Chemical epigenetics... | 193s | embed_enqueue | 97% |
| Q3 | Hepatoma-intrinsic CCRK... | 263s | download (FAIL) | 263% |
| Q4 | Lipid nanoparticle and polyplex... | 226s | embed_enqueue | 122% |
| Q5 | Apoferritin as an ubiquitous... | 194s | download (FAIL) | 107% |

**Q3 异常**：关键路径论文在 download 阶段失败（263%），但因为 planning 本身就花了 163s（LLM API 延迟异常），所以 online_search 100s 实际不是主要瓶颈。

**"慢上加慢"模式**（Q2 关键路径详解）：
```
sem_wait:fulltext  4.3s   → fulltext 26.4s (FAIL)
                           → download 39.6s (OK)
                           → OCR 94.8s
                           → embed_enqueue 0s
────────────────────────────────────────
total ~165s  ← 这一篇论文决定了 214s 查询中 193s 的关键路径
```

## 3. Time to First Evidence

首条可用证据的延迟决定了用户体验——用户等多久才能看到第一条结果。

| Query | First Evidence | Total | % 经过 | Paper |
|-------|---------------|-------|--------|-------|
| Q2 | 44.4s | 214s | 21% | Lysosome-targeting chimaeras... |
| Q3 | 186.3s | 269s | **69%** | Tumour-intrinsic resistance... |
| Q4 | 74.3s | 231s | 32% | Engineering precision nanoparticles... |
| Q5 | 79.1s | 196s | 40% | Superparamagnetic iron oxide... |

**SLO 对比**：设计目标首条证据 <5s，实测 44-186s（**9-37x 超标**）。Q3 尤其糟糕——查询进行了 69% 才出现第一条证据。

**根因**：搜索 → 排名 → acquisition 是串行的。在任何论文完成 ingestion 之前，用户什么都看不到。渐进式展示（先返回已有本地证据，后台继续 acquisition）可以将首条证据延迟降至 <5s。

## 4. Paper Outcome Funnel

| Query | Candidates | Fulltext OK | Download OK | Ingested | Fallback | Yield |
|-------|-----------|-------------|-------------|----------|----------|-------|
| Q2 | 10 | 4 | 1 | 5 | 5 | 50% |
| Q3 | 10 | 5 | 1 | 5 | 5 | 50% |（含 1 篇 OCR）|
| Q4 | 10 | 4 | 1 | 5 | 5 | 50% |
| Q5 | 10 | 3 | 0 | 3 | 7 | **30%** |
| **总计** | **40** | **16** | **3** | **18** | **22** | **45%** |

**每 10 篇候选论文，平均只有 4.5 篇成功入库。** 其余成为 metadata fallback（只有标题/摘要，无全文段落级检索）。

漏斗损耗分布：
- fulltext 失败：24/40 = **60%**
- download 失败：21/24 = **88%**（fulltext 失败后进入 download 的论文中）
- 最终入库：18/40 = 45%

## 5. Provider Analysis

### 5.1 Fulltext Provider

| 指标 | 值 |
|------|-----|
| 总尝试 | 40 |
| 成功率 | 40% (16/40) |
| 成功平均耗时 | 17.4s |
| 失败平均耗时 | 8.4s |

**失败耗时分布**（n=24）：

| <3s | 3-10s | 10-30s | >30s |
|-----|-------|--------|------|
| 7 | 11 | 6 | 0 |

**成功耗时分布**（n=16）：

| <3s | 3-10s | 10-30s | >30s |
|-----|-------|--------|------|
| 0 | 6 | 6 | 4 |

**观察**：
- 失败通常在 <3s 就能判定（publisher 不支持，快速 404/403）
- 但有 11 次失败耗时 3-10s（超时等待）
- 成功从不 <3s（HTML 提取本身就需要时间）
- **优化机会**：对 <3s 快速失败的 publisher 建立 deny list，跳过 fulltext 直接进 download

### 5.2 Download Provider

| 指标 | 值 |
|------|-----|
| 总尝试 | 24（fulltext 失败后触发） |
| 成功率 | **12.5%** (3/24) |
| 成功平均耗时 | 62s |
| 失败平均耗时 | 49s |
| 失败最慢 | 139s |
| **时间浪费率** | **85%**（1031s / 1219s） |

**85% 的 download 时间花在注定失败的尝试上。** 21 次失败累计浪费 1031 秒（17 分钟）。

### 5.3 Search Providers

| Provider | N | Avg Latency | Avg Results | Efficiency (results/s) |
|----------|---|-------------|-------------|----------------------|
| semantic_scholar | 4 | 1.8s | 34 | **19.0/s** |
| openalex | 4 | 2.3s | 40 | 17.5/s |
| pubmed | 4 | 2.4s | 40 | 16.5/s |
| biorxiv | 4 | 1.9s | 18 | 9.9/s |
| core | 4 | 3.4s | 39 | 11.4/s |
| crossref | 4 | 4.8s | 40 | 8.4/s |
| s2_browser | 3 | 5.9s | 10 | **1.7/s** |
| s2_recommendations | 4 | 6.9s | 17 | 2.5/s |

**Semantic Scholar 效率最高**（19 results/s），crossref 最慢但结果最多（40/次，稳定）。s2_browser 效率极低（1.7/s）——需要启动浏览器，结果只有 10 篇，ROI 最差。

搜索阶段总耗时 6-8s（并行），不是瓶颈。

## 6. Semaphore Queue Analysis

### 6.1 Fulltext Semaphore

| 指标 | 值 |
|------|-----|
| 等待次数 | 28 |
| p50 | 4.9s |
| p90 | 19.5s |
| max | 26.9s |
| 累计等待 | **215s** |
| 平均等待 | 7.7s |

### 6.2 Download Semaphore

| 指标 | 值 |
|------|-----|
| 等待次数 | 11 |
| p50 | 8.9s |
| p90 | 21.0s |
| max | **65.6s** |
| 累计等待 | **155s** |
| 平均等待 | 14.1s |

**信号量等待累计 370s（6 分钟）**，跨 4 次 online/hybrid 查询。初始并发度 2-3 对 10 篇论文太保守。后入队的论文不仅要等前面的完成，还要等前面失败的超时——失败论文的超时等待被信号量放大到队列中的所有后续论文。

### 6.3 Perfetto 可视化证据

从 Perfetto 瀑布图直接观察（Q2 PROTAC online）：
- tid=1-3 没有 sem_wait（先到先得）
- tid=4-10 的 sem_wait:fulltext 长度递增（4→5→6→8→10→12→16→27s）
- 单篇论文 sem_wait 时间最高占其 acquisition 总时间的 **80%**

## 7. Ingestion Path Analysis

### 7.1 Fulltext vs PDF+OCR

| 路径 | 论文数 | 平均耗时/篇 | 包含 |
|------|--------|------------|------|
| Fulltext (convert) | 15 | 16.7s | hash <1ms + convert <1ms + projection <1ms + sqlite ~100ms + embed_enqueue |
| PDF+OCR | 3 | 49.4s | hash <1ms + OCR 16-95s + projection <1ms + sqlite ~100ms + embed_enqueue |
| **速度差** | | **3x** | |

注意：16.7s 的 fulltext 平均耗时大部分是 embed_enqueue 背压（参见 §8），实际 convert+projection+sqlite <0.5s。PDF 的 49.4s 包含 OCR（主导）。

如果去掉 embed_enqueue，fulltext 路径 <1s，PDF 路径 15-95s。真实速度差 **>100x**。

### 7.2 OCR Detail

| Query | Paper | OCR Duration | 说明 |
|-------|-------|-------------|------|
| Q2 | Chemical epigenetics... | **94.8s** | 关键路径论文 |
| Q3 | Antitumor Activity of Pembrolizumab... | 37.3s | |
| Q4 | Lipid nanoparticle and polyplex... | 15.9s | |

OCR 耗时波动大（16-95s），取决于 PDF 页数和 OCR 服务负载。当前 OCR 并发度 = 1（由 ocrSem 控制），stall detector 可以动态扩展但阈值保守。

## 8. Embedding Backpressure

| Query | embed_enqueue 总耗时 | 最大单次 | embed_flush batches |
|-------|---------------------|---------|-------------------|
| Q2 | 15s | 15s | 0 |
| Q3 | 97s | 31s | 0 |
| Q4 | 123s | **47s** | 0 |
| Q5 | 14s | 8s | 0 |

**embed_flush = 0 batches** 说明 embed flusher 在 streaming path（OnlineSearch）中没有被 trace 到——因为 `runEmbedFlusher` 在 `OnlineSearch.ts` 中创建时没传 tracer（只有 `IngestionPipeline.ts` batch path 传了）。这是一个 tracing 覆盖缺口。

embed_enqueue 背压说明 embedding API 的吞吐跟不上 ingestion 速度。当多篇论文同时完成 fulltext 入库，它们的 pendingEmbeddings 同时进入 BoundedQueue，队列满后 pushBatch 阻塞。Q4 中一篇论文等了 47s 才能 push 完。

## 9. Trace Events Analysis

| Event | Count | 说明 |
|-------|-------|------|
| `paper_fallback_metadata` | 21 | 论文获取全失败，降级为 metadata-only |
| `stall_detected` | 18 | Download stall detector 触发，扩展并发度 |
| `reranker_degradation` | 1 | Reranker 不可用，降级为 RRF-only |
| `search_deadline` | 1 | Search deadline 触发（provider 超时） |

**stall_detected 18 次**：download 阶段频繁触发 stall detector（每 5s 检查一次，超过 15s 无进展就扩展并发度）。这说明 download 经常卡住——大量请求在等待超时，没有实际进展。

**paper_fallback_metadata 21 次**：40 篇论文中有 21 篇（53%）完全失败，只能用 metadata 参与回答。这些论文的标题和摘要仍然有价值（keyword matching），但无法提供段落级证据。

## 10. Key Findings Summary

### 10.1 时间归因（Online/Hybrid 查询平均）

| 阶段 | 平均耗时 | 占比 | 可优化性 |
|------|---------|------|---------|
| Planning (LLM) | 10-42s | 5-18% | 中（换更快 LLM / 缓存 plan） |
| Search Providers | 6-8s | 3-4% | 低（已并行，够快） |
| Enrich + Rank | 5-9s | 2-4% | 低 |
| **Sem Wait (排队)** | **~90s** | **~40%** | **高（提升并发度）** |
| **Fulltext Failures** | **~50s** | **~22%** | **高（publisher deny list）** |
| **Download Failures** | **~60s** | **~27%** | **高（快速失败 / 跳过）** |
| OCR | 15-95s | 7-42% | 中（提升并发 / 更快 OCR） |
| Embed Enqueue | 15-123s | 7-53% | 中（提升 embedding 吞吐） |
| Retrieval + Reranking | 2-5s | 1-2% | 低 |

### 10.2 SLO 差距

| 指标 | SLO | 实测 Median | 实测 p95 | 超标倍数 |
|------|-----|-----------|---------|---------|
| Online 总时间 | ≤60s | ~220s | ~268s | **3.7-4.5x** |
| 首条证据 | <5s | ~62s | ~186s | **12-37x** |
| Local 总时间 | ≤30s | ~68s | — | 2.3x（reranker 故障） |

### 10.3 优化建议（按 ROI 排序）

| # | 优化 | 预期收益 | 复杂度 | 说明 |
|---|------|---------|--------|------|
| 1 | **提升 fulltext 并发度** (2→6) | sem_wait 从 90s → ~20s | **低** | 改 `initialConcurrency` 配置 |
| 2 | **Download 快速失败 / timeout 缩短** | 减少 60s 无效等待 | 低 | download timeout 从 ~60s 降到 15s |
| 3 | **Publisher deny list** | 跳过已知不支持 fulltext 的 publisher | 中 | 维护 deny list，fulltext 快速跳过 |
| 4 | **渐进式展示** | 首条证据 <5s | **高** | 先返回本地已有证据，后台继续 acquisition |
| 5 | **OCR 并发度提升** | PDF 路径减少 30-50% | 低 | stall detector 阈值调低 |
| 6 | **Embed batch 提前 flush** | 减少 embed_enqueue 背压 | 低 | 调 EMBED_FLUSH_SIZE 或提升 embedding API 并发 |
| 7 | **S2 snippet fast path** | Online ≤10s 预览结果 | 中 | 用 S2 snippet 替代全文获取，快速返回 |
| 8 | **去除 s2_browser provider** | 减少 ~6s 搜索时间 | 低 | 效率 1.7/s，ROI 最差 |

## 11. Per-Provider Deep Dive (Q6, with sub-span tracing)

> Q6: "PROTAC degrader selectivity mechanisms", online, 276s, 11 evidence.
> This query was run after adding per-provider sub-spans to FullText, Download, PdfSource, and OCR dispatchers.

### 11.1 Sub-Provider Success Rates

| Provider | Total | OK | Fail | Rate | Avg OK | Avg Fail | 说明 |
|----------|-------|----|------|------|--------|----------|------|
| `ft:api:springer_api` | 2 | 2 | 0 | **100%** | 1.0s | - | Springer/Nature API，稳定 |
| `ft:html:http` | 3 | 1 | 2 | 33% | 2.6s | 0.8s | HTTP+Defuddle，失败快 |
| `ft:html:browser` | 2 | 2 | 0 | **100%** | 11.5s | - | Patchright 浏览器，慢但稳 |
| `ft:pmc_fallback` | 1 | 1 | 0 | 100% | 8.7s | - | PMC HTML fallback |
| `resolve:scihub` | 4 | 0 | 4 | **0%** | - | 4.0s | SciHub 全部 403 |
| `resolve:unpaywall` | 4 | 3 | 1 | 75% | 0.4s | 0.7s | Unpaywall OA 定位 |
| `resolve:wiley_tdm` | 1 | 0 | 1 | 0% | - | 1.5s | Wiley TDM 无结果 |
| `dl:fetch` | 8 | 3 | 5 | 38% | 2.9s | 7.5s | HTTP 直接下载 |
| `dl:browser` | 5 | 2 | 3 | 40% | 11.2s | **61.8s** | 浏览器下载，失败极慢 |
| `ocr:mineru` | 2 | 1 | 1 | 50% | 139.4s | **185.4s** | MinerU OCR，超时严重 |
| `ocr:local_docling` | 1 | 1 | 0 | 100% | 6.9s | - | DocLayout-YOLO fallback |

### 11.2 关键发现

**SciHub 是无效 provider**：4 次尝试全部 403 Forbidden，每次浪费 4s（含重试）。应该在当前网络环境下禁用。

**dl:browser 失败代价极高**：每次失败平均 61.8s（等浏览器导航超时）。3 次失败合计浪费 185s。相比之下 dl:fetch 失败只要 7.5s。

**OCR:mineru 超时是关键路径杀手**：一篇论文（"Exploration of Hydrazide-Based HDAC8 PROTACs"）mineru 超时 185s → local_docling fallback 6.9s 成功。OCR fallback 有效，但 mineru 180s timeout 太长，建议缩短到 60s。

**ft:html:http 快速失败是好的**：失败只要 0.8s，成功 2.6s。这些快速失败的 publisher domain 可以直接作为 deny list 数据源。

**Unpaywall 是最高效的 resolve provider**：75% 成功率，成功仅 0.4s。

### 11.3 Per-Paper Journey（典型路径对比）

**快路径 — Springer API 直接成功（7s acquisition + 42s ingestion）：**
```
dedup_check(0s) → fulltext(7.1s OK)
  └ ft:api:springer_api(1.3s OK)   ← API 直接拿到全文
  └ ft:html:http(2.6s OK)          ← HTML 也成功了（但 API 先到）
→ hash(0s) → convert(0s) → projection(0s) → sqlite(0.1s) → embed_enqueue(41.5s)
```

**慢路径 — fulltext 失败 → download 全失败 → metadata fallback（324s 全浪费）：**
```
dedup_check(0s) → fulltext(0.7s FAIL)
→ download(161.5s FAIL)
  └ dl:fetch(0.5s FAIL) [403]       ← 直接 URL 被拒
  └ dl:browser(62.6s FAIL)          ← 浏览器等超时
  └ resolve:scihub(3.3s FAIL) [403] ← SciHub 被拒
  └ resolve:unpaywall(0.2s OK)      ← Unpaywall 找到 DOI URL
  └ dl:fetch(34.1s FAIL) [403]      ← 新 URL 也被拒
  └ dl:browser(60.7s FAIL)          ← 浏览器再次超时
→ FALLBACK（论文丢失，324s 全部浪费）
```

**OCR fallback 路径 — mineru 超时 → local_docling 救场（385s ingestion）：**
```
dedup_check(0s) → fulltext(2.2s FAIL)
→ sem_wait:download(13s) → download(16.5s OK) [dl:fetch 成功]
→ hash(0s) → ocr(192s)
  └ ocr:mineru(185.4s FAIL) [timeout]  ← MinerU 超时
  └ ocr:local_docling(6.9s OK)         ← DocLayout-YOLO 救场
→ projection(0s) → sqlite(0s) → embed_enqueue(0s)
```

### 11.4 Embedding Throughput (now visible)

Q6 首次观察到 streaming path 的 embed_flush span（之前因代码 gap 缺失）：

| 指标 | 值 |
|------|-----|
| Batch count | 22 |
| Total duration | 72s |
| First batch | 15.8s（冷启动，模型加载） |
| Steady state | 1.9-3.4s/batch |
| Last batches | 11.9s + 4.4s（尾部 batch 较大） |
| EMBED_FLUSH_SIZE | 64 vectors/batch |
| Throughput | ~15.6 vectors/s (steady state) |

### 11.5 Publisher Domain 失败模式

从 Q6 的 per-provider span 可以推断出 publisher 域名与获取策略的对应：

| Publisher | Fulltext | Download | 说明 |
|-----------|----------|----------|------|
| nature.com (Springer/Nature) | ft:api:springer_api ✅ | — | API key 可用，100% 成功 |
| mdpi.com | ft:html:http ✗ → ft:pmc_fallback ✅ | — | HTTP 失败但 PMC 有全文 |
| ashpublications.org | ✗ | dl:fetch 403 + dl:browser ✗ | 完全被拒，paywall |
| dundee.ac.uk | ✗ | dl:fetch 403 + dl:browser ✗ | 机构仓库拒绝 |
| chemrxiv.org | ✗ | dl:fetch 403 + dl:browser ✅ | 浏览器能下载（JS 渲染） |
| Elsevier/Wiley | ✗ | resolve:scihub 403 | SciHub 被封，需要 API key |

## 12. Optimization Impact Estimation

基于 Q6 trace 数据，估算各优化措施的影响：

| 优化 | 当前耗时 | 优化后预估 | 节省 | 原理 |
|------|---------|-----------|------|------|
| 禁用 SciHub（当前 100% 失败） | 4×4s = 16s | 0s | 16s | 跳过无效 provider |
| dl:browser timeout 60s → 20s | 3×62s = 186s | 3×20s = 60s | **126s** | 快速失败 |
| ocr:mineru timeout 180s → 60s | 1×185s = 185s | 1×60s = 60s | **125s** | 快速 fallback 到 docling |
| fulltext 并发 3→6 | sem_wait 累计 19s | ~5s | 14s | 减少排队 |
| **组合** | 276s 总查询时间 | **~100-120s** | **~150s** | |

**组合优化预计可将 Online 查询从 276s 降至 ~120s**，接近 60s SLO 目标。

## 13. Raw Data

Trace files: `data/traces/`

| Query ID | Mode | Duration | File Size | Sub-provider spans |
|----------|------|----------|-----------|-------------------|
| q-1776863335185-thy25f | local | 68s | 4KB | No |
| q-1776863493389-0e5xrt | online | 214s | 27KB | No |
| q-1776863993694-yxgm1r | hybrid | 196s | 27KB | No |
| q-1776864448016-rg3fcf | online | 268s | 26KB | No |
| q-1776864556449-4onfue | hybrid | 231s | 29KB | No |
| q-1776871119016-e2b3f9 | online | 276s | — | **Yes** (per-provider) |

可拖入 [ui.perfetto.dev](https://ui.perfetto.dev) 查看瀑布图。
