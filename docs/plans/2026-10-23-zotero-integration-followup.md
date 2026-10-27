# Zotero 集成复查与后续

**日期**: 2026-10-23
**状态**: 第一轮修复已完成（2026-10-23 晚，分支 `worktree-zotero-integration-notes`）；#6 待与摘要入库方案 B 一起决定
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
- 无 DOI 时按标题查重改为「标题精确 + 年份一致」，无年份不自动关联，避免 "Editorial" 之类泛标题串到无关条目。
- DOI 查重改为 `contains` 后用 `Zotero.Utilities.cleanDOI` 比较，兼容 `https://doi.org/…` 形式（Zotero `is` 走 SQLite `LIKE`，大小写本就不敏感）。
- 匹配到已有条目时检查其有无 PDF 附件，没有则补挂，覆盖「上次 `linkFromFile` 失败、条目已存在」的情况；脚本返回 `attached`。
- 集合 key 在 Service 层预检一次（`fetchZoteroCollections`），错误 key 直接 404，不再逐条进桥失败。
- 分页在空页时终止，防止 `Total-Results` 漂移导致死循环。
- 去掉 `fetchZoteroItemsSince` 里未使用的 serverId 管道；`Seed.ts` 迁移改为 `PRAGMA table_info` 判断列是否存在后再 `ALTER`，不再用空 `catch`。
- 未采纳：审查认为 DOI `is` 区分大小写——不成立。文档过期一条已在上一提交修掉。

第二轮实测（Zotero 10.0.6）：html_api 论文导出 → 仅元数据 + URL 条目、归入集合、无附件，已导出论文重复提交 → skipped；删掉 Zotero 侧 PDF 后重导出 → matched 1 且附件补回；错误集合 → 预检报错、Zotero 条目数不变；已导入集合重导入 → skipped 1；二次 sync → 无变化，游标与 server ID 稳定。

未做：#6（无 PDF 条目仅元数据入库，与摘要入库方案 B 一起定）、#8（token 强度只能提示用户）、本地写 API 路径（用户决定暂不做）、MCP / 前端入口。

## 下一步

1. #6 与摘要入库方案 B 一起决定。
2. 需要时再接本地写 API（Zotero ≥ 10）作为主路径，Debug Bridge 兜底。
3. MCP 加 `import_from_zotero`。
4. **前端入口（用户 2026-10-25 定为下一次做）**。后端已就绪：`POST /api/zotero` 的 `status | collections` 即时返回，`import | export | sync` 走后台任务 + SSE（`GET /api/zotero/tasks/:id/stream` 重连、`POST /api/zotero/tasks/:id/cancel` 取消）。前端要做：
   - 论文库页「从 Zotero 导入」：选 Zotero 库与集合 → 选入库目标库 → 后台进度（断开可重连、可取消）→ 结果汇总（新增 / 已存在 / 无 PDF 跳过）。
   - 导出到 Zotero：论文库选中的论文、快搜证据面板、DR 参考文献 → 选集合写入，已存在的按 DOI / 标题查重不重复建条目。
   - 同步：显示上次同步时间与游标，手动触发。
   - 设置页 Zotero 一节（或健康检查一项）：Zotero 是否在运行、Debug Bridge 插件是否可用，不可用时给安装说明。
   - 无 PDF 条目的处理随第 1 条（摘要入库方案 B）决定。
5. **与「导出 RIS / BibTeX」联动（用户 2026-10-26，后面再做）**：快搜证据面板和 DR 参考文献处的「导出参考文献 ▾ RIS / BibTeX」（`2026-10-26-answer-copy-and-export.md` §4.4）先以下载文件实现。以后可在同一菜单加「写入 Zotero」，复用上面第 4 条的导出到 Zotero（同一批引用过的论文、DOI / 标题查重），省掉下载再导入一步。


## 2026-10-27：连接设置已接入前端

「设置 → Zotero」已支持地址、Debug Bridge token、超时、附件目录双向映射及分别测试 API / Bridge。所有配置进入预设，保留凭据包含 token；CLI / API 导出复用已保存 token。隔离 HTTP 测试验证实际导出、映射与持久化；未改 Zotero 真实条目。详情见 `2026-10-27-docker-distribution-and-runtime-settings.md`。上面的论文库导入 / 导出 / 同步操作入口仍待做。
