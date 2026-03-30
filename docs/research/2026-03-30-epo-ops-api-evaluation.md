# EPO Open Patent Services (OPS) API Evaluation

> Date: 2026-03-30
> Purpose: Evaluate EPO OPS API for integration into CiteMine as a patent data source (domain database expansion)
> Status: Research complete

## 1. Overview

EPO Open Patent Services (OPS) is a RESTful web service providing access to the European Patent Office's patent databases. It covers **120+ million patent documents** from **106 patent-issuing organizations** worldwide, with legal status data from 100+ countries (470+ million legal status entries). Data includes bibliographic records, full-text (description + claims), patent family structures, legal status, classification hierarchies, and document images.

- **API version**: 3.2
- **Base URL**: `https://ops.epo.org/3.2/rest-services`
- **Auth endpoint**: `https://ops.epo.org/3.2/auth/accesstoken`
- **Response format**: XML (ST.36 schema, `ops:world-patent-data` root element); JSON available via BadgerFish convention (`Accept: application/json`)
- **Developer portal**: https://developers.epo.org/

## 2. Authentication

### OAuth 2.0 Client Credentials Flow

1. **Register** at https://developers.epo.org/user/register
2. After email confirmation, log in at https://developers.epo.org/user/login
3. Navigate to "My Apps" > "Add a new App"
4. System generates **Consumer Key** (client_id) and **Consumer Secret** (client_secret)

### Token Request

```
POST https://ops.epo.org/3.2/auth/accesstoken
Authorization: Basic base64(ConsumerKey:ConsumerSecret)
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials
```

Returns JSON with `access_token` (Bearer token, valid ~20 minutes).

### Authenticated Requests

```
GET https://ops.epo.org/3.2/rest-services/published-data/...
Authorization: Bearer {access_token}
Accept: application/xml
```

### Cost

| Tier | Traffic Limit | Cost |
|------|--------------|------|
| **Non-paying (Free)** | 3.5 GB/week | Free |
| **Paying** | Unlimited | EUR 2,800/year |

Free tier is sufficient for research-scale usage. Registration is free and instant.

## 3. Core Endpoints

All paths relative to `https://ops.epo.org/3.2/rest-services`.

### 3.1 Published Data Service

The primary service for retrieving patent document content.

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/published-data/search[/{constituent}]` | GET/POST | Search patents via CQL query |
| `/published-data/{type}/{format}/{number}/biblio` | GET/POST | Bibliographic data |
| `/published-data/{type}/{format}/{number}/abstract` | GET/POST | Abstract text |
| `/published-data/{type}/{format}/{number}/fulltext` | GET/POST | Full text (description + claims combined) |
| `/published-data/{type}/{format}/{number}/description` | GET/POST | Description section only |
| `/published-data/{type}/{format}/{number}/claims` | GET/POST | Claims section only |
| `/published-data/{type}/{format}/{number}/equivalents` | GET/POST | Simple patent family (equivalents) |
| `/published-data/{type}/{format}/{number}/full-cycle` | GET/POST | All publications of an application |
| `/published-data/{type}/{format}/{number}/images` | GET/POST | Image inquiry (metadata) |
| `/published-data/images/{country}/{number}/{kind}/{image-type}` | GET | Direct image retrieval |

**Path parameters:**
- `{type}`: `publication`, `application`, or `priority`
- `{format}`: `docdb` or `epodoc`
- `{number}`: Patent number in the specified format

**Search constituents:** `biblio`, `abstract`, `full-cycle`

### 3.2 Family Service (INPADOC)

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/family/{type}/{format}/{number}` | GET/POST | Patent family members |
| `/family/{type}/{format}/{number}/biblio` | GET/POST | Family + bibliographic data |
| `/family/{type}/{format}/{number}/legal` | GET/POST | Family + legal status |

Returns **INPADOC extended patent families** (members share at least one priority with at least one other member, directly or indirectly). The `is-representative` attribute designates the primary application.

### 3.3 Legal Service

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/legal/{type}/{format}/{number}` | GET/POST | Legal status events |

### 3.4 Register Service (EP patents only)

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/register/search[/{constituent}]` | GET | Search EP register |
| `/register/{type}/{format}/{number}/biblio` | GET/POST | Register bibliographic data |
| `/register/{type}/{format}/{number}/events` | GET/POST | Procedural events |
| `/register/{type}/{format}/{number}/procedural-steps` | GET/POST | Detailed procedural steps |
| `/register/{type}/{format}/{number}/upp` | GET/POST | Unitary patent data |

**Register search constituents:** `biblio`, `events`, `procedural-steps`, `upp`

### 3.5 Classification Service

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/classification/cpc/{class}[/{subclass}]` | GET | CPC hierarchy (supports `ancestors`, `navigation`, `depth` params) |
| `/classification/cpc/media/{media-name}` | GET | Classification media |
| `/classification/statistics/cpc` | GET | Classification statistics |
| `/classification/mapping` | GET | IPC/CPC mapping |

### 3.6 Number Service

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/number-service/{type}/{format}/{number}/{output-format}` | GET | Convert between number formats |

Supported conversions: DOCDB -> original/epodoc, EPODOC -> original, Original -> docdb/epodoc.

## 4. Patent Number Formats

### DOCDB Format
- Structure: `CC.number.KC` (country code, document number, kind code)
- Example: `EP.1000000.B1`
- Used by most API endpoints as the canonical format

### EPODOC Format
- Structure: `CCnumber` (concatenated, no kind code required)
- Example: `EP1000000`
- Compact format, suitable for some endpoints

### Original Format
- The number as filed/published by the issuing office
- Varies by country

## 5. Search Capabilities (CQL)

### Endpoint

```
GET /published-data/search?q={CQL_query}
Header: X-OPS-Range: 1-25  (pagination, max range 100)
```

POST variant available for long queries (overcomes URI length limits).

### Complete CQL Field Codes

| Field Code | Description | Example |
|------------|-------------|---------|
| **Text fields** | | |
| `ti=` | Title | `ti="kinase inhibitor"` |
| `ab=` | Abstract | `ab=metformin` |
| `ta=` | Title OR Abstract | `ta=immunotherapy` |
| `txt=` | Full text (description + claims) | `txt="CRISPR-Cas9"` |
| **Parties** | | |
| `pa=` | Applicant name | `pa="Pfizer Inc"` |
| `in=` | Inventor name | `in="Smith John"` |
| `ia=` | Inventor OR Applicant | `ia=Novartis` |
| **Numbers** | | |
| `pn=` | Publication number | `pn=EP1000000` |
| `ap=` | Application number | `ap=EP20190001` |
| `pr=` | Priority number | `pr=US20180001` |
| `num=` | Any number (pn, ap, or pr) | `num=US20180001` |
| **Dates** | | |
| `pd=` | Publication date | `pd>=20200101` |
| `ad=` | Application date | `ad within "20200101 20231231"` |
| `prd=` | Priority date | `prd>=2020` |
| **Classifications** | | |
| `ic=` | IPC classification | `ic=A61K31` |
| `cpc=` | CPC classification | `cpc=A61P35` |
| `ecla=` | ECLA classification (legacy) | `ecla=A61K` |
| **Citations** | | |
| `ct=` | Cited patent | `ct=EP1234567` |
| `rf=` | Reference | |
| `ctc=` | Cited category | |
| **Designations** | | |
| `de=` | Designated states | |
| `ep=` | European states | |
| `pc=` | PCT contracting states | |

### Boolean Operators

- `AND` / `and` - both conditions
- `OR` / `or` - either condition
- `NOT` / `not` - exclusion
- Parentheses for grouping: `(ti=cancer OR ti=tumor) AND pa=Roche`

### Comparison Operators

- `=` - equals
- `>=` - greater than or equal
- `<=` - less than or equal
- `<>` - not equal
- `within` - date range: `pd within "20200101 20231231"`

### Wildcards / Truncation

- `*` - any number of characters (min 3 chars before: `phar*`)
- `?` - zero or one character (min 2 chars before: `an?emia`)
- `#` - exactly one character (min 2 chars before: `wom#n`)

### Proximity Operators

- `prox/distance<N` - terms within N words in order
- `prox/unit=sentence` - terms in same sentence

### Date Formats

- `YYYYMMDD` - exact date: `pd=20230115`
- `YYYY` - year only: `pd>=2020`
- `within` - range: `pd within "20200101 20231231"`

### Search Examples for Drug Patents

```cql
# Find kinase inhibitor patents by Pfizer since 2020
ti="kinase inhibitor" AND pa=Pfizer AND pd>=2020

# Search pharmaceutical formulation patents by IPC class
ic=A61K9 AND ta="controlled release"

# Oncology drug patents by CPC therapeutic activity
cpc=A61P35 AND ta="monoclonal antibody"

# Full-text search for specific compound
txt=pembrolizumab AND ic=A61K

# Patent family search for a specific priority
pr=US20180012345
```

### Search Limits

- Maximum 100 results per request via `X-OPS-Range` header (e.g., `1-100`)
- Paginate with `Range: {begin}-{end}` for subsequent pages
- Maximum 2000 total results accessible per query

## 6. Data Fields Returned

### Bibliographic Data (`/biblio`)

The XML `<exchange-document>` element contains:

| Element | Content |
|---------|---------|
| `<bibliographic-data>` | Container for all biblio fields |
| `<publication-reference>` | Publication number, date, kind code (DOCDB format) |
| `<application-reference>` | Application number, filing date |
| `<priority-claims>` | Priority numbers and dates |
| `<parties>` | Applicants (name, country) and Inventors (name, country) |
| `<invention-title>` | Title (multilingual: EN, FR, DE) |
| `<abstract>` | Abstract text (multilingual) |
| `<classifications-ipcr>` | IPC classifications (section/class/subclass/group/subgroup) |
| `<patent-classifications>` | CPC classifications (structured) |
| `<references-cited>` | Cited documents with `cited-phase` and `cited-by` attributes |
| `<dates-of-public-availability>` | Publication dates by kind |

### Full Text (`/description`, `/claims`)

| Element | Content |
|---------|---------|
| `<description>` | Structured paragraphs of the patent description |
| `<claims>` | Individual claim objects with number and text |

Full text is available primarily for EP, WO, US, and some other major offices. Coverage varies by country and publication year.

### Family Data (`/family`)

| Element | Content |
|---------|---------|
| `<patent-family>` | Container with `family-id` |
| `<family-member>` | Each member document with country, number, kind, dates |
| `is-representative` | Attribute marking the primary application |

### Legal Status (`/legal`)

| Element | Content |
|---------|---------|
| `<ops:legal>` | Array of legal events |
| Each event includes | Date, event code, description, country |

### Image Inquiry (`/images`)

| Element | Content |
|---------|---------|
| `<ops:document-instance>` | Available document types |
| `desc` attribute | Document type: `FullDocument`, `Drawing`, `FirstPageClipping` |
| `<ops:document-section>` | Page counts per section (Drawings, Claims, etc.) |
| `link` | Direct download URL |

## 7. Rate Limits and Throttling

### Traffic Light System

EPO OPS uses a traffic-light quota system communicated via response headers:

| Color | Meaning | Action |
|-------|---------|--------|
| **Green** | < 50% of quota used | Normal operation |
| **Yellow** | 50-75% of quota used | Consider slowing down |
| **Red** | > 75% of quota used | Significantly reduce request rate |
| **Black** | Quota exceeded / blocked | Stop requests, wait for reset |

### Throttling Mechanism

- Based on a **1-minute rolling window** for request rate
- **Weekly volume**: 3.5 GB/week (free tier)
- Headers: `X-Throttling-Control` indicates current status
- Error responses: `X-Rejection-Reason` header distinguishes:
  - `IndividualQuotaPerHour` - hourly rate limit exceeded
  - `RegisteredQuotaPerWeek` - weekly volume exceeded

### Fair Use Policy

Users must comply with the EPO's Fair Use Charter for online patent information products. Systematic bulk downloading that impacts service availability for other users is prohibited under the free tier.

### Recommended Client Behavior

- Monitor `X-Throttling-Control` header on every response
- Implement exponential backoff on yellow/red status
- Stop on black status, wait for window reset (~1 minute)
- Track weekly data volume against 3.5 GB limit
- Use POST for bulk operations to reduce request count

## 8. Bulk Retrieval

### Full Patent Text

Yes, available via `/published-data/{type}/{format}/{number}/fulltext` (or separate `/description` and `/claims` endpoints). Returns XML-structured text. Coverage: primarily EP, WO, US, and major national offices. Older patents may lack full text.

### Images

Two-step process:
1. **Inquiry**: `GET /published-data/{type}/{format}/{number}/images` returns available document types (FullDocument, Drawing, FirstPageClipping), page counts, and formats
2. **Retrieval**: `GET /published-data/images/{country}/{number}/{kind}/{image-type}?Range={page}` downloads individual pages

Supported formats: **TIFF** (primary, CCITT Group 3/4 compressed), convertible to PNG. Accept headers: `application/tiff`, `application/pdf`.

### PDF Documents

Full patent documents can be retrieved as PDF via the images endpoint using `Accept: application/pdf`. The image-type `FullDocument` returns the complete patent document.

### Batch Operations

- POST endpoints accept multiple document references in the request body (overcomes URI length limits)
- Must respect the `SQLITE_MAX_VARIABLE_NUMBER`-equivalent constraint: batch sizes should be reasonable (~20-50 documents per request)
- No streaming/webhook API; polling required for large-scale retrieval

## 9. Patent Family Linkage

### DOCDB Simple Family

Accessed via `/published-data/{type}/{format}/{number}/equivalents`. A simple family groups documents that share **all** the same priorities (strict equivalents).

### INPADOC Extended Family

Accessed via `/family/{type}/{format}/{number}`. The extended family includes all documents that share **at least one priority** with at least one other member (direct or indirect chain). This is the broader, more commonly useful family definition.

### Family Traversal Pattern

```
1. Start with a known patent number (any format)
2. GET /family/publication/docdb/EP.1000000.A1
3. Response contains all family members with:
   - country, document-number, kind
   - publication date
   - application reference
   - priority claims
4. For each member, fetch biblio/legal/fulltext as needed
```

### Number Conversion

Use the number service to convert between formats:
```
GET /number-service/publication/original/US20180012345/docdb
```

## 10. Drug/Pharmaceutical Patent Classification Codes

### Primary IPC/CPC Classes for Drug Patents

#### A61K - Preparations for Medical, Dental or Toiletry Purposes

| Subclass | Description |
|----------|-------------|
| A61K 6/00 | Dentistry preparations |
| A61K 8/00 | Cosmetics or similar toiletry preparations |
| A61K 9/00 | Medicinal preparations characterised by **special physical form** (tablets, capsules, emulsions, patches, etc.) |
| A61K 31/00 | Medicinal preparations containing **organic active ingredients** (by chemical structure) |
| A61K 33/00 | Medicinal preparations containing **inorganic active ingredients** |
| A61K 36/00 | **Natural product-based** medicinals (plants, animals, microorganisms) |
| A61K 38/00 | **Peptides and proteins** as active agents |
| A61K 39/00 | **Immunological preparations** (vaccines, antigens) |
| A61K 40/00 | **Combination** medicinal preparations |
| A61K 41/00 | Medicinal preparations with specific therapeutic focuses |
| A61K 45/00 | Medicinal preparations containing active ingredients not provided for in A61K 31/00-41/00 |
| A61K 47/00 | **Inactive ingredients** and pharmaceutical aids (excipients) |
| A61K 49/00 | **Diagnostic preparations** |
| A61K 51/00 | **Radioactive** medicinal preparations |

#### A61P - Specific Therapeutic Activity

| Subclass | Therapeutic Area |
|----------|-----------------|
| A61P 1/00 | Alimentary tract / digestive system |
| A61P 3/00 | Metabolism disorders (antidiabetic, antihyperlipidemic) |
| A61P 5/00 | Endocrine system |
| A61P 7/00 | Blood / extracellular fluid (antithrombotic, antianaemic) |
| A61P 9/00 | Cardiovascular system (antihypertensives, vasodilators) |
| A61P 11/00 | Respiratory system (antiasthmatic, bronchodilators) |
| A61P 13/00 | Urinary system |
| A61P 15/00 | Genital/sexual disorders, contraceptives |
| A61P 17/00 | Dermatological disorders |
| A61P 19/00 | Skeletal disorders (antigout, osteoporosis) |
| A61P 21/00 | Muscular / neuromuscular system |
| A61P 23/00 | Anaesthetics |
| A61P 25/00 | **Nervous system** (analgesics, antiepileptics, anti-Parkinson, antidepressants, neurodegenerative) |
| A61P 27/00 | Sensory disorders (ophthalmic, otological) |
| A61P 29/00 | **Anti-inflammatory** / analgesic / antipyretic (NSAIDs) |
| A61P 31/00 | **Anti-infectives** (antibacterial, antiviral, antimycotic) |
| A61P 33/00 | Antiparasitic (antimalarial, anthelmintic) |
| A61P 35/00 | **Antineoplastic** (anti-cancer, anti-leukemia) |
| A61P 37/00 | **Immunological** (immunomodulators, immunosuppressants, antiallergic) |
| A61P 39/00 | General protective / antinoxious (antidotes, chelating agents) |
| A61P 41/00 | Surgery adjuvants |
| A61P 43/00 | Drugs for specific purposes not covered elsewhere |

#### C07 - Organic Chemistry (Chemical Structure of Drug Molecules)

| Subclass | Description |
|----------|-------------|
| C07C | **Acyclic or carbocyclic compounds** (simpler organic drugs) |
| C07D | **Heterocyclic compounds** (majority of small-molecule drugs contain heterocycles) |
| C07K | **Peptides** (therapeutic peptides, antibody fragments) |
| C07H | Sugars and nucleosides (nucleoside analogs, oligonucleotides) |

### Pharma-Specific Search Examples

```cql
# All anti-cancer drug patents since 2020
cpc=A61P35 AND pd>=2020

# Monoclonal antibody formulation patents
ic=A61K39 AND ta="monoclonal antibody" AND ic=A61K9

# Small-molecule kinase inhibitors (heterocyclic)
ic=C07D AND ta="kinase inhibitor" AND cpc=A61P35

# Vaccine patents by a specific company
ic=A61K39 AND pa=Moderna AND pd>=2020

# Drug delivery system patents
ic=A61K9 AND ta="nanoparticle" AND cpc=A61P35

# Antibacterial compound patents
cpc=A61P31 AND ic=C07D AND pd>=2020

# Diabetes drug patents
cpc=A61P3/10 AND ta=insulin

# Gene therapy patents
ic=A61K48 AND ta="gene therapy"
```

### Classification Lookup via API

```
GET /classification/cpc/A61K?depth=2&ancestors=true
```

Returns the CPC hierarchy for A61K with 2 levels of subclasses and ancestor chain.

## 11. Integration Assessment for CiteMine

### Strengths

1. **Free and generous**: 3.5 GB/week free tier covers substantial research usage
2. **Global coverage**: 120M+ documents from 106 patent offices
3. **Structured data**: XML with ST.36 schema, well-suited for programmatic parsing
4. **Full text available**: Description + claims as structured text for EP/WO/US patents
5. **Patent families**: INPADOC extended families enable cross-jurisdiction traversal
6. **Legal status**: 470M+ events across 100 countries
7. **Classification hierarchy API**: CPC/IPC lookup for dynamic UI filtering
8. **Stable and authoritative**: Maintained by EPO, the canonical source for European patent data

### Limitations

1. **XML-heavy**: Requires XML parsing (use `fast-xml-parser` per project convention)
2. **No WebSocket/SSE**: Polling only, no real-time updates
3. **Full text gaps**: Many national patents and older documents lack full text
4. **Rate limiting**: Traffic light system requires sophisticated throttling client
5. **Max 2000 results per query**: Large-scale mining needs query partitioning
6. **No semantic search**: CQL is keyword/classification-based only; no embedding-based similarity

### Recommended Integration Approach

1. **Provider implementation**: `src/Providers/Search/EpoOps.ts`
   - OAuth2 token management with auto-refresh
   - CQL query builder from user search parameters
   - XML response parsing with `fast-xml-parser`
   - Traffic light throttling middleware
2. **NormalizedPaper mapping**: Map EPO biblio fields to CiteMine's `NormalizedPaper` schema
   - Patent-specific fields: IPC/CPC codes, claims count, priority dates, family ID, legal status, applicant (vs author)
   - May need `NormalizedPaper` extension for patent-specific fields (optional fields per principle #32)
3. **DR integration**: Patent search as a tool for Deep Research
   - `search_patents` tool with CQL query construction
   - `get_patent_family` for family traversal
   - `get_patent_claims` for detailed claim analysis
4. **Cross-reference with existing sources**: Link patent citations to PubMed/DOI references; link applicant/inventor to academic author profiles

### Priority relative to other domain databases

Medium-high. Patents are complementary to academic literature for drug development research (e.g., compound patents filed years before clinical publications). Integration after ClinicalTrials.gov and FDA but before PubChem/ChEMBL.

## Sources

- [EPO OPS SDK Documentation (GitHub)](https://github.com/abdullahatrash/epo-ops-sdk/blob/main/OPS.md)
- [EPO OPS Go Client Library](https://github.com/patent-dev/epo-ops) / [pkg.go.dev](https://pkg.go.dev/github.com/patent-dev/epo-ops)
- [EPO OPS Go CQL Package](https://pkg.go.dev/github.com/patent-dev/epo-ops/cql)
- [Python EPO OPS Client](https://github.com/ip-tools/python-epo-ops-client) / [api.py source](https://github.com/ip-tools/python-epo-ops-client/blob/main/epo_ops/api.py)
- [PatZilla EPO OPS Configuration](https://docs.ip-tools.org/patzilla/configure/epo-ops.html)
- [IP Chimp EPO OPS Tutorial](https://ipchimp.co.uk/2014/01/10/a-dip-in-the-patent-information-seas-an-epo-online-patent-services-tutorial/)
- [EPO OPS v3.1 Documentation (Scribd)](https://www.scribd.com/document/257246307/OPS-v3-1-Documentation-Version-1-2-12-En)
- [Espacenet Field Identifiers](https://worldwide.espacenet.com/help?topic=fieldidentifier&locale=en_EP&method=handleHelpTopic)
- [CPC A61K Scheme (USPTO)](https://www.uspto.gov/web/patents/classification/cpc/html/cpc-A61K.html)
- [CPC A61P Scheme (USPTO)](https://www.uspto.gov/web/patents/classification/cpc/html/cpc-A61P.html)
- [CPC C07D Definition (USPTO)](https://www.uspto.gov/web/patents/classification/cpc/html/defC07D.html)
- [Top Patent Search APIs (PQAI)](https://projectpq.ai/best-patent-search-apis-2025/)
- [EPO Developer Portal](https://developers.epo.org/)
- [INPADOC Coverage](https://cas-stnext.zendesk.com/hc/en-us/articles/30921938483085-INPADOCDB-and-INPAFAMDB-Country-Coverage)
