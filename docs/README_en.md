<div align="center">
  <img src="./assets/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>Mine the evidence. Answer with proof.</strong></p>
  <p>Ask one question. CiteMine reads the full texts, checks the trial registries and the FDA labels —<br>and hands back a report where <strong>every sentence links to its source</strong>.</p>

  <p>
    📚 <b>109</b> traceable citations per report ·
    🧪 <b>18</b> trial &amp; regulatory databases ·
    ⚡ <b>2.7 s</b> to parse a PDF ·
    🤖 <b>22</b> MCP tools
  </p>

  <p>
    <a href="#quick-start">🚀 Quick Start</a> ·
    <a href="#example-output">📄 Example</a> ·
    <a href="https://github.com/corvo007/Citemine/releases">📥 Download</a> ·
    <a href="https://github.com/corvo007/Citemine/issues">🐛 Issues</a> ·
    <a href="../README.md">🌐 中文</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js">
    <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=white" alt="React">
    <img src="https://img.shields.io/badge/SQLite-FTS5-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite">
    <img src="https://img.shields.io/badge/MCP-22_tools-8A2BE2?style=flat-square" alt="MCP">
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-green?style=flat-square" alt="License">
  </p>
</div>

---

## Still downloading PDFs one by one and Ctrl+F-ing for the numbers?

Checking the evidence on one drug usually means: search PubMed → download each full text → dig through Methods and Results → cross-check trial design on ClinicalTrials.gov → confirm the indication on the FDA label → stitch a dozen browser tabs into one paragraph.

Generic AI skips those steps but cites abstracts and web pages, so where a number came from — and whether it was made up — is still yours to check.

**CiteMine hands the legwork to the machine and leaves the verdict to you.** Ask one question: it searches, downloads, reads the full text, and checks trial registries and regulatory records — and every fact in the answer **links back to its source paragraph in one click**.

---

## Why CiteMine?

|  | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :-- | :--: | :--: | :--: | :--: | :--: |
| 🔍 **Paragraph-level** full-text retrieval, not just abstracts | ✅ | ❌ | ✅ | ❌ | ❌ |
| 🔐 Paywalled full text via **your own institutional subscription** | ✅ | ❌ | ❌ | ❌ | ❌ |
| 💊 Papers × **FDA labels / FAERS / EMA** cross-checked in one report | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🏠 Library, full texts and reports **stay on your machine** | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🔓 **Open source**, self-hostable | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🧠 **Bring your own model**: DeepSeek / Claude / GPT / local vLLM… | ✅ | ❌ | ❌ | ❌ | ❌ |
| ♾️ **Unlimited** Deep Research, pay only for API usage | ✅ | ❌ | ❌ | ❌ | ❌ |

> 📈 **Why paragraph-level retrieval matters:** adverse events, secondary endpoints, subgroups and dosing data often live only in Results and tables — the abstract never mentions them. Paragraph-level retrieval beats abstract-only search by **47% MAP**[¹](#ref-lin2009).

<sub id="ref-lin2009">¹ Lin J. [Is searching full text more effective than searching abstracts?](https://doi.org/10.1186/1471-2105-10-46) *BMC Bioinformatics* 2009;10:46. · Comparison based on each product's public information as of October 2026.</sub>

---

## Highlights

|  | |
| :-- | :-- |
| 🔍 **It reads the full text** | Not just abstracts: paragraphs, tables and figure captions are all searchable, and citations point to the exact passage |
| 🎯 **Every passage accounts for itself** | The top 30 passages are judged one by one: study design and population at a glance, which part of the question each answers, the sentence that shows it; the answer favours the directly relevant ones |
| 🧪 **One report, many sources** | Papers + 18 databases (ClinicalTrials.gov, FDA labels, FAERS, EMA, …) cross-checked in the same report |
| 🧠 **Deep Research** | A team of agents — research → independent evaluation → writing → review — delivers a narrative review with figures and tables you can check sentence by sentence |
| 📋 **See the evidence, judge for yourself** | Don't want an AI verdict? List the evidence only: the question split into its parts, each passage marked with the part it answers and the sentence that shows it; then ask a follow-up |
| 💬 **Follow-ups that keep digging** | Keep asking on any answer, report or evidence list; when the evidence runs short it searches online, downloads and ingests new papers, and checks trial and FDA records |
| 📌 **@ name your papers** | Type @ in any box and name papers from your library by author, year or title words: quick search always includes their evidence, Deep Research and follow-ups read them first |
| 📤 **Take your results with you** | Copy, export to Word, export references as RIS / BibTeX or write them to Zotero; tick papers on evidence cards or in the references to export them or add them to a library |
| 🗂️ **History at hand** | Search, group and delete your answer history — your papers stay |
| ⚡ **PDFs parsed locally in seconds** | Native extraction pipeline with GPU acceleration: 2.7 s for an 11-page paper, table structure preserved |
| 🔐 **Your data is stored on your machine** | Library, full texts and reports live on your computer; you choose the models and keys; each paper is stored once and can sit in several libraries |
| 🤖 **Your agents can use it too** | 22 MCP tools for Claude Code, Cursor and other agents to work with your library |

---

## Screenshots

<div align="center">
  <img src="./assets/quick-search.png" alt="CiteMine Quick Search" width="800">
  <p><em>Quick Search — every number in the answer maps to a source passage on the right, one click from the original; each passage is tagged with its study design, population and why it is relevant</em></p>
  <br>
  <img src="./assets/list-only.png" alt="CiteMine evidence-only search" width="800">
  <p><em>Evidence only — no verdict made for you: the question split into its parts, each passage marked with the part it answers and the sentence that shows it</em></p>
  <br>
  <img src="./assets/mention.png" alt="CiteMine @ paper citations" width="800">
  <p><em>@ name your papers — type @, find papers by author, year or title words; the ones you name sit above the text</em></p>
  <br>
  <img src="./assets/deep-research.png" alt="CiteMine Deep Research report" width="800">
  <p><em>Deep Research report — 22 agents, 1,066 evidence items audited before the report was finalized; table of contents, copy and Word export</em></p>
  <br>
  <img src="./assets/deep-research-timeline.png" alt="CiteMine Deep Research timeline" width="800">
  <p><em>Deep Research timeline — what each researcher looked into, which tools it called, how many papers it ingested and what it cost, all in the open</em></p>
</div>

---

## Example Output

Two Deep Research reports, exactly as they came out — no human edits.

### Example 1: boron delivery agents for BNCT (2026-10-26)

*"Write a review in Chinese of how boron delivery agents for boron neutron capture therapy (BNCT) developed and where they are heading: the design logic of each generation, tumor selectivity, tumor-to-normal-tissue and tumor-to-blood boron ratios, biodistribution and imaging guidance… include a comparison table."*

- 9 sections + a data-availability section: from the loading race to three variables → first-generation agents → BPA's pharmacokinetic ceiling → quantification & imaging → an audit of third-generation gains → the mechanism debate → a taxonomy of failures → research directions → rewriting the generational narrative
- **73 references**: 72 papers + 1 ClinicalTrials.gov record; 1,066 evidence items audited, 72 of the run's 243 papers cited
- 2 figures (the dosimetry assumption chain, the failure taxonomy) + 1 comparison table (third-generation gains); 20 agents, 40 minutes, $0.60 in API cost
- It tests the field's received narrative, weighs evidence by strength, and states where its own conclusions stop — e.g. *"BSH carries the most boron per molecule, yet its tumor-to-blood ratio in human glioma is only 0.6 ± 0.2"*, *"the only third-generation platform that raises both concentration and ratio after a single dose is PVA-BPA, and it stops at parity with BPA"*, *"BNCT has no phase III randomized trial yet"* (translated)

Papers are cited with journal quartile and DOI, trial records with ID, phase, status and access date:

```
[1]  Katalin Hideghéty et al. "Tissue uptake of BSH in patients with glioblastoma in the
     EORTC 11961 phase I BNCT trial." Journal of Neuro-Oncology (Q2), 2003.
     DOI: 10.1007/bf02699941
[53] ClinicalTrials.gov. "Boron Neutron Capture Therapy (BNCT) Combined With Cetuximab in the
     Treatment of Locally Recurred Head and Neck Cancer." NCT00927147. Phase 1/2; Terminated.
     No posted results. Accessed 2026-10-26.
```

### Example 2: semaglutide — papers × trial registries × regulatory data (2026-10-24)

*"Write a detailed, verifiable report on semaglutide in Chinese, search cutoff 2026-10-20, combining full-text papers with official databases: molecular design and pharmacology, oral and injectable formulations, type 2 diabetes and obesity, cardiovascular and kidney outcomes, MASH…"*

- 12 sections + a data-availability section: framing → molecular design → oral vs subcutaneous → type 2 diabetes → obesity → cardiovascular & kidney → MASH → extrapolated indications → long-term maintenance → safety → the evidence landscape (duplicate registrations, label differences) → conclusions
- **109 references**: 93 papers + 16 database records (4 FDA labels, FAERS, 3 ClinicalTrials.gov, 2 EMA, EU Union Register, Drugs@FDA, EU CTR, CTIS, UniProt, PubChem)
- 6 evidence tables; 24 agents, about 97 minutes, about $1.9 in API cost
- It explains why sources disagree instead of stacking their conclusions — on pancreatitis: *"31 placebo-controlled trials, 40,274 patients: fixed-effect OR 0.99 (0.67 to 1.45)… the same drug's FAERS disproportionality analysis gives a strong signal, ROR 20.27. The disagreement comes not from contradictory data but from the denominator"*; the label's warning *"is risk management, not a statement of incidence"* (translated)

Database records are cited as reproducibly as papers:

```
[7]   John Wilding et al. "Once-Weekly Semaglutide in Adults with Overweight or Obesity."
      New England Journal of Medicine (Q1), 2021. DOI: 10.1056/nejmoa2032183
[28]  U.S. Food and Drug Administration labeling record. "OZEMPIC Structured Product Label."
      SPL set 27f15fac-…  Application NDA213051. Effective 20260130. Version 14.
[97]  openFDA FAERS. "Spontaneous adverse-event report summary for semaglutide."
      Reproducible query: api.fda.gov/drug/event.json?search=...SEMAGLUTIDE...
      Dataset last updated 2026-07-30. Accessed 2026-10-19.
[101] EU Clinical Trials Information System (CTIS). "Efficacy and safety of once daily oral
      semaglutide in adults with overweight or obesity." 2025-524626-18-00. Accessed 2026-10-24.
```

---

## Two Modes

| | ⚡ Quick Search | 🧠 Deep Research |
| :-- | :-- | :-- |
| Goal | **Find** the answer | **Understand** a field |
| Output | Short cited answer + evidence list (or the evidence only, then follow-ups) | Multi-section narrative review: surfaces debates, adjudicates conflicts, weighs the evidence |
| Time | results in about 20 s local / about 1 min online | ~40 min – 2 h, runs in the background |
| Best for | One number, one mechanism, one finding | Project scoping, journal club, entering a new field |

> Deep Research doesn't write your review for you — it reads the literature for you. One hour, a month's worth of reading; you take the map and do what only you can: close-read the key papers, connect fields, form your own hypotheses.

---

## Quick Start

### Requirements

| Platform | |
| :-- | :-- |
| Windows | 10/11 (x64) |
| macOS | Apple Silicon (Intel not supported — LanceDB ships no `darwin-x64` binary) |
| Linux | x64 |

### Three steps

1. **Download** the archive for your platform from [Releases](https://github.com/corvo007/Citemine/releases) and unzip it
2. **Configure** — one [SiliconFlow](https://cloud.siliconflow.cn) API key sets up the LLM, embedding and reranker at once
3. **Go** — start the server and ask from the CLI or via MCP

```bash
export CITEMINE_API_KEY=sk-...
./citemine serve --daemon

./citemine search "What BPA doses and infusion schedules are used clinically in BNCT?"
./citemine dr "Boron delivery agents for BNCT: how they developed and where they are heading"
```

> **Notes**
>
> - Swap in any OpenAI-compatible endpoint (DeepSeek, OpenRouter, local vLLM / Ollama …), Anthropic or Gemini
> - Settings can test whether each model generates and list the models a provider offers; official OpenAI GPT-5 / o-series models use the native Responses API; thinking, temperature and max output left blank use the provider's defaults
> - There is no default model: the planner, the answer and each Deep Research role get their own model (`CITEMINE_API_KEY` or the setup wizard fills them all), so cost is set per role; the summarizer is optional, and without it evidence-only search skips the relevance notes
> - Deep Research relies on reliable function calling — use a capable model for agent roles
> - Builds include the web interface: run `./citemine serve` and open `http://127.0.0.1:3000`. When packaging from source, run `yarn --cwd frontend build` first

### MCP (Claude Code / Cursor)

```json
{
  "mcpServers": {
    "citemine": { "command": "/path/to/citemine", "args": ["mcp"] }
  }
}
```

Agents can search online literature, ingest papers, search passages, and query clinical trials, FDA and the other domain databases directly. Reads span every library unless they name one; writes name their library; the paper sets Deep Research runs collect are not listed as libraries.

---

## Data Sources

| Area | Sources |
| :-- | :-- |
| Literature | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| Clinical trials | ClinicalTrials.gov · EU CTIS · EU CTR · jRCT |
| Regulatory | openFDA labels + FAERS · Drugs@FDA · EMA · EU Union Register · PMDA · RxNorm |
| Molecular / omics | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |
| Library | Zotero import, sync and write-back · local PDF upload · RIS / BibTeX export · create, rename and delete libraries on the papers page |

Full text comes from publisher HTML extraction plus open-access PDFs. With an institutional subscription, the [browser connector](../extensions/citemine-connector) saves papers through your own signed-in browser — cookies never leave it.

---

## Configuration

Settings live in the database and are edited from the web UI or the CLI:

```bash
citemine settings show
citemine settings preset save my-setup      # full snapshot incl. credentials, in DATA_DIR/presets/
citemine settings preset apply my-setup
citemine settings reset                     # factory reset (wipes credentials)
```

| Environment variable | Purpose |
| :-- | :-- |
| `CITEMINE_API_KEY` | SiliconFlow one-key setup (fills LLM + embedding + reranker) |
| `CITEMINE_PORT` / `PORT` | Server port (default `3000`) |
| `CITEMINE_DATA_DIR` | Data directory (default `data/`) |
| `CITEMINE_MODELS_DIR` | OCR model directory |
| `CITEMINE_FORCE_CPU=1` | Disable GPU for local PDF extraction |
| `CITEMINE_OPENFDA_API_KEY` | Optional openFDA key for higher rate limits |
| `TRACE` / `LOG_LEVEL` | Pipeline tracing (`data/traces/`) and log verbosity |

---

## Architecture

```
Question → Planner (core entities + cross-lingual rewrites)
         → FTS (AND/OR + entity-only) ∥ ANN
         → RRF fusion → quality filter / dedup → Reranker, at most two passages per paper, top 30 kept
         → each passage judged (study design, population, which part of the question it answers)
         → Evidence (SSE) → the answer reads the passages judged directly relevant (partly relevant ones fill it to 3)
```

Online, candidate papers compete for ingestion slots by rerank position: the best-ranked are ingested first, and a paper that downloads sooner cannot jump the queue. Papers cited with @ are recalled from every library and always reach the top 30, and the answer always reads them.

Deep Research: **Coordinator → Researchers → Evaluator → Writer → Reviewer**, sharing a run-scoped frozen snapshot of trial / FDA records so every role cites the same data. Reports are 4–12 evidence-dependent sections with Mermaid figures, comparison tables and typed references (`paper`, `clinical_trial`, `fda_label`, `fda_safety`), and can resume after interruption.

PDFs are processed by [`@citemine/docext`](../packages/docext): MuPDF rendering and text → PP-DocLayoutV3 layout detection (ONNX Runtime) → TATR table structure (ncnn). GPU via DirectML / CoreML / Vulkan / Metal, CPU fallback.

```
src/
├── Lib/          Pure utilities, provider registry, pipeline context, retry, fusion
├── Providers/    Search, Domain, FullText, PdfSource, Download, OCR, LLM, Embedding, Reranker, Zotero
├── Services/     Ingestion, Query (quick search + Deep Research), Online, Library, BrowserConnector
├── Routes/       HTTP endpoints (Hono, Swagger UI at /api/ui)
├── DB/           Drizzle schema + migrations
└── Types/        Zod schemas — the single source of types
frontend/         React 19 + Vite + Tailwind + Radix UI
packages/docext/  Native PDF extraction addon
extensions/       Browser connector (MV3)
```

**Stack**: Node.js · Hono · SQLite (better-sqlite3, FTS5) · LanceDB · Drizzle ORM · Zod · React 19

---

## Development

**Prerequisites**: Node.js 24, yarn 1, Git LFS

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
yarn setup                        # install backend and frontend dependencies

yarn dev                          # backend + frontend (alias: dev:all)
yarn dev:frontend                 # Vite → http://localhost:5173
yarn dev:backend                  # API → http://127.0.0.1:3000
```

Desktop shell: run `yarn setup:desktop`, then `yarn build:sea && yarn dev:desktop`. `yarn build:desktop` creates host-platform installers; `yarn build:desktop:dir` creates the unpacked app; `yarn test:desktop` launches and checks the packaged app. See [`desktop/README.md`](../desktop/README.md) for installation, data directories and first-launch details.

```bash
yarn build                        # frontend + backend → dist/
yarn build:frontend               # frontend only → frontend/dist/
yarn build:backend                # API / CLI / MCP only → dist/
yarn build:sea                    # SEA archive → release-sea/
yarn build:portable               # portable archive with Node → release/
yarn build:docker                 # Docker image
yarn start                        # run the built dist server

yarn typecheck                    # backend + frontend type checks
yarn typecheck:frontend           # frontend only (:backend is also available)
yarn lint                         # ESLint
yarn test:frontend                # frontend tests
yarn test:docker                  # Docker smoke test
yarn docker:up                    # start containers
yarn docker:logs                  # stream container logs
yarn docker:down                  # stop containers, keep data
```

Development ports default to 3000 (backend) and 5173 (frontend), overridable through `PORT` / `VITE_PORT`; the Vite proxy follows `PORT`. The combined dev command stops both process trees on Ctrl+C or when either process exits.

Packaging detects shared-libnode runtimes such as Homebrew Node, then downloads and caches the same standalone Node version from nodejs.org after verifying SHA-256. Set `CITEMINE_NODE_BINARY` to reuse a standalone runtime with a matching platform, architecture and native-module ABI. `yarn package` defaults to SEA; `yarn package:sea --no-models` omits OCR models.

Conventions and architecture principles: [`CLAUDE.md`](../CLAUDE.md) · [`docs/architecture-lessons.md`](architecture-lessons.md) · API: [`docs/api-endpoints.md`](api-endpoints.md) · Code map (Chinese): [`docs/code-wiki.md`](code-wiki.md)

---

## Contributing

- [Issues](https://github.com/corvo007/Citemine/issues) — bugs, retrieval-quality problems, data sources you want
- [Pull requests](https://github.com/corvo007/Citemine/pulls) welcome
- ⭐ **Find it useful? Star the repo** — it's the most direct way to help other researchers find CiteMine

## Acknowledgements

[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [ncnn](https://github.com/Tencent/ncnn) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

And every academic and public database with an open API: NCBI / NLM, FDA, EMA, EMBL-EBI, Semantic Scholar, OpenAlex, CrossRef.

---

Licensed under [AGPL-3.0](../LICENSE). Parts of the browser connector derive from Zotero Connectors (also AGPL-3.0) — see [`COPYING`](../extensions/citemine-connector/COPYING).

<sub>Made with ❤️ for researchers who want proof, not just answers</sub>
