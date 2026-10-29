# DR Writer 分析：Context 膨胀 + Chunk 异常 + Tool Call 格式问题

> 日期：2026-05-07
> 状态：写作上下文膨胀优化已由后续实现覆盖，已结案（2026-10-29 核对）；下文保留历史分析
> 来源：DR E2E trace `dr-test-1778134181342`（CRISPR 查询，77 min）+ 当前运行 `dr-test-1778154413273`（纳米药物递送，进行中）

2026-10-29 核对后结案：`9b14b89` 已实现同一 agent 重复证据块只返回一行引用；当前 `AgentLoop.ts` 每次 agent loop 启动时重置 `shownEvidence`，`Tools.ts` 将其传给 `formatEvidenceBlocks`，同时保留结构化 evidence registry。Agent loop 已接入 turn-based compaction 与上下文预算控制；写作者前缀重排已获 trace 验证（`docs/research/2026-10-24-dr-cache-round-8.md` §4）。因此本文按后续实现已覆盖归档，§4–5 的 topK 降级、摘要模式等旧备选方案不再单独推进。重复折叠的完整运行收益仍沿 W-18 观察；§7–8 的历史问题各自状态不由本次结案变更。

## 1. 问题

Writer section agents 的 context 膨胀严重，最大单 step input 达 265K tokens（section-5），主因是 `batch_execute` 内多路 `search_library` 返回大量完整段落原文。

## 2. 数据

### 2.1 最严重的 Writer Sections

| Section | Max Input | 最大单次跳跃 | 触发工具 | 跳跃来源 |
|---------|----------|------------|---------|---------|
| section-5 | 265K | +183K (step 3→4) | batch_execute | 多路 search_library |
| section-3 | 210K | +180K (step 1→2) | batch_execute | 多路 search_library |
| section-9 | 158K | +126K (step 1→2) | batch_execute | 多路 search_library |
| section-6 | 188K | +89K (step 1→2) | batch_execute | 多路 search_library |

### 2.2 Researcher 对比（正常范围）

| Agent | Max Input | 最大单次跳跃 |
|-------|----------|------------|
| agent-r1-6 | 100K | +44K (step 10→11) |
| agent-r1-3 | 90K | +42K (step 11→12) |

### 2.3 Token 组成拆解（以 section-5 step 4 的 +183K 为例）

Writer step 3 发了 batch_execute 含 3 个 search_library（topK=15/12/12 = 最多 39 chunks），step 4 又发 3 个（topK=10/8/8 = 26 chunks）。

每个 evidence chunk 包含：
- metadata header：~50 tokens（`[E1] Author et al. (2024). "Title". Journal (Q1), IF=12.3`）
- **chunk 正文：500-3000 tokens**（全文段落原文，这是大头）
- source info：~30 tokens（`paperId: xxx | objectId: ctx-xxx | chunk 45 | score=0.89`）

**183K ÷ ~2800 tokens/chunk ≈ 65 chunks**，和 topK 总和吻合。

### 2.4 Cache Hit 影响

整体 cache hit 87.8%。Writer 各 section 在 87-91% 之间。

cache miss 主要出现在两个场景：
- **每个 agent 的 step 1**：0% cache（符合预期，首次请求）
- **大 batch_execute 之后的下一步**：10-25% cache（大 tool result 改变了前缀结构，但后续 step 又恢复到 100%）

大 tool result 对 cache 的影响是**一次性的**——只有紧接的下一步 cache 低，之后前缀稳定后 cache 恢复。所以 cache 不是主要优化动机。

### 2.5 成本影响

Writer total input: 9.3M tokens（占全部 16.1M 的 58%）。如果大 tool result 能减半（从 ~180K 降到 ~90K），writer total 约降到 6M，整体降 20%。

## 3. 根因

Writer 的 search-as-you-write 设计要求 writer 自己搜索 evidence 并引用原文。每个 section 发 2-3 轮 batch_execute，每轮含 3-5 个 search_library（topK=8-15），返回完整段落原文。这些 result 全部 append 到 context，累积后不可回收。

关键矛盾：**Writer 需要原文以精准引用，但大多数 chunk 最终不被引用**。

## 4. 优化方向（按实施难度排序）

### 4.1 降低 Writer 的 search_library topK（最简单）

Writer prompt 中建议 topK=5 而非 10-15。每轮 batch_execute 从 ~39 chunks 降到 ~15 chunks，tool result 从 ~110K 降到 ~42K。

**代价**：可能漏掉相关 evidence。但 writer 已有 evaluator 筛选过的 evidence handoff，search_library 主要是补充细节。
**实施**：修改 Writer prompt 中的 topK 建议值。

### 4.2 search_library 返回摘要模式（中等）

新增 `summary: true` 参数：返回 metadata + 前 200 字截断 + score，不返回完整段落。Writer 先用摘要模式定位相关 chunk，再用 `read_paper` 读取需要的完整段落。

**代价**：多一轮 tool call（先搜摘要再读原文），但总 token 大幅下降。
**实施**：`search_library` 工具加 `summary` 参数，`formatEvidenceBlocks` 加截断逻辑。

### 4.3 Writer 阶段 compaction 更激进（中等）

当 context > 100K tokens 时触发 LLM compaction，压缩早期 tool result 为摘要。

**代价**：compaction 本身消耗 tokens + 延迟；可能丢失引用精度。
**实施**：`runAgentLoop` 的 compaction 阈值从当前 `contextWindow * 0.7` 降低为 writer 专用阈值。

### 4.4 batch_execute 结果预算（复杂）

给 batch_execute 设置总 result token 预算（如 50K tokens）。超出时按 score 降序截断低分 chunks 的正文，只保留 metadata。

**代价**：需要估算 token 数（字符数 / 3.5 近似）。
**实施**：`executeBatchTool` 内加 result 预算检查。

## 5. 建议实施顺序

1. **4.1**（5 分钟）：Writer prompt topK 建议值降到 5，立刻见效
2. **4.2**（2 小时）：search_library 摘要模式，搜索→阅读两步走
3. **4.4**（1 小时）：batch_execute result 预算兜底

4.3（compaction）暂不做——当前 compaction 机制是全局的，writer 专用阈值需要更多设计。且 4.1 + 4.2 已能将 writer context 控制在 100K 以内。

## 6. 附录：完整 step-by-step 数据

### Writer-section-5（265K max）

```
step  1:   18713 in (+18713) | manage_todo | cache=22%
step  2:   18995 in (+  282) | manage_todo | cache=98%
step  3:   19389 in (+  394) | batch_execute | cache=98%
step  4:  203026 in (+183637) | batch_execute ← 大跳跃 | cache=10%
step  5:  263767 in (+60741) | manage_todo | cache=77%
step  6:  263959 in (+  192) | manage_todo | cache=100%
step  7-11: ~264-265K, +200/step | manage_todo | cache=100%
```

### Writer-section-3（210K max）

```
step  1:   11549 in (+11549) | batch_execute | cache=35%
step  2:  192198 in (+180649) | manage_todo ← 大跳跃 | cache=6%
step  3:  192381 in (+  183) | manage_todo | cache=100%
step  4:  192660 in (+  279) | batch_execute | cache=100%
step  5:  198813 in (+ 6153) | batch_execute | cache=97%
step  6-9: ~210K, +140-190/step | manage_todo | cache=95-100%
```

## 7. Chunk 尺寸异常分析

> 数据来源：`data/app.db` retrieval_views 表，36,166 个 chunks

### 7.1 整体分布

| 指标 | 字符数 | ≈ Tokens |
|------|--------|----------|
| Count | 36,166 | — |
| Median | 485 | ~139 |
| Mean | 1,013 | ~289 |
| P95 | 2,996 | ~856 |
| P99 | 3,671 | ~1,049 |
| Max | 155,452 | ~44,415 |

60% 的 chunk 在 500 字以下。大部分很小。

### 7.2 异常大 chunk（>10K chars）— 54 个

| 问题类型 | 数量 | 日期 | 当前管线还会产生？ |
|---------|------|------|----------------|
| 整篇 References 未过滤 | ~8 | 全 04-30 | ❌ 已修复 |
| 整个大 section 未拆分 | ~30 | 全 04-30 | ❌ 已修复 |
| **巨型表格 lexical_text** | ~11 | **05-07 仍在产生** | ✅ 需修复 |
| pdf_ocr 大表格 | 3 | 混合 | 正常范围的大表 |

**唯一需要修的活问题**：HTML 提取的 table/lexical_text view 展开后无长度上限，最大 102K chars。应在 `ObjectProjection.ts` 的 `generateTableViews()` 中加 chunk 最大长度兜底（如 5K chars 拆分）。

### 7.3 异常小 chunk（<=20 chars）— 71 个

| 类型 | 数量 | 内容 | 原因 | 需修复？ |
|------|------|------|------|---------|
| `image/keywords` = "OCR图片" | 10 | 中文占位符 | 04-30 旧 OCR provider 的 fallback | ❌ 历史遗留，native addon 不产生 |
| `table/caption_text` = 单词 | 61 | "Liver"/"Tables"/"Results" 等 | HTML 表格 caption 误提取 section heading | 低优先级，不影响检索 |

小 chunk 不影响检索质量（embedding 相似度低不会被召回），但浪费向量空间。后续可加 `content.length < 50` 的过滤。

### 7.4 建议

1. **table/lexical_text 长度兜底**（P1）：`generateTableViews()` 对 >5K chars 的 lexical_text 做二次拆分
2. **存量清洗**：References 巨型 chunk + OCR图片 占位符可在存量清洗时处理（参见 `docs/plans/2026-05-06-chunk-cleanup-design.md`）
3. **小 chunk 过滤**：ingestion 阶段 `content.length < 50` 的 view 不入 embedding

## 8. MiMo 模型 Tool Call 格式问题

> 数据来源：当前运行 `dr-test-1778154413273`（纳米药物递送查询，MiMo v2.5 Pro）

### 8.1 反复出现的 4 种格式错误

| 错误模式 | 出现次数 | 影响 | 自动恢复？ |
|---------|---------|------|----------|
| `manage_todo(plan)` 用 `todos` 而非 `items` key | 3+ 次（section-3/4/5） | 浪费 1 step | ✅ 下一步自动修正 |
| `manage_todo(check)` 传 `items[]` 而非单个 `itemId` | 1 次（section-6） | 浪费 1 step | ✅ |
| `manage_todo` 嵌套进 `batch_execute` | 1 次（section-6） | 浪费 1 step | ✅ |
| `batch_execute` calls 缺少 `arguments` 字段 | 1 次（section-5） | 浪费 1 step | ✅ |

### 8.2 影响

每次格式错误浪费 1 个 agent step（~5-15s + ~1K output tokens）。11 个 writer section 平均每个浪费 0.5 step ≈ 5.5 个额外 step ≈ ~$0.05 额外成本。**成本影响可忽略，但延迟累积约 1 分钟**。

### 8.3 修复方向

1. **`sanitizeLlmArgs` 自动修正**（最简单）：在 `Lib/LlmHelpers.ts` 的 `sanitizeLlmArgs` 中将 `todos` key 自动 rename 为 `items`
2. **Tool description 加强**：`manage_todo` 的 description 中显式标注 "Use 'items' (NOT 'todos') for plan action" 和 "check requires single 'itemId', NOT 'items' array"
3. **`batch_execute` 黑名单**：已有 `Cannot nest manage_todo inside batch_execute` 检查，正常工作

### 8.4 Section-3 prose 丢失问题

Section-3（EPR→主动转运）完成后仅产出 **39 chars**，触发 `no prose found in messages, using lastResponse fallback` 警告。这是教训 #53 的表现——MiMo 在 tool-calling step 的 content 输出不可预测。需要检查 Writer 是否有显式 prose step（`preSummaryPrompt`）确保正文输出。
