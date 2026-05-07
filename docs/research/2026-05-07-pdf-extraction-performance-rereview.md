# PDF Extraction Pipeline Performance Re-review

Scope: second review after the raw RGB / NCNN resize / page-cache optimization pass.

Files reviewed:
- `native/src/addon.cpp`
- `src/Providers/OCR/LocalExtractor.ts`
- `src/Providers/OCR/NativeAddonManager.ts`
- `native/index.d.ts`

## What Improved

The highest-impact issue from the previous review is mostly fixed. `ExtractPage()` now returns `rgbBuffer` directly (`native/src/addon.cpp:755`), and layout/table/crop APIs consume raw RGB rather than PNG (`native/src/addon.cpp:344`, `native/src/addon.cpp:527`, `native/src/addon.cpp:584`). This removes the repeated PNG encode/decode round trip from the core page path.

The resize path is also improved. PPV3 and TATR now use `ncnn::Mat::from_pixels_resize()` (`native/src/addon.cpp:237`, `native/src/addon.cpp:424`), and TATR softmax no longer allocates a vector per query (`native/src/addon.cpp:445`). The duplicated extraction of pages 4 and 5 is fixed by the TS `pageCache` (`src/Providers/OCR/LocalExtractor.ts:483`).

## Findings

[IMPACT: HIGH] `src/Providers/OCR/LocalExtractor.ts:483`, `src/Providers/OCR/LocalExtractor.ts:537`, `native/src/addon.cpp:755` - `pageCache` now retains every full-page raw RGB buffer until the whole document finishes. At the current render size, each page can hold roughly 5-9MB of external Buffer memory. A 20-page paper can keep 100-180MB live, before layout worker copies, table crops, text objects, and region objects. This is a new cost introduced by the raw RGB optimization.

Estimated savings: mostly memory, not CPU. Peak RSS can drop by roughly 60-150MB/document for 10-20 page papers. It also reduces GC/external-memory pressure and makes future page parallelism safer.

Suggested optimization:

```ts
for (let pageNum = 0; pageNum < realPageCount; pageNum++) {
  const pageData = getPage(pageNum);
  try {
    // process page
  } finally {
    // First 5 pages are only needed until their turn has been processed.
    pageCache.delete(pageNum);
  }
}
```

If you need the first 5 pages for preflight/font scan only, another option is to keep only their lightweight text/font data and release `rgbBuffer` before the main loop.

Trade-off: low complexity. Correctness risk is low because downstream output is already materialized into `allRegions`; no later stage needs page pixels after the page loop iteration.

[IMPACT: HIGH] `native/src/addon.cpp:347`, `native/src/addon.cpp:352`, `native/src/addon.cpp:543`, `native/src/addon.cpp:550` - raw RGB removed PNG decode, but layout still copies the entire page buffer on the JS thread before queueing the worker. `DetectLayout()` constructs `std::vector<uint8_t> pixels(...)` from the Buffer, so each page does a 5-9MB memcpy before returning a Promise. `DetectTableFromPage()` similarly crops on the JS thread before queueing the TATR worker.

Estimated savings: about 2-8ms/page of main-thread memcpy/stall for layout, plus 1-5ms/table for synchronous crop on large tables. More importantly, it removes event-loop stalls and makes bounded page parallelism practical.

Suggested optimization: keep a persistent reference to the JS Buffer and do copy/crop inside `AsyncWorker::Execute()`. For layout, no copy is required if the buffer is immutable during inference.

```cpp
class LayoutDetectWorker : public Napi::AsyncWorker {
public:
    LayoutDetectWorker(Napi::Env env, Napi::Buffer<uint8_t> rgb,
                       int width, int height, float threshold)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          ref_(Napi::Persistent(rgb)),
          data_(rgb.Data()),
          len_(rgb.Length()),
          width_(width),
          height_(height),
          threshold_(threshold) {}

    void Execute() override {
        // Validate len_ >= width_ * height_ * 3, then resize directly from data_.
    }

private:
    Napi::Reference<Napi::Buffer<uint8_t>> ref_;
    const uint8_t* data_;
    size_t len_;
};
```

For table detection, pass the full page Buffer reference to the worker and run `crop_rgb()` inside `Execute()`.

Trade-off: moderate lifecycle risk. The worker must hold a `Napi::Reference` until completion, validate buffer length, and document that the TS side must not mutate the Buffer while inference is running.

[IMPACT: MEDIUM] `src/Providers/OCR/LocalExtractor.ts:537`, `src/Providers/OCR/LocalExtractor.ts:542`, `native/src/addon.cpp:278`, `native/src/addon.cpp:432`, `native/src/addon.cpp:726` - page-level processing is still sequential, and the native side still serializes MuPDF, PPV3, and TATR with global mutexes. The optimization improved per-page CPU work, but document wall time is still bounded by a strict extract -> layout -> table -> next page chain.

Estimated savings: if implemented carefully, roughly 0.3-1.0s/document on 10-20 page GPU runs by overlapping sync MuPDF extraction and JS postprocessing with GPU inference. CPU mode can gain more, but only with thread-count tuning.

Suggested optimization: add bounded page scheduling only after the worker copy issue is fixed and the page cache is bounded. Use low concurrency on GPU because inference locks still serialize.

```ts
const concurrency = forceCpu ? 2 : 2;
const pageResults = await pMap(
  Array.from({ length: realPageCount }, (_, i) => i),
  processPage,
  { concurrency },
);
```

Native follow-up: either keep a single inference queue intentionally, or create explicit per-model worker queues instead of relying on global mutexes hidden inside each addon call.

Trade-off: moderate to high complexity. Parallel pages multiply raw RGB memory unless the cache is fixed first. ORT DML / NCNN Vulkan may not scale with multiple concurrent inferences, so benchmark both GPU and CPU modes.

[IMPACT: MEDIUM] `native/src/addon.cpp:720`, `native/src/addon.cpp:726`, `native/src/addon.cpp:748`, `native/src/addon.cpp:755`, `src/Providers/OCR/NativeAddonManager.ts:142` - `extractPage()` remains a synchronous native call on the Node main thread. It now avoids PNG encoding, but it still opens/loads/renders through MuPDF, copies the pixmap to a new external Buffer, extracts text, and creates many JS objects before returning.

Estimated savings: moving it to an AsyncWorker does not reduce CPU time directly, but removes roughly 5-15ms/page of event-loop blocking. On a daemon that ingests multiple papers or serves SSE/log traffic, this matters more than the single-document benchmark suggests.

Suggested optimization: add `extractPageAsync()` or a native `extractPages()` worker. If staying sequential, a batch worker that opens the document once and emits page results is simpler than long-lived JS-visible document handles.

```cpp
class ExtractPageWorker : public Napi::AsyncWorker {
    void Execute() override {
        // Render and collect plain C++ structs off-thread.
        // Convert to Napi objects only in OnOK().
    }
};
```

Trade-off: MuPDF context/document lifetime must be handled carefully. Do not share the current `g_fz_ctx` across concurrent workers without either cloning contexts or keeping extraction serialized in one worker.

[IMPACT: MEDIUM] `native/src/addon.cpp:692`, `native/src/addon.cpp:695`, `native/src/addon.cpp:705`, `native/src/addon.cpp:736` - the new MuPDF document cache is a single global "last document" cache. It helps the current one-document sequential path, but it is not a good shape for future parallel extraction or multiple simultaneous ingests: calls for different PDFs will evict each other under `g_fz_mutex`, and all MuPDF work remains globally serialized.

Estimated savings: current single-PDF path already gets most of the benefit, likely tens of milliseconds/document. The remaining opportunity is future scalability, not immediate per-page latency.

Suggested optimization: keep this as a short-term optimization, but prefer a per-document batch API for the next step:

```cpp
// extractPages(pdfPath, pageStart, pageEnd, zoom)
// Open once, render sequentially inside one worker, return all page payloads.
```

Also clear `g_cached_doc_path` in cleanup to avoid stale state:

```cpp
static void cleanup_mupdf_cache() {
    if (g_cached_doc && g_fz_ctx) fz_drop_document(g_fz_ctx, g_cached_doc);
    g_cached_doc = nullptr;
    g_cached_doc_path.clear();
}
```

Trade-off: a batch API is less flexible than page handles, but much safer for MuPDF lifetime and keeps the single-PDF hot path simple.

[IMPACT: MEDIUM] `native/src/addon.cpp:237`, `native/src/addon.cpp:241`, `native/src/addon.cpp:242` - PPV3 preprocessing still allocates and fills an `ncnn::Mat` plus a separate `std::vector<float> imageData` every page. The old scalar resize is gone, but this now does resize -> NCNN float mat -> second CHW normalization/copy -> ORT tensor.

Estimated savings: roughly 1-4ms/page and less allocator pressure if reused or fused. This is smaller than the PNG/raw-buffer work but still on every page.

Suggested optimization: use per-worker reusable scratch buffers or fuse resize output directly into the ORT tensor buffer if accuracy matches. At minimum, reserve/own scratch in the worker and avoid repeated heap growth.

```cpp
imageData_.resize(3 * MODEL_SIZE * MODEL_SIZE);
// Fill imageData_ directly, then CreateTensor over imageData_.data().
```

Trade-off: low to moderate. A fully fused custom resize path may reintroduce maintenance cost; benchmark before replacing the NCNN path that just improved performance.

[IMPACT: LOW] `native/src/addon.cpp:584`, `native/src/addon.cpp:607`, `src/Providers/OCR/LocalExtractor.ts:715` - image extraction no longer decodes full-page PNG, but crop-and-save is still synchronous and writes PNG on the main thread. This is fine when `skipImages` is true or papers have few figures, but it can still block the event loop for figure-heavy papers.

Estimated savings: little for the current 54-region benchmark if images are skipped or few. For 5-10 saved figures, moving encode/write off-thread can avoid roughly 25-150ms of main-thread stalls.

Suggested optimization: add `cropAndSavePngAsync()` using an AsyncWorker, or queue media writes after text/table extraction.

Trade-off: low to moderate. Async media writes need error propagation and cleanup if later postprocessing fails.

[IMPACT: LOW] `src/Providers/OCR/LocalExtractor.ts:295`, `src/Providers/OCR/LocalExtractor.ts:317`, `src/Providers/OCR/LocalExtractor.ts:318` - table text matching now uses `TextLineIndex`, which is the right direction. It still allocates and sorts a matched array per cell. For normal academic tables this is not dominant; for dense tables it remains visible.

Estimated savings: usually less than 1-3ms/table; more on very dense 100+ row tables.

Suggested optimization: filter per row once, sort row candidates once, then assign candidates to columns.

```ts
for (const rowBox of rows) {
  const rowLines = textIndex.linesInPdfBox(rowPdfBox).sort(readingOrder);
  for (const col of cols) {
    // filter rowLines by x overlap only
  }
}
```

Trade-off: low. Keep overlap matching rather than center-point-only matching to avoid losing wrapped or border-touching text.

## Status Against Previous Review

Closed or mostly closed:
- PNG encode/decode round trip on the core page path.
- Full-page PNG decode before TATR/crop.
- Naive scalar resize for TATR and PPV3.
- Re-extracting pages 4 and 5 during font-size scan.
- TATR softmax heap allocation.
- Text matching full scan per table cell.
- Per-block detection scaling allocation.

Still open:
- True page-level parallelism.
- Main-thread native work before/around AsyncWorker boundaries.
- Main-thread synchronous MuPDF extraction.
- Main-thread synchronous media PNG writes.

Newly introduced by optimization:
- Full-document raw RGB retention through unbounded `pageCache`.
- Full-page Buffer copy in `DetectLayout()` before queueing the worker.

## Recommended Next Order

1. Bound `pageCache` immediately; this is the safest quick fix.
2. Change layout/table workers to hold `Napi::Buffer` references and move full-page copy/crop work into `Execute()`.
3. Add phase timers for `extractPage`: render, RGB copy, text extraction, JS object creation. The next native refactor should be driven by these numbers.
4. Move `extractPage` to an async or batch worker if the daemon needs responsiveness during ingestion.
5. Only then experiment with bounded page parallelism.
