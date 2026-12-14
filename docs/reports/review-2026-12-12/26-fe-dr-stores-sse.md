# 前端深度研究页面、全局状态与 SSE 事件处理 审查报告

范围：`frontend/src/Pages/DrPage.tsx`、`Pages/Dr/**`、`Stores/**`、`Lib/Sse/**`、`Lib/{Progress,Outline,ExpansionState,useReadingAnchor}.ts`。
基线：main，HEAD 76380914。只读审查，未运行服务，未改动仓库文件。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 2 |
| P2 | 5 |
| P3 | 6 |

整体评价：SSE 连接生命周期（流的替换、取消、断线恢复、卸载清理）写得严谨，未发现监听器或定时器泄漏。主要问题集中在两处。其一，长时间运行的 DR 页面对每个流式片段都做整页重渲染和整条时间线重建。其二，`pendingInteraction` 只有一个槽位，并被无关的后续事件清除，并行 agent 的提问会丢。另有几处在恢复路径与边界条件上的功能缺陷，以及若干规范问题。

## 发现

### [FE1-01] P1 · 性能 · DR 页每个流式片段触发整页重渲染，并整体重建、重渲染时间线

位置：
- `frontend/src/Pages/DrPage.tsx:41-64`、`:90`、`:95-100`、`:108`、`:537`
- `frontend/src/Stores/DrStore.ts:187-192`、`:369-406`
- `frontend/src/Pages/Dr/TimelineModel.ts:102-107`
- `frontend/src/Pages/Dr/Timeline.tsx:115-147`
- `frontend/src/Pages/Dr/AgentCard.tsx:42`

证据：
```tsx
// DrPage.tsx:41
const { title, timeline, notes, ... , failConnection } = useDrStore();   // 无 selector，订阅整个 store
// DrPage.tsx:108
const blocks = useMemo(() => buildTimeline(timeline, notes), [timeline, notes]);
// DrPage.tsx:537
<RunTimeline blocks={blocks} unattributedNotes={unattributedNotes} finished={done} />
```
```ts
// DrStore.ts:397-399  每个 dr_agent_text / dr_agent_thinking 分片都产出新的 notes 数组
const notes = state.notes.slice();
notes[index] = { ...open, text: open.text + text };
```
```ts
// TimelineModel.ts:104-107  每次都把全部事件和笔记拷成 Item 并整体排序
const items: Item[] = [ ...timeline.map(...), ...notes.map(...) ].sort((a, b) => a.order - b.order);
```

分析：
- 触发路径：后端 `AgentLoop.streamLlmCall` 每个 token 分片都 `emit("dr_agent_text" | "dr_agent_thinking")`，经 `DrEventRepository` 的 `BUFFERED_TYPES` 分支直接 `write`。前端 `useRunStream` 回调 `handleStreamEvent` 调用 `applyEvent`，每个分片产生新的 `notes`。
- 所以每个分片都会：
  1. 让订阅整个 store 的 `DrPage` 重渲染（含 composer 之外的全部子树）。
  2. 让 `buildTimeline` 对全部事件加笔记重新排序、重新分组，复杂度 O(N log N)。
  3. 因 `blocks` 是全新对象，`RunTimeline` 和下面的 `StageDivider`、`Milestone`、`AgentCard` 全部重渲染。这几个组件都没有 `memo`（本范围内只有 `NoteCard` 用了 memo）。
  4. `useFindSurface` 的 deps 含 `blocks`，每次都会 `registry.changed()`，使 `FindProvider` 重渲染。
- 另有 `DrPage.tsx:95-100` 每秒 `setNow`，整页每秒再整体重渲染一次，也走上述无 memo 的子树。
- 项目自己的实测支持这个判断：`docs/reports/2026-10-27-research-notes-memory-audit.md` 记录一次 1,993 事件的运行，采样期 store 更新 10,046 次（约 55 秒）。该报告只修了研究笔记页（`ResearchNotes` 里的 `useShallow` 加 memo），并在 §4 明确写「时间线和报告页需要分别测量」。时间线页至今没有同类处理。
- 后果：并行 8 个 agent 的长运行里主线程持续被占用，Safari 更明显（该报告的起因是 Safari 内存与卡顿）。

建议（逐层，改动都在前端）：
1. `DrPage` 改用 `useDrStore(useShallow(...))` 或逐字段 selector。
2. 对 `RunTimeline`、`AgentCard`、`Milestone`、`StageDivider` 加 `memo`，并让 `buildTimeline` 对未变化的 `AgentRun` 复用上次的对象，使正在流式输出的那一张卡之外的卡片属性引用不变。
3. 在 `applyEvent` 入口按 `requestAnimationFrame` 合并同一帧内的 `dr_agent_text` 和 `dr_agent_thinking`，改为批量 `applyReplay` 式的单次 `set`。
4. 把 1 秒时钟拆成只订阅 `now` 的小组件。

置信度：中。结构上必然发生；具体掉帧程度未实测，需要在含约 2,000 事件的真实运行上用 React Profiler 复核。

### [FE1-02] P1 · Bug · 并行 agent 的 `ask_user` 卡片会被兄弟 agent 的后续事件清掉，且 store 只有一个提问槽

位置：
- `frontend/src/Stores/DrStore.ts:174-179`、`:196-212`
- 后端 `src/Services/Query/DeepResearch/Tools.ts:381-393`、`ToolSpecs.ts:222-277`、`UserInteraction.ts:21-50`

证据：
```ts
// DrStore.ts:174-179  任何 seq 更大的持久化事件都会清除待答卡片
if (hasSeq && state.pendingInteraction != null && seq > state.pendingInteractionSeq) {
  base.pendingInteraction = null;
  base.pendingInteractionId = null;
}
```
```ts
// Tools.ts:383-392  agent 自己调用 ask_user，然后在 registry 上阻塞最长 5 分钟
(ctx.emitDrEvent ?? ctx.write)("dr_ask_user", { interactionId, agentId: ctx.agentId, ... });
return ctx.userInteraction.waitForResponse(interactionId, ctx.signal);   // DEFAULT_TIMEOUT_MS = 300_000
```

分析：
- 这条清除规则是为 DR-5 写的（重连后清掉已回答的陈旧卡片，见 `docs/plans/2026-06-04-frontend-fix-session-handoff.md:30`）。它对「编排器计划确认点」成立，因为那时没有别的事件在发。
- 但 `TOOL_ASK_USER` 同时在 researcher、evaluator、writer 的工具集里（`ToolSpecs.ts:222`、`:239`、`:255`、`:277`）。研究轮次最多并行 `maxParallelAgents = 8` 个 agent，兄弟 agent 每隔几秒就会产生带 seq 的 `dr_agent_tool`、`dr_agent_status` 等事件。
- 触发：某个 researcher 调用 `ask_user`，卡片出现，随后任何兄弟事件到达，卡片立即被清除。后端仍在等这个 interactionId，用户无从回答，该 agent 阻塞到 5 分钟超时，拿到 `"No response (timeout)"` 后才继续。
- 同一槽位问题：两个 agent 同时提问时，后到的覆盖先到的（`pendingInteractionId`/`pendingInteraction` 只存一份），先到的那个必然超时。
- 页面重载或恢复时同样会被后续回放事件清掉，因为回放是顺序 reduce。
- 未清除还有一个副作用：`respond`（`DrPage.tsx:324-338`）回答已超时的交互会得到 404，只设置 `actionError`，卡片要等下一个 seq 事件才消失。

建议：
- 不用「有更晚 seq 就算已回答」来推断。改为后端在回答被接收后写一个带 `interactionId` 的 `dr_ask_user_resolved` 事件（需同步 `Types/Sse.ts` 和 `EventRegistry`），前端按 id 清除。
- `pendingInteraction` 改为按 `interactionId` 存的列表，页面依次或同时展示。
- 若暂不动协议，至少只让「编排器检查点」类（`isCheckpoint`）使用现行的 seq 推断，agent 提问不适用。

置信度：中。规则与调用链已核实；是否发生取决于 agent 是否调用 `ask_user`（提示词要求只用于研究方向歧义，调用较少），一旦发生后果确定。

### [FE1-03] P2 · Bug · 连点「继续」会让后端已恢复运行而页面不再跟随

位置：`frontend/src/Pages/DrPage.tsx:299-322`、`frontend/src/Pages/Dr/RunControls.tsx:138-143`、`frontend/src/Lib/Sse/useRunStream.ts:32-48`

证据：
```tsx
// DrPage.tsx:304-321
follow("reconnect", activeId, (controller) =>
  api.resumeDr(activeId).then(
    () => { if (!ownsStream(controller)) return; reset(); ...; return reconnectQuery(...) },
    (err) => { if (ownsStream(controller)) setActionError(readError(err)); },
  ),
);
```
```tsx
// RunControls.tsx:140  无 disabled、无处理中状态
<Button variant="soft" icon={RotateCcw} data-telemetry-id="dr_resume" onClick={onResume}>
```

分析：
- 点第一次：`follow` 建立 controller A，发出 `resumeDr` POST，后端开始运行。
- 在 POST 返回前再点第二次：`follow` 内部先 `stop()`，A 被 abort 且 `open.current` 换成 controller B。A 的 `.then` 里 `ownsStream(A)` 为 false，直接返回，不会去连流。
- B 的 `resumeDr` 被后端拒绝：`drResumeRefusal` 返回 "This run is still running"（`Orchestrator.ts:562`）。B 的 `onRejected` 里 `ownsStream(B)` 为真，只设置 `actionError`。
- 结果：后端在跑，页面没有任何流，`useRunRecovery` 的 `enabled`（`done && connectionError == null`）为 false，不会自动恢复，页面停在「已结束」加一条错误。需要手动重载。

建议：为恢复加「处理中」状态并禁用按钮。或者在被拒绝且原因为「仍在运行」时，回退为 `recoverRun()`（直接 `reconnectQuery`）。

置信度：中。取决于 POST 往返期间的二次点击，窗口不大，但没有任何防护。

### [FE1-04] P2 · Bug · 断线恢复发生在某 agent 一次 LLM 调用中途时，这一条笔记只剩尾部，直到重载

位置：`frontend/src/Stores/DrStore.ts:273-290`、`:390-405`；后端 `src/Services/Query/DeepResearch/DrEventRepository.ts:208-240`、`src/Services/Query/Replay.ts:81`

证据：
```ts
// DrEventRepository.ts:233-237  flush 只入库，不 write 给观察者
insertDrEvent(queryId, buffer.eventType, { ...owner, text, ...marker });
```
```ts
// DrStore.ts:390  恢复后新到的分片开成 seq=null 的新笔记
const anchor = liveNoteAnchor[agentId] ?? state.lastSeq;
...
return { notes: [...state.notes, { seq: null, anchor, agentId, kind, text, summary }], ... };
```

分析：
- 缓冲区（`buffers`）只在进程内存中，持久化行在一次调用结束时才写入（`flush`）。快照回放（`getDrEvents` 加 `allBuffered`）只包含已 flush 的行。
- 若页面在某 agent 的一次调用中途恢复（挂起、网络抖动，40 分钟的运行里很常见），快照里没有这次调用已输出的前半段。恢复后的实时分片作为新笔记只含后半段。
- 调用结束时 `flush` 只写库，不给任何观察者发持久化行。因此页面上这条笔记一直只有尾部，直到下次重载。
- 若这条是 `summary` 笔记（agent 的交接），研究笔记页（`ResearchNotesModel.ts:27-33`）读的正是它，会显示被截掉开头的交接。
- 这与 DrStore 里关于 `afterSeq` 恢复的设计说明一致：设计假定「快照带回所有笔记」，但没覆盖未 flush 的缓冲区。

建议：恢复快照时由后端把仍在缓冲区中的文本也作为带标记的行一并回放，或 `flush` 时向在线观察者发一条该笔记的持久化行，前端按 seq 替换对应的 live 笔记。

置信度：中。链路已核对（`flush` 无 `write`，回放只读库）；未在运行中实测。

### [FE1-05] P2 · Bug · 报告大纲的重复标题 id 与 DOM 不一致，点击无反应

位置：`frontend/src/Lib/Outline.ts:22-38`、`frontend/src/Components/Markdown.tsx:279-282`、`:369-382`、`frontend/src/Pages/Dr/ReportView.tsx:119`、`:143-146`、`:396`

证据：
```ts
// Outline.ts:35-38  重名标题加 -1、-2 后缀
const base = headingSlug(text);
const count = seen.get(base) ?? 0; seen.set(base, count + 1);
entries.push({ ..., id: count === 0 ? base : `${base}-${count}` });
```
```tsx
// Markdown.tsx:369-382  渲染的 DOM id 没有去重
h2: ({ children }) => ... <h2 id={headingId(children)}> ...   // headingId = headingSlug(text)
```
- `Markdown.tsx:279` 的注释写着「must match `headingSlug`」，但只匹配了基础 slug，没匹配去重后缀。

分析：
- 大纲统计 1–3 级标题的重名，再过滤出 ≤2 级给目录用（`ReportView.tsx:119`）。例如报告里先有一个三级「局限性」，后有一个二级「局限性」。又如两个同名二级标题，如各章都有「小结」。
- 按我用同一实现做的核对，出来的大纲项是 `limitations-1`，而 DOM 里所有同名标题 id 都是 `limitations`。
- 点击目录项执行 `document.getElementById("limitations-1")?.scrollIntoView`，得到 null，不滚动；活动项跟踪（`:143-146`）遇到 null 会 `continue`，该项永远不会高亮。
- DR 报告分章分节，同名小标题并不少见。已有测试 `Markdown.math.test.tsx:46` 只覆盖单个标题。

建议：让渲染端使用与 `readOutline` 同一份去重（例如 `Markdown` 按渲染顺序计数，或 `readOutline` 同时返回与 DOM 一致的 id 并通过上下文传给 `Markdown`）。并加一个重名标题的测试。

置信度：高（逻辑与重复 id 行为已核实）；未在浏览器中点击实测。

### [FE1-06] P2 · Bug · 快照校验过严：后端新增事件类型时，旧前端整页加载失败并显示原始 Zod 报错

位置：`frontend/src/Lib/Sse/Stream.ts:157-164`（`querySnapshotSchema.parse`）、`src/Types/QueryReplay.ts:10-12`

证据：
```ts
// Stream.ts:160-163
if (event.type === "query_snapshot" && handlers.onReplay != null) {
  const { events } = querySnapshotSchema.parse(event.data);   // type: sseEventTypeSchema（枚举，编译时随前端打包）
```

分析：
- 项目支持托管前端连接到自定义服务器（`hasCustomConnection`，见 `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`），前后端版本可能不同步。
- 若后端比前端新，快照里含前端枚举不认识的事件类型，整个 `parse` 抛 `ZodError`。该异常在 `onmessage` 中抛出，被 `fetchEventSource` 转给 `observe` 的 `onerror`。它不是 `TypeError`，直接 `throw failure`，流终止。
- `DrPage.applyStreamFailure` 把 `readError(err)`（ZodError 的 JSON 报文）原样当作 `connectionError` 展示，且不可重试（不是 `ApiError.unreachable`）。
- 对比：非快照路径（逐条事件）对未知事件走 reducer 默认分支，容忍；后端 `Replay.ts:82-89` 对库中未知类型是 `warn` 后跳过。只有前端快照解析是整体失败，与这两处的容忍策略不一致。

建议：快照事件的 `type` 按字符串接收，逐条 `safeParse` 事件类型，未知类型 `console.warn` 后跳过（对应 CLAUDE.md「降级必须 warn」）。`onerror` 中对非 `ApiError` 的异常给出本地化的通用提示，不展示原始 Zod 文本。

置信度：中。链路已核实；是否发生取决于版本错配的使用场景。

### [FE1-07] P2 · 规范 · SSE 载荷未经 Zod，`QueryStore` 里有 `as unknown as`，校验失败静默降级

位置：
- `frontend/src/Stores/QueryStore.ts:95`、`:96-117`
- `frontend/src/Stores/DrStore.ts:155`、`:304-308`
- `frontend/src/Lib/Sse/Events.ts:11-14`

证据：
```ts
// QueryStore.ts:95
return { ...state, evidence: upsertEvidence(state.evidence, data as unknown as EvidenceEvent) };
// QueryStore.ts:97-98  失败时静默沿用旧值，不留日志
const concepts = evidenceConceptsSchema.safeParse(data.concepts);
return { ...state, concepts: concepts.success ? concepts.data : state.concepts };
// DrStore.ts:155
const seq = hasSeq ? (data.seq as number) : state.lastSeq;
```

分析：
- CLAUDE.md「类型安全」禁止 `as unknown as T`，并要求外部数据入口由 schema 校验一次。`evidence` 事件已有现成的 `sseEvidenceEventSchema`（`src/Types/Query.ts:339`），这里却绕过它直接断言。缺 `contextId` 的载荷会被写进 state，`upsertEvidence` 把 `undefined` 当作键匹配。
- `evidence_concepts`、`evidence_aspects`、`evidence_rationale_notice`、`evidence_rationale` 四处 `safeParse` 失败后都静默保留旧值，没有 `warn`（规范要求每次降级都要 warn）。
- DrStore 全部载荷（`dr_ask_user`、`dr_agent_done.stats` 等）用逐字段 `typeof` 手写解析，没有对应 Zod schema。`EventRegistry.ts` 的开头注释已说明后端只对事件名定型，不对载荷定型，所以这是一个已知缺口，不是已记录的有意例外。
- `DrStore.ts:155` 的 `as number` 是因为 `hasSeq` 布尔量丢失了窄化，可改为直接 `typeof data.seq === "number"` 取值。

建议：对 `evidence` 用 `sseEvidenceEventSchema.safeParse`，失败 `warn` 后丢弃该事件。把四个 `safeParse` 的失败分支加上 `console.warn`。DR 的几个关键事件（`dr_ask_user`、`dr_agent_done`）补 Zod schema，放在后端 `Types/` 并由前端共用。

置信度：高（规则对照明确）。

### [FE1-08] P3 · Bug · `isRunning` 由 `timeline.length > 0` 推出，新运行的第一个事件前没有停止按钮，composer 可重复提交

位置：`frontend/src/Pages/DrPage.tsx:90`、`:103-107`、`:260-262`、`frontend/src/Pages/Dr/RunControls.tsx:41-50`

证据：
```tsx
const isRunning = timeline.length > 0 && !done;           // DrPage.tsx:90
const hasRun = !isPreflightRefused && (routeQueryId != null || timeline.length > 0 || done);
...
if (trimmed.length === 0 || isRunning) return;            // startResearch 的防重入只看 isRunning
```

分析：
- 从点击「开始」到第一条带 seq 的结构化事件到达之间，`isRunning` 为 false。此时 `runPhase` 返回 `idle`，页头不显示「运行中」徽标，也没有「取消」按钮，反而显示「新研究」按钮。
- 若路由 id 尚未到达（`status init` 之前），composer 仍可见，`startResearch` 的防重入不起作用。第二次 Enter 会 `stop()` 掉第一条流，而第一个 run 在后端继续运行，页面再也不会关联它，成为孤儿运行。
- 窗口大概是毫秒到秒级（`status init` 在响应头后立即发出，第一个结构化事件在 `preflightCheck` 等同步准备之后），实际遇到的概率低。

建议：增加页面级的 `starting` 状态（`follow("run")` 到第一个事件之间为真），并并入 `isRunning` 和 `startResearch` 的防重入。

置信度：低（窗口很窄，未实测）。

### [FE1-09] P3 · Bug · 检查点卡片没有 key，新提问沿用上一个提问输入的自由文本

位置：`frontend/src/Pages/DrPage.tsx:536`、`frontend/src/Pages/Dr/Timeline.tsx:25`

证据：
```tsx
{pendingInteraction != null && <Checkpoint interaction={pendingInteraction} onRespond={respond} />}
// Checkpoint 内部：const [freeText, setFreeText] = useState("");
```

分析：`pendingInteraction` 的 `interactionId` 变化后（后一次提问或后续检查点），同一组件实例保留旧的 `freeText`。用户点选项时旧文本会作为 `freeText` 发给新的问题。保留输入是恢复场景（同一个提问）的有意设计，但 id 不同时不应保留。

建议：`<Checkpoint key={pendingInteraction.interactionId} ... />`。

置信度：高。

### [FE1-10] P3 · 规范 · 静默吞错（无 warn）

位置：`frontend/src/Pages/DrPage.tsx:226-233`、`frontend/src/Pages/Dr/TimelineModel.ts:308-315`

证据：
```tsx
void api.getQuery(routeQueryId).then(...).catch(() => undefined);   // DrPage.tsx:233
```
```ts
try { const value: unknown = JSON.parse(detail); ... } catch { return null; }   // TimelineModel.ts:312
```

分析：`getQuery` 失败（404、后端不可达）时，问题文本与 `@` 引用保持空，页头只显示占位符，用户和日志都看不到原因。CLAUDE.md 禁止 `catch { return defaultValue }`，降级必须 warn。`parseToolArgs` 有注释说明历史运行存的是不可解析文本，属于有意降级，但同样缺 warn（或可改用 `jsonrepair` 与后端一致）。

建议：前者在 `catch` 里 `console.warn` 并设置 `actionError`。后者至少注释引用的规范例外，或改为显式的 safe-parse 工具。

置信度：高。

### [FE1-11] P3 · 规范 · 死代码

位置：
- `frontend/src/Stores/DrStore.ts:45-46`、`:206-207`（`multiSelect`、`isCheckpoint`）
- `frontend/src/Lib/Sse/EventRegistry.ts:75-77`（`isConsumedSseEvent`）
- `frontend/src/Lib/Progress.ts:11-14`（`formatStatusDetail`，仅测试引用）

分析：全仓检索结果如下。
- `multiSelect` 和 `isCheckpoint` 只在 `DrStore.ts` 内被写入，页面不读。`Checkpoint` 恒按单选发送 `selectedOptions: [option]`，所以后端 `askUserParamsSchema.multiSelect` 实际无法在 UI 上多选。
- `isConsumedSseEvent` 零调用。
- `formatStatusDetail` 只被 `Progress.test.ts` 使用。

CLAUDE.md「编辑纪律」要求清理未使用代码。若多选是计划功能，需有追踪条目。

建议：删除，或在计划文档里登记多选支持。

置信度：高。

### [FE1-12] P3 · 规范 · 并行副本

位置：`frontend/src/Stores/DrStore.ts:357-362` 与 `Stores/QueryStore.ts:165-170`（逐字相同的 `readError(data)`）、`DrStore.ts:304-308` 的 `getRecord` 与 `Lib/Records.ts` 的 `asRecord`

分析：违反第一原则 5（复用，不复制改造）。另有 `Features/Papers/Upload.ts:104` 的第三个同名变体。`Lib/Errors.ts` 里已有另一个同名但语义不同的 `readError(err)`，同名多义容易误用。

建议：把按 `detail/message/error` 取错误文本的逻辑放进 `Lib/Errors.ts` 并改名（如 `eventErrorMessage`）。`getRecord` 可由 `asRecord` 加长度判断替代。

置信度：高。

### [FE1-13] P3 · 规范 · 国际化：硬编码中文默认值

位置：`frontend/src/Pages/Dr/ResearchNotes.tsx:124`、`frontend/src/Pages/Dr/ReportView.tsx:376`

证据：`t("dr.viewTimeline", "查看时间线")`

分析：`dr.viewTimeline` 在中英资源里都已存在（`Lib/I18n/Dr.ts:43`、`:155`）。第二个参数的中文默认值是多余的，且 `Resources.test.ts` 只校验键存在，不会发现这个默认值，它还会在键被误删时让英文界面出现中文。

建议：去掉默认值参数。

置信度：高。

### [FE1-14] P3 · Bug · 运行时长混用服务端与浏览器时钟

位置：`frontend/src/Stores/DrStore.ts:324-334`、`frontend/src/Pages/DrPage.tsx:359`

分析：`clock` 的 `at` 是后端 `Date.now()`（`DrEventRepository.attachSeqAndTime`），`now` 是浏览器 `Date.now()`。连接远程服务器（托管前端加自建后端）时若两端时钟相差，运行中的时长会多算（浏览器超前）或停止走动（浏览器落后，`Math.max(now, lastAt)` 取到 `lastAt`）。本机桌面版不受影响。

建议：记录首个事件到达时的偏移 `clientNow - at`，用偏移修正，或运行中只用本地单调时间累加。

置信度：低。

## 已检查未发现问题的方面

- 流的生命周期：`useRunStream` 替换并 abort 旧流，只有当前流的事件和失败能进入页面（`owns`/`identify`）。卸载时 `useEffect(() => stop, [stop])` 与路由 effect 的清理均能关闭连接。`openWhenHidden` 避免可见性切换重发 POST。`finished` 标志能区分干净 EOF 与丢失，`onclose` 会转成可重试错误。
- `useRunRecovery`：监听器和定时器在 `enabled` 变化与卸载时都被清理，退避在错误清除后复位，后台时不重试、回到前台再补，行为正确。
- 重连事件去重：`upsertTimeline` 按 seq 去重并排序，`reduceNote` 对带 seq 的行去重，`afterSeq` 恢复经 `continuedState` 重建笔记与锚点，`done` 的幂等也已处理。
- `EventRegistry` 用 `Record<SseEventType, …>` 做编译期穷举，与 `src/Types/Sse.ts` 一致，新增事件漏登记会构建失败。
- 未发现 `any`、`@ts-ignore`、`../../src` 相对路径。后端引用均走 `@backend/Lib`。
- 文件行数：除 `DrPage.tsx` 外均 <600 行。`DrPage.tsx` 为 622 行，`docs/plans/2026-11-17-large-file-cleanup.md` §6.4 已记录为有意保留（当时 616 行，之后增长了 6 行），未列为发现。
- 中英文键一致性有 `Resources.test.ts` 把关。
- `useReadingAnchor`、`ResizeObserver`（`ReportView`、`AgentCard`）、`CitationSteps` 的监听器均有对称清理。`ExpansionState` 与 `ExpansionScope` 的 Map 随卡片卸载释放。
- `SettingsStore`、`LibraryStore` 的 inflight 复用逻辑正确，`AuthStore` 的 `sessionGeneration` 通过 `Routes key` 重挂载页面，流随之清理。
