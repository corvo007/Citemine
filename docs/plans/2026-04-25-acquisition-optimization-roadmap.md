# Acquisition 管线优化路线图

> 日期：2026-04-25
> 状态：设计完成，**待实施**（不在本次清理批中）
> 关联：`docs/research/2026-04-23-scihub-ddos-guard-and-acquisition-optimization.md`（源调研，有完整背景与 scihub-cli 借鉴细节）

## 1. 范围与定位

源调研文档 §4 列出 7 项待实施优化，本次（2026-04-25）讨论时决定**整体推迟**——独立成本不低，且需要测试集和数据驱动决策，不适合塞进当前 bug 清理批。

本文档把 7 项各自细化到可独立动手的颗粒度，附 ROI / 复杂度 / 风险 / 与其他工作的依赖。后续启动时按本文档拣选实施。

**变更记录**：
- 2026-04-25 §2.4（出版商特定 URL 转换）放弃。
- 2026-04-25 调研补全 §2.1 / §2.3 / §2.5 / §2.7 实施细节；新增 §2.8（fast-fail hosts）。

**关键限制**：本路线图**不包括** DOI publisher routing（已独立成 `2026-04-25-doi-publisher-routing.md`）。两者方向相关但 scope 独立。

## 2. 优化清单（原 7 项，§2.4 放弃 + 新增 §2.8，共 7 项）

### 2.1 域名级 User-Agent 切换

**问题**：当前 `HttpClient.ts` 默认 UA 是 `citemine/1.0`，缺少 contact email（CrossRef polite pool 不识别）；MDPI 等少数出版商对默认 UA 返回 403、对 `curl/8.x` 返回 200。

**调研结论（2026-04-25）**：扫了 25 个目标出版商 + 4 个开源 scraper 项目源码，**MDPI 是已知唯一明确做反向 UA 白名单的出版商**。其他大出版商按拦截层分三类，UA 不是决定性因素。详见调研结果（本文档 §6）。

**三档 UA 设计**：

| 档位 | UA 值 | 用途 |
|------|-------|------|
| 默认 polite | `citemine/1.0 (+https://github.com/<owner>/citemine; mailto:<contactEmail>)` | metadata API + OA PDF 下载（CrossRef/OpenAlex/Unpaywall 检测到 `mailto:` 进 polite pool；arXiv/PMC 鼓励标识 UA） |
| 反向白名单 | `curl/8.4.0` | **仅 MDPI**（`mdpi.com` / `mdpi-res.com` / `pub.mdpi.com`） |
| 浏览器（impit 默认） | impit 0.12 默认 Chrome 124+ on Windows + TLS fingerprint 对齐 | 调用 publisher landing page（HtmlExtractor / pdf:html_landing 路径）显式开启 |

**做法**：
- `HttpClient.ts` 加 `UA_BY_DOMAIN: Array<[RegExp, string]>` 静态映射 + `selectUserAgent(url)` 函数
- 子域匹配用尾部 anchored regex `/(^|\.)mdpi(-res)?\.com$/i`，自动覆盖所有子域，避免 `includes` 误命中（如 `mdpi.evil.com`）
- 默认 polite UA 从 `runtimeSettings.contactEmail` 动态拼装（已在 2026-04-25 清理批支持可写）
- 浏览器 UA 仅由特定 provider（HtmlExtractor）显式 opt-in 触发，不进 `UA_BY_DOMAIN` 默认表

**实施伪代码**：
```ts
const POLITE_UA = (email: string) =>
  `citemine/1.0 (+https://github.com/<owner>/citemine; mailto:${email})`;
const CURL_UA = "curl/8.4.0";
const UA_BY_DOMAIN: Array<[RegExp, string]> = [
  [/(^|\.)mdpi(-res)?\.com$/i, CURL_UA],
];
function selectUserAgent(url: string, contactEmail: string): string {
  const host = new URL(url).hostname.toLowerCase();
  for (const [re, ua] of UA_BY_DOMAIN) if (re.test(host)) return ua;
  return POLITE_UA(contactEmail);
}
```

**实施位置**：`src/Lib/HttpClient.ts`

**ROI**：中——MDPI 直接受益；CrossRef/OpenAlex/Unpaywall 进 polite pool 后限速放宽是隐性收益（避免高峰期 429）

**复杂度**：低（~50 行）

**风险**：低——MDPI 一条规则有 OSS 项目独立验证；polite UA 是出版商鼓励的形态而非反例

**前置依赖**：无。`contactEmail` 设置已就绪

**不做**：
- ❌ Googlebot UA fallback——出版商一般做 IP 反向 DNS 验证，伪造 IP 又违反 robots
- ❌ 学 scihub-cli 的 `auto_tuning.json` 在线学习——CiteMine 用户量 0 没数据，过早抽象（参考第一原则 #14）

---

### 2.2 低置信度 DOI 跳过

**问题**：某些"伪 DOI"明显不可能在 SciHub/付费出版商找到全文：
- DOI 含 `.pdf`：通常是 metadata 抓取时把 PDF URL 误存为 DOI
- DOI 含 `978-`：ISBN（书籍）
- DOI 含多个下划线：会议摘要 / 数据集 ID

每次都尝试 SciHub + Unpaywall = 浪费 ~2s/篇。

**做法**：在 `AcquisitionPipeline.ts` 入口加 `validateDoi(doi)` gate：
- `invalid`（不匹配 `^10\.\d+\/`）→ 直接返回 null，不进 dispatch
- `low_confidence`（含 `.pdf` / `978-` / 多 `_`）→ 跳过 SciHub（universal mirror 浪费），允许其他 provider 试（OA 链接 / PMC 还可能成功）
- `valid` → 正常分发

**实施位置**：可放在 `src/Lib/DoiPrefix.ts`（和 `getPublisherByDoi` 同 module，DOI 入口分析）；或独立 `src/Lib/DoiQuality.ts`

**ROI**：中——长尾 DOI 比例不高但累计每查询 0.5-1s

**复杂度**：低（~30 行）

**风险**：误判——某些会议论文 DOI 含下划线。需要规则保守，从严到宽迭代

**前置依赖**：与 DOI publisher routing 共享 DOI 入口分析的位置；建议**在 publisher routing 落地后再做**，避免文件结构反复

---

### 2.3 Challenge / Paywall 快速检测

**问题**：响应是 HTML 而非 PDF（被反爬拦截 / paywall 登录页）时，目前依赖 OCR 阶段最终失败，浪费下载 + 写盘 + OCR 整条链路时间。

**调研结论（2026-04-25）**：[scihub-cli `challenge_detection.py`](https://github.com/Oxidane-bot/scihub-cli/blob/master/scihub_cli/core/challenge_detection.py)（MIT 许可）有几乎可直接移植到 TS 的成熟实现。**不引入第三方库**——`is-antibot` 等候选库覆盖的 30+ provider 在学术场景几乎不命中，没有独占价值（第一原则 #18 能力矩阵判断）。

**检测层级**（按可靠性优先级，从高到低）：

1. **Header 优先**——CF 官方信号 `cf-mitigated: challenge`，比 HTML 字符串稳定得多（HTML 内容随版本/语言变，header 不会）
2. **HTML 联合关键词**——Akamai 必须三关键词共现避免误伤
3. **Paywall 兜底**——多关键词组合 + host 加权 + HTML 体积 < 50KB 才判定，避免 `subscribe` 一词误伤真实文章页

**完整关键词清单（按供应商分组，case-insensitive 匹配）**：

| 供应商 | 检测信号 | 备注 |
|--------|---------|------|
| **Cloudflare** | Header: `cf-mitigated: challenge`（最可靠）；HTML: `just a moment...`, `attention required! \| cloudflare`, `cloudflare ray id`, `cf-error-details`, `window._cf_chl_opt`, `__cf_chl`, `/cdn-cgi/challenge-platform/`, `enable javascript and cookies to continue` | Status 403/503 corroborate |
| **Akamai** | HTML 三词联合：`access denied` AND `errors.edgesuite.net` AND `don't have permission to access` | 单看 `access denied` 误伤极高；`Reference #` 排除 `#30.` 前缀（源站 SSL，不是 bot 拦截） |
| **AWS WAF / Imperva** | `captcha.awswaf.com`, `captchascript.rendercaptcha`, `verify that you're not a robot`, `/_Incapsula_Resource`, `incap_ses_` cookie | Springer 用 Imperva |
| **CAPTCHA** | `recaptcha/api.js`, `grecaptcha.render`, `h-captcha`, `cf-turnstile` | — |
| **付费墙（强）** | 组合：`purchase this article`, `buy article`, `rent this article`, `get access`, `paywall`, `subscribers only`, `institutional login`, `institutional access`, `openathens`, `shibboleth`, `sign up or log in to continue` | 任一命中即判 paywall |
| **付费墙（弱，需联合）** | `subscribe`, `subscription`, `purchase` | **不单独使用**，必须与上面强关键词或 publisher host 联合 |
| **DataDome / PerimeterX** | DataDome: cookie `datadome`, header `x-datadome`；PerimeterX: cookie `_px`, `_pxhd`, `_pxvid`, HTML `Press & Hold` | 学术场景罕见，低优先级 fallback |

**实施**：移植 scihub-cli `challenge_detection.py` → TS，新建 `src/Lib/HtmlChallengeDetector.ts`：

```ts
export type ChallengeKind = "cf_challenge" | "akamai_block" | "aws_waf" | "captcha" | "paywall";

export function detectChallenge(
  html: string,
  headers?: Headers,
  hostHint?: string,
): ChallengeKind | null {
  // 1. Header 优先
  if (headers?.get("cf-mitigated") === "challenge") return "cf_challenge";
  // 2. 联合关键词（Akamai 三词共现 / CF JS challenge / WAF / CAPTCHA）
  // 3. Paywall 兜底（强关键词命中 OR 弱关键词 + paywall host）
  ...
}
```

下载管线在拿到 HTML response 后立即调用，命中即 `Result.fail("challenge:<kind>")`，跳过 OCR，trace event 记录类别。

**v1 不前置测试集**：基于调研关键词直接实施，发现误伤再补测试集迭代规则（用户决策 2026-04-25）。需在 trace 里区分 `paywall_detected` vs `challenge_detected`，便于运维识别误伤——前者是产品该绕到的（换 provider），后者是 host 暂时不可用（fast-fail）。

**实施位置**：新建 `src/Lib/HtmlChallengeDetector.ts`；调用方 `src/Providers/Download/FetchDownload.ts`（fetch path）+ `BrowserDownload.ts`（browser path）

**ROI**：高——避免下载 HTML 写盘 + OCR 失败的整条浪费链路（每篇可能省 5-15s）

**复杂度**：中（~70 行，不含测试集）

**风险**：误判付费墙（真实文章页含弱关键词）→ v1 实施后从 trace 监控误伤率，再补测试集

**前置依赖**：建议配合 provenance 追踪埋点（`error.category`），但不强依赖——v1 可在 provenance 之前完成

---

### 2.4 ~~出版商特定 URL 转换~~（**放弃**，2026-04-25）

**放弃原因**：dispatch 是 DOI-first 链路（DOI → Unpaywall / SciHub / API → PDF URL），不存在"从 search provider 给的 abstract URL 推导 PDF URL"这个场景。原 §2.4 的问题前提（"当前只能用 search provider 给出的 abstract 页面"）不成立，规则推导多余。如果 Unpaywall / SciHub 都拿不到 PDF URL，再多 URL 转换规则也不会变出 paywalled 全文——真正的瓶颈在 PDF source provider 本身，不在 URL 推导。

**保留记录避免重新考虑**：未来如果发现 dispatch 链路确实需要从 abstract URL 反推 PDF URL（例如新增 provider 只返回 abstract URL 不返回 DOI），重新评估时再恢复本节。

---

### 2.5 Download 响应 HTML 嗅探

**问题**：`DownloadStep.ts` 当前依赖 Content-Type 判断；对方服务端可能误标，导致 HTML 被当 PDF 写盘。

**调研结论（2026-04-25）**：候选 npm 库（`file-type` / `magic-bytes.js` / `is-html` / `mime-types`）都不独占能力格子——`file-type` v22 强制 Node ≥22 + 不识 HTML、`is-html` 不识 PDF、`magic-bytes.js` 包含数百格式但 CiteMine 只用 2 种。**手写 ~25 行**比引库更合适（第一原则 #16/#18）。

**实施**：新建 `src/Lib/ContentSniff.ts`，函数 `sniffContent(buf: Uint8Array) → "pdf" | "html" | "unknown"`。

**算法**：
- **PDF magic** `%PDF-`（`0x25 0x50 0x44 0x46 0x2D`）在前 1024 字节内（PDF 1.7 §7.5.2 允许前缀少量垃圾字节）
- **HTML**：跳 BOM + leading whitespace 后，前 2KB ASCII lowercase 匹配 `<!doctype html` / `<html` / `<head` / `<body` / `<script` / `<meta`
- 三态返回，`unknown` 不强行判定（让下游决定 fail-fast 还是写盘）

**伪代码**（实施草案）：
```ts
const PDF_MAGIC = Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d); // %PDF-
const HTML_MARKERS = ["<!doctype html", "<html", "<head", "<body", "<script", "<meta"];

export type SniffedType = "pdf" | "html" | "unknown";

export function sniffContent(buf: Uint8Array): SniffedType {
  const head = buf.subarray(0, Math.min(buf.length, 1024));
  if (indexOfBytes(head, PDF_MAGIC) !== -1) return "pdf";
  // 跳 BOM + leading whitespace
  let start = 0;
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) start = 3;
  while (start < buf.length && [0x20, 0x09, 0x0a, 0x0d].includes(buf[start])) start++;
  const sample = new TextDecoder("utf-8", { fatal: false })
    .decode(buf.subarray(start, Math.min(buf.length, start + 2048)))
    .toLowerCase();
  if (HTML_MARKERS.some((m) => sample.includes(m))) return "html";
  return "unknown";
}
```

**调用点**：在写盘前嗅探响应前 4-8KB（取 `Math.min(contentLength, 8192)` 即可，无需缓冲整体）。`html`/`unknown` → fail fast 不写盘。stream 模式下累积 ≥1024 字节后立即判断，不通过则 abort 流避免下载完整 HTML 错误页。

**特殊场景**：
- gzip/brotli/chunked：impit/undici 默认自动解压重组，不需要特殊处理
- 加密/损坏 PDF：magic `%PDF-` 不变 → sniff 仍判 pdf，损坏由下游 OCR/MuPDF 报错（正确分层：sniff 只防"内容类型欺骗"）

**实施位置**：新建 `src/Lib/ContentSniff.ts`；调用方 `src/Providers/Download/FetchDownload.ts` + `BrowserDownload.ts`

**参考实现**：[WHATWG MIME Sniffing Standard](https://mimesniff.spec.whatwg.org/)、[Node undici extractMimeType](https://github.com/nodejs/undici/blob/main/lib/web/fetch/util.js)、[Go net/http.DetectContentType](https://pkg.go.dev/net/http#DetectContentType)

**ROI**：中——简单挡住明显的 HTML 响应，节省后续 OCR 失败链路

**复杂度**：低（~25 行 + ~10 行测试）

**风险**：低——magic number 是标准做法，规则保守

**前置依赖**：无。和 §2.3 是"轻量版"互补关系——§2.5 拦最明显的 case（magic number），§2.3 给具体类别（CF/Akamai/paywall）

---

### 2.6 自动调优配置

**问题**：长期运维积累的经验（哪些镜像稳定、哪些出版商需要特殊 UA、哪些 DOI 模式不值得尝试）目前都硬编码在代码里，调整需要改代码 + 部署。

**做法**：抽到 `${DATA_DIR}/auto_tuning.json`：
- UA 覆盖（哪些域名用 curl UA / 浏览器 UA）
- 镜像优先级和黑名单
- 超时覆盖（哪些出版商需要更长 timeout）
- DOI 跳过模式补充

启动时加载，运行时只读。

**实施位置**：新建 `src/Lib/AutoTuning.ts`；hooks 嵌入到 §2.1（UA）/ SciHub provider（镜像）等。

**ROI**：低（短期）/ 中长期：可调性提高，不需要重新部署

**复杂度**：中（~100 行 + 各 hook 点改造）

**风险**：把 hard-coded 决策搬到 JSON，无收益反增维护成本——**仅在已经积累足够运维数据时启动**。

**前置依赖**：实施前应该有至少 3 个月的 trace 数据 + 已经手动调过 2-3 次硬编码值。否则等于过早抽象

**判断标准**：CLAUDE.md 第一原则 #14"看到连锁修补就追溯第一个决策"——如果发现自己反复改某 3-5 处硬编码值，就是该上配置层的信号

---

### 2.7 SciHub 镜像清单更新 + 全镜像冷却

**问题**：当前 3 个 SciHub 镜像（mk / vg / ru）配置过时——`sci-hub.ru` 已 302 重定向到新主域 `sci-hub.jp`；全镜像失败时后续每篇论文重复触发完整扫描。

**调研结论（2026-04-25 实测探测）**：SciHub 主域已迁移到 `sci-hub.jp`（站在 DDoS-Guard 后），`sci-hub.ru/.st/.box` 都自动 302 到 jp；CF-fronted 镜像 `sci-hub.ee/.ren/.vg` 直连可达，无 challenge。原假设"DDoS-Guard 全面拦截"过于悲观——实测首请求即拿到 302 + DDG cookies，无 JS challenge。

**镜像清单更新**：

```ts
// src/Providers/PdfSource/SciHub.ts
const FALLBACK_MIRRORS = [
  // DDG-fronted（实际后端都是 sci-hub.jp，3 个入口冗余分散单点）
  "https://sci-hub.ru",
  "https://sci-hub.se",
  "https://sci-hub.box",
  // CF-fronted（无 challenge，scihub-cli 标 "easy tier"）
  "https://sci-hub.ee",
  "https://sci-hub.ren",
  "https://sci-hub.vg",
];
```

去掉 `sci-hub.mk`（CiteMine 历史失败率高）。**死镜像不要再列**：`sci-hub.se`（DNS fail 后已转向）、`sci-hub.lu`、`sci-hub.mksa.top` 都已死亡——不过实测 `sci-hub.se` 域名仍解析到 DDG 入口（302 到 jp），保留。

**冷却策略升级**（比原路线图 600s 平推更合理）：

```ts
// SciHub.ts module-level state
let perMirrorFailedAt: Record<string, number> = {};
let allMirrorsFailedAt: number | null = null;
let allFailureCount = 0;

const PER_MIRROR_COOLDOWN_MS = 60_000;       // 单镜像失败 60s
const GLOBAL_COOLDOWN_BASE_MS = 300_000;     // 全镜像失败 300s 起步
const GLOBAL_COOLDOWN_MAX_MS = 1_800_000;    // 上限 30min

function nextGlobalCooldown(): number {
  const ms = Math.min(GLOBAL_COOLDOWN_BASE_MS * 2 ** allFailureCount, GLOBAL_COOLDOWN_MAX_MS);
  allFailureCount++;
  return ms;
}

// 任一镜像成功 → 重置全局退避计数
function onMirrorSuccess() { allFailureCount = 0; allMirrorsFailedAt = null; }
```

依据：DDoS-Guard cookie `__ddg10_` TTL 20min，CF rate-limit 60-300s，5min 起步足以让对端解锁，30min 是用户耐心上限。

**DDG cookie 复用**：在 SciHub provider 内**保留 DDG cookies**（`__ddg1_/8_/9_/10_`）跨请求复用，模拟正常用户会话，触发 challenge 概率显著降低。

**实施位置**：`src/Providers/PdfSource/SciHub.ts`

**ROI**：中——SciHub 整体不可达时每查询省 ~3s × 镜像数；镜像清单更新提升单查询命中率

**复杂度**：低（~30 行：单/全镜像两级冷却 + 指数退避 + cookie jar）

**风险**：跨查询状态——daemon 重启后丢失（无所谓，状态本来就是 ephemeral 的）

**前置依赖**：无

**不接 Anna's Archive**：法律风险更高（2026-01 Spotify 永久禁令 + 2026-04-15 $322M 默认判决）+ 与 SciHub 数据重叠 95%+（SciHub 2021 后停止上传，二者覆盖几乎一致）。如果将来要加，单独做 opt-in provider 默认禁用，不混入 SciHub fallback 链

---

### 2.8 Fast-fail Host 名单（**新增**，2026-04-25）

**问题**：调研 §2.1 时发现 Elsevier (sciencedirect)、Wiley、T&F、ResearchGate、Academia.edu、IEEE Xplore 等出版商**任何 UA / cookie 技巧都救不了**——它们靠 TLS fingerprint + institutional token + 时效 session 鉴权，仅当用户有机构订阅 + 完整浏览器 session 时才能下载。当前 dispatch 仍会尝试这些 host，浪费 fetch + 拦截响应处理时间。

**作用范围（重要澄清）**：fast-fail 是**单条候选 URL 跳过**，不是**整篇论文放弃**。dispatch 拿到的候选 URL 列表照常遍历——命中名单的 URL 不发 HTTP 请求直接跳过，继续试 SciHub mirrors / Unpaywall OA locations / PMC / arXiv 等其他候选。论文是否最终获取到，由整个候选列表的命中情况决定。

```
DOI → dispatch 候选 URL 列表 [
  "https://www.sciencedirect.com/...",   ← §2.8 命中 → skip（不 fetch）
  "https://sci-hub.ee/...",              ← 继续试
  "https://europepmc.org/.../pdf",       ← 继续试
]
```

**做法**：在 `PdfSourceDispatch.ts` 引入 `FAST_FAIL_HOSTS` 名单，命中即跳过该候选 URL 的 download 尝试，记录 `provider_skip` trace event：

```ts
// src/Lib/PaywallHosts.ts
export const FAST_FAIL_HOSTS: RegExp[] = [
  /(^|\.)sciencedirect\.com$/i,
  /(^|\.)onlinelibrary\.wiley\.com$/i,
  /(^|\.)tandfonline\.com$/i,
  /(^|\.)researchgate\.net$/i,
  /(^|\.)academia\.edu$/i,
  /(^|\.)ieeexplore\.ieee\.org$/i,
];

export function isFastFailHost(url: string): boolean {
  const host = new URL(url).hostname.toLowerCase();
  return FAST_FAIL_HOSTS.some((re) => re.test(host));
}
```

调用点：`PdfSourceDispatch` 拿到候选 URL 后先过 `isFastFailHost`，命中则不调用 download provider，直接跳到下一候选（SciHub / Unpaywall OA location 等）。

**配合 §2.3 协同**：§2.3 是"已经下载到 HTML 拦截页才识别"，§2.8 是"根本不发请求就跳过"——两者不冲突，§2.8 是更早期的优化。

**与 Browser Download 的关系**：Browser Download（`docs/plans/2026-04-24-browser-download-design.md`）通过用户浏览器机构 session 处理这些 host，**Browser provider 不受 fast-fail 限制**——名单只用在 fetch 路径。

**实施位置**：新建 `src/Lib/PaywallHosts.ts`；调用方 `src/Services/Online/PdfSourceDispatch.ts`（fetch path 入口）

**ROI**：中——节省 6 个高频 paywalled 出版商的无效 fetch 尝试

**复杂度**：低（~30 行）

**风险**：低——这些 host 当前成功率本来就极低（CiteMine 4-23 调研已确认），跳过不会丢实际下载

**前置依赖**：无

**来源**：[scihub-cli `FAST_FAIL_SKIP_CHALLENGE_DOWNLOAD_HOSTS`](https://github.com/Oxidane-bot/scihub-cli/blob/master/scihub_cli/config/domains.py)

**未来扩展**：当真实运维数据出现新的"换 UA 也救不了"的出版商时追加，不要在路线图阶段穷举

---

## 3. ROI / 优先级矩阵

| 优化 | ROI | 复杂度 | 风险 | 推荐顺序 |
|------|-----|--------|------|---------|
| §2.5 HTML 嗅探 | 中 | 低 | 低 | **第 1 批** |
| §2.7 SciHub 镜像 + 冷却 | 中 | 低 | 低 | **第 1 批** |
| §2.1 域名 UA | 中 | 低 | 低 | **第 1 批** |
| §2.8 Fast-fail hosts | 中 | 低 | 低 | **第 1 批** |
| §2.3 Challenge 检测 | 高 | 中 | 中 | **第 2 批**（v1 不前置测试集，发现误伤再补） |
| §2.2 低置信 DOI | 中 | 低 | 中 | **第 2 批**（DOI routing 之后） |
| §2.6 自动调优 | 低（短）/ 中（长） | 中 | 中 | **第 3 批 / 搁置**（等运维数据） |
| ~~§2.4 URL 转换~~ | — | — | — | **放弃**（2026-04-25，dispatch 是 DOI-first） |

## 4. 执行依赖图

```
DOI publisher routing (独立文档)
        │
        ▼
   §2.2 低置信 DOI 跳过

独立可做（无前置，第 1 批）：
   §2.1 域名 UA
   §2.5 HTML 嗅探
   §2.7 SciHub 镜像 + 冷却
   §2.8 Fast-fail hosts

第 2 批（不强依赖前置）：
   §2.3 Challenge 检测（v1 基于调研关键词直接实施，trace 监控误伤后补测试集）

观察等待：
   §2.6 自动调优（需要 3 个月以上运维数据）

放弃：
   §2.4 URL 转换（2026-04-25，dispatch 是 DOI-first，前提不成立）
```

## 5. 总改动估算

| 项 | 行数 |
|---|-----|
| §2.1 域名 UA | ~50 |
| §2.2 低置信 DOI | ~30 |
| §2.3 Challenge 检测 | ~70（v1 不含测试集） |
| §2.5 HTML 嗅探 | ~25 |
| §2.6 自动调优 | ~100 |
| §2.7 SciHub 镜像 + 冷却 | ~30 |
| §2.8 Fast-fail hosts | ~30 |
| ~~§2.4 URL 转换~~ | — 放弃 |

**总计 ~235 行**（不含 §2.6 搁置项），分 2 批落地，估计 1-1.5 个工作日。

**第 1 批（独立可做，~135 行）**：§2.1 + §2.5 + §2.7 + §2.8
**第 2 批（DOI routing 之后，~100 行）**：§2.2 + §2.3

## 6. 信息来源

**源调研**：
- `docs/research/2026-04-23-scihub-ddos-guard-and-acquisition-optimization.md`（源调研，scihub-cli 借鉴细节）
- 性能基线：`docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §2.3
- 关联设计：`docs/plans/2026-04-25-doi-publisher-routing.md`（DOI publisher routing，§2.2 的前置）
- 关联设计：`docs/plans/2026-04-25-pipeline-provenance-tracking.md`（provenance 追踪，§2.3 trace event 的协同）

**2026-04-25 调研补全**：

§2.1 UA：
- [scihub-cli `network/session.py`](https://raw.githubusercontent.com/Oxidane-bot/scihub-cli/master/scihub_cli/network/session.py)（MDPI 反向白名单硬编码）
- [Crossref REST API access & authentication](https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/)（polite pool 机制）
- [Crossref Rebalancing REST API traffic（2025-12 rate limit changes）](https://www.crossref.org/blog/rebalancing-our-rest-api-traffic/)
- [Elsevier TDM FAQ](https://www.elsevier.com/about/policies-and-standards/text-and-data-mining/faq)（必须用 API + key，scrape 不允许）

§2.3 Challenge 检测：
- [scihub-cli `challenge_detection.py`](https://github.com/Oxidane-bot/scihub-cli/blob/master/scihub_cli/core/challenge_detection.py)（MIT，移植源）
- [Cloudflare cf-mitigated 文档讨论](https://github.com/lexiforest/curl_cffi/discussions/591)
- [Cloudflare /cdn-cgi/ docs](https://developers.cloudflare.com/fundamentals/reference/cdn-cgi-endpoint/)
- [Cloudflare JavaScript Detections](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/)
- [Akamai Reference #30 错误说明](https://grokipedia.com/page/Akamai_Reference_30_error)（区分 #30.x 源站 SSL vs bot 拦截）

§2.5 HTML 嗅探：
- [WHATWG MIME Sniffing Standard](https://mimesniff.spec.whatwg.org/)
- [Node undici extractMimeType](https://github.com/nodejs/undici/blob/main/lib/web/fetch/util.js)
- [Go net/http.DetectContentType](https://pkg.go.dev/net/http#DetectContentType)
- 候选库（评估后未采用）：[file-type](https://www.npmjs.com/package/file-type) v22 强制 Node ≥22；[magic-bytes.js](https://www.npmjs.com/package/magic-bytes.js) 零依赖但 99% 代码不执行；[is-html](https://www.npmjs.com/package/is-html) 不识 PDF

§2.7 SciHub：
- 实测探测（2026-04-25 08:30 UTC，11 个域名 curl 测试）
- [scihub-cli `mirrors.py`](https://raw.githubusercontent.com/Oxidane-bot/scihub-cli/master/scihub_cli/config/mirrors.py)（2026-04-19 commit，"easy tier" 标注）
- [Sci-Hub Wikipedia](https://en.wikipedia.org/wiki/Sci-Hub)（.se 域名 2026-01 被封）
- [Anna's Archive Wikipedia](https://en.wikipedia.org/wiki/Anna's_Archive)（2026-01 Spotify 永久禁令 + 2026-04-15 $322M 默认判决）

§2.8 Fast-fail hosts：
- [scihub-cli `FAST_FAIL_SKIP_CHALLENGE_DOWNLOAD_HOSTS`](https://raw.githubusercontent.com/Oxidane-bot/scihub-cli/master/scihub_cli/config/domains.py)

## 7. 用户决策（verbatim）

- "这几个全部提到单独的文档，在 claude.md 写一条独立的待办好了，现在先不做"（2026-04-25）——本文档诞生原因
- "出版商特定 URL 转换没必要，我既然搜索了，肯定就拿到了 url 了，这个删掉"（2026-04-25）→ 改为标注放弃；理由：dispatch 是 DOI-first 链路，不存在 abstract URL → PDF URL 的反推场景，§2.4 前提不成立
- "可以新增第 8 项，先基于搜索实施就行了"（2026-04-25）→ 两个决策：
  (a) 新增 §2.8 fast-fail hosts（基于 §2.1 调研副产物，scihub-cli `FAST_FAIL_SKIP_CHALLENGE_DOWNLOAD_HOSTS` 名单）
  (b) §2.3 Challenge 检测改为 v1 不前置测试集，基于调研关键词直接实施，trace 监控误伤率后迭代
