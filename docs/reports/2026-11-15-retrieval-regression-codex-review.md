<!-- Codex（codex-cli 0.166，只读沙箱）2026-11-15 对 42 题回归集重建的审阅，原文照录；路径已改为仓库相对路径。我的核实与处理见 docs/reports/2026-11-15-retrieval-regression-rebuild.md「Codex 审阅」。 -->

# 42 题检索回归集重建：只读审阅报告

**重建方向成立，前 30 段的测量范围也匹配当前这 42 道无 `@` 题的回答选段路径。但脚本还存在会漏标、混用标签、掩盖失败的真 bug，目前适合作为探索性基线，尚不足以承担可靠的回归验收。**

本次没有修改文件、调用模型或运行会写库的重放。已完成源码核对、JSON 重算、内存边界复现，以及主库的只读核对；工作区保持干净。

以下按严重程度排序。“内存复现”只验证相关边界逻辑；本轮重放是否实际触发，另行说明。

**1. [P1，确认] 查询失败、打标失败都可能最终返回成功，回归命令会漏报故障。**

`replayOne` 捕获异常后，把错误写入普通 `Run` 并继续；`score` 照常统计失败运行。失败题若没有段落，就不会进入直接率分母，反而可能抬高总体直接率。最终统一执行 `process.exit(0)`。这没有空 `catch`，但把不可恢复失败转换成普通结果后，调用方没有验收失败状态，未满足项目的错误处理约束。

打标还有一条更隐蔽的路径：既有判官脚本在一个批次重试两次仍失败后 `continue`，只打印失败数，进程仍正常结束。父进程仅处理被拒绝的 Promise，**正常退出子进程的 stdout、stderr 全被忽略**，所以这些批次失败提示不会呈现给使用者。

证据：[retrieval-regression.ts:109](scripts/retrieval-regression.ts:109)、[retrieval-regression.ts:208](scripts/retrieval-regression.ts:208)、[retrieval-regression.ts:352](scripts/retrieval-regression.ts:352)、[judge-passages.ts:118](scripts/judge-passages.ts:118)。

应保留部分结果供续跑，同时明确把查询失败、标签不完整标为“本轮不完整”，并返回非零退出码。本轮是否曾发生查询失败，仓库内没有新运行工件可复核；报告所述约 90 段漏标则已经说明这条路径具有现实影响。

**2. [P1，确认] 部分重写条件仍比题面严格，也有条件放宽了核心实体，已经影响标签。**

“不比题面更严”的声明没有全部兑现。最明确的几处如下：

| 题号 | 问题与实际影响 |
|---|---|
| **q13** | 题面问组织结构如何改变三维模型中的 BNCT 效果；条件额外要求与单层或 bulk tissue 比较。不同直径球体之间的结构效应同样能直接回答题面，却因此被降为 1。标签明确把“多细胞结构改变 α 粒子暴露概率”和“较大球体敏感性较低”降级，理由就是缺少这个额外对照。 |
| **q10** | 题面问中子自显影能否区分组织内异质性分布；条件额外要求空间分辨率或定量限制。已有段落因没有这些附加信息被降为 1。 |
| **q05** | 题面明确限定 **boron carbide nanoparticles**；条件写成泛化的 “nanoparticle or boron uptake”。已经出现介孔二氧化硅颗粒的巨噬细胞转运段被判 2，属于实体范围放宽。 |
| **h03** | 题面问如何验证，以及应比较哪些剂量量或差异；条件要求写出实际发现的差异。提供验证方法和比较量、把数值放在表里的段落会被降级，额外加入了结果完整性要求。 |

对应证据：

- q13：[questions.json:104](docs/reports/assets/retrieval-regression/questions.json:104)、[labels.json:1279](docs/reports/assets/retrieval-regression/labels.json:1279)。
- q10：[questions.json:80](docs/reports/assets/retrieval-regression/questions.json:80)、[labels.json:3092](docs/reports/assets/retrieval-regression/labels.json:3092)。
- q05：[questions.json:40](docs/reports/assets/retrieval-regression/questions.json:40)、[labels.json:1048](docs/reports/assets/retrieval-regression/labels.json:1048)。
- h03：[questions.json:232](docs/reports/assets/retrieval-regression/questions.json:232)、[labels.json:4114](docs/reports/assets/retrieval-regression/labels.json:4114)。

q16 也值得人工复核：题面聚焦预测**微分布的限制**，条件允许一般浓度相关性作为直接证据，范围明显更宽；是否接受这种子问题，需要冻结时明确。证据：[questions.json:128](docs/reports/assets/retrieval-regression/questions.json:128)。

这些发现足以否定“重写条件已全部消除隐藏附加要求”的结论。条件调整后，相关标签必须重新打，旧分数应保留版本。

**3. [P1，确认] 标签复用缺少题面、条件、判官版本绑定，换条件或换判官会静默混用。**

`pairId` 只包含题号和规整后的正文；加载标签时只取 `pairId → grade`。因此：

- 相同题号修改题面或判定条件，旧标签仍被直接复用。
- `JUDGE_MODEL_ENTRY` 更换后，只有新段落使用新判官，历史标签继续保留。
- 顶层 `judge` 字段会被改写为当前配置，不能代表文件内所有标签来源。
- 既有分片输出也只凭 ID 续跑，没有检查原模型与当前模型是否一致。

证据：[retrieval-regression.ts:68](scripts/retrieval-regression.ts:68)、[retrieval-regression.ts:80](scripts/retrieval-regression.ts:80)、[retrieval-regression.ts:226](scripts/retrieval-regression.ts:226)、[judge-passages.ts:79](scripts/judge-passages.ts:79)。

**本轮实物检查没有发现混判官：1,100 行全部标记为 Gemini。** 问题会在后续换判官、改条件或复用旧工作目录时出现。应绑定题面与条件哈希、协议版本、判官配置，并对冲突拒绝静默合并。

**4. [P2，内存复现] 同题同文的候选会撞 ID；分片合并也会静默覆盖冲突。**

这里主要是**确定性的身份合并**，无需发生 SHA-1 随机碰撞：

- 同一正文来自不同论文，得到相同 `pairId`。
- `buildPool` 没有去重。两个相同 ID 落在同一六段批次时，判官返回两条会违反唯一 ID 检查，返回一条又违反数量检查，整个批次必然失败。
- 落在不同批次时也可能重复打标，因为 `remaining` 在该题开始时一次性计算。
- 合并时，`merged` 只包含合并前的旧标签，新增 ID 没有加入它。两个分片给同一新 ID 不同等级时，最后一条覆盖前一条，`added` 还会重复计数。

证据：[retrieval-regression.ts:173](scripts/retrieval-regression.ts:173)、[retrieval-regression.ts:218](scripts/retrieval-regression.ts:218)、[judge-passages.ts:87](scripts/judge-passages.ts:87)、[judge-passages.ts:103](scripts/judge-passages.ts:103)。

盲评只看正文，所以不同论文的相同正文共享一个语义标签可以成立；需要把“标签身份”和“候选出现次数”分开，并在送判官前去重。另一个真实风险是小写归一化：内存复现中 `Co` 与 `CO` 的 ID 相同，大小写变化可能具有科学含义。

**本轮约 90 段漏标中有多少来自重复 ID：推测，需原始池及失败日志实测。**

**5. [P2，确认] 第一轮运行与盲评材料没有随基线入 Git，核心数字不能独立复算。**

Git 中只有题集、主标签、第二判官标签。默认运行文件和判官池写入被忽略的 `data/`，后续 `all` 还会覆盖同一路径。标签本身不保存完整正文、排名和 `workId`，因此无法仅凭仓库复核前十指标、直接论文数、逐题结果及第二判官的分层抽样。

这延续了本次重建要解决的工件保存问题。无需提交整个数据库；保存第一轮脱敏后的运行 JSON、盲评输入、分层清单与非敏感配置清单即可。

证据：[retrieval-regression.ts:330](scripts/retrieval-regression.ts:330)、[retrieval-regression.ts:342](scripts/retrieval-regression.ts:342)、[.gitignore:4](.gitignore:4)。

**6. [P2，确认] 24.6% 的算术可以成立，但它不是完整测量集直接率的下限。**

脚本计算的是：

> 有标签且 grade 2 的出现次数 ÷ 有标签的出现次数。

漏标段落直接排除。它们可能偏难、偏长，或集中在特定批次，不能假定随机缺失。按报告提供的出现次数，完整测量集在固定 Gemini 口径下的可能范围是：

| 集合 | 已标部分直接率 | 把漏标全部算非直接／全部算直接 |
|---|---:|---:|
| 开发集 | 232 / 657 = **35.3%** | **31.8%–41.7%** |
| 困难集 | 39 / 444 = **8.8%** | **8.4%–12.3%** |
| 全部 | 271 / 1,101 = **24.6%** | **22.8%–30.3%** |

证据：[retrieval-regression.ts:275](scripts/retrieval-regression.ts:275)、[报告:45](docs/reports/2026-11-15-retrieval-regression-rebuild.md:45)。

实物重算确认：

- `labels.json`：**1,100 个唯一 ID**，等级 0/1/2 分别为 **409/420/271**。
- 开发集唯一标签 656 条，困难集 444 条。
- 报告的 1,101 可以来自重复正文占据多个结果位置，不能直接判成算错；应明确区分“唯一标签数”和“有标签的结果位置数”。原始运行缺失，使这一差额无法最终核实。
- 74.8% 与表内数字算术一致：开发约 153/197，困难约 34/53，合计 **187/250**。实际 verdict 对应关系仍需原始运行复核。
- 前十的 46.9% / 24.7% / 38.0% 及论文数，无法仅凭现有标签文件独立复算。

“容量感知”目前只表示列表不足 30 时使用实际长度；它没有测量全库的相关证据容量。前 30 的结果不足以证明窄题在全库只有一到几段直接证据。报告对此的断言超出了测量范围，见[报告:65](docs/reports/2026-11-15-retrieval-regression-rebuild.md:65)。

**7. [P2，确认] “排序有效”有描述性支持；“两判官一致，因此真实率更高”证据不足。**

前十直接率高于前 30，可以描述为“已标样本的前部更密集”。它没有隔离重排器的贡献，也没有与其他排序对照。前 30 的直接论文数高于前十，还具有集合包含关系带来的单调性；这不能复现 11-09 的 **B 对 A** 回答质量实验，因为当时 A 是判读选段，并非前十。证据：[报告:60](docs/reports/2026-11-15-retrieval-regression-rebuild.md:60)、[11-09 对照:9](docs/reports/2026-11-09-answer-without-judge-gate.md:9)。

第二判官文件可以重算出：

- 三档一致 **42/60 = 70%**。
- 直接／非直接一致 **50/60 = 83.3%**。
- Claude 没有一次低于 Gemini，直接段数为 **36 对 26**。

但“随机层”从排除了管线与 Gemini 分歧的其余段落中抽取，不能代表全池简单随机样本；文件也没有保存分层字段与抽样清单，97% 的分层结果无法独立复核。两个模型一致说明一致性，不能确定哪一个更接近人工标准；Claude 更宽也不能建立真实直接率的下限。证据：[报告:71](docs/reports/2026-11-15-retrieval-regression-rebuild.md:71)、[报告:81](docs/reports/2026-11-15-retrieval-regression-rebuild.md:81)。

此外，管线判读会读标题、摘要和 `questionAnalysis`，盲评判官只读题面、条件、正文；两者的直接段比例接近，无法排除材料和量表差异。证据：[EvidenceRationale.ts:337](src/Services/Query/EvidenceRationale.ts:337)、[EvidenceRationale.ts:361](src/Services/Query/EvidenceRationale.ts:361)。

**8. [P2，确认] 配对回归尚未落到命令中，关键配置也没有冻结。**

计划规定“同题同标签，直接率与直接论文数都不低于上一轮”，但脚本只有单轮统计，没有读取上一轮、配对比较或判定回归。测量段数还在 `pool` 和 `score` 执行时分别读取当前设置；设置变化后，同一运行文件会被换分母重新评分。

证据：[计划:96](docs/plans/2026-11-07-second-stage-evidence-selection.md:96)、[retrieval-regression.ts:166](scripts/retrieval-regression.ts:166)、[retrieval-regression.ts:264](scripts/retrieval-regression.ts:264)。

按 #70，还缺比较前冻结的操作定义：按开发／困难分别验收还是合并验收、微平均还是逐题平均、允许多大随机波动，以及标签不完整如何处理。已有 Planner 波动记录，更不宜直接用两次单跑的零容差比较，见[计划:63](docs/plans/2026-11-07-second-stage-evidence-selection.md:63)。

**9. [P2，内存复现] 环境参数缺少整数校验，会直接漏跑。**

`JUDGE_SHARDS=1.5` 时，数组长度取整，而取模仍用 1.5，部分题不会进入任何分片；`NaN` 不会创建分片。`REPLAY_CONCURRENCY=0` 或非数字也会产生空运行集并成功退出。证据：[retrieval-regression.ts:144](scripts/retrieval-regression.ts:144)、[retrieval-regression.ts:192](scripts/retrieval-regression.ts:192)。

正常正整数配置下，按题取模的分片分配没有发现遗漏或重复。新增脚本没有 `any` 或类型断言；JSON 入口基本使用了 Zod。主要缺口是环境参数、唯一性、完整性和版本约束。既有判官脚本的 `[] as z.infer<…>` 未由本次引入。

**确认正确的部分，以及口径建议**

生产调用参数没有发现错位。`insertQuery` 的 `local / null / all / true / [] / balanced`，与 `executeQuery` 省略后的默认 mentions、preference 相符，也符合无筛选、无 `@` 的全库本地路由调用。证据：[脚本:94](scripts/retrieval-regression.ts:94)、[Queries.ts:113](src/Routes/Queries.ts:113)、[QueryExecutor.ts:75](src/Services/Query/QueryExecutor.ts:75)。

`buildPool` 和 `score` 都截取当前 `answerPassages`，同一设置下二者一致。当前 42 题没有结构化 mentions，生产回答的 `keepCitedPapers` 此时等价于前 k 段；这部分测量集选择正确。证据：[CandidateFusion.ts:56](src/Services/Query/CandidateFusion.ts:56)。

**42 道题面的恢复可信度高。** 只读主库实查：42 个旧 runId 全部存在，题面逐字匹配；所述时间区间恰好只有这 42 次运行，全部为全库、本地、listOnly。题号与题面的对应仍属于“提交顺序＋11 个锚点”的恢复推断，剩余 31 个对应关系没有原始清单逐条证明；仓库应保存锚点出处和恢复映射。40 条重写条件则应作为新版本量表看待，文件已有明确声明，见[questions.json:3](docs/reports/assets/retrieval-regression/questions.json:3)。

不宣布绝对过线是合理的。保留当前微平均直接率，同时补逐题直接率、直接论文数、零直接证据题数，并在同一语料和配置上配对比较，会比把旧 80% 直接搬过来更合适。把 80% 挂到判读 direct 精度上，只能成为标注质量目标，无法覆盖当前回答选段质量。

按 #77、#80，段落直接率还必须明确限定用途：生产回答额外读取论文摘要，所以这套正文盲评不能单独证明回答材料不足、摘要无用，或缩减回答输入不会损害质量。需要回答质量结论时，应另做材料一致的回答评测。证据：[AnswerPrompt.ts:220](src/Services/Query/AnswerPrompt.ts:220)、[architecture-lessons.md:404](docs/architecture-lessons.md:404)。

计划与报告的测量公式基本一致；需要修正文档状态：计划仍写“无跨判官一致度”，报告前部也保留这句话，后部却已经加入 60 段第二判官结果；计划已经给出临时配对规则，报告仍将它列为待选方案。人工 40 段锚点、新判官校准及 Gemini 高推理档位的落实仍缺验收，其中默认档位实际是否满足要求，**需实测**。证据：[计划:101](docs/plans/2026-11-07-second-stage-evidence-selection.md:101)、[计划:113](docs/plans/2026-11-07-second-stage-evidence-selection.md:113)、[报告:41](docs/reports/2026-11-15-retrieval-regression-rebuild.md:41)。


