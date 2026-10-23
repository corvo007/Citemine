# CiteMine 代码全面审计报告

> **生成方式**:43 个 Opus agent 的多阶段 workflow(15 子系统深审 + 6 横切扫描,每条发现经独立对抗式验证过滤幻觉)。消耗 ~3.8M tokens / 715 次工具调用 / 55 分钟。原始 166 条确认发现见附录 A,去重归并记录见附录 B,机读 JSON 见同目录 `*-findings.json`。
>
> **配套性能审计**:本次审计**性能不是一等维度**(仅 1 条显式 `performance` + 若干 perf-adjacent,挂在原分类下)。专项静态性能审计另见 **`docs/research/2026-05-29-performance-audit.md`**(34 条:2 P1 / 8 P2 / 24 P3;诚实区分 17 条 static-certain vs 17 条需 `--trace` 实测;已交叉对照本报告的 perf-adjacent 发现)。


## 审计范围与方法

本次审计覆盖 CiteMine（TypeScript / Hono + Drizzle + better-sqlite3 + LanceDB，Node.js tsx 运行时）的全部子系统，包括：入口层（CLI/MCP/DaemonClient）、Lib 核心与 Pipeline、Providers（Search/FullText/Download/PdfSource/Metadata/OCR/LLM/Embedding/Reranker）、Services（Ingestion/Query/DeepResearch/Online/Library/Settings/Zotero）、Routes/DB/Types、前端，以及若干跨子系统横扫（type-safety / abort-signal / db-conventions / architecture-deps / llm-agent-loop / error-handling）。

每条发现均经过对抗式复核：在引用的 `file:line` 处重新逐行阅读代码，追踪调用者与交叉引用，并对运行时行为（Node URL 解析、impit 重定向默认、pino 序列化、CrossRef select 行为、commit `5095391` 等）做实证验证。所有发现都标注了具体失败场景与关联的 CLAUDE.md 第一原则 / 架构教训编号。

本报告对 166 条经验证存活的发现做了去重合并（同 `file:line` + 同根因），保留最丰富的证据与更高的严重度，按严重度排序、同级按子系统分组，并在末尾归纳系统性模式与不确定项。

## 执行摘要

**严重度统计：** 验证后保留 166 条 confirmed 发现,去重归并(同 `file:line` + 同根因)为 **127 条独立问题**(正文编号 P1-1…P3-65;全部 166 条原始发现见附录 A,归并关系见附录 B)。

| 严重度 | 数量(去重后) | 说明 |
|--------|------|------|
| **P0** | 0 | 无数据丢失/崩溃/安全远程利用/正常路径静默错误 |
| **P1** | 20 | 真实路径错误行为或带实际影响的明确规则违反 |
| **P2** | 42 | 较窄路径错误 / 潜在风险 / 带实际成本的约定违反 |
| **P3** | 65 | 潜在风险无当前影响 / 约定违反 / 文档漂移 |

> **⚠️ 范围裁定(2026-05-29,用户)：前端为 prototype,纯前端代码 bug 一律划出范围;后端 / CLI / MCP 才是正式产品。** 上表 127 条中,**P2-41、P2-42 两条为纯前端代码 bug(均在 `frontend/src/pages/DrPage.tsx`),已划出待办**;附录 A 另有 4 条 `frontend/` raw 发现(checkpoint 计时器、`mock/data.ts` ×2、SearchPage DOM cast)同样不计入。**正式产品(后端/CLI/MCP)待办 = 125 条(20 P1 / 40 P2 / 65 P3)。**
>
> **📊 修复进展（2026-06-03，8 commits）：已修 57 条 / 不修 14 条 / 延后 54 条（P3 大部分为约定违反/cosmetic）**
>
> **P1（20 条）：已修 17 / 不修 2 / 未修 1**
> - ✅ P1-1/2/3/4/5/6/7/8/10/11/12/13/14/16/17/19/20
> - ⊘ P1-18（不修：前提漂移，preset 改完整快照后 reset 擦凭证=恢复出厂，设计合理）
> - ⊘ P1-9（不修：BrowserDownload signal，Patchright 已移除，Browser Extension 替代）
> - 🔲 P1-15（SSRF redirect bypass，单用户桌面低风险，留后续）
>
> **P2（40 条，排除 P2-41/42 前端）：已修 29 / 不修 7 / 延后 4**
> - ✅ P2-3/5/6/7/8/9/10/11/12/13/14/15/16/17/18/20/22/23/25/26/28/29/31/32/33/35/37/38 + Round 2 context handoff（审计外发现）
> - ⊘ P2-2（MCP daemonFetch schema 大重构）/ P2-4（composition root 命名问题）/ P2-19（BrowserDownload timeout 需实测）/ P2-21（LLM usage 双转换仅遥测）/ P2-24（stream 重试重复需缓冲层）/ P2-27（embedding batch 竞态触发条件窄）/ P2-30（searchLibraryCache scope 单用户低风险）
> - 🔲 P2-1（read_paper library bypass）/ P2-34（query_filters 缺列）/ P2-36（per-work cap 有意权衡）/ P2-39/40（随前端）
>
> **P3（65 条）：已修 10 / 未修 55（大部分为约定违反/cosmetic/文档漂移，不影响功能）**
> - ✅ P3-5/11/12/19/31/37/39/48/51/53
>
> **📊 2026-10-23 批次（核对当前代码后）**
> - ✅ 修复 30：P3-2/3/4/7/9/10/13/14/21/22（注释）/24/27/28/30/33/35/36/43（策略注释）/44（注释）/45/46/49/52/54/56/59/61/64（改规则）/65，P2-1（read_paper 已传 libraryId）
> - ⊘ 已被后续工作覆盖 19：P3-15/19/20/25（Browser/GoogleScholar 10-23 删除）、P3-29（水印过滤已只作用于 text）、P3-37（已分块）、P3-39（markdown 已入 hash）、P3-40（10-23 移入 Lib）、P3-41/48/50（abort 已 re-throw）、P3-42（bestViewPerObject 已有调用方）、P3-51（缓存 key 已含结果数）、P3-53（拆分已不存在）、P3-55（两处限制已一致）、P3-58（chunkIndex: rank 已不存在）、P3-60（随 Daemon → Server 消失）、P3-32（注释已改）
> - 🔲 按设计保留 / 结构性：P3-1（现 15 个文件超 600 行，Writer.ts 2512）、P3-6（daemonFetch 泛型）、P3-8、P3-16/62（CLAUDE.md 已列为例外）、P3-17/18/23/26/34/38/47/57（producers 对 landingPageUrl/publisherDomain 不一致，默认值保留）/63，以及 P1-15、P2-2/4/19/21/24/27/30/34/36/39/40
> **关键区分:根因/修复在后端、仅表现于前端的 bug 不在排除之列,仍需修** —— 例如 P1-17(SSE `evidence.score` 标度,修在 `EvidenceBuilder`)、P3-9/P3-10(SSE 基础设施)、以及 #56/#57 的 SSE 事件契约问题。这些是"涉及前端的后端 bug",不是"前端代码 bug"。

**Top 系统性模式（详见末尾专节）：**

1. **Abort signal 端到端断裂（最普遍，~22 条）** — 几乎所有 Provider 适配器（Search/PdfSource/Download/OCR/S2 链）声明了 signal 形参却丢弃；多处 `Promise.allSettled`/`pMap`/race 后不 re-throw AbortError；多处抛出 `name='Error'` 而非 `'AbortError'` 的伪取消错误。违反第一原则 #8、教训 #23-26。
2. **字段完整度契约不一致（#56，~8 条）** — 同一 interface 的多条构造路径，部分硬编码 `[]`/`null`/`false`，消费者拿到形状正确但内容残缺的数据（read_paper、references 缓存、search/library、ResearchStatus）。
3. **前提漂移（#20，~6 条）** — library 边界绕过、citationCount=0 回归、SSE score 双路径标度不一致、媒体目录路径漂移、guard 目标值漂移。
4. **外部数据未经 schema.parse（type-safety，~12 条）** — `as unknown as Record` 双重转换读 usage、`JSON.parse(x) as T`、手写 interface 重复 schema、Route 内重定义 schema。
5. **架构分层倒置（~10 条）** — Lib 层导入 Services（Daemon/PaperFunnel/ProviderRegistry）、编排层直接 `db.*`、Route 绕过 Repository、纯函数住在 Service。
6. **死代码 / 文档漂移（~8 条）** — 未使用导出、过时注释、永远为 0 的审计计数、永不触发的 guard。

**整体代码健康判定：** 核心引擎成熟、类型安全骨架（strict TS + Zod + Drizzle）扎实，无 P0 级的数据丢失/崩溃/远程安全漏洞。但**两类系统性债务突出**：(1) abort signal 在 Provider 层大面积断裂——这是单一最普遍的缺陷类别，目前多为"取消后浪费配额/延迟"而非数据损坏，但一旦补齐 signal 穿透，多处 allSettled-swallow 会立即变成主动 bug（典型前提漂移连锁）；(2) DR Writer/Reviewer 的 agent-loop 输出契约脆弱（评分默认、修订全丢、handoff 泄漏），直接影响产品核心价值（叙事综述质量）。建议优先修 P1 中的 DR 质量回归与 abort 穿透，再做架构分层与文档对齐。

---

## P0 — 严重问题

**无。** 本次审计未发现导致数据丢失、进程崩溃、远程安全利用，或正常使用路径下静默错误结果的 P0 级问题。最接近 P0 的几条（SSRF 重定向、resetSettings 擦凭证、read_paper 越库、DR 修订全丢）均因部署形态（单用户本地、127.0.0.1 绑定）或下游恢复机制而被界定为 P1。

---

## P1 — 高优先级

### DR / DeepResearch 质量

#### P1-1. Reviewer 评分/criticalCount 静默回落到默认值 1/0 —— agent-loop 默认 handoff-summary 步骤覆盖了结构化审稿输出
- **文件:行**：`src/Services/Query/DeepResearch/Writer.ts:538-573`（runReviewer）；`src/Services/Query/DeepResearch/AgentLoop.ts:569,578,592`
- **根因**：runReviewer 调用 runAgentLoop 时未传 `summaryPrompt`，AgentLoop.ts:569 回落到 `DEFAULT_SUMMARY_PROMPT`（Prompts.ts:538-543，只要求写 handoff 摘要，从不要求 `SCORES: D1=X...` 或 `Severity: CRITICAL`）。reviewer 以 todo 模式运行，todo 完成时 AgentLoop.ts:578 执行 `runNoToolsStep(finalSummaryPrompt,...)` 并在 592 返回 `lastResponse: summaryResp`。runReviewer 随后对这个**通用 handoff 摘要**做正则 `/SCORES:...D1=...D4=.../`（557）和 `/Severity: CRITICAL/g`（567,570）匹配。真正的 rubric 报告在更早的 loop 步骤产生，被丢弃。
- **影响场景**：每次 DR review 运行——scoresMatch/criticalMatch 几乎总是失败，scores 停在默认 `{D1:1,D2:1,D3:1,D4:1}`（Writer.ts:555），criticalCount 停在 0。`dr_review_feedback`（Writer.ts:126-129）发出错误分数/计数，污染 UI/遥测。更关键：handoff 摘要通常 >100 字符，Phase 6 修订仍会跑（Writer.ts:137），但 runTargetedRevision 拿到的是**模糊 handoff note** 而非具体 CRITICAL/MAJOR issue 块，修订 agent 没有可定位的具体问题。
- **修复建议**：给 reviewer 一个能存活于 loop 的结构化终止路径：(a) 设 `summaryPrompt:false` 并用 `extractProseFromMessages` 从 `result.messages` 扫描 rubric 块；或 (b) 经 `manage_todo(check)` 输出结构化评分，从 `result.todoState.completedOutputs()` 读取（同 runEvaluator 的做法，后者免疫此 bug）。不要对通用 summary 输出做 rubric 正则。同时让正则对齐 rubric 实际发出的 D5 维度。
- **关联原则**：教训 #53（agent-loop prose 输出需显式步骤）、#57（生命周期事件一致）、#56（字段完整度）

#### P1-2. 定向修订是 all-or-nothing：任何 section 数不匹配丢弃全部 reviewer 修复
- **文件:行**：`src/Services/Query/DeepResearch/Writer.ts:645-680`（runTargetedRevision）
- **根因**：提取 prose 后用 `/^## .+$/gm` 解析标题（651-656），在 658-664 `if (matches.length !== sections.length) { log.warn(...'keeping original'); return sections; }`。没有按 section 标题匹配——唯一成功路径要求修订稿复现**完全相同的标题数量**。单个标题缺失/多余/合并/拆分，或正文里用了 `## ` 子标题，都会丢弃整份修订稿（含 reviewer 的 CRITICAL 修复），只发一条 log.warn，无 dr 事件。
- **影响场景**：reviewer 的 CRITICAL/MAJOR 发现（空 section、引文过度依赖、虚构声明删除）在 LLM 修订输出标题数漂移时全部静默丢弃；报告带未修复草稿发出，客户端无错误提示。这正是 CLAUDE.md 计划追踪记录的 DR 质量回归（"Revision 全部丢弃 — section count mismatch (8 vs 10) ... all-or-nothing fallback"，P0 修复应为 "revision per-section matching (~30 行)"）——此修复尚未落地。MiMo 类模型标题数漂移常见，触发频繁。
- **修复建议**：按归一化标题匹配修订 section 与原 section，逐个应用匹配到的修订 section，未匹配的保留原文，使部分修订仍能落地。丢弃 section 时发 dr 事件而非仅 log.warn。
- **关联原则**：教训 #53、CLAUDE.md "DR 质量回归修复（P0）" 追踪条目

#### P1-3. get_references 本地缓存不区分方向 —— 正向引用被当作反向参考文献返回
- **文件:行**：`src/Services/Query/DeepResearch/Tools.ts:559-614`；`src/Services/Library/PaperRepository.ts:297-324`（getCachedReferences）；`src/DB/Schema.ts:270-292`（paper_references，无 direction 列）
- **根因**：executeGetReferences 仅对 `direction='references'` 读缓存（Tools.ts:560-561 `getCachedReferences(params.paperId)`），但对**两个方向**都无条件写缓存且 source 都标 `"s2_api"`（Tools.ts:602-614）。getCachedReferences(workId) 用 `where(eq(paperReferences.workId, workId))` 选出该 workId 的**所有** paper_references 行——无 direction/source 过滤。schema 无 direction 列，正向引用与反向参考用同一 source 存储。缓存 key（workId）省略了 direction 维度。
- **影响场景**：agent A 调 `get_references(paperId, direction='citations')` → S2 引用论文写入 paper_references（source 's2_api'）。随后 agent B 调 `get_references(paperId, direction='references')` → getCachedReferences 返回那些**引用方论文**，当作该论文的**被引参考**。agent 拿到错误候选集，引用图遍历方向反了，在多 agent DR 轮次中对任何双向查询过的论文静默发生。
- **修复建议**：给 paper_references 加方向编码的 source 值（如 's2_references' vs 's2_citations'）并按其过滤 getCachedReferences；读写缓存只匹配对应方向。或仅缓存+读取 'references' 方向，绝不把 'citations' 行写入共享表。
- **关联原则**：第一原则 #9（缓存 key 含所有区分维度）、教训 #22

#### P1-4. redecompose() 未把 AbortSignal 传给其 LLM 调用 —— 用户取消无法中止进行中的 re-decomposition
- **文件:行**：`src/Services/Query/DeepResearch/Orchestrator.ts:460-486`；调用点 137-142、271
- **根因**：redecompose 签名无 `signal` 形参，调用 `chatWithTools([...], [SUBMIT_DECOMPOSITION_TOOL], config)` 仅 3 个实参（479-486）。chatWithTools 签名为 `(messages, tools, config, signal?, ...)`（LLM/index.ts:115-122），内部 `withRetry(..., { attempts:3, signal })`；signal 为 undefined 时 attemptSignal 退化为仅 per-attempt 超时，withRetry 循环（Retry.ts:33,46）从不检查用户 abort。两个调用点（用户引导 re-decompose 137-142、gap re-decompose 271）都在 deepResearchExecute 内，signal 在作用域中且已传给 runResearchAgent/runEvaluator/runWriter。
- **影响场景**：DR 运行（数十分钟，主要取消目标）中，若用户在 re-decomposition 步骤取消，chatWithTools 无法中止：进行中的 LLM 请求跑完，瞬时失败时 withRetry 重试 3 次（用户已 abort）。浪费 token/时间，延迟 AbortError 浮现。
- **修复建议**：给 redecompose 加 `signal?: AbortSignal`，作为第 4 实参传给 chatWithTools，并从两个调用点转发 signal。
- **关联原则**：第一原则 #8、教训 #23-26

### Providers — Search

#### P1-5. 所有 search provider 适配器丢弃 signal 形参 —— 进行中的学术搜索 HTTP 请求在取消时永不被中止
- **文件:行**：`src/Providers/Search/SemanticScholar.ts:310-313`（+ Core.ts:126-130, OpenAlex.ts:125-129, CrossRef.ts:100-104, PubMed.ts:191-199, ArXiv.ts:177-185, BioRxiv.ts:19-27）；dispatcher `src/Services/Online/SearchDispatch.ts:145,148`
- **根因**：`SearchProviderFactory`（ProviderRegistry.ts:48-54）声明第 5 形参 `signal?: AbortSignal`，dispatcher 构造 linked signal（SearchDispatch.ts:145）并作为第 5 实参传入（148）。但**每个适配器只声明 4 个形参**，丢弃 signal——如 SemanticScholar.ts:311 `async search(config, _plan, plain, limit)`。内部 `searchX()` 函数与 `withRetry` / `http.fetch` 也都不接收 signal（withRetry attempts:2、baseDelayMs:2000、timeout:15_000，全无 signal/shouldRetry/service）。Retry.ts 本身支持 signal（33/46/53 行）与 shouldRetry，能力存在但未被使用。
- **影响场景**：取消 Online 快搜时，dispatcher 的 Promise.race 只赛跑独立的 setTimeout，底层 fetch 跑满自身 15s 超时；且 withRetry 无 signal → 瞬时失败仍重试（~2s 退避）。~10 provider × ~2 query → 一次取消触发一波对外部 API（尤其已 429-prone 的 S2）的无谓重试。整个搜索层的 abort 管线变成死代码。
- **修复建议**：每个适配器 search() 接收第 5 形参 signal 并转发给内部 searchX()，再传给 `withRetry({..., signal, service})` 与 `http.fetch(url, {..., signal})`。Retry.ts:10 defaultShouldRetry 已排除 AbortError，传 signal 即可在取消时停止重试。
- **关联原则**：第一原则 #8、教训 #23-26

### Providers — FullText

#### P1-6. Springer API key 嵌入 sourceUrl 查询串并以明文持久化到 DB works.fileLocation
- **文件:行**：`src/Providers/FullText/ApiExtractor.ts:608,622`；持久化链 `IngestionPipeline.ts:371` → `Ingestion.ts:292`
- **根因**：ApiExtractor.ts:608 `const url = \`${endpoint}?q=doi:${doi}&api_key=${apiKey}\`;`，622 `sourceUrl: url`。IngestionPipeline.ts:371 spread `sourceUrl: fullText.sourceUrl`，Ingestion.ts:292 `fileLocation: metadata?.sourceUrl ?? content.sourceUrl` 写入 SQLite。trace 路径安全（AcquisitionPipeline.ts:396 normalizeProviderUrl 只取 hostname）；Elsevier 用 X-ELS-APIKey header 不在 URL 里——泄漏仅限 Springer。
- **影响场景**：每篇经 Springer API 入库的论文，其 Springer Nature API key 明文写入 works.fileLocation。任何能读 DB 文件、备份/导出、或任何展示 fileLocation 的前端/MCP 表面都可恢复该密钥。违反凭证保护策略（凭证只应在用户磁盘且不随意暴露）。P1 而非 P0：需本地 DB/备份/UI 读取权限，非远程利用。
- **修复建议**：不要把含凭证的 URL 作为 sourceUrl 返回。extractFromSpringer 中 `url` 仅用于 in-flight fetch，返回 sanitized URL：`sourceUrl: \`${endpoint}?q=doi:${doi}\`` 或规范 `https://doi.org/${doi}`；或 `const u = new URL(url); u.searchParams.delete('api_key'); sourceUrl: u.toString()`。
- **关联原则**：教训 #49（凭证保护）、CLAUDE.md 凭证只在用户磁盘原则

#### P1-7. CrossRef normalizer 读取 select= 永不返回的 volume/issue/page/type/language/publisher，经禁止的 `as Record<string,unknown>` 转换 —— 字段恒为 null
- **文件:行**：`src/Providers/Search/CrossRef.ts:50,77,91-96`
- **根因**：CrossRef.ts:50 `select: "DOI,title,author,published,is-referenced-by-count,abstract,container-title,link"`。CrossRef.ts:77 `const raw = p as Record<string, unknown>;`，91-96 读取**不在 select 也不在 CrossRefWorkSchema** 的字段（volume/issue/page/type/language/publisher）。实测（live curl 该 select）返回键仅 `['DOI','abstract','author','is-referenced-by-count','title']`——六字段全缺，`raw.volume` 等恒为 undefined → 归一化字段恒为 null。
- **影响场景**：(1) CrossRef 源论文的 paperType/language/publisher/volume/issue/pages 恒 null，破坏引用格式化；当 language/paperType 过滤激活时（SearchDispatch.ts:332-340），凡 dedup 代表来自 CrossRef 的论文因 `p.paperType==null`/`p.language==null` 被 includeTypes/languageSet **静默排除**。(2) `as Record<string,unknown>` + typeof-narrowing 是禁止的类型绕过（禁止模式 #1、#7）。
- **修复建议**：把缺失字段加入 select= 并在 CrossRefWorkSchema 声明（正确 Zod 类型），删除 `raw` 转换（77 行），直接读 `p.volume`/`p.type`。若字段本就不用，删除 91-96 行。绝不用 Record 转换读 passthrough 字段。
- **关联原则**：类型安全禁止模式 #1/#7、教训 #30-32

#### P1-8. PubMed/BioRxiv 把缺失 citedByCount 强制为 0 而非 null —— 重新引入 commit 5095391 已修的 bug（前提漂移）
- **文件:行**：`src/Providers/Search/PubMed.ts:44-48,173`（BioRxiv 经共享 normalizeEuropePmcEntry 同受影响）
- **根因**：PubMed.ts:44-48 `citedByCount: z.number().nullable().optional().transform((v) => v ?? 0)`——缺失/null 被强制为 0。173 行 `citationCount: p.citedByCount ?? null` 成为死 `?? null`（schema 已把 null 换成 0）。下游过滤 SearchDispatch.ts:291-296（commit 5095391 设置，已 git show 验证）只在 `p.citationCount !== null && p.citationCount < minCitationCount` 时丢弃。其他 provider 正确发 null（S2/ArXiv/Core）。
- **影响场景**：Europe PMC 省略 citedByCount 的论文（很新的文章、preprint 常见）得到 citationCount=0 而非 null。当 minCitationCount=5 时 `0 !== null && 0 < 5` 为真 → 被丢弃——正是 5095391 要消除的静默大规模丢弃（其 commit message 称旧代码丢了 88% 论文），PubMed/bioRxiv 因从不发 null 而绕过了该修复。
- **修复建议**：改 transform 保留 null：`.transform((v) => v ?? null)`，与 S2/Core 一致。
- **关联原则**：第一原则 #20（前提漂移）、CLAUDE.md "citationCount null = unknown"

### Providers — Download / PDF

#### P1-9. BrowserDownload 初始检查后忽略 abort signal —— 取消不能停止进行中的浏览器下载
- **文件:行**：`src/Providers/Download/BrowserDownload.ts:29,60,80-83,96`
- **根因**：downloadWithBrowser 只在 29 行检查一次 signal；之后 `page.goto`（60）、`Promise.race([downloadDone, sleep(timeoutMs)])`（80-83）、Case-3 `page.goto`（96）都不再读 signal，无 `addEventListener('abort')`，`sleep(ms)`（149-151）无 abort 路径。DownloadDispatch.ts:61 确实转发了 signal，所以 signal 到达此函数后被丢弃。
- **影响场景**：用户在 Browser provider 取 paper 时取消任务，导航 + race 跑满 timeoutMs（30-60s）才解析；signal 无法约束取消延迟，浏览器 context 一直开着占资源。
- **修复建议**：把 signal 接入 race：`signal?.addEventListener('abort', () => context.close(), { once: true })`（每次调用创建独立 context，关闭不影响其他 in-flight），并让 sleep 在 abort 时 reject+清 timer；至少在 page.goto 后、Case-3 前重查 `signal?.aborted`。
- **关联原则**：教训 #23

#### P1-10. Unpaywall 与 WileyTdm PDF-source 适配器丢弃 AbortSignal —— 只有 SciHub 透传
- **文件:行**：`src/Providers/PdfSource/Unpaywall.ts:7-9,31,41-47`；`src/Providers/PdfSource/WileyTdm.ts:5,14,20-24`
- **根因**：PdfSource factory 类型携带 signal（ProviderRegistry.ts:74-78），dispatcher 两种模式都转发（PdfSourceDispatch.ts:314 fallback / 230-232 race）。但 Unpaywall `resolve(config, doi)` 丢第三个 signal，getPdfUrl/getAllPdfUrls 无 signal，`http.fetch(url, { timeout: 10_000 })`（44）与 `withRetry`（42）无 signal。WileyTdm 同样。SciHub.ts:65-67/149 正确透传——证明约定意图。OaDirect 无 I/O，丢 signal 无害。
- **影响场景**：取消时进行中的 Unpaywall（10s 超时）/Wiley（config.timeoutMs）HTTP 请求不被中止。fallback 模式下 dispatcher 的 `if (signal?.aborted) throw`（79）只在 provider **之间**触发，in-flight fetch 阻塞取消达整个超时。race 模式下 linkedSignal 同样被这两个适配器丢弃。
- **修复建议**：给 Unpaywall.resolve/getPdfUrl/getAllPdfUrls 与 WileyTdm.resolve/getWileyTdmPdfUrl 加 `signal?: AbortSignal`，传入 http.fetch 与 withRetry。OaDirect 无需改。
- **关联原则**：教训 #23-24

#### P1-11. downloadWithFetch 自定义 shouldRetry 不排除 AbortError 且 signal 未传给 withRetry —— 用户取消触发不可中断退避的重试
- **文件:行**：`src/Providers/Download/FetchDownload.ts:67-103`（options 91-102；shouldRetry 95-101；无 signal 键）
- **根因**：withRetry options = `{ attempts:2, baseDelayMs:2000, shouldRetry: (err) => {...仅检查 'is not a PDF'/': 403'/': 404'...} }`——无 `signal` 键，shouldRetry 从不查 `err.name`。http.fetch 转发 signal 给 impit，in-flight 取消 reject 为 name='AbortError'。Retry.ts:43-46 仅在 `signal != null && signal.aborted` 时短路；signal 为 null，`abortableSleep(delay, undefined)` 睡满 2000ms+jitter 不可中断。自定义 shouldRetry 替换了 defaultShouldRetry（后者排除 AbortError），失去 abort 排除保证。
- **影响场景**：用户在下载中途 abort，AbortError.message 不匹配任何 bypass 串 → shouldRetry 返回 true → withRetry 等不可中断 ~2s 退避后在 attempt 2 重跑 fetch（立即又 AbortError 失败）。任何取消后路由到 fetch provider 的在线下载都浪费工作 + ~2s 延迟。
- **修复建议**：把 `signal` 加入 withRetry options，并包裹 shouldRetry 排除 abort：`(err) => err.name !== 'AbortError' && !(...)`（保留 PMC 特例）。传 signal 也使退避经 abortableSleep 可中断。
- **关联原则**：教训 #25、第一原则 #8

### Providers — OCR

#### P1-12. Abort signal 未穿透到 OCR providers —— 执行期间取消无效
- **文件:行**：`src/Services/Ingestion/OCR.ts:138-144`（callProvider）；`src/Providers/OCR/types.ts:11-17`；`src/Lib/ProviderRegistry.ts:64-68`；`src/Providers/OCR/MinerU.ts:90,164-208`；`src/Providers/OCR/LocalExtractor.ts:506,580`
- **根因**：parsePdf 收到 signal，OCR.ts 仅在 provider 之间检查 `signal?.aborted`（49/100），但 callProvider（143）完全丢弃 signal。类型链（OcrParseOptions/OcrAdapter.parse/OcrProviderFactory）无 signal 槽位。MinerU 明确定义了 `pollUntilDone(...signal?)` 并在 171-175 检查 abort，却以 `pollUntilDone(apiUrl, token, batch_id)`（90）调用——signal 形参成死代码。LocalExtractor 的 per-page 循环（580）从不观察 abort。
- **影响场景**：用户在 OCR 进行中取消任务，要等 in-flight provider 调用完全返回才生效。MinerU 不可中断地轮询达 `MAX_POLL_ATTEMPTS*POLL_INTERVAL_MS = 60*3s = 180s`；大本地 PDF 跑完每一页 layout+table 检测才看到 abort。
- **修复建议**：给 OcrParseOptions 与 OcrProviderFactory 加 `signal?`，从 callProvider 传入；MinerU 传 signal 给 pollUntilDone（已支持）与 withRetry；LocalExtractor 在 per-page 循环顶部 `if (signal?.aborted) throw new DOMException('aborted','AbortError')`。
- **关联原则**：第一原则 #8、教训 #23-26

#### P1-13. MinerU content_list_v2.json 用 `JSON.parse(...) as Record<string,unknown>` + 手写 interface + 一串手动转换解析 —— 无 Zod 验证
- **文件:行**：`src/Providers/OCR/MinerU.ts:294`（JSON.parse as Record）；212-216（手写 ContentListV2Page）；239,242,307,312,314,316,319（手动转换）
- **根因**：294 行 `const raw = JSON.parse(new TextDecoder().decode(files[clv2Key]!)) as Record<string, unknown>;`——外部文件（下载的 MinerU ZIP）无 schema.parse。下游一串 `as` 转换链。讽刺的是 MinerU.ts 其余部分定义了完整 Zod schema（extractResultSchema 等 26-65）——此外部边界是不一致的例外。
- **影响场景**：违反多条类型安全规则（外部数据须 schema.parse；禁止 JSON.parse as T；禁止 Record 替代真实类型；禁止手写 interface 重复 schema）。若 MinerU 改 content_list_v2 形状，无验证边界 → extractTextFromV2Element 静默返回空串，refSnippets/anchors 为空，页面分配 + 引用过滤静默退化，环绕的 try/catch（292-341）只记抛出的 parse 错误而非静默形状漂移。
- **修复建议**：在 Types/ 定义宽松 Zod schema（数字页 key → 元素数组，每个 `.passthrough()` 含可选 content/list_type/list_items），用 `contentListV2Schema.safeParse` 替换 294 行的转换及全部下游 `as` 访问，删除手写 interface 改用 z.infer。
- **关联原则**：类型安全禁止模式 #1/#3/#4、教训 #13

### Services — Query / Retrieval

#### P1-14. 查询 embedding catch 吞掉 AbortError，静默降级为 FTS-only 而非中止
- **文件:行**：`src/Services/Query/LocalRetrieval.ts:75-78`
- **根因**：70-78 行 `sharedVectors = await withRetry(() => getEmbeddingProvider().embedBatch(...), { signal });` 的 catch 无条件吞错并 `onDegradation?.(...)`，无 `if (err.name === "AbortError") throw err` guard（对比 QueryExecutor.ts:351 reranker catch 有此 guard）。Retry.ts:33/46 在 signal.aborted 时抛新 AbortError，withRetry 把它 re-throw 进此 catch 被吞。
- **影响场景**：MCP 路由 `POST /api/queries/search/library`（Routes/Queries.ts:414-448）调 localRetrieval 后直接 `c.json({ results })`，420 行到 json 返回之间无 abort 检查。用户在查询 embedding 中途取消 HTTP 请求 → 得到 HTTP 200 + FTS-only 部分结果，呈现为成功搜索。（executeQuery online/hybrid 与 DR executeSearchLibrary 在下游/下一步恢复 abort，故只有 MCP 路由浮现错误结果，从 P0 收窄到 P1。）
- **修复建议**：catch 首句加 `if (err instanceof Error && err.name === "AbortError") throw err;`，仿 QueryExecutor.ts:351。只有真正的 provider/网络失败才降级 FTS-only。
- **关联原则**：教训 #26

### Lib

#### P1-15. SSRF guard 被 HTTP 重定向绕过 —— validateDownloadUrl 只检查首跳 URL，而 impit 跟随重定向
- **文件:行**：`src/Lib/UrlValidation.ts:5-23`（调用点 `DownloadDispatch.ts:35`、`FetchDownload.ts:31/69`）
- **根因**：validateDownloadUrl(url) 只对初始 URL 跑一次。FetchDownload.ts:69 `http.fetch(url, {...})` 不传 redirect 选项，impit 默认跟随重定向（node_modules/impit/index.wrapper.js:123 `followRedirects ?? true`）。3xx Location 目标从不被重验。（BrowserDownload 路径在 BrowserDownload.ts:94 重验了二跳，但 FetchDownload 重定向路径没有。）
- **影响场景**：从半信任上游（SciHub 镜像、出版商落地页、DOI 元数据）解析的下载 URL 若返回 `302 Location: http://127.0.0.1:<port>/` 或内网 IP，fetch 跟随并读取响应体——SSRF 到主机/内网服务，正是 docstring 声称要阻止的威胁。blast radius 受限（127.0.0.1 单用户桌面进程），但 guard 缺口真实。
- **修复建议**：下载/HEAD fetch 用 `redirect:"manual"` 循环：对每个 Location 跳重跑 validateDownloadUrl（带跳数上限）；或解析并验证最终 socket IP。同时应用于 downloadWithFetch（69）与 headCheckPdfUrl（37）。
- **关联原则**：安全规则（SSRF 防护）

#### P1-16. DoiPrefix 用 process.cwd() 解析 resources/ —— daemon 从非 repo-root cwd 或打包二进制启动时崩溃/路由失效
- **文件:行**：`src/Lib/DoiPrefix.ts:36`
- **根因**：36 行 `const path = join(process.cwd(), "resources", "doi-prefixes.json");` + readFileSync。兄弟 loader ModelCapabilities.ts:23-25 明确避开此坑（`fileURLToPath(new URL("../../resources/...", import.meta.url))` 并注释"daemon spawns with arbitrary cwd"）。listKnownPublishers()（61）触发 loadIndex()，在启动时经 ProviderRegistry.ts:183 `validateProviderScope(listKnownPublishers(), ...)` 调用。
- **影响场景**：daemon 从非 repo-root cwd 启动（CLAUDE.md 打包/SEA 路线图明确"daemon spawns with arbitrary cwd"），readFileSync 抛 ENOENT，**启动时在 provider 注册（validateProviderScope）崩溃**或破坏 publisher 路由。dev 下不可见（cwd==repo root），只在项目正在构建的部署形态中浮现。
- **修复建议**：仿 ModelCapabilities.ts 相对模块解析：`fileURLToPath(new URL("../../resources/doi-prefixes.json", import.meta.url))`。
- **关联原则**：第一原则 #15（约束框内评估，打包部署形态）

### Routes / DB / Types

#### P1-17. SSE evidence.score 在实时流与 DB 回放上标度不同（×10000 不匹配）
- **文件:行**：`src/Routes/Queries.ts:272`（回放）；`src/Services/Query/EvidenceBuilder.ts:76`（持久化）、`:180`（实时）
- **根因**：实时路径 EvidenceBuilder.ts:180 `score: effectiveScore(candidate)`（原始浮点 0-1）。持久化路径 EvidenceBuilder.ts:76 `Math.round(effectiveScore(candidate) * 10000)` 写入 contexts.score（integer）。回放路径 Queries.ts:272 `score: ctx.score` 原样重发整数，无 /10000。两个唯一读者（CLI.ts:898、Queries.ts:272）都不除。`sseEvidenceEventSchema.score: z.number()` 两者都通过。
- **影响场景**：实时流的客户端看到 score ~0-1；页面刷新 + 经 `GET /api/queries/:id/stream` 重连后，相同 evidence 项 score ~数千（原始浮点 ×10000）。任何基于 score 的 UI 排序/阈值/归一化在重连后产生明显错误的进度条/排序。重连是文档化的页面刷新韧性特性，属正常路径。
- **修复建议**：replayFromDatabase 发 `score: ctx.score / 10000` 匹配实时浮点标度；或让实时与回放走同一构造器；理想做法是另存原始浮点列，仅在需要整数时四舍五入。
- **关联原则**：第一原则 #20（前提漂移/双构造路径）、教训 #51

### Services — Settings

#### P1-18. resetSettings() 擦除用户凭证 —— 违反教训 #49（reset 必须保留 apiKey/token/email）
- **文件:行**：`src/Services/Settings.ts:213-220`
- **根因**：resetSettings() `const fresh = storedSettingsSchema.parse(DEFAULT_STORED_SETTINGS); disableMissingCredentials(fresh); replaceSettings(fresh);`。DEFAULT_STORED_SETTINGS 凭证全空（embedding.apiKey=""、reranker.apiKey=""、llmProviders=[]、contactEmail=""）。replaceSettings() 用此空凭证快照覆盖整个 payload 列——无现有凭证合并。架构教训 #49 明确："Reset 时保留凭证字段不覆盖"。
- **影响场景**：`POST /api/settings/reset` 后，每个 provider 凭证（LLM/embedding/reranker apiKey、easyScholar secretKey、Unpaywall email、Elsevier/Springer apiKey）被擦除，disableMissingCredentials() 随即禁用每个凭证为空的 provider，系统不可用直到完全重配。daemon CITEMINE_API_KEY 重注入仅在启动时跑，不在此运行时 POST，故擦除不会自愈。P1 而非 P0：可逆且显式用户触发，非静默数据丢失。
- **修复建议**：replaceSettings(fresh) 前，经 getStoredWithVersion() 读当前 StoredSettings，按 provider id/type/key 匹配把凭证字段（apiKey/token/secretKey/email/insttoken/baseUrl）从 current 合入 fresh，使 reset 恢复默认*配置*而保留*凭证*。仅在显式 purge flag 下清凭证。
- **关联原则**：教训 #49

### Services — Online (PdfSourceDispatch)

#### P1-19. PdfSourceDispatch 伪造 abort Error 用 name='Error'（非 'AbortError'）—— 下游 err.name==='AbortError' 检查无法识别取消
- **文件:行**：`src/Services/Online/PdfSourceDispatch.ts:79`
- **根因**：79 行 `if (signal?.aborted === true) throw new Error("AbortError: PdfSource dispatch aborted");`——Error 的 `.name` 是 'Error'，'AbortError' 只在 message 里。对比正确模式 DownloadDispatch.ts:46-50（`err.name = 'AbortError'`）、Semaphore.ts、Retry.ts:79-82。race 模式 catch 不得不特判 message（245 `err.message.includes("AbortError")`）。
- **影响场景**：fallback 模式 resolvePdfUrl 在 79 行 abort 抛 name='Error' 的错误。下游按 name 分类的消费者误判：Retry.defaultShouldRetry（Retry.ts:10）当作可重试；ErrorClassifier.classifyError（33）返回 'unknown'（message 各 bucket 都不匹配）而非 'abort'；tryProvider/tryUnpaywallMulti re-throw guard（326,372）要求 name==='AbortError' 而不会 re-throw。abort 被降级为通用失败，产生误导性 'all_providers_failed' trace。
- **修复建议**：79 行改 `const err = new Error('PdfSource dispatch aborted'); err.name = 'AbortError'; throw err;`，并简化 race catch（245）去掉 `.message.includes` workaround。
- **关联原则**：教训 #51（命名匹配语义）、#23-26

### Architecture（横扫）

#### P1-20. Search/Metadata Providers 从 Services 导入 getSettings() —— 反向依赖边，而 Lib 层 setContactEmail 已持有此值
- **文件:行**：`src/Providers/Search/OpenAlex.ts:4,63`；`src/Providers/Search/CrossRef.ts:4,53`；`src/Providers/Metadata/OpenAlexSource.ts:3,58`
- **根因**：三个 Provider `import { getSettings } from "@/Services/Settings"` 读 contactEmail。Lib 层机制 HttpClient.ts:28 `_contactEmail` + `setContactEmail`（31）+ `defaultPoliteUserAgent`（43-47）已存在，且 http.fetch（85）自动注入 polite UA，Daemon.ts:91 启动时已 `setContactEmail(getSettings().contactEmail)`。
- **影响场景**：Providers 层向上导入 Services，违反依赖方向 `docext <- Lib <- Providers <- Services <- Routes`（严禁反向）。contactEmail 被两种方式读取；三个 provider 的手动 User-Agent header 甚至覆盖了 http.fetch 的自动 polite UA。Settings 模块移动/重命名时这三个 provider 为一个 Lib 已持有的字符串而崩溃。
- **修复建议**：给 Lib/HttpClient.ts 加 `export function getContactEmail()` 让三个 provider 从那读；或直接删除手动 User-Agent header 依赖 http.fetch 自动 polite UA。移除三处 `import { getSettings }`。
- **关联原则**：依赖方向规则、第一原则 #5

---

## P2 — 中优先级 / 潜在风险

### 入口层 / MCP

#### P2-1. read_paper 绕过 library 边界 —— agent 可读不在其 library 中论文的全文（合并 ENTR-1 + SERV-5）
- **文件:行**：`src/Routes/Papers.ts:349`；`src/Services/Query/DeepResearch/Tools.ts:697`；`src/Services/Library/PaperRepository.ts:224-260`
- **根因**：readPaperChunks 第 5 形参 libraryId 可选，省略时 worksInLibrary 子句为 undefined（252），查询仅 `inArray(retrievalViews.workId, paperIds)`（251），无 library 交集。**两个调用者都省略 libraryId**：Tools.ts:697（`_ctx` 故意未用）与 Routes/Papers.ts:349。对比 search_library 的 localRetrieval 在 FTS+ANN 双路都做 library 交集，get_paper_details 经 getPaperMetadata 越库返回 404。libraryId 形参专为 scoping 添加（docs 有记载）却无调用者传入，成死参数。
- **影响场景**：Tag 模型下 read_paper 返回任何全局存在论文的分块全文，无视其 library 标签，静默绕过 search_library/get_paper_details 强制的 scoping。单用户本地部署隐私影响有限，但是真实的边界一致性问题与 #59 违反。
- **修复建议**：给 mcpReadPaperSchema 加 `libraryId: z.string().optional()`，handler 解析 `libraryId = body.libraryId ?? getCurrentLibraryId()` 传第 5 实参；Tools.ts 传 ctx.libraryId；函数内部对 paperIds ∩ libraryWorkIds 求交集防御。
- **关联原则**：教训 #59（调用者约定非不变量）、第一原则 #20

#### P2-2. MCP server 经未验证转换消费 daemon JSON（daemonFetch<T>）+ 手写 interface 重复 route 形状（合并 ENTR-3 + LIB-8 + ROUT-5 部分）
- **文件:行**：`src/MCP.ts:538-565,627-634`；`src/Lib/DaemonClient.ts:136`
- **根因**：DaemonClient.ts:136 `return (await res.json()) as T;`——裸转换无 schema 验证。MCP.ts 声明无 Zod 来源的手写 interface（PaperEntry 538-552 / ChunkEntry 554-565 / LibEntry 567-571 / IngestResult 627-634），重复 route 响应形状。已存在的 retrieveResultSchema 等仅作类型导入（16），从不 `.parse()`。
- **影响场景**：route 重命名/删字段时 MCP.ts 仍编译（转旧 interface），静默向 agent 发错/空数据——#56 字段完整度失败，无集成测试不可见。手写 interface 随时间与 routes 漂移。
- **修复建议**：在 Types/MCP.ts 定义 Zod 响应 schema（复用 retrieveResultSchema 等），每个 handler `schema.parse(await daemonFetch(...))`；删手写 interface 改 z.infer。
- **关联原则**：类型安全（外部数据 schema.parse；禁止手写 interface 重复 schema）

#### P2-3. search/library route 缺少 schema-required 的 fulltextSource 字段（合并 ENTR-4 + ROUT-5）
- **文件:行**：`src/Routes/Queries.ts:423-447`；`src/Types/Library.ts:96`
- **根因**：retrieveResultSchema 声明 `fulltextSource: z.string().nullable()` 为 required（96），但 `/search/library` handler 构造的 result 对象（423-447）不含 fulltextSource。retrieveResultSchema 仅用于 z.infer，从不 `.parse()`，MCP.ts:230 经 daemonFetch 裸转换，故缺字段从不被捕获。数据可用（meta 携带 fulltextSource，PaperRepository.ts:76）只是未传播。
- **影响场景**：实际数据形状与 schema 不一致。任何未来跑 retrieveResultSchema.parse() 的消费者（验证型前端，或 MCP 采纳 P2-2 修复后）在 fulltextSource 抛 'Required'。当前仅因所有消费者转换而非解析才被掩盖。
- **修复建议**：在映射结果加 `fulltextSource: meta?.fulltextSource ?? null`，并将 handler results 类型标为 RetrieveResult[] 让 TS 强制字段完整。
- **关联原则**：教训 #56、类型安全（DATA schema 字段须 required）

### Lib 核心

#### P2-4. Daemon.ts（在 Lib/ 中）导入 @/Services 与 @/App —— 反向依赖违反（合并 LIB-1 + SW-ARCH-4）
- **文件:行**：`src/Lib/Daemon.ts:18,20`（另 13/14/22/24）
- **根因**：18 行 `import { ... } from "@/Services/Query/QueryRepository"`，20 行 `from "@/Services/Settings"`，24 行 `@/App`。文件物理位于 src/Lib/ 但作为服务器生命周期组合根（header 1-7 声明被 DevServer/CLI/Electron/SEA 调用）。PaperFunnel.ts:1 同模式。
- **影响场景**：违反依赖方向规则。组合根本就必须导入 Services，问题在其**放置于 Lib/**（文档化的依赖最底层），使 Lib 不再依赖自由、layering 不变量对此文件为假、无法 lint 强制。任何真正的 Lib 消费者导入 Daemon 会拖入整个 Services+DB+App 图。
- **修复建议**：把 Daemon.ts（与 PaperFunnel.ts 的 Service 依赖）移到允许依赖 Services 的顶层入口层（如 src/Server/）；或在 CLAUDE.md 文档化 Daemon.ts/ProviderRegistry.ts 为组合根例外。
- **关联原则**：依赖方向规则

#### P2-5. runPool 把 AbortError 吞进 'rejected' settled 结果而不 re-throw（#26），且为死代码
- **文件:行**：`src/Lib/Concurrency.ts:15-19`
- **根因**：worker() catch 把 reason 存为 `{ status:"rejected", reason }`，无 signal 形参、无 signal?.aborted 检查、无 Promise.all 后扫描 re-throw AbortError。grep 确认零导入者（实际并发用 p-map/Semaphore）。
- **影响场景**：违反教训 #26。未来接入者取消后仍派发剩余任务并当作普通 rejected 结果接收，abort 不传播。当前死代码，无现存影响，但位于共享 Lib 表面，一旦采用即静默破坏 abort 语义。
- **修复建议**：删除 runPool（未用，重造 p-map）。若保留，接收 signal、worker 内检查 signal?.aborted、Promise.all 后扫描 re-throw 首个 AbortError。
- **关联原则**：教训 #26、第一原则 #5

#### P2-6. ServiceHealth 在任一非可重试 ApiError 上把整个 service 永久标记 down，无法自愈
- **文件:行**：`src/Lib/ServiceHealth.ts:20-24`；`src/Lib/Retry.ts:30,36`
- **根因**：recordFailure 在 `isApiError(err) && !err.retryable` 时把 service 入 downServices。withRetry 在 attempt 循环**前** checkHealth（Retry.ts:30），命中即抛 ServiceDownError；recordSuccess 仅在 fn() 成功后（36）——一旦 latched 即不可达。400→ProviderError(retryable=false)，401/403→AuthError(retryable=false)。唯一 reset 是 resetHealth()，仅 Routes/Settings.ts:247 /reload 调用。
- **影响场景**：单个瞬时/特异的非可重试响应（一个 400 的畸形 embedding/rerank batch、短暂 401 凭证抖动）把整个 'embedding'/'reranker' service 锁死整个 daemon session。后续 withRetry({service}) 全部 fail-fast，阻塞批量入库与 DR embedding。recordSuccess 永不能自愈，恢复需用户 /reload 或重启。把"这一个请求坏了"与"service 挂了"混为一谈。（500→ServiceUnavailable / 429→RateLimit 仍可重试，不 latch，是预期的。）
- **修复建议**：仅对指示 SERVICE 不可用的错误 latch（AuthError、ServiceUnavailable），明确**不**对通用 400 ProviderError latch；为 auth/down 存时间戳并冷却后自动过期/下次重检，使 recordSuccess 无需手动 reload 即可重启用。
- **关联原则**：错误处理（fail-fast 范围）

### Lib / Pipeline

#### P2-7. BaseStep abort 抛 StepCancelledError（name != "AbortError"）—— 用户取消与正常 quota-reached 都被误判为真实获取错误
- **文件:行**：`src/Lib/Pipeline/BaseStep.ts:25-30,77,85`；`src/Services/Ingestion/AcquisitionPipeline.ts:96-101`；`src/Services/Online/OnlineSearch.ts:90,124`
- **根因**：BaseStep.ts:28 `this.name = "StepCancelledError";`，在 abort 时于 77/85 抛出（85 在 catch 内、getFallback 之前，故 DownloadStep/FullTextStep 的 getFallback→null 不拦截）。grep 确认 StepCancelledError 从不被 catch/检查，而其余每层都用 `err.name === "AbortError"` 区分取消。AcquisitionPipeline.ts:96-101 的 pMap callback catch 无 AbortError 检查，把它当作 fallback。OnlineSearch.ts:90 构造 `acquisitionSignal = AbortSignal.any([signal, quotaAc.signal])`，quotaAc.abort() 在正常 quota 完成时触发（124）。
- **影响场景**：**每次在线搜索达到入库 quota（TARGET_INGESTED）而仍有获取在飞行中**（正常操作，非仅用户取消）时，quotaAc.abort() 使 in-flight download/fulltext 步骤抛 StepCancelledError。AcquisitionPipeline 随即 (1) 把每篇 in-flight 论文记为 `error: Unexpected error`，(2) 虚增 stats.fallback，(3) 调 onFallback → collectFallback 把"被取消但从未失败"的论文加入 metadataFallbacks，可能浮现为伪造的 metadata-only evidence 条目。真实用户取消同路径。
- **修复建议**：让 StepCancelledError 携带常规 abort name（`this.name = "AbortError"`，保留 stepName 作身份），或 abort 时抛真 AbortError；并在 AcquisitionPipeline.ts:96-101 检查 `if (err.name === "AbortError")` 跳过 log.error/onFallback/stats.fallback++ 路径干净返回。
- **关联原则**：教训 #23-26

#### P2-8. TaskRegistry 同 queryId 重启留下陈旧延迟删除 timer，可在 COMPLETED_TTL_MS 后驱逐新 task
- **文件:行**：`src/Lib/Pipeline/TaskRegistry.ts:88-101`
- **根因**：旧 executor 的 `.finally` 跑 `setTimeout(() => tasks.delete(queryId), COMPLETED_TTL_MS)`（100），timer 闭包捕获字符串 queryId 而非 task 对象，无条件删除。对常量 ID（REINDEX_TASK_ID="reindex"），task_A 完成后 .finally 调度 T0+5min 删除；T0+ε 重启（409 guard 仅要求 task_A.completed===true）注册 task_B；T0+5min 陈旧 timer 删除仍在运行的 task_B。
- **影响场景**：在 COMPLETED_TTL_MS（5min）内取消又重启的 reindex 中途丢失注册项：isTaskRunning/attachObserver/cancelTask/getRunningTaskIds 看不到 task_B，重连/取消返回 404，孤儿清理（Daemon.ts:222）可能把仍运行的 query/文件当孤儿清扫。
- **修复建议**：.finally 中按身份 guard 删除：`setTimeout(() => { if (tasks.get(queryId) === task) tasks.delete(queryId); }, COMPLETED_TTL_MS);`。
- **关联原则**：并发安全

### Providers — Search / FullText / OCR / ML

#### P2-9. dualSearchHelper 在 Promise.allSettled 后吞 AbortError 而不 re-throw（合并 PROV-4 search + SW-ABOR-7）
- **文件:行**：`src/Providers/Search/SearchHelpers.ts:10-16`
- **根因**：`const [r1, r2] = await Promise.allSettled([structured(), plain()]); ...rejected 只 log.warn`，无 AbortError re-throw。被 PubMed/BioRxiv/ArXiv/ArXivBrowser/GoogleScholar 使用。
- **影响场景**：教训 #24 标准反模式。当前因 P1-5（signal 未穿透）AbortError 无法到达此处，是潜伏吞噬；一旦 P1-5 修复，aborted 子查询变通用 warn 并正常返回部分结果，dispatcher 的 abort short-circuit（SearchDispatch.ts:155）永不触发。
- **修复建议**：收集 fulfilled 后 `for (const r of [r1, r2]) if (r.status === 'rejected' && r.reason?.name === 'AbortError') throw r.reason;`，与 P1-5 一并修。
- **关联原则**：教训 #24

#### P2-10. S2 引用链函数不接收 AbortSignal 且不传 service 给 withRetry（合并 PROV-5 search + SERV-8 dr + SW-ABOR-5）
- **文件:行**：`src/Providers/Search/SemanticScholar.ts:189,215,241`；调用 `Tools.ts:596-597,638`、`Routes/Papers.ts:147-148,208`、`Operations.ts:174`、`SearchDispatch.ts:99`
- **根因**：getS2References/getS2Citations/getS2Recommendations/batchLookupS2 签名无 signal，各 withRetry 无 signal/shouldRetry/service，http.fetch 无 signal。调用者有 signal（ctx.signal 在 Tools.ts 其他 op 用了 485/682/787）但这些链调用未传。
- **影响场景**：DR 期间多 agent 并发调 S2 频繁 429。取消时 in-flight 链调用无法中止且 withRetry 在 429/瞬时错误重试。省略 `service:"s2"` 也使这些调用不参与 ServiceHealth 熔断，退化的 S2 持续被打。
- **修复建议**：三函数加 `signal?: AbortSignal` 转发到 http.fetch 与 `withRetry({signal, service:"s2"})`，更新 Tools.ts/Routes/Papers.ts/Operations.ts/SearchDispatch.ts 传 ctx.signal/signal。
- **关联原则**：第一原则 #8、教训 #23-26

#### P2-11. S2 bulk 适配器把自然语言 plain query 发给 boolean bulk 端点并按引用数排序
- **文件:行**：`src/Providers/Search/SemanticScholar.ts:108-135,312`
- **根因**：312 行 `searchS2Bulk(plain, limit, config.apiKey)` 传自然语言 query；searchS2Bulk 发给 `/paper/search/bulk`（boolean/phrase 匹配，空格=隐式 AND）并 `sort:"citationCount:desc"`。relevance 端点函数 searchSemanticScholar（70，注释为 fallback）grep 确认**零调用者**。
- **影响场景**：多词自然语言 query 变成所有 token 的隐式 AND，急剧降召回，再按 citationCount 排序——偏向老的高被引论文而非相关近期论文。检索质量退化，非崩溃。
- **修复建议**：自然语言 query 调 relevance 端点，bulk 保留给结构化/boolean query；或先把 plan 翻成 S2 boolean 语法。至少跑固定回归集（教训 #45）确认 bulk+AND+citation-sort 不塌召回再保留为默认。
- **关联原则**：第一原则 #11、教训 #44-45

#### P2-12. JATS 表 renderRow 在行含任何 `<th>` 时丢弃所有 `<td>` 数据单元，丢失表格数据
- **文件:行**：`src/Providers/FullText/ApiExtractor.ts:238-252`
- **根因**：239-241 `const cells = ths.length > 0 ? ths : tds;`。对以行头 `<th>` 开头后跟 `<td>` 数据的 JATS `<tr>`，`ths.length > 0` 为真 → cells=ths，每个 `<td>` 值被丢弃。分隔行（249）用 `Math.max(th, td)` 计数，与渲染单元数不符。
- **影响场景**：Springer/Nature JATS 表带行头 `<th>`（标准 JATS 模式）只渲染行标签、丢弃所有数值 `<td>`，外加分隔/表头计数不符产生畸形 Markdown。退化的正是 CiteMine 标榜为差异化的表格证据（剂量响应、PK、结果表）。
- **修复建议**：按文档顺序渲染单元（不论 th/td），把行的 PO children 中 th 与 td 节点按序收进一个列表；分隔计数用实际渲染表头单元数而非 Math.max。
- **关联原则**：差异化壁垒（PDF/表格提取质量）

#### P2-13. Elsevier 无 label/caption 的浮动表把首数据行提升为 `## heading` 并从表中剥离
- **文件:行**：`src/Providers/FullText/ApiExtractor.ts:430-434`（另 220-222）
- **根因**：elsevierTableToMarkdownPO 仅在 `prefix.some(p => p.length > 0)`（有 ce:label/caption）时 push 前缀行，否则 parts 以 rowsToMarkdown 开头——表字符串首行是首数据行。extractFromElsevier:431-433 无条件把 `split("\n")[0]` 当 heading（非空时），并从表体移除。
- **影响场景**：任何缺 ce:label/caption 的 Elsevier 浮动表丢失首行并注入伪 `## | col | col |` heading，破坏表区域与 markdownToRegions 消费的 section 结构。
- **修复建议**：让 elsevierTableToMarkdownPO 返回结构化 {heading, body}（或哨兵前缀），extractFromElsevier 仅在真有 label/caption 时提升 heading，否则原样追加整表。
- **关联原则**：差异化壁垒（表格提取）

#### P2-14. 数字与扩展命名 XML 实体从不解码（仅处理 5 个 XML 预定义实体），扰乱科学文本
- **文件:行**：`src/Providers/FullText/ApiExtractor.ts:43,57,76-85`
- **根因**：两个 parser 都 `processEntities: false`（43/57），禁用实体解析。唯一解码是 clean()（78-82）仅替换 `&amp; &lt; &gt; &quot; &apos;`。数字引用（`&#945;`/`&#x3B1;`）与扩展命名实体（`&nbsp; &ndash; &mdash; &alpha; &deg; &micro;`）原样穿透进 sections/markdown。
- **影响场景**：Elsevier/Springer 药学/生医 XML 密布希腊字母、en/em dash、micro 号、不间断空格的字符引用，幸存为字面 `&#945;`/`&nbsp;`，退化 FTS 匹配、embedding 质量、证据可读性。
- **修复建议**：显式解码——启用 fast-xml-parser 的 `htmlEntities: true`（解数字+HTML 实体且容忍未定义自定义实体，保留 DOCTYPE strip），或经维护良好的 decoder（如 `he` 库）替换 5 实体手动替换。
- **关联原则**：教训 #30-32（standard library 解析）

#### P2-15. tryExtractFullText 不接收/穿透 AbortSignal —— 长 Cloudflare/CapSolver 等待无法取消
- **文件:行**：`src/Providers/FullText/FullTextExtractor.ts:57-62`；`Steps/FullTextStep.ts:30-32`；`HtmlExtractor.ts:140,145-168`
- **根因**：tryExtractFullText 签名无 signal，调用者 FullTextStep.execute 有 ctx.signal 但不传。内部 http.fetch 无 signal，HtmlExtractor 的 CapSolver poll（`for i<30 { await page.waitForTimeout(2000) }`）与 waitForCloudflare(...,60000) 无 abort 检查。http.fetch 经 `{...opts, headers}` 可转发 signal。
- **影响场景**：用户在全文提取中途取消，一个提取继续跑 ~60s+（CapSolver 30×2s + Cloudflare 60s + 浏览器导航）才到下一步边界，占着 fulltext semaphore 槽并在取消后继续花 CapSolver 预算。
- **修复建议**：tryExtractFullText 加 signal，从 FullTextStep.execute 传 ctx.signal，穿透到 http.fetch 与 HtmlExtractor 等待循环（每次 waitForTimeout 迭代间检查 signal.aborted）抛出 abort。
- **关联原则**：教训 #23-26

#### P2-16. 多处 FullText 静默 `catch { return null }` 无 console.warn
- **文件:行**：`src/Providers/FullText/FullTextExtractor.ts:38-41`（resolveDoiUrl）；`HtmlContentExtractor.ts:43-45`（合并 SW-ERRO-1）
- **根因**：resolveDoiUrl 空 catch 返回 null 无 log；extractHtmlViaHttp 的 HTTP fetch catch 与 `!resp.ok` 分支返回 null 无 log。对比合法降级都 log（tryPmcFallback:359、strategy loop:237-240）。
- **影响场景**：DOI 解析或 Layer-1/2 HTTP+Defuddle 提取失败（超时 vs 403/Cloudflare vs 内容过短）在日志中不可见。trace 关闭时静默，调试"为何此论文无全文"零信号。注：失败仍正确续 fallback 链且 trace span 记录了 error，故为可观测性/约定问题而非静默错误结果。
- **修复建议**：两个 catch 绑定并 `log.warn/debug` 记录 URL 与错误后再 return null，匹配 tryPmcFallback 模式。
- **关联原则**：错误处理（业务降级须 console.warn）

#### P2-17. isValidContent 按 sections+abstract 长度门控但入库消费 markdown（含 Elsevier 浮动表）—— 表格密集论文被丢弃
- **文件:行**：`src/Providers/FullText/FullTextExtractor.ts:311-314`
- **根因**：isValidContent 计 `abstract.length + sections.text.length >= 5000`。Elsevier 浮动表只加入 markdown 字符串（ApiExtractor.ts:429-434）不加入 sections。入库优先 markdown（Ingestion.ts:275-277）。门控测量的 body 严格小于实际入库的。
- **影响场景**：内容主要在表中的 Elsevier 文章（药学 PK/剂量响应数据常见）可能有大量有效 markdown 但 sections+abstract <5000 字符，使 isValidContent 返回 false 丢弃整个提取（FullTextExtractor.ts:235/281 return null），尽管有好的可入库 markdown——是预期安全检查的反面。
- **修复建议**：让 isValidContent 测量入库消费的 artifact：markdown 存在时按 markdown 长度验证（可折扣表格管道符），或把 floatTables 也 push 进 sections。
- **关联原则**：第一原则 #13

#### P2-18. BrowserDownload 吞掉 download-event 读取错误于空 catch 无警告
- **文件:行**：`src/Providers/Download/BrowserDownload.ts:44-54`
- **根因**：`page.on("download", async (dl) => { try { ... } catch { /* download canceled or failed */ } resolve(); })` 空 catch（仅注释），resolve 时 downloadBuffer 为 null。
- **影响场景**：download 事件触发但临时文件读取失败（磁盘错误、文件移除、权限）时静默丢弃——race 以 'download' + null buffer 解析，guard（85）跳过，落到 Case 3 而无原因记录。违反空 catch 规则与业务降级须 warn。非数据丢失（落 Case 3 最终 105 行 throw），故 P2。
- **修复建议**：空 catch 改 `catch (err) { log.warn({ module: 'BrowserDownload' }, ...) }` 再 resolve()。
- **关联原则**：错误处理

#### P2-19. BrowserDownload 即使非 PDF HTML 页已完全加载仍等满超时
- **文件:行**：`src/Providers/Download/BrowserDownload.ts:57-89`
- **根因**：page.goto 解析后，Case 1（content-type 非 pdf/octet-stream）跳过，无条件进入 `Promise.race([downloadDone, sleep(timeoutMs)])`（80-83）。普通 HTML 落地页从不触发 download 事件，只能经 sleep(timeoutMs) 解析——满 timeoutMs 流逝才跑 Case 3（findPdfLinkInPage）。
- **影响场景**：每篇 Browser-provider URL 解析为非下载 HTML 落地页（带内嵌 PDF 链接的常见情况）都付出整个 timeoutMs（30-60s）死等才尝试 iframe/meta/link 提取，急剧抬高 per-paper 浏览器下载延迟。
- **修复建议**：导航已完成后，用短 grace window（2-3s）赛跑 download 事件而非满 timeoutMs；满 timeoutMs 仅留给 page.goto 与 Case-3 PDF 导航。
- **关联原则**：第一原则 #14（性能陷阱）

#### P2-20. EasyScholar 成功路径手拼 9 个 rank 字段而非 schema.parse —— 禁止的手动拼装 + #58 潜在丢失点
- **文件:行**：`src/Providers/Metadata/EasyScholar.ts:75-88`
- **根因**：`const raw = body.data.officialRank?.all;` 后手动重建 `const rank: EasyScholarRank = { sciif: raw["sciif"], ... }`（9 字段），从不经 `easyScholarRankSchema.parse(...)`（该 schema 已声明这 9 个 `.optional()` 字段）。
- **影响场景**：禁止模式"手动对象拼装不过 schema.parse"。#58 潜在静默丢失：未来给 easyScholarRankSchema 加字段（新分区/zone）将保持空，除非也编辑此手维护 pick-list——提取点成静默丢失陷阱。当前无丢失。
- **修复建议**：替换为 `const raw = body.data.officialRank?.all; if (raw == null) return null; return easyScholarRankSchema.parse(raw);`。
- **关联原则**：教训 #58、类型安全禁止模式 #8

#### P2-21. OCR providers content_list 解析与 LLM/ML usage 双重转换（合并 PROV-2 ml + PROV-3 ml + SW-TYPE-1..4,8）
- **文件:行**：`src/Providers/Embedding/{OpenAICompatible.ts:95-96, VLLMMessages.ts:110-112}`；`src/Providers/Reranker/{OpenAICompatible.ts:88-89, VLLMScore.ts:97-99}`；`src/Providers/LLM/{OpenAI.ts:63,92,146, Anthropic.ts:153,156}`
- **根因**：所有这些响应 schema `.passthrough()` 但省略 `usage` 键，解析后用 `const raw = parsed as unknown as Record<string, unknown>; const usage = raw.usage as Record<string, number> | undefined;` 读 usage——禁止的 `as unknown as T` 双重转换 + Record 替代真实类型，外部数据不过 schema。
- **影响场景**：仅 token usage 遥测：provider 返回非标准 usage 形状（如字符串值）→ 静默 undefined/NaN 计数而非验证错误，可能在成本算术中 NaN 传播。向量/分数本身已验证+计数检查，无功能/检索影响。一致的 4-6 文件反模式应一并修。
- **修复建议**：给每个 schema 加 `usage: z.object({ prompt_tokens: z.number().optional(), total_tokens: z.number().optional() }).passthrough().optional()`，读 `parsed.usage?.prompt_tokens ?? parsed.usage?.total_tokens ?? 0`，删全部转换。Anthropic 直接镜像其 streaming 路径的 `resp.usage.cache_read_input_tokens != null` 直访（59-60 已证明字段在类型上）。
- **关联原则**：类型安全禁止模式 #1/#2

#### P2-22. OpenAI-compatible reranker 静默用 score 0 填充缺失 document（无计数验证）
- **文件:行**：`src/Providers/Reranker/OpenAICompatible.ts:84-87`
- **根因**：`const scores = new Array(documents.length).fill(0); for (const r of parsed.results) { if (r.index < scores.length) scores[r.index] = r.relevance_score; }`——无 `parsed.results.length === documents.length` 检查。对比 VLLMScore.ts:90-95 在不匹配时抛错。消费者计数 guard（Reranker.ts:34 `scores.length !== valid.length`）因数组预填到 documents.length 而恒过。
- **影响场景**：provider 上限 results 或遵守更小 top_n 时，被省略的 document 保持 score 0 静默沉底——消费者计数检查永远检测不到（数组恒为 documents.length 长）。合法相关段落被静默从证据/blending 丢弃。VLLM 兄弟路径已 guard（#56 不一致）。
- **修复建议**：解析后验证 `parsed.results.length === documents.length`，不匹配抛 ProviderError（镜像 VLLMScore.ts:90-95）；或初始化为 NaN 显式处理未评分 doc 使部分响应响亮失败。
- **关联原则**：教训 #56、第一原则 #11

#### P2-23. LLM stream/streamHistory 在 abort & timeout 时静默返回而非抛 AbortError
- **文件:行**：`src/Providers/LLM/{Anthropic.ts:80,100; OpenAI.ts:57,87; Gemini.ts:55,79}`；`index.ts:78-109`
- **根因**：每个 generator 在 for-await 循环顶部 `if (signal != null && signal.aborted) return;`——abort 时 `return`（停止 yield）而**不抛**。index.ts:85-86 把 timeout 子信号并入 combined signal，故 mid-stream timeout 也被同样吞。simple-streaming 路径无 timeout-detection guard（仅 chatWithTools 在 index.ts:142 有）。
- **影响场景**：simple-streaming 路径 abort 端到端传播破坏：落在同步循环体的取消/超时静默返回而非抛 AbortError/TimeoutError。下游 Writer 用退化的 5-section minimal outline 继续被取消的工作（Writer.ts:226-235），QueryPlanner 浮现误导的 'invalid JSON' 而非干净取消。窗口较窄：abort 落在等待下一 chunk 时（长流常见）SDK iterator 会 reject 并经 wrapLlmError 正确保留 AbortError；静默路径仅在 signal 在 yielded chunk 与下次 guard 之间翻转时触发。
- **修复建议**：generator 检测 signal.aborted 时抛 AbortError（`const e = new Error('aborted'); e.name='AbortError'; throw e;`），让 streamChat catch + wrapLlmError 保留；或在 chatComplete/streamChat 循环后做 index.ts:142 式 timeout-检查。
- **关联原则**：教训 #23-26

#### P2-24. chatWithTools 重试在每次 attempt 重新经 onText/onReasoning 流式输出，重复实时 SSE 输出
- **文件:行**：`src/Providers/LLM/index.ts:123-158`；`AgentLoop.ts:320,324`
- **根因**：整个流式适配器调用（增量触发 onText/onReasoning）在 withRetry 闭包内（attempts:3）。AgentLoop.ts:320-324 把 onChunk/onReasoning 绑定到 `emit('dr_agent_text'/'dr_agent_thinking')`。attempt 1 流式部分 prose 后抛错（瞬时 500/ECONNRESET/超时）→ 重试，attempt 2 从头重流，失败 attempt 的 delta 作为额外 dr_agent_text/dr_agent_thinking 事件发出。
- **影响场景**：任何重试触发于流式 provider 的瞬时 mid-stream 失败上时，前端实时视图与 CLI --verbose 显示该步骤重复/乱码的流式 prose。最终 resp.text 来自成功 attempt 正确，持久化输出不受影响。
- **修复建议**：按 attempt 缓冲流式 chunk，仅在 attempt 成功后 flush onText/onReasoning；或传一个失败时丢弃的 wrapper callback（并发 'retry' 标记让前端重置 in-progress 缓冲）。
- **关联原则**：llm-agent-loop

### Services — Ingestion

#### P2-25. AbortError 在 pMap 后被吞进 'failed' 结果 —— 取消被误报（#26）
- **文件:行**：`src/Services/Ingestion/IngestionPipeline.ts:174-185`
- **根因**：pMap `{ stopOnError: false }`，per-item catch（174-182）把任何错误转 `{ status:"failed", error }`。abort 时 BaseStep.run 抛 StepCancelledError，runFullTextPath/runPdfOcrPath re-throw（418/494），pMap 后（187-245）**无** AbortError/StepCancelledError 扫描 re-throw。
- **影响场景**：用户取消 `POST /api/papers/upload` 时，in-flight 论文浮现为 status:'failed' 而非取消。Papers.ts:478 对用户取消调 `logOperation('Ingestion','error')`，TaskRegistry executor .catch 只抑制抛出的 AbortError——既然啥也没抛，取消的运行被报告为正常完成带 failed 结果。
- **修复建议**：pMap 后加 `if (config?.signal?.aborted) { const e = new Error('Ingestion aborted'); e.name='AbortError'; throw e; }`；同样 guard 应用于 acquirePapers/processPaper（AcquisitionPipeline.ts:96-101）。
- **关联原则**：教训 #26

#### P2-26. OCR abort 抛通用 Error('OCR aborted') name='Error'；race 模式失去 abort 语义
- **文件:行**：`src/Services/Ingestion/OCR.ts:49,100,77-85`
- **根因**：49（race pre-flight）与 100（fallback loop）都 `throw new Error("OCR aborted")`——name 仍 'Error'。对比 DownloadDispatch.ts:46-50 正确设 'AbortError'。race 模式（73-85）Promise.any 仅全 reject 时以 AggregateError reject，catch（79）转 ServiceUnavailableError 而**不先**检查 signal?.aborted，故 race 模式用户取消浮现为 ServiceUnavailableError。
- **影响场景**：abort 命名与代码库其余不一致。App.ts:125 用 `err.name === 'AbortError'` 返回 499，'OCR aborted' 落到 500 catch-all。Retry.ts:10 仅排除 name==='AbortError'，若 parsePdf 被 withRetry 包裹则取消的 OCR 可能重试 3 次。当前 pMap 路径下错误被吞进 'failed' 先于到 App.ts，故 500 场景潜伏。
- **修复建议**：两处 throw 设 `err.name = 'AbortError'`；race() Promise.any reject 后（82 前）加 signal?.aborted 检查抛 name='AbortError' 的错误。
- **关联原则**：教训 #23-26

#### P2-27. Work 按 batch 标记 embeddingStatus='ready' —— mid-paper embed 失败时部分嵌入的论文存活
- **文件:行**：`src/Services/Ingestion/EmbeddingWriter.ts:200-203`
- **根因**：一个 batch 成功写 LanceDB 后，`db.update(works).set({ embeddingStatus: 'ready' }).where(inArray(works.id, embeddedWorkIds)).run()` 标记该 batch 每个 workId 'ready'。论文 pendingEmbeddings 作为一个 pushBatch 进 BoundedQueue，runEmbedFlusher 按 flushSize(=64) 跨所有论文混合 embedding 排空。>64 可嵌入 view 的论文跨多 batch，batch 1 成功即在 batch 2..N 前标记 work 'ready'。embedFailed 清理（217-222）只把 `status !== 'ready'` 的 work 加入 failedWorkIds——已 'ready' 的不清理。
- **影响场景**：embed provider 在同论文后续 batch 失败 → runEmbedFlusher 抛错 → 关队列 → embedFailed=true → 清理跳过已 'ready' 的 work。嵌入不完整的论文被当作完全索引，静默退化该论文语义召回，无错误浮现。触发需论文 >64 可嵌入 view（20+ 页论文常见）+ provider mid-paper 失败。
- **修复建议**：追踪 per-work view 计数，仅当一个 work 所有 pending view 写完（per-workId pending 计数归零）才设 'ready'；或 embedFailed 清理路径比对每个 work 的 LanceDB 向量数与 retrieval_views(embeddable) 数再信任 'ready'。
- **关联原则**：正确性（部分写入）

#### P2-28. maybeRebuildIndex 中的 TOCTOU 竞态 —— 并发 HNSW createIndex 可破坏索引
- **文件:行**：`src/Services/Ingestion/EmbeddingWriter.ts:227-258`
- **根因**：maybeRebuildIndex 先 `if (_indexRebuildInProgress) return;`（228），然后 await getLanceDb/tableNames/openTable/listIndices/indexStats（5 个 await）**之后**才设 `_indexRebuildInProgress = true`（245）并 createIndex（251）。batchEmbedChunk 在释放 lanceWriteLock 后 fire-and-forget `maybeRebuildIndex().catch(...)`（208）。原子 guard acquireIndexBuildLock()（217-221）存在但此处未用；createIndex 在 lanceWriteLock 外运行。
- **影响场景**：两个并发 embed flusher（后台 DR 运行与交互 upload 重叠）可都通过 228 行 guard 再都 createIndex → HNSW 索引损坏/浪费 CPU。需 2+ ingestion 管线并发（可达）。
- **修复建议**：228 行替换为 `if (!acquireIndexBuildLock()) return;`，删 245 冗余 set，finally 包裹整个 body 调 releaseIndexBuildLock()。
- **关联原则**：并发安全

#### P2-29. 媒体目录清理路径与 extractor 输出不匹配 —— 失败入库时孤儿媒体泄漏（前提漂移）
- **文件:行**：`src/Services/Ingestion/Ingestion.ts:375`
- **根因**：cleanupFailedWork 计算 `mediaDir = \`data/media/${basename(filePath).replace(/\.pdf$/i, "")}\``（375），filePath 是原始下载路径（`online-<ts>-...pdf` / `<uuid>-<name>.pdf`）。但 extractor 按 contentHash 写媒体（LocalExtractor.ts:772 `join(DATA_DIR, 'media', contentHash)`，parsePdf 收到 canonicalPath=`data/papers/<sha256>.pdf`）。清理 key（下载路径 basename）永不等于写入 key（contentHash）。清理 root 也硬编码相对 `data/media` 而 DATA_DIR 可配置。
- **影响场景**：rmSync 目标一个从未创建的目录 → 失败入库前提取的媒体图片永不删除，随时间在失败入库上泄漏磁盘。CITEMINE_DATA_DIR 非 cwd 时清理 root 也错。contentHash 已传给 cleanupFailedWork（用于 346-348 文件删除）但未用于媒体目录。
- **修复建议**：从已有的 contentHash 派生媒体目录并根于 DATA_DIR：`join(DATA_DIR, 'media', resolvedHash)`；仅在无 hash 时回落 filePath-basename 方案。
- **关联原则**：第一原则 #20（前提漂移）

### Services — Query / DeepResearch

#### P2-30. 模块级 searchLibraryCache 未按 query/run scope —— 一个 run 的 finally 清掉并发 run 的缓存，key 跨 query 可碰撞
- **文件:行**：`src/Services/Query/DeepResearch/Tools.ts:646-694`；clear 调用 `Orchestrator.ts:300`
- **根因**：`searchLibraryCache = new Map()`（646）是模块级单例。缓存 key（659-665）为 `query|paperIds|topK|allLibraryIds|filters`，**不含 queryId 或 DR libraryId**。clearSearchLibraryCache() 清整个 map，在 deepResearchExecute finally（Orchestrator.ts:300）及 ingest/add/remove 时调用。allLibraryIds 每 run 从 listLibraries() 算一次，多数 library 跨 run 共享。
- **影响场景**：(1) run A 完成的 finally clearSearchLibraryCache() 清掉 run B 的 in-flight 缓存项——性能回归（重跑 localRetrieval + batchGetPaperMetadata）。(2) 潜在跨 query 结果共享：run B 对同 library 集发相同 query 串可收到 A 缓存的 RetrieveResult[]（按引用共享）。多由 per-run DR library id 与结果确定性缓解。
- **修复建议**：按 DR run scope 缓存（存于 ToolContext 或 per-queryId Map），finally 只清当前 run 项；或缓存 key 含 queryId 且 clearSearchLibraryCache(queryId) 只删该前缀。
- **关联原则**：第一原则 #9、并发安全

#### P2-31. auditEvidenceCoverage.unmatchedCitations 恒为 0 —— 组装后"未匹配引用"警告是死代码
- **文件:行**：`src/Services/Query/DeepResearch/Writer.ts:776-792`
- **根因**：auditEvidenceCoverage 用 `bodyText.matchAll(/\[ctx-[a-f0-9-]+\]/g)`（784）计 ctx 标签，在 171 行以组装后的 fullReport 调用。assembleReport 已经 remapCitations（732-737）把每个 `[ctx-xxx]` 转成 `[N]` 或剥离，cleanAbstract（690）移除 abstract 的 ctx 标签。故 fullReport 中无 `[ctx-xxx]` 幸存 → unmatchedCitations 恒为 0，警告（178-182）永不触发。
- **影响场景**：用于引用映射失败的可观测性（被组装静默丢弃的 ctx 标签——正是 DR 要控制的幻觉/未匹配引用问题）永不触发，运维/开发者得不到警告。无错误报告输出（组装已正确剥离）。
- **修复建议**：对**组装前**文本（仍含 [ctx-xxx] 的 writtenSections/abstract）计未匹配引用数（复用 runHardChecks 的 471-477 计算），或让 assembleReport 返回剥离/未匹配标签数喂给 audit。
- **关联原则**：教训 #51

#### P2-32. Evaluator coverage/gaps 以 todo item ID 而非 sub-question 文本为 key —— gaps[].subQuestion 命名错误并把 item id 喂进 re-decompose
- **文件:行**：`src/Services/Query/DeepResearch/Evaluator.ts:80-108`
- **根因**：evaluatorTodoOutputSchema 无 subQuestion 字段，extractEvaluation 用 `item.id` 作标识：`gaps.push({ subQuestion: item.id, reason })`（84/104）。字段名 subQuestion 实存 todo item id。下游 gap 列表打印进 redecompose prompt（Orchestrator.ts:473）并映射为搜索 query（502-504 `searchQueries: [g.subQuestion]`）。
- **影响场景**：若 Evaluator LLM 用短/数字 todo id（'1','sq-2'），gap 的 round-2 re-decomposition 字面搜索 '1'/'sq-2' 而非真实 sub-question，产生无意义后续研究任务。round-2 研究质量静默依赖 LLM 选描述性 todo id。
- **修复建议**：给 evaluatorTodoOutputSchema 加 required `subQuestion` 字段让 Evaluator per manage_todo(check) 发出，coverage/gaps 以真实 sub-question 文本为 key；或从匹配的 researcherTodoOutput/coordinator task 查 sub-question 而非用不透明 item id。
- **关联原则**：教训 #51（命名匹配语义）、第一原则 #20

#### P2-33. ResearchStatus 构造硬编码 keyPaperIds:[]/openQuestions:[] 尽管 researcher todo 输出含 paperIds —— 字段完整度契约缺口（#56）
- **文件:行**：`src/Services/Query/DeepResearch/ResearchAgent.ts:45-52`
- **根因**：runResearchAgent 返回 `{ ..., keyPaperIds: [], summary, confidence, openQuestions: [] }`。researcher per-item todo 输出（researcherTodoOutputSchema）携带 paperIds/keyFindings/gaps，但 runResearchAgent 从不读 `result.todoState.completedOutputs()`，只保 lastResponse.text 作 summary。Orchestrator fallback ResearchStatus（197-204）也硬编码 keyPaperIds:[]。grep 确认这两字段从不被任何消费者读取。
- **影响场景**：潜在 #56 违反：构造路径硬编码空数组给 researcher 结构化输出本可填充的字段，researcher 发现的论文/gap 被静默丢弃。当前无消费者读取故无运行时影响——但任何未来消费者（handoff 优先级、引用种子）读到空数据无错误。
- **修复建议**：从 todoState.completedOutputs() 填充 keyPaperIds（聚合 paperIds）与 openQuestions（gaps），镜像 Evaluator/Coordinator 提取器；或从 ResearchStatus 移除这些字段而非填空数组。
- **关联原则**：教训 #56

#### P2-34. query_filters 持久化丢弃 3 个激活的过滤维度且持久化原始（非 merged）filters
- **文件:行**：`src/Services/Query/QueryRepository.ts:15-29`；`QueryExecutor.ts:90-92,147`
- **根因**：insertQueryFilters 只写 minYear/maxYear/minCitationCount/minSourceQuality/minImpactFactor/maxSciQuartile/excludeWarned/excludeRetracted。query_filters 表（Schema.ts:166-178）无 includePaperTypes/excludePaperTypes/languages 列，但 queryFiltersSchema 定义了这三个且 applyFiltersWithMeta 主动过滤（LocalRetrieval.ts:546-585）。另外 QueryExecutor.ts:90 用**原始** filters 调 insertQueryFilters，在 147 行 mergedFilters 计算**之前**——planner 建议的实际生效 filter 从不持久化。
- **影响场景**：用 paper-type/language filter 的搜索运行时正确但持久化时静默丢失，getQueryWithContexts/listQueries 无法忠实复现/展示实际生效的 filter，query-reload UI 显示不完整 filter 集。planner 建议的 filter（"只看顶刊"→minSourceQuality）也从不记录。
- **修复建议**：给 query_filters 加 include_paper_types/exclude_paper_types/languages 列（Schema.ts + Seed.ts），insertQueryFilters 持久化它们，并用 mergedFilters（merge 后）调用而非原始 filters；或明确文档化只存子集及原因。
- **关联原则**：教训 #56

#### P2-35. ftsSearchMulti 可同步抛错，绕过 localRetrieval 中的 Promise.allSettled 降级
- **文件:行**：`src/Services/Query/LocalRetrieval.ts:92-95`；`:206`
- **根因**：`Promise.allSettled([ Promise.resolve(ftsSearchMulti(...)), ... ])`——参数 ftsSearchMulti(...) 在 Promise.resolve 包裹前同步求值。ftsSearchMulti 内 `const stmt = sqlite.prepare(\`...JOIN retrieval_views_fts...\`)`（206）在任何 try/catch 外（per-phrase try/catch 仅在循环内 236/251）。prepare 抛错传播出同步调用、先于 Promise.resolve，逃逸 allSettled。
- **影响场景**：空 DB 上 retrieval_views_fts 尚未创建（教训 #61），或畸形 JOIN，sqlite.prepare() 同步抛错。预期的"ANN fulfilled、FTS rejected → 降级 ANN-only"路径（96-103）从不到达，localRetrieval 整体抛错。影响 MCP search/library 与 online/hybrid re-retrieval。
- **修复建议**：把 FTS 调用延入 promise：`(async () => ftsSearchMulti(...))()`，使同步抛错被 allSettled 捕获；或 ftsSearchMulti 内的 sqlite.prepare() try/catch console.warn 返回 []。
- **关联原则**：错误处理、教训 #61

#### P2-36. per-work 多样性 cap 在 reranking 前淘汰候选，违背 score-only-mid-pipeline 原则
- **文件:行**：`src/Services/Query/CandidateFusion.ts:4,39-45`
- **根因**：`MAX_PER_WORK = 2`，`for (const c of sorted) { if (count >= MAX_PER_WORK) continue; ... }`。sorted 按 effectiveScore（rerankScore ?? rrfScore）排序，调用点 fuseCandidates(localCandidates)（QueryExecutor.ts:335）时 rerankScore 仍 null，cap 纯按 RRF 分数施加。rerank() 在 348 行之后。
- **影响场景**：一篇论文有 >2 高相关 chunk 时，只有按 RRF top-2 进 reranker，chunk 3+ 在任何语义 reranking 前被淘汰，即使它们本会 rerank 最高。chunk 密集论文召回被 RRF 信号独占封顶——正是教训 #41-#43 警告的"最终信号前淘汰"反模式。注：QueryExecutor.ts:332-333 注释表明这是有意的成本/多样性权衡。
- **修复建议**：把 MAX_PER_WORK cap 移到 rerank+blendAndSort **之后**（最后一次截断，#41-#43）；或 rerank 所有 objectId-dedup 候选再对 post-blend 排序施 cap。若为 reranker 成本保留 pre-rerank cap，在 CLAUDE.md 记录为对 #41-#43 的显式接受例外。
- **关联原则**：教训 #41-#43

### Routes / DB

#### P2-37. Schema.ts libraries 表缺少 Seed.ts 中存在的 zoteroSyncVersion 列（Schema/Seed 漂移）
- **文件:行**：`src/DB/Schema.ts:6-13`；`src/DB/Seed.ts:63,70`；`src/Services/Zotero.ts:388,395`
- **根因**：Seed.ts 创建该列两次（CREATE TABLE 63 + ALTER 70），但 Drizzle libraries 定义（Schema.ts:6-13）无 zoteroSyncVersion。Drizzle 看不到列，Zotero.ts 被迫用裸 SQL `sqlite.prepare("SELECT zotero_sync_version FROM libraries WHERE id = ?")`（388）与 UPDATE（395）+ inline schema。
- **影响场景**：schema-of-record（Schema.ts）与真实 DB 偏离，Drizzle 查询永不能触及该列，强制 Zotero sync version 的无类型裸 SQL workaround。违反 #10（Schema.ts 与 Seed.ts 同步）。当前无运行时失败因 Zotero.ts 已绕过。
- **修复建议**：给 libraries 表加 `zoteroSyncVersion: integer("zotero_sync_version")`，把 Zotero.ts 的裸 sqlite.prepare 读写替换为类型化 Drizzle select/update。
- **关联原则**：教训 #10

#### P2-38. queries.libraryId 外键缺 ON DELETE CASCADE（依赖手动删除顺序，合并 ROUT-4 + SW-DB-C-3）
- **文件:行**：`src/DB/Schema.ts:141-144`；`src/DB/Seed.ts:177`；`src/Services/Library/Management.ts:117-119`
- **根因**：queries 是 libraries 的子表，`libraryId ... .references(() => libraries.id)` 无 `{ onDelete: "cascade" }`，Seed.ts:177 同样无 cascade。PRAGMA foreign_keys=ON。deleteLibrary 仅因事务内先删 queries（Management.ts:117）才成功。所有兄弟子表（library_works/evidence_objects/query_filters/contexts/media/dr_events/paper_references）都用 CASCADE，queries.libraryId 是唯一例外。
- **影响场景**：任何未来/替代路径删 libraries 行而不先删 queries 命中 FK 约束失败并中止。正确性依赖隐藏的调用者约定（删除顺序）而非 schema 强制——DB 层的 #59 气味。
- **修复建议**：给 Schema.ts 与 Seed.ts 的 queries.libraryId 加 ON DELETE CASCADE，之后 deleteLibrary 的手动 tx.delete(queries) 变冗余可删。
- **关联原则**：教训 #10、#59

#### P2-39. References route 缓存路径硬编码 citationCount/abstract/isOpenAccess，与 API 路径偏离
- **文件:行**：`src/Routes/Papers.ts:105-133`
- **根因**：缓存 references 路径强制 `citationCount: null, isOpenAccess: false, abstract: null`（113-118 + 129-131），而新鲜 S2 路径返回真实值（176-178）。两路径返回相同响应形状。paper_references（Schema.ts:270-292）确无 citation_count/abstract/is_open_access 列。
- **影响场景**：新鲜取的 reference 显示真实引用数/摘要；同一 reference 缓存后再取静默显示 citationCount=null/abstract=null/isOpenAccess=false。MCP get_references 消费这些（formatRefList 显示 `${p.citationCount ?? 0} cit`），同篇论文缓存后渲染 '0 cit'。依赖缓存状态的非确定性退化。
- **修复建议**：为缓存 refs 取 citationCount/abstract（join candidate metadata 或经 DOI/s2Id 重解析 S2），或让两路径都返回 null 使行为一致；在 cachedReferenceSchema 文档化 paper_references 不持久化这些。
- **关联原则**：教训 #56、第一原则 #13

#### P2-40. Media route 直接 db.* 查询，绕过 Service/Repository 层（合并 SW-DB-C-2 + SW-ARCH-6）
- **文件:行**：`src/Routes/Media.ts:5,7,52`
- **根因**：Media.ts:5 `import { db }`、7 `import { media }`、52 `const row = db.select().from(media).where(eq(media.id, id)).get();` 在 GET handler 内。无 Media service/repository。
- **影响场景**：违反 `Services <- Routes`，Route 越过 Services 直达 DB。media 访问 + path-traversal-guard 逻辑（58-63）无法复用（如 MCP read_paper 媒体解析），不受 Repository 约定覆盖。`.get()` 单行允许免投影，故唯一缺陷是 layering 违反。
- **修复建议**：引入 MediaRepository 暴露 `getMediaById(id)`，Media.ts 调用它；文件服务 + path-traversal 检查留在 route。
- **关联原则**：编排层职责边界

### 前端 —— ⚠️ 已划出范围(前端为 prototype,非正式产品)

> 本小节 2 条(P2-41 / P2-42)及附录 A 中另 4 条 `frontend/` raw 发现**均为纯前端代码 bug,不计入待办**,待前端正式开发时再处理。保留记录仅供将来参考。涉及前端但根因在后端的 bug(如 P1-17 SSE 标度)不在此列、仍需修。

#### ~~P2-41. Timeline 向上滚动虚假抬高"N 条新更新"徽章~~ (已忽略·前端 prototype)
- **文件:行**：`frontend/src/pages/DrPage.tsx:50-56,71-77,169-176`
- **根因**：effect `if (userScrolled) setNewEventsCount((c) => c + 1); else 自动滚到底`，userScrolled 在依赖数组中。handleTimelineScroll 把 userScrolled false→true 设置。effect 在该转变上触发并 +1。重置（76）仅在 atBottom 时跑，故向上滚不清零。
- **影响场景**：用户向上滚动（无新事件）时浮动按钮读"1 条新更新"，计数器混淆"用户滚开"与"新事件到达"。每次滚开 +1（后续滚动 userScrolled 保持 true，React 短路，无更多 +1）。
- **修复建议**：仅在真实新事件到达时 +1：用 ref 记前一 visibleCount，effect 键于 [visibleCount]，若 visibleCount 增加且 userScrolled 为真才 +1；不要键于 userScrolled 翻转。
- **关联原则**：正确性

#### ~~P2-42. 已解决 checkpoint 回执总显示 option[0]，忽略用户实际选择~~ (已忽略·前端 prototype)
- **文件:行**：`frontend/src/pages/DrPage.tsx:296-303`
- **根因**：已解决分支 `已选「{ev.checkpointOptions?.[0] ?? "默认"}」`（300）。父级 resolveCheckpoint 把真实选择存入 chosenOptions Map（66-69），但 TimelineEvent props 只有 `{ event, isResolved, onResolve }`（233），chosenOptions 从不传入（死状态）。
- **影响场景**：用户选非默认 checkpoint 选项（"修改计划"）但回执错误报告 已选「按计划研究」（option[0]）。用户实际决策被静默错误呈现，且 chosenOptions 写而不读。
- **修复建议**：把选中值传入 TimelineEvent（`chosen?: string` prop 源自父级 chosenOptions Map keyed by ev.id），渲染它而非 checkpointOptions[0]。消费或移除 chosenOptions。
- **关联原则**：正确性

---

## P3 — 低优先级 / 约定违反

### 文件大小（合并 ENTR-2 + PROV-3 ocr + SERV-9 + SW-ARCH-10）

#### P3-1. 十二个源文件超过 600 行单文件限制
- **文件:行**：`CLI.ts=1575`、`LocalExtractor.ts=893`、`Tools.ts=845`、`Writer.ts=805`、`AgentLoop.ts=740`、`MCP.ts=712`、`LocalRetrieval.ts=705`、`Operations.ts=698`、`ApiExtractor.ts=680`、`QueryExecutor.ts=674`、`Prompts.ts=667`、`Ingestion.ts=608`
- **根因**：违反"单文件不超过 600 行，单一职责"。CLI.ts（2.6×）混合 serve/library/papers/search/dr/query/zotero/reindex/settings + inline SSE handler；DR 集群（Tools/Writer/AgentLoop/Prompts）集中了项目自己标记为 bug-prone 的 agent loop；多文件把纯函数与编排混置。
- **修复建议**：按职责拆分。优先 CLI.ts（per-command 模块 + thin entry）与 DR 集群；把纯 helper（computeTitleFingerprint/resolveLanguage/几何/markdown 工具）提取到 Lib（#4/#10）；MCP formatters 移 src/MCP/Format.ts。
- **关联原则**：文件与结构、第一原则 #4/#10

### Lib 核心

#### P3-2. ModelCapabilities 无代码层 FALLBACK 层尽管注释与 CLAUDE.md 承诺有 —— `src/Lib/ModelCapabilities.ts:81,103-109`。注释承诺 cache→bundle→FALLBACK，但 ensureLoaded 在两文件缺失时设空 Map 并 warn，无嵌入的 ~12 模型常量。doc/comment 漂移（教训 #51 精神）。**修复**：加承诺的 FALLBACK 常量或更正注释。

#### P3-3. ensureLoaded 把 JSON.parse 结果转为类型形状而无顶层 schema.parse —— `src/Lib/ModelCapabilities.ts:89,121`。`JSON.parse(...) as { data?: unknown[] }`。但有 Array.isArray + per-element safeParse 保护，无崩溃。**修复**：`fileShapeSchema.safeParse`。

#### P3-4. defaultShouldRetry 用 `as` 转换读 retryable 而非结构化窄化 —— `src/Lib/Retry.ts:11`。`(err as { retryable: boolean }).retryable`，而 ApiError 已提供 isApiError/isRetryable。**修复**：`if (isApiError(err) && !err.retryable) return false;`。

#### P3-5. CITEMINE_API_KEY embedding/reranker model-swap guard 目标默认已不用的模型名（死 guard / 前提漂移）—— `src/Lib/Daemon.ts:133,142`。guard 检查 `=== "Qwen/Qwen3-VL-Embedding-2B"`/`"Qwen/Qwen3-Reranker-0.6B"`，但默认是 -8B/-8B，条件永不为真，guard 是死代码。grep 确认 -2B/-0.6B 仅在两个 guard 出现。**修复**：与当前默认对账，删死 swap 或更新目标值，对照 SiliconFlow catalog 核实。

#### P3-6. daemonFetch 把未验证 JSON 响应转为泛型 T —— `src/Lib/DaemonClient.ts:136`（合并 LIB-8）。`(await res.json()) as T`、`undefined as T`（204）。第一方进程低风险。**修复**：daemonFetch 加可选 Zod schema 参数。

#### P3-7. wrapFinalError 的"单一 choke point"注释夸大覆盖 —— `src/Lib/Retry.ts:43-44,85-89`。非 last 非可重试早退抛 raw err 绕过 wrapFinalError；实际良性（仅 AbortError 与已结构化 ApiError）。文档准确性问题。**修复**：收紧注释。

### Lib / Pipeline

#### P3-8. Reindex/upload/zotero 重连丢失早期 progress 事件 —— `src/Lib/Pipeline/TaskRegistry.ts:67-70,115-133`。ring buffer 裁到 last 500，仅 Queries.ts:192 做 DB replay，Reindex.ts:76/Papers.ts:526/Zotero.ts:124 无 DB replay。可观测性退化，无数据丢失。**修复**：镜像 Queries.ts 的 replayFromDatabase 或注释说明 tail-only。

#### P3-9. createObserverSseResponse write-failure .catch 可二次调用 onDisconnect —— `src/Lib/Pipeline/SSE.ts:103-108,127-131`。onAbort 有 `if (disconnected) return` guard，.catch 没有。当前 onDisconnect=detachObserver（幂等），无现存误行为。**修复**：.catch 顶部加 disconnected guard。

#### P3-10. RunningTask.recentEvents event 存为 string，迫使 attachObserver `as` 重新窄化回 SseEventType —— `src/Lib/Pipeline/TaskRegistry.ts:26,122`。无运行时 bug。**修复**：ring-buffer event 字段类型化为 SseEventType。

#### P3-11. PaperFunnel.recordEvidence 无条件覆盖已赋的 death stage（唯一缺 `death == null` guard 的方法）—— `src/Lib/Pipeline/PaperFunnel.ts:288-296`。当前 caller 保持 survived/dropped workId 集不相交故无冲突。潜在。**修复**：`if (chunkCount > 0 && entry.death == null)`。

#### P3-12. 弃用的 createSseResponse（+ SSE_WRITE_ERROR）是未用死代码 —— `src/Lib/Pipeline/SSE.ts:18-70`。所有 route 用 createObserverSseResponse。**修复**：删除。

### Lib 其他

#### P3-13. SSRF host blocklist 漏掉 IPv6 loopback/private/link-local 且依赖字符串前缀（无 DNS 解析检查）—— `src/Lib/UrlValidation.ts:11-22`。只 block `[::1]`，漏 `[fc00::1]`/`[fe80::1]`/`[::ffff:127.0.0.1]`，主机名解析到内网（DNS rebinding）从不被捕。混淆 IPv4 已捕。配合 P1-15 更危险。**修复**：用 net.isIP 解析，reject ::1/::/fc00::/7/fe80::/10/::ffff:0:0/96，主机名在 fetch 时解析验证。

#### P3-14. SplitTransport 丢弃 payload 含 `output:true` 的合法终端日志 —— `src/Lib/SplitTransport.ts:52-55`。`if (chunk.includes('"output":true')) return;` 字符串匹配 raw JSON。当前唯一生产者是 out() 标记，潜伏。**修复**：用防碰撞保留 key（`__citemineOut`）或独立 logger/stream。

#### P3-15. Browser profile dir 忽略 CITEMINE_DATA_DIR 用 Windows-only LOCALAPPDATA + cwd-相对 fallback —— `src/Lib/Browser.ts:4`。`process.env.LOCALAPPDATA ?? path.resolve("data")`，macOS/Linux 落 cwd-相对，CF cookie profile 跨启动落不同目录失去 session 连续性。**修复**：用共享 DATA_DIR。

#### P3-16. Logger 动态 import pino-roll —— 单一文档例外（Browser.ts patchright）外的动态 import —— `src/Lib/Logger.ts:32`。`await import("pino-roll")`，违反"禁止动态 import（除 patchright）"，加重 SEA 打包难度。HtmlContentExtractor.ts:57 defuddle 同类。**修复**：静态 import 或更新 CLAUDE.md 例外列表。

#### P3-17. htmlTableToMarkdown 用 any + 不安全转换重实现 DOM 遍历而非复用 HtmlParser 的 linkedom wrapper —— `src/Lib/ObjectProjection.ts:115-137`（合并 SW-TYPE-9）。`const getRow = (tr: any)`、`cell.textContent as string`、多个 eslint-disable。无错误输出（cell 默认 ''）。**修复**：把表遍历移入 HtmlParser.ts（已拥有 linkedom 边界）导出类型化 helper。

#### P3-18. EmbeddingTableRouter（Lib/ 模块）持有可变全局状态并直接 db.* —— `src/Lib/EmbeddingTableRouter.ts:9-10,30,40`。模块级 `let _writeTable`/`_readTable` + `db.update(settings)`/`db.select`，违反 Lib=纯 + 编排用 Repository。功能正确。**修复**：把 settings 读写移到 Settings/Repository 或重定位到 Services/Ingestion，Lib 留纯名称派生 helper。

### Providers — Search / FullText / Download / Metadata / OCR / ML

#### P3-19. parseInt 无 radix 于 S2 browser year 解析 —— `src/Providers/Search/SemanticScholarBrowser.ts:99`。`parseInt(r.year.text)`，108 行有 NaN guard。良性。**修复**：`parseInt(..., 10)`。

#### P3-20. GoogleScholar 适配器注册为激活 provider 尽管文档化为永久禁用且不可靠 —— `src/Providers/Search/GoogleScholar.ts:21-40,155-163`。ProviderRegistry.ts:197 注册，Settings.ts:537 默认禁用（空数组）。用户启用时跑已坏 scraper 挂到超时。无 fail-fast warn。**修复**：启用时 console.warn 或标 experimental。

#### P3-21. 数字与命名 XML 实体 clean() 先解 `&amp;` 导致双重解码 —— `src/Providers/FullText/ApiExtractor.ts:76-85`。`&amp;lt;` → `&lt;` → `<` 双解码。罕见。**修复**：`&amp;` 最后解，或单遍 decoder（同 P2-14）。

#### P3-22. Elsevier API 路径硬编码 references: [] 而 Springer 填充 references —— 不一致字段完整度契约（#56）—— `src/Providers/FullText/ApiExtractor.ts:443`。当前入库消费 markdown 不含 references，潜在。**修复**：实现 Elsevier reference 提取或两路径一致省略并文档化。

#### P3-23. 解析的 XML 类型为 Record<string,unknown>（XmlNode）带普遍 `as` 转换无 schema 验证 —— `src/Providers/FullText/ApiExtractor.ts:20,89,292`。访问 helper 防御性 typeof 检查故无崩溃。任意递归 JATS/Elsevier XML 的完整 Zod 不实际。**修复**：把转换限于 helper 边界，文档化宽松类型 XML 例外。

#### P3-24. headCheckPdfUrl 在 URL 验证与网络失败时返回 true 无 console.warn —— `src/Providers/Download/FetchDownload.ts:30-34,48-50`。两个 `catch { return true; }` 仅注释无 log。无 SSRF（下载路径独立重验）。**修复**：两 catch 加 log.debug/warn。

#### P3-25. findPdfLinkInPage meta-refresh 分支可产生相对 URL 在 validateDownloadUrl 抛错，杀死 Case-3 fallback —— `src/Providers/Download/BrowserDownload.ts:92-94,117-120`。meta 分支返回 raw regex 捕获（可相对），`new URL(url)` 无 base 抛错。DOM `.src`/`.href` 分支已绝对。窄。**修复**：evaluate 内 `new URL(match[1].trim(), document.baseURI).href`。

#### P3-26. OpenAlex User-Agent 在 contactEmail 空时回落到捏造的 dev@example.com —— `src/Providers/Metadata/OpenAlexSource.ts:58`。空 string 默认 + `|| "dev@example.com"`，每个未配置 install 共享伪联系人。**修复**：空时省略 mailto。

#### P3-27. ingest_papers candidate-mapping key 对无 DOI 同标题论文碰撞（已承认 TODO，未追踪）（合并 ENTR-9 + ROUT-12）—— `src/Routes/Papers.ts:293-294,327`。`candidateIdMap.set(paper.doi ?? paper.title, candidateId)`，max 3/call。碰撞时失败误归到错误 candidateId。inline TODO 无追踪条目违反"无未追踪 TODO"。**修复**：按 candidateId↔paper 关系/数组索引为 key；或加 CLAUDE.md 追踪条目。

#### P3-28. Online OCR providers 把图片写到 process.cwd()/data/media，忽略 CITEMINE_DATA_DIR —— `src/Providers/OCR/GlmOcr.ts:207-210`、`PaddleOCR.ts:176-179`、`MinerU.ts:264-265`。LocalExtractor.ts:772 正确用 DATA_DIR。CITEMINE_DATA_DIR 分歧（打包部署）时图片落 cwd 外。也按 PDF basename 而非 contentHash 易碰撞。**修复**：三处改 `join(DATA_DIR, "media", ...)`，考虑按 content hash。

#### P3-29. Watermark line-filter 应用于 table 内容可静默删除表行 —— `src/Providers/OCR/PostProcessor.ts:162-194,211-221`。removeWatermarks 从 `type === 'text' || 'table'` 行 seed 检测并从两者移除，跨页续表的重复数据行（归一化匹配水印）被静默删除，破坏列数/丢数据行，无 warn。窄边界（同归一化行 ≥max(3, 15%页) 且在表内）。**修复**：移除限于 `type === 'text'` 或跳过 markdown 表行（`line.trim().startsWith('|')`）。

#### P3-30. markdownToRegions 可在缺 `</table>` 时把整个文档剩余吸进一个 table region —— `src/Providers/OCR/MarkdownToRegions.ts:84-89,110-115`。`<table` 进入收集模式后每行无条件 push，唯一退出是 close 标签，无 max-length guard。畸形/截断 provider markdown 触发。下游 ObjectProjection 限大小但 mis-typed 为 table 丢 prose。**修复**：限收集行/字符数，超 cap 放弃 table 模式重发为 text，或下个 heading 关表。

#### P3-31. GLM-OCR 与 PaddleOCR withRetry shouldRetry 不排除 AbortError（signal 穿透前潜伏）—— `src/Providers/OCR/GlmOcr.ts:62-70`、`PaddleOCR.ts:32-40`。返回 true 对 AbortError。当前因 P1-12 无 signal 到达故潜伏，P1-12 修后变真。MinerU ZIP-download withRetry 无 shouldRetry 同类。**修复**：predicate 首句 `if (err.name === "AbortError") return false;`，与 P1-12 一并修。

#### P3-32. markdownToRegions doc 注释声称拆分 oversized region，实际不做 —— `src/Providers/OCR/MarkdownToRegions.ts:5-8`。实际拆分在 ObjectProjection.ts:6,9-36（MAX_REGION_CHARS=3000）。无功能 bug。**修复**：更正注释。

#### P3-33. OpenAI reasoning 字段经 Record<string,unknown> 替代转换读取（无宽松 schema）—— `src/Providers/LLM/OpenAI.ts:130-131`。`delta?.reasoning_content ?? delta?.reasoning) as string`，off-spec vendor 扩展。防御性读。**修复**：宽松 passthrough schema。

#### P3-34. Gemini 消息转换用 Record<string,unknown> part 数组与多个 Part 转换而非类型化 content —— `src/Providers/LLM/Gemini.ts:13,17,121,127-129,151-152`。SDK 暴露类型化 Content/Part。无运行时失败。**修复**：用 SDK Content/Part 类型。

#### P3-35. 用非对象工具调用参数 replay history 在消息转换内抛错，永久失败 agent turn —— `src/Providers/LLM/{Anthropic.ts:22, Gemini.ts:18}`。`toolArgsSchema.parse(JSON.parse(jsonrepair(tc.arguments)))` 要求对象，非对象抛错且 withRetry 每次重 parse 同毒化 history。OpenAI.ts:16 传 raw 不重 parse（#56 不一致）。正常 in-process 路径存 JSON.stringify(object) 故罕见。**修复**：用 safeParse 回落 `{}` + log.warn。

### Services — Ingestion / Query / Online / Library

#### P3-36. JSON.parse(emb.metadata) as { imagePath?: string } —— 外部/DB 数据转换无 schema.parse（合并 SERV-4 ingestion + SW-TYPE-7）—— `src/Services/Ingestion/EmbeddingWriter.ts:112`。禁止模式 #4。内部 round-trip + null guard 故潜在。**修复**：`visualMetaSchema.parse(JSON.parse(...))`。

#### P3-37. cleanupLanceDbForWorks inArray 未分块 —— 大 Zotero 失败时违反 999-param 不变量（#10-14）—— `src/Services/Ingestion/EmbeddingWriter.ts:269-274`。Zotero 导入未 cap workIds，后续 LanceDB delete 已分块 500。真实崩溃阈值 32766，故潜伏。**修复**：分块 500。

#### P3-38. AcquisitionPipeline（编排）直接 db.* 写 library_works 而非 Repository（合并 SERV-8 ingestion + SW-ARCH-5）—— `src/Services/Ingestion/AcquisitionPipeline.ts:137`；另 `Operations.ts:540,543`、`Zotero.ts:172,322,371,388,395`。junction insert 在三处内联重复；Zotero 裸 SQL 绕过 Drizzle 类型安全。文件自身注释（229）证明约定已知却不一致应用。**修复**：加 `tagWorkToLibrary`/`workExists` 到 Repository，Zotero 移到 ZoteroRepository 类型化 Drizzle。

#### P3-39. ingestFromFullText contentHash 忽略 markdown —— markdown 入库的论文可被误 dedup —— `src/Services/Ingestion/Ingestion.ts:243-245`。hash=`abstract + sections.text`，但入库优先 markdown（274-277）。markdown-only 提取 abstract='' sections=[] 都 hash sha256('')。HTML/Defuddle 论文窄路径。**修复**：markdown 为源时 hash markdown。

#### P3-40. computeTitleFingerprint 纯函数住在编排 Service，迫使 Lib/Pipeline/PaperFunnel.ts 从 Services 导入（反向边）—— `src/Services/Ingestion/Ingestion.ts:558`；`PaperFunnel.ts:1,79`。纯函数（createHash + 字符串归一化）住 Service，PaperFunnel（Lib）反向导入。**修复**：移到 Lib（如 Lib/TitleFingerprint.ts），重指 Ingestion.ts 与 PaperFunnel.ts 导入。

#### P3-41. Expanded ANN .catch 吞 AbortError 并发误导 'failed' 警告 —— `src/Services/Query/QueryExecutor.ts:198-204`。无 `if (signal?.aborted) return []` guard（对比 112-118 early-ANN catch 有）。abort 在 334 行 ctx.checkAbort 恢复故功能正确，仅 log/trace 误归。**修复**：catch 首行加 abort guard。

#### P3-42. 死导出：applyFilters 与 bestViewPerObject 导出但从不被导入 —— `src/Services/Query/LocalRetrieval.ts:125`；`CandidateFusion.ts:7`。grep 仅定义/导出无导入。**修复**：删除。

#### P3-43. 期刊质量过滤静默放行 quality 缓存中缺失的论文 —— `src/Services/Query/LocalRetrieval.ts:588-601`。`if (needsJq && work.journal != null) { if (jq != null) {...} }`——journal 不在 jqMap 时跳过 minImpactFactor/maxSciQuartile/excludeWarned。与 citationCount 宽松策略一致但**未文档化**于 IF/quartile/warned。**修复**：决定并文档化 unknown-quality 策略（加注释或加 else 分支）。

#### P3-44. getQueryWithContexts 读 contexts/media 无列投影（>8 列表）—— `src/Services/Query/QueryRepository.ts:194,196`。contexts 21 列、media 9 列，多行 .all() 无投影。违反 #11。数据多转发给 API 故影响低。**修复**：加 .select({...}) 投影或注释为有意全行读。

#### P3-45. mapRowToPaperMetadata 静默吞 authors JSON parse 失败无 warn —— `src/Services/Library/PaperRepository.ts:57-63`。`try { ...z.array().catch([]).parse(JSON.parse(w.authors)) } catch { }` 空 catch。仅畸形 JSON 触发（Zod .catch 处理 shape）。罕见。**修复**：catch 加 log.warn。

#### P3-46. OnlineSearch collectFallback 按精确 title 相等匹配失败论文 —— 脆弱/碰撞可错配 —— `src/Services/Online/OnlineSearch.ts:128-129`。`ranked.find((p) => item.input.metadata?.title === p.title)`，重复 title 解析到首个匹配。item.input.workId 是稳定 key。**修复**：建 `Map<workId, NormalizedPaper>` 经 workId 恢复。

#### P3-47. resolvePdfUrl 合成 abort error name='Error'（合并 SERV-4 online；与 P1-19 同根因不同路径）—— `src/Services/Online/PdfSourceDispatch.ts:79`。当前生产 caller 全经 BaseStep（查 ctx.signal.aborted 非 err.name）故无现存影响。与 P1-19 是同一行——P1-19 已涵盖修复。此条记录其在 race/fallback 不同消费者上的潜伏维度。

#### P3-48. resolvePdfUrlRace 吞用户取消 AbortError 返回 null（看似 'no PDF found'）—— `src/Services/Online/PdfSourceDispatch.ts:258-278`。race 模式每 provider catch abort 返回 null，`raceFirstSuccess` 全 null 时 resolve null，返回前无 `if (signal?.aborted) throw`（对比 fallback 模式 79 抛）。DownloadStep 返回 null 正常→BaseStep abort guard 不触发→processPaper 记 spurious 'failed' + collectFallback。默认 'race' 模式正常路径。**修复**：`await raceFirstSuccess` 后返回前加 `if (signal?.aborted) { err.name='AbortError'; throw err; }`。

#### P3-49. exportToZotero 选完整 ~37 列 works 行（×2 含 JOIN）但只用 7 字段 —— `src/Services/Zotero.ts:113-128`。无列投影，含大 blob（abstract/acquisitionTrace/sources）。违反 #11。大库浪费内存/IO。**修复**：投影 ≤8 列。

#### P3-50. tryUnpaywallMulti 并行 HEAD 验证吞 per-URL 错误（含 abort）进 valid:false —— `src/Services/Online/PdfSourceDispatch.ts:356-365`。`catch { return { url, valid: false }; }`。当前 headCheckPdfUrl 无 signal 且自身不抛故 abort 不可达，潜伏。P1-12/P2-15 修后变真。**修复**：catch re-throw abort。

### DR / Tools（横扫）

#### P3-51. search_online query 缓存 key 省略 maxResultsPerQuery —— 第二次请求更多结果得陈旧小集 —— `src/Services/Query/DeepResearch/Tools.ts:460-467,486`。queryHash 仅 queries/sources/filters，不含结果数。对比 search_library key 含 topK。**修复**：把 effective 结果数追加进 queryHash。

#### P3-52. AgentLoop 在 summaryPrompt===false 且 preSummary 步骤跑过后返回陈旧 resp（非 preSummaryResp）作 lastResponse —— `src/Services/Query/DeepResearch/AgentLoop.ts:568-576`。575 返回 `resp` 而非 `summaryResp`（对比 592 返回 summaryResp）。仅 runTargetedRevision 用此组合但它读 messages 故现存安全。潜在契约风险。**修复**：返回 `lastResponse: summaryResp`。

#### P3-53. Evaluator 把冲突论文一半标 supportingEvidence、一半标 contradictingEvidence 经任意数组拆分 —— `src/Services/Query/DeepResearch/Evaluator.ts:111-119`。`slice(0, ceil/2)` / `slice(ceil/2)` 按位置捏造立场。grep 确认从不被消费者读取语义。死数据。**修复**：丢假拆分保 papers[]，或给 schema 加 supportingPaperIds/contradictingPaperIds 让 LLM 声明立场。

### Routes / DB / Types（横扫）

#### P3-54. DR SSE replay 经转换 + 裸 JSON.parse 重发 DB 事件无 schema 验证 —— `src/Routes/Queries.ts:302-308`。`write(evt.eventType as ..., JSON.parse(evt.data))` 于 `catch { /* skip */ }`。内部产生 + SseWriter 宽松故无错误输出。`as` 转换在 Route 文件违反约定。**修复**：sseEventTypeSchema.safeParse + skip-with-log.warn。

#### P3-55. 两个分歧的 read_paper range 限制：route schema 允许 ≤5 chunk，DR tool schema 允许 ≤6 —— `src/Types/MCP.ts:56-64`；`DeepResearch.ts:101-102`。MCP `endChunk - startChunk + 1 <= 5`（max 5），DR `end - start <= 5`（max 6），且 DR message 说 5 却允许 6。off-by-one。**修复**：统一一个限制与 inclusive 约定，共享 refinement helper。

#### P3-56. Media route path-traversal guard `rel.includes('..')` 过度阻止含 '..' 的合法文件名 —— `src/Routes/Media.ts:60-63`。`rel.startsWith("..")` 已检测逃逸，额外 `includes('..')` 误拒 `media/fig..2.png`。UUID 命名罕见。**修复**：去掉 `includes('..')`，用 startsWith + path.isAbsolute。

#### P3-57. NormalizedPaper（data schema）对 landingPageUrl/publisherDomain 用 Zod .default(null)（合并 ROUT-10 + SW-TYPE-6）—— `src/Types/Retrieval.ts:52,54`。违反 "DATA schema 须 required，.default 仅 input"。grep 确认 normalizedPaperSchema 仅作 z.infer 从不 .parse()，生产者都显式 set，故无现存影响。**修复**：去掉 .default(null)。

#### P3-58. search/library 把 rank 误标为 chunkIndex —— `src/Routes/Queries.ts:428`。`chunkIndex: ce.rank`，而 agent 实际用 pageNumber（MCP.ts:607）。命名/语义不符（#51）。当前消费者用 pageNumber 故无功能 break。**修复**：重命名字段为 rank 或填真实 chunk/page 索引。

#### P3-59. 过时 Schema.ts 注释：queries.searchMode 列 local|online|hybrid 但 deep_research 是有效值 —— `src/DB/Schema.ts:140`。route 持久化 deep_research。文档过时。**修复**：更新注释为 `// local|online|hybrid|deep_research`。

### Architecture（横扫）

#### P3-60. Native addon @citemine/docext 在唯一许可 wrapper 外被导入（Lib/Daemon.ts 直接调 dispose()）—— `src/Lib/Daemon.ts:23,258`。`import { dispose } from "@citemine/docext"`，违反"native addon 仅经 LocalExtractor.ts 封装"。native API 改时两个编辑点。**修复**：从 LocalExtractor.ts export `disposeOcr()`，Daemon 调它。

#### P3-61. switch/case provider dispatch 用于 LLM/Embedding/Reranker 而非 ProviderRegistry；LLM default 静默路由未知 provider 到 OpenAI —— `src/Providers/LLM/index.ts:49-58`；`Embedding/Factory.ts:7-14`；`Reranker/Factory.ts:7-14`。违反"禁止 switch/case dispatch"。Embedding/Reranker switch 类型穷举安全；LLM `default: return openai` 对 widened string 静默误路由（fail-fast 违反，窄路径）。**修复**：注册到 ProviderRegistry 或文档化 ML-factory 例外；LLM default 改为 throw。

#### P3-62. 动态 import() 在唯一许可点外 —— HtmlContentExtractor 懒加载 defuddle —— `src/Providers/FullText/HtmlContentExtractor.ts:57`。`await import("defuddle/node")` 在 Provider 层，违反动态 import 规则，fail-late。**修复**：静态 import 或文档化例外。

#### P3-63. Lib/ProviderRegistry.ts 静态导入每个 Provider 适配器 —— Lib → Providers 反向边（registry 在错层）—— `src/Lib/ProviderRegistry.ts:23-44,166-231`。Lib 文件导入整个 Providers 层来注册。是有意的注册机制故同 ruleset 既许可又矛盾。低严重度。**修复**：把 registerAllProviders + 适配器导入移到 Providers 之上的组合层，或文档化为 Lib 例外（同 P2-4）。

#### P3-64. ✅ 2026-10-23 按建议修订 CLAUDE.md 规则（GET 读 + 路径标识，POST 写/动作），代码不动。原文：Routes 广泛用 URL path params（:id）尽管"无 URL params"规则 —— `Media.ts:37`、`Papers.ts:85/186/229/506/537`、`Queries.ts:110/161/215/234/315`、`Reindex.ts:58/87`、`Zotero.ts:106/135`。但 CLAUDE.md:312 已允许 GET 拿完整对象，SSE stream/cancel/respond 确需路径标识符。一致有意设计。**修复**：修订 CLAUDE.md 允许 GET 读与 task-lifecycle 端点的 :id（无代码改动）。

#### P3-65. FullText selector 文件用单级相对 import（../types）而非 @/ path alias —— `src/Providers/FullText/selectors/*.ts`（13 文件）。`import type { PublisherSelectors } from "../types"`。非禁止的 `../../` 链（grep 确认 src 零 `../../`），仅单级 type-only。最轻违反。**修复**：替换为 `@/Providers/FullText/types`。

---

## 系统性模式

以下根因被多条发现共享，应作为整改的优先靶点而非逐条修补：

### 模式 A：Abort signal 端到端断裂（~22 条，最普遍）
覆盖 P1-4/5/9/10/11/12/14/19、P2-5/7/9/10/15/23/25/26/30、P3-31/41/48/50。**根本结构问题**：Provider 工厂类型与 dispatcher 都正确声明/转发 signal，但**几乎每个具体适配器丢弃 signal 形参**（Search 全 7 个、PdfSource 的 Unpaywall/Wiley、Download、OCR、S2 链）。中间层（callProvider、enrichPapers、redecompose）丢 signal。多处 `Promise.allSettled`/`pMap`/`Promise.any` 后不 re-throw AbortError（SearchHelpers、IngestionPipeline、OCR race、resolvePdfUrlRace、tryUnpaywallMulti、LocalRetrieval embed catch）。多处抛 `name='Error'` 的伪 abort（PdfSourceDispatch:79、OCR:49/100）破坏全链路按 name 的判断。**连锁特性**：许多 allSettled-swallow 当前因 signal 未穿透而潜伏（PROV-4、SW-ABOR-7/8、P3-31/50），一旦补齐 signal 它们立即变成主动 bug——典型的前提漂移连锁。**整改方向**：(1) 制定 signal-threading checklist（教训 #26）并一次性扫过所有 Provider 适配器；(2) 统一 abort 错误构造（一个 `makeAbortError()` helper 设 name='AbortError'）；(3) 所有 allSettled/pMap/any 后加 AbortError re-throw 守卫。**先修 signal 穿透，同步修对应的 swallow，避免引爆潜伏 bug。**

### 模式 B：字段完整度契约不一致（#56，~8 条）
覆盖 P2-1/2/3/22/33/39、P3-22/35。同一 interface 多构造路径，部分硬编码 `[]`/`null`/`false`：read_paper authors、search/library fulltextSource、references 缓存 citationCount/abstract、ResearchStatus keyPaperIds/openQuestions、Elsevier references、reranker 缺 document 填 0、OpenAI vs Anthropic/Gemini tool args。**根因**：缺少"同 interface 所有构造路径满足相同字段完整度契约"的强制。**整改方向**：对每个有多构造路径的核心类型（RetrieveResult/ExtractedFullText/ResearchStatus/PaperMetadata）grep 所有返回点，逐字段标注权威来源 vs 硬编码默认；用 spread `{...input, extra}` 而非手拼子集（#58）。

### 模式 C：前提漂移（#20，~6 条）
覆盖 P1-8（citationCount=0 回归 commit 5095391）、P1-17（SSE score 双路径标度）、P2-1（library 边界）、P2-29（媒体目录路径）、P2-32（Evaluator id vs 文本）、P3-5（model-swap guard 死值）。**根因**：前提改变（默认模型、search 全库、内容寻址媒体、过滤 null 语义）后下游决策未同步。**整改方向**：关键前提变更时 grep 全项目所有依赖该前提的代码与文档；commit message 列"受影响下游假设"清单。

### 模式 D：外部数据未经 schema.parse（type-safety，~12 条）
覆盖 P1-7/13、P2-2/20/21/23、P3-3/6/23/33/34/36。`as unknown as Record` 双重转换读 usage（6 个 ML provider 文件）、`JSON.parse(x) as T`（MinerU/EmbeddingWriter/daemonFetch/ModelCapabilities）、手写 interface 重复 schema（MCP）、Record 替代真实类型。**根因**：在外部/进程边界图省事跳过 Zod。**整改方向**：每个 schema `.passthrough()` 加 optional usage 块统一修 ML 双转换；外部边界一律 `schema.parse/safeParse`；MCP/DaemonClient 共享响应 schema。

### 模式 E：架构分层倒置与编排越界（~10 条）
覆盖 P2-4/40、P3-18/38/40/60/61/62/63/64。Lib 导入 Services（Daemon/PaperFunnel/ProviderRegistry/EmbeddingTableRouter）、编排直接 db.*（AcquisitionPipeline/Operations/Zotero/Media route）、纯函数住 Service（computeTitleFingerprint）、switch/case dispatch、动态 import、native addon 越 wrapper。**根因**：组合根（Daemon/ProviderRegistry）放在 Lib 层，使"Lib 依赖自由"不变量整体为假；部分约定（编排用 Repository）被知道却不一致应用。**整改方向**：把组合根移到 Providers/Services 之上的明确入口层（src/Server/ 或 src/Bootstrap/），或在 CLAUDE.md 显式文档化这些 sanctioned 例外并让 layering 规则可 lint 强制。

### 模式 F：死代码 / 文档漂移（~8 条）
覆盖 P3-2/12/22/32/42/43/53/59 及 P2-31。永远为 0 的 audit 计数、永不触发的 guard（model-swap）、未用导出（applyFilters/bestViewPerObject/createSseResponse/runPool）、过时注释（markdownToRegions 拆分、searchMode、ModelCapabilities FALLBACK）。**根因**：重构/前提变更后未清理。**整改方向**：编辑后立即清理（CLAUDE.md 编辑纪律）；注释/事件名必须匹配真实语义（#51）。

---

## 不确定项（需人工确认）

所有 166 条发现的 verdict 均为 **confirmed**，无 uncertain 项。但以下几条的**严重度或修复方向**依赖代码外的外部事实或产品决策，建议人工确认：

1. **P3-5（model-swap guard 死值）**：guard 产生的 -8B 配置是否在 SiliconFlow catalog 中真实可用，决定其是否应升级（无法离线验证 SiliconFlow 模型目录）。
2. **P2-11 / P2-12（S2 bulk AND 语义 / JATS th 表）**：召回损失/表格频率需固定回归集（教训 #45）量化，才能确认 P2 是否应升 P1。
3. **P2-36（per-work cap 在 rerank 前）**：是有意的成本/多样性权衡（有代码注释），需产品决策是接受为 #41-#43 显式例外，还是移到 rerank 后。
4. **P3-64 / P3-63 / P2-4（:id path params / ProviderRegistry / Daemon 在 Lib）**：这些可能是 sanctioned 的实用设计，actionable 输出是**修订 CLAUDE.md** 而非改代码——需确认是否接受。
5. **P1-18（resetSettings 擦凭证）**：需确认产品意图——reset 是否应保留凭证（教训 #49 明确要保留，但 2026-04-25 preset refactor 设计文档对 reset vs preset apply 的语义需复核当前是否仍以 #49 为准）。

---

## 总结与建议修复顺序

**整体判定**：核心引擎健康、类型骨架扎实、无 P0。债务集中在两块——**(a) Provider 层 abort signal 系统性断裂**（最普遍，目前多为浪费配额/延迟，但潜伏 bug 一触即发），**(b) DR Writer/Reviewer agent-loop 输出契约脆弱**（直接伤产品核心价值）。

**建议修复顺序：**

**第 1 批（P1 核心质量与安全，~1-2 天）**
1. P1-1（Reviewer 评分默认）+ P1-2（修订全丢）+ P1-3（get_references 方向）——DR 质量回归，直接影响产品核心，CLAUDE.md 已标 P0。
2. P1-8（citationCount=0 回归）+ P1-7（CrossRef 字段恒 null）——2 处过滤静默丢论文，与上面 DR library 太小问题强相关。
3. P1-6（Springer key 明文）+ P1-15/P1-16（SSRF 重定向 / DoiPrefix cwd 崩溃）——安全与打包阻塞。
4. P1-18（resetSettings 擦凭证，先确认 #49 意图）。

**第 2 批（Abort signal 系统性整改，~1-2 天，作为一个原子工作流）**
5. 一次性扫过所有 Provider 适配器穿透 signal（P1-5/9/10/11/12、P2-10/15），**同步**修对应的 allSettled-swallow（P2-9/25/26、P3-31/41/48/50）与伪 abort 命名（P1-19/P2-7/P2-26）——按模式 A 的连锁特性，必须 signal 穿透与 swallow 守卫一起做，否则引爆潜伏 bug。

**第 3 批（P1 剩余 + 字段完整度，~1 天）**
6. P1-4（redecompose signal）、P1-14（embed catch 吞 abort）、P1-17（SSE score 标度）、P1-20（Provider 导入 Services）。
7. 模式 B 字段完整度（P2-1/2/3/22/33/39）——对核心类型逐路径对账。

**第 4 批（P2 正确性与数据完整，~2 天）**
8. P2-12/13/14（JATS/Elsevier 表 + 实体解码）——差异化壁垒（表格提取质量）。
9. P2-27/28/29（部分嵌入存活 / HNSW 竞态 / 媒体泄漏）、P2-6（ServiceHealth 永久 down）、P2-35（ftsSearchMulti 同步抛错）。
10. P2-41/42（前端 timeline 徽章 / checkpoint 回执）——demo 前端正确性。

**第 5 批（架构与文档对齐，可与功能开发并行）**
11. 模式 E 分层整改：移组合根出 Lib 或文档化例外（P2-4、P3-60/61/62/63/64）。
12. P3-1 文件拆分（优先 CLI.ts 2.6× 与 DR 集群）。
13. 模式 D 类型安全批量修（ML usage schema、JSON.parse、手写 interface）。
14. 模式 F 死代码清理 + 文档漂移修正（含未追踪 TODO P3-27）。

**P3 其余**作为日常重构机会随手清理（搬迁代码时修旧债，教训 #10），不单独排期。

---

## 附录 A:全部确认发现清单(166 条,机读表)

> Opus 综合报告已对这些发现做去重归并;此附录保留验证后全部 166 条原始 confirmed 发现,供逐条核对,不丢任何 file:line。

| # | 严重度 | 类别 | 文件:行 | 标题 |
|---|--------|------|---------|------|
| 1 | P1 | abort-signal | `src/Lib/Pipeline/BaseStep.ts:25-30, 77, 85` | BaseStep abort throws StepCancelledError (name != "AbortError"), so user-cancel AND normal quota-reached are misclassified as real acquisition errors |
| 2 | P1 | abort-signal | `src/Providers/Download/BrowserDownload.ts:29, 60, 80-83, 96` | BrowserDownload ignores abort signal after the initial check — cancellation does not stop a running browser download |
| 3 | P1 | abort-signal | `src/Providers/Download/FetchDownload.ts:67-103 (options object 91-102; shouldRetry 95-101; no signal key)` | downloadWithFetch: custom shouldRetry does not exclude AbortError AND signal not passed to withRetry — user cancel triggers a retry with non-abortable backoff |
| 4 | P1 | abort-signal | `src/Providers/PdfSource/Unpaywall.ts:Unpaywall.ts:7-9,31,41-47; WileyTdm.ts:5,14,20-24` | Unpaywall and WileyTdm PDF-source adapters drop the AbortSignal — only SciHub threads it |
| 5 | P1 | abort-signal | `src/Providers/Search/SemanticScholar.ts (+ Core.ts, OpenAlex.ts, CrossRef.ts, PubMed.ts, ArXiv.ts, BioRxiv.ts):SemanticScholar.ts:310-313; Core.ts:126-130; OpenAlex.ts:125-129; CrossRef.ts:100-104; PubMed.ts:191-199; ArXiv.ts:177-185; BioRxiv.ts:19-27` | All search provider adapters drop the signal parameter — in-flight academic search HTTP requests are never cancelled on user abort |
| 6 | P1 | abort-signal | `src/Providers/Search/SemanticScholar.ts (+ CrossRef.ts, OpenAlex.ts, PubMed.ts, ArXiv.ts, BioRxiv.ts, Core.ts, GoogleScholar.ts, ArXivBrowser.ts, SemanticScholarBrowser.ts):SemanticScholar.ts:311-312 (adapter); inner fns SemanticScholar.ts:70/109, CrossRef.ts:42, OpenAlex.ts:51, PubMed.ts:120, Core.ts:70, ArXiv.ts:50; dispatcher SearchDispatch.ts:148` | Abort signal dropped at every search adapter and never threaded into withRetry/http.fetch |
| 7 | P1 | abort-signal | `src/Services/Ingestion/OCR.ts:138-144 (callProvider); src/Providers/OCR/types.ts:11-17; src/Lib/ProviderRegistry.ts:64-68; src/Providers/OCR/MinerU.ts:90,164-208; src/Providers/OCR/LocalExtractor.ts:506,580` | Abort signal not threaded into OCR providers — cancellation ineffective during provider execution |
| 8 | P1 | abort-signal | `src/Services/Online/PdfSourceDispatch.ts:79` | PdfSourceDispatch fabricates an abort Error with name='Error' (not 'AbortError') — downstream err.name==='AbortError' checks fail to recognize the cancellation |
| 9 | P1 | abort-signal | `src/Services/Query/DeepResearch/Orchestrator.ts:460-486` | redecompose() does not thread AbortSignal to its LLM call — user cancel cannot abort in-flight re-decomposition |
| 10 | P1 | abort-signal | `src/Services/Query/LocalRetrieval.ts:75-78` | Query-embedding catch swallows AbortError, silently degrades to FTS-only instead of aborting |
| 11 | P1 | architecture | `src/Providers/Search/OpenAlex.ts, src/Providers/Search/CrossRef.ts, src/Providers/Metadata/OpenAlexSource.ts:OpenAlex.ts:4 + :63; CrossRef.ts:4 + :53; OpenAlexSource.ts:3 + :58` | Search/Metadata Providers import getSettings() from Services — reverse dependency edge, while Lib-layer setContactEmail already holds this value |
| 12 | P1 | correctness | `src/Lib/DoiPrefix.ts:36` | DoiPrefix resolves resources/ via process.cwd() — crashes/breaks routing when daemon launches from a non-repo-root cwd or packaged binary |
| 13 | P1 | correctness | `src/Providers/FullText/ApiExtractor.ts:238-252` | JATS table renderRow drops all <td> data cells when a row contains any <th> (row-header cells), losing table data |
| 14 | P1 | correctness | `src/Services/Query/DeepResearch/Tools.ts:559-614` | get_references local cache does not distinguish direction — forward citations served as backward references |
| 15 | P1 | llm-agent-loop | `src/Services/Query/DeepResearch/Writer.ts:645-680` | Targeted revision is all-or-nothing: any section-count mismatch discards ALL reviewer-driven fixes |
| 16 | P1 | llm-agent-loop | `src/Services/Query/DeepResearch/Writer.ts:538-573 (runReviewer); AgentLoop.ts 569,578,592` | Reviewer SCORES/criticalCount silently default to 1/0 because the agent-loop's default handoff-summary step overwrites the structured review output |
| 17 | P1 | premise-drift | `src/Providers/Search/PubMed.ts (also affects BioRxiv via shared normalizeEuropePmcEntry):44-48, 173` | PubMed/BioRxiv coerce missing citedByCount to 0 instead of null, re-introducing the bug commit 5095391 fixed (premise drift) |
| 18 | P1 | premise-drift | `src/Routes/Papers.ts:349` | read_paper bypasses library boundary — agent can read full content of papers not in its library |
| 19 | P1 | premise-drift | `src/Routes/Queries.ts:272` | SSE evidence.score has different scale on live stream vs DB replay (x10000 mismatch) |
| 20 | P1 | security | `src/Lib/UrlValidation.ts:5-23 (call sites: src/Services/Ingestion/DownloadDispatch.ts:35, src/Providers/Download/FetchDownload.ts:31/69)` | SSRF guard bypassed by HTTP redirects — validateDownloadUrl only checks the first-hop URL while impit follows redirects |
| 21 | P1 | security | `src/Providers/FullText/ApiExtractor.ts:608, 622` | Springer API key embedded in sourceUrl query string is persisted to DB works.fileLocation in plaintext |
| 22 | P1 | security | `src/Services/Settings.ts:213-220` | resetSettings() wipes user credentials — violates lesson #49 (reset must preserve apiKey/token/email) |
| 23 | P1 | type-safety | `src/Providers/OCR/MinerU.ts:294 (JSON.parse as Record); 212-216 (hand-written ContentListV2Page interface); 239,242,307,312,314,316,319 (manual casts)` | MinerU content_list_v2.json parsed with `JSON.parse(...) as Record<string,unknown>` and a chain of manual casts — no Zod validation |
| 24 | P1 | type-safety | `src/Providers/Search/CrossRef.ts:50, 77, 91-96` | CrossRef normalizer reads volume/issue/page/type/language/publisher that select= never returns, via forbidden `as Record<string, unknown>` cast — fields are always null |
| 25 | P2 | abort-signal | `src/Lib/Concurrency.ts:15-19` | runPool swallows AbortError into a 'rejected' settled result instead of re-throwing (#26), and is dead code |
| 26 | P2 | abort-signal | `src/Providers/FullText/FullTextExtractor.ts:57-62` | tryExtractFullText does not accept or thread an AbortSignal — long Cloudflare/CapSolver waits cannot be cancelled |
| 27 | P2 | abort-signal | `src/Providers/LLM/Anthropic.ts, src/Providers/LLM/OpenAI.ts, src/Providers/LLM/Gemini.ts:Anthropic.ts:80,100; OpenAI.ts:57,87; Gemini.ts:55,79; index.ts:78-109` | stream/streamHistory swallow abort & timeout by returning silently instead of throwing AbortError |
| 28 | P2 | abort-signal | `src/Providers/Search/SearchHelpers.ts:10-16` | dualSearchHelper swallows AbortError after Promise.allSettled instead of re-throwing |
| 29 | P2 | abort-signal | `src/Providers/Search/SemanticScholar.ts:189, 215, 241` | S2 citation-chain functions accept no AbortSignal and pass no service to withRetry, despite DR callers having ctx.signal available |
| 30 | P2 | abort-signal | `src/Providers/Search/SemanticScholar.ts (consumers: src/Services/Query/DeepResearch/Tools.ts, src/Services/Online/SearchDispatch.ts):SemanticScholar.ts:140 (batchLookupS2), 189 (getS2References), 215 (getS2Citations), 241 (getS2Recommendations); consumers Tools.ts:596-597,638; SearchDispatch.ts:99` | S2 reference/citation/recommendation/batch functions accept no signal — DR Tools and enrichPapers have a signal but cannot thread it |
| 31 | P2 | abort-signal | `src/Services/Ingestion/IngestionPipeline.ts:174-185` | AbortError swallowed into 'failed' results after pMap — cancellation misreported (#26) |
| 32 | P2 | abort-signal | `src/Services/Ingestion/OCR.ts:49, 100, 77-85` | OCR abort throws generic Error('OCR aborted') with name='Error', not 'AbortError'; race mode loses abort semantics (#23-26) |
| 33 | P2 | abort-signal | `src/Services/Ingestion/Steps/DownloadStep.ts:91 and 105 (safeAwait(downloadPdf(...)))` | DownloadStep.tryDownload wraps downloadPdf in safeAwait — an AbortError is converted into a failed Result and the paper falls through to metadata fallback instead of aborting |
| 34 | P2 | abort-signal | `src/Services/Library/Operations.ts:226` | searchOnly() calls enrichPapers without the abort signal — abort breaks at this middle layer |
| 35 | P2 | abort-signal | `src/Services/Library/Operations.ts:226 (signal destructured at 82)` | searchOnly calls enrichPapers without forwarding the in-scope signal — journal-quality + S2 enrichment is not abortable |
| 36 | P2 | abort-signal | `src/Services/Online/PdfSourceDispatch.ts:258-278` | resolvePdfUrlRace swallows user-cancel AbortError and returns null (looks like 'no PDF found') |
| 37 | P2 | abort-signal | `src/Services/Query/DeepResearch/Tools.ts:594-642` | get_references / find_similar have ctx.signal but cannot pass it to S2 network calls — abort and AbortError-aware retry do not reach the HTTP layer |
| 38 | P2 | architecture | `src/Lib/Daemon.ts:18,20` | Daemon.ts (in Lib/) imports from @/Services — reverse dependency violation |
| 39 | P2 | architecture | `src/Lib/Daemon.ts:23 (import) + 258 (call)` | Native addon @citemine/docext imported outside the sole permitted wrapper (Lib/Daemon.ts calls dispose() directly) |
| 40 | P2 | architecture | `src/Lib/Daemon.ts:18, 20` | Lib/Daemon.ts (composition root) imports Services — reverse dependency; composition root placed in bottom Lib layer |
| 41 | P2 | architecture | `src/Providers/FullText/HtmlContentExtractor.ts:57` | Dynamic import() outside the single permitted site — HtmlContentExtractor lazy-loads defuddle inside a Provider |
| 42 | P2 | architecture | `src/Providers/LLM/index.ts, src/Providers/Embedding/Factory.ts, src/Providers/Reranker/Factory.ts:LLM/index.ts:49-58; Embedding/Factory.ts:7-14; Reranker/Factory.ts:7-14` | switch/case provider dispatch for LLM/Embedding/Reranker instead of Lib/ProviderRegistry.ts registration; LLM default silently routes unknown providers to OpenAI |
| 43 | P2 | architecture | `src/Routes/Media.ts:5 (import db), 7 (import schema), 52 (query)` | Route handler queries the database directly, bypassing the Service/Repository layer |
| 44 | P2 | architecture | `src/Services/Ingestion/AcquisitionPipeline.ts, src/Services/Library/Operations.ts, src/Services/Zotero.ts:AcquisitionPipeline.ts:137; Operations.ts:540 + 543; Zotero.ts:172,322,371,388,395` | Orchestration writes db.* directly instead of via a Repository (AcquisitionPipeline, Library/Operations, Zotero raw SQL) |
| 45 | P2 | architecture | `src/Services/Ingestion/Ingestion.ts (def), src/Lib/Pipeline/PaperFunnel.ts (reverse import):Ingestion.ts:558 (def); PaperFunnel.ts:1 (import) + :79 (use)` | Pure function computeTitleFingerprint lives in orchestration Service, forcing Lib/Pipeline/PaperFunnel.ts to import from Services (reverse edge) |
| 46 | P2 | concurrency | `src/Lib/Pipeline/TaskRegistry.ts:88-101` | TaskRegistry restart with same queryId leaves a stale delayed-delete timer that can evict the NEW task after COMPLETED_TTL_MS |
| 47 | P2 | concurrency | `src/Services/Ingestion/EmbeddingWriter.ts:227-258` | TOCTOU race in maybeRebuildIndex — concurrent HNSW createIndex can corrupt the index |
| 48 | P2 | concurrency | `src/Services/Query/DeepResearch/Tools.ts:646-694` | Module-global searchLibraryCache is unscoped by query/run; one run's finally clearSearchLibraryCache() wipes a concurrent run's cache and keys can collide across queries |
| 49 | P2 | correctness | `frontend/src/pages/DrPage.tsx:50-56` | Timeline scroll-up spuriously inflates the "N new updates" badge |
| 50 | P2 | correctness | `frontend/src/pages/DrPage.tsx:296-303` | Resolved checkpoint receipt always shows option[0], ignoring the option the user actually chose |
| 51 | P2 | correctness | `src/Lib/Browser.ts:4` | Browser profile dir ignores CITEMINE_DATA_DIR and uses Windows-only LOCALAPPDATA with cwd-relative fallback |
| 52 | P2 | correctness | `src/Lib/SplitTransport.ts:52-55` | SplitTransport drops legitimate terminal logs whose payload contains a field output:true (fragile string-based message routing) |
| 53 | P2 | correctness | `src/Providers/FullText/ApiExtractor.ts:430-434` | Elsevier float-table without a label/caption promotes its first data row into a Markdown '## heading' and strips it from the table |
| 54 | P2 | correctness | `src/Providers/FullText/ApiExtractor.ts:43, 57, 76-85` | Numeric and extended named XML entities are never decoded (only 5 XML predefined entities handled), garbling scientific text |
| 55 | P2 | correctness | `src/Providers/FullText/FullTextExtractor.ts:311-314` | isValidContent gates on sections+abstract length but ingestion consumes markdown (which includes Elsevier float tables) — table-heavy papers discarded despite rich content |
| 56 | P2 | correctness | `src/Providers/OCR/GlmOcr.ts:207-210 (deriveMediaDir); src/Providers/OCR/PaddleOCR.ts:176-179; src/Providers/OCR/MinerU.ts:264-265` | Online OCR providers write images to process.cwd()/data/media, ignoring CITEMINE_DATA_DIR |
| 57 | P2 | correctness | `src/Providers/OCR/MarkdownToRegions.ts:84-89 (HTML-table collection mode), 110-115 (entry)` | markdownToRegions can absorb the entire remainder of a document into one table region on a missing </table> |
| 58 | P2 | correctness | `src/Providers/OCR/PostProcessor.ts:162-194 (detection), 211-221 (removal)` | Watermark line-filter is applied to table content and can silently delete table rows |
| 59 | P2 | correctness | `src/Providers/Reranker/OpenAICompatible.ts:84-87` | OpenAI-compatible reranker silently fills missing documents with score 0 (no count validation) |
| 60 | P2 | correctness | `src/Providers/Search/SemanticScholar.ts:108-135, 312` | S2 bulk adapter sends a natural-language plain query to the boolean bulk endpoint with citation-count sort |
| 61 | P2 | correctness | `src/Routes/Papers.ts:105-133` | References route: cached path hardcodes citationCount/abstract/isOpenAccess, diverging from API path |
| 62 | P2 | correctness | `src/Services/Ingestion/EmbeddingWriter.ts:200-203` | Work marked embeddingStatus='ready' per-batch — partially-embedded paper survives mid-paper embed failure |
| 63 | P2 | correctness | `src/Services/Query/DeepResearch/Writer.ts:776-792` | auditEvidenceCoverage.unmatchedCitations is always 0 — the post-assembly 'unmatched citations' warning is dead code |
| 64 | P2 | db | `src/DB/Schema.ts:6-13` | Schema.ts libraries table missing zoteroSyncVersion column present in Seed.ts (Schema/Seed drift) |
| 65 | P2 | db | `src/DB/Schema.ts:161, 248` | Drizzle index definitions diverge from Seed.ts DESC ordering (idx_queries_library_created, idx_jqc_journal_fetched) |
| 66 | P2 | db | `src/DB/Schema.ts:141-144` | queries.libraryId FK lacks ON DELETE CASCADE (relies on manual delete ordering) |
| 67 | P2 | db | `src/Routes/Media.ts:52` | Route handler calls db.* directly, bypassing the Services/Repository layer |
| 68 | P2 | db | `src/Services/Query/QueryRepository.ts:15-29` | query_filters persistence drops 3 active filter dimensions and persists raw (not merged) filters |
| 69 | P2 | db | `src/Services/Zotero.ts:113-128` | exportToZotero selects full ~37-column works rows (x2 with JOIN) but uses only 7 fields |
| 70 | P2 | error-handling | `src/Lib/ServiceHealth.ts:20-24` | ServiceHealth latches an entire service permanently down on any single non-retryable ApiError; cannot self-heal |
| 71 | P2 | error-handling | `src/Providers/Download/BrowserDownload.ts:44-54` | BrowserDownload swallows the download-event read error in an empty catch without warning |
| 72 | P2 | error-handling | `src/Providers/FullText/FullTextExtractor.ts:38-41` | Silent catch { return null } degradations without console.warn |
| 73 | P2 | error-handling | `src/Providers/FullText/HtmlContentExtractor.ts:43-45` | extractHtmlViaHttp swallows HTTP fetch errors with catch { return null } and zero logging |
| 74 | P2 | error-handling | `src/Services/Query/LocalRetrieval.ts:92-95` | ftsSearchMulti can throw synchronously, bypassing Promise.allSettled degradation in localRetrieval |
| 75 | P2 | file-size | `src/CLI.ts, src/Providers/OCR/LocalExtractor.ts, src/Services/Query/DeepResearch/Tools.ts, src/Services/Query/DeepResearch/Writer.ts, src/Services/Query/DeepResearch/AgentLoop.ts, src/MCP.ts, src/Services/Query/LocalRetrieval.ts, src/Services/Library/Operations.ts, src/Providers/FullText/ApiExtractor.ts, src/Services/Query/QueryExecutor.ts, src/Services/Query/DeepResearch/Prompts.ts, src/Services/Ingestion/Ingestion.ts:file-level wc -l: CLI.ts=1575, LocalExtractor.ts=893, Tools.ts=845, Writer.ts=805, AgentLoop.ts=740, MCP.ts=712, LocalRetrieval.ts=705, Operations.ts=698, ApiExtractor.ts=680, QueryExecutor.ts=674, Prompts.ts=667, Ingestion.ts=608` | Twelve source files exceed the 600-line single-file limit |
| 76 | P2 | file-size | `src/Providers/OCR/LocalExtractor.ts:1-893` | LocalExtractor.ts is 893 lines — exceeds the 600-line single-file limit and co-locates pure helpers with orchestration |
| 77 | P2 | llm-agent-loop | `src/Providers/LLM/index.ts:index.ts:123-158; OpenAI.ts:124-132; Anthropic.ts:126-131; Gemini.ts:117-137; AgentLoop.ts:320,324` | chatWithTools retry re-streams text via onText/onReasoning on each attempt, duplicating live SSE output |
| 78 | P2 | llm-agent-loop | `src/Services/Query/CandidateFusion.ts:4, 39-45` | Per-work diversity cap eliminates candidates BEFORE reranking, contradicting score-only-mid-pipeline principle |
| 79 | P2 | llm-agent-loop | `src/Services/Query/DeepResearch/AgentLoop.ts:568-576` | AgentLoop returns stale `resp` (not preSummaryResp) as lastResponse when summaryPrompt===false after a preSummary step ran |
| 80 | P2 | llm-agent-loop | `src/Services/Query/DeepResearch/Tools.ts:460-467 (queryHash); 486 (maxResultsPerQuery)` | search_online query cache key omits maxResultsPerQuery — second call requesting more results gets the stale smaller set |
| 81 | P2 | performance | `src/Providers/Download/BrowserDownload.ts:57-89` | BrowserDownload waits the full timeout for a download event even after a non-PDF HTML page has fully loaded |
| 82 | P2 | premise-drift | `src/Services/Ingestion/Ingestion.ts:375` | Media-dir cleanup path mismatched with extractor output — orphan media leaked on failed ingestion (premise drift) |
| 83 | P2 | premise-drift | `src/Services/Library/PaperRepository.ts:224-260` | readPaperChunks allows cross-library reads when libraryId omitted; read_paper callers omit it — library boundary bypass |
| 84 | P2 | premise-drift | `src/Services/Query/DeepResearch/Evaluator.ts:80-108` | Evaluator coverage/gaps key on todo item ID, not sub-question text — gaps[].subQuestion is misnamed and feeds item ids into re-decompose |
| 85 | P2 | security | `src/Lib/UrlValidation.ts:11-22` | SSRF host blocklist misses IPv6 loopback/private/link-local and relies on string prefixes (no DNS-resolution check) |
| 86 | P2 | type-safety | `src/MCP.ts:538-565, 627-634; src/Lib/DaemonClient.ts:136` | MCP server consumes daemon JSON via unchecked casts (daemonFetch<T>) and hand-written interfaces duplicating route shapes — no schema.parse on external data |
| 87 | P2 | type-safety | `src/Providers/Embedding/OpenAICompatible.ts:95-96` | Forbidden double-cast (`as unknown as Record<string, unknown>`) to read `usage` off an already-Zod-parsed embedding batch response |
| 88 | P2 | type-safety | `src/Providers/Embedding/OpenAICompatible.ts, src/Providers/Embedding/VLLMMessages.ts, src/Providers/Reranker/OpenAICompatible.ts, src/Providers/Reranker/VLLMScore.ts:Embedding/OpenAICompatible.ts:95-97; VLLMMessages.ts:110-112; Reranker/OpenAICompatible.ts:88-90; Reranker/VLLMScore.ts:97-99` | Reading API usage via `as unknown as Record<string,unknown>` double-cast instead of adding it to the Zod schema |
| 89 | P2 | type-safety | `src/Providers/Embedding/VLLMMessages.ts:110-111` | Forbidden double-cast (`as unknown as Record<string, unknown>`) to read `usage` off an already-Zod-parsed embedding response — schema deliberately omits the field |
| 90 | P2 | type-safety | `src/Providers/LLM/Anthropic.ts:152-157` | Anthropic non-streaming usage read via `in` + double-cast instead of typed/Zod access |
| 91 | P2 | type-safety | `src/Providers/Metadata/EasyScholar.ts:75-88` | EasyScholar success path hand-picks 9 rank fields instead of using schema.parse — forbidden manual assembly + latent silent-loss site |
| 92 | P2 | type-safety | `src/Providers/Reranker/OpenAICompatible.ts:88-89` | Forbidden double-cast (`as unknown as Record<string, unknown>`) to read `usage` off an already-Zod-parsed OpenAI-compatible rerank response |
| 93 | P2 | type-safety | `src/Providers/Reranker/VLLMScore.ts:97-98` | Forbidden double-cast (`as unknown as Record<string, unknown>`) to read `usage` off an already-Zod-parsed vLLM /score reranker response |
| 94 | P2 | type-safety | `src/Routes/Papers.ts:382-388` | Request body schema defined inline inside a Route file instead of imported from Types/ (violates 'no schema re-definition in Routes') |
| 95 | P2 | type-safety | `src/Routes/Queries.ts:423-447` | search_library route returns RetrieveResult missing the schema-required fulltextSource field (masked by unchecked cast) |
| 96 | P2 | type-safety | `src/Routes/Queries.ts:423-447` | search/library route omits required RetrieveResult.fulltextSource field (field-completeness contract violation) |
| 97 | P2 | type-safety | `src/Services/Query/DeepResearch/ResearchAgent.ts:45-52` | ResearchStatus construction hardcodes keyPaperIds:[] and openQuestions:[] despite researcher todo output containing paperIds — field-completeness contract gap (#56) |
| 98 | P3 | abort-signal | `src/Lib/DaemonClient.ts:157-159` | SSE stream cancellation breaks the read loop without re-throwing AbortError, so a cancelled stream can look like normal completion |
| 99 | P3 | abort-signal | `src/MCP.ts:90, 134, 156, 181, 228, 263, 285, 305, 324, 347, 373, 393, 414, 435` | MCP tools call ensureDaemon() without forwarding the request abort signal; daemon cold-start cannot be cancelled by the client |
| 100 | P3 | abort-signal | `src/Providers/OCR/GlmOcr.ts:62-70 (shouldRetry); src/Providers/OCR/PaddleOCR.ts:32-40` | GLM-OCR and PaddleOCR withRetry shouldRetry does not exclude AbortError (latent until signal is threaded) |
| 101 | P3 | abort-signal | `src/Providers/Search/SearchHelpers.ts:10-16` | dualSearchHelper swallows AbortError after Promise.allSettled instead of re-throwing it |
| 102 | P3 | abort-signal | `src/Services/Online/PdfSourceDispatch.ts:79` | resolvePdfUrl synthetic abort error has name='Error' not 'AbortError' — defeats name-based abort detection downstream |
| 103 | P3 | abort-signal | `src/Services/Online/PdfSourceDispatch.ts:356-365` | tryUnpaywallMulti parallel HEAD validation swallows per-URL errors (including abort) into valid:false |
| 104 | P3 | abort-signal | `src/Services/Query/QueryExecutor.ts:198-204` | Expanded ANN .catch swallows AbortError and emits misleading 'failed' warning on cancel |
| 105 | P3 | architecture | `src/Lib/EmbeddingTableRouter.ts:9-10 (module-level mutable state), 30 (db.update), 40 (db.select)` | EmbeddingTableRouter (a Lib/ module) holds mutable global state and calls db.* directly, violating the Lib=pure / orchestration-uses-Repository boundary |
| 106 | P3 | architecture | `src/Lib/Logger.ts:32` | Logger dynamic-imports pino-roll — a dynamic import outside the single documented exception (Browser.ts patchright) |
| 107 | P3 | architecture | `src/Lib/Pipeline/SSE.ts:18-70` | Deprecated createSseResponse (+ SSE_WRITE_ERROR) is unused dead code retained alongside its replacement |
| 108 | P3 | architecture | `src/Lib/Pipeline/TaskRegistry.ts:67-70, 115-133` | Reindex/upload/zotero reconnect loses early progress events — ring buffer trims to last 500 and these routes do NOT replay from DB |
| 109 | P3 | architecture | `src/Lib/ProviderRegistry.ts:23-44 (adapter imports), 38 (LocalExtractor), 166-231 (registration)` | Lib/ProviderRegistry.ts statically imports every Provider adapter — Lib -> Providers reverse edge (registry-in-wrong-layer) |
| 110 | P3 | architecture | `src/Providers/FullText/selectors/*.ts (13 files):arxiv.ts:6, frontiers.ts:6, nature.ts:6, bmc.ts:7, mdpi.ts:6, pmc.ts:6, ieee.ts:9, oup.ts:6, wiley.ts:7, plos.ts:6, springer.ts:7, taylor.ts:6, sciencedirect.ts:7` | FullText selector files use single-level relative import (../types) instead of @/ path alias |
| 111 | P3 | architecture | `src/Providers/Search/GoogleScholar.ts:21-40, 155-163` | GoogleScholar adapter is registered as an active provider despite being documented as permanently disabled and unreliable |
| 112 | P3 | architecture | `src/Routes/Media.ts, src/Routes/Papers.ts, src/Routes/Queries.ts, src/Routes/Reindex.ts, src/Routes/Zotero.ts:Media.ts:37; Papers.ts:85,186,229,506,537; Queries.ts:110,161,215,234,315; Reindex.ts:58,87; Zotero.ts:106,135` | Routes use URL path params (:id) extensively despite the 'no URL params' API rule |
| 113 | P3 | architecture | `src/Services/Ingestion/AcquisitionPipeline.ts:137` | AcquisitionPipeline (orchestration) writes library_works via direct db.* instead of Repository (architecture) |
| 114 | P3 | architecture | `src/Types/MCP.ts:29-38, 68-85` | Six exported MCP Zod schemas are dead code; get_references/find_similar use manual GET query-param parsing, triplicating the limit invariant |
| 115 | P3 | correctness | `frontend/src/pages/DrPage.tsx:239-247` | Checkpoint countdown timer can stall because the effect depends on an unstable inline onResolve callback |
| 116 | P3 | correctness | `src/CLI.ts:98-105` | settings set value coercion (parseValue) silently converts numeric-looking strings to numbers, corrupting string config |
| 117 | P3 | correctness | `src/Lib/Pipeline/PaperFunnel.ts:288-296` | PaperFunnel.recordEvidence overwrites an already-assigned death stage unconditionally (only method missing the `death == null` guard) |
| 118 | P3 | correctness | `src/Providers/Download/BrowserDownload.ts:92-94, 117-120` | findPdfLinkInPage meta-refresh branch can yield a relative URL that throws in validateDownloadUrl, killing the Case-3 fallback |
| 119 | P3 | correctness | `src/Providers/FullText/ApiExtractor.ts:76-85` | clean() decodes &amp; before &lt;/&gt; causing double-decode of escaped literal entities |
| 120 | P3 | correctness | `src/Providers/Search/SemanticScholarBrowser.ts:99` | parseInt without radix in S2 browser year parsing |
| 121 | P3 | correctness | `src/Routes/Media.ts:60-63` | Media route path-traversal guard rel.includes('..') over-blocks legitimate filenames containing '..' |
| 122 | P3 | correctness | `src/Routes/Papers.ts:293-294, 327` | ingest_papers candidate-mapping key collides for no-DOI papers sharing a title (acknowledged TODO, untracked) |
| 123 | P3 | correctness | `src/Routes/Papers.ts:293-294, 326-328` | Papers ingest builds candidateIdMap keyed by doi ?? title, collides for no-DOI same-title papers |
| 124 | P3 | correctness | `src/Routes/Queries.ts:428` | search/library mislabels rank as chunkIndex in RetrieveResult |
| 125 | P3 | correctness | `src/Services/Ingestion/Ingestion.ts:243-245` | ingestFromFullText contentHash ignores markdown — papers ingested from markdown can be falsely deduped |
| 126 | P3 | correctness | `src/Services/Online/OnlineSearch.ts:128-129` | OnlineSearch collectFallback matches the failed paper by exact title equality — fragile / can mismatch on collisions |
| 127 | P3 | correctness | `src/Services/Query/LocalRetrieval.ts:588-601` | Journal-quality filters silently pass papers whose journal is absent from the quality cache |
| 128 | P3 | correctness | `src/Types/MCP.ts:56-64` | Two divergent read_paper range limits: route schema allows <=5 chunks, DR tool schema allows <=6 |
| 129 | P3 | db | `src/DB/Schema.ts / src/DB/Seed.ts:Schema.ts:161 + Seed.ts:194 ; Schema.ts:248 + Seed.ts:276-278` | Schema.ts and Seed.ts diverge on index column ordering (idx_queries_library_created, idx_jqc_journal_fetched) — violates #10 'Schema.ts 和 Seed.ts 同步' |
| 130 | P3 | db | `src/DB/Schema.ts / src/DB/Seed.ts:Schema.ts:141-144 ; Seed.ts:177` | queries.libraryId child FK has no ON DELETE CASCADE in either Schema.ts or Seed.ts (latent #10 gap) |
| 131 | P3 | db | `src/Services/Ingestion/EmbeddingWriter.ts:269-274` | cleanupLanceDbForWorks inArray not chunked — violates documented 999-param SQLite invariant on large Zotero failures (#10-14) |
| 132 | P3 | db | `src/Services/Query/QueryRepository.ts:194, 196` | getQueryWithContexts reads contexts/media with no column projection (>8-column tables) |
| 133 | P3 | error-handling | `src/Lib/Pipeline/SSE.ts:103-108, 127-131` | createObserverSseResponse write-failure .catch can invoke onDisconnect a second time (missing disconnected guard present on onAbort) |
| 134 | P3 | error-handling | `src/Lib/Retry.ts:43-44,85-89` | wrapFinalError's 'single choke point' comment overstates coverage — non-retryable early exits escape unwrapped |
| 135 | P3 | error-handling | `src/Providers/Download/FetchDownload.ts:30-34, 48-50` | headCheckPdfUrl returns true on URL-validation and network failures without console.warn — unlogged degradation branch |
| 136 | P3 | error-handling | `src/Providers/FullText/FullTextExtractor.ts:38-41` | resolveDoiUrl catch { return null } silently collapses network errors into 'unresolved DOI' |
| 137 | P3 | error-handling | `src/Providers/LLM/Anthropic.ts, src/Providers/LLM/Gemini.ts:Anthropic.ts:22; Gemini.ts:18; types.ts:5; index.ts:137-139` | Replaying history with non-object tool-call arguments throws inside message conversion, permanently failing the agent turn |
| 138 | P3 | error-handling | `src/Services/Library/PaperRepository.ts:57-63` | mapRowToPaperMetadata silently swallows authors JSON parse failure without a warn |
| 139 | P3 | file-size | `src/CLI.ts:1-1575` | CLI.ts (1575 lines) and MCP.ts (712 lines) exceed the 600-line single-file limit |
| 140 | P3 | file-size | `src/Services/Ingestion/Ingestion.ts:1-608` | Ingestion.ts exceeds 600-line single-file limit (file-size) |
| 141 | P3 | llm-agent-loop | `src/Providers/FullText/ApiExtractor.ts:443` | Elsevier API path hardcodes references: [] while Springer populates references — inconsistent field-completeness contract (#56) |
| 142 | P3 | llm-agent-loop | `src/Services/Query/DeepResearch/Evaluator.ts:111-119` | Evaluator labels half of a conflict's papers as supportingEvidence and the other half as contradictingEvidence via an arbitrary array split |
| 143 | P3 | other | `src/DB/Schema.ts:140` | Stale Schema.ts comment: queries.searchMode lists local\|online\|hybrid but deep_research is a valid value |
| 144 | P3 | other | `src/Providers/Metadata/OpenAlexSource.ts:58` | OpenAlex User-Agent falls back to a fabricated dev@example.com contact email instead of omitting the mailto |
| 145 | P3 | other | `src/Providers/OCR/MarkdownToRegions.ts:5-8 (doc comment) vs 24-47 (flushText, no size cap)` | markdownToRegions doc comment claims it splits oversized regions, but it does not — stale/misleading comment |
| 146 | P3 | other | `src/Services/Query/LocalRetrieval.ts:125` | Dead exports: applyFilters and bestViewPerObject are exported but never imported anywhere |
| 147 | P3 | premise-drift | `frontend/src/mock/data.ts:109-140` | Frontend mock DR event `type` taxonomy does not match the backend SSE event contract |
| 148 | P3 | premise-drift | `src/Lib/Daemon.ts:133,142` | CITEMINE_API_KEY embedding/reranker model-swap guard targets model names the defaults no longer use (dead guard / premise drift) |
| 149 | P3 | premise-drift | `src/Lib/ModelCapabilities.ts:81,103-109` | ModelCapabilities has no code-level FALLBACK layer despite comment and CLAUDE.md promising one |
| 150 | P3 | type-safety | `frontend/src/mock/data.ts:1-16` | Frontend Evidence interface hand-duplicates a backend data shape with required non-nullable citationCount |
| 151 | P3 | type-safety | `frontend/src/pages/SearchPage.tsx:169` | Direct DOM `as HTMLElement` cast on a React event target |
| 152 | P3 | type-safety | `src/Lib/DaemonClient.ts:136` | daemonFetch casts unvalidated JSON response to generic T |
| 153 | P3 | type-safety | `src/Lib/ModelCapabilities.ts:89` | ensureLoaded casts JSON.parse result to a typed shape without schema.parse on the top-level object |
| 154 | P3 | type-safety | `src/Lib/ObjectProjection.ts:115-137` | htmlTableToMarkdown reimplements DOM traversal with any and unsafe casts instead of reusing the linkedom wrapper in HtmlParser |
| 155 | P3 | type-safety | `src/Lib/ObjectProjection.ts:116` | Explicit `: any` (eslint-disabled) for an untyped linkedom DOM node where a real DOM type exists |
| 156 | P3 | type-safety | `src/Lib/Pipeline/TaskRegistry.ts:26, 122` | RunningTask.recentEvents stores event as `string`, forcing an `as` re-narrowing cast back to SseEventType in attachObserver |
| 157 | P3 | type-safety | `src/Lib/Retry.ts:11` | defaultShouldRetry uses an `as` cast to read the retryable flag instead of structured narrowing |
| 158 | P3 | type-safety | `src/Providers/FullText/ApiExtractor.ts:20, 89, 292` | Parsed XML typed as Record<string,unknown> (XmlNode) with pervasive `as` casts and no schema validation |
| 159 | P3 | type-safety | `src/Providers/LLM/Gemini.ts:13,17,121,127-129,151-152` | Gemini message conversion uses Record<string,unknown> part arrays and multiple Part casts instead of typed content |
| 160 | P3 | type-safety | `src/Providers/LLM/OpenAI.ts:130-131` | OpenAI reasoning fields read via `Record<string,unknown>` substitute cast (no lenient schema) |
| 161 | P3 | type-safety | `src/Providers/LLM/OpenAI.ts:63, 92, 146 (and src/Providers/LLM/Anthropic.ts:153, 156)` | `as unknown as Record<string, ...>` double-casts to read provider-specific token fields off typed SDK usage objects (OpenAI + Anthropic) |
| 162 | P3 | type-safety | `src/Routes/Queries.ts:302-308` | DR SSE replay re-emits DB events via cast + raw JSON.parse without schema validation |
| 163 | P3 | type-safety | `src/Services/Ingestion/EmbeddingWriter.ts:112` | JSON.parse(emb.metadata) as { imagePath?: string } — external/DB data cast without schema.parse() (type-safety) |
| 164 | P3 | type-safety | `src/Services/Ingestion/EmbeddingWriter.ts:112` | `JSON.parse(...) as T` without Zod validation when reading embedding metadata |
| 165 | P3 | type-safety | `src/Types/Retrieval.ts:52, 54` | NormalizedPaper (data schema) uses Zod .default(null) on landingPageUrl/publisherDomain |
| 166 | P3 | type-safety | `src/Types/Retrieval.ts:52, 54` | `.default(null)` used on the central DATA schema `normalizedPaperSchema` (DATA schemas must be required) |

---

## 附录 B:去重归并记录(综合阶段)

> 同一问题常被「子系统审计」和「横切扫描」两路独立发现 —— 互相印证,可信度更高。以下为综合 agent 记录的归并关系:

```
**Key duplicates identified:**
- read_paper library bypass: ENTR-1 + SERV-5 (services-online-library)
- search/library missing fulltextSource: ENTR-4 + ROUT-5
- CrossRef/PdfSourceDispatch abort name='Error': SERV-4(online) + SW-ABOR-3
- Search adapter signal drop: PROV-1(search) + SW-ABOR-2
- dualSearchHelper AbortError swallow: PROV-4 + SW-ABOR-7
- S2 chain no signal: PROV-5 + SERV-8(dr) + SW-ABOR-5
- FetchDownload shouldRetry no AbortError exclusion: SW-ABOR-1 (relates to PROV-4 pdf-download)
- ML usage double-cast: PROV-3(ml)+PROV-4(ml) + SW-TYPE-1..4,8
- EmbeddingWriter JSON.parse as T: SERV-4(ingestion) + SW-TYPE-7
- normalizedPaper .default(null): ROUT-10 + SW-TYPE-6
- Daemon.ts reverse import: LIB-1 + SW-ARCH-4
- enrichPapers no signal: SERV-2(online) + SW-ABOR-4
- DB index DESC drift: ROUT-3 + SW-DB-C-1
- queries FK no cascade: ROUT-4 + SW-DB-C-3
- Media.ts route db.*: SW-DB-C-2 + SW-ARCH-6
- ingest candidateIdMap collision: ENTR-9 + ROUT-12
- AcquisitionPipeline db.insert: SERV-8(ingestion) + SW-ARCH-5
- computeTitleFingerprint placement: SERV-9(partial) + SW-ARCH-2
- File-size violations: ENTR-2 + PROV-3(ocr) + SERV-9 + SW-ARCH-10
- LocalExtractor media DATA_DIR: PROV-4(ocr) (relates to SERV-5 premise)
- runReviewer scores default: SW-LLM--1
- revision all-or-nothing: SERV-3(dr) + (related to SW-LLM--1)
```

---

## 附录 C:与既有讨论/文档的交叉引用

> 本节把 127 条发现逐条回溯到既有的 `docs/`、CLAUDE.md、`architecture-lessons.md`、git commit 与历史对话。**结论:115/127(90%)此前有记录,仅 12 条是真·新问题。** 由一个 11-agent 的 cross-ref workflow(查 docs+git+history)+ 主循环的 claude-history 搜索(补充聊天记录)合并而成。完整机读映射见 `tmp/xref_mappings.json`(每条含全部出处与原文摘录)。

### C.0 分类总览

| 状态 | 数量 | 行动建议 |
|------|------|---------|
| 🆕 真·新问题 | 12 | 真正需要新决策 —— 优先看 |
| ⚠️ 与旧决策冲突 | 4 | **需人工裁决**:要么旧决策失效需更新文档,要么发现是误报 |
| 🔁 精确记录过 | 7 | 文档里有,直接按既有修复建议做 |
| 📌 已追踪待修 | 7 | CLAUDE.md/计划已排期,纳入既有 TODO |
| 🩹 修复不完整/前提漂移 | 17 | 同类已在别处修过,补齐遗漏的实例(grep 全局,第一原则 #2) |
| 🛑 已决策(可能不修) | 27 | 多为桌面威胁模型下的有意取舍,**别重新 litigate**;少数前提已漂移需复核 |
| 📖 违反既有教训 | 40 | 教训写了但代码违反,说明教训未被代码层强制(第一原则 #12) |
| 🔗 仅相关上下文 | 13 | 有背景文档,非同一问题 |

### C.0.1 🆕 12 条真·新问题(此前无任何记录)

- **P2-8** TaskRegistry leaves a stale delayed-delete timer on same-queryId restart, can evict a new 
- **P2-24** chatWithTools retry re-streams onText/onReasoning each attempt, duplicating live SSE outpu
- **P2-41** Timeline 向上滚动虚假抬高"N 条新更新"徽章
- **P3-6** daemonFetch 把未验证 JSON 响应转为泛型 T
- **P3-9** createObserverSseResponse write-failure .catch 可二次调用 onDisconnect
- **P3-10** RunningTask.recentEvents event 存为 string，迫使 attachObserver as 重新窄化回 SseEventType
- **P3-13** SSRF host blocklist 漏掉 IPv6 loopback/private/link-local 且依赖字符串前缀（无 DNS 解析检查）
- **P3-25** findPdfLinkInPage meta-refresh branch can yield a relative URL that throws in validateDown
- **P3-34** Gemini 消息转换用 Record<string,unknown> part 数组而非类型化 SDK Content/Part
- **P3-52** AgentLoop summaryPrompt===false 且 preSummary 步骤后返回陈旧 resp 而非 preSummaryResp 作 lastResponse
- **P3-56** Media route path-traversal guard `rel.includes('..')` 过度阻止含 '..' 的合法文件名
- **P3-65** FullText selector 文件用单级相对 import（../types）而非 @/ path alias

### C.0.2 ⚠️ 4 条与旧决策冲突(需人工裁决)

- **P1-20** —— 出处 `docs/plans/2026-04-23-lib-reorganization.md §1 成功标准#3 + §2.3 依赖验证`
  - 该重构把 '依赖方向 Lib/ ← Providers/ ← Services/ ← Routes/ 零违规' 列为成功标准 #3，§2.3 依赖验证还专门抓出并修了一条反向 import（'ContextCompression 当前在 Lib/ 却 import @/Providers/LLM → 已违规，迁移修正'）。但验证范围只覆盖 49 个 Lib/ 文件的 own imports + importers，没有审计 Providers→Services 这条边，所以这三个 Search/Metadata provider 的 getSettings 反向导入从 '零违规' 验证里漏掉了
- **P2-6** —— 出处 `docs/plans/2026-04-29-http-retry-middleware-redesign.md line 304 ("永久熔断" + only recordSucc`
  - The audit's core complaint — "recordSuccess 永不能自愈，恢复需用户 /reload 或重启" and "add a timestamp/cooldown auto-expiry" — directly conflicts with the doc's deliberate "永久熔断 (permanent circuit-break)" choice with no auto-expiry. The finding argues a single transient 400 latching the whole service forever is 
- **P3-2** —— 出处 `docs/plans/2026-04-27-dr-baseline-report.md §Context window 硬编码过小 (line 204-211)`
  - DR 基线报告记录「修复：删除全部 12 个 FALLBACK 硬编码，改用 bundle JSON + 别名表」。这正是 FALLBACK 常量被移除的提交（git: 6698507 'ModelCapabilities aliases'）。审计 P3-2 发现注释与 CLAUDE.md（『模型能力……代码内 12 个常用模型 FALLBACK』）仍声称三层 cache→bundle→FALLBACK 存在——代码已删但文档/注释未同步，是文档漂移。
- **P3-16** —— 出处 `docs/plans/2026-03-17-structural-refactor-plan.md §Task 11 Step 2 (line 1041-1044) + 2026-`
  - 结构重构明确把 19 处动态 import 消除到『仅剩 src/Lib/Browser.ts 中的 await import("patchright")（1 处）』，并把这设为唯一文档化例外。CLAUDE.md 架构约束也写『禁止动态 import（除 Lib/Browser.ts 内 patchright 懒加载）』。审计 P3-16 发现 Logger.ts:32 `await import("pino-roll")` 与 HtmlContentExtractor.ts:57 defuddle 又引入了新的动态 import，违反该已确立的不变量并加重 SEA 打包难度。

### C.1 逐条交叉引用表

| 发现 | 状态 | 主要出处 | 关系摘录 |
|------|------|---------|---------|
| P1-1 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-28-writer-pipeline-redesign.md §4.9 新增 SSE 事件表 (line 516)` (+2) | Writer Pipeline 重设计明确定义了 `dr_review_feedback` 事件 payload `{ scores: { D1-D4 }, criticalCount: number, issueCount, priorityFixes: string[] }`，引入了独立 reviewer phase 与 D1-D4  |
| P1-2 | 🔁 精确记录过 | `docs/research/2026-05-12-dr-quality-regression-investigation.md §Bug 4 (Revision Structure Mism` (+4) | 完全相同的 bug，已详细记录: 'runTargetedRevision() (Writer.ts:651-663) counts `## ` headings in the revision output. If the count doesn't match the original section count, the entir |
| P1-3 | 📖 违反既有教训 | `docs/architecture-lessons.md §22 (#22 cache key 必须包含所有区分维度)` (+1) | 教训 #22 逐字描述了完全相同的 bug: '`get_references` 按 `paperId` 缓存结果，但 references（被引）和 citations（引用）共用同一个 cache key。先查 references 缓存后，查 citations 命中同一条缓存返回错误数据。' P1-3 是同一 bug 在 sche |
| P1-4 | 📖 违反既有教训 | `CLAUDE.md 第一原则 #8 (取消信号端到端穿透) + docs/architecture-lessons.md §23-26` (+1) | 第一原则 #8 'abort signal 必须沿调用链每层都传……新增函数签名时 checklist：调用者有 signal 吗？被调用者接受 signal 吗？中间层透传了吗？' redecompose 正是漏了'透传'这一环：调用点 deepResearchExecute 持有 signal 并已传给 runResearchAgen |
| P1-5 | 🩹 修复不完整/前提漂移 | `commit a022dcf (fix: abort-safe retries across all providers (shouldRetry excludes AbortError),` (+2) | 该 commit 触及全部 search provider 适配器（CrossRef/OpenAlex/ArXiv/Core/SemanticScholar）+ PdfSource/OCR/Metadata，统一给 withRetry 传 shouldRetry 排除 AbortError（每文件 +7 行）。但只修了'重试是否排除 ab |
| P1-6 | 📖 违反既有教训 | `docs/architecture-lessons.md §49 (#49 settings reset 区分配置和凭证) / CLAUDE.md 凭证只在用户磁盘原则` | 审计把教训 #49 + CLAUDE.md '凭证只应在用户磁盘且不随意暴露' 列为 P1-6 关联原则。CLAUDE.md LLM 配置源分层节明确 'Git 不追踪 presets/……用户预设文件含凭证，永远只在用户磁盘上'。P1-6 违反的是同一凭证保护精神 —— Springer Nature API key 经 sourceU |
| P1-7 | 🩹 修复不完整/前提漂移 | `commit 7294dfd (fix: OpenAlex select missing ids/type/language fields, 2026-04-06)` (+2) | 完全相同的 bug 类别已在 sibling provider OpenAlex 上发现并修复: commit message 'The select parameter excluded `ids`, `type`, and `language`, but the normalizer……reads……via passthrough c |
| P1-8 | 🔁 精确记录过 | `docs/research/2026-05-11-mcp-tool-feedback-investigation.md §P2 (lines 154-156)` (+3) | MCP feedback report's P2 fix item states: '`citationCount: null` 处理 — ArXiv 等不返回 citationCount 的源，过滤时视为"未知"而非"< threshold"'. This is the root design intent (null=unknown) |
| P1-9 | 📖 违反既有教训 | `docs/architecture-lessons.md §26 (lines 113-115)` (+2) | Lesson #26 'abort signal 必须端到端穿透，不能断在中间层' explicitly names `DownloadDispatch` not passing signal to download provider as a case: '`DownloadDispatch` 没传给 download provider |
| P1-10 | 🩹 修复不完整/前提漂移 | `commit a022dcf (fix: abort-safe retries across all providers) + commits 49cbe3f, ba0d717` (+2) | a022dcf touched src/Providers/PdfSource/Unpaywall.ts (added shouldRetry excluding AbortError to its withRetry); 49cbe3f ('Unpaywall Zod nullable url + ... abort signal th |
| P1-11 | 🔁 精确记录过 | `docs/plans/2026-04-29-http-retry-middleware-redesign.md §3.1 断裂点表 (line 112: 'P1 \| Non-retryab` (+2) | The redesign doc's line 135 explicitly names this code: 'FetchDownload 的自定义 shouldRetry（PDF 内容类型检查）在 http.fetch 层无法表达' — i.e. FetchDownload's custom string-matching shoul |
| P1-12 | 🩹 修复不完整/前提漂移 | `commit a022dcf (fix: abort-safe retries across all providers) — src/Providers/OCR/Mineru.ts dif` (+2) | git show a022dcf shows it ADDED the `signal?: AbortSignal` parameter to MinerU's pollUntilDone and inserted the per-iteration `if (signal?.aborted) throw AbortError` chec |
| P1-13 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-18-chunk-quality-redesign.md §1c (lines 294-303)` (+2) | This is the design doc that introduced the content_list_v2.json parsing. Its literal implementation pseudocode at line 297 is `const clv2 = JSON.parse(decode(files[clv2Ke |
| P1-14 | 🔁 精确记录过 | `docs/plans/2026-04-29-http-retry-middleware-redesign.md §3.1 (line 115: 'P4 \| search_library 静` (+3) | The redesign doc's P4 break-point is precisely this code: 'search_library 静默降级 FTS-only / LocalRetrieval.ts:56-59 / 信号丢失', and §3.2 names it part of the patch-spiral arou |
| P1-15 | 🛑 已决策(可能不修/sanctioned) | `src/Lib/UrlValidation.ts:1-3 (docstring)` (+2) | 函数 docstring 写明 'Shared by DownloadDispatch (first-hop) and BrowserDownload (second-hop)' —— 设计意图明确是要在每一跳验证（BrowserDownload.ts 确实重验了二跳），但 FetchDownload 的 impit redirect 路 |
| P1-16 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-25-doi-publisher-routing.md §3.2 (查询层) 代码块` (+1) | 这个 bug 是设计文档原样规定的：§3.2 的 DoiPrefix.ts 设计代码块写 `const path = join(process.cwd(), 'resources', 'doi-prefixes.json');`。实际 src/Lib/DoiPrefix.ts:36 逐字落地了这一行。同文档 §3.5 又规定 daemon |
| P1-17 | 📖 违反既有教训 | `CLAUDE.md 第一原则 #20 + 架构演进教训 #51` (+2) | 审计关联原则正是第一原则 #20（前提漂移/双构造路径）和教训 #51。第一原则 #20 案例：'某行为被修改...每个组件孤立看都正确，但组合产生非预期行为'。score 在持久化路径乘 10000（integer 列约束），实时和 replay 两个读者都不除——典型双构造路径标度漂移。 |
| P1-18 | 🔁 精确记录过 | `docs/plans/2026-04-25-preset-and-config-refactor.md §1 (问题定义 #8) + §2.2` (+2) | 这正是被命名为 '#8 Settings reset 丢失 API key' 的已知问题：'resetSettings() 调 loadAndMergePreset("balanced") 直接读 providers.json 覆盖 DB...reset 后用户的 credentials 全丢失'。§2.2 记录了 agent 两次提议保 |
| P1-19 | 🩹 修复不完整/前提漂移 | `git commit 4d40dd5 (fix: ServiceDownError propagation + abort handling in search/ingestion pipe` (+2) | 决定性证据：`git show 4d40dd5 -- src/Services/Online/PdfSourceDispatch.ts` 显示同一个 commit 把第 79 行从 `return null` 改成 `throw new Error('AbortError: PdfSource dispatch aborted')`（na |
| P1-20 | ⚠️ 与旧决策冲突 | `docs/plans/2026-04-23-lib-reorganization.md §1 成功标准#3 + §2.3 依赖验证` (+2) | 该重构把 '依赖方向 Lib/ ← Providers/ ← Services/ ← Routes/ 零违规' 列为成功标准 #3，§2.3 依赖验证还专门抓出并修了一条反向 import（'ContextCompression 当前在 Lib/ 却 import @/Providers/LLM → 已违规，迁移修正'）。但验证范围只覆盖 |
| P2-1 | 📌 已追踪待修 | `docs/review-prompts.md line 24 ("Library-as-Tag bug fixes")` (+3) | review-prompts.md explicitly lists "readPaperChunks library check (PaperRepository.ts)" as one of the Library-as-Tag bug fixes to verify — i.e. the cross-library read in  |
| P2-2 | 📖 违反既有教训 | `docs/plans/2026-03-16-phase-8-deep-research.md line 1674 (issue I1)` (+1) | Issue I1 "手写 interface 违反 Zod-only 规则 → 全部改为 Zod schema + z.infer<>" + CLAUDE.md 类型安全禁止模式 #3 (手写 interface 重复 Zod schema) and #4 (JSON.parse/res.json as T). P2-2's hand-w |
| P2-3 | 🩹 修复不完整/前提漂移 | `docs/plans/2026-04-30-pipeline-post-processing-unification.md lines 305-338 (Task: fulltextSour` (+2) | This doc planned to add fulltextSource: z.string().nullable() to retrieveResultSchema (Types/Library.ts) AND thread it through LocalRetrieval.ts (FTS+ANN SQL), DeepResear |
| P2-4 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-23-lib-reorganization.md line 144 (final dir structure) + lines 11-14 (succe` (+1) | The Lib/ reorganization (2026-04-23) had explicit success criterion #3 "依赖方向 Lib/ ← Providers/ ← Services/ ← Routes/ 零违规" and re-classified all 49 Lib/ files by their con |
| P2-5 | 📖 违反既有教训 | `CLAUDE.md 架构演进教训 #23/#26 + docs/architecture-lessons.md lines 101-103, 113-115` (+2) | Lesson #23 ("Promise.allSettled 之后立刻遍历结果，发现 AbortError 立即 re-throw") and #26 ("abort signal 必须端到端穿透") are exactly what runPool's worker()-catch-into-{status:rejected} vio |
| P2-6 | ⚠️ 与旧决策冲突 | `docs/plans/2026-04-29-http-retry-middleware-redesign.md line 304 ("永久熔断" + only recordSuccess/r` (+2) | The audit's core complaint — "recordSuccess 永不能自愈，恢复需用户 /reload 或重启" and "add a timestamp/cooldown auto-expiry" — directly conflicts with the doc's deliberate "永久熔断 (perm |
| P2-7 | 📖 违反既有教训 | `CLAUDE.md 架构演进教训 #51 (事件/变量命名必须匹配实际语义) + #23-26 (abort 穿透)` (+1) | Lesson #51 ("命名骗人比没有注释更危险") and #23-26 (every layer uses err.name === 'AbortError' to detect cancel) are exactly what StepCancelledError violates by setting this.name='St |
| P2-8 | 🆕 真·新问题 | `` |  |
| P2-9 | 📖 违反既有教训 | `CLAUDE.md 架构演进教训 #24 / #23 + docs/architecture-lessons.md lines 101-103` | Lesson #23 ("Promise.allSettled 之后立刻遍历结果，发现 AbortError 立即 re-throw") is the exact rule dualSearchHelper violates — rejected reasons only log.warn, never re-throw AbortErr |
| P2-10 | 📌 已追踪待修 | `CLAUDE.md 计划状态追踪 — "S2 公开 API 429 限流" (line 166)` (+1) | An open tracked item names the exact functions: "DR 期间多 agent 并发调 getS2References/getS2Citations 频繁触发 429（无 API key 限额 ~1 req/s）". The planned fix is (1) S2 API key (2) S |
| P2-11 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-03-17-structural-refactor-plan.md lines 157, 182, 278-279 (registerSearch('sema` (+1) | The provider-registry refactor wired semantic_scholar to `searchS2Bulk(plain, limit, config.apiKey)` from the start — feeding the natural-language plain query straight to |
| P2-12 | 📖 违反既有教训 | `CLAUDE.md 产品定位 §差异化壁垒 / 设计原则` (+2) | Finding cites '差异化壁垒（PDF/表格提取质量）'. CLAUDE.md lists 'PDF 提取质量' and table extraction as the core moat ('docext: ... TATR 表格'), so dropping <td> dose/PK data directly degrad |
| P2-13 | 🔗 相关上下文 | `docs/plans/2026-05-06-fulltext-table-pipeline-design.md §4.2.2 + §4.3.1` (+1) | Same subsystem the finding is in. §4.2.2 introduces 'elsevierTableToMarkdown(ceTable)' with ce:label/ce:caption handling; §4.3.1 describes reconstructing markdown from se |
| P2-14 | 🩹 修复不完整/前提漂移 | `history:Elsevier XML entity decode (session 2cb19a11, 2026-05-06, turn 65)` (+2) | EXACT same code path was discussed and PARTIALLY fixed on 2026-05-06. User: 'Elsevier XML 2 处 &amp; 未解码（processEntities: false 配置导致，影响极小）'. Assistant explained 'processEn |
| P2-15 | 📖 违反既有教训 | `docs/architecture-lessons.md 教训 #26 (line 113-114)` (+1) | 教训 #26 'abort signal 必须端到端穿透，不能断在中间层' — its source incident is precisely this class: 'IngestStep 有 signal 但没传给 parsePdf，DownloadDispatch 没传给 download provider. 用户取消查询后，OC |
| P2-16 | 📖 违反既有教训 | `CLAUDE.md 编码原则 §错误处理` (+1) | Rule: '禁止：catch { return defaultValue }、空 catch {}——掩盖错误而非修复' and '业务降级（允许）... 每次降级必须 console.warn 记录原因'. P2-16 (resolveDoiUrl + extractHtmlViaHttp catch return null with |
| P2-17 | 📖 违反既有教训 | `CLAUDE.md 第一原则 #13` (+2) | Finding cites 第一原则 #13 ('外部数据先全收，再按需用'). The deeper issue is the validation gate measuring a different artifact than what is ingested — table data the moat depends on (PK |
| P2-18 | 🛑 已决策(可能不修/sanctioned) | `history: browser providers disabled (session 32be8909, 2026-04-24, turn 52)` (+1) | User decided to disable all browser download/scrape providers: 'ft:html:browser 也禁用了吧，看来浏览器确实是吃力不讨好，完全没有使用的必要'. Assistant disabled dl:browser/s2_browser/arxiv_browser/htm |
| P2-19 | 🛑 已决策(可能不修/sanctioned) | `history: browser providers disabled (session 32be8909, 2026-04-24, turn 52)` (+1) | Same deprecation context: user disabled all in-process browser providers ('浏览器确实是吃力不讨好'), so the full-timeoutMs (30-60s) wait on non-PDF HTML landing pages affects a path |
| P2-20 | 📖 违反既有教训 | `docs/architecture-lessons.md / CLAUDE.md 教训 #58` (+2) | Finding cites 教训 #58 directly: 'Pass-through 层不能手拼字段子集——用 spread 传引用 ... 手拼 = 静默地声明我知道下游只需要这些字段，但中间层没有资格做这个判断. 判断标准：上游加了一个字段，中间层是否需要改代码？需要 → 设计有问题.' EasyScholar.ts hand-r |
| P2-21 | 🩹 修复不完整/前提漂移 | `docs/plans/2026-04-23-trace-observability-redesign.md (line 518) + 2026-04-24-trace-implementat` (+2) | This exact anti-pattern was identified AND partially fixed during the tracing redesign. Redesign doc line 518: '[x] Anthropic 移除 as unknown as 双重转换，用 SDK 类型化 event.usage  |
| P2-22 | 📖 违反既有教训 | `docs/architecture-lessons.md / CLAUDE.md 教训 #56` (+2) | Finding cites 教训 #56: '同一 interface 的所有构造路径必须满足相同的字段完整度契约 ... 检查方法：grep 所有返回该类型的函数，逐个对比.' P2-22 is exactly a契约 inconsistency: VLLMScore.ts:90-95 throws on length mismatch |
| P2-23 | 📖 违反既有教训 | `CLAUDE.md 第一原则 #8 + 架构演进教训 #23-#26 (docs/architecture-lessons.md:111)` (+2) | Violates abort-end-to-end rules: "abort signal 端到端穿透，不能断在中间层". Lessons #23-26 require throwing/re-throwing AbortError so cancellation propagates; silently returning on si |
| P2-24 | 🆕 真·新问题 | `` |  |
| P2-25 | 📖 违反既有教训 | `CLAUDE.md 架构演进教训 #26 (Abort Signal 端到端: "Promise.allSettled 后遍历结果，发现 AbortError 立即 re-throw")` (+1) | Audit tags 关联原则 教训 #26. The codified rule covers Promise.allSettled; pMap with stopOnError:false is the same anti-pattern — per-item catch turns abort into a normal rejec |
| P2-26 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-03-17-structural-refactor-plan.md:652 (`this.name = "AbortError";`)` (+1) | A prior refactor plan explicitly set `this.name = "AbortError"` for the cancellation error class, establishing the project convention that synthetic abort errors must car |
| P2-27 | 🔗 相关上下文 | `docs/plans/2026-03-17-structural-refactor-plan.md:926 ("Embed-failed cleanup 的 'pending' 检查")` (+1) | Documents the exact cleanup logic P2-27 critiques: "当前 OnlineSearch 在 embed flusher 失败后，只清理 `embeddingStatus !== \"ready\"` 的 work". P2-27's root cause is precisely that  |
| P2-28 | 🔗 相关上下文 | `docs/research/2026-04-23-reranker-score-discrimination.md:168` | Identifies the auto-index-build path: "HNSW 索引自动建：`src/DB/Seed.ts:ensureVectorIndex()` + `src/Services/Ingestion/EmbeddingWriter.ts:maybeRebuildIndex()`". Same function P |
| P2-29 | 🩹 修复不完整/前提漂移 | `docs/plans/2026-03-16-content-addressed-storage.md §"Step 3: 修改 cleanupFailedWork" (lines 297-3` (+2) | The content-addressed-storage migration DELIBERATELY rewrote cleanupFailedWork to resolve the PDF *file* path via contentHash ("改为通过 `contentHash` 推导正确路径", `contentPath(r |
| P2-30 | 📖 违反既有教训 | `CLAUDE.md 第一原则 #9 (缓存 key 必须包含所有区分维度)` (+1) | Audit tags 关联原则 第一原则 #9 + 并发安全. The cache key (query\|paperIds\|topK\|allLibraryIds\|filters) omits queryId / DR run identity — the distilled rule "如果这个参数变了，缓存还有效吗?不确定就加进 |
| P2-31 | 📌 已追踪待修 | `history:DR evidence audit denominator — session bd2d34fd (2026-04-29 turn 134)` (+2) | User: "其他library的论文如果相关的话也可以引用吧". Assistant concluded the audit metric design was flawed ("问题只在 audit 的分母...audit 的分母应该改成被引论文里有多少能追溯到 evidence chunk（引用完整性），而不是搜到过的论文里有多少被 |
| P2-32 | 📖 违反既有教训 | `CLAUDE.md 架构演进教训 #51 (命名匹配语义) + 第一原则 #20` (+1) | Audit tags 关联原则 教训 #51 + 第一原则 #20. A field literally named subQuestion that stores an opaque todo item id is the exact "命名骗人" failure mode; the id then flows into the red |
| P2-33 | 🩹 修复不完整/前提漂移 | `docs/plans/completed-archive.md §「DR Writer / HTTP / Data Model (2026-04-28~30)」(line 92)` (+2) | 「DR Writer Pipeline 重设计（2026-04-28→30）：串行写作 + ... handoff 隔离」被记为已完成。ResearchStatus handoff 结构被保留实现，但 keyPaperIds/openQuestions 的填充未真正落地（硬编码空数组），是重设计落地时遗漏的一块。 |
| P2-34 | 🩹 修复不完整/前提漂移 | `docs/plans/completed-archive.md §「搜索过滤能力缺口 P0-P3 全部完成」(line 133)` (+2) | 「P0 paperType 过滤（includePaperTypes/excludePaperTypes）……P3 language 过滤……`mergeFilters` 同步传播新字段」记为全部完成。即过滤 schema + 运行时过滤 + merge 都做了，但 query_filters 表的列与 insertQueryFilter |
| P2-35 | 🩹 修复不完整/前提漂移 | `commit 9b3a641 「fix: lazy-init sqlite.prepare in ReindexPipeline — fix empty-DB first startup c` (+1) | ReindexPipeline 的顶层 sqlite.prepare 空库首启崩溃已被 9b3a641 惰性化修复（CLAUDE.md MCP 工具质量修复条目记为「空库首次启动崩溃 ReindexPipeline 顶层 sqlite.prepare 惰性化」）。但 ftsSearchMulti（LocalRetrieval.ts:206 |
| P2-36 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-07-retrieval-quality-redesign.md §「不改的部分」(line 412) + 文件清单 (line 516)` (+1) | redesign 明确列「per-work 多样性（CandidateFusion.ts）：不改。MAX_PER_WORK=2 在 blending 前已生效」。即「reranking/blending 前施加 MAX_PER_WORK=2 cap」是一次有意保留的设计决策。P2-36 把这一决策标记为违反 #41-#43——审计也注意到 |
| P2-37 | 📖 违反既有教训 | `docs/architecture-lessons.md 教训 #10（每张子表都必须有 FK CASCADE，无例外）末句 + CLAUDE.md DB 规范 #10` | #10 明确规则「Schema.ts 和 Seed.ts 必须同步」。P2-37 正是该规则违反：Seed.ts 创建 zoteroSyncVersion 列（CREATE + ALTER）但 Drizzle Schema.ts libraries 定义没有该列，迫使 Zotero.ts 用裸 SQL 读写——这是 Schema-of-r |
| P2-38 | 🩹 修复不完整/前提漂移 | `commit d932487 「fix(db): add FK CASCADE on media.queryId — eliminates manual delete」` (+2) | 教训 #10 案例（media.queryId 缺 CASCADE）已被 d932487 修复，消除手动删除。但同类的 queries.libraryId 缺 CASCADE 未被同步修复——所有其他兄弟子表（library_works/evidence_objects/query_filters/contexts/media/dr_ev |
| P2-39 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-03-19-paper-metadata-enhancement.md §3.2「新建 paper_references 表」(lines 93-121)` (+2) | paper_references 表 schema 在此被刻意设计为只存 cited_doi/cited_s2_id/cited_title/cited_authors/cited_year/cited_journal/source，明确「只存搜索引擎需要的元数据，不做文献管理」，未加 citation_count/abstract/is |
| P2-40 | 📖 违反既有教训 | `CLAUDE.md §架构约束「编排层职责边界」+ 第一原则 #4` (+1) | 「编排层（QueryExecutor、OnlineSearch 等）不直接 db.*，通过 Services/*/Repository.ts 操作」+ 第一原则 #4「编排层只做编排……注册表不做业务逻辑」+ 依赖方向 Services <- Routes。P2-40 的 Media.ts 在 GET handler 内直接 import |
| P2-41 | 🆕 真·新问题 | `` |  |
| P2-42 | 🔗 相关上下文 | `docs/plans/2026-04-26-frontend-prep-backend-fixes.md §2.3「dr_ask_user 的 options 字段格式不统一」(lines ` | 该节讨论 dr_ask_user 的两条触发路径（Orchestrator checkpoint 用 string[]，Agent ask_user 工具用 {label, description?}[]）options 格式不统一，建议统一为 {label}[] 并加 isCheckpoint。这是 P2-42 所渲染的 checkpo |
| P3-1 | 📌 已追踪待修 | `docs/plans/2026-03-17-structural-refactor-plan.md §Task 11 Step 3 (line 1046-1056)` (+1) | 结构重构计划明确列出「Step 3：文件行数检查——确认所有修改后的文件不超过 600 行」并逐文件给出目标行数（QueryExecutor ~200、OnlineSearch ~250 等）。该检查曾针对部分文件执行，但 CLI.ts、DR 集群（Tools/Writer/AgentLoop/Prompts）等 12 个文件后续重新膨胀 |
| P3-2 | ⚠️ 与旧决策冲突 | `docs/plans/2026-04-27-dr-baseline-report.md §Context window 硬编码过小 (line 204-211)` (+1) | DR 基线报告记录「修复：删除全部 12 个 FALLBACK 硬编码，改用 bundle JSON + 别名表」。这正是 FALLBACK 常量被移除的提交（git: 6698507 'ModelCapabilities aliases'）。审计 P3-2 发现注释与 CLAUDE.md（『模型能力……代码内 12 个常用模型 FALL |
| P3-3 | 🔗 相关上下文 | `docs/plans/2026-04-25-preset-refactor-and-testing-handoff.md (line 20-22, 57)` | 该 handoff 记录「ModelCapabilities 三层加载（DATA_DIR cache → resources bundle → FALLBACK）」与「M2: ModelCapabilities 改 z.infer<typeof modelCapabilitiesSchema>」。即 ModelCapabilities 的 |
| P3-4 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-29-http-retry-middleware-redesign.md §4.1.1 (line 213-218)` | HTTP retry 重设计文档把 P3-4 批评的那段代码原样写进 §4.1.1 defaultShouldRetry：`if ("retryable" in err && (err as { retryable: boolean }).retryable === false) return false;`。这是 `as` 转换的来源（ |
| P3-5 | 🩹 修复不完整/前提漂移 | `docs/research/2026-04-23-reranker-score-discrimination.md §1 + docs/plans/2026-04-23-performanc` (+1) | 默认 Embedding/Reranker 已从 Qwen3-VL-Embedding-2B / Qwen3-Reranker-0.6B 切换到 -8B 变体：reranker 0.6B→8B 切换报告（『Qwen3-Reranker-0.6B 不可用，切到 SiliconFlow 8B』），perf handoff 表里默认 embed |
| P3-6 | 🆕 真·新问题 | `` |  |
| P3-7 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-29-http-retry-middleware-redesign.md §3 (line 49) + §4.1.1 (line 224-226)` | retry 重设计文档把『保持单一 choke point』作为明确设计意图（ServiceHealth『集成到 withRetry 内部作为 pre-check + post-failure hook，保持单一 choke point』），并在主循环写 `throw isLast ? wrapFinalError(err, label) |
| P3-8 | 🔗 相关上下文 | `docs/plans/2026-04-22-reindex-mechanism-design.md (line 265)` | Reindex 设计文档定义 `GET /api/reindex/stream → 重连到运行中的任务（复用 TaskRegistry attachObserver）`，并强调『复用查询/上传/Zotero 的后台任务模式』。但只设计了 attachObserver（ring buffer 尾部回放 last 500），未设计像 Quer |
| P3-9 | 🆕 真·新问题 | `` |  |
| P3-10 | 🆕 真·新问题 | `` |  |
| P3-11 | 🔗 相关上下文 | `docs/plans/2026-04-25-pipeline-provenance-tracking.md (line 223, 373-401, 467-479)` | Provenance tracking 设计文档定义了 PaperFunnelEntry 的 `death` 字段（含 survived_to_evidence / metadata_filter / rank_below_topN 等枚举）和各闸门 recordXxx 写入点（『每个闸门更新对应字段』『失败原因写入对应论文的 funne |
| P3-12 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #29 (line 125-127)` (+1) | P3-12 是教训 #29『死代码不会自动消失，必须定期清扫』的又一实例（被新抽象 createObserverSseResponse 取代后旧函数未删）。审计『模式 F：死代码/文档漂移』也把 createSseResponse 列为未用导出之一。 |
| P3-13 | 🆕 真·新问题 | `` |  |
| P3-14 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-07-handoff-logging-and-retrieval.md (line 13) + docs/plans/2026-04-06-loggin` | 日志重设计 handoff 明确把 `output:true → 跳过` 作为 SplitTransport 的有意设计（『src/Lib/SplitTransport.ts — 自定义 stream：诊断日志 → stderr，output:true → 跳过』）。审计 P3-14 指出实现用字符串匹配 raw JSON `if (ch |
| P3-15 | 🔗 相关上下文 | `docs/plans/2026-04-25-preset-and-config-refactor.md §2.3 数据路径统一 (line 69) + docs/plans/2026-04-` | config 重构确立『所有运行时数据（DB、lancedb、traces、OCR cache、papers、logs、user presets、model_capabilities cache）都走 DATA_DIR』并统一了 8 处硬编码路径（Tracer、PipelineConstants、ContentStore、Papers r |
| P3-16 | ⚠️ 与旧决策冲突 | `docs/plans/2026-03-17-structural-refactor-plan.md §Task 11 Step 2 (line 1041-1044) + 2026-03-17` | 结构重构明确把 19 处动态 import 消除到『仅剩 src/Lib/Browser.ts 中的 await import("patchright")（1 处）』，并把这设为唯一文档化例外。CLAUDE.md 架构约束也写『禁止动态 import（除 Lib/Browser.ts 内 patchright 懒加载）』。审计 P3-16 |
| P3-17 | 🔗 相关上下文 | `CLAUDE.md §计划状态追踪「MCP 工具质量修复」行 (line 169) + docs/research/2026-05-11-mcp-tool-feedback-investig` | CLAUDE.md MCP 工具质量修复条目记录附带修复『HTML 表格 FTS 索引质量（htmlTableToMarkdown 归一化）』。审计 P3-17 触及同一 htmlTableToMarkdown 函数，但关注的是不同维度——它用 `const getRow = (tr: any)` / `cell.textContent  |
| P3-18 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-22-reindex-mechanism-design.md §4.2 "EmbeddingTableRouter 模块" (lines 132-166` (+2) | The reindex design doc deliberately specs `新文件 src/Lib/EmbeddingTableRouter.ts` with module-level mutable state exactly as the finding flags: `let _writeTable: string = " |
| P3-19 | 🔁 精确记录过 | `docs/plans/2026-03-14-code-audit-report.md LOW section, line 138` | Prior audit listed `SemanticScholarBrowser.ts:61 — parseInt 缺 radix` as a LOW finding (line number shifted from :61 to :99 as code moved). Report §状态 shows '[ ] Low 级别问题（ |
| P3-20 | 📌 已追踪待修 | `CLAUDE.md 计划状态追踪 §搁置 "Google Scholar Provider" row (cites docs/research/2026-04-15-google-schol` (+1) | Tracking table records 'Google Scholar Provider ... 代码保留但默认禁用' as a shelved item, confirming the keep-disabled state is intentional and tracked. |
| P3-21 | 📖 违反既有教训 | `docs/architecture-lessons.md 教训 #31 "不手写 XML/JSON 解析——用标准库" (lines 135-137)` | #31 (distilled from 2026-03-26 ApiExtractor rewrite) explicitly names '实体引用' (entity references) as one of the things hand-rolled regex parsing of Elsevier/Atom XML handl |
| P3-22 | 📖 违反既有教训 | `docs/architecture-lessons.md 教训 #56 (字段完整度契约) — referenced via CLAUDE.md 接口契约完整性` (+1) | Finding explicitly cites #56. CLAUDE.md #56: '同一 interface 的所有构造路径必须满足相同的字段完整度契约... 硬编码 [] 或 "" 的字段 = 隐性数据丢失,只在特定使用模式下暴露.' The Elsevier path's hardcoded `references: []`  |
| P3-23 | 📖 违反既有教训 | `docs/architecture-lessons.md 教训 #31 "不手写 XML/JSON 解析——用标准库" (lines 135-137)` (+1) | #31's exception clause ('唯一例外：从 HTML 中提取特定属性值... 如果你需要遍历子节点或提取嵌套结构,用解析库') is the basis on which the finding itself argues full Zod over arbitrary recursive JATS/Elsevier  |
| P3-24 | 🔁 精确记录过 | `docs/plans/2026-03-14-code-audit-report.md LOW section, line 140` (+1) | Prior audit flagged `FetchDownload.ts:35-37 — headCheckPdfUrl 空 catch` as LOW (lines shifted to :30-34,48-50). Report status '[ ] Low 级别问题（待持续改进）' — never fixed. Same emp |
| P3-25 | 🆕 真·新问题 | `` |  |
| P3-26 | 🩹 修复不完整/前提漂移 | `docs/plans/2026-03-14-code-audit-report.md MEDIUM M8, line 106` | Prior audit M8: `CrossRef.ts:37, OpenAlex.ts:38 — 占位符邮箱 dev@example.com`. Report §状态 claims '[x] P2 修复（... M1-M26 除 M23 全部修复）' i.e. M8 was supposedly fixed. But the findi |
| P3-27 | 📌 已追踪待修 | `src/Routes/Papers.ts:293-294 inline `// TODO: doi??title key collides when two no-DOI papers sh` (+1) | The collision is acknowledged by an explicit in-code TODO at both call sites. Grep of CLAUDE.md/docs for candidateId / 'doi??title' / collision returns NO tracking entry  |
| P3-28 | 🩹 修复不完整/前提漂移 | `docs/plans/2026-03-14-code-audit-report.md MEDIUM M10 (line 108) + M17 (line 115) + LOW "DB/Cli` (+1) | Prior audit M10 `PaddleOCR.ts:219 — 相对路径存储媒体文件`, M17 `Routes/Papers.ts:8 — UPLOAD_DIR 相对路径`, and LOW DB/Client.ts relative DATA_DIR all flagged relative/cwd-based path re |
| P3-29 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-05-06-ocr-pipeline-upgrade-design.md Phase 3 PostProcessor simplification (line` (+1) | Documents the `removeWatermarks` step and the deliberate fix '`removeWatermarks`：添加数字归一化修复（normalizeForWatermark 加 .replace(/\d+/g, "#")）'. This digit-normalization is ex |
| P3-30 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-04-18-chunk-quality-redesign.md Fix 3 "MarkdownToRegions 识别 HTML img/table" (li` (+1) | Fix 3 deliberately specced the exact collection algorithm the finding flags: '检测 <table 开始 → 收集到 </table> → 创建 type:"table" region'. The design relied on a closing </tabl |
| P3-31 | 🩹 修复不完整/前提漂移 | `docs/plans/2026-04-23-trace-observability-redesign.md line 521 + docs/plans/2026-04-24-trace-im` (+1) | The identical shouldRetry-missing-AbortError-exclusion bug was already found and fixed for a sibling provider: '[x] VLLMScore.withRetry 补 shouldRetry 排除 AbortError' and ' |
| P3-32 | 🛑 已决策(可能不修/sanctioned) | `docs/research/2026-04-30-cache-hit-rate-investigation.md §3.7 table (line 202) + §4.1 architect` (+1) | Documents that oversize-region splitting was deliberately moved to the convergence point ObjectProjection (`splitOversizedRegions()`, MAX_REGION_CHARS=3000) and that the  |
| P3-33 | 📖 违反既有教训 | `CLAUDE.md 编码原则 → 类型安全 禁止模式 #1 (`Record<string, unknown>` 代替真实类型) + LLM 输出规则 "jsonrepair → JSON.` (+1) | The `(delta?.reasoning_content ?? delta?.reasoning) as string` read via a Record substitute cast is forbidden pattern #1; the documented correct approach for off-spec LLM |
| P3-34 | 🆕 真·新问题 | `` |  |
| P3-35 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #56 (also CLAUDE.md 接口契约完整性 #56)` | Lesson #56 '同一 interface 的所有构造路径必须满足相同的字段完整度契约' is exactly the #56-inconsistency the audit cites: Anthropic.ts:22 / Gemini.ts:18 re-parse tool args (toolArgsSchema.parse( |
| P3-36 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #7 (搬迁代码不复制粘贴)` (+1) | Lesson #7 cites the exact same anti-pattern: 'getCachedReferences 搬迁时原样复制了 JSON.parse(r.citedAuthors) as string[]（违反 Zod 规则 #4），代码审查才发现'. P3-36's EmbeddingWriter.ts:112 J |
| P3-37 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #13 (批量 INSERT/UPDATE 必须尊重 SQLITE_MAX_VARIABLE_NUMBER 999) + C` | Lesson #13 mandates 'const BATCH = Math.floor(900 / 列数), 循环 .slice(i, i + BATCH)'. The audit explicitly tags P3-37 with '(#10-14)'. Note the finding observes the LanceDB  |
| P3-38 | 📌 已追踪待修 | `docs/plans/2026-03-17-structural-refactor-plan.md §Task 5 (DB Repository — Ingestion 操作封装) + do` (+1) | The structural-refactor plan created IngestionRepository.ts (findExistingWork/getWorkEmbeddingStatus) precisely to 'remove direct db access from OnlineSearch'. structural |
| P3-39 | 🔗 相关上下文 | `git commit 4ae508d (feat: add title+author fingerprint dedup to ingestFromFullText) + dc9c6b0 (` | These two commits introduced/refactored the ingestFromFullText dedup logic the finding flags (contentHash = sha256(abstract + sections.text)). The dedup design was the su |
| P3-40 | 📖 违反既有教训 | `CLAUDE.md 第一原则 #4 (代码按领域归属放置) + 文件与结构「纯函数（无 I/O、无状态）属于 Lib/，不住在编排层 Service 文件中」` (+1) | CLAUDE.md explicitly: '通用逻辑放 Lib/，领域操作放对应 Services/' and '纯函数（无 I/O、无状态）属于 Lib/，不住在编排层 Service 文件中'. P3-40 is a pure function (createHash + string normalization) living i |
| P3-41 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #26 (abort signal 必须端到端穿透) + #23 (allSettled 后传播 AbortError); ` | Lessons #23/#26 require that catch/allSettled paths re-throw AbortError rather than treat it as ordinary failure. P3-41's expanded-ANN catch lacks the 'if (signal?.aborte |
| P3-42 | 🛑 已决策(可能不修/sanctioned) | `docs/architecture-lessons.md §教训 #11 (names 'applyFilters' SELECT *) + docs/plans/phase-3-local` (+1) | applyFilters was originally an ACTIVE internal function in the phase-3 design (phase-3-local-retrieval.md:363 'function applyFilters(...) { db.select().from(works).where( |
| P3-43 | 🔗 相关上下文 | `docs/plans/2026-04-28-search-filter-gap-analysis.md §1.1 (minImpactFactor/maxSciQuartile/exclud` (+1) | The gap-analysis documents these journal-quality filters as implemented '带 tier 降级 fallback' but does not document the audit's specific concern: papers whose journal is a |
| P3-44 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #11 (禁止 db.select().from(table) SELECT *，必须列投影) + CLAUDE.md DB` | Lesson #11 forbids multi-row SELECT * and lists the ≤8-column / single-row exceptions. P3-44 reads contexts (21 cols) and media (9 cols) with multi-row .all() and no proj |
| P3-45 | 📖 违反既有教训 | `CLAUDE.md 编码原则/错误处理「禁止：空 catch {}——掩盖错误而非修复」+ docs/architecture-lessons.md §教训 #7` (+1) | The error-handling rule explicitly bans '空 catch {}' as 掩盖错误. P3-45's PaperRepository.ts:57-63 'try { ...z.array().catch([]).parse(JSON.parse(w.authors)) } catch { }' is  |
| P3-46 | 🔗 相关上下文 | `docs/research/2026-05-11-mcp-tool-feedback-investigation.md §Issue 1 (ingest_papers 静默失败 — onFa` (+1) | Issue 1 dissects the same fallback machinery (AcquisitionPipeline.processPaper → onFallback?.(paper) + stats.fallback++ → Operations.ingestPapers onFallback=undefined → 硬 |
| P3-47 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #51 (事件/变量命名必须匹配实际语义) + CLAUDE.md 教训 #51` (+1) | Lesson #51 '命名在语义上必须精确' / '命名骗人比没有注释更危险' is the principle violated: throwing `new Error('AbortError: ...')` puts 'AbortError' in the message but .name stays 'Error', so d |
| P3-48 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #23/#26 (Promise.allSettled/race 后必须传播 AbortError; abort 端到端穿透` (+1) | Lesson #23: 'Promise.allSettled 之后立刻遍历结果，发现 AbortError 立即 re-throw'. P3-48's raceFirstSuccess catches abort per-provider returning null and, when all null, resolves null  |
| P3-49 | 📖 违反既有教训 | `docs/architecture-lessons.md §教训 #11 (禁止 SELECT *，必须列投影) + CLAUDE.md DB规范` (+1) | Lesson #11 forbids multi-row SELECT * (exception: single-row .get() or ≤8-col small tables); works has ~37 columns including large blobs (abstract/acquisitionTrace/source |
| P3-50 | 📖 违反既有教训 | `docs/architecture-lessons.md:103 (教训 #24 区域)` (+1) | 教训 #24 规则原文：「`Promise.allSettled` 之后立刻遍历结果，发现 `AbortError` 立即 re-throw。对于非 abort 的 rejected 结果可以降级处理。」P3-50 的 `catch { return { url, valid: false }; }` 正是把 abort 当普通失败吞掉， |
| P3-51 | 📖 违反既有教训 | `docs/architecture-lessons.md:97-99 (教训 #22)` | 教训 #22「cache key 必须包含所有区分维度」原文：「写 cache 时列出所有入参，逐个确认"如果这个参数变了，缓存还有效吗？"不确定就加进 key。」该教训本身蒸馏自 get_references references/citations 共用 cache key 的真实 bug。P3-51 的 queryHash 漏掉 m |
| P3-52 | 🆕 真·新问题 | `` |  |
| P3-53 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-03-16-phase-8-deep-research.md:182-183, 1164` (+1) | Phase 8 设计文档把 claim schema 定义为 `supportingEvidence: z.array(z.string())` + `contradictingEvidence: z.array(z.string())`，并在 prompt 模板中用 `supported by [...], contradicted b |
| P3-54 | 📖 违反既有教训 | `CLAUDE.md §编码原则/类型安全 + §API 设计原则:313` | 类型安全禁止模式 #4「`JSON.parse(...) as T` 无验证」+ 「外部数据入口（JSON.parse / DB / 文件）：`schema.parse(data)` 一次验证」；API 设计原则:313「Zod 验证一切…handler 里零 `as`」。P3-54 在 Routes/Queries.ts:302-308 |
| P3-55 | 🛑 已决策(可能不修/sanctioned) | `history:paper-qa-ui 2026-04-30 (session edabe3bd… turn 34)` (+1) | 用户问「5个chunk的限制够吗」，结论「保持 5 吧」——明确决定 read_paper 单次最多 5 chunks（当前 chunk ±2），理由是对 cache/context 更友好。P3-55 发现两套 schema 对这个「5」的 inclusive/exclusive 实现不一致：MCP `endChunk-startChu |
| P3-56 | 🆕 真·新问题 | `` |  |
| P3-57 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-03-17-fulltext-extraction-integration.md:115-117；docs/research/2026-03-30-domai` (+1) | 原始 normalizedPaperSchema 设计文档显式写 `landingPageUrl: z.string().nullable().default(null)` / `publisherDomain: z.string().nullable().default(null)`（含注释「出版商页面 URL」「用于匹配策略」）。即  |
| P3-58 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-05-09-mcp-atomic-tool-redesign.md:235 (search_library 输出 schema)` (+1) | MCP 原子工具重设计文档把 search_library 输出字段定义为 `chunkIndex: number`（连同 objectId/content/score）。即字段名 chunkIndex 是有意设计，本意应填 chunk 索引；P3-58 发现 Routes/Queries.ts:428 实际填的是 `ce.rank`（检 |
| P3-59 | 🔗 相关上下文 | `docs/plans/2026-03-16-phase-8-deep-research.md:51, 570` (+1) | Phase 8 设计把 searchMode 扩展为 `z.enum(["local","online","hybrid","deep_research"])`（「searchMode 新增 deep_research」）。这正是导致 Schema.ts 注释 `local\|online\|hybrid` 过时的源头——deep_res |
| P3-60 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-05-10-docext-package-extraction.md §3.2:81-85` (+1) | docext 抽包设计 §3.2「消费者 API 层级」选定方案 B：「包封装生命周期（init/dispose），消费者直接用」，并「主项目删除 NativeAddonManager.ts」。这正是 P3-60 中 Daemon.ts 直接 `import { dispose } from "@citemine/docext"` 调 d |
| P3-61 | 🛑 已决策(可能不修/sanctioned) | `docs/superpowers/specs/2026-03-18-embedding-reranker-provider-design.md:404` (+1) | 设计文档明确写：「注：factory 中的 switch/case 不违反"禁止 switch/case dispatch"原则——该原则针对的是编排层（QueryExecutor 等），factory 是 provider 层内部的构造逻辑。」即 Embedding/Reranker/LLM factory 的 switch/case  |
| P3-62 | 📖 违反既有教训 | `CLAUDE.md §架构约束/依赖方向 + docs/plans/2026-03-17-structural-refactor.md:87-92` (+1) | 依赖方向规则原文「禁止动态 import（除 Lib/Browser.ts 内 patchright 懒加载）」。结构重构文档（2026-03-17）明确「消除的动态 import：19 处 → 剩余 1 处（Browser.ts 内部的 patchright 懒加载）」，并逐条列出保留例外。P3-62 的 HtmlContentExtr |
| P3-63 | 🛑 已决策(可能不修/sanctioned) | `docs/plans/2026-03-17-structural-refactor.md:57-85 (改动 1：Provider Registry)` (+1) | 结构重构设计有意「新增 Lib/ProviderRegistry.ts」并在 registerProviders() 中静态 import 所有 provider 适配器以消除 19 处动态 import。即 ProviderRegistry 放在 Lib/ 且导入整个 Providers 层是有意设计（registry 集中注册机制）。 |
| P3-64 | 🛑 已决策(可能不修/sanctioned) | `CLAUDE.md §API 设计原则:311-312` | CLAUDE.md:311「不用 REST 语义：POST + body 处理一切，不用 URL params / PUT / PATCH / DELETE」与紧邻的:312「前端全权负责编辑：GET 拿完整对象」。即规则本身已含 GET 拿完整对象的例外。P3-64 指出 Media/Papers/Queries/Reindex/Zot |
| P3-65 | 🆕 真·新问题 | `` |  |
### C.2 来自历史对话的关键补充:2026-03-16 已有一轮"修/不修"决策表

> 来源:claude-history session `a7ec6716`(2026-03-16),turn 25 & 27 —— 一次针对外部安全审计意见的**逐条决策**。docs-xref agent 只能不稳定地访问聊天历史,捕到了 P1-15/P2-29,但下面这张完整决策表(尤其 search abort 与 duration 细节)需要主循环的 history 搜索才能还原。**它直接改变了 pattern A(abort)和若干安全发现的优先级。**

当时以"绑 127.0.0.1 的单用户桌面应用"威胁模型,明确判定 **不修** 的项(本次审计重新报出):

| 本次发现 | 2026-03-16 决策 | 当时理由(原文) |
|---|---|---|
| **P1-15** SSRF guard 被重定向绕过 | 🛑 不修(两轮重申) | "DNS rebinding 需攻击者控域名且诱导用户搜到,场景极不现实;redirect 目标仍是出版商合法 URL" |
| **P1-5** search adapter 丢 signal | 🛑 不修 | "资源浪费,不是 bug。搜索几秒就结束,不值得给所有 search provider 加 signal 透传" |
| **P2-29** 媒体内部路径泄漏 | 🛑 不修 | "桌面应用,前端需要路径展示图片" |
| dualSearch 吞失败(≈P1-19 / SW-ABOR-7) | 🛑 不修 | "日志语义问题,0 results 上层处理正确" |
| OCR race loser 不取消 | 🛑 不修 | "OCR 幂等,loser 跑完就结束,不影响正确性" |
| upload 无大小/magic-number 校验 | 🛑 不修 | "用户上传自己的文件,DoS 自己不是威胁模型" |
| settings 明文返回前端 | 🛑 不修 | "前后端同机同用户,key 是用户自己的" |

当时判 **修** 且已修复的:OCR 共享可变状态 + PaddleOCR 图片超时(`1dbd985`)、paperQueue 死锁 + semaphore 取得后检查取消(`df15a65`)、OCR 零 region throw / ocrSem 双释放 / embed 清理(`773b731`)。

**关键 duration 纠偏(为什么 pattern A 不能整体打"已决策不修"):** 2026-03-16 否决 search abort 的唯一理由是**"搜索几秒就结束"**。但本次 pattern A 还覆盖了**时长完全不同**的路径:
- **P1-12 OCR abort** —— MinerU 不可中断轮询达 `MAX_POLL_ATTEMPTS×POLL_INTERVAL = 180s`;
- **P1-9/10/11 下载 abort** —— 单次 30–60s;
- **P1-4 DR re-decompose** —— 分钟级 LLM 调用。

这些**不在"几秒就结束"的射程内**,旧的"不修"理由不成立。**结论:P1-9/10/11/12/4 比当年被否的 P1-5(search)更值得修;而 P1-5 / dualSearch / OCR-race 可沿用 2026-03-16 的"不修",除非将来转云端多用户(威胁模型改变)。**

**一个被前提漂移戳穿的旧决策 —— P1-6:** 2026-03-16 判 "fileLocation 暴露不修",前提是 **"fileLocation 只是本地路径"**。但 P1-6 发现它现在有时装着 **含 `api_key` 的 Springer URL**,且 fileLocation **会经 Zotero 导出**(当年决策表 #10 自己写明"Zotero 导出用它")。前提已漂移 —— 旧决策覆盖不到"路径里藏了凭证",**P1-6 应修**(教训 #20 前提漂移的又一实例)。
