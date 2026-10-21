# 问题理解与检索词规划改进

日期：2026-10-21。基线：`f21fdfc`。状态：已实现并部署本机；实际规划、Europe PMC 回放和本库检索已完成。模型保持现有 `deepseek-chat`、temperature 1，不增加规划调用次数。

## 为什么改

旧规划偏重同义改写，必要条件、偏好和未知机制没有独立结构。实际基线会把 nickel OR cobalt 改成两者共现，给洗脱后滞留添加 efflux-independent，漏掉排除综述。Europe PMC 将前三个完整关键词短语全部 AND，arXiv 还强制第一短语出现在标题，容易漏检。

参考 Asta 的[问题分析](https://github.com/allenai/asta-paper-finder/blob/0623cce6ff61b0a1a637c78d352c4f4d431d0364/agents/mabool/api/mabool/agents/query_analyzer/query_analyzer_prompts.py)与[检索式生成](https://github.com/allenai/asta-paper-finder/blob/0623cce6ff61b0a1a637c78d352c4f4d431d0364/agents/mabool/api/mabool/agents/dense/formulation_prompts.py)：保留关系语义、区分必要条件和偏好、生成不同检索角度。此次保持 CiteMine 的现有模型和本地库定位。

## 实现

- 快搜计划增加 `questionAnalysis`：目标、必要条件、偏好、排除项、未明确事项；Zod 校验失败时保留原问题并记录降级。
- 增加最多三个 `retrievalConcepts` 概念组，每组最多四项；同组 OR、组间 AND。不把可选偏好、排除项和未知机制编成正向必需关键词。
- 完整首条改写保留原问题，另外生成 1–2 条互补短查询；收紧缩写、未知机制和显式过滤条件的提示，修正示例中擅自加入 Cas9 等问题。
- Europe PMC/arXiv 按概念组编译；arXiv 每组同时查标题和摘要。旧计划或 DR/MCP 的短语列表按 OR 回退。Europe PMC 在附加来源条件前包住完整查询，保证 OR 优先级正确。Google Scholar 使用概念组，不再强制首短语在标题。
- 回答阶段传完整原问题与拆解，明确原问题优先；保留用户要求，避免清理后的问题丢失排除项。
- 完整回答测试发现旧 user prompt 强制“Reference ALL evidence — do not skip any”，与系统提示的相关性要求冲突；已改为按原问题筛选，明确排除项不能作为背景重新纳入。
- DR Coordinator/Researcher 同步问题拆解及证据驱动改写指南。DR/MCP 的手写查询仍走现有入口，不额外调用快搜 planner。
- 原有重排模型、title+body 输入、搜索预算和索引未变。语义人群/直接对照条件仍需读证据判断，没有新增逐篇 LLM 条件裁判。

## 实际测量

所有数据在 [assets/2026-10-21-query-planning](assets/2026-10-21-query-planning)。`before.json` 是改前六题，`after.json` 是第一轮，`refined.json` 是调整后六题；开发题参与了提示调试，不能当独立泛化成绩。`holdout.json` 为提示冻结后新增三题，未用其结果继续调提示。

六题规划耗时中位数：改前 2.06 秒，调整后 2.57 秒。每题仅一次样本，含网络波动，不是稳定延迟基准。

冻结改前/调整后的结构化检索式，使用同一个实际 Europe PMC provider、每次最多五条、MED 来源；八个请求全部成功：

| 问题 | 改前返回 | 调整后返回 |
| --- | ---: | ---: |
| 硼亚细胞分布与杀伤效果 | 0 | 5 |
| PG–B₄C/BPA 的 CT26 摄取与滞留对照 | 0 | 0 |
| semaglutide/tirzepatide 减重比较 | 0 | 5 |
| CRISPR 脱靶检测灵敏度与假阳性 | 0 | 4 |

这是结构化分支的候选数，原系统还有普通文本检索分支；不能推算整条管线召回率或 Precision@K。结果含综述、间接比较及人群不完全符合的论文，候选数增加不代表最终相关性已提高。零结果也不证明没有文献。

## 独立题与剩余边界

- 人体微塑料：正确保留 placenta OR breast milk、2018–2024、排除综述；Raman 留作偏好，没有成为必需概念。
- BM25/dense retrieval：分析保留比较，但概念组把两种方法放成 OR；可能扩大检索，不能当直接比较。把“不限英语”写成排除仅英语研究，也存在过度解释。
- 日语 PLGA/chitosan：保留口服后肠管滞留及小鼠偏好；仍额外推断“机制阐明”为偏好，并把 oral administration 与 retention 放在同一 OR 组。
- 开发题中仍偶见 BNCT 的自行展开、短改写丢失显式 OR。结构化 schema 只能保证格式和资源上限，不能保证模型每次语义准确。

这些结果保留原样。没有据此声称条件理解已全面解决；原问题始终传给回答模型并拥有优先级。后续验收与改进跟踪见 [计划](../plans/2026-10-21-query-understanding-followup.md)。

## 本机验收

- `yarn typecheck`、全量 `yarn lint`、`yarn build` 通过；本机 daemon 已加载新版。
- 实际 `POST /api/queries`：上述临床问题，当前 Semaglutide Evidence Review 库，local/listOnly。查询 `q-1792559816201-8blicd`，12.371 秒完成，14 条证据，前两条来自直接比较试验 *Tirzepatide as Compared with Semaglutide for the Treatment of Obesity*。
- 同一证据列表也出现 STEP UP、STEP 2 等不满足全部比较/人群条件的候选。因此这是规划、检索、重排和返回链路的成功，不能称所有候选都符合条件。
- 实际在线 API 回放覆盖 Europe PMC。arXiv/Google Scholar 的新编译逻辑完成静态检查，尚无这两家的独立线上质量评估。完整多 agent DR 报告尚未重跑。
- 独立 MCP 黑盒任务：首次三条查询返回 12 篇，23.318 秒，SURMOUNT-5 排名第一；验证已在库全文，经 search_library/read_paper 读到人群、随机分配与结果。未切换库，未重复下载入库。该任务由外部 agent 提供查询，不能当作内部 planner 的独立验收。[原始反馈](assets/2026-10-21-query-planning/mcp-feedback.md)、[原始调用](assets/2026-10-21-query-planning/mcp-raw.json)。
- 首次完整回答 `q-1792559870620-a6q08a` 命中核心直接比较，但仍为“覆盖全部证据”加入动物背景、糖尿病人群和无关终点，并出现不充分推断。原始输出保留在 `answer-before-screening.json`；因此追加修复了上述强制全引用冲突。
- 第二次完整回答 `q-1792560001974-ex6vre`（22.085 秒）已不再以动物研究支撑机制背景，但仍列举并引用排除项，固定比较模板也引出“最佳适用”建议。保留为 `answer-screening-iteration.json`；进一步去掉“全引用”措辞，要求不罗列排除项、比较表按用户问题选列，并限制“唯一研究”这种超出检索范围的断言。
- 最终完整回答 `q-1792560072271-l7jhme`，19.625 秒、13 条候选证据，见 `answer-final.json`：主体和表格集中在目标试验的体重、腰围及安全性，未再生成“最佳适用”栏目；但结尾仍罗列并引用排除项，开头仍有“唯一试验”的过度概括，且把原始研究讨论段称为综述。已记录模型遵循和来源类型判断的剩余问题，不将本轮视作答案质量验收全通过。三次回答各自重新规划/检索，候选集不同，只作为实际管线检查，不能当受控质量分数对比。

## 复现

`node --import tsx scripts/evaluate-query-planning.ts LABEL`：六个开发问题的实际规划。

`node --import tsx scripts/evaluate-query-planning.ts LABEL --holdout`：三个冻结后问题。

`node --import tsx scripts/probe-planned-searches.ts`：回放已归档的 before/refined 查询；会覆盖实时回放文件，结果随数据库变化。脚本不更改模型配置，不输出凭据。
