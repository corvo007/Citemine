# DR 最新运行复盘、发展回溯与改进方向

> 日期：2026-10-24
>
> 状态：复盘完成。§5 四项根因修复已提交；用户 10-24 指示 §6 全部实施，进度与验证见 [修复追踪](../plans/2026-10-24-dr-fix-tracker.md)。验证以冻结写作回放为主，未跑完整 E2E
>
> 对象：2026-10-19/20 司美格鲁肽 DR（`q-1792427676269-ut3cyx` 首跑失败 → `dr-resume-semaglutide-20261020` 恢复完成），报告 `data/last-dr-report.md`
>
> 依据：本仓库 DB 事件与日志、`outputs/semaglutide-20261020/dr-test/`（当晚运行评估与恢复日志）、Codex 会话 `01a0e0ce`（10-19/20）、3 月至 7 月 DR 文档、07-27 分阶段计划；openFDA / DailyMed / Drugs@FDA 公开接口 10-24 实测

## 1. 结论

1. **报告主体可用，但仍是需要人工核查的初稿。** STEP 1/2/4/5、SELECT、FLOW、OASIS 4、ESSENCE、EVOKE 的主要数字与来源一致，论证结构（证据三角、estimand、安全性按证据类型分级）明显强于逐篇复述。但有一个实体与数值绑定错误、两处全文自相矛盾、一份过时的监管标签，且首跑在 66 分钟后因一次 LLM 超时整轮失败，靠开发脚本才恢复成稿。
2. **成稿错误几乎都不在写作 Prompt，而在两个系统性缺口。** 第一，系统对"自己做过什么"没有结构化记录，过程声明（查了哪些库、哪些库没取到）全靠模型记忆和审稿人旧文本。第二，7 月的设计前提在 10 月扩源和换模型后漂移：显式来源义务只认 3 个源、批量并行假设模型用 `batch_execute`、参数清洗假设数字串都是数字。三处都是第一原则 #20（前提漂移）的同一类问题。
3. **今晚修复 4 项根因**（§5）：参数按 schema 修复、代码记录的来源活动台账、单次回复内只读工具并发、LLM 故障等待。均为二值不变量或传输层问题，没有新增语义门禁，也没有改任何文风规则或模型配置。
4. **建议调整 07-27 分阶段计划的顺序**：本轮实测中 Writer 单步最大输入 79.5K tokens、Writer 总输入 4.27M（07-27 立项依据是 265K / 9.3M），context 膨胀已不是 DeepSeek 下的主要问题。成稿错误集中在 Reviewer → Revision → Abstract 接口和语义绑定上，应先做 Phase 4（结构化 issue + 修改前核对），再做 Phase 1。详见 §6。

## 2. 最近一次 DR 的事实

| 项目 | 数值 | 来源 |
|---|---|---|
| 问题 | 中文司美格鲁肽调研，显式要求 CT.gov、CTIS、EUCTR、Drugs@FDA、EMA、欧盟上市登记，必要时 FDA 说明书、FAERS、PubChem、UniProt；目标 6,000–10,000 汉字 | `queries.question` |
| 模型 | 全部角色官方 DeepSeek（`deepseek-reasoner` 别名，服务端返回 `deepseek-flash`） | 当晚评估 |
| 首跑 | 8 个研究分支完成，Evaluator 阶段 `Request timed out.`，66.5 分钟后整轮失败 | `final-run-metrics.json`、日志 17:39–17:41Z |
| 恢复 | `scripts/resume-dr.ts` 从 Evaluator 重跑到成稿，41.4 分钟；**不重启第二轮研究** | 同上 |
| 费用 | DeepSeek 余额 ¥6.26 → ¥1.89（两段合计 ¥4.37，不含 embedding / rerank） | 同上 |
| 语料 | 152 篇，135 篇标记全文 | 同上 |
| 引用 | 84 篇论文 + 13 条数据库/标签/FAERS 快照；编号全部可解析，13 条快照可离线恢复 | 同上 |
| 篇幅 | 正文 11,789 汉字（超目标上限约 18%） | 同上 |
| 恢复段 token | Writer 77 步 4.27M 输入，单步最大 79.5K；Evaluator 30 步 3.15M，单步最大 175K；Reviewer 16 步 1.30M | 恢复日志统计 |
| 工具使用 | 首跑：`search_online` 69、`search_library` 108、`batch_execute` 75、`ingest_papers` 30、`read_paper` 2；恢复：`search_library` 135、`read_paper` 13 | `final-run-metrics.json` |

## 3. 问题清单与根因

每条先写现象，再写已核实的因果链。"已修"指 §5 的提交，"待做"指 §6 的条目。

### 3.1 摘要与正文、引用清单矛盾（已缓解：来源活动台账；根治见 §6 P0-1）

**现象**：最终摘要写"EMA、CTIS 与欧盟上市登记未取得可引用记录"，而 §1 与参考文献 [20]–[24] 实际引用了 3 条 EMA 和 2 条欧盟上市登记记录。

**因果链**（恢复日志 2259–2325 s）：

1. Reviewer 看到 Evidence Unit Map 里没有 EMA / eu_union 记录，提出 CRITICAL issue，建议"要么补 EMA 与 CTIS 记录，要么改写成已核实的说法：'本轮以旧 EUCTR 记录核对欧洲登记状态，EMA 与 CT…'"。
2. Revision 选择了前者，补查并引用了 EMA 和欧盟上市登记记录。
3. 最终摘要在修订后重新生成（`Writer.ts` Phase 6b），输入是修订后正文 + **修订前**的 Reviewer 原文。Prompt 已写明"只采纳与修订后正文一致的意见，不要复用被替代的措辞"，模型仍照抄了审稿人给出的现成句子。

这是教训 #69（输入中的格式样本会通过 in-context learning 被复制）的又一例。只靠 Prompt 禁令约 30% 失败率，且没有任何结构化事实告诉摘要"现在到底引用了什么"。

### 3.2 声称覆盖 Drugs@FDA，实际从未查询（已修，未经 E2E 验证）

**现象**：§1 方法段写"覆盖 ClinicalTrials.gov、旧 EUCTR、CTIS、Drugs@FDA、EMA 与欧盟上市登记"；工具事件里没有任何 `source=drugsfda` 的调用。

**根因**：`Lib/RequestedDomainEvidence.ts` 在 07-27 设计时只把 CT.gov、FDA label、FAERS 三个显式点名的来源变成二值义务，而且只匹配英文写法。10-19/20 接入的 14 个数据库源（CTIS、EUCTR、Drugs@FDA、EMA、Union Register、PubChem、UniProt 等）从未进入这个检测；中文"FDA说明书"也匹配不上。用户点名的 5 个欧美监管源全部没有义务约束，过程声明也没有任何事实可对照。

### 3.3 PubChem 记录读取全部失败（已修）

**现象**：首跑 6 次、恢复 2 次 `get_database_record(pubchem)`，全部报 `expected string, received number`。

**根因**：`sanitizeLlmArgs` 在 Zod 校验前把所有 ≤15 位纯数字字符串转成数字，CID `"56843331"` 变成 `56843331`。同一缺陷也会让纯数字的检索词（如 `"2024"`）使 Coordinator 整个子任务被静默丢弃（`coordinatorTodoOutputSchema.searchQueries` 是字符串数组）。

### 3.4 §6 与 §9 对标签覆盖的说法矛盾（部分改善，待做 Phase 4）

**现象**：§9 写"本轮只取到 NDA213051 一份美国标签，另两份注射剂标签未能读取"，§6 却引用了 WEGOVY [61] 与 Ozempic 注射剂 [62] 标签。

**因果**：Reviewer 把它列为 MAJOR issue。Revision 一次最多改 4 节（`MAX_REVISION_SECTIONS`），按 CRITICAL → MAJOR 排序；本次恰好改了 §1、§3、§7、§8 四节，§9 与 §2、§6 原样保留（草稿与终稿 section 事件逐节比对）。今晚的来源活动台账让 Reviewer 和 Revision 都能看到代码记录的事实，减少这类矛盾的产生；但"审稿意见是否被处理"仍然没有结构化追踪，这正是 07-27 Phase 4（typed issue + disposition）要解决的。

### 3.5 化合物表格行错配（待做，语义问题）

**现象**：§2 把 Lau 2015 Table 1 中 analogue 6 的数值（IC50 0.28 nM / 148 nM，比值 527，EC50 3.8 pM）写成司美格鲁肽。Table 3 有一行明确标着 `semaglutide`（0.38 / 357 / 940 / 6.2）。

**已核实的事实**：

- 提取没有问题。`ctx-54e100626f13`（Table 1）的行标签清楚，"6" 行是 Arg34 + C18 diacid + γGlu-2xOEG，即**没有 Aib8 的**司美格鲁肽前体；表题写的是 "Derivatives of Arg34 GLP-1"。
- Writer 自己注意到了矛盾：思考链写"0.38 nM from abstract assay vs 0.28 in table — I should note the minor discrepancy? Different assay formats"（恢复日志 1162 s），然后用"测定方法不同"把矛盾解释掉，没有去找标着 semaglutide 的那一行。
- Reviewer 没有标出：它只核对了摘要里的 0.38 nM 与"约为利拉鲁肽三分之一"（日志 2278 s），§2 的 0.28 / 148 / 527 / 3.8 没有回查行标签。

**判断**：这是"同一来源内数值不一致时，先怀疑实体、行、条件绑定错了"的通用核查习惯缺失，跨领域都会出现（化合物、队列、剂量组、亚组）。按第一原则 #12 属于 Prompt 职责，代码无法判断。

### 3.6 Wegovy 标签取到 2024 年再包装商版本（待做，数据源缺口）

**现象**：[61] 是 A-S Medication Solutions 的 WEGOVY SPL（2024-04-23，v6），报告因此无法核实 2025–2026 年的新适应证。

**10-24 实测的根因**：不是候选排序问题，而是 **openFDA label 端点里根本没有 Novo Nordisk 当前的注射剂标签**。

| 来源 | 结果 |
|---|---|
| openFDA `drug/label`，`substance_name=SEMAGLUTIDE` | 共 5 条：Novo 只有口服 NDA213051；Ozempic NDA209637 与 Wegovy NDA215256 只有 A-S Medication Solutions 再包装版本 |
| DailyMed `spls?drug_name=wegovy` | Novo 的 WEGOVY SPL `ee06186f-…`，v19，2026-06-30，同时覆盖注射剂与片剂 |
| openFDA `drug/drugsfda`，NDA215256 | sponsor NOVO；2026-03-19 有 Efficacy 补充申请获批 |

当晚人工调研能拿到 2026 年 Wegovy 标签，是因为直接读了 Drugs@FDA 的 PDF。DR 的 `get_drug_label` 只走 openFDA，又没有标出"标签持有人不是申请人"，模型无从知道它拿到的是滞后副本。

### 3.7 推断超出证据（待做，Reviewer 职责）

当晚评估列出三处：用 STEP 1 / STEP 2 跨试验比较断言"糖尿病没有削弱体重通路"；把每日剂量乘以 7 与每周剂量比较后讨论"暴露相近"；把胆囊与胰腺炎结果差异归因于基线风险。Reviewer 抓到了一处剂量计算错误（6 倍），其余没有被标出。这属于 Reviewer rubric 的 D3，不建议用代码处理。

### 3.8 覆盖面可能的遗漏（观察，未逐项核实）

Reviewer 自己指出缺 PIONEER 6；SOUL 主文只有摘要（MACE 结果经二次分析转引，§6 使用处没有标注层级）；SURMOUNT-5 只引了生活质量分析，没有引头对头减重主结果；青少年肥胖（STEP TEENS）没有涉及。这些是内容层面的观察，需要领域人工判断是否属于问题范围。

### 3.9 运行稳定性与耗时（部分已修）

- **单点失败**：Evaluator 的 `chatWithTools` 三次尝试（stream terminated → request timed out → timed out）都落在约 80 秒内，错误直接结束整轮，66 分钟研究成果只能靠 1,409 行的开发脚本恢复（已修一半，见 §5.4；产品内断点续跑见 §6 P1）。
- **长尾**：安全性分支一次回复里发了 9 个 `search_online`，代码逐个执行约 9 分钟（已修，§5.3）；同一分支一次 `ingest_papers` 441 秒；OpenAlex 429 和 reranker 30 s 超时多次重试（待做 P2）。

## 4. DR 发展回溯

### 4.1 时间线

| 时间 | 变化 | 证据 |
|---|---|---|
| 03-16 ~ 03-30 | Phase 8 初版 → Todo 工具、Prompt 重写、逐段生成；报告从截断的 2K 词到完整成文 | `docs/plans/2026-03-28-dr-quality-master-plan.md` |
| 04-27 ~ 04-29 | 旧 Writer 评估 36/100 → Writer Pipeline v2（顺序写作 + 独立 Reviewer + 综合规则）；`injectTodoReminder` 不改历史消息，cache 命中 40% → 82%（教训 #50） | `docs/plans/2026-04-27-dr-evaluation-report.md`、`2026-04-28-writer-pipeline-redesign.md` |
| 05-07 ~ 05-14 | 每节独立 agent，首次 23K 词 / 84 refs，但成本 $0.85 → $19.61；05-12 引用纪律回归到 27 refs（Goodhart、evaluator 阈值、revision all-or-nothing） | `docs/research/2026-05-14-dr-development-summary-and-roadmap.md` |
| 06-04 ~ 06-25 | 质量回归修复与稳定性两轮，06-23 E2E 18/22 零 crash；社科题（自我认知）评估优于药学题 | `docs/plans/2026-06-22-dr-evaluation-self-cognition.md` |
| 07-01 | 与 Claude Science 3 分钟综述对比，确认 DR 价值在"替你读文献"而非成文速度 | 会话 `b5176cb7` |
| 07-21 ~ 07-27 | 短引用标签、CT.gov / FDA / FAERS 冻结证据、终端综合区合并；07-24 用户纠偏"不能针对一类问题特调"，07-25/27 收敛为 D1–D8 与分阶段计划（**未实施**） | `docs/plans/2026-07-23-…`、`2026-07-27-dr-quality-improvement-phased-implementation-plan.md` |
| 10-19 ~ 10-21 | 14 个生命科学/监管数据库接入 DR；数据库指南拆为原则常驻 + `database_guide` 按需；本次司美格鲁肽实测 | `docs/plans/2026-10-19-domain-expansion-implementation.md` |

### 4.2 反复出现的模式

1. **前提漂移比单点 bug 更常见。** 本轮四个根因里三个是旧前提失效：显式来源检测停在 07-27 的三源；`AgentLoop` 顺序执行多个工具调用的前提是"模型会用 `batch_execute` 并行"（05-07 会话里讨论过并行，但只核对了 `batch_execute`，DeepSeek 实际用原生并行调用）；摘要 Prompt 假设 Reviewer 原文描述的就是当前正文。
2. **过程事实没有结构化通道。** "查了什么、读了什么、引用了什么"至今靠模型记忆和自由文本（审稿意见、handoff）传递，违反第一原则 #12 后半句和教训 #52。07-23 文档把 Run Manifest / provenance 列为暂缓；本轮的来源活动台账是其中最小、最急需的一块。
3. **验证依赖单次付费 E2E。** 07-27 计划已决定不在每个 Phase 后跑付费 E2E；本轮恢复脚本留下的 `recovery-input.json` 和事件流，可以作为冻结回放资产，用于验证 §6 的 Phase 4 和核查规则，不必重新研究。
4. **成本结构变了，优先级需要跟着变。** 07-23 的 E2E 约 $81，本轮两段合计 ¥4.37。Writer context 膨胀在 DeepSeek 前缀缓存下主要影响延迟而非费用，正确性问题的相对权重上升。

## 5. 今晚已实施

全部只改本人范围内的文件，逐个原子提交；同仓库另一会话的 re-extraction 改动未触碰。每次提交前 `tsc`、eslint、prettier 通过；四个零网络 DR 回归全部通过（architecture 65 → 84、shorttags 16、clinical-trials 27、fda 37）。

### 5.1 `0697831` 参数按目标 schema 修复

- `sanitizeLlmArgs` 只保留双重编码 JSON 的结构修复。
- 新增 `parseLlmArgs(schema, args)`（`Lib/LlmHelpers.ts`）：先按 schema 解析，只在 schema 拒绝某个标量的类型时修复该路径（`topK: "10"` → 10、`id: 56843331` → `"56843331"`、`"true"` → true），无法修复时保留原 Zod 错误。DR 全部 18 个工具解析点和 Evaluator 的 todo 输出校验改用它。
- 回归：数字 CID 保持字符串、年份检索词保持字符串、`topK` 字符串转数字、Evaluator `covered`/`paperCount` 修复、不可修复时报原错。

### 5.2 `b77677c` 代码记录的来源活动台账

- `SourceActivity.ts`：`SourceActivityLog` 记录每次真实上游请求（检索/读取、空结果、失败），运行缓存命中和用户取消不计。`DomainEvidenceStore` 的试验、标签、FAERS 请求函数与 `DatabaseEvidenceStore` 的检索/读取都经过它。请求适配器移到 `DomainRequests.ts`，`DomainEvidenceStore.ts` 从 599 行降到 550 行。
- Evaluator、Reviewer、Revision、草稿摘要与最终摘要都收到台账（每个源：检索次数、读取次数、空/失败、正文已引用数；显式点名但从未查询的源单独标出）。最终摘要 Prompt 写明台账优先于修订前的审稿意见。纯文献题没有台账段落，避免把领域源噪声带进非药学报告。
- `detectRequestedDomainEvidence` 增加 14 个数据库源的显式名称检测（含"欧盟上市登记""FDA说明书"等中文写法；HPA、GEO 这类易混缩写要求全称或数据库语境）。被点名但整轮从未查询的数据库产生非致命 hard check，触发 Revision 补查或如实说明；不要求必须引用，因为一个源可以合理地查无相关记录。
- 回归：本次问题原文 → 7 个数据库源 + label/CT.gov/FAERS 都被识别；"HPA axis"不误判；台账正确标出"Drugs@FDA 显式请求、未查询"和"EMA 1 次检索、1 条引用"；同一试验检索第二次命中缓存不重复计数。

### 5.3 `00810fa` 单次回复内的只读工具并发执行

- 新增 `ToolCallSchedule.ts`：一次回复中连续的只读调用（检索、读取、注册库/数据库查询）作为一组并发执行，上限 10（与 `batch_execute` 的非本地调用上限一致）；todo、入库、库成员变更、用户交互、batch 和终止工具保持有序屏障。结果按调用顺序写回消息历史，前缀缓存不受影响；每个调用记录自己的耗时；取消或服务宕机在整组结束后按顺序重抛。
- 预期收益：本次 9 个 `search_online` 的约 9 分钟可降到最慢一次的约 1.5 分钟。**风险**：上游并发增加可能提高 OpenAlex 429 比例，`batch_execute` 已有同等并发，未见新问题类别，但需要下一次 E2E 观察。

### 5.4 `2eba8cc` Agent 步骤等待 LLM 故障过去

- `AgentLoop.callWithGateRetry` 原本只在 LLM 闸门超时时等待。现在 `chatWithTools` 自身三次重试仍以可重试错误失败时，依次等待 60 s、120 s 再试；Agent 消息仍在内存，等待期间不占 LLM 槽位。鉴权错误、服务宕机标记和用户取消照旧立即失败。
- 这只覆盖约 3 分钟内恢复的故障。进程崩溃、电脑睡眠或更长中断仍会丢失整轮，需要 §6 P1 的产品内断点续跑。

## 6. 改进方向（按优先级）

### P0：正确性，下一步优先

**P0-1 先做 07-27 计划的 Phase 4（结构化审稿 issue + 修改前核对），再做 Phase 1。**

- Why：本轮进入成稿的四类错误中，3.1、3.4 直接来自 Reviewer → Revision → Abstract 之间用自由文本传话（审稿意见描述的是旧稿、处理状态不可追踪、一次最多改 4 节导致 MAJOR 被丢下）；3.5、3.7 是 Reviewer 未能识别或 Revision 未核对。Phase 1 的立项依据（单步 265K / 总 9.3M）在本轮已降到 79.5K / 4.27M。
- How：按 07-27 §9 原设计，不改 Phase 1–3 的内容，只改顺序。补充一条：最终摘要只接收"已接受且已修改"或"未解决"的 abstract 相关 issue，不再接收整段 Reviewer 原文，从源头去掉 3.1 的复制样本。
- 验收：用本次 `recovery-input.json` 冻结回放 Writer 阶段（不重新研究），检查 3.1、3.4 两类矛盾是否消失、Revision 是否给出 disposition；再加 07-27 要求的跨领域对照。

**P0-2 监管标签来源补 DailyMed，并标出标签持有人与申请人是否一致。**

- Why：3.6 的根因是 openFDA label 数据缺失原研标签，不是模型挑错。这对任何有再包装商的药物都成立。
- How：(1) `get_drug_label` 的候选与已冻结标签里，用 Drugs@FDA 的 `sponsor_name`（同一 application number）比对 `manufacturer_name`，不一致时标注"再包装/再贴标签版本，可能滞后于申请人现行标签"；(2) 当某 application number 在 openFDA 只有再包装版本时，经 DailyMed `spls/{setid}` 读取申请人现行 SPL 并冻结为同类 `fda_label` 证据。需要新增 DailyMed provider 和 SPL XML 解析，属于领域源扩展，按 `docs/plans/2026-10-19-domain-expansion-implementation.md` 的方式接入。
- 验收：semaglutide、一个无再包装商的药、一个只有仿制药的药三个对照；label 证据的 effective date 与 DailyMed 一致。

**P0-3 同一来源内数值不一致时先查绑定（Writer + Reviewer 各一句 Prompt 规则）。**

- Why：3.5。Writer 发现了矛盾却解释掉了；这类错误跨所有领域的多实体表格（化合物、剂量组、队列、亚组），引用编号检查永远发现不了。
- How：规则只有一句意思，"同一来源对同一量给出不同数值时，先确认每个数值所在的行、列和条件对应哪个实体；只有来源自己解释了差异，才能写成测定或条件差异"。Reviewer 的 D3 抽查对表格来源的数字核对行标签。按 07-24 用户要求，不写入药学特例；按 05-11 教训，单独加、单独验证，不与其他 Prompt 改动同批。
- 验收：冻结回放 §2 写作，确认使用 Table 3 的 semaglutide 行；对照组用一篇非药学多组表格论文。

### P1：稳健性与产品化

**P1-1 产品内阶段级断点续跑。** 研究完成后持久化 Evaluator 输入与 run 状态（evidence registry、domain store 快照、unresolved ledger、来源活动台账），失败后从最近完成的阶段恢复，而不是依赖 `scripts/resume-dr.ts`。与 07-23 暂缓的 Run Manifest 合并设计：台账是 manifest 的第一块，恢复所需状态是第二块。前端提供"从评估阶段继续"。

**P1-2 论文检索也进来源活动台账。** 当前台账只覆盖注册库、监管源和数据库。`search_online` 的每个 provider（PubMed、OpenAlex、Crossref、S2、CORE 等）的检索与失败也应记录，方法段的"检索了哪些库"才有完整事实依据（例如本轮 CORE 返回服务端错误、S2 403 都应可见）。

### P2：效率

- **入库长尾**：一次 `ingest_papers` 441 秒。先用 `--trace` 定位是全文获取、浏览器连接器超时还是 OCR，再决定（教训 #46）。
- **OpenAlex 429 / reranker 30 s 超时**：观察 §5.3 并发后的实际比例，再决定是否把期刊信息补全改为批量请求或调整 gate。
- **篇幅**：11,789 字超目标约 18%，07-23 已记录为残余问题。Outline 阶段把用户字数目标折算成每节预算写进 Outline direction，比事后裁剪更符合第一原则 #7。

### P3：验证方法

- 把本次运行整理为第一份冻结回放资产：问题、`recovery-input.json`（Evaluator 输入）、DomainEvidenceStore 快照、最终报告、§3 的已知错误清单。P0-1 与 P0-3 都先在回放上验收，再决定是否花钱跑完整 E2E。
- 完整 E2E 需要用户单独批准（07-27 约束），且应观察：并发后的工具耗时与 429、台账是否被 Reviewer 用于发现过程声明错误、显式来源义务是否在研究阶段就被满足。

## 7. 未验证与风险

- 四项修复只经零网络回归，没有新的真实 DR 运行；§5.3 并发与 §5.4 等待的效果是根据日志推算的预期，不是实测。
- §5.2 的台账只覆盖本进程的实时请求；用 `resume-dr.ts` 恢复时，首跑的检索不会出现在台账里，已引用的恢复快照会显示为"从冻结快照恢复"。
- §5.2 的显式来源检测是名称匹配，覆盖英文和本轮出现的中文写法；其他语言的点名方式需要按实际问题补充，不应推断主题相关的来源（07-27 §7.2 C）。
- §3.8 的内容遗漏是观察，未经领域专家确认。

## 8. 用户决定（10-24）

1. §6 全部实施，与写作质量翻新一起推进，用追踪表跟踪。
2. 评价金标准是与优秀人类综述对比；可用性披露归集到单独一章。
3. 少用代码限制，语义判断交给 Reviewer（Phase 4 的 disposition 因此不由代码强制）。
4. 验证先用冻结写作回放（§6 P3），完整 E2E 另行决定。
