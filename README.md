<div align="center">
  <img src="./docs/assets/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>替你读文献，每句话都回得到原文</strong></p>
  <p>面向药学与生物医药研究者的开源证据检索引擎。读论文全文与表格，对照临床试验登记和 FDA / EMA 监管数据，<br>答案和综述里的每个事实、每个数字都标着出处，点一下就回到原文那一段。文献库存在你自己的电脑上，模型自己选。</p>

  <p>
    <a href="https://github.com/corvo007/Citemine/releases"><b>📥 下载</b></a> ·
    <a href="#快速上手">🚀 快速上手</a> ·
    <a href="#效果展示">📄 效果展示</a> ·
    <a href="#常见问题">❓ 常见问题</a> ·
    <a href="./docs/README_en.md">🌐 English</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform">
    <img src="https://img.shields.io/badge/MCP-22_tools-2F6FEB?style=flat-square" alt="MCP">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-green?style=flat-square" alt="License">
  </p>
</div>

---

<div align="center">
  <h3>通用 AI 读的是摘要。证据在正文和表格里。</h3>
  <p>剂量、不良事件率、亚组结果、次要终点，几乎从不写进摘要。<br>只读摘要的回答，你还得一条条回去核对；CiteMine 读的就是正文和表格，并把出处交给你核对。</p>
</div>

查一个药物或机制的证据，原本要：在 PubMed 下几十篇 PDF、在 Methods 和 Results 里翻剂量、放大表格找不良事件率、去 ClinicalTrials.gov 看试验有没有中途终止、到 FDA / EMA 查说明书和黑框警告，最后在几十个标签页之间拼出一段能信的话。CiteMine 把这些读的工作接过来，判断留给你。

---

## 一个问题，从找到证据到读懂领域

侧边栏只有 **快搜**、**Deep Research**、**论文库** 三项，外加设置。下面按一次研究的顺序走一遍。

### 01 提一个问题，几十秒拿到带出处的回答

在快搜里直接问，比如「口服 PROTAC 的生物利用度一般有多高？ARV-110 和 ARV-471 在临床前和临床研究中的口服暴露数据如何？」。只搜本库约 20 秒，联网检索约 1 分钟：先列出证据，回答随后流式写出，答案里每个上标对应右侧一段原文。下图这次混合检索用了 1 分 23 秒，从 36 篇论文里取出 55 段证据。

<div align="center">
  <img src="./docs/assets/quick-search.png" alt="CiteMine 快搜" width="800">
</div>

### 02 看清每个结论来自哪一段

点上标就跳到原文段落，论文摘要折叠在它前面。每条证据标着研究设计、人群和它回答了问题的哪一面。不想要 AI 的结论时，切到 **只列证据**：按问题的几个方面分组列出证据，每条附一句「它为什么相关」，判断留给你自己；证据本身是表格时，相关数据行连表头一起显示。证据栏还能一键筛出「研究空白 / 局限 / 未来工作」这几类句子。

下图换了个学科——「锂金属负极与硫化物固态电解质的界面改性对临界电流密度的影响」，本库检索，63 段证据：

<div align="center">
  <img src="./docs/assets/list-only.png" alt="CiteMine 只列证据" width="800">
</div>

### 03 论文之外，对照试验登记与监管数据

论文说的，和试验登记、说明书、不良事件报告说的，不一定一致。CiteMine 把 ClinicalTrials.gov、欧盟 CTIS、FDA 说明书（SPL）、FAERS、EMA 等 18 个数据库和论文写进同一份回答里对照，数据库引用附可复现的官方查询与版本日期。

### 04 读懂一个领域：Deep Research

在 Deep Research 里写一个课题，语言、侧重点、要不要比较表都直接写在问题里。多个 Agent 分头检索、入库、审核上千条证据后成稿，40 分钟到 2 小时，后台运行不用守着。它的价值不是「替你写综述」，而是「替你读文献」：拿着这张地图，你去精读关键论文、做跨领域推论、形成自己的研究想法。

<div align="center">
  <img src="./docs/assets/deep-research.png" alt="CiteMine Deep Research 报告" width="800">
  <p><em>药学课题：PROTAC 口服成药性，审核 1242 条证据后成稿</em></p>
  <br>
  <img src="./docs/assets/deep-research-materials.png" alt="CiteMine Deep Research 材料学报告" width="800">
  <p><em>同一套流程换到材料学：固态锂金属电池的界面稳定化，审核 1437 条证据</em></p>
  <br>
  <img src="./docs/assets/deep-research-timeline.png" alt="CiteMine Deep Research 时间线" width="800">
  <p><em>每个研究员领到什么问题、调了哪些工具、入库多少篇、花了多少时间和钱，都在时间线里</em></p>
</div>

### 05 接着用

- 💬 **追问**：在任何回答、报告或证据卡片上接着问；本地证据不够时，自动联网检索、下载新文献、入库补上。
- 📌 **`@` 点名论文**：三个输入框都能 `@` 库里的论文。快搜一定纳入它的证据，Deep Research 先读它。

  <img src="./docs/assets/mention.png" alt="CiteMine @ 引用论文" width="800">

- 📤 **导出**：报告导出 Word / Markdown，参考文献导出 RIS / BibTeX，或写回 Zotero。

### 你只需要判断你能判断的事

露在外面的选项：快搜的检索来源（本库 / 混合 / 在线）、输出模式（生成回答 / 只列证据）、检索范围、文献偏好（均衡 / 经典优先 / 新近优先）；设置里配模型、开关数据源、连 Zotero。回答读多少段、每篇取几段、联网下载几篇、句子标签的阈值、判读开几路并发，这些不交给你调：你没有依据去调，我们按实测定好了（例如[阈值验收](docs/plans/2026-11-14-discourse-classifier-retrain.md)、[延迟调参](docs/reports/2026-11-08-quick-search-latency-tuning.md)、[检索回归集](docs/reports/2026-11-15-retrieval-regression-rebuild.md)）。

---

## 效果展示

两份真实的 Deep Research 报告，原样输出，没有人工修改。

### 例一：PROTAC 口服成药性（药学，2026-11-20）

> **课题**：「PROTAC 口服成药性优化策略的发展路径与展望」

- **结构**：8 个章节 + 数据与证据可用性（需求与矛盾 → bRo5 属性坐标 → 第一代 CRBN 与剂量真相 → 第二代局部修饰 → 第三代构象指导 → 第四代制剂与模态替代 → 临床验证 → 综合与展望）
- **引用**：65 条（63 篇论文 + 2 条数据库记录：1 条 ClinicalTrials.gov 试验、1 条 FDA 说明书），从 177 篇候选论文中审核 1242 条证据
- **成本**：29 个 Agent，48 分钟，API 费用 $1.57
- **裁决矛盾证据，并说清为什么两边会得出相反结论**：

> **ETR 为何在两家公司符号相反。** ETR（EPSA 与 TPSA 之比）读作极性被屏蔽了多少，比值越低表示屏蔽越强。来源公司给出的是分层指南，极性越大，达到吸收所需的 ETR 越低……独立检验的结果方向相反：在约 1,500 个内部与工具降解剂上未见低 ETR 对应高吸收，若说有趋势则 ETR 偏高反而占优，而所有 ETR 偏低的化合物吸收都差 [6]。……双方对分歧的归因一致指向数据集构成，来源公司的样本以高极性分子为主，而多年遵循自身指南的公司几乎不再合成 TPSA 超过 180 Å² 的化合物 [6]。这一解释能说明方向为何反转，也说明任何 ETR 阈值都是特定极性区间内的条件结论，换一个化合物库就可能失效。

论文引用附 DOI，数据库记录附编号、分期、招募状态、是否张贴结果与访问时间；FDA 说明书另附 SPL 编号、申请号、生效日期与版本：

```
[1]  Andy Pike et al. "Optimising proteolysis-targeting chimeras (PROTACs) for oral drug
     delivery: a drug metabolism and pharmacokinetics perspective." Drug Discovery Today,
     2020. DOI: 10.1016/j.drudis.2020.07.013
[13] ClinicalTrials.gov. "A Study to Learn About a New Medicine Called Vepdegestrant
     (ARV-471, PF-07850327) in People Who Have Advanced Metastatic Breast Cancer."
     NCT05654623. Phase 3; Active, not recruiting. Results posted. Accessed 2026-11-21.
[14] U.S. Food and Drug Administration labeling record. "VEPPANU Structured Product Label."
     SPL set 484e21ba-…  Application NDA219835. Effective 20260612. Version 1.
     Accessed 2026-11-21.
```

### 例二：固态锂金属电池的界面稳定化（材料学，2026-11-19）

> **课题**：「固态锂金属电池固体电解质与界面稳定化体系的发展路径与展望」

- **结构**：10 个章节 + 数据与证据可用性（液体电解质的天花板 → 功能坐标与家族基线 → 离子输运的结构起源 → 界面稳定性判据 → 负极界面失效模式 → 枝晶力学与度量困境 → 正极界面与电芯级转化 → 本征安全与实验离散度 → 可制造性 → 讨论与展望）
- **引用**：95 条，全部为论文——这个课题没有可对照的监管数据库，跨源核对就退回到文献之间
- **成本**：24 个 Agent，45 分钟，API 费用 $1.06，从 180 篇候选论文中审核 1437 条证据
- **不把非单调的结论抹平**：

> 致密化的保护作用同样分区成立。81.8% 至 95.3% 的相对密度区间内，致密化实际缩短短路时间，因为孔隙由贯通网络退化为孤立孔，而贯通区内更小的孔可填充体积更小而失效更快，超过 95.3% 后短路才让位于锂耗尽 [66]。放电等离子烧结把 Li₆PS₅Cl 做到 99%，临界电流提高一个数量级、9 mA cm⁻² 下未见枝晶裂纹 [67]，但同一建模显示致密化同时压窄裂纹、增大孔间距，这两项对阈值是负贡献，仅被更短的裂纹与更小的孔抵消 [67]。两个叙事在约 95% 以上才收敛。

报告末尾的「数据与证据可用性」会自己交代哪些库没搜到，而不是让读者以为覆盖是完整的：

```
- 数据库检索缺口：bioRxiv 的检索多数遭遇提供方失败，少数无匹配。arXiv 与 PubMed 的
  多数查询也遭遇提供方失败，可用结果仅覆盖少数查询，因此这两个库对结论的贡献有限。
```

它也会给出自己的边界，摘要最后一句写的是：「这些定量结论多数来自单一课题组的连续推进，缺少跨实验室复现，应读作存在性证明。」


---

## 接上你已经在用的工具

- 📁 **Zotero**：导入现有书库，入库的论文和参考文献可以写回 Zotero；也可以直接上传本地 PDF。一篇论文只存一份，可以同时属于多个库。
- 🔐 **学校的订阅**：全文优先走出版商结构化 HTML 与开放获取 PDF。有机构订阅的话，装上[浏览器 Connector](extensions/citemine-connector)，用你浏览器里已登录的会话下载全文，Cookie 不离开浏览器。
- 🤖 **Claude Code / Cursor 等 AI 助手**：内置 MCP 服务器，22 个工具，让你的助手直接检索本地文献库、联网检索学术源、查 FDA 说明书与临床试验：

```json
{
  "mcpServers": {
    "citemine": {
      "command": "/绝对路径/至/citemine",
      "args": ["mcp"]
    }
  }
}
```

MCP 服务只是守护进程的瘦客户端，和界面共用同一个文献库；`command` 指向 citemine 可执行文件，[独立 CLI 发布包](#其他运行方式)里就有。

### 支持的数据源

| 类别 | 数据源 |
| :--- | :--- |
| 📚 **学术文献** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **临床试验登记** | ClinicalTrials.gov · 欧盟 CTIS · EU CTR · 日本 jRCT |
| ⚖️ **药品监管** | openFDA 说明书（SPL）+ FAERS 药物警戒 · Drugs@FDA · EMA · 欧盟上市登记 · PMDA · RxNorm |
| 🧬 **分子与组学** | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |

---

## 底下做了什么

| 你看到的 | 底下做了什么 |
| :--- | :--- |
| 点答案里的上标，跳到原文那一段，论文摘要折叠在它前面 | 检索单元是正文段落，不是整篇摘要；本地 PDF 引擎把 PDF 读成带章节的段落；证据分类器挡掉参考文献、版权声明和基金致谢 |
| 剂量、不良事件率这类数字取对了 | 在 PubTables-v2 上微调的表格模型（600 篇新论文上单元格 F1 中位数 0.970）；字形恢复把「25 mg ml21」读回「25 μg ml⁻¹」 |
| 证据栏一键筛出研究空白、局限、未来工作 | 本机 BiomedBERT 给每个句子标功能，阈值在库内样本上定，再换一批论文验收（精确率 0.88–0.91） |
| 结果不会被一篇长文占满，经典文献和新文献都在 | 每篇最多两段；联网候选按排名分下载名额，被大量候选共同引用的经典文献另走一路补进来 |
| 证据先出来，回答不用等判读 | 回答读前 60 段直接生成，逐段判读在后台同时跑完整个列表 |
| 一个问题交回一份综述 | Coordinator → Researcher → Evaluator → Writer → Reviewer 多 Agent 协作，审核上千条证据后成稿 |

证据好不好，取决于每一层有没有把文献读对：从 PDF 里的一个字形，到表格的一个单元格，再到给模型读哪几十段原文。下面这些都是为科研文献专门做的，数字均来自仓库里的实测报告，点链接可看方法与局限。

<details>
<summary><b>⚡ docext：本地原生 PDF 引擎</b></summary>

[`@citemine/docext`](packages/docext) 是自研的 C++ 原生扩展，把 PDF 变成带章节、表格与图注的结构化文本，全程在本机运行，文件不出电脑。

- **流水线**：MuPDF 渲染与文字层 → PP-DocLayoutV3 版面检测（25 类区域，ONNX Runtime：CoreML / DirectML / CPU）→ TATR 表格结构识别（NCNN：Metal / Vulkan / CPU）→ 段落切分与组装。
- **速度**：Apple M5 上每页 126 ms（6 篇论文共 156 页，热态），66 页的论文 8.4 秒。页与页流水并行，版面模型的编译结果会缓存下来。测于微调表格模型上线前，新模型每张表多花约 30 ms。[报告](docs/reports/2026-11-08-local-extraction-speedup-candidates.md)

</details>

<details>
<summary><b>📊 表格还原：在 PubTables-v2 上微调的表格模型</b></summary>

不良事件率、亚组结果几乎只在表格里。CiteMine 用 PubTables-v2 微调 TATR 表格结构模型，并对重叠的表头框做去重。

- 300 篇 PMC 论文、556 张以 JATS 原文为金标准的表格：单元格邻接 F1 中位数 **0.936 → 0.964**，F1 ≥ 0.9 的表格从 55.4% 升到 **61.4%**，表头行召回 89.6% → **98.0%**。
- 另取 600 篇新论文（1,443 张表）复测，F1 中位数 0.950 → **0.970**。已知局限：单元格内换行被拆成多行的情况略有增加。[报告](docs/reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md)

</details>

<details>
<summary><b>🔤 字形恢复：把乱码读回原字符</b></summary>

有些 PDF 显示正常，文字层却是错的：字体把符号放在 ASCII 码位上又不给映射，「≥1.0 × 10⁹/L」会被读成「$1.0 3 10⁹/L」，「25 μg ml⁻¹」会被读成「25 mg ml21」。剂量和单位一错，证据就不可信。

- **两层修复**：先用字形轮廓指纹、字形名和 Symbol 编码表做规则修复；规则修不了的，交给一个 1.2M 参数的小 CNN 看轮廓认字（2,482 类）。拿不准的字宁可不认，也不乱猜。
- **效果**：用 48,519 篇带 JATS 的 PMC 论文训练，在留出集上测试。整篇缺字体映射的论文里，1,445 个字形轮廓复核后 0 个认错；零星缺字的误认率 0.081%；数字没有认错。[报告](docs/reports/2026-11-10-glyph-classifier-comparison.md)

</details>

<details>
<summary><b>🧹 证据分类器：哪段文字才算证据</b></summary>

参考文献、版权声明、作者信息、基金致谢混进检索结果，会挤掉真正的证据。一个本地 n-gram + 结构特征分类器（约 0.7 MB，每段 0.2 ms）判断每段文本是不是证据，取代了原来的正则规则；提取时已被版面模型标成参考文献、页边栏的文字则直接丢弃。

- 在不参与训练的标注集上：误删证据 **0.79%**、拦下非证据 **91.7%**；原来的正则是 4.97% 和 47.4%。标注集含 205 条人工标注，其余为 LLM 标注。[调研](docs/research/2026-11-10-evidence-classifier-research.md)

</details>

<details>
<summary><b>🧭 语篇句子分类器：一眼找到研究空白与局限</b></summary>

一个 BiomedBERT 模型（INT8 量化，约 110 MB）在本机 CPU 上给每个句子标注功能：背景、研究空白、目标、方法、结果、局限、未来工作等，约每秒 55 句，在后台运行，快搜时自动让路。

- 证据栏可以按「研究空白 / 局限 / 未来工作」筛选，来源抽屉会高亮这几类句子。
- 这三类在库内另一批论文上的抽样精确率为 **0.91 / 0.91 / 0.88**（每类 100 句，LLM 标注，未经人工核对）。[设计与验收](docs/plans/2026-11-14-discourse-classifier-retrain.md)

</details>

<details>
<summary><b>🔍 检索与证据编排</b></summary>

```
提问 → 规划器（抽核心实体、跨语言与同义改写）
     → 混合检索（FTS5 关键词：AND / OR / 只含实体 ‖ LanceDB 向量检索）
     → RRF 融合 → 证据分类器过滤、去重 → 重排器打分（每篇最多 2 段，列出前 100）
     → 回答读前 60 段流式生成 ‖ 后台逐段判读（研究类型、人群、切入点、原文摘句）
     → SSE 推送证据卡片，判读结果分批补上
```

- **广度优先**：每篇论文最多取 2 段，列表最多 100 段，避免一篇长文占满结果。
- **回答不等判读**：回答立刻读排名前 60 段（可调）开始生成；回答没读到的证据在界面上自动折叠。
- **在线检索按排名分配名额**：多源候选去重后统一排序，下载与入库名额按排名给，先下载完的论文不能挤掉排名更高的。被大量候选共同引用的经典文献另走一路补进来；排在下载名单之后、但仍然切题的论文以摘要列出，回答额度没用满时也会读它们。
- **`@` 点名的论文**：跨库召回，一定进入证据列表，回答必读。

</details>

---

## 快速上手

目标：**搜到第一条带出处的证据**。你需要一台下表里的电脑，和一个模型服务的 API Key（推荐 [SiliconFlow](https://cloud.siliconflow.cn)，一个 Key 配齐大模型、向量和重排）。不需要先有文献库，不需要 Zotero，全程不用打开终端。

| 系统 | 安装包 | 架构 | 加速 |
| :--- | :--- | :--- | :--- |
| **macOS** | `.dmg` | Apple Silicon（暂不支持 Intel） | CoreML / Metal |
| **Windows** | `.exe`（安装向导） | Windows 10 / 11 x64 | DirectML |
| **Linux** | `.AppImage` | x64 | CPU 或 Vulkan |

**1. 安装。** 在 [Releases](https://github.com/corvo007/Citemine/releases) 下载对应系统的安装包。安装包还没有做签名与公证，所以首次打开时系统会拦一下：

- **macOS**：拖进「应用程序」再双击，Gatekeeper 拦截后，到「系统设置 → 隐私与安全性」点「仍要打开」。
- **Windows**：SmartScreen 弹出「已保护你的电脑」，点「更多信息 → 仍要运行」，再走安装向导。
- **Linux**：在文件属性里勾上「允许作为程序运行」。双击没反应多半是缺 `libfuse2`，Ubuntu 24.04 装 `libfuse2t64` 即可。

**2. 填 Key。** 首次启动会自动进入引导页：选服务商、粘贴 Key、保存，就能开始用。之后可以在设置里换成 DeepSeek、OpenAI、Claude、Gemini、OpenRouter 或本地 Ollama / vLLM；规划、回答、审稿等角色可以各用各的模型。

> 首次启动要初始化本地 PDF 提取模型，慢一点的机器上可能要半分钟；之后每次启动一两秒。

**3. 问第一个问题。** 在快搜里选「在线」，问一个你熟悉领域的具体问题。等证据列出来后，点答案里的一个上标，**确认右侧跳到了原文段落**，就算跑通了。

---

## 常见问题

<details>
<summary><b>和 Elicit、Consensus、ChatGPT Deep Research 有什么不同？</b></summary>

| | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 正文段落级检索（正文、表格、图注，不止摘要） | ✅ | ❌ | ✅ | ❌ | ❌ |
| 用你的机构订阅获取付费全文 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 论文 × 临床试验 × FDA 说明书 / FAERS / EMA 交叉核对 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 文献库与索引存在本地 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 开源、可自部署（AGPL-3.0） | ✅ | ❌ | ❌ | ❌ | ❌ |
| 自选模型（DeepSeek / Claude / GPT / 本地 vLLM / Ollama） | ✅ | ❌ | ❌ | ❌ | ❌ |
| Deep Research 不限次数（按 API 用量付费，没有月费） | ✅ | ❌ | ❌ | ❌ | ❌ |

为什么段落级检索重要：药物有效率、不良反应率、次要终点和亚组数据往往只在 Results 和表格里。以正文段落为检索单元，相比只检索摘要，平均准确率（MAP）最高提升 47%[¹](#ref-lin2009)。

<sub id="ref-lin2009">¹ Lin J. [Is searching full text more effective than searching abstracts?](https://doi.org/10.1186/1471-2105-10-46) *BMC Bioinformatics* 2009;10:46. · 对比基于各产品公开功能，截至 2026 年 10 月。</sub>

</details>

<details>
<summary><b>我的数据会离开电脑吗？</b></summary>

文献库、PDF、向量索引和检索历史都存在本机，PDF 默认在本机解析。会发出去的有：

- **给你配置的模型服务**：你的问题与选中的原文段落（回答与综述），论文段落（入库时算向量、检索时重排）。全部换成本地 Ollama / vLLM 时不出电脑。
- **给学术源与数据库**：检索词，以及下载论文的请求。
- **只在你自己打开时**：云端 OCR（MinerU、PaddleOCR 等，默认不开）会收到 PDF。

用机构订阅下载时走的是你自己的浏览器，Cookie 不离开浏览器。

</details>

<details>
<summary><b>要花多少钱？</b></summary>

软件本身免费开源。花费只在你配置的模型 API 上：上面两份 Deep Research 报告分别是 $1.57 和 $1.06，一次快搜远低于这个量级。费用随模型选择与课题大小变化。

</details>

<details>
<summary><b>能替代 Zotero 吗？</b></summary>

不替代。CiteMine 不做 PDF 阅读器和文献管理，它是在你的文献上做检索和综述。你可以把 Zotero 书库导进来，把入库的论文和参考文献写回 Zotero，引用继续在 Zotero 里管。

</details>

<details>
<summary><b>为什么没有论文推荐流、学者画像、引用图谱、AI 单篇阅读？</b></summary>

有意不做。CiteMine 只管把证据找对、读对；这些功能已经有很好的工具在做。

</details>

---

## 其他运行方式

桌面应用之外，同一个后端还能这样跑。

### 命令行与 MCP（不带界面）

独立 CLI 发布包（免装 Node）适合实验室服务器、无图形界面的 Linux，或者只想把 CiteMine 接进 Claude Code / Cursor 的场景：

```bash
export CITEMINE_API_KEY=sk-...    # 也可以之后在网页设置里填
./citemine serve --daemon         # 后台起服务，浏览器打开 http://127.0.0.1:3000
```

查询也能直接在命令行里发：

```bash
./citemine search "口服 PROTAC 的生物利用度一般有多高？ARV-471 的大鼠口服暴露数据如何？"   # 快搜
./citemine dr "固态锂金属电池固体电解质与界面稳定化体系的发展路径与展望"              # Deep Research
```

桌面应用内置的是同一个后端，MCP 接法见上面[接上你已经在用的工具](#接上你已经在用的工具)。

### Docker（Linux amd64）

适合实验室服务器、NAS 或远程主机：

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
docker compose up -d --build
```

打开 `http://127.0.0.1:3000`，在引导页填写 API Key。文献数据保存在 Docker 命名卷中，`docker compose down` 后数据保留。

> ⚠️ 目前是单用户设计，没有鉴权。用 `docker run` 手动运行时请绑定本机网卡 `-p 127.0.0.1:3000:3000`，不要直接暴露到公网。详见[分发与运行设置](docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md)。

---

## 本地开发

**前置依赖**：Node.js 24、yarn 1、Git LFS

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
yarn setup                        # 安装前后端依赖

yarn dev                          # 同时启动前后端（http://localhost:5173）
yarn dev:frontend                 # 只启动 Vite 前端
yarn dev:backend                  # 只启动 Hono 后端 API（http://127.0.0.1:3000）
```

桌面端：

```bash
yarn setup:desktop                # 安装桌面壳依赖
yarn build:sea && yarn dev:desktop # 编译并启动桌面调试壳
yarn build:desktop                # 打包当前平台安装包（DMG / NSIS / AppImage）
```

构建与检查：

```bash
yarn build                        # 构建前后端（输出 dist/）
yarn build:sea                    # 免 Node 的 SEA 发布包（输出 release-sea/）
yarn build:portable               # 便携发布包（输出 release/）
yarn build:docker                 # 构建 Docker 镜像
yarn typecheck                    # TypeScript 严格类型检查
yarn lint                         # ESLint
yarn test:frontend                # 前端单元测试
```

编码规范与「改什么去哪找」见 [`CLAUDE.md`](CLAUDE.md)。

---

## 参与贡献

- 🐛 [提交 Issue](https://github.com/corvo007/Citemine/issues)：Bug、检索质量问题、想接入的数据库
- 💡 [发起 Pull Request](https://github.com/corvo007/Citemine/pulls)
- ⭐ 如果 CiteMine 对你的研究有帮助，点个 Star，让更多研究者看到它

## 致谢

[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [ncnn](https://github.com/Tencent/ncnn) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

感谢提供开放数据接口的学术机构与公共组织：NCBI / NLM、FDA、EMA、EMBL-EBI、Semantic Scholar、OpenAlex、CrossRef。

---

本项目遵循 [AGPL-3.0 License](LICENSE)。浏览器扩展部分逻辑源自 Zotero Connectors（同为 AGPL-3.0），版权声明见 [`COPYING`](extensions/citemine-connector/COPYING)。

<div align="center">
  <sub>Made for researchers who demand proof, not just answers.</sub>
</div>

---

<details>
<summary>🔍 检索关键词</summary>

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `PDF表格提取` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

**English**: `AI literature search` · `deep research` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `PDF table extraction` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

</details>
