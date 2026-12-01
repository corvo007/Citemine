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

namespace {

const OrtApiBase* g_base = nullptr;
Ort::Env* g_env = nullptr;
#ifdef _WIN32
HMODULE g_library = nullptr;
#else
void* g_library = nullptr;
#endif
// JavaScript environments that called initOnnxRuntime; the runtime stays loaded while any remains.
std::set<napi_env> g_users;
std::mutex g_mutex;

struct OwnedSession {
    std::shared_ptr<Ort::Session> session;
    napi_env owner;
};
std::unordered_map<uint32_t, OwnedSession> g_sessions;
uint32_t g_next_session = 1;

std::shared_ptr<Ort::Session> find_session(uint32_t id) {
    std::lock_guard<std::mutex> lock(g_mutex);
    auto found = g_sessions.find(id);
    if (found == g_sessions.end()) throw std::invalid_argument("No session " + std::to_string(id));
    return found->second.session;
}

void close_library() {
#ifdef _WIN32
    if (g_library) FreeLibrary(g_library);
#else
    if (g_library) dlclose(g_library);
#endif
    g_library = nullptr;
}

}  // namespace

Ort::Env* shared_ort_env() {
    std::lock_guard<std::mutex> lock(g_mutex);
    return g_env;
}

std::string ort_version() {
    std::lock_guard<std::mutex> lock(g_mutex);
    return g_base ? g_base->GetVersionString() : "";
}

namespace {

#if !defined(__APPLE__) && !defined(_WIN32)
// The Vulkan loader's manifests (VK_ICD_FILENAMES / VK_DRIVER_FILES when set, else the standard
// directories), whose file names say the driver: nvidia_icd.json, radeon_icd.x86_64.json,
// intel_icd.x86_64.json, nouveau_icd.x86_64.json, lvp_icd.x86_64.json (Mesa's software llvmpipe)...
std::vector<std::string> vulkan_driver_manifests() {
    std::vector<std::string> names;
    for (const char* var : {"VK_DRIVER_FILES", "VK_ICD_FILENAMES"}) {
        const char* value = std::getenv(var);
        if (!value || !*value) continue;
        std::string list = value;
        for (size_t start = 0; start <= list.size();) {
            const size_t end = std::min(list.find(':', start), list.size());
            const std::string path = list.substr(start, end - start);
            if (!path.empty() && std::filesystem::exists(path)) names.push_back(std::filesystem::path(path).filename().string());
            start = end + 1;
        }
        return names;  // set: the loader reads only these
    }
    std::vector<std::string> dirs = {"/etc/vulkan/icd.d", "/usr/share/vulkan/icd.d", "/usr/local/share/vulkan/icd.d"};
    if (const char* data = std::getenv("XDG_DATA_HOME")) dirs.push_back(std::string(data) + "/vulkan/icd.d");
    if (const char* home = std::getenv("HOME")) dirs.push_back(std::string(home) + "/.local/share/vulkan/icd.d");
    std::error_code ec;
    for (const std::string& dir : dirs)
        for (std::filesystem::directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec))
            names.push_back(it->path().filename().string());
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
#endif

// A GPU of a vendor whose Vulkan drivers WebGPU can use, with that vendor's Vulkan driver installed.
// ORT lists PCI devices, so a CPU-only machine shows only its virtual display (Cirrus 0x1013 on
// Alibaba Cloud). A GPU without its own Vulkan driver would get Mesa's llvmpipe instead, which is
// 12-16 times slower than the CPU and takes about 20 s of warm-up to find out (Ubuntu 24.04, 12-02).
bool has_vendor_gpu() {
#if defined(__APPLE__) || defined(_WIN32)
    return false;
#else
    Ort::Env* env = shared_ort_env();
    if (!env) return false;
    const std::vector<std::string> manifests = vulkan_driver_manifests();
    for (const Ort::ConstHardwareDevice& device : env->GetHardwareDevices()) {
        const uint32_t vendor = device.VendorId();
        if (device.Type() == OrtHardwareDeviceType_GPU && has_driver_for(vendor, manifests)) return true;
    }
    return false;
#endif
}

double timed_ms(const std::function<void(Ort::Session&)>& run, Ort::Session& session) {
    const auto started = std::chrono::steady_clock::now();
    run(session);
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
}

}  // namespace

const char* gpu_provider() {
#if defined(__APPLE__)
    return "coreml";
#elif defined(_WIN32)
    return "dml";
#else
    // WebGPU over Vulkan, only where a vendor GPU and its Vulkan driver are present (open_preferring_gpu
    // also times it, for a driver that is installed but falls back to software or is broken).
    return has_vendor_gpu() ? "webgpu" : "cpu";
#endif
}

const char* provider_title(const std::string& provider) {
    if (provider == "coreml") return "CoreML";
    if (provider == "dml") return "DML";
    if (provider == "webgpu") return "WebGPU";
    return "CPU";
}

Ort::SessionOptions session_options(const std::string& provider, int threads, const std::string& cacheDir,
                                    const std::map<std::string, int64_t>& freeDimensions) {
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
        if (!cacheDir.empty()) coreml["ModelCacheDirectory"] = cacheDir + "/ort-" + ort_version();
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

Ort::Session* open_session(const std::string& modelPath, const Ort::SessionOptions& options) {
    Ort::Env* env = shared_ort_env();
    if (!env) throw std::runtime_error("ONNX Runtime is not loaded: call initOnnxRuntime first");
#ifdef _WIN32
    return new Ort::Session(*env, utf8_to_wstring(modelPath).c_str(), options);
#else
    return new Ort::Session(*env, modelPath.c_str(), options);
#endif
}

OpenedSession open_preferring_gpu(const std::string& modelPath, bool wantGpu, int threads, const std::string& cacheDir,
                                  const std::map<std::string, int64_t>& coremlFreeDimensions,
                                  const std::function<void(Ort::Session&)>& warmUp) {
    const std::string gpu = gpu_provider();
    std::string reason;
    if (wantGpu && gpu != "cpu") {
        std::unique_ptr<Ort::Session> session;
        try {
            session.reset(open_session(
                modelPath, session_options(gpu, threads, cacheDir, gpu == "coreml" ? coremlFreeDimensions
                                                                                   : std::map<std::string, int64_t>{})));
            if (warmUp) warmUp(*session);
            // WebGPU can land on a software adapter: a machine with a GPU but without its Vulkan driver
            // gets Mesa's llvmpipe, which gives the right answers 16-20 times slower than the CPU
            // provider (Alibaba Cloud, 12-01). Keep the GPU session only if its second run (shaders
            // compiled) beats the CPU's.
            if (gpu == "webgpu" && warmUp) {
                const double gpuMs = timed_ms(warmUp, *session);
                std::unique_ptr<Ort::Session> cpu(open_session(modelPath, session_options("cpu", threads, "", {})));
                const double cpuMs = timed_ms(warmUp, *cpu);
                if (gpuMs >= cpuMs) {
                    reason = "WebGPU took " + std::to_string(static_cast<int>(gpuMs)) + " ms against the CPU's " +
                             std::to_string(static_cast<int>(cpuMs)) + " ms (a software adapter?)";
                    std::fprintf(stderr, "GPU provider slower than the CPU for %s; using CPU: %s\n", modelPath.c_str(),
                                 reason.c_str());
                    return {cpu.release(), "cpu", reason};
                }
            }
            return {session.release(), gpu, ""};
        } catch (const std::exception& error) {
            std::fprintf(stderr, "GPU provider unusable for %s; using CPU: %s\n", modelPath.c_str(), error.what());
            reason = error.what();
        }
    }
    std::unique_ptr<Ort::Session> cpu(open_session(modelPath, session_options("cpu", threads, "", {})));
    if (warmUp) warmUp(*cpu);
    return {cpu.release(), "cpu", reason};
}

void describe_ort_devices(Napi::Object& out) {
    Napi::Env env = out.Env();
    Napi::Array devices = Napi::Array::New(env);
    Ort::Env* ort = shared_ort_env();
    if (ort) {
        uint32_t i = 0;
        for (const Ort::ConstHardwareDevice& device : ort->GetHardwareDevices()) {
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
    if (!g_base) {
        using GetApiBase = const OrtApiBase*(ORT_API_CALL*)();
        GetApiBase getApiBase = nullptr;
#ifdef _WIN32
        // DirectML.dll and dxcompiler.dll sit beside onnxruntime.dll and are loaded from there.
        std::string dir = path.substr(0, path.find_last_of("/\\"));
        SetDllDirectoryW(utf8_to_wstring(dir).c_str());
        g_library = LoadLibraryW(utf8_to_wstring(path).c_str());
        SetDllDirectoryW(nullptr);
        if (g_library) getApiBase = reinterpret_cast<GetApiBase>(GetProcAddress(g_library, "OrtGetApiBase"));
#else
        g_library = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
        if (g_library) getApiBase = reinterpret_cast<GetApiBase>(dlsym(g_library, "OrtGetApiBase"));
#endif
        if (!getApiBase) {
            close_library();
            throw std::runtime_error("Failed to load ORT library: " + path);
        }
        const OrtApiBase* base = getApiBase();
        // A runtime older than the headers the addon was built with returns no table.
        const OrtApi* api = base->GetApi(ORT_API_VERSION);
        if (!api) {
            std::string message = std::string("ONNX Runtime ") + base->GetVersionString() + " at " + path +
                                  " does not provide API version " + std::to_string(ORT_API_VERSION);
            close_library();
            throw std::runtime_error(message);
        }
        Ort::InitApi(api);
        g_base = base;
        g_env = new Ort::Env(ORT_LOGGING_LEVEL_WARNING, "citemine");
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
    auto session = std::shared_ptr<Ort::Session>(open_session(modelPath, session_options(provider, threads, "", freeDimensions)));
    Ort::AllocatorWithDefaultOptions allocator;
    Napi::Array inputs = Napi::Array::New(env), outputs = Napi::Array::New(env);
    for (size_t i = 0; i < session->GetInputCount(); ++i)
        inputs.Set(static_cast<uint32_t>(i), session->GetInputNameAllocated(i, allocator).get());
    for (size_t i = 0; i < session->GetOutputCount(); ++i)
        outputs.Set(static_cast<uint32_t>(i), session->GetOutputNameAllocated(i, allocator).get());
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

class RunWorker : public Napi::AsyncWorker {
public:
    RunWorker(Napi::Env env, std::shared_ptr<Ort::Session> session, std::vector<Tensor> inputs,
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
        auto outputs = session_->Run(Ort::RunOptions{nullptr}, inputNames.data(), values.data(), values.size(),
                                     outputNames.data(), outputNames.size());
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
    std::shared_ptr<Ort::Session> session_;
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
    std::lock_guard<std::mutex> lock(g_mutex);
    g_sessions.erase(id);
    return info.Env().Undefined();
}

void release_sessions(napi_env env) {
    std::lock_guard<std::mutex> lock(g_mutex);
    for (auto it = g_sessions.begin(); it != g_sessions.end();)
        it = it->second.owner == env ? g_sessions.erase(it) : std::next(it);
    g_users.erase(env);
}

void release_ort() {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_users.empty() || !g_sessions.empty()) return;
    delete g_env;
    g_env = nullptr;
    g_base = nullptr;
    close_library();
}
