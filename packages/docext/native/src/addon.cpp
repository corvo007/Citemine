// CiteMine native addon: PP-DocLayoutV3 (ONNX Runtime), TATR (NCNN), MuPDF page extraction with
// glyph repair, and RGB image operations. The JavaScript surface is declared in native/index.d.ts.
#include <napi.h>
#include "api.h"
#include "glyph_model.h"
#include "native_validation.h"

// Bumped whenever an export changes shape; the TypeScript wrapper refuses other versions.
static constexpr int kApiVersion = 4;

static void release_all() {
    release_mupdf();
    release_layout();
    release_tatr();
    glyph::release_glyph_model();
}

static Napi::Value Dispose(const Napi::CallbackInfo& info) {
    release_all();
    return info.Env().Undefined();
}

static Napi::Value GetApiVersion(const Napi::CallbackInfo& info) {
    return Napi::Number::New(info.Env(), kApiVersion);
}

static void cleanup_hook(void*) { release_all(); }

template <Napi::Value (*Callback)(const Napi::CallbackInfo&)>
static void define(Napi::Env env, Napi::Object exports, const char* name) {
    exports.Set(name, Napi::Function::New(env, checked_callback<Callback>, name));
}

static Napi::Object Init(Napi::Env env, Napi::Object exports) {
    napi_add_env_cleanup_hook(env, cleanup_hook, nullptr);
    define<InitLayout>(env, exports, "initLayout");
    define<DetectLayout>(env, exports, "detectLayout");
    define<InitTatr>(env, exports, "initTatr");
    define<DetectTableFromPage>(env, exports, "detectTableFromPage");
    define<CropAndSavePng>(env, exports, "cropAndSavePng");
    define<CropRotateRgb>(env, exports, "cropRotateRgb");
    define<GetPageCount>(env, exports, "getPageCount");
    define<ExtractPage>(env, exports, "extractPage");
    define<ExtractImages>(env, exports, "extractImages");
    define<ConfigureGlyphs>(env, exports, "configureGlyphs");
    define<InitGlyphModel>(env, exports, "initGlyphModel");
    define<InspectGlyphs>(env, exports, "inspectGlyphs");
    define<RenderFontGlyph>(env, exports, "renderFontGlyph");
    define<FontFingerprints>(env, exports, "fontFingerprints");
    define<Dispose>(env, exports, "dispose");
    define<GetGpuInfo>(env, exports, "getGpuInfo");
    define<GetApiVersion>(env, exports, "getApiVersion");
    return exports;
}

NODE_API_MODULE(citemine_native, Init)
