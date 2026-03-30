# Research-Driven Design Skill 设计文档

> 日期：2026-03-29
> 状态：设计完成，已实施
> 前置依赖：无

## 1. 问题定义

当前主流 coding agent 的 plan mode（Claude Code、Cursor、Aider、Devin、Windsurf 等共 16 个工具）全部基于"代码库当前状态"生成计划，缺少外部调研环节。用户已有一套成熟的手动工作流（调研→讨论→设计文档→讨论→实施），但全程依赖手动驱动，存在调研方向靠直觉、范围无保障、结论散落在聊天记录中等痛点。目标是将这套 know-why 优先的工作流编码为一个 Claude Code skill，使其在保留人类决策权的同时自动化调研执行和讨论沉淀。

**成功标准**：新 skill 能在实际使用中替代纯手动交互，产出质量不低于现有手动工作流的设计文档。

## 2. 调研发现

### 2.1 行业 Plan Mode 全景（16 个工具）

调研覆盖 Claude Code、Superpowers、GitHub Copilot Workspace、VS Planning、Cursor、Aider、Devin、Windsurf、OpenAI Codex CLI、Bolt.new、Lovable、v0、Roo Code、OpenCode、Kiro/Spec Kit/Tessl、Augment Code Intent。

**核心发现**：
- 14/16 工具在规划阶段**完全不支持外部知识检索**
- 仅 OpenAI Codex CLI 内置 web search；GitHub Spec Kit 有 research 步骤但限于代码库
- 行业趋势是"规划与执行分离"（Aider 双模型、Devin 专用 Planner、Windsurf 双层推理）
- VS Planning 报告 plan mode 使 SWE-bench 成功率提升 ~15%
- Martin Fowler 团队发现 SDD 工具存在"对简单问题过度膨胀"问题

**来源**：完整调研见 `docs/research/2026-03-29-coding-agent-plan-mode-survey.md`

### 2.2 Plan Mode 的关键批评

- METR 研究：经验开发者用 AI 反而慢 19%（验证/纠正开销）
- 66% 开发者认为"几乎对但不完全对"是最大挫折
- "指令诅咒"——spec 越详细，模型遵守率越低
- ETH Zurich 研究发现 AGENTS.md 可能反而阻碍 agent

### 2.3 Superpowers 框架分析

brainstorming + writing-plans 两个 skill 的组合代表了当前最结构化的 plan 替代方案。brainstorming 做苏格拉底式需求探索，writing-plans 做极细粒度实施路线图（每步 2-5 分钟）。但 brainstorming 仍然只在代码库上下文 + 用户对话中探索，无外部调研能力。

### 2.4 用户现有工作流分析

从 `docs/plans/` 和 `docs/research/` 的实际工件中提取的模式：

- **DR Quality 优化案例**：Mar 24-27 调研（竞品分析 + 7 技术评估 + 8 产品 + 6 论文）→ Mar 26-28 设计（P0-P4 规格 + 5 阶段计划）→ 实施（每阶段带改动量估算）
- 设计文档有三种类型：Master Plans、Feature Designs、Technology Selections
- 调研报告结构统一：日期 + 目的 + 执行摘要 + 发现 + 建议 + 信源
- 证据驱动：每个提案都引用论文或竞品数据（如 "LongEval 显示 plan-based 比 direct-gen 高 37%"）

## 3. 设计讨论过程

> 本节保留从问题发现到方案收敛的完整讨论过程。

### 3.1 Know-why vs Know-how：核心洞察

用户提出核心判断：**"比起 know-how，know-why 重要得多。"**

所有 plan mode 都在优化 know-how（任务怎么拆、文件怎么改、测试怎么写），但没有一个在问 know-why（为什么这么做、为什么选这个方案、为什么这个架构在这个领域是对的）。Plan mode 回答的是"怎么改代码"，而用户的工作流先回答"应该做什么、为什么这么做"。

这个洞察成为新 skill 的设计基石：**research-driven design 的核心价值是确保 know-why 在 know-how 之前到位。**

### 3.2 Skill 边界：只做 Know-Why 阶段

**选项**：
- A) 全流程 skill（调研→设计→实施，替代 brainstorming + writing-plans）
- B) 只覆盖 Research → Design 阶段，输出设计文档

**结论**：选 B。理由：用户的 CLAUDE.md 已有成熟的实施规范（原子提交、Zod 验证、abort 穿透），实施阶段的 know-how 已经解决。新 skill 专注做深 know-why 阶段，实施交给现有机制。

### 3.3 调研自主权模型

**选项**：
- A) 协作调研（每个维度的发现都回来讨论）
- B) 自主调研 + 汇报（批量执行后交简报）
- C) 混合（一起定框架 → 批量执行 → 带结果讨论）

**结论**：选 C。用户确认：**"先有个初步结果讨论更有效率。"** 空对空讨论效率低，带着调研结果讨论能更快聚焦到关键决策点。与用户"离开电脑想点子，回来讨论"的风格一致。

### 3.4 吸收 Crystallize Skill

用户主动提出将现有 `crystallize` skill 吸收进新 skill。Crystallize 的核心方法论（Part A 讨论过程 + Part B 设计内容、归因洞察、增量 append）成为新 skill CRYSTALLIZE 阶段的基础。调整点：新增 §1 问题定义（来自 FRAME）和 §2 调研发现（来自 RESEARCH），原 Part A 后移至 §3，读者先看证据再看讨论更自然。

### 3.5 规模适配：预调研自动判深度

**问题**：三种规模（技术选型/功能设计/系统重构）走同一套流程是否太重？

**选项**：
- 内置三档（轻量/标准/深度），skill 根据规则选择
- 始终同一路径，深度由用户口头控制

**结论**：用户提出第三条路——**加前置预调研，由 agent 自动判断深度并直接执行，用户不满意可打回重来。** 这避免了预定义分级的僵硬性，同时减少了一次确认交互。

### 3.6 状态机 vs 线性管线

**选项**：
- A) 线性管线 + 可回溯（固定流程，打回到上一步）
- B) 状态机 + 自然对话（DISCUSS ↔ RESEARCH 自由跳转）

**结论**：选 B。用户的实际工作流不是线性的——DR quality 案例中，调研和设计之间来回了多次（3/24 调研→3/26 设计→发现 todo 需深入调研→3/27 专项调研→3/28 更新设计）。线性管线会与用户的自然节奏冲突。

### 3.7 讨论阶段的防发散机制

设计了决策追踪表（内部维护，不展示给用户）+ 3 轮收敛规则 + 洞察捕获规则。防发散不是限制讨论自由度，而是确保每个决策点都有明确结论，避免讨论着讨论着跑偏了没人拉回来。

## 4. 设计方案

### 4.1 Skill 身份

- **名称**：`research-driven-design`
- **安装位置**：`~/.claude/skills/research-driven-design/SKILL.md`
- **替代**：crystallize（标记 DEPRECATED，触发词重定向）
- **不替代**：brainstorming（纯需求探索）、writing-plans（实施计划）

### 4.2 状态机架构

四个状态，自然语言驱动转换，支持直接进入中间阶段：

```
FRAME ──→ RESEARCH ──→ DISCUSS ──→ CRYSTALLIZE
            ↑    ↑        │  │
            │    └────────┘  │
            │   补充调研      │
            └────────────────┘
                 打回重做
```

| 状态 | 模式 | 输出 |
|------|------|------|
| FRAME | 交互（最多 3 问） | 问题定义 + 调研框架 |
| RESEARCH | 自主（并行 subagent） | 结构化调研简报 |
| DISCUSS | 交互（证据驱动） | 决策共识 |
| CRYSTALLIZE | 半自主 | 设计文档 |

### 4.3 关键设计决策

1. **无硬性 gate**：状态转换由对话驱动，不强制顺序
2. **深度自判断**：RESEARCH 阶段 agent 快速扫描后自动决定轻量/标准/深度，不询问用户
3. **DISCUSS ↔ RESEARCH 自由跳转**：讨论中随时可补充调研
4. **决策追踪表**：agent 内部维护，用于 CRYSTALLIZE 时回溯
5. **增量 append**：多 session 讨论同一主题时追加而非新建
6. **早退保护**：中途退出时提议先沉淀当前进度

### 4.4 文档输出格式

§1 问题定义 → §2 调研发现 → §3 设计讨论过程（含推理链和归因）→ §4 设计方案 → §5 实施路线图 → §6 开放问题 → §7 信息来源

## 5. 实施路线图

| 阶段 | 内容 | 状态 |
|------|------|------|
| Skill 创建 | 编写 SKILL.md，安装到 `~/.claude/skills/` | ✅ 已完成 |
| Crystallize 迁移 | 标记 DEPRECATED，重定向到新 skill | ✅ 已完成 |
| 实战验证 | 用新 skill 沉淀本次讨论（eat-your-own-dog-food） | ✅ 本文档 |
| 迭代优化 | 在后续真实任务中使用，根据实际效果调整 | 待进行 |

## 6. 开放问题

1. **brainstorming 冲突**：superpowers:brainstorming 声明"MUST use before any creative work"，可能与 research-driven-design 在触发时冲突。需要实际使用中观察优先级行为，可能需要在 brainstorming 中加排除规则。
2. **调研 token 成本**：并行 subagent 做多维度调研的 token 消耗可能较高。需要在实际使用中评估"预调研"的 token 效率，考虑是否需要更精细的预算控制。
3. **跨 session 状态**：当前设计假设一个 session 内完成全流程。如果用户分多天讨论同一主题，状态机状态会丢失。增量 append 部分缓解了这个问题，但 DISCUSS 阶段的决策追踪表无法跨 session 保持。
4. **深度判断准确性**：agent 基于 1-2 次搜索判断调研深度，可能判断不准。需要实际使用数据验证，考虑是否需要更多信号（如用户历史偏好、问题领域标签）。

## 7. 信息来源

**调研报告：**
- [编码智能体 Plan Mode 全面调研](../research/2026-03-29-coding-agent-plan-mode-survey.md) — 16 个工具的详细分析

**论文/研究：**
- METR (2025) — 经验开发者使用 AI 工具后任务完成时间增加 19%
- ETH Zurich (2026-03) — AGENTS.md 对 AI 编码 agent 的影响研究
- LongEval — plan-based 长文本生成 vs direct-gen 质量对比（82 vs 60）
- Stack Overflow 2025 Developer Survey — 66% 开发者认为 AI 代码"几乎对但不完全对"

**产品/工具：**
- [Superpowers 5.0](https://github.com/obra/superpowers) — brainstorming + writing-plans 技能框架
- [Armin Ronacher: What Actually Is Claude Code's Plan Mode?](https://lucumr.pocoo.org/2025/12/17/what-is-plan-mode/)
- [Martin Fowler: Understanding SDD](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html) — Kiro/Spec Kit/Tessl 实测分析
- [Addy Osmani: How to Write a Good Spec](https://addyosmani.com/blog/good-spec/)

**用户领域知识：**
- 用户提出 "know-why vs know-how" 框架，成为 skill 设计基石
- 用户基于自身手动工作流（调研→讨论→设计文档→实施）提供了完整的 workflow 参考
- 用户主动建议吸收 crystallize skill，简化工具链
- 用户提出"预调研自动判深度"方案，解决规模适配问题
