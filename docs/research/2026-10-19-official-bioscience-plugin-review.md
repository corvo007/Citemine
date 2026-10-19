# Official bioscience plugins: implementation review

Verified 2026-10-19. Scope: public source inspection, not installation or a DR run.

## Sources inspected

- [OpenAI Life Science Research](https://github.com/openai/plugins/tree/0722921d5542fc593105c27bd52630babd8b8c2a/plugins/life-science-research): README, research-router, ClinicalTrials client, generic REST helper, Open Targets GraphQL helper, HPA and UniProt skills.
- [Official target-prioritization workflow](https://learn.chatgpt.com/use-cases/target-prioritization): links the public repository and describes separate evidence families.
- [Anthropic Bio Research](https://github.com/anthropics/knowledge-work-plugins/tree/33eeda1e8fd856455b05479d13a0f85b5f803744/bio-research): README, CONNECTORS.md and .mcp.json.
- [Anthropic Life Sciences marketplace](https://github.com/anthropics/life-sciences/tree/e96556b637b56d6cc3a5ad33987009be9e60aa5c): ClinicalTrials and ChEMBL plugin manifests.

Downloaded source snapshots and the upstream tree SHAs are retained outside the repository in `outputs/domain-db-ecosystem-20261019/official-bio-plugins/` at the workspace root. No third-party code was installed or executed.

## What is actually public

OpenAI packages 50 skills, including a research router and direct Python REST/GraphQL clients. Its README says no plugin-local MCP/app connection is required. The router normalizes entities before selecting a small set of evidence families. The script implementations, rather than only marketing descriptions, were inspected.

Anthropic's Bio Research configuration lists 11 MCP entries (Benchling has an empty placeholder URL) and five analysis workflows, plus optional binary tools. Its public manifests expose service URLs, not the underlying implementation of each remote server. The two Anthropic repositories even use different hosts for ClinicalTrials/ChEMBL; a manifest alone does not verify service availability.

## Findings relevant to CiteMine

| Area | Observed implementation | CiteMine decision |
| --- | --- | --- |
| Entity identity | OpenAI router resolves gene/protein/disease/species/compound identifiers before retrieval | Preserve canonical IDs and organism; do not silently merge human/mouse or drug brand/ingredient |
| Routing | OpenAI selects the smallest useful set of sources; Anthropic uses tool categories | Publish source capability guidance and explicit source selection; avoid querying every database on every question |
| CT.gov paging | OpenAI client follows `nextPageToken` up to `max_pages`, reports counts and continuation | Expose bounded pages and continuation through MCP/CLI; keep query context |
| Completeness | Generic OpenAI helpers shorten strings to 240 characters and bound lists/depth; raw output is opt-in | Keep complete snapshots and provide lossless continuation; preview is not complete evidence |
| REST paging | Generic helper processes one response; it does not generally traverse service pagination | Implement service-specific cursors/offsets and distinguish upstream total from current response length |
| GraphQL errors | Open Targets helper checks response `errors`, even on HTTP success | Preserve GraphQL failure state instead of treating HTTP 200 as valid evidence |
| Persistence | Helpers can write raw payloads to local files | Retain query, version, source URL, timestamp and frozen snapshot in the existing citation/restoration pipeline |
| Scientific interpretation | Router separates association, expression, assay, cohort and clinical evidence | Retain source-specific evidence limits; database association scores are not treatment effects |

## Limits and scope

The account's plugin search did not return Life Science Research, but its public source and official documentation are accessible. This does not establish account installation eligibility. No private service internals were inspected. Remote Anthropic MCP availability/authentication was not tested.

The new 50-skill inventory is a reference catalogue. The current implementation scope remains the previously agreed nine sources, alongside CT.gov/FDA improvements. No inference is made that all 50 databases have been integrated or validated. Borrow architecture and API usage patterns; retain the project's TypeScript runtime and existing acquisition pipeline.
