# CiteMine MCP retest: feedback (2026-11-23)

Scope: only `mcp__citemine__*` tools were used. No source code, docs or files outside this folder were read. Nothing was ingested or changed. Record reads were retrieved 2026-11-23 (timestamps in the tool output).

## Q1. GLP-1 receptor (UniProt P43220)

Tool calls:
1. `database_guide` (no args). Returned the source-selection guide. Read it for the UniProt query syntax and the reading rules (default read = core + section index).
2. `search_database` {source: "uniprot", query: "P43220"}. One hit: P43220, "Glucagon-like peptide 1 receptor", taxon 9606.
3. `get_database_record` {source: "uniprot", id: "P43220"}. "Section: core". Complete in one page (3020 chars). Gave function and subcellular location ("Cell membrane", "Multi-pass membrane protein"). No residue ranges. The index lists `features: Sequence features (14434 characters)`.
4. `get_database_record` {source: "uniprot", id: "P43220", section: "features", maxChars: 16000}. "Section: features". Complete in one page. Gave the Signal, Topological domain and Transmembrane entries.

Answer:
- Subcellular location: Cell membrane (SL-0039). Topology: multi-pass membrane protein (SL-9909).
- Membrane topology (UniProt features, evidence PubMed:28514449):
  - Signal peptide 1–23.
  - Extracellular N-terminus 24–139.
  - TM1 140–164, cytoplasmic 165–175.
  - TM2 176–201, extracellular 202–227.
  - TM3 228–251, cytoplasmic 252–265.
  - TM4 266–290, extracellular 291–305.
  - TM5 306–328, cytoplasmic 329–348.
  - TM6 349–370, extracellular 371–383.
  - TM7 384–404, cytoplasmic C-terminus 405–463.
- Main function (core `function`, PubMed refs in record): G protein-coupled receptor for GLP-1. Ligand binding activates adenylyl cyclase and raises intracellular cAMP. Regulates insulin secretion in response to GLP-1 (By similarity).
- Source: UniProt P43220, version 222 (2026-11-04).

## Q2. LAT1 / SLC7A5 (UniProt Q01650): L-leucine Km

Tool calls:
1. `search_database` {source: "uniprot", query: "Q01650"}. One hit: Q01650, "Large neutral amino acids transporter small subunit 1".
2. `get_database_record` {source: "uniprot", id: "Q01650"}. "Section: core". Only page 1 read (8844 chars total, returned to offset 7934, `nextCursor` present). I did not follow the cursor. The index lists `kinetics: Kinetics and biophysical properties (2768 characters)`.
3. `get_database_record` {source: "uniprot", id: "Q01650", section: "kinetics"}. "Section: kinetics". Complete in one page.

Answer. UniProt records three Km values for L-leucine in `michaelisConstants`:
- 19.7 µM (L-leucine, PubMed:11557028).
- 46 µM (leucine, in the presence of choline chloride, PubMed:11564694).
- 100.5 µM (L-leucine, PubMed:12225859).
- The record notes that Km/Vmax in PubMed:11564694 and PubMed:12225859 were measured for the SLC7A5/SLC3A2 heterodimer.
- Also listed: Vmax for L-leucine 23878 pmol/min/mg (PubMed:12225859).

## Q3. Semaglutide in PubChem

Tool calls:
1. `search_database` {source: "pubchem", query: "semaglutide"}. One hit: CID 56843331, "semaglutide".
2. `get_database_record` {source: "pubchem", id: "56843331"}. "Section: core". Page 1 of 12526 chars (returned to offset 7582, `nextCursor` present). Identity, computed properties and the atom/stereo counts appeared on this page. I did not follow the cursor or read `properties` by name.

Answer (PubChem CID 56843331):
- Molecular formula: C187H291N45O59.
- Molecular weight: 4114 (the record shows no units and no decimals).
- XLogP3-AA: -5.8.
- Hydrogen-bond donors: 57. Hydrogen-bond acceptors: 63.
- Also: exact mass 4112.1187318; 30 chiral centres defined.

Caveat: the record is for the compound CID as PubChem computes it. It does not say whether this is a salt form or a specific acylated variant. I did not check that.

## Q4. Ozempic (Drugs@FDA NDA209637)

Tool calls:
1. `search_database` {source: "drugsfda", query: "NDA209637"}. One hit: NDA209637, "OZEMPIC" (sponsor NOVO).
2. `get_database_record` {source: "drugsfda", id: "NDA209637"}. "Section: core". Complete in one page (2876 chars). Gave the application, products, `original_approval` ("1 of 16 submissions") and the index line `supplements: ... (15 of 16 ...)`.
3. `get_database_record` {source: "drugsfda", id: "NDA209637", section: "supplements", maxChars: 16000}. "Section: supplements". Complete in one page (8194 chars).

Answer:
- Original approval: submission ORIG 1, status AP, status date 2017-12-05. Submission class "Type 1 - New Molecular Entity", standard review. The record has no field literally named "approval date"; I took the AP status date as the approval date.
- Total submissions listed: 16 (1 original + 15 supplements).
- Efficacy supplements (class code "Efficacy", 3 of the 15):
  - SUPPL 3: 2020-01-16.
  - SUPPL 9: 2022-03-28.
  - SUPPL 25: 2025-01-28.
- The other 12 supplements are labelling or CMC (manufacturing) submissions.
- Products: several strengths of OZEMPIC (SOLUTION, subcutaneous). Product 001 (2MG/1.5ML) is "Discontinued"; the others are "Prescription".
- Note: SUPPL 39's status date is 2026-05-05, but its letter and label are dated 2026-09-08. I report both as given; I did not resolve the discrepancy.

## Raw feedback on the tools

What was clear:
- The default `get_database_record` read (no `section`) worked as described for UniProt, PubChem and Drugs@FDA. Each returned a "Section: core" header, the core content, and an index of named sections with sizes.
- Named section IDs were self-explanatory for kinetics (Q2) and supplements (Q4). Both were found on the first try from the index.
- `database_guide` gave the reading rules and the query syntax (for example `gene:` prefixes) in one place.
- Single-hit searches for the exact IDs (P43220, Q01650, NDA209637) resolved cleanly.

What was confusing or missing:
- **Q1, section guessing.** The core's `location` section says "Multi-pass membrane protein" but gives no residue ranges. The residues are in `features`, and nothing in the index says "features" holds Transmembrane entries. I had to guess that section. A label such as "sequence features (transmembrane/topology)" in the index would help.
- **Core pagination is not obvious.** The UniProt Q01650 and PubChem core reads were longer than the default 8000 chars, so they returned `complete: false` with a `nextCursor`. The index says "core sections", not "core, page 1 of N". I did not follow these cursors; the data I needed was in the named sections or in the first page. An agent might not know whether the core is complete.
- **Section sizes vs. pages.** The index sizes (e.g. "features: 14434 characters") are above the default 8000-char page size, so the default `maxChars` silently splits some sections. Passing `maxChars: 16000` made them complete in one call. Nothing in the default output says to do that.
- **Drugs@FDA search description.** The search `description` shows a bare slash-separated list of marketing statuses ("Prescription / Discontinued / Prescription ..."). It is unclear what this list means, and it does not match the product numbering in the core record.
- **PubChem units.** `Molecular Weight: 4114` has no unit and no decimal precision. `Log P (XLogP3-AA)` is a clear label, but the molecular weight is ambiguous.
- **Cursors.** The nextCursor is opaque. I did not need to use it, but the rules ("keep source/id/section unchanged") were clear when I read them.
- **Error messages.** None occurred during this run.

Where I had to guess:
- Q1: which section holds the transmembrane residues (I guessed `features`; it was right).
- Q4: that the AP status date is the "original approval date" (the record does not label it that way).
- Q3: that the PubChem core page with the properties is the complete property set (I did not read the `properties` section by name or follow the cursor).

What I expected but did not get:
- No single `section` that gives "all transmembrane residues" in one line; they are in `features` among many other feature types.
- No explicit "approval date" field in the Drugs@FDA original-approval block.
- No units for PubChem's molecular weight.

## Did the default read give what was needed?

- **Q1:** Partly. The default read gave location, topology class and function. The residue ranges needed a named section (`features`).
- **Q2:** No. The Km values are not in the core; I needed `section: "kinetics"` (found from the index).
- **Q3:** Yes. The formula, molecular weight, XLogP and H-bond counts all appeared on the default core page for PubChem.
- **Q4:** Partly. The default read gave the product list, the original approval and the count "16 submissions". The efficacy supplements and their dates needed `section: "supplements"`.

Summary: the default read plus the section index was enough for about half the answers. The other half required naming a section from the index, which worked on the first try in both cases. The main problems were the core-pagination signals (`complete: false`, `nextCursor`) which were not explained, the default `maxChars` splitting sections silently, the ambiguous feature section for transmembrane residues, and the unlabelled molecular weight.
