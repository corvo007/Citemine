<div align="center">

# CiteMine

**Search 100 papers, read full text, find evidence — in one query.**

An open-source academic evidence search engine with Deep Research capabilities.<br>
The open alternative to [Undermind](https://undermind.ai).

[Features](#features) · [How It Works](#how-it-works) · [Quick Start](#quick-start) · [Self-Hosting](#self-hosting) · [Roadmap](#roadmap)

</div>

---

## Why CiteMine?

Most academic search tools only search titles and abstracts. CiteMine goes deeper — it downloads full papers, reads every paragraph, and finds the exact evidence you need. Every claim in the output links back to a specific passage in a specific paper.

| | Google Scholar | Undermind | **CiteMine** |
|---|---|---|---|
| Full-text paragraph search | — | Yes | **Yes** |
| Deep Research reports | — | Yes | **Yes** |
| Open source | — | — | **Yes** |
| Data stays on your machine | — | — | **Yes** |
| Choose your own LLM | — | — | **Yes** |
| Multi-source aggregation | — | Limited | **4 sources** |
| Self-hostable | — | — | **Yes** |

## Features

### Evidence Search

Ask a research question in natural language. CiteMine searches across Semantic Scholar, CrossRef, OpenAlex, and arXiv, downloads the relevant papers, extracts full text, and returns paragraph-level evidence — streamed in real time.

- **Full-text retrieval**: Not just abstracts. CiteMine reads the actual paper content — extracted from HTML (13 publishers supported) or via PDF OCR
- **Hybrid search**: Combines keyword search (FTS5) with semantic vector search (LanceDB), fused with Reciprocal Rank Fusion and neural reranking
- **Streaming results**: Evidence cards appear as they're found, no waiting for all papers to finish processing
- **Cited answers**: LLM-generated answers with `[ctx-N]` citations traceable to source paragraphs

### Deep Research

For complex questions that need more than a single search, CiteMine runs a multi-agent research workflow:

- **Coordinator** decomposes your question into sub-questions and research strategies
- **Research Agents** run parallel searches, iteratively expanding the evidence base
- **Evaluator** checks coverage gaps and directs additional searches
- **Writer** produces a structured report (3,000–8,000 words) with traceable citations

The output is a full research report — not a list of links.

### Library Management

- **Multiple libraries**: Organize papers by project or topic
- **Content-addressed storage**: PDFs are stored once by SHA-256, shared across libraries
- **Zotero import**: Batch import from your existing Zotero library
- **Cross-library reuse**: Papers already processed in one library skip re-ingestion (~3s vs 60-120s)

### Privacy & Flexibility

- **100% local data**: SQLite + LanceDB on your machine. Nothing leaves your computer unless you choose to use cloud LLM APIs
- **Bring your own LLM**: Works with OpenAI, Anthropic, Gemini, or any OpenAI-compatible endpoint (local vLLM, Ollama, etc.)
- **Configurable ML pipeline**: Choose your own embedding model, reranker, and OCR provider

## How It Works

```
Your question
  ↓
LLM expands into multiple search queries
  ↓
Parallel: keyword search (FTS5) + vector search (LanceDB)
  ↓
Reciprocal Rank Fusion → Neural Reranker
  ↓
Evidence cards stream to you in real time
  ↓
LLM generates an answer with [ctx-N] citations
```

For online search, CiteMine additionally:
1. Searches academic databases (Semantic Scholar, CrossRef, OpenAlex, arXiv)
2. Finds open-access PDFs via Unpaywall
3. Extracts full text (HTML scraping or PDF → OCR)
4. Indexes and retrieves from the expanded corpus

## Quick Start

### Prerequisites

- **Node.js** ≥ 20 and **yarn**
- **Embedding service** — vLLM with `Qwen3-VL-Embedding-2B` (port 8080), or any OpenAI-compatible embedding API
- **Reranker service** — vLLM with `Qwen3-Reranker-0.6B` (port 8081), or any compatible reranker
- **OCR service** — MineU, PaddleOCR, or GLM (needed for PDF-heavy workflows)
- **LLM API key** — OpenAI, Anthropic, or Gemini (at least one)

### Install & Run

```bash
git clone https://github.com/citemine/citemine.git
cd citemine

# Install dependencies
yarn

# Configure
cp .env.example .env
# Edit .env with your API keys

# Start
yarn dev
# → http://127.0.0.1:3000
```

### Verify

```bash
curl http://127.0.0.1:3000/health
```

API documentation available at `http://127.0.0.1:3000/api/ui` (Swagger UI).

## Self-Hosting

CiteMine is designed for self-hosting. All data stays local — the only external calls are to the LLM/embedding/reranker APIs you configure.

### Configuration

On first run, the database is seeded from `src/Lib/DefaultSettings.ts` (empty template — schema-complete, credentials blank). Configure via CLI (`citemine settings set`) or apply a saved preset (`citemine settings preset apply <name>`). After initialization, the database is the single source of truth.

| Source | Purpose |
|--------|---------|
| `src/Lib/DefaultSettings.ts` | Empty-template defaults (used for seed / reset) |
| `${DATA_DIR}/presets/<name>.json` | User-saved config snapshots (full RuntimeSettings) |
| `resources/model_capabilities.json` | Bundled OpenRouter model registry (fallback) |

### Architecture

```
src/
├── Lib/          Core utilities (registry, pipeline, retry, fusion)
├── Providers/    External service adapters (LLM, search, download, OCR, fulltext)
├── Services/     Business orchestration (ingestion, query, online search, deep research)
├── Routes/       HTTP endpoints
├── DB/           Schema, migrations, seed data
└── Types/        Zod schemas (single source of truth for all types)
```

**Tech stack**: Node.js (tsx) · Hono · SQLite (better-sqlite3) · LanceDB · Drizzle ORM · Zod

### Performance Targets

| Metric | Target |
|--------|--------|
| First evidence | < 5 seconds (p95) |
| Local search complete | ≤ 30 seconds (p95) |
| Online search complete | ≤ 60 seconds (p95) |

## Model Recommendations

CiteMine works with any OpenAI-compatible API, including local models via [Ollama](https://ollama.com), [vLLM](https://docs.vllm.ai), or [llama.cpp](https://github.com/ggml-org/llama.cpp). However, the two search modes have very different requirements:

### Quick Search (local / online / hybrid)

Quick search only makes **2 LLM calls** — one to plan search queries, one to generate the answer. No tool calling required. Local models work well here.

| Model | VRAM | Quality | Notes |
|-------|------|---------|-------|
| Qwen2.5-7B | 6 GB | Usable | Good for simple factual queries |
| Qwen2.5-14B | 12 GB | Good | Best balance for consumer GPUs |
| Qwen2.5-32B | 24 GB | Very good | Comparable to cloud APIs for most queries |
| Llama 3.1 8B | 6 GB | Usable | Strong English performance |

**Fully local setup** (zero internet for LLM):

```
Embedding:  Qwen3-VL-Embedding-2B via vLLM (:8080)  — 4 GB VRAM
Reranker:   Qwen3-Reranker-0.6B via vLLM (:8081)    — 2 GB VRAM
LLM:        Qwen2.5-14B-Instruct via Ollama          — 12 GB VRAM
OCR:        PaddleOCR (CPU, bundled)                  — 0 GB VRAM
─────────────────────────────────────────────────────
Total:      ~18 GB VRAM (fits on RTX 4090 / dual 3090)
```

### Deep Research

Deep Research runs a **multi-agent loop with 50–100+ LLM calls**, each requiring reliable [function calling](https://platform.openai.com/docs/guides/function-calling) (structured JSON tool parameters). This is where local models struggle:

- Small models (<32B) frequently produce malformed tool-call JSON → wasted steps → degraded quality
- Each failed step consumes limited budget (agents have max 15–25 steps)
- Extended verification workflows need multi-step reasoning that small models can't sustain
- Reports require 4,000+ words of coherent academic prose across multiple sections

**Recommendation: Use a cloud API for Deep Research.** The cost is modest — a typical DR query uses ~$0.10–0.30 on Gemini 2.5 Flash.

| Provider | Model | Cost per DR query | Quality |
|----------|-------|-------------------|---------|
| Google | Gemini 2.5 Flash | ~$0.05–0.15 | Good (128K context, reliable tool calling) |
| Google | Gemini 2.5 Pro | ~$0.30–0.80 | Excellent |
| OpenAI | GPT-4o | ~$0.20–0.50 | Very good |
| Anthropic | Claude Sonnet 4 | ~$0.30–0.80 | Excellent |

**Hybrid approach** (recommended for privacy-conscious users): Use local models for Quick Search (data never leaves your machine), switch to a cloud API only for Deep Research. Configure per-role models via `citemine settings set llm` or `citemine settings set providers --file <config.json>`.

> **Why not local for DR?** We tested Qwen2.5-32B and Llama 3.1 70B as DR agents. Both showed >30% tool-call failure rates in multi-step loops, resulting in reports significantly shorter and less accurate than cloud API outputs. When local models improve their function calling reliability, this recommendation will change. We track this in our [benchmark evaluations](docs/research/).

## Development

```bash
yarn dev          # Dev server with hot reload
yarn typecheck    # TypeScript strict mode check
yarn lint         # ESLint
yarn format       # Prettier
```

## Roadmap

- [x] Hybrid retrieval pipeline (FTS + vector + reranker)
- [x] Multi-source online search & auto-ingestion
- [x] Full-text extraction (13 publishers + 2 APIs)
- [x] Deep Research multi-agent framework
- [x] Zotero import
- [x] Content-addressed storage & cross-library reuse
- [ ] Web frontend (React 19 + shadcn/ui)
- [ ] Electron desktop app
- [ ] Cloud-hosted version with team collaboration
- [ ] Query routing & adaptive search strategies

## Contributing

CiteMine is under active development. Contributions, bug reports, and feature requests are welcome.

## License

MIT
