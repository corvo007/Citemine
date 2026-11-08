# DR 修复追踪（10-24 复盘全部条目 + 写作质量翻新）

> 日期：2026-10-24 起
>
> 来源：[DR 最新运行复盘](../research/2026-10-24-dr-semaglutide-run-review-and-next-steps.md) §3、§6；[DR 文风与人类综述对比](../research/2026-10-24-dr-writing-quality-vs-human-reviews.md)
>
> 用户 10-24 指示：复盘里提到的修复全部做，与写作质量翻新一起推进，用本表追踪。
>
> 验证方式：零网络回归 + 写作阶段回放（冻结回放资产见 W-6）。完整付费 E2E 仍按 07-27 约束单独决定。
>
> 评价金标准（用户 10-24）：与优秀人类综述对比（`docs/research/refs/`），不是规则符合度或审稿分数。
>
> **10-26 结案**：复盘条目全部处理完。仍开着的 W-13 Phase 2（数值图）、W-15/16/17、P1-1（续跑待真实失败验证）、P2-b（入库长尾观察）、P2-c（待下次完整运行确认），以及研究阶段供给问题（`docs/research/2026-10-24-dr-citation-breadth-review.md` §9.1），转入 `CLAUDE.md`「持续 · DR 写作质量」，每次完整 DR 运行后复查。10-26 BNCT 完整运行（`q-1792978025551-6uirvv`）：40 分钟、$0.60、73 篇引用、2 张图。
>
> **11-02 起开着的项以本文件为准**（`CLAUDE.md` 只留指针）。除上面各行外还挂着：篇幅超 editorial ceiling 与少量 table / prose replay；续跑后半程检查点已补齐（`docs/reports/2026-10-27-dr-finalization-checkpoints.md`），待新的真实失败复查；入库长尾与 OpenAlex 429 待下次完整运行确认（P2-b、P2-c）；研究笔记的尾巴见 `docs/plans/2026-05-07-handoff-notes-as-research-artifact.md` §0.5（交接卡片待完整运行核对、修订理由的标签格式规则未加、节重写 API 未做）。

状态：✅ 已完成并验证 ｜ 🟡 已实现、待回放或 E2E 验证 ｜ 🔄 进行中 ｜ ⬜ 未开始 ｜ ⏸ 需要真实运行才能推进

## 写作质量与规则清理

| # | 条目 | 状态 | 提交 | 验证 |
|---|---|---|---|---|
| W-1 | 删除单题正则门禁；局限性标题改为非致命；修订只由具体问题触发 | ✅ | `a4a0e09` | 零网络回归 |
| W-2 | `Prompts.ts` 按阶段拆成三个文件 | ✅ | `04863be` | 19 个导出逐字节一致 |
| W-3 | 来源规则拆为通用核心 + 按需注入的登记库、监管库、数据库层 | ✅ | `b8c6ac1` | 回归 + 非领域题不含 FAERS 规则 |
| W-4 | 写作 Prompt 按人类综述翻新：Writer、Revision、Reviewer D5、摘要、大纲 | ✅ | `d365316` | 回放 A：篇幅、摘要、模板、标点、引号改善 |
| W-5 | 第二轮：短标题、写作时自查数字 | ✅ | `6eb2558` | 回放 B：标题 62 → 17 字；数字 2.00 → 1.81/句。"披露集中到引言"无效，由 W-8 取代 |
| W-6 | 冻结回放资产：首跑 Researcher 事件 + Evaluator 状态（复盘 §6 P3） | ✅ | — | `outputs/semaglutide-20261020/dr-test/writer-replay-input.json`，附 `style_metrics.py`、`terms.py`；回放 A–D 均用它 |
| W-7 | `batch_execute` 接受参数平铺的调用 | ✅ | `693d85d` | 回归 |
| W-8 | 可用性披露集中到"数据与证据可用性"一节（讨论之后、参考文献之前），正文不再披露；草稿先给 Reviewer 审，修订后重生成。用户 10-24："人类通常都是归集到这一单独的章" | ✅ | `881fae4`、`7ed0392`、`c4bf372` | 回放 C：含过程叙述的段落 9–11 → 2/61 |
| W-9 | 证据表回到默认：比较 3 项以上研究时默认用表；问题要求证据表时每个比较节都要有 | ✅ | `5964da8` | 回放 D：证据表 0 → 6；每句数字 1.63、≥3 数字句 25%（同领域 Müller 2019：1.74、22%） |
| W-10 | 代码按节统计禁用标点（分号、破折号、中文里的直引号）并附出错句子，明确告诉审稿人这些是违规、按节各报一个必修问题；不设门禁、不由代码改写 | ✅ | `2f6b459`、`af93a09` | 回放 D 中审稿人漏掉全部 11 个分号；BNCT 写作回放正文分号 0 |
| W-11 | 跨题型：机制类综述（BNCT 硼递送体系发展路径与展望）完整 E2E | ✅ | `3ba7b57`（E2E 检查修正） | 约 51 分钟、$0.91，研究一轮后补一轮；10 节 + 可用性一章、正文 9,857 字、2 张比较表、71 篇引用、审稿 0 个 CRITICAL；每句数字 1.02、≥3 数字句 17%、每句引用 0.59，均在 Hou / Mitchell / Pardi 区间内；过程叙述 1/58。遗留：直引号 26、破折号 5、分号 4（W-10 之前的代码）、§6–8 重复"可操作的…是"收尾 |
| W-12 | 禁用标点与固定收尾的根因：Prompt 与运行消息自身含 80 个分号（教训 #69）→ 改写；规则 8 与"变化收尾"共同规定了收尾内容 → 改为实践意义放在证据推出处，收尾方式不限且与前文不同；代码发现 ≥3 节收尾句开头相同时告诉审稿人；中文直引号由代码排版为“”（用户选择） | ✅ | `94cf1e1` | BNCT 写作回放（从检查点恢复，`dr-bnct-writer-replay-20261024b`）：正文分号 4 → 0，直引号 26 → 0，"可操作的…"收尾消失，9 节收尾各不相同（检测器无重复）；每句数字 1.22、≥3 数字句 19%、每句引用 0.61，过程叙述 1/51 |
| W-13 | 图表装置：报告 0 图。机制类题的三轴立题与时间轴错配适合出图，当前只能靠散文 | ✅ Phase 1 | | 10-25 调研 `docs/research/2026-10-25-dr-figures-mermaid-evaluation.md`：人类综述的图分概念结构图（时间轴 / 分类 / 两轴 / 流程，可做）与生物化学示意（不做）；Node 端 `mermaid.parse` 实测可验证 flowchart / timeline / quadrantChart；建议 Phase 1 用 Mermaid 三种图型 + 服务端验证纠错 + 图注引用 + 审稿 D1 检查，Phase 2 视结果转结构化图说明。**用户 10-25 决定先试 A，Phase 1 已实施**：`Lib/Mermaid`（jsdom 仅在导入 Mermaid 期间存在）+ `DeepResearch/Figures.ts`（白名单 flowchart / graph / timeline / quadrantChart / mindmap，数值图留给 Phase 2 / 每节 1 张 / 全文 3 张 / 图注带引用 / 代码内无标签 / ≤12 节点 / 标签 ≤24 字 + `mermaid.parse`），写作与修订出稿步校验并纠错一次，审稿人收到每张图的源码与图注，前端 `MermaidFigure` 懒加载渲染、strict 模式、令牌主题。**10-25 回放 a / b**（研究文档 §5.1）：只靠风格规则 0 图；改为大纲阶段规划图（每节可选 `figure`，≤3 张）后 3 规划 / 3 画出 / 语法 3/3 一次通过 / 1 次图注纠错，审稿人删掉 1 张多余图，终稿 2 张，前端渲染实测正常。顺带修了修订删图守卫（带编号标题从未匹配）与装配时图注重编号。待完整 E2E 看出图位置与审稿反馈，再决定 Phase 2 |
| W-14 | 引用广度与密度：每句引用 0.61（Hou 0.99 / Müller 1.01），76 篇对 Hou 250 篇。**10-24 诊断修正**：库大小已不是瓶颈，根因在写作侧。见 `docs/research/2026-10-24-dr-citation-breadth-review.md` §9 | ✅ | A `329176a`+`7c01695` / B `dd6c71c` / C `254c8d1` / 段落形状 `f03b5fd` / 修订路由 `3dc74af` | 五次 BNCT 写作回放 b→f：引用 76 → **94** 篇、每句引用 0.61 → **0.81**、并引位点 15% → **24%**、≥3 篇 1% → 8%、写作者看到的证据块 497 → 711。代价：正文 8,971 → 10,457 字、表格 1 → 6。残留：终稿 1 个分号（修订或摘要重写引入）。E2E-3（10-24 下午）：库 111 篇、引用 77 篇、库内被引 **67%**（E2E-1 为 38%）、并引 22%、分号 0、CRITICAL 0。瓶颈回到研究供给：评估者一轮判充分，见 `2026-10-24-dr-citation-breadth-review.md` §9.1 |
| W-15 | 审稿未抓到的两类问题：跨领域外推未标注（§3 用通用纳米粒 PK 数据库给硼平台设上限）、无源判断（§9"容易被读成疗效失败"）。D3/D4 规则需加"跨领域桥必须在正文标出"与"对文献接受情况的判断须举可核实例子" | ✅ | `f2020f31` | `PromptRules.ts` W-15 跨领域基线标注规则 + `ReviewPrompts.ts` D3 宏观学界断言核查 |
| W-16 | §8 的"四条必要条件"与 §9 的"四项投入方向"并置，审稿报过一次且修订接受，终稿仍重叠。D1 的 outlineLevelConflict 对同构列表未生效 | ✅ | `f2020f31` | `ReviewPrompts.ts` D1 outlineLevelConflict 增加相邻/末节同构列表去重检测 |
| W-17 | 证据强度表：§9 用散文排置信度，专家综述常用"结论—证据层级—缺口"表。可作为 outline 阶段的可选表要求 | ✅ | `f227b1a5`、`f2020f31` | `outlineSectionSchema.table` 全生命周期贯通 + Rule 11 表格规则 + Reviewer D1 审表 + 全局自动重排表题 |
| W-18 | 缓存第 8 轮：researcher 共享上下文前置、并行起跑错开 3 s、评估者报告在前台账在后、同一 agent 内重复证据块只回一行 | ✅ | `9b14b89` | E2E-3 trace：第一轮 researcher 第 1 步未命中 r1-2~7 各 **380**（原 3K–11.8K），冷启动合计 0.52M → 0.12M；评估者命中 94.2%。第二轮冷启动与 `dr_evidence_reuse` 要等有两轮的运行 |
| W-19 | 第二次 BNCT E2E（`dr-test-1792828443053`）在第一轮研究中崩溃：3 个 researcher 的 `ingest_papers` 撞上 SiliconFlow embedding 响应体 60 s 超时（3 次重试均败），`Tools.ts` 把 `embedFailed` 一律抛 `ServiceDownError`，pMap 聚合后整轮终止；库已入 92 篇、7.0M token 作废。修：只有健康追踪记为下线（鉴权失败）才抛 ServiceDown，超时按本次调用的论文失败处理并告诉 agent 可重试；embedding `concurrency` 改为按端点进程级共享的请求限流（原来每次 embedBatch 各开 4 路，8 路并行入库 = 32 并发请求） | ✅ | `03d2295` | 重跑 E2E 验证。**追问「为什么 fail fast 没有 fail fast」**：`stopOnError:false` 让 pMap 等所有 agent 跑完才聚合抛错，catch 里 `throw ServiceDownError` 只是给最终的 AggregateError 添一项，兄弟 agent 没有收到任何中止信号，又跑了 15 分钟；AggregateError 本身没有 message。修：轮级 AbortController，ServiceDownError 立即 abort 全轮并穿透 ctx.signal，pMap 外层把 AggregateError 拆开抛出其中的 ServiceDownError。**E2E-3 验证**：6 次 embedding 失败（含一次连不上），7 个 agent 全部跑完，无 CRASHED |
| P1-1c | 研究轮次内无检查点：一轮 7 个 agent 跑完 4 个崩溃就全部重来。应在每个 researcher 完成时写 `research_in_progress` 检查点（已完成的 statuses + 任务列表），续跑只补未完成的 agent | ✅ | `b0afb81` | 每个 researcher 完成（含失败状态）即写 `research_in_progress` 检查点（上一轮 statuses + 本轮 roundStatuses 按任务索引），续跑只跑缺的任务并按任务顺序合并 |
| P1-1d | 产品内续跑不恢复写作草稿：`resumeDeepResearch` 只传研究/评估检查点，`runWriter(resumeState)` 参数只有开发脚本 `--draft-events` 在用。审稿/修订/摘要阶段任何非重试错误都抛到顶层，10 节正文全部重写。`dr_writing_section` status:done 与 `dr_writing_outline` 事件已在库里，可据此重建 `WriterResumeState` | ✅ | `b0afb81` | 每节写完即写 `writing` 检查点（评估 + 大纲 + 已完成节 + 这些节引用的论文块）；产品续跑把块和冻结记录种回证据注册表，草稿作为 `resumeState` 传给 runWriter，摘要仍重生成。开发脚本忽略 in-progress 检查点，writing 阶段也取评估。未在真实失败运行上测过（同 P1-1） |
| P1-1e | 计划定下、研究员还没跑完一个时取消，页面说「还没有完成的阶段可以继续」，时间线却显示协调者已完成（用户 11-09 在 `q-1794104875464-csou1y` 发现：协调者 1:36 跑完、计划 60 s 后默认继续，研究员启动约 20 s 后取消）。第一个检查点要等第 1 轮第一个研究员跑完才写；续跑时协调者给研究员的交接（`coordinatorHandoff`）也被置空，已有的轮内续跑同样缺它。E2E 中另见：研究员错开起跑的等待（最长 15 s）不理会取消，刚开轮就停要等 12 s，且停后还有一个研究员启动 | ✅ | `f5c0aabe`、`4e27dd39` | 每轮研究员启动时先写一个 `research_in_progress`（`roundStatuses` 为空），与每个研究员跑完后的检查点走同一函数；`research_in_progress` 加必填 `coordinatorHandoff`，续跑时还原（第 2 轮起是 `buildRoundContext` 的结果，此前续跑也丢了它）。库里没有失败 / 取消运行持有旧 in-progress 检查点，必填不影响可续跑的运行。错开等待改为随轮信号结束。11-09 E2E（`q-1794150675637-i85rar`，研究员起跑后取消）：检查点第 1 轮、0 个完成、6 个任务、交接 6,920 字，回放结束事件 `resumable: true`；续跑发 `resumed / research_in_progress`，6 个研究员重跑、协调者未重跑；续跑中再取消 0.1 s 生效（修前 12 s），停后无研究员启动。交接进入研究员提示词只按代码路径核对（trace 不记提示词） |
| W-20 | E2E-3 在修订阶段崩溃：修订 agent 返回的一节漏了 `REVISION_SECTION_END`，`extractValidatedRevisionFromMessages` 抛 `WriterCitationInvariantError`，10 节正文与审稿作废（05-12 Bug 4 的变体：修订回退应按节不应全有或全无）。修：出稿步一次纠错后仍不合规则丢弃本次修订、保留已审稿正文、记 `revision_discarded`，推迟问题循环起新 agent 重试。用开发脚本 `--draft-events` 从崩溃事件续跑成功（9/9 节 + 摘要 + 140 条证据恢复） | ✅ | `1d56ceb` | 续跑两轮修订改到 6 节，终稿 CRITICAL 0 |
| W-21 | 研究员交接被 DeepSeek 原生工具调用标记顶替（用户 11-02 在运行中发现）。`q-1793593218164-y1iiom` 的 agent-r1-3 用满 maxSteps=23（第 3 项入库占 12 步），它自己计划的第 10 项"写最终交接"还开着；交接步不带工具，提示词却说 "All tasks complete"，模型先用 DSML 格式调 `manage_todo(check, 10, {"handoff": "written below"})`，请求里没有工具所以服务端不解析，标记原样作为正文返回（79 token），之后没有交接正文。这 413 字被当作 R3 报告交给评估者与写作者（置信度按长度算成 medium）。同轮其余 6 个研究员都是 todo 完成退出，交接 3.4K–5.9K token。R3 的 todo 输出里有 Blue 2003 加速器造价 150 万美元等成本数据，评估者却写"成本数据完全空白"。**评估者为什么照样通过**（用户追问）：它看出了 R3 是空的（思考里写 "R3 report was empty … only a manage_todo call was pasted"），按设计改为自己查库评 D3。评估按维度查库覆盖，报告只是证据输入（`Evaluator.ts` `formatEvaluatorTask`），库里 D3 有 14 篇就判充分，不触发第二轮。但自己查库替代不了交接：它两次成本检索都没找到库里 Blue 2003 的 "reasonable cost (∼$1.5 M)"（`ctx-4c35a395844c`），而 R3 的 todo 输出直接指向这一段。交接坏了只能靠评估者读文字发现，代码没有标出来，违反第一原则 #12。同形泄漏还有 10-19 `q-1792427676269-ut3cyx`（同样第 10 项、同样 "written below"）、10-24 `dr-test-1792830293629`；`Writer.ts` 的 `stripKnownRevisionTransportResidue` 只在修订步剥掉闭合标记。**用户 11-02 定的原则**：交接写得好不好，代码判断不了，也不去判断（长度会两头误判：正常的 writer-section-2 交接只有 1,405 字）。代码只认确定的信号，把事实交给下游，由评估者判断。**已做**：(1) `Lib/ToolCallMarkup.ts` 识别并剥掉 DSML。库里 10 条含 DSML 的历史事件全部剥净，干净文本原样返回。是否重试看回复是否**停在调用上**（模型在等工具结果，后面的内容缺失），不看是否含调用：#145、#718、#189 是调用后面接着完整正文（最长 39K 字），只剥标记，不重写。停在调用上的回复在 `AgentLoop` 无工具步骤里告诉模型一次，入库的研究笔记也只存剥掉标记后的文字；(2) 两个交接提示不再说 "All tasks complete"，用满步数且有未完成项时先加一句说明；(3) 研究员用满步数或交接为空时，在交接后附"Recorded by code"：写明这一事实，附上该 agent 记录的整个 todo 列表和每项输出；(4) 删掉按长度算的 `ResearchStatus.confidence`。原计划把 Writer 的局部剥离并进来，没有做：它除了剥标记，还要去掉标题前一段有长度上限的开场白，这是修订步的格式约定，通用剥离替代不了。**调研**（用户追问"标记是不是通用的"，`docs/research/2026-11-02-tool-call-markup-leak.md`）：不通用，各模型家族自有格式；本例即 DeepSeek-V3 #1678（官方 API 省略 tools 而历史有调用时泄漏，未修）；DSML 外层名不止三种，已放宽（`6bfc225b`）。实测发现无工具步骤还丢前缀缓存：60K 上下文命中 4.5%，照发工具 99.6%。**用户 11-02 同意照发工具，已实施**（`f694648b`）：交接与 prose 步骤都发 agent 的工具，结构化调用以"未执行"作答再给一次机会；工具步骤里写进正文的调用视为没执行而不是结束；文字步骤提示词不再声称任务完成。实测照发工具：交接 15/15、节正文 6/6 返回正文且无调用，prose 缓存 54% → 98%；真实 `runAgentLoop` 端到端通过，含强制调用分支 | 🟡 | `bc2031a6`、`6bfc225b`、`f694648b` | 零网络回归 120/120，库内 DSML 样本逐条核对，真 API 探针与端到端检查。待下一次完整运行：文字步骤缓存命中、"reply called a tool" 次数、节正文是否齐全、用满步数时的交接 |
| W-22 | 研究员四成步数是一步只勾一项（用户 11-02 要求研究，起因是想放宽步数上限；上限 10-26 起只有 1/37 触及，04-27 放宽到 999 时库翻倍、引用不变、成本 ×3，见 `2026-10-24-dr-citation-breadth-review.md`）。探针：提示词改为勾选与下一个调用放在同一次回复，单勾 −58%、输入 token −28%、工作量与完成项不变，LLM 耗时 −12%，未过事先定的 15%；写进工具描述（C）、改成勾选后即时反馈（D）都没提高照做率，停在约 2/3；研究员的 todo 输出在正常路径上没有下游读者，结构性改法收益小、要完整 DR 评估，不建议现在做。**用户 11-02 采用 B，并行指南一句对所有角色生效**。见 `docs/research/2026-11-02-researcher-bookkeeping-steps.md` | 🟡 | `fb7f3641` | 探针 A/B/C/D 共 32 个研究员；待下一次完整运行看各角色单勾占比与输出完整性 |
| W-23 | `batch_execute` 的格式错误整批作废（用户 11-02 要求先查）。W-22 后第一次完整运行（`q-1793627165580-hxql2q`）98 批里 12 批格式错（12%，研究员 8/53），此前各次 1–4%。入参取自 `dr_events`：10 次漏写 `tool`（后几项只写 `arguments`，默认同上一项）、2 次 `arguments` 写成数组；13 次失败全在只调 batch 的步骤里，与勾选合并无关（同一步带 `manage_todo` 的 13 批 0 次失败，批内嵌套 `manage_todo` 改前改后都是 1 次），与批大小、上下文长度无关，升高的原因没查出。代价约 90 s LLM，`agent-r1-5` 连错三次。**改法**：格式只在批的层面校验列表，每个调用单独校验，坏的只返回该项的错误、其余照常执行；工具描述写明每项都要 `tool` 与 `arguments`，并改掉与 W-22 相矛盾的 "call manage_todo separately"。不按上一项推断缺失的 `tool`（猜错会静默跑错工具）。 | 🟡 | 见提交 | 真实 `executeTool` 探针：缺 `tool`、`arguments` 为数组、嵌套 `manage_todo` 各自返回错误；待下一次完整运行看格式错比例与连续失败 |

## 复盘 §6 改进方向

| # | 条目 | 状态 | 提交 | 验证 |
|---|---|---|---|---|
| P0-1 | 07-27 Phase 4：结构化审稿 issue + 修订 disposition；最终摘要只接收摘要自身的问题（不含审稿人措辞）；按用户要求代码不强制 disposition 完整性 | ✅ | `d02ee98`、`c4bf372`、`d0411d9` | 回放 C：17 个 issue，R6 经核对原文被驳回、未被迫改写；四节预算推迟的已接受 issue 由第二轮修订处理 |
| P0-2 | DailyMed 原研标签；标出标签持有人与申请人不一致（再包装版） | ✅ | `678aefe` | 实测：semaglutide 补 Novo Ozempic v20 / Wegovy v19、标出 4 份再包装；tirzepatide 不补；metformin 标出 18 份再包装、补 3 份、6.5 s |
| P0-3 | 同一来源内数值不一致时先查行、列、条件绑定（核心证据规则 + Reviewer 抽查各一句） | ✅ | `549d288` | 回放 A、C：§2 使用 Table 3 的 semaglutide 行（比值 940） |
| P1-1 | 产品内阶段级断点续跑：`dr_checkpoint`（仅入库）+ `POST /api/queries/:id/resume` + 失败页"从上次完成的阶段继续" | 🟡 | `58b5a86` | 零网络：检查点 JSON 往返、领域记录与台账恢复。未用真实失败的运行验证 |
| P1-1b | 开发用 `scripts/resume-dr.ts` 优先读取 `dr_checkpoint`：恢复 Evaluator 自由文本评估、关键论文、已核实结论与冲突、未解决缺口、冻结领域记录与来源台账；旧运行仍从事件重建。用户 10-24 指出"应该恢复到 free-text summary" | ✅ | `f9386c0` | BNCT 写作回放：读到 11,680 字评估、7 条领域记录 |
| P1-2 | 论文检索 provider（PubMed、OpenAlex、Crossref、S2、CORE 等）进来源活动台账 | ✅ | `0a3b6eb` | BNCT E2E：可用性一章写出各库检索次数与多次空结果 |
| P2-a | 篇幅：用户字数目标折算为章节预算；中文按字数给预算 | ✅ | `d365316` | 回放 A–C 正文 9,096–10,065 字，均在 6,000–10,000 目标内 |
| P2-b | 入库长尾（单次 `ingest_papers` 441 s）：先 `--trace` 定位 | ⏸ | | BNCT E2E 中研究员最长 518 s（含入库），未再出现 441 s 单次入库；继续观察 |
| P2-c | OpenAlex 429 / reranker 超时 | 🟡 | `f62db43` | BNCT E2E：OpenAlex 966 次失败，根因是无 key 共享每 IP 日预算耗尽（retryAfter 约 22 小时）。已加 API key 设置与长等待暂停；用户 10-26 已在设置填入 key，待下次完整运行确认 429 消失。另见 arXiv 429（534）、CORE 500（345）、S2 internal 405（174）、一次 reranker 返回分数缺 1 |
| P2-d | 台账：被 provider 在请求前拒绝的调用（PMDA 关键词检索需产品 URL）不计为失败 | ✅ | `c0a28cb` | BNCT 可用性一章曾写"PMDA 检索失败" |
| P2-e | S2 internal 405：浏览器版本自动更新、错误不伪装为空结果；OpenAlex 暂停不进入长重试 | ✅ | `651cc5d`（合并 `6207cf0`）；OpenAlex `dfb9daf` | 15/15 真实 internal 请求 200；独立 MCP 搜索、全文入库和阅读通过；最终搜索 9.33 s / 10 篇。已修单 provider 10 s 提前截止，网络超时记录保留。10-24 合并主分支；10-26 BNCT 完整运行中 S2 内部 API 检索正常。见 [复验报告](../research/2026-10-24-s2-internal-405-and-profile-refresh.md) |

## 复盘 §3 问题的对应关系

| 问题 | 处理 |
|---|---|
| 3.1 摘要与正文矛盾 | 台账（`b77677c`）缓解；P0-1 根治 |
| 3.2 声称查过 Drugs@FDA | 已修（`b77677c`） |
| 3.3 PubChem 读取失败 | 已修（`0697831`） |
| 3.4 标签覆盖说法矛盾 | P0-1 |
| 3.5 化合物表格行错配 | P0-3 |
| 3.6 Wegovy 再包装旧标签 | P0-2 |
| 3.7 推断超出证据 | Reviewer D3 规则（W-4 已改通用表述）；P0-1 让这类 issue 进入修订核对 |
| 3.8 覆盖面遗漏 | 内容观察，需领域判断，不做代码修改 |
| 3.9 运行稳定性 | `00810fa`、`2eba8cc` 已修一半；P1-1 补齐 |
