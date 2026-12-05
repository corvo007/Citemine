<div align="center">
  <img src="./website/public/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>Search into body text and tables. Trace every sentence to its source.</strong></p>
  <p>Abstracts rarely carry doses, conditions, or result tables.<br>CiteMine is an open-source local literature search and Deep Research engine uniting your library, institutional subscriptions, and 24 academic and domain sources, with every figure linked to its exact passage and table header.</p>

  <p>
    <a href="https://github.com/corvo007/Citemine/releases"><b>📥 Download Desktop</b></a> ·
    <a href="#quick-start">🚀 Quick start</a> ·
    <a href="#sample-reviews">📄 Sample reviews</a> ·
    <a href="#integrates-with-your-research-stack">🤖 MCP server</a> ·
    <a href="#faq">❓ FAQ</a> ·
    <a href="./README.md">🌐 中文</a>
  </p>

  <p>
    <a href="https://github.com/corvo007/Citemine/stargazers"><img src="https://img.shields.io/github/stars/corvo007/Citemine?style=for-the-badge&logo=github&color=E3B341&labelColor=181817" alt="GitHub Stars"></a>
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-5F5D57?style=for-the-badge&labelColor=181817" alt="Platform">
    <img src="https://img.shields.io/badge/Data_Sources-24-1D56D8?style=for-the-badge&labelColor=181817" alt="24 Data Sources">
    <img src="https://img.shields.io/badge/MCP-22_Tools-1D56D8?style=for-the-badge&labelColor=181817" alt="MCP 22 Tools">
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-2E7D32?style=for-the-badge&labelColor=181817" alt="License AGPL-3.0"></a>
  </p>

  <br>

  <img src="./website/public/screenshots/en/quick-search.png" alt="CiteMine Quick Search showing cited answer on the left and source passages with table headers on the right" width="880">
  <p><sub>Quick Search: click any inline citation on the left to inspect the exact source passage, page number, and table header on the right (hybrid search in 1m 23s, 55 passages from 36 papers)</sub></p>

  <p>If CiteMine helps your literature verification or review work, consider starring the repository above.</p>
</div>

---

## Why body text and tables matter

Quantitative outcomes, experimental parameters, and subgroup results live primarily in Methods, Results, and tables. Searching abstracts misses decisive numbers, while generic PDF extractors routinely corrupt multi-column tables and scientific symbols.

| Dimension | Measured evidence |
| :--- | :--- |
| **Passage-level retrieval precision** | In the TREC Genomics benchmark, paragraph-level retrieval achieved **47% higher MAP** than searching abstracts alone (Lin, *BMC Bioinformatics* 2009). In the PROTAC query below, the 94-word abstract of Apprato 2024 (*Drug Discov Today*) contains zero bioavailability figures; all 55 measured compounds appear only in the body text and results. |
| **Local offline table recovery** | A built-in offline PDF engine recovers structured tables at **0.970 cell F1** across 1,443 real paper tables (600 papers), displaying matched data rows together with their full headers. |
| **Scientific glyph repair** | Extraction repairs corrupted Greek letters, superscripts, and negative exponents on-device — restoring common misparses such as `25 mg ml21` back to `25 μg ml⁻¹` to prevent 1,000× dose errors. |
| **Discourse-level tagging** | Ingestion tags **Research gap**, **Limitation**, and **Future work** sentences (**0.88–0.91** measured precision) for one-click filtering in Evidence-only mode. |

---

## Core capabilities

| | |
| :--- | :--- |
| **Body-text and table retrieval** | Search directly across Methods, Results, and complete data tables. Click any citation superscript to inspect its exact passage, page number, and table header, or switch to Evidence only to filter research gaps and limitations directly. |
| **Institutional full text & 24 sources** | Pair the [browser connector](./extensions/citemine-connector) to retrieve paywalled articles locally through your signed-in institutional session, and cross-check biomedical queries against ClinicalTrials.gov, EU CTIS, FDA / EMA drug labels, and FAERS records. |
| **Publication-grade layout & research notes** | Deep Research produces structured reviews with mechanism/quadrant diagrams, cross-study comparison tables, and collapsible methodology Boxes — alongside every agent's stage research notes and per-section peer-review revisions, including uncited candidates. |
| **Uncapped BYOK & 22 MCP tools** | Pay only your own API usage with no run caps across hosted or local vLLM servers; 22 built-in MCP tools plug body-text, table, and regulatory retrieval directly into Claude Code, Cursor, and Codex. |

---

## Workflow overview

### 01 Quick Search: recover numbers missing from abstracts, verified to the paragraph

Ask a concrete question — for example, "How high is oral PROTAC bioavailability in general, and what are the preclinical and clinical oral exposure data for ARV-110 and ARV-471?" Local library search finishes in ~20 seconds and hybrid online search in ~1 minute. Ranked passages appear on the right first, followed by a cited answer on the left.

In the opening sentence from the Quick Search screenshot above, every figure links directly to its verbatim passage:

- `[5]` **Schade 2024** (*J Med Chem*): among 1,806 rat-tested PROTACs, only **15%** reached oral bioavailability F ≥ 25%.
- `[16]` **Apprato 2024** (*Drug Discov Today*): the 94-word abstract reports zero bioavailability numbers; the body text details 55 compounds (20 with rodent F ≤ 5%, CRBN degraders reaching up to **89%**, many in the 20–40% bin).
- `[11]` **Pike 2020** (*Drug Discov Today*): roughly one third of AstraZeneca projects achieved mouse F > 30%, compared with two thirds for conventional small molecules.

### 02 Evidence only: filter passages, tables, and research gaps directly

Each passage is annotated with its study design, population, and question dimension. Switch to **Evidence only** to browse ranked passages and relevance notes grouped by dimension without AI synthesis. Table matches retain their full headers, and discourse filters isolate **Research gap**, **Limitation**, and **Future work** sentences in one click.

The screenshot below shows a local-library query in materials chemistry — "How much do artificial interlayers or alloying improve critical current density between Li metal anodes and sulfide solid electrolytes?" (63 passages):

<div align="center">
  <img src="./website/public/screenshots/en/list-only.png" alt="CiteMine evidence-only search view" width="800">
</div>

### 03 Clinical trial and regulatory cross-checks

For pharmaceutical and biomedical topics, CiteMine cross-checks 17 domain databases — including ClinicalTrials.gov, EU CTIS, FDA labels (SPL), openFDA FAERS, and EMA — alongside journal articles in a single synthesis, citing official identifiers and effective dates.

### 04 Deep Research: publication-grade figures & Boxes plus full research notes

State your topic in Deep Research (output language, scope, and comparison tables can be included directly in the prompt). Multiple agents run in the background for ~45 minutes, auditing over a thousand full-text passages into a cited multi-chapter review that separates conflicting experimental conditions and parameter regimes (~`$1–$1.6` per review).

Unlike black-box Deep Research tools that return walls of plain prose, CiteMine pairs **publication-grade review anatomy** with a **complete intermediate audit trail**:

- **Diagrams, structured evidence tables, and methodology Boxes**: reviews embed mechanism flowcharts, failure-regime quadrant charts, evolution timelines, multi-column cross-study comparison tables, and collapsible methodology Boxes (`Box 1` / `专栏 1`) clarifying metric comparability and conversion boundaries. Every `[n]` superscript inside tables and Boxes links back to the source, and `.docx` export preserves layout.
- **Stage research notes**: read the coordinator's field survey and decomposition, every researcher's sub-question handoff, round-by-round evidence-gap evaluations, and the independent reviewer's verdict. Source badges inside notes open the underlying passage — including **papers reviewed during research but excluded from the final report**.
- **Section writing notes & peer-review revisions**: open any chapter's **Writing notes** to inspect its intent, handoff summary, and every independent review finding alongside its verified disposition (`Revised` / `Accepted` / `Rejected`). In the PROTAC sample, the reviewer caught a premature QTc class-effect claim and a rat-vs-human conflation on Veber's rule, prompting source-verified revisions.
- **Complete execution timeline**: logs every query, database lookup, newly ingested paper count, duration, and live API spend.

<div align="center">
  <img src="./website/public/screenshots/en/deep-research-diagram.png" alt="CiteMine Deep Research quadrant diagram of stack pressure versus current density failure regimes" width="800">
  <p><em>Embedded diagrams: quadrant chart of stack-pressure vs. current-density failure regimes with cited figure caption (Solid-State Battery sample · $1.06)</em></p>
  <br>
  <img src="./website/public/screenshots/en/deep-research-callout.png" alt="CiteMine Deep Research methodology callout Box and section Writing notes button" width="800">
  <p><em>Methodology Boxes & section Writing notes: collapsible Box clarifying cross-study comparability, paired with each section's Writing notes drawer</em></p>
  <br>
  <img src="./website/public/screenshots/en/deep-research-table.png" alt="CiteMine Deep Research six-column comparison table of Ro5, bRo5, and clinical PROTAC oral property envelopes" width="800">
  <p><em>Cross-study evidence tables: six-column comparison of Ro5/Veber, bRo5, PROTAC-DB, and pharma oral envelopes with cited notes (PROTAC sample · $1.57)</em></p>
  <br>
  <img src="./website/public/screenshots/en/deep-research-notes.png" alt="CiteMine Deep Research notes showing coordinator survey, researcher handoffs, and clickable source badges" width="800">
  <p><em>Research notes view: 19 auditable stage handoff notes with clickable source verification, including uncited candidates</em></p>
</div>

### 05 Follow-ups, `@` paper pinning, and export

- 💬 **Follow-ups**: drill down from any answer, review, or evidence card; when local passages are insufficient, CiteMine searches online and ingests additional papers automatically.
- 📌 **`@` paper pinning**: pin specific papers from your library in Quick Search, follow-ups, or Deep Research — Quick Search guarantees their passages in context, and Deep Research prioritizes reading them in full.

  <img src="./website/public/screenshots/en/mention.png" alt="CiteMine @ paper citation dropdown" width="800">

- 📤 **Export & sync**: copy or export reviews to Word (`.docx`), export references to RIS / BibTeX, or write newly discovered citations directly back to Zotero.

---

## Sample reviews

Excerpts from two unedited Deep Research reviews (full interactive reviews with clickable citations are available on the documentation site).

### Example 1: Oral Bioavailability Optimization Strategies for PROTAC Degraders (Pharmacology · Clinical & Regulatory)

- **Scope & measured cost**: 9 sections · 77 citations (incl. ClinicalTrials.gov `NCT05654623`, `NCT05006716` & FDA label `NDA219835`) · 5 tables · 2 diagrams · 2 methodology Boxes · 19 research notes · 13 review revisions · ~48 min · `$1.57`
- **Adjudicating conflicting evidence by isolating dataset composition**:

> Evidence for polarity reduction as a design principle is therefore split down the middle. On the purely computational comPASS side, ensemble-averaged radius of gyration is the dominant contributor to absorption, while standalone polarity or size descriptors perform close to random [40]; ROC discrimination remains only moderate, experimentally augmented ePASS is strongest, BBI is weak in mice, and ETR exhibits virtually no discriminative power as a standalone predictor [40]. … At the origin of the polarity-reduction rationale, the authors of ETR reported that in the high-TPSA regime only compounds achieving stronger polarity reduction retain acceptable permeability and absorption, leading them to position ETR as an actionable design metric [55]. An independent evaluation of ~1,500 compounds yielded the opposite direction: no relationship between low ETR and high absorption emerged; instead, ETR values >0.8 appeared favourable, and molecules exhibiting the strongest polarity reduction were uniformly poorly absorbed [8]. Both groups attribute the divergence to dataset composition: one collection is dominated by highly polar compounds, whereas the other, following sustained enforcement of oral design criteria, retains very few molecules with TPSA >180 Å², leaving no space for the payoff of polarity reduction to manifest [8]. The verdict therefore rests at this level: polarity reduction is mechanistically grounded chemistry, and whether its benefit becomes visible depends on how many highly polar molecules remain in the collection.

Paper citations carry DOIs, trial records carry NCT IDs, phases, status, enrollment, and posted-results flags, and FDA labels carry application numbers and effective dates:

```text
[1]  Andy Pike et al. "Optimising proteolysis-targeting chimeras (PROTACs) for oral drug
     delivery: a drug metabolism and pharmacokinetics perspective." Drug Discovery Today,
     2020 (Q1). DOI: 10.1016/j.drudis.2020.07.013
[9]  ClinicalTrials.gov. "A Study to Learn About a New Medicine Called Vepdegestrant
     (ARV-471, PF-07850327) in People Who Have Advanced Metastatic Breast Cancer."
     NCT05654623 · Phase 3 · Active, not recruiting · N = 624 · Results posted
[67] FDA Structured Product Label. VEPPANU (VEPDEGESTRANT).
     Application NDA219835 · Rigel Pharmaceuticals, Inc. · Effective 2026-06-12
```

### Example 2: Solid Electrolytes and Interface Stabilization in Solid-State Lithium Metal Batteries (Materials Chemistry)

- **Scope & measured cost**: 9 sections · 112 citations · 3 tables · 2 diagrams · 2 methodology Boxes · 10 research notes · 15 review revisions · ~45 min · `$1.06`
- **Separating opposing conclusions by physical regime**:

> Densification, too, is protective only within a specific regime. In the low-density regime where the pore network still percolates between both electrodes, increasing relative density shrinks the pore volume available to accommodate lithium, causing short-circuiting to occur faster [81]. At the high-density end, however, the benefit is substantial: raising the relative density of Li₆PS₅Cl from 83% to 99% via spark plasma sintering increases the critical plating current from 1 to 10 mA cm⁻² [79]. Yet the same microstructural analysis reveals that densification simultaneously decreases pore size, lowers pore number density, and shortens and narrows microcracks; whereas smaller pores raise the critical threshold, fewer pores lower it, with the former effect dominating experimentally [79]. These two findings do not contradict each other: they occupy distinct density regimes and converge only once the pore network ceases to percolate [81][79].

---

## Integrates with your research stack

- 📁 **Zotero sync & write-back**: import and incrementally sync your existing library, write newly discovered citations back, or copy and export to Word (`.docx`), RIS, and BibTeX. Each paper is stored once globally and can belong to multiple libraries.
- 🔐 **Institutional browser connector**: pair the [Edge / Chrome extension](./extensions/citemine-connector) in Settings to retrieve paywalled PDFs through your signed-in institutional browser session.
- 🤖 **Claude Code / Cursor / Codex (MCP)**: **22 built-in MCP tools** equip external AI coding and research assistants with local body-text and table retrieval, institutional full-text ingestion, and clinical/regulatory database queries:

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

Once connected, try asking your assistant directly:
- "Search my CiteMine library for body-text passages and table figures on oral PROTAC bioavailability, citing page numbers."
- "Cross-check Phase 3 ClinicalTrials.gov records and the FDA prescribing label for vepdegestrant."
- "Find recent papers on Li₆PS₅Cl densification and critical current density, ingest full texts via the paired browser connector, and build a cited comparison table."

The MCP server shares the same local library and daemon as the desktop app; `command` points to the `citemine` executable shipped in the [standalone CLI package](#other-ways-to-run-it).

### Built-in data sources (24)

| Category | Sources |
| :--- | :--- |
| 📚 **Academic literature** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **Trial registries** | ClinicalTrials.gov · EU CTIS · EU CTR · Japan jRCT |
| ⚖️ **Drug regulation** | openFDA labels (SPL) + FAERS pharmacovigilance · Drugs@FDA · EMA · EU medicines register · PMDA · RxNorm |
| 🧬 **Molecules and omics** | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |

---

## Quick start

Three steps to your first sourced answer: **Install the app → Configure an API key → Run your first search**.

| System | Installer | Architecture | Local acceleration |
| :--- | :--- | :--- | :--- |
| **macOS** | `.dmg` | Apple Silicon (Intel not supported yet) | CoreML / Metal |
| **Windows** | `.exe` (installer) | Windows 10 / 11 x64 | DirectML |
| **Linux** | `.AppImage` | x64 | WebGPU (needs the GPU's Vulkan driver) or CPU |

**1. Install the app.** Download the installer for your OS from [Releases](https://github.com/corvo007/Citemine/releases). Open-source release builds are not commercially signed or notarized yet, so your OS prompts once on first launch:

- **macOS**: drag into Applications and double-click; if Gatekeeper blocks it, open System Settings → Privacy & Security and click "Open Anyway".
- **Windows**: when SmartScreen shows "Windows protected your PC", click "More info → Run anyway" to run the installer.
- **Linux**: tick "Allow executing file as program" in file properties. If double-clicking does nothing, `libfuse2` is usually missing; on Ubuntu 24.04 install `libfuse2t64`.

**2. Configure an API key.** First launch opens onboarding: [SiliconFlow](https://cloud.siliconflow.com) covers LLM, embedding, and reranking with a single key, and you can switch anytime in Settings to DeepSeek, Claude, OpenAI, Gemini, OpenRouter, or local vLLM / OpenAI-compatible servers. Each pipeline role can use its own model.

**3. Run your first search and confirm citation jump.** Choose **Online** or **Hybrid** in Quick Search and enter a question in your field, or paste a sample query (for example: `How high is oral PROTAC bioavailability in general, and what exposure data exist for ARV-110 and ARV-471?`). Click any inline superscript in the answer to inspect its exact source passage and full table header on the right.

---

## FAQ

<details>
<summary><b>Can I use CiteMine without an existing local library?</b></summary>

Yes. Choose **Online** or **Hybrid** mode in Quick Search to retrieve and index papers live from open sources and your institutional access, or combine them directly with your Zotero library and local PDFs.

</details>

<details>
<summary><b>How do I configure models and API keys, and what does it cost?</b></summary>

CiteMine is BYOK with no monthly subscription or run caps — you pay only your own model API usage. A single [SiliconFlow](https://cloud.siliconflow.com) API key covers LLM, embedding, and reranking, and you can switch anytime to DeepSeek, Claude, OpenAI, Gemini, or local vLLM / OpenAI-compatible servers. The two multi-chapter Deep Research reviews above cost `$1.57` and `$1.06` in measured API spend, and Quick Search costs far less.

</details>

<details>
<summary><b>How is CiteMine different from Elicit, Consensus, Undermind, or ChatGPT Deep Research?</b></summary>

| | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| BYOK, no monthly fee or run caps | ✅ | ❌ | ❌ | ❌ | ❌ |
| Institutional browser session for paywalled full text | ✅ | ❌ | ❌ | ❌ | ❌ |
| Unified search across local library (Zotero / PDFs) and web indices | ✅ | ❌ | ❌ | ❌ | ❌ |
| Body-text and full-table passage retrieval with click-to-verify citations | ✅ | Partial | ✅ | ❌ | ❌ |
| Embedded mechanism/quadrant diagrams, cross-study tables & methodology Boxes | ✅ | Basic tables | ❌ | ❌ | Prose / basic tables |
| Auditable intermediate research notes, peer review & revision trail (incl. uncited candidates) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Papers × clinical trials × FDA / EMA labels × FAERS cross-check | ✅ | Partial (no FAERS) | ❌ | ❌ | ❌ |
| Open source (AGPL-3.0), local-first and self-hostable | ✅ | ❌ | ❌ | ❌ | ❌ |

<sub>Based on publicly documented features as of November 2026.</sub>

</details>

<details>
<summary><b>How does CiteMine work with Zotero?</b></summary>

CiteMine complements Zotero by focusing on full-text retrieval, claim verification, and deep synthesis. Import and incrementally sync your Zotero library in one click, then write newly discovered papers and references back out while keeping your existing citation workflow in Zotero.

</details>

---

## Other ways to run it

Beyond the desktop app, the same backend runs as a standalone CLI, MCP server, or Docker container.

### Command line and MCP

The standalone CLI package fits lab servers, headless Linux environments, or wiring all 22 MCP tools into Claude Code / Cursor:

```bash
export CITEMINE_API_KEY=sk-...    # or configure later in the web UI
./citemine serve                  # foreground always-on server (recommended for servers / systemd)
./citemine serve --daemon         # background daemon (exits after 10 min idle unless CITEMINE_IDLE_TIMEOUT=0)
```

Run queries directly from the terminal, or target a remote single-server instance (works for MCP as well):

```bash
./citemine search "How high is oral PROTAC bioavailability, and what rat oral exposure data exist for ARV-471?"
./citemine dr "Solid Electrolytes and Interface Stabilization in Solid-State Lithium Metal Batteries"

# Connect CLI / MCP directly to a remote CiteMine server
export CITEMINE_URL=https://citemine.example.com
export CITEMINE_AUTH_TOKEN=your-strong-secret-token
./citemine search "PROTAC oral bioavailability"
```

The desktop app embeds the same backend; see [Integrates with your research stack](#integrates-with-your-research-stack) for MCP configuration (pass `CITEMINE_URL` and `CITEMINE_AUTH_TOKEN` in the MCP `env` block to connect to a remote server).

### Docker and single-server deployment (Linux amd64)

For a lab server, NAS, or personal VPS (the container runs `serve` in the foreground with idle shutdown disabled):

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build
```

Open `http://127.0.0.1:3000` and configure your API key during onboarding; the local PDF models (about 300 MB) download in the background meanwhile. Library data and models persist in a named Docker volume across `docker compose down`.

**Remote access and separated frontend/backend deployment:**

- **Token auth (required for remote access)**: set `CITEMINE_AUTH_TOKEN=<strong-random-token>` so all `/api/*` and shutdown routes require `Authorization: Bearer <token>`. The web UI prompts for the token automatically. Bind `-p 127.0.0.1:3000:3000` behind an HTTPS reverse proxy (Nginx / Caddy / Tailscale Serve) rather than exposing port 3000 directly.
- **Host allowlist and CORS**: set `CITEMINE_ALLOWED_HOSTS=citemine.example.com` for your reverse proxy hostname. Setting `*` requires `CITEMINE_AUTH_TOKEN`, or the server refuses to start. For a separately hosted static `frontend/`, also set `CITEMINE_ALLOWED_ORIGINS=https://web.example.com` on the backend and enter the backend URL + token in the connection dialog (or set `VITE_API_BASE` at build time).
- **Reverse-proxy SSE keepalive**: SSE streams emit a `: ping` heartbeat every 20 seconds and send `X-Accel-Buffering: no`, keeping long Deep Research runs stable behind reverse proxies.
- **Multi-device browser connector**: the extension accepts remote `https://` server URLs (rejecting remote plain HTTP), allowing multiple browsers to pair with the same server simultaneously.
- **Scope**: single-user self-hosting (no multi-tenant user accounts); a remote server cannot directly read local Zotero attachment paths on another computer.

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

See [`CLAUDE.md`](./CLAUDE.md) for coding conventions and module entry points.

---

## Contributing

- 🐛 [Open an issue](https://github.com/corvo007/Citemine/issues): bugs, retrieval quality suggestions, or new data sources
- 💡 [Open a pull request](https://github.com/corvo007/Citemine/pulls)
- ⭐ If CiteMine helps your research, star the repository

## Acknowledgements

[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

With thanks to the institutions and public bodies that provide open data interfaces: NCBI / NLM, FDA, EMA, EMBL-EBI, Semantic Scholar, OpenAlex, CrossRef.

---

Licensed under [AGPL-3.0](./LICENSE). Portions of the browser connector derive from Zotero Connectors (also AGPL-3.0) — see [`COPYING`](./extensions/citemine-connector/COPYING).

<div align="center">
  <sub>Made for researchers who demand proof, not just answers.</sub>
</div>

---

<details>
<summary>🔍 Keywords</summary>

**English**: `AI literature search` · `deep research` · `BYOK` · `evidence retrieval` · `systematic review assistant` · `biomedical RAG` · `clinical trials search` · `openFDA` · `pharmacovigilance` · `full-text paper search` · `citation grounding` · `local-first` · `Zotero` · `MCP server` · `Elicit alternative` · `Undermind alternative`

**中文**：`AI文献检索` · `文献综述生成` · `Deep Research` · `BYOK` · `循证医学` · `药学文献` · `临床试验检索` · `FDA说明书` · `药物警戒` · `全文检索` · `段落级引用` · `本地知识库` · `Zotero` · `MCP` · `Elicit替代` · `Undermind替代` · `开源科研工具`

</details>
