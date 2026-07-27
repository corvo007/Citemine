# Semantic Scholar AWS WAF 无浏览器回归实验

这组脚本从 2026-07-23 丢失的 Browser Sidebar task 中恢复。原始工具调用和输出后来在
`C:\Users\oscar\.codex\logs_2.sqlite` 的 transport request body 中找到。

## 已恢复的成功路径

2026-07-23 的原始输出证明：

1. `pytr` 内置的 AWS WAF solver 能动态读取 S2 当前的 `challenge.js`，完成
   `network_bandwidth` challenge；
2. 页面、challenge、`/inputs` 和 `/mp_verify` 均返回 `200`，获得 346 字节 token；
3. 外部客户端直连时，最终 `/api/1/search` 被 CloudFront 以 `403` 拦截；
4. 浏览器出口 hash 为 `4fa9a678d3a0`，外部客户端直连出口 hash 为
   `4389b2ee1871`；
5. 外部客户端通过本机 `127.0.0.1:7890` 代理后，出口变成
   `4fa9a678d3a0`；
6. Go `tls-client` 和 `curl_cffi 0.15.0` 随后都获得搜索 `200`、10 条结果和
   `stats`。

2026-07-24 重建脚本后的复验结果：

- `recovered-success` + HTTP 代理顺序 `10/10` 成功；
- 五个独立进程的小并发回归 `5/5` 成功；
- `coherent-chrome146-macos` + SOCKS5 端到端成功；
- 页面、challenge、`/inputs`、`/mp_verify`、最终 search 均为 `200`；
- 最终响应均为 HTTP/2 JSON，含 10 条结果和 `stats`。

相关研究记录：

- `docs/research/2026-04-27-s2-internal-api-reverse-engineering.md`
- `docs/research/2026-07-23-s2-internal-api-revalidation-recovered.md`
- `docs/plans/2026-07-24-s2-internal-provider.md`

正式产品代码位于 `src/Providers/Search/SemanticScholarInternal.ts` 和
`SemanticScholarWaf.ts`。这里的 Python 脚本只保留为独立的上游算法回归
基线，正式 provider 不会启动 Python/uv。

## 依赖

- Python 3.12，由 `uv` 提供隔离环境；
- `curl_cffi==0.15.0`；
- `cryptography`；
- [`pytr-org/pytr`](https://github.com/pytr-org/pytr)，固定 commit：
  `080bc590b1229c7a51e827ebbf1339f0d50b94ea`；
- 可选本机 HTTP/SOCKS5 代理。7 月 23 日使用的是 `127.0.0.1:7890`。

`run.ps1` 会把固定 commit 的 `pytr` clone 放在系统临时目录，不会写入项目依赖。

## 运行

复刻 7 月 23 日已经成功的组合：

```powershell
.\scripts\s2-waf-experiment\run.ps1
```

直连对照：

```powershell
.\scripts\s2-waf-experiment\run.ps1 -Proxy direct
```

脚本显式设置 `trust_env=False`，所以这里的 `direct` 不会静默继承
`HTTP_PROXY`、Windows 系统代理等环境配置。不过仍应比较输出的
`route_id`：如果 direct 与显式代理的 route ID 相同，两次请求实际上
仍处于同一公网出口，不能作为路由对照。2026-07-24 当前机器正是这种
情况。

SOCKS5 + coherent Chrome 146/macOS header 对照：

```powershell
.\scripts\s2-waf-experiment\run.ps1 `
  -Proxy socks5://127.0.0.1:7890 `
  -HeaderProfile coherent-chrome146-macos
```

脚本不保存原始 WAF token、cookie 或响应正文，只输出：

- 当前 profile 与代理模式；
- 出口 IP 的 SHA-256 前 12 位；
- 各阶段状态、响应长度与内容 hash；
- token 长度与 hash；
- 最终 HTTP version、结果数量及 `stats` 是否存在。

顺序/fresh process `10/10` 与小并发 `5/5` 已于 2026-07-24 完成。
若要评价长期生产稳定性，仍需跨日回归，以及实际不同出口的交叉对照。
