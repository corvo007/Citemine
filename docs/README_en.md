<div align="center">
  <img src="./assets/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>It reads the papers for you, and every sentence leads back to the source</strong></p>
  <p>An open-source evidence retrieval engine for pharmacy and biomedical researchers. It reads the body text and the tables,<br>cross-checks trial registries and FDA / EMA regulatory records, and marks every fact and number in an answer or a review<br>with where it came from — one click returns you to that passage. Your library stays on your own machine, and you pick the models.</p>

  <p>
    <a href="https://github.com/corvo007/Citemine/releases"><b>📥 Download</b></a> ·
    <a href="#quick-start">🚀 Quick start</a> ·
    <a href="#see-it-in-action">📄 See it in action</a> ·
    <a href="#faq">❓ FAQ</a> ·
    <a href="../README.md">🌐 中文</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform">
    <img src="https://img.shields.io/badge/MCP-22_tools-2F6FEB?style=flat-square" alt="MCP">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-green?style=flat-square" alt="License">
  </p>
</div>

---

<div align="center">
  <h3>General-purpose AI reads abstracts. The evidence is in the body text and the tables.</h3>
  <p>Doses, adverse-event rates, subgroup results, secondary endpoints — almost none of it reaches the abstract.<br>An answer built from abstracts leaves you to re-check every claim; CiteMine reads the body and the tables, and hands you the source to check.</p>
</div>

Tracking down the evidence on a drug or a mechanism used to mean: pull dozens of PDFs from PubMed, hunt through Methods and Results for the dose, zoom into tables for adverse-event rates, check ClinicalTrials.gov to see whether the trial was terminated early, look up the label and boxed warnings at FDA / EMA, and finally stitch one trustworthy paragraph together across forty browser tabs. CiteMine takes over the reading. The judgement stays yours.

---

## One question, from finding the evidence to understanding the field

The sidebar has three entries — **Quick Search**, **Deep Research**, **Library** — plus settings. Here is one research session, in order.

### 01 Ask a question, get a sourced answer in seconds

Ask directly in Quick Search, for example "How high is oral PROTAC bioavailability in general, and what oral exposure data exist for ARV-110 and ARV-471 preclinically and clinically?" Your library alone takes about 20 seconds, online retrieval about a minute: evidence is listed first, then the answer streams in, and every superscript in it points at a passage on the right. The hybrid search below took 1 m 23 s and pulled 55 passages from 36 papers.

<div align="center">
  <img src="./assets/quick-search.png" alt="CiteMine Quick Search" width="800">
</div>

### 02 See which passage each claim came from

Click a superscript and you land on the passage, with the paper's abstract folded in above it. Each piece of evidence is tagged with its study design, its population and which part of the question it answers. When you don't want the AI's conclusions, switch to **evidence only**: passages grouped by the facets of your question, each with one line on why it is relevant, and the judgement left to you. When the evidence is a table, the relevant data rows are shown together with the table's header. The evidence pane also filters for "research gap / limitation / future work" sentences.

The shot below is from another field — "How interface modification between a lithium-metal anode and a sulfide solid electrolyte affects critical current density", searched against the local library, 63 passages:

<div align="center">
  <img src="./assets/list-only.png" alt="CiteMine evidence-only search" width="800">
</div>

### 03 Beyond papers: trial registries and regulatory records

What a paper reports and what the registry, the label and the adverse-event reports say do not always agree. CiteMine puts ClinicalTrials.gov, EU CTIS, FDA labels (SPL), FAERS, EMA and 18 databases in all alongside the papers in one answer, and database citations carry a reproducible official query and a version date.

### 04 Understand a field: Deep Research

Give Deep Research a topic, and write the language, the emphasis and whether you want comparison tables straight into the question. Several agents search, ingest and review thousands of passages before writing; 40 minutes to 2 hours, running in the background with nothing to watch. Its value is not "writing the review for you" but "reading the literature for you": with that map in hand you go read the key papers closely, reason across fields, and form your own research ideas.

<div align="center">
  <img src="./assets/deep-research.png" alt="CiteMine Deep Research report" width="800">
  <p><em>A pharmacy topic: oral druggability of PROTACs, written after reviewing 1,242 passages</em></p>
  <br>
  <img src="./assets/deep-research-materials.png" alt="CiteMine Deep Research report in materials science" width="800">
  <p><em>The same pipeline in materials science: interface stabilization in solid-state lithium-metal batteries, 1,437 passages reviewed</em></p>
  <br>
  <img src="./assets/deep-research-timeline.png" alt="CiteMine Deep Research timeline" width="800">
  <p><em>Which question each researcher was given, which tools it called, how many papers it ingested, how much time and money it spent — all in the timeline</em></p>
</div>

### 05 Keep going

- 💬 **Follow-ups**: ask on top of any answer, report or evidence card; when local evidence runs short it searches online, downloads new papers and ingests them.
- 📌 **`@` a paper by name**: all three input boxes take `@` for papers in your library. Quick Search always includes its passages; Deep Research reads it first.

  <img src="./assets/mention.png" alt="CiteMine @ paper citations" width="800">

- 📤 **Export**: reports to Word / Markdown, references to RIS / BibTeX, or written back to Zotero.

### You only decide what you are in a position to decide

What is exposed: Quick Search's source (library / hybrid / online), output mode (generate an answer / evidence only), search scope, and literature preference (balanced / classics first / recent first); and in settings, your models, which sources are on, and the Zotero connection. How many passages the answer reads, how many passages per paper, how many papers to download, the thresholds for sentence labels, how many judging calls run at once — those are not yours to tune, because you have nothing to tune them against. They are set from measurements ([threshold acceptance](plans/2026-11-14-discourse-classifier-retrain.md), [latency tuning](reports/2026-11-08-quick-search-latency-tuning.md), [the retrieval regression set](reports/2026-11-15-retrieval-regression-rebuild.md)).

---

## See it in action

Two real Deep Research reports, as produced, with no human editing. Both questions were asked in Chinese, so the reports are in Chinese; the excerpts below are translated.

### Example 1: oral druggability of PROTACs (pharmacy, 2026-11-20)

> **Topic**: "Development path and outlook for strategies to optimize the oral druggability of PROTACs"

- **Structure**: 8 sections + data and evidence availability (the demand and its contradiction → the bRo5 property budget → first-generation CRBN degraders and the truth about dose → second-generation local modification → third-generation conformational guidance → fourth-generation formulation and modality substitution → clinical validation → synthesis and outlook)
- **Citations**: 65 (63 papers + 2 database records: one ClinicalTrials.gov trial, one FDA label), reviewing 1,242 passages drawn from 177 candidate papers
- **Cost**: 29 agents, 48 minutes, $1.57 in API spend
- **It adjudicates conflicting evidence and explains why the two sides disagree**:

> **Why ETR carries opposite signs at two companies.** ETR (the ratio of EPSA to TPSA) reads as how much polarity is shielded; the lower the ratio, the stronger the shielding. The originating company published a tiered guideline: the more polar the compound, the lower the ETR needed for absorption… An independent test points the other way: across roughly 1,500 internal and tool degraders, low ETR did not correspond to high absorption, and if anything a higher ETR did better, while every compound with a low ETR absorbed poorly [6]. … Both sides attribute the disagreement to dataset composition: the originating company's sample is dominated by highly polar molecules, while a company that has followed its own guideline for years rarely synthesizes anything above a TPSA of 180 Å² any more [6]. That explains the reversal, and it also means any ETR threshold is a conditional result inside a particular polarity range, and may not survive a change of compound library.

Paper citations carry a DOI; database records carry the registry number, phase, recruitment status, whether results were posted, and the access date; an FDA label adds its SPL set, application number, effective date and version:

```
[1]  Andy Pike et al. "Optimising proteolysis-targeting chimeras (PROTACs) for oral drug
     delivery: a drug metabolism and pharmacokinetics perspective." Drug Discovery Today,
     2020. DOI: 10.1016/j.drudis.2020.07.013
[13] ClinicalTrials.gov. "A Study to Learn About a New Medicine Called Vepdegestrant
     (ARV-471, PF-07850327) in People Who Have Advanced Metastatic Breast Cancer."
     NCT05654623. Phase 3; Active, not recruiting. Results posted. Accessed 2026-11-21.
[14] U.S. Food and Drug Administration labeling record. "VEPPANU Structured Product Label."
     SPL set 484e21ba-…  Application NDA219835. Effective 20260612. Version 1.
     Accessed 2026-11-21.
```

### Example 2: interface stabilization in solid-state lithium-metal batteries (materials science, 2026-11-19)

> **Topic**: "Development path and outlook for solid electrolytes and interface stabilization in solid-state lithium-metal batteries"

- **Structure**: 10 sections + data and evidence availability (the ceiling of liquid electrolytes → functional coordinates and family baselines → the structural origins of ion transport → the criterion for interface stability → anode interface failure modes → dendrite mechanics and the measurement problem → cathode interface and cell-level translation → intrinsic safety and experimental scatter → manufacturability → discussion and outlook)
- **Citations**: 95, all of them papers — this topic has no regulatory database to cross-check against, so cross-source checking falls back to the literature itself
- **Cost**: 24 agents, 45 minutes, $1.06 in API spend, reviewing 1,437 passages drawn from 180 candidate papers
- **It does not flatten a non-monotonic result**:

> The protective effect of densification likewise holds only within zones. Between 81.8% and 95.3% relative density, densification actually shortens the time to short circuit, because the porosity degrades from a connected network into isolated pores, and within the connected regime smaller pores take less volume to fill and so fail sooner; only above 95.3% does short circuiting give way to lithium depletion [66]. Spark plasma sintering took Li₆PS₅Cl to 99%, raising the critical current by an order of magnitude with no dendrite cracking at 9 mA cm⁻² [67], yet the same model shows densification simultaneously narrows the cracks and widens the pore spacing, both of which push the threshold down, offset only by the shorter cracks and smaller pores [67]. The two narratives converge only above about 95%.

The "data and evidence availability" section at the end states which databases it failed to reach, instead of letting the reader assume full coverage:

```
- Database search gaps: most bioRxiv searches hit provider failures, a few returned no
  matches. Most arXiv and PubMed queries also hit provider failures, with usable results
  covering only a few queries, so these two sources contributed little to the conclusions.
```

It also states its own limits. The last sentence of its abstract reads: "Most of these quantitative conclusions come from a single group's successive work and lack cross-laboratory replication; they should be read as existence proofs."

---

## Works with what you already use

- 📁 **Zotero**: import your existing library, and write ingested papers and references back to Zotero; you can also upload local PDFs. A paper is stored once and can belong to several libraries at the same time.
- 🔐 **Your institutional access**: full text goes first through publisher HTML and Open Access PDFs. With an institutional subscription, install the [browser connector](../extensions/citemine-connector) and full text is downloaded using the session already signed in to your browser — cookies never leave it.
- 🤖 **Claude Code, Cursor and other AI assistants**: a built-in MCP server with 22 tools lets your assistant search your local library, search academic sources online, and look up FDA labels and clinical trials:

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

The MCP server is a thin client of the daemon and shares the same library as the interface; `command` points at the citemine executable, which ships in the [standalone CLI package](#other-ways-to-run-it).

### Supported data sources

| Category | Sources |
| :--- | :--- |
| 📚 **Academic literature** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **Trial registries** | ClinicalTrials.gov · EU CTIS · EU CTR · Japan jRCT |
| ⚖️ **Drug regulation** | openFDA labels (SPL) + FAERS pharmacovigilance · Drugs@FDA · EMA · EU medicines register · PMDA · RxNorm |
| 🧬 **Molecules and omics** | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |

---

## What happens underneath

| What you see | What happens underneath |
| :--- | :--- |
| Click a superscript in the answer and land on that passage, with the paper's abstract folded above it | The retrieval unit is a body passage, not a whole abstract; the local PDF engine reads a PDF into passages that keep their sections; an evidence classifier keeps reference lists, copyright notices and funding acknowledgements out |
| Doses and adverse-event rates come out right | A table model fine-tuned on PubTables-v2 (median cell F1 0.970 on 600 fresh papers); glyph recovery reads "25 mg ml21" back as "25 μg ml⁻¹" |
| One click filters the evidence pane for research gaps, limitations and future work | A local BiomedBERT labels every sentence by function; thresholds set on in-library samples and accepted on a separate batch of papers (precision 0.88–0.91) |
| One long paper never fills the results, and classics and recent work both appear | At most two passages per paper; online candidates get download slots by rank, and classics co-cited by many candidates come in through a separate path |
| Evidence arrives first; the answer does not wait for the judging | The answer generates from the top 60 passages directly, while per-passage judging runs over the whole list in the background |
| One question comes back as a review | Coordinator → Researcher → Evaluator → Writer → Reviewer, multiple agents reviewing thousands of passages before writing |

How good the evidence is depends on whether every layer read the literature correctly: from a single glyph in a PDF, to one cell of a table, to which few dozen passages the model gets to read. The pieces below were built specifically for research literature. All numbers come from measurement reports in this repository; follow the links for method and limitations.

<details>
<summary><b>⚡ docext: a native local PDF engine</b></summary>

[`@citemine/docext`](../packages/docext) is our own C++ native addon. It turns a PDF into structured text with sections, tables and captions, entirely on your machine — the file never leaves it.

- **Pipeline**: MuPDF rendering and text layer → PP-DocLayoutV3 layout detection (25 region classes, ONNX Runtime: CoreML / DirectML / CPU) → TATR table structure recognition (NCNN: Metal / Vulkan / CPU) → paragraph splitting and assembly.
- **Speed**: 126 ms per page on an Apple M5 (6 papers, 156 pages, warm), 8.4 s for a 66-page paper. Pages are pipelined and the compiled layout model is cached. Measured before the fine-tuned table model shipped; the new model adds about 30 ms per table. [Report](reports/2026-11-08-local-extraction-speedup-candidates.md)

</details>

<details>
<summary><b>📊 Table recovery: a table model fine-tuned on PubTables-v2</b></summary>

Adverse-event rates and subgroup results live almost exclusively in tables. CiteMine fine-tunes the TATR table structure model on PubTables-v2 and de-duplicates overlapping header boxes.

- 300 PMC papers, 556 tables with the JATS source as ground truth: median cell adjacency F1 **0.936 → 0.964**, tables at F1 ≥ 0.9 rising from 55.4% to **61.4%**, header row recall 89.6% → **98.0%**.
- On 600 further papers (1,443 tables), median F1 0.950 → **0.970**. Known limitation: cells with line breaks are split into extra rows slightly more often. [Report](reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md)

</details>

<details>
<summary><b>🔤 Glyph recovery: reading mojibake back into real characters</b></summary>

Some PDFs look fine while their text layer is wrong: the font puts symbols on ASCII code points and supplies no mapping, so "≥1.0 × 10⁹/L" is read as "$1.0 3 10⁹/L" and "25 μg ml⁻¹" as "25 mg ml21". Get a dose or a unit wrong and the evidence is worthless.

- **Two layers of repair**: first rules over glyph outline fingerprints, glyph names and Symbol encoding tables; whatever the rules cannot fix goes to a 1.2M-parameter CNN that recognizes the character from its outline (2,482 classes). When it is unsure it declines rather than guesses.
- **Results**: trained on 48,519 PMC papers with JATS and tested on a held-out set. In papers with no font mapping at all, 0 of 1,445 reviewed glyph outlines were misread; for scattered missing glyphs the error rate is 0.081%; no digit was misread. [Report](reports/2026-11-10-glyph-classifier-comparison.md)

</details>

<details>
<summary><b>🧹 Evidence classifier: which text counts as evidence</b></summary>

Reference lists, copyright notices, author details and funding acknowledgements crowd out real evidence when they reach the results. A local n-gram plus structural-feature classifier (about 0.7 MB, 0.2 ms per passage) decides whether a passage is evidence, replacing the earlier regex rules; text the layout model already tagged as references or marginalia during extraction is dropped outright.

- On a labelled set kept out of training: **0.79%** of evidence wrongly dropped, **91.7%** of non-evidence caught, against 4.97% and 47.4% for the regex rules. The set holds 205 human labels, the rest from an LLM. [Study](research/2026-11-10-evidence-classifier-research.md)

</details>

<details>
<summary><b>🧭 Discourse sentence classifier: find gaps and limitations at a glance</b></summary>

A BiomedBERT model (INT8 quantized, about 110 MB) labels every sentence by function on your CPU — background, research gap, objective, method, result, limitation, future work and so on — at roughly 55 sentences a second, in the background, yielding to Quick Search.

- The evidence pane filters by "research gap / limitation / future work", and the source drawer highlights those sentences.
- Sampled precision for those three classes on a separate batch of in-library papers is **0.91 / 0.91 / 0.88** (100 sentences each, LLM-labelled, not hand-checked). [Design and acceptance](plans/2026-11-14-discourse-classifier-retrain.md)

</details>

<details>
<summary><b>🔍 Retrieval and evidence orchestration</b></summary>

```
question → planner (core entities, cross-language and synonym rewriting)
         → hybrid retrieval (FTS5 keywords: AND / OR / entity-only ‖ LanceDB vector search)
         → RRF fusion → evidence classifier filtering, de-duplication → reranker scoring
           (at most 2 passages per paper, top 100 listed)
         → answer streams from the top 60 passages ‖ per-passage judging in the background
           (study type, population, angle on the question, source row for a table)
         → SSE pushes evidence cards, judgements filled in as they land
```

- **Breadth first**: at most 2 passages per paper and 100 in the list, so one long paper cannot fill the results.
- **The answer does not wait for the judging**: it starts from the top 60 passages (configurable); evidence the answer did not read is folded in the interface.
- **Online retrieval allocates slots by rank**: candidates from every source are de-duplicated and ranked together, and download and ingest slots are handed out by rank, so a paper that finishes downloading first cannot displace one ranked above it. Classics co-cited by many candidates come in through a separate path; papers below the download cut but still on topic are listed by abstract, and are read too when the answer's budget is not used up.
- **Papers named with `@`**: recalled across libraries, always placed in the evidence list, always read by the answer.

</details>

---

## Quick start

The goal: **get your first sourced piece of evidence**. You need a machine from the table below and an API key for a model service (we suggest [SiliconFlow](https://cloud.siliconflow.cn) — one key covers the LLM, embeddings and reranking). You do not need an existing library, you do not need Zotero, and you never open a terminal.

| System | Installer | Architecture | Acceleration |
| :--- | :--- | :--- | :--- |
| **macOS** | `.dmg` | Apple Silicon (Intel not supported yet) | CoreML / Metal |
| **Windows** | `.exe` (installer) | Windows 10 / 11 x64 | DirectML |
| **Linux** | `.AppImage` | x64 | CPU or Vulkan |

**1. Install.** Download the installer for your system from [Releases](https://github.com/corvo007/Citemine/releases). The builds are not signed or notarized yet, so the first launch is blocked once:

- **macOS**: drag it into Applications and double-click; after Gatekeeper blocks it, go to System Settings → Privacy & Security and click "Open Anyway".
- **Windows**: SmartScreen shows "Windows protected your PC" — click "More info → Run anyway", then follow the installer.
- **Linux**: tick "Allow executing file as program" in the file's properties. If double-clicking does nothing, `libfuse2` is usually missing; on Ubuntu 24.04 install `libfuse2t64`.

**2. Enter a key.** The first launch opens the onboarding page: pick a provider, paste the key, save, and you are ready. You can switch later in settings to DeepSeek, OpenAI, Claude, Gemini, OpenRouter or a local Ollama / vLLM; planning, answering, reviewing and the other roles can each use a different model.

> The first launch initializes the local PDF extraction models, which can take half a minute on a slower machine; after that it starts in a second or two.

**3. Ask your first question.** In Quick Search pick "online" and ask a specific question in a field you know. Once the evidence is listed, click a superscript in the answer and **confirm that the right-hand pane jumps to that passage** — that means it works.

---

## FAQ

<details>
<summary><b>How is this different from Elicit, Consensus or ChatGPT Deep Research?</b></summary>

| | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Passage-level full-text retrieval (body, tables, captions, not just abstracts) | ✅ | ❌ | ✅ | ❌ | ❌ |
| Uses your institutional subscription for paywalled full text | ✅ | ❌ | ❌ | ❌ | ❌ |
| Papers × clinical trials × FDA labels / FAERS / EMA cross-checking | ✅ | ❌ | ❌ | ❌ | ❌ |
| Library and indexes stay on your machine | ✅ | ❌ | ❌ | ❌ | ❌ |
| Open source and self-hostable (AGPL-3.0) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Bring your own models (DeepSeek / Claude / GPT / local vLLM / Ollama) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Unlimited Deep Research runs (you pay API usage, no monthly fee) | ✅ | ❌ | ❌ | ❌ | ❌ |

Why passage-level retrieval matters: efficacy rates, adverse-reaction rates, secondary endpoints and subgroup data usually appear only in Results and in tables. Taking the body passage as the retrieval unit improves mean average precision by up to 47% over searching abstracts alone[¹](#ref-lin2009).

<sub id="ref-lin2009">¹ Lin J. [Is searching full text more effective than searching abstracts?](https://doi.org/10.1186/1471-2105-10-46) *BMC Bioinformatics* 2009;10:46. · Comparison based on each product's publicly documented features as of October 2026.</sub>

</details>

<details>
<summary><b>Does my data leave my machine?</b></summary>

Your library, PDFs, vector indexes and search history stay local, and PDFs are parsed locally by default. What does go out:

- **To the model service you configured**: your question and the passages selected for it (answers and reviews), and paper passages (embedded at ingest, reranked at search time). Nothing leaves the machine if you point all of it at a local Ollama / vLLM.
- **To academic sources and databases**: search terms, and the requests that download papers.
- **Only if you turn it on yourself**: cloud OCR (MinerU, PaddleOCR and so on, off by default) receives the PDF.

Downloads that use your institutional subscription go through your own browser, and cookies never leave it.

</details>

<details>
<summary><b>What does it cost?</b></summary>

The software itself is free and open source. The spend is on the model API you configure: the two Deep Research reports above cost $1.57 and $1.06, and a single Quick Search is far below that. It varies with your choice of models and the size of the topic.

</details>

<details>
<summary><b>Does it replace Zotero?</b></summary>

No. CiteMine is not a PDF reader or a reference manager; it does retrieval and synthesis over your literature. Import your Zotero library, write ingested papers and references back to it, and keep managing citations in Zotero.

</details>

<details>
<summary><b>Why no paper feed, author profiles, citation graphs or AI single-paper reading?</b></summary>

Those are left out deliberately. CiteMine's job is to find the right evidence and read it correctly; other tools already do those things well.

</details>

---

## Other ways to run it

Beyond the desktop app, the same backend also runs like this.

### Command line and MCP (no interface)

The standalone CLI package (no Node install needed) suits lab servers, headless Linux, or simply wiring CiteMine into Claude Code / Cursor:

```bash
export CITEMINE_API_KEY=sk-...    # or fill it in later on the settings page
./citemine serve --daemon         # start the service, then open http://127.0.0.1:3000
```

Queries work straight from the command line:

```bash
./citemine search "How high is oral PROTAC bioavailability, and what rat oral exposure data exist for ARV-471?"
./citemine dr "Development path and outlook for solid electrolytes and interface stabilization in solid-state lithium-metal batteries"
```

The desktop app embeds the same backend; for the MCP setup see [Works with what you already use](#works-with-what-you-already-use) above.

### Docker (Linux amd64)

For a lab server, a NAS or a remote host:

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
docker compose up -d --build
```

Open `http://127.0.0.1:3000` and enter the API key on the onboarding page. Library data lives in a Docker named volume and survives `docker compose down`.

> ⚠️ This is a single-user design with no authentication. If you run it manually with `docker run`, bind it to the loopback interface with `-p 127.0.0.1:3000:3000` and do not expose it to the internet. See [distribution and runtime settings](plans/2026-10-27-docker-distribution-and-runtime-settings.md).

---

## Local development

**Prerequisites**: Node.js 24, yarn 1, Git LFS

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
yarn setup                        # install frontend and backend dependencies

yarn dev                          # run both (http://localhost:5173)
yarn dev:frontend                 # Vite frontend only
yarn dev:backend                  # Hono backend API only (http://127.0.0.1:3000)
```

Desktop:

```bash
yarn setup:desktop                # install desktop shell dependencies
yarn build:sea && yarn dev:desktop # build and launch the desktop debug shell
yarn build:desktop                # package an installer for this platform (DMG / NSIS / AppImage)
```

Build and checks:

```bash
yarn build                        # build frontend and backend (into dist/)
yarn build:sea                    # Node-free SEA release (into release-sea/)
yarn build:portable               # portable release (into release/)
yarn build:docker                 # build the Docker image
yarn typecheck                    # strict TypeScript checking
yarn lint                         # ESLint
yarn test:frontend                # frontend unit tests
```

See [`CLAUDE.md`](../CLAUDE.md) for coding conventions and the "where to find what" table.

---

## Contributing

- 🐛 [Open an issue](https://github.com/corvo007/Citemine/issues): bugs, retrieval quality problems, databases you want connected
- 💡 [Open a pull request](https://github.com/corvo007/Citemine/pulls)
- ⭐ If CiteMine helps your research, star it so more researchers find it

## Acknowledgements

[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [ncnn](https://github.com/Tencent/ncnn) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

With thanks to the institutions and public bodies that provide open data interfaces: NCBI / NLM, FDA, EMA, EMBL-EBI, Semantic Scholar, OpenAlex, CrossRef.

---

Licensed under [AGPL-3.0](../LICENSE). Portions of the browser connector derive from Zotero Connectors (also AGPL-3.0) — see [`COPYING`](../extensions/citemine-connector/COPYING).

<div align="center">
  <sub>Made for researchers who demand proof, not just answers.</sub>
</div>

---

<details>
<summary>🔍 Keywords</summary>

**English**: `AI literature search` · `deep research` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `PDF table extraction` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `PDF表格提取` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

</details>
