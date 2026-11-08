# 模型厂商与聚合平台的并发 / 速率限制（证据判读要多大并发）

日期：2026-11-09。状态：调研完成，并发与回答等待方式待用户决定。起因：11-09 判读改为判完整个列表（并发 20，`2ad55eca`），用户认为并发太大，要求先查各家限制再定。

## 判读的负载（本机实测）

- 一批 5 段约 5,700 token 输入（系统提示 + 问题 + 方面 + 5 段）、约 900 token 输出；100 段 20 批，合计约 11 万输入、1.5 万输出（橡胶手错觉题 82 段：97,067 / 14,819）。
- 判 30 段约 3.5 万输入。回答模式另有回答（读 46 段时 3.3 万输入）与规划；一键配置下它们与判读同一个模型。
- 现有代码：判读批被限流（`RATE_LIMITED`）时不重试，那几段没有判定；`chatWithTools` 有全局闸门 3，判读走 `streamChat` 不经过它。

## 各家限制（官方页面，2026-11-09 读取）

| 平台 | 限制方式 | 最低付费档 | 对 20 批 × 5.7K 的意义 |
| --- | --- | --- | --- |
| DeepSeek 官方 | 只有并发，按账号按模型：deepseek-flash 2,500、v4-pro 500；无 RPM / TPM | 无分档 | 20 并发远在上限内；本机实测 20 批一波 5–10 s |
| SiliconFlow（默认一键配置） | 按用户等级（按月消费自动升）RPM / TPM，每个模型单独计；不公布并发 | L0 1,000 RPM / 40,000 TPM；L1 1,200 / 60K；L2 2,000 / 80K；L3 4,000 / 160K；L4 8,000 / 500K；L5 10,000 / 2M | L0–L3 的 TPM 是硬约束：判一题 100 段的输入约是 L0 每分钟额度的 2.8 倍，判 30 段也接近一分钟额度 |
| Kimi（Moonshot） | 按累计充值分档：并发 / RPM / TPM | Tier1（¥50）并发 50、RPM 200、TPM 2M；Tier2（¥100）100 / 500 / 3M；Tier0 并发 1、RPM 3 | Tier1 起 20 并发可行；Tier0 只能串行 |
| 阿里云百炼 | 静态 RPM / TPM（北京）：qwen-flash 30,000 / 10M，qwen-plus 30,000 / 5M；无并发列 | 不分档 | 宽裕 |
| 智谱 BigModel | 按权益等级 V0–V3 限并发，具体数只在控制台 | 文档无数字 | 未知，需控制台确认 |
| 火山方舟（豆包） | RPM / TPM，官方文档未查到默认值；2024 年报道为 10K RPM / 800K TPM | — | 若仍如此则宽裕；未核实 |
| OpenAI | RPM / TPM 分档，无并发限制 | Build（gpt-5-mini）5,000 RPM / 2M TPM | 宽裕 |
| Anthropic | RPM / ITPM / OTPM 令牌桶，无并发限制 | Start：Haiku 4.5 1,000 RPM / 2M ITPM / 400K OTPM | 宽裕 |
| Gemini | 按项目分档；交互式 Tier 1 数字页面不给，只在 AI Studio | — | 未知 |
| OpenRouter | 付费模型无平台级上限，受上游厂商限制；另有按余额比例的"在途花费预算"（超出 402） | — | 取决于上游 |

## SiliconFlow 实测（本机 key，DeepSeek-V4.1-Flash，每请求约 1.6K 输入、max_tokens 200）

| 同时发出 | 结果 | 整波耗时 |
| --- | --- | --- |
| 1 | 200 | 14.5 s |
| 6 | 6 × 200 | 49.2 s |
| 20 | 20 × 200 | 97.6 s |

没有 429，也不返回任何限额响应头，但耗时随并发近似线性增长，像是平台端排队（约 3 路同时处理）。单请求本身就慢（可能是默认开思考），所以同样 20 批在 SiliconFlow 上要一分半以上，在 DeepSeek 官方上不到 10 秒。只测了一次，波动未知。

## 结论

1. 并发数本身在多数平台不是问题：DeepSeek、Kimi Tier1 起、OpenAI、Anthropic、百炼都远高于 20。真正卡的是低档的 TPM（SiliconFlow L0–L3）和低档的并发（Kimi Tier0 为 1）。
2. 卡住的恰好是默认一键配置 SiliconFlow 的新用户：那里 TPM 才是瓶颈，并发从 8 降到 3 也省不了 token，判 100 段在 L0 上要两三分钟的额度，判 30 段也已经吃掉大半分钟。
3. 所以合理的做法不是挑一个"安全"的固定并发，而是：按服务商配置并发（DeepSeek 可以高，SiliconFlow 低档要低）、按排名顺序发批、被限流的批按退避重试而不是直接丢判定。回答要不要等全部判完，与此分开决定：在慢平台上等 100 段可能要一两分钟。

## 来源

- DeepSeek：https://api-docs.deepseek.com/quick_start/rate_limit
- SiliconFlow：https://docs.siliconflow.com/en/userguide/rate-limits/rate-limit-and-upgradation 、https://www.siliconflow.com/blog/siliconflow-api-rate-limits-rpm-tpm-429
- Kimi：https://platform.kimi.com/docs/pricing/limits
- 阿里云百炼：https://help.aliyun.com/zh/model-studio/rate-limit
- 智谱：https://docs.bigmodel.cn/cn/api/rate-limit.md 、https://docs.bigmodel.cn/cn/guide/platform/equity-explain.md
- 火山方舟：未找到官方限流页；量子位 2024-05 报道 https://www.qbitai.com/2024/05/145366.html
- OpenAI：https://developers.openai.com/api/docs/models/gpt-5-mini
- Anthropic：https://platform.claude.com/docs/en/api/rate-limits
- Gemini：https://ai.google.dev/gemini-api/docs/rate-limits
- OpenRouter：https://openrouter.ai/docs/api-reference/limits
