# Session Handoff: Cache Hit Rate 排查 → 管线统一 (2026-04-30)

## 本次完成

### 排查链条
从 DR ~80% cache hit rate 出发，经 7 层下钻定位到 HTML 管线 chunk 切分缺失（4.1% chunks 占 36.8% 内容，最大 148K tokens tool result）。完整推理链见 `docs/research/2026-04-30-cache-hit-rate-investigation.md`。

### 实施（commit `a13b5e6`）
19 files, +918/-137。

1. **OCR/HTML 后处理统一**：chunk 切分、噪声过滤、非证据检测统一到 `ObjectProjection.ts` 汇合点。消除 3 处重复（MarkdownToRegions 3000 / PostProcessor 2000 / convertToContentRegions 4000）
2. **三层切分算法**：`\n\n`（段落）→ `\n`（行）→ 句子边界，均 ≤3000 chars，通过 `greedySplit` 递归实现
3. **Per-chunk 编号体系**：`pageNum` = 1-indexed chunk 序号（LLM 导航用），`sourcePage` = 原始页码（前端展示用，新增 DB 列）
4. **read_paper 重设计**：参数 `start`/`end` 按 chunk 编号，topK 50→20，范围 3→5，tool 描述引导 LLM 用 `chunk N` 查上下文
5. **非证据过滤增强**：caption 检查 + Harvard ref pattern + NON_EVIDENCE_RE colon optional
6. **Defuddle heading**：`#{2,3}` → `#{1,3}`
7. **fulltextSource 透传**：PaperMetadata → RetrieveResult，HTML 论文 evidence 不展示页码

## 未完成

### 1. 存量 chunk 清洗（重要，需设计）

**问题**：现有 DB 中 55 个巨型 chunk（最大 30K chars）不会被自动修复。`reindex` 只重嵌入，不重新切分。新入库的论文走新逻辑没问题，但存量数据需要重投影。

**更深层问题**：chunk 清洗算法会持续改进（切分策略、过滤规则、编号方式）。服务上线后，如何在不中断服务的情况下逐步更新存量 chunk？

**需要设计的方案**：
- 方案 A：**版本化 projection** — `evidence_objects` 加 `projection_version` 字段，每次算法变更递增版本号。后台任务扫描低版本 chunk，从 `rawPayload` 重新 `projectRegions`，按优先级逐步更新（活跃 library 优先）。类似数据库 migration 但针对 chunk。
- 方案 B：**reindex 扩展** — 扩展 `reindex` 命令支持 `--reproject` 模式，从 rawPayload 重建 evidence_objects + retrieval_views + embeddings。一次性操作但可断点续传。
- 方案 C：**惰性重投影** — 论文被检索命中时检查 projection_version，过期则即时重投影。延迟高但零维护。
- 核心权衡：方案 A 最稳健（后台渐进，不影响用户），但需要 projection_version 追踪 + 后台任务调度；方案 B 最简单但需要停机；方案 C 最懒但检索时延迟不可预测。

### 2. 已知遗留

- `formatChunkLabel` 在 `Services/` 而非 `Lib/`（文件头自己承认了，LlmHelpers.ts 整个文件都应搬但不值得单独搬一个函数）
- `ParaSplit.ts` 的 `MAX_REGION_CHARS = 2000` 是合并阈值（非切分），与 ObjectProjection 3000 不冲突但数值不同
- `readPaperParamsSchema` 第二个 refine 的 null-guard 是死代码（Zod 不支持 refine 间类型窄化，移除会 tsc 报错）

## 下一步优先级

1. **存量 chunk 清洗方案设计**（上面 §1）
2. provenance 驱动的 3 项优化（禁用 s2_rec / enrich 跳过 / timeout 收紧）
3. 后端批 1 清理（schema 一致性 5 项）
4. 前端开发继续
