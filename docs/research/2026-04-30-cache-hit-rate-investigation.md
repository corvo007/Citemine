# DR Cache Hit Rate 排查：从 80% 到发现 Chunk 切分 Bug

> 日期：2026-04-30
> 状态：排查完成，修复计划已写入 `docs/plans/2026-04-30-pipeline-post-processing-unification.md`
> 前置依赖：[`injectTodoReminder` mutation 修复](./2026-04-28-inject-todo-reminder-cache-fix.md)（40% → 81.5%，教训 #50-54，2026-04-28/29 已实施）

## 1. 问题定义

DR pipeline 在修复 `injectTodoReminder` mutation bug（40% → ~80%）后，cache hit rate 稳定在 ~80%，无法进一步提升。同时观察到 Claude Code 等同类工具在输入更多、更不可预测的情况下能达到 95-99%。核心问题：**这 15% 的差距是架构性上限，还是存在可修复的 bug？**

排查结果：**两者皆有**。~80% 中约 5-8% 是架构性上限（产品本质决定的 tool result 体积），但另外 7-10% 来自 HTML 管线的 chunk 切分 bug——少数巨型 chunk（最大 148K tokens）将 cache hit 拉到 6-28%。

## 2. 调研发现

### 2.1 Prefix Cache 机制对比：Anthropic vs DeepSeek

| 特性 | Anthropic（Claude Code 用） | DeepSeek（DR 用） |
|------|---------------------------|------------------|
| 控制方式 | 显式 `cache_control` breakpoint，最多 4 个 | 全自动，无显式控制 |
| 缓存层级 | 分层：system → tools → CLAUDE.md → conversation | 扁平：请求边界 + 公共前缀检测 |
| 跨用户共享 | system prompt 跨用户共享 | 第三次请求才持久化公共前缀 |
| TTL | 5 min / 1 hour（可选） | 自动清理（数小时到数天） |
| 写入成本 | 有 write premium（比正常贵 25%） | 无额外费用 |
| 粒度 | Token 级 | 64-token 块 |
| 最小阈值 | Opus 4096 tokens / Sonnet 2048 | 无最小阈值 |

**设计启示**：Claude Code 能通过 4 个 breakpoint 实现分层缓存（system prompt 跨用户共享、tools 跨 session 共享），DR 在 DeepSeek 上没有这种控制能力。

**来源**：
- [Anthropic Prompt Caching Docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [DeepSeek Context Caching Guide](https://api-docs.deepseek.com/guides/kv_cache)
- [DeepSeek Pricing](https://api-docs.deepseek.com/quick_start/pricing)

### 2.2 Claude Code 的消息结构设计

Claude Code 的高 cache hit rate 不是"尽管输入多"，而是"因为输入结构特殊"：

**静态前缀巨大（~17K tokens）**：
- System prompt: ~4,000 tokens（静态，跨用户共享）
- Tool definitions: ~8,000 tokens（session 内锁定，不增删）
- CLAUDE.md + system-reminders: ~5,000 tokens（project 内不变）

**每轮新增极小（~1-3K tokens）**：用户消息 + 一个 tool result（文件读取 ~1K，grep ~500）

**关键工程技巧**：
- System prompt **冻结**——动态信息（日期、git status）放 `<system-reminder>` tag 在 user message 里，不修改 system prompt
- Tool 列表**锁定**——Plan mode 不换 tool set，加 `EnterPlanMode` tool
- MCP tools **懒加载**——未使用的 MCP tools 只发 name + 一行描述的 stub，完整 schema 通过 `ToolSearch` 在 user message 里按需加载
- `/compact` **复用前缀**——压缩后 system+tools+CLAUDE.md 不变，只替换对话部分

**Claude Code 也有 bug**：社区构建的 [cache-fix proxy](https://github.com/cnighswonger/claude-code-cache-fix) 发现 resume 时有 fingerprint 漂移 + tool 排序不确定性 + attachment block 错位三个 bug，修复后从 82.3% → 95.5%。

**来源**：
- [How Prompt Caching Actually Works in Claude Code](https://www.claudecodecamp.com/p/how-prompt-caching-actually-works-in-claude-code)
- [Claude Code Cache Fix (community proxy)](https://github.com/cnighswonger/claude-code-cache-fix)

### 2.3 多 Agent 缓存竞争

DR 有 8+ 并行 Researcher，各自独立对话历史。在 DeepSeek 服务端，这些 agent 的 KV cache 互相竞争有限的缓存空间。朴素 LRU 驱逐策略在多 agent workflow 中导致 thrashing。

[KVFlow (2025)](https://arxiv.org/abs/2507.07400) 量化了这个问题：相比单 agent，多 agent 场景下 cache miss 增加 1.83-2.19x。

**来源**：
- [KVFlow: Efficient Prefix Caching for Multi-Agent Workflows](https://arxiv.org/abs/2507.07400)
- [Don't Break the Cache (arXiv:2601.06007)](https://arxiv.org/abs/2601.06007)

### 2.4 数学模型

Cache hit rate 的本质是静态前缀与新增内容的比值：

```
hit_rate_step_k ≈ (static_prefix + Σ prior_steps) / (static_prefix + Σ all_steps)
```

| 系统 | 静态前缀 | 每步新增 | Step 1 | Step 10 | Step 50 |
|------|---------|---------|--------|---------|---------|
| Claude Code | ~17K tokens | ~2K | 89% | 95% | 98% |
| DR Researcher | ~3K tokens | ~10K | 23% | 90% | 95%+ |

**关键发现**：稳态（step 10+）两者都能达到 95%+。差距完全来自每次 tool result 注入时的 dip 深度——Claude Code 的 dip 是 90-95%，DR 的 dip 是 47-71%。

## 3. 排查过程

### 3.1 初始假设与推翻

**初始假设**：DR 各阶段 cache hit 应该差异很大——Writer 不读新论文，应该 90%+；Researcher 读大量新论文，80% 合理。

用户指示："去我的文件和 trace 和 event 看看"——不要只靠理论模型，用实际数据验证。

**实际数据（5 次最新 DR 运行，54.8M input tokens）**：

| 阶段 | 聚合量 | Cache Hit | 预测 | 符合？ |
|------|--------|-----------|------|--------|
| Coordinator | 830K | **70.2%** | — | — |
| Researcher (×36) | 25.3M | **81.4%** | ~80% | ✅ |
| Evaluator | 3.6M | **81.1%** | ~83% | ✅ |
| **Writer (×51 sections)** | **18.9M** | **74.3%** | 预测 90%+ | ❌ |
| Reviewer | 5.4M | **86.1%** | 预测 95% | 接近 |
| Revision | 886K | **85.3%** | 预测 95% | 接近 |

**Writer 74.3% 比 Researcher 81.4% 还低——预测错了。** 这个反直觉的结果推动了后续深入排查。

### 3.2 Per-Step 锯齿形模式

逐步分析揭示了 cache hit 的**双峰分布**。以 `agent-r1-1`（Researcher，20 步）为例：

```
Step 1:  0%  ← 冷启动
Step 2: 90% ← 纯推理
Step 3: 68% ← tool result (search_online, +2K new)
Step 4: 95%
Step 5: 47% ← tool result (read_paper, +8K new)
Step 6: 98%
...
Step 9: 60% ← tool result (+11K new)
Step 10: 99%
Step 14: 71% ← tool result (+15K new)
Step 15: 99%
```

**模式**：reasoning step 稳定 95-99%，tool result step 跌到 47-71%，下一步立刻恢复。聚合 ~81% 是这两个极值的加权平均。

**Coordinator 低于 Researcher 的原因**：步数太少（4-10 步），冷启动步（0% + 13%）的权重占比高达 30-50%。步数与聚合 hit rate 强相关：4 步 → 67%，10 步 → 86%。

**Writer 低于 Researcher 的原因**：
1. `previousSectionText` 累积增长：section-1 的 step 1 hit=53%，section-11 的 step 1 hit=20%（19K new）
2. 步数更少（6-10 步 vs Researcher 13-22 步），冷启动权重更大
3. `search_library` 返回量巨大：section-10 的 step 4 一次注入 **92K tokens**（hit=28%）

### 3.3 Tool Result 体积统计

用户指示："统计一下 tool result 的平均值、中位值、p95、p99、max 和 min"。

归因修正：step N 的 input delta 是 step N-1 的 tool 造成的（之前错误地归因到 step N 的 tool）。

**正确归因后的统计（5 次运行，1148 步）**：

| 类别 | n | p50 | avg | p95 | p99 | max |
|------|---|-----|-----|-----|-----|-----|
| **内容类工具** | 582 | **7,738** | 9,210 | 19,030 | 55,174 | **147,918** |
| 控制类工具 | 566 | 483 | 496 | 921 | 1,122 | 1,745 |
| 全部 | 1148 | 935 | 4,914 | 15,448 | 30,399 | 147,918 |

**51% 的步骤是内容获取，贡献了 95% 的新增 tokens。**

对比 Claude Code：`Read` ~1-2K，`Grep` ~200-500，`Bash` ~100-500，p50 ~800-1500 tokens。DR 的内容类工具 p50 是 Claude Code 的 **5-10x**。

### 3.4 P95+ Outlier 分析

用户指示："把 p95 之后的工具调用全部拉出来，看看什么查询吐出了多长的 result"。

30 个 outlier（>19K tokens）中的 top 3：

| delta | cache hit | 来源 | 工具 |
|-------|-----------|------|------|
| **147,918** | 10% | writer-section-8 | `batch_execute` |
| **138,036** | 14% | writer-section-2 | `search_library ×3 + get_...` |
| **136,386** | 6% | writer-section-3 | `search_library ×3` |

**两个主力凶手**：`batch_execute`（13/30 outlier）和 `search_library ×3+`（多个 outlier）。

`batch_execute` 最多 20 个并行调用，每个 `search_library` 返回 topK=10 chunks，每个 `read_paper` 返回 topK=50 chunks。一次 batch 可产生 200+ chunks。

### 3.5 巨型 Chunk 溯源

用户指示："看看那些巨型 chunk 是什么东西"。

DB 中 55 个 chunks > 3000 chars，分三类：

1. **参考文献列表未拆分**：15K chars / 75 条 references 串成一块。对检索完全无用
2. **整个 section 作为一个 chunk**："Materials and Methods" 30K chars、"Introduction" 20K chars
3. **少数论文贡献绝大部分问题**：3 篇论文贡献 42/55 个巨型 chunk

**关键数字：4.1% 的 chunks 持有 36.8% 的总内容。**

### 3.6 HTML 管线与 OCR 管线的关键分歧

用户指出："过滤 References section？奇怪，我们之前不是做过一轮优化吗"——触发对过滤器的排查。

**排查结果：过滤器存在（`ChunkFilter.ts`），但两层都漏了。**

**Bug 1：`isNonEvidenceSection` 没有检查 `region.caption`**

```
ObjectProjection.ts L37: isNonEvidenceSection(ftsContent)  ← 只检查 body
region.caption = "References"                               ← heading，没被检查
region.content = "- Akinc A, ..."                           ← body，不以 "References:" 开头
```

代码确认：prefix 是**过滤之后**才加的（L37 先过滤 `ftsContent`，L42-43 才构建 prefix），所以这不是 prefix 干扰问题——是 filter 根本没检查 caption。

**Bug 2：`isReferenceContent` 密度检测只有 37.5%（阈值 80%）**

75 条 Harvard/list 格式引用（`- Author et al (2019) Title. Journal`）中只有 22 条被 `REF_ENTRY_PATTERNS` 识别。原因：以 `-` 开头不匹配 `[1]` 编号格式，`Author et al (2019)` 不匹配 `Author, A. B. (2019).` APA 格式。只有带 DOI 的行被命中。

### 3.7 根因确认：HTML 管线缺失 chunk 大小限制

**所有 55 个巨型 chunk 全部来自 `html_api`，零个来自 `pdf_ocr`。**

| 管线 | 切分上限 | 切分策略 |
|------|---------|---------|
| OCR Online (`MarkdownToRegions.ts`) | **3000 chars** | 段落边界切分，有兜底 |
| OCR Local (`PostProcessor.ts`) | **2000 chars** | 句子边界切分 |
| **HTML API (`convertToContentRegions`)** | **无上限** | 仅在 >4000 且 >1 段落时切分 |

`convertToContentRegions` 第 113-114 行：
```ts
if (paragraphs.length <= 1 || section.text.length <= 4000) {
    // 整个 section 作为一个 region，不切分
}
```

`||` 连接意味着：只要 section 内没有 `\n\n` 段落分隔（HTML 提取的 section 经常用 `\n` 不用 `\n\n`），**任意大小的 section 都原样存储**。

### 3.8 管线全面审计

用户指出："OCR 和 HTML 两条线的后处理不一样已经坑了我几回了，这次能不能统一？别维护两处了"——触发全面审计。

**6 处维护两份/三份的逻辑**：

| 领域 | OCR Online | OCR Local | HTML API | 一致？ |
|------|-----------|-----------|----------|--------|
| Chunk 上限 | 3000 | 2000 | 4000（无兜底） | ❌ 三个不同数字 |
| 切分策略 | `\n\n` 段落 | 句子边界 | `\n\n` 但需 >1 段且 >4000 | ❌ 三套逻辑 |
| Boilerplate 过滤 | regex + 短文本 | regex + 水印检测 | Playwright 有，Defuddle **零过滤** | ❌ |
| Heading 检测 | `#`-`######` 全 6 级 | 字体启发式 | Defuddle 只认 `##`/`###` | ❌ `#` 级丢失 |
| Page number | 0-indexed 真实页码 | 0-indexed 真实页码 | **1-indexed 合成计数器** | ❌ 语义不可比 |
| 表格结构 | Markdown → `table_row` | ONNX → `table_row` | 只有 caption | ❌ 无行级检索 |

## 4. 设计方案

### 4.1 核心架构变更

将切分、过滤、噪声检测从各上游管线**移到汇合点 `ObjectProjection.ts`**：

```
OCR → MarkdownToRegions (不切分) → ContentRegion[] ─┐
                                                      ├→ splitOversizedRegions()
HTML → convertToContentRegions (不切分) → ContentRegion[] ─┘
                                                      ├→ filterNoise()
                                                      ├→ generateViews() (含 caption 检查)
                                                      └→ ProjectedObject[] → DB
```

### 4.2 五项修复

1. **统一 chunk 切分**：`splitOversizedRegions()` in ObjectProjection.ts，MAX=3000，`\n\n` 优先 + `\n` fallback
2. **非证据过滤增强**：caption 也检查 `isNonEvidenceSection` + `NON_EVIDENCE_RE` 尾随 colon 改为 optional + 补 Harvard ref pattern
3. **短文本噪声过滤**：移到 ObjectProjection（`< 20 non-whitespace chars`）
4. **Defuddle `#` heading**：`^#{2,3}` → `^#{1,3}`
5. **Page number 语义**：HTML 管线 0-indexed + `fulltextSource` 透传到 retrieval result + LLM 输出中 suppress HTML 的 `p.X`

详细实施计划见 `docs/plans/2026-04-30-pipeline-post-processing-unification.md`。

### 4.3 预期效果

| 指标 | 修复前 | 修复后（预期） |
|------|--------|--------------|
| >3K chars 的 chunks | 55 (4.1%) | ~0 |
| 这些 chunks 占总内容 | 36.8% | ~0 |
| search_library 最大 result | 148K tokens | ~30K tokens（10 chunks × ~3K chars） |
| Writer cache hit | 74.3% | ~80%+（消除 6-28% 的极端 dip） |
| 整体 cache hit | 79.3% | ~82-85%（消除长尾） |

注意：整体 cache hit 不会跳到 95%——那是架构性上限（tool result 体积 vs Claude Code 的 5-10x 差距），不是 bug。但消除巨型 chunk 可以把长尾异常值（148K → 30K）控制在合理范围内。

**后续调查**：2026-05-29 性能审计发现 Writer 阶段还有排列层面的缓存断裂（`[done]` 标记 + previousSectionText 排序），详见 [`2026-05-30-writer-prefix-cache-reorder.md`](./2026-05-30-writer-prefix-cache-reorder.md)。

## 5. 开放问题

1. **OCR Local 的 2000 chars 上限是否也应统一到 3000？** 当前 OCR Local 在 `PostProcessor.ts` 做句子级切分（MAX=2000），ObjectProjection 会再做一次段落级切分（MAX=3000）。两层切分不冲突（ObjectProjection 只切 >3000 的），但 OCR Local 的 2000 限制比 ObjectProjection 更紧。保留还是统一，取决于是否需要 OCR 特有的句子级切分。
2. **现有 55 个巨型 chunk 需要 reindex 才能修复。** 无需 migration——`reindex` 命令会重新创建所有 chunks。
3. **batch_execute 是否需要总 result size cap？** 即使每个 chunk 限制在 3K chars，20 个 `search_library` × 10 chunks × 3K = 600K chars (~150K tokens) 仍然可能出现。是否需要在 batch_execute 层面加总 result size 限制？
4. **HTML 表格结构缺失**是独立问题——HTML API 返回的表格作为 section text 嵌入，没有 pipe-table 格式，无法生成 `table_row` 视图。这需要 HTML 提取器层面的改进，不在本次修复范围。

## 6. 排查方法论回顾

本次排查的推理链条：

```
80% cache hit（观察）
  → 为什么 Claude Code 95%+？（提问）
    → 调研 Anthropic vs DeepSeek 缓存机制差异（RESEARCH）
    → 建立数学模型：hit ≈ static_prefix / total（MODEL）
    → 预测各阶段应有不同 cache hit（HYPOTHESIS）
      → 用户：去看实际数据（DATA）
        → Writer 74.3% < Researcher 81.4%——预测错了（SURPRISE）
          → 逐步分析：锯齿形双峰模式（PATTERN）
            → tool result 体积统计（MEASURE）
              → p95 outlier 分析（OUTLIER）
                → batch_execute + search_library 产出 92-148K tokens（CULPRIT）
                  → 巨型 chunk 溯源（ROOT CAUSE SEARCH）
                    → 4.1% chunks 占 36.8% 内容（QUANTIFY）
                    → 全部来自 html_api，零来自 pdf_ocr（ISOLATE）
                      → 用户：之前不是做过过滤优化吗？（RECALL）
                        → 过滤器存在但两层都漏了（DIAGNOSE）
                          → Bug 1: caption 未检查
                          → Bug 2: Harvard ref pattern 未覆盖
                        → HTML 管线无 MAX_REGION_CHARS（ROOT CAUSE）
                          → 用户：两条线维护两份已经坑了几回了（PATTERN RECOGNITION）
                            → 全面审计：6 处分歧（AUDIT）
                              → 统一到汇合点（SOLUTION）
```

**关键教训**：
- **数据先行**：理论模型预测 Writer > Researcher，数据说不是——如果不看数据，永远不会发现 chunk 大小问题
- **逐层下钻**：80% → per-phase → per-step → per-tool → per-chunk → per-pipeline，每层都有新发现
- **用户的模式识别**："两条线维护两份已经坑了几回了"——将单点 bug 提升为架构问题，触发了系统性修复而非点修

## 7. 信息来源

**论文：**
- [Don't Break the Cache: An Evaluation of Prompt Caching for Long-Horizon Agentic Tasks (arXiv:2601.06007)](https://arxiv.org/abs/2601.06007)
- [KVFlow: Efficient Prefix Caching for Accelerating LLM-Based Multi-Agent Workflows (arXiv:2507.07400)](https://arxiv.org/abs/2507.07400)

**技术文档：**
- [Anthropic Prompt Caching Docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [DeepSeek Context Caching Guide](https://api-docs.deepseek.com/guides/kv_cache)
- [DeepSeek Pricing](https://api-docs.deepseek.com/quick_start/pricing)

**竞品/产品分析：**
- [How Prompt Caching Actually Works in Claude Code](https://www.claudecodecamp.com/p/how-prompt-caching-actually-works-in-claude-code)
- [Claude Code Cache Fix (community proxy)](https://github.com/cnighswonger/claude-code-cache-fix)

**代码库（本项目）：**
- `src/Lib/ObjectProjection.ts` — 管线汇合点，过滤 + 投影
- `src/Lib/ChunkFilter.ts` — 非证据检测（heading / reference / boilerplate）
- `src/Providers/OCR/MarkdownToRegions.ts` — OCR 管线后处理（有 MAX_REGION_CHARS=3000）
- `src/Providers/FullText/types.ts` — HTML 管线后处理（无上限，根因所在）
- `src/Providers/FullText/HtmlContentExtractor.ts` — Defuddle 路径（heading 检测 bug）
- `src/Services/Query/LocalRetrieval.ts` — 检索时过滤（第二道防线）
- `data/traces/dr-test-*.trace.json` — per-step cache hit 数据源
- `data/dr-events-*.json` — per-agent cache hit 聚合数据

**实测数据：**
- 5 次最新 DR 运行，54.8M input tokens，1148 步，1339 chunks
- 数据提取脚本均为 ad-hoc Python（会话内执行，未持久化）
