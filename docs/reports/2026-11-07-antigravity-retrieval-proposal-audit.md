# 对 Antigravity 检索质量提案（B1–B4）的独立审查

审查对象：Antigravity session `d31510e2`（2026-11-07，"Retrieval Quality Improvement Strategy"）在 DISCUSS 阶段给出的 B1–B4 方案。审查方式：逐条在代码里核对缺陷、在 `data/app.db`（只读，`immutable=1`）重跑其统计、核对其引用的仓库文档与外部资料，并用 11 月 26 次 `listOnly` 快搜的 1,932 条 `EvidenceRationale` 标签模拟各方案的收益。

## 1. 结论

- **问题是真的。** B1–B4 指出的全部代码缺陷都能在源码中逐条确认；它引用的仓库数字（10-17 oracle 上限 217/420、instruction 实验 -2.31pp、0.98 阈值 9 题归零、DR 去重排的 T6 依据、11-06 Test 1 `finish_reason=length`）全部与原文一致；它对 `data/app.db` 的统计我重跑后数值一致（见 §3）。
- **确定性修复应该做。** B1 的回答模式与 `listOnly` 解耦、摘要二次注入、表格标题双拼、B4 的 `" | "` 拼接 / `/ maxRelevance` 归一化 / `enrichCap` 按被引截断 / DR `queries[0]` 重复拼接，这些是边界清楚的 bug 或前提漂移，修了只会变好。
- **"预期收益"被高估，尤其是对 >80% 直接相关率这个目标。** 用现有标签模拟：仅做截断（B1）在同等条数下只比固定 k 高 2–6 pp，前 3 条也只有 72% 直接；B3 的去摘要槽 + 综述配额合起来把 top-10 从 60.0% 提到 67.0%；而 pool 内 oracle 是 90.0%（26 题里 21 题有 ≥10 条直接证据）。也就是说差距的主体在**重排器的排序本身**，而提案里唯一动重排器的 B2（坐标头）是未验证假设。B1 的真实收益是 token 与延迟，不是精度。

## 2. 代码核对（全部确认）

| 编号 | 提案声称 | 核对结果 |
| --- | --- | --- |
| B1 | `reranker.topN = 100`，回答模式把整个 topK 送进 `buildUserPrompt` | 确认：`DefaultSettings.ts:36`；`QueryExecutor.ts:476` slice 后 `:597` 原样传入；`AnswerPrompt.ts` 无条数上限 |
| B2 | `questionAnalysis` 只有 `AnswerPrompt` 消费 | 确认：`grep questionAnalysis src` 仅 Planner 产出 + `AnswerPrompt.ts:149-151` |
| B2 | reranker 文档是 `${title} ${body}`，不含章节 / 类型；`instruction` 为空 | 确认：`EvidenceQuality.ts:59-68`；`Settings.ts:91` 可选且默认未设 |
| B2 | 表格标题双拼、正文丢章节名 | 确认：`raw_text` 用剥掉 `Title > Section: ` 的 body，再拼 title；非 `raw_text` 用 `candidate.content`（自带 `Title > Caption: ` 前缀，`ContextPrefix.ts:7`）再拼 title |
| B2 | 重排 `<Query>` 传原始问题而非 `cleanedQuestion` | 确认：`QueryExecutor.ts:456` 传 `question`，`LocalRetrieval.ts:195` 传 `plan.originalQuestion` |
| B3 | `capPerWork` 纯分数前 2 | 确认：`CandidateFusion.ts:40-50` |
| B3 | 摘要既入索引又二次注入 | 确认：`FullText/Types.ts:92-104` 建 `caption: "Abstract"` 区域，`ChunkFilter.ts:87` 不过滤；`AnswerPrompt.ts:182-187`、`EvidenceRationale.ts:299-300` 再贴 `works.abstract` |
| B4 | `[cleanedQuestion, ...rewrites].join(" \| ")` | 确认：`Operations.ts:344,457` |
| B4 | `rScore = raw / maxRelevance`，`RELEVANCE_GATE = 0.3` 变成相对门 | 确认：`Operations.ts:488-498`，`maxRelevance` 下限仅 `1e-6` |
| B4 | `enrichCap` 按原始被引排序截断 | 确认：`Operations.ts:289-293` |
| B4 | DR / MCP `search_online` 把 `queries[0]` 拼两次；`onScored` 只记归一化分 | 确认：`Tools.ts:661-668`（`cleanedQuestion = queries[0]`, `rewrites = queries`）；`Operations.ts:518` |
| 收口 | DR `search_library` 不重排且除 Writer 外无同篇上限；MCP `/search/library` 重排、`maxPerPaper` 可选、无 `minRerankScore` | 确认：`Tools.ts:879-892`；`Writer.ts:1108`；`Queries.ts:491-512`；`LocalRetrieval.ts` 无 `minRerankScore` |

## 3. 数据核对（`data/app.db` 只读重跑）

| 指标 | 提案 | 重跑 |
| --- | --- | --- |
| 11 月快搜（有 contexts） | 47 次，20 回答 / 27 listOnly | 47 / 20 / 27 |
| 吃满 100 段 | 22/47 | 22/47（回答 8/20，listOnly 14/27） |
| Top-10 `review` 占比 vs 全库 | 30.4% vs 12.6% | 140/451 = 31.0% vs 330/2,537 = 13.0% |
| Top-10 `table` | 13 (2.8%) | 13 |
| Top-10 `Abstract` 节 | 91 (19.7%) | `Abstract` 83 + `ABSTRACT` 变体，量级一致 |
| 持久化段落 ≥ 0.99 | 49.7%（1,932 条已标注） | 51.6%（3,367 条全部） |
| Top-10 中摘要 chunk 且 `works.abstract` 非空 | 68/461 (14.8%) | 61/451 (13.5%) |
| 有 `Abstract` chunk 的全文论文 | html_api 1,514 / pdf_ocr 216 | 1,468 / 211 |
| SURMOUNT-5 排名 | #13（Abstract）、#17（正文），表格 0 | 一致；#1–#12 为综述 / 荟萃 / 间接比较 / 摘要 / 引言 / 结论段 |
| 分数精度 | — | `rerank_score` 为完整双精度（如 0.99986481666564941），logit 还原可行，顶部约 8.9 nats |

## 4. 收益模拟（26 次 listOnly、1,932 条 LLM 标签；"direct" 按 `EvidenceRationale`）

### 4.1 B1：截断不是精度的杠杆

| 规则 | 直接率 | 直接召回 | 平均条数 |
| --- | --- | --- | --- |
| 固定 k=3 | 71.8% | 13.9% | 3.0 |
| 固定 k=5 | 68.5% | 19.5% | 5.0 |
| 固定 k=10 | 60.0% | 30.9% | 10.0 |
| logit 相对差 ≤ 1.0，k∈[2,16] | 70.5% | 18.2% | 5.5 |
| logit 相对差 ≤ 2.0，k∈[2,16] | 65.0% | 33.6% | 12.4 |
| ≤ 2.0 + 相邻断崖 > 1.0 | 65.3% | 32.3% | 12.3 |

同等条数下自适应比固定 k 高 2–6 pp，远到不了 80%；连前 3 条都只有 72% 直接。提案说的"窄问题只喂 2–6 段高纯度证据"里"高纯度"没有数据支持。B1 的确定收益是输入从最多 100 段降到十几段（token、延迟、Test 1 那种输出预算耗尽）。

### 4.2 B3：有效但幅度有限

| 分组（rank ≤ 20） | 直接率 |
| --- | --- |
| `article` / `review` | 59.0% / 49.0% |
| `abstract` 节 / `intro` 节 / 其他专题小节 | 38.2% / 51.1% / 64.6% |
| `table` / `text` | 47.1% (n=17) / 57.4% |

| Top-10 规则 | 直接率 |
| --- | --- |
| 现状 | 60.0% |
| 去掉 `Abstract` chunk | 60.9% |
| 综述 ≤ 25% | 63.8% |
| 两者叠加 | 67.0% |
| pool 内 oracle | 90.0%（21/26 题有 ≥10 条直接） |

去摘要槽和综述配额方向正确，但合起来约 +7 pp。"优先表格"这一条反而缺依据：表格段的直接率（47%，样本 17）低于文本段。

### 4.3 B2：唯一能触及剩余 23 pp 的，恰是未验证的那条

剩余差距在重排器把综述转述、引言背景排在原始结果之前。坐标头 `[Type | Year | Section]` 能否让 `Qwen3-Reranker-8B` 在默认指令"retrieve relevant passages that answer the query"下改变排序，没有任何本地或文献层面的直接证据；10-17 的经验是改 instruction 反而 -2.31pp。提案把它正确地标成"必须冻结集 A/B"，但没有说清：如果 B2 的 A/B 不过线，整套方案到不了 80%，需要回到"换信号"（教训 #70）。

### 4.4 B4：确定性修复，收益是减少污染而非提升精度

`/ maxRelevance` 让全噪声池的榜首变成 1.0 并解锁质量加分、触发全文下载，这是数学上确定的；修复后在线入库池会更干净。但在线筛文只影响新入库论文，对本地快搜 Top-10 直接率没有直接贡献，不应计入 80% 目标的收益。

## 5. 外部引用核对

- `Qwen3-Reranker` 分数 = `softmax([no, yes])` = `sigmoid(z_yes − z_no)`：与 NVIDIA NeMo 与 vLLM 文档一致，logit 还原公式正确。
- vLLM Issue `#42391`（逐请求 instruction 不生效）：未检索到该 issue；vLLM 文档的做法是把 instruction 直接拼进 `<Query>` 模板。"依赖 instruction 会造成 SiliconFlow 与本地 vLLM 分叉"的结论方向没错（本仓库 `VLLMScore.ts` 本就不发 instruction），但引用编号待核。
- SiliconFlow `/v1/rerank` 的 `instruction` 字段：官方页面示例未列出；10-17 实验用它得到了不同分数，说明字段被接受，但官方契约未确认。

## 6. 对提案的修正意见

1. 把"预期收益"拆成两类写进设计文档：确定性收益（token、延迟、入库池污染、重复摘要）与假设性收益（直接率）。后者只有 B2 的 A/B 和 B3 的配额能产生，模拟上限约 67% + B2 未知。
2. 过线标准按教训 #70 在动手前写死：B2 坐标头在冻结集上 Top-10 直接率不升、或独立论文数下降，即放弃该路线，转向重排器之外的信号（例如 `EvidenceRationale` 的 direct 标签作为二阶段过滤的可行性，10-17 否掉的是 47 s 的全量版本，不是 top-20 的轻量版本）。
3. B3 不要以"优先表格"作为规则，用"同篇第二槽避免再选摘要 / 引言"即可；表格段的直接率证据不支持强推。
4. 评估标签目前全是 `EvidenceRationale` 的 LLM 标签，且 26 题以 BNCT 为主。按既定纪律，留出集（`n01–n16`）要人工抽检标签，并包含非临床题。
