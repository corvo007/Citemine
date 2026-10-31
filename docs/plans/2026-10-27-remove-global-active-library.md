# 取消全局当前库：CLI、MCP 与后端接口统一

> 日期：2026-10-27
> 状态：2026-10-31 已实施（见 §8）；数据副本迁移验证通过，真实守护进程加载与跨客户端实测见 §8 验证。
> 类型：定向设计，承接已有 Library Tag 模型。
> 关联：[库作为标签：界面与数据模型两步走](2026-10-25-library-tags-ui.md)。

## 1. 问题与目标

前端已采用“全部论文 + 按库筛选 + 每次选择入库目标”。CLI、MCP 和部分后端入口仍依赖守护进程共享的当前库，导致同一操作的范围受其他客户端之前的操作影响。

目标是让一次请求完整说明它使用的范围与目标：读取默认全库，指定库时限定范围；写入和标签操作明确目标；运行中的任务保存自己的库 ID。CLI、MCP、前端、Zotero 和浏览器连接器使用一致的接口语义。

本任务保留用户库、按库筛选、多库标签，以及 DR 当前的独立论文集。DR 改用运行标签、允许无库论文，继续由原计划单独推进。

成功标准：两个客户端交错调用时，彼此的检索范围和写入目标保持独立；纯全库查询可以没有库归属；创建库和选择某次操作的库均不改变其他操作的默认行为。

## 2. 当前证据与约束

### 2.1 已核对的实现

- `Services/Library/Management.ts` 的 `activeLibraryId` 是守护进程内共享状态；启动时从 `libraries.is_active` 恢复，`switchLibrary` 会改数据库和进程缓存。
- `Routes/Queries.ts`、`Routes/Papers.ts` 的多处入口在缺少库 ID 时调用 `getCurrentLibraryId()`；`LocalRetrieval.ts` 也有同类默认值。
- `CLI.ts` 的 `resolveLibrary` 在没有参数时读取当前库；传入库时还会尝试创建并切换，带有跨命令副作用。
- `MCP.ts` 暴露 `switch_library`，多个工具描述声明默认当前库；部分列表、统计接口的实际默认行为已经是全库。
- Zotero 路由及服务、浏览器连接器导入及库列表、PDF 上传仍有当前库依赖。
- `queries.library_id` 目前为 `NOT NULL DEFAULT 'default'`，纯全库检索也需要填写一个库。
- 前端虽已取消全局切换器，API client、store、返回类型和测试 fixture 仍留有 `currentLibrary`、`switchTo`、`isActive` 等字段或能力。
- 10-27 的标题修复已将 DR 查询关联自己的实际论文集；该修复独立于本任务，不能视为全局当前库已取消。

由以上代码可以推导：客户端 A 切到库 A，客户端 B 再切到库 B，随后 A 发起不带目标的入库操作，会使用 B。这个交错场景尚未做双客户端复现实验，应作为实施验收用例；不将它写成已发生的数据事故。已捕获库 ID 的后台任务继续使用自身快照。

### 2.2 决策边界

| 类别 | 内容 |
| --- | --- |
| 已有约束 | 论文全局唯一、Library 是标签；沿用现有技术栈、后台任务和 checkpoint；保存已有论文、标签、查询、报告及运行记录 |
| 用户确认 | 10-25 取消前端全局库选择；10-27 要求将取消 CLI/MCP 全局当前库的方案写成文档，并在 CLAUDE.md 列为下一步待办 |
| 本次方案 | 默认全库读取、显式目标写入、删除共享切换能力；为纯全库查询允许空库归属；统一所有客户端 |
| 已挑战的假设 | “当前库只对某个终端或会话生效”：实际状态位于共享守护进程 |
| 剩余取舍 | CLI 是否额外提供 shell 环境变量快捷方式；数据库列删除方式及旧客户端切换提示，在实施时核定 |

### 2.3 证据台账

下表均于 2026-10-27 检查；代码路径相对于仓库根目录。来源质量反映支持程度，不代表迁移已通过实测。

| 判断 | 来源及类型 | 实际支持 | 反向检查 / 限制 | 适用范围 | 来源质量 | 重查条件 |
| --- | --- | --- | --- | --- | --- | --- |
| 当前库被多个客户端共享 | `src/Services/Library/Management.ts`、`src/Routes/Libraries.ts`，代码 | 进程缓存、数据库状态和切换端点均为共享 | 运行已保存的 ID 不随之后切换而改变；交错污染仍需复现 | 缺少显式库 ID 的新操作 | Medium | 实施前重查状态所有者及全部 fallback |
| CLI 显式选库仍改变共享状态 | `src/CLI.ts: resolveLibrary`，代码 | 参数解析最终调用 switch 动作 | 重复写库 ID 会增加 CLI 输入量，需要保留请求级快捷方式 | CLI 的读取和写入命令 | Medium | 重构参数解析时 |
| 移除 MCP 当前库需要统一描述和实现 | `src/MCP.ts`、`src/Routes/Queries.ts`、`src/Routes/Papers.ts`，代码 | 读取、写入和工具说明存在不同默认值 | MCP 协议允许工具自定义参数，协议本身不要求取消状态 | 自有工具契约 | Medium | 工具 schema、说明或路由变化时 |
| 取消状态涉及查询表约束 | `src/DB/Schema.ts: queries`，代码 | 库 ID 非空且默认 default | nullable 影响删除、回放、追问、续跑及类型，不能只改一列 | 无入库目标的全库查询 | Medium | 编写 SQLite 迁移及调用方审计时 |
| CLI 可通过请求参数或 shell 环境保留便捷性 | [Docker contexts](https://docs.docker.com/engine/manage-resources/contexts/)，官方文档 | 提供命令参数和环境变量覆盖上下文 | Docker 同时保留持久默认上下文，不能用该例证明所有工具都应取消默认状态 | 客户端操作便利性的参考 | Medium | 若决定引入 CLI 环境变量时 |

## 3. 本次讨论的理由与范围

### 3.1 从 DR 关联错误追溯默认值

这次讨论始于 DR 标题问题：查询行先使用守护进程当前库，DR 随后创建自己的论文集，旧实现漏掉了查询关联更新。标题修复已补上实际 ID 的关联和论文集改名。

用户随后指出：“前端已经没有主库的概念了 cli mcp 还有 你觉得有必要也取消吗”。这将讨论推进到统一操作语义。此次错误表明通用入口的隐式默认值容易被新流程继承；共享状态还使新请求依赖其他客户端的操作顺序。

### 3.2 保留 CLI 便利，显式传递请求目标

保留当前库的主要收益是省略重复参数。代价是工具调用和命令本身无法完整解释操作目标；多客户端并发时还要协调切换顺序。对于 MCP，模型已经能在上下文中携带库 ID，省略这个参数带来的便利较小。

本方案保留 CLI 的 `--library`，使它只作用于当前命令。shell 环境变量可以作为后续便捷选项；若引入，由客户端解析并显式发送目标，优先级和变量名需要单独写清。本次不预先增加项目配置、会话管理或新的全局偏好机制。

将当前库改为 MCP 会话状态可以隔离会话，但会保留“先切换再操作”的调用链，也需要维护状态生命周期。本方案采用请求参数完成隔离。

### 3.3 拆分已有第二步计划

取消共享当前库可以先实施。DR 继续创建独立论文集，并在运行与 checkpoint 中使用自己的 ID；论文仍按现有库标签规则保存。

纯全库查询没有检索库或入库目标，为消除对 default 库的虚假关联，将查询库归属可空的局部迁移纳入本任务。允许无库论文及孤儿清理规则调整，仍属于原第二步；两者不能因字段都叫 libraryId 就一起扩大范围。

用户要求本次产出文档和下一步待办；运行时行为尚未迁移。

## 4. 目标接口与实现范围

### 4.1 操作规则

| 操作 | 不传库参数 | 传库参数 |
| --- | --- | --- |
| 搜索、列论文、统计 | 全部论文 | 限定指定库；不存在的 ID 明确报错 |
| 按 paperId 读取详情、正文、PDF | 全局按唯一 ID 读取 | 仅在需要校验库成员关系时限制；描述与实际行为一致 |
| 入库、上传、加入库、从库移除 | 缺少目标时报明确参数错误 | 操作显式目标；库 ID 不存在时报错 |
| Zotero 导入、同步、按库导出 | 需要库上下文的动作报缺参 | 用显式库 ID 及该库已有同步游标 |
| DR 新建与续跑 | 新建自己的论文集 / 使用 checkpoint 的 ID | 保持 DR 自己的论文集生命周期，清理无效的“当前库”参数 |
| 库管理 | 列表默认返回全部库 | 创建、改名、删除均操作指定对象，不切换其他请求的默认目标 |

缺参检查必须在开始外部下载、调用模型或写数据之前完成。错误说明指出缺少哪个目标以及如何补充。MCP 和 CLI 不依靠“最近使用”“最后创建”或服务器 default 库自动猜测写入目标。

### 4.2 查询范围、入库目标与持久化

沿用现有 `libraryScope` 的范围标记，本批先保持现有单库 / 全库查询的字段解释，完整记录回放和重新生成所需参数：

| 查询 | 检索范围 | 查询行的 libraryId |
| --- | --- | --- |
| 本地全库 | all | null |
| 本地单库 | library | 显式指定的库 A |
| 在线 / 混合全库 | all | 显式 ingestLibraryId 指定的入库目标 B |
| 在线 / 混合单库 | library | 显式库 A，同时按现有流程将新论文加入 A |
| DR | all | 初始可为空；论文集创建后立即关联实际 ID；续跑恢复 checkpoint ID |

新请求中，省略 `libraryId` 与传 null 都表示全库；全库在线 / 混合模式需要显式 `ingestLibraryId`。单库模式保留现有“指定范围库也是新论文归属库”的行为；本批不增加跨库目标组合。若请求传入与单库范围冲突的入库目标，应在入口拒绝，避免重放时丢失语义。

`queries.library_id` 去掉非空约束和 default 默认值；SQLite 迁移同时维护查询主键、外键、索引及所有子表关联。更新 Schema、Seed、Repository、API schema、前端类型及所有构造点。DR 在确实需要库 ID 的阶段验证它已存在。

已有查询保持历史记录的范围和库归属。结构迁移保留全部行及子表数据，不批量改写旧查询的业务归属。删除库、查询清理、历史回放、追问、重新生成及续跑都要检查 nullable 带来的影响。

### 4.3 迁移清单

| 所属层 | 需核对的路径和职责 |
| --- | --- |
| 状态与数据库 | `src/Services/Library/Management.ts` 的 activeLibraryId / getCurrentLibraryId / switchLibrary / initActiveLibrary；`src/DB/Schema.ts`、`Seed.ts` 的 is_active、单 active 索引、种子及修复逻辑 |
| 查询与检索 | `src/Routes/Queries.ts`、`src/Types/Query.ts`、`Types/MCP.ts`、`Services/Query/LocalRetrieval.ts`、`QueryExecutor.ts`、`QueryRepository.ts`、回放 / 重新生成及追问 |
| 论文写入 | `src/Routes/Papers.ts`、相关 schema、入库服务；上传、候选入库、添加 / 移除标签的目标均显式传递 |
| CLI / MCP | `src/CLI.ts`、`src/MCP.ts`、`src/Lib/DaemonClient.ts`、工具 schema 与说明；参数解析只解析和校验，不创建或切换库 |
| Zotero | `src/Routes/Zotero.ts`、`src/Services/Zotero.ts`；导入、同步、导出使用明确的库，保留各库同步游标 |
| 浏览器连接器 | `src/Routes/BrowserConnector.ts`、`src/Services/BrowserConnector/Imports.ts`、`extensions/citemine-connector/`；库列表和导入不依赖 currentLibrary，选择保存在客户端并随请求发送 |
| 前端残留 | `frontend/src/Lib/Api/Client.ts`、`Stores/LibraryStore.ts`、`Lib/Api/Types.ts`、i18n 和测试 fixture；保留每次操作的 LibraryPicker 和已有浏览器本地目标偏好 |
| DR | `Services/Query/DeepResearch/ResearchLibrary.ts`、`Orchestrator.ts`、checkpoint、后续报告操作；保持真实论文集 ID、标题同步和已有续跑能力 |
| 脚本及文档 | `scripts/test-e2e.ts`、`test-fulltext-e2e.ts`、`test-browser-connector.ts` 等调用方、示例、端点文档及本文件；实施前重新全局搜索确认完整清单 |

移除 MCP `switch_library`、CLI `library switch`、库列表里的 active 标记、后端 switch 动作及 current 端点。具体表列删除方式由迁移实现核定；可以保留旧列承载历史结构，但运行时不得读取或修改它来决定操作目标。若物理保留，记录保留原因和清理范围。

`default` 库作为已有用户数据容器保留，与其他普通库一样可以被显式指定；取消它的隐式 fallback 地位。

### 4.4 发布与生命周期

源码修改、构建和当前进程加载分开记录。后端新构建需在无活跃任务时重启加载；MCP 工具集合变化后需重连或重新启动客户端，使其看到新 schema 和已删除的工具。同步更新浏览器连接器中的契约。

旧请求不再通过缺少目标而静默写入 default 库。失效切换命令和旧调用给出可理解的迁移说明；使用现有参数校验与错误机制，不保留旧的共享切换通道。

本任务保持现有孤儿清理行为，并明确其仍属于“允许无库论文”方案的前置问题；新增 nullable 仅针对查询。现有论文、库标签、Zotero 游标、DR checkpoint 和事件 ID 均需保存。

## 5. 实施路线与验收

下列阶段描述实施顺序；跨层改动应在完整迁移后一起启用，不能发布读写默认值彼此不一致的中间版本。

1. **冻结契约与盘点调用方**：重新搜索全部当前库依赖；确定查询 nullable 迁移、各动作参数和错误消息；以表格核对所有读写入口。
2. **处理数据库与核心默认值**：在一致性数据副本上验证查询表迁移；读取缺省全库、写入缺参先报错；检索与后台任务显式透传范围和目标。
3. **迁移全部客户端**：CLI、MCP、前端残留、Zotero、连接器、脚本与文档同步调整；保留客户端级的操作选择。
4. **清理共享状态**：移除 active cache、切换入口、启动修复和 active 展示；重新搜索旧契约，逐条说明剩余历史引用。
5. **验证并发布**：类型检查、lint、必要的前端测试；数据副本验证和真实跨客户端操作；空闲时加载新构建并重连 MCP。

验收清单：

- [ ] 两个客户端交错在 A / B 库检索、入库和添加标签，结果只由各自请求决定。
- [ ] 列论文、统计、search_library 和快搜默认全库，指定库后只返回该库范围；空库、空总库、未知库的结果明确。
- [ ] 所有写入入口缺少目标时，在下载、模型调用和写数据之前报错，现有库和论文不发生意外变化。
- [ ] CLI 的 --library 不创建库、不切换全局状态；创建库使用明确的创建命令；MCP 无需先调用切换工具。
- [ ] 本地全库查询可保存、回放、追问及重新生成，libraryId 为 null 时无占位库关联。
- [ ] 在线 / 混合查询保留原来的范围与显式入库目标；单库参数冲突在入口被拒绝。
- [ ] 数据库迁移前后查询、报告、事件、上下文、追问及外键关联完整；历史查询保留原始归属。
- [ ] DR 新建、标题先到 / 后到、断线重连、失败续跑均使用本次真实论文集，不受其他客户端选择影响。
- [ ] Zotero 导入、同步和导出依照指定库工作，游标不串库；连接器与上传保留明确选择。
- [ ] 删除库和启动清理检查了 nullable 查询行为，并保持本批之外的数据生命周期规则。
- [ ] MCP 工具说明、输入 schema、CLI 帮助、API 文档与实际行为一致。
- [ ] 全局搜索已清除运行时当前库依赖，保留的迁移 SQL、历史记录和无关 UI isActive 有明确理由。

文档任务完成后的下一步是按本节实施；此次记录不代表功能已经上线。

## 6. 尚需实施时核定的细节

1. CLI 是否需要 shell 环境变量快捷方式：先保留显式 --library；额外选项只在确认价值后加入，不影响取消共享状态。
2. SQLite 迁移是否同时物理删除 is_active 及其索引：以数据副本验证结果和改动范围决定。运行时取消该字段参与操作决策是本任务的要求。

## 7. 资料与关联记录

- 用户讨论：先确认 DR 查询关联错误，再提出 CLI / MCP 取消主库问题；2026-10-27 要求“写个文档，然后在claudemd里面引用，作为下一步待办”。
- [库作为标签：界面与数据模型两步走](2026-10-25-library-tags-ui.md)：前端已实施部分及仍待定的运行标签、无库论文计划。
- [运行标题与 DR 库名修复](2026-10-26-answer-copy-and-export.md)：10-27 标题栏、实际论文集关联与改名记录。
- [Docker contexts 官方文档](https://docs.docker.com/engine/manage-resources/contexts/)：命令参数与环境变量选择上下文；仅作为客户端便利性的参考。
- [MCP tools 规范](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)：工具输入 schema 和调用参数；全局库默认值属于本产品的设计。
- 当前代码基线：`c8680ff`；实施前重新检查最新分支和运行状态。

## 8. 实施记录（2026-10-31）

用户 10-31 将本项与 Zotero 前端入口、快搜仅列证据等一起排为当前要做。§6 两处细节的取舍：CLI 只保留每条命令自带的 `--library`，不加 shell 环境变量；`libraries.is_active` 及其唯一索引物理删除（运行时不再有任何读者）。

| 层 | 改动 |
| --- | --- |
| 数据库 | `src/DB/Migrations.ts`：`queries` 按 SQLite 重建流程改为 `library_id` 可空、`ON DELETE SET NULL`（同表补齐 `library_scope` / `title`，旧库原来靠空 `catch` 的 ALTER 补列，一并删除）；外键关闭期间重建，前后对指向 `queries` 的表做 `foreign_key_check`，新增违例即中止。`libraries.is_active` 与索引删除。DDL 与索引由 Migrations 统一提供，Seed 引用 |
| 共享状态 | `Management.ts` 删除 activeLibraryId / initActiveLibrary / getCurrentLibraryId / switchLibrary；删库只删限定该库的非 DR 运行，全库运行（含旧的 library 范围 DR）由外键置空保留 |
| 查询 | 省略或 null 的 `libraryId` 都是全库；全库在线 / 混合必须给 `ingestLibraryId`，单库模式给出不同的入库目标被拒绝；DR 不接受库参数；以上都在建行与启动任务前检查。本地全库查询行 `library_id` 为 null。执行器、PipelineContext、ToolContext 改为可空，DR 写入类工具（入库、增删标签、库概览）缺库即报错；重新生成在入库库已删除时拒绝 |
| 读取 | `localRetrieval` 默认全库；`/api/queries/search/library` 不传库即全库 |
| 写入 | 入库管线、`ingestPaperCore`、`ingestFromFullText` 的库参数改为必填（删除无调用方的 `ingestPaper`）；论文 ingest / remove / add-to-library / upload、连接器导入、Zotero import / sync 缺库返回 400，并说明没有当前库；Zotero export 给出 workIds 时跨库导出，按库导出才需要库 |
| 端点 | 删除 `switch` 动作与 `GET /api/libraries/current`；库列表不再返回 `currentLibrary` / `isActive` |
| CLI / MCP | CLI 删除 `resolveLibrary`（它会建库并切换全局库，且建库时服务端生成的 ID 与切换用的 slug 不一致）；读取类 `--library` 可选，写入类必填，快搜新增 `--ingest-library`，DR 去掉 `--library`，`library switch` 只保留隐藏命令输出迁移说明。MCP 删除 `switch_library`，写入工具的 `libraryId` 必填，各工具说明改为「默认全库」 |
| 连接器 | 库列表不再给当前库；弹窗记住用户上次选的库（`chrome.storage.local`），版本 0.4.4 |
| 前端 | 删除 `switchLibrary`、store 的 `currentLibraryId` / `switchTo`、`isActive` 与未用文案；上传与移除必须带库，库列表未加载时上传给出提示；最近运行在库归属为空时显示「全部」 |

### 验证

- 真实数据库副本（783 MB）：初始化迁移 0.6 s；queries 175、contexts 3129、dr_events 69118、query_filters 2、followups 6、libraries 56 行迁移前后一致；`library_id` 可空、`is_active` 已删、5 个索引重建、外键检查无违例；再次启动不重复迁移（8 ms）；删除查询仍级联删除其事件；删除一个库后其 20 条全库运行置空保留。
- 类型检查（后端 / 前端 / 桌面）、lint、前端测试通过。真实守护进程加载与 CLI / MCP 实测记在提交说明与 CLAUDE.md。

### 剩余

- 运行标签与无库论文仍属 `2026-10-25-library-tags-ui.md` 第二步（待用户决定）。
