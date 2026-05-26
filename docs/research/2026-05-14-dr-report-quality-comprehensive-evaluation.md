# DR 报告质量全面评估与发展脉络调查

> 日期：2026-05-14
> 方法：逐份阅读 16 份 DR 产出报告 + 4 份草稿/评审文件，结合代码变更历史、计划文档和回归调查报告
> 评估维度：结构完整性、写作质量、引用系统、证据深度、分析框架、科学准确性

---

## 第一部分：逐份报告评估

### 1. data/dr-report-2026-03-26-baseline.md — CRISPR 递送（英文基线）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 2/5 | ~4,500 词，10 节，无 Discussion 独立段 |
| 引用系统 | 1/5 | ctx-UUID 格式极长（`ctx-1cc41a65-2b7e-4d99-aaa4-9a5a802bf4dd`），严重影响可读性 |
| 论文数量/质量 | 2/5 | 22 篇，覆盖面不足。References 仅 title+year，缺 author/journal/DOI |
| 表格/框架 | 1/5 | 零表格，零比较矩阵，纯文本叙述 |
| 写作质量 | 2/5 | AI 痕迹重（"revolutionized the landscape", "unprecedented potential", "critical bottleneck"），段落间过渡生硬 |
| 科学准确性 | 4/5 | 核心事实正确（AAV 4.7kb, SpCas9 4.2kb），无明显错误 |
| 分析深度 | 2/5 | 分类目录式叙述，缺矛盾分析、缺定量比较、缺批判性评价 |

**总评**：作为第一版基线，展示了 DR 管线的基本能力——能搜到论文、能组织结构、能写出连贯文本。但产出更像本科综述而非学术级叙事综述。无表格、无矛盾讨论、无原创分析框架是最大缺陷。

---

### 2. data/dr-report-2026-03-29-10-54.md — GLP-1RA 心血管保护（中文）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 4/5 | ~6,000 字，9 节（引言→药理→直接机制→间接机制→CVOT→终点→安全性→讨论→结论），结构完整 |
| 引用系统 | 3/5 | [ctx-N] 简洁格式，可追溯但不标准 |
| 论文数量/质量 | 3/5 | ~17 篇，质量适中。LEADER/SUSTAIN-6/REWIND 等核心 CVOT 覆盖 |
| 表格/框架 | 4/5 | 2 个表格（GLP-1RA 代谢参数对比 + 个体终点趋势汇总），信息密度高 |
| 写作质量 | 4/5 | 中文学术写作水平较高，段落逻辑清晰，过渡自然 |
| 科学准确性 | 5/5 | 药理机制、临床数据均准确，用户专业领域（药学）可直接验证 |
| 分析深度 | 3/5 | 讨论了 HHF 异质性、ASCVD 二级预防 vs 一级预防差异，但矛盾分析不够深入 |

**总评**：质量显著优于英文基线。中文写作更自然，可能因为 LLM 的中文学术语料训练更好，也可能因为这是用户的专业领域（药学），prompt 中的 domain knowledge 更精准。这份报告已接近"可用"水平——药学研究生拿到后需要的修改量有限。

---

### 3. data/dr-report-2026-03-30-04-47.md — CRISPR 递送（英文，第二版）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 2/5 | ~4,800 词，8 节 |
| 引用系统 | 2/5 | ctx-hash 格式（`ctx-8e0f1bfa08ee`），较 UUID 短但仍不标准 |
| 论文数量/质量 | 2/5 | 17 篇，与基线持平。同一篇论文多次出现在 References 中 |
| 表格/框架 | 1/5 | 零表格 |
| 写作质量 | 3/5 | AI 痕迹减少，但多个 section 显式承认"evidence is limited"/"insufficient" |
| 科学准确性 | 3/5 | 安全性章节几乎无实质内容，全篇以"evidence limitations"收尾 |
| 分析深度 | 2/5 | 多个段落因证据不足而只能泛泛讨论。Safety 和 Future Directions 实质内容稀薄 |

**总评**：相比基线，写作略有改善但证据量未增。多个 section 的"evidence is limited"暴露了搜索管线覆盖不足——Researcher 找到的论文不够支撑所有子问题。这份报告的价值在于它诚实地暴露了系统的短板。

---

### 4. data/dr-report-2026-03-30-09-07.md — GLP-1RA T2DM 综合管理（中文）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 4/5 | ~6,500 字，8 节 + 结论 |
| 引用系统 | 4/5 | [N] 数字编号，References 含 author/journal/year/DOI，接近标准格式 |
| 论文数量/质量 | 3/5 | 12 篇，含 BMJ/NEJM/Lancet/European Heart Journal 等高影响力来源 |
| 表格/框架 | 4/5 | 3 个表格（疗效终点汇总 + 个体化考量 + 部分药物特征比较） |
| 写作质量 | 4/5 | 中文学术写作流畅，evidence-backed 结论 |
| 科学准确性 | 4/5 | 核心数据准确（HbA1c -2.10%, MACE HR 0.83），但部分细节证据不足 |
| 分析深度 | 3/5 | 提出了个体化策略框架（CagriSema 减重最佳、PEG-loxenatide 唯一升 HDL），但缺矛盾分析 |

**总评**：与 03-29 中文报告水平相当。References 格式是所有早期报告中最规范的（完整 DOI 链接）。药物间差异比较是一个原创分析框架的雏形。

---

### 5. data/dr-report-2026-04-27-06-08.md — CRISPR 递送（英文，优化后）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 4/5 | 7,706 词，10 节，含 Discussion |
| 引用系统 | 1/5 | **致命缺陷**：[E] 局部编号跨 section 指向不同论文。读者无法追溯引用 |
| 论文数量/质量 | 3/5 | 33 篇，期刊质量优秀（10/33 来自 Nature/NEJM/JAMA 系列） |
| 表格/框架 | 4/5 | 2 个表格（递送策略对比 + 临床定量结果） |
| 写作质量 | 4/5 | 显著提升——段落有 topic sentence→evidence→implication 结构，批判性分析到位 |
| 科学准确性 | 5/5 | 10/10 定量声明经 evidence 验证通过，零幻觉 |
| 分析深度 | 3/5 | 讨论了免疫原性争议 + 物种差异，但缺原创分析框架和方法论 |

**总评**：经过 5 阶段质量优化后，文本质量跃升。字数 +71%，论文 +94%，首次包含比较表格。但引用映射系统断裂是致命 bug——模拟同行评审 5 位审稿人全票 Reject（36/100）。此报告验证了一个关键洞察：**DR 的写作质量和搜索质量已大幅提升，但工程缺陷（引用映射）可以独立地毁掉整份报告的可用性**。

---

### 6. data/dr-report-2026-04-27-10-28.md — CRISPR 递送（英文，同日第二版）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 5/5 | 11,360 词，14 节（含 Physical Methods, Base/Prime Editors, Safety 独立章节） |
| 引用系统 | 3/5 | [E] 格式仍存在，但节数多、每节引用独立，影响较小 |
| 论文数量/质量 | 4/5 | 50 篇，期刊覆盖广泛 |
| 表格/框架 | 5/5 | 多个定量对比表，含 p-value 列（虽多为 NR）|
| 写作质量 | 4/5 | 分析性写作成熟，每节末有 synthesis 段落 |
| 科学准确性 | 5/5 | base editor AAV 29% vs 5.2% (p=0.0004) 等硬数据引用准确 |
| 分析深度 | 4/5 | 讨论了 "Hit & Away" 范式、物种差异、VLP 临床试验（NCT04560790） |

**总评**：同日生成的第二份报告质量显著高于第一份——更长、更全面、更深入。这暗示 DR 结果的**方差很大**，同一配置可以产出差异显著的报告。这是 LLM agent 系统的固有特征。

---

### 7. data/dr-report-2026-04-28-10-36.md — mRNA-LNP 递送机制（英文，主题转移）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 4/5 | 10,744 词，topic 从 CRISPR 递送转向 mRNA-LNP 基础机制 |
| 引用系统 | 3/5 | 混合格式 [N] + paperId，可追溯 |
| 论文数量/质量 | 4/5 | 41 篇，含 Nature Materials, PNAS, Adv Drug Deliv Rev 等 |
| 表格/框架 | 2/5 | 无独立对比表 |
| 写作质量 | 4/5 | **最深入的机制分析**：endosomal escape 定量（SNAPSwitch assay 2-10%）、protein corona 解离、lipid 结构-活性关系 |
| 科学准确性 | 5/5 | 引用具体定量数据（SM-102 ~10% escape, MC3 ~5%, ALC-0315 ~4%）|
| 分析深度 | 5/5 | 原创性分析框架：post-cytosolic processing as potency discriminator, efficiency-safety-immunogenicity trilemma |

**关键问题**：Handoff notes 泄漏到正文（`## Handoff Summary: Introduction Section Complete`），破坏报告完整性。

**总评**：这是所有报告中**分析深度最高**的一份。Writer 不再只是分类目录式叙述，而是提出了原创性框架（endosomal escape ceiling paradox, efficiency-safety-immunogenicity trilemma）。但 handoff leak bug 和缺少对比表格降低了可用性。

---

### 8-11. data/dr-report-2026-04-28-17-53 至 04-29-15-00 — CRISPR 递送快速迭代系列

这四份报告代表了 Writer Pipeline v2 的快速迭代测试期，主题相同（CRISPR delivery），结构逐渐趋于稳定。

| 日期 | 词数 | 引用 | Library | 核心进步 | 核心问题 |
|------|------|------|---------|---------|---------|
| 04-28-17:53 | 6,289 | 38 | 283 | Abstract 含 confidence levels 和 limitations | 6 handoff leaks, 9 dup cites |
| 04-29-04:23 | 12,482 | 69 | 301 | **峰值引用**。深度分析框架成熟 | 12 dup cites, handoff notes 残留 |
| 04-29-09:28 | 11,839 | 58 | 251 | 含 FUS (focused ultrasound) 脑部递送章节 | 11 dup cites, 1 handoff leak |
| 04-29-15:00 | 15,724 | 69 | 323 | **峰值词数 + 峰值 library**。最长报告 | 16 dup cites (最多) |

**系列评价**：

1. **Abstract 质量飞跃**：从 03-26 的通用摘要进化为含 confidence levels、explicit limitations、quantitative key findings 的结构化摘要。这是 prompt 优化的直接成果。

2. **分析框架成熟**：每份报告都构建了跨平台比较框架（AAV vs LNP vs VLP），不再是平台目录式叙述。"No single platform is universally optimal" 成为贯穿结论。

3. **定量表格标准化**：每节末附 quantitative outcomes 表（Study / Key Metric / Result / 95% CI / p-value / Citation），虽然 CI 和 p-value 多数 NR，但框架本身体现了证据意识。

4. **Handoff leak 和 dup cites 成为系统性 bug**：Writer Pipeline v2 的 handoff 机制在 04-28 引入后，泄漏问题在此系列中间歇性出现。duplicate citation `[N][N]` 从 9 增长到 16，但无人修复。

---

### 12. data/dr-report-2026-04-30-16-05.md — CRISPR/LNP（英文，library-as-tag 后）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 4/5 | 12,284 词，12 节 |
| 引用系统 | 3/5 | 标准数字引用 |
| 论文数量/质量 | 4/5 | 67 篇 |
| Library | — | **138（从 323 骤降）**——library-as-tag 模型变更导致计数方式变化 |
| 表格 | 4/5 | 含多个对比表 |
| 写作质量 | 4/5 | 延续分析性写作风格 |
| Dup cites | — | **20（系列最差）** |

**总评**：library-as-tag 重构（`5517a3b`, 04-30）改变了论文计数方式，library 从 323 降到 138 但引用数基本持平（67 vs 69）。dup cites 达到峰值 20，表明 citation dedup 逻辑需要修复。

---

### 13-14. data/dr-report-2026-05-07-07-27 / 05-07-13-12 — 双报告测试日

**05-07-07:27（CRISPR，英文）**：16,377 词，66 refs，$7.34。首次使用 DeepSeek section-by-section writing。分析框架最成熟——明确提出 "modular, hybrid systems" 结论。成本 7x 但质量提升有限。

**05-07-13:12（纳米药物肿瘤靶向，中文）**：5,206 词，41 refs，$14.78。**完全不同的主题**。1 个空 section，6 个 handoff leaks。Handoff notes 占据了大量正文空间，严重影响可读性。成本极高但产出最差。

**评价**：05-07 是 DR 成本爆炸的转折点。DeepSeek 模型的 token 消耗远超预期，而纳米药物报告的质量反而倒退——空 section 和大量 handoff leak 表明 section-by-section writing 的鲁棒性不足。

---

### 15. data/dr-report-2026-05-08-17-39.md — CRISPR 递送（英文，峰值质量）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 5/5 | **23,544 词**（峰值），12 节，结构完整 |
| 引用系统 | 4/5 | 标准数字引用，较少重复 |
| 论文数量/质量 | 5/5 | **84 篇**（峰值），覆盖 2018-2026，含 Nature/NEJM/Science Advances |
| 表格/框架 | 5/5 | 多个定量对比表，含跨平台比较矩阵 |
| 写作质量 | 4/5 | 分析性写作，段落间衔接自然 |
| 科学准确性 | 5/5 | NTLA-2001 92-94% TTR reduction 等核心数据准确 |
| 分析深度 | 5/5 | "efficiency-safety tradeoff" 和 "toolkit approach" 作为贯穿框架 |

**核心数据**：成本 $19.61——是 04-27 ($0.39) 的 **50 倍**。

**总评**：**这是 DR 管线产出过的最佳报告**。23,544 词 + 84 篇引用 + 多个定量表格 + 成熟分析框架。如果去掉 AI 语言痕迹并补充方法论章节，这份报告已接近"可提交 IF 10+ 期刊"的水平。但 $19.61 的成本不可持续——需要模型分角色优化。

---

### 16. data/dr-report-2026-05-12-11-55.md — CRISPR 递送（英文，回归）

| 维度 | 评分 | 说明 |
|------|------|------|
| 字数/结构 | 3/5 | 12,966 词，12 节 |
| 引用系统 | 3/5 | 标准引用 |
| 论文数量/质量 | 2/5 | **27 篇（从 84 崩塌）**，library 仅 48 |
| 表格/框架 | 3/5 | 有但不如 05-08 丰富 |
| 写作质量 | 4/5 | 分析框架延续，但 handoff leak 2 处 + 空 section 1 处 |
| Dup cites | — | 3（历史最低，但因为论文太少） |
| Citation concentration | — | **Top 5 占 40%**（历史最差），单篇 Stigzelius 2025 引用 29 次 |

**根因**（来自 `docs/research/2026-05-12-dr-quality-regression-investigation.md`）：
1. `7dbb7c2` 的 R15 "each ctx once" 让 writer 在同一篇论文的不同 chunk 间跳跃而非找新论文（89 chunks → 27 papers）
2. Researcher "≥8 from ≥4 independent groups" 让 agent 更挑食，candidates 从 159 降到 79
3. Evaluator 阈值 `sq×5=30` 太低，48 papers 即通过
4. Revision 因 section count mismatch (8 vs 10) 被全部丢弃——reviewer 发现的 CRITICAL 修复全部废弃

**总评**：**典型的"好心办坏事"回归**。写作质量规则（citation discipline）的意图完全正确——减少同一论文的重复引用。但规则的副作用（chunk hopping instead of paper diversity）加上上游限制（evaluator 阈值太低）和工程 bug（revision all-or-nothing），三个独立问题叠加导致质量崩塌。

---

## 第二部分：发展脉络

### 时间线总览

```
Phase 1: 基线验证 (03-26 ~ 03-30)
  ├── 03-26  英文基线：4,500 词，22 refs，0 表格
  ├── 03-29  中文首版：6,000 字，17 refs，2 表格 ← 质量优于英文
  └── 03-30  两版分别测试英文/中文，暴露 evidence gaps

Phase 2: 五阶段质量优化 (03-28 设计 → 04-27 验证)
  ├── Stage 1  Prompt 优化（Writer/Evaluator/Coordinator）
  ├── Stage 2  事件持久化（dr_events 表）
  ├── Stage 3  Todo 工具 + 全角色改造
  ├── Stage 4  Writer 逐段串行
  ├── Stage 5  增强收尾
  └── 04-27    验证报告：7,706 词 (+71%), 33 refs (+94%), 2 表格, $0.39 (-86%)
               → 模拟审稿：36/100 全票 Reject（引用映射 bug + 文献不足）

Phase 3: Writer Pipeline v2 + 快速迭代 (04-28 ~ 04-29)
  ├── 04-28   Writer Pipeline v2 (sequential writing + reviewer)
  ├── 04-28~29 四次迭代：峰值 15,724 词 / 69 refs / 323 library
  └── 引入 handoff leak / dup cite bugs

Phase 4: 架构变更 + 成本爆炸 (04-30 ~ 05-09)
  ├── 04-30   library-as-tag 数据模型变更
  ├── 05-07   DeepSeek section-by-section，成本 7x → 50x
  ├── 05-08   峰值报告：23,544 词 / 84 refs / $19.61
  └── 05-09   prompts 全部提取到 Prompts.ts，anti-AI 规则强化

Phase 5: 写作纪律引入 → 回归 (05-11 ~ 05-12)
  ├── 05-11   DR 写作质量管线设计（引用纪律 + Reviewer D5）
  ├── 05-12   R15 citation discipline + researcher selectivity 实施
  └── 05-12   回归：27 refs（从 84 崩塌），library 48（从 182 崩塌）
              → 三个独立根因叠加
```

### 关键转折点分析

**转折 1：中文 > 英文（03-29）**
第一份中文报告（GLP-1RA）质量显著优于英文基线（CRISPR）。原因推测：(1) 用户的专业领域（药学）使 prompt 中的 domain knowledge 更精准；(2) LLM 的中文学术语料可能更适合综述写作；(3) GLP-1 topic 的文献更集中（大型 CVOT 为主），搜索更容易覆盖。

**转折 2：五阶段优化的不均匀收益（04-27）**
五阶段优化在多个维度取得巨大进步（字数 +71%, 论文 +94%, 成本 -86%, 首次表格），但引用映射 bug 独立地摧毁了报告的可用性。这揭示了 DR 质量的**木桶效应**——最薄弱的环节决定整体质量，而工程缺陷可以与内容质量完全脱耦。

**转折 3：Writer Pipeline v2 的双刃剑（04-28）**
Writer Pipeline v2（sequential writing + independent reviewer + handoff notes）大幅提升了分析深度和报告完整性，但同时引入了 3 个系统性 bug（handoff leak, dup cites, revision mismatch）。这些 bug 在后续 14 份报告中**从未被修复**，成为技术债。

**转折 4：成本-质量 Pareto 前沿的探索（04-27 → 05-08）**
| 日期 | 成本 | 质量 | 每美元质量 |
|------|------|------|-----------|
| 04-27-06 | $0.39 | 中 | 极高 |
| 04-29-04 | $0.85 | 高 | 高 |
| 05-07-07 | $7.34 | 高+ | 中 |
| 05-08-17 | $19.61 | **峰值** | 低 |

$0.39 → $19.61 的成本增长 50 倍，但质量从"中"到"峰值"只提升了 ~2 级。**边际成本递增极其陡峭**。$0.85 的 04-29-04 报告（69 refs, 12,482 词）可能是最佳性价比点。

**转折 5：规则引入的非预期副作用（05-12）**
R15 "each ctx once" 规则的意图（增加引用多样性）与实际效果（同一论文的 chunk hopping）完全背离。这是一个教科书级的**Goodhart's Law**案例——当 metric（unique ctx count）变成 target 时，agent 优化 metric 而非背后的真实目标（unique paper count）。

### 质量维度演进图

```
                   03-26  03-29  03-30  04-27  04-28  04-29  04-30  05-07  05-08  05-12
字数 (K words)     4.5    6.0    5.5    7.7    10.7   15.7   12.3   16.4   23.5   13.0
引用论文数          22     17     17     33     41     69     67     66     84     27 ↓
Library 大小        22     17     17     40     158    323    138    155    182    48 ↓
表格数              0      2      0      2      0      多     多     多     多     少
写作质量 (1-5)      2      4      3      4      4      4      4      4      4      4
分析深度 (1-5)      2      3      2      3      5      4      4      4      5      3 ↓
引用系统可靠性      1      3      2      1      3      3      3      3      4      3
Handoff leaks       0      0      0      0      0      0-6    0      0-6    0      2
Dup cites           0      0      0      0      0      9-16   20     5-13   5      3
成本 ($)           ~2.8   —      —      0.39   0.66   0.85   1.12   7.34   19.61  14.77
```

**观察**：
1. **写作质量在 04-27 后趋于平台期（4/5）**——prompt 优化的边际收益递减
2. **分析深度在 04-28 达到峰值（5/5）**——mRNA-LNP 机制报告展示了最深层的原创分析
3. **引用数和 library 大小高度波动**——同一配置下方差极大（04-29 系列：47-69 refs）
4. **成本在 05-07 后爆炸**——与 DeepSeek section-by-section 强相关
5. **工程 bug 持续累积**——从 04-28 引入到 05-12 从未修复

---

## 第三部分：综合分析与改进建议

### 3.1 核心洞察

**洞察 1：DR 的质量上限不在 LLM 写作能力，而在搜索覆盖率和工程可靠性。**

从 04-27 开始，写作质量已稳定在 4/5 水平。LLM（DeepSeek R1 / v4-flash）的学术写作能力足以产出"需要人类修改但骨架可用"的综述。但搜索覆盖率（33-84 refs vs 综述期刊期望的 100-300 refs）和工程 bug（引用映射、handoff leak、revision mismatch）是持续的质量瓶颈。

**洞察 2：同一配置下的方差极大，DR 产出的"可重复性"低。**

04-27 同一天两次运行产出 7,706 vs 11,360 词，33 vs 50 refs。04-29 四次运行（同一 topic）产出 6,289-15,724 词，38-69 refs。这种方差使得"质量保证"变得困难——用户无法预知这次运行会是好还是差。

**洞察 3：规则的副作用比预期严重，需要"规则-指标-行为"三角验证。**

R15 规则（each ctx once）→ 指标改善（unique ctx count 增加）→ 行为恶化（chunk hopping）。任何新规则引入后，必须验证 agent 的实际行为是否与规则意图一致，而不是只看表面指标。

**洞察 4：成本-质量关系非线性，最佳性价比在 $0.5-$1.0 区间。**

$0.39 → $19.61 的 50 倍成本增长只换来 ~2 级质量提升。如果目标是"可用的综述草稿"而非"可直接提交的论文"，$0.5-$1.0 区间（04-29 系列）已经足够。

**洞察 5：中文报告质量稳定高于英文报告，尤其在用户专业领域。**

03-29 和 03-30 的中文报告在结构、表格、写作质量上均优于同期英文报告。这可能与 LLM 的中文学术语料、用户领域知识注入质量、或中文学术写作的约束更容易满足有关。

### 3.2 改进建议——按优先级排序

#### P0：必须修复的工程 bug（直接影响可用性）

1. **Revision per-section matching**（~30 行）：当前 all-or-nothing section count 检查导致 revision 被整体丢弃。改为按标题模糊匹配（Levenshtein 或 normalized 前缀），匹配到的 section 替换，未匹配的保留原文。这是 05-12 回归的最大贡献因素——reviewer 发现的 CRITICAL 修复被全部废弃。

2. **Handoff note strip**（~3 行）：在 `assembleReport()` 中 strip 所有 `## Handoff` 开头的 heading 及其内容。从 04-28 到 05-12 持续出现，14 份报告中 5 份受影响。

3. **Duplicate citation merge**（~5 行）：`[N][N]` → `[N]`，在 `remapCitations()` 后处理。每份报告都有 3-20 个 dup cites。

#### P1：搜索覆盖率提升（解决根本瓶颈）

4. **Evaluator corpus 阈值提升**（~2 行）：从 `sq×5=30` 提升到 `sq×12=72`。05-12 的 48 papers 就不会通过，会触发 Round 2。历史数据表明同 topic 平均产出 ~200 papers。

5. **R15 修正：从 "each ctx once" 改为 "prefer uncited papers"**（~5 行）：当前规则让 writer 在同一论文的不同 chunk 间跳跃（89 ctx → 27 papers）。修改为："Each [ctx-xxx] should appear at most once AND you should prefer citing papers not yet cited elsewhere in the report. Before re-citing a paper that has already been cited in another section, use search_library with different keywords to find an alternative independent source."

6. **搜索轮次增加**：当前 Researcher 每个 sub-question 搜 2-3 轮。对于综述级 DR（不是快搜），应允许 4-5 轮，包括 citation traversal（`get_references`）。

#### P2：写作质量进一步提升

7. **Reviewer D5 Writing Quality 维度实施**：05-11 设计文档中已完整设计但未实施。包括 AI-telltale 词检测、标点违规、句式检查、修饰语堆叠、术语一致性。

8. **Methods 章节自动生成**：从 trace 数据自动生成 "Search Strategy and Selection Criteria" 章节。DR 的搜索过程完全可追溯（provider、query、过滤），这是比人工综述更透明的优势。

9. **原创分析框架引导**：在 outline generation prompt 中要求至少包含一个原创分析框架（decision tree / comparison matrix / translational readiness assessment），而非纯文本目录式结构。04-28 的 mRNA-LNP 报告展示了这种能力（efficiency-safety-immunogenicity trilemma），应该成为标准而非偶然。

10. **单一研究泛化检测**：当结论基于单一研究时，Writer 必须显式标注研究条件并加限定语。DA-CRITICAL-1（mRNA > RNP 泛化基于 Walther 2024 一项研究）是典型案例。

#### P3：成本优化

11. **按角色分模型**：Coordinator/Evaluator 用便宜模型（flash），Writer 用强模型（R1），Researcher 用中档。05-08 $19.61 的成本中 Writer 占 58%，但 Researcher 的 search 工作不需要强推理能力。

12. **topK 降低 + 摘要模式**：Writer `search_library` 的 topK 从 8-15 降到 5，或使用 summary 模式而非全文 chunk。05-07 分析显示 Writer 单 step input 最高 265K tokens。

#### P4：方差控制

13. **固定回归集**：选 20-30 个 query，记录预期命中的核心论文（如 CRISPR + NTLA-2001/Gillmore/An 2024 必须出现）。每次管线变更后跑回归集，防止 05-12 式的覆盖率崩塌。

14. **最低门槛 gate**：在 assembleReport 前检查 (1) unique papers ≥ 40，(2) 无空 section，(3) top-5 citation concentration < 35%。不满足则拒绝产出并 log 原因。

### 3.3 实施优先级矩阵

| 改进项 | 代码量 | 影响 | 风险 | 优先级 |
|--------|--------|------|------|--------|
| Revision per-section matching | ~30 行 | 直接恢复被丢弃的修复 | 低 | **P0** |
| Evaluator 阈值提升 | ~2 行 | 防止小 library 通过 | 零 | **P0** |
| Handoff note strip | ~3 行 | 消除每份报告的噪声 | 零 | **P0** |
| R15 修正 (prefer uncited papers) | ~5 行 | 增加论文多样性 | 需验证 | **P1** |
| Dup citation merge | ~5 行 | 消除格式问题 | 零 | **P1** |
| Methods 章节自动生成 | ~50 行 | 提升学术规范性 | 中 | **P2** |
| Reviewer D5 | ~25 行 prompt | 写作质量 enforcement | 需验证 | **P2** |
| 按角色分模型 | 配置变更 | 成本降 50-70% | 需测试 | **P3** |
| 固定回归集 | ~100 行 | 防止未来回归 | 低 | **P3** |
| 最低门槛 gate | ~20 行 | 防止低质量产出 | 低 | **P4** |

---

## 第四部分：代码变更-讨论-产出关联分析

### 4.1 完整代码变更时间线（38 commits touching DR）

```
Phase 1: 基础架构 (03-25 ~ 03-29)
  04e21fd  LLM summarizer role + context-aware read_paper compression
  c82d4a3  fix: don't propagate internal timeout as user abort
  3e30af2  Stage 1 prompt optimization + semantic evidence blocks
  6157c6d  Stage 2 event persistence + user checkpoints + tool isolation
  830b516  Stage 3 — todo-driven agent handoff + Extended CoVe
  917e362  Stage 4 — multi-phase Writer pipeline + early stop
  → 产出：03-26 baseline (2,056 words) → 03-30 (4,497 words, +119%)

Phase 2: 管线重写 (03-30 ~ 04-01)
  58fee39  Writer pipeline rewrite — evidence registry, parallel sections, no-hallucination guard
  703a35c  prompt rewrite — 55% token reduction, JSON examples, phase separation
  e0f8d65  DR pipeline overhaul — remove fact extraction, threshold compaction, evidence handoff
  → 重大架构变更：去掉了"事实提取+跨源去重"（Stage 4 原计划），改为直接传 evidence chunks

Phase 3: 首次完整验证 + Bug 修复 (04-27)
  6698507  context compaction redesign + ModelCapabilities aliases
  → 产出：04-27-06:08 (7,706 words, 33 refs, $0.39) — 引用映射 bug 暴露
  → 讨论：模拟审稿 36/100 全票 Reject，"深度比广度重要"（用户洞察）
  → 关键对话 (session 903faeca)：
    - 用户："看看之前的baseline调查报告" → 建立 baseline 对比机制
    - compaction bug (tool_calls 拆分) 发现并修复
    - DeepSeek context window 131K→1M 发现并修正

Phase 4: Writer Pipeline v2 + 写作规则 (04-28 ~ 04-29)
  62df0f2  Writer Pipeline redesign — sequential writing + independent reviewer + synthesis rules
  220dce4  Writer Pipeline v2 — handoff isolation + revision agent loop + writing rules
  → 产出：04-28-10:36 (10,744 words, 分析深度峰值) → 04-29-15:00 (15,724 words, library 峰值 323)
  → 关键对话 (session b70c9a09, 04-28)：
    - 用户："质量更重要，1小时节省一周工作"
    - 讨论了综合写作 vs 描述写作的 12 条规则
    - Writer 重写为全新 pipeline
  → 关键对话 (session bd2d34fd, 04-29)：
    - DR E2E 持续监控（5 分钟 cron 检查进度）
    - handoff note 泄漏问题发现："system prompt 不再全局禁止 handoff"
    - 用户："规则是不是每条配一个从人类论文中摘取的好例子更好" → 只给 3-5 条关键规则配例子
    - 讨论 audit 分母设计问题（搜索利用率 vs 引用完整性）

Phase 5: 架构重构 (04-30 ~ 05-01)
  5517a3b  library-as-tag data model refactor
  a13b5e6  unify OCR/HTML post-processing + chunk-based read_paper navigation
  → 产出：04-30-16:05 (12,284 words, library 从 323→138) — 计数方式变化
  → 关键对话 (session edabe3bd, 04-30)：
    - 用户："reindex 只是重新嵌入吧" → 确认不走 projectRegions
    - 讨论 55 个巨型 chunk 问题（table/lexical_text 无长度上限）
    - handoff 传递机制讨论："只有第一个拿到 evaluator handoff"

Phase 6: Prompt 强化 + 成本爆炸 (05-07 ~ 05-09)
  bda88df  evidenceRegistry shared across all phases + strip hallucinated citations
  cbc2be3  extract all DR inline prompts to Prompts.ts
  ec8143d  strengthen DR prompts (outline, coordinator, researcher, writer R14)
  7a0848e  strengthen DR writer anti-AI-telltale rules
  → 产出：05-07-07:27 (16,377 words, $7.34) → 05-08-17:39 (23,544 words, 84 refs, $19.61)
  → 成本 7x → 50x 爆炸，根因：DeepSeek section-by-section + 强化 prompt 增加推理量
  → 05-07-13:12 (nanomedicine, CN, 5,206 words, $14.78) — 空 section + 6 handoff leaks
    说明 section-by-section 在不同 topic 上的鲁棒性不足

Phase 7: 写作纪律引入 → 回归 (05-11 ~ 05-12)
  7dbb7c2  writing quality rules — citation discipline, diversity checks, evidence scoping
  → 关键对话 (session c2904f7e, 05-11)：
    - 用户："这就是我和AI改了半天之后的成品，那个规则是总结出来的"
    - RP writing_rules_summary.md — 从实际修改中踩坑提炼的 8 大类规则
    - 决定注入 DR 全链路 prompt（Writer + Reviewer + Evaluator + Coordinator + Researcher）
  → 产出：05-12-11:55 (12,966 words, 27 refs, library 48) — 回归
  → 根因分析 (session 1e1cc1c8, docs/research/2026-05-12-dr-quality-regression-investigation.md)：
    - R15 "each ctx once" 副作用：89 ctx → 27 papers (chunk hopping)
    - Researcher "≥8 from ≥4 independent groups" 让 candidates 从 159→79
    - Evaluator 阈值 sq×5=30 太低
    - Revision all-or-nothing 丢弃修复
```

### 4.2 关键讨论与决策的因果链

#### 因果链 1：模拟审稿 → 深度 vs 广度 → Writer Pipeline v2

**起点**（04-27, session 1d40f6c5）：模拟审稿 5 位全票 Reject (36/100)。

**用户关键洞察**："你觉得写 review 是广度更重要呢，还是深度？" — 我回答"深度"，用户同意。论据：论文从 33 涨到 50 (+52%) 但评分只涨 5 分。审稿人批评的不是"引用太少"，而是"堆砌了 50 篇但没提取出设计原则"。

**决策**：下一步优先改 Writer prompt 的分析深度 (P2)，而不是继续扩大搜索范围。

**执行**（04-28, `62df0f2` + `220dce4`）：Writer Pipeline v2 — sequential writing + independent reviewer + synthesis rules。

**结果**：04-28 mRNA-LNP 报告达到分析深度峰值 (5/5)——提出了 "endosomal escape ceiling paradox" 和 "efficiency-safety-immunogenicity trilemma" 等原创框架。**验证了"深度优先"决策的正确性**。

**副作用**：引入 handoff leak bug。04-28-17:53 是首次出现 6 个 handoff leaks 的报告。此 bug 持续 14 份报告从未修复。

#### 因果链 2：写作规则从 RP 到 DR

**起点**（05-11, session c2904f7e）：用户分享了 `writing_rules_summary.md`，来自和 AI 修改 RP（Research Proposal）论文时逐条踩坑总结的 8 大类规则。

**用户关键洞察**："这就是我和AI改了半天之后的成品，那个规则是总结出来的"——规则不是凭空设计的，是实战踩坑产出。

**对照分析**：将 RP 规则与 DR Writer 已有的 14 条规则逐条对比，发现 ~90% 已覆盖，10 条未覆盖（数值范围、技术名词所有格、缩略形式、过度概括等）。

**决策**：注入未覆盖的规则到 DR 全链路 prompt + 新增 R15 citation discipline + Reviewer D5。

**执行**（05-12, `7dbb7c2`）：5 个改动同时实施。

**结果**：回归。27 refs (从 84 崩塌)。R15 "each ctx once" 的 Goodhart's Law 效应 + evaluator 阈值太低 + revision all-or-nothing = 三个独立根因叠加。

**教训**：多条规则同时引入时，无法定位哪条规则导致了回归。应该逐条引入并 A/B 测试。

#### 因果链 3：成本爆炸的根因

**起点**（04-27, $0.39）：DeepSeek v4-flash 全角色，1M context 不触发 compaction。

**Phase 1 变化**（05-07, $7.34）：DeepSeek section-by-section writing 首次测试。每个 section 是独立的 agent loop，系统消息 + evidence context 重复注入。7 个 section × 完整系统 prompt ≈ 7 倍 input tokens。

**Phase 2 变化**（05-08, $19.61）：prompt 强化（`ec8143d`, `7a0848e`）增加了写作规则和 anti-AI 规则的长度，每个 section writer 的 system prompt 从 ~2K tokens 增长到 ~4K tokens。加上更多的 search_library 调用（每 section 平均 8-15 次），Writer total input 达到 9.3M tokens。

**用户相关讨论**（04-28, session b70c9a09）："质量更重要，1 小时能节省一周工作"——用户明确表示成本不是首要约束。但 $19.61 / 次的成本在规模化使用时不可持续。

**关联**：Writer phase 占总 token 的 58%（来自 `docs/plans/2026-05-07-writer-context-bloat-analysis.md`）。成本优化的核心在 Writer，不在 Researcher/Evaluator。

### 4.3 运行时行为模式观察

#### 模式 1：搜索覆盖率 vs 引用数的脱耦

| 阶段 | Library 大小 | 实际引用 | Coverage |
|------|------------|---------|----------|
| 04-27-06 | 40 | 33 | 83% |
| 04-29-04 | 301 | 69 | 23% |
| 05-08-17 | 182 | 84 | 46% |
| 05-12-11 | 48 | 27 | 56% |

Library 大小和引用数不成正比。04-29 有 301 篇 library 但只引了 69 篇 (23%)——说明 Writer 的 search_library 选择性很强，大 library 不等于多引用。05-12 library 只有 48 但 coverage 56%——说明小 library 下 writer 被迫引用更高比例的论文。

**启示**：Library 大小 > 100 是必要条件（提供选择空间），但引用数主要由 Writer 的搜索行为和写作策略决定。

#### 模式 2：Handoff leak 的间歇性

Handoff leak 在 14 份 Writer Pipeline v2 报告中出现了 5 次（04-28-17:53, 04-29-09:28, 05-07-13:12, 05-12-11:55 有 2 处），但另外 9 份没有。

根因是模型行为的不确定性：prose step 是否会同时输出正文和 handoff note 取决于模型当时的 attention 分配。system prompt 里的"不要输出 handoff"在 ~64% 的情况下有效，但 ~36% 的情况下模型仍然输出了。

**关联**（04-29, session bd2d34fd）：讨论了"模型不知道 handoff 存在就不会提前写"——但 system prompt 里包含了 handoff 的概念（"OVERRIDE the earlier output-format restriction"），attention 机制会将其混入 prose 输出概率分布（教训 #55）。

#### 模式 3：同一配置下的方差

04-27 同一天两次运行：7,706 vs 11,360 词，33 vs 50 refs。
04-29 同一天四次运行：6,289-15,724 词，38-69 refs。

这种方差**不是** bug——是 LLM agent 系统的固有特征。Researcher 的搜索策略、search_online 返回的候选论文、fulltext acquisition 的成功率（取决于 paywall/API 可用性/网络延迟）都是随机变量。

**用户相关讨论**（04-29, session bd2d34fd）：5 分钟 cron 监控 DR 进度，观察到不同 researcher agent 的完成时间差异大（326s ~ 618s），fulltext acquisition 成功率波动。

### 4.4 Prompt 演进的核心节点

#### 节点 1：Stage 1 Prompt 优化 (`3e30af2`, 03-28)

- Coordinator 从通用指令改为 structured landscape survey + sub-question decomposition
- Writer 从"write a report"改为 13 条 writing rules + section-by-section generation
- Evaluator 从"is this sufficient?"改为 Extended CoVe（evidence 验证 + 自信度评估）

**效果**：报告从截断的 2,056 词升至 4,497 词。Todo 工具（Stage 3, `830b516`）是最大的单一质量杠杆。

#### 节点 2：Prompt 55% 压缩 (`703a35c`, 03-30)

去掉冗余示例和重复说明，JSON 格式化，prompt token 减少 55%。

**效果**：不影响质量但减少成本和 compaction 触发频率。

#### 节点 3：Writer Pipeline v2 写作规则 (`220dce4`, 04-29)

引入 12 条综合写作规则（来自 04-28 session 的调研），包括：
- Lead with insight, not chronology
- 矛盾处理：present opposing findings together
- 表格要求：comparison table for ≥3 items being compared
- 证据加权：weight by study design + recency

**效果**：04-29 系列报告分析深度跃升。对比表格从 0 变为标配。

#### 节点 4：Anti-AI-telltale 规则 (`7a0848e`, 05-09)

从 RP writing_rules_summary.md 和 superpowers skills (academic-ai-decontaminator) 整合：
- 37 个 AI 黑名单词（leverage, delve, elucidate...）
- 标点限制（只允许逗号和句号，禁止破折号和分号）
- 句长控制（≤30 词）
- 修饰语堆叠检测

**效果**：写作质量在 4/5 维持稳定，但未明显提升到 5/5。原因推测：anti-telltale 规则防止退化但不主动提升——写作质量的天花板在 LLM 本身的学术写作能力。

#### 节点 5：R15 Citation Discipline (`7dbb7c2`, 05-12)

新增：
- "Each [ctx-xxx] should appear AT MOST ONCE in the entire report"
- Researcher 目标从 ≥5 改为 ≥8 from ≥4 independent groups
- Evaluator 多样性审计 + corpus 门槛 sq×5

**效果**：回归。Goodhart's Law 生效——agent 优化了 unique ctx count 指标但牺牲了 unique paper count（真实目标）。

## 附录：DR 报告完整索引

| # | 文件 | 日期 | 主题 | 语言 | 词数 | 引用 | Library | 成本 | 关键特征 |
|---|------|------|------|------|------|------|---------|------|---------|
| 1 | dr-report-2026-03-26-baseline.md | 03-26 | CRISPR delivery | EN | 4,500 | 22 | 22 | ~$2.80 | 基线 |
| 2 | dr-report-2026-03-29-10-54.md | 03-29 | GLP-1RA CV protection | CN | 6,000 | 17 | 17 | — | 首份中文，质量优 |
| 3 | dr-report-2026-03-30-04-47.md | 03-30 | CRISPR delivery | EN | 4,800 | 17 | 17 | — | Evidence gaps 暴露 |
| 4 | dr-report-2026-03-30-09-07.md | 03-30 | GLP-1RA T2DM | CN | 6,500 | 12 | 12 | — | References 最规范 |
| 5 | dr-report-2026-04-27-06-08.md | 04-27 | CRISPR delivery | EN | 7,706 | 33 | 40 | $0.39 | 优化后首版，引用映射 bug |
| 6 | dr-report-2026-04-27-10-28.md | 04-27 | CRISPR delivery | EN | 11,360 | 50 | 50 | $1.26 | 同日第二版，更全面 |
| 7 | dr-report-2026-04-28-10-36.md | 04-28 | mRNA-LNP mechanisms | EN | 10,744 | 41 | 158 | $0.66 | 分析深度最高 |
| 8 | dr-report-2026-04-28-17-53.md | 04-28 | CRISPR delivery | EN | 6,289 | 38 | 283 | $0.73 | 首次 handoff leak |
| 9 | dr-report-2026-04-29-04-23.md | 04-29 | CRISPR delivery | EN | 12,482 | 69 | 301 | $0.85 | 峰值 refs（低成本期） |
| 10 | dr-report-2026-04-29-09-28.md | 04-29 | CRISPR delivery | EN | 11,839 | 58 | 251 | $0.90 | FUS 脑部章节 |
| 11 | dr-report-2026-04-29-15-00.md | 04-29 | CRISPR delivery | EN | 15,724 | 69 | 323 | $0.89 | 峰值词数+library（低成本期） |
| 12 | dr-report-2026-04-30-16-05.md | 04-30 | CRISPR/LNP | EN | 12,284 | 67 | 138 | $1.12 | library-as-tag 后首版 |
| 13 | dr-report-2026-05-07-07-27.md | 05-07 | CRISPR delivery | EN | 16,377 | 66 | 155 | $7.34 | DeepSeek 首版 |
| 14 | dr-report-2026-05-07-13-12.md | 05-07 | 纳米药物肿瘤靶向 | CN | 5,206 | 41 | 142 | $14.78 | 空 section + 6 handoff leaks |
| 15 | dr-report-2026-05-08-17-39.md | 05-08 | CRISPR delivery | EN | 23,544 | 84 | 182 | $19.61 | **峰值质量** |
| 16 | dr-report-2026-05-12-11-55.md | 05-12 | CRISPR delivery | EN | 12,966 | 27 | 48 | $14.77 | **回归**：3 根因叠加 |
