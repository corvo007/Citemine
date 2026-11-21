# Provider 级联统一 — 待办

**日期：** 2026-11-21
**状态：** 已完成（11-21，`4a845013`）。结果见文末 §6
**来源：** 回看 `docs/plans/2026-03-19-pipeline-restructure.md` 时发现：三层抽象里第一层「provider 级联」（`runWithFallback`）从未被采用，3-26 代码审计时作为死代码删除（`docs/architecture-lessons.md` 死代码一条），各处级联至今各写各的循环。

## 1. Why

### 1.1 现状：四处级联，同一套记账代码写了四遍

| 位置                                                       | 模式                                                      | 每个 provider 做的事                                                                                                                                                                  |
| ---------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/Services/Ingestion/DownloadDispatch.ts` `downloadPdf` | 顺序                                                      | abort 检查 → trace span → 计时 → 成功 / 失败 attempt（含 `classifyError` 类别）→ warn；404 直接终止                                                                                   |
| `src/Services/Online/PdfSourceDispatch.ts` 顺序路径        | 顺序                                                      | 同上，另加 `recordSourceResult` 打分、按 `sortProvidersByScore` 排序、出版社不匹配时跳过并发 `provider_skip` 事件；unpaywall 和其他 provider 两个分支约 20 行逐字重复，只差调用的函数 |
| `src/Services/Online/PdfSourceDispatch.ts` 竞速路径        | 并发取第一个成功（`Lib/Concurrency/RaceFirstSuccess.ts`） | span、计时、打分、类别又写一遍                                                                                                                                                        |
| `src/Providers/FullText/FullTextExtractor.ts` 策略循环     | 顺序（api → html → PMC 补救）                             | 只有 span 和 warn，没有 attempt 记录                                                                                                                                                  |

`src/Services/Online/SearchDispatch.ts` 是多源并行搜索、结果全收，不是「失败了换下一个」，不在范围内。

### 1.2 不一致（动手前逐条核实，下面是读代码时看到的，未运行验证）

- **取消**：Download 与 PdfSource 在循环里抛 `AbortError`；FullText 循环里 `if (signal?.aborted) return null`，把取消变成「没拿到全文」。要确认调用链（`FullTextStep` / `BaseStep`）之后是否会重新抛出；不抛就违反第一原则 #8。
- **全部失败**：Download 抛最后一个错误；PdfSource 和 FullText 返回 `null`。
- **失败轨迹**：Download 和 PdfSource 返回 `attempts[]`，FullText 不返回。所以「这篇为什么最后只用了摘要」在全文阶段只能翻日志。这正是 03-19 计划 §1.2 第 4 条想解决、但没解决的问题。
- **打分**：只有 PdfSource 调 `recordSourceResult`。下载 provider 的成败不进来源打分。是否应该进，要单独判断。

### 1.3 `runWithFallback` 为什么没人用

它只做了「按顺序试、收集错误、warn」。真实的循环还需要：按 provider 跳过（未配置、范围不匹配）、trace span、带类别的 attempt 记录、来源打分、永久失败提前终止、取消，以及竞速模式。帮手比调用方需要的少，调用方就不会换过去。新方案要从这四处实际需要的东西反推，不再从「理想的级联」出发。

## 2. 第 0 关（动手前先答）

- **要解决的问题**：四份重复的记账代码（改一处要改四处，教训 #5），以及 §1.2 的行为分叉。如果 §1.2 核实下来只剩「代码重复」、没有一条真实的行为问题，就只做 PdfSource 内部去重（unpaywall 分支合并），不引入通用帮手。
- **已有方案**：`Lib/Result.ts`（`Result`、`safeAwait`）、`Lib/Concurrency/RaceFirstSuccess.ts`、`Lib/ErrorClassifier.ts`、`Lib/Pipeline/Tracer.ts`，先在这些上面扩展（第一原则 #5），不另起一套。
- **不过度工程**：只覆盖这四处，不为假设中的第五处留扩展点。

## 3. How（草案，核实后再定）

1. 逐条核实 §1.2：读调用链，必要时用 `TRACE=1` 跑一次在线快搜并中途取消，看全文阶段的取消是否透传。
2. 抽出一个「逐个尝试 provider」的帮手（放 `Lib/`，纯编排、不碰 DB）。它统一管：
   - 取消
   - span 与计时
   - attempt 记录（provider、成败、类别、耗时）
   - 失败 warn
   - 可选的跳过判断、永久失败判断、打分回调

   全部失败时返回 attempts 和错误，由调用方决定抛错还是返回 `null`，保持现有对外行为。

3. 竞速模式与顺序模式共用同一套 attempt 记账，竞速仍用 `raceFirstSuccess`。
4. 四处迁移完才删旧循环（第一原则 #3）；FullText 补上 attempts，让失败轨迹能一路传到 MetadataFallback / 尾巴摘要。
5. 迁移后 grep 旧的 span 名、`attempts.push`、`recordSourceResult`，确认没有漏网的手写循环（第一原则 #2）。

## 4. 验证

- `yarn build` + 重启 `dist/citemine.js`，跑几次在线快搜：全文、PDF 解析、下载三条路径都要走到（含失败回退）。对比改前改后的 `TRACE=1` 输出：span 名、attempt 内容、打分记录一致或按预期变化。
- 中途取消一次在线快搜，确认三个阶段都抛 `AbortError`，不再出现「被当成没拿到全文」。
- 获取与入库是快搜回答的上游，但这次不改选择逻辑；验证量按风险定（用户 11-09），不做 DR 全量回放。

## 5. 注意

- 11-21 另有会话在做 `Lib/` 分子目录与大文件拆分，文件路径可能还在变；开工前先 `git log` 看最新位置。
- `AcquisitionPipeline.ts` 与 `IngestionPipeline.ts` 已接近 600 行，这次不往里加东西。

## 6. 结果（11-21）

**§1.2 核实：**

- 取消：全文循环开头的 `return null` 没有造成错误结果。下一步下载阶段拿信号量时就抛 `AbortError`，代价只是多查一次跨库复用。已改为直接抛出。
- 全部失败时的处理：下载抛错、另两处返回 `null`，都是各自调用方的约定，保持不变。
- 失败轨迹：全文阶段确实不记录尝试，是真实的缺口。
- 打分：下载 provider 是否进来源打分，没有改，需要时另议。

**做法：** 按第 0 关的判断，抽「单次尝试」而不是整个循环。`runWithFallback` 当年就是抽了循环这一层才没人用：四处循环的跳过规则、404 提前终止、竞速都不同，但每次尝试前后的记账一样。

- 新增 `src/Lib/Pipeline/ProviderAttempt.ts` 的 `attemptProvider()`，统一管 span、计时、attempt 记录（含 `classifyError` 类别）、失败 warn 和打分回调。取消只在 span 上标 `aborted`，不记入失败。
- 下载、PDF 解析顺序 / 竞速、全文提取（API、出版社 HTML、PMC）四处都改用它。
- unpaywall 的两段重复分支合成 `resolveWith()`。
- `ResolveAttempt` / `DownloadAttempt` 统一为 `ProviderAttempt`。
- 全文的尝试记录经 `FullTextStep` 接进获取轨迹，只剩摘要的论文能看到全文阶段每一步为什么失败。
- 竞速模式也返回 attempts。

**验证（免费本地检查）：** 用临时脚本在改前（HEAD 的独立 worktree）和改后两份代码上，对 4 个 DOI（PLoS、Lancet、Nature 各一篇 OA，加一个不存在的 DOI）直接跑四处级联，并测一次预先取消。

- 胜出来源、成败、span 名与状态两边一致。
- 改后多出全文 attempts、竞速 attempts，以及 span 上的 `success` / `error.type` 属性。
- 下载的失败原因有一处文字不同：同一台远端服务器，两次网络报错不同。
- 预先取消两边都抛 `AbortError`。
- `yarn build` 通过。

没有跑在线快搜。

## 7. 后续：跨库复用并入本地查重（11-21，`fd35d49a`）

用户问「跨库复用不应该排第一吗，它是纯本地的」。核实后的情况如下。

**纯本地的检查原本就排第一。** 获取的第 0 步是已有论文查重：按 DOI 或题名 + 作者指纹查。命中就给论文打上本库标签、复用已存内容，不发网络请求。

**全文之后的「跨库复用」是旧模型的遗留。** 它是 03-19 在「每个库各存一份」时加的，那时放在全文之后，是为了优先拿结构化全文。04-30 改成标签模型后，论文全局唯一，「别的库已有」在第 0 步就会被命中。这一步只剩一种情况能命中：孤儿论文，也就是本次运行里被移出所有库、下次启动才会清理的论文。移出库只删关联行，论文的段落和向量在清理前都完整。

**改法（用户同意）：** 删掉这一步，让第 0 步允许命中孤儿（`findExistingWork` 的 `includeOrphans`，只在获取流程里开启）。命中后重新打标签、直接复用，不发网络请求。其他调用方判断「论文在不在库里」时仍然不算孤儿。

**验证：** 在复制出来的库上，把一篇出版社全文论文和一篇 PDF 论文分别变成孤儿，在关掉全文、不配任何来源的情况下跑获取。两篇都被重新打上标签并复用，没有退到「只用摘要」。
