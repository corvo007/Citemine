# 前端修复 session handoff

> 日期：2026-06-04
> 状态：核心功能 bug + 响应式全部修复并验证；剩余 P2/P3 polish + 文件拆分待办
> 方法：2 轮 multi-agent 审计（审查 6 维度 → 修复 → 验证 5 agent 复审）+ 浏览器 E2E 实测

## 1. 背景

用户反馈"后端工作良好，前端全是问题，全部不工作，甚至都不是响应式"。实测后确认：核心代码结构良好（tsc + 35 vitest 通过），但有一批运行时 bug + 真实的响应式缺陷 + 一个让整个论文库不可见的 react-virtuoso bug。

## 2. 已修复并验证（本 session）

### 响应式（用户首要诉求，已浏览器实测）
- **RUX-1 Shell 侧栏**：`Layout.tsx` 固定 240px 侧栏在 <1024px(lg) 改为 off-canvas 抽屉（hamburger + backdrop + 路由切换自动关闭），≥lg 保持常驻。根因：用户高 DPI 屏（~200% 缩放）使有效 CSS 宽度 <1024，触发堆叠布局 + 三列拥挤。
- **RUX-2 抽屉**：`w-full min-w-0 sm:w-[80%] lg:w-[50%]`（原 `min-w-[480px]` 在窄屏溢出）
- **RUX-3 论文详情面板**：`w-full sm:w-[420px] lg:relative`（原 xl 才 in-flow）
- **RUX-4 DR 状态条**：`flex-wrap`（原不换行，Cancel 按钮窄屏溢出）
- **RUX-5 快搜栅格**：加 `md:` 两栏 tier（原仅 lg）
- 注：用户截图的"右半空白"是 codex 实时编辑期间 vite HMR 的过渡态，冷重启后不复现（已 `vite --host 127.0.0.1` 冷启动）

### 论文库（P0 — 整个列表不可见）
- **react-virtuoso 渲染 0 行**：`PapersPage.tsx` Virtuoso 以空 `data={[]}` 挂载再更新数据时（react-virtuoso 4.18.7 + React 19.2.5）永不渲染 item。改为 `papers.length > 0` 才挂载 Virtuoso，加载时显示 `ListLoading`。实测 51 篇正常渲染。
- **papers-pdf-button-404**：PDF 按钮按 `fulltextSource === "pdf_ocr"` 显示（原按 `fullTextAvailable`，html_api 论文点击 404）
- EmptyPapers 闪烁：`loading` 初值改 true

### Deep Research（`DrStore.ts` 重写 + `DrPage.tsx`）
- **DR-1（P0）live timeline 自毁**：buffered chunk（dr_agent_text/thinking/answer_delta）live 广播无 seq，原 reducer 用 lastSeq 兜底导致每个 chunk 覆盖最近的持久化事件。改为仅 `hasSeq` 事件进 timeline。
- **DR-2 报告重复**：`answer` 事件改为权威 REPLACE，`answer_delta` append/replay
- **DR-3 错误/取消显示绿色"完成"**：加 `dr_critical_error` handler（error+done）+ `status{step:cancelled}` handler（cancelled+done）+ `markCancelled`；DrPage 仅 `done && !error && !cancelled` 显示绿色。**含验证 agent 抓到的 P1 回归**：reconnect 到已取消 DR 的 `status{step:cancelled}` 事件原 drStore 无 status case → 显示绿色，已修 + 加回归测试。
- **DR-5 reconnect 残留 checkpoint**：记录 `pendingInteractionSeq`，更高 seq 事件到达时清除过期 amber 卡
- **DR-6 checkpoint free-text**：加 textarea，`respond(label, freeText)`
- **DR-9 stats 兜底**：从 `dr_agent_done` 累加 `aggregateStats`，DrPage 在无 `dr_progress phase:stats` 时回退
- **DR-12 options 结构化**：`{label, description}` 对象，按 index 做 key（原扁平为字符串，丢 description + 重复 label key 冲突）

### 快搜 + 重连（`SearchPage.tsx` / `QueryStore.ts` / backend）
- **qs-1（P0）reconnect 答案坍缩**：`TaskRegistry.attachObserver` 加 `replayBuffer` 参数；reconnect 路由（`Queries.ts`）传 `false`，避免 ring buffer 把每个 live answer_delta 当 replay:true REPLACE 重放导致答案只剩最后一个碎片。DB replay 已覆盖持久化状态。
- **SHR-01 reconnect 丢 searchMode**：reconnect effect 用 `api.getQuery` 取真实 searchMode 还原 Stepper（原默认 hybrid）。**已浏览器实测**：local 查询正确显示 5 步 stepper。
- **qs-5 cancel 抢跑**：queryId 未知时点 Cancel，用 `pendingCancelRef` 延迟到首个 status 事件带来 queryId 再取消后台任务
- **openWhenHidden**：4 个 fetchEventSource 全加，避免切 tab 时 abort + 重发请求（重复上传/查询）
- **DR-3 backend reconnect 终态**：`getQueryStatus` 增 errorMessage；reconnect 对 error/cancelled 查询 emit error / status:cancelled 而非裸 done

### 设置（`SettingsPage.tsx` / `SettingsStore.ts`）
- **SET-01（P1）"发现"孤立角色绑定**：discover 改为按 model 字符串只追加新模型，保留已有 id（原整体替换 models[] 全 id:'' → 保存后 mint 新 id → 所有 LLM 角色 "Unknown model"）
- **SET-02 discover 错误处理**：走 runAction + apiHost 空时禁用
- **SET-03 空行 422**：saveProviders 前端校验空 model/apiHost（原一个空行 422 整批，丢全部编辑）。验证 agent 指出 apiHost 校验对所有 provider 生效（已去掉 enabled 例外）
- **SET-04 isSettingsConfigured**：要求 baseUrl + model（不要 apiKey，本地 vLLM 可空）

### 文件拆分（符合 <600 行规范，已完成）
3 个超限页面已机械拆分（行为字节级一致，浏览器逐一验证渲染不变，tsc + 38 测试通过）：
- `SettingsPage.tsx` 1581 → **395** + `settings/`（fields 308 / factories 105 / sections-models 305 / sections-sources 324 / sections-misc 196）
- `PapersPage.tsx` 991 → **394** + `papers/`（detail 185 / list 158 / shared 62 / demo 214）
- `SearchPage.tsx` 649 → **338** + `search/`（components 179 / render 45 / demo 94）
全部 frontend 源文件现 <600 行；无 `any`/`as any`/`@ts-ignore`；仅 `types/api.ts`（现 `Lib/Api/Types.ts`）单向 re-export 后端类型。

### Markdown 渲染（用户反馈"答案没渲染"）
答案/DR 报告原用 crude `renderAnswer`（只处理 `## ` + 段落，`#`/`###`/`**`/列表/表格全显示原始 markdown）。引入 **react-markdown + remark-gfm + @tailwindcss/typography**（`@plugin` in index.css），新建 `Components/Markdown.tsx`：react-markdown 渲染结构（标题/粗体/列表/GFM 表格），自定义 `injectCitations` 递归把文本里的 `[ctx-…]/[meta-…]` 标记替换成可点击证据 chip（hover 高亮 + 点击开抽屉），保留原引用交互。SearchPage 答案 + DrPage 报告都改用 `<Markdown>`。删除死代码 `search/render.tsx`。实测：1 h1 / 3 h2 / 12 h3 / 41 bold / 12 lists / 1 table / **72 引用 chip**，零原始 `##`/`**`。

## 3. 测试 / 验证状态

- frontend `tsc -b` ✅ / `vitest` 38 passed ✅（新增 DR-1/DR-9/cancelled-DR 回归测试）
- backend `tsc --noEmit` ✅
- 浏览器实测：响应式（860/940/1440/1920px）、论文库 51 行、SHR-01 stepper、DR/Settings 渲染、0 console error（冷加载）
- **Live E2E 实测（已完成）**：SiliconFlow embedding/reranker 账户余额不足/超时（`code 30001`）使 ANN 挂起，但**本地快搜降级 FTS-only 仍完整出结果**——前端发起 live 快搜（"CRISPR base editing delivery in vivo"）→ 59 evidence + 完整答案；reconnect 到已完成查询 → 49 evidence + 12K markdown 答案 + 72 引用 chip 全部还原（qs-1 修复生效，答案不坍缩）；前端发起 DR → timeline 实时流入 26+ 带 seq 事件（coordinator add_to_library / manage_todo / batch_execute），状态条 4:29/$0.19/6 agents/416K in（DR-9 stats 生效），Cancel → "已取消"非绿色"完成"（DR-3 修复生效），后端 status=cancelled。**仅 ANN+rerank 因 embedding 宕机不可用**——需充值 SiliconFlow 或换 embedding/reranker provider 才能跑 ANN 语义检索（FTS 检索 + LLM 答案不受影响）。

### papers-chunks pager 后端根因修复（已完成）
`readPaperChunks`（`PaperRepository.ts`）原按 `evidenceObjects.pageNum` 过滤 + topK 上限，但两个调用者（`/api/papers/read` 路由 + DR `read_paper` 工具）都把结果当 0-based ordinal 用 → pageNum>endChunk 起始的论文首屏空白。**后端根因修复**（用户授权"大胆改后端"）：改为取该论文全部 chunk 按 `(workId, pageNum, id)` 稳定排序，赋 **dense per-paper ordinal**，按 ordinal 切片 [startChunk, endChunk]，封顶 topK。`FullTextReadRow` 加 `chunkIndex` 字段；路由 + DR 工具改用 `r.chunkIndex`。FE 无需改（本就按 0-based 翻页，现匹配）。MCP `read_paper` 同样受益（agent "读 chunk 0-5" 现返回前 6 个阅读序，不再因 pageNum 错位返回空）。实测：`[0,4]`→ordinal 0-4 有内容，`[5,9]`→5-9 连续；FE 点击论文 Chunks tab 正常加载。

### Markdown 答案渲染（用户反馈，已完成）
react-markdown + remark-gfm + @tailwindcss/typography；`Components/Markdown.tsx` 渲染标题/列表/GFM 表格 + `injectCitations` 保留可点击引用 chip。SearchPage 答案 + DrPage 报告改用。实测：标题/粗体/列表/表格全渲染，72 引用 chip，零原始 markdown。

### qs-4 evidence media（已完成，commit 082eecc）
`EvidenceInspector` 替代 `<pre>` 文本：metadata chips + sourceText 走 Markdown（表格 chunk 渲染成真表格）+ image media（`<img>`）+ table media。EvidenceCard 加 Table/Figure 类型徽章。`normalizeInlineTable` 把单行内联 markdown 表格拆成多行供 remark-gfm 解析。DrawerState.content 改 ReactNode。实测：表格 chunk 在 inspector 渲染成 4 行真表格。

### i18n 全量（已完成，commit 50af63d）
~120 keys/locale（common/search/dr/papers/settings/onboarding namespace）；所有页面（含 settings 全部 section + onboarding）走 react-i18next；语言选择持久化到 localStorage（`citemine.lang`），刷新后保留。实测：zh⇄en 切换全 UI 翻译（nav/search/settings/papers），刷新持久化。

### papers-upload reconnect（已完成，commit 01d8555）
上传 taskId 持久化到 localStorage，PapersPage mount 时 reconnect 到仍在运行的上传任务恢复进度（后端早有 `/tasks/:id/stream` + 死代码 `reconnectPaperUpload`）；done/error 或任务已清理时清除。

## 4. 待办（仅剩 P3 小项）

### P3（已完成，commit 4b207b7）
- ✅ SET-03 URL 合法性校验：`saveProviders` 要求 apiHost 是可解析的 http(s) URL（`isValidUrl`），匹配后端 `z.string().url()`，"localhost:8000"/"api.foo.com" 不再 422
- ✅ 新增/discover model 赋稳定 client id（`newModelId`）：后端 `ensureIds` 保留非空 id，新模型可立刻绑角色，不再需保存往返
- ✅ DR live-vs-replay timeline 一致：按 type 排除 dr_agent_text/thinking/answer_delta/answer，live 与 reconnect 同样只显示结构化事件
- ✅ recent-query 时间解析：normalize 成合规 ISO（space→T + 尾 Z）

### P3（仅剩，故意延后）
- **SET-05 s2Recommendations 无 UI 开关**：niche 在线检索增强（S2 论文推荐，默认 off），需同时改后端 `searchBodySchema` + saveSearch + 前端 buildSearchBody + checkbox。价值极低，延后。
- Virtuoso 修复无专门回归测试（jsdom 难测 Virtuoso 布局）—— 已靠浏览器实测验证

## 5. 环境备注

- 后端 `tsx --watch src/DevServer.ts` 自动 reload，改动即时生效
- 前端已冷重启：`vite --host 127.0.0.1`（bind IPv4 匹配用户 URL）
- **后台有 `test-dr-e2e.ts` 在跑**：不断创建/切换 library，导致 active library 频繁变化（sidebar "暂无查询" 是因为切到了空的新 DR library）。非 bug。
- 共享 types：`frontend/src/Lib/Api/Types.ts` 单向 re-export 后端 `src/Types/Api`（符合 2026-03-18 讨论决定，未提取 shared/）
