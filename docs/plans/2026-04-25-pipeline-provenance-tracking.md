# Pipeline Provenance Tracking 设计文档

> 日期：2026-04-25
> 状态：设计完成，待实施
> 关联：`docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md`（性能基线 + 已知问题 #2 起源）

## 1. 问题定义

当前 Online 搜索管线由 7 个 provider（semantic_scholar / openalex / biorxiv / pubmed / crossref / core / s2_recommendations）并行召回，结果经过去重 → enrich → metadata filter → paper-level rerank → topCandidates 截断 → acquisition → ingestion → chunk-level retrieval → rerank → evidence_build → answer 多个闸门。**当前 trace 只记录每个闸门的输入/输出总数，不记录哪些论文经过了哪些闸门、被哪些 provider 提供、在哪一步死亡**。

直接后果：

- 已知问题 #2（s2_recommendations ROI 低）无法用数据决策——10.7s/查询、17 篇/查询的统计不足以判断"禁用 vs 改异步后台"，缺的是"这 17 篇里几篇进了最终 evidence"
- provider 价值评估盲打——core 是否值它的 3.6s？biorxiv 是否在贡献独家论文？无依据
- 失败诊断盲打——#6 bioRxiv 6 次下载失败、#7 Elsevier 16 次失败，错误类别没记录，无法定位是 paywall / timeout / URL 解析等具体原因

**目标**：建立 paper-level provenance 追踪——每篇论文从 search 到 evidence 的完整生命周期可观测，每个 provider 在每道闸门的存活率可量化。

**成功标准**：
1. 跑 10-20 次 Online 查询后，分析脚本能输出 7 provider × 6 闸门的存活漏斗表
2. 能定位"某 provider 的论文为什么没进 topCandidates"是相关性问题还是质量分数问题
3. 能定位每次 acquisition 失败的具体类别（paywall / timeout / 404 等）
4. 能基于数据决定 #2 / #5（信号量并发）/ provider 配置等问题

## 2. 管线闸门梳理

```
Provider A,B,C,...  ─┐
                     ├─→ deduplicateByDoi → enrich → metadata filter
Provider s2_rec ─────┘   (合并同 DOI)        (S2 补摘要)   (year/journal)
                                                                │
                                                                ▼
                                                  paper-level rerank + quality
                                                  (相关性 0.75 + 质量 0.25)
                                                  → slice 到 topCandidates (默认 25)
                                                                │
                                                                ▼
                                                  acquisition (下载/全文/OCR)
                                                                │ ← 可能失败
                                                                ▼
                                                  ingestion (chunks 入库)
                                                                │
                                                                ▼
                                                  retrieval: FTS+ANN → fusion
                                                                │
                                                                ▼
                                                  chunk-level rerank
                                                                │
                                                                ▼
                                                  blending → evidence_build (top 10)
                                                                │
                                                                ▼
                                                  answer (LLM 引用)
```

**6 道闸门**：dedup → filter → rank/topN → acquisition → retrieval recall → rerank/evidence_build。

## 3. 设计讨论过程

### 3.1 起点：#2 单点决策 → 系统性 provenance

最初讨论 #2（s2_recommendations 是否禁用）时，方案是给 `search:s2_recommendations` span 加 `dois` 数组、给 `evidence_build` span 加 `paperDois` 数组，跑 10 次查询算交集。

用户拒绝单点埋点：

> "我觉得需要跟踪每个 provider 提供了哪些文章，在 pipeline 中是如何流转的，经过几次筛选之后最后的答案中是什么（如果去重的话可以标记某篇文章是多个 provider 一起提供的）"

这是关键升维——**provenance 不是为单个 provider 决策，是评估全部 provider 的可观测基础设施**。一次性把 7 provider 的价值都摸清楚比单点决策 ROI 高得多。

### 3.2 数据模型：sources[] on NormalizedPaper

两个备选方案：

**方案 A**：在 `NormalizedPaper` 上加 `sources: string[]` 字段，每个 provider 的 normalize 函数初始化为 `[providerName]`，dedup 时合并。

**方案 B**：在 tracer 或 PipelineContext 里维护独立的 `Map<DOI, Set<provider>>`，不污染数据 schema。

选 A——理由：
- NormalizedPaper schema 本来就是 z.optional 大量字段的多态结构，加一个字段成本极低
- 下游所有阶段（filter / rank / acquisition / ingestion）天然保留 sources，不需要额外 bookkeeping
- 入库后存到 `works.sources` SQLite 列（JSON 数组），evidence chunk 反查 paper 时能直接取到

方案 B 的缺陷是每个阶段都要更新 map，多一份维护成本，且 chunk → paper 反查时拿不到 sources。

### 3.3 dedup 策略：合并而非丢弃

当前 `deduplicateByDoi` 同 DOI 直接保留先到的、丢弃后到的。改成合并：

```ts
// 同 DOI 出现 N 次 → 保留先到的 paper 对象，sources = union(allSources)
```

这样能区分"独家论文"（只一个 provider 提供）和"重复发现"（多 provider 共同提供）。重复发现是 provider 的价值信号——多个独立来源都找到的论文通常更相关。

### 3.4 用户洞察：reranker 不理解期刊质量

讨论 paper-level rerank 时，用户问"reranker 能理解期刊质量什么的吗"。

确认：**不能**。Reranker 输入只有 `query + (title + abstract)` 文本，看不到 journal/quartile/citationCount/IF 字段。质量信号是代码外部计算（`paperQualityScore = 0.5×Quartile + 0.3×citationNorm + 0.2×IFNorm`），最终用 `0.75×relevance + 0.25×quality` 加权。

**对 provenance 分析的影响**：bioRxiv 等预印本 provider 的论文如果被大量过滤掉，要区分两种死因——
- 相关性低（reranker 给低分）→ provider 检索质量问题
- 质量分数低（无 quartile / citationCount=0）→ 排序策略对预印本不利，与 provider 价值无关

→ 决定在 provenance event 里**分别记录** relevance score 和 quality score，不只记 finalScore。

记下一个潜在分歧：现在 quality 权重 0.25 是拍脑袋还是调过的？药学场景里预印本时效性可能比期刊分区重要，权重需要重新评估。**本次不动**，作为开放问题留在 §6。

### 3.5 记录粒度：四档分类

讨论"还有什么要记的"时，按"事后能否恢复"分四档：

**A 档（必须运行时记，信号会被丢弃）**：
- A1 每篇论文的死亡阶段 + 死因
- A2 paper-level rerank 的原始分数（filter 后全部 ~295 篇，不只 top 25）
- A3 acquisition 失败的具体原因类别（paywall / timeout / 404 / captcha / no_pdf_url 等）
- A4 search 时的 abstract / DOI / fulltext URL 覆盖（enrich 前）
- A5（长期）answer 引用归属——LLM 实际引用了 evidence 里哪几条

**B 档（顺手记，低成本高分析价值）**：
- B1 plan + seeds（可复现性）
- B2 provider 的 requested vs returned（API 配额命中）
- B3 论文年份分布（per provider，5 桶直方图）

**C 档（事后算，不用记）**：
- Pairwise Jaccard 重叠（从 sources[] 算）
- Publisher 分布（从 DOI prefix 算）
- 每 provider 时间/篇（span duration ÷ resultCount）
- Quartile / 引用数分布（从 NormalizedPaper 字段算）

**A1-A4 必加，A5 长期；B1-B3 顺手；C 全部事后**。这是核心取舍。

### 3.6 范围：不扩展到 Local 检索

Local 没有 search provider 概念（只有本地库 chunks），但有 FTS / ANN / entity_fts 三路召回——是否也跟踪每路命中？**短期不做**，先聚焦 Online provider 决策。

理由：当前 Local 已达 SLO（p50=9.1s），不是优化目标；Online 是瓶颈和已知问题集中地。

## 4. 设计方案

### 4.1 数据模型变更

#### NormalizedPaper.sources（`Types/Retrieval.ts`）

```ts
export const normalizedPaperSchema = z.object({
  // ...existing fields
  /** Providers that supplied this paper (1+, accumulated through dedup) */
  sources: z.array(z.string()).default([]),
});
```

每个 provider 的 normalize 函数初始化：

```ts
function normalizePubMedPaper(raw: ...): NormalizedPaper {
  return {
    // ...
    sources: ["pubmed"],
  };
}
```

#### deduplicateByDoi 合并逻辑（`Services/Online/SearchDispatch.ts`）

```ts
export function deduplicateByDoi(papers: NormalizedPaper[]): NormalizedPaper[] {
  const seenDoi = new Map<string, NormalizedPaper>();
  for (const p of papers) {
    if (p.doi != null) {
      const existing = seenDoi.get(p.doi);
      if (existing != null) {
        // 合并 sources，去重
        existing.sources = [...new Set([...existing.sources, ...p.sources])];
        continue;
      }
      seenDoi.set(p.doi, p);
    }
    // ...title dedup 同样处理
  }
  return [...seenDoi.values(), ...noDoi];
}
```

`dedup`（用于 s2_rec novel 检测）同样改造。

#### 入库持久化（`Schema.ts` + `IngestionPipeline.ts`）

```sql
ALTER TABLE works ADD COLUMN sources TEXT;  -- JSON array string
```

`IngestionPipeline` 写入时 `JSON.stringify(paper.sources)`，evidence 反查时 `JSON.parse`。

### 4.2 PaperFunnel 追踪

在 PipelineContext 里维护一个 `Map<DOI, PaperFunnelEntry>`：

```ts
interface PaperFunnelEntry {
  doi: string;
  title: string;
  sources: string[];
  year: number | null;
  publisher: string | null;
  quartile: string | null;
  citationCount: number | null;
  hadAbstractFromSearch: boolean;
  hadFulltextUrl: boolean;
  // 各阶段分数与状态
  relevanceScore: number | null;
  qualityScore: number | null;
  finalScore: number | null;
  rankPosition: number | null;
  inTopCandidates: boolean;
  acquisitionStatus: "success" | "failed" | "skipped" | null;
  acquisitionError: { category: string; detail: string } | null;
  ingestedChunkCount: number | null;
  recalledChunkCount: number | null;
  rerankerMaxScore: number | null;
  evidenceChunkCount: number | null;
  citedInAnswer: boolean | null;  // A5 长期
  death: "metadata_filter" | "rank_below_topN" | "acquisition_failed" | "no_chunks_retrieved" | "rerank_below_threshold" | "survived_to_evidence" | null;
}
```

每个闸门更新对应字段。Online pipeline 结束时把整个 funnel dump 到 trace（事件名 `provenance:funnel`，attrs 是整个 entries 数组）。

### 4.3 Tracer Event 设计

#### 现有 span 增加属性

| Span | 新增 attrs |
|------|-----------|
| `search:<provider>` | `dois: string[]`（原始 DOI 列表）<br>`withAbstract: number`<br>`withDoi: number`<br>`withFulltextUrl: number`<br>`requested: number`<br>`returned: number`<br>`hasMore: boolean`<br>`yearHistogram: { ">2024": n, "2020-2024": n, ... }` |
| `search:s2_recommendations` | `seedDois: string[]`（替换原 `seedCount`） |
| `online_search` | `plan: { coreEntities, rewrites, language, queryType }` |
| `reranker_scoring`（paper-level） | （在 funnel 里记每篇分数，span 不变） |

#### 新增聚合 events

`provenance:dedup`（在 deduplicateByDoi 后）：
```ts
{
  rawCount: number,
  uniqueCount: number,
  byProvider: { semantic_scholar: 38, openalex: 40, ... },  // unique 后每个 provider 贡献的篇数
  uniqueByProvider: { semantic_scholar: 12, ... },           // 该 provider 独家提供的（sources.length === 1 && sources[0] === provider）
  duplicateOverlapCount: number,                             // 至少被 2 个 provider 同时找到的论文数
}
```

`provenance:filter`（metadata filter 后）：
```ts
{
  before: number,
  after: number,
  filteredOutByYear: number,
  filteredOutByJournal: number,
  byProvider: { ... },  // filter 后每个 provider 还剩几篇（按 sources[] 计数，可能重复）
}
```

`provenance:rank`（paper-level rerank + slice 后）：
```ts
{
  inputCount: number,
  topNCount: number,
  byProviderInTopN: { ... },
  averageRelevanceByProvider: { semantic_scholar: 0.62, biorxiv: 0.45, ... },
  averageQualityByProvider: { semantic_scholar: 0.71, biorxiv: 0.12, ... },
  // biorxiv quality 低反映了预印本无 quartile，不一定是 provider 价值低
}
```

`provenance:ingest`（acquisition + ingestion 完成后）：
```ts
{
  attempted: number,
  succeeded: number,
  failed: number,
  failureCategories: { paywall: 8, timeout: 5, "404": 2, captcha: 1, no_pdf_url: 0 },
  byProviderSuccess: { ... },
  byProviderFailed: { ... },
}
```

`provenance:evidence`（evidence_build 后）：
```ts
{
  evidenceCount: number,
  uniquePaperCount: number,
  byProvider: { ... },           // 每个 provider 的 evidence chunk 数
  evidencePapers: [               // 详细列表
    { doi, title, sources, chunkCount, maxRerankScore }
  ],
}
```

#### Acquisition 失败分类（A3）

`AcquisitionPipeline.ts` 的现有 span（`dl:fetch`、`resolve:scihub`、`ft:pmc` 等）失败时增加：

```ts
span?.setAttr("error.category", classifyError(err, response));
span?.setAttr("error.detail", String(err).slice(0, 100));
```

`classifyError` 函数（新建于 `Lib/ErrorClassifier.ts`）：
```ts
function classifyError(err: unknown, response?: Response): string {
  if (err instanceof AbortError) return "abort";
  if (response?.status === 404) return "404";
  if (response?.status === 403) return "paywall";
  if (response?.status === 401) return "auth_required";
  if (response?.status === 429) return "rate_limit";
  if (response?.status != null && response.status >= 500) return "server_error";
  if (String(err).includes("timeout")) return "timeout";
  if (String(err).includes("captcha") || String(err).includes("cloudflare")) return "captcha";
  if (String(err).includes("no PDF URL")) return "no_pdf_url";
  return "unknown";
}
```

### 4.4 分析脚本

`scripts/analyze-provenance.ts`（新建），扫 `data/traces/*.trace.json`，输出三张表：

**Table 1：Provider 漏斗（核心）**
```
Provider              | Returned | Unique | →Dedup | →Filter | →TopN | →Ingest | →Evidence | Survival%
semantic_scholar      | 380(38)  | 290    | 290    | 280     | 195   | 152     | 38        | 10.0%
openalex              | 400(40)  | 310    | 310    | 295     | 210   | 168     | 42        | 10.5%
biorxiv               | 300(30)  | 270    | 270    | 260     | 95    | 78      | 18        | 6.0%
pubmed                | 490(49)  | 320    | 320    | 305     | 225   | 178     | 51        | 10.4%
crossref              | 400(40)  | 280    | 280    | 270     | 180   | 135     | 30        | 7.5%
core                  | 320(36)  | 250    | 250    | 240     | 130   | 95      | 18        | 5.6%
s2_recommendations    | 170(17)  | 168    | 168    | 160     | 95    | 72      | 11        | 6.5%
```

**Table 2：失败原因分布**
```
Provider          | paywall | timeout | 404 | captcha | no_pdf_url | total_fail
elsevier(10.1016) | 12      | 3       | 1   | 0       | 0          | 16
biorxiv(10.1101)  | 0       | 1       | 2   | 0       | 3          | 6
...
```

**Table 3：Provider 论文特征**
```
Provider          | avg_year | %Q1 | avg_cites | %has_abstract_at_search | %has_fulltext_url
semantic_scholar  | 2021     | 45% | 87        | 92%                      | 38%
biorxiv           | 2023     | -   | 5         | 100%                     | 100%
core              | 2015     | 30% | 50        | 60%                      | 45%
...
```

→ 直接看出 core 偏老论文、biorxiv 是预印本无分区、s2_rec 命中率最低等结论。

## 5. 实施路线图

按依赖顺序，每阶段独立可验证。

### Phase 1：数据模型与 Sources 合并（~30 行）
- `Types/Retrieval.ts` 加 `sources: string[]`
- 7 个 provider 的 normalize 函数初始化 sources
- `deduplicateByDoi` 和 `dedup` 改成合并逻辑
- `works` 表加 `sources` 列 + 入库写入

**验证**：跑一次 Online 查询，DB 里看 `works.sources` 字段非空且包含正确 provider。

### Phase 2：PaperFunnel + 现有 span 属性扩展（~100 行）
- 定义 `PaperFunnelEntry` 类型 + 在 PipelineContext 维护 funnel map
- 各 search provider span 加 `dois / withAbstract / yearHistogram` 等
- `online_search` span 加 plan
- `s2_recommendations` span 加 seedDois

**验证**：跑一次 Online 查询，trace 文件里能看到每个 provider 的原始 DOI 列表。

### Phase 3：闸门事件（~80 行）
- 在 6 道闸门后发 `provenance:dedup / filter / rank / ingest / evidence` 事件
- paper-level rerank 时把 relevanceScore / qualityScore / rankPosition 写入 funnel map
- evidence_build 时反查 chunk → paper → sources

**验证**：trace 文件里有 6 个 provenance 事件，能从 byProvider attr 直接看出每 provider 在每步的存活数。

### Phase 4：Acquisition 失败分类（~50 行）
- 新建 `Lib/ErrorClassifier.ts`
- `AcquisitionPipeline` 的所有 acquisition span 失败时调用 classifyError 写 error.category
- 失败原因写入对应论文的 funnel entry

**验证**：跑包含 Elsevier / bioRxiv 论文的查询，trace 里 `error.category` 非空且分布合理。

### Phase 5：分析脚本（~150 行）
- `scripts/analyze-provenance.ts` 实现 3 张表
- 支持 `--single <trace>` 单文件分析 + `--all` 跨多 trace 聚合
- 输出 markdown 表格到 stdout

**验证**：对已有 49 个 trace 跑 `--all`，输出 3 张表且数字符合直觉。

### Phase 6：dump funnel 到 trace + 测试覆盖（~30 行）
- pipeline 结束时 `provenance:funnel` 事件 dump 整个 funnel map
- 跑 10-20 次 Online 查询采集基线

**验证**：能基于数据决定 #2、给 §6 的开放问题提供输入。

**总计 ~440 行**（比原估 ~280 行多——加了 funnel map 基础设施和 Phase 5 分析脚本）。预计 1.5 天。

## 6. 开放问题与决策（2026-04-25 用户反馈）

1. **paper-level rerank 权重需要按领域调参** ✅ 决策
   当前 `0.75 × relevance + 0.25 × quality` 对药学场景够用。但不同领域的最优比例不同——CS / AI 领域新论文占比高、引用累积慢，quality 权重应更低；临床医学循证金字塔严格，quality 权重可以更高。
   **当前动作**：保持现值。
   **未来动作**：在 `presets/balanced.json`（和其他预设）里暴露 `paperRank.relevanceWeight` / `paperRank.qualityWeight` / `paperRank.relevanceGate` 配置项，不同领域预设给不同默认值。Provenance 数据到位后，基于实际存活率校准。

2. **A5 answer 引用归属** 🅿️ 搁置
   需要 LLM 输出的引用 marker 格式稳定 + 额外的解析层。evidence_build 层的 provenance 已足够回答绝大部分 provider 价值问题。等前端开发完成、引用 marker 格式定型后再启动。

3. **PaperFunnel 的消费方式** ✅ 决策：**纯调试信息，不持久化到 DB**
   用户洞察："paperfunnel 属于调试信息，用户只需要知道回答引用的这篇，这篇能溯源就行了，不关心是哪个渠道的"。
   → 划清边界：
   - **用户关心的溯源**（evidence → paper → 原文段落 / DOI / PDF 定位）走正常 DB 路径（`evidence_objects` + `works`），已实现
   - **开发者关心的 provenance**（哪个 provider、哪一步死亡、为什么）只存 trace 文件，供分析脚本消费
   → 不需要前端展示 funnel，不需要 SQLite 字段（除了 §4.1 的 `works.sources` JSON 列——这个是 provider 归属的最小信息，也供事后分析）。

4. **Local 检索是否纳入追踪** 🅿️ 搁置
   用户洞察："local 模式相对比较简单，而且好像已经有部分数据了吧"——确认：Local trace 已经有 `planning / early_ann / early_fts / retrieval / expanded_fts / expanded_ann / entity_fts / rrf_fuse / fill_content / filter_short_chunks / candidate_fusion / reranking / blending / evidence_build` 14 个 span。Local 没有 provider 概念，不需要 provenance 增强。
   现有数据够用，不动。

5. **provenance 数据的隐私 / 体积** 🅿️ 搁置
   trace 文件本地存储，无隐私问题。体积 gzip 后 < 50KB，无优化需求。远期上传遥测时再评估。

## 7. 信息来源

**代码库**：
- `src/Services/Library/Operations.ts`（searchOnly + rankPapers）
- `src/Services/Online/OnlineSearch.ts`（Online pipeline 总入口）
- `src/Services/Online/SearchDispatch.ts`（deduplicateByDoi / dedup）
- `src/Services/Ingestion/AcquisitionPipeline.ts`（失败发生地）
- `src/Services/Query/QueryExecutor.ts`（evidence_build）
- `src/Types/Retrieval.ts`（NormalizedPaper schema）
- `data/traces/*.trace.json`（49 个现有 trace）

**性能基线**：
- `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §2（10 次 Online 查询性能数据）
- `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5（优化路线图，本设计是 P2 数据采集前置）

**用户洞察**：
- "我觉得需要跟踪每个 provider 提供了哪些文章，在 pipeline 中是如何流转的"——把单点 #2 决策升级为系统性 provenance 基础设施
- "reranker 能理解期刊质量什么的吗"——揭示 relevance / quality 是独立信号，需要在 provenance 里分别记录
- "可以加一个手动重载用来 debug，因为只有 dev 才会手动改数据库"（#11 决策，独立于本文档）

**关联问题**（本设计落地后能用数据决策的问题）：
- #2 S2 Recommendations ROI（直接受益）
- #3 S2 Enrich 跳过已有摘要（A4 abstract 覆盖统计直接回答）
- #5 Fulltext 信号量（A3 失败分类区分 timeout vs paywall）
- #6 bioRxiv 下载失败（A3 失败分类）
- #7 Elsevier 获取率低（A3 失败分类）
- 长期：core / s2_recommendations / 各 provider 的配置裁剪

## 8. 实施前修订记录（2026-04-25）

实施前对原设计做最后一次审查，修订如下。原设计章节保持不变，本节为权威覆盖。

### 8.1 Death state 分类补充（§4.2 修订）

原设计 6 种 `death` 值漏掉 3 种关键场景：

```ts
death:
  | "metadata_filter"
  | "rank_below_topN"
  | "early_termination"      // 新增：排名靠后但 TARGET_INGESTED 已达，从未尝试
  | "db_dedup_skip"          // 新增：DB 中已存在（重复查询常见，~30% 命中）
  | "acquisition_failed"     // 仅指真正尝试下载/全文获取后失败
  | "ingest_failed"          // 新增：acquisition 成功但 OCR/chunks/embed 失败
  | "no_chunks_retrieved"
  | "rerank_below_threshold"
  | "survived_to_evidence"
  | null;
```

同步拆分 `acquisitionStatus`：

```ts
acquisitionStatus: "success" | "failed" | "db_skipped" | "quota_skipped" | null;
```

不分开会污染失败率统计——比如 quota_skipped 当作 failed 会让 provider 看起来"失败"，实际是被排队挤掉。

### 8.2 rankPosition 语义明确（§4.2 修订）

```ts
/** 全列表排名（1-based，从最高分开始数）；可能 > topCandidates */
rankPosition: number | null;
/** rankPosition <= topCandidates 的派生布尔，便于 SQL/JSON 直接查 */
inTopCandidates: boolean;
```

必须是全列表名次，不是 topN 内名次。要回答"biorxiv 论文是不是大部分卡在 #26-200"必须有完整名次。

### 8.3 Provider 列表动态化（§2 + §4.4 修订）

原文档开头硬编码"7 provider"。实际代码注册了 10 个：`semantic_scholar / semantic_scholar_browser / crossref / openalex / arxiv / arxiv_browser / pubmed / biorxiv / google_scholar / core`，加 `s2_recommendations`（特殊，不走 registry）。

修订：funnel 接受任意 provider 字符串，分析脚本按运行时 trace 中实际出现的 provider 聚合，**不预设白名单**。表 1 列数和行数都是动态的。

### 8.4 Per-provider 元数据来源跟踪（§4.2 + §4.3 新增字段）

原设计 `hadAbstractFromSearch: boolean` / `hadFulltextUrl: boolean` 是合并后的状态。但已知问题 #3（"S2 enrich 跳过已有摘要"）要回答的是 **"PubMed 提供的摘要质量如何？OpenAlex 的呢？"** —— 一旦 dedup 合并，谁先供给的信息就丢了。

新增字段：

```ts
/** 哪些 provider 在 dedup 合并前都提供了 abstract */
abstractFromProviders: string[];
/** 哪些 provider 在 dedup 合并前都提供了 fulltext URL（pdfUrl 或 landingPageUrl） */
fulltextUrlFromProviders: string[];
```

实施方式：在 `NormalizedPaper` 上加同名字段（每个 provider 的 normalize 函数初始化为 `[providerName]` 或 `[]`），dedup 时 union 合并，与 `sources` 同步推进。

### 8.5 Quality null vs low 区分（§4.2 修订）

原设计 `qualityScore: number | null` 把"无 quality 数据"（biorxiv 预印本）和"低分 Q4 期刊"混为一谈。新增：

```ts
/** true = quality 数据缺失（如预印本无 quartile）；false = 有数据但分低 */
qualityDataMissing: boolean;
```

分析"biorxiv 是相关性问题还是质量数据缺失问题"时直接看这个字段。

### 8.6 byProvider 计数语义（§4.3 修订）

原设计的 `byProvider: { ... }` 没明确多源论文（`sources = ["pubmed", "openalex"]`）算 1 次还是 2 次。

**统一规则**：每个 source 都计 1 次（multi-count），sum 可能 > totalPapers。原因：survival% 必须以"该 provider 自己返回的论文数"为分母才有意义。

字段名调整避免歧义：`byProvider` → `byProviderMultiCount`。同时保留 `uniqueByProvider`（独家论文数，sources.length === 1）。

### 8.7 Local / Zotero 上传的 sources 语义

非搜索路径（`papers/upload`、Zotero import）创建的 work，`sources` 字段写入 `[]`（空数组）。Cross-library reuse 时 sources 来自当前搜索（"本次查询哪些 provider 找到了它"），**不**反映该论文历史上首次被哪些 provider 提供。这是有意设计——funnel 是"本次查询的 provider 价值评估"，不是论文谱系。

DB 读取代码（如 `EvidenceBuilder.loadDocMetadata`）必须容忍 `sources = null`（旧数据）和 `sources = '[]'`（非搜索路径）。

### 8.8 Phase 顺序调整

原 1→2→3→4→5→6 改为：

| 阶段 | 内容 | 行数 |
|------|------|------|
| Phase 1 | sources 字段 + per-provider 元数据来源字段 + dedup 合并 + DB 列 | ~120（+10）|
| Phase 2 | PaperFunnel + provider span 属性扩展 | ~140 |
| Phase 3 | 6 道闸门事件 + provenance:funnel dump（合并原 Phase 6 的 dump 部分） | ~140（+20）|
| Phase 4 | Acquisition 失败分类 + ErrorClassifier | ~70 |
| Phase 5 | 分析脚本（消费已稳定的 funnel 格式） | ~150 |
| Phase 6 | 实测验收（跑 10-20 次 Online，跑分析脚本，sanity check） | ~10 |

**总计 ~630 行**（原估 440，加上 §8.4-§8.5 新字段、§8.1 拆分、Phase 重排实测开销，比原估多 ~200 行）。预计 2 天。

### 8.9 实施层架构决策

- **Funnel 状态位置**：`PipelineContext` 接口已经有 `tracer: Tracer`（line 29），funnel 同样作为 cross-cutting 观测设施加入：`PipelineContext.funnel?: PaperFunnel`，与 tracer 同生命周期同条件（`isTracingEnabled()` 关闭时为 undefined）
- **searchOnly / onlineSearch / QueryExecutor 接收方式**：因当前签名只接受 `tracer?: Tracer` 不接受完整 ctx，funnel 沿用相同 opts 透传方式。后续若整体重构再统一改成 ctx
- **Funnel key**：`doi ?? titleFingerprint(title, authors, year)`，复用 `Ingestion.computeTitleFingerprint`
- **TRACE=1 关闭时**：funnel 完全不构建（zero cost），所有写入点 `ctx.funnel?.recordXxx(...)` 自然 no-op
- **rankPapers 分数捕获**：加可选 `onScored?: (entries: ScoredEntry[]) => void` 回调，不改返回类型
- **DB 写入位置**：`Ingestion.ts:407` 初始 INSERT 直接带上 `sources`，不走 `updateAcquisitionMetadata` UPDATE
- **AcquisitionTraceEntry**：现有 DB JSON 结构追加 `category?: string` 字段（同源数据，DB 给人看，span attr 给脚本读）
