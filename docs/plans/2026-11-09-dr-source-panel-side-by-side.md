# DR 报告页来源面板：从覆盖改为并排

> 日期：2026-11-09
> 状态：已完成（11-09）。阶段 1 并排布局 commit `751fc787`，阶段 2 连续核对 commit `583e68d5`；实施记录见 §5.1、§5.2
> 调研类型：方向型（目标明确：边看来源边读报告；路径待定）
> 前置：commit `efa84990`（来源抽屉点外面关闭，宽屏也生效）

## 1. 问题定义

DR 报告页点引用编号后，来源抽屉（`frontend/src/Layout.tsx`，`absolute` 定位，`lg:w-[50%] lg:max-w-[760px]`）盖在报告正文上。11-06 去掉了宽屏遮罩（commit `1dc06c25`，提交说明写的是 "non-modal side-by-side drawer"），但实现仍是覆盖，正文没有让位。用户 11-09：「这个虽然没了遮罩 但是也没办法读」。当天先补了点外面关闭（`efa84990`），用户当时的判断是「我觉得现在也没有太好的方案了」。

成功标准：宽屏（主区 ≥ 1000px）打开来源时，报告正文一行都不被遮挡，每行不少于约 30 个汉字；点开、切换、拖宽度前后，被点的引用停在原来的屏幕位置；连续核对一段里的多个引用不需要反复开关面板。

## 2. 调研发现

### 2.1 决策上下文

**硬约束**
- 只改前端；只针对 DR 页（报告与研究笔记标签），快搜页不动（用户 11-09：「针对dr」）。
- 手机与窄窗口继续用覆盖式抽屉（`<1280` 已有遮罩与点外面关闭）。
- 同一个面板要装论文段落、试验 / FDA / 数据库记录、写作笔记、研究笔记来源（`SourceInspector`、`ReferenceInspector`、`SectionNotesView`、`NoteSourcePanel`）。
- 阅读页（PDF viewer / HTML 渲染）已放弃（`docs/plans/abandoned.md`），不借这个机会做。
- 用户在 Safari 和 Electron（Chromium）里都会看；Safari 26 没有 CSS 滚动锚定。

**假设**
- 「现在也没有太好的方案」——**被调研推翻**：设计规范与可测量的竞品都把来源面板放在正文旁边；按本页实测尺寸，面板 400px 时窗口 ≥ 1400 的正文不用缩（§2.5）。
- 「11-06 的抽屉是并排的」——**被代码推翻**：提交说明与实现不符，`<section>` 一直是 `absolute right-0`，主区不让位。

**观察证据**：§2.2 证据台账、§2.5 实测尺寸。

**用户决策**（11-09，经 AskUserQuestion 确认）
1. DR 页宽屏改为并排，窄窗口保持覆盖。
2. 并排时点正文不关面板，只用 × 或 Esc。
3. 面板宽度可拖动并记住，默认 400px。
4. 加「高亮当前引用」和「上一条 / 下一条」。

**使用场景**（用户 11-09 多选全选）：核对一句话、连续核对一段、细读来源；窗口笔记本与外接屏都用。

**剩余不确定**
- 30 字 / 行的最低舒适宽度没有权威来源，是按 clreq 区间推的判断，需要实际读一段确认。
- 竞品里 ChatGPT DR 查看器、Gemini DR 点引用后的确切行为未能核实（需登录 / 无文档）。
- Wikipedia 把「点引用固定预览卡」上线后次日 / 次周回访降 5% 后撤回，原因未公布；本设计不改悬停卡，影响有限。

### 2.2 证据台账

全部条目访问日期 2026-11-09。

| 结论 | 来源 + 类型 | 实际支持 | 反证 | 适用性 | 质量 | 复查条件 |
|---|---|---|---|---|---|---|
| 用户需要同时看主内容与面板时应并排，覆盖只用于短暂专注任务 | [Fluent Drawer](https://fluent2.microsoft.design/components/web/react/core/drawer/usage)、[Atlassian Drawer](https://atlassian.design/components/drawer/usage)、[Equinor side sheet](https://eds.equinor.com/docs/components/surfaces/side_sheet)、[Material SideSheet](https://raw.githubusercontent.com/material-components/material-components-android/master/docs/components/SideSheet.md)、[Apple WWDC23 inspectors](https://developer.apple.com/videos/play/wwdc2023/10161/)（设计规范） | 明文 | Carbon 的 UI shell 右面板始终浮层 | 桌面直接适用 | 高 | 使用数据显示连续核对很少 |
| 并排只在够宽时启用，窄了退回覆盖 | [Elastic UI Flyout](https://eui.elastic.co/docs/components/containers/flyout/)（push 默认约 992px 起）、[SAP UI5 FlexibleColumnLayout](https://ui5.github.io/webcomponents/components/fiori/FlexibleColumnLayout/)（1024 起三栏）、Material | 明文 | 各家阈值不同 | 我们的阈值按自己的列宽算 | 中（具体像素） | 需支持 < 1100 的窗口 |
| 并排面板不因点击主内容关闭，用关闭按钮 / Esc | Material（标准 sheet 不随外部点击关闭）、[Carbon right panel](https://carbondesignsystem.com/components/UI-shell-right-panel/usage/)、[GitLab Drawer](https://design.gitlab.com/components/drawer) | Material 明文，其余未写即不支持 | Carbon IBM Products 的 SidePanel 默认点外面关闭 | 直接影响 `efa84990` | 中 | 用户反馈面板「关不掉」 |
| 可拖面板要有最小 / 最大宽度、可见分隔线、键盘可操作 | [Apple Split views](https://developer.apple.com/design/human-interface-guidelines/split-views)、Elastic UI、[W3C window splitter](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/)（仍在评审） | 明文 | — | 直接适用 | 高 | — |
| 覆盖会移除上下文 | [NN/g modal vs nonmodal](https://www.nngroup.com/articles/modal-nonmodal-dialog/)、Fluent、Atlassian | 明文，但针对对话框 / 抽屉 | NN/g 无 push vs overlay 专文 | 间接 | 高 | — |
| 悬停内容要短、可关闭、可悬停、持续，且不能是唯一入口 | [NN/g tooltips](https://www.nngroup.com/articles/tooltip-guidelines/)、[WCAG 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html) | 明文 | — | 现有悬停卡 | 高 | — |
| 中文每行上限约 40–48 字 | [WCAG 1.4.8](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html)（CJK ≤ 40）、[W3C jlreq](https://www.w3.org/TR/jlreq/)、[W3C clreq](https://www.w3.org/TR/clreq/) §7.1.1.5（横排不超过 48） | 明文，偏印刷 / 无障碍 | Gao & Han 2019：屏幕上自调宽度时偏好 76 字 | 16px 下约 640–768px | 高 | 自己的阅读测试 |
| 最低舒适宽度约 30 字（480px） | clreq 区间 + 推算 | 弱 | — | 判断 | 中 | 实读 480px 正文 |
| 引用处紧凑卡片适合快速核对 | [ScholarPhi](https://arxiv.org/abs/2009.14237)（CHI 2021，27 人，约快 45 s） | 同行评审 | 内容多时遮挡正文 | 定义而非来源段落 | 中 | — |
| 就地卡片减少来回跳转；边注优于独立界面 | [Semantic Reader](https://arxiv.org/abs/2303.14334)（CiteRead 实验） | 声明 + 小样本 | — | 学术阅读 | 中 | — |
| 点引用跳到文末会丢位置；点引用固定预览卡的 A/B 后撤回 | [WMDE Reference Previews](https://meta.wikimedia.org/wiki/WMDE_Technical_Wishes/References/Reference_Previews)、[Phabricator T415904](https://phabricator.wikimedia.org/T415904) | 实验：文末访问 −12.4%，回访 −5% | 回访下降原因未解释 | 一般读者 | 中 | 完整结果公布 |
| 引用密度高时，对齐侧栏比悬停卡帮助更大 | [He & Liu 2026](https://arxiv.org/html/2601.14611)、[2025](https://arxiv.org/html/2512.12207)（预印本） | 小效应、众包、约 400 字回答 | — | 我们的密度更高 | 低 | 同行评审版 |
| 边注在引用密集时重叠 | [Gwern sidenotes](https://gwern.net/sidenote)、[Tufte CSS](https://edwardtufte.github.io/tufte-css/)（实践者） | 明文 | — | 我们的引用很密 | 中 | — |
| 改宽度 / 边距 / 内边距会关掉滚动锚定；WebKit 26 无滚动锚定 | [CSS scroll anchoring](https://drafts.csswg.org/css-scroll-anchoring/)、[MDN overflow-anchor](https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-anchor)、子代理 Playwright 实测（Chromium 145：错误写法下被点引用位移 2505px） | 规范 + 实测 | — | Safari 与 Electron 都要手动保位 | 高 | Safari 27 |
| Elicit Reports：引用详情约 382px 并排，正文不动，点别的引用换内容并高亮，原文支持句高亮，有上一篇 / 下一篇，Back 关闭，Esc 无效 | 子代理实测（1400 / 1920，未登录）+ [Elicit 帮助](https://support.elicit.com/en/articles/14756862) | 直接观察 | — | 最接近（句级引用长报告） | 高 | 登录后界面不同 |
| Perplexity：来源栏 320px 在文档流里，正文固定 720px；悬停卡分页 1/N | 子代理实测 + 实践者拆解 | 直接观察 | 拆解称点击先出浮卡 | 中 | 中 | Deep Research 行为不同 |
| NotebookLM：悬停看引文，点击在来源面板里跳到引文 | [Google 帮助](https://support.google.com/notebooklm/answer/16179559) | 明文（布局未说） | — | 段落级溯源 | 中 | 登录后实测 |
| ChatGPT DR 查看器（2026-02）：左目录 + 来源栏；点引用行为无文档 | [OpenAI release notes / 帮助](https://help.openai.com/en/articles/9237897)、[MacRumors](https://www.macrumors.com/2026/02/11/chatgpt-deep-research-mode-document-viewer/) | 存在性明文 | schieb.de：来源在每章末 | 中 | 高（存在）/ 低（行为） | OpenAI 补文档 |
| 本页覆盖时每行只露 28–32 字（共 42 字）；1920 宽时左侧空约 376px | 本会话浏览器实测（§2.5） | 直接测量 | — | 直接 | 高 | 改字号或列宽后 |

### 2.3 竞品

**结论**：分两层——悬停卡瞄一眼，正文旁的栏细看；面板比窗口的一半窄（320–380px），正文栏封顶 650–720px，面板占的是本来空着的边距。[来源质量：中——能实测的只有 Elicit、Perplexity 两家]

**反证检查**：搜「side peek / citation panel / split view complaints」，抱怨集中在「关不掉」（× 太小、无点外关闭）和宽度不合适；OpenAI 论坛用户反而抗议失去并排 Canvas。没找到「并排面板妨碍阅读」的证据。

| 产品 | 点击 | 并排 / 覆盖 | 宽度 | 关闭 | 显示原文支持句 |
|---|---|---|---|---|---|
| Elicit Reports | 右栏换成引用详情，1 of N 上下翻 | 并排（实测正文不动） | ~382px，不可拖 | Back；Esc 无效 | 是，高亮 |
| Perplexity | 悬停浮卡；点击新标签打开来源 | 并排（320px 来源栏） | 320px | — | 否，摘要开头 |
| NotebookLM | 悬停看引文；点击在来源面板里定位 | 三栏布局，是否推开未核实 | — | — | 是 |
| ChatGPT DR 查看器 | 未公开 | 左目录 + 来源栏 | — | — | 未知 |
| Wikipedia | 悬停预览；点击跳文末 | 浮层 | — | — | 整条脚注 |

### 2.4 设计规范与阅读研究

**结论**：宽屏并排、窄屏覆盖；并排面板只用关闭按钮 / Esc 关；可拖要有上下限与键盘操作。[来源质量：高]

**反证检查**
- 并排：GitLab 有人为性能要覆盖式（单个实践者）；Elastic 的 push flyout 不管焦点、不响应 Esc，需自己处理；窄屏不适用；正文重排会丢位置（§2.2）。→ 只在宽屏启用，手动保位，焦点与 Esc 自己管。
- 覆盖：多家规范指出遮挡上下文；实践者记录比较来源时要反复开关（[damienng](https://damienng.pages.dev/blog/floating-or-push-drawer)）。→ 不满足「连续核对」。
- 就地展开 / 边注：ScholarPhi 内容多时遮挡正文；Gwern：密集时重叠、长内容装不下；Wikipedia 点击固定预览的 A/B 后撤回。→ 不满足「细读」，不作为主方案。
- 混合（悬停卡 + 并排面板）：没找到反对意见；风险是同一内容两个入口，要保证一次点击只去一个地方。

### 2.5 本页实测尺寸

浏览器实测，侧栏展开（256px），报告字号 16px，正文栏 672px（42 字 / 行），目录 192px，间距 32px，左右内边距各 24px。

| 窗口 | 主区 | 现在：面板宽 / 正文每行露出 | 并排 400px：正文 | 并排 480px：正文 |
|---|---|---|---|---|
| 1280 | 1016 | 507 / 28 字 | 568px，35 字，目录收起 | 488px，30 字 |
| 1400 | 1136 | 567 / 28 字 | 672px，42 字（完整），目录收起 | 608px，38 字 |
| 1512 | 1248 | 623 / 28 字 | 完整，目录收起 | 完整 |
| 1920 | 1656 | 760 / 32 字 | 完整 + 目录 | 完整 + 目录 |

并排列是按列宽推算的，实施后要实测。看不了的根因是每一行都被截断（42 字只露 28 字），而不是正文栏太窄。

## 3. 设计讨论

### 3.1 覆盖还是并排

11-06 那次把宽屏遮罩去掉，意图是「边看来源边读」，但面板仍是 `absolute`，正文不让位，结果每行被截掉三分之一，读不了。用户 11-09 先要了点外面关闭，同时判断「现在也没有太好的方案」。

调研把这个判断推翻了：设计规范（Fluent、Material、Apple、Atlassian、Equinor）一致认为用户需要同时看两边时应并排；能实测的竞品（Elicit、Perplexity）也都是并排，而且面板只有 320–380px。关键是把实测尺寸套上去：本页正文栏封顶 672px 并居中，宽屏两侧本来就空着；面板 400px 时，窗口 ≥ 1400 正文一个字不用缩，1280 也还有 35 字 / 行。代价只有两条：1280 宽时正文变窄、重排后要自己保住阅读位置。

我建议并排，覆盖式留给窄窗口。用户选择「改成并排」。

另外排除的方向（调研排除，未单独讨论）：就地展开、边注。引用很密（一段十几个编号），边注会重叠；表格与长段落放不进浮卡；Wikipedia 的点击固定预览实验后撤回。现有悬停卡继续承担「瞄一眼」。

### 3.2 并排时点正文是否关闭面板

这和当天 `efa84990` 的改动冲突。覆盖式下点外面关闭是对的（用户原话：「不能点击外面关闭窗口」），因为面板挡住了正文，不关就没法读。并排后面板不挡正文，用户在连续核对时会点正文、选中文字准备追问、点下一个引用；如果这些都会关面板，就要反复重开，正好违背「连续核对」。Material、Carbon、GitLab 的并排面板也只用关闭按钮或 Esc。

建议并排时不关闭、覆盖式仍点外面关闭。用户选择「不关闭」。

### 3.3 面板宽度

三个场景对宽度的要求不同：核对一句话 400px 足够；细读来源时表格需要更宽。1920 屏上面板可以拉到约 700px 而正文不缩，1280 屏上面板最多约 480px。固定宽度满足不了细读，两档切换在不同窗口下又不一定合适。

建议可拖动、记住宽度，默认 400，最小 360，最大以正文不低于约 30 字为界。用户选择「可拖动并记住」。

### 3.4 连续核对

Elicit 的做法是面板常开、点别的引用直接换内容、高亮当前引用、上一篇 / 下一篇。我们点引用换内容已经有了（`efa84990` 里点引用会切换而不是关闭），缺的是「我现在看的是哪一个」和「不用找下一个编号」。

建议两项都做。用户都选了。

## 4. 设计

### 4.1 布局模式

| 条件 | 模式 | 行为 |
|---|---|---|
| DR 页 且 主区宽 ≥ 1000px | 并排 | 主区变为「页面内容 + 面板」两列；面板不覆盖；无遮罩；点正文不关闭 |
| 其他（窄窗口、其他页面） | 覆盖 | 维持现状：`absolute` 覆盖，`<xl` 有遮罩，点外面关闭（`efa84990`） |

- 阈值按**主区宽度**而不是窗口宽度：侧栏展开时等于窗口 ≥ 1280（用户决定的数字）；侧栏折叠时窄一些的窗口也能并排。
- 页面声明自己是阅读面：Layout 的 outlet context 增加一个停靠开关（如 `dockDrawer(on)`），DrPage 挂载时打开、卸载时关闭；Layout 不按路由写特例。快搜页不调用，行为不变。
- 面板仍是 Layout 里同一个组件，不另起一套（第一原则 #5）。为控制 `Layout.tsx`（现 410 行）不超 600 行，面板与分隔条抽到 `Components/SourcePanel.tsx`。

### 4.2 并排布局

- `<main>` 里内容区与面板成为 flex 两列：内容区 `flex-1 min-w-0`，面板宽 `var(--source-panel-width)`，左侧边框作为分隔条。
- 报告列仍是 `mx-auto max-w-4xl`，在剩余宽度内居中，不改。
- 目录按**报告列宽**而不是视口切换：报告列（`max-w-4xl`）达到它的最大宽度时显示行内目录，否则显示悬浮目录按钮；悬浮按钮从 `fixed right-6` 改为 `absolute`，落在报告区的角上，避免落在面板上。实施时（11-09）用 `ResizeObserver` 量列宽，没用 CSS 容器查询：`container-type` 带布局隔离，会让容器成为里面 `fixed` 元素的定位块。
- 底部悬浮追问框已在 DR 页容器内 `absolute inset-x-0`，随内容区变窄，不用改。
- 宽度变化不加动画（动画会让保位在多帧间抖动）。

### 4.3 宽度拖动

- 默认 400px；最小 360px；最大 = 主区宽 − 528px（正文 480 + 左右内边距 48）；主区放不下「360 + 528」时退回覆盖模式。
- 分隔条 `role="separator"`、`aria-orientation="vertical"`、`aria-valuenow / min / max`，可聚焦；← / → 每次 16px，Home / End 到最小 / 最大；指针拖动用 `setPointerCapture`。
- 拖动结束写 `localStorage`（`citemine.sourcePanelWidth`，读写包 try/catch，读不到用默认）；窗口变窄时按当前上下限夹紧，不改存的值。

### 4.4 保住阅读位置

Safari 26 无滚动锚定，Chromium 的滚动锚定自己挑锚点、不保证被点的引用不动，所以手动保位（`frontend/src/Lib/useReadingAnchor.ts`）。实施时修正（11-09）：不设 `overflow-anchor: none`，保留浏览器自己的锚定处理内容变化；我们的修正在浏览器调整之后量位置，两者不会叠加。

- 锚点：点了按钮 / 引用时就是那个元素；点了正文就是点到的那个字（`caretPositionFromPoint`，没有时用 `caretRangeFromPoint`）；用户滚动后是视口顶部、左起三分之一处的那个字。按字而不按段落，因为长段落变宽变窄时段内各行会上下移动（实测按段落时 1280 关闭偏 30–90px）。
- `ResizeObserver` 同时看滚动区和它的直接子元素：面板停靠时正文先变窄、下一帧目录才收起再重排一次，只看滚动区会漏掉第二步（实测偏 87–144px）。
- 过渡期：滚动区或内容宽度变化、或做了一次修正后 300ms 内，滚动事件不当作用户滚动（否则自己的修正会让锚点提前换掉，实测 WebKit 偏上千像素）；用户的滚轮、触摸、按键、按下指针立即结束过渡期。只是内容变高（追问流式写入）不开过渡期，不和用户滚动抢。
- 只用于报告。研究笔记列表是 Virtuoso 虚拟列表，有自己的滚动区并自己维护位置。

### 4.5 关闭

- 并排：× 按钮、Esc。点正文、点目录、点追问框都不关闭。离开 DR 页（路由变化）时关闭。
- 覆盖：不变（×、Esc、点外面、遮罩）。
- `efa84990` 里的 document 点击监听在并排模式下直接跳过。

### 4.6 高亮当前引用与上一条 / 下一条

- 面板打开时记录「当前引用」（引用编号 + 它在正文里的第几处出现）；正文里对应的那一个编号加高亮样式（`aria-current="true"`），切换时跟着走，面板关闭时清除。
- 顺序 = 报告页里引用编号的文档顺序（含追问回答里的编号）；同一处 `[18][20]` 里每个编号各算一步。
- 面板标题行加「上一条 / 下一条」与位置（如 `12 / 148`），只在从报告里的引用打开时显示（写作笔记、研究笔记来源不显示）。
- 键盘 ← / → 在焦点不在输入框 / 可编辑区时触发。
- 走到下一条时：面板换内容；正文把那个编号滚到视口中部；高亮跟过去。

## 5. 实施路线

| 阶段 | 范围 | 估计改动 | 验收 |
|---|---|---|---|
| 1 并排布局 | §4.1–4.5：停靠开关、`SourcePanel` 抽出、两列布局、容器查询目录、拖宽度与记忆、保位、并排下不点外关闭 | `Layout.tsx`、新 `Components/SourcePanel.tsx`、`DrPage.tsx`、`Dr/ReportView.tsx`，约 200 行 | 1280 / 1400 / 1512 / 1920 下实测：面板不覆盖正文，正文 ≥ 480px；点开、切换、关闭、拖宽度前后被点引用的屏幕 y 偏差 ≤ 4px（Chromium 与 Safari 各测一次）；`<1280` 与快搜页行为不变；`yarn typecheck`、相关 vitest 通过 |
| 2 连续核对 | §4.6：当前引用高亮、上一条 / 下一条、键盘 | `ReportView.tsx`、`CitationChip.tsx`、`SourcePanel.tsx`，约 100 行 | 在 BNCT 硼递送报告里从第一处引用连按「下一条」走完一节：每步面板内容、正文高亮与滚动位置正确；输入框聚焦时 ← / → 不触发 |

### 5.1 阶段 1 实施记录（11-09）

改动：新 `Components/SourcePanel.tsx`（面板 + 分隔条，覆盖与停靠两种形态）、`Lib/useReadingAnchor.ts`（保位）、`Pages/Dr/useDockedSources.ts`（DR 页声明停靠）；`Layout.tsx` 加停靠开关与主区宽度测量，并排时不注册点外关闭；`ReportView.tsx` 目录按列宽折叠、悬浮目录按钮改为 `absolute`（落在报告区角上）；测试的 outlet context 补 `dockDrawer`，`Test/Setup.ts` 补 jsdom 没有的 `elementFromPoint` / `caretRangeFromPoint`。

与设计的差异：
- 目录按报告列宽折叠后，没开面板时窗口约 1208–1279 也显示行内目录（原来 `xl` 以下一律悬浮按钮）。
- 主区宽度阈值 1000px：侧栏折叠时更窄的窗口也会并排。
- 研究笔记不保位（见 §4.4）。

实测（Playwright，Chromium 与 WebKit，BNCT 硼递送报告 `q-1793967777626-ka6voz`，每宽度两个滚动位置）：

| 窗口 | 形态 | 正文宽 | 重叠 | 目录 | 打开 / 键盘调宽 80px / 关闭时被点处偏移 |
|---|---|---|---|---|---|
| 1200 | 覆盖 | — | — | 悬浮 | 点正文关闭 ✓ |
| 1280 | 并排 | 566（Cr）/ 558（WK） | 0 | 悬浮 | ≤ 1px |
| 1400 | 并排 | 686 / 678 | 0 | 悬浮 | ≤ 1px |
| 1512 | 并排 | 766 / 742 | 0 | 悬浮 | ≤ 1px |
| 1920 | 并排 | 672（目录在旁） | 0 | 行内 | 0 |

另测：鼠标拖分隔条到 520px，被点引用偏移 0、拖动不选中文字、刷新后仍 520；Esc 关闭；切到另一个 DR 运行、离开 DR 页时面板关闭；研究笔记标签里同样并排；快搜页仍是覆盖式且点外关闭。`yarn typecheck`、67 个 vitest 文件通过。未在真 Safari 与 Electron 里手测（WebKit 用的是 Playwright 自带构建）。

### 5.2 阶段 2 实施记录（11-09）

改动：新 `Pages/Dr/CitationSteps.tsx`（`useCitationSteps` 与步进控件）；`DrawerState` 加可选 `actions`，`SourcePanel` 把它放在标题下面单独一行；`CitationChip` 能打开来源的按钮带 `data-citation`，`aria-current="true"` 时实心高亮，悬停卡的「查看原文」改为点一下这个编号本身；`Markdown` 里运行不认识的标记不再传 `onOpen`（不算一步）；`ReportView` 的两条引用打开路径（报告编号、追问回答编号）经 `useCitationSteps` 附上步进。

做法：报告滚动区上的捕获阶段点击监听先记下被点的编号，编号自己的处理函数随后打开面板时据此附上步进；步进 = 点相邻的编号，所以内容、标题与点击完全一致。顺序就是报告里能打开来源的编号的文档顺序（含追问回答，同一处 `[18][20]` 各算一步）。高亮与键盘监听都放在步进控件的 effect 里，面板关闭或换成别的内容时随控件卸载而撤掉。

与设计的差异：
- 步进放在标题下面一行，不和标题同一行：400px 宽时同一行会把长标题挤成 4 行。
- 覆盖模式（窄窗口）下同样有步进；点上一条 / 下一条不会触发点外关闭。
- 分隔条的键盘焦点改用它自己的 2px 线：全局焦点框套在 12px 宽的拖动区上会显示成两条线。

实测（Playwright，Chromium 与 WebKit，1400 并排与 1200 覆盖，同一报告共 272 处可打开的引用）：点编号后显示「3 / 272」、该编号高亮、面板编号徽章与之相同；下一条按钮、← / → 正确；连按 → 走 40 步，面板徽章与高亮编号不一致 0 次、高亮编号不在可读区 0 次、高亮个数不为 1 的 0 次；输入框里按 → 不步进；分隔条聚焦时 → 调宽而不步进；打开写作笔记后步进与高亮消失；从悬停卡打开也有步进；Esc 关闭后高亮清除。`yarn typecheck`、67 个 vitest 文件通过。

## 6. 开放问题

1. 面板里高亮「原文中支持这句话的那一句」（Elicit 的做法）需要句级对齐，现在只有段落级证据；是否值得做要看阶段 1、2 用下来核对时是否还要在段落里找句子。

## 7. 来源

**研究论文**：ScholarPhi（arXiv 2009.14237）；Semantic Reader（arXiv 2303.14334）；He & Liu 预印本（arXiv 2601.14611、2512.12207）；Gao & Han 2019（中文技术文本行长）

**竞品 / 产品**：Elicit Reports（实测 + support.elicit.com/en/articles/14756862）；Perplexity（实测）；NotebookLM 帮助 16179559；ChatGPT 帮助 9237897 与 2026-02 DR 查看器报道；Wikipedia Reference Previews（MediaWiki 帮助、WMDE Meta、Phabricator T415904）；Notion side peek 帮助；Apple Books Asset Guide。竞品子代理为观察界面，在未登录状态下向 Perplexity、ChatGPT 各提交过一个测试问题。

**技术文档**：Fluent 2 Drawer；Atlassian Drawer；Equinor side sheet；Material Components Android SideSheet；Apple HIG Split views、WWDC23 10161；Elastic UI Flyout；SAP UI5 FlexibleColumnLayout；GitLab Pajamas Drawer；Carbon UI shell right panel；W3C APG window splitter；NN/g modal vs nonmodal、tooltip guidelines；WCAG 2.2 1.4.8、1.4.13；W3C clreq、jlreq；CSS Scroll Anchoring；MDN overflow-anchor；web.dev CLS

**代码**：`frontend/src/Layout.tsx`（抽屉与 `efa84990` 的点外关闭）；`frontend/src/Pages/DrPage.tsx`；`frontend/src/Pages/Dr/ReportView.tsx`（列宽、目录、悬浮目录）；`frontend/src/Components/CitationChip.tsx`；`frontend/src/Components/ReferenceInspector.tsx`（`useCitedDrawer`）

**相关文档**：`docs/research/2026-10-25-frontend-competitor-ui-review.md`（10-25 竞品 UI 调研）

**用户领域知识**：用户 11-09 的三个使用场景（核对一句话 / 连续核对一段 / 细读来源）与两种窗口（笔记本 + 外接屏）
