# Providers/Domain：领域数据库

本目录专属约束，读到本目录文件时自动加载；跨目录规则在仓库根目录 `CLAUDE.md`。设计、实测与三轮 MCP 黑盒见 `docs/plans/2026-11-23-self-contained-domain-databases.md`（§2 设计、§7 结果）。

## 先选形态

- **默认：加进 `search_database` / `get_database_record`**。一个库就是一个 `source`，工具数量不变。
- **专用工具**（像 ClinicalTrials.gov、openFDA）只在查询形态不是「搜一下、读一条记录」时才做，例如统计汇总、大量结构化过滤条件。要改 `src/Types/`、`Services/Query/DeepResearch/ToolSpecs.ts` 与 `Tools.ts`、`src/MCP/DomainTools.ts`、证据冻结与引用，并在共享说明的 RELATED TOOLS 写一句；每个工具定义都占模型每一步的上下文。

## 加一个库：碰 3 处

1. **`src/Types/Database.ts`**：`databaseSourceSchema` 加库名；`DATABASE_SOURCES` 加一个条目（`displayName`、点名识别正则 `mentionPattern`、它接受的共享参数 `taxonId` / `resources` / `dataCursorIdPrefix`）。核心按这份能力清单校验参数，不按库名写判断。
2. **本目录 `<名字>.ts`**，导出：
   - `search` / `read`。`read` 用 `recordFromSections`（自己分节）或 `recordFromKeys`（每个顶层键一节），并声明核心节。
   - `guide`：只写这个库怎么用（覆盖范围、查询语法、注意事项）。「先查哪个库、怎么组合」写在 `Databases.ts` 的共享文本里。
   - `examples`：1–2 条真实样例（一个能搜到结果的查询、一个能读的 ID），形态不同的记录各给一条。
3. **`Lib/ProviderRouting/ProviderRegistry.ts`**：`databaseRegistry` 加一行接上 `search`、`read`、`guide`、`examples`；条目顺序就是它的说明在 `database_guide` 里的顺序。

provider 之间不互相 import；几个库共用的外部服务客户端放 `Providers/Clients/`；请求重试、cursor、渲染辅助用 `DatabaseShared.ts` 与 `Lib/Evidence/DatabaseRecordText.ts`，不复制进库文件。

## 记录格式化

- **只整理，不改写**：叶子值逐字照抄，键名与 ID 不改，`raw` 存完整上游响应。要省略的值只能是上游的默认值，并在注册条目的 `impliedValues` 里声明（UniProt 的 `EXACT`）。
- **核心节约一页**（默认 8,000 字符），目录排在核心节之前：agent 几乎不翻页，第一页就是它看到的全部。大块（交叉引用、译文、长字符串、逐条补充申请）另成一节。
- **节标题说清里面有什么**：带条数（「15 of 16 submissions」「Samples (12)」）或内容（UniProt features 列出特征类型）。只读到一节的 agent 会把它当成全部。
- **我们自己从 HTML / PDF 抽出的 raw 只存上游内容**，不放自己起的 ID、页标题；同一表格的嵌套行不重复输出。
- 记录指向别的记录时（EUCTR 协议页 → 结果页），在 coverage 里写明要读的 ID。

## 验证

1. `yarn typecheck`，`yarn test:domain <库名>`：原始值全部出现在渲染结果里（多行值逐行，节 ID 与标题算读者可见），核心节与目录正确，未声明的共享参数被拒绝。
2. `yarn build:backend`，重启守护进程（`node dist/citemine.js stop`，下次调用自动起新包）。
3. 改了 MCP 进程自己跑的代码（`src/MCP/`、`formatDatabaseRecord`）时，先在 Claude App 里重启 citemine MCP：Code 会话的 MCP 调用走 App 启动时的进程，只开新会话测到的是旧代码。
4. MCP 黑盒：在不含 CiteMine 代码的空文件夹里开 Haiku 会话，只用 `mcp__citemine__*` 做几道真实查证题（至少一题的答案不在核心节里），写 `feedback.md`；逐条对原始记录核对答案，再按反馈改。反馈与输出存 `docs/reports/assets/`。
