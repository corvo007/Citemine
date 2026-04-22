# SciHub DDoS-Guard 绕过 + 论文获取管线优化调研

> 日期：2026-04-22 ~ 2026-04-23
> 状态：调研完成，部分已实施
> 触发：Pipeline Tracing 性能分析发现 SciHub 100% 失败 + download 85% 时间浪费

## 1. 问题定义

Pipeline Tracing（2026-04-22 实施）的性能分析发现：
- SciHub PDF source provider 100% 返回 403（4/4 次尝试全失败）
- Download fallback 85% 时间浪费在注定失败的请求上（1031s / 1219s）
- 单篇论文最慢路径 165s（fulltext fail → download fail → OCR），拖住整个查询

根因追溯：`sci-hub.st`（我们使用的镜像）前面有 DDoS-Guard JS challenge 保护，所有 Node.js HTTP client 都无法通过。

## 2. 调研发现

### 2.1 DDoS-Guard 防护机制

DDoS-Guard 使用多层检测：
1. **TLS 指纹检测** — 通过 JA3/JA4 指纹识别客户端类型。OpenSSL、rustls（impit）、BoringSSL（@ossiana/node-libcurl）的指纹均被识别为非浏览器
2. **JS Challenge** — 返回 JavaScript 验证页面，需要执行 JS 并设置 cookie（类似 Cloudflare turnstile）
3. **Headless 检测** — headless 浏览器（即使 Patchright/Playwright stealth）也被检测，只有 headed 模式能过

**实测结果**：

| 方案 | TLS 库 | 结果 | 说明 |
|------|--------|------|------|
| Node.js `fetch` | OpenSSL | 403 | 标准 JA3 被拒 |
| impit `impersonate: "chrome131"` | rustls | 403 | rustls 模拟不够真实 |
| `@ossiana/node-libcurl` `impersonate: "chrome131"` | BoringSSL | 403 | BoringSSL fork 也被拒 |
| Python `urllib` | OpenSSL | 403 | 同上 |
| Python `curl_cffi` `impersonate="chrome131"` | libcurl-impersonate | **200** | 真正的 curl TLS 栈 |
| Windows `curl`（schannel） | schannel | **200** | Windows 系统 TLS |
| Patchright headless | Chromium | 403 (challenge 不通过) | headless 被检测 |
| Patchright headed | Chromium | **200** (5s 延迟) | 通过 JS challenge |

来源：实测验证（本 session）

### 2.2 SciHub 镜像生态

从 [Oxidane-bot/scihub-cli](https://github.com/Oxidane-bot/scihub-cli) 项目的 `scihub_cli/config/mirrors.py` 发现镜像分为两层：

| 层级 | 镜像 | 保护 | 说明 |
|------|------|------|------|
| **EASY** | sci-hub.mk | 无 | ✅ impit 直接可用 |
| **EASY** | sci-hub.vg | 无 | ✅ impit 直接可用 |
| **EASY** | sci-hub.ren | 无 | ❌ 403（非 DDoS-Guard） |
| **EASY** | sci-hub.ee | 无 | ❌ 403 |
| N/A | sci-hub.ru | 无 | ✅ impit 可用 |
| **HARD** | sci-hub.st | DDoS-Guard | ❌ 需要浏览器 |
| **HARD** | sci-hub.se | DNS 失败 | ❌ 无法解析 |
| N/A | sci-hub.wf | 无 | ❌ 返回空内容 |

**关键发现**：我们一直在用 HARD 层的 `sci-hub.st`，而 EASY 层的 `sci-hub.mk`、`sci-hub.vg`、`sci-hub.ru` 用普通 HTTP 就能访问。

来源：[scihub-cli mirrors.py](https://github.com/Oxidane-bot/scihub-cli/blob/master/scihub_cli/config/mirrors.py) + 实测验证

### 2.3 业界 SciHub 客户端方案对比

| 项目 | Stars | 语言 | DDoS-Guard 策略 | 状态 |
|------|-------|------|----------------|------|
| [SciHubEVA](https://github.com/leovan/SciHubEVA) | 1.1k | Python/Qt | 尝试过 cookie bypass → 失败 → 移除 → 推荐 FlareSolverr | 2026-03 活跃 |
| [scihub-cli](https://github.com/Oxidane-bot/scihub-cli) | 新 | Python | 多源路由 + EASY 镜像优先 + fast-fail 预算 | 2025 活跃 |
| [scihub.py](https://github.com/zaytoun/scihub.py) | 高 | Python | 无（普通 requests） | 停更 |
| [PyPaperBot](https://github.com/ferru97/PyPaperBot) | 623 | Python | 可选 selenium + 用户指定镜像 | 活跃 |
| [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr) | 高 | Python | headless 浏览器代理（通用方案） | 活跃 |

**结论**：没有任何项目有稳定的 HTTP 级 DDoS-Guard bypass。所有活跃项目的策略是 (1) 用 EASY 镜像避开 DDoS-Guard，或 (2) headless 浏览器，或 (3) SciHub 只作为 fallback，优先 OA 源。

### 2.4 scihub-cli 可借鉴的设计模式

来源：[Oxidane-bot/scihub-cli](https://github.com/Oxidane-bot/scihub-cli) 源码分析

#### 2.4.1 域名级 User-Agent 切换

`scihub_cli/network/session.py`：对不同出版商用不同的 User-Agent。

```python
# MDPI 有 UA 白名单，允许 curl 但拦截浏览器 UA
if "mdpi.com" in domain:
    return "curl/8.0.0"

# 可通过 auto_tuning.json 动态配置
overrides = load_auto_tuning().get("ua_overrides", {})
curl_hosts = overrides.get("curl", [])  # 这些域名用 curl UA
browser_hosts = overrides.get("browser", [])  # 这些用浏览器 UA
```

**可借鉴**：我们的 `HttpClient.ts` 可以加域名级 UA 切换。某些出版商（MDPI）反而是 curl UA 能过但浏览器 UA 被拦。

#### 2.4.2 SciHub 多镜像 + Fast-Fail 预算

`scihub_cli/sources/scihub_source.py`：

- **Fast-fail 预算**：总预算 12s，每个镜像最多 5s。特定出版商 DOI 前缀放宽到 24s（Elsevier `10.1016/` 等）
- **多镜像轮转**：优先已知可用镜像，失败后轮转
- **低置信度 DOI 跳过**：DOI 包含 `.pdf`、`978-`（ISBN）、下划线的不走 SciHub
- **全镜像被拦冷却**：所有镜像返回 block page → 冷却 600s 不再尝试

**已实施**：我们的 SciHub provider 已加了 3 镜像轮转（mk → vg → ru），每个镜像 fast-fail（1 次尝试，不重试）。

#### 2.4.3 出版商特定 URL 转换

`scihub_cli/core/challenge_detection.py` 的 `derive_alternate_pdf_urls()`：

| 出版商 | 转换规则 |
|--------|---------|
| Wiley | `/doi/abs/X` → `/doi/epdf/X`, `/doi/pdf/X`, `/doi/pdfdirect/X` |
| Taylor & Francis | `/doi/abs/X` → `/doi/pdf/X?download=true` |
| SSRN | `/Delivery.cfm?abstractid=X` → `&type=2`, `&download=1` |
| PMC/NCBI | `/pmc/articles/PMCXXX` → Europe PMC render API |
| Europe PMC | `/articles/PMCXXX` → Europe PMC render API |
| MDPI | `/pdf` → `?download=1` |
| Bitstream (DSpace) | 路径追加 `/content` |

**可借鉴**：这些 URL 转换规则是长期积累的领域知识。我们的 `DownloadStep` 可以在 fetch 失败后尝试这些替代 URL。

#### 2.4.4 Challenge 检测

`challenge_detection.py` 检测 20+ 种反爬/paywall 模式：

- **Cloudflare**：`"attention required"`, `"cloudflare ray id"`, `"cf-error-details"`
- **Akamai**：`"access denied"` + `"errors.edgesuite.net"`
- **JS Challenge**：`"just a moment..."`, `"window._cf_chl_opt"`, `"/cdn-cgi/challenge-platform/"`
- **Paywall**：`"institutional login"`, `"subscribe"`, `"purchase this article"`, `"buy article"` 等 20+ 关键词
- **SciHub Block**：专门检测 SciHub 的 block page

**可借鉴**：我们的 `DownloadStep` 目前只检测 404 作为 permanent failure。加入这些检测可以：(1) 快速识别 paywall 而非等超时，(2) 区分临时拦截和永久拒绝。

#### 2.4.5 自动调优配置

通过 `auto_tuning.json` 动态调整行为，不需要改代码：
- 哪些域名用 curl UA
- 哪些域名用浏览器 UA
- 镜像优先级

**可借鉴**：长期运行后积累的出版商行为可以写入配置文件，而不是硬编码。

### 2.5 encodeURIComponent Bug

我们的 SciHub provider 原来用 `encodeURIComponent(doi)` 构建 URL，把 DOI 中的 `/` 编码为 `%2F`。SciHub 页面结构用 `/` 分隔 DOI 路径。

```typescript
// 错误：
`${mirror}/${encodeURIComponent(doi)}`  // → sci-hub.mk/10.1038%2Fnature12373

// 正确：
`${mirror}/${doi}`  // → sci-hub.mk/10.1038/nature12373
```

**已修复**。

### 2.6 SciHub 页面结构变化

旧版 SciHub 用 `<iframe id="pdf">` 嵌入 PDF，新版（部分镜像）改为：
- `<meta name="citation_pdf_url">` 标签
- `<a href="...pdf">` 直接链接
- PDF 可能托管在不同域名（如 `sci.bban.top`）
- SciHub 会重定向到不同域名（`sci-hub.st` → `sci-hub.jp`）

**已修复**：`extractPdfUrl` 增加了 `<a>` 链接匹配和 `citation_pdf_url` meta 标签匹配。`normalizeUrl` 使用 `response.url`（实际重定向后的 URL）而非配置的 mirror URL 作为基础。

## 3. 已实施的改动

### 3.1 SciHub 镜像轮转（已实施）

`src/Providers/PdfSource/SciHub.ts`：
- 默认镜像从 `sci-hub.st` 改为 `sci-hub.mk`
- 3 个 fallback 镜像自动轮转：mk → vg → ru
- 每个镜像 fast-fail（1 次尝试，不重试）
- 移除 `encodeURIComponent` 编码
- 增强 PDF URL 提取（支持新版 SciHub 页面结构）

**验证结果**：之前 4/4 全失败的 DOI，现在 2/4 成功（另 2 个 SciHub 确实没有）。

### 3.2 默认配置更新（已实施）

`presets/providers.json`：`mirror` 从 `https://sci-hub.st` 改为 `https://sci-hub.mk`

## 4. 待实施的优化（按 ROI 排序）

| # | 优化 | 来源 | 复杂度 | 预期收益 |
|---|------|------|--------|---------|
| 1 | **域名级 User-Agent 切换** | scihub-cli session.py | 低 | MDPI 等出版商用 curl UA 可能提升 fulltext 成功率 |
| 2 | **低置信度 DOI 跳过** | scihub-cli scihub_source.py | 低 | 减少无效 SciHub 请求 |
| 3 | **Challenge/Paywall 快速检测** | scihub-cli challenge_detection.py | 中 | 下载到 HTML 而非 PDF 时快速失败，不等超时 |
| 4 | **出版商特定 URL 转换** | scihub-cli challenge_detection.py | 中 | Wiley/T&F/PMC 等有已知的替代 PDF URL 规则 |
| 5 | **Download HTML 响应检测** | scihub-cli downloader.py | 低 | 下载到登录页/paywall 页时立即失败，不写入磁盘 |
| 6 | **自动调优配置** | scihub-cli auto_tuning.py | 中 | UA/镜像优先级可动态调整 |
| 7 | **SciHub 全镜像冷却** | scihub-cli scihub_source.py | 低 | 所有镜像失败后冷却 N 秒，避免后续论文重复尝试 |

## 5. 关键教训

### 5.1 镜像选择是核心——不是 TLS bypass

我们花了大量时间尝试 TLS 指纹伪装（impit impersonate、@ossiana/node-libcurl、curl_cffi），最终发现**问题不在 TLS 层，而在镜像选择**。sci-hub.mk 等 EASY 镜像完全没有 DDoS-Guard，普通 HTTP 请求就能用。这验证了 CLAUDE.md 原则 #15："在约束框内评估，不在真空中比较"——不需要突破 DDoS-Guard，只需要绕过它。

### 5.2 scihub-cli 的领域知识比代码更有价值

scihub-cli 的核心价值不在代码架构（它是标准 Python requests），而在：
- 哪些镜像可用、哪些有保护
- 哪些出版商需要特殊 UA
- 哪些 DOI 模式不值得尝试 SciHub
- 哪些出版商有替代 PDF URL 规则

这些是长期运维积累的领域知识，正是 CLAUDE.md 原则 #16 说的"领域知识比工具知识更有价值"。

### 5.3 SciHubEVA 的放弃说明了什么

SciHubEVA（1.1k stars，最活跃的 SciHub 客户端）尝试过编程式 DDoS-Guard bypass，最终移除了代码并推荐用户使用 FlareSolverr。这说明 DDoS-Guard 的 JS challenge 在编程层面**没有稳定的 HTTP 级解法**——要么用浏览器（FlareSolverr/Patchright），要么避开有保护的镜像。

## 6. 信息来源

**代码仓库：**
- [Oxidane-bot/scihub-cli](https://github.com/Oxidane-bot/scihub-cli) — 多源路由 + 镜像管理 + 出版商特定逻辑
- [leovan/SciHubEVA](https://github.com/leovan/SciHubEVA) — DDoS-Guard bypass 尝试与放弃
- [zaytoun/scihub.py](https://github.com/zaytoun/scihub.py) — 经典 SciHub Python API（无 DDoS-Guard 处理）
- [ferru97/PyPaperBot](https://github.com/ferru97/PyPaperBot) — 多源下载工具
- [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr) — 通用 DDoS-Guard/Cloudflare 浏览器代理

**NPM 包测试（均失败）：**
- [impit](https://github.com/apify/impit) — rustls TLS 指纹模拟，DDoS-Guard 不认
- [@ossiana/node-libcurl](https://github.com/Ossianaa/node-libcurl) — BoringSSL Chrome JA3 模拟，同样失败

**Python 包测试：**
- [curl_cffi](https://github.com/lexiforest/curl_cffi) — libcurl-impersonate 绑定，能过 DDoS-Guard（TLS 层）但 JS challenge 不行

**技术文档：**
- [Patchright Scraping Guide (ZenRows)](https://www.zenrows.com/blog/patchright) — Patchright 反检测能力（~35% bypass rate）
- [Bypass Cloudflare 2026 (ScrapeOps)](https://scrapeops.io/web-scraping-playbook/how-to-bypass-cloudflare/) — 2026 反爬生态综述
- [Web Scraping with curl_cffi 2026 (BrightData)](https://brightdata.com/blog/web-data/web-scraping-with-curl-cffi) — curl_cffi 使用指南

**实测验证：**
- 7 个 SciHub 镜像 × 4 种 HTTP client × 4 个 DOI = 完整交叉测试矩阵
