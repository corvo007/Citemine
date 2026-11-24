import type { HomeCopy } from "./Types";

export const en: HomeCopy = {
  meta: {
    title: "CiteMine | It reads the papers for you, and every sentence leads back to the source",
    description:
      "An open-source evidence retrieval engine for pharmacy and biomedical researchers. It reads body text and tables, cross-checks trial registries and FDA and EMA records, and every number in an answer links back to its passage. Your library stays on your own machine.",
  },
  nav: {
    workflow: "Workflow",
    reports: "Reports",
    tools: "Ecosystem",
    faq: "FAQ",
    docs: "Docs",
    download: "Download",
    switchLang: "中文",
    menu: "Open navigation menu",
    closeMenu: "Close navigation menu",
  },
  download: {
    label: "Download the desktop app",
    platforms: "macOS (Apple Silicon), Windows 10 / 11, Linux x64",
  },
  hero: {
    title: ["It reads the papers for you,", "and every sentence leads back to the source"],
    deck: "An evidence retrieval engine for pharmacy and biomedical researchers. It reads the body text and the tables of papers, and cross-checks trial registries and FDA and EMA regulatory records. Every number in an answer is marked with where it came from, and one click returns you to that passage.",
    secondary: "See two real reports first",
    setupLink: "Install & first-launch guide",
    note: "Free and open source under AGPL-3.0. Your library stays on your own machine, and you bring your own model API key.",
  },
  demo: {
    hint: "Click a number in the answer to see the passage it came from",
    question:
      "How high is oral PROTAC bioavailability in general, and what oral exposure data exist for ARV-110 and ARV-471 preclinically and clinically?",
    stats: ["Hybrid search", "55 passages", "36 papers", "1 m 23 s"],
    answer: [
      "Oral bioavailability of PROTACs is low overall and depends heavily on the compound's structure: ",
      { claim: "of 1,806 PROTACs evaluated in rats, only 15% reached F ≥ 25%", cite: "schade" },
      "; ",
      {
        claim:
          "of 55 reported PROTACs, 20 had F ≤ 5% in rodents, yet CRBN-based PROTACs reach an oral bioavailability as high as 89%, and a good share fall in the 20–40% range",
        cite: "apprato",
      },
      "; ",
      {
        claim:
          "AstraZeneca's internal projects show about one third reaching more than 30% oral bioavailability in mice, against about two thirds of conventional small molecules",
        cite: "pike",
      },
      ".",
    ],
    more: "The answer goes on to the preclinical and clinical data for ARV-110 and ARV-471, compound by compound.",
    passage: "Cited passage",
    page: "p. {page}",
    citeLabel: "Evidence {rank}, {name}",
    provenance:
      "The first sentence of a real Quick Search answer from 24 Nov 2026. The question was asked in Chinese, so the answer is translated here. On the right are excerpts of the passages it cites.",
  },
  why: {
    title: ["General-purpose AI reads abstracts.", "The evidence is in the body text and the tables."],
    body: "Doses, adverse-event rates, subgroup results and secondary endpoints almost never reach the abstract. An answer built from abstracts leaves you to re-check every claim. Below are two places in the same paper: its abstract, and the body paragraph the answer above cites.",
    paper:
      "Apprato et al., “Exploring the chemical space of orally bioavailable PROTACs”, Drug Discovery Today, 2024.[^3]",
    abstractLabel: "Abstract",
    abstractNote: "94 words, and not one bioavailability figure.",
    passageLabel: "Body text",
    passageNote:
      "“20 of 55 had F ≤ 5%”, “as high as 89%” and “the 20–40% range” in the answer all come from this paragraph.",
    stat: "On the TREC 2007 genomics track, retrieving paragraph-sized passages instead of abstracts raised mean average precision by 47% (bm25, p < 0.01).[^1]",
    parsing: {
      eyebrow: "Reading body text and tables right — locally on your machine",
      rows: [
        {
          figure: "0.970",
          label: "Median cell F1 on tables",
          body: "Doses, endpoints and adverse-event rates live in tables. Measured across 1,443 tables in 600 fresh papers.",
        },
        {
          before: "25 mg ml21",
          figure: "25 μg ml",
          figureSup: "−1",
          label: "Units restored from mojibake PDFs",
          body: "Recovers broken symbols and superscripts — mg and μg are a thousandfold apart. Unsure characters are declined; digits are never guessed.",
        },
        {
          figure: "0.88–0.91",
          label: "Gap, limitation & future-work precision",
          body: "A local model labels every sentence by function so the evidence pane filters for these three in one click.",
        },
      ],
      note: "PDF parsing runs entirely on your own machine. Figures come from fixed question sets and held-out sets; the implementation is in the source.",
    },
  },
  how: {
    title: ["From one question to understanding a field"],
    intro:
      "The sidebar has three entries: Quick Search, Deep Research and Library. Here is one research session, in order.",
    scrollHint: "Scroll to step through, or click a step bar on the left",
    ask: {
      windowLabel: "CiteMine — Quick Search",
      title: ["Ask a question and get the evidence first"],
      body: [
        "Ask directly in Quick Search. Your library alone takes about 20 seconds, online retrieval about a minute. The evidence is listed first, then the answer streams in, and every superscript in it points at a passage on the right.",
        "This hybrid search took 1 m 23 s and pulled 55 passages from 36 papers.",
      ],
      shotAlt: "CiteMine Quick Search: an answer with superscripts on the left, 55 passages of evidence on the right",
    },
    evidence: {
      windowLabel: "CiteMine — Evidence Only",
      title: ["When you don't want the AI's conclusion, list the evidence only"],
      body: [
        "Switch to evidence only. Passages are grouped by the facets of your question, each with one line on why it is relevant, and the judgement is left to you. When the evidence is a table, the relevant rows are shown together with the table's header.",
        "The evidence pane also filters for research gap, limitation and future work sentences. This screenshot is from another field: interface modification of sulfide solid electrolytes, searched against the local library, 63 passages.",
      ],
      shotAlt: "CiteMine evidence-only search: 63 passages grouped by three facets of the question",
    },
    records: {
      windowLabel: "Trial registry & regulatory records",
      title: ["Beyond papers, check the registries and the regulators"],
      body: [
        "What a paper reports and what the registry, the label and the adverse-event reports say do not always agree. CiteMine puts ClinicalTrials.gov, EU CTIS, FDA labels, FAERS, EMA and 18 databases in all alongside the papers in one answer.",
      ],
      note: "These two are citations 13 and 14 of the PROTAC report below, accessed 21 Nov 2026.",
      items: [
        {
          source: "ClinicalTrials.gov",
          number: "NCT05654623",
          name: "Vepdegestrant (ARV-471, PF-07850327), advanced metastatic breast cancer",
          fields: [
            { label: "Phase", value: "3" },
            { label: "Status", value: "Active, not recruiting" },
            { label: "Results", value: "Posted" },
          ],
        },
        {
          source: "FDA label (SPL)",
          number: "NDA219835",
          name: "VEPPANU Structured Product Label",
          fields: [
            { label: "SPL set", value: "484e21ba-…" },
            { label: "Effective", value: "12 Jun 2026" },
            { label: "Version", value: "1" },
          ],
        },
      ],
    },
    research: {
      windowLabel: "CiteMine — Deep Research",
      reportTab: "Report",
      timelineTab: "Timeline",
      title: ["Understand a field: Deep Research"],
      body: [
        "Give it a topic, and write the language, the emphasis and whether you want comparison tables straight into the question. Several agents search, ingest and review thousands of passages before writing. A run takes 40 minutes to 2 hours and works in the background.",
        "It reads the literature for you, and the review is still yours to write. With that map in hand you read the key papers closely, reason across fields and form your own research ideas.",
        "Which question each researcher was given, which tools it called and how much time and money it spent are all in the timeline.",
      ],
      reportAlt: "CiteMine Deep Research report on the oral druggability of PROTACs, 1,242 passages reviewed",
      timelineAlt: "CiteMine Deep Research timeline: each researcher's question, tool calls, time and cost",
    },
    followUp: {
      windowLabel: "CiteMine — Follow-up & @ Cite",
      title: ["Keep asking, or take it with you"],
      body: [
        "Ask on top of any answer, report or evidence card. When local evidence runs short it searches online, downloads new papers and ingests them.",
        "All three input boxes take @ for a paper in your library: Quick Search always includes its passages, and Deep Research reads it first.",
        "Export a report to Word or Markdown and its references to RIS or BibTeX, or write them back to Zotero.",
      ],
      shotAlt: "Naming a paper with @ in the CiteMine search box, with four candidates listed below",
    },
    controls: {
      title: ["You only decide what you are in a position to decide"],
      body: "What is exposed: the search source, the output mode, the scope and the literature preference. How many passages the answer reads, how many it takes per paper and how many papers it downloads are not yours to tune, because you have nothing to tune them against. They are set from measurements on fixed question sets.",
    },
  },
  reports: {
    title: ["Two real reports, exactly as produced"],
    intro:
      "No human editing. One in pharmacy, one in materials science, from the same pipeline. Both topics were asked in Chinese, so the excerpts are translated.",
    scrollHint: "Scroll or pick a tab to switch between the two reports",
    zoomShot: "Click to zoom full report UI",
    items: [
      {
        field: "Pharmacy",
        date: "20 Nov 2026",
        shortTitle: "Oral PROTAC druggability",
        title: ["Development path and outlook for strategies to optimize the oral druggability of PROTACs"],
        stats: [
          { value: "65", label: "citations" },
          { value: "1,242", label: "passages reviewed" },
          { value: "48", unit: "min", label: "29 agents" },
          { value: "$1.57", label: "API spend" },
        ],
        composition:
          "8 sections. 63 papers, plus one ClinicalTrials.gov trial and one FDA label, drawn from 177 candidate papers.",
        point: "When two companies' data point in opposite directions, it explains why",
        excerptLead: "Why ETR carries opposite signs at two companies.",
        excerpt:
          "ETR (the ratio of EPSA to TPSA) reads as how much polarity is shielded; the lower the ratio, the stronger the shielding. The originating company published a tiered guideline: the more polar the compound, the lower the ETR needed for absorption… An independent test points the other way: across roughly 1,500 internal and tool degraders, low ETR did not correspond to high absorption, and if anything a higher ETR did better, while every compound with a low ETR absorbed poorly [6]. … Both sides attribute the disagreement to dataset composition: the originating company's sample is dominated by highly polar molecules, while a company that has followed its own guideline for years rarely synthesizes anything above a TPSA of 180 Å² any more [6]. That explains the reversal, and it also means any ETR threshold is a conditional result inside a particular polarity range, and may not survive a change of compound library.",
        shot: "deep-research",
        shotAlt: "CiteMine Deep Research pharmacy report UI: oral druggability of PROTACs, 65 citations, 1,242 passages reviewed",
      },
      {
        field: "Materials science",
        date: "19 Nov 2026",
        shortTitle: "Solid-state Li-metal batteries",
        title: [
          "Development path and outlook for solid electrolytes and interface stabilization in solid-state lithium-metal batteries",
        ],
        stats: [
          { value: "95", label: "citations" },
          { value: "1,437", label: "passages reviewed" },
          { value: "45", unit: "min", label: "24 agents" },
          { value: "$1.06", label: "API spend" },
        ],
        composition:
          "10 sections. All 95 citations are papers, drawn from 180 candidates. This topic has no regulatory database to cross-check against, so cross-source checking falls back to the literature itself.",
        point: "It does not flatten a non-monotonic result",
        excerpt:
          "The protective effect of densification likewise holds only within zones. Between 81.8% and 95.3% relative density, densification actually shortens the time to short circuit, because the porosity degrades from a connected network into isolated pores, and within the connected regime smaller pores take less volume to fill and so fail sooner; only above 95.3% does short circuiting give way to lithium depletion [66]. Spark plasma sintering took Li₆PS₅Cl to 99%, raising the critical current by an order of magnitude with no dendrite cracking at 9 mA cm⁻² [67], yet the same model shows densification simultaneously narrows the cracks and widens the pore spacing, both of which push the threshold down, offset only by the shorter cracks and smaller pores [67]. The two narratives converge only above about 95%.",
        limit:
          "It also states its own limits. The last sentence of its abstract reads “Most of these quantitative conclusions come from a single group's successive work and lack cross-laboratory replication; they should be read as existence proofs”, and a section at the end of the report lists the databases it failed to reach.",
        shot: "deep-research-materials",
        shotAlt: "CiteMine Deep Research materials science report UI: solid-state lithium-metal batteries, 95 citations, 1,437 passages reviewed",
      },
    ],
    cost: "The cost is your own model API usage and varies with the models you pick and the size of the topic. The software is free, with no limit on runs.",
  },
  tools: {
    title: ["Works with what you already use"],
    items: [
      {
        name: "Zotero",
        body: "Import your existing library, write ingested papers and references back to Zotero, or upload local PDFs. Citations stay managed in Zotero.",
      },
      {
        name: "Your institutional access",
        body: "Install the browser connector and paywalled full text is downloaded with the session already signed in to your browser. Cookies never leave it. Without a subscription, full text comes from publisher pages and open-access PDFs.",
      },
      {
        name: "Claude Code, Cursor and other AI assistants",
        body: "A built-in MCP server with 22 tools. Your assistant can search your local library, search academic sources online, and look up FDA labels and clinical trials.",
      },
    ],
    sourcesTitle: ["The sources it searches"],
    listSeparator: ", ",
    groups: [
      {
        name: "Academic literature",
        sources: ["Semantic Scholar", "PubMed", "OpenAlex", "CrossRef", "arXiv", "bioRxiv", "CORE"],
      },
      { name: "Trial registries", sources: ["ClinicalTrials.gov", "EU CTIS", "EU CTR", "Japan jRCT"] },
      {
        name: "Drug regulation",
        sources: [
          "openFDA labels (SPL)",
          "FAERS pharmacovigilance",
          "Drugs@FDA",
          "EMA",
          "EU medicines register",
          "PMDA",
          "RxNorm",
        ],
      },
      {
        name: "Molecules and omics",
        sources: ["UniProt", "Human Protein Atlas", "PubChem", "ChEMBL", "Reactome", "GEO", "Open Targets"],
      },
    ],
  },
  faq: {
    title: ["Before you download"],
    compare: {
      question: "How is this different from Elicit, Consensus or ChatGPT Deep Research?",
      feature: "Capability",
      columns: ["CiteMine", "Elicit", "Consensus", "Undermind", "ChatGPT Deep Research"],
      rows: [
        {
          feature: "Passage-level full-text retrieval (body, tables and captions, beyond abstracts)",
          has: [true, false, true, false, false],
        },
        {
          feature: "Uses your institutional subscription for paywalled full text",
          has: [true, false, false, false, false],
        },
        {
          feature: "Cross-checks papers against clinical trials, FDA labels, FAERS and EMA",
          has: [true, false, false, false, false],
        },
        { feature: "Library and indexes stay on your machine", has: [true, false, false, false, false] },
        { feature: "Open source and self-hostable (AGPL-3.0)", has: [true, false, false, false, false] },
        {
          feature: "Bring your own models (DeepSeek, Claude, GPT, local vLLM, Ollama)",
          has: [true, false, false, false, false],
        },
        {
          feature: "Unlimited Deep Research runs (you pay API usage, with no monthly fee)",
          has: [true, false, false, false, false],
        },
      ],
      yes: "Yes",
      no: "No",
      note: "Comparison based on each product's publicly documented features as of October 2026.",
    },
    items: [
      {
        question: "Does my data leave my machine?",
        answer: [
          "Your library, PDFs, vector indexes and search history stay local, and PDFs are parsed locally by default. What does go out:",
        ],
        list: [
          "To the model service you configured: your question and the passages selected for it (answers and reviews), and paper passages (embedded at ingest, reranked at search time). Nothing leaves the machine if you point all of it at a local Ollama or vLLM.",
          "To academic sources and databases: search terms, and the requests that download papers.",
          "Only if you turn it on yourself: cloud OCR (off by default) receives the PDF.",
        ],
        after:
          "Downloads that use your institutional subscription go through your own browser, and cookies never leave it.",
      },
      {
        question: "What does it cost?",
        answer: [
          "The software is free and open source. The spend is on the model API you configure: the two Deep Research reports above cost $1.57 and $1.06, and a single Quick Search is far below that. It varies with your choice of models and the size of the topic.",
        ],
      },
      {
        question: "Does it replace Zotero?",
        answer: [
          "No. CiteMine is not a PDF reader or a reference manager; it does retrieval and synthesis over your literature. Import your Zotero library, write ingested papers and references back to it, and keep managing citations in Zotero.",
        ],
      },
      {
        question: "Why no paper feed, author profiles, citation graphs or AI single-paper reading?",
        answer: [
          "Those are left out deliberately. CiteMine's job is to find the right evidence and read it correctly, and other tools already do those things well.",
        ],
      },
    ],
  },
  start: {
    title: ["Three steps to your first sourced piece of evidence"],
    intro:
      "You need a machine from the table below and an API key for a model service. We suggest [SiliconFlow](https://cloud.siliconflow.cn), where one key covers the LLM, embeddings and reranking. You do not need an existing library, you do not need Zotero, and you never open a terminal.",
    columns: { os: "System", installer: "Installer", requires: "Requires" },
    platforms: [
      { os: "macOS", installer: ".dmg", requires: "Apple Silicon (Intel not supported yet)" },
      { os: "Windows", installer: ".exe installer", requires: "Windows 10 / 11 x64" },
      { os: "Linux", installer: ".AppImage", requires: "x64" },
    ],
    steps: [
      { title: ["Install"], body: ["Download the installer for your system, install it and open it."] },
      {
        title: ["Enter a key"],
        body: [
          "The first launch opens the onboarding page: pick a provider, paste the key, save. You can switch later in settings to DeepSeek, OpenAI, Claude, Gemini, OpenRouter or a local Ollama or vLLM.",
        ],
      },
      {
        title: ["Ask your first question"],
        body: [
          "In Quick Search pick “online” and ask a specific question in a field you know. Once the evidence is listed, click a superscript in the answer and confirm that the right-hand pane jumps to that passage. That means it works.",
        ],
      },
    ],
    blocked: {
      question: "Blocked by the system on first launch?",
      intro: "The builds are not signed or notarized yet, so the first launch is blocked once:",
      items: [
        "macOS: drag it into Applications and double-click. After Gatekeeper blocks it, go to System Settings → Privacy & Security and click “Open Anyway”.",
        "Windows: SmartScreen shows “Windows protected your PC”. Click “More info → Run anyway”, then follow the installer.",
        "Linux: tick “Allow executing file as program” in the file's properties. If double-clicking does nothing, libfuse2 is usually missing; on Ubuntu 24.04 install libfuse2t64.",
      ],
    },
    firstLaunch:
      "The first launch initializes the local PDF extraction models, which can take half a minute on a slower machine. After that it starts in a second or two.",
    other: "Running it on a lab server, or only wiring it into Claude Code?",
    otherLink: "See the command line, MCP and Docker options",
    otherHref: "https://github.com/corvo007/Citemine/blob/main/README.en.md#other-ways-to-run-it",
  },
  sources: {
    title: ["Cited on this page"],
    note: "The passages quoted on this page are excerpts with in-text reference callouts dropped. [3] is published under CC BY 4.0; [2] and [4] are quoted briefly.",
  },
  footer: { license: "AGPL-3.0 licensed", docs: "Docs", source: "Source" },
};
