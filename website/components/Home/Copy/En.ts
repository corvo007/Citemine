import type { HomeCopy } from "./Types";

export const en: HomeCopy = {
  meta: {
    pageTitle: "CiteMine | Search into body text and tables. Trace every sentence to its source.",
    description:
      "Free, open-source local literature search and Deep Research. Bring your own API key, skip monthly subscriptions, and search your local library, campus access, and open papers together.",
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
      "Free, open-source local literature search and Deep Research. Bring your own API key and skip monthly subscriptions.",
      "Search your local library, campus access, and open papers together without getting stuck on abstract pages.",
    ],
    docsLink: "Read docs",
    metaLine: "AGPL-3.0 Open Source · Local-first · macOS / Windows / Linux",
    tablistLabel: "Core workspace views",
    tabs: [
      {
        id: "quick",
        label: "Quick Search",
        caption:
          "Every figure links directly to its source passage and full table header (~20s local, ~1 min hybrid), or skip synthesis to filter passages and research gaps directly.",
        image: "/screenshots/en/quick-search.png",
        alt: "CiteMine Quick Search showing cited answer on the left and source passages on the right",
      },
      {
        id: "dr",
        label: "Deep Research",
        caption: "Splits questions in the background, audits over a thousand full-text passages, and writes a multi-chapter review. Pay only your own API cost with no monthly cap.",
        image: "/screenshots/en/deep-research.png",
        alt: "CiteMine Deep Research review on oral PROTAC bioavailability",
      },
    ],
  },
  whyBetter: {
    eyebrow: "Beyond Paid Subscriptions",
    title: "Skip monthly subscriptions, and get deeper research",
    points: [
      {
        heading: "No subscription, pay only your own API",
        detail:
          "Commercial research tools charge $16–$75/mo with strict caps, and stacking several adds up fast. CiteMine is free and open source: bring your own API key for uncapped runs at ~$1–$1.6 per 10-chapter review.",
      },
      {
        heading: "Fetch paywalled PDFs through your campus access",
        detail:
          "Most cloud tools only reach open access or select publisher deals, stopping at abstract pages behind paywalls. Pair the browser connector to fetch full text locally through your signed-in university session.",
      },
      {
        heading: "Beyond abstracts, verify claims in seconds",
        detail:
          "Real citations paired with misattributed claims waste more time verifying than reading yourself. CiteMine searches body text and tables directly so every number opens its exact passage, or skip summaries to filter gaps.",
      },
      {
        heading: "Local library and web search together, plus regulatory checks",
        detail:
          "No choosing between searching uploaded files or searching the web: your local library and online indices run together while PDFs stay on disk. Biomedical queries automatically cross-check clinical trials, FDA labels, and FAERS.",
      },
    ],
  },
  proof: {
    eyebrow: "Quick Search",
    title: "Click any citation number to inspect the exact passage",
    deck: "Harder to spot than fake citations are real papers with misattributed figures. Below is a real Quick Search excerpt: click any number to verify the exact page and passage in seconds.",
    question: "How high is oral PROTAC bioavailability in general?",
    answer: [
      "Oral PROTAC bioavailability is generally low and strongly structure-dependent: ",
      { claim: "only 15% of 1,806 rat-tested PROTACs reached F ≥ 25%", cite: "schade" },
      "; ",
      {
        claim: "among 55 reported compounds, 20 had rodent F ≤ 5%, while CRBN PROTACs reached up to 89% with many in the 20–40% bin",
        cite: "apprato",
      },
      "; ",
      {
        claim: "about one third of AstraZeneca projects achieved mouse F > 30%, versus two thirds for conventional small molecules",
        cite: "pike",
      },
      ".",
    ],
    hint: "Select [5], [16], or [11] above to switch the matching source passage.",
    moreActions: "Follow up on any answer, pin a specific paper in your library with @, or skip AI summaries to filter research gaps and tables directly.",
    passageLabel: "Source passage",
    pageTemplate: "Page {page}",
    citeAriaTemplate: "Inspect citation [{rank}] {name}",
  },
  reports: {
    eyebrow: "Deep Research",
    title: "Full reviews for ~$1–$1.6, with no monthly cap",
    deck: "Maps a field in ~45 minutes, auditing over a thousand full-text passages into a cited multi-chapter review. When papers disagree, it separates their experimental conditions instead of smoothing them over, with every step and dollar traced in the timeline.",
    readFullLabel: "Read full review & citations",
    items: [
      {
        slug: "solid-state-batteries",
        field: "Materials Chemistry",
        heading: "Solid Electrolytes and Interface Stabilization in Solid-State Lithium Batteries",
        metrics: "9 sections · 112 citations · 3 tables · 2 diagrams · ~45 min · $1.06",
        highlight: "Moves from bulk Li⁺ transport to electronic blocking at interfaces and lithium filament fracture mechanics, separating trade-offs across electrolyte families.",
        image: "/screenshots/en/deep-research-materials.png",
        alt: "CiteMine Deep Research review screenshot on solid-state lithium metal batteries",
      },
      {
        slug: "oral-protac",
        field: "Pharmacology · Clinical & Regulatory",
        heading: "Oral Bioavailability Optimization Strategies for PROTAC Degraders",
        metrics: "9 sections · 77 citations (incl. 2 clinical trials & FDA label) · 5 tables · ~48 min · $1.57",
        highlight: "Cross-checks ClinicalTrials.gov (NCT05654623, NCT05006716) and FDA labeling (NDA219835) alongside CRBN/VHL design trade-offs and clinical exposure data.",
        image: "/screenshots/en/deep-research.png",
        alt: "CiteMine Deep Research review screenshot on oral PROTAC bioavailability",
      },
    ],
  },
  closing: {
    integrationsTitle: "Fits right into your existing research tools",
    integrations: [
      {
        heading: "Two-way Zotero sync",
        detail: "Import or incrementally sync your library in one click, write newly discovered citations back, or export to Word, Markdown, RIS, and BibTeX.",
      },
      {
        heading: "Campus browser connector",
        detail: "Pair the Edge/Chrome extension in Settings to fetch paywalled PDFs through your signed-in university session without credentials leaving your browser.",
      },
      {
        heading: "Claude Code / Cursor (MCP)",
        detail: "22 built-in MCP tools let your external AI assistants query your local library, open indices, clinical trials, and drug labels directly.",
      },
    ],
    docsLinkLabel: "Read full documentation",
    faqTitle: "FAQ",
    faqs: [
      {
        q: "Can I use CiteMine without a local library yet?",
        a: "Yes. Choose Online or Hybrid mode in Quick Search to retrieve and index papers live from open sources and your campus access, or combine them directly with your Zotero library and local PDFs.",
      },
      {
        q: "What is the easiest way to set up an API key?",
        a: "Paste a single API key during onboarding (",
        link: { label: "SiliconFlow", href: "https://cloud.siliconflow.com" },
        aAfter: " covers LLM, embedding, and reranking with one key), or switch anytime to DeepSeek, Claude, OpenAI, Gemini, or local Ollama / vLLM.",
      },
      {
        q: "Are my PDFs or questions uploaded or used for training?",
        a: "Your PDFs, indices and database stay in your local directory and are not used for training. Relevant passages are sent directly to your configured model API when you run a query. Official builds upload usage data by default, including your questions, answers and paper titles (never your keys), to debug problems; you can turn it off.",
      },
    ],
    installTitle: "Get started",
    desktopHeading: "Desktop App (Recommended)",
    desktopPlatforms: "Native installers for macOS Apple Silicon (.dmg), Windows 10/11 x64 (.exe), and Linux x64 (.AppImage).",
    steps: ["Install the app", "Paste an API key", "Ask your first question"],
    cliHeading: "CLI, Docker & MCP",
    cliHint: "Run the standalone local daemon from terminal or connect all 22 MCP tools to Claude Code and Cursor.",
    cliCommand: "./citemine serve --daemon",
    copyLabel: "Copy command",
    copiedLabel: "Copied",
    docsInstallLabel: "Installation and onboarding guide",
  },
  footer: {
    license: "AGPL-3.0 Open Source",
    docs: "Documentation",
    source: "GitHub",
    attribution:
      "Passages excerpted from Schade 2024 (J Med Chem), Apprato 2024 (Drug Discov Today, CC BY 4.0), and Pike 2020 (Drug Discov Today).",
  },
};
