# DR 下一轮改进清单

> 来源：2026-03-30 E2E 测试 + 报告质量评审 + 会话讨论

## 一、架构改进

### 1. Agent 间 evidence handoff（不再背靠背从零搜索）

**现状：** Evaluator 验证了 evidence（keyPaperIds, verifiedClaims），但 Writer Phase 1 不接收，从零搜索库。Evaluator 25 步验证 → Writer 20 步重搜同样的内容。

**方案：** Evaluator 输出的 `verifiedEvidence`（objectIds + paperIds + coverage 评估）预填进 Writer 的 `ctx.evidenceRegistry`。Writer Phase 1 仅做 **补充搜索**（Evaluator 未覆盖的 sections），不再全量搜索。

**收益：** 省 ~4min + 更高 paper 覆盖率（Evaluator 找到的都直接用）

**实施要点：**
- Orchestrator 在调 runWriter 前，把 evaluation.subQuestionResults 里的 keyPaperIds 对应的 evidence objects 查出来，填入 evidenceRegistry
- Writer Phase 1 prompt 改为："你已有以下预填证据，检查是否需要补充"
- 同理 Researcher → Evaluator：Researcher 的 todo check 输出（paperIds, keyFindings）应该结构化传递给 Evaluator，减少重复搜索

### 2. Crash 也要保存完整日志（全透明可追踪）

**现状：** crash 时 dr_events 可能未 flush，tool results 不存。

**方案：**
- `emitDrEvent` 每次 tool call 后立即 flush（不攒批）
- 新增 `dr_tool_result` 事件类型，把每次 tool call 的 input + output 存入 dr_events
- AgentLoop catch block 里确保 flush
- test-dr-e2e.ts 在 catch 里也 save events JSON

### 3. Token 统计加缓存命中分类

**现状：** AgentLoop stats 只有 totalInputTokens / totalOutputTokens。2026-03-30 实测缓存命中率仅 25%（1.36M / 5.57M）。

**方案：**
- LLM provider 返回 usage 时提取 `cached_tokens`（OpenAI: `prompt_tokens_details.cached_tokens`；DeepSeek: `prompt_cache_hit_tokens`）
- AgentLoop stats 加 `cachedInputTokens` 字段
- E2E test summary 输出 cache hit ratio
- Writer Phase 2-5 的独立 chatComplete 调用也统计

**优化缓存命中的方向：**
- Writer Phase 2-5 改为 streaming conversation（复用 messages 数组而非独立调用）
- Researcher prompt 前缀标准化（5 个实例的 system prompt 完全一致 → 共享前缀缓存）

---

## 二、报告质量改进

### 4. References 格式：加 authors/DOI/journal + 按论文去重

**现状：** References 只有 `[1] Title (Year). [ctx-xxx]`，缺 authors、DOI、journal。同一论文有多个 chunks 时重复出现（如 "Strategies in the delivery of Cas9 RNP" 出现 4 次）。

**方案：**
- `assembleReport` 从 `allEvidence` 取完整元数据（authors, journal, doi 都在 `RetrieveResult` 里）
- References 按 **paperId** 去重（一篇论文只列一次），objectId 映射到论文编号
- 格式：`[1] Author et al. "Title." *Journal* (Quartile), Year. DOI: xxx`
- 报告正文中的 `[ctx-xxx]` 映射为 `[1]` `[2]` 等数字引用

### 5. 证据不足的 section：不要大段推演

**现状（Safety 段问题）：** 只有 1 条引用，但写了 3 段长文推演。违反零幻觉原则的灰色地带 — 没有编造数据，但"基于 1 条引用推演"不是"有证据支持"。

**方案：**
- `generateSection` 传入 section 类型（topic / intro / discussion / conclusion）
- topic section：facts < 3 → 缩短为 1-2 段概述 + 明确标注 "evidence limited"，不展开推演
- intro / conclusion / discussion：允许综合性写作（不需要每句都引用）
- prompt 加：`对于证据有限的部分，简要陈述已知内容并明确标注证据不足，不要基于少量引用进行推测性展开`

### 6. 强制生成 Discussion 段

**现状：** outline 有 8 个 section 但没有独立的 Discussion。Future Directions 部分替代了 Discussion 的角色，但缺乏跨 section 的系统性对比。

**方案：**
- outline generation prompt 明确要求：`最后两段必须是 Discussion 和 Conclusion`
- Discussion 段的 facts 来源 = 所有 section 的 facts 合并（不独立分配）
- Discussion prompt：`系统性对比不同方法的优劣、分析矛盾发现、评估证据强度`

### 7. 比较表格生成

**现状：** prompt 要求了 comparison table 但 LLM（R1）没生成。0 tables。

**方案：**
- 代码层检测：如果一个 section 的 facts 中有 ≥3 个来自不同 papers 且描述同一 metric（如 editing efficiency, delivery rate），在 prompt 中注入具体的 table scaffold
- 或者：Phase 2.5 fact extraction 时检测可比较的 data points，自动构建 table 数据，传给 section writer

### 8. 跨段引用重复消除

**现状：** 并行写的 body sections 可能引用同一数据点两次（如 AAV 段和 Clinical Translation 段都引用 "137 active trials"）。

**方案：** Phase 4.5 coherence review 的职责扩展：
- 检测跨段重复引用（同一 objectId + 同一 data point 在两个 section 出现）
- 保留第一次出现的完整讨论，后续出现改为简要引用（"as discussed in Section X"）
- 加上衔接语（并行写的 sections 之间的过渡）

---

## 三、Coherence Review 扩展

### 9. 当前 coherence 只做矛盾/重复/流程，需要扩展

**现状：** Phase 4.5 只做结构化 JSON edits（矛盾修复、重复删除）。

**需要增加的能力：**

| 功能 | 说明 |
|------|------|
| 润色措辞 | 学术语言规范化，消除口语化表达 |
| 衔接语 | 并行写的 body sections 之间加过渡 |
| 引用补充 | 检测无引用的事实声明，从 evidence registry 查找可用引用 |
| 引用删除 | 检测不支持的引用（objectId 不在 evidence 中） |
| 重复数据消除 | 同一数据点跨段重复时精简 |

**实施考虑：** coherence prompt 不能太重，否则 token 消耗大。建议分为"必做"（矛盾、重复、衔接）和"可选"（润色、引用调整），根据报告长度决定。

---

## 四、拒答阈值优化

### 10. 当前阈值太绝对

**现状：** `totalFacts < 5 || uniqueSourcePapers < 3` → 整体拒答；`facts = 0` → 单段固定占位符。

**问题：**
- Introduction / Conclusion / Discussion 本身是综合性段落，不需要专属 facts
- "GLP-1 是一类降糖药" 这种公共知识不需要引用
- 8 段中 6 段有足够证据、2 段没有 → 不应该整体拒答

**方案：**
```
全局：totalFacts < 3 → 拒答（真的什么都没有）
      totalFacts >= 3 → 继续写

单段（topic section）：facts = 0 → 占位符
单段（intro/conclusion）：facts = 0 → 允许写（综合性段落）
单段（discussion）：facts = 全部 section 的 facts 合并

prompt 规则：事实声明必须引用，分析性/总结性/公共知识不强制引用
```

---

## 五、Paper 覆盖率硬门禁

### 11. 库里的论文必须全部利用

**现状：** 39 篇论文 ingest 进库，只引用了 8 篇（47%）。大量 token 和 API 调用花在 ingest 上，最终论文被浪费。

**根因：**
- Writer Phase 1 的 search_library 只搜了少数 query，没有覆盖所有论文
- Fact extraction 只处理 outline 分配到的 evidence chunks，未分配到的论文完全被忽略
- 没有任何机制检查"哪些论文没被用到"并补救

**方案 — 三层保证：**

**层 1：Writer Phase 1 全覆盖搜索**
- Phase 1 结束后，检查 evidenceRegistry 覆盖了多少 unique papers
- 如果 coverage < 80%，自动追加搜索：对未覆盖的论文执行 `get_paper_details` + `search_library(论文标题关键词)`
- 硬门禁：coverage < 60% 时不进入 Phase 2，继续搜索

**层 2：Outline 分配全覆盖**
- `allocateEvidence` 后检查：哪些 evidence chunks 没被分配到任何 section
- 未分配的 evidence 按内容相似度分配到最相关的 section（reranker 打分）
- 或者：新建一个 "Additional Findings" section 收纳未分配的证据

**层 3：Assembly 阶段审计**
- `assembleReport` 时对比 cited papers vs all papers in library
- 未引用的论文列入报告末尾 "Papers Reviewed but Not Cited" section（透明化）
- 如果 coverage < 70%，报告头部加 warning banner

**代码实施要点：**
```typescript
// Writer Phase 1 结束后
const allPapers = new Set(allEvidence.map(e => e.paperId));
const coveredPapers = new Set([...evidenceRegistry.values()].map(e => e.paperId));
const coverage = coveredPapers.size / allPapers.size;
if (coverage < 0.6) {
  // 追加搜索未覆盖的论文
  const uncoveredPaperIds = [...allPapers].filter(id => !coveredPapers.has(id));
  // ... 对每个 uncoveredPaperId 执行 search_library
}
```

---

## 六、搜索和获取改进

### 11. PMC PDF 返回 HTML

**现状：** `pmc.ncbi.nlm.nih.gov/.../pdf/main.pdf` URL 有时返回 HTML 而非 PDF，导致 magic byte 检测失败。

**分析：** 这是 PMC 的 anti-bot / rate limit 行为。HTML 全文提取成功时不会触发 PDF fallback，这些错误来自 HTML 也提取失败的 papers。系统已优雅降级。

**可选改进：** 对 PMC URL 加 retry with delay（可能是 rate limit），或在 FetchDownload 中检测 HTML response 并 log warning 而非 error。

### 12. Europe PMC Zod 验证强化

**现状：** `authorString` 已改为 `.optional()`。

**潜在改进：** audit 其他 Europe PMC 字段是否也有 optional 遗漏（如 `pmcid`, `doi` 等在某些条目上可能 missing）。

---

## 六、可观测性

### 13. E2E 测试脚本改进

- contradiction 关键词列表扩展（加 "limitation", "trade-off", "challenge", "drawback", "versus"）
- 增加 token/cost 统计（缓存命中率）
- 增加 per-agent timing breakdown
- 增加 paper provenance 追踪（每篇论文从哪个 agent 的哪步 ingest 的）

---

## 八、长期调优：分角色独立审计

> 优先级 P3 — 在 P0-P2 修完、核心管线稳定后再做

DR 是多 agent 编排系统，整体 E2E 测试只能看到最终结果，无法定位"哪个角色做得不好"。后续应该把每个角色拆开独立审计和优化，类似今天 Writer-only 测试的思路。

### 按角色拆分调试

| 角色 | 独立测试方式 | 审计重点 |
|------|------------|---------|
| **Coordinator** | 给定问题 → 输出 sub-questions | 分解质量：覆盖度、粒度、可搜索性、是否遗漏重要维度 |
| **Researcher** | 给定 sub-question + 空库 → 输出 ingested papers + evidence | ingest 论文质量、batch_execute 利用率、step budget 消耗、证据多样性 |
| **Evaluator** | 给定已填充的库 → 输出 evaluation | 验证覆盖率准确性、gap 识别、CoVe 命中率（rephrased query 真的找到独立来源了吗） |
| **Writer** | 给定已填充的库 → 输出报告 | 引用覆盖率、section 质量、幻觉检测、表格生成 |
| **Coherence** | 给定已写完的 sections → 输出 edits | edit 质量、是否破坏引用、衔接语自然度 |

### 每个角色的独立测试脚本

- `scripts/test-coordinator-only.ts` — 固定问题，跑 Coordinator，检查 decomposition 质量
- `scripts/test-researcher-only.ts` — 固定 sub-question + 空库，跑单个 Researcher，检查 ingest 质量
- `scripts/test-evaluator-only.ts` — 用已有 DR 库，跑 Evaluator，检查 verification 准确性
- `scripts/test-writer-only.ts` — 已有 ✅
- `scripts/test-coherence-only.ts` — 用已写完的 sections，跑 Phase 4.5，检查 edit 质量

### 角色级 benchmark

每个角色建立量化指标，用多个问题跑 benchmark：

**Coordinator:**
- decomposition coverage score（sub-questions 覆盖了问题的多少维度）
- searchability score（生成的 queries 能搜到多少论文）

**Researcher:**
- papers ingested / papers available（利用搜索结果的比例）
- evidence quality（Q1/Q2 占比、citation count 分布）
- budget efficiency（tool calls / useful results）
- batch_execute usage rate

**Evaluator:**
- gap detection precision（标记的 gap 是否真的缺证据）
- CoVe hit rate（verification query 找到独立来源的比例）
- false positive rate（标记 covered 但实际不够的）

**Writer:**
- paper coverage（cited / total in library）
- citation density（citations per paragraph）
- hallucination rate（人工抽检 20 条 claim，有几条真的有引用支持）
- section quality score（人工 1-5 评分）

### 模型对比矩阵

每个角色可以用不同模型，独立测试让模型选型有数据支撑：

| 角色 | 当前模型 | 候选替换 | 评估维度 |
|------|---------|---------|---------|
| Coordinator | R1 | V3 / Flash | 分解质量 vs 成本 |
| Researcher | R1 | V3 / Flash | ingest 质量 vs 成本（最大开销，5-9 实例） |
| Evaluator | R1 | Flash / Gemini 2.5 | 验证准确性 vs 成本 |
| Writer | R1 | V3 / Claude | 写作质量 vs 成本 |

独立测试脚本 + 角色级 benchmark + 模型对比矩阵 = 系统化的 DR 质量工程。

---

## 优先级排序

| 优先级 | 编号 | 改进 | 预计工时 |
|--------|------|------|---------|
| **P0** | **11** | **Paper 覆盖率硬门禁（全部利用）** | **1.5h** |
| P0 | 4 | References 格式 + 去重 | 30min |
| P0 | 5 | 证据不足 section 限制推演 | 30min |
| P0 | 6 | 强制 Discussion 段 | 15min |
| P1 | 10 | 拒答阈值分层 | 30min |
| P1 | 1 | Evidence handoff（最大收益） | 2h |
| P1 | 8 | 跨段重复消除 | 1h |
| P1 | 9 | Coherence review 扩展 | 1h |
| P2 | 7 | 比较表格生成 | 1h |
| P2 | 2 | Crash 日志完善 | 1h |
| P2 | 3 | Token cache 统计 | 1h |
| P3 | 12 | PMC PDF retry | 30min |
| P3 | 13 | Europe PMC schema audit | 15min |
| P3 | 14 | E2E test 脚本改进 | 30min |
