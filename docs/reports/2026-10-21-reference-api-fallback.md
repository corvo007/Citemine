# 参考文献 API 回退修复与验收

日期：2026-10-21。状态：实现、类型检查、lint、构建、接口回放和实际 MCP 验收完成；已重启本地 daemon 使用新构建。

同日后续：被引方向也已增加 S2 → OpenAlex → OpenCitations 回退，见 [被引检索验收](2026-10-21-citing-paper-fallback.md)。下文记录本轮参考文献修复时的状态。

## 问题与修复

起点：`7986d9e8-4ae3-4592-90f6-00d731633428`，DOI `10.1002/smll.202204044`，2022 年 PG–B₄C 双模治疗论文。

S2 的参考文献接口返回 HTTP 200、`data: null`，并说明出版商隐藏了 references 字段。旧代码要求数组，导致 MCP 返回 422 ValidationError；同一论文的正向引用仍可正常查询。

改动：

- S2 接受 nullable data，转为明确的、无需重试的数据不可用错误；正向引用遇到同类返回也使用明确错误。
- 新增共享 `Services/Library/References.ts`：参考文献按 S2 → OpenAlex → Crossref 顺序回退。HTTP/MCP 与 DR 都复用该服务。
- OpenAlex 按 DOI 获取 `referenced_works`，再按 ID 批量读取元数据；Crossref 按登记的参考 DOI 读取元数据，最多三路并发，不用模糊题名匹配代替引用关系。
- 按 DOI／S2 ID／题名去重，保留来源到候选与参考文献缓存；已有小批缓存不截断后续较大请求，网络返回后再检查缓存，避免重复追加。
- 每次回退记录原因。取消信号穿透服务和网络请求。所有来源失败时明确报数据不可用，不写入“零参考文献”缓存。
- 本次回退只作用于反向参考文献；正向被引论文继续使用 S2，不能复用反向缓存。

## 实际 API 核查

Crossref 和 OpenAlex 原始列表各返回 49 条。经规范化与去重，实际 HTTP 请求 `limit=100` 返回 48 篇；返回 DOI 集合与 Crossref 的 48 个唯一参考 DOI 完全一致，缓存为 48 行、来源 openalex。

第一轮真实 MCP `get_references(references, limit=5)` 成功，约 1.4 秒；该时间是本次单次观察。Crossref 单独实测前五个 DOI 时四个元数据查询成功、一个遇到 HTTP 429，因此保留为次级回退，不宣称它始终返回完整列表。

资料：[Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)、[Crossref 无需注册即可访问](https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/)、[OpenAlex 引用查询说明](https://help.openalex.org/how-to/api-recipes/)。本次两源在当前环境无需新增凭证即可访问；不据此保证其他环境、未来配额或所有论文的覆盖率。

## 验证

- `yarn typecheck`、本次修改源文件的 ESLint、`yarn build` 通过。
- 既有 `scripts/test-s2-citation-auth.ts`：11 项通过，包含凭证回退、限流、服务器错误和取消。
- 新增 `scripts/validate-reference-fallback.ts`：使用临时 SQLite、真实 HTTP 路由／DR 工具／候选缓存，以及确定性的外部响应，验证 S2 null → OpenAlex、OpenAlex 失败 → Crossref、缓存扩容去重、候选可回取、全部不可用、取消、正向引用隔离。五组回放通过。
- 独立 MCP 黑盒验收：两个方向各返回五条；选中 Mortensen 等（2005），DOI `10.1016/j.apradiso.2005.08.003`，通过 candidateId 加入 BNCT Research Map。新 paperId 为 `online-1792554510332-0-77nn`，工具报告 full-text，限定论文检索返回三条证据，回读 chunk 21 成功；objectId `ctx-57d3a878b573`。未切换活动库。
- 验收原始反馈：工具间 ID 衔接清楚；部分引用卡显示 `0 cit`，无法由该展示区分真实零被引和缺失元数据。这是既有格式／缓存信息限制，本次没有将其作为引用质量判断。

## 使用边界

外部回退需要本地起点论文有 DOI；只含 S2 ID 的论文仍可走 S2。每次最多返回 100 篇。Crossref 当前只解析带 DOI 的参考条目；无法取得元数据的条目会记录警告。返回数量不代表论文完整参考文献总数，也不代表与用户问题相关的论文数量。

本次未修改模型、嵌入索引或普通快搜的自动引用扩展策略。后续若需要更大引用集合或无 DOI 参考条目，应另行评估分页与身份解析；当前没有承诺这些扩展。
