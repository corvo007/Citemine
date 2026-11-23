# CiteMine MCP black-box run: eight changed sources

Run date: 2026-11-23. Only `mcp__citemine__*` tools were used (`database_guide`, `search_database`, `get_database_record`). No source code, docs or files outside this folder were read. Each entry below lists every call in order.

Note on the `Section:` header: every record read returned a `Section: <name>` line in its header. Those values are recorded per call below.

---

## Q1. jRCT: jRCT2051260030 (BNCT trial)

Calls:
1. `search_database` source=jrct query=`jRCT2051260030`. Returned 10 unrelated trials (total 689). The exact ID was not matched; the target record was not in the first page.
2. `get_database_record` source=jrct id=`jRCT2051260030` (no section). Header `Section: core`. Returned the full registration block: study type, purpose, phase, disease and status.
3. `search_database` source=jrct query=`ホウ素中性子捕捉療法` (BNCT in Japanese). Total 16; first hit was jRCT2051260030. Used only to confirm the ID.

Answer:
- Title: Phase 3 randomised open-label comparative study of boron neutron capture therapy (BNCT) in recurrent IDH-wildtype glioblastoma after radiotherapy and temozolomide (public title: BNCT-VERGE).
- Purpose: to verify the clinical effect of BNCT using SPM-011 (borofalan 10B), BNCT30 and DE-01 in this population.
- Design: randomised, open-label, parallel-group, controlled (control = best physician's choice, e.g. bevacizumab). Phase 3. Planned sample size 48. Interventional, treatment purpose, no placebo, no masking. Primary outcome: overall survival.
- Target disease: recurrent glioblastoma, IDH-wildtype.
- Recruitment status: 募集中 (recruiting). Record last public update 令和8年7月9日 (9 July 2026).

Record values used: `Registration` block (研究の種別 医師主導治験; 試験のフェーズ 3; 対象疾患名 再発膠芽腫（IDH遺伝子野生型）; 進捗状況 募集中; 研究・治験の目的 …); part-7 design fields (盲検化 非盲検; 割付け 並行群間比較; 実施予定被験者数 48) in the core text.

---

## Q2. CTIS: EU CT 2025-523772-22-00

Calls:
1. `search_database` source=ctis query=`2025-523772-22-00`. One hit, same ID.
2. `get_database_record` source=ctis id=`2025-523772-22-00` (no section). Header `Section: core`. Returned the index: overview, identifiers, trial_information, eligibility, products, sponsors, national_parts, application, events, documents, translations. Core text included overview (member states) and trial_information (endpoints).
3. `get_database_record` source=ctis id=`2025-523772-22-00` section=`eligibility`. Header `Section: eligibility`. Returned the inclusion/exclusion lists.

Answer:
- Title: Phase 3 randomised open-label trial of maridebart cafraglutide once monthly vs semaglutide once weekly as add-on to metformin ± SGLT-2 inhibitor in type 2 diabetes. Sponsor: Amgen Inc.
- Primary endpoint: change from baseline in HbA1c (`primaryEndPoints` id 1115481). Main objective is non-inferiority on glycaemic control.
- Member states concerned (6): Germany, Poland, Romania, Greece, Czechia, Hungary. CTIS status: Authorised (decision 2026-11-16 to 2026-11-20 per state). Trial region: Both (EU/EEA and outside).
- Two exclusion criteria: (a) Type 1 diabetes, history of ketoacidosis, hyperosmolar state/coma, or any diabetes other than T2D (criterion 1); (b) history of chronic pancreatitis (criterion 10). Other examples: acute pancreatitis within 180 days; CV event within 60 days; NYHA class IV heart failure.

Record values used: `overview` → `memberStatesConcerned`; `trial_information` → `endPoint.primaryEndPoints[0]`; `eligibility` → `principalExclusionCriteria` numbers 1 and 10.

---

## Q3. EudraCT 2017-003473-34 (legacy EU CTR)

Calls:
1. `search_database` source=euctr query=`2017-003473-34`. One hit: `2017-003473-34/SE`. Result snippet showed "Trial results: View results".
2. `get_database_record` source=euctr id=`2017-003473-34/SE` (no section). Header `Section: core`. Index lists section-0 to section-p and `links`. No results section is listed in the index.
3. `get_database_record` id=`2017-003473-34/SE` section=`all`. Header `Section: all`. Text paged at 7376 chars; I read page 2 with the nextCursor. The `Links` section contains "View results: https://www.clinicaltrialsregister.eu/ctr-search/trial/2017-003473-34/results".
4. `get_database_record` id=`2017-003473-34/SE` section=`raw`. Header `Section: raw`. Same protocol sections; no results content.
5. `get_database_record` id=`2017-003473-34/results` (no section). Header `Section: all`. Returned the posted results record (clinical trial results, v1, first published 19 Mar 2021). I constructed this ID by appending `/results` to the protocol ID, based on the URL in the Links section. The search did not return it.
6. `get_database_record` id=`2017-003473-34/results` section=`index`. Header `Section: index`. Two sections: `resultContent` (40,582 chars) and `links`.
7. `get_database_record` id=`2017-003473-34/results` section=`resultContent` maxChars=16000 with a cursor copied from call 3. Error: "Reading cursor does not match this record/section/version. Restart without cursor using the same record and section." (My mistake: the cursor belonged to a different section read.)
8. `get_database_record` id=`2017-003473-34/results` section=`resultContent` maxChars=16000 (no cursor). Header `Section: resultContent`. Endpoint data is on this first page; the next page continues to the secondary endpoints.

Answer:
- Primary endpoint (protocol, E.5.1): change in body weight (%), weeks 20 to 68.
- Posted results: yes. Protocol record shows "Trial results: View results" (status Completed; global end of trial 2020-03-20). Results v1 published 19 Mar 2021.
- Primary endpoint result (resultContent, "Primary: Change in body weight (%)"): change from week 20 to week 68, in-trial observation period: semaglutide 2.4 mg −8.3 percentage points (SD 8.1, n=520) vs placebo +6.5 (SD 7.7, n=250). On-treatment period: −8.8 (7.8) vs +6.1 (7.7). Treatment difference (treatment-policy estimand, ANCOVA): −14.75 percentage points (95% CI −16.0 to −13.5), p<0.0001. Hypothetical estimand: −15.33 (95% CI −16.52 to −14.13).

Record values used: `euctr/2017-003473-34/SE` core (E.5.1, Summary "Trial results"); `euctr/2017-003473-34/results` resultContent "End points" section.

---

## Q4. EMA: Ozempic (EMEA/H/C/004174)

Calls:
1. `search_database` source=ema query=`Ozempic`. One hit: `EMEA/H/C/004174`.
2. `get_database_record` source=ema id=`EMEA/H/C/004174` (no section). Header `Section: core`. Single section `overview`; full metadata in core.

Answer:
- Authorisation status: Authorised (EC decision 11/06/2026; marketing authorisation date 08/02/2018; last updated 25/08/2026).
- Active substance: semaglutide.
- Therapeutic area: Diabetes Mellitus (`therapeutic_area_mesh`). Indication: type 2 diabetes in adults.
- ATC code: A10BJ06 (drugs used in diabetes).

Record values used: `overview` in `EMEA/H/C/004174` core.

---

## Q5. European Commission Union Register: Ozempic

Calls:
1. `search_database` source=eu_union query=`Ozempic`. One hit: `h1251`.
2. `get_database_record` source=eu_union id=`h1251` (no section). Header `Section: core`. Sections: overview, Indication, MAH, ATC, CurrentAnnexLink.

Answer:
- EU product number: EU/1/17/1251.
- Authorisation date: 2018-02-08 (last decision 2026-10-12; status Active).
- Marketing authorisation holder: Novo Nordisk A/S (Novo Allé, 2880 Bagsværd, Denmark).

Record values used: `overview` (EUNumber, AuthorisationDate, LastDecisionDate), `MAH`.

---

## Q6. Human Protein Atlas: SLC7A5 (ENSG00000103257)

Calls:
1. `search_database` source=hpa query=`SLC7A5`. One hit: `ENSG00000103257`.
2. `get_database_record` source=hpa id=`ENSG00000103257` (no section). Header `Section: core`. Index sections: identity, rna_animal_brain, rna_expression, protein_expression, subcellular, blood_and_clusters, cancer_prognostics. The core text included rna_expression, protein_expression and subcellular in full.

Answer:
- RNA tissue specificity: low tissue specificity; detected in all tissues. Tissue cell-type enrichment: testis, Sertoli cells.
- Subcellular location: main = plasma membrane and cytosol; additional = vesicles.
- Antibody reliability: Approved for both immunohistochemistry (IH) and immunofluorescence (IF). Antibodies HPA052673 and HPA056077. Protein tissue specificity: tissue enriched (cerebral cortex in the protein data).

Record values used: `rna_expression` (RNA tissue specificity, distribution), `subcellular` (main/additional), `protein_expression` (Reliability IH/IF: Approved).

---

## Q7. GEO: SLC7A5 dataset in human or mouse

Calls:
1. `search_database` source=geo query=`SLC7A5` taxonId=9606. Total 37; first page of 10 hits. Hits are mixed: some title-level matches (SLC7A5 in NK cells, lung adenocarcinoma, etc.), and several with no SLC7A5 in the title (endometriosis pain, long COVID NK cells, vasculitis kidney, vitamin D, Th17). I checked only the one I picked.
2. `get_database_record` source=geo id=`GSE339225` (no section). Header `Section: core`. Index: overview, summary, design, samples, people, files_and_relations, other.
3. `get_database_record` source=geo id=`GSE339225` section=`samples`. Header `Section: samples`. Lists 12 sample IDs (GSM9890555 to GSM9890566).

Answer:
- Accession: GSE339225 ("SLC7A5 Promotes Lung Adenocarcinoma Metastasis by Reprogramming Fatty Acid Metabolism via PPARA"). Public on 23 Jul 2026.
- Organism: Homo sapiens (A549 human lung adenocarcinoma cells). Platform GPL24676.
- Overall design: two groups of A549 cells, scrambled siRNA control vs SLC7A5 siRNA knockdown; oligo-dT mRNA libraries; paired-end RNA-seq.
- Number of samples: 12 (GSM9890555 to GSM9890566). The record does not give the per-group split.
- Caveat: GEO metadata only; no expression analysis was done.

Record values used: `overview`, `design` (Overall design), `samples` section.

---

## Q8. PMDA: Steboronine (borofalan 10B)

Calls:
1. `search_database` source=pmda query=`https://www.pmda.go.jp/drugs/2020/P20200410001/navi.html`. One hit: the review-report PDF `370738000_5130108021353_A100_2.pdf`, titled only "表示1" ("Display 1").
2. `get_database_record` source=pmda id=`https://www.pmda.go.jp/drugs/2020/P20200410001/370738000_5130108021353_A100_2.pdf` (no section). Header `Section: core`. The core text returned page 2 and page 3 text. Returned quickly; no visible delay.

Answer: The approval conditions (承認条件) are on page 2 of the 審議結果報告書 (review result report, dated 令和2年3月3日):
1. Formulate and properly implement a risk management plan (医薬品リスク管理計画).
2. Because domestic trial cases are very limited, conduct a use-results survey covering all cases until a set number of cases has been accumulated after marketing. Purpose: understand patient background and collect safety and efficacy data early to support proper use.

Product context from the same page: ステボロニン点滴静注バッグ9000 mg/300 mL; generic name borofalan (10B); applicant ステラファーマ株式会社; application 令和元年10月15日; approved 令和2年2月26日 committee; orphan/priority review designation (先駆け審査指定医薬品). Re-examination period 8 years.

Record values used: page-2 text in the core (承認条件 items 1 and 2).

---

## Tool feedback

### What was clear
- Source names and ID formats were clear from the `database_guide` and the `search_database`/`get_database_record` schemas. Searching by name or free text (jRCT BNCT Japanese term, GEO "SLC7A5", EMA "Ozempic", EU Union "Ozempic") gave usable leads.
- Default reads returned a header line `Version / Section: core` and an index of named sections with character counts. This made it easy to see what existed. For CTIS, `eligibility` was one named section; for GEO, `samples`; for euctr, `links`.
- The `index` section option on the results record listed `resultContent` and its size; useful.
- Error messages for cursor mismatch were clear about the remedy ("Restart without cursor using the same record and section").
- HPA and EU Union core reads contained the full answer; no extra section was needed.

### What was confusing or missing
1. **jRCT exact-ID search returns unrelated results.** `search_database` source=jrct query=`jRCT2051260030` returned 10 unrelated trials (total 689) and no hit for the exact ID. The record exists and reads fine by ID. A weaker model could conclude the trial is not in the registry. The guide describes jRCT as "free-text official registry search, then exact jRCT ID", which suggests exact-ID search should work. I had to fall back to a Japanese keyword search to find it.
2. **Euctr results record is not discoverable.** The protocol record shows "Trial results: View results" in the Summary and a URL in the `links` section, but no section or ID for the results record. The search does not return it. I had to infer the ID `2017-003473-34/results` from the URL. A weak model would have to guess or stop there. The `all` option is described as "every section" and "results panel", but for the protocol ID it does not include results.
3. **Cursor scope is per section.** A cursor from the `all` read was rejected for `resultContent`. The error message was clear, but a model may not know cursors are bound to section and record. Cursors are also bound to a specific `section` value, not just the record.
4. **GEO search relevance is loose.** The first page of 10 for "SLC7A5" included several datasets with no SLC7A5 in the title (endometriosis, long COVID, vasculitis, vitamin D). The result list alone does not show whether SLC7A5 is the subject. I had to choose by title. The `geo` core index shows "samples: Samples (371 characters)"; the character count does not tell you the sample count. A model has to read the `samples` section to count samples.
5. **PMDA search title is uninformative.** The search returned one PDF titled "表示1" ("Display 1"). Only the read showed that it is the review report (審議結果報告書). A model could mistake it for a label or leaflet.
6. **Default record sizes.** The jRCT core (8066 chars) and CTIS core (6895 chars) were complete for the questions; the jRCT core still reported `complete: false` with a nextCursor, so I had to decide whether the cut-off matched the question. Not a blocker here, but it was unclear whether more text was needed.
7. **HPA/EU sections.** Section names such as `rna_expression`, `protein_expression`, `subcellular`, `Indication`, `MAH`, `ATC` were clear. The `Section:` header made it easy to see what was returned.

### Places I had to guess or work around
- Q3: I built the results ID `2017-003473-34/results` from the Links URL. I did not get that ID from a tool output field.
- Q1: after the exact-ID search failed, I used a Japanese keyword search to confirm the ID. I then read the record directly by ID, which worked.
- Q7: I picked GSE339225 by title because it names SLC7A5 and is a human dataset. I did not check the other hits.
- Q8: I used the supplied landing URL to find the PDF. The PDF's sections are named page-2 to page-46; I read the core, which included page 2 with the approval conditions. This was correct but depended on reading the core, since the page-2 section is not called "approval conditions".

### Expected but not received
- A pointer or section for the posted-results record in the EUCTR protocol read.
- Sample count in the GEO core read.
- Exact-ID match for jRCT search.
- A descriptive name or title for the PMDA PDF beyond "表示1".

---

## Whether the default `get_database_record` read (no `section`) was enough

- **Enough without a named section:** Q1 (jRCT: purpose, phase, disease, status in core), Q4 (EMA: all metadata in core), Q5 (EU Union: overview, MAH, EU number, dates in core), Q6 (HPA: RNA specificity, subcellular, antibody reliability in core), Q8 (PMDA: approval conditions on page 2 in core).
- **Needed a named section:**
  - Q2 CTIS: exclusion criteria are in `eligibility`, not in the core. The primary endpoint and member states were in the core.
  - Q3 EUCTR: the primary endpoint was in the protocol core (E.5.1). The posted-result primary endpoint required the results record, found by an inferred ID, then the `resultContent` section (paged).
  - Q7 GEO: sample count required the `samples` section.
- The index in each default read was enough to find the right section name in every case where a named section was needed. The main gap was not the index but the lack of a pointer to related records (EUCTR results), which the index cannot solve.
