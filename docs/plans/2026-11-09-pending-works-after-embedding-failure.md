# 向量写入失败的论文：先被检索到，重启时再被删掉

日期：2026-11-09。状态：已定位，未修，等用户定修法。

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

## 修法候选（待定）

1. **失败即撤回**：向量写入失败时当场删掉这篇的行（与"入库失败"的提示一致），不留在库里。简单；代价是全文已提取、只差向量的论文要重新下载提取（OCR 缓存还在，提取很快）。
2. **保留并补向量**：失败时标为另一个状态（如 `embedding_failed`），全文检索照常可用，下次启动或下次运行时补写向量；启动清理只删真正崩溃留下的。保住已做的工作，但要多一个状态和补写的路径。
3. 两种都要做的：启动清理之前先确认这些 `pending` 有没有被运行引用；以及检索要不要排除未就绪的论文（排除则方案 2 下检索不到，等于方案 1）。

## 下一步

用户定修法后实施；实测方式是模拟向量接口失败（如设一个无效地址）跑一次在线快搜，再重启，看论文与运行的证据是否保住或被干净撤回。
