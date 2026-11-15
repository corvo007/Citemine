<div align="center">
  <img src="./docs/assets/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>面向生物医药与前沿科研的开源跨源证据检索引擎</strong></p>
  <p>拒绝摘要幻觉与碎片拼凑。问一个研究问题，它自主精读全文正文与表格、比对临床试验设计、核验 FDA 监管数据，<br>交回一份<strong>每个事实与数字都能一键溯源到原文段落</strong>的高质量学术综述。</p>

  <p>
    📚 <b>100+</b> 可溯源引用 / 报告 ·
    🧪 <b>18</b> 个试验与监管数据库 ·
    ⚡ <b>126 ms</b> / 页本地解析 PDF ·
    🤖 <b>22</b> 个 MCP 工具 ·
    🏠 <b>100%</b> 本地隐私与自选模型
  </p>

  <p>
    <a href="#快速上手">🚀 快速上手</a> ·
    <a href="#效果展示">📄 效果展示</a> ·
    <a href="#只有三个入口">✨ 只有三个入口</a> ·
    <a href="#自研核心技术">🔬 自研技术</a> ·
    <a href="https://github.com/corvo007/Citemine/releases">📥 下载安装包</a> ·
    <a href="https://github.com/corvo007/Citemine/issues">🐛 反馈问题</a> ·
    <a href="./docs/README_en.md">🌐 English</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js">
    <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=white" alt="React">
    <img src="https://img.shields.io/badge/SQLite-FTS5-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite">
    <img src="https://img.shields.io/badge/MCP-22_tools-8A2BE2?style=flat-square" alt="MCP">
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-green?style=flat-square" alt="License">
  </p>
</div>

---

## 还在一篇篇下载 PDF，Ctrl+F 翻找关键数字？

查一个药物或机制的证据，通常是一场耗时耗力的苦工：
1. **搜 PubMed**：下载几十篇全文 PDF，在正文 *Methods* 和 *Results* 里人肉翻找给药剂量与有效率。
2. **翻复杂表格**：不良事件发生率、亚组分析、次要终点几乎**从不写在摘要里**，只能逐个放大 PDF 找表格。
3. **核对临床试验**：跑去 ClinicalTrials.gov 核查试验是否实际完成、是否中途终止或存在结果未发表偏差。
4. **查阅监管说明书**：到 FDA / EMA 检索最新处方说明书与黑框警告，确认获批适应证与真实风险。
5. **人肉拼凑**：在几十个浏览器标签页的碎片信息里反复比对，试图拼出一小段可信的论述。

**通用 AI 虽然省去了检索步骤，却只读摘要和网页快照**——不仅遗漏了 90% 藏在正文和表格里的核心证据，还动辄虚构文献、张冠李戴。最终，你不得不把所有数字和结论重新人肉核查一遍。

> **CiteMine 把繁重的文献挖掘交给机器，把严谨的判断权留给科研者。**  
> 提出一个问题，多 Agent 自主检索全网文献、解析全文正文与表格、交叉核对 18 个临床试验与监管数据库；报告中的每一个事实、每一个数字，都能**一键跳转至原文高亮段落或官方查询**。

---

## 为什么选择 CiteMine？

| 核心维度 | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 🔍 **正文段落级全文检索**（深入正文、表格与图注，不止摘要） | ✅ | ❌ | ✅ | ❌ | ❌ |
| 🔐 **穿透学术付费墙**（结合机构订阅与浏览器 Connector 安全获取） | ✅ | ❌ | ❌ | ❌ | ❌ |
| 💊 **跨源数据交叉核对**（论文 × ClinicalTrials × FDA 说明书 / FAERS / EMA） | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🏠 **本地优先与数据隐私**（文献库、向量索引、敏感课题全部保存在本地） | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🔓 **完全开源与自部署**（AGPL-3.0，零商业黑盒） | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🧠 **自由选配模型**（DeepSeek / Claude / GPT / 本地 vLLM / Ollama） | ✅ | ❌ | ❌ | ❌ | ❌ |
| ♾️ **无次数限制 Deep Research**（直接对接 API，极低成本，无月费枷锁） | ✅ | ❌ | ❌ | ❌ | ❌ |

> 📈 **为什么段落级全文检索不可替代？**  
> 药物有效率、不良反应发生率、次要终点和亚组数据往往只存在于 Results 和表格里，摘要极少提及。实证研究表明：以正文段落为检索单元相比仅检索摘要，**平均准确率（MAP）提升高达 47%**[¹](#ref-lin2009)。

<sub id="ref-lin2009">¹ Lin J. [Is searching full text more effective than searching abstracts?](https://doi.org/10.1186/1471-2105-10-46) *BMC Bioinformatics* 2009;10:46. · 竞品对比基于各产品公开功能，截至 2026 年 10 月。</sub>

---

## 只有三个入口

侧边栏只有 **快搜**、**Deep Research**、**论文库** 三项，外加设置。论文 Feed、学者画像、引用图谱、AI 单篇阅读这些我们都有意不做：CiteMine 只管把证据找对、读对。

露在外面的选项，都是只有你能判断的事：

- **快搜**：检索来源（本库 / 混合 / 在线）、输出模式（生成回答 / 只列证据）、检索范围、文献偏好（均衡 / 经典优先 / 新近优先）。
- **Deep Research**：一个输入框。语言、侧重点、要不要比较表，直接写在问题里。
- **设置**：配模型、开关数据源、连 Zotero。超时、代理、OCR 模式这些是给特殊网络或机器准备的，默认不用动。

回答读多少段、每篇取几段、联网下载几篇、句子标签的阈值、判读开几路并发，这些都不交给你调：你没有依据去调，我们替你定好了，依据写在仓库里（例如[阈值验收](docs/plans/2026-11-14-discourse-classifier-retrain.md)、[延迟调参](docs/reports/2026-11-08-quick-search-latency-tuning.md)、[检索回归集](docs/reports/2026-11-15-retrieval-regression-rebuild.md)）。

| 你看到的 | 底下做了什么 |
| :--- | :--- |
| 点答案里的上标，跳到原文那一段，论文摘要折叠在它前面 | 检索单元是正文段落，不是整篇摘要；本地 PDF 引擎把 PDF 读成带章节的段落；证据分类器挡掉参考文献、版权声明和基金致谢 |
| 剂量、不良事件率这类数字取对了 | 在 PubTables-v2 上微调的表格模型（600 篇新论文上单元格 F1 中位数 0.970）；字形恢复把「25 mg ml21」读回「25 μg ml⁻¹」 |
| 证据栏一键筛出研究空白、局限、未来工作 | 本机 BiomedBERT 给每个句子标功能，阈值在库内样本上定，再换一批论文验收（精确率 0.88–0.91） |
| 结果不会被一篇长文占满，经典文献和新文献都在 | 每篇最多两段；联网候选按排名分下载名额，被大量候选共同引用的经典文献另走一路补进来 |
| 证据先出来，回答不用等判读 | 回答读前 60 段直接生成，逐段判读在后台同时跑完整个列表 |
| 一个问题交回一份综述 | Coordinator → Researcher → Evaluator → Writer → Reviewer 多 Agent 协作，审核上千条证据后成稿 |

每一层的方法与实测数字见[自研核心技术](#自研核心技术)。

**其他你会用到的：**

- 📋 **只列证据**：不要 AI 的结论时，按问题的几个方面分组列出证据和原文摘句，判断留给你自己。
- 💬 **追问**：在任何回答、报告或证据卡片上接着问；本地证据不够时，会自动联网检索、下载新文献、入库补上。
- 📌 **`@` 点名论文**：三个输入框都能 `@` 库里的论文。快搜一定纳入它的证据，Deep Research 先读它。
- 🧪 **跨源交叉核对**：论文 + ClinicalTrials.gov、FDA 说明书（SPL）、FAERS、EMA 等 18 个数据库，写进同一份报告里对照。
- 🏠 **本地优先**：文献库、向量索引、检索历史都存在本机；一篇论文只存一份，可以同时属于多个库。
- 🤖 **22 个 MCP 工具**：Claude Code、Cursor 等可以直接调用。
- 📤 **导出**：报告导出 Word / Markdown，参考文献导出 RIS / BibTeX，或同步到 Zotero。

---

## 自研核心技术

证据好不好，取决于每一层有没有把文献读对：从 PDF 里的一个字形，到表格的一个单元格，再到给模型读哪几十段原文。下面这些都是 CiteMine 为科研文献专门做的，数字均来自仓库里的实测报告，点链接可看方法与局限。

### ⚡ docext：本地原生 PDF 引擎

[`@citemine/docext`](packages/docext) 是自研的 C++ 原生扩展，把 PDF 变成带章节、表格与图注的结构化文本，全程在本机运行，文件不出电脑。

- **流水线**：MuPDF 渲染与文字层 → PP-DocLayoutV3 版面检测（25 类区域，ONNX Runtime：CoreML / DirectML / CPU）→ TATR 表格结构识别（NCNN：Metal / Vulkan / CPU）→ 段落切分与组装。
- **速度**：Apple M5 上每页 126 ms（6 篇论文共 156 页，热态），66 页的论文 8.4 秒。页与页流水并行，版面模型的编译结果会缓存下来。测于微调表格模型上线前，新模型每张表多花约 30 ms。[报告](docs/reports/2026-11-08-local-extraction-speedup-candidates.md)

### 📊 表格还原：在 PubTables-v2 上微调的表格模型

不良事件率、亚组结果几乎只在表格里。CiteMine 用 PubTables-v2 微调 TATR 表格结构模型，并对重叠的表头框做去重。

- 300 篇 PMC 论文、556 张以 JATS 原文为金标准的表格：单元格邻接 F1 中位数 **0.936 → 0.964**，F1 ≥ 0.9 的表格从 55.4% 升到 **61.4%**，表头行召回 89.6% → **98.0%**。
- 另取 600 篇新论文（1,443 张表）复测，F1 中位数 0.950 → **0.970**。已知局限：单元格内换行被拆成多行的情况略有增加。[报告](docs/reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md)

### 🔤 字形恢复：把乱码读回原字符

有些 PDF 显示正常，文字层却是错的：字体把符号放在 ASCII 码位上又不给映射，「≥1.0 × 10⁹/L」会被读成「$1.0 3 10⁹/L」，「25 μg ml⁻¹」会被读成「25 mg ml21」。剂量和单位一错，证据就不可信。

- **两层修复**：先用字形轮廓指纹、字形名和 Symbol 编码表做规则修复；规则修不了的，交给一个 1.2M 参数的小 CNN 看轮廓认字（2,482 类）。拿不准的字宁可不认，也不乱猜。
- **效果**：用 48,519 篇带 JATS 的 PMC 论文训练，在留出集上测试。整篇缺字体映射的论文里，1,445 个字形轮廓复核后 0 个认错；零星缺字的误认率 0.081%；数字没有认错。[报告](docs/reports/2026-11-10-glyph-classifier-comparison.md)

### 🧹 证据分类器：哪段文字才算证据

参考文献、版权声明、作者信息、基金致谢混进检索结果，会挤掉真正的证据。一个本地 n-gram + 结构特征分类器（约 0.7 MB，每段 0.2 ms）判断每段文本是不是证据，取代了原来的正则规则；提取时已被版面模型标成参考文献、页边栏的文字则直接丢弃。

- 在不参与训练的标注集上：误删证据 **0.79%**、拦下非证据 **91.7%**；原来的正则是 4.97% 和 47.4%。标注集含 205 条人工标注，其余为 LLM 标注。[调研](docs/research/2026-11-10-evidence-classifier-research.md)

### 🧭 语篇句子分类器：一眼找到研究空白与局限

一个 BiomedBERT 模型（INT8 量化，约 110 MB）在本机 CPU 上给每个句子标注功能：背景、研究空白、目标、方法、结果、局限、未来工作等，约每秒 55 句，在后台运行，快搜时自动让路。

- 证据栏可以按「研究空白 / 局限 / 未来工作」筛选，来源抽屉会高亮这几类句子。
- 这三类在库内另一批论文上的抽样精确率为 **0.91 / 0.91 / 0.88**（每类 100 句，LLM 标注，未经人工核对）。[设计与验收](docs/plans/2026-11-14-discourse-classifier-retrain.md)

### 🔍 检索与证据编排

- **混合召回**：规划器抽出核心实体并做跨语言改写，FTS5 关键词检索（AND / OR / 只含实体）与向量检索并行，RRF 融合后由重排器给全部候选打分。
- **广度优先**：每篇论文最多取 2 段，列表最多 100 段，避免一篇长文占满结果。
- **回答不等判读**：回答立刻读排名前 60 段（可调）开始生成，证据判读同时在后台给整个列表逐段写说明；回答没读到的证据在界面上自动折叠。
- **在线检索按排名分配名额**：多源候选去重后统一排序，下载与入库名额按排名给，先下载完的论文不能挤掉排名更高的。被大量候选共同引用的经典文献另走一路补进来；排在下载名单之后、但仍然切题的论文以摘要列出，回答额度没用满时也会读它们。

## 界面预览

<div align="center">
  <img src="./docs/assets/quick-search.png" alt="CiteMine 快搜" width="800">
  <p><em><b>秒级快搜</b>：答案中的每一个上标数字都对应右侧一段高亮原文证据，一键回溯原文；每条证据均清晰标注研究设计、人群特征与推荐理由</em></p>
  <br>
  <img src="./docs/assets/list-only.png" alt="CiteMine 只列证据" width="800">
  <p><em><b>只列证据</b>：拒绝 AI 主观臆断——自动拆解研究维度，结构化呈现各方客观证据与原文摘句，点击即可针对特定证据发起追问</em></p>
  <br>
  <img src="./docs/assets/mention.png" alt="CiteMine @ 引用论文" width="800">
  <p><em><b>@ 点名文献</b>：键入 @ 即可按作者、年份或关键词定向检索本地论文，强制纳入证据链或作为 Deep Research 的核心锚点</em></p>
  <br>
  <img src="./docs/assets/deep-research.png" alt="CiteMine Deep Research 报告" width="800">
  <p><em><b>Deep Research 完整综述</b>：多 Agent 协同体系在审核 1000+ 条证据后自主成稿，内含目录导航、机理流程图与横向对比表，支持导出 Word</em></p>
  <br>
  <img src="./docs/assets/deep-research-timeline.png" alt="CiteMine Deep Research 时间线" width="800">
  <p><em><b>全透明执行时间线</b>：每个研究员的检索关键词、调用工具、入库文献数量与 API Token 开销全程透明可查</em></p>
</div>

---

## 效果展示

两份真实的 Deep Research 报告，原样输出，未经任何人工修改与润色。

### 例一：BNCT 硼递送体系综述（2026-10-26）

> **调研任务**：「请用中文撰写一篇综述：硼中子俘获治疗（BNCT）的硼递送体系发展路径与展望。梳理不同代际硼载体的设计逻辑与演进原因，比较其肿瘤选择性、肿瘤与正常组织及血液的硼浓度比……包含比较表。」

- **深度结构**：9 个完整章节 + 数据与证据可用性审计（从载量竞赛到三个变量 → 第一代载体 → BPA 的药代天花板 → 定量与成像 → 第三代载体增益审计 → 机制路径之争 → 失败分型 → 研究方向 → 重写代际叙事）
- **扎实引用**：**73 条高标准引用**（72 篇论文 + 1 条 ClinicalTrials.gov 试验记录）；从 243 篇候选论文集中精准审核 1066 条证据
- **成本与产出**：2 张图（剂量学假设链、失败分型）+ 1 张横向对比表；20 个 Agent 协作，耗时 40 分钟，**API 总费用仅 $0.60**
- **展现批判性学术判断**：不盲从文献中的乐观宣称，而是依托证据强度给出边界清晰的推论：

> ……BSH 单位分子载量最高，人体胶质瘤的肿瘤与血硼比却仅 0.6±0.2 [1]。BPA 的该比值不随剂量上升，稳定在约 3.7:1，其主导地位来自遍布全细胞并进入核内的分布 [3][6][7]。第三代平台的载量增益多由重复注射或延后取样换得，单次给药即同时抬高浓度与比值者目前仅 PVA-BPA 一例，且止步于与 BPA 相当 [8]。……需说明的是，BSH 经巯基混合二硫键滞留并致毒的机制仍属假说 [4]，跨载体比较普遍剂量与时点不一，BNCT 尚无 III 期随机对照试验 [11]，故上述判断的置信度受限于单一模型与自设方案。

规范引用标注期刊分区（Q1/Q2）与 DOI，试验记录附带编号、分期、招募状态及访问时间：

```
[1]  Katalin Hideghéty et al. "Tissue uptake of BSH in patients with glioblastoma in the
     EORTC 11961 phase I BNCT trial." Journal of Neuro-Oncology (Q2), 2003.
     DOI: 10.1007/bf02699941
[53] ClinicalTrials.gov. "Boron Neutron Capture Therapy (BNCT) Combined With Cetuximab in the
     Treatment of Locally Recurred Head and Neck Cancer." NCT00927147. Phase 1/2; Terminated.
     No posted results. Accessed 2026-10-26.
```

---

### 例二：司美格鲁肽调研，论文 × 试验登记 × 监管数据（2026-10-24）

> **调研任务**：「请用中文撰写一份详细、可核查的司美格鲁肽（semaglutide）调研报告，检索截止日期为 2026 年 10 月 20 日。结合原始论文正文与官方数据库，覆盖分子设计及药理机制、口服和注射制剂、2型糖尿病与肥胖、心血管和肾脏结局、MASH……」

- **深度结构**：12 个章节 + 证据图景分析（分子设计 → 口服与皮下剂型 → 2 型糖尿病 → 肥胖 → 心血管与肾脏结局 → MASH → 适应证外推 → 长期维持 → 安全性分析 → 证据图景：重复登记与标签分歧 → 结论）
- **多源互证**：**109 条严谨引用**（93 篇论文 + 16 条权威数据库记录：FDA 说明书 4 条、FAERS、ClinicalTrials.gov 3 条、EMA 2 条、欧盟上市登记、Drugs@FDA、EU CTR、CTIS、UniProt、PubChem）
- **成本与产出**：6 张详尽证据表；24 个 Agent 协同，耗时 97 分钟，**API 总费用约 $1.90**
- **深刻裁决表面矛盾**：不把各源结论生硬堆砌，而是深入机制剖析为何不同数据层级会呈现相反结果：

> 同一事件在两个证据层级之间可以给出相反结论，胰腺炎是范例。31 项安慰剂对照试验、40,274 例中，活动组 59 例、安慰剂组 50 例急性胰腺炎，固定效应 OR 0.99（0.67 至 1.45），司美格鲁肽亚组 0.94 [10]。同一药物的 FAERS 失比例分析却给出胰腺炎 ROR 20.27 的强信号 [93]。分歧不出自数据矛盾，而出自分母：自发报告没有暴露人群，受适应证、公众关注与重复报告左右。……说明书保留胰腺炎警告并要求确诊后不得重启 [14]，这是风险管理，不是发生率的陈述。

数据库引用提供可复现的官方查询 API 与版本快照：

```
[7]   John Wilding et al. "Once-Weekly Semaglutide in Adults with Overweight or Obesity."
      New England Journal of Medicine (Q1), 2021. DOI: 10.1056/nejmoa2032183
[28]  U.S. Food and Drug Administration labeling record. "OZEMPIC Structured Product Label."
      SPL set 27f15fac-…  Application NDA213051. Effective 20260130. Version 14.
[97]  openFDA FAERS. "Spontaneous adverse-event report summary for semaglutide."
      Reproducible query: api.fda.gov/drug/event.json?search=...SEMAGLUTIDE...
      Dataset last updated 2026-07-30. Accessed 2026-10-19.
[101] EU Clinical Trials Information System (CTIS). "Efficacy and safety of once daily oral
      semaglutide in adults with overweight or obesity." 2025-524626-18-00. Accessed 2026-10-24.
```

---

## 两种工作模式

根据你的研究场景自由切换：

| 维度 | ⚡ 秒级快搜 (Quick Search) | 🧠 深度调研 (Deep Research) |
| :--- | :--- | :--- |
| **核心目标** | 快速**精准定位**答案与原始出处 | 全面**透彻读懂**一个研究领域或药物方向 |
| **产出形态** | 结构化精炼回答 + 原文证据卡片（或纯证据列表，支持连续追问） | 多章节系统性综述：梳理争议、裁决数据冲突、按证据强度总结 |
| **平均耗时** | 本地检索约 **20 秒** / 联网检索约 **1 分钟** | **40 分钟 – 2 小时**，后台全自主异步运行，无需值守 |
| **适用场景** | 查证具体数字、验证作用机制、寻找支持特定假说的文献证据 | 课题开题调研、Journal Club 汇报、新领域全景梳理、文献综述初稿 |

> 💡 **Deep Research 的价值不是“替你写综述”，而是“替你读文献”**：  
> 它用一小时读完一个月的文献量，替你排除噪音、绘制出高分辨率的知识地图。你拿着这张地图，去做只有科学家能做的事：精读关键文献、跨领域灵感推论、构思独创的研究假设。

---

## 快速上手

### 系统要求

| 操作系统 | 支持架构 | 备注说明 |
| :--- | :--- | :--- |
| **macOS** | Apple Silicon (M1/M2/M3/M4) | 原生 CoreML / Metal 加速（暂不支持 Intel 芯片） |
| **Windows** | Windows 10 / 11 (x64) | 支持 DirectML GPU 硬件加速 |
| **Linux** | Ubuntu / Debian / RHEL 等 (x64) | 支持 CPU 或 Vulkan 加速 |

---

### 三步开箱即用

#### 1. 下载安装包
在 [Releases](https://github.com/corvo007/Citemine/releases) 页面下载对应系统的解压包或安装程序。

#### 2. 一键配置模型
推荐使用 [SiliconFlow](https://cloud.siliconflow.cn) API Key，一键自动配齐大语言模型、文本向量（Embedding）与语义重排（Reranker）：
```bash
export CITEMINE_API_KEY=sk-...
```
*(你也可以在图形化设置页面中自由切换为 DeepSeek、OpenAI、Claude、Gemini、OpenRouter 或本地 Ollama / vLLM)*

#### 3. 启动体验
运行后台服务，并在浏览器中打开现代化 Web 交互界面：
```bash
./citemine serve --daemon
```
打开浏览器访问 **`http://127.0.0.1:3000`** 即可在可视化界面中尽情探索！

你也可以通过强大的 CLI 命令行直接查询：
```bash
# 秒级快搜
./citemine search "BNCT 中 BPA 的临床给药剂量和输注方案一般是怎样的？"

# 启动深度自主综述
./citemine dr "硼中子俘获治疗（BNCT）硼递送体系的发展路径与展望"
```

> **进阶配置贴士**
> - **自由搭配模型角色**：规划、回答生成、审稿等各个角色可配置不同模型（如用高性价比模型做初筛，用顶尖模型做写作与审稿），精确掌控成本。
> - **原生 OpenAI GPT-5 / o 系列兼容**：官方 OpenAI 模型自动启用原生 Responses 接口与思维链支持。
> - **思考与生成参数自适应**：思考过程、温度系数与输出长度支持服务端自适应，无需手动调参。

---

### 接入 Claude Code / Cursor（22 个 MCP 工具）

CiteMine 原生内置 Model Context Protocol (MCP) 服务器，赋予你的 AI 助手强大的生物医药文献检索与证据挖掘能力：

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

接入后，Claude Code 或 Cursor 即可直接检索你的本地私本文库、在线检索权威学术源、调用 FDA 说明书与临床试验数据库。

---

### Docker 容器化部署（Linux amd64）

适合个人 NAS、实验室私有服务器或远程云主机：

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
docker compose up -d --build
```

访问 `http://127.0.0.1:3000` 即可在可视化引导页面中填写 API Key。文献数据保存在 Docker 命名卷中，`docker compose down` 安全停机且数据完整保留。

> ⚠️ **安全提醒**：如果使用 `docker run` 手动运行，请绑定本地网卡 `-p 127.0.0.1:3000:3000`，避免服务直接暴露于公网（目前为单用户本地设计，无鉴权网关）。详细配置参考[分发与运行设置](docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md)。

---

## 支持的数据源与生态集成

| 领域类别 | 数据源支持 |
| :--- | :--- |
| 📚 **学术文献检索** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **临床试验登记** | ClinicalTrials.gov · 欧洲 CTIS · 欧洲 EU CTR · 日本 jRCT |
| ⚖️ **药品监管数据库** | openFDA 说明书 (SPL) + FAERS 药物警戒 · Drugs@FDA · EMA · 欧盟上市登记 · PMDA · RxNorm |
| 🧬 **分子与生物组学** | UniProt · Human Protein Atlas (HPA) · PubChem · ChEMBL · Reactome · GEO · Open Targets |
| 📁 **个人文献库联动** | Zotero 双向导入/同步/写入 · 本地 PDF 上传 · RIS / BibTeX 格式导出 · 多 Library 分类管理 |

> 💡 **穿透学术期刊付费墙**：  
> 全文获取优先走出版商结构化 HTML 与开放获取（Open Access）PDF。如果你拥有大学或科研机构的订阅权限，只需安装配套的 [浏览器 Connector 插件](extensions/citemine-connector)，即可复用当前浏览器已登录的机构会话安全下载全文，**Cookie 绝不离开本地浏览器**。

---

## 检索与生成工作流

```
提问输入
  │
  ▼
[1] 规划器 (Planner)
  ├─ 提取核心生物医药实体
  └─ 跨语言与同义学术词重写拓展
  │
  ▼
[2] 混合检索 (Hybrid Search)
  ├─ FTS5 关键词倒排索引 (AND / OR / Entity-Only)
  └─ LanceDB 稠密向量检索 (Dense ANN)
  │
  ▼
[3] 精炼与重排 (RRF & Reranker)
  ├─ 互惠倒数排名融合 (RRF)
  ├─ 证据分类器过滤非证据文本，冗余段落去重
  └─ 交叉编码重排器 (Reranker) 打分，每篇精选最多 2 段，列出 Top 100
  │
  ▼
[4] 回答与判读并行
  ├─ 回答立即读排名前 60 段（可调）流式生成，未读的证据在界面上折叠
  └─ 证据判读 (Evidence Rationale) 在后台逐段写出研究类型、样本人群、回答切入点与原文摘句
  │
  ▼
[5] 证据流式推送
  └─ SSE 实时推送结构化证据卡片，判读结果分批补到卡片上
```

- **在线检索机制**：联网时多源候选统一排序，下载名额按排名分配；被大量候选共同引用的经典文献另走一路；排名靠后但仍切题的论文以摘要补进证据列表。
- **精准点名机制**：凡是通过 `@` 指定的文献，自动跨库召回并强制进入证据列表，生成模型必读。
- **本地 PDF 核心**：依托自研 [`@citemine/docext`](packages/docext) C++ 原生扩展（MuPDF 渲染 + PP-DocLayoutV3 版面分析 + 微调 TATR 表格解析 + 字形恢复），充分调用本地 GPU 算力，详见[自研核心技术](#自研核心技术)。

---

## 本地开发指南

**前置依赖**：Node.js 24、yarn 1、Git LFS

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
yarn setup                        # 一键安装前后端完整依赖

yarn dev                          # 同时启动前后端开发环境（访问 http://localhost:5173）
yarn dev:frontend                 # 仅启动 Vite 前端
yarn dev:backend                  # 仅启动 Hono 后端 API (http://127.0.0.1:3000)
```

桌面端打包与测试：
```bash
yarn setup:desktop                # 安装桌面壳依赖
yarn build:sea && yarn dev:desktop # 编译并启动桌面调试壳
yarn build:desktop                # 打包当前平台桌面安装包（DMG / NSIS / AppImage）
```

构建与质量检查脚本：
```bash
yarn build                        # 构建前后端生产代码 (输出 dist/)
yarn build:sea                    # SEA 免 Node 发布包 (输出 release-sea/)
yarn build:portable               # 便携发布包 (输出 release/)
yarn build:docker                 # 构建 Docker 镜像
yarn typecheck                    # 严格 TypeScript 类型检查
yarn lint                         # ESLint 代码审查
yarn test:frontend                # 前端单元测试
```

详细架构规范参见 [`CLAUDE.md`](CLAUDE.md)，代码目录结构详见 [`docs/code-wiki.md`](docs/code-wiki.md)。

---

## 参与贡献与支持

- 🐛 [提交 Issue](https://github.com/corvo007/Citemine/issues) — 欢迎反馈 Bug、检索质量建议或期待接入的新数据库
- 💡 [发起 Pull Request](https://github.com/corvo007/Citemine/pulls) — 欢迎贡献代码，共建更好的开源科研基础设施
- ⭐ **给个 Star 支持一下** — 如果 CiteMine 对你的科研工作有所帮助，请为本项目点亮一颗 Star，让更多研究者了解它！

---

## 致谢

感谢以下杰出的开源项目与技术支撑：  
[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [ncnn](https://github.com/Tencent/ncnn) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

致敬所有为人类科学提供开放数据接口的学术机构与公共组织：NCBI / NLM、FDA、EMA、EMBL-EBI、Semantic Scholar、OpenAlex、CrossRef。

---

本项目遵循 [AGPL-3.0 License](LICENSE) 开源协议。浏览器扩展插件部分逻辑源自 Zotero Connectors（同为 AGPL-3.0 协议），版权声明详见 [`COPYING`](extensions/citemine-connector/COPYING)。

<div align="center">
  <sub>Made with ❤️ for researchers who demand proof, not just answers.</sub>
</div>

---

<details>
<summary>🔍 检索关键词</summary>

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `PDF表格提取` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

**English**: `AI literature search` · `deep research` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `PDF table extraction` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

</details>
