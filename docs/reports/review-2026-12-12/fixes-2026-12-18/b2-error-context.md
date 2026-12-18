# b2-error-context 交付记录（INF-02）

分支 `fix/b2-error-context`，提交 `ae52bdd7`。

## 1. 处理的条目

**INF-02（P2）**：`withErrorContext` 对 DOMException 抛 `TypeError`，对 AggregateError 丢掉内部错误，`classifyError` 随之抛错。

- 根因：副本用 `Object.assign(Object.create(proto), error)` 构造，只复制可枚举自有属性，随后给 `message` 赋值。
  - DOMException 没有自有的 `message`，`message` 与 `name` 都是原型上只有 getter 的访问器，赋值抛 `TypeError`，原始 TimeoutError 被覆盖。副本即使不赋值，读 `name`、`code` 也会抛 "Value of this must be of DOMException"，因为内部状态不在副本上。
  - AggregateError 的 `errors` 是不可枚举自有属性，副本里为 `undefined`。`classifyError` 里 `instanceof AggregateError` 仍为真，遍历 `errors` 时抛 `TypeError`。
  - 另有两处会抛：`String(Object.create(null))` 抛 `TypeError`（`withErrorContext` 的非 Error 分支）；冻结的 DOMException 同样无法赋值。
- 做法：
  - `ErrorContext.ts` 新增 `relabeledError(error, message)`。普通错误用 `new Error(message, { cause })`，再 `setPrototypeOf` 到原型，复制除 `message`、`stack`、`cause` 之外的全部自有属性描述符（含不可枚举与访问器），`stack` 沿用原值。DOMException 则重建为同名 `new DOMException(message, error.name)`，并把原异常挂为 `cause`，`name`、`code`、`instanceof DOMException` 全部保留。
  - `withErrorContext` 用 `errorText(error)` 取前缀后的正文，AggregateError 的空消息由内部错误补上，不再得到 `"[QuickSearch/x] "`。非 Error 的抛出值也经 `errorText`，由新增的 `thrownValueText` 处理空原型对象，不再抛错。
  - `ImpitError.ts` 的 `compactImpitError` 有同样的复制写法，改为调用 `relabeledError`（同一缺陷，只是 impit 错误的实际类型是普通 Error，之前未触发）。
  - `ErrorClassifier.ts` 里两处 `String(err)` 改为 `errorText(err)`，空原型对象不会再让分类或截断函数抛错。
- 改动文件：`src/Lib/Errors/ErrorContext.ts`、`ErrorClassifier.ts`、`ImpitError.ts`。**未改 `QueryExecutor.ts`**：它的 catch 分支本身没有缺陷，问题全在被调用的函数里。

## 2. 回溯结果

- `305afbe2`（2026-10-29，`docs/reports/2026-10-29-error-source-context.md`）引入 `withErrorContext`，目的是让页面、数据库 `errorMessage` 与历史回放三处看到同一条带来源的消息（快搜阶段、LLM 服务名与模型）。当时直接改原对象的 `message`。
- `c0a85ec2`（10-31）改为复制：同一个被拒绝的 Promise（例如打开 LanceDB）可能让几次运行同时失败，原先会在同一个对象上叠加前缀。该决定要保留：新实现仍然每次返回新对象，并在验证中确认第二次包装得到 `[b] shared` 而非 `[b] [a] shared`。
- `da2f8b2f`（12-04）在 `ImpitError.ts` 抄了同一写法；`8a018023`（12-09）让 `systemErrorCode` 读 `errors`。两处都依赖副本保留子类与 `errors`，新实现与此一致。
- 前缀必须出现在 `message` 中（数据库与回放只存 `message`），所以没有改成只靠 `cause` 或自定义字段。

## 3. 调研证据

- DOMException：`message`、`name`、`code` 是 `DOMException.prototype` 上的访问器，没有 setter，值存在内部槽。依据：WebIDL 规范（interface DOMException 的 `readonly attribute`），可信度高；Node 24.22 实测 `Object.getOwnPropertyDescriptor(DOMException.prototype, "message")` 为 `{get, set: undefined}`，自有属性只有 `stack`；`Object.create(DOMException.prototype).name` 抛 "Value of "this" must be of DOMException"。脚本 `probe.mjs`、`probe2.mjs`。
- AggregateError：`errors` 与 `message` 是不可枚举自有数据属性（ES2021 规范 AggregateError 构造器；实测 `Object.getOwnPropertyDescriptors`）。`Error.cause`（ES2022）同样是不可枚举自有属性。
- 重建后的 DOMException：`new DOMException(msg, name)` 的 `code` 由名称映射（TimeoutError 为 23，AbortError 为 20），实测保留；`Object.prototype.toString` 为 `[object DOMException]`，Sentry 的 `isError` 按这个标签识别，仍判为错误（`node_modules/@sentry/core/.../is.js`）。
- 副本的类型身份：`new Error(...)` 后 `setPrototypeOf` 到原型，`util.types.isNativeError` 与 `Error.isError` 为真（实测），pino 序列化按 `message` 为字符串判断（`node_modules/pino-std-serializers/lib/err-helpers.js`），副本满足。
- 反向检索：全仓无私有字段（`#x`）的 Error 子类，且 openai、anthropic SDK 错误类无访问器或私有字段，所以描述符复制对它们是安全的；未知的第三方类若有内部槽，同样的问题会出现在 `Object.create(proto)` 方案里，这里的 `new Error` 加原型替换只对"没有内部槽的普通 Error 子类"成立，已在注释中限定为 DOMException 例外。
- 来源质量：规范与 Node 实测为高；没有引用博客类材料。

## 4. 实现决定

| 决定 | 备选 | 理由 |
| --- | --- | --- |
| DOMException 重建为同名新实例 | 退成 `new Error` 加 `name`（报告建议） | 退成普通 Error 后 `instanceof DOMException`、`code` 失效，`classifyError` 与 Sentry 标签都靠 `name`/类型，重建能全部保留 |
| 普通错误用 `new Error` 再换原型 | `Object.create(proto, descriptors)`（报告建议） | 前者得到真正的原生 Error，`isNativeError` 为真，`stack` 与 `cause` 的创建方式与引擎一致；后者的对象不是原生 Error |
| 描述符复制（含不可枚举） | `Object.assign` | AggregateError 的 `errors` 与自定义不可枚举字段才能保留 |
| 前缀正文用 `errorText` | 直接用 `error.message` | AggregateError 消息为空时仍显示内部错误，与页面其他位置一致 |
| 不改 `classifyError` 的 `errors` 判断 | 报告建议加数组判断 | 副本现在保有 `errors`，且 `AggregateError` 的 `errors` 由引擎保证为数组，再加判断属于掩盖 |
| 不改 `QueryExecutor.ts` | 在 catch 里再包一层 try | 根治在被调函数，catch 分支无须变动，范围更小 |

## 5. 验证

复现脚本在 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/b2-error-context/`：`before.ts`（修复前输出 `before.txt`）、`after.ts`（`after.txt`），隔离数据目录运行。

修复前后对照（`withErrorContext(value, "QuickSearch/retrieval")`）：

| 输入 | 修复前 | 修复后 |
| --- | --- | --- |
| DOMException TimeoutError | 抛 TypeError | `name=TimeoutError`，`code=23`，`instanceof DOMException`，`classify=timeout`，`cause` 为原对象 |
| 冻结的 DOMException | 抛 TypeError | 同上 |
| DOMException AbortError、AbortError 类 | 原样返回 | 原样返回 |
| AggregateError（空消息，内含 ECONNREFUSED） | message 为 `[...] `，`errors` 丢失，`classifyError` 抛错 | message 为 `[...] connect ECONNREFUSED; second`，`errors` 长度 2，`classify=network` |
| ApiError 子类（含冻结的 RateLimitError） | 正常 | 正常，`code`、`retryable` 保留 |
| 字符串、null、undefined、对象、symbol | 正常 | 正常 |
| 空原型对象 | 抛 TypeError | 返回 `[object Object]` |
| 同一错误先后被两个来源包装 | 正确 | 正确（`[b] shared`） |
| impit 压缩（含不可枚举自有字段） | 丢字段 | 保留，`classify=network` |

快搜错误路径（`e2e.mts`：用 `executeQuery` 直接调用，经 `mentions` 的 `map` 在 try 内抛出指定值，写入隔离库，读回 `queries` 行；`e2e-before.txt`、`e2e-after.txt`）：

| 抛出值 | 修复前 | 修复后 |
| --- | --- | --- |
| DOMException TimeoutError | 向外抛 TypeError，行停在 `queued`，`errorMessage` 为空 | 行为 `error`，消息 `[QuickSearch/init] The operation was aborted due to timeout`，外抛仍是 `TimeoutError` |
| AggregateError | 行为 `error`，消息 `[QuickSearch/init] `（空） | 行为 `error`，消息含内部错误 |
| 字符串 | 正常 | 正常 |

调用点检索（`withErrorContext`）：仅 `QueryExecutor.ts:909` 与 `Providers/LLM/Errors.ts:23`（`wrapLlmError`）。后者的输入先经 `classifyLlmError`：DOMException TimeoutError 已转为 `TimeoutError`（ApiError），AbortError 原样返回，故不受该缺陷影响，但新实现对其同样成立。全仓检索 `name === "AbortError"` / `"TimeoutError"` 判定共数十处，包装后 `name` 不变，判定不失效。

命令：`yarn typecheck` 通过，`yarn lint` 通过，`yarn format:check` 只剩基线的 `src/Providers/CLAUDE.md`。

## 6. 提交

- `ae52bdd7` fix(errors): withErrorContext never throws and keeps AggregateError members and DOMException identity

## 7. 未处理与风险

- 复现脚本里的 `e2e.mts` 通过 `mentions.map` 抛错来模拟失败，没有走真实的 `AbortSignal.timeout` 抛出点。`HttpClient.fetchWithNodeTls` 的超时是否会不经 `withRetry` 冒到 QueryExecutor（报告写"可达性中"）未单独验证，修复后无论可达与否都不再出错。
- `relabeledError` 的普通分支假设错误类没有私有字段或内部槽。仓库内已核对没有此类子类；将来若引入带 `#私有字段` 的 Error 子类，副本对其方法的访问会抛错，需要像 DOMException 那样单列。
- `TaskRegistry` 对 `queryRunSettled` 里 `errorKind` 抛错的吞掉处理（"Task outcome reporting failed"）不在本条范围内，未改。
- 不涉及数据库结构，正式库无需同步。
