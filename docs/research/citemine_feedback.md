# Citemine Usage Feedback — Reproducible Issues

Date: 2026-05-11
Context: Using Citemine MCP tools during a Research Plan writing session (~2000 words, nanomedicine/cancer therapy domain). Citemine was used for literature discovery, ingestion, and full-text evidence retrieval across ~50 papers.

---

## 1. Silent failure on ingest_papers

**Severity: High** — users cannot tell why a paper was not ingested.

### Case 1a
```
ingest_papers(candidateIds=["cand-0d3f23f4"])
```
Paper: "Biowaste-Archetyped Hierarchical CaCO₃ Nanoreactors..." (ACS AMI, 2026)
Expected: ingested or error message.
Actual: silently skipped. Return only showed the other 2 papers in the same batch. No indication this paper failed.

### Case 1b
```
ingest_papers(candidateIds=["cand-9b014b3f"])
```
Paper: "Dysregulation of calcium homeostasis in cancer and its role in chemoresistance" (Cancer Drug Resistance, 2024, 9 citations)
Expected: ingested or error message.
Actual: silently skipped.

### Case 1c
```
ingest_papers(candidateIds=["cand-21f41a78"])
```
Paper: "Curcumin, a Multifaceted Hormetic Agent..." (Oxid Med Cell Longev, 2020, 75 citations) — this is an OA paper (Hindawi/Wiley), so access should not be the issue.
Expected: ingested.
Actual: silently skipped.

### Suggestion
Return explicit failure info per candidate:
```json
{
  "ingested": [{"candidateId": "cand-xxx", "paperId": "online-xxx"}],
  "failed": [{"candidateId": "cand-yyy", "reason": "full_text_not_accessible"}]
}
```

---

## 2. Semantic search misses relevant content in ingested papers

**Severity: Medium** — forces users to fall back to manual chunk reading.

### Case 2a
```
search_library(
  query="calcium nanoparticle premature release circulation stability challenge",
  paperIds=["online-1778406052375-4-1ql1"]
)
```
Paper: Li 2025, "Recent advances in metal ions overloading for tumors" (Mater Today Bio)
Result: `No evidence found`

But chunk 3 of this paper contains:
> "single-ion or ion-containing small molecules have serious limitations in in vivo therapeutic applications due to short cycle times, poor differentiation between healthy and tumor tissue, and dose-limited systemic toxicity"

The query used "premature release" and "circulation stability" while the paper uses "short cycle times" and "limitations in in vivo therapeutic applications." These are semantically equivalent but the search failed to match.

### Case 2b
```
search_library(
  query="calcium phosphate FDA approved biocompatibility clinical biomaterial",
  paperIds=["online-1778406059180-5-9224"]
)
```
Paper: Surmenev 2019, "A critical review of calcium phosphate-based coatings" (COBME)
Result: `No evidence found`

But chunk 2 explicitly states:
> "The requirements for HA coatings are described in the Food and Drug Administration guidelines and the International Organization for Standardization (ISO) standards"

The query included "FDA" which is literally present in the chunk text.

### Suggestion
- Add keyword matching as a fallback layer when semantic similarity scores are low.
- Consider query expansion with synonyms (e.g., "premature release" -> "short cycle time", "instability", "early degradation").
- When a query contains an exact acronym (e.g., "FDA"), a string match should boost relevance even if semantic similarity is low.

---

## 3. search_online returns noisy results with poor query-result alignment

**Severity: Medium** — wastes time sifting through irrelevant papers.

### Case 3a
```
search_online(
  queries=["calcium phosphate nanoparticle biocompatible FDA drug delivery cancer review"],
  maxResults=10,
  filters={"minYear": 2019, "minCitationCount": 10}
)
```
Result breakdown (10 papers):
- 3 about orthopedic CaP coatings/implants (no drug delivery)
- 2 about dental materials
- 1 about chitosan nanoparticles
- 1 about biosensors
- 1 about CaP nanoparticle drug delivery (the target)
- 2 marginally related

Only 1 out of 10 was relevant. The query explicitly contained "nanoparticle" + "drug delivery" + "cancer" but most results lacked this combination.

### Case 3b
```
search_online(
  queries=["curcumin SERCA endoplasmic reticulum calcium release mitochondria"],
  maxResults=20,
  filters={"minYear": 2018}
)
```
Result: ~15 of 20 papers were about SERCA in cardiac physiology, diabetes, or ion channel biology. Only 1 involved curcumin + ER stress.

### Suggestion
- When a query contains N keywords, prioritize papers matching all N over papers matching only the highest-TF-IDF subset.
- Consider a "must contain" operator for critical terms (e.g., `+curcumin +SERCA` means both must appear).
- High-citation papers about tangentially related topics (e.g., SERCA physiology reviews) should not outrank lower-citation papers that match the full query.

---

## 4. Batch search_online returns empty when individual queries would succeed

**Severity: Medium** — forces unnecessary retry cycles.

### Case 4a
```
search_online(
  queries=[
    "calcicoptosis calcium overload overcome multidrug resistance MDR reversal",
    "nanoparticle premature drug release circulation challenge delivery",
    "inorganic nanoparticle limited cellular uptake endocytosis barrier",
    "calcium phosphate biocompatibility FDA biomaterial bone",
    "calcium phosphate nanoparticle induce calcium overload tumor cell death efficacy",
    "curcumin endoplasmic reticulum calcium release SERCA inhibition",
    "calcium phosphate nanoparticle cellular internalization endocytosis mechanism"
  ],
  maxResults=30,
  filters={"minYear": 2018, "minCitationCount": 5}
)
```
Result: `No papers found. Try different keywords or broader terms.`

When the same queries were split into batches of 2-3 without `minCitationCount`, results were returned successfully.

### Suggestion
- If some queries in a batch have results and others do not, return partial results instead of empty.
- If filters eliminate all results, report: "N results found before filtering, 0 after applying minCitationCount >= 5."
- Consider applying filters as soft ranking signals rather than hard cutoffs, at least as a fallback when hard filtering yields zero results.

---

## 5. Table chunks dominate search_library results over text chunks

**Severity: Low-Medium** — reduces usefulness when searching for narrative evidence.

### Case 5
```
search_library(
  query="nanoparticle poor cellular uptake low accumulation tumor internalization barrier",
  paperIds=["online-1778154691303-o-ocd8"]
)
```
Paper: Yao 2023, "Progressing nanotechnology to improve targeted cancer treatment" (Molecular Cancer, 939 citations)

Result: All 3 returned evidence passages were table chunks (targeting agent comparison table, nanocarrier properties table). No body text paragraphs about NP delivery barriers were returned, even though this review certainly discusses these barriers in prose.

### Suggestion
- Tag chunks as `text` vs `table` during ingestion.
- Provide a `chunk_type` filter parameter (e.g., `chunk_type: "text"` to exclude tables).
- Alternatively, apply a scoring penalty to table chunks when the query is clearly looking for narrative/explanatory content (no column-header-like terms).

---

## Summary

| Issue | Severity | Workaround Used |
|-------|----------|-----------------|
| Silent ingest failure | High | User manually downloads PDF, imports to Zotero, reads via Zotero MCP |
| Semantic search misses synonyms | Medium | Manual `read_paper` chunk-by-chunk, or Zotero full-text grep |
| Noisy search_online results | Medium | Multiple retry cycles with different keywords |
| Batch search returns empty | Medium | Split into smaller batches, relax filters |
| Table chunks dominate results | Low-Medium | Manually read surrounding text chunks |

## What Worked Well

- `search_online` across multiple databases is convenient for initial discovery.
- `search_library` with `paperIds` filter for targeted evidence extraction within a specific paper is the most useful feature when it works.
- Candidate ID -> ingest pipeline is smooth.
- Quality filters (year, citation count, quartile) are useful when they don't over-filter.
- `read_paper` with chunk ranges is reliable as a fallback for manual reading.
