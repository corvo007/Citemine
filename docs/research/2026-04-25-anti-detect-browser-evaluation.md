# 反检测浏览器评测：Obscura / Lightpanda / Camoufox

> 日期：2026-04-25
> 起源：用户提议测试三个号称反检测的 headless 浏览器（h4ckf0r0day/obscura、lightpanda-io/browser、jo-inc/camofox-browser）能否抓取学术出版商
> 测试范围：3 个学术出版商（T&F / Wiley / Elsevier） + 3 个新闻站（NYT / WSJ / The Verge） + 8 个高难度通用站（Amazon / Walmart / Booking / Airbnb / LinkedIn / Reddit / Zillow / G2）
> 客户端覆盖：curl + Node fetch + Python urllib/requests + Camofox + Obscura
> 结论：三个项目全部不入 CiteMine，但分析过程提炼出可复用的"能力矩阵判断法"

## 1. 项目形态对比

| 项目 | 内核 | 实现语言 | 分发形态 | 实质 |
|------|------|----------|----------|------|
| **Obscura** | 自研 + V8 | Rust | 单 binary（Win/Mac/Linux 70MB） | Rust 写的 CDP-compatible headless 浏览器，stealth 是 JS 层补丁 |
| **Lightpanda** | 自研 | Zig | 单 binary（无 Win 原生，需 WSL） | 从零实现的 headless 浏览器，**JS 是 subset** |
| **Camofox-browser** | Camoufox（Firefox fork） | Node 服务器壳 | npm install（Camoufox 二进制 ~50MB + Firefox runtime） | Express REST 包装层，核心是 daijro/camoufox 的 C++ 反指纹 |

Camofox 完整链：
```
camofox-browser (Express server + REST API)
  → camoufox-js (npm launcher)
    → Camoufox (daijro/camoufox, Firefox 源码 fork，C++ 改指纹)
      → Firefox + Juggler (Playwright Firefox 远程协议)
        ← playwright-core 驱动
```

## 2. 测试方法

### 2.1 测试矩阵

每个站点用确认存在的真实 URL（DOI 经 CrossRef 校验、新闻 URL 取自 RSS feed），观察：
- HTTP status code
- 渲染后 body 长度（区分 challenge 页 vs 真实内容）
- 反爬质询页特征字符串（CF Turnstile、DataDome `var dd={'rt'`、PerimeterX `px-captcha`、Akamai "There was a problem"）
- 标题是否匹配预期文章

测试代码留在 `D:\onedrive\codelab\anti-detect-eval\`：
- `test-camofox*.mjs` — 各轮 Camofox 测试
- `test-http-{node,py,curl}.{mjs,py,sh}` — HTTP 客户端基线
- `test-hard-{camofox,node}.mjs` — 高难度通用站点

### 2.2 重要的方法论坑

**第一轮误判**：node-fetch 报 200 不等于成功——很多反爬服务返回 200 + challenge HTML 而非 403。必须看 body 内容才能下判断。

**误用 status 的几个例子：**
- Booking → 202 + 4KB DataDome challenge JS，第一轮误判 OK
- Zillow → 200 + 949KB 含 `<title>Access to this page has been denied</title>`
- Airbnb → 200 + 2.6KB `<title>404 Page Not Found</title>`

**正确的分类逻辑（最终版）：**
```js
function classify(html, status) {
  if (status >= 400 && status !== 404) return `HTTP_${status}`;
  if (/just a moment|enable javascript and cookies/i.test(html)) return "CF_CHALLENGE";
  if (/var dd=\{'rt'|datadome/i.test(html.slice(0, 3000))) return "DATADOME";
  if (/px-captcha|perimeterx/i.test(html.slice(0, 3000))) return "PX";
  if (/there was a problem providing the content/i.test(html)) return "AKAMAI_BLOCK";
  if (/access denied/i.test(html.slice(0, 500))) return "ACCESS_DENIED";
  if (html.length < 500) return "SUSPICIOUS_SHORT";
  return "OK";
}
```

## 3. 完整结果矩阵

### 3.1 学术出版商（CiteMine 主战场）

| 站点 | 反爬 | curl | Node fetch | Python | Obscura --stealth | Camofox |
|------|------|------|-----------|--------|-------------------|---------|
| arXiv | 无 | ✓ | ✓ | ✓ | ✓ | ✓ |
| T&F | CF Turnstile | ✗ 403 | ✗ 403 | ✗ 403 | ✗ "Just a moment..." | ✗ 65s 轮询未通过 |
| Wiley | CF Turnstile | ✗ 403 (cf-mitigated:challenge) | ✗ 403 | ✗ 403 | ✗ "Just a moment..." | ✗ 65s 轮询未通过 |
| ScienceDirect (cell.com) | CF 弱 | ✗ 403 | ✗ 403 | ✗ 403 | ✗ Akamai 拦 + UA 露馅 Linux | ✓ via doi.org 跳转 66KB |
| ScienceDirect (J-Hep) | Akamai | ✗ 403 | ✗ 403 | ✗ 403 | ✗ | ✓ 2.4KB 摘要页 |

**学术结论**：HTTP 客户端 0/4 通过商业出版商。Camofox 在两条路径过 Cell Press 和 J-Hepatology（这两家的 CF/Akamai 配置较弱），**T&F + Wiley 的 CF Turnstile 全员阵亡**——这两家是 CiteMine 实际卡住的痛点，引入 Camofox 零增量。

### 3.2 新闻站（典型 web agent 场景）

| 站点 | 反爬 | curl/fetch/python | Obscura | Camofox |
|------|------|------|---------|---------|
| The Verge | 无 | ✓ | ✓ | ✓ |
| NYT 文章 | DataDome | ✗ 403 | ✗ DataDome 拦死 | ✓ 3.1KB metered preview |
| WSJ 文章 | DataDome + 401 | ✗ | ✗ DataDome 拦死 | ✓ 2.3KB 摘要 + 视频转录 |

**新闻结论**：Camofox 比 Obscura 强一档，能解锁 NYT/WSJ 的 metered preview，但拿不到 hard paywall 全文。Obscura UA 还硬编码 `X11; Linux x86_64` 在 Windows binary 上——细节就露馅。

### 3.3 高难度通用站（反爬厂商图谱）

| 站点 | 反爬 vendor | HTTP（curl/fetch/python） | Camofox |
|------|------------|---------------------------|---------|
| Amazon 商品 | PerimeterX/HUMAN | ✗ "Continue shopping" 拦 | ✗ "Continue shopping" 拦 |
| Walmart 商品 | Akamai + PX | ✗ 404 | ✗ PX 拦 |
| Booking 酒店 | DataDome | ✗ DataDome JS challenge | ✓ 15KB 完整页面 |
| Airbnb 房源 | PerimeterX | ✗ 404 | ✗ "Oops, can't find" |
| LinkedIn 公司页 | LinkedIn 自家 | ✗ | ✗ "Page not found" |
| Reddit (old.reddit) | Reddit 自家 | ✓ 156KB | ✓ 7KB |
| Zillow 列表 | PerimeterX (Press & Hold) | ✗ "Access denied" | ✗ PX captcha |
| G2 Notion 评论 | CF Bot Mgmt | ✗ 403 | ✓ 6.9KB |

**高难度站结论**：

- ✅ **Camofox 真胜场**：DataDome（Booking、NYT）+ CF Bot Management 中等档（G2）
- ❌ **Camofox 仍跪**：PerimeterX (Amazon/Airbnb/Zillow，4/4 全跪) + Akamai 严档（Walmart） + 大厂自家方案（LinkedIn/Amazon "Continue shopping" 旁路）
- 这印证了 **PX/HUMAN 是当前开源浏览器自动化的天花板**，商业反爬服务（ZenRows/ScrapFly/Bright Data）的市场就是吃这一档

## 4. 反爬厂商难度排序

基于本次测试和已知行业情报，开源浏览器自动化对抗各厂商的成功率：

1. **PerimeterX (HUMAN)** — Camofox 都过不去。Press-and-Hold captcha + 行为模型 + 累积 cookie。需要商业代理 + 真实住宅 IP 池才有戏
2. **大厂自家行为模型**（LinkedIn / Amazon "Continue shopping"）— 触发"是不是 bot"分类后直接拒绝服务，浏览器层无解
3. **Akamai Bot Manager（严档）** — 比 SD 的 Akamai 严，Camofox 也跪
4. **CF Bot Management（高强度）/ CF Turnstile** — 看具体配置：G2 过 / T&F + Wiley 不过
5. **DataDome** — Camofox 稳过（Booking + NYT），HTTP 全跪
6. **Akamai（弱档）/ CF（弱档）** — Camofox 通常能过
7. **无反爬**（Verge / Reddit-old / arXiv） — HTTP 全过，浏览器属于杀鸡用牛刀

## 5. 三个项目的差异化诊断

用 CLAUDE.md 第一原则 #0「先问该不该做，过三关」反向检验每个项目：

### 5.1 Lightpanda — 完全不该存在

> "Chrome 太重，用 Zig 从零写一个 headless 浏览器"

**三关检验：**
- (1) 解决什么？"轻量 + 快"
- (2) 已有方案？fetch/curl 本来就比它轻 100 倍快 10 倍
- (3) 差异化在哪？只是"轻"不是"能"——**轻这个维度的天花板是 fetch，不是 Chrome**

**Lightpanda 的能力矩阵分析：**

| 场景 | fetch 能拿 | Lightpanda 能拿 | Lightpanda 价值 |
|------|----------|----------------|-----------------|
| 静态 HTML | ✓ | ✓ | 0 |
| SPA SSR | ✓ | ✓ | 0 |
| 纯客户端 SPA | ✗ | ✓（理论） | 唯一价值区 |
| 任何反爬 | ✗ | ✗（JS subset 跑不动 challenge，且 Zig TLS 指纹更稀有） | 0 |

唯一价值区"裸 SPA + 无反爬"几乎不存在——大型 SPA 都有反爬，小型 SPA 都做 SSR/SSG。Lightpanda 的 benchmark 数字（123MB vs 2GB、5s vs 46s）刻意回避 fetch 对照，因为对照后发现自己输给了 fetch。

**违反第一原则 #14（地基错了的另一种形式）**：选 Zig 重写浏览器内核 = 终身追 W3C/HTML/CSS/JS spec，每年 Mozilla/Chrome 团队 100+ 人的工作。结果就是 JS 永远停留在 subset，永远追不上真实站点。**起点是"我们写得快"，终点必然是"我们追不上"**。

### 5.2 Obscura — 介于两者之间

> "Chrome 太重，Rust + V8 写一个 + stealth 模式"

**三关检验：**
- (1) 解决什么？同 Lightpanda 的"轻 + 快" + "stealth"
- (2) 已有方案？fetch（轻）+ Patchright/playwright-extra-stealth（stealth）
- (3) 差异化？V8 是真正的 JS 引擎能跑 spec，比 Lightpanda 强；但 stealth 只是 JS 层补丁，**不如 Patchright 完整**

**Obscura 的能力矩阵**：

| 场景 | fetch | Patchright | Obscura |
|------|------|-----------|---------|
| 静态 + 无反爬 | ✓ | ✓ | ✓ |
| SPA 渲染 | ✗ | ✓ | ✓ |
| CF/DataDome challenge | ✗ | ✗（部分） | ✗（同档 stealth） |
| 真实 Chrome 指纹 | ✗ | ✓ 真 Chromium | ✗ Rust 浏览器 + 假 UA |

**Obscura 没有独占任何能力格子**——它能做的 Patchright 都能做且做得更好。+ Windows binary 还硬编码 Linux UA 这种基础工程问题。

### 5.3 Camoufox / camofox-browser — 真有差异化

> "Chromium stealth 战场打不过，换 Firefox 内核改 C++ 指纹"

**三关检验：**
- (1) 解决什么？Patchright/stealth-plugin 在高强度 CF Bot Mgmt + DataDome 上失败
- (2) 已有方案？Patchright 是同战场，**Camoufox 换战场**
- (3) 差异化？三层叠加：

  **a) 抽象层差异**（C++ vs JS）— JS 补丁永远在 hook 之后被 `Object.getOwnPropertyDescriptor` / `Function.prototype.toString` 检测；C++ 改值后 JS 看到的就是真值，**理论上不可被发现**

  **b) 战场套利**（Firefox 市场份额低）— 反爬厂商资源集中在 Chromium（99% 的 bot 是 Puppeteer/Playwright Chromium），Firefox 指纹库稀疏 → 同等技术下更容易过。这是**战略层套利**

  **c) Browserforge 真实指纹分布** — 不拍脑袋编值，从真实流量采样分布生成。每次会话指纹都不一样但分布上是真实的，**统计上不可能被分类成异常**

**对 CLAUDE.md 第一原则 #14（补丁螺旋）的反例样本：**

Chromium stealth 完整螺旋：
```
Selenium
  → ChromeDriver 检测
    → undetected-chromedriver
      → CDP 检测
        → Patchright
          → CDP fingerprint 检测
            → playwright-extra-stealth
              → Function.prototype.toString 检测
                → ...
```

Camoufox 看到这个螺旋直接退到根，问"是不是 Chromium 内核这个起点本身需要重审"——和 OfficeCLI 6 层补丁螺旋一模一样的诊断思路。

## 6. 提炼的方法论：能力矩阵判断法

本次分析最大的收获不是结论，而是**判断流程本身**——可以复用到任何"是否引入新工具/库"的决策。

### 6.1 流程

> **步骤 1**：列出当前已有方案（A、B、C...）
> **步骤 2**：列出场景维度（无反爬 / 有 X 反爬 / 需要 Y 能力 / ...）
> **步骤 3**：画矩阵，每格填"能/不能"
> **步骤 4**：候选项目放进矩阵，看是否独占某一格
> **步骤 5**：独占 → 有理由存在；非独占 → 造轮子

### 6.2 应用案例

**Lightpanda 矩阵**（步骤 3 + 4）：

| 场景 | fetch | Patchright | Lightpanda |
|------|------|-----------|-----------|
| 静态无反爬 | ✓ | ✓ | ✓ |
| SPA 渲染 | ✗ | ✓ | ✓ |
| 任何反爬 | ✗ | △ | ✗ |

Lightpanda 的所有 ✓ 都被 fetch 或 Patchright 覆盖 → **造轮子**。

**Obscura 矩阵**：同 Lightpanda，但 SPA 渲染那格的"轻量"维度上比 Patchright 省内存（70MB vs 真 Chrome 200MB）——这点小价值不足以独占一格。

**Camoufox 矩阵**：

| 场景 | fetch | Patchright | Camoufox |
|------|------|-----------|---------|
| 静态无反爬 | ✓ | ✓ | ✓ |
| CF 弱档 | ✗ | ✓ | ✓ |
| **DataDome** | ✗ | ✗ | **✓** |
| **CF Bot Mgmt 中等** | ✗ | ✗ | **✓** |
| PerimeterX | ✗ | ✗ | ✗ |

Camoufox 独占"DataDome + CF Bot Mgmt 中等"两格 → **有理由存在**。

### 6.3 这套方法的好处

- **不依赖领域知识**：不需要懂浏览器内核才能判断 Lightpanda 是造轮子。**只要问"已有方案能拿的它有没有额外价值，已有方案不能拿的它能不能拿"**
- **抗营销话术**：benchmark 数字漂亮的项目（Lightpanda 5s vs 46s）放进矩阵会暴露——这数字测的是哪一格？该格已有方案是什么？
- **跨领域复用**：完全可以套用到选 ORM、选状态管理库、选 OCR 模型、选 reranker——任何"是否引入新依赖"的决策

## 7. 对 CiteMine 的实际影响

### 7.1 直接结论

**三个反检测浏览器全部不入 CiteMine 代码库。** 理由：

- 学术出版商主战场（T&F / Wiley / Elsevier）的痛点是 **CF Turnstile + 机构鉴权**，不是浏览器内核能解决的
- CiteMine 已经走 Patchright（真 Chromium）+ 计划中的 Browser Extension（用户登录浏览器借用）双层兜底，**约束框内已是帕累托最优**
- 引入 Camofox 增加 ~50MB Firefox + Node 服务器进程 + Camoufox 维护追上游成本，换 0 个新出版商覆盖

### 7.2 对架构判断的反向验证

之前禁用 browser provider（dl:browser/ft:html:browser/s2_browser/arxiv_browser，ROI < 18%）的决策是对的——**问题不在浏览器选型，问题在"反爬强档站点本来就不该走浏览器抓 PDF"**。Browser Extension 借用用户已登录 session 才是根方案（第一原则 #17 谁付代价）。

### 7.3 备查价值（不入代码，仅记忆）

如果未来扩展到"通用 web research agent"（社媒痛点调研已经在做），Camofox 在以下场景比 Patchright 强：
- DataDome 站点（NYT、WSJ、Booking）
- CF Bot Management 中等档（G2）

需要时再启用，**不在 0 用户阶段为可能性付维护成本**。

## 8. 附录：测试代码与原始数据

测试目录：`D:\onedrive\codelab\anti-detect-eval\`

```
anti-detect-eval/
├── obscura.exe                 # 单 binary，46MB
├── camofox-browser/            # npm install 后 ~80MB
├── test-camofox.mjs            # 学术站点 v1
├── test-camofox-v2.mjs         # 学术站点 v2（doi.org 跳转）
├── test-camofox-v3.mjs         # 学术站点 v3（CF challenge 60s 轮询）
├── test-camofox-elsevier.mjs   # Elsevier doi.org 跳转专测
├── test-camofox-sd.mjs         # ScienceDirect（J-Hepatology）专测
├── test-camofox-news.mjs       # 新闻站首页
├── test-camofox-news2.mjs      # 新闻站文章
├── test-hard-camofox.mjs       # 8 个高难度通用站
├── test-hard-node.mjs          # node-fetch 高难度对照
├── test-http-{node,py,curl}.{mjs,py,sh}  # HTTP 客户端 baseline
└── results-*.json              # 测试结果序列化
```

不进 CiteMine 仓库，备查后可整目录删除（`rm -rf D:/onedrive/codelab/anti-detect-eval`）。
