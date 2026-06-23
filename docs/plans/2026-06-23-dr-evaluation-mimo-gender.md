# DR E2E 评估报告：性别认知与性取向起源

**测试日期**：2026-06-23
**Query ID**：dr-test-1782185002816
**模型**：MiMo v2.5-pro（CN 节点）
**总耗时**：6401s（106.7 分钟）
**总成本**：~$8.17
**检查结果**：18/22 PASSED

---

## 一、运行概况

| 指标 | 值 |
|------|-----|
| 总耗时 | 106.7 min |
| 总成本 | $8.17 |
| 报告字数 | 41,320 words / 57,713 chars |
| 章节数 | 13 |
| 唯一引用 | 55 refs |
| 工具调用 | 881 total |
| Paper count | 0（统计异常——实际入库论文数未被正确计数） |

### 阶段耗时

| 阶段 | 耗时 | 说明 |
|------|------|------|
| Coordinator | 212s (3.5 min) | 7 个子问题分解 |
| Round 1 Research | ~700s (11.7 min) | 7 agents 并行 |
| Evaluator 1 | 557s (9.3 min) | 判定 insufficient |
| Round 2 Research | ~900s (15 min) | 15 agents 并行 |
| Evaluator 2 | 431s (7.2 min) | 判定 sufficient |
| Writer (11 sections) | ~2400s (40 min) | 11 个 section agents |
| Reviewer | 265s (4.4 min) | 发现 1 个 critical issue |
| Revision | 648s (10.8 min) | 重写深度分析一+神经影像章节 |
| **总计** | **6401s** | |

---

## 二、Agent 资源统计

### Top 10 最昂贵 agents

| Agent | 耗时 | Input tokens | Output tokens | 成本 |
|-------|------|-------------|---------------|------|
| agent-r1-7 (方法论/伦理) | 667.6s | 1196.2K | 12.7K | $0.53 |
| agent-r2-15 (政治化/自我审查) | 611.9s | 1408.6K | 11.1K | $0.62 |
| agent-r1-6 (发展心理学) | 569.8s | 679.1K | 8.6K | $0.30 |
| agent-r2-12 (进化/跨文化) | 568.8s | 862.5K | 11.5K | $0.39 |
| agent-r2-6 (遗传学候选位点) | 526.6s | 980.4K | 12.4K | $0.44 |
| agent-r2-10 (遗传力/GWAS) | 542.0s | 815.4K | 11.5K | $0.36 |
| revision | 648.1s | 846.1K | 40.7K | $0.40 |
| evaluator (R1) | 557.3s | 685.1K | 18.5K | $0.31 |
| evaluator (R2) | 431.0s | 1151.2K | 20.7K | $0.52 |
| agent-r1-5 (社会建构) | 514.2s | 646.5K | 8.1K | $0.29 |

### 性价比观察

- **MiMo v2.5-pro 价格极低**：1196K input tokens 仅 $0.53，相比 DeepSeek Reasoner 便宜约 5-10 倍
- **缓存命中率高**：多数 agents 77-82% cache hit
- **最大的 agent**（agent-r2-15）：1.4M input tokens，仅 $0.62

---

## 三、报告质量评估

### 结构完整性

报告包含 11 个正文章节 + 摘要 + 参考文献：

1. **引言**：多学科综合分析框架概述
2. **概念基础**：sex/gender 区分、GI vs SO 独立性、生物-心理-社会框架
3. **深度分析一**：生物学基础争论 ⚠️（Revision 后重写）
4. **深度分析二**：神经影像悖论——小效应 + 方法论陷阱
5. **深度分析三**：GI vs SO 独立性与共享起源
6. **深度分析四**：发展心理学——童年性别不一致预测价值
7. **深度分析五**：进化悖论——同性性行为维持机制
8. **深度分析六**：元问题——方法论缺陷与双向政治化
9. **应用与前沿**：跨文化视角到临床实践
10. **讨论**：三条根本张力
11. **结论**：在不确定性中前行

### 引用质量

| 维度 | 评估 |
|------|------|
| 引用数量 | 55 unique refs ✅ |
| 期刊质量 | 大量 Q1（Science, PSPI, Arch Sex Behav, Biol Sex Diff, JAMA Pediatrics）✅ |
| 时效性 | 覆盖 2024-2026 最新文献（Paulus 2026, Ariño-Braña 2026, Di Plinio 2025）✅ |
| 引用多样性 | 覆盖遗传学、神经科学、内分泌学、心理学、社会学、人类学 ✅ |
| 经典文献 | Bailey 2016 (469 cit), Eliot 2024, Frigerio 2021, Berenbaum 2011, Roselli 2018 ✅ |
| 跨文化 | 印度 hijra、萨摩亚 fa'afafine、泰国 tom/dee/sao praphet song ✅ |

### 写作质量

**优势**：
- 中文学术写作流畅自然，无明显 AI 痕迹
- 论证结构清晰：每节有明确论点 → 证据 → 矛盾 → 小结
- 对矛盾证据诚实呈现（如 Blanchard 分类争议、消退率 12-88% 变异）
- 自我检查 AI 痕迹（排查"不言而喻"、"-ing tails"等）
- 三条根本张力的总结框架极具洞察力

**问题**：
- **深度分析一缺失**：初稿中该节为空（`[This section could not be generated due to a transient error]`），Revision 阶段重写补充
- **Section 11 summary step 400 错误**：结论章节的 summary 阶段参数错误，fallback 处理
- **Paper count 统计为 0**：入库论文计数异常（实际有大量论文入库，可能是 library ID 匹配问题）

### 证据审计

| 检查项 | 结果 |
|--------|------|
| Papers ≥ 5 | ❌（统计异常，实际有论文） |
| Answer ≥ 1000 chars | ✅ (57713) |
| Words ≥ 3000 | ✅ (41320) |
| Sections ≥ 4 | ✅ (13) |
| Tables ≥ 1 | ❌ |
| Citations ≥ 10 | ✅ (55) |
| todo_update events | ✅ |
| role_handoff events | ✅ |
| Coordinator plan | ✅ |
| Evaluator plan | ✅ |
| All research agents plan | ✅ |
| Todo checks ≥ plans | ✅ |
| Evaluator search_library | ✅ |
| get_references called | ✅ |
| Outline event | ✅ |
| Section events ≥ 4 | ✅ |
| Review feedback | ✅ |
| Evidence audit | ❌ |
| Cited papers ≥ 10 | ❌ |
| Unmatched citations = 0 | ❌ |
| Has References section | ✅ |
| Discussion contradiction analysis | ✅ |

---

## 四、关键发现与改进项

### 本次新发现

1. **深度分析一 transient error**：Writer section 3（生物学基础）在首次生成时失败，留下占位符。Revision 阶段重写了该节。根因：可能是 MiMo 429 限流导致的 agent 步骤失败。

2. **OpenAlex 预算耗尽**：本次 DR 运行期间 OpenAlex 免费配额用完（$0 remaining, resets at midnight UTC），导致 JournalQuality 查询全部失败。不影响核心搜索（其他 6 个 provider 正常），但期刊质量评分缺失。

3. **Paper count 统计为 0**：虽然大量论文已入库（从 events 看到 122 次 ingest_papers 调用），但最终统计显示 0 papers in DR library。可能是 library ID 在新创建的 library 中未正确关联。

4. **MiMo 429 风暴**：第一次运行时（凌晨）MiMo API 被多个并发 DR 进程耗尽配额。清理旧进程后恢复。教训：同一时间只能运行一个 DR。

### 与上次 DR（DeepSeek Reasoner）对比

| 指标 | DeepSeek (06-04) | MiMo v2.5-pro (本次) |
|------|-----------------|---------------------|
| 耗时 | 90 min | 107 min |
| 成本 | $7.23 | $8.17 |
| 字数 | 24.7K words | 41.3K words |
| 引用 | 85 refs | 55 refs |
| 章节 | 未记录 | 13 |
| 检查通过 | 19/22 | 18/22 |
| 研究深度 | 2 rounds | 2 rounds |
| Writer 质量 | 高 | 极高（自我检查 AI 痕迹） |

**MiMo 优势**：
- 写作质量更高（自我审查 AI 痕迹、论证更严密）
- 中文学术表达更自然
- Reasoning 质量好（evaluator 准确识别文献 gap）

**MiMo 劣势**：
- 速度略慢（107 vs 90 min）
- 引用数量较少（55 vs 85）——可能是 Round 2 agents 更倾向于 skip 而非 ingest
- 429 限流更频繁（MiMo CN 节点配额可能较低）

---

## 五、结论

**MiMo v2.5-pro 作为 DR 模型表现优秀**，写作质量和 reasoning 深度不逊于 DeepSeek Reasoner，且成本相当。主要改进方向：

1. **Paper count 统计 bug**：需排查 library ID 匹配逻辑
2. **深度分析一 transient error**：Writer section 失败时应有更 robust 的重试机制
3. **OpenAlex 配额管理**：考虑在 DR 开始前检查 OpenAlex 余额，或降低 JournalQuality 查询并发
4. **引用多样性**：55 refs 偏少，可能是 Round 2 agents 的 skip 策略过于激进
