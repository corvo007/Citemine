# CiteMine 仓库审查与复核

两轮审查均以 `main` 的 `76380914` 为基准。发版前优先处理论文入库完整性、遥测隐私、DR 正文缺失与任务恢复问题。

- [2026-12-14 二次审查报告](2026-12-14-codex.md) 核对全部 615 个编号，逐项复核去重后的 31 项 P1，建议保留 12 项、下调 19 项，另发现 2 项 P1。P2 和 P3 按风险抽查，尚未逐项复验。
- [2026-12-13 原审汇总与简版](2026-12-13-summary.md) 保留当时的分级、修复建议与待决事项。
- [原审逐项核对表](00-verdicts.md) 按问题编号查阅原审结论、重复项及定级依据。
- [2026-12-18 修复交付记录](fixes-2026-12-18/PLAN.md) 归档第 1 至第 6 批（除 TEL-01/02 外）共 18 份子任务交付报告、验收结论与实现决定。

## 原审完整报告

以下 33 份分报告保留原文及文件名。原文中的临时路径仅反映原审环境，源码行号以审查版本为准。

- [01 DR 代理循环与任务编排](01-dr-agent-loop.md)
- [02 DR 工具与证据存储](02-dr-tools-evidence.md)
- [03 DR 写作、审稿与评估](03-dr-writer.md)
- [04 快搜、追问与 DR 提示词](04-prompts.md)
- [05 报告组装与引用处理](05-lib-report.md)
- [06 快速搜索与本地检索](06-quick-search-core.md)
- [07 证据判读、运行记录、回放与追问](07-rationale-repo-followup.md)
- [08 证据、查询与论文处理函数](08-lib-evidence-query-paper.md)
- [09 在线搜索、候选排序与获取名额](09-online-search.md)
- [10 论文下载、全文获取与 OCR 调度](10-ingestion-pipeline.md)
- [11 向量写入、内容存储、重新抽取与重建索引](11-ingestion-embedding.md)
- [12 本地 PDF 抽取与远程 OCR](12-ocr-extractor.md)
- [13 OCR 版面与表格后处理](13-ocr-postprocess.md)
- [14 出版商全文、HTML 清洗与 PDF 来源](14-fulltext-pdfsource.md)
- [15 药品监管与标签数据库](15-domain-regulatory.md)
- [16 临床试验与生命科学数据库](16-domain-clinical-science.md)
- [17 文献搜索源、外部客户端、元数据与参考文献](17-search-clients.md)
- [18 模型提供方、能力表、注册与设置](18-models-settings.md)
- [19 并发控制、错误类型与公共基础模块](19-lib-infra.md)
- [20 守护进程、服务启动与桌面版更新](20-server-desktop.md)
- [21 HTTP 路由、请求响应类型与 API 文档](21-routes-types.md)
- [22 MCP、文献库与 Zotero 同步](22-mcp-library-zotero.md)
- [23 数据库结构、迁移与查询](23-db-repositories.md)
- [24 遥测、故障上报、反馈与语篇标签](24-telemetry-discourse.md)
- [25 浏览器连接器与本地模型下载](25-connector-localmodels.md)
- [26 前端 DR 页面、全局状态与 SSE 事件](26-fe-dr-stores-sse.md)
- [27 前端快搜、追问与通用组件](27-fe-search-components.md)
- [28 前端设置、引导、API 客户端与平台通信](28-fe-settings-onboarding.md)
- [29 前端论文库、功能模块与国际化](29-fe-papers-features-i18n.md)
- [30 构建、打包、发布与持续集成](30-build-ci.md)
- [31 全仓编码规范检查](31-forbidden-patterns.md)
- [32 架构分层、依赖方向与重复实现](32-architecture-duplication.md)
- [33 取消信号传递与并发控制](33-abort-concurrency.md)
