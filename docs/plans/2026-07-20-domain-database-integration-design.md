# 领域数据库接入设计文档

> 日期：2026-07-20
> 状态：Phase 0 / 1a / 1b / 2 已实现并完成 DR E2E；Phase 3 于 10-27 拆开：先做 3a 追问接领域工具（顺带做出快搜页的领域证据卡），3b 快搜管线接领域等自用信号再启动（§5 Phase 3）
> 研究类型：Directional + Validatory
> 前置依赖：前端 MVP（已完成）
> 建立在：`docs/research/2026-03-30-domain-database-survey.md`（API 调研，事实层仍有效）
> 本文修正：3 月调研 §架构考量的存储层设计（详见 §3.2、§3.5）

---

## 1. 问题定义

把药学领域数据库（首推 ClinicalTrials.gov，其次 openFDA）接入 CiteMine，让 DR 报告 / 快搜 / 外部 MCP 调用方都能拿到临床试验、监管、安全数据，与论文证据交叉。成功标准：DR 写到某药物/疗法时能引用当前最新的试验结果 + FDA 安全数据，且引用可溯源（NCT/规范 URL + access date）；同一能力同时暴露给快搜和 MCP。

**为什么现在做**：短期优先级第二项（前端已完成，闸门解除）。战略上，`docs/research/2026-07-01-claude-science-competitive-analysis.md` 确认 Claude Science 文献路径只拉摘要、无全文、无 2026 临床时效——CiteMine 的「全文段落级 + 跨源交叉 + 时效」是结构性护城河，而领域数据库交叉验证正是这条护城河里论文工具没有的部分。

**硬约束**：

- Thin-client：daemon 独占 native+DB，领域逻辑住 daemon，UI/CLI/MCP 是 HTTP 瘦客户端（`MCP.ts` 已是纯 adapter over `daemonFetch`）
- TS strict + Zod 唯一类型源；ProviderRegistry 注册（禁 switch/case dispatch）；编排层不直接 `db.*`
- 不新增基础设施（只有 SQLite + LanceDB）
- 深度优于广度；药学自做、框架开放给社区
- 事实声明必须可溯源（产品第一原则）

**被挑战的假设（3 月调研 vs 本次结论）**：

- 3 月假设：「领域数据库 = SearchProvider，返回 `NormalizedDocument`，嵌入 LanceDB，与论文一起被 `search_library` 语义召回」——为此要做 `NormalizedPaper → NormalizedDocument` 全局类型迁移，works 表加 `doc_type` + `extra_fields`。
- 本次推翻：领域数据**结构化 + 会更新**，既不该嵌入向量库，也不该持久化。改为**实时结构化查询工具（Mode B）**，不做类型迁移。理由链见 §3。

---

## 2. 调研发现

### 2.1 接入形态：实时工具 vs 嵌入语料库

**推荐**：实时结构化查询工具（Mode B）作为三消费面共用地基，**不做 embed-as-corpus** [来源质量：High]

- 业界共识是 hybrid 架构：RAG 提供非结构化 grounding，结构化数据/API 由 function-calling 工具处理；LLM 推理调哪个工具，工具封装 DB 逻辑（[Weaviate Agentic RAG](https://weaviate.io/blog/what-is-agentic-rag)、[Databricks](https://www.databricks.com/blog/what-is-retrieval-augmented-generation)）。生产环境结构化查询，工具在可靠性/可解释性/安全性上优于 RAG（[getstream](https://getstream.io/blog/rag-function-calling/)）。
- **对抗检查（推翻 3 月假设的一半）**：Zilliz 明确「若目标是 roll-up 分析（百分比）或纯定量数据，向量化没有语义价值，SQL 类 DB 更高效——不该向量化」（[Zilliz](https://zilliz.com/learn/an-ultimate-guide-to-vectorizing-structured-data)）。直接命中 openFDA FAERS 不良反应计数（聚合统计）。
- **同一来源反面**：数据同时含结构化 + 长自由文本（如 CSV 带 ID + 评论）时值得向量化——对应临床试验（结构化字段 + eligibility/outcomes 自由文本）和 FDA label（结构化 + 长章节）。但**用户裁决不持久化**（§3.1），所以这条不落地为嵌入，而是自由文本按需实时取。

**设计含义**：`MCP.ts` 已是 thin adapter over daemon endpoint，DR 已 tool-based → 实时工具地基零架构摩擦，且无需类型迁移。

### 2.2 数据建模：discriminated union 该放哪层

**推荐**：不并入 `works` 语料库；discriminated union 放**证据/引用消费层**，不放存储层 [来源质量：Medium]

3 月把 discriminated union 放进 `works` 存储层，是为「试验和论文在 `search_library` 混排返回」服务——而这个目标本身价值可疑（两类证据消费方式不同，混排 RRF 无明确收益），却要付全局类型迁移的爆炸半径（教训 #2）。正确位置是消费层：DR evidence item 是 discriminated union（`paper_chunk` / `clinical_trial` / `fda_label` / `fda_safety`），存储层论文语料保持纯净。

### 2.3 ClinicalTrials.gov v2 落地 + 参考实现 + RxNorm 身份归一化

**推荐**：CT.gov 先做透 → openFDA → RxNorm 作药物身份/规范药名归一化 [来源质量：High]

- API 稳定性已核实：CT.gov v2（2024 起唯一版本，classic 已退休，REST/OpenAPI 3.0/JSON/ISO8601，[docs](https://clinicaltrials.gov/data-api/api)）、openFDA（无 key：240/min/IP + 1,000/day/IP；有 key：240/min/key + 120,000/day/key，key 免费，[docs](https://open.fda.gov/apis/authentication/)）自 3 月无破坏性变更。Phase 2 默认可无 key 工作，并支持可选环境变量 `CITEMINE_OPENFDA_API_KEY`；exact provenance URL 永不写入 secret。
- **参考实现升级**：`cyanheads/clinicaltrialsgov-mcp-server`（**TypeScript**，比 3 月记的 OrigeneMCP Python 更适合直接移植）。工具设计近乎 1:1：Search（free-text + geo/status/phase/area filter + 分页排序）/ Study Retrieval（按 NCT，batch + partial success）/ Results-Endpoints（outcome measures + 统计 + 不良事件 + participant flow，section 级过滤）/ Field Values / Data Model Nav（[GitHub](https://github.com/cyanheads/clinicaltrialsgov-mcp-server)）。后两个 introspection 工具对 DR agent 是噪音，砍掉。
- **RxNorm 的正确角色已通过 live API 修正（2026-07-23）**：RxNorm 可把品牌名/商品名解析到 ingredient identity，并提供规范药名；但 ingredient RxCUI **不能假设为 openFDA 或 CT.gov 可直接 equality join 的键**。实测 `semaglutide` 的 ingredient RxCUI 为 `1991302`，而 openFDA label/FAERS 挂载的是产品/剂型 RxCUI（如 Ozempic label 的 `2398841`/`2398842`），按 `openfda.rxcui.exact:"1991302"` 返回 `NOT_FOUND`；CT.gov 记录本身也不提供 RxCUI。Phase 2 因此先用 RxNorm 做 ingredient identity + generic/brand name normalization，FDA 快照同时保留 ingredient RxCUI 与实际 product RxCUIs；不得宣称已经建立 CT.gov ↔ openFDA 的直接 RxCUI join。FAERS 药名归一化的领域价值仍有实证支持（[Frontiers/PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC10796552/)）。

### 跨维度校验

三条一致：实时工具地基（2.1）→ 独立证据路径避免迁移（2.2）→ CT.gov 先行（2.3）。整体形成「live tools 优先服务 DR+MCP+快搜，不持久化」的方案，与「都要」和「深度优先」都吻合。

---

## 3. 设计讨论过程（推理链）

### 3.1 为什么实时工具、不持久化（决策地基）

用户裁决（原话）：**「不持久化，每次临时查阅，提供一个 tool，因为这不像论文，数据是会更新的」**。

这不只是「更简单」，而是「正确」的根因判断：临床试验/FDA 数据**会更新**（status Recruiting→Completed、results posted、label 改版、FAERS 累积新报告）。给会更新的数据做持久化副本 = 在一个主打溯源和时效的工具里埋静默定时炸弹——某天会理直气壮引用一条过期证据，恰好亲手废掉相对 Claude Science 的时效护城河。且这些 API 免费、无认证、快，连「为性能而缓存」的理由都不成立。与 2.1 对抗检查（聚合数据不该向量化）同向。

**run 内去重的边界**（用户认可）：「不跨 run 持久化」≠「同一次 run 内也重复查」。同一篇报告 agent 可能在多个 section 问同一个药，用 **request-scoped 缓存**（复用 `Tools.ts` 里 `search_online` 已有的 `candidateCache.getCachedQuery` 模式，只活在这次 run）去重。**跨 run 永远新查，run 内不重复查**——仍 100% 是 live tool。

### 3.2 不持久化的级联

- 不持久化 → **砍掉 `NormalizedPaper → NormalizedDocument` 迁移**（3 月计划这一大块作废，省掉一次全局类型迁移爆炸半径）
- 领域证据 = 完全独立 typed 路径，不进 `works`、不嵌入 LanceDB
- 一个 daemon endpoint（实时查 + run 内去重）+ 三个瘦消费者共用：DR tool / MCP thin adapter / 快搜 route——落地「都要」

### 3.3 工具粒度

用户认可「给 DR 几个独立工具，让它有更多信源」。定案：**每源 2 个 purpose-named 窄工具，不做胖多态 dispatcher**（清晰窄 schema > 工具数量，第一原则 #11）。CT.gov：`search_clinical_trials`（结构化过滤）+ `get_trial_details`（按 NCT 取完整记录含结果）。砍掉参考实现里的 field-values / data-model-nav introspection 工具。**RxNorm 不做 agent 工具，做 FDA 工具内部的 identity/name normalization**，不增加 agent 工具数；第一刀（CT.gov 单源）先不带，第二刀（openFDA）一起上。

### 3.4 引用与溯源：不持久化如何保住溯源

用户提问：**「DR 或者一般的引用、查看等等怎么处理？还是放弃引用？」**——这问到了让「不持久化」真正成立的拼图。

不放弃，领域数据拿**一等公民引用**，走与论文不同的机制：领域数据自带比 objectId 更好的稳定标识符（试验 = NCT id → `clinicaltrials.gov/study/NCT...`；FDA = SPL setid/application number）。这本是学术界引用数据库的标准姿势：论文按 DOI，数据库按**规范 ID + access date**。

「查看」两层同时给：(1) **写作时冻结的响应快照**——agent 调 `get_trial_details` 拿到的字段在生成报告那一刻冻进证据面板，用户点引用看到的是当时支撑 claim 的确切证据，即使试验后来变了报告含义也不漂移；(2) **live 外链**——指向 NCT/DailyMed 规范 URL，永远当前最新。access date 让时间性显式。

**关键澄清**：把快照记进报告 ≠ 否决的那种持久化。任何引用（哪怕引可变源）都要记录看到了什么，报告就是这个记录；那段快照是惰性文本，永不被再查询、永不当 live 源。用户复述确认：「相当于我们在查询中存一个召回的快照」——对，但**只有领域数据是纯 per-query 快照；论文是 ingest 一次进全局语料库、长期复用**（报告存 objectId 指针）。工程后果：领域快照背后无语料库可事后解析，**必须 durably 挂在这次 query/report 记录上**（存在 `queries` 那条），否则 run 结束引用变空指针。

### 3.5 discriminated union 该放哪层（修正 3 月）

3 月为**存储**引入 discriminated union（进 `works`）。本次结论：存储层砍掉，但**证据/引用层确实需要多态**——一条 DR evidence item：

```
{ kind: 'paper_chunk',    objectId, ... }
{ kind: 'clinical_trial', nctId, snapshot, url, accessDate }
{ kind: 'fda_safety',     drug, rxcui, snapshot, url, accessDate }
```

`evidenceRegistry`（Writer 从中读证据）扩展成同时装论文 chunk 和领域快照；Writer 都能引；前端按 kind 分渲染。**多态在消费/展示层，不在存储层**——3 月放错了层。副产品：交叉验证在引用里可见（同一句引论文 + 试验）。

### 3.6 引用 tag 统一（核实现状 + 修正 + 权衡）

用户提问：**「DR 文献更多了，引用完整 id 还是会有问题，要不统一成快搜的引用短 tag 再映射？」**

**先核实现状**（本次纠正了我两处口误）：

- 规范引用 token = `[ctx-<12hex>]`（`IdGenerator.ts`：`ctx-${randomBytes(6).hex}`）；快搜另有 `meta-` 前缀。
- **DR Writer 直接写 `[ctx-xxx]`，不是 E#**（`Prompts.ts:330-334, 405`）。`[E1]` 只是 `formatEvidenceBlocks`（`LlmHelpers.ts`）里的展示锚点（LiRA 语义锚点），或快搜的短 tag。E#→canonical 映射只在快搜发生（`CitationRepair.ts` `remapShortCitations`）。
- 最终报告做 `[ctx-xxx] → [N]` 组装 + References（`Writer.ts` Phase 7）。`dropUnmappedCitations` 兜底：映射不上的删掉（坏引用比没引用更糟）。

**修正我的错误建议**：上一轮我提「领域证据用 `T#/F#` 短 tag」——放错层了。E# 是展示/快搜层，不是 DR 引用 token；类型该由**规范 ID 前缀**承载（`ctx-`/`meta-` → 加 `nct-`/`fda-`）。

**更强的统一理由（用户直觉的支撑）**：领域证据 id（`nct-NCT12345678`、`fda-...`）**本身也是长的、一样难誊写**。所以 remap 层对领域证据几乎是必需的，不是可选——既然为领域证据无论如何要建短 tag→canonical 映射，把论文也统一迁上来顺水推舟。且这是真问题：Claude Science 分析记的 DR 缺陷「dropped citations（orphan ' .'）」正是长 ctx- id 誊错→映射不上→被删。

**定案设计**：

```
Writer 每 section 看到: [E1] 论文chunk / [E2] 试验快照 / [E3] FDA快照（统一短 tag，按检索顺序）
Writer 引用:            [E2]
remap（registry 查）:   E2 → 真实 canonical（ctx-/meta-/nct-/fda-，类型由 registry 知道）
全局组装:               canonical → [N] + 按前缀分类型渲染 References
```

- 短 tag 统一 `E#`，类型不放短 tag，remap 后由 canonical 前缀承载——**化解了 3.5 里 T#/F# 的纠结**。
- **短 tag 按 Writer section 作用域**（一个 section 本质是一个「快搜单元」，自己检索自己写自己引），空间小、稀疏；remap 成 canonical 后，全局引用去重/集中度分析/组装仍跑在 canonical id 上（`Prompts.ts:322/629` 原样保留）。

**诚实权衡（不藏）**：失败模式会变。长 ctx- 誊错 → 映射不上 → **删掉**（fail-safe，不误引用，代价丢引用）；短 tag 誊错（E7→E1）可能 → 映射到**另一条有效证据** → **误引用**（fail-dangerous），对反引用幻觉的产品更伤。缓解三层：(1) per-section 作用域使每 E 空间仅 ~10-30 条，可撞目标少；(2) Evaluator 现成 spot-check 验证（`Prompts.ts:630`）在新方案下更吃重；(3) LiRA（arXiv:2510.05138）实测短/语义锚点把引用 F1 从 0.14 拉到 0.76，净误差大降。**策略：先上 uniform `E#`，E2E 实测；若误引用冒头再硬化成 typed（P#/T#/F#）或稀疏 id**（符合项目「不预先过度工程、E2E 验证为准」）。

### 3.7 首切片与顺序

CT.gov 做透（点亮 DR tool + MCP tool）→ openFDA（解锁 paper × 试验 × label/FAERS 交叉验证）→ RxNorm 作 ingredient identity/name normalization。深度优先，单源做扎实再扩。

### 3.8 不落库 → Writer 重搜还是引快照？（2026-07-21，用户三问驱动）

Phase 0 实现后用户追问三点，暴露「不持久化」一个尚未设计的后果：

1. **prompt 改了吗、能用起来吗** —— 只改了 Writer 引用格式（§3.6），领域工具还没进 `Tools.ts`，DR agent 根本看不到。须补：工具进 role 集 + 「何时用」的 prompt 引导（弱模型不给判断标准不会主动用）。
2. **handoff 要改吗** —— 要。Researcher 的领域发现须传到 Writer。
3. **（核心）Researcher 搜了 DB 但没落库，Writer 重搜还是引快照？** —— 论文靠落库让 Researcher/Evaluator/Writer 共享同一 corpus；领域不落库就断了这条链。**重搜**会一致性破裂（Writer 可能引到 Evaluator 从没审过的试验，破坏「审过的证据 = 最终证据」保证）；**引快照**才对——需要 run-scoped 快照库（§4.7）。这不违背「不持久化」：run-scoped ≠ 跨 run 全局缓存（与 §3.4「冻结快照」同物）。

**per-section vs 全局 E# 的追问**（同日）：per-section 使 Writer 跨节去重变弱（看前文是 `[ctx-]`、当前证据是 `[E#]`，认不出同一篇），Evaluator 事后 `[ctx-]` 集中度检查兜底。选 per-section 的真正理由：(1) **最小爆炸半径**——每节写完立刻 remap 成 `[ctx-]`，下游（检查/Reviewer/Revision/组装）零改动；全局 E# 要保去重就得让 section 保持 `[E#]` 到最后，整条下游都得改认 `[E#]`。(2) **最小误引用空间**——per-section E1..E30 稀疏，全局 E1..E300 密集，密集空间里誊错更易命中有效但错误的 tag。备选见 §6 #3。

---

## 4. 设计方案

### 4.1 架构总览

```
                        ┌─ DR tool（Tools.ts 新增，Researcher/Writer/Evaluator role）
daemon endpoint ────────┼─ MCP tool（MCP.ts thin adapter，对外证据层）
（实时查 + run 内去重）   └─ 快搜 route（前端证据卡）
   │
   ├─ ClinicalTrialsClient（移植 cyanheads 的 v2 wrapper）
   ├─ (Phase 2) OpenFdaClient + RxNormClient（内部预处理）
   └─ 领域证据不进 works / LanceDB
```

### 4.2 领域工具（CT.gov 首刀）

- `search_clinical_trials(condition?, intervention?, phase?, status?, ...)` → 试验摘要列表（NCT、title、phase、status、enrollment、主要终点）
- `get_trial_details(nctId)` → 完整记录（含 posted results：outcome measures + 统计 + 不良事件）
- 返回自己的 Zod-typed 结构，**不复用 `NormalizedPaper`**。移植参考 `cyanheads/clinicaltrialsgov-mcp-server`（TS）的 query 构造 / 字段映射 / partial-success 错误处理。

### 4.3 证据/引用模型

- DR evidence item 改为 discriminated union（§3.5），`evidenceRegistry` 同时装论文 chunk 与领域快照。
- 领域证据规范 id 前缀：`nct-<NCTID>`、`fda-<...>`，与 `ctx-`/`meta-` 并列同一命名空间。
- 领域快照 durably 存在 `queries`/report 记录（§3.4），不进 `works`。

### 4.4 引用 tag 管线（§3.6）

- `formatEvidenceBlocks` 按 section 分配统一 `E#` 短 tag（论文+领域混编）。
- Writer 引用 `[E#]` → per-section remap `E# → canonical(ctx-/meta-/nct-/fda-)`。
- `dropUnmappedCitations` 正则扩为 `(?:ctx|meta|nct|fda)-…`。
- `Writer.ts` Phase 7 组装 `canonical → [N]`，References 按前缀分类型渲染（论文：DOI；试验：NCT + access date + URL）。
- 前端按 canonical 前缀分渲染证据卡（`nct-`→试验卡 + clinicaltrials.gov 外链）。

### 4.5 run-scoped 缓存

复用 `candidateCache` 模式，key 含所有区分维度（source + 全部查询参数，第一原则 #9），只活在本次 run。

RxNorm identity cache 只能按规范化后的**原始输入名**复用。brand/product identity 里携带的 ingredient name 是关联概念，不是等价查询 alias；若把 `Ozempic → semaglutide` 缓存成同一个 identity，后续 ingredient 查询会静默沿用 `brand_name` scope。恢复冻结快照时遵守同一规则，避免 restore 路径重新引入 scope 污染。

### 4.6 RxNorm 内置（Phase 2，07-23 前提修正）

RxNorm 是工具内部的 **identity/name normalization layer**，不是证据源，也不是 Agent tool。它负责把输入的 ingredient/brand/product name 解析为 RxNorm concept，并在可用时提取 ingredient concept；openFDA 再按实际 concept scope 选择规范 generic name、brand name 或产品 RxCUI 查询。RxNorm identity 随 FDA 快照保存用于跨源对齐，但不进入 References。

不能实现成“药名 → 单一 ingredient RxCUI → openFDA equality query”：ingredient 与产品/剂型 RxCUI 层级不同，CT.gov 也没有 RxCUI。Phase 2 的跨源关联先以规范 ingredient name + 明示的 source scope 完成；若未来要声称真正的 RxCUI join，须另做 CT intervention → RxNorm ingredient normalization，并对组合药/盐型/剂型建立明确映射。

IN/PIN 关系只作为 identity context 保留，不自动把用户请求的 IN 改写为某个盐型 PIN。live 验证表明 `generic_name.exact:"METFORMIN"` 本身可命中；强制替换为 `METFORMIN HYDROCHLORIDE` 会改变候选集合，是错误前提上的补丁。只有用户输入本身解析为 PIN 时才按该 PIN 查询。

### 4.6.1 FDA label 多结果与引用身份（07-23 补充）

- `get_drug_label({ drugName })` 先返回 SPL 候选摘要；同一通用名可能命中多套 label，**禁止静默取第一条**。
- openFDA label 的 `.exact` 大小写规则按字段处理：`generic_name` 使用规范大写，`brand_name` 保留 RxNorm 的规范大小写，`product_rxcui` 原样。不能统一 upper-case：live API 中 `brand_name.exact:"Lipitor"` 命中，而 `"LIPITOR"` 不命中；也不回退 non-exact，因为会混入组合药和再包装标签。
- 只有查询唯一命中，或 Agent 用候选中的 `setId` 明确选择后，完整 label 才进入 run-scoped cite-ready store。
- Label canonical id = `fda-label-<SPL set_id>`；版本、`effective_time`、dataset `last_updated`、access date、实际 product RxCUIs 与 exact source URL 均存入冻结快照。
- 完整 typed snapshot 与 formatter 截断分离。单条 label 可超过 100 KB；工具输出按 section 有界展示，但引用持久化只保存明确选中的 label，不冻结一整批候选。

### 4.6.2 FAERS 聚合身份与证据边界（07-23 补充）

- Phase 2 的 `get_drug_safety` 是 **descriptive spontaneous-report signal summary**：匹配报告数、serious/death report counts 与 top MedDRA reaction report counts；不实现 ROR/PRR 或跨药比较。
- canonical id = `fda-faers-<hash(normalized query spec)>`。hash 输入包含规范药物 scope、实际 search field/term、日期窗、固定 count field 与固定 top-N；不能只按药名或 RxCUI 标识。
- 日期窗使用 Zod `z.iso.date()` 做真实日历校验，而不是 `Date.parse()`；后者会把 `2025-02-31` 滚动成 3 月并错误放行。入口 schema、MCP adapter 与冻结快照 restore 复用同一规则，非法日期返回 422 而不是伪装成“零报告”。
- **不提供 indication filter**：openFDA 公共查询是 report-level 的扁平字段 AND，无法把 `patient.drug.drugindication` 与目标药绑定到同一个 `patient.drug[]` 元素。live 反例：`ASPIRIN AND BREAST CANCER` 返回 2,061 条，首条中 aspirin 的 indication 是 `PROPHYLAXIS`，`BREAST CANCER` 属于并用的 letrozole。若未来需要真正的药物-适应证绑定，必须分页取原始报告并在本地按同一 drug element 过滤后重新聚合；不在当前轻量 aggregate 范围内。
- `reportCount` 只表示自发报告中出现该项的记录数。由于没有暴露分母，并受重复报告、报告偏倚、适应症混杂、并用药等影响，**不能推导 incidence/prevalence、绝对/相对风险、因果、跨药安全排序，也不能把“无报告”写成“无风险”**。
- FDA label 可权威支持当前批准适应症、剂量、禁忌、boxed warning 与监管措辞，但不是 RCT 的独立复现；RxNorm 仅作身份归一化，不可引用。

### 4.7 DR 集成：run-scoped 快照 + 角色流转（§3.8）

**run-scoped 领域证据库（不是全局 corpus，只活这一次 DR run）**

- 任何角色调 `search_clinical_trials`/`get_trial_details`，结果快照写入 run 共享的 `domainEvidenceStore`（挂 `queries`/report 记录，run 结束即弃或冻进报告）。
- 三角色看**同一份快照**：Researcher 发现 → Evaluator 审 → Writer 引，一致性不破。
- Writer 用本地工具从 store 取（类比 `search_library` 之于论文），**默认引快照、不重搜**；确需新证据才 `search_clinical_trials` 兜底。
- 不违背「不持久化」：run-scoped ≠ 跨 run 全局缓存。

**工具 + prompt + handoff**

- **工具进 `Tools.ts` + role 集**：Researcher（发现）+ Writer（取快照引用）+ Evaluator（审领域证据）。
- **prompt 教何时用**：论点涉及某药/疗法的临床疗效或安全性时，用 `search_clinical_trials` 拉真实试验结果做支撑/反驳，而非只信综述转述。
- **handoff 带一句**：Researcher 在 handoff note 里点明「为药物 X 找到 NCT123/456 支持疗效」，让 Writer 知道 store 里有什么；结构化数据走 store，不从 free-text 正则反解（教训 #52）。
- **引用**：领域快照按 §4.3/§4.4 走 `nct-`/`fda-` 前缀 remap → `[N]` + 试验卡渲染。

---

## 5. 实施路线图

### Phase 0：引用 remap 层（论文先迁，纯重构）—— **已实现 07-21（commit 5afa345）**

- **状态**：`ShortTagRegistry`（CitationRepair）+ `formatEvidenceBlocks` 可选 registry + `Tools.ts` search_library/read_paper 双接入 + Writer per-section 建 registry + 写完 remap + Prompts writer 段 `[E#]`。smoke test 13/13、tsc 通过（新增 0 eslint 错，余为既有债）。范围收窄：只改 Writer，revision/reviewer 保持 `ctx-`。**07-21 DR E2E 已验证最终报告 0 个内部 tag 泄漏、35 个连续 reference 无悬空/重复/`[0]`；本轮人工 spot-check 未发现明显错映射。**
- 范围：`formatEvidenceBlocks` 按 section 发 `E#`；新增 per-section `E#→canonical` remap；`Writer.ts` 组装接 remap；`dropUnmappedCitations` 不变（暂只 ctx/meta）。
- 变更量：中（碰 LlmHelpers / Writer / Prompts / 新 remap 模块）。
- 验证：DR E2E 跑固定回归集，引用不回归——重点看 orphan " ." 减少、引用集中度分析仍正常、无新误引用。07-21 首轮实测通过机械完整性与代表性 claim spot-check；uniform `E#` 的 fail-dangerous 风险仍保留在 §6，需固定回归集而非单次运行裁决。

### Phase 1a：CT.gov client + MCP —— **已完成（committed eb30876 / f51a8da）**

- `ClinicalTrialsClient`（`searchTrials`/`getTrial`，live 16/16）+ 截断 formatter + daemon endpoint `/api/domain/clinical-trials/{search,detail}` + `MCP.ts` 两工具（对外证据层）。daemon E2E 200/200/422。Opus 审查 1 Critical（outcome flatten，见 §4.3 series）+ 3 项已修 + 二次审确认「Ready to merge」。

### Phase 1b：DR 集成（run-scoped 快照 + 角色流转，见 §4.7）—— **已实现并通过 DR E2E（07-21）**

- **实现**：新增 `DomainEvidenceStore`，search key 覆盖全部规范化维度，同 key 并发请求合并、失败后驱逐；detail 按 NCT 冻结一次。`search_clinical_trials`/`get_trial_details` 已进入 Researcher / Evaluator / Writer / Reviewer role 集，混合 evidence 使用 `paper_chunk | clinical_trial` discriminated union。
- **角色与引用流**：Researcher/Evaluator 共享同一 run snapshot；Writer 对已审 NCT 调 detail 时复用冻结快照，不发 live request；只有必要 claim 没有已审快照时才允许 live search 兜底。Writer 看到 `[E#]`，section remap 到 `ctx-*`/`nct-NCT*`，最终组装统一转 `[N]`。
- **持久化与展示**：试验 reference 包含 NCT、状态/phase、results、access date、规范 URL 与完整 typed snapshot；复用 `queries.references`，`dr_writing_facts` 保存同一 payload 供重连；DR 前端按 `clinical_trial` 渲染试验卡。`resume-dr` 只允许从显式 query ID 恢复并校验 library/question，不跨 query 猜快照。
- **机械验证**：Phase 1b smoke 27/27、short-tag 13/13、CT.gov live 16/16、DrPage 3/3；`yarn typecheck`、`yarn build:check`、frontend build、`git diff --check` 均通过。独立复审无剩余 P0/P1/P2。
- **DR E2E 实测（2026-07-21）**：
  - **运行**：query `dr-test-1784629374570`，library `lib-e3eb30f0475f`；题目为 semaglutide vs tirzepatide 肥胖疗效/安全性 + 当前 CT.gov + 机制/局限/未决问题。总时长 2,617.8s（43m38s），总成本约 `$49.5106`。
  - **产物与基线**：36 篇论文（32 full text），12,122 words，14 sections，2 tables，35 references；报告 `data/dr-report-2026-07-21-11-06.md`，事件 `data/dr-events-2026-07-21-11-06.json`，trace `data/traces/dr-test-1784629374570.trace*.json`。通用脚本 **21/22**：唯一失败是按 `## Discussion` 标题截取并找关键词的启发式；报告实际按主题分节完成 contradiction/trade-off 分析，不是 Phase 1b 功能失败。
  - **CT.gov 真实调用**：`search_clinical_trials` 20 次 / 6 agents；`get_trial_details` 83 次 / 19 agents；13 个唯一 NCT，最终 13 个均进入引用。代表链 `NCT05822830`：`agent-r1-3@316 → agent-r1-1@367 → evaluator@834 → writer-section-1@957 → writer-section-3@1030 → … → reviewer@1431`；`NCT03574597` 同样跨 Researcher → Evaluator → 10 个 Writer section → Reviewer。
  - **冻结与重连**：`queries.references` 与最后一个 `dr_writing_facts.references` **exact match = 1**（35/35）；其中 13 个 `clinical_trial` 均满足 canonical/NCT/snapshot NCT/规范 URL/access date/phase/status/results 一致。12 个已 posted results 的试验均有非空 `outcomeResults`；`NCT05556512` 正确保留为 Active not recruiting、无 posted results。DrPage 3/3 覆盖 replay 渲染；因此重连卡片读取的是同一冻结 payload，而非 live 漂移数据。
  - **引用验收**：完整 namespace（`E#`/`ctx-*`/`meta-*`/`nct-*`/`fda-*`）泄漏数 0；正文 124 次数字引用覆盖 35 个唯一 ref，reference 编号连续，无悬空、重复、未使用或 `[0]`。13 条 CT.gov reference 全部带 NCT、规范 URL 与 `Accessed 2026-07-21`。`dr_evidence_audit` 为 22 cited papers + 13 cited clinical trials，0 unmatched。
  - **代表性 claim spot-check**：冻结 snapshot 可直接还原 SURMOUNT-5 `−20.2% vs −13.7%`（差 `−6.5` percentage points）、SELECT HR `0.80`（95% CI 0.72–0.89）、SYNERGY-NASH 剂量递增的组织学终点、SUMMIT HF composite HR `0.62`、SURMOUNT-OSA AHI 改善；与最终报告对应声明一致。
  - **证据边界**：持久化事件只记工具名/参数，不记 `cacheHit` 或 HTTP 计数，因此“Writer 零 live refetch”不是 E2E 直接 telemetry。当前最强组合证据是同 NCT 跨角色有序调用 + smoke 中 upstream `detailCalls=1` + query/facts 冻结 payload 完全一致；文档不夸大成直接观测。
  - **非阻塞外部问题**：Semantic Scholar 403；OpenAlex 当日预算耗尽后 429；Europe PMC 部分查询缺 `hitCount` 触发 Zod 错误；部分出版社 PDF 403。其他来源、已有 library 与 CT.gov 足以完成，主流程零 crash。E2E 还暴露 `AgentLoop` 每次工具调用的 15 分钟 safety timer 在成功后未清理，导致报告落盘后进程不退出；已按根因在 `finally` 清 timer + 移除 abort listener，独立复审无 P1/P2、`build:check` 通过。未为这项清理修复重复支付整轮 DR 成本。
  - **参考文献元数据回归及修复**：首轮报告的 22 条论文引用中 9 条期刊显示 `Unknown`，作者实际缺失为 0。根因是 Europe PMC `resultType=core` 将刊名/卷期放在 `journalInfo.journal.title` / `journalInfo.volume` / `journalInfo.issue`，旧 parser 只读顶层字段；随后 duplicate acquisition 只 tag、不补旧记录，使 `works.journal=NULL` 固化。已修正 raw Zod schema + normalizer、结构化作者解析、Writer 缺失值/重复标点渲染，并让 DOI/content-hash 强身份重复只补空白 bibliographic metadata（弱 title fingerprint 命中不改数据，补作者时原子重算 fingerprint）。live DOI 验证返回 `Nature medicine` + 完整作者/卷期；metadata smoke 20/20、完整 build、CT.gov 27/27、short-tag 13/13、前端 42/42 全通过。报告与 default library 复核均为 0 个重复 DOI/fingerprint/reference source。历史报告保持不可变，尚未启动第二次约 `$49.5` 的整轮 DR。

### Phase 2：openFDA + RxNorm + 交叉验证 —— **已实现并完成 fresh DR E2E（07-24）**

- **实现**：新增实时 `OpenFda`（label + FAERS）与内部 `RxNorm` identity/name normalization；daemon route、MCP、ProviderRegistry、Settings/health check、Researcher/Evaluator/Writer/Reviewer 工具集全部接通。FDA 证据进入共享 run-scoped store，使用 `fda-label-<setId>` / `fda-faers-<hash(normalized query spec)>` canonical identity，最后持久化为完整 `fda_label` / `fda_safety` typed reference。RxNorm 只保存药物身份与 ingredient/brand 查询范围，不作为可引用证据，也不宣称建立了 CT.gov ↔ openFDA 的 RxCUI equality join。
- **机械与 live contract 验证**：openFDA live 20/20；DR FDA 35/35；引用 short-tag 16/16；CT.gov 27/27；DR 报告架构 47/47；reference metadata 20/20；前端 43/43，共 **208/208**。覆盖 label 候选必须显式选择 setId、`.exact` 字段大小写、RxNorm brand/ingredient scope 隔离、并发请求合并、失败缓存驱逐、完整 FAERS query hash、真实日历日期、无 indication filter、typed snapshot restore、MCP/route/Settings 和 DR 卡片渲染。
- **fresh DR 主运行**：query `dr-test-1784828805699`，library `lib-e76ff2fbaff0`。Coordinator 从 153 篇候选缩到 65 再到 30；Researcher 调用 CT.gov、FDA label、FAERS，并摄取 8/8 篇全文。外部 LLM provider 随后持续 429，使首轮在 Evaluator 阶段中断；这不是领域 API 或 DR 证据链错误。
- **中断恢复根因修复**：旧 `resume-dr.ts` 只恢复出现 `dr_agent_done` 的 Researcher，导致“已完成 27 次工具调用并摄取 8 篇全文、但最后 summary 前中断”的有效工作被丢弃。现在可从 transcript/tool/todo 事件恢复显式标注为 low-confidence 的 partial `ResearchStatus`，要求 Evaluator 独立复核而不伪装成已完成；同时修正 3 个 E2E/resume 脚本的陈旧 SSE type-only import。
- **恢复运行与产物**：从 `data/dr-events-crash-2026-07-23-17-59.json` 显式恢复为 query `dr-resume-phase2-1784828805699`，一次性用 `deepseek_chat` 覆盖 Evaluator/Writer（持久配置已恢复原值）。恢复耗时 703.2s，产出 5,954 words / 9 sections / 23 unique references：19 `paper` + 2 `clinical_trial` + 1 `fda_label` + 1 `fda_safety`。报告：`data/dr-resume-report-2026-07-23-18-19.md`；事件：`data/dr-resume-events-2026-07-23-18-19.json`。
- **冻结与引用验收**：query 状态 `done`，answer 42,574 chars；最终 label 精确绑定 WEGOVY SPL setId `ee06186f-2aa3-4990-a760-757579d8f77b`，试验引用为 `NCT05822830` / `NCT03574597`，FAERS 引用绑定 ingredient-scope、无日期过滤的 exact reproducible query（76,509 matching reports）。`queries.references` 与最后一个 `dr_writing_facts.references` 的 23 条完整 payload exact match；报告无残留 `E#` / canonical implementation tag，FAERS 始终表述为无暴露分母的 spontaneous-report counts，不写成发生率、因果或比较风险。
- **E2E 暴露并修复的 scope 漂移**：Reviewer 曾拿“2020–2025”与“全部可用日期”两个合法但不同的 FAERS 聚合互相纠错。最终报告虽改为并正确引用了全时段快照，但审稿判断本身是假阳性。现在 Reviewer/Revision 的 Evidence Unit Map 会列出每个 canonical FAERS query 的 RxCUI、ingredient/brand scope、exact search terms、日期窗、matching count 与 dataset update；不同 query unit 被定义为不同 estimand，不能互相验证/纠错。FAERS reference 也直接打印查询范围。对应专项测试已加入上述 35/35 与 47/47。
- **验证口径**：不以“调用了三种工具/出现三源段落”作为充分条件，而检查来源角色是否正确：论文/试验/FDA 的 canonical identity、E# remap、冻结快照、`queries.references` 与 `dr_writing_facts` exact match、resume 不伪造完成状态、缓存 key 全维度与失败驱逐均通过；人工 spot-check 确认 label 不冒充 primary RCT，FAERS 不被写成发生率/因果/比较风险。只有题目实际涉及上市药物、监管或药物安全时才应调用 FDA；非药物、临床前或不相关题目不得强行套三源框架。

### Phase 3：追问接领域工具 + 证据卡（3a），快搜管线接领域（3b，按需）—— **3a 已实现，待真实追问验收（10-31）**

2026-10-27 用户决定拆开并调换顺序。原计划先做快搜领域面，追问等证据卡做好再接。

- **为什么**：快搜是固定管线（理解问题 → 检索 → 重排 → 回答），不是 agent 循环。接领域要让理解问题那一步多输出结构化参数（药名、疾病名、查哪个库），而这一步已是首证据的瓶颈；领域查询可与论文检索并行、不推迟首条证据，但回答要引用领域结果就得等它返回，拖慢完成时间（用户：加数据库会拖慢查询）。追问走 agent 循环、没有时间目标，领域工具已在 `WRITER_TOOLS` 里。
- **不做"论文 / 数据库"模式开关**（同日讨论）：用户的一个问题本来就同时要论文和试验，开关把跨源拆成两半（第一原则 #6）；查哪个库、参数怎么转、挑哪些记录这些难点一个不少。只想查数据库的场景由计划中的独立聊天页（同一套循环带领域工具）承担。
- **3a 追问接领域工具（先做）**：改动点见 `2026-10-25-follow-up-questions.md`「未做 / 下一步」。快搜页要显示追问找到的领域记录，就得用上 DR 已有的试验 / 说明书 / FAERS / 数据库记录卡，所以 3a 做完快搜的领域证据卡也就有了。
  - **状态（2026-10-31）：代码已实现，待真实运行验收。** 追问拿到 DR 的领域工具；追问证据改为「论文段落 | 领域快照」discriminated union，记录以报告参考文献的形状冻结存储（`Types/DomainReference.ts`），领域 tag 映射回 `nct-` / `fda-` / `db-` 规范 id；DR 追问用 `restoreReportReferences` 恢复报告的冻结快照并沿用其 [n]，之前轮次的记录同样恢复；`MAX_STEPS` 8 → 12。卡片移到前端 `components/`，快搜证据面板与 DR 抽屉共用；Word / RIS / BibTeX 导出含追问引用的记录（RIS / BibTeX 按 DR 处理计为跳过）。机械验证：typecheck / lint / 前端 153 项测试通过，假 LLM 接口上的 `executeFollowUp` 冒烟 13/13。剩下验证（3a）一行所列的真实追问。详情见追问文档。
- **3b 快搜管线接领域（按需）**：等自用里经常出现"快搜完再追问查试验 / 说明书"再启动（第一原则 #19）。届时做法：理解问题顺带判断是否涉及药物 / 疾病并给出参数，领域查询与论文检索并行，结果在证据面板单独一节、不进论文重排；要定的是回答等不等领域结果、等多久。
- 验证（3a）：快搜与 DR 结果上各追问一次涉及试验 / 说明书的问题，出卡、chip 跳转、刷新后回放一致；DR 追问里报告已引用的试验沿用报告编号与冻结快照。

---

## 6. 开放问题

1. **短 tag 失败模式硬化**：uniform `E#` 会不会真的产生可观的误引用（fail-dangerous），需不需要升级 typed（P#/T#/F#）或稀疏 id——只能靠 Phase 0/1 的 E2E 实测数据裁决，无法先验决定。
2. **快搜领域面的 UX 形态**：领域结果在快搜里怎么呈现（独立证据卡？与论文证据混排？drug dashboard？）取决于尚未设计的前端阅读/快搜页，推迟到 Phase 3b 定；3a 只需让追问找到的领域记录接在证据面板的追问证据里。
3. **per-section vs 全局 E# 的跨节去重**：per-section 使 Writer 跨节去重变弱（§3.6/§3.8），Evaluator 事后兜底。若 DR E2E 显示引用集中度回升，备选：全局 registry + 每节仍 remap 成 `ctx-` 给下游（下游零改动）+ 只在喂 Writer 看前文时把 `ctx-` 临时翻回全局 `[E#]`（恢复去重，代价是 E# 空间变大、误引用风险回升）。测后再定。

---

## 7. 信息来源

**论文**：

- LiRA, arXiv:2510.05138（语义/短引用锚点提升引用 F1 0.76 vs 0.14，`LlmHelpers.ts` 已引）
- RxNorm for drug name normalization in FAERS — [Frontiers/PMC10796552](https://pmc.ncbi.nlm.nih.gov/articles/PMC10796552/)

**技术文档 / 架构**：

- [ClinicalTrials.gov API v2](https://clinicaltrials.gov/data-api/api)、[openFDA authentication](https://open.fda.gov/apis/authentication/)
- [Weaviate: Agentic RAG](https://weaviate.io/blog/what-is-agentic-rag)、[Databricks: RAG](https://www.databricks.com/blog/what-is-retrieval-augmented-generation)、[getstream: RAG vs Function Calling](https://getstream.io/blog/rag-function-calling/)
- [Zilliz: Vectorizing Structured Data](https://zilliz.com/learn/an-ultimate-guide-to-vectorizing-structured-data)（对抗检查：聚合/定量数据不该向量化）

**竞品 / 参考实现**：

- [cyanheads/clinicaltrialsgov-mcp-server](https://github.com/cyanheads/clinicaltrialsgov-mcp-server)（TS，CT.gov v2 工具设计主参考）
- OrigeneMCP / DrugClaw（`docs/research/2026-04-04-openclaw-ecosystem-survey.md`：字段映射、evidence scoring 参考）
- Claude Science 竞品分析（`docs/research/2026-07-01-claude-science-competitive-analysis.md`：时效护城河 + DR 引用缺陷）

**代码库**：

- `src/MCP.ts`（thin adapter over daemonFetch，14 工具）、`src/Services/Query/DeepResearch/Tools.ts`（DR 工具 + evidenceRegistry + candidateCache）
- `src/Lib/LlmHelpers.ts`（formatEvidenceBlocks）、`src/Services/Query/CitationRepair.ts`（remapShortCitations/dropUnmappedCitations）、`src/Lib/IdGenerator.ts`（`ctx-` 前缀）、`src/Services/Query/DeepResearch/Prompts.ts`（引用规则）、`src/Services/Query/DeepResearch/Writer.ts`（Phase 7 组装）
- `src/Lib/ProviderRegistry.ts`、`src/Types/Retrieval.ts`（NormalizedPaper，本次不迁移）

**基础调研**：

- `docs/research/2026-03-30-domain-database-survey.md`（20+ 数据源 API 评估，事实层仍有效；架构层被本文修正）

**用户领域知识**：

- 「不持久化，每次临时查阅，提供 tool，因为这不像论文，数据是会更新的」——数据可变性驱动 live-query 的根因判断（§3.1）
- 「DR 文献更多了，引用完整 id 还是会有问题，要不统一成快搜的短 tag 再映射」——驱动引用层统一（§3.6）
- 「research 搜了数据库但没落库，writer 是重搜还是引快照」——暴露不落库的角色流转缺口，驱动 run-scoped 快照库设计（§3.8/§4.7）
- 「为什么分段 E# 而不是全局」——澄清 per-section 权衡（最小爆炸半径 + 最小误引用空间 vs 跨节去重），备选入 §6 #3
