# 工具调用标记泄漏进正文：是不是通用的、为什么发生、该怎么修

> 日期：2026-11-02
>
> 起因：DR 运行 `q-1793593218164-y1iiom` 中 agent-r1-3 的交接只有一段 DeepSeek DSML 工具调用标记（W-21，`docs/plans/2026-10-24-dr-fix-tracker.md`）。用户追问"工具调用标记是通用的吗，还是 DeepSeek 的"，并要求调查。
>
> 状态：调查完成。检测与剥离已上线（`bc2031a6`、`6bfc225b`）。用户 11-02 同意后，文字步骤照发工具已实施（`f694648b`，§6）。

## 结论

1. **不通用。** 每个开源权重模型家族都有自己的工具调用文本格式，由 chat template 决定。服务端只有在请求带工具时才会按该模型的格式把文本解析成结构化 `tool_calls`。GPT、Gemini、Claude 这类闭源 API 始终在服务端解析，文本里不会出现标记。
2. **我们遇到的就是 DeepSeek 官方 API 的一个已知、未修的问题**：[DeepSeek-V3 #1678](https://github.com/deepseek-ai/DeepSeek-V3/issues/1678)，`deepseek-flash` 在请求省略 tools、但历史里有 tool_calls 时，把 DSML 写进 `content`，`finish_reason` 为 `stop`。9-26 开出，至今无官方回应。该帖的现场数据：带 58 个工具 976 次会话 0 次泄漏，清空工具列表后 4/4 泄漏。
3. **我们的无工具步骤还顺带丢了前缀缓存。** 实测（§4）：summary / prose 步骤省略工具时，缓存只命中到系统提示词结尾（60K 上下文命中 4.5%）；照发同样的工具则命中 99.6%。`tool_choice: "none"` 在官方 API 上等同于省略工具，两个问题都不解决。
4. **建议**：无工具步骤照发同一份工具列表，不再发 `tools: []`；模型若仍发起调用，它会以结构化 `tool_calls` 返回（二值信号，不用解析文本），代码不执行并告诉它一次。DSML 检测保留作兜底。不为没见过的模型格式预先写正则。

## 1. 各家格式

来源：[NVIDIA Dynamo 工具调用解析文档](https://docs.dynamo.nvidia.com/dynamo/dev/parsing/tool-call-parsing.md)（22 个解析器）、[vLLM tool parsers](https://docs.vllm.ai/en/v0.15.0/api/vllm/tool_parsers/)。

| 模型家族 | 文本格式 |
|---|---|
| DeepSeek V3 / R1-0528 | 专用 Unicode 标记（`<｜tool▁calls▁begin｜>` 一类） |
| DeepSeek V3.2 | DSML `<｜DSML｜function_calls>` |
| DeepSeek V4 Pro / Flash | DSML `<｜DSML｜tool_calls>` |
| Qwen2.5 / Qwen3 / QwQ | `<tool_call>{JSON}</tool_call>`（hermes） |
| Qwen3-Coder / Qwen3.5 | `<tool_call><function=…><parameter=…>`（XML） |
| GLM-4.5 / 4.7 | XML，`<arg_key>` / `<arg_value>` |
| MiniMax M2 | `<minimax:tool_call>` |
| Kimi K2 | 专用解析器 `kimi_k2` |
| Mistral 系 | `[TOOL_CALLS]…` |
| Llama 3.x | `<|python_tag|>` |
| gpt-oss | Harmony 通道格式 |
| Gemma 4 | `<|tool_call>…<tool_call|>` |

同一家族不同版本也会换格式（DeepSeek 三代三种）。所以按格式写正则只能覆盖已见过的版本。

## 2. DeepSeek DSML 的实际变体

- 竖线：单个 `｜`（vLLM、SGLang 文档与报告）和双个 `｜｜`（我们的库、[OpenClaw #159665](https://github.com/openclaw/openclaw/issues/159665)）。都是全角 U+FF5C。
- 外层名：`calls`（#1678、我们的库）、`tool_calls`（V4、SGLang 报告、我们 7 月的修订残留）、`function_calls`（V3.2）、`tool_call` 和 `tool_use_error`（OpenClaw 的过滤器白名单）。名字后可能有空格。OpenClaw 先因白名单漏了 `calls` 而泄漏（10-12 修）。
- 内层固定为 `invoke` 和 `parameter`（带 `string="true|false"`）。

`Lib/ToolCallMarkup.ts` 据此改为：除 `invoke` / `parameter` 外任何名字都算外层（`6bfc225b`）。库内 10 条历史样本结果不变。

## 3. 外部报告

| 报告 | 环境 | 触发条件 | 状态 |
|---|---|---|---|
| [DeepSeek-V3 #1678](https://github.com/deepseek-ai/DeepSeek-V3/issues/1678) | 官方 API，`deepseek-flash` / v4-flash / v4-pro | 省略 tools、历史有 tool_calls（temperature 0 可复现）；有人报带 27 个工具也漏过一次 | 开，无官方回应 |
| [SGLang #35736](https://github.com/sgl-project/sglang/issues/35736) | 自部署 V4-Flash | 带 tools + `tool_choice: "none"`：编码器仍注入工具说明，解析器却关了，7/7 泄漏；报告者称官方 API 对 `none` 会去掉工具定义、不漏 | 开，修复 PR 停滞 |
| [CommandCode #909](https://github.com/CommandCodeAI/command-code/issues/909) | 某转发路由的 `deepseek-v4.1-flash` | 9-22 起带工具也不返回结构化调用、DSML 进正文 | 开 |
| [OpenClaw #159665](https://github.com/openclaw/openclaw/issues/159665) | `deepseek-flash` | 间歇；隔离的无工具收尾步骤里复发 | 关（10-12） |
| [opencode PR #60575](https://github.com/anomalyco/opencode/pull/60575)、GenericAgent #804 | — | 客户端把泄漏的 DSML 剥掉或还原成调用 | — |

共同点：泄漏集中在"历史有调用、本次不给工具"或"服务端不解析"的组合；各家客户端都在做兜底剥离，没有上游修复。

## 4. 实测（官方 API，`deepseek-flash`，thinking 开，temperature 1）

方法：探针脚本在仓库被忽略的 `tmp/tool-markup-probe/`，未提交。每次试验在系统提示词开头放唯一 nonce，保证冷启动；先发一次带工具的调用（相当于 agent 的最后一个工具步骤）预热缓存，再按条件发交接步骤。历史用真实 researcher 系统提示词；短场景约 5.5K token、6 次调用，长场景约 60K token、30 次调用，工具结果用本次 BNCT 运行的真实论文段落，计划 10 项、第 10 项"写最终交接"开着（复刻 R3）。非流式。

| 条件 | 次数 | 泄漏 | 结构化调用 | 缓存命中 |
|---|---|---|---|---|
| 短，旧提示词，`tools: []` | 6 | 0 | — | 49.0% |
| 短，新提示词，`tools: []` | 6 | 0 | — | 48.7% |
| 短，旧提示词，照发工具 | 6 | 0 | 0 | 96.1% |
| 短，旧提示词，照发工具 + `tool_choice: "none"` | 6 | 0 | 0 | 49.0% |
| 长，旧提示词，`tools: []` | 9 | 0 | — | **4.5%** |
| 长，旧提示词，照发工具 | 9 | 0 | 0 | **99.6%** |

- **缓存**：省略工具时，每次都只命中 2,688 token（系统提示词），说明工具说明渲染在系统提示词之后，省略它会让其后的全部历史失配。`tool_choice: "none"` 的提示词 token 数与省略工具相同，官方 API 确实把工具定义去掉了。
- **泄漏**：27 次不带工具定义的调用全部没漏，复现不出来。生产中最近 4 次运行 75 份交接漏了 1 份，正是用满步数、交接项开着的那份；10-19 也有一例同形。泄漏少见且依赖状态，合成场景没抓到触发条件。
- **照发工具不会让模型在交接步骤调用工具**：15 次里 0 次结构化调用，即使旧提示词说 "All tasks complete"、交接项还开着。

**写作者 prose 步骤**（真实写作者系统提示词与 `SECTION_PROSE_PROMPT`，计划 evidence → read → write 全部完成，工具结果为带 [E#] 的真实段落，约 15K token）：

| 条件 | 次数 | 写出完整节（围栏 + 标题） | 结构化调用 | 平均字数 | 平均引用数 | 缓存命中 |
|---|---|---|---|---|---|---|
| `tools: []` | 6 | 6 | 0 | 约 1,770 | 约 20 | 54% |
| 照发工具 | 6 | 6 | 0 | 约 1,770 | 约 20 | 98% |

04-28 担心的"带工具时正文为空"在有明确 prose 提示词时没有出现。

**真实 `runAgentLoop` 端到端**（`tmp/tool-markup-probe/loop-check.ts`，假工具、真 API）：交接步骤和 prose 步骤照发工具后都返回正文、无标记；故意让交接提示词要求先调用 `manage_todo` 时，模型发出结构化调用，代码以"未执行"作答，API 接受这段历史，第二次返回 7,307 字交接，并按用满步数的说明列出未完成项。

**成本量级**：本次 BNCT 运行有 24 次无工具调用（20 次交接、4 次 prose），输入共 2.0M token，约占全部输入的 10%。按 OpenRouter 的 deepseek-flash 价（未命中约为命中的 7 倍），照发工具每次运行约省 $0.07，另有预填时间。

## 5. MiMo

库里 6 月的 16 条泄漏是 Qwen3-Coder 式 XML（`<tool_call>\n<function=manage_todo>\n<parameter=action>…`），当时 DR 用 MiMo（`4c904234`）。vLLM 的 MiMo-V2-Flash 配方用 `qwen3_xml` 解析器，与之吻合；设置里现有的 MiMo V2.5 配方改用专用 `mimo` 解析器，格式没查到，6 月的样本不一定代表 V2.5。DR 四个角色目前都是 DeepSeek，MiMo 未分配任何角色。

## 6. 建议与取舍

1. **无工具步骤照发同一份工具列表**（summary 与 prose 步骤，已实施：`AgentLoop.runTextCall` 传 `tools`，`f694648b`）。好处：缓存从 4.5% 到 99.6%；按 #1678 的现场数据可避免泄漏；万一模型仍发起调用，它会走结构化通道（`toolCalls.length > 0`），按第一原则 #12 用结构化信号而不是从文本反解析。需要的配套：交接步骤收到结构化调用时不执行，回一条工具结果说明工具阶段已结束，再要一次文字，与现在的"停在调用上"共用一次机会。代价："这一步不调用工具"从 API 保证变成代码保证。这一条与模型无关，换模型也成立。
2. **保留 DSML 检测作兜底**：#909 与 #1678 都有带工具也漏的报告。
3. **不为没见过的格式写正则**：DeepSeek 自己三代三种格式，预写只能猜。若以后 DR 换到别的开源模型并看到泄漏，再按库里样本补。
4. `tool_choice: "none"` 不用：官方 API 上与省略工具等价，自部署 SGLang 上反而触发泄漏。

## 7. 局限

- 泄漏没能复现，第 6 条第 1 点"可避免泄漏"依据的是 #1678 的现场数据，不是我们的实测。
- 只测了 `deepseek-flash` 官方 API、非流式；生产用流式。
- prose 步骤只测了 6 次、一个写作场景。它当初就是因为 DeepSeek 在带工具的步骤里正文常为空才加的（`2026-04-28-inject-todo-reminder-cache-fix.md` §5）；若完整运行中出现节正文缺失，先查这一条。修订 prose 步骤未单独测。
- 价格取自 OpenRouter 快照，官方价可能不同，比例相近。

## 实施（`f694648b`）

- `runTextCall` 对 summary 与 prose 步骤都发 agent 的工具；回复里有结构化调用时，每个调用回一条"未执行"的工具结果，再给一次机会；写进正文的调用照旧剥离、给一次机会。
- 普通工具步骤若回复以写进正文的调用结尾，视为"调用没执行"，提示重发，不再当作 agent 结束（#909 那种带工具也漏的情况）。
- 文字步骤的提示词不再声称任务完成："All tasks complete"、"All research tasks complete"、"Research complete"、"All dimensions are submitted" 改为"阶段已结束"。
- 影响面：追问的最终回答、评估者评估、审稿人总结、节正文与交接、修订正文都会带上工具定义，调用一律不执行。

## 下一步

- 下一次完整 DR 运行：看 trace 里文字步骤的缓存命中，日志里 "reply called a tool" 与 "tool call came back as text" 的次数，节正文是否齐全。
