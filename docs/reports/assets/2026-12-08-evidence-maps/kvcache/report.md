## Abstract

长上下文推理的瓶颈集中在 KV-cache 的字节增长与注意力读取成本上，每生成一个 token 都要重读全部历史，预填又受随长度平方增长的注意力算力约束 [1][2]。以 Llama-3-8B 为例，32K 上下文、批量 128 时 fp16 KV 缓存已超过 500 GB [3]。本综述把应对手段归为 KV-cache 压缩与稀疏注意力两条杠杆，前者在层、头、token、特征与比特轴上分配缓存预算 [4][5]，后者决定每次查询实际读取与计算哪些 KV [6][7]。这一约束之所以重要，是因为算法节省要先折算 KV 在步时间中的占比，再经核内摊销、调度不均、传输碎片与生成长度膨胀四道折损才能变成墙钟收益 [8][9][10][11]。综述覆盖四条压缩谱系、稀疏注意力的代际演进及其系统翻译。压缩轴在冗余不重叠时可相乘，跨族比值却因分母不同不可直接排序 [12]，比例与精度呈三段式平台曲线，拐点随任务族与模型类移动 [13][14]。检索与短答 QA 在中等预算下近无损，算术推理、跨查询复用与结构化长输出先退化 [6][15]，推理脆弱与长输出脆弱尚未分离 [15]。已部署的架构内生稀疏主要释放检查点与核 [16][17][18]，生产级质量对照仍缺 [19][20]。总体置信度中等，机制脉络较清楚，跨族同分母精度曲线与复用场景的质量保证仍是主要缺口 [21]。

## 1. 长上下文推理的缓存墙与稀疏化转向

长上下文推理正在成为大模型的主要负载形态：长链思维（long chain-of-thought, Long-CoT）模型为一道数学题生成数万 token 的推导，智能体（agent）在单次会话中连续执行数十次工具调用，多轮代码任务让同一份仓库上下文反复参与后续生成 [3][20][2]。共同点是输出侧持续变长，而每生成一个 token 都要重读此前全部历史。

这段历史寄存在 KV 缓存（key-value cache）里。预填阶段为每个位置算出 Key 与 Value 并驻留显存，解码时直接复用，避免逐步重算全部历史 [1]。代价是缓存随层数、KV 头数、特征维、比特数、批量与序列长度同时线性增长，且每条序列的历史互不相同，加载时不存在批量级并行，因此 KV 读取天然是显存带宽受限的操作 [1]。危险之处在于两个乘数同时放大：上下文变长，并发请求也随之变多。

已有工程手段各自只削掉一项。MQA 与 GQA 共享 KV 头，把缓存缩小一个由架构决定的常数倍，但要付出重训或升训的代价，且不降低注意力本身的计算量 [22][23]。FlashAttention 用分块重塑显存访问，换来预填阶段数倍加速，减少的是激活流量，常驻缓存与随序列长度平方增长的时间空间复杂度都未改变 [24][25]。滑窗注意力在最初若干 token 被逐出缓存时立刻坍塌，钉住几个初始的注意力汇（attention sink）token 只能恢复困惑度，中间历史依旧不进缓存 [26][27]。提示压缩只作用于提示项，压到 25 至 30 倍时各方法均明显退化，对随生成 token 增长的解码侧缓存不设上界 [28]。量级可以具体到：Llama-3-8B 在 32K 上下文、批量 128 时，fp16 的 KV 缓存已超过 500 GB [3]。

真正留给后续工作的是那个乘积项。本综述把应对手段归为两条互补杠杆：KV 缓存压缩，在缓存张量的层、头、token、特征与比特轴上分配预算 [4][5]，以及稀疏注意力，改变每次查询实际读取与计算哪些 KV，同时触及预填的计算量与解码的访存量 [6][7]。两条杠杆的机制已相对清楚，跨论文的收益与质量证据却难以直接比较：同一算法落在权重受限与 KV 受限两侧时效果可以差出一半以上 [8]，压缩比分母在不同方法族之间并不统一 [12]，任务族与批次的差异常常大过方法之间的差异。下文先建立两堵墙的直观模型并检验常规解法的边界，再梳理四条压缩谱系与稀疏注意力的代际演进，最后讨论比例与精度的膝点、评测工件以及算法节省被系统翻译掉的那一段。

## 2. 两堵墙与常规解法的边界

解码与预填受两种不同的物理约束。解码每一步只处理一个 token，却要把整条历史读一遍，算术强度约为 1 FLOP/byte，远低于 H100 的屋面拐点，延迟随缓存字节数线性增长 [24][1]。预填把全部提示位置并行喂入，权重被复用，瓶颈是随长度平方增长的注意力算力 [2][29]。两者因此要求相反的优化：预填减算力，解码减访存 [29]。带宽墙的形状还取决于批量与上下文，权重每步只读一次且与批量无关，KV 字节却随批量增长 [8]，KV 在解码成本中的份额便从单批短上下文的个位数升到大批量下的支配地位 [6]。这面墙是成本模型给出的上限，单批解码中 H100 实测也只达到峰值的四分之一强，墙的存在不等于已经撞上墙 [30]。

四类常规解法各自只买走一项资源（下表）。MQA 与 GQA 花掉架构常数，按组因子缩小每 token 每层的字节数 [23][24]，代价是动用原预训练算力的一小部分做升训 [23]。MLA 改为缓存低秩潜变量，把每 token 常数再压一个量级，代价是注意力前向多一次上投影，而解码本就闲置算力，这笔交换在带宽受限时几乎免费 [24][8]。三者都未改变缓存随序列长度与批量的线性增长 [8]。FlashAttention 分块去掉的是注意力的显存读写流量，非常驻缓存，时间与空间复杂度仍是序列长度的平方 [24][25]，用在单批单 token 解码上反而更慢 [30]。滑窗与注意力汇是唯一真正截断乘积项的做法，办法是丢弃窗口外历史，而一旦最初几个 token 被逐出，困惑度就跳升数个量级，把初始 token 钉回缓存即可恢复，且它们几乎没有语义内容 [26][27]。提示压缩只作用于提示项，在 25 至 30 倍附近连它自己都明显退化 [28][12]，对随生成 token 增长的解码侧缓存不设界限 [31]。

**表 1. 常规解法各自花掉的资源与未触及的项**

| 家族 | 杠杆 | 减少的量 | 未触及的量 | 锚点 |
| --- | --- | --- | --- | --- |
| MHA（基准） | 无 | 无 | 全部项 | Llama-2-13B 约 0.82 MB/token [8] |
| MQA | KV 头收缩为 1 个 [32] | 缓存常数（n_h 倍） | 随 s、b 的线性增长与注意力 FLOPs | 作者自述仅有「轻微」质量下降 [32][5] |
| GQA | KV 头分组共享 | 常数 4–8 倍 [24] | 同上 | Llama-3-8B 约 0.13 MB/token [8] |
| MLA | 缓存低秩潜变量加解耦位置键 | 常数约一个量级 [24] | 同上 | 576 维/token/层 [33][8] |
| FlashAttention 分块 | 分块重排 HBM 访问 | 激活流量：Θ(N·d_h+N²) 降为 Θ(N²·d_h²/M) [25] | 常驻缓存、平方复杂度 | 原始报告 BERT-large 端到端 15%、GPT-2（1K）3×、LRA 2.4× [25]，5–7× 是综述在 H100 条件下的推算 [24] |
| 滑窗＋注意力汇 | 丢弃窗口外历史 | 每序列缓存上限 | 窗口外全部历史 | 钉住初始 token 即恢复困惑度 [27] |
| 提示压缩 | 缩短提示文本 | 提示项 token 数 | 解码侧缓存 | 压缩比上限随提示与任务变化 [28] |

GQA 的质量代价是本段唯一存在实质分歧的量。提出者报告升训后质量接近 MHA、速度接近 MQA [23]，综述沿用这一结论 [5]，而 QCQA 把由 MHA 平均池化得到的 GQA 在半个缓存容量下测到大幅落后于质量感知分组 [34]。这一分歧可能来自恢复预算而非结构上限：QCQA 的 GQA 只在一个指令数据集上微调三个 epoch [34]，远低于升训所需的预训练算力比例，其平均精度也只取自三个短基准 [34]。把质量代价当作可跨模型搬运的固定常数并不安全，应按模型与预算分别陈述。

四条既有路线留下的正是那个乘积项。唯一真正约束它的滑窗系依靠丢弃达成，被丢弃的中间历史无法找回，这也解释了为什么“选哪些 token 留下”会独立成为一条研究谱系，而非某条基线的附属参数 [35]。

## 3. 四条压缩谱系：沿张量轴花钱

把缓存写全，它是一个五轴张量：层、KV 头、token、特征与比特。四条谱系恰各自选一个轴下手：淘汰选序列轴，量化选精度轴，低秩投影选头维，跨层共享选深度，MoE-nD 把这层划分写明 [36]。四者都必须有效，因为冗余在四个方向上都真实存在。失效方式则按轴判然不同。

淘汰在 token 轴上做选择，把“留重击者、补最近窗口”写成动态次模最大化 [37][5]，不花字节就截断了序列与批量的乘积项。量化不丢位置，只在比特轴上降精度，其设计由各向异性决定：键有固定的大幅值离群通道，须按通道量化。值没有通道模式，须按 token 量化，错配即放大误差 [38][1]。双方的互指都成立。淘汰被指为遗忘而非退化，被逐出的 token 无法找回，检索探针因此断崖式下跌 [24][8]。量化被指为在每一步把模型学到的分布替换成系统性偏移的分布，位置一个没少却都变模糊 [39]。分歧的根源多在任务族：聚合型基准衡量局部连贯，对激进淘汰相当宽容，检索探针却把答案放在被逐出的中段 [8]。

低秩在特征轴上存潜变量。Palu 把投影分解为 AB，只缓存潜状态，并把上投影融进输出投影以免在线重建 [40]。MLA 只缓存 c_KV，把 W_UK 吸收进 W_Q、W_UV 吸收进 W_O，键与值根本不物化 [33]。这条谱系撞上四条中唯一的结构性障碍：RoPE 的旋转矩阵夹在 W_Q 与 W_UK 之间，矩阵乘法不可交换，上投影无法吸收，推理时只能为全部前缀重算键 [33]。多组独立工作从不同方向确认了同一堵墙：MLA 必须额外缓存一条解耦位置键 [33]，Palu 在解码时动态重建键 [40]，ShadowKV 测到旋转前的键秩最低、因而最适合作为压缩对象 [35]，KV-COBRA 补上机理，旋转后每个位置存的是不同角度的副本，静态基看到的是接近各向同性的平均协方差 [21]。ShadowKV 的另一半观察同样关键：这个低秩基属于序列本身，跨序列并不共享 [35]。

合并在 token 或层轴上做组合。MiniCache 观察到中后层相邻层的角度相似度高，把状态拆成幅值与方向，用球面插值合并方向、只存幅值与角度标量，并保留角度距离过大的不可合并 token [41]。其前提随后被两个方向反驳：xKV 测到 token 级余弦相似度确弱，但同一批缓存的 CKA 很高，说明主导奇异子空间对齐，余弦相似度低估了跨层可压缩性 [42]。CommonKV 报告 MiniCache 在很低的压缩比下即明显退化，把根源定位为跨层差异本身，改为共享 SVD 投影权重再按 Fisher 信息加权合并 [43]。两者可同时为真：层间冗余是真的，坏掉的是那个逐对合并的度量与操作。KV-Kaizen 的单轴消融从第三个角度支持这一点。在指令与 GSM8K 这一测试床上，以 MLA 转换后的模型为对照，深度单轴是唯一显著掉精度的配置，而深度与精度同启即可完全补回 [4]。换到 RULER 16k 的长上下文，秩单轴同样崩掉，SQuAD 与多键 NIAH 一起跌到低位 [4]。

**表 2. 四条压缩谱系的张量轴、机制与组合边界**

| 谱系 | 张量轴 | 机制 | 代表方法 | 探明的单轴余量（含分母） | 与其他轴的叠加 | 先失效处 |
| --- | --- | --- | --- | --- | --- | --- |
| 淘汰（token 选择） | token（S） | 累积注意力选重击者，补最近窗口，写成动态次模最大化 | H2O、SnapKV、PyramidKV | 保留率 20% 时 5–10× 内存缩减，分母为未压缩全缓存 | 与跨层合并、量化可叠放，但与按通道键量化在实现上冲突 | 检索式探针、被逐出的中段证据 |
| 量化（降比特） | 比特（b） | 键按通道、值按 token 的非对称量化，配全精度残差窗口 | KIVI、KVQuant | 只动精度轴，2-bit 可用，上限约 8×，分母为每元素 16 bit | 精度＋深度 384×，三轴 4096× | 极低比特下的键离群通道 |
| 低秩／潜变量 | 特征（d） | 缓存降维潜状态，上投影融合或改用解耦位置键 | Palu、MLA、Eigen Attention、ShadowKV | 只动特征轴，保留 50% 特征维，MLA 约合 GQA 2.25 组 | 秩＋精度约 85× | RoPE 后静态基失效，基属序列特有 |
| 合并／跨层共享 | 层（L） | 幅值-方向分解＋球面插值，或共享 SVD 投影权重＋Fisher 加权 | MiniCache、CommonKV、xKV | 跨层合并叠加四位量化达 5.02×，分母为 FP16 全缓存 [41]，跨层单轴 xKV 为 8× [42] | 与淘汰、四位量化叠放可达 98% 压缩 | 角度距离大的敏感 token，跨层差异本身 |

这一列每行的分母与叠加轴都不同，四个数值不能相加，也不能按大小排序。

四条轴在预算上相乘，在实现上不能自由组合。KV-Kaizen 的可行域表给出的上限从个位数倍跨到三个数量级以上，最高点只在三轴并用时出现 [4]，而这些上限是配置空间的天花板，不是质量保证。叠放实验给出反方向的警告：十六倍只走压缩轴时精度跌到无压缩的一半以下，四倍压缩叠加保留八分之一位置的淘汰却几乎不掉点地达到三十二倍 [4]。卡住组合的是工程而非数学。MiKV 记录按通道量化键与淘汰的冲突：新到的 KV 必须先缓冲，重要与不重要两堆分开存放，而从一个分组按通道的张量里逐出某项不成立，因为 tile 尺寸不再均匀，淘汰策略必须重写 [44]。当两族冗余不重叠时组合就平滑，跨层共享与淘汰、四位量化叠放可逼近全压 [43]。淘汰因此注定长成独立研究线：它是四条中唯一真正丢弃位置的，于是“丢哪些”变成检索式决策，而不再只是压缩比的一个参数。

## 4. 稀疏注意力的代际演进

稀疏注意力处理的是与缓存压缩同一个选择问题的另一半：压缩在序列轴上决定留下哪些位置，稀疏注意力决定每次查询实际读取与计算哪些位置。差别在于预算的单位，压缩花字节，稀疏花一次注意力内的非零块比例，而这个比例只有能映射到硬件访存时才变成时间。

第一代静态掩码把模式固定在数据之外，也是最早、最易在系统层优化的一类 [45]。Sparse Transformer 的跨步模式让每个头访问每隔 l 个位置，作者自己记录了它在文本上的失效原因：文本缺少与步长对齐的周期结构，位置与相关性并不相关，网络无法正确路由信息 [46]。Longformer、ETC 与 BigBird 补上全局 token 把复杂度压到线性，代价是需要自定义块稀疏核、依赖对自回归不友好的全局模式、且无法复用预训练权重 [26]。受控预训练给出更直接的否证：在同一长文档语料上，被测的各种高效注意力都未超过最简单的局部窗口，非重叠块状局部注意力以一半预训练算力追平 Longformer，而常用的窗口重叠反而损害下游任务 [47]。这一代真正留给后代的只有块化约束：细粒度稀疏矩阵乘法在 GPU 上无法高效执行，必须先把查询与键打包成连续块 [48]，此后 NSA 的块级选择、FlashInfer 的 BSR 格式与 MSA 按 GQA 组共享索引都在服从同一条约束 [29][49][18]。选择粒度因此自始由硬件而非精度决定。

第二代把选择推到时序内，但只推了一半。MInference 为每个头离线搜出模式，推理时动态构造稀疏索引，在 100K 至 1M 上下文上取得 1.8 至 10 倍预填加速，同时有可观比例的运行时间花在建索引上 [50]。它的消融提供了这一代最关键的因果证据：把动态索引换回静态掩码后性能显著下降，KV 检索准确率几乎归零 [50]。但模式族仍近乎固定，Llama-3.1-8B 上几乎所有层都落到 Vertical-Slash 一种形态 [51]，FlexPrefill 用散度度量在查询相关模式与预定义模式之间逐头切换，改进落在索引与预算而非模式族 [52]。这一代盯的是预填算力，因为解码每步只有一个查询，精细选择的代价与收益结构完全不同 [6]。这几代的更替与各自针对的瓶颈按下图排列。

```mermaid
timeline
    title 稀疏注意力的代际迁移与各自针对的瓶颈
    2019 : 静态掩码 : 预填算力
    2020-2021 : 受控预训练否证静态模式 : 预填算力
    2024 : 动态预填选择 : 预填算力
    2024 : 查询感知页级检索 : 解码访存
    2024 : 检索头与流式头分流 : 解码访存
    2025-2026 : 可训练原生稀疏 : 预填与解码
```

图 1. 稀疏注意力从数据无关模式走向与算子共同设计的代际迁移，以及每代锁定的瓶颈。静态一代以块化约束收场 [48]，其相对局部窗口的增益在受控预训练下消失 [47]。动态预填一代以索引构建换取预填算力 [50]。页级检索与头部特化分别以查询感知上界、逐头双缓存削减解码访存 [53][22]。可训练原生稀疏把选择器写进训练目标与核，同时作用于预填与解码 [29][54]。

第三代转向解码访存，给页级检索一个可证明的上界。Quest 为每个 KV 页保存键在通道维的最小与最大值，用两者加和估计页内任意键的注意力上界，只加载 top-K 页，并跳过稀疏度不足的前两层 [53][45]。页粒度是精度与核的折中，免训练、页级的定位使它区别于训练得到的 token 级索引器 [55]。上界保证不漏掉页内最强的键，上界越松则需要加载的页越多。

第四代把预算从模式移到头上。检索头是测得的机制而非常规启发式：在多个模型族与规模上，激活率超过一半的头不足 5%，剪掉它们会引发幻觉并破坏思维链，随机剪掉同数量的头则不会 [56]。DuoAttention 将其做成双缓存，为每个 KV 头引入可训练门值以混合全注意力与流式注意力的输出，只训练门值即可在数小时内完成，部署时按阈值二值化，流式头仅保留汇与近期窗口 [22]。它刻意绕开注意力画像，理由正是画像难以识别检索头 [22]。

第五代把选择器写进训练目标与核。NSA 并行跑压缩、选择与滑窗三个分支，各分支有独立键值，核内按 GQA 组归并查询使同组头共享一套稀疏 KV 块 [29]。MoBA 用 MoE 式 top-k 门控选择 KV 块，不新增参数，五个规模上的验证损失与全注意力稳定在同一带内 [54]。速度分歧多来自核配置：InfLLM-V2 在等块数并去掉滑窗分支的条件下测到 NSA 仅 3.5 倍而自己达 7.4 倍 [57]，NSA 自报的解码加速则按其访存量推算 [29]，两者分母不同，并不构成相互否定。训练还改变了起点，DSA 与 MSA 都先以全注意力暖启动，用 KL 损失让索引器对齐主注意力分布，因为早期注意力熵迅速锐化，从第零步就启用 top-k 会使选择近似随机 [58][18][19]。

尚未收口的是解码侧。SCBench 发现关键 KV 在单轮内稳定却跨查询显著变化，稀疏编码配稠密解码表现稳健，把稀疏延伸到解码则严重退化 [59]。训练能改善选择的准确性，却不改变索引构建自身的成本结构，把选择器写进训练目标的那一族同样绕不开这笔开销。多轮复用恰好把这两件事同时推到极限。

## 5. 比例-精度膝点与耦合权衡

压缩比与精度之间没有统一斜率。把各方法自己的曲线叠起来，形状一致地分三段：轻度压缩几乎无损，中等压缩出现拐点，越过拐点后推理类任务先断崖，位置则随任务族、模型类与压缩轴移动。KVFundaBench 在同一套五种淘汰方法下测到世界知识与常识最稳健，算术、代码与安全最先退化，且指令微调模型比它对应的 R1 蒸馏模型更早退化 [13]。MatryoshkaKV 的可训练正交投影给出同一种平台形曲线，只在保留率降到中段以下才转为陡降 [14]。SCBench 从多轮侧看到同一几何，sub-O(n) 内存在低保留率处陡降，保持 O(n) 的稀疏编码则能维持 [59]。KV-Kaizen 把这条边界概括成一句工程判断，超过约五倍的缓存缩减就需要训练 [4]。可迁移的是三段形状，而非拐点的横坐标。

拐点位置更多由分配方式与训练决定，而非压缩族。JoLT 给出机制解释：它把 Tucker 截断残差与量化噪声放到同一条误差尺度上，使秩与残差比特在同一字节预算内可直接互换，于是由拉格朗日乘子而非固定超参决定每个单元花在哪 [60]。KV-COBRA 从另一侧印证，逐头最优秩与比特组合散布在多个工作点并随预算与模型漂移，单一固定组合无法适配所有头 [21]。训练内方法则把拐点整体外推：DMC 让模型自己决定何时把新键值与缓存顶端合并，并按头与层取不同比率，在中等与较高倍数下都接近原模型，同倍数的训练后淘汰与升训 GQA 明显更差 [61]。训练内与训练后的曲线因此不应画在同一张图上，前者改变的正是曲线本身。

预算在层与头之间的分配收益并不对称。MoE-nD 的消融拆开两条路由：逐层淘汰路由在全部测试格为正，逐层量化路由平均为零且近半数格为负 [36]。KV-COBRA 在另一轴上得到正面结论，逐头共同优化秩与比特把跨头失真标准差压低数倍，并指出低比特增益来自比特分配而非量化核 [21]。Ada-KV 从理论上给出同向结果，自适应头级预算使 top-k 淘汰损失上界最小，涵盖常用的均匀分配 [62]。三者可以调和：分配收益在淘汰轴与秩×比特联合轴上成立，单看逐层精度时接近为零。该结论目前主要来自一个 7B 推理模型的消融，宜作为关于轴的假设而非已确立的量级。

与已占用的冗余叠加是另一条边界。Llama-2-70B 原生 GQA 已花掉八倍，再叠两倍 DMC 得到十六倍更小的缓存而指标持平 [61]。MatryoshkaKV 与 KIVI 二比特叠加时却每一档预算都低于单独使用的 MatryoshkaKV [14]。差别在两者是否争抢同一份异质性：GQA 的冗余来自头间共享并已由架构固定，压缩在其上寻找剩余冗余，而可训练投影与按通道量化都在逐头逐通道重分配误差，因而互相抵消。组合前应判断两族冗余是否重叠，而不是把倍数直接相乘。

最难的 regime 不是最紧的预算，而是查询信息最少的那一端。查询感知淘汰在单查询下表现良好，一旦把首次查询压缩出的缓存复用于后续查询就明显退化，基线方法在极高预算比下仍受损 [7]，SCBench 独立确认重要 KV 在单轮内稳定、跨查询显著变化 [59]。补丁正在出现，判据却尚未统一。RestoreKV 在相同总预算内加入上下文条件的恢复缓存，在绝大多数配对设置上改善且预算越紧增益越大 [63]。VarRate 把这条赛道拉回统计，配对自助法在四格中三格只能判为打平，KVzip 仅在一个查询无关格显著领先 [64]。两者合看，恢复式补丁的收益在紧预算下最稳，跨方法一边倒的领先仍未出现。「复用下谁更好」因此尚无定论，评价这类方法应以查询无关多轮为默认设置。

**表 3. 各来源的比例-精度行为与拐点判读**

| 来源 | 压缩轴 | 模型与任务 | 预算 regime | 定性行为 | 拐点判读 |
| --- | --- | --- | --- | --- | --- |
| KVFundaBench | 五种淘汰与合并方法 | LLaMA-3.1-8B 基座、指令、R1 蒸馏；世界知识、常识、算术、代码、安全 | 保留率 >40% 与 <20% | 40% 以上全任务稳定，算术在 20% 下由约 0.75 跌至 0.5 以下，指令模型 30% 起退化，R1 蒸馏在 10% 仍约 0.60 | 横坐标随任务族与模型类移动 |
| MatryoshkaKV | 特征轴，可训练正交投影 | LLaMA2-7B-base、Mistral-v0.3-7B-base；六个常识基准 | 保留率 100% 至 25% | 87.5% 与 75% 略高于基线，62.5% 起下降，50% 以下陡降（平台 59.69 至 46.38） | 平台延至约 62.5%，崖在 50% 以下 |
| JoLT | 秩×比特联合分配 | LLaMA-2 等，prefill 缓存 | 固定字节预算 B | 秩与残差比特被判为可互换，高压缩下键秩被高估为比键比特便宜 | 由分配器决定，高压缩需 token-rank 上限修补 |
| DMC | 头与层自适应在线合并，训练内 | Llama 2 7B、13B、70B；MMLU、CS-QA、HumanEval | 2× 至 8× | 4× 近无损，6× 与 8× 小幅下降，70B 叠原生 GQA 8× 达 16× 而指标持平 | 膝点外推至 4× 至 8× |
| SCBench | 编码与解码稀疏，多轮共享上下文 | 8 个开源长上下文模型；12 个子任务 | 1/4 压缩与多轮复用 | sub-O(n) 首轮可、后续轮失准并在 1/4 处陡降，O(n) 稀疏编码稳健 | 多轮复用把膝点前移 |
| KV-Kaizen | 精度＋深度 4× 与 8×、单轴深度、单轴秩、仅 MLA 转换 | Qwen2.5-7B、14B；RULER 16k 多键 NIAH 与 SQuAD | ρ 4× 至 32× | 4× 与查询感知淘汰相当，单轴深度 SQuAD 差 −0.434、秩单轴 −0.376，32× 仅差 −0.012 | 膝点由轴组合而非倍数决定 |

> **专栏 1. 四种压缩分母与三条不可跨分母比较的规则**
>
> 下表各行横坐标的物理含义并不相同，把它们当作同一个「压缩比」相加或排序，会得出彼此矛盾的结论。
>
> - 保留率是压缩后位置数与原始位置数之比，只有同一基座与同一 tokenizer 下才是同一个量，跨模型比较没有意义。
> - 压缩倍数必须连同基线一起读，DMC 的倍数相对未压缩 MHA，而 70B 的十六倍已含架构自带的 GQA 八倍 [61]，KV-Kaizen 的 ρ 则明确相对未压缩 GQA 模型 [4]。
> - 只有绝对字节口径可以跨族比较，且必须声明是否计入缩放开销，JoLT 的每元素比特数就把每行一个 fp32 scale 摊了进去 [60]。
>
> 换言之，判断拐点是否真的移动之前，要先确认横坐标属于哪一类分母。

## 6. 检索近无损、推理脆弱：证据裁决

被压缩的缓存丢掉的是某些 token 承担的功能，而非若干 token 本身。推理轨迹里有两类内容：让答案可复原的收尾摘要与结论性陈述，以及让答案可核验的中间方程、前提检查与验证步骤 [65]。检索型任务把答案压在一个连续片段上，该片段注意力权重本就高，按注意力打分淘汰恰好留住它，准确率几乎不动。推理型任务的依赖散在几十个中间状态上，任一处缺失都会改变后续每一步的输入，于是先崩的是链条而非答案 [65]。这个区分是行为层面的，不假设 KV 状态真的分成两个部件 [65]。

独立研究给出同一方向。Sparse Frontier 在三个模型族、4B 至 72B 上按检索范围把任务分层，单查询 QA 在 1/20 预算下仍近无损，多查询检索在 1/5 至 1/10 预算即明显退化，高分散任务退化更早 [6]。SCOPE 在同一个两成预填压缩率下，PassageRetrieval 与 HotpotQA 与全缓存持平，LongGenBench 的 GSM8k+ 几乎归零 [15]。KVFundaBench 的五种淘汰方法同样把世界知识与常识列为最稳健，算术、代码与安全最先失守 [13]，而算术与安全两格的注意力分别集中在少数示例与系统提示上，失效与输出长度无关 [13]。三条线用不同分母得到同一排序，比任何单点数字都更可信。排序之外还有一个未排除的替代解释：LongGenBench 的子任务按 4K 与 8K 的输出长度设计 [15]，推理与长输出在这批语料中通常同时出现，两者尚未被分开，因此推理脆弱与长输出脆弱在这里并列存在，还无法分开陈述。

近无损的反例都需要限定。R-KV 在数学推理上报告无压缩损失，甚至在更低预算超过全缓存 [66]，但其压缩比分母是平均生成长度，两个数据集的生成长度相差数倍，各自的无损比因此不对应可比的绝对预算 [66]。KVzip 报告三到四倍压缩而损失可忽略，同时指出查询感知淘汰在跨查询复用下即使九成预算也退化 [7]。VarRate 在 LongBench 二成预算内与全缓存相差不到一分，却在同一篇论文的 RULER 混合套件上让出可观分数，并声明后者只是多样性检查而非缩放结论 [64]。同一方法的落差说明近无损属于套件，不属于方法。

支撑近无损的多半是工件。RULER 作者自述单针检索只反映浅层理解，17 个模型中除单针外几乎都随长度大幅下跌 [67]。NoLiMa 消除字面重合后，多数宣称 128K 的模型在 32K 跌破短上下文基线的一半 [68]，其分析把原因归于上下文变长后注意力难以定位而非位置编码 [68]。∞Bench 在十万 token 以上看不到稳定的位置趋势，并把与 U 形曲线的冲突归因于后者只测到 16K、模型与任务也不同 [69]，而按上下文窗口相对长度归一化的研究显示中间失落只在输入占据窗口一半以下时最强 [70]。位置效应因而随窗口占用率变化，并非固定形状。更直接的是，某方法在七位 passkey 上的满分被证明来自提示模板与短串设计，拉长 passkey 即消失 [12]。

答案不变并不等于证据仍在。在 247 条工具使用轨迹上删掉首次出现答案的区域，绝大多数仍能读出正确值，因为该值以文本形式存在于别处 [71]。同一研究还指出，淘汰时刻可得的累积注意力只能标出不必保留的部分，而标准评测把问题放进提示，使注意力天然带查询信息 [71]。固定轨迹回放显示答案准确率是最先恢复的指标，链一致性与扰动忠实度在更大预算下仍低于全缓存 [65]，而检索型任务上的损伤反而直接显现在准确率上 [65]。token 级指标偏松，代码与工具调用任务上 F1 仍高而功能正确性接近零 [39]。指令侧则表现为不同类别以不同速率失效，模型静默忽略提示的一部分，系统提示泄露成为可测后果 [72]。下表把这些工件与两侧证据并排。

**表 4. 评测工件奖励的能力、已展示的盲点与两侧代表性证据**

| 评测工件 | 奖励的能力 | 已展示的盲点 | 近无损一侧 | 退化一侧 |
| --- | --- | --- | --- | --- |
| 单针 NIAH（短 passkey） | 单点字面复制 | 提示模板与短串即可得分，拉长至 64 位后 H2O 由 100% 降至 35.0% | RocketKV 在 256 token 预算下近全缓存 [73] | 换长串后同族方法大幅下滑 [12] |
| RULER 多针/多值/多跳 | 可控数量与类型的检索 | 作者自述单针仅反映浅层理解，宣称 32K 者仅半数达标 [67] | 4 任务子集 3× 内近无损 [60] | 混合套件让出约 8 分 [64] |
| NoLiMa 潜在关联 | 无字面重合的定位 | 13 个模型中 11 个在 32K 跌破基线一半 [68] | 未报告 | 位置编码解释被排除，长度本身是限制 [68] |
| LongBench 风格短答 QA 与 token F1 | F1/ROUGE 部分匹配 | 部分匹配给分掩盖结构化输出失效 | 20% 预算内差 0.8 分 [64] | 代码格式与函数调用准确率近零而 F1 仍 >75% [39] |
| ∞Bench（>100K）与窗口归一化位置分析 | 超长真实任务 | 位置效应无一致趋势，与 U 形曲线结论冲突 [69] | 未见 | 中间失落仅在输入占窗口一半以下最强 [70] |
| 固定轨迹回放（答案-证据缺口） | 答案 + 链一致性 + 扰动忠实度 | 答案准确率最先恢复，可掩盖证据损失 | 检索型 RULER QA 的损伤在准确率上可见 [65] | 链一致性与扰动忠实度在大预算下仍低于全缓存 [65] |
| 多指令 IFEval 与系统提示泄露 | 可验证约束与不得泄露 | 指令类别以不同速率失效，多指令早于单指令退化 [72] | 淘汰与量化在越狱攻击下保持稳定 [74] | 合并式压缩使对齐模型攻击成功率 0% 升至 34% [74] |

安全影响是双向的。优化型与编码型越狱在压缩下更易失败，因为攻击依赖的注意力重定向把恶意查询推成低重要性内容，离散操作又破坏了梯度连续性 [74]。合并式压缩反向失守：浅层过度合并导致深层功能头坍缩，对齐模型对上下文攻击的接受率由零显著上升 [74]。

于是可回答的不是「压缩是否保留推理」，而是「被丢的状态承担哪类功能、用什么套件衡量」。现有证据支持检索与短答 QA 在中等预算下近无损，不足以支持算术推理、跨查询复用与结构化长输出同样安全。缺的是一次跨族、同分母、同测试床的对照，即便质量守住，节省能否变成墙钟时间仍取决于另一层。

## 7. 收益如何被系统翻译掉

把压缩比换算成墙钟时间，中间隔着一个简单却常被跳过的等式：解码一步的时间约等于权重字节加 KV 字节除以有效带宽 [8]。任何 c 倍的字节削减只能按 KV 在步时间中的占比折算，而这个占比由批量与上下文共同决定 [8]。同一项二比特量化在 Llama-3-70B 上因工作点落在交叉点两侧，效果从 1.25 倍跳到 1.91 倍 [8]。五倍稀疏在单批短上下文几乎不产生加速，到了六十四批量才给出 2.8 至 4.7 倍 [6]。张量并行还会摊薄每张卡上的带宽竞争，从而削弱甚至反转压缩的吞吐收益 [11]。从算法节省到可观测收益之间至少横着四条各自独立的折损路径。

第一条是核内摊销。注意力核只占端到端的一部分，而选择本身要在关键路径上再读一遍或再算一遍。Quest 把自注意力加速 7.03 倍，端到端解码延迟只降到 2.23 倍 [53]。MInference 的块稀疏核在百万上下文上比 FlashAttention 快 30 倍，端到端只剩十倍量级，建索引占去运行时间的可观比例 [50]，独立测量还记录它在 64K 以下因索引搜索而整体变慢 [51]。需要在线重建的谱系更极端：JoLT 的融合核在单批下比未压缩注意力慢，作者自己写明其当前价值在容量而非速度 [60]，xKV 的稠密重建使其核加速始终低于一倍 [42]。省下的字节要靠并发把新增计算摊薄，单批场景恰恰没有这份并发。

第二条是负载不均。均匀压缩下每个头的上下文等长，按固定块数分派即可，一次规划还能复用到所有层 [49]。非均匀压缩打破这两个前提：逐头长度差异让处理长序列的线程块成为决定步长的落后者，同一总缓存量下解码注意力延迟最高上涨 1.7 倍，为修正它做的逐层重规划又吃掉每次解码迭代 15% 至 20% 的时间 [9]。分配越精细，越需要配套的新调度器，否则精度上的收益会被调度成本吞掉。

第三条是传输粒度。动态选择把访问变稀疏，也把连续访问变碎片。动态稀疏注意力把瓶颈从带宽推到容量，原因很简单：所有 KV 块仍须驻留显存，才能保证任何位置随时可被选中 [10]。碎片化的后果是链路带宽不再是唯一变量，基于 memcpy 的逐块拷贝因调用开销难以用满带宽，改用单核直接加载才能并行取回 [10]。外部缓存表征给出同向证据：两个实现的有效 GPU 与 CPU 间带宽都在 24 至 26 GB/s，TTFT 差异主要来自传输粒度与是否与后续前向重叠，而非原始带宽 [75]。淘汰造成的非连续布局把这一项放大，串行 gather 随批量增大最坏可造成 37 倍的单 token 延迟 [2]。

第四条是输出长度。压缩改变的是模型分布，也改变它生成多久 [11]。以固定响应长度测吞吐会系统性高估收益。按真实分布计时，压缩的端到端优势明显收窄，GEAR 的尾延迟甚至比 FP16 更长 [11]。这个结论也要收着用，同一项测量里仅改变采样温度就使约两成样本的响应长度变化超过一半，压缩与温度处在同一量级 [11]，长度膨胀中既有压缩位移也有采样噪声。

```mermaid
flowchart LR
    A[算法节省：c 倍字节] --> B[核内摊销]
    A --> C[调度不均]
    A --> D[传输碎片]
    A --> E[生成长度膨胀]
    B --> F[可观测墙钟收益]
    C --> F
    D --> F
    E --> F
```

图 2. 算法级字节削减在到达墙钟收益前经过的四道折损。核内一道来自索引构建与在线重建占据关键路径 [50][60]。调度一道来自逐头长度不均造成的落后线程块与重规划成本 [9]。传输一道来自碎片化访问使链路带宽无法用满 [10][75]。生成一道来自压缩改变输出长度，进而改变被计时的总量 [11]。

另有三条路线不减少字节，而是把瓶颈搬到别处。卸载与分层把带宽墙换成互连墙：所有次级层都要过 PCIe，Gen5 x16 约 64 GB/s，比 HBM 低约五十倍 [8]。因此取回比重算快得多，但只要解码本身要读远端内存，这个优势立刻消失 [8][76]，分层只在复用距离远于单步解码时才成立。推测解码在长上下文里重新变得有利，因为目标模型与草稿模型共享同一次 KV 加载，拐点落在四千 token 附近 [77]，短上下文的大批量仍是它的不利区。缓存流式传输换的是另一个分母，它压的是传输体积而非运行期驻留，因此只能用已算好的 KV，编码级别按实测链路吞吐选择，赶不上期限就退回重算 [78]，传输体积约缩到四分之一 [8]。

三条路线合起来给出本节的中心判断：被报告为加速的收益有相当部分是把同样的算力装进更大的批量。R-KV 自述单批下只有轻微吞吐优势，主要收益来自压缩后能容纳更大批量 [66]。HiSparse 写得最直白，它并不让单步解码更快，只是把更大的批量装进同一块 HBM，收益也可等额换成更少的卡或更小的显存 [55]。ShadowKV 的报告方式同样落在批量上 [35]。这解释了为何吞吐提升与延迟下降经常不能并存，也解释了同一算法在不同论文里为何差出数倍：批量、上下文、硬件与分母任一改变，四条折损路径的权重都会重排。这些折损多在各自作者搭建的系统栈上测得，尚无跨系统的同工作负载对照，因此引用任何一个速度数字时，这四个前提至少要一起写明。

## 8. 架构内生稀疏与证据成熟度

前面几节的方法都装在冻结模型外面：模型照原样训练，压缩在推理时插入。前沿工作把压缩的位置搬进注意力算子与训练目标内部，理由很直接，一个选择器只有在训练中就瞄准主注意力的分布，推理时才选得准它。

按这个思路可分两族。第一族保留 softmax，在层里加一个学过的选择器。DeepSeek-V4 把每 m 个 token 的 KV 压成一条再在其上做稀疏选择，并与压缩更重的 HCA 层交错，另配一小段滑窗 KV 补局部依赖 [19]。MiniMax MSA 在标准 GQA 层旁挂一个轻量 Index Branch，只增加两个投影，为每个 GQA 组独立选 top-k 个 KV 块，Main Branch 只在这些块上做精确注意力 [18]。DeepSeek DSA 的 lightning indexer 属于同一族 [58]。第二族换掉一部分层：Kimi Linear 以 3:1 交错 KDA 与全 MLA 层，用固定大小的循环状态承担大部分历史，把全注意力层留给全局检索 [16]。

为什么选择器必须参与训练，DSA 的暖启动给出最清楚的答案。它先冻结主干、只训练索引器，以对头求和并 L1 归一化后的主注意力分布为 KL 目标，一千步即完成对齐，之后才放开全部参数做稀疏训练 [58]。理由与选择能力无关：注意力熵在训练早期迅速锐化，从第零步就 top-k 等于让选择近似随机。

代价是这笔开销不再能由外挂绕过。MSA 作者自己写明运行时长加速小于 FLOPs 削减，因为索引构建、top-k 选择、反向索引物化、query gather 与负载均衡都落在关键路径上，访存也更不规整 [18]。第三方在更新一代加速器上的测量把这一点推到极端：token 级 top-k 由 CUDA 核承担，DSA 在降低注意力算力的同时几乎没有端到端加速 [45]。同一批论文指向的修法是块化与索引共享，这正是 MSA 按组选块与 InfLLM v2 按块选的动机 [18][17]。

下表把七条路线的压缩位置、增益分母与证据等级并列。它们的缩减幅度从四分之三的 KV 用量跨到仅占基线百分之几的缓存足迹，唯有分母写在同行时数字才可比。

**表 5. 架构内生稀疏前沿的压缩位置、报告增益、分母与证据成熟度**

| 前沿／系统 | 压缩位置与机制 | 报告增益类型 | 分母／基线 | 释放工件 | 质量证据等级 |
| --- | --- | --- | --- | --- | --- |
| DeepSeek-V4（CSA＋HCA） | 层内 KV 压缩后稀疏选择并与重压缩层交错，KV 的 RoPE 维存 BF16、其余存 FP8 | KV 足迹约 2%（1M），相对 V3.2 为 10% KV、27% 单 token 推理 FLOPs | BF16 GQA8、头维 128，基线为 V3.2 | 模型检查点与开源实现 | 作者自报基准＋厂商内部 85 人问卷 |
| MiniMax MSA | GQA 旁 Index Branch 按组选块，Main Branch 在选中块上精确注意力 | 每 token 注意力 FLOPs 28.4×（1M），H800 上 14.2× 预填、7.6× 解码墙钟 | 同头配置稠密 GQA | 推理核＋109B 原生多模态模型 | 作者自报基准持平 |
| DeepSeek DSA（V3.2） | lightning indexer＋token 级 top-k，经 1000 步／2.1B token 暖启动后全参数稀疏训练 | 稀疏注意力替换原 MLA 路径 | V3.1-Terminus | 检查点 | 自报基准，第三方测端到端加速有限 |
| Kimi Linear | KDA 与全 MLA 按 3:1 交错，全注意力层用 NoPE | KV 用量最多 −75%，1M 解码吞吐最多 6×，预填 2.3× 与 2.9× | 同配方全 MLA | KDA 核、vLLM 集成、预训练与指令检查点 | 同配方对照，作者自报 |
| MiniCPM4／CPM.cu | InfLLM v2 可训练块稀疏，与量化、投机采样同一端侧运行时 | 81% 注意力稀疏下可比全注意力，RULER 加权平均低 3.09 个百分点 | 同规模全注意力版 | 0.5B 与 8B 权重、CPM.cu | 自报基准＋NIAH |
| InfiniPot-V | 训练免费、查询无关，达阈值即按 TaR／VaN 压缩，硬性长度无关内存上限 | 峰值显存最多 −94%，压缩开销约 0.5% | 全缓存基线 | 代码 | 四个 MLLM 上自报 |
| Sparse-dLLM | 双向动态淘汰＋稀疏注意力，缓存更新延迟一步 | 吞吐最多 10×，峰值显存接近不变 | vanilla dLLM | 代码 | 自报，代码任务劣于基线 |

“已部署”在这里有一个可核对的含义：权重、算子与推理路径被释放。Kimi Linear 开源 KDA 核与 vLLM 集成，且不改动缓存与调度接口 [16]。MiniCPM4 以两个规模发布，CPM.cu 把稀疏注意力、量化与投机采样装进同一运行时 [17]。MiniMax 与 DeepSeek 分别放出核、模型与检查点 [18][19]。质量一侧停在作者自报的基准持平：MiniCPM4 的稀疏版与全注意力版平均分几乎相同，RULER 加权平均则差几分 [17]。最接近人类判断的证据是厂商对内部使用者的问卷 [19]，覆盖真实 serving 的研究只测成本与首 token 延迟 [20]。成熟的是工件，不是“原生稀疏在服务中不掉质量”这一结论。

三处张力尚未收口。多轮解码最严重：关键 KV 在单轮内稳定、跨查询显著变化，把稀疏延伸到解码严重退化，稀疏编码配稠密解码则稳健 [59]，而这恰是这些架构出货的用法。混合架构的跨请求复用同样脆：把全部缓存循环状态精确合成在 Mamba-2 上只剩四成多的质量，换成单块初始化即回到八成以上，两个 GDN 模型上两者持平 [79]，可见更讲原理的合成是架构特异的风险，而非正确性。反方向也有出路：把硬性内存上限写进框架、压缩时不看查询，绕开了复用与查询不确定的问题 [80]。扩散语言模型的双向注意力没有初始汇结构，得到的是另一套尚未定论的稀疏证据 [81]。

## 9. 统一约束、证据缺口与下一步

三条主线可以收成一句：压缩是在缓存张量的某个轴上花预算，收益能否相乘取决于两族冗余是否真的不重叠，而分母本身还在移动。四条谱系各自只在一个轴上下注，正交性在论文里常被写成可叠加，跨族对照却少有人做，KV-COBRA 自己就把比较限定在同一组秩与比特上并明确排除淘汰 [21]。漏掉的另一半是权重轴：解码的权重流量与缓存流量之间存在一条交叉批量，权重量化把它下拉数倍，对称量化缓存又把交叉点推回原处 [24]。缓存压缩值多少因此取决于同一次部署里权重被如何处理，这层耦合尚未进入任何压缩比的讨论。

质量一侧更难回答的是损失先落到哪类功能上，而批判性证据已经跑到方法宣称前面。受控轨迹回放显示压缩模型可以保住最终答案，而推理链条与扰动忠实度同时退化 [65]。多轮共享上下文构成独立的一档，缓存只压一次再复用与逐查询重压是两种能力 [7][59]。稀疏度随序列长度放宽则说明固定预算在生产里本就不最优 [6]。三者互不否定，共同取消了“安全压缩比”这个提法。

系统一侧的折损路径之间也并不独立。索引开销要靠更大批量摊薄，批量一大每步缓存字节又上去。负载均衡要靠静态规划，而它与非均匀压缩天然冲突。吞吐统计要靠固定响应长度，压缩本身却改变生成长度 [11]。所以把比值换成吞吐需要专门系统：Tangram 把贡献定在把压缩比换成实测吞吐，压缩比继承自底层方法 [9]，HiSparse 把收益记在批量迁移上 [55]，张量并行还会削弱甚至反转这份收益 [11]。

由此最该补的是一项可比性基础设施。现有对照多限定在同族同轴且不报端到端延迟 [21]，效率评估按固定长度进行 [11]，连上游框架版本变化都能带来成倍的内存差异 [12]。可行做法是先声明权重与缓存的交叉批量、上下文与批量，再在同一框架下给出以字节为横轴的精度曲线。KVDiagnosis 的成对运行共享提示、分词器、参考与解码器，已提供可复制的骨架 [82]，安全审计也在单一代码库上跨方法与模型做对照 [74]。代价是统一测试床会削掉各方法自己调出的最佳工作点，只能用同时声明该工作点来补偿。

多轮与长输出需要独立的评价档位。现有方法适配到查询无关框架上本就次优 [7]，改进路线或学一个恢复缓存 [63]，或保留未选中项换取访存节省而放弃容量节省 [73]。判别性设计是同预算、跨骨干、缓存只压一次，并同时报单查询与复用两格。配对比较在这种设置下把多数格判为打平 [64]，样本量必须够分辨几分的差距，单点领先不能当结论。

原生稀疏与混合架构欠的是复用与多轮保证。厂商报告的是自选基准上的持平 [18][58]，而第三方测量给出的执行建议是改用块级执行或跨层共享索引 [45]。按组固定块数的轻量核正落在这条建议上 [18]，但它可达的稀疏度受块大小限制，而短序列本就不容忍高稀疏 [6]。混合架构还要单独回答跨请求复用的正确性，把全部循环状态精确合成在某个架构上是会掉质量的 [79]。

服务侧的质量证据仍然缺位。现有的生产研究只测成本与首 token 延迟 [20]，最接近人类判断的是竞技场 Elo 对照与厂商内部问卷 [58]，两者都不是受控的 A/B。可行的是一次固定流量与提示集的双臂上线，同时报分位延迟、成本与人工或强模型评判的质量，并把对抗性用例纳入 [74]。它的限制是需要真实流量，且在此尺度上对低频失败模式不敏感。

演进路径因此可以读作三级位移。第一级动架构常数，MQA/GQA/MLA 把每 token 字节压下一个固定倍数，不触及长度与批量的乘积。第二级把预算分配到缓存的各条轴上，四条谱系各自有效，只在冗余不重叠时相乘。第三级把选择写进算子与训练目标，块化、索引器与混合循环状态同内核一起设计，代价是选择税从推理期挪进训练期，却仍留在关键路径上。接下来值得追的是两项可检验的承诺：以字节为共同货币、连同工作点一起报告的精度曲线，以及对复用、长输出与结构化生成的质量保证。采用顺序最终由经济学决定，当权重而非缓存是瓶颈时，任何比值都换不来墙钟收益。

## 数据与证据可用性

证据基础来自 OpenAlex、Semantic Scholar（内部 API）、Crossref、arXiv 的检索结果与已读取的论文全文，覆盖学术论文、预印本、厂商技术报告与开源工件说明。研究问题未给出截止日期。以下只列影响结论的未取得全文、未读取图表或检索无匹配记录。

- Sparse Frontier（DOI 10.48550/arXiv.2504.17768）的 KV 成本占比分解图未直接读取。正文对 KV 份额的表述依据已读取的批次条件与大批量加速区间 [6]，不引用该图的逐项百分比。
- 静态稀疏注意力的原始论文 Sparse Transformer（DOI 10.48550/arxiv.1904.10509）、Longformer（DOI 10.48550/arxiv.2004.05150）、BigBird（DOI 10.48550/arxiv.2007.14062）全文未取得，仅通过综述与相关工作段落读取。ETC 仅二手引用。这影响正文对静态一代实践限制的归属。
- MiniMax MSA 的基准表未读取，只有摘要级持平结论可核。DOI 10.48550/arxiv.2606.13392。正文对逐项基准表现的表述因此受限。
- DeepSeek-V4 技术报告的对比图未读取，仅读取正文中的 KV 与单 token FLOPs 比例。正文对缩减来源的逐层归因因此受限。
- KVDiagnosis 的指标定义段落未读取（DOI 10.48550/arxiv.2608.09412）。仅验证研究问题与成对运行设计。正文对诊断量及其分母的陈述因此受限。
- 在 OpenAlex、Semantic Scholar、Crossref、arXiv 中未检索到生产环境 A/B 或人工评分质量报告，也未检索到跨族同分母同测试床对照。正文关于部署质量与跨族比较的结论因此只依据间接证据。

## References

[1] Coleman Richard Charles Hooper et al. "KVQuant: Towards 10 Million Context Length LLM Inference with KV Cache Quantization." *ArXiv*, 2024. DOI: 10.48550/arxiv.2401.18079

[2] Akshat Ramachandran et al. "ThinKV: Thought-Adaptive KV Cache Compression for Efficient Reasoning Models." *arXiv (Cornell University)*, 2025. DOI: 10.48550/arxiv.2510.01290

[3] Hossein Entezari Zarch et al. "DELTA: Dynamic Layer-Aware Token Attention for Efficient Long-Context Reasoning." *ArXiv*, 2025. DOI: 10.48550/arxiv.2510.09883

[4] Joao Monteiro et al. "KV-Kaizen: Learning Context-Adaptive Cache Compression Choices." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2609.37988

[5] Haoyang Li et al. "A Survey on Large Language Model Acceleration based on KV Cache Management." *Transactions on machine learning research*, 2024. DOI: 10.48550/arxiv.2412.19442

[6] Piotr Nawrot et al. "The Sparse Frontier: Sparse Attention Trade-offs in Transformer LLMs." *ArXiv*, 2025. DOI: 10.48550/arxiv.2504.17768

[7] Jang-Hyun Kim et al. "KVzip: Query-Agnostic KV Cache Compression with Context Reconstruction." *ArXiv*, 2025. DOI: 10.48550/arxiv.2505.23416

[8] Tejinder Singh. "The KV Cache Is the New Memory Wall." *ArXiv*, 2026. DOI: 10.48550/arxiv.2609.30854

[9] Hyungmin Kim et al. "Tangram: Unlocking Non-Uniform KV Cache Compression for Efficient Multi-turn LLM Serving." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2606.06302

[10] Qi-Hui Zhou et al. "SparseServe: Unlocking Parallelism for Dynamic Sparse Attention in Long-Context LLM Serving." *Proceedings of the 40th ACM International Conference on Supercomputing*, 2025. DOI: 10.1145/3797905.3800528

[11] Wei Gao et al. "Rethinking Key-Value Cache Compression Techniques for Large Language Model Serving." *ArXiv*, 2025. DOI: 10.48550/arxiv.2503.24000

[12] Jiayi Yuan et al. "KV Cache Compression, But What Must We Give in Return? A Comprehensive Benchmark of Long Context Capable Approaches." 2024. DOI: 10.48550/arxiv.2407.01527

[13] Xiang Liu et al. "Semantic Integrity Matters: Benchmarking and Preserving High-Density Reasoning in KV Cache Compression." 2025.

[14] Bo-Kai Lin et al. "MatryoshkaKV: Adaptive KV Compression via Trainable Orthogonal Projection." *ArXiv*, 2024. DOI: 10.48550/arxiv.2410.14731

[15] Jialong Wu et al. "SCOPE: Optimizing Key-Value Cache Compression in Long-context Generation." *ArXiv*, 2024. DOI: 10.48550/arxiv.2412.13649

[16] Yu Zhang et al. "Kimi Linear: An Expressive, Efficient Attention Architecture." *ArXiv*, 2025. DOI: 10.48550/arxiv.2510.26692

[17] Chao-Jun Xiao et al. "MiniCPM4: Ultra-Efficient LLMs on End Devices." *ArXiv*, 2025. DOI: 10.48550/arxiv.2506.07900

[18] Xunhao Lai et al. "MiniMax Sparse Attention." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2606.13392

[19] DeepSeek-AI et al. "DeepSeek-V4: Towards Highly Efficient Million-Token Context Intelligence." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2606.19348

[20] Elias Lumer et al. "Don't Break the Cache: An Evaluation of Prompt Caching for Long-Horizon Agentic Tasks." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2601.06007

[21] Sihyeon Ha et al. "KV-COBRA: KV Cache Compression via Co-Optimized Bit-Rank Allocation." *ArXiv*, 2026. DOI: 10.48550/arxiv.2609.24298

[22] Guangxuan Xiao et al. "DuoAttention: Efficient Long-Context LLM Inference with Retrieval and Streaming Heads." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2410.10819

[23] Joshua Ainslie et al. "GQA: Training Generalized Multi-Query Transformer Models from Multi-Head Checkpoints." *Proceedings of the 2023 Conference on Empirical Methods in Natural Language Processing*, 2023. DOI: 10.48550/arxiv.2305.13245

[24] Rajarshi Chowdhury. "I/o for LLM inference: a survey of storage and memory bottlenecks." *Artificial Intelligence Review*, 2026. DOI: 10.1007/s10462-026-11651-1

[25] Tri Dao et al. "FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness." *ArXiv*, 2022. DOI: 10.52202/068431-1189

[26] Guangxuan Xiao et al. "Efficient Streaming Language Models with Attention Sinks." *arXiv (Cornell University)*, 2023. DOI: 10.48550/arxiv.2309.17453

[27] Sara Rizwan et al. "Do New Attention Mechanisms Actually Fix Attention Sinks at Million-Token Context?" *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2609.08574

[28] Huiqiang Jiang et al. "LLMLingua: Compressing Prompts for Accelerated Inference of Large Language Models." 2023. DOI: 10.48550/arxiv.2310.05736

[29] Jing-Yang Yuan et al. "Native Sparse Attention: Hardware-Aligned and Natively Trainable Sparse Attention." *ArXiv*, 2025. DOI: 10.48550/arxiv.2502.11089

[30] Josef Chen. "Memory-Bound but Not Bandwidth-Limited: The Physical AI Inference Gap in Batch-1 LLM Decode." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2605.30571

[31] Suyu Ge et al. "Model Tells You What to Discard: Adaptive KV Cache Compression for LLMs." *ArXiv*, 2023. DOI: 10.48550/arxiv.2310.01801

[32] Noam Shazeer. "Fast Transformer Decoding: One Write-Head is All You Need." *arXiv (Cornell University)*, 2019. DOI: 10.48550/arxiv.1911.02150

[33] DeepSeek-AI et al. "DeepSeek-V2: A Strong, Economical, and Efficient Mixture-of-Experts Language Model." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2405.04434

[34] Vinay Joshi et al. "QCQA: Quality and Capacity-aware grouped Query Attention." *ArXiv*, 2024. DOI: 10.48550/arxiv.2406.10247

[35] Sun, Hanshi et al. "ShadowKV: KV Cache in Shadows for High-Throughput Long-Context LLM Inference." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2410.21465

[36] Libo Sun et al. "MoE-nD: Per-Layer Mixture-of-Experts Routing for Multi-Axis KV Cache Compression." *ArXiv*, 2026. DOI: 10.48550/arxiv.2604.17695

[37] Zhenyu (Allen) Zhang et al. "H2O: Heavy-Hitter Oracle for Efficient Generative Inference of Large Language Models." *ArXiv*, 2023. DOI: 10.48550/arxiv.2306.14048

[38] Zirui Liu et al. "KIVI : Plug-and-play 2bit KV Cache Quantization with Streaming Asymmetric Quantization." *arXiv (Cornell University)*, 2023. DOI: 10.13140/rg.2.2.28167.37282

[39] Jiayi Yao et al. "VeriCache: Turning Lossy KV Cache into Lossless LLM Inference." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2605.17613

[40] Chi-Chih Chang et al. "Palu: Compressing KV-Cache with Low-Rank Projection." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2407.21118

[41] Akide Liu et al. "MiniCache: KV Cache Compression in Depth Dimension for Large Language Models." *ArXiv*, 2024. DOI: 10.48550/arxiv.2405.14366

[42] Chi-Chih Chang et al. "xKV: Cross-Layer KV-Cache Compression via Aligned Singular Vector Extraction." 2025.

[43] Yixuan Wang et al. "CommonKV: Compressing KV Cache with Cross-layer Parameter Sharing." *ArXiv*, 2025. DOI: 10.48550/arxiv.2508.16134

[44] June Yong Yang et al. "No Token Left Behind: Reliable KV Cache Compression via Importance-Aware Mixed Precision Quantization." *ArXiv*, 2024. DOI: 10.48550/arxiv.2402.18096

[45] Yu-Tao Sun et al. "Efficient attention mechanisms for large language models." *Patterns*, 2025. DOI: 10.1016/j.patter.2026.101594

[46] Rewon Child et al. "Generating Long Sequences with Sparse Transformers." *arXiv (Cornell University)*, 2019. DOI: 10.48550/arxiv.1904.10509

[47] Wenhan Xiong et al. "Simple Local Attentions Remain Competitive for Long-Context Tasks." *arXiv (Cornell University)*, 2021. DOI: 10.48550/arxiv.2112.07210

[48] Manzil Zaheer et al. "Big Bird: Transformers for Longer Sequences." *arXiv (Cornell University)*, 2020. DOI: 10.48550/arxiv.2007.14062

[49] Zihao Ye et al. "FlashInfer: Efficient and Customizable Attention Engine for LLM Inference Serving." *arXiv (Cornell University)*, 2025. DOI: 10.48550/arxiv.2501.01005

[50] Huiqiang Jiang et al. "MInference 1.0: Accelerating Pre-filling for Long-Context LLMs via Dynamic Sparse Attention." *ArXiv*, 2024. DOI: 10.48550/arxiv.2407.02490

[51] Yizhao Gao et al. "SeerAttention: Learning Intrinsic Sparse Attention in Your LLMs." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2410.13276

[52] Lai, Xunhao et al. "FlexPrefill: A Context-Aware Sparse Attention Mechanism for Efficient Long-Sequence Inference." *arXiv (Cornell University)*, 2025. DOI: 10.48550/arxiv.2502.20766

[53] Tang, Jiaming et al. "Quest: Query-Aware Sparsity for Efficient Long-Context LLM Inference." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2406.10774

[54] Enzhe Lu et al. "MoBA: Mixture of Block Attention for Long-Context LLMs." *ArXiv*, 2025. DOI: 10.48550/arxiv.2502.13189

[55] Zhi-Qiang Xie et al. "HiSparse: Scaling Sparse-Attention Decoding with Hierarchical KV Cache Management." *ArXiv*, 2026. DOI: 10.48550/arxiv.2608.07009

[56] Wenhao Wu et al. "Retrieval Head Mechanistically Explains Long-Context Factuality." *ArXiv*, 2024. DOI: 10.48550/arxiv.2404.15574

[57] Weilin Zhao et al. "InfLLM-V2: Dense-Sparse Switchable Attention for Seamless Short-to-Long Adaptation." *ArXiv*, 2025. DOI: 10.48550/arxiv.2509.24663

[58] DeepSeek-AI et al. "DeepSeek-V3.2: Pushing the Frontier of Open Large Language Models." *ArXiv*, 2025. DOI: 10.48550/arxiv.2512.02556

[59] Yucheng Li et al. "SCBench: A KV Cache-Centric Analysis of Long-Context Methods." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2412.10319

[60] Rahul G. Krishnan et al. "A JoLT for the KV cache: Near-Lossless KV Cache Compression via Joint Rank-bit Allocation." 2026.

[61] Piotr Nawrot et al. "Dynamic Memory Compression: Retrofitting LLMs for Accelerated Inference." 2024. DOI: 10.48550/arxiv.2403.09636

[62] Yuan Feng et al. "Ada-KV: Optimizing KV Cache Eviction by Adaptive Budget Allocation for Efficient LLM Inference." *neural information processing systems*, 2025. DOI: 10.52202/085713-3773

[63] Changwoo Baek et al. "RestoreKV: Recovering Full-Cache Behavior Under Aggressive Query-Agnostic KV Cache Eviction." *ArXiv*, 2026. DOI: 10.48550/arxiv.2608.01247

[64] Shahrzad Esmat et al. "VarRate: Training-Free Variable-Rate KV Cache Compression for Long-Context LLMs." *ArXiv*, 2026. DOI: 10.48550/arxiv.2607.15498

[65] Mengting Ai et al. "Does Accuracy Equal Evidence? Reasoning Faithfulness under KV Cache Compression." *Findings of the Association for Computational Linguistics: EMNLP (Findings of EMNLP)*, 2026. DOI: 10.48550/arxiv.2608.01631

[66] Ze-Fan Cai et al. "R-KV: Redundancy-aware KV Cache Compression for Reasoning Models." *Advances in neural information processing systems*, 2025. DOI: 10.52202/085713-2038

[67] Cheng-Ping Hsieh et al. "RULER: What's the Real Context Size of Your Long-Context Language Models?" *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2404.06654

[68] Ali Modarressi et al. "NoLiMa: Long-Context Evaluation Beyond Literal Matching." *arXiv (Cornell University)*, 2025. DOI: 10.48550/arxiv.2502.05167

[69] Xinrong Zhang et al. "∞Bench: Extending Long Context Evaluation Beyond 100K Tokens." *ArXiv*, 2024. DOI: 10.48550/arxiv.2402.13718

[70] Blerta Veseli et al. "Positional Biases Shift as Inputs Approach Context Window Limits." *arXiv (Cornell University)*, 2025. DOI: 10.48550/arxiv.2508.07479

[71] Zefeng Cai et al. "Compute Globally, Materialize Locally: The Memory Contract of Sparse Event-KV." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2607.23693

[72] A. Chen et al. "The Pitfalls of KV Cache Compression." *Proceedings of the conference - Association for Computational Linguistics. Meeting*, 2026. DOI: 10.18653/v1/2026.acl-long.1926

[73] Payman Behnam et al. "RocketKV: Accelerating Long-Context LLM Inference via Two-Stage KV Cache Compression." *arXiv (Cornell University)*, 2025. DOI: 10.48550/arxiv.2502.14051

[74] Xiaoxiao Ma et al. "When Efficiency Meets Safety: A Benchmark Security Analysis of KV Cache Compression in Large Language Models." *Proceedings of the 64th Annual Meeting of the Association for Computational Linguistics (Volume 1: Long Papers)*, 2026. DOI: 10.18653/v1/2026.acl-long.1123

[75] Joseph Kanichai et al. "Building py-kvcache: A Performance Characterization of External KV Caching for vLLM with NVMe SSDs." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2609.11744

[76] Srikanta Datta Tumkur et al. "Where Should the KV Cache Live? Placement Policies Across GPU, CPU, and SSD for Long-Lived Sessions." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2609.16215

[77] Ranajoy Sadhukhan et al. "MagicDec: Breaking the Latency-Throughput Tradeoff for Long Context Generation with Speculative Decoding." *arXiv (Cornell University)*, 2024. DOI: 10.48550/arxiv.2408.11049

[78] Yu-Han Liu et al. "CacheGen: KV Cache Compression and Streaming for Fast Large Language Model Serving." *Proceedings of the ACM SIGCOMM 2024 Conference*, 2023. DOI: 10.1145/3651890.3672274

[79] Yirui Liu et al. "LinearKV: One Cached State Suffices for Position-Independent Caching in Hybrid LLMs." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2608.11231

[80] Minsoo Kim et al. "InfiniPot-V: Memory-Constrained KV Cache Compression for Streaming Video Understanding." *ArXiv*, 2025. DOI: 10.48550/arxiv.2506.15745

[81] Song, Yuerong et al. "Sparse-dLLM: Accelerating Diffusion LLMs with Dynamic Cache Eviction." *AAAI Publications (The Association for the Advancement of Artificial Intelligence (AAAI))*, 2025. DOI: 10.48550/arxiv.2508.02558

[82] Chen Qiu et al. "KVDiagnosis: A Diagnostic Benchmark for KV-Cache Compression in Long-Context Language Models." *arXiv (Cornell University)*, 2026. DOI: 10.48550/arxiv.2608.09412