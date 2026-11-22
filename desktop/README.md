# CiteMine 桌面壳

Electron 只负责窗口，通过自带 SEA 的 `serve --daemon --json` 复用后端。壳内没有数据库或原生模块，无需 Electron ABI 重编。页面由后端同源托管。

## 开发、打包和测试

在仓库根目录执行：

```sh
yarn setup:desktop         # 安装独立 desktop 依赖
yarn build:sea             # 准备最新后端与前端
yarn dev:desktop           # 启动开发壳，加载上一步的 SEA 页面
yarn typecheck:desktop
yarn lint:desktop
yarn build:desktop         # 重新构建 SEA，再打包当前平台安装包
yarn build:desktop:dir     # 只生成应用目录，便于调试
yarn test:desktop          # 实际启动已打包的应用，隔离端口 / 数据 / Chromium 配置
```

开发壳不会使用 Vite 热更新；修改后端或页面后重跑 `yarn build:sea`。`CITEMINE_DESKTOP_SEA_DIR` 可为开发壳指定已有 SEA 目录；打包版始终用内部运行时。

产物在 `release-desktop/`：macOS arm64 为 DMG + ZIP，Windows x64 为 NSIS，Linux x64 为 AppImage。CI 复用同一轮 SEA 构建。macOS 为 ad-hoc 签名，未公证；Windows 未签名。自动更新是计划中的下一阶段，本批不包含更新下载或安装。

## 安装与运行

macOS 打开 DMG，将 CiteMine 拖入 Applications，再双击启动。需要允许首次运行时，在系统设置的「隐私与安全性」中选择「仍要打开」，参见 [Apple 说明](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac)。Windows 运行安装程序，SmartScreen 提示「Windows 已保护你的电脑」时点「更多信息 → 仍要运行」。Linux 给 AppImage 可执行权限后打开；AppImage 要 FUSE 2，Ubuntu 22.04 起默认不装，先运行 `sudo apt install libfuse2t64`（Ubuntu 24.04；22.04 为 `libfuse2`），否则双击后没有任何窗口，它会每次启动都在后台把约 2 GB 解压到 /tmp。

首次启动使用系统应用数据目录，macOS 为 `~/Library/Application Support/citemine`。可通过 `CITEMINE_DATA_DIR` 覆盖。启动时先读取该资料库的 `daemon.port` 并验证服务身份。没有可复用的服务时，优先尝试 `CITEMINE_PORT`（或 `PORT`）指定的端口，默认 3000。端口被其他程序或另一份资料库使用时，后台服务由系统分配空闲端口，并记录实际端口供桌面版、CLI 和 MCP 发现。前台 `serve --port` 保持固定端口。

已有同一构建、同数据目录的后端会直接复用。另一发布构建的后端在空闲时自动停止并换成自带版本，有任务运行时提示等待任务完成。开发版或无法确认兼容性的旧服务会提示先关闭对应服务再重试。

每份资料库在初始化前通过 `daemon.lock` 的 SQLite 独占事务取得服务所有权，同时启动的客户端会连接到取得所有权的服务。操作系统在进程退出或崩溃时释放锁。外部程序持有数据库写锁时，启动提示资料库被占用及其位置。原生菜单跟随页面语言（页面切换时经 `src/preload.cts` 通知壳）；共享启动层与启动失败弹窗尚未接入 i18n，错误提示、进度和弹窗默认英文。前端保留现有中英文 i18next。失败弹窗提供 `View Logs`，完整命令和技术诊断写入应用日志目录的 `startup.log`。

macOS 关闭窗口仍留在 Dock，点击 Dock 重开；退出壳只停止页面心跳，后台任务继续，后端默认空闲十分钟后退出。Windows / Linux 关闭最后一个窗口会退出壳，后端规则相同。窗口开着时后端退出（空闲、崩溃或睡眠）：页面加载失败或电脑唤醒时，壳会重新拉起后端并刷新页面；自动恢复失败时用「视图 → 重新加载」重试。`CITEMINE_IDLE_TIMEOUT` 可覆盖空闲毫秒数。

## 打包布局与验证范围

SEA、`node_modules` 及资源都在 `extraResources`，位于 asar 外。桌面包将 SEA 资源放在 `citemine/assets`，由启动环境的 `CITEMINE_RESOURCES_DIR` 指向；这是为了避免 macOS 把带 `resources` 目录的命令行工具误识别为 bundle。原生依赖单独映射复制，保留内部相对链接。

Smoke 验证真实应用的启动、CLI 共用后端、窗口隔离与 sandbox、单实例、剪贴板写权限、外链路由、macOS 关窗重开、退出后 CLI 继续工作及空闲退出。测试拦截系统浏览器调用，避免实际打开外部网站。另有真实 HTTP / 进程验证覆盖端口冲突、不同资料库并行运行、失效端口记录、并发启动、重复服务拒绝、SQLite 写锁及崩溃恢复。

macOS 本机构建与应用启动已验证；Windows / Linux 安装器及首次运行提示、Safari 下载隔离标记的完整首次安装流程仍需在对应环境验收。
