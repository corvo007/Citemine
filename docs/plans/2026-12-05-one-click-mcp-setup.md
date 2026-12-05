# 桌面版与 CLI 一键配置 MCP

状态：12-05 记入待办，未排期。用户提出在桌面版与 CLI 里帮用户把 CiteMine 的 MCP 写进本机 AI 助手的配置，做法参照 Magpie 等应用，不另行设计。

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
