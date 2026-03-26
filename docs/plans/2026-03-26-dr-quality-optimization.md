# DR 报告质量优化计划

> 2026-03-26 E2E 测试后总结。基于 CRISPR 测试报告（22 篇论文，~3000 英文词）与 OpenAI/Gemini DR 报告（5000+ 中文词）的差距分析。
>
> 调研文档：`docs/research/2026-03-26-dr-report-generation-research.md`

## 当前问题

### 1. Writer 一次性生成（最大瓶颈）
- Phase 2 一次调 `streamChatWithHistory` 生成完整报告
- 模型在长输出后期质量下降（注意力衰减）——LongEval 量化：单次生成 score 60，逐段串行 score 82（+37%）
- 没有大纲阶段，模型"边想边写"，结构松散

### 2. 深度不够
- 报告 ~3000 英文词，竞品 5000+ 中文（≈8000+ 英文词）
- 部分段落偏综述叙述，缺乏跨论文对比、矛盾分析、定量数据表格
- Writer 只用了 6 步（5 步收集 + 1 步生成），没有充分利用库里 22 篇论文的证据

### 3. 研究轮次不足
- 只跑了 1 轮 research，Evaluator 判定 sufficient 就直接写了
- medium confidence 的子问题没有被追加研究

### 4. Abstract 写在最前面
- 当前 prompt 要求先写 Abstract 再写正文——导致 Abstract 是"预测"而非"总结"
- LiRA 论文证实：Abstract 最后写能避免"顶层承诺过早"

## 优化方案（按影响排序）

### P0：Writer 大纲 + 逐段串行生成（改 Writer.ts）

**核心改动，预期 +37% 质量提升。**

新 Writer 流程：
```
Phase 1: 工具调用收集证据（现有逻辑不变）
Phase 2: 生成带引用的详细大纲
  → LLM 输出: { sections: [{ title, keyPoints, evidenceIds[] }] }
  → 证据预分配：每个 section 绑定要引用的 chunk ID
Phase 3: 逐段串行生成
  → 每段输入: 大纲 + 前文已写内容 + 该段分配的证据原文
  → 每段独立调 LLM，context 更聚焦
  → 串行（非并行）：后段能看到前段，保证连贯
Phase 4: 写 Abstract（基于已完成的正文总结）
Phase 5: 审校 pass（可选）
  → 将完整报告交给 LLM，检查: 未引用的证据、断裂的逻辑、不一致的数据
  → 输出修改建议，定向修正
Phase 6: 拼接 + 流式输出
```

**关键设计决策：**
- 串行不并行（LongWriter ICLR 2025 证实串行远优于并行）
- 每段看到前文（保证连贯性），但只看到自己分配的证据（避免 context 爆炸）
- AgentCPM-Report (arXiv:2602.06540) 证明 8B 模型用此架构可超越 Gemini-2.5-Pro

**SSE 事件设计：**
- `dr_writing_outline` — 大纲生成完成，前端可展示结构预览
- `answer_delta` — 逐段流式推送（现有事件，每段完成推一段）
- `dr_writing_section` — 当前正在写哪个 section（前端显示进度）

### P1：Prompt 优化（改 Prompts.ts，不改架构）

**Writer prompt：**
- 明确最低字数：中文 ≥5000 字，英文 ≥4000 词
- 每个 section 引用 ≥3 篇不同论文的具体定量数据
- 必须包含 1-2 个对比表格（给出 Markdown 表格示例）
- Discussion 必须分析 ≥2 个跨论文矛盾/争议
- References 列出所有被 `[ctx-...]` 引用的论文

**Evaluator prompt：**
- 提高 sufficient 门槛：每个子问题 ≥3 篇高质量论文
- medium confidence 视为 gap，触发第 2 轮
- 返回 gap 时附带具体搜索建议

**Coordinator prompt：**
- 分解时指定每个子问题的最少论文数和覆盖维度

### P2：模型分角色

```json
{
  "deepResearch": {
    "coordinator": "step-3.5-flash",
    "researcher": "step-3.5-flash",
    "evaluator": "step-3.5-flash",
    "writer": "gpt-5.4 / gemini-2.5-pro"
  }
}
```

现有配置已支持，改 preset 即可。Writer 用强模型写长文，其他角色用快模型搜索。

### P3：Todo 工具——强制计划、结构化交接、退出审计

**灵感来源：** coding agent（Claude Code、Cursor、Devin）都有 todo/plan 机制——强制先想再做，干完强制检查。把同样的范式引入 DR agent。

**核心洞察：todo 不只是勾选列表，它是角色间的结构化交接协议。** 每个 todo 项携带下游角色需要的数据（paperIds、keyFindings、gaps），Orchestrator 从 todo 状态中提取交接数据，不再解析 LLM 自由文本。

#### 工具签名

```typescript
manage_todo({
  action: "create" | "check" | "skip" | "add" | "remove" | "list",
  // create: 批量创建初始计划
  items?: TodoItem[],
  // check/skip/remove: 操作单个项
  itemId?: string,
  // check: 结构化交接数据（schema 按角色不同）
  output?: Record<string, unknown>,
  // skip: 必须说明原因，自动进入 Evaluator gap
  reason?: string,
  // add: 中途新增项
  item?: TodoItem,
})

interface TodoItem {
  id: string;
  description: string;
  // 预期步数（用于预算感知）
  estimatedSteps?: number;
}
```

#### 四条铁律（AgentLoop 层面强制，不靠 prompt）

1. **开工前必须列 todo**
   - AgentLoop 检查：第一个 tool call 不是 `manage_todo(action: "create")` → 注入系统消息强制
   - Todo 列表成为 agent 的工作合同

2. **干活时逐项勾选，携带结构化数据**
   - `manage_todo(action: "check", itemId: "...", output: { paperIds, keyFindings, ... })`
   - AgentLoop 推 SSE `dr_agent_progress` 事件，前端实时显示

3. **Skip 必须附带原因**
   - `manage_todo(action: "skip", itemId: "...", reason: "Only 1 paper found after 2 searches")`
   - reason 自动进入下游的 gap 列表

4. **全部 todo 勾完/skip = 自动终止，不需要 terminal tool**
   - AgentLoop 检测到 0 个 pending 项 → 自动结束循环
   - Orchestrator 从 todo 状态提取结果，不再解析 `report_status` 的自由文本
   - 消除"agent 忘记调 terminal tool"和"幻觉 confidence"两个故障模式

#### 卡住检测 + 预算感知

- **卡住检测**：agent 在一个 todo 项上花 3+ 步没勾选 → 注入提示："Break into sub-items or skip with reason."
- **预算感知**：当 `usedSteps / maxSteps > 0.7` 且 `doneTodos / totalTodos < 0.5` → 注入："Budget alert: prioritize or skip."

#### Todo 永不压缩

`compactMessages` 压缩旧 tool result 时，todo 的 `manage_todo` 调用和结果标记为 identity（不压缩）。每次 LLM 调用时，当前 todo 状态注入系统消息。类比 Claude Code 的 todo 持久显示在 UI 上。

#### 各角色的 todo output schema（结构化交接协议）

**Researcher → Evaluator 交接**

```typescript
// Researcher 的每个 todo 项 check 时携带的 output
const researcherTodoOutputSchema = z.object({
  paperIds: z.array(z.string()),           // 入库的论文 ID
  keyFindings: z.array(z.string()),        // 关键发现（1-2 句话）
  confidence: z.enum(["high", "medium", "low"]),
  searchQueries: z.array(z.string()),      // 实际执行的搜索词（可追溯）
  gaps: z.array(z.string()),               // 该子任务发现的缺口
});

// 示例
{
  id: "search-aav-engineering",
  description: "搜索 AAV 载体工程最新进展，目标 ≥5 篇",
  status: "done",
  output: {
    paperIds: ["online-xxx", "online-yyy", "online-zzz"],
    keyFindings: [
      "双AAV 策略解决 SpCas9 4.2kb 包装限制",
      "AAV9 变体跨血脑屏障效率提升 3 倍 (2024, Nature)"
    ],
    confidence: "high",
    searchQueries: ["AAV capsid engineering CRISPR 2024", "dual-AAV CRISPR in vivo"],
    gaps: []
  }
}
```

**Evaluator → Coordinator/Writer 交接**

```typescript
const evaluatorTodoOutputSchema = z.object({
  covered: z.boolean(),                     // 该子问题是否充分覆盖
  paperCount: z.number(),                   // 支撑该子问题的论文数
  keyPaperIds: z.array(z.string()),         // 最重要的论文
  missingAspects: z.array(z.string()),      // 缺失的具体方面
  conflicts: z.array(z.object({             // 发现的矛盾
    claim: z.string(),
    papers: z.array(z.string()),
  })).optional(),
});

// 示例
{
  id: "eval-clinical-trials",
  description: "评估临床试验覆盖度",
  status: "done",
  output: {
    covered: false,
    paperCount: 2,
    keyPaperIds: ["online-zzz"],
    missingAspects: ["NTLA-2002 Phase 2 数据", "VERVE-101 安全性长期随访"],
    conflicts: [{
      claim: "LNP 重复给药的免疫原性",
      papers: ["online-aaa（认为可控）", "online-bbb（认为是主要障碍）"]
    }]
  }
}
```

**Writer 的 todo = 大纲**

```typescript
const writerTodoOutputSchema = z.object({
  wordCount: z.number(),                    // 该 section 实际字数
  citationIds: z.array(z.string()),         // 该 section 引用的 ctx-ID
  hasTables: z.boolean(),                   // 是否包含对比表格
});

// Writer 的 todo 列表就是章节大纲
[
  { id: "section-abstract", description: "Abstract (最后写)", estimatedSteps: 1 },
  { id: "section-intro", description: "Introduction: 背景+范围", estimatedSteps: 1 },
  { id: "section-viral", description: "Viral Vectors: AAV/AdV/LV 对比", estimatedSteps: 2 },
  { id: "section-lnp", description: "LNPs: SORT + 肺靶向", estimatedSteps: 2 },
  { id: "section-emerging", description: "Emerging: VLP/sEV/无机NP", estimatedSteps: 2 },
  { id: "section-clinical", description: "Clinical Challenges: 免疫原性+脱靶", estimatedSteps: 2 },
  { id: "section-discussion", description: "Discussion: 跨论文矛盾+缺口", estimatedSteps: 1 },
  { id: "section-conclusion", description: "Conclusion", estimatedSteps: 1 },
  { id: "section-references", description: "References: 所有引用论文", estimatedSteps: 1 },
]
```

#### Orchestrator 数据流（todo 替代 terminal tool）

```
Coordinator todo 完成 → items 就是 sub-questions（替代 decompositionResult）
     ↓
Research Agents todo 完成 → 每项的 output.paperIds/keyFindings/gaps 汇总
     ↓ 自动聚合
Evaluator 收到: { statuses: 从 Researcher todos 提取, gaps: 从 skipped items 提取 }
     ↓
Evaluator todo 完成 → output.covered/missingAspects/conflicts 汇总
     ↓ 自动聚合
Writer 收到: { evaluation: 从 Evaluator todos 提取 }
Writer 的 todo 列表 = 大纲（逐段 check，每段附带 wordCount + citationIds）
     ↓ 全部 check
Orchestrator 拼接各段 output → 完整报告
```

**关键变化：Orchestrator 不再解析 LLM 自由文本，直接从 todo 的 output 字段提取结构化数据。** JSON schema 由 Zod 验证，类型安全贯穿全链路。

**各角色的 todo 语义：**

| 角色 | Todo 内容 | 退出审计 |
|------|----------|---------|
| Coordinator | 子问题分解 + 每个子问题的搜索策略 | N/A（输出就是分解结果） |
| Researcher | "搜索 X 领域"、"入库 ≥5 篇"、"读 paper Y 的方法部分" | 未完成的搜索→gap |
| Evaluator | 每个子问题的覆盖检查项 | 未检查的项→遗漏 |
| Writer | 每个 section 的标题 + 预期引用数 + 预期字数 | 未写的 section→不完整报告 |

**为什么不靠 prompt 而靠工具约束？**
- Prompt 说"先列计划再行动"，模型可能忽略（尤其是小模型）
- 工具约束是**硬性的**——AgentLoop 看到没有 todo 就注入系统消息，看到 todo 没完成就降级 confidence
- 类比：coding agent 不是"建议你写测试"，而是"不通过测试不让合并"

**与 P0 逐段串行 Writer 的关系：**
- P0 的"大纲"就是 Writer 的 todo 列表
- P3 的 todo 工具把大纲从"一次性生成的文本"变成"可交互、可追踪的状态机"
- Writer 的 Phase 2（大纲）= `manage_todo(action: "create", items: [sections...])`
- Writer 的 Phase 3（逐段写）= 每写完一段 `manage_todo(action: "check", itemId: "section-2")`

### P4：证据利用审计

写完报告后自动检查：
- 库里有哪些论文的证据没被引用？
- 哪些 section 引用数 < 3？
- 输出审计报告（可作为 review pass 的输入）
- **与 P3 结合**：Writer 的 todo 里每个 section 标记了预期引用数，审计时对比实际引用数

## 实施顺序

1. **P1 prompt 优化** — 零代码，改 Prompts.ts，立即见效
2. **P3 todo 工具** — 改 AgentLoop.ts + Tools.ts，通用基础设施，所有角色受益
3. **P0 逐段串行 Writer** — 改 Writer.ts，基于 P3 的 todo 机制实现大纲追踪
4. **P2 模型分角色** — 改 preset JSON
5. **P4 证据审计** — 在 P0 的 review pass + P3 的 todo 基础上扩展

## 验证标准

- 英文报告 ≥4000 词 / 中文报告 ≥5000 字
- 每个 section ≥3 个不同论文引用
- 至少包含 1 个对比表格
- References 数量 ≥ 正文引用论文数的 80%
- Discussion 包含 ≥2 个跨论文矛盾/争议分析
- LLM-as-judge 评分 ≥ 80（参考 LongEval 评分标准）
