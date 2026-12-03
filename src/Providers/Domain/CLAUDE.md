# Providers/Domain：领域数据库扩展规范

本目录专属规范在读取本目录文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`。自包含架构设计、实测与三轮 MCP 黑盒验证见 `docs/plans/2026-11-23-self-contained-domain-databases.md`（§2 设计、§7 结果）。

## 接口形态选择

- **默认接入通用工具**：新增数据源默认作为 `source` 接入 `search_database` 与 `get_database_record`，保持工具总数不变。
- **专用工具的例外条件**：仅当查询模式不属于「检索条目并读取单条记录」（如统计汇总或大量结构化过滤条件，例 ClinicalTrials.gov、openFDA）时方可设立专用工具。新增专用工具须同步修改 `src/Types/`、`Services/Query/DeepResearch/ToolSpecs.ts` 与 `Tools.ts`、`src/MCP/DomainTools.ts`、证据冻结与引用逻辑，并在共享说明的 `RELATED TOOLS` 中补充一句指引；每个工具定义均会占用模型每步上下文。

## 新增领域数据库：三处必要修改

1. **`src/Types/Database.ts`**：在 `databaseSourceSchema` 中追加库名，并在 `DATABASE_SOURCES` 中补充能力条目（`displayName`、点名识别正则 `mentionPattern` 及支持的共享参数 `taxonId` / `resources` / `dataCursorIdPrefix`）。核心逻辑依据该能力清单校验参数，不按库名分支判断。
2. **本目录 `<名称>.ts`**，导出以下成员：
   - `search` 与 `read`：`read` 通过 `recordFromSections`（自定义分节）或 `recordFromKeys`（按顶层键分节）构造记录，并显式声明核心节；
   - `guide`：仅阐述本数据库的覆盖范围、查询语法与注意事项；跨库选择与组合策略统一维护于 `Databases.ts` 的共享说明；
   - `examples`：提供 1–2 条真实可用样例（一条可命中的查询与一条可读取的记录 ID；存在多种记录形态时各给一条）。
3. **`Lib/ProviderRouting/ProviderRegistry.ts`**：在 `databaseRegistry` 中注册 `search`、`read`、`guide`、`examples`；注册顺序即 `database_guide` 中的展示顺序。

提供方之间禁止互相导入；跨库复用的外部服务客户端置于 `Providers/Clients/`；重试、游标与渲染辅助统一复用 `DatabaseShared.ts` 与 `Lib/Evidence/DatabaseRecordText.ts`，不得复制至各库文件。

## 记录格式化规范

- **只整理，不改写**：叶子字段值须逐字保留，键名与标识符不得改动，`raw` 字段保存完整上游响应。允许省略的字段仅限于上游默认值，且须在注册条目的 `impliedValues` 中显式声明（如 UniProt 的 `EXACT`）。
- **核心节控制在一页以内**（默认 8,000 字符），目录置于核心节之前：代理通常很少翻页，首页即为实际可见的全部信息；大体积内容（交叉引用、译文、长字符串、逐条补充申请）须独立成节。
- **节标题须准确传达完整性**：标明条目数量（如「15 of 16 submissions」「Samples (12)」）或内容类型（如 UniProt features 列出特征类别），避免仅读取单节的代理误将其当作全量。
- **自解析 HTML / PDF 的 `raw` 仅保留上游原始内容**：不混入自造标识符或页面标题，同一表格的嵌套行不重复输出。
- **跨记录引用显式标明**：当记录指向关联记录（如 EUCTR 协议页指向结果页）时，在 `coverage` 说明中给出待读取的目标标识符。

## 验证清单

1. 执行 `yarn typecheck` 与 `yarn test:domain <库名>`，核验全部原始值均出现在渲染结果中（多行值逐行核对，节 ID 与标题计入可见内容），核心节与目录正确，未声明的共享参数被拒绝。
2. 执行 `yarn build:backend` 并重启守护进程（`node dist/citemine.js stop`，下次调用自动拉起新版本）。
3. 若修改了 MCP 进程内直接执行的代码（`src/MCP/`、`formatDatabaseRecord`），须在客户端重启 `citemine` MCP 进程后再测，否则新会话仍连接旧进程。
4. MCP 黑盒验证：在不含 CiteMine 源码的空目录启动 Haiku 会话，仅调用 `mcp__citemine__*` 完成若干真实查证题（至少一题答案位于非核心节），输出 `feedback.md` 并逐条对照原始记录核验，依据反馈修订；反馈与输出归档至 `docs/reports/assets/`。
