# DR 写作质量管线设计：从 RP 写作规则到全链路引用纪律

> 日期：2026-05-11
> 状态：设计完成，待实施
> 前置依赖：无（纯 prompt 改动，不涉及代码逻辑）
> 影响文件：`src/Services/Query/DeepResearch/Prompts.ts`

## 1. 问题定义

DR Writer 有 14 条写作规则 + 20 条 anti-pattern，但 Reviewer 一条都不检查——写作质量完全靠"自觉遵守"。同时，Writer 对引用没有纪律：同一篇论文反复引用（当前 DR 仅搜到 ~33 篇，核心 5 篇各被引 5-8 次），产出更像读书报告而非综述。

问题不只在 Writer——如果语料库只有 33 篇，Writer 想不重复也没得选。必须全链路联动：Coordinator 拉开文献池 → Research Agent 增加多样性 → Evaluator 审计重叠度 → Writer 执行引用纪律 → Reviewer 检查违规。

成功标准：
- Writer 输出中，同一 [ctx-xxx] 在全篇出现 ≤1 次（除非无替代源且显式标注）
- Reviewer 能检测并标记写作质量违规（AI 词、标点、句式、引用集中度）
- 语料库 unique papers ≥ sub-questions × 5（目标 40+，当前 ~33）

## 2. 调研发现

### 2.1 RP 写作规则 vs 现有 skill 体系

对照用户总结的 `writing_rules_summary.md`（8 大类规则，来自 RP 实际修改踩坑）与 4 个 superpowers skill（academic-paper / academic-english-polisher / academic-ai-decontaminator / academic-logic-auditor）：

- **词汇/AI 黑名单**：`decontaminator` 的 70+ 词列表覆盖了用户 37 词的绝大部分。用户额外有短语级规则（"paradigm shift"、"Not only X but also Y"、"It is worth noting that"）和修饰语规则（不堆叠形容词、删无信息副词），skill 未显式覆盖。
- **标点规则**：用户极端严格（只允许逗号和句号）。Skill 只提"减少破折号"。
- **引用管理**：所有 skill 完全不涉及引用密度、重复引用、引用-论述匹配验证。
- **结构/风格**：用户的漏斗结构、不剧透、机制因果链等规则部分被 `academic-paper` 覆盖，但缺少 enforce 机制。

**设计含义**：Skill 是通用 CS 顶会工具，用户是药学领域，审稿标准不同。DR prompt 已经内置了比 skill 更严格的规则（14 条 Writing Rules），但缺少 Reviewer 端的 enforce。

### 2.2 现有 DR Writer Prompt 覆盖度

逐条对照 `writing_rules_summary.md` 与 `Prompts.ts` L219-372（Writer prompt），已覆盖 ~90%：

| 已覆盖 | Writer Prompt 位置 |
|--------|-------------------|
| 禁用破折号 + BAD/GOOD 示例 | L287-291 |
| 禁用分号 | L292 |
| 冒号仅限枚举 | L295-297 |
| 括号仅限缩写/数值 | L298-302 |
| 句长 ≤30 词 + 长短节奏 | L311 |
| ≤2 个逗号从句边界 | L312-314 |
| AI 黑名单词 37 个 | L326 |
| 不堆叠形容词 | L328 |
| 删除无信息修饰语 | L327 |
| 禁止 throat-clearing | L329 |
| 禁止 -ing 尾巴 / "serves as" | L331 |
| 段首不以作者名开头 | L255 |
| 按主题组织，不按论文 | L257 |
| 矛盾处理 + 对冲语言 | L259-260 |
| 证据加权 | L262 |
| 机制因果链逐步 | L266-267 |
| 术语一致性 | L335 |
| 不剧透结论 | L339 |
| 过渡句推进论证 | L276 |
| 段尾不需 mini-conclusion | L338 |

**未覆盖（需补充）**：

| 规则 | 来源 |
|------|------|
| 数值范围用 "to" 不用 en-dash（"100 to 200 nm"） | §1 标点 |
| 技术名词不用所有格（METHOD's → the performance of METHOD） | §2 语体 |
| 禁止缩略形式（it's → it is） | §2 语体 |
| "suffer from" → "exhibit"，"bottleneck" → "limitation" | §2 替换 |
| "has attracted particular attention" → 直接陈述 | §2 短语 |
| 过度概括须显式限定 + 限定语模板 | §6 证据 |
| 引用放在论述结论性位置，不在每个子句后挂 tag | §4 引用密度 |
| 同 section 内同 [ctx-xxx] 不出现 2+ 次 | §4 适配 |
| 全篇一篇一引（严格版） | §4 适配 |
| 通用知识可不引用 vs 具体数据必须引用的边界 | §4 处理 |

### 2.3 Reviewer Prompt 缺口

当前 Reviewer（L557-634）检查 4 个维度：D1 Synthesis Quality / D2 Balance & Bias / D3 Accuracy & Hedging / D4 Citation Integrity。

**核心缺口**：Writer 有 14 条规则 + 20 条 anti-pattern，Reviewer 一条不查。写作质量零 enforcement。

| 缺失检查项 | 影响 |
|-----------|------|
| AI-telltale 词检测 | Writer 写了 leverage/delve 无人拦截 |
| 标点违规（破折号、分号） | 违规穿透到最终输出 |
| 句式检查（长度、节奏、嵌套） | 单调中等长度 AI 文风无人发现 |
| 修饰语堆叠 | 形容词连用无人拦截 |
| 术语一致性 | 同义词循环无人发现 |
| 引用集中度 | 同一 [ctx-xxx] 出现 5 次无人标记 |
| 引用内容验证 | chunk 脱离上下文可能不支持论述 |
| 逐句引用模式 | annotated bibliography 风格无人检测 |

### 2.4 参考综述引用模式实证

全文阅读 Pardi 2018（Nature Reviews Drug Discovery，6000+ 被引，220+ 参考文献）的引用模式：

| 引用 | 论文 | 正文出现次数 | 性质 |
|------|------|-------------|------|
| [22] Bahl 2017 | Moderna H10N8 临床 | ~10 次 | 跨 6+ section 引不同数据 |
| [9] Karikó 2008 | pseudouridine | ~7-8 次 | 领域奠基论文 |
| [13] Karikó 2011 | FPLC 纯化 | ~7-8 次 | 领域奠基论文 |
| [91] Alberer 2017 | CureVac 狂犬临床 | ~5-6 次 | 详细讨论 |
| 其余 ~190 篇 | — | 各 1 次 | 85-90% |

实际规律：**绝大多数论文只引一次（85-90%），奠基性论文跨 section 引不同数据。**

**但这不适用于 LLM**——用户洞察："LLM 天生就会偷懒，所以我还是不放松，只能是原则上不能引用两次，除非不能引用其他文献。" Pardi 是人类写的，人类在 220 篇里选择重引 [9] 是因为 Karikó 的工作确实是每个 section 都需要引的奠基数据；LLM 重引 [ctx-xxx] 是因为它排在 search_library 结果最前面、最省事。两种重引的成因完全不同。对 LLM 用严格规则 + 例外机制是正确策略。

### 2.5 管线级引用集中度漏洞

当前管线缺口链：

```
Coordinator: sub-questions 文献池重叠 → 实际去重后只有 ~33 篇
Research Agent: 只要求 ≥5 篇/sub-question，无多样性要求
Evaluator: 不检查跨 sub-question 文献重叠
Writer: 无引用纪律，search_library 排名高就引
Reviewer: 不查引用集中度
→ 结果：33 篇论文，核心 5 篇各被引 5-8 次 = 读书报告
```

用户洞察："这种情况是不是需要修改 researcher？让上下游联动？"——**如果 Writer 不能重引，但语料库只有 33 篇，Writer 只能编或违规。问题的根在上游。**

## 3. 设计讨论过程

### 3.1 写作规则是否适用于 DR

初始判断将引用管理和结构规则标为"N/A——不适用于 DR"。用户纠正："除了提到具体方法论和文献管理的部分，其他我觉得都适用，你再看看。"

重新审视后，绝大部分规则确实适用：
- 标点、词汇、句式、AI 黑名单、修饰语 → 完全适用（与文体类型无关）
- 引用密度、引用-论述匹配 → 适用（DR 也会逐句引用、也会引用不匹配）
- 漏斗结构的具体三段式 → 不适用（RP 特有的 Background → Previous Research → Objectives）
- 设计需求与构件对齐 → 不适用（RP 特有）
- 参考文献列表维护 → 不适用（DR 系统自动处理）
- 引用全文验证的具体 Zotero 操作 → 不适用（人工流程），但 Reviewer 可以用 `read_paper` 抽查

**排除项（6 条）**：RP 漏斗三段式、设计需求对齐、Background 不透露方案组件、"一篇一引"字面版（综述核心文献需跨 section 引不同数据）、Zotero 操作流程、参考文献列表维护。

**适用项**：其余全部，含引用密度、引用集中度（适配版）、引用内容验证（Reviewer 抽查）。

### 3.2 "一篇一引"规则的 DR 适配

用户最初假设参考综述"基本上没有多次引用"。实证检查 Pardi 2018 后发现不成立——奠基论文被引 7-10 次。

但用户没有因此放弃这条规则，而是给出了更深的判断："假设你 10 篇文章就写完了，每次就是引用不同段落证明不同问题，这是 review 吗？" 以及 "LLM 天生就会偷懒，所以我还是不放松，只能是原则上不能引用两次，除非不能引用其他文献。"

这把规则从"格式要求"提升到了"证据基础广度的质量信号"——引用集中度高 = 搜索不够广 = 不是真正的综述。对 LLM 用严格规则 + 显式例外是正确的策略，因为：
1. 人类重引是深思熟虑后的选择（220 篇里选 5 篇重引）
2. LLM 重引是偷懒（search_library 排名高就引，不换关键词找替代源）
3. 严格规则逼 Writer 去搜索 → 间接扩大语料使用率

**结论**：全篇一篇一引作为默认规则。Writer 想要重引时必须先 search_library 找替代源，找不到才可重引并标注 "evidence from a single study"。

### 3.3 管线级联动

用户提出核心问题："这种情况是不是需要修改 researcher？让上下游联动？"

分析后确认：光改 Writer 等于"不许你用同一篇论文，但语料库里只有 33 篇"。必须全链路改：

| 阶段 | 当前问题 | 改动 |
|------|---------|------|
| Coordinator | sub-questions 文献池重叠 | 要求文献池分化 |
| Research Agent | ≥5 篇/sub-question，无多样性 | ≥8 篇，≥4 独立研究组 |
| Evaluator | 不查跨 sub-question 重叠 | 去重审计 + 总量门槛 |
| Writer | 无引用纪律 | 一篇一引 + 结论性位置 |
| Reviewer | 不查写作质量 / 引用集中度 | D5 + D4 强化 |

这直接挂钩已追踪的 "DR 搜索覆盖率不足——单次 DR 仅搜到 ~33 篇，应 100+" 问题。引用纪律是 enforce 机制，搜索覆盖率是根因。

## 4. 设计方案

所有改动均在 `src/Services/Query/DeepResearch/Prompts.ts`，纯 prompt 文本修改。

### 4.1 Coordinator 改动（buildCoordinatorPrompt，~3 行）

在 `## Quality Criteria` 末尾追加：

```
- Sub-questions should draw from DIFFERENT literature pools. If two sub-questions would return
  largely the same search results, they are not differentiated enough — merge or re-angle.
```

### 4.2 Research Agent 改动（buildResearchAgentPrompt，~6 行）

**修改 Goal**（L111）：

```
Ingest ≥8 relevant papers from ≥4 independent research groups and gather ≥3 high-quality
evidence chunks. "Independent" = different corresponding authors / institutions.
```

**追加到 Protocol**（在 step 6 FOUNDATIONAL WORK 之后）：

```
7. **DIVERSITY CHECK**: If the first two search rounds return papers that heavily cite each other
   (same research network), add a query using adjacent-field keywords or different terminology
   to bring in independent perspectives.
```

### 4.3 Evaluator 改动（buildEvaluatorPrompt，~6 行）

**追加到 Assessment Criteria**（L189 之后）：

```
- **Citation diversity**: After assessing all sub-questions, check for over-reliance.
  If any single paper appears as keyPaper for ≥3 sub-questions, flag as "corpus over-reliance" —
  either sub-questions need sharper differentiation or additional independent sources are needed.
- **Corpus size**: Total unique papers should be ≥ (number of sub-questions × 5). Below this
  threshold, the Writer will be forced to re-cite the same papers across sections.
```

### 4.4 Writer 改动（buildWriterSectionPrompt，~25 行）

#### 4.4.1 新增 Rule 15: CITATION DISCIPLINE（在 Rule 14 之后）

```
15. CITATION DISCIPLINE:
- Each [ctx-xxx] should appear AT MOST ONCE in the entire report. When a paper could support
  multiple claims, place it at the MOST relevant, important, and precisely matching location.
  For the other locations, search_library with different keywords to find independent sources.
- Only re-cite if search confirms no alternative source exists. In that case, you MUST note
  "evidence from a single study [ctx-xxx]" — this signals a limitation, not lazy citation.
- Place citations at analytical conclusion points, not after every clause. BAD: "X is Y [ctx-a].
  Z is W [ctx-b]. This shows Q [ctx-c]." GOOD: "X is Y, and Z is W, together showing Q [ctx-a][ctx-b][ctx-c]."
- Never cite the same [ctx-xxx] in consecutive sentences.
- Common knowledge (widely accepted facts in the field) needs no citation. Specific data,
  non-consensus claims, and quantitative results always need citations.
```

#### 4.4.2 Anti-patterns 补充（在 L326 列表末尾追加）

```
- Possessive forms on technical nouns: METHOD's performance → the performance of METHOD.
  This applies to all method names, model names, system names, and dataset names.
- Contractions: it's → it is, don't → do not, can't → cannot. No exceptions.
- "suffer from" → "exhibit"; "bottleneck" → "limitation"; "has attracted particular attention" →
  state the finding directly
- Numerical ranges: use "to" not en-dash. "100 to 200 nm", "pH 5.0 to 6.5". Do not use "–".
```

#### 4.4.3 Rule 13 扩展：过度概括限定模板

在现有 Rule 13 末尾追加：

```
When generalizing from limited evidence, explicitly bound the scope. BAD: "X is effective
independent of drug payload" (based on 2 drugs). GOOD: "X may improve retention across multiple
drug classes, though current evidence is limited to anthracyclines and anthraquinones."
Template: "may [verb] across [broad scope], though evidence is limited to [actual scope tested]."
```

#### 4.4.4 Rule 12 补充：不剧透强化

在现有 L339 anti-pattern 之后追加说明：

```
The opening section states the QUESTION and establishes why it matters — not the answer. Core
insights should emerge through the evidence in body sections. The reader arrives at the conclusion
alongside the argument, not before it. If you find yourself writing "This review will show that X
is superior" in the introduction, delete it.
```

### 4.5 Reviewer 改动（buildReviewerPrompt，~25 行）

#### 4.5.1 新增 D5. WRITING QUALITY（在 D4 之后）

```
### D5. WRITING QUALITY (0-2)
Does the text read like a human researcher wrote it, or like an AI generated it?
Check for:
- AI-telltale words: leverage, delve, elucidate, pivotal, unveil, intricate, endeavor, underscore,
  substantiate, ameliorate, scrutinize, tapestry, testament, showcase, quintessential, vibrant
- Banned punctuation: em-dashes (—), semicolons (;). Colons only for enumerated lists.
  Parentheses only for abbreviations and numerical data.
- Sentence rhythm: monotonous medium-length prose (all 20-25 words) = AI tell. Look for
  variation: long analytical (25-35 words) followed by short declarative (8-15 words).
- Adjective stacking: 2+ adjectives on same noun ("a genuine, substantial, clinically meaningful advance")
- Throat-clearing: "It is worth noting that", "It should be noted that" — should be deleted
- Synonym cycling: same concept called different names across paragraphs
- -ing tails: "highlighting the importance of..." — should be rewritten
- Copula avoidance: "serves as" / "represents" / "marks" instead of "is"
- Possessive forms on method/system names: METHOD's → the performance of METHOD
  0 = pervasive AI patterns throughout; 1 = scattered issues; 2 = natural academic prose
```

#### 4.5.2 D4 强化：引用集中度 + 内容验证

在 D4 末尾追加：

```
- Citation concentration: scan [ctx-xxx] tags across the report. Any [ctx-xxx] appearing 2+ times
  = MAJOR (over-reliance on single source, signals insufficient literature search). If 3+ times in
  same section = CRITICAL. Exception: if the report explicitly marks "evidence from a single study",
  this is acknowledged, not a violation.
- Spot-check verification: pick 2-3 citations where the claim is strong but the evidence chunk is
  brief. Use read_paper to read surrounding context and verify the chunk genuinely supports the
  attached claim. Citation-claim mismatch (chunk says opposite of what the text claims) = CRITICAL.
```

#### 4.5.3 D1 强化：逐句引用检测

在 D1 末尾追加：

```
- Sentence-by-sentence citing: if 3+ consecutive sentences each end with a separate [ctx-xxx]
  and no synthesis connects them, flag as MAJOR (annotated bibliography pattern, not synthesis).
```

#### 4.5.4 Reviewer Scoring 更新

评分总结格式从 `D1=X D2=X D3=X D4=X` 改为 `D1=X D2=X D3=X D4=X D5=X`。

### 4.6 改动量汇总

| 位置 | 改动类型 | 估计行数 |
|------|---------|---------|
| Coordinator | Quality Criteria 追加 | ~3 行 |
| Research Agent | Goal 修改 + Protocol step 7 | ~6 行 |
| Evaluator | Assessment Criteria 追加 | ~6 行 |
| Writer Rule 15 CITATION DISCIPLINE | 新增规则 | ~10 行 |
| Writer Anti-patterns 补充 | 追加 4 条 | ~5 行 |
| Writer Rule 13 扩展 | 过度概括模板 | ~3 行 |
| Writer Rule 12 补充 | 不剧透强化 | ~4 行 |
| Reviewer D5 新维度 | 新增完整维度 | ~12 行 |
| Reviewer D4 强化 | 引用集中度 + 内容验证 | ~7 行 |
| Reviewer D1 强化 | 逐句引用检测 | ~3 行 |
| Reviewer Summary 格式 | 加 D5 | ~1 行 |
| **合计** | | **~60 行** |

## 5. 实施路线图

**单阶段实施**，所有改动在同一文件（`Prompts.ts`）内完成。

1. **Writer prompt 改动**（~22 行）：Rule 15 + anti-patterns 补充 + Rule 13 扩展 + Rule 12 补充
2. **Reviewer prompt 改动**（~23 行）：D5 + D4 强化 + D1 强化 + Summary 格式
3. **上游 prompt 改动**（~15 行）：Coordinator + Research Agent + Evaluator

验证方式：跑一次完整 DR，检查：
- Writer 输出中 [ctx-xxx] 重复率（目标：0 或仅标注了"single study"的例外）
- Reviewer 是否检测到 D5 违规（如有）
- 语料库 unique papers 数量（目标：≥40）

## 6. 开放问题

1. **Research Agent ≥8 篇的 step 预算影响**：当前 `maxSteps` 限制下，增加目标篇数是否需要增加 step 上限？如果 search_online 返回 30 candidates 但只 ingest top 5-7，提高到 top 8-10 不增加 step，只需改 ingest 数量。
2. **D5 评分权重**：当前 D1-D4 各有分数但未设总权重。D5 是否应该影响 revision 决策？建议：D5=0 时标为 MAJOR（不阻塞 revision），D1-D4 的 CRITICAL 仍是唯一阻塞条件。
3. **Reviewer 的 read_paper 调用成本**：抽查 2-3 个引用会增加 Reviewer 的 tool call 数。当前 Reviewer 已有 `search_library` + `get_corpus_overview`，加 `read_paper` 在 step budget 内是否可行？
4. **与搜索覆盖率优化的关系**：本方案通过纪律 enforce 间接推动覆盖率提升，但根因（fulltext API 超时 + Sci-Hub 延迟导致 ingest 失败）未解决。如果 ingest 成功率不变，增加 target 到 ≥8 可能仍然只得到 ~5 篇有效论文。
5. **Evaluator 触发二轮研究的门槛**：当前 Evaluator 可以 flag "insufficient" 触发 Research Agent 再跑一轮。引用多样性不足（corpus over-reliance）是否也应触发二轮？

## 7. 信息来源

**参考文献分析：**
- Pardi N, Hogan MJ, Porter FW, Weissman D. mRNA vaccines — a new era in vaccinology. *Nat Rev Drug Discov*. 2018;17(4):261-279. — 全文阅读，引用模式实证分析

**用户文档：**
- `d:\onedrive\A研究生\申博\RP\writing_rules_summary.md` — RP 写作规则总结（8 大类，来自实际修改踩坑）

**项目文件：**
- `src/Services/Query/DeepResearch/Prompts.ts` L219-372（Writer prompt）、L557-634（Reviewer prompt）、L42-97（Coordinator）、L102-160（Research Agent）、L164-215（Evaluator）
- `docs/research/refs/` — 4 篇 DR 写作质量参考基线（Hou 2021 / Pardi 2018 / Mitchell 2021 / Lazebnik 2002）

**Skill 对照：**
- `academic-paper` v2.5（12-agent pipeline，writing_quality_check.md）
- `academic-english-polisher`（所有格禁用、缩略形式禁用、零错误原则）
- `academic-ai-decontaminator`（70+ AI 黑名单词，中英双语）
- `academic-logic-auditor`（术语一致性、逻辑矛盾检测）

**用户领域知识：**
- "LLM 天生就会偷懒，所以我还是不放松，只能是原则上不能引用两次，除非不能引用其他文献" — 对 LLM 用严格规则 + 显式例外的策略依据
- "假设你 10 篇文章就写完了，每次就是引用不同段落证明不同问题，这是 review 吗？" — 引用集中度 = 证据基础广度的质量信号
- "这种情况是不是需要修改 researcher？让上下游联动？" — 管线级思维，单点 prompt 改动不够
