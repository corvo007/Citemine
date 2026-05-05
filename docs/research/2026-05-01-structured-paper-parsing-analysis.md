# 论文结构化拆解：需求分析与 CiteMine 定位

> 日期：2026-05-01
> 状态：分析完成，结论明确
> 类型：产品方向分析

## 1. 问题定义

很多论文阅读工具（ReadPaper、SciSpace、Typeset.io、Elicit）主打"论文结构化拆解"——把论文拆成 Introduction/Methods/Results/Discussion，或预定义 schema 提取字段（sample size、intervention、outcome）。这个方向是否值得做？是否只适合单篇阅读？CiteMine 应该如何定位？

## 2. 分析过程

### 2.1 结构化拆解的两层含义

需要区分两个不同层面：

**第一层：面向用户的"拆解展示"**（ReadPaper、SciSpace 做的事）——把论文拆成 section，每个 section 可以单独问答，图表单独提取展示。

**结论：没必要做。** 1M 上下文的通用 LLM 扔整篇论文进去，用自然语言问什么都行，不需要工具帮"拆"。"结构化展示"本质是 UI 层面的导航辅助，不是理解层面的增强。这些工具的真实价值不在"拆解"，在于顺便做了**全文获取**——但随着 LLM 原生支持 PDF 上传，连这个壁垒都在被瓦解。

**第二层：面向检索系统的"结构化索引"**——CiteMine 已经在做：chunk 切分、sourcePage、view_type（text/table/figure_caption）、非证据过滤（reference section 排除）。这些服务的消费者是检索管线而非人眼，不需要对用户包装成"拆解"。

### 2.2 "阅读框架"需求的真伪判断

有人提出：给用户提供阅读框架（先看什么、后看什么），帮助不知道如何读论文的用户。

**伪需求三问验证：**
1. "不知道先看什么"是研究者成长过程中的**正常状态**，不是永久痛点——被贴了标签
2. 做阅读框架工具比"问 ChatGPT 怎么读这篇"复杂得多——cure worse than disease
3. 资深研究者不觉得这是问题——"多读几篇就会了"

**结论：教育产品的定位，不是检索引擎的定位。** CiteMine 的目标用户（药学研究者）已受过学术训练，痛点是"找不到文献"和"跨源交叉验证"，不是"不知道论文怎么读"。

### 2.3 跨篇结构化对比

更有价值的场景是纵向对比多篇文章的方法、材料、结果——这是 Elicit 主打的 systematic review 数据提取能力。

**前提约束：schema 对齐。** 只有同类研究才能放在一张表里。10 篇 LNP 体内实验可以比 particle size / zeta potential / transfection efficiency / animal model，因为实验范式相同。但一篇 RCT + 一篇综述 + 一篇计算模拟 + 一篇毒理？列都不一样，表格没有意义。

**Elicit 做这个的原因**：盯的是 systematic review 场景——筛 200 篇 RCT，提取 PICO（Population / Intervention / Comparison / Outcome），做 meta-analysis。天然 schema 一致。但这是全部学术活动里很窄的一个切片。

**覆盖面小的三个前提**（须同时满足）：
- 需要同类研究设计
- 需要用户已经收集好论文
- 需要用户知道要比哪些维度

三个前提同时满足的场景 = systematic review 的 data extraction 阶段。

### 2.4 CiteMine 做叙事综述，不是系统性综述

**系统性综述是汇聚**——同质研究，标准化提取，统计合并，回答一个窄问题。结构化表格天然适配。

**叙事综述是构建**——异质信息，识别脉络，裁决矛盾，帮读者建立领域认知框架。没有模子可套，因为每个领域的争论结构、证据权重、历史脉络都不一样。

LNP 递送的综述要讲的是"为什么 ionizable lipid 取代了 cationic lipid → 但 endosomal escape 效率悖论至今未解 → 哪些新机制假说有实验支持"——这是叙事逻辑，不是表格能承载的。强行结构化反而丢掉最有价值的东西：因果推理、证据之间的张力、未解决问题的定位。

### 2.5 实测验证：prompt 驱动的表格输出

用 CRISPR 递送方法对比查询实测，验证 CiteMine 现有能力：

**Local 模式**（23s）：2 条 evidence，只有 LNP 行有引用，AAV/RNP 靠 LLM 自身知识填充。

**Online 模式**（49s）：5 条 evidence，三种方法都有 `[ctx-]` 或 `[meta-]` 引用标注。表格质量好，维度（Key Mechanism / Strengths / Weaknesses / Best For）由 LLM 根据 query 自主选择。

**关键发现**：表格对比完全可以用 prompt 驱动——用户在查询里说"present in a table"，LLM 就会生成结构化表格，不需要预建任何模块。

### 2.6 CiteMine 的天然优势：query-first vs schema-first

传统结构化工具（Elicit）是 **schema-first**：
1. 手动收集论文
2. 定义对比维度（schema）
3. 逐篇提取字段
4. 填表

CiteMine 是 **query-first**：用自然语言一句话同时完成选论文 + 定维度 + 填表格。而且维度完全自由——同样的论文库，换个 query 角度就得到完全不同的表格。预定义 schema 做不到这个：没预定义的字段就提取不到。

**额外优势：自然语言 filter。** 用户不需要学 schema 的字段名和操作符，查询本身就是 filter。"Compare LNP methods published after 2022 with editing efficiency above 30%"——检索 + 过滤 + 对比在一个 query 里完成。

## 3. 结论

| 方向 | 决策 | 理由 |
|------|------|------|
| 面向用户的论文结构化拆解 | **不做** | 1M LLM 已商品化；UI 导航辅助，非理解增强 |
| 阅读框架/引导 | **不做** | 伪需求（教育产品定位，非检索引擎）；目标用户已有学术训练 |
| 预定义 schema 字段提取（Elicit 模式） | **不做** | schema-first 覆盖面窄（仅 systematic review）；CiteMine 做叙事综述 |
| prompt 驱动的表格输出 | **已有** | 现有快搜 + prompt 指示已支持，无需额外开发 |
| 面向检索的结构化索引 | **已有** | chunk 切分 / sourcePage / view_type / 非证据过滤 |

**核心判断**：结构化拆解解决的是最简单的问题（单篇理解），CiteMine 的 DR 要解决的是最难的问题（叙事综述构建）。方向正确，不需要调整。

## 4. 信息来源

**竞品**：ReadPaper、SciSpace、Typeset.io、Elicit
**历史讨论**：2026-03-26 产品方向讨论（"论文是存储介质"）、2026-04-02 ScholarAIO 竞品分析
**实测数据**：CRISPR 递送方法对比查询（Local 23s / Online 49s）
