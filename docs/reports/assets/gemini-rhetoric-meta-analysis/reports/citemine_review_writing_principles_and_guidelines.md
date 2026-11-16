# 生命科学顶级综述全景实证规律、写作方法论与 CiteMine Deep Research 落地指南
### Comprehensive Empirical Laws, Rhetorical Methodology & Implementation Guidelines for CiteMine Deep Research Reviews

> [!NOTE]
> **指南背景与定位**：
> 在 CiteMine 的产品定位中，**Deep Research（DR）的核心价值不是“替你写综述”，而是“替你读文献、为你绘制领域认知地图”**，对标高年级生医博士生耗时两周完成的顶级 Journal Club 深度调研。
> 本指南将我们基于全库真实文献挖掘出的**实证量化规律（223 篇综述 vs 869 篇原创论著的五等分位对比）**与 CiteMine 标杆文献（*Hou et al. 2021 Nature Reviews Materials*, *Pardi et al. 2018 Nature Reviews Drug Discovery*, *Mitchell et al. 2021*）进行深度整合，提炼出一套兼具**人类学者写作指导**与**CiteMine AI 综述生成引擎优化**的完整方法论。

```mermaid
flowchart TD
    A["CiteMine Deep Research 综述定位: 【认知制图 (Cartography of Knowledge)】"] --> B["第一篇章：综述与论著的五大实证倒置规律 (Funnel Inversion / Late-We / Dual Navigation)"]
    A --> C["第二篇章：顶级综述 (Nature Reviews 标准) 的六层宏观架构"]
    A --> D["第三篇章：综述正文的四大微观段落步类 (Consensus / Lineage / Pivotal / Adjudication)"]
    A --> E["第四篇章：证据呈现与矛盾裁决技法 (Summary Tables / Trade-offs / Figure Captions)"]
    A --> F["第五篇章：赋能 CiteMine Deep Research 的 7 大系统落地规范与代码级提示词改造"]
```

---

## 第一篇章：综述与原创论著的五大核心实证规律（The 5 Empirical Laws）

通过对全库语料库中 **综述（Narrative Reviews，$N=223$ 篇标注集，451 篇元数据集）** 与 **原创论著（Original Articles，$N=869$ 篇标注集，2,179 篇元数据集）** 的深度对比，我们确立了生命科学学术综述的五大客观规律：

![Review Law 1: Quintile Funnel Comparison](../../../../assets/gemini-rhetoric-review_law1_quintile_funnel_comparison.png)

### 规律一：漏斗动作的“彻底倒置”（The Funnel Inversion）
在 Q1~Q5 五等分位逐句分析中，综述与原创论著在行文终点形成了鲜明的“X 型交叉”：

| 篇章动作 (CARS Moves) | 原创论著 (Articles, $N=869$) Q1 $\to$ Q5 | 权威综述 (Reviews, $N=223$) Q1 $\to$ Q5 | 核心学术机理与文体倒置 |
| :--- | :--- | :--- | :--- |
| **Broad context (宏观背景)** | 26.4% $\to$ 0.9% | 25.6% $\to$ 0.9% | 均遵循标准漏斗开篇，由大入小。 |
| **Specific context (机制深化)** | 64.0% $\to$ 15.6% | 35.7% $\to$ 15.8% | 综述在中段（Q2~Q4 占 31%~44%）持续铺陈跨研究机理。 |
| **Findings (自身突破剧透)** | 0.8% $\to$ **26.6%**（压倒性高位） | 0.3% $\to$ **4.2%**（被严格抑制） | **综述不生产一手数据**：综述没有“自己的实验突破”，引言末尾写“我们发现了……”会导致严重文体错位。 |
| **Roadmap (章节导读路标)** | 0.2% $\to$ **7.0%**（末尾近乎绝迹） | 0.3% $\to$ **18.3% ~ 29.9%**（爆发式激增） | **论著是冲锋枪，综述是地图仪**：论著直奔自身成果，视导读为冗余；综述是导游，引言结尾必须清晰勾勒全文航海图。 |

---

![Review Law 2: We-Arrival and Navigation Mandate](../../../../assets/gemini-rhetoric-review_law2_linguistics_and_we_arrival.png)

### 规律二：第一人称的“迟缓现身法则”（The Late-We Law）
- **原创论著**：第一人称现身时机中位数为 **64.3%**（均值 58.5%），作者在交待完前人痛点后，通常在引言刚过半时就以 *“Here, we show that...”* 强势现身；
- **权威综述**：第一人称出场分布呈现**严重右偏（Right-skewed）**，中位数急剧推迟至 **76.7%**（均值 62.1%）！
- **机制**：权威综述前 75% 的篇幅用于建立神圣的“学术全景展示区”（历史演进、化学悖论、核心瓶颈），作者在宏观画卷完全铺展完毕后，才在最后 25% 首次以第一人称（*“In this Review, we synthesize...”*）划定调研范围。

### 规律三：双重导航律（The Dual Navigation Mandate）
- **摘要导航律（Abstract Roadmap）**：综述摘要中出现显式导航句的比例高达 **29.3%**，是论著（3.8%）的 **7.7 倍**；
- **引言导航律（Introduction Roadmap）**：综述引言末尾出现显式导航句的比例高达 **29.9%**，是论著（7.0%）的 **4.3 倍**。
- 权威综述在摘要与引言两个入口处，均强制要求约 30% 的篇幅用于向读者预告章节架构。

### 规律四：主题聚合与共识锚定（Thematic Clustering over Authorship Narrative）
- **并列引用率高达 17.2%**：综述段落中并列引用多篇独立证据（`[E1][E2][E3]`）的比例显著超越论著；
- **彻底杜绝“流水账记叙”**：严禁按作者平铺（*“Zhang 等人做了 A……随后 Wang 等人做了 B……”*），必须按生物学机制、载体代际或靶点分类横向综合，以共识规律作为 Topic Sentence。

### 规律五：前瞻转化导向律（Translational Horizon Law）
实证分析 2,024 个综述收尾段落表明，综述的最后一章绝对不是“总结（Summary）”：
- **临床转化焦点（Clinical Translation）** 占据了 **24.9%** 的篇幅；
- **未来前景与前沿技术（Future Horizons）** 占据了 **10.2%**；
- **未解瓶颈与卡脖子难题（Unmet Challenges）** 占据了 **4.8%**。
收尾必须从“重复结论”升级为“提炼 3 个未解技术瓶颈 + 指明未来 5~10 年攻关路线图”。

---

![Empirical Rhetorical Inversion: Reviews vs Original Articles](../../../../assets/gemini-rhetoric-review_vs_article_rhetorical_inversion.png)

---

## 第二篇章：顶刊综述（Nature Reviews 标准）的六层宏观架构

以 *Hou et al. 2021*（LNP mRNA 递送）与 *Pardi et al. 2018* 为蓝本，一篇顶级生医综述必须由六个不可分割的层次构成：

### 1. Title & Abstract（范围界定与时效性论证）
- **标题**：清晰直白，直击技术/疾病焦点（如 *Lipid nanoparticles for mRNA delivery*），杜绝花哨隐喻；
- **摘要四步走标准模板**：
  ```
  [Background (1-2句)] + [Core Dilemma / Bottleneck (1句)] + [Milestone Progress (1-2句)] + [Mandatory Scope Roadmap (1-2句)]
  ```
  *范式*：*“Messenger RNA (mRNA) has emerged as a new category of therapeutic agent... However, targeted delivery and endosomal escape remain challenging... In this Review, we discuss the design of lipid nanoparticles... examine physiological barriers... and provide future possibilities and remaining challenges.”*

### 2. Introduction（引言：为什么是现在？/ The "Why Now" Imperative）
权威综述的引言承担三大核心任务：
- **历史时间轴（Chronological Milestones）**：从基础科学起源（1961 年 mRNA 发现、1990 年首次动物实验）到爆发拐点；
- **核心工程/生物学悖论（The Central Dilemma）**：为什么前人做不好？为什么现在到了必须系统梳理的时刻？
- **引言压轴段落（The Standard Review Roadmap Paragraph）**：
  > *“In this Review, we briefly overview representative lipid nanoparticles used for mRNA delivery and describe key steps in preclinical development, including overcoming physiological barriers, administration routes, and safety profiles. Finally, we highlight important examples in clinical studies and provide future perspectives for the field.”*

### 3. Thematic Body Sections（主题化正文：分类演进与代际演化）
正文必须划分为 3~5 个具有递进关系的宏观主题（Thematic Sections）：
- **第一轴：化学与材料分类谱系（Materials & Chemistry）**：从阳离子脂质到可电离脂质（Ionizable lipids），推演化学修饰对解离常数（pKa）和毒性的调控；
- **第二轴：生物学机制与屏障跨越（Biological Barriers）**：从血液循环、网状内皮系统清除、血管渗漏到胞吞逃逸（Endosomal Escape）；
- **第三轴：给药途径与靶向组织（Administration Routes & Tropism）**：静脉、肌肉、吸入，肝脏靶向 vs 肝外靶向（脾、肺、骨髓）；
- **第四轴：临床管线转化进展（Clinical Landscape）**：传染病疫苗、肿瘤免疫、蛋白替代疗法。

### 4. Cross-Study Evidence Matrix（全景跨研究对比大表）
**没有一张高质量对比表的综述算不上顶级综述**。综述必须提供结构化的信息压缩：
- **表 1（材料/载体横向对比表）**：对比不同制剂的化学结构代码、粒径、载荷、转染效率、毒性与专利持有方；
- **表 2（在研临床试验全景表）**：候选药物代号、疾病适应症、载荷形式、临床分期（Phase I/II/III）、试验注册号（NCT ID）、主要终点与资助机构。

### 5. Critical Trade-offs & Contradiction Adjudication（权衡剖析与学术争议裁决）
顶刊综述与普通综述的差距在于**批判性深度（Critical Evaluation）**：
- **经典权衡分析（Coupled Trade-offs）**：例如著名的“PEG 悖论（PEG Dilemma）”——高比例 PEG 赋予纳米颗粒长血液循环寿命，但严重阻碍靶细胞的细胞摄取与内吞体逃逸；
- **争议裁决**：明确列出不同学派实验结果的冲突（如某载体在体外高表达但在荷瘤小鼠体内无法靶向的原因），从实验条件、动物种属差异和血清蛋白冠（Protein Corona）角度给出专业解释。

### 6. Roadblocks & Future Horizons（卡脖子瓶颈与攻关路线图）
综述收尾绝不能泛泛写“综上所述，该技术前景广阔”：
- 必须明确列出当前阻碍工业化或临床获批的 **3~4 个决定性技术壁垒（Bottlenecks）**；
- 给出清晰的研究路线图（Roadmap for Future Research），为下一代学者指明攻关靶标。

---

## 第三篇章：综述正文的四大微观段落步类（Paragraph Blueprints）

在段落微观尺度上，CiteMine 应引导 LLM 严格按照以下四种标准段落类型进行排布，杜绝流水账与单调平铺：

```mermaid
classDiagram
    class ReviewParagraphs {
        +ConsensusAndAnchor() 学界共识与基准锚点
        +DesignLineage() 代际演化与工程权衡
        +PivotalDissection() 关键里程碑深剖
        +ContradictionAdjudication() 学术争议裁决
    }
```

### 1. 共识与锚点段落（Consensus and Anchor Paragraph）—— 默认主力
- **结构法则**：首句直接陈述跨多项独立研究达成的共识，句尾密集并列引用 `[E3][E7][E12]`；紧接着从最严谨的代表性研究中抽取 1~2 个关键定量数据进行针尖落地。
- **范例**：
  > 离子化脂质的表观解离常数（pKa）是决定其体内递送效率的核心理化参数，学界普遍认为最佳的转染窗口位于 6.2 至 6.8 之间 [E3][E7][E12]。当 pKa 处于该区间时，纳米颗粒在生理 pH 7.4 的血液环境中保持电中性以避免网状内皮系统清除，而在进入酸性内吞体（pH ~5.5）后迅速质子化带正电，进而破坏内吞体膜释放 mRNA [E7]。例如，临床获批的 DLin-MC3-DMA 其 pKa 精准校准为 6.44，相较于早期的 DLin-DMA 其肝脏转染活性提升了近千倍 [E12]。

### 2. 代际演化与工程权衡段落（Design Lineage & Coupled Trade-off Paragraph）
- **结构法则**：步步推演上一代分子或系统的具体缺陷（Liabilities），阐明该缺陷如何激发化学结构改性，进而催生出下一代候选物。
- **范例**：
  > 第一代阳离子脂质（如 DOTMA 和 DOTAP）虽能高效复合核酸，但其表面永久性正电荷在进入体内后会迅速结合带负电的血清蛋白，导致严重的细胞毒性与肺栓塞风险 [E2]。为解决这一体内毒性瓶颈，开发出了可电离的 DLin-DMA，通过引入可质子化的叔胺头部克服了毒性难题 [E5]。然而，DLin-DMA 在体内代谢缓慢，容易导致肝脏蓄积毒性。这进一步驱动了可生物降解脂质（如引入易水解酯键的 SM-102 和 ALC-0315）的开发，使载体在完成胞内递送后 24 小时内迅速降解排出 [E8]。

### 3. 关键里程碑深剖段落（Pivotal Study Dissection Paragraph）—— 节制使用（每节至多 1 段）
- **结构法则**：当一个技术方向由某项里程碑实验或关键 Phase III 临床试验托底时，用一整段对该研究的模型设计、终点设置与边界条件进行特写。
- **范例**：
  > 在关键的 mRNA-1273 III 期临床试验（COVE 研究）中，30,420 名受试者以 1:1 比例随机接受 100 μg 剂量的 LNP-mRNA 或安慰剂注射 [E19]。该试验以确认感染症状为主要终点，结果显示疫苗展现出 94.1%（95% CI, 89.3–96.8%）的极高保护效力 [E19]。值得注意的是，重度不良事件主要表现为短暂的注射部位疼痛和疲劳，且在接种第二剂后更为显著，提示 LNP 载体固有的佐剂效应在激发系统性免疫应答中的双刃剑作用 [E20]。

### 4. 学术争议裁决段落（Contradiction Adjudication Paragraph）—— 综述的灵魂
- **结构法则**：明确点出文献分歧，拒绝抹平矛盾；分析导致分歧的技术变量（体外 vs 体内、检测时间窗口、模型差异），给出裁决结论。
- **范例**：
  > 关于 PEG 脂质是否必须在靶细胞摄取前从纳米颗粒表面脱落，文献中长期存在争议 [E14][E28]。早期的体外实验表明，不可脱落的 PEG 脂质（如 PEG2000-DSG）能显著维持颗粒稳定性，因而被认为有利于细胞摄取 [E28]。然而，随后的活体活细胞成像研究得出了相反结论：滞留在表面的 PEG 链会形成强烈的空间位阻，几乎完全阻止内吞体膜与脂质颗粒发生融合 [E14]。这种表观矛盾的根源在于体外培养体系缺乏血清蛋白竞争，而在真实的生理血液环境下，可快速脱落的短烷基链 PEG（如 PEG2000-DMG）才能在血液循环与内吞逃逸之间达成有效平衡 [E14][E29]。

---

## 第四篇章：证据呈现与矛盾裁决技法（Synthesis Tools）

### 1. 结构化大表设计范式（The Evidence Table Standard）
在涉及多疗法/多载体横向比较时，必须输出结构化 Markdown 表格：

| 候选制剂 / 平台 | 载荷类型 | 关键化学修饰 / 特征 | 研发/临床分期 | 关键有效性数据 | 主要毒性与瓶颈 | 核心参考文献 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **mRNA-1273 (Moderna)** | 完整长 mRNA | SM-102 (可生物降解脂质, pKa 6.75) | 已上市 (FDA/EMA 获批) | 保护效力 94.1% (95% CI 89-97%) | 瞬时发热、注射部位疼痛 | [E19][E20] |
| **BNT162b2 (BioNTech)** | 假尿苷修饰 mRNA | ALC-0315 (可离子化脂质, pKa 6.09) | 已上市 (FDA/EMA 获批) | 保护效力 95.0% (95% CI 90-98%) | 超低温存储 (-80°C) | [E21] |
| **NTLA-2001 (Intellia)** | Cas9 mRNA + sgRNA | 肝靶向 LNP 制剂 | Phase I/II 临床试验 | 血清 TTR 蛋白降低 87% | 肝外器官靶向不足 | [E15] |

### 2. 机制图表的设计与证据图注（Figure with Evidence Caption）
当描述多步骤级联机制时，正文穿插 Mermaid 流程图，图表下方必须紧跟证据图注：
```markdown
```mermaid
flowchart LR
    A["静脉给药 (IV)"] --> B["ApoE 蛋白冠吸附"]
    B --> C["肝实质细胞 LDLR 受体介导胞吞"]
    C --> D["早期内吞体 (pH 6.5)"]
    D --> E["离子化脂质质子化 (pKa 6.4)"]
    E --> F["内吞体膜融合与破裂"]
    F --> G["mRNA 胞质释放与核糖体翻译"]
```
**图 1. LNP 介导的 mRNA 肝内靶向与内吞体逃逸级联机制 [E7][E12][E14]。**
图注必须逐一标注各节点的证据来源，且图表中禁止堆砌复杂文本。
```

---

## 第五篇章：赋能 CiteMine Deep Research 的 7 大系统落地规范

基于全量实证发现，将上述原则直接固化至 CiteMine 生产代码的提示词系统中：

### 1. 修改 Outline Agent 提示词（强制综述主题轴）
```typescript
// 强制大纲按科学主题而非文献来源展开
const DR_OUTLINE_REVIEW_RULES = `
- Every body section MUST be framed around a scientific thesis, biological barrier, chemical lineage, or clinical decision problem, NEVER around individual papers, authors, or database sources.
- The report MUST contain at least one Dedicated Contradiction/Discrepancy Subsection that explicitly adjudicates conflicting findings across independent studies.
- The final section MUST NOT be titled "Summary" or "Conclusion"; it MUST be titled "Unmet Challenges, Roadblocks, and Future Perspectives".
`;
```

### 2. 修改 Section Writer 提示词（强制引言 Roadmap 与迟缓第一人称）
```typescript
// 固化迟缓第一人称法则 (76.7% 线) 与引言导航律 (29.9% 线)
const DR_INTRO_REVIEW_RULES = `
- In Section 1 (Introduction), the first 75% of the text MUST remain completely objective, laying out the disease burden, historical milestones, and fundamental engineering/biological dilemma.
- The author/system's first-person voice ("In this review, we examine...") MUST be delayed until the final paragraph of the Introduction (the 75%–100% region).
- The final paragraph of Section 1 MUST provide an explicit Structural Roadmap forecasting what each subsequent section analyzes.
- The Introduction MUST NOT spoil the detailed experimental findings of subsequent sections.
`;
```

### 3. 修改 Section Writer 正文提示词（强制四大段落步类）
```typescript
const DR_BODY_REVIEW_RULES = `
- Every body paragraph must match one of the four standard review paragraph types:
  1. Consensus & Anchor Paragraph (Generalizing topic sentence with [E#][E#] clusters followed by 1-2 quantitative anchors).
  2. Design Lineage & Trade-off Paragraph (Step-by-step chemical/engineering modification).
  3. Pivotal Study Dissection Paragraph (At most 1 per section for landmark Phase III trials).
  4. Contradiction Adjudication Paragraph (Explaining concrete experimental disagreements).
- NEVER report sequential papers ("Zhang et al. found... Wang et al. showed..."). Group papers by biological mechanism or clinical claim.
`;
```

### 4. 修改 Reviewer Agent 提示词（质量审查门禁）
```typescript
// 将综述三大硬伤设为阻塞性缺陷 (MAJOR ISSUES)
const DR_REVIEWER_CHECKS = `
- Sequential paper reporting ("Zhang et al. found... Wang et al. showed...") without synthesizing cross-study consensus: MAJOR issue.
- Introduction lacking a clear structural roadmap paragraph in its final quarter: MAJOR issue.
- Report lacking a cross-study comparison table with concrete quantitative endpoints: MAJOR issue.
- Concluding section that merely summarizes previous sections without identifying forward-looking bottlenecks and clinical horizons: MINOR issue.
`;
```

### 5. 联动 Research Gap 自动化挖掘引擎
在综述收尾阶段，联动 `docs/plans/2026-11-11-background-discourse-gap-mining.md` 所规划的入库文献 Q2~Q3 Research Gap 抽取引擎：
- 自动调取当前检索课题下所有论文标记为 `Prior evidence & gaps` 的句子；
- 在最后一章 **“Roadblocks, Unmet Clinical Needs, and Future Perspectives”** 中一键聚类输出领域最核心的卡脖子难题。
