# Body presence and PDF failover validation

The authorized fixes address two independent failures: PDF acquisition stopped after a resolver-selected URL returned HTML, and an abstract-only PDF was indexed as article body. The deprecated browser fallback remains disabled. No additional model or LLM classification call is introduced.

## Resulting behavior

- A failed download now tries supplied alternate URLs and then DOI source providers. Each candidate must download and pass the existing PDF checks before it wins. Failed URLs are not downloaded twice during the same attempt; Unpaywall locations are tried individually. Abort signals remain effective.
- PDF OCR regions and HTML/API regions pass a body-presence gate before projection, keyword views or embeddings. It excludes recognized abstracts, front matter, references and explicit section-snippet previews, and requires at least 200 aggregate characters of substantive body prose. Standard English section titles are not mandatory.
- No-body documents retain metadata and any available abstract as `abstract-only`, with zero evidence objects, retrieval views or embedding jobs. Acquisition exhaustion also retains this state. HTTP upload results distinguish it from ingestion success.
- Abstract-only records can be reacquired and upgraded in place, retaining their ID, library memberships and existing metadata. Later abstract-only input cannot downgrade an existing body record.
- Body availability is separate from embedding readiness. Legacy records retain compatibility. MCP listings/details expose abstract-only status; body read requests explain that the abstract is available through `get_paper_details`.

## Isolated checks

All acquisition and mutation checks used separate empty stores. Private source artifacts and credentials stay outside Git.

| Check | Observed result |
| --- | --- |
| Fresh normal acquisition of Wiley DOI `10.1002/med.70060` | Unpaywall's selected URL returned HTML; fallback downloaded through `oa_direct`. OCR and ingestion completed with 362 objects and 201 views. This run's winning provider was not Wiley TDM. |
| Real captured one-page Elsevier abstract PDF | `abstract-only`; 1,342-character abstract retained; zero objects/views; no full-text flag. Previously this input produced six objects and five views. |
| Real eight-page ACS PDF with no recognized section-header regions | Ingested normally: 27 objects, 23 views; body available. |
| Two concurrent copies of the abstract PDF | Both report abstract-only; one canonical metadata row and zero objects/views. |
| Same paper upgraded with captured Elsevier API body | Same ID; one work, 32 objects and 33 views; original abstract retained. A subsequent abstract import leaves these counts and body status unchanged. |
| Abstract-only API representation and forced source exhaustion | Metadata retained, body unavailable, zero objects/views; exhausted acquisition reports abstract-only. The source-exhaustion check deliberately disables providers and does not measure their live availability. |
| Previously captured ScienceDirect preview Markdown | Shared body gate rejects it as `explicit-section-snippets`, despite 4,643 qualifying prose characters. This is an offline replay; no browser fallback was enabled. |
| Built HTTP upload and CLI/MCP access | Upload reports one abstract-only item, zero ingested/failed items. CLI shows no full text. MCP lists abstract-only and exposes the retained abstract in details; it supplies no evidence passages for that item. |
| Independent code-blind MCP task | An independent agent located the Wiley review, retrieved relevant passages, read them and wrote a source-grounded English paragraph. Ingest reported already-in-library in this acceptance store; fresh acquisition was tested separately above. |

A read-only regression scan evaluated 491 version-5 local OCR caches: 489 pass, two are rejected. Inspection of those two shows abstract/front-matter/reference content; neither hash occurs in the daily works table. Another 610 older-format caches were skipped. This is regression screening, not a labeled measurement of classification accuracy or a complete audit of the existing corpus.

TypeScript checks pass for backend and frontend; the runtime bundle builds. Changed-file lint has no new errors. `Library/Operations.ts` retains eight pre-existing non-null-assertion lint errors, confirmed against HEAD.

## Boundaries and deployment

The gate establishes detected body presence, not complete article coverage, semantic relevance or DOI/content identity. The PDF retry covers download/PDF validation failure; a later OCR body rejection is marked abstract-only and does not itself restart the acquisition chain. Existing libraries are not bulk rewritten or reindexed.

The rebuilt daily backend and frontend are running. The installed `outputs/citemine` CLI/MCP launcher successfully returned an existing paper's metadata and original body chunk. Before/after counts remain 1,730 works, 92,792 evidence objects, 92,079 retrieval views and 2,246 library memberships; the settings response hash is identical. Daily embedding remains `Qwen/Qwen3-Embedding-8B`, reranking remains `Qwen/Qwen3-Reranker-8B`, and `browserFallback=false`. CLI upload also reports the abstract-only count explicitly. The independent agent repeated the no-body read and confirmed the explanatory response.

Evidence is under `work/content-body-probe-20261018/`: `fix-wiley-data/result.json`, `fix-abstract-data/result.json`, `fix-acs-data/result.json`, `fix-transition-v2-data/result.json`, `fix-no-body-api-data/result.json`, `fix-corpus-audit.json`, and `blackbox/` MCP calls and independent feedback. Daily deployment and preservation checks are saved as `fix-production-before.json` and `fix-production-after.json`.
