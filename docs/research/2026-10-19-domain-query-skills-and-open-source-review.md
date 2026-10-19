# 数据库查询：skill、MCP 与开源实现复核

日期：2026-10-19（JST）。目的：将外部成熟设计落实到 CiteMine 的数据库查询质量。本文按消费组件组织结论；来源版本固定，区分实测、代码观察和拟议工作。

## 1. 本轮结论

1. 用户指出 jRCT 浏览器可访问，复核确认正确。此前请求头优先接受 JSON，造成所测详情 URL 返回 500；明确请求 HTML 后，同客户端得到 200 和正确研究内容。轻量 HTML 获取可行，尚未完成产品接入。
2. 已修复 FAERS 成分检索字段漏检：semaglutide 的 2024 年窗口从无匹配变为 14,310 条报告记录。成分用 substance_name，品牌/产品保持各自范围，旧查询快照可恢复且缓存身份不同。
3. 独立 MCP 验收进一步发现“无法识别药名”被显示为“无匹配报告”。已将 API/MCP 与 DR 的身份失败统一为明确错误：未执行 FAERS 查询，提示检查名称。最终验收见下文。
4. 下一步最有价值的是完整读取、查询覆盖说明、按需领域指南和原始证据追溯。新数据库按真实科研问题接入；仍沿用当前按类型冻结证据的设计。

## 2. 核对过哪些实现

官方文档代表公开接口及设计建议，不能据此宣称了解 ChatGPT、Claude、Gemini 服务端的私有研究实现。

| 来源 | 核对内容 | 代码/架构参考价值 | 领域知识参考价值 |
|---|---|---|---|
| [OpenAI MCP 指南](https://developers.openai.com/api/docs/mcp) | search/fetch、稳定 ID、canonical URL 和引用 | 高：定位与读取分工清楚 | 通用检索契约，未提供生命科学数据语义 |
| [Anthropic 工具设计](https://www.anthropic.com/engineering/writing-tools-for-agents) | 工具边界、简明/详细响应、真实任务评估、错误反馈 | 高：减少重复工具，检验使用效果 | 强调可解释结果；不替代数据库领域指南 |
| [Gemini CLI skill 指南](https://geminicli.com/docs/cli/skills-best-practices/) | 按需加载 SKILL 和引用资料、明确触发范围 | 高：避免每次塞入全部源的说明 | 适合承载物种、实验、计数口径等源特定知识 |
| K-Dense scientific-agent-skills | database-lookup 及 FDA、CT.gov、ChEMBL、HPA 参考 | 中：主要是 skill 与示例，不能直接当生产客户端 | 高：检索范围、计数核对、分页、字段出处、单位与实验条件 |
| BioMCP | 当前 Rust openFDA 源码、MCP 文档及 FAERS 修复记录 | 高：实体/章节读取、面向问题的工具 | 中高：强调来源覆盖、报告口径；404 解释须重新验证 |
| ToolUniverse | openFDA 聚合与缓存、CT.gov 分页源码 | 高：分页契约、有限缓存、请求去重 | 中高：聚合桶基数、缺字段、计数语义；宽匹配策略需约束 |

固定版本及许可（本地保存元数据和选定源码）：

- [K-Dense database-lookup](https://github.com/K-Dense-AI/scientific-agent-skills/blob/593377bb048752abb0152deab9fbb1083a6087df/skills/database-lookup/SKILL.md)，MIT，`593377bb048752abb0152deab9fbb1083a6087df`。
- [BioMCP openFDA](https://github.com/genomoncology/biomcp/blob/1824a556a3cec296493cb561beb52a382db1ec41/src/sources/openfda.rs)，MIT，`1824a556a3cec296493cb561beb52a382db1ec41`。
- [ToolUniverse openFDA](https://github.com/mims-harvard/ToolUniverse/blob/265848d91a74450156f20c7a717c632a656e2ee9/src/tooluniverse/openfda_adv_tool.py)，Apache-2.0，`265848d91a74450156f20c7a717c632a656e2ee9`。

本轮阅读与验证，没有安装这些项目，也没有执行其代码。产品修复使用 CiteMine 现有 TypeScript 客户端，不引入额外运行时。

## 3. Researcher：先界定问题，再挑来源

吸收 K-Dense 的 retrieval contract：问题首先明确实体、物种、时间、证据角色，以及目标是发现候选还是穷尽指定范围。程序校验物种/ID/参数，模型负责决定哪些证据足以回答问题。

- 查询人类 LAT1 与小鼠 Slc7a5，分别保留 taxon 与 accession；不能仅按基因名跨库合并。
- 查询 BPA，先核对结构、立体化学和同位素；PubChem 母体记录不能证明实验制剂的 ¹⁰B 富集比例。
- 查询“LAT1 运输 BPA 的机制”，优先 UniProt→ChEMBL assay→原始论文；HPA 提供人体表达背景。FAERS、注册试验只在相关临床问题出现时启用。
- 查询“日本有哪些 BNCT 注册研究”，使用 jRCT，并以注册 ID 与关联 NCT/论文去重。单一 BNCT 字符串的结果总数不等于全球试验数。

接入方式：给 Researcher 按任务加载简短来源指南，详细字段和示例按需读取。共享同一来源说明给独立 MCP 用户，避免只有 DR prompt 知道如何使用工具。具体指南加载工具尚未实现。

## 4. Provider/API/MCP：使结果可完整读取、可判断覆盖范围

结合 OpenAI 的 search/fetch 与 ToolUniverse 的 CT.gov 分页，保留现有工具命名，扩展能力：

- 搜索返回候选、上游总数、实际返回数、nextCursor、筛选条件和查询时间。只有读完所有页并去重后，才能宣称覆盖当前检索范围。
- 详情提供章节选择和续读；摘要减少初次上下文，正文可完整读回。分组、时间点、单位、统计条件随数据同行。
- 统一区分身份无法解析、查询范围内无匹配、上游故障、限流、部分结果。404 需检查响应体；不能直接解释成“药物不存在”。
- 无匹配响应也应包含已执行查询的实体、字段、日期、来源链接。身份解析失败则明确没有执行上游统计查询，不能伪造查询出处。
- 429/超时不缓存为空；遵循 Retry-After，取消信号贯穿。跨运行缓存按来源、实体、过滤、版本和页码区分，并有 TTL 与大小上限。

当前 CiteMine 已有 run-scoped 请求合并与冻结快照。ToolUniverse 的有限 TTL 缓存可供以后跨运行复用参考；其源码也明确并发 miss 并非 single-flight，不能把注释中的顺序请求收益当成本项目已测得收益。

**已落实的 FAERS 修复：** 单成分 IN 使用 base 与相关 PIN 名称的 substance exact 查询；明确 PIN 仍只查该精确成分；brand/product 不扩大为成分。所有总数、严重、死亡、反应聚合共享同一查询基线。历史 generic_name 快照保持可解析；字段已参与缓存哈希，自动避免新旧查询复用。

**复验后补齐：** 已解析药名的空结果也保留 identity、query、sourceUrls，返回零匹配快照；subset 为同范围空父集的推论，不额外调用计数接口。格式器明确这一点；数据集更新时间不可得则显示 n/a。它可被恢复和引用为“指定范围内未检出”，不代表没有不良事件或没有风险。

**仍待落实：** CT.gov 总数/续页、详情续读，FDA 候选分页/章节续读。这些是已确认缺口，验收条件在第 8 节。

## 5. Evaluator / Writer：把来源数量与独立证据分开

领域指南应让模型保留可解释条件：ChEMBL 中 Km、IC50、Vmax 分别处理，单位归一化仍保留原值及关系符；HPA 的 RNA、蛋白与不同样本分开；Open Targets 的关联分数下钻至具体证据类型与原论文。

程序维护 stable ID、物种、版本、访问时间、原始 URL、查询条件、原始响应哈希和上游 PMID/DOI。Writer 引用已冻结记录；Evaluator 对数据库条目与其引用的同一实验去重。多库转载一项研究只增加来源可追溯性，不增加独立重复实验数。

FAERS 明示 receipt date 与 event onset 的区别，harmonization 不覆盖全部记录。Top reaction 桶可重叠，不能相加当作全部独立患者；计数不具备暴露人数分母。本次格式器已补充覆盖和日期说明；跨库研究单元去重仍是新源接入时的验收项。

## 6. jRCT：用户观察及控制变量复测

Edge 中 BNCT 检索返回 22 条记录，点击打开 [jRCTs051220019](https://jrct.mhlw.go.jp/latest-detail/jRCTs051220019)。可见首次公开日期 2022-04-28、最新公开日期 2025-09-26、Phase 2、募集終了，以及再发恶性胶质瘤 BNCT 早期反应的 PET 研究标题。

同一客户端、URL 和 User-Agent，仅改变 Accept 请求头：

| Accept | 状态 | 内容 |
|---|---:|---|
| application/json, text/html;q=0.9,*/*;q=0.8 | 500 | 96 字节 JSON 错误 |
| text/html | 200 | 129,863 字节 HTML，包含正确研究记录 |

这支持“所测页面的内容协商导致失败”的判断。没有导出 Cookie，也没有修改浏览器授权。不能将单条成功扩展成所有页面、翻页和字段解析已通过。

拟议接入：HTML 搜索→注册 ID→详情字段→冻结 HTML 哈希与结构化记录→DR 引用。字段缺失或页面结构改变时显式返回部分结果/解析失败；优先稳定登记号，记录更新日期及历史链接。先做用户指定问题的有限查询，避免未经许可的全站采集。未发现可据本轮证据认定为稳定公开的 REST API。

来源使用范围分别核对 [jRCT](https://jrct.mhlw.go.jp/) 和 [rctportal 条款](https://rctportal.mhlw.go.jp/agreement)，两站不能互相代替。PMDA 继续按产品、文档类型、日期和页码获取审评 PDF。

## 7. 外部实现也需要批判性验证

- BioMCP 的 FAERS 修复记录讨论 404 与空结果。HTTP 404/NOT_FOUND 只说明该查询无匹配；本轮 semaglutide 对照已证明换字段会得到记录，不能推出该药未被 FDA 数据覆盖。
- ToolUniverse 部分 FAERS 查询合并 raw medicinalproduct/generic/brand 名称，可扩大覆盖，但改变统计范围。CiteMine 本轮保留 RxNorm 明确身份下的 exact scope；额外宽检索需单独标明，不能静默合并。
- ToolUniverse CT.gov 源码支持 next_page_token，但详情提取 primaryOutcomes 使用 `[:5]`。借鉴它的分页，同时保持“省略后能读回”的 CiteMine 验收要求。
- K-Dense CT.gov 示例使用竖线分隔状态；CiteMine 使用逗号。本轮两种语法均获 200，不能凭示例差异就判现有客户端错误。
- 历史生态报告中“FAERS 无人实现”的判断已过时：此次固定版本的 BioMCP/ToolUniverse 都包含实现。无需为过去的竞争判断继续重复造功能。

## 8. 按消费者分配的实施与验收

| 优先级 | 消费者与任务 | 完成标准 | 当前状态 |
|---|---|---|---|
| P0 | FAERS Provider + API/MCP + DR | semaglutide 阳性、品牌范围不变、旧快照兼容、未知药名明确报错、空结果可追溯 | 已修改，验收记录见下节 |
| P0 | CT.gov/FDA 的 MCP 与 DR 读取工具 | 遍历搜索页、读取全部指定章节、返回总数与覆盖状态 | 已确认缺口，待实施 |
| P1 | Researcher 来源指南 | 机制问题选蛋白/活性源，临床问题选注册/监管源；含真实负例 | 本文已蒸馏规则，运行时加载待实施 |
| P1 | UniProt→HPA→PubChem→ChEMBL Provider | LAT1/BPA 全链路、物种与化学身份消歧、assay 原文回读、引用恢复 | 直接 API 样本已验证，产品接入待实施 |
| P1 日本需求 | jRCT/PMDA Provider 与引用卡片 | 日文搜索/翻页、注册字段与版本、监管 PDF 页码可追溯 | jRCT HTML / PMDA PDF 获取已验证，解析与引用待实施 |
| P2 | Evaluator/Writer + Reactome/GEO/Open Targets | 证据角色、研究单元去重、关联证据下钻、缺失明确显示 | 接入方案已记录，待实施 |

每个批次复用现有 Providers/Domain、DomainEvidenceStore、API/MCP 和 DR Tools，不先建通用插件市场或全库镜像。新源按纵向链路验收：查询→实体→详情→快照→引用→恢复→独立 MCP 使用。真实研究问题的覆盖、误用、引用正确性与成本一起比较；工具数量不作为成功指标。

## 9. 验证与证据

- tsc --noEmit 通过；本次修改的源文件 lint 通过。全仓 lint 为 88 errors / 2 warnings，位于本次未改文件，未将全仓状态表述为通过。
- 真实 API 检查 23/23 通过；隔离 DR fixture 检查 37/37 通过，含新旧查询身份隔离、旧快照与零匹配快照恢复。源码已提交 `e9be281`，打包后更新日常服务，未变更用户检索模型、索引或插件权限。
- 首轮独立 MCP：semaglutide、Lipitor、无效日期通过；未知药名失败。第二轮确认未知名已修复，但未来日期空结果缺少 provenance；据此补齐空快照并继续复验。详细反馈保留每轮原始结果。
- 最终独立 MCP 三项通过：aspirin 2099 空结果完整范围/出处、未知药名明确错误、semaglutide 2024 阳性对照。semaglutide 记录数为 14,310，严重记录 7,523、死亡结局记录 286；这些是报告记录计数。未人为诱发上游服务故障，不把本轮通过解释为已验证所有故障路径。
- 日常启动入口 `outputs/citemine` 已使用新 bundle；更新前确认无活动查询和待下载任务。最终健康检查 ok，浏览器 Connector 保持 paired/connected、pending=0。现有长期 MCP 进程会继续代理新版服务；新建 MCP 进程同时加载新版格式器。
- 原始证据目录：[domain-db-ecosystem-20261019](/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/outputs/domain-db-ecosystem-20261019)。包括 jRCT 浏览器 DOM/截图、HTML/JSON Accept 对照、仓库 SHA/源码、真实回归日志与 MCP 黑盒结果。

未重新运行付费 LLM 的完整 DR，对新增来源也未声称完成接入。完整数据库矩阵、样本及分阶段工期见 [数据库复核与接入方案](2026-10-19-domain-database-revalidation-and-integration.md)。
