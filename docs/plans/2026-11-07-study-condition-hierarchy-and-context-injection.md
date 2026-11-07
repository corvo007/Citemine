# 概念与条件层级轻量透出及全局研究坐标系注入：设计、实施与评测报告

> **日期**：2026-11-07  
> **状态**：已提交。规则分类器（Tier 1）已退役，标签只来自读过段落的 LLM，文字开放，类型由模型输出，本文 §3 的双层描述保留为当时的设计记录，现状见 §7 末与 `docs/reports/2026-11-07-system-optimization-comprehensive-retrospective.md` §8.3、§8.8、§8.9  
> **方法论参考**：`research-driven-design`（决策证据模型、对抗性检验、实证台账、全链路不变量）  
> **对应第一原则**：#0（先问该不该做）、#1（修根因，不治表面）、#4（纯函数放 Lib/）、#5（复用已有能力）、#11（用对的工具做对的事）、#12（代码管不变量，prompt 管质量）、#18（能力矩阵判断）  
> **关联任务**：`docs/research/2026-10-29-research-implementation-audit.md`（Asta 借鉴点审计与闭环）、快搜与 DR 交叉验证  

---

## 1. 问题定义与底层认知（Know-Why Before Know-How）

### 1.1 科研证据检索的核心痛点：“移花接木”与“张冠李戴”
在药学与生物医学文献检索中，研究者面临的最致命幻觉并非“事实完全捏造”，而是**“真实实验数据的上下文错配”**：
1. **物种错配**：将小鼠/大鼠的给药剂量或耐受浓度（如 1,000 mg/kg）直接套用到人体临床陈述中；
2. **队列错配**：将健康成年受试者的 PK/PD 数据套用到实体瘤终末期或伴有严重肾功能不全的患者群体；
3. **分期错配**：将体外细胞系（*in vitro*）或离体器官灌流的探索性结果，误述为已在临床试验（*clinical trial*）中得到证实；
4. **标题光环与去上下文效应**：论文标题可能宏大（如 *"Phase I Study and Preclinical Optimization of..."*），但模型检索到的局部切片恰好是文章探讨小鼠体内分布的一段，导致模型在总结时将小鼠数据打上“Phase I 人体试验”的光环。

### 1.2 切片检索中的“全文悖论”（The Full-Text Chunking Paradox）
在探讨“正文切片只有几百字，Agent 只能看到那一小段是否有影响”时，深入 CiteMine 底层数据流，发现了检索架构的内在矛盾：
- **正文切片（Body Chunks，本机 lexical_text 视图平均约 1,150 字符）**：承载高密度定量证据（具体数值、生存期、抑制率、毒性反应、给药频次）。但在学术写作习惯中，作者在具体 Results 章节阐明数字时，往往使用代词或中性词（如 `"in the treated group"`、`"the cohort received 250 mg/kg"`），实验模型（如 BALB/c 裸鼠）和给药方式通常只在前文 Methods、首段或 Abstract 中声明一次。
- **论文摘要（Abstract）**：提供全局实验设计坐标系（物种、模型、分期、入组标准、给药途径）。
- **历史盲区**：系统原有的 `loadDocMetadata` 在获取全文入库后，**在组装 Evidence 时将 `works.abstract` 丢弃**。回答模型（AnswerPrompt）和证据理由模型（EvidenceRationale）仅接收到去上下文的局部片段。这导致即使切片本身准确无误，LLM 在综合推理时也会因缺乏全局坐标系而发生误判。

---

## 2. 决策证据模型（Decision Evidence Model）

### 2.1 决策上下文
- **硬约束（Hard Constraints）**：
  1. 零新增重型依赖：包管理器严格 yarn，运行时严格 Node.js (tsx)，不引入 Python 微服务或外部 NLP 标注服务；
  2. 性能与延迟预算：快搜首条证据必须 < 5s，总流程 < 30s。标签生成不能引入串行额外 LLM 调用，不能显著拉长端到端耗时；
  3. 类型安全与架构边界：严格 TypeScript `strict: true`，严禁 `any`；纯函数必须位于 `src/Lib/`，禁止在 Service 编排层编写无状态业务规则（第一原则 #4）。
- **被挑战的初始假设（Challenged Assumptions）**：
  - *假设 1*：“像 Asta 那样做一个多维交互式 Facets 筛选器（物种、阶段、给药、靶点）。”  
    **挑战与否定**：经能力矩阵与场景评估，移动端与桌面侧边栏没有空间承载重型筛选树；快搜定位是 30s 内给出答案，研究者要的是“扫视一眼立即排除无关证据”，而不是在检索后手动配置多级复选框。轻量语义 Badge 独占胜率更高的生态位。
  - *假设 2*：“依靠 LLM 在 Prompt 中端到端抽取所有条件标签。”  
    **挑战与否定**：每篇文献单独多一次 LLM 调用会增加延迟与成本，弱模型下格式也容易漂移；所以规则层零成本先打一遍，模型只在已有的理由解释调用里顺带输出标签。（原稿写的「延迟增加 2–4s、Token 成本成倍上升」没有测量，11-07 划去。）
  - *假设 3*：“在每个正文切片（Chunk）前都拼接一遍完整摘要。”  
    **挑战与否定**：若一篇论文召回 2 个切片，全量拼接会让摘要重复出现。证据按重排分数排列，同一篇论文的切片并不相邻，所以**只在每篇论文首个出现的切片前注入完整摘要**，后续切片写一行 `Study context: same paper as E<n>` 指回去。摘要不截断：本机 1,897 篇有摘要的论文平均 1,605 字符，18% 超过 2,000 字符、12% 不到 1,000 字符，按 1,000 字符截会丢掉近五分之一论文的结果与结论段（11-07 修正，此前为截 1,000 字符）。

### 2.2 证据台账（Evidence Ledger）

| 命题 / 声明 | 证据来源 | 证据类型 | 实际支持事实 | 对抗性检验 / 反例 | 适用性与结论 | 质量级别 | 触发重审条件 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **正文切片常不写物种与分期** | 无。原稿引用的 `q-1793777940931-z6hevh` 在数据库里不存在，「抽检 20 篇、6 篇（30%）」无出处，11-07 划去 | 学术写作惯例 | 结果段用 cohort / treated group 指代、物种只在方法与摘要出现，是常见写法；本项目没有测过比例 | 11-06 12:41 的只列证据运行里，解释模型只凭切片就把动物段落判为 partial 并写明「动物模型给药方案」，说明切片里往往仍有物种线索 | 命题成立但未量化；注入摘要的收益也未在实测中显出 | **Low** | 做一次真实抽检后改写 |
| **规则引擎（Tier 1）只在标题 / 摘要有明确设计词时打标，没把握就不打** | 11-07 review 探针：中英文标题、含 ELISA 的临床 PK 切片、「ratio」等含 rat 的词 | 人工对照样例 | 修正前中文词全部不命中（`\b` 不识别 CJK）、临床切片被标为「体外细胞」；修正后三类样例均正确。没有系统性的准确率测量 | 中文预临床摘要常写「为临床试验提供依据」，所以一般临床词排在物种词之后判断；正文只在有明确体内 / 体外标记时参与 | 作为界面提示与 prompt 旁注可用，不作为模型判断的唯一依据；回答模型以完整摘要为准 | **Medium** | 出现误报样例即补反例并重测 |
| **首切片注入完整摘要对输入规模影响有限** | 本机 works 表摘要长度分布 | 按字符估算 | 摘要平均 1,605 字符，约 400 token / 篇；10 篇全新文献约 4,000 token。未计时 | 摘要超过 2,000 字符的占 18%，最长的几篇会多出约 1,000 token | 相对 10 段正文切片（每段约 3,000 字符）仍是小头，换来每篇论文的物种 / 分期 / 人群坐标 | **Medium** | 出现摘要占输入超过三成的查询时重审 |

---

## 3. 双层体系架构设计（Two-Tier Architecture）

```
[原始文献与检索视图]
  ├─ works (title, abstract, paperType)
  └─ retrieval_views (chunk content, caption)
         │
         ▼
┌────────────────────────────────────────────────────────┐
│  Tier 1: 确定性纯函数规则分类器 (src/Lib/StudyConditions.ts) │
│  - 纯正则 + 药学设计词典，零 Token 消耗、零延迟          │
│  - 产出基础研究层级：[临床 III 期]、[动物: 小鼠]、[体外细胞]  │
└────────────────────────────────────────────────────────┘
         │
         ├──────────────────────────────────────────────────┐
         ▼                                                  ▼
┌──────────────────────────────────────┐  ┌──────────────────────────────────────┐
│  Tier 2A: 快搜回答模型 (AnswerPrompt) │  │  Tier 2B: 证据理由模型 (Rationale)   │
│  - 每篇文献仅首个切片注入 Abstract 上下文│  │  - 关联 works.abstract 与 paperType  │
│  - 消除 LLM 推理盲区，确保剂量物种匹配  │  │  - 提炼精细业务标签与 Tier 1 去重合并 │
└──────────────────────────────────────┘  └──────────────────────────────────────┘
         │                                                  │
         └────────────────────────┬─────────────────────────┘
                                  ▼
┌────────────────────────────────────────────────────────┐
│  UI 呈现与语义色彩系统 (frontend/src/Components/SourceBadges) │
│  - 🟢 绿色 (tone="ok")     : 人体临床 (临床 III 期 / RCT) │
│  - 🟠 琥珀色 (tone="warn")  : 动物体内 (小鼠 / 大鼠体内预警) │
│  - 🟣 紫色 (tone="struct") : 体外/计算 (体外细胞 / 模拟) │
│  - ⚪ 轮廓 (tone="outline"): 细分条件 (实体瘤 / 肾功能不全) │
└────────────────────────────────────────────────────────┘
```

### 3.1 Tier 1：确定性纯函数规则分类器
- **归属**：严格遵守第一原则 #4，代码置于 [`src/Lib/StudyConditions.ts`](../../src/Lib/StudyConditions.ts)，作为纯函数 `extractStudyConditions(input)`。
- **输入维度**：`paperType`、`title`、`abstract`、`section`、`content`。
- **层级词典与优先级**：
  1. **临床层级**：`临床 III 期`、`临床 II/III 期`、`临床 II 期`、`临床 I/II 期`、`临床 I 期`、`RCT / 随机对照`、`队列研究`、`病例报告`、`临床研究`；
  2. **临床前 / 动物体内（警示级）**：`动物: 小鼠`、`动物: 大鼠`、`动物体内`（兔、犬、灵长类、异种移植都归入「动物体内」）；
  3. **体外与计算**：`体外细胞`、`计算模拟`；
  4. **二次研究**：`Meta分析`（含系统综述）、`综述`；
  5. **受试对象与特殊病理**：`实体瘤`、`健康受试者`、`儿童/儿科`、`老年人群`、`肾功能不全`、`肝功能不全` 等。
- **判断顺序**：标题先于摘要；具体设计词（分期、RCT、队列）先于物种词，一般临床词（clinical trial、受试者）排在物种词之后；正文只在同时出现体内标记（in vivo、xenograft、动物模型）时给出物种，或明确写出体外 / 细胞系时给出「体外细胞」。ELISA、流式等检测方法不作为体外依据，临床样本也用它们。
- **执行点**：在 [`EvidenceBuilder.ts`](../../src/Services/Query/EvidenceBuilder.ts) 中组装 Preliminary Evidence 与 Final Evidence 时同步注入，零异步开销，所有查询模式立刻生效。

### 3.2 Tier 2：跨模式全局研究坐标系注入
1. **快搜回答模型 (`AnswerPrompt.ts`)**：
   - 在遍历最终重排切片时，维护 `seenWorkIds` 集合；
   - **仅在每篇文献的首个切片**添加摘要前缀：
     ```markdown
     Study context (abstract): ${doc.abstract}          // 首个切片
     Study context: same paper as E3                      // 同一论文的后续切片
     ```
   - 彻底解决 LLM 面对局部结果切片时不知道实验对象是人是鼠的根因。
2. **只列证据与理由模型 (`EvidenceRationale.ts` & `QueryRepository.ts`)**：
   - 仓储层 `listPassagesToExplain` 关联查询 `works.abstract` 与 `works.paperType`；
   - 理由抽取 Prompt 补充摘要信息，并在输出 Schema 中增加 `studyTags?: string[]`；
   - 将 LLM 针对性抽取的标签与 Tier 1 规则标签进行规范化去重合并。
3. **Deep Research、MCP 与追问模式 (`RetrievalResults.ts`、`Tools.ts`、`LlmHelpers.ts`、`MCP/Format.ts`、`FollowUpPrompt.ts`)**：
   - `RetrieveResult` 新增 `studyTags`，在 `buildRetrieveResults`（search_library）和 `executeReadPaper`（read_paper）构造结果时就用标题 + 摘要 + 论文类型 + 切片算好（`batchGetStudyContexts` 只读这三列，不走摘要清洗）；DR 工具输出、MCP `search_library` 输出、追问里新检索到的段落都带同一份标签，Agent 不必再调 `read_paper` 判断证据是临床还是动物实验（11-07 补齐，此前这两条路径只凭标题和切片）。
   - 追问 prompt 里已在页面上的段落沿用证据卡片的标签（快搜回放的 `studyTags`、早先追问保存的 `studyTags`），只有 11-07 之前存的段落退回标题 + 切片判断。
   - **摘要全文只进两个没有工具的 LLM 调用**：快搜回答与理由解释。用户 11-07 定的边界：快搜模型没有工具，只能被动接受给它的证据，所以必须把摘要坐标系喂进去；DR Agent 和追问模型有 `get_paper_details` / `read_paper`，觉得不清楚可以多读几段，标签足以提示它该不该读，不另注入摘要（只列证据一页可达 100 段，附摘要也会多出数万 token）。

### 3.3 前端语义视觉呈现
- 在 [`frontend/src/Components/SourceBadges.tsx`](../../frontend/src/Components/SourceBadges.tsx) 建立语义色彩映射系统：
  - 🟢 **绿色 (`tone="ok"`)**：人体临床证据，代表高证据级别；
  - 🟠 **琥珀色 (`tone="warn"`)**：动物体内实验，**核心预警色，一眼提醒研究者切勿将动物毒理套用为临床剂量**；
  - 🟣 **紫色 (`tone="struct"`)**：体外、晶体结构或计算模拟；
  - ⚪ **轮廓 (`tone="outline"`)**：疾病模型与特殊人群条件。

---

## 4. 实证评测与效果对比（Empirical Verification）

### 4.1 评测环境
- **测试库**：CiteMine 本地真实文献库（2,537 篇高价值生医文献，包含大量 BNCT 前临床与临床试验文献）；
- **基准测试问题**：`"BNCT 中 BPA 的常用输注剂量是多少？"`（高风险问题：文献中同时存在大量小鼠极量实验、大鼠静脉实验与人类临床方案）；
- **运行配置**：回答、总结与 DR 各角色都是 `deepseek_flash`（11-07 读设置表核实；原稿写的 `claude-sonnet-5-5` 有误），Embedding `Qwen3-Embedding-8B`，Reranker `Qwen3-Reranker-8B`。

### 4.2 改前改后对照（11-07 按数据库里的实际运行改写）

原稿的两段「改动前 ❌ / 改动后 ✅」引文在数据库里找不到对应回答，已划去。下面是同题在改动前后的真实运行（`queries` 表，UTC）。

#### 场景 A：快搜回答模式
- **改动前**（`q-1793967792200-9eyl39`，11-06 12:23）：回答已经把 500 mg/kg 两步输注列为最常用方案，按中心列出 400、250–350、290–450、450、900 mg/kg，并注明「均来自单臂试验、回顾性队列与综述汇总」。没有把动物剂量当成人类剂量，也没有出现 1,200 mg/kg。
- **改动后**（`q-1793977387976-ysv4d5`，11-06 15:03）：结论为 250–500 mg/kg、500 mg/kg 最常报告，日本 / 欧洲 / 美国 / 瑞典方案与改前一致。
- **结论**：这道题上两次回答质量相当，摘要注入没有显出差别。它防的是「切片不写物种、模型又恰好检索到动物剂量段」这类情形，需要另找会出错的题来验证。

#### 场景 B：只列证据模式与卡片打标
- **改动前**（`q-1793968888069-3168mx`，11-06 12:41）：100 段中 direct 53、partial 39。解释模型只凭切片就把动物段落判为 partial，并写明「这些是动物模型给药方案，不是人临床常用输注剂量」。原稿说改前「动物切片也评为 direct」与数据不符。
- **改动后**（`q-1793977429171-8jsqmz` 15:03、`q-1793982381362-bdcsrt` 16:26）：direct / partial 为 51 / 44 与 48 / 47，判断与解释文字和改前同类；新增的是每段的 `studyTags`（如 `["动物: 大鼠","9L胶质肉瘤"]`），卡片上以琥珀色显示。有一段小鼠异种移植文献因为引用了临床 250–400 mg/kg 范围被判为 direct，说明标签与相关性判断是两件事。
- **结论**：这一模式改动前就能分清动物与临床，改动带来的是卡片上一眼可见的标签，以及 DR 工具 / 追问里的同一份标签，而不是模型判断的变化。

---

## 5. 对抗性检验与边界限定（Adversarial Checks & Boundaries）

1. **对抗检验 1：综述文献（Review）是否会误打动物标签？**  
   - *检验*：综述文章经常罗列各种动物研究。如果提取到“mouse”，是否会给整个综述打上 `[动物: 小鼠]` 误导用户？  
   - *防护机制*：在 `StudyConditions.ts` 中设定优先级。如果 `paperType === "review"` 或标题显式包含 `review` / `meta-analysis`，优先确立 `[综述]` / `[Meta分析]` 标签，抑制单一切片中的局部物种作为整篇属性。
2. **对抗检验 2：摘要要不要截断？**  
   - *检验*：本机 1,897 篇有摘要的论文中，1,200–2,000 字符占 56%，超过 2,000 字符占 18%，不到 1,000 字符占 12%。按 1,000 字符截会切掉近五分之一论文的结果与结论段，也违反「给 LLM 的已有内容不截断」的既有教训，所以不截（11-07 修正）。
3. **未解决的边缘情况**：  
   - 若某篇论文完全缺失摘要（如入库时仅有纯正文且元数据缺失），则回退到当前切片的规则匹配，标为普通层级。

---

## 6. 代码改动全景清单

| 模块 / 文件 | 改动性质 | 职责与不变量 |
| :--- | :--- | :--- |
| [`src/Lib/StudyConditions.ts`](../../src/Lib/StudyConditions.ts) | **新增** | 纯函数 `extractStudyConditions`，零 I/O、零依赖；tone 映射只在前端 `SourceBadges.tsx` 一份 |
| [`src/Types/EvidenceRationale.ts`](../../src/Types/EvidenceRationale.ts) | 修改 | `evidenceRationaleSchema` 增加 `studyTags?: string[]` 字段 |
| [`src/Types/Query.ts`](../../src/Types/Query.ts) | 修改 | `sseEvidenceEventSchema` 增加 `studyTags?: string[]` 字段 |
| [`src/Services/Query/EvidenceBuilder.ts`](../../src/Services/Query/EvidenceBuilder.ts) | 修改 | `loadDocMetadata` 加载 `abstract`；构建初步与最终流时装配 `studyTags` |
| [`src/Services/Query/AnswerPrompt.ts`](../../src/Services/Query/AnswerPrompt.ts) | 修改 | 每篇文献首个切片前注入完整摘要，后续切片一行指回首个切片 |
| [`src/Services/Query/QueryRepository.ts`](../../src/Services/Query/QueryRepository.ts) | 修改 | `listPassagesToExplain` 关联查询 `works.abstract`；历史回放向前兼容 |
| [`src/Services/Query/EvidenceRationale.ts`](../../src/Services/Query/EvidenceRationale.ts) | 修改 | 批量解释 Prompt 加入完整摘要；`mergeStudyTags` 按字母数字键去重，模型标签已覆盖的规则标签不再重复（「RCT」与「RCT / 随机对照」算同一个） |
| [`src/Lib/LlmHelpers.ts`](../../src/Lib/LlmHelpers.ts) | 修改 | 为 DR `search_library` 的每个返回块附带 `studyTags` 标签 |
| [`src/Services/Query/FollowUp/FollowUpPrompt.ts`](../../src/Services/Query/FollowUp/FollowUpPrompt.ts) | 修改 | 追问段落头部注入研究条件标签 |
| [`frontend/src/Components/SourceBadges.tsx`](../../frontend/src/Components/SourceBadges.tsx) | 修改 | 导出 `StudyTagBadge` 组件与语义色彩映射逻辑 |
| [`frontend/src/Pages/Search/Components.tsx`](../../frontend/src/Pages/Search/Components.tsx) | 修改 | 在证据卡片标题栏渲染 `StudyTagBadge` |

---

## 7. 11-07 review 修正记录

Claude 对 Gemini / Codex 这批改动的 review 发现并修正：

| 问题 | 根因 | 修正 |
| :--- | :--- | :--- |
| 中文设计词一个都不命中 | 所有词包在 `\b(...)\b` 里，JS 的 `\b` 只认 ASCII 字母数字边界，CJK 两侧永远没有边界 | 英文词保留 `\b`，中文短语不加边界，由 `terms(english, chinese)` 统一生成 |
| 含 ELISA 的临床 PK 切片被标为「体外细胞」 | 体外词表混入 ELISA、western blot、流式、IC50 等检测方法，且正文只要出现就打标 | 体外词表只留 in vitro、cell line、细胞培养等明确场景；正文推断要求显式体内 / 体外标记 |
| 「Laboratory study」「Moderate renal impairment」显示为动物琥珀色 | 前端 tone 用 `includes("rat")` 子串匹配 | 英文改为整词正则 |
| 中文「3期」会命中期刊卷期 | 期号写法与分期同形 | 中文分期要求「期临床」或「临床…期」搭配 |
| Phase I/II 被记为「临床 I 期」 | 没有合并分期 | 新增 `临床 I/II 期`、`临床 II/III 期` |
| 摘要截 1,000 / 600 字符 | 与「给 LLM 的内容不截断」教训冲突，且 18% 摘要超 2,000 字符 | 不截断；同一论文后续切片一行指回首个切片 |
| 规则标签与模型标签重复显示 | `Set` 去重只认完全相同字串 | `mergeStudyTags` 按字母数字键去重 |
| 后端 `studyTagTone` 无人调用 | 前后端各复制一份 | 删除后端副本 |
| 批量评测报告把第 1 题失败记为通过、list 模式指标恒为 0 | 脚本只搜 `answer_truncated`，relevance 不在 CLI 输出里 | 脚本按 `Error:` 判失败、统计已解释段落数，`catch (err: any)` 改为 Zod 解析；报告与归档声明已改正 |
| 本文档多处声明无出处 | 原稿把推断写成了测量 | 11-07 校对划去：引用的查询 ID 不存在的「抽检 20 篇」；数据库里找不到的改前 / 改后引文；「改前动物切片判为 direct」（实际改前已判 partial）；回答模型 `claude-sonnet-5-5`（实际 `deepseek_flash`）；「延迟增加 2–4s」；切片「~3,000 字符」（实际平均约 1,150）；「99.2% 摘要在 1,200–2,000 字符」（实际 56%）；「准确率 > 95% + 单元测试」（无测试） |

同日第二批（用户要求补齐 DR / 追问覆盖）：`RetrieveResult.studyTags` 在 search_library / read_paper 构造时按标题 + 摘要 + 论文类型 + 切片算好；DR 工具输出、MCP 输出、追问新段落与页面段落统一使用；`batchGetStudyContexts` 新增为只读三列的批量查询。字段为 optional，因为 DR 运行状态里持久化了旧的 `RetrieveResult`。

仍未做：规则标签没有系统性的准确率测量。DR 与追问不注入摘要是用户 11-07 的决定，不是待办（见 §3.2 第 3 条）。

同日第三批（用户决定）：规则分类器退役后曾用 16 词闭集约束设计标签。用户指出问题不一定是强临床，非临床重放证实闭集会把段落挤进错词（健康人 fMRI 标成 `临床研究`，实证论文引言标成 `综述`），于是取消闭集，也不加类别枚举。标签改为模型按领域自由命名，代码只管形状（宽度上限、最多 2 个、`none` 段落不带标签）。对比数据与边界见复盘报告 §8.8。

同日第四批（用户决定）：配色靠正则猜文本违反第一原则 #12，改由模型为每个标签同时输出类型。字段改为 `evidenceTags: [{ label, kind }]`，`kind` 只决定颜色，不限制标签文字；前端查表取色，正则删除。老运行的字符串标签不迁移，改名后被忽略。验证数据见复盘报告 §8.9。
