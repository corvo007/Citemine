# Browser Download 设计文档

> 日期：2026-04-24
> 状态：设计完成，PoC 验证通过，待实施
> 前置依赖：前端开发完成、打包方案就绪
> 配套文档：`docs/research/2026-04-24-browser-download-technical-options.md`、`docs/research/2026-04-24-browser-download-comparative-analysis.md`

## 1. 问题定义

CiteMine 作为开源工具，默认状态下用户能获取的全文非常有限：S2/Wiley/Elsevier 的高级 API 都需要申请，且不一定批；SciHub 法律灰色；用户机构订阅虽然可用但传统上需要在浏览器里手动下载论文。**Browser Download 解决的是**：让用户已经具备的"在浏览器里能打开论文"这一访问能力，自动转化为 CiteMine 能批量入库的全文 PDF。

**核心抽象**：Extension 是一个 **session-agnostic 的浏览器借用通道**——CiteMine daemon 给它一个 URL，它用浏览器当前 session（无论是 WebVPN cookie / SSO 重定向 / 出版商个人账号 / 校内 IP）去 fetch，把 binary 回传。Session 怎么来的不关 Extension 的事。

**成功标准**：
- 主流出版商 PDF 下载成功率 ≥ 70%
- 不依赖任何额外 API key 或机构合作
- opt-in，默认关闭，不引入额外法律风险
- 技术架构稳定，能跑批量任务（一次 50+ 篇）不丢失

## 2. 调研发现

### 2.1 业界方案盘点

详见 `docs/research/2026-04-24-browser-download-comparative-analysis.md`。10 个主流学术工具被分析，归纳出 4 种架构模式：

| 模式 | 代表工具 | 核心机制 | 对 CiteMine 适用性 |
|------|---------|---------|------------------|
| EZProxy URL 重写 | Zotero / Paperpile | 改写 publisher URL → 走机构 proxy | **不适用**（中国高校用 WebVPN/CARSI 而非 EZProxy） |
| DOI→Holdings API | LibKey Nomad / EndNote Click | 云 API 查机构订阅 → 返回直链 | **不适用**（需要机构与厂商签约） |
| Browser session piggybacking | Mendeley Web Importer | 用浏览器 fetch 继承当前 session 的 cookie | **核心方案**（Zotero 现代路径也在这里收敛） |
| CDP relay | OpenClaw Browser Relay | 桌面应用通过 CDP 远程操控浏览器 tab | 备选（实现复杂，但能解决 fetch 不行的场景） |

业界共识方向是**浏览器内 fetch**——让请求从浏览器自身上下文发出，自动带上 cookie，避免桌面应用单独 HTTP 请求的认证错位（Zotero 当前正在从老 path 迁移到新 path 就是为了解决这个）。

### 2.2 Zotero Connector 源码拆解

详见上述竞品分析文档 §1。核心机制：

1. **HTTP 通信** — 桌面应用监听 `127.0.0.1:23119`，Extension 主动调 RPC，**Zotero 桌面不能反向推送给 Extension**
2. **Translator 系统** — 1000+ 站点适配脚本，content script 调用，识别页面类型 + 抽取元数据 + 找 PDF URL
3. **现代下载路径**（`supportsAttachmentUpload=true`，Zotero 7+）：
   - Extension 在 background page 内 `fetch(pdfUrl)` —— 浏览器自动带 cookie
   - 拿到 ArrayBuffer 后 POST 到 `/connector/saveAttachment`，header 里带 `X-Metadata`
4. **Bot bypass 机制**（仅 ScienceDirect/PMC 三个域名硬编码）：直接 fetch 失败 → iframe 注入文章页 + DNR 拦截响应 → 还失败再开 popup 让用户解 CAPTCHA
5. **Cookie 处理** — `browser.cookies.getAll({url, partitionKey: {}})` 拿全 cookie（含 Cloudflare partitioned cf_clearance）

**最关键的简化**：CiteMine 不需要 translator 系统——元数据已经从 PubMed/S2/CrossRef/OpenAlex 拿到，**只缺 PDF binary**。

### 2.3 Zotero 速率控制策略

见 `/tmp/zotero-connectors/src/common/http.js`、`utilities.js`：

| 维度 | Zotero 实际做法 |
|------|---------|
| 下载并发 | 无限制（`Promise.all` 全并行） |
| 单次下载延迟 | 没有 |
| HTTP 重试 | 指数退避 1s/2s/4s/.../64s，最多 10 次 |
| 唯一 throttle | SingleFile 完整页面快照功能限 10ms 间隔 |
| 触发模型 | **用户主动点击**，天然限流到人类速度 |

CiteMine 不能照搬——CiteMine 是**批量场景**（一次查询触发 20+ 篇下载），而 Zotero 是单篇手动场景。

### 2.4 中国高校 WebVPN 探索

WebVPN 是中国高校广泛部署的 URL 加密代理（参考 `lcandy2/webvpn-converter`，覆盖 22 省 138 所高校）。技术原理：
- 学校运行 WebVPN 服务器（如 `webvpn.cpu.edu.cn`），用户 SSO 登录后拿 session cookie
- AES-CFB 加密目标 URL 的 hostname，默认 key/iv 都是 `wrdvpnisthebest!`（商用 WRDVPN 的默认）
- URL 格式：`https://{webvpn_host}/{protocol}/{aes_encrypted_host}{path}`
- 用户带 webvpn cookie 访问加密 URL → WebVPN 服务器解密 → 代理请求到出版商

**实测验证**（中国药科大学，`webvpn.cpu.edu.cn`）：技术上完全可行——AES-CFB 加密 round-trip 通过，登录后能成功代理到出版商。脚本：`scripts/test-webvpn-login.ts`、`scripts/test-webvpn-real.ts`。

### 2.5 Elsevier Remote Access 路径

[ScienceDirect 官方支持页](https://service.elsevier.com/app/answers/detail/a_id/29907/)：用户用学校域名邮箱在 sciencedirect.com 注册个人账号，在校内 IP 范围内（或经 WebVPN）登录一次激活 remote access，之后 **180 天内任何地方登录该账号都享有机构权限**。这是**完全独立于 IP 的认证路径**——理论上 SSO 账号的 cookie 就能拿到付费内容。

### 2.6 PoC 验证结果

5 轮 PoC，最终在 PoC v4 完成 7 出版商 × 2 路径的全面测试。结果：

| 出版商 | Direct 路径 | WebVPN 路径 | 备注 |
|--------|------------|------------|------|
| Nature | ◦ HTML 430KB | **✓ PDF 18.7MB** | 付费需要机构 IP |
| Springer | ◦ HTML 203KB | **✓ PDF 47KB** | 付费需要机构 IP |
| Wiley | ✗ 403 | **✓ PDF 128KB** | 付费需要机构 IP |
| ACS | **✓ PDF 1.2MB** | ✓ PDF 1.2MB | 测试论文是 OA |
| RSC | **✓ PDF 1MB** | ✓ PDF 1MB | 测试论文是 OA |
| Elsevier | ✗ 403 | ✗ 403 | **完全拦截**（Akamai bot detection） |
| T&F | ✗ 403 | ✗ 403 | **Cloudflare challenge** 拦截 |

PoC v5 尝试通过 declarativeNetRequest 注入 `Referer` + `Sec-Fetch-*` 头模拟"用户在文章页点击下载"，但 Elsevier 和 T&F 仍然 403。说明它们的反爬不只看 header，还可能涉及 TLS fingerprint / JS challenge。

**关键架构决策的实测支撑**：
- ✅ **Service worker fetch + WebSocket 保活**（Chrome 官方 + SO 共识）实测稳定，14 任务无丢失
- ✅ **fetch 自动带 cookie** 包括 WebVPN session，验证通过
- ✅ **大文件 binary POST 到 localhost** 19MB 无问题
- ❌ **Referer header 通过 fetch options 不行**——Chrome 把 Referer 列为 forbidden header，必须用 declarativeNetRequest

## 3. 设计讨论过程

### 3.1 决定不走 EZProxy 路径

最初竞品分析报告推荐 "Phase 1 EZProxy → Phase 2 CDP Relay → Phase 3 Full Extension" 三阶段。我的判断是 EZProxy 在中国高校场景下**是伪方案**：
- 中国高校大部分用 WebVPN 或 CARSI 而非 EZProxy
- 即使学校有 EZProxy，普通研究生不知道自己学校的 EZProxy URL
- 即使配置成功，CiteMine 的后端 HTTP 客户端（impit）仍然没有 session cookie，**只重写 URL 不解决认证问题**

用户随后提出"国内高校大部分用的是 WebVPN"，并给出 [`lcandy2/webvpn-converter`](https://github.com/lcandy2/webvpn-converter) 项目佐证——这与 EZProxy 是不同技术路径，但都是"机构代理"模式的不同实现。

### 3.2 WebVPN 探索的转折——发现 Elsevier IP 封禁

最初想法是把 WebVPN 当主力方案——一次配置覆盖所有出版商。**实测打破了这个假设**：

- 中国药科大学 WebVPN（`webvpn.cpu.edu.cn`）下能正常访问 Nature、Springer、Wiley 等
- **但 ScienceDirect 持续返回 403**（"There was a problem providing the content"）
- 用户确认手动浏览器访问也是 403
- 进一步调研发现是 [Elsevier 官方支持页](https://service.elsevier.com/app/answers/detail/a_id/10117/) 描述的 IP 封禁：监控系统检测到该 WebVPN 出口 IP 的异常访问模式后封禁

**用户的关键反应**："web of science 可以用，还是回到 zotero 的方案吧"——确认了不是技术方案问题，是这家出版商主动封禁。WebVPN 必须配合多 provider 池才能工作。

### 3.3 用户的关键洞察——session-agnostic 抽象

> "Extension 实现就是利用 session 下载，至于这个 session 是 webvpn？sso？carsi？无关的"

这句话**彻底简化了架构**。在此之前我把 WebVPN 当作架构基石，把 Elsevier SSO 当作平行的另一条路径在设计。用户这一拨乱反正后：

- Extension 的职责被压缩到"用浏览器当前 session fetch URL 并回传"
- Session 的来源（WebVPN/SSO/CARSI/校内 IP/个人账号）成为**用户配置层面**的事，与 Extension 实现解耦
- CiteMine daemon 也不需要管 session 类型，只关心结果——拿到 PDF 入库，拿不到走 fallback

这个抽象与 Mendeley/Zotero 的"functionally equivalent to user click"是同一思想，但表述更清晰。

### 3.4 验证码 / Challenge 的人工 fallback

> 用户："那这样的话也可以等用户手动处理验证码啊"

这是 Extension 模式相对 headless 爬虫的**杀手级优势**——遇到 Cloudflare challenge / 验证码时，可以打开新 tab 让用户手动解决，解完后浏览器拿到 cookie，Extension 再 fetch 就能成功。Headless 爬虫永远做不到这一点。

设计要点：
- 默认静默 fetch
- 失败 N 次后弹通知 / 打开 tab 让用户解
- per-domain 缓存——同域名解过一次，半小时内复用 cookie
- 批量挂起——一个域名失败时，该域名后续任务挂起等用户解决

### 3.5 速率控制——必须做且必须 opt-in

[Elsevier 官方原话](https://service.elsevier.com/app/answers/detail/a_id/10117/)："Programmatic access to the ScienceDirect website is not permitted and will result in **blocks affecting all users from a given IP address**"。

风险叠加分析：
- **IP 级封禁** — 用户家宽带、学校 WebVPN 出口被封（影响全校）
- **账号级封禁** — 出版商封用户的 SSO/个人账号
- **不可逆** — 与速度问题不同，封禁不能通过重试解决

> 用户："不过可能需要控制请求速度，但是用户完全可以不启用这个功能"

opt-in 默认关闭很重要——CiteMine 默认只用 OA provider（零风险），用户启用 Extension 时弹明确说明 + 让用户接受风险。

### 3.6 Zotero 策略对比与适配

调研 Zotero 实际速率控制（`/tmp/zotero-connectors/src/common/http.js`），发现它**几乎不限流**——因为它是单篇手动场景，频率天然就慢。CiteMine 是批量场景，必须主动 throttle。

学的：指数退避 / 60s 超时 / cookie partitionKey / per-domain 而非全局限流 / 响应 Retry-After。
不学的：无并发限制 / 无延迟（因为场景不同）。

### 3.7 PoC 实施过程的技术坑

PoC 五轮迭代，沉淀出几个关键技术教训：

**坑 1：Service worker 30s 空闲就睡**——`setInterval` 不算 chrome API 调用，不重置空闲计时器；alarms 最小间隔 30s 不够批量；最终用 **WebSocket 长连接 + 25s 心跳**（Chrome 官方文档确认 WS 收发会重置计时器），SW 永远不睡。

**坑 2：Patchright + `channel: 'chrome'` 不能加载 extension**——[Playwright issue #37017](https://github.com/microsoft/playwright/issues/37017)：Chrome 137+ 移除了 `--load-extension` flag。改用 Patchright 自带的 Chromium 解决（仍然有 stealth）。

**坑 3：Referer 是 forbidden header**——`fetch(url, { headers: { Referer: ... } })` 在 Chrome 里被静默忽略。必须用 `chrome.declarativeNetRequest.updateSessionRules` 通过 DNR 注入。

**坑 4：Patchright `evaluate` 唤醒 SW 不可靠**——不同 Chromium 版本下 SW 的 globalThis 暴露行为不一致。WebSocket 长连接的可靠性远高于显式唤醒。

### 3.8 Provider 优先级——本地版 vs 云端版分开决策

设计初稿里 Extension Provider 排在 PdfSource 链的第一位，理由是"Extension 是最可靠的 session 来源"。用户立刻指出这是错的：

> "如果是云端模式的话，确实优先用用户的下载比较好，因为我只有一个 key，大部分 provider 也有速率限制，所以肯定是优先让用户自己下载。但是如果是免费版可配置的话，我觉得不应该排第一，应该先尝试我们现有的管线"

这是一个重要的商业视角校正：

| 部署形态 | 瓶颈 | Extension 价值 | 应该的优先级 |
|---------|------|--------------|------------|
| 本地开源版 | 用户自己的 API key 速率限制（小） | 能获取付费论文（增量收益）| **低**（兜底）—— 因为引入用户 IP/账号封禁风险 |
| 云端托管版 | 运营方共享 API key 速率限制（大）| 分摊运营成本 + 获取付费论文 | **高**（首选）—— 用户借用自己的资源等于补贴运营方 |

本地版用户开启 Extension 的动机是"偶尔拿到付费论文"，每次都先用 Extension 反而每次都冒封禁风险。**先尝试免费/低风险路径（OA provider → SciHub 镜像），失败才用 Extension**——符合"代价最小"原则。

云端版运营方的逻辑完全相反：用户已经授权 Extension 借用他们的浏览器就代表愿意用自己的资源，运营方能省一次 API call 就省一次——否则运营方的 API quota 很快耗尽，服务质量下降对所有用户都是负外部性。

设计最终方案：`priority: 'fallback' | 'primary'` 配置项 + 不同部署形态的默认值差异。用户可以随时切换。

### 3.9 Elsevier / T&F 短期搁置的决策

PoC v5 尝试模拟"用户点击"的完整 header 组合，仍被 Akamai/Cloudflare 拒绝。说明 SW fetch 路径**永远不能完全等同于浏览器页面 fetch**——浏览器还有 TLS fingerprint、JS challenge token、Web Worker 上下文等检测点。

> 用户："实在不行就先这样，先写文档，后面再研究这两家"

接受。这两家的解决方向已经清楚（content script fetch 在页面同源上下文里发起请求 / 或人工 fallback 弹 tab），但实现复杂，留待后续。当前方案覆盖 5/7 出版商已经是非常好的起点。

## 4. 设计方案

### 4.1 架构总览

```
┌──────────────────────────────────────────────────────────────────┐
│ 用户的浏览器（已登录任意 session：webvpn / sso / 个人账号 / 校内 IP）│
│                                                                    │
│ ┌─────────────────────────┐    ┌────────────────────────────────┐ │
│ │ 出版商页面 / WebVPN 页面 │    │ CiteMine Connector Extension   │ │
│ │ (cookie jar)            │◄───┤ • WebSocket 连 daemon           │ │
│ │                         │    │ • 收任务 → fetch 自动带 cookie  │ │
│ │                         │    │ • POST binary 回 daemon        │ │
│ │                         │    │ • DNR 注入 Referer / Sec-Fetch │ │
│ │                         │    │ • 失败时弹 tab 让用户解         │ │
│ └─────────────────────────┘    └────────────┬───────────────────┘ │
└───────────────────────────────────────────────┬───────────────────┘
                                                │ ws://127.0.0.1:23130/ws
                                                │ POST /upload (binary)
                                                ▼
                                  ┌──────────────────────────────┐
                                  │ CiteMine daemon              │
                                  │ • 决定下载哪些 URL            │
                                  │ • 速率控制（per-domain）      │
                                  │ • 收 PDF → IngestionPipeline │
                                  │ • Provider 池 fallback       │
                                  └──────────────────────────────┘
```

### 4.2 Provider 池中的 Extension Provider

CiteMine 已有 PDF source dispatch（`src/Providers/PdfSource/`）。新增 `BrowserExtensionProvider`，但**优先级取决于部署形态**——这是本方案的关键配置点：

#### 4.2.1 两种部署形态的不同优先级

**本地开源版（默认 `fallback` 模式）**：
- 用户用自己的 API key（Unpaywall / Springer API / Elsevier insttoken），速率限制只影响这一个用户，压力可控
- Extension 引入**真实的用户层风险**——可能封用户自己的家庭 IP、WebVPN 出口 IP（连累全校）、个人账号
- Extension 是**兜底选项**，只在标准 provider 链全部失败时才用

```
PdfSourceDispatch（本地版默认）：
  1. dl:fetch (impit 直连)              ← 优先尝试 CiteMine 自有管线
  2. resolve:unpaywall (OA)
  3. ft:api:springer_api                ← 用户配的 key
  4. ft:api:elsevier_api (insttoken)
  5. resolve:scihub (镜像)
  6. ft:pmc (PMC)
  7. BrowserExtensionProvider           ← 兜底：前面都失败才用 Extension
```

**云端托管版（推荐 `primary` 模式）**：
- CiteMine 运营方只有一套 API key，若所有用户都走这些 key，速率限制会很快耗尽
- 用户的 Extension 借用用户自己的网络 / IP / 账号，**分摊了运营方的压力**
- Extension 优先，失败再走云端运营方的 API key（付费解析）

```
PdfSourceDispatch（云端版）：
  1. BrowserExtensionProvider           ← 优先：用用户自己的网络/账号
  2. dl:fetch
  3. resolve:unpaywall
  4. ft:api:springer_api (运营方共享 key)
  5. ft:api:elsevier_api
  6. resolve:scihub
  7. ft:pmc
```

#### 4.2.2 配置项

```ts
// settings.browserExtension
{
  enabled: boolean,               // 默认 false（需用户主动开）
  priority: 'fallback' | 'primary', // 默认 'fallback'（本地版）
  rateLimit: {
    perDomainConcurrency: number, // 默认 1
    perDomainIntervalMs: number,  // 默认 5000-10000（抖动）
    perDomainHourlyLimit: number, // 默认 30
  },
  challengeFallback: 'auto' | 'skip', // 遇验证码是否自动弹 tab 让用户解
}
```

云端托管版初始化时会 `seed` 一个 `priority: 'primary'` 的配置到 DB；本地版保持 `fallback` 默认。用户始终可以手动切换。

#### 4.2.3 fallback 逻辑

无论哪种优先级，Extension provider 的失败（离线 / fetch 403 / 超时 / 熔断）都走标准 fallback 到下一个 provider。这意味着：
- Elsevier/T&F 这种 Extension 拿不到的，自动走 Elsevier API + insttoken（如果配置了）
- 用户没装 Extension 时（本地版常见），整条链直接从 `dl:fetch` 开始
- WebVPN 拿不到 Nature 时（用户没登 WebVPN）也能 fallback 到 OA provider

### 4.3 Extension 通信协议

#### Daemon → Extension（WebSocket 推送）

```ts
{ type: 'task', id: string, url: string, referer?: string }
```

#### Extension → Daemon（WebSocket）

```ts
{ type: 'ping' }                          // 25s 心跳，保活 SW
{ type: 'pong' }                          // daemon 心跳响应
{ type: 'cookieReport', requestId, ... }  // 诊断用
```

#### Extension → Daemon（HTTP POST，用于二进制）

```
POST /upload?taskId={id}
Headers:
  Content-Type: <fetch 拿到的 content-type>
  X-Final-Url: <重定向后最终 URL>
  X-Status: <HTTP 状态码>
  X-Magic: <body 前 5 字节，用于快速识别 PDF/HTML>
  X-Is-Pdf: <bool>
  X-Original-Url: <任务原始 URL>
Body: <ArrayBuffer 二进制>

POST /report?taskId={id}
Body: { success: false, reason: string, status?, contentType?, finalUrl? }
```

### 4.4 Service Worker 保活策略

Chrome MV3 service worker 30s 空闲会被杀。多重冗余：

1. **WebSocket 长连接 + 25s 心跳**（主路径）—— Chrome 官方文档确认 WS 收发重置空闲计时器
2. **chrome.alarms 每 1 分钟**（备份）—— SW 被杀后 alarm 唤醒它重连 WS
3. **chrome.runtime.onInstalled / onStartup**（启动）—— 浏览器启动 / extension 安装时自动连

`setInterval` 单独不可靠（不算 chrome API 调用，不重置计时器）。

### 4.5 DNR 注入 Referer / Sec-Fetch-* 头

```js
chrome.declarativeNetRequest.updateSessionRules({
  addRules: [{
    id: <random>,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'Referer', operation: 'set', value: <article page URL> },
        { header: 'Sec-Fetch-Site', operation: 'set', value: 'same-origin' },
        { header: 'Sec-Fetch-Mode', operation: 'set', value: 'navigate' },
        { header: 'Sec-Fetch-Dest', operation: 'set', value: 'document' },
        { header: 'Sec-Fetch-User', operation: 'set', value: '?1' },
      ],
    },
    condition: { urlFilter: <fetch URL>, resourceTypes: ['xmlhttprequest'] },
  }],
});
```

每次请求前添加规则，请求结束后立即移除（避免 session rules 累积）。注意 Chrome `MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES = 5000`，并发量级远低于此，不会爆。

### 4.6 速率控制

| 维度 | 默认值 | 可配置 |
|------|--------|--------|
| 全局并发 | 1 | 是 |
| Per-domain 并发 | 1 | 是 |
| Per-domain 间隔 | 5-10s 随机抖动 | 是 |
| Per-domain 每小时上限 | 30 篇 | 是 |
| HTTP 重试 | 指数退避 1s/2s/4s/.../60s，最多 5 次 | 不可配 |
| 请求超时 | 60s | 是 |
| 响应 429 / Retry-After | 严格遵守 | 不可配 |
| 连续失败熔断 | 3 次失败 → 该域名静默 1h | 是 |

实现层：daemon 侧维护 `Map<domain, { inFlight: number; lastAt: number; failCount: number; cooldownUntil: number }>`，每次推任务前检查。

### 4.7 验证码 / Challenge fallback

```
Extension fetch 返回 4xx 或 HTML body 含 challenge 特征
   ↓
Extension 报告失败给 daemon（携带 finalUrl 和 contentType）
   ↓
Daemon 记录该域名 challengePending = true
   ↓
Daemon 决策：
  • 当前批次内同域名其他任务全部挂起，等 challenge 解决
  • 通过 WS 通知 Extension：发出"打开新 tab 解 challenge"指令
  • 用户在新 tab 里完成 Cloudflare challenge / CAPTCHA
  • 浏览器拿到 cf_clearance cookie 写入 cookie jar
   ↓
Daemon 等待 N 秒（默认 60s），然后重试该 URL
  • 成功 → 清除 challengePending，恢复同域名挂起任务
  • 仍然失败 → fallback 到下一个 provider，标记该域名"暂时不可用"
```

不滥用用户耐心：
- 单次批量任务里同域名 challenge 只弹**一次**
- per-domain 缓存：解过的域名半小时内不再弹
- 用户可在设置里关闭"自动弹 challenge"，改为静默失败 → 走 OA provider fallback

### 4.8 Cookie 处理

Extension fetch 默认带 cookie，但 Chromium 对 partitioned cookies 处理特殊（Cloudflare cf_clearance 是 partitioned）。参考 Zotero 做法：

```js
const cookies = await chrome.cookies.getAll({ url, partitionKey: {} });
const partitioned = cookies.filter(c => c.partitionKey);
// 通过 DNR 把 partitioned cookies 也注入进 Cookie header
```

实测中 Nature/Springer/Wiley 不需要这一步（普通 cookie 自动带）。如果未来遇到 CF 站点，启用此机制。

### 4.9 风险声明（用户告知）

Extension 启用时强制弹窗：

> ⚠️ Browser Download 警告
>
> 启用此功能后，CiteMine 将通过你的浏览器自动下载论文。这可能带来以下风险：
>
> 1. **IP 封禁**：出版商可能封禁你的家庭/学校 IP，影响全校师生访问
> 2. **账号封禁**：出版商可能封禁你的个人/SSO 账号
> 3. **法律风险**：你需要确保自己有合法权限访问这些论文
>
> CiteMine 已采取速率控制（每域名 1 并发，5-10s 间隔，每小时 30 篇上限）降低风险，但不能保证完全规避。
>
> [ ] 我理解并接受风险，启用 Browser Download

opt-in 三档：**关闭** / **保守模式（默认）** / **激进模式（用户自担风险）**。

## 5. 实施路线图

### Phase 1：MVP Extension（前端开发完成后启动）

**范围**：基础 Extension + daemon 协议 + Provider 集成

- Extension manifest.json + background.js（基于 PoC v4 的代码，~250 行）
- WebSocket server 在 daemon 中（Hono 已支持）
- `BrowserExtensionProvider` 加入 PdfSource dispatch 链
- 设置页面 UI：启用开关 + 风险声明
- 简单的下载历史 popup

**验证标准**：
- 端到端跑通 PoC v4 的 7 出版商测试
- 一次 batch 50 篇任务无丢失
- IP/账号封禁风险（速率控制 + 监控失败率）

**估算**：~800 行新代码（Extension 250 + daemon 集成 300 + 前端 250）

### Phase 2：发布与分发

**范围**：Extension 上架 Chrome Web Store + 安装引导

- Extension 打包（zip + 上架审核）
- CiteMine 设置页里嵌入安装链接（Chrome Web Store 直链）
- 首次启动检测 Extension 是否安装（通过尝试 WS 连接）
- README + 文档说明

**估算**：~200 行 + Chrome Web Store 审核（通常 1-3 天）

### Phase 3：增强（可选，按用户反馈优先级）

- **Elsevier / T&F 突破**：尝试 content script fetch（页面同源上下文），需要更多技术调研
- **Challenge 自动解决**：iframe trick（Zotero ScienceDirect/PMC 路径的简化版）
- **多浏览器支持**：Firefox WebExtension 适配（同一份代码，少量 manifest 调整）
- **Edge / Safari**：Edge 几乎免费（Chromium），Safari 需要重写
- **跨设备同步状态**：用户在桌面 Chrome 装了 Extension，移动端不需要再装（没意义，不做）

## 6. 开放问题

1. **Elsevier / T&F 突破方向**：目前已知唯一可能的路径是 content script fetch（在 publisher 页面上下文里发起请求）。需要专项调研：
   - 能否让 Extension 在用户访问 publisher 页面时**自动注入 fetch 能力**
   - 如何在没有用户主动浏览 publisher 页面时也能用 content script
   - 是否需要 Extension 主动打开 hidden tab 加载 publisher 页面后再 fetch

2. **WebVPN session 过期处理**：实测 WebVPN session 通常 1-2 小时过期。Extension 检测到跳转到 CAS 登录页后，如何优雅地通知用户重新登录？

3. **多账号场景**：用户可能同时登录多个出版商账号（个人 ScienceDirect + 学校 WebVPN + 个人 Wiley）。Extension 如何在 cookie 冲突时选择正确的 session？目前依赖浏览器自然 cookie 优先级，可能有边角问题。

4. **托管 CiteMine 是否需要类似机制**：未来商业版托管在云上，用户的 cookie 不在我们这边。是否要做一个 Web Extension 让用户的浏览器协助云端 CiteMine 下载？这需要更复杂的安全模型。

5. **Extension 与 CiteMine daemon 版本协商**：Extension 协议升级时如何不破坏老用户？需要协议版本号 + 兼容性策略。

## 7. 信息来源

**调研文档**：
- `docs/research/2026-04-24-browser-download-technical-options.md` — 6 种技术方案对比（Extension+HTTP / CDP / Native Messaging / Proxy / Cookie 提取 / Profile 复制）
- `docs/research/2026-04-24-browser-download-comparative-analysis.md` — 10 个学术工具的架构对比（Zotero/EndNote Click/Mendeley/Paperpile/LibKey Nomad/Lean Library/Unpaywall/Google Scholar Button/Sci-Hub/OpenClaw）

**源码分析**：
- [Zotero Connectors](https://github.com/zotero/zotero-connectors)（AGPL-3.0）— `src/common/connector.js`、`itemSaver_background.js`、`http.js`、`utilities.js`
- [WebVPN Converter](https://github.com/lcandy2/webvpn-converter) — AES-CFB URL 加密 + 22 省 138 高校配置数据库
- OpenClaw 内部代码 `docs/research/refs/ScienceClaw-beita/` — CDP relay 架构参考

**官方文档**：
- [Chrome Migrate to a service worker](https://developer.chrome.com/docs/extensions/develop/migrate/to-service-workers) — SW lifecycle / keepalive 推荐做法
- [Chrome MV3 service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) — WebSocket 重置空闲计时器机制
- [ScienceDirect IP blocked support page](https://service.elsevier.com/app/answers/detail/a_id/10117/supporthub/sciencedirect/kw/IP+blocked/) — Elsevier 反爬政策
- [ScienceDirect Remote Access guide](https://service.elsevier.com/app/answers/detail/a_id/29907/) — Elsevier 个人账号机构权限激活
- [Playwright issue #37017](https://github.com/microsoft/playwright/issues/37017) — Chrome 137+ 移除 `--load-extension` flag
- [Patchright issue #77](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright-python/issues/77) — channel='chrome' 不能加载 extension

**PoC 验证脚本**（`scripts/extension-poc/`）：
- `extension/manifest.json` + `extension/background.js` — MV3 Extension 实现
- `run-poc.ts` — v1 基础架构（轮询模式，OA + Nature WebVPN 测试）
- `run-poc-v2.ts` — v2 WebSocket 保活
- `run-poc-v3.ts` — v3 + cookie 诊断 + 多出版商
- `run-poc-v4.ts` — v4 直接 PDF URL 测试（7 出版商）
- `run-poc-v5.ts` — v5 DNR 注入 Referer + Sec-Fetch-* 头（Elsevier/T&F 重试，失败）

**用户领域知识**：
- "Extension 实现就是利用 session 下载，至于这个 session 是 webvpn？sso？carsi？无关的" — session-agnostic 抽象的关键洞察
- "那这样的话也可以等用户手动处理验证码啊" — challenge fallback 设计的来源
- "不过可能需要控制请求速度，但是用户完全可以不启用这个功能" — opt-in + 速率控制策略
- "国内高校大部分用的是这个方案" — WebVPN 作为中国场景的核心代理路径
- "实在不行就先这样，先写文档，后面再研究这两家" — Elsevier/T&F 短期搁置的决定
- "云端模式优先用用户的下载（运营方 key 有速率限制），免费版不应该排第一，应该先尝试现有管线" — Provider 优先级按部署形态分开决策
