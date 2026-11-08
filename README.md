<div align="center">
  <img src="./docs/assets/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>从文献中挖掘证据，用引证回答问题。</strong></p>
  <p>一个问题，读完全文、查完试验、核完 FDA 说明书——<br>给你一份<strong>每句话都能点回原文</strong>的报告。</p>

  <p>
    📚 <b>109</b> 条可溯源引用 / 一次调研 ·
    🧪 <b>18</b> 个试验与监管数据库 ·
    ⚡ <b>2.7 秒</b>解析一篇 PDF ·
    🤖 <b>22</b> 个 MCP 工具
  </p>

  <p>
    <a href="#快速开始">🚀 快速开始</a> ·
    <a href="#效果展示">📄 效果展示</a> ·
    <a href="https://github.com/corvo007/Citemine/releases">📥 下载</a> ·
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

## 还在一篇篇下 PDF、Ctrl+F 找原文？

查一个药的证据，通常要：搜 PubMed → 一篇篇下载全文 → 翻到方法和结果找数字 → 再去 ClinicalTrials.gov 核对试验设计 → 再去 FDA 说明书确认适应证和剂量 → 最后把散落在十几个标签页里的东西拼成一段话。

而通用 AI 的回答，往往只引用摘要或网页，数字从哪来、是不是幻觉，还得你自己再查一遍。

**CiteMine 不一样。** 问一个问题，它自己检索、下载、读全文、查试验登记和监管数据，给你一份**每个事实都能点回原文段落**的答案。

---

## 为什么是 CiteMine？

|  | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :-- | :--: | :--: | :--: | :--: | :--: |
| 🔍 全文**段落级**检索，不止摘要 | ✅ | ❌ | ✅ | ❌ | ❌ |
| 🔐 用**你自己的机构订阅**获取付费全文 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 💊 论文 × **FDA 说明书 / FAERS / EMA** 同一报告交叉核对 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🏠 文献库、全文、报告**全部存在本地** | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🔓 **开源**，可自部署 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🧠 **自选模型**：DeepSeek / Claude / GPT / 本地 vLLM… | ✅ | ❌ | ❌ | ❌ | ❌ |
| ♾️ Deep Research **不限次数**，按 API 用量付费 | ✅ | ❌ | ❌ | ❌ | ❌ |

> 📈 **按段落检索为什么重要？** 不良事件、次要终点、亚组和剂量数据往往只藏在 Results 和表格里，摘要根本不写。研究表明，以段落为检索单位比只检索摘要 **MAP 高 47%**[¹](#ref-lin2009)。

<sub id="ref-lin2009">¹ Lin J. [Is searching full text more effective than searching abstracts?](https://doi.org/10.1186/1471-2105-10-46) *BMC Bioinformatics* 2009;10:46. · 对比基于各产品公开信息，截至 2026 年 10 月。</sub>

---

## 核心特性

|        类别         | 亮点                                                                                  |
| :-----------------: | ------------------------------------------------------------------------------------- |
|  🔍 **读全文**  | 不止摘要——下载并解析全文，段落 / 表格 / 图片级检索，引用精确到原文段落           |
|  🎯 **逐段判读**  | 重排后的前 30 段逐段判读：标出研究设计与人群（如系统综述、成人脓毒症休克），说明回答了问题的哪一方面并附原文摘句；回答读被判为直接相关的段落，不足 3 段时补部分相关的 |
| 🧪 **跨源证据** | 论文 + ClinicalTrials.gov / FDA 说明书 / FAERS / EMA 等 18 个领域数据库，同一份报告交叉核对 |
| 🧠 **Deep Research** | 多 Agent 协作调研：检索 → 独立评估 → 写作 → 审稿，产出带图表、可核查的叙事综述 |
| 📋 **只列证据** | 快搜可以不生成回答，只列出证据，逐条标出它回答了问题的哪一方面、附上原文摘句，由你自己判断；看完可以直接追问 |
| 💬 **追问与导出** | 在答案、报告和证据列表上接着追问，追问时会按需联网搜索、下载入库新论文，也能查试验与 FDA 数据；一键复制、导出 Word，参考文献导出 RIS / BibTeX，或直接写入 Zotero |
| 📌 **@ 引用论文** | 在快搜、Deep Research、追问的输入框里打 @，按作者、年份或题名词从库里挑论文点名：快搜一定纳入它的段落，Deep Research 和追问先读它再继续检索 |
| 🗂️ **历史与选文** | 回答历史可搜索、分组、删除（删除不影响论文）；在证据卡片或报告参考文献里勾选论文，导出题录或加入库 |
|  📄 **本地 PDF 解析**  | 自研 native 提取管线，GPU 加速，11 页论文 2.7 秒，表格结构完整还原        |
|   🔐 **数据在本地**   | SQLite + LanceDB 存在你的电脑上；LLM / Embedding / Reranker 自带 Key，自己选模型；论文全局唯一，库只是标签，一篇论文可以属于多个库 |
| 🤖 **接入 Agent**  | 22 个 MCP 工具，Claude Code / Cursor 等 Agent 直接调用你的文献库                    |

---

## 界面预览

<div align="center">
  <img src="./docs/assets/quick-search.png" alt="CiteMine 快搜" width="800">
  <p><em>快搜：答案中的每个编号都对应右侧一段原文证据，点开就是原文段落；每条证据标出研究设计与人群，并说明它为什么相关；可以接着追问，或导出 Word</em></p>
  <br>
  <img src="./docs/assets/list-only.png" alt="CiteMine 只列证据" width="800">
  <p><em>只列证据：不生成回答，顶部列出问题的各个方面，每条证据标出它回答了哪一方面，并附上原文摘句；看完可以直接追问</em></p>
  <br>
  <img src="./docs/assets/mention.png" alt="CiteMine @ 引用论文" width="800">
  <p><em>@ 引用论文：在输入框里打 @，按作者、年份或题名词从库里挑论文，选中的论文列在输入框上方</em></p>
  <br>
  <img src="./docs/assets/deep-research.png" alt="CiteMine Deep Research 报告" width="800">
  <p><em>Deep Research 报告：22 个 Agent 协作，审核 1066 条证据后成稿，带目录，可复制或导出 Word</em></p>
  <br>
  <img src="./docs/assets/deep-research-timeline.png" alt="CiteMine Deep Research 时间线" width="800">
  <p><em>Deep Research 时间线：按阶段和 Agent 分组，每个研究员的子问题、工具调用、入库篇数和花费一目了然</em></p>
</div>

---

## 效果展示

两次 Deep Research，均无人工修改。

### 例一：BNCT 硼递送体系综述（2026-10-26）

「请用中文撰写一篇综述：硼中子俘获治疗（BNCT）的硼递送体系发展路径与展望。梳理不同代际硼载体的设计逻辑与演进原因，比较其肿瘤选择性、肿瘤与正常组织及血液的硼浓度比……包含比较表。」

- 9 个章节 + 数据与证据可用性：从载量竞赛到三个变量 → 第一代载体 → BPA 的药代天花板 → 定量与成像 → 第三代载体增益审计 → 机制路径之争 → 失败分型 → 研究方向 → 重写代际叙事
- **73 条引用**：72 篇论文 + 1 条 ClinicalTrials.gov 记录；审核 1066 条证据，本次论文集 243 篇中引用 72 篇
- 2 张图（剂量学假设链、失败分型）+ 1 张比较表（第三代载体增益审计）；20 个 Agent，用时 40 分钟，API 费用 $0.60
- 先检验领域通行的叙事，再按证据强度下判断，并写明判断的边界：

> ……BSH 单位分子载量最高，人体胶质瘤的肿瘤与血硼比却仅 0.6±0.2 [1]。BPA 的该比值不随剂量上升，稳定在约 3.7:1，其主导地位来自遍布全细胞并进入核内的分布 [3][6][7]。第三代平台的载量增益多由重复注射或延后取样换得，单次给药即同时抬高浓度与比值者目前仅 PVA-BPA 一例，且止步于与 BPA 相当 [8]。……需说明的是，BSH 经巯基混合二硫键滞留并致毒的机制仍属假说 [4]，跨载体比较普遍剂量与时点不一，BNCT 尚无 III 期随机对照试验 [11]，故上述判断的置信度受限于单一模型与自设方案。

论文引用带期刊分区和 DOI，试验登记记录带编号、阶段、状态和访问日期：

```
[1]  Katalin Hideghéty et al. "Tissue uptake of BSH in patients with glioblastoma in the
     EORTC 11961 phase I BNCT trial." Journal of Neuro-Oncology (Q2), 2003.
     DOI: 10.1007/bf02699941
[53] ClinicalTrials.gov. "Boron Neutron Capture Therapy (BNCT) Combined With Cetuximab in the
     Treatment of Locally Recurred Head and Neck Cancer." NCT00927147. Phase 1/2; Terminated.
     No posted results. Accessed 2026-10-26.
```

### 例二：司美格鲁肽调研，论文 × 试验登记 × 监管数据（2026-10-24）

「请用中文撰写一份详细、可核查的司美格鲁肽（semaglutide）调研报告，检索截止日期为2026年10月20日。结合原始论文正文与官方数据库，覆盖分子设计及药理机制、口服和注射制剂、2型糖尿病与肥胖、心血管和肾脏结局、MASH……」

- 12 个章节 + 数据与证据可用性：问题提出 → 分子设计 → 口服与皮下 → 2 型糖尿病 → 肥胖 → 心血管与肾脏 → MASH → 适应证外推 → 长期维持 → 安全性 → 证据图景（重复登记与标签分歧）→ 结论
- **109 条引用**：93 篇论文 + 16 条数据库记录（FDA 说明书 4 条、FAERS、ClinicalTrials.gov 3 条、EMA 2 条、欧盟上市登记、Drugs@FDA、EU CTR、CTIS、UniProt、PubChem）
- 6 张证据表；24 个 Agent，用时约 97 分钟，API 费用约 $1.9
- 不把各来源的结论简单叠加，而是解释它们为什么不一致：

> 同一事件在两个证据层级之间可以给出相反结论，胰腺炎是范例。31 项安慰剂对照试验、40,274 例中，活动组 59 例、安慰剂组 50 例急性胰腺炎，固定效应 OR 0.99（0.67 至 1.45），司美格鲁肽亚组 0.94 [10]。同一药物的 FAERS 失比例分析却给出胰腺炎 ROR 20.27 的强信号 [93]。分歧不出自数据矛盾，而出自分母：自发报告没有暴露人群，受适应证、公众关注与重复报告左右。……说明书保留胰腺炎警告并要求确诊后不得重启 [14]，这是风险管理，不是发生率的陈述。

引用不只是 DOI，数据库记录同样可复现：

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

## 两种模式

|              | ⚡ 快搜                        | 🧠 Deep Research                          |
| :----------- | :----------------------------- | :---------------------------------------- |
| 目标         | 帮你**找到**信息               | 帮你**理解**一个领域                      |
| 产出         | 证据列表 + 带引用的简短回答（也可以只列证据，看完再追问） | 多章节叙事综述，识别争议、裁决矛盾        |
| 耗时         | 本地约 20 秒出结果 / 联网约 1 分钟 | 约 40 分钟 – 2 小时                       |
| 适合         | 查一个数字、一个机制、一个结论 | 开题调研、journal club、进入新领域        |

> Deep Research 不是"替你写综述"，而是"替你读文献"——用一小时读完一个月的量，你拿着这张地图去做只有你能做的事：精读关键论文、跨领域推论、形成自己的研究想法。

---

## 快速开始

### 系统要求

| 平台    | 版本                          |
| :------ | :---------------------------- |
| Windows | 10/11 (x64)                   |
| macOS   | Apple Silicon（暂不支持 Intel） |
| Linux   | x64                           |

### 三步上手

1. **下载** — 在 [Releases](https://github.com/corvo007/Citemine/releases) 下载对应平台的压缩包并解压
2. **配置** — 设置一个 [SiliconFlow](https://cloud.siliconflow.cn) API Key，LLM、Embedding、Reranker 一次配齐
3. **开始** — 启动服务，用 CLI 或接入 MCP 开始提问

```bash
export CITEMINE_API_KEY=sk-...
./citemine serve --daemon

./citemine search "BNCT 中 BPA 的临床给药剂量和输注方案一般是怎样的？"
./citemine dr "硼中子俘获治疗（BNCT）硼递送体系的发展路径与展望"
```

> **提示**
>
> - 也可以在设置里换成 OpenAI 兼容端点（DeepSeek、OpenRouter、本地 vLLM / Ollama 等）、Anthropic 或 Gemini
> - 设置里可以测试每个模型能否正常生成，并列出服务商提供的模型；官方 OpenAI 的 GPT-5 / o 系列走原生 Responses 接口；思考、温度、最大输出留空时用服务端默认
> - 没有默认模型：规划、回答和 Deep Research 的各个角色都单独选模型（`CITEMINE_API_KEY` 或新手引导会一次填好），可以按角色控制成本；总结角色可选，不配时「只列证据」跳过相关性说明
> - Deep Research 依赖稳定的 function calling，Agent 角色建议使用能力较强的模型
> - 新构建的发布包已内置 Web 界面：运行 `./citemine serve` 后访问 `http://127.0.0.1:3000`。从源码打包前需先运行 `yarn --cwd frontend build`

### Docker（单用户 / Linux amd64）

先安装 Docker 与 Compose，并下载 Git LFS 模型：

```bash
git lfs pull
docker compose up -d --build
```

访问 `http://127.0.0.1:3000`，在引导页填写 API Key。数据保存在命名卷中，`docker compose down` 停止服务并保留数据。镜像默认使用 CPU，端口只映射到本机。

> **注意**：不用 Compose、直接 `docker run` 时，端口要写成 `-p 127.0.0.1:3000:3000`。写成 `-p 3000:3000` 会发布到所有网卡，同一网络的人能读到设置接口里的 API key 明文（服务没有登录鉴权）。Linux 上把数据卷换成宿主机目录前，先执行 `sudo chown -R 10001:10001 <目录>`：容器以 UID 10001 运行，否则写不进数据目录。

Zotero 的地址、Debug Bridge token、超时及附件目录映射可在「设置 → Zotero」填写。Docker 访问宿主机 Zotero 时，地址须能从容器到达，附件目录还需挂载并配置路径映射。`.env` 里的 `CITEMINE_ZOTERO_URL` / `CITEMINE_BBT_TOKEN` 只作初始值：留空等于未设置；值与上次启动不同时才写入设置，界面里的修改在重启后保留。详细配置见[分发与运行设置](docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md)。

### 接入 Claude Code / Cursor（MCP）

```json
{
  "mcpServers": {
    "citemine": { "command": "/path/to/citemine", "args": ["mcp"] }
  }
}
```

Agent 可以直接搜索在线文献、入库、检索段落、查询临床试验、FDA 和其他领域数据库。读取默认覆盖全部库，写入要指定库；Deep Research 运行建的论文集不在库列表里。

---

## 支持的数据源

| 类别           | 数据源                                                                         |
| :------------- | :----------------------------------------------------------------------------- |
| 文献检索       | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE       |
| 临床试验       | ClinicalTrials.gov · EU CTIS · EU CTR · jRCT                                   |
| 监管           | openFDA 说明书 + FAERS · Drugs@FDA · EMA · 欧盟上市登记 · PMDA · RxNorm        |
| 分子 / 组学    | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |
| 文献库         | Zotero 导入、同步与写入 · 本地 PDF 上传 · RIS / BibTeX 导出 · 论文库页建库 / 改名 / 删库 |

全文获取走出版商 HTML 提取 + 开放获取 PDF。如果你有机构订阅，可以用 [浏览器 Connector](extensions/citemine-connector) 借助自己已登录的浏览器保存论文，Cookie 不离开浏览器。

---

## 工作原理

```
问题 → Planner（核心实体 + 跨语言改写）
     → FTS 关键词检索 ∥ 向量检索
     → RRF 融合 → 质量过滤 / 去重 → Reranker 重排，每篇最多两段，取前 30 段
     → 逐段判读（研究设计、人群、回答了问题的哪一方面）
     → 证据流式推送 → 回答读判为直接相关的段落（不足 3 段补部分相关）
```

联网时，候选论文按重排名次争取入库名额：排名靠前的论文先入库，先下载完的不能插队。问题里 @ 了论文时，被引论文跨库召回，一定进入那 30 段，回答一定会读。

PDF 由 [`@citemine/docext`](packages/docext) 解析：MuPDF 渲染与文字提取 → PP-DocLayoutV3 版面检测 → TATR 表格结构识别，GPU（DirectML / CoreML / Vulkan / Metal）自动加速，无 GPU 回退 CPU。

更多技术细节见 [English README](docs/README_en.md#architecture)。

---

## 本地开发

**前提条件**：Node.js 24、yarn 1、Git LFS

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
yarn setup                        # 安装前后端依赖

yarn dev                          # 同时启动前后端（等同 dev:all）
yarn dev:frontend                 # 只启动 Vite → http://localhost:5173
yarn dev:backend                  # 只启动后端 → http://127.0.0.1:3000
```

桌面壳：`yarn setup:desktop` 安装依赖，`yarn build:sea && yarn dev:desktop` 启动；`yarn build:desktop` 生成当前平台安装包，`yarn build:desktop:dir` 只生成应用目录，`yarn test:desktop` 测试实际打包应用。安装、数据目录和首次运行说明见 [`desktop/README.md`](desktop/README.md)。

```bash
yarn build                        # 构建前端与后端，输出 dist/
yarn build:frontend               # 只构建前端，输出 frontend/dist/
yarn build:backend                # 只构建 API / CLI / MCP，输出 dist/
yarn build:sea                    # SEA 免 Node 发布包，输出 release-sea/
yarn build:portable               # 自带 Node 的便携包，输出 release/
yarn build:docker                 # 构建 Docker 镜像
yarn start                        # 启动已构建的 dist 服务

yarn typecheck                    # 前后端类型检查（也可分别 :frontend / :backend）
yarn lint                         # ESLint
yarn test:frontend                # 前端测试
yarn test:docker                  # Docker 容器 smoke
yarn docker:up                    # 启动容器
yarn docker:logs                  # 容器日志
yarn docker:down                  # 停止容器并保留数据
```

开发默认端口为后端 3000、前端 5173，可用 `PORT` / `VITE_PORT` 覆盖；前端开发代理跟随后端 `PORT`。前后端联合运行时，Ctrl+C 会一并停止；任一进程退出也会停止另一端。

SEA / 便携包打包时自动检查 Node：Homebrew 等共享 libnode 的运行时会切换为从 nodejs.org 下载、SHA-256 校验并缓存的同版本独立 Node；可用 `CITEMINE_NODE_BINARY` 指定已有的独立 Node，平台、架构及原生模块 ABI 必须匹配。`yarn package` 默认构建 SEA，`yarn package:sea --no-models` 可省去 OCR 模型。

编码约定与架构原则见 [`CLAUDE.md`](CLAUDE.md)，代码结构与各模块说明见 [`docs/code-wiki.md`](docs/code-wiki.md)。

---

## 贡献 & 支持

- [反馈问题](https://github.com/corvo007/Citemine/issues) — Bug、检索质量问题、想要的数据源都欢迎
- [提交 PR](https://github.com/corvo007/Citemine/pulls) — 欢迎贡献代码
- ⭐ **觉得有用？给个 Star**——这是让更多科研人发现 CiteMine 最直接的方式

---

## 致谢

[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [ncnn](https://github.com/Tencent/ncnn) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

以及所有提供开放 API 的学术与公共数据库：NCBI / NLM、FDA、EMA、EMBL-EBI、Semantic Scholar、OpenAlex、CrossRef。

---

本项目基于 [AGPL-3.0 License](LICENSE) 开源。浏览器 Connector 部分代码源自 Zotero Connectors（同为 AGPL-3.0），版权声明见 [`COPYING`](extensions/citemine-connector/COPYING)。

<sub>Made with ❤️ for researchers who want proof, not just answers</sub>

---

<details>
<summary>🔍 关键词</summary>

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `PDF表格提取` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

**English**: `AI literature search` · `deep research` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `PDF table extraction` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

</details>
