# 浏览器连接器与本地模型按需下载 审查报告

审查范围：`src/Services/BrowserConnector/**`、`src/Routes/BrowserConnector.ts`、`extensions/citemine-connector/**`、`src/Lib/Acquisition/EzProxy.ts`、`src/Lib/LocalModels/**`（含 `Types/LocalModels.ts`、`Routes/LocalModels.ts` 的调用点）。HEAD 76380914。所有结论来自读代码与只读命令。其中 CON-05 的行为在本机用 `vm` 加载扩展的 `connectorCore.js` 实测过。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 0 |
| P2 | 10 |
| P3 | 6 |

没有找到会导致崩溃或数据损坏的确凿路径。网页脚本无法冒充连接器：`Origin` 是浏览器强制设置的，守护进程又限制了 Host 与 Origin。主要风险有四类：本地免配对模式没有身份绑定（CON-01）；配对文件非原子写入且启动时解析失败是致命的（CON-02）；模型下载在“重启”时会与旧作业并行（CON-04）；扩展与后端的代理还原有一份已实测的错误（CON-05）。其余多为规范违反与低概率问题。

## 发现

### [CON-01] P2 · A/安全 · 免配对本地模式只校验 `chrome-extension://` 形状，任何已安装扩展都能当连接器

- 位置：`src/Routes/BrowserConnector.ts:46-48`、`src/Services/BrowserConnector/Bridge.ts:178-183`
- 证据：
  ```ts
  const connectorId = pairedId ?? (!isAuthEnabled() && bearer == null ? localConnectorId(origin) : null);
  ...
  const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
  export function localConnectorId(origin) { return origin != null && EXTENSION_ORIGIN.test(origin) ? `local:${origin}` : null; }
  ```
- 分析：没设 `CITEMINE_AUTH_TOKEN` 时，任何 `chrome-extension://<32 位 a-p>` 来源都会得到连接器身份，而不只是 CiteMine 的扩展。浏览器里装的任何其他扩展，只要有 `127.0.0.1` 的主机权限，就可以：
  1. `POST /next` 抢任务；
  2. 用任务的 lease 调 `/upload`、`/html`，回传任意内容；
  3. 调 `/request`、`/libraries`、`/jobs/:id`。
  后端对 PDF 只校验 `%PDF-` 魔数，以及“回执自己声称的 DOI”与任务 DOI 是否相等（`Bridge.ts:521-530`，回执缺 DOI 时直接跳过）。因此伪造内容会以任务的 DOI 与元数据入库。网页脚本做不到这点，因为 `Origin` 无法伪造；但恶意或被入侵的扩展可以。扩展 ID 无法固定：manifest 没有 `key`，开发者模式加载的 ID 随路径而变。这是 830fcfd4 有意放开的便利，但文档没有评估这个威胁。
- 建议：免配对只放行只读的 `/status`。`/next`、`/upload`、`/html`、`/failure`、`/request` 在本机模式下也要求配对。或者设置页展示首次出现的扩展来源，由用户确认后才受理。
- 置信度：中。取决于“同机其他恶意扩展”是否在威胁模型内。

### [CON-02] P2 · A · `browser-connector.json` 非原子写入，且模块加载时解析失败会让守护进程起不来

- 位置：`src/Services/BrowserConnector/Bridge.ts:60-63`、`126-128`
- 证据：
  ```ts
  const connectors: ConnectorEntry[] = existsSync(credentialsPath)
    ? connectorStoreSchema.parse(JSON.parse(readFileSync(credentialsPath, "utf8"))).connectors : [];
  function saveConnectors() { writeFileSync(credentialsPath, JSON.stringify({ connectors }), { mode: 0o600 }); }
  ```
- 分析：`writeFileSync` 直接覆写目标文件。写到一半崩溃、断电或磁盘满，会留下被截断的 JSON。下次启动时，`Bridge.ts` 被 `Routes/BrowserConnector.ts`、`App.ts` 导入，`JSON.parse` 或 `parse` 抛出异常，整个守护进程无法启动。`Download.ts:writeChecked` 已经用了“写 tmp 再 rename”的做法，这里没有照做。`mode: 0o600` 也只在文件新建时生效。
- 建议：写 `.tmp` 后 `renameSync`。读取失败时 `log.warn` 并按“无配对”继续，让用户重新配对，不要让进程退出。
- 置信度：高。

### [CON-03] P2 · C/A · `/pair` 的 `catch {}` 把所有异常都当成“配对码错误”，不记日志

- 位置：`src/Routes/BrowserConnector.ts:75-83`、`src/Services/BrowserConnector/Bridge.ts:239-256`
- 证据：
  ```ts
  try { return c.json(pairConnector(code, ...)); }
  catch { throw new HTTPException(403, { message: "Pairing code incorrect or expired" }); }
  ```
- 分析：`pairConnector` 里 `saveConnectors()`（写盘）失败时，比如 ENOSPC 或权限错误，用户看到的是“配对码错误或已过期”，日志里什么都没有，违反“禁止空 catch / 吞错”。更糟的是，`connectors.push(entry)` 在 `saveConnectors()` 之前执行。写盘失败后，内存里留着一条客户端从未拿到 token 的条目，直到重启。
- 建议：只捕获配对码校验失败，用专门的错误类型区分，其余异常按 500 `log.error` 抛出。先落盘，成功后再 `push`，或者失败时回滚。
- 置信度：高。

### [CON-04] P2 · A · 重启下载时新作业与仍在收尾的旧作业并行，共用 `.part` 与进度计数

- 位置：`src/Lib/LocalModels/Download.ts:139-155`（重启）、`248-260`（等待循环）、`72-76`（模块级状态）
- 证据：
  ```ts
  if (running != null) {
    const prev = running; const abort = currentAbort;
    running = null; currentAbort = null; endpointInUse = null;
    abort?.abort(...);
    void prev.finally(() => { startLocalModelDownload(); });
  ```
- 分析：`restartLocalModelDownload` 先把 `running` 置空，再 `abort()`，等旧作业结束才启动新作业。在这个空档（abort 传播到 `pipeline` 与 `reader`，通常是毫秒到秒级）里，任何调用 `startLocalModelDownload()` 的地方都会立即起一个新作业。有两个调用方：
  1. 提取端的等待循环 `extractionModelsReady`，每 500 ms 查一次，看到 `running == null` 就启动（`Download.ts:251-257`）。
  2. `POST /api/local-models` 与引导页。
  触发路径：首次使用时 PDF 正在等模型，用户在设置里保存了网络代理，`saveNetwork` 随即调用 `restartLocalModelDownload`。结果是：
  - 新作业读 `sizeOf(part)` 并计算哈希时，旧作业可能还在往同一个 `.part` 追加，最终哈希不符，删掉重下。
  - 旧作业继续 `receivedBytes += ...`，污染新作业刚重置的模块级计数，进度显示错乱。
  - `endpointInUse` 同样被两边改写。
  数据正确性由 sha256 兜底，不会损坏，但会白白重下，进度条也不对。
- 建议：重启时不要提前置空 `running`。用一个 `restarting` 标志，让等待循环与 `start` 在旧作业结算前不起新作业；或者把 `receivedBytes`、`endpointInUse` 绑定到作业对象，用“作业代号”丢弃过期作业的写入。
- 置信度：中。竞态窗口已确认，实际命中概率取决于 abort 传播耗时。

### [CON-05] P2 · A · Subdomain 代理的反向还原把主机名里的 `-` 全部还原成 `.`（扩展与后端同一缺陷）

- 位置：`src/Lib/Acquisition/EzProxy.ts:86-91`、`extensions/citemine-connector/connectorCore.js:160-165`
- 证据：本机用 `vm` 加载 `wengineCipher.js` 与 `connectorCore.js`，配置 `{kind:"subdomain", host:"webvpn.bjmu.edu.cn"}`：
  ```
  https://www-thieme-connect-de-443.webvpn.bjmu.edu.cn/a/b => https://www.thieme.connect.de/a/b
  https://api-my-site-example-org-443.webvpn.bjmu.edu.cn/x => https://api.my.site.example.org/x
  ```
- 分析：`PROXY_PUBLISHERS` 包含 `thieme-connect.de`。改写时 `.` 与原有的 `-` 都变成 `-`，还原时只能全部变回 `.`，这是有损映射。后果：
  - 扩展 `sameArticleUrl` / `matchesArticle` 比较 `x.hostname`，任务里是真实的 `www.thieme-connect.de`，页面还原出的是 `www.thieme.connect.de`，两边不等。没有 DOI 元数据的页面会被判为“DOI 不匹配”。
  - 后端 `Html.ts:30-35` 的 origin 比较失败，返回 `null`，HTML 路径白做。
  - `Bridge.ts:539` 把错误主机的 URL 当作 `landingPageUrl` 存入文献库。
  - 任何带连字符的 CDN 主机也会还原错，如 `static-content.springer.com`。
  `scripts/test-browser-connector.ts` 的 subdomain 用例只有 `www.nature.com`，所以测不出来。
- 建议：不要靠反推做身份比较。比较时把任务里的真实 URL 用同一代理正向改写，再与页面 URL 比对（正向映射是确定的）。回执里的 `articleUrl` 也应该使用任务的真实 URL，而不是还原后的 URL。同时给这个用例加连字符样例。
- 置信度：高（已实测）。影响范围限于 `subdomain` 类型的预设。

### [CON-06] P2 · B · HTML 快照上传没有次数上限，仅按哈希去重

- 位置：`extensions/citemine-connector/publisherSession.js:57-86`、`background.js:202-226`
- 证据：
  ```js
  // publisherSession.articlePage：每秒一轮，最多 120 s
  article = await bounded(() => inspect(tab.id, signal, task.acceptHtml === true), 5000, signal);
  ... await tryHtml(task, article, article.html, signal, report)
  // tryHtml：仅在哈希重复时跳过
  if (task.checkedHtml.has(hash)) return false;
  ```
- 分析：`acceptHtml` 对所有导入都为真。等待登录或验证的页面，DOM 只要有随时间变化的内容（广告、nonce、横幅、SPA 状态），每秒就产生一个新哈希，向 `/html` 上传最多 8 MB 的快照。服务端每次都会同步执行 `linkedom` 解析（`Html.ts:19`）、Defuddle 提取与词数校验，返回 `no_qualifying_body`。一个任务最长 120 轮，最多 6 个任务并行，守护进程事件循环会被反复占用。
- 建议：每任务限制 HTML 上传次数（如 3 次）。或者仅在清洗后正文长度明显增长时才重传。
- 置信度：中。取决于出版社页面快照的稳定性。

### [CON-07] P2 · B · PDF 上传在内存里持有两份，最大 100 MB ×2 ×并行任务数

- 位置：`src/Routes/BrowserConnector.ts:139-158`、`Bridge.ts:518-535`
- 证据：
  ```ts
  const parts: Uint8Array[] = []; ... parts.push(value);
  await acceptBrowserPdf(id, lease, Buffer.concat(parts), receipt);   // 再 writeFile(temporary, bytes)
  ```
- 分析：所有分块存进 `parts`，再 `Buffer.concat` 成第二份，最后整块 `writeFile`。单个上传峰值约 200 MB。每个连接器最多同时跑 `MAX_RUNNING = 6` 个任务，多连接器时更多，峰值约 1.2 GB 以上。与“管线流式衔接”原则不符。
- 建议：边读边写到 `savePath.<id>.part`，同时累计字节数与前 5 字节做 `%PDF-` 校验；超限就中止并删除临时文件，成功后 `rename`。
- 置信度：高。

### [CON-08] P2 · C · Route 内联定义 schema，并用了类型断言；回执与目标 schema 放在 Service 里

- 位置：`src/Routes/BrowserConnector.ts:76`、`102`、`108-118`、`126`、`139`；`Bridge.ts:17-23`、`41-55`；`Imports.ts:65`
- 证据：
  ```ts
  const { code } = z.object({ code: z.string().max(100) }).parse(await c.req.json());   // :76
  const leaseSchema = z.object({ id: z.string(), lease: z.string() });                    // :102
  const reader = (c.req.raw.body as ReadableStream<Uint8Array> | null)?.getReader();      // :139
  ```
- 分析：规范要求 Route 用 `zValidator` 引用 `Types/` 的 schema，handler 里零 `as`，不在 Route 内重新定义 schema。这里 `/pair`、`/heartbeat`、`/failure`、`/upload` 都是手写 `.parse(await c.req.json())`，schema 内联。`/upload` 与 `/html` 的 query 与 header 也是手动解析。`Types/BrowserConnector.ts` 已存在，却只有 `connectorPairingsActionSchema`。`heartbeat` 的 `phase` 枚举与 `Bridge.ts` 的 `WAITING_ON_PERSON` 字符串集合各自维护，没有共享类型。`Imports.ts:65` 用 `as NonNullable<ReturnType<typeof jobs.get>>` 伪造一个缺字段的对象。
- 建议：把 `targetSchema`、`receiptSchema`、`leaseSchema`、`phaseSchema`、`pairBodySchema` 移到 `Types/BrowserConnector.ts`，用 `zValidator("json"|"query", ...)`。`WAITING_ON_PERSON` 从 `phaseSchema` 派生。给 `jobs` 定义显式的 job 类型，取代那处 `as`。
- 置信度：高。

### [CON-09] P2 · A · 6 个常驻长轮询可能占满 Chrome 对同一主机的 6 条并发连接

- 位置：`extensions/citemine-connector/background.js:4`、`566-584`；`src/Routes/BrowserConnector.ts:85-100`
- 证据：`MAX_WORKERS = 6`，每个 worker 循环 `post("/next", {})`，服务端每次最长挂 15 s（`Bridge.ts:355`），并设置 `Connection: close`。
- 分析：Chrome 对 HTTP/1.1 的同主机并发连接上限是 6（回环的 `http://127.0.0.1:3000` 就是 HTTP/1.1）。空闲时 6 个 worker 全在长轮询，占满所有连接。此时弹窗发出的 `/status`、`/libraries` 与任务回传请求，要排队等到某个轮询返回，最多约 15 s。有任务在跑时，每个在跑的任务让出一个 worker，才有空闲连接给心跳与上传。
- 建议：先实测空闲时从弹窗发 `/status` 的延迟。若确认，把常驻轮询者降到 `MAX_WORKERS - 1` 或 3，或者空闲时只保留 1 个轮询，有任务再补 worker。
- 置信度：低。需要实测验证，我没有运行扩展。

### [CON-10] P2 · A · DOI 回退取页面里第一个 `doi.org/10.` 链接，可能是参考文献或相关文章的 DOI

- 位置：`extensions/citemine-connector/background.js:70-77`、`articleParser.mjs:40-46`
- 证据：
  ```js
  document.querySelector('a[href*="doi.org/10."]')?.getAttribute("href")?.split("doi.org/")[1],
  ```
- 分析：页面缺少 `citation_doi` 与 `dc.identifier` 时，取 DOM 中第一个 DOI 链接。若它是参考文献或相关文章，弹窗保存会把错误的 DOI 当作该论文的身份：
  - `Imports.ts:74-87` 若该 DOI 已在库内，会走 `duplicate`，把另一篇论文加入目标库，报告“已保存”，真正的这篇没有保存；
  - 否则 PDF 内容与 DOI 元数据（`resolveMetadataByDoi`）错配。
  同一段逻辑在 `background.js:readArticle` 与 `articleParser.mjs:parseArticle` 各有一份，且没有一致性测试。`readArticle` 要经 `executeScript` 序列化，无法直接复用模块，可以接受，但需要测试保障。
- 建议：回退链接只在其文本或 `rel`/`data-` 属性明确标注“DOI”且位于文章头部容器内时才采用。或者弹窗保存没有元数据 DOI 时不带 DOI，由后端按 PDF 内容解析。给两份实现加同一组 HTML 样例比对。
- 置信度：低到中。取决于缺少元数据的页面占比。

### [CON-11] P3 · D(原则 5/20) · 扩展与后端的代理还原是两份实现，一致性测试没有接入任何自动流程

- 位置：`scripts/test-browser-connector.ts:205-243`、`package.json`、`.github/workflows/`
- 证据：`package.json` 的 `scripts` 里没有该测试，`.github/workflows` 与 `.circleci` 里也找不到 `test-browser-connector`。测试文件头注释写的是手动命令 `node --import tsx --experimental-test-module-mocks --test ...`。
- 分析：两份实现是有意为之，扩展无法导入后端代码，这在 `EzProxy.ts` 与 `connectorCore.js` 的头注释里已说明。但保障分叉的测试只能靠手动运行，而且用例集没有覆盖 CON-05 的连字符情形。另有已观察到的细小差异：后端 `decryptWengineHost` 不要求结果含 `.`，扩展要求含 `.`。
- 建议：加一个 `yarn test:connector` 脚本并纳入 CI。用例集加入含连字符的主机、非默认端口、`login.<网关>` 这类主机。
- 置信度：高。

### [CON-12] P3 · A · 导入记录上限 500 只清理超过 24 小时的记录，达到上限后新保存一律失败

- 位置：`src/Services/BrowserConnector/Imports.ts:50-54`
- 证据：
  ```ts
  for (const [id, job] of jobs) if (Date.now() - job.createdAt > 86400000 && !["downloading","ingesting"].includes(job.state)) jobs.delete(id);
  if (jobs.size >= 500) throw new Error("Import history is full; restart CiteMine after pending tasks finish");
  ```
- 分析：24 小时内完成了 500 个导入后，`/request` 一律抛错，只能重启。弹窗保存一天到不了这个量，但通过设置页或脚本批量调用时可以。报错文案也要求用户重启，处理方式不合理。
- 建议：达到上限时先淘汰最早的已完成记录，只有 500 条全是进行中才拒绝。
- 置信度：高。

### [CON-13] P3 · A · `repairCorruptedModelGroup` 在 `await` 前后读写 `.checked.json`，会覆盖并发下载写入的标记

- 位置：`src/Lib/LocalModels/Download.ts:201-233`
- 证据：先 `const checked = readChecked(location)`，循环中 `await fileSha256(dest)`（数百 MB 的哈希耗时），最后 `writeChecked(location, checked)`。
- 分析：哈希期间，下载作业可能给别的文件写入了已校验记录。修复函数随后用旧快照整体覆盖，这些文件被判为“未校验”，下次启动或状态读取时被当作缺失，要重新下载（`fetchOnce` 不会复用已存在的 `dest`）。触发条件：在一个组下载期间，另一组的 ONNX 加载失败。
- 建议：修复函数在写回前重新 `readChecked`，仅删除自己负责的键；或者让所有 `.checked.json` 读改写都走同步段。
- 置信度：中。

### [CON-14] P3 · C · 死代码与误导性注释

- 位置：
  - `src/Lib/LocalModels/Download.ts:236-242`：`clearModelRepairCooldownForTest`、`stopLocalModelDownloadForTest`。全仓库 grep 没有任何调用方，后端又没有单元测试。
  - `src/Routes/BrowserConnector.ts:85-92`：`GET /next`。注释说“Chromium 可能在扩展 GET 上省略 Origin”，但 `authenticateConnector(token, undefined)` 在 `origin == null` 时返回 `null`，`localConnectorId(undefined)` 也为 `null`，没有 Origin 的 GET 恒得 403。扩展只用 `POST /next`。
  - `extensions/citemine-connector/background.js:573`：`chrome.storage.local.set({ connectionError })`。全扩展只有这一处写入，`popup.js` 与 `popup.html` 都没有读取，错误等于被吞掉。
- 建议：删除前两项。对第三项，要么在弹窗展示，要么删掉写入。`docs/api-endpoints.md:114` 的 `GET|POST` 同步改。
- 置信度：高。

### [CON-15] P3 · A/C · 扩展心跳失败或超时会静默中止整个任务，上报的错误原因是 “signal is aborted without reason”

- 位置：`extensions/citemine-connector/background.js:503-512`、`559`
- 证据：
  ```js
  const timeout = setTimeout(() => controller.abort(), ...);
  ... post("/heartbeat", ...).then((r) => { if (!r.active) controller.abort(); }).catch(() => controller.abort()),
  ```
- 分析：一次心跳请求失败（网络抖动、守护进程短暂繁忙）就会中止进行中的下载。`abort()` 没有带原因，错误被丢弃。随后 `/failure` 上报的是 `signal is aborted without reason`，设置页与日志里看不出原因。
- 建议：心跳连续失败 2 到 3 次再中止；`abort(new Error("lost contact with CiteMine: " + e.message))`；任务超时也带上原因。
- 置信度：高。

### [CON-16] P3 · A/安全 · 扩展权限偏宽：`http://*/*` 没有代码路径需要

- 位置：`extensions/citemine-connector/manifest.json:14-17`
- 证据：`"host_permissions": ["http://*/*", "https://*/*"]`。`validateRemoteUrl` 只接受公网 HTTPS（`connectorCore.js:11-16`），后端 `httpsTarget` 把 `http://` 升级为 `https://`（`Bridge.ts:382-389`）。扩展访问明文 HTTP 的唯一场景是本机守护进程 `http://127.0.0.1:端口`（`normalizeServerUrl`）。
- 分析：`cookies`、`scripting`、`declarativeNetRequestWithHostAccess` 加上 `http://*/*`，让扩展对所有明文站点的 cookie 与页面都有权限，且没有代码需要。`https://*/*` 是必须的，因为出版社与代理主机任意。另外 `attachmentMonitor.html` 对 `https://*/*` 公开为 web_accessible_resource，任意网页可以探测扩展是否已安装。它是 DNR 重定向到扩展页面所必需的，属于可接受的取舍，列在这里备查。
- 建议：把 `http://*/*` 缩为 `http://127.0.0.1/*` 与 `http://localhost/*`。需要实测本机 CORS 路径在缩权后仍可用。
- 置信度：中。

## 已检查未发现问题的方面

- 浏览器来源校验：`Origin` 由浏览器强制设置，网页脚本无法伪造。非 GET 的跨站请求被 `localServerSecurity` 的 `sec-fetch-site` 与 Origin 白名单挡住，`Origin: null` 也无法通过 `isAllowedCorsOrigin`。`/pairing` 与 `/pairings` 只接受管理员身份，已配对的扩展不能签发或撤销配对。
- 已配对模式：token 与来源绑定（`authenticateConnector`），`timingSafeEqual` 用法正确。配对码 6 字节随机、5 分钟有效，成功即作废。重新配对会替换旧条目并结束其持有的任务。
- 扩展消息通道：`runtime.onMessage` 校验 `sender.id`，且没有 `externally_connectable`。验证窗口的监听器同时校验 `sender.tab.id`，成功 URL 再经 `validateRemoteUrl`。
- 回传内容：PDF 校验大小与 `%PDF-` 魔数，HTML 在服务端重新解析、比对 DOI 与 URL、做正文资格检查，扩展侧也对 HTML 做了 script/表单清洗。上传体积在流式读取时限制，超限会取消。两条路径都先写 `.part` 再 `rename`，失败会清理。
- 默认兜底（原则 17）：`browser_extension` 不在默认下载提供方列表里（`DefaultSettings.ts:96` 只有 `fetch`），`DownloadStep` 把它放在其他来源之后。
- 取消信号：`downloadUsingBrowser` 的 `abort` 监听注册与 `finish` 摘除成对。`nextBrowserTask` 的 abort 监听与定时器、唤醒回调都会清理。模型下载的 `withRetry` 传了 `shouldRetry` 并排除 `AbortError`，作业信号贯穿到 `http.fetch`、`reader` 与 `pipeline`。
- 模型下载：来源顺序是 HF、ModelScope、hf-mirror（`HF_ENDPOINT` 独占覆写）。进程内重复触发由 `running` 守卫。`.part` 文件名带 sha256 前 12 位，换版本不会续传旧文件。续传支持 `206`，服务器忽略 `Range` 返回 `200` 时从头写，`416` 会重下。哈希与长度在 `rename` 前校验，不符就删除。磁盘空间有预检。连接阶段 10 秒超时、30 秒无数据断开。
- EzProxy 与 Wengine 的加解密实现：后端 `node:crypto` 与扩展 `aes-js` 的编码逻辑按代码阅读一致（测试文件里有向量比对，我没有运行它），自定义 key/iv 与非默认端口路径看起来正确。
- 信任边界假设：扩展信任用户自己配对的守护进程，远程服务器可指定 `tabId` 读取同一浏览器内页面，前提是服务端本身可信。没有把它当缺陷列出。
- 未检查：Windows 与 Linux 上 `renameSync` 覆盖行为、多个守护进程共享同一数据目录时的下载竞态、真实浏览器中的连接数表现。
