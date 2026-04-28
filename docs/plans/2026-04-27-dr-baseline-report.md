# DR (Deep Research) 质量基线报告

> 调查日期：2026-04-27。基于 4 份历史 DR 报告、4 份事件日志、86 份 trace 文件、E2E/eval 报告、质量规划文档、过往会话记录汇总。

## 1. 报告样本

共 4 份 DR 报告存档（2026-03-26 ~ 2026-03-30），覆盖 CRISPR 和 GLP-1 两个领域。

| 报告 | 语言 | 字数/字符 | 章节 | 表格 | 引用论文覆盖率 | 耗时 |
|------|------|-----------|------|------|---------------|------|
| 03-26 baseline（CRISPR，Stage 0） | EN | ~2,056 words | 1（未分段） | 0 | 未统计 | ~1h |
| 03-29 10:54（GLP-1 CV，Stage 1） | ZH | ~14K chars | 10 | 25 | 未审计 | 43 min |
| **03-30 04:47（CRISPR，Stage 4）** | EN | **4,497 words** | 10 | 0 | 8/17 = **47%** | 35 min |
| **03-30 09:07（GLP-1 T2DM，Stage 4）** | ZH | **~13K chars** | 10 | 13 | 12/21 = **57%** | 48 min |

文件位置：`data/dr-report-2026-03-26-baseline.md`、`data/dr-report-2026-03-29-10-54.md`、`data/dr-report-2026-03-30-04-47.md`、`data/dr-report-2026-03-30-09-07.md`。

### 最佳产出分析

**英文 CRISPR 报告**（03-30 04:47，4,497 words）：
- Abstract + 7 body sections + Conclusion + References
- 16 条 `[ctx-xxx]` 内联引用，覆盖 8/17 篇论文
- 学术写作质量较好，段落有证据溯源
- **问题**：Safety 段仅 1 条引用却写了 3 段推演（违反"事实声明必须可溯源"原则）

**中文 GLP-1 报告**（03-30 09:07，~13K chars）：
- 10 节 + 完整 References（12 篇，含 DOI/Journal/Quartile）
- 2 个结构化比较表格（疗效终点汇总 + 个体化治疗特征比较）
- meta-analysis 数据引用到位（HR 0.82 肾脏、HR 0.83 CV）
- References 格式达标：`Author et al. "Title." *Journal* (Q1), Year. DOI: xxx`

## 2. 质量进化轨迹（5 阶段优化）

| 阶段 | 改进内容 | 效果 |
|------|---------|------|
| Stage 0（baseline） | 无优化 | 崩溃 / 2K words 单段输出 |
| Stage 1（prompt 优化） | 角色 system prompt 重写 | 7,457 words 但在 §10.3 Limitations 截断（maxTokens 16384 上限） |
| Stage 2（事件持久化） | DR 事件保存到 trace 文件 | 可观测性提升，功能不变 |
| Stage 3（Todo 工具 + 全角色重构） | `manage_todo` 引入结构化工作流 | **最重要的单一质量杠杆**：质量可见提升，移除 todo 工具质量立即下降 |
| Stage 4（逐段串行生成） | Writer 分段独立生成 ~800 words/call | 4,497 words 达标，不再截断 |

Stage 5（模型分角色 + evidence audit）部分实施：evidence audit 已有，模型分角色未实施。

## 3. 关键质量指标 vs 目标

| 指标 | 当前值 | 目标值 | 状态 |
|------|--------|--------|------|
| 报告字数（EN） | 4,497 | ≥4,000 | ✅ 达标 |
| 报告字符（ZH） | ~13K | ≥5,000 | ✅ 达标 2.6x |
| 论文覆盖率 | 47–57% | ≥80% | ❌ 差 23–33pp |
| 比较表格 | 0（EN）/ 13（ZH） | ≥1 | ❌ EN 不达标 |
| Discussion 独立段 | 不一致 | 必须有 | ❌ |
| References 格式 | 早期仅 title+year，最新有 DOI+journal | 完整 APA | ✅ 最新版达标 |
| Token 缓存命中率 | 25% | ≥75% | ❌ 差 50pp |
| 每段 ≥3 篇不同论文引用 | 未量化 | 是 | 未验证 |
| Discussion ≥2 个跨论文矛盾 | 有矛盾关键词但未量化 | 是 | 未验证 |

## 4. 性能与成本

### DR 运行数据

| 指标 | 值 |
|------|-----|
| 端到端时间 | 35–48 min |
| 每次 tool calls | 205–355 次 |
| Total tokens | ~5.57M |
| 成本（DeepSeek R1 全角色） | ~20 RMB (~$2.8) |
| 成本目标（分角色后） | 0.3–0.5 RMB |
| 缓存命中率 | 25%（1.36M cached / 5.57M total） |
| 浪费 tokens | ~47K–90K/session |

### 各角色 token 分布（03-30 09:07 run）

- Evaluator：96 tool calls（最多），Extended CoVe 验证
- Writer：46 tool calls
- Researchers（5 并行实例）：占 60–70%+ 总 token → 最大优化空间

### DR 事件统计（03-30 09:07 run）

| 指标 | 值 |
|------|-----|
| 总事件数 | 27,553 |
| 子问题分解 | 5 个（CV、肾脏、代谢、安全性、新药组合） |
| Research Agents | 6 个并行（round 1: 3, round 2: 2 + gap fill） |
| Evidence chunks | 152 total, 58 cited (38%), 94 uncited |
| Papers cited | 12/21 = **57%** |
| Rounds | 2（evaluator 两轮都判 `sufficient: false`，到时间强制写） |

## 5. 快搜（非 DR）基线

### E2E 报告（4 题 Online，data/e2e-report.json）

| 题目 | 领域 | 时间 | Evidence | 引用 | 答案长度 |
|------|------|------|---------|------|---------|
| Multimodal LLMs | AI/ML | 90.7s | 13 | 11 | 4,220 chars |
| AlphaFold protein design | Biology | 119.6s | 12 | 11 | 3,820 chars |
| LLM safety alignment (ZH) | AI Safety | 70.3s | 17 | 11 | 1,649 chars |
| GLP-1 agonists | Medicine | 140.1s | 13 | 11 | 3,976 chars |
| **平均** | | **105.2s** | **13.8** | **11** | **3,416 chars** |

### Eval 报告（10 题 Local+Online，data/eval-report.json）

| 指标 | 平均值 |
|------|--------|
| 时间 | 121s |
| Evidence 数 | 10.7 |
| 引用数 | 9 |
| 答案长度 | 3,631 chars |

### 2026-04-27 复测（GLP-1 Online，同题对比）

| 指标 | baseline (旧) | 复测 | 变化 |
|------|-------------|------|------|
| 时间 | 140.1s | 140.4s | 持平 |
| Evidence 数 | 13 | 11 | -2 |
| 答案长度 | 4,220 chars | **7,200 chars** | **+71%** |
| 结构 | 叙述性段落 | 7-Step 机制链 + 三级证据评估 | 大幅提升 |

复测答案质量亮点：
- Step 1-7 机制链条完整（受体激活 → 抗炎 → 血管保护 → 心肌 → HFpEF vs HFrEF 表型差异 → 肾保护 → 多效性）
- 量化证据：MACE HR 0.87 (69,730 patients), CV death HR 0.88, stroke HR 0.85
- 矛盾证据标注（SEM 可能促进肾损伤 vs 保护）
- GRADE 证据等级引用

## 6. 架构洞察

### Todo 工具是隐藏竞争壁垒

移除 `manage_todo` 工具后质量可见下降，但代码完全相同。曾讨论作为商业版差异化：免费版无 todo → 质量降级但不明显；商业版有 todo → 结构化研究流程。

### Reranker 是成本架构核心

Reranker 将 LLM 输入从 O(N × full_text) 压缩到 O(topK × paragraphs)。对比 ScholarAIO 类全文阅读方案，节省约两个数量级 token。2M tokens with reranker vs 10M+ without。

### Context 管理

- Append-only 到 75% 利用率 → 一次性 LLM compaction → 保持前缀缓存友好
- 80% 硬限终止 agent
- Dynamic intensity levels 已设计未实施
- **问题发现（2026-04-27 复测）**：compaction 在 batch_execute 返回前触发，拆分了 tool_calls ↔ tool response 配对 → crash。已修复。
- **问题发现（2026-04-27）**：context window 硬编码为 131K（实际 DeepSeek R1 现路由到 v4-flash = 1M）→ budget 和 compaction 阈值过早触发。已修复（别名表 + 删除 FALLBACK 硬编码）。

### 模型分角色未实施

当前所有角色用 DeepSeek R1（deepseek-reasoner → 实际 v4-flash thinking mode）。Researcher（5–9 实例）占 60–70%+ token → 换 V3/Flash non-thinking 预期降本 80%。

## 7. 已规划但未实施的 14 项改进

来源：`docs/plans/2026-03-30-dr-next-improvements.md`

### P0（阻断质量）

| # | 改进 | 预计工时 | 状态 |
|---|------|---------|------|
| 11 | **Paper 覆盖率硬门禁**（三层：Writer 全覆盖搜索 + Outline 分配检查 + Assembly 审计） | 1.5h | 未实施 |
| 4 | References 格式 + 去重 | 30min | ✅ 最新报告已改善 |
| 5 | 证据不足 section 限制推演 | 30min | 未实施 |
| 6 | 强制 Discussion 段 | 15min | 未实施 |

### P1

| # | 改进 | 预计工时 |
|---|------|---------|
| 10 | 拒答阈值分层（全局 < 3 拒答，单段分 topic/intro/conclusion 不同规则） | 30min |
| 1 | **Evidence handoff**（Evaluator → Writer 预填证据，省 ~4min） | 2h |
| 8 | 跨段引用重复消除 | 1h |
| 9 | Coherence review 扩展（润色、衔接语、引用补充/删除） | 1h |

### P2–P3

| # | 改进 | 预计工时 |
|---|------|---------|
| 7 | 比较表格生成（检测可比数据点，注入 table scaffold） | 1h |
| 2 | Crash 日志完善（每次 tool call 后立即 flush） | 1h |
| 3 | Token cache 统计（分 cached/created，Writer 独立调用也统计） | 1h |
| 12 | PMC PDF retry（rate limit 场景） | 30min |
| 13 | Europe PMC schema audit | 15min |
| 14 | E2E test 脚本改进（contradiction 关键词扩展 + per-agent timing） | 30min |

### 长期（P3）：分角色独立审计

每个角色（Coordinator/Researcher/Evaluator/Writer/Coherence）拆开独立测试和 benchmark，配合模型对比矩阵做系统化质量工程。详见 `docs/plans/2026-03-30-dr-next-improvements.md` §八。

## 8. 2026-04-27 复测发现的新问题

### Compaction 拆分 tool_calls 配对（已修复）

**现象**：DR 在 evaluator step 6 崩溃，error: `400 Messages with role 'tool' must be a response to a preceding message with 'tool_calls'`

**根因**：`ContextCompression.ts` 的 `keepFrom = messages.length - KEEP_RECENT_MESSAGES` 可能把 "recent" 切点落在 tool response 消息上，导致对应的 assistant+toolCalls 被压缩掉。

**修复**：`keepFrom` 回退到不拆分 tool_calls/tool response 配对的位置：
```ts
while (keepFrom > 2 && messages[keepFrom]?.role === "tool") {
  keepFrom--;
}
```

### Context window 硬编码过小（已修复）

**现象**：日志显示 `peak ctx 81.1% of 131K` / `peak ctx 113% of 131K`，频繁触发 compaction 和 budget 强停。

**根因**：
1. FALLBACK 硬编码 `deepseek-reasoner: 131K`
2. OpenRouter 缓存里模型名 `deepseek-r1` ≠ API 请求名 `deepseek-reasoner` → 查不到 → 落入 FALLBACK
3. 实际 `deepseek-reasoner` 已路由到 `deepseek-v4-flash`（1M context）

**修复**：
- 删除全部 12 个 FALLBACK 硬编码，改用 bundle JSON + 别名表
- 加 `MODEL_ALIASES`：`deepseek-reasoner → deepseek-v4-flash`（1M）
- 查不到时 warn + 跳过 budget/cost 计算（不 crash）

### 复测未完成的 DR 运行（部分数据）

因 compaction bug 在 evaluator step 6（542s ≈ 9 min）崩溃。崩溃前已完成的 agent 统计：

| Agent | 时间 | Steps | Tools | Input tokens | Output tokens | Cache hit | Cost |
|-------|------|-------|-------|-------------|--------------|-----------|------|
| coordinator | 125.1s | 9 | 14 | 238.5K | 6.5K | 34% | $0.15 |
| agent-r1-5 | 200.6s | 11 | 11 | 359.0K | 5.0K | 10% | $0.21 |
| agent-r1-3 | 239.3s | 12 | 12 | 618.5K | 4.8K | 28% | $0.35 |
| agent-r1-4 | 289.2s | 19 | 22 | 622.7K | 9.0K | 23% | $0.36 |
| agent-r1-2 | 319.2s | 19 | 20 | 548.5K | 8.0K | 24% | $0.32 |
| agent-r1-1 | 348.9s | 17 | 17 | 348.5K | 6.4K | 27% | $0.21 |
| **合计（不含 evaluator/writer）** | | **87** | **96** | **2,735.7K** | **40.7K** | | **$1.60** |

对比 03-30 baseline（全流程 5.57M tokens / ~$2.8），仅 coordinator + 5 researchers 已用 2.8M tokens / $1.60。

Events 已保存：`data/dr-events-crash-2026-04-27-04-28.json`。

## 9. 总结

**强项**：
- 多 agent 架构成熟（5 阶段 pipeline）
- Todo 驱动结构化研究流程（核心质量杠杆）
- 逐段生成避免截断
- 中文报告质量好（表格、完整引用）
- 快搜答案质量显著提升（+71% 长度，结构化机制链 + 证据分级）

**主要差距**：
- 论文覆盖率偏低（47–57% vs 80% 目标）
- EN 报告无比较表格
- 证据不足段落过度推演
- 14 项改进计划待实施
- 模型分角色未实施（成本 ~$2.8 vs 目标 $0.3–0.5）

**基线数据充足性**：
4 份报告 + 4 份事件日志 + 86 份 trace 文件 + E2E/eval 报告 + 完整质量规划文档。足以作为后续迭代参照。
