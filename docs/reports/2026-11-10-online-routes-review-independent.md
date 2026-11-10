# 在线快搜新路线审阅（独立子代理，cef75651..ce8edab4，行号按 d1ac2146）

> 11-10 由一个独立子代理按同一份说明审阅（Codex 当日额度用完，改用子代理），说明里不含主会话的结论。原文照录；主会话的核对与处理见 `2026-11-10-online-routes-review.md`。

**范围**：brief 所列 cef75651..ce8edab4；审阅期间另一会话提交了 7 个修复（5694953f…d1ac2146），已被修掉的单列于后，行号一律按当前 HEAD。只读：`yarn typecheck` 通过；证据除代码外读了 `data/logs/app.2026-11-10.1.log`、scratchpad 评测日志、`data/app.db`（只读 sqlite）。未发任何网络请求。

**总判断**：8 条路线单独都过得了 #0（每条都有具体失败案例与独占格子），问题集中在三处：(1) 一轮评测在重排器静默失效时跑完并据此验收；(2) OpenAlex 额度耗尽时的回退路径代价没画进约束框；(3) 共同引用路径的"置顶 + 占获取名额"口径，导致偏好开关成了它的补偿（#14），且代价一侧从没测。

## 高

### H1 新近优先"近 3 年种子"（e598891f）的验收数据是在重排器失效时测的，且失效无任何日志

**证据（已核对）**：`app.2026-11-10.1.log` 中 01:14:16Z–01:37:31Z（本地 10:14–10:37）共 37 次 `searchOnly` 排序行全部是 `p=n/a`（重排分为空），如 01:35:11Z m5 前 10 名都是 `score=1.000 p=n/a qual=1.000`；此前 128 次都有分。时间窗正好覆盖 `scratchpad/alldomain/pool5-recent2-base.log`（均衡组、新近·无种子组）、`run-recent-seeds.log`（新近·有种子组）、r3 补测、m1–m8。耗时旁证：这些运行每题 9–16 s，10:00 那轮有重排的运行是 17–38 s；文档写的"改后每题 9–16 s，与改前相同"正是少了重排。10:00 那轮的经典优先（C1–C3）与新近优先 R1–R3 评测有重排分，结论有效。

**根因**：重排失败只走 `progress?.report`（`Operations.ts:589-598`），评测脚本 `pool5.mts` 与 MCP `search_online`（`Routes/Queries.ts:472`）都不传 progress，降级零日志；同时 0.15 相关度下限也被跳过（`Operations.ts:478`，`probabilities.length > 0` 才生效）。违反错误处理规则"每次降级必须 warn"与教训 #77（评测材料与被评对象一致）。

**影响**：S1–S3 三组都是在"影响力分 + 共同引用置顶"排序下比较的，"关键研究名次多数回到均衡模式的位置"不可采信；r3"改前 #27 → 这次 #12"把有重排（10:00）与无重排（10:26）的运行混比。`docs/plans/completed-archive.md:58`"其余过"与计划文档相应结论需撤回或重跑；e598891f 仍在 HEAD 上。失效原因日志里无痕迹（推测是重排服务端限流或额度，需实测）。

**建议**：重排失败 `log.warn` 带错误；评测脚本断言重排分非空；在重排正常时重跑 n1–n8 三组。

### H2 OpenAlex 额度耗尽时，回退路径让每次在线检索多出约 10–15 s，并以超出压测范围的量请求 S2 网页

**证据（已核对，日志）**：
- 补引用数 OpenAlex 失败后走 S2 网页，每次 4.7–8.5 s（11-09 晚 5 次、11-10 两次，如 01:36:51.899Z → 01:36:57.053Z），且在期刊补全之前，直接加在关键路径上（`Operations.ts:334`）。
- 第二条路径由 S2 网页提供时撞截止线：01:37:06Z "ready 7450 ms after enrichment"（取 158 篇候选参考文献用了 14.3 s）；下一次 01:37:30Z 等了 4.7 s 后 "skipped: TimeoutError"（请求全发出，结果被 15 s 截止线丢掉）。设计通过线"多花 ≤ 5 s"与归档"≤ 2.1 s"（`completed-archive.md:57`）只在 OpenAlex 可用时测过。
- 每次检索约 15 个新 WAF 会话（检索 4 + 补引用数 10 + 参考文献 1）：01:36:51–55Z 连续 9 条 "Starting fresh WAF session"。补引用数每个题名单开一会话（`CitationCounts.ts:103` → `searchS2Internal` → `withS2WebSession`）；参考文献对全部候选发论文详情，无上限（`SemanticScholarWebReferences.ts:225-229`），约 160 个 GET，压测只到同一会话 90 个。
- 补引用数、期刊补全、第二条路径共用 15 s 截止线（`Operations.ts:320-334`、`:364`）；`ENRICH_DEADLINE_MS` 的依据（`:60`，"中位 1.9 s"）只覆盖期刊补全，补引用数一慢就挤掉期刊补全。

**违反**：#15（每日额度是硬约束，"额度耗尽"这一格没画进约束框；S2 网页反爬；在线 SLO ≤ 60 s，现状 35–54 s）、#5（`searchS2InternalMostCited` 已有"一个会话多条查询"，补引用数没复用）。

**影响**：额度耗尽的日子（两天出现了两次）每次在线快搜多 10–15 s，有超 SLO 风险（推测，需端到端实测）；S2 网页参考文献源唯一独占的格子就是"OpenAlex 不可用"，恰在这一格最容易撞截止线；单 IP 短时间大量开 WAF 会话有被封风险（推测）。

**建议**：S2 网页参考文献只取按 `compareEnrichPriority` 排前 N 篇（压测范围内，如 60）；补引用数一个会话发；第二条路径用自己的截止线，或 OpenAlex 不可用时直接跳过；S2 网页请求进同一个全局限流。

## 中

### M1 共同引用路径实为"置顶并占获取名额"，偏好开关与新近种子都是在补偿它（#14），代价一侧没测（部分已修）

**已核对**：`fuseRankPaths`（`OnlineRankScoring.ts:264`，k=60）下路径第 5 名得分 ≥ 1/65 + 1/(60+n)，池小于约 930 篇时总高于相关度第 1 名；再加上免相关度下限（`Operations.ts:485`），路径作品不论重排分多低（"Getting a Job" 0.00）都固定占前 3 / 5 个获取名额，RankedQuota 又按名次给入库名额。已修部分：e5f2b585 与 CLAUDE.md 已写明"路径作品实际排在最前"；1d710174 把模板默认改为 12 / 8（原 10 / 5 下，均衡 5 个全文名额里 3 个归路径，经典优先 5 个全给路径）。

**仍未解决**：评测只测了收益（奠基论文进前 10、不切题篇数），没测代价——被挤出入库名额的直接相关论文。文档里已出现的代价：d07 Cengiz 2019 被经典挤出；RLHF 题 Ouyang 2022 由 #12 落到 #21。用户主力场景（药学/临床具体问题，如 BNCT 给药）没测。经典优先 8 个全文名额有 5 个给路径。偏好计划"为什么"一节自己写明它是为抵消三处偏经典机制；新近种子、撤回的入选比例规则都是同一链上的后续补丁。按 #14 诊断：若路径作品不占相关度的名额（如在 `topCandidates` 之外另给名额，或只以摘要进证据），偏好里"路径名额"一项就不需要。另，路径作品多是老的付费墙论文，获取失败常拖到约 68 s（`OnlineSearch.ts:30-34` 注释），排在 `targetIngested` 之后的候选最多要等它们 20 s（`RANK_WAIT_MS`，`:35`）——推测，需实测。违反 #14、#19（代价没量化）。

### M2 S2 网页参考文献源默认开启，绕过了 S2 网页检索源的 opt-in

**已核对**：模板里 S2 网页检索源默认关（`DefaultSettings.ts:85` `enabled: false`），但 `DEFAULT_REFERENCE_PROVIDERS` 默认开 S2 网页（`Types/Settings.ts:361-366`）；`referenceSources()` 只看参考文献源自己的开关（`ReferenceSources.ts:14-22`），检索源关着时仍沿用它的超时 / 代理去请求；Zod `.default` 会给所有缺该字段的已存设置补上，等于老安装也被默认打开。补引用数却按检索源开关门控（`CitationCounts.ts:41`），两处口径不一。单篇参考文献查询（MCP `get_references`、DR）默认也第二个走网页。违反 #17（本地版有封 IP 风险的路径应 opt-in + 安全路径兜底）。用户 11-10 决定"网页放在 API 前面"针对本机设置，模板默认面向其他安装。**建议**：参考文献源的 S2 网页项默认关，或跟随 S2 网页检索源开关。

### M3 DR / MCP 的 search_online 也走全部新路线，未评测

**已核对**：DR（`DeepResearch/Tools.ts:674`）和 MCP（`Routes/Queries.ts:466`）把 agent 的整条查询当 `keyphrases`，按引用召回用的是长查询而非规划器的短关键短语（其设计依据）；第二条路径对每次调用都把至多 3 篇置顶并免下限。MCP 工具说明仍写 "ranked by relevance + quality"（`MCP.ts:114`），黑盒测试的 agent 只能凭这句话理解结果（#20）。**推测，需实测**：DR 一次运行几十次 search_online，每次多 3 次 OpenAlex 检索 + 3–4 次列表查询 + 若干 S2 网页会话；额度消耗与 DR 候选列表被同一批经典占据的程度没量过。**建议**：DR / MCP 默认不走第二条路径、按引用召回只对规划器计划开（选项），或单独评测。

### M4 已入库的结构化全文论文现在以"仅摘要、全文未读"出现（bf68f2b5 把既有缺口变成误导）

**已核对**：在线获取遇到库里已有、`file_location` 是 URL 的作品时直接返回、不调 `onAcquired`（`AcquisitionPipeline.ts:174-184`）；`onlineSearch` 不传 `onSkipped`（`OnlineSearch.ts:121-163`），而批量入库路径传了（`Operations.ts:731`）。结果这类作品既不计入 `ingested`、也不参与补检索；新循环（`OnlineSearch.ts:216-223`）把它们的摘要以 "[Abstract only; full text not read]" 加进证据（`AbstractEvidence.ts:43`）。本机库 2,914 篇作品中 2,021 篇是 URL 位置（只读 sqlite）。混合模式下同一篇可能同时出现本地段落和摘要卡。违反 #56（同一契约所有调用方都要处理）、#1（该修的是"在线检索忽略已入库全文"，不是补摘要）。**建议**：在线路径传 `onSkipped`，把复用的作品计入 `ingested` 与名额。实际触发频率推测，需实测。

### M5 补引用数复制 enrichPapers 的能力、丢掉已取到的字段、S2 网页名额按到达顺序（中偏低）

**已核对**：`fillFromOpenAlex` 拿到完整 OpenAlex 作品（`CitationCounts.ts:55`）却只留引用数，期刊名、OA 链接、摘要、OpenAlex ID 都丢了（#13；OpenAlex 会把预印本 DOI 解析到正式版，其期刊名正好能给预印本补期刊质量）。`fillFromS2Api`（`:68-89`）与 `enrichPapers` 的 S2 批量（`SearchDispatch.ts:110-133`）是同一请求的两份实现（#5，应给 `enrichPapers` 加选项）。S2 网页的 10 个名额按候选到达顺序取（`CitationCounts.ts:42`），在 `compareEnrichPriority` 排序之前（#76）。

### M6 在线 SLO 没在新路线下重测（推测，需实测）

按引用召回在 OpenAlex 与 S2 网页各加最多 30 篇，第二条路径加作品，5694953f 又去掉 200 篇上限（提交说明里 81 次有 12 次撞到 200）；重排是已知瓶颈（延迟离散时 1–69 s），日志 01:08:42Z 一次 201 篇重排 11.0 s。CLAUDE.md 性能 SLO 表在线快搜一行仍是 11-08 数据。

## 低

- **L1（#61，已核对）**：`AnswerPrompt.ts:147-151` 的 `PREFERENCE_LINES` 在模块加载时算年份；守护进程跨年后提示词仍写 "2023 or later"，排序已用 2024。
- **L2 残留前提漂移（#20，已核对）**：`docs/code-wiki.md:128` 在线流程没写补引用数、按引用召回、第二条路径、偏好；`docs/api-endpoints.md:40` POST /api/queries 没写 `preference`；`Types/Query.ts:75` "A preference reorders; it removes nothing"——新近模式会把老作品从按引用召回和路径中拿掉；`Operations.ts:60` 截止线注释依据过时；`completed-archive.md:57` "≤ 2.1 s" 只在 OpenAlex 可用时成立；计划文档草图里"期刊补全名额排序随偏好变"既没实现也没写放弃原因；bf68f2b5 只在提交信息里，docs 无记录。
- **L3（#5）**："同一作品"有三套判定：路径匹配候选只比 DOI 或题名、不比第一作者（`CoCitation.ts:76-83`）；补引用数 `sameWork` 也只比题名（`CitationCounts.ts:116-120`）；去重比题名 + 第一作者 + 版本（`WorkIdentity.ts`）。题名撞车时可能把别的候选当路径作品。
- **L4**：`batchS2ReferenceIds`（`SemanticScholar.ts:278`）对非 2xx 抛普通 `Error`，400 也会被重试；应抛 `ProviderError`，按状态码决定可否重试。
- **L5（#4）**：`Operations.ts` 由 855 增到 915 行，超 600 行规则；`recentSinceYear` 被规划器与回答提示词共用，却放在排序数学文件里。

## 审阅期间已被修掉的（ce8edab4 之后的提交，已读 diff）

- 5694953f：候选池按到达顺序截到 200 篇（中间步骤淘汰），修得对。
- 3350b671：撤稿作品能拿影响力分、当路径种子、进按引用召回。
- e83c578e：同题同作者的 Cochrane 更新版被引用更多的旧版吞掉；现在先比正式版再比年份（原要报的"同题合并缺年份保护"已覆盖）。
- 1cb3ad89：路径新加入的作品原来不做期刊补全，用户设期刊质量筛选时会被全部排除（`SearchDispatch.ts:418-420` 的前提）；现在在同一截止线内补全。
- 1d710174 / e5f2b585 / d1ac2146：模板默认名额 10 / 5 与评测用的 12 / 8 不一致；"RRF 融合"措辞改为写明路径作品排最前。

## 核对过、确认没问题的

- 取消信号穿透：`findCoCitationPath` 换源前 `throwIfAborted`（`CoCitation.ts:36-38`）；补引用数各步 `pMap` 带 signal、已中止时重抛（`CitationCounts.ts:58、86、107`），S2 网页详情与 CrossRef 参考文献同；`Operations.ts:324-333` 把路径 rejection 转成值，用户停止时不留未处理 rejection，补引用数期间停止直接抛。
- 截止线降级都有 warn（`Operations.ts:335-338`、`:365-372`、`:383`）。
- 额度耗尽时 `openAlexFetch` 不发请求直接抛 `RateLimitError`（`OpenAlexClient.ts:32-39`），补引用数不卡；额度可用时补引用数（并发 8）与参考文献批量并行，11-10 日志无短时 429。
- 新外部数据都过 Zod（`referencedWorksPageSchema`、`paperDetailSchema`、`paperCardsSchema`、`s2ReferenceListSchema`），单条坏记录由 `parseEach` 记日志后跳过。
- 依赖方向：provider 依赖 `Providers/References/Types`，`ReferenceSources` 经 `ProviderRegistry` 取适配器、无 switch；`OnlineRankScoring` 仍是纯函数。
- 筛选 / 截断只做一次：元数据筛选在排序前、对路径加入的作品同样生效；0.15 下限在融合后逐条过滤；`maxResults` 截断在最后。
- 删除 `deduplicateByDoi` 安全（流式去重同键，第二遍不可能再找到）。
- 单篇参考文献与第二条路径共用一张来源表（#5）。
- 撤回干净：`git diff e598891f ce8edab4 -- src frontend/src` 为空。
- 偏好随查询保存、重新生成沿用（`Schema.ts`、`Routes/Queries.ts:382`、前端从运行恢复）；`yarn typecheck`（含 SchemaSql 过期检查）通过。
- 四条路线修在报告查明的根因上：补引用数（arXiv 记录无引用数 + S2 API 关着）、影响力排序（相关度饱和后质量追不上）、按引用召回（词面召回进不来早期作品）、同题异 DOI 合并（去重从不给有 DOI 的记录比题名）。

## 各路线"该不该做"

| 路线 | 该做？（#0/#18/#19） | 主要问题 |
| --- | --- | --- |
| 1 引用数补全 | 该做，根因清楚 | H2（S2 网页回退在关键路径上）、M5 |
| 2 影响力排序 | 该做，离线 6 池留出评测 | 无 |
| 3 按引用数召回 | 该做（transformer 例独占格子） | M3（DR/MCP 用长查询）、M6 |
| 4 共同引用路径 | 召回该做；"置顶 + 免下限 + 占名额"口径代价未测 | M1、H2 |
| 5 参考文献来源列表 | 该做，单篇与路径共用 | M2（S2 网页默认开）、H2 |
| 6 同题异 DOI 合并 | 该做，修在根因 | 年份保护已由 e83c578e 补上 |
| 7 文献偏好 | 用户要；它是对路线 4 的补偿（#14） | H1（新近种子验收无效）、L1 |
| 8 名额 12/8 + 摘要 | 摘要该做 | M4；模板默认已同步 |
