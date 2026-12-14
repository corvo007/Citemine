# MCP 服务器与安装器、文献库服务、Zotero 同步 审查报告

审查范围：`src/MCP.ts`、`src/MCP/*`（为核对工具定义一并读取）、`src/Lib/Mcp/**`、`src/Types/MCP.ts`、`src/Types/McpSetup.ts`、`src/Services/Library/**`、`src/Services/Zotero/**`、`src/Lib/Zotero/**`、`src/Types/Zotero.ts`，以及为追调用链读取的 `src/Providers/Zotero/Client.ts`、`src/Routes/{Papers,Libraries,Zotero,Daemon}.ts`、`src/Server.ts`。Zotero 本地 API 行为依据其 10.0 分支源码（`server_localAPI.js`、`item.js`、`attachments.js`）核对，未连接真实 Zotero 实测。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 2 |
| P2 | 9 |
| P3 | 14 |

没有数据丢失或安全类问题。`Lib/Mcp` 的配置写入做得扎实：读后合并、JSONC 注释保留、解析失败不覆盖、集中备份、原子写入、符号链接与硬链接处理都在。主要问题集中在两处：一是 Zotero 导入对「链接附件 + 基础目录」与 Linux AppImage 路径这两类真实环境未覆盖；二是 find_similar 移除后，用户可见的文档与技能说明、MCP 内部的重复 schema 没有同步（原则 20）。

## 发现

### [MCP-01] P1 · A Bug · Zotero 链接附件使用「基础目录」时，PDF 全部读取失败
- 位置：`src/Services/Zotero/Import.ts:322-333`（`acquirePdf`），`src/Providers/Zotero/Client.ts:268`（`localFilePath`），`src/Lib/Zotero/ZoteroPaths.ts:12-24`
- 证据：
  ```ts
  if (att.linkMode === "linked_file" && att.path != null) {
    const path = client.localFilePath(att.path);
    if (!existsSync(path)) throw new NotFoundError(`Linked PDF not found: ${path}. ...`);
    copyFileSync(path, destPath);
  ```
- 分析：Zotero 在设置了「链接附件基础目录」（`saveRelativeAttachmentPath`）后，把链接文件的路径存成 `attachments:相对路径`（`attachments.js` 中 `BASE_PATH_PLACEHOLDER = 'attachments:'`，`item.js` 的 `attachmentPath` setter 与 `toJSON` 的 `obj.path = this.attachmentPath`）。本地 API 因此原样返回这个占位路径。`mapZoteroFilePath` 只做前缀映射，`attachments:...` 不会匹配任何映射，原样返回，`existsSync` 为 false，该条目被计入 `failed`。使用链接文件的用户（ZotFile、Better BibTeX 工作流）恰好最常开启基础目录。
- 触发：Zotero 设置了基础目录，且条目是 `linked_file` PDF；导入、同步都走这条路径。
- 建议：`path` 以 `attachments:` 开头时改走 `client.downloadZoteroFile(att.key)`。该函数已处理本地 API 对任意文件附件返回的 302 `file://`，由 Zotero 自己解析基础目录。
- 置信度：中高（依据 Zotero 源码推断，未实测）

### [MCP-02] P1 · A Bug · Linux AppImage 的临时挂载路径会被写进其他应用的 MCP 配置，并在每次启动时重写
- 位置：`src/Lib/Mcp/Setup.ts:80-83`（`isEphemeralExecutablePath`）、`:823-832`（`syncOutdatedMcpClients`），`src/Server.ts:185-203`，`src/Routes/Daemon.ts:191-197`，`desktop/src/backend.ts:23-28`
- 证据：
  ```ts
  if (platform !== "darwin") return false;
  return execPath.includes("/AppTranslocation/") || execPath.startsWith("/Volumes/");
  ```
- 分析：桌面版启动后端用 `join(process.resourcesPath, "citemine", "citemine")`。Linux AppImage 下该目录位于每次启动都不同的 `/tmp/.mount_XXXXXX/`（`desktop/src/main.ts:248` 专门读 `APPIMAGE` 说明作者已知这一点）。`resolveMcpInvocation()` 用 `process.execPath`，而临时路径判断只处理 macOS，所以：
  1. 在设置页一键安装 MCP，会把一个应用退出后即失效的路径写进 Claude Code、Cursor 等的配置；
  2. 之后每次启动，守护进程的 `syncOutdatedMcpClients` 都会把这些条目判为 `outdated`，静默改写到新的挂载路径，并每次创建一份备份（轮转 20 份，`~/.claude.json` 约 230 KB），且在 Claude Code 运行期间改写其配置。
- 触发：Linux AppImage 用户安装 MCP 一次即可。`docs/plans/2026-12-05-one-click-mcp-setup.md` 自述 Linux 实机未手测。
- 建议：`isEphemeralExecutablePath` 增加 Linux 判断（`process.env.APPIMAGE` 存在，或路径含 `/.mount_`），`mcpUnavailableReason` 与 `syncOutdatedMcpClients` 已经用它，会自动停用；界面提示改用独立 CLI 发布包。
- 置信度：中（未在 Linux 实机验证；AppImage 挂载路径是已知行为）

### [MCP-03] P2 · A/D · 候选 ID 的真实寿命是守护进程的寿命，工具文案却承诺到 MCP 进程重启
- 位置：`src/MCP.ts:60,367-372`，`src/Services/Online/CandidateStore.ts:8-24`，`src/Server.ts:119-127,441-455`，`.claude/skills/citemine/SKILL.md`（「last only until the MCP server restarts」）
- 证据：`ingest_papers` 在守护进程侧用内存 `candidateStore`（`BoundedMap(2000)`）解析 `candidateId`；MCP 进程另有自己的 `candidates` 映射，只服务 `get_paper_details`。守护进程在 `CITEMINE_IDLE_TIMEOUT`（默认 600000 ms）内无请求就退出，退出时清空 `candidateStore`。
- 分析：智能体搜索后思考或写作超过 10 分钟，再调用 `ingest_papers`，`ensureDaemon` 会拉起新守护进程，所有候选 ID 都变成 `notFound`。同一时刻 `get_paper_details` 仍能凭 MCP 侧映射显示该候选，两个工具对同一个 ID 给出相反结论。文案「until the MCP server restarts」不符合实际。
- 建议：二选一。让 MCP 进程在存活期间周期性请求守护进程（任何请求都会触碰 `IdleClock`）；或把 `candidateStore` 持久化。无论哪种，都要把文案改成实际寿命，`notFound` 提示里说明「守护进程重启后需重新搜索」。
- 置信度：中（调用链已核对，未实测）

### [MCP-04] P2 · B 性能 · `search_library` 的 `topK`、`maxPerPaper`、`paperIds` 无上限，可令重排器处理任意多文档
- 位置：`src/Types/MCP.ts:48-50`，`src/MCP.ts:252-265`，`src/Routes/Queries.ts:592-603`，`src/Services/Query/LocalRetrieval.ts:62-66,176`
- 证据：
  ```ts
  topK: z.number().int().positive().default(10),
  maxPerPaper: z.number().int().positive().default(2),
  ```
  路由把 `topK` 传给 `localRetrieval`，`recallLimit = Math.max(outputK, retrieval.maxCandidates)`；`allCandidates: true` 且 `rerank: true`，召回的全部候选都送重排 API。
- 分析：`topK=5000` 会把 ANN/FTS 召回量放大到 5000 级，并对这些文档逐批调用付费重排 API。对比同文件的 `search_online`（`maxResults ≤ 50`）、`get_references`（`limit ≤ 100`）都有上限。智能体误填或被提示注入驱动即可触发。
- 建议：`topK` 加 `.max(100)`（`maxPerPaper`、`paperIds` 同理设上限，与 `search_online` 一致），在 `Types/MCP.ts` 与 MCP 工具定义共用。
- 置信度：高

### [MCP-05] P2 · D 前提漂移 · 缓存命中的 `get_references` 丢掉摘要与引用数，MCP 把「未知」显示成 `0 cit`
- 位置：`src/Services/Library/References.ts:110-132`，`src/MCP/Format.ts:42,104`
- 证据：
  ```ts
  citationCount: null, isRetracted: false, pdfUrl: null, abstract: null,
  ```
  格式化：`${c.citationCount ?? 0} cit`。
- 分析：`paper_references` 表没有引用数与摘要列。第一次调用返回提供方的完整记录；之后只要缓存条数不少于 `limit`（第 132 行直接返回缓存），返回的就是 `abstract: null, citationCount: null`。`formatRefList` 与 `candidateLine` 把 `null` 打印成 `0 cit`，智能体会把一篇高被引文献当作零引用。MCP 提示词又明确建议按引用数挑选（`Prompts.ts` 的 Tips）。这是「归一化阶段丢字段、下游被迫错判」（原则 13）。
- 建议：格式化处对 `null` 打印 `? cit`；缓存命中且需要摘要时对缺失字段回源补取，或给缓存表加列。
- 置信度：高

### [MCP-06] P2 · A Bug · Zotero 同步遇到不可重试的更新失败，游标永远不前进
- 位置：`src/Services/Zotero/Sync.ts:70-81,98-106,154-167`，`src/DB/Schema.ts:75`（`uniqueIndex("idx_works_doi")`）
- 证据：
  ```ts
  doi: itemData.DOI !== "" ? itemData.DOI : null,   // 未规范化
  ...
  if (failed === 0 && updateFailed === 0 && signal?.aborted !== true) setSyncCursor(...)
  ```
- 分析：用户在 Zotero 里把条目 A 的 DOI 改成 CiteMine 中另一篇已存在论文的 DOI（常见于修正错误 DOI），`UPDATE works SET doi=...` 触发唯一索引冲突，计入 `updateFailed`。游标不推进，之后每次同步仍从旧游标取回该条目，同样失败，且该游标之后的所有条目每次都被重新取回并重写元数据。对「重试」有意义的失败（网络）与永远不会成功的失败（约束冲突）没有区分。
- 建议：约束冲突单独捕获：记录警告、保留原 DOI 并继续更新其他字段，不计入阻止游标的失败。同时对 DOI 用 `normalizeDoiIdentity` 的清洗结果写入。
- 置信度：中（分支已核对，未用真实库复现）

### [MCP-07] P2 · D 原则 1/2 · Zotero 同步用 Zotero 的值覆盖 CiteMine 已补全的元数据，且不更新派生字段
- 位置：`src/Services/Zotero/Sync.ts:154-167`
- 证据：`set({ title, doi, authors, year, journal })`，Zotero 的空值写成 `null`/`[]`；`rg titleFingerprint src/Services/Zotero` 无结果。
- 分析：
  1. 条目在 Zotero 中任何一次修改（改标签、移入集合）都会让它出现在 `since` 之后，空字段会把 CiteMine 经 OpenAlex/Crossref 补全的期刊、DOI、作者清掉。摄取侧对重复论文的策略正相反：`buildMissingWorkMetadataPatch` 只补缺失、保留已有实质值。
  2. `titleFingerprint`（`findExistingWork` 的去重键）、`impactFactor`、`sciQuartile` 这些由标题、作者、期刊派生的列不随更新重算，标题或作者变化后去重键过期。
- 建议：改用与 `enrichMissingWorkMetadata` 同一策略（空值不覆盖已有值），在同一更新中重算 `titleFingerprint`；期刊变化时清掉旧的质量列，让既有补全路径重建。
- 置信度：中

### [MCP-08] P2 · A Bug · 导出时单篇作者 JSON 损坏会中断整批，且丢失已完成的计数
- 位置：`src/Services/Zotero/Export.ts:126-128`，`src/Lib/Zotero/ZoteroItemScript.ts:42`
- 证据：
  ```ts
  const script = buildItemScript(work, ...);   // try 之前
  try { ... bbtExportResultSchema.parse(await client.executeBBT(...)) } catch (err) { counts.failed++; ... }
  ```
  `buildItemScript` 内 `z.array(z.string()).parse(JSON.parse(work.authors))`。
- 分析：批内容错的 `try/catch` 只包住后面的执行，脚本构造在外面。`PaperRepository.parseAuthors` 对 `works.authors` 的损坏 JSON 已有警告处理，说明该列确有坏数据。遇到一条，整个导出任务抛错：前面已写入 Zotero 的条目在界面上没有结果汇总，后面的论文不会导出。
- 建议：把 `buildItemScript` 挪进 `try`，坏行计入 `failed` 并继续。
- 置信度：中

### [MCP-09] P2 · D 原则 20 · find_similar 已移除，用户可见文档与技能说明仍承诺它，工具总数也过期
- 位置：`.claude/skills/citemine/SKILL.md:45`；`website/content/docs/{en,zh}/integrations.mdx:97`；`README.md:7,22,56,159,261`；`website/content/docs/{en,zh}/index.mdx`、`changelog.mdx`、`integrations.mdx` 中的「22」
- 证据：`src/MCP.ts` 只注册 14 个工具，`MCP/DomainTools.ts` 7 个，共 21（`MCP.ts:7` 文件头也写 21）。文档仍写 22 个工具，并列出 `find_similar`。12-08 的移除提交（`27271d06`）只改了代码和 `architecture.md`、`abandoned.md`。
- 分析：SKILL.md 是智能体读取的工具说明，会引导模型调用不存在的工具。官网与 README 对外承诺已删除的能力。
- 建议：全局检索 `find_similar` 与「22」后同步为 21 个工具；`get_references` 一行保留，去掉 find_similar。
- 置信度：高

### [MCP-10] P2 · C/D 原则 5 · MCP.ts 重复声明 `Types/MCP.ts` 已有的 schema，两份已出现分歧；`Types/MCP.ts` 还有无人引用的导出
- 位置：`src/MCP.ts:119-156,252-293`，`src/Types/MCP.ts:8-9,36-50,79-94`，`src/Routes/Papers.ts:452-456`
- 证据：`Types/MCP.ts` 头注释写「Used by both MCP.ts (server.tool) and Routes (zValidator)」，但 `MCP.ts` 只导入其中的 `searchSourceSchema` 与常量，工具参数全部内联重写。分歧示例：
  ```ts
  // MCP.ts:142
  languages: z.array(z.string().min(2).max(2)).optional()
  // Types/Retrieval.ts:6
  export const languageCodeSchema = z.string().regex(/^[a-z]{2}$/, ...)
  ```
  MCP 侧放行 `"EN"`、`"1x"`，到守护进程才返回 422。`mcpFindSimilarSchema`、`mcpGetReferencesSchema`、`mcpCreateLibrarySchema`、`mcpAddToLibrarySchema`、`mcpRemovePaperSchema` 在整个仓库内无引用；`add-to-library` 路由在 `Routes/Papers.ts` 内联了与 `mcpAddToLibrarySchema` 相同的对象。
- 建议：MCP.ts 的 `server.tool` 直接用 `Types/MCP.ts` 的 `.shape`（`DomainTools.ts` 已这样做），删除 `mcpFindSimilarSchema` 与无人使用的导出，路由改引用 `mcpAddToLibrarySchema`。
- 置信度：高

### [MCP-11] P2 · C 规范违反 · `Lib/Mcp/Setup.ts` 834 行，超过 600 行上限且职责混合
- 位置：`src/Lib/Mcp/Setup.ts`
- 证据：`wc -l` 834。文件同时含 10 个客户端的路径解析与安装探测（约 330 行）、JSON 条目分类与合并、Codex TOML 逐行改写（约 130 行）、安装与卸载流程。
- 建议：按职责拆为 `ClientPaths.ts`、`CodexToml.ts`、`Setup.ts`（分类与安装卸载）。TOML 改写是纯函数，应放 `Lib/`。
- 置信度：高

### [MCP-12] P3 · A Bug · `deleteLibrary` 不检查正在运行的追问，与 `deleteQuery` 的保护不一致
- 位置：`src/Services/Library/Libraries.ts:84-110`，对照 `src/Services/Query/HistoryRepository.ts:78-86`
- 证据：`deleteQuery` 先检查 `isTaskRunning(queryId) || turns.some(isTaskRunning)`，不通过则抛 `ConflictError("Stop the running answer or follow-up ...")`；`deleteLibrary` 只检查 `queries.status` 为活动的运行，然后 `tx.delete(queries).where(runsScopedTo(id))` 级联删除追问。
- 分析：一个已完成的快搜（`queries.status = done`）上有追问正在流式生成时删除其库，追问行被级联删掉，执行器随后写入的子表触发外键错误，用户看到追问中途报错。
- 建议：删库前对 `runsScopedTo(id)` 的运行及其追问逐一检查 `isTaskRunning`；`getLibraryDeletionImpact().running` 同步计入。
- 置信度：中

### [MCP-13] P3 · C 安全边界 · MCP 工具参数未编码就拼进守护进程 URL
- 位置：`src/MCP.ts:206`（`paperId`）、`:376-377`（`libraryId`、`paperId`）、`:396`（`libraryId`）
- 证据：
  ```ts
  `/api/papers/${paperId}/references?direction=${direction}&limit=${limit}`
  const libParam = libraryId != null ? `?libraryId=${libraryId}` : "";
  ```
  同文件 `remove_paper` 用了 `encodeURIComponent`，说明作者知道需要。
- 分析：参数是 agent 输入，`paperId` 只校验 `min(1)`。`../daemon/about?` 这类值经 URL 规范化后可让 MCP 进程向守护进程任意 `GET /api/*` 发请求（只读，响应形状不符时报错，数据泄露面很小），`libraryId` 中的 `&` 可注入查询参数。
- 建议：统一 `encodeURIComponent`，或用 `URLSearchParams`。
- 置信度：中

### [MCP-14] P3 · A 错误返回 · `DomainTools` 四个工具的 `ensureDaemon()` 在 `try` 之外
- 位置：`src/MCP/DomainTools.ts:97,116,135,157`（`:35,49,64` 在 `try` 内）
- 分析：守护进程无法启动时（`StartupError`），这四个工具抛出异常，由 SDK 包成不带 `Error (START_FAILED):` 前缀的普通错误，格式与其余工具不一致；`fail()` 为 `StartupError` 准备的分支用不上。
- 建议：把 `ensureDaemon()` 移入 `try`。
- 置信度：高

### [MCP-15] P3 · D 原则 20 · 三个工作流提示词没有「选择目标库」这一步
- 位置：`src/MCP/Prompts.ts:15-23,40-47,69-76`
- 证据：`literature_search` 第 3 步「ingest_papers — acquire full text」；文件内没有 `libraryId`、`list_libraries`、`create_library`。
- 分析：10-31 取消全局当前库后，`ingest_papers` 必须带 `libraryId`。照提示词走的模型第一次调用会被参数校验拒绝，才会去找 `list_libraries`。
- 建议：在第 3 步前加「list_libraries 选库，或 create_library 新建」。
- 置信度：高

### [MCP-16] P3 · D 原则 20/5 · 「全部库」的总数有两种口径；`recentSearchQueries` 是常量空数组
- 位置：`src/Services/Library/CorpusStats.ts:13-17` 与 `:108-118`，`:78`；`src/Types/Library.ts:242`
- 证据：`getCorpusOverview(null)` 对 `works` 全表计数，包含「已从最后一个库移除、等待启动清理」的无标签论文；`getWorkCountForLibraries("all")` 与检索范围（`libraryScopeSchema` 注释：「无库论文不被读取」）都排除它们。`recentSearchQueries: []` 无任何使用者。
- 分析：MCP 的 `get_corpus_overview` 与 `search_library` 对「每个库」的范围不一致。刚用 `remove_paper` 移除的论文仍计入总数。
- 建议：`getCorpusOverview(null)` 与来源统计按 `library_works` 去重计数；删除 `recentSearchQueries`。列表页是否保留无标签论文（便于重新加回）是单独的产品决定。
- 置信度：中

### [MCP-17] P3 · A Bug · 「过期条目」判定过宽，`syncOutdatedMcpClients` 会静默改写用户有意的配置
- 位置：`src/Lib/Mcp/Setup.ts:356-366,823-832`
- 证据：
  ```ts
  return inv.args.some((arg) => arg.toLowerCase().includes("citemine") || ... "paper-qa-ui");
  ```
  只要参数含 `mcp` 且任一参数含 `citemine` 或 `paper-qa-ui` 就算「CiteMine 自己写的」，状态为 `outdated`，启动时自动改写。
- 分析：指向开发仓库（路径含 `paper-qa-ui`）的条目、`ssh host citemine mcp` 或 `docker exec -i citemine citemine mcp` 这类远程包装条目，在本机桌面版启动时会被换成本机二进制，只保留 `env` 等附加字段。
- 建议：自动同步只处理 `command` 基名为 `citemine` 且路径不存在的条目，其余留给手动安装。
- 置信度：中

### [MCP-18] P3 · A Bug · Codex TOML 改写只识别 `[mcp_servers.citemine]` 表头，其他合法写法会让安装报错
- 位置：`src/Lib/Mcp/Setup.ts:574-657`
- 证据：用 `smol-toml` 验证，`[mcp_servers]` 下的内联 `citemine = {...}` 后再追加 `[mcp_servers.citemine]` 会抛 `trying to redefine an already defined table`。`sectionHeaderRe` 不允许点号两侧有空格，`argsKeyRe` 只替换 `args =` 的首行。
- 分析：这些写法能被 `extractEntryFromToml` 解析为 `outdated`，但改写时找不到表头，走到「追加新块」后 `parseToml(base)` 抛错，安装以 `error` 结束。文件没有被写入，没有数据损坏，只是用户看到无法安装。
- 建议：改写前先用 `parseToml` 结果判断条目的实际形态，非表头形态返回明确的错误说明，或改用保留格式的 TOML 编辑库。
- 置信度：中

### [MCP-19] P3 · A Bug · 增量同步的游标取自最后一页的版本号
- 位置：`src/Providers/Zotero/Client.ts:250-266`
- 证据：`onPage` 每页都覆盖 `libraryVersion`，最终取最后一页的 `Last-Modified-Version`。
- 分析：本地 API 默认按 `dateModified` 降序、`start/limit` 分页。读取各页之间 Zotero 中有条目被修改时，它跳到队首、后面的条目整体后移，可能漏掉一条；而游标已推进到更新的版本，漏掉的条目永远不会被再次取到。窗口只有取页的几秒，概率很低。
- 建议：游标取第一页响应的版本，或在页间检测版本变化后重取。
- 置信度：低（未复现）

### [MCP-20] P3 · B 性能 · 导入的 PDF 整体读入内存并用同步 IO 写盘
- 位置：`src/Services/Zotero/Import.ts:329,331-332`，`src/Providers/Zotero/Client.ts:189-190,200`
- 证据：`copyFileSync(path, destPath)`、`writeFileSync(destPath, buf)`；`downloadZoteroFile` 返回完整 `Buffer`。
- 分析：`ACADEMIC_ITEM_TYPES` 含 `book`、`thesis`、`report`，扫描版可达数百 MB，4 个并发（`PDF_READ_CONCURRENCY`）时内存峰值与事件循环阻塞都明显。
- 建议：用 `fs.promises.copyFile` 与流式 `pipeline` 写盘。
- 置信度：中

### [MCP-21] P3 · A Bug · 路径映射目标为 UNC 路径时，前导 `\\` 被折成单个 `/`
- 位置：`src/Lib/Zotero/ZoteroPaths.ts:12-22`，`src/Types/Zotero.ts:8-16`（正则允许 `\\\\`）
- 证据：`posix.normalize("//server/share/a")` 返回 `/server/share/a`（已运行验证）。`normalize(entry[to]) + value.slice(root.length)` 在 `to` 一侧是 UNC 时输出单斜杠路径。
- 分析：映射的 `from` 侧是 UNC 时两边同样折叠，仍能匹配；`to` 侧是 UNC（CiteMine 在 Windows 且数据目录在 NAS，或导出时目标是 UNC 的 Zotero 路径）时结果路径无效，导出的 `linkFromFile` 与导入的 `existsSync` 都失败。
- 建议：规范化时保留前导 `//`（`win32.normalize` 处理 UNC），或在路径映射校验里拒绝 UNC。
- 置信度：中

### [MCP-22] P3 · C 规范违反 · `addPaperToLibrary` 对非法 ID 抛 `InternalError`（500）
- 位置：`src/Services/Library/Libraries.ts:122`
- 证据：`if (!/^[\w-]+$/.test(sourceWorkId)) throw new InternalError("Invalid sourceWorkId format");`
- 分析：路由只校验 `min(1)`，agent 误传 DOI（`10.1000/xyz`）就得到 500。这是调用方的输入错误，应是 400/404；该检查对后面的 `works` 查询也没有安全作用（Drizzle 参数化）。
- 建议：删除这行，让 `NotFoundError("Source work not found")` 处理；确要保留则改 `BadRequestError`。
- 置信度：高

### [MCP-23] P3 · B 性能 · 每次翻页都读取整库（含摘要）后在内存里排序
- 位置：`src/Services/Library/PaperRepository.ts:404-474`（`listLibraryPapersPage`），`src/MCP.ts:407-436`（`list_papers`，每页 50 条）
- 证据：`db.select({ ...paperColumns, addedAt }).from(works).where(...).all()` 取全部行，`paperColumns` 含 `abstract`（约 2.4 KB/篇），之后过滤、排序，再 `slice` 取一页。注释自述「约 120 ms / 2.3k 篇」，`DaemonClient` 也承认「每页请求都读整个列表」。
- 分析：已测量并被接受，但 `abstract` 只有页内行需要，过滤与排序用不到它；3.8k 篇全库每页多读约 9 MB。
- 建议：先用不含 `abstract` 的列过滤排序，得到页内 ID 后再取摘要；或把排序与 `LIMIT` 下推到 SQL。
- 置信度：中

### [MCP-24] P3 · A Bug · `search_online` 的 `queries` 元素允许空字符串
- 位置：`src/Types/MCP.ts:31`，`src/MCP.ts:120-125`，`src/Routes/Queries.ts:511-523`
- 证据：`queries: z.array(z.string()).min(1).max(3)`；路由 `dedupeQueries` 丢弃空串，`originalQuestion: body.queries[0] ?? ""`。
- 分析：`[""]` 通过校验，`rewrites` 为空而 `originalQuestion` 为空串，各提供方用 `plan.rewrites[0] ?? plan.originalQuestion` 取到空串去搜索。具体后果取决于各提供方，需要实测。
- 建议：元素加 `.trim().min(1)`。
- 置信度：低（需用提供方实测空查询的行为）

### [MCP-25] P3 · A/D · 增量同步跳过无 PDF 条目并推进游标，之后补上 PDF 的条目不再被同步看到
- 位置：`src/Services/Zotero/Sync.ts:98-106`，`src/Services/Zotero/Import.ts:173-178`
- 分析：无 PDF 的新条目计入 `noPdf` 后游标照常前进。若用户随后为该条目添加 PDF，增量同步只看 `clientVersion > cursor` 的条目；根据 `item.js` 的保存逻辑，新增子附件不一定提升父条目的版本，因此该条目不会再出现。「无 PDF 条目仅元数据入库」已在 12-11 搁置，这里只是该搁置决定的下游后果：同步界面没有说明需要改用整库导入来补取。
- 建议：在同步结果里提示「无 PDF 的条目要补 PDF 后用导入重新拉取」，或随搁置项一并记录。
- 置信度：低（依赖 Zotero 是否提升父条目版本，未验证）

## 已检查未发现问题的方面

- `Lib/Mcp/ConfigFile.ts` 与 `Setup.ts` 的写入安全：先读后合并，用户的 `env`、超时等字段在 `outdated` 更新时保留；JSON 解析失败得到 `invalid_config` 并拒绝写入，不覆盖用户文件；JSONC 注释、BOM、CRLF、缩进保留；写前集中备份（`0600`，轮转 20 份），备份失败则不写；`writeFileAtomicSync` 为同目录临时文件加 `fsync` 加 `rename`，Windows 对 `EPERM/EBUSY/EACCES` 退避重试；符号链接链与悬空链接、硬链接（原地写）、权限保留都有处理；Claude Code 用与 `proper-lockfile` 兼容的目录锁，带过期清理与续期；Windows 的 `APPDATA`、MSIX 路径、反斜杠经 `JSON.stringify` 与 TOML 基本字符串转义均正确。
- 守护进程侧的卸载与安装：`conflict` 状态默认不覆盖，`force` 才覆盖；`uninstall` 对 OpenCode v1/v2 两种容器都处理。
- Library 服务：`deleteLibrary` 在一个事务内删除限定该库的运行、junction 与库本身，全库运行靠 `ON DELETE SET NULL` 置空（`foreign_keys = ON` 已核对），DR 运行与 `deep_research` 库不受影响；`getLibraryDeletionImpact` 与实际行为一致；孤儿论文留给启动清理，检索通过 `annScopeFilter`/`ftsScopeFilter` 排除；`library_works` 外键为 `ON DELETE CASCADE`；批量查询按 900 分批。
- MCP 工具与 Zotero 的前提一致性：`list_libraries` 过滤 `deep_research` 并给出隐藏数量；所有写入工具都要求 `libraryId`；读取默认全库；`remove_paper` 在最后一个库时需要 `deleteIfLast`；`get_references` 提示词与 `find_similar` 无残留（代码侧）。
- 取消信号：MCP 各工具把 `extra.signal` 传给 `daemonFetch`；`getPaperCitations`/`getPaperReferences` 逐提供方 `throwIfAborted` 并重抛 `AbortError`；Zotero 导入的读取与导出的只读调用都带 `signal`，导出写调用有意不带（注释说明）。
- Zotero 连接：本地 API 请求经 `impit`，我用 `HTTP_PROXY` 指向无效地址对本机回环服务做了验证，仍能直连；`Host` 头固定为回环地址以通过 Zotero 的重绑定防护；游标记录 `serverId` 与集合键，维度完整（原则 9）。
- 导入的链接步骤：用 `handedOver` 下标对齐结果，已死条目的 key 才会被替换；`getExistingZoteroKeys`、`otherRecordedKeys` 批大小 500 加 1 个参数，在 900 内。
- `daemonFetch` 的泛型转型（`as T`）位于 `Lib/Server/DaemonClient.ts`，不在本范围，未计入。
