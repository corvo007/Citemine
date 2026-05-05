# API Endpoints Reference

从 CLAUDE.md 移出的详细端点列表。设计原则见 CLAUDE.md "API 设计原则" section。

## Settings API

per-page 保存，每个设置页面对应一个 POST：

```
GET  /api/settings              完整配置（只读，前端一次加载）
POST /api/settings/providers    LLM 服务列表（Provider[] 完整覆盖，后端自动生成 ID）
POST /api/settings/embedding    嵌入模型配置
POST /api/settings/reranker     重排模型配置
POST /api/settings/search       搜索引擎 + PDF 源 + 下载 + 全文获取
POST /api/settings/retrieval    检索参数 + 期刊质量
POST /api/settings/ocr          OCR 配置
POST /api/settings/llm          LLM 角色分配（planner/answer/summarizer/dr.*）
POST /api/settings/deepResearch DR 步数限制（maxRounds、maxStepsPerAgent 等）
POST /api/settings/presets      预设 CRUD（data = 完整 RuntimeSettings 快照，存到 ${DATA_DIR}/presets/）
```

## 后台任务（TaskRegistry + Observer SSE）

长任务（查询、DR、论文导入、Zotero）通过 `Lib/TaskRegistry.ts` 在后台运行，不绑定 SSE 连接。SSE 只是观察者，断开不取消任务。

- **创建**：`startBackgroundTask(taskId, executor)` → 返回 AbortSignal
- **观察**：`attachObserver(taskId, write)` → 回放 ring buffer + 附加为实时观察者
- **取消**：`cancelTask(taskId)` → 唯一取消方式
- **重连**：各 Route 的 `GET /:id/stream` → 从 DB 回放 + 附加观察者
- **清理**：完成后 5 分钟自动从 registry 移除

API 端点模式：

```
POST /api/queries              → 创建查询 + 返回 SSE 观察流
GET  /api/queries/:id/stream   → 重连到运行中的查询
POST /api/queries/:id/cancel   → 显式取消
POST /api/papers/upload        → 上传 PDF + 返回 SSE 进度流
GET  /api/papers/tasks/:id/stream → 重连
POST /api/papers/tasks/:id/cancel → 取消
POST /api/zotero (import/export/sync) → 返回 SSE 进度流
GET  /api/zotero/tasks/:id/stream    → 重连
POST /api/zotero/tasks/:id/cancel    → 取消
```
