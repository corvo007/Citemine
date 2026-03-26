# Phase 8: Deep Research — 架构设计文档

**作者：** Claude + Oscar
**日期：** 2026-03-16
**状态：** 已实施（2026-03-25），工具名称经 `2026-03-24-tool-granularity-refinement.md` 重构
**前置：** `2026-03-16-content-addressed-storage.md`
**实施计划：** `2026-03-16-phase-8-deep-research.md`

> **工具名称映射（2026-03-26 更新）**
> 本文档撰写于工具重构前，以下旧名在文中出现但已不是实际代码中的工具名：
>
> | 文档中旧名 | 实际工具名 | 变更说明 |
> |-----------|-----------|---------|
> | `retrieve` | `search_library` / `read_paper` | 拆分为语义搜索 + 全文阅读两个工具 |
> | `search_papers` | `search_online` + `ingest_papers` | 拆分为搜索 + 入库两步 |
> | `follow_citations` | `get_references` | 重命名 |
> | `find_similar_papers` | `find_similar` | 重命名 |
> | `report_findings` | `report_status` | 重命名 |
>
> 详见 `docs/plans/2026-03-24-tool-granularity-refinement.md`。

---

## 1. 产品定位

### 1.1 目标

构建对标 ChatGPT / Gemini Deep Research 的多轮 agentic 学术搜索系统，但专精学术领域：

- **段落级可追溯引用**（句→段→页→论文→期刊→IF/分区）
- **期刊质量感知**（Q1/IF 是搜索和综合的一等公民）
- **研究过程全透明**（用户可回放每个 agent 的每一步）

### 1.2 与现有 Search 模式的关系

Deep Research 不是独立产品，而是现有查询管线的一个新 `searchMode`。共享全部基础设施（SearchDispatch、OnlineSearch、LocalRetrieval、Reranker、Ingestion、LanceDB），区别仅在编排逻辑。

| 维度 | Search (现有) | Deep Research (新增) |
|------|-------------|---------------------|
| LLM 调用 | 2 次（planner + answer） | 5-50 次（coordinator + agents + evaluator + writer） |
| 搜索轮次 | 1 轮 | 1-3 轮（gap 检测 + 补搜） |
| 证据来源 | 单次搜索结果 | 多 agent 并行 + 引用链追踪 + 水平拓展 |
| 输出格式 | ~4000 字符流式回答 | 结构化 Markdown 研究报告（3000-8000 词） |
| 可追溯性 | evidence → paper | evidence → chunk → page → paper → journal + IF |
| 耗时 SLO | ≤60s | ≤10min |
| 成本 | ~$0.01 | ~$0.50-1.00 |

### 1.3 竞品对比

| 维度 | ChatGPT Deep Research | Gemini Deep Research | CiteMine Deep Research |
|------|----------------------|---------------------|------------------------|
| 搜了哪些论文？ | 不可见 | 不可见 | **全列出，按状态分类** |
| 哪些入选了？ | 不可见 | 不可见 | **标记具体 cited chunks** |
| 引用可追溯到？ | URL（可能失效） | URL | **句→段→页→论文→期刊→IF** |
| 期刊质量？ | 无概念 | 无概念 | **Q1/Q2/IF 一等公民** |
| 研究过程？ | 黑盒 | "正在搜索..." | **每个 agent 每步可回放** |
| 论文库持久？ | 不持久 | 不持久 | **独立 library，可再查/合并** |
| 全文存储？ | 不存储 | 不存储 | **本地 OCR 全文，永不失效** |

**核心差异化：可观测性 + 可验证性。** 用户不只看到"AI 说了什么"，还能看到"AI 基于什么说的"、"AI 搜了什么没搜什么"、"证据来自什么级别的期刊"。对学术用户来说，这是"我信任这个结果"和"我不确定这个结果"的区别。

### 1.4 竞品技术深度调研

#### OpenAI Deep Research

**来源：** [OpenAI 官方发布](https://openai.com/index/introducing-deep-research/)（2025-02-02）、[PromptLayer 技术分析](https://blog.promptlayer.com/how-deep-research-works/)（2025-10-17）、[OpenAI API Cookbook](https://developers.openai.com/cookbook/examples/deep_research_api/)

**架构核心：** 基于 o3 变体（专为 web browsing + reasoning 微调），使用端到端强化学习训练。2025-07 更新后集成了 visual browser（ChatGPT Agent 模式）。2026-02 更新后支持 MCP 连接任意外部工具 + 搜索域限制。

**执行流程（5 阶段 ReAct 循环）：**

```
1. Clarification — 可能追问，明确需求
2. Decomposition — 分解为子问题，规划研究路线
3. Iterative Searching — 每次搜索结果影响下一次查询（渐进式查询优化）
4. Deep Reading — 分析全文、PDF、图片，运行代码处理数据
5. Synthesis — 组装结构化报告，带内联引用
```

**工具集：** 4 种工具自主调用——Web Search API、Browser（翻页/滚动/站内搜索）、Code Interpreter（Python 数据分析）、File Parser（PDF/图片）。遇到付费墙时 agent 会**自主转向**（documented behavior: 推理替代来源如政府网站）。

**停止条件（两层）：**
- 覆盖率：每个子问题 ≥2 个独立来源（或 1 个权威来源）+ 近期搜索无新增信息 + 矛盾已解决或记录
- 硬预算：~20-30 分钟 / 30-60 次搜索 / 120-150 次页面抓取 / 150-200 次推理迭代

**引用：** 每条事实声明带内联引用（可点击），同时提供推理步骤摘要（做了哪些搜索、为什么）。

**API 模型：** `o3-deep-research-2025-06-26`（深度合成）、`o4-mini-deep-research-2025-06-26`（低延迟）。通过 `responses` endpoint 调用，支持 `web_search_preview` + MCP tool。

**对我们的启示：**
- 渐进式查询优化（每次搜索结果影响下一次）→ 我们的 Research Agent 天然支持（tool-calling 循环）
- 硬预算上限 → 我们的 MAX_STEPS + MAX_ROUNDS
- 推理步骤可见性 → 我们的 Layer 3 agent activity log
- 遇到付费墙自主转向 → 我们的 metadata fallback（已有）+ follow_citations（新增）

#### Google Gemini Deep Research

**来源：** [Google 开发者博客](https://blog.google/innovation-and-ai/technology/developers-tools/deep-research-agent-gemini-api/)、[Gemini API 文档](https://ai.google.dev/gemini-api/docs/deep-research)

**架构核心：** 推理核心为 Gemini 3 Pro（"most factual model yet"），通过**多步强化学习（multi-step RL for search）** 专门训练搜索行为。关键创新：推理时间越长（更多搜索/推理步骤），性能显著提升。

**执行流程：**

```
Plan → Search → Read → Iterate → Output
```

迭代式计划：制定查询 → 读取结果 → 识别知识缺口 → 再搜索。支持深入站内导航提取具体数据。

**DeepSearchQA 基准测试**（Google 开源）：
- **900 个手工制作任务**，跨 17 个领域
- 使用**因果链（causal chain）** 结构——每步依赖前步分析
- 衡量**全面性（comprehensiveness）**，不只是事实准确性
- HLE（Humanity's Last Exam）: 46.4%，DeepSearchQA: 66.1%，BrowseComp: 59.2%
- **pass@8 vs pass@1**：验证了并行轨迹探索的价值

**API：** 通过 Interactions API 访问，**必须 `background=True`**（异步执行）。支持 streaming 实时更新研究进度。支持文件上传 + JSON schema 结构化输出。

**对我们的启示：**
- "多步 RL for search" → 我们无法复制训练方法，但可以通过 prompt + tool design 实现类似的迭代搜索行为
- pass@8 表明并行探索有价值 → 支持我们的并行 Research Agents 设计
- DeepSearchQA 基准 → 可作为未来评测参考
- 结构化输出 → 我们的 `report_findings` tool 实现类似效果

#### Perplexity Deep Research

**来源：** [Data Studios 分析](https://www.datastudios.org/post/perplexity-ai-deep-research-how-it-works-limitations-and-use-cases-for-professionals)（2025-10）、[InfoQ 报道](https://www.infoq.com/news/2025/02/perplexity-deep-research/)

**架构核心：** 多模型路由架构（GPT-5 / Claude 4.5 / Mistral 等），根据任务动态选择模型。Deep Research 在标准搜索上叠加**分层推理循环（layered reasoning loop）**。

**关键特性：**
- **多轮搜索**：3-5 次顺序搜索，逐步优化查询
- **跨源验证**：综合前检查多源一致性
- **引用处理**：自动去重、偏好一手来源（.edu/.gov）、引用分组、引文摘要
- **速度优势**：2-4 分钟（vs ChatGPT 20+ 分钟）

**对我们的启示：**
- 跨源验证 → 我们的 Evaluator 角色（审查冲突）
- 引用去重 + 一手来源偏好 → 我们的 qualityLabel（Q1/IF 排序）
- 速度 → 并行 agent 是关键

#### 开源方案

**GPT-Researcher**（[GitHub](https://github.com/assafelovic/gpt-researcher)）：
- 架构：Planner → Execution Agents → Publisher
- Planner 生成子问题，Crawler agents 并发收集信息，Publisher 聚合为报告
- 树状探索模式（configurable depth + breadth）
- ~$0.4/次（o3-mini high reasoning），~5 分钟
- 成熟项目，多语言文档，Docker + Next.js 前端

**Together AI Open Deep Research**（[Blog](https://www.together.ai/blog/open-deep-research)）：
- 架构：Plan → Search → Self-Reflect → Write 循环
- **Mixture-of-Agents**：4 个专职 LLM（Planner=Qwen2.5-72B, Summarizer=Llama-3.3-70B, Extractor=Llama-3.1-70B, Writer=DeepSeek-V3）
- 关键发现：**多步搜索在所有模型类别上都显著优于单步 RAG**
- 问题：错误传播（early misinterpretation 跨迭代累积）、源冲突时幻觉、上下文溢出需有损压缩

**LangChain open_deep_research**：
- 基于 LangGraph 编排：planner 构建按 section 的研究计划，各 section 并行搜索+写作
- 评估发现 planner 需要更精确的 prompt

**对我们的启示：**
- GPT-Researcher 的 planner → executors → publisher 模式与我们的 Coordinator → Agents → Writer 同构
- Together AI 的 Mixture-of-Agents 验证了"每个角色用不同大小模型"的可行性
- Together AI 的错误传播问题 → 我们的 Evaluator 角色 + Zod 结构化输出可以缓解
- LangChain 的 planner prompt 问题 → prompt 工程是质量关键，不是框架

### 1.5 学术研究支撑

#### Agentic RAG

**综述论文：** Singh et al., "Agentic Retrieval-Augmented Generation: A Survey on Agentic RAG"（[arXiv:2501.09136](https://arxiv.org/abs/2501.09136)，2025-01）

**四个核心 agentic 设计模式：**

| 模式 | 在 RAG 中的作用 | CiteMine 的对应 |
|------|--------------|----------------|
| **Reflection** | 迭代自评价检索上下文和输出 | Evaluator 审查 findings |
| **Planning** | 分解复杂查询为多步检索策略 | Coordinator 拆解子问题 |
| **Tool Use** | 动态调用 API、数据库、外部资源 | 9 个研究工具（search/retrieve/cite/similar/details/overview/add/remove/report） |
| **Multi-Agent** | 专职 agent 协作处理并行/分布式任务 | Research Agents ∥ → Evaluator → Writer |

**架构分类学：**
- Single-Agent RAG → 我们的现有 Search 模式
- **Multi-Agent RAG** → 我们的 Deep Research
- **Hierarchical** → 我们的 Coordinator → Agents 模式
- **Iterative/Recursive** → Evaluator gap 检测 → 补搜循环

#### MA-RAG

**论文：** "MA-RAG: Multi-Agent Retrieval-Augmented Generation"（[arXiv:2505.20096](https://arxiv.org/abs/2505.20096)，EMNLP 2025 投稿）

**核心发现：**
- 4 个专职 agent（Planner → Step Definer → Extractor → QA Agent）通过 CoT 推理协作
- **LLaMA3-8B + MA-RAG 超越了更大的独立 LLM** — 模块化角色推理弥补了参数量差距
- 消融实验确认 **Planner 和 Extractor 是多跳任务最关键的角色**
- 不需要微调，纯 prompt-based 协作

**对我们的启示：**
- 验证了"小模型 + 专职角色 > 大模型 + 通用 prompt"的假设
- Planner（我们的 Coordinator）和 Extractor（我们的 Research Agent）是最关键的
- 纯 prompt-based 协作足够，不需要专门训练

#### Search-o1

**论文：** Li et al., "Search-o1: Agentic Search-Enhanced Large Reasoning Models"（[arXiv:2501.05366](https://arxiv.org/abs/2501.05366)，EMNLP 2025）

**核心思想：** 在 LRM（o1-like reasoning model）的推理过程中嵌入 agentic 检索——当推理链遇到知识不确定时，自主触发外部搜索。

**两个组件：**
1. **Agentic RAG 机制**：推理过程中按需检索外部知识
2. **Knowledge Refinement 模块**：过滤噪声，保持推理链连贯性

**使用工具：** Bing Web Search API + Jina Reader API（URL → 内容提取）

**对我们的启示：**
- "按需检索"而非"预检索"是 agentic search 的核心模式 → 我们的 agent 通过 `retrieve` 按需查询
- Knowledge Refinement → 我们的 Evaluator 角色过滤低质量/矛盾证据

#### Citation Chasing

**论文：** Haddaway et al., "Citationchaser: A tool for transparent and efficient forward and backward citation chasing in systematic searching"（Res Synth Methods, 2022）

**学术背景：** 在系统综述（systematic review）方法学中，citation chasing 是标准的检索策略补充：
- **Backward chasing（ancestral）**：追溯参考文献，找到奠基论文
- **Forward chasing**：查找引用了原始论文的后续研究

**自动化工具：** Citationchaser（R/Shiny app）和 SpiderCite 使用 Lens.org API + OpenAlex 数据。

**对我们的启示：**
- `follow_citations` 工具直接对应 systematic review 的 citation chasing 策略
- 我们的 `direction: "references" | "citations"` 参数映射到 backward/forward chasing
- 通过 Semantic Scholar API 实现，比 Lens.org 更适合计算机科学和生物医学

### 1.6 工具设计的行业最佳实践

**来源：** Anthropic Engineering, ["Writing effective tools for agents — with agents"](https://www.anthropic.com/engineering/writing-tools-for-agents)（2025-09-11）

**核心原则（直接影响我们的 tool 设计）：**

| 原则 | 说明 | CiteMine 的应用 |
|------|------|----------------|
| Tool 描述 = 新成员入职文档 | 隐式上下文显式化，避免歧义 | 每个 tool 的 description 详细描述使用场景 |
| 参数命名无歧义 | 用 `paper_id` 不用 `id` | `paperIds`, `topK`, `direction` 而非泛化名称 |
| search > list | 跳过枚举，直接按相关性搜索 | `retrieve(query)` 而非 `list_chunks(paperId)` |
| 减少工具数量 | 太多工具分散 agent 注意力 | 只有 4 个工具，各有明确不重叠的用途 |
| 工具内部做计算重活 | agent 上下文有限，别倒大量原始数据 | `retrieve` 内部做 ANN+FTS+RRF 融合，只返回 top-K |
| 合并常链式操作 | 减少 round trip | `search_papers` 内部完成 search+filter+download+OCR+embed |
| Response 控制详略 | 提供 concise/detailed 模式 | `retrieve` 的 `topK` 参数控制返回量 |
| 错误信息可操作 | 不返回 opaque error code | 返回 "No papers found for query '...', try broader terms" |

**AWS re:Invent 2025 Anthropic 演讲关键 insight：**
> "In production, the most stable agents follow a simple rule: give each subagent one job, and let an orchestrator coordinate."

> "Turns out Claude's not the best at breaking up tasks into very concurrent atomic things and then bringing it all back together."（关于并行 sub-agent 的经验教训）

> "There's always plenty of libraries and SDKs that promise to speed you up. One of the biggest pitfalls I see teams run into is they don't understand enough about what's happening under the hood."（关于 agent 框架的警告）

这些经验直接支持我们的设计决策：
- 每个 agent 一个职责（Coordinator / Researcher / Evaluator / Writer）
- 不用框架，理解底层
- Research Agents 并行执行但各自独立，不试图做复杂的并发协调

---

## 2. 框架选型：为什么自建而不用现成框架

### 2.1 评估过的方案

我们调研了三类方案：

1. **Agent 框架**（LangChain/LangGraph、Mastra、Vercel AI SDK、AutoGen、CrewAI）
2. **Pi-mono**（badlogic/pi-mono — 轻量级 coding agent toolkit）
3. **自建 tool-calling loop**

### 2.2 Pi-mono 深度调研

Pi-mono 是 Mario Zechner（badlogic）开发的 TypeScript AI agent toolkit，11,400 GitHub stars，是 OpenClaw（180K+ stars）的 agent 引擎。

**仓库结构（7 个包）：**

| 包 | 职责 |
|---|------|
| `@mariozechner/pi-ai` | 统一 LLM API（300+ 模型，OpenAI/Anthropic/Google） |
| `@mariozechner/pi-agent-core` | Agent 运行时：tool calling + 状态管理 |
| `@mariozechner/pi-coding-agent` | 交互式终端 coding agent |
| `@mariozechner/pi-mom` | Slack bot |
| `@mariozechner/pi-tui` | 终端 UI |
| `@mariozechner/pi-web-ui` | Web UI 组件 |
| `@mariozechner/pi-pods` | vLLM pod 管理 |

**核心 agent-loop.ts 分析（~400 行）：**

我们通过 jina.ai 提取了完整的 `packages/agent/src/agent-loop.ts` 源码。核心结构：

```
runLoop():
  while (true) {                           // 外层：follow-up 循环
    while (hasMoreToolCalls || pending) {   // 内层：tool-calling 轮次
      message = streamAssistantResponse()  // LLM 调用（流式）
      toolCalls = message.content.filter(toolCall)
      if (toolCalls) {
        results = executeToolCalls()       // 顺序或并行
        context.messages.push(...results)
      }
      steering = getSteeringMessages()    // 中断检查（交互式）
    }
    followUps = getFollowUpMessages()      // follow-up（交互式）
    if (followUps) continue
    break
  }
```

**功能分布：**

| 功能 | 行数 | 我们需要？ |
|------|------|:---:|
| 核心 while 循环 + LLM + tool 分发 | ~50 | ✓ |
| 流式 LLM 响应 + 事件发射 | ~100 | 仅最终综合 |
| Steering/FollowUp 消息队列 | ~80 | ✗（交互式） |
| 顺序 vs 并行 tool 执行 | ~100 | ✗（顺序够用） |
| beforeToolCall/afterToolCall hooks | ~60 | ✗ |
| 错误处理 + 辅助函数 | ~40 | 自己写也一样 |

**适配性问题：**

| 维度 | Pi-mono | 本项目 | 摩擦 |
|------|---------|--------|------|
| Schema 体系 | **TypeBox** (`@sinclair/typebox`) | **Zod** | **硬冲突**——CLAUDE.md 要求"Zod 是唯一类型来源" |
| LLM 抽象 | pi-ai（300+ 模型） | LLM.ts（3 provider） | **两套共存**——配置分裂 |
| 设计目标 | 交互式终端 coding agent | 批量学术研究 pipeline | **假设不匹配** |
| 循环控制 | "no max-steps, loops until done" | 必须有成本上限 | **缺失** |
| 依赖 | 19 direct deps | 最小依赖原则 | **膨胀** |

**关键结论：** Pi-mono 的价值在 pi-ai（统一 LLM API），但我们已有 LLM.ts。引入 pi-mono = 为 30 行循环引入 19 个依赖 + TypeBox/Zod 并存。框架假设的是"人在终端对话"，我们需要的是"全自动批处理 + SSE 推送"——假设不匹配比功能缺失更难弥补。

### 2.3 Agent 框架通用问题

| 框架 | 问题 |
|------|------|
| LangChain/LangGraph | JS 版不成熟，依赖树巨大，debug 困难 |
| Mastra | 较新，API 不稳定 |
| AutoGen / CrewAI | 主要是 Python 生态 |
| Vercel AI SDK | 偏 chat UI，不适合批处理管线 |

**通用问题：** 这些框架解决的是"LLM 从 N 个 tool 里动态选择"的通用问题。我们的 action space 只有 7 个 tool，循环有界（MAX_STEPS=15），单进程。为 7 个 tool 引入框架就像用 Spring Boot 写 Hello World。

### 2.4 最终选择：自建 tool-calling loop

```
选择理由：
1. Action space 小（7 tool）→ 不需要框架的 tool routing 抽象
2. 循环有界（MAX_STEPS=15）→ 不需要框架的无限循环管理
3. 单进程 → 不需要框架的 actor/worker 调度
4. 已有 LLM.ts → 不需要框架的 LLM 统一层
5. Zod 全家桶 → 不兼容 TypeBox
6. ~50 行核心循环 → 自建成本极低
```

**Native function calling vs 文本 ReAct：** 2025/2026 的所有主流 LLM 都原生支持 function calling（结构化 tool_calls），可靠性远超正则解析 `Action: xxx\nInput: {...}`。文本 ReAct 是 2023 年的方案。值得注意的是，OpenAI Deep Research 内部仍使用 ReAct 模式（Plan→Act→Observe），但关键区别在于 o3 模型是**专门为此训练的**——通过端到端 RL 优化了 browsing + reasoning 的协同。我们无法复制这种训练，但可以通过 native tool calling + 精心设计的 tool 描述达到类似的行为模式。

---

## 3. 多 Agent 架构

### 3.1 核心范式：Library = Agent 共享内存（Blackboard Architecture）

本系统采用 **Blackboard Architecture**（Nii, 1986）的现代变体：多个专职 agent 异步读写一个共享数据库（DR Library），通过 Coordinator 调度。

```
┌─────────────────────────────────────────────────────────┐
│                     DR Library (SQLite + LanceDB)        │
│  ┌─────────────────────────────────────────────────┐    │
│  │  works | evidence_objects | retrieval_views      │    │
│  │  LanceDB embeddings                             │    │
│  │                                                  │    │
│  │  Coordinator writes ──→  ←── Evaluator deletes   │    │
│  │  Research Agents write ──→  ←── Writer reads     │    │
│  └─────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────┘
```

**与传统 message-passing 的关键区别：**

| 维度 | Message-passing | Shared Library (我们的方案) |
|------|----------------|--------------------------|
| 数据流 | Agent A → JSON in message → Agent B | Agent A → write DB → Agent B reads DB |
| Token 开销 | 20 条 evidence × 500 chars = **10K tokens** | "Found 20 papers, IDs: [...]" = **200 tokens** |
| 状态一致性 | 每个 agent 看到的可能不一致 | 所有 agent 看同一个 DB |
| Evaluator 能力 | 只能标记"低质量"，无法改变下游输入 | **直接删除低质量论文**，Writer 永远看不到它们 |
| Writer 灵活性 | 只看 Research Agent 选好的证据 | **自己 retrieve**，可能发现被忽略的关键段落 |

**为什么这更好？**

- **Token 效率**：agent 间传递 ID + 任务指令（~500 tokens），不传 evidence 全文（~26K tokens），**50x 降低**
- **独立验证**：Evaluator 自己 retrieve 验证，不信任 Research Agent 的自我报告——对应学术界的 independent replication 原则，防止 Together AI 报告的"error propagation"问题
- **Writer 自主性**：Writer 自己查库取证，不被 Research Agent 的视角限制——可能发现被忽略但对综述至关重要的段落
- **Evaluator 有实际权力**：可以从库中**删除**低质量论文，不是只打标签——删除后 Writer 的 retrieve 结果自动改善

### 3.2 为什么需要多 Agent

**研究支撑：**
- **MA-RAG**（arXiv:2505.20096）：8B 小模型 + 专职角色分工超越更大的通用 LLM。**模块化角色推理弥补参数量差距**
- **Agentic RAG Survey**（arXiv:2501.09136）：将我们的架构归类为 **Hierarchical Multi-Agent RAG**
- **Together AI Open Deep Research**：Mixture-of-Agents 在所有模型类别上显著优于单步 RAG
- **Anthropic AWS re:Invent 2025**：*"In production, the most stable agents follow a simple rule: give each subagent one job, and let an orchestrator coordinate."*

### 3.3 角色设计与完整流程

所有四个角色都是 tool-calling agent（拥有各自的工具集和 message history）。

```
Phase 0: Coordinator — Warm-up + 首次拆解
  │  ├─ retrieve(question, scope: ALL_LIBRARIES)    ← 跨库检索本地已有论文
  │  ├─ 筛选 → add_to_library(高质量论文)            ← 种子到 DR 库
  │  ├─ get_corpus_overview()                       ← 查看种子后的库全貌
  │  └─ 拆解子问题 → ResearchTask[]                 ← 根据已有证据调整方向
  │
  ▼
Phase 1: Research Agents（并行，每个子问题一个）
  │  ├─ retrieve(subQ, DR库)                        ← 先查本地（毫秒级）
  │  ├─ search_papers → follow_citations → find_similar  ← 在线搜索（分钟级）
  │  ├─ retrieve(精确查询)                           ← 从新入库论文找证据
  │  └─ report_status({ keyPaperIds, summary })     ← 只传 ID + 摘要
  │
  ▼
Phase 2: Evaluator — 独立审查 + 库管理
  │  ├─ get_corpus_overview()                       ← 库全貌统计
  │  ├─ retrieve(每个子问题)                         ← 独立验证覆盖度
  │  ├─ remove_paper(低质量/无关论文)                 ← 清理库
  │  └─ report_evaluation({ gaps, conflicts })      ← 只说缺什么
  │
  │  如果 !sufficient && round < MAX_ROUNDS：
  │  ▼
  │  Coordinator — 二次拆解
  │  ├─ 收到 Evaluator 的 gaps
  │  └─ 生成新的 ResearchTask[] → 回到 Phase 1
  │
  ▼ sufficient || 达到轮次上限
Phase 3: Writer — 自主检索 + 综合写作
     ├─ 收到：用户问题 + Evaluator 任务摘要（不含 evidence 数据）
     ├─ retrieve(各方向查询)                         ← 从精选库自主取证
     ├─ retrieve(关键论文, 全文模式)                  ← 细读关键论文
     ├─ get_paper_details(关键论文)                  ← 获取引用元数据
     └─ 流式输出带 [ctx-N] 引用的研究报告
```

### 3.4 各司其职——角色职责边界

| 角色 | 一句话职责 | 可以做 | 不可以做 |
|------|----------|--------|---------|
| Coordinator | 策略制定者 | 跨库检索、种子入库、拆解子问题 | 在线搜索、删除论文 |
| Research Agent | 搜索执行者 | 在线搜索、追引用、找相似、入库 | 管理库（删除/选择性添加） |
| Evaluator | 质量把关人 | 审查、删除垃圾、识别缺口 | 搜索新论文 |
| Writer | 结构化报告写作者 | 检索证据、细读论文、生成结构化 Markdown 研究报告 | 搜索新论文、修改库 |

**关键分工原则：**
- Research Agent **只进不出**：通过搜索自动入库，没有删除权限
- Evaluator **只出不进**：可以删除，不能搜索
- Writer **只读**：查库写报告，不改库
- Coordinator **策略制定**：warm-up 种子 + 拆解 + 再拆解，不做具体搜索

### 3.5 上下文隔离 + 共享库

| Agent | 自己的 context (messages[]) | 通过库共享的 |
|-------|--------------------------|------------|
| Coordinator | 用户问题 + 库概览 + 拆解推理 | 种子论文入库 |
| Research-N | 子问题 N + retrieve 结果 + 搜索结果 | 入库的论文 + chunks |
| Evaluator | 库概览 + 覆盖度检查 + 质量判断 | 删除后的精选库 |
| Writer | 用户问题 + 评估摘要 + retrieve 证据 | 结构化 Markdown 研究报告（Abstract → Sections → Discussion → Conclusion → References） |

每个 agent 的 `messages[]` 只包含自己的对话历史。论文数据不在消息中流转——它在 DB 里，agent 通过工具按需读取。

### 3.6 并行性

Research Agents **并行执行**（`Promise.all`），共享 OCR 信号量避免过载。

- 子问题互补不重叠（Coordinator prompt 保证）
- 无共享可变状态——每个 agent 有独立的 `messages[]`
- 对库的写操作（INSERT）天然并发安全（SQLite WAL mode）
- Evaluator 的删除操作在所有 Research Agent 完成后才执行

### 3.7 Agent 间通信协议

Agent 间**不直接通信**。所有协调通过 Orchestrator 函数调用：

```typescript
// Orchestrator.ts — 纯函数调用，不是消息传递
const tasks = await runCoordinator(question);              // Phase 0
const statuses = await Promise.all(tasks.map(runResearch)); // Phase 1
const evaluation = await runEvaluator();                    // Phase 2
if (!evaluation.sufficient) {
  const newTasks = await redecompose(evaluation.gaps);      // Coordinator 再拆解
  // → 回到 Phase 1
}
await runWriter(question, evaluation.overallAssessment);    // Phase 3
```

Agent 输出的结构化数据（`report_status`、`report_evaluation`）通过 Orchestrator 传递给下一阶段。但**证据数据不在这条链路上**——它在库里。

---

## 4. 工具设计：为什么 `retrieve` 而不是 `read_paper`

### 4.1 问题

如果 Research Agent 用 `read_paper` 工具看论文全文，然后自己挑选引用段落：

1. **Context 爆炸**：10 篇 × 10K tokens/篇 = 100K tokens，直接占满 context
2. **Confirmation bias**：agent 自己挑选段落会偏向预设立场
3. **可追溯性断裂**：agent 改写的文本无法追溯到原始 chunk
4. **无法验证**：后端无法校验 agent 引用的内容是否真实存在于原论文

### 4.2 解决方案：`retrieve` = embedding 工具

Agent **不直接读论文全文**。它的工作方式像人类使用学术搜索引擎：

```
search_papers("GLP-1 cardiovascular outcomes")
  → 找到 20 篇论文 → 自动 download + OCR + chunk + embed（复用现有管线）
  → 返回论文元数据（标题、期刊、IF、摘要）

retrieve("semaglutide MACE reduction hazard ratio", scope: [paper1, paper2])
  → 语义搜索已入库 chunks → 返回排序后的精确段落
  → 每条带 objectId + chunkIndex + content + 质量标签
```

`retrieve` 底层就是 embedding + ANN 搜索，但对 agent 来说它是"带目的的精准阅读"——不是看全文，是用语义查询找特定证据。

### 4.3 工具集（9 个，按角色分配）

```
共享工具（所有 agent）：
  retrieve              语义搜索 / 全文阅读（query 可选）
  get_paper_details     查看单篇论文完整元数据（零成本）
  get_corpus_overview   语料库全貌统计（零成本）

搜索工具（Coordinator + Research Agent）：
  search_papers         搜索学术 API + 下载 + OCR + 入库
  follow_citations      追引用链（backward/forward）+ 入库
  find_similar_papers   S2 推荐语义相似论文 + 入库

库管理工具：
  add_to_library        Coordinator: 跨库复制论文到 DR 库
  remove_paper          Evaluator: 移除低质量/无关论文

输出工具：
  report_status         Research Agent: 报告搜索结果（ID + 摘要）
  report_evaluation     Evaluator: 报告评估结果（gaps + conflicts）
```

| 工具 | Coord. | Research | Eval. | Writer | 成本 |
|------|:---:|:---:|:---:|:---:|------|
| `retrieve` | ✓ 跨库 | ✓ | ✓ | ✓ | 极低/零 |
| `get_paper_details` | ✓ | ✓ | ✓ | ✓ | 零 |
| `get_corpus_overview` | ✓ | | ✓ | ✓ | 零 |
| `search_papers` | ✓ | ✓ | | | 高 |
| `follow_citations` | | ✓ | | | 中 |
| `find_similar_papers` | | ✓ | | | 低 |
| `add_to_library` | ✓ | | | | 低 |
| `remove_paper` | | | ✓ | | 零 |
| `report_status` | | ✓ | | | — |
| `report_evaluation` | | | ✓ | | — |

### 4.4 `retrieve` 双模式设计

`query` 参数可选，行为自然分流：

```
有 query               → 语义搜索（按相关性排序）
有 query + paperIds     → 范围内语义搜索
无 query + 有 paperIds  → 全文阅读模式（按页码排序）
```

```typescript
retrieveParams = {
  query?: string,              // 可选：提供则语义搜索，不提供则全文阅读
  paperIds?: string[],         // 可选：限定范围 / 指定论文
  topK: number = 10,
  startPage?: number,          // 全文模式翻页
  endPage?: number,
}
```

**三种使用模式：**

```
// 1. 语义搜索（最常用，Research Agent + Evaluator + Writer）
retrieve({ query: "semaglutide MACE hazard ratio", topK: 10 })
  → 按相关性排序的 chunks（走 ANN+FTS+RRF）

// 2. 范围内搜索（在特定论文中找证据）
retrieve({ query: "study design randomization", paperIds: ["P1"], topK: 10 })
  → P1 内按相关性排序的 chunks

// 3. 全文阅读（细读某篇关键论文）
retrieve({ paperIds: ["P1"], topK: 50 })
  → P1 全文 chunks，按页码顺序（纯 SQL，零 API 调用）

// 4. 分页阅读（只看 Methods 部分）
retrieve({ paperIds: ["P1"], startPage: 3, endPage: 6, topK: 30 })
  → P1 第 3-6 页的 chunks，按页码顺序
```

**全文模式不走 ANN/FTS/RRF——纯 SQL 按页码排序，零 API 调用。** 这是只有本地全文语料库才能提供的能力——ChatGPT/Gemini Deep Research 没有持久化全文索引。

### 4.5 库管理工具

**`add_to_library(sourceWorkId)`** — Coordinator warm-up 专用：
- 从其他库复制论文到 DR 库
- 基于内容寻址存储：OCR 缓存命中 → ~3s/篇
- Coordinator 看过元数据后**有选择地**种子，不是机械 copy top-N

**`remove_paper(paperId, reason)`** — Evaluator 库管理专用：
- 从 DR 库删除低质量/无关论文
- `reason` 记录到 activity log（Layer 3 可回放：用户看到"Evaluator 删除了 Paper C: 预警期刊"）
- 删除后 Writer 的 retrieve 自动不会返回这些论文

### 4.6 `report_status` vs 旧 `report_findings`

```
旧方案（message-passing）：
  report_findings({ evidence: [{ objectId, content: "Table 2...", ... }] })
  ↑ 每条 evidence ~500 chars，20 条 = 10K tokens 在消息里

新方案（shared library）：
  report_status({ keyPaperIds: ["P1","P2","P3"], summary: "Found 3 RCTs" })
  ↑ ~200 tokens，evidence 数据留在库里
```

Research Agent 的输出变成纯粹的**任务状态报告**，不是数据传输。Evaluator 和 Writer 需要数据时自己 retrieve。

**Embedding 是隐式的：** Agent 不需要知道"先 embed 再搜索"——`search_papers` 入库时自动 embed，`retrieve` 搜索时自动用 embedding。就像人类不需要知道 Google Scholar 的索引算法。这遵循了 Anthropic 工具设计指南的核心原则：*"agents have limited context; tools should do computational heavy lifting inside the tool, not dump raw data for the agent to sift through"*。

### 4.7 与竞品的工具设计对比

| 竞品 | 工具 | 我们的对应 | 差异 |
|------|------|----------|------|
| OpenAI Deep Research | Web Search + Browser + Code Interpreter + File Parser | search_papers + retrieve + follow_citations | 他们搜 open web；我们搜学术 API + 已入库全文语料 |
| Gemini Deep Research | Web Search（深入站内导航） | search_papers（搜索+入库） + retrieve（站内搜索等价物） | 他们在线读网页；我们 OCR 全文入库后语义搜索 |
| GPT-Researcher | Crawler Agent | search_papers（集成下载+OCR） | 他们爬网页；我们走学术 API + PDF 全文 |
| Search-o1 | Bing Search + Jina Reader | search_papers + retrieve | 他们通用搜索；我们学术专用 |

**我们的关键差异：`retrieve` 搜索的是 OCR 后的全文 chunks，不是网页摘要。** 这意味着 agent 能找到论文 Table 2 里的具体 HR 数值，而不是 Abstract 里的笼统结论。

### 4.8 `report_evaluation` 与 `report_status` 作为终止信号

通过 tool calling 的 `arguments` 字段输出结构化数据，比让 agent "respond in JSON" + 解析自由文本可靠得多：

- Tool calling 的 arguments 天然是 JSON
- Zod schema 验证提供结构性保证
- 失败时可以 `forceReport`（追加 user message 要求 agent 交卷）
- `isTerminal: true` 提供干净的循环退出机制

---

## 5. 可追溯性架构

### 5.1 完整的追溯链

```
Writer 输出:
  "Semaglutide reduced MACE by 20% (HR 0.80, P<0.001) [1]"
                                                       │
  [1] ← evidence item in SynthesisInput               │
       ├─ objectId: "abc123"  ──────── → works 表 → 论文元数据
       ├─ chunkIndex: 42      ──────── → chunks 表 → 段落位置
       ├─ content: "Table 2..."  ───── → 原始 OCR 文本
       ├─ journal: "Nature Medicine"   → 期刊
       ├─ qualityLabel: "[Q1, IF=82.9, 2024]"  → 质量标签
       └─ chunkType: "table"           → 数据类型（表格）

  前端渲染:
    点击 [1] → 跳转到论文 → 定位到 page 8 → 高亮 Table 2
```

### 5.2 可追溯性是架构属性，不是 prompt 约束

如果让 agent 读全文然后"请引用原文"，依赖的是 LLM 的自律性（不可靠）。但如果 agent 只能通过 `retrieve` 获取证据：

1. **每条证据天然带 objectId + chunkIndex** — 可追溯性是结构性保证
2. **`report_findings` 的 Zod schema 要求这些字段** — 缺失则 parse 失败
3. **后端可以校验 content 是否与 DB 中的 chunk 匹配** — 第三道防线

---

## 6. Library-per-Research：三层可观测性

### 6.1 设计

每个 Deep Research 会话创建一个独立 library（复用现有 Library.ts，零代码改动）：

```typescript
const libraryId = `dr-${queryId}`;
createLibrary(libraryId, `DR: ${question.slice(0, 50)}`, question);
```

所有 `search_papers` / `follow_citations` 入库到这个 library，`retrieve` 只搜这个 library。

### 6.2 三层可观测性

```
Layer 1: Research Report（最终报告）
  → 每句话有 [ctx-N] 引用，点击跳转到 Layer 2

Layer 2: Evidence Library（论文库视图）
  47 found → 32 ingested → 18 cited
  ★ cited    SELECT Trial — Nature Med, Q1, IF=82.9
             └ 3 chunks cited: Table 2 (p.8), Results §3 (p.6), ...
  ○ ingested GLP-1 + blood pressure — Hypertension, Q2
             └ (searched but not selected)
  ✗ paywall  Liraglutide meta — Lancet, Q1
             └ [Abstract only]

Layer 3: Agent Activity Log（研究过程回放）
  Agent-1 (MACE outcomes):
   ├ search_papers(["GLP-1 MACE RCT"]) → 12 papers
   ├ retrieve("hazard ratio reduction") → 10 chunks
   ├ follow_citations(SELECT, refs) → +5 foundational RCTs
   └ report_findings → 8 evidence, confidence: high

  Evaluator: sufficient=false, gap: "no tirzepatide data"
  Agent-3 (gap fill): search_papers(["tirzepatide SURPASS"]) → ...
```

### 6.3 论文状态无需新增字段

| 状态 | 判定方式 | 现有数据 |
|------|---------|---------|
| found | works 记录存在 | `works.id` |
| ingested (full text) | embedding 完成 | `embeddingStatus = "ready"` |
| abstract only | 下载失败 | 无 fulltext chunks |
| cited | 在报告中被引用 | `contexts` 表有记录 |

通过 JOIN 即可算出每篇论文的状态。Library 本身就是研究过程的完整记录。

### 6.4 研究后操作

- **浏览**：打开研究 library，查看所有论文 + agent 过程
- **合并**：选择性导入 cited 论文到主 library
- **再查**：基于研究 library 的语料做后续查询
- **导出**：导出带完整引文的研究报告
- **删除**：清理空间

---

## 7. SSE 事件设计

### 7.1 事件列表

```typescript
type DeepResearchEvent =
  | { type: "dr_library_created"; data: { libraryId, displayName } }
  | { type: "dr_decomposed"; data: { subQuestions: string[] } }
  | { type: "dr_agent_start"; data: { agentId, subQuestion } }
  | { type: "dr_agent_tool"; data: { agentId, tool, detail } }
  | { type: "dr_agent_done"; data: { agentId, evidenceCount, confidence } }
  | { type: "dr_evaluation"; data: { sufficient, gaps, conflictCount } }
  | { type: "dr_progress"; data: { round, phase, agents?, gaps? } }
  // 复用现有:
  | { type: "answer_delta"; data: { text } }
  | { type: "answer"; data: { text } }
  | { type: "done"; data: {} }
```

### 7.2 前端消费

前端收到这些事件可以实时渲染三层视图：
- `dr_decomposed` → 显示子问题列表
- `dr_agent_tool` → 实时显示每个 agent 在做什么
- `dr_agent_done` → 更新 agent 状态卡片
- `dr_evaluation` → 显示评估结果 + 是否需要补搜
- `answer_delta` → 流式渲染最终报告

---

## 8. 成本模型

### 8.1 预算

```typescript
const DEFAULT_BUDGET = {
  maxTotalSteps: 50,       // 所有 agent 合计 tool call 次数
  maxStepsPerAgent: 15,    // 单个 agent 上限
  maxRounds: 2,            // 最多 2 轮（初始 + 1 次补搜）
};
```

### 8.2 成本估算

| 角色 | 调用次数 | 模型 | 估算成本 |
|------|---------|------|---------|
| Coordinator（warm-up + 拆解） | ~5-10 步 | pro | $0.05 |
| Research Agent × 3 | 各 ~10 步 | pro | 3 × $0.10 = $0.30 |
| Evaluator | ~5-10 步 | pro | $0.05 |
| Coordinator（re-decompose） | ~3 步 | pro | $0.02 |
| Writer | ~5-10 步 | pro（长输出） | $0.15 |
| **总计** | | | **~$0.50-1.00** |

**Token 效率提升（shared library 范式）：**

| 数据流 | Message-passing | Shared Library |
|--------|----------------|----------------|
| Research → Evaluator | 20 evidence × 500 chars = **10K tokens** | "Found 20 papers" = **200 tokens** |
| Evaluator → Writer | 重发精选 evidence = **8K tokens** | "28 papers curated" = **300 tokens** |
| Writer evidence | 在 prompt 中接收 = **8K tokens** | Writer 自己 retrieve = **0** |
| **Agent 间通信总计** | **~26K tokens** | **~500 tokens** |

### 8.3 成本控制机制

1. `MAX_STEPS_PER_AGENT = 15` — 单 agent 硬上限
2. `MAX_ROUNDS = 2` — 最多补搜一次
3. `AbortSignal` 贯穿全链路 — 用户可随时取消
4. 共享 OCR 信号量 — 避免并行 agent 过载外部服务

---

## 9. 跨库去重（前置依赖）

### 9.1 动机

Deep Research 为每个会话创建独立 library，跨库论文重复将成为常态。

### 9.2 方案

**内容寻址存储 + OCR 缓存**（详见 `2026-03-16-content-addressed-storage.md`）：

- PDF 按 SHA-256 contentHash 存储：`data/papers/<hash>.pdf`
- OCR 结果按 contentHash 缓存：`data/ocr-cache/<hash>/`
- Schema 零改动，向后兼容
- Chunks/embeddings 仍 per-library 独立（删库干净）

**效果：** 跨库入库从 60-120s 降至 ~3s（OCR 是瓶颈，缓存命中直接跳过）。

### 9.3 为什么不用引用式存储（documents 表）

| 维度 | 引用式 | 内容寻址（选定） |
|------|--------|----------------|
| 改动量 | ~500 行 + schema migration | ~50 行 |
| 删库 | 引用计数 + GC | `DELETE WHERE libraryId` |
| 节省 | 额外节省 ~1MB/篇 chunks | OCR 节省已覆盖 95% |
| 未来 SaaS | 需要完全不同的多租户架构 | 不影响迁移路径 |

### 9.4 PostgreSQL/Qdrant 迁移

即使未来换用 PostgreSQL + Qdrant，per-library chunks + libraryId 过滤是两个数据库都原生支持的标准模式。不需要为了换数据库改数据模型。

真正贵的两项（OCR + embedding API）都被 contentHash 缓存覆盖。S3 存储 $23/月 + Qdrant $30/月 的重复——引用式存储能省一半也就 $25/月，不值得引入引用计数复杂度。

如果未来做共享预加载语料库的 SaaS，那是完全不同的多租户架构（shared read-only corpus + private write layer），不是在现有模型上加 documents 表能解决的。现在预留这个抽象 = YAGNI。

---

## 10. LLM.ts 扩展：chatWithTools

### 10.1 为什么独立模块而非修改 LLM.ts

现有 `streamChat` 返回 `AsyncGenerator<string>`（纯文本流），用于 answer 生成和 query planning。Tool calling 需要的是非流式、结构化的响应（tool_calls 数组）。两种模式的返回类型不同，放在同一模块会让接口变混乱。

新增 `LLMTools.ts` 作为独立模块，导出 `chatWithTools()`。

### 10.2 三 provider 格式差异

| 维度 | OpenAI | Anthropic | Gemini |
|------|--------|-----------|--------|
| Tool 定义 | `tools: [{ type: "function", function: { name, description, parameters } }]` | `tools: [{ name, description, input_schema }]` | `tools: [{ functionDeclarations: [{ name, description, parameters }] }]` |
| Tool call 在响应中 | `message.tool_calls[{ id, function: { name, arguments } }]` | `content[{ type: "tool_use", id, name, input }]` | `parts[{ functionCall: { name, args } }]` |
| Tool result 回填 | `{ role: "tool", tool_call_id, content }` | `{ role: "user", content: [{ type: "tool_result", tool_use_id, content }] }` | `{ role: "user", parts: [{ functionResponse: { name, response } }] }` |
| 特殊要求 | — | tool_result 必须在 user message 内 | functionResponse.name 必须匹配 functionCall.name |

**Anthropic 最特殊**：tool_result 不是独立的 message role，而是嵌套在 user message 的 content 数组里。连续的 tool results 需要合并到同一个 user message。

**Gemini 的陷阱**：`functionResponse.name` 必须与前面的 `functionCall.name` 匹配，否则 API 报错或 hallucinate。ChatMessage 的 tool role 必须携带 `name` 字段。

### 10.3 统一抽象

```typescript
// 统一的输入/输出接口
chatWithTools(messages: ChatMessage[], tools: ToolSpec[], config: LlmProvider): Promise<LlmToolResponse>

// 内部按 config.provider 分发到三个适配函数
// 每个适配函数 ~50 行（消息格式转换 + 响应解析）
// 通过 Zod schema 验证 LLM 响应（llmToolResponseSchema.parse）
```

---

## 11. 实现清单

详细的逐步实施计划见 `2026-03-16-phase-8-deep-research.md`（11 个 tasks，~900 行新代码）。

### 新增文件

| 文件 | 行数 | 职责 |
|------|------|------|
| `src/Types/DeepResearch.ts` | ~120 | 全部 Zod schemas（含 report_status, corpus_overview, tool params） |
| `src/Providers/LLMTools.ts` | ~250 | chatWithTools — 三 provider native tool calling 适配 |
| `src/Services/Query/DeepResearch/Orchestrator.ts` | ~150 | 多 agent 编排 + Coordinator agent 循环 + re-decompose |
| `src/Services/Query/DeepResearch/ResearchAgent.ts` | ~100 | Research sub-agent 的 tool-calling 循环 |
| `src/Services/Query/DeepResearch/Tools.ts` | ~200 | 9 个工具定义 + execute 分发 + 按角色工具集 |
| `src/Services/Query/DeepResearch/Evaluator.ts` | ~100 | Evaluator agent（tool-calling：retrieve + remove + report） |
| `src/Services/Query/DeepResearch/Writer.ts` | ~100 | Writer agent（tool-calling：retrieve + details + 流式写作） |
| `src/Services/Query/DeepResearch/Prompts.ts` | ~200 | 4 角色 system prompt |
| `src/Services/Query/DeepResearch/CrossLibraryRetrieval.ts` | ~50 | 跨库 ANN+FTS 检索 |

### 修改文件

| 文件 | 改动 |
|------|------|
| `src/Types/Settings.ts` | llmRoles 新增 `deepResearch` |
| `src/Types/Query.ts` | searchMode + SSE 事件类型 |
| `src/Routes/Queries.ts` | 路由分发 |

### 新增依赖

- `zod-to-json-schema`：Zod schema → JSON Schema 转换（供 LLM tool calling 的 `parameters` 字段）

---

## 12. Benchmark 选型：DeepResearch-Bench-II

### 12.1 选择理由

**Benchmark：** [DeepResearch-Bench-II](https://agentresearchlab.com/benchmarks/deepresearch-bench-ii/index.html)（USTC-CMI, [arXiv 2601.08536](https://arxiv.org/abs/2601.08536)）

- 132 个专家撰写的研究任务，9,430 条原子性评分标准（rubric items）
- 三维度评估直接对齐 CiteMine 管线：
  - **InfoRecall**（信息检索）→ SearchDispatch + OnlineSearch + Ingestion
  - **Analysis**（分析综合）→ Research Agents + Evaluator 多轮协作
  - **Presentation**（报告呈现）→ Writer 结构化报告输出
- LLM-as-judge（Gemini）自动评估，rubric pass rate 可复现
- 排行榜可直接对比：GPT-o3 Deep Research (45.4%), Gemini-3-Pro (44.6%), 小艺 DeepResearch (46.9%)

**关键验证：** 排行榜上学术专精 agent（华为小艺 DeepResearch）InfoRecall 达 43.9%，与通用 web 搜索系统（GPT-o3 40.0%, Gemini-3-Pro 39.1%）在同一档次，证明学术 API 语料（S2/OpenAlex/CrossRef）不是信息检索维度的瓶颈。

### 12.2 目标分数

| 维度 | 目标 | 理由 |
|------|------|------|
| InfoRecall | 35-40% | 与 GPT-o3/Gemini 持平，受限于学术 API 覆盖面 |
| Analysis | 50%+ | 多 agent 深度分析 + reranker 精排是 CiteMine 核心优势 |
| Presentation | 85%+ | Writer 按模板生成结构化报告，此维度竞品普遍 85-93% |
| Total | 42-47% | 进入排行榜前五 |

### 12.3 补充指标：引用精确度

DeepResearch-Bench-II 不评估 evidence provenance（引用追溯性），但这是 CiteMine 的核心差异化。需自建补充指标：

- **引用存在率**：报告中 [ctx-N] 引用是否全部对应 library 中的真实 chunk
- **引用准确率**：[ctx-N] 引用的 chunk 内容是否支持其所附的事实声明
- **来源多样性**：引用论文的期刊/年份分布是否合理

评估方法：LLM-as-judge（与 benchmark 主评估使用不同 provider，避免自评偏差）。

### 12.4 评估流程

1. 下载 `tasks_and_rubrics.jsonl`（132 个任务）
2. 对每个任务运行 `POST /api/queries { searchMode: "deep_research" }`
3. 导出 Writer 输出为 Markdown 文件
4. 提交给 DeepResearch-Bench-II 评估管线（`uv run python run_evaluation.py`）
5. 聚合分数（`aggregate_scores.py` → CSV）

**数据集：** [HuggingFace muset-ai/DeepResearch-Bench-II-Dataset](https://huggingface.co/datasets/muset-ai/DeepResearch-Bench-II-Dataset)

---

## 13. 未来演进方向（不在 Phase 8 范围内）

| 方向 | 说明 | 何时做 |
|------|------|--------|
| 引用链可视化 | 画出论文间的引用图谱 | 前端开发时 |
| 研究 library 合并 | 将 cited 论文导入主 library | 前端开发时 |
| 成本追踪 | 记录每次 deep research 的 API 成本 | LLM provider 支持 usage 返回时 |
| 多轮对话 | 基于已有研究结果追问 | 验证单轮效果后 |
| 自定义 agent 数量 | 用户控制 agent 并行度和步数上限 | 积累使用数据后 |

---

## 参考文献

### 竞品与产品

1. OpenAI. "Introducing deep research." 2025-02-02. https://openai.com/index/introducing-deep-research/
2. Google. "Build with Gemini Deep Research." 2025. https://blog.google/innovation-and-ai/technology/developers-tools/deep-research-agent-gemini-api/
3. Google AI. "Gemini Deep Research Agent — API Docs." https://ai.google.dev/gemini-api/docs/deep-research
4. OpenAI. "Introduction to deep research in the OpenAI API." https://developers.openai.com/cookbook/examples/deep_research_api/
5. Perplexity AI Deep Research. Data Studios analysis, 2025-10. https://www.datastudios.org/post/perplexity-ai-deep-research-how-it-works-limitations-and-use-cases-for-professionals
6. Zoneraich, J. "How OpenAI's Deep Research Works." PromptLayer Blog, 2025-10-17. https://blog.promptlayer.com/how-deep-research-works/

### 开源实现

7. Elovic, A. GPT-Researcher. https://github.com/assafelovic/gpt-researcher
8. Together AI. "Open Deep Research." 2025. https://www.together.ai/blog/open-deep-research
9. LangChain-AI. open_deep_research (LangGraph). https://github.com/langchain-ai/open_deep_research
10. Zechner, M. Pi-mono. https://github.com/badlogic/pi-mono

### 学术论文

11. Singh, A. et al. "Agentic Retrieval-Augmented Generation: A Survey on Agentic RAG." arXiv:2501.09136, 2025.
12. Li, X. et al. "Search-o1: Agentic Search-Enhanced Large Reasoning Models." EMNLP 2025. arXiv:2501.05366.
13. "MA-RAG: Multi-Agent Retrieval-Augmented Generation." arXiv:2505.20096, 2025.
14. Haddaway, N. et al. "Citationchaser: A tool for transparent and efficient forward and backward citation chasing in systematic searching." Res Synth Methods, 2022; 13(4):533-45.
15. Baban et al. "Optimizing Retrieval-Augmented Generation with Multi-Agent Hybrid Retrieval." GenAI RecP 2025.

### Benchmark

16. Li, R. et al. "DeepResearch Bench II: Diagnosing Deep Research Agents via Rubrics from Expert Reports." arXiv:2601.08536, 2026. https://agentresearchlab.com/benchmarks/deepresearch-bench-ii/index.html

### 行业最佳实践

17. Anthropic Engineering. "Writing effective tools for agents — with agents." 2025-09-11. https://www.anthropic.com/engineering/writing-tools-for-agents
18. Anthropic Engineering. "Introducing advanced tool use on the Claude Developer Platform." 2025-11-24. https://www.anthropic.com/engineering/advanced-tool-use
19. Anthropic @ AWS re:Invent 2025. "What Anthropic Learned Building AI Agents in 2025." AIM277.
