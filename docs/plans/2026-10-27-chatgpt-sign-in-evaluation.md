# ChatGPT 订阅登录接入：评估范围

> 日期：2026-10-27 记录（用户 10-27：可以考虑），2026-10-31 由 CLAUDE.md「进行中」条目迁入本文件。状态：待评估，尚未实现或实测，未排为下一步。

## 为什么

在 API Key 之外提供 Sign in with ChatGPT，先验证本地个人项目能否使用用户的订阅额度（第一原则 #17：优先用用户已有条件）。

## 怎么评估

- **SDK 选型**：比较官方教程的 SIWC DevKit（`@siwc/local` / `@siwc/react`）与按 OAuth / PKCE 协议自行实现；检查与现有运行方式及 SEA / Electron 打包的兼容性。不引入 ChatGPT 桌面客户端或 Codex agent 引擎。
- **验证范围**：浏览器授权与本地回调、身份与权限校验、凭据本地保护与刷新、模型发现、Responses 流式调用，以及现有 LLM 角色 / 工具调用适配和额度错误展示。Embedding / Reranker 仍单独配置。
- **实施前复核资格与条款**：当前文档包含本地个人项目及开源应用；收费 / 远程托管需申请；用户须能免费使用订阅接入路径。

## 官方资料

- [教程](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)
- [登录协议](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [接口限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [条款](https://openai.com/policies/sign-in-with-chatgpt-terms/)

## 下一步

用户排期后，先按「验证范围」做本地最小原型，结论写回本文件。
