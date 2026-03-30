# Noah AI 竞品深度分析

> 日期：2026-03-30
> 产品：noah.bio（生物医药 AI 研究助手）
> 分析来源：两份公开分享报告（Search 模式 + Agent 模式），同一主题"GLP-1的研究进展/降糖药物技术尽调"
> 分析重点：执行链条、搜索策略、数据源、与 CiteMine 对标

## 1. 产品概况

**Noah AI** 是一个面向生物医药领域的 AI 研究平台，提供两种核心模式：

- **Search 模式**（快速搜索）：单次 PubMed 检索 → LLM 生成结构化报告，用时 ~3 分钟
- **Agent 模式**（深度研究）：多轮多源检索 + HITL 交互 + 反思循环 → 生成技术尽调报告，用时 ~45 分钟

**产品矩阵（侧边栏可见）：**
- 智能助手（Search/Agent 两种模式）
- 数据库：临床结果洞察、药物管线、催化剂日历、临床指南
- 会议见解
- 智能绘图
- 智能翻译（测试版）
- 国自然写作（测试版）

**商业模式：** SaaS，需登录，/hitl/ 路径需要认证（/share/ 路径公开）。定价未知。

**目标用户：** 偏投资/商业决策（Agent 报告标题为"技术尽调报告"，含投资建议和 Go/No-go 评分），兼顾学术研究。

---

## 2. Search 模式（快速搜索）执行链条

### 2.1 流程

```
用户提问："GLP-1的研究进展"
  → 思考及资料检索
    → PubMed 学术文献搜索（单次）
      → 搜索词生成（英文关键词组）
      → PubMed 返回 20 篇论文
    → 搜索结束
  → LLM 生成报告
  → 文献一览
用时：3分19秒
```

### 2.2 搜索策略

- **单源**：仅搜索 PubMed，无 Semantic Scholar / CrossRef / OpenAlex
- **单次查询**：生成一组英文关键词 `"GLP-1 receptor agonist tirzepatide semaglutide retatrutide obesity cardiovascular outcomes oral GLP-1..."`，一次提交
- **无多查询扩展**：不做 query decomposition 或 multi-query expansion
- **无双语**：搜索词全英文，未做中英双语扩展
- **20 篇固定**：返回 20 篇论文，无动态调整

### 2.3 数据深度

- **仅摘要/标题**：不获取全文，LLM 从 abstract 层面综合信息
- **无 reranking**：使用 PubMed 默认排序，无 reranker 精排
- **无段落级检索**：无法做 evidence-level 溯源

### 2.4 输出结构

报告分段完整，对临床用户友好：

1. **直接结论**（要点式，3-5 个核心发现）
2. **简要概述**（机制与趋势，带 inline 引用 [1] [4]）
3. **关键药物/策略与进展对比表**（6 行 × 5 列：药物/靶点/适应证/疗效/安全性）
4. **临床意义与未决问题**（4 个要点）
5. **未来研究方向**（4 个要点）
6. **临床实践提示**（3 个要点）
7. **推荐继续阅读**（按主题分类的权威综述列表）
8. **文献一览**（PMID / IF / 作者 / 日期卡片）

### 2.5 引用方式

- 数字标注 `[1]` `[2]`，点击跳转 PubMed URL
- **论文级引用**，非段落级——用户无法知道具体声明来自论文哪一段
- 文献卡片显示 PMID、IF（影响因子）、作者缩写、发表日期

### 2.6 评价

**优点：**
- 结构化输出质量高，药物对比表对临床用户很实用
- 引用格式清晰，文献卡片信息密度好
- 有"临床实践提示"和"推荐继续阅读"段，面向终端用户

**短板（CiteMine 可超越）：**
- 单源检索（仅 PubMed）覆盖面有限
- 只搜摘要，关键数据可能在全文正文中遗漏
- 无段落级溯源，引用无法验证
- 3 分 19 秒对单源 + 单次查询来说偏慢
- 无本地库混合检索能力

---

## 3. Agent 模式（深度研究）执行链条

### 3.1 完整流程

```
用户提问："请评估用于降糖的GLP-1类药物..."
  │
  ├─ 问题澄清（HITL，6个结构化多选题，可Skip）
  │   1. 覆盖范围（机制）：单靶/多靶/其他
  │   2. 模态深度：非常规模态深入/已验证为主/指定模态
  │   3. 适应症与终点：T2D/T2D+肥胖/更广泛
  │   4. 地区/监管：全球/指定/无偏好
  │   5. 输出形式：简明(2-3页)/详尽(10-15页)/表格+叙述
  │   6. 时间范围：过去12个月/指定
  │   → 格式化回复："1:A 2:B 3:... 4:... 5:... 6:..."
  │
  ├─ 问题确认（LLM 生成完整 Scope Definition）
  │   含：Core Question, Scope Definition, 8个Key Analysis Areas,
  │   Success Criteria, Deliverable Format
  │   → 用户确认
  │
  ├─ 执行（14步）
  │   ① Plan-Sequence       ─ 生成参数化工具调用计划 + 预设 fallback 路径
  │   ② Drug-Analysis       ─ 专有药物管线数据库查询（169个药物项目）
  │   ③ Clinical-Trial-Result-Analysis ─ 专有临床试验结果数据库
  │   ④ Medical-Search      ─ PubMed + PDF 解析（4个主题 × 多组搜索词）
  │   ⑤ Self-Reflection ①  ─ 覆盖度评估 + gap 识别 + 补充查询规划
  │   ⑥ Web-Search         ─ 通用网页搜索
  │   ⑦ Patent-Search      ─ 专利数据库搜索
  │   ⑧ Finance-Search     ─ 财务/市场/定价数据
  │   ⑨ Self-Reflection ②  ─ 第二轮覆盖度评估
  │   ⑩ News-Search        ─ 新闻搜索
  │   ⑪ Medical-Search(2)  ─ 第二轮文献补充
  │   ⑫ Finance-Search(2)  ─ 第二轮财务补充
  │   ⑬ Self-Reflection ③  ─ 最终充分性评估
  │   ⑭ Generate-Summary   ─ 生成18页报告
  │
  └─ 报告输出 + 可选生成幻灯片（+2分23秒）

总用时：45分44秒
```

### 3.2 Plan-Sequence（核心设计亮点）

在执行任何搜索之前，LLM 先输出完整的**参数化工具调用计划**：

```
步骤1：Drug-Analysis
  目的：构建GLP-1类降糖药物全景图谱
  查询参数：
    target: "GLP-1" OR "GLP-1R" OR "GLP-1 receptor" OR "GIP" OR "glucagon receptor"
    indication: "diabetes" OR "type 2 diabetes" OR "T2D" OR "obesity"
    phase: 所有阶段，重点标注已上市与III期
  数据提取重点：药物名称、公司、靶点组合、当前阶段、给药途径、分子模态
  理由：Drug-Analysis 数据库可提供全球基线图谱...

步骤2：Clinical-Trial-Result-Analysis
  目的：获取已公布的临床试验结果
  查询参数：...
  数据提取重点：HbA1c变化、体重%变化、MACE、TEAE、停药率...

步骤3：Medical-Search
  查询参数（4个主题 × 多组搜索词）：
    主题A：机制与设计（偏向性激动、双靶协同、三靶共激动、口服SAR）
    主题B：非常规模态（ADC组织定向、siRNA靶向递送、CAR-T可行性）
    主题C：CMC与递送（肽类长效化、口服吸收促进、LNP毒性、ADC质量属性）
    主题D：安全性与监管（GI不良反应、MACE、FDA/EMA指南、寡核苷酸安全性）

步骤4：Self-Reflection
  评估维度：模态覆盖度、数据完整性、时效性、多维对比矩阵、决策支持
  预设补充查询：
    若非常规模态不足 → Web-Search "ADC diabetes beta cell targeting..."
    若CMC/递送缺失    → Patent-Search "GLP-1 oral formulation patent..."
    若监管与准入不明  → Finance-Search "GLP-1 drug pricing reimbursement..."
    若失败案例不足    → Medical-Search "terminated clinical trials GLP-1..."
```

**设计评价：**
- Plan 不只列步骤，还预设了 fallback 路径（"如果 X 不足就追加 Y 搜索"）
- 每个步骤都有明确的"目的"和"理由"，可审计
- 搜索词是参数化的，不是模糊的自然语言描述

### 3.3 专有数据库工具

**Drug-Analysis**：不是搜 PubMed，而是查一个专有的药物管线数据库。输出包含：
- 169 个药物项目（美国/中国，T2D 适应症）
- 结构化字段：靶点组合、分子模态、研发阶段、给药途径、公司
- 按靶点分层矩阵（单靶/GLP-1-GIP双靶/GLP-1-GCGR双靶/三靶/多靶组合）
- TRL（技术成熟度）评分 + Go/No-go 建议

**Clinical-Trial-Result-Analysis**：查临床试验结果数据库，提取：
- 主要终点数值（HbA1c、体重%变化）
- 安全性数据（TEAE、SAE、停药率）
- 亚组分析

**这两个专有数据库是 Noah 最大的护城河**——它们提供的结构化数据在 PubMed 里找不到。

### 3.4 Self-Reflection 机制

3 轮 Self-Reflection，每轮评估 5 个维度：
1. 模态覆盖度（已验证模态 + 非常规模态）
2. 数据完整性（数值化指标、失败案例根因）
3. 时效性（过去12个月里程碑）
4. 多维对比矩阵（6维度可构建性）
5. 研发/投资决策支持（可执行建议可操作性）

反思不是 open-ended 的"看看够不够"，而是有**预定义的评估标准和补充路径**。

### 3.5 输出质量

18 页技术尽调报告，包含：
- 药物全景图谱（按靶点/模态/阶段分层矩阵）
- 临床数据对比表（HbA1c、体重、安全性）
- TRL 评分与 Go/No-go 建议
- 研发/投资建议清单（P1/P2/P3 优先级 + 时间表）
- 数据缺口声明（明确说明哪些信息未获取到）

---

## 4. 与 CiteMine DR 对标分析

### 4.1 架构对比

| 维度 | Noah AI Agent | CiteMine DR |
|------|--------------|-------------|
| **角色架构** | 单 Agent + 多工具 | 4 角色分工（Coordinator/Researcher/Evaluator/Writer） |
| **HITL 时机** | 执行前（6个结构化问题） | 执行中（ask_user 工具） |
| **规划方式** | Plan-Sequence（参数化工具调用 + fallback 路径） | Coordinator todo 列表 |
| **反思机制** | 3 次显式 Self-Reflection | Evaluator 角色验证覆盖度 |
| **搜索源** | PubMed + Web + Patent + Finance + News + 专有 Drug DB + 专有 Clinical Trial DB | PubMed + S2 + CrossRef + OpenAlex + 本地全文库 |
| **全文检索** | 无（仅摘要/标题） | **段落级 FTS + ANN 双路** |
| **证据溯源** | 论文级 [1] [2] | **段落级 [ctx-N]** |
| **搜索轮数** | 多轮（反思驱动补充） | 多轮（Coordinator 规划） |
| **输出** | 18 页技术尽调报告 | DR 报告（sections + citations） |
| **用时** | 45 分钟 | 目标 10-15 分钟 |
| **幻灯片** | 自动生成（+2分钟） | 无 |

### 4.2 Noah 的优势（CiteMine 可借鉴）

1. **Plan-Sequence 的参数化设计**：每个工具调用都预设了具体参数（target/indication/phase），不是模糊的"搜索GLP-1相关论文"。CiteMine 的 Coordinator 应输出更结构化的搜索计划。

2. **Self-Reflection 的预设 fallback**：Plan 阶段不只规划主路径，还规划了"如果 X 缺失就追加 Y"。CiteMine 的 Evaluator 目前是运行时判断缺口，Noah 在 plan 阶段就预判了。

3. **专有领域数据库**：Drug-Analysis 和 Clinical-Trial-Result-Analysis 提供了 PubMed 无法提供的结构化药物管线数据。这验证了 CiteMine 的领域数据库战略（ClinicalTrials.gov + openFDA + PubChem + ChEMBL）。

4. **HITL 前置**：在执行前用结构化多选题澄清需求，减少执行中返工。CiteMine 的 ask_user 是执行中触发的。

5. **数据缺口声明**：报告明确说明"当前数据库无法回答的问题"，增强可信度。

### 4.3 CiteMine 的优势（差异化壁垒）

1. **段落级证据溯源**：Noah 的引用只到论文级，用户无法验证具体声明。CiteMine 溯源到原文段落——这是学术严谨性的根本差异。

2. **全文段落级检索**：Noah 只搜摘要/标题。CiteMine 做 OCR + HTML 全文提取后的段落级语义检索。关键数据在正文 Table 2 里而摘要没提的情况，只有全文检索能捕获。

3. **多源学术检索 + Reranker**：Noah Search 只搜 PubMed；Agent 模式虽然多源，但学术源仍只有 PubMed。CiteMine 融合 S2 + CrossRef + OpenAlex + PubMed + 本地库，RRF 融合 + Reranker 精排。

4. **本地库混合检索**：用户已有的论文库可以和在线搜索结果混合检索。Noah 无此能力。

5. **执行速度**：45 分钟对大多数学术查询太长。CiteMine 目标 10-15 分钟更合理。

6. **开源 + 可控**：Noah 是黑盒 SaaS。CiteMine 的 Open Core 模式让用户控制搜索范围、输出语言、LLM 选择。

### 4.4 Noah 不做 / CiteMine 也不该做的

- **Finance-Search / News-Search**：对学术用户是噪声，偏离核心价值
- **横向铺功能**（智能绘图、智能翻译、国自然写作）：模糊产品定位
- **幻灯片自动生成**：nice-to-have 但不是核心

---

## 5. 快速搜索对标总结

| 维度 | Noah Search | CiteMine 快速搜索（设计） | 判断 |
|------|-------------|----------------------|------|
| 搜索源 | PubMed 单源 | S2+CrossRef+OpenAlex+PubMed 多源 | **CiteMine 显著优势** |
| 查询扩展 | 单组关键词 | 多查询扩展 + 双语 | **CiteMine 优势** |
| 检索深度 | 摘要/标题 | 全文段落级 FTS+ANN | **CiteMine 核心优势** |
| 排序 | PubMed 默认 | RRF 融合 + Reranker 精排 | **CiteMine 优势** |
| 证据溯源 | 论文级 [1] | 段落级 [ctx-N] | **CiteMine 核心优势** |
| 本地库 | 无 | 混合检索 | **CiteMine 独有** |
| 目标时间 | 3分19秒 | < 60s（在线）/ < 30s（本地） | **CiteMine 目标更好** |
| 结构化输出 | 优秀（对比表、分段、建议） | 流式回答 + evidence 卡片 | **Noah 有一定优势**（表格） |
| 文献卡片 | PMID + IF + 作者 + 日期 | 待设计 | 值得参考 |

**结论：Noah Search 模式本质是"PubMed + GPT 写摘要"，任何通用 LLM + PubMed 插件都能做到类似效果。CiteMine 的快速搜索在检索深度、多源融合、段落级溯源上有代际差异。唯一值得学习的是结构化输出（对比表）和文献卡片的信息设计。**

---

## 6. 可执行洞察

### 近期可借鉴（不改架构）

1. **Coordinator 输出更结构化的搜索计划**：参考 Noah 的 Plan-Sequence，让 Coordinator 在 todo 中包含具体搜索词和预期提取字段，而不只是"搜索 X 主题"
2. **Evaluator 的 fallback 路径前置**：在 plan 阶段预判"如果证据不足就补充搜索 Y"
3. **报告中加入数据缺口声明**：明确告知用户哪些信息未能获取，增强可信度

### 中期验证方向

1. **领域数据库接入**验证了方向正确——Noah 的 Drug-Analysis 数据库是核心竞争力，CiteMine 通过接入 ClinicalTrials.gov + openFDA 可获得同等甚至更好的结构化数据能力（直接查官方源 vs 二手商业数据库）
2. **专利搜索集成**——Noah 已集成 Patent-Search，CiteMine 应跟进（优先 Lens.org 论文-专利桥梁）

### 不做的事

- 不做 Finance/News 搜索（学术用户不需要）
- 不做幻灯片生成（偏离核心价值）
- 不做"技术尽调"定位（我们做的是学术文献综述，不是投资报告）
