## Abstract

固态锂金属电池以只导 Li⁺ 的固体电解质替代可燃液态电解质，试图同时提升能量密度、快充能力与安全性。其核心瓶颈已从体相离子电导率转移到界面，稳定的界面相必须同时阻断电子并快速传导 Li⁺，否则分解持续进行，而高剪切模量并不能阻止锂丝沿缺陷楔入扩展 [1][2][3]。这一约束改变了材料选择与证据判读，硫化物、卤化物、氧化物与聚合物各自以电导率、稳定性或可加工性换取另两项，界面电阻、临界电流密度和容量保持率又只有在固定面容量、电解质厚度、锂过量与堆压后才具备电芯含义 [4]。本文依次梳理离子输运家族与结构权衡，按产物电子电导率区分界面类型，评述负极中间层、合金负极与锂丝穿透力学，并把结论延伸到正极包覆、电芯级能量密度、安全性与跨实验室复现，最后讨论卤化物、高熵体系与可计算发现。证据显示离子输运差距已基本闭合，硫化物与卤化物在冷压态可达毫西量级 [5][6]，但界面电子阻断与低堆压全电池仍是薄弱环节 [7]。现有界面策略多来自单组演示，中间层消耗率、成本与长循环失效判据鲜有量化，跨实验室电芯性能分散显著 [8]。因此本综述的结论更适合作为界面设计与验收准则，尚不足以支撑器件级技术路线的确定性选择。

## 1. 从液态锂金属的效率天花板到固态界面命题

电动汽车的续航与快充、电网级储能对成本与寿命的要求，共同把电池推向同一个方向：在有限的质量和体积里装入更多可逆电荷，同时把可燃组分降到最低。过去三十年最成功的答案是石墨负极配液态碳酸酯电解质。石墨每六个碳原子只容纳一个锂，理论比容量停留在 372 mAh g⁻¹，使这类电池的能量密度在约 300 Wh kg⁻¹ 附近趋于饱和 [9][10]。同一套电解质还带来第二个边界，有机溶剂本身可燃，在滥用条件下成为热失控的燃料 [11][12]。直接改用金属锂可以绕开容量限制，其理论比容量为 3860 mAh g⁻¹，电位为 −3.04 V（vs SHE）[9]。但液态体系在金属锂上留下的空间很小：几乎所有的液态电解质在如此低的电位下都热力学不稳定，而它们又无法像在石墨上那样形成完全保护性的固体电解质界面（solid electrolyte interphase, SEI），活性锂、溶剂与锂盐因此持续被消耗 [13]。结果是容量保持 80% 至 90% 并循环 1000 次以上需要库仑效率高于 99.95%、很可能高于 99.99%，而据 2021 年的系统统计，液态电解质中尚无电解质能把锂库仑效率持续维持在 99.9% 以上并循环 1000 次 [13]。能量密度与可逆性这两个约束，在液态电解质里是同一枚硬币的两面。

固态电解质被提出，正是为了让这两个约束同时松动。它的工作方式很直观：把液态的锂盐溶液换成只导通 Li⁺ 的固体，阴离子和电子被挡在外侧，于是充放电过程中不出现反离子堆积，浓差极化消失，迁移数接近 1 而不是液态体系中常见的低于 0.5 [14][1]。这一性质直接支持快充。加上它在室温下不可燃、无泄漏，且是剪切模量以吉帕计的固体，人们预期它还能在物理上阻断锂丝穿透，并把电极与电解质之间的持续分解限制在一次性的钝化反应内 [15][16]。不可燃、机械隔离与单离子传导，这三重承诺构成了固态电池的吸引力，也构成了本领域此后二十年反复检验的对象。

真实器件对这些承诺给出的答案并不一致。固体不能像液体那样渗入多孔电极，接触只发生在表面真正贴合之处，界面阻抗与有效载流面积因此成为独立于体相电导率的问题 [17][2]。机械隔离这条承诺更早失效：锂丝能够穿透单晶、致密与多晶陶瓷，这些电解质的临界电流密度普遍低于液态体系，而提高模量并未带来改善 [15][18][19][3]。安全性同样取决于配对对象而非电解质本身，硫化物与脱锂的高镍层状正极反应放出的热量远高于液态电解质 [20]，某些氧化物与锂的反应产物甚至可在手套箱中受热至 200 °C 即起火，提示固态电池的安全性可能长期被高估 [21]。于是核心矛盾从“体相电导率不够”转移到界面：界面处的化学稳定性、电子输运与力学损伤，共同决定了电池能否循环。

本文沿这条线索展开。先建立离子输运的家族谱系与结构权衡，再把界面稳定性从“是否分解”推进到“分解产物是否电子导通”，随后按设计逻辑梳理负极界面策略与锂丝穿透力学，最后把结论翻译到正极界面、电芯级能量密度与安全性、跨实验室复现性，并以卤化物、高熵体系与可计算发现收束。

## 2. 固态电解质的三重承诺与被证伪的机械前提

固态电解质的吸引力可以拆成三个可检验的承诺：只有 Li⁺ 迁移、电解质本身不燃、以及靠吉帕级剪切模量在物理上挡住锂丝。第一项承诺有清晰的机制基础。液态电解质中阴阳离子同时迁移，阴离子迁移数越大，阳极侧的阳离子耗尽越快，而 Sand 时间与阴离子迁移数的平方成反比，耗尽一旦发生，剩下的路径只有枝晶生长 [22]。把阴离子锚定在骨架上的单离子导体在原理上取消这条通道，其迁移数接近 1，液态碳酸酯电解质则通常落在 0.2 到 0.5 [23][1]。浓差极化消失意味着同等电导率下可承受更高电流，这构成固态电解质同时提高能量密度与快充能力的逻辑起点，叠加不燃与高模量之后，就有了“一次解决安全与能量密度”的说法 [24][1]。

要理解后文的家族差异，需先分清两套输运机制。晶体中的 Li⁺ 跳到相邻空位或间隙位，表观活化能是迁移能与缺陷形成能一半之和，因此存在两条彼此独立的改善路径：压低谷位间的跳跃势垒，或提高可动载流子浓度 [23]。银汞矿走前一条，Li⁺ 部分占据两类位点并形成共面连接的笼状通道，活化能落在 0.2 到 0.3 eV [23]。非晶化走后一条，LiPON 的缺陷形成焓比晶态磷酸锂低约一个数量级，代价是失去长程有序 [25]。聚合物不属于这个框架：Li⁺ 被醚氧配位，迁移必须等待链段弛豫腾出配位环境，电导率随温度服从 VTF 而非 Arrhenius 关系 [17][26]。这种耦合把室温电导率压在 10⁻⁵ S cm⁻¹ 以下，并使 10⁻⁴ S cm⁻¹ 的天花板维持了四十年 [27][28]。同一条耦合让阴离子随链段自由移动，迁移数回落到 0.2 到 0.5 [27]，第一项承诺在聚合物里其实并未兑现。这些数值各自取自特定的压制状态与测量协议，横比之前需要统一口径，具体边界见本节专栏。

界面的关键问题从“是否分解”变成“分解产物导不导电子”。电子绝缘的界面相把锂的电化学势在几纳米内压回电解质的稳定区间，反应自限，电解质的消耗停在一次钝化上。产物同时导离子与电子时，还原随界面层增厚持续推进，直到电解质被耗尽 [1][2][12]。这一判据如何细分成可操作的门类、哪些硫化物的产物导电、包覆层怎样改写窗口，由界面稳定性一节从产物电子电导率出发逐一给出 [1][29]。

第三项承诺最直接被否证。线性稳定性分析给出的判据是电解质剪切模量高于锂的两倍左右，约 10 GPa 量级 [2][30]。硫化玻璃 LPS 的 8.3 GPa 刚达线，石榴石 LLZO 的 61 GPa 超出十倍以上，两者都在低于预期的电流密度下被锂丝贯穿 [3]。更硬并没有换来更耐穿透，因为锂丝沿表面缺陷以裂纹扩展的方式前进。锂先填满表面微裂纹，继续沉积时在裂纹尖端建立压力，按脆性断裂的方式推进裂纹 [3]。石榴石单晶也挡不住这条路径。据一篇力学综述转引的单晶实验，两毫米厚的 LLZO 单晶在 10 mA cm⁻² 下 37 秒即短路 [31]。对单晶 LLZTO 的直接沉积实验独立显示了同一机制，1 mA cm⁻² 下沉积至短路后裂纹清晰可见，样品磨掉一半厚度后裂纹仍在，暗区是填入裂纹的锂金属 [3]。控制变量因此落在缺陷分布上。这项否证改变了此后研究的方向：既然把材料做得更硬不解决问题，资源便转向界面处实际发生了什么。

另外两项承诺同样需要条件化。固-固接触只发生在真正贴合的微区，空气暴露的石榴石表面被 LiOH 与 Li₂CO₃ 覆盖而不被锂润湿，装配态界面电阻可达 10³ Ω cm² 量级，需靠氧化物或合金润湿层才能降到个位数 [32][33][34]。不燃性属于电解质而不属于电芯。同一电解质与脱锂高镍层状正极反应放出的热量可高于液态电解质 [20]，而同一 Li₆PS₅Cl 与不同正极配对会给出相反的燃烧结论 [35]。三项承诺因此更宜读作三个条件句。迁移数接近 1 只消去浓差极化，不保证不短路。能否长期循环取决于界面相是否电子绝缘。不燃只在指定配对下成立。第三项条件的失败把问题交回界面，剩下的具体问题是找到既能快速输运 Li⁺、又能让分解产物保持电子绝缘的结构 [1]。

> **专栏 1. 读表须知：电导率、活化能与电化学窗口的可比性边界**
>
> 后文的家族对比表沿用文献报告值，而这些数值并不处在同一口径上，直接横比会得到虚假的排序。
>
> - 电导率须区分体相与总电导：LATP 的晶粒电导率为 2 mS cm⁻¹，晶界只有 0.7 µS cm⁻¹，总电导率因此由晶界决定 [36]。
> - 同一材料在冷压与烧结状态下可以差一倍以上，Li₆.₇Si₀.₇Sb₀.₃S₅I 冷压为 14.8 mS cm⁻¹、烧结为 24 mS cm⁻¹，差别来自晶界接触 [5]。
> - 循环伏安给出的窗口常被高估，0 至 5 V 的 LGPS 与 0 至 9 V 的 LLZO 在化学上都站不住脚，因为平面电极上生成 10 nm 厚的钝化层只对应约 0.3 µA cm⁻² 的电流，低于常规检出水平 [1]。
> - 实验室间分散本身很大，同一批银汞矿样品的总电导率为 1.3 至 5.8 mS cm⁻¹（相对标准差 35% 至 50%），活化能跨 198 至 326 meV [37]。

## 3. 离子输运的家族谱系与结构权衡

固态电解质按输运骨架而不是按化学式分类，最能解释它们之间的性能差异。晶体家族把 Li⁺ 安置在阴离子刚性骨架的空隙里，迁移是缺陷跳跃，表观活化能是跳跃能与缺陷形成能一半之和 [38]。改善因此只有两条路：压低谷位间的跳跃势垒，或提高可动载流子浓度 [25]。聚合物把 Li⁺ 交给链上的配位原子携带，迁移必须先等到链段弛豫。这两条路的分野决定了此后所有的取舍。

银汞矿说明无序本身如何转化为迁移率。Li₆PS₅Cl 与 Li₆PS₅Br 允许卤素部分占据 4c 位，S²⁻/X⁻ 亚晶格因此无序，而 Li₆PS₅I 因 I⁻ 半径过大几乎不混合、保持阴离子有序，电导率随之低几个数量级 [5][23][39]。机制不在无序这一名义上。无序改变了笼内阴离子的电荷分布，使 Li⁺ 密度变得弥散、笼与笼之间的连接更通畅，中子衍射得到的 Li⁺ 分布离笼心距离与电导率同向变化 [5]。最佳占据比例本身仍有争议，机器学习势的分子动力学给出约四分之一的最优点，理由是笼间与笼内跳跃此消彼长，而较早的第一性原理工作给出另一种分布，目前没有实验能判定 [39]。LGPS 型纠正了另一个直觉，沿 c 轴的通道势垒最低，宏观输运却依赖 ab 面向相邻通道的穿越，计算给出的整体势垒落在两个方向之间 [40]。真正一维的导体在宏观尺度上会被堵塞缺陷截断，把“一维快通道”当作设计目标会误判材料 [40]。

硫化物还留下一个此后反复出现的教训：测得的总电导率属于颗粒与压制状态，不属于晶体。Li₇P₃S₁₁ 的计算体相电导率远高于实测值，冷压、放电等离子烧结与使颗粒融合的热处理依次抬升实测值，晶界半圆也随之消失 [41][42]。银汞矿冷压与烧结之别、以及只在低温才分辨出的晶界电阻，是同一现象的另一例 [5][43]。下表标注测量状态，正是为了避免把这些数字读成同一口径下的排序。

氧化物用三种方式对付晶界。石榴石的做法是把 Li 位点搞乱，四方相的 Li 与空位长程有序，电导率比立方相低一到两个数量级，少量 Al 或 Ta 掺杂破坏这种有序并引入空位，把电导率提高约两个数量级、同时降低活化能 [21][23][17]。剩下的限制在晶界化学，Al、Ta、La 在常规烧结中偏析到晶界，局部贫 Li 形成空间电荷层，晶界带隙低于体相、电子电导率约高一个数量级，既抬高晶界电阻，也为锂成核提供位点 [44]。NASICON 的限制更彻底，LATP 的晶粒与晶界电导率相差三个数量级以上，总活化能几乎完全由晶界决定，剩下的杠杆只有晶粒与晶界宽度之比和晶界 Li 浓度 [36]。LiPON 索性取消晶界，非晶化把一部分 Li 放到不稳定位点，缺陷形成焓比晶态低一个数量级，桥氮使磷酸单元缩合并降低迁移焓，因此它既无晶界电阻也几乎不被锂丝穿透 [25][45]，代价是电导率停留在微西量级、依赖微米级厚度补偿，并且只能用真空沉积制备 [25]。

卤化物的输运逻辑与硫化物不同。硫化物依靠类 bcc 阴离子排列提供的面共享四面体通道，卤化物的阴离子是密堆的，Li⁺ 经八面体与四面体间隙位跳跃，紧邻 M³⁺ 的四面体位又被库仑排斥堵住，所以电导率排序主要跟随阴离子堆垛，ccp 单斜结构高于 hcp 的六方与正交结构 [6][46][47]。近年的跃升来自阴离子自身的集体运动与骨架柔性，混合卤素或引入高价阳离子压低阴离子重取向势垒，室温电导率由此进入毫西量级 [48][49]。它的另一项优势在加工而不在电导率，冷压态即可导电且几乎看不到额外的晶间电阻，这正是氧化物用高温烧结换取的性质 [6]。

聚合物属于另一套物理。Li⁺ 被醚氧配位，跳跃要等链段弛豫腾出配位环境，电导率服从 VTF 而非 Arrhenius 关系，室温水平因此被压得很低，迁移数也回落到远低于 1 [27][17][32]。复合体系的最大增益不来自抑制结晶，纳米线填料把电导率提高三个数量级而基体结晶度基本未变，增益来自填料表面连成的逾渗网络 [50]。铜配位纤维素把 Li⁺ 跳跃与链段运动解耦后，同时得到高电导率、高迁移数与 Arrhenius 行为 [27]，说明约束聚合物的是这种耦合，而不是化学本身。

把家族并排之后浮现的是三角关系，而不是排行榜。硫化物与卤化物用电导率和冷压可加工性换取较窄的稳定性，氧化物用稳定性换取烧结温度与薄膜化难度 [51][52]。成本再叠加一层，Li₂S 的价格使硫化物很难降到每公斤 50 美元的门槛之下，稀土氯化物的价格更高，而锆基氧氯化物能在满足电导率的同时远低于该门槛 [53][54]。可加工性也已独立成一项属性，同一压制压力下的冷压相对密度在家族之间差别明显，所需压制压力又与电池运行所需的堆压直接相连 [53][55]。电导率这一侧的差距基本闭合，硫化物与卤化物在冷压态即可达到或超过液态电解质，氧化物的代价转移到加工，聚合物暴露的是耦合。接下来要问的因此不是能否导得快，而是导得快的材料与电极接触之后会发生什么。

**表 1. 固态电解质家族基线：输运机制、测量状态与结构性代价**

| 家族（代表组成） | 室温电导率（测量状态） | 活化能 | 输运机制与限速环节 | 电化学窗口 | 加工与致密化 | 原料成本 |
| --- | --- | --- | --- | --- | --- | --- |
| 银汞矿（Li₆PS₅Cl、Li₆PS₅Br、Li₆PS₅I） | 0.46 至 5 mS cm⁻¹（冷压），热压致密后约 20 mS cm⁻¹ [5][43] | 0.2 至 0.3 eV [23] | S²⁻/X⁻ 亚晶格无序使 Li⁺ 密度弥散、笼间连通改善 [5] | 实测 CV 0 至 7 V，被高估 [23] | 冷压 92% 至 93% 相对密度，更高密度需烧结 [55] | Li₂S 约 US$654/kg，材料成本 ≥US$196/kg [53] |
| LGPS 型（Li₁₀GeP₂S₁₂、Li₉.₅₄Si₁.₇₄P₁.₄₄S₁₁.₇Cl₀.₃） | 12 至 27 mS cm⁻¹（冷压、单晶）[40][2] | 0.21 eV 计算，0.24 eV 实测 [40] | c 轴一维通道加 ab 面穿越，交叉跳跃维持宏观电导 [40][56] | 本征窗口窄，CV 值不可用（见下节） | 软，冷压成型 | Ge 昂贵，Si、Sn 体系降本 |
| 硫代磷酸盐（Li₇P₃S₁₁） | 冷压 1.3、放电等离子烧结 11.6、热处理融合 17 mS cm⁻¹ [41][42] | 体相约 0.29 eV [42] | 晶界限速，体相计算值 57 mS cm⁻¹ [41] | 与 LiFePO₄、LiMn₂O₄ 形成钝化界面 [41] | 热处理可消除晶界半圆 [42] | P、S 廉价，成本由 Li₂S 主导 |
| 石榴石（Al、Ta 掺杂 Li₇La₃Zr₂O₁₂） | 0.2 至 1 mS cm⁻¹（烧结，相对密度 97%）[33][17] | 0.34 至 0.35 eV（Al 掺杂立方相）[23][33] | 掺杂引入 Li 位点无序与空位，晶界偏析形成空间电荷层 [21][44] | 对锂的还原驱动力小（见下节） | 1000 至 1300 °C 烧结约 12 h [57] | La 中等，Zr 廉价 |
| NASICON（LATP、LAGP） | 总 0.1、晶粒 2 mS cm⁻¹、晶界 0.7 µS cm⁻¹ [36] | 总 399、晶粒 182、晶界 430 meV [36] | 晶界阻塞，总活化能由晶界主导 [36] | 氧化侧稳定至约 4.2 V，Ti⁴⁺ 还原约 2.17 V [52] | 800 °C 以上烧结，薄膜低一到两个数量级 [52] | Al、Ti 廉价 |
| LiPON | 2 至 3 µS cm⁻¹（溅射薄膜）[45] | 约 0.55 eV [45][58] | 非晶化降低缺陷形成焓，桥氮降低迁移焓，无晶界 [25] | 0 至 5.5 V（薄膜线性扫描）[58] | 仅真空沉积，膜厚约 1 µm [25] | 真空工艺成本高 |
| 卤化物（Li₃InCl₆、Li₃YCl₆、Li₂ZrCl₆、卤素混合体系） | 0.2 至 7.2 mS cm⁻¹（冷压、热压）[47]；卤素混合达 6.1 与 11 mS cm⁻¹ [48] | 0.2 至 0.4 eV [47][59] | 密堆阴离子骨架的八面体至四面体间隙跳跃，ccp 优于 hcp [6][46] | 含碳实测 0.65 至 4.25 V [59] | 冷压即超过 1 mS cm⁻¹，300 MPa 下 88.7% 相对密度 [6][53] | LiCl US$5.88/kg，Li₂ZrCl₆ 约 US$10.5/kg，稀土体系 US$380 至 US$9469/kg [54][53] |
| 聚合物（PEO-LiTFSI） | 室温低于 10⁻⁵ S cm⁻¹，上限 10⁻⁴ 仅高于室温 [27] | VTF 型，表观约 1 eV [27] | 链段弛豫耦合，迁移数 0.2 至 0.5 [27][32] | 低于 4 V（综述级，缺独立分解计算） | 溶液浇铸可制薄膜 | 低 |
| 复合与解耦（LLTO 纳米线/PAN、Cu²⁺-纤维素） | 2.4×10⁻⁴（纳米线逾渗）、1.5×10⁻³（解耦，迁移数 0.78）[50][27] | 解耦体系 0.19 eV [27] | 填料表面逾渗网络，或与链段运动解耦的跳跃 [50][27] | 解耦体系 4.5 V [27] | 可浇铸、可涂布 | 中低 |

注：电导率与活化能均取自各文献自行报告的状态，冷压、烧结与薄膜之间不能直接排序，口径差别已在前文讨论可比性时说明 [5][60]。聚合物的窗口只有综述级依据，表中据此标出而未与陶瓷同列 [32]。剪切模量不设为对照维度，因为高模量陶瓷同样被锂丝穿透。

## 4. 界面稳定性：从热力学分解到电子阻断

界面稳定性可以还原成一个电学问题。任何界面相都是串联在 Li⁺ 通路上的电阻，决定反应是否停止的是它对电子的导通程度，而不是这层电阻的大小。把锂的电化学势写成 μ_Li = μ̃(Li⁺) + μ̃(e⁻)，只要界面相几乎不导电子，μ̃(e⁻) 就会在几纳米内被耗尽，μ_Li 在抵达电解质本体之前已落入其稳定区间 [61]。据此，界面分为三类：不存在分解驱动力的 Type I，生成既导离子又导电子、反应因而持续的混合导体层（mixed ionic–electronic conducting interphase, MCI）的 Type II，以及生成电子绝缘而 Li⁺ 可通、因而自限的 Type III [1][2]。只有 Type I 与 Type III 支持长期循环，Type III 的离子电导率决定界面电阻有多大 [1]。

三类界面的判别力在同一族硫化物里最清楚。含 Ge、Si、Sn 的四价原子被还原为金属，界面层成为离子与电子电导率均在 10⁻⁷ S cm⁻¹ 以上的混合导体，一天内长到几微米，且生长由反应而非扩散控制 [29]。缺少这条还原通道的 LPSI 生成约 100 nm 厚、面比电阻 50 至 100 Ω cm² 的自限界面相，低到足以配合金属锂使用 [29]。判别变量因此是产物的电子电导率，“动力学稳定”这一标签本身不够用：首层反应快慢只决定初始消耗速率，产物是否导电子才决定若干年后还剩多少电解质。同一变量也解释了界面之外的漏电，隔膜残留的电子电导在两端化学势差驱动下造成可逆自放电，速率由化学势梯度与电子电导共同决定 [62]。

窗口预测的分歧来自路径假设。直接分解分析（direct decomposition, DDAM）假定电解质直接转变为热力学最稳定的产物，窗口取这些反应的自由能变号点。间接分解分析（indirect decomposition, IDAM）假定电解质先在自身结构内被（去）锂化形成亚稳相，窗口由这些相的氧化还原电位决定 [63]。谁占先取决于成核势垒：多元化合物成核势垒高，直接分解被阻滞，低势垒的（去）锂化通道成为实际路径 [63]。LLZO 的两套结果分别落在 0.02 至 2.91 V 与 −0.83 至 3.66 V，相差约 1 V，而极慢首次氧化实验把 LLZO 的氧化起点定在 3.54 V 以上、把 LAGP 的还原峰定在 2.31 至 2.4 V，支持间接路线 [64][65]。选择依据是直接分解产物是否导电子：LLZO 的还原产物含导电的 Zr₄O，间接通道被堵住，DDAM 的低端才成立，其氧化产物是 Li₂O₂、La₂Zr₂O₇ 一类绝缘相，氧化侧因此须改用 IDAM [64]。IDAM 也不总给出更宽的窗口，LLTO 的插层比直接分解更易发生，间接窗口反而更窄 [63]。

石榴石是这个框架下的真实例外，也最容易被过度外推。对 Li₇La₃Zr₂O₁₂ 与 Li₇La₃Ta₂O₁₂ 计算的拓扑插层电压约为 −1.0 V（vs Li⁺/Li），锂嵌入在热力学上根本不被驱动，这两个组成对锂的稳定属于热力学而非动力学 [66]。例外只属于 M 位为 Zr、Ta 的组成：LLNbO 的插层电压转为正值（约 0.07 V），接触熔锂后阻抗随时间与循环上升，说明它确实被还原 [1]，Ga 掺杂的 LLZO 同样与锂不相容，而 Ta 掺杂相对稳定 [44]。计算给出的 LLZO 还原驱动力仅约 20 meV/atom，这一量级小到可能不足以成核 [1]，却也意味着任何更易还原的阳离子进入晶格都会改写结论。

卤化物对锂的兼容性出现过方向相反的翻案，同样不能家族化。原位 XPS 与阻抗显示 Li₃InCl₆ 与 Li₃YCl₆ 在锂上生成持续增厚的界面，前者一小时即累积约 854 Ω 的总界面电阻，作者据此判定二者不能作隔膜 [67]。LaCl₃ 型 Li₀.₃₈₈Ta₀.₂₃₈La₀.₄₇₅Cl₃ 的界面阻抗升到 842.7 Ω cm² 后回落并稳定在约 610 Ω cm²，支持超过 5000 h 的锂对称循环，机制是 LiCl 梯度的自限钝化 [68]。两个结果描述的是不同组成：计算显示各 Li₃MCl₆ 对锂的分解能都在 200 meV/atom 以上，还原电位随 M 从 2.6 V（In）降至 0.7 至 0.9 V（Sc、Y、Er、Ho、Dy）[69]，而 LaCl₃ 型结构以互通的一维通道与 La 空位改变产物形貌。2026 年路线图仍把卤化物限制在 catholyte 位置，建议用更稳定的隔膜层避免与金属负极直接接触 [7]，对称电池中的软短路又可能伪装成锂稳定 [47]，故这一翻案须连同锂厚度与短路判据一起读。

正极侧的氧化通常比负极侧更苛刻，原因有两层。氧化把锂从电解质中抽走，产物是贫锂而高度氧化的物相，即使电子绝缘也往往离子不通，界面于是电学上自限、离子学上致命 [1]，硫化物在约 2.5 V 以上即按此方式氧化，Li₆PS₅Cl 先生成 LiCl 与 Li₃PS₄，进一步析出 P₂Sₓ 与单质硫 [5][61]。更麻烦的是正极复合物本身需要电子通路，碳添加剂与集流体恰好提供了让电解质持续处于该电位的电子路径，分解因此不只发生在与活性材料接触之处 [1][21]。包覆层是把界面窗口变成可加和项的尝试：Li₄Ti₅O₁₂、LiNbO₃、Li₃PO₄ 一类涂层自身窗口落在 0.7 至 1.7 V 到 3.7 至 4.2 V 之间且电子电导低，以前述同一钝化机制把硫化物的阳极极限从约 2 至 2.3 V 抬到约 4 V [61]，三元氟化物则在脱锂层状氧化物一侧保持稳定 [70]。判据由此写成一句：有效窗口等于本征窗口加界面窗口，而界面窗口由产物电子电导率、产物离子电导率与界面相自身在高电位下的稳定性三项共同决定。LiNbO₃ 与 LiTaO₃ 同硫化物之间仍存在大于 100 meV/atom 的混合驱动力，聚阴离子磷酸盐与硼酸盐在计算上更稳 [1]，说明包覆层必须和电解质一样接受这三项检验。

## 5. 负极界面稳定化：设计逻辑与耦合权衡

负极界面的各类方案并不构成一条时间线上的相互替代，它们各自在堵不同的漏。把失效拆开看，至少有四条彼此独立的通道：电解质与锂接触后按热力学分解，分解产物导电使反应不停，剥离时锂被抽走留下空洞造成接触损失，以及界面相本身脆断。任何一项干预若只关闭其中一条，其余三条仍在。按这个划分整理策略，比按年份整理更能看清每种方案的能力边界。

先看一件看似有效却无效的事。金属锂在氧化物与硫化物表面润湿性差，用 Au、Al、Sn 一类亲锂金属做润湿层能显著降低界面电阻与沉积过电位，这是最早普及的界面处理。但 10 nm 的 Au 层与裸 Li₃PS₄ 给出几乎相同的库仑效率，都在 86% 至 90% 之间，原因是 Au 锂化后形成的 Li₁₅Au₄ 与锂同电位且仍导电，接触改善只压低了极化，没有切断电解质被还原的通路 [12]。同一负对照在石榴石上重复出现，Au 中间层也未能提高 LLZO 的临界电流密度 [12]。据此可把两类功能分开书写：润湿负责降低实际界面过电位，电子阻断负责提高界面自身的耐受上限，二者不能互替 [71]。

原位 SEI 走的是第二条路。LiFSI 浸润的 Li₃PS₄ 在首次沉积时生成富 LiF 界面相，其电子绝缘性切断还原通路，而 LiF 表面更低的 Li⁺ 扩散势垒让沉积沿面铺展而不是沿尖端生长，总界面电阻却未见上升 [12]。代价出现在前几圈：首效低于未处理样品，需要活化才能翻转 [12]。这类方案只能同时做一件事，于是出现了把两种功能分层放置的设计，Ag 层负责润湿与锂扩散，LiF 层负责阻断电子，界面面比电阻从裸态的 254.5 Ω cm² 降到 5.8 Ω cm²，而单用 Ag 只降到 28.6 Ω cm² [72]。分层之所以有效，正是因为没有任何单一材料能同时把电子挡住、把 Li⁺ 送快、还把锂润湿好。

第三条设计轴是孔结构而不是化学。多孔疏锂骨架让锂在骨架与锂的界面上形核，并可逆地渗入孔内，从而把剥离时的空洞填回去，前提是骨架的电子电导适中、离子电导足够高、且孔隙率被精确配比 [73]。配比偏离即失效，碳纳米管含量升到一半时锂在整层内形核并最终短路 [73]。类似地，亲电试剂在硫化物表面自限还原形成的界面相，其还原电位高于电解质自身的氧化电位，因而在无外场条件下即可均匀成膜 [74]。两条路线都要求一个中间电导窗口，过高则漏电，过低则空洞。

合金负极换的是另一类解法。Li–Mg 靠提高锂自扩散与抗蠕变能力延缓空洞积累，但存在内点最优，少量 Mg 同时改善模量、硬度与黏附，过量则三者失衡，阻抗上升而界面接触退化 [75]。Li₀.₈Al 走得更远，它把工作电位抬到 0.35 V，高于 LGPS 的分解电位，使界面在热力学上不再有驱动力，裸锂在静置 12 h 内阻抗由约 32 Ω cm² 升到 1310 Ω cm²，而 Li₀.₈Al 只升到约 314 Ω cm² [76]。代价是 0.35 V 的电压损失与 74.95% 的体积变化，该工作报告的 541 Wh kg⁻¹ 只按硫与 Li₀.₈Al 的质量计算，不是电芯级数字 [76]。延性界面则提出一个与刚度不同的变量：Ag₂S 与 AgF 的韧脆比分别是 LiF 类盐的 3 倍与 10 倍，界面相在模量几乎不变的情况下获得了形变能力 [77]。

这些策略的短板因此多落在工程账上。中间层的厚度从 200 nm 到 90 µm 不等，厚度直接进入电芯的能量密度核算，却极少与性能增益一起报告 [72][73]。成本同样如此，Ag 与硝酸银类试剂不属于廉价原料 [77]。更关键的是，没有任何一项工作量化中间层在长循环中的消耗速率与失效判据，因此表中的循环时长衡量的是系统整体耐受性，不是中间层本身的寿命。读表还需注意 CCD 一列不可横向排序，因为各研究的锂厚度、堆压与面容量并不统一，而这三项恰恰决定测得值 [71]。最后一点涉及证据的独立性：表中 LiFSI 原位 SEI、LNI 多孔层、界面过电位判据与 SREI 四项出自同一研究谱系的连续工作 [12][73][71][74]，应读作一条技术路线的演进，而不是四次互相印证的复现。要让“电子阻断加 Li⁺ 导通”从判据变成准则，还需来自不同课题组的同协议对照，尤其是把中间层消耗与厚度代价一起计入。

**表 2. 负极界面策略：设计逻辑、界面电阻、耐受性与未量化的代价**

| 策略（体系） | 设计逻辑与针对的失效通道 | 界面电阻 | 临界电流密度（条件） | 循环与全电池表现 | 明确权衡 |
| --- | --- | --- | --- | --- | --- |
| Li₃N–LiF 复合层 | 高界面能二元盐加电子绝缘，靠 PTFE 冷压致密，阻断电子通路 | 总 178 Ω cm²（体相 155.2，两侧界面 15.3 与 12.9） | 3.0 mA cm⁻²（0.3 mAh cm⁻²，室温） | 1 mA cm⁻²/1 mAh cm⁻² 稳定 220 h；首效 11% 升至 99%（约第 150 圈） | Li₃N 在 0.45 V 以上分解，须外加 LPS 保护层；存在数十圈活化期 |
| LiFSI 原位 LiF 富集 SEI | 原位生成电子绝缘界面相，LiF 表面快扩散改变沉积形态 | 极化未升高，富 LiF 后接触电阻下降 | 0.7 升至 2 mA cm⁻² 以上 | 库仑效率 88% 升至 98% 以上 | 首效 72%，低于未处理样品的 86%；形貌与成分不均匀 |
| Ag/LiF 双层 | 亲锂层与电子阻断层解耦，分别处理接触与漏电 | 面比电阻 254.5 降至 5.8 Ω cm²（单用 Ag 为 28.6） | 3.1 mA cm⁻²（60 °C） | LFP 全电池 3000 圈以上，2C，库仑效率 99.96% | 需蒸镀工艺与 60 °C 工况；Ag 锂化后自身导电，阻断完全依赖 LiF |
| LNI–CNT 多孔疏锂层 | 疏锂骨架让锂在界面形核并可逆渗入孔隙，同时补回剥离空洞 | 90 µm 层厚，孔隙与电子电导需精配 | 4.0 mA cm⁻²/4.0 mAh cm⁻²（室温） | 全电池 350 圈保持 82.4%（60 °C，2.2 mAh cm⁻²） | 中间层厚；碳含量升至一半即在层内形核并短路 |
| SREI（亲电试剂自限还原） | 还原电位高于电解质氧化电位，无外场即均匀成膜并自限 | 界面电阻低，支持 2C 倍率 | 3.4 mA cm⁻²/3.4 mAh cm⁻² 以上 | 7.1 mAh cm⁻² 下 600 圈以上、库仑效率高于 99.9%（2.5 MPa） | 依赖液体试剂浸润工艺与 Li–1% Mg 负极配合 |
| Ag₂S/AgF 延性 SEI | 以韧性而非刚度抵抗断裂，界面相可形变并快速导锂 | SEI 阻抗随循环下降 | 17 至 19 mA cm⁻² | 5 mA cm⁻²/5 mAh cm⁻² 下 7100 h；−30 °C 下 7000 h；全电池 300 圈保持 88.0%（5C，N/P 2.43） | 模量几乎不变（13.4 与 13.9 GPa）；依赖 PVDF 基介电电解质与 AgNO₃ 添加 |
| Li–Mg 合金 | 提高锂自扩散与抗蠕变，减少空洞积累，不引入新界面相 | 低 Mg 时总阻抗与纯锂相当 | 1.2 升至 1.8 mA cm⁻²（1 at%） | 3 MPa 下 1150 h（1.5 at%）；全电池 300 圈保持 93.1%（1 at%） | 内点最优：3 至 10 at% 阻抗升 14% 至 44%，临界电流密度回落到 0.5 mA cm⁻² |
| Li₀.₈Al 合金 | 把工作电位抬到 0.35 V，高于 LGPS 分解电位，取消驱动力而非阻断通路 | 裸锂静置 12 h 内 31.88 升至 1310 Ω cm²；合金仅升至约 314 | 11 mA cm⁻² | 0.5 mA cm⁻²/0.5 mAh cm⁻² 下 2500 h | 损失约 0.35 V 电压；体积变化 74.95%；541 Wh kg⁻¹ 仅按硫与合金质量计算 |

注：各项的锂厚度、堆压与面容量并不统一，临界电流密度一列不可横向排序 [71]。LiFSI 原位 SEI、LNI 多孔层、界面过电位判据与 SREI 四项出自同一研究谱系的连续工作 [12][73][71][74]，不构成相互独立的复现。表中未含任何中间层消耗速率或成本随循环的量化数据。

## 6. 锂丝穿透力学与耐受性指标之争

穿透之所以不能靠硬度阻止，是因为锂走的是楔入路径而不是挤出路径。把剪切模量当作门槛，隐含假设是锂完全靠塑性流动被顶回原处，而实际过程是锂先进入材料既有的裂纹与孔洞，在尖端建立静水压力把材料劈开。同一块硫化物玻璃，未损伤表面上只长出锂沉积而不起裂，预裂过的表面上却不再有表面沉积，裂纹直接从损伤处向前扩展 [3]。缺陷的存在决定了锂去哪里，这一条足以解释为什么更硬的材料并没有更难被穿透。

穿透因此分成萌生与扩展两段，两段的控制量完全不同 [78]。萌生发生在亚表面孔洞：锂沿微裂纹渗入孔内，流入通量快于黏塑性流动把锂挤回表面的通量，孔内压力升到超过晶界局部断裂强度时起裂，判据是孔尺寸、孔间距，以及连接孔与界面的裂纹长度与宽度，而非体相断裂韧度 [79][78]。用断层扫描测得的孔几何配合微悬臂梁测得的局部强度，可以算出 Li₆PS₅Cl 的萌生临界电流约 1 mA cm⁻²，与实测区间同量级 [78]。扩展段由后端楔开完成，锂从裂纹后方把干裂纹顶开，控制量换成宏观断裂韧度、锂丝长度、电流密度、堆压与每半周期面容量 [78]。由此得到一个与直觉相反的设计含义：提高体相断裂韧度对萌生几乎无用，缩小孔径、拉开孔距、提高晶界强度才是萌生段的杠杆，而韧度只在扩展段起作用 [78]。

```mermaid
flowchart TD
    A[亚表面孔洞充锂] --> B{孔压是否超过<br/>局部晶界断裂强度}
    B -- 未超过 --> A
    B -- 超过 --> C[裂纹萌生]
    C --> D[后端楔开驱动扩展]
    D --> E[贯穿短路]
    F[剥离通量大于蠕变补充] --> G[界面空洞与接触损失]
    G --> H[局部电流密度升高]
    H --> A
    I[堆压升高] -.抑制扩展.-> D
    I -.加剧锂挤出.-> E
    J[相对密度升高] -.逾渗孔区加速.-> A
    J -.非逾渗区抑制.-> D
```

图 1. 锂丝穿透的两阶段流程，以及堆压与致密化在不同节点上的相反作用。萌生由亚表面孔洞充锂与局部晶界断裂强度共同决定 [78]，扩展由后端楔开驱动，依赖宏观断裂韧度、锂丝长度、电流密度与堆压 [78]。剥离通量超过蠕变补充时形成空洞，接触面积下降抬高局部电流密度，把失效反馈回萌生节点 [80][51]。堆压抑制扩展，同时在挤出通道上加速短路 [78][55]。相对密度在逾渗孔区加速、在非逾渗区抑制 [81][79]。

剥离把这条反馈接进图中。当剥离通量超过自扩散与蠕变补充之和，界面出现空洞，接触面积下降使局部电流密度抬高，下一轮沉积于是在平均电流低于沉积阈值的条件下也长出锂丝 [80][51]。这条反馈使两个半反应对外压提出相反要求：Li|Li₆PS₅Cl|Li 的临界剥离电流在 3 与 7 MPa 下分别为 0.2 与 1.0 mA cm⁻²，而沉积临界在两种压力下都是 2.0 mA cm⁻² [80]。把沉积与剥离分开测量后，升高压力确实降低可承受的沉积电流 [82]。扩展段同样不喜欢高压，在 4.0 mA cm⁻² 沉积、0.05 mA cm⁻² 剥离的条件下，7 MPa 的电池第 35 圈短路，而 0.1 MPa 的同型电池撑到 170 圈 [78]。堆压还有第三种失效方式：锂被从仍连通两端的孔隙挤穿整个电解质，在不通电的开路状态下短路，且电解质越薄越快 [55]。

致密化也只在某一区间内起保护作用。在孔网络仍连通两端电极的低密度区，提高密度缩小了可供锂填充的孔体积，短路反而更快 [81]。高密度端的收益是实在的，放电等离子烧结把 Li₆PS₅Cl 从 83% 提到 99% 相对密度，沉积临界电流从 1 升到 10 mA cm⁻² [79]。但同一次微观结构分析显示，致密化同时缩小孔径、减少孔密度、缩短并压窄裂纹，其中缩小孔径抬高临界值、减少孔密度则压低临界值，实测结果是前者占优 [79]。两套结论并不冲突，它们落在不同密度区间，只有在孔不再逾渗之后才汇合 [81][79]。

三种指标给出不同排序，是这张力学图像的直接后果。临界电流密度记录的是阶梯升流到短路的那一档，其值随电解质厚度、堆压、每半周期面容量与阶跃宽度改变，同一材料的报告值因此分散 [71][22]。用厚于 30 µm 的锂做对称电池时，软短路可以伪装成平稳的电压平台，把失效读成稳定 [22][83]。临界面容量改成恒流连续沉积，记录短路前通过的累积面容量，对低于临界电流密度的运行条件同样敏感：30 个电池在 0.6 至 3.0 mA cm⁻² 范围内全部短路，其中不少低于各自测得的临界值 [84]。临界面过电位把判据从器件短路点搬到界面过电位上，主张存在与几何无关的上限 [71]。前两者测的是装配与协议下的量，第三个假定了一个本征量，而这个假定目前只由提出方自己的数据支持，尚无独立协议的界面量测验证。全电池证据进一步提示装置本身已进入测量：正极面载量从 6.4 升至 51 mg cm⁻² 时，循环中的压力摆幅增大，测得的临界电流密度随之下降 [83][85]。因此任何耐受性数值若不连同锂厚度、堆压与每半周期面容量一起给出，被比较的就只是协议。

> **专栏 2. 枝晶耐受性指标的读法与比较准则**
>
> 这一领域的耐受性数值常被直接并排，而它们来自几套不同口径。判读时可依次问四个问题。
>
> - 它测的是短路点还是过电位。临界电流密度（critical current density, CCD）取阶梯升流至短路的那一档，临界面容量（threshold areal capacity）取恒流连续沉积至短路时通过的累积面容量，临界界面过电位（critical interphase overpotential, CIOP）取界面过电位的上限，三者回答的不是同一个问题 [84][71]。
> - 它是否与几何无关。CCD 与临界面容量都随电解质厚度、堆压和每半周期面容量改变，CIOP 主张与本征几何无关，但这一主张仍待独立验证 [71][22]。
> - 短路判据是否可靠。以厚锂对称电池配合只看电压骤降的判据，会把软短路读成稳定循环 [22][83]。
> - 复现状态如何。同一材料的 CCD 报告值分散，重复测量是必要而非可选的步骤 [71][84]。

## 7. 正极界面、电芯翻译与安全复现

正极界面比负极界面更难处理，因为固体电解质在复合正极里同时承担两个冲突角色：它要把 Li⁺ 送进活性材料，又须与活性材料、碳添加剂和集流体同时接触，而这三处都不在它的稳定区间内。分解因此沿三条可分离的通道发生。电化学氧化最先出现，硫化物在约 2.5 V 以上被抽走锂，产物贫锂、离子不通 [1]。互扩散与空间电荷紧随其后，Co 向硫化物一侧的扩散可达界面外 50 nm，硫化物中的 Li⁺ 因化学势差进入氧化物，在界面留下贫锂的高阻层 [21][86][51]。化学-机械接触损失最难修复，脱锂时层状氧化物晶格收缩，固体电解质无法像液体那样流入新生空隙，断开的接触没有任何材料可以补回 [87][88]。

包覆层的设计思想是一次关掉这三条通道，即插入一层电子绝缘而 Li⁺ 可通的第二电解质，让硫化物不直接面对正极的工作电位 [61][1]。这也解释了它为何在高压下由保护层变成消耗层。包覆层自身有氧化极限，电位越过该极限后，它从隔开反应的一方变成参与反应的一方，释放出的 Li 与 O 反过来去氧化硫化物。XAS 直接看到了这一步：浮动电位由 4.25 V 升到 4.55 V 时，LiNbO₃ 中的 Li 与 O 被释放，硫化物一侧出现 POₓ 与 SOₓ，而 Nb 始终保持 +5 价 [89]。包覆因此是一项随电位上升而加速的消耗，不是一次性投资。

同一化学的不同微结构给出不同结果。在把正极与电解质固定、只换包覆工艺的对照中，低温沉积的非晶 ALD Nb₂O₅ 在倍率与高压循环上优于溶液法多晶 LiNbO₃，原因被归于后者的微结构不均与针孔 [90]。针孔反过来暴露一个矛盾：缺陷处正是硫化物被氧化的热点，而复合正极又需要电子通路 [1]。空间电荷的贡献同样未定，它在清洁界面与贫锂条件下明显，在实用复合正极中难以与界面相和接触电阻分开 [32]。下表并排几条代表性结果，但各行的正极、电解质、温度与堆压并不相同，除同一研究内的对照外，不存在同协议排序。

**表 3. 正极包覆与中间层：工艺、首效、高压上限与失效模式**

| 包覆或中间层（工艺与厚度） | 正极 / 电解质 | 首效变化 | 界面电阻变化 | 高压上限与循环 | 失效模式或限制 |
| --- | --- | --- | --- | --- | --- |
| LiNb₀.₅Ta₀.₅O₃，湿化学包覆 10 nm | 单晶 NMC532 / LGPS | 54.5% 升至 85.8%（液态对照 86.1%） | 1400 Ω 降至 248 Ω | 4.3 V；C/3 下 500 圈后 88.6 mAh g⁻¹，未包覆 200 圈归零 | 与 LGPS 反应能 −0.08 eV/atom（未包覆 −0.38）；依赖包覆完整性 |
| 溶液法多晶 LiNbO₃，3 wt%，425 °C 退火 | 单晶 NMC532 / 硫化物 | 未单独报告 | 高于非晶 ALD 膜 | 4.3 与 4.7 V 下倍率均低于 ALD Nb₂O₅ | 多晶微结构不均与针孔；高温退火可能伴随 Nb 掺杂 |
| LiNbO₃，流动床包覆 2 至 10 nm | NCM523 / Li₆PS₅Cl | 未单独报告 | 1 Hz 实部随浮动电位上升 | 4.25 V、60 °C 浮动 120 h 保持 >99%；4.55 V 约 80% | 高压下自身释放 Li 与 O，硫化物侧生成 POₓ、SOₓ |
| 非晶 ALD Nb₂O₅，5 nm，175 °C 无退火 | 单晶 NMC532 / 硫化物（LTO 负极） | 4.3、4.5、4.7 V 下为 91.6%、90.6%、88.5%；未包覆为 82.8%、82.2%、79.8% | 循环后阻抗约为未包覆的 1/8.5 | 4.7 V 下 500 圈保持 99.4%，平均库仑效率 >99.95%，无颗粒内裂纹 | 需旋转床 ALD 保证无针孔；单组结果，60 °C、7 MPa |
| F-rich 转化层，4.3 V 电化学迁移为 F 掺杂 NMC | NMC811 / Li₆PS₅Cl（配 Mg₁₆Bi₈₄ 负极层） | 未单独报告 | 正极界面电阻降低 | 7.2 mAh cm⁻²（2.55 mA cm⁻²）；LiNiO₂ 体系 11.1 mAh cm⁻²，电芯级 310 Wh kg⁻¹（2.5 MPa） | 须与负极中间层配套；单组演示 |

注：除第 2 与第 4 行出自同一研究内的头对头比较外，各行正极、电解质、温度、堆压与测试协议均不同，不构成同协议横向排序。

把界面结果翻译成电芯级数字，要同时固定面容量、电解质厚度、锂过量与堆压，以及核算口径。以 NMC811 配卤化物电解质为例，面容量低于 1 mAh cm⁻² 时即使电解质与锂都极薄，电芯仍难越过 200 Wh kg⁻¹，而 4 mAh cm⁻² 配 30 µm 电解质与 40 µm 锂箔才对应 400 Wh kg⁻¹ 与约 980 Wh L⁻¹ [4]。电解质厚度是单项杠杆中最强的一项，从 600 µm 减到 40 µm 可把电芯由 170 Wh L⁻¹ 抬到 880 Wh L⁻¹ [91]。化学体系也改变投影，同为 500 Wh kg⁻¹ 的硫正极只给出约 650 Wh L⁻¹，因硫面容量高而体密度低 [47]。口径与压力必须同时给出：卷对卷干法 pouch 的 673 Wh L⁻¹ 是扣除封装的叠层值，并且需 25 MPa 堆压与 360 MPa 等静压致密化才成立 [91]。共卷压干法把操作压力降到 5 MPa，其叠层 pouch 在 30 °C 下给出 310 Wh kg⁻¹ 与 805 Wh L⁻¹ [92]。F-rich 正极的 LiNiO₂/Li₆PS₅Cl/Li 体系（11.1 mAh cm⁻²）在 2.5 MPa 下报告电芯级 310 Wh kg⁻¹，而同一工作中的 NMC811 电池只有约 200 Wh kg⁻¹ [93]。压力还会随面容量自行变化，正极面载量越高，体积变化造成的压力摆幅越大，测得的全电池临界电流密度随之下降 [83][85]。缺压力与重复次数的 Wh kg⁻¹ 无法判断测的是材料还是装置。

安全性从材料性质变成配对性质。与金属锂反应时，五种硫化物的起始放热温度给出明确排序，Li₆PS₅Cl 位于最稳定一端 [94]。与脱锂高镍层状正极反应时放热量比液态电解质高约九倍，玻璃陶瓷型硫化物在约 200 °C 直接与正极释放的 O₂ 反应并放出 SO₂，结晶型在 200 °C 对 O₂ 尚稳，但会与正极分解产物发生固-固反应 [20]。配对效应足以翻转结论：同一 Li₆PS₅Cl 包裹的 NMC811 在 150 °C 剧烈燃烧，包裹的 LFP 在 350 °C 以下不燃，差别来自磷酸根中较强的 P-O 键 [35]。氧化物也有反例，LAGP 与锂的界面相在手套箱内 200 °C 即起火 [21]。不燃电解质因此不构成安全证据，安全须由整电芯滥用测试给出 [32]。

复现性更直接地否定单个纪录的可外推性。21 个课题组使用同一批商用材料与同一电化学协议、各用自己的装配工艺，0.1 C 首次放电比容量落在 21 至 143 mAh g⁻¹，仅四个组的中位误差在 10% 以内 [8]。电导率可复现而电芯性能不可复现，已在另一项圆桌测试中被单独指出，原因是扣式电池限制了可施加的压力 [95]，同一批次内的复合正极混合质量差异也足以改变实测容量 [96]。两项圆桌检验与前面的电芯核算指向同一件事。缺压力与重复次数的 Wh kg⁻¹ 无法判读，缺配对条件的燃烧结论同样无法判读，正极界面与电芯级的数字因此只在一个实验室内可比。把这些口径收进同一份验收清单，是让它们跨实验室可比的前提。

## 8. 前沿轨迹：卤化物、高熵与可计算发现

卤化物的位置变化最能说明前沿的性质：它要解决的问题从“能否导得快”变成“能否被制造并装配到负极一侧”。卤化物的本征优势在氧化侧，对未包覆的 4 V 级正极即可工作，代价在还原侧，多数金属卤化物在锂电位下被还原，早期电芯因此普遍做成卤化物正极电解质加硫化物隔膜的双层结构，等于解决一个界面时造出另一个界面 [32][67]。改变轨迹的是合成化学。卤化物此前被认为不能接触水，因为 MCl₃ 遇水水解，铵辅助路线先形成 (NH₄)₃[MCl₆] 中间体抑制水解，再经热处理得到 Li₃YCl₆、Li₃ScCl₆、Li₃YBr₆ 与 Li₃ErCl₆ [59]。水介导路线利用 Li₃InCl₆ 与水合物之间的可逆转化获得耐湿性 [97]，机械化学、共熔与湿化学三条路线现已并存，公斤级 Li₃InCl₆ 已经实现 [47]。工艺同时是性质变量：机械化学合成的 Li₃YCl₆ 依靠堆垛层错降低迁移势垒，而层错在低至 60 °C 即部分消失、电导率随之下降 [60]，“提高结晶度”因此不是可以统一推广的优化方向。

把卤化物推向隔膜位置的是界面而非电导率。LaCl₃ 型组成借一维大通道与 La 空位形成三维迁移网络 [68]，其界面阻抗升至峰值后回落并稳定，与 Li₃InCl₆ 和 Li₃ScCl₆ 的持续上升相反 [68]，深度分辨 XPS 把差别归于金属中心的还原比例 [68]。这仍是一个组成在一个课题组的演示：2026 年路线图在记录卤化物进展的同时，仍把“作独立隔膜须改善负极稳定性并把金属中心固定在非晶混合阴离子基体中”写成待办 [7]，同一结构的 LnCl₃ 系列只到“提示可扩展”的程度 [68]。

高熵与氧卤化物常被并列为“无序带来快输运”，两者的机制其实不同。高熵的原始论证是位能分布：多阳离子共享同一晶位造成键长涨落，使碱金属位能重叠并形成低势垒逾渗通道，在固定碱金属含量下电导率提高数个数量级 [98]。卤化物中的 ⁷Li 核磁共振给出对应的微观证据，Li₃InCl₆ 有两个可分辨的跳跃过程，高熵组成只剩一个，跨层与层内跳跃趋于同步 [46]。这条规则的边界由合成而非理论划定：原始工作报告五种等摩尔 M⁴⁺ 的 NASICON 无法合成、三种等摩尔 M⁶⁺ 的石榴石不能得到纯相 [98]，成功的高熵氧化物绝对值仍只在 10⁻⁶ 至 10⁻⁵ S cm⁻¹ [98]，而不做异价取代的高熵卤化物电导率仅略低，说明增益并非主要来自空位浓度 [46]。把体积与化学分开的计算支持几何解释：晶胞体积改变 5% 即使电导率约变一倍，化学组成主要经八面体收缩在体积收缩时仍为 Li 让出空间 [99]。氧卤化物走的是非晶化：导电最优组成的非晶含量达 89.5%，非晶含量升高时电导率倍增、活化能下降 [100]，两相共存本身并不足够 [53]，而 300 °C 退火 5 h 即使电导率下降一个数量级以上 [101]，这正是作者须单独检验 80 至 100 °C 制膜温度的原因 [101]，非晶相的原子构型目前无法解析，机制仍未确定 [53]。第三条路是阴离子自身的运动，集体阴离子运动可把超离子转变温度压到 −10 °C 并给出 11 mS cm⁻¹ [48]，但“更软更快”并不成立，软化同时降低尝试频率与迁移熵，净效应存在内点最优 [102]。

这些路线目前更可靠的产出可能不在电导率记录上。非晶氧卤化物同时给出机械顺应性，硬度 0.22 GPa、杨氏模量 1.41 GPa，远低于此类电解质常见的 1 与 15 GPa，成本约 43.70 美元每升，不足 Li₂ZrCl₆ 的三分之一 [101]，在面载量高于 20 mg cm⁻² 时仍给出 3.92 mAh cm⁻² 与 90.11% 保持率 [101]。自修复则直接反转空洞通道，动态网络与 LATP 的复合体分两步修复，速率 22.6 至 50.9 µm h⁻¹ 且与电流密度基本无关，说明由扩散控制，并高于 1 mA cm⁻² 下的锂沉积速度 [103]。它的限制在刺激条件：另一类 Diels-Alder 交联体系需要 45 至 85 °C 才能修复 [104]，自主修复的那一类在 0.1 MPa 扣式电池中工作且陶瓷相是 LATP 而非硫化物 [103]。

表征与计算这两项使能技术的能力差别，可以用信号与数据回答。冷冻电镜使锂金属与 SEI 的原子级成像成为可能，而常规透射电镜的电子剂量会破坏样品 [105]。原位扫描电镜则推翻了一个已写入综述的解释：Li-Mg 在低堆压下的过电位原归于成分变化生成低扩散率的 hcp-Mg 相，实测过电位上升与接触损失同步，剥离到 19 mAh cm⁻² 仍未检出该相 [106]。这类证据的边界是局域性，显微结论外推到整片电极之前需要统计上可辩护的取样 [32]。机器学习受限于数据而非算法：计算结构以百万计，单条筛选流程可处理数千万候选 [107]，而覆盖室温离子电导率的实验数据只有 403 个独立组成，界面反应性最大的机器学习研究只用 67 个 AIMD 模拟训练 [32]。筛选流程只使用整数占据的有序结构，作者自己也指出 LGPS 与 LLZO 都不会通过其稳定性过滤 [107]，最终实验验证集中在已知卤化物家族内的四种组成 [107]。误差量级更直接：通用势约 150 meV 的活化能系统性低估，在 298 K 相当于约 340 倍的电导率因子，而同一批样品的实验室间实测跨度只有约 4.5 倍 [32]。小样本判别确实有效，40 个训练样本的分类器精度高于随机抽样与博士生平均表现 [108]，但那衡量的是筛选效率，界面电阻、临界电流密度与界面相生长至今没有可训练的实验数据 [32]。

把这些轨迹按时间排开，已复现与单组演示的分界比年份先后更有信息量。

```mermaid
timeline
    title 固态电解质前沿的轨迹节点与证据状态
    2017-2018 : 冷冻电镜实现锂与SEI原子级成像（已复现） : Li₃YCl₆使卤化物重回视野（已复现）
    2019-2021 : 铵辅助与水介导合成卤化物（已复现） : 公斤级Li₃InCl₆（工程演示）
    2022-2023 : 高熵位能逾渗机制（部分组成无法合成） : LaCl₃型自限钝化与长时对称循环（单组）
    2024 : 非晶氧卤化物定量至89.5%（单组） : 阴离子集体运动压低超离子转变温度（单组）
    2025 : 原位电镜改写低堆压过电位来源（方法可复现） : 动态网络自修复速率定量（单组）
    2026 : 阴离子骨架柔性路线（单组） : 机器学习筛选受403个实验组成所限（评估级）
```

图 2. 固态电解质前沿的轨迹节点及其证据状态。左侧为年份区间，同一行并列该区间内同时发生的事件。冷冻电镜与原位电镜属于方法进展，其能力可被独立使用 [105][106]，卤化物的多路线合成已在多组之间成立 [59][47][97][109]。高熵机制的报告同时包含部分组成无法合成的记录 [98]，LaCl₃ 型钝化与长时循环 [68]、非晶氧卤化物的定量 [100]、阴离子集体运动 [48]、自修复速率 [103] 与骨架柔性 [49] 目前均为单组结果。机器学习能力的分级判断来自评估级综合 [32]。

按这条轨迹，真正改变方向的进展集中在工艺与稳定性一侧：水相与溶剂相合成把一类此前不可加工的陶瓷变成可涂布的粉体 [59][47]，自限钝化把卤化物从正极侧的配角变成隔膜候选 [68]，机械顺应性与自修复速率则给出了能以数值考核的新设计轴 [101][103]。与此相对，近年最引人注目的电导率跃升多由无法解析的亚稳无序带来 [53][100]，它可以被重复测量，却暂时无法写成可迁移的设计规则，因此仍停留在材料学演示而非可制造参数 [7]。

## 9. 综合：不可回避的权衡与下一代界面议程

固态锂金属电池的进展可以概括为一次代价转移：离子输运这一项已基本闭合，剩下的困难集中在界面、加工与核算口径上。三条权衡在其中反复出现，并且互相耦合。

第一条是电导率、界面稳定性与可加工性的三角关系。硫化物与卤化物用冷压可加工性和毫西量级电导率换取较窄的稳定窗口，氧化物用稳定性换取烧结温度与薄膜化难度，聚合物的限制则在链段耦合而非化学本身。不存在三者同时最优的组成，只有按应用场景重新分配代价的选择。第二条约束更硬：界面相必须同时挡住电子并快速通过 Li⁺。它解释了亲锂合金层为何降低极化却不提高库仑效率 [72][73]，也把“更硬”与“更韧”排除在单一目标之外。同一变量还越出负极：界面相与隔膜的电子电导同时决定分解层的生长速率和可逆自放电 [29][62]，因此电子电导率本应与离子电导率并列成为电解质规格 [19][51][67]。第三条是翻译缺口。临界电流密度、界面电阻与容量保持率只有在面容量、电解质厚度、锂过量与堆压同时固定之后才具备电芯含义 [4]，而多数报告缺后几项。

由此可以提出四项验收标准，它们比继续刷新电导率纪录更能推进这一领域。其一，把电子电导率纳入材料规格，并作为中间层与包覆层筛选的必需项 [19][62]。其二，用面容量而不仅是电流密度刻画耐受性。在远低于实测临界电流密度的条件下，只要通过足够面容量仍会短路 [84]，而全电池的短路门槛又低于对称电池 [83]。临界界面过电位主张了一个与几何无关的本征量 [71]，它与短路判据的对应关系仍需独立协议验证，若成立则可替代跨实验室难以比较的临界电流密度 [19]。其三，把中间层与包覆层的消耗率作为必测量。LiNbO₃ 类包覆在越过某电位后会自身失锂失氧并开裂 [90][110]，而目前没有一项工作报告其消耗速率。其四，把低堆压全电池设为独立验收项，因为现有 1 MPa 级演示都依赖正极化学-力学或合金负极的配套干预 [85][106][111][112]，而堆压本身存在上限，超过后锂被挤出、阴极侧压力摆幅又随面载量放大 [55][32][83]。

方法层面同样需要改变验收方式。同一批材料的实验室间电导率与活化能跨度已达数十个百分点 [37][7]，电芯性能的重复性更差 [8][95][96]，纪录值因此必须连同压力、良率与重复次数一起读。机器学习在体相电导率筛选上已有可用的判别能力，在界面性质上仍停留在计算或概念层级 [32]，因为界面电阻、临界电流密度与界面相生长尚无任何可训练的实验数据集。

回到问题本身。固态锂金属电池的发展路径已经从“找到导得更快的固体”转为“设计电子绝缘而 Li⁺ 导通、并能在低堆压与高面容量下自限的界面”，下一阶段的关键不在新的电导率纪录，而在把电子电导率、面容量、界面消耗与低堆压全电池四项纳入同一份验收清单。当一项界面策略在这四项上同时给出数字时，固态电解质的不可燃、机械隔离与单离子传导才从三个条件句变成可交付的指标。

## 数据与证据可用性

本报告依据已检索并阅读的学术文献、综述与评估级综合撰写。检索覆盖 OpenAlex、arXiv、Crossref、Semantic Scholar（内部 API）与 PubMed，并另检索 bioRxiv。检索记录中部分请求失败，证据覆盖应按实际获得并阅读的记录评估，不能按数据库数量等量看待。未使用监管机构或临床试验注册库。下列未获得全文的记录使相关判断只能依赖间接证据。

- PNAS 2024 年论文“The nonexistence of a paddlewheel effect in superionic conductors”仅获得摘要与元数据，全文未获得。正文对桨轮机制的支持证据为 [1]，否定一方无全文证据。
- 两篇硫化物 pouch 电芯能量密度报告的全文未获得，仅有摘要与元数据，正文未采用其电芯级数值。
- 一篇主张单向临界电流密度协议并称标准对称电池测量为假象的协议论文未能从任何提供方获得全文，相关定量主张未进入正文。
- Li-In、Li-Sn 与 Li-Ag 合金负极的原始全文未纳入，正文仅以 Li-Al 与 Li-Mg 为有据体系。
- 一项钨中间层负对照的原始全文未获得，正文以 Au 负对照为准 [12]。
- OpenAlex、arXiv、Crossref、Semantic Scholar（内部 API）与 PubMed 的部分检索请求失败，PubMed 经 Europe PMC 返回服务不可用，bioRxiv 检索未返回可用记录，数据库召回不完整。

## References

[1] Yihan Xiao et al. "Understanding interface stability in solid-state batteries." *Nature Reviews Materials*, 2019. DOI: 10.1038/s41578-019-0157-5

[2] Linan Jia et al. "Li–Solid Electrolyte Interfaces/Interphases in All-Solid-State Li Batteries." *Electrochemical Energy Reviews*, 2024. DOI: 10.1007/s41918-024-00212-1

[3] Lukas Porz et al. "Mechanism of Lithium Metal Penetration through Inorganic Solid Electrolytes." *Advanced Energy Materials*, 2017. DOI: 10.1002/aenm.201701003

[4] Changhong Wang et al. "Progress and Prospects of Inorganic Solid‐State Electrolyte‐Based All‐Solid‐State Pouch Cells." *Advanced Materials*, 2022. DOI: 10.1002/adma.202209074

[5] Laidong Zhou et al. "Innovative Approaches to Li-Argyrodite Solid Electrolytes for All-Solid-State Lithium Batteries." *Accounts of chemical research*, 2021. DOI: 10.1021/acs.accounts.0c00874

[6] Tetsuya Asano et al. "Solid Halide Electrolytes with High Lithium‐Ion Conductivity for Application in 4 V Class Bulk‐Type All‐Solid‐State Batteries." *Advanced Materials*, 2018. DOI: 10.1002/adma.201803075

[7] Florian Strauss et al. "2026 roadmap on next-generation solid electrolytes for battery applications." *Materials Futures*, 2026. DOI: 10.1088/2752-5724/ae5120

[8] Sebastian Puls et al. "Benchmarking the reproducibility of all-solid-state battery cell performance." *Nature Energy*, 2024. DOI: 10.1038/s41560-024-01634-3

[9] Muqin Wang et al. "Improving the Interfacial Stability between Lithium and Solid‐State Electrolyte via Dipole‐Structured Lithium Layer Deposited on Graphene Oxide." *Advanced Science*, 2020. DOI: 10.1002/advs.202000237

[10] Ji‐Guang Zhang et al. "Lithium Metal Anodes with Nonaqueous Electrolytes." *Chemical Reviews*, 2020. DOI: 10.1021/acs.chemrev.0c00275

[11] Wenjia Zhao et al. "Solid-State Electrolytes for Lithium-Ion Batteries: Fundamentals, Challenges and Perspectives." *Electrochemical Energy Reviews*, 2019. DOI: 10.1007/s41918-019-00048-0

[12] Xiulin Fan et al. "Fluorinated solid electrolyte interphase enables highly reversible solid-state Li metal battery." *Science Advances*, 2018. DOI: 10.1126/sciadv.aau9245

[13] Gustavo M. Hobold et al. "Moving beyond 99.9% Coulombic efficiency for lithium anodes in liquid electrolytes." *Nature Energy*, 2021. DOI: 10.1038/s41560-021-00910-w

[14] Jürgen Janek et al. "Challenges in speeding up solid-state battery development." *Nature Energy*, 2023. DOI: 10.1038/s41560-023-01208-9

[15] Xiao Ji et al. "Solid‐State Electrolyte Design for Lithium Dendrite Suppression." *Advanced Materials*, 2020. DOI: 10.1002/adma.202002741

[16] Bairav Sabarish Vishnugopi et al. "Mesoscale Interrogation Reveals Mechanistic Origins of Lithium Filaments along Grain Boundaries in Inorganic Solid Electrolytes." *Advanced Energy Materials*, 2021. DOI: 10.1002/aenm.202102825

[17] Shui-Xin Xia et al. "Practical Challenges and Future Perspectives of All-Solid-State Lithium-Metal Batteries." *Chem*, 2019. DOI: 10.1016/j.chempr.2018.11.013

[18] Yaoyu Ren et al. "Direct observation of lithium dendrites inside garnet-type lithium-ion solid electrolyte." *Electrochemistry Communications*, 2015. DOI: 10.1016/j.elecom.2015.05.001

[19] Fudong Han et al. "High electronic conductivity as the origin of lithium dendrite formation within solid electrolytes." *Nature Energy*, 2019. DOI: 10.1038/s41560-018-0312-z

[20] Xinyu Rui et al. "Distinct thermal runaway mechanisms of sulfide-based all-solid-state batteries." *Energy & Environmental Science*, 2023. DOI: 10.1039/d3ee00084b

[21] Yong Quan Guo et al. "Solid-state lithium batteries: Safety and prospects." *eScience*, 2022. DOI: 10.1016/j.esci.2022.02.008

[22] Kelsey B. Hatzell et al. "Challenges in Lithium Metal Anodes for Solid-State Batteries." *ACS Energy Letters*, 2020. DOI: 10.1021/acsenergylett.9b02668

[23] John Christopher Bachman et al. "Inorganic Solid-State Electrolytes for Lithium Batteries: Mechanisms and Properties Governing Ion Conduction." *Chemical Reviews*, 2015. DOI: 10.1021/acs.chemrev.5b00563

[24] Venkataraman Thangadurai et al. "Garnet-type solid-state fast Li ion conductors for Li batteries: critical review." *Chemical Society reviews*, 2014. DOI: 10.1039/c4cs00020j

[25] Annie-Kim Landry et al. "Unveiling the Origins of High Ionic Conductivity in Lithium Phosphorus Oxynitride Amorphous Electrolytes." *Chemistry of Materials*, 2023. DOI: 10.1021/acs.chemmater.3c02099

[26] Ziyu Song et al. "A reflection on polymer electrolytes for solid-state lithium metal batteries." *Nature Communications*, 2023. DOI: 10.1038/s41467-023-40609-y

[27] Chunpeng Yang et al. "Copper-coordinated cellulose ion conductors for solid-state batteries." *Nature*, 2021. DOI: 10.1038/s41586-021-03885-6

[28] Michael A. Webb et al. "Systematic Computational and Experimental Investigation of Lithium-Ion Transport Mechanisms in Polyester-Based Polymer Electrolytes." *ACS Central Science*, 2015. DOI: 10.1021/acscentsci.5b00195

[29] Philipp Bron et al. "Impedance characterization reveals mixed conducting interphases between sulfidic superionic conductors and lithium metal electrodes." *Journal of Power Sources*, 2017. DOI: 10.1016/j.jpowsour.2017.03.103

[30] Charles William Monroe et al. "The Impact of Elastic Deformation on Deposition Kinetics at Lithium/Polymer Interfaces." *Journal of The Electrochemical Society*, 2005. DOI: 10.1149/1.1850854

[31] Sergiy Kalnaus et al. "Solid-state batteries: The critical role of mechanics." *Science*, 2023. DOI: 10.1126/science.abg5998

[32] Mohammed Tihtih et al. "Interface-centred co-design of solid-state lithium batteries: An evidence-graded assessment of electrolytes, electrodes and ai-guided discovery." *Results in Engineering*, 2026. DOI: 10.1016/j.rineng.2026.113995

[33] Xiaogang Han et al. "Negating interfacial impedance in garnet-based solid-state Li metal batteries." *Nature Materials*, 2016. DOI: 10.1038/nmat4821

[34] Wei Luo et al. "Reducing Interfacial Resistance between Garnet‐Structured Solid‐State Electrolyte and Li‐Metal Anode by a Germanium Layer." *Advanced Materials*, 2017. DOI: 10.1002/adma.201606042

[35] Chuanbo Yang et al. "Addressing the safety of next-generation batteries." *Nature*, 2025. DOI: 10.1038/s41586-025-09358-4

[36] Andreas Mertens et al. "Superionic bulk conductivity in Li1.3Al0.3Ti1.7(PO4)3 solid electrolyte." *Solid State Ionics*, 2017. DOI: 10.1016/j.ssi.2017.07.023

[37] Saneyuki Ohno et al. "How Certain Are the Reported Ionic Conductivities of Thiophosphate-Based Solid Electrolytes? An Interlaboratory Study." *ACS Energy Letters*, 2020. DOI: 10.1021/acsenergylett.9b02764

[38] Yan Eric Wang et al. "Design principles for solid-state lithium superionic conductors." *Nature Materials*, 2015. DOI: 10.1038/nmat4369

[39] Ji-Ho Lee et al. "Disorder-Dependent Li Diffusion in Li6PS5Cl Investigated by Machine-Learning Potential." *ACS applied materials & interfaces*, 2023. DOI: 10.1021/acsami.4c08865

[40] Yifei Mo et al. "First Principles Study of the Li 10 GeP 2 S 12 Lithium Super Ionic Conductor Material." *Chemistry of Materials*, 2011. DOI: 10.1021/cm203303y

[41] Iek-Heng Chu et al. "Insights into the Performance Limits of the Li7P3S11 Superionic Conductor: A Combined First-Principles and Experimental Study." *ACS applied materials & interfaces*, 2016. DOI: 10.1021/acsami.6b00833

[42] Yoshikatsu Seino et al. "A sulphide lithium super ion conductor is superior to liquid ion conductors for use in rechargeable batteries." *Energy & Environmental Science*, 2013. DOI: 10.1039/c3ee41655k

[43] Shenghao Li et al. "High‐Entropy Lithium Argyrodite Solid Electrolytes Enabling Stable All‐Solid‐State Batteries." *Angewandte Chemie International Edition*, 2023. DOI: 10.1002/anie.202314155

[44] Kai Yao et al. "Elimination of detrimental grain boundary segregation in garnets." *Nature Communications*, 2026. DOI: 10.1038/s41467-026-74887-z

[45] Valentina Lacivita et al. "Structural and Compositional Factors That Control the Li-Ion Conductivity in LiPON Electrolytes." *Chemistry of Materials*, 2018. DOI: 10.1021/acs.chemmater.8b02812

[46] Qidi Wang et al. "Designing lithium halide solid electrolytes." *Nature Communications*, 2024. DOI: 10.1038/s41467-024-45258-3

[47] Chang-Hong Wang et al. "Prospects of halide-based all-solid-state batteries: From material design to practical application." *Science Advances*, 2022. DOI: 10.1126/sciadv.adc9516

[48] Zhan-Tao Liu et al. "Tuning collective anion motion enables superionic conductivity in solid-state halide electrolytes." *Nature Chemistry*, 2024. DOI: 10.1038/s41557-024-01634-6

[49] Rui Li et al. "Ultrahigh Ionic Conductivity in Halide Electrolytes Enabled by Anion Framework Flexibility Engineering." *Journal of the American Chemical Society*, 2026. DOI: 10.1021/jacs.5c15937

[50] W. Liu et al. "Ionic conductivity enhancement of polymer electrolytes with ceramic nanowire fillers." *Nano letters*, 2015. DOI: 10.1021/acs.nanolett.5b00600

[51] Shuo Wang et al. "Interfacial challenges for all-solid-state batteries based on sulfide solid electrolytes." *Journal of Materiomics*, 2020. DOI: 10.1016/j.jmat.2020.09.003

[52] Moran Balaish et al. "Processing thin but robust electrolytes for solid-state batteries." *Nature Energy*, 2021. DOI: 10.1038/s41560-020-00759-5

[53] Lv Hu et al. "A cost-effective, ionically conductive and compressible oxychloride solid-state electrolyte for stable all-solid-state lithium-based batteries." *Nature Communications*, 2023. DOI: 10.1038/s41467-023-39522-1

[54] Qing-Tao Wang et al. "A low-cost, lithium-rich zirconium-based oxyhalide solid electrolyte featuring an efficient ion transport structure." *Nanoscale*, 2025. DOI: 10.1039/d5nr03081a

[55] Christian Hänsel et al. "The Stack Pressure Dilemma in Sulfide Electrolyte Based Li Metal Solid‐State Batteries: A Case Study with Li 6 PS 5 Cl Solid Electrolyte." *Advanced Materials Interfaces*, 2021. DOI: 10.1002/admi.202100206

[56] Yuki Kato et al. "High-power all-solid-state batteries using sulfide superionic conductors." *Nature Energy*, 2016. DOI: 10.1038/nenergy.2016.30

[57] Nina Hoinkis et al. "Amorphous Phase Induced Lithium Dendrite Suppression in Glass-Ceramic Garnet-Type Solid Electrolytes." *ACS Applied Materials & Interfaces*, 2023. DOI: 10.1021/acsami.3c01667

[58] Xiao-Hua Yu et al. "A Stable Thin‐Film Lithium Electrolyte: Lithium Phosphorus Oxynitride." *Journal of The Electrochemical Society*, 1997. DOI: 10.1149/1.1837443

[59] Changhong Wang et al. "A universal wet-chemistry synthesis of solid-state halide electrolytes for all-solid-state lithium-metal batteries." *Science Advances*, 2021. DOI: 10.1126/sciadv.abh1896

[60] Elias Sebti et al. "Stacking Faults Assist Lithium-Ion Conduction in a Halide-Based Superionic Conductor." *Journal of the American Chemical Society*, 2022. DOI: 10.1021/jacs.1c11335

[61] Yizhou Zhu et al. "Origin of Outstanding Stability in the Lithium Solid Electrolyte Materials: Insights from Thermodynamic Analyses Based on First-Principles Calculations." *ACS Applied Materials & Interfaces*, 2015. DOI: 10.1021/acsami.5b07517

[62] Christoph D. Alt et al. "Quantifying the self-discharge rate of solid-state batteries." *Nature Energy*, 2026. DOI: 10.1038/s41560-026-02038-1

[63] Tammo K. Schwietert et al. "First-Principles Prediction of the Electrochemical Stability and Reaction Mechanisms of Solid-State Electrolytes." *JACS Au*, 2021. DOI: 10.1021/jacsau.1c00228

[64] Shen Lin et al. "Reclaiming Neglected Compounds as Promising Solid State Electrolytes by Predicting Electrochemical Stability Window with Dynamically Determined Decomposition Pathway." *Advanced Energy Materials*, 2022. DOI: 10.1002/aenm.202201808

[65] Tammo K. Schwietert et al. "Clarifying the relationship between redox activity and electrochemical stability in solid electrolytes." *Nature Materials*, 2019. DOI: 10.1038/s41563-019-0576-0

[66] Masanobu Nakayama et al. "First-principles density functional calculation of electrochemical stability of fast Li ion conducting garnet-type oxides." *Physical Chemistry Chemical Physics*, 2012. DOI: 10.1039/c2cp40634a

[67] Luise Mathilda Riegger et al. "Lithium‐Metal Anode Instability of the Superionic Halide Solid Electrolytes and the Implications for Solid‐State Batteries." *Angewandte Chemie (International Ed. in English)*, 2020. DOI: 10.1002/anie.202015238

[68] Yi‐Chen Yin et al. "A LaCl_3-based lithium superionic conductor compatible with lithium metal." *Nature*, 2023. DOI: 10.1038/s41586-023-05899-8

[69] Gin Hyung Chun et al. "Computational Investigation of the Interfacial Stability of Lithium Chloride Solid Electrolytes in All-Solid-State Lithium Batteries." *ACS applied materials & interfaces*, 2021. DOI: 10.1021/acsami.1c22104

[70] Adelaide M. Nolan et al. "Solid-State Chemistries Stable with High-Energy Cathodes for Lithium-Ion Batteries." *ACS Energy Letters*, 2019. DOI: 10.1021/acsenergylett.9b01703

[71] Hongli Wan et al. "Critical interphase overpotential as a lithium dendrite-suppression criterion for all-solid-state lithium battery design." *Nature Energy*, 2023. DOI: 10.1038/s41560-023-01231-w

[72] Sunyoung Lee et al. "Design of a lithiophilic and electron-blocking interlayer for dendrite-free lithium-metal solid-state batteries." *Science Advances*, 2022. DOI: 10.1126/sciadv.abq0153

[73] Ze-Yi Wang et al. "Lithium anode interlayer design for all-solid-state lithium-metal batteries." *Nature Energy*, 2024. DOI: 10.1038/s41560-023-01426-1

[74] Weiran Zhang et al. "Revitalizing interphase in all-solid-state Li metal batteries by electrophile reduction." *Nature Materials*, 2025. DOI: 10.1038/s41563-024-02064-y

[75] Ayush Morchhale et al. "Impact of Li–Mg Alloy Anodes on Performance of Sulfide‐Based All Solid‐State‐Batteries." *Small Structures*, 2026. DOI: 10.1002/sstr.70519

[76] Hui Pan et al. "Carbon-free and binder-free Li-Al alloy anode enabling an all-solid-state Li-S battery with high energy and stability." *Science Advances*, 2022. DOI: 10.1126/sciadv.abn4372

[77] Jin-Shuo Mi et al. "A ductile solid electrolyte interphase for solid-state batteries." *Nature*, 2025. DOI: 10.1038/s41586-025-09675-8

[78] Zi-Yang Ning et al. "Dendrite initiation and propagation in lithium metal solid-state batteries." *Nature*, 2023. DOI: 10.1038/s41586-023-05970-4

[79] Dominic L. R. Melvin et al. "High plating currents without dendrites at the interface between a lithium anode and solid electrolyte." *Nature Energy*, 2025. DOI: 10.1038/s41560-025-01847-0

[80] Jitti Kasemchainan et al. "Critical stripping current leads to dendrite formation on plating in lithium anode solid electrolyte cells." *Nature Materials*, 2019. DOI: 10.1038/s41563-019-0438-9

[81] Mouhamad Said Diallo et al. "Effect of solid-electrolyte pellet density on failure of solid-state batteries." *Nature Communications*, 2024. DOI: 10.1038/s41467-024-45030-7

[82] Yu-Xing Wang et al. "Effect of pressure on lithium metal deposition and stripping against sulfide-based solid electrolytes." *ACS applied materials & interfaces*, 2020. DOI: 10.1021/acsami.0c06201

[83] So-Yeon Ham et al. "Assessing the critical current density of all-solid-state Li metal symmetric and full cells." *Energy Storage Materials*, 2023. DOI: 10.1016/j.ensm.2022.12.013

[84] John A. Lewis et al. "Role of Areal Capacity in Determining Short Circuiting of Sulfide-Based Solid-State Batteries." *ACS applied materials & interfaces*, 2022. DOI: 10.1021/acsami.1c20139

[85] Saeed Moradi et al. "Cathode chemomechanics controls Li metal solid-state battery performance under low stack pressures." *Nature Communications*, 2025. DOI: 10.1038/s41467-025-64358-2

[86] Jun Haruyama et al. "Space–Charge Layer Effect at Interface between Oxide Cathode and Sulfide Electrolyte in All-Solid-State Lithium-Ion Battery." *Chemistry of Materials*, 2014. DOI: 10.1021/cm5016959

[87] Raimund Koerver et al. "Capacity Fade in Solid-State Batteries: Interphase Formation and Chemomechanical Processes in Nickel-Rich Layered Oxide Cathodes and Lithium Thiophosphate Solid Electrolytes." *Chemistry of Materials*, 2017. DOI: 10.1021/acs.chemmater.7b00931

[88] X. R. Zheng et al. "Unravelling electro-chemo-mechanical interplay in layered oxide cathode degradation in solid-state batteries." *Science Advances*, 2025. DOI: 10.1126/sciadv.ady7189

[89] Yusuke Morino et al. "Degradation Analysis by X-ray Absorption Spectroscopy for LiNbO3 Coating of Sulfide-Based All-Solid-State Battery Cathode." *ACS Applied Materials & Interfaces*, 2023. DOI: 10.1021/acsami.2c19414

[90] Manoj Kumar Jangid et al. "Eliminating chemo-mechanical degradation of lithium solid-state battery cathodes during >4.5 V cycling using amorphous Nb2O5 coatings." *Nature Communications*, 2024. DOI: 10.1038/s41467-024-54331-w

[91] Maria Rosner et al. "Toward Higher Energy Density All‐Solid‐State Batteries by Production of Freestanding Thin Solid Sulfidic Electrolyte Membranes in a Roll‐to‐Roll Process." *Advanced Energy Materials*, 2025. DOI: 10.1002/aenm.202404790

[92] Dong-Ju Lee et al. "Robust interface and reduced operation pressure enabled by co-rolling dry-process for stable all-solid-state batteries." *Nature Communications*, 2025. DOI: 10.1038/s41467-025-59363-4

[93] Hongli Wan et al. "Interface design for all-solid-state lithium batteries." *Nature*, 2023. DOI: 10.1038/s41586-023-06653-w

[94] Yujing Wu et al. "Thermal Stability of Sulfide Solid Electrolyte with Lithium Metal." *Advanced Energy Materials*, 2023. DOI: 10.1002/aenm.202301336

[95] Alexander Beutl et al. "Round‐robin test of all‐solid‐state battery with sulfide electrolyte assembly in coin‐type cell configuration." *Electrochemical Science Advances*, 2024. DOI: 10.1002/elsa.202400004

[96] Maximilian Kissel et al. "Quantifying the Impact of Cathode Composite Mixing Quality on Active Mass Utilization and Reproducibility of Solid‐State Battery Cells." *Advanced Energy Materials*, 2025. DOI: 10.1002/aenm.202405405

[97] Xiaona Li et al. "H2O-Mediated Synthesis of Superionic Halide Solid Electrolyte." *Angewandte Chemie*, 2019. DOI: 10.1002/anie.201909805

[98] Yan Zeng et al. "High-entropy mechanism to boost ionic conductivity." *Science*, 2022. DOI: 10.1126/science.abq1346

[99] Davide Tisi et al. "Mechanistic study of mixed lithium halides solid-state electrolytes." *Physical Review Materials*, 2026. DOI: 10.1103/czy4-7lfp

[100] Shumin Zhang et al. "Amorphous Oxyhalide Matters for Achieving Lithium Superionic Conduction." *Journal of the American Chemical Society*, 2024. DOI: 10.1021/jacs.3c07343

[101] Lv Hu et al. "Mechanically compliant and cost-effective 1.4Li2O-0.75ZrCl4-0.25AlCl3 solid electrolyte for all-solid-state batteries with improved cycling stability." *Nature Communications*, 2026. DOI: 10.1038/s41467-025-68210-5

[102] Marvin A. Kraft et al. "Influence of Lattice Polarizability on the Ionic Conductivity in the Lithium Superionic Argyrodites Li 6 PS 5 X (X = Cl, Br, I)." *Journal of the American Chemical Society*, 2017. DOI: 10.1021/jacs.7b06327

[103] Yubin He et al. "A self-healing plastic ceramic electrolyte by an aprotic dynamic polymer network for lithium metal batteries." *Nature Communications*, 2024. DOI: 10.1038/s41467-024-53869-z

[104] Hongjin Kuang et al. "Dynamic diels-alder reaction crosslinked metal-organic framework/poly (ionic liquid) composite solid electrolyte for lithium-metal batteries." *Journal of colloid and interface science*, 2025. DOI: 10.1016/j.jcis.2025.139638

[105] Yuzhang Li et al. "Atomic structure of sensitive battery materials and interfaces revealed by cryo–electron microscopy." *Science*, 2017. DOI: 10.1126/science.aam6014

[106] Lihong Zhao et al. "Imaging the evolution of lithium-solid electrolyte interface using operando scanning electron microscopy." *Nature Communications*, 2025. DOI: 10.1038/s41467-025-59567-8

[107] Chi Chen et al. "Accelerating Computational Materials Discovery with Machine Learning and Cloud High-Performance Computing: from Large-Scale Screening to Experimental Validation." *Journal of the American Chemical Society*, 2024. DOI: 10.1021/jacs.4c03849

[108] Austin D. Sendek et al. "Machine Learning-Assisted Discovery of Solid Li-Ion Conducting Materials." *Chemistry of Materials*, 2018. DOI: 10.1021/acs.chemmater.8b03272

[109] Kai Wang et al. "A cost-effective and humidity-tolerant chloride solid electrolyte for lithium batteries." *Nature Communications*, 2021. DOI: 10.1038/s41467-021-24697-2

[110] Enquan Luo et al. "Strategies Toward Stable Anode Interface for Sulfide-Based All-Solid-State Lithium Metal Batteries." *Small*, 2025. DOI: 10.1002/smll.202412723

[111] Boyang Liu et al. "The effect of volume change and stack pressure on solid‐state battery cathodes." *SusMat*, 2023. DOI: 10.1002/sus2.162

[112] Jaka Šivavec et al. "Low-pressure cycling of lithium metal anodes with argyrodite solid-state electrolytes enabled by an Sb-based interfacial layer." *Energy storage materials*, 2025. DOI: 10.1016/j.ensm.2025.104760