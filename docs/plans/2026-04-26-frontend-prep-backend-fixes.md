# 前端开发前的后端清理

> 日期：2026-04-26
> 状态：设计完成，待实施时机
> 触发：完整后端审计（2026-04-26）发现一批会在前端开发时立即被绊倒的设计问题
> 关联：`docs/plans/2026-03-18-frontend-preliminary.md`（前端选型）、`docs/plans/2026-04-22-i18n-strategy.md`（随前端实施）

## 1. 背景

后端核心引擎已完成（快搜 / DR / Settings / SSE / 重连模型 / 持久化），但完整审计发现了若干 **schema/字段一致性 bug** 和 **协议语义模糊** 的设计问题。这些问题在 CLI 阶段不暴露（CLI 走 process-local executor，不走 SSE 重连），但前端开发时会立即撞上。

本文档记录这些问题的根因 + 建议方案，供前端开发期分批清理。**不立即实施**——先和前端调研结果一起看，调研可能会改变某些设计判断（例如 #6 replay 协议方案，依赖 UI 重连体验决定）。

问题分三类：

- **🔴 强烈建议在前端开发前清理（5 项）**：schema/字段一致性，前端必撞，~100 行总量
- **🟡 协议语义需讨论（2 项）**：依赖前端 UI 决策再敲定方案
- **🟢 可缓修复（4 项）**：前端能 work around，记录到已知问题表

## 2. 强烈建议清理（前端开发前 1-2 天，约 100 行）

### 2.1 evidence replay 与实时 emit shape 不一致

**症状**：实时 evidence 事件含完整字段（`pageNum`/`objectType`/`media[]`），但重连重发的 evidence 字段集不同——前端做"点击 evidence → PDF 跳页"功能时，第一次查询能跳页，刷新后从重连流过来的 evidence 没有 `pageNum`，跳不动。

**当前代码**：

| 位置 | 字段集 |
|------|--------|
| `src/Services/Query/EvidenceBuilder.ts:177-200`（topK 实时 emit） | contextId, summary, score, rrfScore, rerankScore, strategy, sourceText, **objectType**, docTitle, docAuthors, docYear, docJournal, sourceQuality, citationCount, fullTextAvailable, **media[]** |
| `src/Services/Query/EvidenceBuilder.ts:202-215`（fallback 实时 emit） | contextId, summary, score, sourceText, objectType, docTitle, docAuthors, docYear, fullTextAvailable, media |
| `src/Routes/Queries.ts:267-284`（重连 replay） | contextId, summary, score, rrfScore, rerankScore, strategy, sourceText, **objectType**, docTitle, docAuthors, docYear, docJournal, sourceQuality, citationCount, fullTextAvailable, media |

注：审计报告说 replay 缺 `pageNum`/`objectType`，重新比对发现 replay 实际有 `objectType`，但确实**缺 `pageNum`**——因为 `getQueryWithContexts` 返回的 `ctx` 列里没投 `pageNum`（contexts 表里有这一列但没读）。

**根因**：emit 与 replay 没共享 schema，字段列表手写两份；`getQueryWithContexts` 的 SELECT 列也是手写。

**建议方案**：

1. 在 `src/Types/Query.ts` 定义 `evidenceEventSchema`（Zod）：
   ```typescript
   export const evidenceEventSchema = z.object({
     contextId: z.string(),
     summary: z.string(),
     score: z.number(),
     rrfScore: z.number().nullable(),
     rerankScore: z.number().nullable(),
     strategy: z.string().nullable(),
     sourceText: z.string(),
     objectType: z.string(),
     pageNum: z.number().nullable(),
     docTitle: z.string().nullable(),
     docAuthors: z.array(z.string()).nullable(),
     docYear: z.number().nullable(),
     docJournal: z.string().nullable(),
     sourceQuality: z.number().nullable(),
     citationCount: z.number().nullable(),
     fullTextAvailable: z.boolean(),
     media: z.array(mediaEntrySchema),
   });
   export type EvidenceEvent = z.infer<typeof evidenceEventSchema>;
   ```

2. 抽 `buildEvidenceEvent(ctx, doc, media): EvidenceEvent` 共用函数，emit 和 replay 都调它

3. `getQueryWithContexts` 的 SELECT 补上 `pageNum` 列

**改动成本**：~30 行（schema 20 行 + helper 重构 5 行 + SELECT 补字段 5 行）

**验证**：发起查询 → 拿 evidence → 刷新 → reconnect → JSON.stringify 比对实时和重连的 evidence shape，要逐字段相等

**前端依赖**：PDF 高亮/跳页功能（核心闭环卖点）

---

### 2.2 evidence.media[].filePath 是磁盘路径而非 URL/dbId

**症状**：前端拿到 `"D:\\onedrive\\codelab\\paper-qa-ui\\data\\images\\xxx.png"` 没法直接 `<img src>`。`/api/media/:id` 是个可用的端点，但 SSE evidence 事件里只有 `filePath`，没有 `mediaId`，前端要再发一个 GET 才能拿到 id。

**当前代码**：
- `src/Services/Query/EvidenceBuilder.ts:235-289` `loadMediaInfo` 从 `evidence_objects.rawPayload` 读 `imagePath`
- emit 时 `media[].filePath = m.filePath`（磁盘路径字符串）
- 真正能用的端点是 `GET /api/media/:id`，id = media 表自增主键

**根因**：暴露了存储实现细节（磁盘路径），没经过资源化（URL）。

**建议方案**（二选一）：

- **方案 A（最小改动）**：在 SSE emit 时附 `mediaId: number`（DB 自增 id）。前端拼 `/api/media/${mediaId}`。需要先把 media 行写进 DB 再 emit（当前是 SSE 先写后写 DB，这点要改顺序——或者用 transaction returning id）
- **方案 B（更干净）**：emit 时直接给 `url: "/api/media/123"`。前端拿到就用，零拼接

倾向方案 B，前端代码更省、协议更清晰。

**改动成本**：~20 行（EvidenceBuilder.persistAndStreamEvidence 改 emit 顺序 + 字段名）

**验证**：DR/快搜里查含表格或图片的论文 → evidence.media[0].url 能直接喂 `<img>` 或 `<iframe>` 而不报 404

**前端依赖**：表格 / 图片 / chart 渲染（evidence 卡里的"看图说话"）

---

### 2.3 dr_ask_user 的 options 字段格式不统一

**症状**：DR 有两条触发 `dr_ask_user` 的路径，options 字段格式不同——前端要写两套渲染分支。

**当前代码**：

| 路径 | 位置 | options 格式 | isCheckpoint |
|------|------|--------------|--------------|
| Orchestrator checkpoint（decomposition review / gap review） | `src/Services/Query/DeepResearch/Orchestrator.ts:561-568` | `string[]`（如 `["Proceed as planned", "I'll modify the plan"]`） | `true` |
| Agent ask_user 工具 | `src/Services/Query/DeepResearch/Tools.ts:698`（schema 见 `Types/DeepResearch.ts`） | `Array<{label: string, description?: string}>` | 字段不存在（隐式 false） |

**根因**：两条路径独立演进，没共享 schema。

**建议方案**：统一为 `Array<{label: string, description?: string}>`，checkpoint 路径升格 `string` → `{label: s}`。

```typescript
// Orchestrator.ts:567 改
emitDrEvent("dr_ask_user", {
  // ...
  options: opts.options.map((label) => ({ label })),
  isCheckpoint: true,
});
```

**改动成本**：~10 行（Orchestrator 1 处升格 + Types/DeepResearch askUserEventSchema 统一定义）

**验证**：DR 流程里两条路径都触发一次 ask_user，前端拿到的 options 字段格式相同

**前端依赖**：DR ask_user 弹窗 UI（DR 双向交互的核心）

---

### 2.4 listLibraryPapers 缺 journal_quality JOIN（IF/quartile 全 null）

**症状**：论文库列表页期刊质量标签全空。已知问题表 #works 表 IF/quartile 缺失记录过此问题。

**当前代码**：

| 函数 | 位置 | 是否 JOIN journal_quality_cache |
|------|------|-------------------------------|
| `getPaperMetadata`（单篇） | `src/Services/Library/PaperRepository.ts` | ✅ 有 JOIN，works.if 为 null 时回退 cache |
| `listLibraryPapers`（列表） | `src/Services/Library/PaperRepository.ts:331-382` | ❌ 没 JOIN，返回 works.if 原值（多数为 null） |

**根因**：list 查询和 detail 查询用的不是同一个 metadata 装配函数。

**建议方案**：

1. 抽 `enrichWithJournalQuality(rows: WorkRow[]): PaperMetadata[]`：从 `journal_quality_cache` 批量读取 → fallback 填充
2. `listLibraryPapers` 和 `getPaperMetadata` 都调用它

**改动成本**：~20 行（helper 15 行 + 替换 2 处 callsite）

**验证**：列表页拿 `GET /api/papers` → 返回的 paper 数组里至少 50% 有 impactFactor/quartile（按当前 23k 期刊 cache 命中率估算）

**前端依赖**：论文库浏览页（虽然属于附属页面但前端开发时会立刻测）

---

### 2.5 status.step 字段是 string 字面量散落，无 union type 导出

**症状**：前端做"6 阶段进度可视化 + i18n key 映射"需要完整枚举 step 取值集合。当前要 grep 整个项目自己抄一份。

**当前 step 取值集合**（按管线分组）：

| 管线 | step 取值 |
|------|-----------|
| 快搜 | `init`, `degradation`, `planning`, `retrieval`, `online_search`, `reranking`, `evidence`, `answering`, `reconnected` |
| Reindex | `init`, `prepare`, `backfill`, `switch`, `reconciliation`, `cutover`, `cancelled` |
| Upload/Zotero | `init`, `ingesting`, `import`, `export`, `sync` |

**根因**：协议没沉淀到 schema，字面量散在 emit callsites（QueryExecutor / Orchestrator / ReindexPipeline / IngestionPipeline 等）。

**建议方案**：

1. `Types/Query.ts` 定义 `progressStepSchema = z.enum([...])`（按管线分三个 enum 或合并为一个）
2. 后端 emit callsites 用枚举常量替代字符串字面量
3. 前端 import schema 直接绑 i18n key map

**改动成本**：~15 行（schema 定义 + ~10 处 emit callsite 替换为常量）

**验证**：前端 import `progressStepSchema.enum` → 列出所有 step → 写完整 i18n key map 不漏；TypeScript 强制后续新增 step 时同步更新 schema

**前端依赖**：进度可视化组件 + i18n（方案 B 结构化消息）

---

## 3. 协议语义需讨论（依赖前端 UI 决策）

### 3.1 replay 模式无显式包络（前端靠 status:reconnected 隐式判断）

**症状**：重连时只有 `answer_delta` 带 `replay: true`，evidence 重发是循环逐条 emit 没有 batch 标记。前端要"看到 status:reconnected 后，所有 evidence 视为 replay" — 这是隐式约定。

同时 ring buffer replay（attachObserver 时 fromSeq=0 也会重发缓冲事件）也没标记。

**根因**：replay 协议没显式化。

**两种方案**：

- **方案 A（包络）**：`replay_start { count, source: "db"|"buffer" }` + N 条 evidence + `replay_end`。省字节、但前端需要维护"现在是 replay 模式"状态机
- **方案 B（每条标记）**：每条 evidence/dr_event 加 `replay?: boolean` 字段。多耗少量字节、但前端无状态判断更鲁棒

**改动成本**：方案 A ~30 行；方案 B ~20 行

**为什么留到讨论**：依赖前端重连体验决定——如果 UI 是"重连时全屏 loading 直到 replay_end"，包络更适合；如果是"重连时立即恢复 UI、replay 事件渐进填充"，每条标记更适合

**前端依赖**：重连体验

---

### 3.2 status 事件 vs progress 事件并存语义重叠

**症状**：两个事件都在表达进度——

- `status` 是阶段切换（`step: "planning"`），由 `ctx.updateStep` / 直接 `write("status", ...)` 触发
- `progress` 是细粒度（`level: "stage"|"paper"|"tool"|"provider"`），由 `ctx.progress.stage(...)` 触发，含 `elapsedMs/error/workId/paperTitle/...`

QueryExecutor 同时调用两者，前端要不要都消费？哪个权威？

**当前代码**：
- `src/Lib/Pipeline/PipelineContext.ts` 既有 `updateStep` 又有 `progress`（ProgressReporter）
- DR 的 PipelineContext sseLevel 是 `"paper"`（更细），快搜默认 `"stage"`

**根因**：ProgressReporter 是后期加的细粒度方案，没取代 status，两套并存。

**两种方案**：

- **方案 A（精简）**：`status` 退出 SSE 只留服务端 trace，前端只消费 `progress`；progress 已经覆盖所有阶段切换
- **方案 B（明确分工）**：`status` = 大阶段（用于顶部 stepper），`progress` = 细节（用于底部 detail log）。两者都保留但前端按职责分别渲染

**改动成本**：方案 A ~50 行 refactor；方案 B 0 行（只补文档）

**为什么留到讨论**：依赖前端 UI 是否需要两层进度展示——如果设计是"只有顶部 stepper"，方案 A 更省心；如果"stepper + 详情日志"，方案 B 是天然分工

**前端依赖**：进度可视化层级设计

---

### 3.3 DR 没有 agent status summary 事件（来自前端调研）

**症状**：DR 主时间线设计需要把高频 `dr_agent_thinking` 流折叠为 conceptual breadcrumb（如 "agent-r1-1 正在搜索 PROTAC degraders 临床试验"），但后端没有"agent 主动声明当前在做什么"的事件。

**当前 work-around**：前端从 `dr_agent_thinking` 流取最近段落首句——但 thinking 是 LLM 思考流，可能是"Let me think about..."这种无效内容，提取出的 breadcrumb 不可靠。

**根因**：DR 协议事件以"做了什么"（tool call、todo update、agent done）为主，缺"打算做什么 / 当前阶段意图"层。

**建议方案**：在 `Tools.ts` 加一个 `set_status` 工具（或改造 `manage_todo`）让 agent 在 thinking 长循环开始前主动声明意图，emit `dr_agent_status` 事件 `{ agentId, intent: string }`。前端展示折叠 breadcrumb 时取最新 intent。

**改动成本**：~40 行（工具定义 + emit + DB 持久化 + 强制写入 prompt）；如改造 manage_todo 用现有事件 ~15 行

**为什么留到讨论**：依赖 DR UI 是否走"主时间线 + 折叠 thinking" 路线。如果 thinking 默认全展开（极少数产品的选择）就不需要 breadcrumb。

**前端依赖**：DR 主时间线 thinking 折叠态可读性

---

### 3.4 dr_writing_facts 不下发 evidence chunk 内容（来自前端调研）

**症状**：DR 报告渲染时引用 `[N]` hover 要显示 evidence chunk preview——`dr_writing_facts` 事件目前只携带 `sectionId, factCount, deduplicatedFrom`，evidence chunk 文本要前端再发一次 GET fetch。30-60 分钟的 DR 用户点几十次引用都要发请求，体验差。

**根因**：事件设计只传 metadata，未一并传 chunk 内容。

**建议方案**：`dr_writing_facts` 事件 schema 加 `evidenceChunks: Array<{ contextId, summary, docTitle, pageNum, ... }>`，前端缓存到 SessionStorage / Map，hover 时直接读。

**改动成本**：~30 行（Writer.ts emit 改 + Types/DeepResearch.ts schema 改）

**为什么留到讨论**：会显著增加单条 SSE 事件 payload（一个报告 6-10 sections × 5-15 evidence chunks × ~500 字符 ≈ 15-75 KB）。但是单事件大 vs 多次 round-trip——前者通常更优。

**前端依赖**：DR citation hover 体验

---

### 3.5 没有 DR 整体 cost 累计字段（来自前端调研）

**症状**：DR 顶部 status bar 要实时显示 "12m 34s · $0.34 · 3/5 agents done"。后端 `dr_agent_done.estimatedCost` 是单 agent 的，前端要聚合 N 个 agent_done 事件——可行但要前端维护累计状态。

**建议方案**（二选一）：
- **方案 A（前端聚合）**：前端在 store 里累加，仅在 dr_agent_done 触发更新——零后端改动
- **方案 B（后端事件）**：每次 dr_progress 事件附 `cumulativeStats: { elapsedMs, estimatedCost, completedAgents, totalAgents }`，前端直接读——~20 行改动

**为什么留到讨论**：依赖前端是否需要"实时秒级更新 vs 阶段切换时更新"。如果前端用 Date.now() 每秒重渲染 elapsed，就需要 cumulativeStats（或前端自己 derive）。

**前端依赖**：DR 顶部 status bar

---

## 4. 可缓修复（记录到已知问题表，前端 work around）

### 4.1 LLM 角色 apiKey 跨 provider 同步靠 type+model 匹配

**真实症状**（修正自最初理解）：`saveLlmProviders` 通过 `reResolveLlmRoles`（`Settings.ts:151-186`）同步 apiKey 到 LLM 角色——所以 apiKey 不会残留旧值。

**真正的问题**：匹配键是 `prov.type === curRole.provider && model === curRole.model`，按 type 而非 providerId。意味着：

- 用户配两个 type=openai 的 provider（如"OpenAI Official" + "Local Proxy"），role 绑哪个是隐式的——`reResolveOne` 取 `for of newProviders` 第一个匹配
- 用户改某个 model 名字（rename），role 里旧名字找不到匹配 → 保留 stale config + 打 warn log
- 用户删除某 model，同样保留 stale

**根因**：LLM 角色存 resolved config（含 apiKey/baseUrl），不存引用（providerId/modelId）。

**建议方案**（可缓）：改成引用模式 `{ providerId: string, modelId: string }`，运行时在 `streamChat` 等调用前 resolve。这样：
- 前端编辑 LLM 角色时只发引用，不持有 apiKey
- 多 provider 同 type 不再隐式
- model rename / delete 能显式报错

**改动成本**：~150 行（LlmRoles schema 改 + Settings.ts saveLlm 改 + 所有 streamChat callsites 改 + 前端配合）

**为什么可缓**：当前自用场景下"一个 type 一个 provider"是常态，rename model 很少发生。前端按当前 API 写也能 work。值得做但不阻塞前端。

**优先级**：前端开发结束后、打包发布前

---

### 4.2 GET /api/papers 无服务端分页/排序/过滤

**症状**：一次返回全部论文。库 1000+ 时前端要客户端处理。

**Work around**：react-virtuoso 已选定（虚拟滚动）+ 客户端过滤。10k 论文以下都 OK。超过再加分页参数。

**优先级**：前端实测体验差再处理

---

### 4.3 Libraries/Zotero action-based vs Queries RESTful

**症状**：风格不一致。React Query 缓存 key 设计要分两套（`["libraries", "list"]` vs `["queries", id]`）。

**Work around**：前端按当前协议写，文档化差异即可。改 RESTful 工程量大，收益小。

**优先级**：不修，仅文档化

---

### 4.4 ring buffer (500 events / 5min) vs DB replay 边界模糊

**症状**：长 DR 用户断开 1 分钟回来，能拿到的事件来自 ring buffer（最近 500 条）；断开 6 分钟回来，task 已被清理，只能从 DB replay。两个路径数据一致性需要测试验证（ring buffer 没持久化，DB 有 buffered flush 延迟）。

**建议**（可缓）：reconnection 路径**永远从 DB 取**（按 seq 增量），ring buffer 只用于纯 live broadcast。前端写代码时统一只走 `?after=<seq>` 一条路径。

**改动成本**：~30 行（attachObserver 改不再 replay buffer，让 route 统一从 DB replay）

**优先级**：前端 DR 重连功能联调时再决定

---

### 4.5 LLM 角色 defaultProfile 概念不在 schema（来自前端调研）

**症状**：调研显示用户期望 "选 1 个默认模型 → 7 个角色全用它 → 少数 override"（Cherry Studio / LobeChat 都是这个模式）。CiteMine 后端只有"7 个独立 LlmProvider"角色配置，没有 defaultProfile 字段。

**前端 work around**：用户点 "Apply to all" 触发前端调用 7 次 saveLlm（或一次 saveLlm 用同一份 config 复制 7 份）——可行，但语义上"defaultProfile"是隐式 derived 概念，用户改 default 时前端要 diff 出哪些角色还是 default、哪些已 override。

**建议方案**（可缓）：后端 LlmRoles schema 加 `defaultProfileRef: { providerId, modelId } | null`；保存时若 defaultProfileRef 存在，未明确 override 的角色自动 resolve 到 default；前端读时也据此判断 "是 default 还是 override"。

**改动成本**：~50 行（schema 改 + saveLlm 逻辑 + getSettings derive）

**优先级**：前端 wizard 实施时如果伪装成本太高再改；当前自用一个 default 就够。

---

### 4.6 Preset apply 全字段覆盖含 credentials（来自前端调研）

**症状**：preset apply 是 full overwrite，包括 apiKey/secretKey 等凭证字段。用户分享 preset（导出 JSON 给同事）时容易泄漏 key；apply 别人的 preset 会覆盖自己的 key。

**前端 work around**：UI 给 "Keep my current API keys" 选项，前端 apply 前先读当前 settings 的 keys → merge 到 preset → 调 saveLlm 等批量更新。能做但破坏 preset = atomic 概念。

**建议方案**（可缓）：后端 `applyPreset` 加 `keepCredentials: boolean` 参数；为 true 时跳过覆盖 apiKey/secretKey/insttoken/email 等字段。

**改动成本**：~30 行（applyPreset 加分支 + Types.ts schema）

**优先级**：分享 preset 是 v1.1 之后才会有的场景；自用阶段全覆盖 OK。

---

### 4.7 GET /models 在 SiliconFlow / 自建 vLLM 兼容性未知（前端处理）

**症状**：调研显示 OpenAI / OpenRouter / DeepSeek / Anthropic 都支持 `GET /v1/models`（或等价端点），但 SiliconFlow / 自建 vLLM / 部分自托管 LLM gateway 未必返回标准格式。CiteMine 默认 provider 是 SiliconFlow——wizard 第二步靠 fetch /models 自动填充时可能卡住。

**前端 work around**：fetch 失败时降级到 manual model id 输入（用户填一个 string），不阻塞 wizard 完成。

**建议方案**（前端处理，非后端 gap）：wizard 的 model selector 始终有 manual 输入回退；fetch 是 enhancement 不是 hard requirement。

**优先级**：前端 wizard 实施时直接处理。

---

## 5. 实施顺序建议

| 批次 | 时机 | 包含 | 总改动 |
|------|------|------|--------|
| **批 1：schema 一致性** | ✅ 2026-06-04 已实施 | 2.1 + 2.2 + 2.3 + 2.4 + 2.5 | ~95 行 |
| **批 2：协议语义 + 调研产出** | 前端 MVP 走通后回看 | 3.1 + 3.2 + 3.3 + 3.4 + 3.5 | ~100-200 行（看选哪方案） |
| **批 3：架构清理 + 调研产出** | 前端结束 → 打包前 | 4.1 + 4.5 + 4.6 | ~230 行 |
| **不修** | — | 4.2 + 4.3 + 4.4 + 4.7 | 0 行（文档化或前端处理） |

## 6. 与前端开发的关联

**批 1 必修才能做的前端功能**：
- 2.1：PDF 高亮跳页（核心闭环）
- 2.2：表格/图片/chart 渲染
- 2.3：DR ask_user 弹窗
- 2.4：论文库期刊质量标签
- 2.5：进度可视化 + i18n

**批 2 依赖前端调研/实施结果**：
- 3.1 + 3.2：重连体验和进度展示层级是 UI 设计题
- 3.3：DR thinking 折叠态需要稳定 conceptual breadcrumb 时
- 3.4：DR citation hover 性能不足时
- 3.5：DR 顶部 status bar 实时刷新需要时

**批 3 不阻塞前端**——前端按当前 API 写，等架构清理时一起改：
- 4.1：LLM 引用模式（多 provider 同 type 场景出现时再做）
- 4.5：defaultProfile（自用 1 个 default 够用时不做）
- 4.6：preset 凭证保留（分享 preset 场景出现时再做）

## 7. 验证策略

- 类型安全：`tsc` + Zod schema 强制
- E2E：每个修复对应一条 manual test case（见各小节"验证"段）
- 不写单元测试（项目惯例）

## 8. 信息来源

- 完整后端审计：本 session 的 Explore agent 报告（2026-04-26）
- 已知问题表：`CLAUDE.md` § 已知问题
- frontend-preliminary：`docs/plans/2026-03-18-frontend-preliminary.md`
- i18n strategy：`docs/plans/2026-04-22-i18n-strategy.md`
- **前端调研 4 维度 brief**（2026-04-27 由 4 个 subagent 并行产出，§3.3-3.5 / §4.5-4.7 来自调研发现）：
  - 顶层 IA + 导航壳调研
  - 快搜核心交互逐帧设计
  - DR 长任务 UX
  - 设置 + 配置向导
