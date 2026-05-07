# OCR Native Addon Refactor Review - 2026-05-07

Scope reviewed:

- `native/src/addon.cpp`
- `native/CMakeLists.txt`
- `native/index.d.ts`
- `src/Providers/OCR/LocalExtractor.ts`
- `src/Providers/OCR/NativeAddonManager.ts`
- `src/Providers/OCR/PostProcessor.ts`
- Supporting ingestion/retrieval/library files listed in the review request

Verification run:

- `yarn typecheck` - passed
- `yarn lint` - failed on pre-existing lint issues outside the OCR files reviewed here
- `yarn build:native` - could not run in this environment because `cmake-js` reported CMake is not installed
- `node scripts/test-native-addon.mjs` - failed because the script still imports removed packages (`sharp`, `mupdf`)

## Findings

[SEVERITY: CRITICAL] `native/src/addon.cpp:76` - `utf8_to_wstring` writes one wide character past the end of the `std::wstring` buffer.

`MultiByteToWideChar(..., -1, nullptr, 0)` returns a length that includes the terminating NUL. The code allocates `len - 1` characters, then calls `MultiByteToWideChar(..., ws.data(), len)`, so the terminating NUL is written out of bounds. This runs during layout model initialization and can corrupt heap metadata or adjacent objects.

Why it matters: this is a real native memory-safety bug in process startup. It may appear nondeterministic because normal ASCII paths often "work" while still writing past the buffer.

Suggested fix:

```cpp
static std::wstring utf8_to_wstring(const std::string& s) {
    if (s.empty()) return {};

    int len = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, nullptr, 0);
    if (len <= 0) return {};

    std::wstring ws(static_cast<size_t>(len), L'\0');
    int written = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, ws.data(), len);
    if (written <= 0) return {};

    ws.resize(static_cast<size_t>(written - 1)); // drop terminating NUL
    return ws;
}
```

[SEVERITY: HIGH] `native/src/addon.cpp:64` - `cleanup_globals()` can delete ORT/NCNN objects while async workers are still using them.

`LayoutDetectWorker::Execute()` checks `g_layout_session` before locking, then locks only around `Run()`. `TableStructureWorker::Execute()` has the same pattern for `g_tatr_net`. Meanwhile `Dispose()` calls `cleanup_globals()` with no mutex and can delete `g_layout_session` / `g_tatr_net` during shutdown, explicit disposal, or re-init. `InitLayout()` and `InitTatr()` also swap globals without holding the worker mutexes.

Why it matters: shutdown during OCR or a retry/re-init can create a use-after-free in native code. This is especially likely because `src/Lib/Daemon.ts:257` calls `disposeNativeModels()` during shutdown without waiting for OCR workers to drain.

Suggested fix:

```cpp
static void cleanup_globals() {
    std::scoped_lock lock(g_layout_mutex, g_tatr_mutex, g_fz_mutex);
    delete g_layout_session; g_layout_session = nullptr;
    delete g_ort_env; g_ort_env = nullptr;
    delete g_tatr_net; g_tatr_net = nullptr;
    if (g_tatr_vulkan) {
        ncnn::destroy_gpu_instance();
        g_tatr_vulkan = false;
    }
    if (g_fz_ctx) {
        fz_drop_context(g_fz_ctx);
        g_fz_ctx = nullptr;
    }
    if (g_ort_dll) { FreeLibrary(g_ort_dll); g_ort_dll = nullptr; }
}

// In LayoutDetectWorker::Execute()
std::vector<Ort::Value> outputs;
{
    std::lock_guard<std::mutex> lock(g_layout_mutex);
    if (!g_layout_session) {
        SetError("Layout model not initialized. Call initLayout() first.");
        return;
    }
    outputs = g_layout_session->Run(
        Ort::RunOptions{nullptr},
        inputNames, inputTensors.data(), inputTensors.size(),
        outputNames, 2
    );
}
```

Apply the same "lock, then check, then use" pattern to TATR inference and hold the same mutex during model swaps in `InitLayout()` / `InitTatr()`.

[SEVERITY: HIGH] `native/src/addon.cpp:687` - MuPDF uses an unlimited global store and the context is never dropped.

`ensure_fz_ctx()` creates the MuPDF context with `FZ_STORE_UNLIMITED`, and `cleanup_globals()` does not call `fz_drop_context(g_fz_ctx)`. Because the same context is reused across all PDFs, MuPDF's store can retain resources indefinitely across ingestion runs.

Why it matters: local PDF ingestion can grow memory over time, especially with image-heavy PDFs or long daemon sessions. `disposeNativeModels()` currently logs "Disposed" but does not dispose MuPDF at all.

Suggested fix:

```cpp
static constexpr size_t MUPDF_STORE_LIMIT = 64u * 1024u * 1024u;

static void ensure_fz_ctx() {
    if (!g_fz_ctx) {
        g_fz_ctx = fz_new_context(nullptr, nullptr, MUPDF_STORE_LIMIT);
        if (!g_fz_ctx) throw std::runtime_error("failed to create MuPDF context");
        fz_register_document_handlers(g_fz_ctx);
    }
}

// In cleanup_globals(), while holding g_fz_mutex:
if (g_fz_ctx) {
    fz_drop_context(g_fz_ctx);
    g_fz_ctx = nullptr;
}

// Optional after each document:
fz_empty_store(g_fz_ctx);
```

[SEVERITY: HIGH] `src/Providers/OCR/LocalExtractor.ts:453` - absolute PDF paths are corrupted by unconditional `join(process.cwd(), pdfPath)`.

`extractWithLocalDocling()` always does:

```ts
const absPath = join(process.cwd(), pdfPath).replace(/\\/g, "/");
```

On Windows, passing `D:\tmp\a.pdf` produces `D:\onedrive\codelab\paper-qa-ui\D:\tmp\a.pdf`. This breaks documented/likely paths when `CITEMINE_DATA_DIR` is absolute, when callers pass absolute upload/download paths, or when tests call the extractor directly with an absolute path.

Why it matters: the default relative `data/` path hides this bug, but production configuration supports a custom data directory. Any absolute data directory will make local OCR fail before MuPDF can open the PDF.

Suggested fix:

```ts
import { basename, resolve } from "node:path";

const absPath = resolve(pdfPath);
const pdfBasename = basename(pdfPath).replace(/\.pdf$/i, "");
```

[SEVERITY: MEDIUM] `src/Providers/OCR/LocalExtractor.ts:598` - output `ContentRegion.bbox` mixes PDF coordinates and rendered image pixels.

Text regions use MuPDF block boxes in PDF units (`block.bbox`). Table and image regions use PPV3 detection boxes in rendered image pixels (`det.box`). This makes `ContentRegion.bbox` unit-inconsistent within the same extraction result.

Why it matters: downstream readers, caches, future PDF-viewer overlays, and region-level debugging cannot safely interpret `bbox`. A table/image box will be off by `PDF_RENDER_ZOOM` relative to text boxes on the same page.

Suggested fix:

```ts
function imageBoxToPdf(box: BBox): BBox {
  const z = PDF_RENDER_ZOOM;
  return { x1: box.x1 / z, y1: box.y1 / z, x2: box.x2 / z, y2: box.y2 / z };
}

// Keep image-space boxes for crop/table inference:
const tableBoxImage: BBox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };

// Store PDF-space boxes in ContentRegion:
allRegions.push({
  type: "table",
  pageNum: pageNum + 1,
  content: tableMarkdown,
  caption: captionMap.get(det) ?? null,
  imagePath: null,
  bbox: imageBoxToPdf(tableBoxImage),
  layoutLabel: det.label,
  lines: [],
});
```

Apply the same conversion to image regions and table fallback text regions.

[SEVERITY: MEDIUM] `native/src/addon.cpp:86` - bilinear resize reads out of bounds for 1-pixel-wide or 1-pixel-high inputs.

`resize_bilinear_rgb()` clamps `iy` to `sh - 2` and `ix` to `sw - 2`. If `sw === 1` or `sh === 1`, those become `-1`. The table path can produce this because `DetectTableFromPage()` and `CropRotatePng()` coerce invalid/tiny crops to at least 1 pixel with `std::max(1, ...)`.

Why it matters: a malformed PPV3 table box, a tiny crop, or a corrupt/edge-case PNG can crash the addon or read invalid memory during TATR inference.

Suggested fix:

```cpp
static void resize_bilinear_rgb(
    const uint8_t* src, int sw, int sh,
    uint8_t* dst, int dw, int dh)
{
    if (!src || !dst || sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) {
        throw std::runtime_error("invalid resize dimensions");
    }

    if (sw == 1 || sh == 1) {
        for (int y = 0; y < dh; y++) {
            int sy = sh == 1 ? 0 : std::min(sh - 1, (y * sh) / dh);
            for (int x = 0; x < dw; x++) {
                int sx = sw == 1 ? 0 : std::min(sw - 1, (x * sw) / dw);
                memcpy(&dst[(y * dw + x) * 3], &src[(sy * sw + sx) * 3], 3);
            }
        }
        return;
    }

    // existing bilinear path...
}
```

Also reject invalid boxes before crop:

```cpp
if (bx2 <= bx1 || by2 <= by1) {
    Napi::Error::New(env, "invalid crop box").ThrowAsJavaScriptException();
    return env.Undefined();
}
```

[SEVERITY: MEDIUM] `native/src/addon.cpp:461` - TATR post-processing ignores structural classes needed for faithful tables and performs no box dedupe.

The parser keeps only class `1=column`, `2=row`, and `3=column_header`. It drops `4=projected_row_header` and `5=spanning_cell`, then sorts rows/cols without any duplicate suppression. `buildMarkdownFromStructure()` later creates a simple rectangular grid, so multi-column headers, row headers, and spanning cells are lost.

Why it matters: the native migration removed the old recognizers, so this is now the only local table path. Complex biomedical tables commonly use spanning headers and row headers; dropping these classes makes table markdown structurally misleading even when TATR detects them.

Suggested fix:

```cpp
std::vector<BBox> projectedRowHeaders_;
std::vector<BBox> spanningCells_;

// TATR labels:
// 0=table, 1=column, 2=row, 3=column_header,
// 4=projected_row_header, 5=spanning_cell
if (bestClass == 1) cols_.push_back(bb);
else if (bestClass == 2) rows_.push_back(bb);
else if (bestClass == 3) headers_.push_back(bb);
else if (bestClass == 4) projectedRowHeaders_.push_back(bb);
else if (bestClass == 5) spanningCells_.push_back(bb);

dedupe_boxes(rows_, 0.85f);
dedupe_boxes(cols_, 0.85f);
dedupe_boxes(headers_, 0.85f);
```

Expose these boxes in `TableStructureResult`, then handle them in the TypeScript markdown builder rather than silently discarding them.

[SEVERITY: MEDIUM] `scripts/test-native-addon.mjs:3` - migration left runnable scripts importing deleted dependencies and deleted modules.

Examples found:

- `scripts/test-native-addon.mjs` imports `sharp` and `mupdf`, and still calls the old `detectLayout(rgb, w, h, threshold)` signature.
- Multiple scripts still import `onnxruntime-node`, `@/Lib/PdfRenderPool`, `@/Lib/PdfTextExtractor`, `@/Providers/OCR/LayoutDetector`, `@/Providers/OCR/TatrTableRecognizer`, and `@/Providers/OCR/SlanetTableRecognizer`.
- `yarn.lock` still contains stale entries for removed packages (`sharp`, `mupdf`, `onnxruntime-node`).

Why it matters: the scripts are the natural regression surface for this refactor, but they now fail before reaching the addon. I confirmed `node scripts/test-native-addon.mjs` fails with `ERR_MODULE_NOT_FOUND: Cannot find package 'sharp'`.

Suggested fix:

```js
// scripts/test-native-addon.mjs
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const addon = require("../native/build/Release/citemine_native.node");

const pdfPath = path.resolve(process.argv[2]);
addon.initTatr(
  path.resolve("models/tatr-structure/model_merged.ncnn.param"),
  path.resolve("models/tatr-structure/model_merged.ncnn.bin"),
  addon.getGpuInfo().vulkanGpuCount > 0,
);
addon.initLayout(
  path.resolve("models/pp_doclayoutv3.onnx"),
  path.resolve("native/lib/onnxruntime/lib/onnxruntime.dll"),
);

const page = addon.extractPage(pdfPath, 0, 2);
const dets = await addon.detectLayout(page.pngBuffer, 0.3);
console.log({ detections: dets.length, width: page.width, height: page.height });
addon.dispose();
```

Then remove or port the remaining legacy scripts and regenerate the lockfile:

```powershell
rg -l "sharp|mupdf|onnxruntime-node|PdfRenderPool|PdfTextExtractor|LayoutDetector|TatrTableRecognizer|SlanetTableRecognizer|OnnxSessionManager|ImagePreprocess" scripts
yarn install
```

[SEVERITY: LOW] `native/src/addon.cpp:774` - `font.family` is always returned as an empty string.

The TypeScript declaration exposes `font?: { name; family; size; weight; style }`, but the addon sets `family` to `""` for every line.

Why it matters: downstream code currently uses size/weight more than family, so this is not breaking today. But it is an incomplete API contract and will mislead future layout heuristics if they start relying on font family.

Suggested fix:

```cpp
static std::string derive_font_family(const char* name) {
    if (!name) return "";
    std::string s(name);
    size_t comma = s.find(',');
    if (comma != std::string::npos) s.resize(comma);
    size_t dash = s.find('-');
    if (dash != std::string::npos) s.resize(dash);
    return s;
}

const char* name = fz_font_name(g_fz_ctx, ch->font);
f.Set("name", name ? name : "");
f.Set("family", derive_font_family(name));
```

[SEVERITY: LOW] `src/Services/Ingestion/AcquisitionPipeline.ts:326` - metadata fields present in `NormalizedPaper` are still dropped before ingestion.

`NormalizedPaper` includes `volume`, `issue`, `pages`, `paperType`, `isOpenAccess`, `publisher`, and `primaryCategory`; `writeProjectedToSqlite()` can write those fields; but `IngestionInput.metadata` and `buildMetadata()` do not pass most of them through. This leaves DB columns such as `paper_type`, `is_open_access`, `volume`, `issue`, and `pages` null/default even when search providers already returned the data.

Why it matters: this is the same class of "external data first collected, then discarded" bug called out in the project rules. It causes missing frontend metadata and prevents later filters from working without backfill or extra API calls.

Suggested fix:

```ts
// src/Types/Retrieval.ts
metadata: z.object({
  // existing fields...
  volume: z.string().optional(),
  issue: z.string().optional(),
  pages: z.string().optional(),
  paperType: z.string().optional(),
  isOpenAccess: z.boolean().optional(),
  publisher: z.string().optional(),
  primaryCategory: z.string().optional(),
})

// src/Services/Ingestion/AcquisitionPipeline.ts
function buildMetadata(paper: NormalizedPaper): IngestionMetadata {
  return {
    // existing fields...
    volume: paper.volume ?? undefined,
    issue: paper.issue ?? undefined,
    pages: paper.pages ?? undefined,
    paperType: paper.paperType ?? undefined,
    isOpenAccess: paper.isOpenAccess,
    publisher: paper.publisher ?? undefined,
    primaryCategory: paper.primaryCategory ?? undefined,
  };
}
```

## Notes

No remaining imports of the deleted OCR modules were found under `src/` except comments. The stale imports are concentrated in `scripts/` and stale lockfile entries.

The native addon can be required and model initialization works with the existing built artifact, but I could not verify a clean native rebuild because `cmake-js` could not find CMake in this environment.
