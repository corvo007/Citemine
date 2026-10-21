# Planner 模型选择、答案证据修正与正式版验收

日期：2026-10-21（第三轮）。基线：`d905731`。前两轮见 [概念组报告](2026-10-21-concept-group-retrieval.md)。数据在 [assets/2026-10-21-query-planning](assets/2026-10-21-query-planning)。

## 改动

| 提交 | 内容 |
| --- | --- |
| `6698c30` | 允许标准且无歧义的缩写全称（BNCT、NSCLC）作为同组 OR 备选，陌生或自造名称保持原样；planner 示例把 `sourceLanguage` 放到概念组之前，`nativeRetrievalConcepts` 由约 2/3 输出变为每次输出；在线放宽改为"严格命中优先、放宽层补足"；修复 `scripts/test-search-pipeline.ts`。 |
| `ae7f2a3` | ModelCapabilities：别名优先于直接匹配（`deepseek-chat` 原被错配到 OpenRouter 已下线的 V3，上下文 163K，实为 1M）；新增 `deepseek-flash`；带厂商前缀的名称（SiliconFlow）回退到小写裸名。 |
| `6930e4d` | 答案模型看到证据的标题和文献类型；答案任务改为"只用匹配的证据作答"，不再要求"逐条评估全部候选"；planner 的偏好词只作用于它修饰的条目。 |
| `a07ef76` | 模型条目可选 `thinking: enabled | disabled`，OpenAI 兼容 provider 透传为 `thinking: {type}`；评测脚本可指定模型、温度、思考。 |

正式版配置（daemon API 写入，改前已保存 preset `before-deepseek-flash-20261021`）：DeepSeek 本家条目改为 `deepseek-flash`；planner 用新条目 `deepseek_flash_planner`（关思考，温度 0.2）；answer、summarizer 和 DR 四个角色用 `deepseek_flash`（默认开思考，温度 1）。SiliconFlow 新增 `sf_v4.1_flash` 作为备用，没有分配角色。

## Planner 模型对比

12 道标注题（9 道开发题 + 3 道留出题）× 3 次，当前 prompt。

| 配置 | 通过率 | p50 | p90 | 失败类型 |
| --- | ---: | ---: | ---: | --- |
| `deepseek-flash` 开思考 @1 | 98.4% | 9.2s | 20.1s | 臆造机制、臆造核酸酶 |
| `deepseek-flash` 开思考 @0.2 | 97.6% | 9.6s | 20.9s | 同上 |
| `deepseek-flash` 关思考 @1 | 91.3% | 2.8s | — | 结局入组、臆造、偏好入组、原语言概念未对齐 |
| **`deepseek-flash` 关思考 @0.2（采用）** | 92.9% | 2.7s | 3.0s | 仅结局入组（3 题） |
| SiliconFlow V4.1-Flash 开思考 @1 / @0.2 | 94.4% / 99.2% | 63.6s / 25.3s | — | — |
| SiliconFlow V4.1-Flash 关思考 @0.2 | 94.4% | 5.4s | 6.4s | 仅结局入组 |
| SiliconFlow V3.2 @1 / @0.2 | 89.7% / 90.5% | 28.0s / 25.7s | — | — |

选择依据：开思考的失败是向检索词里臆造机制或核酸酶，会悄悄改变问题，下游没有兜底；关思考 @0.2 的失败只有"结局放进概念组"，查不到时代码会先去掉末组兜底。耗时也更稳定，p90 从约 20 秒降到 3 秒。

同一配置（旧 prompt 的 deepseek-chat @1）重复 6 次，通过率在 88.6–92.7% 之间波动，几个百分点的差异属于噪声。

SiliconFlow 的慢有两个来源：一是默认开思考；二是同为关思考时输出吞吐约为本家的 1/3–1/2，V3.2 在不思考时也要 6–10 秒。MiMo（401）、StepFun（402 额度用完）、Avemujica gpt-5.5（503 无通道）、yunwu Gemini（账号被禁用）在本轮无法测试。

## 答案端：冻结证据回放

同一份证据（SURMOUNT-5 + 若干单药、糖尿病人群、动物、无关研究）、同一份冻结规划（含旧 planner 把人群标为偏好的错误，作为压力测试），每组 5 次，6 项二值检查：

| 答案模型 | 新 prompt | 旧 prompt |
| --- | ---: | ---: |
| SiliconFlow DeepSeek-V4.1-Flash | 26/30 | 17/30 |
| SiliconFlow DeepSeek-V3.2 | 29/30 | 27/30 |
| deepseek-chat（余额用完前，4 次） | RCT 被称为综述：0/4 | 2/4 |

STEP UP（随机对照试验）此前被称为"综述性文献"，根因是 prompt 里的证据只显示期刊和年份，没有标题和类型。补上之后，这个问题在所有回放中都没再出现。

## 正式版验收

daemon 已重启为新版（`serve --daemon`），测试结束后切回原当前库 `lib-33696697aeb5`。

- 不生成答案（local + `listOnly`）：5 题 × 2 次，10/10 完成，中位 12.9 秒，主要耗时在重排（3–11 秒）。
- 带答案，临床问题，SURMOUNT-5 所在库，3 次：3 次都以 SURMOUNT-5 为核心；没有引用动物研究、糖尿病人群或无关研究；"唯一"都限定为"所提供证据范围内"；STEP UP 被正确描述为"转述该试验的论文"。耗时 19–42 秒。
- 带答案，同题，没有 SURMOUNT-5 原文的 DR 库，3 次：没有虚构直接比较，明确说明头对头数据只来自综述的二次转述。脚本里两处标记都是检查规则的误报。

## 剩余问题

- 有一次答案把"另一篇文献转述同一试验"说成"被独立复述、可信度较高"。转述不等于独立重复。
- 关思考的 planner 仍会把结局放进概念组（3/12 题，靠放宽兜底）。
- 新用户的 SiliconFlow 默认预设应关闭思考，否则开箱就是 25 秒以上的规划，见后续计划。
- `defaultModelId` 仍指向已被禁用的 yunwu Gemini；目前所有角色都有显式分配，暂不受影响。

## 复现

- `node --import tsx scripts/evaluate-query-planning.ts LABEL --all --model deepseek_flash_planner`
- `node --import tsx scripts/replay-answer-evidence.ts docs/reports/assets/2026-10-21-query-planning/answer-final.json docs/reports/assets/2026-10-21-query-planning/replay-frozen-plan.json OUT.json 5 deepseek_flash`
- `node --import tsx scripts/probe-relaxation.ts docs/reports/assets/2026-10-21-query-planning/abbrev-checks.json`
