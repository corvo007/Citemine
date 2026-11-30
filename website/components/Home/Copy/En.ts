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
      "Open-source local literature search and Deep Research engine.",
      "Unify your local library, institutional subscriptions, and open academic indices, with every figure linked to its source passage.",
    ],
    docsLink: "Read docs",
    metaLine: "AGPL-3.0 Open Source · Local-first · macOS / Windows / Linux",
    tablistLabel: "Core workspace views",
    tabs: [
      {
        id: "quick",
        label: "Quick Search",
        caption:
          "Click any citation number to verify the exact source passage and table header, or switch to Evidence only to filter tables and research gaps directly.",
        image: "/screenshots/en/quick-search.png",
        alt: "CiteMine Quick Search showing cited answer on the left and source passages on the right",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption:
          "Multiple agents decompose your topic, audit over a thousand full-text passages, and produce a cited multi-chapter review with a complete execution timeline.",
        image: "/screenshots/en/deep-research.png",
        alt: "CiteMine Deep Research review on oral PROTAC bioavailability",
      },
    ],
  },
  whyBetter: {
    eyebrow: "Core capabilities",
    title: "Full-text retrieval built for rigorous research",
    points: [
      {
        heading: "Body-text and table retrieval",
        detail:
          "Search directly across Methods, Results, and complete data tables. Every inline citation opens its exact passage, page number, and table header, or switch to Evidence only to filter limitations and research gaps.",
      },
      {
        heading: "Institutional full-text access",
        detail:
          "Pair the browser connector to retrieve paywalled articles locally through your signed-in institutional session, extending retrieval well beyond open-access abstracts.",
      },
      {
        heading: "Literature and regulatory cross-checks",
        detail:
          "Unify your local library with 24 academic and domain data sources. Biomedical queries automatically cross-check ClinicalTrials.gov, FDA / EMA drug labels, and FAERS records.",
      },
      {
        heading: "Bring your own key, uncapped",
        detail:
          "Open source and model-agnostic: pay only your own API usage with no run caps. Switch freely between SiliconFlow, DeepSeek, Claude, OpenAI, Gemini, or local vLLM / OpenAI-compatible servers.",
      },
    ],
  },
  proof: {
    eyebrow: "Instant verification",
    title: "Inspect every citation against its source",
    deck: "Below is an excerpt from a Quick Search result. Select any inline citation number to verify the exact page and verbatim passage on the right.",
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
    eyebrow: "Deep Research",
    title: "Comprehensive reviews that resolve disagreement",
    deck: "Runs in the background for ~45 minutes, auditing over a thousand full-text passages into a cited multi-chapter review. Conflicting findings are separated by experimental condition and parameter regime (~$1–$1.6 in measured API cost).",
    readFullLabel: "Read full review & citations",
    items: [
      {
        slug: "solid-state-batteries",
        field: "Materials Chemistry",
        heading: "Solid Electrolytes and Interface Stabilization in Solid-State Lithium Batteries",
        metrics: "9 sections · 112 citations · 3 tables · 2 diagrams · ~45 min · $1.06",
        highlight:
          "Traces from bulk Li⁺ transport to electronic blocking at interfaces and lithium filament fracture mechanics, separating trade-offs across electrolyte families.",
        image: "/screenshots/en/deep-research-materials.png",
        alt: "CiteMine Deep Research review screenshot on solid-state lithium metal batteries",
      },
      {
        slug: "oral-protac",
        field: "Pharmacology · Clinical & Regulatory",
        heading: "Oral Bioavailability Optimization Strategies for PROTAC Degraders",
        metrics: "9 sections · 77 citations (incl. 2 clinical trials & FDA label) · 5 tables · ~48 min · $1.57",
        highlight:
          "Cross-checks ClinicalTrials.gov (NCT05654623, NCT05006716) and FDA labeling (NDA219835) alongside CRBN/VHL design trade-offs and clinical exposure data.",
        image: "/screenshots/en/deep-research.png",
        alt: "CiteMine Deep Research review screenshot on oral PROTAC bioavailability",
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
        heading: "Claude Code / Cursor (MCP)",
        detail:
          "22 built-in MCP tools allow external AI assistants to query your local library, open indices, clinical trials, and drug labels directly.",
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
    cliHint: "Run as a standalone daemon or Docker container, or connect all 22 MCP tools to Claude Code and Cursor.",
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
