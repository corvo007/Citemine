# 基于全量实证数据的生命科学综述（Review）修辞规律与写作准则
### Empirical Rhetorical Laws of Biomedical Reviews: A Comparative Meta-Analysis for CiteMine Deep Research

> [!NOTE]
> **研究对象与实证样本**：
> 本报告严格遵循前序讨论的实证分析框架，将语料库全量划分为 **综述（Narrative Reviews，$N=223$ 篇标注集，451 篇元数据集）** 与 **原创论著（Original Articles，$N=869$ 篇标注集，2,179 篇元数据集）** 两个严格对照组，从五等分位动作漏斗、第一人称现身时机（We-Arrival）、确定性语气（Epistemic Stance）、破题诱饵及收尾前瞻等维度，系统提炼**生命科学权威综述的五大客观规律**。

```mermaid
flowchart TD
    subgraph ReviewLaws["生命科学权威综述五大实证规律 (The 5 Empirical Laws)"]
        direction TB
        L1["规律一：漏斗倒置律 (The Funnel Inversion)<br>Q5 Roadmap 达 18.3%~29.9% / 成果剧透暴跌至 4.2%"]
        L2["规律二：迟缓现身律 (The Late-We Law)<br>第一人称中位数推迟至 76.7% (最后 1/4 声明范围)"]
        L3["规律三：双重导航律 (The Navigation Mandate)<br>摘要 (29.3%) 与引言 (29.9%) 双双强制嵌入结构路标"]
        L4["规律四：主题聚合与共识锚定 (Thematic Clustering)<br>按机制/材料/靶点纵深展开，多文献并列引用比高达 17.2%"]
        L5["规律五：前瞻转化导向律 (Translational Horizon Law)<br>收尾 24.9% 锁定临床转化，10.2% 锁定未来前景，拒绝空洞总结"]
    end
    ReviewLaws --> C["赋能 CiteMine Deep Research: 提示词工程与段落生成状态机优化"]
```

---

## 核心量化规律总览对照表（Review vs. Article Benchmark）

| 量化分析维度 | 原创论著 (Original Articles) | 权威综述 (Narrative Reviews) | 规律解构与学术逻辑差异 |
| :--- | :--- | :--- | :--- |
| **1. Q5 行文路标 (Roadmap)** | **7.0%**（末尾近乎绝迹） | **18.3% ~ 29.9%**（爆发性激增） | **导游职能**：综述承担“领域制图”使命，引言结尾必须有详尽的章节内容导航。 |
| **2. Q5 成果剧透 (Findings)** | **26.6%**（压倒性高位） | **4.2% ~ 5.4%**（被完全压制） | **无一手数据可剧透**：综述没有自身实验突破，如果写“我们发现了……”会导致严重文体错位。 |
| **3. 第一人称出场 (We-Arrival)** | 均值 58.5%，**中位数 64.3%** | 均值 62.1%，**中位数 76.7%** | **迟缓现身**：综述作者在前 3/4 保持高度匿名的客观背景铺垫，直到最后 1/4 才出场界定范围。 |
| **4. 摘要导航句 (Abstract Roadmap)** | **3.8%**（几乎不出现） | **29.3%**（接近三成篇幅） | **摘要双重路标**：综述摘要在给出背景和痛点后，必定有一句明确预告全文覆盖的主题范围。 |
| **5. 破题模式 (Sentence 1)** | 疾病威胁 31.1% / 分子机制 13.8% | 疾病威胁 30.0% / **分子机制 16.1%** | **机制优先**：综述更偏好从根本性的生物学/病理学实体定义切入（16.1%），减少技术平台套话。 |
| **6. 结尾收束方向** | 重复研究目的与自身发现 | **临床转化 24.9% / 未来前景 10.2%** | **前瞻路线图**：综述收尾聚焦行业未满足挑战（4.8%）与临床转化路径，绝非机械总结。 |

---

## 规律一：漏斗结构的“彻底倒置”（The Funnel Inversion）

![Review Law 1: Quintile Funnel Comparison](../../../../assets/gemini-rhetoric-review_law1_quintile_funnel_comparison.png)

### 1.1 实证矩阵对比分析
在对 223 篇综述的 Q1~Q5 五等分位逐句分析中，其引言结构与原创论著形成了鲜明的“X 型交叉”：
- **`Findings & significance`（自身成果剧透）**：
  - 论著从 Q1 的 0.8% 持续狂飙至 Q5 的 **26.6%**（顶刊更是高达 35.2%）；
  - 综述在 Q1~Q3 几乎为 0%（0.3%~2.4%），在 Q5 也仅仅微升至 **4.2%**。综述将自身定位为“中立评判者”，绝不在引言末尾宣称自身的重大发现。
- **`Roadmap`（章节导读与结构路标）**：
  - 论著在 Q5 仅占 **7.0%**（且随年份演进持续萎缩至 4.9%）；
  - 综述在 Q1~Q3 严格压制在 0.3%~1.2%，但一进入 Q5 瞬间**爆发式跳涨至 18.3%~29.9%**！

> [!IMPORTANT]
> **对 CiteMine Deep Research 的直接准则**：
> CiteMine DR 撰写综述报告的引言时，**绝对禁止**模仿论著在引言末尾宣称“本研究发现了 X、揭示了 Y”，这是典型的“论著幻觉”；相反，**引言末尾必须严格执行 Roadmap 航海图**，用 2~3 句话明确写出：“本综述第 2 节系统梳理……第 3 节对比分析……第 4 节探讨临床管线……最后给出未来技术攻关挑战与路线图”。

---

## 规律二：第一人称的“迟缓现身法则”（The Late-We Law）

![Review Law 2: We-Arrival and Navigation Mandate](../../../../assets/gemini-rhetoric-review_law2_linguistics_and_we_arrival.png)

### 2.1 76.7% 的黄金界定线
左侧概率密度分布图（KDE）清晰展现了综述作者与论著作者在“现身时机”上的深刻差异：
- **原创论著**：第一人称出场呈现宽幅单峰分布，中位数为 **64.3%**（均值 58.5%）。作者在交待完前人空白后，通常在引言刚过半时就以 *“Here, we show that...”* 强势介入；
- **权威综述**：第一人称出场分布呈现**严重右偏（Right-skewed）**，中位数急剧推迟至 **76.7%**（均值 62.1%）！

### 2.2 为什么综述必须“极度克制、迟缓现身”？
在权威生医综述中，引言前 75% 的空间是神圣的“学术全景展示区”：
1. **Q1（前 20%）**：建立疾病与生物学实体的全球图景；
2. **Q2–Q3（20%~60%）**：层层梳理该领域的历史演进（Chronological milestones）、核心化学/工程悖论与未解瓶颈；
3. **Q4 结尾至 Q5（最后 25%）**：在宏观画卷完全铺展完毕后，作者才首次以第一人称登场：
   > *“In this Review, we synthesize recent advances in... and delineate remaining barriers to clinical translation.”*

> [!TIP]
> **CiteMine DR 提示词约束**：
> 在生成 Deep Research 引言时，前 3 个段落必须保持完全的第三人称客观事实陈述，禁止过早出现 *“In this report, we evaluate...”*；只有在引言的最后一个独立段落中，才允许使用 *“In this review, we examine...”* 正式界定综述的调研边界。

---

## 规律三：双重导航律（The Dual Navigation Mandate）

实证数据显示，权威综述对结构导航的要求贯穿了“摘要”与“引言”两个入口：
- **摘要导航律（Abstract Roadmap）**：综述摘要中出现显式导航句的比例高达 **29.3%**，是论著（3.8%）的 **7.7 倍**；
- **引言导航律（Introduction Roadmap）**：综述引言末尾出现显式导航句的比例高达 **29.9%**，是论著（7.0%）的 **4.3 倍**。

### 标准综述摘要双重模板：
```
[Background (1-2句)] + [Core Dilemma / Bottleneck (1句)] + [Milestone Progress (1-2句)] + [Mandatory Scope Roadmap (1-2句)]
```
- **典型范式（Hou et al. 2021 Nature Reviews Materials）**：
  > *"Messenger RNA (mRNA) has emerged as a new category of therapeutic agent... However, targeted delivery and endosomal escape remain challenging... In this Review, we discuss the design of lipid nanoparticles... examine physiological barriers... consider key translation points... and provide future possibilities and remaining challenges."*

---

## 规律四：正文的主题聚合与共识锚定（Thematic Clustering over Authorship Narrative）

通过对数据库内 24,775 个综述段落的检索与分析，我们发现权威综述在正文展开方式上与论著截然不同：

### 4.1 彻底抛弃“按作者/按文献记流水账”
- **低级综述的常见硬伤**：按时间或作者平铺（*“2021 年 Zhang 等人合成了 X 纳米粒……随后 2022 年 Wang 等人评估了 Y 纳米粒……最近 Li 等人研究了 Z 递送系统……”*）。这种写法毫无综合性，属于文献搬运工；
- **顶级综述的实证特征（多文献并列引用率达 17.2%）**：
  权威综述必须以**科学问题或技术维度**为横向坐标轴。一个段落往往以一个普遍性规律开篇，句末同时并列引用多篇独立证据：
  > *“Ionizable lipids with an apparent pKa between 6.2 and 6.8 show superior hepatic transfection efficiency across multiple formulation platforms [E3][E7][E12].”*

### 4.2 综述正文的标准四大段落排布模式
1. **共识与基准锚点段（Consensus & Anchor）**：70% 的正文段落属于此类，阐明公认机制并给出一两个最具说服力的定量锚点；
2. **代际演进与工程权衡段（Design Lineage & Trade-offs）**：剖析前代缺陷如何推动后代分子改良（如永久带电阳离子脂质 ➔ 可电离脂质 ➔ 可生物降解易水解脂质）；
3. **关键里程碑深剖段（Pivotal Dissection）**：仅用于关键 III 期临床试验或重磅机制发现；
4. **学术争议裁决段（Contradiction Adjudication）**：点出体外高活性与体内无效的矛盾，从血清蛋白冠和网状内皮系统清除角度给出专业裁决。

---

## 规律五：收尾的前瞻转化导向律（Translational Horizon Law）

实证分析 2,024 个综述收尾段落表明，综述的最后一章绝对不是“总结（Summary）”，而是**“未满足挑战与前瞻路线图（Roadblocks & Future Perspectives）”**：
- **临床转化焦点（Clinical Translation）** 占据了 **24.9%** 的句子篇幅；
- **未来前景与前沿技术（Future Horizons）** 占据了 **10.2%**；
- **未解瓶颈与卡脖子难题（Unmet Challenges & Bottlenecks）** 占据了 **4.8%**。

权威综述的收尾范式：
1. **提炼未解硬骨头**：明确列出当前阻碍临床获批的 3 个最核心瓶颈（例如：肝外靶向难题、长期重复给药产生的抗 PEG 抗体、常温冷链稳定性）；
2. **给出未来 5~10 年攻关路线图**：指明需要材料学家、结构生物学家和临床医生跨学科协同的具体突破口。

---

## 赋能 CiteMine Deep Research 的提示词改造规则（Implementation Specs）

基于上述实证规律，建议直接对 CiteMine Deep Research 的 Prompt 系统实施以下关键参数固化：

### 1. 修改 Outline Agent 提示词（强制综述主题轴）
```typescript
// 强制禁止以论文或数据库为章节标题
const DR_OUTLINE_REVIEW_RULES = `
- Every body section MUST be framed around a scientific thesis, biological barrier, chemical lineage, or clinical decision problem, NEVER around individual papers, authors, or database sources.
- The report MUST contain at least one Dedicated Contradiction/Discrepancy Subsection that explicitly adjudicates conflicting findings across independent studies.
- The final section MUST NOT be titled "Summary" or "Conclusion"; it MUST be titled "Unmet Challenges, Roadblocks, and Future Perspectives".
`;
```

### 2. 修改 Section Writer 提示词（强制引言 Roadmap 与迟缓第一人称）
```typescript
// 固化迟缓第一人称法则与引言导航律
const DR_INTRO_REVIEW_RULES = `
- In Section 1 (Introduction), the first 75% of the text MUST remain completely objective, laying out the disease burden, historical milestones, and fundamental engineering/biological dilemma.
- The author/system's first-person voice ("In this review, we examine...") MUST be delayed until the final paragraph of the Introduction (the 75%–100% region).
- The final paragraph of Section 1 MUST provide an explicit Structural Roadmap forecasting what each subsequent section analyzes.
`;
```

### 3. 修改 Reviewer Agent 提示词（质量审查门禁）
```typescript
// 将综述三大硬伤设为阻塞性缺陷
const DR_REVIEWER_CHECKS = `
- Sequential paper reporting ("Zhang et al. found... Wang et al. showed...") without synthesizing cross-study consensus: MAJOR issue.
- Introduction lacking a clear structural roadmap paragraph in its final quarter: MAJOR issue.
- Report lacking a cross-study comparison table with concrete quantitative endpoints: MAJOR issue.
- Concluding section that merely summarizes previous sections without identifying forward-looking bottlenecks and clinical horizons: MINOR issue.
`;
```
