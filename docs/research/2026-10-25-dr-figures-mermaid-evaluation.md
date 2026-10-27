# DR 报告出图：Mermaid / 结构化图说明 / SVG 的可行性评估

> 日期：2026-10-25
> 状态：用户 10-25 决定先试路线 A，Phase 1 已实施（§5 的五项；服务端验证依赖进了后端，jsdom 只在导入 Mermaid 期间存在），待 BNCT 写作回放验证（追踪表 W-13）
> 起因：BNCT 回放稿评分里"图表与数据呈现"4/10 是与 Nature Reviews 受邀综述差距最大的一项（`2026-10-24-dr-writing-quality-vs-human-reviews.md` §7.2）。用户 10-25 提出：流程图、示意图能否用 SVG / Markdown 语法画出来。

## 1. 先问该不该做

**人类综述的图是什么。** 四篇参考综述的图注：

| 综述 | 图 | 类型 |
|---|---|---|
| Hou 2021 | Fig 1 Timeline of key milestones；Fig 2 Chemical structures；Fig 3 Delivery barriers and administration routes；Fig 4 LNP–mRNA formulations as COVID-19 vaccines | 时间轴 / 化学结构 / 生物示意 / 组成示意 |
| Mitchell 2021 | Fig 1 Biological barriers；Fig 2 Classes of NPs；Fig 3 NP characteristics impact distribution；Fig 4 Uptake pathways；Fig 5 Surface properties | 生物示意 / 分类 / 因素→结果 / 通路 |
| Pardi 2018 | Box 1–4（文字框） | 文字框 |

两类。**概念结构图**（时间轴、分类、因素→结果、两轴权衡、流程）是作者把文献的组织方式画出来，读者看一眼就拿到"地图"；**生物 / 化学示意图**（细胞、屏障、分子结构）靠插画师，表达的是领域知识本身。前者正是 DR 的价值所在（"替你读文献，给你地图"），后者 LLM 画不了也不该画。

**我们的稿子里哪些段落本来就是图。** BNCT 稿：§1 的三轴立题（分母定义 / 相位匹配 / 亚细胞归属）是一张三因素图；§2 的代际与人体数据脱钩是一条时间轴；§3 "密度与选择性正交"是一张两轴散点（quadrant）；§5 "峰值浓度、可维持比值、照射时刻不重合"是一条时间轴上的三条曲线；§8 的"五条路线退场机制"是一张分类树。这些段落现在各用 150–300 字散文描述一个结构，图能让读者一眼拿到，正文只留论断。

**三关**：(1) 解决什么问题——读者需要地图，散文传递结构效率低，评分差距最大的一项；(2) 已有方案——没有一个学术检索产品做（Elicit / Consensus / Undermind / scite / STORM 都只有表格），Gemini Deep Research 2026-04 加了"原生图表与信息图"但限 AI Ultra 订阅且用的是栅格图；(3) 差异化——概念图 + 每个节点可溯源到证据，是人类综述做不到的（人类图没有引用）。过关。

## 2. 现状

- DR 报告是 Markdown，前端 `components/Markdown.tsx` 用 `react-markdown` + `remark-gfm` + `remark-cjk-friendly` 渲染，表格、引用 chip、标题锚点都在，没有代码块的特殊处理。
- 写作者现在能产出的"图"只有 Markdown 表格（回放 f 有 6 张）。
- 前端依赖里没有 mermaid、katex、任何图形库；颜色全部走语义化设计令牌（`index.css`），浅色 / 深色两套。

## 3. 调研发现

### 3.1 LLM 写 Mermaid 的可靠性

- **MermaidSeqBench**（NeurIPS 2025，arXiv 2511.14967）：132 题序列图，评语法正确、激活处理、错误处理、可用性，"各模型差距显著"，摘要不给总体错误率。
- **DIAGRAM-FAIL-BENCH**（NeurIPS 2026）：630 题、21 种 Mermaid 图。核心发现：**能渲染不等于正确**——代码能渲染但违反任务要求的结构约束是常态；"原始执行反馈修复"（把解析错误回给模型再改）**消除了大部分差距**；一个冻结的 70 题子集上，黑盒验证迭代把可执行成功率从 51.4% 提到 60.0%，任务对齐的检索增强参考做法到 95.7%。
- 实践者共识：简单 flowchart 可靠，复杂类型（序列图、甘特图）常出错。

对我们的含义：图的**语法**是二值不变量，代码验证 + 一次纠错（和出稿步现有的 `preSummaryValidator` 一样）；图是否**该画、画得对不对**是语义判断，交给审稿人（第一原则 #12）。

### 3.2 Node 端能否验证 Mermaid 语法（实测）

临时目录装 `mermaid@12.2.0` + `jsdom`，给 `window / document / navigator` 后 `mermaid.parse()`：

| 输入 | 结果 |
|---|---|
| flowchart（含中文标签、菱形分支） | OK `flowchart-v2` |
| timeline（三个年代） | OK `timeline` |
| quadrantChart（两轴 + 两个点） | OK `quadrantChart` |
| xychart-beta（标题未加引号） | 词法错误，拒绝 |
| 未闭合的节点 | 解析错误，拒绝 |

可以做服务端验证，错误信息能直接回给模型纠错。代价：`mermaid` 解包 122 MB、`jsdom` 也不小，进 SEA 单文件分发要掂量（约束框 <250 MB）。替代：只在前端渲染时验证，失败退回显示源码块——但那样审稿人在修订前看不到渲染结果，与"代码管不变量"相悖。`@mermaid-js/parser`（langium，轻量）只覆盖 pie / gitGraph / architecture / radar 等新图型，flowchart / timeline / quadrant 仍是 Jison，用不上。

### 3.3 前端渲染与安全

- `mermaid.render()` 在浏览器端把代码块转 SVG；`securityLevel: "strict"`（默认）转义标签、禁用点击。
- **CVE-2026-41148**：state 图 `classDef` 的 CSS 注入，影响 ≤10.9.5 与 11.0.0-alpha.1 至 11.12.0，装 12.x 并只允许白名单图型即可。
- 主题：`themeVariables` 可以逐项映射到我们的设计令牌（主色、面、线、文字），深色切换时重渲染。
- 字体：中文标签在 flowchart 的 `htmlLabels` 下走 `foreignObject`，用页面字体；DOMPurify 默认 SVG 配置会剥掉 `foreignObject`，所以渲染结果不要再过一遍通用 sanitizer，靠 strict 模式。
- 体积：前端按路由懒加载 mermaid（DR 报告页才需要），不影响快搜首屏。

### 3.4 竞品

| 产品 | 图 |
|---|---|
| Gemini Deep Research（2026-04） | 原生图表 / 信息图，栅格图，AI Ultra 限定 |
| OpenAI Deep Research | 嵌入网上找到的图片、生成的表格和图表（2025 年报道） |
| Perplexity Deep Research | 无 |
| Elicit / Consensus / Undermind / scite / STORM | 表格为主，无生成图 |

学术场景里没有人做"节点可溯源的概念图"。

## 4. 三条路线

| | A. Mermaid 代码块 | B. 结构化图说明（Zod 规格 → 自绘 SVG） | C. LLM 直接写 SVG |
|---|---|---|---|
| 图型覆盖 | flowchart / timeline / quadrantChart / mindmap / xychart，布局由 dagre 处理 | 自己实现几种：时间轴、两轴散点、分类树、线性流程；复杂布局要自己写 | 任意 |
| 语法可靠性 | 需验证 + 纠错；简单图型可靠 | Zod 校验，100% 合法 | 极差，token 量大，几何全靠模型 |
| 样式与主题 | `themeVariables` 映射令牌，有限 | 完全受控，天然用设计令牌 | 不可控 |
| 数据可溯源 | 节点文本里放 [E#] 不现实；靠图注引用 | 规格里每个节点可带 `evidenceIds`，前端渲染为可点 chip | 无 |
| 审稿可验证 | 看源码 | 看规格（结构化，便于逐项核对） | 看不懂 |
| 导出 | Markdown 原生（GitHub / Obsidian / Zotero 笔记都渲染） | 需要导出时转 SVG / PNG | 内嵌 SVG |
| 工程量 | 小：prompt + 服务端 parse + 前端渲染组件 | 中：4 种渲染器 + 规格 schema + 导出 | 小但不可用 |
| 新依赖 | 前端 mermaid（懒加载）；后端 mermaid + jsdom 做验证 | 无 | 无 |

能力矩阵（#18）：C 没有独占格，排除。A 和 B 各有独占格——A 独占"布局引擎 + Markdown 可移植"，B 独占"节点级溯源 + 主题受控 + 零依赖"。

## 5. 建议

**Phase 1 用 A，限三种图型，图注必须引用。** 理由：工程量最小、Markdown 可移植、能最快在 E2E 里看到"写作者会不会在对的地方出图、审稿人能不能判断图是否多余"——这两个问题比渲染技术重要，不先回答它们就做 B 是造轮子。

1. **写作者**：`WRITING_STYLE` 加一条"图的位置"：当一段描述的是时间顺序、分类层级、两个独立变量的关系或多步流程时，用一张图承担结构、正文只留论断，图型限 `flowchart`（含 `graph` 别名）/ `timeline` / `quadrantChart` / `mindmap`（分类层级，10-25 用户确认加入；stateDiagram 等看回放需求，xychart / sankey / radar / pie 等数值图随 Phase 2 的按点溯源一起做，软件工程类图不放）；每图一个图注，图注像正文一样带 [E#]（图里的每个事实都要有来源）；全文 1–3 张，图不重复表。
2. **代码（二值不变量）**：出稿步验证——Mermaid 语法通过 `parse`、图型在白名单、节点 ≤ 12、标签 ≤ 24 字、图注存在且含引用；不通过回给模型一次纠错（现有 `preSummaryValidator` 机制）。图数上限与标签长度是硬约束，"该不该画"不是。
3. **审稿人**：D1 加一条"图是否承担了正文无法承担的结构，还是把一段话重画了一遍；图注的事实是否有引用"。代码把每张图的源码和图注单独列给审稿人。
4. **前端**：`Markdown.tsx` 的 `code` 组件遇到 `language-mermaid` 懒加载 mermaid 渲染，`securityLevel: "strict"`，`themeVariables` 映射设计令牌，深色切换重渲染，渲染失败退回源码块并标注；图注里的 [E#] 照常变 chip。
5. **验证**：BNCT 写作回放（现成检查点）看三件事——出图数与位置是否合理、语法一次通过率、审稿人是否报"图多余"。

**Phase 2 视结果决定是否转 B。** 10-25 回放 b 之后，Phase 1 的两个问题已有肯定答案，Phase 2 的下一个判断点是完整 E2E 里图的位置与审稿反馈。触发条件：节点级溯源成为真实需求（审稿人反复报"图里的事实没来源"），或 Mermaid 的主题 / 中文排版达不到视觉标准。B 的规格可以从 A 的三种图型反推，不会浪费。

**不做**：xychart 等数值图（图里的每个数都要引用且要与表格一致，Phase 1 先不碰）；LLM 直写 SVG；生物 / 化学示意图。

### 5.1 回放结果（10-25，BNCT 写作检查点）

| 回放 | 装置 | 结果 |
| --- | --- | --- |
| a | 图规则只写在 `WRITING_STYLE`，由节写作者自行决定 | 9 节 0 图。规则埋在风格条目里，写作者在每节局部视角下从不认为"这段值得一张图" |
| b | 大纲阶段规划（每节可选 `figure: {type, shows}`，≤3 张），节写作者的任务块写明"本节承载图 N，类型与内容"，缺图时出稿步打回 | 规划 3 张（§2 quadrantChart、§4 flowchart、§5 flowchart），3 张全部画出；1 次纠错（图注缺引用）；语法一次通过 3/3。审稿人 D1 报 §4 的图"没有承载正文需要一整段才能说明的结构"，修订把它删掉，终稿 2 张 |

判断：**出图的决定要在报告结构确定的地方做**（大纲），不能交给只看自己一节的写作者；这和"先概括再锚定"的写作结构同源，都是全局视角的决策。审稿人能判断图是否多余，并且会判——Phase 1 想回答的两个问题都是肯定的。前端渲染（quadrantChart、flowchart）在浏览器实测正常。象限图的点标签居中画在点下方、没有外框，默认 500 px 宽时 x = 0.10 的「硼酸与简单硼酸盐」压到 y 轴标签、x = 0.95 的「活体载体」顶到右框（Mermaid `quadrantDiagram` 的 `horizontalPos: "middle"`，无锚点配置）。已修两层：前端 `quadrantChart.chartWidth` 500 → 700（`useMaxWidth` 下仍随容器缩放，但标签相对图宽变小，回放 b 的图重渲染后两处都离开了轴线）；代码规则——象限点坐标限 0.1–0.9、点标签 ≤10 字，越界回给写作者纠错，写作提示同句说明。

回放 b 暴露两个代码缺口，已修：(1) 修订删图守卫按节标题原文比对，而修订后的 H2 带编号（"4. 微分布"），守卫从未生效；改为去编号 + NFKC 比对，且审稿 issue 本身提到图的节允许删图；(2) 图注编号由写作者自定，删图后终稿留下"图 1、图 3"，改为装配时按出现顺序重编号，并要求正文不按编号指代图。

## 6. 开放问题

1. 服务端验证依赖 `mermaid` + `jsdom` 的体积是否进 SEA——可选方案是验证代码只在 DR 写作时按需加载（项目规则禁止动态 import，例外只有 pino-roll 与 defuddle，需要用户决定是否加第三个例外），或接受前端验证 + 审稿人看不到渲染。
2. 图注引用的粒度：时间轴每个节点一个引用，还是图注末尾统一引用。人类综述是图注末尾统一引用，但我们的溯源原则更细。
3. 导出：Zotero 笔记 / Markdown 文件里的 mermaid 块在多数阅读器能渲染，PDF 导出要先转 SVG，等阅读页做时一起处理（阅读页 2026-10-27 放弃；PDF 导出要做的话另找归属）。

## 7. 信息来源

- [MermaidSeqBench, arXiv 2511.14967](https://arxiv.org/abs/2511.14967)
- [DIAGRAM-FAIL-BENCH, NeurIPS 2026](https://neurips.cc/virtual/2026/173008)
- [Mermaid `parse` API](https://www.mintlify.com/mermaid-js/mermaid/api/methods/parse)
- [CVE-2026-41148（Mermaid state 图 CSS 注入）](https://releasealert.dev/cve/CVE-2026-41148)
- [Mermaid 图型与 themeVariables](https://theme-plume.vuejs.press/en/guide/chart/mermaid/)
- [Gemini Deep Research 可视化报告（2026）](https://www.gend.co/blog/gemini-deep-research-visual-reports-2026)
- [OpenAI Deep Research 对比（2025）](https://helicone.ai/blog/openai-deep-research)
- 本地实验：mermaid@12.2.0 + jsdom 在 Node 中 `parse()` 五个样例（本文 §3.2）
- 参考综述图注：`docs/research/refs/`
