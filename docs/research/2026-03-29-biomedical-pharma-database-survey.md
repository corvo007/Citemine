# Biomedical & Pharmacological Domain Database Survey

> Date: 2026-03-29
> Purpose: Evaluate biomedical/pharmacological databases for pharmaceutical research integration
> Context: CiteMine 产品未来可能需要跨学术文献与药物数据的关联检索

## Summary Matrix

| Database | Free? | API? | Auth | Rate Limit | Pharma Relevance |
|----------|-------|------|------|-----------|-----------------|
| **DrugBank** | Academic XML free; API paid | REST (Clinical + Discovery) | API key | Unknown (commercial) | **Core** — DDI, targets, pathways |
| **ChEMBL** | **Completely free** | REST | None | ~1 req/s suggested | **Core** — bioactivity, compounds, targets |
| **UniProt** | **Completely free** | REST | None | Generous (303M req/mo total) | **High** — drug target proteins |
| **KEGG** | Website free (academic); FTP/API restricted | REST | None (API); Subscription (FTP) | ~3 req/s suggested | **High** — pathways, drug interactions |
| **PubChem** | **Completely free** | REST (PUG REST) | None | 5 req/s, 400 req/min | **Core** — compounds, bioassays |
| **RxNorm/RxNav** | **Completely free** | REST | None | Not specified | **Medium** — drug name normalization |
| **MeSH** | **Completely free** | REST + SPARQL | None | Not specified | **High** — term hierarchy for search |
| **Cochrane** | 摘要免费；全文 12 月 embargo 后 PMC 免费 | 内部 API 不对外；**走 PMC E-utilities** | PMC efetch | 无（PMC 限制） | **High** — Level I 证据，走 PMC 管线可集成 |
| **FAERS/openFDA** | **Completely free** | REST | API key (free) | 240 req/min (with key) | **High** — adverse events, safety signals |
| **Patents (EPO OPS)** | Free tier available | REST | OAuth 2.0 | 4GB/week (free) | **Medium** — drug patent landscape |
| **Patents (USPTO)** | **Completely free** | REST | Registration | Fair use | **Medium** — US patent data |

---

## 1. DrugBank

**URL:** https://go.drugbank.com/

### What It Is
Comprehensive drug database: 500K+ drug & drug products, drug-drug interactions, targets, enzymes, transporters, carriers, pathways, pharmacology, chemical structures, pricing.

### API Products
- **Clinical API** — healthcare software integration, DDI checker, prescribing info. Scoped by region (USA/Canada/EU). JSON responses.
  - Docs: https://docs.drugbank.com/
- **Discovery API** — research-oriented: drug targets, pathways, molecular data.
  - Docs: https://docs.drugbank.com/discovery/v1/

### Pricing & Licensing
| Tier | Cost | What You Get |
|------|------|-------------|
| **Website** | Free | Browse go.drugbank.com |
| **Academic License** | Free (apply) | XML + CSV bulk download, CC BY-NC 4.0 |
| **Academic+ License** | Paid (affordable) | Broader data + support |
| **Commercial API** | Contact sales | Clinical API / Discovery API access |

- Academic XML includes: drug targets, interactions, sequences, chemical properties, metabolism
- Non-commercial use by grant-funded groups is allowed under academic license
- Anything commercial requires commercial license

### Authentication
API key required for API products.

### Rate Limits
Not publicly documented; presumably governed by subscription tier.

### Relevance to Pharma Research
**Core database.** Drug-drug interactions, target-pathway relationships, ADMET data, and pharmacological profiles are fundamental for any drug research product. The free academic XML download is extremely valuable for building a local knowledge base.

### Integration Notes
- Academic XML download can be parsed locally (no API dependency)
- API is enterprise-priced; for CiteMine, local XML may be sufficient
- 1,500+ research institutions use it; cited in 58,000+ publications

---

## 2. ChEMBL (EMBL-EBI)

**URL:** https://www.ebi.ac.uk/chembl/

### What It Is
Open-access large-scale bioactivity database. Manually curated from medicinal chemistry literature. Contains 2M+ compounds, 15M+ bioactivity measurements, 15K+ targets.

### API Details
| Field | Value |
|-------|-------|
| Base URL | `https://www.ebi.ac.uk/chembl/api/data/` |
| Auth | **None** |
| Cost | **Completely free** |
| Rate Limit | ~1 request/second (suggested) |
| Formats | JSON, XML, YAML, SVG, SDF |
| Docs | https://www.ebi.ac.uk/chembl/api/data/docs |

### Available Endpoints (40+)
- **Molecules**: molecule, molecule_form, compound_record, compound_structural_alert
- **Targets**: target, target_component, target_relation, protein_class, binding_site
- **Activities**: activity, assay
- **Drugs**: drug, drug_indication, drug_warning, mechanism
- **Search**: substructure_search, similarity_search, connectivity_search
- **Other**: document, tissue, cell_line, organism, source

### Key Data Types
- IC50, Ki, EC50 potency measurements
- Mechanism of action
- ADMET properties
- Drug approval phases and clinical status
- Target binding and protein sequences

### Python Client
`chembl_webresource_client` — handles HTTPS, caching, filtering. Install: `pip install chembl_webresource_client`.

### Relevance to Pharma Research
**Core database.** Best open-source bioactivity data. Essential for structure-activity relationships, target identification, lead optimization. Directly complements DrugBank (DrugBank = approved drugs; ChEMBL = all measured bioactivities including preclinical).

---

## 3. UniProt

**URL:** https://www.uniprot.org/

### What It Is
Universal protein knowledgebase. 250M+ protein sequences with functional annotation, disease associations, pathway links, protein-protein interactions. Gold standard for protein data.

### API Details
| Field | Value |
|-------|-------|
| Base URL | `https://rest.uniprot.org/` |
| Auth | **None** |
| Cost | **Completely free** |
| Rate Limit | Not formally specified; handles 303M requests/month total |
| Formats | JSON, XML, TSV, FASTA, GFF, RDF, and more |
| Docs | https://www.uniprot.org/help/api |

### Available Databases
- **UniProtKB** — reviewed (Swiss-Prot) + unreviewed (TrEMBL) proteins
- **UniRef** — clustered sequences
- **UniParc** — comprehensive archive
- **Proteomes** — complete organism proteome sets
- **ID Mapping** — cross-reference mapping (up to 100K IDs per job)

### Drug Target Features
- Protein function, subcellular location, tissue specificity
- Disease associations (linked to OMIM, OrphaNet)
- DrugBank cross-references (UniProt ID <-> DrugBank target)
- Pathway membership (Reactome, KEGG links)
- Post-translational modifications
- 3D structure links (PDB)

### Relevance to Pharma Research
**High.** Drug target validation requires protein-level data. UniProt's cross-references to DrugBank/ChEMBL/PDB create a natural knowledge graph: Drug -> Target (DrugBank) -> Protein (UniProt) -> Structure (PDB) -> Pathway (KEGG/Reactome).

---

## 4. KEGG (Kyoto Encyclopedia of Genes and Genomes)

**URL:** https://www.kegg.jp/

### What It Is
Integrated database: biological pathways, diseases, drugs, genes, chemical substances. Famous for pathway maps. Maintained by Kanehisa Laboratories (Kyoto University).

### API Details
| Field | Value |
|-------|-------|
| Base URL | `https://rest.kegg.jp/<operation>/<argument>` |
| Auth | **None** (API); subscription (FTP bulk) |
| Cost | **Website free for academic**; FTP subscription; commercial license required |
| Rate Limit | ~3 requests/second (community convention) |
| Formats | Tab-delimited text, flat file, JSON, KGML, image (gif/png), RDF |

### Operations
| Operation | Description |
|-----------|-------------|
| `info` | Database statistics |
| `list` | List entries (e.g., `list/drug`) |
| `find` | Search by keywords (e.g., `find/drug/aspirin`) |
| `get` | Get entry details (e.g., `get/D00109`) |
| `conv` | ID conversion between databases |
| `link` | Cross-database links (e.g., drug->pathway) |
| `ddi` | **Drug-drug interaction detection** |

### Drug-Related Databases
- **DRUG** (D numbers): approved drugs
- **DGROUP** (DG numbers): drug groups by target/mechanism
- **drug_ja**: Japanese drug database
- **ndc/yj/yk**: drug product codes (USA/Japan)
- **atc/jtc**: ATC/JTC drug classification

### Licensing (Important!)
| User Type | Cost | Access |
|-----------|------|--------|
| Academic (individual website) | Free | Website + API |
| Academic (service provider) | $5,000/year | FTP + API + service rights |
| Academic (FTP individual) | $2,000/year | FTP download |
| Commercial | Contact Pathway Solutions | Commercial license required |

**KEGG is NOT a public database.** It is self-funded by Kanehisa Laboratories. Academic website browsing and API are free, but bulk FTP downloads and commercial use require paid subscriptions through Pathway Solutions (https://www.pathway.jp/).

### Relevance to Pharma Research
**High.** Pathway context is essential for understanding drug mechanisms: Drug -> Target -> Pathway -> Disease. The `ddi` operation for drug-drug interaction detection is directly useful. However, licensing restrictions limit commercial integration.

---

## 5. PubChem (NCBI)

**URL:** https://pubchem.ncbi.nlm.nih.gov/

### What It Is
World's largest open chemistry database. 110M+ compounds, 300M+ substances, 1.5M+ bioassays. Maintained by NCBI (NIH).

### API Details (PUG REST)
| Field | Value |
|-------|-------|
| Base URL | `https://pubchem.ncbi.nlm.nih.gov/rest/pug` |
| Auth | **None** |
| Cost | **Completely free** |
| Rate Limit | **5 req/s, 400 req/min, 300s server time/min** |
| Formats | JSON, XML, CSV, TXT, SDF, PNG |
| Docs | https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest |

### URL Structure
```
{base}/compound/cid/{CID}/property/{PropertyList}/{format}
{base}/compound/name/{name}/property/{PropertyList}/{format}
{base}/compound/smiles/{SMILES}/cids/{format}
```

### Three Databases
| Database | Content |
|----------|---------|
| **Compound** | Unique chemical structures (CID) |
| **Substance** | Depositor-supplied substance records (SID) |
| **BioAssay** | Biological assay results (AID) |

### Available Operations
- Property retrieval: molecular weight, formula, XLogP, TPSA, H-bond donors/acceptors
- Structure retrieval: SMILES, InChI, InChIKey, SDF
- Image generation: 2D/3D structure PNG
- Conformer access: 3D coordinates
- Bioactivity data: assay results, active/inactive compounds
- Similarity search, substructure search, superstructure search

### Dynamic Throttling
PubChem uses dynamic request throttling: limits can be lowered during high-load periods. Throttling info returned in HTTP response headers.

### Relevance to Pharma Research
**Core database.** The most comprehensive open chemical/bioassay resource. Essential for compound identification, property lookup, bioactivity screening. Complements ChEMBL (PubChem = broader coverage including HTS data; ChEMBL = curated medicinal chemistry).

---

## 6. RxNorm / RxNav (NLM)

**URL:** https://lhncbc.nlm.nih.gov/RxNav/

### What It Is
Standardized drug naming system developed by NLM. Maps between drug vocabularies (NDC, SNOMED, MeSH, ATC, First Databank, Micromedex, etc.). RxNav is the API portal.

### API Suite
| API | Purpose |
|-----|---------|
| **RxNorm API** | Drug name normalization, concept lookup (RXCUI) |
| **Prescribable RxNorm API** | Current prescribable drug content |
| **RxTerms API** | RxTerms dataset (clinical interface terms) |
| **RxClass API** | Drug classification (ATC, MeSH, NDF-RT, VA class) |
| **Drug Interaction API** | Drug-drug interaction checking |

### API Details
| Field | Value |
|-------|-------|
| Base URL | `https://rxnav.nlm.nih.gov/REST/` |
| Auth | **None** (no license needed) |
| Cost | **Completely free** |
| Rate Limit | Not formally specified |
| Formats | XML, JSON |

### Key Functions (35+)
- `findRxcuiByString` — normalize drug name to RXCUI
- `getDrugs` — get drug products for a name
- `getNDCs` — get National Drug Codes
- `getRelatedByRelationship` — traverse concept relationships
- `getApproximateMatch` — fuzzy matching
- `getSpellingSuggestions` — typo correction

### ATC Classification
Updated to ATC 2025. Maps RxNorm concepts to WHO ATC codes.

### Relevance to Pharma Research
**Medium.** Essential for drug name normalization (mapping between brand names, generics, NDCs, ATC codes). Less relevant for deep research but critical for data integration: if CiteMine encounters drug names in papers, RxNorm can normalize them to standard identifiers for cross-database linking.

---

## 7. MeSH (Medical Subject Headings)

**URL:** https://www.nlm.nih.gov/mesh/meshhome.html

### What It Is
NLM's controlled vocabulary of ~30,000 biomedical terms organized in a hierarchical tree. Used for PubMed indexing. Updated annually.

### API Details
| Field | Value |
|-------|-------|
| REST Endpoint | `https://id.nlm.nih.gov/mesh/{MeSH_ID}.json` |
| SPARQL Endpoint | `https://id.nlm.nih.gov/mesh/query` |
| Auth | **None** |
| Cost | **Completely free** |
| Rate Limit | Not specified |
| Formats | JSON, N-Triples (RDF), XML |
| Bulk Download | `mesh.nt.gz` (N-Triples) |

### Data Available
- **Descriptors** (D numbers): ~30,000 subject headings
- **Qualifiers** (Q numbers): subheadings (e.g., /pharmacology, /adverse effects)
- **Supplementary Concepts** (C numbers): chemicals, drugs, protocols
- **Tree Numbers**: hierarchical classification (e.g., D02.033.100 = Acetaminophen under Analgesics)

### Example REST Lookup
```
GET https://id.nlm.nih.gov/mesh/D015242.json
→ Returns Ofloxacin descriptor with tree numbers, scope notes, qualifiers
```

### SPARQL Capabilities
- Get all descendants of a descriptor (e.g., all drugs under "Analgesics")
- Traverse parent-child hierarchy
- Find related terms
- Cross-reference to pharmacological actions

### Relevance to Pharma Research
**High.** MeSH is the backbone of PubMed indexing. For CiteMine:
1. **Query expansion**: user searches "painkillers" -> expand to MeSH tree under "Analgesics" (D02.033)
2. **Concept hierarchy**: understand drug class relationships
3. **PubMed integration**: MeSH terms improve search precision in PubMed queries
4. **Term normalization**: map user's natural language to controlled vocabulary

---

## 8. Cochrane Library

**URL:** https://www.cochranelibrary.com/

### What It Is
Gold standard for systematic reviews in healthcare. Contains:
- **CDSR** (Cochrane Database of Systematic Reviews): full-text Cochrane reviews
- **CENTRAL** (Cochrane Central Register of Controlled Trials): 2M+ RCT/qRCT records
- **Clinical Answers**: point-of-care summaries

### API Availability

> **2026-04-06 更正**：原文写"No public API exists"，实际情况更复杂。详见 `docs/research/2026-04-06-cochrane-campbell-ecosystem-survey.md`。

**ReviewDB API** (`api.cochrane.org`) 存在但是**内部 API**——需要 Cochrane Archie 作者账号 OAuth2 认证，无公开注册入口，仅限综述作者访问其参与的综述数据。不可用于第三方产品。

**实际可行的接入路径**：
1. **PMC 全文**（最佳路径）：Cochrane 综述 12 个月 embargo 后全文进 PMC，Gold OA 即时进 PMC。通过现有 PubMed/PMC E-utilities (`efetch db=pmc`) 即可免费获取
2. **Crossref + 摘要**：embargo 期内可获取 DOI 元数据 + 摘要 + Plain Language Summary（始终免费）
3. **Cochrane Crowd 开放数据**：280K+ RCT 分类标签（XML，每日更新），非商业免费。`crowd.cochrane.org/DownloadData.php`
4. **PICO Ontology**：`data.cochrane.org/ontologies/pico/` 可免费下载 schema（JSON-LD/TTL），但 CC BY-NC-ND 许可（不可嵌入商业产品）

**不可行路径**：
- Wiley TDM API 需机构订阅 + 非商业限定
- PICO 标注数据无公开 SPARQL 端点
- CENTRAL 无独立 API（已被 PubMed + ClinicalTrials.gov 覆盖）

### Access Costs
- 摘要 + Plain Language Summary：**全球免费**
- Protocols：**CC-BY 4.0 开放获取**（2024 年底起）
- 全文综述：Green OA 12 个月后免费；Gold OA 即时免费；100+ 低中收入国家免费；UK/Ireland/Scandinavia/NZ/Australia/India 等国家级采购免费
- CENTRAL + Clinical Answers：需订阅

### Relevance to Pharma Research
**High，且可集成。** Cochrane 系统综述是 Level I 证据（最高级别）。接入方案：PMC 全文（12 个月后）+ Crossref 摘要（即时）。无需专用 Cochrane API——走现有 PubMed/PMC 管线即可。CiteMine 可在 DR 报告中标注"Cochrane 系统综述存在/不存在"作为证据确定性的额外信号。

---

## 9. FAERS / openFDA

**URL:** https://open.fda.gov/apis/drug/event/

### What It Is
FDA Adverse Event Reporting System. Contains voluntary reports of drug side effects, medication errors, and product quality complaints.

### FAERS vs openFDA: Key Differences
| Aspect | FAERS (raw) | openFDA API |
|--------|-------------|-------------|
| Data range | 1969-present | 2004-present |
| Update frequency | **Daily** (since Aug 2025) | **Quarterly** (3+ month lag) |
| Format | ASCII/XML quarterly files | JSON via REST API |
| Access | FAERS Dashboard + bulk download | Programmatic API |
| Data volume | Full historical | Subset (from 2004) |

### openFDA API Details
| Field | Value |
|-------|-------|
| Base URL | `https://api.fda.gov/drug/event.json` |
| Auth | API key (free, optional but recommended) |
| Cost | **Completely free** |
| Docs | https://open.fda.gov/apis/ |

### Rate Limits
| With API Key | Without Key |
|-------------|-------------|
| 240 req/min | 40 req/min |
| 120,000 req/day | 1,000 req/day |

API key is free; obtain at https://open.fda.gov/apis/authentication/.

### Other openFDA Endpoints
- `/drug/label.json` — drug labeling/SPL
- `/drug/ndc.json` — NDC directory
- `/drug/enforcement.json` — recall/enforcement reports
- `/drug/drugsfda.json` — drug approvals
- `/device/event.json` — medical device adverse events

### Relevance to Pharma Research
**High.** Adverse event data is critical for:
1. **Safety signal detection**: identify emerging drug safety concerns
2. **Literature validation**: cross-reference adverse events mentioned in papers
3. **Drug repurposing**: off-target effects may suggest new indications
4. **Regulatory intelligence**: track FDA enforcement actions

---

## 10. Patent Databases

### 10a. EPO Open Patent Services (OPS)

**URL:** https://developers.epo.org/

| Field | Value |
|-------|-------|
| Auth | **OAuth 2.0** (Consumer Key + Consumer Secret) |
| Registration | https://developers.epo.org/user/register |
| Cost | Free tier available; commercial negotiated |
| Free Tier Limit | **4 GB/week** data transfer |
| Formats | XML |
| Coverage | 130M+ patent documents from 100+ patent authorities (EPO, WIPO/INPADOC, national offices) |

**Key Endpoints:**
- `GET /patents/{id}` — patent details
- `GET /search/patents?q={query}` — search
- `GET /patents/{id}/images` — drawings
- `GET /patents/{id}/legal-status` — legal status
- `GET /patents/{id}/family` — patent family (INPADOC)

### 10b. USPTO PatentsView API

**URL:** https://patentsview.org/ (migrating to https://data.uspto.gov/ by March 2026)

| Field | Value |
|-------|-------|
| Auth | Registration required |
| Cost | **Completely free** |
| Rate Limit | Fair use policy |
| Coverage | US patents only |
| Format | JSON |

**Key Features:**
- Inventor/assignee disambiguation
- Citation network data
- CPC classification filtering
- ElasticSearch-based new API (PatentSearch)

**Note:** Legacy API discontinued May 2025; new PatentSearch API active. Migration to USPTO Open Data Portal (ODP) planned for March 2026.

### 10c. Lens.org

**URL:** https://www.lens.org/

| Field | Value |
|-------|-------|
| Auth | Registration (varies by user type) |
| Cost | Free for research/nonprofit; commercial pricing for bulk |
| Coverage | **140M+ patent records** + scholarly articles |
| Key Feature | **Citation linking between patents and scholarly articles** |

### 10d. Google Patents
**Status: No API.** Google Patents Search API has been deprecated. The website (patents.google.com) is still available for manual searches covering USPTO, EPO, and WIPO data.

### Relevance to Pharma Research
**Medium.** Pharmaceutical patent landscape analysis (freedom-to-operate, prior art, patent cliffs, generic entry timing) is important for drug development strategy but is a niche use case. For CiteMine's academic focus, patent data is secondary. However, Lens.org's patent-to-paper citation linking is interesting for understanding research-to-commercialization pathways.

---

## Integration Priority Assessment for CiteMine

### Tier 1 — High Value, Low Effort (Free + Good API)
| Database | Why | Integration Approach |
|----------|-----|---------------------|
| **PubChem** | Largest open chemistry DB, free, no auth | PUG REST for compound lookup when papers mention drugs/chemicals |
| **ChEMBL** | Best open bioactivity data, free, no auth | REST API for target/bioactivity enrichment |
| **MeSH** | Query expansion + PubMed optimization | REST/SPARQL for term hierarchy lookup |
| **RxNorm** | Drug name normalization, free, no auth | REST for standardizing drug names found in papers |
| **openFDA** | Adverse event data, free, generous limits | REST for safety signal cross-reference |

### Tier 2 — High Value, Moderate Effort (Free but Complex)
| Database | Why | Integration Approach |
|----------|-----|---------------------|
| **DrugBank** | Most comprehensive drug KB | Academic XML bulk download -> local SQLite |
| **UniProt** | Drug target protein data | REST for target validation cross-reference |
| **KEGG** | Pathway context for drug mechanisms | REST API (respect 3 req/s); watch licensing for commercial |

### Tier 3 — Valuable but Limited Access
| Database | Why | Limitation |
|----------|-----|-----------|
| **Cochrane** | Gold-standard systematic reviews | No API; can only link via PubMed |
| **Patent DBs** | Drug patent landscape | Niche use case; EPO OPS most comprehensive but XML-heavy |

### Not Recommended for Now
- **KEGG FTP** — $2K-5K/year subscription; API sufficient for lookups
- **DrugBank Commercial API** — enterprise pricing; academic XML covers research needs
- **Google Patents** — API deprecated; use EPO OPS or Lens.org instead

---

## Cross-Database Knowledge Graph Potential

The real power emerges when these databases are linked:

```
Paper mentions "metformin" (text)
  -> RxNorm: RXCUI 6809, ATC A10BA02
  -> DrugBank: DB00331 (targets: AMPK, complex I)
  -> UniProt: targets P54646 (PRKAA2), P03886 (MT-ND1)
  -> ChEMBL: 20,000+ bioactivity records for metformin
  -> KEGG: hsa04152 (AMPK signaling pathway), map04930 (Type II diabetes)
  -> PubChem: CID 4091 (compound properties, bioassays)
  -> openFDA: 150,000+ adverse event reports
  -> MeSH: D008687 (Metformin) under D02.033 (Biguanides)
```

This cross-linking could enable CiteMine to provide rich context cards alongside paper evidence: when a DR report mentions a drug, auto-link to target/pathway/safety data. This is a differentiator no current academic search tool offers.

---

## Sources

- [DrugBank](https://go.drugbank.com/) | [API Docs](https://docs.drugbank.com/) | [Academic License](https://go.drugbank.com/academic_research)
- [ChEMBL API Docs](https://chembl.gitbook.io/chembl-interface-documentation/web-services/chembl-data-web-services) | [Live API Explorer](https://www.ebi.ac.uk/chembl/api/data/docs)
- [UniProt API](https://www.uniprot.org/help/api) | [API Documentation](https://www.uniprot.org/api-documentation/uniprotkb)
- [KEGG API Manual](https://www.kegg.jp/kegg/rest/keggapi.html) | [KEGG Licensing](https://www.pathway.jp/en/licensing.html)
- [PubChem PUG REST](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest) | [Tutorial](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest-tutorial) | [Throttling](https://pubchem.ncbi.nlm.nih.gov/docs/dynamic-request-throttling)
- [RxNav APIs](https://lhncbc.nlm.nih.gov/RxNav/APIs/index.html) | [RxNorm](https://www.nlm.nih.gov/research/umls/rxnorm/index.html)
- [MeSH RDF](https://hhs.github.io/meshrdf/) | [MeSH Lookup](https://id.nlm.nih.gov/mesh/)
- [Cochrane Library](https://www.cochranelibrary.com/) | [About CENTRAL](https://www.cochranelibrary.com/central/about-central)
- [openFDA Drug Events](https://open.fda.gov/apis/drug/event/) | [Authentication](https://open.fda.gov/apis/authentication/) | [FAERS Data](https://open.fda.gov/data/faers/)
- [EPO OPS](https://developers.epo.org/) | [USPTO PatentsView](https://patentsview.org/) | [Lens.org](https://www.lens.org/)
- [Patent API Comparison 2025](https://projectpq.ai/best-patent-search-apis-2025/)
