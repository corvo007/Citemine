# Patent-Pharma Linkage: Databases, APIs, and Cross-Reference Mechanisms

> Date: 2026-03-30
> Purpose: Survey patent databases that connect to pharmaceutical/drug development data for CiteMine integration
> Context: Drug patent lifecycle data is critical for pharma research — linking patents to approved drugs, academic papers, and generic competition timelines

## Summary Matrix

| Resource | Type | Free? | API? | Patent-Paper Link? | Patent-Drug Link? | Key Limitation |
|----------|------|-------|------|--------------------|--------------------|----------------|
| **FDA Orange Book** | Drug-patent registry | Yes | Download only (no REST) | No | **Yes** (NDA-patent) | No API; tilde-delimited files |
| **openFDA drugsfda** | Drug approval data | Yes | REST | No | Partial (NDA, no patent fields) | No patent/exclusivity in API |
| **Lens.org** | Patent + scholarly search | Free tier + paid | REST | **Yes** (NPL citations) | No | API quotas unclear; manual review |
| **USPTO PatentsView** | US patent data | Yes | REST | Partial (NPL text blobs) | No | NPL is unstructured text; migrating to ODP |
| **Google Patents / BigQuery** | Patent analytics | Free (BigQuery free tier) | SQL (BigQuery) | Partial (npl_text field) | No | Requires BigQuery; NPL unstructured |
| **EPO OPS** | EU patent data | Free tier | REST (OAuth) | Partial | No | 4GB/week free; rate-limited |
| **PatCit** | NPL citation dataset | Yes (open data) | BigQuery / Zenodo download | **Yes** (DOI/PMID extracted) | No | Static dataset; may lag updates |
| **Pat-INFORMED (WIPO)** | Medicine-patent gateway | Yes | **No API** | No | **Yes** (INN-patent) | Only 169 INNs; no programmatic access |
| **USPTO PTE Lists** | Patent term extensions | Yes | Download (Excel) | No | **Yes** (patent-drug-PTE) | Spreadsheet only; no API |
| **FDA Para IV List** | Generic challenges | Yes | Download (PDF) | No | **Yes** (ANDA-NDA-patent) | PDF only; no structured API |
| **DrugPatentWatch** | Commercial patent-drug DB | Paid | REST API | Limited | **Yes** (comprehensive) | Expensive; commercial license |
| **NBER Orange Book** | Historical patent-drug | Yes (open data) | Stata files | No | **Yes** (1985-2016) | Ends 2016; requires Stata |

---

## 1. FDA Orange Book

### What It Is
The Approved Drug Products with Therapeutic Equivalence Evaluations (Orange Book) lists all FDA-approved drug products with their associated patent and regulatory exclusivity information. It is the authoritative source linking US-approved drugs to the patents that protect them.

**URL:** https://www.fda.gov/drugs/drug-approvals-and-databases/orange-book-data-files

### Data Files (Tilde-Delimited Text)

Three files, updated monthly:

**product.txt** — Approved drug products:
| Field | Description | Format |
|-------|-------------|--------|
| Ingredient | Active ingredient(s), semicolon-separated, alphabetical | Text |
| DF;Route | Dosage form and route of administration | Text |
| Trade_Name | Brand name on labeling | Text |
| Applicant | Firm name (max 20 chars) | Text |
| Strength | Product strength | Text |
| Appl_Type | Application type (N=NDA, A=ANDA, BLA) | Char |
| Appl_No | FDA application number (NDA/ANDA/BLA number) | nnnnnn |
| Product_No | Product number within application | nn |
| TE_Code | Therapeutic equivalence code (AA, AB, BX, etc.) | Text |
| Approval_Date | Date of FDA approval | MMM DD, YYYY |
| RLD | Reference Listed Drug flag | Yes/No |
| RS | Reference Standard flag | Yes/No |
| Type | RX (prescription) / OTC / DISCN (discontinued) | Text |
| Applicant_Full_Name | Full firm name | Text |

**patent.txt** — Patent information linked to approved drugs:
| Field | Description | Format |
|-------|-------------|--------|
| Appl_Type | Application type (N/A/BLA) | Char |
| Appl_No | FDA application number (links to product.txt) | nnnnnn |
| Product_No | Product number (links to product.txt) | nn |
| Patent_No | US patent number | nnnnnnnnnnn |
| Patent_Expire_Date_Text | Patent expiration date (incl. extensions) | MMM DD, YYYY |
| Drug_Substance_Flag | Patent claims the drug substance | Y or null |
| Drug_Product_Flag | Patent claims the drug product (formulation) | Y or null |
| Patent_Use_Code | Use patent covering approved indication | Text |
| Delist_Flag | Sponsor requested patent delisting | Y or null |
| Submission_Date | Date FDA received patent info from NDA holder | Date |

**exclusivity.txt** — Regulatory exclusivity periods:
| Field | Description | Format |
|-------|-------------|--------|
| Appl_Type | Application type | Char |
| Appl_No | FDA application number (links to product.txt) | nnnnnn |
| Product_No | Product number | nn |
| Exclusivity_Code | Type code (NCE, ODE, PED, GAIN, etc.) | Text |
| Exclusivity_Date | Exclusivity expiration date | MMM DD, YYYY |

### Key Relationships
- **Join key:** `Appl_No + Product_No` links product.txt ↔ patent.txt ↔ exclusivity.txt
- One NDA can have multiple patents; one patent can appear in multiple NDAs
- NBER dataset: 5,511 unique patents across 2,173 distinct NDAs (1985-2016)

### Cross-Reference to USPTO
- Patent_No in Orange Book directly maps to USPTO patent numbers
- Can join with PatentsView `patent_id` field or BigQuery `publication_number`
- Patent_Expire_Date_Text reflects TRIPS adjustments + PTE but NOT maintenance fee non-payment (46% of patents expire early due to unpaid fees)

### Exclusivity Codes
| Code | Meaning | Duration |
|------|---------|----------|
| NCE | New Chemical Entity | 5 years |
| ODE | Orphan Drug | 7 years |
| PED | Pediatric (6-month extension) | 6 months |
| GAIN | Antibiotics (GAIN Act) | 5 years |
| PC | Patent Challenge (180-day ANDA exclusivity) | 180 days |
| CGT | Competitive Generic Therapy | 180 days |
| I | 3-year new clinical investigation exclusivity | 3 years |

### Programmatic Access Assessment
- **No REST API** — data available only as monthly downloadable zip files
- openFDA's drugsfda endpoint has NDA/product data but does NOT include patent or exclusivity fields
- For CiteMine: must download + parse tilde-delimited files; cache locally; update monthly
- NBER dataset provides cleaned historical data (1985-2016) in Stata format

### Sources
- [FDA Orange Book Data Files](https://www.fda.gov/drugs/drug-approvals-and-databases/orange-book-data-files)
- [NBER Orange Book Dataset Guide (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC10731339/)
- [FDA Orange Book Drug Data (Kaggle)](https://www.kaggle.com/datasets/thedevastator/fda-orange-book-drug-data)

---

## 2. Patent-Paper Linkage Mechanisms

### 2.1 Non-Patent Literature (NPL) Citations in Patents

Patents cite prior art including scientific papers. These "non-patent literature" (NPL) citations are the primary mechanism linking patents to academic publications.

**Challenge:** NPL citations are stored as free-text strings, not structured references. Example:
```
Smith et al., "Drug delivery nanoparticles," J. Pharm. Sci., vol. 105, pp. 1234-1240, 2016
```
Extracting DOIs/PMIDs requires NLP parsing of messy text fields with spelling errors, abbreviations, and inconsistent formatting.

**Data Sources for NPL Citations:**

| Source | NPL Records | Format | Access |
|--------|------------|--------|--------|
| USPTO PatentsView | 6+ million entries | Tab-separated (2.7 GB) | Free bulk download |
| EPO PATSTAT | Tens of millions | SQL tables | Subscription |
| Google BigQuery | ~98M patents with npl_text | SQL | Free tier |
| Lens.org | 110M+ patent docs indexed | REST API | Free tier + paid |

### 2.2 Lens.org — The Patent-Scholar Bridge (Best Option)

Lens.org is the most comprehensive free tool for patent-paper linkage. It has mined global patent literature for citations of scholarly work and created bidirectional links.

**Scale:** ~291.4 million scholarly works (from PubMed, CrossRef, Microsoft Academic) linked to citations in 110+ million patent documents.

**API Details:**

| Aspect | Detail |
|--------|--------|
| Base URL | `https://api.lens.org` |
| Auth | Bearer token (request via profile) |
| Patent search | `POST /patent/search` |
| Scholarly search | `POST /scholarly/search` |
| Get by ID | `GET /patent/{lens_id}` or `GET /scholarly/{lens_id}` |
| Schema versions | Patent v1.6.4, Scholarly v1.6.8 |
| Max terms query | 10,000 items per terms query |

**Patent Response — Citation Fields:**
```json
{
  "citations": {
    "patent_count": 15,
    "npl_count": 8,
    "npl_resolved_count": 6,
    "patcit": [
      { "document_id": "US-7654321-B2", "lens_id": "001-234-567-890-123" }
    ],
    "nplcit": [
      {
        "text": "Smith et al., J. Pharm. Sci. 2016...",
        "lens_id": "045-678-901-234-567",
        "external_ids": {
          "doi": "10.1234/jps.2016.001",
          "pmid": "27654321",
          "pmcid": "PMC5432109"
        }
      }
    ]
  },
  "cited_by": {
    "patents": [
      { "document_id": "US-9876543-A1", "lens_id": "002-345-678-901-234" }
    ]
  }
}
```

**Key Capability:** `nplcit` entries include resolved `lens_id` and `external_ids` (DOI, PMID, PMCID) — structured linkage from patent to scholarly article. The `npl_resolved_count` indicates how many NPL citations were successfully matched to scholarly records.

**PATCITE Tool:** Bulk lookup — paste up to thousands of DOIs or patent IDs, retrieve all citation relationships. Available via web UI at lens.org.

**Access Tiers:**
- **Trial (free):** Non-commercial/academic use; manual review required; quotas not publicly specified
- **Custom (paid):** Institutional/commercial use; negotiated quotas
- Up to 5 API tokens per account, each valid 1 year
- Rate limit headers: `x-rate-limit-remaining-request-per-month`, `x-rate-limit-remaining-record-per-month`

**Assessment for CiteMine:** Best single source for patent-paper linkage. The `nplcit.external_ids` field provides structured DOI/PMID that can directly cross-reference with our paper corpus. Free tier sufficient for initial integration; may need paid for production scale.

### Sources
- [Lens API Documentation](https://docs.api.lens.org/)
- [Lens Patent Response Schema](https://docs.api.lens.org/response-patent.html)
- [Lens Patent and Scholar API](https://support.lens.org/knowledge-base/lens-patent-and-scholar-api/)
- [WIPO Patent Analytics Handbook - Citations](https://wipo-analytics.github.io/handbook/citations.html)

### 2.3 PatCit — Open Dataset of Structured Patent Citations

An open-source project that applies NLP (spaCy, grobid/biblio-glutton) to extract and structure NPL citations from patents.

**Scale:** 40 million NPL citations from DOCDB classified into 9 categories with 90% accuracy.

**Extracted Identifiers:**
- DOI, PMID, PMCID (for bibliographic references)
- Technical document numbers (for standards)
- Accession numbers (for genetic databases)

**Access:**
- BigQuery: `patcit` dataset (interactive)
- Zenodo: Bulk download (https://zenodo.org/records/3710994)
- GitHub: https://github.com/cverluise/PatCit

**Assessment:** Complementary to Lens.org. PatCit provides pre-extracted structured data that can be loaded into CiteMine's SQLite. However, it's a static dataset — may lag behind current patent publications.

### Sources
- [PatCit Project](https://cverluise.github.io/PatCit/)
- [PatCit GitHub](https://github.com/cverluise/PatCit)
- [PatCit on Zenodo](https://zenodo.org/records/3710994)

### 2.4 Semantic Scholar — No Patent Data

Semantic Scholar's corpus focuses on published academic articles and preprints. **Patents are not included.** The API does not track patent citations to scholarly papers.

For patent-paper linkage, use Lens.org instead.

### 2.5 Google Scholar (Limited)

Google Scholar extracts citation information from both scholarly journal articles and US patents in the Google Patents database. However, there is no API — Google Scholar does not provide programmatic access. Useful for manual exploration only.

---

## 3. Drug Patent Lifecycle Data

### 3.1 Patent Term Extensions (PTE)

**What:** Under 35 U.S.C. 156, pharmaceutical patents can be extended to compensate for time lost during FDA regulatory review. Extensions can add up to 5 years, with total patent life not exceeding 14 years from product approval.

**Data Source — USPTO PTE Lists:**
- Applications filed within last 5 years: https://www.uspto.gov/patents/laws/patent-term-extension/patent-terms-extended-under-35-usc-156
- Granted PTEs: downloadable as Excel spreadsheet (updated through Dec 2025)
- **No API** — spreadsheet download only

**Fields in PTE data:**
- Patent number
- Drug product name
- Application number (NDA)
- Extension length (days)
- Extended expiration date
- PTE certificate number

**Cross-reference:** Patent number links to Orange Book `patent.txt` and USPTO patent databases.

### 3.2 Supplementary Protection Certificates (SPC) — Europe

**What:** European equivalent of PTE. National rights in each EU member state extending patent protection by up to 5 years (+ 6 months with pediatric extension).

**Data Sources:**
- No centralized EU SPC database with API
- National patent offices maintain individual SPC registries
- EPO does NOT grant SPCs (national competence)
- Some data available through commercial databases (e.g., Minesoft, Clarivate)

**Assessment:** SPC data is fragmented across 27+ national registries. No viable free programmatic source exists. Low priority for CiteMine Phase 1.

### 3.3 ANDA Paragraph IV Certifications

**What:** When a generic manufacturer files an ANDA with a Paragraph IV certification, they assert that the brand-name drug's patent(s) are invalid, not infringed, or unenforceable. This triggers the Hatch-Waxman 30-month stay and potential patent litigation.

**Data Source — FDA Para IV List:**
- URL: https://www.fda.gov/drugs/abbreviated-new-drug-application-anda/patent-certifications-and-suitability-petitions
- Format: **PDF only** (updated periodically, most recent April 2025)
- Fields: drug name, dosage form, strength(s), RLD NDA number, first Para IV submission date

**Fields in Para IV list:**
| Field | Description |
|-------|-------------|
| Drug Name | Brand name of reference listed drug |
| Dosage Form | Tablet, capsule, injection, etc. |
| Strength(s) | All strengths with Para IV filings |
| RLD/NDA No. | Reference listed drug NDA number |
| Date of First Substantially Complete ANDA | Date of first Para IV filing |

**Cross-reference:** RLD/NDA number links to Orange Book `Appl_No`.

**Assessment:** PDF format requires parsing (OCR or text extraction). Valuable for identifying drugs facing imminent generic competition. Historical archives available back to ~2000.

### Sources
- [USPTO PTE Information](https://www.uspto.gov/patents/laws/patent-terms-extended)
- [FDA Patent Certifications](https://www.fda.gov/drugs/abbreviated-new-drug-application-anda/patent-certifications-and-suitability-petitions)
- [USPTO-FDA Drug Patent Study (2024)](https://www.uspto.gov/initiatives/fda-collaboration/drug-patent-and-exclusivity-study-available)

---

## 4. CPC/IPC Classification for Pharmaceutical Patents

The Cooperative Patent Classification (CPC) system, jointly maintained by the USPTO and EPO, provides hierarchical classification of patent subject matter. Three main sections are critical for pharmaceutical patent search.

### 4.1 A61K — Preparations for Medical, Dental or Toiletry Purposes

The primary pharmaceutical classification. Covers compositions (mixtures of 2+ ingredients).

**Key Subgroups:**

| Group | Subject | Use |
|-------|---------|-----|
| **A61K 9/** | Physical form (tablets, capsules, injectables, patches, nanoparticles) | Drug delivery / formulation patents |
| **A61K 31/** | Organic active ingredients | Small molecule drug patents (most common) |
| **A61K 33/** | Inorganic active ingredients | Mineral-based therapeutics |
| **A61K 35/** | Undetermined constitution materials | Biological extracts, blood products |
| **A61K 36/** | Plant/fungal/algal preparations | Natural product drugs |
| **A61K 38/** | Peptides | Peptide therapeutics |
| **A61K 39/** | Antigens/antibodies | Vaccines, monoclonal antibodies |
| **A61K 41/** | Specific organic compounds not in 31-39 | Photodynamic therapy agents, etc. |
| **A61K 45/** | Active ingredients not elsewhere classified | Combination therapy patents |
| **A61K 47/** | Non-active ingredients (excipients) | Excipient / formulation patents |
| **A61K 48/** | Gene therapy (genetic material inserted into cells) | Gene therapy patents |
| **A61K 49/** | In vivo diagnostic preparations | Contrast agents, imaging |
| **A61K 51/** | Radioactive substances | Radiopharmaceuticals |

**A61K 31/ Deep Dive (Organic Active Ingredients by Chemical Class):**
| Subgroup | Chemical Class |
|----------|---------------|
| 31/045 | Hydroxy compounds (alcohols) |
| 31/05 | Phenols |
| 31/13 | Amines |
| 31/185 | Acids, anhydrides, salts |
| 31/33 | Heterocyclic compounds (largest group; further classified by ring heteroatom: O, S, N) |
| 31/395 | Compounds with N as only ring heteroatom (azetidines, pyrrolidines, piperidines, etc.) |
| 31/495-31/551 | Specific heterocyclic scaffolds (pyridines, pyrimidines, purines, benzodiazepines, etc.) |

**Classification Rule:** A composition is classified in the *last* applicable group of A61K 31/00-47/00.

### 4.2 A61P — Specific Therapeutic Activity (Secondary Classification)

A61P is always assigned alongside A61K or C07. It indicates what disease the drug treats — enabling therapeutic area-based patent search.

| Group | Therapeutic Area |
|-------|------------------|
| **A61P 1/** | Alimentary/digestive (ulcers, IBS, liver) |
| **A61P 3/** | Metabolism (diabetes, obesity, lipid disorders) |
| **A61P 5/** | Endocrine (thyroid, sex hormones, insulin) |
| **A61P 7/** | Blood (antithrombotic, anticoagulant, anemia) |
| **A61P 9/** | Cardiovascular (hypertension, arrhythmia) |
| **A61P 11/** | Respiratory (asthma, COPD, cough) |
| **A61P 13/** | Urinary (kidney, bladder, prostate) |
| **A61P 15/** | Genital/sexual (contraceptives, fertility) |
| **A61P 17/** | Dermatology (psoriasis, acne, wounds) |
| **A61P 19/** | Skeletal (arthritis, osteoporosis, gout) |
| **A61P 25/** | Nervous system (pain, epilepsy, Parkinson's, Alzheimer's, depression, psychosis) |
| **A61P 27/** | Sensory organs (glaucoma, eye, ear) |
| **A61P 29/** | Anti-inflammatory, NSAIDs |
| **A61P 31/** | Anti-infective (antibacterial, antiviral, antifungal) |
| **A61P 33/** | Antiparasitic (malaria, anthelmintics) |
| **A61P 35/** | Antineoplastic (cancer, leukemia, metastasis) |
| **A61P 37/** | Immunology (immunosuppressants, anti-allergy) |
| **A61P 43/** | Catch-all for unclassified therapeutic activities |

### 4.3 C07 — Organic Chemistry (Compounds Per Se)

When a patent claims the compound itself (not just its pharmaceutical use), it is classified in C07.

| Subclass | Subject | Pharma Relevance |
|----------|---------|------------------|
| **C07C** | Acyclic/carbocyclic compounds | Simple organic drug molecules |
| **C07D** | Heterocyclic compounds | **Most drug molecules** (>80% of approved drugs contain heterocycles) |
| **C07F** | Organometallic compounds | Metallodrugs (cisplatin, etc.) |
| **C07H** | Sugars, nucleosides, nucleotides | Antiviral nucleoside analogues |
| **C07J** | Steroids | Corticosteroids, hormones |
| **C07K** | Peptides | Peptide drugs, antibody fragments |

**Search Strategy for CiteMine:**
- **Drug formulation patents:** A61K 9/ (delivery) + A61K 47/ (excipients)
- **New chemical entity patents:** A61K 31/ + C07D/ (compound per se)
- **Biologic patents:** A61K 38/ (peptides) + A61K 39/ (antibodies) + C07K/ (peptides per se)
- **Indication-specific:** Combine A61K 31/ with A61P subclass (e.g., A61K 31/ + A61P 35/ for anticancer)
- **Gene therapy:** A61K 48/

### Sources
- [USPTO CPC Definition — A61K](https://www.uspto.gov/web/patents/classification/cpc/html/defA61K.html)
- [USPTO CPC Scheme — A61K](https://www.uspto.gov/web/patents/classification/cpc/html/cpc-A61K.html)
- [USPTO CPC Scheme — A61P](https://www.uspto.gov/web/patents/classification/cpc/html/cpc-A61P.html)
- [USPTO CPC Definition — C07D](https://www.uspto.gov/web/patents/classification/cpc/html/defC07D.html)
- [CPC Scheme PDFs — cooperativepatentclassification.org](https://www.cooperativepatentclassification.org/)

---

## 5. Existing Tools for Patent-Pharma Linkage

### 5.1 Commercial Tools

**DrugPatentWatch** (https://www.drugpatentwatch.com/)
- Most comprehensive commercial solution
- Links: Orange Book patents + USPTO patent data + FDA approvals + generic launches + clinical trials + supplier data
- REST API available (`/api.php`)
- Covers: US + global patents, abandoned/pending applications, drug formulation, Para IV challenges
- Pricing: Enterprise (contact sales); very expensive
- **Not viable for CiteMine's open-source layer**

**Minesoft OrangeBook** (https://secure.minesoft.com/orangebook/)
- Interactive Orange Book explorer
- Para IV monitoring
- Patent family analysis
- Commercial pricing

**IPDataLab** (https://ipdatalab.com/orange-book)
- Orange Book + Purple Book patent databases
- Linked FDA-approved drug/patent data
- Commercial pricing

### 5.2 Free / Open Alternatives

**Pat-INFORMED (WIPO)** (https://patinformed.wipo.int/)
- Partnership between WIPO and IFPMA (pharma industry)
- Search by INN (International Nonproprietary Name) to find patents per country
- Coverage: 169 INNs, 600 patent families, 14,000+ individual patents
- **Completely free and open access**
- **No API** — web search only
- Patent holders voluntarily submit data
- Best for: quick lookup of known drug's patent status globally
- Limitation: only covers drugs from participating pharma companies

**NBER Orange Book Dataset** (https://www.nber.org/research/data/orange-book-patent-and-exclusivity-data-1985-2016)
- Digitized, cleaned historical Orange Book data
- Stata (.dta) format: FDA-drug-patents.dta, FDA-drug-exclusivity.dta, reference tables
- Covers 1985-2016
- **Free and open access**
- Best for: historical patent-drug linkage analysis
- Limitation: ends at 2016; requires Stata or conversion to CSV

**FDA Orange Book Data Files** (direct download)
- Current monthly data as .txt files (tilde-delimited)
- Free; no registration required
- Can be automated: download monthly zip, parse, update local DB
- **Best free option for current patent-drug data**

**Google Patents + BigQuery**
- Free (1 TB/month free BigQuery tier)
- `patents-public-data.patents.publications` table: 98.2M rows
- Fields include: CPC codes, IPC codes, `citation.npl_text`, claims, abstract
- Can query by CPC code (e.g., `WHERE cpc.code LIKE 'A61K%'`)
- NPL citations available but unstructured (`npl_text` free-text field)
- **Best for**: large-scale patent landscape analysis with SQL

**Lens.org** (free tier)
- Already covered in Section 2.2
- Best free source for patent-to-paper citation linkage
- Search by CPC code, inventor, assignee, date range
- Returns structured NPL citations with DOI/PMID

**FDA drugdatabase.info** (https://drugdatabase.info/fda-orange-book-patents/)
- Google Sheets of all Orange Book patents (inception through Aug 2018)
- Obtained via FOIA request
- Free but not maintained/updated

### 5.3 Assessment for CiteMine

**Recommended integration priority for patent-pharma features:**

| Priority | Data Source | Integration Method | What It Enables |
|----------|-----------|-------------------|-----------------|
| **P0** | FDA Orange Book files | Monthly download → parse → SQLite | Drug-patent linkage for all FDA-approved drugs |
| **P0** | Lens.org API | REST API calls | Patent-to-paper citation lookup (bidirectional) |
| **P1** | USPTO PatentsView / ODP | REST API | Patent bibliographic data, CPC codes, claims |
| **P1** | PatCit dataset | One-time BigQuery/Zenodo import | Pre-extracted DOI/PMID from patent NPL citations |
| **P2** | EPO OPS | REST API (OAuth) | European patent data, legal status |
| **P2** | USPTO PTE Lists | Monthly download (Excel) | Patent term extension data |
| **P3** | FDA Para IV List | Periodic PDF parsing | Generic drug challenge tracking |
| **P3** | Pat-INFORMED | Manual/scraping (no API) | Global patent status by INN |
| **P3** | Google BigQuery | SQL queries | Large-scale patent analytics |

---

## 6. Cross-Reference Architecture for CiteMine

### Linking Keys Between Systems

```
FDA Orange Book                    USPTO / Lens.org
  Appl_No (NDA) ─────────────────→ Orange Book lookup
  Patent_No ──────────────────────→ USPTO patent_id / Lens patent doc_key
                                   → PatentsView patent_id
                                   → BigQuery publication_number
                                   → EPO OPS doc_number

Lens.org Patent
  nplcit.external_ids.doi ────────→ CrossRef / S2 / OpenAlex paper lookup
  nplcit.external_ids.pmid ───────→ PubMed paper lookup
  nplcit.lens_id ─────────────────→ Lens scholarly work

CiteMine Paper Corpus
  paper.doi ──────────────────────→ Lens scholarly API (find citing patents)
  paper.pmid ─────────────────────→ Lens scholarly API (find citing patents)

Drug Identity
  INN (generic name) ────────────→ Pat-INFORMED (global patent status)
  NDA number ─────────────────────→ Orange Book (patents + exclusivity)
  Active ingredient ──────────────→ openFDA drugsfda (approval data)
                                  → PubChem CID (chemical data)
                                  → RxNorm RxCUI (drug name normalization)
                                  → ChEMBL molecule_chembl_id (bioactivity)
```

### Data Flow for "Find patents related to this paper"
1. User queries a paper in CiteMine (has DOI or PMID)
2. Query Lens.org scholarly API: `POST /scholarly/search` with DOI filter
3. Get `lens_id` of the scholarly work
4. Query Lens.org patent API: search for patents where `nplcit.lens_id` matches
5. Return list of patents citing this paper, with patent metadata + CPC codes

### Data Flow for "Find papers cited by this drug's patents"
1. User searches for a drug (e.g., "atorvastatin")
2. Look up in local Orange Book data: find all Patent_No for that drug's NDA
3. For each patent number, query Lens.org patent API
4. Extract `nplcit.external_ids` (DOI, PMID) from each patent
5. Cross-reference with CiteMine paper corpus or fetch from PubMed/CrossRef
6. Return list of academic papers cited by the drug's patents

---

## 7. Key Findings and Recommendations

1. **Orange Book is the anchor.** It is the only authoritative, free source linking FDA-approved drugs to their specific patents. No API exists, but the monthly flat-file download is stable and parseable. CiteMine should ingest this first.

2. **Lens.org is the patent-paper bridge.** It uniquely provides structured DOI/PMID from patent NPL citations at scale. No other free service offers this. The free tier should be tested; production use may require paid access.

3. **NPL citation extraction is a solved problem.** The PatCit project (40M citations, 90% accuracy) and Lens.org's npl_resolved_count demonstrate that DOI/PMID extraction from patent text is feasible and available as pre-built datasets.

4. **No single API covers everything.** Patent-pharma intelligence requires stitching together 3-4 data sources (Orange Book + Lens + USPTO + domain DBs). This is actually a moat for CiteMine — commercial tools charge thousands for exactly this integration.

5. **CPC classification enables targeted search.** A61K + A61P + C07D covers >90% of pharmaceutical patents. These codes are available in Lens, PatentsView, BigQuery, and EPO OPS.

6. **Generic competition data is fragmented.** Para IV certifications (PDF), patent term extensions (Excel), and SPCs (27 national registries) lack unified programmatic access. DrugPatentWatch charges for this aggregation.

7. **Patent data is complementary to domain databases.** Combining Orange Book patents with ClinicalTrials.gov (clinical data), openFDA FAERS (safety data), and PubChem/ChEMBL (molecular data) creates the triangulated evidence that is CiteMine's differentiator.
