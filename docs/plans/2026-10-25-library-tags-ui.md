# 库作为标签：界面与数据模型两步走

**日期**：2026-10-25
**状态**：第一步已实施（界面层）；第二步 11-01 用户改为「DR 的库作为隐藏库，只以标签显示」，已实施，不改数据模型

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

## 第二步（11-01 已实施）：DR 的库作为隐藏库，只以标签显示

**用户决定（11-01）**：MCP 黑盒测试发现 `list_libraries` 的 60 个库里 46 个是 DR 自动建的。用户提出 DR 建的库作为隐藏库：界面和其他列出库的地方不再列它们，论文上照常以标签显示。

**为什么不再改数据模型**：Tag 模型里库就是论文上的标签，DR 的库与用户库只差 `origin = deep_research`，本身已经是「运行标签」。原定第二步要做的允许无库论文、改孤儿清理、改 `queries.library_id`、核对 Zotero 按库游标，都是为了让 DR 不建库；只改「在哪里列出库」就达到同样的用户效果，下面那张前提漂移清单因此不再需要。DR 的库照常建、照常记论文，DR 运行与续跑不受影响。

**实现**：

| 位置 | 改法 |
| --- | --- |
| 所有选库的下拉（论文库页筛选、上传目标、快搜检索范围与入库目标、Zotero 面板） | 共用的 `Components/LibraryPicker.tsx` 只列用户库；某个 DR 库恰好是当前值时（从标签点进来），单独列出它，选择保持可见 |
| 默认目标库 | `Lib/Libraries.ts` `defaultTargetLibrary` 只取用户库，记住的目标若是 DR 库则不采用；Zotero 同步不以 DR 库筛选为默认目标 |
| 论文行、详情、侧栏最近查询 | DR 标签照常显示，名称改为「DR · 月-日 · 问题」，同一问题的两次运行分得开 |
| 只看某次 DR 带进来的论文 | 论文详情里点库标签即按它筛选（行内的标签在整行按钮里，不能再嵌按钮） |
| MCP `list_libraries` | 只列用户库，末尾一行说明另有几个 DR 运行库未列出（MCP 没有 DR 工具，用不到它们） |
| CLI `library list` | 默认只列用户库，`--all` 列出全部 |
| 浏览器连接器弹窗的保存目标 | `GET /api/browser-connector/libraries` 只返回用户库（`listLibraries("user")`）；11-01 漏列，11-09 用户发现后补上，扩展不用改 |
| `/api/libraries` | 不变，仍返回全部：前端要靠它给 DR 标签取名 |

**仍有效的相关问题**：在论文详情里移出最后一个库标签没有确认，下次启动孤儿清理会连同 PDF 删除（11-01 第三轮验收 N8），与本决定无关，单独修。

### 原定的数据模型方案（11-01 不再采用，留作记录）

目标：DR 运行不再建库，而是给带进来的论文打「运行标签」；允许论文不属于任何库；查询可以不属于库。

这一步牵涉前提漂移（第一原则 20）。以下代码都默认「每篇论文至少属于一个库」或「每个查询属于一个库」，改之前逐条核对：

- 启动时的孤儿清理：`deleteLibrary` 之后没有任何库归属的论文会被删除。允许无库论文后这条必须改为只清理显式删除的论文，否则「全部」视图下摘掉最后一个标签等于删论文。
- `queries.library_id NOT NULL DEFAULT 'default' REFERENCES libraries`：全库查询现在借 `library_scope='all'` 并把 `library_id` 记为入库目标。10-27 将纯全库查询允许 NULL 的局部迁移拆入 [取消全局当前库](2026-10-27-remove-global-active-library.md)，其余运行标签和无库论文模型继续在本文件追踪。
- `ResearchLibrary.ts` 的 `prepareResearchLibrary`、`Orchestrator.ts` 的论文集与全库检索编排、`resumeFrom.libraryId`。
- MCP / CLI 的共享「当前库」语义已拆入取消全局当前库任务；本文件第二步继续核对这些工具对运行标签、无库论文的处理。
- 按库统计、`getLibraryWorkCount`、`getLanguageDistribution` 的调用方。
- Zotero 同步按库记录游标（`zotero_sync_version`、`zotero_server_id`）。
- 重跑同一问题的 DR 现在会建第二个库；运行标签模型下应复用或标明第几次运行。

当时建议的顺序：取消全局当前库及纯全库查询空归属先按独立文档推进；再改孤儿清理与「无库论文」的展示，再把 DR 建库改为运行标签。
