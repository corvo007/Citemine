# 搁置的计划

> 暂时不做、条件满足再重启的事。2026-10-26 从 `CLAUDE.md`「计划状态追踪」移出，原表照搬。重启某项时把它移回 `CLAUDE.md`「进行中」；新搁置的条目加在这里，写清原因或重启条件。明确不做的事在 `CLAUDE.md`「放弃」表。

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| 中文注册 / 监管源（ChiCTR / NMPA / CDE） | `docs/plans/2026-10-20-regional-regulatory-databases.md` | 10-20 实测无可用官方查询路径（405 / 412 / JS 挑战）；不注册空 provider，不用 CT.gov China 记录冒充 |
| Cloud-First / Go-to-Market | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`、`docs/plans/2026-03-30-go-to-market-strategy.md` | 04-10 修正：技术架构与多渠道分发仍有参考价值，摩擦漏斗与数据飞轮废弃 |
| Provider 插件化 | `docs/research/2026-04-01-provider-plugin-architecture.md` | 不做 Open Core；高级 provider 独立包，核心单仓库开源 |
| Phase 7 OHR-Bench 评测 | `docs/plans/phase-7-ohr-bench.md` | 召回已够用，需量化改进时再启动 |
| API 文档 | `docs/plans/2026-03-14-api-documentation.md` | 前端开发前再写 |
| 期刊推荐 | `docs/plans/2026-03-24-journal-recommendation.md` | 数据已就绪，自用功能，优先级低 |
| Query Routing + Library Analysis | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据；Library Analysis 等前端上线后评估 |
| 存量 chunk 清洗 | `docs/plans/2026-05-06-chunk-cleanup-design.md` | DB 已重建；惰性重投影机制有长期价值。原定阅读页做完后继续，阅读页 10-27 放弃，重启条件失效，去留待用户定 |
| 跨查询污染 | — | 同库旧查询论文被新查询召回；待评估 per-query 隔离 / 自动清理 / rerank 阈值 |
| Provenance funnel `citedInAnswer` | — | 剩 A5（解析 LLM 引用标记），可观测性增强 |
| MuPDF stderr 噪声 / Watermark v2 / CLI `dr status` | — | P3–P4，不紧迫 |
| DR evaluator 阈值 | `docs/research/2026-05-12-dr-quality-regression-investigation.md` | 质量回归两轮修复后唯一未修项，不紧迫 |
| DR 方法透明度（Run Manifest 等） | `docs/research/2026-10-24-dr-semaglutide-run-review-and-next-steps.md` §7 | 暂缓，先比较候选方案 |
| Online 快搜速度 | `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5 | 全源 p50 88 s，剩余瓶颈在外部 API 与 Sci-Hub，代码上没有可做的 |
| Docker 兜底分发 | `docs/plans/2026-04-24-deployment-forms-and-defaults.md` | 10-26 起后端托管前端随桌面版进入 CLAUDE.md「进行中」（`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`），Docker 本身仍搁置；重启时 Host 白名单要可配置（容器内绑 `0.0.0.0`）。检索 / 文本处理 native 迁移待评估（`docs/research/2026-04-24-code-protection-and-distribution-strategy.md`） |
| DR 写作上下文膨胀 | `docs/plans/2026-05-07-writer-context-bloat-analysis.md` | 05 月写作占 60 min，10-26 BNCT 完整运行约 16 min；重测后再定是否要 topK 降级 / 摘要模式 |
| 商业模式 | `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md` | 开源 + BYOK + 学术服务订阅；条件（前端完成 + 前 10 用户反馈）未满足 |
| 遥测与日志埋点 | `docs/plans/2026-06-30-backlog-design-notes.md` | 先收集、后加 opt-out；log / trace 取舍与 attrs taxonomy 待统一，暂无紧迫需求 |
| 旧向量库重建前入库回滚 | `docs/plans/2026-10-22-post-july-review-followups.md` | 用户决定暂不处理 |
| 课题反馈学习 | `docs/plans/2026-10-20-feedback-learning-roadmap.md` | 10-26 用户：目前主要通过 agent（MCP）使用，要等真正上手用界面后才知道反馈怎么给。重启条件：开始直接用界面读文献。已定：embedding 为主、TF-IDF 对照；不微调重排模型 |
