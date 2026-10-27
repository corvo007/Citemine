# Electron 薄壳实现与验证

日期：2026-10-28。范围：桌面版计划阶段 2，macOS arm64 本机验证；阶段 3 自动更新未实施。

## 实现与原因

- `desktop/` 为独立 TypeScript / Electron 项目，不加载后端模块；直接执行应用内 SEA，避免 Electron 原生 ABI 重编与第二份数据库。
- CLI `serve --daemon --json` 返回 `{port, version, dataDir}`。复用前校验健康检查中的服务身份、数据目录和版本。版本错配通过 `/shutdown/idle` 请求重启；该路由遇到运行任务返回 409，旧服务不支持此路由时也不强行停止。
- macOS 关窗保留 Dock，重开时再次连接后端；退出壳不停止后端。Windows / Linux 最后一个窗口关闭时退出壳。
- 主窗口及本源文档子窗口启用 sandbox、contextIsolation，关闭 Node integration / webview。外部 HTTP(S) 链接交给系统浏览器，任意协议不能开新窗口；文档窗口保留主界面。仅本源允许剪贴板写权限。
- `electron-builder` 生成 DMG + ZIP、NSIS、AppImage；macOS 整包 ad-hoc 签名、不公证。CI 复用同一轮 SEA 构建，并增加实际桌面 smoke；本批未运行远程 CI。

打包过程中实际发现并修复两类问题：

1. macOS 会把带 `resources` 的 SEA 目录视为 bundle，导致签名把 README 当作未签名子组件。桌面资源映射到 `citemine/assets` 并传 `CITEMINE_RESOURCES_DIR`；依赖目录显式单独复制，避免被打包器遗漏。
2. Node `cpSync` 默认把依赖内部相对链接转成开发机绝对路径，导致整包严格签名拒绝。SEA 与便携包均改为保留相对链接；验证所有链接存在且不逃出应用目录。

## 实际验证

| 项目 | 结果 |
| --- | --- |
| 类型与静态检查 | 前端、后端、desktop typecheck；两组 lint；112 项前端测试；脚本语法与 diff 检查通过 |
| JSON 启动 / 服务复用 | 真实 CLI 拉起后端，重复启动复用同一端口文件；已有 CLI 服务可供壳复用 |
| 版本与端口保护 | HTTP mock 验证旧版本空闲时更换为当前后端；忙碌、非 CiteMine 服务和不同数据目录均拒绝且不停止原服务 |
| 运行任务保护 | 真实 HTTP + TaskRegistry 后台任务：运行时 `/shutdown/idle` 为 409；任务结束后为 200 并退出 |
| 启动失败 | 不兼容端口触发原生错误对话框调用，包含日志位置；没有留下空白应用窗口 |
| 只读 DMG | 校验并只读挂载最终安装包，从镜像内 `.app` 启动；数据和 Chromium 配置写入镜像外的隔离目录 |
| 窗口行为 | 单实例、页面加载、设置路由、隔离与 sandbox、本源文档子窗口、剪贴板写权限、外链调用、file URL 拒绝通过 |
| PDF 子窗口 | 以仓库样例 PDF 作为 HTTP 测试响应，真实 Chromium PDF viewer 显示两页文档；主 CiteMine 页面保留，截图核对通过 |
| 生命周期 | macOS 关窗后重开复用热后端；退出壳后 CLI 仍可用；缩短空闲超时后自然退出并删除端口文件 |
| 签名与依赖 | 最终 DMG 内 `.app` 的 `codesign --verify --deep --strict` 通过；没有指向开发机目录的链接 |
| 独立 CLI 回归 | SEA 和自带 Node 便携包在仓库外解压后，CLI → HTTP → MCP 23 工具回环通过 |

桌面 smoke 由 `yarn test:desktop [应用可执行文件]` 复现，端口、数据、Chromium 配置全部隔离；默认测试已打包目录。Linux CI 用 `xvfb-run -a yarn test:desktop`。测试拦截系统浏览器调用，不实际访问外站，也不改写用户剪贴板。

## 产物与剩余验收

本机产物：`release-desktop/CiteMine-0.1.0-mac-arm64.dmg` 与同名 ZIP；均含 SEA、前端、原生依赖和 OCR 模型，使用者不需安装 Node 或 Docker。开发入口和首次安装说明见 `desktop/README.md`。

Windows / Linux 安装与 SmartScreen、Safari 下载后隔离标记及 Gatekeeper 的完整首次安装流程仍待对应环境实测。当前本机测试覆盖直接构建产物和只读 DMG，不能据此宣称这些分发信任流程已通过。自动更新、更新下载与安装保留为阶段 3。
