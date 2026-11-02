# Zotero 集成复查与后续

**日期**: 2026-10-23
**状态**: 第一轮修复已完成（2026-10-23 晚，分支 `worktree-zotero-integration-notes`）；前端入口 10-31 已实现，真实 Zotero 验收（10-31，见末节）完成：状态 / 导入 / 同步 / 写入均过，修 8 处，测试数据已清理；11-01 第三轮验收的 Zotero 缺陷已修并离线检查（末节），用户 11-02 确认已在真实 Zotero 上测过；#6 待与摘要入库方案 B 一起决定
**前置**: `docs/plans/2026-03-14-zotero-integration.md`（2026-03-16 实现，之后只有重构）

## 为什么复查

用户把 Zotero 从 Windows（7.0.21）迁到 Mac（10.0.6），顺带问 CiteMine 的 Zotero 集成是否可用、是否做完。复查结论：后端完整（status / collections / import / sync / export，CLI + `POST /api/zotero` 后台任务），但从未实际使用（库内带 `zotero_item_key` 的论文为 0），没有前端入口，没有 MCP 工具。

## 实测（Zotero 10.0.6，本地 API）

| 动作 | 结果 | 说明 |
|------|------|------|
| `status` / `collections` | 正常 | 31 个集合 |
| `import` 「领域核心」1 篇 | 成功 | PDF 走 `/items/{key}/file` 302 → `file://` 本地读取，元数据直接来自 Zotero |
| `import` 「处方优化」1 篇 | 失败 | 取了第一个 PDF 子附件，是 pdf2zh 生成的 `.zh-CN.mono.pdf`，文字层 30% 字形不可映射；原版在第二个附件 |
| `import` 「吲哚掩味」1 篇 | 0 篇 | 条目类型 patent，不在 `ACADEMIC_ITEM_TYPES` |
| `export` 2 篇（Debug Bridge 3.0.1） | 失败但有副作用 | 见下 |

测试残留：CiteMine 库 `zotero-test`（lib-209d00e8f9f5，1 篇）；Zotero 集合「CiteMine export test」（9XVU8AX4）内 2 条目（M4AD2SAB / 69XDEL4H，链接到 `data/papers/*.pdf`）。这 2 条目在 CiteMine 侧没有 `zotero_item_key`。

## 发现的问题

1. **export 返回值双重编码**：`buildItemScript` 末尾 `return JSON.stringify({key})`，Debug Bridge 3.0.1 会再对返回值做一次 JSON 编码，`executeBBT` 解析得到字符串，`z.object({key})` 报 "expected object, received string"。Zotero 条目和链接附件已经创建，但 `zoteroItemKey` 没写回 → 每次重试都在 Zotero 里再造一份。修法：脚本直接 `return { key: item.key }`；并把"写回 key"放在解析成功后、"创建条目"之前不可分割——至少先按 DOI/标题查重。
2. **export 集合归属失效**：脚本 `col.addItem(item.id)` 在事务外调用，Zotero 7+ 抛 `Not in transaction`（在 `if (col)` 分支内被吞或 col 为空）。修法：`item.setCollections([col.id])` 后 `saveTx()`（已在 Zotero 10 上验证可用）。
3. **export 不接受 libraryId**：路由用 `getCurrentLibraryId()`，API 调用方无法指定库，和 import/sync 不一致。
4. **附件选择取第一个 PDF**：应优先原版，排除 pdf2zh 派生件（文件名含 `.zh-CN.` / `.mono.` / `.dual.`）和 `.no_watermark.`；多候选时取 `imported_url`/`imported_file` 中最早添加的。
5. **sync 游标缺实例标识**：本地 API 的版本是实例内 `clientVersion`，与云端无关；`libraries.zotero_sync_version` 只存版本不存 `Zotero-Server-ID`，换数据目录或重装后游标失效而不自知（这次迁移就是）。修法：同时存 server ID，不一致则从 0 重来。
6. **无 PDF 条目直接跳过**：用户 10-23 意见——这个和 `docs/plans/2026-10-22-post-july-review-followups.md` 里的"摘要入库方案 B"是同一个问题，应放在一起决定：如果 CiteMine 接受仅摘要的记录，Zotero 导入就应该把无 PDF 条目以元数据 + 摘要入库，而不是丢弃。
7. **取消信号未穿透**：路由拿到 signal 但 Service 函数不接收。
8. **Debug Bridge token 太弱**：迁移过来的 token 只有 3 个字符；是用户自设的隐藏偏好，文档里应提示用随机长串。

## 写入路径的版本矩阵

| 路径 | Zotero 版本 | 状态 |
|------|------------|------|
| Debug Bridge（BBT 仓库 `debug-bridge` release，3.0.1，2026-05-01） | 7 – 12 | 可用；旧 1.0 的更新地址指向已删除仓库，不会自动升级 |
| Zotero 本地写 API（`/api/local/authorize` + POST） | ≥ 10.0.0（2026-08-17） | 可用；官方接口，授权对话框一次 |
| Web API v3（云端） | 全部 | 不做：PDF 要上传 zotero.org，需 API key |

建议：export 以本地写 API 为主（启动时探测 `/api/` 版本与 `Zotero-Server-ID`），低于 10 回退 Debug Bridge。

## 与 zotero-mcp 的关系

用户 10-23 给 Claude Code / Codex 装了 `zotero-mcp-server`（本地模式 + 写授权）。它负责 agent 读写 Zotero 本身（元数据、笔记、标注）；CiteMine 这套的独有价值是把 Zotero 里已整理的 PDF 拉进段落级检索。两者不重叠，import 方向值得保留。

## 2026-10-23 修复（用户决定：暂时只用 Debug Bridge 插件方案，不接本地写 API）

先核对了 Zotero 7.0 / 8.0 / 9.0 / 10.0 四个 tag 的源码：导出脚本用到的 `Zotero.Search` 字段条件、`Item.setCollections` / `addToCollection` / `inCollection` / `loadDataType`、`saveTx`、`Attachments.linkFromFile({file, parentItemID})` 签名在四个版本完全一致；`Collection.addItems` 在四个版本都 `requireTransaction`。Debug Bridge 1.0 与 3.0.1 都对脚本返回值做一次 `JSON.stringify`，所以双重编码从第一天就存在，export 从未端到端跑通过。

已修（对应上节编号）：

- #1 脚本直接 `return { key, existed }`，`bbtExportResultSchema` 校验；key 逐条写回，不再攒到循环结束。
- #2 新建条目用 `item.setCollections([col.id])` 后 `saveTx()`；集合不存在时脚本抛错而不是静默跳过。
- #3 `import` / `export` / `sync` 都接受 `libraryId`，路由先 `getLibrary()` 校验（未知 ID → 404）。CLI `--library` 以前被 Zod 静默丢弃，现在生效；新增 `citemine zotero export --token|CITEMINE_BBT_TOKEN --ids a,b|--all [--collection] [--library]`。
- #4 `selectPrimaryPdf`：排除 pdf2zh 派生件（`.zh-CN.mono.pdf`、`.dual.pdf`、`-mono.pdf`、`.no_watermark.`），存储附件优先于链接附件。
- #5 `libraries.zotero_server_id` 新列；sync 前读 `Zotero-Server-ID`，与游标记录的不一致则从 0 重来（Zotero < 10 无该头，记 null）。
- #7 abort signal 贯穿 Provider（impit `signal`）→ Service（逐条 `throwIfAborted`）→ `runIngestionPipeline`。
- 导出新增查重：按 DOI（无 DOI 时按标题 `is`）在 Zotero 内查已有条目，命中则只记 key、归入集合，不再重复创建，结果计入 `matched`。
- 导出前检查 PDF 文件存在，不存在计 failed 而不是在 Zotero 里留下无附件的条目。
- 导入元数据多带 `abstract`（Zotero `abstractNote`）。

实测（Zotero 10.0.6 + Debug Bridge 3.0.1，worktree daemon 对真实数据）：导出 3 篇 → 1 新建 + 2 匹配已有、key 全部写回、集合归属正确、无重复；「处方优化」pdf2zh 条目导入成功，入库文件 sha256 与原版附件一致；同一集合 sync → updated 1，游标 `3607` + server ID 落库；未知库 → 404。未实测：任务取消路径（只有代码走查）。

### 审查轮（code-review，10 条 → 修 8 条）

- 导入循环单个附件读取失败（链接文件被移走等）只计 failed、继续批次，不再让整批抛错并留下已复制的孤儿 PDF。
- 导出不再假定 `fileLocation` 是本地 PDF：`html_api` 论文存的是来源 URL，`abstract_only` 没有文件。现在本地 PDF 存在才链接，否则建仅元数据条目并写 `url`（`landingPageUrl` 或来源 URL），结果新增 `metadataOnly` 计数。
- 无 DOI 时按标题查重改为「标题精确 + 年份一致」，无年份不自动关联，避免 "Editorial" 之类泛标题串到无关条目。（11-01 改为同年份内比较字母与数字、不计大小写，见末节。）
- DOI 查重改为 `contains` 后用 `Zotero.Utilities.cleanDOI` 比较，兼容 `https://doi.org/…` 形式。（原写「Zotero `is` 走 SQLite `LIKE`，大小写本就不敏感」，有误，11-01 按 Zotero 10.0.6 的 `search.js` 更正：`is` 编译为 `=?`，只有纯数字值才用 `LIKE`，对标题与 DOI 都是区分大小写的精确比较；`contains` 才用 `LIKE`。第三轮验收实测同样如此，标题查重因此改了，见末节。）
- 匹配到已有条目时检查其有无 PDF 附件，没有则补挂，覆盖「上次 `linkFromFile` 失败、条目已存在」的情况；脚本返回 `attached`。
- 集合 key 在 Service 层预检一次（`fetchZoteroCollections`），错误 key 直接 404，不再逐条进桥失败。
- 分页在空页时终止，防止 `Total-Results` 漂移导致死循环。
- 去掉 `fetchZoteroItemsSince` 里未使用的 serverId 管道；`Seed.ts` 迁移改为 `PRAGMA table_info` 判断列是否存在后再 `ALTER`，不再用空 `catch`。
- 未采纳：审查认为 DOI `is` 区分大小写——当时判为不成立，11-01 核对源码后确认其实成立（见上一条更正）；DOI 已改用 `contains` 后比较，不受影响。文档过期一条已在上一提交修掉。

第二轮实测（Zotero 10.0.6）：html_api 论文导出 → 仅元数据 + URL 条目、归入集合、无附件，已导出论文重复提交 → skipped；删掉 Zotero 侧 PDF 后重导出 → matched 1 且附件补回；错误集合 → 预检报错、Zotero 条目数不变；已导入集合重导入 → skipped 1；二次 sync → 无变化，游标与 server ID 稳定。

未做：#6（无 PDF 条目仅元数据入库，与摘要入库方案 B 一起定）、#8（token 强度只能提示用户）、本地写 API 路径（用户决定暂不做）、MCP / 前端入口。

## 下一步

1. #6 与摘要入库方案 B 一起决定。
2. 需要时再接本地写 API（Zotero ≥ 10）作为主路径，Debug Bridge 兜底。
3. MCP 加 `import_from_zotero`。
4. **前端入口（用户 2026-10-25 定为下一次做；10-31 已实现，待真实 Zotero 验收，见末节）**。后端已就绪：`POST /api/zotero` 的 `status | collections` 即时返回，`import | export | sync` 走后台任务 + SSE（`GET /api/zotero/tasks/:id/stream` 重连、`POST /api/zotero/tasks/:id/cancel` 取消）。前端要做：
   - 论文库页「从 Zotero 导入」：选 Zotero 库与集合 → 选入库目标库 → 后台进度（断开可重连、可取消）→ 结果汇总（新增 / 已存在 / 无 PDF 跳过）。
   - 导出到 Zotero：论文库选中的论文、快搜证据面板、DR 参考文献 → 选集合写入，已存在的按 DOI / 标题查重不重复建条目。
   - 同步：显示上次同步时间与游标，手动触发。
   - 设置页 Zotero 一节（或健康检查一项）：Zotero 是否在运行、Debug Bridge 插件是否可用，不可用时给安装说明。
   - 无 PDF 条目的处理随第 1 条（摘要入库方案 B）决定。
5. **与「导出 RIS / BibTeX」联动（用户 2026-10-26，后面再做；10-31 已随第 4 条实现）**：快搜证据面板和 DR 参考文献处的「导出参考文献 ▾ RIS / BibTeX」（`2026-10-26-answer-copy-and-export.md` §4.4）先以下载文件实现。以后可在同一菜单加「写入 Zotero」，复用上面第 4 条的导出到 Zotero（同一批引用过的论文、DOI / 标题查重），省掉下载再导入一步。


## 2026-10-27：连接设置已接入前端

「设置 → Zotero」已支持地址、Debug Bridge token、超时、附件目录双向映射及分别测试 API / Bridge。所有配置进入预设，保留凭据包含 token；CLI / API 导出复用已保存 token。隔离 HTTP 测试验证实际导出、映射与持久化；未改 Zotero 真实条目。详情见 `2026-10-27-docker-distribution-and-runtime-settings.md`。上面的论文库导入 / 导出 / 同步操作入口仍待做。

## 2026-10-31：前端入口（导入 / 同步 / 写入 / 连接状态）

分支 `worktree-agent-a38ea7bbe944c3aa9`：后端 `778fcb8`、前端 `8c5d0eb`。依「下一步」第 4、5 条实现，并按 `2026-10-27-remove-global-active-library.md`（10-31 已落地）不再有当前库：导入 / 同步显式选目标库，写入按论文 ID。

### 做了什么

- **论文库侧栏「Zotero」一节**（`frontend/src/Pages/Papers/ZoteroPanel.tsx`）：
  - 连接状态：本地 API 与 Debug Bridge 各一行（`status` action），不可用时给出处理办法（开启「允许此计算机上的其他应用程序与 Zotero 通信」、安装 Debug Bridge 并设 token），并链接到「设置 → Zotero」（`/settings?section=zotero`，设置页现按该参数打开分区）。侧栏较窄，办法折叠在「怎么解决」里，对话框中完整显示。
  - 「从 Zotero 导入」：选集合（含子集合树；「整个 Zotero 文库」是显式选项，不作默认，避免误把整个文库导进一个库）→ 选目标库（沿用 `defaultTargetLibrary` 与上传的记忆）→ 后台任务。
  - 「同步」：选库后显示其游标（上次同步时间与集合，或「尚未同步」），集合默认取该库上次同步的集合；换集合时提示会从头比对。
  - 任务进度：阶段行与逐篇行、停止按钮；结束后列出导入 / 已存在 / 无 PDF 跳过 / 失败（同步另有更新元数据），另注非论文条目数，可展开逐篇记录。任务 ID 存 localStorage，切页或刷新后按 ID 重连（与上传同法）；后端已忘掉的任务（404）静默丢弃。完成后刷新论文列表、统计与库列表（游标）。
- **写入 Zotero**（`frontend/src/Features/Zotero/ExportDialog.tsx`）：论文库「选择论文」后勾选（行变为复选框，「全选已加载」只选已加载的行），或快搜答案 / DR 报告的「导出参考文献 ▾ → 写入 Zotero…」（与 RIS / BibTeX 同一批被引论文）。对话框先查 Bridge，缺 token 或不可达时禁用开始并说明原因、给设置链接；选集合（可不放入集合）后写入，结果列新建 / 关联已有 / 仅元数据 / 已写入过 / 失败。关闭对话框不停止写入，重新打开可看到结果；看过一次后再开即为新表单。
- 共用部件：`Features/Zotero/`（任务 reducer，结果按 `Types/Zotero.ts` 的 schema 解析；状态 / 集合 / 任务 hooks；状态、集合下拉、任务报告组件）、基于 Radix 的 `Components/Dialog.tsx`、SSE 消费方 `zotero`（`zotero_result` 不再是无人消费的事件）、文案表 `Lib/I18n/Zotero.ts`（中英）。

### 为前端补的后端改动（`778fcb8`）

1. **结果分项计数**：import / sync 的 `skipped` 原把「已导入本库」「同一 PDF 已在 CiteMine」「无 PDF」混在一起，专利等非论文条目完全不计（10-23「吲哚掩味」导入 0 篇的原因用户看不到）。现为 `alreadyPresent` / `noPdf` / `otherTypes`；sync 的 `failed` 计入元数据更新失败（此前只在日志里，却同样会阻止游标前进）。无 PDF 条目仍跳过，行为不变（#6）。CLI 改读新字段并按 schema 解析。
2. **进度**：三种任务都发 `progress`（复用上传的 ProgressReporter；新增 `zotero_items` / `zotero_changes` / `zotero_no_pdf` / `zotero_exported` / `zotero_matched` / `zotero_export_failed` 六个 code，前端按 code 出中英文）。
3. **同步游标按集合记录**：游标原只按库存，而同步读的是某个集合，换集合同步时比游标旧的条目永远看不到（缓存 key 少一个维度，第一原则 #9）。用假本地 API 复现：同库先同步 COLA（游标 10）再同步 COLB，修前请求 `since=10`、漏掉版本 3 的条目。现 `libraries.zotero_collection_key` 与版本、server ID 一起记录，集合不同即从 0 重来；`libraries.zotero_synced_at` 记录游标写入时间（用户在第 4 条要求「显示上次同步时间」，版本号对用户没有意义）。两列在 `Seed.ts` 以 ADD COLUMN 迁移，`Schema.ts` 同步，库列表随之带出。此前记录的游标没有集合：之后第一次按集合同步会从 0 重来一次（正确但慢一次）。

### 有意未做

- 导入不写游标、不记录「关联集合」：导入与同步仍是两件事；某库第一次同步一个集合从 0 开始（等于一次导入加元数据更新）。
- 按库写入全部未写入论文（API 的 `libraryId` 模式，CLI `--all`）没有前端入口；论文库写入只按勾选的论文。
- 移动端（`md` 以下）侧栏隐藏，Zotero 操作与选择模式只在桌面宽度出现。

### 验证

- `yarn -s typecheck`、`yarn -s lint` 通过；`yarn -s test:frontend` 49 个文件 159 个测试通过（新增 15 个）：导入流程（集合 → 目标库 → 进度 → 停止 → 汇总）、重连与 404 丢弃、同步游标显示与换集合提示、状态与安装提示、导出菜单写入与缺 token、选择模式、reducer 与集合树、SSE 消费覆盖。
- 后端：scratchpad 脚本起进程内假 Zotero 本地 API，对隔离数据目录跑 `importFromZotero` / `syncFromZotero`：计数（无 PDF 1、其他类型 1）、进度事件、游标写入集合与时间、同集合二次请求 `since=10`、换集合 `since=0`；旧表结构（无新列、带旧游标）迁移后行与游标保留。
- 界面：静态构建 + Playwright，所有请求在浏览器内拦截应答（未起守护进程或 dev server），浅色 / 深色、中文 / 英文截图检查，无页面错误；据此把「选择」改为「选择论文」（与「选择 PDF」重名）、英文侧栏按钮改为「Import」（原文案换行）、侧栏提示折叠。
- 未做：真实 Zotero 运行（需用户许可，见下）。

### 真实 Zotero 验收要点

1. 状态：Zotero 运行 / 退出、本地 API 关闭、token 为空 / 错误时，侧栏与写入对话框的文案和设置链接是否正确。
2. 导入：选一个小集合（含无 PDF 条目、专利、pdf2zh 派生件）导入到测试库 → 进度行、各项计数、论文出现在目标库；中途停止 → 停止前的部分结果；运行中切到别的页面或刷新再回来 → 进度恢复。
3. 同步：该库首次同步此集合 → 游标、时间、集合名显示；再同步 → 无变化；在 Zotero 改一条元数据 → 更新 1；换集合 → 提示并从 0 比对。`zotero-test`（10-23 测试库，旧游标无集合）首次按集合同步从 0 属预期。
4. 写入：论文库勾选 2–3 篇（含无本地 PDF 的 html_api 论文）、快搜答案与 DR 报告的「导出参考文献 → 写入 Zotero…」→ 集合归属、新建 / 关联 / 仅元数据计数；重复写入 → 「已写入过」；关闭 Bridge 或清空 token → 开始按钮禁用并提示。
5. 清理：测试集合与条目、测试库。

### 真实 Zotero 验收（10-31，Zotero 10.0.6，用户同意后进行）

测试数据：Zotero 新建集合「CiteMine 验收 2026-10-31」（`I2D5UMYV`），放入 7 个已有条目：3 篇带 PDF 的论文、1 篇已在 CiteMine 的 pdf2zh 条目（`4RPBPJDJ`）、1 个专利、2 篇无 PDF（一篇只有子笔记，一篇只有网页快照）；CiteMine 测试库「Zotero 验收 2026-10-31」（`lib-bf9cdfb7458b`）。另把「评价方法」「掩味方法综述」「微球/微囊」「脂质包覆」导入测试库，测规模、刷新与停止；同步测试临时改过 `3B5JHIN2` 的标题，已改回并同步回来。页面由 Playwright 驱动（Chrome 扩展未连接）。

| 要点 | 结果 |
| --- | --- |
| 1 状态 | 已连接、未填 token、token 错误（「Debug Bridge 不可用」）、地址不可达（「未连接 Zotero」+ 办法 + 设置链接，开始按钮禁用）均符合。Zotero 未运行用错误端口模拟（同为连接被拒），没有真的退出 Zotero，也没有关闭本地 API（代码上非 2xx 即判不可用）。设置已恢复默认地址、空 token |
| 2 导入 | 测试集合：导入 3、已存在 1（pdf2zh 条目按原版 PDF 去重）、无 PDF 2、非论文 1，重导入全部已存在。「评价方法」19 篇：导入 15、已存在 3、无 PDF 1，独立附件 1 计入非论文。刷新后进度恢复，停止后报告停止前的结果（均为修复后） |
| 3 同步 | 首次同步此集合：更新 4、无 PDF 2，游标记下集合与时间；再同步「自上次同步没有变更」；Zotero 改标题 → 更新 1 且标题同步，改回 → 更新 1；换集合 → 提示并从头比对（更新 18）；中途停止 → 游标不变 |
| 4 写入 | 用户专为测试生成的 Debug Bridge token（生产另换）存入设置 → Zotero。论文库勾选 3 篇写入测试集合：新建 2（有本地 PDF 的挂上链接附件；html_api 的仅元数据 + DOI 链接）、已写入过 1；同一批再写一次全部「已写入过」。快搜答案（21 篇，另注 9 条试验 / 说明书记录不写入）与 DR 报告（69 篇）的「导出参考文献 → 写入 Zotero…」对话框计数与 Bridge 状态正确，未实际写入（被引论文多已在用户 Zotero，写入会改动其已有条目；写入走的是同一条路径）。token 错误时对话框说明原因、给设置链接、开始按钮禁用。未测：写入中途停止 |
| 5 清理 | Zotero：写入新建的 2 条移入回收站，7 个原有条目移出测试集合，测试集合（经 Debug Bridge）移入回收站，均可恢复；清空回收站由用户决定。CiteMine：两篇被写入论文的 Zotero key 清回空，测试库删除，只属于它的 36 篇论文在重启时清掉（另 1 篇也在 `zotero-test` 库，保留）；10-23 的 `zotero-test` 库未动 |

发现并修复（各自提交）：

1. 子笔记被算作非论文条目：`/collections/X/items` 也返回子条目，代码只排除了附件。改读 `/items/top`（7.0.0 / 8.0.0 / 9.0.0 / 10.0.0 四个 tag 的本地 API 都注册了 `/top`，`since` 通用）；独立附件现计入非论文，不再静默丢弃。`8e45e61`
2. 进度行与日志用 Zotero 原始标题（`<i>in vitro</i>`）：改为每条清理一次。`a950da5`
3. 任务日志只留最近 30 个事件、侧栏把每行截在结果之前：同一标题重复几行，导入超过七八篇时前面的论文从「逐篇记录」消失。改为每篇一行最新状态、结果在前。`bd885fc`
4. 运行中刷新页面：浏览器切断事件流时读取报 TypeError 而不是 abort，页面当成任务丢失、删掉记住的任务 ID，刷新后不再跟随。改为看到任务结束（done 或重连 404）才删。上传有同一缺陷（重连路径连离开页面的 abort 也删），一并修复并以真实上传验证。`d6235f4`、`6f3d1a2`
5. 停止：入库管线在论文全部结束后直接抛 `AbortError`，于是没有结果、向量队列不关闭、写了行但向量没写完的论文停在 pending（列表里有、检索不到，守护进程下次启动才删）、停止前入库的论文不写回 Zotero key、被停的论文显示「入库失败：Step "ingest" cancelled」。现在停止时写完已排队的向量、其余回滚，状态 `cancelled`、进度「已停止，未入库」，照常返回；导入报告停止前的结果，同步停止不推进游标（否则被停的条目以后永远同步不到），写入在条目之间停止并报告已写入的。`d3cf48a`（见 `docs/code-wiki.md` §5.2）
6. 管线与在线快搜的向量阶段行没有 code，页面显示英文「Embedding: N vectors…」。`1f4cc07`
7. PDF 无正文、只保留摘要的论文不写回 Zotero key、不计入任何一项（汇总对不上，每次导入都重做）：写回并计入导入。`e1b6cae`
8. 还在读取 Zotero 条目（入库之前）时停止的导入没有计数，已复制的 PDF 留在 `data/papers/zotero/`。导入步骤移到 `Services/Zotero/Import.ts`（`Zotero.ts` 已到 600 行），停止时跳出读取、删掉已复制的 PDF、报告已计的数；入库开始后才停止的，未轮到入库的复制件也删掉。同步的元数据更新循环停止时同样报告已完成的部分。实测：82 条集合开始 0.4 s 后停止，0.5 s 结束，报告已存在 26、无 PDF 2，已复制的 28 份 PDF 全部删除。

整理（10-31，用户要求命名一致、分类合理）：后端 `Services/Zotero.ts` 与 `Services/Zotero/Import.ts` 并为 `Services/Zotero/` 目录，按用户动作分 `Connection` / `Import` / `Sync` / `Export`，`index.ts` 只导出入口（同 `Services/Library/`）；`Types/Zotero.ts` 里的纯函数移到 `Lib/ZoteroItems.ts`、`Lib/ZoteroItemScript.ts`，`Types` 只留 schema。前端 `Features/Zotero/` 的 `parts.tsx` / `hooks.ts` 拆为一个组件或 hook 一个文件、文件名即导出名（同 `features/` 其他目录与 `Lib/Sse/useRunStream.ts`）。均不改行为。

仍未处理：

- 上传的两篇中文 PDF 入库后标题为空（上传路径的元数据提取，与 Zotero 无关）。
- 清理时发现：启动时的孤儿论文清理只删行、不删 PDF 与图片。逻辑已修（10-31，`7d62551`，现 `Services/Ingestion/WorkMaintenance.ts`：删论文时按内容哈希一并删 PDF 与 `media/<hash>`；卡住的 pending 论文同样处理）。修之前留下的按内容哈希统计有 976 个无引用 PDF，共 2.9 GB（先前按存储路径比对得到的 1091 个 / 3.2 GB 偏大：118 篇论文存的是绝对路径），10-31 按用户决定移入废纸篓 `~/.Trash/citemine-cleanup-20261031/`（连同当天的 4 份数据库备份，共 6.0 GB；清空废纸篓由用户进行）。另：有 18 篇论文记录的 PDF 不在磁盘上（清理前就缺，多半是迁移时丢失），打开其 PDF 会 404，未处理。
- 中转残留与图片目录（10-31）：PDF 入库前先放在中转目录（`data/papers/online`、`local`、`zotero`、`data/browser-downloads`），入库第一步移进存储。留下的 692 + 138 份（3–5 月为主，10 月仍有 3 份）来自几条漏清理的出口：在线获取在快搜配额已满、下载写完后停止、哈希前入库失败或停止时都不删下载（流式路径没有清理）；批量入库对开始前就停止或跳过的项不删（只有 Zotero 自己删）；连接器导入在入库前就把 PDF 移进存储。进了存储后，OCR 失败、零区块、OCR 中停止或按 DOI 复用了另一篇时，这份 PDF 没有论文持有、也从不删除——先前 976 个无引用 PDF 的来源之一。已修（`a9bbce2`）：中转目录统一在 `ContentStore.STAGING_DIRS`；获取管线在 `onAcquired` 结束或下载抛错后删掉仍在中转的下载；批量入库结束时删掉未入库的中转 PDF；连接器导入交给入库去移动；`ingestPaperCore` 删掉没有论文保留的存储 PDF 与图片；启动时清空中转目录（与清 pending 论文一样，假定一个数据目录只有一个服务进程）。顺带修了两处：在线论文的 `pdf_url` 原来存中转目录的绝对路径（251 篇，都有 `landing_page_url`，读取方不受影响，按不回填保留），改为来源自己的 PDF 链接（`fdb867e`）；`Seed.ts` 的直接运行入口在打包后的 `dist/citemine.js` 里恒为真，每次启动数据库初始化跑两遍、启动清理的日志丢失、跨存储检查并发两次，已删（`9b31abf`）。验证：启动时清空预放的中转文件并记日志；坏 PDF 上传后中转与存储都不留；重复 PDF 不误删；两次在线快搜到临时库（共 10 篇入库，其中 3 篇下载 PDF）后中转目录为空，新论文的 `pdf_url` 为来源链接；删库重启后论文、库标签、运行、PDF、图片目录数回到基线。清理（10-31 用户同意）：中转残留 692 + 138 份（2.1 GB）、对应论文已删的 656 个 `media/<hash>` 目录（1.8 GB）与 145 个旧命名图片目录（276 MB：按文件路径 md5 命名的 68 个、3 月 `online-…` 旧名与测试残留；数据库不存图片路径，提取只写不读）移入同一废纸篓目录，共 4.2 GB；`media/` 剩属于现有论文的 64 个。OCR 缓存（`data/ocr-cache`，481 MB，约一半条目对应的论文已删）是按内容哈希的缓存，保留。
- 路径存储（10-31 用户决定，已改，`952884d`）：`file_location` 原有两种写法：10-27（`281d78e`）前存相对仓库的 `data/papers/<hash>.pdf`（560 篇），之后存绝对路径（118 篇，部分来自更早的 `CITEMINE_DATA_DIR` 开发模式）；前者依赖进程当前目录，后者在数据目录搬家后失效。现统一存相对数据目录、`/` 分隔的 `papers/<hash>.pdf`（`ContentStore.toStoredLocation` / `fromStoredLocation`），存量 678 条在启动时改写（正式库已改，PDF 可正常打开）。
- 入库进行时重连事件流约 2–4 s 才收到响应，未查原因。

## 2026-11-01：验收缺陷修复（`docs/reports/2026-11-01-feature-acceptance.md` #1 #9 #10 #20 #32）

分支 `worktree-agent-a21125a42b37e0bbc`。按用户要求本轮只做代码与离线检查（typecheck、lint、前端测试、连接器脚本、针对性的离线脚本），真实 Zotero 与界面回归留给合并后的一次快速验收。

- **写入停止（#1）**：停止信号原样传给了写入请求，但 Zotero 收到脚本后会执行到底，断开请求只丢掉了结果：条目建了、CiteMine 不计数也不记 key，没有 DOI 也没有年份的论文重跑时再建一份。现在写入请求不带信号，停止在条目之间生效：正在写的那条写完、记下 key 再停（最长等一条的超时）。另一条丢 key 的路径：条目已保存、链接 PDF 时抛错，脚本现在把刚建的条目移入 Zotero 回收站再报错，不留没有 key 的条目（`Lib/ZoteroItemScript.ts`，已用假 Zotero 对象核对脚本语法与回滚分支，未在真实 Zotero 上跑）。仍会丢 key 的只剩请求超时（默认 30 s）或进程中途退出；若要彻底杜绝，可在条目 Extra 写 CiteMine 标识按它查重，属于改用户可见数据，未做，待用户决定。
- **刚开始就停止（#9）**：`pingBBT` 用 `catch { return false }` 吞掉了停止，于是报「Debug Bridge 不可达」。现在返回带原因的 `Result`，停止照常抛出；读响应体时停止，impit 抛的是普通 `Error("impit: Request was aborted…")`，`Lib/HttpClient.ts` 改为在读取响应体时把它换回停止信号的 `AbortError`（所有 `name === "AbortError"` 判断随之生效，含 `TaskRegistry`）。
- **极早停止也发 `zotero_result`（#32）**：导入读条目、同步读变更、写入检查 Bridge 与集合时停止，现在返回全 0 的结果（写入的 `total` 是待写篇数），不再没有结果就结束；停止的同步不再显示「自上次同步没有变更」。
- **无标题论文的逐篇记录（#32）**：前端按有无 `paperTitle` 区分逐篇事件与阶段事件，无标题论文的事件被当成阶段行。现在按 `level === "paper"` 与 `workId` 区分，无标题显示「（无标题）」。
- **同步对话框换库（#32）**：用户选过的集合换库时保留（与该库上次同步的集合不同时照旧提示从头比对）；没选过时显示所选库自己的集合，从未同步的库为未选择，与打开对话框时一致。
- **入库失败原因（#10，#20）**：嵌入失败回滚的论文原来只改成 failed、不带原因，连接器只能显示「Paper was not saved to the library」，上传和 Zotero 导入的逐篇记录还停在「入库完成」。现在结果带 `Embedding failed: <原因>`，并补发该论文的 `ingest_failed` 进度行；向量写入器的失败改为 `Result`，不再出现未处理的拒绝（见 `docs/code-wiki.md` §5.2）。

合并后快速验收（照报告 §4.3）：写入开始即停、中途停、接近结尾停（API 与界面），停止报告的新建数与 Zotero 测试集合里的条目数一致、每篇都有 key；停止后重跑（含无 DOI 无年份的论文）不重复；读响应时停止不再出错误事件；导入 / 同步开始即停给出全 0 结果；把嵌入指向会失败的端点后上传一篇，上传与 Zotero 导入的逐篇行显示「入库失败：Embedding failed: …」，日志没有 `Unhandled rejection`；同步对话框先选集合再换到有游标的库，所选集合保留并提示。

## 2026-11-01：第三轮验收缺陷修复（Zotero）

第三轮验收（11-01）发现的 Zotero 缺陷，按用户要求只改代码、做离线检查，不碰真实 Zotero；每条一个提交。

- **写入的作者整名进了 lastName（N1）**：`works.authors` 绝大多数存「名 姓」（2345 篇有作者的论文中 2337 篇不带逗号），写入脚本自带的解析只认「姓, 名」，于是 Zotero 收到 `{lastName: "Tim Heise", firstName: ""}`；读回一侧又按「姓, 名」拼接，同步回来变成「Tim Heise, 」，详情页显示「Tim Heise,, J. Hans DeVries,,」。现在写入改用 RIS / BibTeX 导出已在用的 `splitPersonName`（逗号形式、PubMed 缩写、姓氏前缀、团体作者；从 `CitationFormats` 移到 `Lib/PersonName`，不再只属于一种格式），没有名的（团体、单个词）写成单字段创建者；读回按「名 姓」拼接、去掉空创建者。写入后再同步回来作者不变（「Barth RF」「Heise, Tim」回来是「RF Barth」「Tim Heise」，同一人、换成库里通行的顺序）；之前已写成整名进 lastName 的条目读回也正确。离线核对了 7 种写法的往返。
- **按标题查重区分大小写（N4）**：没有 DOI 的论文按「标题 + 年份」查重，用的是 Zotero 搜索的 `is`，它对标题是区分大小写的精确比较（见上文更正），而用户装的 Linter 插件会把新条目的标题改成句首大写，于是丢了 key 后重跑、或用户已有大小写不同的同一篇时都会再建一条。现在脚本只用 `year is <年份>` 缩小候选，再在脚本里比较两边标题去掉行内标记后的字母与数字（不计大小写、标点与空格）；年份不同或字母有差别的仍新建，没有年份的仍不自动关联。用假 Zotero 对象核对：大小写不同、全小写加句点、Zotero 一侧带 `<i>` / `<sub>` 标记均关联到已有条目，年份不同或多一个字母均新建。
- **记下的 Zotero key 永远被信任（N23）**：写入时论文只要记过 key 就算「已写入过」，不看 Zotero 里那一条还在不在；用户删掉或移入回收站的条目（如 10-31 验收后移入回收站的 4 条）再写入时什么也不发生。现在写入前用一次 Bridge 调用查这批记下的 key 哪些仍在、且不在回收站：仍在的照旧跳过；已删或在回收站的按从未写入处理，走正常的 DOI / 标题查重与新建，新 key 覆盖旧 key。回收站里的条目不恢复，而是新建：回收站是用户自己的删除动作，恢复会撤销它（还会带回用户要丢掉的旧元数据，例如按 N1 写错作者的条目），而且查重本来就不匹配回收站条目。按库写入（CLI `--all`）同样包括条目已不在的论文，仍在的计入跳过。导入与同步不依赖记下的 key 仍有效（已导入的判断来自 Zotero 当前列出的条目），但有一处相邻的假设：同一篇在 Zotero 被删后重新建了条目，导入时按内容查到已有论文，只在论文没有 key 时才写回，于是新 key 写不进去，这篇以后每次导入都计为已存在、同步也不更新它的元数据；未改，见本节末。用假 Zotero（本地 API + 按脚本执行的 Bridge）对隔离数据目录跑 `exportToZotero`：仍在 / 回收站 / 已删 / 从未写入四篇得到跳过 1、新建 3，回收站条目未被改动；把刚建的一条移入回收站后按库写入，只重写这一篇。
- **同步把空标题写成 ""（N11）**：Zotero 对空字段给 ""，同步原样写入（`plainMetadataText("")`），而其余代码只把 null 当作无标题（列表显示「Untitled」并能搜到），于是这一行标题空白、搜「untitled」找不到。导入一侧已把 "" 换成 undefined，同步没有。现在两边共用 `Lib/ZoteroItems.mapZoteroTitle`（去行内标记后经 `WorkIdentity.normalizeMetadataString`，空串、只有标记与「N/A」之类占位都为 null）；期刊同理，空的 `publicationTitle` 不再写成 ""。用假 Zotero 同步三条：空标题、只有 `<i></i>` 的标题都更新为 null 且能按「untitled」搜到，带标记的标题去掉标记。已经写成 "" 的行不回填，该条目下次在 Zotero 变更、同步到时改正。
- **导入先串行复制完所有 PDF 再入库（后端性能审计 #7）**：`importNewItems` 逐条等子条目与文件（每条两次本地 API 请求），全部复制完才调用 `runIngestionPipeline`，N 篇时第一篇要等 2N 次往返之后才开始入库，违反第一原则 #7。现在每条复制好就交给入库（`runIngestionPipeline` 接受异步可迭代，按到达顺序返回结果；Zotero 一侧用 `pMapIterable` 同时读 4 条，该值未在真实 Zotero 上实测）。停止：不再读新条目，在途读取被取消、复制件删掉，已交出的照旧由管线完成或回滚，报告停止前完成的部分；某条 PDF 读不到仍只计失败；读 Zotero 出错（非停止）时不再读后面的条目，已交出的入库完后再报错（原来是立即报错、尚未入库）。用假 Zotero（每次读取延迟 100 ms，12 条）对隔离数据目录测：第一篇在第一份文件读完后 3 ms 进入入库（约 430 ms），读取在约 745 ms 结束，全程 853 ms；原先仅串行读取就至少 2.4 s 才开始入库。250 ms 时停止（子条目请求在途）立即返回全 0、无复制件残留；600 ms 时停止，已交出的 4 篇照常结束，在途 4 条取消，603 ms 返回，中转目录为空。假 PDF 没有文字层，入库在提取时失败，所以这里只测了交接时间与停止，没有测成功入库与向量写入（管线这部分未改）。
- **写入的 `url` 是机构 EZproxy 地址（N19）**：`url` 取论文的 `landing_page_url`（没有时取 HTML 全文的来源 URL），而经浏览器连接器入库的论文这两项存的是扩展回执里浏览器实际打开的地址，经机构代理时即代理主机名。改在来源：连接器接收回执时换回出版社 URL（详见 `2026-10-29-connector-proxy-cleanup.md` 11-01 一节），写入一侧不改。已存的代理地址不回填，这些论文写入时仍会带代理 URL。
- **同步对话框的默认值与实际同步的不一致（N9）**：(a) 10-31 之前记的游标没有集合（`zotero-test`），对话框把「没有集合」当作「整个文库」默认选上且可以开始；后端同样把它当作整个文库的游标，选整个文库时会接着旧游标（实为某个集合的版本）增量同步，漏掉更早的条目。(b) 游标跟的集合已删除或在回收站时，下拉框里没有它的选项，显示成第一项「整个 Zotero 文库」，实际却按旧集合同步（「没有变更」并推进游标）。现在：没有同步时间的游标（即集合未记录）不给默认集合，对话框说明这一点、要用户选，后端对这种游标一律从 0 比对；下拉框为列表里没有的值显示它本身（读取中显示「正在读取集合…」，读到列表后显示「已删除或看不到的集合 KEY」并提示重新选择），只有整个文库或 Zotero 当前列出的集合才能开始导入 / 同步（`useZoteroCollections` 新增 `loaded`，未读到列表时不误报已删除）。前端测试新增两例（旧游标、回收站集合）；假 Zotero 上整库同步：旧游标 `since=0`，整库游标 `since=3607`，集合游标 `since=0`。
- **换库或换筛选后选择还在（N2）**：论文库多选不随列表变化，全选 100 篇后切到只有 1 篇的库，选择条仍是「已选 100 篇」，「写入 Zotero…」写的是看不见的 100 篇。按用户心智，选择是对眼前这个列表做的：现在换库、改搜索词或全文筛选时清空选择（仍在选择模式），排序不算换列表、保留；切回原列表也不恢复。规则只在 `usePaperSelection(list)` 一处，论文库页传入库 / 搜索 / 筛选组成的列表标识。前端测试新增一例。
- **写入中刷新页面后不再跟随（N17）**：写入对话框调用 `useZoteroTask()` 没有给存储键，导入 / 同步都给了，于是刷新后页面忘掉了正在进行的写入（它在后台照常写完、记下 key），再打开对话框是新表单，可以对同一批论文再开一次写入。现在写入也记住任务 ID（`citemine.zoteroExportTaskId`，与导入 / 同步的键分开，免得侧栏把写入当成导入），页面挂载时按 ID 重连；对话框关着时在后台跟随，打开即显示进度或结果而不是新表单。前端测试新增一例。

仍未处理（本轮）：

- 真实 Zotero 上的复测：以上都只做了离线检查（假 Zotero、隔离数据目录、前端测试），合并后需在真实 Zotero 上快速验收：写入作者姓名分开、无 DOI 论文在标题大小写不同的已有条目上关联、回收站条目的论文重写、同步对话框的旧游标与回收站集合、写入中刷新、经代理入库论文的 `url`、导入的流式交接。
- 存量不回填（按 10-26 决定）：此前同步回来的「Tim Heise, 」类作者、空串标题，在该条目下次于 Zotero 变更并同步时改正；已存的代理落地页 URL 不变，这些论文写入时仍带代理地址；用户 Zotero 里已按 N1 写错作者的条目不会被改动（用户移入回收站后再写入，按 N23 新建）。
- ~~导入写回 key 只写给没有 key 的论文（N23 相邻）~~ 11-01 晚已修（用户决定做）：导入 / 同步对上已有论文、而它记的条目已删除或在回收站时改链到新条目；用本地读 API `GET /items?itemKey=…` 判断存活（默认不含回收站条目），旧 key 仍有效则保留，查询失败一个都不换（`b8922610`）。
- ~~导入 / 同步的接口不校验集合 key~~ 11-01 晚已修：写入原有的集合预检移到 `Services/Zotero/Connection.ts` `requireZoteroCollection`，写入 / 导入 / 同步共用，回收站或未知的 key 在读任何条目前就报 404（经 HTTP 是后台任务的 SSE `error` 事件）（`e23d9fbc`）。两项都只在假 Zotero 上验证，真实 Zotero 待复测。
- 导入同时读取 4 条（`PDF_READ_CONCURRENCY`）未在真实 Zotero 上实测。
