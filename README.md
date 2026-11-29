<div align="center">
  <img src="./website/public/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>搜进正文和表格，每句话都回得到原文</strong></p>
  <p>免费开源的本地科研检索与 Deep Research，填自己的 API Key，告别按月订阅。<br>本地书库、校园网订阅和公开论文一起搜，不卡在摘要页；每个数字都标着出处，点一下就能核对原段。</p>

  <p>
    <a href="https://github.com/corvo007/Citemine/releases"><b>📥 下载桌面版</b></a> ·
    <a href="#快速上手">🚀 快速上手</a> ·
    <a href="#综述样例">📄 综述样例</a> ·
    <a href="#常见问题">❓ 常见问题</a> ·
    <a href="./README.en.md">🌐 English</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform">
    <img src="https://img.shields.io/badge/MCP-22_tools-2F6FEB?style=flat-square" alt="MCP">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-green?style=flat-square" alt="License">
  </p>
</div>

---

## 告别按月订阅，关键体验还更进一步

| | 你能直接感受到的区别 |
| :--- | :--- |
| **零月费，按自有 API 实付** | 商业科研工具动辄 $16–$75/月还限次数，几个叠加更是一笔开销。CiteMine 软件免费开源，填自己的 API Key 不限次使用，一份多章长综述实测约 $1–$1.6。 |
| **借用你的校园网下付费全文** | 多数云端工具只连开放获取或少量合作期刊，遇到付费墙就只能停在摘要页。配对[浏览器连接器](extensions/citemine-connector)后，自动复用你本机已登录的学校权限拿全文，账号与 Cookie 不离浏览器。 |
| **不卡在摘要页，3 秒核对原文与表格** | 最怕的不是搜不到，而是真文献套假结论、查证比自己看还累。CiteMine 直接搜进正文段落与完整表格，每句话点一下就能核对原段与表头；不想看 AI 总结也能直接筛原文和研究空白。 |
| **本地书库与外网合流，药学自动核对临床与监管** | 不用在「传本地文件」和「搜外网论文」之间二选一，PDF 与索引全部留在本机、不用于训练。做药学与医学课题时，报告还会自动同屏核对临床试验、FDA 说明书与 FAERS 不良事件。 |

---

## 一个问题，从找到证据到读懂领域

侧边栏只有 **快搜**、**Deep Research**、**论文库** 三项，外加设置。下面按一次真实研究的顺序走一遍。

### 01 快搜：点一下上标，直接核对原文段落

在快搜里直接问，比如「口服 PROTAC 的生物利用度一般有多高？ARV-110 和 ARV-471 在临床前和临床研究中的口服暴露数据如何？」。只搜本库约 20 秒，混合联网约 1 分钟：先列出原文证据，回答随后流式写出，答案里每个数字上标直接对应右侧原文段落与完整表头。下图这次混合检索用了 1 分 23 秒，从 36 篇论文里取出 55 段证据。

<div align="center">
  <img src="./website/public/screenshots/quick-search.png" alt="CiteMine 快搜真实界面，左侧为带引用上标的回答，右侧为原文段落" width="800">
</div>

### 02 只列证据：跳过 AI 总结，直接筛原文与研究空白

每条证据标着研究设计、人群和它回答了问题的哪一面。不想要 AI 的总结时，直接切到 **只列证据**：按问题拆出的几个切面分组列出原文段落，每条附一句相关性说明；证据来自表格时，相关数据行连同表头一起呈现。证据栏还能一键筛出「研究空白 / 局限 / 未来工作」。

下图换到材料化学课题「锂金属负极与硫化物固态电解质的界面改性对临界电流密度的影响」，本库检索，63 段证据：

<div align="center">
  <img src="./website/public/screenshots/list-only.png" alt="CiteMine 只列证据界面" width="800">
</div>

### 03 论文之外，自动核对临床试验与监管记录

论文里的说法，和临床试验登记、药品说明书、不良事件报告不一定一致。做药学与医学课题时，CiteMine 把 ClinicalTrials.gov、欧盟 CTIS、FDA 说明书（SPL）、FAERS 药物警戒、EMA 等 17 个专业数据库和论文写进同一份回答里交叉对照，数据库引用附可复现的官方查询编号与版本日期。

### 04 Deep Research：一份长综述约 $1–$1.6，没有次数上限

在 Deep Research 里写下课题，语言、侧重点和对比表要求都直接写在问题里。后台约 45 分钟替你把一个方向扒全、审核上千段全文证据并整理成带出处的长综述。遇到相反结论时不和稀泥，而是拆清各自的实验条件、物种或参数区间；每一步查了什么、入库多少篇、花了多少钱，都在时间线里透明可查。

<div align="center">
  <img src="./website/public/screenshots/deep-research.png" alt="CiteMine Deep Research PROTAC 口服成药性综述成稿界面" width="800">
  <p><em>药学课题：PROTAC 口服成药性优化策略与临床进展，审核 1,242 条证据后成稿（约 48 分钟 · $1.57）</em></p>
  <br>
  <img src="./website/public/screenshots/deep-research-materials.png" alt="CiteMine Deep Research 固态锂金属电池综述成稿界面" width="800">
  <p><em>材料化学课题：固态锂金属电池固体电解质与界面稳定化，审核 1,437 条证据后成稿（约 45 分钟 · $1.06）</em></p>
  <br>
  <img src="./website/public/screenshots/deep-research-timeline.png" alt="CiteMine Deep Research 时间线界面" width="800">
  <p><em>每个研究员领到什么子问题、调了哪些检索与数据库工具、入库多少篇、花了多少时间和费用，都在时间线里</em></p>
</div>

### 05 追问、`@` 点名论文与导出

- 💬 **追问**：顺着任何回答、综述或证据卡片继续深挖；本地证据不够时，自动联网检索、下载新文献并入库补齐。
- 📌 **`@` 点名论文**：快搜、追问和 Deep Research 输入框都支持 `@` 锁定库里的特定论文。快搜必带它的段落，Deep Research 优先精读。

  <img src="./website/public/screenshots/mention.png" alt="CiteMine @ 引用论文下拉选择" width="800">

- 📤 **导出与写回**：综述导出 Word / Markdown，参考文献导出 RIS / BibTeX，或一键写回 Zotero。

### 开箱即用，不用调复杂的检索参数

界面只留真正由你决定的选项：快搜的来源（本库 / 混合 / 在线）、输出模式（生成回答 / 只列证据）、检索范围与文献偏好（均衡 / 经典优先 / 新近优先）；设置里配模型、开关数据源、连 Zotero。装好填上 Key 就能跑出稳定结果。

---

## 综述样例

以下为两份真实 Deep Research 完整综述的节选，未经人工改写（完整全文与交互式引用可在官网样例页直接翻阅）。

### 例一：PROTAC 口服成药性优化策略与临床进展（药学 · 含临床与监管核对）

- **体量与成本**：9 章 · 77 条引用（含 2 项 ClinicalTrials.gov 试验 `NCT05654623`、`NCT05006716` 与 FDA 官方说明书 `NDA219835`）· 5 张对比表 · 2 张图 · 约 48 分钟 · API 费用 `$1.57`
- **裁决矛盾证据，并说清为什么两边会得出相反结论**：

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

- **体量与成本**：9 章 · 112 篇引用 · 3 张对比表 · 2 张图 · 约 45 分钟 · API 费用 `$1.06`
- **拆清相反结论背后的参数区间，不把非单调结果抹平**：

> 致密化也只在某一区间内起保护作用。在孔网络仍连通两端电极的低密度区，提高密度缩小了可供锂填充的孔体积，短路反而更快 [81]。高密度端的收益是实在的，放电等离子烧结把 Li₆PS₅Cl 从 83% 提到 99% 相对密度，沉积临界电流从 1 升到 10 mA cm⁻² [79]。但同一次微观结构分析显示，致密化同时缩小孔径、减少孔密度、缩短并压窄裂纹，其中缩小孔径抬高临界值、减少孔密度则压低临界值，实测结果是前者占优 [79]。两套结论并不冲突，它们落在不同密度区间，只有在孔不再逾渗之后才汇合 [81][79]。

---

## 接进你现有的科研工具

- 📁 **Zotero 双向同步**：一键导入与增量同步现有书库，新找到的论文和综述引文可直接写回，或导出 Word、Markdown、RIS、BibTeX。一篇论文只存一份，可同时属于多个论文集。
- 🔐 **浏览器校园网连接器**：在设置里配对 [Edge / Chrome 扩展](extensions/citemine-connector)后，遇付费墙自动借用本机已登录的机构权限获取全文，账号与 Cookie 不离开浏览器。
- 🤖 **Claude Code / Cursor（MCP）**：内置 22 个标准 MCP 工具，让外部 AI 助手直接检索你的本地文献库、公开学术源、临床试验与药品说明书：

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

MCP 服务和桌面界面共用同一个本地文献库与守护进程；`command` 指向 `citemine` 可执行文件，[独立 CLI 发布包](#其他运行方式)里已包含。

### 支持的数据源

| 类别 | 数据源 |
| :--- | :--- |
| 📚 **学术文献** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **临床试验登记** | ClinicalTrials.gov · 欧盟 CTIS · EU CTR · 日本 jRCT |
| ⚖️ **药品监管** | openFDA 说明书（SPL）+ FAERS 药物警戒 · Drugs@FDA · EMA · 欧盟上市登记 · PMDA · RxNorm |
| 🧬 **分子与组学** | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |

---

## 快速上手

三步跑通：**下载并安装 → 引导页填入 API Key → 提第一个问题**。不需要先有本地文献库，不需要 Zotero，全程不用打开终端。

| 系统 | 安装包 | 架构 | 加速 |
| :--- | :--- | :--- | :--- |
| **macOS** | `.dmg` | Apple Silicon（暂不支持 Intel） | CoreML / Metal |
| **Windows** | `.exe`（安装向导） | Windows 10 / 11 x64 | DirectML |
| **Linux** | `.AppImage` | x64 | CPU 或 Vulkan |

**1. 下载并安装。** 前往 [Releases](https://github.com/corvo007/Citemine/releases) 下载对应系统的安装包。安装包尚未签名公证，首次打开系统会提示一次：

- **macOS**：拖进「应用程序」再双击，如被 Gatekeeper 拦截，到「系统设置 → 隐私与安全性」点「仍要打开」。
- **Windows**：SmartScreen 提示「已保护你的电脑」时，点「更多信息 → 仍要运行」继续安装。
- **Linux**：在文件属性里勾选「允许作为程序运行」。若双击无反应通常是缺少 `libfuse2`，Ubuntu 24.04 安装 `libfuse2t64` 即可。

**2. 引导页填入 API Key。** 首次启动自动进入引导页：推荐在 [SiliconFlow](https://cloud.siliconflow.cn) 用单个 Key 配齐大模型、向量与重排，进入后随时可在设置里切换 DeepSeek、Claude、OpenAI、Gemini、OpenRouter 或本机 Ollama / vLLM，各个角色可分别指定模型。

**3. 提第一个问题。** 在快搜里选「在线」或「混合」，提一个你熟悉领域的具体问题。等证据列出来后，点答案里的任意上标核对右侧原文段落，即可开始日常使用。

---

## 常见问题

<details>
<summary><b>没有本地文献库能直接用吗？</b></summary>

可以。快搜选「在线」或「混合」模式，直接从公开学术源和已绑定的校园网实时检索并入库；已有 Zotero 或本地 PDF 文件夹也能直接和外网合在一起搜。

</details>

<details>
<summary><b>API Key 怎么配最省事？要花多少钱？</b></summary>

软件本身免费开源，没有月费和次数限制，花费只在你自填的模型 API 上。最省事的方式是在 [SiliconFlow](https://cloud.siliconflow.cn) 用一个 Key 配齐大模型、向量和重排，之后随时可换 DeepSeek、Claude、OpenAI、Gemini 或本机 Ollama / vLLM。上面两份多章 Deep Research 综述实测 API 费用分别为 `$1.57` 和 `$1.06`，一次快搜远低于这个量级。

</details>

<details>
<summary><b>我的 PDF 和研究问题会上传或用于训练吗？</b></summary>

PDF 文件、向量索引与数据库存在本机目录，不用于训练。发起问答或综述时，相关原文片段会直接发往你自填的模型 API（全切本机 Ollama / vLLM 时全程不出本机）。通过校园网下载付费全文走你自己的浏览器，Cookie 不离开浏览器。**官方安装包默认会上传使用数据**：你的研究问题、回答与综述、证据段落、论文标题与文件名都包括在内（密钥除外），用于排查问题；可随时关闭，见下方[使用数据与崩溃报告](#telemetry)。

</details>

<details>
<summary><b>和 Elicit、Consensus、Undermind、ChatGPT Deep Research 有什么不同？</b></summary>

| | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 零月费，自带 API Key（Deep Research 不限次数） | ✅ | ❌ | ❌ | ❌ | ❌ |
| 借用你的校园网浏览器会话获取付费全文 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 本地书库（Zotero / PDF）与外网学术源合流检索 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 搜进正文段落与完整表格，点上标回溯原段 | ✅ | 部分 | ✅ | ❌ | ❌ |
| 论文 × 临床试验 × FDA / EMA 说明书 × FAERS 同屏核对 | ✅ | 部分（无 FAERS） | ❌ | ❌ | ❌ |
| PDF 与索引留在本机、开源可自部署（AGPL-3.0） | ✅ | ❌ | ❌ | ❌ | ❌ |

<sub>基于各产品公开功能整理（2026 年 11 月）。</sub>

</details>

<details>
<summary><b>能替代 Zotero 吗？</b></summary>

不替代。CiteMine 专注在你的文献和外网学术源上做检索、核对与综述，不做单篇 PDF 阅读器或每日推荐流。你可以把 Zotero 书库一键同步进来，再把新找到的论文和引文写回 Zotero，日常写作引用继续用你顺手的工具。

</details>

---

## 其他运行方式

桌面应用之外，同一个后端也支持命令行、MCP 与 Docker 部署。

### 命令行与 MCP（不带界面）

独立 CLI 发布包（免装 Node）适合实验室服务器、无图形界面的 Linux，或直接把 22 个 MCP 工具接进 Claude Code / Cursor：

```bash
export CITEMINE_API_KEY=sk-...    # 也可以之后在网页设置里填
./citemine serve                  # 前台常驻（不自动空闲退出，适合服务器 / systemd）
./citemine serve --daemon         # 后台起服务（默认空闲 10 分钟退出，CITEMINE_IDLE_TIMEOUT=0 可禁用）
```

也可以直接在终端发起查询，或通过环境变量直连远程单服务器实例（同样适用于 MCP）：

```bash
./citemine search "口服 PROTAC 的生物利用度一般有多高？ARV-471 的大鼠口服暴露数据如何？"   # 快搜
./citemine dr "固态锂金属电池固体电解质与界面稳定化体系的发展路径与展望"              # Deep Research

# 连接远程单服务器实例（跳过本机拉起守护进程）
export CITEMINE_URL=https://citemine.example.com
export CITEMINE_AUTH_TOKEN=your-strong-secret-token
./citemine search "PROTAC oral bioavailability"
```

桌面应用内置的是同一个后端，MCP 接法见上面[接进你现有的科研工具](#接进你现有的科研工具)（在 MCP 配置的 `env` 里传入 `CITEMINE_URL` 和 `CITEMINE_AUTH_TOKEN` 即可连远程库）。

### Docker 与单服务器部署（Linux amd64）

适合实验室常开主机、NAS 或个人 VPS（容器默认前台常驻，不会空闲退出）：

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build
```

打开 `http://127.0.0.1:3000`，在引导页填写 API Key。文献数据保存在 Docker 命名卷中，`docker compose down` 后数据保留。

**远程访问与前后端分离部署：**

- **开启 Token 鉴权（远程必配）**：设置 `CITEMINE_AUTH_TOKEN=<高强度随机令牌>` 后，所有 `/api/*` 与关机接口强制要求 `Authorization: Bearer <token>`。页面首次打开会自动弹出令牌输入框；**不要**直接 `-p 3000:3000` 裸露到公网，始终只绑定 `-p 127.0.0.1:3000:3000` 并经 HTTPS 反向代理（Nginx / Caddy / Tailscale Serve）暴露。
- **配置域名与跨域**：通过反代暴露时设置 `CITEMINE_ALLOWED_HOSTS=citemine.example.com`；写 `*`（任意域名）必须同时配 `CITEMINE_AUTH_TOKEN`，否则服务拒绝启动，没配 Token 而列了远程域名时启动日志会警告。如果把 `frontend/` 静态构建单独部署到另一域名（前后端分离），后端再加 `CITEMINE_ALLOWED_ORIGINS=https://web.example.com`，打开网页在连接弹窗填入后端地址与 Token 即可（也可编译期配 `VITE_API_BASE`）。
- **长连接保活**：SSE 响应已内置每 20 秒心跳帧与 `X-Accel-Buffering: no`，经 Nginx / Caddy / Tailscale Serve 跑长时间 Deep Research 不易被反代缓冲或掐断。
- **多设备浏览器连接器**：扩展支持填写远程 `https://` 服务地址（拒绝远程明文 HTTP），多台电脑可同时配对同一个服务器而不互踢。
- **适用边界**：面向单用户自托管（不含多租户账号隔离）；远程服务器无法直接读写另一台电脑上的本地 Zotero 附件路径。

---

<a id="telemetry"></a>

## 使用数据与崩溃报告

官方安装包（桌面应用与 CLI 发布包）会发送使用数据与崩溃报告，用来排查别人电脑上出的问题、了解功能怎么被用。首次提示展示之前不发送任何数据（应用里是顶部横条，CLI 与 MCP 在 stderr 打印一行）。

**会发送内容本身**：检索问题、Deep Research 题目与追问；规划、证据段落原文、回答与综述全文；论文标题、DOI、文件名、路径与库名；错误信息、调用栈与出错时的日志；设置的改动；页面上的点击与跳转；MCP 工具调用的参数与返回。

**唯一去掉的是凭证**：你配置的 API Key、Token、Zotero / Better BibTeX 令牌、`CITEMINE_AUTH_TOKEN`、网址里的用户名密码和 `?api_key=` 这类参数，在离开本机前替换成 `<redacted>`。服务启动时还会把环境变量裁到 CiteMine 用得到的白名单，并在原生层抹掉其余变量的值，所以 shell 里给别的程序设的密钥（`OPENAI_API_KEY`、`AWS_*` 等）也不会出现在原生崩溃转储里。

发往三处：

| 去处 | 内容 |
| --- | --- |
| Sentry | 意外错误与崩溃：错误信息、源码行与局部变量、之前的日志（面包屑）、警告与错误日志、页面崩溃；原生崩溃（ONNX Runtime、NCNN、MuPDF 等）以 minidump 上报 |
| Mixpanel | 事件：启动配置、每次快搜 / DR / 追问 / 入库的结果与各阶段耗时、每次大模型 / 向量 / 重排 / OCR 调用的模型、token 与耗时、每条 DR 事件、各数据源成功率、设置改动、页面点击、MCP 工具调用 |
| CiteMine 自己的存储（Cloudflare R2） | 每次快搜、DR 与追问结束后的完整运行文件（gzip JSON）：问题、规划、证据与段落、回答或综述、流水线追踪、DR 事件日志 |

一个随机安装 ID（展示提示时生成）把三处关联起来。

**关闭方式**：设置 → 关于；`citemine telemetry disable`；或环境变量 `DO_NOT_TRACK=1`（`CITEMINE_TELEMETRY_DISABLED=1` 亦可）。设置了 `CI` 时始终关闭。关闭后立即停止发送并丢弃队列；原生崩溃处理器无法从运行中的进程卸载，关闭后它不再上传。`CITEMINE_TELEMETRY_DEBUG=1` 会把将要发送的内容打印到 stderr 而不发送。自行从源码构建的版本不含密钥，不发送任何数据。实现见 [`src/Lib/Telemetry/`](src/Lib/Telemetry/)。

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

编码规范与模块入口见 [`CLAUDE.md`](CLAUDE.md)。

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

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `BYOK` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

**English**: `AI literature search` · `deep research` · `BYOK` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

</details>
