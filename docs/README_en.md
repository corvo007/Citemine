<div align="center">
  <img src="./assets/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>Evidence-First Literature Retrieval &amp; Deep Research for Biomedical Science</strong></p>
  <p>Stop settling for abstract-only AI and hallucinated citations. Ask any research question — CiteMine reads full-text papers, parses complex tables, cross-checks clinical trials and FDA labels, and delivers a rigorous report where <strong>every fact and figure links directly to its source paragraph</strong>.</p>

  <p>
    📚 <b>100+</b> Traceable Citations / Report ·
    🧪 <b>18</b> Trial &amp; Regulatory Databases ·
    ⚡ <b>126 ms</b>/page Native Local PDF Parser ·
    🤖 <b>22</b> MCP Tools ·
    🏠 <b>100%</b> Local-First &amp; Privacy
  </p>

  <p>
    <a href="#quick-start">🚀 Quick Start</a> ·
    <a href="#example-output">📄 Example Output</a> ·
    <a href="#three-entry-points">✨ Three Entry Points</a> ·
    <a href="#in-house-technology">🔬 In-House Tech</a> ·
    <a href="https://github.com/corvo007/Citemine/releases">📥 Download Release</a> ·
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

## Still downloading dozens of PDFs just to Ctrl+F for a single number?

Gathering evidence on a drug, mechanism, or clinical regimen is grueling manual labor:
1. **Search PubMed**: Download dozens of PDFs and manually skim *Methods* and *Results* for dosing schedules and response rates.
2. **Inspect Complex Tables**: Critical adverse event rates, subgroup analyses, and secondary endpoints are **almost never mentioned in abstracts** — you have to zoom into PDF tables one by one.
3. **Verify Clinical Trials**: Visit ClinicalTrials.gov to confirm whether a study completed, was terminated early, or suffered from publication bias.
4. **Check Regulatory Labels**: Search FDA / EMA databases for current package inserts (SPL) and black-box warnings to distinguish approved reality from exploratory claims.
5. **Manually Stitch Fragments**: Reconcile contradictory findings across 20 browser tabs into a coherent, defensible summary.

**Generic AI tools cut corners:** they rely on abstracts and web snippets, missing 90% of the critical evidence buried in tables and results sections — and all too often hallucinate fake citations or fabricated statistics. You end up having to manually fact-check every single claim.

> **CiteMine automates the legwork while keeping the scientific verdict strictly in your hands.**  
> Ask one question: an autonomous multi-agent pipeline searches the literature, parses full-text PDFs and tables, and cross-references 18 clinical trial and regulatory databases. **Every fact, number, and finding links straight back to the highlighted source paragraph or official database record.**

---

## Why CiteMine?

| Core Feature | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 🔍 **Paragraph-Level Full-Text Retrieval** (Results, tables, figures — not just abstracts) | ✅ | ❌ | ✅ | ❌ | ❌ |
| 🔐 **Institutional Paywall Access** (Securely download via your browser session) | ✅ | ❌ | ❌ | ❌ | ❌ |
| 💊 **Cross-Source Grounding** (Papers × ClinicalTrials × FDA Labels / FAERS / EMA) | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🏠 **Local-First & Data Privacy** (Library, vectors, and sensitive queries stay on your machine) | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🔓 **100% Open Source & Self-Hostable** (AGPL-3.0, zero vendor lock-in) | ✅ | ❌ | ❌ | ❌ | ❌ |
| 🧠 **Bring Your Own Model** (DeepSeek, Claude, GPT, local vLLM / Ollama) | ✅ | ❌ | ❌ | ❌ | ❌ |
| ♾️ **Unlimited Deep Research** (Direct API usage, transparent cost, no subscription paywalls) | ✅ | ❌ | ❌ | ❌ | ❌ |

> 📈 **Why does paragraph-level retrieval matter?**  
> Critical findings — adverse event incidence, secondary endpoints, subgroup cohorts, and dosing regimens — are almost exclusively reported in *Results* text and embedded tables, rarely in abstracts. Empirical research shows that searching full-text passages outperforms abstract-only retrieval by **+47% MAP**[¹](#ref-lin2009).

<sub id="ref-lin2009">¹ Lin J. [Is searching full text more effective than searching abstracts?](https://doi.org/10.1186/1471-2105-10-46) *BMC Bioinformatics* 2009;10:46. · Comparison based on public feature availability as of October 2026.</sub>

---

## Three Entry Points

The sidebar has three items, **Search** (quick search), **Deep Research** and **Papers**, plus Settings. We deliberately leave out paper feeds, author profiles, citation graphs and AI single-paper reading: CiteMine does one thing, finding the right evidence and reading it right.

The options you see are the ones only you can judge:

- **Quick Search**: where to search (Local / Hybrid / Online), output mode (With answer / Evidence only), search scope, and paper preference (Balanced / Classics first / Recent first).
- **Deep Research**: one input box. Ask for a language, a focus or a comparison table in the question itself.
- **Settings**: models, data sources and Zotero. Timeouts, proxies and the OCR mode are there for unusual networks or machines; the defaults need no changes.

How many passages the answer reads, how many passages per paper, how many papers to download, the thresholds for sentence labels, how many judging calls run at once: none of these are left to you, because you would have nothing to set them by. We set them, and the reasoning is in this repository (for example the [threshold acceptance](plans/2026-11-14-discourse-classifier-retrain.md), the [latency tuning](reports/2026-11-08-quick-search-latency-tuning.md) and the [retrieval regression set](reports/2026-11-15-retrieval-regression-rebuild.md)).

| What you see | What sits underneath |
| :--- | :--- |
| Click a superscript in the answer and land on the source paragraph, with the paper's abstract folded above it | The retrieval unit is a full-text paragraph, not a whole abstract; the local PDF engine reads PDFs into paragraphs with their sections; an evidence classifier keeps out references, copyright notices and funding acknowledgements |
| Doses and adverse-event rates come out right | A table model fine-tuned on PubTables-v2 (median cell F1 0.970 on 600 new papers); glyph recovery turns "25 mg ml21" back into "25 μg ml⁻¹" |
| One click in the evidence panel shows research gaps, limitations and future work | A local BiomedBERT model labels each sentence's function, with thresholds set on a sample from the library and accepted on a separate batch of papers (precision 0.88–0.91) |
| One long paper can't crowd out the results, and both classics and recent work show up | At most two passages per paper; online candidates get download slots by rank, and classics cited by many of the candidates come in through a separate path |
| Evidence appears first; the answer doesn't wait for the judging | The answer starts from the top 60 passages right away while passage-by-passage judging covers the whole list in the background |
| One question returns a full review | Coordinator → Researcher → Evaluator → Writer → Reviewer agents work together and write after auditing over a thousand evidence items |

Methods and measured numbers for each layer are in [In-House Technology](#in-house-technology).

**Also there when you need it:**

- 📋 **Evidence only**: when you don't want the AI's conclusion, passages and verbatim quotes are grouped by the aspects of your question, and the judgement stays with you.
- 💬 **Follow-ups**: keep asking on any answer, report or evidence card; when local evidence falls short, CiteMine searches online, downloads new papers and adds them to your library.
- 📌 **`@` mentions**: all three input boxes can `@` a paper in your library. Quick Search always includes its evidence; Deep Research reads it first.
- 🧪 **Cross-source checks**: papers plus ClinicalTrials.gov, FDA labels (SPL), FAERS, EMA and 18 databases in all, compared within one report.
- 🏠 **Local-first**: the library, the vector index and your search history stay on your machine; each paper is stored once and can belong to several libraries.
- 🤖 **22 MCP tools**: Claude Code, Cursor and other agents can call them directly.
- 📤 **Export**: reports to Word or Markdown, references to RIS / BibTeX, or sync with Zotero.

---

## In-House Technology

Good evidence depends on reading the literature right at every layer: a single glyph in a PDF, a single table cell, and which few dozen passages the model gets to read. CiteMine builds each of these for scientific papers. Every number below comes from a measurement report in this repository; follow the links for methods and limitations.

### ⚡ docext: a native, local PDF engine

[`@citemine/docext`](../packages/docext) is our C++ native addon. It turns a PDF into structured text with sections, tables and captions, entirely on your machine.

- **Pipeline**: MuPDF rendering and text layer → PP-DocLayoutV3 layout detection (25 region classes, ONNX Runtime: CoreML / DirectML / CPU) → TATR table structure recognition (NCNN: Metal / Vulkan / CPU) → paragraph splitting and assembly.
- **Speed**: 126 ms per page on an Apple M5 (6 papers, 156 pages, warm), 8.4 s for a 66-page paper. Pages are pipelined and the compiled layout model is cached. Measured before the fine-tuned table model shipped, which adds about 30 ms per table. [Report](reports/2026-11-08-local-extraction-speedup-candidates.md)

### 📊 Table recovery: a table model fine-tuned on PubTables-v2

Adverse-event rates and subgroup results live almost only in tables. CiteMine fine-tunes the TATR table structure model on PubTables-v2 and de-duplicates overlapping header boxes.

- On 300 PMC papers with 556 tables scored against the JATS source: median cell-adjacency F1 **0.936 → 0.964**, tables with F1 ≥ 0.9 up from 55.4% to **61.4%**, header-row recall 89.6% → **98.0%**.
- On 600 further papers (1,443 tables), median F1 0.950 → **0.970**. Known limitation: cells with line breaks are split into extra rows slightly more often. [Report](reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md)

### 🔤 Glyph recovery: reading garbled text back into the right characters

Some PDFs display correctly but carry a wrong text layer: the font puts symbols on ASCII code points with no mapping, so "≥1.0 × 10⁹/L" reads as "$1.0 3 10⁹/L" and "25 μg ml⁻¹" as "25 mg ml21". Once a dose or unit is wrong, the evidence can't be trusted.

- **Two layers**: rules first (glyph outline fingerprints, glyph names, Symbol encodings); whatever the rules can't fix goes to a 1.2M-parameter CNN that reads the outline (2,482 classes). A glyph it isn't sure of stays unread rather than guessed.
- **Results**: trained on 48,519 PMC papers with JATS and tested on held-out papers. In papers with no font mapping at all, 0 of 1,445 reviewed glyph outlines were misread; sporadic missing glyphs are misread 0.081% of the time; no digit was misread. [Report](reports/2026-11-10-glyph-classifier-comparison.md)

### 🧹 Evidence classifier: which text counts as evidence

References, copyright notices, author details and funding statements in search results push real evidence out. A local n-gram and structure classifier (about 0.7 MB, 0.2 ms per passage) decides whether each passage is evidence, replacing the old regex rules; text the layout model already marks as references or margin notes is dropped at extraction.

- On a labelled set kept out of training: **0.79%** of evidence wrongly dropped, **91.7%** of non-evidence caught, against 4.97% and 47.4% for the regex rules. The set has 205 human labels; the rest are LLM labels. [Research](research/2026-11-10-evidence-classifier-research.md)

### 🧭 Discourse classifier: research gaps and limitations at a glance

A BiomedBERT model (INT8, about 110 MB) labels the function of every sentence on your CPU: background, research gap, objective, method, result, limitation, future work and more. It runs at about 55 sentences per second in the background and yields to quick search.

- The evidence list can be filtered to research gaps, limitations and future work, and the source drawer highlights those sentences.
- On a sample from other papers in the library, these three labels reach a precision of **0.91 / 0.91 / 0.88** (100 sentences each, LLM-labelled, not human-checked). [Design and acceptance](plans/2026-11-14-discourse-classifier-retrain.md)

### 🔍 Retrieval and evidence orchestration

- **Hybrid recall**: the planner extracts core entities and rewrites the question across languages; FTS5 keyword search (AND / OR / entity-only) and vector search run side by side, are fused with RRF, and the reranker scores every candidate.
- **Breadth first**: at most 2 passages per paper and 100 in the list, so one long paper can't fill the results.
- **The answer doesn't wait for the judge**: it starts from the top 60 passages (adjustable) right away while the evidence judge annotates the whole list in the background; passages the answer didn't read are folded away.
- **Online slots go by rank**: candidates from all sources are de-duplicated and ranked together, and download and ingest slots follow that rank, so a paper that downloads first can't displace a higher-ranked one. Classics cited by many of the candidates come in through a separate path, and papers ranked past the download list that are still on topic are listed by their abstracts and read when the answer's budget has room.

## Screenshots

<div align="center">
  <img src="./assets/quick-search.png" alt="CiteMine Quick Search" width="800">
  <p><em><b>Quick Search</b> — Every superscript number in the answer maps to a highlighted source passage on the right; each evidence card clearly displays study design, population, and relevance rationale.</em></p>
  <br>
  <img src="./assets/list-only.png" alt="CiteMine evidence-only search" width="800">
  <p><em><b>Evidence-Only Mode</b> — No AI bias: breaks questions down into core dimensions and presents structured passages with verbatim quotes; click any item to trigger focused follow-ups.</em></p>
  <br>
  <img src="./assets/mention.png" alt="CiteMine @ paper citations" width="800">
  <p><em><b>@ Paper Mentions</b> — Type @ to search your library by author, year, or keywords; named papers are pinned above the prompt and prioritized in the evidence list.</em></p>
  <br>
  <img src="./assets/deep-research.png" alt="CiteMine Deep Research report" width="800">
  <p><em><b>Deep Research Report</b> — Autonomous multi-agent pipeline audits 1,000+ evidence items before finalizing a structured review with TOC, mechanistic diagrams, comparison tables, and Word export.</em></p>
  <br>
  <img src="./assets/deep-research-timeline.png" alt="CiteMine Deep Research timeline" width="800">
  <p><em><b>Transparent Execution Timeline</b> — Full visibility into what each agent queried, which tools were invoked, how many papers were ingested, and token costs incurred.</em></p>
</div>

---

## Example Output

Two unedited Deep Research reports, presented exactly as generated without human modification.

### Example 1: Boron Delivery Systems for BNCT (2026-10-26)

> **Research Prompt**: *"Write a comprehensive review in Chinese on the developmental trajectory and future outlook of boron delivery agents for boron neutron capture therapy (BNCT). Trace the design logic and evolutionary drivers across carrier generations, compare tumor selectivity, tumor-to-normal tissue and tumor-to-blood boron ratios… include comparison tables."*

- **Comprehensive Structure**: 9 sections + data availability audit (Loading race to three variables → 1st-generation carriers → BPA pharmacokinetic ceiling → Quantification & imaging → Audit of 3rd-generation gains → Mechanism disputes → Failure taxonomy → Future directions → Rewriting generational narratives).
- **Rigorous Citations**: **73 traceable references** (72 papers + 1 ClinicalTrials.gov record); audited 1,066 evidence items across 243 candidate papers.
- **Cost & Speed**: 2 figures (dosimetry assumption chain, failure taxonomy) + 1 comparative audit table; 20 agents, 40 minutes, **total API cost $0.60**.
- **Demonstrates Critical Scientific Judgment**: Refuses to parrot optimistic claims; explicitly articulates the boundaries of evidence:

> *"…BSH carries the highest boron content per molecule, yet its tumor-to-blood ratio in human glioblastoma is only 0.6±0.2 [1]. BPA's ratio remains stable at ~3.7:1 irrespective of dose escalation, driven by pan-cellular and intranuclear distribution [3][6][7]. Third-generation platforms achieve loading gains primarily through repeated injections or delayed sampling; the only system demonstrating simultaneous elevation of concentration and ratio after a single dose is PVA-BPA, and it plateaus at parity with BPA [8]. …It must be emphasized that BSH retention and cytotoxicity via mixed disulfide bonding remains a hypothesis [4], cross-carrier comparisons suffer from non-standardized dosing/timepoints, and BNCT currently lacks Phase III randomized controlled trials [11]. Confidence in these findings is strictly bounded by single-model and bespoke study designs."* (translated)

Standardized references cite journal quartiles (Q1/Q2) and DOIs; trial registrations include registry IDs, trial phases, recruitment status, and access dates:

```
[1]  Katalin Hideghéty et al. "Tissue uptake of BSH in patients with glioblastoma in the
     EORTC 11961 phase I BNCT trial." Journal of Neuro-Oncology (Q2), 2003.
     DOI: 10.1007/bf02699941
[53] ClinicalTrials.gov. "Boron Neutron Capture Therapy (BNCT) Combined With Cetuximab in the
     Treatment of Locally Recurred Head and Neck Cancer." NCT00927147. Phase 1/2; Terminated.
     No posted results. Accessed 2026-10-26.
```

---

### Example 2: Semaglutide — Papers × Trial Registries × Regulatory Records (2026-10-24)

> **Research Prompt**: *"Write a detailed, verifiable report on semaglutide in Chinese (cutoff date 2026-10-20), combining original full-text papers with official databases: molecular design and pharmacology, oral vs subcutaneous formulations, type 2 diabetes and obesity, cardiovascular and kidney outcomes, MASH…"*

- **Comprehensive Structure**: 12 sections + evidence landscape analysis (Framing → Molecular design → Formulation comparison → T2D → Obesity → CV & Renal → MASH → Indication extrapolation → Long-term maintenance → Safety analysis → Evidence landscape: duplicate registrations and label divergences → Conclusions).
- **Cross-Source Triangulation**: **109 rigorous citations** (93 papers + 16 official database records: 4 FDA labels, FAERS, 3 ClinicalTrials.gov, 2 EMA, EU Union Register, Drugs@FDA, EU CTR, CTIS, UniProt, PubChem).
- **Cost & Speed**: 6 structured evidence tables; 24 agents, 97 minutes, **total API cost ~$1.90**.
- **Adjudicates Contradictions Across Evidence Tiers**: Rather than naively aggregating conflicting findings, it investigates the mechanistic reason for divergence:

> *"The exact same clinical endpoint can yield conflicting conclusions across different evidence tiers — pancreatitis is a textbook example. Across 31 placebo-controlled trials encompassing 40,274 patients, 59 cases occurred in active arms vs 50 in placebo arms: fixed-effect OR 0.99 (95% CI: 0.67–1.45), semaglutide subgroup OR 0.94 [10]. Conversely, disproportionality analysis of the same drug in FAERS reveals a robust signal with ROR 20.27 [93]. This discrepancy stems not from contradictory biology, but from the denominator: spontaneous reporting lacks an exposure baseline and is susceptible to indication bias, media attention, and duplicate reporting. …The FDA label's boxed warning and contraindication against restarting post-pancreatitis [14] represents risk management, not an epidemiological incidence statement."* (translated)

Database citations provide reproducible official queries and version snapshots:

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

## Two Modes: Tailored for Scientific Workflows

| Dimension | ⚡ Quick Search | 🧠 Deep Research |
| :--- | :--- | :--- |
| **Core Goal** | Rapidly **pinpoint** answers with traceable proof | Thoroughly **understand** a research landscape or drug target |
| **Output** | Concise answer + passage cards (or evidence-only mode, with follow-ups) | Multi-section narrative review: surfaces debates, adjudicates conflicts, weighs evidence strength |
| **Turnaround** | **~20s** local / **~1 min** online | **40 min – 2 hours** (runs asynchronously in the background) |
| **Best For** | Fact-checking a number, verifying a mechanism, finding supporting papers | Grant preparation, thesis scoping, journal club prep, drafting review papers |

> 💡 **Deep Research is designed not to "write your paper", but to "read the literature for you":**  
> It condenses a month of reading into an hour, clearing out noise to map the research terrain. You take that map and do what only a human scientist can: close-read key papers, cross-pollinate ideas across domains, and formulate novel hypotheses.

---

## Quick Start

### System Requirements

| Platform | Architecture | Acceleration |
| :--- | :--- | :--- |
| **macOS** | Apple Silicon (M1/M2/M3/M4) | Hardware CoreML & Metal acceleration (Intel not supported) |
| **Windows** | Windows 10 / 11 (x64) | Hardware DirectML GPU acceleration |
| **Linux** | Ubuntu / Debian / RHEL (x64) | Hardware Vulkan or CPU fallback |

---

### Three Steps to Launch

#### 1. Download
Download the pre-packaged archive or installer for your OS from [Releases](https://github.com/corvo007/Citemine/releases).

#### 2. Configure Models
One [SiliconFlow](https://cloud.siliconflow.cn) API key automatically configures the LLM, embedding, and reranker models out of the box:
```bash
export CITEMINE_API_KEY=sk-...
```
*(You can also easily configure DeepSeek, OpenAI, Claude, Gemini, OpenRouter, or local vLLM / Ollama in the settings UI)*

#### 3. Start & Explore
Launch the background daemon and open the interactive Web UI:
```bash
./citemine serve --daemon
```
Open **`http://127.0.0.1:3000`** in your browser to start searching!

Or query directly from your terminal:
```bash
# Instant Quick Search
./citemine search "What BPA doses and infusion schedules are used clinically in BNCT?"

# Autonomous Deep Research
./citemine dr "Boron delivery agents for BNCT: how they developed and where they are heading"
```

> **Advanced Setup Tips**
> - **Role-Based Model Assignment**: Assign different models to different roles (e.g. cost-effective models for initial filtering, flagship models for synthesis and review) to optimize cost and performance.
> - **Native OpenAI GPT-5 / o-Series Support**: Automatically routes through the native OpenAI Responses API with structured chain-of-thought support.
> - **Adaptive Parameters**: Reasoning effort, temperature, and max tokens dynamically adapt to server defaults when left unspecified.

---

### Model Context Protocol (22 MCP Tools for Claude Code & Cursor)

CiteMine features a native MCP server, giving your favorite AI coding and research assistants direct access to your local biomedical literature repository:

```json
{
  "mcpServers": {
    "citemine": {
      "command": "/absolute/path/to/citemine",
      "args": ["mcp"]
    }
  }
}
```

Once connected, Claude Code or Cursor can search your private library, ingest online papers, query passages, and look up ClinicalTrials.gov and FDA records directly.

---

### Docker Deployment (Linux amd64)

Ideal for lab servers, private NAS, or remote workstations:

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
docker compose up -d --build
```

Access `http://127.0.0.1:3000` to complete the setup wizard. All data is persisted in Docker named volumes; stopping via `docker compose down` preserves your data.

> ⚠️ **Security Warning**: When using `docker run` directly, always bind to localhost (`-p 127.0.0.1:3000:3000`) to prevent exposing unauthenticated configuration endpoints to the local network. See [Docker Distribution & Runtime Settings](plans/2026-10-27-docker-distribution-and-runtime-settings.md).

---

## Supported Data Sources & Integrations

| Domain | Integrated Sources |
| :--- | :--- |
| 📚 **Literature Discovery** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **Clinical Trials** | ClinicalTrials.gov · EU CTIS · EU CTR · Japan jRCT |
| ⚖️ **Regulatory Databases** | openFDA Labels (SPL) + FAERS Pharmacovigilance · Drugs@FDA · EMA · EU Union Register · PMDA · RxNorm |
| 🧬 **Molecular & Omics** | UniProt · Human Protein Atlas (HPA) · PubChem · ChEMBL · Reactome · GEO · Open Targets |
| 📁 **Reference Managers** | Zotero bi-directional sync/import/write-back · Local PDF upload · RIS / BibTeX export · Multi-library tags |

> 💡 **Accessing Paywalled Literature via Institutional Subscriptions**:  
> Full-text acquisition prioritizes publisher HTML and Open Access PDFs. If you have institutional access through your university or research organization, install our lightweight [Browser Connector Extension](../extensions/citemine-connector). It routes requests through your existing browser session — **your cookies and credentials never leave your browser**.

---

## Retrieval & Synthesis Pipeline

```
User Question
  │
  ▼
[1] Planner
  ├─ Extract core biomedical entities
  └─ Cross-lingual & synonym academic query rewriting
  │
  ▼
[2] Hybrid Search
  ├─ FTS5 Inverted Index (AND / OR / Entity-Only)
  └─ LanceDB Dense ANN Vector Search
  │
  ▼
[3] Refinement & Reranking
  ├─ Reciprocal Rank Fusion (RRF)
  ├─ Evidence classifier filters non-evidence text; passage deduplication
  └─ Cross-Encoder Reranker (max 2 passages/paper, top 100 listed)
  │
  ▼
[4] Answer and Judge in Parallel
  ├─ The answer streams right away from the top 60 passages (adjustable); unread passages are folded in the UI
  └─ Evidence Rationale annotates every passage in the background: study design, cohort, what it answers, verbatim quote
  │
  ▼
[5] Streaming Evidence
  └─ SSE streams structured evidence cards; judge results are added to the cards in batches
```

- **Rank-Gated Online Ingestion**: Candidates from all sources are ranked together and download slots follow that rank; classics cited by many candidates come in through a separate path; on-topic papers ranked past the download list are listed by their abstracts.
- **Prioritized `@` Mentions**: Any `@`-mentioned paper is recalled across all libraries and guaranteed a spot in the evidence list.
- **Local PDF Engine**: Powered by [`@citemine/docext`](../packages/docext) C++ native addon (MuPDF rendering + PP-DocLayoutV3 layout detection + fine-tuned TATR table recognition + glyph recovery) with hardware GPU acceleration; see [In-House Technology](#in-house-technology).

---

## Local Development

**Prerequisites**: Node.js 24, yarn 1, Git LFS

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
yarn setup                        # Install all backend and frontend dependencies

yarn dev                          # Start both frontend and backend (http://localhost:5173)
yarn dev:frontend                 # Start Vite frontend only
yarn dev:backend                  # Start Hono backend API only (http://127.0.0.1:3000)
```

Desktop Shell Packaging:
```bash
yarn setup:desktop                # Install desktop dependencies
yarn build:sea && yarn dev:desktop # Build and launch development desktop shell
yarn build:desktop                # Package host installer (DMG / NSIS / AppImage)
```

Build & Test Scripts:
```bash
yarn build                        # Build production frontend and backend (dist/)
yarn build:sea                    # SEA single-executable package (release-sea/)
yarn build:portable               # Portable bundle with Node runtime (release/)
yarn build:docker                 # Build Docker image
yarn typecheck                    # Strict TypeScript type check
yarn lint                         # Run ESLint
yarn test:frontend                # Run frontend tests
```

See [`CLAUDE.md`](../CLAUDE.md) for architectural principles, and [`docs/code-wiki.md`](code-wiki.md) for codebase structure.

---

## Contributing & Community

- 🐛 [Open an Issue](https://github.com/corvo007/Citemine/issues) — Report bugs, suggest retrieval improvements, or request new data sources.
- 💡 [Submit a Pull Request](https://github.com/corvo007/Citemine/pulls) — PRs and code contributions are very welcome!
- ⭐ **Star the Repository** — If CiteMine helps your research, please give us a star on GitHub! It's the most effective way to help other scientists discover the project.

---

## Acknowledgements

CiteMine builds upon excellent open-source projects:  
[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [ncnn](https://github.com/Tencent/ncnn) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

Special thanks to all institutions providing open scientific APIs: NCBI / NLM, FDA, EMA, EMBL-EBI, Semantic Scholar, OpenAlex, CrossRef.

---

Licensed under [AGPL-3.0](../LICENSE). Portions of the browser connector derive from Zotero Connectors (also AGPL-3.0) — see [`COPYING`](../extensions/citemine-connector/COPYING).

<div align="center">
  <sub>Made with ❤️ for researchers who demand proof, not just answers.</sub>
</div>

---

<details>
<summary>🔍 Search Keywords</summary>

**English**: `AI literature search` · `deep research` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `PDF table extraction` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `PDF表格提取` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

</details>
