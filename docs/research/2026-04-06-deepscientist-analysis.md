# DeepScientist 代码级深度分析

> 西湖大学张岳团队 (ResearAI/DeepScientist)，1.4K ★，Apache-2.0，v1.5.16
> 调研日期：2026-04-06

## 一句话结论

**真材实料的研究自动化系统，不是营销空壳。** ICLR 2026 论文是正儿八经的学术工作；v1.5 开源代码是围绕 OpenAI Codex CLI 构建的"科研操作系统"壳——真正的科研推理由 Gemini-2.5-Pro 驱动，代码执行由 Claude Opus 通过 Codex CLI 完成。系统本身是一个精心设计的 harness/orchestration 层。与 CiteMine 不在同一赛道（科研自动化 vs 文献检索）。

## 项目概况

| 维度 | 数据 |
|------|------|
| GitHub | [ResearAI/DeepScientist](https://github.com/ResearAI/DeepScientist) |
| Stars | 1,414 |
| License | Apache-2.0 |
| 语言 | TypeScript 59.8% (7.1MB) / Python 31.5% (3.7MB) / TeX 4.3% |
| npm 包 | `@openai/codex` 是核心依赖 |
| 论文 | [arXiv:2509.26603](https://arxiv.org/abs/2509.26603) — ICLR 2026 accepted |
| 作者 | Yixuan Weng, Minjun Zhu, Qiujie Xie, Qiyao Sun, Zhen Lin, Sifan Liu, **Yue Zhang** |
| 创建日期 | 2025-09-26 |
| 最后推送 | 2026-04-05 |
| 贡献者 | 7 人（ResearAI 账号 82/95 commits） |

## 团队背景：张岳是真的

Yue Zhang (张岳) 是 **ACL Fellow**、西湖大学工学院终身正教授兼副院长。

- 清华本科 → 牛津博士 → 剑桥博后
- Google Scholar h-index ~70，16K+ 引用，300+ 篇论文
- EMNLP 2022 Program Chair, TACL Action Editor, LLM Journal Editor-in-Chief
- NLPCC 2026 General Chair, AACL 2026 General Chair

**结论：这是国际顶级 NLP 学者，不是 hype machine。** 但 DeepScientist 的第一作者是 Yixuan Weng（翁艺煊），张岳是通讯/资深作者。

## ICLR 2026 论文分析

### 论文讲的是什么

论文描述了一个 **月级自主科研发现系统**，将科学发现形式化为贝叶斯优化问题：

1. **Hypothesize**：LLM 生成科研假设
2. **Verify**：UCB 采集函数选择有前景的假设 → 自动实现 → 运行实验
3. **Analyze/Report**：评估结果，更新知识库，迭代

### 实验设置

- **三个前沿 AI 任务**：Agent Failure Attribution (Who&When)、LLM Inference Acceleration (MBPP)、AI Text Detection (RAID)
- **硬件**：2 台服务器 × 8 张 H800 = 16 张 H800，运行 ~1 个月，消耗 20,000+ GPU-hours
- **成本**：~$100,000
- **模型**：Gemini-2.5-Pro（核心推理）+ Claude-4-Opus（代码实现）+ Qwen3-Embedding-8B（可视化）

### 结果

- 生成 ~5,000 个科研想法，实验验证 ~1,100 个
- 最终 21 个成功发现
- Agent Failure Attribution: 47.46% vs baseline 16.67% = **+183.7% 相对提升**
- LLM Inference Acceleration: +1.9% SOTA
- AI Text Detection: +7.9% SOTA

### 论文承认的局限

- **成功率极低**：1-3%（21/5000 ideas）
- **60% 失败来自实现错误**，不是假设有问题
- **成本 $100K**，可扩展性存疑
- **写作质量不足**：人类审稿人指出消融实验不足、基线比较不完整
- 只在 CS/AI 任务上测试，**不涉及传统学科**（化学、生物、医学等）

### ICLR 审稿评分

无法从公开渠道获取具体审稿分数（OpenReview API 返回 403，HuggingFace ICLR-2026 数据集加载超时）。确认状态：**accepted as conference paper**（不是 workshop paper）。ICLR 2026 总接受率 27.4%（5,355/13,763）。

论文 PDF 头部标注 "Published as a conference paper at ICLR 2026"。

### "7 天干完博士一年的活"

**这是中文自媒体夸大。** 论文原文说的是"a month-long timeline"（一个月），用 16 张 H800、花 $100K。而且只在 3 个 AI 子任务上有效，不是通用的"博士科研"。

## v1.5 代码分析：到底是什么

### 核心架构真相

v1.5 的 "Local-First Progressive Research Operating System" **不是** 论文中描述的贝叶斯优化发现系统。它是一个 **围绕 OpenAI Codex CLI 的研究工作流 harness**。

执行链：

```
用户 → DeepScientist UI/TUI/CLI
  → QuestService（状态管理）
    → CodexRunner（subprocess wrapper）
      → @openai/codex CLI binary（实际 agent）
        → Gemini-2.5-Pro / Claude Opus / GPT-5.4（LLM 推理）
          → bash_exec（代码执行）
```

**关键发现：`pyproject.toml` 的 authors 字段写的是 `[{ name = "OpenAI Codex" }]`**——暗示大量代码由 Codex 本身生成。

### "5 层架构" 对照实际代码

| 营销用语 | 实际实现 |
|----------|----------|
| **Multi-Surface Entry** | 真实。Web UI (React+Vite)、TUI (Ink)、WeChat/QQ/Telegram/Discord/Feishu/WhatsApp 连接器。功能完整但本质是消息转发。 |
| **Quest Runtime** | 真实但过度命名。`QuestService`（298KB/~6600 行单文件）= 文件系统状态管理 + Git 操作 + YAML/JSON 读写。不是"运行时引擎"——是一个文件状态管理器。 |
| **Visible Research State** | 真实。`ArtifactService`（577KB/~12800 行单文件）管理实验结果、基线对比、度量时间线、论文大纲。Git 分支 + JSON 文件混合存储。 |
| **Built-in MCP + Local Execution** | 真实。53 个 MCP tools（6 memory + 41 artifact + bash_exec）。FastMCP 实现，非 stub。但 bash_exec 就是 subprocess 包装。 |
| **Durable Quest Repository** | 真实。One Quest = One Git Repo，`.ds/` 目录存 JSON 状态文件。Git 跟踪代码变更，JSON 文件跟踪运行时状态。混合方案，不是纯 Git。 |

### "Codex Runner" = 字面意思

`runners/codex.py`（45KB）是 **OpenAI Codex CLI 的 subprocess wrapper**：

```python
process = subprocess.Popen(command, **popen_kwargs)
```

它不直接调 LLM API，而是启动 `@openai/codex` CLI binary，通过 stdin 发送 prompt，通过 stdout 接收 JSON 流式事件。所有 MCP servers（memory, artifact, bash_exec）作为 Codex 的 MCP providers 注入。

提供了 `codex_sglang_responses_proxy.py` 脚本，可以将 Codex CLI 对接到本地 sglang/vLLM 推理服务器（默认 port 8004），这就是"Local-First"的含义——可以用本地模型替代 API。

### "Python Daemon" = 真正的 daemon

`daemon/app.py`（352KB/~7800 行）是一个 **真正的后台守护进程**：

- Signal handlers（SIGTERM, SIGHUP, SIGINT）
- Fault handler with thread dump
- Worker 线程管理 + turn lock 序列化
- Crash recovery（30 分钟无响应检测 + 2 次冷却）
- WebSocket terminal attach（PTY 实时流）
- Token-based browser auth（HttpOnly cookie + rotation）
- Hot-reload 配置

**不是简单 Flask app。** 这是产品级的进程管理。

### 文献搜索能力

**几乎没有。** 全部文献发现依赖：

1. `artifact.arxiv(paper_id=..., full_text=True|False)` — 仅 arXiv，通过 ID 获取
2. 通用 web search — Codex CLI 内置的搜索能力
3. `web_search.py`（8KB）— 搜索结果解析工具，不是搜索引擎

**没有 Semantic Scholar、PubMed、CrossRef、OpenAlex 集成。** 没有语义检索、没有全文段落级检索、没有 Reranker。

Scout skill 的 SKILL.md 提到 "web search targeting arXiv first"，本质是让 LLM 在 web 上搜 arXiv 论文，不是结构化学术搜索。

Write skill 的 SKILL.md 引用了 Semantic Scholar、CrossRef、OpenAlex 用于 citation 验证，但这些是 **prompt 指令**，不是代码集成——指望 LLM 通过 web search 自己去查。

### 实验执行

**真正的代码执行能力。** 通过 Codex CLI → bash_exec 管道：

- 创建 Git 分支和 worktrees 隔离实验
- 运行 Python 脚本、安装依赖
- 监控实验进度（detach/await/read/kill/list/history 模式）
- LaTeX 编译（pdflatex/xelatex/lualatex + BibTeX，TinyTeX 运行时）

### 论文写作

**最成熟的部分之一。** Write skill（60KB SKILL.md）描述了 9 阶段 evidence-first 方法论：

1. 证据组装 + 缺口识别
2. 故事线 + 大纲构建
3. 大纲评分选择
4. 从稳定大纲起草
5. 引用完整性验证
6. 图表生成（集成 AutoFigure-Edit）
7. 声明-证据映射自审
8. 多轮修订
9. PDF 视觉校对 + 投稿门槛检查

配套 `latex_runtime.py`（25KB）真正编译 LaTeX，支持多 venue 模板（ICLR/NeurIPS/COLM/ACL）。

### 代码规模

| 类别 | 大小 | 占比 |
|------|------|------|
| TypeScript (UI + TUI) | 7.1 MB | 59.8% |
| Python (核心逻辑) | 3.7 MB | 31.5% |
| TeX (论文模板) | 512 KB | 4.3% |
| Prompt/Skill 文件 | ~322 KB | — |
| System prompt | 80 KB | — |

Python 核心里 **三个巨型文件** 占据绝大部分逻辑：
- `artifact/service.py` — 577 KB (~12,800 行)
- `daemon/app.py` — 352 KB (~7,800 行)
- `quest/service.py` — 298 KB (~6,600 行)

这三个文件加起来 ~27,000 行。加上其他 Python 文件，Python 核心估计 ~40,000-50,000 行。

TypeScript 7.1MB 主要是 UI 代码（React + Tailwind + shadcn），包含 vendor/novel-headless（富文本编辑器）。

### 代码质量评价

**优点：**
- 真正的 daemon 进程管理（signal, recovery, thread safety）
- 完整的 MCP server 实现（53 tools）
- 多平台消息连接器（8 个平台）
- Git-based 状态管理有实际工程价值
- Prompt engineering 非常成熟（80KB system prompt + 322KB skill files）
- LaTeX 编译链完整

**问题：**
- 三个 ~10,000 行的巨型文件——代码组织很差
- `pyproject.toml` authors = "OpenAI Codex"——暗示大量 AI 生成代码
- 95 commits，82 来自 ResearAI 一个账号，实际贡献者可能只有 2-3 人
- 核心推理完全依赖外部 LLM（Codex CLI → Gemini/Claude/GPT）
- 没有自己的 ML 模型或算法

## 与已调研项目的对比

### vs AI-Scientist-v2 (SakanaAI, 4K ★)

| 维度 | AI-Scientist-v2 | DeepScientist |
|------|-----------------|---------------|
| 核心思路 | Journal 树 + BFTS 实验搜索 | Bayesian Optimization + UCB |
| 实验执行 | 直接 Python 执行 | Codex CLI → bash |
| 文献搜索 | Semantic Scholar API | 无结构化搜索 |
| 论文写作 | LaTeX 生成 | 9 阶段 evidence-first + LaTeX |
| 代码质量 | 研究代码（较粗糙） | 产品级 daemon + UI + 连接器 |
| 本地部署 | 需 GPU | 可用本地 sglang/vLLM |

AI-Scientist-v2 更像研究 prototype；DeepScientist v1.5 更像产品化尝试。但 AI-Scientist-v2 有自己的搜索和选择算法，而 DeepScientist 把推理全交给了 Codex/LLM。

### vs AutoResearchClaw (aiming-lab, 9.6K ★)

| 维度 | AutoResearchClaw | DeepScientist |
|------|------------------|---------------|
| 流程控制 | 23 阶段状态机 + Gate/Rollback | 9 skills + prompt-led routing |
| 代码执行 | 可选 sandbox | Codex CLI bash_exec |
| 文献搜索 | Semantic Scholar + arXiv | 基本无 |
| 可观测性 | 阶段日志 | Git + artifacts + metrics timeline |
| 持久化 | DB | Git + JSON files |

AutoResearchClaw 更像 pipeline 工程；DeepScientist 更像 agent harness。

### vs RD-Agent (Microsoft, 12.2K ★)

| 维度 | RD-Agent | DeepScientist |
|------|----------|---------------|
| 假设管理 | MCTS 树搜索 | UCB 贝叶斯优化 |
| 领域 | 金融量化 + 医疗 | AI/ML 任务 |
| 执行 | Trace DAG + Docker | Codex CLI + bash |
| 代码规模 | 中等 | 大（但巨型文件） |

RD-Agent 在假设搜索策略上更有原创性（MCTS）。DeepScientist 的 UCB 策略更标准。

## 与 CiteMine 的关系

**完全不同的赛道。**

- DeepScientist：**AI 自动做科研**（生成假设 → 写代码 → 跑实验 → 写论文）
- CiteMine：**帮人类做文献检索和综述**（搜论文 → 全文段落级检索 → 证据溯源 → Deep Research 报告）

DeepScientist 的文献搜索能力约等于零——没有段落级检索、没有多源聚合、没有 Reranker、没有证据溯源。它不是文献检索工具。

如果要用一句话概括：DeepScientist 是"让 AI 代替你做研究"，CiteMine 是"帮你更好地做研究"。两者面向完全不同的用户需求和产品哲学。

## 值得参考的点

### 可借鉴（prompt/skill 领域知识）

1. **Write skill 的 9 阶段 evidence-first 方法论**（60KB）——claim-evidence audit loop 概念可迁移到 DR Writer 的 citation verification
2. **Scout skill 的搜索分层策略**——"直接邻域 → 机制邻域 → 瓶颈邻域 → 相邻灵感"的搜索梯度思路值得参考
3. **Experiment skill 的 baseline gating**——"验证基线再跑新实验"的理念对 DR 的 Evaluator gate 有启发
4. **System prompt 的 durable state 理念**——"never claim a result exists unless logs or files show it"可以强化 DR 的 citation integrity

### 不可借鉴（与 CiteMine 无关）

1. Codex CLI 集成架构——我们不用 Codex
2. 消息平台连接器（WeChat/QQ/Discord）——不在 CiteMine 路线图内
3. LaTeX 编译——不在 CiteMine 路线图内
4. 实验执行 sandbox——不在 CiteMine 路线图内

### 技术反面教材

1. **单文件 12,800 行**（artifact/service.py）——违反任何合理的代码组织原则
2. **核心逻辑外包给 Codex CLI**——一旦 OpenAI 改 API 或收费策略，整个系统失效
3. **Authors = "OpenAI Codex"**——AI 生成代码可能存在大量隐性技术债

## 回答核心问题

**"Is this genuinely novel, or is it a repackaging of existing ideas (Claude Code + OpenAI API + Git) with '7天博士' marketing?"**

两者都是。

- **论文是真的新颖**——将科学发现形式化为贝叶斯优化问题，UCB 假设选择策略，$100K 预算的大规模实验验证，ICLR 2026 接受。这是严肃学术工作。
- **v1.5 开源产品确实是 Codex CLI + Git 的包装**——但这个包装不是简单的。80KB system prompt + 322KB skills + 真正的 daemon + 53 个 MCP tools + 8 个消息平台连接器 = 可观的工程量。这不是 hello world 级的 wrapper。
- **"7 天博士"是中文自媒体的夸大**——论文说的是 1 个月 + 16 张 H800 + $100K + 只在 3 个 AI 子任务上有效。

最准确的评价：**DeepScientist 是一个认真的科研自动化项目，有真正的学术成果支撑，但 v1.5 产品化版本的核心推理完全依赖第三方 LLM（Codex/Gemini/Claude），自身贡献主要在 orchestration/harness/prompt engineering 层面。** 团队背景过硬（ACL Fellow），不是 hype machine，但产品的独立技术壁垒有限。
