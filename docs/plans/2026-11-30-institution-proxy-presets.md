# 机构代理预设：支持更多学校

状态：12-06 实施完成并完成离线验证（扩展 v0.5.0）；剩余用户登录中国药科大学 WebVPN 后对 Nature / Springer / Wiley 进行真机全文获取验收。

## 为什么

- **现状只认 EZproxy**：扩展「机构访问」只有一个手填的 EZproxy 域名（`chrome.storage.local.proxyHost`），自动回退只会拼 `https://{host}/login?qurl=`（`extensions/citemine-connector/background.js` 的 `accessUrl()`），反向还原也只认 EZproxy 主机名形式（`connectorCore.js` 与 `src/Lib/Acquisition/EzProxy.ts` 的 `unproxyHostname`）。来历见 `2026-10-29-connector-proxy-cleanup.md`。
- **国内高校多用 WebVPN（网瑞达 wengine），不用 EZproxy**（`2026-04-24-browser-download-design.md` §2.4、§3.1）；用户所在的中国药科大学就是 `webvpn.cpu.edu.cn`。这些学校的用户在校外时，自动回退用不上，只能手动打开代理页面再保存。
- **普通研究生不知道自己学校的代理地址**（同上 §3.1）：按校名选学校比手填域名合适。
- **与已有决定不冲突**：04-24 与 05-05 否掉的是在后端重写 WebVPN URL、自己带 cookie 发请求（`docs/research/2026-05-05-scansci-pdf-borrowing-list.md` §3.5；Agentero 在这条路上连锁修补，见 `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §3.1）。这里仍由扩展用浏览器会话请求，只是自动回退时多认几种代理 URL 格式，session-agnostic 的抽象不变。04-24 的 PoC v4 就是在扩展里拼 WebVPN URL 拿到 Nature / Springer / Wiley 的 PDF（设计文档 §2.6）。

## 怎么做：照抄两个项目

两个项目都是 MIT 许可（11-30 查 GitHub）。照抄的数据和代码要在 `extensions/citemine-connector/THIRD_PARTY.md` 里保留原版权声明。

1. **学校清单**：[`lcandy2/webvpn-converter`](https://github.com/lcandy2/webvpn-converter) 的 `data/webvpn.json`，覆盖 22 省 138 所高校，格式为 `{省: {校名: {host, crypto_key?, crypto_iv?}}}`。其中 57 所写明 key / iv，8 所不是默认的 `wrdvpnisthebest!`，没写的按默认值处理。加密与解密照抄 `src/app/_libs/url-convert.ts`：AES-128-CFB（segment 16 字节，原项目用 `aes-js`），host 先补 `0` 到 16 的倍数再加密，结果为 `hex(IV) + 密文 hex 的前 2×len(host) 位`，URL 为 `https://{webvpn host}/{protocol}/{加密 host}{path}`，非默认端口写成 `{protocol}-{port}`。WebCrypto 不支持 AES-CFB，扩展里直接打包 `aes-js`（MIT）；后端用 Node `crypto` 的 `aes-128-cfb`。
2. **代理类型与预设格式**：[`poco-ai/Agentero`](https://github.com/poco-ai/Agentero) 的 `crates/agentero-core/src/features/paper/import/institution_proxy/`：
   - `kind.rs`：`ezproxy`（`/login?url=`）、`wengine`、`subdomain`（北大医学部 Astraeus：目标 host 的 `.` 换成 `-` 再接 `-{port}` 作网关子域名，首跳经网关重定向换 token）、`auto`（按入口特征判断）；
   - `presets.json`：8 所，每条有 `id`、`prefix`、`kind`、`protocolVerifiedAt`、`subscriptionVerified`，北大另有 `loginPath`、`campusProbe`；
   - `rewrite.rs`（三种重写）、`detect.rs`（用户填自定义地址时判断类型）。
3. **合并**：学校以 webvpn-converter 的 138 所为准；Agentero 补 `subdomain` 类型和北大的登录路径；EZproxy 学校仍走自定义域名。保留 Agentero 区分「URL 格式验证过」与「订阅验证过」两个字段的做法。

## 改哪些地方

- **扩展弹窗「机构访问」**：按校名搜索选学校，保留「自定义 EZproxy 域名」。存储从字符串 `proxyHost` 改为带类型的配置（类型、host，wengine 另带 key / iv）；旧的字符串值读取时按 `ezproxy` 处理，读取不抛错、不回写（0.4.1 → 0.4.3 的升级教训，见 `2026-10-29-connector-proxy-cleanup.md`）。
- **`accessUrl()` 按类型重写**：ezproxy 照旧，wengine 加密 host，subdomain 按 Astraeus 规则；仍只对 `PROXY_PUBLISHERS` 里的出版商回退。
- **反向还原**：`connectorCore.js` 与 `src/Lib/Acquisition/EzProxy.ts` 两份实现同步加 wengine 解密与 subdomain 还原。文章身份比对、PDF 链接规范化、`Bridge` 存出版社 URL 都依赖它。回执里的 `proxyHost` 改为带类型的配置，后端 `Services/BrowserConnector/Bridge.ts` 的 `receiptSchema` 与 `Html.ts` 跟着改；`scripts/test-browser-connector.ts` 的两份实现逐例比对加 wengine 与 subdomain 样例。
- **改完 grep 全部 `proxyHost` 与 `unproxy` 使用点**：扩展、后端、`scripts/test-connector-*.mjs`、连接器 README、`frontend/src/Lib/I18n/Settings.ts` 里的连接器说明。

## 边界与风险

- **预设覆盖不了的系统**（Agentero `#848` 正文与 11-09 补充的未登录入口指纹，均未用账号实测）：

  | 学校 / 系统 | 是什么 | 对 CiteMine 意味着什么 |
  | --- | --- | --- |
  | 清华 Eproxy（`eproxy.lib.tsinghua.edu.cn`） | 图书馆自建的 OpenURL 网关：前端 `/reader/`，接口 `/openurl`、`/openurl2/3/5`、`/openurlCheck`、`/sso`。按 DOI / 刊名卷期查馆藏再给访问路径，不是按公式改写 URL，名字像 EZproxy 但协议无关 | 没有可套用的改写公式；要支持只能另写「先查 OpenURL 再跳转」的适配 |
  | 北大 iSecSP（`arrayvpn.pku.edu.cn`，Array Networks） | 官方用法是客户端「全网模式」：全部流量走校园网 IP。另有网页路径式 `/prx/000/http/{明文 host}/{path}`，cookie 为 `ANbookmark`，能否下出版社 PDF 未知 | 连上客户端后扩展现有的直连就带校园网 IP，不需要预设；`/prx/` 是明文路径改写，登录实测可用的话可作为第四种类型 |
  | 南大 `vpn.nju.edu.cn`、哈工大 `ivpn.hit.edu.cn`（深信服 aTrust） | 零信任，以客户端隧道为主；网页方式只开放管理员逐个发布的资源。深信服社区 2021 年帖子说 aTrust 不支持全网 WebVPN，替代办法是学校为每个站点配泛域名、泛域名证书并把 DNS 指到网关 | 没有通用改写公式；连客户端后能否直连取决于学校是否把出版社域名放进隧道 |
  | 上交 `sslvpn.sjtu.edu.cn`（深信服 SSL VPN，`Server: Sangine`） | 官方给专用客户端和系统 IKEv2，属于网络隧道；网页门户只有管理员发布的资源 | 同上，连上 VPN 后走现有直连 |

  隧道类（北大 iSecSP、aTrust 客户端、上交 VPN）不需要预设：连上客户端后浏览器出口就是校园网 IP，扩展现有的直连路径照常工作，弹窗里写一句「先连学校 VPN 客户端」即可。真正没路的只有清华 Eproxy 这类查询式网关，不追着逐个适配（第一原则 #14）。
- **清单里的两所要核对**：webvpn-converter 列了清华 `webvpn.tsinghua.edu.cn` 与北大 `wpn.pku.edu.cn`。清华 WebVPN 的协议确是 wengine，但图书馆说它只覆盖校内服务器上的资源；北大 WPN 11-09 校外 TLS 握手失败、官方定位是校内业务（Agentero 后来把它列为 wengine 预设并加了校内探测 `campusProbe`）。两所导入时标注「出版社资源可能不可用」。
- **清单没有经过订阅验证**：Agentero 8 所的 `subscriptionVerified` 全为 `false`，webvpn-converter 只保证 URL 能转换。弹窗文案只说「按该校代理格式自动改写」，不说「已支持」。能实测的只有中国药科大学一所。
- **出版社封 WebVPN 出口不在这里解决**：04-24 实测药大 WebVPN 下 ScienceDirect 返回 403（IP 封禁，设计文档 §3.2）。
- **相关的挂着的事**：竞品复查 §5 的「登录墙只按 SSO 的 URL host 判断」，改回退逻辑时一起看。

## 12-06 实施与离线验证记录

- **预设与归属**：从 `lcandy2/webvpn-converter`（MIT，过滤空 host 的福建中医药大学，留 137 所 Wengine，含 8 所自定义 AES key/iv）与 `poco-ai/Agentero`（MIT，补北大医学部 `webvpn.bjmu.edu.cn` `subdomain`）合并生成 138 所高校预设 `extensions/citemine-connector/proxyPresets.js`；保留 `subscriptionVerified: false` 与清华/北大特殊说明；第三方 MIT 声明已写入 `extensions/citemine-connector/THIRD_PARTY.md`。
- **加密与双向还原**：扩展打包 `aes-js`（MIT）至 `wengineCipher.js`（45 KB），`connectorCore.js` 与后端 `src/Lib/Acquisition/EzProxy.ts`（Node `node:crypto` `aes-128-cfb`）同步实现 `ezproxy` / `wengine` / `subdomain` 重写与 `unproxyUrl` 反向还原；`Bridge.ts` `receiptSchema` 与 `Html.ts` 兼容新 `proxyConfig` 与旧 `proxyHost`。
- **扩展弹窗与登录墙**：`popup.html` / `popup.js` / `popup.css` 新增 138 所高校搜索选择与自定义代理（EZproxy / WebVPN / Subdomain，支持自定义 16 字节 Key/IV），兼容读取旧字符串 `proxyHost`（不抛错、不回写）；新增纯 URL 模式 `isInstitutionalLoginUrl` 检测 CARSI / `/authserver` / `/cas/login` / `/idp` / `/sso` / `/users/sign_in`，在 `fetchArticle` / `fetchPdf` / `publisherSession.js` 返回明确登录提示。版本号升至 `0.5.0`。
- **离线验证**：
  - `node scripts/build-connector.mjs`：通过（`htmlParser.js` + `wengineCipher.js`）；
  - `node --test scripts/test-connector-proxy.mjs scripts/test-connector-session.mjs`：29/29 通过（含 Agentero 实测向量 `www.cnki.net` / `thesis.lib.pku.edu.cn` / `webvpn.zju.edu.cn`、非默认端口、NEU 自定义 IV、北医 `subdomain`、138 所弹窗搜索与 SSO 登录墙）；
  - `scripts/test-browser-connector.ts` 扩展与后端 1:1 双向还原比对测试通过；
  - `yarn typecheck` / `yarn lint` / `yarn test:frontend` 通过。

## 下一步

1. 用户在浏览器登录中国药科大学 WebVPN（`webvpn.cpu.edu.cn`）后，在扩展弹窗选择「中国药科大学」，实测 Nature / Springer / Wiley 各一篇自动回退获取并入库检索。
2. 实测结果写回本文档，完成后并入 `completed-archive.md`。
