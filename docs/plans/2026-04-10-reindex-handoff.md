# 重索引命令设计 Handoff

> 日期：2026-04-10
> 状态：待设计
> 前置：Daemon + CLI + MCP 架构已完成

## 背景

切换 Embedding 模型后（如 Qwen3-VL-Embedding-2B → Qwen3-Embedding-4B），已有的向量与新模型不兼容——维度不同或语义空间不同。需要用新模型重新 embed 所有已有文本。

**已有基础设施：**
- `settings` 表 `reindexRequired` 列：embedding model/dimensions 变更时自动设为 1
- `QueryExecutor.ts`：查询前检查 flag，需要重索引时返回 503 拒绝
- `settings show`：黄字警告 `⚠ Re-index required`
- daemon 启动：日志警告
- `isReindexRequired()` / `clearReindexFlag()`：已导出
- OCR 结果已缓存在 DB（`evidence_objects.sourceText` + `retrieval_views.content`），不需要重新 OCR

## 核心问题

### 1. 原子性

重索引不是"跑完就行"——必须是原子的，旧数据和新数据不能混在一起：

- **旧向量**：LanceDB `embeddings` 表，维度 = 旧模型（如 1024）
- **新向量**：维度 = 新模型（如 2560）
- 混合状态 = ANN 查询直接报错（维度不匹配）

**方案选项：**

A) **双表切换**（推荐）：
   - 创建新 LanceDB 表 `embeddings_new`
   - 逐批 embed + 写入 `embeddings_new`
   - 全部完成后：删 `embeddings` → 重命名 `embeddings_new` → `embeddings`
   - 失败时：删 `embeddings_new`，旧表不动
   - 查询在切换瞬间前一直用旧表（旧模型仍可查，只是不精确）

B) **清空重建**：
   - 清空 `embeddings` 表
   - 逐批 embed + 写入
   - 失败时：表半空，查询无结果但不 crash
   - 更简单，但中途失败代价更大

C) **原地逐条替换**：
   - 逐条删旧向量 + 写新向量
   - 维度不同时 LanceDB 可能不允许（同一表不能混维度）
   - 不可行

### 2. 中途失败恢复

embed API 可能失败（网络、限流、余额不足）。需要：

- **进度持久化**：已处理到哪个 chunk（DB 或文件记录 last_processed_id）
- **可恢复**：`citemine reindex --resume` 从上次断点继续
- **超时容忍**：单条 embed 失败不 abort 全局，记录 failed IDs，最后汇总

### 3. 重索引期间的查询策略

| 方案 | 用户体验 | 复杂度 |
|------|---------|-------|
| 拒绝所有查询（当前行为） | 最安全但用户等很久 | 最简单 |
| 用旧向量查询 + 警告"结果可能不准" | 可用但有误导风险 | 双表方案支持 |
| FTS-only 降级 | 可用，只是没有向量召回 | 需要 QueryExecutor 适配 |

建议：双表方案 + 重索引期间用旧表查询 + 完成后原子切换。

### 4. 数据规模估算

| 指标 | 当前值 |
|------|-------|
| 论文数 | ~200 篇（测试库） |
| chunks 总数 | 查 `SELECT COUNT(*) FROM retrieval_views` |
| 每条 embed API 调用 | ~10-50ms（SiliconFlow） |
| 批量大小 | embedding concurrency=16，batch 由 API 决定 |
| 预估总时间 | 几千条 chunks × 50ms / 16 并发 ≈ 几分钟 |
| 生产规模（万篇） | 线性增长，可能需要 30min+ |

### 5. 命令设计

```bash
citemine reindex                    # 开始重索引（前台，显示进度）
citemine reindex --status           # 查看重索引进度（如果在后台运行）
citemine reindex --resume           # 从断点恢复
citemine reindex --library <id>     # 只重索引指定 library
```

作为 daemon API：
```
POST /api/reindex              → 启动重索引任务（TaskRegistry 后台），返回 taskId
GET  /api/reindex/status       → 进度查询
POST /api/reindex/cancel       → 取消
```

### 6. 迁移期间新写入（pt-online-schema-change 的 trigger 等价物）

重索引期间如果用户上传新论文，`IngestionPipeline` 的 embed 写入目标必须是 `embeddings_new`（新模型），不能写入旧表。否则新论文的向量会在切换后丢失。

**方案：** `IngestionPipeline` 的 embed 逻辑读取一个全局 flag（如 `getActiveEmbeddingsTable(): "embeddings" | "embeddings_new"`）决定写入哪个表。重索引启动时切到 `embeddings_new`，完成切换后回到 `embeddings`。

同理，重索引期间的查询如果用双表方案（旧表继续查），ANN 搜索需要感知用哪个表。

这和 MySQL `pt-online-schema-change` 的 trigger 双写是同一个问题——确保迁移期间的增量数据不丢。

### 7. 实施步骤（建议顺序）

1. 确认 LanceDB API 支持表重命名（查文档）
2. 实现双表方案：create `embeddings_new` → batch embed → rename
3. 进度持久化：用 DB 表或临时文件记录 progress
4. CLI 命令 + API 端点
5. 查询策略适配（重索引期间用旧表 or FTS-only）
6. E2E 测试：200 篇库重索引 + 中途中断 + 恢复

### 7. 相关文件

| 文件 | 作用 |
|------|------|
| `src/Services/Settings.ts` | `isReindexRequired()` / `clearReindexFlag()` |
| `src/Services/Query/QueryExecutor.ts` | 查询前 reindex 检查（503 拒绝） |
| `src/DB/Client.ts` | `getLanceDb()` LanceDB 连接 |
| `src/Services/Ingestion/IngestionPipeline.ts` | 现有 embed 逻辑（`embedChunks`），可复用 |
| `src/Lib/TaskRegistry.ts` | 后台任务管理，重索引作为长任务运行 |
| `src/DB/Schema.ts` | `retrievalViews` 表（已有文本的来源） |
