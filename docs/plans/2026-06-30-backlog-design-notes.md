# 计划 Backlog 设计笔记

> 2026-06-30 从 `CLAUDE.md` 计划表内嵌的分析迁出。这些条目原先没有独立文档，分析直接写在表格状态列里，导致计划部分过长。此处保留完整分析，`CLAUDE.md` 只留一行状态 + 指向本文档的对应小节。

---

## 本地 PDF 导入元数据补全

**现状**：通过 `papers/upload` 导入本地 PDF 时，只提取全文和 chunk，不补全元数据（标题、作者、DOI、期刊、年份等）。

**影响**：
- 检索质量：FTS 缺标题/作者字段、Planner 无法生成精确 entity
- DR 引用格式不完整
- 期刊质量评分缺失

**后续考虑**：
1. 是否需要做——自用场景是否足够痛
2. 如何做——PDF 内提取（首页启发式 / GROBID）vs 外部 API 反查（CrossRef / S2 用提取的标题搜）vs 两者结合
3. 优先级——前端开发前还是后

**状态（2026-10-23）：已实现，不引 GROBID。** `src/Services/Ingestion/LocalMetadata.ts` 在 OCR 之后、入库之前对 `sourceMode: "local"` 且无 DOI/标题的输入运行：

- **DOI 路径**：`src/Lib/LocalPdfIdentity.ts` 在前两页文本里找 DOI——文本取两份并集：`Providers/OCR/LeadingText.ts` 用 MuPDF 直接读前两页文字层（含页眉页脚，版面提取会把这两处丢掉，而出版社恰恰把 DOI 印在那里：Elsevier / RSC / Wiley / Mary Ann Liebert 全是），再加版面区域正文。按出现次数投票（文章自身 DOI 通常印在页眉 + 页脚 + 引用行，被引 DOI 只出现一次），OCR 在分隔符后插入的空格（`10.1172/jci. insight.143283`）会粘回去并保留未粘版本作第二候选。Crossref + OpenAlex 并行按 DOI 取记录，Crossref 为主，OpenAlex 补摘要 / PMID / PMCID / OA 状态。版面模型给出 `Title` 区域时做标题守门（token Jaccard ≥ 0.3），守不住的 DOI 视为被引 DOI（期刊封面页、综述首页引用）。
- **标题路径**：无 DOI 或 DOI 被守门拒绝时，用 `Title` 区域（没有就退到首页第一个 ≥ 4 词的 `Section-header`，版面模型常把标题标成它；这个退路只用于搜索，不用于 DOI 守门，否则 "INTRODUCTION" 会否决正确 DOI）去 Crossref 搜前 5 条，接受 Jaccard ≥ 0.85 或记录标题（≥ 6 词）90% 包含于版面标题（版面常把 "Review Article" / 作者行粘进标题块）。命中后再按 DOI 补 OpenAlex 字段。
- **入库衔接**：解析出的 DOI 若已有全文记录 → 走复用路径（打 library 标签 + 补缺字段，并发等待者改指向复用 id）；若有同 DOI 的 metadata-only 记录 → 沿用其 id 原地升级。期刊 IF / 分区由 `IngestionWriter` 原有的 `journalQualityCache` 按期刊名补。
- **实测**：OCR 缓存 1,200 篇里，版面区域前两页有 DOI 的 56%、有 `Title` 区域的 59%；两者都没有的 246 篇中 88 篇是 HTML/Markdown 转来的单页条目（不是 PDF），其余 152 篇真 PDF 用 MuPDF 读页眉页脚后 123 篇（81%）找到 DOI。抽样：有信号的 40 篇解析 31 篇（23 篇走 DOI，被拒的 1 篇是期刊封面页）；原本无信号的 40 篇加页眉页脚后解析 32 篇。真实上传 ACS Nano PDF：标题 / DOI / 年份 / 期刊 / 作者 / IF 17.3 Q1 / 摘要全部落库，入库 20.7 s（元数据 < 1 s）；上传库里已有同 DOI 在线记录的 bioRxiv PDF，按 DOI 判重复用并打标签。
- **顺手修的根因**：Crossref 记录里的 XML 转义（`Protein &amp; Cell`）、行内标签（`<i>Pten</i>`、`CO<sub>2</sub>`）和标题换行此前原样入库（库内 25 + 27 + 12 条，已用 SQL 清洗）；`normalizeCrossRefWork` 现在解码实体、去标签（sub/sup 直接去，其余换成空格）并压空白，实体表从 `ApiExtractor` 提到 `src/Lib/HtmlEntities.ts` 共用。
- **上传进度与结果**：入库完成事件和 `upload_result.results[].title` 带补全后的标题（`IngestCoreResult.title` → `PipelineResult.title`），前端上传面板进度行显示「标题 — 消息」；OCR 前的事件不再发 "Unknown" 占位。
- **未做**：首页最大字号猜标题——实测最大字号多半是期刊名（Nanoscale / RSC Chemical Biology），不可靠，不做；既无 DOI 也无标题区域的剩余约 2%（扫描件、会议摘要集、单页补充材料）照旧无标题入库。

---

## 遥测 + 用户反馈收集

随前端一并设计。内容：pipeline tracing（p50/p95）、Sentry 错误上报、prompt/结果/用户评价三元组、使用情况 + 配置情况收集。先收集，opt-out 等有需求再加。

**三层架构**：
- Sentry（错误上报）
- Mixpanel（产品分析 / 用户行为）
- 自定义 Tracer（管线性能）

**远期想法**：自建 tracer 收集系统，客户端上报 trace 到我们的后端，用日志处理框架做聚合分析。

---

## 日志 / Tracing 埋点策略复审

**2026-04-25 提出**。当前 `provider_skip` 等 trace event 用 `traceOpts?.tracer?.event(...)` optional chaining，未启用 tracing 时完全静默——用户没法从日志看到管线行为决策。

**需讨论**：
1. 哪些事件值得同时打 `log.warn` / `log.info`，哪些只做 trace（区分"需要用户感知 vs 调试用"）
2. 现有 log 的 module 字段是否覆盖完整
3. trace event 的 attrs schema 是否一致（DOI routing 已加 `provider_skip`、provenance 设计计划加 `provider_hit` / `provider_fail` / `provenance:funnel` 等，需要统一 taxonomy）
4. trace 文件的体积控制（每查询 ~150KB，长期会大）

配合前端日志/trace 查看 UI 一并实施。

---

## 前端聊天 + 追问

快搜/DR 出结果后支持追问（follow-up chat），与独立聊天功能是**同一套逻辑**：LLM function calling + 14 个原子工具。

**两个入口**：
1. 结果页追问（带上下文）
2. 独立聊天页（无初始 context）

后端端点已就绪（MCP 原子工具实施时新增 7 个端点），核心工作量在前端 UI（聊天气泡、工具调用可视化、证据卡片）。

**2026-10-25 入口 1 已实施**：`docs/plans/2026-10-25-follow-up-questions.md`。原写"框架选型 Vercel AI SDK 或类似，不自建 agent loop"不再成立：DR 已有自己的 `runAgentLoop`（前缀缓存、重试、压缩、并发工具），追问直接复用它和库工具，不引新依赖。入口 2（独立聊天页）未做，走同一条循环。

---

## DR 定量锚点重复与章节职责重叠

> 2026-07-23 复审更新。旧标题“DR 引用多样性不足”和旧方案已被最新 E2E、参考综述审计及外部研究修正。完整推理、定量数据与引用见 [`2026-07-23-dr-report-information-architecture-and-provenance.md`](./2026-07-23-dr-report-information-architecture-and-provenance.md)。

**最初症状（2026-06-04）**：第五次 DR 测试中，top 1 reference 被引 33 次，top 5 / top 10 分别占 23% / 38%，writer 的多个 section 反复命中同一批高分综述。

**最新判断（2026-07-23）**：raw Top-k share 强烈依赖 bibliography size，不能直接作为跨报告 citation diversity 主指标。最新报告的 normalized citation entropy 约 0.901，与 Hou 2021 约 0.900 接近；当前最直接、证据最明确的剩余问题是同一 `study–outcome–timepoint–estimate` 被多个 argumentative jobs 重复完整报告。例如 SELECT 的该 endpoint 出现在 Abstract、hard-outcomes、registry map 和 Conclusion；Abstract 属于独立可读性的合理重复，病理性 replay 是后面三个正文 job 的重复占有。

**当前最可信的因果判断，待实施后 E2E 验证**：

1. Outline 同时生成 claim-oriented section、source-oriented ClinicalTrials.gov section、Discussion 和 Conclusion，职责重叠。
2. 完整前文虽然可见，但高显著定量锚点在长上下文中的 salience 不足。
3. Reviewer 尚未把跨章节 exact-anchor replay 作为一组全局问题输出。

**用户已确认、尚未实施的两项决策**：

1. ClinicalTrials.gov 默认作为跨章节 evidence source role，不作为正文组织轴；只有用户明确询问 trial landscape/status，或 pending/unpublished trials 本身构成独立论证时，才生成 registry section。
2. 合并长 Discussion 与长 Conclusion 为一个终端综合区，负责 cross-cutting interpretation、局限、决策意义和 future questions，原则上不完整重报 endpoint tuple。

**后续实施设计须保留的既有/调研约束**：

- 同一完整 endpoint tuple 默认只有一个主要详细 owner；Abstract 可为独立可读性重复极少量 headline number。不同 quantitative inference 可重复最小必要字段，但不得 same-job 整组重播。
- Reviewer 应报告重复 anchor、涉及 sections、owner 及非 owner 的处理方式；遇到 section job overlap 时升级为受影响 sections 的 merge/reframe/narrow。Revision 继续保持 section-atomic、局部和保守。
- “单一终端综合区”的具体 role/schema 尚未决定；实施必须同步迁移 outline validator、length budget、mandatory disclosure、Reviewer/Evaluator 假设和测试，不能只改 Prompt。

**明确否决的旧方向**：

- 不设 global per-paper citation cap。
- 不对所有已引用论文做无条件 rerank penalty。
- 不恢复 evaluator-to-section evidence preallocation。
- 不用较弱来源替换最适合当前 claim/source role 的 pivotal source。
- 不从 prose 用正则抽取 semantic anchor，也不设 semantic fatal gate。

不否决在 claim relevance、source role、质量和独立性近似等价的候选之间，把未使用来源作为 diversity soft tie-breaker；否决的是覆盖 relevance 的全局降权。

候选审计维度包括 unique study units、source-role coverage、quantitative-anchor recurrence 和 same-job reuse；这些尚未全部操作化，初期应由人工/Reviewer 按 rubric 做语义审计，不作为自动 gate。Raw Top-5/Top-10、entropy、Gini 只作为固定回归中的辅助诊断。`[N][N]` 相邻重复已不再与该问题绑定，最新 E2E 中 citation cluster 为 0。

---

## DR Research provenance / 方法透明度（暂缓）

> 用户于 2026-07-23 决定暂缓该修改，待后续讨论；当前只保留调研、候选设计和前置依赖，不进入代码实施或 E2E。详细文档见 [`2026-07-23-dr-report-information-architecture-and-provenance.md` §7](./2026-07-23-dr-report-information-architecture-and-provenance.md)。

**问题**：当前 DR 报告没有向读者说明实际使用的 search concepts、databases/registries、evidence types、迭代式 selection 原则和主要检索限制。SANRA、ICMJE 与现代 narrative-review 方法学支持补充方法透明度，但不要求把非穷尽的 narrative synthesis 伪装成 systematic review。

**候选方向，尚未决策**：报告内提供简短 `Research provenance`，报告外提供完整、可导出的 audit-grade run history。`Run Manifest` 是候选承载形式之一，也可考虑扩展 persisted events + projection 或 versioned research-run record。

**完整 run history 的实施前置条件尚不成立**：

- `dr_agent_tool.detail` 只保存 tool arguments 前 200 字符。
- tool result count 和完整筛选路径没有稳定持久化。
- Tracer 可关闭，不能成为报告核心字段的唯一数据源。
- CandidateCache 仅 run-scoped，不能跨结束或 resume 充当 manifest。
- `queries.candidateTrace` 不覆盖 DR 多轮搜索、Evaluator 选择和 domain evidence。

当前稳定配置和最终产物至少可能支持有限但诚实的结果级方法说明；无法可靠生成的是每轮 exact query/provider/result/failure/selection path 和跨-resume 连续性。如果恢复两层方案讨论，完整层必须先设计真实 provenance 的采集、持久化、跨 resume 合并、隐私边界、保留周期、UI/导出位置和产品身份，不能只增加一个 Methods Prompt。

---

## DR 搜索覆盖率不足

~~模拟审稿标为 CRITICAL：单次 DR 仅搜到 ~33 篇论文，应 100+。~~

**2026-05-12 更新**：05-12 测试 library=48 篇（历史同 topic 138-323），根因已查明——researcher 选择性过高 + evaluator 阈值过低。search-as-you-write 没有改善 library 大小（它只增加 writer 阶段的搜索，不增加 research 阶段的入库量）。修法见 DR 质量回归修复（`docs/research/2026-05-12-dr-quality-regression-investigation.md`）。
