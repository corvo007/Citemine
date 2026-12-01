import type { HomeCopy } from "./Types";

export const en: HomeCopy = {
  meta: {
    pageTitle: "CiteMine | Search into body text and tables. Trace every sentence to its source.",
    description:
      "Open-source local literature search and Deep Research engine. Unify local libraries, institutional subscriptions, and open academic indices with passage-level citations.",
  },
  nav: {
    docs: "Docs",
    download: "Download",
    switchLang: "中文",
  },
  download: {
    label: "Download Desktop",
  },
  hero: {
    title: ["Search into body text and tables.", "Trace every sentence to its source."],
    deck: [
      "Abstracts rarely carry doses, conditions, or result tables.",
      "CiteMine searches your local library, institutional subscriptions, and 24 academic and domain sources, linking every figure to its exact passage and table header.",
    ],
    docsLink: "Read docs",
    metaLine: "AGPL-3.0 Open Source · Local-first · macOS / Windows / Linux",
    tablistLabel: "Core workspace views",
    tabs: [
      {
        id: "quick",
        label: "Quick Search",
        caption:
          "Hybrid search in 1m 23s, retrieving 55 passages from 36 papers. Click any citation number to inspect its exact page and table header, or switch to Evidence only to filter research gaps directly.",
        image: "/screenshots/en/quick-search.png",
        alt: "CiteMine Quick Search showing cited answer on the left and source passages on the right",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption:
          "Audits 1,242 full-text passages in 48 minutes into a 9-section review with diagrams, evidence tables, and methodology Boxes, cross-checking clinical trials and FDA labels ($1.57 measured API spend).",
        image: "/screenshots/en/deep-research.png",
        alt: "CiteMine Deep Research review on oral PROTAC bioavailability",
      },
      {
        id: "notes",
        label: "Research notes",
        caption:
          "Inspect the coordinator's field survey, each researcher's sub-question handoff, round-by-round evidence gap audits, and the reviewer's verdict — even passages reviewed but left uncited open directly to their source.",
        image: "/screenshots/en/deep-research-notes.png",
        alt: "CiteMine Deep Research notes showing coordinator field survey, researcher handoffs, and clickable source badges",
      },
    ],
  },
  whyBetter: {
    eyebrow: "Why CiteMine",
    title: "Evidence buried in tables, with an auditable trail",
    points: [
      {
        heading: "Body-text and table-level retrieval",
        detail:
          "Paragraph retrieval beats abstract-only search by 47% MAP (Lin 2009). A local offline parser recovers multi-column tables at 0.970 cell F1 across 1,443 real paper tables and repairs broken glyphs such as 25 mg ml21 to 25 μg ml⁻¹.",
      },
      {
        heading: "Institutional full text and 24 cross-domain sources",
        detail:
          "Pair the browser connector to fetch paywalled PDFs through your signed-in institutional session, and unify local libraries with 24 sources including ClinicalTrials.gov, EU CTIS, FDA / EMA labels, and FAERS.",
      },
      {
        heading: "Publication-grade layout and research notes",
        detail:
          "Produces structured reviews complete with mechanism and quadrant diagrams, cross-study comparison tables, and collapsible methodology Boxes — backed by every agent's stage research notes and peer-review revision log.",
      },
      {
        heading: "Uncapped BYOK and 22 standard MCP tools",
        detail:
          "Bring your own key with no run caps across SiliconFlow, DeepSeek, Claude, OpenAI, Gemini, or local vLLM, and connect all 22 standard MCP tools directly into Claude Code, Cursor, and Codex.",
      },
    ],
  },
  proof: {
    eyebrow: "Instant verification",
    title: "Zero figures in the abstract. 55 compounds in the body.",
    deck: "Below is the opening sentence of a real Quick Search answer. Apprato 2024's 94-word abstract contains zero bioavailability figures; CiteMine retrieves all 55 compounds directly from the body text. Select any superscript to inspect the verbatim passage.",
    question: "How high is oral PROTAC bioavailability in general?",
    answer: [
      "Oral PROTAC bioavailability is generally low and strongly structure-dependent: ",
      { claim: "only 15% of 1,806 rat-tested PROTACs reached F ≥ 25%", cite: "schade" },
      "; ",
      {
        claim:
          "among 55 reported compounds, 20 had rodent F ≤ 5%, while CRBN PROTACs reached up to 89% with many in the 20–40% bin",
        cite: "apprato",
      },
      "; ",
      {
        claim:
          "about one third of AstraZeneca projects achieved mouse F > 30%, versus two thirds for conventional small molecules",
        cite: "pike",
      },
      ".",
    ],
    hint: "Select [5], [16], or [11] above to switch the corresponding source passage.",
    moreActions:
      "Follow up on any result, pin a specific library paper with @, or switch to Evidence only to filter tables and research gaps by dimension.",
    passageLabel: "Source passage",
    pageTemplate: "Page {page}",
    citeAriaTemplate: "Inspect citation [{rank}] {name}",
  },
  reports: {
    eyebrow: "Deep Research · Diagrams, Boxes & research notes",
    title: "Not a black-box essay. Inspect the research notes.",
    deck: "Each ~45-minute run delivers a multi-chapter review complete with mechanism and quadrant diagrams, cross-study comparison tables, and methodology Boxes (~$1–$1.6 in measured API cost) — alongside full stage research notes and peer-review revision logs.",
    readFullLabel: "Read review, diagrams, notes & peer review",
    items: [
      {
        slug: "solid-state-batteries",
        field: "Materials Chemistry",
        heading: "Solid Electrolytes and Interface Stabilization in Solid-State Lithium Batteries",
        metrics: "9 sections · 112 citations · 2 diagrams · 3 tables · 2 Boxes · 10 notes · $1.06",
        highlight:
          "Includes a mechanics flowchart, failure-regime quadrant diagram, cross-family conductivity tables, and 2 methodology Boxes; reconciles opposing densification findings across pore regimes (Li₆PS₅Cl 83% → 99% lifts CCD from 1 to 10 mA cm⁻²).",
        image: "/screenshots/en/deep-research-diagram.png",
        alt: "CiteMine Deep Research quadrant diagram of stack pressure versus current density failure regimes",
      },
      {
        slug: "oral-protac",
        field: "Pharmacology · Clinical & Regulatory",
        heading: "Oral Bioavailability Optimization Strategies for PROTAC Degraders",
        metrics: "9 sections · 77 citations · 2 diagrams · 5 tables · 2 Boxes · 19 notes · $1.57",
        highlight:
          "Includes 5 cross-study comparison tables, quadrant and timeline diagrams, and 2 methodology Boxes; traces opposing pharma verdicts on ETR to TPSA > 180 Å² composition while cross-checking Phase 3 trials (NCT05654623) and FDA labeling (NDA219835).",
        image: "/screenshots/en/deep-research-table.png",
        alt: "CiteMine Deep Research six-column comparison table of Ro5, bRo5, and clinical PROTAC oral property envelopes",
      },
    ],
  },
  closing: {
    integrationsTitle: "Integrates with your research stack",
    integrations: [
      {
        heading: "Zotero sync & write-back",
        detail:
          "Import and incrementally sync your existing library, write newly discovered citations back, or copy and export to Word (.docx), RIS, and BibTeX.",
      },
      {
        heading: "Institutional browser connector",
        detail:
          "Pair the Edge/Chrome extension in Settings to retrieve paywalled PDFs through your signed-in institutional browser session.",
      },
      {
        heading: "Claude Code / Cursor / Codex (MCP)",
        detail:
          "22 built-in MCP tools equip external AI assistants with local body-text and table retrieval, institutional full-text ingestion, and clinical or regulatory database queries over the same local library.",
      },
    ],
    docsLinkLabel: "Read full documentation",
    faqTitle: "FAQ",
    faqs: [
      {
        q: "Can I use CiteMine without an existing local library?",
        a: "Yes. Choose Online or Hybrid mode in Quick Search to retrieve and index papers live from open sources and your institutional access, or combine them directly with your Zotero library and local PDFs.",
      },
      {
        q: "How do I configure models and API keys?",
        a: "Enter a single API key during onboarding (",
        link: { label: "SiliconFlow", href: "https://cloud.siliconflow.com" },
        aAfter:
          " covers LLM, embedding, and reranking with one key), or switch anytime to DeepSeek, Claude, OpenAI, Gemini, or local vLLM / OpenAI-compatible servers.",
      },
      {
        q: "Which research disciplines are supported?",
        a: "CiteMine works across STEM and biomedical disciplines for full-text literature retrieval and synthesis, including materials chemistry, life sciences, clinical medicine, and engineering. For pharmacology and clinical topics, it automatically cross-checks clinical trial registries, FDA / EMA labels, and FAERS records.",
      },
    ],
    installTitle: "Get started",
    desktopHeading: "Desktop App",
    desktopPlatforms:
      "Native installers for macOS Apple Silicon (.dmg), Windows 10/11 x64 (.exe), and Linux x64 (.AppImage).",
    steps: ["Install the app", "Configure an API key", "Run your first search"],
    cliHeading: "CLI, Docker & MCP",
    cliHint: "Run as a standalone daemon or Docker container, or connect all 22 MCP tools to Claude Code, Cursor, and Codex.",
    cliCommand: "./citemine serve --daemon",
    copyLabel: "Copy command",
    copiedLabel: "Copied",
    docsInstallLabel: "Installation & setup guide",
  },
  footer: {
    license: "AGPL-3.0 Open Source",
    docs: "Documentation",
    source: "GitHub",
    attribution:
      "Passages excerpted from Schade 2024 (J Med Chem), Apprato 2024 (Drug Discov Today, CC BY 4.0), and Pike 2020 (Drug Discov Today).",
  },
};
