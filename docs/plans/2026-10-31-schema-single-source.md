# 建表只以 Schema.ts 为准，开发期不写迁移

> 日期：2026-10-31。状态：进行中（见 §4）。

## 1. 用户决定（10-31）

- 还没有用户，初始化里的迁移逻辑都不需要：启动只建表、写默认数据、做跨存储一致性检查，不再兼容老库。
- 建表 SQL 只以 `src/DB/Schema.ts`（Drizzle）为准，去掉 `Seed.ts` 里手写的同一份 DDL。
- 等正式发布（开始有别人的数据）时，再引入带版本号的迁移机制；之前一律不写迁移。已记入 `docs/plans/shelved.md`。
- 11-22 用户决定：版本号迁移的基础设施先做好（见 §6），但不加迁移步骤，开发期照旧直接改本机库。
- 读取代码也不兼容旧数据（11-22 用户决定）：存储的 JSON（证据判读、追问、报告引用、DR 事件与检查点）只按当前形状解析，不为旧形状留可选字段或分支。代码改了存储形状时，本机正式库用一次性脚本补成新形状，脚本不进代码库（做法见 §4 的 11-22 记录）。

## 2. 为什么

- 初始化臃肿：`Seed.ts` 的 `createTables`（317 行）里有 5 处给老库补列的 `ALTER TABLE` 和两处老数据修补，`DB/Migrations.ts`（143 行）重建 `queries` 表、补列、去掉「当前库」标记，`seedSettings` 把旧的 `llm.deepResearch` 设置迁成 `llmRoleAssignments`，`WorkMaintenance` 每次启动改写 `file_location`。这些都已在唯一的数据库（用户本机）上跑过。
- 建表定义两份：`Schema.ts` 与 `Seed.ts` 手写 SQL 并存，只能靠 CLAUDE.md「两边同步」约束；`embedding_provenance` 表更是只在 `EmbeddingProvenance.ts` 里建、不在 `Schema.ts` 里。

## 3. 做法

1. `Schema.ts` 补齐手写 DDL 里有、它没有的东西（表、索引、外键级联、默认值），加入 `embedding_provenance`。
2. 建表 SQL 由 `drizzle-kit export` 从 `Schema.ts` 生成，提交为生成文件；启动时以 `IF NOT EXISTS` 执行。FTS5 虚拟表与触发器 Drizzle 表达不了，仍是手写 SQL（只有这一份）。
3. 删掉所有迁移与老数据修补（上节所列）。
4. 开发期改表结构：改 `Schema.ts` → 重新生成建表 SQL → 本机库用 `yarn db:push`（drizzle-kit，排除 FTS 表）或一次性脚本同步，脚本跑完即删；启动代码里不留迁移。
5. 验证：用生成的 SQL 新建空库，与本机正式库逐表比对列（类型、非空、默认值、主键）、索引、外键，一致后才删旧代码；正式库启动、快搜、论文库、DR 页面正常。

## 4. 状态

- 10-31 已完成：`embedding_provenance` 并入 `Schema.ts`；`scripts/db-sql.mjs`（`yarn db:sql`）用 `drizzle-kit export` 生成 `src/DB/SchemaSql.ts`（15 张表、44 条语句，全部 `IF NOT EXISTS`），`yarn typecheck` 带 `--check`；`Seed.ts` 从 595 行降到 235 行，删掉 `DB/Migrations.ts`、`createTables` 里的补列与老数据修补（含一个空 `catch`）、两处旧设置格式迁移（`seedSettings` 与 `Services/Settings.ts` 每次读取设置时）、`embedding_provenance` 的单独建表与「旧库没有这张表」判断、当天加的 `file_location` 改写；去掉 `db:generate`（生成带版本号的迁移文件）。`drizzle.config.ts` 跟随 `CITEMINE_DATA_DIR`、排除 FTS5 表。
- 验证：新启动流程在空目录建出的库与 `Schema.ts` 导出逐表比对无差异，FTS5 表与触发器、默认库、默认设置齐全；本机正式库启动、论文库列表、库内检索、快搜 / 论文库 / 设置 / DR 页面正常；typecheck、lint、178 个前端测试通过。
- 设置解析失败（10-31 用户决定）：启动不再静默重置（会清空 API key），而是报错列出解析不过的字段，提示修正 `settings.payload`，或以 `CITEMINE_RESET_SETTINGS=1` 启动一次重置为默认（预设文件保留）。`citemine settings reset` 需要守护进程，这时起不来，所以重置走环境变量。
- 本机正式库已对齐（10-31 用户同意）：原库两处与 `Schema.ts` 不同——多数表主键没有显式 `NOT NULL`（老的手写建表），`contexts.work_id` 缺 `ON DELETE SET NULL` 外键（SQLite 不能补外键）——使 `drizzle-kit push` 要重建全部表，而它在 SQLite 上重建表时先建已存在的索引（`index idx_eo_work already exists`）中途失败、不回滚。做法是一次性脚本（跑完即删，未入库）：停守护进程、合并 WAL，原库改名为 `data/app.db.bak-20261031-before-align`，用当前启动流程建空库，逐表拷入全部行并保留 rowid（全文检索与重建索引的断点按 rowid 关联），`contexts` 中指向已删论文的 8 行 `work_id` 置空（即新外键会做的事）。核对：15 张表行数一致，三个词的全文命中数一致，rowid 零差异，外键检查 0 违规，`integrity_check` 与全文索引检查通过，与 `Schema.ts` 逐表无差异，`drizzle-kit push` 显示 No changes；随后守护进程、论文库、库内检索（FTS+ANN）、PDF、四个页面正常。新库 784 MB（原 828 MB）。

- 11-22 旧形状一次性补齐（用户同意）：删掉旧数据兼容后，按应用自己的读取函数逐行读正式库，找出读不出的行并补齐，共 1881 条判读（补 `explanation: null`、`evidenceTags: []`）、13 轮追问的 125 段证据（补 `kind: "passage"`、`sectionKind`、`docQuartile`；这些段落指向的证据对象都已被重新提取，没有可读的章节，`sectionKind` 为 null）、10 个报告的 23 条 FDA 说明书快照（`applicant` / `labelerIsApplicant` 为 null）、28 个检查点里的 mindmap 图（删去，与旧读取一致）。先在克隆副本上试跑并核对，再改正式库，一个事务；改前备份 `data/backups/app-2026-11-22-pre-legacy-normalize.db`。之后只剩 24 个 DR 检查点读不出（缺 `coordinatorHandoff`，早于本次就读不出，只影响恢复这些失败的旧运行）。

## 5. 开发期改表结构

改 `Schema.ts` → `yarn db:sql` → `yarn db:push` 同步本机库。加列等 push 用 `ALTER` 完成；要重建表的改动（主键、外键、约束）push 可能再遇上述索引 bug 而中途失败，先备份，失败时按上节做法重建（新库 + 逐表拷入、保留 rowid）。正式发布后改为在 `src/DB/Migrations.ts` 追加迁移步骤（§6）。

## 6. 版本号迁移基础设施（11-22）

**为什么现在做、为什么不加步骤**：发布那天要的是已经跑通的机制，而不是当天才写的运行器；但发布前只有一个库，写迁移步骤是给不存在的用户写代码，库照旧直接改（§5）。

**做法**（`src/DB/MigrationRunner.ts`，由 `Seed.ts` 的 `initializeDatabase` 调用）：

- 版本号存在 SQLite 文件头的 `PRAGMA user_version`，不另建表；版本号 = 已应用的步骤数，步骤是 `src/DB/Migrations.ts` 里只追加的有序数组 `MIGRATIONS`（每步 `{ name, up(sqlite) }`）。现在为空，最新版本 0，本机库的 `user_version` 本来就是 0，所以库不用改。
- 空库：按 `Schema.ts` 与 FTS 建表，直接标成最新版本，不跑任何步骤（步骤是对旧形状写的）。所以每一步也要同时改进 `Schema.ts`。
- 已有库、版本较旧：先 `VACUUM INTO` 备份到 `<数据目录>/backups/app-v<旧版本>-before-migration-<时间>.db`，再逐步执行；每步一个 `BEGIN IMMEDIATE` 事务，事务里重读版本号（别的进程可能已经迁过）、执行、`foreign_key_check`、写新版本号，任何一步失败整步回滚、启动报错。迁移期间关掉外键（事务里不能切换），这样一步可以按 SQLite 的重建表做法新建、拷数据、删旧表、改名，删父表时不会级联删掉子表行；外键违规由提交前的检查拦下。迁移完照旧执行建表语句（`IF NOT EXISTS`，只补缺的）。
- 库的版本比代码新（用新版写过、又用旧版打开）：启动报错，提示用新版或从 `backups/` 恢复，不去猜一个未知的结构。12-07 起这一错误有单独的启动错误码 `DATA_NEWER_THAN_APP`，桌面版弹窗与容器日志直接显示白话说明与数据、备份目录，版本号只进日志，也不再作为崩溃上报。
- 不管 LanceDB：向量表的形状由嵌入模型身份（`embedding_provenance`）管，换模型走重建索引，不是表结构迁移。

**验证**（11-22，在本机库的 APFS 克隆和空目录上，用后删掉）：空库建出全部表、版本 0；临时塞一步时空库直接标成 1、不执行该步；本机库克隆版本 0 时不迁移、不备份；临时步骤重建父表 `libraries`（加一列）后版本 1，`libraries` 73 行与级联子表 `library_works` 4629 行都在，外键检查与 `integrity_check` 通过，外键已重新打开，再启动不重复执行；写错的步骤（`CREATE TABLE AS` 丢了主键）被外键检查拦下并回滚，库仍是版本 0；把 `user_version` 设为 5 时启动报错。

**发布后的做法**：每次改 `Schema.ts` 同时在 `MIGRATIONS` 末尾加一步，把上一版库改成新形状（含数据补齐，取代 §1 的一次性脚本）；已发布的步骤不改不删。在旧版库副本上跑一遍再提交。

