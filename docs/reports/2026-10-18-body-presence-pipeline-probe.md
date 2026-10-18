# Body presence checks in the current acquisition pipeline

Historical diagnosis before implementation. The subsequent authorized fixes and verification are recorded in [Body presence and PDF failover validation](2026-10-18-body-presence-fix-validation.md). The browser fallback remains deprecated and disabled.

The current PDF ingestion path accepts a captured abstract-only PDF and exposes it as full text. A subsequent browser-captured preview also passes the browser parser's content gate in an isolated replay; that fallback is currently disabled in daily settings. Two fresh Elsevier acquisitions retrieve substantive body text through the configured API. These results support adding a body-presence check before projection and indexing. No production code, settings or corpus were changed.

## Scope and method

Tested on 18 October 2026 with the current daily settings, Qwen3 text embeddings and production ingestion functions. Separate empty SQLite/LanceDB stores prevent deduplication against the daily corpus. Four DOI records from Crossref entered the shared `ingestPapers` path; provider order and credentials were retained. The inputs did not supply PMCID or alternate PDF URLs, so results apply to those inputs rather than every possible search-provider record. API responses, OCR output, stored objects and acquisition traces were saved privately outside Git.

The one-page PDF control replayed a previously captured Elsevier response through `runIngestionPipeline`. It was not the outcome of a fresh normal acquisition, which succeeds through XML for the same DOI. The deployed bundle was then started against the isolated control store to verify HTTP metadata, source readback and CLI `papers show`.

## Measured outcomes

| Sample | Actual acquired content | Pipeline outcome |
| --- | --- | --- |
| `10.1016/j.jcis.2025.137932` | Elsevier API: 41,106 reconstructed Markdown characters, 24 sections, including detailed methods, results and conclusions | Ingested; 32 objects, 33 vectors; full text available |
| `10.1016/j.bmcl.2018.03.075` | Elsevier API: 8,721 reconstructed Markdown characters; Introduction, Results and discussion, Conclusion, plus tables | Ingested; 8 objects, 10 vectors; full text available |
| `10.1021/acs.molpharmaceut.0c00478` | Sci-Hub: an 8-page typeset PDF with body sections; independent PDF text extraction yields 43,218 characters | Ingested; 27 objects, 23 vectors; full text available |
| Captured one-page PDF for the first DOI | Title, authors, affiliations, graphical abstract and abstract; no article body | Incorrectly ingested; 6 objects, 5 views/vectors; HTTP `fullTextAvailable=true`, CLI `Full text: yes`, read endpoint returns 5 chunks |
| `10.1002/med.70060` | Unpaywall won URL resolution; the selected PMC PDF URL returned HTML | Rejected by PDF sniffing; zero objects; ingestion reports failure rather than creating a persistent abstract-only record |

The ACS PDF in this run is a different file from the previously captured 10-page accepted manuscript; both identify the same DOI. Page count and body presence were checked from the actual file, not projected chunk ordinals.

A separate live Wiley TDM probe for the failed Wiley DOI returned a signed URL (302), followed by HTTP 200/application-pdf, 3,941,669 bytes and a PDF signature. Thus a usable download route existed while normal acquisition stopped after the winning Unpaywall URL failed. `DownloadStep.tryDownload` only re-resolves DOI after a failing direct search-result PDF URL; this resolver-selected URL does not meet that condition. Track source failover separately from body classification. This component probe did not ingest the Wiley file or certify its body completeness.

Initial direct calls to the production HTTP HTML extractor returned 403/null for both ScienceDirect preview URLs. A PLOS full article (`10.1371/journal.pone.0021659`) returned 60,330 Markdown characters / 7,747 words and passed the current HTML gate; this is a component-level check, not another completed ingestion.

## Browser capture and parser replay

The in-app browser subsequently opened the real [ScienceDirect preview for the 2018 article](https://www.sciencedirect.com/science/article/abs/pii/S0960894X18302804). Its rendered page contains Introduction, an organizational-access prompt, and explicit Section snippets with truncated Results and discussion / Conclusion. No institutional sign-in or full-text purchase was performed.

Saved the entire rendered DOM (458,138 characters), verified the closing HTML tag and absence of transport truncation, then replayed it through two existing parsing paths. The HTTP extractor received the captured HTML through an isolated replacement for its HTTP response. The browser path ran the unchanged `EXTRACT_FN` from `HtmlExtractor.ts` with the current ScienceDirect selectors on an offline linkedom DOM. Its Markdown assembly and the existing 5,000-character plus `hasArticleBody` gate were evaluated without ingestion. This tests captured-document parsing, not the application's browser navigation or a completed CLI/MCP acquisition.

| Parser | Actual output | Current gate |
| --- | --- | --- |
| HTTP/Defuddle, selector and generic modes | 719 words; 5,938 Markdown characters before the minimum-word check | Rejected: below 1,500 words |
| Browser extraction function, offline DOM replay | 6,686 Markdown characters; `hasArticleBody=true` | Accepted, despite explicit truncated snippets |

The captured page has no `#body` or `.Body`; the browser parser falls back to `main`. It extracts Highlights (276 characters), Abstract (658), Introduction (2,340), the Section snippets parent (1,310), Results and discussion (494), Conclusion (499), Acknowledgments (267) and References (15) (680). Parent and child snippet extraction duplicates text, while front matter and references inflate the length gate. The existing body guard recognizes the Introduction/Results headings without checking the snippet container or truncation. The individual Results and Conclusion excerpts end mid-sentence.

Current daily settings have `html_scraper.enabled=true` and `browserFallback=false`. The normal acquisition of this DOI already succeeded via Elsevier API. Therefore this demonstrates a parser acceptance defect in the disabled fallback; it does not establish that this preview was indexed by the daily route. No preview was inserted into any evidence or vector store during this follow-up.

Private evidence: `browser/sd2018-preview.html`, `browser/sd2018-preview-visible.txt`, both Defuddle Markdown outputs, browser-parser JSON/Markdown and `browser/replay-results.json` under the existing experiment directory. HTML SHA-256: `c4d99bca0df175ccdfa2e3b65278c69fab4395d722988e943281ebc4af4fa2f7`. The external helper `browser-replay.mts` retains the replay procedure.

## Why the abstract PDF passes

The OCR cache has nine regions. It correctly labels the 1,342-character abstract as `layoutLabel: Abstract`, and retains the spaced headings `A B S T R A C T` and `G R A P H I C A L A B S T R A C T`. The later object representation does not retain `layoutLabel`; its caption for the abstract is an excerpt of the abstract itself. A caption-only check would miss this existing signal.

`ingestPaperCore` requires nonempty projected objects but does not first require body content. Title, author, affiliation, abstract and correspondence text produce five retrieval views. After embedding succeeds, `PaperRepository` maps index readiness to full-text availability. The online download step also has an existing size heuristic: only PDFs below 50,000 bytes undergo its one-page stub check. This abstract PDF is 591,415 bytes, so that heuristic would not reject it; the control itself entered through the local PDF ingestion path.

## Smallest proposed change

Keep a binary body-present decision. Assess PDF regions before projection, using existing layout labels and normalized section boundaries to exclude abstract, front matter and footnotes. Require affirmative evidence of substantive body paragraphs; remaining `Text` regions can still be authors or affiliations. The successful ACS sample has no recognized section-header regions, so a mandatory Methods/Results heading rule would reject valid content. For HTML/XML, assess actual body content and exclude explicit preview/snippet containers when available. Preserve a no-body reason and expose `abstract-only` without indexing the rejected content. Propagate that decision instead of deriving it from vector readiness.

Validate against the captured controls and genuine short/heading-free articles before rollout. The real preview above is now available as a negative control: exclude its explicit snippet container, remove duplicated/non-body content from length checks, and assess whether substantive body remains beyond the public introduction. Keep article-access links alone insufficient for rejection because they can coexist with accessible content. The user has requested investigation only; no classifier implementation is included.

## Preservation and evidence

Daily counts remain 1,730 works, 92,792 objects, 92,079 views and 2,246 library memberships. The stored settings payload hash is unchanged. Private evidence is in `../content-body-probe-20261018/`: normal results and API payloads, isolated OCR caches, abstract diagnosis, deployed-entry checks, HTML results, PDF inspection and production before/after checks. The replay input was restored to its original artifact location after content-addressed ingestion moved it; SHA-256 equality was verified, and the helper now stages a copy before replay. No credentials, full article contents or isolated databases are committed.
