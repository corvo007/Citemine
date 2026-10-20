# Scientific database tool guidance

## Why

The user requested explicit agent guidance for selecting databases from a research question, querying complementary sources separately, and synthesizing their records. Previously the tools listed supported sources and syntax but left source selection and query order mostly implicit.

## Change

- MCP tool descriptions now assign source selection to the agent, with one source per search call and separate calls for cross-source questions.
- The shared database guide describes each source's evidence scope and accepted inputs, plus the dedicated ClinicalTrials.gov/openFDA tools and the paper-search workflow.
- Five optional workflows cover protein/target assessment, compound activity, expression datasets, clinical development, and approval/safety. They explain identifier dependencies and allow independent lookups in parallel.
- Source unavailability leads to continued use of relevant available sources with explicit coverage gaps. Source attribution, context, conflicting evidence and duplicate underlying studies remain visible in the synthesis.
- Shared Zod parameter descriptions clarify source choice, accepted resource/taxon filters and source-specific IDs.
- Deep Research already uses `DATABASE_GUIDE` and the same schemas, so it receives the updated guidance without a separate copy.

This changes descriptions only, with no additional provider, query executor or forced all-source workflow.

## Validation and status

- TypeScript, changed-file ESLint, Prettier and `git diff --check` passed.
- A fresh isolated MCP server exposed the new descriptions and parameter schema in `tools/list`; the served guide contained all five workflows.
- An independent agent used only the tool interface for a human EGFR question, selected UniProt, ChEMBL and Reactome, and read records from all three. It passed the returned UniProt accession to target/pathway searches and the ChEMBL target ID to activity search.
- The agent incorrectly supplied `taxonId` to Reactome once despite the parameter description; the existing validator rejected it and the agent retried successfully without that filter. This is not a zero-error behavior guarantee.
- After its feedback, the guide explicitly says to omit `taxonId` for Reactome. Record-reading guidance now recommends `section=index` for large records and explicitly maps returned `nextCursor` to the next request's `cursor`. Original blackbox feedback is retained without rewriting.
- The blackbox is scoped to database selection/read/synthesis, not a full paper-ingestion validation or a live check of all 14 providers.

## Next

No further implementation is required for this request. Existing long-lived MCP/backend processes must load the updated source/build before exposing the new guide; no production process was restarted during validation.
