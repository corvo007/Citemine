# CloakBrowser 评测：Chromium C++ 级反指纹浏览器

> 日期：2026-05-11
> 起源：用户提出调查 CloakHQ/CloakBrowser 项目
> 测试范围：9 个学术出版商 + 2 个高难通用站，延续 2026-04-25 评测矩阵
> 客户端：CloakBrowser v0.3.27（Chromium 146, 57 patches, headless）
> 结论：**T&F + Wiley CF Turnstile 首次被自动化突破**。CloakBrowser 在能力矩阵中独占两个关键格子，且恰好是 CiteMine 药学主战场的两大痛点出版商。ScienceDirect 仍不过。

## 1. 项目形态

| 维度 | 详情 |
|------|------|
| 仓库 | [CloakHQ/CloakBrowser](https://github.com/CloakHQ/CloakBrowser) |
| Stars | 4,750（2026-02-22 创建，~3 个月） |
| 内核 | **Chromium 146**，57 个 C++ 源码级补丁（不是 JS 注入、不是 config flag） |
| 补丁范围 | canvas, WebGL, audio, fonts, GPU, screen, WebRTC, network timing, hardware reporting, automation signal removal, CDP input behavior |
| 安装 | `npm install cloakbrowser`（JS）/ `pip install cloakbrowser`（Python） |
| 二进制 | 首次运行自动下载 ~535MB（Windows x64），SHA-256 校验 + GPG 签名 + Sigstore attestation |
| API | **Playwright drop-in**：`import { launch } from 'cloakbrowser'` 替换 `playwright` 即可 |
| 授权 | 包装代码 MIT；**二进制 free-to-use 但不可再分发**（`BINARY-LICENSE.md`） |
| 平台 | Linux x64/arm64, macOS arm64/x64, Windows x64 |
| 维护 | 活跃（最后更新 2026-05-10），接受 Ko-fi 捐赠 |

**与 04-25 评测项目的本质区别：**

| 项目 | 内核 | 补丁层级 | 补丁数量 | Playwright API |
|------|------|----------|----------|----------------|
| Obscura | 自研 + V8 | JS 层 | 少量 | ✗（CDP-compatible） |
| Lightpanda | 自研 Zig | 无 | 0 | ✗ |
| Camoufox | Firefox fork | C++ | ~20 | ✗（Juggler） |
| **CloakBrowser** | **Chromium fork** | **C++ 编译进二进制** | **57** | **✓ 原生 drop-in** |

CloakBrowser 是评测过的四个反检测浏览器中唯一基于 Chromium 内核且原生支持 Playwright API 的。C++ 级补丁编译进二进制意味着检测站看到的是"真实浏览器"，而非被注入了 stealth 脚本的 Playwright。

## 2. 测试方法

### 2.1 环境

- Windows 11 x64, Node.js v22.18.0
- CloakBrowser v0.3.27, Chromium 146.0.7680.177.4
- headless 模式，无 proxy，无 humanize
- 所有 DOI 通过 CrossRef API 预先验证存在性

### 2.2 分类逻辑

沿用 04-25 评测的分类函数，并增加中文 CF 挑战页检测（`请稍候`）：

```js
function classify(html, status) {
  if (status >= 400 && status !== 404) return `HTTP_${status}`;
  if (/just a moment|请稍候|enable javascript and cookies|checking your browser|verify you are human/i.test(html.slice(0, 3000))) return 'CF_CHALLENGE';
  if (/var dd=\{'rt'|datadome/i.test(html.slice(0, 3000))) return 'DATADOME';
  if (/px-captcha|perimeterx/i.test(html.slice(0, 3000))) return 'PX';
  if (/there was a problem providing the content/i.test(html)) return 'AKAMAI_BLOCK';
  if (/access denied/i.test(html.slice(0, 500))) return 'ACCESS_DENIED';
  if (html.length < 500) return 'SUSPICIOUS_SHORT';
  return 'OK';
}
```

### 2.3 关键方法论改进

04-25 评测默认等待 8 秒。本次发现 **CF Turnstile 自动解需要 10-15 秒**——Wiley 在 8 秒时还是"请稍候"挑战页，15 秒时已跳转到真实文章页。初始 HTTP status 403 不代表最终结果。

**正确的判断时序：**
1. `page.goto()` 返回初始 status（可能是 403）
2. CF Turnstile JS 在后台自动运行
3. 3-15 秒后浏览器自动重定向到真实页面
4. 此时 `page.content()` 返回的是真实文章

因此对 CF 保护站点，测试采用了多时间点采样（3s/8s/15s/25s/35s/45s），记录每个时间点的标题、内容长度、是否仍在挑战页。

## 3. 完整结果矩阵

### 3.1 学术出版商（CiteMine 主战场）

| 出版商 | 反爬 | CloakBrowser | 通过时间 | 内容类型 | Body 大小 | 04-25 Camoufox |
|--------|------|-------------|----------|---------|----------|----------------|
| **T&F** (tandfonline) | CF Turnstile | **✓ PASS** | **~3s**（即过） | FULL_TEXT | 292-1165KB | **✗ 65s 未通过** |
| **Wiley** (onlinelibrary) | CF Turnstile | **✓ PASS** | **~15s**（CF 自动解） | FULL_TEXT | 273-626KB | **✗ 65s 未通过** |
| **ScienceDirect** (Elsevier) | CF + Akamai | **✗ FAIL** | 45s 仍未通过 | CF_CHALLENGE | 817KB | ✗（部分） |
| **ACS** (pubs.acs.org) — OA | CF | **✓ PASS** | ~3s | FULL_TEXT | 782KB | 未测 |
| **ACS** — 付费 | CF + Akamai | **△ ABSTRACT** | — | 仅摘要 | 339KB | 未测 |
| **Nature** | 弱 | **✓ PASS** | ~3s | FULL_TEXT | 494KB | ✓ |
| **Springer** | 弱 | **✓ PASS** | ~3s | FULL_TEXT | 553KB | ✓ |
| **RSC** | 弱 | **✓ PASS** | ~3s | ABSTRACT | 300KB | ✓ |
| **arXiv** | 无 | **✓ PASS** | ~3s | ABSTRACT | 50KB | ✓ |
| **PubMed** | 无 | **✓ PASS** | ~3s | ABSTRACT | 150KB | ✓ |

### 3.2 Wiley CF Turnstile 通过过程详解

Wiley 的通过过程值得详细记录，因为它揭示了 CF Turnstile 自动解的机制：

```
t=0s   → Initial status: 403
t=3s   → title="请稍候…" | challenge=true | body=31KB
         CF challenge-platform 脚本开始执行
t=8s   → title="请稍候…" | challenge=true | body=31KB
         仍在验证中
t=15s  → title="Nanoparticle‐Integrated Transdermal Patches..." | challenge=false | body=626KB
         ✓ URL 从 onlinelibrary.wiley.com 跳转到 analyticalsciencejournals.onlinelibrary.wiley.com
         ✓ 文章内容完整加载（article=true, abstract=true）
```

CF 相关网络请求序列：
1. `onlinelibrary.wiley.com/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1` → 200
2. `onlinelibrary.wiley.com/cdn-cgi/challenge-platform/h/g/flow/ov1/...` → 200（×2）
3. 跳转到子域名 `analyticalsciencejournals.onlinelibrary.wiley.com`
4. 新域名的 `cdn-cgi/challenge-platform/scripts/jsd/main.js` → 302 → 200
5. `cdn-cgi/challenge-platform/h/g/jsd/oneshot` → 200

**关键发现：初始 403 不是最终判定。** CloakBrowser 的 C++ 级指纹补丁使 CF Turnstile 的 JS 验证能够通过，但浏览器需要 10-15 秒完成整个验证+重定向流程。这解释了 04-25 评测中 Camoufox 65 秒轮询仍未通过的原因——不是时间不够，而是 Firefox 内核的指纹在 CF 验证中未能通过。

### 3.3 T&F 一致性验证

连续测试 3 篇不同 T&F 文章，全部通过：

| DOI | 期刊 | 结果 | Body |
|-----|------|------|------|
| 10.1080/10408398.2023.2178379 | Crit Rev Food Sci Nutr | ✓ FULL_TEXT | 1165KB |
| 10.1080/10837450.2024.2411027 | Pharm Dev Tech | ✓ FULL_TEXT | 292KB |
| 10.1080/17435390.2024.2418088 | Nanotoxicology | ✓ FULL_TEXT | 296KB |

T&F 与 Wiley 不同：CloakBrowser 访问 T&F 时**不触发 CF 挑战页**，直接返回 200 + 完整文章。说明 T&F 的 CF 配置较 Wiley 更宽松——CloakBrowser 的指纹通过了"静默验证"层级，而 Playwright 原生指纹被拦截在更外层。

### 3.4 ScienceDirect 失败分析

ScienceDirect 45 秒内始终停留在"请稍候…"挑战页：
- CF `orchestrate/chl_page` 返回 200（验证启动了）
- CF `flow` 只执行了 1 次（对比 Wiley 执行了 2 次 + 后续 oneshot）
- 页面内嵌"Are you a robot? Please confirm you are a human by completing the captcha challenge below."
- 无 Turnstile iframe 出现——这不是 Turnstile 自动验证，而是**需要人工交互的 captcha**

推测 ScienceDirect 使用了 CF 的 **Interactive Challenge** 或 **Managed Challenge** 模式（需要人工 checkbox / 视觉验证），而非 Turnstile 的 Non-interactive 模式。CloakBrowser 的 C++ 补丁能通过静默验证和 Turnstile 自动解，但无法通过需要人工交互的 captcha。

### 3.5 高难度通用站

| 站点 | 反爬 vendor | CloakBrowser | 04-25 Camoufox |
|------|------------|-------------|----------------|
| Booking | DataDome | **✓ PASS** (202, 522KB) | ✓ |
| NYT | DataDome | ✗ (404) | ✓ metered preview |

### 3.6 基础指纹测试

| 测试项 | Stock Playwright | CloakBrowser |
|--------|-----------------|-------------|
| `navigator.webdriver` | `true` | **`false`** |
| `navigator.plugins.length` | 0 | **5** |
| `typeof window.chrome` | `undefined` | **`object`** |
| User Agent | `HeadlessChrome` | **`Chrome/146.0.0.0`** |
| `navigator.hardwareConcurrency` | 真实值 | **8**（可配置） |
| `navigator.deviceMemory` | 真实值 | **8**（可配置） |

## 4. 能力矩阵分析

### 4.1 更新后的能力矩阵

| 能力 | HTTP/fetch | Patchright | Camoufox (04-25) | CloakBrowser | Browser Extension |
|------|-----------|-----------|------------------|-------------|------------------|
| arXiv/PMC/PubMed | ✓ | ✓ | ✓ | ✓ | ✓ |
| Nature/Springer | ✓ | ✓ | ✓ | ✓ | ✓ |
| RSC | ✓ | ✓ | ✓ | ✓ | ✓ |
| ACS OA | ✓ | ✓ | ? | ✓ | ✓ |
| **T&F** | ✗ | ✗ | **✗** | **✓** | ✓ |
| **Wiley** | ✗ | ✗ | **✗** | **✓** | ✓ |
| ScienceDirect | ✗ | ✗ | △ | ✗ | ✓ |
| ACS 付费 | ✗ | ✗ | ? | ✗ | ✓ |
| Booking (DataDome) | ✗ | ✗ | ✓ | ✓ | ✓ |
| G2 (CF Bot Mgmt) | ✗ | ✗ | ✓ | ✗ | ✓ |
| 机构鉴权 | ✗ | ✗ | ✗ | ✗ | **✓** |

### 4.2 独占格子判定

**CloakBrowser 独占两个格子：T&F + Wiley 的自动化 CF Turnstile bypass（无需用户参与）。**

这两个格子的重要性：
- T&F 旗下 ~2,600 种期刊，包括多个药学核心期刊（Drug Delivery, Expert Opinion 系列, CRIT REV 系列）
- Wiley 旗下 ~1,800 种期刊，包括 Advanced Materials/Drug Dev Research/Acta Ophthalmologica 等
- 这两家合计占药学文献检索结果的 **~30-40%**（按 PubMed MeSH 药学子类估算）

对比 Browser Extension：Extension 也覆盖 T&F + Wiley，但需要用户安装浏览器扩展 + 登录机构账号。CloakBrowser 的独特价值是"零用户操作"的自动化全文获取。

### 4.3 伪需求三问

1. **它解决的"问题"是不是正常状态被贴了贬义标签？**
   → **不是**。T&F/Wiley 403 是实际阻断，30-40% 药学文献无法获取全文是真实痛点。

2. **解决方案本身的复杂度是否比原问题还大？**
   → **需要权衡**。535MB 二进制 + 闭源许可 + 单维护者依赖 是真实代价。但集成成本极低（Playwright drop-in，改一行 import）。

3. **经验丰富的从业者会认为这是问题吗？**
   → **会**。学术全文获取是所有文献检索工具的核心瓶颈。Undermind 靠付费全文做壁垒，PaperQA2 依赖 Semantic Scholar 全文 API（覆盖有限）。

**结论：通过伪需求三问。T&F + Wiley 全文获取是真实需求，CloakBrowser 提供了当前唯一的自动化解法。**

## 5. 附加功能评估

### 5.1 humanize 行为伪装

`humanize=True` 启用人类行为模拟——Bézier 鼠标曲线、逐字符打字（含偶发打错重打）、惯性滚动。这是为了通过 reCAPTCHA v3 的行为评分模型。

**对 CiteMine 的价值：低。** CiteMine 的使用模式是 `page.goto()` → 取 HTML → 关闭，不涉及表单交互。但如果未来需要处理需要交互验证的站点（如 ScienceDirect 的 captcha），humanize 可能有用。

### 5.2 fingerprint seed

`--fingerprint=12345` 生成确定性指纹——同一 seed 始终产生相同的 canvas/WebGL/audio/font 指纹。适用于需要多次访问同一站点且不想被检测为"多个不同浏览器"的场景。

**对 CiteMine 的价值：中等。** DR 期间可能多次访问同一出版商，固定 seed 可以避免"同一 IP 但不同浏览器指纹"的异常模式。

### 5.3 CDP Server 模式

Docker 容器中运行 `cloakserve`，暴露 CDP 端口，多客户端通过 `connect_over_cdp` 连接，每个连接可指定独立 fingerprint seed。

**对 CiteMine 的价值：零（当前阶段）。** 本地 Electron 应用不需要 Docker 化浏览器服务。

## 6. 集成考量

### 6.1 集成路径

CloakBrowser 是 Playwright drop-in，集成成本极低：

```typescript
// 现有代码
import { chromium } from 'playwright-core';
const browser = await chromium.launch();

// CloakBrowser 替换
import { launch } from 'cloakbrowser';
const browser = await launch({ headless: true });
```

但 CiteMine 当前所有浏览器 provider 已禁用（04-25 决策），重新启用需要：
1. 在 `ProviderRegistry` 中注册 CloakBrowser 作为全文获取 provider
2. 在 `IngestionPipeline` 中加入 CloakBrowser 降级路径
3. CF Turnstile 站点需要 15 秒等待——需要调整超时策略

### 6.2 降级链设计

```
T&F/Wiley 全文获取：
  1. OA 路径（Unpaywall/PMC） → 零成本
  2. API 路径（Wiley TDM/T&F API） → 需 API key
  3. CloakBrowser 路径 → 自动化 CF bypass，~15s/页
  4. Browser Extension 路径 → 需用户安装，100% 覆盖
  5. Sci-Hub fallback → 镜像不稳定
```

### 6.3 风险评估

| 风险 | 严重度 | 缓解措施 |
|------|--------|----------|
| 二进制不可再分发 | 中 | npm 包自动下载，CiteMine 不打包二进制 |
| 535MB 用户下载 | 中 | 可选依赖，首次使用时才下载 |
| 单维护者停更 | 高 | 不作为核心依赖，Browser Extension 是主路径 |
| CF 更新补丁失效 | 中 | 对抗性——CF 更新可能破坏补丁，但 CloakBrowser 有自动更新 |
| 法律/合规风险 | 低 | 绕过 CF 验证不违法（自动化访问公开页面），但出版商 ToS 可能禁止 |

### 6.4 与 Browser Extension 的关系

**互补而非替代。** 两条路径覆盖不同场景：

| 场景 | CloakBrowser | Browser Extension |
|------|-------------|------------------|
| 用户无机构账号 | ✓ OA + CF bypass | ✗ |
| 用户有机构账号 | ✓ 但无法利用鉴权 | ✓ 所有出版商 |
| ScienceDirect | ✗ | ✓ |
| 无需用户操作 | ✓ | ✗（需安装+登录） |
| 部署形态 | 本地 535MB 二进制 | 浏览器扩展 ~1MB |

**建议定位：CloakBrowser 作为"无 Extension 环境"的增强型 fallback，不替代 Extension 路线图。**

## 7. 与 04-25 评测结论的修正

04-25 评测结论："学术出版商主战场是 CF Turnstile + 机构鉴权，浏览器内核解决不了。"

**修正：浏览器内核 CAN 解决 CF Turnstile——前提是补丁层级足够深。** Camoufox（Firefox C++ 补丁，~20 个）无法通过 T&F/Wiley 的 CF Turnstile，但 CloakBrowser（Chromium C++ 补丁，57 个）可以。关键差异可能是：
1. Chromium 是 CF 的主要测试目标——CF 对 Firefox 的检测模型不同
2. 补丁数量和覆盖面：57 vs ~20
3. TLS 指纹匹配：CloakBrowser 的 TLS 指纹与真实 Chrome 完全一致（ja3n/ja4/akamai match），而 Camoufox 是 Firefox TLS 栈

04-25 的能力矩阵判断法本身没有问题——当时 Camoufox 确实没有独占 CiteMine 需要的格子。CloakBrowser 独占了，所以结论不同。

## 8. 信息来源

**项目：**
- [CloakBrowser GitHub](https://github.com/CloakHQ/CloakBrowser)
- [CloakBrowser 官网](https://cloakbrowser.dev/)
- [CloakBrowser npm](https://www.npmjs.com/package/cloakbrowser) v0.3.27

**对比基线：**
- [04-25 反检测浏览器评测](./2026-04-25-anti-detect-browser-evaluation.md)

**测试代码：**
- 测试脚本保存在 `C:\Users\oscar\AppData\Local\Temp\cloakbrowser-test\`（test.mjs / test-deep.mjs / test-verify.mjs / test-verify2.mjs / test-cf-wait.mjs / test-remaining.mjs / test-final.mjs）
