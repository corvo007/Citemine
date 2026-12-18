# 主会话调度记录（不进仓库）

## 用户指令（12-18 凌晨）
- 按 Codex 12-14 复核的 6 个批次依次实施；TEL-01、TEL-02 暂不实施。
- 表外项并入相近批次：DR3-03 → 第 3 批；N-05、N-06、MCP-12 → 第 4 批；INF-02 → 第 2 批。
- 第 6 批不拆分超长文件。
- 不关联或耦合的派子代理实施，主会话负责验收。
- 使用 rbd 回溯既往决定与实现并调研，不需要讨论环节，用户睡觉。

## 工作区
- 每个任务一个 worktree：`.worktrees/<任务名>`，分支 `fix/...`，基于 main `129ecd7d`。
- `.git/info/exclude` 已加 `node_modules`（软链）。
- 子代理通用规则：`RULES.md`。

## 已派出（第一波）
| 任务 | 批次 | 条目 | 分支 | 会话 |
|---|---|---|---|---|
| b1-ingestion | 1 | ING1-01、ING1-02/ING2-01/DB-02、ING2-02 | fix/b1-ingestion-integrity | ses_d7b0a34a7ffeHCPgrQaQMDCBUP |
| b2-dr-orchestrator | 2 | DR1-01、DR1-02、N-01、N-02、FE1-02、PR-03/DR2-04 | fix/b2-dr-orchestrator | ses_d7b04cb40ffeRBW3wReGBK7UuL |
| b2-agent-loop | 2 | DR1-14/MDL-01、DR1-03、N-04 | fix/b2-agent-loop | ses_d7b04cb3dffeozMcvLgzbuWlkl |
| b2-error-context | 2 | INF-02 | fix/b2-error-context | ses_d7b04cb3bffejUodrfbNuwYaAE |
| b6-desktop-update | 6（提前） | SRV-01、SRV-02、SRV-03、FE3-04、FE3-05、SRV-11 | fix/b6-desktop-update | ses_d7b04cb35ffefX9LkdDb6c5wk1 |
| b3-extraction | 3 | OCR2-01、FT-02、DOM1-01(+08)、FT-01、OCR2-02、EVQ-04 | fix/b3-extraction-fidelity | ses_d7b01e489ffeaAPx5Gn2slFl0t |
| b3-report | 3 | RPT-01～07、RPT-10、DR3-03 | fix/b3-report-assembly | ses_d7b01e486ffeWs6DRA17qekP8Q |
| b4-query-semantics | 4 | QS1-05、N-03、N-06、MCP-12 | fix/b4-query-semantics | ses_d7b004deeffeXccWwtj54L1Ulj |
| b4-followup | 4 | QS2-01、QS2-02 | fix/b4-followup-evidence | ses_d7b004decffeWKTDgrJigCxTmL |
| b4-frontend-papers | 4 | FE4-02、X1-01 | fix/b4-papers-page | ses_d7b004deaffewthmbq9QswqPXM |

| b5-sse-replay | 5 | INF-01、INF-03/FE2-05 | fix/b5-sse-replay | ses_d7afeb578ffee2upKry19lH7Or |
| b6-release-ci | 6 | BLD-01～07 | fix/b6-release-ci | ses_d7afeb573ffe4sPDpfNrGJrTR3 |
| b6-docs-consistency | 6 | MCP-09/PR-10 | fix/b6-docs-consistency | ses_d7afeb572ffezGFzt7VwNnorxk |

## 待派（依赖前一波）
- b3-dr-writer：DR3-01/DR1-04（等 b2-agent-loop，`AgentLoop.ts`）、DR2-02 与 N-05（`PaperTools.ts`）、DR2-01（等 b2-dr-orchestrator，`ToolSpecs.ts`/`PromptRules.ts`/`Types/DrTools.ts`）。
- b5-fts-vector：DB-01（`Seed.ts`，等 b1）、ING2-09（`EmbeddingWriter.ts`，等 b1）。
- b5-search-perf：QS1-01（`QueryExecutor.ts` 266–290，等 b4-query-semantics 或直接并行注意冲突）、EVQ-01。
- b5-sse-replay：INF-01、INF-03/FE2-05（`Lib/Pipeline/`，独立）。
- b5-ocr-concurrency：OCR1-01（`LocalExtractor.ts`）、X3-03（`Services/Ingestion/OCR.ts`，等 b1）。
- b6-release：BLD-01、BLD-02、BLD-03、BLD-04、BLD-07（`.github/workflows/`）。
- b6-docs-consistency：MCP-09/PR-10（README、website、skill 工具数与 find_similar）。
- b6-type-norms：8 处 `as unknown as`、17 处整文件关闭非空断言、重复实现（32 号报告 X2-*，按复核第九节择要）；最后做，等其他分支合入。

## 验收记录
- 12-18 b6-docs-consistency `649c1fa0` 验收通过（代码 14+7=21，全仓无残留），已合入 main `9e805404`。遗留：`src/Types/MCP.ts` 的 `mcpFindSimilarSchema` 已无引用 → 归入 b6-type-norms。合并后需在主工作区跑一次 `yarn build:website`（worktree 软链下构建失败，与改动无关）。

- 12-18 b2-error-context `ae52bdd7` 验收通过：主会话独立脚本覆盖 DOMException(Timeout/Abort)、AggregateError、冻结对象、空原型对象、null、真实 fetch 失败，均不抛错，名称与分类保留。已合入 main `aaab0c06`。遗留：TaskRegistry 吞掉 errorKind 抛错（记入 b6-type-norms 评估）。

- 12-18 b4-frontend-papers `4a3e4072`、`16684d64` 验收通过：主会话把旧 `PapersPage.tsx` 放回运行新测试，3 条竞态用例失败、1 条回归用例通过；新代码 4/4 通过；读码确认三条请求都带 signal 且缓存按 paperId 隔离。已合入 main `597a877e`。遗留：`MinerU.ts:297` `basename(pdfPath, ".pdf")` 区分大小写（归入 b5-ocr-concurrency 顺带修）。

- 12-18 b6-release-ci `c23de839`、`7ad31dda`、`3f60c994`、`1694bb4b` 验收通过：两份工作流 YAML 可解析；tag 校验脚本正反样例符合预期；资产核对清单与 `build-sea.mjs`（`citemine-<target>.zip|tar.gz`）、`desktop/package.json`（dmg+zip、nsis、AppImage）一致；草稿查找逻辑读过；远端只剩 `v0.0.0-pkgtest`，无探测残留。已合入 main `b7c58141`。
  - **违规**：子代理在远端建过 3 个临时草稿与 1 个临时 tag（已清理）。已在 RULES.md 加入「禁止对远端或外部服务写操作」，后续派发均适用。
  - **待办（主会话，所有子代理结束后）**：主工作区 `yarn install --frozen-lockfile`（新增 `postject@1.0.0-alpha.6` 与其依赖 `commander@9`），否则本机 `yarn build:sea` 找不到 postject。现在不执行，因为 node_modules 被所有 worktree 共用，子代理正在跑类型检查。
  - 遗留：`build-sea.mjs` 中 `npx --yes @sentry/cli`（BLD-05 后半）未锁；Actions 因账户付款问题无法运行，需用户恢复后用预发布 tag 试跑（检查单见交付记录第 8 节）；BLD-10 待用户决定。

- 12-18（接手完成并全部合入 main）：
  - `b4-followup`（QS2-01、QS2-02）合入 `c3754210`
  - `b2-agent-loop`（DR1-14/MDL-01、DR1-03、N-04）合入 `6dd7e40a`
  - `b4-query-semantics`（QS1-05、N-06、N-03、MCP-12）合入 `74c11fb9`（含 `src/DB/Schema.ts` 变更，需对正式库 `yarn db:push`）
  - `b1-ingestion`（ING1-01/02、ING2-01/02、DB-02）合入 `ccf2fcf6`
  - `b3-extraction`（FT-01/02、DOM1-01、OCR2-01/02、EVQ-04）合入 `3e3c4eca`
  - `b3-report`（RPT-01..07、RPT-10、DR3-03）合入 `4c29ba2a`
  - `b5-sse-replay`（INF-01、INF-03/FE2-05）合入 `4b8ba335`
  - `b6-desktop-update`（SRV-01..03、SRV-11、FE3-04/05）合入 `63fcb3e3`
  - `b2-dr-orchestrator`（DR1-01/02、N-01/02、FE1-02、PR-03/DR2-04）合入 `06872480`
  - `b5-ocr-concurrency`（OCR1-01、X3-03、MinerU 大小写 `.pdf`）合入 `a6c55a5a`
  - `b5-fts-vector`（DB-01、ING2-09）合入 `028aff0b`
  - `b5-search-perf`（QS1-01、EVQ-01）合入 `90eac535`
  - `b3-dr-writer`（DR3-01/DR1-04、DR2-02、N-05、DR2-01）合入 `5ed15b05`
  - `b6-type-norms`（8 处 `as unknown as`、17 处整文件 non-null 禁用、X2 重复实现择要合并、`mcpFindSimilarSchema`、`TaskRegistry`）合入 `35c51ccb`
  - 主工作区已执行 `yarn install --frozen-lockfile`。

## 合并顺序
按批次 1→6 合入 main（`git merge --no-ff`），每次合并后 `yarn typecheck && yarn lint`。冲突由主会话解决。
