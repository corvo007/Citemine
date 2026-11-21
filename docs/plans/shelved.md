# 搁置的计划

> 暂时不做、条件满足再重启的事。2026-10-26 从 `CLAUDE.md`「计划状态追踪」移出，原表照搬。重启某项时把它移回 `CLAUDE.md`「进行中」；新搁置的条目加在这里，写清原因或重启条件。明确不做的事在 `abandoned.md`。

| 计划 | 文档 | 原因 |
| --- | --- | --- |
| Cloud-First / Go-to-Market | `docs/plans/2026-03-29-cloud-first-strategy-pivot.md`、`docs/plans/2026-03-30-go-to-market-strategy.md` | 04-10 修正：技术架构与多渠道分发仍有参考价值，摩擦漏斗与数据飞轮废弃 |
| Provider 插件化 | `docs/research/2026-04-01-provider-plugin-architecture.md` | 04-01 方案的动机（商业 provider 放私有 `providers-pro` 仓库）随「不做 Open Core」消失。11-21 改定重启条件：等开源决定（`CLAUDE.md`「待你决定」第一条，`docs/plans/2026-10-26-thin-client-server-acquisition.md` §4.8）。完全开源：只做方案第 1、2、4 步，把 schema、实现、注册、设置页表单收拢到 provider 自己的文件，降低提 PR 加 provider 的改动面（11-10 加 S2 网页参考文献源改了 13 个文件），不做运行时 loader。部分开源 / 闭源：才需要按包名运行时加载，从磁盘加载本身已有先例（SEA 下 `Lib/Native/Docext.ts` 用 `import(pathToFileURL(...))` 加载 exe 旁的 ESM 包，插件可解压到数据目录后同样加载，需在 CLAUDE.md 动态 import 白名单里加一项），要先解决的是：插件运行时 import 不到打进 SEA 的核心模块，宿主要把 HTTP / 日志 / 重试等能力作为参数注入，插件自带依赖打成单文件；插件配置进不了核心的 Zod 封闭 union，改为宿主按插件自带 schema 单独校验；ESM 模块无法从缓存卸载，「卸载」= 停用 + 重启守护进程；第三方代码在守护进程内能读到用户 API key 与浏览器会话，要签名或隔离 |
| Online 快搜速度 | `docs/reports/2026-10-29-quick-search-trace-review.md`；首轮 `docs/reports/2026-10-29-quick-search-timing-review.md` | 10-29 同题 hybrid 两次成功为 63.901 / 68.399 s；复跑新增 120 向量、无排序超时。另一扩展题 147.382 s 有 30 s 排序超时重试与较慢获取入库；按实际需求观察这些长尾，旧 88.7 s p50 仅作历史基线 |
| 商业模式 | `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md` | 开源 + BYOK + 学术服务订阅；条件（前端完成 + 前 10 用户反馈）未满足 |
| 遥测与日志埋点 | `docs/plans/2026-06-30-backlog-design-notes.md` | 先收集、后加 opt-out；log / trace 取舍与 attrs taxonomy 待统一，暂无紧迫需求 |
| 向量库压缩与 LanceDB 升级（float16、索引分段重建、0.26.2 → 新版） | `docs/research/2026-04-30-lancedb-storage-compression.md` Session 2 | 11-01 用户决定后面再做。向量库 2.5 GB，大头是 4096 维原始向量。float16 实测无损、可减半；升级到 0.40 不用改代码，但收益用户感知不到（向量检索 14.5 → 8.5 ms），代价在打包（可选依赖排除名单、原生库 +73～190 MB、首次启动自动重建索引）。想要的修复（跨索引段的碎片合并、句柄泄漏、旧格式扫描变慢）都在 Lance 15，尚无 LanceDB 版本。重启条件：首个基于 Lance ≥ 15 的 LanceDB 发布满两周，或向量库空间成为问题；届时 float16 与分段重建随升级一起做，按该节检查单执行。降维不做（1024 维前 50 名平均变 16%，质量未知） |
| 带版本号的数据库迁移 | `docs/plans/2026-10-31-schema-single-source.md` | 10-31 用户决定：没有用户之前不写迁移，启动只按 `Schema.ts` 建表，改表结构时同步本机库（`yarn db:push` 或一次性脚本）。重启条件：正式发布、开始有别人的数据，届时引入带版本号的迁移（如 drizzle-kit migrations） |
| DR 报告 Graphical Abstract 与机制示意图 | `docs/plans/2026-11-18-dr-graphical-abstract-and-mechanism-figures.md` | 11-18 用户构想并决定先搁置：生图模型 + VLM 核验成本相对现有 DR 单篇费用（`$0.60–$0.91`）过高，且扩散生图在受体构象、通路细节与化学结构上易出现违背溯源原则的科学幻觉。重启条件：DR 基础呈现（Mermaid、`W-25` Box）收敛后，作为报告成稿后的用户按需触发功能立项（蓝图先行、化学结构走 SMILES 确定性渲染、标明概念示意图） |
