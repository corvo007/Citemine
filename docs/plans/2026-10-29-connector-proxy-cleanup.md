# 连接器京大代理残留与打包清理

状态：下一步待做（用户 2026-10-29 指定）；本次仅记录问题与清理范围，尚未修改运行代码。

## 原因与当前证据

本地 `main` 的连接器 manifest 为 0.4.1。代理入口已配置化，但部分解析逻辑和分发 bundle 没有完成迁移，可能使源码与扩展实际运行行为不一致。

- `background.js` 的 `config()` / `accessUrl()` / `acquirePaper()` 从 `chrome.storage.local.proxyHost` 读取代理域名；留空不自动发起机构代理回退，没有京大默认地址。`popup.html` / `popup.js` 已提供保存入口。
- `articleParser.mjs` 的 `parseArticle()` 与 `parseIeeePdfViewer()` 仍显式匹配 `ieeexplore-ieee-org.kyoto-u.idm.oclc.org`。
- `connectorCore.js` 与后端 `src/Lib/EzProxy.ts` 已使用通用 OCLC EZproxy 域名还原；`src/Services/BrowserConnector/Html.ts` 已调用后者。
- `htmlParser.js` 仍内嵌旧版 core：文章 URL 匹配、T&F / SAGE PDF 路由识别含京大域名。`articleParser.mjs` 导入 `connectorCore.js`，构建器将其一起打入 bundle；`background.js` 按 `connectorCore.js` → `htmlParser.js` → `publisherSession.js` → `saveFeedback.js` 加载。
- 按前两个脚本的顺序在 Node VM 中执行已复现：`CiteMineCore.unproxyHostname` 从 `function` 变为 `undefined`，旧 bundle 覆盖了新版全局对象。实际浏览器报错与影响范围尚未实测。
- 连接器 README 仍有“自动 Kyoto fallback”“失败后调用 Kyoto login URL”的旧行为说明；历史报告和测试也含京大样例，需按用途核对。
- 浏览器当前安装路径、扩展版本及已保存的 `proxyHost` 尚未核对；上述结论针对本地源码与随仓库分发的 bundle。

## 下一步与清理范围

- [ ] 将 IEEE 文章和 PDF viewer 的域名判断统一到已有通用代理还原能力，覆盖出版社原域名及不同机构的 OCLC EZproxy 域名。
- [ ] 核对 core 的打包与全局初始化方式，消除源码 / bundle 行为分叉；用 `node scripts/build-connector.mjs` 同步 `htmlParser.js` 及依赖声明，不直接手改压缩产物。
- [ ] 全局搜索京大域名与固定后缀长度等旧假设，清理运行路径中的机构专用逻辑；测试改用通用机构样例并覆盖多机构，历史验收记录保留原证据，标明过期行为说明。
- [ ] 更新 README 当前配置与回退流程，明确代理由用户配置、留空跳过；核对已安装扩展版本与保存配置，更新并重新加载后再确认实际生效。

## 验收要求

- 按 `background.js` 的真实脚本顺序加载全部产物后，`CiteMineCore.unproxyHostname` 等调用接口仍完整，文章匹配与 PDF 解析可正常执行。
- 核对出版社直连、未配置代理、配置不同机构代理、显式代理 URL、IEEE viewer、T&F / SAGE PDF 链接；原站成功不回退，显式代理不重复包装，取消与身份不匹配仍终止。
- 跑现有连接器验证脚本并补充必要的加载顺序 / 多机构场景，随后在浏览器重新加载扩展并验证一次真实获取；区分离线脚本通过和浏览器实测结果。
- 清理后重新搜索运行源码与 bundle，确认没有京大专用路由残留，生成产物与源码保持一致。
