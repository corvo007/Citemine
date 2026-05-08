# Handoff Notes 作为研究产物：保存与展示设计

> 日期：2026-05-07
> 状态：设计讨论，待实施
> 来源：DR E2E 测试 `dr-test-1778154413273`（纳米药物递送查询）观察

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
