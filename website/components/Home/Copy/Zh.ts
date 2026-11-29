import type { HomeCopy } from "./Types";

export const zh: HomeCopy = {
  meta: {
    pageTitle: "CiteMine｜搜进正文和表格，每句话都回得到原文",
    description:
      "开源免费的本地科研检索与 Deep Research，自填 API Key、告别按月订阅。把本地书库、校园网订阅和公开论文放在一起搜，每个数字都能点回原文段落。",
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
      "免费开源的本地科研检索与 Deep Research，填自己的 API Key，告别按月订阅。",
      "本地书库、校园网订阅和公开论文一起搜，不卡在摘要页。",
    ],
    docsLink: "阅读文档",
    metaLine: "AGPL-3.0 开源 · 本地运行 · macOS / Windows / Linux",
    tablistLabel: "核心功能界面预览",
    tabs: [
      {
        id: "quick",
        label: "快搜",
        caption:
          "回答里的每个数字都能点回原文与完整表头（本地约 20 秒，混合在线约 1 分钟），也可跳过总结直接筛原文与研究空白。",
        image: "/screenshots/quick-search.png",
        alt: "CiteMine 快搜真实界面，左侧为带引用上标的回答，右侧为原文段落",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption: "后台拆解子问题、审核上千段全文证据并写出多章综述；只付自有模型 API 费用，没有次数上限。",
        image: "/screenshots/deep-research.png",
        alt: "CiteMine Deep Research PROTAC 口服成药性长综述成稿界面",
      },
    ],
  },
  whyBetter: {
    eyebrow: "替代商业订阅",
    title: "告别按月订阅，关键体验还更进一步",
    points: [
      {
        heading: "零月费，按自有 API 实付",
        detail:
          "商业科研工具动辄 $16–$75/月还限次数，几个叠加更是一笔开销。CiteMine 软件免费开源，填自己的 API Key 不限次使用，一份 10 章长综述实测约 $1–$1.6。",
      },
      {
        heading: "借用你的校园网下付费全文",
        detail:
          "多数云端工具只连开放获取或少量合作期刊，遇到付费墙就只能看摘要页。配对浏览器扩展后，CiteMine 自动复用你本机已登录的学校权限拿全文，账号与 Cookie 不离浏览器。",
      },
      {
        heading: "不卡在摘要页，3 秒核对原文与表格",
        detail:
          "最怕的不是搜不到，而是真文献套假结论、查证比自己看还累。CiteMine 直接搜进正文段落与完整表格，每句话点一下就能核对原段；不想看 AI 总结也能直接筛原文和研究空白。",
      },
      {
        heading: "本地书库与外网合流，药学自动核对临床与监管",
        detail:
          "不用在「传本地文件」和「搜外网论文」之间二选一，PDF 与索引全部留在本机、不用于训练。做药学与医学课题时，报告还会自动同屏核对临床试验、FDA 说明书与 FAERS 不良事件。",
      },
    ],
  },
  proof: {
    eyebrow: "快搜体验",
    title: "点一下上标，直接核对原文段落",
    deck: "最坑的不是编假文献，而是文献存在、数字却张冠李戴。下面节选自一次真实快搜结果，点一下上标就能核对具体页码与原文。",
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
    hint: "点上面任意上标 [5] [16] [11]，切换对应的原文段落。",
    moreActions: "顺着回答还能继续追问、用 @ 点名锁定库里某篇论文，或跳过 AI 总结直接按切面筛研究空白与表格。",
    passageLabel: "原文段落",
    pageTemplate: "第 {page} 页",
    citeAriaTemplate: "查看证据 [{rank}] {name}",
  },
  reports: {
    eyebrow: "Deep Research",
    title: "一份长综述约 $1–$1.6，没有次数上限",
    deck: "后台约 45 分钟替你把一个方向扒全、审核上千段全文证据并整理成带出处的长综述。遇到相反结论时不和稀泥，而是拆清各自的实验条件，每一步查了什么、花了多少钱都在时间线里透明可查。",
    readFullLabel: "阅读完整综述与引用",
    items: [
      {
        slug: "solid-state-batteries",
        field: "材料化学",
        heading: "固态锂金属电池固体电解质与界面稳定化",
        metrics: "9 章 · 112 篇引用 · 3 张对比表 · 2 张图 · 约 45 分钟 · $1.06",
        highlight: "从体相输运讲到界面电子阻断与锂丝穿透力学，拆清不同电解质家族的结构权衡与可比性边界。",
        image: "/screenshots/deep-research-materials.png",
        alt: "CiteMine Deep Research 固态锂金属电池综述真实截图",
      },
      {
        slug: "oral-protac",
        field: "药学 · 含临床与监管核对",
        heading: "PROTAC 口服成药性优化策略与临床进展",
        metrics: "9 章 · 77 篇引用（含 2 项临床试验与 FDA 说明书）· 5 张表 · 约 48 分钟 · $1.57",
        highlight: "结合 ClinicalTrials.gov（NCT05654623、NCT05006716）与 FDA 官方说明书（NDA219835），梳理 CRBN/VHL 结构权衡与临床暴露证据。",
        image: "/screenshots/deep-research.png",
        alt: "CiteMine Deep Research PROTAC 口服成药性综述真实截图",
      },
    ],
  },
  closing: {
    integrationsTitle: "接进你现有的科研工具",
    integrations: [
      {
        heading: "Zotero 双向同步",
        detail: "一键导入与增量同步现有书库，新找到的论文和综述引文可直接写回，或导出 Word、Markdown、RIS、BibTeX。",
      },
      {
        heading: "浏览器校园网连接器",
        detail: "在设置里配对 Edge / Chrome 扩展后，遇付费墙自动借用本机已登录的机构权限获取全文，登录态不离开浏览器。",
      },
      {
        heading: "Claude Code / Cursor（MCP）",
        detail: "内置 22 个标准 MCP 工具，让外部 AI 助手直接检索你的本地文献库、公开学术源、临床试验与药品说明书。",
      },
    ],
    docsLinkLabel: "查看完整文档",
    faqTitle: "常见问题",
    faqs: [
      {
        q: "没有本地文献库能直接用吗？",
        a: "可以。快搜选「在线」或「混合」模式，直接从公开学术源和已绑定的校园网实时检索并入库；已有 Zotero 或本地文件夹也能直接和外网合在一起搜。",
      },
      {
        q: "API Key 怎么配最省事？支持哪些模型？",
        a: "首次打开按引导贴入一个 API Key 就能开始用（推荐在 ",
        link: { label: "SiliconFlow", href: "https://cloud.siliconflow.cn" },
        aAfter: " 用单个 Key 配齐大模型、向量和重排），进入后随时可换 DeepSeek、Claude、OpenAI、Gemini 或本机 Ollama / vLLM。",
      },
      {
        q: "我的 PDF 和研究问题会上传或用于训练吗？",
        a: "PDF 原文、索引与数据库存在本机目录，不用于训练；发起问答或综述时，相关原文片段会直接发往你自填的模型 API。官方安装包默认会上传使用数据，包括你的研究问题、回答与论文标题（密钥除外），用于排查问题，可随时关闭。",
      },
    ],
    installTitle: "开始使用",
    desktopHeading: "桌面版（推荐）",
    desktopPlatforms: "提供 macOS Apple Silicon (.dmg)、Windows 10 / 11 x64 (.exe) 与 Linux x64 (.AppImage)。",
    steps: ["下载并安装", "引导页填入 API Key", "提第一个问题"],
    cliHeading: "命令行、Docker 与 MCP",
    cliHint: "也可在终端运行独立守护进程，或将 22 个 MCP 工具接入 Claude Code、Cursor 等客户端。",
    cliCommand: "./citemine serve --daemon",
    copyLabel: "复制命令",
    copiedLabel: "已复制",
    docsInstallLabel: "安装与首次启动说明",
  },
  footer: {
    license: "AGPL-3.0 开源许可",
    docs: "用户文档",
    source: "GitHub",
    attribution:
      "演示节选来自 Schade 2024 (J Med Chem)、Apprato 2024 (Drug Discov Today, CC BY 4.0) 与 Pike 2020 (Drug Discov Today)。",
  },
};
