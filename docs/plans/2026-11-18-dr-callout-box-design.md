# DR 专栏信息框（W-25）：嵌入式 Callout Box 设计方案

> 日期：2026-11-18
>
> 状态：已实施，待下次完整 DR 运行验证（追踪表 `W-25`）
>
> 背景：11-18 人类综述调研指出，*Nature Reviews* 等顶刊常把局部概念界定、方法学口径说明或核心判据/未解问题清单拆进独立 `Box`，使正文保持连贯的论证推演。本文参照 `W-13`（Mermaid 出图）的验证路线，给出适合 CiteMine 阅读栏宽度、引用溯源与 Word 导出的最小设计。

---

## 1. 先过 Gate 0：Box 的“独占格”与克制边界

现有报告已有 `Foundations`（开篇独立 H2 节）、Markdown `table`（行列对比）和 Mermaid `figure`（拓扑/时间轴/象限图）。Box 不重复它们的工作，只解决**“塞进正文会打断论证弧线、单开一节又过重”**的两类局部脚手架：

1. **节内原理 / 口径预置框（Primer / Boundary Box）**：仅服务某一两节的方法学前提、测量边界或制度口径（如 `Gy-Eq` 生物加权边界、`treatment-policy` vs `trial-product` estimand 差异、`FAERS` 无暴露分母的解释边界）。
2. **紧凑判据 / 待验证问题框（Criteria / Open Questions Box）**：比散文更好扫读、又不是多维矩阵的 3–5 条核心标准或关键辨别实验。

### 克制上限（防伪需求与模板膨胀）

- 全文 **0–2 个**（`MAX_BOXES_PER_REPORT = 2`），每节 **至多 1 个**（`MAX_BOXES_PER_SECTION = 1`）。
- 不设保底数量；窄题、短报告或已有 `Foundations` 承载的题目默认 **0 个**。
- 禁止放在 `Abstract`、`数据与证据可用性`，且不能复述同节已有 `table` 或 `figure` 的内容。

---

## 2. Markdown 协议：原生 `blockquote` + 约定标题行

不新增 ```` ```box ```` 代码围栏或专有语法，直接采用标准 Markdown 引用块：

```markdown
> **专栏 1. 简明标题**
>
> 正文或 3–5 条紧凑要点，所有具体事实与数值按正文规则带 [E#] 引用。
```

英文报告对应：

```markdown
> **Box 1. Concise Title**
>
> Concise prose or 3–5 bullet items with [E#] citations on factual points.
```

### 为什么选这一方案

| 方案 | 引用芯片 `[n]` | 大纲目录隔离 | 复制到 Obsidian / Notion | Word 导出（`docx/html`） | 新依赖 |
| --- | --- | --- | --- | --- | --- |
| ```` ```box ```` 代码块 | ❌ `Markdown.tsx` 跳过 `<code>` | ✅ | ❌ 渲染成等宽代码 | ❌ 需整块重写 AST | 无 |
| `> [!NOTE]` GFM Alert | ✅ | ✅ | ⚠️ 带 GitHub 提示框风格 | ⚠️ 原生转普通引用 | 无 |
| **标准 `blockquote` + 约定头行** | ✅ `<p>` / `<li>` 自动过 `injectCitations` | ✅ `readOutline` 只扫 `#` 标题 | ✅ 原生引用块，公式/列表/加粗全保留 | ✅ `docx/html` 原生认 `<blockquote>` | **零** |

关键收益：
- `src/Services/Query/DeepResearch/Writer.ts` 里的 `[E#] → [n]` 映射、`sectionEvidenceCoverageSchema` 与 `CitationRepair` **零改动复用**；
- `frontend/src/Lib/Outline.ts` 的 `readOutline` 只匹配 `^(#{1,3})\s+`，不会把 Box 误收进右侧章节目录。

---

## 3. 全链路管线设计（沿用 `W-13` 经验）

`W-13` 回放 a/b 已经证明：把选择权埋在 `WRITING_STYLE` 里交给单节写手，在局部视角下几乎不会触发；**是否出 Box 必须在 Outline 阶段由全局视角决定**。

### 3.1 Schema 与大纲规划（`src/Types/DeepResearch.ts`、`WriterPrompts.ts`）

- 在 `outlineSectionSchema` 与 `checkpointSectionSchema` 增加可选字段 `box: z.string().trim().min(1).optional()`（与 `table` 字段同构，向后兼容历史检查点）。
- `writerOutlineSchema.superRefine` 校验证 `sections.filter((s) => s.box != null).length <= MAX_BOXES_PER_REPORT`（上限 2），并禁止 `role === "introduction"` 或过多节同时挂 `box`（或仅限 `analysis` / `foundation` / `application` / `discussion` 视需要规划）。
- `buildOutlineUserPrompt` 增加 `box` 字段说明：仅当某一节需要剥离局部概念/口径/判据脚手架以保持正文论证流畅时才规划；全文 0–2 个，不得与 `table` 或 `figure` 重复。

### 3.2 章节写作（`Writer.ts`）

- 仅当 `currentSection.box != null` 时，在 `per-section` 任务提示（前缀缓存边界之后，对未规划 Box 的节零额外 token）注入：
  - 本节承载 `Box N`（由大纲出现顺序算出 `plannedBoxNumber`），说明其预期内容 `currentSection.box`；
  - 写法要求：在论证刚需要该脚手架的位置输出 1 个 `> **专栏 N. 标题**`（或 `> **Box N. Title**`）块；控制篇幅 **≤ 260 中文字（≤ 160 英文词）**；可使用 3–5 条紧凑列表，禁用分号、破折号与 `#` 标题；
  - **禁止正文复读与硬编码编号**：正文只写“见本节专栏” / “in the accompanying box”，不写死“专栏 1 / Box 1”，也不复述框内细节。

### 3.3 代码不变量与装配（新增 `Boxes.ts` 或并入同构辅助模块）

参照 `src/Services/Query/DeepResearch/Figures.ts` 的全部模式：

1. **提取与预提交校验（`validateWriterSectionProse` / `Writer.ts`）**：
   - `extractBoxes(text)`：匹配连续 `> ...` 块且首行满足 `^>\s*\*\*(?:专栏|Box)\s*\d*\s*[.．:：]\s*(.+?)\*\*`；
   - 校验：每节 `<= 1` 个 Box；非空正文；长度上限（如 `<= 350` 中文字 / `<= 220` 英文词，防止写手把一整节分析塞进 Box 规避主文上限）；框内不得含 `#` 标题；正文中不许出现字面编号（`inlineBoxNumberIssue`，镜像 `inlineTableNumberIssue`）；框内出现数字/研究声明时至少带 1 个 `[E#]`；
   - 未通过则走现有出稿前单次纠错机制打回重写。
2. **样式统计隔离**：
   - 在计算正文列表、二元对仗句式等指标时注意将 Box 主体与普通散文区分开（允许 Box 内出现紧凑要点，但仍保留禁词与禁用标点检查）。
3. **修订保护与装配重编号**：
   - `boxesDroppedByRevision` + `sectionsWithBoxIssues`：镜像 `Figures.ts`，除非审稿人明确提出删除该 Box，否则修订阶段不能静默丢失已有 Box；
   - 装配 `assembleReport` 时串联 `renumberBoxTitles`（与 `renumberTableCaptions`、`renumberFigureCaptions` 并行），按全文实际出现顺序重编为 `专栏 1, 2` / `Box 1, 2`。

### 3.4 独立审稿（`ReviewPrompts.ts`）

- 组装审稿输入时附带 `formatBoxSources(sections)`，把每个 Box 原文单独列给审稿人；
- **D1**：检查 Box 是否真正承担了“抽离脚手架、让正文更流畅”的作用；若只是重抄正文/表格，或两句话就能写清，报 `minor` 删除该 Box；
- **D4**：核查 Box 内的事实与数值是否有准确 `[E#]` 引用且与原文一致。

---

## 4. 前端呈现与导出（`frontend/src/`）

### 4.1 为什么采用“嵌入式专栏卡片”而不是真 CSS `float`

在 `frontend/src/Pages/Dr/ReportView.tsx` 中，正文阅读栏固定为 `max-w-[76ch]`，旁侧已有大纲目录，点击引用还会并排打开源码抽屉。若使用 `float: right`，正文会被压成 ~35 字符窄条，且必然与 Markdown 表格、`MermaidFigure` 发生视觉挤压。因此采用**占满栏宽、上下嵌于段落之间的卡片样式**：

- 在 `frontend/src/Components/Markdown.tsx` 覆写 `blockquote` 组件：
  - 检测首个子段落文本是否以 `专栏 \d+.` 或 `Box \d+.` 开头；
  - **命中时**：渲染为嵌入式专栏卡片（复用页面设计令牌：`my-5 overflow-hidden rounded-lg border border-line bg-surface-2/60`；顶部独立眉栏 `px-4 py-2 border-b border-line bg-surface-2` 显示 `accent` 色角标 `BOX N` 与衬线加粗标题；正文区 `px-4 py-3 text-[0.92em] leading-relaxed`，内部 `<p>` / `<li>` 照常经过 `inline(children)`，引用数字 `[n]` 自动变成可点击芯片）；
  - **未命中时**：走原有普通 `blockquote` 样式，不影响 Follow-up 引用原话等既有场景。

### 4.2 Word 导出与纯文本复制

- **纯文本 / Markdown 复制**：`toMarkdown` 无需改任何逻辑，直接保留标准 `> **专栏 N. ...**`；
- **Word（`.docx`）导出**：在 `frontend/src/Features/Export/Render.ts` 的 `markdownToTree` 管线增加一个轻量 rehype helper（与 `borderTables`、`smallCaptions` 同级），识别 Box 对应的 `blockquote` 后写入 inline 样式（如 `border-left:3px solid #888; background:#f6f6f4; padding:8pt 12pt; margin:8pt 0`），经 `docx/html` 导出即可成为标准灰底专栏框。

---

## 5. 验证计划与回放实测（2026-11-18）

1. **纯单元测试**：`CalloutBoxes.ts` 提取、长度/字面编号/禁 `#` 校验、修订丢框检测、装配重编号与空 `>` 分段；`CalloutBox.test.tsx` 普通 `blockquote` vs 可折叠卡片、引用芯片、`⌘F` 自动展开与 Word HTML 样式测试（全部通过）。
2. **BNCT 写作回放（`dr-w25-replay-bnct`）与内置浏览器实测**：
   - **大纲与写作**：9 节正文规划 2 个专栏（§2 `阈值不是一条线`、§6 `误差包络速查与判读规则`），引言未放专栏；主线论证与口径背景分离清晰，全文 0 分号、0 破折号、138 篇引文 0 未匹配。
   - **审稿与两轮修订**：审稿人识别出 §6 线性无分支流程图冗余（要求删图）以及 §6 正文与专栏 2 中 `10%` vs `20%` 门槛表述需分工对齐；修订第一轮按要求删去 §6 流程图、保留 §6 表格与专栏 2 并补齐两门槛分工，验证逐节 `tablesDroppedByRevision` 与 `boxesDroppedByRevision` 守卫有效。
   - **回放与浏览器实测捕获并修复的三处缺陷**：
     1. **占位符 `N` 重编号**：模型照抄提示词写成 `**表 N. ...**` 与 `图 N.`，旧正则导致表题漏编号、图注变成 `图 1N.`；已统一支持 `[Nn#]` 占位符重编号并把写作提示示例改为数字 `1`。
     2. **专栏列表尾句分段**：模型在 `> - ...` 列表后直接写 `> 总结句` 缺空 `>` 行，CommonMark 懒续行将其并入第 4 条 `<li>`；已在 `renumberBoxTitles` 自动补齐标题后与列表后的空 `>` 分隔行（复验 `pCount === 1`）。
     3. **超宽 `timeline` 可读性**：11 列横向 `timeline`（`viewBox` 宽 `2590px`）等比缩进正文栏后字号仅 ~3.5px；已在 `Figures.ts` 限定 `timeline` 最多 6 个时间列（同代事件用 `period : event 1 : event 2` 纵向堆叠），并在 `MermaidFigure.tsx` 对 `viewBox > 1100` 的宽图按 `0.65` 最小可读比例设 `min-width` 走容器横向滚动。
