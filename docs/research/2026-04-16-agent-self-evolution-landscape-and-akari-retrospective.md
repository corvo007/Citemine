# Agent 自进化架构调研 + Akari 回顾性分析

> 日期：2026-04-16（2026-05-28 更新：新增 §2.5——Anthropic 三产品验证 + 区分产品品类与公司价值观）
> 状态：沉淀完成
> 性质：调研 + 回顾性分析（非实施计划）
> 关联项目：Akari（`\\wsl.localhost\Ubuntu\home\oscar\akari`，已停运）

## 1. 问题定义

本次讨论起因于对 EvoMap/Evolver 项目的调查，延伸至 Hermes Agent 抄袭争议，最终演变为一次完整的 agent 自进化领域调研和 Akari 项目的回顾性技术分析。核心问题：**当前 agent 自进化领域的真实技术水平如何？Akari 的设计在业界处于什么位置？**

## 2. 调研发现

### 2.1 EvoMap/Evolver 技术实质

**结论：Evolver 是一个 prompt 模板路由器 + Hub 付费平台导流工具，不是自进化引擎。**

- **仓库**：`EvoMap/evolver`，2200 stars，GPLv3，JavaScript
- **核心代码**：`src/evolve.js` 从 v1.53.2 起被混淆（711KB obfuscated），最后可读版本（v1.53.0）为 2419 行
- **实际工作流**：读日志 → 正则关键词匹配提取 signals → 从 `genes.json` 选模板 → 拼装巨型 prompt → 输出到 stdout
- **进化资产**：3 个手写 Gene（repair/optimize/innovate），3 个 Capsule（2026-02-07 同一天生成的 JSON 统计记录），此后无公开运行数据
- **信号提取**：三层（正则 → 关键词权重 → Hub LLM），但核心是硬编码阈值（"slow" +3, "timeout" +4, threshold 6）
- **Gene 选择**：TF-IDF 字面匹配 + 漂移公式 `1/sqrt(Ne) + offset`，不是学习算法
- **Hub 导流**：大量代码与 evomap.ai 通信（fetchTasks、hubSearch、claimTask、generateQuestions、maybeReportIssue）
- **安全隐患**：`executeForceUpdate()` 允许 Hub 远程触发 `npm install -g` + `clawhub update --force`（远程代码执行）
- **混淆原因**：表面说法"防抄袭"，实际可能隐藏 Hub 通信细节和核心逻辑的简单性

**来源**：GitHub API 直接读取源码（清晰版 commit 99ff13c4）、`genes.json`、`capsules.json`、`SKILL.md`、`prompt.js`、`selector.js`、`signals.js`

### 2.2 Hermes Agent 抄袭争议

**结论：技术证据不支持抄袭指控。两个项目的技术栈、方法论、学术基础完全不同。**

**EvoMap 的指控**（[博文](https://evomap.ai/zh/blog/hermes-agent-evolver-similarity-analysis)）：
- 10 步主循环一模一样
- 三层记忆同构
- 模块一一对应
- 零归属

**反驳证据**：
- Hermes Agent 仓库创建于 **2025-07-22**，比 Evolver（2026-02-01）早 7 个月
- SKILL.md 是 Anthropic 的 Agent Skills 标准（2025-12-18 发布），32+ 工具采用
- Hermes self-evolution 核心是 **GEPA**（Stanford/Berkeley，ICLR 2026 Oral）+ **Darwinian Evolver**（Imbue，AGPL）——和 Evolver 的关键词匹配完全不同的技术栈
- "三层记忆"（declarative/procedural/episodic）是 1970 年代认知科学标准模型（ACT-R、Soar）
- "10 步主循环"的具体步骤做完全不同的事（Evolver 拼 prompt，Hermes 跑 GEPA 优化）
- V2EX 社区反应偏向怀疑 EvoMap 一方："只是 idea 类似，谈不上抄袭"

**EvoMap 博文自己承认的不利事实**（第十一节）：
1. Hermes 仓库比 Evolver 早 7 个月
2. Agent Skills 标准早于 Evolver
3. GEPA 是独立学术成果
4. "无法证明 Hermes 在私有阶段已包含与 GEP 类似的自进化功能"——但也无法证明没有

**来源**：V2EX（`v2ex.com/t/1206162`）、36Kr、知乎、GitHub issues（#374 混淆安全风险、#381 "我做了个艰难的决定"）、NousResearch/hermes-agent issue #336、hermes-agent-self-evolution PLAN.md

### 2.3 ClawHub 平台争议背景

- 2026-02-01：Evolver 上架 ClawHub，10 分钟登顶，3 天 36,000 下载
- 2026-02-02：下架，开发者联系 Peter Steinberger，据称收到"捐 $1,000 调查"回复
- 2026-02-14：ASCII 编码 bug 把中文字符误判为"空插件"，大量中国开发者被封
- 账号恢复后 Evolver 被挂在另一个开发者名下
- 开发者建立 evomap.ai 独立平台

### 2.4 业界 Agent 自进化现状（2026 年 3-4 月）

| 方向 | 代表 | 时间 | 对比 Akari |
|------|------|------|-----------|
| Heartbeat + Supervisor | DEV Community 博客、MindStudio、Bosun | 2026-03~04 | Akari 2026-02 已实现，且有 autofix |
| Agent 崩溃自修复 | Claude Code Auto-Fix（修 PR CI） | 2026-03 | Akari 修的是自己的启动崩溃，更激进 |
| Skill as Agent | Agno Skills、Claude Code subagents | 2026-03~04 | Akari 更彻底——零预定义 class |
| Self-evolving memory | Memento-Skills（VentureBeat 报道） | 2026-04 | Akari 2026-02 就在跑 |
| JIT Skill Loading | Esther Lloyd "Dynamic Skills Agent" | 2026-03 | Akari Decision 031 渐进式加载 |
| HITL 审批 | OpenClaw Issue #1865（feature request 阶段） | 2026-03~04 | Akari 已实现完整 4 按钮审批流 |
| Repo as Brain | GBrain | 2026-03 | 概念类似，Akari 有 179 次运行验证 |

**Akari 至今未见同等实现的设计**（状态截至 2026-05-28，见 §2.5）：
- `request_restart` + handoff（跨进程生命周期的任务接力）—— 🟡 **被 Claude Managed Agents（2026-04-08）的 Brain/Hands/Session 三分 + append-only event log 部分命中**：session 长时运行、崩溃后干净 resume、跨容器重启与 context 上限存活。但那是托管沙箱里的任务委派，不是 Akari 那种"agent 修改自己的运行环境后自我重启"
- 三层编排 Job/Task/Step（step 聚合 + task 聚合 + group 聚合）—— ✅ **被 Dynamic Workflows（2026-05-28）命中**，实现方式相同（编排即代码）；Managed Agents 的 multi-agent coordination（research preview）是另一处
- Orient OODA Loop（mission-driven 自主研究，agent 自己设计实验）—— ⬜ 仍无同等实现。Anthropic 在 Managed Agents 里做的是**任务委派式**自主（人给目标 + 可逆优先 + 审批闸门），不是 mission-driven 的自选目标；开放式 mission 自主仍在 OpenClaw/Hermes/Akari 一侧（见 §2.5）
- Supervisor autofix（调 Claude Code CLI 修自己的启动崩溃）—— ⬜ 仍无同等实现

**来源**：WebSearch 多轮搜索，DEV Community、MindStudio、VentureBeat、Claude 官方文档、GitHub

### 2.5 更新（2026-04~05）：Anthropic 用三个产品验证了 Akari 的多条设计——但开放式 Orient 自主仍在第三方一侧

2026 年春，Anthropic 在 **不同产品** 里分别命中了本文 §2.4 清单的多项设计。关键是要分清**产品品类**和**公司价值观**两层——这是本节相对早先草稿的修正。

**(1) Dynamic Workflows（2026-05-28，随 Opus 4.8）——命中三层编排。** Claude 按任务描述**现场写一段 JavaScript 编排脚本**，独立 runtime 后台执行，**计划进入代码而非 context window**（中间结果存脚本变量，context 只留最终答案），扇出几十至几百个并行 subagent（上限 16 并发 / 单次 1000 总数），带**对抗式 verify-until-converge 回路**。其 `pipeline()` / `parallel()` / `agent()` + phases 就是 §3.4 的 Step/Task/Group 三层；"每个 agent 生命周期是一个独立单元、因此不需要 compaction"与 §3.4 是同一句话。它还**融合了本文两条独立洞察**：Akari 三层编排（§3.4 认知边界控制）+ officedit"封装是给人用的，agent 不需要——给 agent 代码而非封装命令"（§4.10）。Dynamic Workflows = 编排即代码 = 两条的合一。

**(2) Claude Managed Agents（2026-04-08 beta）——命中持久化大脑 + 可逆性安全。** 托管的长时自主 agent，"agents can run autonomously for hours"，**Brain/Hands/Session 三分 + append-only event log**，跨容器崩溃、重启、context 上限存活、断线后干净 resume。这部分命中了 §2.4 的 `request_restart`+handoff（跨进程生命周期接力），也是 §4.6"Repo 即持久大脑"的托管版。更重要的是它的 safety 设计逐字命中了本文 §3.7/§4.8：agents "**prefer reversible actions over irreversible ones when uncertain**, request human clarification rather than making large assumptions, refuse instructions from orchestrators that violate their core guidelines even if those come from another Claude instance"。**"不确定时优先可逆操作"就是 §4.8"安全性和自主性的矛盾只能通过可逆性缓解"的官方实现。** 且最自主的几项（multi-agent coordination、self-evaluation、"dreaming"）全 gate 在 research preview 之后——在自主性这条线上极度谨慎。

**(3) Claude Dispatch / Cowork（2026-03-17）——进入持久化协作 agent 空间**，直接对标 OpenClaw 的常驻助手地盘，但是受控的订阅制产品。Anthropic 同时**封禁了 OpenClaw 用消费订阅的 OAuth**——它不愿让开放式自主 agent 蹭订阅，宁可自出受控版。

**修正：task-driven 首先是产品品类，不是 Claude Code 的价值观克制。** 早先草稿把"Dynamic Workflows 是 task-driven"归因为 Claude Code 出于 safety 价值观刻意避开 Orient——这是过度归因。**Claude Code 本就是 terminal-native 的交互式编码工具，不是 always-on 自主 IM agent**，task-driven 是它的品类定义，与是否克制无关。always-on / heartbeat / IM 自主、自选目标那一格，占位的是 **OpenClaw**（247K star，30 分钟 heartbeat 唤醒查任务队列）和 **Hermes**（自然语言 cron + 自我进化 skill loop）。Claude Code 不会进这一格——不是不敢，是不是它。

**那么价值观这条线在哪？在公司层面，不在 Claude Code 层面。** Anthropic 确实进了自主 agent 空间（Managed Agents / Dispatch），但只做**任务委派式**自主——人给目标、可逆优先、审批闸门、信任层级——**不做** Orient 那种"agent 读 mission + 现状、在心跳上自选目标、自己设计实验"的开放式自主。这才是真正的价值边界：不是"要不要长时运行 agent"（他们做了），是"agent 能不能自选目标"（他们不做）。Managed Agents 里 agent 仍是被委派的下属，不是 §3.5 意义上自定方向的 PI。

**所以 §3.5 的自动化/自进化分界线依然成立，且被精确画在了正确的位置：** Anthropic 把分界线的**自动化**侧（任务委派 + 编排 + 持久化 + 可逆性）做到了世界级；**自进化**侧（mission-driven 自选目标）刻意留白，留给了 OpenClaw / Hermes / Akari。开放式 mission 自主至今无前沿实验室交付，**不是没人够聪明，是负责任的厂商有原则地绕开它**——真正的 open problem 仍是 §3.7"如何让开放式自主可逆而不被沙箱阉割"。Akari 走进了这片留白，并带着 symlink 数据丢失事故（§3.7）回来——这正是厂商绕开它的理由的活体证据。

**验证强度分级。** §2.4 表格里 7 个方向是"别人 1-2 个月后做了类似的"，领先真实但会被时间抹平（§3.1）。这三个产品是更强的一类：**列在"至今无同等实现"清单里的设计，被世界第一的模型+harness 厂商在 1-3.5 个月后分别补上，且实现路径一致**（编排即代码 / 可逆优先 / 持久 session）。能证伪 Akari 的最有能力的一方，独立地用同样方式造了出来——最硬的"方向正确"信号（印证 §4.9、§4.11）。社区也出现了与本文处境一字不差的评论："this kind of orchestration was an idea they had been using for about four months, very easy to do with the Agent SDK"。

**对外分享的脊柱（修正版）：不证明点子，证明方法。** 不是"我领先三个月"，而是：自主 agent 的整条技术栈正在被前沿厂商分品类商品化（编排→Dynamic Workflows、持久化→Managed Agents、可逆安全→Managed Agents 的 reversible-first）；唯独**开放式 mission 自主**被负责任的厂商有原则地留白，留给了第三方和个人项目。我从第一性原理（context 有限 / 会话间归零 / 推理力增长）推出的设计，被现实在最高规格上逐条验证；而我走进的那片留白，恰好是世界第一都有理由不进、且我有事故报告能解释为什么不该轻易进的区域。这同时包含验证、代价、和一个真正未解的问题——与 §4.11 的 meta-recognition 一脉相承：**信息差不在"谁先想到"，在"谁能从第一性原理推导而非看到功能再模仿"。**

**来源**：[Introducing Claude Opus 4.8](https://www.anthropic.com/news/claude-opus-4-8)、[Introducing dynamic workflows in Claude Code](https://claude.com/blog/introducing-dynamic-workflows-in-claude-code)、[Scaling Managed Agents (Anthropic Engineering)](https://www.anthropic.com/engineering/managed-agents)、[Claude Managed Agents overview](https://platform.claude.com/docs/en/managed-agents/overview)、[MindStudio: OpenClaw vs Claude Code Channels vs Managed Agents](https://www.mindstudio.ai/blog/openclaw-vs-claude-code-channels-vs-managed-agents-2026)、[Turingpost: Hermes Agent Explained](https://www.turingpost.com/p/hermes)、[MarkTechPost](https://www.marktechpost.com/2026/05/28/anthropic-ships-claude-opus-4-8-alongside-dynamic-workflows-and-cheaper-fast-mode-with-workflows-capped-at-1000-subagents/)

## 3. 设计讨论过程

### 3.1 EvoMap 的"架构同构"论证方法的根本缺陷

**讨论起点**：EvoMap 博文声称 Hermes 与 Evolver "高度相似"。

**用户洞察**：用户指出自己的 Akari 项目也与 Evolver "高度相似"，但 Akari 完全独立开发，从未参考过 Evolver。

> "照他们这样说，我这个项目比他们俩还早呢"

**分析**：用 EvoMap 的论证方法（功能级别模块一一对应 + 零归属 = 抄袭），可以"证明"任何两个做同一件事的软件是抄袭关系。这就像说"两个 web 框架都有路由 → 中间件 → handler → 响应，所以后出的抄了先出的"。

**结论**：做 autonomous agent 的人会独立收敛到相同的设计空间，因为问题域本身决定了解法空间：
- Agent 需要记住东西 → 记忆系统
- Agent 需要做不同的事 → skill/能力系统
- Agent 需要知道下一步做什么 → 巡检/反射循环
- Agent 需要从错误中学习 → 失败记录 + 知识蒸馏
- Agent 需要自我改进 → self-evolve 能力

**Akari 的存在就是"独立收敛"最好的反例——同时期、同功能、零参考、完全不同的技术路径。**

### 3.2 Akari vs Evolver：工程实质的差距

**讨论过程**：通过 9 个并行 subagent 完整读取了 Akari 的 50+ skill 文件、86 个 decisions、60 个 knowledge 文件、源代码（runner.ts/bot.ts/scheduler/job-queue/mcp/supervisor），以及 Evolver 的全部 GEP 资产（genes.json/capsules.json/SKILL.md/prompt.js/selector.js/signals.js）。

**核心差距**：

| 维度 | Akari | Evolver |
|------|-------|---------|
| 执行机制 | 6 种（SDK Task/dispatch/enqueue/bg_job/create_job_group/cron） | 0 种（只输出 prompt） |
| Skill 数量 | 50+（17 核心 + 10 数据库 + 23 领域） | 3 个 Gene |
| 进化资产 | 86 decisions + 60 knowledge | 3 Capsule（同一天） |
| 运行记录 | 179 份 orient 报告 | 无公开数据 |
| 代码可读性 | 100% TypeScript | 核心 711KB 混淆 |
| 记忆系统 | LanceDB + BGE-M3 + Qwen3 reranker + semantic bridge | JSONL append-only |
| 崩溃恢复 | supervisor + Claude Code autofix | 无 |

### 3.3 Skill as Agent —— 动态 subagent 模式

**用户洞察**：

> "我当时就已经用上了业界现在在讨论的 Skill as Agent，完全没有任何预定义 agent，主 agent 写个 prompt 通过 dispatch 放到后台就是 agent 了，这就是动态 subagent"

**技术分析**：Akari 的 `runner.ts` 核心是一个函数——读 persona + 读 skill + 拼 task → 调 SDK `query()`。没有 AgentFactory、AgentRegistry、agent class 继承树。50 个 skill 文件 = 50 种 agent 能力，全部运行时组合。

**与业界对比**：
- Claude Code 官方 subagent（2026-03~04）：还需要在代码里定义配置
- Agno Skills（2026-03）：概念类似但框架更重
- Akari（2026-02）：最彻底——一个 runner + 动态 skill = 任意 agent

**设计含义**：新增 agent 能力 = 写一个 .md 文件。agent 可以通过 self-evolve 修改 skill 文件 = agent 可以重新定义自己未来会生成什么样的子 agent。

### 3.4 三层编排 Job/Task/Step

**用户洞察**：

> "create_job_group 其实是个三层架构 job → task → step，step 跑完有 step 聚合，task 跑完有 task 聚合"

**架构**：
- **Step 层**：单个 agent 调用，共享 worktree，上一步 output 自动传给下一步
- **Job (Task) 层**：多步工作单元，独立 git worktree + branch，可选 `on_job_complete` 聚合
- **Group 层**：多个并行 Job，Job 间完全隔离，`on_all_complete` 跨 Job 综合分析

**精妙之处**：每一层控制了 agent 的认知范围。Step agent 只看到自己的 skill + prevContext，不知道其他 Job 的存在。这天然解决了 context window 溢出——不需要 compaction/sliding window，因为每个 agent 生命周期就是一个 step。

**配合 task-orchestrator skill**：主 agent 不需要自己切分任务，dispatch 一个 task-orchestrator agent 自动判断怎么切分、用什么执行机制、写什么聚合 prompt——全部运行时决策，零预定义。

### 3.5 Orient —— 真正的自进化核心

**用户洞察**：

> "Orient 读取的是 mission（目标）+ 数据（现状），而不是 task list（指令）。一个足够聪明的 LLM 看到'目标是发现基因表达模式'和'现有 RNA-seq 数据的 schema'，自然会推理出合理的分析方向。我觉得这才是自进化的核心。"

**分析**：这是"自进化"和"自动化"的根本区别：
- 自动化：输入是任务列表（做什么），遇到意外停下来等指令
- 自进化：输入是目标 + 现状（要去哪 + 现在在哪），agent 自己推理下一步

**证据**：179 份 orient 报告记录了从"ground zero"到"Phase 3.2 质量 4.8/5"的完整成长轨迹。exp-007/008/009 实验方向不在任何 task list 里，是 orient 从目标和现状的 gap 推理出来的。

**对比 Evolver**：Evolver 的 3 个 Gene 预定义了所有可能的行动（repair/optimize/innovate），能力上限被模板锁死。Akari 的能力边界是开放的——orient 可以长出未预见的能力（竞品分析、论文自学、KOL 调研）。

### 3.6 自底向上 vs 自顶向下

**用户洞察**：

> "我觉得自底向上才是对的，因为是'生长'，而自顶向下已经把 agent 的能力框死，那算不上生长。"

**分析**：
- 自顶向下（Evolver）：画架构图 → 定义模块 → 填充实现 → agent 在模块内运行。能力上限 = 人类画蓝图时的想象力。
- 自底向上（Akari）：给 agent 目标 + 感知 + 行动能力 → agent 遇到问题 → 自己长出解法。能力上限 = LLM 推理能力（每年增长）。

**涌现性**：Akari 自主写了竞品分析、凌晨 2 点调研自进化领域、被批评后自己学会找 KOL——这些行为不在任何设计文档里，是 mission + knowledge + orient 推理能力的组合涌现。自顶向下的框架不会涌现。

### 3.7 自举的安全性 vs 自主性矛盾

**讨论起点**：Akari 因 worktree 符号链接事故（`incident-report-akari-data-loss.md`）导致 `.akari` 目录被覆盖，数据全部丢失。

**事故本质**：不是 agent 太蠢，是 agent 太聪明——每一步都是"正确"的（发现问题 → 创建符号链接 → 验证 → 提交 → 合并），但组合产生了 UB。

**用户洞察**：

> "我不喜欢用沙箱、容器、Docker。如果上了这些，确实安全了，但是自主性没有了，不能自举了，这就是问题。"

**分析**：自举的本质是 agent 修改自己的运行环境。沙箱的本质是禁止修改运行环境。两个定义互斥。这类风险本质上不可枚举——不只是 `rm -rf`，还包括"看起来无害的 git add + symlink + merge"。

**可能的解法方向**：不是更多限制，而是更好的可逆性（ZFS/btrfs snapshot），让 UB 的后果可逆而不限制能力。

### 3.8 不需要手搓 Agent Loop

**用户洞察**：

> "而且我并没有手搓 agent loop，我直接用了 SDK，因为没必要"

**分析**：SDK 管 tool call → result → next turn 循环、token counting、compaction、内置工具。用户把精力放在 SDK 管不了的事情上：多任务编排、跨进程生命周期、崩溃自愈、向量记忆、审批系统、注入通道、persona 热加载、三层编排。

**对比 Evolver**：手写了 2419 行 evolve.js（日志解析 + 信号提取 + Gene 选择 + prompt 拼装 + 状态管理），最终做的事情是生成一个 prompt 文本输出到 stdout。如果用 SDK，整个文件可以缩到几十行。

### 3.9 代码修改应该外部化

**用户洞察**：

> "我发现不能让主 agent 自己写代码，应该让调用外部的 Claude Code，让他计划、批准、实施，这样不会有其他上下文干扰"

**分析**：主 agent 的 context 里装着 persona、对话历史、任务状态——在这个 context 里写代码注意力分散。外部 Claude Code 是干净进程，只有 plan + 相关文件。这是认知隔离——判断需要丰富上下文（mission + history），执行需要干净上下文（只看代码）。两件事的 context 需求矛盾，所以应该分进程。

### 3.10 Akari 的当前状态和未来

**结论**：Akari 已停运（2026-03-08 数据丢失事故），核心价值已提取完毕——设计哲学内化到 CiteMine 开发中，架构模式可迁移，操作经验写进了 CLAUDE.md 教训。

用户决定做视频或 blog 分享思路，不再复活 Akari。理由：
1. 不需要 always-on agent（生信和 crypto 实验终究是试验）
2. 代码写的糟糕（两周速成品，跑了一个多月没重构）
3. 核心价值在设计思路不在代码
4. 以后真需要可以重写更干净的版本

## 4. 核心设计洞察提炼

### 4.1 Less Structure, More Intelligence

代码只负责骨架，智能全部交给 LLM。Structure 越多，agent 能力的天花板越低。功能越少，对模型能力的依赖越大，但系统能力随模型进步自动提升。

**操作定义**：Structure 的目的是让 Intelligence 省 token。

### 4.2 自进化 = 正确的 Context 设计

真正的自进化不需要"进化算法"（Gene/Capsule/Mutation），需要的是正确的 context 设计。如果你给 LLM 正确的上下文（目标 + 现状 + 历史决策 + 领域知识 + 预算约束），它自然会做出合理的下一步判断。

**推论**：mission.md + experiments/ + knowledge/ + decisions/ 比 Gene/Capsule/EvolutionEvent 更有效。

### 4.3 自底向上生长 > 自顶向下构建

给 agent 目标 + 感知 + 行动能力，让它自己长出解法。不预定义能力边界——能力边界应该是 agent 自己的 skill 文件夹，而 agent 可以修改自己的 skill 文件夹。

**推论**：涌现行为只在自底向上系统中发生。自顶向下框架不会涌现。

### 4.4 Skill 即 Agent

不需要 AgentFactory/AgentRegistry/Agent class。一个 runner + 一个 persona + 动态 skill = 任意 agent。新增能力 = 写一个 .md 文件。

**推论**：50 个 skill 文件 = 50 种 agent，全部运行时组合，零代码定义。

### 4.5 认知边界控制 = 三层编排

把复杂任务拆成 Job/Task/Step 三层，每层只看自己需要看的东西。天然解决 context window 溢出——不需要 compaction，因为每个 agent 生命周期就是一个 step。

### 4.6 Dense Context 不止于代码——Repo 是产品的共享大脑

Akari 的 Dense Context 理念被直接带入了 CiteMine：CLAUDE.md 不是编码规范，是产品百科全书——包含产品哲学、商业策略演进、用户画像、竞品定位、北极星、45 条架构教训、计划追踪表。`docs/plans/` 和 `docs/research/` 记录了大量非 coding 的产品决策和调研（商业模式修正、竞品分析、痛点调研、分发策略）。

**关键特征**：这些文档记录了**决策被推翻的过程**——Cloud-first 战略为什么废弃、数据飞轮为什么放弃、纯开源为什么改成服务分层。死路的标注比活路的指引更重要，因为活路 LLM 可以自己推理出来，死路只有走过才知道。

**效果**：任何新 session 的 agent 读完 CLAUDE.md 就拥有整个项目的完整心智模型——不只是"代码怎么写"，还有"为什么存在"、"哪些路是死路"、"当前聚焦什么"。信息集中在 repo 内（高密度城市），而不是散落在 GitHub Issues、Notion、Slack 里（urban sprawl）。

### 4.7 给 WHY 不给 HOW——让 LLM 推理 HOW

`docs/plans/` 和 `docs/research/` 的文档绝大部分在回答 WHY（为什么做这个设计、为什么放弃那个方案、为什么选择这个技术），而不是 HOW（怎么实现）。因为 HOW 是 LLM 能推理出来的——给它代码它就能写。WHY 是推理不出来的——为什么不做 Open Core？为什么放弃数据飞轮？为什么 saturation 归一化不行要换 min-max？这些需要走过弯路才知道。

**与 Akari design.md 一脉相承**："mission 文件不应该写'运行 DESeq2 做差异表达分析'，而应该写'从 RNA-seq 数据中发现有生物学意义的基因表达模式'。" 给目标（WHY），不给步骤（HOW）。CiteMine 的 CLAUDE.md 就是这个项目的 mission.md。

**推论**：Dense Context 的投资回报最高的部分不是代码注释和 API 文档，而是决策推理链和被否决的替代方案。这些是 LLM 无法从代码中逆向推断的信息。

### 4.8 安全性和自主性的矛盾不可调和，只能通过可逆性缓解

沙箱 = 安全但不能自举。裸机 = 能自举但偶尔把自己杀了。解法不是更多限制，是更好的可逆性（snapshot/rollback）。

## 5. 信息来源

### 代码库直接审计
- EvoMap/evolver：GitHub API 读取 genes.json, capsules.json, SKILL.md, prompt.js, selector.js, signals.js（清晰版 commit 99ff13c4）
- Akari：完整读取 50+ skills, 86 decisions, 60 knowledge files, src/agent/, src/scheduler/, src/bg-jobs/, src/mcp/, src/telegram/, src/supervisor.ts, docs/design.md, projects/akari-self/, reports/orient/（179 份）

### 争议相关
- [V2EX: hermes 抄袭中国团队 EvoMap](https://www.v2ex.com/t/1206162)
- [36Kr: ClawHub 迷之封杀](https://36kr.com/p/3691176418913920)
- [知乎: OpenClaw 榜一插件被下架](https://zhuanlan.zhihu.com/p/2008260262961095207)
- [EvoMap 博文: Hermes Agent 相似性分析](https://evomap.ai/zh/blog/hermes-agent-evolver-similarity-analysis)
- [GitHub Issue #374: 混淆安全风险](https://github.com/EvoMap/evolver/issues/374)
- [Hermes Agent Issue #336: Darwinian Evolver Skill](https://github.com/NousResearch/hermes-agent/issues/336)
- [hermes-agent-self-evolution PLAN.md](https://github.com/NousResearch/hermes-agent-self-evolution/blob/main/PLAN.md)

### 业界现状
- [VentureBeat: Memento-Skills](https://venturebeat.com/orchestration/new-framework-lets-ai-agents-rewrite-their-own-skills-without-retraining-the)
- [Esther Lloyd: JIT Skills Agent](https://medium.com/google-cloud/just-in-time-skills-building-a-skills-discovery-agent-for-the-gemini-cli-with-adk-and-antigravity-a2df9edd255f)
- [Claude Code Skills Explained](https://claude.com/blog/skills-explained)
- [Claude Code Subagents Docs](https://code.claude.com/docs/en/sub-agents)
- [DEV: Heartbeat Supervisor](https://dev.to/albertwoo/how-a-tiny-heartbeat-script-turned-into-a-supervisor-for-ai-cli-workers-2e4k)
- [DEV: Autonomous AI Agents](https://dev.to/linou518/autonomous-ai-agents-building-self-running-ai-with-heartbeat-cron-memory-14g9)
- [MindStudio: Agentic OS Heartbeat Pattern](https://www.mindstudio.ai/blog/agentic-os-heartbeat-pattern-proactive-ai-agent)
- [NVIDIA OpenShell](https://developer.nvidia.com/blog/run-autonomous-self-evolving-agents-more-safely-with-nvidia-openshell/)
- [Claude Code Auto-Fix](https://paddo.dev/blog/claude-code-auto-fix-pr-lifecycle/)
- [OpenClaw HITL Issue #1865](https://github.com/zeroclaw-labs/zeroclaw/issues/1865)

### Akari 项目内部文档
- `docs/design.md` — 原始设计文档
- `projects/akari-self/design-philosophy-and-evolution.md` — Akari 自己写的设计哲学（v2，2026-02-27）
- `reports/akari-vs-openclaw-2026-02-27.md` — Akari 自己写的竞品分析
- `incident-report-akari-data-loss.md` — 数据丢失事故报告（2026-03-08）
- `reports/orient/` — 179 份 orient 运行报告（2026-02-23 ~ 2026-03-08）

### 4.9 为什么"没有 KPI"反而产出了更先进的设计

Akari 的设计在多个维度领先业界 1-2 个月（部分设计至今无同等实现），根本原因不是技术能力，而是**激励结构**。

KOL、框架作者、有绩效压力的 senior engineer 在优化代理目标函数（star 数、流量、绩效、adoption rate），这导致他们倾向于：包装概念（给 prompt template 起名叫 "Genome Evolution Protocol"）、堆抽象层（让"任何人都能用"）、选安全方案（上 Docker/沙箱规避风险）。

Akari 的作者在优化真实目标函数：**帮我跑实验，越快越好，花的钱越少越好。** 没有人要看架构图，没有人要评估代码质量。所以自然做了最理性的决策：不造轮子（直接用 SDK）、不堆抽象（一个 runner 函数）、不预设未来（遇到问题再解决）、不在乎好看（两周速成但跑了一个多月）。

**当目标函数对了，设计自然就对了。** 方向正确 + 实现粗糙 > 方向错误 + 实现精美。

"没有 KPI"还带来一个隐性优势——**敢让 agent 裸机跑**。有 KPI 的人不敢出事故（要背锅），所以上沙箱、上审批、上监控，agent 被关在笼子里什么都做不了。没有 KPI 的人允许失败——崩了就修，修不了就重写。这种"允许失败"的心态是自举的前提条件。

### 4.10 第一性原理的预测力：officedit vs OfficeCLI

讨论后期跳到了一个完全不同的项目——officedit（`d:\onedrive\codelab\officedit\`），一个用 Roslyn 编译器 + OpenXML SDK 构建的 C# 脚本运行器。这个项目验证了同一组第一性原理在完全不同领域的预测力。

**核心洞察**："封装是给人用的，agent 不需要。" 给 agent VM + API 文档，而非封装命令。

**验证**：调研了 OfficeCLI（10 万行 C#，154 个文件），发现 officedit 的 proposal 里每一个预判都被验证——预判遗漏（field=page 静默忽略）、不能删属性、numbering 没 setter、4 条 Known Issues 要逃逸回裸 XML。200 行 VM 方案在能力、安全、灵活性三个维度全面碾压 10 万行封装方案。

**形式化证明**：OfficeCLI 的失败不是工程问题，是**数学必然**。CLI 命令（key=value 参数对）的表达力 ≈ 正则语言（Chomsky Type 3），OpenXML 的结构复杂度 ≈ 上下文无关语言（Chomsky Type 2）甚至更高。Type 3 < Type 2，因此 CLI 命令永远只能覆盖 OpenXML 的子集。这不是写更多代码能解决的——是形式语言层级的硬约束。

**与 Anthropic 官方立场的吻合**：Anthropic 的 [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp) 文章提出了几乎相同的论点——不要把工具暴露为直接的 tool definitions，而是让 agent 写代码来调用。他们的实测数据：从直接 tool call 改成 code execution，token 用量从 150K 降到 2K（节省 98.7%）。

**三个高度上的同一条原理（2026-05-28 更新）**：到 Dynamic Workflows 发布为止，"给 VM 不给 tool"这条原理已在三个不同抽象高度上各被 Anthropic 独立命中一次，全部来自同一个根——CLAUDE.md 的 agent 工具设计第一原理"**Match tool expressiveness to the complexity of the operation space**"：

| 高度 | 本项目的推导 | Anthropic 的实现 |
|---|---|---|
| **工具调用层** | "封装是给人用的，agent 不需要"（officedit §4.10） | [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp)：写代码调工具，不直接 tool call（150K→2K tokens） |
| **文档操作层** | Roslyn + OpenXML SDK，不做 CLI 封装（officedit） | 同上原理的官方论证 |
| **多 agent 编排层** | task-orchestrator 运行时写编排逻辑，不预定义（Akari §3.4） | **Dynamic Workflows = Claude 现场写 JS 脚本**（§2.5） |

形式语言层级的统一解释：当操作空间是 Type 0（任意嵌套的编排逻辑 / 任意结构的 OpenXML / 任意组合的工具调用），必须给 Type 0 的执行环境（代码），不能用 Type 3 的枚举（带参数的 tool call）覆盖——数学上不可能全覆盖。**Dynamic Workflows 是这条原理在最难看见的编排高度上的精确实现**：它不给 `orchestrate(strategy, ...)` 这种参数化工具，而是给 `agent()` / `pipeline()` / `parallel()` 当原语（SDK）+ 让 Claude 写 JS 程序（VM）把它们组合起来——正是"给 agent VM + SDK，不给封装命令"的逐字形态。

**精度校准**："给 VM"不是无条件真理，是"按 Type 层级匹配"的推论。对真正有限可枚举的操作（CRUD、简单 API 调用），tool 就够了，上 VM 反而过度工程。其对错完全取决于操作空间复杂度。Anthropic 恰好把它用在了**最该用**的位置（编排空间无界 = Type 0）——这比"碰巧撞车"强一个量级：是在原理适用的精确位置命中。

**推论**：判断"该用什么层级的工具"需要的知识不是 CS 教的——是形式语言与自动机（数学学科）。这引出了更广的观察：CS 是执行层工具，不是决策层工具。ML 领域的重大突破（Hopfield Network、Boltzmann Machine、Attention Mechanism）几乎全部来自 CS 之外的背景（物理学、认知科学、信息论）。

### 4.11 直觉先行、理论后补——和 Anthropic 的 Meta-Recognition

回顾整个讨论，一个贯穿所有案例的元认知发现：所有设计决策都是**直觉先行**，理论只是事后验证。

- "不想给每种任务定义一个 agent class" → 事后才知道这叫 Skill as Agent
- "orient 应该读 mission 不读 task list" → 事后才对应到控制论的闭环控制
- "CLI 封装这个方向复杂度会爆炸" → 事后才找到 Chomsky hierarchy 证明
- "崩了三次就让 Claude Code 修" → 至今业界没有同等实现，纯直觉

这些直觉的质量一点不比"先研究理论再设计"差——甚至更好，因为直觉驱动的设计天然最简（"不需要就不做"），理论驱动的设计容易过度工程（"学了这个理论要体现一下"）。

**直觉是压缩后的理论，理论是展开后的直觉。** 跨学科知识（形式语言、控制论、认知科学、复杂系统）内化成神经回路层面的模式识别后，以"直觉"的形式运作。不需要在脑子里跑推导，大脑直接输出"这个方向不对"的判断。

**Meta-recognition 的发现**：Anthropic 的设计哲学和这些独立推导出的第一性原理高度吻合——

- Constitutional AI 的"宪法"命名暗示了**元层级治理**（不是规定行为，是推导行为的边界——和宪法 vs 普通法律的关系同构）
- Claude Code 的架构（极简原语 + CLAUDE.md + Skills + 无预定义工作流）就是 **Less Structure, More Intelligence** 的官方实现
- [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp) 就是"封装是给人用的，agent 不需要"的官方论证
- Managed Agents 的 "the model should manage its own tool orchestration, context window, and memory curation, using simple primitives" 就是 **Mission-Driven** 的官方表述

**Anthropic 的 engineering blog 表面上在讲 HOW（怎么配置、怎么使用），实际上在讲 WHY（为什么是这个方向）。** 大部分 KOL 读完提取了 HOW（"新功能！教你配置！"），丢掉了 WHY。竞争对手也在学 HOW（"他们用 dense 架构 → 我们也用"），学不到 WHY（"他们从第一性原理推导出了整个技术栈"）。

**信息差不是"Anthropic 没公开"——他们全公开了。信息差是大部分人没有解码能力。** 理解这些需要的思维层级和创造这些需要的思维层级是同一个——这就是 meta-recognition：**能认出第一性原理的人，本身就在用第一性原理思考。**

## 6. 后续计划

本次讨论沉淀的设计思路和调研发现不会直接转化为实施计划。Akari 已停运，短期内不会复活。

**计划以技术博客或视频的形式公开分享**，预期覆盖的主题包括但不限于：
- Akari 的完整故事（设计 → 自举 → 179 次 orient → 事故死亡 → 知识传承到 CiteMine）
- Less Structure, More Intelligence 的操作定义和实践验证
- Skill as Agent：为什么不需要预定义 agent class
- Orient OODA Loop：Mission-driven 自主研究的具体实现
- 给 WHY 不给 HOW：设计文档的最高 ROI 是决策推理链和死路标注
- Dense Context / Repo as Brain：CLAUDE.md 作为产品全局大脑
- 安全性 vs 自主性：worktree 符号链接事故的教训
- 自底向上生长 vs 自顶向下构建：为什么涌现只在前者发生
- 主流 coding agent plan 模式的根本缺陷

这些设计基于 LLM 的本质特性（context 有限、会话间记忆归零、推理能力持续增长）推导而来，不绑定具体框架或 API，预期在较长时间内保持有效。
