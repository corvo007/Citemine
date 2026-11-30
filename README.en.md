<div align="center">
  <img src="./website/public/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>Search into body text and tables. Trace every sentence to its source.</strong></p>
  <p>Open-source local literature search and Deep Research engine.<br>Unify your local library, institutional subscriptions, and open academic indices, with every figure linked to its source passage and table header.</p>

  <p>
    <a href="https://github.com/corvo007/Citemine/releases"><b>📥 Download Desktop</b></a> ·
    <a href="#quick-start">🚀 Quick start</a> ·
    <a href="#sample-reviews">📄 Sample reviews</a> ·
    <a href="#faq">❓ FAQ</a> ·
    <a href="./README.md">🌐 中文</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform">
    <img src="https://img.shields.io/badge/MCP-22_tools-2F6FEB?style=flat-square" alt="MCP">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-green?style=flat-square" alt="License">
  </p>
</div>

---

## Core capabilities

| | |
| :--- | :--- |
| **Body-text and table retrieval** | Search directly across Methods, Results, and complete data tables. Click any citation superscript to inspect its exact passage, page number, and table header, or switch to Evidence only to filter limitations and research gaps directly. |
| **Institutional full-text access** | Pair the [browser connector](./extensions/citemine-connector) to retrieve paywalled articles locally through your signed-in institutional session, extending retrieval well beyond open-access abstracts. |
| **Literature and regulatory cross-checks** | Unify your local library with 24 academic and domain data sources. Biomedical queries automatically cross-check ClinicalTrials.gov, FDA / EMA drug labels, and FAERS records. |
| **Bring your own key, uncapped** | Open source and model-agnostic: pay only your own API usage with no run caps. Switch freely between SiliconFlow, DeepSeek, Claude, OpenAI, Gemini, or local vLLM / OpenAI-compatible servers. |

---

## Workflow overview

### 01 Quick Search: click any citation to inspect the source passage

Ask a concrete question — for example, "How high is oral PROTAC bioavailability in general, and what are the preclinical and clinical oral exposure data for ARV-110 and ARV-471?" Local library search completes in ~20 seconds and hybrid online search in ~1 minute: ranked passages appear on the right first, the cited answer streams in on the left, and every superscript opens its exact passage and full table header. The hybrid run below took 1m 23s and retrieved 55 passages from 36 papers:

<div align="center">
  <img src="./website/public/screenshots/en/quick-search.png" alt="CiteMine Quick Search showing cited answer on the left and source passages on the right" width="800">
</div>

### 02 Evidence only: filter passages, tables, and research gaps directly

Each passage is annotated with its study design, population, and question dimension. Switch to **Evidence only** to browse ranked passages and relevance notes grouped by dimension without AI synthesis. Table matches retain their full headers, and discourse filters isolate **Research gap**, **Limitation**, and **Future work** sentences in one click.

The screenshot below shows a local-library query in materials chemistry — "How much do artificial interlayers or alloying improve critical current density between Li metal anodes and sulfide solid electrolytes?" (63 passages):

<div align="center">
  <img src="./website/public/screenshots/en/list-only.png" alt="CiteMine evidence-only search view" width="800">
</div>

### 03 Clinical trial and regulatory cross-checks

For pharmaceutical and biomedical topics, CiteMine cross-checks 17 domain databases — including ClinicalTrials.gov, EU CTIS, FDA labels (SPL), openFDA FAERS, and EMA — alongside journal articles in a single synthesis, citing official identifiers and effective dates.

### 04 Deep Research: comprehensive reviews that resolve disagreement

State your topic in Deep Research (output language, scope, and comparison tables can be included directly in the prompt). Multiple agents run in the background for ~45 minutes, auditing over a thousand full-text passages into a cited multi-chapter review. When studies conflict, experimental conditions, species, and parameter regimes are explicitly separated; every step, ingested paper, and measured API cost (~`$1–$1.6` per review) is logged in the timeline:

<div align="center">
  <img src="./website/public/screenshots/en/deep-research.png" alt="CiteMine Deep Research review on oral PROTAC bioavailability" width="800">
  <p><em>Pharmacology: Oral Bioavailability Optimization Strategies for PROTAC Degraders · 1,242 audited passages · ~48 min · $1.57</em></p>
  <br>
  <img src="./website/public/screenshots/en/deep-research-materials.png" alt="CiteMine Deep Research review on solid-state lithium metal batteries" width="800">
  <p><em>Materials chemistry: Solid Electrolytes and Interface Stabilization in Solid-State Batteries · 1,437 audited passages · ~45 min · $1.06</em></p>
  <br>
  <img src="./website/public/screenshots/en/deep-research-timeline.png" alt="CiteMine Deep Research timeline showing researchers, tool calls, and spend" width="800">
  <p><em>Timeline records every sub-question, tool call, ingested paper count, duration, and API cost</em></p>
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

- **Scope & measured cost**: 9 sections · 77 citations (incl. ClinicalTrials.gov `NCT05654623`, `NCT05006716` & FDA label `NDA219835`) · 5 tables · 2 diagrams · ~48 min · `$1.57`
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

- **Scope & measured cost**: 9 sections · 112 citations · 3 tables · 2 diagrams · ~45 min · `$1.06`
- **Separating opposing conclusions by physical regime**:

> Densification, too, is protective only within a specific regime. In the low-density regime where the pore network still percolates between both electrodes, increasing relative density shrinks the pore volume available to accommodate lithium, causing short-circuiting to occur faster [81]. At the high-density end, however, the benefit is substantial: raising the relative density of Li₆PS₅Cl from 83% to 99% via spark plasma sintering increases the critical plating current from 1 to 10 mA cm⁻² [79]. Yet the same microstructural analysis reveals that densification simultaneously decreases pore size, lowers pore number density, and shortens and narrows microcracks; whereas smaller pores raise the critical threshold, fewer pores lower it, with the former effect dominating experimentally [79]. These two findings do not contradict each other: they occupy distinct density regimes and converge only once the pore network ceases to percolate [81][79].

---

## Integrates with your research stack

- 📁 **Zotero sync & write-back**: import and incrementally sync your existing library, write newly discovered citations back, or copy and export to Word (`.docx`), RIS, and BibTeX. Each paper is stored once globally and can belong to multiple libraries.
- 🔐 **Institutional browser connector**: pair the [Edge / Chrome extension](./extensions/citemine-connector) in Settings to retrieve paywalled PDFs through your signed-in institutional browser session.
- 🤖 **Claude Code / Cursor (MCP)**: 22 built-in MCP tools allow external AI assistants to query your local library, open academic indices, clinical trials, and drug labels directly:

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
| **Linux** | `.AppImage` | x64 | CPU or Vulkan |

**1. Install the app.** Download the installer for your OS from [Releases](https://github.com/corvo007/Citemine/releases). Open-source release builds are not commercially signed or notarized yet, so your OS prompts once on first launch:

- **macOS**: drag into Applications and double-click; if Gatekeeper blocks it, open System Settings → Privacy & Security and click "Open Anyway".
- **Windows**: when SmartScreen shows "Windows protected your PC", click "More info → Run anyway" to run the installer.
- **Linux**: tick "Allow executing file as program" in file properties. If double-clicking does nothing, `libfuse2` is usually missing; on Ubuntu 24.04 install `libfuse2t64`.

**2. Configure an API key.** First launch opens onboarding: [SiliconFlow](https://cloud.siliconflow.com) covers LLM, embedding, and reranking with a single key, and you can switch anytime in Settings to DeepSeek, Claude, OpenAI, Gemini, OpenRouter, or local vLLM / OpenAI-compatible servers. Each pipeline role can use its own model.

**3. Run your first search.** Choose **Online** or **Hybrid** in Quick Search and enter a concrete question in your field. Click any citation superscript in the answer to inspect its matching source passage on the right.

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
git lfs pull
CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build
```

Open `http://127.0.0.1:3000` and configure your API key during onboarding. Library data persists in a named Docker volume across `docker compose down`.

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

[MuPDF](https://mupdf.com) · [PaddleOCR / PP-DocLayout](https://github.com/PaddlePaddle/PaddleOCR) · [Table Transformer](https://github.com/microsoft/table-transformer) · [ONNX Runtime](https://onnxruntime.ai) · [ncnn](https://github.com/Tencent/ncnn) · [LanceDB](https://lancedb.com) · [Hono](https://hono.dev) · [Zotero Connectors](https://github.com/zotero/zotero-connectors) · [Qwen3 Embedding / Reranker](https://github.com/QwenLM)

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
