# 交付记录：b4-frontend-papers

分支 `fix/b4-papers-page`（worktree `.worktrees/b4-frontend-papers`），基于 main `129ecd7d`。

## 1. 处理的条目

### FE4-02（P1）论文详情页三条请求没有过期保护

- 根因：列表请求用 `listRequest.current` 丢弃过期响应，详情页的 `getPaper`、`readPaper`、`getPaperReferences / getSimilarPapers` 没有任何保护。`relations` 的键只有标签页名，没有 paperId，旧论文的晚到响应写入后，新论文打开同一标签页会因 `relations[tab] != null` 直接复用。
- 做法：详情状态与请求整体移入新 hook `usePaperDetail`。
  - 每条请求带 `AbortSignal`，由 effect 清理函数或下一次 `open` 中止；响应写入前再判断 `signal.aborted`。
  - 已取回的段落与关联论文列表连同所属 `paperId` 一起保存，读取时只取与当前论文一致的数据（报告建议的第二种做法，作为第二道保护）。
  - effect 依赖由整个 `selected` 改为 `selected?.paperId`，所以 `getPaper` 补全元数据不再触发第二次 `readPaper`（报告里提到的重复请求）。
  - API 客户端 `getPaper`、`readPaper`、`getPaperReferences`、`getSimilarPapers` 增加可选 `signal` 参数。
- 改动文件：`frontend/src/Lib/Api/Client.ts`、`frontend/src/Pages/PapersPage.tsx`（501 行减到约 420 行）、新增 `frontend/src/Pages/Papers/usePaperDetail.ts`、新增测试 `frontend/src/Pages/PapersPage.detail.test.tsx`。

### X1-01（复核 P2）`.PDF` 上传被拒

- 根因：`src/Routes/Papers.ts` 用 `entry.name.endsWith(".pdf")`，区分大小写。前端 `usePaperUpload` 已先 `toLowerCase()`，于是浏览器放行、守护进程拒绝。
- 做法：在 `src/Lib/Acquisition/StoredPdfUrl.ts`（已有 `isLocalPdfLocation`，同样判断 `.pdf` 后缀）加 `isPdfFileName`，路由、`isLocalPdfLocation`、前端上传 hook 共用这一个判断（前端经 `@backend/Lib` 引用，符合 CLAUDE.md）。
- 全局检索其他按扩展名判断上传或导入文件的位置：CLI 上传（`src/CLI/Papers.ts`）只负责转发，不判断后缀；Zotero 导入按 `contentType` 判断；浏览器连接器暂存文件名由代码生成；OCR 与删除清理处的 `.pdf` 去后缀已带 `/i`。未发现其他区分大小写的上传判断。
- 改动文件：`src/Lib/Acquisition/StoredPdfUrl.ts`、`src/Routes/Papers.ts`、`frontend/src/Pages/Papers/usePaperUpload.ts`。

## 2. 回溯结果

- `git log -S"listRequest"` 指向 `68a76677`（11-01）：该提交修复「切换到较小的库时渲染越界」，同时给列表加了请求序号。提交说明明确只处理列表翻页，没有涉及详情，所以本次是补齐，不是推翻既有决定。
- `docs/architecture-lessons.md` #22：缓存键必须包含全部区分维度。关联论文缓存键缺 paperId 正是这一条；本次让缓存值带 paperId，渲染时比对。
- 前端已有的过期保护写法有两种：`AbortController`（`useHistoryPages`、`useZoteroTask`、`ModelTest` 等）和 `stale` 标志（`usePaperMentions`）。选用前者，因为它同时取消网络请求；`apiFetch` 本来就会透传 `AbortError`，`isAbortLike` 已存在。
- 用户既有决定与禁止项：`docs/plans/abandoned.md` 与 `shelved.md` 中没有涉及论文详情请求的条目。claude-history 没有检索（本任务不需要）。

## 3. 调研证据

纯仓库内部问题，以读码和实测为证据。
- `frontend/src/Lib/Api/Client.ts` 的 `apiFetch`：fetch 被中止时抛出 `AbortError` 并原样重抛（高，源码）。
- 反向检索：确认没有其他调用方依赖 `getPaper` 等函数的旧签名（`SourceInspector`、`Dr/EvaluationDetails` 只传 paperId，新增的是末位可选参数）。

## 4. 实现决定

| 选择 | 备选 | 理由 |
|---|---|---|
| 抽 `usePaperDetail` hook | 在 `PapersPage` 内就地加请求序号 | `PapersPage.tsx` 已 501 行，规范上限 600，且详情状态（11 个 `useState`）自成一块；upload 已有同样拆法（`usePaperUpload`，`8981e447`）。 |
| `AbortController` + 数据带 paperId 两层 | 只用其一 | 取消请求省网络；数据带 paperId 兜住「响应已解析、尚未被取消」的窗口，并让组件在 paperId 变化的同一次渲染里就看不到旧数据（不用等 effect）。 |
| `open` 中止上一次 `getPaper` | 不中止 | 乱序时旧论文元数据会写回 `selected`。 |
| 关闭面板与切换库都调用 `close` | 保持原来只清 `selected` | 同时中止在途的 `getPaper`，避免关闭后元数据又把面板打开。 |
| 把 `getPaper` 的 `libraryId` 参数位置保留，`signal` 放第三位 | 改成选项对象 | 其他调用方不用改。 |

## 5. 验证

- FE4-02：`PapersPage.detail.test.tsx` 4 个用例，用可控的延迟 promise 构造 A 先请求、B 后打开、A 晚返回。
  - 修复前（把 `PapersPage.tsx` 暂时还原为 HEAD 版本）：3 个失败。`getPaper` 乱序，面板显示 `Paper a (full record)`；段落与关联论文两条也失败。第 4 个用例（同一论文内各标签页分别缓存、已加载的标签页不重复请求）在修复前后都通过，作为回归保护。
  - 修复后：4 个全部通过。
- X1-01：构建后在端口 3141 起独立守护进程（数据目录与安装目录均在临时目录，`DO_NOT_TRACK=1`），用 curl 上传复制改名的 `/usr/share/cups/ipptool/testfile.pdf`：
  - 仅 `upper.PDF`：200，任务启动。
  - 仅 `notpdf.txt`：400 `No PDF files uploaded`（仍然拒绝非 PDF）。
  - 同时上传 `lower.pdf`、`mixed.Pdf`、`upper.PDF`、`notpdf.txt`：200，日志 `fileCount: 3`，三个 PDF 都进入处理，`.txt` 被忽略。
  - 未等入库完成（会调用 OCR 与嵌入服务），验证到路由层接受并启动后台任务为止。守护进程已关闭，:3000 未受影响（验证前后均返回 200）。
- `yarn typecheck` 通过；`yarn lint` 通过；`yarn test:frontend` 83 个文件、362 个用例通过（含新增 4 个）；`yarn format:check` 只报基线里的 `src/Providers/CLAUDE.md`，没有新增文件。
- 注：`format:check` 只覆盖 `src/`。前端已有文件（`PapersPage.tsx`、`Client.ts` 等）本来就不符合 Prettier 格式，我没有对它们整体格式化，以免产生无关 diff；新增的两个前端文件已用 Prettier 格式化。

## 6. 提交

- `4a3e4072` fix(papers): the detail panel drops responses that belong to a paper no longer open
- `16684d64` fix(upload): a .PDF file name is accepted by the upload route

## 7. 未处理与风险

- `src/Providers/OCR/MinerU.ts:297` 用 `basename(pdfPath, ".pdf")` 取媒体目录名，区分大小写。上传的 `Paper.PDF` 暂存为 `<workId>-Paper.PDF`，MinerU 的媒体目录名会带 `.PDF`，而 `Ingestion.ts:490` 清理时用 `/\.pdf$/i` 去后缀，两者对不上，删除论文时该目录可能残留。仅影响选用 MinerU 的用户，且需要大写扩展名文件；不在本任务范围，建议另行改为 `/\.pdf$/i`（与同目录其他 OCR 提供方一致）。
- 浏览器上传框 `accept="application/pdf,.pdf"` 在部分系统上对 `.PDF` 已能选中，本次不需要改。
- `PapersPage.tsx` 仍有 `fetchPapers` 的序号写法与 `usePaperDetail` 的 `AbortController` 写法并存；前者按「同一时刻只有最后一次有效」，后者按「每个请求各自取消」，职责不同，没有强行统一。
- 不需要数据库同步或正式库操作。
