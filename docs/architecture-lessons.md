# 架构演进教训（完整版）

> 精简版见 `CLAUDE.md` 架构演进教训部分。教训 #1–#9、#15–#17、#19–#26、#29–#33、#37 的核心规则已蒸馏入 `CLAUDE.md` 第一原则（全文 `docs/first-principles.md`）；#49 已过时。

> 完整复盘见 `docs/plans/2026-03-19-pipeline-restructure.md` 和 `2026-03-20-library-layer-consolidation.md`

**1. 抽象必须贯彻，否则比没有更糟**
`BaseStep` 设计了 semaphore/abort/timing/progress/fallback 五个横切关注点，但只有 PDF→OCR 路径接入；fulltext 路径绕过 BaseStep 直接调底层，download 路径在 OnlineSearch 里手写并发控制。结果：同样的横切关注点三处各写一遍，行为不一致，fulltext 路径无 semaphore（50 篇并发打 HTML 无限流）。
**规则：引入抽象后所有同类路径必须接入。"暂时不需要"要么现在接（成本低），要么不引入这个抽象。**

**2. 流式改造必须完整迁移**
`searchAcademicDatabases`（search + dedup + S2 enrich + journal quality + filter 一体化）改成流式 `streamSearchProviders` 后，enrichment 和 filter 步骤没有同步迁移，旧函数变成死代码。结果：`onlineSearch` 缺 S2 batch enrichment + journal quality，用户过滤条件完全失效，去重质量下降。
**规则：重构旧函数时逐条核对每个步骤是否在新流程中有对应，删旧函数前确认所有功能已迁移。**

**3. 编排层不能跨层访问底层**
`OnlineSearch.ts` 直接 `db.select(works)` 做 cross-library 复用检查，直接调 `IngestionRepository`、`ContentStore`、`Ingestion` 的内部函数。结果：540 行，5 个跨层 import，改任何一层都可能破坏它。
**规则：编排层只调同层或下一层的公开接口，需要底层数据通过 Repository，不直接 `db.*`。**

**4. 两阶段批处理是性能陷阱**
获取阶段（fulltext/download）全部完成后才开始入库阶段（OCR/embed）。Paper A 在 t=2s 拿到 fulltext，要等 Paper Z 在 t=30s 下载完才能开始入库。
**规则：多阶段管线流式连接（获取一篇立刻入库），不在阶段之间设批处理边界。**

**5. 注册表只做注册，不做业务**
`ProviderRegistry.ts` 混入了 4 个 normalize 函数 + 工具函数，每加一个 search provider 都要改注册表。
**规则：注册表只负责 name → factory 映射，数据转换（normalize）、工具函数属于各自的 Provider 文件。**

**6. 代码住在抽象所属位置，不是第一个调用者处**
`DeepResearchRepository.ts` 包含 8 个通用库操作函数（getPaperMetadata、listLibraryPapers 等），因为 DR 是第一个需要它们的功能就放在 DR 路径下。结果：前端、CLI、评测框架都必须 import `Services/Query/DeepResearch/`。
**规则：新建函数前先问「这个操作属于哪个领域？」，通用库操作属于 `Services/Library/`，不属于第一个消费者。**

**7. 搬迁代码不复制粘贴**
`getCachedReferences` 搬迁时原样复制了 `JSON.parse(r.citedAuthors) as string[]`（违反 Zod 规则 #4），代码审查才发现。
**规则：搬迁是修正旧债的最佳时机，逐函数过一遍编码规则（Zod 验证、错误处理、类型安全）。**

**8. 纯函数不住在 Service 文件**
`dedup()`（无状态纯函数）定义在 `OnlineSearch.ts`（编排层），把 `searchAndIngestPapers` 搬到 `Library/Operations.ts` 时产生侧向跨服务依赖。
**规则：纯函数（无 I/O、无状态）属于 `Lib/`，不混在编排层 Service 中。**

**9. 提取常量后全局搜索所有副本**
提取 `EMBED_FLUSH_SIZE` 到 `Lib/PipelineConstants.ts` 后，`IngestionPipeline.ts` 里还有一份独立的 `const EMBED_FLUSH_SIZE = 64` 没被发现，日后改值产生无声分歧。
**规则：提取常量后立刻 `grep -r "常量名"` 全项目搜索，确保所有副本已替换。**

> 以下来自 2026-03-26 数据库专项审计

**10. 每张子表都必须有 FK CASCADE，无例外**
`media` 表的 `query_id` 没有 `REFERENCES queries(id) ON DELETE CASCADE`，导致 `deleteLibrary` 不能依赖 CASCADE 级联删除，被迫先查询所有 queryId 再循环逐条 DELETE media — 经典 N+1。一个 500 篇论文 + 100 条查询的库产生 ~1300 条 SQL。
**规则：新建表时，所有指向父表的外键必须带 `ON DELETE CASCADE`（或明确的 `ON DELETE SET NULL` / `RESTRICT`，但不能留空）。Schema.ts 和 Seed.ts 必须同步。写完表后 review checklist：每个 NOT NULL 外键列是否有 REFERENCES + ON DELETE？**

**11. 禁止 `db.select().from(table)`（SELECT *），必须列投影**
`getCorpusOverview` 用 `db.select().from(works)` 拉取全表 20+ 列到内存再 `.filter().length` 聚合；`listLibraryPapers` 同样 SELECT * 但只用 10 列；`applyFilters` SELECT * 但只用 6 列。大库（千篇以上）序列化成本显著。
**规则：所有 Drizzle 查询必须 `.select({ col1: table.col1, ... })` 显式列出所需列。聚合用 SQL `COUNT` / `GROUP BY`，不拉行到 JS 计数。例外：单行 `.get()` 返回完整对象（如 `getPaperMetadata`），或小表（≤8 列）全量查询（如 `libraries`/`settings`/`presets`/`media`）。** 2026-04-02 审计：原始违规已修复，剩余 SELECT * 均属于例外场景（单行查询或小表）。

**12. 组合查询必须有复合索引**
`WHERE library_id = ? ORDER BY created_at DESC LIMIT 50` 只有单列索引 `idx_queries_library` 和 `idx_queries_created`，SQLite 不会自动合并两个单列索引，导致 filesort。类似的还有 `(status, library_id)`、`(work_id, page_num)`、`(journal_name, fetched_at)` 等组合查询。
**规则：写完查询后检查 WHERE + ORDER BY + JOIN 涉及的列组合，确保有覆盖的复合索引。在 Schema.ts（Drizzle 元数据）和 Seed.ts（实际 DDL）两处同步添加。DESC 排序的列在 Seed.ts 的 raw SQL 中标注。**

**13. 批量 INSERT/UPDATE 必须尊重 SQLITE_MAX_VARIABLE_NUMBER（999）**
Drizzle `.values([...])` 生成 `INSERT INTO ... VALUES (?,?,...), (?,?,...)` 每个值一个参数。如果 10 列 × 100 行 = 1000 参数就会超限。`cacheReferences`（10 列）、`contexts`（16 列）、`media`（8 列）、`evidenceObjects`（7 列）都需要按 `列数 × 行数 < 999` 分批。
**规则：批量写入使用 `const BATCH = Math.floor(900 / 列数)` 计算安全批大小，循环 `.slice(i, i + BATCH)`。事务内逐条 INSERT 不受此限但性能差——优先用 `.values([...])` 多行插入。**

**14. 网络 I/O 不得在 DB 事务/写入循环内执行**
Zotero Export 在 `for` 循环内交替执行 `executeBBT()`（HTTP 请求）和 `db.update()`，每次网络往返都触发一次独立的 DB 写操作。网络延迟 × N 次放大了整体耗时，且每个 UPDATE 各自提交一次 WAL。
**规则：先收集所有外部调用结果到数组，再用单个 `db.transaction()` 批量写入。transaction 内只做纯 DB 操作，零网络 I/O。**

> 以下来自 2026-03-26 DR 优化 + Settings 重构

**15. 配置 schema 跟用户心智模型对齐，不跟实现对齐**
`llmConnections` + `llmModels` 分离存储是"后端复用优化"（多模型共享一个连接），但用户心智是"一个 LLM 服务"。结果：前端需要理解 connectionId 引用关系，新增 provider 要发两条请求，ID 生成需要前后端协调。Cherry Studio 的 Provider = 连接 + models[] 一体化设计更简单。
**规则：数据模型先问"用户怎么理解这个概念？"，再考虑存储优化。如果用户认为是一个东西，不要拆成两个。**

**16. 不要在理解 UI 之前设计 API**
先实现了 `POST /connections` + `POST /models` 单条 CRUD 端点，随后调研 Cherry Studio 才发现应该是 Provider 合并 + per-page 保存。CRUD 端点全部回滚重写。
**规则：API 设计先画 UI 草图（哪个页面、什么操作、一次请求发什么），再定端点。不要从数据模型正向推导 API。**

**17. 新功能复用已有管线，不重建**
DR 的 `search_online` 手动调 `searchOnly()` + 缓存，和主 pipeline 的 `searchAndRank()` 做同样的事。DR 的 `search_library` 手动拼 `ftsSearch` + `annSearch` + `rrfFuse`，和 `localRetrieval()` 做同样的事。两套并行实现一模一样的逻辑。
**规则：新功能需要已有能力时，给已有函数加 options 参数（如 `maxResults`、`libraryIds`），不复制一份改。统一入口 + options 模式 > 两个独立函数。**

**18. 不修改消息历史直到必须全量替换——阈值 compaction 替代渐进压缩**
~~旧规则：就地修改 messages[] 保护前缀。~~ 实测发现滑动窗口每步压缩 1 条旧 tool result → 每步破坏前缀 → 仅 25% 缓存命中。正确策略是参考 Claude Code/Codex 的 compaction 模式：append-only 直到 context 使用率 > 阈值（60%），然后一次性 LLM summary 替换全部旧消息 + 保留最近 N 条。compaction 前 100% 命中，compaction 后从新 prefix 重建。
**规则：Agent context 管理要么不动（append-only），要么全换（LLM compaction）。不要做"改一半"的渐进压缩——每次修改都破坏前缀缓存。**

**19. 用专用模型替代通用 LLM 做检索任务**
论文级别的相关性排序用 `chatComplete` 做 LLM filter（$0.01/次、3-5s、JSON 解析可能失败需要 keyword fallback），而 reranker（Qwen3-Reranker-0.6B）做同样的事：$0、1-2s、返回数值分数不需要解析。
**规则：如果任务本质是信息检索（排序、打分、匹配），优先用 reranker/embedding 等专用模型，不用通用 LLM。LLM 用于需要推理和生成的任务。**

> 以下来自 2026-03-26 全面代码审计（9 轨道、53 处修复）

**20. 存"代表"时必须同时存选择依据，比较时用存的依据**
`RRF.ts` 对每个 viewId 保留一个"代表 candidate"（最佳来源），但比较新来者时用 `1 / (k + existing.rank)` — 这是 weight=1 的默认值，而原始 incumbent 可能是 weight=0.5 存进去的。ftsWeight ≠ annWeight 时选错代表，`strategy`/`rank` 元数据失真，影响下游 Reranker 切片和 UI 展示。
**规则：scoreMap 等聚合结构存入 candidate 时，必须同时存入选择该 candidate 的量化依据（如 `incumbentIncrement`），后续比较用该依据，不重新计算。**

**21. prompt 里的示例 ID 必须与运行时生成的 ID 格式一致**
`AnswerPrompt.ts` 示例写 `[meta-0]`，但 `metaId(0)` 返回 `meta-1`（1-indexed）。LLM 学了示例后生成 `[meta-0]`，DB 无此行，前端引用 lookup 失败——用户看到 broken citation。三处示例只改了两处，第三处在 `FORMAT_INSTRUCTIONS.comparison` 里漏掉。
**规则：prompt 里任何 ID/格式示例必须由代码常量生成或引用（如 `metaId(0)` 的实际值），不手写字面量。修改 ID 生成逻辑后 `grep` 全部 prompt 文件。**

**22. cache key 必须包含所有区分维度**
`get_references` 按 `paperId` 缓存结果，但 references（被引）和 citations（引用）共用同一个 cache key。先查 references 缓存后，查 citations 命中同一条缓存返回错误数据。
**规则：缓存 key 必须包含影响结果的全部参数。写 cache 时列出所有入参，逐个确认"如果这个参数变了，缓存还有效吗？"不确定就加进 key。**

**23. `Promise.allSettled` 后必须显式传播 AbortError**
`batch_execute` 用 `Promise.allSettled` 并发执行多个 tool call，AbortError 被收集为 `rejected` 但不传播。用户取消后 agent loop 继续运行，浪费 token 和 API 调用。
**规则：`Promise.allSettled` 之后立刻遍历结果，发现 `AbortError` 立即 re-throw。对于非 abort 的 rejected 结果可以降级处理。**

**24. 并发 quota 控制：check-and-increment 之间不能有 await**
`ingestedCount >= TARGET` 检查（L102）和 `ingestedCount++` 递增（L123）之间隔了一个 `await runSingleItem()`。虽然 JS 单线程，但 await 让出控制权后其他 pMap worker 也通过检查，导致超额。`OnlineSearch` 有同样问题。
**规则：并发 quota 用"先预约再执行"模式——`count++` 在 await 之前（预约名额），失败后 `count--`（归还名额）。用 try/finally 确保异常时也归还。**

> 后续（11-08）：这次修复同时改了 `IngestionPipeline` 里的 `targetIngested` 名额，但在线搜索 03-20 已改走 `acquirePapers` + `ingestSingleItem`，那份名额从此没有调用方，11-08 删除（`a0abafd0`）。在线搜索的名额 11-07 改为按排名分配，见 #76。

**25. `withRetry` 必须传 `shouldRetry` 排除不可重试错误**
`chatWithTools` 的 `withRetry` 没传 `shouldRetry`，AbortError 被重试 3 次。用户取消后等 3 × backoff 才真正停止。
**规则：所有 `withRetry` 调用必须传 `shouldRetry: (err) => err.name !== "AbortError"`，并传 `signal` 以便退避期间也能中断。**

**26. abort signal 必须端到端穿透，不能断在中间层**
`IngestStep` 有 signal 但没传给 `parsePdf`，`DownloadDispatch` 没传给 download provider。用户取消查询后，OCR 继续跑完整个 PDF（120s+），下载继续到完成。
**规则：signal 沿调用链每层都传。新增函数签名时 checklist：调用者有 signal 吗？被调用者接受 signal 吗？中间层透传了吗？**

**27. Context 管理不靠 per-tool 策略，靠全局 compaction**
~~旧规则：每个工具在 TOOL_COMPRESSOR 注册表中指定压缩策略。~~ 12 个 per-tool 压缩器维护成本高，且每个工具输出格式变了就要更新压缩器（踩过坑——格式变化导致正则解析失败）。改为全局阈值 compaction：所有工具结果原样保留（append-only），到阈值一次性 LLM summary。一个 compaction prompt 替代 12 个 per-tool 压缩器。
**规则：context 管理用全局策略（阈值 compaction），不维护 per-tool 压缩注册表。参考 Claude Code 的 session memory compaction 设计。**

**28. prompt 里引用的工具名必须与工具定义同步**
`Evaluator.ts` prompt 写 `Use retrieve for each sub-question`，但工具重命名为 `search_library` 后 prompt 没更新。LLM 尝试调用不存在的 `retrieve` → `executeTool` throw `Unknown tool` → agent 浪费一步。
**规则：工具重命名/删除后，`grep -rn "旧工具名" src/` 搜索所有 prompt 文件，包括多行字符串和模板字面量。工具名在 prompt 中应引用常量而非硬编码字符串。**

**29. 死代码不会自动消失，必须定期清扫**
本次审计发现 7 个 exported 但从未 import 的函数/类（`getProgress`、`createBackgroundContext`、`withContext`、`runWithFallback`、`QuotaExceededError`、`invalidateModelCapabilities`、`getSupportedDomains`），合计 ~130 行。它们通过 tsc 编译、通过 lint，静静占据代码库增加认知负担。
**规则：每次重构/功能完成后，`grep -rn "export.*function\|export class\|export const" src/Lib/ src/Services/` 抽查导出是否有消费者。考虑加入 CI 的 `knip` 或 `ts-prune` 检查 unused exports。**

> 以下来自 2026-03-26 Provider 数据完整性审计 + API 全文提取重写

**30. API 返回的数据不能"先丢后补"——normalize 阶段必须保留所有可用字段**
`ApiExtractor.ts` 拿到 Elsevier 585KB 完整 XML（含 abstract + body sections + figures + captions），但只解析了 abstract，`sections: []` 直接丢弃正文。Unpaywall 返回 4 个 `oa_locations`（PMC/eScholarship/OSTI/publisher），但只取 `best_oa_location`（publisher URL），被 Cloudflare 拦截后整条链路失败——而 PMC 版本就在返回数据里，无需额外 API 调用。PubMed 直接返回了 `pmcid`，但 normalize 丢掉了，后面又花一次 API 调用查 DOI→PMCID。
**规则：写 normalizer/extractor 时，先列出原始数据的所有字段，逐个判断"丢弃是否会导致下游需要额外 API 调用来恢复"。如果答案是 yes，必须保留。NormalizedPaper 可以用 optional 字段承载不同 provider 的差异化数据——optional 字段的成本远低于一次额外的网络往返。**

**31. 不手写 XML/JSON 解析——用标准库**
`ApiExtractor.ts` 原始版本用 30+ 行正则手动解析 Elsevier XML（`<ce:section>` + `<ce:para>`），`ArXiv.ts` 用 `split(/<entry>/)` + `extractTag()` 正则解析 Atom XML。结果：regex 无法处理嵌套标签、命名空间、CDATA、实体引用；新增字段时要写新 regex 而不是访问属性；类型安全为零（所有 capture group 都是 `string | undefined`）。换成 `fast-xml-parser` 后代码更短、更健壮、自动处理嵌套和命名空间。
**规则：XML 用 `fast-xml-parser`（已安装），JSON 用 `JSON.parse` + Zod `.parse()`。唯一例外：从 HTML 中提取特定属性值（如 SciHub 的 iframe src）可以用正则——这是模式匹配不是结构化解析。判断标准：如果你需要遍历子节点或提取嵌套结构，用解析库；如果只是找一个特定 attribute 的值，regex 可以。**

**32. NormalizedPaper 是跨 provider 的数据汇合点——字段设计要面向"全部 provider 的并集"**
最初 NormalizedPaper 只有 12 个字段，是所有 provider 的"最小公分母"。结果：CrossRef 有 volume/issue/pages 但 NormalizedPaper 没有 → 引用格式缺页码；PubMed 有 pmid/pmcid 但被丢弃 → PMC 全文获取需要额外 API 调用；arXiv 有 arxivId 但被丢弃 → 无法构建 ar5iv HTML URL。
**规则：NormalizedPaper 应该是所有 provider 返回数据的 optional 并集，不是最小公分母。新增 provider 时检查它返回了哪些 NormalizedPaper 没有的有用字段，及时扩展类型。optional 字段不增加运行时成本，但丢失字段的恢复成本是一次额外 API 调用。**

> 以下来自 2026-03-29 DR 质量优化 Stage 1+2 实施

**33. 改数据格式时必须检查所有下游消费者的字段需求**
`search_library` 返回从 JSON 改为语义化 text format 时，只输出了 `objectId` 没输出 `paperId`。Evaluator 需要调 `get_paper_details(paperId)` 但手里只有 `objectId` → 反复用错误 ID 调用失败 → 994K tokens 浪费。改动影响的不只是直接调用方，还包括所有读取该输出的下游 agent。
**规则：改变工具返回格式时，先列出所有消费该输出的角色/工具，逐个确认"它需要哪些字段？新格式提供了吗？"。遗漏一个字段 = agent 在该字段上空转。**

**34. 不要设计需要 Agent "等待 harness 指令"的流程**
Writer 设计为两阶段：Phase 1 工具收集证据 → AgentLoop 退出 → Phase 2 harness 追加"现在写报告" → 重新调 LLM。但 Agent 在 Phase 1 最后一步不调工具时直接输出了完整报告（thinking 流），Phase 2 又生成一遍 → 重复 + 截断。Agent 的行为是"不调工具 = 输出最终结果"，它不知道还有 Phase 2。
**规则：Agent 流程设计要匹配 Agent 的自然行为——Agent 总是试图一口气完成任务。如果需要多阶段，用 tool call 作为阶段边界（如 manage_todo），不要依赖 "Agent 输出空文本然后 harness 接管"。**

**35. 工具隔离必须 prompt 层 + 执行层双防御**
TOOL_GUIDE 描述了所有工具但 COORDINATOR_TOOLS 只包含 5 个。LLM 从 prompt 学到 `search_online` 的存在后直接调用——`chatWithTools` 的 tool list 限制被绕过（模型 hallucinate 了不在列表中的 tool call），`executeTool` 的 switch/case 直接执行了。
**规则：(1) Prompt 中的工具描述必须按角色分拆，Agent 看不到不属于它的工具；(2) `executeTool` 入口必须检查 `ctx.allowedTools`，拒绝不在集合中的调用。两层同时做，任何一层单独都不够。**

**36. data schema 的 .default() 掩盖编译期错误——只有输入 schema 才该用 default**
`metadataFallbackSchema.keywordScore.default(0)` 让代码构造时可以省略 `keywordScore`，tsc 不报错。但这是内部数据对象，不是外部输入——省略意味着代码逻辑有缺失。配置文件 / API 参数 / LLM 工具参数用 `.default()` 合理（外部可能省略），代码构造的数据对象用 `.default()` 是 bug 掩盖器。
**规则：区分"输入 schema"（config / API params / tool params → default 合理）和"数据 schema"（代码内部构造的对象 → 必须 required，靠 tsc 抓遗漏）。**

> 以下来自 2026-03-30 DR E2E 测试

**37. 不可接受的行为用代码阻止，可优化的行为用 prompt 引导**
Writer 被告知"如果没有证据就拒答"，但代码仍然把 evidence=0 的 section 发给 LLM 生成。LLM 是概率性的——任何 "MUST NOT" 指令都可能被忽略。但"不使用自身知识"是过度约束——领域定义和分析综合不需要引用，这是正常的学术写作。
**规则：区分"不可接受"（代码强制）和"不理想"（prompt 引导）。无证据 topic section → 代码层插入占位符（不调 LLM）。有证据但引用不足 → prompt 引导 + Phase 3.5 打回重写。领域知识和分析综合 → prompt 明确允许。**

**38. 结构化数据在组件间传递，不从文本输出反向解析**
Writer 从 LLM message history 中用正则 `objectId:\s*(ctx-[^\s|]+)` 解析 search_library 的文本输出来提取证据列表。objectId 从 `ctx-N` 改成 UUID 后正则匹配不到，context compression 改变了文本格式后也解析不到——提取 0 条证据，Writer crash。同一条数据在组件间经历了"结构化 → 序列化为文本 → 正则反向解析"的无谓往返。
**规则：组件间传递数据用结构化通道（如 `ctx.evidenceRegistry: Map<string, RetrieveResult>`），不从另一个组件的文本输出用正则反向提取。如果你发现自己在写正则解析另一个函数的输出，说明应该让那个函数直接返回结构化数据。文本格式是给 LLM 看的，程序间通信永远用类型安全的结构。**

**39. ID 格式必须端到端一致——生成、存储、展示、引用、匹配全链路用同一个格式**
`Ingestion.ts` 生成 UUID 格式 objectId（`1c317a75-f625-...`），但所有 prompt 告诉 LLM 用 `[ctx-N]` 格式引用，Writer 的 citation 正则也只匹配 `ctx-` 前缀。LLM 看到 UUID 但被教导用 `ctx-N` → 编造不存在的 citation tag → coverage 0%。
**规则：ID 格式在设计时确定一次，全链路贯彻——生成（`generateId`）、DB 存储（evidence_objects.id）、工具输出（formatEvidenceBlocks）、prompt 示例、LLM 引用格式、citation 提取、reference 构建——全部用同一个格式。改了生成器就必须 grep 全链路所有消费者。**

> 以下来自 2026-03-30 DR 优化迭代

**40. LLM 输出 schema 必须 lenient——全 optional + transform，不用 required**
`evaluatorTodoOutputSchema` 的 `unverifiedClaims` 要求 `verificationQuery: z.string()` 和 `reason: z.string()`，但 DeepSeek R1 偶尔省略这些字段。Zod 验证失败 → Evaluator 5 个子问题的 todo output 全部丢失 → `parsedCount === 0` → 降级为 "insufficient" → 触发不必要的第 2 轮研究（多花 5 分钟 + 数万 tokens）。
**规则：LLM 输出的 schema 是"输入 schema"（外部数据入口），必须用 lenient 模式：所有非核心字段 `.optional()` + `.transform(v => v ?? defaultValue)`；数组字段用 `z.union([z.array(...), z.string().transform(s => [s])])` 兼容 LLM 输出 string 而非 array 的情况。只有 `claim`、`covered` 等驱动业务逻辑的字段才 required。这和教训 #36 是对偶关系——内部数据对象用 required（靠 tsc 抓遗漏），LLM 输出用 lenient（靠 transform 兜底）。**

> 以下来自 2026-04-01 CLI 测试 + 全仓库截断审计

**41. 如无必要，切勿截断——`.slice(0, N)` 是信息黑洞**
CLI 中论文标题截断 60 字符、query 问题截断 60 字符；`Tools.ts` 摘要截断 100 字符让 DR agent 看不到完整摘要；`LlmHelpers.ts` 证据内容截断 500 字符让 `search_library` 返回不完整证据；`Writer.ts` 大纲生成时证据截断 150 字符。截断看似节省 token，实际丢失信息——用户/LLM 无法基于不完整数据做出好判断。
**规则：写 `.slice(0, N)` 前先问"这是给谁看的？"。用户或 LLM 消费的内容不截断。只有硬性技术约束（模型输入上限、DB 字段长度、hash 生成）才截断。调试日志可以截断。截断的合理场景：Reranker `maxInputChars`（模型上限）、OCR title 200 chars（标题物理长度上限）、API key 显示 12 chars（安全掩码）。**

**42. 总结不是压缩——丢失细节的总结是信息失真**
`summarizeSection` 用手写正则把 2000 字 section 压成"前 2 句 + 最后 1 句"再截断 400 字符，喂给 LLM 写后续 section 和 Abstract。结果：Discussion 3 个关键发现只保留 1 个，后续 section 重复讨论已覆盖的内容。同理，回复用户时把具体的文件名、行号、函数名、前后对比压缩成模糊描述也是信息失真。
**规则：需要传递已有内容给 LLM 时，优先全量传入，让模型自己判断哪些重要。如果 token 预算确实不够，用 LLM compaction（教训 #18/#27）而非手写规则丢信息。手写摘要（正则/截断/取首尾句）永远比 LLM 理解差。对用户的回复同理——宁可不总结，也不要丢细节的总结。**

> 以下来自 2026-04-08 检索质量重设计实施

**43. 中间步骤不做最终截断——截断必须在所有信号融合之后**
Reranker `sorted.slice(0, topN)` 在 position-aware blending 之前执行，导致 blending 永远看不到跨语言候选。设计了精巧的 blending 公式来保护 RRF 信号，但需要保护的候选在 blending 之前就被丢弃了。
**规则：多信号融合管线中，每个中间步骤只做评分/标注，不做淘汰。最终截断在所有信号合并后执行一次。如果中间步骤需要减少候选量（性能原因），截断阈值必须远大于最终输出量（如 3× topN），且必须端到端验证截断不丢失目标候选。**

**44. 归一化公式必须代入实际数据验证——理论性质不等于实际效果**
`x/(1+x)` saturation 在理论上是"simple, parameter-free"的好选择，但 RRF 分数范围 0.01-0.16 → 归一化后 0.01-0.14，和 reranker 0.3-0.95 差一个量级。60% 权重 × 0.14 = 0.084，无法对抗 40% × 0.92 = 0.368。min-max 归一化后 RRF 信号才有实际话语权。
**规则：选择归一化方案后，代入实际数据的 min/max/median 计算，验证两个信号归一化后的数值范围重叠度。如果 signal_A 归一化后 max < signal_B 归一化后 median，说明 A 永远没有话语权——归一化方案无效。**

**45. 每个组件"正确"不等于系统正确——通用方案的交互效应只有领域数据能验证**
检索管线四个问题——language null 不生效、FTS AND 跨语言失败、reranker 截断丢候选、saturation 归一化 scale 不匹配——每个单独看都是教科书正确的工程决策（null 不 crash、AND 提精度、topN 减计算、无参数归一化）。四个"正确"叠在一起 = 英文查询对中文论文召回率为零。
**规则：检索/排序管线的质量不能依赖组件级正确性验证。必须建立端到端回归测试（固定查询集 + 预期命中 + 自动化比对）。每次修改排序/融合/归一化逻辑后，跑完整查询集确认无退化。**

> 以下来自 2026-04-22 ~ 2026-04-23 Pipeline Tracing 实施 + 性能优化

**46. "感觉慢"不是诊断——用 tracing 量化每一步，再决定优化方向**
Online 查询 60-276s，团队共识是"OCR 太慢"。Tracing 数据显示：OCR 只占 7-42%，真正的瓶颈是信号量排队（40-80%）+ download 失败等待（85% 时间浪费）。如果凭直觉优化 OCR，ROI 远不如提升并发度。
**规则：性能优化前必须先用 `--trace` 跑一次，用数据定位瓶颈。Perfetto 瀑布图 + trace-analysis.json 的 stageBreakdown/slowestSpans 是诊断依据，不是"我觉得慢"。**

**47. 绕过障碍比突破障碍成本低——优先换路径，不搞对抗**
SciHub DDoS-Guard 调研花了大量时间尝试 TLS 指纹伪装（impit impersonate、@ossiana/node-libcurl、curl_cffi），最终发现 `sci-hub.mk` 等镜像完全没有 DDoS-Guard，普通 HTTP 请求就能用。从 scihub-cli 项目学到镜像分 EASY/HARD 两层。同理：PMC fallback 在 browser 之前尝试（8s 成功 vs 18s 失败），OCR race 模式让 local_docling 7s 抢赢 mineru 86s。
**规则：遇到外部服务的反爬/限流，第一反应不是"怎么绕过"，而是"有没有不需要绕过的替代路径"。查竞品项目的配置/mirror list 往往比研究 TLS 指纹更高效。**

**48. 配置值的默认值必须经过实测验证——不能拍脑袋**
`initialConcurrency: 3` 导致 10 篇论文的 sem_wait 累计 215s（占管线 40-80%），`browser timeoutMs: 60000` 让每次失败等满 62s，`mineru timeoutMs: 180000` 让一次 OCR 超时等 185s。这些默认值都是最初"保守起见"拍的，从未用真实数据验证过。Tracing 后一次性改了 5 个配置值（并发 3→6、browser 60→20s、mineru 180→60s、stall 15→10s、OCR fallback→race），Online 查询从 276s 降到 89s。
**规则：性能相关的配置值（并发度、超时、队列大小、flush 阈值）必须有实测数据支撑。新增配置值时在注释里写明"基于什么场景选择这个值"。定期用 tracing 验证这些值是否仍然合理。**

**49. ~~Settings reset 不能覆盖用户凭证~~ [已过时] — preset 改为完整快照后，reset 擦除凭证是合理的"恢复出厂"语义**
~~`settings reset` / `preset apply` 用 preset 文件覆盖整个 settings 对象，包括所有 API key。如果 preset 里 key 为空（默认），reset 后全部 provider 不可用。~~
**前提漂移（2026-06-03）**：此教训写于 preset 不含凭证的时期。后来 preset 改为完整 RuntimeSettings 快照（含 apiKey/token/email），用户可先 `preset save` 备份再 reset。Reset 擦除全部设置（含凭证）= 恢复出厂默认，语义正确。`CITEMINE_API_KEY` env var 在下次启动时自动重注入。此条不再适用。

> 以下来自 2026-04-29 DR 成本优化

**50. 绝对不修改历史消息——LLM prefix cache 是精确前缀匹配**
LLM prefix cache（DeepSeek/OpenAI/Anthropic）是精确前缀匹配。修改 `messages[i]`（i < messages.length-1）会使 i 之后的所有 tokens cache 失效。任何需要更新的状态信息（todo status、budget warning）必须 append 新消息到末尾，不能 in-place 修改。反面案例：`injectTodoReminder` 在 messages 中间找到旧 todo 消息并替换内容 → 每次 todo 状态变化时几万 tokens 的 cache 全部失效。修复后 cache hit 从 40% → 81.5%，成本从 ¥7 → ¥1.2（-83%）。
**规则：Agent loop 的 messages 数组是 append-only。需要更新的信息 append 到末尾。绝不修改 messages[0..n-1]。**

**51. 事件/变量命名必须匹配实际语义——命名骗人比没有注释更危险**
`dr_agent_thinking` 实际携带的是 `content`（正式输出）而非 thinking → 直接导致分析时误判 section prose 在 reasoning 里。改为 `dr_agent_text`（content）和 `dr_agent_thinking`（reasoning_content）。
**规则：命名在语义上必须精确。如果一个事件叫 "thinking" 但传的是 content，每个读到它的人都会被误导。发现语义漂移立即重命名，不要等"下次重构再改"。**

**52. LLM-to-LLM 通信用 free-text，code 控制流用结构化**
Agent 之间传递信息时，如果消费者是 LLM → 直接传 free-text（LLM 读原文比读解构后的碎片更有效）。只有代码需要做布尔决策/任务路由时才需要结构化字段。反面案例：`buildWriterHandoff` 把 evaluator 的 rich free-text 解构成 `conflicts[]`、`weakAreas[]`、`keyFindings[]`，再在 Writer 里拼回文本 → 叙事结构建议、信心评估等高价值信息全部丢失。
**规则：判断消费者——LLM → 原文传入；代码逻辑 → 结构化字段。两者可以共存（如 structured 字段 + raw_text 字段）。**

**53. Agent loop 的 prose 输出必须有显式步骤——不依赖"碰巧在最后一步输出了 prose"**
DeepSeek reasoning 模型在 tool-calling step 的 content 输出不可预测——有时 prose 在 content，有时只有 tool call 参数。不能依赖"最后一步碰巧输出了 prose"。解法：todo 完成后插入显式 prose step（`preSummaryPrompt`），和 handoff summary step 分离。两步各司其职：prose step 输出正文，summary step 输出交接笔记。
**规则：需要 LLM 输出特定格式的内容时，用显式 prompt step 触发，不依赖 agent loop 的最后一个 turn 恰好产生了期望输出。**

**54. Prefix cache 优化的优先级**
(1) 不修改历史消息（收益最大，我们从 40→81%）(2) 静态内容前置、动态内容后置（user message 结构优化）(3) 减少单步 tool result 体积（`read_paper` 限页）(4) tools 定义保持顺序一致。参考论文 arXiv:2601.06007 "Don't Break the Cache"。
**规则：prefix cache 优化按收益排序：不改历史 > 静态前置 > 减 token > 保持工具定义顺序。**

**55. 不在当前步骤的 prompt 里剧透后续步骤**
LLM 是自回归模型——system prompt 里提到"后面会有 X 步骤"，attention 机制会把 X 的概念混入当前输出的概率分布，导致模型提前生成后续步骤的内容。反面案例：section writer 的 system prompt 写了"You will be asked for a handoff note in a SEPARATE step"，结果模型在 prose step 就输出了 handoff note，正文丢失。修法：后续步骤的指令只在执行时通过 `summaryPrompt` 注入，system prompt 里不提及其存在。
**规则：当前步骤的 prompt 只描述当前步骤的任务。后续步骤的存在和内容不提及——"不提" 比 "Do not do X" 更有效，因为 "Do not X" 反而强化了 X 的存在。**

> 以下来自 2026-05-07 MiMo DR 测试

**56. 同一 interface 的所有构造路径必须满足相同的字段完整度契约**
当一个类型（如 `RetrieveResult`）有多个构造函数/工厂时，每个路径都必须填充下游消费者依赖的字段。检查方法：grep 所有返回该类型的函数，逐个对比哪些字段是从权威数据源查询的、哪些是硬编码默认值。硬编码 `[]` 或 `""` 的字段 = 隐性数据丢失，只在特定使用模式下暴露。反面案例：`executeSearchLibrary` 调用 `batchGetPaperMetadata` 填充 authors/journal/IF，但 `executeReadPaper` 硬编码 `authors: []`——DeepSeek 不用 `read_paper` 所以没暴露，MiMo 大量使用后引用全部显示 "Unknown"。
**规则：新增/修改返回某个 interface 的路径时，grep 所有其他构造路径，确认字段完整度一致。硬编码默认值 = 数据丢失嫌疑——必须注释为什么不查。**

**57. 所有经过 agent loop 的角色必须发射相同的生命周期事件**
如果 coordinator/researcher/evaluator 都发 `dr_agent_done`（含 token stats），那 writer sections/reviewer/revision 也必须发。遗漏不会导致功能故障——数据只是静默消失——所以不会被常规测试捕获。检查方法：新增 agent 角色时 grep `dr_agent_done` 确认所有使用 `runAgentLoop` 的调用点都有对应的 emit。
**规则：任何"可选但预期存在"的事件（metrics、trace spans、progress updates）都应在 agent 注册时强制，而非靠开发者记忆。**

> 以下来自 2026-05-08 Metadata 管线统一修复

**58. Pass-through 层不能手拼字段子集——用 spread 传引用，不 pick "当前用到的"**
`runFullTextPath` 在传递 metadata 时手工构造了 7 个字段的子集（title/doi/authors/year/journal/sources/sourceUrl），而 `input.metadata` 里有完整的 20+ 字段。上游每次给 `IngestionMetadata` 加新字段，这个中间层都不会自动传递——必须有人记得来改这里。结果：2026-05-07 扩展 schema 加了 6 个字段，`buildMetadata()` 也加了，但 `runFullTextPath` 没改 → fulltext 路径入库的论文 metadata 全部残缺。同一条管线 4 个窄点各丢不同字段，审计文档本身都漏掉了这个最严重的泄漏。
**规则：中间层传递数据对象时，用 `{ ...input.metadata, extraField }` 或直接传引用，不手写字段列表。手拼 = 静默地声明"我知道下游只需要这些字段"，但中间层没有资格做这个判断——它不知道下游未来会需要什么。判断标准：如果上游加了一个字段，中间层是否需要改代码？需要 → 设计有问题。唯一例外：有意的字段过滤（安全掩码、API 投影），且必须注释为什么要过滤。**

**59. 调用者约定不是不变量——函数必须自己验证前提，不能信任调用者的行为模式**
如果函数的正确性依赖输入满足某个条件（如 `paperIds ∈ library`），必须在函数内部验证——不能因为"当前所有调用者恰好都传了合法值"就省略检查。调用者约定是隐性契约：不在类型签名里，不在 Zod schema 里，只存在于"恰好所有调用路径都这么做"的巧合中。新调用者（MCP、前端、测试脚本）不知道这个约定。
**判断标准**：新增一个只看函数签名和文档的调用者，能不能传出违反约定的值？能 → 函数内部必须防御。**与 #20 的区分**：#20 是时间维度——前提被后续改动废除；#59 是空间维度——新调用者从一开始就不知道有这个约定。反面案例：`localRetrieval(paperIds)` 假设 paperIds 来自 library 内部搜索结果，MCP 上线后 agent 可传任意 paperIds，library 边界被静默绕过。修法：函数内部做 `paperIds ∩ libraryWorkIds` 交集。

**60. 检索单元必须是可独立消费的证据——子结构拆分破坏消费者价值**
如果一个 evidence object（段落、表格、图片）被拆成子结构（单行、单列、单句）作为独立检索单元，消费者拿到子结构后无法理解其在原始上下文中的角色。表格的一行没有表头 = 无法解读，段落的一句没有论证链 = 断章取义。检索单元的粒度应该是**消费者能独立使用的最小单位**。对于超大 evidence object（如 100K chars 的表格），按边界切分（行边界 / 段落边界）+ 复制上下文（表头 / section heading）——学术论文"续表"模式。反面案例：一个 20 行表格生成 22+ views（`lexical_text` + `structure_summary` + 20 × `table_row`），28:1 表示膨胀导致 BM25 短文档偏好 + RRF 同 objectId 多次命中，表格挤占所有文本结果。

**61. 模块顶层不执行依赖运行时状态的操作——静态 import 的副作用必须是幂等的**
`sqlite.prepare()` 在模块顶层执行时会验证表是否存在。如果该模块通过 import 链在 `initializeDatabase()` 之前被加载（空库首次启动），立即崩溃。所有依赖 DB schema 的 prepared statement 必须惰性初始化（`??=` 模式），不在模块顶层 `const stmt = sqlite.prepare(...)`。推广：模块顶层代码只能做纯声明（类型、常量、函数定义），不能做 I/O（DB 查询、文件读取、网络请求）——import 顺序不是你能控制的。

**62. 逆向的第一原则是精确复现，不是理解后改进**
有参考实现（开源代码）时，先逐行复制跑通，只做最小适配（如 `browser.*` → `chrome.*`）。确认行为一致后再理解原理，理解原理后才考虑简化。在复现成功之前的任何"改进"都是在没有基准的情况下引入变量——出了问题无法区分是"改进"的 bug 还是复现本身的 bug。反面案例：Zotero 用 messaging 传 URL，我们"改进"为 hash 传参 → 多了一次 `tabs.update` 导航；Zotero 不对导航注入 header，我们"改进"为注入 Cookie+Referer+Sec-Fetch → 冻结了 cookie 快照破坏 challenge 流。

**63. 有源码就读源码，不要猜测行为**
Zotero 是开源项目，源码全程在手，但前 5 小时一直在猜测"Zotero 可能做了什么"而不是逐行阅读。**当参考实现可读时，任何对其行为的猜测都是浪费时间。**

**64. 错误码的含义要通过对照实验确认，不要望文生义**
CPE00001 被反复误判为"IP 封禁"，导致多次无意义的换 IP 操作。但 Zotero 在同一 IP 上每次成功——一次对照实验就能排除 IP 因素。CPE00001 实际等价于 HTTP 400（请求不合法：URL 缺 session token），不是 IP 级封禁。**判断错误码含义的方法：找一个已知成功的实现，在完全相同的环境下对比，控制变量。**

**65. 复刻外部系统时，先完整追踪链路再动手**
Zotero 的 PDF 下载链路从用户点击开始：图标 → Translator（content script 在页面内提取带 session token 的 PDF URL）→ _fetchAttachment → bot bypass。我们跳过了 Translator 这一步，直接构造裸 URL，导致后续所有步骤全部失败。**在开始复刻之前，必须把参考实现的完整链路画出来，识别每一步的输入输出，不能只复刻最后几步。**

**66. 调试时优先使用用户的观察而非自己的推理**
用户说"Zotero 打开一个页面就下下来了"（→ 走的是 popup path）、"Translator 扮演什么作用"（→ 我们缺了 URL 提取步骤）、"IP 一直没被标记"（→ CPE00001 不是 IP 封禁）。每次都是用户的观察推动了突破，而我的推理全部错误。**在逆向调试中，用户能看到真实行为，这比任何推理都可靠。**

**67. 逆向教训必须在下次逆向前重读——写了不执行等于没写**
S2 WAF 逆向（2026-04-27）已总结三条教训：单变量控制、相关性≠因果性、检查隐含行为。20 天后 Elsevier Akamai 逆向（2026-05-17）完全重复了同样的错误。**每次开始新的逆向/调试任务前，必须先读相关 handoff 文档。**

**68. 相关性不是因果性——逆向排错必须做单变量控制实验**
两次逆向（S2 WAF 和 Elsevier Akamai）都犯了同一个错误：观察到差异 A（TLS 指纹 / IP 地址），假设 A 是根因，围绕 A 花大量时间排查，最终发现根因是不相关的 B（缺 headers / 缺 URL 参数）。正确的排错方法：**找到一个已知成功的实现，用控制变量法逐个对比差异**。**逆向排错的第一步永远是：对比已知成功实现和自己的实现，找最小差异集。**

**69. 输入中的格式样本会被 LLM 通过 in-context learning 复制到输出——即使没有指令要求**
Writer section agent 的 prose step 明明只被要求"写正文，不要 handoff"，但模型仍然在正文后面自动附加了 `## Handoff Note for Next Section Writer` + 完整交接笔记。排查花了多轮：prompt 里没有提到 handoff（排除 #55），system prompt 没有提到 handoff，`preSummaryPrompt` 和 `summaryPrompt` 是独立 LLM 调用（模型不可能"看到"后续步骤）。最终发现根因在 **userMessage** 中注入的 `# Previous Section Writer's Notes`——这是上一个 section writer 的 handoff 内容，作为 context 提供给当前 writer 以便承接叙事。模型看到了"前人产出了这种格式的笔记"，通过 in-context learning 在自己的输出中复制了同样的格式，即使指令明确禁止。
**与 #55 的区别**：#55 是"提到后续步骤的存在"导致 attention 污染——解决方法是不提及。本条是"输入中包含了输出格式的样本"导致模式复制——无法通过不提及来解决，因为样本是必要的 context（writer 需要知道前一节的论点衔接）。
**规则：当输入中必须包含某种格式的样本（handoff note、few-shot example、前序输出），且不希望模型在输出中复制该格式时，必须在代码层做输出端清洗。Prompt 禁令（"不要输出 X"）对 in-context learning 的约束力远弱于对指令遵从的约束力——模型从样本学到的模式优先级高于 negative instruction。防御设计：(1) prompt 禁令（降低概率）+ (2) 结构化标记（`HANDOFF_START`/`HANDOFF_END`，使代码能可靠切割）+ (3) 输出端正则 strip（兜底）。三层缺一不可——只靠 prompt 会在 ~30% 的 runs 里失败。**
**推论：对 LLM 的"不要做 X"指令，其有效性取决于 X 在 context 中的出现频率。如果 context 里有 0 个 X 的样本，"不要做 X"几乎总是有效；如果 context 里有 1+ 个 X 的完整样本，"不要做 X"的失败率随样本数量和显著性上升。这是 instruction following 和 in-context learning 两种机制的竞争——在长 context（>50K tokens）中后者经常胜出。**

**70. 歧义信号上的规则只能交换误差——补丁螺旋在验证阶段就该停下**
2026-10-22 修"表格单元格内换行被拆成新行"，写了四版规则，每一版都在修上一版的副作用：
- v1：按行距双峰推断行界。结果真行被误并。
- v2：加上"下一个词放不下才算换行"的检验。结果整表按行距重建，长文字单元格被切开。
- v3：只在模型行界切开换行单元格时介入。结果短行标签仍会骗过宽度检验。
- v4：再要求下一行读起来是续行。

80 篇对照（50 篇有拆行，30 篇表格已正确）始终没有净收益：v1 好 20 坏 12，已正确的表坏了 2 张；v3 好 6 坏 4，平均 F1 0.786→0.781，"拆行"征兆只从 40 降到 37。

按第一原则 #14 诊断：去掉"从行距推断行界"这个起点，后面三条规则全都不需要存在。根因是信号本身不携带答案：0.6 pt 的行距既可能是单元格内换行，也可能是无留白排版表格的正常行距。同一个观测对应两种真相，规则只能在"误并真行"和"什么也没修"之间交换。

**规则**：
1. 修复前先问信号能否区分要区分的情况：找一个反例（同一观测、相反真相）。有反例，规则就只能交换误差。
2. 迭代修复要事先定好通过线（对照组零回归，目标组净收益）。连续两版不过线就停，回到起点重新选信号。
3. 换用页面上的事实（PDF 绘制的表格横线），不用推断。回退的补丁存在仓库外（`work/layout-eval/patches/`），不进主线。

**适用范围（11-15 补）**：本条管的是代码规则（提取、表格解析、分类阈值、检索排序）。prompt 写法与给模型的材料不按"两版不过线就停"处理，按 #86 从机制推理并读配对输出。

**71. 加速器后端不等于快——先数模型有多少落在加速器上**
2026-10-22 发现 CoreML 路径只比 CPU 快 1.7 倍（667 对 1,164 ms/页），而同一个模型在 DirectML 上是 39 ms/页。原因不在模型大小：ORT 日志显示 1,400 个节点里只有 770 个在 CoreML 上，切成 144 个分区，其余在 CPU 上，每个边界都要拷贝和同步。两个根因都和权重无关：
- 转换格式。旧的 NeuralNetwork 格式不接受权重不是常量的 MatMul，整个 transformer 解码器留在 CPU；它还用 fp16 计算，框会漂移（917 个高置信度框只有 714 个在 IoU ≥ 0.9 上与 CPU 一致），索引运算会出错（299.96 舍成 300，越界）。
- 动态形状。导出时输入是符号维度，约 260 个形状节点要到运行时才知道形状，CoreML 不接。

把输入维度固定成提取器实际使用的尺寸、换 ML Program 格式、升级到能编译它的 ORT（1.22 的转换器有三个阻塞，1.31 一个不剩）之后：1,097/1,215 节点在 17 个分区里，版面检测 609 → 190 ms/页，常驻内存 5.5 → 3.2 GB，检测框与 CPU 完全一致。
**规则**：(1) 接入任何加速后端后，先从运行时日志读分区数和节点覆盖率，再看毫秒数；(2) 分阶段计时定位（文字 38 ms/页，版面 1,250 ms/页），不凭"GPU 应该快"的直觉；(3) 运行时不会变的输入形状就固定下来，让转换器看到静态图；(4) 换精度的后端要和 CPU 逐框比对，fp16 的漂移在端到端评测里看不出来，在索引运算上会炸；(5) 运行时的版本本身是变量，阻塞在转换器里时先换版本再改模型。

**72. 共享前缀的并行 agent 不能同一毫秒起跑，共享块必须排在私有内容之前**
2026-10-24 从 BNCT E2E 的 trace 逐步归因发现：单步缓存未命中前 7 名全是 agent 的第 1 步。第二轮 5 个 researcher 的第 1 步时间戳相差 4 ms，各自 56.7K 输入只命中 1.8K；第一轮里 1.1 s 内起跑的 r1-1 到 r1-3 连 8.8K 系统提示都没命中，晚几十秒起跑的 r1-4 到 r1-8 全部命中。前缀缓存是第一个请求 prefill 完成后才写入的，同时到达的请求谁也等不到谁。第二个原因叠加在上面：researcher 的 user message 是"私有任务（200 token）+ 共享的上一轮分析（45K）"，任务在前，公共前缀到任务就断了，共享块对每个 agent 都是 miss。同一模式在评估者也出现：第二轮把新台账插在旧报告之前，第一轮报告的 40K 本可命中却整段作废。聚合命中率 92% 把这些全部盖住，只有按 agent × step 归因才看得见。
**规则**：(1) 并行 agent 共享系统提示或共享上下文时，错开起跑（第一个 prefill 完成的时间量级，本项目 3 s），让第一个把缓存写好；(2) 消息里共享的大块放在私有内容之前，按"稳定 → 单调增长 → 本次独有"排列（#54 的同一原则，推广到跨 agent）；(3) 多轮累积的消息只在尾部追加，新内容不插在旧内容前面；(4) 命中率到结构上限之后看未命中的绝对量和单价，归因到 agent × step，不看聚合比率。详见 `docs/research/2026-10-24-dr-cache-round-8.md`。

## #73 流式 LLM 调用必须检查 finish_reason；空正文不是成功（2026-10-25）

**现象**：快搜回答阶段约 100 s 后以空答案结束，`status = done`，日志无 warn / error；同库 3 天前的一条快搜也是空的。

**根因**：answer 角色用 DeepSeek 直连 `deepseek-flash`，模型条目没有设置 `thinking`，提供方默认开启思考；该模型的推理 token 计入 `max_tokens`（16384）。用同一条查询的 90 条真实证据块重放 API：推理从 1.9 s 持续到 86.9 s（15,555 个推理 token），正文刚开始就撞上预算，`finish_reason: "length"`；线上 temperature 1 的两次运行推理更长，正文为零。`Providers/LLM/OpenAI.ts` 的 `stream()` 只透传 `delta.content`、不看 `finish_reason`，`QueryExecutor` 把空字符串当成功写库。

**对照**：同一请求 `thinking: disabled` 12.7 s 完成（1,916 token）；`max_tokens: 65536` 46.8 s 完成；`reasoning_effort: low` 62.5 s（推理长度波动大，不是可靠杠杆）。

**修法**：(1) 思考按角色默认——`resolveAllRoles` 给快搜角色填关、DR 角色填开（用户 10-25 决定：交互式快搜要快，DR 的长工具循环保留推理），设置页模型行加三态开关：开启 / 关闭对 OpenAI 兼容端点直接发送 `thinking: {type}`（DeepSeek、SiliconFlow 实测接受，不按主机白名单），不配置则不发参数；没选过的条目按角色默认。(2) 三个适配器的 `stream` / `streamHistory` 回传 finish reason；回答阶段空正文抛 `ProviderError`（含 finish_reason / max_tokens / output_tokens），`length` 截断记 warn。

**规则**：任何"流结束即成功"的消费端都要检查终止原因和输出长度；混合思考模型的推理按角色默认，条目可覆盖；排查这类问题先用同一提示词直接重放 API，对照 `completion_tokens` 与 `reasoning_tokens`，比读日志快。

## #74 多步完成契约在每条退出路径上都要走完；空产出与"没什么可说"要能区分（2026-10-27）

**现象**：节 writer 的 handoff 从 7 月每次运行 7–9 节有，降到 10 月每次 0–3 节；10-26 BNCT 完整运行 0/9。没有任何 warn。和续跑无关：7 月的高比例大多来自续跑，10 月的完整运行一样低。

**根因**：`AgentLoop` 有四条退出路径。节 writer 的契约是两步——正文（`preSummaryPrompt`）再交接（`summaryPrompt`），todo 完成和 maxSteps 两条路径都走完两步。07-27 给"只输出文本"的退出补上了正文校验，只补了前一半，没有接交接。7 月的 writer 先用 `manage_todo` 勾掉"撰写本节"再写，走 todo 完成路径；10 月的 writer 让这一项停在 in_progress、直接输出正文，走文本退出，交接那一步从未执行。`handoffNote = ""` 在下游与"这一节没有要交接的"无法区分：下一节 writer 静默拿不到衔接笔记，数据可得性一节的 UNAVAILABLE 清单一直为空。

**修法**：summary 步骤抽成 `runFinalSummaryStep`，三条非终止退出共用；设了 `preSummaryPrompt` 的调用方在文本退出时也跑它。只影响节 writer（修订是 `summaryPrompt: false`）；evaluator / reviewer 的结构化结果来自 todo 输出，不受影响。

**规则**：(1) 给一条退出路径补契约的一部分时，对照主路径逐步核对每一步，补就补全；(2) 可选产出的缺失若与"无内容"同形（空字符串、空数组），在运行数据里按次统计它的出现率，而不是读代码判断"应该在跑"——这次是数据库里 38 次运行的 handoff 计数先暴露的。

## #75 前缀 = 服务端渲染出来的全部；看不到的调用就修不到（2026-11-02）

**现象**：DR 的 handoff、节正文、修订正文、评估者与审稿人总结这些"只出文字"的步骤发 `tools: []`。前 8 轮缓存优化都没发现它们几乎全部未命中：官方 `deepseek-flash` 实测，60K 上下文时只命中系统提示词（4.5%），照发工具 99.6%；一次 BNCT 运行里这类调用有 2.0M 输入 token，约占全部输入的 10%。同一个省略还让 DeepSeek 把仍想发起的调用写进正文（DeepSeek-V3 #1678），W-21 的 R3 交接因此只剩一段 DSML。

**根因**：(1) 前缀缓存比的是服务端渲染出的 token 序列：系统提示词 → 工具说明 → 历史。工具说明由服务端拼进去，我们的消息数组里看不到它，#54"保持工具定义顺序稳定"默认了每步都带工具，没人想到某一步会整个拿掉它。(2) 带缓存数的 `dr_llm_call` trace 记录只在工具步骤里写，文字步骤只打 debug 日志；第 8 轮定的"按 agent × step 归因未命中"（#72 规则 4）从数据里根本看不到它们。

**修法**：文字步骤照发 agent 的工具（`f694648b`），调用一律以"未执行"作答再给一次机会；文字步骤补上同样的 trace 记录，两类步骤的日志行都写出缓存 token 数（`8666c33a`）。见 `docs/research/2026-11-02-tool-call-markup-leak.md`。

**规则**：(1) 同一循环里每次调用发同一份系统提示词和工具列表（有无、顺序都不变），只在尾部追加；要某一步只出文字，靠提示词和"调用不执行"的代码，不靠拿掉工具；(2) 每一次 LLM 调用都要有带缓存 token 数的记录（trace 与日志），新增调用路径时一并加上，否则下一次归因又看不到它。

## #76 并发名额按排名给，不按谁先完成（2026-11-07）

**现象**：在线快搜 10 个候选同时下载，前 5 个下完的占入库名额，凑满就停。11-07 模拟用户 30 次运行里 40 篇已下载的论文被拒、25 篇下载中被中止；27 篇被拒的排名高于某篇已入库的，而且比名额凑满早下载完（中位约 38 s），只是在等低排名 PDF 做 OCR。u13 的排名第 1 论文就这样被挤掉，回答缺了核心证据。

**根因**：#24 修的是"检查与计数之间隔了 await 导致超额"，规则是先预约再执行；但预约按到达顺序发放，到达顺序取决于来源快慢（HTML 0.1 s 入库，PDF OCR 最长 62 s），与相关性无关。名额的本意是"最相关的 5 篇"，实现成了"最快的 5 篇"。

**修法**：`Lib/Pipeline/RankedQuota.ts`（`295e48ae`）：下载完的论文只在排名高于它、仍在局内的候选不足 5 篇时入库，否则等；有候选失败就让下一篇补位；排名最高的 5 篇在局候选都入库后停止其余下载；下载超过 20 s 的候选不再挡住后面的。6 次重跑都正好入库排名最高的 5 篇可下载论文。见 `docs/reports/2026-11-07-simulated-users.md`。

**规则**：(1) 有排序的候选竞争有限名额时，名额给排名，不给到达顺序；先到的可以先等，不能先占；(2) 等待要有上限，否则一个卡住的高排名候选拖住全部；(3) 每个候选不管以什么方式结束（成功、失败、跳过、中止）都要通知名额，否则名额会一直等一个其实已经结束的候选。

## #77 评测材料与被评对象看到的要一致，评测运行之间不并发（2026-11-07）

**现象**：15 题模拟用户评测里，GPT 与 Codex 判官几乎给每份回答都标了"不支持的论断"。逐条核对，74 条含数字的被标论断里 38 条的数字就在被引段落里，只是在判官材料截断的 1,500 字之后。同一轮 30 次运行全部与别的运行重叠（最多 4 个同时跑），据此得出的"29/30 超过 60 s 目标"和"在线查询嵌入中位 6 s"都混进了并发的影响。

**根因**：判官材料为了省 token 截断，被评模型读全文，两者看到的证据不同；评测脚本为了省时间并行起跑，共用同一个服务进程、同一组限流和外部端点。

**修法**：「评测方法」第 7 条（`docs/plans/2026-11-07-second-stage-evidence-selection.md`）：回答判官给全文，列表判官按用户看到的长度给并标明；耗时数据只取串行运行（11-08 调参的对比全部逐题串行，`docs/reports/2026-11-08-quick-search-latency-tuning.md`）。

**规则**：(1) 判官看到的材料与被评对象看到的相同，压缩只能压被评对象也没看到的部分；(2) 要用耗时或限流数据，评测运行逐个跑；需要并发时单独标明，不当作单用户数据；(3) 判官报"幻觉"时先抽查是不是材料不一致，再算进结论。

## #78 每个阶段只拿它判断所需的信息：检索不该知道"是哪篇"，判读必须知道（2026-11-08）

**现象**：快搜支持 @ 引用论文后，第一版把问题里的 @label 换成论文题名，规划、检索、重排、判读都用这一版问题。SGLT2 / HFpEF 题里引用一篇他汀不耐受的论文，另外三篇他汀论文跟着进了候选带，判读还把其中一篇判成 direct。改成在所有阶段都用中性的「[cited paper]」后，判读又拆出方面「被引论文报告的研究结果」，贴到了没被引用的论文上（Mikhail 2023 等）。

**根因**：被引论文本来就经单独通道（按 paperId 召回、`keepCitedPapers` 保留）进候选带，检索阶段知道题名不增加什么，只会把题名的主题当成查询的一部分去召回；判读阶段给已经选好的段落打分，要判断"这段是不是在讲用户点名的那篇"，不给题名就只能猜。两个阶段需要的信息相反，第一版和第二版都用"一个问题文本喂所有阶段"。

**修法**：规划与检索看「[cited paper N]」，判读看「label ("题名")」，回答看原问题加被引清单（`Lib/Query/PaperMentions.ts`）。改后带内没有别的他汀论文，方面变成「Greene 2022: reported findings」并只贴在被引论文上。同日再补一层：问题本身关于被引论文时（「比较 A 和 B」「找和 A 类似的研究」），只有占位符的规划器拿不到主题、检索返回无关论文；改为规划器另读题名与摘要清单、由它按问题决定要不要围绕这些论文规划，重排也改看题名（`docs/plans/2026-11-08-list-only-follow-ups-and-paper-mentions.md`）。

**规则**：(1) 用户点名的对象走结构化通道进管线，不写进检索文本：写进去等于替用户多问了一个主题；(2) 同一份输入流经多个阶段时，逐阶段问"它要判断什么、需要知道什么"，按需给不同版本，不图省事共用一份；(3) 多给（检索被带偏）和少给（判读张冠李戴、规划器无从规划）都要在真实运行里看产出才发现，组件测试看不出来；(4) 该不该用对象的内容取决于问题时（问题有自己的主题，还是关于对象本身），把对象作为可选材料交给做语义判断的那一步（这里是规划器），不在代码里一刀切。

## #79 构建选项不等于二进制能力：发布的原生二进制要用工具核实（2026-11-08）

**现象**：本地 PDF 提取的表格结构模型（TATR，NCNN）在 macOS 发行版里每表 282 ms。源码 `tatr.cpp` 写着 `opt.num_threads = 4`，构建脚本写着 `NCNN_VULKAN=ON`，设计文档写着「macOS 走 Vulkan (MoltenVK)，待验证」。Codex 审阅时对发布的 `docext.node` 做 `nm` / `otool -L` / 反汇编：没有 libomp、没有任何 OpenMP 符号，`ncnn::get_omp_num_threads()` 是 `mov w0, #1; ret`；Vulkan 以弱链接指向 GitHub runner 上的 SDK 路径，用户机器上不存在。TATR 一直是**单线程 CPU**：GitHub runner 的 Apple Clang 没有 libomp，NCNN 的 CMake 静默按无 OpenMP 编；Vulkan 从未在任何用户机器上加载成功。

**根因**：把构建输入（选项、源码常量、CI 步骤）当成了运行时能力的证据。可选依赖（OpenMP、GPU 驱动）缺失时，库通常退化而不报错，日志里的 `ON` 和源码里的数字都还在。

**修法**：NCNN 以 `-DNCNN_SIMPLEOMP=ON` 编译（自带的最小 OpenMP 运行时，静态、无依赖），TATR 282 → 74 ms/次；页间流水把它藏进下一页的版面推理，每页 258 → 141 ms（`docs/reports/2026-11-08-local-extraction-speedup-candidates.md` §7）。

**规则**：(1) 发布的原生二进制交付前用 `nm` / `otool -L` / `ldd` / 反汇编核实关键能力：线程运行时的符号、GPU 驱动的加载路径、动态库是否随包；(2) 可选依赖在构建脚本里要么显式要求（`REQUIRED`、找不到就失败），要么显式替代（SIMPLEOMP），不接受静默退化；(3) 「待验证」写进设计文档后要有验证的那一行，否则等于「未实现」；(4) 性能基线要标明它测的是哪条路径（单线程 / 多线程、CPU / GPU），否则后来的比较会把路径差异当成优化效果。

## #80 撤掉一个输入前先查它为什么在；评测看不到的用途，评测证明不了它没用（2026-11-08）

**现象**：判读给每段附论文摘要，模型常看着摘要里的结果下判定、从摘要抄摘句，于是连续加了几层修补（去掉摘要重判、转述规则、被引摘要）。复盘时按第一原则 #14 做了"去掉附摘要"的对照：42 道冻结题、固定候选带、温度 0，判官标签上 direct 精度与召回都不降，过了事先定的线，于是撤掉摘要（`9db4a086`）。用户随即问"摘要不是也为了标签吗"——11-07 加摘要正是为了来源标签与物种 / 设计判断（正文切片常不写物种与分期），粗查 890 个标签里 29% 在段落正文与标题里找不到对应线索（综述 46%、动物 19%）。而判官协议要求只看段落、不看标题，看不到物种与设计。撤除当天回滚。

**根因**：(1) 撤一个输入前只问了"它造成了什么问题"，没查"它当初是为了什么加的"——git log -S 一次就能找到那次提交与设计文档；(2) 拿来证明"没用"的评测，其判官的信息范围恰好排除了这个输入的用途，所以"不降"是测不到，不是没劣化。

**规则**：(1) 删除或撤掉一个输入、字段、步骤之前，先 `git log -S` / 读设计文档找出它服务的所有用途，逐个用途说明撤掉后谁来承担；(2) 用评测证明"某输入没用"时，先确认评测（判官看到的材料、标签口径）能看到该输入的每个用途，看不到的用途要另立评测；(3) 一个输入同时带来问题与价值时，优先拆开（只给它服务那件事所需的部分，如只给设计不给结果），不在"全给"和"全撤"之间选。


## #81 给模型的材料是原文与能核对的事实；别的模型的判断要标明出处，不做闸门（2026-11-09）

**现象**：11-07 起快搜回答只读判读判为 direct 的段落（不足 3 段补 partial）。判读的 direct 召回约 64%（42 题对照），三分之一真正直接的证据回答看不到，也无从找回；11-09 对照里改为不看判读、读重排前 30 段，两个判官的覆盖与总体都更高（`docs/reports/2026-11-09-answer-without-judge-gate.md`）。同一天又查出两处同类问题：追问提示词给每段写 `Relevance shown to the user: partial`，而界面从不显示直接 / 部分，判读的"部分"有 27% 实为直接；回答提示词每个 `<evidence>` 标签带 `relevance="0.987"`，实为重排分数，3 月通用提示词整理时加上，没写用途、提示词里也没解释，而前列段落之间的分差多是噪声。

**根因**：把另一个模型的输出当成了材料本身。要么当闸门，决定下游能看到什么，判错了下游无法恢复；要么用中性的字段名、不注明出处地出现（`relevance`、"shown to the user"），下游模型会把它当事实加权。问题不在判断本身，而在它被放的位置和措辞。

**修法**：回答不经判读筛选（`e2755627`）；追问只给卡片上用户看到的说明，写明是 AI note，判为无关的写 likely unrelated（`7567844c`）；回答证据标签上的重排分数试过去掉（`53f71bdd`），10 题非劣对照没过事先定的线（Gemini 覆盖 −0.30，主要来自一题），按规则恢复并在代码里注明（`docs/plans/2026-11-07-second-stage-evidence-selection.md` 11-09 条）。11-15 按 #86 重新判断：那次恢复只凭判官分数；10 题里 4 题前 30 段的分数全部 ≥ 0.99，分数不携带排序以外的信息，起作用也只能靠"这些都很相关"的暗示；排序位置去掉分数后仍在。已去掉分数（`551a37ab`，`docs/reports/2026-11-15-judge-gated-decisions-review.md` R2）；DR `search_library` 结果上的 `score=` 改写为写明是检索排序的分数（`a2607813`）。

**规则**：(1) 给模型的材料默认是原文与能核对的事实：题名、作者、年份、章节、摘要原文、提取问题、用户点名的对象；(2) 别的模型的判断确需交给下游时，写明是谁判的、凭什么（如 "AI note"、"Interpreted requirements … the original question takes precedence"），不用中性字段名包装；(3) 不拿模型对每一条的"要 / 不要"当闸门：需要截断时按排序划一条可调的预算线；(4) 一个判断要作为标注交出去，先看它在评测里各档的准确度，只用准的那一档（如判读的 none，1.5% 实为直接）。

## #82 DETR 检测头天然缺乏硬 NMS：后处理必须按类目对冗余的高分重叠 Proposal 去重（2026-11-11）

**现象**：PubTables-v2 微调后的 TATR 表格模型在 300 篇基准评测上整体 F1 提升，但在 39 张表格上意外劣化，甚至 `PMC6698126 T6` F1 从 0.8 跌至 0.0。排查发现第 1 行真实数据完全从 `<tbody>` 消失，被拼到了表头最后。

**根因**：DETR 目标检测架构基于 Set Prediction，推断阶段没有显式的硬 NMS（非极大值抑制）。在复杂学术表格上，多个 Query 同时输出高置信度的 `column_header` 候选框：一个紧贴第 0 行，另一个向下过延伸覆盖了第 0 行和第 1 行。而后处理代码 `TableStructure.ts` 只要文字落在任一 header 框内就将其标记为表头，导致过延伸的冗余 Query 将第 1 行真实数据误吸入表头，不仅丢失了该行数据，还破坏了后续行号与列名。

**修法**：在 `TableStructure.ts` 中对检测出的 `headers` 增加按垂直重叠度（垂直重叠超过较小框 50% 时保留更紧凑框）的 NMS 去重。修复后相对初版微调 8 张变好、1 张变差，表头吞数据行的表恢复；相对基线仍有 34 张变差，主要是文字型表格被过切，那是模型的问题，去重解决不了（`docs/reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md` §八、§十一；11-14 更正：原文写「39 张全部逆转，0 恶化回归」，不属实）。

**规则**：(1) 对 DETR / Transformer 类端到端检测器，不能假定其没有近邻重叠提案；对重叠敏感的类目（如表头覆盖会改变单元格性质），后处理必须做几何 NMS 去重；(2) 聚合与分类前先清洗候选池，优先保留紧凑边界，不让宽框无条件覆盖紧凑框；(3) 评测出现局部变差时逐个深入真实样例看视觉标注与解析结果，找准架构与后处理机制的根本矛盾，不靠启发式补丁。


## #83 远程批任务：一开始就并行分块，写进会保留的目录，每个循环都有出口，以"完成"收尾（2026-11-11）

**现象**：字形分类器对比（`docs/reports/2026-11-10-glyph-classifier-comparison.md` §5.3、§3b）把 PMC 文章的字形导出放到 Kaggle 上跑，前后接连出错。
- 第 1 版把结果都放在 `/tmp`，只在最后归档，每一轮才打印一次日志，跑了 65 分钟停掉，什么都没留下。
- 第 5 版用一个会话导 5 万篇，跑了约 7 小时，导完 50,002 篇后卡在最后一篇：它下载一直失败，循环每轮删掉失败记录再重试。400 轮的上限放在一条走不到的分支上，所以会一直重试到 12 小时上限。
- 处理时先断言"停掉的运行什么都不保存"，没有核实就另起了重新导出，事实是停掉的版本保留了 `/kaggle/working`。
- 但停掉的版本又不能被评测任务挂载：`kernel_sources` 只挂载最近一个"完成"的版本，置顶和写版本号都无效。评测两次静默读到旧的 1 万篇数据才被发现。
- 网页的整包下载约 370 MB 就被服务端截断，从输出新建数据集最多 500 个文件，CLI 逐个下载 5 万个文件会被限流，都绕不过去。
- 最后拆成 10 份并行（Kaggle 同时最多 5 个 CPU 批任务），每份约 45 分钟，总共约 1.5 小时就完成了。如果一开始就并行，用户不必为这件事等一整天。

**根因**：
- 没有先查清平台的约束（并发上限、什么会保留、什么能挂载、下载限制）就写脚本。
- 把一个会话当成唯一的执行单元。
- 重试循环只在常见路径上想了出口。
- 关于平台行为的判断没有用命令核实就据此行动。

**规则**：
1. **先查约束**：远程批任务开写前，先查并发上限、时长上限、输出保留与挂载规则、下载与限流限制，写进任务说明。
2. **一开始就并行分块**：可以切开的工作按并发上限切成几份并行（`PART=K/N`），由下游合并，并在合并时处理重名文件和重复条目。
3. **写进会保留的目录**：结果边产生边写进 Kaggle 的 `/kaggle/working`，重跑时能从上一份输出续跑；每 1–2 分钟打印一行进度。
4. **每个循环都有出口**：重试循环在每条代码路径上都要有界，例如连续 3 轮没有进展就放弃。写完后逐条读一遍，确认每个出口都走得到。
5. **以"完成"收尾**：启动器总是正常退出、只打印脚本的返回码，让版本以"完成"结束，下游才能挂载。
6. **核实后再行动**：关于平台行为的判断先用命令核实，例如 `kaggle kernels files owner/slug/<版本>`。下游任务启动后，先核对它实际读到的数据，比如记录数，再让它继续跑。
7. **少调 API**：状态检查放进后台、隔 3–5 分钟一次，不要连续轮询，避免被限流。


## #84 为召回而分层多抽稀有类的考卷，量不出线上的精确率；精确率要在线上的预测里抽样量（2026-11-14）

**现象**：语篇分类器重训（`docs/plans/2026-11-14-discourse-classifier-retrain.md` §8.6–§8.7）。锁定测试集上，"局限""未来工作"的精确率是 0.865 / 0.851，过了 0.80 的线。接入侧在库里盲标抽检，却只有 0.48–0.65 和 0.68–0.80。

**根因**：
- 考卷是为测召回设计的：按层多抽了稀有类集中的引言末段、讨论末段和"局限 / 展望"小节。
- 结果"局限"在考卷里占 11.5%，在库里的预测中只占约 0.5%。误报率不变时，正例越少，精确率越低。
- 库里约三分之二的段落是没有标题的 PDF，考卷只有 42 段代表它们。
- 按全库段落数把考卷加权回去，能复现库内的数字。但权重从 4 到 1,532，有效样本太小：同一个切点，开发集上 0.90，测试集上 0.515，没法用来定阈值。
- 另一处：语料脚本写死了随机种子，后来的批次和训练各批共用同一个打乱顺序，于是"随机"抽到的论文偏向训练当初因长度或配额跳过的那些。定阈值那批 PDF 占 78%，总体只有 51.5%。

**修法**：
- 直接从库内随机论文的预测里，每类均匀抽样盲标，按考卷同样的流程标注：两位标注、分歧裁决。
- 一批定阈值，规则是 Wilson 下界 ≥ 0.80，给验收留余量；另一批论文用独立种子抽，在阈值以上验收。
- 三类都过线：空白 0.91、局限 0.91、未来工作 0.88。代价是只保留了 60–77% 的预测。

**规则**：
1. **测召回的样本和测精确率的样本分开**：分层多抽稀有类的样本可以测召回；对外承诺的精确率，要在部署时的分布上量。最直接的做法是从线上的预测里按类抽样。
2. **定阈值和验收用两批独立的数据**：在定阈值那批上给验收线留余量（例如要求下界过线），不要取正好压线的切点。
3. **加权能核对，不能定阈值**：把分层样本按总体加权回去，可以用来检验"是不是分布造成的"；权重差几百倍时，有效样本太小，不能拿来选切点。
4. **"随机"批次要有自己的种子**：多个批次共用一个打乱顺序时，后面的批次拿到的是前面挑剩的。用来做随机样本的批次要单独设种子，并核对构成（来源、长度）与总体一致。

## #85 分桶之后先数每桶有多少个：小桶上的退步要在新样本上复现，再当根因（2026-11-14）

**现象**：审计 PubTables-v2 微调的表格模型时，把 300 篇评测集的表按类型分成三桶，「文字型」一桶 F1 均值从 0.703 跌到 0.608，于是把它定为系统性退步：写进审计报告的高严重度一条，定成重训通过线里的一条，并按「多行单元格样本不够」的思路重训了两次，都没过线。之后在 600 篇新抽的论文上复核，72 张文字型表格的均值是 0.658 → 0.665。

**根因**：那一桶只有 43 张表，差距来自其中六七张（一篇论文就占三张）。分桶让总体样本看起来够，桶内其实不够；而结论一旦写成「根因」，后面的通过线、重训方向都建在它上面，错了也看不出来，因为评测还是那同一批表。

**修法**：从评测集之外按固定种子另抽 600 篇带表格的论文（`work/layout-eval/fresh600/`），基线与现行模型都跑，按类型分桶的结论只在这批上下；原 300 篇继续用来找样例。

**规则**：(1) 分桶后先报每桶的个数，几十个样本的桶只用来找样例，不用来定结论；(2) 小桶上的退步先在新抽的样本上复现，再写成根因、定成通过线或据此重训；(3) 手里有更多同分布数据时，判定用新抽的一批，不用反复看过的那一批；(4) 审计别人的结论时，自己的结论也要过样本量这一关。

## #86 prompt 与给模型的材料按机制推理定；判官分数不一票否决，输出里的具体错误才是反证（2026-11-15）

**现象**：快搜「尾巴摘要补满回答的 30 条额度」做了配对评测。Gemini 与 Codex 的覆盖和总体都没有比改前高 0.2，按事先写定的线撤回。可配对回答里，补位版带进了「肥胖会抑制睾酮吗」的几项关键研究：孟德尔随机化（7,446 人）、睾酮清除率、内脏脂肪，改前版一项也没有。Gemini 在 10 道有效题里有 7 道已经给改前版打了覆盖 5 分。回溯同类决定（`docs/reports/2026-11-15-judge-gated-decisions-review.md`），还有两条也是这样被否的：
- 11-09 回答证据标签去掉重排分数：Gemini 覆盖 −0.30，主要来自两题，每组每题只生成一次；
- 11-09 回答读整个列表：覆盖没比读前 30 段高 0.2。

**根因**：
1. **天花板**：改前版已经满分，改进没有地方体现。
2. **量表看不到要比的东西**：覆盖分不分证据强弱，也不看关键研究在不在。
3. **噪声当否决**：每组每题生成一次，0.1–0.3 分的差落在生成波动里，通过线却把它当作结论。
4. **用错了地方**：教训 #70「事先定线、两版不过线就停」原本是为代码规则在歧义信号上交换误差写的，后来被搬到提示词与材料上，变成「两版不过线就不许再调提示词」。

**规则**：
1. prompt 怎么写、给模型读什么材料、读多少、按什么顺序（快搜回答、DR、追问、判读、规划器都算）：先从机制推理，再读几组配对输出，推理支持就采用。证据多比少好。
2. 输出里看到的具体错误是反证，要逐例回到原文核对。例如把小鼠的数字接到大鼠研究上（11-09 f05），或者对比表补出原文没写的物种与给药途径（11-15）。判官分数的差本身不是反证。
3. 判官分可以作参考，也可以用来找该读的例子，但不设一票否决的通过线。
4. 有成本或时延取舍的（例如回答读入翻倍），列出代价交给用户定。
5. 代码问题照旧用客观指标和事先定的线（#70、#84、#85），包括提取、OCR、表格解析、分块、分类器训练、检索排序。

## #87 改分类器的训练数据后，发布前在全库上逐条比新旧判定：阈值会整体移动，留出集量不到发布版（2026-11-30）

**现象**：证据分类器把库里 51 段整段目录放过了 43 段，于是补了 104 段 Haiku 盲标的目录与引导线数据行样本重训。留出评估看上去全面变好：gold-1 误删证据 6/468 持平，拦下非证据 290 → 296/312，目录留出集 12 → 32/41。发布版（用全部数据训练）的阈值却从 0.828 升到 0.870；在全库 158,794 个段落上和旧版逐条比，2,683 段翻转，抽读改为保留的 15 段约 12 段是参考文献、致谢、伦理声明、页眉，改为拦下的 25 段约 9 段是小节标题。前一版（清洗后的副本也参与训练）在留出集上就已经把 gold-1 误删推到 10/468。

**根因**：
1. 阈值由证据样本的折外分数上尾决定（Neyman–Pearson），新加的证据样本（数据行、短行）抬高上尾，阈值整体上移，改变的是整个库的判定，不只是新加的那一类。
2. 留出评估比的是各自阈值下只用 train-1(+2) 训练的模型；发布版用全部数据训练、阈值不同，留出集量不到它。
3. 补的是稀有类（全库约 60 段），收益上限小，代价落在大类上。

**修法**：不发布，模型保持 11-10 的版本；改用上游信号：PP-DocLayoutV3 本来就把目录标为 `content`，按标签丢弃（`f06edff1`），46 篇 824 页里 11 个 `content` 框全是目录。见 `docs/research/2026-11-10-evidence-classifier-research.md` §10。

**规则**：
1. 改分类器的训练数据或阈值后，用要发布的模型和现行模型在全库（或大的随机样本）上逐条比判定，报翻转数，并在两个方向上各抽一批读，再决定是否发布。
2. 留出集只评训练配方，评不到发布版的阈值；两者都要看。
3. 稀有类先找上游已有的信号（版面标签、结构字段），再考虑补训练样本。
4. 补样本只是在交换误差时，按 #70 停下换信号。

## #88 Prompt 自身就是最强的风格示例：给什么语域，模型就学什么语域（2026-12-03）

**现象**：铜死亡 Deep Research 报告里反复出现法庭审计腔与生硬直译（标题写「定义赤字」「证明标准」「药物类别审计」，正文高频出现「读出 / 救回 / 阴性面板 / 轮廓 / 归属信息 / 评述层 / 创始作者」以及裸英文 `cuproptosis`），尽管 Writer prompt 里已写明了学术写作要求与多项反模式禁令。排查后发现，Coordinator / Researcher / Evaluator / Outline / Writer / Reviewer 多个 prompt 本身就塞满了内部工程词与法庭审计词（`adjudicate`、`discriminating`、`estimand`、`result tuple`、`readout`、`stress test`、`Attack the argument`、`evidence map`）；复跑旧 `evaluation_done` 检查点时，上游简报里仅 `读出/readout` 就出现了 99 次、`founding paper` 58 次，甚至把 `founding paper` 在铜金属语境下直译成了「铸造论文」。

**根因**：LLM 本质上是强上下文模仿者（“牙牙学语”），同时注意力带宽有限：prompt 自身以及上游 agent 的中间产物就是权重最高的风格示范。当 prompt 与中间简报用工程/审计腔写作，又叠了大量细碎的格式与流程规则时，一方面注意力机制会直接模仿这些怪词与句式，另一方面过高的认知负担会让模型顾此失彼——既无力遵守后置的“不要写审计腔”禁令，也挤压了原本用于科学推理和自然行文的注意力。同理，在 95% 英文上下文加高忠实度约束下，模型会倾向逐词对齐直译，而上游高频词会产生强启动效应（priming）。

**修法**：
1. 结合报告架构重构（`W-28`）大幅精简 Writer / Outline / Review 等核心 prompt，去掉冗余模板、流程微管和重复条文，先降低模型的认知负担。
2. 逐字通读全库全部 16 个 LLM prompt 入口，去掉内部工程词与法庭审计语域，统一改用自然、克制的科学写作表达。
3. 将非英语母语化科研行文与三层术语规则（有公认译名直接写中文、译名不统一时首次 `中文（English）`、仅保留标准缩写与基因/蛋白/药物/化学符号；英语输出不受影响）提取到单一事实来源 `src/Services/Query/LanguageStyleRules.ts`，由 DR（写作、大纲、导语、专栏、摘要、数据可用性、审稿）、快搜、追问、证据卡片统一引用。
4. 在铜死亡 185 篇文献库上复测：快搜回答 0 直译、0 裸英文概念词、0 破折号；DR 大纲与正文审计腔清零，即便复用旧检查点也将上游 99 次 `读出` 在正文压至 0 次，导语与正文行文显著接近顶刊中文综述。

**规则**：
1. **Prompt 自身先写成目标语域**：想让模型写出科学综述，prompt 自己（以及 Coordinator / Researcher / Evaluator 等上游中间产出）就必须用自然、地道的科研语言写，不用工程黑话、法庭/审计腔或元话语，也不把 `—` 混进示范文本（延续 #69）。
2. **精简规则、降低认知负担，正面示范优先于堆砌禁令**：砍掉冗余流程指令和细碎禁令，把注意力留给科学论证与行文质量；改掉 prompt 里的怪词和坏语域，比在末尾加十条“禁止……”更有效，只保留少量高杠杆的硬边界。
3. **跨模块文风与术语规则单一事实来源**：通用语言/文风规则集中放在 `LanguageStyleRules.ts`（并由 DR 审稿与各出口共用），不按文件复制粘贴造成行为分叉；上游与下游出口（含 Abstract、Availability、快搜、追问、证据卡片）同步收口，避免单点漏网。
