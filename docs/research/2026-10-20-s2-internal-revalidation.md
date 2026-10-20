# S2 Internal 搜索复验与启动修复（2026-10-20）

## 问题与原因

原版正式 provider 实测在 bootstrap 阶段失败：
`S2 internal bootstrap metadata missing: challenge=true, uiVersion=false`。
首次 `/search` 返回 HTTP 202、2,066 字节的 WAF 验证页，含 challenge.js，
没有应用页面的 `s2-ui-version`。旧实现要求两者同时出现，提前抛错。

## 修复

bootstrap 分别读取可选的 challenge URL 和 UI version。
存在 challenge 时继续使用原有验证实现及同一客户端、cookie jar。
验证后若仍缺 UI version，重新请求一次搜索页，从实际应用页面读取版本。
正式 search 发出前仍要求非空 UI version，避免静默使用过期常量。
未改变验证算法、依赖、代理配置或默认启用策略。

## 实测

通过 ProviderRegistry 调用正式 adapter，使用空 proxyUrl、45 秒超时；
每次调用使用全新的客户端和 cookie jar。初次修复后的 live 检查返回 3 篇。
随后三个不同查询均经过以下链路：
`/search 202 → challenge.js 200 → inputs 200 → mp_verify 200 → /search 200 → /api/1/search 200`。

| 查询 | 请求数量 | 返回数量 | 整链耗时 |
| --- | ---: | ---: | ---: |
| lipid nanoparticle mRNA delivery | 3 | 3 | 1.856 s |
| boron neutron capture therapy | 10 | 10 | 1.485 s |
| apoferritin drug delivery | 40 | 10 | 1.827 s |

所有返回均包含 s2Id 与标题；40 条请求仍遵循已知每页 10 条上限。
本机未运行旧记录中的 127.0.0.1:7890 代理，因此未复验显式代理路径。
最终代码再次通过原有 pure + live 检查，live 返回 3 篇。
根目录 `tsc --noEmit`、修改文件 ESLint、`git diff --check` 均通过。

## 当前状态与边界

本次网络出口上的最终搜索接口已恢复，未再出现 7 月记录的 500/504。
修复后的正式 provider 可完成搜索；这些即时样本不代表跨日可用性。
默认关闭的策略保留。后续若出现新故障，应记录完整链路与最终 search 状态。
