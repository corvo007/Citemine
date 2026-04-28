# 前端初步设计

> 日期：2026-04-27
> 状态：调研已完成，**初步设计待 wireframe 验证**
> 用途：用户基于此出第一版设计图（wireframe / mock），验证后回到本文档迭代
> 前置：`docs/plans/2026-03-18-frontend-preliminary.md`（选型）+ `docs/plans/2026-04-22-i18n-strategy.md`（i18n）+ `docs/plans/2026-04-26-frontend-prep-backend-fixes.md`（后端清理）

## 1. 范围

**本设计覆盖**：3 个核心页面（设置 / 快搜 / DR）+ 共用 shell（sidebar / header / drawer）+ 首次运行 onboarding。

**不在本设计**：
- 论文库浏览页（附属，前端 MVP 后做）
- Zotero 同步页（附属）
- Browser Download Extension UI（设计已在 `2026-04-24-browser-download-design.md`）
- 视觉风格细节（主题色 hex、字体、圆角 px——待 wireframe 出来后定调）
- 移动端适配（聚焦桌面 + Web 1024×720 起步，移动端 v1.1 后）

## 2. 总框架（Shell Layout）

```
┌──────────────────────────────────────────────────────────────────┐
│ [Top Banner Region — 仅状态时出现]                              │   ← 32px when active
│ ⚠ Reindexing — 当前查询走 FTS 降级模式 [查看进度]               │
├────────────┬─────────────────────────────────────────────────────┤
│            │                                                     │
│ Sidebar    │ Main Region                                         │
│ 240px      │ (页面自决：单栏 / 二栏 60-40 / 多区域)               │
│ persistent │                                                     │
│            │                                                     │
│ ┌────────┐ │ ┌───────────────────────────────────────────────┐  │
│ │Library │ │ │                                               │  │
│ │  ▾     │ │ │   Page Content                                │  │
│ ├────────┤ │ │                                               │  │
│ │快搜    │ │ │                                               │  │
│ │DR      │ │ │                                               │  │
│ │论文库  │ │ │                                               │  │
│ ├────────┤ │ │                                               │  │
│ │Recent  │ │ │                                               │  │
│ │ Q1 ⏵   │ │ │                                               │  │
│ │ Q2     │ │ │                                               │  │
│ │ ...    │ │ │                                               │  │
│ │ (15)   │ │ │                                               │  │
│ ├────────┤ │ │                                               │  │
│ │⚙ ●     │ │ │                                               │  │
│ └────────┘ │ └───────────────────────────────────────────────┘  │
│            │                                                     │
└────────────┴─────────────────────────────────────────────────────┘
              ↑ Right-side Drawer 从此处滑入（PDF / agent inspector）
              占主区 50%，Esc 关闭
```

**约束**：
- Sidebar 固定 240px（折叠时变 56px 纯图标条），不可变更宽度
- Top Banner 仅在全局状态时出现（reindex / 升级提示 / 错误重试）
- Right Drawer 是覆盖层，不挤压主区域；多个 drawer 不嵌套（前一个先关）
- 最小窗口 1024×720（Electron 启动尺寸 1280×800）

**Why**：调研显示主流学术/AI 工具（Cherry Studio / Linear / ChatGPT / Claude Code Desktop）都用 persistent left sidebar；240px 是 ChatGPT/Claude 的折中宽度，比 Linear 280px 紧凑、比 ChatGPT 260px 略窄但能塞 history 标题。Top Banner + Right Drawer 是分层覆盖模式，避免 Modal 阻塞主流程（Smashing/Logrocket UX 推荐）。

## 3. 共用组件

### 3.1 Sidebar（左侧 240px）

四段从上到下：

```
┌──────────────────────┐
│ [Library Switcher ▾] │  ← Notion 风 dropdown，点击展开切换/创建/重命名
├──────────────────────┤
│ 🔍 快搜              │  ← 三个核心页一级入口
│ 🔬 Deep Research     │     当前页用左侧 2px 蓝竖条 + 加粗
│ 📚 论文库            │
├──────────────────────┤
│ Recent (15)  [全部 →]│  ← Recent Queries 段，默认展开 15 条
│ ┌──────────────────┐ │
│ │● BTK in CLL    🔬│ │  ← 运行中：左侧绿色脉动圆 + mode icon (🔍/🔬)
│ │ PROTAC degraders │ │  ← 已完成：标题 + 时间 (相对) + truncate
│ │ ...              │ │
│ └──────────────────┘ │
├──────────────────────┤
│ ⚙ ●                  │  ← 齿轮 + 状态指示点（reindex 中红点 / 错误黄点）
└──────────────────────┘
```

**关键决策**：
- **Recent 混排还是分组**：默认混排（按 createdAt desc），mode 用图标区分（🔍 快搜 / 🔬 DR）。**待 wireframe 验证**：用户出图时尝试两种，看哪种扫读更快
- **运行中标识**：左侧 2px 绿色脉动竖条（不要红点——红色暗示错误）
- **悬停操作**：rename / pin / delete 出现在 row hover 时（不出现在 default state）

**Why**：调研显示 ChatGPT 把 history 升级到 sidebar 顶部、用户抱怨 history 被折叠（Issue #1246294）→ 研究者高频回看，不要 collapse；Linear 的 sidebar 紧凑分段是工具感典范。15 条折中"够看 + 不挤压"。

### 3.2 Top Banner Region

仅以下情况出现（同时只显示 1 条）：

| 类型 | 触发 | 形式 | 可关闭 |
|------|------|------|--------|
| Reindex 进行中 | reindexRequired === true | 黄色 banner + "FTS-only 模式 / 查看进度 →" | 否（仅 reindex 完成时自动消失） |
| 后台任务异常 | error 事件 | 红色 banner + "查询失败 / 重试 \| 详情" | 是（dismiss 后消失，新错误再显示） |
| 升级提示 | 检测到新版本 | 蓝色 banner + "新版可用 / 立即更新" | 是（48 小时内不再显示） |
| 离线 | 检测到网络断开 | 灰色 banner + "已离线 / 任务在后端继续" | 否（重连自动消失） |

**Why**：单条限制避免 banner 堆叠抢屏；非阻塞但持续可见（[Joplin sync 用户反馈](https://discourse.joplinapp.org/t/add-linear-indicator-on-mobile-for-sync-status/39217)）。

### 3.3 Right Drawer（共用 PDF / inspector 容器）

从右侧滑入，占主区域 50%（最小 480px，最大 720px）。**同时只能开一个**——打开新的会先关旧的。

**3 种模式**：

| 模式 | 触发 | 内容 |
|------|------|------|
| **PDF Viewer** | 快搜/DR 点击 evidence card 的 "查看原文" / 引用 [N] | pdfjs-dist viewer，自动滚到 pageNum + 黄色 overlay 1.5s |
| **Agent Inspector** | DR 主时间线点击 agent badge | 该 agent 完整 thinking/reasoning/tool call 流 + AgentLoopStats |
| **Evidence Inspector**（可选） | 快搜点击 evidence card 标题 | 完整 chunk + paper metadata + 相关其他 chunks |

**键盘**：`Esc` 关闭 / `→ ←` 切换上一条/下一条 evidence。

**Why**：抽屉是学术 AI 工具事实标准（NotebookLM / Granola），不阻塞主区阅读；占 50% 而非全屏让用户能继续看答案/时间线。

## 4. 页面 1：快搜（Quick Search）

### 4.1 Layout

二栏（主区域内）：

```
Main Region (主区域，1024-240=784px 起)
┌──────────────────────────────────┬───────────────────────┐
│                                  │                       │
│  Answer Region 60%               │  Evidence Region 40%  │
│  (max 700px reading width)       │  (5-30 cards scroll)  │
│                                  │                       │
│  ┌──────────────────────┐        │  ┌─────────────────┐  │
│  │ Stepper (4 步)       │        │  │ #1 [SQ] title   │  │
│  │ [✓][✓][⏵][ ]         │        │  │ paragraph...    │  │
│  └──────────────────────┘        │  │ score | journal │  │
│                                  │  └─────────────────┘  │
│  Question: BTK inhibitors...     │  ┌─────────────────┐  │
│                                  │  │ #2 [ABS] title  │  │
│  ## Answer (markdown)            │  │ ...             │  │
│  Token 流式...[1] more text [2]  │  └─────────────────┘  │
│                                  │  ┌─────────────────┐  │
│                                  │  │ #3 ...          │  │
│                                  │                       │
│  ┌──────────────────────┐        │                       │
│  │ Follow-up: ___       │        │                       │
│  └──────────────────────┘        │                       │
└──────────────────────────────────┴───────────────────────┘
```

**响应式**：< 1024px 时右栏折叠为底部 sticky tab "N 篇证据 ↑"，点击展开 60% 高度 drawer-from-bottom。

### 4.2 状态机（基于真实后端 SSE 行为）

| 时间 | 答案区 | 证据区 | Stepper |
|------|--------|--------|---------|
| **T=0s 提交** | 显示 question + 空 answer 占位 | 8 个 numbered chip 骨架 + "证据将出现在这里" | 4 步全灰 |
| **T=0-3s** planning | 同上 | 同上 | "🔍 搜索中" 高亮 + 实时滚动子查询（"BTK inhibitor pharmacokinetics"） |
| **T=3-7s** retrieval/online_search/reranking | 同上 | 同上 | "📖 阅读中" → "📊 排序中" 高亮切换 |
| **T=4-10s** evidence 到达 | 同上 | **整批替换骨架**（无 stagger 动画），实际 5-30 张 | "📊 排序中" 完成 → "✍ 综合中" |
| **T=10s+** answering | answer_delta 流式（按段落 commit + markdown 解析），引用 `[ctx-xxx]` 实时变 `[N]` 数字 chip | 已稳定，可滚动浏览 | "✍ 综合中" 高亮 |
| **T=完成** | 完整答案 + 底部"共 N 篇 / M 论文 / 用时 X.Ys" + follow-up 输入框 | 同上 | 全部消失 |
| **重连·进行中** | 已有 answer 文本 + 后续 append（不模拟流式） | 已有 evidence 直接显示 | 跳到当前阶段 |
| **重连·已完成** | 静态全文渲染，无打字动画 | 静态显示 | 全部消失 |

### 4.3 关键交互

**Stepper 4 步映射**：
- 后端 status.step `planning` → "🔍 搜索中"
- `retrieval` / `online_search` → "📖 阅读中"
- `reranking` → "📊 排序中"
- `evidence` / `answering` → "✍ 综合中"
- `degradation` → 任意阶段加 ⚠ 角标（"FTS-only" tooltip）

**Evidence 卡布局**（紧凑型）：

```
┌──────────────────────────────────────────────────────┐
│ #1   [Q1 IF 8.2]                          rerank 0.92│
│ The role of BTK inhibitors in CLL...                 │  ← title
│ Smith et al. 2023 · Nature Reviews Drug Discovery    │  ← meta
│                                                      │
│ Recent studies show that ibrutinib treatment in      │  ← paragraph
│ relapsed CLL patients achieves response rates of...  │     50 字预览
│                                                      │
│ [查看原文 →]  [复制引用]                    [📄 PDF] │
└──────────────────────────────────────────────────────┘
```

**fallback evidence**（`fullTextAvailable: false`）：
- 卡左上角加 `[ABS]` 单色 chip（不做灰色降级）
- 按钮变为"在新标签打开论文"（不是"查看 PDF"）
- 排序按 score 混排，不置底

**引用 `[N]` 交互**：
- hover：浮卡显示对应 evidence 的 50 字 preview + 期刊 + 年份
- 点击：右栏对应 evidence card 滚动到位 + 1.5s 黄色高亮 → 自动打开 PDF 抽屉跳到 pageNum

**Why**：Consensus 二栏是"批量 evidence + 流式 answer"模式的标杆；NotebookLM 的"chip → source jump → highlight"是学术工具事实标准。Stepper 4 步是 PatternFly 推荐的 present-participle 命名 + 6 阶段后端聚合。

## 5. 页面 2：Deep Research（DR）

### 5.1 Layout（Phase 1 MVP）

主区域分三层：

```
Main Region
┌──────────────────────────────────────────────────────────────┐
│ Top Status Bar (32px sticky)                                 │
│ 「⏱ 12m 34s · 💰 $0.34 · 🔄 3/5 agents done」 [取消任务]    │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  Main Timeline (单一滚动流)                                  │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ ── Round 1 / Coordinator ──                            │  │
│  │ ✓ 分解为 3 个子问题                                    │  │
│  │   [Edit decomposition]                                 │  │
│  ├────────────────────────────────────────────────────────┤  │
│  │ [agent-r1-1] 🔍 Searching PROTAC degraders trials      │  │
│  │   └ 工具: search_online (×3) · ingest_papers (×8)      │  │
│  │   └ 折叠 thinking ▶ "正在分析 23 篇候选论文"            │  │
│  ├────────────────────────────────────────────────────────┤  │
│  │ [agent-r1-2] ⏵ ...                                     │  │
│  ├────────────────────────────────────────────────────────┤  │
│  │ ─── ❓ Decision Point: Evidence Gaps Found ───         │  │
│  │ Evaluator 找到 2 个 gap，建议研究 vs 直接写报告？     │  │
│  │ [研究 gaps]  [直接写报告]   ⏱ 60s 后默认走"研究 gaps" │  │
│  ├────────────────────────────────────────────────────────┤  │
│  │ ── Writer Phase ──                                     │  │
│  │ Outline 生成中... [✓] 6 个 section                     │  │
│  │ ▼ Section 1: Introduction                              │  │
│  │   [token 流式...]                                      │  │
│  │ ▶ Section 2: Mechanism (writing...)                    │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
│  Report Region (Writer 阶段后出现，可与 Timeline 切换 tab)   │
│  ┌─────────────┬──────────────────────────────────────────┐  │
│  │ TOC sidebar │ Section content (流式 + citations)        │  │
│  │             │                                            │  │
│  │ Intro       │ ...                                       │  │
│  │ Background  │                                           │  │
│  │ Mechanism   │                                           │  │
│  │ ...         │                                           │  │
│  │             │                                           │  │
│  │ ── Audit ── │                                           │  │
│  │ 47/52 cited │                                           │  │
│  │ Coverage 90%│                                           │  │
│  └─────────────┴──────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

**Phase 1 MVP 简化**：暂不做侧栏 active agents 列表（信息可从主时间线 derive）；agent inspector drawer 是 Phase 2。

### 5.2 状态机

| DR 阶段 | UI 表现 |
|---------|---------|
| **Coordinator warmup**（dr_progress: coordinator_warmup） | Timeline 显示 "Coordinator 正在调研领域..." + thinking 折叠 |
| **Decomposition**（dr_decomposed） | 显示 3 子问题列表 + "[编辑分解]"按钮（mandatory checkpoint） |
| **Researching**（dr_role_handoff: researcher + dr_progress: researching） | Timeline 出现 N 个 agent 卡片，按 agentId 颜色区分；每个卡片头：subQuestion + 折叠 thinking + 工具调用 chip 列表 |
| **Evaluating**（dr_role_handoff: evaluator） | Timeline 加分隔条"Evaluator 评估中" |
| **Gap review**（dr_evaluation + dr_ask_user isCheckpoint）| inline 卡片（amber 边框 + sticky）含 gap 列表 + 三按钮 + 60s 倒计时 |
| **Writing**（dr_progress: writing → outline → sections）| Timeline 折叠为单条"Writer 写作中"；Report Region 在标题栏出现 tab；用户可切到 Report 看实时 |
| **Done** | Top Status Bar 变绿"✓ 完成"；Report Region 显示完整报告 + Audit panel；Timeline 仍可滚动回看 |
| **重连·5 分钟内** | 无视觉提示，seamless |
| **重连·5 分钟外** | 顶部 banner "重新加载历史进度..." spinner，DB 增量 replay 完成自动消失 |

### 5.3 关键交互

**Thinking 折叠 conceptual breadcrumb**：
- 默认 collapse，header 显示 "agent-r1-1 正在 [intent]"
- intent 来源：（待 backend §3.3 实施）`dr_agent_status.intent` → 否则前端规则 fallback：取最近 dr_agent_thinking 段落首句 + 字符上限 80
- 展开后：thinking 段落（普通字）/ reasoning（斜体灰底，仅 reasoning model）/ tool call（蓝 chip + 工具名 + duration）三种视觉分明

**Sticky bottom auto-scroll**：用户上滚时停止自动滚到底；右下角浮 "N 条新更新 ↓" 按钮（IDE log viewer 模式）。

**ask_user 双向交互**：
- mandatory checkpoint（isCheckpoint:true）：amber 边框 inline 卡片，sticky-top（直到响应或 60s timeout）
- optional ask_user：neutral 边框 inline 卡片，可滚走
- 倒计时小字 "60s 内未响应将按 [研究 gaps] 继续"，不放大字号
- 提交后折叠成 receipt（"已选 研究 gaps"）保留作为追溯

**Decomposition 编辑**（Gemini DR 风）：
- 每个 subQuestion 一个可编辑卡片（add/delete/edit/拖拽排序）
- freeText 字段补充上下文
- 提交后视为 final，不再 re-plan

**Citation hover preview**（Phase 2）：
- 流入时 `[?]` 占位 → 流完后变 `[N]` → hover 显示 chunk preview + 点击打开 PDF 抽屉
- 性能依赖：（待 backend §3.4 实施）`dr_writing_facts` 携带 evidence chunks → 否则 Phase 1 仅 hover 显示 docTitle/year/journal，点击才 fetch chunk

**Evidence Audit Panel**（CiteMine 独有差异化）：
- Report 末尾固定 panel "证据审计：47 引用 / 52 evidence / 覆盖率 90%"
- 列出未引用的 evidence（点击展开），便于用户判断"是 LLM 漏掉了 vs 这条 evidence 不相关"
- DeepTRACE 论文显示 DR citation accuracy 仅 40-80%，audit 是真痛点

**Why**：方案 C 混合是调研给出的最稳妥取舍——主时间线（事实驱动）+ 折叠 thinking（避免 doom-scrolling）+ inline checkpoint（保留时间线流）+ Report Region（ChatGPT DR 文档查看器风）+ Audit panel（差异化）。Phase 1 MVP 只做 5 项，Phase 2 加 inspector drawer / 编辑型 checkpoint / citation hover / replay。

### 5.4 Phase 1 MVP 范围（vs Phase 2）

**Phase 1**：单时间线 + 顶部 status bar + 折叠 thinking（rule-based breadcrumb）+ inline checkpoint（mandatory + optional）+ Electron 通知 + 重连 UX（< 5min seamless / > 5min banner）。

**Phase 2**：侧栏 active agents 列表 + agent inspector drawer（点 agent badge）+ citation hover preview + decomposition 编辑卡片 + Replay 功能。

## 6. 页面 3：设置（Settings）

### 6.1 Layout

主区域内嵌一个垂直 sidebar（**与外层 Sidebar 不同**——这是设置内的二级导航）：

```
Main Region
┌────────────────┬────────────────────────────────────────┐
│ Settings Nav   │ Detail Panel                           │
│ (200px)        │ (剩余空间)                              │
│                │                                        │
│ ── 高频 ──     │  当前 sub-section 的字段编辑           │
│ Models  ◀      │  + per-section [Save] 按钮             │
│ Providers      │                                        │
│ Embedding      │                                        │
│ Reranker       │                                        │
│                │                                        │
│ ── 中频 ──     │                                        │
│ Search Sources │                                        │
│ OCR            │                                        │
│                │                                        │
│ ── 低频 ──     │                                        │
│ Retrieval      │                                        │
│ Deep Research  │                                        │
│ Presets        │                                        │
└────────────────┴────────────────────────────────────────┘
```

**Why**：Cherry Studio 范式（CiteMine 直接灵感）+ 高频/低频分组。9 sub-section 分 3 段，按使用频率从上往下。

### 6.2 Models 子页（最复杂）

7 LLM 角色 × N provider × M model：

```
Detail Panel
┌──────────────────────────────────────────────────────────┐
│ LLM Roles            [Default profile: ▾ DeepSeek-V3.2] │
├──────────────────────────────────────────────────────────┤
│ ▼ Core (3)                                              │
│   Planner       │ DeepSeek-V3.2 ▾ │ Override            │
│   Answer        │ DeepSeek-V3.2 ▾ │ Override            │
│   Summarizer    │ DeepSeek-V3.2 ▾ │ Override            │
│                                                          │
│ ▶ Deep Research (4)  ← 默认折叠                          │
│                                                          │
│                                              [Save All] │
└──────────────────────────────────────────────────────────┘
```

**关键决策**：
- **Default profile**：单 dropdown "应用到全部 7 角色"——首次设置一键完成；之后每行有 "Override" 解锁单独编辑（待 backend §4.5 加 schema 支持，否则前端伪装为"批量赋值"）
- **DR 4 角色折叠**：用户多数情况下不会单独调 DR 4 角色（Coordinator/Researcher/Evaluator/Writer），折叠节省视觉空间
- **Capability 过滤**：dropdown 选项按 model_capabilities.json 过滤（不让把 embedding model 选成 planner）

### 6.3 Providers 子页

Cherry Studio 风：左侧 provider list + 右侧 detail panel：

```
Detail Panel
┌────────────────────┬────────────────────────────────────┐
│ Providers          │ SiliconFlow                        │
│                    │                                    │
│ ● SiliconFlow ◀    │ Type:    siliconflow ▾             │
│ ○ OpenRouter       │ API Host: https://api.siliconfl... │
│ ○ Anthropic        │ API Key:  ••••••••••••  [👁]       │
│                    │                                    │
│ [+ Add Provider]   │ Models (4)             [+ Add]    │
│                    │ ┌──────────────────────────────┐   │
│                    │ │ DeepSeek-V3.2  · max 8192    │   │
│                    │ │ Qwen-Plus      · max 4096    │   │
│                    │ │ ...                          │   │
│                    │ └──────────────────────────────┘   │
│                    │ [Fetch from /models]               │
│                    │                                    │
│                    │                          [Save]    │
└────────────────────┴────────────────────────────────────┘
```

**关键决策**：
- API Key masked + eye 图标切换；blur 自动重新 mask
- "Fetch from /models" 按钮：apiKey 填完触发 GET /models 自动填充；失败保留 manual add 入口（兼容 SiliconFlow / 自建 vLLM 不支持的情况）

### 6.4 OCR 子页

```
Detail Panel
┌──────────────────────────────────────────────────────────┐
│ OCR Providers                                           │
│ ┌────────┬────────┬────────┬────────────┐               │
│ │ Local  │PaddleOCR│ MinerU │ GLM OCR    │  ← 4 个 tab   │
│ └────────┴────────┴────────┴────────────┘               │
│                                                          │
│ [Local Docling tab 内容：toggle 启用 + 字段]             │
│                                                          │
├──────────────────────────────────────────────────────────┤
│ Fallback Chain (drag to reorder)                         │
│ 1 ≡ Local Docling                                       │
│ 2 ≡ PaddleOCR                                           │
│ 3 ≡ MinerU (disabled)                                   │
│                                                          │
│ Mode:  [Fallback]  Race                                  │
│                                                          │
│                                              [Save]      │
└──────────────────────────────────────────────────────────┘
```

**Why**：4 个 tab 让用户独立配置每个 provider（互不干扰）；下半区 drag-handle 排序已 enabled 的 provider，配置和优先级解耦。

### 6.5 Embedding / Reranker 子页

简单字段编辑。**关键交互**：改 model / dimensions 触发 reindex 警告：

```
[字段编辑区]
─────────────────
⚠ Changing this will rebuild the vector index (~5-30 min for 10k papers).
   Search will be unavailable during reindex.

         [Cancel]   [Save and reindex now]   [Save (defer reindex)]
```

Modal 二次确认（非静默 + 非 banner-only）。reindex 进行时 embedding section 字段 disabled。

### 6.6 Presets 子页

CRUD 列表 + Apply 时弹 diff modal：

```
Modal: Apply Preset "Production"
─────────────────────────────────
Current state will change:
  - 5 providers will be replaced (now: 2)
  - API keys will be overwritten ⚠
  - 7 LLM roles will be reassigned

[ ] Keep my current API keys (recommended)   ← 默认勾选

                  [Cancel]   [Apply]
```

**Why**：preset apply 是高破坏性操作，diff preview 让用户看到具体变化。"Keep my keys" 选项需要后端 §4.6 支持 partial overwrite——v1.1 之前可降级为"全覆盖 + 强制确认"。

## 7. Onboarding / 首次运行

### 7.1 触发逻辑

```
启动 → 调 GET /api/settings →
  if (providers.length === 0 || llm.planner.apiKey === "")
    → 跳转 /onboarding
  else
    → 跳转 /search（默认主页）
```

### 7.2 3 步 Wizard

**Step 1: Welcome**

```
┌────────────────────────────────────────┐
│  欢迎使用 CiteMine                     │
│  药学研究者的跨源证据检索引擎          │
│                                        │
│  选择起步方式：                        │
│                                        │
│  ┌──────────────────────────────────┐  │
│  │ 推荐  使用 SiliconFlow           │  │
│  │ 1 个 API key 跑通 LLM + Embed +  │  │
│  │ Reranker，5 分钟上手             │  │
│  └──────────────────────────────────┘  │
│  ┌──────────────────────────────────┐  │
│  │ 自定义  使用 OpenRouter / 自建    │  │
│  │ 多 provider 灵活配置              │  │
│  └──────────────────────────────────┘  │
│  ┌──────────────────────────────────┐  │
│  │ 试用  Demo 模式                   │  │
│  │ 预录数据 · 不消耗 API 配额        │  │
│  └──────────────────────────────────┘  │
│                                        │
│  [跳过向导，手动配置]   ← 次要         │
└────────────────────────────────────────┘
```

**Step 2: Paste API Key**

```
┌────────────────────────────────────────┐
│  配置 SiliconFlow                      │
│                                        │
│  API Key:  [ paste here              ] │
│            ↓ 粘贴后自动验证            │
│            ✓ 已连接 / 找到 N 个模型    │
│                                        │
│         [上一步]      [下一步 →]       │
└────────────────────────────────────────┘
```

**Step 3: Confirm**

```
┌────────────────────────────────────────┐
│  自动配置完成                          │
│                                        │
│  ▼ 已应用以下默认值（折叠）            │
│    7 LLM 角色 → DeepSeek-V3.2          │
│    Embedding → Qwen3-VL-Embedding-8B   │
│    Reranker  → Qwen3-Reranker-8B       │
│    OCR       → 留空（搜索不需要）      │
│                                        │
│         [开始使用]   [自定义高级配置]  │
└────────────────────────────────────────┘
```

**完成后自动跳转 /search**（主功能）——Airtable 范式 "activation > orientation"。

**Why**：调研显示 Airtable / OpenClaw / AnythingLLM 都用 3 步 wizard + auto-fetch models + 默认值兜底。CiteMine 最低必填仅 1 个 API key，其他全部嵌入默认。

## 8. 跨页面流

### 8.1 重连体验

| 场景 | 触发 | UI 表现 |
|------|------|---------|
| 任意页刷新（< 5 分钟内） | F5 / 关闭再开 | 无视觉提示，直接恢复（ring buffer + DB replay 在后台） |
| 任意页刷新（> 5 分钟外） | 同上但任务已被 ring buffer 清理 | Top banner "重新加载历史进度..." spinner 1-2s 后消失 |
| 网络断开 | navigator.onLine === false | Top banner "🔴 已离线 / 任务在后端继续" |
| 网络恢复 | online event | Top banner 变 "✓ 已重新连接" 1.5s 后消失 |

### 8.2 全局错误处理

| 错误 | 处理 |
|------|------|
| API 401（缺 apiKey） | Top banner 红 + "API 配置错误 / 检查设置 →" 跳设置页 |
| 查询超时 | Inline 在查询页显示，不用 banner |
| 后端 503 | Top banner + 重试按钮 |

### 8.3 i18n 集成时机

随前端开发一并实施。所有 stepper / status / progress 文案、ask_user 选项、错误消息走 `{key, params}` 协议（详见 `2026-04-22-i18n-strategy.md`）。**待 backend §2.5 完成**：progressStepSchema enum 提供完整 i18n key 映射。

## 9. 视觉风格方向（不锁死，待 wireframe 后定调）

**确定方向**：
- 工具感（Linear / Raycast / Cherry Studio 系），不要 AI 生成感（渐变紫蓝、毛玻璃、过度圆角）
- 中英混排字体 stack：中文 PingFang/Noto Sans CJK / 英文 Inter
- 图标：Lucide React（已选定）
- 动画：framer-motion 但极度节制——不做装饰动画

**未敲定项**（wireframe 阶段决定）：
- 主题色（建议蓝绿系或中性灰，避开紫色 LLM 通用色）
- 暗色模式（默认跟随系统 vs 默认浅色）
- 圆角尺度（4px / 6px / 8px 选一个 base）
- 字号阶梯（建议参考 Tailwind text-sm/base/lg）
- 间距栅格（建议 4px base，主流栅格 8/12/16/24/32）

## 10. 开放问题（出 wireframe 时回答）

**信息架构**：
1. Recent Queries 是混排（按时间）还是分组（"快搜 / DR" 两段）？混排时 mode 用什么图标？
2. Library 有几个时切换器是 dropdown vs sidebar 永驻列表？（默认 dropdown，库 ≥ 5 个时切换体验）
3. 第三个核心页"论文库"是否在 Phase 1 MVP？还是 Phase 2 再做？

**快搜**：
4. Stepper 4 步标签具体文案（中文 + 英文）—— "搜索中 / 阅读中 / 排序中 / 综合中"还是别的？
5. Evidence 卡的次要信息层级——sourceQuality 用色块（Q1 绿 / Q4 红）还是文字标签？citationCount 显不显示？
6. PDF 抽屉里的 viewer：用 pdfjs-dist 完整 toolbar vs 极简（仅页码 + 高亮）？

**DR**：
7. Phase 1 MVP 是否能容忍"thinking 折叠 breadcrumb 不稳定"（rule-based fallback 直到 backend §3.3）？
8. Top status bar 的 cost 显示：实时秒级更新 vs 仅在 dr_agent_done 时更新？（影响是否需要 backend §3.5）
9. Report Region 与 Timeline 是 tab 切换 vs 分屏？（影响 30-60min 等待时用户在看什么）
10. Decomposition 编辑：Phase 1 是否支持？还是仅显示 + 确认/拒绝（编辑放 Phase 2）？

**设置**：
11. Default profile 概念前端是否伪装（待 backend §4.5）？还是 Phase 1 直接做"7 角色独立 dropdown" 不强调 default？
12. OCR 4 provider tab 是否有"全部禁用 = 不做 OCR"的 affordance？还是默认 Local Docling 不可禁用？

**视觉**：
13. 暗色模式 Phase 1 是否做？（自用驱动倾向先做浅色，但研究者夜读多）
14. 主题色定调？

## 11. 后续步骤

1. **用户出 wireframe / mockup**（本文档为基线）
2. **回到本文档迭代**：根据 wireframe 验证结果，更新具体 layout / 待决问题
3. **后端清理批 1 实施**（前端开发前 1-2 天，详见 `2026-04-26-frontend-prep-backend-fixes.md` §2）
4. **前端开发启动**：从 Shell + 快搜 MVP 开始
5. **逐页迭代**：快搜 → 设置 → DR Phase 1
6. **回看后端调研产出 gap**：批 2（§3.3-3.5）实施时机视前端实施反馈

## 12. 信息来源

**调研 brief**（2026-04-27 由 4 个 subagent 并行产出）：
- 顶层 IA + 导航壳（推荐：Linear 风紧凑分段 sidebar）
- 快搜核心交互逐帧（推荐：Consensus 二栏 + 4 步 stepper + 8 chip 骨架 + NotebookLM 风 PDF 抽屉）
- DR 长任务 UX（推荐：方案 C 混合 + Phase 1 MVP / Phase 2 增强）
- 设置 + 配置向导（推荐：Cherry Studio 风 + 3 步 wizard 双模式）

**前置文档**：
- `docs/plans/2026-03-18-frontend-preliminary.md` — 选型
- `docs/plans/2026-04-22-i18n-strategy.md` — i18n 协议
- `docs/plans/2026-04-26-frontend-prep-backend-fixes.md` — 后端清理（11 项 gap）

**后端事实清单**（2026-04-26 完整审计）：见 `docs/plans/2026-04-26-frontend-prep-backend-fixes.md` §1 引用
