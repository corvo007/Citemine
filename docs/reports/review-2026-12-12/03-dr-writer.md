# DR 写作、审稿与评估（代码逻辑）审查报告

范围：`src/Services/Query/DeepResearch/` 下 Writer.ts、WriterReview.ts、WriterSections.ts、WriterSubsections.ts、WriterSectionShared.ts、WriterOutline.ts、WriterAbstract.ts、WriterBoxes.ts、WriterHardChecks.ts、WriterMaterials.ts、Evaluator.ts、ReviewIssues.ts、VerificationLedger.ts、SectionInventory.ts。为追踪调用链，也读了 AgentLoop.ts、AgentLoopSupport.ts、`Lib/Report/{SectionProse,RevisionPatch,CitationMapping,CitationRepair,CjkTypography,EmbeddedBlocks}.ts`、`Lib/Models/TruncatedReply.ts`、`RunEvidenceRepository.ts`。基线：main HEAD 76380914，只读审查，未修改仓库文件。

## 摘要

| 严重度 | 条数 |
|---|---|
| P0 | 0 |
| P1 | 2 |
| P2 | 9 |
| P3 | 6 |

整体评价：取消信号、并发子节的错峰与失败隔离、`ServiceDownError` 快速停机、引用短标签映射（`remapShortCitationsStrict`）这些主干写得扎实，没有发现会错配引用的路径。问题集中在三处。其一，12-07 引入的"续写被截断回复"没有接到下游提取函数，续写出的内容会被丢掉或只剩尾段（DR3-01）。其二，代码层二值检查用字符串匹配，误报会升级为整次运行失败（DR3-02、DR3-03、DR3-04）。其三，管线重构留下了多处半成品和并行副本（DR3-09、DR3-11、DR3-15）。

DR3-01、DR3-02、DR3-03 已用只读脚本在本仓库代码上复现（脚本已删除）。

## 发现

### [DR3-01] P1 · Bug · 续写截断回复后，下游仍从原始消息历史取正文，续写结果被丢弃或只剩尾段

- 位置：`AgentLoopSupport.ts:211-233`（`finishTruncatedProse`）、`AgentLoop.ts:266-275, 203`、`WriterSectionShared.ts:173-209`（`extractMatchedUnitFromMessages`）、`WriterSections.ts:165-179, 288-301`、`WriterSubsections.ts:281-295`、`RevisionPatch.ts:209-230`、`WriterReview.ts:938-947`。
- 证据：
  ```ts
  // AgentLoopSupport.ts:224-230：拼接后的整段文本只存在于返回值里，没有写回 messages
  const text = joinContinuation(resume, next.text);
  ...
  reply = { ...next, text };
  // WriterSectionShared.ts:183-186：下游从 messages 里自后向前取第一条通过校验的 assistant 文本
  for (let i = messages.length - 1; i > firstEvidenceIdx; i--) {
    const msg = messages[i];
    if (msg?.role !== "assistant" || typeof msg.content !== "string" || msg.toolCalls != null) continue;
  ```
- 触发路径：当回复以 `stopReason === "length"` 结束，`runOptionalPreSummaryStep` 调 `finishTruncatedProse`。`runTextStep` 会把"续写提示"和"续写片段"作为新的 user/assistant 消息追加（msg1 为被截断的前半，msg2 为只含后半的片段）。拼接结果只用于 `preSummaryValidator` 校验并返回，从未写入 `messages`。然后写作和修订函数扫描 `result.messages`。12-07 回放中曾有 17,429 字符的章节撞上 8,192 token 的网关上限，这条路径可达。
- 复现（用本仓库的校验函数构造 msg1 被截断、msg2 为续写片段）：
  - 写作节：续写片段 551 字符，`validateWriterSectionProse` 接受（缺 H2 时自动补 `## title`），`hasFirstPart=false`。该节被存为只有后半段的正文，前半段静默丢失。子节和章引言有同样的补标题逻辑，阈值分别是 200 和 80 字符。
  - 片段不足阈值时，msg1（被截断）不通过完整性校验，抛 `WriterCitationInvariantError` 并整章重写（`retryable`）。重写大概率再次被截断。
  - 修订：片段没有 H2，`validateSingleRevisedSection` 拒绝；msg1 也被拒绝，于是 `discardSection`。续写永远不会生效，修订被丢弃。
- 后果：长章节的正文被静默截成尾段（数据损坏，且不报错），或整章重写后失败；修订在长章节上永远落不了地。违反 #74（多步契约未走完）。5819a36a 提交自述的"长章节可完成"没有兑现。
- 建议：让 `finishTruncatedProse` 的调用方把拼接结果作为最后一条 assistant 消息保存。最小做法是 `runOptionalPreSummaryStep` 拼接成功后，用拼接文本替换 messages 中的 msg1，并删除续写用的 user/assistant 对。这违反 #50 的前缀不可变原则，所以更好的做法是让 `AgentLoopResult` 直接返回已校验的 `proseResponse`，下游优先读它，退化为扫描 messages 时只读它。
- 置信度：高。校验函数的行为已实测，消息布局已逐行核对。

### [DR3-02] P1 · Bug · `pairStraightQuotes` 对整段 Markdown 生效，改写 Mermaid 代码块里的直引号，中文报告的图表解析失败

- 位置：`Writer.ts:89, 264, 286, 400, 409, 501-503`（`typeset`）、`Lib/Report/CjkTypography.ts`。
- 证据：
  ```ts
  // CjkTypography.ts：逐行处理，除"表格行"和"含 ]( 的行"外，引号成对即替换
  if (line.trimStart().startsWith("|") || line.includes("](")) return line;
  return line.replace(/"/gu, () => ...“ / ”...)
  ```
  实测输入 ` A["外排(含重合成)"] --> B["再合成"]` 变为 `A[“外排(含重合成)”] --> B[“再合成”]`，`validateMermaidSyntax` 报 `Parse error on line 2`。
- 触发路径：问题含 CJK 字符时，`typeset` 在第 264 行（正文）、286 行（盒子）、400 行（修订后）、501/503 行（摘要、可用性章）调用。流程图节点标签带括号或标点时必须写成 `A["..."]`，这是 Mermaid 的标准写法。`settleEmbeddedBlocks` 的语法检查在各节写作时执行，早于 `typeset`，所以不会发现排版后的破坏。前端（`Features/Export/Figures.ts`、`Render.ts`）渲染时该图失败。行内代码里的直引号同样被改写。
- 复现限制：改写后的解析失败已实测。改写前版本的对照因 tsx 环境缺 DOM（`DOMPurify.addHook is not a function`）没能得到有效结果，所以"原始写法解析成功"依据的是 Mermaid 语法常识，没有当场验证。
- 后果：每个带引号标签的中文报告图表在交付后无法渲染，而写作期的校验显示通过。违反原则 12（代码二值约束应真正兜住）：排版层破坏了前一层刚校验过的不变量。
- 建议：让 `pairStraightQuotes` 跳过围栏代码块和行内代码。`CitationMapping.splitCompressedShortTags` 已有按 `MERMAID_BLOCK` 切段的写法，可以复用。
- 置信度：中高。

### [DR3-03] P2 · Bug · 括号式章节名伪引用检查对 `[177Lu]` 等化学标记误报，且属致命标志，会让整次运行在末尾失败

- 位置：`WriterHardChecks.ts:36-58`；致命标志判定 `Writer.ts:391-398, 403-421`；修订期校验 `WriterReview.ts:923-929`。
- 证据：
  ```ts
  const normalizedLabel = normalizedSectionTitle(rawLabel);
  if (normalizedLabel.length < 5) continue;
  const pointsAtSection = normalizedTitles.some(
    (title) => title === normalizedLabel || title.startsWith(`${normalizedLabel}:`) || title.includes(normalizedLabel));
  ```
  实测：章节标题为"177Lu-PSMA-617 radioligand therapy"，正文含 `[177Lu]Lu-PSMA-617`，输出 `["...: [177Lu]"]`，`stopFlags` 为 `section_cross_reference_labels: 1 label(s)`。章节标题"HbA1c control"与正文 `[HbA1c]` 同样命中。
- 触发路径：`title.includes(label)` 是子串匹配，标签长度只要求不小于 5。放射性核素标记（`[177Lu]`、`[225Ac]`）、`[PD-L1]` 等只要恰好出现在某节标题里就会命中。命中后的链路是：硬检查报 `section_cross_reference_labels`，触发修订（只修订该节）；修订期校验同样用这个函数，会拒绝保留了该写法的修订稿，修订被丢弃，原文保留；末尾 `extractFatalFinalFlags` 把它当致命标志，修复一轮后仍命中就抛 `Writer could not resolve evidence invariants`。整次研究（约 50 分钟，约 $1）在最后阶段失败。
- 后果：药学领域的核素药物报告可能不可控地失败。
- 建议：匹配规则收窄为"整个括号内文本等于某章标题（归一化后）"，或"以标题开头且长度占比高"，去掉 `includes`。同时要求括号后不紧跟字母数字（`[177Lu]Lu-` 紧跟字母，应排除，真正的伪引用后面是标点或空白）。
- 置信度：机制高（已实测）；触发频率中（需标题恰好含标签）。

### [DR3-04] P2 · Bug/并行副本 · "内部候选 ID 泄漏"正则过宽，误判普通词，且有四份拷贝

- 位置：`WriterHardChecks.ts:179`、`WriterReview.ts:345`、`WriterAbstract.ts:141`、`Lib/Report/SectionProse.ts:278-279`。
- 证据：
  ```ts
  /(?:^|[^\w-])(?:online|work|cand)-[A-Za-z0-9_-]+/gu   // 实测命中 " work-up"、" work-related"
  ```
- 触发路径：真实内部 ID 只有 `online-<ts>-<n>-<rand>`（`AcquisitionPipeline.ts:251`）和 `cand-<hex>` / `cand-<n>`（`CandidateStore.ts:14`、`CandidateCache.ts:45`）。全库搜索没有任何代码生成 `work-` 开头的 ID，`work` 分支只会误报，英文正文里的 "diagnostic work-up"、"work-related"、"online-only" 都会命中。
  - 命中硬检查后，`internal_ids_leaked` 不是致命标志，但其 issue 会触发一轮修订，只因为 "work-up" 就让修订代理去改写章节。
  - `generateAvailabilitySection` 遇到这类词会拒绝输出，三次后降级成直接列记录。
  - `stripInternalCandidateIds` 会把备注里的 "work-up" 删除（实测替换为空串）。
- 后果：英文报告中 "work-up" 等词触发无谓修订和可用性章降级。同一个正则写了四遍（原则 2、5），已经不一致（HardChecks 带 `(?:^|[^\w-])` 前缀，SectionProse 版本用 `\b`）。
- 建议：在 `Lib/Report/` 写一个按真实 ID 格式定义的共用函数（`online-\d{10,}-…`、`cand-[0-9a-f]{8}|cand-\d+`），去掉 `work`，四处改为调用它。
- 置信度：高。

### [DR3-05] P2 · Bug · 审稿人漏交某些维度时，记录为"已审"并写入检查点，续跑也不会补审

- 位置：`ReviewIssues.ts:24-39`（`collectReviewIssues`）、`WriterReview.ts:220-230`、`Writer.ts:308-330`。
- 证据：
  ```ts
  const scores = { D1: 1, D2: 1, D3: 1, D4: 1, D5: 1 };  // 缺失维度保持 1 分且无 issue
  if (item?.status !== "done" || item.output == null) { missingDimensions.push(dimension); continue; }
  ```
  `runReviewer` 只对 `missingDimensions` 打一条 warn，返回的 `WriterReviewFeedback` 不含该信息；`Writer.ts:324-325` 随即 `progress.reviewFeedback = reviewFeedback; saveCheckpoint()`。
- 触发路径：审稿人在 `maxReviewerSteps`（默认 25）内未交完 D1-D5（工具调用多、`skip`、步数耗尽），后果是该维度零 issue，修订跳过它。`Writer.ts:308` 只在 `reviewFeedback == null` 时才审稿，续跑时这份缺项的审稿结果被永久采用。事件 `dr_review_feedback` 把缺失维度的 1 分当真实评分展示给用户。违反 #74：空产出与"没什么可说"无法区分。
- 建议：让 `WriterReviewFeedback`（`Types/DrCheckpoints.ts`）带 `missingDimensions`；缺失时对缺失维度补一次受限步数的审稿，或至少不把这份结果当"已完成的审稿"存检查点，也不对用户展示伪造分数。
- 置信度：高。

### [DR3-06] P2 · 性能/#72 · 修订阶段并行工人无错峰，共享长前缀全部冷启动

- 位置：`WriterReview.ts:786-993`（`reviseOneSection`）、`995-997`（`pMap`，并发 `maxParallelAgents` 默认 8）。
- 证据：每个工人的 `userMessage` 以"Shared Revision Context (read-only across chapters)"开头，依次是研究问题、结构图、未解决限制、`Frozen Evidence Unit Map`，之后才是各章私有内容。设计上明确要共享前缀（`WriterReview.ts:833-846`），但 `pMap` 同时启动全部工人，没有 `delay`。对照 `WriterSubsections.ts:52-54, 87-91` 的缓存预热错峰（`SUBSECTION_CACHE_WARM_MS`）。
- 触发路径：证据单元映射随 registry 增长，条目为全部论文单元，前缀可达数万字符。N 个工人同时发出冷请求，服务端前缀缓存不命中，每个工人整段计费。#72 要求共享前缀的并行代理须错峰启动。
- 建议：复用子节的错峰机制：第一个工人先行，其余错开 `SUBSECTION_CACHE_WARM_MS` 后再启动。可以把那段逻辑提成共用小函数。
- 置信度：高（缺少错峰）；节省幅度取决于服务端缓存实现，中。

### [DR3-07] P2 · 规范 · 代码生成的发现被转成英文字符串，再用正则反解析回章节（原则 12）

- 位置：`WriterHardChecks.ts:61-197`（产出 `issues: string[]`、`stopFlags: string[]`）；`WriterReview.ts:299-365`（`buildCodeOnlySectionTasks`）；`Writer.ts:391-398`（按 `startsWith` 判定致命）。
- 证据：
  ```ts
  /^Section\s+"([^"]+)"/u.exec(issue)         // 从文字里反解析章节标题
  /^Hallucinated citations:/iu.test(issue)
  issue.indexOf("requires one:") ... .split(" | ")
  flag.startsWith("hallucinated_citations:")
  ```
- 问题：硬检查原本就掌握结构化信息（哪一节、哪一类、哪些标签），却压成英文句子；`buildCodeOnlySectionTasks` 再靠措辞匹配还原，措辞一改就整体失效（`scripts/test-dr-report-architecture.ts` 的字面量用例本身固定了这些措辞）。匹配不到的发现会落到最后一节（第 6 步兜底），属于错误归属。章节标题含 `"` 时，第 1 步的正则会截断，只靠第 5 步按标题子串兜底。
- 建议：`runHardChecks` 返回 `{ kind, sectionIndexes, text }[]` 与枚举型致命标志；`buildCodeOnlySectionTasks` 直接读 `sectionIndexes`，文字只用于提示词。
- 置信度：模式高；实际错归属的概率中低。

### [DR3-08] P2 · 性能 · 每次保存检查点都重新序列化并 upsert 整个证据 registry

- 位置：`Writer.ts:147-158`（`saveCheckpoint`）、`RunEvidenceRepository.ts:85-99`（`saveDrCheckpoint` 内 `storeRunEvidence(queryId, checkpoint.paperEvidence...)`）、`Writer.ts:535-540`。
- 证据：`paperEvidence` 取 `evidenceRegistry` 里全部 `paper_chunk`；`storeRunEvidence` 对每条做 `JSON.stringify(withoutRawRecord(item))` 并 `onConflictDoUpdate` 重写。写作阶段每节完成、框、审稿、修订、摘要各存一次，约 10 次加章节数。
- 影响：registry 累积所有研究员、写作者、审稿人检索返回的片段（写作检索每次至少 10 个片段），可达数千条。`better-sqlite3` 事务同步执行，会在其他子节并发流式输出时阻塞事件循环；数据没有变化也整表重写。registry 的具体规模没有实测，所以置信度取中。
- 建议：保存一个"已落库 id 集合"，只对新增 id 调 `storeRunEvidence`。
- 置信度：中。

### [DR3-09] P2 · 规范 · WriterReview.ts 1127 行，超 600 行上限；多个纯函数住在 Service 文件

- 位置：`WriterReview.ts`（1127 行）。纯函数包括 `buildSectionIndexLookup`、`mergeResolvedTasks`、`buildCodeOnlySectionTasks`（已 `export` 并被测试直接引用）、`resolveAndMergePlannerTasks`、`tryExtractPlanJsonFromText`、`synthesizeFallbackPlan`、`cloneShortTagRegistry`、`formatCoordinatorReferencedEvidence`。另有 `ReviewIssues.ts`（`formatAntithesisCounts`、`formatUncitedEvidence`、`formatReviewIssues` 等）、`WriterHardChecks.ts`、`WriterMaterials.ts` 的 `formatOutlineMap` 与 `buildPositionalTaskInstructions`、`WriterSectionShared.ts` 的 `computeEvidenceCoverage` / `extractMatchedUnitFromMessages` / `formatLengthGuide` 同属无 I/O 无状态的纯函数。
- 违反：CLAUDE.md「文件与结构」：单文件不超 600 行；纯函数属于 `Lib/`，不住在编排层 Service 文件中（原则 4、10）。`Writer.ts` 为 567 行，已接近上限。
- 建议：先把 WriterReview.ts 的上述纯函数连同 `ReviewIssues.ts` 的格式化函数移入 `Lib/Report/`（如 `RevisionTasks.ts`），剩下的 `runReviewer`、`planRevision`、`reviseSectionsParallel`、`runTargetedRevision` 约 500 行。
- 置信度：高。

### [DR3-10] P2 · 规范/#38 · 从自由文本恢复修订计划：正则切 JSON、`as` 窄化、吞错的 catch

- 位置：`WriterReview.ts:405-422`（`tryExtractPlanJsonFromText`）、`689-697`。
- 证据：
  ```ts
  const parsed = JSON.parse(candidate) as unknown;
  ... return readRevisionPlan(parsed as Record<string, unknown>);
  } catch { /* Ignore unparseable candidate. */ }
  ...
  } catch { /* Fall through to deterministic fallback below. */ }   // 689-697 行附近
  ```
- 问题：
  - `text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)` 和围栏正则是从自然语言里切 JSON，没有走 jsonrepair → lenient schema 流程（#40）。
  - `as Record<string, unknown>` 是被列入禁止模式的窄化绕过。
  - 两处 catch 无日志。第二处吞掉的是 `resolveAndMergePlannerTasks` 抛的"Unknown sectionTitle..."，后面的降级 warn 只写了 `result.reason`，真正原因（规划师写错章节名）完全丢失。违反"降级必须 warn 记录原因"。
- 建议：用 `Lib/Models/LlmToolArgs.ts` 已有的 `parseLlmArgs` 加 jsonrepair，去掉 `as`；两处 catch 记录 `err.message` 的 warn。
- 置信度：高。

### [DR3-11] P2 · 规范/原则 3、5 · 并行副本与重构后留下的重复路径

- 位置与证据：
  1. `ReviewIssues.ts:130-142` 的 `deferredIssues` 与 `WriterReview.ts:1098-1124` 的"unappliedIssueIds"逻辑几乎逐行相同（accepted 且 requiresEdit、目标章节是否在 `changedTitles` 里）。`deferredIssues` 在 `src` 内已无调用，只有 `scripts/test-dr-report-architecture.ts` 在引用，属于旧多轮设计（673146a6 拆除）的残留。`readDispositions`（`ReviewIssues.ts:98`）同样只被脚本引用。
  2. 从 LLM 文本里切 JSON 的围栏提取写了三份：`WriterBoxes.ts:36-43`、`WriterOutline.ts:37-47`、`WriterReview.ts:405-422`（另有 `Redecompose.ts:127`）。
  3. 三个章节写作函数（`writeSingleSection`、`writeChapterLead`、`writeSubsectionWithAgentLoop`）重复了同一段：`size === 0` 抛错、`firstEvidenceIdx` 查找（含 `m.name as (typeof WRITER_EVIDENCE_TOOLS)[number]`）、`extractMatchedUnitFromMessages`、`emit dr_agent_done`、`remapShortCitationsStrict`、`settleEmbeddedBlocks`。DR3-01 的修复要改三处，说明这是需要合并的重复。
- 建议：保留一份实现（unapplied 逻辑放进 `Lib/Report`，被 `runTargetedRevision` 调用），删除另一份；JSON 围栏提取放一个共用函数；写作后处理抽成一个函数。
- 置信度：高。

### [DR3-12] P3 · Bug · `groupVerificationWork` 把输入声明的 `affectedClaims` 数组原样别名，之后原地 push，污染调用方对象

- 位置：`VerificationLedger.ts:85, 98, 111, 132`。
- 证据：
  ```ts
  affectedClaims: claim.affectedClaims ?? [],      // 85：同一数组引用
  group.affectedClaims.push(...);                  // 98 / 111：原地修改
  affectedClaims: work.affectedClaims.length > 0 ? work.affectedClaims : undefined,   // 132：再次别名
  ```
- 触发路径：同一目标的两个声明合并时，第一个声明的 `affectedClaims` 数组被修改。`updateUnresolvedClaimLedger` 的输入 `evaluation.unverifiedClaims` 同时被写入检查点和事件，这些数据会带着合并后的内容。函数注释写明"原始声明数组保持不变，用于 Writer 交接和审计"，与实现相反。违反 #58（透传层应当用 spread 传值）。
- 建议：`affectedClaims: [...(claim.affectedClaims ?? [])]`，`verificationWorkToClaim` 同样拷贝。
- 置信度：别名高；实际影响低。

### [DR3-13] P3 · Bug · 摘要与可用性章用 `Promise.all`，一方失败时另一方继续消耗且成功的一方不落检查点

- 位置：`Writer.ts:471-515`。
- 问题：摘要调用抛 `WriterCitationInvariantError`（三次重试用尽）时，`Promise.all` 立即拒绝，可用性章的 LLM 调用仍在后台跑，成本照付，结果被丢弃。`progress.finalAbstract` / `progress.availability` 都在两者都完成后才赋值，所以其中一个成功也不会进入检查点，续跑时重新生成。
- 建议：改用 `Promise.allSettled`，先写入已成功的一项，再重抛失败（同时重抛 `AbortError`，对应原则 8）。
- 置信度：中。

### [DR3-14] P3 · #73 · 写作辅助调用走 `chatComplete`，不看终止原因；`jsonrepair` 会把被截断的大纲补成合法 JSON

- 位置：`WriterOutline.ts:195-200`（降级路径）、`WriterBoxes.ts:129`、`WriterAbstract.ts:53, 130`；`Providers/LLM/index.ts:112-129`（`chatComplete` 不暴露 `onFinish`）。
- 证据：`generateOutline` 先走 `runAgentLoop`（该路径有续写保护），失败后用 `chatComplete` 做一次降级；`validateOutlineText` 先做 `jsonrepair`，会自动补全未闭合的括号。输出在 `max_tokens` 处被截断时，补全后的 JSON 若仍满足 `writerOutlineSchema`（至少 3 节）就会通过，大纲静默缺少后续章节。#73 要求任何"流结束即成功"的消费端检查终止原因。
- 影响：仅降级路径，且需要同时出现截断；摘要和框有字数和结尾标点校验兜底。
- 建议：`chatComplete` 暴露 `stopReason`（或接受 `onFinish`），写作辅助调用在 `length` 时按失败处理。
- 置信度：低（需要真实截断才能触发）。

### [DR3-15] P3 · 规范/原则 3 · 修订重构后的残留代码

- 位置：
  - `Writer.ts:363, 414-420`：`progress.revisionState` 在 673146a6 之后不会再被赋值，只剩清除；第 414-416 行注释所说的"later passes / 续跑会还原 pass 状态"针对已拆除的多轮修订，当前无意义。`Types/DrCheckpoints.ts:94-100, 110` 的 `revisionState`、`abstract`、`draftAvailability` 同样不再有写入点（`Orchestrator.ts:161` 仍读 `draftAvailability`）。
  - `Writer.ts:374-385`："Round 2" 复检只写日志，结果被丢弃，随后第 401 行又整体重算一次。
  - `WriterHardChecks.ts:91-99, 17, 195`：`zero_citation_paragraphs` 只进 `stopFlags`，不在致命列表里；`zeroCitationParagraphRate` 无任何读取。栅格化的图（` ```mermaid ` 无空行，超 100 字符、无引用）也被算成零引用段落，比例被抬高。
- 建议：删除上述死代码；若需保留历史检查点兼容，在 `Types/` 里注明并设期限，否则一并删除。
- 置信度：高。

### [DR3-16] P3 · #41/#43/#20 · 证据与目录的截断和范围

- 位置：
  - `WriterReview.ts:517-537`：规划师点名要引用的证据，每条截到 1200 字符，FDA 标签按 `join(" | ")` 后整体 `slice(0, 1200)`，后面的章节（警告、禁忌）对工人不可见，而工人仍可能为这些内容打 `[E#]`。
  - `WriterOutline.ts:65, 87`：大纲目录取运行库按引用数降序的前 150 篇，锚点合法性按前 1000 篇判定，而章节检索的范围是 `searchScope: "all"`（`Orchestrator.ts:458`）。运行库外、引用少的新论文在大纲阶段看不到，只能靠 registry 里已被检索到的 ID 通过校验。
  - `WriterOutline.ts:197`：纠错提示把上一版大纲 `slice(0, 4000)`，JSON 被截断后再让模型"改正"。
- 建议：证据摘录按章节边界（#60）切分，不做字符硬截；目录范围与检索范围保持一致，或在文档里记明这是有意收窄。
- 置信度：低到中。

### [DR3-17] P3 · 规范 · 类型窄化与空 catch

- 位置：`Writer.ts:235`（`(err as { retryable: boolean }).retryable`，应当用 `err instanceof WriterCitationInvariantError`）；`WriterSections.ts:337`（`outline.sections as readonly PersistedOutlineSection[]`）；`WriterSections.ts:166, 289`、`WriterSubsections.ts:282`（`m.name as (typeof WRITER_EVIDENCE_TOOLS)[number]`，用于 `includes`，应改为 `(WRITER_EVIDENCE_TOOLS as readonly string[]).includes(m.name)` 或直接用 `Set<string>`）；WriterReview.ts 的空 catch 见 DR3-10。
- 置信度：高；影响低。

## 已检查未发现问题的方面

- 取消信号：`writeSubsections` 的 `chapterAbort` 与 `signal` 组合、`ServiceDownError` 快速停机、重试等待传入 `signal`、`reviseSectionsParallel` 的 `batchAbort` 都正确。`signal.aborted` 时一律重抛，没有发现吞掉 `AbortError` 的路径。写作与审稿路径上的 `chatComplete` 均传了 `signal`。
- 并发配额：子节波次的名额按位置而不是到达顺序分配，没有先 `await` 再计数的问题。`prefetchOutlineInventories` 的失败被封装成 `Result`，不会产生未处理的拒绝。
- 引用可溯源：`remapShortCitationsStrict` 拒绝数字引用、直接写出的规范 ID、占位符和非原子标签语法，并校验映射结果均在共享 registry 内；`cloneShortTagRegistry` 让修订工人各自持有独立编号，工人之间不会串号；`convertCanonicalCitationsToRevisionTags` 对 registry 外的 ID 生成 `[INVALID_CITATION:…]`，会被严格映射拦下，没有发现引用错配。
- 多步契约：`extractMatchedUnitFromMessages` 的"首个证据工具结果之后"约束、`size === 0` 检查、可重试错误只重试一次的逻辑一致（DR3-01 的问题出在上游消息布局，不在这些检查本身）。
- Evaluator：稳定维度由代码持有，LLM 只能勾选或跳过；未完成时降级为 `sufficient: false` 并 warn；阻塞性声明与覆盖度合并规则清楚，没有发现边界错误。
- SectionInventory：批量预热嵌入向量一次完成，并发为 6，失败封装成 `Result`，签名透传 `signal`。
- 事务内网络 I/O：范围内文件没有此类路径；`storeRunEvidence` 的事务内只有同步写入。
