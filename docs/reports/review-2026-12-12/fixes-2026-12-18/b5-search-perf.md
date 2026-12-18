# 第 5 批审查修复交付记录（`b5-search-perf`）

## 1. 处理的条目

### QS1-01：快搜扩展 ANN 被早期 ANN 串行阻塞

- **根因**：`QueryExecutor.ts` 在 `planQuery` 返回后立即 `await earlyAnnPromise`，之后才发起只依赖 `plan` 的扩展向量检索 `annSearchRoutes(expandedAnnQueries, ...)`，导致早期 ANN 慢于规划时两次远程嵌入请求被迫串行。
- **做法**：
  1. 在 `planQuery` 完成后、同步 FTS 与等待早期 ANN 之前，立即启动 `expandedAnnPromise`，使早期 ANN、扩展 ANN 与同步 FTS（`expanded_fts`、`entity_fts`）充分重叠。
  2. 同步 FTS 结束后，通过 `Promise.all` 并发等待 `earlyAnnPromise` 与 `expandedAnnPromise`，按既有顺序组装 RRF 列表与权重，保持 `ConflictError`、降级提示与 `AbortSignal` 语义不变。
  3. 为 `expanded_ann` 分配独立追踪线程号 `tid: 4`（避免与 `tid: 2` 的 `early_ann` 在 Perfetto 中发生视觉嵌套），并将两个 ANN span 的结束时机改为各自 Promise 落定时（原 `wait_for_early_ann` 合并为并发等待 `wait_for_ann`）。
- **改动文件**：`src/Services/Query/QueryExecutor.ts`

### EVQ-01：`collapseRepeatedPaste` 回溯正则平方级阻塞事件循环与问题长度缺上限

- **根因**：`collapseRepeatedPaste` 使用惰性反向引用正则 `/(.{15,}?)(?:\s*\1){2,}/su`，在无重复的长输入上产生 O(n²) 级回溯并在 Zod 校验阶段同步阻塞 Node.js 事件循环；该正则同时会静默折叠合法的 Markdown 表格行与水平分隔线；此外 `queryBodySchema.question` 缺少长度上限。
- **做法**：
  1. 将回溯正则替换为严格 O(n) 的双素数多项式前缀哈希加有界锚点探测算法（双 26 位素数模数 `67_108_859` 与 `67_108_879`，全部中间乘积与 52 位组合键均在 IEEE-754 安全整数范围内，O(1) 子串相等预判，每位置最多探测 16 次后继锚点），保留“连续重复 3 次及以上、单元长度至少 15 字符、允许空白分隔”的折叠语义。
  2. 新增结构化内容保护：跳过不含字母数字的纯符号分隔线（如 60 连短横线）与单行 Markdown 表格行（`| ... |`），避免误改合法输入。
  3. 在 `src/Types/Query.ts` 导出 `MAX_QUERY_QUESTION_CHARS = 50_000`，为 `queryBodySchema.question` 增加 `.max(MAX_QUERY_QUESTION_CHARS)` 上限（置于 `.transform(collapseRepeatedPaste)` 之前），在拒绝超大畸形载荷的同时完整保留长篇深度研究实验备忘录与误连粘折叠能力。
- **改动文件**：`src/Lib/Query/InputNormalize.ts`、`src/Types/Query.ts`

---

## 2. 回溯结果

1. **QS1-01 既往提交与追踪设计**：
   - `578aabcb`（`perf(retrieval): batch expanded ANN embeddings, reuse LanceDB table handle, and cache query vectors`，2026-12-07）在 `QueryExecutor.ts` 引入了批处理 `expandedAnnPromise` 并注释其本意为与同步 FTS 重叠，但因上方保留了 `await earlyAnnPromise`，未能实现早期 ANN 与扩展 ANN 的并发。
   - `docs/plans/2026-04-23-trace-observability-redesign.md`（M3、M6 项）明确规定并发 span 必须使用独立 `tid` 以防 Perfetto 视觉嵌套，并要求不把等待异步 Promise 的空转时间混入其他执行 span。本次为 `expanded_ann` 分配 `tid: 4` 并于各自 Promise 落定时结束 span，完全沿用该设计。
2. **EVQ-01 既往提交与真实数据约束**：
   - `e59f1e7d` 与 `docs/plans/2026-11-06-prompt-and-synthesis-calibration.md` §3.5 说明引入 `collapseRepeatedPaste` 的原始需求是还原类似 `d913cc` 的 40 连粘误操作（无空格直接连粘），同时保证 `7t29dy`（160 行实验备忘录）完全不受影响；`scripts/test-dr-report-architecture.ts` 第 1560 行已有对应回归断言。
   - 只读查询主库 `data/app.db`（`queries` 表）确认：真实 `deep_research` 问题最长为 6,413 字符（`q-1793069247638-7t29dy`），`local` 最长为 2,640 字符（`q-1793463136048-d913cc`）。因此不能照搬追问的 4,000 字符上限，否则会拒绝已有的合法深度研究输入。
   - 2026-12-14 复核报告（`docs/reports/review-2026-12-12/2026-12-14-codex.md` §六.3）明确要求先根治算法复杂度，不要通过简单截断掩盖性能问题。

---

## 3. 调研证据

- **仓库内部并发安全性核查（高质量，源码直接核实）**：
  - `src/Providers/Embedding/QueryCache.ts`：`cachedQueryEmbedding` 对并发 `embedBatch` 调用仅在各自请求完成后写入 `BoundedMap`，无共享可变请求状态。
  - `src/DB/Client.ts`（`getCachedLanceTable`）：按表名缓存打开中的 `Promise`，天然去重并发打开；`src/Services/Query/AnnSearch.ts`（`annSearchRoutesWithVectors`）本身已通过 `Promise.all` 并发执行多个 `table.search(vector)`。
  - `src/Lib/Pipeline/Tracer.ts`（`makeHandle`）：`span.end()` 内置 `ended` 守卫，重复调用幂等，可在 Promise `.finally()` 与外层 `catch` 双重调用而不重复记账。
- **哈希与算法反向核查（高质量，数学与对抗输入实测）**：
  - 反查双模数多项式哈希在 JavaScript `number` 中的精度边界：若取 `10^9` 级模数，`h * pow` 可达 `10^18`，超出 `Number.MAX_SAFE_INTEGER`（`9.007e15`）导致静音精度丢失；改用 `67_108_859` 与 `67_108_879` 后，`MOD * MOD <= 4.504e15 < 2^52`，全程无溢出。
  - 反查锚点索引的退化场景：构造 500 句共享 15 字符前缀但结尾各异的对抗文本（27,499 字符），若遍历全部后继出现位置会退化为 O(n²)；通过 `MAX_ANCHOR_PROBES = 16` 限制每位置探测次数并结合游标单调前移，实测耗时从 7,402.75 ms 降至 105.40 ms。

---

## 4. 实现决定

1. **QS1-01：扩展 ANN 启动时机与 FTS 的相对顺序**
   - 备选方案 A：仅将 `expandedAnnPromise` 移至 `await earlyAnnPromise` 之前，保留先等早期 ANN 再跑同步 FTS。
   - 备选方案 B（采用）：`planQuery` 后立即启动 `expandedAnnPromise`，紧接着执行同步 `expanded_fts` 与 `entity_fts`，最后用 `Promise.all` 并发等待两个 ANN。
   - 理由：同步 FTS 同样不依赖 `earlyAnn`，方案 B 让早期 ANN、扩展 ANN 与同步 FTS 三者完全重叠，最大化缩短首条证据延迟，且不改变 RRF 融合输入顺序。
2. **EVQ-01：重复折叠算法选型**
   - 备选方案 A：仅按行或按段哈希去重。
   - 备选方案 B（采用）：双素数滚动前缀哈希加有界锚点探测。
   - 理由：真实连粘样本（如 `d913cc` 及回归测试 `"自噬在肿瘤微环境中到底扮演什么角色？".repeat(40)`）在单元间没有换行符，按行哈希无法覆盖；方案 B 同时支持无分隔、空格分隔与换行分隔的连粘，且保持严格 O(n) 最坏时间复杂度。
3. **EVQ-01：`queryBodySchema.question` 上限数值**
   - 备选方案 A：与追问对齐设为 4,000。
   - 备选方案 B（采用）：设为 `50_000`（`MAX_QUERY_QUESTION_CHARS`）。
   - 理由：真实深度研究备忘录已达 6,413 字符，4,000 会破坏合法用例；50,000 既可容纳长篇研究背景与误连粘待折叠文本（在线性算法下耗时不足 80 ms），又能阻断兆字节级异常请求。

---

## 5. 验证

### 静态检查与格式化

- `npx prettier --write src/Services/Query/QueryExecutor.ts src/Lib/Query/InputNormalize.ts src/Types/Query.ts`：通过
- `yarn typecheck`（后端 `tsc --noEmit` + `db-sql.mjs --check` + 前端 `tsc -b`）：通过
- `yarn lint`（`eslint src/ frontend/src/`）：通过（0 错误，0 警告）
- `yarn format:check`：仅报主分支既有基线 `src/Providers/CLAUDE.md`，未新增任何格式问题

### QS1-01 隔离环境修复前后对照实测

- 复现脚本：`/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b5-search-perf/repro-qs101.ts`
- 环境：独立 `CITEMINE_DATA_DIR`（含 1 篇模拟论文的 SQLite 与 LanceDB）+ 本地模拟 HTTP 服务（`planQuery` 延迟 100 ms，每次嵌入延迟 450 ms，`listOnly = true`）。

| 指标 | 修复前 | 修复后 |
|---|---:|---:|
| `plan` 起止（ms） | 24.9 .. 124.8 | 41.5 .. 142.6 |
| `early_ann` 嵌入起止（ms） | 25.1 .. 476.1 | 41.9 .. 493.6 |
| `expanded_ann` 嵌入起止（ms） | 546.6 .. 998.0 | 163.4 .. 614.3 |
| `expanded_ann` 相对 `plan` 结束延迟（ms） | 421.8 | 20.8 |
| 两次嵌入重叠时长（`early.end - expanded.start`） | -70.5 ms（串行） | +330.2 ms（并发重叠） |
| `executeQuery(listOnly)` 总耗时（ms） | 1,041.2 | 677.1（-35.0%） |

### EVQ-01 修复前后对照实测

- 复现脚本：`/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b5-search-perf/repro-evq01.ts`

| 场景 | 修复前 | 修复后 |
|---|---:|---:|
| 1,000 字符随机中文 / 英文 | 22.09 ms / 15.07 ms | 2.09 ms / 0.86 ms |
| 5,000 字符随机中文 / 英文 | 297.65 ms / 240.26 ms | 4.21 ms / 4.08 ms |
| 10,000 字符随机中文 / 英文 | 811.33 ms / 1,574.56 ms | 7.04 ms / 8.93 ms |
| 30,000 字符随机中文 / 英文 | 5,582.18 ms / 16,551.61 ms | 21.89 ms / 46.22 ms |
| 50,000 字符双字符重复（`"ab".repeat(25000)`） | 7.93 ms | 22.20 ms |
| 27,499 字符对抗前缀（500 组共享前缀） | 7,402.75 ms | 105.40 ms |
| Markdown 表格三行重复（`\| Yes \| No \| N/A \|`） | 错误折叠为 1 行 | 完整保留 3 行 |
| 60 连短横线分隔符 | 错误截断为 15 字符 | 完整保留 60 字符 |
| 40 连粘中文 / 空格分隔 / 换行分隔 / 2 次不折 / 嵌套重复 | 通过 | 全部通过 |
| `queryBodySchema.safeParse`（60,000 字符） | `success=true` | `success=false` |

---

## 6. 提交

- `43753e79`：`perf(query): overlap expanded ANN with early ANN and synchronous FTS (QS1-01)`
- `a2b59f9f`：`perf(query): replace O(n^2) repeated-paste regex with O(n) rolling-hash scan and bound query length (EVQ-01)`

---

## 7. 未处理与风险

- **范围外相关问题**：
  - `docs/reports/review-2026-12-12/32-architecture-duplication.md` 第 260 行曾指出 `Types/Query.ts` 与 `Types/FollowUp.ts` 反向导入了 `Lib/Query/InputNormalize.ts`（依赖方向议题），本批聚焦性能修复未移动文件位置，可留待架构分层批次统一处理。
  - `QS1-02`（长问题在 `early_fts` 无停用词过滤时的全词 OR 同步阻塞）不在本批范围内，未改动。
  - 现有回归脚本 `scripts/test-dr-report-architecture.ts` 运行中 `collapseRepeatedPaste` 断言通过，但存在 1 条与本批无关的既有失败（`researcher and evaluator gate ClinicalTrials/FDA/FAERS instructions on domainSources and evaluator avoids section planning`）。
- **正式库同步**：本批未修改数据库表结构，无需执行 `yarn db:push` 或任何数据迁移。
- **线上收益验证**：复核报告提示，线上真实首条证据延迟还受规划、远程嵌入和预览时机影响，合入主干后建议在真实文献库上做配对采样复测。
