# Semantic Scholar 网页内部 API 逆向工程实验记录

> 日期：2026-04-27
> 状态：实验完成，纯 TS 方案验证可行
> 类型：逆向工程 + 反爬对抗 + 技术选型

## 1. 动机

CiteMine 当前通过 S2 **公开 API**（`api.semanticscholar.org/graph/v1/paper/search`）进行论文搜索。公开 API 稳定可靠但数据有限——没有 TLDR 摘要、没有 citation velocity、没有聚合统计（top authors/venues/years 分布）。

S2 网页版（`www.semanticscholar.org`）有一套**内部 API**（`/api/1/search`），返回的数据远比公开 API 丰富。问题是：这个 API 能否被程序化调用？需要什么条件？对 CiteMine 的价值是否值得维护成本？

**实验目标**：完整逆向 S2 网页版搜索的请求机制，评估程序化接入的可行性。

### 实验总览（34 次实验，4 个 Phase）

| # | 实验 | 结果 | 正确/错误方向 |
|---|------|------|-------------|
| 1 | Playwright 抓 S2 搜索请求 | 发现 `/api/1/search` + `/api/1/completion` | ✅ |
| 2 | curl 直接调 | 403 | ✅ 确认需要鉴权 |
| 3 | 页面内 fetch 重放 | 403 | ✅ 发现不只检查 headers |
| 4 | `page.route` 拦截响应 | 拿到 29 字段完整结构 | ✅ |
| 5 | 抓取完整 headers + cookies | 发现 `aws-waf-token` | ✅ |
| 6 | JS 美化 + 分析 109K 行 | 找到 API 构造、WAF feature flag | ✅ |
| 7 | curl + 新鲜 WAF token | 200 ✅ | ✅ |
| 8 | 逐个去 header 测最小集 | token + ui-version + client 必需 | ✅ |
| 9 | Playwright 删 waf-token 后搜索 | 200（真浏览器免 token） | ✅ |
| 10 | impit 单次搜索 | 概率性 200/202 | ✅ 发现 WAF 概率放行 |
| 11 | impit 连续/并发 | 全部 202 | ✅ 确认不稳定 |
| 12 | impit + Playwright token 压测 | 10+5 全部 200 | ✅ 确认无 rate limit |
| 13 | Tavily 搜索 WAF solver | 找到 xKiian + jonathanyly | ✅ |
| 14 | 读 solver 源码（7 个文件） | S2 用 bandwidth challenge | ✅ |
| 15 | Python solver 触发 S2 challenge | 成功提取 gokuProps | ✅ |
| 16 | 移植 mp_verify 到 xKiian | 0.16s solve，6/6 搜索成功 | ✅ |
| 17 | TS 初始移植（impit） | mp_verify 200 但搜索 405 | ⚠️ 开始走弯路 |
| 18 | 对比 JSON 序列化 | Python = TS，完全一致 | ✅ 排除 |
| 19 | 对比 CRC32 + 数据拼接 | 完全一致 | ✅ 排除 |
| 20 | 换完整 GPU extensions | 仍然 405 | ❌ 错误假设 #1 |
| 21 | **交叉验证：TS token → Python 请求** | **405** → 定位到 token 本身 | ✅ 关键 |
| 22 | JA3/Akamai 指纹对比 | impit ≠ curl_cffi | ❌ 相关但非因果 |
| 23 | Python 指纹 → impit 提交 mp_verify | 200 + token，但 405 | ⚠️ 本该指向 headers |
| 24 | impit + tough-cookie jar | 仍然 405 | ❌ 错误假设 #3 |
| 25 | 检查 WAF 端点 Set-Cookie | 无 cookie 返回 | ✅ 排除 cookie 假设 |
| 26 | Tavily 搜索 impit/TLS | 发现 wreq-js (BoringSSL) | ✅ 有价值但非必要 |
| 27 | wreq-js TLS 指纹 | Akamai = curl_cffi | ✅ 验证 BoringSSL 一致性 |
| 28 | wreq-js + Python token | 5/5 200 | ✅ |
| 29 | wreq-js + TS solver token | 405 | ✅ 再次确认 solver 问题 |
| 30 | 完整对比 Python fp 结构 | 26 key, 顺序类型全一致 | ✅ 排除指纹内容 |
| 31 | 完整重读 Python 源码 | 发现 `waf.session.headers` | ✅ **找到根因** |
| 32 | wreq-js + WAF_HEADERS + TS solver | **10/10 200** ✅ | ✅ 验证修复 |
| 33 | **impit + WAF_HEADERS + TS solver** | **10/10 200** ✅ | ✅ 证伪 TLS 假设 |
| 34 | 清理 + 文档 | 本文档 | — |

## 2. 实验过程

### Phase 1：网页版 API 逆向（Playwright 抓包）

#### 2.1 请求发现

**方法**：Playwright 打开 S2 首页 → 输入搜索词 → 按回车 → `page.route` 拦截网络请求。

**发现两个端点**：

| 端点 | 方法 | 触发时机 |
|------|------|---------|
| `/api/1/completion?q=...` | GET | 打字过程中（自动补全） |
| `/api/1/search` | POST | 按回车/点搜索 |

**为什么用 `page.route` 而不是 `page.evaluate(fetch(...))`**：尝试过在页面内用 `fetch()` 重放同一请求，返回 403 "Unexpected request source"。即使在**同一个页面上下文**里调 fetch 也被拒——说明 S2 的后端不只检查 Origin/Referer，还检查了请求是否"来自真实的页面导航流"。`page.route` 在协议层拦截，不改变请求的来源身份，因此能拿到真实响应。

#### 2.2 响应结构分析

通过 `page.route` 拦截到完整响应，发现每条搜索结果有 **29 个字段**，比公开 API 丰富得多：

| 公开 API 没有的字段 | 用途 |
|-------------------|------|
| `tldr` | AI 生成的一句话摘要 |
| `citationStats.citationVelocity` | 引用增速 |
| `citationStats.numKeyCitations` | 关键引用数 |
| `scorecardStats` | 影响力评分 |
| `isPdfVisible` | PDF 可见性 |
| `primaryPaperLink` / `alternatePaperLinks` | 多源链接 |

**顶层还有 `stats` 聚合统计**：top 10 authors、top 10 venues、年份分布、publicationTypes 分布——用于侧边栏过滤器。公开 API 完全没有这些。

**自动补全 API**（`/api/1/completion`）也做了拦截：返回最多 5 条建议，每条含 `type`（"paper"）、`text.text`（论文标题）、`linkedId`（S2 SHA1 paper hash）、`disambiguation`（"Hou et al., 2021" 形式的简短标注）。

**搜索请求的完整 POST body 结构**（从拦截到的真实请求提取）：

```json
{
  "queryString": "lipid nanoparticle mRNA delivery",
  "page": 1, "pageSize": 10, "sort": "relevance",
  "authors": [], "coAuthors": [], "venues": [],
  "yearFilter": null,
  "requireViewablePdf": false,
  "fieldsOfStudy": [],
  "hydrateWithDdb": true,
  "includeTldrs": true,
  "performTitleMatch": true,
  "includeBadges": true,
  "getQuerySuggestions": false,
  "cues": ["CitedByLibraryPaperCue","CitesYourPaperCue","CitesLibraryPaperCue"],
  "includePdfVisibility": true
}
```

#### 2.3 鉴权机制发现

**实验序列**：

1. **curl 直接调**（无任何伪装）→ `403 Forbidden {"error":"Unexpected request source"}`
2. **curl + Playwright 拿到的 `aws-waf-token` cookie + 全套 headers** → `200 ✅`
3. **逐个去掉 header 测试最小必需集**：

| 去掉的 header | 结果 | 结论 |
|--------------|------|------|
| `aws-waf-token` cookie | 202 | **必需** |
| `x-s2-ui-version` | 403 | **必需** |
| `x-s2-client` | 403 | **必需** |
| `Origin` | 200 | 不必需 |
| `Referer` | 200 | 不必需 |

**为什么 202 不是 403**：S2 对缺 token 的请求返回 202（空 body），对缺 `x-s2-ui-version` 的请求返回 403。202 在 S2 前端代码里被设计为"重试信号"——`ApiRequest._sendWithRetry` 遇到 202 会等 1 秒后重试最多 3 次。**202 实际上是 AWS WAF 的 challenge 机制**，不是 S2 自己的逻辑。

#### 2.4 JavaScript 分析

**为什么要分析 JS**：虽然已知 `aws-waf-token` 是关键，但不知道 token 从哪来、怎么生成的、有效期多久。

**过程**：下载 `BrowserEntry.tsx.js`（3MB gzip → 解压 2.9MB → js-beautify → 109K 行）。搜索关键词定位到：

- **L18157**：`const o = "/api/1"` — API base URL
- **L18228**：请求构造——`X-S2-UI-Version` 从 HTML `<meta name="s2-ui-version">` 读取（git commit hash），`X-S2-Client` 硬编码 `"webapp-browser"`
- **L18290**：`_modifyRequestBeforeStarting(e) {}` — 空方法，说明没有在 JS 层做额外 token 注入
- **L63503**：`AwsWaf` 作为 feature flag 存在（`key: "aws_waf", fallbackState: !0`）

**关键发现**：页面加载了 `https://c09bc9c04079.edge.sdk.awswaf.com/.../challenge.js` — 这是 **AWS WAF Bot Control** 的客户端 SDK。token 不是 S2 自己生成的，而是 AWS WAF 在浏览器端做 silent challenge 后写入的 cookie。

### Phase 2：TLS 指纹与 WAF 行为

#### 2.5 impit 初步测试

**假设**：impit 模拟 Chrome TLS 指纹 → 可能直接过 WAF。

**实验**：

```typescript
const client = new Impit({ browser: "chrome" });
// 首页 → 拿 cookie + ui-version → POST /api/1/search
```

**结果**：**不稳定**。第一次有时 200 有时 202，连续请求后全部 202。

**关键观察**：WAF 的行为是**概率性的**——首次请求可能因为 TLS 指纹看起来像 Chrome 而直接放行，但后续请求因为没有 `aws-waf-token` cookie 被拦截。一旦被拦截一次，IP 可能被标记为"需要 challenge"，短期内所有无 token 请求都被拦。

**202 响应体分析**（首次被拦截时的完整 HTML，2470 bytes）：

```html
<script type="text/javascript">
window.awsWafCookieDomainList = ['pdfs.semanticscholar.org'];
window.gokuProps = {
  "key": "AQIDAHjcYu/GjX+QlghicBgQ/7bFaQZ+m5FKCMDnO+vTbNg96AF...",
  "iv": "A6xrTwHhgAAAKxyT",
  "context": "EteR3QObGwHnBS5il7tLVfHNyP/H9etENie64E1f5T97YRTb..."
};
</script>
<script src="https://c09bc9c04079.ccf1e1ad.ap-northeast-1.token.awswaf.com/c09bc9c04079/4996efde3854/fba16e1c8e93/challenge.js"></script>
```

随后的 JS 逻辑是：`AwsWafIntegration.saveReferrer()` → `AwsWafIntegration.checkForceRefresh()` → `AwsWafIntegration.forceRefreshToken()` → `window.location.reload()`。浏览器执行这段代码后会刷新页面，此时 cookie 里已有 `aws-waf-token`。

`awsWafCookieDomainList` 指定了 token cookie 应该设置到哪些额外域名上（`pdfs.semanticscholar.org`），`gokuProps` 的三个字段（key/iv/context）是 challenge 参数——后续 solver 需要用到。

**补充实验**：Playwright 删除 `aws-waf-token` cookie 后搜索 → **仍然 200**。证实了：真浏览器（真 Chrome TLS 握手 + 能执行 challenge.js）即使没有 token cookie 也能过。WAF 的第一层是 TLS 指纹检查，通过后才是 token 检查。

#### 2.6 impit + 真实 token 压测

**关键问题**：token 有没有 rate limit？

**实验**：Playwright 获取最新 `aws-waf-token` → impit 带上 token 做搜索。

| 测试 | 结果 |
|------|------|
| 10 次连续（无间隔） | 10/10 成功，avg 3.1s/请求 |
| 5 次并发 burst | 5/5 成功，总耗时 6.0s |

**结论**：带 token 后无 rate limit，S2 内部 API 的瓶颈是后端处理时间（2-5s），不是限流。

### Phase 3：WAF Solver 调研与验证

#### 2.7 为什么要找 solver

impit 的 TLS 指纹有时能过 WAF（首次请求概率 200），但**不稳定且不可控**。需要一种可靠获取 `aws-waf-token` 的方式，不依赖浏览器。

**调研发现**：

| 项目 | Star | 语言 | 支持的 challenge 类型 |
|------|------|------|---------------------|
| xKiian/awswaf | 310 | Go+Python | SHA256 PoW + scrypt |
| jonathanyly/awswaf-solver-api | 50 | Python | SHA256 PoW + scrypt + **bandwidth (mp_verify)** |

#### 2.8 S2 的 challenge 类型

**实验**：触发 S2 的 202 响应 → 提取 `window.gokuProps` → 获取 `/inputs` → 查看 `challenge_type`。

**发现**：S2 用的是 `ha9faaffd...`（bandwidth challenge / mp_verify），这是三种类型中**最简单的**——不需要算力，只需要证明能上传一定大小的数据（difficulty=1 对应 1KB）。

**为什么 S2 用最简单的**：S2 不是金融/电商，不需要高强度反爬。bandwidth challenge 的作用是区分"能执行 JS 的真浏览器"和"纯 HTTP 客户端"——前者能运行 challenge.js 上传数据，后者不能。AWS WAF 可能默认配置就是 bandwidth，S2 没有升级到 PoW。

#### 2.9 Python solver 验证

**代码分析**：xKiian/awswaf 的 Python 版本只有 404 行（`aws.py` 201 行 + `verify.py` 49 行 + `crypto.py` 28 行 + `fingerprint.py` 126 行）。`verify.py` 的 `CHALLENGE_TYPES` 字典将三个 challenge type hash 映射到对应的 solve 函数，但 bandwidth 类型 (`ha9faaffd...`) 映射到字符串 `"mp_verify"` 而非函数——**未实现**。Go 版本的 `pow.go` 里 `SolveChallenge()` 遇到 bandwidth 直接返回 error。

jonathanyly/awswaf-solver-api（`Solver.py` + `SolutionTokenHandler.py` + `PayloadHandler.py`）实现了 bandwidth challenge：核心逻辑在 `compute_bandwidth()` 函数——根据 difficulty 生成 N 字节零数组的 base64（diff=1 → 1KB, diff=2 → 10KB...），然后通过 **multipart POST** 到 `/mp_verify`（不是 `/verify`）。

xKiian 的 solver 不支持 `mp_verify`，从 jonathanyly 的实现移植了 bandwidth challenge 解法到 xKiian 的框架（因为 xKiian 的指纹生成和加密模块更完整）。

**mp_verify 的原理**：

1. `GET /inputs?client=browser` → 拿到 `challenge`（含 `input`/`hmac`/`region`）+ `difficulty`
2. 生成伪造的浏览器指纹（GPU、canvas hash、plugins 等）→ AES-GCM 加密
3. 生成 `difficulty` 对应大小的零字节 base64 作为 "bandwidth proof"
4. Multipart POST 到 `/mp_verify`，body 含 `solution_data`（零字节）+ `solution_metadata`（加密指纹 + challenge + metrics + goku_props）
5. 收到 `{ "token": "..." }`

**Python curl_cffi 全流程**：0.16s 解出 token → 6 次搜索全部 200 ✅

### Phase 4：纯 TS 实现——漫长的排错

#### 2.10 初始移植

将 Python 的四个文件（`aws.py`/`verify.py`/`crypto.py`/`fingerprint.py`/`mp_verify.py`）的逻辑移植到 TS：

- AES-GCM → Node.js `crypto.createCipheriv("aes-256-gcm", ...)`
- CRC32 → Node.js `zlib.crc32()`
- 浏览器指纹 → JSON 对象，`JSON.stringify()`
- multipart body → 手动拼接字符串

**验证 AES-GCM 和 CRC32**：相同输入 → Python 和 TS 输出**完全一致**。数学层面没有差异。

**结果**：mp_verify 返回 200 + token，但**用 token 搜索返回 405 "Human Verification"**。

#### 2.11 405 vs 202 的区别

- **202**：WAF 认为"没有 token"→ 发 challenge 页面
- **405 + "Human Verification"**：WAF 认为"有 token 但不信任"→ 升级到 CAPTCHA

405 比 202 更严重——说明 token 本身被生成了，但 WAF 在后续验证中判定为**可疑**。

#### 2.12 错误假设 #1：GPU extensions 不完整

**观察**：TS 版本的 GPU profile 只有 3 个 WebGL extensions，Python 版本有 35-39 个。

**推理**：WAF 解密 token 里的指纹后，看到一个声称是 Chrome 但只有 3 个 extensions 的浏览器 → 判定伪造。

**修复**：用 `webgl.json`（xKiian/awswaf 附带的 4 个 GPU profile，35-39 个 extensions）。

**结果**：仍然 405。**Extensions 不是根因。**

#### 2.13 错误假设 #2：TLS 指纹差异

**交叉验证实验**（关键实验设计）：

| 谁生成 token | 谁用 token 搜索 | 结果 |
|-------------|----------------|------|
| Python curl_cffi | Python curl_cffi | ✅ 200 |
| Python curl_cffi | impit | ✅ 200 |
| TS/impit | Python curl_cffi | ❌ 405 |
| TS/impit | impit | ❌ 405 |

**用户的关键洞察**：_"你交换一下，用TS版生成token，用python请求，这不就知道了？"_ 这个交叉实验设计精准定位了问题——**TS 生成的 token 本身有问题**，不管谁来用都是 405。排除了"TLS 指纹绑定"的假设。

**JA3 指纹对比**（做了但结论错误）：

| 客户端 | JA3 | Akamai HTTP/2 |
|--------|-----|---------------|
| curl 原生 | `2800f914...` | — |
| impit chrome | `8277b135...` | `948837f5...` |
| curl_cffi chrome | `d3a6356d...` | `52d84b11...` |
| wreq-js chrome_142 | `904a0b3f...` | `52d84b11...` |

**错误结论**：以为 impit 的 JA3/Akamai 指纹不在 WAF 信任名单 → 导致 token 被降级。实际上这些指纹差异不影响 token 质量——**问题在 solver 代码**。

#### 2.13b 精确二分实验：Python 生成指纹 → impit 提交

为进一步隔离变量，设计了一个实验：Python 生成全部 payload 数据（指纹 + solution + metadata JSON），保存到文件，然后 impit 读取文件并提交 mp_verify。

**结果**：mp_verify 返回 200 + token，但 token 使用时 **405**。

**结论**：问题不在指纹数据质量（Python 生成的指纹数据也救不了 impit 提交的 token）——问题在 **HTTP 传输层**。这本该直接把排查方向指向 headers/multipart 编码，但当时被"TLS 指纹"的假设所遮蔽，没有继续追问"传输层还有什么差异"。

#### 2.14 错误假设 #3：Cookie jar / Session

**推理**：curl_cffi 的 `Session` 在 `/inputs` → `/mp_verify` 之间保持了 cookie jar + TLS session 复用，impit 没有。

**实验**：
1. 给 impit 加了 `tough-cookie` cookie jar
2. 检查 WAF 端点的 Set-Cookie → `/inputs` 和 `/mp_verify` **都没有返回任何 cookie**

**结论**：Cookie jar 不是问题。WAF 端点（`*.token.awswaf.com`）和 S2 域名是跨域的，cookie 不共享。

#### 2.15 wreq-js 引入（搜索发现的新方向）

**用户提示**：_"网上搜一下 impit 呢"_

**搜索发现 wreq-js**（sqdshguy/wreq-js，102⭐）——底层用 `wreq`（BoringSSL），和 curl_cffi 用同一类 TLS 库。

**关键区别**：impit 用 **rustls**（Rust 自实现 TLS），wreq-js 和 curl_cffi 用 **BoringSSL**（Chrome 的 TLS 库）。

**安装与 API 探索**：wreq-js 的 API 与 impit 不同——`createSession()` 返回 Promise（需要 await），session 的 cookie 管理通过 `session.setCookie(name, value, url)` 三参数形式（不是 `setCookie(cookieString, url)` 两参数）。初始测试因为 API 不熟悉浪费了一些时间。

**TLS 指纹对比**：wreq-js 的 Akamai HTTP/2 fingerprint 是 `52d84b11`，和 curl_cffi **完全一致**——证实了 BoringSSL 产生相同的 HTTP/2 SETTINGS 帧序列。

**实验**：wreq-js + Python token → **200 ✅**（5/5）。wreq-js + TS solver token → **405 ❌**。

**结论更新**：wreq-js 的 TLS 指纹确实和 curl_cffi 更接近（Akamai fingerprint 完全一致），但**TS solver 生成的 token 在两个 HTTP client 上都失败** → 再次确认问题在 solver，不在 TLS。wreq-js 的引入虽然没解决问题，但完成了一个重要排除：证明了即使 TLS 指纹和 curl_cffi 一模一样，TS solver 的 token 仍然失败。

#### 2.16 真正的根因：WAF 端点缺少浏览器 Headers

**发现过程**：用户明确要求 _"你不要偷懒，你最好仔细分析"_ 和 _"把库拉下来重新仔细研究，完整移植"_。回去重读了 Python solver 全部 5 个文件的每一行。关键发现在 `aws.py` 的 `__init__`：`waf.session.headers` 设了一整套浏览器 headers（`sec-ch-ua`、`sec-fetch-site`、`sec-fetch-mode`、`sec-fetch-dest`、`accept-encoding`、`accept-language`、`connection` 等）。这些 headers 不仅用于 S2 请求，也用于 **WAF 端点的 `/inputs` 和 `/mp_verify` 请求**。

而 TS 实现只在 `/mp_verify` 请求上设了 `Content-Type`。

**推理链条**：

1. AWS WAF 的 `/mp_verify` 端点不只验证 token 内容，还检查**提交请求本身**的 HTTP headers
2. 缺少 `sec-ch-ua`、`sec-fetch-*` 等 Chrome 特有的 headers → WAF 判定"提交者不是真浏览器"
3. 即使 token 内容正确（指纹合法、solution 合法），**提交渠道不可信** → token 被标记为低信任等级
4. 低信任 token → 使用时被升级为 CAPTCHA（405 "Human Verification"）

**修复**：在 `/inputs` 和 `/mp_verify` 请求上添加完整的浏览器 headers：

```typescript
const WAF_HEADERS = {
  "connection": "keep-alive",
  "sec-ch-ua-platform": '"Windows"',
  "user-agent": UA,
  "sec-ch-ua": '"Chromium";v="147", "Google Chrome";v="147", "Not.A/Brand";v="99"',
  "sec-ch-ua-mobile": "?0",
  "accept": "*/*",
  "sec-fetch-site": "cross-site",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
  "accept-encoding": "gzip, deflate, br, zstd",
  "accept-language": "en-US,en;q=0.9",
};
```

**验证**：

| 方案 | 缺 headers | 加 headers |
|------|-----------|------------|
| impit (rustls) | ❌ 405 | ✅ **10/10 200** |
| wreq-js (BoringSSL) | ❌ 405 | ✅ 10/10 200 |

**wreq-js 验证先行**（用户要求 _"试试"_ wreq-js）：wreq-js + 完整 WAF_HEADERS + TS solver → **10/10 200 ✅**。这是首次纯 TS 方案成功。

但此时仍不清楚是 headers 修复了问题，还是 wreq-js 的 BoringSSL TLS 也是必需的。

**用户的最终验证提示**：_"那么你保持其他不动，把库换成 impit 呢"_ — 保持完整 WAF_HEADERS 不变，只把 wreq-js 换回 impit → **10/10 200 ✅**。

这个实验直接证伪了持续多个小时的"TLS 指纹是根因"假设。impit（rustls，JA3 和 curl_cffi 完全不同）加上正确的 headers 后也 10/10 成功，说明**从头到尾只需要加 headers，不需要换 HTTP client，不需要换 TLS 引擎**。

**核心教训**：如果在最初移植 TS solver 时就完整复制了 Python `waf.session.headers` 里的所有 headers（而不是只复制了 Content-Type），整个 TLS 指纹排查路径（§2.13、§2.14、§2.15 共计 ~2 小时）都不需要走。

## 3. 设计讨论与关键决策

### 3.1 S2 内部 API 的额外价值是否值得维护

**公开 API 已有**：title, abstract, authors, year, doi, citationCount, fieldsOfStudy, openAccessPdf
**内部 API 额外**：TLDR, citationVelocity, numKeyCitations, scorecardStats, 聚合统计(top authors/venues/years), isPdfVisible, entities, cues

**当前判断**：对 CiteMine 现阶段（检索 + DR），公开 API 的字段已经足够。内部 API 的额外数据在"热门论文发现"、"领域趋势分析"等未来功能中才有价值。

**能力矩阵（第一原则 #18）**：内部 API 独占的格子是"聚合统计 + citation velocity"。这个格子目前没有 CiteMine 功能需要占——不构成独占需求。但技术路径已打通，**未来需要时可以零成本启用**。

### 3.2 impit vs wreq-js vs curl_cffi

**验证结果**：三者在加上完整浏览器 headers 后都能通过 WAF。差异在 TLS 精度：

| 库 | TLS 引擎 | Akamai 指纹 | 是否项目已有 |
|---|---------|------------|------------|
| impit | rustls | `948837f5` | ✅ 已有 |
| wreq-js | BoringSSL (wreq) | `52d84b11` (=curl_cffi) | ❌ 需新增 |
| curl_cffi | BoringSSL (curl-impersonate) | `52d84b11` | ❌ Python |

**决策**：用 **impit**（已有依赖），不引入 wreq-js。TLS 精度差异在 S2 场景下不影响结果（AWS WAF 对 S2 的配置足够宽松，bandwidth challenge + 正确 headers 就够了）。

### 3.3 WAF solver 是否应该移植为正式模块

**不在本次实施**。原因：

1. 公开 API 已满足当前需求（第一原则 #0："先问该不该做"）
2. WAF 的 challenge.js 会随 AWS 更新而变化——solver 代码是**工具知识**（第一原则 #16），维护成本持续存在
3. xKiian/awswaf 和 jonathanyly/awswaf-solver-api 都在活跃更新（分别 19 次和多次 commit），说明 AWS 确实在改
4. 技术方案已完整验证，代码可随时从本实验记录恢复

## 4. 技术方案（已验证可行）

### 4.1 完整链路

```
                        ┌─────────────────────────────────────┐
                        │  AWS WAF (ap-northeast-1)           │
                        │  *.token.awswaf.com                 │
                        ├─────────────────────────────────────┤
                 ┌──────│  GET /inputs?client=browser         │
                 │      │  POST /mp_verify (multipart)         │
                 │      └─────────────────────────────────────┘
                 │                    │
    ┌────────────▼──────────┐        │ aws-waf-token
    │  WAF Solver (纯 TS)    │        │ (~294 chars, ~4天有效)
    │                        │        │
    │  1. 触发 202 challenge │        │
    │  2. 提取 gokuProps     │        │
    │  3. GET /inputs        │──WAF_HEADERS
    │  4. 生成浏览器指纹      │
    │     (AES-GCM + CRC32)  │
    │  5. POST /mp_verify    │──WAF_HEADERS
    │  6. 获得 token          │
    └────────────┬──────────┘
                 │
    ┌────────────▼──────────┐     ┌──────────────────────────┐
    │  impit                 │     │  S2 Internal API          │
    │  browser: "chrome"     │────▶│  POST /api/1/search       │
    │  + aws-waf-token cookie│     │  + x-s2-client            │
    │  + tough-cookie jar    │     │  + x-s2-ui-version        │
    └───────────────────────┘     └──────────────────────────┘
```

### 4.2 关键依赖

| 组件 | 来源 | 用途 |
|------|------|------|
| impit | 项目已有 | HTTP client + TLS 指纹 |
| tough-cookie | 项目已有 | Cookie jar |
| Node.js crypto | 内置 | AES-256-GCM 加密 |
| Node.js zlib | 内置 | CRC32 |
| webgl.json | xKiian/awswaf | GPU 指纹数据（4 profile，8KB） |
| AES 硬编码 key | challenge.js 逆向 | `6f71a51...`（256-bit） |

**零额外依赖**，全部用项目已有的库 + Node.js 内置模块。

### 4.3 性能数据

| 步骤 | 耗时 |
|------|------|
| 触发 202 challenge | ~80ms |
| GET /inputs | ~50ms |
| 生成指纹 + AES 加密 | <1ms |
| POST /mp_verify | ~100ms |
| **总 solve 时间** | **~150-200ms** |
| Token 有效期 | **~4 天** |
| 搜索响应时间 | 2-8s（S2 后端处理） |

### 4.4 WAF Challenge 类型参考

| Type Hash | 名称 | 难度 | S2 使用 |
|-----------|------|------|---------|
| `h7b0c470f...` | SHA256 hashcash PoW | 中（需算力） | ❌ |
| `h72f957df...` | scrypt PoW | 高（需算力+内存） | ❌ |
| `ha9faaffd...` | bandwidth verify | **低**（上传 N 字节） | ✅ diff=1 (1KB) |

S2 的 bandwidth challenge 是最简单的类型——只需上传 1KB 零字节证明"有上传能力"。Binance、HuggingFace 等高价值目标用 PoW 类型。

## 5. 错误路径回顾（Why 分析）

### 5.1 为什么走了这么多弯路

**根因**：排错时**变量控制不严谨**。

核心错误是在首次发现 405 时，**同时改了多个变量**（指纹数据 + HTTP client + headers），然后基于"Python 能、TS 不能"这个观察得出了"TLS 指纹差异"的结论。这个结论在 JA3 指纹对比数据的支持下看起来很可信，导致后续大量时间花在 TLS 层面（尝试 wreq-js、对比 BoringSSL vs rustls）。

正确的排错方法应该是**单变量控制**：

1. 先确认 TS 生成的 token 本身是否有效（交叉验证——用户提出的）
2. 确认无效后，对比 token 生成过程的每个步骤（指纹、加密、multipart 编码、HTTP headers）
3. 逐个替换直到找到差异

实际上用户在中间提了两个关键建议：
- _"你交换一下"_ → 直接定位到 token 质量问题
- _"你保持其他不动，把库换成 impit 呢"_ → 直接证伪 TLS 假设

### 5.2 为什么 headers 这么重要

AWS WAF 的 mp_verify 端点不仅验证提交的 payload 内容（指纹+solution），还检查**提交请求本身**的 HTTP 特征。这符合 AWS WAF 的分层防御设计：

```
Layer 1: TLS 指纹 → 粗筛（curl/Python 直接拦）
Layer 2: JS Challenge → 中筛（不能执行 JS 的拦）
Layer 3: HTTP Headers → 细筛（缺 sec-ch-ua 等的标记为可疑）
Layer 4: 指纹验证 → 精筛（假指纹的降级为 CAPTCHA）
```

impit 过了 Layer 1（TLS 指纹足够像 Chrome），solver 过了 Layer 2（能解 challenge），但**缺 headers 在 Layer 3 被标记**。标记结果是 token 被降级，不是被拒绝——所以 mp_verify 仍然返回 200 + token，但 token 的信任等级低，后续使用时触发 CAPTCHA。

Python curl_cffi 的 `Session` 在构造时设了完整的 `session.headers`，所有通过该 session 发出的请求都自动带上这些 headers。这是 curl_cffi 成功的隐含原因——不是因为它做了什么特殊的事，而是因为它的默认行为（session-wide headers）恰好满足了 WAF 的要求。

### 5.3 教训总结

1. **单变量控制**：排错时一次只改一个变量。"Python 能 TS 不能"时，应该先确定是"输入差异"还是"传输差异"——交叉验证是最快的方法
2. **不要被关联性误导**：JA3 指纹不同 ≠ JA3 是问题原因。相关性 ≠ 因果性
3. **检查隐含行为**：curl_cffi 的 `Session` 自动带 headers 是个**隐含行为**——代码里没有显式写"发 mp_verify 时带 sec-ch-ua"，但 session-wide headers 默认生效。移植时只看了显式代码，漏了隐含上下文

## 6. 开放问题

1. **Token 续期策略**：Token 有效期 ~4 天，但 WAF 可能在 IP 信誉变化时提前失效。需要一个"检测 token 失效 → 自动重新 solve"的机制
2. **AWS WAF 更新频率**：challenge.js 的加密 key（`6f71a51...`）是硬编码的。如果 AWS 换 key，solver 就失效。xKiian/awswaf 的 commit 历史可以作为更新频率的参考
3. **S2 后端可能加强防护**：当前 S2 用最简单的 bandwidth challenge（diff=1），未来可能升级到 PoW 或直接禁用内部 API。这是不可控风险
4. **Rate limit 边界**：10 次顺序 + 5 次并发测试通过，但没测过更大规模。S2 可能有隐含的 per-IP 或 per-token 限流

## 7. 信息来源

**开源 solver：**
- [xKiian/awswaf](https://github.com/xKiian/awswaf) — Go+Python WAF solver，310⭐，MIT
- [jonathanyly/awswaf-solver-api](https://github.com/jonathanyly/awswaf-solver-api) — Python FastAPI solver，50⭐

**AWS 官方文档：**
- [AWS WAF Challenge and CAPTCHA actions](https://docs.aws.amazon.com/waf/latest/developerguide/waf-captcha-and-challenge.html)
- [Using AWS WAF intelligent threat mitigations with cross-origin API access](https://aws.amazon.com/blogs/networking-and-content-delivery/using-aws-waf-intelligent-threat-mitigations-with-cross-origin-api-access/)

**TLS 指纹分析：**
- [The Lab #53: Bypassing AWS WAF](https://substack.thewebscraping.club/p/bypassing-aws-waf-scraping) — Pierluigi Vinciguerra
- [Capsolver: Top 5 AWS WAF Solver Tools](https://www.capsolver.com/blog/aws-waf/top-aws-solver-ranking)
- [Anti-Captcha: Bypass Amazon WAF (AmazonTaskProxyless)](https://anti-captcha.com/apidoc/task-types/AmazonTaskProxyless) — gokuProps 参数文档

**HTTP Client 库：**
- [apify/impit](https://github.com/apify/impit) — Rust+rustls，impit Node.js bindings
- [sqdshguy/wreq-js](https://github.com/sqdshguy/wreq-js) — Rust+BoringSSL，wreq Node.js bindings
- [Crawlee: Impit HTTP Client guide](https://crawlee.dev/js/docs/guides/impit-http-client) — impit vs got-scraping vs curl-impersonate 对比

**S2 官方：**
- [S2 API Documentation](https://api.semanticscholar.org/api-docs/)
- [S2 API Tutorial](https://www.semanticscholar.org/product/api%2Ftutorial)
- S2 前端 JS：`cdn.semanticscholar.org/bc669961c407e17a/js/BrowserEntry.tsx.js`（commit `c3fceee319d02b2efc3d951ffa81936972440bf3`）

**指纹验证工具：**
- [tls.peet.ws/api/all](https://tls.peet.ws/api/all) — JA3/JA4/Akamai HTTP/2 fingerprint checker
