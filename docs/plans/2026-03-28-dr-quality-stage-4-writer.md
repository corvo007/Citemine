# Stage 4: Writer 逐段串行生成

> Master plan: `docs/plans/2026-03-28-dr-quality-master-plan.md`
> 状态：**已完成**（2026-03-29 实施，tsc + lint 通过，多语言适配完成）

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

> 改进来源：Recursion "Patience is All You Need"（arXiv 2504.08752）的三阶段信息提取（逐篇摘要→跨篇去重→合成）+ PaperQA2（arXiv 2409.13740）的 RCS（chunk→摘要+评分，token 从 ~2250 降到 200-400）。

```
Phase 1: 工具调用收集证据（现有逻辑，不变）
    ↓
Phase 2: 生成大纲 = manage_todo(plan) 创建 section todo items
    ↓ LLM 输出: { sections: [{ title, keyPoints, evidenceIds[] }] }
    ↓ 转为 todo items: [{ id: "section-intro", description: "Introduction: 背景+范围" }, ...]
    ↓ emit dr_writing_outline 事件
    ↓
Phase 2.5: 事实提取 + 跨源去重（新增）
    ↓ 对每个 section 的分配证据:
    ↓   1. LLM 提取结构化事实（关键发现、数据、结论）
    ↓   2. 跨来源去重：同一发现被多篇报道时保留最佳来源
    ↓   3. 输出: deduplicated facts per section
    ↓ emit dr_writing_facts 事件
    ↓
Phase 3: 逐段串行生成（section prompt 改为注入去重后的事实列表）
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

### Step 4.2.5: Writer Phase 2.5 — 事实提取 + 跨源去重（新增）

> 借鉴：Patience 三阶段信息提取 + PaperQA2 RCS 的"摘要替代原文"思路。
> 核心收益：(1) 消除跨 section 的冗余信息（同一发现被 3 篇论文报道时只保留最佳来源）；(2) section prompt 注入精炼的事实列表而非冗长的原始 evidence text，token 消耗可降 60-80%；(3) Writer 写作时基于结构化事实而非自由文本，引用准确率更高。

**文件**：`src/Services/Query/DeepResearch/Writer.ts`

大纲生成 + 证据预分配完成后，对每个 section 的证据做事实提取和去重：

```typescript
// Phase 2.5: 事实提取 + 跨源去重
const factSchema = z.object({
  facts: z.array(z.object({
    fact: z.string(),          // 具体发现（含数据）
    objectId: z.string(),      // 来源 evidence 的 ctx-ID
    quality: z.enum(["high", "medium", "low"]),  // 证据质量（RCT > 观察 > 综述）
    dataPoints: z.string().optional(),  // 量化数据（效应量、CI、p值）
  })),
});

const sectionFacts = new Map<string, ExtractedFact[]>();

for (const section of outline.sections) {
  const sectionEvidence = evidenceMap.get(section.id) ?? [];
  if (sectionEvidence.length === 0) continue;

  // 1. LLM 从每个 evidence chunk 提取结构化事实
  const extractPrompt = `Extract key factual findings from these evidence chunks for a section about "${section.title}".

For each distinct finding, output:
- fact: the specific finding (include numbers, effect sizes, sample sizes)
- objectId: which evidence chunk it comes from (use the ctx-ID)
- quality: "high" (RCT, systematic review), "medium" (observational), "low" (case report, opinion)
- dataPoints: quantitative data if available (e.g., "HR 0.87, 95% CI 0.78-0.97, p=0.01")

IMPORTANT: If multiple evidence chunks report the SAME finding, keep only the one from the highest-quality source (higher journal IF, larger sample size, more recent).

Evidence chunks:
${sectionEvidence.map(e => `[${e.objectId}] ${e.text}`).join("\n\n")}`;

  const resp = await chatComplete(systemPrompt, extractPrompt, config);
  const parsed = factSchema.safeParse(JSON.parse(jsonrepair(resp)));
  if (parsed.success) {
    sectionFacts.set(section.id, parsed.data.facts);
  } else {
    // fallback: 保留原始 evidence
    sectionFacts.set(section.id, sectionEvidence.map(e => ({
      fact: e.text.slice(0, 500),
      objectId: e.objectId,
      quality: "medium" as const,
    })));
  }
}

emitDrEvent("dr_writing_facts", {
  sections: Array.from(sectionFacts.entries()).map(([id, facts]) => ({
    sectionId: id,
    factCount: facts.length,
    deduplicatedFrom: evidenceMap.get(id)?.length ?? 0,
  })),
});
```

**跨 section 全局去重**（可选，如果同一 evidence 被分配到多个 section）：

```typescript
// 同一 objectId 的同一 fact 只在最相关的 section 保留详细版本，
// 其他 section 只保留一行引用："See Section X for details [ctx-ID]"
const globalSeen = new Map<string, string>(); // objectId → first section id
for (const [sectionId, facts] of sectionFacts) {
  sectionFacts.set(sectionId, facts.map(f => {
    const firstUse = globalSeen.get(f.objectId);
    if (firstUse != null && firstUse !== sectionId) {
      return { ...f, fact: `(Cross-ref: detailed in ${firstUse}) ${f.fact.slice(0, 100)}...` };
    }
    globalSeen.set(f.objectId, sectionId);
    return f;
  }));
}
```

**预估**：~50 行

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

**`buildSectionPrompt`**（改用去重后的事实列表替代原始 evidence）：

```
# Report Outline
{outline with checkmarks for completed sections}

# Previously Written Sections (summary)
{brief summary of each completed section, NOT full text, to save tokens}

# Current Section: {title}
Key points to cover: {keyPoints}

# Key Findings for This Section (deduplicated, quality-ranked)
1. [HIGH] HR 0.87 (95% CI 0.78-0.97) for MACE reduction with semaglutide (LEADER trial, N=9340) [ctx-42]
2. [HIGH] HR 0.74 (95% CI 0.58-0.95) for MACE reduction with semaglutide (SUSTAIN-6, N=3297) [ctx-108]
3. [MEDIUM] Proposed mechanism: GLP-1 RA reduces inflammation via NF-κB pathway [ctx-215]
...

# Instructions
Write this section in Markdown. Cite findings using their [ctx-N] tags.
Minimum 500 words. Include a comparison table if 3+ findings report the same metric.
Do NOT repeat content from previously written sections.
Synthesize across sources — compare, contrast, and evaluate. Do not list findings sequentially.
```

**关键改进**：
1. 事实列表已去重——Writer 不会重复描述同一发现（Patience 三阶段策略的核心收益）
2. 每条事实带质量标签（HIGH/MEDIUM/LOW）——Writer 写作时优先引用高质量来源
3. 量化数据已提取——Writer 不需要从冗长文本中寻找效应量
4. previousSections 用摘要（~100 字/section）而非全文，避免 context 爆炸（GPT-Researcher 冗余防止机制）
5. token 消耗：原始 evidence ~2000 token/chunk → 提取后的事实 ~100-200 token/fact，典型 section 从 ~6000 token 降到 ~1000 token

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
- `dr_writing_facts`：事实提取完成，data = `{ sections: [{ sectionId, factCount, deduplicatedFrom }] }`
- `dr_writing_section`：当前正在写哪个 section，data = `{ sectionId, title }`

**预估**：~10 行

## 验证

1. 跑一次 CRISPR query，对比 Stage 1 baseline：
   - 报告字数（目标 ≥4000 英文词）
   - section 数量（目标 6-10）
   - 每 section 平均引用数（目标 ≥3）
   - 是否有对比表格
   - Discussion 矛盾分析
2. 检查 `dr_events` 中有 `dr_writing_outline`、`dr_writing_facts`、`dr_writing_section` 事件
3. 检查事实提取的去重效果：`dr_writing_facts` 中 `factCount < deduplicatedFrom` 的 section 比例
4. 检查每个 section 的 todo check output 包含 wordCount 和 citationIds
5. LLM-as-judge 评分对比（可选，用 GPT-4 作为 judge）
6. 检查前端 SSE 流是否正确（逐段推送而非一次性大块）
7. 对比 Phase 2.5 前后的 section prompt token 消耗（预期降 60-80%）

## 回滚策略

- Writer.ts 完整重写，回滚 = `git checkout` 旧版本
- 新 SSE 事件类型向后兼容（前端未实现则忽略）
- todo 机制在 Stage 3 已稳定，Writer 是使用方不是提供方
