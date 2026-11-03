# 回答历史：搜索、手动分组与删除

日期：2026-11-03。状态：基础功能已部署（cc9c62b9），用户要求按 ChatGPT 网页重新设计界面；调研已完成，UI 待改版。

## 用户要求与范围

“支持搜索最近回答，支持将回答手动分组，支持删除回答功能（但不删除相关论文）”；性能优化与其他组件一致。

侧栏“最近回答”保留快搜和 Deep Research，新增搜索框、分组筛选、新建分组；选中分组可改名或删除。每条回答的省略号打开移动与删除操作。删除回答有确认说明；删除分组使回答回到未分组。分组为单层，每条回答最多属于一个手动分组。

## 为什么这样实现

原有侧栏分页返回轻量元数据，但所有已加载行都会挂载，且没有搜索、分类和删除接口。直接在前端筛选已加载内容会遗漏更早的回答；拉取全部回答正文会使网络、内存和渲染开销随历史数量增长。因此筛选交给 SQLite，列表继续分页，使用项目已有的 react-virtuoso 与 memo 行组件。

手动回答分组独立于论文库。复用论文库承担分组会混淆删除语义，并可能影响论文归属。新增 query_groups 与 query_group_members；不重建 queries，成员表每条 query_id 仅一行，分组删除仅级联删除成员关系。删除回答仅删除 queries 及外键级联的 contexts、media、query_filters、dr_events、followups、分组关系。works、library_works、libraries、PDF、向量与论文检索视图均不触碰，DR 的隐藏论文库保留。

## 搜索与性能

- 搜索标题、原问题与回答正文的字面子串；中英文均支持。不搜索追问正文。
- 三个及以上 Unicode 字符走 FTS5 trigram 外部内容索引；一至两个字符用 SQLite instr 扫描。引号转义，百分号和下划线按字面匹配。
- FTS 触发器随新增、删除和实际文本变更同步；status 等变更不更新索引。新库启动创建索引；本机旧回答由一次性 rebuild 建索引，启动不保留迁移。
- 接口只投影历史元数据，不带回答正文、证据或事件。每页 50 条，多读 1 条判断下一页；沿用 limit / offset，排序按 created_at、id 确定。新增覆盖排序的复合索引与分组成员索引。
- 输入防抖 250 ms，输入法组合阶段不发搜索；新条件取消旧请求，旧结果和翻页结果不能覆盖新条件。
- 虚拟列表固定行高 36 px，预渲染邻近 120 px；行组件 memo、稳定 key / 渲染回调，单个操作弹窗按需挂载。筛选输入状态放在侧栏组件，不驱动正文重渲染。
- 保留后台运行状态轮询、后端故障退避与重试。API 拒绝删除仍有回答或追问任务在运行的记录，返回 409，避免后台写回被删记录。

## API 与文件

GET /api/queries 增加 search、groupId（未分组用 ungrouped），仍支持 libraryId、limit、offset。
GET /api/queries/groups 列组；POST 同路径支持 create / rename / delete。
POST /api/queries/:id/group 用 groupId 或 null 移动。
POST /api/queries/:id/delete 删除回答。

后端：Types/QueryHistory.ts、DB/QueryHistoryFts.ts、Services/Query/HistoryRepository.ts、Routes/QueryHistory.ts；扩展 QueryRepository 的现有列表查询。前端：Features/History 下的列表、行组件、数据 hook 与操作弹窗，从 Layout 提取原有历史职责。API 列表增加 groupId，相关测试构造同步。

## 验收

已通过隔离 HTTP / SQLite 验收：标题、问题、回答全文，中英文、单字 / 双字、引号、百分号和下划线；创建 / 改名 / 删除分组，移动与未分组筛选，未知 ID 与输入校验；回答和追问在运行时拒绝删除；索引随更新与删除同步、FTS integrity-check、foreign_key_check。

删除前后核对：回答及六类子记录清空；works、libraries、library_works、evidence_objects、retrieval_views 数量不变；实体 PDF 的 SHA-256 不变。测试在独立数据目录完成，未删除用户回答。

1 万条模拟记录，每条约 2 KB 正文，30 次热查询（本机 SQLite 仓储调用，不含 HTTP / 浏览器）：最新页 p50 / p95 0.12 / 0.18 ms；英文子串 0.26 / 0.37 ms；中文四字 0.16 / 0.17 ms；单字 9.99 / 10.57 ms；未命中 0.08 / 0.15 ms。结果仅适用于该数据规模和正文大小，短词扫描成本随历史正文增大。

前端新增 5 项交互验收：可见 DOM 有界、防抖与迟到结果隔离、筛选取消旧翻页、移动与删除当前回答后跳转、分组 CRUD。原有 4 项历史列表回归同步为虚拟列表环境；小于首屏条数的结果也覆盖。

## 当前状态与下一步

类型检查、lint、243 项全量前端测试与完整构建通过。本机 SQLite 备份后，db:push 仅新增表与索引；为 207 条已有回答一次性 rebuild 全文索引，FTS 完整性与外键检查通过，dist/citemine.js 已重启并提供前后端。

Edge 生产页面验证：中文搜索、新建 / 改名分组、移动回答、按组筛选、删除回答确认说明、取消删除。删除实际效果在隔离数据目录验证；没有删除用户回答。页面截图发现搜索框同时显示原生与自定义清除按钮，改为保留一套按钮及 searchbox 语义；对应 9 项历史交互测试复测。

临时分组及其成员关系已清理，回答恢复未分组。部署及页面验收后逐表行数与部署前一致：queries 207、works 2472、libraries 61、library_works 3510、evidence_objects 130393、retrieval_views 127128、contexts 5017、media 458、dr_events 74134、followups 21；同步表结构与重建索引时设置 payload 哈希不变。

下一步按用户新要求改版界面；未重制安装包。

## 用户视觉与交互修正（同日）

用户要求 ⋯ 改下拉操作菜单，添加 / 移除分组再弹出选组对话框，整体参考所附 ChatGPT 网页截图，并指定用 Safari 实看。已在 Safari 登录页面调查菜单、移至项目二级菜单、分组层级与独立搜索弹层；详见 [调研与改版建议](../research/2026-11-03-answer-history-chatgpt-ui.md)。本轮先调研，未继续修改界面。

改版一并验收：服务端搜索片段、按组延迟加载与分页、弹层焦点交接、菜单 / 弹窗仅按需挂载；修正原分页首屏刷新时边界记录遗漏。删除回答保留论文的范围不变。
