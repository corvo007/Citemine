# MCP audit embedding configuration

## Why

The independent table audit used a fresh `CITEMINE_DATA_DIR` and disabled dotenv.
That correctly isolated paper writes but also seeded empty embedding/reranker
settings. The application database had valid settings. The resulting request
target was `/embeddings`, so ingestion failed before any vector was available.
This was an audit harness setup error, not evidence of a provider outage.

## How

The audit bridge now reads only embedding/reranker settings from the application
SQLite database in read-only mode and applies them through the isolated daemon's
existing settings API before exposing tools. Credentials are never printed or
written to the tool transcript. The production corpus is not copied or modified.

The shared embedding factory rejects missing/non-HTTP(S) base URLs with a
configuration-specific error before creating the provider, and normalizes
whitespace/trailing slashes. This covers the OpenAI-compatible and vLLM paths.
It does not invent an endpoint, substitute a model, or hide network errors.

## Status and evidence

Independent MCP retest: search → one full-text ingestion → five retrieved
passages → read chunks 84–86 → source-supported paragraph succeeded.
Paper: *Protein corona formed on lipid nanoparticles compromises delivery
efficiency of mRNA cargo*, DOI `10.1101/2025.01.20.633942`.

Both original and retest agent feedback remain unabridged under the task's
`outputs/table-cell-audit-extended/`, along with the complete MCP transcript.
The retest demonstrates ingestion/retrieval availability; cell correctness is
validated separately against rendered PDF tables.

## Next use

Reuse the configured isolated bridge for further audits. A fresh data directory
must receive model settings explicitly; production credentials must never be
silently discovered by ordinary application code.
