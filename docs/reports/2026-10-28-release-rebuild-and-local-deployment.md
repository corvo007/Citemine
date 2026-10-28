# 分发产物重建与本地部署更新

日期：2026-10-28。用户要求：重新打包各产物、提交推送、更新本地部署。应用代码与宿主打包输入为 `30336cb`（包含 `a6c977b` 的历史快照和笔记滚动修复）；Docker 另包含 `c838a64` 的构建上下文排除规则。本报告提交仅增加部署记录。应用版本保持 `0.1.0`。

## 重建范围

使用现有命令 `yarn build:portable`、`yarn build:desktop`（包含 SEA）、`yarn build:docker`，生成当前平台可构建的各类产物。便携包步骤同时刷新 `frontend/dist` 和后端 `dist`。

| 产物 | 仓库本地产物路径 | SHA-256 |
| --- | --- | --- |
| macOS arm64 自带 Node 便携包 | `release/citemine-darwin-arm64.tar.gz` | `90889a84eac33f751a7e80271b2aaf4dbbbd87fc0dd814d22cae1e83c8805d88` |
| macOS arm64 SEA | `release-sea/citemine-darwin-arm64.tar.gz` | `3e563ab9694bb0de0de0c21a4e48e806cf68c04cf4de2049ad9916a564db776c` |
| Electron DMG | `release-desktop/CiteMine-0.1.0-mac-arm64.dmg` | `0cbfcea8846437b445ad6c8ce6ef3eb2331c2bfb95bfa07cd9a877df4521d226` |
| Electron ZIP | `release-desktop/CiteMine-0.1.0-mac-arm64.zip` | `ad064acbf07a746a0d311287617e88c1f0efa79f772e4bd044abb3cc8c2b433a` |
| Linux amd64 Docker 归档 | 聊天输出 `发布产物-20261028/citemine-docker-linux-amd64.tar.gz` | `04e7ac40e7de4866ad8bcbeb2487b7b97b7167e7e1b7e41b2be07b9b21e91dbf` |

四种宿主构建目录的前端入口逐字节一致，正式页面资源为 `index-ktw1ndoc.js`。大型产物按既有 `.gitignore` 留在本地，不提交二进制。聊天输出目录保留归档和校验清单。

Docker 镜像为 `citemine:local` / `citemine:20261028-c838a64`，身份为 `sha256:61b4f94eb75d217fd2363985c261fd94359c27a00bb5e1ec67aa47420816b650`。镜像前端入口与宿主构建逐字节一致。独立临时容器 / 卷通过身份、前端与 SPA、API 404、跨源拒绝、原生 PDF 提取及重建后设置持久化检查，测试资源已清理。导出归档经 `docker load -i` 回环成功，两个标签和镜像身份均保持。

初次 Docker 构建在 12GiB Colima 虚拟磁盘上复制模型时遇到 ENOSPC。`.dockerignore` 漏排约 1.6GB 的 `release-desktop/`，本轮已补齐，上下文从 1.67GB 降为 195MB。重建成功，未删除用户镜像或数据卷，也未扩大虚拟磁盘。

## 验证

- 前后端及 desktop 类型检查、两组 lint、119 项前端测试通过。
- SEA、便携包分别从归档解压到仓库外，通过自带运行时 CLI → HTTP → MCP 23 工具回环。
- 最终 DMG 校验后只读挂载，应用严格深度签名检查通过；直接从镜像内启动，通过后端拉起与复用、渲染隔离、单实例、权限与链接处理、文档子窗口、macOS 关窗重开、退出壳后 CLI 可用、后端空闲退出检查。结束后卸载镜像。

## 本地部署

- 更新前确认没有运行中的研究任务，使用 SQLite backup API 保存一致备份到聊天工作目录 `work/repackage-20261028/app-before.db`。
- 通过 `/shutdown/idle` 请求退出，停止旧开发监听进程；3000 改为运行新构建的 `dist/citemine.js serve`，5173 重新启动 Vite 调试入口。两端均监听 `0.0.0.0`，沿用原数据目录和已有 Host 白名单。
- `3000` 直接提供前端及 API，`5173` 的代理健康检查正常。首页与 `/search`、`/settings`、真实 `/dr/:id` 路由均通过；HTTP 返回的 HTML 和主 JS 与构建文件逐字节相等，LAN Host 请求正常。
- 真实研究历史传输为 `query_snapshot` + `done` 两条外层事件，快照保留 2,541 条内部事件。Safari 打开正式 3000 页面，显示完成状态、2,158 条时间线及报告。
- 切换前后全部 SQLite 表记录数相同（论文 2,247、查询 169），设置整行哈希相同；日常全局 `citemine library list` 成功，CLI 路径已指向本轮更新的 `dist`。
- 运行进程信息与检查证据留在聊天工作目录 `work/lan-dev/runtime.json`、`work/repackage-20261028/deployment-validation.json` 和 `work/commands/repackage-*.log`。

当前访问：`http://127.0.0.1:3000`；本轮 LAN 地址 `http://192.168.151.24:3000`。调试页面保留在相同主机的 `5173` 端口。

Windows / Linux 桌面安装包没有在这台 Mac 上跨平台构建；远程 CI 与首次下载信任流程沿用原有待验收范围。本轮未新建 GitHub Release，也未上传二进制到仓库。
