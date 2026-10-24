# Writer Prompt 排列优化：消除跨 Section 缓存断裂

> 日期：2026-05-29 ~ 2026-05-30
> Session：`b72c5481`（turn 20-26）
> Commit：`44b1f61` (perf: Writer prompt reorder for cross-section prefix cache + topK 10→5)
> 状态：已实施，10-24 BNCT E2E trace 验证通过（writer-section-2…10 第 1 步未命中 1.1–2.5K，见 `2026-10-24-dr-cache-round-8.md` §4）
> 前置：[性能审计报告](./2026-05-29-performance-audit.md) PERF-LLM-1
> 系列：[cache 优化链](#7-在-cache-优化链中的位置)第 7 轮（03-25 → 05-30，跨 66 天）

## 1. 问题定义

性能审计（13 个 Opus agent workflow，05-29）发现 DR Writer 阶段的 P1-1：**每写一个 section 都把前序所有 section 全文重发，10 section 上 O(n²) prompt 膨胀**。

05-31 trace 回填确认（`data/traces/dr-test-1778581682941`，MiMo DR run）：

| Section | step_1 input tokens | 增量 |
|---------|-------------------|------|
| 1 | 9,381 | — |
| 2 | 10,005 | +624 |
| 3 | 11,929 | +1,924 |
| 5 | 15,468 | — |
| 7 | 20,972 | — |
| 10 | **27,254** | **2.9× section 1** |

Writer 整阶段：**6.27M input tokens / 80% cache hit / 单次 DR ≈ $6.61**。

问题不在于 `previousSectionText` 本身——它确实有前缀关系（section 3 的前序正文 = section 2 的前序正文 + section 2 新增文）。**问题在于排列顺序让这个前缀关系被浪费了。**

## 2. 根因：两个缓存断点

### 2.1 断点一：`outlineSummary` 的 `[done]` 标记每节翻转

```ts
// Writer.ts:281-286（修复前）
const outlineSummary = outline.sections
    .map((s, i) => {
      const done = previousSections.some((p) => p.title === s.title);
      return `${done ? "[done]" : "[ ]"} ${i + 1}. ${s.title} — ${s.direction}`;
    })
    .join("\n");
```

每写完一节，outline 里多一个 `[done]`：
- Section 2 时：`[done] 1. Intro  [ ] 2. Methods  [ ] 3. Results...`
- Section 3 时：`[done] 1. Intro  [done] 2. Methods  [ ] 3. Results...`

outline 排在 `previousSectionText` 前面。它一变 → 从这个位置开始后面全部 cache-cold → 哪怕 previousSectionText 有前缀关系也白搭。

而且 `[done]` 是**冗余信息**——Writer 看到 `# Previously Written Sections` 里有 section 1-4 的全文，自然知道这四节写完了。

### 2.2 断点二：`previousSectionText` 排在变量之后

修复前的 prompt token 流：

```
[system ~6K]                              ← 稳定，缓存 ✅
[question + context + reminder ~2K]       ← 稳定，缓存 ✅
─── line 306: "prefix cache diverges" ───
[outline: ☑s1 ☐s2 ☐s3...]               ← 每节变（done 标记）❌ cache 断
[task: "Write Section 2"]                 ← 每节变 ❌
[handoff: s1 的笔记]                      ← 每节变 ❌
[previousText: s1 全文]                   ← 前缀关系存在但已在断点之后 ❌
```

Prefix cache 从第一个 token 往后精确匹配。outline 一变，后面全部失效——即使 `previousSectionText` 有前缀关系（section 3 ⊃ section 2 的这一段），也被前面的变量截断了。

Trace 实测：**每节 step_1 的 `cache_read_tokens` 恒为 8,192**（只命中 system + 稳定前缀），section 10 有 27K input 但 19K 全额计费（70% cache miss）。

## 3. 讨论过程

### 3.1 用户洞察：前缀关系应该能缓存（turn 21）

> "我在想既然每段都是多一段，为什么不会命中缓存"

直觉完全正确——`previousSectionText` 确实是单调递增的前缀关系。排查后发现是排列顺序阻止了它。

### 3.2 用户洞察：`[done]` 标记冗余（turn 23）

> "主要是我觉得这个没必要修改，加进度，发了多少前面段那不就是多少写完了嘛"

去掉 `[done]` 后 outline 从"每节变"降级为"全程稳定"，消灭了第一个断点。

### 3.3 排列重设计（turn 22-23）

讨论了两种方案：
- **方案 A：砍掉全文，只留 handoff note**（报告建议）——O(n²) → O(n)，但损失了跨节术语一致性/风格连贯性
- **方案 B：保留全文但重排顺序**（用户倾向）——O(n²) token 总量不变，但大部分变成缓存价（全价的 10%）

选择了方案 B。关键洞察：**缓存命中后，"发不发全文"不再是成本问题，而是质量问题。** 全文帮助 Writer 保持术语一致和论证连贯，缓存让它几乎免费。

## 4. 修复

### 4.1 去掉 `[done]` 标记

```ts
// 修复后（44b1f61）— Writer.ts:281
const outlineSummary = outline.sections
    .map((s, i) => `${i + 1}. ${s.title} — ${s.direction}`)
    .join("\n");
```

### 4.2 重排 prompt 字段顺序

```
修复前: 稳定前缀 → outline(变) → task(变) → handoff(变) → previousText(递增)
                    ↑ cache 从这断了，后面全额计费

修复后: 稳定前缀 → outline(稳定) → previousText(递增) → task(变) → handoff(变)
        ←————————————— 全部 cached ——————————————→        ↑ 只有这 ~600 token cold
```

修复后 token 流：

```
section 3 的 prompt:
  [system ~6K]                              ← 缓存 ✅
  [question + context + reminder ~2K]       ← 缓存 ✅
  [outline ~500 tokens]                     ← 现在稳定了，缓存 ✅
  [previousText: s1全文 + s2全文]           ← 缓存 ✅ ← 和 section 2 共享！
  ─── cache 边界 ───
  [task: "Write Section 3" ~100 tokens]     ← 全价（小）
  [handoff: s2 的笔记 ~500 tokens]          ← 全价（小）
```

### 4.3 同时修复 P1-2：topK 10 → 5

`Types/DeepResearch.ts:89` 默认值从 10 改为 5。`batch_execute` 允许单步最多 20 个 `search_library`，每个 topK=10 → 单步 200 段全文灌进 context。降到 5 后同样 3-5 路并行变成 15-25 个 chunk/步——直接砍半。

## 5. 预期效果

| 指标 | 修复前 | 修复后（预期） |
|------|--------|--------------|
| Section 10 step_1 cache-cold | ~25K tokens | **~600 tokens**（仅 task + handoff） |
| Section 10 step_1 cached | ~2K tokens | **~26K tokens** |
| 每路 search_library 返回 | topK=10, ~10 chunks | topK=5, ~5 chunks |
| Writer 阶段总 input | 6.27M tokens | 待 trace 验证（预期 -40~60%） |

**验证方法**：下次 DR 跑 `--trace`，检查各 section `step_1` 的 `cache_read_tokens` 是否从 8,192 跳到 ~26K。

## 6. 同 Session 附带修复

05-29~05-30 session `b72c5481` 从性能审计报告出发，讨论并修复了多个问题：

| Turn | 修复 | 文件 |
|------|------|------|
| 24 | **P1-1**: outline 去 `[done]` + previousText 前移 | Writer.ts |
| 26 | **P1-2**: topK 10→5 | DeepResearch.ts |
| 28 | **P2-2**: `searchLibraryCache` 从模块全局迁移到 per-run `ToolContext` | AgentLoop.ts, Orchestrator.ts, Tools.ts |
| 29 | **P2-4**: ingest 后 N+1 查询改用已有 `batchGetPaperMetadata` | Papers.ts |
| 33 | **P2-6**: `BoundedQueue.pushBatch` 整批 push 完再唤醒一次（解决 embed 欠批） | BoundedQueue.ts |

## 7. 在 Cache 优化链中的位置

这是从 03-25 开始的 cache 优化线的**第 7 轮**，也是目前粒度最细的一轮：

| 轮次 | 日期 | 问题层级 | 修的是什么 |
|------|------|---------|-----------|
| 1 | 03-25 | 认知层 | "每次请求 20 万 token，没做缓存机制" |
| 2 | 03-26 | 机制层 | compaction 改 in-place（正确但 bug 传染） |
| 3 | 03-30 | 策略层 | 渐进压缩 → append-only + 阈值全量 |
| 4 | 04-28 | 机制层 | [`injectTodoReminder` mutation](./2026-04-28-inject-todo-reminder-cache-fix.md)（40%→81%） |
| 5 | 04-30 | 数据层 | [HTML 管线巨型 chunk](./2026-04-30-cache-hit-rate-investigation.md)（4.1% 占 36.8%） |
| 6 | 05-05~12 | 管线层 | table pipeline + view 建模 + topK |
| **7** | **05-29~30** | **排列层** | **消息字段顺序 + [done] 标记翻转** |

从"20 万 token 没缓存"到"这 600 token 的 `[done]` 标记放在了错误的位置"——**粒度细了 300 倍**。

每一轮的修复都是"正确的"，但修完之后暴露下一层的瓶颈。前 6 轮修完后，04-28 的 `injectTodoReminder` 级别的 cache 杀手已经不存在了；04-30 的巨型 chunk 也被切分了；05-07 的 topK 也降了——剩下的就是**消息内部字段排列**这种精细到 600 token 粒度的优化。

## 8. 信息来源

**代码**：
- 修复前：`git show 44b1f61~1:src/Services/Query/DeepResearch/Writer.ts` L281-318
- 修复后：`src/Services/Query/DeepResearch/Writer.ts` L281-318

**讨论**：
- Session `b72c5481`（2026-05-29 → 2026-06-01），turn 20-26（P1-1/P1-2 讨论与实施）

**文档**：
- [性能审计报告](./2026-05-29-performance-audit.md) — P1-1 发现 + trace 回填
- [Writer Context 膨胀分析](../plans/2026-05-07-writer-context-bloat-analysis.md) — P1-2 的已追踪计划
- [`injectTodoReminder` 修复](./2026-04-28-inject-todo-reminder-cache-fix.md) — cache 优化链第 4 轮
- [Cache Hit Rate 排查](./2026-04-30-cache-hit-rate-investigation.md) — cache 优化链第 5 轮

**技术参考**：
- [Don't Break the Cache (arXiv:2601.06007)](https://arxiv.org/abs/2601.06007) — prefix cache 优化论文
- Trace: `data/traces/dr-test-1778581682941.trace.json`（2026-05-12 MiMo DR run，10 section）
