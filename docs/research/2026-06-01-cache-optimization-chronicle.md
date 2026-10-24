# DR Cache 优化编年史：从"20 万 token 没缓存"到"600 token 放错了位置"

> 日期：2026-06-01（回顾整理）
> 跨度：2026-03-25 → 2026-05-30（66 天，7 轮调查）
> 成果：单次 DR 成本从 ¥7+ 降至 ¥1.2（-83%），cache hit 从 ~40% 升至 ~82%，待验证最新排列优化

## 概述

这是一条从 DR 诞生日延伸到第 66 天的优化线。每一轮修复都是"正确的"，但修完之后暴露了下一层的瓶颈。7 轮调查跨越了 7 个不同的问题层级——从认知错误到机制 bug 到数据异常到管线缺陷到消息排列，粒度从 20 万 token 细化到 600 token。

完整因果链：

```
03-25  "每次请求 20 万 token！"
  → tool result truncation → compactMessages
    → 03-26 in-place compression（正确）→ injectTodoReminder in-place（种 bug）
      → 03-30 渐进压缩破坏 cache → 弃用 → append-only + 阈值全量 compaction
        → 04-28 发现 injectTodoReminder mutation → 一行修复 → 40%→81%
          → 04-30 为什么还是 80%？→ HTML 管线巨型 chunk
            → 05-05~12 表格管线 + view 建模 + topK
              → 05-29 性能审计发现排列层断裂
                → 05-30 去 [done] + 重排 → cache-cold 25K→600 token
```

---

## 第 1 轮：认知层——"没做缓存机制"（03-25）

**Session**：`751d2bb7`，turn 48-55
**文档**：`docs/research/2026-03-25-agent-context-management.md`

### 背景

DR 框架写好一周（03-19），**从未做过真实 E2E 测试**。03-25 启动首次完整测试。Phase 1 快搜回归通过后，进入 Phase 2 DR 首测——DR 第一次跑真实查询。

### 发现过程

修了 8 个 bug（JSON schema 空对象、LanceDB Arrow 元数据、objectId/paperId 混淆、thoughtSignature...）后 DR 终于能跑。看着它跑了将近一小时：

> turn 48："哇，一次 deepresearch 能跑一小时，这说不定就是 openai 或者谷歌内部的完整版"

兴奋退去后算了一笔账（~$5/次），然后：

> turn 53："我知道问题在哪了，我们每次请求都是 20 万 token，没做缓存机制！"

这个判断的逻辑是：agent loop 每一步都发完整 history → history 越来越长 → 到第 10 步时 history 里塞满了旧 tool results → 如果没做缓存，每步都在重发全部旧内容。

### 结论与行动

调研业界方案（Claude Code、OpenAI Agents SDK、LangChain、Vercel AI SDK），产出三步路线：
1. **Phase 1**：Tool result 截断（最简，立竿见影）
2. **Phase 2**：Gemini context caching
3. **Phase 3**：Anchored summarization

当天实现了 Phase 1（`compactMessages`：按轮次截断旧 tool result 到 300 chars）+ `AgentLoopStats`（token 追踪）。

> turn 61："假设 Agent 连读了五篇，那你一截断，agent 白读了"

修正为 tool-aware 分策略压缩（read_paper 不截断，search_online/ingest 截断）。

### 这一轮的认知

**当时以为**："没做缓存机制"意味着需要主动实现某种缓存。
**后来发现**：DeepSeek 的 prefix cache 是自动的，问题不是"没做缓存"，而是"已有的自动缓存被代码破坏了"。

---

## 第 2 轮：机制层——in-place compression（03-26）

**Session**：`1f6e84fd`
**Commit**：`6bc834d` (perf(dr): in-place compression to preserve LLM prefix cache hits)

### 发现

第 1 轮的 `compactMessages` 每步重建新数组 → prefix 全变 → cache 全 miss。修法是改成 in-place mutation 让 prefix 稳定——**这个思路是对的**。

### 种下 bug

同一个 session，`injectTodoReminder` 也被写成了 in-place 模式。心智模型从 compaction 传染到了 todo reminder：

- **compaction 的 in-place**：压缩 `messages[i].content` 使其更短但位置不变 → 前面的消息没变 → cache 不受影响 ✅
- **todo reminder 的 in-place**：找到中间的旧 reminder **替换成新内容** → 从该位置开始所有后续消息的 prefix 全变 → cache 全废 ❌

注释写了 `"in-place for prefix cache stability"`，掩盖了两者的语义差异。

---

## 第 3 轮：策略层——弃用渐进压缩（03-30）

**Session**：`5345e3fc`，turn 12-13

### 发现

渐进式 tool result 截断（第 1-2 轮实现的）有更深层的问题：intensity 级别切换时全量重压缩 → 整个前缀失效。比 injectTodoReminder 还严重的 cache killer。

### 决策

讨论三个方向后确定：**append-only + 阈值一次性全量 compaction**。

- 不再逐步截断旧 tool result（任何修改都破坏 prefix cache）
- append-only 保持前缀完整 → 到阈值触发一次性 LLM summarization → 新的稳定前缀重建

> 05-09 你自己的总结："压缩历史之前试过多级压缩，但是裁剪 tool result 会破坏缓存，所以最后简化成一次全量压缩了"

### 这一轮的认知转变

**第 1 轮以为**：减少重发量（截断旧 tool result）是最高 ROI。
**第 3 轮发现**：在精确前缀匹配的世界里，**任何修改都是负 ROI**。宁可多发几千 token 的旧内容，也不要为了省这几千 token 而让后面几万 token 全部 cache miss。

---

## 第 4 轮：机制层——injectTodoReminder mutation（04-28）

**Session**：`bd2d34fd`，148 turns，15.5 小时
**Commit**：`220dce4`
**文档**：[`2026-04-28-inject-todo-reminder-cache-fix.md`](./2026-04-28-inject-todo-reminder-cache-fix.md)

### 背景

从 03-29 到 04-28，一个月过去了（期间做了搜索质量、provider、OCR 等其他工作）。cache hit 一直停在 ~40%，但没有深究——直到这天：

> turn 35："deepseek 跑一次成本还是需要 10 块...缓存命中率只有 40%"

### 发现

排查发现第 2 轮（03-26）种下的 bug：`injectTodoReminder` 在 messages 中间原地修改 todo 消息。注释写着 `"in-place for prefix cache stability"`——**意图完全正确，效果完全相反**。

每次 `manage_todo(check)` 都会更新 todo 状态 → 触发原地修改 → 从该位置开始所有后续 tokens cache miss。影响范围：coordinator、8 个 researchers、evaluator、10 个 section writers、reviewer——**全部中招**。

### 修复与验证

一行改动（`messages[i] = ...` → `messages.push(...)`）：

| 指标 | 修复前 | 修复后 |
|------|--------|--------|
| Cache hit | ~40% | **81.5%** |
| 单次 DR 成本 | ¥7 | **¥1.17** |
| 成本降幅 | — | **-83%** |

### 级联效应

这个 session 是一个 15.5 小时的级联发现过程。cache fix 暴露了 prose 提取 bug → prose 排查暴露了事件命名混淆 → 命名修正暴露了 handoff 信息丢失 → handoff 梳理暴露了 maxSteps 路径缺失 summary step。从一行 `messages[i] = ...` 出发，最终产生了涉及 12 个文件的 DR pipeline 大修。

产出教训 #50-54（prefix cache 规则、事件命名、free-text handoff、prose step、cache 优先级）。

---

## 第 5 轮：数据层——HTML 管线巨型 chunk（04-30）

**Session**：`edabe3bd`，~80 turns
**Commit**：`a13b5e6`
**文档**：[`2026-04-30-cache-hit-rate-investigation.md`](./2026-04-30-cache-hit-rate-investigation.md)

### 问题

修完 injectTodoReminder 后 cache hit 稳定在 ~80%，但 Claude Code 能到 95%+。**这 15% 的差距是架构性上限，还是存在可修复的 bug？**

### 发现过程

7 层排查，数据驱动：

```
80% cache hit（观察）
  → 为什么 Claude Code 95%+？（提问）
    → 调研 Anthropic vs DeepSeek 缓存机制差异（RESEARCH）
    → 建立数学模型（MODEL）→ 预测 Writer > Researcher（HYPOTHESIS）
      → 用户：去看实际数据（DATA）
        → Writer 74.3% < Researcher 81.4%——预测错了（SURPRISE）
          → 逐步分析：锯齿形双峰模式（PATTERN）
            → tool result 体积统计（MEASURE）
              → p95 outlier 分析 → batch_execute 148K tokens（CULPRIT）
                → 巨型 chunk 溯源 → 4.1% chunks 占 36.8% 内容（QUANTIFY）
                  → 全部来自 html_api，零来自 pdf_ocr（ISOLATE）
                    → 用户："之前不是做过过滤优化吗？"（RECALL）
                      → 过滤器存在但两层都漏了（DIAGNOSE）
```

### 根因

**两者皆有**。~80% 中约 5-8% 是架构性上限（tool result 体积），但另外 7-10% 来自 HTML 管线的 chunk 切分 bug——55 个巨型 chunk（最大 148K tokens），`convertToContentRegions` 无 `MAX_REGION_CHARS` 上限。

### 修复

统一 OCR/HTML 后处理到汇合点 `ObjectProjection.ts`，MAX=3000 chars，切分 + 过滤 + heading 检测统一。

---

## 第 6 轮：管线层——表格 + view 建模 + topK（05-05 ~ 05-12）

**Sessions**：`2cb19a11`（05-05~06）、`094282ab`（05-07）
**Commits**：`d8f3a94`、`e346e8f`、`44b1f61`（部分）
**文档**：`docs/plans/2026-05-06-fulltext-table-pipeline-design.md`、`docs/plans/2026-05-07-writer-context-bloat-analysis.md`

### 三个子问题

| 子问题 | 发现 | 修复 |
|--------|------|------|
| 为什么有 chunk 达 30K chars？ | 巨型 chunk 全是表格，没走 table 管线 | fulltext table pipeline：3 条提取路径都产出 table views（`d8f3a94`） |
| 为什么 Writer 单步吃 265K tokens？ | `batch_execute` 6 个 `search_library` × topK=10 = 60 chunks | Writer context 膨胀分析（文档化，topK 降半留到第 7 轮） |
| 为什么表格搜索结果挤占全部位置？ | `table_row` view 28:1 膨胀破坏 RRF | 删除 `table_row`/`structure_summary` views，表格=原子 chunk，续表切分（`e346e8f`） |

### 05-05 的回忆

> "完整的链条是从 DR 成本开始的：DR 单次成本 ¥7（太贵）→ 为什么？cache hit rate 只有 40% → 为什么？injectTodoReminder 修改历史消息 → 修复后 40%→81% → 还有什么吃 token？→ tool result 膨胀 148K → 为什么？→ HTML 管线没上限 → 最长的 chunk 是什么？→ 全是表格 → 为什么表格这么大？→ 没走 table 管线 → 今天的调查从这里开始"

---

## 第 7 轮：排列层——消息字段顺序 + [done] 标记（05-29 ~ 05-30）

**Session**：`b72c5481`，turn 20-26
**Commit**：`44b1f61`
**文档**：[`2026-05-30-writer-prefix-cache-reorder.md`](./2026-05-30-writer-prefix-cache-reorder.md)

### 背景

性能审计（13 个 Opus agent workflow，05-29）发现 PERF-LLM-1：Writer 跨 section O(n²) prose 重发。Trace 回填确认 section 1→10 input 从 9.4K→27.3K（2.9×）。

### 发现

`previousSectionText` 有前缀关系（section 3 ⊃ section 2），理论上跨 section 能缓存。但两个断点阻止了它：

1. **`outlineSummary` 的 `[done]` 标记每节翻转**——冗余信息（Writer 从 previousSectionText 自然知道哪些节写完了），但让 outline 变成"每节都变"
2. **`previousSectionText` 排在变量之后**——outline 一变，从那个位置开始后面全部 cache-cold

Trace 实测：每节 step_1 的 `cache_read_tokens` 恒为 8,192（只命中 system + 稳定前缀），section 10 有 27K input 但 19K 全额计费。

### 用户洞察

> turn 21："我在想既然每段都是多一段，为什么不会命中缓存"

→ 排查后发现是排列顺序问题。

> turn 23："主要是我觉得这个没必要修改，加进度，发了多少前面段那不就是多少写完了嘛"

→ 去掉 `[done]` 后 outline 变稳定。

### 修复

```
修复前: 稳定前缀 → outline(变) → task(变) → handoff(变) → previousText(递增)
                    ↑ cache 从这断了

修复后: 稳定前缀 → outline(稳定) → previousText(递增) → task(变) → handoff(变)
        ←————————————— 全部 cached ——————————————→        ↑ 只有 ~600 token cold
```

同时 topK 10→5（第 6 轮文档化的计划落地）。

### 预期效果（待 trace 验证）

Section 10 step_1 的 cache-cold 从 ~25K 降到 ~600 token。

---

## 第 8 轮：结构层——冷启动并发、共享块顺序、重复证据（10-24）

**文档**：[`2026-10-24-dr-cache-round-8.md`](./2026-10-24-dr-cache-round-8.md)

### 发现

用户看平台日用量说"缓存率一直很低"。按 trace 逐角色算，E2E 命中率是 92–94%，与 04-30 判断的结构上限一致；真正的问题是未命中单价是命中的 10 倍，12M 未命中的钱比 75M 命中还多。单步未命中前 7 名全是冷启动：第二轮 5 个 researcher 各 55K（共享的上一轮分析放在私有任务**之后**，前缀对不上；五个 agent 同一毫秒起跑，缓存还没写入），evaluator 第二轮 46K（新台账插在旧报告之前）。

### 修复

共享块前置、并行 researcher 错开 3 s 起跑、评估者消息报告在前台账在后、同一 agent 内已出现的证据块只回一行引用。顺带用这份 trace 验证了第 7 轮的写作者重排（各节第 1 步只有 1–2.5K 未命中）。

### 这一轮的认知

比率到了结构上限之后，看的是未命中的绝对量和它的单价；而"同样的内容每个 agent 各付一次"这类问题，只有逐步归因到 agent × step 才看得见，聚合比率完全掩盖它。

## 时间线总览

| 日期 | 轮次 | 层级 | 发现 | 修复 | 效果 |
|------|------|------|------|------|------|
| 03-25 | 1 | 认知 | "20 万 token 没缓存" | tool result truncation + AgentLoopStats | 有了可观测性 |
| 03-26 | 2 | 机制 | compaction 每步重建数组 | in-place compression | 种下 injectTodoReminder bug |
| 03-30 | 3 | 策略 | 渐进压缩破坏 cache | append-only + 阈值全量 | 确立正确策略 |
| 04-28 | 4 | 机制 | injectTodoReminder mutation | `messages[i]=` → `.push()` | **40%→81%，¥7→¥1.2** |
| 04-30 | 5 | 数据 | 4.1% chunk 占 36.8% 内容 | OCR/HTML 统一后处理 | 消除 148K 极端 dip |
| 05-05~12 | 6 | 管线 | 表格没走 table 管线 / view 28:1 膨胀 | table pipeline + 原子 chunk | 消除搜索结果挤占 |
| 05-29~30 | 7 | 排列 | `[done]` 标记 + 字段顺序 | 去 `[done]` + 重排 + topK 5 | 待验证（25K→600 cold） |

---

## 跨轮次观察

### 1. 每一轮的修复暴露下一层瓶颈

这不是巧合。当一个问题被修复后，它掩盖的下一层问题才有机会成为可观测的瓶颈。`injectTodoReminder`（第 4 轮）每步制造几万 token 的 cache miss，完全掩盖了巨型 chunk（第 5 轮）每步几千 token 的膨胀。chunk 膨胀修完后，表格 view 的 28:1 膨胀（第 6 轮）才从噪声中浮出来。全部修完后，消息内部 600 token 的排列问题（第 7 轮）才变得可见。

### 2. 用户洞察驱动了关键转折

| 轮次 | 用户洞察 | 影响 |
|------|---------|------|
| 1 | "每次请求 20 万 token，没做缓存机制" | 启动整条优化线 |
| 1 | "截断了 agent 白读了" | 修正为 tool-aware 分策略 |
| 3 | "裁剪 tool result 会破坏缓存，最后简化成一次全量压缩" | 确立 append-only 策略 |
| 5 | "之前不是做过过滤优化吗" | 触发系统性修复而非点修 |
| 5 | "两条线维护两份已经坑了几回了" | 将单点 bug 提升为架构问题 |
| 7 | "既然每段都是多一段，为什么不会命中缓存" | 发现排列顺序问题 |
| 7 | "`[done]` 没必要，发了多少前面段那不就是多少写完了嘛" | 消灭冗余缓存断点 |

### 3. 可观测性是一切的前提

- 第 1 轮实现了 `AgentLoopStats`（token 追踪）→ 第 4 轮才能看到 cache hit 40%
- DeepSeek API 返回 `cached_tokens` 字段 → 才能定位哪一步在破坏 cache
- `--trace` 记录 per-step token/cost → 第 5 轮才能做 per-tool 归因 → 第 7 轮才能做 per-field 归因

没有第 1 轮的可观测性基础设施，后面 6 轮都不会发生。

### 4. "意图正确但效果相反"是最隐蔽的 bug 模式

第 2 轮种下的 `injectTodoReminder` bug 注释写着 `"in-place for prefix cache stability"`。通过 code review 时每个 reviewer 都会点头认同。但意图基于的心智模型是错的（"原地更新 = 稳定" vs "精确前缀匹配 = 任何修改都是破坏"）。这个 bug 潜伏了一个月。

检测方法：**不看注释，看行为**。

### 5. 调研结论在不同约束框下可能反转

第 1 轮调研结论"Tool Result Truncation 最高 ROI"在**没有 prefix cache 的世界里**是对的。但在 DeepSeek/OpenAI 的精确前缀匹配世界里反而是负 ROI——截断修改了历史消息，后面全部 cache miss。这个认知差花了一个月（03-25 → 04-28）才建立。

这正是第一原则 #15（在约束框内评估）的验证：同一个优化方案，在"无 prefix cache"和"有精确前缀匹配 cache"两个约束框下，最优解完全相反。

### 6. 粒度递减是成熟的标志

| 轮次 | 修的粒度 | 影响量级 |
|------|---------|---------|
| 1 | 20 万 token 没缓存 | 整个管线 |
| 4 | 一行 `messages[i] =` | -83% 成本 |
| 5 | 4.1% 的 chunk | 消除极端 dip |
| 7 | 600 token 的 `[done]` 标记位置 | 跨 section 缓存共享 |

从"整个管线有问题"到"600 token 放错了位置"——粒度细了 300 倍，说明大的结构性问题已经被逐步消灭，剩下的都是精细层面的优化。

---

## 文档索引

| 轮次 | 调查文档 | 关键 commit |
|------|---------|------------|
| 1 | [`2026-03-25-agent-context-management.md`](./2026-03-25-agent-context-management.md) | `03b18e9` |
| 2-3 | [`../plans/2026-04-27-context-compaction-redesign.md`](../plans/2026-04-27-context-compaction-redesign.md) | `6bc834d`, `6698507` |
| 4 | [`2026-04-28-inject-todo-reminder-cache-fix.md`](./2026-04-28-inject-todo-reminder-cache-fix.md) | `220dce4` |
| 5 | [`2026-04-30-cache-hit-rate-investigation.md`](./2026-04-30-cache-hit-rate-investigation.md) | `a13b5e6` |
| 6 | [`../plans/2026-05-06-fulltext-table-pipeline-design.md`](../plans/2026-05-06-fulltext-table-pipeline-design.md), [`../plans/2026-05-07-writer-context-bloat-analysis.md`](../plans/2026-05-07-writer-context-bloat-analysis.md) | `d8f3a94`, `e346e8f` |
| 7 | [`2026-05-30-writer-prefix-cache-reorder.md`](./2026-05-30-writer-prefix-cache-reorder.md) | `44b1f61` |
| **本文** | **编年史总览** | — |

## 讨论 Session 索引

| 轮次 | Session ID | 日期 | 关键 turns |
|------|-----------|------|-----------|
| 1 | `751d2bb7` | 03-25 | 48-55（成本发现 → 调研 → 实现） |
| 2 | `1f6e84fd` | 03-26 | 17（compactMessages async + in-place） |
| 3 | `5345e3fc` | 03-30 | 12-13（三方案讨论 → append-only） |
| 4 | `bd2d34fd` | 04-28~29 | 36-42（发现+修复）, 55-112（两轮验证+级联改进） |
| 5 | `edabe3bd` | 04-30 | 全 session（7 层排查） |
| 6 | `2cb19a11` | 05-05~06 | 31（因果链回忆）, 67-68（table pipeline 提交） |
| 6 | `094282ab` | 05-07 | 15-19（Writer context 膨胀分析） |
| 7 | `b72c5481` | 05-29~30 | 20-26（P1-1 讨论+实施+P1-2 topK） |
