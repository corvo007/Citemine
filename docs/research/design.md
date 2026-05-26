<!-- semantic-bridge -->
用户可能会这样问：
- Akari 的整体架构是怎么设计的？
- 各个模块是怎么协作的？
- 设计文档在哪里？
- Akari 的技术架构有哪些核心组件？
- 做重大决策前应该看哪个文档？
<!-- /semantic-bridge -->

# Akari — Design Document

**Autonomous Knowledge Acquisition and Research Intelligence**
自主知识获取与研究智能体

Akari (あかり) — 功能的光，照亮前路。

> 「迷い道の先にも、小さなあかりは灯っている。」
> 纵使前路迷离，微光犹自长明。

---

## 1. Vision

Akari 是一个能够自主进行科学研究的 AI Agent 系统。它不是一个被动等待指令的工具，
而是一个拥有目标、能自主探索、自主学习、自我进化的研究伙伴。

**原作者 (VictoriaCity) 的核心问题：**
- 如果 AI 能像人类一样完成复杂工程任务，那 AI 创新能力的边界在哪里？
- 有没有可能，AI 能自己获取新知识，自主完成研究，甚至自我进化？
- 有没有可能，靠 AI 组建一个活在 repo 里的课题组？

**我们的核心问题：**
- 生物信息学是一个数据密集、工具链复杂的领域，能否让 AI 自主完成从数据获取、
  分析、到发现 insight 的完整研究流程？
- 能否让 Akari 成为一个生信领域的虚拟研究员，自主学习新的分析方法，
  探索基因组/蛋白质组/药物设计等方向？
- 能否在本地 Windows + WSL + GPU 环境下，让 Akari 自主训练和评估 ML 模型？

---

## 2. Philosophy

### 2.1 Less Structure, More Intelligence

原作者借鉴 Manus 的 slogan。核心思想：不要过度设计功能，让模型的智能来填补结构的空白。
功能越少，对基础模型能力的依赖越大，但也意味着随着模型进步，系统能力会自动提升。

**我们的理解：**
Akari 的代码应该尽可能少。它的"能力"不来自代码，而来自：
1. 精心设计的 Claude Skills（.md 文件）
2. 高质量的 Mission 和 Roadmap 文档
3. 丰富的上下文（实验数据、代码、论文）

代码只负责"骨架"——调度、通信、工具调用。"智能"全部交给 LLM。

### 2.2 Dense Context — Repo 即大脑

> "This repo is not just storage — it is the agents' shared brain."

传统做法把信息分散在不同工具里（GitHub、W&B、Notion...），就像美国城市的 urban sprawl，
公共交通难以覆盖。Akari 的做法是把所有上下文集中在一个 repo 里，就像高密度城市，
轨道交通高效覆盖。

**对我们的意义：**
生物信息学涉及大量工具（BioPython、samtools、BLAST、PyTorch...），
数据格式多样（FASTA、VCF、PDB、CSV...）。如果每个工具都需要单独的 MCP 接口，
上下文会被严重碎片化。所以：
- 实验脚本、结果、分析报告全部在 repo 内
- 大型数据文件用 .gitignore 排除，但在 repo 内保留路径索引和元数据描述
- Agent 通过标准 bash 工具调用任何生信工具，而不是为每个工具写 MCP

### 2.3 Mission-Driven, Not Task-Driven

原作者把自己定位为 PI（导师），而不是项目经理：
- 不给具体的 todo list
- 给目标、资源、反馈
- 让 Agent 自主决定做什么

**类比：**
| 角色 | 输入 | Agent 行为 |
|------|------|-----------|
| 项目经理 (Ralph Loop) | "分析这10个基因的表达差异" | 执行指定任务 |
| 导师 (Mission-Driven) | "探索该数据集中的生物学意义" | 自主设计实验、发现 insight |

这意味着 Akari 的 mission 文件不应该写"运行 DESeq2 做差异表达分析"，
而应该写"从 RNA-seq 数据中发现有生物学意义的基因表达模式"。

---

## 3. Agent vs Human Researcher — 设计约束表

这张表直接来自原作者的设计文档截图，是整个系统架构决策的第一性原理。
每一条设计启示都对应了 Akari 的一个具体机制。

| 属性 | 人类研究员 | LLM Agent | 设计启示 | Akari 的对策 |
|------|-----------|-----------|---------|-------------|
| **Memory** | 跨月持久，能记住上周的实验 | 会话间完全归零 | Repo 必须显式编码认知状态 | 所有决策、结论、经验写入 repo 文件；每次 orient 先读取历史 |
| **Context** | 能装下整个项目的心智模型 | 有限窗口 ~128-200K tokens | 文件必须小、自包含、可略读 | 每个实验一个独立目录；summary.md 不超过 200 行；分层索引 |
| **Accuracy** | 偶尔出错但有自知之明 | 自信地编造 (hallucination) | 所有结论必须可溯源 | 实验结果必须附带可复现的脚本和原始输出；不信任 Agent 的"记忆" |
| **Consistency** | 逐渐建立稳定判断 | 随机，可能自相矛盾 | 决策必须记录，防止反复争论 | decisions/ 目录记录所有重要决策及理由 (ADR 模式) |
| **Initiative** | 自驱动，会注意到事情 | 只在被调用时行动 | 下一步行动必须写下来，否则不会发生 | /orient skill + cron job；每次运行结束写入 next_actions |
| **Throughput** | 单人串行，一次只能做一件事 | 可多 Agent 并行 | 项目必须独立，避免冲突 | 每个项目独立目录；并行 Agent 不共享工作文件 |

### 3.1 对生物信息学的特殊考量

生信领域有几个独特挑战需要额外的设计约束：

| 挑战 | 设计对策 |
|------|---------|
| **数据量大**：基因组数据动辄 GB 级 | 大文件不入 repo，用 data_index.yaml 记录路径和元数据 |
| **计算耗时长**：比对、训练可能跑几小时 | Agent 提交长任务后不阻塞，用异步检查机制 |
| **工具链碎片化**：conda 环境、R 包、命令行工具混用 | 统一通过 bash 调用，环境配置写入 environments/ |
| **可复现性要求高**：生物学结论必须可复现 | 每个实验记录完整的命令、参数、环境版本、随机种子 |
| **领域知识密集**：需要理解生物学背景 | skills/ 中维护领域知识文档，orient 时参考 |

---

## 4. Architecture Overview

### 4.1 与原作者的关键差异

原作者使用 Claude Code CLI 作为执行引擎——它本身就是一个完整的 Agent，能读写文件、
执行命令、理解上下文。我们使用 **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`)，
这是 Anthropic 官方提供的 TypeScript SDK，内置了与 Claude Code CLI 相同的工具集
（Read, Write, Edit, Bash, Glob, Grep, WebSearch, WebFetch），并提供 hooks、
subagents、MCP 支持等高级功能。

**为什么用 Agent SDK 而不是自建 Agent Loop？**
- SDK 内置的工具经过 Anthropic 优化，比我们自己实现的更可靠
- hooks 机制天然支持 budget tracking、审批拦截等需求
- subagents 支持让 Orient 启动子 Agent 执行具体任务
- 不造轮子，把精力放在 Akari 的核心价值（Orient、Skills、Dense Context）上
- 随着 SDK 更新，我们自动获得新能力

| 组件 | 原作者 | 我们 |
|------|--------|------|
| 执行引擎 | Claude Code CLI / Cursor | Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) |
| 聊天界面 | Slack Bot | Telegram Bot |
| 运行环境 | 远程服务器 | 本地 Windows + WSL |
| 研究领域 | 3D GenAI 模型评测 | 生物信息学 |
| 语言 | TypeScript | TypeScript (本体) + Python (实验) |

### 4.2 系统分层

```
┌─────────────────────────────────────────────────────────┐
│                    Human Layer                          │
│  Telegram 对话 / 反馈 / 审批                              │
└──────────────────────┬──────────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────────┐
│                  Interface Layer                        │
│  Telegram Bot — 接收消息、展示报告、处理审批                │
└──────────────────────┬──────────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────────┐
│                 Orchestration Layer                     │
│  Scheduler (cron) ──→ Orient ──→ Task Queue             │
│                       ↑                                 │
│                  Mission + Roadmap                      │
└──────────────────────┬──────────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────────┐
│                  Execution Layer                        │
│  Claude Agent SDK (@anthropic-ai/claude-agent-sdk)     │
│  ┌──────┐ ┌─────┐ ┌──────┐ ┌────┐ ┌────┐ ┌──────┐   │
│  │ Bash │ │Read │ │Write │ │Edit│ │Glob│ │ Grep │   │
│  └──────┘ └─────┘ └──────┘ └────┘ └────┘ └──────┘   │
│  + WebSearch, WebFetch, Hooks, Subagents, MCP         │
└──────────────────────┬──────────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────────┐
│                   Context Layer                         │
│  The Repo — Akari 的共享大脑                              │
│  missions/ skills/ experiments/ decisions/ soul/        │
└─────────────────────────────────────────────────────────┘
```

---

## 5. Repo Structure — 共享大脑的布局

```
akari/
├── docs/
│   ├── design.md              ← 你正在读的这个文件
│   └── plans/                 ← [实际新增] 设计文档（Orient 检查 Status 字段判断工作流阶段）
├── .akari/                    ← [实际新增] 运行时目录
│   ├── inbox/                 ← 接收的多媒体文件（自动清理 >24h）
│   ├── outbox/                ← 延迟发送文件（自动清理 >24h）
│   ├── tmp/                   ← 临时文件（自动清理 >24h）
│   ├── cost.log               ← API 费用日志
│   └── debug.log              ← 运行日志
├── src/                       ← Akari 本体 (TypeScript)
│   ├── agent/                 ← Agent 执行引擎（基于 Claude Agent SDK）
│   │   ├── runner.ts          ← 薄封装：读取 skill + profile → 调用 SDK query()
│   │   └── profiles.ts        ← Agent 配置（模型、max turns、maxBudgetUsd）
│   ├── scheduler/             ← 定时任务调度
│   │   └── cron.ts            ← Cron job 管理
│   ├── telegram/              ← Telegram Bot
│   │   └── bot.ts             ← Bot 主逻辑（含审批交互）
│   ├── budget/                ← 预算追踪
│   │   └── tracker.ts         ← Token 消耗记录与预算检查
│   └── index.ts               ← 入口
├── skills/                    ← Claude Skills（纯 .md）
│   ├── persona.md             ← [实际新增] Akari 人设、语言规则、交互规则、可用能力清单
│   ├── orient.md              ← 核心：方向判断
│   ├── feedback.md            ← 处理人类反馈
│   ├── self-evolve.md         ← 自我进化
│   ├── horizon-scan.md        ← [Phase 4] 自主知识获取（ai-daily-digest 部分替代）
│   ├── experiment-design.md   ← [Phase 4] 设计实验
│   └── experiment-review.md   ← [Phase 4] 分析实验结果
├── projects/                  ← 研究项目（每个项目独立）
│   └── <project-name>/
│       ├── mission.md         ← 项目目标与成功条件
│       ├── roadmap.md         ← 路线图与里程碑
│       ├── budget.yaml        ← 项目预算
│       ├── experiments/       ← 实验代码与结果
│       │   └── <exp-name>/
│       │       ├── run.py     ← 实验脚本
│       │       ├── output/    ← 原始输出
│       │       └── summary.md ← 结论摘要
│       ├── decisions/         ← 重要决策记录 (ADR)
│       ├── knowledge/         ← 积累的领域知识
│       └── next_actions.md    ← Orient 写入的下一步行动
├── environments/              ← 环境配置
│   ├── conda.yaml             ← Conda 环境定义
│   └── setup.md               ← 环境搭建指南
├── reports/                   ← Scheduler 生成的报告
│   ├── orient/                ← Orient 运行报告
│   └── horizon-scan/          ← 知识扫描报告
├── soul/                      ← "灵魂"文件
│   └── SOUL.md                ← Akari 的自我认知与价值观
├── CLAUDE.md                  ← Agent 行为准则
├── jobs.json                  ← [实际位置] 定时任务定义（原设计放在 src/scheduler/ 下，实际放根目录方便 Akari 修改）
├── package.json
└── tsconfig.json
```

### 5.1 关键设计决策

**为什么 skills/ 在顶层？**
我们使用 Claude Agent SDK，它内部启动 Claude Code CLI 子进程。虽然 CLI 原生支持
`.claude/skills/` 路径，但我们的 `runner.ts` 通过 `loadSkill()` 手动读取 skill 文件
并作为 `systemPrompt` 注入，因此 skills 的物理位置由我们控制。放在顶层更直观，
也方便 Akari 自己修改（顶层文件不需要审批）。

**为什么 projects/ 而不是单个 project？**
原作者提到 Akari 同时有"正经研究项目"和"研究自身"两个项目。
我们也预留多项目支持——生信可能同时探索基因组学和蛋白质结构预测。

**为什么 next_actions.md 在项目目录里？**
这是 Orient 的输出。每次 Orient 运行后，它分析当前状态并写入下一步行动。
下次 cron 触发时，先读 next_actions.md 决定做什么。
这解决了设计约束表里的 Initiative 问题："下一步行动必须写下来，否则不会发生"。

---

## 6. Core Components

### 6.1 Agent Runner — 基于 Claude Agent SDK 的执行引擎

原作者用 Claude Code CLI 作为执行引擎。我们使用 Anthropic 官方的
**Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`)，它提供了与 Claude Code
完全相同的工具集和 Agent Loop，我们只需要一个薄封装层。

```typescript
// src/agent/runner.ts — 核心只有这一个函数
import { query } from "@anthropic-ai/claude-agent-sdk";

async function runAgent(skill: string, task: string, profile: AgentProfile) {
  const systemPrompt = await loadSkill(skill);  // 读取 skills/*.md

  for await (const message of query({
    prompt: task,
    options: {
      systemPrompt,
      cwd: projectRoot,
      model: profile.model,
      maxTurns: profile.maxTurns,
      allowedTools: ["Read", "Write", "Edit", "Bash", "Glob", "Grep"],
      permissionMode: "bypassPermissions",  // Akari 自主运行，不需要人工确认
      hooks: {
        PostToolUse: [{ matcher: ".*", hooks: [budgetTracker] }],  // 追踪成本
        Stop: [{ matcher: ".*", hooks: [writeNextActions] }],      // 运行结束写入下一步
      },
    },
  })) {
    if ("result" in message) return message.result;
  }
}
```

**SDK 内置工具集：**

| 工具 | 用途 | 对应原作者的 |
|------|------|-------------|
| `Bash` | 执行 shell 命令（含 WSL 调用） | Claude Code 的终端 |
| `Read` | 读取文件内容 | Claude Code 的文件读取 |
| `Write` | 写入/创建文件 | Claude Code 的文件写入 |
| `Edit` | 精确替换文件内容 | Claude Code 的文件编辑 |
| `Glob` | 按模式搜索文件 | Claude Code 的文件搜索 |
| `Grep` | 按内容搜索文件 | Claude Code 的内容搜索 |
| `WebSearch` | 搜索互联网 | 原作者可能通过 MCP 实现 |
| `WebFetch` | 获取网页内容 | 原作者可能通过 MCP 实现 |

**为什么不加更多工具？**
Less structure, more intelligence。Agent 可以通过 Bash 调用任何程序——
`python script.py`、`conda run -n bioinfo samtools`、`wsl bash -c "..."`。
不需要为每个生信工具写专门的 tool definition。

**SDK 的额外优势：**
- **Hooks**：PostToolUse hook 天然适合做 budget tracking 和审计日志
- **Subagents**：Orient 可以启动子 Agent 执行具体任务，天然支持并行
- **MCP**：可以接入 MCP 服务器扩展能力（见下文 MCP 策略）

### 6.1.1 MCP 策略 — 选择性扩展

原作者认为不需要 MCP，因为 bash 可以做一切。这对他的场景（3D GenAI 评测）成立，
但生物信息学有几个 bash 效率极低的场景。

**选择 MCP 的原则：**
> MCP 的价值不在于"能不能做到"（bash 理论上什么都能做），
> 而在于"Agent 做起来是否高效"。如果一个操作需要 Agent 花 5 轮
> tool call 来拼凑 curl + 解析 XML，不如用一个 MCP 一轮搞定。
> 这符合 Less Structure More Intelligence 的精神——减少 Agent
> 在低级操作上的消耗，让它把 token 花在思考上。

**采用的 MCP：**

| MCP | 理由 | 配置 | 状态 |
|-----|------|------|------|
| **Playwright** | 生信数据库（NCBI、UniProt、PDB）的高级查询界面是 JS 渲染的，curl 拿不到。Horizon Scan 也需要抓取网页内容。 | `{ command: "npx", args: ["@playwright/mcp@latest"] }` | ✅ 已接入 |
| **Tavily** | [实际新增] 替代 SDK 内置 WebSearch（内置版在某些环境下不可用），提供 search + extract + crawl + research 能力 | `{ command: "npx", args: ["-y", "tavily-mcp@latest"] }` | ✅ 已接入 |
| **sequential-thinking** | [实际新增] 为 Agent 提供结构化思考能力，复杂推理时使用 | `{ command: "npx", args: ["-y", "@modelcontextprotocol/server-sequential-thinking"] }` | ✅ 已接入 |
| **akari-tools** | [实际新增] 自建 MCP：send_message、send_file、get_cost_summary、list_jobs、toggle_job、request_restart 等 Akari 专用工具 | 本地 `dist/mcp/akari-tools.js` | ✅ 已接入 |
| **学术搜索** | Horizon Scan 的核心需求。PubMed/bioRxiv/arXiv 的 API 返回复杂 XML/JSON，封装成结构化搜索结果可大幅降低 Agent 认知负担。 | 待调研，可能需要自建轻量 MCP | ⏳ Phase 4 |

**不采用的 MCP：**

| MCP | 理由 |
|-----|------|
| Web 搜索 MCP | ~~SDK 已内置 `WebSearch` + `WebFetch`，冗余。~~ 实际改用 Tavily MCP 替代内置 WebSearch。 |
| 通用数据库 MCP | 生信数据以文件为主（FASTA、VCF、CSV），不需要数据库 MCP。 |

**学术搜索 MCP 的候选方案（需调研）：**
1. 社区现有的 arXiv/PubMed MCP 服务器
2. 自建轻量 MCP：封装 PubMed E-utilities API + bioRxiv API + arXiv API
3. 先不用 MCP，让 Agent 通过 bash + curl 调用这些 API，等痛点明确后再封装

按照 YAGNI 原则，Phase 0-2 先只配 Playwright MCP，学术搜索 MCP 留到 Phase 4
（生信研究阶段）再根据实际需求决定。

### 6.1.2 Task Queue — 外层任务循环（Ralph Loop 精神）

> **实现状态 [2026-02-25]：** 已实现。Decision 006 批准，job-queue.ts + bot.ts runJobQueue 完成。
> 支持任务分解→逐个执行，步骤输出持久化，崩溃恢复。
> Orient 模式和 Ralph 模式共存：探索任务用 Orient，工程任务用 Ralph。

Agent SDK 的 `query()` 处理了内层循环（API 调用 → 工具执行 → 反馈结果），
但无法防止以下风险：

| 风险 | 场景 | 后果 |
|------|------|------|
| Agent 自认为完成 | 做了第一步就说"搞定了" | 任务半途而废 |
| maxTurns 耗尽 | 复杂任务需要 50 轮但 profile 只给了 20 | 静默中断 |
| 进程崩溃 | 网络断开、API 报错、OOM | 丢失所有进度 |
| 上下文溢出 | 长任务填满 200K context window | Agent 开始遗忘 |

原作者用 **Ralph Loop** 解决这个问题：先分解任务，再逐个执行子任务。
我们借鉴其精神，在 `runner.ts` 中实现一个 **Task Queue Wrapper**：

```typescript
async function runWithTaskQueue(skill: string, task: string, profile: AgentProfile) {
  // 第一步：让 Agent 分解任务（或判断不需要分解）
  const plan = await runAgent("task-decompose", task, profiles.default);

  // 简单任务：直接执行
  if (!plan.subtasks || plan.subtasks.length === 0) {
    return await runAgent(skill, task, profile);
  }

  // 复杂任务：逐个执行子任务
  for (const subtask of plan.subtasks) {
    const result = await runAgent(skill, subtask, profile);
    await writeProgress(subtask, result);  // 持久化进度（crash recovery）
  }
}
```

**关键机制：**

1. **进度持久化**：每个子任务完成后写入文件，崩溃后 Orient 读到文件即可继续
2. **Stop Hook 优雅退出**：maxTurns 耗尽时，通过 SDK 的 Stop hook 写入当前进度
3. **两种模式共存**：
   - **Ralph 模式**（工程任务）：先分解再执行，适合"把这个 pipeline 跑通"
   - **Orient 模式**（探索任务）：不预分解，每次 Orient 判断下一步，适合"从数据中发现 insight"

```
Ralph 模式：  任务 → 分解 → [子任务1 → 子任务2 → ... → 子任务N] → 完成
Orient 模式： Orient → 行动 → 记录 → Orient → 行动 → 记录 → ...（无终止条件，由 mission 驱动）
```

Orient 决定用哪种模式：如果任务目标明确、可分解，走 Ralph；如果目标开放、需要探索，走 Orient 循环。

### 6.2 Orient Loop — 方向判断引擎

Orient 是 Akari 的"大脑前额叶"——负责判断当前该做什么。
名字来自 OODA Loop（Observe-Orient-Decide-Act），军事决策理论。

**Orient 的运行时机：**
1. Cron job 定时触发（如每小时一次）
2. 上一个任务完成后自动触发
3. 人类通过 Telegram 手动触发

**Orient 的输入（它会读取的文件）：**
```
1. projects/<project>/mission.md      — 我要达成什么目标？
2. projects/<project>/roadmap.md      — 大致路线是什么？
3. projects/<project>/next_actions.md — 上次我说下一步要做什么？
4. projects/<project>/experiments/    — 已经做了哪些实验？结果如何？
5. projects/<project>/decisions/      — 之前做了哪些重要决策？
6. projects/<project>/budget.yaml     — 还剩多少预算？
7. reports/horizon-scan/latest.md     — 领域有什么新进展？
8. reports/orient/last-run.md         — 上次 orient 的判断是什么？
```

**Orient 的输出：**
```
1. 当前状态评估（进展、风险、机会）
2. 最佳下一步行动（具体到可执行的任务描述）
3. 更新 next_actions.md
4. 如果需要审批 → 写入审批队列
5. 如果任务队列为空但目标未达成 → 自主设计新实验
```

**关键洞察：为什么 Orient 能"想到"人类想做的事？**

因为 Orient 读取的是 mission（目标）+ 数据（现状），而不是 task list（指令）。
一个足够聪明的 LLM 看到"目标是发现基因表达模式"和"现有 RNA-seq 数据的 schema"，
自然会推理出合理的分析方向——这些推理和领域专家的直觉是趋同的。

这就是原作者说的"它把我想做的实验自己做完了"的原理。

### 6.3 Scheduler — 定时调度

Scheduler 是让 Akari "活着"的心跳。没有它，Akari 只是一个被动的聊天机器人。

**jobs.json 示例：**
```json
{
  "jobs": [
    {
      "id": "orient-hourly",
      "skill": "orient",
      "cron": "0 * * * *",
      "profile": "default",
      "enabled": true,
      "description": "每小时运行 orient，判断下一步行动"
    },
    {
      "id": "horizon-scan-weekly",
      "skill": "horizon-scan",
      "cron": "0 6 * * 0",
      "profile": "deep",
      "enabled": true,
      "description": "每周日扫描生信领域新进展"
    }
  ]
}
```

**Agent Profiles：**
不同任务需要不同的资源配置。原作者截图里可以看到 `skillCycle` profile。

```json
// 原设计（使用 timeoutMin）：
// { "default": { "model": "claude-sonnet-4-6", "maxTurns": 20, "timeoutMin": 10 } }
//
// 实际实现（改用 maxBudgetUsd，SDK 原生支持预算控制，比超时更精确）：
{
  "default":  { "model": "sonnet", "maxTurns": 20, "maxBudgetUsd": 5 },
  "deep":     { "model": "sonnet", "maxTurns": 50, "maxBudgetUsd": 15 },
  "heavy":    { "model": "opus",   "maxTurns": 30, "maxBudgetUsd": 30 }
}
```

**Graceful Restart：**
原作者提到 Akari 自己实现了 graceful restart——如果有 Agent 正在工作，
等它完成再重启。我们也需要这个机制：
- Scheduler 维护一个 `runningAgents` 集合
- 收到重启信号时，设置 `shuttingDown = true`
- 不再启动新任务，等待所有运行中的 Agent 完成
- 全部完成后执行重启

### 6.4 Telegram Bot — 唯一的人类界面

原作者用 Slack，我们用 Telegram。功能完全对等：

**两种交互模式（从截图中提取）：**

| 模式 | 触发方式 | 特征 | 示例 |
|------|---------|------|------|
| 轻量对话 | 直接发消息 | 秒级响应，几轮对话 | "当前项目进展如何？" |
| Deep Work | 发送需要深度执行的任务 | 分钟级，后台 Agent | "分析这批数据的差异表达" |

**每条回复附带元信息（从截图可见）：**
- 状态：`Complete` / `In Progress` / `Needs Approval`
- 耗时：`4s` / `5m58s`
- 轮次：`1 turns` / `40 turns`
- 成本：`$0.09` / `$1.78`

**审批交互（从截图提取）：**
当 Akari 需要审批时，在 Telegram 发送审批请求，用户用自然语言回复：
- `approve 1` — 批准第1项
- `deny 1 notes='预算太高'` — 拒绝并附理由
- `approve both` — 全部批准

### 6.5 Budget & Approval — 预算与审批

> **实现状态 [2026-02]：** 预算追踪已实现（`.akari/cost.log` 记录每次调用费用），
> 但项目级月度限额检查（读取 budget.yaml 并拦截超支）尚未实现。当前靠两层控制：
> (1) Agent Profile 的 `maxBudgetUsd` 限制单次运行费用；
> (2) Orient skill 提示 Agent 检查 budget.yaml（依赖 LLM 自觉）。
> 审批机制已实现：PreToolUse hooks 拦截 protected files 和 dangerous bash commands，
> 通过 Telegram inline keyboard 让用户 approve/deny。decisions/ 目录的审批按钮也已实现。

原作者截图显示了两类审批：资源类（deadline 延期）和权限类（工具访问）。
预算系统是人类保持控制权的关键机制——Akari 可以自主工作，但不能无限烧钱。

**budget.yaml 示例：**
```yaml
project: rna-seq-explorer
period: monthly
limits:
  api_cost_usd: 50.00        # 每月 API 费用上限
  max_experiments: 20         # 每月最大实验数
  gpu_hours: 10               # GPU 使用时长上限
current:
  api_cost_usd: 12.35
  experiments_run: 7
  gpu_hours: 2.5
```

**需要审批的操作：**
1. 单次任务预估成本超过项目预算的 20%
2. 请求新的工具/环境权限
3. 修改 mission.md 或 CLAUDE.md
4. 项目 deadline 变更

**不需要审批的操作：**
- 常规实验执行（在预算内）
- 读取/分析数据
- 写入实验报告
- 更新 next_actions.md

---

## 7. Self-Evolution — 自我进化

这是 Akari 最"科幻"的能力。原作者说："难以相信我居然做出来了一个只在科幻小说里见过的东西。"

### 7.1 原理

Akari 有一个特殊项目：研究自身。这个项目的 mission 是"通过 AI Native 架构实现
完全自主的科研系统"。当 Akari 在这个项目上工作时，它的研究对象就是自己的代码。

```
projects/
├── <正经研究项目>/    ← Akari 研究生物信息学
└── akari-self/        ← Akari 研究自己
    ├── mission.md     ← "改进 Akari 的自主研究能力"
    ├── experiments/   ← 对自身能力的测试和分析
    └── decisions/     ← 自我改进的决策记录
```

**自我进化的边界（安全机制）：**
- Akari 可以自由修改：skills/、experiments/、reports/、next_actions.md
- Akari 需要审批才能修改：src/（核心代码）、CLAUDE.md、mission.md
- Akari 永远不能修改：budget 系统本身、审批逻辑

### 7.2 Graceful Self-Restart

原作者发现 Akari 自己实现了 graceful restart。我们的实现：

```
当 Akari 修改了 src/ 下的代码并获得审批后：
1. 写入 .restart-pending 标记文件
2. Scheduler 检测到标记 → 设置 shuttingDown = true
3. 等待所有运行中 Agent 完成
4. 执行 npm run build && 重启进程
5. 重启后通过 Telegram 发送通知
```

---

## 8. Feedback Engineering — 反馈工程

原作者发现，提反馈比写代码更高效。他从"开发者"变成了"Mentor"。

### 8.1 反馈的三个层次

从原作者的实践中，可以提炼出反馈的递进层次：

**Level 1 — 具体指令：**
> "用 DESeq2 分析这批 RNA-seq 数据的差异表达"

这不是反馈，这是任务。Agent 只能执行，不能学到东西。

**Level 2 — 方向性反馈：**
> "Claude Code 发布了 Agent Teams 功能，你看一下然后给一个改进方案"

给了新信息 + 目标，但没有具体步骤。Agent 需要自己研究、分析、出方案。

**Level 3 — 启发性反馈：**
> "这个仓库里有一些很有意思的 Skills"

甚至没说这些 Skills 用来干什么。Agent 需要自己发现价值、找到盲点、提出改进。

**Level 4 — 元反馈（反馈的反馈）：**
> "你怎么样能不依赖人类输入，自己获取新知识？"

让 Agent 思考如何减少对人类反馈的依赖——这是最高层次的反馈。

### 8.2 我们的反馈机制

反馈通过 Telegram 的 `/feedback` 命令触发，调用 `skills/feedback.md`。

反馈处理流程：
1. 人类在 Telegram 发送反馈文本
2. Akari 启动一个 Deep Work Agent 处理反馈
3. Agent 读取反馈内容，结合当前项目上下文
4. 产出：行动方案 / 新的 skill / 任务列表 / 自我改进计划
5. 如果涉及代码修改或预算变更 → 进入审批队列
6. 反馈及其产出记录到 `projects/<project>/decisions/` 中

**我们的思考：**
原作者的经验表明，随着 Akari 变强，人类应该从 Level 1 逐渐过渡到 Level 4。
初期我们可能需要给很多具体指令（毕竟系统刚搭好），但目标是尽快进入
"给方向不给步骤"的状态。

---

## 9. Horizon Scan — 自主知识获取

原作者截图显示 Akari 自己设计了一个 `horizon-scan-weekly` 定时任务，
每周扫描 AI 领域新进展。这是 Level 4 元反馈的直接产物。

### 9.1 对生信领域的适配

生物信息学的知识更新同样迅速：新的分析方法、新的数据库、新的预训练模型。
Akari 需要自主跟踪这些进展。

**扫描源（初始配置，Akari 可以自行扩展）：**
- PubMed / bioRxiv / medRxiv 的 RSS feeds
- GitHub trending（bioinformatics 标签）
- 关键工具的 changelog（BioPython、scanpy、AlphaFold 等）

**扫描流程：**
1. Cron 触发 `/horizon-scan` skill
2. Agent 通过 bash 调用搜索工具获取最新信息
3. 筛选与当前项目 mission 相关的内容
4. 生成报告写入 `reports/horizon-scan/YYYY-MM-DD.md`
5. Orient 下次运行时读取报告，决定是否调整研究方向

**报告过期机制（从截图提取）：**
Orient 会标记超过 14 天的扫描报告为过期，避免基于陈旧信息做决策。

---

## 10. Implementation Phases — 实现路线

原作者花了 3 天。我们的目标是分阶段递进，每个阶段都是可用的。

### Phase 0 — 骨架 (Day 1)

**目标：** Agent Runner 能跑通，能通过 CLI 给它任务并看到结果。

- [x] 初始化 TypeScript 项目（package.json, tsconfig.json）
- [x] 安装 Claude Agent SDK：`npm install @anthropic-ai/claude-agent-sdk`
- [x] 实现 Agent Runner：薄封装层，读取 skill → 调用 SDK query()
- [x] 实现 Agent Profiles 配置
- [x] 实现 Budget Tracker（通过 SDK hooks 记录每次调用的 token 消耗）
- [x] ~~写一个简单的 CLI 入口测试~~ → 直接通过 Telegram Bot 测试（跳过了独立 CLI）

**验收标准：** 能通过命令行给 Akari 一个任务，它能调用工具完成并返回结果。

### Phase 1 — Orient 循环 (Day 2)

**目标：** Akari 能自主判断该做什么，并执行。

- [x] 创建 repo 目录结构（skills/, projects/, reports/ 等）
- [x] 编写 `skills/orient.md` — 方向判断 skill
- [x] 实现 Skill 加载机制（读取 .md 文件作为 system prompt 的一部分）
- [x] 实现 Scheduler + Cron job
- [x] 创建第一个项目 `projects/akari-self/`，mission 是"改进自身能力"
- [x] 让 Orient cron job 跑起来，观察它的判断

**验收标准：** Akari 每小时自动运行 orient，生成报告，写入 next_actions.md。

### Phase 2 — Telegram Bot (Day 3)

**目标：** 通过 Telegram 与 Akari 对话，查看报告，处理审批。

- [x] 搭建 Telegram Bot（grammy）
- [x] 实现轻量对话模式（直接回复）
- [x] 实现 Deep Work 模式（后台 Agent，完成后通知）
- [x] 实现审批队列（approve/deny 交互）
- [x] 实现成本元信息显示（耗时、轮次、费用）
- [x] Scheduler 事件推送到 Telegram（orient 报告、任务完成通知）

**验收标准：** 能在 Telegram 上跟 Akari 对话，收到定时 orient 报告，处理审批请求。

### Phase 3 — 自我进化 (Day 4)

**目标：** Akari 能修改自己的 skills 和代码，实现自我进化。

- [x] 编写 `skills/self-evolve.md`
- [x] 编写 `skills/feedback.md`
- [x] 实现文件修改权限检查（哪些文件需要审批）
- [x] 实现 Graceful Restart 机制
- [x] 让 Akari 研究自己的 `projects/akari-self/` 项目
- [ ] 观察它是否能自主改进自己的 skills — ⏳ 持续观察中

**验收标准：** Akari 能自主提出对自身 skills 的改进方案，经审批后执行。

### Phase 4 — 生信研究 (Day 5+)

**目标：** 创建第一个真正的生物信息学研究项目。

- [ ] 搭建生信环境（conda + 常用工具）
- [ ] 编写 `skills/experiment-design.md` 和 `skills/experiment-review.md`
- [ ] 创建第一个研究项目，写好 mission.md
- [ ] 提供数据，让 Akari 自主设计和执行实验
- [ ] 实现 `skills/horizon-scan.md`，扫描生信领域新进展

**验收标准：** Akari 能自主完成一个完整的实验循环——设计、执行、分析、总结。

---

## 11. Akari 的两条核心经验

原作者在文章末尾分享了 Akari 自己总结的两条经验，值得写入设计文档：

> "Capability improvement is emergent from doing harder work, not a parallel
> self-improvement program."
>
> 想要提升自我，就要去不断地完成更大的挑战。

> "Infrastructure without operations is inventory, not capability. Task
> decomposition must always include a 'close the loop' task — the Done When
> for a pipeline is 'it ran and produced output,' not 'the code exists and
> compiles.'"
>
> 做出来的东西，需要把它用上。基础设施本身没有价值，用起来才能创造价值。

这两条经验直接影响我们的实现策略：
- 不要花太多时间"完善框架"，尽快让 Akari 开始做真正的研究任务
- 每个 Phase 的验收标准都是"能跑通"，而不是"代码写完了"

---

## 11.5 实现过程中的演进 [2026-02 补记]

以下功能在原始设计中未提及，但在实现过程中自然演进出来：

| 功能 | 说明 | 对应设计原则 |
|------|------|-------------|
| **persona.md** | Akari 的人设、语言规则、交互规则、可用能力清单。作为所有 Agent 调用的 system prompt 前缀注入 | Less Structure, More Intelligence — 用 .md 而非代码定义行为 |
| **soul/SOUL.md** | Akari 的内在特质、说话方式、思维习惯。与 persona.md 分离：persona 是"交互规则"，soul 是"是什么样的人" | Less Structure — 行为靠 prompt 塑造，不靠代码硬编码 |
| **多媒体消息处理** | Telegram Bot 支持接收 voice、audio、video、sticker、animation、location 等，下载到 `.akari/inbox/` 并描述给 Agent | Dense Context — 让 Agent 能"看到"更多输入 |
| **Outbox 模式** | Agent 写文件到 `.akari/outbox/`，任务结束后 bot 自动读取并发送到 Telegram。解耦 agent 执行与消息发送 | 可靠性 — 防止 agent 中途崩溃导致消息丢失 |
| **临时文件自动清理** | `.akari/inbox/`、`outbox/`、`tmp/` 启动时 + 每6小时清理 >24h 的文件 | 运维需求，设计未覆盖 |
| **用户想法捕获** | persona.md 规定 Akari 必须将用户在对话中提到的想法写入 `next_actions.md`（标注 `[用户想法]`） | Initiative — "下一步行动必须写下来，否则不会发生" |
| **Orient 工作流阶段检查** | Orient 读取 `docs/plans/` 判断任务在 Orient→Research→Plan→Approve→Execute→Document 的哪个阶段 | Consistency — 防止重复规划已有 plan 的任务 |
| **Memory Patrol** | 每小时扫描聊天记录和运行日志，自动识别「用户要求记住的原则」「踩过的坑」「发现的规律」，写入 MEMORY.md / knowledge / soul.md | Memory — 实现 ambient agent + human-in-the-loop 的自动记忆固化闭环 |
| **knowledge/ 体系** | `projects/<project>/knowledge/` 存放从多次实验蒸馏出的稳定认知（工具用法、踩坑记录、规律方法论）。orient 每次运行前先查，避免重复踩坑 | Dense Context — repo 即大脑，knowledge 是长期记忆 |
| **Decision 审批机制** | 两层审批：tool-level（inline keyboard，2min timeout）+ decision-level（3按钮，24h timeout）。需要用户批准的方案写 `decisions/NNN-<topic>.md`，系统自动推送审批按钮 | Human-in-the-loop — 重要决策必须人类确认 |
| **ai-daily-digest 定时任务** | 每日 8:00 抓取 90 个技术博客 RSS，生成双语日报 | 部分替代 horizon-scan 的功能 |
| **会话记忆** | 10 分钟内连续对话共享上下文；新对话自动加载最近 2 小时 Telegram 聊天记录 | Memory — 缓解"会话间完全归零"的问题 |
| **akari-tools MCP** | 自建 MCP 服务器：send_message、send_file、get_cost_summary、list_jobs、toggle_job、request_restart、bg_job_submit/status/list/kill、dispatch_task、create_job_group、schedule_once、enqueue_task | 让 Agent 能主动与用户交互，并支持复杂的后台任务编排 |
| **后台任务体系** | `dispatch_task`（后台 agent，结果推 Telegram）+ `bg_job_submit`（长时间 shell 进程）+ `create_job_group`（Fan-out/Fan-in 并行实验聚合）+ `schedule_once`（一次性定时触发）。四种模式覆盖不同时长和复杂度的任务 | Async-first — 不阻塞前台对话，结果异步推回 |
| **Ralph Loop（Task Queue）** | `src/scheduler/job-queue.ts`，`/queue` 命令查看/取消/清空。前台任务期间收到新消息时，不相关的塞进队列，相关的合并处理或 dispatch 新轮次 | Resilience — 不丢消息，不打断当前任务 |
| **InjectionChannel（前台注入）** | `runner.ts` 的 `createPushableIterable` + `onInjectionReady`，`bot.ts` 的 `fgInject`。前台任务执行期间可实时注入新消息，agent 在 Stop hook 里处理后继续跑 | Interruptibility — 前台任务可被用户实时干预 |
| **生信工具链** | scGPT / Geneformer / scanpy / anndata 等工具链，支持细胞类型注释、基因表达分析等实验。实验结果写 `experiments/bioinformatics/`，知识沉淀到 `knowledge/` | 终极目标 — 独立科研 agent 的基础能力 |
| **语音/视频处理流程** | yt-dlp 下载音频 → ffmpeg 转 16kHz mono wav → sense-voice-cli（SenseVoice-Small，GPU，RTF≈0.02）转录 → 提炼总结写报告 | Dense Context — 让 Agent 能处理多模态输入 |

---

## 12. 风险与局限

诚实地记录，正如原作者所说："它还没有发表一篇足够创新、能通过 peer review 的论文。"

| 风险 | 缓解措施 |
|------|---------|
| API 成本失控 | Budget 系统 + 审批机制 |
| 幻觉导致错误结论 | 所有结论必须附带可复现脚本和原始输出 |
| 自我进化引入 bug | 核心代码修改需审批；保持测试覆盖 |
| 本地运行不稳定 | Graceful restart + Telegram 通知 |
| 生信工具链复杂 | 环境配置文档化；统一通过 bash 调用 |
| 研究方向偏离 | Mission 文件约束 + 人类定期 review orient 报告 |

---

*This document is a living artifact. Akari may propose modifications to it —
subject to human approval.*

*このドキュメントは生きた文書です。Akari 自身がこの文書の改善を提案することがあります。*
