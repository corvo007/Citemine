#pragma once
// ONNX Runtime for every model the addon runs. The library is not linked: initOnnxRuntime opens the
// one shipped beside the addon and takes its entry point by name. One environment per process,
// kept until the last JavaScript environment using the addon is torn down.
#include <napi.h>
#define ORT_API_MANUAL_INIT
#include <onnxruntime_cxx_api.h>
#include <functional>
#include <map>
#include <string>

// nullptr before initOnnxRuntime.
Ort::Env* shared_ort_env();
std::string ort_version();

// Execution providers: "cpu", "coreml", "dml", "webgpu". gpu_provider() is the one each model uses
// when a GPU is wanted: CoreML on macOS, DirectML on Windows, WebGPU on Linux when an NVIDIA, AMD or
// Intel GPU is present (else "cpu"). Call after initOnnxRuntime.
const char* gpu_provider();
// The name diagnostics report for a provider: "CoreML", "DML", "WebGPU", "CPU".
const char* provider_title(const std::string& provider);

// Session options for a provider. CoreML compiles to an ML Program and keeps the compiled form in
// cacheDir when given; freeDimensions fixes symbolic dimensions so every shape is static.
Ort::SessionOptions session_options(const std::string& provider, int threads, const std::string& cacheDir,
                                    const std::map<std::string, int64_t>& freeDimensions);

// Open a model file (UTF-8 path) with those options.
Ort::Session* open_session(const std::string& modelPath, const Ort::SessionOptions& options);

// A model on the GPU provider when wanted and it takes the model, else on the CPU; `provider` is
// the one it runs on and `fallbackReason` why the GPU one was refused. coremlFreeDimensions applies
// to the CoreML attempt only. `warmUp` runs one inference on the session before it is kept: a GPU
// session that loads but cannot run the model (Windows WebGPU on the layout model: GatherND out of
// range) falls back to the CPU here instead of failing the first page.
struct OpenedSession {
    Ort::Session* session;
    std::string provider;
    std::string fallbackReason;
};
OpenedSession open_preferring_gpu(const std::string& modelPath, bool wantGpu, int threads, const std::string& cacheDir,
                                  const std::map<std::string, int64_t>& coremlFreeDimensions,
                                  const std::function<void(Ort::Session&)>& warmUp);

// ORT's view of the machine's GPUs and NPUs (name, vendor and device IDs, kind), for diagnostics.
void describe_ort_devices(Napi::Object& out);

// Exports: initOnnxRuntime(libraryPath), createSession(modelPath, options), runSession(id, inputs),
// releaseSession(id).
Napi::Value InitOnnxRuntime(const Napi::CallbackInfo& info);
Napi::Value CreateSession(const Napi::CallbackInfo& info);
Napi::Value RunSession(const Napi::CallbackInfo& info);
Napi::Value ReleaseSession(const Napi::CallbackInfo& info);

// Sessions created from one JavaScript environment, released when it is torn down.
void release_sessions(napi_env env);
// The environment and library; only after every session is gone.
void release_ort();
