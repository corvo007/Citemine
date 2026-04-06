# Cochrane & Campbell Collaboration Ecosystem Survey

> Date: 2026-04-06
> Purpose: Assess Cochrane and Campbell data sources + methodology tools for CiteMine integration
> Updates: Previous survey (2026-03-29) concluded "No public API" for Cochrane. This report corrects that — Cochrane has two documented APIs (ReviewDB API + Review Document API).

---

## Part 1: Cochrane Library as a Data Source

### 1. Cochrane Database of Systematic Reviews (CDSR)

**Coverage:** ~9,000+ published reviews (12 issues/year, continuous publication). Gold standard for healthcare systematic reviews.

**API Access — YES, two APIs exist:**

| API | Base URL | Auth | Status |
|-----|----------|------|--------|
| **Review Document API** | `https://api.cochrane.org/rest/reviews/` | OAuth2 (Archie) or HTTP Basic | **Deprecated** — being replaced by Archive API |
| **ReviewDB API** | `https://api.cochrane.org` (prod), `https://test-api.cochrane.org` (test) | OAuth2 Bearer token | **Active** — 65+ REST endpoints |

**ReviewDB API details (the primary integration target):**
- Endpoints: `GET /reviews/{reviewId}/{resource}` pattern for studies, analyses, outcomes, interventions, risk of bias, references
- Formats: JSON (default), XML, CSV, Smile
- Pagination: `page`/`per_page` (max 100), `q` filter, `sort`, `expand` for nested resources
- Rate limits: Not yet enforced (429 response code reserved for future)
- **Published reviews are publicly readable without auth**; unpublished/drafts require role-based auth

**Review Document API details (legacy, still functional):**
- Returns full review XML in RM5 format or JATS XML
- `GET /rest/reviews/{CD Number}` — retrieve by Cochrane ID
- `GET /rest/reviews` — query with filters
- `GET /rest/reviews/{id}/metadata` — JSON metadata
- Supports translations endpoint

**Data available:** Full review text, study data (arms, results), meta-analysis data (forest plot numbers), risk of bias assessments, references, outcomes, interventions. Essentially the complete structured data behind each Cochrane review.

**Wiley TDM API (alternative for full-text PDF):**
- Endpoint: `https://api.wiley.com/onlinelibrary/tdm/v1/articles/{DOI}`
- Auth: `Wiley-TDM-Client-Token` header (requires institutional subscription + click-through license)
- Rate limit: 60 downloads / 10 minutes
- Returns: Full-text PDF only
- Restriction: Non-commercial academic use only

**Integration priority: HIGH** — Cochrane reviews are the highest level of evidence in EBM. The ReviewDB API provides structured meta-analysis data that no other source offers.

### 2. CENTRAL (Cochrane Central Register of Controlled Trials)

**Coverage:** 2M+ bibliographic records of RCTs and quasi-RCTs. Updated monthly. Sources include PubMed, Embase, ClinicalTrials.gov, ICTRP, and hand-searching by Cochrane groups.

**API access: NO direct public API.** CENTRAL is accessed via the Cochrane Library web interface (subscription required). However:
- CENTRAL records overlap significantly with PubMed (which CiteMine already searches)
- ClinicalTrials.gov (already in CiteMine domain DB roadmap) is a CENTRAL source
- The Cochrane RCT Classifier (ML model) feeds CENTRAL, and its training data is open

**Comparison to ClinicalTrials.gov:** CENTRAL is broader (includes non-US trials, hand-searched conference proceedings, Embase-only trials) but has no API. ClinicalTrials.gov has a mature v2 API and is already planned for CiteMine.

**Integration priority: LOW** — No API. The value is covered by PubMed + ClinicalTrials.gov + ICTRP.

### 3. Cochrane Clinical Answers (CCAs)

**Coverage:** ~3,648 structured clinical answers. Each contains a clinical question, short answer, and PICO-structured outcomes derived from Cochrane reviews.

**API access: Not separately available.** CCAs are part of the Cochrane Library subscription. The underlying data is auto-extracted from CDSR reviews, so accessing the parent review via the ReviewDB API gives you the source data.

**Integration priority: LOW** — Derivative of CDSR. The structured PICO data in the parent reviews (accessible via API) is more useful than the simplified CCAs.

### 4. Cochrane Crowd Open Data

**URL:** https://crowd.cochrane.org/DownloadData.php

**Four datasets, updated daily, XML format:**
1. RCT classification records (Jan 2022 — yesterday)
2. DTA (Diagnostic Test Accuracy) records
3. ClinicalTrials.gov classification records
4. ICTRP classification records

**Training data context:** The Cochrane RCT Classifier was trained on 280,620 manually labeled records (20,454 RCTs). Calibrated to 99.5% recall on 44,007 RCTs.

**License:** Cochrane retains ownership. Free to use with attribution. Corrections not retroactively applied.

**Integration priority: LOW for CiteMine directly.** Potential future use: training a CiteMine-specific study type classifier, or filtering search results by study type (RCT vs observational). Not a priority now.

---

## Part 2: Cochrane Methodology Tools

### 5. RevMan (Review Manager)

**What it does:** Web-based systematic review authoring tool. Handles study selection, data extraction, risk of bias assessment, meta-analysis (forest plots, funnel plots), and GRADE assessment.

**Open source:** No. RevMan is proprietary (Cochrane). But:
- Export formats: RIS (references), CSV (study data), **JSON** (full study information including arms, data, risk of bias)
- Import: RIS, CSV, JSON
- The ReviewDB API essentially exposes RevMan's data model programmatically

**Relevance to CiteMine:** RevMan's data model (studies > arms > outcomes > analyses) is the de facto standard for structured systematic review data. The JSON export format could inform CiteMine's domain DB schema for systematic review integration.

### 6. Risk of Bias Tools (RoB 2.0, ROBINS-I)

**RoB 2.0** (randomized trials): 5 domains of bias, signalling questions per domain, algorithmic judgment (Low / Some concerns / High). Available as:
- Word templates
- **Excel tool** (structured assessment with built-in algorithm)
- Integrated in RevMan (accessible via ReviewDB API `riskOfBiasDomains` and `riskOfBiasItems` endpoints)

**ROBINS-I** (non-randomized studies): 7 bias domains. V2 released Nov 2025 (draft). Also Excel-based.

**No JSON/XML schema published independently.** However, the ReviewDB API exposes RoB data in JSON format for reviews that include it.

**Integration priority: MEDIUM** — CiteMine's Evaluator could reference RoB domains when assessing primary studies cited in DR reports. The structured assessment could be surfaced in evidence cards ("This RCT has low risk of bias per Cochrane RoB 2.0"). Requires the parent Cochrane review to have been assessed.

### 7. GRADEpro GDT

**What it does:** Creates Summary of Findings tables, Evidence-to-Decision frameworks, and clinical recommendations. Imports from RevMan, exports to RevMan.

**Data formats:**
- Import/export: RevMan integration (bidirectional)
- Export: **JSON-LD format** (structured data exchange with MAGICapp and other tools)
- "Designed to enable exchange of data with third party tools"

**API:** No documented public API. Data exchange is file-based (JSON-LD export/import).

**Integration priority: LOW** — GRADE certainty ratings (High/Moderate/Low/Very Low) are conceptually valuable for CiteMine's evidence quality assessment, but there's no API to query them. The concept can be encoded in Evaluator prompts without data integration.

### 8. Cochrane Handbook for Systematic Reviews

**URL:** https://training.cochrane.org/handbook (free, full text online)

**Structure:** 22 chapters in 3 parts:
- Part 1: Planning, preparation, maintenance
- Part 2: Core methodology (question development, eligibility, searching, data collection, bias, analysis, reporting, GRADE)
- Part 3: Special topics (non-randomized studies, adverse effects, complex interventions, equity, economics, qualitative research)

**Relevance to CiteMine:** Key chapters for DR methodology reference:
- Ch 4: Searching for and selecting studies (search strategy construction)
- Ch 7: Considering bias and conflicts of interest (quality assessment)
- Ch 10: Analysing data and undertaking meta-analyses (statistical synthesis)
- Ch 14: Completing Summary of Findings tables (evidence presentation)
- Ch 15: Interpreting results and drawing conclusions

**Integration priority: METHODOLOGY REFERENCE ONLY** — Not a data source. The Handbook's search methodology (Ch 4) and evidence assessment framework (Ch 7, 14, 15) should inform CiteMine's Researcher search strategy and Writer/Evaluator prompts. Already partially covered by the LabClaw/ScienceClaw distillation (GRADE, RoB 2, PRISMA).

---

## Part 3: Campbell Collaboration

### 9. Campbell Systematic Reviews

**Coverage:** ~638+ published reviews (lifetime). Topics: social welfare, education, crime & justice, international development, ageing, business & management, children's wellbeing, climate solutions, disability, knowledge translation, methods.

**Publisher transition:** Left Wiley in Jan 2026, now published by Sage Journals (https://journals.sagepub.com/home/cama).

**API access: No dedicated API.** Campbell reviews are standard journal articles — accessible via:
- CrossRef API (metadata + DOIs)
- PubMed (indexed abstracts)
- Sage Journals platform (web only, no documented TDM API)

**Integration priority: VERY LOW for CiteMine.** Campbell covers social sciences, not biomedical/pharma. Only relevant if a user's research crosses into public health policy or education interventions. Standard journal article access (CrossRef/PubMed) is sufficient.

### 10. Evidence & Gap Maps (EGMs)

**What they are:** Matrix visualizations showing intervention categories (rows) vs outcome domains (columns), with cells containing relevant studies. Built with EPPI-Reviewer + EPPI-Mapper.

**Technical details:**
- Data source: EPPI-Reviewer exports coded data as **JSON**
- Visualization: EPPI-Mapper generates a standalone HTML file
- Interactive: users can click cells to access studies
- Customizable appearance and branding

**API access: No.** EGMs are static HTML exports. The underlying data lives in EPPI-Reviewer (proprietary tool, no public API).

**Integration priority: NONE for data.** The EGM concept (intervention x outcome matrix) is interesting for CiteMine's future evidence visualization, but there's no programmatic data source to integrate.

---

## Part 4: Integration Assessment for CiteMine

### Summary Table

| Source | API | Format | Rate Limits | Coverage | Priority | CiteMine Gets |
|--------|-----|--------|-------------|----------|----------|---------------|
| **CDSR (ReviewDB API)** | REST, OAuth2 | JSON/XML/CSV | None (TBD) | ~9,000 reviews | **HIGH** | Structured meta-analysis data, RoB assessments, PICO outcomes, forest plot data |
| **CDSR (Wiley TDM)** | REST, token | PDF | 60/10min | Same | Medium | Full-text PDF (requires institutional sub) |
| **CENTRAL** | None | N/A | N/A | 2M+ trials | Low | Covered by PubMed + ClinicalTrials.gov |
| **CCAs** | None (via CDSR API) | N/A | N/A | ~3,648 | Low | Derivative of CDSR |
| **Cochrane Crowd** | File download | XML | Daily update | 280K+ labeled records | Low | ML training data for RCT classifier |
| **RoB 2.0 / ROBINS-I** | Via ReviewDB API | JSON (in reviews) | — | Per-review | Medium | Structured bias assessments in evidence cards |
| **GRADEpro** | None (JSON-LD export) | JSON-LD | N/A | Per-review | Low | GRADE certainty ratings (concept only) |
| **Cochrane Handbook** | N/A (free web) | HTML | N/A | 22 chapters | Ref only | Methodology for DR prompts |
| **Campbell Reviews** | CrossRef/PubMed | Standard | Standard | ~638 | Very Low | Social science SRs (not pharma) |
| **Campbell EGMs** | None | JSON (internal) | N/A | Dozens | None | Visualization concept only |

### Recommended Actions

**P0 — Update previous survey:**
The 2026-03-29 biomedical database survey stated "No public API exists" for Cochrane. This is incorrect. The ReviewDB API at `api.cochrane.org` provides structured access to published reviews including meta-analysis data, risk of bias, and study-level results. The "Cochrane" entry in that survey should be upgraded from Tier 3 to Tier 2.

**P1 — Cochrane ReviewDB API Provider (when Domain DB work begins):**
- Endpoint: `https://api.cochrane.org/reviews/{reviewId}/...`
- Auth: OAuth2 for unpublished; published reviews appear to be public
- Key resources: `/studies`, `/analyses`, `/riskOfBiasDomains`, `/outcomes`
- Value: When CiteMine finds papers that cite or are cited by Cochrane reviews, it can pull structured meta-analysis data (effect sizes, confidence intervals, heterogeneity stats) to enrich evidence cards
- **Next step:** Test public access to published review data without OAuth token. If it works, this becomes a low-effort, high-value integration.

**P2 — Methodology prompt enrichment:**
- Cochrane Handbook Ch 4 (search) + Ch 7 (bias) + Ch 14-15 (evidence synthesis) should inform Researcher search strategy and Evaluator quality assessment prompts
- Already partially covered by LabClaw/ScienceClaw distillation (GRADE framework, RoB 2 domains, PRISMA steps)
- Delta: Cochrane's specific search strategy construction methodology (PICO → search terms → database selection → sensitivity vs precision tradeoff) is more systematic than what's in current prompts

**Skip:**
- CENTRAL (no API, covered by existing sources)
- CCAs (derivative)
- Campbell (wrong domain)
- EGMs (no data source)
- Cochrane Crowd (niche ML use case, not priority)
