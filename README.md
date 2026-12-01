<div align="center">
  <img src="./website/public/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>搜进正文和表格，每句话都回得到原文</strong></p>
  <p>摘要几乎不写剂量、工艺条件与实验表格。<br>CiteMine 是运行于本机的开源科研检索与 Deep Research 引擎，统一检索本地书库、机构订阅与 24 个学术及专业数据源，每项数据均可回溯原文段落与完整表头。</p>

  <p>
    <a href="https://github.com/corvo007/Citemine/releases"><b>📥 下载桌面版</b></a> ·
    <a href="#快速上手">🚀 快速上手</a> ·
    <a href="#综述样例">📄 综述样例</a> ·
    <a href="#融入现有科研工作流">🤖 MCP 接入</a> ·
    <a href="#常见问题">❓ 常见问题</a> ·
    <a href="./README.en.md">🌐 English</a>
  </p>

  <p>
    <a href="https://github.com/corvo007/Citemine/stargazers"><img src="https://img.shields.io/github/stars/corvo007/Citemine?style=for-the-badge&logo=github&color=E3B341&labelColor=181817" alt="GitHub Stars"></a>
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-5F5D57?style=for-the-badge&labelColor=181817" alt="Platform">
    <img src="https://img.shields.io/badge/Data_Sources-24-1D56D8?style=for-the-badge&labelColor=181817" alt="24 Data Sources">
    <img src="https://img.shields.io/badge/MCP-22_Tools-1D56D8?style=for-the-badge&labelColor=181817" alt="MCP 22 Tools">
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-2E7D32?style=for-the-badge&labelColor=181817" alt="License AGPL-3.0"></a>
  </p>

  <br>

  <img src="./website/public/screenshots/quick-search.png" alt="CiteMine 快搜界面：左侧为带引用上标的回答，右侧为原文段落与完整表头" width="880">
  <p><sub>快搜实机界面：左侧回答中的每个数字上标均可点击，右侧即时定位对应原文段落、页码与完整表头（混合检索 1 分 23 秒，36 篇论文 55 段证据）</sub></p>

  <p>如果 CiteMine 对您的文献查证或综述写作有所助益，欢迎在右上角点亮 <b>⭐ Star</b>。</p>
</div>

---

## 为什么深入正文与表格

学术文献中的关键定量结果、实验条件与亚组数据大多落在 Methods、Results 正文与三线表中，仅凭摘要往往漏掉核心证据，而常规 PDF 文本抽取又容易破坏表格结构与单位符号。

| 维度 | 实测依据与表现 |
| :--- | :--- |
| **段落级检索精度** | TREC 基因组学基准测试证实，以正文段落为检索单位的平均精确率（MAP）比仅检索摘要高 **47%**（Lin, *BMC Bioinformatics* 2009）。在下方 PROTAC 实测问题中，*Drug Discovery Today*（Apprato 2024）94 词摘要不含任何生物利用度数值，55 个化合物的实测分布全部位于正文与结果表中。 |
| **本机离线表格还原** | 内置本机离线 PDF 解析引擎，在 600 篇论文的 1,443 张真实表格上实测单元格 **F1 = 0.970**，命中表格时连同完整表头呈现，避免跨列错位。 |
| **单位与字形修复** | 提取阶段自动修复 PDF 中损坏的希腊字母、上标与负指数，例如将常见提取错误 `25 mg ml21` 还原为 `25 μg ml⁻¹`，避免千倍剂量误读。 |
| **自动语篇标注** | 入库阶段识别并标注 **研究空白**、**研究局限** 与 **未来工作** 句子（实测精确率 **0.88–0.91**），可在「只列证据」模式中一键筛选。 |

---

## 核心能力

| | |
| :--- | :--- |
| **正文段落与完整表格检索** | 深入检索 Methods、Results 与数据表，点击引用上标即可定位对应段落、页码与完整表头；亦可切换至「只列证据」，按研究空白与局限直接浏览原文。 |
| **机构付费全文与 24 个跨源库** | 配对[浏览器连接器](extensions/citemine-connector)复用本机机构会话获取期刊付费全文；面对药学与医学课题，自动关联 ClinicalTrials.gov、欧盟 CTIS、FDA / EMA 说明书与 FAERS 药物警戒记录并附官方编号。 |
| **期刊级图表专栏与全程研究笔记** | Deep Research 成稿内置机制与象限示意图、跨文献结构化对照表及可折叠方法学专栏；同时完整公开协调者摸底、各研究员调研笔记、多轮证据缺口评估以及每章独立的审稿修订记录，连调研阶段读过但未采纳的段落都可回溯原文。 |
| **自有密钥与 22 个标准 MCP 工具** | 采用自有密钥（BYOK）按实际 API 消耗计费且无次数上限；内置 22 个标准 MCP 工具，可直接为 Claude Code、Cursor、Codex 等 AI 助手提供正文表格与监管库检索能力。 |

---

## 工作流一览

### 01 快搜：摘要里没有的数字，直接回到正文核对

输入具体研究问题（如「口服 PROTAC 的生物利用度一般有多高？ARV-110 和 ARV-471 在临床前和临床研究中的口服暴露数据如何？」），仅检索本库约 20 秒，混合在线检索约 1 分钟。右侧优先呈现排序后的原文段落与相关性说明，左侧随后流式生成回答。

以顶部实机截图中的首句回答为例，每一项定量数据均绑定至对应正文原文：

- `[5]` **Schade 2024**（*J Med Chem*）：1,806 个大鼠评价 PROTAC 中，仅 **15%** 达到口服生物利用度 F ≥ 25%。
- `[16]` **Apprato 2024**（*Drug Discov Today*）：摘要 94 词不含任何数值；正文指出 55 个化合物中 20 个啮齿类 F ≤ 5%，CRBN 类最高达 **89%**，大量落在 20–40%。
- `[11]` **Pike 2020**（*Drug Discov Today*）：AstraZeneca 内部项目约三分之一小鼠达到 F > 30%（传统小分子约为三分之二）。

### 02 只列证据：跳过总结，直接筛选原文与研究空白

每条证据均标注研究设计、研究人群及其对应的问题维度。切换至 **只列证据** 可直接按维度浏览排序后的原文段落与相关性说明；来自表格的证据连同完整表头呈现，并支持一键筛选「研究空白 / 研究局限 / 未来工作」。

下图为材料化学课题「锂金属负极与硫化物固态电解质的界面改性对临界电流密度的影响」的本库检索结果（63 段证据）：

<div align="center">
  <img src="./website/public/screenshots/list-only.png" alt="CiteMine 只列证据界面" width="800">
</div>

### 03 临床试验与监管记录交叉核对

针对药学与医学课题，CiteMine 将 ClinicalTrials.gov、欧盟 CTIS、FDA 说明书（SPL）、FAERS 药物警戒、EMA 等 17 个专业数据库与学术论文纳入同一份回答交叉对照，每条数据库引用均附官方查询编号与版本日期。

### 04 Deep Research：期刊级图表专栏 + 全程可见的研究笔记与审稿过程

在 Deep Research 中描述研究课题（可在问题内一并指定输出语言、侧重点及对比表要求）。系统在后台运行约 45 分钟，拆解子问题、审核上千段全文证据并生成多章节综述；遇到相反结论时逐一区分实验条件、物种与参数区间（实测约 `$1–$1.6` / 篇）。

不同于只输出纯文本的黑盒综述，CiteMine 在**成稿结构**与**中间过程**两层均保持可审计：

- **机制示意图、结构化证据表与方法学专栏**：成稿内置机制流程图、失效区象限图、演进时间线、多列跨文献对照表及可折叠方法学专栏（`专栏 1` / `Box 1`），用于交代读表口径与换算边界；表格与专栏内的每一个 `[n]` 上标均可点击溯源，导出 Word（`.docx`）时自动保留图表排版。
- **阶段研究笔记**：按时间顺序保留协调者的领域摸底与问题拆解、各轮研究员的子问题发现、评估者的证据缺口裁决与独立审稿总评；笔记正文中的论文引用均可点击核对，连**调研阶段参考但最终未采纳进成稿的段落**也支持回溯原文。
- **章节写作笔记与审稿修订**：点击每章标题旁的「写作笔记」，可查阅本节写作意图、交接笔记以及独立审稿人逐条指出的问题与修订处置（`已修改` / `已采纳` / `未采纳`）。例如在 PROTAC 样例中，审稿人揪出初稿将 QTc 信号过早归结为类效应、混用 Veber 规则大鼠与人体边界等问题，并在核回原论文后逐条改写。
- **完整执行时间线**：记录每一步检索与数据库调用、新入库篇数、耗时与精确 API 开销。

<div align="center">
  <img src="./website/public/screenshots/deep-research-diagram.png" alt="CiteMine Deep Research 固态锂金属电池综述中的堆叠压力与电流密度四失效区象限示意图" width="800">
  <p><em>内置示意图：堆叠压力与电流密度划分的四失效区象限图，附带图注与原文引用（固态电池样例 · $1.06）</em></p>
  <br>
  <img src="./website/public/screenshots/deep-research-callout.png" alt="CiteMine Deep Research 方法学专栏 Box 与章节写作笔记入口" width="800">
  <p><em>方法学专栏与章节写作笔记：以可折叠「专栏 1」交代跨文献口径边界，每章标题旁附「写作笔记」与审稿修订入口</em></p>
  <br>
  <img src="./website/public/screenshots/deep-research-table.png" alt="CiteMine Deep Research PROTAC 综述中的六列跨文献属性对照表" width="800">
  <p><em>跨文献结构化证据对照表：汇总 Ro5/Veber、bRo5、PROTAC-DB 与药企包络边界并附表注溯源（PROTAC 样例 · $1.57）</em></p>
  <br>
  <img src="./website/public/screenshots/deep-research-notes.png" alt="CiteMine Deep Research 研究笔记界面，展示协调者摸底、研究员子问题发现与可点击文献引用" width="800">
  <p><em>阶段研究笔记视图：公开 19 份智能体交接笔记与可点击文献引用，过程与取舍全程可审计</em></p>
</div>

### 05 追问、`@` 指定论文与导出

- 💬 **追问**：基于任意回答、综述或证据卡片继续深入提问；本地证据不足时自动在线检索并入库补充。
- 📌 **`@` 指定论文**：快搜、追问与 Deep Research 输入框均支持 `@` 指定库内文献：快搜必将其段落纳入上下文，Deep Research 优先精读。

  <img src="./website/public/screenshots/mention.png" alt="CiteMine @ 引用论文下拉选择" width="800">

- 📤 **导出与写回**：支持复制、导出 Word（`.docx`）、导出 RIS / BibTeX 参考文献，或一键写回 Zotero。

---

## 综述样例

以下节选自两份未经人工改写的 Deep Research 完整综述（完整全文与交互式引用见官网样例页）。

### 例一：PROTAC 口服成药性优化策略与临床进展（药学 · 含临床与监管核对）

- **体量与实测成本**：9 章 · 77 条引用（含 ClinicalTrials.gov 试验 `NCT05654623`、`NCT05006716` 与 FDA 说明书 `NDA219835`）· 5 张对照表 · 2 张示意图 · 2 篇方法学专栏 · 19 份研究笔记 · 13 条审稿修订 · 约 48 分钟 · `$1.57`
- **裁决矛盾证据，阐明分歧根源**：

> 极性降低作为设计准则的证据因此分成两半。在完全计算的 comPASS 一侧，系综平均回转半径是吸收的主导贡献者，单独的极性或尺寸描述符接近随机 [40]，ROC 判别只落在中等水平，实验增强的 ePASS 最强，BBI 在小鼠偏弱，而 ETR 作为独立预测器几乎没有区分度 [40]。……在极性削减逻辑的起点一侧，ETR 的作者报告在 TPSA 很高的区间只有更强的极性削减者仍能维持可接受的通透性与吸收，并由此把 ETR 当作可设计的指标 [55]。约 1500 个化合物的独立评估给出相反方向，看不到低 ETR 与高吸收的关系，反而 ETR 高于 0.8 似有利，且极性削减最强的分子吸收都差 [8]。双方都把分歧归给数据集构成：一方集合以高极性化合物为主，另一方在长期执行口服准则之后已很少保留 TPSA 高于 180 Å² 的分子，削减极性的收益在这个集合里本就没有可展示的空间 [8]。裁决只能落在这一层，极性降低是有机制的化学，其收益是否显现取决于集合里还剩多少高极性分子。

论文引用附 DOI，临床试验附 NCT 编号、分期、招募状态与结果张贴状态，FDA 说明书附申请号与生效日期：

```text
[1]  Andy Pike et al. "Optimising proteolysis-targeting chimeras (PROTACs) for oral drug
     delivery: a drug metabolism and pharmacokinetics perspective." Drug Discovery Today,
     2020 (Q1). DOI: 10.1016/j.drudis.2020.07.013
[9]  ClinicalTrials.gov. "A Study to Learn About a New Medicine Called Vepdegestrant
     (ARV-471, PF-07850327) in People Who Have Advanced Metastatic Breast Cancer."
     NCT05654623 · Phase 3 · Active, not recruiting · N = 624 · Results posted
[67] FDA Structured Product Label. VEPPANU (VEPDEGESTRANT).
     Application NDA219835 · Rigel Pharmaceuticals, Inc. · Effective 2026-06-12
```

### 例二：固态锂金属电池固体电解质与界面稳定化（材料化学）

- **体量与实测成本**：9 章 · 112 篇引用 · 3 张对照表 · 2 张示意图 · 2 篇方法学专栏 · 10 份研究笔记 · 15 条审稿修订 · 约 45 分钟 · `$1.06`
- **按参数区间区分相反结论，保留非单调规律**：

> 致密化也只在某一区间内起保护作用。在孔网络仍连通两端电极的低密度区，提高密度缩小了可供锂填充的孔体积，短路反而更快 [81]。高密度端的收益是实在的，放电等离子烧结把 Li₆PS₅Cl 从 83% 提到 99% 相对密度，沉积临界电流从 1 升到 10 mA cm⁻² [79]。但同一次微观结构分析显示，致密化同时缩小孔径、减少孔密度、缩短并压窄裂纹，其中缩小孔径抬高临界值、减少孔密度则压低临界值，实测结果是前者占优 [79]。两套结论并不冲突，它们落在不同密度区间，只有在孔不再逾渗之后才汇合 [81][79]。

---

## 融入现有科研工作流

- 📁 **Zotero 导入与写回**：一键导入并增量同步现有书库，新发现的论文与综述引文可直接写回，亦可复制或导出 Word（`.docx`）、RIS 与 BibTeX。每篇论文全局仅存一份，可同时归属多个论文库。
- 🔐 **机构订阅浏览器连接器**：在设置中配对 [Edge / Chrome 扩展](extensions/citemine-connector)，遇期刊付费墙时自动通过本机已登录的机构浏览器会话获取全文。
- 🤖 **Claude Code / Cursor / Codex（MCP）**：内置 **22 个标准 MCP 工具**，为外部 AI 编程与科研助手补齐本地正文表格检索、机构全文入库、临床试验与药品监管查询能力：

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

接入后可直接向您的 AI 助手提问，例如：
- 「用 CiteMine 检索我本地论文库里关于口服 PROTAC 生物利用度的正文段落与表格数据，并列出出处页码。」
- 「核对 Vepdegestrant 在 ClinicalTrials.gov 的 3 期试验进展与 FDA 官方说明书关键信息。」
- 「在线检索近三年 Li₆PS₅Cl 致密化临界电流密度的论文，通过已配对浏览器获取全文入库后整理对比表。」

MCP 服务与桌面应用共用同一本地文献库与后台守护进程；`command` 指向 `citemine` 可执行文件，已包含于[独立 CLI 发布包](#其他运行方式)中。

### 内置数据源（24 个）

| 类别 | 数据源 |
| :--- | :--- |
| 📚 **学术文献** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **临床试验登记** | ClinicalTrials.gov · 欧盟 CTIS · EU CTR · 日本 jRCT |
| ⚖️ **药品监管** | openFDA 说明书（SPL）+ FAERS 药物警戒 · Drugs@FDA · EMA · 欧盟上市登记 · PMDA · RxNorm |
| 🧬 **分子与组学** | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |

---

## 快速上手

三步完成首次检索：**下载并安装 → 配置 API Key → 发起首次检索**。

| 系统 | 安装包 | 架构 | 本地加速 |
| :--- | :--- | :--- | :--- |
| **macOS** | `.dmg` | Apple Silicon（暂不支持 Intel） | CoreML / Metal |
| **Windows** | `.exe`（安装向导） | Windows 10 / 11 x64 | DirectML |
| **Linux** | `.AppImage` | x64 | CPU 或 Vulkan |

**1. 下载并安装。** 前往 [Releases](https://github.com/corvo007/Citemine/releases) 下载对应系统的安装包。开源构建暂未进行商业签名与公证，首次启动时系统将提示一次确认：

- **macOS**：将应用拖入「应用程序」后双击；若被 Gatekeeper 拦截，前往「系统设置 → 隐私与安全性」点击「仍要打开」。
- **Windows**：SmartScreen 提示「已保护你的电脑」时，点击「更多信息 → 仍要运行」继续安装。
- **Linux**：在文件属性中勾选「允许作为程序运行」。若双击无响应，通常为缺少 `libfuse2`，Ubuntu 24.04 安装 `libfuse2t64` 即可。

**2. 配置 API Key。** 首次启动自动进入引导页：推荐通过 [SiliconFlow](https://cloud.siliconflow.cn) 以单个 API Key 同时配置大模型、向量与重排服务；进入主界面后可在设置中自由切换为 DeepSeek、Claude、OpenAI、Gemini、OpenRouter 或本机 vLLM 等兼容服务，各模型角色支持独立指定。

**3. 发起首次检索并验证溯源。** 在快搜中选择「在线」或「混合」模式，直接输入您的研究问题，或粘贴示例问题试跑（例如：`口服 PROTAC 的生物利用度一般有多高？ARV-110 和 ARV-471 的暴露数据如何？`）。待右侧证据卡片生成后，点击回答中的任意数字上标，右侧即高亮并定位至对应原文段落与完整表头。

---

## 常见问题

<details>
<summary><b>没有本地文献库可以直接使用吗？</b></summary>

可以。在快搜中选择「在线」或「混合」模式，系统将直接从公开学术源与已配对的机构订阅实时检索并入库；已有 Zotero 书库或本地 PDF 文件夹亦可直接合并检索。

</details>

<details>
<summary><b>如何配置模型与 API Key？成本如何？</b></summary>

CiteMine 采用自带密钥（BYOK）模式，无月费与次数上限，仅产生所配置模型 API 的实际调用费用。推荐在 [SiliconFlow](https://cloud.siliconflow.cn) 以单个密钥覆盖大模型、向量与重排服务，后续可随时切换至 DeepSeek、Claude、OpenAI、Gemini 或本机 vLLM 等兼容服务。上方两份多章 Deep Research 综述实测 API 费用分别为 `$1.57` 与 `$1.06`，单次快搜成本远低于此。

</details>

<details>
<summary><b>与 Elicit、Consensus、Undermind、ChatGPT Deep Research 有何区别？</b></summary>

| | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| BYOK 模式，无月费与次数上限 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 复用机构浏览器会话获取付费全文 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 本地书库（Zotero / PDF）与公开学术源合并检索 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 检索正文段落与完整表格，点击上标回溯原段 | ✅ | 部分 | ✅ | ❌ | ❌ |
| 综述内置机制 / 象限示意图、跨文献对照表与方法学专栏 | ✅ | 仅简表 | ❌ | ❌ | 仅纯文本 / 简表 |
| 公开中间研究笔记、审稿意见与修订记录（含未采纳证据核对） | ✅ | ❌ | ❌ | ❌ | ❌ |
| 论文 × 临床试验 × FDA / EMA 说明书 × FAERS 同屏核对 | ✅ | 部分（无 FAERS） | ❌ | ❌ | ❌ |
| 开源（AGPL-3.0），支持本地运行与自部署 | ✅ | ❌ | ❌ | ❌ | ❌ |

<sub>基于各产品公开功能整理（2026 年 11 月）。</sub>

</details>

<details>
<summary><b>如何与 Zotero 配合使用？</b></summary>

CiteMine 与 Zotero 互补协作：可一键导入并增量同步 Zotero 书库，再将新发现的论文与综述引文写回 Zotero，保留既有的文献管理与写作引用流程。

</details>

---

## 其他运行方式

桌面应用之外，同一后端支持命令行、MCP 与 Docker 部署。

### 命令行与 MCP

独立 CLI 发布包适用于实验室服务器、无图形界面的 Linux 环境，或将 22 个 MCP 工具接入 Claude Code / Cursor：

```bash
export CITEMINE_API_KEY=sk-...    # 也可于启动后在网页设置中配置
./citemine serve                  # 前台常驻（不自动空闲退出，适合服务器 / systemd）
./citemine serve --daemon         # 后台运行（默认空闲 10 分钟退出，CITEMINE_IDLE_TIMEOUT=0 可禁用）
```

在终端直接发起查询，或通过环境变量直连远程单服务器实例（同样适用于 MCP）：

```bash
./citemine search "口服 PROTAC 的生物利用度一般有多高？ARV-471 的大鼠口服暴露数据如何？"   # 快搜
./citemine dr "固态锂金属电池固体电解质与界面稳定化体系的发展路径与展望"              # Deep Research

# 连接远程单服务器实例（跳过本机守护进程）
export CITEMINE_URL=https://citemine.example.com
export CITEMINE_AUTH_TOKEN=your-strong-secret-token
./citemine search "PROTAC oral bioavailability"
```

桌面应用内置同一后端，MCP 配置参见上方[融入现有科研工作流](#融入现有科研工作流)（在 MCP 配置的 `env` 中传入 `CITEMINE_URL` 与 `CITEMINE_AUTH_TOKEN` 即可连接远程实例）。

### Docker 与单服务器部署（Linux amd64）

适用于实验室主机、NAS 或个人 VPS（容器默认前台常驻，不会空闲退出）：

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build
```

打开 `http://127.0.0.1:3000`，在引导页配置 API Key。文献数据持久化于 Docker 命名卷，`docker compose down` 不会清除数据。

**远程访问与前后端分离部署：**

- **Token 鉴权（远程必配）**：设置 `CITEMINE_AUTH_TOKEN=<高强度随机令牌>` 后，所有 `/api/*` 与关机接口强制要求 `Authorization: Bearer <token>`。页面首次打开将自动弹出令牌输入框；切勿直接通过 `-p 3000:3000` 暴露至公网，应绑定 `-p 127.0.0.1:3000:3000` 并经 HTTPS 反向代理（Nginx / Caddy / Tailscale Serve）转发。
- **域名与跨域**：经反向代理访问时设置 `CITEMINE_ALLOWED_HOSTS=citemine.example.com`；设为 `*` 时必须同时配置 `CITEMINE_AUTH_TOKEN`，否则服务拒绝启动。前后端分离部署时追加 `CITEMINE_ALLOWED_ORIGINS=https://web.example.com`，并在网页连接弹窗中填写后端地址与 Token（亦可在构建期配置 `VITE_API_BASE`）。
- **长连接保活**：SSE 响应内置每 20 秒心跳帧与 `X-Accel-Buffering: no`，保障长时间 Deep Research 在反向代理下稳定传输。
- **多设备浏览器连接器**：扩展支持配置远程 `https://` 地址（拒绝远程明文 HTTP），多台设备可同时配对同一服务器。
- **适用边界**：面向单用户自托管（不含多租户账号隔离）；远程服务器无法直接读写另一台设备上的本地 Zotero 附件路径。

---

## 本地开发

**前置依赖**：Node.js 24、yarn 1、Git LFS

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
yarn setup                        # 安装前后端依赖

yarn dev                          # 同时启动前后端（http://localhost:5173）
yarn dev:frontend                 # 仅启动 Vite 前端
yarn dev:backend                  # 仅启动 Hono 后端 API（http://127.0.0.1:3000）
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

编码规范与模块入口见 [`CLAUDE.md`](CLAUDE.md)。

---

## 参与贡献

- 🐛 [提交 Issue](https://github.com/corvo007/Citemine/issues)：反馈问题、检索质量建议或希望接入的数据源
- 💡 [发起 Pull Request](https://github.com/corvo007/Citemine/pulls)
- ⭐ 若 CiteMine 对您的研究有所助益，欢迎点亮 Star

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

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `BYOK` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

**English**: `AI literature search` · `deep research` · `BYOK` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

</details>
