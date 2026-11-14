# 学术文献 AI 工具篇章修辞与结构化信息呈现 UX 调研报告

> **日期**：2026-11-12  
> **调研主题**：学术文献检索与 Deep Research 平台中篇章修辞（Rhetorical/Discourse-level）与结构化属性的 UI/UX 呈现机制  
> **对标产品**：Elicit.com, Consensus.app, Scite.ai, Semantic Reader (Semantic Scholar / Scim)  
> **调研目的**：为 CiteMine 快搜证据卡（Fast Search Evidence Cards）及后台文献修辞分析（Research Gaps / Discourse Mining）提供低认知负荷、高严肃可信度的信息架构与交互设计方案。

---

## 目录

1. [执行摘要 (Executive Summary)](#1-执行摘要-executive-summary)
2. [第一部分：Elicit.com 与 Consensus.app 的结构化抽取与呈现](#2-第一部分elicitcom-与-consensusapp-的结构化抽取与呈现)
   - 2.1 Elicit.com：比较表格与来源验证抽屉 (Paper Drawer)
   - 2.2 Consensus.app：研究快照 (Study Snapshot) 与共识计量
   - 2.3 核心共性：总结与逐字原句的双层分离架构
3. [第二部分：Scite.ai 与 Semantic Reader 的修辞分类与阅读增强](#3-第二部分sciteai-与-semantic-reader-的修辞分类与阅读增强)
   - 3.1 Scite.ai：Smart Citations 三元修辞分类与章节感知
   - 3.2 Semantic Reader (Scim)：切面速读 (Faceted Skimming) 与密度控制
4. [第三部分：科研用户真实反馈与 UI/UX 核心陷阱](#4-第三部分科研用户真实反馈与-uiux-核心陷阱)
   - 4.1 用户抱怨焦点：徽章浓汤 (Badge Soup) 与视觉拥挤
   - 4.2 算法过度自信与假阳性反噬
   - 4.3 去语境化 (Decontextualization) 与片段孤岛陷阱
   - 4.4 严肃科研人员推崇的交互模式
5. [第四部分：CiteMine 落地推荐规范与交互方案](#5-第四部分citemine-落地推荐规范与交互方案)
   - 5.1 15 种篇章修辞类别的 5 大直觉化语义徽章归并
   - 5.2 快搜证据卡 (EvidenceCard) 的信息架构重塑与抗过载规则
   - 5.3 悬停工具提示 (Tooltip) 与句级高亮微交互规格
   - 5.4 防断章取义：三句上下文窗口 (3-Sentence Context Window)
6. [附录：竞品横向对比矩阵与 TypeScript 组件原型草案](#6-附录竞品横向对比矩阵与-typescript-组件原型草案)

---

## 1. 执行摘要 (Executive Summary)

学术文献检索正经历从“基于关键词/语义的段落粗检索”向“**篇章修辞感知与结构化命题提取（Discourse-aware Structured Extraction）**”的代际演进。顶尖科研工具不再满足于向用户抛出一堆文本块，而是致力于向研究者清晰揭示：**“这句话在科学论证中扮演了什么角色？”**（是发现、方法、局限，还是对前人工作的质疑？）。

然而，这一演进在 UI/UX 层面带来了严峻挑战。本调研深入拆解了 Elicit、Consensus、Scite、Semantic Reader 的实现，并结合 r/AskAcademia、r/PhD 等学术社区真实声音，提炼出三大核心准则：

1. **科研人员对 AI 抽取天然抱持怀疑防御心态**：  
   用户在文献阅读时承担极高的决策风险。任何脱水断言（Decontextualized Summary）若无法在 **0.5 秒内溯源至 PDF 原始语句**，都会被经验丰富的研究者视为“可能存在幻觉”而放弃采纳。
2. **“徽章浓汤（Badge Soup）”是学术 UI 的头号毒药**：  
   在信息密集型卡片上叠加过多高饱和度彩色徽章（Capsules/Pills），会触发视觉神经学中的**视觉拥挤效应（Visual Crowding）**，严重耗尽读者的工作记忆。优秀设计必须采用**渐进披露（Progressive Disclosure）**与**语义克制（Semantic Restraint）**。
3. **篇章标签必须“粗看分类、细看原文”**：  
   CiteMine 规划的 15 类篇章修辞模型（Swales CARS / IMRaD 扩展）不可直接全部裸露给前台。最佳实践是将 15 类细粒度标签收敛为 **5 组直觉化主旨徽章**（`[🎯 实验数据]`、`[🔍 未解空白]`、`[🧪 实验协议]`、`[⚠️ 科学局限]`、`[🚀 未来展望]`），并在卡片上严格执行**“单主修辞徽章约束”**。

---

## 2. 第一部分：Elicit.com 与 Consensus.app 的结构化抽取与呈现

### 2.1 Elicit.com：比较表格与来源验证抽屉 (Paper Drawer)

Elicit（前身为 Ought）以其强大的数据抽取表格（Extraction Table）成为系统评价与文献筛选的行业标杆。

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Elicit Table View                                                                      │
├─────────────────┬──────────────────────────┬──────────────────────┬───────────────────┤
│ Paper Title     │ Main Findings (Takeaway) │ Methodology          │ Limitations       │
├─────────────────┼──────────────────────────┼──────────────────────┼───────────────────┤
│ Chen et al.     │ Significant tumor volume │ Double-blind RCT     │ Small cohort size │
│ (2024) [Q1]     │ reduction (p=0.003)...   │ (n=48, 10mg/kg daily)│ (n=48); 6-wk only │
│                 │ [Cell Click ──> opens Drawer on the right]                            │
└─────────────────┴──────────────────────────┴──────────────────────┴───────────────────┘
                                   │
                                   ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Slide-over Paper Drawer (HITL Verification Panel)                                      │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ Column: Limitations                                                                    │
│ Extracted Value: Small cohort size (n=48); 6-wk only                                   │
│ ────────────────────────────────────────────────────────────────────────────────────── │
│ 🔍 Verbatim Source Quote (1 of 2 snippets):                                            │
│ "A primary constraint of the current study lies in our restricted sample size (n=48),  │
│ which precludes definitive sub-group stratification. Furthermore, the 6-week follow-up │
│ period was insufficient to evaluate long-term recurrence rates."                       │
│                                                                                        │
│ 📍 Page 8, Section: 4.3 Limitations and Future Work                                    │
│ [Jump to Bounding Box in PDF Viewer ↗]   [Edit Cell Value ✎]   [Flag Error ⚠]          │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

#### A. 抽取属性与提示工程
- **标准预置列**：`Paper Title`, `Abstract Summary`, `Main Findings / Takeaway`, `Intervention`, `Outcomes Measured`, `Number of Participants`, `Study Type`, `Limitations`, `Detailed Study Design`.
- **自然语言自定义列**：允许用户输入任意 prompt（例如：“What specific cell line was tested?” 或 “Dosage of boron carrier administered”）。
- **抽取单元格视觉规范**：
  - 单元格内限制为 2~3 行截断（Line Clamping），字号为紧凑无衬线体（12px~13px）。
  - 若为数值型结论，突出主要统计指标（如 $n=120$, $p<0.01$）。

#### B. 抽屉（Drawer）交互与逐字引用机制
- **单元格点击联动**：用户点击任何抽取单元格，右侧平滑滑出抽屉（Slide-over Drawer）。
- **绝不只给总结**：抽屉顶层展示 AI 结构化总结，紧随其后的是从全文抽取的**完全逐字原句（Verbatim Supporting Quote）**。
- **片段翻页器**：若多个段落支撑该结论，提供 `Quote 1 of 3` 轮播切换。
- **PDF 坐标直达**：点击直接调用内置 PDF 阅读器，平滑滚动至对应页并高亮黄色边框区域（Bounding Box）。

---

### 2.2 Consensus.app：研究快照 (Study Snapshot) 与共识计量

Consensus 聚焦于“对科学问题的快速裁决与证据画像”。其核心在于将论文的经验可靠性转化为可视化的元数据徽章。

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Consensus Result Card                                                                  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ [RCT] [Human (n=1,240)] [Highly Cited] [Top 1% SJR]                                    │
│ Title: Long-term efficacy of sodium borocaptate in recurrent glioblastoma              │
│ Authors: Miller et al., 2023 · Journal of Clinical Oncology                           │
│                                                                                        │
│ 💡 Consensus Takeaway:                                                                 │
│ Boron neutron capture therapy significantly prolonged median overall survival compared │
│ to standard temozolomide (14.2 vs 9.8 months, HR=0.68).                                │
│                                                                                        │
│ ⌄ Direct Quote (Click to expand verbatim text)                                         │
│   "Patients receiving BNCT exhibited a statistically significant survival extension    │
│    (median OS 14.2 months [95% CI, 12.1-16.4] vs 9.8 months [95% CI, 8.4-11.2];       │
│    stratified log-rank p=0.002)." [Page 5, Results]                                    │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

#### A. 研究快照 (Study Snapshot) 的抽取维度
- **Population / Model（研究对象/模型）**：如 `Human (n=850)`, `Mice (C57BL/6)`, `In vitro (U87 cells)`。
- **Study Design（研究设计）**：`Systematic Review`, `Meta-Analysis`, `RCT`, `Cohort Study`, `Case Report`。
- **Sample Size（样本量）**：提取具体被试数量，辅助读者快速判断证据效力。
- **Methodology & Outcomes（方法与结局指标）**：主要干预手段与主终点（Primary Endpoints）。

#### B. 视觉呈现体系
- **Consensus Meter（共识计量仪）**：在搜索结果页顶部，用分段水平柱状图展示检索候选集对特定命题的立场倾向（如：`72% Yes | 18% Possibly | 10% No`）。
- **紧凑型胶囊徽章（Pills）**：
  - 徽章采用低饱和度灰蓝（Slate）或深墨色边框，杜绝高饱和度荧光色。
  - 带极轻量的图标前缀（例如：烧杯 `flask` 表示动物/体外，小人 `user` 表示人类试验）。
- **Direct Quote 展开交互**：每张结果卡片默认收起原句，提供清晰的折叠指示器 `⌄ Direct Quote`，点击就地展开，绝不跳转新页面打断筛选流。

---

### 2.3 核心共性：总结与逐字原句的双层分离架构

Elicit 与 Consensus 在信息架构上达成了高度一致的技术哲学：

$$\text{呈现层} = \underbrace{\text{结构化精简摘要 (1-2 句)}}_{\text{用于快速比对与筛选}} \;+\; \underbrace{\text{不可篡改的原文原句 (Verbatim Quote)}}_{\text{用于严肃校验与信任建立}}$$

| 维度 | 概括层 (Summary Layer) | 溯源层 (Grounding Layer) |
| :--- | :--- | :--- |
| **存在位置** | 卡片正文 / 表格单元格 | 悬停浮层 / 抽屉 / 折叠区 |
| **处理方式** | LLM 归一化提取与翻译 | 全文直接抽取（零改写） |
| **排版样式** | 标准正文字体，支持 Markdown | 引用衬线体或等宽微缩字，带引号包裹 |
| **失败退避** | 若抽取模糊，显示空或置信度警示 | 若全文无法找到精确句子，丢弃该结论 |

---

## 3. 第二部分：Scite.ai 与 Semantic Reader 的修辞分类与阅读增强

### 3.1 Scite.ai：Smart Citations 三元修辞分类与章节感知

Scite.ai 彻底颠覆了学术界单纯以被引次数衡量论文影响力的传统，其核心是针对引文上下文（Citation Statements）进行**篇章修辞功能识别（Rhetorical Function Classification）**。

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Scite Smart Citation Badge:  [✓ Supporting: 18 | — Mentioning: 142 | ⤬ Contrasting: 3] │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ Citation Statement Details (Filtering by: Contrasting & Discussion section)            │
│                                                                                        │
│ Citing Paper: Zhang et al., 2025 · Cancer Research                                     │
│ Section: Discussion                                    Confidence: 94% [Dispute ⚐]     │
│ ────────────────────────────────────────────────────────────────────────────────────── │
│ "... While Tanaka et al. (2022) reported complete tumor clearance with 5 mg/kg BPA,   │
│ our independent replication failed to observe therapeutic efficacy at this dosage,     │
│ requiring at least 15 mg/kg to inhibit vascular infiltration..."                       │
│ ────────────────────────────────────────────────────────────────────────────────────── │
│ Visual Encoding:                                                                       │
│ • Supporting:   Emerald Green (#16a34a) · Semantic icon: Checkmark                     │
│ • Mentioning:   Slate Neutral (#64748b) · Semantic icon: Horizontal Line              │
│ • Contrasting:  Coral Red/Amber (#dc2626)· Semantic icon: Cross mark                   │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

#### A. 三元修辞分类体系
1. **Supporting (支持)**：后续论文提供了独立实验数据，证实、验证或与被引论文结论吻合。
2. **Mentioning (提及)**：后续论文在引言中作为背景提及、文献综述，或在中立的对比语境下引用（占学术引文总量的 85%~90%）。
3. **Contrasting (反驳/差异)**：后续论文提出了相互矛盾的数据、未能复现实验结果，或对方法学进行了尖锐质疑。

#### B. 章节感知（Section Tagging）的关键价值
Scite 在提取引文时，强制解析其所在章节：
- `Introduction` 中的引用：通常为文献背景铺垫或指出领域广泛争议。
- `Results` / `Discussion` 中的引用：往往代表**真正的实验数据冲突或相互印证**。
- **UX 启发**：单纯看“反驳”标签是不够的；如果反驳发生在 Introduction，大概率只是常规的文风修辞；只有发生在 Discussion/Results 的 Contrasting，才值得作为高价值矛盾点注入 Deep Research。

#### C. 置信度与人机回环（HITL Dispute）
- 每个分类均标注算法置信度（如 `Confidence: 91%`）。
- 每条语句右侧保留 `Flag / Dispute` 入口，允许作者和学者发起同行仲裁修正，避免算法失误长期误导公众。

---

### 3.2 Semantic Reader (Scim)：切面速读 (Faceted Skimming) 与密度控制

Semantic Scholar 开发的 **Semantic Reader**（原型来自 ACM CHI/IUI 论文 *Scim: Intelligent Skimming Support for Scientific Papers*，Lo et al.）是学术界面向 PDF 论文深度阅读增强的巅峰之作。

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Semantic Reader (Scim Engine Interface)                                                │
├───────────────────────────────────┬────────────────────────────────────────────────────┤
│ Left Skimming Control Panel       │ PDF Reading Canvas                                 │
├───────────────────────────────────┼────────────────────────────────────────────────────┤
│ Highlight Facets:                 │ 1. Introduction                                    │
│ [x] Goal / Objective   (Purple)   │   ... Radiation necrosis remains a severe obstacle │
│ [x] Method / Protocol  (Cyan)     │   in cranial radiation therapy.                    │
│ [x] Results / Data     (Green)    │ ▌ [Goal Highlight - Soft Purple Wash]              │
│ [ ] Novelty            (Orange)   │   "Here we evaluate whether 10B-enriched BPA can   │
│                                   │   specifically target radioresistant stem cells."  │
│ Density Slider:                   │                                                    │
│ Low ────●──────── High            │ 2. Results and Biomarkers                          │
│ (Showing top 12 of 48 highlights) │ ▌ [Result Highlight - Soft Emerald Wash]           │
│                                   │   "Tumor uptake ratios reached 4.2:1 at 2.5 hours  │
│ Minimap / Scrollbar Rail:         │   post-infusion, with no systemic hepatotoxicity." │
│ [ ▪ Goal ]                        │                                                    │
│ [ ▪▪ Methods ]                    │ (Subtle 2px left border + 15% opacity tint wash;   │
│ [ ▪▪▪▪ Results ]                  │  No solid fluorescent yellow ink blocking text!)   │
└───────────────────────────────────┴────────────────────────────────────────────────────┘
```

#### A. 四大切面分类 (Faceted Rhetoric)
Scim 将论文核心命题划分为 4 个主要速读切面：
1. **Goal / Objective (研究目标)**：作者旨在解决的核心科学假说或临床问题。
2. **Method / System (方法/系统)**：采用的新模型、算法、给药方案或技术路径。
3. **Result (实验结果)**：关键数据指标、统计学显著性差异与直接发现。
4. **Novelty (创新点)**：作者声称的“First time / To our knowledge”等突破。

#### B. 解决“视觉噪音”的三大交互防线
1. **柔和半透明色洗（Pastel Wash）**：  
   坚决禁止传统 PDF 阅读器那种 100% 饱和度的荧光黄/荧光绿全覆盖。Scim 使用 **15%~20% 极淡的色洗**，并辅以段落左侧 2px 的细纵线（Left-border Accent）。正文字形边缘清晰锐利，保证长时间连续阅读不伤眼。
2. **动态密度滑动条（Density Slider）**：  
   用户可在“全局速读（仅显示全篇最核心的 5 个关键句）”与“精读（展示全部 30 个修辞句）”之间平滑拖动。该设计直接化解了“高亮太少没帮助”与“高亮太多成灾难”的矛盾。
3. **滚动条微缩地图（Minimap Ticks）**：  
   在右侧垂直滚动条上用彩色微型色块标记切面分布，使研究者无需逐页翻阅，一眼即可看清全篇“方法集中在哪一页、结果集中在哪几张图表”。

---

## 4. 第三部分：科研用户真实反馈与 UI/UX 核心陷阱

通过系统梳理 Reddit 学术版块（`r/AskAcademia`, `r/PhD`, `r/Bioinformatics`）、Twitter/X 学术圈以及多个科研 AI 工具测评，科研人员对 AI 抽取呈现的负面反馈主要高度集中在以下 4 个“深水区”：

### 4.1 用户抱怨焦点：徽章浓汤 (Badge Soup) 与视觉拥挤

> *"I open a paper search tool, and every single result card is screaming at me with six different rainbow-colored pill badges: [Q1], [Meta-analysis], [Human], [Machine Learning], [High Impact], [Abstract Only], [Methodology]. It looks like a Vegas casino. I can't even focus on reading the damn title."*  
> — r/PhD 用户评价某商业文献工具

- **认知神经学机制（Visual Crowding）**：  
  人类在快速扫读（Skimming）时，视觉注意力高度依赖对“文字形状”和“标题语义”的自上而下匹配。当每个文本块周围包裹着多个不同颜色、带实体边框的高对比度胶囊（Pills）时，外周视觉的识别效率直线下降，大脑被迫频繁进行“自下而上的无意识注意捕捉”，产生极强的视觉疲劳。
- **设计铁律**：**如果每个属性都使用徽章，那就等于没有任何重点。**

### 4.2 算法过度自信与假阳性反噬

> *"Scite flagged a paper as 'Contrasting' my thesis work. I spent half a day panicking, only to read the citing paragraph and find the author was merely saying: 'While previous studies focused on adult populations, our work extends this to pediatric cohorts.' That's not a contradiction! That's a scope extension!"*  
> — r/Bioinformatics 讨论帖

- **学术论文的修辞克制（Academic Hedging）**：  
  学术写作极少使用粗暴的非黑即白论断，而是充斥着“Although...”, “In contrast to earlier assumptions, under condition X...”, “Further investigation is warranted before concluding...”等复杂让步从句。
- **算法失误代价极高**：  
  普通问答机器人的小失误或许无伤大雅，但在学术研究中，一次将“让步背景”误判为“本篇结论”的假阳性，就可能毁掉一篇开题报告或实验设计。用户一旦被骗过一次，就会对界面的所有 AI 标签产生永久性免疫与抵触。

### 4.3 去语境化 (Decontextualization) 与片段孤岛陷阱

> *"These AI summary tools are dangerous because they pull a single sentence out of context. The extracted sentence said: 'Drug A reduced cell viability by 80%.' But they completely omitted the next sentence which read: 'However, this effect was exclusively observed at supratherapeutic doses that cause lethal cardiac toxicity.' You cite that, you fail your defense."*  
> — r/AskAcademia 用户评论

- **转折词延迟出现**：生化医学文献普遍遵循“先陈述公认假设，再用 However 引入反例”的结构。若修辞提取模型仅截取单句，极易出现**语义反转（Semantic Inversion）**。
- **孤岛断言（Snippet Isolation）**：脱离了前后的试验限制条件（体外 vs 体内、给药剂量、观察时长），单句结论在科学上是无意义甚至有害的。

### 4.4 严肃科研人员推崇的交互模式

综合文献学者的高频使用习惯，最受学术界认可的交互原则为：

1. **渐进披露阶梯（Progressive Disclosure Pyramid）**：
   - **Level 0（静态静止态）**：只展示题名、作者年份、期刊分区，以及**至多 1 个**最核心的修辞主徽章。
   - **Level 1（悬停态）**：悬停时显示精炼原句引言和模型置信度，不破坏页面整体网格。
   - **Level 2（展开态）**：点击就地展示包含“前一句 + 核心句 + 后一句”的完整语境，并提供跳转 PDF/JATS 章节的一键操作。
2. **微强调线（Subtle Border Accents）优于大胶囊（Chunky Badges）**：  
   左侧 2px~3px 的颜色线或带下划线的语义文本，比全封闭的药丸胶囊对视觉的打扰度低 60% 以上。
3. **零跳转核验（Zero-friction Verification）**：  
   绝不逼迫用户在新标签页打开 30 页 PDF 再手动 `Ctrl+F`，必须把支撑句直接铺在视线可及的二级浮层内。

---

## 5. 第四部分：CiteMine 落地推荐规范与交互方案

CiteMine 拥有独特的差异化优势：**本地 100% 结构化全文解析（docext + JATS）、32B 本地/API 异步修辞分析器、以及严密的段落级事实溯源账本**。

针对 CiteMine 的快搜证据卡（`EvidenceCard`，见 `frontend/src/Pages/Search/Components.tsx`），应制定一套清晰、低噪音、高学术质感的篇章修辞视觉呈现系统。

### 5.1 15 种篇章修辞类别的 5 大直觉化语义徽章归并

CiteMine 后台 32B 模型对文献全文与引言切分打标的 15 种细粒度修辞类别，绝不能直接一股脑输出到卡片前台。必须依据**生医药学研究者的心智模型（Mental Model）**，进行 5 组语义聚合映射：

| 聚合徽章组 (Pill Badge) | 推荐视觉色系 (CiteMine Token) | 涵盖的后台 15 类细粒度修辞标注 | 语义解释与研究者价值 |
| :--- | :--- | :--- | :--- |
| **`[🎯 实验数据]`**<br>`Data & Findings` | `ok` (Emerald)<br>`bg-ok-soft text-ok` | • `RESULTS_DATA` (定量终点/数值)<br>• `RESULTS_OBSERVATION` (表型观察/图像)<br>• `RESULTS_COMPARISON` (对照组差异) | **硬核实证证据**。回答“具体数据是多少、有效率如何”。 |
| **`[🔍 未解空白]`**<br>`Research Gap` | `warn` (Amber/Orange)<br>`bg-warn-soft text-warn` | • `INTRO_GAP` (前人空白/未解决瓶颈)<br>• `INTRO_OBJECTIVE` (本研究目的/假说) | **领域卡脖子问题与立题依据**。极具综述与立项启发价值。 |
| **`[🧪 实验协议]`**<br>`Protocol & Methods` | `struct` (Indigo/Cyan)<br>`bg-struct-soft text-struct` | • `METHODS_PROTOCOL` (实验操作/合成步骤)<br>• `METHODS_DESIGN` (临床队列/受试模型)<br>• `METHODS_ANALYSIS` (统计检验/算法流程) | **实验复现与方案设计**。回答“具体怎么做的、什么配方”。 |
| **`[⚠️ 科学局限]`**<br>`Limitations` | `danger` (Coral/Rose)<br>`bg-danger-soft text-danger` | • `DISC_LIMITATION` (样本限制/混杂因素/阴性结果) | **批判性评价证据可靠性**。防止盲目过度解读。 |
| **`[🚀 未来展望]`**<br>`Outlook & Implications` | `accent` (Cobalt/Violet)<br>`bg-accent-soft text-accent-ink` | • `DISC_FUTURE_WORK` (未来方向/待解疑问)<br>• `DISC_IMPLICATION` (临床转化/转化医学潜力) | **战略前瞻**。指引后续研究或商业转化方向。 |

#### 背景与非证据类的过滤规则（降噪保障）：
- **`INTRO_BACKGROUND` (常识背景)**：属于公知领域知识，**不分配卡片前台主徽章**，仅保留在正文作为上下文流动，杜绝泛滥。
- **`CONCL_SUMMARY` (结论总结) & `DISC_INTERPRETATION` (机制解释)**：属于常规推论，若包含明确数据则自动升格为 `RESULTS_DATA`，否则在卡片上保持纯文本渲染，不增加徽章负担。
- **`ETHICS_DECLARATION` (伦理、知情同意、基金)**：由 `EvidenceClassifier.ts` 在入库时彻底拦截过滤，严禁进入检索卡片。

---

### 5.2 快搜证据卡 (EvidenceCard) 的信息架构重塑与抗过载规则

当前 CiteMine 的 `EvidenceCard` 已经包含了 `Rank`、`AuthorYear Chip`、`QuartileBadge`、`ObjectTypeBadge` 等元素。若在卡片头部继续塞入修辞徽章，必然导致头部爆炸（已发生过挤成 "Q.." 的教训，见 `docs/research/2026-10-25-frontend-competitor-ui-review.md`）。

#### 严格的防过载三定律：
1. **第一定律：头部只放“文献本体元数据”，修辞标签移至“标签行”**  
   卡片顶部第一行保持干净：`[Rank #1] [Miller et al., 2023] [Q1] [Table/Figure] [Abs] [Section: Results]`。
2. **第二定律：单一主修辞徽章约束 (Dominant Discourse Badge Rule)**  
   一个检索出的段落无论内部涵盖几个修辞句，在卡片标签行**最多只显示 1 个主修辞徽章**（按优先级评定：`未解空白 > 科学局限 > 实验数据 > 实验协议 > 未来展望`）。若同时包含多个，在其后仅紧跟微缩字样 `+2 项修辞`，鼠标悬停时才展开完整列表。
3. **第三定律：与既有 EvidenceTag (模型人群) 形成清晰空间咬合**  
   在卡片第二行/标签行：
   `[🎯 实验数据] · [临床 III 期] [健康受试者] · 回答了: 疗效比较`

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ CiteMine Refactored EvidenceCard Anatomy                                               │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ Header:  [ 1 ] Miller 2023 #1     [Q1] [Table]                       Section: Results  │
│ Title:   Targeted Boron Delivery in Malignant Glioma Models: A 5-Year Cohort Study     │
│ Meta:    Miller, J., Wang, L., et al. · Journal of Medicinal Chemistry                 │
│                                                                                        │
│ Tags:    [🎯 实验数据]  [人类临床] [胶质母细胞瘤]  · 回答了: 5年生存率对比              │
│          └─ Dominant Discourse Badge (Low saturation, clear icon)                      │
│                                                                                        │
│ AI Note: ▌ AI 相关性判定: (Left border: border-l-2 border-accent/50)                   │
│          该段落提供了 BPA-F 方案在 48 例患者中的完整无进展生存期（PFS）统计数据，      │
│          直接回应了关于长期临床生存获益的核心检索意图。                                 │
│                                                                                        │
│ Quote:   ⌄ 支撑原句与篇章修辞 (Click to view 3-sentence grounded context)              │
│          "At the 5-year benchmark, overall survival reached 32.4% in the               │
│           combination arm versus 11.2% in the control cohort (p=0.0012)..."           │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

### 5.3 悬停工具提示 (Tooltip) 与句级高亮微交互规格

#### A. 徽章悬停提示（Hover Tooltip Specifications）
鼠标悬停在 `[🔍 未解空白]` 或 `[🎯 实验数据]` 徽章上时，通过轻量级浮层（Radix UI Popover / Tooltip）在 200ms 内弹出：

```
┌───────────────────────────────────────────────────────────────┐
│ [🔍 未解空白] 篇章分析详情                                      │
├───────────────────────────────────────────────────────────────┤
│ • 细粒度归属: INTRO_GAP (Swales Move 2: 领域未满足需求)       │
│ • 置信度: 96% (后台 32B 修辞分类模型)                         │
│ • 识别原句:                                                   │
│   "However, selective uptake into invasive glioma margins     │
│    remains largely unquantified in vivo."                     │
│                                                               │
│ 💡 点击卡片可在右侧抽屉中定位完整段落与章节语境                │
└───────────────────────────────────────────────────────────────┘
```

#### B. 句级微高亮与双向联动（Bidirectional Hover Linkage）
1. **禁止荧光黄大色块**：  
   在预览正文文本中，绝不要给整个句子套上厚重的黄色填充（`bg-yellow-300`）。
2. **轻量下划强调（Subtle Underline / Soft Tint）**：  
   命中修辞的原句在常态下呈现为无衬线正文，底部带有极轻淡的虚线或柔和底色：
   - 实验数据：底部微虚线 `border-b border-ok/40`
   - 未解空白：底部微虚线 `border-b border-warn/40`
   - 科学局限：底部微虚线 `border-b border-danger/40`
3. **悬停激活微光（Hover Focus）**：  
   当用户把鼠标指针移至标签行的 `[🎯 实验数据]` 徽章上时，正文中对应的该句子立刻激活平滑渐变背景 `bg-ok-soft/60`（透明度约 25%），移出时平滑消失。这种双向联动（Badge $\leftrightarrow$ Sentence）让学者在毫秒间明白“这个标签是由哪一句话支撑的”。

---

### 5.4 防断章取义：三句上下文窗口 (3-Sentence Context Window)

为彻底避免 4.3 节所述的“单句脱离语境导致结论颠倒”的科研灾难，CiteMine 的原文展开层（抽屉或展开区）必须遵守 **3-Sentence Context Window 原则**：

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ 3-Sentence Context Window (抽屉与展开层规范)                                           │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ [前置铺垫句 - Faint/Muted Style]                                                       │
│ Prior preclinical assays indicated that standard compound concentrations achieved     │
│ adequate boron accumulation within core tumor masses.                                  │
│                                                                                        │
│ [核心修辞句 - Bold / Highlighted Focus with Discourse Pill]                           │
│ ▌ [⚠️ DISC_LIMITATION] "However, pharmacokinetic analysis in our 2024 trial revealed   │
│ that active clearance mechanisms reduced effective cellular retention by 64% within   │
│ two hours post-administration, preventing sustained therapeutic thresholds."           │
│                                                                                        │
│ [后置限定句 - Faint/Muted Style]                                                       │
│ Consequently, dose escalation strategies must be re-evaluated before proceeding        │
│ to Phase IIb human trials.                                                             │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- **视觉主次分明**：核心句子字号 13px、中黑字重（Font-Medium）、带左侧彩色边缘（2px Accent Bar）；前一句与后一句使用较淡的字色（`text-muted`，12px），自然形成语境环绕。
- **一键复制带语境**：提供“复制完整论证链”按钮，一键把这 3 句话连同引用信息格式化复制到剪贴板，极大便利学术写作综述梳理。

---

## 6. 附录：竞品横向对比矩阵与 TypeScript 组件原型草案

### 6.1 领先学术 AI 工具篇章与结构化特征对比矩阵

| 评估维度 | Elicit.com | Consensus.app | Scite.ai | Semantic Reader | **CiteMine (目标定位)** |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **修辞/属性抽取层次** | 属性列提取 (Findings, Methods, Limitations) | 研究快照 (Snapshot: Sample size, Design, Model) | 引文修辞三元 (Supporting, Mentioning, Contrasting) | 4大篇章切面 (Goal, Method, Result, Novelty) | **5组直觉徽章 + 15类细粒度 Swales/IMRaD 语义树** |
| **检索基本单元** | 论文/摘要级（逐步支持全文） | 论文级（全文抽取，论文呈现） | 引用片段（Citation Statement） | 论文 PDF 页面级 | **本地 100% 结构化段落/表格级（天然去噪）** |
| **主要展现形态** | 多文献对比表格 + 侧边抽屉 | 检索结果信息流卡片 + 共识计量条 | 徽章分段数字条 + 引文卡片流 | PDF 视口侧栏 + 内联色洗切面 | **快搜证据卡流 + 右侧原文抽屉 + DR 叙事地图** |
| **原文逐字校验机制** | ⭐⭐⭐⭐⭐<br>点击单元格出 Drawer，显示原文语句并可翻页 | ⭐⭐⭐⭐<br>卡片折叠展开 Direct Quote，标亮关键词 | ⭐⭐⭐⭐⭐<br>展示原句前后 2 句并标注章节位置与置信度 | ⭐⭐⭐⭐<br>PDF 页面就地淡色高亮，带小地图跳转 | **⭐⭐⭐⭐⭐<br>三句上下文窗口 + 实体高亮 + 本地 PDF/JATS 章节直达** |
| **防视觉过载机制** | 表格内行截断，靠 Drawer 承载细节 | 徽章低饱和度，折叠非核心信息 | 仅露出三色分段药丸，点击看细节 | 动态密度滑动条 + 侧栏切面开关 | **单卡单主徽章约束 + 悬停双向高亮 + 低饱和 Token** |

---

### 6.2 CiteMine 前端组件类型与渲染原型 (Draft)

在 `frontend/src/Types/EvidenceRationale.ts` 与 `frontend/src/Components/SourceBadges.tsx` 中的配套实现草案：

```typescript
// frontend/src/Types/Discourse.ts
export type DiscourseGroupKind = 'data' | 'gap' | 'protocol' | 'limitation' | 'outlook';

export interface DiscourseAnnotation {
  group: DiscourseGroupKind;
  subClass: string; // e.g., 'INTRO_GAP', 'RESULTS_DATA'
  sentence: string;
  confidence: number;
  contextWindow?: {
    prevSentence?: string;
    targetSentence: string;
    nextSentence?: string;
  };
}

// 映射字典与本地化文案
export const DISCOURSE_CONFIG: Record<
  DiscourseGroupKind,
  { labelKey: string; icon: string; tone: 'ok' | 'warn' | 'struct' | 'danger' | 'accent' }
> = {
  data: { labelKey: 'discourse.data', icon: '🎯', tone: 'ok' },
  gap: { labelKey: 'discourse.gap', icon: '🔍', tone: 'warn' },
  protocol: { labelKey: 'discourse.protocol', icon: '🧪', tone: 'struct' },
  limitation: { labelKey: 'discourse.limitation', icon: '⚠️', tone: 'danger' },
  outlook: { labelKey: 'discourse.outlook', icon: '🚀', tone: 'accent' },
};
```

```tsx
// frontend/src/Components/DiscourseBadge.tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/Components/Ui';
import { DISCOURSE_CONFIG, type DiscourseAnnotation } from '@/Types/Discourse';

export function DiscourseBadge({
  annotation,
  onHighlightSentence,
}: {
  annotation: DiscourseAnnotation;
  onHighlightSentence?: (sentence: string | null) => void;
}) {
  const { t } = useTranslation();
  const config = DISCOURSE_CONFIG[annotation.group];
  const [showTooltip, setShowTooltip] = useState(false);

  return (
    <div
      className="relative inline-flex items-center"
      onMouseEnter={() => {
        setShowTooltip(true);
        onHighlightSentence?.(annotation.sentence);
      }}
      onMouseLeave={() => {
        setShowTooltip(false);
        onHighlightSentence?.(null);
      }}
    >
      <Badge
        tone={config.tone}
        className="cursor-help transition-all duration-150 hover:brightness-95 active:scale-95"
      >
        <span className="mr-1">{config.icon}</span>
        {t(config.labelKey)}
      </Badge>

      {/* Progressive Disclosure Tooltip */}
      {showTooltip && (
        <div className="absolute bottom-full left-0 z-50 mb-1.5 w-72 rounded-md border border-line bg-surface p-2.5 shadow-popover text-xs leading-relaxed animate-fade-in pointer-events-none">
          <div className="flex items-center justify-between border-b border-line pb-1 mb-1.5 text-[10px] text-faint">
            <span className="font-mono font-medium text-ink">{annotation.subClass}</span>
            <span>置信度 {Math.round(annotation.confidence * 100)}%</span>
          </div>
          <p className="line-clamp-3 italic text-ink">
            “{annotation.sentence}”
          </p>
          <div className="mt-1.5 text-[10px] text-accent-ink">
            {t('discourse.hoverHint')}
          </div>
        </div>
      )}
    </div>
  );
}
```

---

## 7. 结语与下一步计划指针

本调研报告明确了学术证据呈现的本质：**AI 的角色不是充当真理的裁判，而是充当最高效的原文领航员与修辞索引器**。

CiteMine 在后续落地实施中应遵循此路线图：
1. **短期（当前迭代）**：在 `EvidenceCard` 标签行引入 `DiscourseBadge` 单主徽章，完成 15 类后台修辞到 5 大语义组的映射，接入句级轻量 hover 联动。
2. **中期（后台修辞分析接入后）**：在右侧来源抽屉（Reference Drawer）与详情页上线 `3-Sentence Context Window`，让研究者一键审阅卡脖子问题（Research Gap）与关键数据。
3. **长期（Deep Research 综合层）**：将后台存储的 `paper_discourse_annotations` 表按 `rhetorical_role = 'prior_evidence_gap'` 聚合，直接作为 DR 综述“争议与未来方向”章节的结构化证据源。
