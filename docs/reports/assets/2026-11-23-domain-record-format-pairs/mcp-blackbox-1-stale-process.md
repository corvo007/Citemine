# CiteMine MCP black-box test: feedback

Session: 2026-11-23, tools used: `mcp__citemine__database_guide`, `search_database`, `get_database_record` only. No source code, docs or files outside this folder were read. Sources were read from tool outputs only.

---

## Q1. GLP-1 receptor (UniProt P43220)

### Tool calls
1. `ToolSearch` select `database_guide`, `search_database`, `get_database_record` — schemas loaded.
2. `database_guide` (no args) — long guide: source capabilities, reading rules, suggested query orders. Returned text, no error.
3. `search_database` source=`uniprot`, query=`P43220` — 1 hit: P43220 "Glucagon-like peptide 1 receptor", taxon 9606.
4. `get_database_record` source=`uniprot`, id=`P43220` (no section) — returned `Section: all` from offset 0, 65,165 chars total, page 1 = 7,908 chars, ended inside the Interaction list. Function, location and interaction text were visible; features were not reached. Cursor returned.
5. `get_database_record` section=`index` — 11 sections (overview, function, location, interaction, other_annotations, features, keywords, references, uniProtKBCrossReferences, sequence, extraAttributes) with character sizes.
6. `get_database_record` section=`features`, maxChars=16000 — full features list, complete in one page.

### Answer
- **Subcellular location:** Cell membrane (SL-0039). Topology: "Multi-pass membrane protein" (SL-9909), evidence PubMed:28514449.
- **Membrane topology (features, PubMed:28514449):** signal peptide 1–23; extracellular 24–139; TM1 140–164; cytoplasmic 165–175; TM2 176–201; extracellular 202–227; TM3 228–251; cytoplasmic 252–265; TM4 266–290; extracellular 291–305; TM5 306–328; cytoplasmic 329–348; TM6 349–370; extracellular 371–383; TM7 384–404; cytoplasmic 405–463.
- **Main function:** G protein-coupled receptor for GLP-1. Ligand binding activates adenylyl cyclase and raises intracellular cAMP. Also plays a role in regulating insulin secretion in response to GLP-1 (By similarity). Negative allosteric modulators NNC0640, PF-06372222 and MK-0893 inhibit the cAMP response.

Source: UniProt P43220, entry version 222 (2026-11-04).

---

## Q2. LAT1 / SLC7A5 (UniProt Q01650): Km for L-leucine

### Tool calls
1. `search_database` source=`uniprot`, query=`Q01650` — 1 hit: "Large neutral amino acids transporter small subunit 1", taxon 9606.
2. `get_database_record` section=`index` — 13 sections; `kinetics` ("Kinetics and biophysical properties", 2,768 chars) is listed.
3. `get_database_record` section=`kinetics` — michaelisConstants list and maximum velocities. Complete.
4. `get_database_record` section=`catalytic_activity`, maxChars=16000 — checked for Km; it holds only transport reactions with no constants. This call was not needed. The index title did not show that it had no Km.

### Answer
Km values for L-leucine recorded in the UniProt `kinetics` section:
- **19.7 µM** — "L-leucine", PubMed:11557028.
- **100.5 µM** — "L-leucine", PubMed:12225859. The record says this and the Vmax were measured for the SLC7A5/SLC3A2 (4F2hc) heterodimer. Vmax for L-leucine is 23,878 pmol/min/mg (same paper).
- **46 µM** — "leucine", in the presence of choline chloride, PubMed:11564694. Substrate is written as "leucine" without the L- prefix.

These three values differ by assay and substrate form, so the record does not give one single Km. Report all three with their source references. I did not pick one.

Source: UniProt Q01650, entry version 233 (2026-11-04).

---

## Q3. Semaglutide (PubChem)

### Tool calls
1. `search_database` source=`pubchem`, query=`semaglutide` — 1 hit: CID 56843331.
2. `get_database_record` source=`pubchem`, id=`56843331`, section=`index` — 4 sections: identity, properties, property_provenance, structure.
3. `get_database_record` (no section) — returned `Section: all`; page 1 (7,225 of 43,649 chars) covered identity, properties and the start of the SMILES/IUPAC text. Cursor returned.
4. `get_database_record` section=`properties` — computed properties, complete in 2 pages (cursor needed for the SMILES/IUPAC part; the numeric fields are on page 1).
5. `get_database_record` section=`property_provenance` — software/release per property, complete.

### Answer
- **Molecular formula:** C187H291N45O59
- **Molecular weight:** 4114 (PubChem "Molecular Weight"; unit not stated in the record, presumed g/mol)
- **XLogP:** −5.8 (Log P, XLogP3-AA)
- **H-bond donor count:** 57
- **H-bond acceptor count:** 63

Other values from the same section: exact mass 4112.1187318; rotatable bonds 151; TPSA 1650; heavy atoms 291; 30 chiral atoms.

Source: PubChem CID 56843331 (release 2025.09.15 per property_provenance).

---

## Q4. Ozempic (Drugs@FDA NDA209637)

### Tool calls
1. `search_database` source=`drugsfda`, query=`NDA209637` — 1 hit: "NDA209637 — OZEMPIC", sponsor NOVO.
2. `get_database_record` source=`drugsfda`, id=`NDA209637`, section=`index` — sections: application, products, original_approval ("1 of 16 submissions"), supplements ("15 of 16").
3. `get_database_record` (no section) — returned `Section: all`; page 1 (7,978 of 10,692 chars) covered application, products, the original approval and the start of supplements. The page ended inside supplement #39, so its `application_docs` looked empty in this read. Cursor returned.
4. `get_database_record` section=`supplements`, maxChars=16000 — all 15 supplements, complete in one page. Entry #39 showed its documents on this read.

### Answer
- **Original approval:** ORIG submission 1, status AP (approved), type "Type 1 - New Molecular Entity", review priority STANDARD. Submission status date **2017-12-05**. Linked label 2017-12-06, letter 2017-12-07, review document 2018-01-16.
- **Total submissions listed:** 16 (1 original + 15 supplements).
- **Efficacy supplements (submission_class_code EFFICACY):**
  - S-009: status date **2022-03-28** (letter 2022-03-29)
  - S-003: status date **2020-01-16** (letter 2020-01-17)
  - S-025: status date **2025-01-28** (letter 2025-02-07)
- **Other supplements:** 11 labeling, 1 manufacturing (CMC, S-039). Labeling status dates range from 2019-04-09 to 2026-08-27.
- **Products:** 7 product numbers for semaglutide (001 discontinued; the rest Prescription). Only products 001–007 are listed. The record does not show which strength is the original.

Source: Drugs@FDA NDA209637, record version 2026-11-20. Dates are FDA submission status dates. Linked letter/label dates are given for reference. The record says a supplement approval date is not the original approval date.

---

## Raw feedback on the tools

### What was clear
- `search_database` results are clear. Each hit shows a title, taxon, and a "coverage" line that states what the source is good for (e.g. "annotations are not new independent experiments"). That line is useful.
- The `section=index` output is good. It gives the section ID, title and size in characters for each section. The IDs were easy to use and matched the record headings. For drugsfda the titles include counts ("1 of 16 submissions", "15 of 16"), which answered question 4 at a glance.
- Section IDs worked first time for `features`, `kinetics`, `properties`, `property_provenance`, `supplements`.
- The `Retrieved` and `Version` header lines are useful for citation.
- No tool returned an error during this test. No cursor was rejected.

### What was confusing or not as described
1. **The default read does not return "core sections plus index".** The tool description and the guide say a read without `section` returns the source's core sections and an index of every section. In practice, the default read returned `Section: all` from offset 0 for all three sources I read this way. It did not show the section index. For UniProt P43220 it covered only the first ~8k chars of the record, and the features section (TM residues) was not reached. For PubChem and Drugs@FDA the same happened. I only found the section list by calling `section=index` separately.
2. **The header says `Section: all` even though I passed no section.** This is ambiguous. It is not clear whether the default is "all" or "core". The label should say which.
3. **Page cut-off hides entry boundaries.** In the drugsfda default read, the page stopped inside supplement #39, so its `application_docs` appeared empty. That looks like missing data but it was only the page boundary. A note such as "cut mid-entry, continue with nextCursor" in the page body would help.
4. **Default `maxChars` is 8000**, so almost every real record needs several pages with the default settings. I used 16000 for the features and supplements sections. A larger default, or a per-page hint in the response, would save calls.
5. **Cursors are opaque base64 strings.** I could not tell how much was left (the total was known only for the header's character count). I did not need to decode them.
6. **Section titles do not tell you what is inside.** "Catalytic activity" (UniProt) holds only transport reactions with no kinetic constants. I read it to look for Km and it was empty of constants. The "kinetics" section ID was the right choice, and the title "Kinetics and biophysical properties" was fine. A short description per section in the index would make a wrong guess cheaper.
7. **Units missing in one place.** PubChem "Molecular Weight: 4114" has no unit. I had to assume g/mol. The index could give units or a short note.
8. **Two or more values for one question.** UniProt has three L-leucine Km values under different papers, substrate forms and transporter states. The record does not say which is the canonical one. The tool gave me the data, but I had to decide how to report it.

### Places I had to guess
- Q2: which Km counts as "the" value. I reported all three and did not pick one.
- Q3: the unit of molecular weight (presumed g/mol).
- Q4: whether "efficacy supplements" means `submission_class_code` EFFICACY only (I used that) or also supplements with a labeling change that includes efficacy text. I used the class code.
- Q1: the membrane topology residues come from the features section with evidence PubMed:28514449; I did not check the primary paper.

### What I expected but did not get
- A section index in the default read (see point 1).
- A way to tell from the index which section holds kinetic constants (e.g. a short tag or description).
- For Q2, a single canonical Km value. The record does not give one.
- For Q4, supplement `application_docs` dates matching the `submission_status_date` shown in the index. Letter and label dates differ by 1–10 days from the status date, and the record does not state which is the approval date.

---

## Whether a default `get_database_record` read gave what I needed

No. In all four questions the default read (no `section`) gave only part of what was needed, and each time I had to call `section=index` and then a named section:
- Q1: default read did not reach the features section; needed `features` by ID.
- Q2: default read was not used for the answer; `index` then `kinetics` gave the Km list.
- Q3: default read gave the numeric properties on page 1 (identity, computed properties). The `properties` ID read was still needed to get them cleanly without the SMILES/IUPAC text in between.
- Q4: default read gave the original approval and the start of supplements; needed `supplements` by ID to get all 15 entries without the page cut.

So a default read is useful for orientation, but not sufficient for any of the four answers. A named section was needed every time.
