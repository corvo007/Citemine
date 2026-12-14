# LLM / Embedding / Reranker 提供方、模型能力表、提供方注册与设置服务 审查报告

范围：`src/Providers/{LLM,Embedding,Reranker}/**`、`src/Lib/Models/**`、`src/Lib/ProviderRouting/**`、`src/Services/{Settings,LlmDiagnostics,ProviderInstances}.ts`、`src/Lib/DefaultSettings.ts`、`src/Types/{Settings,ProviderSettings,ModelRoles}.ts`。因主题相关，也读了 `src/Server.ts` 的 `CITEMINE_API_KEY` 段、`frontend/src/Features/Onboarding/SiliconFlow.ts` 以及若干调用方。仓库 HEAD 76380914，只读审查。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 1 |
| P2 | 14 |
| P3 | 10 |

总体评价：主干符合规范。8 个角色之间没有兜底，`getSettings()` 每次现读（实测解析约 0.06 ms），Anthropic 的 `max_tokens` 只读本地表，缺凭证会停用并 warn，模型表刷新失败保留旧表。主要问题有三类：

1. 工具调用被截断后仍被当成完整调用执行（OpenAI 兼容、Anthropic、Gemini 三条路径）。
2. 重试与限流没有端到端设计：SDK 内部重试叠加，`Retry-After` 没人解析，`pMap` 失败后兄弟请求不取消。
3. 设置层的几处默认值与覆盖行为违反了「不补参数、保留凭证」的约定。

## 发现

### [MDL-01] P1 · D（#73 / 原则 12）· `stop_reason=length` 时被截断的工具调用仍被执行

位置：`src/Providers/LLM/index.ts:314-337`、`src/Providers/LLM/OpenAI.ts:212-223`、`src/Providers/LLM/Anthropic.ts:231-250`、`src/Providers/LLM/Gemini.ts:147-175`。对比 `src/Providers/LLM/OpenAIResponses.ts:123-125`。

证据：

```ts
// index.ts:326  chatWithTools 唯一的"坏响应"检查
if (resp.text.trim().length === 0 && resp.toolCalls.length === 0) { throw ... }
// OpenAIResponses.ts:123  只有这一条路径拒绝截断的工具调用
if (response.output.some((item) => item.type === "function_call" && item.status === "incomplete")) {
  throw new ProviderError("OpenAI tool call exceeded the output token budget; increase Max tokens", ...
```

分析：

- OpenAI 兼容路径把增量拼出的 `arguments` 原样返回，不看 `finishReason`。
- Anthropic 的 `stream.finalMessage()` 在 `stop_reason: max_tokens` 时，SDK 用 `partialParse` 补全 `tool_use.input`（`MessageStream.js:504`）。
- Gemini 只映射成 `stopReason: "length"`，同样不拒绝。
- 下游 `Services/Query/DeepResearch/Tools.ts:107` 用 `sanitizeLlmArgs(JSON.parse(jsonrepair(call.arguments)))` 解析。我实测 `jsonrepair('{"paperIds":["a1","b2","c')` 得到 `{"paperIds":["a1","b2","c"]}`，所以半截参数会作为合法参数执行，例如少一半的 `paperIds`，或被截短的 `query`。
- 全仓对 `stopReason === "length"` 的处理只有三处（`AgentLoop.ts:283`、`AgentLoopSupport.ts:217`、`FollowUpExecutor.ts:355`），都是针对文本，没有针对工具调用。
- 触发条件：模型条目显式配了较小的 `maxTokens`，或网关有单次上限，加上思考型模型。一键配置给 DeepSeek 的 `maxTokens` 是 8192，12-07 的报告记录了网关在 8,192 处硬停，所以 DR 里长 `batch_execute` 或 `add_to_library` 参数被截断是现实路径。

建议：在 `chatWithTools` 的 facade（`index.ts`）统一判断 `resp.stopReason === "length" && resp.toolCalls.length > 0`，抛 `ProviderError(..., retryable:false, {stopReason})`，并提示调大 Max tokens。三个适配器不必各自实现。

置信度：中高。代码路径已核实；线上是否出现过半截参数我没有观察到。

### [MDL-02] P2 · C/D（原则 9、安全）· 应用预设保留凭证时，不核对服务地址就复制密钥，且会用空值覆盖预设里的密钥

位置：`src/Services/Settings.ts:393-404`（`copyCredentials`），默认值见 `frontend/src/Lib/Api/Client.ts:233`、`frontend/src/Pages/SettingsPage.tsx:114`。

证据：

```ts
const currentProvider = currentProviderByKey.get(provider.id || `${provider.name}:${provider.apiHost}`);
return currentProvider != null ? { ...provider, apiKey: currentProvider.apiKey } : provider;
...
updated.embedding.apiKey = current.embedding.apiKey;
updated.reranker.apiKey = current.reranker.apiKey;
updated.zotero.bbtToken = current.zotero.bbtToken;
```

分析：

- 泄漏：LLM 服务只按 `id` 匹配，embedding/reranker 无条件复制，都不比较 `apiHost` / `baseUrl`。
  - 导入第三方预设文件，其中 id 为 `prov_siliconflow` 但 `apiHost` 指向别处，再用前端默认的 `keepCredentials=true` 应用，本机的 SiliconFlow 密钥就会作为 `Bearer` 发往该地址。
  - 普通用户把预设切到另一家 embedding 服务，也会把旧服务的密钥发给新服务。
- 抹除：当前值为空时（例如 `resetSettings` 之后从界面恢复预设），预设里的 embedding / reranker / Zotero 密钥会被 `""` 覆盖。
  - LLM 服务因为没有匹配项反而保留预设密钥，两类行为不一致。
  - `disableMissingCredentials` 不覆盖 embedding / reranker，所以会表现为启动后 401。
- CLI 路径不受影响，其 `keepCredentials` 默认是 false。

建议：只在「当前密钥非空且规范化后的主机相同」时复制，否则保留预设自带的值。embedding / reranker 的 `apiKey` 加 `.meta({ secret: true })`，让 `copyCredentials` 和 `configuredSecrets` 共用同一份元数据（现在两处手写，注释里要求「保持同步」）。

置信度：高（代码行为）。「导入他人预设」是否为受支持的使用方式取决于产品，所以定为 P2。

### [MDL-03] P2 · B · LLM 适配器的 SDK 默认重试与外层重试叠加，最坏 9 次请求，且绕过限流退避

位置：`src/Providers/LLM/OpenAI.ts:70,115,156`、`Anthropic.ts:139,169,200`、`OpenAIResponses.ts:80`。对比 `Discovery.ts:31,38` 显式设了 `maxRetries: 0`。

证据：`new OpenAISDK({ baseURL: openAIBaseUrl(config.baseUrl), apiKey: config.apiKey })` 没有 `maxRetries`。我核对了 `node_modules/openai/client.js:148` 与 `@anthropic-ai/sdk/client.js:72`，默认都是 `maxRetries ?? 2`。

分析：

- 外层 `chatComplete` / `chatWithTools` 是 `withRetry(attempts:3)`，`streamChat` 是 `streamWithPreTokenRetry`（3 次）。每次尝试内部 SDK 还会自己重试 2 次（429、5xx、408、409、连接错误），所以一次逻辑调用最多 9 次 HTTP 请求。`callWithGateRetry` 的 2 次中断等待再乘一层。
- SDK 的退避只有 0.5~8 s，429 时先于 `withRetry` 的 `rateLimitFloorMs`（10 s 起）打到限流端点，外层的限流退避和 `ServiceHealth` 计数都失效。
- `LocalRetrieval.ts` 的注释已经把「又加一层让一次挂起变成九次尝试」当作教训。

建议：这三个适配器的 SDK 客户端统一 `maxRetries: 0`，重试只留 `withRetry` / `streamWithPreTokenRetry`。

置信度：高。

### [MDL-04] P2 · A/B · 所有 429 都没有读取 `Retry-After`，`retryAfterMs` 分支是死代码

位置：`src/Providers/LLM/Errors.ts:45`、`Embedding/OpenAICompatible.ts:146-152`、`Embedding/VLLMMessages.ts:140-147`、`Reranker/OpenAICompatible.ts:110-116`、`Reranker/VLLMScore.ts:118-124`。消费方：`Lib/Concurrency/Retry.ts:65`、`HostCooldown.ts:34`、`LLM/index.ts:162`。

证据：

```ts
if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);   // 没有 details
// HostCooldown.ts: rawWait = error.details?.["retryAfterMs"]  → 永远 undefined → 固定 5 s
```

分析：

- `parseRetryAfter` 已存在（`Retry.ts:85`），OpenAlex、EasyScholar、DatabaseShared 都在用，但 LLM、Embedding、Reranker 这三类流量最大的端点没接。
- 因此 `HostCooldown` 恒为 5 s，`withRetry` 走「无 Retry-After」的 10/20 s 兜底，`streamWithPreTokenRetry` 的 `retryAfterMs` 读取永远为 0。
- SiliconFlow 的 TPM 限流（见 `docs/research/2026-11-09-llm-provider-concurrency.md`）窗口明确，过早重试只会烧掉剩余尝试次数。
- 反过来，端点要求等待 1 s 时也要多等 10 s。

建议：`throwForStatus` 里读 `response.headers.get("retry-after")`，`new RateLimitError(msg, svc, { retryAfterMs })`。LLM 侧从 SDK 错误的 `headers` 读取。

置信度：高。

### [MDL-05] P2 · A/B（原则 8）· `pMap` 首个失败后，已在途的兄弟请求不取消，继续重试并占用限流槽

位置：`src/Providers/Reranker/Batched.ts:67-81`、`src/Providers/Embedding/OpenAICompatible.ts:60-85`、`Embedding/VLLMMessages.ts:51-68`。

证据：`pMap(tasks, ..., { concurrency, signal })` 的 `signal` 只是调用方传入的信号，没有内部的 `AbortController`。我用 p-map 7.0.4 实测：一个任务在 20 ms 抛错，调用方 21 ms 就拿到 rejection，其余已启动的任务仍运行到 300 ms 结束。

分析：

- 重排的一个批次失败（含耗尽 3 次重试，最坏 3×30 s + 退避约 91 s）后，同批其余在途请求并发数最多 `concurrency` 个，会继续跑完整的重试周期。
- 它们占用进程级共享的 `rerankerRequestLimiter` / `embeddingRequestLimiter`。调用方已因失败返回并进入降级（`CandidateRanking` 的 catch，或快搜报错），后台仍在消耗限流额度，挤占下一次检索。
- 这正是 architecture.md 里记录的「Online 快搜长尾：reranker 超时重试」的放大器。
- Embedding 的 `stopOnError:true` 同理。

建议：在 `rerankQueriesBatched` 与 `embedBatch` 内建 `AbortController`，用 `AbortSignal.any([signal, inner.signal])` 传给下游。任一任务失败时 `inner.abort()`。

置信度：高（行为已实测；调用链已读）。

### [MDL-06] P2 · A · 缓存的模型表会永久遮住随版本升级的内置表

位置：`src/Lib/Models/ModelCapabilities.ts:102-125`、`140-143`。

证据：

```ts
for (const path of [CACHE_PATH, BUNDLE_PATH]) {   // 第一个能解析且 size>0 的就返回，不合并
  ...
  if (loaded.size > 0) { cache = loaded; ...; return cache; }
```

分析：

- 用户电脑上只要成功刷新过一次，`${DATA_DIR}/model_capabilities.json` 就永远优先于 `resources/` 里的新版快照。
- 升级后新版快照新增了模型（如新发布的 Claude），而缓存里没有，查询得到 `null`。Anthropic 的 `maxTokens()` 会因此抛出非重试的「no output limit in the local model catalog」。
- 刷新需要直连 `openrouter.ai`。大陆用户无代理时刷新持续失败，只有一条 warn，问题不会自愈。`refreshModelCapabilities` 的 24 h 新鲜度判断读的是缓存文件的 mtime，进一步推迟刷新。
- 文档写的是「cache → bundle」的优先级，没有写成「互相遮蔽」，也没有说明有意为之。

建议：内置表作底，缓存表覆盖（按 key 合并）。或者缓存文件的 mtime 早于内置资源时丢弃缓存。

置信度：中高。取决于升级后是否真的出现新增模型。

### [MDL-07] P2 · A · 带日期后缀的 Claude 模型 ID 在能力表里查不到，Anthropic 生成直接失败

位置：`src/Lib/Models/ModelCapabilities.ts:61-67`（`lookupNames`）、`src/Providers/LLM/Anthropic.ts:10-21`。

证据：我用 `resources/model_capabilities.json` 复现了 `lookupNames` 的三个候选键。

| 输入 | 命中结果 |
| --- | --- |
| `claude-sonnet-4-5-20250929` | 未命中 |
| `claude-haiku-4-5-20251001` | 未命中 |
| `claude-opus-4-1-20250805` | 未命中 |
| `claude-sonnet-4-5` | 命中（`claude-sonnet-4.5`） |

分析：

- Anthropic Models API（设置页「发现」功能的数据源）返回的正是带日期的 ID。用户从发现列表加入模型且不填 `maxTokens` 与「能力名」，生成时抛错，要求手填。
- `-5-5` 到 `.5` 的转换已处理，只是日期后缀没剥。

建议：`lookupNames` 增加去掉末尾 `-\d{8}` 后的候选；或在发现列表里把 `baseModel` 按 ID 去日期后预填。

置信度：中高。

### [MDL-08] P2 · D（#73）· `chatComplete` 丢弃终止原因，被截断的回复被当成完整结果

位置：`src/Providers/LLM/index.ts:112-129`。调用方：`Services/Query/DeepResearch/ContextCompression.ts:271-277`、`Services/Query/QueryPlanner.ts:61-80`。

证据：

```ts
for await (const chunk of streamChatOnce(systemPrompt, userMessage, config, signal, onUsage)) chunks.push(chunk);
return chunks.join("");          // 没有传 onFinish；空串也直接返回
```

分析：

- 压缩摘要（`ContextCompression`）只校验「非空且不比原文长」，被 `max_tokens` 截断的摘要会替换掉整段历史，上下文静默丢失。
- 规划器（`QueryPlanner`）在 `JSON.parse` 失败后走 `jsonrepair`，截断的计划被补全并通过校验，缺失字段静默用默认值（`rewrites`、`keyphrases` 退化为原问题）。
- #73 的规则是「任何流结束即成功的消费端都要检查终止原因和输出长度」。`chatComplete` 恰好是 facade 层的这个消费端，但其他消费端（回答、判读）各自传了 `onFinish`，只有它没有。

建议：`chatComplete` 内部接 `onFinish`。`length` 时抛 `ProviderError`（或返回 `{ text, finishReason }` 让调用方决定），空正文抛 `ProviderError`。

置信度：中。触发需要实际被截断，规划与压缩的输出通常较短。

### [MDL-09] P2 · A · Reranker 不像 Embedding 那样规范化 `baseUrl`，尾部斜杠导致 `//rerank`

位置：`src/Providers/Reranker/Factory.ts:7-9`、`OpenAICompatible.ts:82`、`VLLMScore.ts:90`。对比 `Embedding/Factory.ts:20`。

证据：

```ts
// Embedding/Factory.ts
config = { ...config, baseUrl: config.baseUrl.trim().replace(/\/+$/, "") };
// Reranker：直接 `${this.config.baseUrl}/rerank`
```

分析：

- `httpUrlSchema` 只校验 http(s)，不裁剪。设置页（前端）也没有裁剪（我 grep 过 `Pages/Settings`）。
- 用户填 `https://api.siliconflow.cn/v1/` 时，embedding 正常，reranker 请求 `.../v1//rerank`，许多网关返回 404，设置页单独验证 reranker 才暴露。
- `rerankerRequestLimiter` 的 key 和 `HostCooldown` 也因斜杠不同而分裂。
- `Routes/Settings.ts:354,375` 只去掉一个斜杠，可见作者预期会有尾斜杠。

建议：把规范化放进 `createRerankerProvider`（与 embedding 一致），或放在 `rerankerConfigSchema` 的 transform 里一次做掉。

置信度：中高（`//` 的实际表现依赖上游网关）。

### [MDL-10] P2 · A/D · 无密钥的本地 LLM：发现与测试支持，预设应用与预检却拒绝

位置：`src/Types/Settings.ts:50`（`apiKey ... .meta({ secret: true, required: true })`）、`src/Services/Settings.ts:177`、`src/Services/Preflight.ts:69`；对比 `src/Providers/LLM/Discovery.ts:30`。

证据：

```ts
// Discovery.ts  明确支持空密钥
defaultHeaders: provider.apiKey.length === 0 ? { Authorization: null } : undefined,
// Preflight.ts
if (config.apiKey.length === 0 || config.baseUrl.length === 0) problems.push({ kind: "roleServiceIncomplete", role });
```

分析：

- architecture.md 写明 LLM、Embedding、Reranker 都支持「本地 vLLM 可选」。Embedding / Reranker 在 `authHeaders` 里只在 key 非空时发 `Authorization`，说明本地无密钥是受支持的场景。
- LLM 这一侧：
  - 「测试」能通过（`testLlmModel` 不检查密钥）。
  - 但 `applyPreset` / `resetSettings` 会因 `required` 把该服务置为 `enabled=false`。
  - 即使手工启用，`preflightCheck` 也会用 `roleServiceIncomplete` 拒绝所有运行。
- 三处对「空密钥」的判断互相矛盾。

建议：先确认产品意图。如果支持本地无密钥 LLM，就去掉 LLM 的 `required`，Preflight 只校验 `baseUrl`，并让适配器在空密钥时不发 `Authorization`。如果不支持，则 Discovery 的空密钥分支和 architecture.md 的措辞需要改。

置信度：中（是否为有意设计需要用户确认）。

### [MDL-11] P2 · C/D · 一键配置硬编码 `maxTokens: 8192`、`temperature`，违反「生成参数默认不配置」

位置：`src/Server.ts:262-277`、`frontend/src/Features/Onboarding/SiliconFlow.ts:53-68`。

证据：

```ts
{ id: SF_MODEL_ID, name: "DeepSeek V4.1 Flash", model: "deepseek-ai/DeepSeek-V4.1-Flash",
  maxTokens: 8192, temperature: 0.3 },
```

分析：

- CLAUDE.md：「思考与生成参数默认不配置：用户没显式设置就不补参数」。11-03 的计划也要求不配置贯穿「界面、保存、角色解析和最终请求」。这两处是系统替用户写入的默认值。
- 副作用：8192 成了 DR 写作、工具调用的硬上限，直接放大 MDL-01，也让 `finishTruncatedProse` 的续写频繁触发。
- `Server.ts` 与前端各有一份模型清单（id 相同，模型名相同），是原则 5 说的并行副本，改一处另一处会漂移。
- 我没有在 `docs/plans/` 找到把 8192 保留在一键配置里的记录。`70c75b9a`（12-07）只加了 judge 条目。

建议：去掉这两份清单里的 `maxTokens` / `temperature`（保留 `thinking: "disabled"`，它有 11-07 的实测依据）。清单只留一份，前端取后端。若 8192 是用户有意保留的，需补一条文档记录。

置信度：中（是否有意保留需确认）。

### [MDL-12] P2 · A · 设置了 `CITEMINE_API_KEY` 时，每次启动都会覆盖服务地址、启用状态，并丢掉 `concurrency`

位置：`src/Server.ts:247-257`（`sfProvider`）、`305-325`（embedding / reranker）。

证据：

```ts
const sfProvider = { id: existing?.id ?? ..., name: existing?.name ?? ..., type: "openai" as const,
  apiHost: SILICONFLOW_HOST, apiKey, enabled: true, models: existing?.models ?? [...] };
...
saveEmbedding({ ...s.embedding, provider: "siliconflow", baseUrl: SILICONFLOW_HOST, apiKey, model: s.embedding.model });
```

分析：

- 注释写「Later starts only refresh the key」，实际行为更多：
  - `apiHost` 被固定为国内站，国际站用户（onboarding 支持 `api.siliconflow.com`）每次启动被改回。
  - 用户手动停用的服务被重新 `enabled: true`。
  - `sfProvider` 没有展开 `existing`，用户配置的 `concurrency` 丢失（对低配额账户很关键，见 `llmGateFor`）。
  - embedding / reranker 的 `provider` 与 `baseUrl` 同样被覆盖。
- 属于「前提漂移」：env 变量的语义从「初次创建」变成了「每次覆盖」。

建议：已存在时只更新 `apiKey`（`{ ...existing, apiKey }`），embedding / reranker 同理，且仅当其 `baseUrl` 指向 SiliconFlow 时才覆盖密钥。

置信度：中。

### [MDL-13] P2 · B · vLLM 视觉向量不受限流器约束，且调用方对所有图片无界并发

位置：`src/Providers/Embedding/VLLMMessages.ts:73-98`。调用方 `src/Services/Ingestion/EmbeddingWriter.ts:134-141`。

证据：`embedVisual` 直接 `withRetry(() => this.embedWithContent(...))`，没有 `embeddingRequestLimiter`。调用方 `Promise.allSettled(visualEmbeddings.map(async ...))` 没有并发上限。

分析：

- 每张图都 `readFile` 后转 base64 并放进 JSON 请求体（体积约 1.33 倍）。一篇图多的论文会同时发出 N 个大请求，并同时把 N 张图及其 base64 字符串放在内存里。
- 文本侧受 `RequestLimiter` 约束，注释里明确写了为什么要进程级限流。
- 默认 `skipImages: true`，只在用户启用视觉向量且用 vLLM 时触发。
- 另外，`embedVisual` 的 `catch` 吞掉所有错误并退回文本，包括 `AbortError`：取消时会多打一条误导性的 warn（随后抛 `AbortError`）。

建议：`embedVisual` 复用 `embeddingRequestLimiter`；调用方用 `pMap` 加并发上限。`catch` 先重抛 `AbortError`。

置信度：中。

### [MDL-14] P2 · A · Gemini 适配器把每个工具结果拆成独立的 user 回合，并行调用的往返可能被拒

位置：`src/Providers/LLM/Gemini.ts:25-28`。对比 `Anthropic.ts:76-88`（会合并连续 tool_result）。

证据：

```ts
return { role: "user" as const, parts: [{ functionResponse: { name: m.role === "tool" ? m.name : "", response: { result: m.content } } }] };
```

分析：

- DR 的 `scheduleToolCalls` 会在一步内并行发起多个调用，history 里是多条连续的 `tool` 消息。Anthropic 适配器专门合并成一个 user 消息，Gemini 适配器没有合并。
- Gemini API 对 functionCall 回合之后的 functionResponse 数量有校验，文档与社区反馈里的典型错误是「function response parts 数量与 function call parts 不一致」。
- `functionResponse` 也没有带回 `id`，与 `functionCall.id` 不对应。
- 验收记录（`2026-11-03-model-test-and-discovery.md`）只有本地协议服务和模型发现，没有看到真实 Gemini 的并行函数调用往返。

建议：连续的 `tool` 消息合并成同一个 `role:"user"` 内容的多个 `functionResponse` part，并带上 `id`。

置信度：低。需要用真实 Gemini 做一次「一步两个并行调用」的往返，才能确认是否被拒。

### [MDL-15] P2 · C · 多处 `as unknown as`、`as Record<string, unknown>`、`as number`，以及用 `Record<string, unknown>` 代替真实类型

位置：

- `src/Providers/LLM/OpenAI.ts:39-42,100,142,205`
- `src/Providers/Embedding/VLLMMessages.ts:129-130`
- `src/Providers/LLM/Gemini.ts:12,16,157,180-181`
- `src/Providers/LLM/Anthropic.ts:213,227`

证据：

```ts
chunk.usage as unknown as Record<string, unknown>                          // OpenAI.ts ×3
const raw = parsed as unknown as Record<string, unknown>;                  // VLLMMessages.ts:129
(usageMeta as Record<string, unknown>).cachedContentTokenCount as number   // Gemini.ts:181
```

分析：

- CLAUDE.md 的禁止模式明文包括 `as unknown as T`、`as Record<string, unknown>` 绕过窄化、`Record<string, unknown>` 代替真实类型。
- OpenAI 的 usage 扩展字段（`prompt_cache_hit_tokens`、`prompt_tokens_details.cached_tokens`）适合用一个 Zod schema 解析。
- VLLM 的响应 schema 是 `.passthrough()`，只需声明 `usage` 就不需要强转。
- Gemini 的 `cachedContentTokenCount` 在 SDK 类型里已存在（`genai.d.ts:2221`），强转没有必要。
- `Gemini.ts:12,16` 的 `Array<Record<string, unknown>>` 应换成 SDK 的 `Content` / `Part` 类型。

建议：为 usage 写一个 lenient Zod schema 并复用。其余强转直接删。

置信度：高。

### [MDL-16] P3 · C（原则「provider 自包含」）· `Lib/Models` 里按 provider 名和模型名分支，不在文档记录的例外里

位置：`src/Lib/Models/EmbeddingIdentity.ts:62-63,75-79`、`EmbeddingInput.ts:18`。

证据：

```ts
if (config.provider === "vllm") return 1;
return config.provider === "siliconflow" && config.model === "Qwen/Qwen3-VL-Embedding-8B" ? 8 : null;
```

分析：

- 文档只保留了 `browser_extension` 和三个工厂 switch 作为例外。这里的 `inputFormat`、`visualCoverage`、`requestDimensions`、批大小上限都与 `Factory.ts` 的 switch 平行维护，新增 provider 时要改两处。
- `config.model === "Qwen/Qwen3-VL-Embedding-8B"` 是精确字符串比较，不像 `embeddingModelKey` 那样忽略前缀和大小写。同一模型经其他网关以不同名字提供时，8 的批上限不生效，会触发「response indices must cover each input exactly once」这个非重试错误。

建议：把这些能力作为 provider 类的静态属性（或 `EmbeddingProvider` 上的只读字段）暴露，`EmbeddingIdentity` 从它读取。批上限的模型判断用 `embeddingModelKey`。

置信度：高（规则层面）；模型名不一致的实际影响为中。

### [MDL-17] P3 · A · Embedding 的请求限流器只能扩容，不能缩容

位置：`src/Providers/Embedding/RequestLimiter.ts:23`。对比 `Reranker/RequestLimiter.ts:19-20`、`LLM/index.ts:30`。

证据：`if (concurrency > existing.max) existing.resize(concurrency);`

分析：用户因 429 把 embedding 并发调低后，限流器保持原来的更大值，直到重启。另外，同一端点上 vLLM 默认 16 与 OpenAI 兼容默认 4 的实例交替使用时，上限只涨不落。`Semaphore.resize` 本身支持缩容并正确处理在途请求。

建议：与 reranker 一致，`existing.max !== concurrency` 时调用 `resize`。

置信度：高。

### [MDL-18] P3 · A · Reranker 的 `instruction` 只在模型名精确包含 `Qwen3-Reranker`（区分大小写）时发送，且 vLLM 路径从不发送

位置：`src/Providers/Reranker/OpenAICompatible.ts:75-79`、`VLLMScore.ts`（无）。

分析：设置页对所有 reranker 都展示 `instruction` 输入框（`SectionsEmbeddingReranker.tsx:145`）。小写名（本地 vLLM 常用的 `qwen3-reranker-8b`）静默不发送，vLLM `/score` 路径完全不发送。embedding 侧已有 `embeddingModelKey` 做大小写无关的比较。

建议：用同一个规范化函数做判断；vLLM 路径是否支持 instruction 需要核对，不支持时在设置页提示。

置信度：高（代码行为）。

### [MDL-19] P3 · C · 死代码

位置与证据（全仓 grep，含 scripts/desktop/frontend，未发现调用方）：

- `Services/ProviderInstances.ts:10` `getEmbeddingProvider()` 无调用方。该文件现在只缓存 reranker，且唯一调用方是 `Online/CandidateRanking.ts`；同一目录的 `Query/Reranker.ts:21` 每次直接 `createRerankerProvider(...)`，是并行路径。
- `Providers/LLM/index.ts` 的 `streamChatWithHistory` / `streamChatWithHistoryOnce`（约 50 行）没有调用方。`Anthropic.ts:167-196`、`Gemini.ts:83-113`、`OpenAI.ts:110-150` 里的 `streamHistory` 也因此不可达，只有 Responses 版被 `stream()` 内部复用。
- `Lib/Models/ModelCapabilities.ts:204` `invalidateModelCapabilities`、`Lib/ProviderRouting/SourceScoring.ts:96,126` `getAllSourceScores` / `resetSourceScores`、`Lib/Concurrency/HostCooldown.ts:46` `clearHostCooldowns`（注释写「primarily for tests」，项目不写后端测试）。
- `CallTelemetry.ts:119-123` `startLlmCall(_kind, _inputChars, _messages)` 三个参数全未使用，`end(error, extra)` 的 `extra` 也未使用。`index.ts` 每次调用仍会计算 `promptChars(messages)` 来传入。

建议：删除。

置信度：高。

### [MDL-20] P3 · C（原则 5）· 三个适配器里 `stream` / `streamHistory` 是逐行复制的两份

位置：`OpenAI.ts:65-150`、`Anthropic.ts:138-196`、`Gemini.ts:52-113`。

分析：`OpenAIResponses.ts:29-40` 已经用 `stream → streamHistory` 的委托写法。其他三个适配器各复制了一份约 40 行的循环，修 #73 这类问题要改两遍。做完 MDL-19 的清理后，剩下的 `stream` 可以统一成 `streamHistory([system,user])`。

置信度：高。

### [MDL-21] P3 · C（原则 5）· `pruneStaleRoleAssignments` 重复实现了 `pruneRoleAssignments`，并让读路径写库

位置：`src/Services/Settings.ts:79-111`；对比 `src/Types/Settings.ts:255-272`、`src/Types/ModelRoles.ts`。

分析：

- 两处都是「清除指向不存在模型的角色」，前者手写两个角色名数组再循环，后者已基于 `knownModelIds` 完成同样的事。角色名列表又与 `llmRoleNameSchema` 重复一份。
- `getSettings()`（71 处调用）在发现陈旧 id 时会执行 `UPDATE settings ... version = version + 1`，没有走 `replaceSettings`。读操作产生了写入，并让用户设置页里已打开的表单在下一次保存时收到 409。触发概率低（只在引用的模型已不存在时）。

建议：`getSettings` 用 `pruneRoleAssignments` 计算，不再写库；留给下一次显式保存去持久化。

置信度：中。

### [MDL-22] P3 · A · 设置页对所有 provider 类型都展示「思考」开关，Anthropic 和 Gemini 选了也不会发送任何参数

位置：`frontend/src/Pages/Settings/SectionsModels.tsx:380-392`、`src/Providers/LLM/OpenAI.ts:55-60`、`Types/Settings.ts:35-39`。

分析：`thinkingParam` 只作用于 OpenAI 兼容端点（Responses 单独映射 `reasoning.effort`），`Anthropic.ts` 和 `Gemini.ts` 完全不读 `config.thinking`。architecture.md 写的是「显式开启 / 关闭才发送对应参数」。用户在 Claude 或 Gemini 条目上选「关闭」，没有任何效果也没有提示。

建议：对 `type !== "openai"` 隐藏该选择，或者补上对应参数（Anthropic `thinking`、Gemini `thinkingConfig`）。

置信度：高。

### [MDL-23] P3 · A · Responses 流中的 `error` 事件一律不可重试，与同文件 `response.failed` 的判断不一致

位置：`src/Providers/LLM/OpenAIResponses.ts:108`；对比 `114-118`。

证据：

```ts
if (event.type === "error") throw new ProviderError(event.message, "openai", false, { code: event.code });
...
throw new ProviderError(response.error.message, "openai", response.error.code === "server_error", ...)
```

分析：同一类流内故障，`response.failed` 的 `server_error` 会重试，`error` 事件里的 `server_error` / `rate_limit_exceeded` 不重试，也不映射为 `RateLimitError`，因此不进入 `HostCooldown` 与 `ServiceHealth`。

建议：抽出一个函数，按 `code` 统一映射为 `RateLimitError` / `ServiceUnavailableError` / `ProviderError`。

置信度：中。

### [MDL-24] P3 · A · `sortProvidersByScore` 总是把「有记录」的来源排在「无记录」之前，即使它的分数为负

位置：`src/Lib/ProviderRouting/SourceScoring.ts:108-117`。

分析：未知来源的 `getSourceScore` 约定为 0（中性）。但排序把 `hasScore` 全部放在前面，一个持续失败（`successEma→0`，分数约 -0.25）的来源会排在从未尝试的来源之前。注释写「Providers with no history retain their original relative order」，实际并非按分数混排。影响有限：级联里大多数来源很快都有记录。

建议：把无记录的来源按分数 0 参与排序，用稳定排序保持其相对顺序。

置信度：中。

### [MDL-25] P3 · C（安全）· 预设文件含明文密钥，却用默认权限写入

位置：`src/Services/Settings.ts:500-508`（`savePreset`）、`src/DB/Client.ts:20`（`mkdirSync(DATA_DIR, { recursive: true })`）。

分析：

- 仓库已有 `writeFileAtomicSync(..., { mode: 0o600 })`，且 `BrowserConnector/Bridge.ts:127,534`、`Lib/Mcp/ConfigFile.ts` 对敏感文件都是 0600。预设（含 LLM、embedding、reranker、搜索源的全部密钥）没有用。
- 本机 `data/presets/` 下 `dev.json` 是 `-rwxr-xr-x`，`app.db` 是 `-rw-r--r--`；数据目录本身是 `drwx------`，实际暴露面取决于目录权限。
- 临时文件固定叫 `${path}.tmp`，两个并发保存会互相覆盖（概率极低）。

建议：`savePreset` 改用 `writeFileAtomicSync(path, json, { mode: 0o600 })`；创建 `DATA_DIR` 时用 `mode: 0o700`。

置信度：中。

## 已检查未发现问题的方面

- 8 个模型角色之间没有兜底：`resolveAllRoles` 对未配置的必选角色返回占位符，由预检拒绝；judge、summarizer 缺省为 undefined。grep 未发现 `?? 其他角色` 的写法。`QueryTitle` 用 planner 命名、追问用 answer 属于文档化的用法，不是兜底。
- 「不补默认值」：OpenAI、Gemini、Responses 的 `max_tokens` / `temperature` / `thinking` 均为条件展开，没有偷偷补值。Anthropic 的 `max_tokens` 读本地表（三条路径一致，支持 `baseModel`、`5-5`→`5.5`，未知模型不发请求）。唯一的硬编码默认值在一键配置（MDL-11）。
- `getSettings()` 每次现读 DB 并 Zod 解析，没有缓存，所以不存在更新后失效的问题。实测 3.6 KB 的 payload 解析约 0.06 ms，不是性能点。所有 `save*` 对 LLM、embedding、reranker 调用了 `invalidateProviders()`。
- 凭证：`.meta({ secret })` 在 `keepSecrets` 中保留（搜索、PDF 源、OCR、全文）；`configuredSecrets` 覆盖 LLM、embedding、reranker、Zotero、代理密码与各 provider 的 secret 字段；Scrub、Mixpanel 与日志脱敏按值替换。缺凭证停用时有 `log.warn`。
- OpenAI Responses 的工具历史保留加密 reasoning items：`include: ["reasoning.encrypted_content"]` + `store:false`，`assistantMessageFrom` 经 `replayStateShape` 带回，`toResponseInput` 在 assistant 文本和 function_call 前回放。`response.incomplete`、`content_filter`、`refusal`、未完成的 function_call 都会抛错。
- 取消信号：`withRetry` 默认排除 `AbortError`；各层 `signal` 透传到 `http.fetch` 与 SDK；`cutShort` 区分取消与超时；`Semaphore` 的获取/释放/缩容逻辑正确。除 MDL-05 外没有发现断链。
- 注册表：所有 schema 联合成员（搜索 8、PDF 源 4、OCR 4、下载 1）都已注册；`DomainProviderMatrix` 从 schema 自动推导。注册表里没有业务逻辑，PMDA 的抽取能力经注册表注入符合文档。
- 模型能力表刷新：失败保留旧表、写临时文件再 rename、`refreshInFlight` 防并发、条目数阈值校验。
- Embedding 批大小、维度与索引校验（条数、索引覆盖、维度）完整，错误不可重试且信息清楚。查询向量缓存键包含 provider、endpoint、model、dimensions、maxInputChars、查询指令与文本。
- 文件大小：`Settings.ts` 514 行、`ProviderRegistry.ts` 383 行，均未超 600。
- 我在 `/private/var/folders/.../opencode/` 下临时写过一个计时脚本（仓库外），已在写完报告后删除。
