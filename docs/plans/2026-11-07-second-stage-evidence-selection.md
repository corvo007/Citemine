# 快搜证据选段：重排器给候选带，语义判断定最终集合

日期：2026-11-07。状态：实施中。前置：`docs/reports/2026-11-07-antigravity-retrieval-proposal-audit.md`（对 Antigravity 提案的审查）、`docs/research/2026-11-07-retrieval-second-stage-selection.md`（调研与数字）。

## Why

- 「直接相关率 > 80% 且保留来源多样性」未达成的主因不在截断、不在配额，在重排顺序本身：11 月 11 题（每题一次运行）Top-10 直接率 51.8%，logit 自适应截断 57%，去摘要槽 + 综述配额 54.8%，而按标签重排的 oracle 82.7%。
- `Qwen3-Reranker-8B` 回答的是「是否同主题」，用户要的是「是否陈述了答案」。饱和带（分数 ≥ 0.99，占一半）内 direct 只有 62%，结构信号（数字密度、定量词、长度、RRF、年份）与 direct 无单调关系，静态 instruction 实验 -2.31 pp。这是语义判断，按第一原则 #12 归模型，不归代码或重排器。
- 管线里已经有这个判断（`EvidenceRationale`），但只在 `listOnly` 跑、只用于展示、不参与选段；回答模式把最多 100 段全送给回答模型（第一原则 #14：围绕重排器的连锁修补源于「由重排器决定最终集合」这个第一个决策）。

## How

```
RRF → Reranker → capPerWork(2) → 前 30 = 候选带（CANDIDATE_BAND）
    → EvidenceRationale（两种模式都跑，只跑候选带）
    → 回答模式：direct 段进入回答；不足 3 段按序补 partial / 未判读 / none
    → listOnly：候选带已判读在前，第 31–100 名折叠为「未判读候选」
```

| 决策 | 取值 | 依据 |
| --- | --- | --- |
| 候选带 | 30 | 11 题前 30 名平均 14 条 direct，8/11 题前 20 名 ≥ 8 条；解释一波（≤ 40 段）实测平均 20 s |
| 回答模式送入条数 | 候选带内全部 direct，下限 3 | 用户 11-07 选「宁缺毋滥」；下限防标签噪声把一题清零（10-17 的 9/42 教训） |
| 回答模式证据栏 | 显示候选带 30 条及其判读 | 与 listOnly 同一条路径（第一原则 #6）；回答只引用送入的子集 |
| listOnly 列表 | 仍持久化 `reranker.topN`（100）条，解释前 30，其余折叠 | 10-31 的百条浏览保留；第 51–100 名 direct 只有 29%，不值得逐条解释 |
| 判读不可用 / 整体失败 | 回答模式退回候选带全部 30 条，warn + 现有 `evidence_rationale_*` 通知 | 业务降级允许，必须记录 |
| 摘要二次注入 | 当段落本身是 Abstract 节时不再贴 `works.abstract` | Top-10 中 13.5% 是这种重复 |
| 表格标题双拼 | `buildRerankerDocuments` 对非 raw_text 视图先剥掉 `Title > Caption:` 前缀再拼标题 | 代码核对确认 |
| 不做 | 同篇去摘要槽规则、综述配额、跨篇 MMR、logit 阈值截断、坐标头 | 前两者只 +1～3 pp 且指标另属「独立原始研究数」；后三者被语义选段取代或未验证 |
| 在线筛文（B4） | 单一完整英文 rewrite 重排、废除 `/ maxRelevance`、logit 门控破平局、对数被引速率 / 对数 IF、`enrichCap` 按多源共识排序、原始分入 trace、p < 0.15 不下载 | 确定性缺陷，见审查报告 §2 |

受影响路径（第一原则 #3）：`QueryExecutor`（两种模式）、`EvidenceRationale`（返回判读）、`AnswerPrompt`、`EvidenceQuality`、`EvidenceBuilder` / `Replay`（`tail` 标记）、前端步骤条与证据面板。DR `search_library`、MCP `search_library`、追问不变。

## 代价

- 回答模式新增「相关性」阶段，约 +10～20 s（SiliconFlow 波动主导），回答输入从最多 100 段降到候选带内 direct 段；listOnly 解释从三波减为一波，约 -20 s。
- 每题多约 12K summarizer token。

## 验证

- 构建后实跑：本地回答模式 2 题（临床 + 非临床）、listOnly 1 题，核对：候选带 30、判读到达、回答只引用 direct、折叠条显示、步骤条含「相关性」。
- 待做：42 题冻结池按新管线重放，用冻结标签算 P@10 与直接召回；`n01–n16` 留出集人工抽检。过线：Top-10 直接率 ≥ 75% 且直接召回不低于现状、独立论文数不降；两版不过线即停。

## 状态

- 11-07：已实施并实跑验证。回答模式（本地）：GLP-1 头对头 99 s（候选带 30，判为 direct 17，回答引用 8 条全是 direct，回答输入 15K token）、橡胶手错觉 46 s（direct 8，回答输入 7K token）；只列证据 BPA vs BSH 27 s（100 条中判读 30，原来平均 43 s）。判读一波 10–13 s。SURMOUNT-5 进入候选带（第 16、24 名）并被判 direct。冻结池重放见 `docs/reports/2026-11-07-second-stage-replay.md`：42 题返回集直接率 54.0% → 73.0%（开发集 82.4% 过线，困难集 57.9% 未过），第一版。第二版（判读接入 `questionAnalysis`）：开发集 83.9%、困难集 56.3%、全部 73.4%，direct 判定精度两集都升；困难集只看题面打标则 75.9%，差距主要是冻结判定条件比题面严。两版做完，按教训 #70 停止迭代这条信号，第二版保留。留出集人工抽检未做。
