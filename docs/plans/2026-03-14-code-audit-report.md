# 全仓库代码审计报告

**日期**: 2026-03-14
**审计方式**: 5 个并行 agent，逐文件阅读全部 ~55 个源文件（~6,340 行）
**发现**: 去重后 ~55 个问题（2 Critical, 11 High, ~22 Medium, ~20 Low）

---

## CRITICAL（2 个）

### C1. 文件上传路径遍历漏洞
- **文件**: `src/Routes/Papers.ts:36`
- **分类**: 安全
- `file.name` 未过滤直接拼入保存路径，攻击者可构造 `../../.env` 写入任意位置
- **修复**: `path.basename(file.name)` 或生成 UUID 文件名

### C2. Server 绑定 0.0.0.0 暴露到网络
- **文件**: `src/Entry.ts:10-13`
- **分类**: 安全 / 原则违反
- `serve()` 未指定 `hostname`，默认 `0.0.0.0`，CLAUDE.md 要求 `127.0.0.1`
- **修复**: 添加 `hostname: "127.0.0.1"`

---

## HIGH（11 个）

### H1. 系统性 `as` 断言替代 Zod 验证（12+ 处）
- **文件**: LLM.ts, CrossRef.ts, OpenAlex.ts, PubMed.ts, SemanticScholar.ts, SemanticScholarBrowser.ts, Core.ts, Mineru.ts, PaddleOCR.ts, Unpaywall.ts, EasyScholar.ts, OpenAlexSource.ts
- **分类**: 原则违反
- 所有外部 API `response.json()` 用 `as TypeName` 强转，API 异常时后续属性访问抛不可理解的 TypeError
- **修复**: 逐步为每个 API response 定义 Zod schema，`schema.parse()` 替换 `as`

### H2. Anthropic 流式调用丢失 baseUrl
- **文件**: `src/Providers/LLM.ts:134`
- **分类**: Bug
- `new Anthropic({ apiKey })` 没传 `baseURL`，代理 URL 被静默忽略，OpenAI/Gemini 都正确传了
- **修复**: `new Anthropic({ apiKey: config.apiKey, baseURL: config.baseUrl })`

### H3. Windows 路径处理错误
- **文件**: `src/Providers/OCR/Mineru.ts:82`, `src/Providers/OCR/PaddleOCR.ts:214-218`
- **分类**: Bug
- `pdfPath.split("/").pop()` 在 Windows 上不分割 `\` 路径
- **修复**: `import { basename } from "node:path"`

### H4. POST /api/queries 用 `as` 而非 zValidator
- **文件**: `src/Routes/Queries.ts:17-23`
- **分类**: 原则违反
- 裸 `as` 断言 + `searchMode` 无效值静默默认 `"local"`
- **修复**: 定义 Zod schema + `zValidator("json", schema)`，无效值返回 400

### H5. CORS 完全开放
- **文件**: `src/App.ts:10`
- **分类**: 安全
- `cors()` 无 origin 限制，恶意网站可调用本地 API
- **修复**: `cors({ origin: /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/ })`

### H6. Switch 缺少穷举检查（4 处）
- **文件**: SearchDispatch.ts:79, PdfSourceDispatch.ts:55, DownloadDispatch.ts:38, OCR.ts:76
- **分类**: Bug（潜在）
- 新增 provider 到 Zod schema 后忘记更新 switch → 隐式返回 `undefined`
- **修复**: `default: { const _: never = config; throw new Error(...); }`

### H7. LanceDB table 创建竞态条件
- **文件**: `src/Services/Ingestion/Ingestion.ts:229-244`
- **分类**: 并发 Bug
- check-then-create 非原子，本地上传与 online search 并发时两个调用都 createTable
- **修复**: try-open-catch-create 模式或 module-level table promise 缓存

### H8. `computeFileHash` 整文件读入内存
- **文件**: `src/Services/Ingestion/Ingestion.ts:288-293`
- **分类**: 性能
- `readFile(path)` 对 50-100MB PDF 造成巨大内存压力
- **修复**: `createReadStream(path)` + `pipeline` streaming hash

### H9. 全部搜索 provider 失败时静默返回空数组
- **文件**: `src/Services/Online/SearchDispatch.ts:42-51`
- **分类**: 原则违反
- `Promise.allSettled` 全 reject 后返回 `[]`，调用方误以为"没有相关论文"
- **修复**: 全 rejected 时抛出 `AggregateError`

### H10. SSE writeSSE Promise fire-and-forget
- **文件**: `src/Lib/SSE.ts:19`
- **分类**: Bug / 性能
- `void stream.writeSSE(...)` 丢弃 Promise，客户端断开后继续执行 LLM/reranker 浪费计算，rejected Promise 变 unhandled rejection
- **修复**: 队列化写入 + catch，或传递 AbortSignal 允许管线取消

### H11. RRF 按 objectId 去重丢失不同 view
- **文件**: `src/Lib/RRF.ts:12` + `src/Services/Query/CandidateFusion.ts`
- **分类**: Bug
- 同一 object 的不同 view（text/caption）共享 objectId 但 viewId 不同，FTS 命中 text、ANN 命中 caption 时被错误合并
- **修复**: 改用 `viewId` 作为去重 key

---

## MEDIUM（~22 个）

| # | 文件 | 分类 | 问题 |
|---|------|------|------|
| M1 | DB/Client.ts:34-38 | 并发 | LanceDB lazy init `??= await` 竞态，可能泄漏连接 |
| M2 | Lib/Browser.ts:6-13 | 并发 | Browser singleton 同样竞态，可能启动两个浏览器 |
| M3 | DB/Seed.ts:117 | Bug | SQL 字符串插值 `'${id}'` |
| M4 | Types/PaddleOCR.ts | 原则 | OCR 外部响应用纯 interface 无 Zod 验证 |
| M5 | LLM.ts:103-173 | Bug | 三个 streaming 函数无超时/取消 |
| M6 | LLM.ts:44 | Bug | Reranker fetch 无 AbortSignal 超时 |
| M7 | ArXivBrowser/GS/S2Browser | 设计 | 三个 browser provider 缺少 withRetry |
| M8 | CrossRef.ts:37, OpenAlex.ts:38 | 设计 | 占位符邮箱 dev@example.com |
| M9 | BrowserDownload.ts:35-37 | 原则 | 空 catch 块吞掉导航错误 |
| M10 | PaddleOCR.ts:219 | 设计 | 相对路径存储媒体文件 |
| M11 | EasyScholar.ts:59 | 原则 | `as EasyScholarRank` 双重断言 |
| M12 | Ingestion.ts:107-168 | 一致性 | 三表写入无 SQLite 事务 |
| M13 | Ingestion.ts:295-297 | Bug | `generateId()` 用 `Date.now()+Math.random()`，同毫秒可碰撞 |
| M14 | OCR.ts:25-42 | 性能 | `Promise.any` 不取消败者 OCR 请求 |
| M15 | JournalQuality.ts:72-81 | 数据 | 双 provider 失败时 `source: "openalex"` 误导 |
| M16 | JournalQuality.ts:41 | 性能 | 期刊质量串行查询，20 个 = 11 秒 |
| M17 | Routes/Papers.ts:8 | 设计 | UPLOAD_DIR 相对路径 |
| M18 | Routes/Media.ts:24 | Bug | Response 缺少 Content-Type header |
| M19 | Preflight.ts:12-48 | 设计 | 未检查 embedding/reranker 服务可达性 |
| M20 | Settings.ts:113-143 | DRY | applyPreset 与 PresetLoader 逻辑重复 |
| M21 | Settings.ts:49-55 | Bug | saveProviders spread 允许客户端覆盖 enabled |
| M22 | LocalRetrieval.ts:42 | 设计 | online re-retrieval 用 applyFilters 而非 applyFiltersWithRelaxation |
| M23 | SearchDispatch.ts | 原则 | 354 行超 300 行限制，多重职责 |
| M24 | SearchDispatch.ts:246-262 | 数据 | 无 DOI 论文不去重 |
| M25 | QueryExecutor.ts:95 | Bug | earlyFts 同步调用无 try/catch，无法降级到 ANN-only |
| M26 | QueryExecutor.ts:245-246 | Bug | mergeFilters boolean 合并覆盖用户意图 |

---

## LOW（~20 个）

- DB/Client.ts:7 — 相对 DATA_DIR
- DB/Seed.ts:125 — `import.meta.main` 是 Bun-only，死代码
- PresetLoader.ts:99 — double `as` cast
- PresetLoader.ts:122 — 空字符串 env fallback
- ProviderConfig.ts:50 — redactSecrets 漏 pdfSources
- Retrieval.ts:112 — 过时 Bun 兼容注释
- DB/Client.ts:26 — module-level DB 连接
- App.ts:10 — unrestricted CORS（与 H5 重复，此处标 Low 因已在 High 计算）
- SemanticScholarBrowser.ts:61 — parseInt 缺 radix
- ArXiv.ts:42-86 — XML 正则解析
- FetchDownload.ts:35-37 — headCheckPdfUrl 空 catch
- BrowserDownload.ts:20-29 — download 事件竞态
- Mineru.ts:123-157 — pollUntilDone 无重试
- LLM.ts:7 — 过时 Bun 注释
- QueryPlanner.ts:50 — `as Record<string, unknown>`
- CandidateFusion.ts:8 — rest 参数设计冗余
- Reranker.ts:29 — `!` 非空断言
- EvidenceBuilder.ts:146-151 — safeParseAuthors catch return null
- QueryExecutor.ts:25,225 — progressMap 60s 清理窗口
- PlannerPrompt.ts:14 — 未注入当前年份
- LocalRetrieval.ts:167-172 — inArray 无批量限制
- Queries.ts:59-61 — JSON.parse as 3 处
- Settings.ts:44-45 — z.unknown() 弱验证
- Settings.ts:177 — redactSecrets as cast
- Settings.ts:73 — preset apply 未使用 name
- Media.ts:23 — 无 ENOENT 处理
- Settings.ts:190-209 — deprecated updateSettings 仍导出

---

## 正面评价

- Types/Settings.ts — Zod-first 示范
- Concurrency.ts — 并发池实现正确
- Retry.ts — 指数退避 + jitter 标准
- RRF.ts — 融合算法正确（去重 key 问题除外）
- QueryExecutor planning || earlyRetrieval 异步重叠设计简洁有效
- SSE 错误传播链完整
- 降级链全部日志/SSE 可见
- **零 `any`、零 `@ts-ignore`** — 全仓库无一例
- Schema.ts 索引设计合理
- 跨存储一致性检查设计周到

---

## 修复优先级

| 优先级 | 问题 | 工作量 |
|--------|------|--------|
| P0 今天 | C1 路径遍历, C2 绑定地址, H2 Anthropic baseUrl, H3 Windows 路径 | 各 1-2 行 |
| P1 本周 | H4-H6 (zValidator/CORS/switch), H7 LanceDB 竞态, H10 SSE, H11 RRF viewId | 小~中 |
| P2 Phase 7 前 | H8 streaming hash, H9 空数组, H1 系统性 as→Zod（分批）, M1-M26 | 中~大 |
| P3 持续 | Low 级别问题 | 各不同 |

---

## 状态
- [x] 审计完成
- [x] P0 修复（C1 路径遍历, C2 绑定地址, H2 Anthropic baseUrl, H3 Windows 路径）
- [x] P1 修复（H4 zValidator, H5 CORS, H6 switch 穷举, H7 LanceDB 竞态, H10 SSE 队列, H11 RRF viewId）
- [x] P2 修复（H8 streaming hash, H9 全失败抛错, M1-M26 除 M23 全部修复）
- [ ] H1 系统性 as→Zod（12+ 外部 API — 待分批迁移）
- [ ] Low 级别问题（待持续改进）
