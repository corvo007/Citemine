# 编码智能体 Plan Mode 全面调研

> 日期：2026-03-29
> 目的：调研各主流编码智能体 / AI IDE 如何实现"规划模式"或"规格驱动开发"，为 CiteMine DR 质量优化提供参考

## 一、总览：Plan Mode 的行业演进

2025-2026 年，编码智能体从"自动补全"演进到"自主编码"，**规划（Planning）成为决定 Agent 产出质量的关键瓶颈**。行业共识正在形成：

1. **Spec-Driven Development (SDD)** 正在取代 "Prompt and Pray"——Spec 成为 source of truth，代码从 spec 生成
2. **Plan Mode 已成标配**——Claude Code、Cursor、Windsurf、OpenCode、Bolt.new 等全部内置 plan mode
3. **"规划 vs 执行"分离**是架构趋势——无论是 Aider 的双模型架构、Devin 的专用 Planner、还是 Windsurf 的双层推理
4. **纯代码库上下文不够**——缺少外部研究 / 文档 / 用户意图的 plan 质量上限很低

### 核心发现矩阵

| 工具 | Plan Mode 机制 | 研究阶段 | 外部知识 | 验证方式 | 执行隔离 |
|------|---------------|---------|---------|---------|---------|
| Claude Code | 只读模式 + markdown 计划文件 | 代码库分析 | 无内置（依赖用户提供） | 人工审核 + Ctrl+G 编辑 | 软限制（prompt 提示） |
| Superpowers | brainstorm → write-plan → subagent | 苏格拉底式提问 | 无 | 每步 code review | 完整工作流 |
| GitHub Copilot Workspace | spec → plan → implement（已下线） | brainstorm agent | 无 | 内置终端测试 + repair agent | 版本化 context |
| VS Planning | markdown 计划文件 + JSON 执行状态 | 代码库分析 | 无 | SWE-bench +15% | 双文件（用户 md + LLM json）|
| Cursor | plan 工具 + 交互式编辑器 | 代码库 + docs | 无内置 | 自动建议复杂任务 | Agent 先 plan 后 execute |
| Aider | Architect 模型描述 → Editor 模型编辑 | 无独立阶段 | 无 | benchmark 85% SOTA | 双模型物理隔离 |
| Devin | 交互式规划 + 代码引用 + 信心评级 | 代码库深度分析 | 无 | 30s 审核窗口 / 等待审批 | Planner 与 Executor 分离 |
| Windsurf Cascade | plan.md 持久文件 + 双层推理 | 项目索引 | 无内置 | 双向编辑（人+AI） | 强模型 plan + 快模型 execute |
| OpenAI Codex CLI | suggest/auto-edit/full-auto 三级 | web search 缓存 | **有（web search）** | 分级审批 | 沙箱隔离 |
| Bolt.new | Plan Mode (Claude Agent) | 无独立阶段 | 可选 web search | 零 token 预览 | 先 plan 后 build |
| Lovable | Chat Mode 规划 → Agent Mode 执行 | PRD 生成（外部 LLM） | 无内置 | 分步构建 | Chat vs Agent 分离 |
| v0 (Vercel) | Agentic Mode 自动规划 | RAG + retrieval | 无内置 | AutoFix 后处理 | 自动多步分解 |
| Roo Code | Architect Mode（只读） | 代码库分析 | 无 | 人工审批每步 | 5 种模式切换 |
| OpenCode | Plan Agent（只读） | 代码库分析 | 无 | Tab 切换 Build/Plan | 双 Agent 架构 |
| **Kiro (AWS)** | requirements → design → tasks | 结构化需求分析 | 无 | acceptance criteria 约束 | spec-first |
| **GitHub Spec Kit** | specify → plan → tasks → implement | **有 research 步骤** | 代码库研究 | checklist 验证 | 4 阶段门控 |
| **Tessl** | spec → generated code | 无独立阶段 | 无 | spec-as-source | 1:1 spec-to-file |
| **Augment Code (Intent)** | living spec + multi-agent | Tasklist 分析 | 无 | checkpoint 回滚 | 多 agent 协调 |

---

## 二、各工具详细分析

### 2.1 Claude Code — Plan Mode

**机制**：按 Shift+Tab 两次或输入 `/plan` 进入。本质是一个 **markdown 文件工作流 + prompt 增强**——plan 文件存储在 Claude 的 plans 文件夹中，通过标准文件编辑工具操作。

**技术实现**（来自 Armin Ronacher 的逆向分析）：
- Plan mode 是一个可切换状态，Agent 可通过 `exit_plan_mode` 工具退出
- **所有工具仍然可用**，"只读"限制仅通过 prompt 语言实现，并非真正的工具约束
- 入口 prompt 约 4 个部分：只读声明、计划文件编辑指令、4 阶段工作流建议（理解→设计→评审→最终计划）、退出条件

**4 阶段工作流**：
1. Understanding — 分析代码库、搜索文件、推理架构
2. Design — 制定实现策略
3. Review — 用户审核（Ctrl+G 可在编辑器中直接修改计划）
4. Final Plan — 确认后退出 plan mode 开始执行

**输入**：仅代码库 + 用户 prompt。无外部研究能力。

**验证**：纯人工审核。Ctrl+O 可查看 Claude 的详细推理过程。

**局限**：
- 无真正的工具限制——"只读"是 prompt 提示，不是强制约束
- 无外部知识来源——如果关键逻辑在编译库、外部服务或未文档化的依赖中，plan 会遗漏
- 对简单任务来说增加了不必要的开销
- 计划文件隐藏在内部文件夹，不如用户自己维护的 markdown 文件灵活

**来源**：[What Actually Is Claude Code's Plan Mode?](https://lucumr.pocoo.org/2025/12/17/what-is-plan-mode/) | [Claude Code Docs](https://code.claude.com/docs/en/how-claude-code-works)

---

### 2.2 Superpowers 技能框架 — brainstorming + writing-plans

**机制**：第三方技能框架（Jesse Vincent 开发），用 **7 阶段工作流替代内置 plan mode**。当检测到用户想进入 plan mode 时，自动拦截并触发 brainstorming 技能。

**核心技能**：

1. **Brainstorming**：苏格拉底式提问提取需求 → 探索替代方案 → 分段展示设计 → 要求利益相关者验证 → 保存设计文档
2. **Writing-Plans**：生成粒度极细的实现路线图——每个任务 2-5 分钟，包含精确文件路径、完整代码、验证步骤、git commit 消息。"清晰到一个有热情的初级工程师能独立执行"
3. **Subagent-Driven Development**：按 task 分派子 agent，每个 task 包含 review 阶段

**研究阶段**：brainstorming 技能本身就是研究阶段——通过对话探索需求空间，但仅限于代码库上下文 + 用户对话，无外部知识获取。

**验证**：每步 code review + TDD 循环（RED-GREEN-REFACTOR）。

**与内置 plan mode 的关系**："永远不进入 plan mode——brainstorming 和 writing-plans 技能用更结构化的流程替代了它"。

**来源**：[Superpowers GitHub](https://github.com/obra/superpowers) | [Superpowers Blog](https://blog.fsck.com/2026/03/09/superpowers-5/)

---

### 2.3 GitHub Copilot Workspace — Spec → Plan → Implement

**状态**：技术预览版已于 2025 年 5 月 30 日关闭。其架构经验被重建为 **Copilot Coding Agent**（2025 年 9 月 GA）和 **VS Code Agent Mode**。

**原始工作流**：
1. **Specification**：用自然语言描述需求（基于 Issue / PR / 新项目）
2. **Brainstorming**：与 brainstorm agent 对话，理解方案细节、消除歧义、考虑替代方案
3. **Planning**：生成具体计划——列出要创建/修改/删除的文件 + 每个文件的操作要点
4. **Implementation**：执行计划，生成 diff
5. **Testing**：集成终端验证，测试失败则 repair agent 自动修复
6. **PR Creation**：一键创建 PR

**关键设计**：
- 用户可编辑计划的任何部分——包括文件列表和具体指令
- 生成的 diff 也可直接编辑
- 自动版本化 context 和变更历史

**研究阶段**：brainstorm agent 探索方案，但限于代码库上下文。

**验证**：内置终端 + repair agent 自动修复测试失败。

**遗产**：Workspace 的"意图→计划→实现"三段式工作流成为行业标准模式。

**来源**：[GitHub Next - Copilot Workspace](https://githubnext.com/projects/copilot-workspace) | [GitHub Blog](https://github.blog/news-insights/product-news/github-copilot-workspace/)

---

### 2.4 Visual Studio Planning（2025 年 10 月公开预览）

**机制**：Copilot Agent Mode 的增强——当检测到多步骤复杂任务时，**自动创建 markdown 计划文件 + JSON 执行状态文件**。

**技术架构**：
- **用户可见的 markdown 文件**：存储在 `%TEMP%\VisualStudio\copilot-vs\`，包含任务定义、研究步骤、进度更新
- **LLM 可读的 JSON 文件**：追踪执行进度、记录失败、防止重试循环（将失败信息反馈到规划上下文）

**执行流程**：
1. 高层规划——确定方法
2. 逐步执行——顺序运行任务
3. 动态适应——根据代码库上下文和遇到的问题修订计划

**性能基准**：SWE-bench 测试中，GPT-5 和 Claude Sonnet 4 使用 planning 后**成功率提高约 15%，完成任务数增加 20%**。

**局限**：计划文件是临时的；需手动保存到仓库；中途编辑需停止并重启执行。

**来源**：[VS Blog - Introducing Planning](https://devblogs.microsoft.com/visualstudio/introducing-planning-in-visual-studio-public-preview/)

---

### 2.5 Cursor — Agent Plan Mode

**发布**：2025 年 10 月 7 日。

**机制**：Shift+Tab 进入 plan mode。Agent 获得**新的 plan 创建/更新工具 + 交互式编辑器**来内联修改计划。

**工作流**：
1. 用户描述任务
2. Cursor 研究代码库——查找相关文件、review 文档、提出澄清问题
3. 生成结构化 plan（markdown，包含文件路径和代码引用）
4. 用户可直接编辑 plan——添加/删除 todo
5. 可选保存为仓库中的 markdown 文件
6. 审批后 Agent 执行

**自动触发**：描述复杂任务时 Cursor 会自动建议进入 plan mode。

**关键洞察**："Cursor 内部的大多数新功能现在都从 Agent 编写计划开始。我们观察到这显著提升了生成代码的质量。"

**研究阶段**：代码库分析 + 文档查阅 + 澄清提问。无外部 web 搜索。

**验证**：人工审核计划 → 编辑 → 审批。

**来源**：[Cursor Blog - Introducing Plan Mode](https://cursor.com/blog/plan-mode) | [Cursor Agent Best Practices](https://cursor.com/blog/agent-best-practices)

---

### 2.6 Aider — Architect Mode

**机制**：**双模型架构**，物理隔离"推理"和"编辑"：

1. **Architect 模型**（如 o1-preview、Claude）：描述如何解决问题，自由格式输出，无需遵循特定编辑格式
2. **Editor 模型**（如 GPT-4o、DeepSeek、Sonnet）：将 Architect 的方案翻译为精确的文件编辑指令

**设计哲学**：某些 LLM 无法同时"想清楚方案"和"精确编辑文件"——分离两个任务让每个模型发挥所长。

**基准结果**：
- **最佳成绩**：o1-preview (Architect) + o1-mini/DeepSeek (Editor) = **85% pass rate**（SOTA）
- 之前 SOTA：79.7%
- DeepSeek 作为 Editor 在多个 Architect 组合中表现出色

**配置**：`aider --architect --editor-model sonnet`

**研究阶段**：无独立研究阶段。Architect 直接基于对话上下文和代码产出方案。

**验证**：benchmark 驱动。无内置的计划审核 UI。

**局限**：
- 双模型顺序推理增加延迟和 API 成本
- "whole" 格式需要输出完整文件拷贝，速度慢
- 仍在积极开发中

**来源**：[Aider - Separating Code Reasoning and Editing](https://aider.chat/2024/09/26/architect.html) | [Aider Chat Modes](https://aider.chat/docs/usage/modes.html)

---

### 2.7 Devin — Interactive Planning

**机制**：**专用 Planner 模型 + 交互式审批流程**。

**工作流**：
1. **Initial Assessment**：快速扫描代码库，展示"相关文件"和"关键发现"，提出实现问题
2. **Detailed Planning**：生成包含**代码引用和代码片段**的详细计划，用户可点击引用直接跳转到 Devin IDE 验证
3. **Approval**：默认等待 30 秒后自动执行。可选"Wait for my approval"完全等待用户确认
4. **Dynamic Re-planning**（v3.0）：遇到障碍时自动调整策略

**研究阶段**：代码库深度分析——索引主分支（最近的更改可能需要更深入的探索）。

**架构**：Planner 是高推理模型，专门处理规划阶段。

**验证**：代码引用可点击验证 + 人工审批窗口。

**局限**：对复杂任务建议启用 "Wait for my approval"；默认 30s 窗口对大型计划可能不够。

**来源**：[Devin Interactive Planning Docs](https://docs.devin.ai/work-with-devin/interactive-planning) | [Devin 2.0](https://cognition.ai/blog/devin-2)

---

### 2.8 Windsurf / Codeium — Cascade Planning Mode

**发布**：Wave 10 更新，2025 年 6 月 10 日。

**机制**：**plan.md 持久文件 + 双层推理模型**。

**技术架构**：
- **强推理模型**：在后台处理长期规划，持续精炼 plan.md
- **用户选择的模型**：专注于基于 plan 执行短期操作
- **plan.md**：持久化计划文件，Cascade 对话处理短期动作，plan 文件处理长期推理

**关键特性——双向协作**：
- 用户修改 plan.md → Cascade 识别变更并调整行动
- Cascade 发现新信息 → 自动更新 plan.md 并通知用户

**Context 理解**：索引整个项目，理解代码库结构、依赖和模式。不只看当前文件——理解组件连接、数据模型、变更传播路径。

**研究阶段**：项目索引 + 多文件协调分析。无外部搜索。

**验证**：双向 plan 编辑 + 迭代调试（测试失败时自动尝试不同方法）。

**来源**：[Windsurf Cascade Docs](https://docs.windsurf.com/windsurf/cascade/cascade) | [Windsurf Wave 10 Planning Mode](https://wain.blog/en/windsurf-planning-mode-wave10-Kn4HF5NQ/)

---

### 2.9 OpenAI Codex CLI

**机制**：**三级审批模式** + web search 集成。

**审批模式**：
1. **Suggest（默认）**：每个操作都需人工批准
2. **Auto-Edit**：自动应用文件修改，shell 命令仍需批准
3. **Full-Auto**：完全自主执行

**Plan Mode**：在 composer 中输入 "plan" 进入。Agent 先解释计划再修改，用户可逐步批准或拒绝。

**独特优势——内置 Web Search**：Codex 默认启用 web search，使用 OpenAI 维护的搜索缓存（降低 prompt injection 风险）。可用 `--search` 获取实时结果。**这是少数几个在 plan 阶段能访问外部知识的工具之一。**

**研究阶段**：代码库分析 + web search。

**验证**：分级审批 + 沙箱隔离 + git 工作流回滚。

**来源**：[Codex CLI Features](https://developers.openai.com/codex/cli/features) | [Codex CLI Reference](https://developers.openai.com/codex/cli/reference)

---

### 2.10 Bolt.new — Plan Mode

**机制**：**Claude Agent 的 Plan Mode**，在写代码前生成完整项目计划。

**工作流**：
1. 从第一个 prompt 就进入 Plan Mode
2. Bolt 展示它对 prompt 的理解 + 每个计划步骤
3. 通过来回讨论修炼计划
4. **零 token 预览**——审核计划不消耗 token
5. 确认后执行构建

**模型选择**：轻量模型（Haiku 4.5）处理快速编辑，深度推理模型（Opus 4.6）处理复杂架构决策。

**研究阶段**：可选的 web search，但主要依赖用户描述。

**验证**：plan 预览 + 自主调试（v2 错误循环减少 98%）。

**来源**：[Bolt.new Discussion Mode](https://support.bolt.new/best-practices/discussion-mode)

---

### 2.11 Lovable — Chat Mode → Agent Mode

**机制**：**Chat Mode 规划 + Agent Mode 执行**分离。

**规划方法**：
1. 用外部 LLM（ChatGPT/Claude/DeepSeek）生成 PRD
2. 在 Lovable Chat Mode 中 brainstorm 功能想法
3. 让 AI 将想法拆分为可构建的功能
4. 逐个功能进入 Agent Mode 执行

**研究阶段**：依赖外部工具生成 PRD。Chat Mode 提供多步推理但不主动搜索外部知识。

**验证**：分步构建 + 逐个功能测试。

**来源**：[Lovable - From Idea to Working App](https://docs.lovable.dev/tips-tricks/from-idea-to-app)

---

### 2.12 v0 (Vercel) — Agentic Mode

**机制**：**协调 AI agent 自动处理规划→研究→代码生成→调试**的完整流程。

**技术架构**：
- **RAG + Retrieval**：检索相关上下文来 ground 模型
- **前沿 LLM**：用于推理
- **AutoFix 后处理器**：流式生成过程中实时扫描错误和最佳实践违规

**自动规划**：v0 自动分解任务为步骤，创建 tasks，连接数据库，构建完整 full-stack 应用。

**研究阶段**：RAG-based retrieval，但主要面向自身能力（Next.js/React 生态），非通用外部搜索。

**验证**：AutoFix 自动检测错误 + 比较实现 + 推理结果。

**来源**：[Vercel Blog - Introducing the New v0](https://vercel.com/blog/introducing-the-new-v0)

---

### 2.13 Roo Code / Cline — Architect Mode

**Roo Code**：5 种模式——**Architect**（只读规划）、Code、Debug、Ask、Custom。Architect 模式下只能读取代码、规划文件夹布局、依赖和实现步骤序列，不能编辑文件。

**Cline**：读取并索引整个仓库 → 构建变更计划（展示 diff、命令、浏览器操作）→ **每步需要人工批准**。

**区别**：Roo 用多 agent 角色驱动执行，Cline 用 model-agnostic 逐步规划。

**来源**：[Roo Code vs Cline](https://www.qodo.ai/blog/roo-code-vs-cline/)

---

### 2.14 OpenCode — Plan Agent

**机制**：开源编码 agent（120K+ GitHub stars），**双 Agent 架构**：

- **Plan Agent**：只读分析——分析仓库、识别跨文件依赖、生成多步执行计划
- **Build Agent**：基于 plan 执行修改

Tab 键在两个 Agent 间切换。

**研究阶段**：Plan Agent 执行只读代码库分析。

**验证**：人工切换到 Build 前审核 Plan Agent 的输出。

**来源**：[OpenCode Agents Docs](https://opencode.ai/docs/agents/)

---

### 2.15 SDD 专用工具：Kiro / Spec Kit / Tessl

#### Kiro (AWS)

**流程**：requirements.md → design.md → tasks.md

- **Requirements**：用户故事 + GIVEN/WHEN/THEN 验收标准
- **Design**：组件架构、数据流、数据模型、错误处理、测试策略
- **Tasks**：按依赖排序的离散可跟踪任务

**Memory Bank**：product.md + structure.md + tech.md 提供持久上下文。

**局限**（Martin Fowler 团队分析）：对小问题过于冗长——一个 bug fix 膨胀为 4 个用户故事 + 16 个验收标准。仅 spec-first，不支持 spec-anchored 长期维护。

#### GitHub Spec Kit

**流程**：Constitution → Specify → Plan → Tasks（循环）

- **Constitution**：不可变基础规则
- **每个 spec 8+ markdown 文件**：data-model、plan、tasks、**research**、API、component 等
- **Research 步骤**：规划阶段有专门的 research 步骤，agent 调查现有代码和依赖

**验证**：checklist-based "definition of done"。

**局限**（实测发现）：过多 markdown 审核负担；agent 经常忽略 research notes，重复创建已有的类；每个 spec 创建分支暗示 spec-first 而非 spec-anchored。

#### Tessl

**流程**：spec → 生成代码（标记 `// GENERATED FROM SPEC - DO NOT EDIT`）

- 唯一明确追求 **spec-as-source** 的工具
- `@generate`、`@test` 标签指导代码生成
- 当前限制：1:1 spec-to-file 映射

**来源**：[Martin Fowler - Understanding SDD: Kiro, spec-kit, and Tessl](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)

---

### 2.16 Augment Code — Intent

**机制**：**Living Spec + Multi-Agent 协调**。

Intent 是 Augment 的桌面工作区，多个 AI agent 共享一个 living spec 并围绕一个持续演化的计划协调工作。

**工作流**：Agent 分析请求 → 生成 Tasklist（如"分析当前 auth → 创建 token handler → 更新 middleware → 添加 rotation → 写测试"）→ 用户审核 → 逐步执行 + checkpoint 回滚。

**Context Engine**：维护整个技术栈的实时理解——代码、依赖、架构、历史。

**来源**：[Augment Code - Meet Augment Agent](https://www.augmentcode.com/blog/meet-augment-agent)

---

## 三、关键问题与批评

### 3.1 "只看代码库"的根本局限

**当前 plan mode 的最大盲区：几乎所有工具（Codex CLI 除外）在规划阶段都不支持外部知识检索。**

具体表现：
- 如果关键逻辑在编译库、外部服务或未文档化的依赖中，plan 会遗漏关键上下文
- 用户需要手动将 API 文档、库 changelog、架构决策等信息粘贴到 prompt 中
- 对于需要调研最佳实践、安全漏洞、性能优化策略的任务，plan mode 无能为力

**实证**（来自 Advanced Context Engineering for Coding Agents 研究）：
- 有 research 的 plan 比无 research 的 plan 质量显著更高——"修复了问题的根本原因，且测试方案符合代码库惯例"
- 无 research 的 plan 也"能用"，但修复位置和测试策略都不够精准

### 3.2 Context Window 是硬瓶颈

- "如果问题对 context window 来说太大，agent 会长时间空转并给出糟糕结果"
- 信息压缩是有损的——压缩的退化模式不可预测
- 保持在 context window 的"聪明一半"（前半段）能获得更好的结果

### 3.3 Plan ≠ 好代码

- Stack Overflow 2025 调查：**66% 开发者**认为"几乎正确但不完全对"的代码是 AI 工具最大挫折
- METR 研究：经验丰富的开发者使用 AI 工具后完成任务的时间**比不用多 19%**，尽管他们认为自己快了 20%
- 即使有详细计划，执行质量在模型间差异巨大——"Opus 会直接忘记把组件添加到顶层 App"

### 3.4 "指令诅咒"

随着 spec/plan 中指令数量增加，模型对每条指令的遵守率显著下降。Addy Osmani 称之为 "lethal trifecta"：
1. **速度**——比人类审核能力更快
2. **非确定性**——相同输入产出不同输出
3. **成本**——鼓励在验证上偷工减料

### 3.5 SDD 工具的"控制幻觉"

Martin Fowler 团队的实测发现：
- Agent 经常忽略指令或过度遵循指令
- 对不同问题规模的适用性不明——教程都是 greenfield 场景
- 功能性 spec 和技术性 spec 的边界模糊
- 不清楚开发者是否应该承担所有需求分析工作

### 3.6 ETH Zurich 的 AGENTS.md 研究

最新研究（2026 年 3 月）发现 AGENTS.md 文件可能**反而阻碍** AI 编码 agent。建议：
- 完全省略 LLM 生成的上下文文件
- 人工编写的指令仅限于不可推断的细节（如特定工具链或自定义构建命令）

---

## 四、行业趋势与洞察

### 4.1 Anthropic 2026 年 Agentic Coding 趋势报告

核心论点：**软件开发正在从"编写代码"转向"编排编写代码的 agent"。**

八大趋势聚焦于：
- 掌握多 agent 协调——跨 context window 的并行推理成为标准实践
- 扩展人类-agent 监督——通过 AI 自动化的审查系统
- 将 agentic coding 扩展到非工程团队
- 安全架构嵌入设计之初

实际案例：Rakuten 工程师测试 Claude Code 在 vLLM（1250 万行代码库）上实现 activation vector extraction——**7 小时自主工作完成，99.9% 数值精度**。

### 4.2 Spec-Driven Development 的三个层次

1. **Spec-first**：先写 spec，用于 AI 辅助开发（Kiro、大多数 plan mode）
2. **Spec-anchored**：spec 在任务完成后保留用于演化和维护（Augment Intent）
3. **Spec-as-source**：spec 作为主要源文件维护，代码从 spec 生成（Tessl）

### 4.3 "Research Before Plan"正在兴起

从调研中可以看到"规划前研究"的趋势信号：
- **GitHub Spec Kit** 在 plan 阶段包含专门的 research 步骤
- **OpenAI Codex CLI** 内置 web search
- **Addy Osmani** 建议 spec 应包含 RAG 和 domain expertise injection
- **Superpowers** 的 brainstorming 技能本质上是需求研究阶段

但绝大多数工具仍然**只看代码库状态**，不做外部调研。这是一个明显的能力缺口。

---

## 五、对 CiteMine DR 的启示

### 5.1 Plan Mode 的共性模式

1. **物理隔离规划与执行**——不是 prompt 提示，而是工具/模式级别的约束
2. **持久化计划文件**——markdown 文件，可人工编辑，可被后续步骤引用
3. **分级审批**——从完全人工到完全自动，让用户选择
4. **双模型/双 agent 分工**——强推理模型做规划，快速模型做执行

### 5.2 DR 可以借鉴的设计

| 编码 Agent 模式 | DR 类比 |
|----------------|---------|
| Spec → Plan → Tasks → Implement | Query → Research Plan → Sub-questions → Evidence → Report |
| brainstorming 技能（需求探索） | DR 的 query 理解 + 子问题分解 |
| 双层推理（Windsurf：强模型 plan + 快模型 execute） | Coordinator 用强模型规划，Research Agent 用快模型执行 |
| plan.md 持久文件 | DR 的报告大纲作为 "living plan" |
| Research before plan（Spec Kit） | DR 天然包含文献检索作为研究阶段 |
| Living Spec（Augment Intent） | DR 报告大纲随研究进展动态更新 |

### 5.3 DR 的差异化优势

CiteMine DR **天然解决了编码 agent plan mode 的最大痛点——外部知识获取**：
- DR 的 `search_online` / `search_library` 工具就是"Research before Plan"的实现
- DR 的文献检索→全文获取→段落级证据提取就是编码 agent 缺失的"外部研究阶段"
- 编码 agent 只能看代码库；DR 可以搜索整个学术数据库

---

## 六、参考来源

- [What Actually Is Claude Code's Plan Mode? - Armin Ronacher](https://lucumr.pocoo.org/2025/12/17/what-is-plan-mode/)
- [Claude Code Docs](https://code.claude.com/docs/en/how-claude-code-works)
- [Superpowers GitHub](https://github.com/obra/superpowers)
- [Superpowers 5 Blog](https://blog.fsck.com/2026/03/09/superpowers-5/)
- [GitHub Next - Copilot Workspace](https://githubnext.com/projects/copilot-workspace)
- [VS Blog - Introducing Planning](https://devblogs.microsoft.com/visualstudio/introducing-planning-in-visual-studio-public-preview/)
- [Cursor Blog - Introducing Plan Mode](https://cursor.com/blog/plan-mode)
- [Cursor Agent Best Practices](https://cursor.com/blog/agent-best-practices)
- [Aider - Separating Code Reasoning and Editing](https://aider.chat/2024/09/26/architect.html)
- [Devin Interactive Planning Docs](https://docs.devin.ai/work-with-devin/interactive-planning)
- [Devin 2.0](https://cognition.ai/blog/devin-2)
- [Windsurf Cascade Docs](https://docs.windsurf.com/windsurf/cascade/cascade)
- [Windsurf Wave 10 Planning Mode](https://wain.blog/en/windsurf-planning-mode-wave10-Kn4HF5NQ/)
- [Codex CLI Features](https://developers.openai.com/codex/cli/features)
- [OpenAI Codex - Unrolling the Agent Loop](https://openai.com/index/unrolling-the-codex-agent-loop/)
- [Bolt.new Discussion Mode](https://support.bolt.new/best-practices/discussion-mode)
- [Lovable - From Idea to Working App](https://docs.lovable.dev/tips-tricks/from-idea-to-app)
- [Vercel Blog - Introducing the New v0](https://vercel.com/blog/introducing-the-new-v0)
- [Roo Code vs Cline](https://www.qodo.ai/blog/roo-code-vs-cline/)
- [OpenCode Agents Docs](https://opencode.ai/docs/agents/)
- [Martin Fowler - Understanding SDD: Kiro, spec-kit, and Tessl](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)
- [Augment Code - Meet Augment Agent](https://www.augmentcode.com/blog/meet-augment-agent)
- [Addy Osmani - How to Write a Good Spec for AI Agents](https://addyosmani.com/blog/good-spec/)
- [Addy Osmani - My LLM Coding Workflow Going Into 2026](https://addyosmani.com/blog/ai-coding-workflow/)
- [Anthropic 2026 Agentic Coding Trends Report](https://resources.anthropic.com/2026-agentic-coding-trends-report)
- [Coding Agents in Feb 2026](https://calv.info/agents-feb-2026)
- [Spec-Driven Development - Thoughtworks](https://www.thoughtworks.com/en-us/insights/blog/agile-engineering-practices/spec-driven-development-unpacking-2025-new-engineering-practices)
- [Planning Mode in AI Coding Assistants - Mervin Praison](https://mer.vin/2025/12/planning-mode-in-ai-coding-assistants/)
