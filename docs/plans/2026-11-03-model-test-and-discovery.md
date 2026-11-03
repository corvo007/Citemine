# 模型测试与发现修复

## 问题与原因

用户要求修复模型测试和发现。原「测试」与「发现」都调用 `/api/settings/models`，只验证列表可读，无法发现某个模型、输出参数或生成协议不可用；后端只支持 OpenAI 兼容列表，Anthropic / Gemini 被直接拒绝。请求还校验整份 provider，草稿中的空模型行会阻止发现。

## 实现

- 新增 `POST /api/settings/test-model`，复用现有 LLM facade / adapter，用指定模型及当前表单的参数发简短生成；不改最大输出、不固定温度，30 秒超时，空正文、拒绝与上游错误按失败返回。
- 前端可选择要测试的模型，成功显示实际正文、模型及耗时；连接或模型参数变更时取消旧请求，迟到结果不展示；没有模型时提示先添加。
- 模型发现只校验连接字段，不依赖未完成的其他模型行或服务显示名。OpenAI 使用 Bearer 和 `/models`，Anthropic 使用 x-api-key 与 `/v1/models`，Gemini 使用 Google SDK 的原生接口；均请求用户配置的地址。
- Anthropic 处理分页并拒绝无效 / 重复游标；Gemini 处理分页、去除 `models/` 前缀并排除明确不支持 generateContent 的模型；去重保留首个名称，空名称回退为 ID。
- OpenAI / Anthropic 从 SDK `.asResponse()` 读原始 JSON 再校验，避免 SDK Page 把缺失的 data 自动变成空列表，掩盖异常响应。
- 健康检查的 LLM 连通性复用三种协议的列表发现；模型的实际生成能力由专门测试入口验证。
- 切换服务或修改连接时，旧发现结果不会打开错误的服务模型选择框。选择后的新增模型继续保留生成参数不配置状态。

## 验证与当前状态

- 类型检查与 lint 通过；4 个相关前端测试文件、11 项测试通过。
- 真实 OpenAI / Anthropic 模型发现分别返回 134 / 13 项，覆盖现有模型；服务名为空、含空模型行的草稿仍可发现。
- 真实 GPT-6.1 Sol / Claude Sonnet 5.5 生成均回复 OK，使用当前原生适配和参数。
- 本地真实 HTTP 协议服务验证三种协议的认证、模型名、分页与生成；temperature=0、maxTokens=128 按各协议原样传递。
- HTTP 异常场景：无效列表结构 502、无效认证 401、空生成 502、重复分页游标 502、超时 504；无 key 的 OpenAI 兼容发现不发送 Authorization。
- 当前 Gemini 中转 yunwu.ai 的真实响应是 403「账号已迁移，本站仅保留历史记录查询」，保留该上游错误；Gemini 功能已用本地协议服务完成验证，不将账号问题标为代码成功。
- 生产构建通过，更新后的 dist 守护进程在 :3000 运行，`/health` 正常、前端资源可用；重启前后设置逐字段一致。
- 生产 API 发现 OpenAI 134 / Anthropic 13 项；浏览器核对 OpenAI 发现筛选及已添加模型状态，GPT-6.1 Sol 真实生成 OK（2663 ms），选择 Claude Sonnet 5.5 后真实生成 OK（1294 ms）。
- Anthropic 浏览器发现 13 项、已有 2 项；勾选 Haiku 5.5 后加入草稿，确认 ID / 显示名与最大 Token / 温度留空，随后放弃该验收草稿。
- 弱模型 MCP 黑盒完成搜索 → 读取已有全文 → 临时库复用 → 列表核对；清理前确认仅 1 篇、onlyHere=0、running=0，清理后保留原论文。
- 本轮已部署本机；不重制安装包，不更换凭证与角色分配。

## 状态

本轮修复与验收完成。Gemini 中转账号迁移需用户在上游处理，代码不替换该服务的地址或凭证。

## 依据

- [Anthropic List Models](https://platform.claude.com/docs/en/api/typescript/models/list)：认证、模型 ID / display_name 与游标分页。
- [Gemini Models](https://ai.google.dev/api/models)：模型前缀、分页与支持的生成方法。
