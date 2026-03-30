# 开源学术 AI 工具全景调研

**日期**：2026-03-30
**目的**：评估 30 个 GitHub 开源项目的技术深度和对 CiteMine 的参考价值

## 调研方法

对每个项目进行代码级审查（非 README 阅读），包括：核心架构、agent 实现、检索管线、PDF 处理、数据源覆盖、工程质量。

## 分级总览

| 等级 | 数量 | 代表项目 |
|------|------|---------|
| 有真东西（值得研究） | 4 | AI-Scientist-v2, hermes-agent, AI-Researcher, AutoResearchClaw |
| 有料但有限 | 7 | Paper2Any, gstack, DeepTutor, Idea2Paper, edict, papersgpt-for-zotero, OpenMAIC |
| 平庸 | 7 | EvoScientist, scientify, ClawPhD, research-idea-explorer, PaperFlow, claude-scientific-writer, research-superpower |
| 不可燃垃圾 | 12 | dzhng/deep-research, awesome-ai-research-writing, Auto-research-in-sleep, LabClaw 等 |

## Tier S: 有真东西

### SakanaAI/AI-Scientist-v2 (4K star)

**本质**：自动化科研实验框架，4 阶段树搜索（BFTS）。

**核心架构**：
- `AgentManager`：4 阶段实验生命周期（initial → baseline tuning → creative research → ablation）
- `Journal` 树结构：每个实验是一个 `Node`（code/metric/analysis/plots），有 parent/children，支持回溯分支
- `ParallelAgent`：多 GPU 并行实验执行
- VLM 审稿：多模态模型评估生成的图表质量
- 所有关键决策（阶段晋级、节点选择、bug 检测）用 structured output schema

**可迁移模式**：
- Journal 树结构（实验回溯分支）——DR 多轮搜索可参考
- FunctionSpec 结构化决策——全程 structured output 避免文本解析
- 20 轮引文收集迭代

**局限**：只适用于可编程 ML 实验，需 GPU 集群。

---

### NousResearch/hermes-agent (18K star)

**本质**：全功能 Agent 基础设施，Nous Research 出品（做模型训练的公司）。

**核心架构**：
- `ContextCompressor`：与 CiteMine 阈值 compaction 独立发现同一方案，但实现更成熟
- `smart_model_routing`：cheap/strong 模型路由（关键词启发式）
- `trajectory.py`：对话轨迹 → ShareGPT 训练数据（数据飞轮）
- 6 个终端后端（local/Docker/SSH/Daytona/Singularity/Modal）
- 6 个消息网关（Telegram/Discord/Slack/WhatsApp/Signal）

**Context Compressor 细节（重点参考）**：
1. **Cheap pre-pass**：旧 tool result > 200 字符 → 替换占位符（不调 LLM），减少 summarizer 输入量
2. **尾部保护按 token 预算**（`tail_token_budget`），不是固定 N 条——长 tool result 算多条
3. **Summary budget 与压缩内容成比例**：`_SUMMARY_RATIO = 0.20`，压缩 10K tokens 给 2K summary，上限 12K
4. **Iterative summary update**：第二次 compaction 不重写 summary，而是增量更新旧 summary + 新中间内容
5. **Summary 结构化模板**：Goal / Progress / Decisions / Files / Next Steps

**Smart Model Routing**：纯关键词启发式——消息 < 160 字符 + < 28 词 + 不含 debug/implement/refactor 等关键词 → 便宜模型。简单但实用。

**可迁移模式**：compaction 的 4 个改进细节可直接移植到 CiteMine。

---

### HKUDS/AI-Researcher (5K star)

**本质**：NeurIPS 2025 Spotlight，自主科研 Agent。

**核心架构**：
- `MetaChain`（类 OpenAI Swarm）：agent loop + tool dispatch
- `fn_call_converter`：不支持 function calling 的模型自动转为 prompt 内嵌工具描述
- 15+ 工具（arXiv/GitHub/代码执行/RAG/文件操作/终端）
- `paper_agent/`：每个 section 独立 composer 生成 LaTeX

**可迁移模式**：
- fn_call_converter——为不支持 tool use 的模型做降级适配

**局限**：代码质量一般，重心在方法论验证而非工程质量。

---

### aiming-lab/AutoResearchClaw (9.6K star)

**本质**：23 阶段研究 pipeline 状态机。

**核心架构**：
```
A: Research Scoping      → TOPIC_INIT, PROBLEM_DECOMPOSE
B: Literature Discovery  → SEARCH_STRATEGY, LITERATURE_COLLECT, LITERATURE_SCREEN(GATE), KNOWLEDGE_EXTRACT
C: Knowledge Synthesis   → SYNTHESIS, HYPOTHESIS_GEN
D: Experiment Design     → EXPERIMENT_DESIGN(GATE), CODE_GENERATION, RESOURCE_PLANNING
E: Experiment Execution  → EXPERIMENT_RUN, ITERATIVE_REFINE
F: Analysis & Decision   → RESULT_ANALYSIS, RESEARCH_DECISION
G: Paper Writing         → PAPER_OUTLINE, PAPER_DRAFT, PEER_REVIEW, PAPER_REVISION
H: Finalization          → QUALITY_GATE(GATE), KNOWLEDGE_ARCHIVE, EXPORT_PUBLISH, CITATION_VERIFY
```

**精妙设计**：
1. 3 个 Gate Stage 需 approval，拒绝时有明确回滚目标（如 LITERATURE_SCREEN 拒绝 → 回退到 LITERATURE_COLLECT）
2. Research Decision（Stage 15）有 pivot/refine 分支，`MAX_DECISION_PIVOTS = 2` 防死循环
3. Noncritical stages 可跳过（QUALITY_GATE、KNOWLEDGE_ARCHIVE），但 CITATION_VERIFY 不能跳
4. 多沙箱执行（Docker/SSH/Colab/Agentic）
5. Evolution store：跨 run 学习历史教训

**可迁移模式**：
- Gate + Rollback 状态机设计——DR Evaluator 可区分"证据不够→重新搜索"和"综合不好→重写"
- Noncritical stage 标记——某些失败不阻塞主管线
- Evolution store——跨 DR session 记住搜索策略效果

---

## Tier A: 有料但有限

| 项目 | Star | 本质 | 亮点 | 局限 |
|------|------|------|------|------|
| **Paper2Any** | 2K | 论文→图表/PPT/海报 | SAM3 分割 + MineRU 版面解析 + 20+ LangGraph workflow | 赛道不同（presentation 生成），MinerU 我们已接入云 API |
| **garrytan/gstack** | 57K | Claude Code 技能集 | Playwright 无头浏览器 CLI（40+ 命令）、worktree 管理器、LLM-judge 评估系统 | 57K star 靠 YC 总裁光环，技能本身是 SKILL.md |
| **HKUDS/DeepTutor** | 11K | PDF RAG 教学系统 | 可组合 RAG 管线（parser→chunker→embedder→indexer→retriever）、6 种 agent | 标准 RAG，NotebookLM 已覆盖 |
| **Idea2Paper** | 1.3K | 知识图谱→论文 ideation | 三路召回（Idea/Domain/Paper → Pattern）、两阶段粗精排、有 arXiv paper | 只限 ICLR 数据集 |
| **cft0808/edict** | 13.5K | 多 Agent 编排 | Redis Streams 事件总线 + crash 恢复 | "三省六部"只是品牌，agent 本身是 prompt 调用 |
| **papersgpt-for-zotero** | 2.2K | Zotero AI 插件 | 嵌入 PDF 阅读器的 LLM 聊天、MCP server | 本质是 API 代理，单篇阅读已商品化 |
| **THU-MAIC/OpenMAIC** | 13K | 多 Agent 课堂模拟 | LangGraph 编排、turn-taking、PPT 生成 | 标准多 agent 聊天 |

## Tier B-C: 平庸 / 不可燃垃圾

**不可燃垃圾的共同特征**：

1. **Prompt 集合**（12 个）：awesome-ai-research-writing (14.8K), Auto-research-in-sleep (4.8K), LabClaw (897), Research-Paper-Writing-Skills (947), MedgeClaw (927), awesome-prompt (1.2K) 等——零代码，只有 SKILL.md / README prompt 模板
2. **先发优势蹭热词**：dzhng/deep-research (18K star, 72KB 总大小)——一个递归 Firecrawl+LLM 循环，230 行代码
3. **名人效应**：gstack (57K) 靠 Garry Tan YC 总裁光环，Telos (1.3K) 靠 danielmiessler fabric 作者品牌

**关键发现：Star 数和技术深度呈反相关**——最浅的项目（deep-research 18K, awesome-ai-research-writing 14.8K）star 最高，最深的项目（AI-Scientist-v2 4K, AI-Researcher 5K）star 最低。

## research-idea-explorer vs CiteMine

**定位不同，不构成竞争**。

| 维度 | research-idea-explorer | CiteMine |
|------|----------------------|----------|
| 目标 | 从文献生成研究选题 | 从文献检索证据、构建综述 |
| 核心管线 | brainstorm → crystallize → critique → score → mutate | FTS+ANN → RRF → Reranker → Evidence → 流式回答 |
| 检索用途 | 论文作为 idea 的锚点和新颖性探针 | 论文段落作为证据来源 |
| embedding | 256 维本地哈希（随机投影词袋） | Qwen3-VL 神经网络 embedding |
| 全文 | 无（只搜 title+abstract） | 段落级全文检索 |

**有参考价值的设计**：
1. 13 个 Provider（含 bioRxiv/SSRN/NBER/Springer 等我们没有的数据源）
2. 论文相似度图 + graph expansion（隐性相关论文发现）
3. 跨 session 记忆 + feedback strategy（rejected ideas 影响下次生成方向）

## 行业趋势观察

### LangChain/LangGraph 生态已过时

- 模型原生 tool use 替代了 ReAct prompt hack
- OpenAI 兼容 API 格式统一替代了 30+ 适配器（gpt_academic 案例）
- 200K+ context window 替代了分块处理管线
- Agent SDK（Claude/Codex）提供正确的抽象层级

### Prompt Engineering → Harness Engineering

- "咒语式 prompt" 已死（GPT-3.5 时代遗物）
- "格式化指令" 正被 structured output API 替代
- 真正的复杂度在 context engineering（给 agent 什么信息、什么时候给、以什么结构）——但这已经是软件工程，不是独立学科

### 垂直 App 是唯一可持续路径

**通用能力会被平台吞掉**：
- "跟文档聊天" → NotebookLM / Claude Projects
- "个性化教学" → ChatGPT memory + Custom Instructions
- "私有部署 RAG" → Ollama + 本地模型

**领域能力不会**：
- 跨库全文检索 + 段落级证据溯源
- 出版商反爬 + 全文获取管线
- 领域数据库（FDA/ClinicalTrials.gov）交叉验证

判断标准：如果明天 Claude/ChatGPT 加了这个功能，你的产品还有存在价值吗？

## 对 CiteMine 的可迁移改进

### P1: Context Compaction 改进（来源：hermes-agent）

当前 CiteMine 阈值 compaction 和 hermes-agent 独立发现了同一方案，但 hermes 在 4 个细节上更成熟：

1. **Tool output pruning 作为 LLM 前 cheap pre-pass**：> 200 字符的旧 tool result 先替换占位符（零 LLM 成本），减少 summarizer 输入
2. **尾部保护按 token 预算**而非固定 N 条：长 tool result 算多条，短的算少条，更精确
3. **Summary budget 与被压缩内容成比例**：压缩量大 → summary 更长（上限 12K tokens），避免信息丢失
4. **Iterative summary update**：第二次 compaction 不重写 summary，追加增量更新，保留跨 compaction 信息连续性

预期收益：compaction 后信息保留率提升，减少 agent 因遗忘上下文重复搜索。

### P2: DR Gate/Rollback 机制（来源：AutoResearchClaw）

当前 DR Evaluator 判定 "insufficient" 后简单触发第二轮搜索。可改进为细粒度 Gate：

- **证据不足** → 回退到 Researcher 重新搜索（当前行为）
- **证据充足但综合质量差** → 回退到 Writer 重写（新增路径）
- **引用覆盖率不足** → 只要求 Writer 补充引用（更轻量）
- 设 `MAX_RETRY = 2` 防止死循环

### P3: 搜索源扩展参考（来源：research-idea-explorer）

research-idea-explorer 有 13 个 Provider，以下是我们没有但有价值的：

| 数据源 | 覆盖领域 | 优先级 |
|--------|---------|--------|
| bioRxiv/medRxiv | 生物医学预印本 | P1（药学核心领域） |
| Europe PMC | 欧洲生物医学文献 | P2（已有 PubMed，但 PMC 全文更多） |
| SSRN | 社科/法律/经济 | P3（非核心领域，但扩展用户群） |
| Springer | 出版商直接 API | P3（已有 CrossRef 间接覆盖） |

### 不做的事

| 方向 | 来源 | 不做原因 |
|------|------|---------|
| SAM3 图表分割 | Paper2Any | 需 GPU，且图表走 VLM embedding 已够用 |
| LangGraph DAG 编排 | 多个项目 | 手搓 AgentLoop 更灵活，模型自主决策优于人工编排 |
| SKILL.md prompt 集合 | LabClaw/MedgeClaw 等 | 纯 prompt 无壁垒，模型变强后价值归零 |
| 知识图谱构建 | Idea2Paper | 选题生成不是 CiteMine 的场景 |
| 实验执行沙箱 | AI-Scientist-v2 / AutoResearchClaw | CiteMine 做文献检索，不做实验 |
