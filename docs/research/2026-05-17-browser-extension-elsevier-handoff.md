# Elsevier ScienceDirect Browser Extension PDF Download — 完整调研记录

> 日期：2026-05-17
> 状态：**已解决**
> 耗时：约 8 小时（含多次失败迭代）
> 前置依赖：`docs/plans/2026-04-24-browser-download-design.md`（v4/v5 PoC，7 出版商中 Elsevier/T&F 未突破）

## 1. 目标

通过 Chrome MV3 浏览器扩展从 Elsevier ScienceDirect 下载 PDF。用户有机构订阅（中国药科大学），手动在浏览器中可正常下载。Zotero Connector 也能在同一浏览器、同一 IP 稳定下载。

## 2. 最终结果

**成功**。冷启动（无已打开文章页）28 秒完成 PDF 下载，3,008,010 bytes。

```
14:09:28 自动打开文章页
14:09:43 从 DOM 提取带 md5+pid 的 authenticated PDF URL（等 15s JS 渲染）
14:09:43 SW fetch → text/html（Akamai challenge，预期内）
14:09:48 iframe bypass → 5s 超时（Chrome CSP bug，预期内）
14:09:48 popup bypass → 打开可见窗口
14:09:55 popup challenge 通过 → DNR 捕获 pdf.sciencedirectassets.com 真实 URL
14:09:56 re-fetch → status=200 type=application/pdf → 3,008,010 bytes ✓
```

## 3. 根因

**裸 PDF URL（`pdfft?isDTMRedir=true&download=true`）会被 Akamai 直接拒绝，返回 CPE00001（Content Protection Error）。CPE00001 本质等价于 HTTP 400（Bad Request），不是 IP 封禁——同一 IP 上 Zotero 每次成功，我们每次失败。必须从页面 DOM 提取带 `md5` + `pid` session token 的 URL 才能通过。**

这些参数由 ScienceDirect 前端 JS 动态生成（约需 15 秒渲染），嵌入在下载按钮的 `href` 中。Akamai 通过这些参数验证请求来自合法的页面交互。这也是 Zotero Translator 机制存在的意义——不只是提取 metadata，还要提取 session-authenticated 下载链接。

用户在页面 Console 中验证的对比：
```javascript
// 页面下载按钮的 href（带 session token）:
// https://www.sciencedirect.com/.../pdfft?md5=696d08f4f2a61db8eeaae2f31503606d&pid=1-s2.0-S1742706119300133-main.pdf
//
// 我们之前一直用的 URL（无 session token）:
// https://www.sciencedirect.com/.../pdfft?isDTMRedir=true&download=true
```

选择器路径：`#article > div > div.content-details-actions > div > a`

## 4. 失败的尝试（按时间顺序，含日志和推理过程）

### 4.1 Playwright 自动化浏览器

**时间**：session 开始

**思路**：用 Playwright 启动带持久化 cookie 的 Chromium，用户登录后自动测试。

**做法**：`chromium.launchPersistentContext(userDataDir, { headless: false })`，写测试脚本依次访问 5 个出版商。

**结果**：所有出版商都返回 403 或 challenge 页面。Springer 返回 404（URL 错误）。

```
[✗ NOT-PDF] springer-baseline: 0KB type=application/octet-stream method=sw status=404
[✗ NOT-PDF] elsevier-cs-1: 812KB type=text/html method=content-script status=403
[✗ NOT-PDF] tandf-cs-1: 6KB type=text/html method=content-script status=403
```

**分析**：Playwright 的 Chromium 被 Cloudflare/Akamai 检测为自动化浏览器。用户反馈"连 Google 都被拦了"。

**尝试修复**：
1. `channel: 'chrome'` 改用系统 Chrome → Chrome 137+ 移除了 `--load-extension` 命令行参数，扩展加载不了
2. `ignoreDefaultArgs: ['--enable-automation']` + `--disable-blink-features=AutomationControlled` → 扩展仍然加载不了
3. 参考上次 session (66e43587)：Patchright + `channel: 'chrome'` 也不行（已知 bug [patchright-python#77](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright-python/issues/77)）

**教训**：自动化浏览器这条路在 Chrome 137+ 上走不通。上次 session（2026-04-24）已得出结论：必须用用户真实浏览器 + 手动加载扩展。今天浪费了时间重新发现这个结论——应该先查历史对话。

### 4.2 换用真实浏览器 + 手动加载扩展

**时间**：放弃 Playwright 后

**做法**：daemon 单独运行（`run-poc-v6-launch.ts`），用户在 Edge 的 `edge://extensions` 中手动加载 `scripts/extension-poc/extension/` 目录。

**结果**：扩展加载成功，WS 连接建立。

```
✓ extension connected via WS
```

**后续所有测试都基于这个模式**。

### 4.3 SW fetch + DNR Referer/Sec-Fetch 注入

**思路**：延续 v5 的方案，从 Service Worker 发 `fetch()` + 用 DNR 注入 header。

**结果**：Springer 成功（3,524 KB PDF），Elsevier 返回 403。

```
[✓ PDF] springer-sw: 3524KB type=application/pdf method=sw status=200
[✗ NOT-PDF] elsevier-cs-1: 816KB type=text/html method=content-script status=403
```

**Elsevier 的 403 响应是完整的 ScienceDirect HTML 页面**（816KB），包含 Akamai 错误信息 "There was a problem providing the content you requested"。

### 4.4 Content Script fetch（MAIN world, `chrome.scripting.executeScript`）

**思路**：在用户文章页 tab 的页面上下文中执行 `fetch(pdfUrl)`。

**结果**：Elsevier 返回 52KB JS challenge HTML（status 200），T&F 返回 200 但是 access denial 页面。

```
[✗ NOT-PDF] elsevier-cs-1: 51KB type=text/html method=content-script status=200
[✗ NOT-PDF] tandf-cs-1: 200KB type=text/html method=content-script status=200
```

**T&F 的进展**：CF challenge 被真实浏览器通过了（status 200 而非 403），但返回的是 "not-logged-in" 页面（`isAuthenticated: false`），因为用户学校没订阅这本期刊。

**Elsevier 的 52KB**：是 Akamai 的 JS crypto challenge 页面（AES-CBC + SHA-256），需要浏览器执行后自动跳转。`fetch()` 只拿到 HTML 源码，不执行 JS。

### 4.5 chrome.windows.create / chrome.tabs.update 直接导航

**思路**：用 Chrome 扩展 API 直接打开 PDF URL 到一个新 tab/window。

**结果**：CPE00001——IP Address: 123.100.137.61。

**当时的假设**："扩展 API 发起的导航被 Akamai 检测。"

**后来发现**：主要是 IP 被之前多次异常请求触发封禁 + URL 不含 md5+pid。

### 4.6 用户换 IP 后重新测试

**时间**：用户确认手动访问 ScienceDirect 正常后

**做法**：换 IP 后再次测试 popup 方案。

**结果**：Akamai challenge 全部通过（CF Turnstile → CF 二次验证 → Akamai crasolve），但 `crasolve` URL 返回 CPE00001。

**关键日志**（popup 窗口内的导航跟踪）：
```
TAB NAV [912865878]: url changed → .../pdfft?isDTMRedir=true&download=true
TAB NAV [912865878]: url changed → .../pdfft?isDTMRedir=true&download=true&__cf_chl_rt_tk=s...
TAB COMPLETE [912865878]: .../pdfft?isDTMRedir=true&download=true
TAB NAV [912865878]: url changed → .../pdfft?isDTMRedir=true&download=true&__cf_chl_tk=slUY...
TAB COMPLETE [912865878]: .../pdfft?isDTMRedir=true&download=true&__cf_chl_tk=slUY...
TAB NAV [912865878]: url changed → .../pdfft?crasolve=1&r=9fd2bc8a48713640&ts=1779022107455
TAB COMPLETE [912865878]: .../pdfft?crasolve=1&r=...  ← 这里显示 CPE00001
```

**重要观察**：三层 challenge（CF Turnstile、CF 验证、Akamai JS crypto）全部通过了。问题出在最终的 `crasolve` 验证环节。

**当时的错误假设**："IP 累积太多异常请求被标记。" → 这个假设导致多次无意义的换 IP 操作。

**用户纠正**："IP一直都没被标记，zotero每次都可以保存。" —— 同一 IP、同一浏览器、同一时间，Zotero 成功我们失败。**CPE00001 不是 IP 封禁，是请求级拒绝（等价于 HTTP 400），因为 URL 缺少 md5+pid session token。** 这个认知修正是整个调试过程的转折点。

### 4.7 chrome.downloads.download() API

**思路**：让浏览器的下载管理器发起请求（等价于用户点击下载链接）。

**结果**：下载到 52KB .htm 文件（challenge HTML）。

```
[✗ NOT-PDF] elsevier-dl-1: 52KB method=download-api file=pdfft.htm
```

**原因**：`chrome.downloads.download()` 直接保存服务器返回的内容，不执行 JavaScript。Akamai 的 JS crypto challenge 需要浏览器渲染执行。

### 4.8 Extension monitor page + window.location.href（Zotero pattern）

**思路**：仿 Zotero 的方法——打开 popup 窗口加载扩展 monitor 页面，monitor 页面通过 `window.location.href = pdfUrl` 发起导航（页面自身导航而非扩展 API 导航）。设置 DNR `responseHeaders` 规则拦截 PDF 响应。

**结果**：和 4.6 一样，challenge 通过但 crasolve 返回 CPE00001。

### 4.9 Hidden iframe 注入到 ScienceDirect tab

**思路**：在用户已有的 ScienceDirect tab 中注入隐藏 iframe（同源 sub_frame），iframe 导航到 PDF URL。

**结果**：`chrome.scripting.executeScript` 永远不返回（promise 不 resolve 也不 reject）。

**服务日志**：
```
[elsevier-nav-1] using tab 912865698 (https://www.sciencedirect.com/)
DNR attachment redirect rule 52528 set for tab 912865698
iframe: injecting into tab 912865698...
← 之后无任何输出，5s/60s 后超时
```

**根因**：这是 Chrome 的已知 bug（[GoogleChrome/chrome-extensions-samples#715](https://github.com/GoogleChrome/chrome-extensions-samples/issues/715)）——`chrome.scripting.executeScript` 在 CSP 严格的页面（ScienceDirect 有多层 CSP）上 hang，callback 永远不被调用。搜索 "chrome.scripting.executeScript hangs MV3 service worker sciencedirect CSP" 找到此 issue。

### 4.10 导航级 header 注入（Cookie + Referer + Sec-Fetch-*）

**思路**：给 popup 的 main_frame/sub_frame 导航也加 DNR `modifyHeaders` 规则，注入 Cookie、Referer、Sec-Fetch-* header。

**做法**：新增 `addNavigationHeaderRule()` 函数，为目标 tab 的所有 sciencedirect 请求注入完整 header 集。

**结果**：更糟——之前至少 challenge 能通过，加了 header 注入后连 challenge 都不过了。

**Codex review（第一次 /codex-review）发现根因**：
> "Most likely cause of CPE00001 is #1-#5 together, especially #2: Akamai challenge sets/updates anti-bot cookies during navigation. Your nav DNR rule pins Cookie to a pre-challenge snapshot (set), so post-challenge cookies are not sent on redirect requests."

具体问题：
1. `operation: 'set'` 把 Cookie 固定为 challenge 前的快照 → challenge 新设的 cookie 无法发送到后续请求
2. 强制 `Sec-Fetch-Site: same-origin` 但实际是从 `chrome-extension://` 发起的跨站导航 → header 指纹矛盾
3. Zotero **不对导航请求注入任何 header** → 只对 SW fetch（xmlhttprequest）注入

**教训**：不要在不理解 Zotero 做法的情况下"改进"。Zotero 不做的事有其原因。导航请求的 cookie/header 应该让浏览器自然处理。

### 4.11 错误处理导致 fallback 链断裂

**问题**：删掉导航 header 注入后，测试发现 popup fallback 从不执行——日志在 iframe 超时后就停了。

**SW console 日志**：
```
DNR attachment redirect rule 51601 set for tab 912865698
← 之后无 "monitor iframe injected" 日志
← 5s 后：
Uncaught (in promise) Error: attachment monitor timed out after 5000ms
← popup fallback 从未执行
```

**Codex 诊断（第二次 /codex-review）**：
> 1. `waitForMonitorSuccess()` 的 Promise 在 `executeScript` 前创建。`executeScript` hang 时，waiter promise 的 5s timeout reject 无人 await → `Uncaught (in promise)`。
> 2. `executeScript` 本身可能 hang（CSP bug），需要 timeout 包裹。
> 3. `sender.tab.id` 检查过严——extension page frame 的 `sender.tab` 可能 undefined。

Codex 提供了 `withTimeout()` helper 和 relaxed sender check 的修复代码。

**修复后**：iframe 3s 超时 → 正确报错 → fallback 到 popup。但 popup 仍然 CPE00001。

### 4.12 always-on webRequest debug listener 的副作用

**背景**：为了调试，加了 `chrome.webRequest.onBeforeSendHeaders` 监听器打印所有 sciencedirect 请求的 header。

```javascript
chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => { ... },
  { urls: ['*://*.sciencedirect.com/*'] },
  ['requestHeaders', 'extraHeaders']  // ← 关键：extraHeaders 模式
);
```

**Codex 指出**（第三次 /codex-review）：`extraHeaders` 模式会改变 Chrome 对该扩展的 header 处理路径。Zotero 在 bot bypass 流程中没有任何 `webRequest` 监听器。已删除。

### 4.13 Zotero 一直成功但我们一直失败——用户的关键提示

**用户原话**："IP一直都没被标记，zotero每次都可以保存"、"是你手上没有源码？明明有源码照抄就行了的，非要搞得和逆向一样"

**反思**：之前一直在猜测差异（IP 累积、header 差异、cookie 分区等），而不是逐行对照 Zotero 源码。源码就在 `docs/research/refs/zotero-connectors/` 中。

### 4.14 Zotero Translator 的作用——最终突破

**用户提示**："Translator扮演什么作用？我们的流程和这个相比是不是差了几步？"

**从 Zotero translators 仓库 clone 并阅读 `ScienceDirect.js`**：

Translator 在 content script 中运行，`getPDFLink(doc)` 函数按优先级尝试 5 种方法从 DOM 提取 PDF URL：

```javascript
// 方法 A: #pdfLink 元素的 href
var pdfURL = attr(doc, '#pdfLink', 'href');

// 方法 B: citation_pdf_url meta tag
if (!pdfURL) pdfURL = attr(doc, '[name="citation_pdf_url"]', 'content');

// 方法 C: 点击 Download PDF 按钮，读取下拉菜单
pdfLink.click();
intermediateURL = attr(doc, '.PdfDropDownMenu a', 'href');

// 方法 D: 解析页面内嵌 JSON → 构造含 md5+pid 的 URL
let urlMetadata = json.article.pdfDownload.urlMetadata;
pdfURL = `/${path}/${pii}${pdfExtension}?md5=${md5}&pid=${pid}`;

// 方法 E (最后手段): canonical URL + suffix
pdfURL = attr(doc, 'link[rel="canonical"]', 'href') + '/pdfft?download=true';
```

**验证**：让用户在文章页 Console 执行：
```javascript
document.querySelector('link[rel="canonical"]')?.href
// → 'https://www.sciencedirect.com/science/article/pii/S1742706119300133'
// 但实际 PDF 链接（从下载按钮提取）是：
// https://www.sciencedirect.com/.../pdfft?md5=696d08f4f2a61db8eeaae2f31503606d&pid=1-s2.0-S1742706119300133-main.pdf
```

**区别一目了然**：
- 有 md5+pid → Akamai 认为合法 → 通过
- 无 md5+pid → Akamai 认为异常 → CPE00001

### 4.15 实现 extractPdfUrlFromPage + 首次成功

**做法**：注入 content script 到文章页 tab，按优先级尝试多种选择器提取带 md5+pid 的 URL。

**首次成功日志**：
```
13:48:24 [elsevier-debug] extracted PDF URL: .../pdfft?md5=48ba573a5f697a21045831bcff3f179e&pid=1-s2.0-S0731708524001390-main.pdf
13:48:24 fetchAttachment: status=200 type=text/html          ← SW fetch 拿到 challenge（预期）
13:48:25 iframe loaded → 5s timeout                           ← CSP bug（预期）
13:48:30 passJSBotDetectionViaWindowPrompt                    ← popup 开始
13:48:33 BrowserAttachmentMonitor: success for tab 912866034  ← DNR 捕获 PDF！
13:48:33 success → https://pdf.sciencedirectassets.com/271442/1-s2.0-S0731708524X00047/1-s2.0-S0731708524001390/main.pdf
13:48:33 re-fetch → status=200 type=application/pdf
13:48:33 [elsevier-debug] got PDF: 2152271 bytes             ← 成功！
```

### 4.16 页面渲染时序问题

**问题**：冷启动时首次提取拿到 `pdfft?download=true`（canonical fallback，无 md5+pid）→ 失败。第二次提取（页面已完全渲染）拿到 md5+pid URL → 成功。

**原因**：下载按钮的 `href`（含 md5+pid）由 JS 动态渲染，约需 15 秒。`link[rel="canonical"]` 在初始 HTML 中就有，`extractPdfUrlFromPage` 会先命中 canonical fallback。

**修复**：`pollForPdfUrl()` 轮询等待 md5+pid URL 出现。canonical fallback 标记为 `__fallback__`，不立即返回，继续等待 JS 渲染。只在 120s 超时后才 fallback。

**修复后冷启动日志**：
```
14:09:28 no publisher tab, opening article page...
14:09:28 pollForPdfUrl: waiting for PDF link with md5+pid (solve CAPTCHA if visible)...
14:09:39 pollForPdfUrl: waiting for PDF link with md5+pid (solve CAPTCHA if visible)...
14:09:43 pollForPdfUrl: found authenticated URL .../pdfft?md5=a5145a9dc6a70c826a3718...
          ← 等了 15 秒，JS 渲染完成
14:09:55 popup bypass success
14:09:56 got PDF: 3,008,010 bytes ✓
```

## 5. 最终实现架构

```
任务到达 (via WebSocket from daemon)
  ↓
processTask()
  ├─ 查找已有出版商 tab（hostname 匹配）
  └─ 没有 → chrome.tabs.create({url: articleUrl, active: true})
     → waitForTabLoad
  ↓
pollForPdfUrl(tabId, fallbackUrl, 120000)
  ├─ 每 2s 注入 content script 提取 PDF URL
  ├─ 优先返回带 md5+pid 的 URL（a[href*="pdfft?md5="]）
  ├─ canonical fallback 标记为 __fallback__，继续等待
  ├─ 如果文章页有 CAPTCHA → 用户在前台 tab 手动解
  └─ 120s 超时后才使用 canonical fallback
  ↓
fetchAttachment(authenticatedUrl, tab)
  ├─ 获取分区 cookie: chrome.cookies.getAll({url, partitionKey: {}})
  ├─ DNR modifyHeaders: cookie(append) — only xmlhttprequest + initiatorDomains
  ├─ fetch(url, {credentials: 'include'})
  │
  ├─ [PDF] → 返回 ArrayBuffer → 上传 daemon → 完成
  │
  └─ [HTML/403] → bot bypass chain
       ├─ passJSBotDetectionViaHiddenIframe(url, tab) [5s]
       │   ├─ 注入 iframe (extension monitor page) 到用户 tab
       │   ├─ BrowserAttachmentMonitor.waitForAttachment()
       │   ├─ DNR responseHeaders: content-type:pdf → redirect to monitor#success=URL
       │   └─ 通常因 CSP bug 超时（预期）
       │
       └─ passJSBotDetectionViaWindowPrompt(url, tab) [60s]
           ├─ 获取屏幕尺寸 → chrome.windows.create({url: monitorUrl, type: 'popup', 80% screen})
           ├─ DNR responseHeaders rule 设置
           ├─ 等 monitor 发 'attachment-monitor-loaded' (success=false)
           ├─ background 发 'redirect-attachment-monitor' 消息给 monitor
           ├─ monitor 执行 window.location.href = pdfUrl ← 关键：页面自身导航
           ├─ Akamai challenge JS 执行 → CF Turnstile → crasolve → redirect 到真 PDF
           ├─ PDF response → DNR 拦截 → redirect to monitor#success=<real_pdf_url>
           ├─ monitor 发 'attachment-monitor-loaded' (success=captured_url)
           ├─ 如果需要 CAPTCHA → 用户在 popup 窗口手动解 (60s 超时)
           └─ 成功后关闭 popup 窗口
  ↓
fetchAttachment(capturedPdfUrl, null, false)  ← re-fetch，不再尝试 bot bypass
  → cookie append → fetch → application/pdf → ArrayBuffer
  ↓
上传到 daemon (POST /upload)
```

## 6. Zotero 完整链路追踪

### 6.1 从用户点击到 PDF（Connector 端）

```
用户在 ScienceDirect 文章页点击 Zotero 图标
  ↓
saveWithTranslator(tab, i, options) [background.js:1100]
  → Zotero.Messaging.sendMessage("translate", [...], tab)
  ↓
ScienceDirect Translator [translators/ScienceDirect.js] 在 content script 中运行
  → detectWeb(doc, url) → "journalArticle"
  → doWeb(doc, url) → processRIS(doc, text)
  → getPDFLink(doc):
  │   ├─ A: attr(doc, '#pdfLink', 'href') → parseIntermediatePDFPage()
  │   ├─ B: attr(doc, '[name="citation_pdf_url"]', 'content')
  │   ├─ C: pdfLink.click() → attr(doc, '.PdfDropDownMenu a', 'href')
  │   ├─ D: JSON.parse(script[type="application/json"]) → urlMetadata → md5+pid
  │   └─ E: canonical + '/pdfft?download=true'
  → item.attachments.push({
      title: 'ScienceDirect Full Text PDF',
      url: pdfURL,               ← 带 md5+pid
      mimeType: 'application/pdf',
      proxy: false
    })
  → _setAttachmentReferer(attachment) [itemSaver.js:593]
  │   同源 → attachment.referrer = document.location.href (文章页完整 URL)
  │   跨域 → attachment.referrer = document.location.origin
  ↓
_saveToZotero(items, ...) [itemSaver.js:106]
  → Zotero.Connector.callMethodWithCookies("saveItems", payload) → 发 metadata 给桌面端
  → saveAttachmentsToZotero(attachmentCallback)
  ↓
_saveAttachmentsToZotero(attachmentCallback) [itemSaver.js:276]
  → 遍历 item.attachments
  → Zotero.ItemSaver.saveAttachmentToZotero(attachment, sessionID)
  ↓
saveAttachmentToZotero(attachment, sessionID, tab) [itemSaver_background.js:88]
  → arrayBuffer = await _fetchAttachment(attachment, tab)
  → Zotero.Connector.callMethod("saveAttachment", ..., arrayBuffer) → 发 PDF binary 给桌面端
  ↓
_fetchAttachment(attachment, tab, attemptBotProtectionBypass=true) [itemSaver_background.js:210]
  │
  ├─ 1. 获取分区 cookie
  │   cookies = await browser.cookies.getAll({url: attachment.url, partitionKey: {}})
  │   cookies = cookies.filter(c => c.partitionKey)  ← 只要有 partitionKey 的
  │   options.headers.Cookie = cookies.map(c => c.name=c.value).join('; ')
  │   options.referrer = attachment.referrer  ← 来自 _setAttachmentReferer
  │
  ├─ 2. HTTP 层 cookie 增强 [http.js:_augmentCfCookie]
  │   cfCookies = await browser.cookies.getAll({url, name: 'cf_clearance', partitionKey: {}})
  │   → append 到 Cookie header
  │
  ├─ 3. DNR header 注入 [http.js:_requestFetch → webRequestIntercept.js:replaceHeadersDNR]
  │   HEADERS_SPECIAL_HANDLING = ['User-Agent', 'Cookie', 'Referer']
  │   → Cookie: operation 'append' (小写 header name，Chrome bug workaround)
  │   → Referer: operation 'set'
  │   → User-Agent: operation 'set' (如果有)
  │   condition: { resourceTypes: ['xmlhttprequest'], initiatorDomains: [ext_hostname] }
  │   ← 注意：只对 xmlhttprequest 生效，不对 main_frame/sub_frame 生效
  │
  ├─ 4. fetch(url, {credentials: 'include'})
  │
  ├─ 5. 检查响应
  │   content-type === application/pdf → return xhr.response ← 成功
  │   content-type !== application/pdf → 进入 bot bypass
  │   status === 404 或 无 tab → throw
  │
  └─ 6. bot bypass
      ├─ _passJSBotDetectionViaHiddenIframe(url, tab) [5s 超时]
      │   ├─ 在用户文章 tab 中注入 iframe (src=extension monitor page)
      │   ├─ BrowserAttachmentMonitor.waitForAttachment(tab.id, url, 5000)
      │   │   ├─ 注册 messageListener + tabRemovedListener
      │   │   ├─ _addDNRRule(tabId, ruleId) — responseHeaders condition (Chrome 128+)
      │   │   │   condition.responseHeaders: [
      │   │   │     {header: 'content-disposition', values: ['*attachment*']},
      │   │   │     {header: 'content-type', values: ['application/pdf*', 'application/epub+zip*']}
      │   │   │   ]
      │   │   │   action: redirect → monitorUrl#success=\\0
      │   │   └─ Promise.race([successPromise, timeoutPromise])
      │   ├─ monitor 加载 → 发 'attachment-monitor-loaded' (success=false)
      │   ├─ background 发 'redirect-attachment-monitor' 消息 (含 url)
      │   ├─ monitor 执行 window.location.href = url
      │   └─ PDF response → DNR redirect → monitor#success=<url> → resolve
      │
      ├─ 成功 → attachment.url = captured pdfURL
      │       → _fetchAttachment(attachment, false) ← re-fetch，不重试 bypass
      │
      └─ 失败 → _passJSBotDetectionViaWindowPrompt(originalUrl, tab) [60s]
          ├─ 获取屏幕尺寸 (从 tab 的 window.screen)
          ├─ chrome.windows.create({url: monitorUrl, type: 'popup', 80% screen, centered})
          ├─ BrowserAttachmentMonitor.waitForAttachment(popupTabId, url, 60000)
          │   ← 同样的 DNR + message 机制
          ├─ 成功 → attachment.url = captured pdfURL
          │       → _fetchAttachment(attachment, false) ← re-fetch
          └─ 失败 → throw
```

### 6.2 关键机制：为什么 Zotero 不对 navigation 注入 header

Zotero 的 DNR header 注入（`webRequestIntercept.js:replaceHeadersDNR`）条件是：
```javascript
condition: {
  resourceTypes: ['xmlhttprequest'],
  initiatorDomains: [extensionHostname],
}
```

**只对 SW fetch 生效**。popup 的 `window.location.href` 导航是 main_frame 请求，不匹配。浏览器自然处理导航请求的 cookie/header——Akamai challenge 执行时设的 cookie 会正常流动到后续请求。

我们之前的错误（4.10）是给导航也加了 `modifyHeaders`，用 `operation: 'set'` 冻结了 cookie 快照，阻断了 challenge 的 cookie 流。

### 6.3 关键机制：Monitor 页面的消息模式

Zotero 的 monitor 页面（`browserAttachmentMonitor_inject.js`）：
```javascript
// 接收导航指令
browser.runtime.onMessage.addListener(async (message) => {
    if (message?.type === 'redirect-attachment-monitor' && message.url) {
        window.location.href = message.url;
    }
});

// 报告加载状态
window.addEventListener('load', async () => {
    const match = /success=(.*)/.exec(window.location.hash);
    const success = match ? match[1] : false;
    await browser.runtime.sendMessage({ type: 'attachment-monitor-loaded', success });
});
```

**关键**：URL 通过 messaging 传递，不放在 URL hash/query 中。popup 打开时加载的是纯净的 `monitorUrl`（无参数），然后通过 `tabs.sendMessage` 告知导航目标。我们之前（4.8 的某些版本）用 `chrome.tabs.update(tabId, {url: monitorUrl#navigate=pdfUrl})` 把 URL 放在 hash 中，导致多了一次额外的 `tabs.update` API 导航。

### 6.4 桌面端的 HiddenBrowser（仅供参考）

桌面端 `browserRequest.js` 中的 `BrowserRequest` 使用 Firefox 的 HiddenBrowser（真实渲染引擎），注册 `MIMETypeHandler` 在网络层拦截 PDF。这不是扩展能做到的，但说明 Elsevier 的 challenge 在真实渲染器中可以通过。

`CHALLENGE_URLS` 列表和 `PLAIN_UA_HOSTS` 列表：
```javascript
CHALLENGE_URLS: [
    { match: '://www.sciencedirect.com', captchaLocator: '#captcha-box' },
    { match: '://search.worldcat.org', ... },
],
PLAIN_UA_HOSTS: [
    'challenges.cloudflare.com',
    'www.sciencedirect.com',
    'pdf.sciencedirectassets.com',
    'search.worldcat.org',
],
```

## 7. 其他出版商测试结果（同一 session）

| 出版商 | 方法 | 结果 |
|--------|------|------|
| **Springer** | SW fetch 直接下载 | ✓ 3,524 KB PDF |
| **Nature** | SW fetch + WebVPN | ✓ (v4 测试) |
| **Wiley** | SW fetch + WebVPN | ✓ (v4 测试) |
| **ACS** | SW fetch (OA) | ✓ (v4 测试) |
| **RSC** | SW fetch (OA) | ✓ (v4 测试) |
| **T&F** | CF bypass 成功但无订阅 | ✓ CF 通过（`isAuthenticated: false`） |
| **Elsevier** | DOM 提取 md5+pid → popup DNR bypass | ✓ 2.1-3.0 MB PDF |

## 8. 代码文件清单

### 我们的实现

| 文件 | 作用 |
|------|------|
| `scripts/extension-poc/extension/manifest.json` | MV3 manifest v0.0.8 |
| `scripts/extension-poc/extension/background.js` | 主逻辑（Zotero 代码移植 + daemon 通信 + extractPdfUrlFromPage） |
| `scripts/extension-poc/extension/attachmentMonitor.html` | 空白中间页 |
| `scripts/extension-poc/extension/attachmentMonitor.js` | monitor 页面 JS（Zotero 逐字复制） |
| `scripts/extension-poc/run-poc-v6-launch.ts` | Daemon（WS + HTTP 服务器） |
| `scripts/extension-poc/run-poc-v6-dispatch.ts` | 测试任务分发 |

### Zotero 参考源码

```
docs/research/refs/zotero-connectors/
├── src/common/
│   ├── itemSaver_background.js    ← _fetchAttachment + bot bypass 编排
│   ├── itemSaver.js               ← _setAttachmentReferer + _saveAttachmentsToZotero
│   ├── http.js                    ← _requestFetch + _augmentCfCookie + DNR header 注入
│   └── connector.js               ← callMethodWithCookies
├── src/browserExt/
│   ├── background.js              ← saveWithTranslator 入口
│   ├── webRequestIntercept.js     ← replaceHeadersDNR
│   └── browserAttachmentMonitor/
│       ├── browserAttachmentMonitor.js       ← waitForAttachment + _addDNRRule
│       ├── browserAttachmentMonitor.html     ← 中间页
│       └── browserAttachmentMonitor_inject.js ← 中间页 JS

docs/research/refs/zotero/
└── chrome/content/zotero/xpcom/
    ├── attachments.js             ← getFileResolvers + downloadFirstAvailableFile
    └── browserRequest.js          ← 桌面端 HiddenBrowser + CHALLENGE_URLS

/tmp/zotero-translators/
└── ScienceDirect.js               ← getPDFLink (DOM 提取 PDF URL)
```

## 9. 已知问题和后续工作

1. **iframe bypass 始终超时**：Chrome 在 CSP 严格页面上 `executeScript` hang（[已知 bug #715](https://github.com/GoogleChrome/chrome-extensions-samples/issues/715)）。当前直接跳过走 popup。可以缩短超时或直接移除 iframe 路径。

2. **Acrobat 扩展拦截 PDF 响应**：用户安装了 Adobe Acrobat 扩展，可能在 PDF 响应到达前接管渲染，导致 DNR redirect 不触发。需要评估是否影响生产环境。

3. **md5+pid URL 渲染等待**：页面 JS 需要约 15 秒渲染出下载按钮。当前轮询间隔 2s，最大等 120s。

4. **多出版商提取逻辑**：当前 `extractPdfUrlFromPage` 只覆盖 ScienceDirect 的 DOM 结构。其他出版商如果也需要 session-authenticated URL，需要各自的 Translator 逻辑。可参考 Zotero translators 仓库。

5. **CPE00001 不是 IP 封禁，是请求级拒绝**：`CPE` = Content Protection Error。等价于 HTTP 400——"这个 URL 不合法"。同一 IP 上 Zotero 用 md5+pid URL 每次成功，我们用裸 URL 每次 CPE00001。调试过程中多次误判为 IP 封禁并浪费时间换 IP，实际上换 IP 无意义。

6. **popup 窗口清理**：第一次冷启动测试中出现 `No window with id: ...` 错误（Acrobat 扩展干扰）。错误处理已覆盖。

## 10. 教训总结

1. **先查历史对话再动手**——今天重复发现了"Playwright 不能用"的结论，浪费了 session 前 30 分钟。

2. **有源码就照抄，不要猜**——Zotero 的代码公开可读，应该第一时间逐行对照。"看起来像是 X"不如"源码第 N 行做了 X"。

3. **Translator 不只是提取 metadata**——它从页面 DOM 提取 session-authenticated 的下载链接。这是整个 bot bypass 链路的前提条件。

4. **不要"改进" Zotero 的做法**——Zotero 不对 navigation 注入 header 有其原因（cookie 流会被破坏）。不理解原因就不要改。

5. **`chrome.scripting.executeScript` 在 CSP 严格页面上会 hang**——这是 Chrome 的已知 bug，不是我们的代码问题。需要 timeout 保护。

6. **CPE00001 不是 IP 封禁**——它是请求级别的"URL 不合法"拒绝，等价于 HTTP 400。同一 IP 用 md5+pid URL 永远不会触发。调试中反复误判为 IP 封禁是最大的时间浪费——应该更早对比 Zotero 在同一 IP 上的行为差异来排除 IP 因素。
