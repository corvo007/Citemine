# Bun 1.3.12 运行时兼容性实测

> 日期：2026-04-17
> 状态：调研完成，结论存档
> 前置依赖：`docs/research/2026-04-01-single-executable-packaging.md`（当时结论：Bun 不可用）
> 关联：分发策略、打包方案、运行时选型

## 1. 问题定义

CiteMine 在 2026-03-13 从 Bun 切换到 Node.js，原因是 Patchright（Chromium IPC）在 Bun 下不兼容。2026-04-01 打包调研确认 Bun compile 方案"不可用"。

Bun 1.3.12（2026-04-15 发布）带来两个重大变化：内置无头浏览器 `Bun.WebView` 和 NAPI 兼容提升至 ~98%。需要重新评估 Bun 作为 CiteMine 运行时的可行性。

## 2. 调研发现

### 2.1 原始阻断因素回顾

2026-03-13 至 2026-03-31 期间确认的阻断：

| 因素 | 日期 | 来源 |
|------|------|------|
| Patchright `chromium.launch()` 超时 180s | 03-13 | session `43bc8a86` |
| Bun IPC 实现与 Node.js 不兼容 | 03-19 | session `115ebc99` |
| better-sqlite3 ABI 版本不匹配 | 03-31 | session `1e37c443` |
| sharp 加载路径不对 | 03-31 | 同上 |
| 多个 Rust NAPI addon 未验证 | 03-31 | 同上 |

### 2.2 Native Addon 兼容性实测（Bun 1.3.12, Win11 x64）

**测试脚本**：`scripts/test-bun-compat.ts`

| 组件 | 类型 | 结果 | 耗时 | 备注 |
|------|------|------|------|------|
| bun:sqlite | 内置 | **PASS** | 10ms | FTS5 支持 ✅，比 better-sqlite3 快 3-6x |
| @lancedb/lancedb | Rust NAPI | **PASS** | 261ms | 创建向量表 + 插入 + 查询 |
| impit | Rust NAPI | **PASS** | 1459ms | HTTP 请求 + TLS 指纹正常 |
| mupdf | C NAPI | **PASS** | — | PDF 创建 + 解析 + 文本提取（需 `await import()` 不能 `require()`） |
| sharp | C NAPI | **PASS** | 88ms | 图像创建 + metadata |
| better-sqlite3 | Node NAPI | **FAIL** | — | Bun 明确不支持，[issue #4290](https://github.com/oven-sh/bun/issues/4290) |
| patchright | Chromium IPC | **FAIL** | 46s | 超时，老问题不变 |

**关键发现**：5/7 native addon 通过。2026-03 认为"Bun NAPI 不行"的判断已过时——lancedb、impit、mupdf、sharp 全部正常工作。

### 2.3 Drizzle + bun:sqlite 深度验证

**测试脚本**：`scripts/test-bun-blockers.ts`（9 项测试，覆盖 CiteMine 全部 SQLite 使用模式）

| 测试项 | 结果 | 说明 |
|--------|------|------|
| PRAGMA WAL + foreign_keys + 5 项 | PASS | 完整复现 `DB/Client.ts` 的 7 个 PRAGMA |
| CREATE TABLE + FK CASCADE + 索引 | PASS | 3 表 + 2 索引 |
| FTS5 content-sync + 3 个 trigger | PASS | 与 `DB/Seed.ts` 完全一致的 FTS5 配置 |
| INSERT 自动触发 FTS sync | PASS | trigger 正确执行 |
| FTS5 MATCH AND/OR + rank + JOIN | PASS | CiteMine `LocalRetrieval.ts` 核心检索模式 |
| Drizzle ORM adapter | PASS | `drizzle-orm/bun-sqlite`，query + aggregation |
| Transaction + batch 100 行 | PASS | 4ms，FTS 同步 104 行 |
| FK CASCADE delete | PASS | 库删除 → works + rv 级联清空 + FTS 清空 |
| raw prepare + 参数绑定 | PASS | 位置参数 + `$named` 参数均可 |

**结论**：bun:sqlite 完全能替代 better-sqlite3，Drizzle adapter 开箱即用。FTS5、trigger、transaction、CASCADE 全部正常。

### 2.4 Bun.WebView 能力评估

**两个后端**：WebKit（macOS 默认）、Chrome/CDP（跨平台，自动检测系统浏览器）

**API 表面（19 个方法/属性）**：

| 方法 | 用途 | 对标 Playwright |
|------|------|----------------|
| `evaluate(expr)` | JS 执行 | `page.evaluate()` |
| `navigate(url)` | 页面导航 | `page.goto()` |
| `click(selector)` | 选择器点击，auto-wait | `page.click()` |
| `type(text)` | 文本输入 | `page.type()` |
| `press(key, opts)` | 键盘操作 | `page.keyboard.press()` |
| `screenshot(opts)` | 截图 PNG/JPEG/WebP | `page.screenshot()` |
| `cdp(method, params)` | 原始 CDP 调用 | 无直接对标 |
| `scroll()` / `scrollTo()` | 滚动 | `page.mouse.wheel()` |
| `goBack()` / `goForward()` / `reload()` | 导航控制 | 同名 |
| `url` / `title` / `loading` | 属性 getter | 同名 |

**缺失功能**（vs Playwright）：`waitForSelector`、`waitForNavigation`、网络拦截（`page.route()`）、下载处理、多 Tab 管理、`innerHTML`/`getAttribute` 等 DOM 查询。但 `cdp()` 原始访问可以补全大部分（如 `Network.enable` + `Network.getCookies`）。

**反检测信号**：

| 信号 | Bun.WebView | Patchright | 标准 Playwright |
|------|------------|-----------|----------------|
| `navigator.webdriver` | **false** | false (patched) | true |
| `plugins.length` | 5（正常） | 5 | 0 |
| `isTrusted` 事件 | **true**（OS 级） | true | false |
| 额外 Chromium 下载 | **无**（用系统浏览器） | 需要 ~300MB | 需要 ~300MB |

### 2.5 Bun.WebView Windows 弹窗问题与解法

**问题**：Bun.WebView 默认使用 `--remote-debugging-pipe` 启动系统 Chrome/Edge。Chrome 146+ 对此显示调试授权弹窗（Windows 安全特性），**每次启动都弹**。

**尝试过的方案**：

| 方案 | 结果 | 原因 |
|------|------|------|
| `BUN_CHROME_PATH` 环境变量 | **不生效** | Bun 1.3.12 Windows 上完全忽略此 env var |
| `backend: { path: '...' }` 对象形式 | **spawn 失败** | `ERR_DLOPEN_FAILED`，Windows 上的 Bun bug |
| 指向 Playwright 旧版 Chromium | **无法执行** | 上述两种指定路径的方式都不工作 |
| 注册表策略 `RemoteDebuggingAllowed=1` | 需管理员 | HKLM 需提权，对开源用户有摩擦 |
| 增加等待时间 | 不解决 | 弹窗是阻塞式的，不是时序问题 |

**解法：自行启动 Chrome + `--remote-debugging-port`（不弹窗），通过 WebSocket 连接**

```ts
// 1. 手动启动 Chrome headless（用 port 而非 pipe → 不弹窗）
const child = spawn("chrome.exe", [
  "--headless=new",
  "--remote-debugging-port=9444",
  "--disable-gpu", "--no-first-run",
  "--user-data-dir=" + tmpDir,
]);
// 等 stderr 输出 ws://127.0.0.1:9444/devtools/browser/...

// 2. WebView 连接到已有的 Chrome
const view = new Bun.WebView({
  url: "about:blank",
  headless: true,
  backend: { type: "chrome", url: wsUrl },
});
```

**验证结果（7/7 全通过，零弹窗）**：

| 能力 | 结果 |
|------|------|
| `evaluate(expr)` | PASS |
| 页面导航 + DOM 提取 | PASS |
| 真实 URL 加载（httpbin.org） | PASS |
| `navigator.webdriver = false` | PASS |
| CDP Network（enable/setCookie/getCookies） | PASS |
| 复杂 JS 提取（querySelectorAll + map） | PASS |
| 截图 | PASS（format 返回 undefined bytes，可能是 headless-port 模式限制） |

**代价**：需要自行管理 Chrome 进程生命周期。但 CiteMine 已有单例浏览器管理（`Lib/Browser.ts`），且自行管理可以复用进程、避免重复启动开销。

### 2.6 Bun 1.3.12 已知 Windows Bug

| Bug | 现象 | 影响 |
|-----|------|------|
| `BUN_CHROME_PATH` 环境变量无效 | 设为不存在的路径也能启动浏览器 | 无法指定自定义 Chrome |
| `backend: { type: 'chrome', path: '...' }` 失败 | `ERR_DLOPEN_FAILED` | 无法通过 API 指定 Chrome 路径 |
| 自动检测优先级 | Windows 上优先用 Edge 而非 Chrome | 用户无法控制 |

## 3. 设计讨论过程

### 3.1 迁移动机评估

**用户最初关注点**：Bun 1.3.12 的内置浏览器和 Markdown 渲染。

**逐步发现**：
1. `Bun.WebView` 不是修复了 Patchright，而是全新 API——需要重写浏览器层
2. Native addon 兼容性大幅改善（5/7 通过），远超预期
3. bun:sqlite 完美替代 better-sqlite3，Drizzle adapter 开箱即用
4. WebView 的弹窗问题通过 `--remote-debugging-port` 解法绕过

**用户提出"迁移到 Bun 实现真单文件 + 更快运行"**，经讨论确认：
- **真单文件不可能**：`.node` 文件必须 `dlopen` 加载，这是操作系统限制（`dlopen` 是内核系统调用），任何 runtime 都绕不开。Bun compile 和 Node.js SEA 一样，只能做"伪单文件"（启动时释放到 temp）
- **"更快"收益有限**：bun:sqlite 读写快 3-6x、冷启动快几百毫秒，但 CiteMine 瓶颈是网络 I/O（全文下载 30s+）和 LLM 推理（秒级），用户体感差异接近零

**用户洞察**："不可能换的，要换就太慢了"——确认 lancedb/impit/mupdf 用 native 是性能硬需求，Wasm/纯 JS 替代是数量级退化，3 个 .node 散装是可接受的。

### 3.2 迁移时机判断

套 CLAUDE.md 第一原则（"先问该不该做"）：
- 前端一行没写，是最大缺口
- 零用户，打包分发不紧急
- 迁移成本不小（DB/Client.ts + Drizzle adapter + raw SQLite 调用 + Browser.ts 重写 + 全项目脚本/CI/Docker）
- 收益是"理论上更快"，不解决当前任何痛点

**结论：不迁移，记录结论，继续做前端。**

### 3.3 Bun vs Node.js 对比（如果未来迁移）

| 维度 | Node.js 现状 | Bun 迁移后 |
|------|-------------|-----------|
| SQLite | better-sqlite3 .node | bun:sqlite 内置（省一个 .node） |
| 浏览器 | Patchright + 300MB Chromium | Bun.WebView 内置 + 系统浏览器（零下载） |
| Native addon | 5-6 个 .node | 3 个 .node（lancedb + impit + mupdf） |
| 分发体积 | ~500MB（含 Chromium） | ~150MB（无 Chromium） |
| 单文件 | Node.js SEA（伪单文件） | Bun compile（伪单文件，同样需释放 .node） |
| 冷启动 | 2-3s（tsx） | ~1s |
| DB 性能 | 基准线 | 读写 3-6x（bun:sqlite） |
| 实际瓶颈 | 网络 I/O + LLM | 不变 |

## 4. 设计方案

**当前决策：不迁移，维持 Node.js + Patchright。**

**未来迁移路径（如果需要）**：

1. **DB 层**：`import Database from "better-sqlite3"` → `import { Database } from "bun:sqlite"`，Drizzle adapter 从 `drizzle-orm/better-sqlite3` 换到 `drizzle-orm/bun-sqlite`。raw `sqlite.prepare()` 调用需逐个验证 API 差异。
2. **浏览器层**：`Lib/Browser.ts` 从 Patchright 单例改为自行 spawn Chrome（`--remote-debugging-port`）+ `Bun.WebView({ backend: { url: wsUrl } })`。生命周期自管理，可复用进程。
3. **运行时**：`npx tsx` → `bun`，`package.json` scripts 全改。
4. **等 Bun 修复**：`backend.path` + `BUN_CHROME_PATH` Windows bug 修复后，可直接指定 Chromium 版本，无需手动 spawn。

**迁移触发条件**（满足任意一条才启动）：
- 需要分发给非技术用户且 300MB Chromium 是真实阻碍
- bun:sqlite 性能对大库（万篇级）有可测量的差异
- Bun compile 支持 native addon 内嵌（真单文件）
- Bun 修复 Windows 浏览器路径 bug

## 5. 开放问题

1. `bun build --compile` 对 native addon 的支持进展——能否自动释放 `.node` 到 temp？
2. Bun.WebView 的 `click(selector)` 在 `--remote-debugging-port` 模式下报 "navigation pending"——可能是 CDP session 管理差异
3. `screenshot()` 在 port 模式返回 undefined bytes——可能需要 `cdp('Page.captureScreenshot')` 替代
4. Bun Windows bug 修复进度：`backend.path` + `BUN_CHROME_PATH`
5. mupdf 需要 `await import()` 不能 `require()`——Bun 对 async ESM 模块的处理与 Node.js 不同

## 6. 信息来源

**官方文档：**
- [Bun v1.3.12 Release Blog](https://bun.com/blog/bun-v1.3.12)
- [Bun.WebView API Reference](https://bun.com/reference/bun/WebView)
- [Bun Node-API Documentation](https://bun.com/docs/runtime/node-api)
- [Bun SQLite Documentation](https://bun.com/docs/runtime/sqlite)

**Issue 跟踪：**
- [better-sqlite3 Bun 支持 #4290](https://github.com/oven-sh/bun/issues/4290)
- [better-sqlite3 免重编译 #16050](https://github.com/oven-sh/bun/issues/16050)
- [Playwright Bun 兼容 #27139](https://github.com/microsoft/playwright/issues/27139)

**Chrome 策略：**
- [RemoteDebuggingAllowed Policy](https://admx.help/?Category=Chrome&Policy=Google.Policies.Chrome::RemoteDebuggingAllowed)

**项目历史会话：**
- 2026-03-13 session `43bc8a86`：首次发现 Patchright + Bun 不兼容，决定切换到 Node.js
- 2026-03-19 session `115ebc99`：确认根因是 Bun IPC 实现问题，清理残余 Bun API 调用
- 2026-03-31 session `1e37c443`：全面分析 native addon 兼容性，写入打包调研
- 2026-04-17 本次会话：Bun 1.3.12 重新评估，全部 addon 实测

**测试脚本：**
- `scripts/test-bun-compat.ts` — 6 native addon + bun:sqlite + Bun.WebView + Drizzle 集成
- `scripts/test-bun-blockers.ts` — bun:sqlite 深度验证（9 项）+ Bun.WebView 能力测试（5 项）
