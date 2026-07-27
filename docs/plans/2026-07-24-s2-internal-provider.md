# Semantic Scholar Internal 正式 Provider 设计与实施记录

> 日期：2026-07-24
> 状态：已实施；当前上游 search route 异常，默认关闭
> 前置研究：
> [S2 内部 API 逆向](../research/2026-04-27-s2-internal-api-reverse-engineering.md)、
> [07-23 实验恢复与复验](../research/2026-07-23-s2-internal-api-revalidation-recovered.md)

## 1. 问题定义

CiteMine 已有两个 Semantic Scholar search provider：

1. `semantic_scholar`：官方 Graph API；
2. `semantic_scholar_browser`：真实浏览器打开搜索页并截获内部 API。

2026-07-23/24 的复验确认 AWS WAF challenge 可以离线求解，用户因此决定
将无浏览器路径接入为第三个正式 provider。成功标准不只是实验脚本返回
`200`，还必须满足现有 typed registry、设置、来源路由、MCP、前端和 SEA
打包约束。

## 2. 历史回溯与调研发现

### 2.1 已有结论

- 2026-04-27 已验证纯 TS solver + `impit` 可行；关键是 WAF
  `/inputs` 与 `/mp_verify` 请求必须携带完整浏览器 headers。
- 2026-07-23 的当前 challenge 可以由固定版本 `pytr` 动态解析和求解。
- 外部客户端在不同出口上分别出现 `403` 与 `200`，route 是独立变量。
- 2026-07-24 Python 复验完成顺序/fresh process `10/10`、小并发 `5/5`。

### 2.2 运行时硬约束

CiteMine 后端是 Node.js/TypeScript，发布形态包括 esbuild 单 bundle 和 SEA
单 exe。正式 provider 如果在运行时执行 `uv`、Python `curl_cffi` 或独立
Go helper，会引入额外运行时、平台矩阵和进程管理，违反当前分发约束。

因此正式实现不能直接包装恢复的 Python 实验脚本。采用的边界是：

- 算法来源：固定 `pytr` 提交；
- transport：项目已有 `impit@0.12`；
- crypto/CRC：Node.js 内置模块；
- cookie：项目已有 `tough-cookie`；
- 新依赖：零。

`impit` 官方类型确认支持 Chrome profile、HTTP/HTTPS/SOCKS proxy、
`AbortSignal`、cookie jar 与 `FormData` multipart body。

## 3. 能力矩阵与决策

| 能力 | Graph API | Internal（新增） | Browser |
| --- | --- | --- | --- |
| 无浏览器 | 是 | 是 | 否 |
| 官方稳定接口 | 是 | 否 | 否 |
| API key | 可选/推荐 | 不需要 | 不需要 |
| 网页搜索字段/统计 | 否 | 是 | 是 |
| AWS WAF 维护 | 无 | 自行维护 | 浏览器执行 |
| SEA 核心包可用 | 是 | 是 | 否，浏览器为可选包 |
| 可显式固定代理出口 | 共享 HTTP 路径 | 独立 `proxyUrl` | 依赖浏览器/PAC |

新增 provider 占据的独占格是：

> **不运行浏览器、也不消耗 Graph API quota，直接获得网页内部搜索结果。**

决策：

1. provider ID 为 `semantic_scholar_internal`；
2. 与其他 search provider 一样参与 fan-out，不在 provider 内隐式代替 Graph
   或 Browser；
3. 默认关闭，用户显式启用；
4. 支持独立 HTTP/HTTPS/SOCKS4/SOCKS5 `proxyUrl`；
5. `proxyUrl` 可能含凭据，设置页用 password input，preset
   `keepCredentials` 会保留当前值；
6. 不缓存 WAF token。第一版每次搜索重新求解，避免 route 变化与 token
   cache key 不完整造成隐性错误；
7. 未知 challenge type 显式失败，不回退旧常量或伪造成功。

## 4. 架构与数据流

```text
SearchDispatch
  → ProviderRegistry["semantic_scholar_internal"]
    → Impit(chrome136, cookieJar, optional proxy)
      → GET /search
        → 提取 s2-ui-version + challenge.js URL
      → GET challenge.js
        → 动态提取 multipart field names + bandwidth sizes
      → GET /inputs?client=browser
      → TS fingerprint + CRC32 + AES-256-GCM
      → POST /mp_verify (FormData)
        → aws-waf-token（仅内存）
      → POST /api/1/search
        → Zod parse
        → shared internal-result mapper
        → normalizeS2Paper
        → SearchDispatch provenance + dedup
```

### 4.1 模块归属

| 文件 | 职责 |
| --- | --- |
| `SemanticScholarInternal.ts` | HTTP/WAF/search 编排与 adapter |
| `SemanticScholarWaf.ts` | challenge parser、fingerprint、CRC/AES、bandwidth solution |
| `SemanticScholarInternalShared.ts` | Browser/Internal 共用的 Zod schema 和 S2Paper mapper |
| `SemanticScholarBrowser.ts` | 只保留浏览器拦截逻辑，复用 shared mapper |

WAF solver 代码保留完整 MIT 许可，并注明来源：
`pytr-org/pytr@080bc590b1229c7a51e827ebbf1339f0d50b94ea`；
其 `pytr/awswaf` 来自 `xKiian/awswaf`。

### 4.2 配置

```json
{
  "provider": "semantic_scholar_internal",
  "enabled": false,
  "proxyUrl": "",
  "timeoutMs": 45000
}
```

默认关闭的原因不是实现未完成，而是：

- 开启后会与 Graph API 返回大量重复论文；
- 内部 API/WAF 维护成本和封禁风险高于官方 API；
- 部分网络必须使用特定出口才能稳定通过；
- 用户应显式决定是否承担这条路径的风险。

## 5. 实施范围

已接入：

- `SearchProviderConfig` discriminated union；
- `DEFAULT_STORED_SETTINGS`；
- `ProviderRegistry`；
- domain provider matrix；
- MCP/DR source schema；
- 设置页 provider 选项、factory、proxy input；
- preset credential preservation；
- Browser/Internal 共享响应解析；
- focused pure/live test；
- esbuild 单 bundle。

没有改变：

- Graph API 的 citation、reference、recommendation 和 batch enrichment；
- 现有搜索 fan-out、dedup、provenance 语义；
- 默认启用 provider 集合；
- npm dependencies；
- Browser provider 的启用状态。

## 6. 验证结果

### 6.1 静态与纯逻辑

- root TypeScript：通过；
- frontend TypeScript + Vite build：通过；
- 新增三个 provider 核心文件 ESLint：通过；
- WAF parser、bandwidth size、schema、mapper、registry、默认设置 pure
  checks：通过；
- 后端 esbuild：通过，生成约 8.2 MB `dist/citemine.js`。

### 6.2 Live provider

命令：

```powershell
$env:S2_PROXY_URL = "http://127.0.0.1:7890"
yarn tsx scripts/test-s2-internal-provider.ts --live
```

测试从 `ProviderRegistry` 获取正式 adapter，而不是直接调用 Python
实验脚本。接入当日的第一轮结果：

- 单次开发验证：成功；
- registry adapter 再验证：成功；
- 随后独立进程顺序回归：`5/5`；
- 每次返回 3 条 `NormalizedPaper`；
- 每条都有 `s2Id` 与标题；
- 首条 paper ID 在五次运行中一致。

同日稍后的 fresh E2E 复验改变了“当前可用性”结论，但不否定上述历史
成功样本：

- 内部 `/api/1/search` 的 `pageSize` 契约上限是 `10`，不是统一搜索管线
  传入的 `40`；正式 adapter 已改为把请求限制在 `1..10`，并新增
  `0 -> 1`、`3 -> 3`、`40 -> 10` 的纯逻辑回归；
- 通过 `127.0.0.1:7890` 时，页面、challenge.js、`/inputs` 和
  `/mp_verify` 仍全部返回 `200`，说明代理、transport 和 solver 链路仍能
  完成；
- 但最终 `/api/1/search` 在正式 TypeScript provider、独立
  `curl_cffi + pytr`、以及真实 Chrome 三条路径上均返回 `500/504`；
- 因为真实 Chrome 也复现相同最终错误，当前根因定位为 Semantic Scholar
  网站后端/search route 异常，而不是指纹、WAF token 或 Node adapter；
- fresh DR E2E 确认 `semantic_scholar_internal` 被实际调用一次，经代理等待
  `45.010s` 后返回 0 条；其他 provider 继续完成检索，整轮得到 75 篇全文。

因此 provider 的接线和 WAF 前半链路已验证，但截至本次复验不能声称内部
search route 当前可用。保持默认关闭是必要约束，而不是保守偏好。

### 6.3 已知验证边界

- 当前 direct 与显式代理使用相同公网出口，不能用来复现 07-23 的异出口
  `403/200` 对照；
- 早期 `5/5` 成功与稍后真实 Chrome `500/504` 说明可用性会随上游状态变化；
  需要跨日记录最终 search route，不能只监控 challenge 是否解出；
- 尚未观察 AWS 切换 challenge type 时的真实失败日志；
- 全文件 lint 仍报告 `src/Types/Settings.ts` 原有的
  `llmRolesSchema` unused 问题，该行在本次修改前已存在，与 provider
  接入无关。

## 7. 后续维护规则

1. challenge 失败时先保存 challenge.js hash 和阶段状态，不保存 token；
2. 若 challenge type 不再是 `network_bandwidth`，先检查上游 `pytr`/
   `xKiian`，不在生产代码里静默硬编码新默认；
3. route、transport、solver 三层分别诊断；
4. 若加入 token cache，key 至少包含 proxy/route、UA profile、challenge
   script hash 和 WAF endpoint；
5. 不把 Internal provider 用作 Graph API citation/recommendation 的隐式替代；
6. 默认启用策略只有在真实用户需求和跨日稳定性证据出现后再评估。
