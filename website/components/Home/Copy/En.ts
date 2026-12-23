import type { HomeCopy } from "./Types";

export const en: HomeCopy = {
  meta: {
    pageTitle: "CiteMine | Search into body text and tables. Trace every sentence to its source.",
    description:
      "Open-source local literature search and Deep Research engine. Unify local libraries, paywalled institutional full text, and 24 academic and domain sources with exact passage and table citations.",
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
      "Doses, experimental conditions, and result tables rarely appear in abstracts.",
      "CiteMine searches your local library, institutional full text, and 24 academic and domain sources — anchoring every figure to its exact passage and table header.",
    ],
    docsLink: "Read docs",
    metaLine: "AGPL-3.0 Open Source · Local-first · macOS / Windows / Linux",
    tablistLabel: "Core workspace views",
    tabs: [
      {
        id: "quick",
        label: "Quick Search",
        caption:
          "A local-library search returning 53 passages from 33 papers in 31 seconds. Click any citation number to inspect its exact passage and JCR quartile, or filter by research gaps and limitations.",
        image: "/screenshots/en/quick-search.png",
        alt: "CiteMine Quick Search answering a question on oral PROTAC bioavailability, with source passages on the right",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption:
          "Audits 1,868 full-text passages into a 7-chapter (21-subsection) PROTAC review with 99 citations, 3 diagrams, 5 tables, and 3 methodology Boxes, cross-checking clinical trials and FDA labeling.",
        image: "/screenshots/en/deep-research.png",
        alt: "CiteMine Deep Research review on oral PROTAC bioavailability bottlenecks and clinical resistance",
      },
      {
        id: "notes",
        label: "Research notes",
        caption:
          "Inspect the coordinator's field survey, 12 round-by-round researcher handoffs, evidence gap audits, and the peer-review revision log — even passages read but left uncited open directly to their source.",
        image: "/screenshots/en/deep-research-notes.png",
        alt: "CiteMine Deep Research notes showing coordinator field survey and researcher handoffs",
      },
    ],
  },
  whyBetter: {
    eyebrow: "Why CiteMine",
    title: "Built for evidence that holds up to peer review",
    points: [
      {
        heading: "Body-text and full-table retrieval",
        detail:
          "Decisive numbers live in Methods, Results, and tables. Paragraph retrieval beats abstract-only search by 47% MAP (Lin 2009); local offline parsing recovers tables at 0.970 cell F1 across 1,443 real paper tables and repairs broken units (25 mg ml21 → 25 μg ml⁻¹).",
      },
      {
        heading: "Institutional full text plus 24 domain sources",
        detail:
          "Pair the browser connector to fetch paywalled PDFs through your signed-in institutional session. Search your local library alongside 24 sources, with automatic cross-checks against ClinicalTrials.gov, EU CTIS, FDA / EMA labels, and FAERS.",
      },
      {
        heading: "Publication-grade reviews and full research notes",
        detail:
          "Deep Research delivers multi-chapter reviews with mechanism and quadrant diagrams, cross-study tables, and methodology Boxes — backed by every agent's stage research notes and peer-review revisions, even for papers read and left uncited.",
      },
      {
        heading: "Uncapped BYOK and 21 standard MCP tools",
        detail:
          "Bring your own API key with no monthly fee or run cap across SiliconFlow, DeepSeek, Claude, OpenAI, Gemini, or local vLLM — and plug all 21 standard MCP tools directly into Claude Code, Cursor, and Codex.",
      },
    ],
  },
  proof: {
    eyebrow: "Instant verification",
    title: "Effect sizes and neutral trials, verified verbatim",
    deck: "Below is the opening synthesis of a real Quick Search answer. CiteMine pulls meta-analysis hazard ratios alongside neutral trial contrasts directly from full text. Select any superscript to verify the exact passage on the right.",
    question: "Cardiovascular outcomes of GLP-1 receptor agonists",
    answer: [
      "In patients with type 2 diabetes at high cardiovascular risk, ",
      {
        claim: "an 8-trial CVOT meta-analysis (60,080 patients) shows a 14% reduction in 3-point MACE (HR 0.86, NNT 65)",
        cite: "sattar",
      },
      "; ",
      {
        claim: "a 2024 synthesis further confirms a 16% drop in kidney failure (HR 0.84) and 21% in worsening kidney function (HR 0.79)",
        cite: "badve",
      },
      ". Benefits are not uniform across agents: ",
      {
        claim: "the EXSCEL trial (NCT01144338) found no significant MACE difference for once-weekly exenatide versus placebo",
        cite: "holman",
      },
      ".",
    ],
    hint: "Select [1], [5], or [41] above to switch the corresponding source passage.",
    moreActions:
      "Follow up on any result, pin a specific library paper with @, or switch to Evidence only to filter tables and research gaps by dimension.",
    passageLabel: "Source passage",
    pageTemplate: "Page {page}",
    citeAriaTemplate: "Inspect citation [{rank}] {name}",
  },
  reports: {
    eyebrow: "Deep Research · Diagrams, Boxes & research notes",
    title: "Not a black-box essay. Inspect the research notes.",
    deck: "Multi-agent runs audit over a thousand full-text passages to deliver multi-chapter reviews with mechanism and quadrant diagrams, cross-study tables, and methodology Boxes. Open either sample to inspect inline citations, stage research notes, and peer-review revisions.",
    readFullLabel: "Read interactive review",
    items: [
      {
        slug: "oral-protac",
        field: "Pharmacology · Clinical & Regulatory",
        heading: "Oral Bioavailability, Ternary Cooperativity, and Resistance in PROTACs",
        metrics: "7 chapters · 99 citations · 5 tables · 3 diagrams · 3 Boxes · 15 notes · $2.13",
        highlight:
          "Only ~15% of 1,806 industrial degraders reach acceptable rat absorption, with solvent-exposed HBD ≤ 2 as the hard ceiling. Separates linker-driven efflux drops (ACBI2 F = 22%) and cooperativity vs. degradation depth, while cross-checking VERITAC-2 and FDA labeling (NDA219835).",
        image: "/screenshots/en/deep-research-table.png",
        alt: "CiteMine Deep Research comparison table of Rule of 5, bRo5, and oral PROTAC property budgets",
      },
      {
        slug: "cuproptosis",
        field: "Cancer Pharmacology · Clinical Trials",
        heading: "Cuproptosis Mechanisms, Tumor Selectivity, and Clinical Translation",
        metrics: "7 chapters · 76 citations · 8 tables · 3 diagrams · 3 Boxes · 16 notes · $0.75",
        highlight:
          "Respiration-dependent vs. glycolytic cells differ by nearly three orders of magnitude in sensitivity, yet pathway essentiality vanishes at 1% O₂. Maps cuproptosis, paraptosis, and ferroptosis across molar-ratio regimes alongside the terminated 651-patient Phase 3 elesclomol trial (NCT00522834).",
        image: "/screenshots/en/deep-research-diagram.png",
        alt: "CiteMine Deep Research quadrant diagram mapping ionophore concentration and copper molar ratio regimes in cuproptosis",
      },
    ],
  },
  closing: {
    integrationsTitle: "Integrates with your research stack",
    integrations: [
      {
        heading: "Zotero sync & write-back",
        detail:
          "Import and incrementally sync your existing library, write newly discovered citations back, or export cleanly to Word (.docx), RIS, and BibTeX.",
      },
      {
        heading: "Institutional browser connector",
        detail:
          "Pair the Edge/Chrome extension in Settings to retrieve paywalled PDFs through your signed-in institutional browser session.",
      },
      {
        heading: "Claude Code / Cursor / Codex (MCP)",
        detail:
          "21 built-in MCP tools give external AI assistants local body-text and table retrieval, institutional full-text ingestion, and clinical or regulatory database queries over the same library.",
      },
    ],
    docsLinkLabel: "Read full documentation",
    faqTitle: "FAQ",
    faqs: [
      {
        q: "Can I use CiteMine without an existing local library?",
        a: "Yes. Choose Online or Hybrid mode in Quick Search to retrieve and index papers live from open sources and your paired institutional access, or combine them directly with your Zotero library and local PDFs.",
      },
      {
        q: "How do I configure models and API keys?",
        a: "Enter a single API key during onboarding (",
        link: { label: "SiliconFlow", href: "https://cloud.siliconflow.com" },
        aAfter:
          " covers LLM, embedding, and reranking with one key), or switch anytime to DeepSeek, Claude, OpenAI, Gemini, or local vLLM.",
      },
      {
        q: "Which research disciplines are supported?",
        a: "CiteMine works across STEM and biomedical disciplines for full-text literature retrieval and synthesis, including materials chemistry, life sciences, clinical medicine, and engineering. For pharmacology and clinical topics, it automatically cross-checks clinical trial registries, FDA / EMA labels, and FAERS records.",
      },
    ],
    installTitle: "Run your first full-text search in minutes",
    desktopHeading: "Desktop App",
    desktopPlatforms:
      "Native installers for macOS Apple Silicon (.dmg), Windows 10/11 x64 (.exe), and Linux x64 (.AppImage).",
    steps: ["Install the app", "Add one API key", "Verify your first citation"],
    cliHeading: "CLI, Docker & MCP",
    cliHint: "Download the standalone CLI binary from Releases or deploy with Docker on a server or NAS; all 21 built-in MCP tools also connect to Claude Code, Cursor, and Codex.",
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
      "Demo excerpts from Sattar 2021 (Lancet Diabetes Endocrinol), Badve 2024 (Lancet Diabetes Endocrinol), and Holman 2017 (N Engl J Med).",
  },
};
