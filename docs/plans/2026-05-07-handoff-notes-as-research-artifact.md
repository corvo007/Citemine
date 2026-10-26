# Handoff Notes 作为研究产物：保存与展示设计

> 日期：2026-05-07
> 状态：展示（Phase 1–2）10-27 已实施，见 §0；Phase 3 节重写未做
> 来源：DR E2E 测试 `dr-test-1778154413273`（纳米药物递送查询）观察

## 0. 实施（2026-10-27）

### 0.1 展示范围（用户 10-26 定）

时间线里已经能看到拆解、每轮评估、大纲、审稿意见和各 agent 的交接长文，但埋在 agent 卡片里、夹在工具调用之间。单独展示按"能否对应到报告里的某一节"分两层：

- **逐节：** 报告每个正文节标题旁的「写作笔记」，在侧栏打开（与点引用看来源是同一个抽屉）。内容是大纲里该节的 direction（写作意图）、该节 handoff（去掉 `UNAVAILABLE:` 一段，那部分归数据可得性一节）、审稿意见及修订的处理结论。必改意见只在有处理结论时显示，否则会把已经改掉的错误（如 BNCT 运行的「CuTCPH 机理与原文相反」）贴在定稿旁；建议类意见标「未进入修订」。用侧栏而不是节下折叠面板，是因为报告是整段 Markdown 渲染，侧栏不打断阅读，也不影响复制和导出。
- **运行级：** DR 页新标签「研究笔记」，按运行顺序列出协调者的摸底判断、每个研究员就其子问题的交接、评估者的就绪评估和审稿总评。评估按子问题组织，与节不一一对应，所以放运行级。05-07 说的"结构化文献笔记"，现在最接近的是研究员交接（每份 7–17K 字），而不是节 handoff（提示词只要求 brief）。
- **不展示：** 思考、工具调用、待办、修订前草稿（定稿就是报告）。

§6 的开放问题：语言保持原文，不翻译；evaluator / reviewer 反馈不与 handoff 合并成一个面板，而按上面两层分开；提取在后端做，见 0.2。

### 0.2 数据通道

都是结构化字段，前端不从文本反解析（第一原则 #12）：

- `dr_agent_text`：summary 步骤的那一行带 `summary: true`（`AgentLoop.streamLlmCall` 标记，`DrEventEmitter` 落库时保留）。研究笔记标签取每次 agent 运行最后一条带标记的文本。
- `dr_writing_section`（草稿 done）：带 `handoff`，已去掉 `UNAVAILABLE:` 一段（标记由 handoff 提示词规定，与 HANDOFF_START/END 同类）。
- `dr_revision_done`：带 `dispositions`（每条必改意见最后一轮的处理结论：accepted / rejected / unresolved + 理由 + 是否要改）与 `deferredIssueIds`（已采纳但修订轮次用完未改）。前端据此标「已修改 / 已采纳无需改动 / 已采纳未改 / 未采纳 / 未解决 / 修订未处理」。

### 0.3 前置修复：节 handoff 退化

10 月以来大多数节根本没有生成 handoff（10-26 BNCT 完整运行 0/9），与续跑无关。根因与修法见 `docs/architecture-lessons.md` #74：writer 直接输出正文时走"只输出文本"的退出路径，那条路径不跑交接一步。修复后下一节 writer 重新拿到「Previous Section Writer's Notes」，可得性一节重新拿到 UNAVAILABLE 清单。

### 0.4 旧运行

不回填（与 10-26 存量不回填的决定一致）。10-27 之前的运行：研究笔记标签为空并说明原因；逐节笔记只有写作意图和建议类意见，必改意见不显示并注明条数。

### 0.5 剩余

- Phase 3 节重写 API（§4）未做；需要的 context（该节 handoff、评估、审稿意见与处理结论）现在都有结构化来源
- §5.3 的 inline annotation 未做，等用户看过 handoff 展示后再定
- 交接笔记与修订理由里的 `[E#]` 是每节内部的短标签，评估笔记里还有 `ctx-…`、paperId，读者都对不上报告的 `[N]`。要解析得持久化每节的短标签表（节写完时 E# → canonical），再在前端按报告的参考文献编号显示
- 节 handoff 远长于提示词要求的 brief（回放中 2.4–6.1K 字，7 月 3–5K 字），每节都把它带给下一节；是否收紧由用户定
- 协调者与研究员的交接卡片只有单元测试覆盖，待下次完整 DR 运行在界面上核对

### 0.6 验证（10-27）

在数据副本上从 10-26 BNCT 运行的检查点重跑评估 → 写作（`scripts/resume-dr.ts --mode full`，`dr-notes-replay-20261027`，22.9 分钟，界面显示 $1.29；回放不重跑协调者与研究员）：

- 节 handoff 9/9（去掉 UNAVAILABLE 后 2,391–6,059 字），原运行同样 9 节为 0/9；第 1 节正是从"只输出文本"退出，修复前这条路径必丢
- 9 节的交接都写了 UNAVAILABLE 段；第 3 节的 Horn 1998、第 6 节的 Wu 2019 出现在数据可得性一节
- `dr_revision_done` 记录 9 条处理结论（全部 accepted 且已改，deferred 为空）；summary 标记出现在评估者、9 个写作者和审稿人上
- 界面在无头 Chrome（Playwright 缓存的 Chrome for Testing，经 DevTools 协议）检查：1440 与 390 宽度、浅色与深色，9 个正文节标题旁有「写作笔记」，摘要 / 可得性 / 参考文献没有；侧栏、研究笔记卡片、展开全文正常；控制台无错误，390 宽无横向滚动。据此改了两处：交接笔记说明加"写于审稿之前"（第 3 节的交接仍写着审稿已更正的 EORTC 11961 取材时点），笔记内的 Markdown 标题降档（`.prose-note`）

## 1. 发现

DR Writer 各 section 之间的 handoff note 质量出人意料地高，其价值可能不亚于正文本身。Handoff note 包含：

- **论证衔接指引**：明确告诉下游 writer 从哪里接、往哪个方向论证
- **矛盾/辩证角度**：标注可以展开的辩证点（如"0.7% is both disappointing and relatively advantageous"）
- **证据强度分级**：区分"key evidence"（强证据）和"evidence gaps"（待补充）
- **跨 section 线索**：提醒将前文发现连接到当前讨论（如补体激活→EPR 可译性）

本质上是研究者写综述前的**结构化文献笔记**——按论证线索组织材料，标注能用/矛盾/缺数据。

## 2. 当前状态

Handoff 数据已存在于 `dr_events` 表中，但：
- 混在 `dr_agent_text` 事件流中，没有独立标记
- 正文和 handoff 通过 `## Handoff Note` heading 分隔，需要文本解析才能提取
- `assembleReport` 时被丢弃（只保留正文）

## 3. 两个应用方向

### 3.1 展示给用户（研究笔记视图）

**用户价值**：看完正文后可以展开看 writer 的推理过程——哪些证据被考虑、为什么选择这个论证角度、哪些是有意识的 evidence gap。

**前端实现**：
- 每个 section 下方加折叠面板"Writer's Research Notes"
- 内容从 `dr_events` 中提取对应 writer-section-N 的 handoff 部分
- 也可展示 evaluator 对该 section 的评估（coverage、gaps）

### 3.2 作为 section 重写的 context（更高实用价值）

**用户场景**："Section 3 写得不好 / 缺失，重写这一节"

**可用 context**：
- 该 section 的 handoff note（上游 writer 的衔接指引）
- 该 section 对应的 evaluator 评估（coverage、gaps、score）
- Reviewer 对该 section 的反馈（如 "active targeting discussion leans heavily..."）
- 用户的补充指令（"多讨论转胞吞机制"）

这比从头跑整个 DR 高效得多——evidence 已在库中，只需重跑一个 writer section agent。

## 4. 最简实现路径

### Phase 1：结构化提取（后端）

在 `assembleReport` 或 writer section 完成时，将正文和 handoff 分开存储：

```typescript
// Writer section 完成后
const proseEnd = text.indexOf("## Handoff Note");
const prose = proseEnd > 0 ? text.slice(0, proseEnd).trim() : text;
const handoff = proseEnd > 0 ? text.slice(proseEnd).trim() : null;

// 发射独立事件
write("dr_writing_handoff", {
  sectionIndex,
  title: section.title,
  handoff,
});
```

或者更简单：在现有 `dr_writing_section` status=done 事件中加 `handoff` 字段。

### Phase 2：前端展示

- Section 详情页加折叠面板
- 从 events 中按 sectionIndex 提取 handoff

### Phase 3：Section 重写 API

```
POST /dr/rewrite-section
{
  queryId: string,
  sectionIndex: number,
  userInstructions?: string  // 用户补充指令
}
```

后端从 events 中提取该 section 的 handoff + evaluator feedback + reviewer feedback，构建 writer prompt，跑单个 section agent。

## 5. 前端展示设计方向：综述构建过程可视化

核心理念：用户看到的不是一份静态综述，而是**综述是怎么被构建出来的**完整过程。

### 5.1 "写作思路"侧栏

Section 正文旁边展示一个侧栏（或折叠面板），内容按时间线组织：

1. **研究阶段**：Researcher 的 evidence 收集过程（搜了什么、找到什么）
2. **评估阶段**：Evaluator 对该 section 的 coverage 评分、gaps 判断
3. **写作阶段**：Handoff note（上游 writer 的衔接指引、矛盾标注、证据强度分级）
4. **审查阶段**：Reviewer 对该 section 的反馈（balance、evidence gaps）

这些数据全部已在 `dr_events` 中，前端提取展示即可。

### 5.2 对目标用户的价值

对药学研究生来说，这些过程信息可能比综述正文更有学习价值：

- **学写综述**：看到"Section 2 establishes foundational logic → Section 3 should build on this by showing the paradigm is questioned"——如何构建论证链的活教材
- **学文献评估**：看到"Park 2013 showed imaging vs biodistribution gave divergent pictures — the imaging data were misleading"——如何批判性评价方法学
- **学处理矛盾证据**：看到"present both sides honestly rather than dismissing EPR entirely"——学术写作的核心素养

传统学科研究生训练的痛点不是缺文献，而是不知道怎么组织、怎么判断、怎么衔接。导师教不过来，论文里又看不到过程。

### 5.3 Explainatory 模式：不做独立模式，用展示设计替代

曾考虑做一个显式的"解说模式"让 LLM 额外写一份解说，但：
- Handoff notes 本身已经是天然的解说，且是零额外成本（writer 通信副产品）
- 单独模式意味着每个 section 额外一次 LLM call，成本翻倍但信息高度重叠

唯一值得额外投入的是：通过 prompt 引导 writer 在 prose step 时**顺便标注关键决策点**——如"此处选择先讨论 EPR 争议再引入 transcytosis，因为历史叙事比技术对比更适合读者建立认知框架"。这种 inline annotation 是 handoff 没有的，但通过 prompt 微调即可实现，不需要独立模式。

**实施优先级**：先把 handoff 展示做好（Phase 1-2），看用户反馈再决定是否加 inline annotation。

### 5.4 差异化定位

其他学术 AI 工具给用户结果（一篇综述），CiteMine 给用户**思维过程**（综述 + 为什么这样写）。这是真正的差异化——从"帮你写综述"升级为"边写边教你为什么这样写"。

## 6. 开放问题

1. **Handoff 语言**：当前 handoff 是英文（MiMo 的 reasoning 语言），正文是中文。展示给用户时是否需要翻译？还是保持英文（药学研究者通常能读英文文献笔记）？
2. **Evaluator/Reviewer 反馈**：这些也是英文，同样有展示价值。是否和 handoff 合并为统一的"Section Research Context"面板？
3. **Handoff 的提取时机**：在 writer agent 输出时实时提取（需要修改 Writer.ts），还是在前端渲染时从 events 文本流中解析（零后端改动）？
4. **Section 重写的 scope**：只重写正文，还是也重新搜索 evidence？如果只重写，handoff + 已有 evidence 足够；如果也搜索，需要给 writer agent 开放 search_library 权限（已有）。
