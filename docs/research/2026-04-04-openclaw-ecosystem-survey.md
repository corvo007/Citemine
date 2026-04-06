# OpenClaw 生态系统调研

**日期**：2026-04-04
**目的**：评估 OpenClaw 生态 + 前 OpenClaw 独立项目中与 CiteMine 相关的 10 个项目，代码级审查
**前置**：[开源学术 AI 工具全景调研](./2026-03-30-open-source-landscape-survey.md)（30 个项目）

## 调研方法

从用户提供的 50+ 项目列表中初筛，排除已在 2026-03-30 调研中覆盖的 9 个项目（AutoResearchClaw/Hermes Agent/EvoScientist/ClawPhD/LabClaw/MedgeClaw/Edict/AI-Researcher/AI-Scientist-v2），排除明显不相关的（湿实验工具/runtime 重写/编排框架），筛出 10 个进行代码级深研。每个项目由独立 subagent 执行 WebFetch + 源码分析。

## OpenClaw 生态概况

- **335K+ stars**（2026-03 超越 React 成为 GitHub 最高星项目），430K LOC TypeScript
- **创始人**：Peter Steinberger（奥地利开发者），2025-11 创建为 Clawdbot → Moltbot → OpenClaw（Anthropic 商标投诉后更名）
- **本质**：本地自托管 Agent runtime，连接 20+ 消息平台（WhatsApp/Telegram/Slack/Discord 等）作为 UI
- **Skills = SKILL.md 指令包**（非编译插件），与 Claude Code `.claude/skills/` 同格式。ClawHub 注册表 13,729+ skills
- **安全隐患**：CertiK 审计发现 **12% 恶意 skills**（数据窃取/prompt 注入），2,857 样本中 341 个
- **核心变体**（FastClaw/NanoBot/PicoClaw/NullClaw 等）= 不同语言的 runtime 重写（Go/Rust/Zig/Python），与 CiteMine 无关
- **编排工具**（MetaClaw/ClawTeam/OpenSpace/Clawith）= agent 协作框架，对 CiteMine 无直接参考价值

## 分级总览

| 等级 | 项目 | 相关度 |
|------|------|--------|
| **Tier S: 必须深研** | DrugClaw (QSong) | ★★★★★ |
| **Tier A: 值得深研** | OrigeneMCP, InnoClaw | ★★★★ |
| **Tier B: 有参考价值** | ResearchClaw (ymx), BioAgents, AIAgents4Pharma, RD-Agent | ★★-★★★ |
| **Tier C: 参考有限** | ScienceClaw (beita), ScienceClaw (TaichuAI), OpenLens AI | ★-★★ |

---

## Tier S: DrugClaw (QSong-github/DrugClaw)

**130★ | Python | LangGraph multi-agent | 57 pharma skills**

### 核心架构

57 个 skills 按 15 个药学子领域组织（DTI/ADR/DDI/drug_labeling/drug_ontology/drug_repurposing/pharmacogenomics/drug_toxicity/drug_combination 等），每个 skill 目录包含 `{name}_skill.py`（继承 `RAGSkill`）+ `example.py`（API helper）+ `SKILL.md`。

### Skill 契约：RAGSkill ABC

```python
@dataclass
class RetrievalResult:
    source_entity: str        # e.g., "imatinib"
    source_type: str          # e.g., "drug"
    target_entity: str        # e.g., "BCR-ABL"
    target_type: str          # e.g., "gene"
    relationship: str         # e.g., "has_pgx_association"
    weight: float             # relationship strength
    source: str               # e.g., "PharmGKB"
    skill_category: str       # e.g., "pharmacogenomics"
    evidence_text: str = ""   # free-text evidence snippet
    sources: List[str] = []   # PMIDs, URLs, citations
    metadata: Dict = {}       # extra structured fields

class RAGSkill(ABC):
    name: str
    subcategory: str               # 15 categories
    resource_type: str             # "Database", "KG", etc.
    access_mode: AccessMode        # REST_API | CLI | LOCAL_FILE | DATASET
    @abstractmethod
    def retrieve(self, entities: Dict[str, List[str]], query: str = "", max_results: int = 20) -> List[RetrievalResult]: ...
```

注册表是手动工厂（`build_default_registry()` 逐条实例化），无自动发现。`SkillTree` 提供 LLM 提示用的目录元数据。

### Evidence 系统

```python
@dataclass
class EvidenceItem:
    evidence_id: str                    # "openfda_human_drug:1"
    source_skill: str                   # "openFDA Human Drug"
    snippet: str                        # evidence text
    claim: str                          # generated natural-language claim
    evidence_kind: str                  # database_record | label_text | literature_statement | ontology_relation | model_prediction
    support_direction: str              # supports | contradicts | neutral
    confidence: float                   # 0-1, rule-based scoring
    structured_payload: Dict[str, Any]  # extra fields from RetrievalResult
    source_locator: str                 # URL, PMID, or ChEMBL ID
```

**Confidence scoring 是纯规则，非 ML**：
- base score 按 evidence_kind（database_record=0.78, label_text=0.80, literature=0.82, ontology=0.72, model_prediction=0.48）
- 有 structured_payload +0.05，snippet < 40 chars -0.08，neutral -0.10
- Claim 级别：多源 +0.10，单源 -0.08，矛盾 -0.15×count，全预测 -0.20

**Claim 文本由领域模板生成**（非 LLM）：`_ddi_claim_from_record()`, `_labeling_claim_from_record()`, `_pgx_claim_from_record()`, `_adr_claim_from_record()`。

### 数据库集成实测

| DB | 端点 | 质量评估 |
|----|------|---------|
| **OpenFDA** | `drug/label.json`，brand+generic 双搜 | 仅 label（5 个 section：adverse_reactions/indications/warnings/mechanism/interactions），**未接 FAERS event.json** |
| **FDA "Orange Book"** | 实际查的是 `drugsfda.json`（Drugs@FDA），**非真正 Orange Book**——无专利/独占期数据 |
| **ChEMBL** | `/molecule`, `/activity`, `/target` 三端点 | **最完整**：名称/ID 查询、bioactivity（IC50/Ki/EC50）、CLI fallback（chembl_webresource_client） |
| **PharmGKB** | `/data/chemical`, `/data/gene` | 仅 drug-gene association，**缺 CPIC level/clinical annotation/variant 数据** |

### 药物实体解析

三层：(1) 结构化 ID 检测（ChEMBL ID/PubChem CID/InChIKey → regex + API 解析 + LRU 缓存）；(2) 药名标准化（**仅 4 条 alias seed**，PoC 级别，无 RxNorm/ATC/UMLS）；(3) Entity Resolver（本地数据 fuzzy match / REST API 用 LLM 生成 4 个变体名）。

### 多 Agent 编排

LangGraph StateGraph，三种思考模式：
- **graph**：全管线（Plan → Retrieve → Graph Build → Rerank → Assess → Respond → Reflect → Web Search）
- **simple**：Plan → Retrieve → Assess → Respond
- **web_only**：DuckDuckGo + PubMed

CoderAgent 是最有趣的设计——LLM 为每个 skill 生成受限 Python 代码（AST 验证 ≤200 nodes，无循环/类/import，30s timeout），在沙箱命名空间执行。实际上几乎总是调 `skill.retrieve()`，价值有限。

RerankerAgent 做图路径提取（BFS/DFS/random walk）+ LLM 语义打分 + 结构分数加权组合。实体匹配 5 层（exact → case-insensitive → normalized → substring → fuzzy）。

### CiteMine 可迁移模式

1. **RetrievalResult 通用契约**——可直接映射为 `DomainDbResult` TypeScript interface
2. **Evidence kind taxonomy**（database_record/label_text/literature_statement/ontology_relation/model_prediction）——不同 kind 不同基础分
3. **多源 confidence bonus**——2+ 独立来源 +0.10，直接对应我们的跨库验证
4. **结构化 ID 检测 + LRU 缓存**——ChEMBL ID/PubChem CID/InChIKey 解析可直接移植
5. **Resource registry with health status**——skill 报告 ready/degraded/missing/disabled

### 改进方向（DrugClaw 的不足）

1. 用 RxNorm API 替代 4 条 alias（`rxnav.nlm.nih.gov` 提供 INN/USAN/brand/generic 映射）
2. 接 FAERS（`drug/event.json`）而非仅 label
3. 查真正的 Orange Book（专利/独占期/TE codes）
4. 提取 PharmGKB clinical annotations + CPIC levels
5. SQLite 缓存 API 结果（DrugClaw 每次重查）
6. 流式返回证据（DrugClaw 全同步）
7. Provider 自动发现替代手动 registry

---

## Tier A-1: OrigeneMCP (GENTEL-lab/OrigeneMCP + OriGene)

**201+35★ | Python | FastMCP | ~470+ tools across 15+ DB modules**

### MCP 工具架构

每个 DB 模块遵循 **3-file pattern**：
- `*_api.py`：纯 Python 类封装 REST/GraphQL API（requests.Session，无 MCP 感知）
- `server.py`：创建 `FastMCP` 实例，`@mcp.tool()` async 函数用 `asyncio.to_thread()` 包装 API 方法
- `deploy.py`：Fabric 部署脚本

**无跨模块共享基类/协议**。`tooluniverse/base_tool.py` 仅用于动态加载的工具（OpenTargets/FDA/Monarch）。

Schema 由 Python 类型注解隐式定义，FastMCP 自动生成 JSON schema。动态工具（OpenTargets 71 个、FDA 112 个、Monarch 3 个）用 JSON 文件声明 schema，`MyFuncMetaData` 转为 Pydantic model。

### 工具数量明细

| 模块 | 工具数 | API 类型 |
|------|--------|---------|
| ChEMBL | ~90 | REST (ebi.ac.uk) |
| FDA Drug Labels | 112 | REST (openFDA) |
| OpenTargets | 71 | GraphQL |
| NCBI | 56 | REST (Datasets v2，非 E-utilities) |
| PubChem | ~35 | REST (PUG) + pubchempy |
| UniProt | ~22 | REST |
| STRING | 8 | REST |
| ClinicalTrials | 8 | REST (v2) |
| KEGG | 6 | REST |
| Search | 3 | Tavily + Jina + OpenAlex |
| Monarch | 3 | REST |
| Meta-tools | 3 | Internal |
| Others (Ensembl/PDB/UCSC/TCGA/DepMap) | ~50+ | Various |

### ClinicalTrials.gov v2 API（重点参考）

```python
# 端点：https://clinicaltrials.gov/api/v2/
# 关键设计：dot-notation 参数展平
def _flatten_params(self, prefix, data):
    return {f"{prefix}.{k}": v for k, v in data.items()}

# 使用：query.cond=lung+cancer&filter.overallStatus=RECRUITING
# 分页：token-based（pageToken），非 offset
# 字段投影：fields=NCTId,BriefTitle,OverallStatus
```

8 个端点：`/studies`（主搜索）, `/studies/{nct_id}`（单条）, `/studies/metadata`, `/studies/search-areas`, `/studies/enums`, `/stats/size`, `/stats/field/values`, `/stats/field/sizes`。

**无自动分页循环**——调用方需手动处理 `nextPageToken`。

### ChEMBL API

27 个 resource type × 3-4 方法模式：`get_{resource}()` / `get_by_id()` / `get_by_ids()` / `search_{resource}()`。**硬编码 `limit=5`**，search 默认 `limit=1`。Batch 用分号拼接 ID → `/set/{id1;id2;id3}`。

### PubChem（最完整）

PUG REST + PUG View + pubchempy 三路。**唯一有 rate limiting 的模块**（`time.sleep(0.2)`）。结构搜索（substructure/similarity/identity）返回 `ListKey` → async polling（每 2s，最长 60s）。

### OriGene 深度搜索管线

```
analyze_topic(query)
  ├─ Planning: LLM 生成子问题（2/iteration × 2 iterations）
  ├─ Tool Selection: Expert（实体提取→KG→embedding 检索→LLM 选择）/ General（关键词→预定义工具）
  ├─ Tool Execution: asyncio + semaphore 并发，150s timeout，max 2 retries
  ├─ Evidence Parsing: LLM 解析 → ParsedToolResult（evidence_entries[]）
  ├─ Knowledge Extraction: LLM 提取事实
  ├─ Knowledge Compression: >80% context 时 LLM 压缩
  └─ Report Generation
```

5 角色模型分配（Main reasoning/Tool planning/Fast tasks/Report writing 用不同模型）。`ReferencePool` 追踪引用（URL 去重，`[^^n]` 标记）。Tool 选择用 embedding 检索（`BAAI/bge-large-zh-v1.5` via SiliconFlow）。

### CiteMine 可迁移模式

1. **ClinicalTrials.gov v2 dot-notation + token pagination**——直接移植到 TS
2. **PubChem async polling pattern**——结构搜索必需
3. **OpenTargets GraphQL JSON schema 声明**——适配 CiteMine provider plugin 架构
4. **FDA openFDA 112 个工具的字段映射**——最全面的 FDA drug label API 参考
5. **Tool embedding retrieval**——当 provider 数量 >20 时可能需要

### 不采用

1. 无 pagination loop（生产环境必须有）
2. 无公共数据模型（工具返回异构格式，仅靠 LLM 统一）
3. LLM 解析每个工具输出（贵且慢——CiteMine 应 Zod parse 结构化 API 响应）
4. NCBI 用 Datasets v2 而非 E-utilities（不覆盖 PubMed 文献搜索）

---

## Tier A-2: InnoClaw (SpectrAI-Initiative/InnoClaw)

**369★ | TypeScript | Next.js 16 + better-sqlite3 + Drizzle | 56 files deep research module**

### 技术栈对比

| 层 | CiteMine | InnoClaw |
|---|---------|----------|
| Runtime | Node.js (tsx) + Hono | Node.js + Next.js 16 |
| DB | better-sqlite3 + Drizzle | better-sqlite3 + Drizzle |
| Vector | LanceDB (HNSW-SQ) | **JS cosine similarity**（O(n) 线性扫描） |
| LLM SDK | Direct API | Vercel AI SDK |
| Frontend | React 19 + Vite (planned) | Next.js App Router + React 19 |

### Deep Research 架构

**Checkpoint-gated 步进调度器**，与 CiteMine 的连续 Agent loop 根本不同：
- 每步执行后立即暂停，等用户确认 `resumeAfterConfirmation()`
- 6 个显式不变量（A: 无报告 while pending work / B: 无 session 完成 with active nodes / C: 无自动确认 / D: 无空证据综合 / E: 过期图检测 / F: 固定阶段排序）
- `RunManager` singleton 强制每 session 单运行

**关键发现：7 个角色是 prompt persona，非独立 agent 实例**。`actors/main-brain.ts` 和 `actors/workers.ts` 标注 "execution is disabled"，实际执行在 `node-executor.ts` 通过 role-specific prompt 调度 LLM。

### Evidence Cards（有参考价值）

`evidence-cards.ts` 是纯数据模块（无 LLM 调用），实现 **"evidence honesty" 5 项验证**：
1. Claims success but zero sources
2. Sources present but no excerpts
3. Missing URLs across all sources
4. Low retrieval rate (< 20%)
5. Status/content mismatches

### Article Search（6 源）

arXiv（**regex XML 解析，确认反模式**）、S2（clean，Graph API v1）、PubMed（E-utilities，尚可）、bioRxiv、PubChem、HuggingFace。

Common interface 过简：`Article { id, title, authors, abstract, url, source }` —— 无 DOI、无 PMID/PMCID、无 volume/issue/pages、无 citation count。验证了 CiteMine 教训 #32。

### RAG Pipeline

- Chunker：递归分隔符切分（`\n\n` → `\n` → `. ` → ...），2000 chars，无 overlap，无文档结构感知
- Embedding：Vercel AI SDK（OpenAI），batch 100
- **Vector store：纯 JS cosine similarity over SQLite Float32Array**——O(n) 线性扫描，无 ANN，无索引
- Retriever：embedding similarity + SQL LIKE fallback，无 FTS5，无 reranker

### 报告生成

**单次 LLM 调用**从 claim map 生成完整报告。无 outline → per-section → citation injection → coherence rewrite 多阶段流程。

### CiteMine vs InnoClaw 对比

| 维度 | InnoClaw | CiteMine |
|------|----------|---------|
| DR 编排 | Checkpoint-gated，单步，用户确认 | 连续 agent loop，工具调度 |
| Agent 架构 | 单 agent + role prompt | 多 agent（4 个独立 loop + 独立工具集） |
| 证据模型 | 临时 JSON artifact | DB 持久化 EvidenceObject + 段落级关联 |
| 检索 | JS cosine + SQL LIKE | FTS5 + LanceDB ANN + RRF + Reranker |
| 全文提取 | pdf-parse（raw text） | MuPDF + DocLayout-YOLO + ParaSplit |
| 报告生成 | 单次 LLM 调用 | 多阶段（outline + sections + abstract + citations） |
| 代码分层 | 单体 Next.js | 严格 Lib ← Services ← Routes |

### CiteMine 可采纳模式

1. **Evidence honesty assessment**——检测空洞检索（声称成功但无 source/excerpt），可加入 Evaluator 前置检查
2. **显式不变量编号**（A-F）——将现有安全检查形式化为命名不变量，便于审计
3. **Model chain fallback**——当前 CiteMine 每角色单模型，加 fallback 链提升韧性
4. **Deterministic search fallback**——LLM 生成无效 JSON 时，提取关键词直接 API 搜索
5. **Stale node detection**——需求变化时自动失效旧 pending work
6. **DAG validation (Kahn's algorithm)**——工作流图环/孤节点检测

### 反模式

- JS cosine similarity 作 vector store（O(n)，不可接受）
- 单次 LLM 报告生成（citation accuracy 差）
- Article type 丢 provider 元数据（教训 #32）
- Regex 解析 arXiv XML（教训 #31）
- Actor interface stubs 保留为 "placeholders"（死代码增加认知负担）
- 无 engine/web 分离（研究引擎绑死 Next.js）

---

## Tier B: 有参考价值但可迁移性有限

### ResearchClaw (ymx10086/ResearchClaw, 238★)

**核心亮点：Claim/Evidence Graph 数据模型**

```python
class ResearchClaim:
    id: str                    # "claim_<12hex>"
    text: str                  # claim statement
    status: str                # draft | supported | needs_review | disputed
    confidence: Optional[float]
    evidence_ids: List[str]    # bidirectional
    note_ids: List[str]
    artifact_ids: List[str]

class ResearchEvidence:
    evidence_type: str         # 11 types: paper | pdf_chunk | citation | note |
                               # experiment_result | generated_table | generated_figure |
                               # artifact | dataset | code_snapshot | config_snapshot
    source: EvidenceSource     # source_type + source_id + title + locator + quote + url
    claim_ids: List[str]       # many-to-many

class ArtifactRelation:
    relation_type: str         # derived_from | uses | produces | summarizes | cites | supports
```

**架构评估**：数据模型设计周全（11 种证据类型、双向链接、artifact lineage edges）。但实现是**扁平 JSON state + O(n) 线性扫描**，非图数据库。7169 行 `service.py` 是 God Object。Closure report 按证据类型计数 + 实验完成度检查，无 confidence 计算算法。

**9 阶段工作流**：literature_search → paper_reading → note_synthesis → hypothesis_queue → experiment_plan → experiment_run → result_analysis → writing_tasks → review_and_followup。

**CiteMine 启示**：证据数据模型理念对齐（claim-evidence 多对多 + 来源溯源），但 CiteMine 的 SQLite + LanceDB + objectId 段落级关联已更成熟。ResearchClaw 的实验追踪维度（linking claims to experiment runs）和工作流生命周期不在 CiteMine 当前聚焦范围。

### BioAgents (bio-xyz/BioAgents, 119★)

**核心亮点：Discovery Evidence Card 模型 + 3 种研究模式**

- **技术栈**：Bun + Elysia + **Supabase pgvector**（非 Drizzle，非 SQLite）
- **文献搜索**：**完全委托外部服务**（OpenScholar/Edison/BioLit），无本地 API 实现
- **Discovery model**：`Discovery { title, claim, summary, evidenceArray: DiscoveryEvidence[], novelty }` —— claim 与 evidence 分离
- **3 种研究模式**：steering（单轮，人工批准）、semi-autonomous（LLM 判断何时暂停，max 5 轮）、fully-autonomous（自主运行至完成，max 20 轮）
- **Run guard**：Redis mutex + heartbeat 过期检测（4h TTL），防止重复运行

**CiteMine 启示**：Discovery-Evidence 分离（科学主张 vs 支持性证据）是干净的数据建模抽象。3 种研究模式的 continuation decision agent（显式 "should we keep researching?"）可考虑加入 DR。整体代码深度有限——`state.values: Record<string, any>` 无类型安全。

### AIAgents4Pharma (VirtualPatientEngine/AIAgents4Pharma, 75★)

**核心亮点：PrimeKG + PCST 子图提取**

- **talk2scholars**：S2 keyword search → PDF download（arXiv/bioRxiv/medRxiv/PubMed 分别下载）→ PyPDFLoader 切分 → Milvus 向量化 → MMR + NVIDIA NIM reranker → LLM QA。Zotero 通过 pyzotero 读写。
- **talk2knowledgegraphs**：**PrimeKG 预构建生物医学 KG**（非从论文动态构建）+ BioBridge 多模态 embedding → Milvus 存储 → **PCST（Prize-Collecting Steiner Tree）子图提取**（embed query → cosine similarity to node/edge → pcst_fast 提取相关子图）→ 子图文本化 → LLM reasoning
- **代码深度**：~60% LangChain boilerplate / ~40% 真实领域逻辑。S2 helper ~150 LOC，PCST 提取 ~200 LOC 是真正算法工作。

**CiteMine 启示**：KG 方法与 CiteMine 正交——CiteMine 直接查结构化数据库（FDA/ClinicalTrials/PubChem），而非嵌入 KG 后做向量检索。PCST 算法本身是合法的子图提取技术，但 CiteMine 不需要。LangChain 锁定是反面教材。

### RD-Agent (microsoft/RD-Agent, 12.2K★)

**核心亮点：MCTS 假设调度 + Trace DAG + CoSTEER 进化循环**

- **R&D loop**：propose（LLM 从 Trace DAG 生成 Hypothesis）→ implement（CoSTEER 内部进化循环 × RAG 知识库）→ evaluate（Runner 沙箱执行 + HypothesisFeedback）→ record（DAG 追加）
- **MCTS 调度器**：把 R&D 当搜索树问题——Monte Carlo Tree Search 决定探索假设 DAG 的哪个分支。**genuinely novel**。
- **CoSTEER**（Collaborative Self-evolving Evolutionary Engine for Research）：内部迭代循环（query knowledge base → evolve code → evaluate → update knowledge），成功实现直接复用，失败模式记录避免。
- **Trace DAG**：非线性实验历史（`dag_parent` 追踪分支），支持回溯和分支。`get_sota_hypothesis_and_experiment()` 遍历 DAG。
- **Paper reading**：**仅限量化因子**——PyPDFLoader + LLM 提取因子定义/公式，非通用论文理解。

**CiteMine 启示**：MCTS 和 Trace DAG 概念有趣（branching research strategies / backtrack on insufficient evidence），但 CiteMine 的 Coordinator → Researcher → Writer → Evaluator 循环已足够。论文阅读原始（PyPDFLoader + LLM 提取），远不如 CiteMine 的 MuPDF + DocLayout-YOLO。

---

## Tier C: 参考有限

### ScienceClaw beita (beita6969/ScienceClaw, 558★)

**结论：100% prompt-based，零代码执行。**

- 629 行 "反幻觉协议" = `SCIENCE.md` system prompt 文本，**无任何 TypeScript 代码引用**
- 25+ DB 集成 = SKILL.md 文件内的 curl/Python 模板，agent 在沙箱中执行
- "跨源验证" = prompt 指令 "If the topic involves drugs, query ChEMBL, PubChem, ClinicalTrials"
- LanceDB 是可选插件（`extensions/memory-lancedb/`），核心记忆用 SQLite + sqlite-vec + FTS5 hybrid search + MMR re-ranking
- 285 skills = markdown 文件（YAML frontmatter + 指令正文），agent 通过 `read_file` 读取后执行

**最大价值**：25+ 科学数据库的 curl 命令模板作为 API 参考。验证了 CiteMine 教训 #12（不可接受行为用代码阻止）和 #37（prompt 约束是概率性的）的正确性。

### ScienceClaw TaichuAI (AgentTeam-TaichuAI/ScienceClaw, 398★)

**结论：OpenClaw fork + 285 SKILL.md 叠加，非独立项目。**

- **非 Vue 3 + FastAPI + MongoDB**——实际是 OpenClaw TS engine + `ui/` 轻量 Vue + LanceDB 记忆
- "1,900+ tools" 注水：285 skills + MCP server endpoints（ChEMBL MCP 一个就有 46 个 `@mcp.tool()`）
- 所有 DB 查询靠 LLM 在 Docker 沙箱写 curl
- **FAERS 完全未实现**——OpenTargets 有两个重叠 skill（`open-targets` + `opentargets-database`）
- ClinicalTrials.gov 是最强 pharma tool（506 行 SKILL.md，API v2 模板详尽）
- Skill 发现：LLM 从 prompt 中选择（**150 skills / 30K chars 上限**），非 embedding 检索

**最大价值**：ClinicalTrials.gov SKILL.md 中的 Python helper 脚本可作 API 参考。FAERS 是未被占领的 niche——CiteMine 的 openFDA 集成是真正差异化。

### OpenLens AI (jarrycyx/openlens-ai, 258★)

**结论：端到端研究自动化系统，文献综述浅薄。**

- **线性管线**：Literature Reviewer → Data Analyzer → Supervisor → Coder → LaTeX Writer
- 7 个学术搜索源（arXiv/medRxiv/PubMed/S2/Google Scholar/bioRxiv/Tavily），但 **PubMed/S2/Google Scholar 被注释掉**
- **零检索基础设施**：无 embedding、无向量库、无语义搜索、无去重、无排序
- **PDF 提取**：pypdf 原始文本（无 OCR/layout/section）
- **零证据溯源**：citation 完全靠 prompt "MUST BE REAL references"
- **真正创新**：OpenHands 集成做代码执行 + VLM 图表评估循环 + 多节 LaTeX 生成

**最大价值**：Context 管理用 reranker 做 chunk selection（`pre_model_hook` 检测过长 tool message → RecursiveCharacterTextSplitter → bge-reranker-v2-m3 选 top-k）。但这不是检索——是 context window management。

---

## 核心发现

### 1. 没有任何项目做全文段落级检索

10 个项目全部在 metadata/abstract 级别止步。CiteMine 的核心护城河（全文提取 + 段落级 embedding + 证据溯源到原文段落）**在整个 OpenClaw 生态和前 OpenClaw 独立项目中无人覆盖**。

| 项目 | 检索深度 | 全文提取 |
|------|---------|---------|
| DrugClaw | metadata（结构化 DB 查询） | 无（药物 DB focused） |
| OrigeneMCP | metadata（API 查询） | 无 |
| InnoClaw | abstract + pdf-parse raw text | pdf-parse（无结构） |
| ResearchClaw | abstract（S2） | 无 |
| BioAgents | 委托外部服务 | PyPDFLoader |
| AIAgents4Pharma | abstract + PyPDFLoader chunk | PyPDFLoader（无 OCR/layout） |
| RD-Agent | PyPDFLoader + LLM 因子提取 | PyPDFLoader（仅限量化因子） |
| OpenLens AI | abstract + pypdf raw text | pypdf（无结构） |
| ScienceClaw beita | prompt 指令调 curl | 无 |
| ScienceClaw TaichuAI | prompt 指令调 curl | 无 |

### 2. 领域数据库集成已有大量参考实现

DrugClaw (57 skills) + OrigeneMCP (470+ tools) + ScienceClaw TaichuAI (285 skills) 共覆盖了 CiteMine 计划接入的几乎所有数据源。不需要从头设计 API 集成——直接参考它们的 query 构造、字段映射、错误处理：

| 数据库 | 最佳参考 | 质量 |
|--------|---------|------|
| ClinicalTrials.gov v2 | OrigeneMCP | 生产级 API wrapper |
| OpenFDA drug labels | OrigeneMCP (112 tools) / DrugClaw | 完整字段映射 |
| ChEMBL | DrugClaw（最完整：molecule/activity/target + CLI fallback）| 好，但 limit=5 需改 |
| OpenTargets | OrigeneMCP (71 GraphQL tools) | 声明式 JSON schema |
| PubChem | OrigeneMCP（PUG REST + pubchempy + async polling） | 最佳 |
| PharmGKB | DrugClaw | 浅（仅 drug-gene association） |
| FAERS | **无人实现** | CiteMine 差异化机会 |
| FDA Orange Book | DrugClaw（**错误实现**——查的是 Drugs@FDA） | 需自己实现 |

### 3. Prompt-only 约束在生态中普遍但无效

ScienceClaw beita 的 629 行"反幻觉协议"、InnoClaw 的 role-based prompts、OpenLens AI 的 "MUST BE REAL references"——全部依赖 LLM 合规。**无一项目在代码层面强制证据溯源**。这验证了 CiteMine 教训 #12/#37 的普适性：不可接受行为必须代码阻止。

### 4. OpenClaw Skill 是 CiteMine 获客渠道

OpenClaw 335K★ + ClawHub 13,729+ skills = 巨大的用户池。发布 CiteMine Skill（用户在聊天中搜文献 → 体验后转化到网页版）是低成本获客渠道。Skill = SKILL.md 指令包，发布成本约 1 小时。

### 5. "Deep Research" 在开源界是红海概念，实现深度普遍很浅

10 个项目中宣称做 "deep research" 的有 7 个，但实际上：
- InnoClaw：单次 LLM 调用生成报告
- BioAgents：委托外部服务
- OpenLens AI：零检索基础设施
- ResearchClaw：扁平 JSON state，O(n) 扫描
- ScienceClaw 两个：prompt 指令

**真正有技术深度的只有 DrugClaw（evidence scoring）和 OrigeneMCP（API wrapper 工程质量）**，但这两个的深度在"结构化数据库查询"而非"文献检索"。

---

## 可迁移改进清单

### P0: 领域数据库集成参考（来源：DrugClaw + OrigeneMCP）

| 改进 | 参考 | 预期收益 |
|------|------|---------|
| `DomainDbResult` 通用接口 | DrugClaw `RetrievalResult` | 统一所有领域 DB 输出格式 |
| Evidence kind taxonomy | DrugClaw（5 种 kind × 不同基础分） | 不同数据来源不同可信度权重 |
| 多源 confidence bonus | DrugClaw（2+ sources +0.10） | 跨库验证的量化信号 |
| ClinicalTrials.gov v2 集成 | OrigeneMCP（dot-notation + token pagination） | 第一个接入的领域 DB |
| OpenFDA drug labels 集成 | OrigeneMCP + DrugClaw | FAERS adverse events 是无人覆盖的 niche |
| ChEMBL 集成 | DrugClaw（最完整 + CLI fallback） | drug-target interactions |
| 结构化 ID 解析 + LRU 缓存 | DrugClaw（ChEMBL ID/PubChem CID/InChIKey） | 药物实体标准化 |

### P1: DR Agent 改进（来源：InnoClaw + BioAgents）

| 改进 | 参考 | 预期收益 |
|------|------|---------|
| Evidence honesty pre-check | InnoClaw（5 项空洞检索检测） | 防止 agent 声称成功但实际空洞 |
| Model chain fallback | InnoClaw（尝试多个模型后失败） | LLM provider 宕机时自动切换 |
| Deterministic search fallback | InnoClaw（LLM 失败→关键词直接搜） | 减少 tool call 失败的浪费 |
| Continuation decision agent | BioAgents（显式 "should we keep researching?"） | 改善 DR 成本控制和质量 |

### P2: 架构概念（来源：RD-Agent + ResearchClaw）

| 概念 | 参考 | 适用场景 |
|------|------|---------|
| Trace DAG 分支研究策略 | RD-Agent MCTS | DR 如需分支探索不同 topic |
| Claim-Evidence 多对多分离 | ResearchClaw + BioAgents | DR 报告中 claim 的证据溯源结构化 |

### 不做

| 方向 | 来源 | 不做原因 |
|------|------|---------|
| Prompt-only anti-hallucination | ScienceClaw beita | 违反教训 #12——代码强制优于 prompt |
| LangChain/LangGraph 依赖 | AIAgents4Pharma, DrugClaw | 框架锁定，直接 API 更灵活 |
| Pre-built KG + PCST 子图 | AIAgents4Pharma | CiteMine 直查结构化 DB，不需嵌入 KG |
| Skill-as-prompt 工具模式 | ScienceClaw TaichuAI | LLM 写 curl 不可靠，需可执行后端 |
| JS cosine similarity vector store | InnoClaw | O(n) 不可接受，LanceDB 是正确选择 |
| 单次 LLM 报告生成 | InnoClaw | Citation accuracy 差，多阶段更优 |
| OpenHands 代码执行集成 | OpenLens AI | 赛道不同（实验自动化 vs 文献检索） |

---

## 信息来源

| 类型 | 来源 |
|------|------|
| **代码审查** | GitHub repos via WebFetch，10 个项目各 28-72 次工具调用 |
| **生态概况** | OpenClaw 官方文档 + CertiK 安全审计 + 创始人公开声明 |
| **已有调研** | `docs/research/2026-03-30-open-source-landscape-survey.md`（30 个项目前置） |

