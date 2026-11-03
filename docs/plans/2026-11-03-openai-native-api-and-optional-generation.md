# OpenAI 原生 API 与可选生成参数

## 原因与用户决定

- 2026-11-03 用户报告 QuickSearch/answering 在 `api.openai.com` / `gpt-6.1-sol` 返回 `404 status code (no body)`。
- 实际配置为 `https://api.openai.com`，SDK 原样拼接 `/chat/completions`，遗漏 `/v1`；同凭证补 `/v1` 后，旧请求又被 `max_tokens` 不兼容错误拒绝。
- 用户随后明确要求：**最大 Token、温度和思考一样，都可以不配置**。不配置必须贯穿界面、保存、角色解析和最终请求，不能自动补回 4096 / 0.3。

## 实现

- 公共地址函数只为 OpenAI 官方根地址补 `/v1`，供 LLM、模型发现及健康检查复用；自定义兼容服务保留其路径。
- 官方 GPT-5+ 与 o 系列使用 Responses API，统一普通回答、历史消息与工具调用；其他兼容服务及旧 GPT 模型继续使用 Chat Completions。
- Responses 使用 `max_output_tokens`；两项参数仅在用户填写时发送。原生思考用 `reasoning.effort`，关闭映射为模型均支持的低强度，开启为 medium，不配置省略。明确填写的温度原样发送，模型不接受时返回其错误。
- Responses 设置 `store: false`，携带加密 reasoning items，工具循环两处历史追加都保留这些状态；流结束必须收到完成 / 不完整 / 失败事件，拒绝、过滤、截断工具调用与中断按失败处理。
- 模型条目与解析后配置取消生成参数默认值；新模型条目也不填数值。数字输入清空即 unset，温度 0 仍是明确配置；CLI 与空回答诊断显示未配置状态。
- OpenAI / Gemini 的空值直接省略；Anthropic Messages 强制要求 max_tokens，因此留空时读取本地模型表的输出上限（下方 Session 2 修订），温度留空省略。
- 不支持的参数 / 数值错误不重复重试。

## 当前状态与验证

- 代码实现完成；类型检查、lint、完整生产构建通过。
- 5 个相关前端测试文件共 10 项通过，包括清空、保存时省略字段以及温度 0。
- 真实 OpenAI：根地址流式回答、工具调用后续答、历史消息流式回答成功；思考开启时两个并行函数调用及结果续答成功。
- 真实 OpenAI：最大 Token / 温度均省略时返回 `OPENAI-DEFAULTS-OK`；明确 temperature=1 成功，0.3 被模型拒绝，保留服务端语义。
- 真实 Anthropic：模型上限返回 128000，两项均未配置时回复 `ANTHROPIC-DEFAULTS-OK`。
- 真实工具调用样例未返回 reasoning item；加密 reasoning 的往返结构已接线，其实际返回仍依赖模型和具体任务。
- :3000 已更新。保存 OpenAI Host 为 `https://api.openai.com/v1`，清除该模型的两项数值，思考保持不配置；其他 provider 和角色分配逐项比较未变。设置变更前的本地快照保存在 `data/backups/settings-before-openai-20261103.json`（0600，不入 Git）。
- 重新启动后两项仍省略，Host / 模型 / 思考保持；生产设置页经浏览器核对，空数字框显示不配置说明。
- 官方根地址的模型发现返回 200、134 个模型，包含所配置模型。
- 用原失败问题新建 local 快搜 `q-1793682845051-6qz6z7`，约 40.1 秒完成，1718 字符回答、1011 次正文增量；重启后记录仍是 done。旧失败记录未改写。
- 按项目要求由弱模型在无源码上下文下做 MCP 黑盒：本地全文搜索、详情与段落读取、复用到临时库并核对成功。首次调用发生在持久化重启窗口，恢复后重试成功；本地 paperId 不能作为 ingest_papers 的在线 candidateId，改按公开工具契约使用 add_to_library，拒绝符合预期。临时库由根 agent 清理。

## 下一步与范围

- 本轮修复及本机验证完成，无剩余必做项。
- 本次不重新制作桌面安装包 / Docker / SEA，也不推送既有的本地提交。

## 官方依据

- [OpenAI GPT-6.1 Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol)：工具调用使用 Responses。
- [OpenAI Responses 迁移](https://developers.openai.com/api/docs/guides/migrate-to-responses)：输入项、工具结果及无状态 reasoning 回放。
- [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create)、[Models API](https://platform.claude.com/docs/en/api/models)：Messages 的 max_tokens 与模型公布的上限。

## Session 2：本地模型表与后台刷新（2026-11-03）

### 决定与原因

用户继续询问第三方中转是否会请求官方，并提出「要不我们本地做个表，定期从第三方 API 拉取」。此前实现查询的是配置中的服务地址：第三方中转会收到其自己的 Models 查询；部分中转只有生成接口，增加这项依赖会让留空参数无法使用。

现有 `ModelCapabilities.ts` 已从 OpenRouter 下载公共模型表，用于上下文和价格，故复用同一数据源及 cache → bundle 读取路径。生成阶段只读本地；原先逐个服务查询模型信息的实现已移除。

### 实现

- Anthropic 三条调用路径统一取本地 `maxOutputTokens`，用户填写的数值优先；真实模型别名经已有 `baseModel` 匹配，并支持 Claude 原生 `5-5` 与表中 `5.5` 的写法。
- 未提供输出上限的模型保留 null，删除旧的猜测值 4096；没有可用上限时明确提示填写能力匹配名或最大 Token，生成前不发模型查询。
- daemon 启动时检查缓存新鲜度，24 小时内不重复请求；运行期间每 24 小时后台刷新，退出时清理定时器。更新失败继续使用原表，成功后原子替换磁盘文件并刷新内存；并发刷新合并为一次。
- OpenRouter 表描述其平台中的模型 / provider 能力，不能保证任意中转的实际限制；手填值可覆盖公共表。

### 验证与当前状态

- 类型检查、lint、完整构建及 4 项相关前端测试通过。
- 不支持任何模型查询接口的本地 Anthropic 协议服务：普通回答、历史回答、工具调用均成功，只有三个 `/v1/messages` POST，没有 GET；留空得到 128000，手填 max=64 / temperature=0 完整保留，未知模型不发请求、不猜输出上限。
- 真实 Claude Sonnet 5.5 调用返回 `LOCAL-TABLE-OK`，网络记录只出现一个 `/v1/messages` POST，无 Models 查询。
- 隔离数据目录实测公共 API 下载、同时刷新去重、24 小时内及重读磁盘后跳过刷新；断网模拟保持文件哈希与旧能力数据；缺失输出字段保持 null。
- 本机 daemon 已更新，健康接口 200，生产 bundle 包含本地表路径且旧服务模型查询代码已移除；设置快照逐项比较一致。弱模型 MCP 黑盒的已有全文检索、段落读取及临时库复用闭环通过，临时库已清理。不制作新的安装包。

### 来源与下一步

- [OpenRouter 模型字段](https://openrouter.ai/docs/guides/overview/models)、[Models API](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties) 支持现有数据源与输出上限字段；[Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection) 说明不同 provider 的输出支持可能不同。
- 本轮实现、本机部署及验证完成，无剩余必做项。
