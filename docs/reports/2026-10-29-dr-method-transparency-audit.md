# DR 方法透明度：实施覆盖核对

日期：2026-10-29。基于 main `8b59e46` 的现有代码、前端导出路径与已存验证报告；本次未运行新的付费 DR 或实际导出验收。

## 范围与结论

原始需求在 `docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md` §7；搁置清单此前指向的 `2026-10-24-dr-semaglutide-run-review-and-next-steps.md` §7 是风险说明。后者 §5.2、§6 P1 是后续落地入口。

**最终追踪状态：已完成，按当前能力结案**（2026-10-29 用户确认）。现有详细 agent 运行日志、来源台账、跨续跑状态、研究 / 写作笔记、最终引用审计和报告可用性披露，已满足当前查看研究过程及追溯证据来源的需求。完整 Run Manifest、逐候选档案、study-unit 汇总和统一导出保留为扩展方向，退出当前待办。

下表保留对原 §7 候选清单的实施核对；其中部分实现 / 未实现的扩展能力不再作为本项结案条件。完整逐次检索与筛选的可重建性仍有表中列明的边界。

| 能力 | 状态 | 实施依据与剩余缺口 |
| --- | --- | --- |
| 真实来源活动台账 | 已实现 | `SourceActivity.ts` 记录论文 provider 与领域源的搜索 / 读取、空结果和失败；`Tools.ts` 的 `onProviderResult` 接入论文搜索。是按来源聚合的次数，非逐次查询记录。 |
| 跨 resume 保留台账与证据 | 已实现 | `Types/DeepResearch.ts` 的 checkpoint 保存 `sourceActivity`、`paperSearches`、领域快照、研究状态、未解决问题及写作证据；`Orchestrator.ts` 保存并恢复。10-27 收尾故障注入回放通过，真实外部服务失败仍待观察。 |
| 面向用户的研究过程展示 | 已实现 | 研究笔记、节写作笔记、审稿 issue 与修订 disposition 由持久化事件恢复；前端可查看相关证据。它们尚未汇成完整方法档案。 |
| 最终引用与领域证据快照 | 已实现 | `Writer.ts` 装配最终 references、冻结领域记录，执行 `auditEvidenceCoverage` 并发送 `dr_evidence_audit`；包含各类引用计数、论文引用比例、未映射标签。 |
| 报告内 compact provenance | 部分实现 | 最终“数据与证据可用性”章节使用代码台账、未解决来源缺口及写作笔记；Word 导出保留报告正文。原需求的检索概念 / 时间边界、选择原则、非穷尽性、独立 study-unit 总览尚未成为统一的结构化说明。 |
| 每次搜索与获取的可审计记录 | 部分实现 | `dr_agent_tool.detail` 现已保存完整调用参数，events 有 agent 与时间；入库进度也持久化。`paperSearchEntrySchema` 仍只有聚合次数和最后错误；返回数量未保存，未形成逐次 query × provider × filters × returned count × failure 记录。完整工具结果主要在内存消息中，较细 trace 可关闭。 |
| 去重 / 选择路径与独立研究单元 | 部分实现 | 有 sourceUnit / studyUnit 身份、Evaluator 状态、writer evidence registry 和最终引用。CandidateCache 仍为内存候选；未贯通所有候选从发现、合并、入库、评估、写作读取到引用 / 未引用的持久化关联及原因，也无完整 study-unit 数量与关联记录汇总。 |
| 统一 Run Manifest / 方法附录导出 | 未实现 | 未发现完整档案的专用 schema、聚合 API 或下载入口。当前 Word 导出以报告、追问和引用为主；`dr_checkpoint` 是内部恢复状态，客户端事件接口明确排除它。具体承载方案仍未确定。 |

## 关键代码与验证指针

- `src/Services/Query/DeepResearch/SourceActivity.ts`：`recordPaperSearch`、`restore`、`formatSourceActivity`。
- `src/Services/Query/DeepResearch/Tools.ts`：完整 `dr_agent_tool.detail`、`onProviderResult`、入库 `progress` 事件。
- `src/Types/DeepResearch.ts`：`sourceActivityEntrySchema`、`paperSearchEntrySchema`、`drCheckpointSchema`。
- `src/Services/Query/DeepResearch/Orchestrator.ts`：台账恢复与 `saveCheckpoint`；`DrEventRepository.ts`：事件持久化、排除内部检查点。
- `src/Services/Query/DeepResearch/Writer.ts`：`generateAvailabilitySection`、`assembleReport`、`auditEvidenceCoverage`。
- `frontend/src/pages/dr/export.ts`：`buildReportExport`；`research-notes.tsx`、`section-notes.tsx`：过程笔记展示。
- `docs/plans/2026-10-24-dr-fix-tracker.md` P1-2：BNCT 运行已看到各来源检索次数与空结果披露。
- `docs/reports/2026-10-27-dr-finalization-checkpoints.md`：故障注入覆盖写作后半程状态恢复，未代表新的真实服务失败验收。

## 追踪处理

已从搁置清单移入完成归档。完整方法档案等扩展方向未来有明确使用需求时另行立项，不继续挂起；本次未新增功能。原始 §7 的“暂缓”保留为历史决策，当前状态以本节及完成归档为准。
