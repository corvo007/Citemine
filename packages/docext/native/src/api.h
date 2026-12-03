#pragma once
// Functions exported to JavaScript (registered in addon.cpp, declared for TypeScript in
// native/index.d.ts) and the per-module release run by dispose() and at environment teardown.
// ONNX Runtime itself and the generic session exports are in ort_runtime.h.
#include <napi.h>

// layout.cpp — PP-DocLayoutV3 on ONNX Runtime
Napi::Value InitLayout(const Napi::CallbackInfo& info);
Napi::Value DetectLayout(const Napi::CallbackInfo& info);
void release_layout();
void describe_layout_backend(Napi::Object& out);

// tatr.cpp — Table Transformer on ONNX Runtime
Napi::Value InitTatr(const Napi::CallbackInfo& info);
Napi::Value DetectTableFromPage(const Napi::CallbackInfo& info);
void release_tatr();
void describe_table_backend(Napi::Object& out);

// cpu_info.cpp
void describe_cpu(Napi::Object& out);

// image_ops.cpp — RGB crops
Napi::Value CropAndSavePng(const Napi::CallbackInfo& info);
Napi::Value CropRotateRgb(const Napi::CallbackInfo& info);

// pdf_page.cpp — MuPDF page rendering, text and images
Napi::Value GetPageCount(const Napi::CallbackInfo& info);
Napi::Value ExtractPage(const Napi::CallbackInfo& info);
Napi::Value ExtractImages(const Napi::CallbackInfo& info);

// glyph_api.cpp — glyph repair rules and the tooling that builds them
Napi::Value ConfigureGlyphs(const Napi::CallbackInfo& info);
Napi::Value InitGlyphModel(const Napi::CallbackInfo& info);
Napi::Value InspectGlyphs(const Napi::CallbackInfo& info);
Napi::Value RenderFontGlyph(const Napi::CallbackInfo& info);
Napi::Value FontFingerprints(const Napi::CallbackInfo& info);

// mupdf_context.cpp
void release_mupdf();

// crash_reporting.cpp — sentry-native (native backend) for native crashes
Napi::Value InitCrashReporting(const Napi::CallbackInfo& info);
Napi::Value SetCrashConsent(const Napi::CallbackInfo& info);
// A spare stack for crash signals on the calling thread (so a stack overflow is still reported), and
// its release when the thread's environment ends. On Windows a stack guarantee instead, released with
// the thread.
void install_signal_stack();
void release_signal_stack();
// The step about to run, for the next native crash report (sentry-native breadcrumbs, which it keeps
// on disk, so they survive the crash): the model, the backend and the input it is given, never the
// document's content. Any thread; a no-op before initCrashReporting.
void crash_breadcrumb(const char* category, const std::string& message);
Napi::Value SetCrashTags(const Napi::CallbackInfo& info);
Napi::Value ScrubEnvironmentValues(const Napi::CallbackInfo& info);
