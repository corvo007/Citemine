# PG–B₄C 纳米粒子在肿瘤组织中的细胞与亚细胞分布研究进展

**摘要**：硼中子俘获治疗（BNCT）依赖 ¹⁰B 在肿瘤细胞内的选择性蓄积，以及 ¹⁰B(n, α)⁷Li 反应产生的短射程高传能线密度粒子对细胞的精确杀伤。碳化硼（B₄C）纳米粒子因单位体积硼密度极高、化学惰性好、表面易修饰，被视为突破硼苯丙氨酸（BPA）和硼卡钠（BSH）载硼量瓶颈的第三代硼载体；聚甘油（PG）表面工程则显著改善了其水分散性和血液相容性，形成 PG–B₄C 体系。近年研究表明，PG–B₄C 的疗效并不只取决于肿瘤组织的总硼浓度，还取决于其在肿瘤细胞内的摄取量、在溶酶体/胞质/细胞核之间的分配，以及在瘤内不同细胞群体和间质中的空间异质性。本文系统梳理 PG–B₄C 的构建原理、细胞摄取途径与定量证据、亚细胞定位特征、肿瘤组织层面的分布规律及其辐射生物学与微剂量学后果，比较中子/α 自显影、SIMS/NanoSIMS、LA-ICP-MS、电子能量损失谱和荧光共定位等分布表征方法的适用边界，并指出当前“总量数据丰富、亚细胞数据稀缺”的关键缺口。最后从核靶向设计、溶酶体逃逸、粒径均一化、亚细胞分辨定量和剂量学整合五个方面讨论未来方向，以期为 PG–B₄C 的理性设计与临床转化提供参考。

**关键词**：硼中子俘获治疗；碳化硼；聚甘油；细胞摄取；亚细胞分布；微剂量学

## 1 引言

硼中子俘获治疗（boron neutron capture therapy, BNCT）是一种二元靶向放疗：先给予含 ¹⁰B 的硼载体，再用热中子或超热中子照射，¹⁰B 俘获中子后发生 ¹⁰B(n, α)⁷Li 核反应，释放能量约 1.47 MeV 的 α 粒子和约 0.84 MeV 的 ⁷Li 反冲核，两者合计约 2.31 MeV，在组织中的射程仅 5–9 μm，大致相当于一个哺乳动物细胞的直径[1]。这种“细胞尺度”的能量沉积使 BNCT 能够在肿瘤细胞与正常细胞交错生长的边界形成陡峭的剂量梯度，从而在理论上实现优于常规外照射的选择性[2]。

BNCT 的疗效由硼载体和中子源共同决定。临床上长期使用的 BPA 和 BSH 虽已在高级别胶质瘤、复发头颈肿瘤和黑色素瘤中显示疗效，但存在肿瘤选择性不足、滞留时间短、载硼量有限等缺陷[3]。近十年来，加速器中子源进入医院，BNCT 的临床可及性显著改善；日本已将加速器 BNCT 用于头颈部肿瘤并纳入医保，截至 2023 年 9 月单中心治疗约 200 例[4]。中子源问题的缓解，使“硼载体”重新成为制约 BNCT 疗效的核心瓶颈[5][6][7]。

在各类第三代硼载体中，无机硼纳米粒子因单颗粒载硼量远高于小分子而受到关注[8][9][10]。碳化硼（B₄C）是其中硼密度最高的稳定硼化物之一：一个 50 nm 的 B₄C 颗粒约含 7×10⁶ 个硼原子[11]，一个 200 nm 颗粒约含 4.6×10⁸ 个硼原子（以 ¹⁰B 富集 B₄C 计），按每个肿瘤细胞需内化 10⁹ 个 ¹⁰B 原子的经典标准估算，理论上仅需约 2.2 个 200 nm 颗粒即可满足要求[12]。然而，原始 B₄C 粉体水分散性差、易团聚、在生理介质中迅速沉降，直接限制了其细胞摄取和体内应用。聚甘油（polyglycerol, PG）通过开环聚合接枝到 B₄C 表面的 B–OH/C–OH 位点，形成超支化亲水壳层，既显著改善了胶体稳定性和血液相容性，又提供了进一步偶联靶向配体、荧光基团和药物的反应位点，由此构建的 PG–B₄C 成为目前最接近“可体内应用”的 B₄C 体系之一[13][14]。

需要强调的是，BNCT 的“选择性”本质上是一个分布问题。总硼浓度达标只是必要条件；¹⁰B 是否进入肿瘤细胞、进入后位于细胞核还是溶酶体、在瘤内不同细胞亚群之间是否均匀，都会改变相同物理剂量下的生物效应[1][15]。对于 PG–B₄C 这类直径数十纳米的颗粒，细胞摄取途径、胞内运输和溶酶体滞留又引入了小分子硼药所不具备的新变量。本文以“细胞—亚细胞—组织”三个尺度为主线，综述 PG–B₄C 在肿瘤组织中分布研究的最新进展，重点分析分布证据的强度、方法学局限及其对剂量学的含义。

## 2 PG–B₄C 的构建原理与理化基础

### 2.1 B₄C 核的载硼优势与表面化学

B₄C 是以 B₁₂ 二十面体与 C–B–C 链构成的三维共价晶体，硼质量分数约 78%，理论密度约 2.52 g·cm⁻³，是硼含量最高的稳定硼化物之一。其工业制备成熟（碳热还原、镁热还原、直接元素合成等），可通过球磨、激光碎裂或机械化学法获得纳米粉体[16][17]。B₄C 的化学惰性使其在生理环境中不易降解释放硼酸，有利于长时间滞留；但惰性同样意味着颗粒难以在细胞内被代谢清除，长期蓄积风险需要在设计中权衡[13][18]。

B₄C 表面通常覆盖一层 B₂O₃ 或形成 B–OH、C–OH 等含氧基团，这是后续硅烷化、酯化、开环聚合等表面反应的化学基础[12]。未经修饰的 B₄C 颗粒在水和磷酸盐缓冲液中分散性差，粒径分布宽，进入血液后易被蛋白吸附和网状内皮系统捕获；因此，表面工程不是“可选项”，而是 B₄C 能否用于 BNCT 的前提。

### 2.2 聚甘油表面工程

PG–B₄C 的典型构建路径是：以 ¹⁰B 富集的 B₄C 纳米粉体为核，利用表面的羟基/硼羟基引发缩水甘油（glycidol）开环聚合，得到超支化聚甘油壳层；PG 外围大量羟基赋予颗粒亲水性、抗蛋白吸附和“隐形”特性，同时可作为化学手柄偶联阿霉素（DOX）、叶酸（FA）、抗体、荧光染料或靶向肽[13][14]。Wang 等制备的 ¹⁰B₄C–PG 流体力学直径约 70 nm、ζ 电位约 −52 mV，在生理介质中保持良好分散，血液相容性和生物相容性均满足体内应用要求[9][13]。

PG 壳层的意义有三重。第一，它把 B₄C 从“疏水易团聚的陶瓷粉体”转变为可在静脉注射条件下稳定循环的胶体体系。第二，超支化 PG 的高亲水性降低了血浆蛋白吸附，有助于延长循环时间并借助增强渗透滞留（EPR）效应在肿瘤内蓄积[9][19]。第三，PG 的羟基提供了模块化修饰平台，使同一 B₄C 核可以分别携带化疗药、靶向配体或成像标签，而不改变核的载硼性质[14]。

### 2.3 粒径控制与批次一致性

粒径是决定 PG–B₄C 分布命运的首要理化参数。Huang 等通过机械化学法（B₂O₃、石墨与镁）将 B₄C 纳米粒子的尺寸在 35–130 nm 范围内可控合成，并证明球磨条件与粒径之间存在可解释的成核—生长关系，为特定粒径的理性设计提供了平台[17]。在后续体内筛选中，50 nm 的 ¹⁰B₄C(50)–PG 表现出优于其他粒径的肿瘤靶向与滞留能力，在 12 mg·kg⁻¹ 的低剂量下即可在多种小鼠肿瘤模型中实现肿瘤消除或抑制，并诱导远隔效应和免疫记忆[18]。

粒径同时影响三个相互耦合的过程：血液循环半衰期、肿瘤血管外渗与间质穿透、细胞摄取与胞内运输。过小的颗粒易被肾脏清除，过大的颗粒难以穿透肿瘤间质且更易被巨噬细胞吞噬；50 nm 附近可能是兼顾循环、穿透和摄取的“窗口”[9][18]。需要注意的是，现有 PG–B₄C 研究多数只报告平均粒径和多分散指数，缺乏对粒径—分布—疗效关系的系统定量，批次间一致性仍是转化中的现实问题。

## 3 细胞层面的摄取与分布

### 3.1 摄取途径与能量依赖性

纳米颗粒进入肿瘤细胞的主途径是内吞，包括网格蛋白介导、小窝介导、巨胞饮等，具体途径取决于粒径、表面电荷、配体和细胞类型。对 B₄C 体系而言，直接证据主要来自低温阻断实验，以及共聚焦显微镜下颗粒与膜/溶酶体标记的共定位。

Xu 等将叶酸修饰的 B₄C–APTES–PEG2K–FA 与 HepG2、A549 细胞共孵育，发现颗粒主要蓄积于胞质；将孵育温度降至 4 ℃ 后，胞质内绿色荧光完全消失，说明摄取依赖能量代谢，符合内吞特征[12]。Vitali 等对 PAA 稳定的 Gd–B₄C 复合颗粒的研究则显示，4 ℃ 条件下颗粒仍可结合于细胞膜，但进入胞质的过程被阻断；高分辨扫描电镜观察到颗粒聚集体“嵌入”膜表面、部分已跨越膜进入胞内的中间状态，为“先结合、后内化”的两步过程提供了形态学证据[11]。这两个结果并不矛盾：4 ℃ 抑制的是内化的主动步骤，而静电/化学吸附仍可发生。

对 PG–B₄C 本体而言，系统性的摄取途径研究仍然有限。现有证据多来自其功能化衍生物：PG 壳层本身电中性、亲水，与细胞膜的疏水/静电相互作用较弱；一旦偶联 DOX 等阳离子、亲脂性分子，颗粒的表面电荷和脂溶性改变，细胞摄取显著增强[14]。这提示 PG–B₄C 的“裸颗粒”与“载药颗粒”在细胞摄取机制上不能简单等同，后者的分布数据不能直接外推至前者。

### 3.2 摄取量、时程与“够用阈值”

BNCT 的经典要求是每个肿瘤细胞内化约 10⁹ 个 ¹⁰B 原子，同时肿瘤/血液浓度比不低于 3、肿瘤硼浓度不低于 20 μg·g⁻¹[12][13]。由于 B₄C 单颗粒载硼量极高，达到该阈值所需的颗粒数很少，这既是 B₄C 的优势，也意味着细胞间“颗粒数”的微小差异即可造成胞内硼量的显著差异，分布离散性比平均载硼量更值得关注。

Zhang 等将 DOX 通过 pH 敏感的腙键偶联到 ¹⁰B₄C–PG 上，得到 ¹⁰B₄C–PG–DOX；当培养液中 ¹⁰B 浓度为 10 μg·mL⁻¹ 时，单个 4T1 小鼠乳腺癌细胞内的 ¹⁰B 原子数高达 (4.92±0.36)×10¹¹，远超 10⁹ 的阈值[14]。这一数量级说明，在细胞层面 PG–B₄C 体系的载硼能力已不是瓶颈；真正的瓶颈转为“有多少细胞真正摄取了颗粒”以及“颗粒在细胞内去了哪里”。

在贴壁肿瘤细胞中，抗体修饰的 B₄C 也显示了可观的摄取：抗 LDLR 修饰的 B₄C 在 SCC-25 细胞中达到 9.58±2.6 mg·L⁻¹（以每 10⁶ 个细胞计），为所比较的受体靶向体系中最高的硼浓度[20]。在细胞载体中，M1 型骨髓来源巨噬细胞对 B₄C 的摄取可达 21.53±1.64 mg·L⁻¹（每 10⁶ 个细胞），并保持跨血脑屏障模型迁移的能力[21]。这些数据表明，B₄C 的细胞内载量可以通过表面化学和细胞类型调控，但不同研究采用的剂量、暴露时间、归一化方式差异很大，跨研究比较需谨慎。

### 3.3 表面化学对摄取与胞内命运的调控

PG–B₄C 的可修饰性是双刃剑：同一 B₄C 核，改变表面配体即可显著改变摄取量、摄取途径和亚细胞去向。

（1）**化疗药偶联**：DOX 的引入使 ¹⁰B₄C–PG–DOX 带正电并具一定亲脂性，细胞摄取增强；进入细胞后，颗粒主要滞留于溶酶体，酸性环境切断腙键释放 DOX，实现 BNCT 与化疗的协同[14]。这一设计把“溶酶体滞留”从缺点转化为药物释放的触发机制。

（2）**受体靶向**：叶酸修饰利用叶酸受体（FR）高表达肿瘤细胞与正常细胞的差异。Xu 等发现 B₄C–APTES–PEG2K–FA 在 FR 高表达的 HepG2 中摄取显著高于 FR 低表达的 A549，并以 PEG 连接臂调节颗粒的表面性质[12]。抗体靶向低密度脂蛋白受体（LDLR）/表皮生长因子受体（EGFR）亦显示受体表达水平与摄取量相关：同时高表达两种受体的 SCC-25 摄取最高，而抗 EGFR 修饰在该研究中的递硼效率低于抗 LDLR 修饰[20]。

（3）**穿膜肽与细胞穿透修饰**：Mortensen 等早期将 TAT 肽和荧光染料偶联到 B₄C 表面，使颗粒进入 EL4 胸腺瘤和 B16F10 黑色素瘤细胞，载硼量分别达到 0.3 wt% 和 1 wt%[22]。TAT 等阳离子穿膜序列可绕过部分内吞限制，但也可能改变颗粒的胞内运输路径和毒性谱。

（4）**“摄取—毒性”权衡**：高摄取并不总是有利。Rudawska 等观察到，SCC-25 细胞在摄取最高的抗 LDLR–B₄C 条件下，24 h 存活率降至 63%，S 期细胞比例轻度下降[20]。这提示在追求胞内硼浓度的同时，必须评估载体本身的生物效应，避免“未照射先损伤”。

### 3.4 细胞类型、受体表达与肿瘤微环境中的“竞争性摄取”

肿瘤组织不是均一的肿瘤细胞集合，还包括肿瘤相关巨噬细胞、成纤维细胞、内皮细胞和浸润淋巴细胞。B₄C 颗粒进入肿瘤后，首先面临的是这些细胞对颗粒的“竞争性摄取”。Kozień 等发现 B₄C–IgG 纳米偶联物更易与吞噬性 RAW264.7 巨噬细胞结合并被内化，而与 MC38 结肠癌细胞的结合较弱[23]；Wróblewska 等进一步证明巨噬细胞（尤其是骨髓来源）对 B₄C 的摄取能力显著高于树突状细胞，且较小颗粒在保持迁移能力方面更优[24]。这意味着，在实体瘤中相当一部分 B₄C 可能被肿瘤相关巨噬细胞“截获”，既可能成为向肿瘤深部递送的“特洛伊木马”，也可能降低肿瘤细胞的实际硼剂量[21][25]。

细胞类型差异同样体现在受体表达上：SCC-25、T98G、PC-3 三种细胞因 LDLR/EGFR 表达不同，对功能化 B₄C 的摄取相差可达 2 倍[20]；HepG2 与 A549 因 FR 表达相差约 32 倍，对 FA–B₄C 的摄取差异明显[12]。因此，PG–B₄C 的“细胞分布”不能仅用平均细胞摄取量描述，而应给出细胞类型分辨的摄取谱，尤其是在肿瘤异质性显著的癌种中。

## 4 亚细胞层面的定位

由于 PG–B₄C 本体的亚细胞分辨数据仍然有限，本节在梳理其直接证据的同时，纳入同类 B₄C 体系及临床硼药（BPA、BSH）的亚细胞研究，以建立可比较的参照系，并据此讨论 PG–B₄C 的可能归宿与关键未知。

### 4.1 溶酶体滞留：PG–B₄C 的“默认归宿”

内吞进入细胞的纳米颗粒通常沿“早期内体—晚期内体—溶酶体”路径运输。PG–B₄C 体系最明确的亚细胞定位证据来自 ¹⁰B₄C–PG–DOX：共聚焦显微镜显示，颗粒进入 4T1 细胞后主要分布于溶酶体，溶酶体的弱酸环境（pH 约 4.5–5.0）促使腙键水解、释放 DOX，从而将“溶酶体截留”转化为化疗释放的有利条件[14]。

对于未偶联药物的 PG–B₄C，目前尚缺乏公开的溶酶体共定位定量数据；但基于其内吞途径和 PG 壳层的化学惰性，可以合理推测其同样以溶酶体为主要归宿，且由于 B₄C 核不可溶、不可降解，颗粒难以像某些聚合物载体那样实现“溶酶体逃逸”。这一推测需要未来的免疫电镜、溶酶体分离或 NanoSIMS 与溶酶体标记的关联成像来验证。若成立，则 PG–B₄C 的亚细胞分布将长期停留在“溶酶体—胞质”区间，除非主动引入逃逸或核定位模块。

溶酶体定位对 BNCT 的影响具有两面性。一方面，α 粒子射程 5–9 μm，远大于溶酶体到细胞核的距离（通常数微米），因此溶酶体内的 ¹⁰B 仍可对核 DNA 造成损伤；另一方面，α 粒子在介质中的能量损失随距离增加，核内 ¹⁰B 的致死效率显著高于胞质或溶酶体 ¹⁰B[1][26]。因此，“溶酶体滞留”不会使 BNCT 失效，但会降低单位 ¹⁰B 的生物效应，需要通过提高胞内硼总量或增加核内份额来补偿。

### 4.2 胞质分布与核内分布

与溶酶体定位相比，胞质弥散和核内蓄积是更有利于 DNA 损伤的分布模式。Xu 等的共聚焦图像显示，B₄C–APTES–PEG2K–FA 在 HepG2 细胞中“大部分荧光位于胞质”，未见明显的核内富集[12]。这与颗粒的物理尺寸一致：完整 B₄C 颗粒（数十纳米）难以通过核孔复合体（内径约 40 nm）进入核内，除非颗粒被降解为更小单元或借助核定位信号主动转运。

小分子硼药的亚细胞行为则复杂得多，且文献结论并不一致。Bennett 等用冷冻制备结合离子显微成像发现，BPA 在 9L 胶质肉瘤细胞中分布相对均匀，未在任一细胞器呈离散富集[27]；而 Aldossari 等用 NanoSIMS 研究人胶质母细胞瘤原代细胞，发现 BPA 相关信号在细胞核中高于胞质[28]。BSH 的研究同样存在分歧：Haselsberger 等用激光微探针质谱在 7 例胶质母细胞瘤患者中的 3 例检出 ¹⁰B 仅位于肿瘤细胞核内[29]；Otersen 等用抗 BSH 抗体的免疫组化则显示 BSH 在胞质和核区均有分布[30]。Nguyen 等用亚细胞分离结合原子吸收光谱，比较了 BSH、BSSB、BPA 和硼化卟啉在 9L 细胞核、线粒体、溶酶体、微粒体等组分中的分配，发现不同化合物的分布谱差异显著[31]。Michel 等用冷冻干燥切片的电子能量损失谱（EELS）观察到 BSH 在黑色素瘤细胞内呈“点状”蓄积[32]；Chandra 等用 SIMS 则发现非天然氨基酸 cis-ABCPC 分布于胞质和核，核/培养基分配比达 7.5:1[33]。

这些分歧至少部分源于方法学：BPA 等小分子在样品制备过程中易发生扩散再分布，冷冻固定、冷冻干燥和低温切片的质量直接决定结果可信度[27][34]；不同细胞系、给药浓度、暴露时间和检测灵敏度也会造成差异。对 PG–B₄C 而言，颗粒不易扩散，样品制备伪影较小，这是纳米载体相对于小分子的方法学优势；但颗粒的溶酶体滞留和团聚又给定量带来新的挑战。

### 4.3 亚细胞定位的辐射生物学与微剂量学后果

¹⁰B 的亚细胞位置之所以关键，是因为 α 和 ⁷Li 的射程与细胞器尺度相当。微剂量学模型很早就指出，同样的宏观硼浓度，若 ¹⁰B 位于细胞膜、胞质或核内，细胞核获得的具体能量分布可相差数倍[35][36]。Ceberg 等提出的随机亚细胞剂量模型用“相对局部效率”（RLE）量化这种差异，并用亚细胞分离数据计算了 BSH 与硼化卟啉的 RLE 差异[36]。Solares 等则将定量自显影与二维 Monte Carlo 结合，以实际细胞形态计算核内能量沉积[37]。

近年模型进一步纳入了群体异质性。Sato 等建立的随机微剂量动力学模型（SMKM）把 ¹⁰B 的胞内、胞间分布作为概率密度处理，证明忽略分布异质性会系统性误判 BNCT 的生物效应[15]。Li 等的 MKM_B 模型引入“硼补偿因子”，在核半径 2.5 μm、细胞半径 5 μm、50% 存活分数条件下给出 BPA 和 BSH 的化合物生物效应（CBE）分别为 3.70 和 1.75，并显示细胞尺寸越小、CBE 越高[38]。Mao 等基于纳剂量学（电离簇尺寸分布）的模型则表明，胞内 ¹⁰B 浓度变化会改变 α/β 和相对生物效应（RBE），纳剂量学参数 M1C2 能捕捉这种变化[39]。

对 PG–B₄C 最具借鉴意义的是两项研究。Bai 等用 Trypan blue、自噬蛋白、CCK-8 和克隆形成实验比较 U251 MG 细胞不同细胞器对 BNCT 的敏感性，发现敏感性排序为细胞膜（内质网）< 线粒体 < 细胞核，说明核定位是提升杀伤效率的关键[26]。Marcaccio 等用中子自显影首次定量 U-87 胶质母细胞瘤细胞的 ¹⁰B 微分布，发现其优先蓄积于细胞核；将核/质浓度比作为对数正态随机变量纳入光子等效应剂量模型后，U-87 数据的 CBE 较传统计算降低 47%，说明忽略亚细胞分布会高估硼剂量；在临床胶质母细胞瘤病例中，总剂量和 1 年无进展生存的差异分别为 4% 和 3%，但在高异质性情景下可分别扩大到 22% 和 68%[40]。

对 PG–B₄C 而言，这些结果的含义是明确的：若颗粒主要滞留于溶酶体，则其“有效 CBE”将低于同等总硼浓度的核内富集型载体；仅用 ICP-MS 测得的总硼浓度进行剂量规划，可能高估疗效。将实测的核/质比、溶酶体份额和颗粒团聚状态纳入微剂量学模型，是 PG–B₄C 剂量学研究的必然方向。

## 5 肿瘤组织层面的分布

### 5.1 EPR 效应、粒径与肿瘤蓄积

PG–B₄C 在肿瘤内的蓄积主要依赖 EPR 效应：肿瘤血管通透性增加、淋巴回流受阻，使 30–200 nm 的颗粒得以在肿瘤间质中滞留；PG 壳层的抗蛋白吸附特性减少肝脾清除，延长循环时间[9][19]。Wang 等的药代动力学实验表明，¹⁰B₄C–PG 满足 BNCT 的三项基本要求：本征毒性低、肿瘤组织 ¹⁰B 浓度 ≥20 ppm（wt/wt）、肿瘤/血液 ¹⁰B 浓度比 ≥3；静脉给药后中子照射显著抑制肿瘤生长，联合近红外光热治疗可完全消除肿瘤[13]。

粒径优化可进一步提升蓄积。Huang 等系统比较了不同粒径的 ¹⁰B₄C–PG，发现 50 nm 颗粒的肿瘤靶向和滞留最佳；在 12 mg·kg⁻¹ 剂量下，¹⁰B₄C(50)–PG 联合中子照射在多种小鼠肿瘤模型中实现肿瘤消除或抑制，并诱导远隔效应和免疫记忆，一年安全性研究未见明显副作用[18]。这一剂量远低于 BPA 的临床用量（约 500 mg·kg⁻¹），凸显了 B₄C 高载硼密度的优势。

作为 PG 表面工程的平行证据，聚甘油接枝的 ¹⁰B 富集六方氮化硼纳米粒子（h-¹⁰BN–PG）在 CT26 结肠癌模型中 12 h 的瘤内 ¹⁰B 浓度达 102.1 μg·g⁻¹（8.8 %ID·g⁻¹），并显示颗粒可穿透至肿瘤实质内部并被肿瘤细胞摄取[19]。h-¹⁰BN 与 B₄C 的化学性质不同，但两者共享“超小粒径 + PG 隐形壳层”的设计逻辑，其瘤内穿透数据对 PG–B₄C 具有重要参考价值。

### 5.2 瘤内异质性：从“平均硼浓度”到“空间分布”

肿瘤组织的硼分布高度不均一，这是 BNCT 剂量学中最容易被平均化掩盖的问题。Smith 等用 SIMS 离子显微成像发现，BPA 在 9L 胶质肉瘤主瘤体中的 ¹⁰B 浓度约为浸润瘤细胞的 2 倍；2 h 输注后主瘤体 83±23 μg·g⁻¹、浸润瘤细胞 31±12 μg·g⁻¹，而延长至 24 h 输注可使两者趋于一致[41]。Ono 等则通过克隆形成和微核实验推断，BPA 在 SCCVII 肿瘤中分布不均，静止期（quiescent）细胞可能不蓄积 BPA，导致这部分细胞在 BNCT 中存活并成为复发来源[42]。Portu 等用中子自显影比较 BPA 与 GB-10，发现 GB-10 优先蓄积于非肿瘤结缔组织，而 BPA 优先进入肿瘤细胞，两者的微分布模式截然不同[43]。

在纳米载体时代，瘤内异质性并未消失，反而因颗粒尺寸和血管分布而加剧。Fang 等用 LA-ICP-TOF-MS 与 DESI-MS 多模态成像研究原位 U251 胶质母细胞瘤，发现 BPA 的瘤内摄取异质性可跨越 2500 倍，并鉴定出 6 个分子特征不同的肿瘤亚群，其中增殖型和侵袭型亚群的硼蓄积最高[44]。对 PG–B₄C 而言，EPR 驱动的蓄积通常呈“血管周围高、远离血管低”的梯度，坏死区、缺氧区和致密间质区的颗粒覆盖可能显著不足；而 B₄C 颗粒一旦滞留于间质，又难以像小分子那样自由扩散。现有 PG–B₄C 研究多报告整个肿瘤匀浆的硼浓度，尚缺乏瘤内空间分辨的定量图谱，这是其临床剂量规划的主要不确定性来源。

### 5.3 细胞载体：跨越血脑屏障与间质屏障的“特洛伊木马”

对于胶质母细胞瘤等中枢神经系统肿瘤，PG–B₄C 面临血脑屏障（BBB）的额外限制。利用具有肿瘤归巢能力的活细胞作为载体，是近年最具想象力的策略。Mortensen 等最早提出 T 细胞引导的 BNCT：将 B₄C 纳米颗粒装载入 T 细胞，使其在归巢至肿瘤时携带硼；他们证明装载颗粒的 T 细胞保持代谢和增殖能力，颗粒在多次细胞分裂后仍保留于细胞群体中[22][45][46]。

这一思路在 2024–2026 年得到系统发展。Wróblewska 等证明巨噬细胞可高效摄取 B₄C 并保持迁移能力，且较小颗粒（约 48 nm）在“低毒性—高迁移”之间取得较好平衡[24]。Rudawska 等进一步用骨髓来源巨噬细胞（BMDM）负载 B₄C，证明 M0、M1、M2 三种极化状态均可蓄积颗粒（M1 最高，21.53±1.64 mg·L⁻¹/10⁶ 细胞），并能穿过 bEnd.3 脑内皮细胞单层、向 GL-261 胶质瘤条件培养基迁移，为跨 BBB 递送提供了体外证据[21]。Demichelis 等则使用临床级肿瘤浸润淋巴细胞（TIL）负载 Fe₂O₃–B₄C 复合颗粒，Jurkat 细胞和原代 TIL 均可高效内化且无细胞毒性，颗粒滞留长达 72 h；中子自显影证明 TIL 内蓄积的 ¹⁰B 足以在共培养中杀伤邻近 HeLa 细胞，且无需同位素富集[25]。

细胞载体的优势在于利用其天然的肿瘤归巢和跨屏障能力，把“颗粒分布”转化为“细胞分布”；其风险在于载体自身可能被肿瘤微环境重编程、在途中释放颗粒或被肝脾截留。对 PG–B₄C 而言，细胞载体与 PG 壳层的组合尚未见系统研究：PG 的抗吞噬特性可能降低巨噬细胞装载效率，而装载前的表面处理（如阳离子化）又可能改变颗粒的胞内归宿。这一“载体—颗粒”界面的优化，是未来值得关注的方向。

### 5.4 正常组织分布与安全性

B₄C 体系在正常器官中的分布决定了其治疗指数。Xu 等对 FA–B₄C 的 ICP-OES 分析显示，静脉注射 24 h 后硼含量以肺最高，其次为肝、脾、肾、心、肿瘤，脑和肌肉最低；肿瘤硼浓度达 50 μg·g⁻¹（干重），肿瘤/肌肉和肿瘤/脑比值均超过 3[12]。肺的高蓄积与纳米颗粒被肺毛细血管机械截留有关，提示静脉给药时需关注肺毒性；肝脾蓄积则反映网状内皮系统的清除。

PG–B₄C 的血液相容性和长期安全性已有初步证据：¹⁰B₄C–PG 在有效剂量下未见明显本征毒性[13]；¹⁰B₄C(50)–PG 的一年安全性研究未见明显副作用[18]；FA–B₄C 在 200 μg·mL⁻¹ 时溶血率仍低于 5%[12]。但 B₄C 的化学惰性意味着硼和碳骨架可能在体内长期滞留，现有研究随访时间有限，长期蓄积、慢性炎症和清除途径仍需系统评估。此外，不同表面修饰会显著改变器官分布谱，PG–B₄C 与 FA–B₄C、抗体–B₄C 之间不能简单类推。

**表 1 代表性 B₄C/聚甘油功能化纳米体系的细胞与亚细胞分布证据**

| 体系 | 粒径/表面 | 模型 | 细胞摄取/分布证据 | 关键发现 | 文献 |
|---|---|---|---|---|---|
| ¹⁰B₄C–PG | ~70 nm，PG | CT26 荷瘤小鼠 | 肿瘤 ¹⁰B ≥20 ppm，T/B ≥3 | BNCT+PTT 可消除肿瘤 | [13] |
| ¹⁰B₄C–PG–DOX | PG+腙键DOX | 4T1 细胞 | (4.92±0.36)×10¹¹ ¹⁰B/细胞；溶酶体 | 酸响应释药，BNCT/化疗协同 | [14] |
| ¹⁰B₄C(50)–PG | 50 nm，PG | 多种小鼠肿瘤 | 粒径最优，瘤内滞留最佳 | 12 mg·kg⁻¹ 实现远隔效应 | [18] |
| h-¹⁰BN–PG | ~28 nm，PG | CT26 荷瘤小鼠 | 102.1 μg·g⁻¹（12 h），穿透瘤实质 | PG 隐形壳层促进深部递送 | [19] |
| B₄C–APTES–PEG2K–FA | ~250 nm，FA | HepG2/A549 | 胞质为主；4 ℃ 摄取阻断 | FR 依赖的内吞 | [12] |
| B₄C–anti-LDLR | 抗体修饰 | SCC-25 等 | 9.58±2.6 mg·L⁻¹/10⁶ 细胞 | 受体表达决定摄取 | [20] |
| Fe₂O₃–B₄C（TIL载体） | ~55 nm，PAA | Jurkat/TIL/HeLa | 胞内滞留 72 h；中子自显影阳性 | 细胞介导的局部辐照 | [25] |

## 6 分布的可视化与定量方法

### 6.1 整体元素分析：ICP-MS/ICP-OES

电感耦合等离子体质谱（ICP-MS）和发射光谱（ICP-OES）是硼定量的“金标准”，灵敏度可达 ppb 级，适用于细胞、组织匀浆和器官消解液的总硼/¹⁰B 测定。B₄C 体系的肿瘤蓄积、T/B 和 T/M 比值、细胞摄取量等核心数据大多来自 ICP 方法[12][13][20][21]。其局限同样明显：样品消解抹去了所有空间信息，无法区分肿瘤细胞、巨噬细胞、间质和坏死区，也无法判断颗粒位于溶酶体还是核内。对于 PG–B₄C 这类“总量容易达标、分布决定疗效”的体系，ICP 数据只能作为必要的基础，不能作为分布研究的终点。

### 6.2 中子/α 自显影与关联显微

¹⁰B(n, α)⁷Li 反应产生的 α 粒子可在固体核径迹探测器（如 CR-39）上留下蚀刻径迹，通过径迹计数实现 ¹⁰B 的空间定位。中子自显影对 ¹⁰B 具有本征特异性，不受抗体或荧光标记伪影影响，适用于组织切片和细胞样品的微分布研究[43][47]。Tanaka 等通过径迹形状（圆度）和图像配准，将蚀刻径迹与组织位置的偏差控制在亚微米级，使标准 α 自显影的分辨率显著提升[47]。Postuma 等则将径迹图像与同一视野的细胞图像共定位，实现“哪个细胞、哪个区域”与“多少 ¹⁰B”的对应[48]。

关联显微（correlative light and electron microscopy, CLEM）把中子自显影、共聚焦和扫描电镜结合，是近年来 B₄C 研究的方法学亮点。Vitali 等将细胞内中子自显影、共聚焦（DiI 标记颗粒）和 SEM 结合，在同一细胞中同时显示颗粒位置、细胞形态和核反应事件，直接证明 Gd–B₄C 颗粒被 HeLa 细胞内化并产生 ¹⁰B 信号[11]。Demichelis 等则将中子自显影用于 TIL 负载的 Fe₂O₃–B₄C，证明载体细胞内的 ¹⁰B 足以杀伤邻近肿瘤细胞[25]。这类方法的优势是“功能相关”——直接观察 ¹⁰B 所在位置产生的粒子，而非仅观察标签；局限是需要中子源、样品制备和图像配准复杂，通量较低。

### 6.3 SIMS 与 NanoSIMS：亚细胞尺度的元素成像

二次离子质谱（SIMS）用一次离子束溅射样品表面，分析溅射出的二次离子，可实现 ¹⁰B/¹¹B 的直接成像。Smith 等用 CAMECA IMS 3F 在 500 nm 分辨率下定量 9L 和 F98 脑肿瘤中 BPA 的微分布，首次直接测量了主瘤体与浸润瘤细胞之间的硼浓度比[41]；Chandra 等用 SIMS 在 500 nm 分辨率下研究 cis-ABCPC，发现其分布于胞质和核，核/培养基分配比达 7.5:1[33]。NanoSIMS 将横向分辨率推进到数十纳米、灵敏度达 ppb 级，能够在亚细胞器尺度区分核、质和胞内膜结构；Aldossari 等用 NanoSIMS 定量人胶质母细胞瘤原代细胞中的 BPA，发现核内信号高于胞质，并评估了酪氨酸预处理和外排对分布的影响[28]。

SIMS/NanoSIMS 是目前唯一能在不依赖标记的情况下直接成像 ¹⁰B 亚细胞分布的技术，对 PG–B₄C 尤为适用：B₄C 颗粒的硼信号强、不易扩散，且可通过 ¹²C¹⁴N⁻、³¹P⁻ 等信号同时勾勒细胞核和胞质轮廓。其局限是视野小（通常数十微米）、采集耗时长、样品制备要求高（冷冻或树脂包埋）、设备稀缺，难以用于大样本或临床常规。对 PG–B₄C 的团聚颗粒，SIMS 的“点状强信号”还可能与颗粒聚集体混淆，需要与电镜形态学关联判读。

### 6.4 LA-ICP-MS、EELS 与 Micro-PIXE

激光烧蚀电感耦合等离子体质谱（LA-ICP-MS）兼具元素特异性和较大的成像视野，空间分辨率通常为 10–50 μm，检测限可达 ppb 级。Reifschneider 等用 213 nm Nd:YAG 激光、50 μm 分辨率定量肝癌组织中 BPA 的 ¹⁰B 富集，证明该方法可用于治疗规划[49]。Fang 等将 LA-ICP-TOF-MS 与 DESI-MS 结合，用金属对齐工具实现多模态图像的精确配准，在单细胞尺度同时获得 BPA 的硼分布和代谢物分布，揭示了瘤内 2500 倍的摄取异质性[44]。LA-ICP-MS 的优势是“组织尺度 + 定量”，适合回答“肿瘤内哪些区域硼多、哪些区域硼少”；其分辨率不足以分辨细胞器，且为破坏性方法。

电子能量损失谱（EELS）在透射电镜下通过硼的 K 边吸收定量，空间分辨率可达纳米级，但灵敏度较低（约 6 mmol·kg⁻¹，0.1 μm² 区域），只能用于冷冻干燥超薄切片[32]。Micro-PIXE 用质子微束激发特征 X 射线，可同时检测 B、Gd 等多种元素，空间分辨率约 1 μm，但设备稀缺、定量复杂[50]。质子微束核反应分析（¹¹B(p, α)⁸Be*）则提供另一种定量途径，检测限可达 0.8 mg·kg⁻¹，但采集时间长[51]。

### 6.5 荧光标记的局限与多方法互补

荧光标记（FITC、DiI、Cy5 等）因操作简便、可活细胞成像，是 PG–B₄C 细胞摄取研究中最常用的手段[12][14][25]。但其局限不容忽视：染料可能从颗粒上脱落、在细胞内重新分布，导致“颗粒信号”与“游离染料信号”混淆；荧光强度受淬灭、pH 和颗粒团聚影响，难以准确定量；光学显微镜的分辨率（约 200–300 nm）不足以分辨溶酶体与核膜。因此，荧光共定位适合回答“是否进入细胞、大致在哪个区域”，不适合作为亚细胞定量的唯一证据。

综合来看，PG–B₄C 分布研究应采用“总量—组织—细胞—细胞器”的分层策略：ICP-MS/OES 提供总硼和 T/B、T/M 比值；LA-ICP-MS 或中子自显影提供组织/瘤内空间分布；SIMS/NanoSIMS 或 CLEM 提供亚细胞定位；荧光成像用于活细胞动态和机制筛选。多方法交叉验证、统一校准标准（如 ¹⁰B 富集的标准组织/聚合物薄膜）和冷冻样品制备，是提高数据可比性的关键[34][52]。

**表 2 硼分布主要表征方法的比较**

| 方法 | 空间尺度 | 定量能力 | 主要优势 | 主要局限 |
|---|---|---|---|---|
| ICP-MS/OES | 整体 | ppb，准确定量 | 金标准，通量高 | 无空间信息 |
| 中子/α 自显影 | ~1 μm | 半定量至定量 | ¹⁰B 特异，功能相关 | 需中子源，配准复杂 |
| SIMS/NanoSIMS | 50 nm–500 nm | ppb，定量 | 亚细胞、无标记 | 视野小，耗时，设备稀缺 |
| LA-ICP-MS | 10–50 μm | ppb，定量 | 大视野组织成像 | 破坏性，分辨率有限 |
| EELS | 纳米级（分析区约 0.1 μm²） | mmol·kg⁻¹ 级 | 超微结构关联 | 灵敏度低，超薄切片 |
| Micro-PIXE | ~1 μm | ppm 级 | 多元素同时 | 设备稀缺，定量复杂 |
| 荧光共定位 | ~200–300 nm | 半定量 | 活细胞、便捷 | 标记伪影，分辨率不足 |

## 7 问题与展望

### 7.1 亚细胞分布数据的系统性缺口

现有 PG–B₄C 研究呈现明显的“两头强、中间弱”：一头是理化表征和体内疗效（粒径、分散性、肿瘤蓄积、BNCT/PTT 效果），另一头是总硼定量（ICP-MS/OES）；而介于两者之间的细胞摄取途径、胞内运输动力学、溶酶体/胞质/核分配比例，只有零星报道，且多来自功能化衍生物而非 PG–B₄C 本体[12][13][14]。这种缺口使剂量学模型只能假设均匀分布，而 Marcaccio 等已证明该假设可导致 47% 的 CBE 偏差[40]。未来需要在同一体系内同时测定总硼、核/质比、溶酶体份额和颗粒团聚状态，建立“分布参数—CBE—疗效”的定量关系。

### 7.2 核靶向与溶酶体逃逸的理性设计

若 PG–B₄C 的默认归宿是溶酶体，则提升疗效的两条路径是：①增加核内 ¹⁰B 份额；②提高胞内总硼以补偿分布效率的损失。前者可通过在 PG 壳层偶联核定位信号（NLS）、TAT 等穿膜/核靶向肽，或设计“质子海绵”型可降解壳层促进溶酶体逃逸来实现；后者则依赖粒径优化、受体靶向和细胞载体。需要注意的是，核靶向修饰可能改变颗粒的胶体稳定性、蛋白吸附和毒性谱，且 B₄C 核本身不可降解，修饰层脱落后颗粒仍可能滞留于溶酶体。因此，“核靶向”应被理解为提高核内 ¹⁰B 份额的概率性策略，而非确保颗粒完整进入核内。

### 7.3 粒径均一化、可放大合成与质量控制

PG–B₄C 的分布高度依赖粒径，而现有制备方法（球磨、激光碎裂、机械化学）在粒径均一性和批次重现性上仍有不足。Huang 等的机械化学法实现了 35–130 nm 的可控合成，为“按需定粒径”提供了范式[17]；但从实验室克级到临床级、从水相分散到无菌制剂，仍需解决放大、纯化、灭菌和稳定性问题。质量控制指标应包括：平均粒径与多分散指数、ζ 电位、PG 接枝密度、¹⁰B 富集度、内毒素、无菌、储存稳定性，以及批间细胞摄取一致性。

### 7.4 瘤内空间分布与细胞类型分辨

PG–B₄C 的 EPR 蓄积天然不均一，而现有数据多为全瘤匀浆。未来需要将 LA-ICP-MS、中子自显影、SIMS 与免疫组化/多重免疫荧光关联，回答“硼在肿瘤细胞、巨噬细胞、成纤维细胞和内皮细胞之间如何分配”“血管周围与坏死区差异多大”“细胞载体是否真正把颗粒送入肿瘤深部”等问题。Fang 等在 BPA 中观察到的 2500 倍异质性和 6 个分子亚群[44]，在 PG–B₄C 中是否同样存在、是否更严重，尚待研究。

### 7.5 剂量学整合与临床转化

BNCT 治疗规划目前多假设硼在肿瘤内均匀分布，以平均硼浓度和固定的 CBE 计算硼剂量。PG–B₄C 的亚细胞和空间异质性要求将分布参数纳入模型：Sato 等的 SMKM、Li 等的 MKM_B、Marcaccio 等的微剂量学 PID 模型已提供了可借鉴的框架[15][38][40]。临床转化还需解决：① ¹⁰B 富集度与成本；② 长期安全性；③ 与现有加速器中子源的兼容性；④ 监管路径（BNCT 药物与器械的组合）；⑤ 生物标志物驱动的患者选择（如 FR、LDLR、EGFR 表达）。日本加速器 BNCT 在头颈肿瘤中的临床实践[4]和全球中子源的发展[5]，为 PG–B₄C 的首次人体研究提供了基础设施，但硼载体的临床前分布数据必须达到足以支持剂量规划的质量。

### 7.6 联合治疗与免疫效应

B₄C 的光热效应使 PG–B₄C 天然适合 BNCT/PTT 联合[13]；¹⁰B₄C(50)–PG–BNCT 还可诱导远隔效应和免疫记忆，将局部放疗转化为系统性抗肿瘤免疫[18]。这些效应与硼的分布密切相关：只有当肿瘤细胞摄入足够 ¹⁰B 并发生免疫原性细胞死亡时，远隔效应才可能发生。未来可探索 PG–B₄C 与免疫检查点抑制剂、细胞载体和化疗的时序组合，但需警惕联合治疗对分布和毒性的叠加影响。

## 8 结论

PG–B₄C 通过“高硼密度 B₄C 核 + 超支化聚甘油壳层”的组合，显著改善了 B₄C 的水分散性和血液相容性，提供了可修饰的表面平台，并在多种肿瘤模型中证明了满足 BNCT 硼浓度要求、实现肿瘤控制乃至消除的能力。然而，其疗效的进一步释放取决于分布而非总量：细胞层面，现有 B₄C 体系证据表明其经能量依赖的内吞进入细胞，摄取量可通过粒径、表面电荷和靶向配体调控；亚细胞层面，现有证据提示其功能化衍生物以溶酶体滞留为主，PG–B₄C 本体的定位尚待直接验证，核内份额可能有限，而核内 ¹⁰B 的致死效率最高；组织层面，EPR 驱动的蓄积伴随显著的瘤内异质性，细胞载体可部分克服屏障但引入新的分布变量。方法学上，ICP-MS/OES、中子自显影、SIMS/NanoSIMS、LA-ICP-MS 和 CLEM 各有边界，唯有分层、互补、定量的表征策略才能支撑可靠的剂量学。

未来研究应聚焦于：建立 PG–B₄C 的亚细胞分布定量标准；解析粒径—摄取—胞内运输—核/质分配的构效关系；发展核靶向和溶酶体逃逸策略；绘制瘤内细胞类型分辨的硼分布图谱；将分布参数纳入微剂量学模型。只有在“总量达标”之外同时实现“细胞可及、核内可及、瘤内均匀”，PG–B₄C 才能从有希望的临床前载体转化为真正改善 BNCT 疗效的临床工具。

## 参考文献

> 说明：以下 52 篇文献的题录信息经 PubMed/Crossref 核对；个别早期文献无 DOI，以卷期页码为准。

1. Coderre J A, Morris G M. The radiation biology of boron neutron capture therapy. Radiation Research, 1999, 151(1): 1-18.
2. Suzuki M. Boron neutron capture therapy (BNCT): a unique role in radiotherapy with a view to entering the accelerator-based BNCT era. International Journal of Clinical Oncology, 2020, 25(1): 43-50. DOI: 10.1007/s10147-019-01480-4.
3. Barth R F, Mi P, Yang W. Boron delivery agents for neutron capture therapy of cancer. Cancer Communications, 2018, 38(1): 35. DOI: 10.1186/s40880-018-0299-7.
4. Aihara T, Higashino M, Takeno S, et al. Preliminary clinical outcomes of accelerator-based BNCT for head and neck cancer. Auris Nasus Larynx, 2026, 53(5): 701-707. DOI: 10.1016/j.anl.2026.06.003.
5. Green S, Phoenix B, Nakamura S, et al. Accelerator neutron sources for BNCT: current status and some pointers for future development. Applied Radiation and Isotopes, 2025, 217: 111656. DOI: 10.1016/j.apradiso.2025.111656.
6. Coghi P, Li J, Hosmane N S, et al. Next generation of boron neutron capture therapy (BNCT) agents for cancer treatment. Medicinal Research Reviews, 2023, 43(5): 1809-1830. DOI: 10.1002/med.21964.
7. Monti Hughes A, Hu N. Optimizing boron neutron capture therapy (BNCT) to treat cancer: an updated review on the latest developments on boron compounds and strategies. Cancers, 2023, 15(16): 4091. DOI: 10.3390/cancers15164091.
8. Yang Q, Wang R, Lingling H, et al. Nanobiomaterial-enabled boron delivery systems and innovative strategies for revolutionizing BNCT. Theranostics, 2026, 16(9): 4702-4725. DOI: 10.7150/thno.126209.
9. Yadav S, Onakpojeruo E P, Lansangan C, et al. Nanocarrier strategies for boron drug delivery in BNCT. Micromachines, 2026, 17(7): 846. DOI: 10.3390/mi17070846.
10. Xie H, Fan C, Li F. Nanoparticle boron carrier for boron neutron capture therapy: research progress and perspectives in China. Nanomaterials, 2026, 16(14): 845. DOI: 10.3390/nano16140845.
11. Vitali A, Demichelis M P, Di Martino G, et al. Synthesis and characterization of Gd-functionalized B4C nanoparticles for BNCT applications. Life, 2023, 13(2): 429. DOI: 10.3390/life13020429.
12. Xu S, Yu Y, Zhang B, et al. Boron carbide nanoparticles for boron neutron capture therapy. RSC Advances, 2025, 15(14): 10717-10730. DOI: 10.1039/d5ra00734h.
13. Wang Y, Reina G, Kang H G, et al. Polyglycerol functionalized 10B-enriched boron carbide nanoparticle as an effective bimodal anticancer nanosensitizer for boron neutron capture and photothermal therapies. Small, 2022, 18(37): e2204044. DOI: 10.1002/smll.202204044.
14. Zhang Y C, Zhou Q Y, Chen J Y, et al. Doxorubicin-conjugated 10B4C nanoparticles: preparation and application in combined boron neutron capture therapy/chemotherapy. Chinese Science Bulletin, 2022, 67(14): 1546-1554. DOI: 10.1360/TB-2021-0902.
15. Sato T, Masunaga S, Kumada H, et al. Microdosimetric modeling of biological effectiveness for boron neutron capture therapy considering intra- and intercellular heterogeneity in 10B distribution. Scientific Reports, 2018, 8(1): 988. DOI: 10.1038/s41598-017-18871-0.
16. Kozień D, Żeliszewska P, Szermer-Olearnik B, et al. Synthesis and characterization of boron carbide nanoparticles as potential boron-rich therapeutic carriers. Materials, 2023, 16(19): 6534. DOI: 10.3390/ma16196534.
17. Huang W, Komatsu N. Size-controllable mechanochemical synthesis of boron carbide nanoparticles and their surface modification. ACS Applied Materials & Interfaces, 2026, 18(17): 25077-25086. DOI: 10.1021/acsami.6c01675.
18. Huang W, Kang H G, Han X, et al. Systemic tumor eradication by single-modality immunogenic neutron radiotherapy via size-controlled boron-10-enriched nanoparticles. Journal of Controlled Release, 2026, 399(Pt B): 115445. DOI: 10.1016/j.jconrel.2026.115445.
19. Zhang Y, Kang H G, Xu H Z, et al. Tumor eradication by boron neutron capture therapy with 10B-enriched hexagonal boron nitride nanoparticles grafted with poly(glycerol). Advanced Materials, 2023, 35(35): e2301479. DOI: 10.1002/adma.202301479.
20. Rudawska A, Szermer-Olearnik B, Szczygieł A, et al. Functionalized boron carbide nanoparticles as active boron delivery agents dedicated to boron neutron capture therapy. International Journal of Nanomedicine, 2025, 20: 6637-6657. DOI: 10.2147/IJN.S516534.
21. Rudawska A, Szczygieł A, Węgierek-Ciura K, et al. Bone marrow-derived macrophages loaded with boron carbide nanoparticles targeting the glioblastoma microenvironment for boron neutron capture therapy. International Journal of Nanomedicine, 2026, 21: 604151. DOI: 10.2147/IJN.S604151.
22. Mortensen M W, Björkdahl O, Sørensen P G, et al. Functionalization and cellular uptake of boron carbide nanoparticles. The first step toward T cell-guided boron neutron capture therapy. Bioconjugate Chemistry, 2006, 17(2): 284-290. DOI: 10.1021/bc050206v.
23. Kozień D, Szermer-Olearnik B, Rapak A, et al. Boron-rich boron carbide nanoparticles as a carrier in boron neutron capture therapy: their influence on tumor and immune phagocytic cells. Materials, 2021, 14(11): 3010. DOI: 10.3390/ma14113010.
24. Wróblewska A, Szermer-Olearnik B, Szczygieł A, et al. Macrophages as carriers of boron carbide nanoparticles dedicated to boron neutron capture therapy. Journal of Nanobiotechnology, 2024, 22(1): 183. DOI: 10.1186/s12951-024-02397-5.
25. Demichelis M P, Sommi P, Romanini N, et al. Coupling adoptive cell therapy with boron neutron capture therapy: using functional tumor-infiltrating lymphocytes for tumor delivery of boron carbide nanoparticles. ACS Nano, 2025, 19(50): 42158-42174. DOI: 10.1021/acsnano.5c12640.
26. Bai J, Shu D, Geng C, et al. Sensitive organelles of U251 MG glioblastomas to boron neutron capture therapy. International Journal of Radiation Biology, 2025, 101(6): 598-606. DOI: 10.1080/09553002.2025.2473978.
27. Bennett B D, Mumford-Zisk J, Coderre J A, et al. Subcellular localization of p-boronophenylalanine-delivered boron-10 in the rat 9L gliosarcoma: cryogenic preparation in vitro and in vivo. Radiation Research, 1994, 140(1): 72-78.
28. Aldossari S, McMahon G, Lockyer N P, et al. Microdistribution and quantification of the boron neutron capture therapy drug BPA in primary cell cultures of human glioblastoma tumour by NanoSIMS. Analyst, 2019, 144(21): 6214-6224. DOI: 10.1039/c9an01336a.
29. Haselsberger K, Radner H, Gössler W, et al. Subcellular boron-10 localization in glioblastoma for boron neutron capture therapy with Na2B12H11SH. Journal of Neurosurgery, 1994, 81(5): 741-744. DOI: 10.3171/jns.1994.81.5.0741.
30. Otersen B, Haritz D, Grochulla F, et al. Binding and distribution of Na2B12H11SH on cellular and subcellular level in tumor tissue of glioma patients in boron neutron capture therapy. Journal of Neuro-Oncology, 1997, 33(1-2): 131-139. DOI: 10.1023/a:1005789802603.
31. Nguyen T, Brownell G L, Holden S A, et al. Intracellular distribution of various boron compounds for use in boron neutron capture therapy. Biochemical Pharmacology, 1993, 45(1): 147-155. DOI: 10.1016/0006-2952(93)90387-c.
32. Michel J, Sauerwein W, Wittig A, et al. Subcellular localization of boron in cultured melanoma cells by electron energy-loss spectroscopy of freeze-dried cryosections. Journal of Microscopy, 2003, 210(Pt 1): 25-34. DOI: 10.1046/j.1365-2818.2003.01172.x.
33. Chandra S, Barth R F, Haider S A, et al. Biodistribution and subcellular localization of an unnatural boron-containing amino acid (cis-ABCPC) by imaging secondary ion mass spectrometry for neutron capture therapy of melanomas and gliomas. PLoS One, 2013, 8(9): e75377. DOI: 10.1371/journal.pone.0075377.
34. Wittig A, Michel J, Moss R L, et al. Boron analysis and boron imaging in biological materials for boron neutron capture therapy (BNCT). Critical Reviews in Oncology/Hematology, 2008, 68(1): 66-90. DOI: 10.1016/j.critrevonc.2008.03.004.
35. Kalend A M, Bloomer W D, Epperly M W. Dosimetric consequences of 10B(n,α)7Li reaction occurring at the cellular membrane. International Journal of Radiation Oncology, Biology, Physics, 1995, 31(1): 171-178. DOI: 10.1016/0360-3016(94)00355-o.
36. Ceberg C P, Persson A, Brun A, et al. A stochastic model for subcellular dosimetry in boron neutron capture therapy. Physics in Medicine and Biology, 1995, 40(11): 1819-1830. DOI: 10.1088/0031-9155/40/11/004.
37. Solares G R, Zamenhof R G. A novel approach to the microdosimetry of neutron capture therapy. Part I. High-resolution quantitative autoradiography applied to microdosimetry in neutron capture therapy. Radiation Research, 1995, 144(1): 50-58.
38. Li M, Geng C, Han Y, et al. Incorporating boron distribution variations in microdosimetric kinetic model-based relative biological effectiveness calculations for boron neutron capture therapy. Radiation Protection Dosimetry, 2024, 200(14): 1319-1328. DOI: 10.1093/rpd/ncae158.
39. Mao H, Zhang H, Luo Y, et al. Primary study of the relative and compound biological effectiveness model for boron neutron capture therapy based on nanodosimetry. Medical Physics, 2024, 51(4): 3076-3092. DOI: 10.1002/mp.16998.
40. Marcaccio B, Portu A M, Santa Cruz G A, et al. Unraveling the role of boron microdistribution in BNCT dosimetry of glioblastoma multiforme: combined theoretical and experimental insights. Physics in Medicine and Biology, 2026, 71(8). DOI: 10.1088/1361-6560/ae54fd.
41. Smith D R, Chandra S, Barth R F, et al. Quantitative imaging and microlocalization of boron-10 in brain tumors and infiltrating tumor cells by SIMS ion microscopy: relevance to neutron capture therapy. Cancer Research, 2001, 61(22): 8179-8187.
42. Ono K, Masunaga S, Kinashi Y, et al. Radiobiological evidence suggesting heterogeneous microdistribution of boron compounds in tumors: its relation to quiescent cell population and tumor cure in neutron capture therapy. International Journal of Radiation Oncology, Biology, Physics, 1996, 34(5): 1081-1086. DOI: 10.1016/0360-3016(95)02180-9.
43. Portu A, Molinari A J, Thorp S I, et al. Neutron autoradiography to study boron compound microdistribution in an oral cancer model. International Journal of Radiation Biology, 2015, 91(4): 329-335. DOI: 10.3109/09553002.2014.995381.
44. Fang H, Zheng L, Tian J, et al. Multimodal mass spectrometry imaging with a metal-based alignment tool enables targeted single-cell boronophenylalanine uptake and metabolic profiling in glioblastoma tumors. Analytical Chemistry, 2025, 97(49): 27122-27132. DOI: 10.1021/acs.analchem.5c04402.
45. Mortensen M W, Sørensen P G, Björkdahl O, et al. Preparation and characterization of boron carbide nanoparticles for use as a novel agent in T cell-guided boron neutron capture therapy. Applied Radiation and Isotopes, 2006, 64(3): 315-324. DOI: 10.1016/j.apradiso.2005.08.003.
46. Mortensen M W, Kahns L, Hansen T, et al. Next generation adoptive immunotherapy—human T cells as carriers of therapeutic nanoparticles. Journal of Nanoscience and Nanotechnology, 2007, 7(12): 4575-4580.
47. Tanaka H, Sakurai Y, Suzuki M, et al. Development of a simple and rapid method of precisely identifying the position of 10B atoms in tissue: an improvement in standard alpha autoradiography. Journal of Radiation Research, 2014, 55(2): 373-380. DOI: 10.1093/jrr/rrt110.
48. Postuma I, Sommi P, Vitali A, et al. Colocalization of tracks from boron neutron capture reactions and images of isolated cells. Applied Radiation and Isotopes, 2021, 167: 109353. DOI: 10.1016/j.apradiso.2020.109353.
49. Reifschneider O, Schütz C L, Brochhausen C, et al. Quantitative bioimaging of p-boronophenylalanine in thin liver tissue sections as a tool for treatment planning in boron neutron capture therapy. Analytical and Bioanalytical Chemistry, 2015, 407(9): 2365-2371. DOI: 10.1007/s00216-014-8012-4.
50. Endo K, Yamamoto T, Shibata Y, et al. Demonstration of inter- and intracellular distribution of boron and gadolinium using micro-proton-induced X-ray emission (micro-PIXE). Oncology Research, 2006, 16(2): 57-65. DOI: 10.3727/000000006783981198.
51. Bench G, Grant P G, Ueda D L, et al. Assessment of proton microbeam analysis of 11B for quantitative microdistribution analysis of boronated neutron capture agents in biological tissues. Radiation Research, 2003, 160(6): 667-676. DOI: 10.1667/rr3085.
52. Dai Q, Yang Q, Bao X, et al. The development of boron analysis and imaging in boron neutron capture therapy (BNCT). Molecular Pharmaceutics, 2022, 19(2): 363-377. DOI: 10.1021/acs.molpharmaceut.1c00810.

---

*撰写：ClawsGO Science Agent*
