# Source-record identity audit

A read-only audit of the 1,725-work frozen snapshot found no duplicate nonempty normalized DOI, PMID, PMCID, arXiv ID, content hash, or stored title fingerprint. Normalizing title case, Unicode compatibility characters, punctuation, and whitespace instead exposed two candidate duplicate pairs:

- `The effect of sedimentation and diffusion on cellular uptake of gold nanoparticles`: one record has PMID/PMCID and no DOI; the other has DOI `10.1038/nnano.2011.58` and no PMID/PMCID.
- `Cargo-specific recruitment in clathrin- and dynamin-independent endocytosis`: one record has PMID/PMCID and no DOI; the other has DOI `10.1038/s41556-021-00767-x` and no PMID/PMCID.

Neither pair occurs in any top-10 ranking of the completed index or instruction experiments. Neither occurs in the prospective evidence-checker pool (B-uncapped first 30 plus B first 10). They therefore do not change this round's reported source-record counts. No records were merged or modified. Title equality alone remains a candidate identity match, not a verified bibliographic merge.

Artifact: `../es-experiment/quality-round/work-identity-diversity-audit.json`, including the four record IDs and metadata, grouping rules, and pool-intersection checks. This audit does not establish independence between studies, corresponding authors, or research groups. Metrics should continue to say work IDs/source records.

The corpus has an identity-completeness gap: complementary DOI and PMID/PMCID records can evade identifier-only matching and the existing title fingerprints. Before a separate library cleanup, verify cross-identifier mappings against publication metadata, preserve all evidence/library memberships, and measure retrieval changes on a cloned corpus. No cleanup is part of the current frozen comparison.
