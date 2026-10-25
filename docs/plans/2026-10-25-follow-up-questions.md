# 追问（快搜与 Deep Research 结果上继续提问）

2026-10-25。用户要求：快搜和 DR 都能追问；答案下方原来的三个按钮改成小按钮；选中的文字可以附加到追问里。

## 为什么这样做

backlog（`2026-06-30-backlog-design-notes.md`「前端聊天 + 追问」）早定下：追问和独立聊天是同一件事，即 LLM + 原子工具的 function calling 循环，区别只在初始上下文。那份笔记写的是"框架选型 Vercel AI SDK 或类似，不自建 agent loop"，但写的时候 DR 还没有现在这套 `runAgentLoop`（前缀缓存、闸门重试、上下文压缩、并发只读工具、成本统计）和工具注册。按第一原则 #5 / #18，再引一个 SDK 等于第二套循环，不占任何独有格子，所以**复用 DR 的循环和工具**，不引新依赖。

## 怎么做

**后端**（`src/Services/Query/FollowUp/`、`src/Routes/FollowUps.ts`、`followups` 表）

- `POST /api/queries/:id/followups { question, quote? }`：只接受已结束且有答案的运行，同一运行同时只允许一个追问在跑（409）。后台任务 + SSE 观察者，与查询同一套 TaskRegistry；`GET …/followups` 列出、`GET …/:followUpId/stream` 重连或回放、`POST …/:followUpId/cancel` 取消；启动时把残留的 running 标为 cancelled。
- 循环：`runAgentLoop` + 三个库工具（`search_library` / `read_paper` / `get_paper_details`），模型用 answer 角色（快搜默认关思考，交互延迟低），最多 8 步，跑满时用收尾提示逼它就已有证据作答。快搜追问的检索范围沿用原查询（单库或全部），DR 追问搜全部库，与 DR 一致。
- 上下文：原问题、答案或报告、证据段落、之前的追问、用户引用的选段。
- **编号**：快搜证据按原 rank 固定为 E1…En，之前追问找到的段落保留原号，DR 报告的 [n] 参考文献号跳过，新段落接在最大号之后（`ShortTagRegistry.reserve` / `skipPast`）。所以一页上的编号唯一：快搜的 89 号就是证据面板的第 89 张卡，DR 的追问证据从参考文献最大号 + 1 开始。
- **存储**：答案像快搜答案一样存规范 `[ctx-…]` id（DR 的 [n] 保持原样），编造的标签由 `dropUnmappedCitations` 去掉；每轮只存它引用的新段落（与证据卡同形状，`rank` 即编号）。
- 流事件：`status`（`init` / `tool` + 检索词 / `answering`）、`evidence`、`answer_delta`、最终 `answer`。

**前端**（`frontend/src/pages/followup/`）

- `useFollowUps(queryId)` 读取、重连、发起、取消；`reduceFollowUpTurn` 纯 reducer，进 SSE 覆盖测试。工具步骤开始时清空已流出的文字（那是调工具前的自言自语）；最终答案到达时只留被引用的段落，与刷新后一致。
- 快搜：答案下方三个小按钮；追问轮接在答案后；追问框固定在回答列底部；追问段落接在证据面板末尾、单独小标题，chip 点击滚动到卡片。DR：追问轮接在报告后（`ReportView` 移到 `pages/dr/report-view.tsx`），追问框在报告标签底部，追问 chip 在侧边抽屉打开段落；`Markdown` 同时渲染 [n] 与段落 chip。
- 选中引用：在答案 / 报告 / 之前的追问里选中文字，浮出"引用追问"按钮（只在该区域内、≤ 8000 字）；引用显示在追问框上方，可去掉。chip 数字两侧加视觉隐藏的方括号，选中和复制得到 `[41][61]` 而不是 `4161`。

## 实测（2026-10-25，开发后端 3010 + 前端 5181）

- 快搜"BSH 与 BPA T/B"，追问头颈部 T/B：1 步、0 工具、7.2 s、前缀缓存 96%、约 $0.002；原证据里有 EORTC 11001 头颈数据，答案正确引用。追问 BPA 增溶剂型：检索本库后新段落 89–101 进入证据面板"追问找到的证据"，答案 chip 正确。
- DR"BNCT 硼递送"报告，追问 BPA-果糖 vs 山梨醇：6 次 `search_library`，新段落从 92 号起，存 19 条被引段落；答案明确"库里没有头对头研究"并列出可得数据。
- 修掉的问题：同一步并发工具调用导致证据事件重复（以已发送集合判重）；追问段落带存储层"标题 > 章节:"前缀（`splitContextPrefix`）；`server.close()` 等待 SSE 长连接导致 SIGTERM 后进程不退（关机时 `closeAllConnections`）。

## 未做 / 下一步

- 独立聊天页（无初始上下文的同一套循环）未做。
- DR 追问只给库工具：临床试验 / 药品标签等数据库工具的结果目前无法在页面上以证据卡呈现，等领域证据卡（Phase 3）再接。
- 追问不能编辑或删除单轮；不支持在追问里换模型（用 answer 角色）。
- 实测时在 `q-1792917218662-p7kawa`（3 轮）和 `dr-figures-replay-20261025b`（3 轮）上留下了测试追问。
