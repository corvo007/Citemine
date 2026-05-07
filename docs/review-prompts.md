# Code Review Prompts

## Prompt 1: 全面 Review

```
Review this codebase for bugs, logic errors, security issues, DRY violations, design deviations, and incomplete implementations. This is a massive refactoring — the entire OCR pipeline was migrated from TypeScript (onnxruntime-node + sharp + mupdf npm) to a single C++ native addon (ONNX Runtime DML + NCNN Vulkan + MuPDF C API + stb_image). Multiple bug fixes from prior review rounds have been applied.

## Change Context

The local PDF extraction pipeline was fully migrated to a C++ node-addon-api addon. Key changes:

1. **C++ addon** (`native/src/addon.cpp`, ~880 lines): Handles PP-DocLayoutV3 layout detection (ORT+DML, 25 classes), TATR table structure recognition (NCNN+Vulkan), MuPDF PDF rendering + text extraction, and stb_image PNG decode/encode/crop/rotate. Uses ORT_API_MANUAL_INIT + LoadLibraryA delay-load for DLL version control. Raw pointers + napi_add_env_cleanup_hook for safe shutdown. AsyncWorker for GPU inference, sync calls for MuPDF/image ops. g_fz_mutex protects MuPDF context.

2. **TypeScript rewrite** (`src/Providers/OCR/LocalExtractor.ts`): PPV3 25-class labels drive the pipeline (replacing YOLO 10-class + font heuristics). MuPDF blocks + textLines come from addon's extractPage(). Tables detected by PPV3 → TATR via addon's detectTableFromPage(). Images saved via addon's cropAndSavePng(). Rotation via cropRotatePng().

3. **NativeAddonManager.ts**: Singleton lifecycle. initNativeModels() with retry via p.catch() pattern. Resolves addon path, model paths, ORT DLL path.

4. **PostProcessor.ts**: Simplified — removed removeLineNumbers, removePublisherBoilerplate, detectAbstract (now handled by PPV3 upstream).

5. **Deleted files**: LayoutDetector.ts, TatrTableRecognizer.ts, SlanetTableRecognizer.ts, OnnxSessionManager.ts, PdfTextExtractor.ts, PdfRenderPool.ts, PdfRenderWorker.ts, ImagePreprocess.ts.

6. **Dependency cleanup**: sharp, mupdf, onnxruntime-node removed from package.json. ORT unified to 1.22 DirectML (NuGet) + DirectML 1.15.4 runtime.

7. **Library-as-Tag bug fixes**: Empty library ANN search early return (LocalRetrieval.ts), acquisition quota counting (AcquisitionPipeline.ts), readPaperChunks library check (PaperRepository.ts).

Key design decisions and pitfalls:
- ORT 1.24 DML has FusedMatMulActivation regression with PPV3 — locked to 1.22
- NCNN Vulkan FP16 must be disabled for TATR (all-background prediction bug)
- InitLayout/InitTatr use safe-swap pattern (new → temp → swap on success)
- utf8_to_wstring via MultiByteToWideChar (not iterator range)
- MuPDF extractPage returns both flat textLines ({x,y,w,h} PDF coords) and grouped blocks ({bbox, lines[]}) in one sync call

## Project
Tech: Node.js (tsx) + TypeScript 5 + C++ (node-addon-api + cmake-js)
Structure: src/Providers/OCR/ (pipeline), native/src/ (C++ addon)
Dependency direction: Lib/ ← Providers/ ← Services/ ← Routes/
Type system: Zod schemas as single type source, strict TS, zero `any`

## Files to review

### Core (must review)
- native/src/addon.cpp — C++ addon (ORT + NCNN + MuPDF + stb_image)
- native/CMakeLists.txt — build configuration
- native/index.d.ts — TypeScript declarations for addon
- src/Providers/OCR/LocalExtractor.ts — main extraction pipeline
- src/Providers/OCR/NativeAddonManager.ts — addon lifecycle
- src/Providers/OCR/PostProcessor.ts — post-processing pipeline

### Supporting changes
- src/Lib/Daemon.ts — shutdown cleanup
- src/Types/Settings.ts — tableRecognizer removal
- src/Lib/DefaultSettings.ts — default config
- src/Services/Ingestion/ContentStore.ts — CACHE_VERSION bump
- src/Services/Query/LocalRetrieval.ts — empty library ANN fix
- src/Services/Ingestion/AcquisitionPipeline.ts — quota counting fix
- src/Services/Ingestion/IngestionRepository.ts — helper function
- src/Services/Library/PaperRepository.ts — library check

## Focus areas
1. **Memory safety (C++)**: Buffer overflows in crop/resize/decode? Resource leaks in fz_try/fz_always/fz_catch? Double-free risks?
2. **Thread safety**: AsyncWorker + global mutexes. Race conditions? Deadlocks?
3. **Correctness**: Coordinate systems (image pixels vs PDF coords vs zoom). PPV3 25-class label coverage. TATR box remapping math. Rotated table coordinate transform.
4. **Error handling**: What happens when addon isn't compiled? Model files missing? Corrupt PDF? ORT session creation fails?
5. **DRY**: Duplicated PNG decode logic? Duplicated coordinate conversion?
6. **Design deviation**: Does the implementation match the PPV3-driven pipeline described in the design doc? Is the MuPDF block → PPV3 label association correct?
7. **Incomplete**: Missing NMS for TATR rows/cols? Missing font.family in MuPDF extraction?
8. **Dependency graph**: Any remaining imports of deleted modules (sharp, mupdf, onnxruntime-node, PdfTextExtractor, etc.)?

## Output format
For each finding:
  [SEVERITY: CRITICAL/HIGH/MEDIUM/LOW] file:line — description
  Why it matters.
  Suggested fix: (code snippet)

If no issues found, say "No issues found."
```

---

## Prompt 2: 性能专项 Review

```
Review this code specifically for performance issues. Focus on hot paths, unnecessary allocations, blocking operations, and optimization opportunities. This is a PDF extraction pipeline that processes 5-20 page academic papers.

## Performance Context

Current benchmarks (11-page Circulation PDF, RTX 4070 SUPER):
- Total: 6.8s for 54 regions (52 text + 2 tables)
- PPV3 layout detection: 79ms/page GPU (DML), 72ms/page CPU
- TATR table structure: 64ms/page GPU (Vulkan), 260ms/page CPU
- MuPDF text extraction + render: ~15ms/page (sync C++ call)
- PNG decode (stb_image): included in detectLayout/detectTableFromPage times

Target: process each page in <100ms GPU, <500ms CPU. Currently meeting GPU target.

## Files to review

### C++ hot paths
- native/src/addon.cpp — focus on:
  - `resize_bilinear_rgb()` — naive bilinear resize, no SIMD. Called once per page (layout) + once per table (TATR). Target: 800×800 from ~1200×1600.
  - `LayoutDetectWorker::Execute()` — PNG decode + resize + normalize + ORT inference. All on libuv thread.
  - `TableStructureWorker::Execute()` — PNG decode + crop + resize + normalize + NCNN inference. On libuv thread.
  - `ExtractPage()` — MuPDF render + text extraction + PNG encode. Runs on main thread (sync). ~15ms/page.
  - `CropAndSavePng()` / `CropRotatePng()` — PNG decode full page just to crop a region. Decodes entire page PNG even for a small crop.
  - Memory: `std::vector<uint8_t>` copies in AsyncWorker constructors. PNG buffer copied from JS Buffer to vector.

### TypeScript hot paths
- src/Providers/OCR/LocalExtractor.ts — focus on:
  - Main loop: sequential `await nativeDetectLayout` per page. No page-level parallelism.
  - `buildMarkdownFromStructure()` — O(rows × cols × textLines) text matching.
  - `findPpv3LabelForBlock()` — O(blocks × textDets) overlap computation per page.
  - `removeOverlappingDetections()` — O(n²) pairwise comparison.
  - `matchTextLinesInBox()` — linear scan of all text lines per call, called multiple times per page.

## Specific questions
1. **PNG decode overhead**: `detectLayout` and `detectTableFromPage` each decode the full-page PNG from Buffer. Could the decoded RGB be cached and reused across calls for the same page?
2. **MuPDF document caching**: Each `extractPage()` call opens and closes the PDF document. For an 11-page PDF, that's 11 open/close cycles. Is `fz_open_document` expensive enough to warrant caching?
3. **Page-level parallelism**: Currently pages are processed sequentially. Could multiple pages be processed in parallel? The AsyncWorker already runs on libuv threads. What prevents parallel page processing?
4. **Buffer copies**: The AsyncWorker copies pixel data from JS Buffer to std::vector in the constructor (main thread). Could it use a persistent reference to the JS Buffer instead?
5. **Text matching**: `buildMarkdownFromStructure` does O(rows × cols × textLines) center-point matching. For a 30-row × 7-col table with 200 text lines, that's 42,000 comparisons. Could spatial indexing help?
6. **Bilinear resize**: The naive C++ resize is ~10ms for 1200×1600 → 800×800. NCNN has `ncnn::Mat::from_pixels_resize()` with SIMD. stb_image_resize2 is also available. Would switching save meaningful time?
7. **PNG encode in extractPage**: MuPDF renders to a pixmap (raw RGB), then we encode to PNG, then detectLayout decodes the PNG back to RGB. Could we skip the PNG round-trip and pass raw RGB directly?

## Output format
For each finding:
  [IMPACT: HIGH/MEDIUM/LOW] file:line — description
  Estimated savings: Xms per page / per document
  Suggested optimization: (approach + code sketch)
  Trade-off: (complexity, memory, correctness risk)

Prioritize by estimated real-world impact, not theoretical complexity.
```
