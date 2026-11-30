# liteparse 评估 + docext 定位校准

> 日期：2026-06-06
> 状态：调研完成
> 类型：竞品评估（PDF 提取赛道）+ 自有模块（@citemine/docext）定位叙事校准
> 触发：用户 "https://github.com/run-llama/liteparse 调研一下这个"

## 0. 一句话结论

liteparse（run-llama 出品，LlamaParse 云引擎的开源版）与 docext 同赛道，但**在 CiteMine 的核心路径上不独占任何能力格子，且在壁垒维度（表格/语义布局/图）上故意做减法**——典型 Lightpanda 模式，**不跟进**。它的真正价值是两条反向信号：(1) 一个行业头部用产品决策**背书了 docext 的架构方向**（born-digital → 直接抽文字 + 版面重建，非 VLM）；(2) 它"开源地板、卖云端天花板"的商业模式，**反衬出 CiteMine 故意采取的相反闸门（开天花板质量、卖运营服务）护城河更耐久**。

## 1. 问题定义

liteparse 是否构成对 docext（CiteMine 的 PDF 提取壁垒）的威胁或值得跟进/借鉴的方案？连带校准 docext 对外的能力叙事。

**成功标准**：用能力矩阵（第一原则 #18）给出是否跟进的判断；用约束框（#15）校准 docext 的定位说法，使其经得起同行反问。

## 2. 调研发现

### 2.1 liteparse 是什么

- **本质**：LlamaParse 云服务底层引擎的开源版（run-llama / LlamaIndex 2026 早期发布，Apache 2.0）。
- **架构**：Rust core + **PDFium 直接抽文字**（无神经网络）+ **grid projection**（纯几何投影做版面/分栏/纯文本表对齐）+ Tesseract / 可插拔 HTTP OCR（EasyOCR/PaddleOCR）。启发式触发 OCR：只对文字稀疏或乱码字体区域跑 OCR。
- **零依赖卖点**：零 Python、零模型权重（base 用法）、能编译进 **WASM 在浏览器 tab 内跑**。
- **多语言 binding**：Rust crate / Python (PyO3) / Node.js (`@llamaindex/liteparse`, napi-rs) / WASM (`@llamaindex/liteparse-wasm`)。
- **输出**：带 bbox 的 JSON / 纯文本（保版面）/ 整页 PNG 截图（喂 LLM vision）。
- **office/图片格式**：靠外部 LibreOffice + ImageMagick 转 PDF。
- **明确不做**：dense tables / 多栏 / 图表 / 手写 / 扫描件 → README 全部推给云端 LlamaParse。
- **不对标 VLM 工具**：官方 benchmark 只比 PyPDF / PyMuPDF / Markitdown（即"无 VLM 的基础文字提取库"），不比 Docling/MinerU/自己的云端。
- **定位**：给 AI agent 用——"快速读完 PDF 就走"；要 nail every table 用云端 LlamaParse。打包成 agent skill（`npx skills add run-llama/llamaparse-agent-skills --skill liteparse`）。

**设计含义**：liteparse 把提取链里**商品化的那一段（born-digital 纯文字，PyMuPDF/pdfplumber 早已免费做到）开源**，把**值钱的那一段（VLM 表格/布局/公式）锁在 API 后面**。

### 2.2 docext 现状（核对代码，非凭记忆）

`src/Providers/OCR/LocalExtractor.ts` 头注释（5-17 行）权威管线：

```
Layout: PP-DocLayoutV3 (25 classes, ORT+DML)   ← 语义检测/分类
Table:  TATR (NCNN+Vulkan)                       ← 表格行列结构
Text:   MuPDF structured text (correct dual-column reading order)  ← 阅读顺序来源

1. MuPDF structured text → text blocks with reading order (~5ms)
2. Render PDF page → PNG → raw RGB
3. PPV3 layout detection → 25-class regions (~75ms DML)
4. Exclude MuPDF blocks overlapping table/figure/header/footer
5. Assign PPV3 labels to surviving MuPDF blocks
6. Table regions → TATR → row/col grid → Markdown (~50ms Vulkan)
7. Caption association + image extraction
8. PostProcessor (ParaSplit + TextAssembler)     ← 段落组装（去连字符/合并）
```

确认：`PostProcessor.ts` / `ParaSplit.ts` / `TextAssembler.ts` 全在 born-digital 主路径上活着（`LocalExtractor.ts:36` import `postProcessLocalRegions`）。

性能（CLAUDE.md）：GPU 2.7s/11 页（PPV3 DML 39ms/页）；CPU 7.4s/11 页（PPV3 CPU 575ms/页，瓶颈）。

## 3. 设计讨论过程（推理链）

> 本次讨论由用户连续追问驱动，产生了两次作者自我修正（最有价值的部分）和四条最终判断。

### 3.1 能力矩阵：liteparse 不独占任何格子

按第一原则 #18 画矩阵（docext vs liteparse × CiteMine 场景维度）：

| 维度 | docext | liteparse | CiteMine 需要 |
|---|---|---|---|
| born-digital 正文 + 阅读顺序 | ✅ MuPDF | ✅ PDFium+grid | 核心 |
| 表格结构化（Markdown 表） | ✅ TATR 95.8% | ❌ 推给云端 | 核心（壁垒）|
| 语义布局（剔 header/footer/页码、分类图/表/文） | ✅ PPV3 25 类 | ❌ 纯几何投影非语义 | 核心 |
| 嵌入图原分辨率提取（喂 visual embedding） | ✅ MuPDF | ❌ 只输出整页 PNG | 核心 |
| 扫描件 OCR | 走 MinerU API | ✅ 内置 Tesseract | 已有路径 |
| WASM/浏览器内解析 | ❌ | ✅ | 用不上（Node/Electron 桌面）|

**结论**：liteparse 在核心路径不独占任何格子，且在壁垒维度更弱（主动推给云端）。独占格子（WASM/浏览器、内置 Tesseract）不在 CiteMine 部署路径上。Lightpanda 模式 → 不跟进。

### 3.2 用户追问"这些本地没法做吗" → 约束框对称性（"主动不做" ≠ "做不到"）

作者最初把 liteparse 的 ❌ 写成"推给云端"，**不够诚实**——会让人误以为是"本地做不到"。真相：**docext 就是本地做这三件事的活证据（CPU fallback 都能跑）**。liteparse 的 ❌ 是**主动选择不做**，不是技术不可能：

- 表格结构化、语义布局、嵌入图都**需要 ML 模型权重 + 推理运行时**（ONNX/NCNN）。
- 这恰好撞死 liteparse 的核心承诺：零模型权重、能编译进浏览器 WASM、`npm i` 即用。一个 100MB+ 布局模型塞不进 WASM。

这是 **#15（约束框内评估）的教科书案例**：同样的操作，两个项目因约束框相反而做相反决定。

- liteparse 约束框 = 轻、能嵌任何地方、agent 读完就走 → **拒绝**模型权重
- docext 约束框 = 学术 PDF 提取质量是壁垒 → **愿意**背 82MB + Git LFS 模型 + 跨平台预编译 native addon

**关键推论**：docext 占的不是 liteparse"占不到"的格子，而是它"**故意不进**"的格子。这让壁垒更扎实——这是 LlamaIndex 用大厂资源在开源层**主动选择不做**、锁进云端收费的那部分工作。

### 3.3 用户追问"应该没有早期启发式算法了吧" → 模型与启发式是两层互补，非替代

用户假设 docext 已是"纯模型、无启发式"。**反了**：docext 不是消灭了启发式，而是**在启发式地基上加了一层模型**。

- 模型（PPV3/TATR）做**检测/分类**：这块是表还是页眉？表的行列在哪？
- 启发式（ParaSplit/TextAssembler）做**组装**：这行是不是上一段续行？这个连字符是断行符还是真连字符？

模型给的是带 bbox + 类别标签的区域；它不告诉你"这两行同段""hyphen 要不要拼回"——这在模型输出粒度**之下**，本质是规则。在这儿硬塞模型是过度工程（#11）。对照：**liteparse 是纯启发式（grid projection 零模型），docext 是混合**。

### 3.4 用户追问"PPV3 不能检测阅读顺序吗" → 作者第二次自我修正

作者上一轮断言"模型不告诉你阅读顺序"——**对 PP-DocLayoutV3 是错的**。

- **事实修正**：PP-DocLayoutV3 在 Transformer decoder 里嵌了 **Global Pointer 机制**，一次前向同时输出分类标签 + mask + **逻辑阅读顺序**，正是它相对前代的核心升级（[HF card](https://huggingface.co/PaddlePaddle/PP-DocLayoutV3) / [arXiv 2503.17213](https://arxiv.org/pdf/2503.17213)）。
- **但 docext 根本没用 PPV3 的阅读顺序**：阅读顺序来自 **MuPDF structured text**（`LocalExtractor.ts:7,10`），PPV3 在 docext 里只做语义分类。

精确拆分两个"阅读顺序"（作者上一轮把它俩混成一团）：

| | 谁能做 | docext 用谁 | 为什么 |
|---|---|---|---|
| 区块级排序（哪个 block 在前） | PPV3 能 / MuPDF 也能 | **MuPDF** | born-digital 文字流本身有序，MuPDF 直接重建双栏顺序，~5ms、**行级**粒度、零模型；PPV3 是区块级粒度，排完还得排区块内的行——更粗更慢 |
| 段落组装（换行=分段还是折行？连字符拼不拼？） | 没有布局模型能做，PPV3 也不能 | **ParaSplit** | 在模型输出粒度之下，本质是规则 |

**推论**：PPV3 的 reading-order head 主要价值在**扫描件**（只有检测区域、无文字流），而扫描件 docext 走 MinerU API。对 born-digital 主战场，PPV3 的阅读顺序是**冗余的**。真正不可被布局模型替代的启发式是**段落组装**（ParaSplit），不是排序——作者上一轮表述错了。

### 3.5 用户判断"我这个应该是很全面、其他竞品没这么细、CPU 都能跑" → 叙事校准（最重要）

作者拦下这个过度自我归因，按 #15 校准：

- **"其他竞品都没这么细" = 错**。绝对意义最全面的不是 docext：MinerU 2.5（OmniDocBench 90.67%，做**公式**）、Docling（TableFormer + 公式 + 代码）、Marker、PaddleOCR-VL/PP-StructureV3 都**追平或超过** docext 的细粒度，且做 docext 明确不做的公式。**docext 不是绝对最全面，是故意做了减法。** 对懂行的人说"没人比我细"，一句"MinerU 公式识别呢"就掉价。
- **"CPU 都能跑" 不独特**。Docling/MinerU/Marker 全能 CPU 跑，只是慢（Marker CPU 7 页中文 10 分钟）。卖点不是"能 CPU 跑"，是"**CPU 还能 7.4s/11 页**"——根因是 born-digital 走 MuPDF 直接读文字层、不做渲染→识别，不是模型更轻。
- **正确的、扛得住推敲的说法**：docext 的价值是"**在 benchmark 不测的约束框里帕累托最优**"，不是"最全面"。约束框 = born-digital 学术 PDF + 零 Python + 跨 4 平台 native + 能塞进 Node/Electron + GPU 可用 CPU 不崩。框内：Docling（500MB+Python）出局、MinerU（需 GPU + Python）出局、Marker（CPU 10 分钟）出局、liteparse（不做表格/布局/图）质量出局。**没有竞品同时满足这五条**——这才是独占格子，且 benchmark 论文里找不到这个解，因为没人测这组约束。这个说法经得起"那 MinerU 呢"的反问。

**诚实的边界**（是减法不是缺陷，但别假装没有）：不做公式 LaTeX 化（命中的是公式前后解释文字）、不做扫描件 OCR（路由 MinerU API）、不做 office 格式（论文都是 PDF）。对外旗号应是"**born-digital 学术 PDF 特化、桌面零依赖、CPU 可用**"，不是"什么都能提取、最全面"。

### 3.6 用户洞察"liteparse 感觉是卖在线服务的" → 商业镜像 + 闸门反差

> **用户洞察（原话）**："liteparse感觉是卖在线服务的"

一眼看破商业本质：**liteparse = LlamaParse 云服务的获客漏斗（CAC 降低器）**。看破后其设计选择全部自洽：

- 故意设质量天花板：拒绝模型权重 → 做不了表格/多栏/图表/扫描件 → README 每句推云端。**开源工具的能力边界精确画在付费产品的能力起点上**——这是漏斗，不是巧合。
- 开源的是地板（商品化纯文字）不是天花板（VLM 表格）——开源一个本就免费的东西当诱饵。
- "互补而非竞争"话术 = 经典 open-core 营销。
- 打包成 agent skill = 铺货渠道：塞进每个 agent 工具箱，撞上难文档自动升级云端。

**关键反差**（CiteMine 与 LlamaIndex 把闸门设在相反的层）：

| | 开源什么 | 闸门（收费） | 护城河类型 | 耐久性 |
|---|---|---|---|---|
| LlamaIndex | 地板（商品化纯文字） | **天花板质量**（VLM，故意不开源） | **算法秘密** | 脆弱 |
| CiteMine | **天花板质量**（docext 表格/布局/图全开源） | 运营服务（扫描件 OCR 托管、出版商适配规则下发、期刊数据） | **运营服务** | 耐久 |

- 闸门设在**算法秘密**（LlamaParse）→ 脆弱：MinerU/Docling/PaddleOCR-VL 都开源且正追平 LlamaParse 表格质量，**别人开源等价 VLM，护城河蒸发**——正在发生。
- 闸门设在**运营服务**（CiteMine OCR API）→ 耐久：哪怕 docext 算法全开源，别人**还得自付 CPU/页托管成本、盯出版商适配不被改崩、自己策展期刊数据**——这些"开源不掉"。

CiteMine 的免费版不是阉割诱饵，是真·满血；只在"不想自己跑/要扫描件/要规模化"时收钱。满血免费换采用和口碑，在 0 用户阶段比阉割转化率更重要，也更符合开源自用驱动、不靠 VC 的项目气质（见 `2026-05-12-cost-model-and-monetization-strategy.md`）。

### 3.7 核心实现深挖（projection.rs）→ 输出契约分歧（最根本的一条）

用户要求看核心实现，深挖 `crates/liteparse/src/`。提取分层（非 README 宣传的单一"grid projection"）：

| 文件 | 职责 |
|---|---|
| `extract.rs` (34KB) | char → TextItem 分段（gap 启发式：空格 2.2× 字宽、硬断 `MAX_INLINE_GAP=15.0`、dot-leader、line-wrap 检测）。提取顺序 = PDF paint order |
| `projection.rs` (**107KB，真核心**) | 把带坐标 TextItem **投影成保留版面的字符网格**，按 snapped-Y 再 X 重排 |
| `ocr_merge.rs` (23KB) | OCR 与原生文字合并 |

**grid projection 的本质 = 高级版 `pdftotext -layout`**。核心公式：

```rust
target_x = ((bbox_x / median_width).round() as isize).max(0)   // X 坐标 ÷ 中位字宽 = 输出行字符列号
```

用 **anchor（反复出现的 X 位置）** 把跨行内容 snap 到同一列。**无 X-Y cut、无投影剖面、无 ML、无表格检测器**——表格是数字 cell snap 到同一 anchor "涌现"出来的，不是检测出来的（`looks_like_table_number` 防止合并相邻数字 token）。纯启发式、零模型。

**致命哲学差异（比"不做表格"深一层）**：`is_flowing_text_block` 要把块当流式正文线性化，要求行宽 >50% 页宽（`FLOWING_WIDE_LINE_RATIO=0.5`）且 >60% 行都这么宽。**双栏论文每栏窄于 50% → 判不成 flowing → 按结构化渲染成视觉网格 → 左右栏在同一输出行交错**。而"阅读顺序正确、不能双栏混排"是 PDF 提取的头号硬需求（历史结论）。

> 注：双栏交错是从阈值逻辑**推断**，非实测。坐实需拿双栏 PDF 跑 `@llamaindex/liteparse`。但对"是否跟进"的决策已充分。

**输出契约根本不同**（看着同任务，实则两回事）：

| | liteparse | docext |
|---|---|---|
| 输出 | 保留几何的文本/截图，给 agent 一次性读 | ContentRegion[] 语义单元（表→Markdown、段→阅读序 prose、图→抽出图片）|
| 优化目标 | LLM 可消费的**几何保真** | 可索引/分块/embedding 的**可检索语义单元** |
| 谁理解结构 | **下游 LLM**（故意不抽结构，忠实投影让模型自己看懂） | **提取器自己**（抽成结构化 chunk）|
| 双栏 | anchor 视觉对齐，窄栏可能交错 | MuPDF structured text 几何重建，双栏正确线性化 |
| 单栏流式正文 | 走 `is_flowing_text_block` 线性化成可读段落 ✅ | ✅ |

**这是约束框分歧的最深版本**：liteparse 给"页面的忠实空间渲染让 agent 读一遍"，docext 给"切好的可检索语义块"。liteparse 当不了 docext 不只是"不做表格"——是**连它的纯文本输出都是视觉投影、不是给分块用的干净 prose**，双栏论文喂进 chunker 直接废。

（修正 §3.4 延伸表述：最终阅读顺序不是 paint order，projection.rs 会按 Y-then-X 重排；但重排目标是视觉保真，非语义线性化。）

## 4. 最终判断（五条）

1. **liteparse 同赛道、非独占、在壁垒维度更弱 → 不跟进**，不借鉴其提取方案，不用它替换 docext born-digital 路径（替换 = 拆壁垒）。
2. **约束框对称**：liteparse 的 ❌ 是"主动不做"非"做不到" → docext 占的是它"故意不进"的格子 → 壁垒扎实，且被行业头部的商业设计反向背书"这部分值钱"。
3. **叙事校准**：docext 是"约束框内帕累托最优"，**不是"绝对最全面/什么都能提取"**。对外旗号 = born-digital 学术 PDF 特化 + 桌面零依赖 + CPU 可用。绝不吹"没人比我细"（会被 MinerU 公式一秒戳破）。
4. **商业镜像**：liteparse 开地板卖天花板（闸门=算法秘密，脆弱）；CiteMine 开天花板卖运营（闸门=运营服务，耐久）。后者对开源自用项目是更稳的位置。

5. **输出契约分歧（核心实现层证实，最根本）**：liteparse 输出"保留几何的视觉投影供 agent 一次性读"，docext 输出"可检索语义单元"。看着同任务，输出契约从根上不同 → liteparse 不只是"不做表格"，连纯文本输出都是视觉投影非分块 prose，双栏论文喂进 chunker 直接废。这是"为什么不能用 liteparse/LlamaParse 当提取层"的最强论据。

## 5. 可选借鉴（低优先级，非现在做）

- liteparse `projection.rs` 的 **anchor-based 列对齐**：纯启发式、零模型保留表格/栏目布局的聪明范式（107KB anchor 逻辑，工程质量高，本质是高级版 `pdftotext -layout`）。若 docext 将来需要无模型 fallback（真上 WASM/浏览器，或模型不可用），值得参考。当前 PPV3+TATR+MuPDF 已覆盖，不需要。
- 打包成 **agent skill（`npx skills add`）** 的分发方式——等"前端聊天/追问"功能做了再评估，与现有 MCP 工具分发策略一并考虑。
- **11-30 补记：逐条规则能否吸收（Rust 版 2.21.3，源码核实见 `2026-11-18-agentero-coolpapers-competitor-scan.md` §9）**。判法：只看 docext 没有、且库里真有症状的规则，先量再说。
  - 已覆盖：重复页眉页脚（`PostProcessor` §2）、旋转表格、页边行号、断词与连字、字形修复（我们按 JATS 学到的映射更细）、表格（TATR）、整页背景图（11-30 加的 `coversPage`，门槛与它的 `MAX_IMAGE_PAGE_COVERAGE` 同为 90%）。
  - docext 没有、量下来库里没有症状，不吸收：① 编码被替换的乱码检测（按字体分组算元音比例，< 20% 判乱码）——库里 1,117 篇本地提取论文 97,117 个正文段落按同一规则只命中 25 段（4 篇），全是误报：中文论文的拉丁缩写、¹H NMR 数据、一本书目录的引导点（"p p p…"）。② 丢弃裁剪框外的文字（MuPDF 有 `FZ_STEXT_CLIP`，docext 未开）——40 篇样本 64,337 行里完全在页面外的 56 行全是一篇校样的印刷标记，证据库里一行都没有。
  - 不适合：阅读顺序与分栏（字符网格投影 + XY-cut，本文 §3.7 已判）；TableNet（需另配权重，TATR 已覆盖）；`tex_math` 公式还原 LaTeX（领域里需求弱，未量）；矢量文字 OCR（只对图内文字有用，我们不把图内文字放进正文）。
  - 吸收了一条（从我们的已知缺口反查得到）：删除点状引导线（`strip_leader_runs`）。库里 45 篇 150 个段落带 5 个以上连续引导符，约 60 段是整段目录、其余多在表格行里；门槛改为 5（它是 3：库里 3 个点几乎都是作者列表的省略号，3 个中点还有氢键 "C−H···C"），`6abdf9f4`。整段目录不写规则：重训分类器试过两版都没过线，最后改为按版面模型的 `content` 标签丢弃（`f06edff1`），见 `2026-11-10-evidence-classifier-research.md` §10。
  - 两边都没处理的：首字下沉。库里 165 个正文段落只剩一个大写字母（75 篇，ACS 10.1021 占 34 段），其中混有被当成正文的面板字母，是否首字下沉要看下一段是否以小写开头，未细分。

## 6. 开放问题

1. docext 是否最终以 npm 包形式完全开源（含模型权重经 Git LFS），还是只开源 born-digital 代码、模型权重单独分发？影响第 4 条第 4 点的"天花板全开源"叙事的精确性。（依赖打包分发方案，前端之后）
2. 公式提取是否永久不做？若未来用户反馈药学/化学论文公式检索是痛点，再评估轻量公式识别（非 VLM）的可行性。

## 7. 信息来源

**竞品/产品：**
- liteparse repo: https://github.com/run-llama/liteparse
- LlamaIndex blog "LiteParse: Local Document Parsing for AI Agents": https://www.llamaindex.ai/blog/liteparse-local-document-parsing-for-ai-agents
- DeepWiki: https://deepwiki.com/run-llama/liteparse
- 核心实现（§3.7 深挖）：`crates/liteparse/src/extract.rs`（char 分段）/ `projection.rs`（107KB grid projection 真核心）/ `ocr_merge.rs`（OCR 合并）— https://github.com/run-llama/liteparse/tree/main/crates/liteparse/src

**技术文档：**
- PP-DocLayoutV3 HF model card: https://huggingface.co/PaddlePaddle/PP-DocLayoutV3
- PP-DocLayout 论文（Global Pointer reading order）: https://arxiv.org/pdf/2503.17213
- PaddleOCR Layout Detection docs: https://paddlepaddle.github.io/PaddleOCR/main/en/version3.x/module_usage/layout_detection.html

**代码库：**
- `src/Providers/OCR/LocalExtractor.ts`（混合管线权威定义，头注释 5-17 行）
- `src/Providers/OCR/PostProcessor.ts` / `ParaSplit.ts` / `TextAssembler.ts`（启发式组装层）
- `src/Providers/OCR/MinerU.ts`（扫描件 fallback 路径）

**相关历史文档：**
- `docs/research/2026-04-06-docling-evaluation.md`（约束框淘汰 Docling）
- `docs/research/2026-03-25-pdf-extraction-benchmark.md`（约束框 + 选型）
- `docs/plans/2026-05-12-cost-model-and-monetization-strategy.md`（开源 + BYOK + 学术服务订阅）
- `docs/research/2026-04-25-anti-detect-browser-evaluation.md` §6（能力矩阵 + 伪需求三问方法论）

**用户领域知识：**
- 用户一眼看破 liteparse 的"卖在线服务"商业本质，推动了 §3.6 闸门反差分析
- 用户连续追问（本地能不能做 / PPV3 阅读顺序 / 有没有启发式 / 是否最全面）驱动了两次作者自我修正和叙事校准
