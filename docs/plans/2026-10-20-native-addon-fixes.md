# Native extraction API v2 and validation

## Why

The native review found unchecked RGB/crop inputs, incomplete inference failure handling, missing PDF character geometry and links, unstable embedded-image numbering, and incomplete figure extraction. The application was also resolving the installed 0.1.x addon while repository source changes could require a different native contract.

## Implementation

- Native API v2 validates dimensions, exact RGB buffer lengths, finite coordinates and real crop intersections. ORT/NCNN workers validate output status, shape, dtype, count and finite values, and reject on errors.
- Initialization, model replacement, inference and disposal use consistent locks and generation counters. Pending work from an earlier model generation rejects explicitly.
- MuPDF exports character boxes, origins, sizes, writing direction and links. Trimmed line text, character arrays and line bounds agree. Dominant text determines the line font, and subset prefixes are removed.
- Embedded image IDs follow source image-block positions before filtering. PNG/JPEG publication is atomic and write failures are explicit.
- TypeScript uses character geometry to retain numeric superscripts/subscripts and validate complete table coverage. Ambiguous table structures retain raw text. PDF internal destinations remain typed source links.
- Page-rendered figure crops retain vector graphics and overlays. Embedded composite boundaries group detected panels to avoid duplicate figure evidence.
- Damaged retained text requests an OCR provider. This is a detection guard; it cannot reconstruct missing PDF glyph mappings.
- OCR and media version are centralized at `OCR_CACHE_VERSION = 7`. Old v5/v6 caches miss; first extraction and cache hits project the same relocated image paths.
- Development resolves the local wrapper. Bundles, portable packages and SEA packages stage that wrapper with API v2 binaries and their ORT library. Old binaries fail early with a rebuild instruction.

## Verified locally

Platform: macOS arm64, Node 24.19.0. Native dependencies: MuPDF 1.27.0, ONNX Runtime 1.22.0, NCNN 20260113.

- A newly compiled binary passed 22 input/crop/image-write checks.
- Three real PDFs: 101 pages, 5,413 lines and 209,964 characters passed character concatenation, bounding-box and block/flat-text consistency checks. Native output retained 154 links, including 78 internal destinations.
- Changing embedded-image minimum dimensions from 100 to 1 kept the original large image's path and SHA unchanged.
- Inference before initialization and missing-model initialization failed cleanly. Six pending inference requests rejected after disposal; reinitialization and subsequent inference succeeded.
- Default backend: both audited table pages ran three times each with finite layout/table outputs. CoreML supported part of the layout graph; remaining nodes and TATR used CPU because this machine has no Vulkan runtime.
- Isolated cache tests rejected v5/v6, preserved old image bytes and matched first/cached projection. Production databases and caches were not rewritten.
- Full extraction replay retained numeric scripts and all unique internal links after projection. BNCT's 30 pages produced 7 complete figures; CAR-T's 14 pages produced 5 figures and a valid 14-row, 4-column table. A vector-only plot was preserved in a complete PNG.
- Independent review found two further contract errors, both fixed: omitted JPEG quality now defaults to 85 through the wrapper, and a nonempty table character outside the layout boundary forces raw fallback instead of being silently discarded. The latter change left the two real bad-table results and the full CAR-T result unchanged.
- TypeScript, targeted ESLint, formatting and package type checks passed. First-pass failures and every agent's raw report are preserved in the task's `outputs/native-addon-fix/`.
- The final bundle, portable and SEA builds completed locally; all three CLI help commands and staged API-v2 sample-PDF checks passed. Staged PPV3/TATR smoke also passed. Source native SHA-256: `052ac9fc1de8c9dd6ba2dd0664a148d45662f071bb1e33e89d224d5ce638d219`; relocated/signed native SHA-256 is identical across all three packages.
- An isolated MCP task searched successfully but failed ingestion because its embedding endpoint was unconfigured and another paper's full text was unavailable. No successful online ingestion/readback claim is made.

## Remaining scope

- Windows/Linux and macOS x64 require their own CI/runtime checks; this local run does not establish cross-platform success.
- TATR weights and preprocessing are unchanged. The two known structurally unreliable table pages still use raw-text fallback.
- Complex formulas, unreadable glyph mappings, cross-line scientific notation and model reading-order errors are not universally repaired. `readOrder` is preserved without replacing the existing ordering algorithm.
- Existing library deduplication may bypass OCR. A cache-version bump does not itself re-ingest stored papers.
- npm publication is separate from this source change. Root's installed 0.1.x package remains a fallback that the new stage helper rejects; CI packaging builds the matching native source.
- Native CI installs package build tools with `npm install --prefix packages/docext --ignore-scripts --omit=optional --package-lock=false`. An isolated trial verified that this works before optional 0.2.0 platform packages are published; Yarn 1 attempted to resolve those unpublished packages and failed.
