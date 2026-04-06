# 蒸馏知识 vs CiteMine 实现差距分析

**日期**：2026-04-05
**方法**：5 个 subagent 并行对比蒸馏文档 4 大 section + Provider 层代码，逐条验证
**来源**：[领域知识蒸馏](./2026-04-05-domain-knowledge-distillation.md)

---

## 发现的 Bug

| Bug | 位置 | 严重度 | 描述 |
|-----|------|--------|------|
| OpenAlex `select` 排除了 normalizer 需要的字段 | `OpenAlex.ts:48-49` vs `L93-118` | **High** | `select` 参数不含 `type`/`language`/`ids`（pmid/pmcid），但 normalizer 通过 `.passthrough()` 读 `raw.ids`/`raw.type`/`raw.language` → 全部 `undefined`。pmid/pmcid 丢失影响全文获取链路 |
| `countWords()` 死代码 | `Writer.ts:810-820` | Low | 函数定义但从未调用（教训 #29 违规） |

---

## 已实现且优于蒸馏建议的

| 方面 | CiteMine 实现 | 蒸馏建议 |
|------|-------------|---------|
| 搜索架构 | 10 provider 并行 fan-out + 流式去重 | 顺序 fallback 链 |
| Stuck recovery | 4 种检测模式（连续错误/stuck todo/重复调用/ABAB 振荡）| 3 次失败切 DB |
| 引用遍历 | S2 forward + backward + recommendations 完整基础设施 | 雪球扩展协议 |
| PDF fallback | Unpaywall multi-location → SciHub → WileyTDM 有序 fallback | 类似 |
| NormalizedPaper | 23 字段 optional 并集 | 教训 #32 |
| 去重 | DOI + normalized title 两层，保留更丰富的副本 | — |
| 排名 | Reranker 60% + quality(quartile+citation+IF) 40% | — |
| OpenAlex mailto | User-Agent 含 mailto，缺失时 warn | — |
| withRetry + AbortError | 全 provider 一致实现 | — |

---

## 高优先级 Gap

### P0: Bug Fix

| # | 改动 | 位置 | 工作量 |
|---|------|------|--------|
| 1 | OpenAlex `select` 加 `type,language,ids` | `OpenAlex.ts:48` | 🟢 1 行 |

### P1: Writer Prompt 改进（纯 prompt，零代码）

| # | 改动 | 位置 | 蒸馏来源 | 工作量 |
|---|------|------|---------|--------|
| 2 | **AI 去味词汇黑名单**（leverage/delve/tapestry/pivotal...18 词 + 结构特征） | Writer section generation prompt | `awesome-ai-research-writing/README.md` L426-436 | 🟢 |
| 3 | **Argument-driven 写作指导**（"综述是论证不是总结"，段落必须推进论证） | Writer section generation prompt | `lit-review/skill.md` L15-17 | 🟢 |
| 4 | **Parenthetical citation 指导**（claim first → citation as evidence，非 "X argued that"） | Writer section generation prompt | `lit-review/skill.md` L240-244 | 🟢 |
| 5 | **PICO 框架**（药学场景的标准检索范式） | Researcher prompt（临床查询时） | `ScienceClaw-beita/skills/pubmed-database/SKILL.md` L209-222 | 🟢 |

### P2: Writer/Evaluator 学术方法论融入

| # | 改动 | 位置 | 蒸馏来源 | 说明 |
|---|------|------|---------|------|
| 6 | **GRADE 证据确定性引导 Writer 措辞** | Writer prompt | §2.2 GRADE | "high certainty evidence suggests X" vs "low certainty evidence indicates X"——根据引用论文的研究设计校准措辞强度 |
| 7 | **证据层级引导 Evaluator 评估** | Evaluator prompt | §2.1 证据层级 | 如果支撑某主张的全是 case report 无 RCT，应提示"证据级别偏低"，而非仅看论文数量 |
| 8 | **PRISMA 方法学节** | Writer report 结构 | §2.3 报告指南 | DR 报告本质是 systematic review，应在方法学部分描述搜索策略+纳入排除标准 |
| 9 | **拒稿 Top 原因 → Evaluator negative checklist** | Evaluator prompt | §2.7 拒稿原因 | 过度解读、无支撑结论、文献综述不充分——直接适用于 DR 报告质量评估 |
| 10 | **Section 5 部分结构模板** | Writer section generation prompt | §1.4（合成内容） | Opening → Development → Current state → Critical evaluation → Transition |
| 11 | **Transition-as-argument**（"This framework was powerful, but..."） | Writer coherence review prompt | `lit-review/skill.md` L248-249 | 当前 coherence review 只要求"加 1 句连接句"，应改为要求推进论证 |

### P3: 代码层改进

| # | 改动 | 位置 | 蒸馏来源 | 工作量 |
|---|------|------|---------|--------|
| 12 | **Evidence honesty 5 检查** | Evaluator 或 Writer 前置 gate | §6.2 InnoClaw | 🟡 代码层 — 检测空洞检索（source=0 but status=success 等） |
| 13 | **S2 influentialCitationCount** | `SemanticScholar.ts:58` S2_FIELDS | §3.2 蒸馏知识 | 🟢 加 1 字段 |
| 14 | **PubMed MeSH 搜索** | `QueryBuilder.ts` 或新增 NCBI provider | §3.3 PubMed 搜索技巧 | 🟡 需改 QueryBuilder 或加 provider |
| 15 | **Per-provider rate limiting** | 新增 Lib/RateLimiter.ts | §3.2 Rate Limits | 🟡 token bucket per provider |
| 16 | **CrossRef 搜索降权或禁用** | `providers.json` 或 SearchDispatch | §3.1 搜索优先级 | 🟢 配置改动 |
| 17 | **Claim strength 4 级** | `evaluatorTodoOutputSchema` | §6.3 InnoClaw | 🟢 schema + prompt |
| 18 | **Citation verification**（title similarity 0.80/0.50） | Writer Phase 5 后处理 | §6.1 AutoResearchClaw | 🟡 新增验证 pass |

### 搁置（非当前聚焦）

| # | 知识 | 搁置原因 |
|---|------|---------|
| 19 | 统计检验决策树 + 效应量 benchmark | 纯文献综述不涉及数据分析 |
| 20 | Drug-likeness / RDKit | 计算化学，非文献检索 |
| 21 | PGx 12 基因管线 | 临床决策支持，非 DR |
| 22 | Target validation 5 维评分 | 药物发现，非 DR 当前范围 |
| 23 | Journal 字数规范 | DR 报告非期刊投稿。用户想转投稿时再启用 |
| 24 | CONSORT/STROBE 详细 checklist | 间接参考——Writer 可在描述引用论文时提及方法学合规，但不需要完整 checklist |
| 25 | Anti-AI 5 维评分 | 需额外 LLM call 做 judge，ROI 待评估 |

### Domain DB：0/18 实现（符合预期）

全部 18 项领域数据库知识均未实现，符合 CLAUDE.md："待实施（前置：前端完成）"。蒸馏文档中的 API 细节（AREA 语法、async polling、pchembl_value、跨库 ID bridge map）是实现时的直接参考。

优先级排序（参考 `docs/research/2026-03-30-domain-database-survey.md`）：
1. ClinicalTrials.gov v2（Phase 1）
2. OpenFDA drug labels + FAERS（Phase 1）
3. ChEMBL（Phase 2）
4. PubChem（Phase 2）
5. Open Targets（新增——蒸馏文档补充的高价值源，原 survey 未覆盖）
6. **临床指南**（新增——NICE/WHO/ADA/AHA/NCCN/CPIC，论文+试验+指南三角验证闭环。参考：`OpenClaw-Medical-Skills/skills/tooluniverse-clinical-guidelines/SKILL.md` 41 tools）
7. **Cochrane 系统综述**（新增——Level I 证据，走 PMC E-utilities 管线，无需专用 API。详见 `2026-04-06-cochrane-campbell-ecosystem-survey.md`。注：之前 2026-03-29 调研错误标为"无公共 API"，已更正）
8. UniProt/KEGG/DrugBank（Phase 3）

---

## 实施建议

**最高 ROI 改动**：P0 bug fix + P1 的 4 条 prompt 改动。总工作量约 30 分钟，纯文本编辑，零架构改动。预期效果：
- AI 去味 → 报告可读性显著提升（最直观的用户感知改善）
- Argument-driven → 综述质量从"总结"升级为"论证"
- Parenthetical citation → 行文从"学者导向"升级为"观点导向"
- PICO → 药学场景检索精度提升

**第二优先级**：P2 的 GRADE/PRISMA/拒稿 checklist 融入（仍然是 prompt 改动，但需要更多思考如何与现有 prompt 结构融合）。

**第三优先级**：P3 的代码改动（evidence honesty、rate limiting、MeSH、citation verification）。
