# 库作为标签：界面与数据模型两步走

**日期**：2026-10-25
**状态**：第一步已实施（界面层）；第二步待用户拍板

**10-27 后续**：取消 CLI / MCP 与守护进程全局当前库已单列为下一步，见 [取消全局当前库](2026-10-27-remove-global-active-library.md)。纯全库查询允许空库归属随该任务迁移；DR 运行标签及允许无库论文仍属本文件第二步，待实施范围另行确认。

## 为什么

2026-04-30 的 Tag 模型已经把论文做成全局唯一、库是贴在论文上的标签。界面却一直按「当前库」组织：侧边栏一个全局切换器，论文库、最近查询、快搜范围、上传去向全跟着它走。到 10-25 库里有 51 个库，其中 41 个是 Deep Research 每跑一次自动建的（同一问题重跑一次就多一个），2,119 篇论文里 462 篇同时属于多个库。于是「当前库」成了负担：想看一篇论文要先记起它是哪次运行带进来的，切库前看不到别的库的查询，重跑一次 DR 切换器就多一项。

用户心智是「我有一个论文库，若干主题贴在论文上」（第一原则 6）。界面应当跟上模型。

## 第一步（10-25 已实施）：只改展示与选择点

用户决定：库切换器不再是全局状态，改为「上传或查询时需要选择」；选择时区分用户创建与 DR 创建，用户创建优先显示。

| 位置 | 之前 | 现在 |
| --- | --- | --- |
| 侧边栏 | 全局库切换器 | 去掉；最近查询跨库列出，每条带所在库的小标签（全库查询标「全部」） |
| 论文库页 | 只列当前库 | 默认全部论文，每行带库标签，筛选面板加「按库筛选」；统计跟随筛选 |
| 上传 | 入当前库 | 上传面板里选「上传到」，默认上次选的库，否则最近的用户库 |
| 论文详情 | 一个「移除」按钮 | 「所属库」标签各带移除，只从那个库摘掉标签 |
| 快搜 | 本库 = 当前库 | 输入框里选「检索范围」：全部论文或某个库；混合 / 在线模式且范围为全部时再选「新论文入库到」 |
| DR | 每次建库 | 不变（第二步处理） |

后端配套：`libraries.origin`（`user` / `deep_research`，按 `DR: ` 前缀回填）；`GET /api/papers`、`/stats`、`/:id`、`/:id/pdf` 不带 `libraryId` 即为全库，列表每篇带 `libraryIds`；`POST /api/queries` 接受 `libraryId: null`（全库）与 `ingestLibraryId`，查询行记 `library_scope`；执行器的 FTS / 实体 FTS / ANN / 语言分布 / 计数按库列表取。CLI 与 MCP 仍走守护进程的「当前库」，`switch_library` 语义不变。

实现：`frontend/src/Lib/Libraries.ts`（分组、短名、记忆的目标库）、`frontend/src/Components/LibraryPicker.tsx`、`Layout.tsx`、`PapersPage.tsx`、`SearchPage.tsx`、`Papers/List.tsx`、`Papers/Detail.tsx`；后端 `Services/Library/PaperRepository.ts`、`Routes/Papers.ts`、`Routes/Queries.ts`、`Services/Query/QueryExecutor.ts`、`Services/Query/LocalRetrieval.ts`、`DB/Schema.ts`、`DB/Seed.ts`。

## 第二步（待拍板）：改数据模型

目标：DR 运行不再建库，而是给带进来的论文打「运行标签」；允许论文不属于任何库；查询可以不属于库。

这一步牵涉前提漂移（第一原则 20）。以下代码都默认「每篇论文至少属于一个库」或「每个查询属于一个库」，改之前逐条核对：

- 启动时的孤儿清理：`deleteLibrary` 之后没有任何库归属的论文会被删除。允许无库论文后这条必须改为只清理显式删除的论文，否则「全部」视图下摘掉最后一个标签等于删论文。
- `queries.library_id NOT NULL DEFAULT 'default' REFERENCES libraries`：全库查询现在借 `library_scope='all'` 并把 `library_id` 记为入库目标。10-27 将纯全库查询允许 NULL 的局部迁移拆入 [取消全局当前库](2026-10-27-remove-global-active-library.md)，其余运行标签和无库论文模型继续在本文件追踪。
- `ResearchLibrary.ts` 的 `prepareResearchLibrary`、`Orchestrator.ts` 的论文集与全库检索编排、`resumeFrom.libraryId`。
- MCP / CLI 的共享「当前库」语义已拆入取消全局当前库任务；本文件第二步继续核对这些工具对运行标签、无库论文的处理。
- 按库统计、`getLibraryWorkCount`、`getLanguageDistribution` 的调用方。
- Zotero 同步按库记录游标（`zotero_sync_version`、`zotero_server_id`）。
- 重跑同一问题的 DR 现在会建第二个库；运行标签模型下应复用或标明第几次运行。

建议顺序：取消全局当前库及纯全库查询空归属先按独立文档推进；本文件第二步先改孤儿清理与「无库论文」的展示，再把 DR 建库改为运行标签。每一步 grep 全项目列出受影响点后再动手。
