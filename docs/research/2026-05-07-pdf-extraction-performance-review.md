# PDF Extraction Pipeline Performance Review

Scope: `native/src/addon.cpp` and `src/Providers/OCR/LocalExtractor.ts`.

Context used for estimates: 5-20 page academic PDFs, current 11-page benchmark with 54 regions, PPV3 around 72-79ms/page, TATR around 64ms/table on GPU or 260ms/table on CPU, `extractPage` around 15ms/page.

## Findings

[IMPACT: HIGH] `native/src/addon.cpp:754`, `native/src/addon.cpp:341`, `native/src/addon.cpp:539` - The pipeline does a PNG round trip for every page. `ExtractPage()` renders an RGB MuPDF pixmap, encodes it to PNG, copies it into a JS `Buffer`, then `DetectLayout()` decodes the same PNG back to RGB. Every table path does another full-page PNG decode before cropping. This is the highest-value optimization because it removes CPU work from every page and also gives later stages a reusable decoded page image.

Estimated savings: about 8-20ms/page for PNG encode plus layout decode, plus 5-15ms per table or crop that currently decodes the full page again. For an 11-page paper with 2 tables, expect roughly 100-250ms/document; for 20-page figure/table-heavy papers, roughly 200-500ms/document.

Suggested optimization: add a raw page image API and pass RGB directly to layout, table, and crop helpers.

```cpp
// extractPageRaw(pdfPath, pageNum, zoom) -> { rgbBuffer, width, height, textLines, blocks }
size_t stride = fz_pixmap_stride(ctx, pix);
size_t bytes = static_cast<size_t>(h) * w * 3;
auto* owned = static_cast<uint8_t*>(std::malloc(bytes));
const uint8_t* samples = fz_pixmap_samples(ctx, pix);

for (int y = 0; y < h; y++) {
    std::memcpy(owned + static_cast<size_t>(y) * w * 3,
                samples + static_cast<size_t>(y) * stride,
                w * 3);
}

auto rgb = Napi::Buffer<uint8_t>::New(
    env,
    owned,
    bytes,
    [](Napi::Env, uint8_t* p) { std::free(p); }
);
result.Set("rgbBuffer", rgb);
```

```ts
const page = nativeExtractPageRaw(absPath, pageNum, PDF_RENDER_ZOOM);
const rawDetections = await nativeDetectLayoutRgb(page.rgbBuffer, page.width, page.height, threshold);
const result = await nativeDetectTableFromRgb(page.rgbBuffer, page.width, page.height, x1, y1, x2, y2);
```

Trade-off: raw RGB is larger than PNG, usually around 5-9MB/page at the current render zoom. Keep only a small page window in memory and release buffers promptly. Correctness risk is moderate: MuPDF pixmap stride, component count, and color space must be handled explicitly.

[IMPACT: HIGH] `src/Providers/OCR/LocalExtractor.ts:507`, `native/src/addon.cpp:269`, `native/src/addon.cpp:429`, `native/src/addon.cpp:732` - Page processing is sequential, and the native side serializes the expensive shared resources with global mutexes. `AsyncWorker` only moves part of the work to libuv; it does not create page-level parallelism because the TS loop awaits every page before starting the next, `ExtractPage()` is synchronous, PPV3 inference is locked by `g_layout_mutex`, TATR inference is locked by `g_tatr_mutex`, and MuPDF work is locked by `g_fz_mutex`.

Estimated savings: mainly document wall time, not single-page latency. On GPU, if inference must stay serialized, overlapping MuPDF/text prep and TS work with GPU inference can still save roughly 0.3-1.0s on 10-20 page documents. On CPU or table-heavy documents, safe parallel sessions/contexts can save 30-60% wall time, but only if thread oversubscription is controlled.

Suggested optimization: first implement bounded page scheduling; then make the native operations truly parallel-safe or explicitly pipeline them.

```ts
async function processPage(pageNum: number): Promise<ContentRegion[]> {
  const pageData = getPage(pageNum); // ideally async native worker
  const rawDetections = await nativeDetectLayout(pageData.pngBuffer, threshold);
  return buildRegionsForPage(pageNum, pageData, rawDetections);
}

const concurrency = hasGpu ? 2 : 3;
const pages = await mapLimit(range(realPageCount), concurrency, processPage);
```

Native-side direction:

```cpp
// Use an AsyncWorker for page extraction, and do not share one mutable fz_context
// across workers. Prefer per-worker cloned contexts or a native batch extractor.
class ExtractPageWorker : public Napi::AsyncWorker {
    void Execute() override {
        fz_context* ctx = fz_clone_context(g_fz_ctx);
        // open/load/render/extract with ctx, then drop ctx
    }
};
```

Trade-off: this is a real architecture change. ORT DML and NCNN Vulkan may serialize internally or require one session/net per worker. CPU mode needs retuning because ORT and NCNN already use 4 threads each; page concurrency can oversubscribe the CPU unless `num_threads` and `UV_THREADPOOL_SIZE` are coordinated.

[IMPACT: MEDIUM] `native/src/addon.cpp:341`, `native/src/addon.cpp:539`, `native/src/addon.cpp:601`, `native/src/addon.cpp:652` - The AsyncWorker boundary is after PNG decode/crop, so several "async" APIs still block the JS thread before returning a promise. `DetectLayout()` decodes on the main thread, `DetectTableFromPage()` decodes and crops on the main thread, and crop helpers are fully synchronous. This also prevents quickly queuing multiple page jobs.

Estimated savings: CPU time is mostly unchanged unless combined with the raw RGB API, but it removes repeated 5-15ms event-loop stalls per layout/table/crop call and makes bounded parallel scheduling effective.

Suggested optimization: as a smaller intermediate step before the raw RGB refactor, move PNG decode and crop into the worker and keep the JS buffer alive with a `Napi::Reference`.

```cpp
class LayoutDetectWorker : public Napi::AsyncWorker {
public:
    LayoutDetectWorker(Napi::Env env, Napi::Buffer<uint8_t> png, float threshold)
        : Napi::AsyncWorker(env),
          ref_(Napi::Persistent(png)),
          data_(png.Data()),
          len_(png.Length()),
          threshold_(threshold) {}

    void Execute() override {
        DecodedImage img;
        if (!decode_png(data_, len_, img)) {
            SetError("Failed to decode PNG for layout detection");
            return;
        }
        // resize, normalize, infer
    }

private:
    Napi::Reference<Napi::Buffer<uint8_t>> ref_;
    const uint8_t* data_;
    size_t len_;
};
```

Trade-off: this preserves the current PNG transport, so it is less invasive but only fixes blocking and scheduling. It assumes the JS `Buffer` is not mutated while the worker reads it; that is true for the current pipeline but should be documented.

[IMPACT: MEDIUM] `native/src/addon.cpp:744`, `native/src/addon.cpp:859`, `src/Providers/OCR/LocalExtractor.ts:493`, `src/Providers/OCR/LocalExtractor.ts:511` - `fz_open_document()` is called more often than necessary. For documents with at least 5 pages, pages 4 and 5 are extracted during the font-size scan and then extracted again in the main loop because only the first 3 preflight pages are cached. An 11-page document does 13 `ExtractPage()` calls plus one `GetPageCount()` open, not 11.

Estimated savings: easy TS cache fix saves about 30ms/document from the duplicated page 4/5 extraction. Opening the PDF once per document rather than once per page likely saves another 1-4ms/page, or about 10-80ms/document depending on PDF size and storage.

Suggested optimization: first cache all already extracted pages in TS. Then consider a native `extractPages()` batch API that opens the document once.

```ts
const pageCache = new Map<number, NativePageData>();

function getPage(pageNum: number): NativePageData {
  let page = pageCache.get(pageNum);
  if (page == null) {
    page = nativeExtractPage(absPath, pageNum, PDF_RENDER_ZOOM);
    pageCache.set(pageNum, page);
  }
  return page;
}

for (let p = 0; p < samplePages; p++) getPage(p);
for (let p = 0; p < Math.min(5, realPageCount); p++) {
  const pg = getPage(p);
  // collect font sizes
}
for (let pageNum = 0; pageNum < realPageCount; pageNum++) {
  const pageData = getPage(pageNum);
  // process page
}
```

Trade-off: the TS cache is low risk but holds PNG buffers longer. With raw RGB, bound the cache or process in windows. A global MuPDF document cache has higher lifecycle risk; a per-call batch API is safer than a long-lived document map.

[IMPACT: MEDIUM] `native/src/addon.cpp:86`, `native/src/addon.cpp:227`, `native/src/addon.cpp:231`, `native/src/addon.cpp:418`, `native/src/addon.cpp:422` - The bilinear resize path is scalar and allocates a resized RGB buffer, then a second float tensor/mat conversion pass. At roughly 10ms per 1200x1600 to 800x800 resize, this is a material share of the 100ms GPU page budget.

Estimated savings: about 5-8ms per resize call. For an 11-page paper with 2 tables, that is roughly 65-100ms/document; for a 20-page paper, roughly 100-200ms/document.

Suggested optimization: use the optimized library path where it already exists, and fuse conversion where possible.

```cpp
// TATR: let NCNN do SIMD resize and pixel packing.
ncnn::Mat in = ncnn::Mat::from_pixels_resize(
    pixels_.data(),
    ncnn::Mat::PIXEL_RGB,
    width_,
    height_,
    MODEL_SIZE,
    MODEL_SIZE
);
in.substract_mean_normalize(mean_vals, norm_vals);
```

For PPV3, use `stb_image_resize2` or another SIMD-capable resizer, then fuse RGB-to-CHW normalization into one pass. If model accuracy is sensitive, benchmark box drift against the current resize.

Trade-off: low implementation risk for TATR because NCNN owns the path. PPV3 has moderate correctness risk because different resize kernels can slightly shift detections; run the existing table/layout regression PDFs before replacing it.

[IMPACT: MEDIUM] `native/src/addon.cpp:601`, `native/src/addon.cpp:618`, `native/src/addon.cpp:652`, `native/src/addon.cpp:679`, `src/Providers/OCR/LocalExtractor.ts:212`, `src/Providers/OCR/LocalExtractor.ts:269` - Cropping and rotated-table preparation decode the full page PNG for every crop, then re-encode the result, and `cropAndSavePng()` also performs synchronous filesystem output. The benchmark with only 2 tables and no saved figures may hide this; figure-heavy papers will pay this repeatedly.

Estimated savings: about 5-20ms per crop, plus less event-loop blocking. A paper with 5 figures can recover roughly 25-100ms and avoid synchronous disk stalls.

Suggested optimization: after the raw RGB page API exists, crop from the cached page RGB instead of decoding a PNG per crop. Move PNG write to an AsyncWorker if images are not skipped.

```cpp
// cropAndSaveRgb(rgbBuffer, width, height, x1, y1, x2, y2, filePath)
crop_rgb(rgb.Data(), width, height, cx, cy, cw, ch, cropPixels);
stbi_write_png(filePath.c_str(), cw, ch, 3, cropPixels.data(), cw * 3);
```

Trade-off: API surface grows. Async image writing means callers need a promise or a later media finalization step; keep the existing sync API only for tests or CLI tools.

[IMPACT: LOW] `src/Providers/OCR/LocalExtractor.ts:275`, `src/Providers/OCR/LocalExtractor.ts:298`, `src/Providers/OCR/LocalExtractor.ts:106` - Text matching scans all page text lines for each table cell and each caption/table fallback. The cited 30-row by 7-column by 200-line case is 42,000 comparisons, which is not a dominant cost compared with model inference and image conversion, but it is easy to avoid.

Estimated savings: usually 0.5-3ms/table; up to 5-20ms on pathological dense tables or many caption/image boxes.

Suggested optimization: build a per-page spatial index once. For tables, filter candidate lines per row once, then assign to columns by overlap or center x.

```ts
const linesByY = [...textLines].sort((a, b) => a.y - b.y);

function linesInPdfBox(box: PdfBox): NativeTextLine[] {
  const start = lowerBound(linesByY, box.y1, (l) => l.y + l.h);
  const out: NativeTextLine[] = [];
  for (let i = start; i < linesByY.length && linesByY[i]!.y < box.y2; i++) {
    const l = linesByY[i]!;
    if (l.x < box.x2 && l.x + l.w > box.x1 && l.y + l.h > box.y1) out.push(l);
  }
  return out;
}
```

Trade-off: low performance risk, moderate correctness risk around multi-line cells and border-touching text. Keep overlap-based matching rather than center-only matching.

[IMPACT: LOW] `src/Providers/OCR/LocalExtractor.ts:413`, `src/Providers/OCR/LocalExtractor.ts:422`, `src/Providers/OCR/LocalExtractor.ts:570`, `src/Providers/OCR/LocalExtractor.ts:581` - Per-block PPV3 label assignment rescales every detection for every block and allocates a temporary `detPdf` object inside the inner loop. Exclusion filtering also compares every block with every exclusion box. Detection and block counts are small, but this is allocation churn on every page.

Estimated savings: usually less than 1-2ms/page.

Suggested optimization: pre-scale detections once per page and reuse typed/plain objects.

```ts
const scaledTextDets = textDets.map((det) => ({
  label: det.label,
  x1: det.box[0] / zoom,
  y1: det.box[1] / zoom,
  x2: det.box[2] / zoom,
  y2: det.box[3] / zoom,
}));

const excludeBoxesPdf = [...excludeDets, ...tableDets, ...imageDets, ...captionDets].map((det) => ({
  x1: det.box[0] / zoom,
  y1: det.box[1] / zoom,
  x2: det.box[2] / zoom,
  y2: det.box[3] / zoom,
}));
```

Trade-off: trivial. Do this only after the native image path work, because it will not move the benchmark much.

[IMPACT: LOW] `src/Providers/OCR/LocalExtractor.ts:140` - `removeOverlappingDetections()` is O(n^2). PPV3 detection counts are normally small, so this is not a current bottleneck. It becomes relevant only if the detector starts returning hundreds of boxes per page.

Estimated savings: near-zero on current papers; potentially a few milliseconds/page on noisy detector output.

Suggested optimization: sort by score descending and only compare boxes of overlapping coarse grid cells or same semantic group.

```ts
// Bucket by coarse cell before pairwise comparison.
const buckets = new Map<string, number[]>();
for (let i = 0; i < detections.length; i++) {
  for (const key of cellsTouchedBy(detections[i]!.box, 256)) {
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(i);
  }
}
```

Trade-off: extra complexity is not justified until detector counts are measured high.

[IMPACT: LOW] `native/src/addon.cpp:450`, `native/src/addon.cpp:580`, `native/src/addon.cpp:584` - Small heap allocations remain in tight native loops. TATR softmax allocates `std::vector<float> probs(nc)` for each of 125 queries, and PNG memory writing appends to a vector without reserving.

Estimated savings: less than 1ms/table in normal cases.

Suggested optimization: compute best softmax probability without heap allocation, and reserve PNG output capacity when dimensions are known.

```cpp
float sumExp = 0.0f;
float bestExp = 0.0f;
int bestClass = 0;
for (int c = 0; c < nc; c++) {
    float ev = std::exp(ld[i * nc + c] - maxL);
    sumExp += ev;
    if (ev > bestExp) {
        bestExp = ev;
        bestClass = c;
    }
}
float bestProb = bestExp / sumExp;
```

Trade-off: trivial, but low priority.

## Direct Answers To The Specific Questions

1. PNG decode cache: yes, but cache raw RGB rather than decoded PNG hidden inside C++. The better endpoint is `extractPageRaw()` plus `detectLayoutRgb()` and `detectTableFromRgb()`. A TS-level cache of PNG buffers does not fix repeated native full-page decode.

2. MuPDF document caching: likely worth a small optimization, but not as a long-lived global cache first. The immediate bug is duplicated extraction of pages 4 and 5. After that, prefer a per-document `extractPages()` batch API that opens once and loops pages.

3. Page-level parallelism: current code prevents it through the sequential TS loop, synchronous `extractPage()`, and native mutexes around MuPDF, ORT, and NCNN. `Promise.all()` alone will not solve it; it will mostly queue work behind locks and may oversubscribe CPU threads.

4. Buffer copies: the current worker constructors mostly receive already-decoded vectors; the costly copies are PNG encode/copy from MuPDF, stb decode into `DecodedImage::rgb`, crop copies, and `Napi::Buffer::Copy`. A persistent JS `Buffer` reference is useful as an intermediate step to move PNG decode into the worker, but raw RGB/external buffers are the bigger win.

5. Text matching: spatial indexing can help, but the cited 42,000 comparisons/table is small next to native model and image conversion costs. Implement row-filtering after native optimizations.

6. Bilinear resize: switching TATR to `ncnn::Mat::from_pixels_resize()` and PPV3 to a SIMD resize can save meaningful per-page budget, roughly 5-8ms/call. It is a good second-tier optimization after removing the PNG round trip.

7. PNG encode in `extractPage`: yes, skip it for model input paths. Keep PNG encoding only when the pipeline actually needs a persisted image or debug artifact.

## Suggested Implementation Order

1. Add phase timers that split `extractPage` into render, PNG encode, text extraction, JS object creation, and split layout/table into decode, resize, normalize, inference. The published total of 6.8s is much larger than the listed per-page hot paths, so timing granularity matters before large refactors.
2. Fix the TS page cache so font-scan pages are not extracted twice.
3. Add raw RGB page output and RGB-based layout/table/crop APIs.
4. Move decode/crop work behind AsyncWorker boundaries if any PNG APIs remain.
5. Add bounded page-level scheduling only after the native locks and thread counts are made explicit.
6. Replace the resize path and validate layout/table regressions.
7. Apply JS spatial-index and allocation cleanups if profiling still shows JS postprocessing time.
