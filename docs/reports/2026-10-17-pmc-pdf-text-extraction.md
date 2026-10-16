# PMC PDF-text body extraction

PMC5921728 stores its article body under `<body><preformat preformat-type="pmc-pdf-text">`. The section/paragraph-only JATS parser omitted that body. The existing HTML result contained author entries, the abstract and references (8 evidence objects / 3 retrieval views), so h08 lacked its EP-alone control evidence in the stored corpus.

The extractor now recognizes the explicit PDF-text body, verifies PMCID identity and preserves the supplied text. It records source-line anchors; complete sequential page markers with repeated running heads also retain printed-page anchors. Ambiguous numeric sequences use line anchors only. Abstract/reference/author-only extraction fails the structural body check. This check is a screening guard, not proof of complete article coverage. The PMC fallback tries this XML representation before HTML; ordinary JATS keeps the existing HTML route.

Validation used saved public XML only, without model requests or database/index writes:

- PMC5921728: all 24,744 body characters rejoin exactly across printed pages 1352–1357. EP disruption, plating-efficiency normalization, the EP-alone neutron control and BSH comparisons remain readable. The existing ingestion projection produces 13 objects / 13 lexical views, including the EP-alone passage.
- PMC7290789: title, abstract, all 14 sections (27,632 body characters) and references exactly match the pre-change parser.
- Fifteen offline assertions cover body/identity gates, numeric page-marker ambiguity and these real-source regressions. TypeScript, scoped ESLint and `git diff --check` pass.

The source XML SHA256 values are `7cd3cb71f181c737d549ec6bf06aa450427cb3a184865cb0760116703b698db0` (PMC5921728) and `bfaa745b89c9641ad08bdfd7716acaea4f0984b639cf1873d00ebfb972beb047` (PMC7290789). Source files, executable validation, extracted text and an independent-clone import preparation are kept outside Git under `../es-experiment/quality-round/corpus-repairs/`.

No existing corpus was repaired by this commit. The broader structural audit flags 51 of 1,065 `html_api` records for triage, with overlapping causes. Only two have stored PMC source URLs, and only h08 is confirmed to have this specific PDF-text gap. Corpus repair must be evaluated in a separate arm from the same-text vector repair.

The source's degraded symbols and table alignment are retained without guessed corrections. Page/line provenance is carried in section captions; the existing markdown ingestion's numeric `source_page` is synthetic and must not be interpreted as a printed page. The new XML request propagates cancellation, while the pre-existing HTML browser extractor can only observe cancellation after its request returns.
