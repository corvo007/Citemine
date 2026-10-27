# CiteMine 分发方案设计：Daemon + CLI + MCP + Skill

> 日期：2026-04-09
> 状态：设计完成，待实施
> 前置依赖：无（HTTP server 和 CLI 已存在）

## 1. 问题定义

CiteMine 核心引擎已完成，需要分发给用户（自用 + 开源社区）。目标是让用户通过多种方式使用 CiteMine：CLI 命令、MCP 工具、Agent Skill、以及未来的 Web 前端。需要统一的架构和配置体系支撑所有模式，且首次使用门槛尽可能低（一个 SiliconFlow API key 跑通全套）。

**成功标准**：
- 用户 3 步内可用：安装 → 配 API key → 搜索
- Agent 能自主完成"检查→启动→配置→查询"全链路
- 嵌套配置可通过配置文件覆盖
- 支持所有主流 coding agent（CLI/MCP/Skill 三层覆盖）

## 2. 调研发现

### 2.1 主流 Agent 能力矩阵

**CLI/终端类 Agent：**

| Agent | Bash | 后台执行 | 完成通知 | 默认超时 | 最大超时 | MCP |
|-------|------|---------|---------|---------|---------|-----|
| **Claude Code** | 有 | `run_in_background` | 自动通知 | 120s | 可配 `BASH_MAX_TIMEOUT_MS` | 有 |
| **OpenClaw** | exec | `yieldMs` 自动/`background:true` | `notifyOnExit` | 10s yield | 1800s (30min) | 自有 skill |
| **Gemini CLI** | 有 | 有（后台进程管理）| 未确认 | 5min 硬编码 | 未确认 | 有 |
| **Codex CLI** | 有 | 有（不可靠）| 轮询 | ~120s | 后台 300s | 有（MCP 60s）|
| **OpenCode** | 有 | `background_task` | 未确认 | MCP 30s | MCP 600s | 有 |
| **Goose** (Block) | 有 | Sugar MCP | 未确认 | 300s | 可配 | 有 |
| **Aider** | 有 | 无 | 无 | 无硬限 | — | 无 |
| **Amp** (Sourcegraph) | 有 | 子 agent 并行 | 未确认 | 未确认 | — | 有 |
| **Continue CLI** | 有 | headless `cn -p` | stdout | 未确认 | — | 有 |
| **Warp** | PTY | 监控长命令 | PTY 监控 | 无硬限 | — | 有 |

**IDE 插件类 Agent：**

| Agent | Bash | 后台 | 通知 | 超时 | MCP |
|-------|------|------|------|------|-----|
| **Cursor** | IDE 终端 | 无 | 无 | **10min 硬超时** | 有 |
| **Windsurf** | IDE 终端 | 有 bug | 无 | 不稳定 | 有 |
| **Cline** | IDE 终端 | 无 | 无 | 经常 hang | 有 |

### 2.2 MCP 超时现实——Progress 心跳不可靠，start+poll 为主

**初始假设**：MCP spec 的 `notifications/progress` 可重置客户端超时计时器（`resetTimeoutOnProgress`）。

**实际调研结果（2026-04-10）**：主流 MCP 客户端**不支持**或**未启用**超时重置。

| 客户端 | 收到 progress？ | 重置超时？ | 超时时间 | 来源 |
|--------|---------------|----------|---------|------|
| Claude Code | 收到但不用于超时 | **否**（#470 关闭 NOT_PLANNED） | 60s，可配 `MCP_TIMEOUT` | [issue #470](https://github.com/anthropics/claude-code/issues/470) |
| Cursor | 收到但 UI 不展示 | **否**（confirmed bug） | ~60s，不可配 | [forum](https://forum.cursor.com/t/mcp-timeout-happens-even-when-sending-back-updates-via-progress-token/145697) |
| Cline | 未实现 | **否** | 未知 | [discussion #3544](https://github.com/cline/cline/discussions/3544) |
| VS Code Copilot | 正常 | 可能是 | 未知 | Cursor bug report 中提到 |
| MCP TS SDK | — | 默认 `false`（PR #849 改默认被拒） | — | [PR #849](https://github.com/modelcontextprotocol/typescript-sdk/pull/849) |

**修正后的策略**：

- 本地搜索（≤30s）→ MCP 同步 tool call，无超时风险
- Online 搜索（60-240s）→ **start+poll 模式**（同步 + progress 不可靠）
- DR（30-60min）→ start+poll 模式

**start+poll 模式**：普通 MCP 工具组合，不依赖 MCP Tasks primitive（尚无 agent 实现）。`start` 立即返回 taskId，`check_task_status` 查进度，`get_task_result` 拿结果。三种场景统一一套 API 模式。

progress notification 退化为"可选 UX 增强"——有客户端支持时展示进度条，不支持也不影响功能。

### 2.3 多实例与数据库冲突

**SQLite WAL 模式**：支持多进程并发读、串行写，`busy_timeout = 5000` 排队等锁，多实例问题不大。

**LanceDB 是问题**：嵌入式数据库，用 manifest 文件管理版本，多进程同时写同一目录**可能损坏索引**。

**设计含义**：需要单进程 daemon 持有数据库，CLI 和 MCP 都作为 daemon 的客户端，通过 HTTP 转发请求。

### 2.4 Daemon 自动管理

类似 Ollama 模式：daemon 不需要用户手动启动。

- 首次 CLI/MCP 调用 → 检测 daemon 未运行 → 自动后台拉起 → 等 health ok → 转发请求
- 后续调用 → daemon 已在 → 直接转发
- 空闲 N 分钟 → daemon 自动退出
- 用户无感，不需要知道 daemon 的存在

### 2.5 配置层次

环境变量适合扁平 key=value（API key），不适合嵌套结构（模型配置、embedding 参数）。需要 `--config file.json` + deep merge。

### 2.6 现有代码状态

| 组件 | 状态 | 需要改动 |
|------|------|---------|
| HTTP server (Entry.ts) | 完整，port 3000，`/health` 已有 | 提取为可复用启动函数 |
| SSE 查询流 + TaskRegistry | 完整，支持重连、取消、多观察者 | 无 |
| CLI (CLI.ts) | 1616 行，8 个命令组 | 改为 daemon 客户端 + 加 `serve`/`stop` |
| Settings | SQLite 持久化，presets/ 默认值 | 加 env var 覆盖 + deep merge |
| package.json | `private: true`，无 `bin` | 改名 + 加 bin + 去 private |

## 3. 设计讨论过程

### 3.1 MCP 阻塞问题 → Progress 心跳解决

最初用户指出"动辄十几秒、几十秒、甚至十几分钟，根本不应该做 MCP，会阻塞的"，因此排除了 MCP。

后续调研发现 MCP spec 的 Progress notification 可重置超时计时器。用户修正判断："本地搜索不到 30 秒，允许阻塞调用"。

进一步调研确认（初始判断）：
- 本地搜索（≤30s）→ MCP 同步 tool call，不超时
- Online 搜索（60-240s）→ MCP 同步 + progress 心跳（每 30s）
- DR（30-60min）→ MCP start+poll 模式（start 立即返回 taskId，poll 查进度）

**修正（2026-04-10）**：深入调研发现 progress 心跳在主流客户端（Claude Code、Cursor、Cline）**不重置超时**（见 §2.2 客户端支持矩阵）。Online 搜索改为与 DR 统一的 start+poll 模式。

**最终结论：MCP 可以做。本地搜索同步返回；Online 和 DR 统一 start+poll。**

### 3.2 多实例数据库冲突 → Daemon 架构

用户提问："这样会启动多实例吗，sqlite 是不是只支持单实例呢？"

分析发现 SQLite WAL 模式可以多进程，但 LanceDB 嵌入式数据库多进程写会损坏。因此需要单进程 daemon 持有数据库。

用户追问："那需要额外启动这个 daemon 吗？"

**结论：不需要。Daemon 自动管理——首次调用自动拉起，空闲自动退出。用户无感。**

### 3.3 CLI 直接执行 vs CLI 转发到 Daemon

原有 CLI.ts 直接 import DB 和 Services 执行操作。新架构下 CLI 变为 daemon 的 HTTP 客户端：

```
旧：citemine search → 直接读写 DB
新：citemine search → curl daemon → daemon 读写 DB
```

好处：
- 解决多实例冲突
- DR 后台任务在 daemon 进程内运行（TaskRegistry），不会因 CLI 进程退出而丢失
- MCP server 和 CLI 共享同一个 daemon，状态一致

代价：
- CLI 需要 daemon 在跑（但自动拉起，用户无感）
- 首次调用多 2-3s 冷启动

### 3.4 Agent Skill 设计

用户指出："让 Agent 自己处理——自己检查跑没跑，然后请求，然后提示用户配置。"

Skill 是纯 prompt 文档（SKILL.md），不是代码。Agent 用自身的 bash/curl 能力完成全链路。OpenClaw 的 exec tool 还支持 `notifyOnExit` 自动通知完成。

### 3.5 配置文件 vs 环境变量 vs TUI

用户指出"层层嵌套的环境变量不够"，排除了纯 env var 方案。
TUI 被排除：MCP stdio 无法交互，Skill prompt 替代了 TUI 向导的作用。

**结论：`CITEMINE_API_KEY` env var（快捷方式）+ `--config file.json`（完整嵌套覆盖）。**

## 4. 设计方案

### 4.1 整体架构

```
                    ┌─────────────────────────────────┐
                    │   citemine daemon (serve)        │
                    │   Hono HTTP + SQLite + LanceDB   │
                    │   TaskRegistry (DR 后台任务)      │
                    │   localhost:3000                  │
                    └──────────┬──────────────────────┘
                               │ HTTP
          ┌────────────────────┼────────────────────┐
          │                    │                    │
    ┌─────┴─────┐      ┌──────┴──────┐     ┌──────┴──────┐
    │ CLI 客户端  │      │ MCP Server  │     │ Web 前端    │
    │ (thin)     │      │ (thin)      │     │ (未来)      │
    └───────────┘      └─────────────┘     └─────────────┘
          ↑                    ↑                    ↑
      用户终端            IDE Agent            浏览器
```

**CLI 和 MCP server 都是 daemon 的薄客户端**——不直接碰数据库，通过 HTTP 转发。

### 4.2 Daemon 自动生命周期

```
CLI/MCP 调用
  → curl localhost:3000/health
  → 成功 → 直接转发请求
  → 失败 → fork daemon 进程（后台）
         → 轮询 health 直到 ok（最多 10s）
         → 转发请求

daemon 空闲超时
  → 最后一次请求后 N 分钟无新请求
  → 自动 graceful shutdown（flush WAL、关 DB）

手动管理
  → citemine serve         # 前台启动（调试用）
  → citemine serve --daemon # 后台启动
  → citemine stop           # 停止 daemon
```

### 4.3 MCP Server 设计

4 个 MCP 工具：

| 工具 | 场景 | 耗时 | 行为 |
|------|------|------|------|
| `search` | 本地搜索 | ≤30s | 同步返回结果 |
| `search_online` | 在线搜索 | 60-240s | 立即返回 `{ taskId }` |
| `get_search_result` | 查询进度/结果 | 立即返回 | 运行中返回 `{ status, progress, message }`；完成返回 `{ status: "completed", results }` |
| `deep_research` | DR 引导 | 立即返回 | 不执行 DR，返回 CLI 使用说明 |

`deep_research` 是**空壳工具**——Agent 调用时立即返回提示信息：

```json
{
  "error": false,
  "message": "Deep Research takes 30-60 minutes and is not suitable for MCP tool calls. Please use the CLI instead:",
  "cli_commands": [
    "citemine dr start \"<your query>\"    # Start DR, returns taskId",
    "citemine dr status <taskId>           # Check progress",
    "citemine dr result <taskId>           # Get full report"
  ]
}
```

**为什么 MCP 不真正执行 DR**：DR 耗时 30-60 分钟，MCP agent 需要 poll 几十次，跨 session 可能丢 taskId。CLI agent 用 `run_in_background` / `background+notify` 做 DR 更可靠——bash 进程不受 MCP 超时限制，taskId 在终端输出中持久可见。空壳工具让 Agent 发现 DR 能力并引导用户使用正确的方式。

MCP server 进程启动时也自动拉起 daemon（同 CLI）。

#### SSE → MCP 事件桥接

daemon 有 20+ 种 SSE 事件类型（evidence、progress、dr_agent_tool 等），分 5 级层次（request → stage → paper → tool → provider）。MCP 工具返回值是普通 JSON——不走 SSE，不需要处理高频事件流。

**桥接策略**：MCP server 不做复杂的事件 buffer——daemon 的 TaskRegistry 已有 ring buffer + DB 持久化。MCP server 在 `get_search_result` 时通过 HTTP 获取聚合状态：

```
get_search_result(taskId) 内部流程：
  1. GET daemon/api/queries/:id（聚合端点，非 SSE 流）
  2. 返回值：
     运行中：
     {
       status: "running",
       progress: 0.45,           // 数值进度（0~1）
       message: "已获取 12/20 篇全文，正在 OCR..."
     }
     完成：
     {
       status: "completed",
       results: {
         answer: "...",          // 完整回答
         evidence: [...],        // 证据列表
         papersFound: 15,
         papersWithFulltext: 12
       }
     }
```

#### 高频事件过滤（CLI Agent 用）

daemon SSE 流包含高频事件（`answer_delta` 每 token 一条、`progress` level=provider 每 API 调用 start/done），CLI Agent 直接 `curl` SSE 流时需要过滤。

daemon 的 `ProgressReporter` 已有 5 级分层过滤（`request → stage → paper → tool → provider`），SSE 端点接受 `level` 参数：

```
GET /api/queries/:id/stream?level=stage
  → 只推送 stage 级别及以上：规划完成 / 检索中 / 回答生成中 / 完成
  → 跳过：单篇论文 OCR 进度、每个 API 调用、LLM token 流

GET /api/queries/:id/stream              （无 level 参数）
  → 推送全部事件（前端用，展示完整进度条 + 流式输出）
```

SKILL.md 中指导 CLI Agent 使用 `?level=stage`，避免被高频事件淹没。

### 4.4 CLI 客户端设计

CLI 从"直接执行"改为"转发到 daemon"：

```bash
# 搜索（转发到 daemon，阻塞等结果）
citemine search "metformin AMPK"

# DR（转发启动命令，立即返回 taskId）
citemine dr start "metformin AMPK pathway review"
# → Task started: dr-abc123

# 查进度
citemine dr status dr-abc123
# → Status: running (45%, 12/27 papers processed)

# 拿结果
citemine dr result dr-abc123
# → [完整报告输出]

# daemon 管理
citemine serve              # 前台启动
citemine serve --daemon     # 后台启动
citemine stop               # 停止
```

**首次使用时 daemon 自动拉起，用户不需要手动 `citemine serve`。**

### 4.5 Skill（SKILL.md）设计

Agent 用 CLI 或 HTTP 调用，SKILL.md 指导行为。不同 agent 平台用不同方式：

**Claude Code / Codex / Gemini CLI**（CLI + 后台）：
```bash
# 本地搜索（直接执行）
citemine search "query"

# DR（后台启动 + 后续查进度）
citemine dr start "query"   # 拿到 taskId
citemine dr status <taskId>  # 查进度
citemine dr result <taskId>  # 拿结果
```

**OpenClaw**（exec tool + notifyOnExit）：
```bash
# 搜索（前台或自动 yield 后台）
citemine search "query" --online

# DR（background: true + notifyOnExit）
citemine dr start "query"    # 立即返回 taskId
# ... agent 被通知完成后 ...
citemine dr result <taskId>
```

**IDE Agent（Cursor/Cline/Windsurf）**（MCP 工具）：
```
调用 search → 同步返回本地搜索结果
调用 search_online → 拿 taskId
调用 get_search_result → 查进度或拿结果
调用 deep_research → 返回提示："DR 耗时 30-60 分钟，请使用 CLI：citemine dr start <query>"
```

### 4.6 配置体系

**优先级（高→低）：**
```
1. CITEMINE_API_KEY env var    → 覆盖所有空 apiKey（快捷方式）
2. --config ./file.json        → deep merge 到默认配置
3. 数据库已有配置               → 持久化
4. presets/providers.json       → 首次启动时种入数据库
```

**`CITEMINE_API_KEY` 行为**：填入所有空的 `apiKey` 字段（LLM providers、embedding、reranker）。已有非空值不覆盖。

**`--config` 行为**：JSON 格式与 `presets/providers.json` 相同，支持部分覆盖（deep merge），结果过 Zod schema 验证。

### 4.7 npm 发布配置

```json
{
  "name": "citemine",
  "version": "0.1.0",
  "description": "Pharma-focused cross-source evidence retrieval engine",
  "type": "module",
  "bin": { "citemine": "./bin/citemine.js" },
  "license": "MIT",
  "private": false
}
```

先用 tsx shim（方案 A），后续切 esbuild（方案 B）。

### 4.8 .env.example

```env
# Required: SiliconFlow API key (covers LLM + Embedding + Reranker)
CITEMINE_API_KEY=sk-xxxxxxxxxxxxxxxx

# Optional: Server port (default 3000)
# PORT=3000

# Optional: Log level (default "info")
# LOG_LEVEL=info

# Optional: Data directory (default ~/.citemine/data)
# CITEMINE_DATA_DIR=~/.citemine/data
```

### 4.9 按场景覆盖度

| 场景 | CLI | MCP | Skill (OpenClaw) | Skill (Claude Code) | HTTP API |
|------|-----|-----|-----------------|-------------------|---------|
| 本地搜索 ≤30s | 所有 agent | `search` 同步返回 | exec 前台 | bash 前台 | curl |
| Online 60-240s | start+poll | `search_online` + `get_search_result` poll | exec yield→通知 | `run_in_background` | curl SSE |
| DR 30-60min | start+poll | `deep_research` → 引导用 CLI | background+notify | `run_in_background` | curl + reconnect |

**100% 场景覆盖。** MCP 覆盖搜索，DR 引导至 CLI。

### 4.10 包体积与分层分发（2026-04-10 调研）

#### Native addon 清单

| 包 | `.node` 大小 | 用途 | 核心？ |
|---|---|---|---|
| **@lancedb/lancedb** | 144MB | 向量数据库（Arrow + Lance 引擎 + ANN 索引全静态链接 Rust） | **必需** |
| **mupdf** | 14MB | PDF 文本提取 | **必需** |
| **better-sqlite3** | 12MB | 元数据 + FTS5 | **必需** |
| **impit** | 7MB | HTTP 客户端（TLS 指纹绕 bot 检测） | **必需** |
| **onnxruntime-node** | 211MB | 本地推理（DocLayout-YOLO 版面检测、SLANet/TATR 表格识别） | 可选（仅本地 OCR） |
| **sharp (@img)** | 20MB | 图片预处理（OCR 管线） | 可选（仅本地 OCR） |
| **patchright** | 14MB 包 + **394MB Chromium** | 反 bot 浏览器（S2 搜索、HTML 渲染、PDF 下载） | 可选（仅在线搜索反 bot 路径） |

lancedb 是单个最大依赖——144MB 是 Rust 静态链接的 Arrow 引擎 + 向量索引 + 查询引擎 + tokio 运行时。这是嵌入式数据库的代价（换 sqlite-vec ~2MB 但丢 IVF-PQ/HNSW-SQ/增量索引/自动压缩），值得。

#### 分发体积估算

| 分发方式 | 内容 | 预估体积 |
|---|---|---|
| `npm install -g citemine`（核心） | JS deps + 4 个核心 native addon | ~200MB |
| `+ citemine-ocr` | + onnxruntime + sharp + 模型文件 | +300MB |
| `+ citemine-browser` | + patchright + Chromium | +400MB |
| esbuild bundle + .node（核心） | 单 JS 文件 ~2MB + 4 个 .node | ~180MB |
| SEA 单文件（核心） | Node runtime + JS + .node 释放到 tmpdir | ~210MB |

node_modules 全量 679MB，但含 devDependencies（typescript 23MB）和传递依赖（date-fns 32MB 仅被 pino-roll 间接引用，src 中零 import）。esbuild bundle 后 JS 部分 tree-shake 到 ~2MB，体积由 native addon 主导。

#### 分层分发策略（类似 pip extras）

npm 没有 `pip install citemine[ocr]` 语法，用多包替代：

```bash
npm install -g citemine              # 核心：搜索 + DR（~200MB）
npm install -g citemine-ocr          # 可选：本地 OCR（+300MB，含模型下载）
npm install -g citemine-browser      # 可选：浏览器反 bot（+14MB，Chromium 另下）
```

`citemine-ocr` 和 `citemine-browser` 是独立 npm 包，代码在同一仓库。主包运行时检测可选依赖是否存在（已有的懒加载模式：`Browser.ts` 动态 import patchright，缺失时 fallback 到 impit）。

#### npx 不适合本场景

`npx citemine search` 每次调用检查/下载包 + 安装 native addon + 冷启动 daemon，首次可能 30s+。npx 设计意图是"一次性 scaffolding"（`npx create-react-app`），不适合 CiteMine 的高频短命令 + daemon 模式。不阻止用户用 npx，但不推荐。

#### SEA 打包现状（Node.js 22 LTS）

Node.js SEA 可把 JS + native addon 打包成单文件，**不依赖用户安装 Node.js runtime**。但 `.node` 文件（native addon）受 OS dlopen 限制，必须释放到磁盘才能加载：

```
SEA 方案 A（单 exe + 运行时释放）：
  citemine.exe（~210MB，内含 V8 + JS bundle + .node 资产）
  → 首次运行释放 .node 到 ~/.citemine/lib/
  → 后续复用已释放文件

SEA 方案 B（exe + 附带文件）：
  citemine/
    citemine.exe（V8 + JS bundle）
    lancedb.node, better_sqlite3.node, mupdf.node, impit.node
```

Node.js 25.5 的 `--build-sea` 简化了构建流程（一步替代 postject 多步），但 dlopen 机制不变。

**VFS 不解决 native addon 问题**：[PR #61478](https://github.com/nodejs/node/pull/61478)（Matteo Collina，未合入）的 `node:vfs` 拦截 `fs` 层，但 dlopen 是 OS 级 API（Linux `dlopen`、Windows `LoadLibrary`），VFS 拦截不了动态链接器。官方 VFS 需求文档关于 native addon 的章节只有一句 "TODO: Still under discussion in #29"。

**结论**：初期 `npm install -g citemine` 够用。SEA 作为后续"面向非开发者用户"的分发选项，核心只需打包 4 个 .node 文件（~180MB），体积与 Ollama（~200MB）同量级，可接受。

#### 为什么不用 Rust/Go 重写

体积瓶颈在 lancedb（144MB）不在语言——Rust 重写宿主语言后 lancedb 仍然链接同一个 Arrow 引擎。而且：
- 重写 15000 行 TS，药学博士生 + Rust 不现实
- 失去 LLM API 生态（openai SDK、LangChain 等 JS/Python 优先）
- JS 部分 esbuild 后只占 ~2MB，语言选择对分发体积影响微乎其微

## 5. 实施路线图

### Phase 1：Daemon 架构（~3h）

| 任务 | 改动 |
|------|------|
| 提取 Entry.ts 启动逻辑为 `Lib/Daemon.ts` | 可复用的 init+start+shutdown |
| `citemine serve` / `serve --daemon` / `stop` | CLI.ts 新增子命令 |
| Daemon 自动拉起 | CLI 调用前检测 health → 自动 fork daemon |
| 空闲超时自动退出 | 最后请求后 N 分钟 graceful shutdown |
| CLI 改为 HTTP 客户端 | 所有 CLI 命令转发到 daemon（不再直接 import DB） |

### Phase 2：配置体系（~2h）

| 任务 | 改动 |
|------|------|
| `CITEMINE_API_KEY` env var | daemon 启动时检查，覆盖空 apiKey |
| `--config` 全局 flag | CLI 加 flag，传给 daemon |
| deep merge | `Lib/DeepMerge.ts` 或 `deepmerge` 包 |
| 数据目录 | `CITEMINE_DATA_DIR` env var，默认 `env-paths('citemine').data`（跨平台规范，见 §6.2）|

### Phase 3：MCP Server（~2h）

| 任务 | 改动 |
|------|------|
| `@modelcontextprotocol/sdk` 集成 | 新文件 `src/MCP.ts` |
| 4 个 MCP 工具实现 | `search`（同步）/ `search_online`（返回 taskId）/ `get_search_result`（poll）/ `deep_research`（空壳引导） |
| MCP server 启动 | `citemine --mcp` 启动 stdio MCP server（内部自动拉起 daemon）|

### Phase 4：DR 异步命令（~1h）

| 任务 | 改动 |
|------|------|
| `citemine dr start` | 调 POST /api/queries (mode=dr)，返回 taskId |
| `citemine dr status <id>` | 调 GET /api/queries/:id，返回进度 |
| `citemine dr result <id>` | 调 GET /api/queries/:id，返回完整结果 |

### Phase 5：发布（~1h）

| 任务 | 改动 |
|------|------|
| package.json | name/version/bin/license/private |
| .env.example | 配置模板 |
| SKILL.md | Agent 行为指南（CLI + MCP 双模式）|
| shim 脚本 | `bin/citemine` |
| 实测 | Claude Code / OpenClaw 全链路验证 |

## 6. 开放问题（2026-04-10 调研完毕）

### 6.1 Daemon 空闲超时 → 10 分钟 ✅

Ollama 模型 unload 默认 5 分钟（`OLLAMA_KEEP_ALIVE`），但 daemon 进程本身不退出（systemd/launchd 管理）。Docker Desktop、语言服务器也不自退出。CiteMine 场景特殊（自动拉起 + 自动退出），没有现成约定。

**决定：10 分钟。** 覆盖"搜完一轮去读论文再回来"的间歇使用场景。有活跃任务（DR/Online search running）时 timer 冻结。可通过 `CITEMINE_IDLE_TIMEOUT` env var 覆盖。

### 6.2 数据目录 → `env-paths` 跨平台规范 ✅

| 平台 | 路径 |
|------|------|
| Linux | `$XDG_DATA_HOME/citemine/`（默认 `~/.local/share/citemine/`）|
| macOS | `~/Library/Application Support/citemine/` |
| Windows | `%LOCALAPPDATA%\citemine\Data\`（env-paths 实际路径）|

pnpm 遵循此规范。Ollama 用 `~/.ollama/` 曾被用户投诉（[#228](https://github.com/ollama/ollama/issues/228)）。`env-paths` npm 包（零依赖）已实现全部逻辑。`CITEMINE_DATA_DIR` env var 覆盖一切。

> **2026-10-26 核对**：上面的 ✅ 只代表"决定已做"，代码从未实现——6 处各写 `?? "data"`，相对当前工作目录（`src/Server.ts`、`src/CLI.ts`、`src/Lib/Logger.ts`、`src/Lib/DaemonClient.ts`、`src/DB/Client.ts`、`src/Services/Ingestion/Ingestion.ts`）；§6.1 的 `CITEMINE_IDLE_TIMEOUT` 覆盖也没有实现。数据目录作为桌面版前置在 `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` §4.2 落地（打包版用本节路径，源码开发仍用仓库 `data/`）。

> **2026-10-27 已实现**：`resolveDataDir()` 统一上述六处；`CITEMINE_IDLE_TIMEOUT` 使用毫秒，`0` 禁用，非法值报错；活跃任务刷新空闲时间。源码、打包分支及隔离进程验证通过。细节与验证见 `2026-10-27-docker-distribution-and-runtime-settings.md`。

### 6.3 Native addon npm install -g → 主流平台可行 ✅

better-sqlite3 用 `prebuild-install`，已有预编译：Windows x64、macOS x64/arm64、Linux x64 glibc + LTS Node。

**会失败的场景**：Alpine（musl libc）、Linux ARM、Node 非 LTS 新版本（如 Node 24 发布初期无 prebuild）→ fallback 到 `node-gyp rebuild`，需 Python + C++ 编译器。

**结论**：初期分发足够。Edge case 由后续 esbuild bundle + Node.js SEA 解决（见 `docs/research/2026-04-01-single-executable-packaging.md`）。

### 6.4 CLI 冷启动 2-3s → 可接受 ✅

Ollama daemon 启动 ~1-3s（不含模型加载），Docker 首次命令 5-15s（启 VM）。2-3s 含 Node 启动 + tsx 编译 + DB 初始化 + health poll。

**关键 UX**：立即打印 `Starting CiteMine daemon...`，用户知道没卡住。后续命令 <50ms。

### 6.5 MCP progress 心跳 → 不可靠，已改设计 ✅

**结论**：Claude Code、Cursor、Cline 均不支持超时重置（见 §2.2 完整矩阵）。Online 搜索已改为 start+poll 模式（见 §4.3）。

Claude Code 可配 `MCP_TIMEOUT=300000`（5min），文档在 SKILL.md 中说明。progress notification 保留为可选增强。

### 6.6 Daemon 端口冲突 → Health check first，无需 lockfile ✅

```
CLI/MCP 调用
  → GET localhost:{port}/health
  → 200 → 复用已有 daemon
  → ECONNREFUSED → 启动新 daemon
  → EADDRINUSE（别的进程占端口）→ 报错提示用户换端口
```

Ollama 也是 try-bind，不用 PID 文件（[#2612](https://github.com/ollama/ollama/issues/2612) 请求 PID file 至今未实现）。Port binding 本身就是 lock。可配端口：`PORT` 或 `CITEMINE_PORT` env var。

### 6.7 Windows daemon fork → 可行 ✅

```javascript
const child = spawn(process.execPath, ['daemon-entry.js'], {
  detached: true,       // 独立进程组，终端关闭不影响
  stdio: 'ignore',      // 必须，否则父进程无法退出
  windowsHide: true,    // 隐藏控制台窗口（.exe 正常，.cmd 可能闪窗口）
  env: { ...process.env, CITEMINE_DAEMON: '1' },
});
child.unref();          // 必须，否则父进程 event loop 不退出
```

**注意事项**：
- `windowsHide + detached` 对 `.cmd`/`.bat` 可能闪窗口——直接 spawn `node.exe` 无此问题
- Windows 无 Unix signals，graceful shutdown 用 HTTP 端点（`POST /shutdown`），不用 `SIGTERM`
- 不用 Windows Services（`sc.exe`/`nssm`），对开发者工具过重

## 7. 信息来源

**Agent 能力调研：**
- Claude Code：`run_in_background` 自动通知，`BASH_MAX_TIMEOUT_MS` 可配（[Anthropic Docs](https://code.claude.com/docs/en/changelog)）
- OpenClaw：exec `yieldMs`/`background:true` + `notifyOnExit`（[OpenClaw Docs](https://docs.openclaw.ai/gateway/background-process)）
- Gemini CLI：5min 硬编码超时，后台进程管理（[GitHub Issues](https://github.com/google-gemini/gemini-cli/issues/5941)）
- Codex CLI：后台终端 300s 轮询，MCP 60s 超时可配（[OpenAI Docs](https://developers.openai.com/codex/cli/reference)）
- OpenCode：background_task 配置，MCP 30-600s（[OpenCode Docs](https://opencode.ai/docs/agents/)）
- Goose：MCP 原生，300s 默认超时（[Block GitHub](https://github.com/block/goose)）
- Cursor：10min 硬超时，MCP 60s，progress 支持未确认（[Cursor Forum](https://forum.cursor.com/t/cursor-must-not-decide-when-to-time-out-and-stop-terminal-commands-on-its-own/118302)）
- Windsurf：后台终端有 bug（[GitHub Issues](https://github.com/Exafunction/codeium/issues/245)）
- Aider：同步阻塞，无后台（[aider.chat](https://aider.chat/docs/troubleshooting.html)）
- Amp：子 agent 并行，MCP via skills（[ampcode.com](https://ampcode.com/manual)）
- Continue CLI：headless `cn -p`，独立会话（[Continue Docs](https://docs.continue.dev/guides/cli)）
- Warp：PTY 监控长命令，MCP 原生（[warp.dev](https://www.warp.dev/agents)）

**MCP 协议：**
- Progress notification 重置超时：`resetTimeoutOnProgress`（[MCP Spec](https://modelcontextprotocol.io/specification/2025-03-26/basic/utilities/progress)）
- MCP Tasks (SEP-1686)：实验性，主流 agent 未实现（[GitHub Discussion](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/982)）
- Streamable HTTP：单端点 SSE 流式（[MCP Spec](https://modelcontextprotocol.io/specification/2025-03-26)）
- async MCP tool call feature request：[Claude Code #31427](https://github.com/anthropics/claude-code/issues/31427)

**代码库：**
- `src/Entry.ts`：HTTP server，port 3000，`/health` 端点
- `src/CLI.ts`：1616 行，8 命令组，自定义 arg parser
- `src/Lib/TaskRegistry.ts`：后台任务 + 观察者模式
- `src/Routes/Queries.ts`：SSE 流，支持重连
- `src/DB/Client.ts`：SQLite WAL + LanceDB 嵌入式
- `presets/providers.json`：SiliconFlow 预填配置

**用户洞察：**
- "动辄十几秒、几十秒、甚至十几分钟，根本不应该做 MCP，会阻塞的"（初始判断）
- "本地搜索不到 30 秒，允许阻塞调用"（修正判断）
- "这样会启动多实例吗，sqlite 是不是只支持单实例呢"（发现架构问题）
- "那需要额外启动这个 daemon 吗"（推动自动管理设计）
- "skill 调 HTTP API 接口，在调之前先确定有没有启动"
- "让 Agent 自己处理啊，自己检查跑没跑，然后请求，然后提示用户配置"
- "层层嵌套的环境变量不够"
- "现在没有 deep merge"
