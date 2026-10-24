# DR Cache 第 8 轮：trace 逐步归因，剩余 miss 的四个结构性来源

> 日期：2026-10-24
> 状态：四项修复已提交，待下一次完整 E2E 的 trace 验证
> 前七轮见 `2026-06-01-cache-optimization-chronicle.md`；本轮数据来自 `data/traces/dr-test-1792806326416.trace.json`（10-24 凌晨 BNCT E2E，364 次 LLM 调用）

## 1. 先纠正判断：命中率不低

用户看平台用量页觉得"缓存率一直很低"。当日 88.95M token 里命中 74.8M、未命中 12.1M、输出 2.1M，命中率 86%；按 trace 逐角色算，E2E 本身是 92–94%：

| 角色 | 输入 | 命中 | 未命中 | 调用 | 命中率 |
|---|---|---|---|---|---|
| researcher（13） | 17.54M | 16.17M | 1.37M | 220 | 92.2% |
| evaluator（2） | 5.92M | 5.58M | 0.34M | 45 | 94.2% |
| writer-section（10） | 3.74M | 3.42M | 0.32M | 70 | 91.5% |
| coordinator | 0.63M | 0.59M | 0.04M | 16 | 93.4% |
| reviewer | 0.56M | 0.49M | 0.07M | 8 | 87.6% |
| revision | 0.22M | 0.16M | 0.06M | 5 | 72.7% |

04-30 的判断仍然成立：append-only 的工具循环里，每条工具结果第一次进上下文必然是 miss，这是结构上限，不是 bug。问题不在比率，在**费用结构**：未命中单价是命中的 10 倍，12.1M 未命中的钱比 74.8M 命中还多。所以目标是压未命中的**绝对量**，不是再抬比率。

## 2. 未命中归因（trace 逐步）

把每一步的 `cache_creation_tokens` 归到上一步调用的工具：

| 来源 | 未命中 | 说明 |
|---|---|---|
| 工具结果（`batch_execute` 为主） | 1.04M + 0.4M | 107 步、平均 9.7K/步，`search_library` 页面 |
| 冷启动（每个 agent 第 1 步） | 0.52M | 见 §3 两个结构性问题 |
| `manage_todo` 回执与提醒 | 0.08M | 132 步、平均 580，不是问题 |

单步未命中前 7 名全是冷启动：evaluator 71K / 46K，第二轮 5 个 researcher 各 55K / 47K。

## 3. 四个结构性问题与修复

### 3.1 共享上下文放在私有任务之后（已修 `ResearchAgent.ts`）

researcher 的 user message 是 `任务（每个 agent 不同，约 200 token）+ 协调者/上一轮的共享分析`。第二轮的共享块是 `buildRoundContext`（全部上一轮发现 + 评估全文 + 缺口 + 冲突 + 台账），约 45K token，五个 agent 完全相同。前缀缓存只认公共前缀，任务在前就把共享块挡在了前缀之外：r2-1/2/3 第 1 步 56.7K 输入只命中 1.8K。**改为共享块在前、任务在后。**

### 3.2 并行 agent 同一毫秒起跑（已修 `Orchestrator.ts`）

r2-1 到 r2-5 的第 1 步时间戳相差 4 ms，缓存要等第一个请求 prefill 完才写入，五个一起到就五个都 miss。第一轮同样：r1-1/2/3 在 1.1 s 内起跑，系统提示 8.8K 都没命中，r1-4 到 r1-8 晚几十秒起跑就命中了。**并行 researcher 按序号错开 3 s 起跑**（第 1 步实测 3–15 s）。配合 3.1，第二轮五个 agent 的 55K 共享块只有第一个付全价。

### 3.3 评估者第二轮消息把新内容插在旧内容前（已修 `Evaluator.ts`）

`formatEvaluatorTask` 的顺序是问题 → 维度 → **上一轮台账（新）** → 研究报告 R1…Rn → 台账。第二轮报告是 R1…R13 追加 R14…R18，本可以命中第一轮的 40K，但台账块插在前面让它整段作废（第二轮 evaluator 第 1 步 46K 未命中）。**台账挪到报告之后。**

### 3.4 同一块证据在一个 agent 内被反复全文重发（已修 `LlmHelpers.ts` + `AgentLoop.ts` + `Tools.ts`）

写作者每节 4–13 次 `search_library`、审稿人 17 次，相邻查询大量返回同一块；每次都全文重发，每次都是该块长度的 miss。agent 已经读过的块对它没有新信息。**每个 agent loop 维护 `shownEvidence` 集合，`formatEvidenceBlocks` 对已出现过的 objectId 只输出一行"[E#] 标题 (年份), 块号 | shown above, full text unchanged"**，标签不变，可照常引用。重复率没有在 trace 里记录，下一次 E2E 可以从 `shownEvidence` 命中数直接读。

## 4. 顺带验证了第 7 轮

05-30 的写作者消息重排（`2026-05-30-writer-prefix-cache-reorder.md`，状态"待 trace 验证"）：本次 trace 里 writer-section-2 到 -10 的第 1 步只有 1.1–2.5K 未命中（第 1 节 16.6K），前面各节的正文全部命中。**已验证。**

## 5. 不做的

- 再抬 `manage_todo` 提醒的压缩：0.08M，不值。
- 对 `batch_execute` 加总量上限（04-30 开放问题 3）：页面下限 10 块是刚为引用广度加的，上限会把它抵消；重复折叠（3.4）处理的正是同一问题的另一面。
- 压缩（compaction）：本次 E2E 一次都没触发，不是因素。

## 6. 验证方法

下一次完整 E2E 后跑同一段 trace 分析（本文 §2 的脚本逻辑：按 `dr_llm_call` 的 `role/step/cache_creation_tokens`，归到上一步的 `tools`）：

- 第二轮 researcher 第 1 步未命中应从 47–55K 降到 2–3K（除第一个）
- 第一轮 researcher 第 1 步未命中应全部约 3K
- 第二轮 evaluator 第 1 步未命中应从 46K 降到约 10K 以内
- `search_library` 步的平均未命中应低于 9.7K
- 新增 trace 事件 `dr_evidence_reuse`（每次 search_library 返回里被折叠的块数 `repeated` 与省下的字符数 `charsSaved`，按 `agentId` 汇总）给出 3.4 的直接收益
