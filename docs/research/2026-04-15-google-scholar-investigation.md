# Google Scholar Provider 调研报告

**日期**：2026-04-15
**结论**：禁用。所有自动化方案均不可靠，边际收益不值得维护。

## 背景

Google Scholar 是覆盖面最广的学术搜索引擎（跨学科、跨出版商），CiteMine 已实现了基于 Patchright 的 Google Scholar provider。本次调研的目的是诊断 provider 返回 0 结果的原因，评估修复可行性。

## 测试方案与结果

### 方案 1：Patchright headless 浏览器（CiteMine 当前实现）

- **结果**：页面加载成功但命中 reCAPTCHA，locator 匹配 0 个结果
- **耗时**：5.9s
- **原因**：Google 基于 IP 频率 + 行为分析检测自动化访问，persistent context 的 cookie 无法绕过

### 方案 2：Python requests + BeautifulSoup（Google Scholar MCP）

- **结果**：HTTP 200，但页面内容是空壳 HTML
- **原因**：Google Scholar 搜索结果由客户端 JS 渲染，服务端 HTML 不包含结果 DOM。`gs_ri` class 只存在于 CSS 定义中，不在实际 DOM 元素上

### 方案 3：impit（TLS 指纹模拟库）

- **测试配置**：`impersonate: 'chrome'` + CookieJar + 先访问首页获取 cookie + 完整 Sec-Ch-Ua/Sec-Fetch-* headers（与真实 Chrome 146 完全一致）
- **结果**：HTTP 200，130KB 响应，`Has recaptcha: true`，0 个搜索结果
- **原因**：与方案 2 相同——服务端返回 JS 渲染骨架 + reCAPTCHA 挑战。TLS 指纹和 headers 不是 Google 的检测维度，Google 靠**登录态 cookie**（NID/SID/SSID）区分真实用户

### 方案 4：用户的真实浏览器（Chrome + Google 登录态）

- **结果**：正常返回 10 条搜索结果，20,300 total results
- **原因**：用户已登录 Google 账号（oscarlongsslz@gmail.com），Google 信任已认证用户

## 根因分析

Google Scholar 的反爬是双层的：

1. **服务端渲染 → 客户端渲染**：搜索结果不在初始 HTML 中，需要 JavaScript 执行后动态生成 DOM。所有纯 HTTP 请求方案（requests/impit/curl）天然失败。

2. **行为检测 + 登录态验证**：即使用浏览器执行 JS（Patchright），Google 仍通过以下维度检测自动化：
   - IP 请求频率
   - 缺少 Google 登录态 cookie
   - 浏览器行为模式（无鼠标移动、无滚动等）
   
   **关键发现**：同一 IP，有 Google 登录态的真实浏览器正常返回结果，无登录态的 Patchright 弹 reCAPTCHA。

## 业界方案调研（2026-04-15 网络搜索）

免费且可靠的自动化方案不存在。所有方案都在三角取舍：

| 方案 | 免费 | 可靠 | 自动化 | 备注 |
|------|------|------|--------|------|
| **scholarly + 付费代理** | 否 | 较高 | 是 | scholarly（1.8K stars）靠代理轮换绕过，不是技术突破。需 ScraperAPI/Oxylabs 等住宅代理 |
| **SerpAPI / ScraperAPI** | 否（~$50/月） | 高 | 是 | 最可靠方案，本质是大量住宅 IP 池分散请求 |
| **CapSolver + 浏览器** | 否 | 中 | 是 | AI 解 reCAPTCHA，3-5s/次，99% 准确率。但 Google 持续升级检测 |
| **Selenium + 手动过验证码** | 是 | 中 | 半自动 | GMU 学术论文的方案——弹 CAPTCHA 让用户手动点 |
| **scholarly 裸跑** | 是 | 低 | 是 | 几次查询后即被封 |
| **用户浏览器连接** | 是 | 高 | 半自动 | Zotero Connector 模式，依赖用户登录态 |

参考来源：
- [scholarly](https://github.com/scholarly-python-package/scholarly) — 1.8K stars，最后更新 2023-01
- [ScrapingBee Google Scholar Guide](https://www.scrapingbee.com/blog/best-google-scholar-api/)
- [GMU 论文：Free Google Scholar Framework with CAPTCHA Bypass](https://journals.gmu.edu/index.php/jssr/article/view/3879) — Selenium + 手动 CAPTCHA

## 可行但不推荐的恢复方案

| 方案 | 可行性 | 问题 |
|------|--------|------|
| SerpAPI / ScraperAPI | 高 | 付费 ~$50/月，开源用户需自购 |
| 用户浏览器连接（Zotero Connector 模式） | 中 | 需开发浏览器插件，依赖用户登录态 |
| 从用户浏览器导出 cookie 给 Patchright | 低 | cookie 有效期短，需频繁更新 |
| Patchright non-headless + 用户 Chrome profile | 低 | 占用用户桌面，不适合后台服务 |

## 边际价值评估

Google Scholar 的搜索结果与 CiteMine 现有 7 个搜索源高度重叠：

- S2（200M+）+ CrossRef（150M+）+ OpenAlex（250M+）+ PubMed（36M+）已覆盖 Google Scholar 能索引到的绝大多数论文
- 实测 BNCT 查询：7 个搜索源找到 189 篇论文，Google Scholar 返回的 10 条结果中没有独占论文
- Google Scholar 的独特价值主要在非英文论文和灰色文献（学位论文、会议报告），但这些通常无法获取全文

**结论：维护一个不可靠的爬虫来获取高度重复的搜索结果，投入产出比极低。**

## 决策

- `presets/providers.json`：`google_scholar.enabled = false`（默认禁用）
- `GoogleScholar.ts`：保留代码但在文件头部注释说明禁用原因和恢复方向
- 如果未来实现用户浏览器连接功能（Zotero Connector 模式），可以顺带恢复 Google Scholar
