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
      "开源本地科研检索与 Deep Research 引擎。",
      "打通本地文献库、机构订阅与公开学术源，每项数据均可回溯原文段落。",
    ],
    docsLink: "阅读文档",
    metaLine: "AGPL-3.0 开源 · 本地运行 · macOS / Windows / Linux",
    tablistLabel: "核心功能界面预览",
    tabs: [
      {
        id: "quick",
        label: "快搜",
        caption: "点击引用上标即可核对原文段落与完整表头，亦支持跳过总结直接按研究空白与表格筛选。",
        image: "/screenshots/quick-search.png",
        alt: "CiteMine 快搜真实界面，左侧为带引用上标的回答，右侧为原文段落",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption: "多智能体后台拆解课题、审核上千段全文证据并生成多章节综述，调研路径与开销清晰记录。",
        image: "/screenshots/deep-research.png",
        alt: "CiteMine Deep Research PROTAC 口服成药性长综述成稿界面",
      },
    ],
  },
  whyBetter: {
    eyebrow: "核心能力",
    title: "面向严肃科研的全文检索与综合",
    points: [
      {
        heading: "正文与表格级检索",
        detail:
          "深入检索 Methods、Results 与完整数据表，点击引用上标即定位对应段落、页码与表头。支持切至「只列证据」，按研究空白与局限直接筛选原文。",
      },
      {
        heading: "复用机构订阅获取全文",
        detail:
          "配对浏览器连接器，通过本机已登录的机构会话获取期刊付费全文，突破公开摘要页的覆盖边界。",
      },
      {
        heading: "文献与临床监管交叉核对",
        detail:
          "整合本地书库与 24 个学术及专业数据源。面对药学与医学课题，自动关联 ClinicalTrials.gov、FDA / EMA 说明书与 FAERS 记录。",
      },
      {
        heading: "自有密钥，自由配置模型",
        detail:
          "采用 BYOK 模式，按实际模型 API 消耗计费且无运行次数上限。自由切换 SiliconFlow、DeepSeek、Claude、OpenAI、Gemini 或本机 Ollama / vLLM。",
      },
    ],
  },
  proof: {
    eyebrow: "即时溯源",
    title: "点击引用上标，核对原文段落",
    deck: "以下节选自真实快搜结果。点击正文中的任意引用上标，即可在右侧对照具体页码与原文出处。",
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
    eyebrow: "Deep Research",
    title: "深度文献综述，直面研究分歧",
    deck: "后台运行约 45 分钟，系统拆解子问题、审核上千段全文证据并输出多章节综述。遇到相反结论时区分实验条件与参数区间，实测单篇 API 成本约 $1–$1.6。",
    readFullLabel: "阅览完整综述与引用",
    items: [
      {
        slug: "solid-state-batteries",
        field: "材料化学",
        heading: "固态锂金属电池固体电解质与界面稳定化",
        metrics: "9 章 · 112 篇引用 · 3 张对比表 · 2 张图 · 约 45 分钟 · $1.06",
        highlight: "从体相离子输运延伸至界面电子阻断与锂丝穿透力学，厘清不同电解质体系的结构权衡与可比边界。",
        image: "/screenshots/deep-research-materials.png",
        alt: "CiteMine Deep Research 固态锂金属电池综述真实截图",
      },
      {
        slug: "oral-protac",
        field: "药学 · 含临床与监管核对",
        heading: "PROTAC 口服成药性优化策略与临床进展",
        metrics: "9 章 · 77 篇引用（含 2 项临床试验与 FDA 说明书）· 5 张表 · 约 48 分钟 · $1.57",
        highlight:
          "结合 ClinicalTrials.gov（NCT05654623、NCT05006716）与 FDA 官方说明书（NDA219835），梳理 CRBN / VHL 体系的结构权衡与临床暴露证据。",
        image: "/screenshots/deep-research.png",
        alt: "CiteMine Deep Research PROTAC 口服成药性综述真实截图",
      },
    ],
  },
  closing: {
    integrationsTitle: "融入现有科研工作流",
    integrations: [
      {
        heading: "Zotero 双向同步",
        detail: "一键导入并增量同步现有书库，新发现的论文与综述引文可直接写回，亦可导出为 Word、Markdown、RIS 与 BibTeX。",
      },
      {
        heading: "机构订阅浏览器连接器",
        detail: "在设置中配对 Edge / Chrome 扩展，遇期刊付费墙时自动通过本机已登录的机构会话获取全文。",
      },
      {
        heading: "Claude Code / Cursor（MCP）",
        detail: "内置 22 个标准 MCP 工具，便于外部 AI 助手直接检索本地文献库、公开学术源、临床试验与药品说明书。",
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
        a: "首次启动在引导页填入一个 API Key 即可使用（推荐在 ",
        link: { label: "SiliconFlow", href: "https://cloud.siliconflow.cn" },
        aAfter: " 以单个密钥覆盖大模型、向量与重排服务），后续可随时切换至 DeepSeek、Claude、OpenAI、Gemini 或本机 Ollama / vLLM。",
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
    cliHint: "支持以独立守护进程或 Docker 容器运行，并将 22 个 MCP 工具接入 Claude Code、Cursor 等客户端。",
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
