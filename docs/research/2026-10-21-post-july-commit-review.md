# 7 月后提交审查：劣化项、实验残留与实测

日期：2026-10-21。范围：`d5d2b0a`（07-27）之后到 `175db00` 的 141 个提交（无 Claude trailer 125 个，带 Claude trailer 16 个），集中在 10-16～10-21。7 月的 CT.gov / openFDA 闭环已在 CLAUDE.md 记录并经 fresh E2E 验证，作为基线未重审。

方法：按模块读 diff（检索、入库、OCR/docext、DR 工具、设置与 embedding provenance、领域库、浏览器连接器、MCP），对可疑点做隔离实测。用户库经 SQLite online backup + APFS clone 复制到临时目录，正式 `data/` 和运行中的 daemon 未被写入，测后副本（含凭证）已删除。

前提说明：

- HEAD 的 `tsc --noEmit`、`eslint src/` 均为 0 错误；`src/` 没有新增 `any` / `as unknown as`。类型纪律保持得好。
- 不少改动是用户当时明确要求的：1000 词门槛、数据库选择引导、连接器 HTML 优先、表格重解析、文本清洗。本文评价实现及其副作用，不否定需求本身。

## 结论速览

| 级别 | 问题 | 实测/证据 | 引入提交 |
| --- | --- | --- | --- |
| P0 | 本地 PDF 提取升级让一半带表格的 PDF 整篇失败，表格结构退步 | 50 篇 A/B：新版 25/50 整篇失败（旧 0/50）；行完整度 0.883→0.811 | `fde4b7e` `f949336` `ec93353` `dd390b8` `88b373f` |
| P0 | 1000 词入库门槛对中文严重不公平；被拦的文献整篇不索引 | 纯中文 8,534 字→288 "词"；现有 OCR 缓存 35/1,199 篇会被拦 | `9e29792` `cbc6a78` |
| P2 | 旧向量库必须重建（保护正确：7 月默认配置的向量大面积挂错段落）；重建前新入库论文被整篇回滚 | 实测 T5：模拟旧库上论文全文已写入后被删除，`ingested=0, failed=[]`；对照库正常 | `e9d9def` |
| P1 | DR 每次 `search_library` 都调用重排 | 每次 +4.9～8.2 s；最近一次 DR 有 272 次 search_library 事件 | `dba0523` |
| P1 | 10,174 字符的数据库指南写进四个 DR 角色的工具定义 | 每步约 +2.5～3K tokens；Writer/Reviewer 也能查询 14 个数据源 | `636ca12` `891c9cc` |
| P2 | ES 实验脚手架留在生产代码中，另有从未启用的功能 | 见第 2 节 | `721efd0` `330eb10` `15a5d1f` `04b6090` `6244beb` |
| — | 证据资格过滤、阅读位置、引用回退等 | 实测为净改进，见第 3 节 | — |

## 1. 已确认的劣化

### 1.1 本地 PDF 提取（P0）

10-21 的 50 篇 PMC A/B（`docs/reports/2026-10-21-pdf-extraction-ab.md`，本次核对了原始产物 `out-new/*.fail`）：

- 新版 25/50 整篇抛错，旧版 0/50。局部问题被升级为整篇失败：`PdfNativeText.assertUsableNativeText` 在任一行出现 1 个控制字符时就抛 `OCR_API_REQUIRED`；`TableReconstructionError` 在重试仍失败后抛到文档级；图片表格或被误识为表的图同样让整篇失败。
- 正式配置 `ocrMode: fallback`，失败论文会转 MinerU → GLM-OCR，产生费用和延迟，并依赖这两个服务的密钥。
- 两版都成功的 25 篇：正文召回 0.851→0.871（软连字符修复有效），表格单元格召回 0.917→0.878，行完整度 0.883→0.811。单元格内折行被拆成新行；rowspan 越界把 "Anti-HER₂ antibody" 铺到 Folate 的行，属于事实错误。
- 仓库 `node_modules` 仍是 docext 0.1.1，`dist/` 是 0.2.0：`tsx` 开发态与打包产物加载的原生组件不同。

审查时主工作区已有 `TableStructure.ts` 的未提交修改，表格问题可能正在修复中。

### 1.2 1000 词入库门槛（P0）

`src/Lib/BodyPresence.ts` 用 `[\p{L}\p{N}]+` 计词，`MIN_ARTICLE_WORDS = 1_000` 是硬编码常量。连续汉字只算 1 个词，代码注释也写明假设是英文语料。

| 输入 | 字符 | 计得"词"数 | 通过 |
| --- | ---: | ---: | --- |
| 合成纯中文正文 | 8,534 | 288 | 否 |
| 中英混合技术文（native-addon-audit） | 3,298 | 482 | 否 |
| 中英混合技术文（premise-drift） | 3,580 | 556 | 否 |
| CLAUDE.md（9,374 个汉字 + 1,659 个英文词） | 25,352 | 3,712 | 是 |

同等信息量下，中文需要比英文多 2～10 倍字符才能过门槛。CiteMine 的核心场景包括中文文献与跨语言检索，这是实现层面的系统性偏差，不是"排除短文"这一需求的本意。

- 未过门槛 = `abstract_only`：不建 evidence object、retrieval view 和 embedding，连摘要都检索不到。
- 用现有 1,199 个 PDF OCR 缓存回放，35 篇（2.9%）会被拦，其中包括 BNCT 滑膜巨噬细胞研究（937 词）、VERVE-101、EPR effect 评论、首个 CRISPR 疗法获批等短文；也有确属噪声的（Supporting Information、LIGO）。
- 正式库已有 3 篇已下载的 PDF 因此未索引（EHJ 2024 中介分析、Nature Aging 2025、PDS 2005 disproportionality measures 方法学论文）。
- 阈值是代码常量而非设置项，开源后所有用户都会继承"<1000 词丢弃"。

### 1.3 旧向量库必须重建：保护正确，重建前的入库体验有缺陷（P2）

**更正**：初版把这一项写成 P1"升级陷阱"，定性不准。

`docs/plans/2026-10-17-embedding-provenance.md` 记录了一个 7 月前就存在的严重 bug：

- SiliconFlow `Qwen3-VL-Embedding-8B` 在单次请求超过 8 条时会重复返回下标 0..7；
- 7 月版客户端按 `index` 排序（`OpenAICompatible.ts:99`），当时默认配置正是该模型、`batchSize: 64`，于是向量被挂到别的段落上；
- 对当时语料抽查 24 条，21 条挂错（cosine > 0.99 对应到其他段落）。

也就是说，按 7 月默认配置建的库，语义检索实际返回的是错位段落。因此：

- "旧向量一律不信任（不回填身份）、要求全库重建"是正确的保护；
- 快搜也不是静默降级：有常驻的"索引需要重建"横幅和每次查询的"降级"标签；
- 用户本机库已于 10-16～17 重建，不受影响。

仍然存在的问题：

- **重建前新入库的论文会被整篇回滚**（实测 T5）。同一篇 PLOS ONE（10.1371/journal.pone.0187458）在模拟旧库上：全文已写入（`Ingested 1/1`），随后向量写入被 `ConflictError` 拒绝；`ingestPapers` 删除了论文记录、证据和检索视图（PDF 来源会连文件一起删），返回 `ingested=0, failed=[]`，只有 `embedFailed` 标记。对照库同一篇正常入库：18 个 view，embedding ready。更合理的做法是保留 SQLite 记录（关键词可检索）并标记待向量化，由重建统一补齐。
- **前端没有重建入口**：只有横幅，需要 CLI `citemine reindex` 或 `POST /api/reindex`。
- **没有认领路径**：不受该 bug 影响的旧配置（vLLM、其他模型）也一律要求重建。保守，可以接受。
- **撤回初版的部分批评**：`maxInputChars` 会改变文档截断，版本常量是有意的版本戳，二者列入身份都有依据。只有 `queryInstruction` 不影响文档向量，但它由模型推导、很少单独变化，影响很小。
- `readCompletedEmbeddingIdentity` 和 `readSourceSnapshot` 使用 `catch { return null }`，违反错误处理规则。
- 视觉 embedding：单张图片失败从"warn 并跳过"改为抛错，整批 flush 失败（只影响 vLLM VL 且 `skipImages=false` 的配置）。

### 1.4 DR `search_library` 每次重排（P1）

`dba0523` 把 rerank 放进 `localRetrieval` 的默认路径，提交没有说明，也没有 DR 质量评估。7 月版 DR 的 `search_library` 不调用重排。

- 实测（T3）：每次调用新增全量候选重排 4.9～8.2 s。
- 10-19 那次 DR 的事件中有 272 次 `search_library`、188 次 `batch_execute`。按此估计，每次 DR 累计重排时间在十几到三十分钟量级，另有对应的 token 费用；`batch_execute` 内的调用并行执行，墙钟增量会小于这个数。
- 是否值得需要用 DR 回归验证，目前没有数据。

### 1.5 数据库指南进入全部 DR 角色（P1）

`DATABASE_GUIDE`（10,174 字符）作为 `search_database` 的 description，被加到 Researcher / Evaluator / Writer / Reviewer 四个角色的工具列表最前面：

- 每个 agent step 约多 2.5～3K tokens。CLAUDE.md 已把 Writer context 膨胀和写作时间过长列为待优化项。
- Writer 和 Reviewer 也拿到 `search_database` / `get_database_record`，可查询 14 个数据源。
- 描述中混入了开发状态说明（如 "ChiCTR … deferred as of 2026-10-20"）。

"按问题选择数据库"的引导是用户要求的；问题在于放置方式。MCP 已有按需读取的 `database_guide` 工具，可以参照。

## 2. 实验残留与过度工程（P2）

ES 撤除文档写明"不保留休眠的 ES 代码路径"，但以下为冻结语料实验服务的机制仍在生产路径上。这些机制的前提（实验期间语料、配置不可变）已不成立，属于第一原则 #20 所说的前提漂移。

- 设置一致性断言：`assertLocalSearchSettingsUnchanged` / `verifyRetrievalSnapshot` / `verifyEmbeddingRead` / reranker `assertConfiguration` 在 `LocalRetrieval.ts` 和 `QueryExecutor.ts` 中有二十多处调用，每次计算 `sha256(JSON(settings))` 并查询 DB。其中在异步过程中固定 embedding 身份有依据（防止查询向量与索引来自不同模型，见 1.3）；但 reranker 和检索参数一变就中断整次查询，属于过度设计。用户在查询进行中保存设置，快搜请求直接失败；在 DR 中会变成可重试的工具错误。
- `src/Services/Query/Search/Backend.ts`：三个 `selected*` 纯转发函数，是 ES 后端选择器的残留。
- `EvidenceViewPolicy.ts`：`EVIDENCE_POLICY_SOURCE_FILES` / `EVIDENCE_POLICY_VERSION` / `EVIDENCE_BODY_VERSION` 无任何引用；`eligible`/`reason`（8 种原因）运行时无人读取，但每个候选都要计算，并对正文做一次 sha256。
- Source-parent projection（`04b6090` `6244beb` `6369c64`，标为 opt-in）：没有任何调用方传 `sourceParentMaxViewChars`，从未启用；但 JATS 入库时仍会写 `data/source-snapshots/*.json`。
- `batchGetReadingLocations`：为确定约 20 个结果的 chunkIndex，读取结果论文的全部 view（含全文）并执行 window function。功能本身修复了真实 bug（见第 3 节），实现过重。
- Reranker 用 `model.includes("Qwen3-Reranker")` 决定是否拼标题，是按模型名硬编码的特例。

## 3. 有数据支撑的取舍与改进（不是劣化）

- **发现并修复 7 月前就存在的向量错配 bug**（`e9d9def`）：SiliconFlow VL embedding 批量超过 8 条时下标重复，旧客户端按下标排序后向量挂错段落（抽查 21/24）。修复为按模型限制批量为 8、逐条校验返回的数量、下标、维度和数值，并重建了全库。这是 10 月工作中价值最大的一项，初版审查漏记。
- **证据资格过滤（T4）**：在 102,170 个 view 上对比 7 月过滤器和 HEAD 运行时资格判断。HEAD 新增剔除 10,660 个（10.4%，涉及 1,011 篇），新增保留 249 个。抽样基本是参考文献条目、页眉页脚、作者单位、"Author information"、广告、图片占位符、空表和缩写表；两例疑似误杀（一个正文段、一张 HR 表）均另有被保留的副本，实际没有丢失证据。结论：净改进。
- **移除 position-aware blending、改为重排后每篇最多两段**（`035b139`）：离线冻结池 26 题 P@10 49.2%→60.0%，标注由 AI 辅助完成。blending 原本是为保护跨语言（中文正文对英文问题）结果，当前语料没有中文论文，这一场景未验证。CLAUDE.md 的管线图已更新，但"差异化壁垒"一行仍写着 blending。
- **快搜全量重排的代价（T3）**：同一候选池上，重排输入从 46～86 增至 84～180（约 2×）；分批并发抵消了大部分延迟，均值 5.8 s→6.6 s（+14%），token 约 2×。10-21 正式验收的快搜中位数为 12.9 s（CLAUDE.md 基线 9.1 s），重排占主导，其余差异主要来自 SiliconFlow 重排服务自身的延迟波动。
- **其他改进**：DR/MCP 的 chunkIndex 改为真实阅读位置（修复把搜索排名当 chunk 号的 bug）；参考文献和引用的 OpenAlex / Crossref / OpenCitations 回退，abort signal 全程贯穿；Qwen3 文本 embedding 的 query 指令；软连字符修复；浏览器连接器使用配对 token + Origin 绑定。

## 4. 仓库卫生

- 根目录 `bnct-*-bridge.mts` ×5 和 `oa-bridge.mts`（`f7108e1`）：一次性脚本，硬编码 library ID、`any` 和私人相对路径 `../bnct/`，开源前应移出。
- 07-27 以来 `docs/` 净增约 7.3 万行。按提交累计，约 6.0 万行来自带 Claude trailer 的提交（主要是 `docs/reports/assets/2026-10-21-*` 评测 JSON），其余提交约 1.45 万行；10-16～10-21 新增 50 个 plan 文档。
- `ApiExtractor.ts` 从 739 行涨到 1,001 行（超过 600 行规则）。新增约 20 处 `catch { return 默认值 }`，多数是 URL 合法性判断，可以接受；1.3 节的两处不可接受。

## 5. 建议（按优先级，需要用户决定的已注明）

1. **PDF 提取**：按 10-21 A/B 报告的三项修复——失败范围收窄到表/行、续行合并、rowspan 边界校验——并以该 50 篇作为合并前的固定回归集。修复前不要大规模重新提取库内 PDF。
2. **入库门槛**（需用户决定）：把词数改成语言无关的度量（例如 `Intl.Segmenter` 按词切分，或 CJK 按字符折算），阈值改为设置项；被拦文献至少保留摘要可检索，而不是零索引。
3. **重建前的入库**：向量表未验证时不要回滚新论文。保留 SQLite 记录（关键词可检索）、标记待向量化，由 `citemine reindex` 统一补齐；返回结果把这些论文明确列出，而不是 `failed=[]`。前端横幅旁加重建入口。重建要求本身保持不变。
4. **DR 重排**（需用户决定）：DR 的 `search_library` 默认不重排或提供单独开关，用 DR 回归验证后再定。
5. **数据库指南**：移出 tool description，改为按需读取（复用 MCP 的 `database_guide` 模式），只给 Researcher/Evaluator，删除开发状态描述。
6. **清理第 2 节的实验残留**；根目录 bridge 脚本移出仓库。

## 6. 复现

验证脚本已在 2026-10-22 的仓库清理中移除，可从提交 `acc760c` 取回到临时目录（`<ASSETS>`），例如 `git show acc760c:docs/research/assets/2026-10-21-post-july-review/t1-cjk-gate.ts > <ASSETS>/t1-cjk-gate.ts`。先复制数据：`sqlite3 data/app.db ".backup '<COPY>/app.db'"`，然后 `cp -c -R data/lancedb <COPY>/`。从仓库根目录运行：

- T1（纯函数）：`npx tsx --tsconfig ./tsconfig.json <ASSETS>/t1-cjk-gate.ts <中文 md 文件...>`
- T2（会 DROP 表，脚本拒绝指向 `data/`）：`CITEMINE_DATA_DIR=<COPY> npx tsx --tsconfig ./tsconfig.json <ASSETS>/t2-legacy-provenance.mts`
- T3（会调用 planner 与 reranker API，有少量费用）：`CITEMINE_DATA_DIR=<COPY> npx tsx --tsconfig ./tsconfig.json <ASSETS>/t3-rerank.mts`
- T4（只读）：先运行 `git show d5d2b0a:src/Lib/ChunkFilter.ts > <ASSETS>/ChunkFilterJuly.mts`，再 `CITEMINE_DATA_DIR=<COPY> npx tsx --tsconfig ./tsconfig.json <ASSETS>/t4-filter.mts`
- T5（真实入库一篇 PLOS ONE，会联网获取全文；`control` 模式会调用 embedding API，`legacy` 模式会 DROP 表）：每种模式各用一份新副本，`CITEMINE_DATA_DIR=<COPY> npx tsx --tsconfig ./tsconfig.json <ASSETS>/t5-ingest-legacy.mts legacy|control`
- T6（6 条 10-19 DR 真实查询的重排开销与前 K 变化，会调用 reranker）：`CITEMINE_DATA_DIR=<COPY> npx tsx --tsconfig ./tsconfig.json <ASSETS>/t6-dr-rerank.mts <ASSETS>/t6-dr-queries.json`
- T7–T9 是清理时的等价验证（证据资格判断、JATS 解析与投影、阅读位置），用法见各脚本头部注释；T7 需先 `git show 70fe921^:src/Lib/EvidenceViewPolicy.ts > <ASSETS>/EvidenceViewPolicyOld.mts`，T8 在改动前后各运行一次并比较输出。

T3、T6 使用修复后的 `localRetrieval` 选项（`allCandidates: true`）。

## 7. 决定与实施（2026-10-22）

用户决定：门槛先做方案 A、方案 C 记录待做（后续可能让摘要入库）；DR 移除重排；数据库指南按 A+C（原则常驻、细节按需）；实验残留全部清理，重排无条件拼标题；向量库 provenance 保持现状。

已在分支 `post-july-review-fixes` 实施并验证，提交清单与验证结果、以及未处理事项见 [2026-10-22-post-july-review-followups.md](../plans/2026-10-22-post-july-review-followups.md)。

补充实测（T6）：6 条真实 DR 查询中，重排后前 K 与 RRF 顺序只有 18/36 相同；两次把原始研究 Lau 2015 *J Med Chem* 挤出前 K，一次把 STEP 1 原文降到第 5；分数饱和严重（某查询 72 个候选中 55 个 ≥0.99）。这是 DR 移除重排的直接依据。
