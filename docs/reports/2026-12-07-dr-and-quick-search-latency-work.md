# 快速搜索与 Deep Research 提速工作记录（2026-12-07）

- **日期**：2026-12-07
- **分支**：`feat/telemetry`
- **数据来源**：`data/app.db`（`queries`、`dr_events`）、`data/traces/dr-test-1796276550955.trace.json`、261 条快搜 trace、`data/model_capabilities.json`
- **基线样本**：`dr-test-1796276550955`（DeepSeek V4.1 Flash 端到端，94.3 分钟，开思考）、`replay-qwen4-bailian-protac-zh`（写作回放，18.3 分钟）
- **本轮验收样本**：`replay-perf-1to6-protac-zh`（同库 `lib-f23d366166ba`、同题 PROTAC 中文综述的写作回放，21.6 分钟，关思考）

---

## 1. 起因与边界

用户诉求是「让快搜和 DR 快 100 倍」。拆 trace 后确认字面百倍不成立：本地检索（SQLite FTS 90 ms + LanceDB ANN 70 ms）合计仅 160 ms，快搜 98% 以上耗时在四个远程 ML 接口（规划、查询向量、重排、判读）与回答生成；DR 的 94 分钟里是 400 次大语言模型调用、累计 8,001 秒模型计算与 56.7 万输出 token。因此本轮边界定为**不改 DR 主架构**（Coordinator → 两轮调研与评估 → 大纲 → 顺序顶层章加并行小节 → 审稿 → 修订），只清理纯工程损耗。

主架构不动时的上限由阿姆达尔定律给出：DR 有 62%–68% 墙钟处于「同时只有一个模型请求在跑」的串行关键路径，可并发部分压到零也只能拿到约 1.6 倍，再往上必须换更快的模型、关思考，或打破串行依赖。

## 2. 已落地改动

### 2.1 Tier 1（并发与流水线，已合入）

| 根因 | 实测依据 | 改法 |
| --- | --- | --- |
| 全局 `llmGate = Semaphore(3)` 卡死所有模型调用 | `maxParallelAgents` 配 5 却排队，等待时间混进 `dr_llm_call` 耗时 | 改为按端点可配置并发 |
| 搜索截止线不中止慢源 | PubMed 中位 29 s、arXiv 37 s、bioRxiv 31 s 在截止后仍占满限流队列，55 次 `search_online` 有 54 次撞线 | 截止即 abort 在途请求 |
| 查询向量未合批、缓存被过度清空 | 单次快搜发 3–7 个独立向量请求；`ingest_papers` 每次清空 `searchLibraryCache`，89 次 `search_library` 反复打远程（中位 2.2 s、最长 31.5 s） | 合批 `embedBatch` + 查询向量进程内缓存 |
| 重排并发硬编码 2 | 150–230 段要串行三到四个往返 | 并发可配置，默认 4 |
| 全文抽取与 PDF 下载严格串行 | `fulltext` 均值 12.4 s，`ft:pmc` 84 次仅 16 次命中 | 慢全文与 PDF 获取重叠 |
| 第 6 个子任务独占一整波 | 两轮调研各多等 411 s 与 332 s | `maxParallelAgents` 提到 8 |

### 2.2 不改主架构的六项（提交 `27f555b1`、`1c071153`、`0bb8734e`、`a91407dd`、`93263df1`）

1. **移除 `WriterSections` 里无人消费的 `TodoState` 与 `manage_todo`**：五个角色确实读 `todoState.completedOutputs()`，但单章、章导语、小节三处从未读过一次，提示词里也一字未提；因为传了 todo，`AgentLoop` 仍强行注入「必须先 plan」，每个写作单元白跑两到四轮。历史实锤：`lpyzat` 的 `writer-section-4-3` 在 `manage_todo(check)` 单步吐了 35,414 token、空烧 444 秒才开始写正文；仅该项在五份报告里分别浪费 36.5、43.5、16.4、13.3、11.5 分钟。
2. **修订段三处空转**：Pass 2+ 复用 Pass 1 已核实的 `dispositions` 而不重查；按模型真实输出上限与思考模式算每轮章节数；允许巨型章只回传被改的 `###` 小节由代码回拼；最后一个 `REVISION_SECTION_END` 之后的非标题尾注直接截除放行（`q97oim` 五轮每轮都因尾注被整份打回，白烧约 8 分钟）。
3. **`search_library` 批量预热向量 + 精准缓存失效 + LanceDB 读表句柄缓存**：单次 DR 调用 275–509 次，其中 75%–85% 在并发批里，原先每条各发一次向量请求、各开一次表。
4. **大纲生成后后台一次性预取全报告 `SectionInventory`**。
5. **工具边界软降级**：`read_paper` 超 5 段改为截断加续读提示（`5iznqs` 撞了 13 次）；`batch_execute` 超 10 个网络调用改为限流而非整批拒绝；`manage_todo` 不再把两侧只读检索切成串行组。
6. **补齐 Anthropic `cache_control` 断点与 OpenAI Responses `prompt_cache_key`**。

### 2.3 写作回放验收

`replay-perf-1to6-protac-zh` 与同题同库基线对照：

| 指标 | 本轮回放（关思考） | Qwen4 回放（开思考） | 端到端基线（开思考） |
| --- | --- | --- | --- |
| 总耗时 | 21.6 min | 18.3 min | 94.3 min（含调研入库） |
| 成本 | \$0.36 | \$1.08 | \$2.13 |
| 写作单元平均步数 | 4.2 | 7.3 | 6.7 |
| 写作段 `manage_todo` 次数 | **0** | 118 | 90 |
| 工具报错 | **0** | 9 | 11 |
| 正文重吐（prose retry） | **0** | 0 | 5 |

写作段空转、工具报错与尾注重吐三项均已归零。需如实标注的混淆项：本轮关思考而两个基线开思考，因此审稿分（D1=2，D2–D5=1）与基线（全 2）之间的差异不能归因于本轮工程改动，只能说明「关思考跑日常、强思考跑终版」这条分工仍然成立。

## 3. 本轮新查明并修复的问题：按虚构预算排版导致两刀整轮白烧

### 3.1 现象

回放的修订段三轮里，Pass 2 与 Pass 3 的第一步都是 `(text)` 且输出恰好停在 **8,192 token**（69 秒与 90 秒），随后 `(prose)` 重试写少一些才通过，两轮共白烧约 159 秒、1.6 万输出 token。

### 3.2 根因

- 请求按既有约定不填 `max_tokens`，用服务端默认；实际约束来自网关的单次回复上限。
- `computeRevisionSectionCap` 读的是模型目录里的 `max_completion_tokens`。DeepSeek V4.1 Flash 在目录里写着 **943,718**——那是上下文窗口的复述，不是单次回复上限。于是修订段按「一轮能放下 122 章」排版，取 `MAX_REVISION_SECTIONS = 6`，模型照单全收地回传两整章（13,168 字符）后被切断。
- 切断信号本来就在回复里（`stopReason` 已在各家适配层统一归一为 `"length"`），但没人读它；校验只报「缺少 `REVISION_SECTION_END` 标记」，模型并不知道该写少点，于是整轮重写。
- 另有一处下限错误：`Math.max(2, ...)` 保证每轮至少两章，而当预算连一章都放不下时，要两章只会换来必然的截断。

实测复核（一次真实调用，关思考，不填 `max_tokens`）：

```
stopReason: "length"  outputTokens: 8192  chars: 12902
cap without observation: 6
cap with observation:    1
```

即网关真实上限是 **8,192 token**（中文约 1.58 字符/token），目录值高出 115 倍。

### 3.3 改法

- 新增 `src/Lib/Models/OutputCeiling.ts`：进程内记录「这个模型的回复实际被切在哪」。`AgentLoop` 每次调用返回 `stopReason === "length"` 时登记并告警，取历次最大值（被上下文挤爆的早停不代表输出上限）。
- `computeRevisionSectionCap` 增加 `observedMaxOutputTokens`，与配置值、目录值取最小；下限由两章放宽到一章——带 `###` 小节的章节本就可以只回传被改的小节，一章的名额并不等于一章的输出量。
- 校正提示在确系截断时说明「上一次回复在 N token 处被端点截断，这次请写少一些」，不再只报缺标记。

命中该路径后，同样的七章修订预算从 6 章降到 1 章，两刀 8,192 token 的空烧不再发生；代价是每个进程对每个模型仍需一次截断来学到真实上限。

## 4. 现状与下一步

- 当前状态：Tier 1 与六项非架构优化已合入 `feat/telemetry`；本节 3 的修复已通过 `typecheck`、`lint`、`test:frontend`（348 项）与 `build`，并以一次真实调用验证了截断识别与排版收敛。
- 待做：
  1. 再跑一轮同题写作回放，确认修订段耗时下降且 `R7`/`R11` 这类被顺延的议题不再因名额不足堆积；若仍堆积，再按实测决定是否调整 `REVISION_MAX_PASSES = 3`。
  2. 端到端跑一轮完整 DR（含调研入库），验证 Tier 1 的搜索截止与获取重叠在真实网络下的收益。
  3. 快搜侧的两阶段按需判读（`11eb3711`、`33252c24`）尚未做配对耗时对照。
- 不打算做：本地 PDF 抽取多线程并行。`@citemine/docext` 的 MuPDF 与 CoreML 会话是进程级单例，要并行只能开多子进程，内存与 CoreML 编译开销与收益不成比例。
