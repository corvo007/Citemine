# 向量写入失败的论文：先被检索到，重启时再被删掉

日期：2026-11-09。状态：**已修复并实测**（用户选"失败即撤回"，`8ffdfcc9`）。

## 现象

11-09 RLHF 实测（`docs/plans/2026-11-07-second-stage-evidence-selection.md` 同日条）：

1. 第一次在线快搜时，SiliconFlow 向量接口持续超时（每次 60 s，重试 3 次）。日志里几篇论文是 `Ingestion failed — Stopped after queueing 0 of N vectors`，进度写着 `Ingested 2/5 papers from 10 candidates (⚠ embedding failed)`。
2. 接口恢复后，同一题在同一个库重跑，34 s 出 8 段、4 篇论文：用的是第一次留下的论文。
3. 守护进程重启时日志写 `Cleaned 10 stale pending works and 5 stored PDFs`：测试库从 11 篇变成 1 篇，第二次运行的 8 段里 6 段的 `work_id` 变成 null（`ON DELETE SET NULL`），正文段总数从 126,686 降到 124,107。

## 根因

- 入库先写论文、证据对象、检索视图与全文索引，并打上库标签，`works.embedding_status = 'pending'`（`IngestionWriter.ts`）；向量全部写完才改成 `ready`（`EmbeddingWriter.ts`）。
- 向量写入失败时（`pushAllEmbeddings` 抛 `Stopped after queueing …`），这一篇只记失败，行不回滚，状态留在 `pending`。
- 按 DOI 去重只复用 `ready` 的论文（`findIndexedWorkByDoi`、`findReusableFullTextByDoi`），但本地检索（FTS）不看状态，于是这些论文照样被检索、显示成证据、写进运行的 `contexts`。
- 启动清理把所有 `pending` 当成"崩溃留下的"删掉（`WorkMaintenance.ts`：`listStalePendingWorks`）。前提"只有崩溃才会留下 pending"不成立：服务商超时这种普通失败也会留下（第一原则 #20 前提漂移）。

## 影响

服务商一次超时，就会让一批论文在用户的库里出现、能被引用，过一次重启又悄悄消失；引用过它们的快搜、DR 与追问的证据卡片失去论文（标题等快照还在，打开原文、PDF、摘要都没了）。

## 修法候选（11-09 用户选 1）

1. **失败即撤回**：向量写入失败时当场删掉这篇的行（与"入库失败"的提示一致），不留在库里。简单；代价是全文已提取、只差向量的论文要重新下载提取（OCR 缓存还在，提取很快）。
2. **保留并补向量**：失败时标为另一个状态（如 `embedding_failed`），全文检索照常可用，下次启动或下次运行时补写向量；启动清理只删真正崩溃留下的。保住已做的工作，但要多一个状态和补写的路径。
3. 两种都要做的：启动清理之前先确认这些 `pending` 有没有被运行引用；以及检索要不要排除未就绪的论文（排除则方案 2 下检索不到，等于方案 1）。

## 实施（`8ffdfcc9`）

- `withdrawUnembeddedWorks`（`IngestionPipeline.ts`）：一次运行的向量队列跑完后，它写过的论文里仍是 `pending` 的不会再补齐，当场删向量、删行、删文件；向量删不掉时留给启动清理，并 warn。
- 批量入库（上传、导入、连接器）：原来只回滚结果为"已入库"的论文，推送向量时抛错、结果为"失败"或"取消"的论文行留在库里；改为不论结果，凡 `pending` 都撤回。下载了却没成为论文的文件照旧清理。
- 在线搜索：原来没有任何回滚；改为记下尝试入库的论文，队列跑完后撤回 `pending` 的，从"已入库"名单里去掉（不再进补检索），改用摘要作证据（与其他入库失败的论文一致），进度里写"Its vectors were not all written; withdrawn"。

## 实测（11-09）

临时把向量接口地址改成本机没有服务的端口（只改 `baseUrl`；向量空间只认模型与维度，不会触发重建），在测试库跑一次在线快搜，跑完原样写回设置并逐字段核对一致。结果：8 篇论文入库后被撤回，运行结束后库里 `pending` 论文为 0，测试库论文数不变；运行正常完成，证据 12 条 = 库里原有那篇的 2 段 + 被撤回论文的 10 条摘要，没有指向已删论文的证据。

## 2026-12-18 修订（前提纠偏与路径统一）

12-12 审查与 12-14 复核发现上述"根因"第 1 条中的前提并不成立：当时 `EmbeddingWriter.ts` 的 `batchEmbedChunk` 每写完一个批次就把批内出现的论文置为 `ready`，跨批论文只要首批成功、后续批失败就会保持 `ready` 并躲过撤回；同时 DR 的 `IngestPapers.ts` 保留了残缺的并行清理副本，`Reextraction.ts` 重抽取也共用 `pending` 状态导致中断后被启动清理误删。2026-12-18 批次已一并修正：改为由 `EmbedRun` 按篇计数、全部视图写入后才置 `ready`（零视图论文入队即置 `ready`），三处入库路径统一经 `finishIngestionRun` 收尾撤回，重抽取改用独立状态 `reextracting`，并在启动延迟一致性检查中增加非破坏性的缺失向量补写（绝不删除 `ready` 或 `reextracting` 论文）。
