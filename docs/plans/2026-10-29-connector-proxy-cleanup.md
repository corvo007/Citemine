# 通用机构代理配置与连接器打包

状态：2026-10-30 实现完成，连接器 0.4.2；离线验证通过，本机浏览器重新加载与真实论文获取尚未验收。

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
- [ ] 在本机重新加载扩展，核对版本与保存配置并进行一次真实全文获取；旧 HTTP 集成脚本的基线失败单独核对，详见上文验证边界。

## 验收要求

- 按 `background.js` 的真实脚本顺序加载全部产物后，`CiteMineCore.unproxyHostname` 等调用接口仍完整，文章匹配与 PDF 解析可正常执行。
- 核对出版社直连、未配置代理、配置不同机构代理、显式代理 URL、IEEE viewer、T&F / SAGE PDF 链接；原站成功不回退，显式代理不重复包装，取消与身份不匹配仍终止。
- 跑现有连接器验证脚本并补充必要的加载顺序 / 多机构场景，随后在浏览器重新加载扩展并验证一次真实获取；区分离线脚本通过和浏览器实测结果。
- 清理后重新搜索运行源码与 bundle，确认没有京大专用路由残留，生成产物与源码保持一致。
