# 语篇分类器接入代码审计

> 日期：2026-11-14
> 范围：提交 `8d1debae` 里除模型本身以外的部分：后台打标、存储、检索、DR 写作、前端呈现、构建与脚本。模型本身的审计见 `docs/reports/2026-11-14-discourse-classifier-audit.md`。
> 状态：只审不改。怎么改取决于“模型该怎么用”，见 `docs/plans/2026-11-14-discourse-label-usage.md`。
> 方法：通读全部接入代码与训练侧脚本；在线上库（只读）与教师标签上实测；用 HuggingFace `tokenizers` 对照手写分词器；eslint / prettier。

## 1. 结论

接入代码不能原样接新模型，问题分四层：

1. **有一处会直接改坏快搜结果**：重排校准器往 0–1 的重排分上最多加减 0.75，从未评测；它现在不起作用只是因为旧标签被清空了，新标签一回填就会自己生效。
2. **在日常运行的守护进程里这个功能跑不起来**：构建脚本没有打包打标线程，`yarn build` 与桌面版里每篇论文都会失败；只有 tsx 下的回填脚本跑通过。
3. **输入与训练时不一致**：除了审计报告已指出的位置标记、阅读顺序、标题前缀，手写分词器在 9% 的句子上与训练用的分词器结果不同。
4. **前端不符合设计语言，并造成一处已生效的回退**：硬编码色板（含紫色）、emoji、中文写死；来源抽屉里的小节标题被隐藏；有标签的段落不再按 Markdown 渲染。

计划文档里写了、代码里没有的东西见 §7。

## 2. 会改变结果的问题

| # | 问题 | 证据 | 影响 |
| --- | --- | --- | --- |
| A1 | **重排校准器的量纲错误。** 注释称“截断在 1.0 log-odds 以内”，实际 `rerankScore` 是 0–1 的概率 | `src/Lib/Retrieval/RoleScoreCalibrator.ts:162-175`（`beta 0.5 × 最大 1.5 × confidence 1.0 = 0.75`）；线上库 `contexts.rerank_score` 范围 0.0001–0.99996、均值 0.77（21,780 行） | 重排分 0.3 的段落加 0.75 后排到 0.99 的段落前面。回答读前 30 段，所以回答也受影响 |
| A2 | **查询意图由正则判定。** 命中第一条就返回 | 同文件 `:26-78`。在线上库 174 个不同的历史问题上触发 31%：经验数据 11%、机理 10%、空白局限 7%、协议 3% | 误判例：“CRISPR-Cas9 delivery methods for in vivo gene therapy”因含 methods 判为协议题；“肿瘤中的总硼浓度相同，为什么 BNCT 治疗效果仍然不同”因含“浓度”判为数据题；凡是 “How does …” 都判为机理题 |
| A3 | **从未评测。** 计划 §5.2 把“42 题回放零回退”列为上线准则 | 仓库与 `docs/` 里没有任何对应的重放记录；11-12 至 11-14 标签在库期间它对真实查询生效 | 违反检索质量的固定流程（改重排后跑 42 题重放）与第一原则 #11、教训 #70 |
| A4 | **DR 讨论节的收割无法溯源。** 句子以 `[Paper <内部 workId>]` 给写作模型 | `src/Services/Query/DeepResearch/Writer.ts:1254-1258`、`:1331-1344` | 写作模型只能引用 `[E#]`，这些句子要么被无引用地写进报告，要么被张冠李戴到别的 `[E#]` 上；违反“事实声明可溯源” |
| A5 | **收割按写死的标签编号。** `label_id IN (4, 7)` | `src/Services/Discourse/DiscourseRepository.ts:161-175` | 新模型的 4、7 是 RESULT、FUTURE；一回填就会把结果句当“局限”喂给写作模型 |
| A6 | **强制生成固定四栏矩阵表**，表题与列名中英文写死，且带字面的“表 N” | `Writer.ts:1340-1343` | 与写作提示词里“表格只在有三项以上可比对象时使用”“正文不写字面表号”冲突；不管证据是否支持都会生成 |
| A7 | **提交里夹带了与语篇无关的 DR 写作提示词改动**：引言前 75% 禁用第一人称、末段必须给路线图、摘要加导航句、讨论节改为围绕“障碍与未满足需求”等 | `WriterPrompts.ts`、`ReviewPrompts.ts`、`Writer.ts:1311-1318`（同一提交） | 改的是 DR 写作质量，没有经过 DR 运行复查；多条是“Do NOT …”式禁令（教训 #55）。本报告不处理，建议下次完整 DR 运行时对照复查 |

## 3. 运行时与构建

| # | 问题 | 证据 | 影响 |
| --- | --- | --- | --- |
| B1 | **打标线程没有进构建。** | `scripts/build.mjs`、`scripts/build-sea.mjs` 的入口只有 `citemine` 与 `local-extractor-worker`；`dist/` 下没有 `DiscourseWorker.js`；`onnxruntime-node` 不在 `NATIVE` 外部依赖清单里，也不随发布包复制 | `yarn build` 的守护进程（:3000、MCP）与桌面版里，线程启动即失败，每篇论文被标成 `failed`。“全量回填”是 `scripts/backfill-discourse.ts` 在 tsx 下完成的 |
| B2 | **SEA 下按当前工作目录找线程文件** | `DiscourseWorkerThread.ts:140-143`（`join(process.cwd(), "DiscourseWorker.js")`） | 桌面版的工作目录不是安装目录；已有的提取线程是把线程代码作为 SEA 资源加载的（`LocalExtractorThread.ts:188-199`） |
| B3 | **线程初始化失败会永久挂起。** 初始化出错时回的是 `id: -1` 的错误消息，主线程按任务号查不到就丢弃 | `DiscourseWorker.ts:172-177`、`DiscourseWorkerThread.ts:82-89` | 模型文件缺失或损坏时，`ensureReady()` 的 Promise 既不成功也不失败，队列卡死，不报错 |
| B4 | **“查询时让出 CPU”不起作用。** 只是在查询开始时停 2 秒（DR 5 秒）不取下一篇 | `DiscourseQueueService.ts:63-71`、`QueryExecutor.ts:100`、`Orchestrator.ts:435` | 正在处理的那篇不会停；一次在线快搜要 35–54 秒，本地 PDF 提取全程与它抢 CPU |
| B5 | **启动回填只取 20 篇，取一次** | `DiscourseQueueService.ts:74-80` | 积压超过 20 篇时，剩下的要等下次重启 |
| B6 | **失败是终态**，线程崩溃一次这篇就永远是 `failed` | `:104-106` | 一次偶发错误永久丢一篇 |
| B7 | **P0 插队没有调用方** | 全仓库只有 `enqueue(workId, "p1")`（已被 11-14 的提交去掉） | 死代码 |
| B8 | **类别数写死 15；标签表、阈值都不随模型走** | `DiscourseWorker.ts:75`、`Types/Discourse.ts:8-32` | 换模型要改代码多处；新模型是 9 类，按类阈值（设计文档 §4.6） |
| B9 | **只在 CPU 上跑**，计划写的是 CoreML / DirectML | `DiscourseWorker.ts:59-63` | 与计划不符；速度见模型审计 §5.5（实测约 23 句 / 秒，不是报告的 110） |
| B10 | **引入了第二份 ONNX Runtime**（`onnxruntime-node`，`node_modules` 里 294 MB，含三个平台的二进制） | `package.json`；docext 原生模块里已有 ORT 1.31 | 发布包体积；两份运行时在同一进程里并存没有验证过 |

## 4. 与训练不一致（对照 `scripts/discourse-export.ts`、`discourse-train-kaggle.py`）

| # | 线上 | 训练 | 说明 |
| --- | --- | --- | --- |
| C1 | 输入 `[POS_xx] [Qn] 句子` | `[CLS] 本句 [SEP] 小节标题 [SEP] 前句 [SEP] 后句 [SEP]`，无位置标记，带 `token_type_ids` | 输入要整体重写；线上不传 `token_type_ids` |
| C2 | 所有视图都切句分类（表格 8,171、图片 872 个视图在内） | 只有正文段落（`object_type = 'text'`） | 表格行被当句子 |
| C3 | 对带“论文标题 > 小节标题: ”前缀的视图文本切句 | 对去掉前缀的正文切句 | 每段第一句混着标题；偏移量相对带前缀的文本，前端显示的是去前缀的正文，于是有 `DiscourseRepository.ts:120-137` 那段用 `indexOf` 找偏移的补丁 |
| C4 | `ORDER BY page_num, id`，`id` 是随机串 | 页内按写入顺序 | 页内段落顺序是乱的，前后句上下文会取错 |
| C5 | 手写 WordPiece 分词器 | HuggingFace BERT 分词器 | 5,000 句实测：9.0% 的句子 token 序列不同；含非 ASCII 字符的句子里 35.6% 不同。原因：`\w` 只认 ASCII，重音不剥离（`Erát` 被切成 `er [UNK] t`），代理对字符（数学斜体 𝑌）被拆成两个 `[UNK]` |
| C6 | 不看语言 | 语料只收英文论文 | 计划 §9 写了“非英文自动 skipped”，代码里没有 |

## 5. 数据与存储

| # | 问题 | 证据 |
| --- | --- | --- |
| D1 | 启动时用 `ALTER TABLE` 补列，并吞掉异常 | `src/DB/Seed.ts:57-77`。违反 10-31 的决定（发布前不写迁移，改表走 `yarn db:push`）与“禁止空 catch” |
| D2 | 三个没有查询会用到的索引 | `idx_rv_discourse_mask`、`idx_rv_macro_section`、`idx_pds_label_conf`（`Schema.ts`）。144,146 行的视图表每次写入都要维护 |
| D3 | 每句一行存了 `id` 自增、`created_at`、`quintile` | `paper_discourse_spans`。135 万行时纯属体积；`quintile` 新模型不用 |
| D4 | `contexts` 上存了三列快照 | 旧查询永远是空的；重新打标后快照与抽屉里实时读的句子标签不一致 |
| D5 | `macro_section` 默认值是 `'other'` 且非空 | 前端用它的真假判断是否显示小节标题，见 F3 |
| D6 | `getSpansForViewOrContext` 用 `id / object_id` 四个参数试着匹配，再按 `contexts.id` 不带 `query_id` 查一行 | `DiscourseRepository.ts:104-131`。`contexts` 的主键是 `(query_id, id)` |
| D7 | 用 SQLite 的 `substr` 按 JS 的偏移量取句子 | `:170`。SQLite 按码点、JS 按 UTF-16 码元，含代理对字符的段落会错位 |

## 6. 前端

| # | 问题 | 证据 |
| --- | --- | --- |
| F1 | **不走语义色板。** 直接用 Tailwind 的 amber / rose / emerald / indigo / purple，各写一套明暗；计划 §3.1 写的是语义 token | `DiscourseBadges.tsx:26-36`、`:46-66`、`:137-144`、`:314-321`。项目约定颜色只在 `index.css` 的语义 token 里；紫色是明确不要的 |
| F2 | **emoji 当图标**（🔍 ⚠️ 🎯 🧪 🚀），其余徽章用 lucide 图标与 `Badge` 组件 | `Types/Discourse.ts:77-126`、`DiscourseBadges.tsx:146-168`；自造的 `+N` 小块用 9px 字号与阴影 |
| F3 | **新跑的快搜里，来源抽屉的小节标题不再显示。** 条件是 `!source.macroSection`，而视图表里它全是 `'other'`（153,139 行） | `SourceInspector.tsx:253`。原来这一行是“像论文里那样把小节名当标题”；现在缩成右上角一行截断的小字。从历史记录回放的证据读的是 `contexts` 的快照（全是 NULL），标题照常显示，所以同一段落两种入口表现不同 |
| F4 | **有标签的段落不再按 Markdown 渲染**，改成纯文本加 `whitespace-pre-wrap` | `SourceInspector.tsx:263-273`、`DiscourseBadges.tsx:296-374`。公式、上下标、行内表格原样显示成源码；回填后几乎每个段落都会走这条路 |
| F5 | **界面文字写死中文**，不走 i18n | “修辞图例”“全部”“同时包含”“原始提取标题”“置信度”以及全部徽章名 |
| F6 | 直接 `fetch`，失败时吞掉错误返回空 | `DiscourseBadges.tsx:198-211`。其余接口都走 `Lib/Api/Client` |
| F7 | 卡片左侧 3.5px 色条与卡片自身的选中 / 高亮描边叠在一起 | `Pages/Search/Components.tsx:192` |
| F8 | 每开一次抽屉发一次请求，不管这段有没有标签 | `SourceInspector.tsx:163` |
| F9 | 前端经 `Lib/Api/Types.ts` 从后端 `Types/Api.ts` 转手引入运行时代码 | 其余地方直接从 `@/Types/*` 引入 |

## 7. 计划写了、代码没有

- CoreML / DirectML 执行后端与模型缓存目录（计划 §4.1）
- 42 题重放验证、意图熵阻尼、相关性门限（§5.2）
- 抽屉里的“三句语境窗口”、卡片与抽屉的双向联动（§6.2）
- DR 的向量聚类与四类论据仲裁（§7）：实际只是取置信度最高的 15 句
- 打开抽屉或 DR 聚焦时的 P0 插队（§4.2）
- 非英文论文跳过、超长句安全截断（§9）
- “单元测试通过”（§8）：仓库里没有任何语篇相关的测试
- CLAUDE.md 称“全流程单测与类型检查通过”：这批文件 eslint 报 22 个错误（`any` 访问、非空断言等），5 个文件没有过 prettier

## 8. 本地实测：标签在真实检索结果里长什么样

数据：隔壁会话的教师标签（DeepSeek-V4.1-Flash，50,260 句，锁定测试集上准确率 0.88），其中库内论文 81 篇、3,114 段；与线上库里这些论文上存过的证据卡按正文对上 613 张。样本只覆盖 81 篇、偏社科与 BNCT，数字只说明量级。

**段落里含某类句子的比例**

| | 全部段落（5,666） | 实际检索出的证据卡（613） | 回答读的前 30 段（338） |
| --- | --- | --- | --- |
| 空白 | 14% | 39% | 43% |
| 局限 | 4% | 5% | 3% |
| 未来工作 | 6% | 14% | 18% |
| 三者任一 | 21% | 52% | 56% |
| 结果 | 34% | 46% | 44% |
| 方法 | 41% | 38% | 36% |

- 检索偏爱引言、摘要、讨论，所以证据卡里一半以上含空白 / 局限 / 未来句。段落级的“未解空白”徽章会出现在四成的卡片上。
- 判读为 direct、且段落里含空白句的 50 张卡片里，判读摘出的那一句本身是空白句的只有 9 张。也就是八成情况下，段落级徽章说的不是这张卡片被选中的原因。

**判读摘句的功能标签**（能定位到摘句的 294 张卡片）

| | 背景（转述已有工作） | 结果 | 方法 | 空白 | 解释 | 其他 |
| --- | --- | --- | --- | --- | --- | --- |
| 全部（294） | 42% | 24% | 15% | 7% | 5% | 6% |
| 判读为 direct（125） | 34% | 25% | 23% | 7% | 6% | 5% |
| direct 且为研究论文（99） | 37% | 29% | 14% | 9% | 5% | 5% |

- 被判为直接相关的证据里，约三分之一的关键句是在转述别人的工作（“They demonstrated a significant boron accumulation in the tumor …”），是本文自己结果的只有四分之一到三成。这给“转述 ≠ 独立重复”这个挂着的问题第一次给出了量级。

**小节标题覆盖**（线上库全部正文段落）

| | 段落数 | 自带标题能归到引言 / 方法 / 结果 / 讨论等 | 按阅读顺序沿用上一个可归类标题后 | 仍无归属 |
| --- | --- | --- | --- | --- |
| HTML 来源 | 65,067 | 35% | 96% | 5% |
| PDF 来源 | 83,217 | 7% | 87% | 13% |

- PDF 段落 80% 不带标题，但 82% 的 PDF 论文里至少有一个可归类的标题。按阅读顺序沿用，不重新入库就能给大多数段落一个章节归属。
- 沿用的正确率没有量过：例如 HTML 里被沿用为“引言”的占 23%，其中会有没写 “Results” 标题的论文被错归。要在有 JATS 真值的论文上量。

## 9. 复现

脚本在会话临时目录，逻辑都很短，需要时按本节描述重写：

- 密度与摘句标签：读 `${DATA_DIR}/labels/discourse-train-r1.json` 与 `train-r1/DeepSeek-V4.1-Flash.jsonl`，按去空白后的正文与 `contexts.source_text` 对齐；摘句取 `contexts.rationale` 的 `quote`。
- 标题覆盖：`evidence_objects.caption` 过 `scripts/discourse-passages.ts` 的 `kindOfHeading`，按 `work_id, page_num, rowid` 沿用。
- 分词器对照：`uv run --with tokenizers`，同一个 `tokenizer.json`，截断 128，对语料里等距抽的 5,000 句逐句比较 token 序列。
- 意图触发率：`detectQueryIntent` 跑 `queries.question` 去重后的 174 条。
