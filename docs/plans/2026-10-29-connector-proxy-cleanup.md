# 通用机构代理配置与连接器打包

状态：2026-11-01 验收通过，已归档。0.4.4 已加载、已存配置核对，用机构会话真实获取 ScienceDirect 全文并入库可检索；旧 HTTP 集成脚本 31/31（`docs/reports/2026-11-01-feature-acceptance.md`）。下文 10-31 的「尚未验收」按原日期理解。

## 2026-10-31 审查修复（0.4.3）

代码审查确认 0.4.2 的三处缺陷，已按根因修复：

- **0.4.1 保存值升级路径**：0.4.1 保存原始输入（如 `https://ezproxy.u.edu/login?url=`），用不了就静默跳过；0.4.2 在 `acquirePaper` 的回退里调用会抛错的 `normalizeProxyHost`，出版社的真实错误被「请填写机构的 EZproxy 域名…」替换，弹窗摘要还把无效值当作已配置显示。现在 core 提供不抛错的 `parseProxyHost`，worker 的 `proxySettings()` 统一读取：登录前缀取其域名，其他无效值视为未配置并返回 `invalid`。`processTask` 每个任务取一次设置快照（`task.proxyHost`），获取路径不再校验或抛错，原始错误照常上报。弹窗改为经 worker 读取设置，无效时显示「已保存的值无效」、标红输入并展开「机构访问」；重新保存或清空后恢复。存储中的旧值在用户重新保存前保留，读取时规范化（不在读取时回写，避免与弹窗保存竞争）。
- **连字符还原**：EZproxy 主机名代理把 `.` 编码为 `-`、字面 `-` 编码为 `--`。原解码把每个 `-` 都换成 `.`（`www-thieme--connect-de` → `www.thieme..connect.de`）。扩展 `connectorCore.js` 与后端 `src/Lib/EzProxy.ts` 两份同步改为 `--` → `-`、`-` → `.`；未启用 HttpsHyphens 的点分形式（`www.thieme-connect.de.<proxy>`）原样保留。两处注释互指，`scripts/test-browser-connector.ts` 新增两份实现逐例比对。
- **自建 EZproxy 与端口**：解码原先只认 `*.idm.oclc.org`，配置自建域名（如 `ezproxy.u.edu`）后，ScienceDirect / IEEE / T&F / SAGE 规则识别不了 `www-sciencedirect-com.ezproxy.u.edu`。现在 `unproxyHostname(hostname, proxyHost)` 也剥离已配置的域名后缀（忽略端口），并经 `normalizePdfUrl`、`sameArticleUrl` / `matchesArticle`（读 `task.proxyHost`）、`parseArticle`、`parseIeeePdfViewer`、页面 `readArticle`、`fetchPdf`（改为 options 参数）贯通；HTML 回执增加可选 `proxyHost`，后端 `receiptSchema` 校验后传给 `extractBrowserHtml`，解码后去掉代理端口再比对出版社 origin。端口逐段核对后放开：保存值为 `host[:port]`（默认 443 省略），登录 URL 带端口，显式代理 URL 判断按主机名不再重复包装，会话请求头的 DNR `regexFilter` 改用 `URL.host` 以匹配带端口的地址。按端口代理（proxy-by-port）仍不解码。

验证（均为离线，未启动守护进程或浏览器）：

- `node --test scripts/test-connector-direct.mjs scripts/test-connector-proxy.mjs scripts/test-connector-session.mjs`：50 / 50 通过。新增：旧值登录前缀回退、无效旧值经 `processTask` 上报原始错误、弹窗无效态与修复、`--` 还原与点分形式、自建域名（含 / 不含 `:2443`）下 ScienceDirect / IEEE / T&F 规则、经自建代理登录 → IEEE viewer → PDF 上传及回执 `proxyHost`、带端口显式代理不嵌套、端口合法性。把新测试放到 0.4.2 源码上跑，13 项失败，确认能捕获上述缺陷。
- 代理相关检查拆到 `scripts/test-connector-proxy.mjs`，共享 worker 夹具放 `scripts/connector-test-worker.mjs`，使 `test-connector-direct.mjs` 回到 600 行以内；README 回归命令已加入新文件。
- `node --experimental-test-module-mocks --import tsx --test scripts/test-browser-connector.ts scripts/test-browser-pdf-dedup.ts scripts/test-body-presence.ts scripts/test-html-body.ts`：23 / 31 通过，失败的 8 项与修改前基线相同（修改前 22 / 30，见下文验证边界），新增的双实现比对通过。
- 临时脚本（未提交）用独立数据目录调用 `extractBrowserHtml`：自建代理带 / 不带端口时，回执带 `proxyHost` 即通过身份比对，不带则拒绝；OCLC 照常通过；路径不同仍拒绝。
- `yarn -s typecheck:backend`、`yarn -s lint`、JavaScript 语法检查、`git diff --check` 通过；`node scripts/build-connector.mjs` 重建 `htmlParser.js`（修改前重建无差异，构建可复现）。

剩余：后端改动需重新构建并重启 `dist/citemine.js` 才生效；本机扩展重新加载到 0.4.3、核对已保存的代理值（尤其 0.4.1 遗留值的显示）并做一次真实获取（含自建代理机构，如有）仍待验收；旧 HTTP 集成脚本的 8 项基线失败未处理（11-01 已修，见下节）。

## 2026-11-01 旧 HTTP 集成脚本修复（验收缺陷 #35）

`scripts/test-browser-connector.ts` 失败 9 项（`docs/reports/2026-11-01-feature-acceptance.md` #35），都是脚本过期，运行时检查未改：

- Host / Origin 拒绝：脚本单独挂载连接器路由，而真实守护进程的 Host / Origin 检查在 `App.ts` 应用层（`Lib/LocalServerSecurity.ts`）。现在所有请求经同一中间件、挂在 `/api/browser-connector` 下发出（扩展 Origin 的放行也依赖这个前缀），另补一条恶意 Origin 用例。
- 入库各项：临时数据目录没有建表，`resolveMetadataByDoi` 读设置失败（`no such table: settings`），且会联网查 Crossref / OpenAlex。现在把这个登记机构查询换成桩（与入库管线一样），并断言它拿到 DOI 与任务的取消信号、查到的字段并入入库输入而页面标题优先。
- `libraryId`：5dda62d 起导入必须给出目标库，测试请求补上，并断言缺库的请求被拒。

README 的七脚本命令 81 / 81 通过（原基线本脚本 22 / 31）。

**经代理读到的文章存出版社 URL（11-01 第三轮验收 N19）**：扩展回执的 `articleUrl` 是浏览器实际打开的地址，经机构 EZproxy 时是代理主机名；后端原样存为论文的 `landing_page_url`（HTML 全文还存作 `file_location`），写入 Zotero 的 `url` 因此是机构代理地址。现在 `Bridge` 接收回执时用 `Lib/EzProxy.unproxyUrl`（原 `Html.ts` 私有的 `publisherUrl`，与身份比对同一套解码）换回出版社 URL，PDF 与 HTML 两条路径都只存这个；扩展不变。`scripts/test-browser-connector.ts` 补一例自建代理带端口的回执，17 / 17 通过。已存的代理地址不回填。

## 本轮决定与实现

用户 10-30 要求改成可配置，并明确保留通用规则。机构域名从配置读取；出版社识别、代理域名还原、PDF 链接转换继续复用，不删除通用能力。

- 设置由扩展负责：代理请求及登录会话都在浏览器中，沿用 `chrome.storage.local.proxyHost`，本体不重复存一份。弹窗增加独立「机构访问」区域、保存按钮、结果反馈和输入校验；支持域名或 HTTPS 根地址，规范化后保存，留空关闭自动回退，保留原有已保存值。CiteMine 本体设置中的连接器说明指向该入口，并纠正旧的获取顺序说明。
- IEEE 文章 / viewer、ScienceDirect HTML 解析复用通用 OCLC EZproxy 域名还原；T&F / SAGE 等已有规则保留。配置的登录域名按 `/login?qurl=` 路由；OCLC 域名可自动还原，其他代理 URL 格式未新增自动解码支持。
- parser 不再重复打包和初始化 core；重新构建 `htmlParser.js`，保留 worker 的单一 core。页面检查先向 tab 的隔离执行环境注入同一个 core，再运行读取函数，修复原先跨执行环境引用不到 helper 的问题。
- 当前说明去掉固定京大回退假设；测试使用通用机构及不同学校样例。历史报告保留原始验收证据。

## 验证与边界

- 扩展直连 / 配置 / 弹窗 / 会话检查合计 42 项通过（`node --test scripts/test-connector-direct.mjs scripts/test-connector-session.mjs`），含 manifest 真实脚本加载顺序、单一 core、多机构 IEEE / T&F / SAGE、独立 tab 执行环境、设置保存 / 重开 / 非法输入 / 清空、原站优先 / 配置回退 / 不嵌套代理、取消与身份检查。弹窗检查使用 JSDOM 和实际 worker 消息处理器。
- `yarn typecheck`、`yarn lint`、`yarn build:frontend`、JavaScript 语法检查和 `git diff --check` 通过；运行源码、生成 bundle 与连接器脚本中已无京大域名硬编码。
- 扩大运行原 README 的六脚本命令时，旧 `scripts/test-browser-connector.ts` 出现 8 项失败（Host 拒绝断言、入库 fixture / pipeline 断言及父用例）。从修改前 HEAD 原样取出该脚本、连接同一后端源码复测，出现相同失败；本轮未修改后端运行代码，未将整组标为通过。
- 浏览器工具的 URL 策略拒绝访问 `edge://extensions`；未绕过限制，未修改本机扩展配置、重新加载扩展或进行真实订阅论文下载。后续在已安装的扩展上重新加载到 0.4.2，核对保存配置并验证真实获取。

## 10-29 的问题证据（修复前）

本地 `main` 的连接器 manifest 为 0.4.1。代理入口已配置化，但部分解析逻辑和分发 bundle 没有完成迁移，可能使源码与扩展实际运行行为不一致。

- `background.js` 的 `config()` / `accessUrl()` / `acquirePaper()` 从 `chrome.storage.local.proxyHost` 读取代理域名；留空不自动发起机构代理回退，没有京大默认地址。`popup.html` / `popup.js` 已提供保存入口。
- `articleParser.mjs` 的 `parseArticle()` 与 `parseIeeePdfViewer()` 仍显式匹配 `ieeexplore-ieee-org.kyoto-u.idm.oclc.org`。
- `connectorCore.js` 与后端 `src/Lib/EzProxy.ts` 已使用通用 OCLC EZproxy 域名还原；`src/Services/BrowserConnector/Html.ts` 已调用后者。
- `htmlParser.js` 仍内嵌旧版 core：文章 URL 匹配、T&F / SAGE PDF 路由识别含京大域名。`articleParser.mjs` 导入 `connectorCore.js`，构建器将其一起打入 bundle；`background.js` 按 `connectorCore.js` → `htmlParser.js` → `publisherSession.js` → `saveFeedback.js` 加载。
- 按前两个脚本的顺序在 Node VM 中执行已复现：`CiteMineCore.unproxyHostname` 从 `function` 变为 `undefined`，旧 bundle 覆盖了新版全局对象。实际浏览器报错与影响范围尚未实测。
- 连接器 README 仍有“自动 Kyoto fallback”“失败后调用 Kyoto login URL”的旧行为说明；历史报告和测试也含京大样例，需按用途核对。
- 浏览器当前安装路径、扩展版本及已保存的 `proxyHost` 尚未核对；上述结论针对本地源码与随仓库分发的 bundle。

## 实施状态与下一步

- [x] 将 IEEE 文章和 PDF viewer 的域名判断统一到已有通用代理还原能力，覆盖出版社原域名及不同机构的 OCLC EZproxy 域名。
- [x] 核对 core 的打包与全局初始化方式，消除源码 / bundle 行为分叉；用 `node scripts/build-connector.mjs` 同步 `htmlParser.js` 及依赖声明，不直接手改压缩产物。
- [x] 全局搜索京大域名与固定后缀长度等旧假设，清理运行路径中的机构专用逻辑；测试改用通用机构样例并覆盖多机构，历史验收记录保留原证据，标明过期行为说明。
- [x] 独立扩展「机构访问」设置，加入规范化、校验、保存反馈；更新 README 与本体设置说明，明确代理由用户配置、留空跳过。
- [x] 10-31 审查修复：0.4.1 保存值读取不再掩盖获取错误、`--` 连字符还原、自建 EZproxy 域名与端口（见上文「2026-10-31 审查修复」）。
- [ ] 在本机重新加载扩展（0.4.3），核对版本与保存配置并进行一次真实全文获取；旧 HTTP 集成脚本的基线失败单独核对，详见上文验证边界。

## 验收要求

- 按 `background.js` 的真实脚本顺序加载全部产物后，`CiteMineCore.unproxyHostname` 等调用接口仍完整，文章匹配与 PDF 解析可正常执行。
- 核对出版社直连、未配置代理、配置不同机构代理、显式代理 URL、IEEE viewer、T&F / SAGE PDF 链接；原站成功不回退，显式代理不重复包装，取消与身份不匹配仍终止。
- 跑现有连接器验证脚本并补充必要的加载顺序 / 多机构场景，随后在浏览器重新加载扩展并验证一次真实获取；区分离线脚本通过和浏览器实测结果。
- 清理后重新搜索运行源码与 bundle，确认没有京大专用路由残留，生成产物与源码保持一致。
