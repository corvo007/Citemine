# Docker 分发、运行目录与 Zotero 配置

日期：2026-10-27。状态：代码已实现；本机 HTTP 与进程验证通过，Docker 镜像验证进行中。

## 范围与原因

Docker 提供单用户本机分发，复用桌面版的后端托管前端，不依赖 Electron。检索与文本处理 native 迁移保持独立评估。当前只提供 Linux amd64 / CPU；不包含账户系统、多租户或公网服务。

## 运行目录与生命周期

- `Lib/Paths.ts` 的 `resolveDataDir()` 是唯一解析入口：非空 `CITEMINE_DATA_DIR`（相对路径转绝对路径）→ 打包 / SEA 使用 `env-paths("citemine", { suffix: "" }).data` → 源码开发使用仓库 `data/`。
- Windows 的实际 env-paths 路径为 `%LOCALAPPDATA%/citemine/Data`；macOS 为 `~/Library/Application Support/citemine`；Linux 为 `$XDG_DATA_HOME/citemine` 或 `~/.local/share/citemine`。
- CLI、MCP 守护进程发现、数据库、日志、入库清理统一使用该入口。CLI `serve --data-dir` 在导入数据库前设置环境变量。直接调用 `startServer({dataDir})` 时，若与数据库初始化目录不一致则立即报错，避免数据分裂。
- 守护进程默认空闲 600000 ms 后退出；`CITEMINE_IDLE_TIMEOUT` 为非负整数毫秒，`0` 禁用，非法值报错。显式 `idleTimeoutMs` 优先；前台 `serve` 与开发服务始终传 `0`。任务运行期间持续刷新活动时间，完成后留出空闲窗口。
- 不自动搬迁旧数据库。已有便携目录可继续通过 `CITEMINE_DATA_DIR` 指定。

## 托管与访问边界

- `scripts/stage-frontend.mjs` 将已构建的 `frontend/dist` 复制进两种打包方式的 `resources/frontend`；缺少前端构建时报错。SEA CI 同步构建前端。
- 同一后端提供静态文件及 SPA 回退；`/api` 与 `/api/*` 未命中保持 JSON 404；缺失 assets 也返回 404。哈希资源长缓存，页面不缓存。
- 页面每两分钟请求 `/health`，卸载清理定时器。健康检查包含 `status/service/version`，CLI / MCP 不再把任意 HTTP 200 当作 CiteMine。
- 默认绑定 `127.0.0.1`；`CITEMINE_HOST=0.0.0.0` 用于容器。`CITEMINE_ALLOWED_HOSTS` 是逗号分隔的额外主机名，可带端口。默认允许 localhost / 127.0.0.1 / ::1。
- 全局 Host / Origin 检查覆盖设置、上传、shutdown；跨站写入被拒绝，JSON 路由拒绝非 JSON Content-Type。连接器保留配对及 token + extension Origin 校验。
- Host / Origin 检查不承担登录鉴权。HTTP 服务仍只面向可信单用户环境。

## Zotero 设置完整接入

前端「设置 → Zotero」、`POST /api/settings/zotero`、CLI `settings set zotero ...` 使用同一份持久化设置：

- `baseUrl`：HTTP(S) 地址，统一用于本地 API 与 Debug Bridge；移除末尾斜杠，拒绝 URL 凭据、查询参数和 fragment。
- `bbtToken`：Debug Bridge 连接 token，以密码输入框编辑；导出默认读取。CLI `--token` / `CITEMINE_BBT_TOKEN` 可覆盖单次导出。
- `timeoutMs`：请求超时，默认 30000 ms。
- `pathMappings`：`[{zoteroPath,citeminePath}]`，两端填写绝对目录。按最长完整目录前缀匹配；Windows 源盘符路径忽略大小写。导入附件转换到 CiteMine 路径，导出 PDF 链接反向转换到 Zotero 路径。目录需要先实际挂载或共享。

「测试」使用当前表单值且不保存，分别检查本地 API 与 Debug Bridge。读取 API 未启用时测试失败；未填 token 时 Bridge 显示未配置。

所有字段进入预设；应用预设时「保留凭据」保留当前 token。旧设置自动补默认值。`serve --config` 可包含 `zotero`；启动环境变量 `CITEMINE_ZOTERO_URL` / `CITEMINE_BBT_TOKEN` 写入配置，适用于容器部署。

Zotero 需启用 `extensions.zotero.httpServer.localAPI.enabled`；导出仍通过现有 Debug Bridge 插件及 `extensions.zotero.debug-bridge.token`。容器修改地址不替代 Zotero 自身的网络监听限制，连接测试以实际可达结果为准。
