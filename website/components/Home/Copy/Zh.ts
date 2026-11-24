import type { HomeCopy } from "./Types";

export const zh: HomeCopy = {
  meta: {
    title: "CiteMine｜替你读文献，每句话都回得到原文",
    description:
      "面向药学与生物医药研究者的开源证据检索引擎。读论文正文与表格，对照临床试验登记和 FDA、EMA 监管数据，答案里每个数字都能点回原文那一段。文献库存在你自己的电脑上。",
  },
  nav: {
    workflow: "流程",
    reports: "报告",
    tools: "生态",
    faq: "问答",
    docs: "文档",
    download: "下载",
    switchLang: "EN",
    menu: "打开导航菜单",
    closeMenu: "关闭导航菜单",
  },
  download: {
    label: "下载桌面版",
    platforms: "macOS（Apple Silicon）、Windows 10 / 11、Linux x64",
  },
  hero: {
    title: ["替你读文献，", "每句话都回得到原文"],
    deck: "面向药学与生物医药研究者的证据检索引擎。它读论文的正文和表格，对照临床试验登记和 FDA、EMA 的监管记录。答案里的每个数字都标着出处，点一下就回到原文那一段。",
    secondary: "先看两份真实报告",
    setupLink: "安装要求与首次打开说明",
    note: "免费开源，AGPL-3.0。文献库存在你自己的电脑上，用你自己的模型 API Key。",
  },
  demo: {
    hint: "点答案里的数字，看它出自哪一段",
    question: "口服 PROTAC 的生物利用度一般有多高？ARV-110 和 ARV-471 在临床前和临床研究中的口服暴露数据如何？",
    stats: ["混合检索", "55 段证据", "36 篇论文", "1 分 23 秒"],
    answer: [
      "口服 PROTAC 的生物利用度总体偏低且高度依赖化合物结构：",
      { claim: "在 1806 个经大鼠评价的 PROTAC 中，仅 15% 达到 F≥25%", cite: "schade" },
      "；",
      {
        claim:
          "在 55 个已报道的 PROTAC 中，有 20 个在啮齿类动物中的 F≤5%，但 CRBN 类 PROTAC 的口服生物利用度可高达 89%，其中相当一部分落在 20–40% 区间",
        cite: "apprato",
      },
      "；",
      {
        claim: "AstraZeneca 的内部项目显示，约三分之一可实现 >30% 的小鼠口服生物利用度，而传统小分子约为三分之二",
        cite: "pike",
      },
      "。",
    ],
    more: "回答接下来逐项写 ARV-110 和 ARV-471 的临床前与临床数据。",
    passage: "引用段落",
    page: "第 {page} 页",
    citeLabel: "证据 {rank}，{name}",
    provenance: "这是 2026-11-24 一次真实快搜的回答第一句，原样照录。右侧是它引用的原文段落的节选。",
  },
  why: {
    title: ["通用 AI 读的是摘要，", "证据在正文和表格里"],
    body: "剂量、不良事件率、亚组结果、次要终点，几乎从不写进摘要。只读摘要的回答，你还得一条条回去核对。下面是同一篇论文的两处：它的摘要，和上面那个回答引用的正文段落。",
    paper:
      "Apprato 等，《Exploring the chemical space of orally bioavailable PROTACs》，Drug Discovery Today，2024。[^3]",
    abstractLabel: "摘要",
    abstractNote: "94 个词，没有一个生物利用度数字。",
    passageLabel: "正文",
    passageNote: "回答里的「55 个里有 20 个 F≤5%」「可高达 89%」「20–40% 区间」都出自这一段。",
    stat: "在 TREC 2007 基因组学评测上，以正文段落为检索单元，比只检索摘要的平均准确率（MAP）高 47%（bm25，p < 0.01）。[^1]",
    parsing: {
      eyebrow: "把正文和表格读对，全程在你的电脑上",
      rows: [
        {
          figure: "0.970",
          label: "表格单元格 F1 中位数",
          body: "剂量、终点与不良事件多半在表格里。在 600 篇新论文、1,443 张表上实测，表头与数据行保持对齐。",
        },
        {
          before: "25 mg ml21",
          figure: "25 μg ml",
          figureSup: "−1",
          label: "乱码 PDF 里的单位读回来",
          body: "还原乱码字体里的符号与上标——mg 与 μg 差一千倍，拿不准的字宁可不认，数字绝不猜。",
        },
        {
          figure: "0.88–0.91",
          label: "研究空白 / 局限 / 未来工作精确率",
          body: "本机模型给每句话标功能，检索后在证据栏一键筛出这三类句子。",
        },
      ],
      note: "PDF 解析全程在本机完成，不上传文件。以上数字来自固定题集与留出集实测，做法见源码。",
    },
  },
  how: {
    title: ["从一个问题，", "到读懂一个领域"],
    intro: "侧边栏只有快搜、Deep Research、论文库三项。下面按一次研究的顺序走一遍。",
    scrollHint: "向下滚动，或点左侧进度条切换步骤",
    ask: {
      windowLabel: "CiteMine — 快搜",
      title: ["提一个问题，", "先拿到证据"],
      body: [
        "在快搜里直接问。只搜本库约 20 秒，联网检索约 1 分钟。证据先列出来，回答随后流式写出，答案里每个上标对应右侧一段原文。",
        "这次混合检索用了 1 分 23 秒，从 36 篇论文里取出 55 段证据。",
      ],
      shotAlt: "CiteMine 快搜：左边是带上标的回答，右边是 55 段证据",
    },
    evidence: {
      windowLabel: "CiteMine — 只列证据",
      title: ["不想要 AI 的结论，", "就只列证据"],
      body: [
        "切到「只列证据」，证据按问题的几个方面分组，每条附一句它为什么相关，判断留给你。证据本身是表格时，相关数据行连表头一起显示。",
        "证据栏还能一键筛出「研究空白」「局限」「未来工作」这几类句子。这张图换了个学科：硫化物固态电解质的界面改性，本库检索，63 段证据。",
      ],
      shotAlt: "CiteMine 只列证据：按问题的三个方面分组的 63 段证据",
    },
    records: {
      windowLabel: "临床试验登记与监管记录",
      title: ["论文之外，", "对照试验登记", "和监管数据"],
      body: [
        "论文说的，和试验登记、说明书、不良事件报告说的，不一定一致。CiteMine 把 ClinicalTrials.gov、欧盟 CTIS、FDA 说明书、FAERS、EMA 等 18 个数据库和论文写进同一份回答里对照。",
      ],
      note: "这两条是下面那份 PROTAC 报告的第 13、14 条引用，访问于 2026-11-21。",
      items: [
        {
          source: "ClinicalTrials.gov",
          number: "NCT05654623",
          name: "Vepdegestrant (ARV-471, PF-07850327)，晚期转移性乳腺癌",
          fields: [
            { label: "分期", value: "3 期" },
            { label: "招募状态", value: "进行中，不再招募" },
            { label: "结果", value: "已张贴" },
          ],
        },
        {
          source: "FDA 说明书（SPL）",
          number: "NDA219835",
          name: "VEPPANU Structured Product Label",
          fields: [
            { label: "SPL 编号", value: "484e21ba-…" },
            { label: "生效日期", value: "2026-06-12" },
            { label: "版本", value: "1" },
          ],
        },
      ],
    },
    research: {
      windowLabel: "CiteMine — Deep Research",
      reportTab: "成稿报告",
      timelineTab: "研究时间线",
      title: ["读懂一个领域：", "Deep Research"],
      body: [
        "写一个课题，语言、侧重点、要不要比较表都直接写在问题里。多个 Agent 分头检索、入库、审核上千条证据后成稿。一次 40 分钟到 2 小时，在后台运行，不用守着。",
        "它替你读文献，综述还是你来写。拿着这张地图，你去精读关键论文、做跨领域推论、形成自己的研究想法。",
        "每个研究员领到什么问题、调了哪些工具、花了多少时间和钱，都在时间线里。",
      ],
      reportAlt: "CiteMine Deep Research 报告：PROTAC 口服成药性，已审核 1242 条证据",
      timelineAlt: "CiteMine Deep Research 时间线：每个研究员的问题、工具调用、耗时与花费",
    },
    followUp: {
      windowLabel: "CiteMine — 追问与 @ 引用",
      title: ["接着问，", "或者带走"],
      body: [
        "在任何回答、报告或证据卡片上接着问。本地证据不够时，它会联网检索、下载新文献、入库补上。",
        "三个输入框都能用 @ 点名库里的论文：快搜一定纳入它的证据，Deep Research 先读它。",
        "报告导出 Word 或 Markdown，参考文献导出 RIS 或 BibTeX，也可以写回 Zotero。",
      ],
      shotAlt: "CiteMine 输入框里用 @ 点名一篇论文，下方列出四条候选",
    },
    controls: {
      title: ["你只需要判断", "你能判断的事"],
      body: "露在外面的选项是检索来源、输出模式、检索范围和文献偏好。回答读多少段、每篇取几段、联网下载几篇，这些不交给你调：你没有依据去调，我们按固定题集上的实测定好了。",
    },
  },
  reports: {
    title: ["两份真实的报告，", "原样输出"],
    intro: "没有人工修改。一份药学，一份材料学，用的是同一套流程。",
    scrollHint: "向下滚动，或点标签切换两份报告",
    zoomShot: "点击放大完整报告界面截图",
    items: [
      {
        field: "药学",
        date: "2026-11-20",
        shortTitle: "PROTAC 口服成药性",
        title: ["PROTAC 口服成药性", "优化策略的", "发展路径与展望"],
        stats: [
          { value: "65", label: "条引用" },
          { value: "1,242", label: "条证据经审核" },
          { value: "48", unit: "分钟", label: "29 个 Agent" },
          { value: "$1.57", label: "API 费用" },
        ],
        composition: "8 个章节。63 篇论文，加 1 条 ClinicalTrials.gov 试验和 1 条 FDA 说明书，取自 177 篇候选论文。",
        point: "两家公司的数据方向相反时，它说清为什么会相反",
        excerptLead: "ETR 为何在两家公司符号相反。",
        excerpt:
          "ETR（EPSA 与 TPSA 之比）读作极性被屏蔽了多少，比值越低表示屏蔽越强。来源公司给出的是分层指南，极性越大，达到吸收所需的 ETR 越低……独立检验的结果方向相反：在约 1,500 个内部与工具降解剂上未见低 ETR 对应高吸收，若说有趋势则 ETR 偏高反而占优，而所有 ETR 偏低的化合物吸收都差 [6]。……双方对分歧的归因一致指向数据集构成，来源公司的样本以高极性分子为主，而多年遵循自身指南的公司几乎不再合成 TPSA 超过 180 Å² 的化合物 [6]。这一解释能说明方向为何反转，也说明任何 ETR 阈值都是特定极性区间内的条件结论，换一个化合物库就可能失效。",
        shot: "deep-research",
        shotAlt: "CiteMine Deep Research 药学报告界面：PROTAC 口服成药性，65 条引用，1,242 条证据经审核",
      },
      {
        field: "材料学",
        date: "2026-11-19",
        shortTitle: "固态锂金属电池",
        title: ["固态锂金属电池", "固体电解质与", "界面稳定化体系的", "发展路径与展望"],
        stats: [
          { value: "95", label: "条引用" },
          { value: "1,437", label: "条证据经审核" },
          { value: "45", unit: "分钟", label: "24 个 Agent" },
          { value: "$1.06", label: "API 费用" },
        ],
        composition:
          "10 个章节。95 条引用全部是论文，取自 180 篇候选。这个课题没有可对照的监管数据库，跨源核对就退回到文献之间。",
        point: "结论不单调时，它不把它写成单调的",
        excerpt:
          "致密化的保护作用同样分区成立。81.8% 至 95.3% 的相对密度区间内，致密化实际缩短短路时间，因为孔隙由贯通网络退化为孤立孔，而贯通区内更小的孔可填充体积更小而失效更快，超过 95.3% 后短路才让位于锂耗尽 [66]。放电等离子烧结把 Li₆PS₅Cl 做到 99%，临界电流提高一个数量级、9 mA cm⁻² 下未见枝晶裂纹 [67]，但同一建模显示致密化同时压窄裂纹、增大孔间距，这两项对阈值是负贡献，仅被更短的裂纹与更小的孔抵消 [67]。两个叙事在约 95% 以上才收敛。",
        limit:
          "它也交代自己的边界。摘要最后一句是「这些定量结论多数来自单一课题组的连续推进，缺少跨实验室复现，应读作存在性证明」，报告末尾另有一节写明哪些库没搜到。",
        shot: "deep-research-materials",
        shotAlt: "CiteMine Deep Research 材料学报告界面：固态锂金属电池，95 条引用，1,437 条证据经审核",
      },
    ],
    cost: "费用是你自己的模型 API 用量，随模型和课题大小变化。软件本身不收费，也不限次数。",
  },
  tools: {
    title: ["接上你已经", "在用的工具"],
    items: [
      {
        name: "Zotero",
        body: "导入现有书库，入库的论文和参考文献可以写回 Zotero，也可以直接上传本地 PDF。引用继续在 Zotero 里管。",
      },
      {
        name: "学校的订阅",
        body: "装上浏览器 Connector，用你浏览器里已登录的会话下载付费全文，Cookie 不离开浏览器。没有订阅时走出版商网页和开放获取 PDF。",
      },
      {
        name: "Claude Code、Cursor 等 AI 助手",
        body: "内置 MCP 服务器，22 个工具。你的助手可以直接检索本地文献库、联网检索学术源、查 FDA 说明书与临床试验。",
      },
    ],
    sourcesTitle: ["它检索的数据源"],
    listSeparator: "、",
    groups: [
      {
        name: "学术文献",
        sources: ["Semantic Scholar", "PubMed", "OpenAlex", "CrossRef", "arXiv", "bioRxiv", "CORE"],
      },
      { name: "临床试验登记", sources: ["ClinicalTrials.gov", "欧盟 CTIS", "EU CTR", "日本 jRCT"] },
      {
        name: "药品监管",
        sources: ["openFDA 说明书（SPL）", "FAERS 药物警戒", "Drugs@FDA", "EMA", "欧盟上市登记", "PMDA", "RxNorm"],
      },
      {
        name: "分子与组学",
        sources: ["UniProt", "Human Protein Atlas", "PubChem", "ChEMBL", "Reactome", "GEO", "Open Targets"],
      },
    ],
  },
  faq: {
    title: ["下载之前，", "你可能想问"],
    compare: {
      question: "和 Elicit、Consensus、ChatGPT Deep Research 有什么不同？",
      feature: "能力",
      columns: ["CiteMine", "Elicit", "Consensus", "Undermind", "ChatGPT Deep Research"],
      rows: [
        { feature: "正文段落级检索（正文、表格、图注，不止摘要）", has: [true, false, true, false, false] },
        { feature: "用你的机构订阅获取付费全文", has: [true, false, false, false, false] },
        { feature: "论文、临床试验、FDA 说明书、FAERS、EMA 交叉核对", has: [true, false, false, false, false] },
        { feature: "文献库与索引存在本地", has: [true, false, false, false, false] },
        { feature: "开源、可自部署（AGPL-3.0）", has: [true, false, false, false, false] },
        { feature: "自选模型（DeepSeek、Claude、GPT、本地 vLLM、Ollama）", has: [true, false, false, false, false] },
        { feature: "Deep Research 不限次数（按 API 用量付费，没有月费）", has: [true, false, false, false, false] },
      ],
      yes: "有",
      no: "没有",
      note: "对比基于各产品公开功能，截至 2026 年 10 月。",
    },
    items: [
      {
        question: "我的数据会离开电脑吗？",
        answer: ["文献库、PDF、向量索引和检索历史都存在本机，PDF 默认在本机解析。会发出去的有："],
        list: [
          "给你配置的模型服务：你的问题与选中的原文段落（回答与综述），论文段落（入库时算向量、检索时重排）。全部换成本地 Ollama 或 vLLM 时不出电脑。",
          "给学术源与数据库：检索词，以及下载论文的请求。",
          "只在你自己打开时：云端 OCR（默认不开）会收到 PDF。",
        ],
        after: "用机构订阅下载时走的是你自己的浏览器，Cookie 不离开浏览器。",
      },
      {
        question: "要花多少钱？",
        answer: [
          "软件本身免费开源。花费只在你配置的模型 API 上：上面两份 Deep Research 报告分别是 $1.57 和 $1.06，一次快搜远低于这个量级。费用随模型选择与课题大小变化。",
        ],
      },
      {
        question: "能替代 Zotero 吗？",
        answer: [
          "不替代。CiteMine 不做 PDF 阅读器和文献管理，它在你的文献上做检索和综述。把 Zotero 书库导进来，把入库的论文和参考文献写回 Zotero，引用继续在 Zotero 里管。",
        ],
      },
      {
        question: "为什么没有论文推荐流、学者画像、引用图谱、AI 单篇阅读？",
        answer: ["有意不做。CiteMine 只管把证据找对、读对，这些功能已经有很好的工具在做。"],
      },
    ],
  },
  start: {
    title: ["三步，", "搜到第一条", "带出处的证据"],
    intro:
      "你需要一台下表里的电脑，和一个模型服务的 API Key。推荐 [SiliconFlow](https://cloud.siliconflow.cn)，一个 Key 配齐大模型、向量和重排。不需要先有文献库，不需要 Zotero，全程不用打开终端。",
    columns: { os: "系统", installer: "安装包", requires: "要求" },
    platforms: [
      { os: "macOS", installer: ".dmg", requires: "Apple Silicon（暂不支持 Intel）" },
      { os: "Windows", installer: ".exe 安装向导", requires: "Windows 10 / 11 x64" },
      { os: "Linux", installer: ".AppImage", requires: "x64" },
    ],
    steps: [
      { title: ["安装"], body: ["下载对应系统的安装包，装好后打开。"] },
      {
        title: ["填 Key"],
        body: [
          "首次启动会自动进入引导页：选服务商、粘贴 Key、保存。之后可以在设置里换成 DeepSeek、OpenAI、Claude、Gemini、OpenRouter 或本地 Ollama、vLLM。",
        ],
      },
      {
        title: ["问第一个问题"],
        body: [
          "在快搜里选「在线」，问一个你熟悉领域的具体问题。证据列出来后，点答案里的一个上标，确认右侧跳到了原文段落，就算跑通了。",
        ],
      },
    ],
    blocked: {
      question: "首次打开被系统拦住了？",
      intro: "安装包还没有做签名与公证，所以首次打开时系统会拦一下：",
      items: [
        "macOS：拖进「应用程序」再双击，Gatekeeper 拦截后，到「系统设置 → 隐私与安全性」点「仍要打开」。",
        "Windows：SmartScreen 弹出「已保护你的电脑」，点「更多信息 → 仍要运行」，再走安装向导。",
        "Linux：在文件属性里勾上「允许作为程序运行」。双击没反应多半是缺 libfuse2，Ubuntu 24.04 装 libfuse2t64 即可。",
      ],
    },
    firstLaunch: "首次启动要初始化本地 PDF 提取模型，慢一点的机器上可能要半分钟。之后每次启动一两秒。",
    other: "要在实验室服务器上跑，或者只想把它接进 Claude Code？",
    otherLink: "看命令行、MCP 与 Docker 的用法",
    otherHref: "https://github.com/corvo007/Citemine#其他运行方式",
  },
  sources: {
    title: ["本页引用"],
    note: "页面上的英文原文是节选，省去了文内引用标号。[3] 以 CC BY 4.0 许可发布，[2] 和 [4] 只作简短引用。",
  },
  footer: { license: "AGPL-3.0 许可", docs: "文档", source: "源码" },
};
