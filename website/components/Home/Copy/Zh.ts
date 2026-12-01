import type { HomeCopy } from "./Types";

export const zh: HomeCopy = {
  meta: {
    pageTitle: "CiteMine｜搜进正文和表格，每句话都回得到原文",
    description:
      "开源本地科研检索与 Deep Research 引擎。打通本地文献库、机构订阅与公开学术源，直达正文与表格，每项结论皆可溯源。",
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
      "摘要几乎不写剂量、工艺条件与实验表格。",
      "CiteMine 统一检索本地书库、机构订阅与 24 个数据源，直达原文段落与表头。",
    ],
    docsLink: "阅读文档",
    metaLine: "AGPL-3.0 开源 · 本地运行 · macOS / Windows / Linux",
    tablistLabel: "核心功能界面预览",
    tabs: [
      {
        id: "quick",
        label: "快搜",
        caption: "混合检索 1 分 23 秒，从 36 篇论文召回 55 段原文证据。点击引用上标即定位页码与完整表头，亦可切换「只列证据」直接筛选表格与研究空白。",
        image: "/screenshots/quick-search.png",
        alt: "CiteMine 快搜真实界面，左侧为带引用上标的回答，右侧为原文段落",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption: "后台 48 分钟审阅 1,242 条全文证据，产成带示意图、多维证据表与方法学专栏的 9 章 77 引用综述，并交叉核对临床试验与 FDA 说明书（实测 API 费用 $1.57）。",
        image: "/screenshots/deep-research.png",
        alt: "CiteMine Deep Research PROTAC 口服成药性长综述成稿界面",
      },
      {
        id: "notes",
        label: "研究笔记",
        caption: "呈现协调者领域摸底、各研究员子问题发现、多轮证据缺口评估与独立审稿总评；调研阶段参考但未采纳的论文亦标注为虚线引用，点击即核对原文。",
        image: "/screenshots/deep-research-notes.png",
        alt: "CiteMine Deep Research 研究笔记界面，展示协调者领域摸底、研究员子问题发现与可点击文献引用",
      },
    ],
  },
  whyBetter: {
    eyebrow: "实证优势",
    title: "深入正文与表格，过程全程可审计",
    points: [
      {
        heading: "正文段落与完整表格检索",
        detail:
          "段落级检索比仅搜摘要的平均精确率高 47%（Lin 2009）。本机离线解析引擎在 1,443 张真实论文表格上实测单元格 F1 达 0.970，自动修复损坏的希腊字母与负指数（如将 25 mg ml21 还原为 25 μg ml⁻¹）。",
      },
      {
        heading: "机构付费全文与 24 个跨源库",
        detail:
          "配对浏览器连接器复用本机机构会话获取期刊付费全文；统一检索本地书库与 24 个学术及专业数据源，药学与医学课题自动关联 ClinicalTrials.gov、欧盟 CTIS、FDA / EMA 说明书与 FAERS 记录。",
      },
      {
        heading: "期刊级综述结构与研究笔记",
        detail:
          "成稿内置机制与象限示意图、跨文献结构化对照表及可折叠方法学专栏；同步公开协调者摸底、各研究员调研笔记与逐条审稿修订记录，研究过程与文献取舍全程可查。",
      },
      {
        heading: "自有密钥与 22 个标准 MCP 工具",
        detail:
          "采用自带密钥（BYOK）模式按实际 API 消耗计费且无次数上限，自由切换 SiliconFlow、DeepSeek、Claude、OpenAI、Gemini 或本机 vLLM，并可通过 MCP 接入 Claude Code、Cursor 与 Codex。",
      },
    ],
  },
  proof: {
    eyebrow: "即时溯源",
    title: "摘要里没有数字，正文里有",
    deck: "以下为真实快搜回答的首句。Apprato 2024 的 94 词摘要不含任何生物利用度数值，CiteMine 直接从正文与结果表中召回数据。点击任意上标即可在右侧逐字核对原文。",
    question: "口服 PROTAC 的生物利用度一般有多高？",
    answer: [
      "口服 PROTAC 的生物利用度总体偏低且依赖结构：",
      { claim: "在 1,806 个大鼠评价的 PROTAC 中，仅 15% 达到 F ≥ 25%", cite: "schade" },
      "；",
      {
        claim: "已报道的 55 个里，20 个啮齿类 F ≤ 5%，但 CRBN 类最高可达 89%，不少落在 20–40%",
        cite: "apprato",
      },
      "；",
      {
        claim: "AstraZeneca 内部项目约三分之一可在小鼠达到 F > 30%，传统小分子约为三分之二",
        cite: "pike",
      },
      "。",
    ],
    hint: "点击上方上标 [5] [16] [11]，切换对应的原文段落。",
    moreActions: "基于结果可继续追问、使用 @ 指定库内特定论文，或切换至「只列证据」直接按维度筛选表格与研究空白。",
    passageLabel: "原文段落",
    pageTemplate: "第 {page} 页",
    citeAriaTemplate: "查看证据 [{rank}] {name}",
  },
  reports: {
    eyebrow: "Deep Research · 图表专栏与完整研究笔记",
    title: "不只交出成稿，更交付完整研究笔记",
    deck: "后台运行约 45 分钟，生成带机制与象限示意图、跨文献对照表及方法学专栏的多章节综述（实测约 $1–$1.6）。点开任意样例，均可在线核验正文引用、阶段研究笔记与独立审稿修订记录。",
    readFullLabel: "阅览图表专栏、研究笔记与审稿记录",
    items: [
      {
        slug: "solid-state-batteries",
        field: "材料化学",
        heading: "固态锂金属电池电解质与界面稳定化",
        metrics: "9 章 · 112 引用 · 2 图 3 表 2 专栏 · 10 份研究笔记 · 15 条审稿修订 · $1.06",
        highlight:
          "内置力学耦合流程图、失效区象限图、跨家族电导对照表与 2 篇方法学专栏；按孔隙区间厘清致密化看似相反的结论，高密度端将 Li₆PS₅Cl 从 83% 提至 99% 后临界电流由 1 升至 10 mA cm⁻²。",
        image: "/screenshots/deep-research-diagram.png",
        alt: "CiteMine Deep Research 固态锂金属电池综述中的堆叠压力与电流密度四失效区象限示意图",
      },
      {
        slug: "oral-protac",
        field: "药学 · 含临床与监管核对",
        heading: "PROTAC 口服成药性策略与临床进展",
        metrics: "9 章 · 77 引用 · 2 图 5 表 2 专栏 · 19 份研究笔记 · 13 条审稿修订 · $1.57",
        highlight:
          "内置 5 张跨文献属性与临床对照表、性质象限图、时间线与 2 篇方法学专栏；将两家药企对 ETR 指标的分歧归因至 TPSA > 180 Å² 样本构成差异，并同屏核对 3 期试验（NCT05654623）与 FDA 说明书（NDA219835）。",
        image: "/screenshots/deep-research-table.png",
        alt: "CiteMine Deep Research PROTAC 综述中的 Ro5、bRo5 与临床口服包络六列属性对照表",
      },
    ],
  },
  closing: {
    integrationsTitle: "融入现有科研工作流",
    integrations: [
      {
        heading: "Zotero 导入与写回",
        detail: "一键导入并增量同步现有书库，新发现的论文与综述引文可直接写回，亦可复制或导出为 Word（.docx）、RIS 与 BibTeX。",
      },
      {
        heading: "机构订阅浏览器连接器",
        detail: "在设置中配对 Edge / Chrome 扩展，遇期刊付费墙时自动通过本机已登录的机构会话获取全文。",
      },
      {
        heading: "Claude Code / Cursor / Codex（MCP）",
        detail: "内置 22 个标准 MCP 工具，为外部 AI 助手补齐本地正文表格检索、机构全文入库与临床监管库查询能力，共用同一本地书库与守护进程。",
      },
    ],
    docsLinkLabel: "查看完整文档",
    faqTitle: "常见问题",
    faqs: [
      {
        q: "没有本地文献库可以直接使用吗？",
        a: "可以。在快搜中选择「在线」或「混合」模式，系统将直接从公开学术源与已配对的机构订阅实时检索并入库；已有 Zotero 书库或本地 PDF 文件夹亦可合并检索。",
      },
      {
        q: "如何配置模型与 API Key？",
        a: "首次启动在引导页填入 API Key 即可使用（推荐在 ",
        link: { label: "SiliconFlow", href: "https://cloud.siliconflow.cn" },
        aAfter: " 以单个密钥覆盖大模型、向量与重排服务），后续可随时切换至 DeepSeek、Claude、OpenAI、Gemini 或本机 vLLM 等兼容服务。",
      },
      {
        q: "支持哪些学科领域？",
        a: "CiteMine 适用于泛 STEM 与生物医药各学科的全文检索与综述，包括材料化学、生命科学、临床医学与工程领域；面对药学与医学课题，系统将自动启用临床试验、FDA / EMA 说明书与 FAERS 交叉核对。",
      },
    ],
    installTitle: "开始使用",
    desktopHeading: "桌面应用",
    desktopPlatforms: "提供 macOS Apple Silicon (.dmg)、Windows 10 / 11 x64 (.exe) 与 Linux x64 (.AppImage) 原生安装包。",
    steps: ["下载并安装", "配置 API Key", "发起首次检索"],
    cliHeading: "命令行、Docker 与 MCP",
    cliHint: "支持以独立守护进程或 Docker 容器运行，并将 22 个 MCP 工具接入 Claude Code、Cursor 与 Codex 等客户端。",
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
      "演示节选来自 Schade 2024 (J Med Chem)、Apprato 2024 (Drug Discov Today, CC BY 4.0) 与 Pike 2020 (Drug Discov Today)。",
  },
};
