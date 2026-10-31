# 搁置的计划

> 暂时不做、条件满足再重启的事。2026-10-26 从 `CLAUDE.md`「计划状态追踪」移出，原表照搬。重启某项时把它移回 `CLAUDE.md`「进行中」；新搁置的条目加在这里，写清原因或重启条件。明确不做的事在 `CLAUDE.md`「放弃」表。

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| 引用段落的章节编号与完整标题路径 | `docs/research/2026-10-30-source-section-hierarchy-design.md`；现场核对 `docs/reports/2026-10-29-source-section-hierarchy-audit.md` | 10-30 用户决定：实现有些困难，先搁置。全来源调查及添加建议已保留，当前未实施；待用户明确重启时再评估，延续不推算编号、不批量回填存量的决定 |
| 中文注册 / 监管源（ChiCTR / NMPA / CDE） | `docs/plans/2026-10-20-regional-regulatory-databases.md` | 10-20 实测无可用官方查询路径（405 / 412 / JS 挑战）；不注册空 provider，不用 CT.gov China 记录冒充 |
| Cloud-First / Go-to-Market | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`、`docs/plans/2026-03-30-go-to-market-strategy.md` | 04-10 修正：技术架构与多渠道分发仍有参考价值，摩擦漏斗与数据飞轮废弃 |
| Provider 插件化 | `docs/research/2026-04-01-provider-plugin-architecture.md` | 不做 Open Core；高级 provider 独立包，核心单仓库开源 |
| 期刊推荐 | `docs/plans/2026-03-24-journal-recommendation.md` | 数据已就绪，自用功能，优先级低 |
| Query Routing + Library Analysis | `docs/plans/2026-03-24-query-routing-and-library-analysis.md` | Routing 需用户行为数据；Library Analysis 等前端上线后评估 |
| Online 快搜速度 | `docs/reports/2026-10-29-quick-search-trace-review.md`；首轮 `docs/reports/2026-10-29-quick-search-timing-review.md` | 10-29 同题 hybrid 两次成功为 63.901 / 68.399 s；复跑新增 120 向量、无排序超时。另一扩展题 147.382 s 有 30 s 排序超时重试与较慢获取入库；按实际需求观察这些长尾，旧 88.7 s p50 仅作历史基线 |
| 商业模式 | `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md` | 开源 + BYOK + 学术服务订阅；条件（前端完成 + 前 10 用户反馈）未满足 |
| 遥测与日志埋点 | `docs/plans/2026-06-30-backlog-design-notes.md` | 先收集、后加 opt-out；log / trace 取舍与 attrs taxonomy 待统一，暂无紧迫需求 |
| 课题反馈学习 | `docs/plans/2026-10-20-feedback-learning-roadmap.md` | 10-26 用户：目前主要通过 agent（MCP）使用，要等真正上手用界面后才知道反馈怎么给。重启条件：开始直接用界面读文献。已定：embedding 为主、TF-IDF 对照；不微调重排模型 |
| 向量库压缩与 LanceDB 升级（float16、索引分段重建、0.26.2 → 新版） | `docs/research/2026-04-30-lancedb-storage-compression.md` Session 2 | 11-01 用户决定后面再做。向量库 2.5 GB，大头是 4096 维原始向量。float16 实测无损、可减半；升级到 0.40 不用改代码，但收益用户感知不到（向量检索 14.5 → 8.5 ms），代价在打包（可选依赖排除名单、原生库 +73～190 MB、首次启动自动重建索引）。想要的修复（跨索引段的碎片合并、句柄泄漏、旧格式扫描变慢）都在 Lance 15，尚无 LanceDB 版本。重启条件：首个基于 Lance ≥ 15 的 LanceDB 发布满两周，或向量库空间成为问题；届时 float16 与分段重建随升级一起做，按该节检查单执行。降维不做（1024 维前 50 名平均变 16%，质量未知） |
| 带版本号的数据库迁移 | `docs/plans/2026-10-31-schema-single-source.md` | 10-31 用户决定：没有用户之前不写迁移，启动只按 `Schema.ts` 建表，改表结构时同步本机库（`yarn db:push` 或一次性脚本）。重启条件：正式发布、开始有别人的数据，届时引入带版本号的迁移（如 drizzle-kit migrations） |
