# DR 引言结构核查、人类综述对标与跨文件 Prompt 泛化记录

> 日期：2026-11-18
>
> 起因：接续 11-17 Claude 会话（`27562896`，对照 CircumVolve CCS 2026 引言改动 `WriterPrompts.ts:263` 后因额度中断），核查既往 DR 报告引言问题、调研多体裁高被引人类综述写法，并按 11-14 / 11-17 审计确立的“防过拟合与按需分层”原则对全仓检索与写作 Prompt 做泛化梳理。
>
> 相关提交：`dece7c35`（Prompt 改动）、`844c0ebd`（追踪表 `W-25`）

---

## 1. 既往 DR 报告引言的核查结论

核查 `data/app.db` 与 `data/*.md` 中 6 月至 11-06 的 DR 成稿引言（共 12 份近期与早期代表运行）：

1. **6–7 月早期报告存在明显“宏大/宽泛”开场**（如 `dr-test-1782061630605` 自我认知、`dr-test-1782185002816` 性别认同、`dr-test-1782363767679` 寒门难出贵子、`dr-resume-1784876436501` Semaglutide 2.4 mg）：前 1–2 段停留在宏观哲学追问或泛化进展描述，缺口表述偏抽象。
2. **10 月下旬–11-06 报告已能用具体事实立缺口，但仍有两类节奏问题**：
   - **首段过陡、提前剧透框架**：`data/latest_dr_report.md`（11-06 BNCT）第一段一次性抛出多组阈值与剂量（`20–50 µg/g`、血硼 `< 30 µg/g`、`T/N > 5`、`T/B > 3.5`、`BSH 100 mg B/kg`），第 3 段又折回“早期脑部治疗的血管内皮”重起；`dr-writer-replay-20261024d`（10-24 司美格鲁肽）第一段直接宣布全文“四层”分析框架。
   - **省略“为何此前难以定论”的过渡**：`q-1793627165580-hxql2q`（11-02 BNCT）与 11-06 BNCT 在提出问题后直接跳到“本综述如何组织”，把阻碍领域定论的机制性原因（如中心间 `Gy-Eq` 权重差 1.5–2 倍、约两成剂量学误差、块状浓度缺亚细胞分辨）留到了摘要或后文。
3. **代码实现断层**：11-17 的未提交改动只修改了 `WriterPrompts.ts` 的 Outline 规划提示词（`buildOutlineUserPrompt`），而 `Writer.ts` 在正文写作循环中只为 `application` 与 `discussion` 注入了角色专属指令，`introduction` 没有任何对应的正文写法引导。

---

## 2. 高质量人类综述的引言写法调研

在仓库已有 4 篇 `docs/research/refs/` 基准与 `Müller 2019`（`PMC6812410`）之外，从 Europe PMC 调取并通读了 6 篇跨体裁高被引开放获取综述正文引言：

| 样本 | 期刊 / 年份 | 核心开篇模式 | 关键特征 |
| --- | --- | --- | --- |
| Atanasov 等 (`PMC7841765`) | *Nat Rev Drug Discov* (2021) | 经典“优势—具体阻碍—转机—范围”漏斗 | 用 5 条具体管线/法律障碍（筛选兼容、去重复、材料获取、专利、Nagoya 协议）立缺口，末段才定范围 |
| Sahai 等 (`PMC7046529`) | *Nat Rev Cancer* (2020) | 共识与二元悖论切入 | 迅速落到 CAF 促瘤/抑瘤并存矛盾与统一概念框架需求；正文用设问阶梯与 `Box` 承载定义 |
| Waldman 等 (`PMC7238960`) | *Nat Rev Immunol* (2020) | 发现史因果链 | 从 19 世纪 Coley 毒素受挫 → 免疫监视 → 基因敲除鼠确立 T 细胞因果，顺时间线推至三类现代疗法 |
| Brooks 等 (`PMC7158942`) | *The Lancet* (2020) | 概念辨析 + 专节论证必要性 | Introduction 界定隔离概念，单设 `Why is this Review needed?` 说明政策代价权衡与紧迫性 |
| 2026 钙/维 D 系统综述 (`PMC13188451`) | *The BMJ* (2026) | 临床负荷 + 既往综述缺陷清单 | 第 3 段逐条点出 2014–2019 年旧综述的 5 项具体盲区及新增 54,383 名 RCT 受试者，直接推出 PICO 目标 |
| Cavallo 等 (`PMC4768247`)、Liu & Corma (`PMC6061779`) | *Chem Rev* (2016 / 2018) | 常识打破 / 表征边界突破 | 先立领域教科书默认认知或旧工具分辨率极限，再用物理机制（σ-hole）或原位表征突破推翻它，指出尚缺统一预测理论 |

共性规律：
- 第 1 段门槛低，让非细分方向读者能直接进入，不提前剧透正文定量结论或全文分析框架；
- 缺口落到具体障碍、实测反例或既有文献/方法学盲区，并在转入本文范围前说清僵局来源；
- 不应把某种开头写成固定模板（沿用 `W-24` 教训：只规定抽象的漏斗原则与非穷举开篇切口，由 Outline 按题目与证据自行选择）。

---

## 3. Prompt 泛化原则与改动清单

对照 11-06/14/16 的历史审计教训，遵循“**推理与写作规律跨学科通用（配少量多样例子），数据源与监管库口径按 `domainSources` 按需具体化**”的原则：

### 3.1 为什么不把 Researcher / Evaluator 的工具触发条件收进 `domainSources`
检查 `src/Services/Query/DeepResearch/SourceActivity.ts` 中的 `domainSourcesInPlay(question, evidenceRegistry)`：该函数仅在问题字面点名领域库或 `evidenceRegistry` 已存在非 `paper_chunk` 记录时返回 `true`。若在首轮研究把 `Prompts.ts` 里 Researcher 第 8–10 步的“when applicable”触发条件收进 `domainSources`，当用户问药效/临床问题但未字面写出 `ClinicalTrials.gov` / `FDA` 时，首轮 Researcher 将不再主动调用领域工具。因此保留触发入口，由首轮实际入库领域记录后自动翻转为 `domainSources = true`，再激活 `PromptRules.ts` 中的 `DOMAIN_EVIDENCE_POLICY` 与 `ReviewPrompts.ts` 中的 `DOMAIN_REVIEW_CHECKS`。

### 3.2 已落地的修改（提交 `dece7c35`、`844c0ebd`）

| 文件 | 修改内容 |
| --- | --- |
| `src/Services/Query/DeepResearch/WriterPrompts.ts` | 精简并泛化第 263 行引言规则（清除残留 `;`），保留“逐层更具体、具体事实立争议、交代难定论原因”不变量，并提供 3 个领域中立的非穷举开篇切口；第 256 行表格类型补充 `method/system comparison tables`；第 281–283 行 `GOOD directions` 补充长上下文检索基准对比示例；第 358 行摘要冲突规则泛化为通用正/阴性结果共存 |
| `src/Services/Query/DeepResearch/Writer.ts` | 在 `inferredRole === "introduction"` 分支（位于前缀缓存边界之后，只作用于引言节）补入段落推进指令，与大纲漏斗规则对齐 |
| `src/Services/Query/DeepResearch/PromptRules.ts` | 第 38 行去掉 BNCT 具名案例（`0.7% ID in a boron-carrier section`），泛化为跨适应症/跨领域汇总统计需在同句标明原统计群体 |
| `src/Services/Query/DeepResearch/Prompts.ts` | Coordinator 第 67–69 行 `WEAK/STRONG` 示例替换为脂质化学、长上下文 KV-cache、临床队列与固态电解质界面四类跨学科示范 |
| `src/Services/Query/DeepResearch/ReviewPrompts.ts` | 第 126 行将演进脉络段落特例从“仅化学/工程节”泛化为追溯设计/方法/架构演进；第 154、157、172、173 行去掉 BNCT `0.7% ID` 特例并兼容非临床实验与基准评测表述 |
| `src/Services/Query/AnswerPrompt.ts` | 第 93–94 行快搜 `survey` 格式示例与第 56 行对齐，补充全尺寸部署、模拟与小基准分层 |
| `src/Services/Query/EvidenceRationale.ts` | 第 56、60 行 `ASPECTS_SYSTEM` 补充非药学示例（`latency vs throughput tradeoff`、`effect on test scores`、`method A: F1 score`） |
| `docs/plans/2026-10-24-dr-fix-tracker.md` | 新增待办 `W-25`（`⬜ 待规划`）：后续评估引入类似 *Nature Reviews* 的 `Box` 浮动信息框装置 |

---

## 4. 验证状态

- 已通过：`yarn -s tsc --noEmit -p .`、`eslint` 与 `prettier --check`（覆盖全部 7 个修改 `.ts` 文件）；`pre-commit` hook 检查通过。
- 未执行：真实快搜抽查或付费 DR 端到端对照运行（按既定提示词变更策略，后续下次实际运行后人工核对引言收窄效果与跨领域适配性）。
