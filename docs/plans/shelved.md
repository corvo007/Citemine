# 搁置的计划

> 暂时不做、条件满足再重启的事。2026-10-26 从 `CLAUDE.md`「计划状态追踪」移出，原表照搬。重启某项时把它移回 `CLAUDE.md`「进行中」；新搁置的条目加在这里，写清原因或重启条件。明确不做的事在 `CLAUDE.md`「放弃」表。

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| 中文注册 / 监管源（ChiCTR / NMPA / CDE） | `docs/plans/2026-10-20-regional-regulatory-databases.md` | 10-20 实测无可用官方查询路径（405 / 412 / JS 挑战）；不注册空 provider，不用 CT.gov China 记录冒充 |
| Cloud-First / Go-to-Market | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`、`docs/plans/2026-03-30-go-to-market-strategy.md` | 04-10 修正：技术架构与多渠道分发仍有参考价值，摩擦漏斗与数据飞轮废弃 |
| Provider 插件化 | `docs/research/2026-04-01-provider-plugin-architecture.md` | 不做 Open Core；高级 provider 独立包，核心单仓库开源 |
| 期刊推荐 | `docs/plans/2026-03-24-journal-recommendation.md` | 数据已就绪，自用功能，优先级低 |
| Query Routing + Library Analysis | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据；Library Analysis 等前端上线后评估 |
| DR evaluator 阈值 | `docs/research/2026-05-12-dr-quality-regression-investigation.md` | 质量回归两轮修复后唯一未修项，不紧迫 |
| DR 方法透明度（Run Manifest 等） | `docs/reports/2026-10-29-dr-method-transparency-audit.md`；原始需求 `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md` §7 | 部分已实现：来源台账、跨续跑状态、研究笔记、最终引用审计及可用性披露；剩逐次检索 / 获取 / 选择的完整档案、study-unit 汇总与统一导出暂缓，承载方案待定 |
| Online 快搜速度 | `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5 | 全源 p50 88 s，剩余瓶颈在外部 API 与 Sci-Hub，代码上没有可做的 |
| 检索 / 文本处理 native 迁移 | `docs/research/2026-04-24-code-protection-and-distribution-strategy.md` | 独立待评估；OCR 核心已有 C++ docext。Docker 于 10-27 单独重启，见 CLAUDE.md「进行中」 |
| 商业模式 | `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md` | 开源 + BYOK + 学术服务订阅；条件（前端完成 + 前 10 用户反馈）未满足 |
| 遥测与日志埋点 | `docs/plans/2026-06-30-backlog-design-notes.md` | 先收集、后加 opt-out；log / trace 取舍与 attrs taxonomy 待统一，暂无紧迫需求 |
| 课题反馈学习 | `docs/plans/2026-10-20-feedback-learning-roadmap.md` | 10-26 用户：目前主要通过 agent（MCP）使用，要等真正上手用界面后才知道反馈怎么给。重启条件：开始直接用界面读文献。已定：embedding 为主、TF-IDF 对照；不微调重排模型 |
