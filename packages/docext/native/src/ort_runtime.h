#pragma once
// ONNX Runtime for every model the addon runs. The library is not linked: initOnnxRuntime opens the
// one shipped beside the addon and takes its entry point by name. One environment per process; the
// process lets go of it when the last JavaScript environment using the addon is torn down, and the
// library closes once the last session opened on it (and any inference running on one) is gone.
#include <napi.h>
#define ORT_API_MANUAL_INIT
#include <onnxruntime_cxx_api.h>
#include <functional>
#include <map>
#include <memory>
#include <string>

// "" before initOnnxRuntime.
std::string ort_version();

// The name diagnostics report for a provider: "CoreML", "DML", "WebGPU", "CPU".
const char* provider_title(const std::string& provider);

// The opened library and the process's Ort::Env (ort_runtime.cpp).
struct OrtRuntime;

// A session and the runtime it calls into. Members are destroyed in reverse order: the session is
// released before the runtime, and holding a ModelSession keeps the library loaded.
struct ModelSession {
    std::shared_ptr<OrtRuntime> runtime;
    std::unique_ptr<Ort::Session> session;
};

// Open a model file (UTF-8 path) on an execution provider: "cpu", "coreml", "dml", "webgpu". CoreML
// compiles to an ML Program and keeps the compiled form in cacheDir when given; freeDimensions fixes
// symbolic dimensions so every shape is static. Throws when initOnnxRuntime has not run.
std::unique_ptr<ModelSession> open_session(const std::string& modelPath, const std::string& provider, int threads,
                                           const std::string& cacheDir,
                                           const std::map<std::string, int64_t>& freeDimensions);

// A model on the GPU provider when wanted and it takes the model, else on the CPU; `provider` is
// the one it runs on and `fallbackReason` why the GPU one was refused. The GPU provider is CoreML on
// macOS, DirectML on Windows, WebGPU on Linux when an NVIDIA, AMD or Intel GPU and its Vulkan driver
// are present. coremlFreeDimensions applies to the CoreML attempt only. `warmUp` runs one inference
// on the session before it is kept: a GPU session that loads but cannot run the model (Windows WebGPU
// on the layout model: GatherND out of range) falls back to the CPU here instead of failing the first
// page.
struct OpenedSession {
    std::unique_ptr<ModelSession> session;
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
// The process's hold on the runtime, once no JavaScript environment uses it. Sessions still open and
// inferences still running keep the library loaded until they finish.
void release_ort();
