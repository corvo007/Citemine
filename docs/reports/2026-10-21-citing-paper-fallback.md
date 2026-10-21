# 被引检索三源回退验收

日期：2026-10-21。范围：HTTP/MCP 与 DeepResearch 的 get_references(direction=citations)。状态：已实现、通过回放与真实接口验证，已更新本地 daemon，独立 MCP 验收通过。

## 变更与原因

旧路径在 HTTP 与 DR 内分别直接调用 S2，没有其他被引来源。现在两处统一调用 getPaperCitations：

1. S2 正常返回非空列表时直接使用。
2. S2 返回 null、空数组或请求失败时尝试 OpenAlex：DOI → OpenAlex work ID → cites 过滤查询。
3. OpenAlex 也无结果或失败时尝试 OpenCitations Index V2 的 citations/doi 接口；提取引用方 DOI，经现有 Crossref 精确 DOI 查询补齐元数据，最多三路并发。

结果保留 sources；OpenCitations 候选标记 opencitations + crossref，分别对应引用关系和元数据。按 DOI／S2 ID／题名去重。被引查询不读写反向参考文献缓存，取消后不再启动下一源。所有源失败时明确报数据不可用；所有源成功但均为空时才返回空列表。

参考文献仍按 S2 → OpenAlex → Crossref 回退。普通搜索的引用扩展策略未改变。此次为顺序回退，不是多源并集合并。

## 验证

- 类型检查、变更源文件 ESLint、构建通过；原 S2 凭证回退回归 11 项全部通过。
- scripts/validate-reference-fallback.ts：临时 SQLite、真实 HTTP/DR 编排与候选缓存，外部 HTTP 使用确定性响应。验证旧参考文献链，以及被引的 S2 null／空／403 → OpenAlex、前两源失败 → OpenCitations、重复关系去重、候选回取、缓存方向隔离、全部空／失败、缺 DOI 元数据、取消和论文不存在。
- scripts/validate-live-citation-fallback.ts：隔离数据库中仅注入前序源失败，回退源与 Crossref 均真实联网，验证 HTTP 与 DR 两条入口。未改用户配置或论文。

实测起点 DOI：10.1002/smll.202204044。

| 回退来源 | HTTP limit=5 | DR limit=3 |
| --- | --- | --- |
| OpenAlex | 5 篇，1.92 秒 | 3 篇，1.70 秒 |
| OpenCitations + Crossref | 5 篇，2.16 秒 | 3 篇，1.53 秒 |

时间为本轮单次观察，前序失败是注入的，不包含真实 S2 超时／重试等待，不作为完整线上延迟基准。OpenCitations 返回的示例：10.1039/d5ra00734h、10.1186/s12645-025-00324-3；候选 ID 可回取，标题／DOI／来源保留。

## 独立 MCP 黑盒验收

独立 agent 未读源码，仅通过 MCP：种子被引返回 5 条、参考文献返回 3 条；从被引选择《Nanocarrier Strategies for Boron Drug Delivery in BNCT》（DOI 10.3390/mi17070846）加入 BNCT Research Map，工具报告 full-text。paperId 为 online-1792555457173-0-qbsl。限定该论文检索返回 3 条证据，回读 chunk 34／objectId ctx-952a8e7ea1fc 与检索内容一致。

研究笔记：该综述第 5.3 节将聚甘油修饰、¹⁰B 富集碳化硼纳米颗粒列为兼具 BNCT 和光热治疗用途的载体，并概述 Wang 等 2022 年工作。本次回读属于综述转述，未提供该体系的具体剂量、硼浓度、样本量或统计结果，不能据此量化效果。

原始反馈：所有工具调用成功；BNCT Research Map 从 355 增至 356 篇，活动库保持 lib-33696697aeb5。MCP 文本显示 candidateId／DOI（部分有 S2 ID），未显示 sources，故独立 agent 无法仅凭展示确认回退来源；回退来源由前述隔离 HTTP/DR 验证及服务日志确认。MCP 中来源展示沿用现有格式，本次没有扩展。另对 bnct3-PMC4069218 实测被引 limit=3，成功返回 3 条。

## 边界与来源

OpenAlex 和 OpenCitations 回退需要种子论文 DOI；只有 S2 ID 时仍只能走 S2。每次最多返回 100 篇。OpenCitations 当前只补齐有 DOI 的引用方；Crossref 部分元数据失败会记录警告并返回成功部分，全部失败会报错。数量不保证穷尽全部被引，也不代表问题相关性。

本轮匿名 OpenCitations 请求成功。官方文档鼓励 token，token 页面也明确说明非强制；本次未注册账号、申请 token 或增加凭证配置。外部 API 的覆盖、配额和可用性仍影响结果。

资料：[OpenAlex 引用查询](https://help.openalex.org/how-to/api-recipes/)、[OpenCitations Index V2](https://api.opencitations.net/index/v2)、[OpenCitations token 说明](https://opencitations.net/accesstoken/)。
