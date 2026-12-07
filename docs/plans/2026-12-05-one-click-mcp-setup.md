# 桌面版与 CLI 一键配置 MCP

状态：12-06 已实施并经 3 轮 RBD 深度审计加固与验证通过（Windows MSIX 与 Linux 实机尚未手测）。

## 12-06 实施与 RBD 审计加固记录

对照 `yetone/magpie`（MIT）、`farion1231/cc-switch`、`neondatabase/add-mcp`、`jlowin/fastmcp` 与 `zed-industries/zed` 源码及官方文档落地以下能力：

1. **支持 10 家主流 AI 助手**（`src/Types/McpSetup.ts`、`src/Lib/Mcp/Setup.ts`）：
   - Claude Code（`~/.claude.json`，支持 `CLAUDE_CONFIG_DIR`）
   - Claude Desktop（macOS / Linux 支持 `XDG_CONFIG_HOME` / Windows 经典版与 MSIX/Store 虚拟化路径 `Packages/Claude_*/LocalCache/Roaming/Claude`、`AnthropicPBC.Claude_*`）
   - Codex（`~/.codex/config.toml`，支持 `CODEX_HOME`，`smol-toml` 校验 + 多行字符串状态机 + 保留用户自定义字段）
   - OpenCode（支持 `OPENCODE_CONFIG`、`OPENCODE_CONFIG_DIR`、`XDG_CONFIG_HOME`、`opencode.jsonc` 及 V1 `mcp.<name>` / V2 `mcp.servers.<name>` 双布局）
   - Cursor（`~/.cursor/mcp.json`）
   - Gemini CLI（`~/.gemini/settings.json`，支持 `GEMINI_CLI_HOME`）
   - Antigravity（`~/.gemini/config/mcp_config.json`，兼容 0 字节文件）
   - Zed（`~/.config/zed/settings.json` / `%APPDATA%\Zed\settings.json`，支持 `FLATPAK_XDG_CONFIG_HOME`、`XDG_CONFIG_HOME`，键 `context_servers`，保护扩展自管条目为 `conflict`）
   - VS Code（`Code/User/mcp.json`，顶层键 `servers`）
   - Windsurf（`~/.codeium/windsurf/mcp_config.json`）
2. **文件写入与并发安全**（`src/Lib/Fs/AtomicWrite.ts`、`src/Lib/Mcp/ConfigFile.ts`）：
   - `jsonc-parser` 无损手术式编辑（保留注释/缩进/键序，处理纯注释文件、重复键、单键尾逗号删除 `{ , }`）；UTF-8 BOM 与 CRLF 保留。
   - 悬空 symlink 链式解析（`lstat` + `readlink`）、硬链接原地安全写、权限保留（新建 `~/.claude.json` 设 `0o600`）、写后 `fsyncSync`、Windows `EPERM`/`EBUSY`/`EACCES` 退避重试与失败 `.tmp` 清理。
   - 备份集中存放于 `<installDir>/mcp-backups/<clientId>/`（`0o700` 目录、`0o600` 文件、毫秒+序号防撞、保留最近 20 份轮转）。
   - Claude Code 异步非阻塞 `<realpath>.lock` 目录锁（不阻塞事件循环，2 s 续期、10 s 过期接管）。
   - `outdated` 更新仅替换传输字段，保留用户手动添加的 `env` / `tool_timeout_sec` / `disabledTools`；`uninstall` 同样拦截 `conflict`。
   - 拦截 macOS `/AppTranslocation/` 与 `/Volumes/` 临时路径，跳过自动同步。
3. **入口与验证**：
   - CLI（`src/Entry.ts`、`src/CLI/Mcp.ts`）：`citemine mcp`（无子命令）或 `citemine --mcp` 启动 stdio 服务；新增 `citemine mcp status`、`citemine mcp install [clients...] [--force]`、`citemine mcp uninstall [clients...] [--force]`、`citemine mcp json`。
   - API（`src/Routes/Daemon.ts`）：`GET /api/daemon/mcp-clients`、`POST /api/daemon/mcp-clients`，远程/容器/临时路径返回 `available: false` 与 403；本机 SEA 启动自动静默同步 `outdated` 路径（`src/Server.ts`）。
   - UI（`frontend/src/Features/Mcp/McpClientsPanel.tsx`、`frontend/src/Pages/Settings/SectionsMcp.tsx`）：支持自动监测、单行部分写入、顶部「全部一键配置（N）」批量写入、复制标准 JSON 兜底、冲突二次确认及 `compact` 引导复用模式。
   - 验证：`yarn typecheck` / `yarn typecheck:desktop`、`yarn lint` / `yarn lint:desktop`、`yarn test:frontend`（82 文件 338 测试，含 `McpClientsPanel.test.tsx` 3/3）、`yarn test:desktop` 冒烟，以及 10 家助手边界脚本 + 本机 `tsx src/Entry.ts mcp status` 全部通过。

## 为什么

- 现在只能手填：README「融入现有科研工作流」一节给出 `mcpServers` 片段，`command` 要填 `citemine` 可执行文件的绝对路径。桌面版的可执行文件在安装包内部（macOS 为 `CiteMine.app/Contents/Resources/citemine/citemine`，见 `desktop/src/backend.ts`），一般用户找不到这个路径。
- 各家助手的配置文件位置与格式各不相同，手填容易出错。
- 新手引导的「AI 助手」一步已把它列为候选（`docs/plans/2026-11-30-onboarding-redesign.md`「对到 CiteMine」表）。

## Magpie 的做法（本机 12-05 实际配置）

Magpie 把自己的 `magpie-memory` 直接写进各助手的用户级配置，`command` 为应用包内可执行文件的绝对路径，参数为子命令：

| 助手 | 配置文件 | 写入内容 |
|---|---|---|
| Claude Code | `~/.claude.json` | `mcpServers.magpie-memory = { type: "stdio", command, args }` |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` | `mcpServers.magpie-memory = { command, args }` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.magpie-memory]`，`command`、`args` |
| OpenCode | `~/.config/opencode/opencode.json` | `mcp.magpie-memory = { type: "local", command: [路径, ...参数], enabled: true }` |

另外：
- 本机 `opencode.json` 旁有 `opencode.json.backup-20261123-180608`，写入前先备份原文件。
- Magpie 可执行文件里还出现 Antigravity（`mcp_config.json`）、Zed（`context_servers`）、CodeBuddy（`.codebuddy.json`）等格式；Cursor（`~/.cursor/mcp.json`）本机未安装，无实例。

CiteMine 对应写入 `command = <citemine 可执行文件绝对路径>`、`args = ["mcp"]`，名字用 `citemine`。

## 实施时注意

1. **CLI 子命令名**：`src/Entry.ts` 里 `process.argv[2] === "mcp"` 即进入 MCP 服务，`citemine mcp install` 会被当成启动 MCP。新命令要换名字，或先改这条分流规则。
2. **路径来源**：CLI 用自身可执行文件路径；桌面版用安装包内的 SEA 路径。应用移动位置或 Windows 改安装目录后路径失效，是否在每次启动时核对并改写，实施时定。
3. **只改自己那一项**：用标准库解析 JSON 与 TOML，保留其余内容，写前备份；已有同名 `citemine` 项且内容不同时先问用户。Claude Code 与 Codex 有各自的 `mcp add` 命令，装了的话是否优先调用，实施时定。
4. **只在本机做**：远程部署时守护进程在另一台机器上（`docs/plans/2026-11-23-multi-device-sync-design.md`），不能替用户写本机配置，入口不显示。
5. **入口**：桌面版放设置页，引导重做时并入「AI 助手」一步；探测本机已装的助手，逐个勾选写入。

## 下一步

用户排期后按上表实现前四家，Cursor 等装上后按其官方文档补齐。
