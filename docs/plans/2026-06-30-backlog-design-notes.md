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

后端端点已就绪（MCP 原子工具实施时新增 7 个端点），核心工作量在前端 UI（聊天气泡、工具调用可视化、证据卡片）。框架选型：Vercel AI SDK 或类似，不自建 agent loop。随前端开发实施。

---

## DR 引用多样性不足

**2026-06-04 E2E 测试发现**。第五次 DR 测试（$7.23, 90min, 19/22 checks）报告质量高但引用集中度偏高：

- top 1 ref（Fang et al. stimuli-responsive 综述）被引 33 次（占总引用 9%）
- top 5 占 23%，top 10 占 38%
- 33/85 refs 被引 4+ 次
- Section 6 (Miniature CRISPR) 44 cites / 10 unique = 平均每篇被引 4.4 次

**根因**：writer 的 `search_library` 每个 section 都搜到同一批高分综述（reranker 分数高），writer 用不同 ctx chunk 绕过"each ctx once"规则但实际引的是同一篇论文。

**改进方向**：
1. per-paper citation cap（同一篇论文整篇报告最多引 5 次）
2. `search_library` 在 writer 阶段降权已引用论文的 paperId（reranker score 打折）
3. evaluator 把每个 SQ 的 top evidence 预分配给 writer sections，减少 writer 自己搜索时反复命中同一批综述
4. `[N][N]` 相邻重复合并（assembleReport 的 dedup bug）

方向 2 和 3 同时减少 writer 的搜索 step 数（当前写作 60 min 占比过高，理想应 <30 min）。随 DR 质量优化批次实施。

---

## DR 搜索覆盖率不足

~~模拟审稿标为 CRITICAL：单次 DR 仅搜到 ~33 篇论文，应 100+。~~

**2026-05-12 更新**：05-12 测试 library=48 篇（历史同 topic 138-323），根因已查明——researcher 选择性过高 + evaluator 阈值过低。search-as-you-write 没有改善 library 大小（它只增加 writer 阶段的搜索，不增加 research 阶段的入库量）。修法见 DR 质量回归修复（`docs/research/2026-05-12-dr-quality-regression-investigation.md`）。
