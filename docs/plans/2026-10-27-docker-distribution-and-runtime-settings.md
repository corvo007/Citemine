# Docker 分发、运行目录与 Zotero 配置

日期：2026-10-27。状态：已实现并通过本机 HTTP、进程、SEA 与 Docker 容器验证。

## 范围与原因

Docker 提供单用户本机分发，复用桌面版的后端托管前端，不依赖 Electron。检索与文本处理 native 迁移保持独立评估。当前只提供 Linux amd64 / CPU；不包含账户系统、多租户或公网服务。

## 运行目录与生命周期

- `Lib/Paths.ts` 的 `resolveDataDir()` 是唯一解析入口：非空 `CITEMINE_DATA_DIR`（相对路径转绝对路径）→ 正式发行（`__CITEMINE_RELEASE__`：便携包、Docker 镜像、SEA、桌面版）使用 `env-paths("citemine", { suffix: "" }).data` → 开发（tsx 源码，及 MCP 运行的仓库 `dist/citemine.js`）使用仓库 `data/`。
- 10-31 修正（用户 10-31：MCP 是开发模式，用项目目录；正式版用系统目录）：10-27 把仓库 `dist/` 也当成打包版，`.mcp.json` 拉起的 MCP 因而请求系统目录，与仓库 `data/` 上的守护进程不一致而启动失败，`yarn start` 则打开空库。现在 `scripts/build.mjs` 默认构建开发 bundle 到 `dist/`；`--release` 构建发行 bundle 到 `dist-release/`（`scripts/package.mjs` 与 Docker 使用），`build-sea.mjs` 同样标记为发行版，打包不再覆盖开发用的 `dist/`。
- Windows 的实际 env-paths 路径为 `%LOCALAPPDATA%/citemine/Data`；macOS 为 `~/Library/Application Support/citemine`；Linux 为 `$XDG_DATA_HOME/citemine` 或 `~/.local/share/citemine`。
- CLI、MCP 守护进程发现、数据库、日志、入库清理统一使用该入口。CLI `serve --data-dir` 在导入数据库前设置环境变量。直接调用 `startServer({dataDir})` 时，若与数据库初始化目录不一致则立即报错，避免数据分裂。
- 守护进程默认空闲 600000 ms 后退出；`CITEMINE_IDLE_TIMEOUT` 为非负整数毫秒，`0` 禁用，非法值报错。显式 `idleTimeoutMs` 优先；前台 `serve` 与开发服务始终传 `0`。任务运行期间持续刷新活动时间，完成后留出空闲窗口。系统睡眠期间进程不运行而墙钟照走：空闲检查比计划迟到超过一个检查间隔（且至少 10 s）即视为唤醒，重新开始空闲计时（`Lib/IdleClock.ts`）。
- 不自动搬迁旧数据库。已有便携目录可继续通过 `CITEMINE_DATA_DIR` 指定。

## 托管与访问边界

- `scripts/stage-frontend.mjs` 将已构建的 `frontend/dist` 复制进两种打包方式的 `resources/frontend`；缺少前端构建时报错。SEA CI 同步构建前端。
- 同一后端提供静态文件及 SPA 回退；`/api` 与 `/api/*` 未命中保持 JSON 404；缺失 assets 也返回 404。存在的哈希资源长缓存，页面与缺失资源的 404 都是 `no-cache`。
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

所有字段进入预设；应用预设时「保留凭据」保留当前 token。旧设置自动补默认值。`serve --config` 可包含 `zotero`，与 embedding / reranker 一样合并到当前设置，文件里未写的字段保留；启动环境变量 `CITEMINE_ZOTERO_URL` / `CITEMINE_BBT_TOKEN` 用于容器部署，只作初始值：

- 空值或空白视为未设置，不覆盖、不报错。
- 每次启动把变量与上次启动时的值比较（以 SHA-256 记在 `settings.applied_env`，token 不另存明文）。新设置或值改变时写入配置；未变时不动配置，界面「设置 → Zotero」的修改在重启后保留，直到环境变量本身改变。
- 删除变量会清除记录，之后再设回同一值会重新写入；「重置设置」同样清除记录，下次启动重新写入。
- 非空但非法的地址在启动时报错，错误信息指明变量名。

Zotero 需启用 `extensions.zotero.httpServer.localAPI.enabled`；导出仍通过现有 Debug Bridge 插件及 `extensions.zotero.debug-bridge.token`。Zotero 本地服务只监听 `127.0.0.1:23119`，并对 Host 头不是 `localhost` / `127.0.0.1` / `[::1]` 的请求回 400（它的 DNS rebinding 防护，`server.js`，没有开关）；CiteMine 的 Zotero 客户端每个请求都带 `Host: 127.0.0.1:<端口>`（11-09），所以用别的名字到达也能通过，能否到达取决于容器引擎是否把该名字转到宿主机回环。

## Docker 使用

```sh
docker compose up -d --build
# 浏览器打开 http://127.0.0.1:3000，在引导页配置 provider
docker compose logs -f
docker compose down
```

命名卷 `citemine-data` 保存全部状态，重建容器保留；`down -v` 会删除数据，不作为常规停止命令。

镜像复用已发布的 Linux 原生包（SQLite 的 Node 22 ABI 产物及 docext），并在打包时验证原生 API 版本（现为 v6），保持本仓库 wrapper 与原生接口一致。构建使用 Ubuntu 24.04 匹配原生包的 glibc 基线，Node.js 来自官方 Node 22 镜像；运行阶段仅保留应用、Node、原生依赖与资源。

12-05 起镜像不带本地模型：首次打开引导页或第一次解析 PDF 时下载到 `/data/models`（与桌面版同一套代码，`docs/plans/2026-12-05-local-models-first-use-download.md`），存在数据卷里，重建容器不再下载。构建不再需要 `git lfs pull`，仓库里也已没有模型文件（12-05 移除 Git LFS）。服务器不能访问 Hugging Face 时，把模型目录挂进容器并设 `CITEMINE_MODELS_DIR`，或设 `HF_ENDPOINT` 指向镜像站。

容器前台运行 `serve`，持续运行；默认 CPU / 非 root 用户（UID 10001）。内部监听 `0.0.0.0:3000`，Compose 仅映射宿主机 `127.0.0.1:3000`。

> **端口只发布到 127.0.0.1。** 容器内必须监听 `0.0.0.0`，能否被局域网访问取决于端口映射。`docker run -p 3000:3000` 会发布到宿主机所有网卡，同一网络的任何人都能读 `GET /api/settings`（含 API key 明文）、调用写接口：Host / Origin 检查只防浏览器里的 DNS rebinding，直接发请求可以伪造 `Host: localhost`，而且服务没有登录鉴权。不用 Compose 时写成：
>
> ```sh
> docker run -d --name citemine -p 127.0.0.1:3000:3000 -v citemine-data:/data citemine:local
> ```
>
> 需要从其他设备访问时，用 SSH 隧道或自带鉴权的反向代理，不要直接发布端口；`CITEMINE_ALLOWED_HOSTS` 只放行主机名，不是访问控制。Compose 可从环境或本地 `.env` 传入上述四个 `CITEMINE_*` 配置；Zotero 两项按上文「只作初始值」规则写入，未提供或留空不覆盖界面保存值。

宿主机 Zotero 填 `http://host.docker.internal:23119`：Colima 把它解析到 192.168.5.2 并转到宿主机回环，11-09 实测连接与读集合通过；Docker Desktop 同样转发到宿主机（未实测）。原生 Linux Docker 的 `host-gateway` 指向 docker0 网桥，到不了只听回环的 Zotero，要用 `network_mode: host` 并填 `http://127.0.0.1:23119`（未实测）。Zotero 在另一台电脑上（远程服务器部署）时连不到：反向 SSH 隧道能读元数据，但附件是 Zotero 那台电脑上的文件路径，容器读不到。附件导入需把 Zotero 附件目录只读挂载进容器，并填写路径映射。导出 PDF 链接还需将 CiteMine 数据卷换成宿主机目录绑定挂载，并增加数据目录的反向映射，让 Zotero 能访问该 PDF；默认命名卷的内部路径无法直接被宿主机 Zotero 读取。

Linux 上换成绑定挂载前，先把宿主机目录交给容器用户（UID / GID 10001），否则容器写不进 `/data`、启动即失败；Docker Desktop（macOS / Windows）的文件共享会转换权限，一般不需要这一步：

```sh
mkdir -p ./citemine-data
sudo chown -R 10001:10001 ./citemine-data
# compose.yaml：volumes 改为 - ./citemine-data:/data
# 或：docker run ... -v "$PWD/citemine-data:/data" citemine:local
```

验证命令：`docker compose config --quiet`、`docker build --platform linux/amd64 -t citemine:local .`、`node scripts/smoke-docker.mjs citemine:local`。Smoke 使用独立临时容器 / 卷，检查托管、API 边界、原生加载及重建后配置持久化，结束后清理自身测试资源。GitHub Actions 的 `docker-smoke` 工作流执行同样检查，不发布镜像。

## 2026-10-27 验证记录

| 验证 | 结果 |
| --- | --- |
| 后端 typecheck / 全仓 lint / 前端 build | 通过 |
| 前端测试 | 37 个文件、112 项通过，含地址与密码输入、Bridge 失败区分、测试与保存相同配置 |
| 数据目录与超时 | 不同 cwd 下源码默认目录一致；打包 / SEA 编译分支系统目录一致；环境覆盖、禁用、非法值及隔离数据库落点通过 |
| 源码守护进程 | 从无项目 cwd 自动拉起成功，tsx loader 与 tsconfig 按仓库位置解析 |
| 真实 HTTP 进程 | 首页与 SPA 路由、静态缓存、API / 缺失资源 404、Host / Origin 与简单请求防护、JSON 415 通过 |
| Zotero（HTTP mock）| 配置、正误 token 连接测试、默认 token 导出、导出 PDF 路径转换、预设保存 / 保留凭据 / 完整恢复、重启保留通过；未写 Zotero 真实条目 |
| Zotero（现有本机配置，只读）| 读取既有 token 后，本地 API 与 Debug Bridge ping 均通过，未持久化或输出 token 值 |
| Windows 附件 | `file:///C:/...` 重定向映射为本机目录读取；盘符路径大小写、目录边界、导出反向映射通过 |
| macOS arm64 SEA | 使用官方独立 Node 运行时构建、签名与归档成功；自带运行时的 CLI → HTTP → MCP 23 工具回环通过 |
| Docker 安装 | Homebrew 安装 CLI / Compose / Buildx / Colima；4 CPU / 4 GiB、VZ + Rosetta；hello-world 成功 |
| Docker 镜像 | Linux amd64 构建成功（Mac 的 VZ + Rosetta 运行）；页面 / SPA、API 404、跨源拒绝、原生 API v4 与样例 PDF 提取、移除并重建容器后设置保留通过；临时容器与卷已清理 |

SEA 构建应使用独立 Node 二进制；Homebrew 的 Node 可链接外部 libnode，复制一个启动文件不足以得到独立运行时。下述 package 命令已自动选择独立运行时。打包脚本确保复制后的可执行文件可写，供 postject 注入。

## 2026-10-27：Zotero 设置样式校正

按用户反馈，将 Zotero 从「系统」移到「检索与入库」，使用文献库图标；附件路径映射隐藏浏览器原生三角标记，统一为应用的 Lucide 箭头、圆角卡片、悬停及展开分隔线。保留原生键盘展开 / 收起及配置编辑行为。前端构建、相关测试与 lint 通过，浏览器核对分类与展开状态；同步更新 dist、SEA 发布包与本机 Docker 镜像中的前端资源。

## 2026-10-28：统一开发与构建命令

根目录 `package.json` 提供完整入口，中英文 README 同步说明：

| 用途 | 命令 |
| --- | --- |
| 安装前后端依赖 | `yarn setup` |
| 联合开发 / 独立前端 / 独立后端 | `yarn dev`（`dev:all`）、`dev:frontend`、`dev:backend` |
| 完整构建 / 单独前端 / 单独后端 | `yarn build`、`build:frontend`、`build:backend` |
| Docker / SEA / 自带 Node 便携包 | `yarn build:docker`、`build:sea`、`build:portable` |
| 运行构建结果 / 源码 CLI | `yarn start`、`yarn cli` |
| 类型检查 / lint / 前端测试 / Docker smoke | `yarn typecheck`、`lint`、`test:frontend`、`test:docker` |
| 容器启动 / 停止 / 日志 | `yarn docker:up`、`docker:down`、`docker:logs` |

`build` 将前端构建并托管于 `dist/resources/frontend`；`build:backend` 无需前端构建，仅产生 API / CLI / MCP。`build:check` 先检查前后端类型再完整构建。`package` 默认 SEA；`package:sea` / `package:portable` 与对应 `build:*` 等价并归档。12-05 起所有构建都不带本地模型，`--no-models` / `--with-models` 开关已删。

开发端口支持 `CITEMINE_PORT` / `VITE_PORT`，Vite 的 `/api` 与 `/health` 代理跟随 `CITEMINE_PORT`（12-08 起不再读通用的 `PORT`）。联合开发使用进程组管理，Ctrl+C 或任一子进程退出时停止另一端；端口冲突不会静默换端口。

打包入口检测 Homebrew 等共享 libnode 的 Node，自动从 nodejs.org 下载同版本、同平台、同架构的独立运行时，校验 SHA-256 后缓存到 `node_modules/.cache/citemine-node`。可用 `CITEMINE_NODE_BINARY` 指定独立运行时；启动打包前检查平台、架构和原生模块 ABI 一致。

本机验证：独立前端 / 后端及联合启动、自定义端口与健康检查代理、联合停止和端口冲突退出通过；后端独立构建与完整构建、`yarn start` 页面和 API 通过。Homebrew Node 自动获取独立 Node 24.22.0 后，两类完整归档均通过仓库外 CLI → HTTP → MCP 23 工具回环。前后端 typecheck、lint、112 项前端测试及脚本语法检查通过；Docker 命令转发和 Compose 配置通过，本次未重复构建镜像。

## 2026-10-31：运行时与分发修复

代码审查发现的问题，均已修复：

- **Zotero 环境变量**：此前 `!= null` 把空字符串当作已设置，`.env` 中 `CITEMINE_ZOTERO_URL=` 让 Zod 校验失败、`serve` 退出、容器反复重启，`CITEMINE_BBT_TOKEN=` 每次启动清空界面保存的 token；设置了值时又每次启动覆盖界面修改，形成两个事实来源。现在空值等于未设置，并按「只作初始值」规则写入（见「Zotero 设置完整接入」）。CLI `zotero export` 读取 `CITEMINE_BBT_TOKEN` 的同一空值问题一并修正。
- **`serve --config` 的 `zotero` 块**：此前直接替换整份 Zotero 设置，`{"zotero":{"baseUrl":…}}` 会清空 token 与路径映射；现在先与当前设置合并再校验。配置文件改为 Zod 解析，去掉 `as Record<string, unknown>`。
- **睡眠后空闲退出**：空闲检查只比较 `Date.now()` 与最后一次请求，整夜睡眠后醒来约 30 s 内就退出，早于页面 120 s 的心跳，窗口开着守护进程却没了。现在检查迟到（挂起）计作活动并记 info 日志；超时与检查间隔数值不变，`0` 时不再创建空转计时器。
- **缺失资源的缓存头**：缺失的 `/assets/x-hash.js` 返回 404 时带着一年的 `immutable` 缓存头，浏览器可能长期记住这个 404；现在只给实际存在的文件发长缓存头。
- **Docker 文档补充**：未改 API。补充 `docker run -p 3000:3000` 会把含明文 key 的设置接口暴露给局域网的警告与 `-p 127.0.0.1:3000:3000` 写法；补充 Linux 绑定挂载前 `chown 10001:10001` 的步骤（原文只说换成绑定挂载，容器以 UID 10001 运行，直接换会写不进去）。

## 2026-11-09：容器连宿主机 Zotero

用户问远程部署时 Zotero 能否接入，查 Zotero 10.0.8 源码发现上文推荐的 `host.docker.internal` 本身就过不了 Zotero 的 Host 头检查：10-27 的容器验证用的是 HTTP mock，真实 Zotero 只在本机直连测过，没有覆盖这条路径。修法是 `Providers/Zotero/Client.ts` 的全部请求（读 API、连接探测、附件、Debug Bridge）统一经 `zoteroHttp` 发出、带回环 Host 头；impit 按给定值发送 Host（本机回显服务确认）。

| 验证（Colima，`citemine:local` 11-01 镜像，`CITEMINE_ZOTERO_URL=http://host.docker.internal:23119`） | 结果 |
| --- | --- |
| alpine 容器直连，不改 Host | 400 Bad Request |
| 同上，`Host: 127.0.0.1:23119` | 200，返回 `Zotero-Server-ID` |
| 镜像原有代码：`/api/zotero` status / collections | `available: false`；collections 报「Zotero is not running」 |
| 挂载修复后的 release bundle：同上 | `available: true`；返回集合列表 |
| 本机守护进程（修复后，直连 localhost） | `available: true`、`bridgeAvailable: true`，57 个集合 |

未测：附件导入（要挂载附件目录与路径映射，与本次修复无关）、Docker Desktop、原生 Linux Docker。连接失败时界面原来只说「Zotero is not running」，看不出是被 Host 检查拒绝，这次排查因此要读 Zotero 源码；同日改为显示原因：连接探测返回失败原因（原先 `catch` 后返回 false），状态接口带 `error` / `bridgeError`，Zotero 面板、设置页「测试」与 CLI `zotero status` 显示它们。实测四种情况：没有服务监听（「No answer from Zotero at …: Failed to connect to the server.」）、本地 API 关闭（模拟服务 403「Local API is not enabled」）、地址指向别的服务（404）、Debug Bridge token 错（401 invalid bearer token）。
