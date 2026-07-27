# Semantic Scholar 内部 API 回归实验（2026-07-23，恢复与复验）

> 原实验日期：2026-07-23
> 取证与复验日期：2026-07-24
> 丢失 task：`019f8d02-a791-7c03-9af4-805cba88135b`
> 历史基线：[2026-04-27 S2 内部 API 逆向](./2026-04-27-s2-internal-api-reverse-engineering.md)
> 可重复脚本：[scripts/s2-waf-experiment](../../scripts/s2-waf-experiment/)

## 结论

丢失的侧边栏实验已经恢复到足以继续执行的程度，而且用户回忆的关键结果均有原始工具输出支持：

1. 2026-07-23 的外部客户端直连出口与浏览器出口不同。直连最终搜索反复得到 CloudFront `403`。
2. 把外部客户端切到浏览器使用的代理出口后，Go `tls-client` 和
   `curl_cffi 0.15.0` 都得到 `/api/1/search` 的 `200 application/json`，
   返回 10 条结果和 `stats`。
3. 全过程不需要浏览器生成 token。固定版本 `pytr` 中的 AWS WAF
   实现可以动态解析当日 `challenge.js`，完成
   `network_bandwidth` challenge、`/inputs` 和 `/mp_verify`。
4. 2026-07-24 重新建立脚本后，`pytr` + `curl_cffi` + 显式代理连续
   `10/10` 成功；一致的 Chrome 146/macOS 画像也端到端成功。

因此当前最准确的表述是：

> **无浏览器路径已经跑通。2026-07-23 的最终 403 主变量是出口路由，而不是 solver 缺失；`pytr` 提供现成求解能力，`curl_cffi` 或 Go `tls-client` 提供传输画像。**

这仍是实验结论，不等于应把内部 API 产品化。它依赖未公开接口、WAF
实现细节和出口状态，维护成本与封禁风险都显著高于官方 Graph API。

## 1. 证据是怎样恢复的

最初只能在桌面日志里看到推理摘要，因此曾误判为“没有无浏览器
`200` 的原始证据”。继续检查本地 Codex transport 日志后，在
`C:\Users\oscar\.codex\logs_2.sqlite` 找到完整请求上下文：

- 表：`logs`
- 关键行 ID：`13749522`
- 字段：`feedback_log_body`
- 上下文规模：约 1.1 MB、601 个 input items
- 内容：原始工具调用、补丁、命令输出和逐步实验结果

这份记录明确指向当时的临时实验目录：

```text
C:\Users\oscar\AppData\Local\Temp\waf-project-survey-20260723
```

该目录在实验结束时被主动清理，目前不存在；不是切换订阅后被系统再次
删除。原脚本文本和输出仍可从上述日志行恢复，因此本次将最小可运行版本
重建到仓库的 `scripts/s2-waf-experiment/`，避免再次只留在临时目录。

取证限制：

- 没有恢复或保存原始 WAF token、cookie、API key 和响应正文；
- 报告只记录状态码、长度、内容 hash、结果数量和匿名出口 hash；
- 一处来源不明的候选仓库曾触发本机杀毒隔离，没有恢复或执行它；
- 丢失 task 仍不在当前 `state_5.sqlite` 中，但实验内容已从 transport
  日志恢复，不再依赖该 task 能否重新出现在侧边栏。

## 2. 2026-07-23 原始实验结果

### 2.1 离线求解器

原脚本名为 `solve_s2.py`，使用：

```powershell
uv run --isolated --python 3.12 `
  --with "curl_cffi==0.15.0" `
  --with cryptography `
  python .\solve_s2.py
```

求解代码不是从头重写。它从
[`pytr-org/pytr`](https://github.com/pytr-org/pytr) 导入
`pytr/awswaf/*`，固定源码提交：

```text
080bc590b1229c7a51e827ebbf1339f0d50b94ea
```

`pytr` 的 AWS WAF 部分源自
[`xKiian/awswaf`](https://github.com/xKiian/awswaf)，包含当前脚本
解析、fingerprint/crypto 和 `network_bandwidth` solver。

原始输出多次证明：

| 阶段 | 结果 |
| --- | --- |
| S2 搜索页面 | `200` |
| `challenge.js` | `200` |
| `/inputs?client=browser` | `200` |
| challenge | `difficulty=1`，solver=`network_bandwidth` |
| `/mp_verify` | `200` |
| token | 常见长度 `346` |

这证明“当前 challenge 能否无浏览器求解”在最终搜索前已经闭环。

### 2.2 直连 403 与出口差异

7 月 23 日的匿名出口 hash：

| 客户端路径 | route ID |
| --- | --- |
| 外部 `curl_cffi` / Go 客户端直连 | `4389b2ee1871` |
| 浏览器 | `4fa9a678d3a0` |

Go `tls-client` 在外部直连路径上改变 header、profile 和协议组合后，
最终 `/api/1/search` 仍反复返回：

- 状态：`403`
- 响应体长度：`919`
- 拦截层：CloudFront

这削弱了“只缺一个最新 TLS 指纹”或“只缺某个 header”的假设。

### 2.3 代理路径成功

外部客户端改用 `127.0.0.1:7890` 后，route ID 与浏览器一致为
`4fa9a678d3a0`。

Go `tls-client` 经 SOCKS 代理的原始成功输出：

| 项目 | 结果 |
| --- | --- |
| 导航页面 | `200` |
| `/api/1/search` | `200 application/json` |
| 响应长度 | `70705` |
| JSON 解析 | 成功 |
| `results` | `10` |
| `stats` | 存在 |

随后 `curl_cffi 0.15.0` 经 HTTP 代理也得到：

| 项目 | 结果 |
| --- | --- |
| 导航页面 | `200` |
| `/api/1/search` | `200` |
| HTTP | `2` |
| 响应长度 | `70705` |
| `results` | `10` |
| `stats` | 存在 |

最后一次 SOCKS 求解器运行再次得到页面、challenge、`/inputs`、
`/mp_verify` 全部 `200` 和长度 346 的 token。

这组交叉结果将三个层次分开了：

1. `pytr` 负责 challenge 解析与 token 求解；
2. `curl_cffi` 或 Go `tls-client` 负责 TLS/HTTP 客户端画像；
3. 代理负责把外部客户端送到可接受的出口路由。

## 3. 恢复出的三方库和仓库

### 3.1 实际进入成功链路

| 依赖 | 固定版本/提交 | 在实验中的职责 | 是否要加入项目依赖 |
| --- | --- | --- | --- |
| `pytr-org/pytr` | `080bc590b1229c7a51e827ebbf1339f0d50b94ea` | AWS WAF 解析、fingerprint/crypto、bandwidth solver | 否；实验时临时 clone |
| `curl_cffi` | `0.15.0` | Chrome 传输画像、HTTP/2、HTTP/SOCKS proxy、最终搜索 | 否；`uv --isolated` 临时安装 |
| `cryptography` | 当日由 `uv` 解析 | `pytr` 的密码学依赖 | 否；临时安装 |
| Go `tls-client` | 当日仓库 HEAD/build | 独立传输层交叉验证 | 否；只作为验证客户端 |

项目已有 `impit@0.12.0`，但 7 月成功链路没有要求升级或新增它。

### 3.2 检索、clone 或检查过的候选

原实验目录和日志中出现过以下仓库：

- `9rnt/aws_waf_challenge_bypass`
- `juanfrilla/awswaf_ast`
- `jonathanyly/awswaf-solver-api`
- `kareeen133/AWS-WAF-Solver`
- `l0tus77/aws-waf-challenge-bypass`
- `mam4dali/aws-challenge-bypass`
- `tohenk/node-awswaf`
- `0x676e67/rnet`
- `Switch3301/Aws-Waf-Solver`
- `bogdanfinn/tls-client`
- `lstrycharz/trustpilot-scraper`
- `0x676e67/wreq`
- `xKiian/awswaf`
- `pytr-org/pytr`

同时检查或临时测试过：

- Python `impit 0.13.1`；
- `impit 0.14.3` 的实现/能力；
- `wreq-js 2.3.1`；
- `curl_cffi 0.15.0`。

能力矩阵如下：

| 候选 | Challenge 求解 | TLS/HTTP 画像 | 代理 | 实验定位 |
| --- | --- | --- | --- | --- |
| `pytr` / `xKiian/awswaf` | 是 | 依赖外部 session | 取决于 session | 成功链路的 solver |
| `curl_cffi` | 否 | 是 | HTTP/SOCKS | 成功链路的 Python transport |
| Go `tls-client` | 否 | 是 | 是 | 成功链路的独立 transport 交叉验证 |
| `impit` / `wreq-js` / `wreq` / `rnet` | 否 | 程度不同 | 程度不同 | 候选 transport，不必为已解决问题继续引入 |
| `awswaf_ast` | 辅助反混淆 | 否 | 否 | parser 研究工具，不是端到端方案 |
| 其余小型 solver 仓库 | 不确定或版本陈旧 | 不完整 | 不确定 | 没有占据 `pytr + curl_cffi` 未覆盖的独占格 |

结论不是“把所有库都装上”，而是复用已经闭环的两层组合。增加第五个
TLS client 或再写一套 parser 不会解决新的能力缺口。

## 4. 2026-07-24 持久化复验

### 4.1 重建内容

新增：

- `scripts/s2-waf-experiment/run.ps1`
- `scripts/s2-waf-experiment/revalidate_s2.py`
- `scripts/s2-waf-experiment/README.md`

`run.ps1` 会：

1. 将 `pytr` 固定提交 clone 到系统临时目录；
2. 校验 remote origin 和 HEAD，防止误用未知源码；
3. 用 Python 3.12、`curl_cffi==0.15.0` 和 `cryptography` 建立
   `uv --isolated` 环境；
4. 运行无浏览器求解与最终搜索；
5. 只输出匿名化摘要，不持久化 token/cookie/正文。

### 4.2 单次恢复基线

2026-07-24 的 fresh run：

```text
profile=recovered-success
proxy_mode=http
route_id=db9cdaa68ba2
page=200
challenge=200
inputs=200
solver=network_bandwidth
verify=200
search=200
http_version=2
results=10
has_stats=true
```

### 4.3 一致指纹画像

7 月 23 日的成功基线混用了 `curl_cffi` Chrome 146 transport 与
Windows Chrome 150 UA/Client Hints。为判断成功是否依赖这个不一致，
又测试了完整 Chrome 146/macOS profile：

```text
profile=coherent-chrome146-macos
proxy_mode=socks5
page=200
challenge=200
inputs=200
verify=200
search=200
http_version=2
results=10
has_stats=true
```

所以“必须使用最新 Chrome 150/最新 JA4”不成立；一套一致的旧画像也能
工作。

### 4.4 连续稳定性

固定 `recovered-success` profile 与 HTTP 代理后，顺序执行 10 次：

| 指标 | 结果 |
| --- | --- |
| 完整链路成功 | `10/10`，每次由 `run.ps1` 启动新的 `uv`/Python 进程 |
| 最终搜索 `200` | `10/10` |
| 每次 `results` | `10` |
| 每次包含 `stats` | 是 |
| HTTP version | `2` |
| route ID | 均为 `db9cdaa68ba2` |

token 长度主要为 `346`，其中两次为 `334`；两种长度的 token 均通过
最终搜索，因此 token 长度不能作为固定正确性判断。

一次更早的外层 PowerShell“捕获全部输出”回归在中途只留下
`uv`/Python traceback 的首行，无法定位到 HTTP 阶段。该失败没有被计入
上述 10 次，随后不使用吞掉 stdout 的 wrapper 重跑并完整保留了 10/10
输出。它应保留为“未分类的 harness/transport transient”，不能伪装成
WAF 失败，也不能据此声称绝对零失败。

### 4.5 今日无法重现旧直连路由

`curl_cffi` 默认 `trust_env=True`。首次写恢复脚本时，`-Proxy direct`
仍可能继承 Windows 系统代理，因此这个控制无效。脚本已修正为
`trust_env=False`，只有显式 `proxy=` 才配置代理。

修正后，系统 `curl --noproxy '*'`、`curl_cffi` direct 和显式
`127.0.0.1:7890` 仍全部得到相同 route ID：

```text
db9cdaa68ba2
```

这说明 7 月 24 日当前网络的“无显式代理”路径与本地代理路径使用相同
公网出口，可能是透明/TUN 接管，或代理节点与默认网络恰好同出口。
因此今天的 direct `200` 只证明这个出口可用，不能推翻 7 月 23 日
`4389...` 直连 `403`、`4fa9...` 代理 `200` 的原始对照。

要重新检验 route 因果，需要一个实际不同的出口，而不是只切换客户端的
`proxy` 参数。

### 4.6 小并发稳定性

通过 PowerShell 同时启动 5 个独立 `run.ps1` job：

| 指标 | 结果 |
| --- | --- |
| 完整链路成功 | `5/5` |
| 进程退出码 | 全部 `0` |
| 最终搜索 | 全部 `200` |
| 每次 `results` | `10` |
| 每次包含 `stats` | 是 |
| route ID | 均为 `db9cdaa68ba2` |

在这个小样本里，没有观察到并发 token 求解的共享状态错误、challenge
冲突或 WAF 限流。

## 5. 可重复命令

恢复成功基线：

```powershell
.\scripts\s2-waf-experiment\run.ps1
```

禁用 `curl_cffi` 环境代理继承的 direct 模式：

```powershell
.\scripts\s2-waf-experiment\run.ps1 -Proxy direct
```

一致 Chrome 146/macOS profile + SOCKS5：

```powershell
.\scripts\s2-waf-experiment\run.ps1 `
  -Proxy socks5://127.0.0.1:7890 `
  -HeaderProfile coherent-chrome146-macos
```

成功判据不是状态码单项，而是：

- `page/challenge/inputs/verify/search` 均为 `200`；
- `solver=network_bandwidth`；
- 最终响应是 JSON；
- `results=10`；
- `has_stats=true`。

## 6. 仍值得做的后续实验

现在已经完成顺序/fresh process `10/10` 和小并发 `5/5`。若目的是判断
能否作为长期稳定 provider，还需：

1. 在一个真实不同的出口上重放相同 profile，重新建立 route 对照；
2. 记录持续数日的 challenge.js hash 与 `pytr` parser 兼容性；
3. 在引入生产代码前，重新做维护成本、封禁风险和官方 API 能力矩阵。

如果目标只是继续科研产品开发，当前证据已经足够说明：浏览器不是技术
必需项，但官方 Graph API 仍是默认路径；无浏览器内部 API 更适合作为
隔离的实验或显式 fallback，而不是默认数据源。

## 7. 相关资料

- [xKiian/awswaf](https://github.com/xKiian/awswaf)
- [pytr-org/pytr](https://github.com/pytr-org/pytr)
- [bogdanfinn/tls-client](https://github.com/bogdanfinn/tls-client)
- [apify/impit](https://github.com/apify/impit)
- [sqdshguy/wreq-js](https://github.com/sqdshguy/wreq-js)
- [Semantic Scholar API](https://api.semanticscholar.org/api-docs/)

这些链接表示实验中检查过的组件，不表示它们都经过安全审计，也不表示
应该全部加入项目依赖。

## 8. 2026-07-24 正式 Provider 接入

用户随后决定把无浏览器结果接入为 S2 的第三个正式 search provider。
实施结果见
[Semantic Scholar Internal 正式 Provider 设计与实施记录](../plans/2026-07-24-s2-internal-provider.md)。

正式 provider ID 为 `semantic_scholar_internal`。它没有在运行时调用本实验
目录的 Python 脚本，而是把固定 `pytr` 提交的 WAF 算法适配到 TypeScript，
并复用项目已有的 `impit`、`tough-cookie` 与 Node crypto，从而保持 SEA
单 exe 和零新增依赖。

正式 adapter 经 `ProviderRegistry` live search 连续 `5/5` 成功，随后通过
root typecheck、frontend build 和后端 esbuild。它默认关闭，支持独立
HTTP/SOCKS proxy；Graph API 仍是默认 S2 provider，Browser 仍是显式可选
路径。

## 9. 2026-07-24 fresh E2E 后续复验

正式接入后的 fresh E2E 首先发现内部 search payload 的 `pageSize` 最大只能
为 `10`。统一搜索管线请求 `40` 时，旧 adapter 会把 `40` 原样发给内部
接口；现已在 provider 边界限制为 `1..10`，并用纯逻辑测试覆盖边界值。

修正 payload 后，通过 `127.0.0.1:7890` 重放完整链路：页面、challenge、
`/inputs`、`/mp_verify` 均为 `200`，但最终 `/api/1/search` 返回 `500/504`。
同一 payload 又分别由固定版本 `pytr + curl_cffi` 和真实 Chrome 重放，最终
search 仍然得到相同的服务器错误。三条独立客户端路径排除了“只有 TypeScript
adapter 的 transport/solver 有问题”这一解释，当前故障边界在 Semantic
Scholar 网站后端或其 search route。

fresh DR E2E 的 trace 也确认正式 provider 并非未启用：
`search:semantic_scholar_internal` 被调用一次，耗时 `45.010s`，返回 0 条；
fan-out 中的其他 provider 继续运行，最终获得 75 篇全文。这个结果说明失败
隔离有效，但内部 route 当前不贡献召回。

因此需要同时保留两组不矛盾的证据：7 月 23 日和 24 日早期的 `200 + 10
results` 证明无浏览器方案技术上跑通过；稍后的真实 Chrome `500/504` 证明
该未公开 route 不具备可依赖的持续可用性。后续健康检查必须覆盖最终 search，
不能把 WAF verify `200` 当作 provider 可用。
