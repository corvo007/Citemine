<div align="center">
  <img src="./website/public/logo.svg" alt="CiteMine" width="96" height="96">

  <h1>CiteMine</h1>

  <p><strong>Search into body text and tables. Trace every sentence to its source.</strong></p>
  <p>Free, open-source local literature search and Deep Research. Bring your own API key and skip monthly subscriptions.<br>Search your local library, campus access, and open papers together without getting stuck on abstract pages.</p>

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

## Skip monthly subscriptions, and get deeper research

| | What changes in practice |
| :--- | :--- |
| **No subscription, pay only your own API** | Commercial research tools charge $16–$75/mo with strict caps, and stacking several adds up fast. CiteMine is free and open source: bring your own API key for uncapped runs at ~$1–$1.6 per multi-chapter review. |
| **Fetch paywalled PDFs through your campus access** | Most cloud tools only reach open access or select publisher deals, stopping at abstract pages behind paywalls. Pair the [browser connector](./extensions/citemine-connector) to fetch full text locally through your signed-in university session — credentials and cookies never leave your browser. |
| **Beyond abstracts, verify claims in seconds** | Real citations paired with misattributed claims waste more time verifying than reading yourself. CiteMine searches body text and tables directly so every number opens its exact passage and table header, or skip summaries to filter passages and research gaps directly. |
| **Local library and web search together, plus regulatory checks** | No choosing between searching uploaded files or searching the web: your local library and online indices run together while PDFs stay on disk and are never used for training. Biomedical queries automatically cross-check clinical trials, FDA labels, and FAERS. |

---

## One question, from finding the evidence to understanding the field

The sidebar has three entries — **Search**, **Deep Research**, **Papers** — plus settings. Here is one research session, in order.

### 01 Quick Search: click any citation number to inspect the exact passage

Ask directly in Quick Search, for example "How high is oral PROTAC bioavailability in general, and what are the preclinical and clinical oral exposure data for ARV-110 and ARV-471?" Your local library alone takes about 20 seconds, hybrid online retrieval about a minute: source passages are listed first, the answer streams in next, and every superscript opens the exact passage and full table header on the right. The hybrid search below took 1m 23s and pulled 55 passages from 36 papers.

<div align="center">
  <img src="./website/public/screenshots/en/quick-search.png" alt="CiteMine Quick Search showing cited answer on the left and source passages on the right" width="800">
</div>

### 02 Evidence only: skip AI summaries, filter passages and research gaps directly

Each passage is tagged with its study design, population, and which facet of your question it addresses. When you want to skip AI synthesis, switch to **evidence only**: passages grouped by facets of your question, each with a concise relevance note, and table rows shown together with their headers. One click also filters for **research gaps, limitations, and future work**.

The screenshot below is from materials chemistry — "How much do artificial interlayers or alloying improve critical current density between Li metal anodes and sulfide solid electrolytes?" — searched against the local library, 63 passages:

<div align="center">
  <img src="./website/public/screenshots/en/list-only.png" alt="CiteMine evidence-only search view" width="800">
</div>

### 03 Beyond papers: trial registries and regulatory records

What a paper reports and what the trial registry, drug label, and adverse-event reports say do not always agree. On biomedical and pharmacology queries, CiteMine cross-checks ClinicalTrials.gov, EU CTIS, FDA labels (SPL), FAERS pharmacovigilance, EMA, and 17 databases in all alongside the papers in one answer, with reproducible official identifiers and effective dates.

### 04 Deep Research: full reviews for ~$1–$1.6, with no monthly cap

Describe your topic in Deep Research — language, focus, and comparison tables go straight into your prompt. It maps a field in ~45 minutes in the background, auditing over a thousand full-text passages into a cited multi-chapter review. When papers disagree, it separates their experimental conditions, species, or parameter regimes instead of smoothing them over, with every step, ingested paper, and dollar traced in the timeline.

<div align="center">
  <img src="./website/public/screenshots/en/deep-research.png" alt="CiteMine Deep Research review on oral PROTAC bioavailability" width="800">
  <p><em>Pharmacology: Oral Bioavailability Optimization Strategies for PROTAC Degraders, written after auditing 1,242 passages (~48 min · $1.57)</em></p>
  <br>
  <img src="./website/public/screenshots/en/deep-research-materials.png" alt="CiteMine Deep Research review on solid-state lithium metal batteries" width="800">
  <p><em>Materials chemistry: Solid Electrolytes and Interface Stabilization in Solid-State Batteries, written after auditing 1,437 passages (~45 min · $1.06)</em></p>
  <br>
  <img src="./website/public/screenshots/en/deep-research-timeline.png" alt="CiteMine Deep Research timeline showing researchers, tool calls, and spend" width="800">
  <p><em>Every sub-question, tool call, ingested paper count, duration, and API cost is traced transparently in the timeline</em></p>
</div>

### 05 Follow-ups, `@` a paper by name, and export

- 💬 **Follow-ups**: ask on top of any answer, review, or evidence card; when local passages run short, CiteMine searches online, downloads new papers, and ingests them automatically.
- 📌 **`@` a paper by name**: pin a specific paper in your library from Quick Search, follow-ups, or Deep Research. Quick Search always includes its passages; Deep Research reads it first.

  <img src="./website/public/screenshots/en/mention.png" alt="CiteMine @ paper citation dropdown" width="800">

- 📤 **Export & sync back**: export reviews to Word / Markdown, references to RIS / BibTeX, or write newly discovered citations straight back to Zotero.

### Ready out of the box, with zero retrieval tuning

The interface keeps only the choices that reflect your intent: Quick Search source (library / hybrid / online), output mode (with answer / evidence only), scope, and recency preference (balanced / classics first / recent first); and in settings, your models, data sources, and Zotero sync. Install, paste an API key, and run.

---

## Sample reviews

Excerpts from two real, unedited Deep Research reviews (full interactive reviews with clickable citation popovers are available on the documentation site).

### Example 1: Oral Bioavailability Optimization Strategies for PROTAC Degraders (Pharmacology · Clinical & Regulatory)

- **Scope & cost**: 9 sections · 77 citations (incl. 2 ClinicalTrials.gov trials `NCT05654623`, `NCT05006716` & FDA label `NDA219835`) · 5 tables · 2 diagrams · ~48 min · `$1.57` API spend
- **Adjudicates conflicting evidence and explains why two labs disagree**:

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

- **Scope & cost**: 9 sections · 112 citations · 3 tables · 2 diagrams · ~45 min · `$1.06` API spend
- **Separates opposing conclusions by physical regime instead of flattening non-monotonic results**:

> Densification, too, is protective only within a specific regime. In the low-density regime where the pore network still percolates between both electrodes, increasing relative density shrinks the pore volume available to accommodate lithium, causing short-circuiting to occur faster [81]. At the high-density end, however, the benefit is substantial: raising the relative density of Li₆PS₅Cl from 83% to 99% via spark plasma sintering increases the critical plating current from 1 to 10 mA cm⁻² [79]. Yet the same microstructural analysis reveals that densification simultaneously decreases pore size, lowers pore number density, and shortens and narrows microcracks; whereas smaller pores raise the critical threshold, fewer pores lower it, with the former effect dominating experimentally [79]. These two findings do not contradict each other: they occupy distinct density regimes and converge only once the pore network ceases to percolate [81][79].

---

## Fits right into your existing research tools

- 📁 **Two-way Zotero sync**: import or incrementally sync your existing library in one click, write newly discovered citations back, or export to Word, Markdown, RIS, and BibTeX. Each paper is stored once and can belong to multiple libraries.
- 🔐 **Campus browser connector**: pair the [Edge / Chrome extension](./extensions/citemine-connector) in Settings to fetch paywalled PDFs through your signed-in university session without credentials or cookies leaving your browser.
- 🤖 **Claude Code / Cursor (MCP)**: 22 built-in MCP tools let your external AI assistants query your local library, open academic indices, clinical trials, and FDA drug labels directly:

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

The MCP server shares the same local library and daemon as the desktop app; `command` points at the `citemine` executable shipped in the [standalone CLI package](#other-ways-to-run-it).

### Supported data sources

| Category | Sources |
| :--- | :--- |
| 📚 **Academic literature** | Semantic Scholar · PubMed · OpenAlex · CrossRef · arXiv · bioRxiv · CORE |
| 🧪 **Trial registries** | ClinicalTrials.gov · EU CTIS · EU CTR · Japan jRCT |
| ⚖️ **Drug regulation** | openFDA labels (SPL) + FAERS pharmacovigilance · Drugs@FDA · EMA · EU medicines register · PMDA · RxNorm |
| 🧬 **Molecules and omics** | UniProt · Human Protein Atlas · PubChem · ChEMBL · Reactome · GEO · Open Targets |

---

## Quick start

Three steps: **Install the app → Paste an API key → Ask your first question**. You do not need an existing local library, you do not need Zotero, and you never have to open a terminal.

| System | Installer | Architecture | Acceleration |
| :--- | :--- | :--- | :--- |
| **macOS** | `.dmg` | Apple Silicon (Intel not supported yet) | CoreML / Metal |
| **Windows** | `.exe` (installer) | Windows 10 / 11 x64 | DirectML |
| **Linux** | `.AppImage` | x64 | CPU or Vulkan |

**1. Install the app.** Download the installer for your OS from [Releases](https://github.com/corvo007/Citemine/releases). Builds are not code-signed or notarized yet, so your OS will prompt once on first launch:

- **macOS**: drag into Applications and double-click; if Gatekeeper blocks it, open System Settings → Privacy & Security and click "Open Anyway".
- **Windows**: when SmartScreen shows "Windows protected your PC", click "More info → Run anyway" to run the installer.
- **Linux**: tick "Allow executing file as program" in file properties. If double-clicking does nothing, `libfuse2` is usually missing; on Ubuntu 24.04 install `libfuse2t64`.

**2. Paste an API key.** First launch opens onboarding: paste a single API key ([SiliconFlow](https://cloud.siliconflow.com) covers LLM, embedding, and reranking with one key), or switch anytime in Settings to DeepSeek, Claude, OpenAI, Gemini, OpenRouter, or local Ollama / vLLM. Each role can use its own model.

**3. Ask your first question.** Pick **Online** or **Hybrid** in Quick Search and ask a concrete question in your field. Click any citation superscript in the answer to inspect the matching source passage on the right.

---

## FAQ

<details>
<summary><b>Can I use CiteMine without a local library yet?</b></summary>

Yes. Choose **Online** or **Hybrid** mode in Quick Search to retrieve and index papers live from open sources and your campus access, or combine them directly with your Zotero library and local PDFs.

</details>

<details>
<summary><b>What is the easiest way to set up an API key, and what does it cost?</b></summary>

CiteMine itself is free and open source with no monthly subscription or run caps — you pay only your own model API usage. The simplest setup is a single [SiliconFlow](https://cloud.siliconflow.com) API key covering LLM, embedding, and reranking, and you can switch anytime to DeepSeek, Claude, OpenAI, Gemini, or local Ollama / vLLM. The two multi-chapter Deep Research reviews above cost `$1.57` and `$1.06` in API spend, and a Quick Search costs far less.

</details>

<details>
<summary><b>Are my PDFs or questions uploaded or used for training?</b></summary>

Your PDF files, vector indices and database stay in your local directory and are not used for training. Relevant passages are sent directly to your configured model API when you run a query (or nothing leaves your machine at all when using local Ollama / vLLM). Institutional full-text downloads run through your own browser session; cookies never leave your browser. **Official builds upload usage data by default**, including your questions, answers and reports, evidence passages, paper titles and file names (never your keys), to debug problems; you can turn it off at any time, see [Usage data and crash reports](#telemetry).

</details>

<details>
<summary><b>How is CiteMine different from Elicit, Consensus, Undermind, or ChatGPT Deep Research?</b></summary>

| | **CiteMine** | Elicit | Consensus | Undermind | ChatGPT Deep Research |
| :--- | :---: | :---: | :---: | :---: | :---: |
| No monthly fee, BYOK (uncapped Deep Research) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Fetch paywalled full text through your campus browser session | ✅ | ❌ | ❌ | ❌ | ❌ |
| Unified search across local library (Zotero / PDFs) and web indices | ✅ | ❌ | ❌ | ❌ | ❌ |
| Body-text and full-table passage retrieval with click-to-verify citations | ✅ | Partial | ✅ | ❌ | ❌ |
| Papers × clinical trials × FDA / EMA labels × FAERS cross-check | ✅ | Partial (no FAERS) | ❌ | ❌ | ❌ |
| PDFs and indices stay local, open source and self-hostable (AGPL-3.0) | ✅ | ❌ | ❌ | ❌ | ❌ |

<sub>Based on publicly documented features as of November 2026.</sub>

</details>

<details>
<summary><b>Does it replace Zotero?</b></summary>

No. CiteMine focuses on retrieval, verification, and synthesis across your library and open indices rather than acting as a single-paper PDF reader or daily feed. Sync your Zotero library in, write newly discovered papers and references back out, and keep managing citations in Zotero.

</details>

---

## Other ways to run it

Beyond the desktop app, the same backend runs as a standalone CLI, MCP server, or Docker container.

### Command line and MCP (headless)

The standalone CLI package (no Node install needed) suits lab servers, headless Linux, or wiring all 22 MCP tools directly into Claude Code / Cursor:

```bash
export CITEMINE_API_KEY=sk-...    # or fill it in later on the settings page
./citemine serve                  # foreground always-on server (no idle exit; recommended for servers / systemd)
./citemine serve --daemon         # background daemon (exits after 10 min idle unless CITEMINE_IDLE_TIMEOUT=0)
```

Queries also run straight from the terminal, or against a remote single-server instance (works for MCP too):

```bash
./citemine search "How high is oral PROTAC bioavailability, and what rat oral exposure data exist for ARV-471?"
./citemine dr "Solid Electrolytes and Interface Stabilization in Solid-State Lithium Metal Batteries"

# Connect CLI / MCP directly to a remote CiteMine server (skips spawning a local daemon)
export CITEMINE_URL=https://citemine.example.com
export CITEMINE_AUTH_TOKEN=your-strong-secret-token
./citemine search "PROTAC oral bioavailability"
```

The desktop app embeds the same backend; for the MCP setup see [Fits right into your existing research tools](#fits-right-into-your-existing-research-tools) above (pass `CITEMINE_URL` and `CITEMINE_AUTH_TOKEN` in the MCP `env` block to target a remote server).

### Docker and single-server deployment (Linux amd64)

For a lab server, NAS, or personal VPS (the container runs `serve` in the foreground with idle shutdown disabled):

```bash
git clone https://github.com/corvo007/Citemine.git
cd Citemine
git lfs pull
CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build
```

Open `http://127.0.0.1:3000` and enter your API key during onboarding. Library data persists in a Docker named volume across `docker compose down`.

**Remote access and separated frontend/backend deployment:**

- **Enable token auth (required for remote access)**: set `CITEMINE_AUTH_TOKEN=<strong-random-token>` so all `/api/*` and shutdown routes require `Authorization: Bearer <token>`. The web UI prompts for the token automatically. Never bind `-p 3000:3000` directly to the public internet — always bind `-p 127.0.0.1:3000:3000` behind an HTTPS reverse proxy (Nginx / Caddy / Tailscale Serve).
- **Host allowlist and CORS**: set `CITEMINE_ALLOWED_HOSTS=citemine.example.com` for your reverse proxy hostname. `*` (any host) requires `CITEMINE_AUTH_TOKEN`, or the server refuses to start; naming remote hosts without a token logs a warning at startup. If you host `frontend/` statically on a separate origin, also set `CITEMINE_ALLOWED_ORIGINS=https://web.example.com` on the backend and enter the backend URL + token in the web UI connection dialog (or configure `VITE_API_BASE` at build time).
- **Reverse-proxy SSE keepalive**: SSE streams emit a `: ping` comment every 20 seconds and send `X-Accel-Buffering: no`, preventing reverse proxies from buffering or dropping long Deep Research runs.
- **Multi-device browser connector**: the extension accepts remote `https://` server URLs (rejecting remote plain HTTP), and multiple browsers can pair with the same server simultaneously without kicking each other off.
- **Scope**: single-user self-hosting (no multi-tenant user accounts); a remote server cannot directly read local Zotero attachment paths on another computer.

---

<a id="telemetry"></a>

## Usage data and crash reports

Official builds (the desktop app and the release CLI) send usage data and crash reports, to debug problems on other people's machines and to see how features are used. Nothing is sent before the first-run notice has been shown (a banner in the app; one line on stderr for the CLI and MCP).

**Your content is sent**: questions, Deep Research topics and follow-ups; plans, evidence passages, full answers and reports; paper titles, DOIs, file names, paths and library names; error messages, stack traces and the log leading up to an error; settings changes; clicks and page changes; MCP tool arguments and results.

**Only credentials are removed**: your configured API keys and tokens, the Zotero / Better BibTeX token, `CITEMINE_AUTH_TOKEN`, user names and passwords in URLs and parameters such as `?api_key=` become `<redacted>` before anything leaves your machine. At start the service also cuts its environment to an allowlist of variables CiteMine uses and wipes the others' values natively, so keys your shell holds for other programs (`OPENAI_API_KEY`, `AWS_*`) do not end up in a native crash dump either.

It goes to three places:

| Where | What |
| --- | --- |
| Sentry | Unexpected errors and crashes: message, source lines and local variables, the preceding log (breadcrumbs), warning and error logs, page crashes; native crashes (ONNX Runtime, NCNN, MuPDF and so on) as minidumps |
| Mixpanel | Events: the startup configuration, each quick search, DR run, follow-up and ingest with its outcome and stage timings, each LLM / embedding / rerank / OCR call with model, tokens and time, each DR event, per-source success rates, settings changes, page clicks, MCP tool calls |
| CiteMine's own storage (Cloudflare R2) | A complete run file (gzipped JSON) after each quick search, DR run and follow-up: question, plan, evidence with passages, answer or report, pipeline trace, DR event log |

A random installation ID (created when the notice is shown) links the three.

**Turn it off**: Settings → About, `citemine telemetry disable`, or the environment variable `DO_NOT_TRACK=1` (also `CITEMINE_TELEMETRY_DISABLED=1`). It is always off when `CI` is set. Turning it off stops sending at once and drops the queue; the native crash handler cannot be removed from a running process, and stops uploading. `CITEMINE_TELEMETRY_DEBUG=1` prints everything that would be sent to stderr instead of sending it. A copy built from source carries no keys and sends nothing. The implementation is in [`src/Lib/Telemetry/`](src/Lib/Telemetry/).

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

- 🐛 [Open an issue](https://github.com/corvo007/Citemine/issues): bugs, retrieval quality problems, databases you want connected
- 💡 [Open a pull request](https://github.com/corvo007/Citemine/pulls)
- ⭐ If CiteMine helps your research, star it so more researchers find it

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
