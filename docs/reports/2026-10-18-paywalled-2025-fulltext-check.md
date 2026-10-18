# 2025 paywalled Elsevier article: body text succeeds, full PDF does not

Tested 2026-10-18 at the user's request, using the current Mac configuration and fresh network calls. No production settings, stored works or indexes were changed. The existing local copy was not used as the acquisition result.

## Selected article and access status

Rui Wang et al., *Stimuli-responsive peptide nanocarriers for tumor-specific CRISPR/Cas9 delivery and precision genome editing*, Journal of Colloid and Interface Science 697 (2025), 137932. DOI: `10.1016/j.jcis.2025.137932`. [PubMed record](https://pubmed.ncbi.nlm.nih.gov/40412122/) dates online publication to 19 May 2025 and the issue to November 2025. The publisher is Elsevier.

The fresh Elsevier article metadata reports `openaccess=0`. Unpaywall independently reports `is_oa=false`, `oa_status=closed`, with zero OA locations. These flags establish this as a non-OA sample; an anonymous ScienceDirect request's 403 alone would not establish a paywall, since anti-bot blocking can also cause 403.

## Channel-specific outcome

| Route | Result | Evidence |
| --- | --- | --- |
| Current shared full-text extractor | Success via Elsevier API | Fresh retrieval with the currently configured API key/institution token; exact title matches; 41,106 reconstructed body characters, 24 sections and nine figure metadata records |
| Elsevier XML | Actual body present | Introduction, detailed materials/methods, multiple results sections and conclusions; abstract is only 1,344 characters |
| Elsevier PDF API | Partial content only | HTTP 200, 591,415 bytes, but a single page containing abstract and graphical abstract; the exact title and DOI match |
| Elsevier PDF with explicit `view=FULL` | Still partial | Same-sized single-page PDF; not accepted as successful full-PDF acquisition |
| Updated Sci-Hub resolver | No URL returned for this DOI | Fresh call with the current `.jp` setting and updated fallback groups; does not establish absence across every external copy or permanent mirror failure |

The PDF was read with pypdf and visually checked with a PDFium rendering. DOI matching required whitespace normalization because the extracted first-page DOI contains layout whitespace. The failed initial exact-text assertion was not treated as article identity failure. Page count and visual inspection show unequivocally that the PDF is only the abstract page.

Conclusion for this sample: the current system obtains substantial full body text through Elsevier's configured API, including methods/results/conclusions. This is not a successful Sci-Hub download or acquisition of a complete publisher PDF. Figure metadata is not proof that figure image files were retrieved, and this test does not certify all extraction details or other 2025 articles.

## Evidence

Private artifacts outside Git: `../paywall-2025-check-20261018/` contains `candidate-metadata.json`, `oa-verification.json`, `selected-result.json`, `selected-fulltext.md`, source XML, `publisher-pdf-result.json`, `full-view-result.json`, `pdf-validation.json`, the partial PDF and its first-page rendering. Keys/tokens were used in memory and excluded from the report and captured public metadata.
