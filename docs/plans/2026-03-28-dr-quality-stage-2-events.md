# Stage 2: 事件持久化基础设施

> Master plan: `docs/plans/2026-03-28-dr-quality-master-plan.md`
> 状态：**已实施**（2026-03-29），待 E2E 验证

## 目标

将 SSE 事件全量持久化到 DB，支持前端无状态（刷新/重连后恢复进度）。为 Stage 3 的 todo 事件和 role_handoff 事件提供存储层。

## 前置条件

- Stage 1 完成（有 baseline 数据）

## 设计决策

- `data` 列用 `TEXT` 存 JSON 字符串，不用 SQLite JSON 函数——只有按 `query_id + seq` 顺序读取和 `event_type` 过滤的需求
- `seq` 是 per-query 递增序号，用内存计数器生成（不是全局自增）
- `emitDrEvent()` 是同步 SSE push + 同步 DB insert 的封装，替换现有分散的 `write()` 调用

## Steps

### Step 2.1: `dr_events` 表 DDL + Drizzle Schema

**文件**：`src/DB/Schema.ts`, `src/DB/Seed.ts`

**Schema.ts 新增**：

```typescript
export const drEvents = sqliteTable("dr_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  queryId: text("query_id").notNull().references(() => queries.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  eventType: text("event_type").notNull(),
  data: text("data").notNull(),
  createdAt: text("created_at").default(sql`(datetime('now'))`),
}, (table) => [
  uniqueIndex("idx_dr_events_query_seq").on(table.queryId, table.seq),
]);
```

**Seed.ts 新增**：对应 raw DDL（`CREATE TABLE IF NOT EXISTS dr_events ...`）+ 索引。

**注意**：FK 必须带 `ON DELETE CASCADE`（教训 #10）。

**预估**：~15 行

### Step 2.2: `DrEventRepository`

**文件**：新建 `src/Services/Query/DeepResearch/DrEventRepository.ts`

**接口**：

```typescript
/** 插入一条事件，返回 seq */
export function insertDrEvent(queryId: string, eventType: string, data: unknown): number;

/** 按序拉取事件（增量：afterSeq 之后的） */
export function getDrEvents(queryId: string, afterSeq?: number): DrEventRow[];

/** 获取最后一个指定类型的事件 */
export function getLastDrEvent(queryId: string, eventType: string): DrEventRow | null;
```

**内部实现**：
- 用 `Map<string, number>` 维护 per-query seq 计数器（进程内递增，进程重启时从 DB `MAX(seq)` 恢复）
- `insertDrEvent`：seq++ → `db.insert(drEvents).values(...)` → 返回 seq
- 全用列投影（教训 #11）

**预估**：~40 行

### Step 2.3: `emitDrEvent` 封装

**改动文件**：`AgentLoop.ts`, `Orchestrator.ts`, `Writer.ts`

**核心思路**：创建一个封装函数，同时做 SSE push + DB insert：

```typescript
// 在 DrEventRepository.ts 或独立文件中
export function createDrEventEmitter(queryId: string, write: SseWriter) {
  return function emitDrEvent(eventType: string, data: unknown): void {
    write(eventType as SseEventType, data);
    insertDrEvent(queryId, eventType, data);
  };
}
```

然后将 `ToolContext` 中的 `write` 用法逐步替换为 `emitDrEvent`。

**替换点扫描（grep `ctx.write` 和 `write("`）**：
- `AgentLoop.ts`：`dr_agent_thinking`、`dr_agent_reasoning`（高频，每个 chunk 一次）
- `Orchestrator.ts`：`dr_library_created`、`dr_decomposed`、`dr_progress`
- `Writer.ts`：`dr_progress`、`answer_delta`、`answer`
- `Tools.ts`：`dr_agent_tool`、`dr_ask_user`

**高频事件优化**：`dr_agent_thinking` 和 `answer_delta` 是逐 chunk 推送的，每秒可能几十次。两个选择：
1. **全量存**：简单但写入频繁（SQLite WAL 模式下问题不大，单条 INSERT 微秒级）
2. **聚合后存**：在 Agent 一步结束后，将该步的所有 thinking chunks 合并为一条事件

推荐**方案 2**——步级别聚合。理由：
- 前端重连只需恢复到"哪个 agent 在执行什么"，不需要逐 chunk 回放 thinking
- 减少 INSERT 次数 10-50x
- `answer_delta` 也聚合为 per-section（Stage 4 后自然是 per-section）

**实现**：`emitDrEvent` 对 thinking/delta 类型做 buffer，在 step 结束时 flush 为一条聚合事件。其他事件实时写入。

**预估**：~30 行

### Step 2.4: 事件拉取 API

**文件**：`src/Routes/Queries.ts`

**新增端点**：

```
GET /api/dr/:queryId/events?after=:seq
```

**实现**：
```typescript
app.get("/api/dr/:queryId/events", (c) => {
  const queryId = c.req.param("queryId");
  const afterSeq = Number(c.req.query("after") ?? 0);
  const events = getDrEvents(queryId, afterSeq > 0 ? afterSeq : undefined);
  return c.json(events);
});
```

返回 `DrEventRow[]`，前端按 seq 排序渲染。

**预估**：~15 行

## 验证

1. 跑一次 DR query
2. 检查 `dr_events` 表有记录：`SELECT COUNT(*) FROM dr_events WHERE query_id = ?`
3. 调用 `GET /api/dr/{queryId}/events` 验证返回正确
4. 调用 `GET /api/dr/{queryId}/events?after=5` 验证增量拉取
5. 删除 query 后验证 `dr_events` 级联删除

## 回滚策略

新增表 + 新增 API，不影响现有功能。回滚 = 删表 + 删路由。
