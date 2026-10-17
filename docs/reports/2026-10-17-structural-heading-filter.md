# Structural heading filter repair

Author affiliations survived retrieval because their body contains ordinary prose while the identifying section label lives in `evidence_objects.caption`. The existing authoritative-body check used that field only for exact bibliography headings. Source labels such as `Contributor Information []` therefore remained eligible and sometimes ranked ahead of scientific results.

The shared pure filter now recognizes exact bibliography, author-contribution/information, contributor-information, and acknowledgement headings. It normalizes a terminal source-node locator and a section number. Full anchoring preserves scientific headings containing words such as “contribution” or “reference”; it does not classify by topic or author identity. The authoritative view/body identity checks remain required. Citation text, stored bodies, and emitted evidence content are unchanged.

The evidence-policy version increases from 1 to 2, while the body version remains 1. Both runtime filtering and new experiment projections use the same structural decision. Historical policy-1 indices and manifests remain untouched; a new policy-2 projection is required before claiming a comparison using policy-2 index prefilters. The runtime postfilter can operate on existing source records without regenerating their embeddings.

## Verification

A read-only audit evaluates the actual old and new policy functions in separate processes over all 82,201 stored text lexical views in a closed experiment snapshot. Runtime eligibility decreases from 72,603 to 71,871; index eligibility decreases from 78,149 to 77,417. All 732 changed views move from eligible to excluded. Body hashes and body-source attribution remain identical for every view.

The newly excluded views include 87 contributor-information views, acknowledgements, author contributions, and four Roman-numbered reference views. Existing judged pools contain nine question/passage pairs among the changed views; all nine are grade 0. No already judged direct passage is removed. This limited label overlap is not a human review of every removed body and does not establish a new overall precision value.

Twenty-three offline checks pass, covering exact metadata labels, scientific-heading counterexamples, a real affiliation view, and invalid parent identity. TypeScript and targeted ESLint pass. Artifacts: `../es-experiment/quality-round/structural-heading-audit-v2/`, including frozen views, both evaluations, the changed-view inventory, and check results.

Current state: implementation is committed in the isolated worktree while the unchanged main checkout completes the frozen evidence-sufficiency run. Next: measure the actual QuickSearch route with this repair, retain its exact returned passages for independent scoring, and merge only after the frozen run releases its source guard. This repair removes a concrete source of noise; the 80% objective remains unverified.
