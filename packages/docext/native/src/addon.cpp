// CiteMine native addon: ONNX Runtime for every model (PP-DocLayoutV3, TATR, the glyph classifier and
// sessions the host opens itself), MuPDF page extraction with glyph repair, and RGB image operations.
// The JavaScript surface is declared in native/index.d.ts.
#include <napi.h>
#include <mutex>
#include "api.h"
#include "glyph_model.h"
#include "native_validation.h"
#include "ort_runtime.h"

// Bumped whenever an export changes shape; the TypeScript wrapper refuses other versions.
static constexpr int kApiVersion = 6;

// The addon is loaded by several threads (extraction, sentence labelling, the main thread for crash
// reporting), each its own JavaScript environment over one process-wide native state. The extraction
// models and MuPDF belong to the environment that loaded the layout model; another environment's
// teardown leaves them alone.
static std::mutex g_owner_mutex;
static napi_env g_model_owner = nullptr;

static void release_models() {
    release_mupdf();
    glyph::release_glyph_model();
    release_layout();
    release_tatr();
}

static void release_environment(napi_env env) {
    {
        std::lock_guard<std::mutex> lock(g_owner_mutex);
        if (g_model_owner == env) {
            release_models();
            g_model_owner = nullptr;
        }
    }
    release_sessions(env);
    release_ort();
}

static Napi::Value Dispose(const Napi::CallbackInfo& info) {
    release_environment(info.Env());
    return info.Env().Undefined();
}

static Napi::Value InitLayoutOwned(const Napi::CallbackInfo& info) {
    {
        std::lock_guard<std::mutex> lock(g_owner_mutex);
        g_model_owner = info.Env();
    }
    return InitLayout(info);
}

static Napi::Value GetApiVersion(const Napi::CallbackInfo& info) {
    return Napi::Number::New(info.Env(), kApiVersion);
}

static void cleanup_hook(void* env) { release_environment(static_cast<napi_env>(env)); }

// What this machine gives the addon (CPU features, the GPUs ONNX Runtime sees) and what it runs on now
// (the layout and table backends, the ORT version), for diagnostics and crash reports.
static Napi::Value GetSystemInfo(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    Napi::Object out = Napi::Object::New(env);
    describe_cpu(out);
    describe_ort_devices(out);
    describe_layout_backend(out);
    describe_table_backend(out);
    std::string version = ort_version();
    out.Set("ortVersion", version.empty() ? env.Null() : Napi::String::New(env, version));
    return out;
}

template <Napi::Value (*Callback)(const Napi::CallbackInfo&)>
static void define(Napi::Env env, Napi::Object exports, const char* name) {
    exports.Set(name, Napi::Function::New(env, checked_callback<Callback>, name));
}

static Napi::Object Init(Napi::Env env, Napi::Object exports) {
    napi_env raw = env;
    napi_add_env_cleanup_hook(env, cleanup_hook, raw);
    define<InitOnnxRuntime>(env, exports, "initOnnxRuntime");
    define<CreateSession>(env, exports, "createSession");
    define<RunSession>(env, exports, "runSession");
    define<ReleaseSession>(env, exports, "releaseSession");
    define<InitLayoutOwned>(env, exports, "initLayout");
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
    define<GetApiVersion>(env, exports, "getApiVersion");
    define<InitCrashReporting>(env, exports, "initCrashReporting");
    define<SetCrashConsent>(env, exports, "setCrashConsent");
    define<SetCrashTags>(env, exports, "setCrashTags");
    define<ScrubEnvironmentValues>(env, exports, "scrubEnvironmentValues");
    define<GetSystemInfo>(env, exports, "getSystemInfo");
    return exports;
}

NODE_API_MODULE(citemine_native, Init)
