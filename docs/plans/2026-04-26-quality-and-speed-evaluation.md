# Online + Local 查询质量与速度评估报告

> 日期：2026-04-26
> 数据来源：66 次 Online 查询 + 12 次 Local 查询，跨 10 个学术领域
> 关联：`docs/plans/2026-04-26-provenance-tracking-handoff.md`（provenance 数据）

## 1. 评估方法

### 1.1 查询集
10 个领域 × Online + Local 各一次：

| # | 领域 | 查询 |
|---|------|------|
| 1 | CS/AI | transformer architecture scaling laws for large language models |
| 2 | 医学/肿瘤 | immune checkpoint inhibitor resistance mechanisms in melanoma |
| 3 | 药学/纳米 | nanoparticle drug delivery systems for crossing blood-brain barrier |
| 4 | 物理/凝聚态 | topological insulators and quantum spin Hall effect |
| 5 | 生物技术 | CRISPR-Cas9 base editing efficiency in plant genome engineering |
| 6 | 心理学 | cognitive behavioral therapy effectiveness for treatment-resistant depression |
| 7 | 社会科学 | impact of social media on political polarization in democratic societies |
| 8 | 材料科学 | perovskite solar cell stability degradation mechanisms |
| 9 | 消化内科 | gut microbiome dysbiosis and inflammatory bowel disease pathogenesis |
| 10 | AI 对齐 | reinforcement learning from human feedback alignment tax in language models |

### 1.2 评估维度

**质量**：人工逐篇阅读回答，评估 5 项：
- 机制链完整性（step-by-step 是否覆盖关键环节）
- 引用精准度（evidence 是否真正回答了问题）
- 经典论文命中率（该领域公认的 landmark papers 是否被检索到）
- 噪声比例（不相关或低相关 evidence 占比）
- Evidence strength assessment 质量（分层是否准确）

**速度**：从 DB timings 和 trace 文件提取。

---

## 2. 速度评估

### 2.1 Online 模式（66 次查询统计）

```
                     min    p25    p50    p75    p90    p95    max    avg
Total              45.2s  76.7s  97.3s 130.8s 211.3s 263.1s 313.1s 116.9s
```

**SLO 60s 达标率：~5%**。p50 = 97.3s，离目标差 1.6x。

#### 时间构成（avg 108.4s 拆解）

| 阶段 | 占比 | 平均 | p50 | p95 | 说明 |
|------|------|------|-----|-----|------|
| acquisition + ingest | **31.3%** | 34.0s | 28.6s | 84.4s | 最大瓶颈。下载 + OCR + 嵌入 |
| planning | 23.5% | 25.4s | 9.9s | 148s | 含旧数据慢模型；新查询稳定 4.5s |
| search providers | 11.9% | 12.9s | 12.4s | 26.6s | 7 provider 并行，受最慢 provider 限制 |
| enrich (S2 + JQ) | **11.9%** | 12.9s | 9.3s | 31.4s | 隐藏瓶颈——补 abstract + journal quality |
| reranker_scoring | 7.1% | 7.7s | 8.2s | 14.4s | paper-level rerank 144 篇 |
| other / overhead | 11.2% | 12.2s | — | — | context switch、SSE、DB 写入 |
| retrieval | 1.7% | 1.8s | 1.0s | 6.5s | FTS + ANN 双路 |
| chunk reranking | 1.5% | 1.6s | 1.1s | 3.6s | evidence-level rerank |

#### 10 次新查询细粒度拆解（planning 已优化后）

| 查询 | 总时间 | search | enrich | reranker | acquisition | acq 成功率 |
|------|--------|--------|--------|----------|-------------|-----------|
| AI: RLHF | **63.7s** | 7.5s | 22.0s | 8.3s | 18.1s | 90% |
| Biotech: CRISPR | 67.1s | 12.1s | 13.8s | 9.9s | 24.1s | 80% |
| CS: Transformer | 69.3s | 18.5s | 21.1s | 10.0s | 14.0s | 93% |
| Pharma: BBB | 71.0s | 10.2s | 8.3s | 7.2s | **39.0s** | 60% |
| Gastro: IBD | 74.7s | 12.8s | 19.5s | 10.9s | 19.2s | 73% |
| Psych: CBT | 79.0s | 12.7s | **30.4s** | 6.1s | 23.4s | 67% |
| MatSci: Perovskite | 89.6s | 11.0s | **31.4s** | 6.9s | 33.3s | 90% |
| Medical: Checkpoint | 91.4s | 15.5s | 6.7s | 16.6s | **37.2s** | 73% |
| SocSci: Polarization | **101.1s** | 12.0s | **39.6s** | 3.7s | 23.4s | 67% |
| Physics: Topo Insul. | **108.5s** | 12.6s | **30.1s** | 9.0s | 16.1s | 93% |

**发现**：
- enrich 和 acquisition 交替成为最大瓶颈
- enrich 波动最大（1.1s → 39.6s），取决于多少论文缺 abstract
- 成功率高的查询（Physics 93%）反而最慢——28 篇 PDF 都要下载 + OCR

#### Acquisition per-paper 统计

| 指标 | 值 |
|------|-----|
| p50 per-paper | 3-8s |
| p95 per-paper | 10-28s |
| max per-paper | 34.2s（Metformin 一篇卡住全管线）|
| OCR avg | 1.2 - 5.7s / paper |
| embed_flush avg | 2.3 - 4.4s / batch |

#### Embed 背压问题

| 查询 | embed_enqueue avg | embed_flush avg | 说明 |
|------|-------------------|-----------------|------|
| Medical | **14.6s** | 3.3s | flush 跟不上 → 队列满 → enqueue 等待 |
| SocSci | **8.8s** | 3.7s | 同上 |
| RLHF | 0.0s | 2.9s | 正常——论文少 |

### 2.2 Local 模式（12 次查询统计）

| 查询 | 时间 | Evidence | Papers | Answer 长度 |
|------|------|----------|--------|-----------|
| CBT Depression | **12.2s** | 9 | 5 | 1.9K |
| Social Media | 18.2s | 9 | 5 | 5.0K |
| Topological Insulators | 23.0s | 10 | 5 | 6.9K |
| RLHF | 24.8s | 11 | 2 | 6.1K |
| Nanoparticle BBB (#2) | 25.8s | 13 | 7 | 7.4K |
| Topological Insulators (#2) | 25.7s | 10 | 5 | 7.7K |
| Transformer Scaling | 27.4s | 16 | 7 | 7.5K |
| Nanoparticle BBB (#1) | 27.1s | 23 | 12 | 8.2K |
| Perovskite Solar | 32.0s | 7 | 5 | 8.7K |
| Gut Microbiome IBD | 33.2s | 16 | 10 | 10.2K |
| CRISPR Base Editing | 37.8s | 20 | 11 | 8.8K |
| Checkpoint Inhibitor | **39.4s** | 19 | 11 | 10.3K |

**统计**：
- p50 = **26.4s**（SLO 30s ✅ 达标）
- min = 12.2s → max = 39.4s
- 时间主要由 evidence 数量决定（23 evidence → 27s；9 evidence → 12s）
- answer 生成占 ~60% 时间（LLM streaming）

---

## 3. 质量评估

### 3.1 逐查询评分

#### ✅✅ 极好（5/10）

**物理：Topological Insulators**（10 evidence, 5 papers, 7.7K 字）
- 机制链：SOC → band inversion → Z₂ invariant → bulk-boundary correspondence → TR protection → breaking TR → experimental → superconducting proximity。**8 步完整**
- 经典论文：BHZ 2006 Science（原始预测）✅、Hasan & Kane 2010 RMP（权威综述）✅、Physics Today 2010（科普综述）✅、TMD QSH 2014 Science ✅
- 亮点：2π spin rotation 导致 destructive interference 的物理解释非常精确
- 噪声：0/10 evidence 不相关
- arXiv 全文 100%——物理领域的天然优势

**材料：Perovskite Solar Cell**（7 evidence, 5 papers, 8.7K 字）
- 机制链：external stress → photoinduced → CTL degradation → ion migration → combined stress → irreversible failure。**6 步完整**
- 经典论文：Nature Energy 2020 ISOS 共识声明 ✅、Advanced Energy Materials ×3 ✅、Advanced Functional Materials 综述 ✅
- 亮点：区分 reversible（ion migration）vs irreversible（chemical decomposition）降解
- 噪声：0/7

**医学：Checkpoint Inhibitor Resistance**（19 evidence, 11 papers, 10.3K 字）
- 机制链：JAK1/2 mutation → alternative checkpoints → TME macrophages → CTLA-4 → gut microbiome → antigen presentation。**6 大板块 × 子步骤**
- 经典论文：Nature Immunology 2022 综述 ✅、Biomedicines 2021 ✅、Pharmacological Research 2017 ✅
- 亮点：表格式 evidence strength 评级（7 个机制 × strong/moderate），学术写作标准
- FMT 临床试验数据（20-30% ORR from phase I）✅
- 噪声：1/19（metformin 论文在 online 混入，local 模式成功过滤）

**消化：Gut Microbiome IBD**（16 evidence, 10 papers, 10.2K 字）
- 机制链：dysbiosis → metabolic reprogramming → barrier disruption → M cell dysfunction → immune dysregulation → self-reinforcing cycle → therapeutic。**7 步完整**
- 亮点：M cell 视角（Step 4）比多数综述都深——这是 2025-2026 新发现
- Nature 2019 HMP2 多组学 ✅
- 噪声：1/16（metformin 论文在 local 模式被排到 #9，rr=0.064 低分但未进入正文引用）

**生物技术：CRISPR Base Editing**（20 evidence, 11 papers, 8.8K 字）
- 机制链：design → delivery（4 方法对比）→ target recognition → DNA repair → byproduct → optimization → validation。**7 步完整**
- **比 Online 模式显著改善**：Online 模式 reranker 分不清 base editing vs genome editing，Local 模式通过全文检索精准定位到 base editor 优化论文（Communications Biology 2025）
- 具体数据精确：hyPopCBE-V1 90.70% efficiency, 20.93% clean edits
- 噪声：~5/20（有几篇 general CRISPR / mammalian 论文，但在 Evidence strength 中被标注为 "Limited evidence"）

#### ✅ 好（3/10）

**AI：RLHF Alignment Tax**（11 evidence, 2 papers, 6.1K 字）
- 机制链：SFT → reward model → PPO → overoptimization → mitigation strategies → iterative refinement。**6 步完整**
- 核心论文：Anthropic HH paper 2022 ✅、RRHF 2023 ✅、HC-RLHF ✅、OCRM ✅
- 能正确识别不相关 evidence 并标注 "entirely unrelated" ✅
- **问题**：DPO（Direct Preference Optimization）在 abstract-only evidence 中有但未被正文引用
- **问题**：只有 2 篇独立论文的全文支撑（其余是同一论文不同段落）

**药学：Nanoparticle BBB**（23 evidence, 12 papers, 8.2K 字）
- 机制链：systemic circulation → surface functionalization → transcytosis → efflux transporters → physical disruption → physicochemical → therapeutic delivery。**7 步完整**
- Nature Reviews Drug Discovery 引用 ✅
- 覆盖 efflux transporters（Pgp/MRP/BCRP）这个经常被忽略的角度 ✅
- **问题**：~4/23 evidence 是低相关论文（AI drug discovery、LNP，rr < 0.25）
- **问题**：同一论文（ACS AMI 2021、Frontiers 2022）各出现 2 次

**药学：PROTAC**（39 evidence，早期查询，手动评估）
- 机制链：ternary complex → ubiquitination → catalytic turnover → advantages（6 子项）→ clinical。**完整**
- Nature Reviews Clinical Oncology、Science、JACS 等顶刊 ✅
- 亮点：识别 ARV-110 Phase III 进展
- **问题**：大量 evidence 来自化学合成表征段落（NMR/MS 数据），对机制解释无帮助

#### ⚠️ 中等偏弱（2/10）

**CS：Transformer Scaling Laws**（16 evidence, 7 papers, 7.5K 字）
- 机制链覆盖了 data dimensionality → power law → simplicial attention → BitNet → compute-optimal → generalization
- 有新颖视角：2-simplicial attention 改变 scaling exponent
- **核心问题 ①**：**缺少 Kaplan et al. 2020 和 Chinchilla 2022——定义 scaling laws 的两篇奠基论文完全缺失**
- **核心问题 ②**：10+ evidence 被回答自己标注 "not directly relevant"——库里真正相关论文太少
- **核心问题 ③**：时序模型 scaling law 论文被当核心证据，实际是不同领域
- **核心问题 ④**：#1 evidence 是推理加速论文，与 scaling laws 无关

**社会科学：Social Media Polarization**（9 evidence, 5 papers, 5.0K 字）
- 机制链 5 步（filter bubble → selective exposure → affective → feedback → reduced deliberation）结构清晰
- Journal of Communication 2024 ✅
- **核心问题 ①**：偏泛（generic），缺少具体实证数据——Bail et al. 2018 PNAS（反直觉发现：exposure to opposing views increased polarization）完全缺失
- **核心问题 ②**：Evidence strength 说 "contested" 但没举出反对证据
- **核心问题 ③**：Journal of Econometrics 计量经济学方法论文混入（online 查询时 rr=0.999，明显 reranker 被骗）

#### ⚠️ 偏弱（1/10）

**心理学：CBT for Treatment-Resistant Depression**（9 evidence, 5 papers, 1.9K 字）
- 引用了 CoBalT trial（Lancet Psychiatry 2016）✅
- **核心问题 ①**：回答太短（~500 字正文），不是 step-by-step 结构而是段落式
- **核心问题 ②**：缺少机制解释——CBT 如何通过认知重构/行为激活作用于 TRD 的机制完全没有
- **核心问题 ③**：缺少与药物治疗的效果对比数据（NNT、effect size）
- **可能根因**：库里 CBT + TRD 全文论文只有 5-6 篇，evidence 不够深入，LLM 正确选择了简短作答而非编造

### 3.2 质量评分总表

| 领域 | Online 评分 | Local 评分 | Evidence 数 | Answer 长度 | 关键差异 |
|------|-----------|-----------|------------|-----------|---------|
| 物理 | ✅✅ | ✅✅ | 10 | 7.7K | arXiv 全文 100%，经典全命中 |
| 材料 | ✅✅ | ✅✅ | 7 | 8.7K | 顶刊 5/5 |
| 医学 | ✅ | ✅✅ | 19 | 10.3K | Local 更好——过滤掉了 cross-contamination |
| 消化 | ⚠️ | ✅✅ | 16 | 10.2K | Local 显著优于 Online（M cell 深度） |
| 生物技术 | ⚠️ | ✅✅ | 20 | 8.8K | **Local 远优于 Online**——全文解决了 base editing vs genome editing 区分 |
| AI RLHF | ✅ | ✅ | 11 | 6.1K | 一致 |
| 药学 BBB | ✅ | ✅ | 23 | 8.2K | 一致 |
| 社科 | ⚠️ | ⚠️ | 9 | 5.0K | 两者都弱——库里论文少 |
| CS Scaling | ⚠️ | ⚠️ | 16 | 7.5K | 两者都弱——缺 landmark papers |
| 心理 | ✅ | ⚠️ | 9 | 1.9K | Local 更弱——库里全文论文太少 |

### 3.3 质量与速度的关系

| 度量 | 相关性 | 说明 |
|------|--------|------|
| Evidence 数 ↔ Answer 长度 | 强正相关（r≈0.8） | 更多 evidence → 更长更深的回答 |
| Evidence 数 ↔ 质量评分 | 中等正相关 | 7+ evidence 基本保证 ✅，20+ 保证 ✅✅ |
| 全文比例 ↔ 质量评分 | **强正相关** | 全文 100% 的查询全部 ✅✅ |
| 查询时间 ↔ 质量评分 | 无相关 | 快查询（12s CBT）可能质量差；慢查询（108s Physics）质量好 |
| Acquisition 成功率 ↔ 质量 | 弱正相关 | 成功率 > 80% 的查询质量更好 |

---

## 4. 系统性问题

### 4.1 已确认问题

| 问题 | 严重度 | 影响范围 | 触发条件 |
|------|--------|---------|---------|
| **Cross-contamination** | 🔴 高 | 所有 Online 查询后的 Local 查询 | 同 library 旧查询入库的论文被新查询 retrieval 召回。IBD 查询混入 metformin 论文 |
| **Reranker 细粒度语义不足** | 🔴 高 | CS / 社科 / 跨学科查询 | Qwen3-Reranker-8B 无法区分 "base editing" vs "genome editing"；计量经济学方法论文 rr=0.999 混入社科查询 |
| **同一论文多 chunk 重复** | 🟡 中 | 所有查询 | ann + fts 两路命中同一论文不同段落 → evidence 里同一论文占 2-3 条 |
| **Embed 背压** | 🟡 中 | 大量全文入库的查询（医学/物理） | embedding API 吞吐受限 → embed_enqueue 等待 14s |
| **Enrich 隐藏瓶颈** | 🟡 中 | 所有 Online 查询 | S2 batch lookup 对所有缺 abstract 论文补全，但 pubmed 92% 已有 abstract |
| **s2_rec 纯浪费** | 🟡 中 | 所有 Online 查询 | 459 篇 → 1 篇进 evidence（0.2%），81s 总耗时 |
| **Landmark 论文缺失** | 🟡 中 | 新兴/跨学科领域 | CS 缺 Kaplan 2020 / Chinchilla 2022；社科缺 Bail 2018 |
| **Library 累积噪声** | 🟡 中 | 重复使用同一 library | 随着查询增多，library 里无关论文越来越多 |

### 4.2 Local vs Online 质量差异分析

**Local 模式在 3/10 领域明显优于 Online**：
1. CRISPR：全文检索能精准定位 "base editing" 段落，reranker 不需要区分标题级语义
2. IBD：cross-contamination 被 reranker 低分自然过滤（rr=0.064）
3. Checkpoint：更多相关 evidence 来自全文段落级匹配

**Local 模式在 1/10 领域明显弱于 Online**：
1. CBT：库里全文论文不够（只有 5 篇），Online 模式至少还有 abstract-only fallback 补充

**结论**：Local 质量的天花板取决于库的论文数量和全文覆盖率。**Online 的核心价值是发现新论文 + 入库**，Local 的核心价值是**在已有全文上做深度检索**。

### 4.3 Answer 质量模式

**LLM 的回答呈现一致的结构模式**：
- **High-Level Overview**（1 段总结）
- **Step-by-Step Mechanism**（5-8 步骤，每步引用 1-3 个 evidence）
- **Evidence Strength Assessment**（strong / moderate / tentative / limitations 四级）

**这个模式的优势**：
- 机制链强制 LLM 按逻辑顺序组织信息
- Evidence strength 分层让用户知道哪些结论可靠、哪些需要谨慎
- 每个 step 独立引用，溯源清晰

**这个模式的劣势**：
- 证据不足时 LLM 宁可写 500 字也不展开推测（CBT 案例）——这其实是**正确行为**
- 同一论文多 chunk 可能被引用在不同 step 中（重复但不误导）
- 不相关 evidence 通常被隔离到 "Limitations" 段标注"not directly relevant"——LLM 自洁能力强

---

## 5. 优化建议

### 5.1 速度优化（按 ROI 排序）

| 优先级 | 项目 | 当前耗时 | 预期节省 | 复杂度 |
|--------|------|---------|---------|-------|
| **P1** | 禁用 s2_recommendations | wall 2-9s（并行） | -0~5s（减 5 篇 acquisition） | ~5 行 |
| **P1** | S2 enrich 跳过已有 abstract | p50=9.3s | **-5~15s** | ~20 行 |
| **P2** | Acquisition per-paper timeout 收紧（15s） | max=34s | -5~20s（截断长尾） | ~5 行 |
| **P3** | Embedding batch size / 并发提升 | flush 3s/batch | 减少背压等待 | ~10 行 |
| **P4** | Per-paper max evidence cap | — | 减少 LLM answer 时间 | ~10 行 |

P1 + P2 叠加预期 p50 从 97s → **60~67s**，接近 SLO。

### 5.2 质量优化

| 优先级 | 问题 | 建议方案 | 预期效果 |
|--------|------|---------|---------|
| **P1** | Cross-contamination | per-query scope 隔离检索（只搜当次 + 已有 library） | 消除跨查询噪声 |
| **P1** | 同一论文多 chunk 重复 | `candidateFusion` 加 per-workId cap（max 2 chunks/paper） | 增加 evidence 多样性 |
| **P2** | Reranker 精度 | 评估 Qwen3-Reranker-14B 或多步 rerank（先粗筛后精排） | CS/社科质量提升 |
| **P3** | Landmark 论文缺失 | 维护 per-domain seed paper list，Online 搜索时强制包含 | 保证经典文献命中 |
| **P3** | Library 噪声累积 | 定期清理或 per-query 临时 library | 长期质量保障 |

### 5.3 不需要优化的部分

- **Local 模式速度**：p50=26s，已达 SLO 30s。主要瓶颈是 LLM answer 生成（不可压缩）
- **Answer 结构**：step-by-step + evidence strength 模式质量稳定
- **Evidence strength assessment**：LLM 自洁能力强（能识别不相关 evidence 并标注）
- **全文检索精度**：Local 模式在有足够论文时精度极高（5/10 领域 ✅✅）

---

## 6. 关键结论

1. **Local 模式质量天花板高**：在库里有 ≥5 篇全文论文的领域，回答质量达到综述级别（✅✅）
2. **Online 模式核心价值是发现 + 入库**：搜到论文后，Local 检索能力更强
3. **最大速度瓶颈是 enrich + acquisition**（合计 47s/108s = 43%），不是 search providers
4. **最大质量瓶颈是全文覆盖率**：全文 100% 的查询全部 ✅✅；全文 < 50% 的查询全部 ⚠️
5. **3 项速度优化（s2_rec + enrich + timeout）预期 p50 从 97s → 60s**
6. **2 项质量优化（cross-contamination + per-paper cap）可消除主要噪声源**
