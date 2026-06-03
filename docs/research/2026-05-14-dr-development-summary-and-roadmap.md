# DR 发展简述与后续改进方向

> 日期：2026-05-14
> 基于：16 份报告逐份评估 + 38 commits 代码追溯 + 14 份 events trace 分析 + 10+ sessions 讨论记录交叉验证
> 详细数据见：`2026-05-14-dr-report-quality-comprehensive-evaluation.md` + `2026-05-14-dr-per-report-deep-analysis.md`

---

## 一、发展简述

### 1.1 六个阶段，三次质变，两次回退

DR 管线在 48 天内（03-26 → 05-12）经历了 38 次代码变更、16 次成功运行、9 次崩溃，产出从截断的 2K 词单段文本进化到 23K 词 84 篇引用的完整综述，再回归到 27 篇引用。

**三次质变**：
1. **Stage 1-4 一次性实施**（03-29, `3e30af2`→`917e362`）：Todo 工具 + Prompt 重写 + 逐段生成。报告从截断变完整，首次出现表格和结构化引用。Trace 证据：03-29 运行触发了 Round 2（13 agents = 4 R1 + 9 R2），说明 Extended CoVe 在首日就发挥了作用。

2. **Writer Pipeline v2**（04-28, `62df0f2`）：Sequential writing + independent reviewer + synthesis rules。分析深度从 3/5 跃升到 5/5（04-28 mRNA-LNP 报告提出了原创分析框架）。同时 cache hit 从 33% 跳到 82%（[`injectTodoReminder` mutation 修复](./2026-04-28-inject-todo-reminder-cache-fix.md)，教训 #50）。

3. **Section-by-section independent agents**（05-07, `9f2fc97`）：每个 section 成为独立 agent loop，首次达到 23K 词 / 84 refs（05-08）。但成本从 $0.85 爆炸到 $19.61。

**两次回退**：
1. **Pipeline overhaul 不稳定期**（03-30）：同日 3 次 crash，evidence handoff 效果差，多个 section 显式报告"evidence is limited"。

2. **R15 citation discipline 回归**（05-12）：27 refs（从 84 崩塌），三个独立根因叠加——Goodhart's Law（chunk hopping）+ evaluator 阈值太低 + revision all-or-nothing 丢弃修复。

### 1.2 Trace 数据揭示的五个结构性规律

| # | 规律 | 证据 |
|---|------|------|
| 1 | **Coordinator 是方差的主源** | 04-27 同日两次：分解 5 vs 12 个 sub-questions → 5 vs 12 researchers → $0.39 vs $1.26 |
| 2 | **Cache hit 有跳变点** | 04-28a→04-28b：31%→82%，对应 [`injectTodoReminder` 修复](./2026-04-28-inject-todo-reminder-cache-fix.md)（不修改历史消息）|
| 3 | **成本爆炸非 token 驱动** | 04-30 (7.8M tok, $1.12) vs 05-07a (7.0M tok, $7.34)——token 相近，成本差 6.5x，纯模型单价变化 |
| 4 | **Writer sections 使 token 翻倍** | 05-07b 首次出现 writer-section-N agents → 14.2M tok（前次 7.0M）。每个 section 重复注入完整 context |
| 5 | **Library 大小 ≠ 引用数** | 04-29: Library 301, 引用 69 (23%)；05-12: Library 48, 引用 27 (56%)。Writer 搜索行为决定引用，不是 Library 大小 |

### 1.3 讨论中形成的关键决策及其后果

| 决策 | Session | 用户洞察 | 后果 |
|------|---------|---------|------|
| 深度优于广度 | 04-27 `1d40f6c5` | "论文从 33 涨到 50 只加 5 分" | Writer Pipeline v2 优先改分析深度 → 04-28 分析深度达峰值 5/5 ✓ |
| 质量优于速度 | 04-28 `b70c9a09` | "1 小时节省一周工作" | 后续不惜成本追求质量 → 05-08 $19.61 但产出峰值 ✓（但不可持续）|
| RP 规则注入 DR | 05-11 `c2904f7e` | "这是踩坑总结出来的" | 5 条规则同时引入 → 回归，无法定位哪条导致问题 ✗ |
| 跨 library 召回合理 | 04-29 `bd2d34fd` | "相关论文也可以引用" | 确认 search_library 搜全库是正确行为，audit 分母需修正 ✓ |

### 1.4 始终未修复的技术债

从 04-28 引入到 05-12 调查时，以下 bug 持续 14 份报告未修复：

| Bug | 引入时间 | 影响范围 | 为什么没修 |
|-----|---------|---------|-----------|
| Handoff notes 泄漏到正文 | 04-28 `62df0f2` | 5/14 份报告 | 间歇性（64% 不触发），不阻塞报告生成 |
| `[N][N]` 重复引用标签 | 04-28 | 每份报告 3-20 处 | 视为外观问题，优先级低 |
| Revision all-or-nothing | 04-30 `220dce4` | 每次 revision section 数不匹配时 | 直到 05-12 回归才暴露严重性 |
| 空 section 无重试 | 05-07 | 2/14 份报告 | 罕见（prose step 失败率低） |

---

## 二、后续改进方向

### 2.1 立即可做（P0，代码量 <40 行，零风险）

**1. Revision per-section matching**（~30 行）

当前 Writer.ts 用 `## ` heading 计数对比 revision 和原始 section 数。不匹配就整体丢弃。05-12 revision 修复了空 section 和 citation 集中度，但因 8 vs 10 sections 被全部废弃。

改为按标题模糊匹配：遍历 revision 的 `## ` headings，对每个 heading 在原始 sections 中找最近匹配（normalized prefix 或 Levenshtein），命中则替换，未命中则保留原文。

**2. Evaluator corpus 阈值**（~2 行）

`subQuestions × 5 = 30` → `subQuestions × 12 = 72`。05-12 的 48 papers 就不会通过。历史同 topic 平均 138-323。这一行改动直接防止小 library 流入 Writer。

**3. Handoff note strip**（~3 行）

`assembleReport()` 中 strip `## Handoff` 开头的 heading 及其后续内容直到下一个 `## `。从 04-28 持续到现在，5 份报告受影响。

**4. Duplicate citation merge**（~5 行）

`remapCitations()` 后处理：正则 `\[(\d+)\]\[(\1)\]` → `[$1]`。每份报告 3-20 处。

### 2.2 需要验证的改进（P1，需跑一次 DR 确认）

**5. R15 修正**（~5 行 prompt）

当前："Each [ctx-xxx] should appear AT MOST ONCE in the entire report"
改为："Each [ctx-xxx] should appear at most once. **Prefer citing papers not yet cited elsewhere in the report.** Before re-citing a paper already used in another section, search_library with different keywords to find an alternative independent source."

核心区别：当前规则让 agent 优化 "unique ctx count"（chunk 级），修正后让 agent 优化 "unique paper count"（论文级）。需要跑一次 DR 验证 chunk hopping 是否消除。

**6. 空 section 检测 + 重试**（~20 行）

Section writing loop 结束后，检测 text 长度 < 500 chars 的 section，对这些 section 发起一次重试（重新注入 prose prompt）。比 revision 修复更早、更可靠。

### 2.3 设计层面改进（P2，需要讨论后决定）

**7. Methods 章节自动生成**

DR 的搜索过程完全可追溯——每个 provider 的 query、返回数量、过滤策略、ingest 成功率都在 events 中。在 assembleReport 后自动生成一个 "Search Strategy and Selection Criteria" 章节，包括：
- 数据库范围（PubMed/S2/OpenAlex/arXiv/bioRxiv/CORE/CrossRef）
- 搜索日期和查询策略（来自 coordinator 的 sub-questions）
- 筛选标准（来自 evaluator 的质量门槛）
- 最终入选论文数和排除原因

这是人工综述做不到的透明度——系统天然有完整 audit trail。

**8. 原创分析框架引导**

04-28 的 mRNA-LNP 报告自发产出了 "efficiency-safety-immunogenicity trilemma" 框架（分析深度 5/5），但这是偶然的。在 outline prompt 中显式要求：

"Your outline MUST include at least one original analytical framework: a decision matrix comparing ≥3 approaches across ≥4 dimensions, a translational readiness assessment, or a structured controversy analysis with evidence weighting."

**9. Reviewer D5 写作质量维度**

05-11 设计文档（`2026-05-11-dr-writing-quality-pipeline-design.md`）已完整设计但未实施。Reviewer 当前检查 D1-D4（Synthesis / Balance / Accuracy / Citation），加一个 D5 Writing Quality：AI-telltale 词检测、标点违规、句式单调、修饰语堆叠、术语不一致。

### 2.4 成本优化（P3，需要模型测试）

**10. Writer topK 降低**

Writer `search_library` 的 topK 从 8-15 降到 5。Trace 显示 05-08 的 writer-section-10 消耗 2M input tokens（$2.02），单个 section 占总成本 10%。topK 降低直接减少每个 section 的 evidence context 注入量。

**11. 按角色分模型**

| 角色 | 当前 | 建议 | 理由 |
|------|------|------|------|
| Coordinator | R1/v4-flash | flash (non-thinking) | 分解子问题不需要深度推理 |
| Researcher | R1/v4-flash | flash | 搜索+筛选是程式化操作 |
| Evaluator | R1/v4-flash | R1 (thinking) | 需要判断覆盖度和质量 |
| Writer sections | R1/v4-flash | R1 (thinking) | 综合分析需要强推理 |
| Reviewer | R1/v4-flash | flash | 检查清单式评估 |

Trace 数据：7 researchers 占 35% 成本（05-08），全部换 flash 可降成本 ~60%。Writer 保持 R1 因为写作质量是核心产出。

### 2.5 方差控制（P4，建立质量保证基础设施）

**12. 固定回归集**

选 3 个 topic（CRISPR delivery / GLP-1 CV / 一个新 topic），每个 topic 定义 10 篇"必须命中"的核心论文。管线变更后跑回归集，如果核心论文缺失则标红。

**13. 最低门槛 gate**

assembleReport 前硬性检查：
- unique papers ≥ 40（否则拒绝产出，log "library too small"）
- 零空 section（否则重试空 section）
- top-5 citation concentration < 35%（否则 warn 但不阻塞）

**14. Coordinator sub-question 数量约束**

Trace 显示 Coordinator 分解 5-12 个 sub-questions 的随机性是方差主源（04-27 同日：5 vs 12 → $0.39 vs $1.26）。在 prompt 中加硬性约束："Decompose into exactly 6 sub-questions"（或 5-7 范围），减少 researcher 数量波动。

---

## 三、实施建议

### 第一批（本周可做，零风险）

| # | 改动 | 文件 | 行数 | 验证方式 |
|---|------|------|------|---------|
| 1 | Revision per-section matching | Writer.ts | ~30 | 跑 DR，人工检查 revision 是否被正确应用 |
| 2 | Evaluator 阈值 sq×12 | Prompts.ts | ~2 | 跑 DR，检查 evaluator 是否在 library <72 时触发 Round 2 |
| 3 | Handoff strip | Writer.ts | ~3 | grep 产出中 "Handoff" |
| 4 | Dup citation merge | Writer.ts | ~5 | grep 产出中 `\]\[` |

### 第二批（需要一轮 DR 验证）

| # | 改动 | 验证方式 |
|---|------|---------|
| 5 | R15 修正 | 对比 unique paper count（目标 >50，vs 05-12 的 27）|
| 6 | 空 section 重试 | 检查是否还有 <500 chars sections |
| 14 | Coordinator 约束 6 sub-questions | 对比两次运行的 researcher 数量是否稳定在 6 |

### 第三批（设计讨论后实施）

7-9（Methods 章节 / 分析框架 / D5 Reviewer）需要先讨论产出格式和用户预期。

### 第四批（模型切换测试）

10-11（topK / 分角色模型）需要 A/B 对比质量是否下降。

---

## 四、一句话总结

DR 管线的写作能力已经触顶（4/5 稳定），下一步的杠杆在三个方向：**工程可靠性**（修 revision/handoff/dedup bug 防止好内容被丢弃）、**搜索覆盖率**（evaluator 阈值 + R15 修正让 library 回到 100+）、**成本控制**（分角色模型 + topK 降低让成本从 $15 回到 $2-3）。三个方向相互独立，可以并行推进。
