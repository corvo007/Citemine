# 订阅接入评估（ChatGPT、GitHub Copilot 与其他订阅）

> 日期：2026-10-27 记录（用户 10-27：可以考虑），2026-10-31 由 CLAUDE.md「进行中」条目迁入本文件。2026-12-05 用户问能否像 Agentero、Orca 那样经 ACP 使用用户自己的订阅，核对各家条款后把范围扩到全部订阅（用户 12-05 同意记入）。状态：待评估，尚未实现或实测，未排期。

## 为什么

在 API key 之外，让用户用自己已付费的订阅驱动 CiteMine 的模型角色（第一原则 #17：优先用用户已有条件）。各家订阅能否这样用由条款决定，技术上接得通不等于允许。

## 评估结论（12-05，待用户确认）

1. **只评估两条**：ChatGPT 走 Sign in with ChatGPT（SIWC）直连 Responses API；GitHub Copilot 走官方 Copilot SDK。其余订阅不接。
2. **CiteMine 不做 ACP 宿主**。ACP 是本机 agent 与宿主程序之间的通信协议，本身不带额度；带订阅的只有厂商自家的 agent，各家都把订阅额度限定在官方 agent 的正常交互使用上，拿它当另一个程序的模型后端多数不允许。即便允许，也有三处不合用：宿主改不了 agent 的系统提示词（Claude、Google 会按系统提示词认出第三方，改计费或拒绝）；每次调用都要走一整轮 agent 会话，快搜规划达不到首条证据 5 秒；不含 Embedding 与 Reranker。做宿主还会把 CiteMine 变成 Agentero 那样的 agent 对话窗口，后者在十几个 CLI 的握手、权限与升级兼容上投入很大（`docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §3.1、§6.1）。
3. **订阅用户现在就有两条合规用法，不需要开发**：一是在自己登录订阅的 Claude Code、Codex 等 agent 里装 CiteMine 的 MCP 与 skill，由 agent 调用检索；二是 Claude Max / Ultra 每月附带 $100 / $200 的 Claude API 额度，在关联的 Console 组织里建 API key，填进现有的 Anthropic 配置即可（Pro 不含）。

## ChatGPT：Sign in with ChatGPT

用户在浏览器里授权后，CiteMine 拿到的 OAuth access token 可以直接调 `https://api.openai.com/v1/responses`，提示词完全由我们控制，可作为现有 Responses 适配器（`src/Providers/LLM/OpenAIResponses.ts`）的一种凭证接入。`codex app-server` 也能用这个 token，但它带的是 Codex 整套代理循环；CiteMine 的模型角色只需要调模型，直连更简单。11-25 调研里「优先 `codex app-server`」是相对私调 `chatgpt.com/backend-api/codex/responses` 而言（`docs/research/2026-11-25-round3-social-competitor-scan.md` §4.1）。

怎么评估：

- **SDK 选型**：比较官方教程的 SIWC DevKit（`@siwc/local` / `@siwc/react`）与按 OAuth / PKCE 协议自行实现；检查与现有运行方式及 SEA / Electron 打包的兼容性。不引入 ChatGPT 桌面客户端或 Codex agent 引擎。
- **验证范围**：浏览器授权与本地回调、身份与权限校验、凭据本地保护与刷新、模型发现、Responses 流式调用，以及现有 LLM 角色 / 工具调用适配和额度错误展示。Embedding / Reranker 仍单独配置。
- **请求格式要改的地方**（预览期限制，12-05 读官方文档后对照现有适配器）：
  - 必须 `store: false`、`stream: true`，适配器已满足。
  - 不接受 system 角色的消息项，要改用 `instructions` 或 developer 消息；适配器现在把系统提示词作为 system 角色的消息发送。
  - 不支持 `max_output_tokens`、`temperature` 等字段；适配器只在用户显式设置时才发，走订阅时要一律去掉。
  - 函数工具要放进 namespace 或经 `additional_tools` 输入项提供；适配器现在放在顶层 `tools`，能否照用待实测。
  - 不提供 Embedding。
- **主机 ID**：每个运行实例要在首次登录前生成并保存一个不含用户信息的 `ext_agent_host_id`。它应跟着机器走、不跟数据目录走，与遥测安装 ID 同理（`docs/plans/2026-11-30-onboarding-redesign.md`「数据目录可改，遥测目录固定」）。
- **资格与条款**：官方文档面向开源与本地运行的应用，付费或远程托管的应用要另行申请；用户必须能免费使用订阅接入这条路径。11-23 已定完全开源、不做商业化（`docs/plans/2026-11-23-open-source-release.md`），本地桌面版符合。用户自己的单机远程部署（`docs/plans/2026-11-23-multi-device-sync-design.md`）可参照官方的自建虚拟机做法：在本机完成授权，再经 SSH 把凭据传到服务器，服务器用自己的主机 ID。这是否算「远程托管」，实施前再核对一次条款。

## GitHub Copilot：Copilot SDK（12-05 加入）

官方 `@github/copilot-sdk`（技术预览）经 JSON-RPC 驱动用户另装的 Copilot CLI。文档写明第三方应用可以用每个用户自己的 Copilot 订阅，用户在 `copilot` CLI 里登录或经 GitHub OAuth 授权即可，按提示次数计入 premium request 额度。Copilot 套餐含 Claude、GPT、Gemini 模型；在这次核对的范围里，想合规地用订阅额度调 Claude 模型，只有这一条路。

- **要用 SDK，不用 ACP**：`systemMessage` 可以追加或替换系统提示词，也能只开放指定工具。`copilot --acp` 不能按会话设置这些，只能在启动时用参数固定工具与推理强度，系统提示词改不了。
- **不走非官方接口**：有的第三方程序直接调 Copilot 的聊天接口；据社区转述，GitHub 员工说过该接口只供官方客户端使用，不用。
- **限制**：SDK 仍是技术预览，官方说可能还不适合正式使用；用户要另装 Copilot CLI；Embedding 与 Reranker 仍要单独配置；替换系统提示词后指定模型出过问题（[copilot-sdk #680](https://github.com/github/copilot-sdk/issues/680)）。
- **额度消耗待实测**：CiteMine 的 DR 自己跑代理循环，若每轮模型调用都算一次提示，一次 DR 会用掉不少 premium request。把检索工具注册成 SDK 自定义工具、由 Copilot 在一次提示内多轮调用，也许只计一次，但那样代理循环就换成了 Copilot 的。
- **怎么评估**：替换系统提示词并关掉内置工具后，规划、回答、DR 写作的输出格式与文风能否守住；快搜规划的延迟；一次完整 DR 消耗多少 premium request；额度用完时的报错与界面提示；CLI 未安装或版本不匹配时的检测。
- GitHub 学生认证以前附带 Copilot Pro，对博士生用户有吸引力；今年是否仍附带，没有核实。

## 其他订阅：不接（12-05 核对）

| 订阅 | 本机接法 | 不接的原因 |
|---|---|---|
| Claude Pro / Max | `claude-agent-acp` 或 Agent SDK，用户在原版 Claude Code 里登录 | 条款不阻止用户在原版 Claude Code 里登录订阅、由平台承载；官方帮助页（10-30 版）写明 Agent SDK、`claude -p` 与第三方应用的用量目前仍扣订阅额度。但多个项目实测，系统提示词一旦换成第三方内容，服务端会认定为第三方应用，改扣额外用量，未充值的账号直接返回 400；保留 Claude Code 自带提示词，等于让编程助手写综述。11-22 会话还读到 Agent SDK 文档要求第三方产品事先获批 |
| Google AI Pro / Ultra | Antigravity CLI：`agy acp` 或 `agy -p` | 12-01 起的条款允许给原版 Antigravity 套第三方界面、在别的程序里当工具或子代理调用；禁止把它当外部代理循环或推理后端的模型代理，CiteMine 的模型角色正属于后者。只能追加提示词，agy 每次另带约 1 万 token 自己的提示词；有人实测系统提示词写明运行在别的程序里时，Google 直接返回 429。据二手来源，Gemini CLI 6-18 起不再支持个人订阅 |
| Cursor | `cursor-agent acp` | 用量照常扣 Cursor 套餐额度；只能当编程 agent 用，系统提示词改不了；第三方调用的条款没有核对 |
| GLM、Kimi、阿里、MiniMax 等编程套餐 | 本来就是 base URL 加 key，现有自定义模型配置就能填 | GLM 编程套餐只许在官方列出的工具里用，CiteMine 不在其中；Kimi 限个人交互使用，禁止脚本化批量调用；阿里与 MiniMax 也限交互使用（二手来源，原文未读）。DR 和后台判读都不算交互使用。这些厂商按量计费的 API key 照常可用 |
| OpenCode、Goose、Cline、pi 等开源 agent | ACP | 本身不带订阅，模型用的还是用户自己的 API key，经它们转一道没有意义 |

## 资料

ChatGPT：

- [教程](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)
- [概览与主机 ID](https://developers.openai.com/siwc/token-sharing-open-source)
- [登录协议](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [接口限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [自建虚拟机](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)
- [codex app-server 配置](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)
- [条款](https://openai.com/policies/sign-in-with-chatgpt-terms/)

GitHub Copilot：

- [SDK 认证方式](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate)
- [GitHub OAuth 接入](https://docs.github.com/en/copilot/how-tos/copilot-sdk/setup/github-oauth)
- [Copilot CLI 的 ACP 服务](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server)
- [SDK 仓库与常见问题](https://github.com/github/copilot-sdk)

其他订阅（12-05 读取）：

- Claude：[Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)、[Agent SDK 用量说明](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)、[Max / Ultra 每月 API 额度](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)、按系统提示词改计费的实测（[OpenCode 桥接说明](https://github.com/aorizondo/opencode-claude-code-acpbridge)、[Hermes #79760](https://github.com/NousResearch/hermes-agent/issues/79760)）
- Google：[Antigravity FAQ](https://antigravity.google/docs/faq)、[pi-agy 实测说明](https://pi.dev/packages/@pots/pi-agy)
- Cursor：[论坛答复：ACP 用量计入套餐](https://forum.cursor.com/t/acp-in-jetbrains-ide-model-selection-pricing-clarification-and-enterprise-privacy/160148)
- 编程套餐：[GLM 使用规则](https://docs.z.ai/devpack/usage-policy)、[Kimi Code 社区准则](https://www.kimi.com/en/help/kimi-code/community-guidelines)
- ACP：[官方 agent 列表](https://agentclientprotocol.com/get-started/registry)

## 下一步

用户排期后，先做 ChatGPT 的本地最小原型（按「验证范围」与「请求格式要改的地方」），结论写回本文件；Copilot SDK 等 ChatGPT 原型有结论后再评估。各家条款变动频繁，实施前重新核对一次。
