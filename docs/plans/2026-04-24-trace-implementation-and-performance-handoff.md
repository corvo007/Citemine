# Trace Observability 实施 + 性能测试 Handoff

> 日期：2026-04-24
> 状态：实施完成 + 性能基线建立
> 关联：`docs/plans/2026-04-23-trace-observability-redesign.md`（设计文档）

## 1. 实施总结

### 16 commits，35 文件，+1229/-287 行

一个 session 完成设计文档的全部 4 Phase + 5 reviewer 审查修复 + 3 个额外 bug fix。

**Phase 1（分析层）**：删 6 个纯内存 span、M3 tid 分配、M5 并行 overlap（sweep-line）、M6 wait_for_early_ann、M7 mode 字段。

**Phase 2（非 AI 属性）**：M4 search provider 实际请求时间、M13 DR tid、M14 reranker model、sqlite chunk attrs、OCR output_chars/error.type、acquisition providers_attempted/http.status_code/body_size、semaphore_wait_ms、download error.type、resolve resolved_url、embed model/batch_size。

**Phase 3（LLM stream 层）**：onUsage callback（OpenAI/Anthropic/Gemini）、planning/answering span tokens+TTFT、DR cache tokens (M11)、compaction model+tokens。

**Phase 4（Reindex）**：Tracer 从零搭建、re_embed + hnsw_rebuild spans。

**M9**：Embedding/Reranker usage capture（含 vLLM 端点实际读取 usage）。

### Review 过程（5 reviewer）

3 个 feature-dev:code-reviewer + 1 个 superpowers:code-reviewer + 1 个自查，并行执行。

**发现并修复的问题**：

| 问题 | 严重度 | 修复 |
|------|--------|------|
| early_ann span 泄漏（planning 抛异常时） | Critical | 声明提到 try 外，catch 里 end() |
| re_embed span 泄漏（consecutive failure return） | Critical | try/finally 包裹 backfill 循环 |
| QueryExecutor getSpans() 直接 mutate attrs | Important | 改用 startSpan + SpanHandle.setAttr() |
| Anthropic `as unknown as` 双重转换 | Important | 用 SDK 类型化 event.usage + 提取 emitStreamUsage |
| computeStageBreakdown overlap `<` 边界 | Important | 改为 `<=`（零时长 span 边界） |
| vLLM embedding/reranker 静默忽略 onUsage | Important | 实际读取 response 里的 usage 字段 |
| VLLMScore.withRetry 缺 shouldRetry | Medium | 补 AbortError 排除（pre-existing） |

### 测试发现的额外 bug

| 问题 | 发现方式 | 修复 |
|------|---------|------|
| mode 检测误判（online 显示为 hybrid） | 跑 `-m online` 查询发现 | planning span 在所有模式存在，改用 pipeline_mode 事件 |
| reranker 全低于阈值时保留 top-1 | 跑 quantum computing 查询发现 | 移除 fallback，走 no-evidence 路径 |
| acquisition successCount 虚增 | trace 分析发现 10/10 不合理 | 只统计 download/fulltext/cross_library 的 success=true |

## 2. 性能基线（10 次 Online 查询）

### 2.1 总览

| 指标 | 值 | SLO |
|------|---|-----|
| 总耗时 p50 | **88.7s** | ≤ 60s ❌（禁用 browser 后 45.2s ✅） |
| Planning p50 | 4.7s（step-2-mini） | — |
| Online search p50 | 82.8s | 瓶颈 |
| 论文获取成功率 | 61/100 = 61% | — |
| 证据数 p50 | 8 条 | — |

### 2.2 Search Providers

| Provider | 调用 | 平均耗时 | 平均结果 | 评价 |
|----------|------|---------|---------|------|
| semantic_scholar | 10 | 1.3s | 38 | 最快 |
| openalex | 10 | 1.9s | 40 | 稳定 |
| biorxiv | 10 | 2.1s | 30 | 稳定 |
| pubmed | 10 | 2.5s | 49 | 结果最多 |
| crossref | 10 | 2.8s | 40 | 稳定 |
| core | 9 | 3.6s | 36 | 稍慢 |
| **s2_recommendations** | 10 | **10.7s** | 17 | **ROI 低，107s 总浪费** |

### 2.3 Acquisition Providers

| Provider | 调用 | 成功率 | 平均耗时 | 评价 |
|----------|------|--------|---------|------|
| ft:api:springer_api | 20 | **100%** | 1.0s | 最佳 |
| cross_library | 4 | **100%** | 0.0s | 免费复用 |
| dl:fetch | 60 | 43% | 1.6s | 主力 |
| ft:html:http | 29 | 37% | 1.0s | HTML 抓取 |
| resolve:unpaywall | 38 | 36% | 0.5s | OA 解析 |
| resolve:scihub | 58 | 34% | 0.9s | 镜像 |
| ft:pmc | 28 | 28% | 3.7s | PMC 全文 |
| resolve:wiley_tdm | 24 | **0%** | 1.0s | 非 Wiley DOI 全失败 |
| dl:browser | 58 | **18%** | **23.0s** | 已禁用 |
| ft:html:browser | 15 | **0%** | **16.7s** | 已禁用 |

### 2.4 Ingestion

| 阶段 | 调用 | 平均耗时 | 说明 |
|------|------|---------|------|
| embed_api | 153 | 3.1s | 55ms/text，batch avg=55 |
| ocr:local_docling | 18 | 4.0s | 28K chars/s |
| lance_write | 153 | 0.1s | 向量写入 |
| sqlite | 46 | 0.1s | 元数据写入 |

### 2.5 信号量等待

| 信号量 | 调用 | p50 | p95 | max |
|--------|------|-----|-----|-----|
| sem_wait:fulltext | 69 | 3.8s | **16.2s** | 20.3s |
| sem_wait:download | 18 | 1.2s | 3.0s | 3.0s |

### 2.6 失败 DOI 出版商分布

| DOI Prefix | 失败数 | 出版商 |
|-----------|--------|--------|
| 10.1016 | 16 | Elsevier（需 insttoken） |
| 10.1101 | 6 | bioRxiv（不正常——应为 OA） |
| 10.1021 | 2 | ACS |
| 10.1200 | 2 | ASCO（会议摘要） |

## 3. 配置变更

### 3.1 OCR：race → fallback，local_docling 优先

**原配置**：race 模式，mineru + local_docling 并行竞速。local_docling 0.5-4s 先完成，mineru 19-34s 的请求浪费。

**新配置**：fallback 模式，local_docling 排第一，mineru 作为 fallback（当前 token 过期已 disable）。

**效果**：OCR 不再浪费在线 API 调用。local_docling 28K chars/s，p50=2.7s，完全够用。

### 3.2 Browser 全系禁用

| Provider | 类型 | 成功率 | 平均耗时 | 决策 |
|----------|------|--------|---------|------|
| dl:browser | PDF 下载 | 18% | 23.0s | **禁用** |
| ft:html:browser | 全文抓取 | 0% | 16.7s | **禁用** |
| s2_browser | S2 搜索 | — | 13.8s | **禁用** |
| arxiv_browser | arXiv 搜索 | — | — | **禁用** |

**禁用后效果**：Online 查询从 70.8s → 45.2s（-36%），首次达到 SLO 60s。原因不是获取了更多论文，而是**失败得更快了**——browser 每次失败 23s 占着并发槽，禁用后 fetch 2s fail-fast 释放槽位。

### 3.3 MinerU Token 过期问题

发现 MinerU API token 过期后触发 401 → 429 冷却（120s），即使 OCR settings 里 disable 了 MinerU，fulltext extraction 阶段可能仍在调用。一个组件的 401 触发全局冷却，阻断整个 online 管线。已记录到 CLAUDE.md 已知问题。

## 4. 讨论与决策记录

### 4.1 Tracing 是性能诊断，不是质量追踪

用户问"能否追踪一篇论文的完整生命周期"。讨论后区分了两个层面：

| | 性能 Tracing（本次完成） | 质量 Tracing（未来） |
|---|---|---|
| 回答的问题 | 为什么慢？哪步挂了？ | 为什么没找到那篇论文？ |
| 消费者 | 开发者 | 用户 |
| 数据模型 | span 树 | 证据链 |
| 存储 | trace.json | DB |

**结论**：论文生命周期的数据已在 DB 里（candidateTrace、acquisition_trace、evidence_objects），缺的只是前端展示。不属于 tracing scope。

### 4.2 删除的 span 属性是否需要迁移

6 个纯内存 span 删除时，讨论了属性迁移。结论：这些属性（listCount、outputCount 等）是中间计数，不驱动决策，不迁移。convert/projection 的耗时并入 sqlite span。

### 4.3 Cost 计算放在分析层

计划要求在 span 里加 cost_usd。实施时发现需要 `await getModelCapabilities()` 异步调用，不适合在 span 属性设置时。

**决策**：cost 在 `buildAnalysis` 后处理阶段从 model + input_tokens + output_tokens 计算，不在采集层。

### 4.4 Browser 的 ROI 分析

跨 49 个 trace 文件统计：dl:browser 58 次尝试，成功 11 次（18%），平均 23s。93% 的浏览器时间是浪费。出版商反爬是完整的 Cloudflare 防护 + 机构认证，headless browser 绕不过去。有合法路径（PMC、Unpaywall、API），不需要强攻付费墙。

### 4.5 Wiley TDM 的"0% 成功率"排查

24 次调用 0 成功看起来像 API 坏了。排查发现 API 正常（302 for Wiley DOI），问题是 PdfSourceDispatch 对所有 DOI 盲目尝试所有 provider。24 个 DOI 里只有 1 个是 Wiley 的。需要 DOI prefix → 出版商映射做前置过滤。

### 4.6 Adaptive truncation 对在线 provider 的适用性

讨论了 VLLMScore 的 adaptive truncation（失败后缩小 charLimit 重试）是否适用于在线 reranker（SiliconFlow）。结论：不适用——在线 provider context limit 固定且文档化，每次失败重试有 API 成本，应该 fail fast 让用户改配置。

## 5. 优化路线图

按 ROI 排序：

| 优先级 | 优化 | 预估收益 | 实施难度 |
|--------|------|---------|---------|
| 1 | ~~禁用 browser~~（已完成） | -25s/查询 | 配置变更 |
| 2 | 禁用 S2 recommendations | -10s/查询 | 配置变更 |
| 3 | DOI prefix 前置过滤（wiley_tdm/elsevier） | -2s/查询 | 低（DOI 前缀映射） |
| 4 | 跳过已有摘要的 S2 enrich | -5~10s/查询 | 中（enrichPapers 逻辑） |
| 5 | 增加 fulltext 并发槽 | 减少 sem_wait p95 16s | 配置变更 |
| 6 | bioRxiv 下载失败排查 | 修复 6 篇 OA 论文获取 | 排查 |
| 7 | ft:pmc 超时优化（失败时 18s） | -5~10s | 降低 timeout |

## 6. 已记录的新已知问题

| 问题 | 记录位置 |
|------|---------|
| MinerU token 过期导致全局 429 阻断 | CLAUDE.md 已知问题 |
| PDF source 无出版商路由（wiley_tdm 0% 成功率根因） | CLAUDE.md 已知问题 |
| 打包与分发（daemon spawn 链路断裂） | CLAUDE.md 进行中 |

## 7. 信息来源

**设计文档**：`docs/plans/2026-04-23-trace-observability-redesign.md`（M3-M14 gap 清单、属性设计、4 Phase 路线图）

**性能数据**：`data/traces/` 目录下 49 个 trace 文件（10 个新 trace 用于基线统计）

**Review 结果**：5 reviewer 并行审查（3 × feature-dev:code-reviewer + 1 × superpowers:code-reviewer + 1 × 自查），交叉验证发现 2 Critical + 5 Important + 2 Medium 问题

**用户决策**：
- "不应该兜底，因为就是无关，应该显示固定的提示词然后跳过 LLM 生成回答的阶段" — reranker fallback 移除
- "浏览器确实吃力不讨好，完全没有使用的必要" — browser 全系禁用
- "先禁用掉吧，ROI 不高" — browser download 禁用决策
- "这个其实不是性能 tracing 了，而是答案质量追踪和检查" — tracing vs 质量追踪的边界认知
