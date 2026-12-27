---
name: citemine
description: Use when the user needs evidence from academic papers — answering research questions with cited sources, finding papers on a topic, or producing literature reviews. CiteMine searches PubMed/S2/CrossRef/OpenAlex, downloads full text (PDF OCR + HTML extraction), and returns paragraph-level evidence passages traceable to source papers — not just titles or abstracts
---

# CiteMine — Academic Evidence Retrieval

## What it does

CiteMine turns research questions into **cited evidence**. Unlike generic search that returns paper titles, CiteMine:

- **Searches full text, not just abstracts** — downloads PDFs, runs OCR, extracts HTML, indexes at paragraph level
- **Returns evidence passages with citations** — each result is a specific paragraph from a specific paper, with title/authors/year/journal/DOI
- **Crosses many sources** — PubMed (via Europe PMC), Semantic Scholar, Crossref, OpenAlex, arXiv, bioRxiv and CORE (whichever the user enabled in settings), plus ClinicalTrials.gov, FDA labels/FAERS and 14 scientific/regulatory databases
- **Builds a local corpus** — a paper is downloaded, processed and indexed once; later searches over it are local

## When to use

**User scenarios:**

- "What does the literature say about [drug/mechanism/treatment]?" → `search_library`; if the corpus lacks it, `search_online` → `ingest_papers` → `search_library`
- "Find evidence for/against [claim]" → `search_library`, then `read_paper` around the hits and cite the passages
- "What papers discuss [topic]?" → `search_online` (candidates with abstracts; ingest the ones worth reading)
- "What trials / what does the label say / is there a safety signal?" → `search_clinical_trials`, `get_drug_label`, `get_drug_safety`
- "Help me write a literature review on [topic]" → Deep Research (CLI, 30–60 min)

**Proactively suggest CiteMine when** the user makes a checkable claim about drugs, mechanisms, outcomes, interactions or side effects; is writing a manuscript section that needs citations; or asks a biomedical question where your training data may be outdated — primary sources beat parametric memory.

## When NOT to use

- **Reading/summarizing a single paper** — give the PDF to the LLM directly; CiteMine searches across papers, it is not a reader
- **Bibliographic lookup / formatting** — finding a known paper by author, citation counts, h-index, reference-list formatting: use Google Scholar, PubMed or Zotero
- **Non-research work or textbook facts** — don't add latency for "molecular weight of aspirin" or for coding questions
- **Writing help on content the user already has** — CiteMine retrieves evidence, it doesn't write

## Libraries

Papers are globally unique; a **library is a tag** on papers (a paper can be in several). Reads (`search_library`, `get_corpus_overview`, `read_paper`, `get_paper_details`) span every library unless you pass `libraryId`. Writes (`ingest_papers`, `add_to_library`, `remove_paper`, `browser_download`) must name a library: get IDs from `list_libraries` (paper counts; the collections Deep Research runs build are hidden) or make one with `create_library` (returns a generated `lib-…` ID — use that, not the name).

## Tools (21, all synchronous except browser_download)

### Finding papers

- **`search_online`** `{ queries[1–3], maxResults?, sources?, filters? }` — searches the enabled academic databases and returns ranked **candidates** (`cand-…` IDs) with full abstracts. **Nothing is ingested.** One topic per call: the up-to-3 queries are reformulations of the same topic (synonyms, expansions, translations); independent topics get separate calls. Default 12 candidates, max 50; the result is kept under 40,000 characters, so candidates past that are listed without abstracts — read them with `get_paper_details` on the candidateId instead of raising maxResults. Candidates already in the corpus are marked `in CiteMine: <paperId> (full text | abstract only)` — usable directly. `sources` naming a source not enabled in settings is rejected with the enabled list. Filters: year range, citations, languages, retracted, quality tier, IF, SCI quartile, CAS warning list, paper types.
- **`get_references`** `{ paperId, direction: references|citations, limit=20 }` — the reference list or citing papers of a paper already in CiteMine; returns candidates like `search_online`.
- **`ingest_papers`** `{ candidateIds[1–3], libraryId }` — downloads full text, OCR, chunks, embeds (10–60 s per batch). The result lists: *Ingested*, *Already in the corpus, added to this library without downloading again* (done — no `add_to_library` needed), *Added without full text* (abstract-only, with reason: not returned by `search_library`/`read_paper`), *Not found* (stale candidateId — search again), *Failed*. Candidate IDs change on every search and last only until the MCP server restarts.
- **`browser_download`** `{ articleUrl, libraryId, doi?, title? }` → job ID; poll **`browser_download_status`** `{ jobId?, cancel? }` (no jobId = connector status). Fetches a paywalled article through the user's paired, signed-in Edge/Chrome connector (reuses existing indexed full text by DOI first). Use it for papers `ingest_papers` left abstract-only, if the connector is connected.

### Retrieving evidence

- **`search_library`** `{ query, libraryId?, paperIds?, topK=10, maxPerPaper=2, filters?, sentenceFunctions? }` — FTS + vector hybrid with reranking over indexed full text. Each hit: title, authors, year, journal, DOI, score, `chunk N`, `paperId`, `objectId`, section, passage. The query is used **as written** (no rewriting or translation) — phrase it precisely and try another wording if it misses. `maxPerPaper` caps passages per paper: the default 2 spreads hits across papers; raise it to read one paper in depth. `sentenceFunctions` (`LIMITATION`, `FUTURE`, `GAP`) keeps only passages containing a sentence labelled as the study's own limitation, the authors' proposed next step, or a stated gap in the field.
- **`read_paper`** `{ paperId, startChunk, endChunk, libraryId? }` — read surrounding chunks (inclusive, at most 5) using the `chunk N` from a hit.
- **`get_paper_details`** `{ paperId, libraryId? }` — metadata, IF/quartile, citations (as recorded at ingest), where the full text came from, retraction flag, abstract. Also accepts a `cand-…` ID to read a candidate's abstract before ingesting.
- **`get_corpus_overview`** `{ libraryId? }` — totals, full-text vs abstract-only, years, journal tiers, top journals. Check it first to see what's already there.
- **`list_papers`** `{ libraryId, offset=0 }` — one library's papers, 50 per page, newest first; the result gives the next offset. To find papers on a topic, use `search_library` instead.

### Managing libraries

- **`list_libraries`**, **`create_library`** `{ displayName, description? }` — see *Libraries* above.
- **`add_to_library`** `{ paperId, libraryId }` — tag an existing paper (no copy).
- **`remove_paper`** `{ paperId, libraryId, deleteIfLast=false }` — removes the tag. A paper left in no library is **deleted with its PDF and index at CiteMine's next start**, so removing its last library is refused unless `deleteIfLast=true`. **Ask the user before passing it**; to keep the paper, `add_to_library` elsewhere first.

### Trials, FDA and databases (live data, not stored)

- **`search_clinical_trials`** `{ condition?, intervention?, term?, status?, phase?, pageSize≤50, cursor? }` → NCT summaries; **`get_trial_details`** `{ nctId, section?, cursor?, maxChars? }` — `summary` (default) gives design, eligibility, outcomes, posted results and serious AEs; `results`, `adverse_events`, `protocol`, `eligibility`, `publications`, `all`, `raw` are complete and paged.
- **`get_drug_label`** `{ drugName | setId, sections?, … }` — by name returns SPL candidates; pick the one matching brand/application/route and call again with `setId`. OTC monograph/unclassified SPLs are not product-specific approval evidence.
- **`get_drug_safety`** `{ drugName, startDate?, endDate? }` — FAERS report counts and top MedDRA terms: a **signal only**, no denominator — never incidence, causality or absence of risk.
- **`database_guide`** → then **`search_database`** `{ source, query, resource?, taxonId?, pageSize?, cursor? }` (one source per call: jrct, pmda, uniprot, hpa, pubchem, chembl, reactome, geo, opentargets, ctis, euctr, drugsfda, ema, eu_union) and **`get_database_record`** `{ source, id, section?, cursor?, maxChars?, dataCursor? }` (start large records with `section=index`; `dataCursor` pages Open Targets evidence). Resolve identifiers before dependent lookups; read the record before citing it.

Paged tools return `nextCursor`: pass it back with the other arguments unchanged. The server also offers three prompts: `literature_search`, `evidence_check`, `citation_exploration`.

## Citing evidence

- Cite a paper claim to the passage that supports it (title/authors/year + DOI); check context with `read_paper` before relying on a single chunk.
- An abstract-only paper supports only what its abstract says; say so.
- Trials: NCT ID + access date. Labels: the selected SPL set. Database records: source + exact ID. A label is not an independent replication of the trials it summarizes.
- Keep source attribution and disagreements when combining papers, trials and databases; don't merge them into one voice.

## Self-orchestrate vs. delegate to Deep Research

The MCP tools + your synthesis and Deep Research do the **same thing** — search → collect evidence → reason across papers → answer. The difference is who runs the loop.

| | Self-orchestrate (tools + you synthesize) | Delegate to DR |
|---|---|---|
| **Who orchestrates** | You call the tools, read evidence, synthesize | CiteMine's agents (Coordinator → Researcher → Evaluator → Writer) |
| **Speed** | Minutes | 30–60 min |
| **Scope** | A few searches, 10–30 passages | Many sub-questions, dozens of papers, iterative refinement |
| **Output** | Evidence woven into your response | Standalone narrative review (themes, controversies, weighed evidence) |
| **Control** | You choose sub-questions and when to stop | Autonomous |
| **Cost** | A few tool calls | Many internal LLM calls |

**Decision rule:** if a few `search_library` / `search_online` rounds plus your reasoning answer the question, do that. Use DR only when the user wants a review-style deliverable or systematic coverage that would take you 10+ rounds. Don't default to DR just because the question is complex.

## Usage pattern

`get_corpus_overview` / `search_library` (local) → insufficient? → `search_online` → read abstracts, pick candidates → `ingest_papers` (≤3 per call, to a named library) → `search_library` + `read_paper` → abstract-only but important? → `browser_download`. Add trials/labels/databases when the question involves clinical or regulatory evidence. Need a standalone review? → Deep Research.

## Deep Research (CLI only)

There is no DR MCP tool. DR runs in the daemon and searches every library, collecting its own papers. Commands (`citemine …`, or `npx tsx src/CLI.ts …` in the repo):

```
citemine dr start "research question"   # → taskId (returns in seconds)
citemine dr status <taskId>              # → phase, agent activity, event log
citemine dr result <taskId> [-o file]    # → report markdown (when completed)
citemine dr "research question"          # foreground run with streaming output
```

The report is a starting point for the user, not a final manuscript.

| Environment | How to run |
|---|---|
| **Claude Code** | Bash `dr start`, then poll `dr status` every 2–5 min with `run_in_background` or `/loop`; `dr result` when completed |
| **Codex CLI / Gemini CLI** | Background terminals are unreliable or time-limited (≈5 min) — poll in the foreground |
| **Cursor / Windsurf / Cline** | Terminal commands time out or hang — run `dr start`, then check status when the user asks, or have the user run the commands in an external terminal |
| **MCP-only clients** | Give the user the commands to run in a terminal and ask them to paste the report back |

## Operational notes

- The daemon starts automatically on the first tool call.
- `search_online` returns candidates in one call — no polling, no task IDs. Don't repeat the same search to "check progress".
- Errors come back as text (`Error (status): message`) listing what was wrong; fix the argument rather than retrying blindly.
