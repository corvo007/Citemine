# 领域数据库扩展实施

用户授权：补齐 CT.gov / FDA 分页和完整续读；jRCT 接入 MCP/CLI/DR 查询、引用、恢复；其余已调研数据库全部接入。不运行完整 DR 研究测试。

范围：jRCT、PMDA、UniProt、HPA、PubChem、ChEMBL、Reactome、GEO、Open Targets。以前调研清单中未经本轮核查的付费/专利来源不在此次范围。

## 实施顺序

1. CT.gov 搜索总数和游标、完整原始记录保留及按章节续读；FDA SPL 候选分页、章节完整续读。
2. jRCT 官方 HTML 搜索与详情，注册 ID、来源、版本和冻结快照。
3. 统一数据库记录的搜索/读取接口接 MCP、CLI、DR 证据 registry、Writer 引用和恢复。按 source 保留不同数据含义，不冒充论文或 NCT。
4. 其余八源按上一轮验证端点接入；保留实体、物种、原始内容、实验条件及关联出处。
5. 真实接口、CLI/MCP 黑盒、隔离引用组装/持久化/恢复验证；不启动 LLM DR run。

## 约束

- 保留用户已有改动、文献库、模型与索引。
- 搜索与详情从同一 Provider 进入各入口；取消/错误不转为空结果。
- 内容分页绑定记录哈希；旧快照字段缺失明确提示，不能偷偷刷新旧报告。
- 新来源以支持过的官方接口和明确查询范围为限，不宣称全库镜像。
- 每批 tsc、修改文件 lint、相关真实回归通过后本地提交。

状态：2026-10-20 已实现并接入日常打包入口。CT.gov / FDA 原有真实回归 40/40；隔离的 jRCT 引用、数据库持久化/恢复及完整文本续读 10/10。独立 agent 通过新建 MCP 会话完成首轮 21 次、最终版 9 次调用，验证章节索引、搜索/文本/底层证据分页和错误游标拒绝。未运行 LLM DR 研究。

实现及实测边界见 [验收与使用说明](../research/2026-10-20-domain-database-integration-acceptance.md)。官方 OpenAI / Anthropic 源码借鉴见 [bioscience plugin 调研](../research/2026-10-19-official-bioscience-plugin-review.md)。

已处理的真实接口问题：jRCT 需要明确 HTML Accept；PMDA 页面 UTF-16 编码及大写 HREF；HPA 需请求 Ensembl 列；ChEMBL 需区分 UniProt accession 和基因符号。Open Targets 大记录按 50 行续读，分开数据页与文本页，并保留每页快照身份。

后续独立范围（本次未启动）：LLM DR 路由/综述质量验证；PMDA 全站药名发现；GEO 表达矩阵分析。HPA/Open Targets 端点未提供 release version，当前保留 null 和获取时间；CT.gov 部分后续页不提供 totalCount，调用者需保留首屏总数。现有接口按已验证的查询范围提供服务，不将这些边界表述为全库完整接入。
