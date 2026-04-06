# 开源项目领域知识蒸馏

**日期**：2026-04-05
**来源**：两轮共 14 个 subagent 从 20+ 开源项目的 SKILL.md / prompt / 代码 docstring 中提取，去重合并
**目的**：按 CiteMine 组件归档可用的领域知识，指导 Writer/Evaluator/Researcher prompt 改进和 Domain DB 集成

> 这些知识来自学术界几十年的方法论积累，沉淀在开源 prompt 中。代码价值为零，领域知识价值高。
> 使用原则（教训 #12 修订版）：二值不变量用代码强制，质量判断用 prompt 引导，两者协同。

> **⚠️ 重要：本文档是蒸馏摘要，非权威来源。** 每条知识均标注了源文件路径和行号（见末尾"信息来源与本地引用"section）。**实际使用某条知识时，务必查阅 `docs/research/refs/` 下对应的原始文件再次确认**——蒸馏过程中存在 3 处已修正的归因错误（Farquhar 公式/Reviewer 阅读优先级/Section 5 部分结构），不排除仍有未发现的简化或失真。原始文件是 shallow clone 的完整仓库，包含完整上下文、代码示例和注意事项，本文档只保留了核心要点。

---

## 一、Writer 可用知识

### 1.1 文献综述核心理念（来源：`lit-review/skill.md` L15-17）

**综述是论证（argument），不是总结（summary）。** 每个段落有且只有一个任务：推进论证、提供证据、或过渡。描述某篇论文但不连接到论证的段落应删除。空间按论证重要性分配，非按发表时间或引用数。

**研究空白必须从逻辑中浮现，而非声称。** "Nobody has studied X" 几乎总是错的，也总是无说服力的。可信的 gap 是读者在读完分析后能自然看到的逻辑必然。诚实承认邻近工作，精确说明什么尚未被整合。

**段落清晰度 5 项自检**：
1. 这段有且只有 ONE explicit message？
2. 首句是否点题（topic sentence）？
3. 所有关键术语是否无需额外上下文即可理解？
4. 句间关系是否明确（因果/对比/推论/细化）？
5. Reverse outlining：thesis → topic sentences → evidence → 双向检查映射

### 1.2 引用技法（来源：`lit-review/skill.md` L240-244）

**Parenthetical over narrative**（核心规则）：
- BAD: "Hsing (2010) argued that local governments compete for land rents."
- GOOD: "Local governments compete fiercely to capture land rents (Hsing, 2010)."
- 只有当学者引入了独特概念时才以其为主语

**Citation clustering**：多源支持同一论点时聚类 `(Wang et al., 2009; Liu et al., 2010; Hao et al., 2011)`，信号共识且保持行文流畅。逐篇描述（"A studied X. B studied Y. C studied Z."）是弱综述的标志。

**Related work 按方法论组织，非逐篇描述**：
- GOOD: "One line of work uses X [refs] whereas we use Y because..."
- BAD: "Smith et al. did A. Jones et al. did B."

### 1.3 过渡写法（来源：`lit-review/skill.md` L248-249）

**过渡是论证，不是连接词**：
- BAD: "Moving on to the next topic..."
- GOOD: "This framework was powerful, but it carried an implicit assumption that..."

每个过渡推进论证而非标示话题切换。

### 1.4 Section 结构模板（来源：`lit-review/skill.md` L214-230，部分为合成扩展）

**综述 section 内部结构**（⚠️ 合成内容——基于 [`lit-review/skill.md` L214-230](refs/lit-review/lit-review/skill.md) 的 3 部分结构扩展而来，原文为 "thesis statement → evidence → limitation/transition"）：
1. Opening topic statement (1-2 sentences): 本节覆盖什么、为何重要
2. Development arc (2-3 paragraphs): 按时间线或主题组织
3. Current state analysis (1-2 paragraphs): 主流方法、共识、争议
4. Critical evaluation (1 paragraph): 现有工作的局限
5. Closing transition (1-2 sentences): 桥接下一节或指出 gap

**综述整体结构**：Opening (anomaly/puzzle, ~10%) → Body sections (thesis→evidence→limitation/transition, ~70%) → Gap & Contribution (logically derived, ~20%)

**Outline-as-Evidence-Contract**（来源：`DeepScientist/src/skills/write/SKILL.md` L78-100）：

Outline 不是叙事草图——是绑定证据的合同。Approved outline 必须包含：
- `story`（叙事线）+ `research_questions`（具体研究问题）
- 每个 section 依赖哪些实验/分析结果
- 哪些证据进正文、附录、还是仅供参考
- `evidence_ledger.json`——证据到 section 的映射关系

如果 outline 缺少证据链接，先修 outline 再写正文。**"Do not draft first and promise to repair the paper contract later."**

写作阶段的核心理念："The write stage does not exist to make the quest sound finished. It exists to test whether the current evidence can support a stable narrative." 如果证据不完整/矛盾/太弱，正确输出是：explicit evidence gap / downgraded claim / route back to search——**not a polished fiction**。

**Abstract 4 要素公式**（[Sebastian Farquhar, DeepMind](https://sebastianfarquhar.com/on-research/2024/11/04/how_to_write_ml_papers/)）：
1. **What have you achieved?** — "We introduce/prove/demonstrate..."
2. **Why is this hard and important?** — 定位领域内的位置
3. **How do you do it?** — 含专业关键词的方法预告
4. **What evidence + most remarkable result?** — 关键定理或最突出的实验数字

通常展开为 ~5 句。删掉所有泛泛开头（"Large language models have achieved remarkable success..."）。

**Introduction 4 种开头变体**：
- V1: 小众任务——先定义任务再列应用
- V2: 熟悉任务——先列应用引出任务
- V3: 从宏观到具体
- V4: 开篇暴露挑战（展示先前方法的失败）

### 1.5 去 AI 味（来源：`awesome-ai-research-writing/README.md` L426-480）

**英文词汇黑名单**：leverage, delve, tapestry, pivotal, underscore, nuanced, intricate, foster, landscape (抽象用法), testament, showcase, vibrant, profound, crucial, enduring, garner, interplay, additionally

**中文 AI 味表达黑名单**（来源：`awesome-ai-research-writing/README.md` L441-480，审计补充）：毋庸置疑、耦合内聚、不可磨灭的贡献、范式转移、颠覆性、深刻、切中要害、赋能、抓手、底层逻辑、打通闭环、沉淀、拉齐、对齐颗粒度

**结构特征**：强制三元组、em-dash 过度使用、-ing 分析尾巴（"highlighting the importance of..."）、"Not only X but also Y"、copula 回避（"serves as" 替代 "is"）、模糊归因（"experts argue" 无具体引用）

**人味标志**：有观点、承认不确定性、句子长短交替、适当使用第一人称、具体反应而非泛泛评价

**Anti-AI 写作评分**（5 维 50 分）：Directness / Rhythm / Trust（尊重读者智商）/ Authenticity / Density（识别可删内容）。< 35 分必须重写。

### 1.6 Journal 字数规范（来源：多 skill 综合）

| Journal Family | Abstract | Main text | Refs | Figures |
|---------------|----------|-----------|------|---------|
| Nature/Science/Cell | 150w | 2500w | 30 max | 6 max |
| IEEE/ACM | 200w | IMRaD | — | — |
| APA | 250w | IMRaD + Appendices | — | — |
| Economics (AER/QJE) | — | Model/Data/Results/Robustness | — | — |

### 1.7 论文图表美学规范（来源：`DeepScientist/src/skills/write/SKILL.md` L32-54）

**3 套 Morandi 色板**（低饱和学术风）：
- **mist-stone**（默认）：`#F3EEE8`, `#D8D1C7`, `#8A9199`
- **sage-clay**（method vs baseline 对比需强调色时）：`#E7E1D6`, `#B7A99A`, `#7F8F84`
- **dust-rose**（次要消融/辅助比较）：`#F2E9E6`, `#D8C3BC`, `#B88C8C`

**图表类型选择**（按论文主张决定）：
- 有序趋势 → line chart
- 少量分类端点比较 → bar chart
- 区间估计重要时 → point-range / dot plot
- 矩阵结构本身是结果时 → heatmap

**硬规则**：
- 白色背景、克制网格、最少装饰元素
- 禁止 rainbow/jet colormap、厚边框、装饰性渐变、阴影
- 连续色：顺序数据用 sequential muted，有正负的用 diverging + 中性中点
- 导出优先 vector（PDF/SVG），附一张 PNG 预览
- 尺寸适应单栏/双栏排版（文字缩放后仍可读）
- **区分"论文图"和"汇报图"**——不要把 dashboard 风格的彩色图表放进论文

---

## 二、Evaluator 可用知识

### 2.1 证据层级（来源：`LabClaw/skills/general/scientific-critical-thinking/SKILL.md` L239-247）

| Level | 研究设计 | 适用场景 |
|-------|---------|---------|
| I | 系统综述/Meta-analysis | 最高证据级别 |
| II | RCT | 干预效果（因果） |
| III | 前瞻性队列 | 风险因素、预后 |
| IV | 回顾性队列 / 病例对照 | 暴露-结局关联、罕见病 |
| V | 横断面 | 患病率、相关性 |
| VI | 病例报告/系列 | 新观察 |
| VII | 专家意见 | 最低证据级别 |

### 2.2 评估框架选择指南（来源：`LabClaw/skills/general/scientific-critical-thinking/SKILL.md` L250-267 + `ScienceClaw-beita/SCIENCE.md` L499）

| 框架 | 适用对象 | 目的 |
|------|---------|------|
| **RoB 2** | 单个 RCT | 5 域偏倚评估（随机化/偏离/缺失/测量/选择性报告） |
| **ROBINS-I** | 单个非随机研究 | 7 域偏倚评估 |
| **Newcastle-Ottawa** | 队列和病例对照 | 0-9 分（选择/可比性/结局） |
| **AMSTAR 2** | 系统综述 | 16 项方法学评价 |
| **GRADE** | 证据整体（跨研究） | 确定性：High/Moderate/Low/Very Low |

GRADE 是元框架：RCT 起点 HIGH，观察性起点 LOW，基于偏倚风险/不一致/间接性/不精确/发表偏倚 5 域升降级。

### 2.3 报告指南选择（来源：`LabClaw/skills/general/scientific-writing/SKILL.md` L219-235）

| 指南 | 研究类型 | 关键要素 |
|------|---------|---------|
| CONSORT | RCT | 流程图、随机化、盲法、ITT |
| STROBE | 观察性（队列/病例对照/横断面） | 22 项：设置、参与者、变量、偏倚 |
| PRISMA | 系统综述/Meta-analysis | 搜索策略、流程图、偏倚风险、森林图 |
| STARD | 诊断准确性 | 指标测试、参考标准、2×2 表、ROC |
| TRIPOD | 预测模型 | 开发 vs 验证、校准、区分度 |
| ARRIVE | 动物实验 | 物种、饲养、样本量论证、3Rs |

### 2.4 统计检验决策树（来源：`LabClaw/skills/general/statistical-analysis/SKILL.md` L89-106 + `statistics/SKILL.md` L7-21）

**两组比较**：
- 连续 + 正态：独立 t 检验（非正态：Mann-Whitney U）
- 配对 + 正态：配对 t 检验（非正态：Wilcoxon 符号秩）

**三组+比较**：
- 连续 + 正态：One-way ANOVA + Tukey（非正态：Kruskal-Wallis + Dunn）
- 配对：重复测量 ANOVA（非正态：Friedman）

**分类**：Chi-square 或 Fisher's exact（任一格 < 5）
**生存**：Kaplan-Meier + log-rank；调整后：Cox 比例风险
**预测**：线性回归（连续）/ 逻辑回归（二元）

**假设验证 checklist**：
- 正态性：Shapiro-Wilk (n<50) / K-S (n>50) / Q-Q plot
- 方差齐性：Levene's test
- 比例风险（Cox）：Schoenfeld 残差

**多重比较校正选择**：
- Bonferroni：保守，少量比较
- Holm-Bonferroni：阶梯式，更宽松
- Benjamini-Hochberg FDR：大量比较（基因组学/蛋白组学）
- Tukey HSD：ANOVA 后所有配对

**效应量 benchmark**：

| 指标 | Small | Medium | Large |
|------|-------|--------|-------|
| Cohen's d | 0.2 | 0.5 | 0.8 |
| Pearson r | 0.1 | 0.3 | 0.5 |
| Odds Ratio | 1.5 | 2.5 | 4.3 |
| η² (partial) | 0.01 | 0.06 | 0.14 |

### 2.5 常见统计陷阱（来源：`LabClaw/skills/general/statistical-analysis/SKILL.md` + `scientific-critical-thinking/SKILL.md`）

- P-hacking：多种方式测试直到显著
- HARKing：事后假设包装为预设
- 混淆统计显著与实际重要（p<0.05 ≠ 有意义的效应）
- 不报告效应量 + CI
- 误解 p 值（它不是假设为真的概率）
- "Trend toward significance"（p>0.05）无意义
- Post-hoc power analysis 不推荐，用 sensitivity analysis
- 无证据 ≠ 反面证据

### 2.6 Claim-Evidence 对齐检查（来源：`Research-Paper-Writing-Skills/` README）

每个主要主张必须映射到实验证据：
```
Claim: [具体主张]
Evidence: [表/图/统计/引用]
Status: supported | needs evidence | unsupported
```
Abstract/Introduction 中的承诺必须在 Results 中兑现。

### 2.7 拒稿 Top 原因（来源：`LabClaw/skills/general/scientific-writing/SKILL.md` L591-599）

1. 统计不当/不完整
2. 过度解读/无支撑的结论
3. 方法描述不清（不可复现）
4. 样本小/偏/不当
5. 写作质量差
6. 文献综述不充分
7. 图表不清
8. 未遵循报告指南

### 2.8 ScholarEval 8 维评分（来源：`ScienceClaw-beita/SCIENCE.md` L569-583）

| 维度 | 权重 |
|------|------|
| Rigor | 25% |
| Impact | 20% |
| Novelty | 15% |
| Reproducibility | 15% |
| Clarity | 10% |
| Coherence | 10% |
| Limitations | 3% |
| Ethics | 2% |

Accept >= 0.75, Minor revision >= 0.60, Major revision >= 0.40, Reject < 0.40

### 2.9 Reviewer 阅读优先级

> "Tons of people read the title, many read the abstract, some read the introduction/skim the figures, and occasionally they read the whole thing." — [Neel Nanda](https://www.lesswrong.com/posts/eJGptPbbFPZGLpjsp/) (2025)

实操启示：Title → Abstract → Introduction/Figures → Methods（仅感兴趣时）→ Appendix（极少）。Nanda 建议在 abstract、intro、figures、其余部分上各花大致相等的时间——因为每层的"读者数 × 阅读时间"大致相等。

**如果 abstract + intro 没说服，methods 永远不会被看到。**

### 2.10 Review ≠ Write ≠ Rebuttal 三分离（来源：`DeepScientist/src/skills/review/SKILL.md` L9-16）

三个阶段做的事完全不同，不应混为一体：
- **Write**：把已接受的证据转化为叙事——"turns accepted evidence into a narrative"
- **Review**：独立、怀疑性、证据导向的审计——"audits that narrative like a harsh but constructive expert reviewer"
- **Rebuttal**：回应已存在的外部审稿人压力——"responds to concrete external reviewer pressure"

Review 的产出不是"改得更好"，而是：(1) 识别核心主张和最可能的拒稿理由，(2) 审计新颖性/价值/严谨性/清晰度/证据充分性，(3) 产出具体修订计划，(4) 仅在论文确实需要更多证据时才产出补充实验 TODO。

**"Do not treat 'looks polished' as 'is defensible'."**

CiteMine 可参考：当前 Evaluator 同时做"评估证据充分性"和"评估写作质量"——可以考虑拆分为 evidence audit（代码层 gate）和 narrative review（prompt 层质量判断）。

### 2.11 Meta-Analysis 解读知识（审计补充）

来源：`ScienceClaw-beita/skills/meta-analysis/SKILL.md` L28-37, L209-221

**效应量类型选择**：

| 结局类型 | 效应量 | 用于 |
|---------|--------|------|
| 连续（不同量表） | SMD (Cohen's d / Hedges' g) | 跨研究比较均值差 |
| 连续（同一量表） | Mean Difference (MD) | 同一测量指标 |
| 二元 | Odds Ratio (OR) | 病例对照 |
| 二元 | Risk Ratio (RR) | 队列/RCT |
| 二元 | Risk Difference (RD) | 绝对风险降低 |
| 生存 | Hazard Ratio (HR) | Cox 模型 |
| 相关 | Fisher's z | 相关性研究 |

**I² 异质性解读**（Writer 引用 meta-analysis 时必须注意）：

| I² | 含义 | Writer 措辞建议 |
|----|------|---------------|
| 0-25% | 低异质性 | "consistent evidence across studies suggests..." |
| 25-50% | 中等异质性 | "evidence generally supports..., though with some variation" |
| 50-75% | 显著异质性 | "findings are mixed, with substantial variation across studies" |
| 75-100% | 高异质性 | "evidence is highly inconsistent — interpret pooled estimate with caution" |

I² > 50% 时应调查来源：亚组分析（按研究设计/人群/剂量分层）、meta-regression、敏感性分析（leave-one-out）。

**发表偏倚检测**：Egger's test（p<0.10 = 显著不对称）、Begg's rank correlation、trim-and-fill（估算缺失研究后重新计算合并效应）。最少 5-10 个研究才能可靠解读漏斗图。

**Meta-analysis 报告标准**：k（研究数）、N（总样本）、合并效应 + 95% CI、Q（df, p）、I²、τ²、模型类型（fixed/random + 理由）、发表偏倚评估、森林图+漏斗图。

---

## 三、Researcher 可用知识

### 3.1 搜索优先级和 Fallback 链（来源：`ScienceClaw-beita/SCIENCE.md` L143-153）

**数据库优先级**：
1. **OpenAlex**：最可靠，250M+ works，加 `mailto=` 参数进 polite pool（10x rate limit）
2. **Semantic Scholar**：最佳相关性排序，TLDR，`influentialCitationCount` 质量信号
3. **Europe PMC**：生物医学首选（替代 PubMed，避免 GFW/TLS 问题）
4. **CrossRef 不适合搜索**——相关性排序差。仅用于 DOI 元数据补全

**Fallback 链**：

| 主要 | Fallback 1 | Fallback 2 | Last Resort |
|------|-----------|-----------|-------------|
| OpenAlex | Semantic Scholar | Google Scholar | arXiv |
| Europe PMC | OpenAlex (bio filter) | Semantic Scholar | CrossRef DOI |
| UniProt | NCBI Gene/Protein | Ensembl | STRING |
| ChEMBL | PubChem | DrugBank | Open Targets |
| Full text (Jina) | S2 PDF | arXiv PDF | Abstract only + 标注 |

### 3.2 Rate Limits（来源：`ScienceClaw-beita/SCIENCE.md` L246 + `skills/pubmed-database/SKILL.md` L153-156）

| 数据库 | 限制 |
|--------|------|
| Semantic Scholar | 100 req/5min（无 key）, 1/sec（有 key） |
| OpenAlex | 10 req/sec（with mailto） |
| arXiv | ~1 req/3sec |
| PubMed E-utilities | 3/sec（无 key）, 10/sec（有 key） |
| ClinicalTrials.gov | ~50 req/min |
| Open Targets | 10 req/sec |
| PubChem | 5 req/sec, 400/min |

### 3.3 PubMed 搜索技巧（来源：`ScienceClaw-beita/skills/pubmed-database/SKILL.md` L64-82）

**MeSH + 子标题精确检索**：`diabetes mellitus, type 2[mh]/drug therapy`
- `[mh]` 自动扩展到下位词，`[mh:noexp]` 精确匹配
- `[majr]` 仅主要主题
- `[tiab]` 标题+摘要自由文本
- `[1au]` 第一作者
- `free full text[sb]` 全文可用过滤

**PICO 框架**：Population[mh] AND Intervention[nm] AND Outcome[tiab] AND study_type[pt]

**出版类型过滤**：`systematic review[pt]`, `randomized controlled trial[pt]`, `meta-analysis[pt]`, `case reports[pt]`, `guideline[pt]`, `genome-wide association study[pt]`

**大结果集处理**：`usehistory=y` + `#N` 引用组合搜索（8 小时过期）

**ECitMatch 引用解析**：`journal|year|volume|page|author|key|` 格式 → PMID

### 3.4 雪球扩展协议（来源：`lit-review/skill.md` Phase 2）

1. 5-8 seed papers（用户提供 + 高被引）
2. Forward citations：谁引用了 seeds？
3. Backward references：seeds 引用了谁？
4. 近 3-5 年引用 seed 的论文
5. 挑战/质疑 seed 的论文
6. 目标 30-50 篇形成完整语料

### 3.5 查询拓宽顺序（来源：`ScienceClaw-beita/SCIENCE.md` 搜索策略综合）

结果不足时依次放宽：去掉日期过滤 → 去掉来源/地域过滤 → 去掉次要关键词 → 仅保留核心实体/主题

### 3.6 Research 任务最低阈值（来源：`ScienceClaw-beita/SCIENCE.md` L111-121）

| 任务类型 | 最少数据库 | 最少工具调用 | 需要全文 |
|---------|----------|-----------|---------|
| 快速问题 | 1 | 3-5 | 0 |
| 文献调研 | 3 | 20-40 | 2-3 |
| 综合综述 | 4 | 40-80 | 3-5 |
| 系统综述 | 5+ | 80+ | 5-10 |

### 3.7 Stuck Recovery（来源：`ScienceClaw-beita/SCIENCE.md` L136-141）

3 次相同失败后：诊断原因（API down? query 错误? rate limited?）→ 切 fallback 数据库 → 记录失败 → 推进到下一阶段。永远不在同一个失败方法上循环。

### 3.8 Target 消歧工作流（审计补充）

来源：`LabClaw/skills/literature/tooluniverse-literature-deep-research/SKILL.md` L24-47

搜索生物实体前必须先消歧：
1. 解析官方 ID（Ensembl gene ID / UniProt accession / NCBI Gene ID）
2. 收集所有同义词和别名
3. 检测命名冲突（如 "ACE" 既是基因名也是缩写）
4. 用精确 ID 而非自由文本进行检索

防止搜索"ACE inhibitors"时混入 ACE 基因的文献，或搜索"BRCA1"时遗漏用全名"breast cancer type 1 susceptibility protein"的论文。

### 3.9 跨源验证协议（来源：`ScienceClaw-beita/SCIENCE.md` L94-99）

1. 至少 2 个数据库搜索（真实 API 调用）
2. 至少 1 篇全文阅读（非 trivial 任务）
3. 至少 1 篇关键论文的引用链追踪（前向+后向）
4. 关键主张对一手数据库交叉验证
5. 显式检查矛盾证据

**领域交叉验证**：
- 基因/蛋白 → UniProt + NCBI + STRING
- 药物 → ChEMBL + PubChem + ClinicalTrials.gov
- 经济数据 → World Bank + FRED + IMF
- 临床主张 → 检查试验注册 + CONSORT/STROBE 合规

**验证判定**：SUPPORTED / PARTIALLY SUPPORTED / UNVERIFIABLE / CONTRADICTED / MISLEADING（技术上正确但上下文误导）/ CALCULATION ERROR（可重算）

### 3.10 PRISMA 操作流程（审计补充）

来源：`ScienceClaw-beita/skills/systematic-review/SKILL.md`（120 行，完整 7 步 pipeline）

DR 报告本质是一种 systematic review——PRISMA 操作流程可直接指导 DR 方法学节写作和搜索流程描述：

1. **Protocol**：PICO 框架定义研究问题 + 纳入排除标准 + 搜索策略预注册
2. **Multi-DB search**：至少搜索 PubMed/S2/arXiv + 补充引用链追踪。记录精确 query、日期、结果数
3. **Two-stage screening**：Title/Abstract 筛选 → Full-text 评估，记录排除原因
4. **Data extraction**：研究特征（设计/样本/随访）+ 人群/干预/对照 + 结局/效应量/CI
5. **Risk of bias**：按研究设计选择评估工具（RoB 2/ROBINS-I/Newcastle-Ottawa）+ GRADE 总体确定性
6. **Evidence synthesis**：如研究足够同质则做 meta-analysis（随机效应为默认）+ 异质性评估
7. **PRISMA reporting**：流程图（identification→screening→eligibility→inclusion counts）+ 特征表 + 偏倚风险表 + 森林图/漏斗图 + GRADE Summary of Findings

**Writer 方法学节可用模板**：
> "We searched [N] databases ([list]) on [date] using the following strategy: [query]. After deduplication, [M] records were screened at the title/abstract level. [K] studies met inclusion criteria and were included in the synthesis. [Full PRISMA flow diagram]"

---

## 四、Domain DB 集成可用知识

### 4.1 ClinicalTrials.gov v2 API（来源：`ScienceClaw-beita/skills/clinicaltrials-database/SKILL.md` L448-457 + `OrigeneMCP/tools/clinicaltrials/`）

**Base URL**: `https://clinicaltrials.gov/api/v2/studies`，公开，无认证，~50 req/min

**查询参数**：`query.cond`（疾病）, `query.intr`（干预/药物）, `query.locn`（地理）, `query.spons`（申办方）

**过滤**：`filter.overallStatus` = RECRUITING | NOT_YET_RECRUITING | ENROLLING_BY_INVITATION | ACTIVE_NOT_RECRUITING | SUSPENDED | TERMINATED | COMPLETED | WITHDRAWN

**数据路径**（深层嵌套）：
- NCT ID: `protocolSection.identificationModule.nctId`
- 标题: `protocolSection.identificationModule.briefTitle`
- 状态: `protocolSection.statusModule.overallStatus`
- Phase: `protocolSection.designModule.phases`（数组：PHASE1-4）
- 纳入标准: `protocolSection.eligibilityModule`
- 结果: `hasResults` boolean；`resultsSection` 仅完成+公布结果的试验

**分页**：token-based（`pageToken`），非 offset。迭代直到 response 无 `pageToken`。
**导出**：支持 `format=csv` 直接返回 CSV 字符串。

### 4.2 Open Targets GraphQL（来源：`ScienceClaw-beita/skills/opentargets-database/SKILL.md` L143-151 + `OrigeneMCP/tools/tooluniverse/data/opentarget_tools.json`）

**Base URL**: `https://api.platform.opentargets.org/api/v4/graphql`，无认证，季度更新

**ID 系统**：Targets = Ensembl gene ID (`ENSG...`)，Diseases = EFO ID (`EFO_...`)，Drugs = ChEMBL ID

**Association scores 0-1**：harmonic sum across evidence types。**是相对排名指标，非概率/置信度**。研究不足的疾病即使有效靶点也分数低。

**7 种证据类型**：
1. `genetic_association`（GWAS, rare variants, ClinVar）— L2G score > 0.5 为强
2. `somatic_mutation`（Cancer Gene Census, IntOGen）
3. `known_drug`（已批准/临床药物）
4. `affected_pathway`（CRISPR, pathway analysis）
5. `rna_expression`（Expression Atlas）
6. `animal_model`（IMPC mouse phenotypes）
7. `literature`（Europe PMC text-mining，需人工验证）

**靶点优先级启发式**：
- 人类遗传学（GWAS + rare variants）提供最强疾病相关性信号
- 高遗传约束（pLI/LOEUF from gnomAD）+ 广泛表达 = 差治疗窗
- 多独立来源证据汇聚 → 置信度提高
- 专家 curated 来源权重 > 计算预测

### 4.3 ChEMBL（来源：`ScienceClaw-beita/skills/chembl-database/SKILL.md` L362-366 + `DrugClaw/skills/dti/`）

**Python 客户端**：`chembl_webresource_client`（Django-style ORM filters: `__exact`, `__icontains`, `__gt`, `__lte`, `__range`, `__in`, `__isnull`）

**关键字段**：
- `pchembl_value`：标准化活性指标（-log10 molar IC50/Ki/EC50），越高越 potent。**跨比较最佳字段**
- `standard_type`：区分 IC50, Ki, EC50, Kd
- `standard_units`：检查 nM vs uM
- `data_validity_comment`：问题数据标记
- `potential_duplicate`：重复记录标记

**活性阈值**：IC50 ≤ 100 nM 通常认为 potent。`pchembl_value__isnull=False` 确保仅定量数据。

**结构搜索**：Tanimoto similarity（阈值 80-85%）+ substructure search（SMILES 输入）

**Lazy evaluation**：查询仅在访问结果时执行。用 `list()` 强制执行。

### 4.4 PubChem PUG-REST（来源：`OrigeneMCP/tools/pubchem/pubchem_api.py` + `ScienceClaw-beita/skills/pubchem-database/SKILL.md`）

**Rate limit**：5 req/sec, 400/min, 300 sec running time/min（比多数 API 严格）

**搜索 namespace**：`name`, `smiles`, `inchi`, `formula`, `cid`
**搜索类型**：`similarity`（Tanimoto, 0-100）, `substructure`

**关键属性**：MolecularWeight, XLogP, TPSA, HBondDonorCount, HBondAcceptorCount, RotatableBondCount, CanonicalSMILES, InChI, InChIKey

**PUG-View**（注释数据）：`/rest/pug_view/data/compound/{cid}/JSON` 返回药理学、毒理学、安全性、专利、文献数据。可按 `heading` 参数过滤。

**异步搜索**：Similarity/substructure 返回 `ListKey` → 每 2s poll → 15-30s 完成

### 4.5 药学领域知识（来源：`DrugClaw/drugclaw/evidence.py` L71-96 + `task_evidence_policy.py` L59-95 + `DrugClaw/skills/adr/` + `ddi/`）

**DTI 证据三级制**（DrugClaw evidence policy）：
- **strong_direct**：仅 BindingDB/ChEMBL/DrugBank/DrugCentral/IUPHAR/TTD + 直接关系关键词（target/bind/inhibit/agonist/antagonist）+ database_record/literature/label_text
- **association_only**：DGIdb/Open Targets/STITCH/TarKG — 广泛关联数据库，不能提升为 established target
- **generic_weak_support**：其他

**STITCH 组合分数阈值**：400 = medium, 700 = high, 900 = highest

**Evidence confidence scoring**（DrugClaw）：
- model_prediction (0.48) < ontology_relation (0.72) < database_record (0.78) < label_text (0.80) < literature_statement (0.82)
- 多源 bonus +0.10（2+ 独立来源），单源 penalty -0.08，矛盾 penalty -0.15×count

**ADR 五源互补**（含 VigiAccess stub）：
- FAERS（openFDA）：原始自发报告
- SIDER：说明书提取 + MedDRA + 频率
- nSIDES/OnSIDES/OffSIDES：NLP 提取 + PRR + ROR
- ADReCS：4 级层次分类
- VigiAccess（WHO VigiBase）：全球药物警戒（DrugClaw 中为 stub，有接口定义无实现）

**DDI 机制分类**（MecDDI）：PK 5 类（吸收/转运/分布/代谢/排泄）+ PD 2 类（协同/拮抗）

**CPIC 药物基因组学级别**：A（指南已发布）> B（制定中）> C/D。表型→剂量调整映射，分级强度 Strong/Moderate/Optional。

**Drug repurposing 证据分层**：RepoDB = strong_structured, DrugBank/DrugCentral `indicated_for` = strong_structured, Open Targets = generic_weak。

**毒理 4 源**：DILIrank（4 级 DILI 关注度）, DILIst（二元）, LiverTox（NXML 结构化文档）, UniTox（8 器官系统 × 三元评级）

**药物类似性规则**：Lipinski Ro5（MW≤500, LogP≤5, HBD≤5, HBA≤10）, Veber rules, PAINS filter

**安全信号必查**：hERG 心脏毒性, CYP 抑制/诱导, 反应性代谢物, 肝毒性, AMES 致突变

### 4.6 跨库 ID Bridge Map（来源：`ScienceClaw-beita/skills/kegg-database/SKILL.md` L131-157 + 多 skill 综合）

**基因中心**：Ensembl gene ID (Open Targets) ↔ KEGG gene ID (`kegg_conv`) ↔ UniProt accession (`kegg_conv` / UniProt ID mapping) ↔ NCBI Gene ID

**化合物中心**：ChEMBL ID (Open Targets drugs) ↔ PubChem CID (`kegg_conv`) ↔ SMILES/InChI（通用结构键）

**疾病中心**：EFO ID (Open Targets) ↔ MeSH term (PubMed) ↔ ClinicalTrials.gov condition name（自由文本，无受控词表关联）

**文献中心**：DOI (CrossRef) ↔ PMID (PubMed) ↔ Semantic Scholar paperId

**药物发现跨库工作流**：
1. UniProt: 靶蛋白验证 + 成药性评估
2. ChEMBL: 已有活性数据 + 已知靶点药物
3. PubChem: 最佳 ChEMBL hits 的相似性扩展
4. Open Targets: 靶点-疾病证据强度 + 安全性负债
5. ClinicalTrials.gov: 靶点/适应症的临床先例

### 4.7 KEGG 跨库转换（来源：`ScienceClaw-beita/skills/kegg-database/SKILL.md` L131-157）

**ID 格式**：Pathways `hsa#####`, Genes `hsa:gene_number`, Compounds `cpd:C#####`, Drugs `dr:D#####`, Enzymes `ec:EC_number`, KO `ko:K#####`

**Cross-DB conversion** (`kegg_conv`)：ncbi-geneid ↔ uniprot ↔ pubchem ↔ chebi
**Cross-referencing** (`kegg_link`)：gene ↔ pathway, pathway ↔ compound, pathway ↔ enzyme, gene ↔ KO

**限制**：学术使用免费，商业需许可。每次操作最多 10 entries。

### 4.8 UniProt（来源：`ScienceClaw-beita/skills/uniprot-database/SKILL.md`）

**两级质量**：Swiss-Prot（reviewed, 手工 curated）vs TrEMBL（unreviewed, 计算生成）。高置信度数据必须过滤 `reviewed:true`。

**ID mapping**：POST `/idmapping/run` → poll `/idmapping/status/{jobId}` → GET `/idmapping/results/{jobId}`。最多 100K IDs/job，结果存 7 天。

**Stream endpoint**（大数据集）：`/uniprotkb/stream?query={query}&format={format}` 返回全部结果无分页。

### 4.9 临床试验设计可行性评分（来源：`LabClaw/skills/bio/tooluniverse-clinical-trial-design/SKILL.md`）

6 维度评估，5 维度加权（来自 LabClaw）：
- 患者群体可及性 30%
- 终点先例评级 25%（A=FDA接受 / B=已验证 / C=探索性 / D=新颖）
- 监管路径清晰度 20%
- 对照可行性 15%
- 安全监测 10%
- 生物标志物可及性（评估维度但未纳入加权公式）

### 4.10 药物数据库 171 资源分类法（审计补充）

来源：`DrugClaw/skills/SKILLS.md`（完整 skill tree）

DrugClaw 将 171 个药物数据资源分为 6 大领域：
1. **Drug Mechanisms & Pharmacology**（DTI/binding/mechanism/molecular properties）
2. **Drug-Disease & Repurposing**（indications/repurposing/combination/disease associations）
3. **Drug Safety**（ADR/DDI/toxicity/labeling/reviews）
4. **Genomics/Omics/PGx**（pharmacogenomics/molecular properties）
5. **Clinical Evidence & Literature**（PubMed/web search）
6. **Integrative Knowledge Graphs**（DRKG/STITCH/TarKG/OREGANO）

蒸馏文档覆盖了其中 ~20 个核心资源的细节，此分类法提供了完整的规划框架——CiteMine 领域数据库集成可按此 6 域分阶段推进。

### 4.11 Network Pharmacology Score 完整分解（审计补充）

来源：`LabClaw/skills/pharma/tooluniverse-network-pharmacology/SKILL.md` L51-96

5 组分加权评分（0-100）：
- Network Proximity 35%（靶点-疾病网络距离）
- Clinical Evidence 25%（临床先例）
- Target-Disease Association 20%（Open Targets 分数）
- Safety Profile 10%（安全性评估）
- Mechanism Plausibility 10%（机制合理性）

4 级优先级：Tier 1（>75, 高置信候选）→ Tier 2（50-75, 中等）→ Tier 3（25-50, 探索性）→ Tier 4（<25, 低优先级）

证据分级：T1（实验验证）> T2（多来源计算）> T3（单来源计算）> T4（推断）

### 4.12 监管提交类型与 CTD 结构（审计补充）

来源：`ScienceClaw-beita/skills/regulatory-submission/SKILL.md`

**FDA 提交类型**：IND（临床试验申请）/ NDA（新药申请）/ BLA（生物制品许可）/ 510(k)（医疗器械实质等同）/ PMA（医疗器械上市前审批）/ EUA（紧急使用授权）

**EMA 提交类型**：CTA（临床试验授权）/ MAA（上市许可申请）

**CTD（通用技术文件）5 模块**：
1. Module 1：区域行政信息（各国不同）
2. Module 2：质量综述 + 非临床综述 + 临床综述
3. Module 3：质量（CMC）
4. Module 4：非临床研究报告
5. Module 5：临床研究报告

与 CiteMine 的相关性：药企用户做 IND/NDA 申报材料时，需要检索 Module 2（文献综述）和 Module 5（临床数据），DR 报告可直接支撑这个场景。

### 4.13 临床实践指南查询（来源：`OpenClaw-Medical-Skills/skills/tooluniverse-clinical-guidelines/SKILL.md`，400 行）

**12+ 指南来源 × 41 工具**，论文+试验+指南三角验证的第三条边：

| 类别 | 来源 | API 特点 |
|------|------|---------|
| 通用指南 | **NICE**（英国，最佳通用源）、**GIN**（多学会聚合器⭐最广）、**TRIP**（须传 `search_type='guidelines'`） | 返回 list，含 title/url/summary |
| 心血管 | **AHA/ACC**（搜索 + 列表 + PMC 全文获取） | `AHA_ACC_get_guideline(pmid)` 获取全文 |
| 肿瘤 | **NCCN**（患者指南列表 + 搜索）| ⚠️ 字段是 `cancer_type` 非 `title`；搜索返回 JNCCN 摘要非专有指南 |
| 糖尿病 | **ADA**（Standards of Care 19 sections，2026 版）| 使用 PubMed corporate author filter，查询需用宽泛医学术语 |
| 药物基因组 | **CPIC**（7 tools：gene info → gene-drug pairs → guidelines → recommendations → alleles → drug info）| dict-wrapped `r.get('data', [])`；⚠️ PostgREST 语法 `genesymbol='eq.CYP2D6'` |
| 国际/其他 | **WHO**（⚠️ 不可靠——返回不相关的近期文献）、**CMA**（加拿大）、**SIGN**（苏格兰）、**CTFPHC**（加拿大预防）、**MAGICapp**（living guidelines） | 各有 quirks |
| 文献辅助 | **OpenAlex**、**EuropePMC**、**PubMed** 指南专用搜索 | 辅助发现，非权威来源 |

**证据等级映射**：
- ADA **Grade A** / AHA **Class I** / SIGN **Strong** = 高置信
- ADA **Grade B/C** / AHA **Class IIa/IIb** = 中等置信
- ADA **Grade D** / **Consensus** = 专家意见
- CPIC **Level A** = 最强 PGx 证据；**B** = 中等；**C/D** = 有限

**Fallback 策略**：
- NICE 空 → TRIP 或 GIN
- ADA 0 结果 → 拓宽术语（`'pharmacologic approaches'` 替代 `'metformin first-line'`）
- WHO 不相关 → 跳过，用 GIN 或 EuropePMC
- CPIC 无推荐 → 列出 gene-drug pairs + CPIC levels 作为替代

**Cochrane 系统综述**（已调研，见 `2026-04-06-cochrane-campbell-ecosystem-survey.md`）：Level I 证据，12 个月 embargo 后全文进 PMC，走现有 PubMed/PMC 管线可集成。摘要+PLS 始终免费。

**其他缺失来源**（未来可补）：USPSTF（美国预防筛查）、ACG/AGA（消化科）、AHRQ

**CiteMine 价值**：DR 回答"X 疾病的标准治疗是什么"时，论文证据 + ClinicalTrials.gov 试验数据 + **指南推荐** 构成三角验证闭环。指南是最高级别的证据综合（GRADE rated），直接映射到 Writer 的措辞强度。

### 4.15 DrugMechDB 机制路径（审计补充）

来源：`DrugClaw/skills/drug_mechanism/drugmechdb/SKILL.md`

~4846 条药物机制路径，~32K 关系。每条路径是有向图：**Drug → intermediates → Disease**。

**14 种节点类型**：BiologicalProcess, Cell, CellularComponent, ChemicalSubstance, Disease, Drug, GeneFamily, GrossAnatomicalStructure, MacromolecularComplex, MolecularActivity, OrganismTaxon, Pathway, PhenotypicFeature, Protein

**66 种关系类型**：`decreases activity of`, `causes`, `positively regulates`, `treats`, `increases expression of` 等。

**实体自动检测**：DrugBank ID (`DB:DB00619`) / MESH ID (`MESH:D015464`) / UniProt (`UniProt:P00519`) / GO term (`GO:0006915`) / ChEBI / HP / UBERON / CL / Reactome / InterPro / PR / taxonomy → 精确匹配；其他 → 自由文本子串匹配。

**CiteMine 价值**：DR 回答"某药物为什么对某疾病有效"时，mechanism path 是一手证据——Drug→Protein→Pathway→Disease 的有向路径比单纯文献声明更有说服力。

### 4.16 药物本体层次（审计补充）

来源：`DrugClaw/skills/drug_ontology/` 下 4 个 SKILL.md

**ATC 分类**（WHO，5 级层次）：
- Level 1: 解剖学大类（A=消化道, C=心血管, N=神经系统...）
- Level 2: 治疗大类
- Level 3: 药理学亚类
- Level 4: 化学亚类
- Level 5: 化学物质（如 `A10BA02` = metformin）
- 正则：`^[A-Z]\d{2}([A-Z]{1,2}\d{0,2})?$`
- 附带 DDD（Defined Daily Dose）+ 给药途径

**ChEBI**（Chemical Entities of Biological Interest）：
- 化学本体，3 类角色分类：biological_role / application / chemical_role
- 交叉引用：DrugBank / KEGG / HMDB / PubChem / PDBeChem
- 质量标星：3★ = fully curated

**NDF-RT**（National Drug File Reference Terminology）：
- 5 种关系类型：`has_MoA`（作用机制）, `has_PE`（生理效应）, `has_EPC`（药理学分类）, `may_treat`, `CI_with`（禁忌）
- **CiteMine 价值**：`may_treat`/`CI_with` 关系直接可用于跨库验证——论文声称某药物治疗某疾病时，NDF-RT 的 `may_treat` 关系是独立验证源

**RxNorm**：
- 临床药物命名标准化，无需 API key
- `normalize_drug_name()` → 标准名 → RxCUI → brand names (BN) / 品牌剂型 (SBD) / 临床剂型 (SCD) / 交互查询

---

## 五、Research Idea 评估知识（未来产品参考）

### 5.1 Idea 7 字段强制结构（来源：research-idea-explorer，未 clone）

Object（研究对象）/ Puzzle（什么出人意料/未知）/ Claim（你的论点）/ Contrast（比较轴+比较对象）/ Evidence（证据类型+细节）/ Scope（人群/地点/时间/规模）/ Stakes（为什么重要）

### 5.2 6 种创意 Persona（来源：research-idea-explorer，未 clone）

Anomaly Hunter / Assumption Breaker / Measurement Skeptic / Failure Miner / Boundary Mapper / Analogy Transfer — 不是语气变体而是结构不同的问题攻击向量。

### 5.3 Gap 识别类别（来源：research-idea-explorer + syr-cn/ResearchClaw，未 clone）

- 跨论文反复出现的未解问题
- 方法不匹配（技术 A 在领域 X 有效，未在 Y 尝试）
- 评估空白（通用 benchmark 无人解决）
- 组合机会（不同论文的协同方法）
- 规模问题（小规模结果未在大规模验证）

### 5.4 Anchored Review Scoring（来源：Idea2Paper，未 clone）

不用任意 1-10 打分——与已知评分的 anchor papers 做相对比较（better/tie/worse），确定性拟合分数。可审计、可复现。

---

## 六、第二轮补充蒸馏（2026-04-05 追加）

> 覆盖第一轮仅做代码分析未蒸馏的项目（OrigeneMCP/InnoClaw/AutoResearchClaw）和首次调研的 3 个新项目（ClawBio/OpenClaw-Medical-Skills/Dr.Claw）。确认无增量的项目：RD-Agent（空模板）、hermes-agent（零学术 skill）、AI-Researcher（CS 论文写作，低相关）。

### 6.1 Citation Verification Cascade（来源：AutoResearchClaw）

**代码层 citation 验证**（`literature/verify.py`），非 prompt——四级 API cascade：

1. **CrossRef** → 2. **DataCite** → 3. **arXiv** → 4. **Semantic Scholar**

Title similarity 阈值：
- **≥ 0.80** → VERIFIED
- **0.50 - 0.80** → SUSPICIOUS
- **< 0.50** → HALLUCINATED

验证后按 LLM-scored relevance（阈值 0.5）过滤，hard cap 60 citations。

**CiteMine 可直接采用**——当前 DR Writer 的 citation 仅靠 objectId 匹配，无 title similarity 验证层。

### 6.2 Evidence Honesty 精确条件（来源：InnoClaw）

`assessEvidenceHonesty()` 的 5 项检查（`evidence-cards.ts`）：

| # | 条件 | 检测问题 |
|---|------|---------|
| 1 | `sourcesFound === 0 && status === "success"` | 静默检索失败伪装为成功 |
| 2 | `sources.length > 0 && rawExcerpts.length === 0` | 声称有来源但无原文摘录——可能编造 |
| 3 | `sources.every(s => !s.url)` | 所有来源无 URL——溯源不可验证 |
| 4 | `sourcesFound / sourcesAttempted < 0.20` | 检索率低于 **20%** 阈值 |
| 5 | `status === "empty"/"failed"` 但 `sources.length > 0` | 状态/数据不匹配 |

### 6.3 Synthesizer Claim 强度分级（来源：InnoClaw）

| 强度 | 定义 |
|------|------|
| **Strong** | 多个独立来源支持 |
| **Moderate** | 1-2 个来源 |
| **Weak** | 单一来源 + caveats |
| **Unsupported** | 无直接证据 |

规则："Missing a contradiction or gap is worse than including a weak claim."

### 6.4 InnoClaw 6 不变量精确定义（来源：InnoClaw `orchestrator.ts` L4-10）

| ID | 名称 | 强制条件 |
|----|------|---------|
| A | Final Report Gating | 任何非终态节点存活时禁止生成 final_report |
| B | Session Completion Blocking | 活跃工作节点存在时禁止 session 完成 |
| C | No Auto-Confirmation | `awaiting_user_confirmation` 状态下仅 `resumeAfterConfirmation()` 可推进 |
| D | Evidence Sufficiency | `totalSources === 0` 时阻止综合 |
| E | Real-Time Graph Consistency | 每步后 `validateDAG()` + `checkConsistency()`，critical error 抛异常 |
| F | Workflow-Driven Routing | 按 `WorkflowPolicy.mode` + 节点就绪性路由，非固定阶段排序 |

### 6.5 ClinicalTrials.gov AREA 语法（来源：OrigeneMCP）

`AREA[field]RANGE[min,MAX]` 嵌入在 `query.term` 参数中实现字段内日期/值范围过滤：
```
query.term=AREA[StartDate]RANGE[2020,MAX]
```
- Filter 值必须 **UPPERCASE**（如 `"RECRUITING"` 非 `"recruiting"`）
- 自描述端点：`/enums` 列出所有有效枚举值，`/metadata` 列出所有可用字段
- 排序：`@relevance`（注意 `@` 前缀）或 `FieldName:desc`

### 6.6 PubChem CAS 提取技巧（来源：OrigeneMCP）

PubChem 不将 CAS Registry Number 存为独立字段——而是存在 **synonyms 列表**中。提取 CAS 的方法：
```python
# 从 synonyms 列表中用正则提取
import re
cas_pattern = r'\d{2,7}-\d\d-\d'
cas_numbers = [s for s in synonyms if re.match(cas_pattern, s)]
```

### 6.7 FDA Label Section 完整 Taxonomy（来源：OrigeneMCP）

130+ tools 映射到完整 FDA SPL section 集合，包含 **双向查询**模式：
- 正向：drug name → section content（如 `get_boxed_warning_info_by_drug_name`）
- 反向：section content → drug names（如 `get_drug_names_by_boxed_warning`）

关键 sections：`boxed_warning`（最高严重级别，"black box"）、`contraindications`、`drug_interactions`、`pharmacogenomics`、`clinical_studies`、`mechanism_of_action`、`nonclinical_toxicology`。

注意区分 `abuse`（滥用类型+不良反应）vs `drug_abuse_and_dependence`（更广——含管制物质状态+依赖特征）。

### 6.8 药物基因组学完整管线（来源：ClawBio）

`pharmgx-reporter` 实现 5 步管线：
1. 解析遗传数据
2. 提取 31 个 PGx SNPs
3. Star allele 调用
4. 代谢型表型判定
5. 匹配 CPIC 推荐

覆盖 **12 基因**：CYP2D6, CYP2C19, CYP2C9, VKORC1, SLCO1B1, DPYD, TPMT, UGT1A1, CYP3A5, CYP2B6, NUDT15, CYP1A2

**4 级推荐**：AVOID / CAUTION / STANDARD / INSUFFICIENT

### 6.9 靶点验证 5 维评分（来源：ClawBio）

| 维度 | 内容 |
|------|------|
| Disease Association | Open Targets 关联强度 |
| Druggability | 靶点成药性评估 |
| Chemical Matter | ChEMBL 已有活性化合物 |
| Clinical Precedent | 临床前例 |
| Structural Data | PDB/AlphaFold 结构数据 |

决策框架：**GO** / **CONDITIONAL_GO** / **REVIEW** / **NO_GO**

安全调整：高遗传约束 + 广泛表达 → 降级

证据分层：T1（实验验证）> T2（多来源计算）> T3（单来源计算）> T4（推断）

### 6.10 临床指南 41 工具目录（来源：OpenClaw-Medical-Skills）

`tooluniverse-clinical-guidelines` 跨 12+ 指南来源：NICE, WHO, ADA, AHA/ACC, NCCN, SIGN, CPIC, GIN, MAGICapp 等。

**Safety Signal Score**（0-100）和 **Network Pharmacology Score**（0-100）使用加权多维复合评分，可借鉴为 CiteMine domain-specific evidence ranking 框架。

### 6.11 Diagnostic Signal Injection 模式（来源：AutoResearchClaw）

Quality gate 不纯靠 LLM 判断——代码检测问题后注入结构化信号：
- Degenerate cycle detection（指标饱和检测）
- Experiment diagnosis（自动质量评估）
- Ablation quality check（>50% trivial → recommend REFINE）
- `MAX_DECISION_PIVOTS = 2` 防死循环

**模式**：代码检测 → 结构化为诊断信号 → 注入 LLM prompt → LLM 做最终判断。这是教训 #12 修订版的最佳实践——**代码做检测，prompt 做判断，两者协同**。

### 第二轮源引用

| 知识点 | 源文件 | 行号 | 验证状态 |
|--------|--------|------|---------|
| 6.1 Citation verification cascade | [AutoResearchClaw](https://github.com/aiming-lab/AutoResearchClaw) `researchclaw/literature/verify.py` | L685-738 (cascade), L285-310 (0.80/0.50 thresholds) | ✅ 5 个验证方法共用相同阈值 |
| 6.2 Evidence honesty 5 checks | [InnoClaw](https://github.com/SpectrAI-Initiative/InnoClaw) `src/lib/deep-research/evidence-cards.ts` | L60-96 | ✅ `assessEvidenceHonesty()` 函数 |
| 6.3 Claim strength classification | InnoClaw `src/lib/deep-research/synthesizer.ts` | L40-53 | ✅ `buildSynthesizerPrompt()` 内 |
| 6.4 Invariants A-F | InnoClaw `src/lib/deep-research/orchestrator.ts` | L4-10 | ✅ header comment block |
| 6.5 AREA syntax | `refs/OrigeneMCP/tools/clinicaltrials/clinicaltrials_api.py` | L239-246 | ✅ `__main__` demo |
| 6.6 CAS regex | `refs/OrigeneMCP/tools/pubchem/pubchem_api.py` | L631-639 | ✅ `get_substructure_cas()` |
| 6.7 FDA label taxonomy | `refs/OrigeneMCP/tools/tooluniverse/data/fda_drug_labeling_tools.json` | 6489 行, 155 tool 定义 | ✅ 双向查询模式 |
| 6.8 PGx 5 步管线 + 12 基因 | [ClawBio](https://github.com/ClawBio/ClawBio) `skills/pharmgx-reporter/SKILL.md` | L44-48 (管线), L59 (基因列表) | ✅ |
| 6.9 靶点验证 5 维 + GO/NO_GO | ClawBio `skills/target-validation-scorer/SKILL.md` | L103-117 (5 维), L182-188 (决策), L163-175 (安全) | ✅ |
| 6.10 Clinical guidelines 41 tools | [OpenClaw-Medical-Skills](https://github.com/FreedomIntelligence/OpenClaw-Medical-Skills) `skills/tooluniverse-clinical-guidelines/SKILL.md` | L85-230 (34 tools 详细), L305-325 (response format) | ✅ |
| 6.11 Diagnostic signal injection | AutoResearchClaw `researchclaw/pipeline/experiment_diagnosis.py` L703-723 + `stages.py` L57,113-118 | — | ✅ `MAX_DECISION_PIVOTS=2`, 3+ repeated deficiency = irreparable |

---

## 信息来源与本地引用

> 所有源仓库已 shallow clone 到 `docs/research/refs/`（.gitignore 排除）。引用路径相对于 refs/ 目录。

### Writer 知识来源

| 知识点 | 源文件（refs/ 相对路径） | 行号 | 验证状态 |
|--------|------------------------|------|---------|
| 综述是论证不是总结 | `lit-review/lit-review/skill.md` | L15-17 | ✅ 原文："A literature review is NOT a summary...It is an **argument**" |
| 引用 parenthetical vs narrative | `lit-review/lit-review/skill.md` | L240-244 | ✅ 原文含 Hsing 示例 |
| Journal tiering (Tier 1/2/3) | `lit-review/lit-review/skill.md` | L117-128 | ✅ 原文含完整 3 级列表 |
| 过渡是论证不是连接词 | `lit-review/lit-review/skill.md` | L248-249 | ✅ 原文："Transitions are arguments, not connectors" |
| Farquhar 4 要素 Abstract 公式 | ⚠️ **外部来源**：[sebastianfarquhar.com/on-research/2024/11/04/how_to_write_ml_papers/](https://sebastianfarquhar.com/on-research/2024/11/04/how_to_write_ml_papers/)（Google DeepMind Staff Researcher 个人博客，2024-11-04） | — | ⚠️ 原文是 4 要素非 5 句（evidence + remarkable result 合为一条）。clone 仓库中最接近：`ScienceClaw-beita/skills/venue-templates/references/nature_science_style.md` L58-66 |
| AI 去味词汇黑名单 | `awesome-ai-research-writing/README.md` | L426-436 | ✅ 原文含完整词表（Accentuate...Vibrant） |
| Introduction 4 变体 | `Research-Paper-Writing-Skills/research-paper-writing/references/introduction.md` | L77-161 | ✅ V1-V4 完整模板 |
| Paragraph 清晰度 5 项自检 | `Research-Paper-Writing-Skills/` | README | ✅ |
| Section 内部 5 部分结构 | ⚠️ **合成内容**，非直接引用 | — | ⚠️ 最接近源：`lit-review/lit-review/skill.md` L214-230（Structure Template，3 部分非 5 部分）。蒸馏时扩展为 5 部分 |
| 综述整体结构 (Opening/Body/Gap) | `lit-review/lit-review/skill.md` | L214-230 | ✅ 原文含 Opening 10% / Body 70% / Gap 20% |
| Outline-as-Evidence-Contract | `DeepScientist/src/skills/write/SKILL.md` | L78-100 | ✅ outline 绑定证据映射 + evidence_ledger.json |
| Evidence-first 写作哲学 | `DeepScientist/src/skills/write/SKILL.md` | L62-76 | ✅ "not a polished fiction" |
| 论文图表美学（3 Morandi 色板） | `DeepScientist/src/skills/write/SKILL.md` | L32-54 | ✅ mist-stone/sage-clay/dust-rose + chart type by claim |

### Evaluator 知识来源

| 知识点 | 源文件（refs/ 相对路径） | 行号 | 验证状态 |
|--------|------------------------|------|---------|
| 证据层级 | `LabClaw/skills/general/scientific-critical-thinking/SKILL.md` | L239-247 | ✅ 7 级层次（SR > RCT > Cohort > Case-control > Cross-sectional > Case series > Expert opinion） |
| RoB 2 / ROBINS-I / GRADE | `LabClaw/skills/general/scientific-critical-thinking/SKILL.md` | L250-267 | ✅ + `ScienceClaw-beita/SCIENCE.md` L499 |
| 报告指南选择 | `LabClaw/skills/general/scientific-writing/SKILL.md` | L219-235 | ✅ 10 个指南（CONSORT/STROBE/PRISMA/STARD/TRIPOD/ARRIVE/CARE/SQUIRE/SPIRIT/CHEERS） |
| 统计检验决策树 | `LabClaw/skills/general/statistical-analysis/SKILL.md` | L89-106 | ✅ + 表格版 `LabClaw/skills/general/statistics/SKILL.md` L7-21 |
| 效应量 benchmark | `LabClaw/skills/general/statistical-analysis/SKILL.md` | L342-349 | ✅ + `LabClaw/skills/general/statistics/SKILL.md` L34-41 |
| 拒稿 Top 8 原因 | `LabClaw/skills/general/scientific-writing/SKILL.md` | L591-599 | ✅ 原文 8 条完整列表 |
| ScholarEval 8 维评分 | `ScienceClaw-beita/SCIENCE.md` | L569-583 | ✅ 含权重表 + accept/reject 阈值 |
| Claim-Evidence 对齐 | `Research-Paper-Writing-Skills/` | README | ✅ |
| Reviewer 阅读优先级 | ⚠️ **外部来源**：Neel Nanda [Highly Opinionated Advice on How to Write ML Papers](https://www.lesswrong.com/posts/eJGptPbbFPZGLpjsp/) (LessWrong, 2025-05-12) | — | ⚠️ 原文是定性描述（"Tons read title, many read abstract, some skim intro/figures, occasionally the whole thing"），**具体百分比（100%/90%/15-20%）和时间（2-3min/5min）是蒸馏时的推断，非原文数据**。最接近量化源：`ScienceClaw-beita/skills/venue-templates/references/reviewer_expectations.md` L22-29 |
| 临床试验设计可行性 6 维 | `LabClaw/skills/bio/tooluniverse-clinical-trial-design/SKILL.md` | — | ✅ |
| Review ≠ Write ≠ Rebuttal 三分离 | `DeepScientist/src/skills/review/SKILL.md` | L9-16 | ✅ "audits that narrative like a harsh but constructive expert reviewer" |

### Researcher 知识来源

| 知识点 | 源文件（refs/ 相对路径） | 行号 | 验证状态 |
|--------|------------------------|------|---------|
| 搜索优先级 + fallback 链 | `ScienceClaw-beita/SCIENCE.md` | L143-153 | ✅ 原文含完整 fallback 表 |
| Rate limits | `ScienceClaw-beita/SCIENCE.md` L246（OpenAlex）+ `skills/pubmed-database/SKILL.md` L153-156（PubMed） | — | ✅ 分散在多处 |
| PubMed MeSH + 子标题 | `ScienceClaw-beita/skills/pubmed-database/SKILL.md` | L64-82 | ✅ 含 MeSH 搜索 + 6 个子标题 + 示例 |
| PICO 框架 | `ScienceClaw-beita/skills/pubmed-database/SKILL.md` L209-222 + `LabClaw/skills/literature/literature-review/SKILL.md` L72 | — | ✅ 两处互补 |
| Research 任务阈值表 | `ScienceClaw-beita/SCIENCE.md` | L111-121 | ✅ 6 任务类型 × 4 维度表 |
| Stuck recovery | `ScienceClaw-beita/SCIENCE.md` | L136-141 | ✅ 4 步协议（诊断/fallback/推进/不循环） |
| CrossRef 不适合搜索 | `ScienceClaw-beita/SCIENCE.md` | L310-313 | ✅ "NEVER use CrossRef as a primary search engine" |
| OpenAlex mailto polite pool | `ScienceClaw-beita/SCIENCE.md` | L246-255 | ✅ 含 curl 示例 + mailto 参数 |
| 跨源验证协议 | `ScienceClaw-beita/SCIENCE.md` | L94-99 | ✅ Phase 4，按领域列出交叉验证 DB |

### Domain DB 知识来源

| 知识点 | 源文件（refs/ 相对路径） | 行号 | 验证状态 |
|--------|------------------------|------|---------|
| ClinicalTrials.gov v2 字段路径 | `ScienceClaw-beita/skills/clinicaltrials-database/SKILL.md` | L448-457 | ✅ 7 个嵌套路径 |
| Open Targets 7 证据类型 | `ScienceClaw-beita/skills/opentargets-database/SKILL.md` | L143-151 | ✅ 7 类列表 |
| ChEMBL pchembl_value | `ScienceClaw-beita/skills/chembl-database/SKILL.md` | L362-366 | ✅ "-log scale" 解释 |
| DTI 证据三级制 | `DrugClaw/drugclaw/task_evidence_policy.py` | L59-95 | ✅ strong_direct/association_only/generic_weak 完整代码 |
| Evidence confidence scoring | `DrugClaw/drugclaw/evidence.py` | L71-96 | ✅ score_evidence_item() 完整函数 |
| ADR 五源（含 VigiAccess stub） | `DrugClaw/skills/adr/faers/SKILL.md` L1-8, `sider/SKILL.md` L1-6, `nsides/SKILL.md` L13-17, `adrecs/SKILL.md` L1-9, `vigiaccess/vigiaccess_skill.py` L1-9 | — | ✅ 实际 5 个子目录（VigiAccess 是 stub） |
| DDI 机制分类 | `DrugClaw/skills/ddi/` | mecDDI/ | ✅ PK 5 类 + PD 2 类 |
| Drug-likeness rules | `ScienceClaw-beita/skills/drug-discovery-pipeline/SKILL.md` L39-47 + `skills/rdkit-chemistry/SKILL.md` L49-60 | — | ✅ Lipinski Ro5 Python 实现 + PAINS/Veber |
| 跨库 ID bridge map (KEGG) | `ScienceClaw-beita/skills/kegg-database/SKILL.md` | L131-157 | ✅ kegg_conv 5 种转换 + 代码示例 |
| OpenFDA 字段映射 | `OrigeneMCP/tools/tooluniverse/data/fda_drug_labeling_tools.json` | 6489 行 | ✅ 155 个工具定义（初筛时误报为 112） |
| 临床指南 41 tools（12+ 来源） | `OpenClaw-Medical-Skills/skills/tooluniverse-clinical-guidelines/SKILL.md` | 全文 400 行 | ✅ NICE/GIN/TRIP/ADA/AHA/NCCN/CPIC/WHO/MAGICapp + fallback 策略 + 证据等级映射 + 参数纠错表 |
| PubChem async polling | `OrigeneMCP/tools/pubchem/pubchem_api.py` | poll_pubchem_request() | ✅ |
| CPIC 级别 | `DrugClaw/skills/pharmacogenomics/` + `LabClaw/skills/bio/clinpgx-database/SKILL.md` | — | ✅ |
| Drug repurposing 分层 | `DrugClaw/skills/drug_repurposing/` (repodb/drugrepobank/repurposing_hub/) | — | ✅ |
| 毒理源 | `DrugClaw/skills/drug_toxicity/` (dilirank/dilist/livertox/unitox/) | — | ✅ |

### Research Idea 知识来源

| 知识点 | 源文件 | 备注 |
|--------|--------|------|
| Idea 7 字段结构 | research-idea-explorer（未 clone，仅在线引用） | GitHub: research-idea-explorer |
| 6 种创意 Persona | research-idea-explorer | |
| DNL 7-section 阅读框架 | ResearchClaw-syr（未 clone，仅在线引用） | GitHub: syr-cn/ResearchClaw |
| Gap 识别类别 | research-idea-explorer + ResearchClaw-syr | |
| Anchored review scoring | Idea2Paper（未 clone，仅在线引用） | GitHub: Idea2Paper |
