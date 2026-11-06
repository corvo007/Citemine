# 10个不同领域与不同类型快搜大范围测试评估报告

测试时间: 2026-11-06T12:46:34.570Z

> 11-07 复核：10 题中 9 题完成，第 1 题回答阶段失败（见下表）。汇总列由脚本自动生成，11-07 已按原始输出改正。

## 测试汇总表

| # | 领域 | 题目 | 模式 | 耗时(s) | 关键特征/指标 |
|---|---|---|---|---|---|
| 1 | 代谢性疾病与临床试验 (GLP-1 / Clinical Trials) | 司美格鲁肽与替尔泊肽在减重与降糖疗效及安全性上的头对头比较 | answer | 103.2 | Duration: 103.2s | **FAILED**：回答模型零正文（deepseek-flash 的推理用尽 16384 输出预算，finish_reason=length）；原脚本只检查 answer_truncated 字样，误记为 Truncated: false |
| 2 | 靶向蛋白降解化学 (Medicinal Chemistry / PROTAC) | PROTAC 诱导靶蛋白降解的分子机制与三元复合物形成动力学 | answer | 28.3 | Duration: 28.3s | Chars: 99016 | HasTable: true | Truncated: false |
| 3 | 基因编辑与非病毒递送 (Biotechnology / CRISPR / LNP) | CRISPR-Cas9 体内递送系统的最新研究进展 | answer | 77.1 | Duration: 77.1s | Chars: 200800 | HasTable: true | Truncated: false |
| 4 | 肿瘤纳米医学转化争议 (Nanomedicine / Immuno-Oncology) | 实体瘤中增强渗透与滞留（EPR）效应的争议与临床转化困境 | answer | 79.6 | Duration: 79.6s | Chars: 213274 | HasTable: false | Truncated: false |
| 5 | 认知神经科学 (Cognitive Neuroscience / Body Ownership) | 橡胶手错觉（Rubber Hand Illusion）的多感觉整合与身体所有权脑神经机制 | answer | 37.7 | Duration: 37.7s | Chars: 412174 | HasTable: true | Truncated: false |
| 6 | 神经发育生物学与遗传学 (Neurogenetics / Endocrinology) | 性取向与性别认同的神经生物学与遗传学研究进展 | list_only | 64.1 | Duration: 64.1s | 完成；原脚本的 Aspects / DirectCount 正则不匹配 CLI 输出，数字无效，已从脚本删除 |
| 7 | 社会科学与教育流动性 (Social Mobility / Economics) | 家庭社会经济地位对子代教育获得与代际流动的因果机制综述 | list_only | 103.2 | Duration: 103.2s | 完成；原脚本的 Aspects / DirectCount 正则不匹配 CLI 输出，数字无效，已从脚本删除 |
| 8 | 放射治疗物理与药代剂量 (Radiation Oncology / Dosimetry) | BNCT 中 BPA 的常用输注剂量是多少？ | list_only | 85.5 | Duration: 85.5s | 完成；原脚本的 Aspects / DirectCount 正则不匹配 CLI 输出，数字无效，已从脚本删除 |
| 9 | 细胞生物学与微分布测量 (Cell Biology / Microdistribution) | BNCT 中粒子在细胞、亚细胞或组织中的生物分布研究有哪些综述？ | list_only | 55.5 | Duration: 55.5s | 完成；原脚本的 Aspects / DirectCount 正则不匹配 CLI 输出，数字无效，已从脚本删除 |
| 10 | 转化药理学比较 (Translational Pharmacology / Head-to-Head) | BPA 与 BSH 在 BNCT 中的优缺点比较 | list_only | 166.3 | Duration: 166.3s | 完成；原脚本的 Aspects / DirectCount 正则不匹配 CLI 输出，数字无效，已从脚本删除 |

## 详细输出记录

### Test 1: 司美格鲁肽与替尔泊肽在减重与降糖疗效及安全性上的头对头比较 (answer)

**领域**: 代谢性疾病与临床试验 (GLP-1 / Clinical Trials)  
**耗时**: 103.2s  

```text
tion ( Rangraze et al., 2024 ).
    
    The observed patterns in adverse event reporting further support the need for personalized risk assessment in GLP-1RA selection, particularly considering the differential safety profiles across age groups and geographical regions. These results suggest that clinicians should carefully weigh these factors when selecting appropriate agents for individual patients.[0m
  [36m[100][0m [32mFT[0m Comparative efficacy of tirzepatide and glucagon-like peptide-1 receptor agonists on cardiovascular outcomes in patients with type 2 diabetes: a systematic review and network meta-analysis.(2026) [2mCardiovascular diabetology[0m [2m[ctx-82e7b7576b04][0m
    [2mrerank=0.292 rrf=0.0212 strategy=fts[0m
    [2mIn this review, the class-level NMA showed that tirzepatide was associated with significant reductions in MACE, all-cause mortality, CV mortality, non-fatal MI, and non-fatal stroke compared to placebo in patients with T2D and ASCVD or high CV risk. However, in the agent-level analysis, tirzepatide only demonstrated significant reductions in MACE when compared to placebo, while other endpoints showed favorable but non-significant trends.
    
    Given the limitations of the evidence and the constraints of a class-level NMA, a pooled comparison between tirzepatide and the GLP-1RA class was not possible. However in the class-level NMA, tirzepatide consistently demonstrated numerically lower point estimates than the GLP-1RA class across all outcomes when compared to placebo. In the agent-level analysis, tirzepatide demonstrated comparable efficacy to the majority of individual GLP-1RAs across outcomes. These findings suggest that tirzepatide confers cardiovascular benefits at least comparable to established GLP-1RAs. While class-level point estimates favor tirzepatide, these findings do not reflect formal statistical comparison and should be interpreted cautiously as hypothesis-generating; accordingly, additional head-to-head trials are required to define tirzepatide’s cardiovascular risk reduction benefit compared to other GLP-1RAs, particularly semaglutide, the most widely used GLP-1RA in contemporary practice.[0m
[31mError:[0m [QuickSearch/answering] Answer model returned no text: its output token budget (16384) was used up before any answer — reduce reasoning or increase Max tokens (finish_reason=length, model=deepseek-flash, max_tokens=16384, output_tokens=16384)

[2m── 100 evidence | 0 chars | 102.6s ──[0m


```

---

### Test 2: PROTAC 诱导靶蛋白降解的分子机制与三元复合物形成动力学 (answer)

**领域**: 靶向蛋白降解化学 (Medicinal Chemistry / PROTAC)  
**耗时**: 28.3s  

```text
er kanamycin A showed potent antibacterial activity (<1% viability). The fact that incubation with the cluster alone did not affect bacterial survival up to 1 mM demonstrates that the combination of both, antibiotic and carrier, is essential to prompt the biological response.
    
    The combined transport experiments and the successful functional delivery of different bioactive cargos demonstrate that boron clusters, and prominently B 12 Br 12 2− , are able to transport the intact agents through the cellular bilayer membrane, at physiologically relevant concentrations, and to induce the corresponding enhanced biological effects. Nevertheless, this route is still preliminary, especially for the delivery of (bio)macromolecules.[0m
## 回答范围判定

在提供的证据中，只有 1 条文献（E1），其主题是硼簇（B₁₂Br₁₂²⁻）作为广谱膜载体。该文献只在“新型货物类型”这一子节中把 PROTAC dBET1 作为递送货物之一使用；它既没有测量靶蛋白降解，也没有测量三元复合物形成动力学。因此，对于题目要求的两个核心组成部分——“PROTAC 诱导靶蛋白降解的分子机制”和“三元复合物形成动力学”——**所提供证据无法回答**。以下先给出教科书层面的机制框架（属于通用背景知识，不引用证据），再说明该证据能支持到哪一步，以及它为何不足。

## 1. 核心机制（背景知识，非来自所提供的证据）

PROTAC 是异双功能分子，一端结合靶蛋白，另一端招募 E3 泛素连接酶的底物受体；它使靶蛋白与 E3 在空间上彼此接近，形成靶蛋白–PROTAC–E3 三元复合物，从而催化靶蛋白多聚泛素化，并由 26S 蛋白酶体识别并降解。PROTAC 本身在此过程中不被消耗，可循环催化多轮降解。

## 2. 分步因果链

1. **穿膜与胞内可达性**：PROTAC 必须先进入细胞，才能接触胞质或核内的靶蛋白与 E3。这一步是 dBET1 已知的瓶颈（转述自 E1：dBET1 以“ undesirable low permeability”著称）。
2. **二元结合**：PROTAC 分别与靶蛋白、CRBN 等 E3 底物受体结合，形成两个二元中间体。
3. **三元复合物组装与协同性**：两个二元中间体经扩散碰撞形成三元复合物；其稳定性由蛋白–蛋白接触界面决定，常以协同性系数 α 描述正/负协同。
4. **泛素转移**：三元复合物内，E2~泛素与靶蛋白赖氨酸的空间邻近决定泛素链的生成与延伸。
5. **蛋白酶体降解**：多聚泛素化靶蛋白被 26S 蛋白酶体识别并降解，PROTAC 释放后再进入下一轮。

**所提供证据中唯一相关的实验环节**：E1 使用 NanoBRET 胞内 E3 连接酶检测法（Extended Data Fig. 8a, b）评估 dBET1 与 Cereblon 的结合，作为衡量其胞内递送的替代读数；加入硼簇载体 B₁₂Br₁₂²⁻ 后，dBET1 的半数抑制浓度下降 2–3 倍，即 IC₅₀ 降低 2–3 倍 [E1]。该实验的模型体系是细胞内的 NanoBRET 结合检测，**不是**降解实验，也未涉及三元复合物的组装动力学。

## 3. 证据强度与未解决步骤

所提供的证据只有一条，且为 Nature 2022 年的原创研究文章（质量高，但不是 PROTAC 机制研究）；其与问题的检索相关性极低（0.091）。它能支持的唯一结论是：在 NanoBRET Cereblon 结合检测中，硼簇载体使 dBET1 的 IC₅₀ 下降 2–3 倍，说明递送可改善其胞内 E3 可达性 [E1]。对于题目要求的机制链条，证据缺环如下：

- **无降解读数**：没有 DC₅₀、D_max、降解时间进程或靶蛋白（BRD4）丰度变化数据；
- **无三元复合物动力学**：没有 α 协同性测定、没有 kon/koff 或驻留时间、没有三元复合物寿命与降解效率的关联分析；
- **无机制依赖性验证**：没有泛素化检测、没有蛋白酶体抑制剂（如 MG132）或 CRBN 敲除/竞争性配体对照来确认降解通路；
- **无结构或计算层面的三元界面信息**。

因此，关于“PROTAC 如何催化泛素化并导致降解”“三元复合物的组装速率、协同性与降解效率之间的定量关系”等问题，**所提供的证据中不存在可引用的实验或定量结果**，上述机制链条的第 3–5 步在本题证据范围内完全没有实证支撑。要回答原问题，需要专门的三元复合物生物物理研究（如 FRET/SPR/ITC 测定 α 与动力学常数）以及细胞内的降解动力学与泛素化依赖性实验；这些在所提供的证据中均缺失。E1 只说明 PROTAC 的胞内递送效率可以成为限制其活性的独立变量，而这一点属于药代/递送层面，不能替代对降解机制与三元复合物动力学的直接研究。

[2m── 54 evidence | 1708 chars | 27.5s ──[0m


```

---

### Test 3: CRISPR-Cas9 体内递送系统的最新研究进展 (answer)

**领域**: 基因编辑与非病毒递送 (Biotechnology / CRISPR / LNP)  
**耗时**: 77.1s  

```text
linical trial on CRISPR-Cas9 technology was conducted in China when a cancer patient was first injected with CRISPR-Cas9-edited T cells in a phase 1 clinical trial at the West China Hospital in Sichuan. 48 , 49 This step reached a milestone as the world’s first CRISPR-Cas9 technology to enable clinical trial conduction. Being the first clinical trial on CRISPR-Cas9 technology, it evaluated the feasibility and safety of the technology-associated trial by successfully conducting non-small cell lung cancer (NSCLC). 49[0m
**核心结论：** CRISPR-Cas9 体内递送已从概念验证进入早期临床，但成熟度仍低于 ex vivo：获批的 Casgevy 属体外编辑[E21]；进入临床的体内策略主要是 AAV 局部/系统给药和 LNP 肝靶向，登记试验以 I/II 期为主[E46]，所给 2024 年证据尚无体内 III 期[E53]。可重复给药 LNP、工程化 EV/外泌体及刺激响应纳米载体是当前最活跃的临床前前沿。

### 临床落地：AAV 与 LNP 两条主线

AAV 转导效率高、血清型可提供组织嗜性，是体内临床最常用载体[E4][E23]。治疗 CEP290 相关 LCA10 的 AAV5 EDIT-101 已进入 I/II 期，抗 HIV 的 AAV9 EBT-101 处于 I 期[E46]。其限制包括约 4.7 kb 装载上限、免疫原性、高剂量肝毒性和整合风险[E25][E31]；2024 年肝脏研究显示 AAV 可整合至 CRISPR 造成的 DNA 双链断裂处[E58]。LNP 则凭瞬时表达和可重复给药成为系统递送主线：NTLA-2002（遗传性血管性水肿）与 REGV131（血友病 B）均为 LNP 体内递送 I/II 期试验[E46]，首个体内 CRISPR 临床试验亦用 LNP 治疗 ATTR[E43]。临床前，LNP 重复肌注 Cas9 mRNA/sgRNA 可在小鼠 DMD 模型稳定跳过外显子并恢复抗肌萎缩蛋白，肢体灌注可覆盖多肌群[E38]；综述汇总的 LNP-INT01 单次静脉给药使小鼠/大鼠血清 TTR 分别降低 >97%/>90%，编辑持续至少 12 个月[E14]。

### 非病毒前沿：货物拓展、EV 与刺激响应载体

非病毒递送正从 pDNA 转向 mRNA 和 RNP：mRNA 在系统性体内递送中临床进展最快；RNP 瞬时性好、脱靶窗口小，但系统性体内应用尚未进入临床[E30]。LNP 已从 mRNA 扩展到 RNP：可电离 LNP 在肿瘤组织实现显著编辑[E15]，LNP-RNP 首次在小鼠角膜实现广泛编辑[E16]，靶向 hHAO1 的 LNP 在 PH1 小鼠降低尿草酸[E56]。EV/外泌体提供天然组织嗜性：肝星状细胞来源 exosomeRNP 在急性肝损伤、肝纤维化和 HCC 小鼠中实现肝靶向编辑[E42]；肿瘤来源外泌体在卵巢癌异种瘤富集并抑制 PARP-1[E26]，工程化外泌体靶向胰腺癌 KrasG12D 并抑制肿瘤生长[E37]。无机/聚合物载体（脂质包覆介孔二氧化硅、金纳米粒、聚阳离子/脂质纳米粒）在小鼠肝脏等展示可行性[E55][E6][E7]。刺激响应平台利用内源微环境或光、超声、磁触发实现时空可控编辑，但仍属临床前[E20][E48]。微注射、电穿孔效率高，却受限于体内可及性[E7][E36]。

### 平台比较

| 平台 | 货物/策略 | 关键证据与成熟度 | 主要瓶颈 |
|---|---|---|---|
| AAV | DNA；AAV5/AAV9 | LCA10、HIV 早期试验[E46]；高转导[E4] | 4.7 kb、免疫原性、DSB 处整合[E31][E25][E58] |
| LNP | mRNA/RNP；肝、肌、局部 | HAE/血友病 B I/II[E46]；DMD 小鼠重复给药[E38]；TTR 编辑 >97%[E14] | 肝外靶向、长期安全性、装载/规模化证据不足[E2][E3] |
| EV/外泌体 | RNP/质粒；肝、肿瘤 | 肝靶向 exosomeRNP 小鼠[E42]；卵巢癌/胰腺癌模型[E26][E37] | 所给证据未见临床数据；装载、靶向、放大 |
| 无机/聚合物 | RNP/质粒；二氧化硅、金、聚合物 | 小鼠肝脏 RNP 递送[E55]；多类临床前载体[E6][E7] | 毒性、载量、靶向与批间一致性 |

### 瓶颈与证据边界

核心瓶颈已从“能否编辑”转为“能否在正确组织、足够比例细胞中安全编辑并可重复给药”。递送需依次克服血液稳定性、靶组织富集/内吞和內体逃逸[E24]；肝外实体器官靶向、脱靶、免疫原性及 AAV 整合风险仍待解决[E25][E59][E58]。非病毒研究普遍缺少装载效率、长期疗效和平台间直接比较，仅少数报告长期获益[E3]。所给临床证据多为登记信息或早期设计，未提供编辑比例、临床应答和随访结果，无法判断人体最优平台；高效数据主要来自小鼠肝脏、肿瘤、肌肉和角膜模型[E15][E16][E38][E42][E56]，向非人灵长类和患者转化仍需验证。

[2m── 122 evidence | 1924 chars | 76.0s ──[0m


```

---

### Test 4: 实体瘤中增强渗透与滞留（EPR）效应的争议与临床转化困境 (answer)

**领域**: 肿瘤纳米医学转化争议 (Nanomedicine / Immuno-Oncology)  
**耗时**: 79.6s  

```text
interstitial tissues [12]. Due to its smaller size compared to liposomes, DOX can penetrate to a depth of ca 78 μm from the nearest vessels. In this work, penetration of cell-mediated therapeutics farther than 100 or even 150 μm, far beyond the mean distance of ca 70–100 μm characterized for hypoxic regions from the nearest blood vessel in human tumors, can be achieved (Fig. 7 ). Blood vessels in the tissue section of radiation pretreated Tramp-C1 tumor were stained with the CD31 marker, as shown in green in Fig. 7, while DAPI was used for nucleus identification. By contrast, for DOX delivered by NPs, its fluorescence signal was found only 10–20 μm from blood vessels, consistent with those reported elsewhere [12,13].[0m
**核心分歧**

争议焦点不是肿瘤能否蓄积纳米粒，而是 EPR 能否作为可推广的递送原则。传统观点认为肿瘤血管高通透、淋巴回流受损，使大分子/纳米粒被动外渗并长期滞留 [E19]；挑战者认为人实体瘤 EPR 常弱且高度异质，纳米粒主要经主动内皮转运/免疫细胞转运进入，滞留也非单纯淋巴缺陷 [E1][E14][E12]。

**竞争证据与方案**

支持 EPR 可测量的证据主要来自动物模型和特定高通透肿瘤。综述回顾的兔肝肿瘤实验显示 SMANCS–lipiodol 瘤内浓度显著高于正常肝，7 天仍有 preferential retention [E2]。Nano Letters 2017 原始研究用 55–320 nm PRINT 颗粒，在四种皮下模型（SKOV3、344SQ、A549、A431）及三种原位/转移模型中发现尺寸依赖的瘤内蓄积：小颗粒分布较广，大颗粒多贴近血管；原位肺癌蓄积高于皮下，卵巢癌则相近 [E20]。Nature Nanotechnology 2011 比较 30–100 nm 胶束，所有尺寸均进入高通透肿瘤，但仅 30 nm 能穿透低通透胰腺癌并产生抗肿瘤效果，TGF-β 抑制剂可改善大胶束穿透 [E39]。这些结果支持“EPR 存在但受粒径、血管通透性和模型限制”，而非稳定普适。

反对/限制证据来自机制实验和人体数据。Nature Materials 2023 原始研究显示纳米粒经瘤内/瘤周淋巴管排出并重回血液，排出途径取决于粒径，直接挑战“淋巴回流缺陷导致滞留”，并提出主动转运与滞留（ATR）原则 [E37]。高级别胶质瘤模型中金属纳米粒瘤内量低、局限于大血管附近、瘤中心缺失，归因于高间质液压力、血供异质性和无法扩散至无血管区 [E5]。小鼠肿瘤中 Doxil 穿透仅 8–16 μm，纳米粒递送的 DOX 信号约 10–20 μm，远低于单核细胞介导的 >100–150 μm [E51]。人体定量证据更不利：2026 年综述汇总 23 项研究、412 例患者，瘤/血比中位数仅 1.8（IQR 1.1–3.2），同一批文献的小鼠模型为 8.5（5.1–14.2）；仅 34% 人肿瘤达 EPR-high（>3.0），肝细胞癌/肾细胞癌较高（3.4/2.9），胰腺癌/前列腺癌最低（0.9/1.1）[E12]。该汇总为选择性示例，不能当作人群估计，但方向与 meta 分析一致：小鼠中位递送效率约 0.6–0.7%，十年无明显改善 [E6][E30]。

临床转化困境是“蓄积—疗效”脱节。全球仅 15 个抗癌纳米药物获批，86% 的 III 期失败源于疗效不足，尚无靶向纳米粒获批 [E2]；Doxil 在转移性乳腺癌中与传统多柔比星疗效相似，主要价值是降低心脏毒性 [E18]；即使瘤内蓄积较高，也可能因细胞内靶点暴露不足而无更好疗效 [E22]。人类肿瘤的高间质压、异质灌注、基质屏障和无血管区使颗粒多聚集于瘤周/血管周围 [E18][E29]，EPR 患者间差异还可影响无进展生存，提示需影像预筛选 [E29][E15]。

**方法学综合**

分歧主要源于模型、终点和机制层级不同：小鼠皮下移植瘤常高表达 VEGF、血管高通透，人肿瘤间质压高、灌注不均且经治疗选择，故瘤/血比可差数倍 [E12][E29]；支持 EPR 的研究多以总瘤内蓄积/成像信号为终点，反对或限制研究多测穿透距离、空间分布、淋巴排出或临床生存，二者不等价 [E20][E37][E51][E18]。此外，“滞留”被简化为淋巴缺陷，但实验显示淋巴管仍可引流，TAM/内皮细胞可主动转运颗粒 [E14][E37]；而 EPR 在部分高通透肿瘤和特定粒径下仍可测量 [E20][E39]。更稳健的结论是：EPR 是存在但高度可变的表型，不是普遍递送定律。尚待回答的是：哪些人源肿瘤可稳定识别为 EPR-high；主动转运与内皮间隙各占多少；以及以穿透距离、空间 AUC 和细胞内暴露为终点的前瞻性试验能否改善结局 [E18][E22]。可及摘录多未报告原始研究样本量，也限制了对效应量的精确比较。

[2m── 104 evidence | 1718 chars | 78.9s ──[0m


```

---

### Test 5: 橡胶手错觉（Rubber Hand Illusion）的多感觉整合与身体所有权脑神经机制 (answer)

**领域**: 认知神经科学 (Cognitive Neuroscience / Body Ownership)  
**耗时**: 37.7s  

```text
ing body part by an incorporated object has important implications for plasticity of body representations. It confirms the intuition that the external object becomes a substitute for, and a part of, the functional self. But it also suggests that plasticity is constrained by a principle of body constancy: the novel rubber hand is incorporated by functionally suppressing the existing hand, rather than by adding an additional ‘supernumerary’ hand ( McGonigle et al., 2002 ). Furthermore, the participant’s own hand is felt to disappear. This suggests that the rubber hand actively displaces the actual hand, rather than merely being mistaken for it.[0m
## 一、核心机制

橡胶手错觉（RHI）的本质是：视觉、触觉与本体感觉在时空上高度一致而被绑定，大脑把假手受到的刷触与真手感到的刷触归因为同一来源，于是将假手纳入身体表征，并据此重新校准真手的位置。这一过程既包含自下而上的多感觉整合，也受自上而下的身体模型约束 [E1][E11][E14]。

## 二、逐步因果链

**1. 制造多感觉冲突（实验模型：Botvinick & Cohen 经典范式）**
被试真手被遮挡、逼真假手置于解剖学合理位置并处于视野内。此时视觉信息指向假手，触觉与本体感觉信息来自被遮挡的真手，三者在初始阶段彼此分离 [E11][E18]。

**2. 时空一致性检验决定是否绑定**
同步刷触是必要条件：异步超过约 200–300 ms 错觉消失；假手距离超过 30–40 cm、姿势不合理、或换成木块等非身体物体，错觉显著减弱或消失 [E11][E67][E51]。这说明整合服从多感觉整合的时间与空间原则，而非单纯的视觉主导。

**3. 视觉捕获触觉与"触觉转嫁"**
同步条件下，看到的刷触"捕获"了实际触觉，被试报告触感出现在假手所在位置，即触觉被转嫁到视觉事件的位置 [E4][E11]。

**4. 因果归因（计算层）：贝叶斯因果推断与预测编码**
大脑依据时空一致性和先验身体模型，判断视觉与躯体信号是否共享同一原因（"这是我的身体"）；判定为共同来源时，降低上升性本体感觉信号的精度权重，接受"假手是我的手"这一更具解释力的假设 [E1][E4][E12][E59]。这解释了为何被试在认知层面明知假手非己所有，却仍产生知觉层面的所有权 [E12]。

**5. 神经元实现：多模态汇聚与感受野重映射**
视觉、触觉、本体感觉信号汇聚于顶内沟／后顶叶与腹侧前运动皮层（PMv）的多模态神经元。猴子电生理显示，在 RHI 类操作下 PMv 与后顶叶神经元的视觉感受野会重映射到假手 [E12][E29][E33]。人类 fMRI 在同步与异步条件的对比中观察到 PMv、顶内沟、后顶叶及小脑活动增强，且 PMv 与小脑的激活程度同错觉主观强度呈线性相关 [E13][E16][E3]。

**6. 位置重校准产生本体感觉漂移**
顶叶—前运动环路更新手中心空间编码，小脑参与其中，导致真手被感知位置向假手偏移 [E13][E72][E29]。经颅磁刺激提供了因果性证据：1 Hz rTMS 作用于顶下小叶（IPL）减弱漂移，作用于 extrastriate body area（EBA）则增强；M1 的"虚拟损伤"提高错觉易感性 [E5]。

**7. 主观所有权体验与情绪标记**
PMv 活动被认为反映所有权体验本身，而顶内沟更多承担视触整合 [E35]；后岛叶／前岛叶整合外感受与内感受信号，支撑所有权的具身—情感成分 [E14][E35][E38]。行为层面，对假手的威胁可诱发类似真手受威胁的自主神经反应 [E26]。

**8. 时间动态**
EEG/ERP 研究显示错觉伴随约 330 ms 前中央区诱发电位衰减及额区 alpha／beta 功率下降，且这些效应不能归因于注意、刺激位置或时长，提示整合发生在晚期高级加工而非早期感觉编码 [E34][E33][E3]。新近的因果性证据进一步表明，后顶叶 alpha 峰频通过调节视触时间整合窗口塑造身体所有权，并可被 tACS 调控 [E87]。

## 三、证据强度与未解决环节

该机制获得多方法汇聚支持：fMRI 定位、meta 分析一致指向 PMv 与顶内沟为核心节点 [E35][E37][E71]，TMS 与电生理提供部分因果与时间证据 [E5][E33][E87]，猴子单细胞记录提供细胞层面解释 [E12][E33]。但仍是分层不完整的图景。第一，主观所有权与本体感觉漂移在多研究中解离，提示二者可能由不同机制支撑（PMv 对应所有权、独立的 reaching 环路对应位置重校准）[E1][E49][E33]，因此"所有权"的神经标记不能简单等同于错觉强度指标。第二，皮层下结构（小脑、壳核、丘脑）与岛叶的贡献主要来自相关性与临床观察，因果角色尚待验证 [E73][E35]。第三，上述证据几乎全部来自健康成人，动物单细胞结果来自猴子模型，跨物种推断需谨慎。

[2m── 200 evidence | 1794 chars | 37.0s ──[0m


```

---

### Test 6: 性取向与性别认同的神经生物学与遗传学研究进展 (list_only)

**领域**: 神经发育生物学与遗传学 (Neurogenetics / Endocrinology)  
**耗时**: 64.1s  

```text
别认同的脑影像标志；并指出性别烦躁群体中同性恋/双性恋比例约50%，可能混淆脑差异，且Blanchard提出不同病因/发育轨迹，但无实际影像或遗传结果。
  [2m[ctx-2ce2c4e04aa3][0m 遗传度与分子遗传关联 · 激素与发育机制及因果解释争议: 该段报告性别烦躁的加性遗传成分约62%、同胞风险及母婴个案，并汇总380名跨性别女性/344名对照男性的ERα、SRD5A2、STS等位点关联和AR CAG重复荟萃分析（795例/1355对照），支持多基因与雄激素信号受损参与性别烦躁；对脑的影响仅提出“女性化/去男性化”推测。
  [2m[ctx-085f069b9872][0m 脑结构与功能差异证据 · 激素与发育机制及因果解释争议: 该段提出妊娠后半段宫内睾酮高峰使胎儿男性脑男性化，脑性别分化晚于生殖器且可独立发生，从而可解释性别烦躁；并称综述描述下丘脑与性别烦躁/性取向相关的结构与功能差异，支持神经生物学起源并否定出生后社会环境的关键作用。
  [2m[ctx-dcb48a998bca][0m 遗传度与分子遗传关联: 在696名SPARK成人中测试16个行为相关多基因评分与两个性别多样性维度，认知表现PGS与二元和非二元性别多样性呈最强正相关，并在n=5165分类性别认同样本中显示TGNB组高于顺性别组；NHSB PGS也与二元性别多样性正相关，提供分子遗传关联证据。
  [2m[ctx-3eb2f88bfb69][0m 该段是参考文献列表，标题虽提及先天性肾上腺增生患者的性取向、雄激素与心理性发展等，但没有报告任何研究结果、样本、剂量或机制，对性取向/性别认同的神经生物学与遗传学问题仅属偶然提及。
  [2m[ctx-f9816b7d7706][0m 激素与发育机制及因果解释争议: 文章在CAIS（XY女性）与46,XX不孕/低生育女性的比较背景下讨论性别认同发展，强调必须同时考虑生物与心理社会因素，并明确本研究无助于权衡二者；未报告激素、遗传或脑结构/功能差异数据，只提供因果解释的概念性背景。
  [2m[ctx-302805134133][0m 遗传度与分子遗传关联 · 激素与发育机制及因果解释争议: 综述称性别认同的生物学基础尚无定论，激素或基因可能在部分案例中起作用；但本研究未采集生物指标，兄弟姐妹组性别多样性虽数值更高却无显著差异，且共享社会环境使遗传归因困难，作者也质疑父母鼓励的解释。
  [2m[ctx-a12b9abbf8cc][0m 遗传度与分子遗传关联 · 激素与发育机制及因果解释争议: 该综述综合动物研究、雄激素生物指标和性发育障碍临床资料，指出产前睾酮暴露使性别认同与性取向男性化、其缺失则女性化，但该理论存在尚未解释的重要例外；家族/双生子研究提示基因起作用，却未确定候选基因。
  [2m[ctx-d9006653e0c9][0m 该段只讨论性取向与童年性别不顺从及成人性别角色行为的关联，并提到观察者可见差异约在3或4岁出现；未提供脑结构/功能、遗传度/分子遗传或激素发育机制的证据。
  [2m[ctx-34dc8597ac42][0m 脑结构与功能差异证据 · 遗传度与分子遗传关联 · 激素与发育机制及因果解释争议: 该系统综述汇总人类尸检与神经影像证据，指出跨性别者与顺性别者、同性恋与异性恋者存在脑差异；激素研究提示产前激素参与，遗传研究提示可能遗传成分，但强调无证据表明任一特定因素决定，生物与社会因素共同参与。
  [2m[ctx-9b4aac467c7c][0m 遗传度与分子遗传关联 · 激素与发育机制及因果解释争议: 该综述整合性取向的激素与遗传证据，指出产前性腺激素或内分泌干扰物可对子代神经系统与性行为/性取向造成不可逆改变；并引用493,001人GWAS发现5个常染色体位点与同性性行为显著相关，提示性取向高度多基因。
  [2m[ctx-03810b550afe][0m 脑结构与功能差异证据 · 遗传度与分子遗传关联: 在18,645名UK Biobank参与者中，基于MRI的多变量模式显示非异性恋者（尤其女性）脑模式向异性偏移，区域特异性差异见于男女；SSB多基因评分与外侧枕叶/颞枕皮质体积相关，提示遗传因素可能贡献脑结构变异。
  [2m[ctx-b6c9589c582a][0m 脑结构与功能差异证据: 该段报告同性恋者脑性别二态性比较：男同性恋者(HoM)的差异比女同性恋者(HoW)更明显，作者将其与默认网络/EBA等结构功能及遗传影响假设联系但强调需谨慎，直接提供脑结构与功能差异证据。
  [2m[ctx-1edf09ea37bd][0m 激素与发育机制及因果解释争议: 该段讨论性取向与性别认同由生物因素（基因、激素、基因表达）与环境因素交互影响，并指出纵向研究显示二者存在流动性、人类性行为使动物模型研究困难；提供因果解释争议的背景，但无具体脑影像或遗传度数据。
  [2m[ctx-87890b49784f][0m 遗传度与分子遗传关联: 该段汇总性取向相关遗传度：一项研究估计女性50%–60%、男性约30%，并列出童年性别典型性/成人性别认同的双生子遗传度估计（如男孩34%–37%、女孩57%–80%等），直接支持遗传成分；未给出具体分子遗传位点。
  [2m[ctx-5a569316f834][0m 该段正文仅为参考文献列表，虽标题提及男性性取向的全基因组显著连锁，却没有给出样本、位点或统计结果，无法作为具体遗传学证据。
[33mNote:[0m Could not explain 2 of 44 passages: The model omitted an explanation or its supporting span was not found in the passage

[2m── 44 evidence | 0 chars | 63.4s ──[0m


```

---

### Test 7: 家庭社会经济地位对子代教育获得与代际流动的因果机制综述 (list_only)

**领域**: 社会科学与教育流动性 (Social Mobility / Economics)  
**耗时**: 103.2s  

```text
7432][0m 该段给出父代教育年限对子代教育获得（五级有序变量）的 ordered logit 基准模型与变量设定，属于代际教育传递的关联性方法背景；未讨论因果识别/内生性、中介机制或异质性政策含义，因而不直接回答因果机制综述。
  [2m[ctx-b230daf5c3af][0m 中介机制与作用路径: 该段将教育视为地位传递和阶级再生产的最重要因素，并指出研究关注教育机会不平等、教育回报等变化，为教育中介作用提供文献综述性背景；但未给出家庭SES影响子代教育获得或代际流动的具体因果估计与识别策略。
  [2m[ctx-8500e0d19651][0m 中介机制与作用路径: 该段在控制父母经济资本后，家庭藏书、文化活动与协同培养等文化资本仍显著提高转型队列子代获得更高教育的机会，父母教育也仍是显著预测因素；这提供父母文化/经济资本作用于子代教育获得的观察性关联证据，但未展示因果识别或内生性处理。
  [2m[ctx-b0085b311f81][0m 该段仅为参考文献列表，虽出现教育平等、代际流动等标题，但没有报告家庭SES、因果机制或估计结果，不能为综述提供实质证据。
  [2m[ctx-e6df4edca8e2][0m 中介机制与作用路径 · 异质性效应与政策干预含义: 该段综述多国证据，称美国原生家庭收入与子代大学获得之间存在增强的关联，并讨论英国、台湾及大中华区教育获得与向上流动关系的差异；提供跨社会异质性与教育—流动关系背景，但属叙述性综述且无因果识别或具体中介估计。
  [2m[ctx-8317e2e9618e][0m 中介机制与作用路径 · 异质性效应与政策干预含义: 该段发现控制儿童与家庭特征后，父母教育（而非家庭收入需求比）通过母亲敏感性、认知刺激及儿童工作记忆与一年级学业成绩相关，并提出缩小成绩差距的政策干预含义；机制具体但结局是早期学业成绩，非最终教育获得或代际流动，且未做因果识别。
  [2m[ctx-a342f615ab89][0m 因果识别策略与内生性处理: 该文对墨西哥教育转换模型实施Buis(2011)敏感性分析，将未观测异质性的标准差从0设到1.5重估模型；结果显示家庭背景变量的系数方向与显著性在各情形下保持稳定，为评估未观测异质性偏误提供了直接方法证据。
  [2m[ctx-7df58023c83f][0m 因果识别策略与内生性处理 · 异质性效应与政策干预含义: 基于CGSS 2008—2017七期数据，该研究按1999年高校扩招前后划分已完成正规教育的17—60岁样本，并以成长地而非现居地及户口转换信息识别城乡样本，以避免乡城迁移造成的内生偏误；摘录给出异质性比较的识别设计和样本界定，但未报告扩招对代际流动的估计结果。
  [2m[ctx-ea09a5c68f40][0m 中介机制与作用路径 · 因果识别策略与内生性处理: 横截面关联分析中，加入父母教育虚拟变量后城乡系数大幅下降，再加入家庭经济条件后继续下降且最高经济组显著为正；同时控制父母教育、家庭经济与自主学习能力后城乡系数不显著，作者据此将父母教育和家庭经济资源解释为关联性传导渠道，并明确不能据此作因果机制推断。
  [2m[ctx-63d81e5ccaee][0m 中介机制与作用路径: 潜在类别分析发现“学术卓越惯习”与传统父母SES无显著关联，却与高雅文化资本、移民及家庭类型/父母就业等结构社会资本相关，提示家庭背景经文化与社会资本影响学业倾向的复杂路径；但结果变量是学术惯习而非教育获得或代际流动，且未提供因果识别。
  [2m[ctx-a57903c7e996][0m 因果识别策略与内生性处理 · 中介机制与作用路径 · 异质性效应与政策干预含义: 利用两个瑞士离校队列，以父母OEP为自变量、子女约21岁时OEP为因变量，加入初中分轨作为中介，并用结构方程因果中介模型分解直接与间接效应；同时控制性别、移民身份和语言区并检验队列差异，直接给出中介路径和队列异质性证据。
  [2m[ctx-7f8995d83e3e][0m 因果识别策略与内生性处理: 说明可用IV估计，以 y_it 作为 y_{1it-1} 的工具变量来估计代际持续性参数，并据此构造LW估计量；这是代际流动测度中的识别/内生性处理技术，但不涉及家庭SES影响教育获得的中介路径或政策异质性。
  [2m[ctx-072e735a8ebe][0m 因果识别策略与内生性处理 · 异质性效应与政策干预含义: 指出家庭背景对子代工资/成就的因果结论因遗漏变量偏误和操作化差异而不一致，并报告中国“干部父母”工资溢价约15%、父母社会阶层仅对女性MBA起薪显著等异质性；其证据集中在工资和专业选择，而非教育获得与代际流动的因果机制。
  [2m[ctx-bded0295cd73][0m 因果识别策略与内生性处理 · 中介机制与作用路径 · 异质性效应与政策干预含义: 基于CHNS 1989—2015，用多项logit估计政府支出对向上/向下代际收入流动的边际效应并比较城乡，且把教育列为主要影响机制；这直接对应政策干预、城乡异质性和教育中介路径的实证证据。
  [2m[ctx-9e8a01ded8ff][0m 中介机制与作用路径 · 异质性效应与政策干预含义: 从市场转型视角提出政治权力可转化为可继承财富、上层拥有更多资源和更强激励把优势传给子女，并讨论教育选拔改革与城乡差距；属于历史/理论机制论述和二手证据，未提供因果识别或具体效应估计。
[33mNote:[0m Could not explain 1 of 79 passages: The model omitted an explanation or its supporting span was not found in the passage

[2m── 79 evidence | 0 chars | 102.5s ──[0m


```

---

### Test 8: BNCT 中 BPA 的常用输注剂量是多少？ (list_only)

**领域**: 放射治疗物理与药代剂量 (Radiation Oncology / Dosimetry)  
**耗时**: 85.5s  

```text
反复出现（如 250–330 mg/kg 2 h、250–350 mg/kg 1–1.5 h、290–400 mg/kg 2 h），另有 900 mg/kg 6 h 方案；直接提供临床常用输注剂量信息。
  [2m[ctx-4c0a37e8d804][0m 常用输注剂量: 该研究用 700、1000、1600 mg/kg 的 BPA 腹腔注射评估硼在血液、脊髓和脑中的分布；剂量和给药途径均不同于 BNCT 常用静脉输注，未提供常用输注剂量。
  [2m[ctx-fd690eff5007][0m 常用输注剂量: 在胶质母细胞瘤患者中，BPA-F 以 2 小时输注用于 BNCT，研究覆盖 98–290 mg/kg，其中 250 mg/kg 组 32 例（3 例开颅 + 29 例 BNCT）；直接给出人体临床实际使用的输注剂量与时长。
  [2m[ctx-7c6bf88109e3][0m 体外实验将BPA按25 ppm暴露24 h，属于细胞模型中的浓度，不是BNCT临床输注剂量；不能回答常用输注剂量。
  [2m[ctx-5739bb875460][0m 小鼠HGG13原位模型中仅在BPA给药前24 h口服ALA，未报告BPA的剂量或输注量；只说明联合方案，不能回答常用输注剂量。
  [2m[ctx-0aaabed221c5][0m C6大鼠胶质瘤模型中¹⁹F-BPA在输注后2.5 h摄取达峰，提供的是动物药代动力学时间点，未给出BPA输注剂量；不能回答常用输注剂量。
  [2m[ctx-99b07fa44a13][0m 该段报告BSH 100 mg/kg静脉给药及血液硼浓度和辐射剂量，讨论的是BSH而非BPA，未提供BPA输注剂量；与问题仅有BNCT药物给药的间接重叠。
  [2m[ctx-e752f4839a82][0m 该段介绍非BPA的ASCT2靶向载体GluB-2及其动物抑瘤结果，仅提及已批准的BPA，未报告BPA输注剂量；不能回答常用输注剂量。
  [2m[ctx-10f21371ee94][0m 在 F98 大鼠胶质瘤模型中，BPA 组仅按肿瘤硼浓度峰值选择 2.5 h 和 8 h 进行中子照射，未报告 BPA 输注剂量；属临床前模型，不能回答临床常用输注剂量。
  [2m[ctx-e9ba320b5e28][0m 该文明确临床实践中 BPA 被广泛用于 BNCT，并讨论基于血硼浓度和 T/B 比值的剂量计算，但未给出 BPA 的具体输注剂量或方案。
  [2m[ctx-5d0caa9daf31][0m 在大鼠黑色素瘤脑肿瘤模型中，经脑脊液途径可在“低剂量”BPA 下提高脑肿瘤蓄积，但未给出具体剂量，且给药途径为 CSF，非临床常用静脉输注。
  [2m[ctx-7493271fbbe9][0m 基于小鼠异种移植和异速缩放药代模型模拟人患者输注，BPA 治疗期间平均肿瘤硼浓度为 57.2 ppm；文中未报告模拟或临床实际使用的 BPA 输注剂量与方案。
  [2m[ctx-500dbde96ff4][0m 常用输注剂量: 该动物生物分布表列出 BPA 单次 500 mg/kg、双次 500 mg/kg×2 和单次 1000 mg/kg 的方案及 3/12 h 组织硼浓度；这是动物实验注射剂量，未给出临床常用输注剂量。
  [2m[ctx-4b36644585e5][0m 仅说明 BPA 是 BNCT 中最常用的药物及其经 SLC7A5 转运，没有给出任何 BPA 输注剂量或方案，不能回答常用输注剂量。
  [2m[ctx-74354edf1537][0m 该小鼠 SCC-VII 研究按相同方案持续输注 L-BPA 或 ^19F-L-FBPA 的“治疗剂量”，但未报告具体 mg/kg，且为动物实验，不能提供临床常用输注剂量。
  [2m[ctx-e8551afd2d9c][0m 常用输注剂量: 该芬兰胶质瘤临床 BNCT 表列出 22 例患者实际输注 BPA-F 的剂量为 290、350、400 或 450 mg/kg；例如患者1接受 290 mg/kg，直接提供了临床实际输注剂量。
  [2m[ctx-4762f2463781][0m 讨论 BPA 的溶解度、肿瘤硼浓度需 >25 ppm 及 T/B 或 T/N 比需 >2.5 等条件，未给出 BPA 的输注剂量。
  [2m[ctx-04e16e06a2fd][0m 仅在大鼠 C6 胶质瘤模型中提到所输注 19F-BPA-fr 剂量无毒性，但未报告具体剂量，也未涉及临床 BPA 常用输注剂量。
  [2m[ctx-f1db48f67145][0m 该段在SiHa细胞中把BPA以13、26、39 ppm孵育6小时，并在后续BNCT实验中使用26 ppm；这些是体外孵育浓度，不是患者BNCT的输注剂量。
  [2m[ctx-22e2454f6c71][0m 在F98胶质瘤大鼠中，BPA经静脉(i.v.)给药，2小时后脑和肿瘤硼浓度分别为4.7±0.9和19.9±1.0 µgB/g；该表未列出BPA输注剂量(mg/kg)，且为动物模型。
  [2m[ctx-1d2645aa94c1][0m 该段只概述BPA是BNCT最常用硼药，并称基于临床试验其已在日本获保险覆盖用于局部晚期或复发头颈癌；未给出BPA输注剂量或具体给药方案。
  [2m[ctx-2bb00f482d02][0m 在仓鼠颊囊口腔癌模型中，BPA介导的BNCT与GB-10序贯方案间隔24或48小时，比较的是疗效和黏膜炎；未报道BPA输注剂量。
  [2m[ctx-4ec81a7b326c][0m 该段仅说明BPA在仓鼠颊囊SCC的BNCT中可递送治疗性硼并有效治疗肿瘤，未给出BPA输注剂量或方案，且为动物模型。

[2m── 100 evidence | 0 chars | 84.7s ──[0m


```

---

### Test 9: BNCT 中粒子在细胞、亚细胞或组织中的生物分布研究有哪些综述？ (list_only)

**领域**: 细胞生物学与微分布测量 (Cell Biology / Microdistribution)  
**耗时**: 55.5s  

```text
 | NA | [87] |[0m
  [2m[ctx-974278701f55][0m 该表比较 BNCT 与常规放疗后的免疫分子和细胞反应（如 HMGB1、GM-CSF、CD8+ T 细胞浸润）及照射剂量，属于 BNCT 免疫效应证据；它没有综述粒子在细胞、亚细胞或组织中的生物分布，也未涉及定量浓度比、微分布成像或异质性剂量学影响。
  [2m[ctx-f8c50802a5d8][0m 该表汇总 BNCT 临床试验中的肿瘤类型、BPA/BSH 给药方案和生存结局，与硼携带剂给药及疗效相关；但未综述粒子在细胞、亚细胞或组织中的分布研究，也未提供定量分布、成像检测方法或分布异质性的剂量学分析。
  [2m[ctx-dde32a8cd3a5][0m 仅概述BNCT原理、选择性硼聚集与反应半径并列出临床试验；未综述粒子在细胞、亚细胞或组织中的生物分布，也没有浓度比、微分布成像或异质性剂量学分析。
  [2m[ctx-a38bd4054225][0m 提到细胞水平靶向及AB-BNCT设备趋势，但未涉及硼或粒子在细胞、亚细胞或组织中的分布研究综述，也无定量分布、微分布成像或剂量学异质性内容。
  [2m[ctx-011ce17a7380][0m 分布异质性的剂量学影响: 讨论肿瘤组织内^10B原子分布不均造成剂量不足，并指出增加XRT可补偿该低剂量；这提供分布异质性剂量学影响的背景，但未综述细胞/亚细胞粒子分布成像、浓度比或相关检测方法。
  [2m[ctx-94289e1604a7][0m 定量分布特征与浓度比: 仅提及新型硼递送剂和给药方式有潜力提高硼蓄积及T/N比，属于浓度比相关背景；未综述细胞、亚细胞或组织分布研究，也未给出具体定量数据、成像方法或异质性剂量学分析。
  [2m[ctx-31b2eeaba879][0m 展示BNCT临床病例的CT/MRI/PET及肺剂量分布图，属于宏观疗效和剂量分布影像，并非^10B或粒子生物分布综述，未提供细胞亚细胞微分布或浓度比数据。
  [2m[ctx-ef4a2575e828][0m 定量分布特征与浓度比 · 微分布成像与检测方法 · 分布异质性的剂量学影响: 该综述性章节明确指出BNCT疗效依赖10B在肿瘤细胞内的浓度与定位（最好近核），并强调组织/血液定量及显微、亚细胞分布评估对治疗计划和剂量学的重要性；同时指出以血样固定比例估算肿瘤硼含量会漏掉肿瘤内/间异质性，18F-FBPA PET可见血样未反映的异质分布。
  [2m[ctx-4f77f994a61b][0m 定量分布特征与浓度比: 该段综述早期BNCT无机硼载体的组织分布结果：快速系统清除、肿瘤/正常组织浓度比差、选择性摄取低，导致生物分布不利并停止美国临床试验；提供了组织层面浓度比的历史证据，但未涉及亚细胞成像或异质性剂量学。
  [2m[ctx-85302bf1ae49][0m 定量分布特征与浓度比 · 微分布成像与检测方法 · 分布异质性的剂量学影响: 该段系统介绍中子放射自显影（CR-39/PADC、UV-C印记、QNCR及HRQAR）用于亚细胞硼分布成像和定量：可在BPA处理的胶质母细胞瘤细胞中区分核/胞质分布，并以校准径迹探测器测量液体和组织硼浓度；还强调空间分辨数据能克服整体摄取平均值的局限，支持异质组织区分和剂量学评估。
  [2m[ctx-8c84740c911c][0m 定量分布特征与浓度比: 该纳米载体综述段落汇总脂质体在体内的生物分布实验，报告8–24 h肿瘤硼浓度>30 μg/g、肿瘤/血比>5、12 h PEG化脂质体>100 μg/g以及脑内蓄积等具体组织浓度/比值；属于组织水平定量分布证据，但未讨论细胞/亚细胞成像或异质性剂量学。
  [2m[ctx-b4af2e2c18bd][0m 该段仅讨论BNCT个体化中硼生物分布用于分子影像、摄取会影响细胞甚至亚细胞剂量并受药物遗传学影响；未综述具体组织/亚细胞分布研究、浓度比或微分布检测方法，仅提供背景性关联。
  [2m[ctx-bfc352f35be3][0m 定量分布特征与浓度比 · 微分布成像与检测方法 · 分布异质性的剂量学影响: 该综述把BNCT疗效与10B在肿瘤细胞周围或内部的充分空间生物分布及肿瘤-健康组织间高剂量梯度联系起来，并指出尚不能用非侵入方法实时精确定量特定组织中的10B浓度；其提及PET等功能成像，但未展开亚细胞成像方法。
  [2m[ctx-cf2b265c0875][0m 分布异质性的剂量学影响: 该临床试验综述给出10B(n,α)7Li产生的α粒子与7Li核射程约4.5–10 μm、肿瘤细胞约20 μm，说明只有摄取足够硼的肿瘤细胞被杀伤而周围低硼正常细胞受累较少；这为微分布影响剂量学提供物理背景，但未综述细胞、亚细胞或组织生物分布研究或成像检测方法。
  [2m[ctx-08dc90a8705a][0m 分布异质性的剂量学影响: 该综述强调除总硼浓度外，10B的细胞内分布决定疗效：理想状态是均匀分布于肿瘤细胞内并优先靠近细胞核；若局限于细胞外或内化不足，因高LET粒子射程短而贡献很小，直接说明亚细胞分布异质性的剂量学影响。
  [2m[ctx-691a1237f184][0m 该综述讨论BNCT与免疫治疗协同、免疫原性细胞死亡和肿瘤微环境重塑，仅在主题上涉及BNCT，未涉及粒子或硼在细胞、亚细胞或组织中的生物分布、浓度比或相关成像检测综述。
  [2m[ctx-d94b72855727][0m 定量分布特征与浓度比 · 微分布成像与检测方法: 该综述指出需准确理解体内硼分布和浓度以控制治疗剂量，并比较SIMS、EELS可亚细胞分辨率绘制硼空间分布但受限，PET、MRI为非侵入宏观硼分布成像且有缺陷；直接覆盖定量分布与微分布检测方法。

[2m── 17 evidence | 0 chars | 54.9s ──[0m


```

---

### Test 10: BPA 与 BSH 在 BNCT 中的优缺点比较 (list_only)

**领域**: 转化药理学比较 (Translational Pharmacology / Head-to-Head)  
**耗时**: 166.3s  

```text
分布、给药、毒性或疗效信息，无助于两者比较。
  [2m[ctx-601a73ba27bf][0m 肿瘤选择性摄取与滞留时间 · 正常组织分布与毒性风险 · 给药方案与血硼浓度时程 · 相对疗效与安全性权衡: 报告L-BPA依赖LAT-1被肿瘤摄取，但水溶性差，临床常需大于1 L静脉输注并在中子照射期间持续给药以维持瘤内硼浓度；血硼升高且无清除机会，复发性GBM多中心研究中多数出现脑水肿并需贝伐珠单抗，体现BPA的给药与毒性缺点，但未评估BSH。
  [2m[ctx-c864709de804][0m 该表仅为BNCT相关缩写表，BPA和BSH只作为缩写被列出，未提供两者的任何比较性、摄取、分布、给药或结局数据。
  [2m[ctx-a33e9eecf167][0m 肿瘤选择性摄取与滞留时间 · 正常组织分布与毒性风险 · 给药方案与血硼浓度时程 · 相对疗效与安全性权衡: 概括BNCT硼载体通常有肿瘤细胞选择性、正常组织毒性小且可仅治疗1–2次，并报告芬兰HNSCC和阿根廷黑色素瘤BPA-BNCT的缓解率，但预测GBM中BPA-BNCT劣于标准治疗；全文未讨论BSH，仅提供BPA/BNCT背景与单臂结局。
  [2m[ctx-89584f85bb9d][0m 肿瘤选择性摄取与滞留时间 · 正常组织分布与毒性风险 · 相对疗效与安全性权衡: 该综述报告历史 BSH 和 BPA 临床试验可抑制肿瘤生长并延长生存，但各试验给药和中子照射方案不一致；并指出 BSH（较 BPA 更明显）难以在肿瘤细胞中特异性高量蓄积，BPA 还受 LAT1 表达异质性限制，且有效载体需维持高肿瘤/正常组织和肿瘤/血比值以减少正常组织损伤。
  [2m[ctx-1533163f50ac][0m 该段仅确认 BSH 和 BPA 是临床使用过的两种硼递送剂，并泛述 α 粒子短程使 BNCT 理论上可杀伤含硼细胞、保护正常组织；没有对二者在肿瘤摄取、正常组织分布、给药方案或疗效安全性上的比较。
  [2m[ctx-7f4bf34ed28e][0m 给药方案与血硼浓度时程: 该胶质母细胞瘤方案写明 BPA 与 BSH 同时使用，但仅给出 Protocol 1 中 BPA 250mg/kg 输注 1 小时的给药参数，并省略 XRT；没有 BSH 剂量或血硼浓度时程，故只能补充 BPA 给药方案一侧。
  [2m[ctx-313145a4c598][0m 18F-BPA 被描述为评估 BPA 体内分布、指导 BNCT 治疗计划的 PET 示踪剂；但该段重点在示踪剂半衰期、合成路线、标记产率和成本，未报告 BPA 或 BSH 的肿瘤摄取/滞留、正常组织分布或临床优劣比较。
  [2m[ctx-f21bc9c4aab9][0m 肿瘤选择性摄取与滞留时间 · 正常组织分布与毒性风险 · 给药方案与血硼浓度时程: 该段给出 BPA 的优势：经 LAT1 选择性吸收、T/N 和 T/B 较高，并已用于多种肿瘤和日本头颈癌获批；同时列出其劣势：硼含量低需高剂量、水溶性差可致结晶性血尿、需果糖/甘露醇作溶剂且易被过氧化氢降解。全段未提供 BSH 对照，因此只覆盖比较中的 BPA 一侧。
  [2m[ctx-1746c4107180][0m 肿瘤选择性摄取与滞留时间: 该新诊断胶质母细胞瘤 BNCT 研究说明同时使用 BSH 和 BPA，并称二者到达不同的肿瘤细胞亚群，提示联合可扩大肿瘤细胞覆盖；但未给出各自的摄取/滞留定量、剂量、正常组织毒性或疗效比较。
  [2m[ctx-f5c1972c2e63][0m 给药方案与血硼浓度时程 · 相对疗效与安全性权衡: 表格汇总 nGBM/rGBM 研究，列出 BPA（如 250∼330 mg/kg/2 h、900 mg/kg/6 h）、BSH（100 mg/kg/1 h 或 5 g/1 h）及 BSH+BPA 联合的具体给药方案和 mOS（如 BPA 12.8–17.7 个月、BSH 23.2–23.3 个月、联合 26.2–27.1 个月），可用于比较方案与生存结局。未提供血硼浓度时程或毒性数据。
  [2m[ctx-08558c6fb06b][0m 肿瘤选择性摄取与滞留时间 · 正常组织分布与毒性风险: 该综述将 BPA 和 BSH 同列为传统小分子硼载体，指出二者共同受限于肿瘤选择性递送不足、胞内蓄积不足和异质性生物分布，并笼统称纳米载体可降低全身毒性。它没有分别给出 BPA 与 BSH 的摄取、滞留或正常组织毒性比较。
  [2m[ctx-f2c1e0df4d25][0m 正常组织分布与毒性风险: 该研究在大鼠模型中评估 BSH 或 BPA 联合热中子 BNCT 后的皮肤反应，提供二者正常组织毒性比较的动物实验线索；但未报告具体药物/照射剂量、反应严重度或肿瘤疗效，且大鼠结果不能直接代表临床。
  [2m[ctx-9500189127fe][0m 肿瘤选择性摄取与滞留时间 · 正常组织分布与毒性风险 · 给药方案与血硼浓度时程: 该文指出 BSH 含 12 个 10B 原子并主要用于恶性胶质瘤；其高亲水性使其难以被肿瘤细胞选择性内化，且不能透过完整 BBB，仅在 BBB 破坏的肿瘤区域被动扩散蓄积，靶区浓度与血药浓度和肿瘤血管化相关，说明其正常脑暴露较低但肿瘤内选择性蓄积受限。文中只提出 10B 应在照射期间（可达 1 小时）滞留的一般要求，未给 BSH 与 BPA 的头对头滞留或血硼时程数据。
[33mNote:[0m Could not explain 3 of 100 passages: The model omitted an explanation or its supporting span was not found in the passage

[2m── 100 evidence | 0 chars | 165.6s ──[0m


```

---

