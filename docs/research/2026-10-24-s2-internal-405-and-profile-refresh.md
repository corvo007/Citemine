# S2 internal 405 复验与浏览器身份自动更新

日期：2026-10-24。起点：`9a7819a`。工作分支：`codex/s2-internal-405`。

用户要求检查最新代码、日志、trace，在 worktree 修复仍然出现的 405；随后补充：
“上次也是……旧浏览器身份里面有什么会过期的凭据吗……看看能不能每次请求时都刷新”。

## 1. 最新运行证据

- 主目录的 `data/traces/dr-test-1792806326416.trace.json` 有 68 个
  `search:semantic_scholar_internal` span，结果均为 0，状态却均为 `ok`。
- 同日 BNCT 复盘和 `docs/plans/2026-10-24-dr-fix-tracker.md` 记录 174 次 S2 internal 405。
  本次未找回对应原始控制台日志，因此 174 是既有复盘记录，不能算本次独立重计。
- 最新 `app.2026-10-24.1.log` 没有该 405；脚本式 DR 未初始化应用日志时，控制台错误不会自动进入 app log。
- 本次在同一网络独立重跑旧模块：新 CookieJar → 页面 202 → challenge.js 200 →
  inputs 200 → mp_verify 200 → 带新 token 重新加载页面 405。
  响应含 `x-amzn-waf-action: captcha`，页面标题为 Human Verification。

AWS 文档将 CAPTCHA 响应定义为 405、静默 Challenge 响应定义为 202。
该响应的归因由响应头、页面内容和浏览器成功对照共同支持，不能仅凭 405 推断 HTTP 方法变化。
见 [AWS CAPTCHA/Challenge](https://docs.aws.amazon.com/waf/latest/developerguide/waf-captcha-and-challenge-actions.html)。

## 2. 哪些信息会过期，代码如何获取

| 信息 | 生命周期 | 本次代码路径 |
|---|---|---|
| `aws-waf-token` | 内部 challenge/CAPTCHA 时间戳具有服务端配置的有效期，也会受客户端一致性校验影响 | 每个查询创建独立 CookieJar，重新取得 token；没有复用用户浏览器 cookie |
| challenge inputs / 脚本地址 | 服务端动态下发 | 每个查询从当前 S2 页面、脚本和 inputs 获取 |
| `s2-ui-version` | 随网站部署变化 | 每个查询解析页面；202 缺元数据时，取得 token 后重新读取页面 |
| HTTP User-Agent、指纹内 userAgent、Client Hints | 版本描述，不是带失效时间的登录凭据 | 原先写死 Chrome 136；现在共享自动更新的版本配置 |
| Impit TLS profile | 由已安装依赖支持的 profile 决定 | 使用 impit 0.12.0 已支持的 chrome142；并未安装真实 Chrome 156 |

AWS challenge/CAPTCHA 时间戳的默认 immunity time 为 300 秒，站点可以另行配置；
本次没有取得 S2 的具体配置，不能把默认值当成 S2 的有效期。
见 [AWS token immunity](https://docs.aws.amazon.com/waf/latest/developerguide/waf-tokens-immunity-times.html)。

旧实现每次已经取得新 token。重复 405 出现在新 token 随旧身份使用时，因此只增加 token 刷新次数不能解决本次故障。
10-20 的“202 页面缺 uiVersion”修复保留；此次补的是另一个已复现的失效条件。

## 3. 控制实验

同一台机器、同一出口、同一 BNCT 查询。浏览器成功样本来自本次创建的临时 IAB 标签页；
最终实现和最终复验均直接使用纯 TS + Impit，浏览器样本只用于定位。

| 实验 | 结果 |
|---|---|
| 完整旧模块（136）重新获取 token | 405 |
| 只补 Origin / goku_props / 替换 SDK endpoint / 更新信号加密格式 | 仍 405 |
| 旧 HTTP 身份配浏览器取得的新 token | 405 |
| 浏览器 token 配对应 155 HTTP 身份 | 最终搜索 200 |
| 自有生成指纹和全套 155 身份，保留原 WAF 算法 | 最终搜索 200 |
| 全套 142 身份 | 405 |
| 全套 156 身份 | 最终搜索 200 |
| 155 基线，只将 HTTP UA 换成 136，指纹仍 155 | 405 |
| 155 基线，只将指纹 userAgent 换成 136，HTTP UA 仍 155 | 405 |
| 155 基线，仅把 Client Hints 的版本改回 136 | 最终搜索 200 |

由这些实验可以定位到 HTTP UA 和指纹 userAgent 所形成的身份组合。AWS/S2 的具体规则不可见；
没有证据证明存在某个固定“最低 Chrome 版本”，也没有证明所有旧版本始终会被拒绝。
不据此额外修改 GPU、加密格式、验证码算法或切换搜索服务。
原始无凭据结果保存在本 worktree 的 `tmp/s2-405/version-controls.json` 和 `ua-controls.json`。

## 4. 修复机制

- 新增 `SemanticScholarBrowserProfile.ts`。首次搜索读取
  [Chrome 官方稳定版本元数据](https://github.com/GoogleChromeLabs/chrome-for-testing#json-api-endpoints)，
  正常缓存 6 小时，供同进程并发搜索共用。本次官方 Stable 为 156.0.8078.47。
- 版本源请求最多等 3 秒并使用 provider 配置的代理。不可用或 schema 校验失败时保留当前版本，
  输出警告，5 分钟后再检查；冷启动备用版本为本次已验证的 156。
- 浏览器头、Client Hints 和 WAF 指纹由同一 profile 生成，并冻结在单个搜索会话内。
  查询仍各自重新获取页面、challenge 和 token。
- CAPTCHA 405 后提前检查版本，检查之间至少间隔 1 分钟。只有 major 改变才用新的 CookieJar
  和新 token 重试一次。版本未变或重试仍失败时，返回明确的 provider 错误，停止该 provider 的其他 query rewrites。
- 保留成功查询的部分结果，同时标记 degraded。全部失败标记 error；合法 200 空结果保持 ok。
  Perfetto、trace-analysis 和来源活动台账均保留错误；工具 diagnostics 也包含失败原因。
- DR 不缓存失败、部分失败或带诊断的搜索结果，避免服务恢复后仍复用“0 篇”或丢失诊断。完整成功查询继续缓存。
- 清理搜索 timeout 的重复 timer，并向元数据补全传递取消信号。

版本元数据缓存不保存 token/cookie。一次调用取消只取消自己的等待，不中断其他调用共享的版本查询。

## 5. 完整流程暴露的第二处阻塞

首轮独立 MCP 验收连续两次 60 秒超时。隔离服务日志确认 S2 已成功返回 10 篇，
阻塞发生在期刊质量补全：OpenAlex 日预算耗尽，已有“暂停”逻辑抛出的
`RateLimitError` 仍为 retryable，通用重试层把 retryAfter 约 20 小时当作 sleep；
后续 journal lookup 又各自至少等 30 秒。

修复 `RateLimitError` 支持显式 retryable 参数，默认语义不变。OpenAlex 长暂停及暂停期间
设为不可在当前请求内重试，仍保留 429、重置时间和日志。普通短窗口 429 仍可重试。
这解决了 S2 成功结果被后处理卡住的问题；没有增加或恢复 OpenAlex 的配额。

真实隔离复验仍实际遇到 OpenAlex 预算耗尽，但没有长睡眠，MCP 搜索完成。
本地 HTTP 429 控制进一步确认：长暂停首次只访问一次网络，下一次立即拒绝；总耗时 7 ms。
短窗口 429 保持 retryable=true。

## 6. 验证与证据位置

下列原始结果在本 worktree 的 `tmp/s2-405/`，未提交运行时数据库或凭据：

| 验证 | 结果 | 本地证据 |
|---|---|---|
| 旧模块同时作为失败对照 | 新会话仍 405 | `replay-results.json` |
| 从最新 trace 取前 5 个 plan 共 15 个 rewrites，5 路并发 | 最终 `/api/1/search` 15/15 为 200，约 3.0 秒；3 个中文查询合法返回 0 篇 | `replay-results.json` |
| 136 缓存身份 → 真实 405 → 提供当前版本 156 → 重建会话 | 同一查询自动恢复 200 / 3 篇，只刷新一次、重试一次 | `profile-refresh.json` |
| 版本源 HTTP 503 / schema 错误 | 警告后用备用版本，真实搜索均 200 / 3 篇 | `profile-unavailable.json`、`profile-malformed.json` |
| 共享版本请求中取消一个调用 | 22 ms 退出；另一个调用正常完成，版本请求仅一次，后续搜索成功 | `profile-cancel.json` |
| 405 / 503 / 部分失败 / 合法空结果 | trace 和台账依次 error / error / degraded / ok；405 只发 1 次，不跑剩余改写 | `pipeline-results.json` |
| provider 超时 / 用户取消 | 204 ms 超时错误、22 ms 取消；均无假成功 batch | `pipeline-results.json` |
| DR 工具故障 → 恢复 → 再查询 | 失败含 405 diagnostics；恢复后得到 3 篇，第三次命中成功缓存；analysis 状态 error→ok | `dr-cache-results.json` |
| 既有 provider 验证脚本 | pure checks 及 live 3 篇通过 | `scripts/test-s2-internal-provider.ts --live` |
| 静态检查与构建 | `tsc --noEmit`、修改文件 eslint、`scripts/build.mjs` 通过 | 构建日志 |

自动刷新实验只替换官方版本元数据响应以预置过期的 136 配置、再切回真实当前版本 156。
S2 页面、challenge、token 和最终搜索均为真实网络请求；未伪造成功的 S2 搜索响应。

### 独立 MCP 黑盒

在独立数据目录、端口 47628 启动本 worktree 构建。验收 agent 未阅读实现，只得到用户任务和工具入口。

- 第二轮搜索返回 10 篇候选；全文入库 2024 年巨噬细胞运载 B₄C 论文，
  DOI `10.1186/s12951-024-02397-5`，paperId `online-1792813307621-0-ifrs`。
- 库内检索后读取 chunk 0–4、30–34，获得 Background、Results、Conclusions、Discussion 正文，
  并写出带来源、保留体外证据范围的中文段落。
- 五次工具调用合计 11.2 秒；从首个搜索开始到最后一次正文读取完成 32.2 秒。
- 原始首轮超时、成功轮和追加复核分别保留在相邻 `../s2-blackbox/` 中的
  `calls-raw.json`、`calls-final.json`、`calls-verified.json`，未覆盖先前失败。

### 追加复核遇到网络超时

12:51 的追加复核遇到网络延迟：Chrome 版本源超过 3 秒，S2 查询也未在 45 秒内结束。
独立 curl 请求 S2 首页连接超时；分阶段探测中仅初始页面 202 就用了 11.8 秒，
随后 challenge 响应流超时。这次没有取得 405，现有证据支持连接/响应流等待。

复核也发现统一 10 秒截止会早于单个 S2 provider 配置的 45 秒，先返回 0 篇。
已使唯一启用的 provider 获得其配置的请求预算；多源检索保留原 10 秒取已返回结果的策略。
截止时输出 diagnostics，未完成结果不缓存；清理全局截止 timer，避免成功后 CLI 仍挂住。
本地 HTTP 延迟控制（初始页面故意等待 11 秒）确认最终 API 被请求，11.25 秒结束且没有提前截止。

调整后的最终构建，独立 agent 再发起同一搜索，9.33 秒返回 10 篇候选，无重试。
最后一次结果在 `../s2-blackbox/calls-complete.json` 和 `feedback-complete.md`。
这与之前的 15/15 重放、成功入库/读取共同构成恢复证据；中间的网络超时仍作为限制保留，
不能把版本刷新描述为消除了网络波动。

## 7. 当前状态与下一步

- 修复和静态检查、构建、真实 internal 搜索、独立 MCP 流程已完成。OpenAlex 暂停修复提交为
  `dfb9daf`；S2 自动更新、错误传播、trace 与等待预算随本文件所在提交保存。
- 修改仅在 `codex/s2-internal-405` worktree；本轮未合并或重新部署主服务。
  没有修改主数据库、搜索源设置或主目录的其他代码。
- 本轮没有重跑约 51 分钟的完整 BNCT DR。下一次正式 DR 应核对来源台账中 failed/empty 的区分、
  `searchSummary.providers[].status/error` 及网络超时比例。
- 自动更新解决已验证的固定身份失效问题。WAF 的其他规则、脚本格式或 impit TLS profile
  将来变化仍需根据新响应定位；持续 CAPTCHA 会明确报错，不无限重试，也不改用普通 S2 API。
- 临时浏览器标签页已关闭，诊断使用的 token 与浏览器 signals 文件已删除。运行记录不含这些凭据。
