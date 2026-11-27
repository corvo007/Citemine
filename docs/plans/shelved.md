# 搁置的计划

> 暂时不做、条件满足再重启的事。2026-10-26 从 `CLAUDE.md`「计划状态追踪」移出，原表照搬。重启某项时把它移回 `CLAUDE.md`「进行中」；新搁置的条目加在这里，写清原因或重启条件。明确不做的事在 `abandoned.md`。

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| Cloud-First / Go-to-Market | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`、`docs/plans/2026-03-30-go-to-market-strategy.md` | 04-10 修正：技术架构与多渠道分发仍有参考价值，摩擦漏斗与数据飞轮废弃 |
| Online 快搜速度 | `docs/reports/2026-10-29-quick-search-trace-review.md`；首轮 `docs/reports/2026-10-29-quick-search-timing-review.md` | 10-29 同题 hybrid 两次成功为 63.901 / 68.399 s；复跑新增 120 向量、无排序超时。另一扩展题 147.382 s 有 30 s 排序超时重试与较慢获取入库；按实际需求观察这些长尾，旧 88.7 s p50 仅作历史基线 |
| 商业模式 | `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md` | 开源 + BYOK + 学术服务订阅；条件（前端完成 + 前 10 用户反馈）未满足 |
| 遥测与日志埋点 | `docs/plans/2026-06-30-backlog-design-notes.md` | 先收集、后加 opt-out；log / trace 取舍与 attrs taxonomy 待统一，暂无紧迫需求 |
| 向量库压缩与 LanceDB 升级（float16、索引分段重建、0.26.2 → 新版） | `docs/research/2026-04-30-lancedb-storage-compression.md` Session 2 | 11-01 用户决定后面再做。向量库 2.5 GB，大头是 4096 维原始向量。float16 实测无损、可减半；升级到 0.40 不用改代码，但收益用户感知不到（向量检索 14.5 → 8.5 ms），代价在打包（可选依赖排除名单、原生库 +73～190 MB、首次启动自动重建索引）。想要的修复（跨索引段的碎片合并、句柄泄漏、旧格式扫描变慢）都在 Lance 15，尚无 LanceDB 版本。重启条件：首个基于 Lance ≥ 15 的 LanceDB 发布满两周，或向量库空间成为问题；届时 float16 与分段重建随升级一起做，按该节检查单执行。降维不做（1024 维前 50 名平均变 16%，质量未知） |
| 写数据库迁移步骤 | `docs/plans/2026-10-31-schema-single-source.md` §6 | 10-31 用户决定没有用户之前不写迁移；11-22 运行器已做好（`src/DB/MigrationRunner.ts`，`PRAGMA user_version`），`src/DB/Migrations.ts` 留空，改表结构照旧直接同步本机库（`yarn db:push` 或一次性脚本）。重启条件：正式发布、开始有别人的数据，届时每次改 `Schema.ts` 追加一步 |
| DR 报告 Graphical Abstract 与机制示意图 | `docs/plans/2026-11-18-dr-graphical-abstract-and-mechanism-figures.md` | 11-18 用户构想并决定先搁置：生图模型 + VLM 核验成本相对现有 DR 单篇费用（`$0.60–$0.91`）过高，且扩散生图在受体构象、通路细节与化学结构上易出现违背溯源原则的科学幻觉。重启条件：DR 基础呈现（Mermaid、`W-25` Box）收敛后，作为报告成稿后的用户按需触发功能立项（蓝图先行、化学结构走 SMILES 确定性渲染、标明概念示意图） |
| 瘦客户端 / 服务端获取层（客户端只取件） | `docs/plans/2026-10-26-thin-client-server-acquisition.md` | 11-23 用户选定完全开源（`docs/plans/2026-11-23-open-source-release.md`）：瘦客户端要从头写多用户服务端并接计费、审计，成本只有商业化才收得回；若转向商业化再启用 |
| 双机接力与跨设备同步（Tailscale 远程 + S3-A 接力同步） | `docs/plans/2026-11-23-multi-device-sync-design.md`（官方托管版与收费：`2026-11-23-hosted-sync-commercial.md`） | 11-23 完成 RDD 调研与两阶段设计，用户决定先搁置、开源后再做。**11-27 阶段 1 单服务器远程部署已实施**（改用前后端可分离 + `CITEMINE_AUTH_TOKEN` Bearer 鉴权与 `CITEMINE_ALLOWED_ORIGINS` CORS、SSE 20s 心跳与 `X-Accel-Buffering: no`、扩展远程 HTTPS + 多连接器注册表、`CITEMINE_URL` 远程 CLI/MCP 及部署说明）。**阶段 2（S3 接力同步与异地备份）仍搁置**：快照 + 二进制差分（SQLite 快照相对基准做 zstd 差分，实测 8 天 +448 篇只传 55 MB；LanceDB 按文件增量；30 Mbps 下日常交接约 20–30 s；拉取按 SQLite → LanceDB → PDF 三段，SQLite 到了就能用，向量后台续传，PDF 默认按需、可选不上传；约 1.5–2 周），按论文打包版不排期；前置是 DR 事件去重落地（已完成）与启用 `Migrations.ts`。重启条件：开源与桌面版正式发布后 |
