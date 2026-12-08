# 深度研究临床过拟合与历史正则清理记录

日期：2026-12-08。

## 一、背景与成因

2026-07-23（`02bcbfc4`）与 2026-07-27（`4bfab9cb`）在接入临床试验、FDA 标签与不良反应数据以及 14 个自包含数据库时，在深度研究的提示词、文字后处理与待核实来源台账中留下了多处偏重临床或药品监管的预设写法，并在之后逐步扩散到非临床与基础学科题目中：

1. **临床与监管提示词向通用题目泄漏**：`TOOL_GUIDE_DOMAIN` 未完全按题型与实际来源开关隔离；`domainSourcesInPlay` 只区分是否启用领域源，未把临床试验、药监机构与生信化学科学数据库分开；`DEFAULT_SUMMARY_PROMPT`、`CORE_EVIDENCE_POLICY`、`WriterPrompts.ts` 与 `ReviewPrompts.ts` 中混有面向患者队列、病例报告或临床审评的默认表述。
2. **两处表层文字正则检查**：`SectionProse.ts` 与 `WriterAbstract.ts` / `WriterHardChecks.ts` 中保留着 `STANDALONE_SOURCE_LIMITATION_PATTERN`（拦截独立成段的来源局限标题或列表项）与 `ABSTRACT_QUANTITATIVE_CLAIM_PATTERN`（要求摘要里带数字的句子必须附引用标签）。前者与条件数据可用性章节重复，后者按标点强行切分中文与数学表达句。
3. **待核实来源台账的模型负担与膨胀**：`Evaluator` 为每条 `unverifiedClaims` 手动填写 `mandatorySections` 与 `resolvedVerificationTargets`；同时 `updateUnresolvedClaimLedger` 会永久保留第 1 轮没有具体文献或注册号目标的缺口，并直接拼接跨轮重复条目。

## 二、本机历史运行数据核查

正式修改前，先对本机 `data/app.db` 最近 10 次已完成的深度研究运行（含 10 条 `dr_checkpoints` 与 216 条 `unverifiedClaims` 记录）作了核查：

1. **两处正则检查的实际触发情况**：
   - `STANDALONE_SOURCE_LIMITATION_PATTERN` 在全部报告正文中命中 **0 次**；
   - `ABSTRACT_QUANTITATIVE_CLAIM_PATTERN` 在按句号切分摘要时于小数点处发生 **3 次句中误切**（例如在 `f_a × f_g ≥ 0.` 与 `HR 0.` 处切断），导致含小数点的正常句子被误判为「含定量数字却缺引用标签」；一旦 3 次重写尝试均遇小数点误切，整轮已写完正文的深度研究运行就会直接中断失败。
2. **第 1 轮研究员不注入领域长规则时的工具行为**：
   - 两次 PROTAC 运行的第 1 轮研究员在当时 `domainSources` 为关闭状态下，仍能依据工具本身的参数与功能说明按需调用 `search_clinical_trials`、`get_trial_details`、`get_drug_label` 与 `search_database`；而固态电池题目全程 0 次误调用临床或药监工具。说明工具定义本身足以引导发现阶段，不必把临床与药监长规范预先塞入非临床题目的提示词。
3. **待核实来源台账的冗余与膨胀**：
   - 216 条 `unverifiedClaims` 中共有 14 条填写了 `mandatorySections`，14 条全部为完全相同的固定组合 `["abstract", "discussion"]`，与「阻塞性主结论缺口（`blocking && materiality === "main_conclusion"`）」一一重合，未提供额外信息；
   - 216 条中 **66%（142/216）** 没有结构化 `target`（多为概念性或范围性缺口）。旧台账将其从第 1 轮原封不动带入第 2 轮且永不消解，叠加跨轮同类条目直接拼接，致使 `dr-cuproptosis-v2-1796269951775` 从 17 条增至 27 条、`q-1796348638059-5iznqs` 从 7 条增至 16 条。

## 三、清理与重构内容

本次按四个逻辑主题逐步提交：

1. **移除两处历史文字正则检查（`931cc78e`）**：
   - 在 `src/Lib/Report/SectionProse.ts` 删除 `STANDALONE_SOURCE_LIMITATION_PATTERN`、`findStandaloneSourceLimitationIssues`、`ABSTRACT_QUANTITATIVE_CLAIM_PATTERN`、`findUncitedAbstractQuantitativeClaims` 及无用引用；
   - 清理 `WriterHardChecks.ts` 与 `WriterAbstract.ts` 的对应调用，保留摘要完整性、禁止虚构 `[1]` 编号与严格引用重映射等不变量检查。
2. **领域来源三档隔离与提示词去临床化（`84524edd`）**：
   - 在 `src/Types/Database.ts` 为全部 14 个 `DATABASE_SOURCES` 标注 `category`：`clinical_regulatory` 7 个（`jrct`、`pmda`、`ctis`、`euctr`、`drugsfda`、`ema`、`eu_union`），`scientific` 7 个（`uniprot`、`hpa`、`pubchem`、`chembl`、`reactome`、`geo`、`opentargets`）；
   - 将 `SourceActivity.ts` 的 `domainSourcesInPlay` 拆分为 `DomainSourceScope`（`any`、`clinicalRegulatory`、`scientificDatabase`、`databaseTool`）三档（纯文献、仅生信化学科学库、临床与监管库）；
   - 在 `PromptRules.ts` 将 `TOOL_GUIDE_DOMAIN` 改为按 `DomainSourceScope` 条件输出的 `toolGuideDomain(scope)`，把 `evidencePolicy(scope)` 拆为通用内核、`CLINICAL_REGULATORY_EVIDENCE_POLICY` 与 `SCIENTIFIC_DATABASE_EVIDENCE_POLICY`；
   - 将研究员与评估员总结改为运行结束后按真实证据合并再组装提示词，并清理 `DEFAULT_SUMMARY_PROMPT`、`CORE_EVIDENCE_POLICY`、`WriterPrompts.ts`、`ReviewPrompts.ts` 与 `WriterReview.ts` 中的默认临床或药监措辞。
3. **待核实来源目标改由代码核对并去重合并（`cad49c8f`）**：
   - 从 `src/Types/DeepResearch.ts` 与 `buildEvaluatorPrompt` 移除 `mandatorySections` 与 `resolvedVerificationTargets` 及其输出校验；
   - 在 `PaperRepository.ts` 提供 `listUsableLibraryExternalIds(libraryId)`，于 `VerificationLedger.ts` 的 `updateUnresolvedClaimLedger` 中直接对照文库可用文献（DOI / PMID）与运行期证据表（`paper_chunk` 的 DOI / PMID 与 `clinical_trial` 的 NCT 编号）判断旧轮目标是否已解决；同时丢弃不再复现的第 1 轮无目标缺口，并经 `groupVerificationWork` 去重合并跨轮重复项；
   - `SourceClaims.ts` 与撰写提示词改为仅凭 `blocking && materiality === "main_conclusion"` 判定主结论披露位置；保留对存量 `dr_checkpoints` 历史字段的兼容解析。
4. **补充回归用例、核查记录与归档**：
   - 在 `scripts/test-dr-report-architecture.ts` 补齐三档来源分类、纯文献/仅科学库提示词隔离、多轮台账代码消解与去重、以及历史检查点兼容解析用例。

## 四、验证结果

- 类型检查：`yarn -s typecheck:backend` 通过。
- 静态检查：本次修改的全部 22 个后端源文件经 `npx eslint` 检查零报错、零警告。
- 零网络回归测试：
  - `npx tsx scripts/test-dr-report-architecture.ts` 全部 130 项通过；
  - 在临时隔离数据目录运行 `scripts/test-dr-clinical-trials.ts` 与 `scripts/test-dr-fda.ts`，全部通过且未触碰本机 `data/app.db`。
- 存量检查点兼容性：以只读不可变模式打开本机 `data/app.db` 校验全部 10 条存量 `dr_checkpoints`，`10/10` 通过 `storedDrCheckpointSchema` 解析。
- 后端构建：`yarn build:backend` 通过，产物 `dist/citemine.js` 已同步更新。

## 五、后续观察边界

- 本次验证均基于确定性脚本与存量数据库回放；在下一次真实运行非临床及生信化学深度研究任务时，顺带核对摘要数字引用、研究员与审稿人对科学数据库记录的使用是否自然贴合题型即可。
