# 机构代理预设：支持更多学校

状态：11-30 记入待办，未排期、未开始。用户要求：怎么加直接照抄之前调研过的项目。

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

- **覆盖不了的系统**（Agentero `#848`）：清华 eproxy（OpenURL）、北大 WPN / ArrayVPN、南大与哈工大 aTrust、上交深信服。这些学校仍靠手动打开代理页面保存，不追着逐个适配（第一原则 #14）。webvpn-converter 里列了清华、北大，导入时要核对它们的 host 是否真是 wengine。
- **清单没有经过订阅验证**：Agentero 8 所的 `subscriptionVerified` 全为 `false`，webvpn-converter 只保证 URL 能转换。弹窗文案只说「按该校代理格式自动改写」，不说「已支持」。能实测的只有中国药科大学一所。
- **出版社封 WebVPN 出口不在这里解决**：04-24 实测药大 WebVPN 下 ScienceDirect 返回 403（IP 封禁，设计文档 §3.2）。
- **相关的挂着的事**：竞品复查 §5 的「登录墙只按 SSO 的 URL host 判断」，改回退逻辑时一起看。

## 下一步

1. 排期后按上面四处改，扩展升小版本。
2. 用户登录药大 WebVPN 后，真实获取 Nature / Springer / Wiley 各一篇并入库检索；再跑 `scripts/test-connector-*.mjs` 与 `scripts/test-browser-connector.ts`。
3. 结果写回本文档，完成后并入 `completed-archive.md`。
