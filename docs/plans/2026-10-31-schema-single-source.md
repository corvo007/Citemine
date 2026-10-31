# 建表只以 Schema.ts 为准，开发期不写迁移

> 日期：2026-10-31。状态：进行中（见 §4）。

## 1. 用户决定（10-31）

- 还没有用户，初始化里的迁移逻辑都不需要：启动只建表、写默认数据、做跨存储一致性检查，不再兼容老库。
- 建表 SQL 只以 `src/DB/Schema.ts`（Drizzle）为准，去掉 `Seed.ts` 里手写的同一份 DDL。
- 等正式发布（开始有别人的数据）时，再引入带版本号的迁移机制；之前一律不写迁移。已记入 `docs/plans/shelved.md`。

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

- 10-31：决定并开始实施。
