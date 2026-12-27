import type { HomeCopy } from "./Types";

export const zh: HomeCopy = {
  meta: {
    pageTitle: "CiteMine｜搜进正文和表格，每句话都回得到原文",
    description:
      "开源本地科研检索与 Deep Research 引擎。统一检索本地书库、机构付费全文与 24 个学术及专业数据源，每项数据直连原文段落与完整表头。",
  },
  nav: {
    docs: "文档",
    download: "下载",
    switchLang: "EN",
  },
  download: {
    label: "下载桌面版",
  },
  hero: {
    title: ["搜进正文和表格，", "每句话都回得到原文"],
    deck: [
      "关键剂量、实验条件与结果表，几乎都不在摘要里。",
      "CiteMine 联合检索本地书库、机构付费全文与 24 个数据源，将每个数字锚定到原文段落与完整表头。",
    ],
    docsLink: "阅读文档",
    metaLine: "AGPL-3.0 开源 · 本地运行 · macOS / Windows / Linux",
    tablistLabel: "核心功能界面预览",
    tabs: [
      {
        id: "quick",
        label: "快搜",
        caption:
          "混合检索从 66 篇论文召回 105 段原文证据并汇总 7 项 CVOT 对比表。点击引用上标即可定位原文与 JCR 分区，亦可按问题维度与研究空白筛选。",
        image: "/screenshots/quick-search.png",
        alt: "CiteMine 快搜真实界面：GLP-1 受体激动剂的心血管结局回答与右侧原文证据卡片",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption:
          "多智能体审核 1,868 条全文证据，产成 7 章 21 节、99 篇引用、含 3 图 5 表 3 专栏的 PROTAC 长综述，并同屏交叉核对临床试验与 FDA 说明书。",
        image: "/screenshots/deep-research.png",
        alt: "CiteMine Deep Research PROTAC 口服生物利用度与临床耐药长综述成稿界面",
      },
      {
        id: "notes",
        label: "研究笔记",
        caption:
          "公开协调者领域摸底、12 份多轮研究员子问题交接、证据缺口评估与独立审稿修订记录；调研阶段读过但未采纳的论文亦标注为虚线引用，点击即核对原文。",
        image: "/screenshots/deep-research-notes.png",
        alt: "CiteMine Deep Research 研究笔记界面，展示协调者领域摸底与研究员阶段交接",
      },
    ],
  },
  whyBetter: {
    eyebrow: "实证优势",
    title: "深入正文与表格，每项结论经得起推敲",
    points: [
      {
        heading: "正文段落与完整表格直检",
        detail:
          "关键定量数据大多落在 Methods、Results 与三线表中。段落级检索比仅搜摘要的平均精确率高 47%（Lin 2009）；本机离线解析在 1,443 张真实论文表上实测 F1 = 0.970，并自动修复损坏的希腊字母与负指数（如将 25 mg ml21 还原为 25 μg ml⁻¹）。",
      },
      {
        heading: "打通机构付费全文与 24 个数据源",
        detail:
          "配对浏览器连接器复用本机已登录的机构会话，直接获取期刊付费全文；统一检索本地书库与 24 个学术及专业数据源，药学与医学课题自动交叉核对 ClinicalTrials.gov、欧盟 CTIS、FDA / EMA 说明书与 FAERS 记录。",
      },
      {
        heading: "期刊级综述排版与完整研究笔记",
        detail:
          "Deep Research 交付带机制与象限示意图、跨文献对照表及方法学专栏的多章综述；同时公开协调者摸底、各研究员笔记与逐条审稿修订记录，连调研阶段读过但未采纳的论文也可点击核对原文。",
      },
      {
        heading: "自有密钥无次数上限，内置 21 个 MCP 工具",
        detail:
          "自带 API Key 按实际调用计费，无月费与运行次数限制；自由切换 SiliconFlow、DeepSeek、Claude、OpenAI、Gemini 或本机 vLLM，并将 21 个标准 MCP 工具接入 Claude Code、Cursor 与 Codex。",
      },
    ],
  },
  proof: {
    eyebrow: "即时溯源",
    title: "效应量与阴性对照，逐字回溯原文",
    deck: "以下为真实快搜回答的首段核心结论。CiteMine 直接从顶级期刊正文与结果段召回荟萃效应量与阴性试验对照，点击任意上标即可在右侧逐字核对出处。",
    question: "GLP-1 受体激动剂的心血管结局",
    answer: [
      "在 2 型糖尿病合并高心血管风险人群中，",
      {
        claim: "8 项 CVOT（60,080 例）荟萃分析显示 GLP-1 RA 降低 3 点 MACE 14%（HR 0.86，NNT = 65）",
        cite: "sattar",
      },
      "；",
      {
        claim: "2024 年汇总进一步确认肾衰竭风险降低 16%（HR 0.84）且肾功能恶化降低 21%（HR 0.79）",
        cite: "badve",
      },
      "；但药物间并不完全一致，",
      {
        claim: "EXSCEL 试验（NCT01144338）显示每周一次艾塞那肽的 MACE 发生率与安慰剂无显著差异",
        cite: "holman",
      },
      "。",
    ],
    hint: "点击上方上标 [1] [5] [41]，切换对应的原文段落。",
    moreActions: "基于结果可继续追问、使用 @ 指定库内特定论文，或切换至「只列证据」直接按维度筛选表格与研究空白。",
    passageLabel: "原文段落",
    pageTemplate: "第 {page} 页",
    citeAriaTemplate: "查看证据 [{rank}] {name}",
  },
  reports: {
    eyebrow: "Deep Research · 图表专栏与研究笔记",
    title: "不只交出成稿，更交付完整研究笔记",
    deck: "后台多智能体拆解子问题并审核上千段全文证据，输出带机制与象限示意图、跨文献对照表及方法学专栏的长综述。打开任意样例，在线核验正文引用、阶段研究笔记与独立审稿修订记录。",
    readFullLabel: "在线阅读完整样例",
    items: [
      {
        slug: "oral-protac",
        field: "药学 · 含临床与监管核对",
        heading: "PROTAC 口服生物利用度、三元协同性与临床耐药",
        metrics: "7 章 21 节 · 99 引用 · 5 表 3 图 3 专栏 · 15 份研究笔记 · $2.13",
        highlight:
          "1,806 个工业化合物中仅约 15% 达可接受大鼠吸收，溶剂暴露氢键供体（eHBD ≤ 2）构成核心硬约束。系统拆解连接子甲基化降外排（ACBI2 F = 22%）及协同性与降解深度的分离，并同屏核对 VERITAC-2 临床试验与 FDA 说明书（NDA219835）。",
        image: "/screenshots/deep-research-table.png",
        alt: "CiteMine Deep Research PROTAC 综述中的传统五规则、bRo5 与口服 PROTAC 性质预算对照表",
      },
      {
        slug: "cuproptosis",
        field: "肿瘤药理 · 含临床试验核对",
        heading: "铜死亡分子机制、肿瘤选择性争议与临床转化",
        metrics: "7 章 18 节 · 76 引用 · 8 表 3 图 3 专栏 · 16 份研究笔记 · $0.75",
        highlight:
          "呼吸依赖与糖酵解细胞敏感性相差近三个数量级，1% 缺氧下通路必需性随即消失。按离子载体浓度与铜摩尔比划清铜死亡、副凋亡与铁死亡归属，并核对 Elesclomol 651 例 3 期终止试验（NCT00522834）与卵巢癌 2 期 19.6% 缓解率。",
        image: "/screenshots/deep-research-diagram.png",
        alt: "CiteMine Deep Research 铜死亡综述中的离子载体浓度与外加铜摩尔比四象限归属示意图",
      },
    ],
  },
  closing: {
    integrationsTitle: "融入现有科研工作流",
    integrations: [
      {
        heading: "Zotero 同步与写回",
        detail: "一键导入并增量同步现有书库，新发现的论文与综述引文可直接写回，亦可导出为 Word（.docx）、RIS 与 BibTeX。",
      },
      {
        heading: "机构订阅浏览器连接器",
        detail: "在设置中配对 Edge / Chrome 扩展，遇期刊付费墙时自动复用本机已登录的机构会话获取全文。",
      },
      {
        heading: "Claude Code / Cursor / Codex（MCP）",
        detail: "内置 21 个标准 MCP 工具，让外部 AI 助手直接调用本地正文表格检索、机构全文入库与临床监管库查询，共用同一本地书库。",
      },
    ],
    docsLinkLabel: "查看完整文档",
    faqTitle: "常见问题",
    faqs: [
      {
        q: "没有本地文献库可以直接使用吗？",
        a: "可以。在快搜中选择「在线」或「混合」模式，系统直接从公开学术源与已配对的机构订阅实时检索并入库；已有 Zotero 书库或本地 PDF 文件夹亦可随时合并检索。",
      },
      {
        q: "如何配置模型与 API Key？",
        a: "首次启动在引导页填入一个 API Key 即可使用（推荐在 ",
        link: { label: "SiliconFlow", href: "https://cloud.siliconflow.cn" },
        aAfter: " 以单个密钥同时覆盖大模型、向量与重排服务），后续可随时切换至 DeepSeek、Claude、OpenAI、Gemini 或本机 vLLM。",
      },
      {
        q: "支持哪些学科领域？",
        a: "CiteMine 适用于泛 STEM 与生物医药各学科的全文检索与综述，包括材料化学、生命科学、临床医学与工程领域；面对药学与医学课题，自动启用临床试验、FDA / EMA 说明书与 FAERS 交叉核对。",
      },
    ],
    installTitle: "三分钟开始第一次全文检索",
    desktopHeading: "桌面应用",
    desktopPlatforms: "提供 macOS Apple Silicon (.dmg)、Windows 10 / 11 x64 (.exe) 与 Linux x64 (.AppImage) 原生安装包，安装即用。",
    steps: ["下载并安装", "填入 API Key", "完成首次溯源检索"],
    cliHeading: "命令行、Docker 与 MCP",
    cliHint: "从 Releases 下载独立命令行发布包，或通过 Docker 部署至服务器与 NAS；21 个内置 MCP 工具可同步接入 Claude Code、Cursor 与 Codex。",
    cliCommand: "./citemine serve --daemon",
    copyLabel: "复制命令",
    copiedLabel: "已复制",
    docsInstallLabel: "安装与配置指南",
  },
  footer: {
    license: "AGPL-3.0 开源许可",
    docs: "用户文档",
    source: "GitHub",
    attribution:
      "演示节选来自 Sattar 2021 (Lancet Diabetes Endocrinol)、Badve 2024 (Lancet Diabetes Endocrinol) 与 Holman 2017 (N Engl J Med)。",
  },
};
