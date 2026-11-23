# DR 事件存储去重 — 设计

> 日期：2026-11-23
> 状态：已实施并回填本机库（11-23，`ec793137` 代码、`cce049b2` 回填脚本），结果与偏离见 §8；剩余：下一次真实 DR 运行后核对实时页面与刷新回放一致、记录新运行体积
> 调研类型：方向型
> 相关：`docs/reports/2026-11-01-backend-performance-audit.md`（#1 去 `rawRecord`、#16 残留检查点）；`docs/reports/2026-10-27-dr-finalization-checkpoints.md`（写作检查点）；`docs/plans/abandoned.md`「存量回填与重处理」（本文改变其中一项，见 §3.6）

## 1. 问题

`dr_events` 367 MB（`data/app.db` 1.64 GB），其中 307 MB 是溢出页。体积主要不是报告正文，而是**同一批证据在一个运行里存了 3–4 份**：章节事件带它引用的证据全文（草稿一遍、修订后 `final: true` 又一遍）、`dr_writing_facts` 带全部论文段落、写作检查点带完整证据注册表；另外每次 `manage_todo` 都存一份完整待办快照。

代价：磁盘按运行线性增长（11-01 后平均 5.4 MB / 运行）；打开或重连 DR 页时 `buildQueryReplay` 同步解析全部事件，体积越大守护进程阻塞越久（审计 #1）。

成功标准：同一运行的证据只存一份；前端、回放、产品续跑、`resume-dr`（含 `--draft-events`）行为不变；存量一次迁移到新形状；done 运行的检查点 7 天后清理。

## 2. 调研结果

### 2.1 决策上下文

**硬约束**
- 存储只用 SQLite + LanceDB（根 `CLAUDE.md` 技术栈）
- 实时推送与回放的事件形状一致：`reduceDrEvent`（`frontend/src/Stores/DrStore.ts:145-232`）对二者同样处理，所有读取方都读 `timeline[].data`
- 冻结快照不随论文库变化：报告抽屉显示的是运行当时读到的段落

**假设**
- ~~「done 运行的检查点没用，可以删」~~ **被推翻**：11-18、11-21 的写作回放都在 done 运行的检查点上跑 `resume-dr.ts --mode write`。按用户决定改为保留 7 天（§3.4）
- ~~「事件改为引用论文库的段落」~~ **被推翻**：facts 里 36,454 段中 10,781 段（30%）已不在该运行的库里，125 段的论文已被删，327 段（2%）的正文与库里现在的版本不同
- ~~「每个 done 运行都留着一份大检查点」~~ **被更正**：82 份检查点只属于 13 个运行；10-31 `9cf51b3d` 前的 3 个运行各残留 18–27 份（约 45 MB），之后每运行一份

**观察到的事实**（11-23 只读查询 `data/app.db`）

| 位置 | 全库 | 11-01 后 20 个运行 | 读取方 |
|---|---|---|---|
| `dr_writing_facts` | 92 MB（`evidenceChunks` 68、`references` 24） | 37.5 MB | 前端：参考文献抽屉全文、笔记 `ctx-…` 解析、Word 导出、「已审阅证据」计数 |
| `dr_writing_section` 的 `evidence` | 82 MB（论文 35、说明书 30、试验 10、数据库记录 8） | 21.8 MB（正文只有 1.0 MB） | 只有 `resume-dr --draft-events`，读的是实时流导出的 JSON 文件 |
| `dr_checkpoint` | 75 MB（`paperEvidence` 55） | 22 MB | 产品续跑（`Orchestrator.ts:145-149`），只读最新一份 |
| `dr_todo_update` 的 `snapshot` | 27.5 MB | 6.5 MB | 改动事件前端只读改动项；计划与 `resume-dr` 的两个重建要完整列表 |

单个运行抽查（`dr-test-1795196790533`）：检查点 1,242 段与 facts 1,242 段是同一批，章节事件里的 137 段全部包含在内。

**用户决定**：见 §3。

**剩余不确定**
- 去重后的实际体积：§4.6 的数字是按现有 JSON 估的，实施前在副本库上实测
- `queries.references` 与 facts 的 `references` 是同一份参考文献，各约 24 MB，追问要用前者里的 `rawRecord`，本次不动

### 2.2 证据台账

| 结论 | 来源与类型 | 查阅日期 | 实际支持 | 反证 | 适用性 | 质量 | 复查条件 |
|---|---|---|---|---|---|---|---|
| 章节事件的 `evidence` 只有 `resume-dr --draft-events` 读 | 仓库代码，读取路径审计 | 11-23 | `TimelineModel.ts:128-139`、`SectionNotesModel.ts:39-45`、CLI 只读 `title`/`text`/`handoff`；`resume-dr.ts:391-396` 读 `evidence[]` | 无 | 直接 | 高 | 新增读取方时 |
| facts 的 `evidenceChunks` 被前端多处读取 | 仓库代码 | 11-23 | `References.ts:66`、`NoteSources.ts:55`、`ReportView.tsx:106`、`Export.ts:26` | 无 | 直接 | 高 | — |
| 续跑要完整 `RetrieveResult`，含未引用段落 | 仓库代码 | 11-23 | `Orchestrator.ts:145-149`；`Writer.ts:122-125` 注释 | 无 | 直接 | 高 | — |
| 同一 `objectId` 的内容在运行中会被替换 | 仓库代码 | 11-23 | `PaperEvidenceLedger.ts:63-81,145-151` | 无 | 证据表必须后写覆盖 | 高 | — |
| 评估者、审稿、修订不发 plan 事件 | 仓库代码 | 11-23 | `initializeFixedPlan` 不 emit（`Evaluator.ts:58-63`、`WriterReview.ts:198-199,291-299`） | 无 | 只带改动项前要补发 | 高 | — |
| `TodoState.snapshot()` 返回内部数组引用 | 仓库代码 | 11-23 | `TodoState.ts:95-97`；实时 SSE 延迟序列化（`SSE.ts:57-58`） | 无 | 导出文件里的待办显示最终状态 | 高 | — |
| 冻结段落不能改为引用论文库 | 本机数据库实测 | 11-23 | 30% 不在运行库，2% 正文已变 | 无 | 直接 | 高 | — |
| 45/53 个旧运行的 facts 段落在别处没有完整 `RetrieveResult` | 本机数据库实测 | 11-23 | 36,454 段中 21,767 段只在 facts 里（旧运行检查点不带 `paperEvidence`） | 无 | 回填时证据表要容纳只有 facts 字段的段落（§4.1） | 高 | — |
| 大字段排在小列前会让扫描走溢出页 | sqlite.org/fileformat.html（官方）+ 本机实测 | 11-23 | 读 `created_at`（排在 `data` 后）冷读 0.78 s，读 `event_type` 0.01 s | 无 | 拆表即可避免 | 高 | 改 `dr_events` 结构时 |
| 大内容另存、事件带引用（claim check），引用方要负责生命周期 | learn.microsoft.com/azure/architecture/patterns/claim-check；docs.temporal.io/external-storage（官方） | 11-23 | 两者都把 GC 与悬空引用列为主要风险；Temporal 用内容哈希去重 | Azure 的原子性风险在单个 SQLite 事务里不存在 | 证据表与事件同事务写，按 `query_id` 级联删除 | 高 | — |
| 快照只留最新一份，是可丢弃的缓存 | docs.axoniq.io snapshotting（官方）；event-driven.io（实践） | 11-23 | Axon 默认只留一份，新快照覆盖旧的 | Axon Server 旧版不能删快照 | 检查点一运行一行 | 高 | 需要检查点历史调试时 |
| 检查点压缩：zstd-3 5.3×/11 ms，brotli-q4 5.7×/27 ms，gzip-6 4.4×/81 ms | 本机实测（5.8 MB 检查点，n=1）；nodejs.org/api/zlib.html | 11-23 | zstd 在 Node v22.15 / v23.8 加入，仍为 Experimental；发版用 Node 22.x | — | 去重后检查点一两百 KB，不压缩 | 中 | 检查点再变大时 |
| auto_vacuum=NONE 时删掉的页会被后续写入复用，文件不缩小；改成 INCREMENTAL 要先 VACUUM | sqlite.org/pragma.html、lang_vacuum.html（官方） | 11-23 | 原文 | 无 | 7 天清理本身就能让文件停止增长 | 高 | — |
| VACUUM 最多需要两倍空闲磁盘，经 WAL 写入，有未完成语句时失败 | sqlite.org/lang_vacuum.html（官方）+ 实践文章 | 11-23 | 原文；本机副本 VACUUM 9.5 s、VACUUM INTO 6.9 s | WAL 在 VACUUM 后不缩小，要 `wal_checkpoint(TRUNCATE)` | 回填后手动做一次 | 高 | 数据库 > 5 GB 或用户磁盘紧张 |

### 2.3 存储方式

**推荐：** 运行证据表 + 事件带 id，检查点独立成表、不压缩【来源质量：高】

**反向检查：**
- claim check 的通病是悬空引用、孤儿内容、多一次查找。这里证据和事件写在同一个事务里，删除跟着 `query_id` 级联，所以前两项都不存在；多一次查找只发生在回放和续跑时，是一次按主键的批量读取。
- 检查点压缩搜到的问题是 `json_extract` 不能用、zstd 还是实验接口、默认 brotli 很慢（4 s）。去重后检查点已经很小，所以不压缩。
- 写成文件（04-28 时的想法）：文件比数据库快的优势只在读取速度上；代价是崩溃后的一致性、Windows 杀毒的写入开销，备份也要另带一个目录。检查点只在续跑时读一次，所以不采用。

### 2.4 空间回收

**推荐：** 靠清理让文件停止增长，回填后手动 VACUUM 一次【来源质量：高】

**反向检查：** VACUUM 后 WAL 可能涨到和库一样大，而且不会自动缩小（n8n、Home Assistant 都有报告），所以要跟一次 `wal_checkpoint(TRUNCATE)`；用户磁盘快满时会失败（SQLITE_FULL）。所以不自动执行，只在回填脚本里手动做一次。

## 3. 设计讨论

### 3.1 去重做到哪一层

我最初说"done 运行的检查点可以删"、"事件可以引用论文库的段落"，查数据后两条都不成立（§2.1）。

可选的有两种：每个运行一份，或者跨运行按内容哈希共享。按内容算，不重复的段落只有 26 MB；按运行算是 51 MB，跨运行共享能再省一半。但共享就要在删除运行时回收没人引用的行，也就是要做引用计数。

**用户决定（11-23）：每个运行一份。** 证据表按 `query_id` 级联删除，保留"冻结"的含义。

### 3.2 前端看到的形状

一种是前端也改成按 id 去取证据，回放帧会更小，但前端的所有读取方都要改。另一种是数据库里只存 id，回放时从证据表补回，前端不动。

**用户决定（11-23）：数据库只存 id，前端形状不变。** facts 实时推送仍是全量，回放时补回。章节证据前端本来不读，实时推送和入库都只带 id。

### 3.3 `--draft-events` 还要用

审计发现，写作中途崩溃时导出的事件文件里没有 `dr_writing_facts`（它只在最后发一次），章节事件是 `--draft-events` 唯一的证据来源。我问过这条路径是否还用：

**用户决定（11-23）：还要用。** 改成按 `--query-id` 从证据表读证据，事件文件只提供大纲和正文。实时流导出的文件里章节事件只带 id，所以 `--draft-events` 必须同时给 `--query-id`。

### 3.4 检查点

可选：留在事件表里只把证据换成 id；拆成独立表不压缩；拆表再压缩。

**用户决定（11-23）：独立表，不压缩。** 理由：检查点不是给客户端看的事件，现在所有读事件的地方都要特地排除它；去重后检查点平均只有一两百 KB。

保留多久：用户先要求写作回放"只保留最近 7 天这样"，又确认**只清理 done 运行**，失败和取消的运行保留，不影响产品续跑。证据表不跟着清，前端一直要用。

### 3.5 待办事件

**用户决定（11-23）：check 和 skip 只带改动项，固定计划补发 plan 事件。** `resume-dr` 改成按 agent 逐条累加来重建：plan 事件替换整个列表，check/skip 更新对应那一项。改动项要先复制再发出，顺便修掉快照按引用传的 bug。

丢掉的信息：`promoteNext` 改了另一项的状态，以及 `stepsSpent`。现在没有读取方用到这两项。

### 3.6 存量：改变 11-02 的决定

10-26 用户定过"存量不回填"，11-02 又把"17 条 DR 事件去 `rawRecord`"列进了放弃清单。这次问"已有运行怎么处理"时，**用户选了回填一次（11-23）**。因此读取端只认新形状，不保留旧形状的兼容代码（根 `CLAUDE.md`「不加 backward-compat shim」）。`abandoned.md` 那一行的「17 条 DR 事件去 `rawRecord`」由本次回填覆盖，要同步改掉。

## 4. 设计

### 4.1 数据模型（`DB/Schema.ts`）

```text
dr_run_evidence
  query_id       text  NOT NULL  → queries.id ON DELETE CASCADE
  canonical_id   text  NOT NULL
  kind           text  NOT NULL   -- paper_chunk | clinical_trial | fda_label | fda_safety | database_record
  data           text  NOT NULL   -- 该条证据的 JSON（不含 rawRecord）
  PRIMARY KEY (query_id, canonical_id)

dr_checkpoints
  query_id       text  PRIMARY KEY → queries.id ON DELETE CASCADE
  stage          text  NOT NULL
  data           text  NOT NULL   -- drCheckpointSchema，paperEvidence 改为 paperEvidenceIds: string[]
  updated_at     text  NOT NULL
```

- `data` 是 `DrEvidenceItem`（`withoutRawRecord` 之后）。`rawRecord` 仍只放在检查点的 `domainEvidence` 和 `queries.references` 里，供续跑和追问使用，行为和 `c8320234` 一致。
- **回填时只有 facts 字段的旧段落**：45 个旧运行里有 21,767 段，别处找不到完整的 `RetrieveResult`。为它们单独定义一个 kind `paper_passage`，字段就是 facts 的 `EvidenceChunk`；回放 facts 只需要这些字段。不补造缺的字段。新运行一律写完整的 `paper_chunk`。
- 列顺序：小列在前，`data` 放最后。

### 4.2 写入

| 时机 | 写什么 |
|---|---|
| 章节完成、修订后定稿（`Writer.ts:181,470`） | 先把引用到的证据写进 `dr_run_evidence`（后写覆盖），再发事件 `evidenceIds: string[]`；实时推送同样只带 id |
| `dr_writing_facts`（`Writer.ts:543`） | 把注册表里全部论文段落写进 `dr_run_evidence`；入库的事件是 `{ references, evidenceChunkIds }`，实时推送仍发全量 `{ references, evidenceChunks }` |
| 检查点（`Orchestrator.ts:241`） | 注册表里的论文段落写进 `dr_run_evidence`，`dr_checkpoints` upsert 一行，两步在同一事务里 |
| `manage_todo`（`Tools.ts:362`） | plan：`{ agentId, action, items }`；check/skip：`{ agentId, action, itemId, item }`，`item` 是复制出来的 |
| 固定计划（`initializeFixedPlan`） | 补发一次 plan 事件 |

证据写入都经新的 `Services/Query/DeepResearch/RunEvidenceRepository.ts`。`DrEventRepository.ts` 里的 `replaceDrCheckpoint`、`hasDrCheckpoint`，以及 `getLastDrEvent(…, "dr_checkpoint")` 改为读写 `dr_checkpoints`。

**入库和实时推送不一样的地方只有 facts**：入库是 id，实时是全量。这是唯一需要回放时补回的事件，`createDrEventEmitter` 要支持"入库的 data 和推送的 data 分开传"。

### 4.3 读取迁移清单

| 读取方 | 改法 |
|---|---|
| `Replay.ts:78-99` | 遇到 facts：按 `evidenceChunkIds` 批量读 `dr_run_evidence`，还原成 `evidenceChunks`（`evidenceRegistryToChunks` 的字段），形状和实时推送一致 |
| `Routes/Queries.ts:407-421` `/events` | 不补回（只有 CLI 用它，CLI 不读这些字段） |
| `Orchestrator.ts:145-149` 续跑 | 按 `paperEvidenceIds` 从 `dr_run_evidence` 读完整 `paper_chunk`；缺 id 就报错，不静默跳过 |
| `Orchestrator.ts:474,542`、`resume-dr.ts:274-284` | 改读 `dr_checkpoints` |
| `resume-dr.ts:363-396` `--draft-events` | 证据按 `--query-id` 从 `dr_run_evidence` 读；没给 `--query-id` 时报错 |
| `resume-dr.ts:317-326` | 删除：不再用 facts 的缺字段段落覆盖完整证据 |
| `resume-dr.ts:616-617,729-776` | 按 agent 逐条累加重建待办列表 |
| `AgentCard.tsx:298-368,468-477` | plan 读 `items`，check/skip 读 `item` |
| `TimelineModel.ts:188` | 不变 |
| `test-dr-e2e.ts` 中待办、章节、facts 相关的检查 | 按新字段名改 |
| `lastStretchSeconds` | 检查点移出后不再算进最后一段的时间，这是预期的变化 |
| `getDrEvents` 里 `ne(eventType, "dr_checkpoint")` 的过滤、`EventRegistry.ts:70`、`Types/Sse.ts:44` | 拆表后删掉 `dr_checkpoint` 事件类型 |

改完后 grep `dr_checkpoint`、`evidenceChunks`、`"evidence"`、`snapshot`，核对上表之外没有遗漏的读取方。

### 4.4 清理

启动维护（`maintainWorksAtStartup` 旁边新加一个 DR 维护函数）删除 `queries.status = 'done'` 且 `dr_checkpoints.updated_at` 早于 7 天的行，每次删除记一条 info 日志。不在启动时做 VACUUM。

### 4.5 回填（一次性）

脚本放在 `scripts/` 下，在本机库上执行。正式发布前不往 `DB/Migrations.ts` 里加步骤。

1. 先备份：`VACUUM INTO data/app.db.bak-<date>`。
2. 按运行分批，每个运行一个事务。按 seq 顺序把证据写进证据表，后写覆盖：
   - 章节事件的 `evidence`
   - 检查点的 `paperEvidence`
   - facts 的 `evidenceChunks`：完整的 `paper_chunk` 已存在就不用缺字段的版本覆盖，否则写成 `paper_passage`
   - `rawRecord` 一律去掉
3. 改写事件：
   - 章节、facts：带 id
   - 待办：plan 改成 `items`，其余改成 `item`。旧运行评估者的计划从它第一条快照补出来
   - 检查点：每个运行最新一份移进 `dr_checkpoints`，其余删除
4. 核对：
   - 抽 5 个运行，回填前后 `buildQueryReplay` 的 facts 帧逐字节相同
   - 对一个写作阶段检查点跑一次续跑预检：读出来的注册表与原 `paperEvidence` 一致
   - 外键检查无违例
5. 一次 `VACUUM`，再 `PRAGMA wal_checkpoint(TRUNCATE)`。

### 4.6 预估

| 项 | 全库 |
|---|---|
| 去掉 | 章节证据 75 MB；facts 段落 68 MB；检查点证据 55 MB（含 45 MB 旧残留）；待办改动事件的快照约 23 MB |
| 新增 | `dr_run_evidence` 约 80 MB |
| 结果 | `dr_events` + 新表约 220 MB（原 367 MB）；新运行每个约降 55–60% |

都是按 JSON 长度估的，实施第 1 步先在副本库实测。

**实测（11-23，副本库，SQL 模拟回填后 VACUUM）：**

| | 回填前 | 回填后 |
|---|---|---|
| `dr_events` + `dr_run_evidence` + `dr_checkpoints` + 索引 | 371 MB | 243 MB（事件 116.5、证据 112.9、检查点 9.3、索引 4.7） |
| 库文件 | 1.63 GB | 1.50 GB |
| 11-01 后的 24 个运行 | 108 MB | 70 MB（事件 25.1、证据 39.8、检查点 4.8），−35% |

新运行比预估的 55–60% 省得少：证据表存的是完整 `RetrieveResult`（平均 2.3 KB/段，其中正文 1.6 KB），比 facts 里缺字段的版本大；每个运行注册表约 1,200 段，大多没被引用，但续跑需要。证据表里 `paper_passage`（旧运行只在 facts 里的段落）占 39.8 MB。剩下最大的是 facts 的 `references`（24.2 MB，§6）和 `dr_agent_thinking`（18.6 MB）。

模拟里证据表用的是带 rowid 的表加 `UNIQUE(query_id, canonical_id)`：`WITHOUT ROWID` 实测 159.5 MB，大值在 WITHOUT ROWID 表里溢出效率低，所以不用。

## 5. 实施步骤

| 阶段 | 范围 | 改动量 | 验收 |
|---|---|---|---|
| 1 | 副本库实测 §4.6；新表（`Schema.ts` → `yarn db:sql`）与 `RunEvidenceRepository` | 约 150 行 | 新表、级联删除、typecheck 通过 |
| 2 | 写入端：章节、facts、检查点、待办、固定计划补发 plan；`createDrEventEmitter` 支持入库和推送分开传 | 约 200 行 | 跑一次真实 DR：事件只带 id，实时页面显示正常 |
| 3 | 读取端：回放补回、续跑、`resume-dr`（含 `--draft-events`）、前端待办、e2e 检查；删除 `dr_checkpoint` 事件类型 | 约 250 行 | 同一运行实时页面与刷新后回放一致；中途注入失败后产品续跑成功；`resume-dr --mode write` 和 `--draft-events` 各跑通一次 |
| 4 | 启动清理 | 约 40 行 | 把副本库时间改成 8 天前，确认 done 运行的检查点被删、失败运行的保留 |
| 5 | 回填脚本，先在副本库执行，再在本机库执行 | 约 250 行 | §4.5 第 4 步核对全部通过；记录前后体积 |
| 6 | 文档：本文状态、`abandoned.md` 那一行、`docs/architecture.md` 的数据模型、根 `CLAUDE.md` 计划追踪 | — | — |

每个阶段过了 typecheck 和 lint 就提交（根 `CLAUDE.md` Git 纪律）。

## 6. 未决问题

1. facts 的 `references` 与 `queries.references` 重复约 24 MB。追问要用后者里的 `rawRecord`，能不能让 facts 回放时从 `queries.references` 补回（去掉 `rawRecord`）？要先核对两者在 done 运行上是否总是一致（`test-dr-e2e.ts:1066-1072` 只检查新运行）。

## 7. 来源

**技术文档**
- https://www.sqlite.org/intern-v-extern-blob.html、https://www.sqlite.org/fasterthanfs.html、https://sqlite.org/fileformat.html、https://www.sqlite.org/json1.html、https://www.sqlite.org/pragma.html、https://www.sqlite.org/lang_vacuum.html
- https://nodejs.org/api/zlib.html
- https://learn.microsoft.com/en-us/azure/architecture/patterns/claim-check、https://docs.temporal.io/external-storage
- https://docs.axoniq.io/axon-framework-reference/5.4/snapshotting/、https://event-driven.io/en/snapshotting-strategies/
- https://github.com/phiresky/sqlite-zstd、https://sqlite.org/zipvfs/doc/trunk/www/readme.wiki（不采用的扩展方案）

**代码库**：§4.3 列出的文件与行号；`git show c8320234`（去 `rawRecord`）、`9cf51b3d`（只留最新检查点）

**本机数据**：`data/app.db` 只读查询（11-23）；副本库上的 VACUUM 与删除计时

**用户决定（11-23）**：§3.1–3.6 各节

## 8. 实施结果（11-23）

### 8.1 与设计的偏离

- **固定计划的 plan 事件只给新运行补发**，回填不补。§4.5 原写「旧运行评估者的计划从它第一条快照补出来」：要插行就得整体挪 seq，而页面的计划视图只读 plan 事件、要完整列表的 `resume-dr` 读的是事件文件而不是库里的行，补了没有读者。
- **106 条旧证据不进证据表**：83 条 FDA 说明书早于 `applicant` 字段、23 条论文段早于 `chunkIndex`，按现在的 schema 解析不了，也没有代码能用它们续跑。章节事件照样只带 id；这些记录在报告的 `references` 里还在。脚本统计后跳过，不补造字段。
- **回填顺带去掉 16 条旧 facts 里 `references` 的 `rawRecord`**（11-01 前写入，共 16 MB）。这是 11-02 列入放弃清单的那一项，由本次回填覆盖（§3.6）。
- **证据表用带 rowid 的表加唯一索引**，不用 `WITHOUT ROWID`：模拟时后者 159.5 MB、前者 112.9 MB（§4.6）。
- §4.3 的 `test-dr-e2e.ts` 不用改：它只读 `action`、`agentId`、`status`、`final`。

### 8.2 验证

| 项 | 结果 |
|---|---|
| typecheck（前后端）、lint、`db:sql --check` | 通过 |
| 前端 Dr 页测试 | 8 个文件 32 项通过 |
| `test-dr-report-architecture` / `test-dr-fda` / `test-dr-clinical-trials`（副本库） | 135 / 39 / 27 通过 |
| 仓储往返（副本库临时脚本） | 13 项通过：检查点存 id、读回顺序与内容一致、后写覆盖、facts 行只存 id 且回放与实时同形、`paper_passage` 只供 facts、done 运行 8 天前的检查点被清、失败运行保留、删运行级联 |
| 回放前后对比：7 个运行（最大的 4 个、新运行 3 个、一个失败运行），旧代码读原库 vs 新代码读回填库 | 每类事件归一化后逐条一致；快照帧 17.2 → 3.8 MB（`dr-writer-replay-20261024b`）、9.6 → 3.7、7.8 → 5.5 MB；构建用时 127 → 49 ms，新运行持平（77–88 ms） |
| 续跑：5 份检查点（3 份写作、评估完成、研究中各 1） | 新存储读出与原检查点行 `JSON.stringify` 完全一致 |
| `resume-dr --mode write`（`dr-test-1795070243873`） | 读到写作检查点与 20,573 字评估，进入写作阶段后停止 |
| `resume-dr --draft-events`（11-19 崩溃文件，章节证据改成 id） | 从证据表恢复 4/10 节与 68 条证据，从第 5 节接着写；不给 `--query-id` 时报错 |
| 回填 `--verify`（本机库，先 `VACUUM INTO data/app.db.bak-20261123-pre-dr-dedup`） | 108 个运行 5.4 s，0 处不一致；`integrity_check` ok，外键无违例 |

### 8.3 体积（本机库，回填并 VACUUM 后）

| | 前 | 后 |
|---|---|---|
| `dr_events` | 371 MB | 109.3 MB |
| `dr_run_evidence` + `dr_checkpoints` + 索引 | — | 125.1 MB |
| 合计 | 371 MB | 234 MB（−37%） |
| `data/app.db` | 1.64 GB | 1.49 GB |

13 份检查点里 11 份属于 done 运行；下次启动守护进程时，其中 8 份（早于 11-16）会被 7 天规则清掉（副本库上实测）。

### 8.4 下一步

- 下一次真实 DR 运行：核对实时页面与刷新后的回放一致，记下新运行的 `dr_events` 与证据表体积（新运行的实测只来自回填，没有一次完整运行）。
- 回填前的备份 `data/app.db.bak-20261123-pre-dr-dedup`（1.63 GB）已按用户要求删除（11-23），回填前的状态不再可恢复。
- §6 的 facts `references` 与 `queries.references` 重复（约 24 MB）仍未处理。
