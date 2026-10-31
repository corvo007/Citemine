# 页内查找（接管 Cmd / Ctrl+F）

> 日期：2026-10-31。用户决定（10-31）：接管系统查找，自己实现；范围只搜当前标签页，先做 DR 页与快搜页，论文库列表暂不做。状态：已实现（`frontend/src/features/find/`），Chromium 实机核对通过；Safari 与桌面版未实测。

## 为什么

- 10-27 起四处列表虚拟化（快搜证据面板、DR 研究笔记、DR 时间线展开后的 agent 步骤、论文库），折叠的 `LazyDetails` 不渲染内容。屏幕外和折叠起来的文字不在 DOM 里，浏览器原生 Cmd+F 找不到。
- 桌面版（Electron）没有查找框，Cmd+F 什么也不做，连没有虚拟化的报告也搜不了。
- 被否决的替代：把虚拟化换成 `content-visibility: auto` 能让原生查找工作，但放弃了虚拟化要解决的 React 挂载与内存成本（`docs/reports/2026-10-27-research-notes-memory-audit.md`），桌面版也仍然没有查找框。

## 怎么做

**按数据匹配，按 DOM 高亮。**

1. **接管快捷键**：当前页面登记了可查找区域时，Cmd / Ctrl+F 打开页内查找框（`preventDefault`），否则交给浏览器。查找框已聚焦时再按一次，交还浏览器原生查找。Enter / Shift+Enter、Cmd+G / Shift+Cmd+G 切换上下一处，Esc 关闭。
2. **查找区域（surface）**：页面或组件登记一个区域，给出根元素和一个版本值。
   - 数据区域另给出全部可搜索片段（`key`、纯文本、展开路径），未渲染的也在内，所以总数包含屏幕外与折叠内容。
   - DOM 区域（快搜回答、DR 报告）没有虚拟化，直接搜它渲染出的文字。
   - 片段只在查找框打开、有查询时才计算。
3. **定位**：跳到某一处时发布「揭示目标」（片段 key + 路径）。虚拟列表滚到该行（`scrollToIndex`），agent 卡片、里程碑、`LazyDetails` 自动展开。随后在带 `data-find-key` 的元素里取第 k 处出现，滚到视野中央。当前片段加 `data-find-open`，CSS 临时取消行数截断与最大高度，关闭或换到别处时恢复。
4. **高亮**：CSS Custom Highlight API（`::highlight(find-match)` / `::highlight(find-current)`），不改 DOM，不与 React 和 Markdown 渲染冲突。浏览器不支持时只滚动、不高亮。
5. **匹配规则**：不区分大小写（转换会改变长度的字符串保持原样），空白统一为空格，不跨块级元素匹配。数据片段与 DOM 都在块之间插入换行，两边计数一致。

**已知不精确之处**：引用在页面上显示为编号小标签，Markdown 片段（研究笔记）的纯文本与渲染文字可能有出入。此时以渲染出的那几处为准，第 k 处不存在就取最后一处。

## 覆盖范围

| 页面 / 标签 | 区域 | 片段 |
| --- | --- | --- |
| 快搜 | 回答与追问（DOM）、证据面板（数据，按当前筛选） | 证据卡的标题、作者与期刊、章节、预览 |
| DR · 时间线 | 数据 | agent 子问题；步骤的叙述、思考、工具摘要与参数、计划、勾选项与发现、节草稿；里程碑标题与正文（分解问题、提问、大纲、摘要与可用性段落） |
| DR · 研究笔记 | 数据 | 笔记标题与正文 |
| DR · 报告 | DOM | 报告全文与参考文献 |

不搜：阶段分隔线、JSON 记录体（里程碑记录、勾选项 output），以及论文库。

## 实现位置

- `features/find/match.ts`：折叠与匹配、Markdown 转纯文本、渲染文字到 DOM Range
- `features/find/context.ts`：`useFindSurface`（登记区域，片段按 deps 缓存）、`useFindReveal`（每次跳转揭示一次）
- `features/find/FindProvider.tsx` / `FindBar.tsx`：快捷键、匹配与保持当前项、揭示与等待元素渲染、高亮；挂在 `Layout.tsx` 的主内容区
- 接入：`SearchPage`（回答）、`search/evidence-panel` + `search/components`（证据卡片段）、`dr/timeline` + `dr/agent-card`（时间线片段、卡片与步骤揭示）、`dr/research-notes`、`dr/report-view`；`LazyDetails` 被揭示时展开，`ClampedText` 与步骤各部分带 `data-find-key`（与 `lib/expansion-state.ts` 的展开键同形）

## 验证（10-31）

- 单元与交互测试：`features/find/match.test.ts`、`FindProvider.test.tsx`（计数包含未渲染内容、跳转时揭示、Shift+Enter、无结果、Esc、查找框内再按 ⌘F 交还浏览器、无区域页面不接管）。前端 45 个测试文件、144 项通过。
- Chromium（playwright，本机守护进程与真实运行）：
  - DR 报告「BPA」：10 处，跳转后当前项在视野内。
  - DR 时间线「PubMed」：5 处；核对的两处都在折叠卡片里的工具参数中，跳转时自动展开卡片、滚到步骤、打开「参数」并高亮，冷启动首个匹配约 0.5–1 s 定位。
  - 研究笔记「BPA」：37 处，屏幕外笔记会被滚入并展开。
  - 快搜「glioma」：106 处，命中被截断的证据预览时临时取消截断。
- 位置（用户 10-31：挪到标题栏下方）：查找框贴在页面标记为 `data-find-anchor` 的标题栏下方 8 px、右侧对齐（快搜为左侧回答栏的标题栏，DR 为标签栏）；没有标题栏的页面放右上角。Chromium 在 1440×900 与 390×844 下核对：快搜「新搜索」「导出 Word」、DR「新研究」与各标签都可点击，窄屏不溢出；快搜页会盖住运行进度条右端的两个步骤标签。

## 下一步

- Safari 与桌面版（Electron）实机核对：Cmd+F 是否到达页面、Highlight API 的显示。
