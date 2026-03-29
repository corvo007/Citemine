# Stage 4: Writer 逐段串行生成

> Master plan: `docs/plans/2026-03-28-dr-quality-master-plan.md`
> 状态：待实施

## 目标

将 Writer 从"一次性 monolithic 生成"改为"大纲 → 证据预分配 → 逐段串行生成 → Abstract 最后写"。预期质量提升 +37%（LongEval 数据）。

## 前置条件

- Stage 3 完成（todo 工具可用，Writer 已有 `manage_todo`）

## 设计决策回顾

| 决策 | 选择 | 来源 |
|------|------|------|
| 串行 vs 并行 | 串行（后段看到前段） | LongWriter ICLR 2025 + LangChain 验证 |
| Abstract 位置 | 最后写 | LiRA (arXiv 2510.05138) |
| 大纲追踪 | todo items = sections | P3 todo 工具 |
| 审校 pass | 先缓，看效果再决定 | Anthropic 迭代简化原则 |
| 证据分配 | 大纲生成后，search_library 为每个 section 分配 | Evidence Coverage Assurance 调研 |

## 新 Writer 流程

```
Phase 1: 工具调用收集证据（现有逻辑，不变）
    ↓
Phase 2: 生成大纲 = manage_todo(plan) 创建 section todo items
    ↓ LLM 输出: { sections: [{ title, keyPoints, evidenceIds[] }] }
    ↓ 转为 todo items: [{ id: "section-intro", description: "Introduction: 背景+范围" }, ...]
    ↓ emit dr_writing_outline 事件
    ↓
Phase 3: 逐段串行生成
    ↓ 对每个 section todo item:
    ↓   1. 构建 section prompt: ��纲 + 前文已写内容 + 该段分配的证据
    ↓   2. streamChatWithHistory → answer_delta SSE（逐 chunk）
    ↓   3. manage_todo(check, { wordCount, citationIds, hasTables })
    ↓   4. emit dr_writing_section 事件
    ↓
Phase 4: Abstract（基于完成的正文总结）
    ↓ 单独一次 LLM 调用生成 Abstract
    ↓
Phase 5: 拼接 + 输出
    ↓ Abstract + sections + References → answer 事件
```

## Steps

### Step 4.1: Writer Phase 2 — 大纲生成

**文件**：`src/Services/Query/DeepResearch/Writer.ts`

Phase 1（工具调用收集证据）结束后，进入大纲生成：

```typescript
// Phase 1 结束后的 messages 包含所有证据收集的对话历史
// Phase 2: 生成大纲
messages.push({
  role: "user",
  content: `You have gathered evidence. Now create a detailed outline for the research report.
Output a JSON object with this structure:
{
  "sections": [
    { "title": "...", "keyPoints": ["...", "..."], "evidenceIds": ["ctx-42", "ctx-108"] }
  ]
}
Do NOT include Abstract in sections — it will be written last.
Aim for 6-10 sections. Each section should cite ≥3 different papers.`,
});

const outlineResp = await chatWithTools(messages, [], config, signal); // no tools, force text
const outline = parseOutline(outlineResp.text);
```

**`parseOutline`**：`jsonrepair` → `JSON.parse` → Zod 验证。

然后将 outline sections 转为 todo items：

```typescript
ctx.todoState.plan(outline.sections.map((s, i) => ({
  id: `section-${i + 1}`,
  description: `${s.title}: ${s.keyPoints.join("; ")}`,
  estimatedSteps: 1,
})));

emitDrEvent("dr_writing_outline", { sections: outline.sections });
```

**预估**：~40 行

### Step 4.2: 证据预分配

**文件**：`src/Services/Query/DeepResearch/Writer.ts`

大纲生成后，为每个 section 分配 evidence。两种策略：

**策略 A（简单）**：直接用大纲中 LLM 指定的 `evidenceIds`——LLM 在 Phase 1 已经看到了所有证据，大纲中的分配基于它的理解。

**策略 B（精确）**：用 `search_library` 对每个 section title 做语义检索，取 top-K 证据。

**推荐策略 A**——更简单，且 LLM 的分配基于完整 context，比 embedding 相似度更准确。Stage 5 的证据审计会补充检查。

实现：构建 `Map<string, Evidence[]>` 从 outline sections 的 evidenceIds 映射到实际 evidence 内容（从 Phase 1 的 search_library 结果中提取）。

```typescript
// 从 Phase 1 对话历史中提取所有 search_library 结果
const allEvidence = extractEvidenceFromHistory(messages);
const evidenceMap = allocateEvidence(outline.sections, allEvidence);
```

**预估**：~30 行

### Step 4.3: Writer Phase 3 — 逐段串行生成

**文件**：`src/Services/Query/DeepResearch/Writer.ts`

核心循环——逐个 section 生成：

```typescript
const writtenSections: string[] = [];

for (const section of outline.sections) {
  const sectionId = `section-${outline.sections.indexOf(section) + 1}`;
  emitDrEvent("dr_writing_section", { sectionId, title: section.title });

  const sectionEvidence = evidenceMap.get(sectionId) ?? [];

  const sectionPrompt = buildSectionPrompt({
    outline: outline.sections,
    previousSections: writtenSections,
    currentSection: section,
    evidence: sectionEvidence,
  });

  // 用 streamChatWithHistory 生成（独立 LLM 调用，context 更聚焦）
  let sectionText = "";
  const sectionMessages: ChatMessage[] = [
    { role: "system", content: buildSectionSystemPrompt() },
    { role: "user", content: sectionPrompt },
  ];

  for await (const delta of streamChatWithHistory(sectionMessages, config, signal)) {
    sectionText += delta;
    write("answer_delta", { text: delta });
  }

  writtenSections.push(sectionText);

  // check todo
  const citationIds = extractCitationIds(sectionText);
  ctx.todoState.check(sectionId, {
    wordCount: countWords(sectionText),
    citationIds,
    hasTables: sectionText.includes("|"),
  });
}
```

**`buildSectionPrompt`**：

```
# Report Outline
{outline with checkmarks for completed sections}

# Previously Written Sections (summary)
{brief summary of each completed section, NOT full text, to save tokens}

# Current Section: {title}
Key points to cover: {keyPoints}

# Evidence for This Section
[E1] Author (Year), Journal: Finding... (ctx-42)
[E2] ...

# Instructions
Write this section in Markdown. Cite evidence using [ctx-N] format.
Minimum 500 words. Include a comparison table if 3+ studies report the same metric.
Do NOT repeat content from previously written sections.
```

**关键**：previousSections 用摘要（~100 字/section）而非全文，避免 context 爆炸。GPT-Researcher 的冗余防止机制。

**预估**：~60 行

### Step 4.4: Writer Phase 4 — Abstract 最后写

**文件**：`src/Services/Query/DeepResearch/Writer.ts`

```typescript
// Phase 4: Abstract (based on completed body)
const abstractPrompt = `Based on the following research report sections, write a concise abstract (200-300 words) summarizing the key findings, methods reviewed, and conclusions.

${writtenSections.join("\n\n---\n\n")}`;

let abstract = "";
const abstractMessages: ChatMessage[] = [
  { role: "system", content: "You are a scientific writing assistant. Write a concise, informative abstract." },
  { role: "user", content: abstractPrompt },
];

for await (const delta of streamChatWithHistory(abstractMessages, config, signal)) {
  abstract += delta;
}
```

**预估**：~15 行

### Step 4.5: Writer Phase 5 — 审校 pass（暂缓）

**状态**：暂不实施。等 Step 4.1-4.4 的效果验证后决定。

设计已在 `dr-quality-optimization.md` P0 Phase 5 中记录，未来可快速实施。

### Step 4.6: 拼接 + 流式输出

**文件**：`src/Services/Query/DeepResearch/Writer.ts`

```typescript
// Phase 5: Assemble
const fullReport = [
  "# Abstract\n\n" + abstract,
  ...writtenSections,
].join("\n\n---\n\n");

write("answer", { text: fullReport });
return fullReport;
```

**注意**：`answer_delta` 已在 Phase 3 的逐 chunk 输出中推送。Phase 5 的 `answer` 事件推送完整拼接结果（前端用于替换增量内容为最终版本）。

**预估**：~15 行

### Step 4.7: 新 SSE 事件类型

**文件**：`src/Types/Query.ts`

在 `sseEventTypeSchema` 中追加：
- `dr_writing_outline`：大纲生成完成，data = `{ sections: [...] }`
- `dr_writing_section`：当前正在写哪个 section，data = `{ sectionId, title }`

**预估**：~10 行

## 验证

1. 跑一次 CRISPR query，对比 Stage 1 baseline：
   - 报告字数（目标 ≥4000 英文词）
   - section 数量（目标 6-10）
   - 每 section 平均引用数（目标 ≥3）
   - 是否有对比表格
   - Discussion 矛盾分析
2. 检查 `dr_events` 中有 `dr_writing_outline` 和 `dr_writing_section` 事件
3. 检查每个 section 的 todo check output 包含 wordCount 和 citationIds
4. LLM-as-judge 评分对比（可选，用 GPT-4 作为 judge）
5. 检查前端 SSE 流是否正确（逐段推送而非一次性大块）

## 回滚策略

- Writer.ts 完整重写，回滚 = `git checkout` 旧版本
- 新 SSE 事件类型向后兼容（前端未实现则忽略）
- todo 机制在 Stage 3 已稳定，Writer 是使用方不是提供方
