// ONNX Runtime for every model: the library, the process's environment, session options per execution
// provider, and the generic session exports (models the TypeScript side owns, such as the discourse
// classifier).
#include "ort_runtime.h"

#include "utf8_path.h"
#ifndef _WIN32
#include <dlfcn.h>
#endif
#include <algorithm>
#include <cstdlib>
#include <filesystem>
#include <chrono>
#include <cstdio>
#include <memory>
#include <mutex>
#include <set>
#include <stdexcept>
#include <unordered_map>
#include <vector>
#include "native_validation.h"

// The library and the environment created from it. Every session holds this, so neither goes away
// while a session (or an inference running on one) still calls into it: the environment is released,
// then the library closed, when the last holder lets go.
struct OrtRuntime {
#ifdef _WIN32
    HMODULE library = nullptr;
#else
    void* library = nullptr;
#endif
    const OrtApiBase* base = nullptr;
    std::unique_ptr<Ort::Env> env;

    OrtRuntime() = default;
    OrtRuntime(const OrtRuntime&) = delete;
    OrtRuntime& operator=(const OrtRuntime&) = delete;
    ~OrtRuntime() {
        env.reset();
#ifdef _WIN32
        if (library) FreeLibrary(library);
#else
        if (library) dlclose(library);
#endif
    }
};

namespace {

// The process's hold on the runtime while any JavaScript environment that called initOnnxRuntime
// remains; g_loaded also sees a runtime that only open sessions still hold, so a later
// initOnnxRuntime takes it up again instead of loading a second one. Never destroyed: whatever is
// still held at exit stays loaded rather than unloading under threads that may still run.
std::shared_ptr<OrtRuntime>& g_runtime = *new std::shared_ptr<OrtRuntime>();
std::weak_ptr<OrtRuntime> g_loaded;
std::set<napi_env> g_users;
std::mutex g_mutex;

struct OwnedSession {
    std::shared_ptr<ModelSession> session;
    napi_env owner;
};
std::unordered_map<uint32_t, OwnedSession>& g_sessions = *new std::unordered_map<uint32_t, OwnedSession>();
uint32_t g_next_session = 1;

std::shared_ptr<ModelSession> find_session(uint32_t id) {
    std::lock_guard<std::mutex> lock(g_mutex);
    auto found = g_sessions.find(id);
    if (found == g_sessions.end()) throw std::invalid_argument("No session " + std::to_string(id));
    return found->second.session;
}

std::shared_ptr<OrtRuntime> loaded_runtime() {
    std::lock_guard<std::mutex> lock(g_mutex);
    return g_loaded.lock();
}

// Open the library and create the environment; nothing is published until both succeed, and a
// failure closes what this call opened.
std::shared_ptr<OrtRuntime> load_runtime(const std::string& path) {
    auto runtime = std::make_shared<OrtRuntime>();
    using GetApiBase = const OrtApiBase*(ORT_API_CALL*)();
    GetApiBase getApiBase = nullptr;
#ifdef _WIN32
    // DirectML.dll and dxcompiler.dll sit beside onnxruntime.dll and are loaded from there.
    std::string dir = path.substr(0, path.find_last_of("/\\"));
    SetDllDirectoryW(utf8_to_wstring(dir).c_str());
    runtime->library = LoadLibraryW(utf8_to_wstring(path).c_str());
    SetDllDirectoryW(nullptr);
    if (runtime->library) getApiBase = reinterpret_cast<GetApiBase>(GetProcAddress(runtime->library, "OrtGetApiBase"));
#else
    runtime->library = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (runtime->library) getApiBase = reinterpret_cast<GetApiBase>(dlsym(runtime->library, "OrtGetApiBase"));
#endif
    if (!getApiBase) throw std::runtime_error("Failed to load ORT library: " + path);
    runtime->base = getApiBase();
    // A runtime older than the headers the addon was built with returns no table.
    const OrtApi* api = runtime->base->GetApi(ORT_API_VERSION);
    if (!api)
        throw std::runtime_error(std::string("ONNX Runtime ") + runtime->base->GetVersionString() + " at " + path +
                                 " does not provide API version " + std::to_string(ORT_API_VERSION));
    Ort::InitApi(api);
    runtime->env = std::make_unique<Ort::Env>(ORT_LOGGING_LEVEL_WARNING, "citemine");
    return runtime;
}

}  // namespace

std::string ort_version() {
    std::shared_ptr<OrtRuntime> runtime = loaded_runtime();
    return runtime ? runtime->base->GetVersionString() : "";
}

namespace {

#if !defined(__APPLE__) && !defined(_WIN32)
// The file names of the Vulkan loader's driver manifests, which say the driver: nvidia_icd.json,
// radeon_icd.x86_64.json, intel_icd.x86_64.json, nouveau_icd.x86_64.json, lvp_icd.x86_64.json (Mesa's
// software llvmpipe)... Searched as the loader does: VK_DRIVER_FILES (or the older VK_ICD_FILENAMES)
// replaces the standard directories, VK_ADD_DRIVER_FILES adds to them; each entry is a manifest or a
// directory of them. Unreadable paths are skipped.
void add_manifests(const std::string& path, std::vector<std::string>& names) {
    std::error_code ec;
    if (std::filesystem::is_directory(path, ec)) {
        for (std::filesystem::directory_iterator it(path, ec), end; !ec && it != end; it.increment(ec))
            names.push_back(it->path().filename().string());
    } else if (std::filesystem::exists(path, ec)) {
        names.push_back(std::filesystem::path(path).filename().string());
    }
}

void add_path_list(const char* value, const std::string& suffix, std::vector<std::string>& names) {
    const std::string list = value;
    for (size_t start = 0; start <= list.size();) {
        const size_t end = std::min(list.find(':', start), list.size());
        const std::string entry = list.substr(start, end - start);
        if (!entry.empty()) add_manifests(entry + suffix, names);
        start = end + 1;
    }
}

std::vector<std::string> vulkan_driver_manifests() {
    std::vector<std::string> names;
    if (const char* added = std::getenv("VK_ADD_DRIVER_FILES"); added && *added) add_path_list(added, "", names);
    for (const char* var : {"VK_DRIVER_FILES", "VK_ICD_FILENAMES"}) {
        const char* value = std::getenv(var);
        if (!value || !*value) continue;
        add_path_list(value, "", names);
        return names;  // set: the loader reads only these
    }
    const std::string icd = "/vulkan/icd.d";
    const char* home = std::getenv("HOME");
    const char* configHome = std::getenv("XDG_CONFIG_HOME");
    if (configHome && *configHome) add_manifests(configHome + icd, names);
    else if (home) add_manifests(std::string(home) + "/.config" + icd, names);
    const char* configDirs = std::getenv("XDG_CONFIG_DIRS");
    add_path_list(configDirs && *configDirs ? configDirs : "/etc/xdg", icd, names);
    add_manifests("/etc" + icd, names);
    const char* dataHome = std::getenv("XDG_DATA_HOME");
    if (dataHome && *dataHome) add_manifests(dataHome + icd, names);
    else if (home) add_manifests(std::string(home) + "/.local/share" + icd, names);
    const char* dataDirs = std::getenv("XDG_DATA_DIRS");
    add_path_list(dataDirs && *dataDirs ? dataDirs : "/usr/local/share:/usr/share", icd, names);
    return names;
}

// The manifest name prefixes of each vendor's own (hardware) Vulkan drivers.
bool has_driver_for(uint32_t vendor, const std::vector<std::string>& manifests) {
    std::vector<std::string> prefixes;
    if (vendor == 0x10de) prefixes = {"nvidia", "nouveau"};
    else if (vendor == 0x1002) prefixes = {"radeon", "amd"};
    else if (vendor == 0x8086) prefixes = {"intel"};
    for (const std::string& name : manifests)
        for (const std::string& prefix : prefixes)
            if (name.rfind(prefix, 0) == 0) return true;
    return false;
}

// A GPU of a vendor whose Vulkan drivers WebGPU can use, with that vendor's Vulkan driver installed.
// ORT lists PCI devices, so a CPU-only machine shows only its virtual display (Cirrus 0x1013 on
// Alibaba Cloud). A GPU without its own Vulkan driver would get Mesa's llvmpipe instead, which is
// 12-16 times slower than the CPU and takes about 20 s of warm-up to find out (Ubuntu 24.04, 12-02).
bool has_vendor_gpu(OrtRuntime& runtime) {
    const std::vector<std::string> manifests = vulkan_driver_manifests();
    for (const Ort::ConstHardwareDevice& device : runtime.env->GetHardwareDevices()) {
        const uint32_t vendor = device.VendorId();
        if (device.Type() == OrtHardwareDeviceType_GPU && has_driver_for(vendor, manifests)) return true;
    }
    return false;
}
#endif

// The provider a model tries when a GPU is wanted: CoreML on macOS, DirectML on Windows, WebGPU over
// Vulkan on Linux only where a vendor GPU and its Vulkan driver are present (open_preferring_gpu also
// times it, for a driver that is installed but falls back to software or is broken), else "cpu".
std::string gpu_provider(OrtRuntime& runtime) {
#if defined(__APPLE__)
    (void)runtime;
    return "coreml";
#elif defined(_WIN32)
    (void)runtime;
    return "dml";
#else
    return has_vendor_gpu(runtime) ? "webgpu" : "cpu";
#endif
}

Ort::SessionOptions session_options(const OrtRuntime& runtime, const std::string& provider, int threads,
                                    const std::string& cacheDir, const std::map<std::string, int64_t>& freeDimensions) {
    Ort::SessionOptions opts;
    opts.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
    opts.SetIntraOpNumThreads(threads);
    for (const auto& [name, value] : freeDimensions) opts.AddFreeDimensionOverrideByName(name.c_str(), value);
    if (provider == "cpu") return opts;
    if (provider == "coreml") {
        // ML Program is the CoreML format that takes transformer matmuls; the older NeuralNetwork format
        // keeps them on the CPU (layout model: 770 of 1,400 nodes in 144 partitions, against 1,097 of
        // 1,215 in 17) and runs in fp16, which shifts boxes. All compute units: the Neural Engine alone
        // is slower than with the GPU (343 against 191 ms/page).
        std::unordered_map<std::string, std::string> coreml{{"ModelFormat", "MLProgram"}, {"MLComputeUnits", "ALL"}};
        // Compiled partitions are reused across processes (about 7 s of the layout model's 12 s load).
        // ORT keys the cache by model path and does not notice a changed model or runtime, so the
        // caller's directory carries the model's hash and this appends the runtime's version.
        if (!cacheDir.empty())
            coreml["ModelCacheDirectory"] = cacheDir + "/ort-" + runtime.base->GetVersionString();
        opts.AppendExecutionProvider("CoreML", coreml);
    } else if (provider == "dml") {
        // DirectML supports neither memory patterns nor parallel execution.
        opts.DisableMemPattern();
        opts.SetExecutionMode(ORT_SEQUENTIAL);
        opts.AppendExecutionProvider("DML", {});
    } else if (provider == "webgpu") {
        opts.AppendExecutionProvider("WebGPU", {});
    } else {
        throw std::invalid_argument("Unknown execution provider: " + provider);
    }
    return opts;
}

double timed_ms(const std::function<void(Ort::Session&)>& run, Ort::Session& session) {
    const auto started = std::chrono::steady_clock::now();
    run(session);
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
}

}  // namespace

const char* provider_title(const std::string& provider) {
    if (provider == "coreml") return "CoreML";
    if (provider == "dml") return "DML";
    if (provider == "webgpu") return "WebGPU";
    return "CPU";
}

std::unique_ptr<ModelSession> open_session(const std::string& modelPath, const std::string& provider, int threads,
                                           const std::string& cacheDir,
                                           const std::map<std::string, int64_t>& freeDimensions) {
    // The runtime first: building the options already calls into the library.
    std::shared_ptr<OrtRuntime> runtime = loaded_runtime();
    if (!runtime) throw std::runtime_error("ONNX Runtime is not loaded: call initOnnxRuntime first");
    Ort::SessionOptions options = session_options(*runtime, provider, threads, cacheDir, freeDimensions);
    auto opened = std::make_unique<ModelSession>();
#ifdef _WIN32
    opened->session = std::make_unique<Ort::Session>(*runtime->env, utf8_to_wstring(modelPath).c_str(), options);
#else
    opened->session = std::make_unique<Ort::Session>(*runtime->env, modelPath.c_str(), options);
#endif
    opened->runtime = std::move(runtime);
    return opened;
}

OpenedSession open_preferring_gpu(const std::string& modelPath, bool wantGpu, int threads, const std::string& cacheDir,
                                  const std::map<std::string, int64_t>& coremlFreeDimensions,
                                  const std::function<void(Ort::Session&)>& warmUp) {
    std::string reason;
    if (wantGpu) {
        // Finding the GPU provider is part of the attempt: a probe that fails (an unreadable Vulkan
        // manifest path, ORT's device list) leaves the model on the CPU, with the reason.
        try {
            std::shared_ptr<OrtRuntime> runtime = loaded_runtime();
            if (!runtime) throw std::runtime_error("ONNX Runtime is not loaded: call initOnnxRuntime first");
            const std::string gpu = gpu_provider(*runtime);
            if (gpu != "cpu") {
                std::unique_ptr<ModelSession> session = open_session(
                    modelPath, gpu, threads, cacheDir,
                    gpu == "coreml" ? coremlFreeDimensions : std::map<std::string, int64_t>{});
                if (warmUp) warmUp(*session->session);
                // WebGPU can land on a software adapter: a machine with a GPU but without its Vulkan
                // driver gets Mesa's llvmpipe, which gives the right answers 16-20 times slower than the
                // CPU provider (Alibaba Cloud, 12-01). Keep the GPU session only if its second run
                // (shaders compiled) beats the CPU's.
                if (gpu == "webgpu" && warmUp) {
                    const double gpuMs = timed_ms(warmUp, *session->session);
                    std::unique_ptr<ModelSession> cpu = open_session(modelPath, "cpu", threads, "", {});
                    const double cpuMs = timed_ms(warmUp, *cpu->session);
                    if (gpuMs >= cpuMs) {
                        reason = "WebGPU took " + std::to_string(static_cast<int>(gpuMs)) + " ms against the CPU's " +
                                 std::to_string(static_cast<int>(cpuMs)) + " ms (a software adapter?)";
                        std::fprintf(stderr, "GPU provider slower than the CPU for %s; using CPU: %s\n",
                                     modelPath.c_str(), reason.c_str());
                        return {std::move(cpu), "cpu", reason};
                    }
                }
                return {std::move(session), gpu, ""};
            }
        } catch (const std::exception& error) {
            std::fprintf(stderr, "GPU provider unusable for %s; using CPU: %s\n", modelPath.c_str(), error.what());
            reason = error.what();
        }
    }
    std::unique_ptr<ModelSession> cpu = open_session(modelPath, "cpu", threads, "", {});
    if (warmUp) warmUp(*cpu->session);
    return {std::move(cpu), "cpu", reason};
}

void describe_ort_devices(Napi::Object& out) {
    Napi::Env env = out.Env();
    Napi::Array devices = Napi::Array::New(env);
    // Held for the whole listing: the devices are valid only while the environment lives.
    std::shared_ptr<OrtRuntime> runtime = loaded_runtime();
    if (runtime) {
        uint32_t i = 0;
        for (const Ort::ConstHardwareDevice& device : runtime->env->GetHardwareDevices()) {
            const OrtHardwareDeviceType type = device.Type();
            if (type == OrtHardwareDeviceType_CPU) continue;
            Napi::Object item = Napi::Object::New(env);
            const char* description = device.Metadata().GetValue("Description");
            item.Set("name", description ? description : device.Vendor());
            item.Set("vendor", device.Vendor());
            item.Set("vendorId", device.VendorId());
            item.Set("deviceId", device.DeviceId());
            item.Set("type", type == OrtHardwareDeviceType_NPU ? "npu" : "gpu");
            devices.Set(i++, item);
        }
    }
    out.Set("gpus", devices);
}

// initOnnxRuntime(libraryPath): open the library (the one shipped beside the addon) and create the
// process's environment. Once per process; later calls from other threads only register them.
Napi::Value InitOnnxRuntime(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string path = string_arg(info, 0);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_runtime) {
        g_runtime = g_loaded.lock();
        if (!g_runtime) {
            g_runtime = load_runtime(path);
            g_loaded = g_runtime;
        }
    }
    g_users.insert(env);
    return env.Undefined();
}

// createSession(modelPath, { provider, threads, freeDimensions? }) → { id, inputNames, outputNames }
Napi::Value CreateSession(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string modelPath = string_arg(info, 0);
    if (info.Length() < 2 || !info[1].IsObject()) throw std::invalid_argument("createSession: expected options");
    Napi::Object options = info[1].As<Napi::Object>();
    std::string provider = options.Get("provider").As<Napi::String>().Utf8Value();
    int threads = options.Has("threads") ? options.Get("threads").As<Napi::Number>().Int32Value() : 1;
    if (threads < 1 || threads > 64) throw std::invalid_argument("createSession: threads must be 1 to 64");
    std::map<std::string, int64_t> freeDimensions;
    if (options.Has("freeDimensions") && options.Get("freeDimensions").IsObject()) {
        Napi::Object dims = options.Get("freeDimensions").As<Napi::Object>();
        Napi::Array names = dims.GetPropertyNames();
        for (uint32_t i = 0; i < names.Length(); ++i) {
            std::string name = names.Get(i).As<Napi::String>().Utf8Value();
            freeDimensions[name] = dims.Get(name).As<Napi::Number>().Int64Value();
        }
    }
    std::shared_ptr<ModelSession> session = open_session(modelPath, provider, threads, "", freeDimensions);
    Ort::AllocatorWithDefaultOptions allocator;
    Napi::Array inputs = Napi::Array::New(env), outputs = Napi::Array::New(env);
    for (size_t i = 0; i < session->session->GetInputCount(); ++i)
        inputs.Set(static_cast<uint32_t>(i), session->session->GetInputNameAllocated(i, allocator).get());
    for (size_t i = 0; i < session->session->GetOutputCount(); ++i)
        outputs.Set(static_cast<uint32_t>(i), session->session->GetOutputNameAllocated(i, allocator).get());
    uint32_t id;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        id = g_next_session++;
        g_sessions[id] = {session, env};
    }
    Napi::Object result = Napi::Object::New(env);
    result.Set("id", id);
    result.Set("inputNames", inputs);
    result.Set("outputNames", outputs);
    return result;
}

namespace {

struct Tensor {
    std::string name;
    ONNXTensorElementDataType type;
    std::vector<int64_t> dims;
    std::vector<uint8_t> bytes;
};

size_t element_size(ONNXTensorElementDataType type) {
    switch (type) {
        case ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT:
        case ONNX_TENSOR_ELEMENT_DATA_TYPE_INT32: return 4;
        case ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64: return 8;
        default: throw std::runtime_error("Only float32, int32 and int64 tensors are supported");
    }
}

// Holds the session, and through it the runtime, until the worker is destroyed: a releaseSession or
// a thread's teardown during the run leaves the library loaded until then.
class RunWorker : public Napi::AsyncWorker {
public:
    RunWorker(Napi::Env env, std::shared_ptr<ModelSession> session, std::vector<Tensor> inputs,
              std::vector<std::string> outputNames)
        : Napi::AsyncWorker(env), deferred_(Napi::Promise::Deferred::New(env)), session_(std::move(session)),
          inputs_(std::move(inputs)), outputNames_(std::move(outputNames)) {}

    void Execute() override try {
        Ort::MemoryInfo memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
        std::vector<Ort::Value> values;
        std::vector<const char*> inputNames, outputNames;
        for (Tensor& t : inputs_) {
            values.push_back(Ort::Value::CreateTensor(memory, t.bytes.data(), t.bytes.size(), t.dims.data(),
                                                      t.dims.size(), t.type));
            inputNames.push_back(t.name.c_str());
        }
        for (const std::string& name : outputNames_) outputNames.push_back(name.c_str());
        auto outputs = session_->session->Run(Ort::RunOptions{nullptr}, inputNames.data(), values.data(),
                                              values.size(), outputNames.data(), outputNames.size());
        for (size_t i = 0; i < outputs.size(); ++i) {
            auto shape = outputs[i].GetTensorTypeAndShapeInfo();
            Tensor t{outputNames_[i], shape.GetElementType(), shape.GetShape(), {}};
            const size_t bytes = shape.GetElementCount() * element_size(t.type);
            const auto* data = static_cast<const uint8_t*>(outputs[i].GetTensorRawData());
            t.bytes.assign(data, data + bytes);
            results_.push_back(std::move(t));
        }
    } catch (const std::exception& error) {
        SetError(std::string("Inference failed: ") + error.what());
    }

    void OnOK() override {
        Napi::Env env = Env();
        Napi::Object out = Napi::Object::New(env);
        for (const Tensor& t : results_) {
            Napi::ArrayBuffer buffer = Napi::ArrayBuffer::New(env, t.bytes.size());
            std::copy(t.bytes.begin(), t.bytes.end(), static_cast<uint8_t*>(buffer.Data()));
            const size_t count = t.bytes.size() / element_size(t.type);
            Napi::Object tensor = Napi::Object::New(env);
            if (t.type == ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT) {
                tensor.Set("type", "float32");
                tensor.Set("data", Napi::Float32Array::New(env, count, buffer, 0));
            } else if (t.type == ONNX_TENSOR_ELEMENT_DATA_TYPE_INT32) {
                tensor.Set("type", "int32");
                tensor.Set("data", Napi::Int32Array::New(env, count, buffer, 0));
            } else {
                tensor.Set("type", "int64");
                tensor.Set("data", Napi::TypedArrayOf<int64_t>::New(env, count, buffer, 0, napi_bigint64_array));
            }
            Napi::Array dims = Napi::Array::New(env, t.dims.size());
            for (size_t d = 0; d < t.dims.size(); ++d) dims.Set(static_cast<uint32_t>(d), static_cast<double>(t.dims[d]));
            tensor.Set("dims", dims);
            out.Set(t.name, tensor);
        }
        deferred_.Resolve(out);
    }

    void OnError(const Napi::Error& error) override { deferred_.Reject(error.Value()); }
    Napi::Promise GetPromise() { return deferred_.Promise(); }

private:
    Napi::Promise::Deferred deferred_;
    std::shared_ptr<ModelSession> session_;
    std::vector<Tensor> inputs_;
    std::vector<std::string> outputNames_;
    std::vector<Tensor> results_;
};

}  // namespace

// runSession(id, { name: { type, data, dims } }, outputNames) → Promise<{ name: { type, data, dims } }>
Napi::Value RunSession(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto session = find_session(static_cast<uint32_t>(integer_arg(info, 0, 1)));
    if (info.Length() < 3 || !info[1].IsObject() || !info[2].IsArray())
        throw std::invalid_argument("runSession: expected inputs and output names");
    std::vector<Tensor> inputs;
    Napi::Object given = info[1].As<Napi::Object>();
    Napi::Array names = given.GetPropertyNames();
    for (uint32_t i = 0; i < names.Length(); ++i) {
        std::string name = names.Get(i).As<Napi::String>().Utf8Value();
        Napi::Object t = given.Get(name).As<Napi::Object>();
        std::string type = t.Get("type").As<Napi::String>().Utf8Value();
        Tensor tensor{name, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, {}, {}};
        if (type == "int64") tensor.type = ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64;
        else if (type == "int32") tensor.type = ONNX_TENSOR_ELEMENT_DATA_TYPE_INT32;
        else if (type != "float32") throw std::invalid_argument("runSession: unsupported tensor type " + type);
        Napi::Array dims = t.Get("dims").As<Napi::Array>();
        size_t count = 1;
        for (uint32_t d = 0; d < dims.Length(); ++d) {
            int64_t v = dims.Get(d).As<Napi::Number>().Int64Value();
            if (v < 0) throw std::invalid_argument("runSession: negative dimension");
            tensor.dims.push_back(v);
            count *= static_cast<size_t>(v);
        }
        Napi::TypedArray data = t.Get("data").As<Napi::TypedArray>();
        if (data.ByteLength() != count * element_size(tensor.type))
            throw std::invalid_argument("runSession: " + name + " has " + std::to_string(data.ByteLength()) +
                                        " bytes, its dimensions need " + std::to_string(count * element_size(tensor.type)));
        const auto* bytes = static_cast<const uint8_t*>(data.ArrayBuffer().Data()) + data.ByteOffset();
        tensor.bytes.assign(bytes, bytes + data.ByteLength());
        inputs.push_back(std::move(tensor));
    }
    std::vector<std::string> outputNames;
    Napi::Array wanted = info[2].As<Napi::Array>();
    for (uint32_t i = 0; i < wanted.Length(); ++i) outputNames.push_back(wanted.Get(i).As<Napi::String>().Utf8Value());
    auto* worker = new RunWorker(env, std::move(session), std::move(inputs), std::move(outputNames));
    auto promise = worker->GetPromise();
    worker->Queue();
    return promise;
}

// releaseSession(id): a running inference keeps the session until it finishes.
Napi::Value ReleaseSession(const Napi::CallbackInfo& info) {
    uint32_t id = static_cast<uint32_t>(integer_arg(info, 0, 1));
    std::shared_ptr<ModelSession> released;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto found = g_sessions.find(id);
        if (found == g_sessions.end()) return info.Env().Undefined();
        released = std::move(found->second.session);
        g_sessions.erase(found);
    }
    // Destroyed here, outside the lock: the last session may close the runtime.
    return info.Env().Undefined();
}

void release_sessions(napi_env env) {
    std::vector<std::shared_ptr<ModelSession>> released;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        for (auto it = g_sessions.begin(); it != g_sessions.end();) {
            if (it->second.owner == env) {
                released.push_back(std::move(it->second.session));
                it = g_sessions.erase(it);
            } else {
                ++it;
            }
        }
        g_users.erase(env);
    }
}

void release_ort() {
    std::shared_ptr<OrtRuntime> released;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        if (!g_users.empty()) return;
        released = std::move(g_runtime);
    }
}
