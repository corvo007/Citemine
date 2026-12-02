// PP-DocLayoutV3 page layout detection on ONNX Runtime (DirectML on Windows, CoreML on macOS).
#include "ort_runtime.h"
#include <array>
#include <cmath>
#include <filesystem>
#include <mutex>
#include <string>
#include <vector>
#include "api.h"
#include "model_input.h"
#include "native_validation.h"

static const char* PPV3_LABELS[] = {
    "abstract", "algorithm", "aside_text", "chart", "content",
    "display_formula", "doc_title", "figure_title", "footer", "footer_image",
    "footnote", "formula_number", "header", "header_image", "image",
    "inline_formula", "number", "paragraph_title", "reference", "reference_content",
    "seal", "table", "text", "vertical_text", "vision_footnote",
};
static const int PPV3_NUM_LABELS = 25;

// Raw pointer — no static destructor; released by release_layout().
static ModelSession* g_layout_session = nullptr;
// g_layout_mutex guards the session pointer and generation (held briefly, also on the JS thread);
// g_layout_run_mutex is held for a whole inference, so release and re-init wait for it instead of
// a submitting call waiting for a running inference. Lock order: run, then state.
static std::mutex g_layout_mutex;
static std::mutex g_layout_run_mutex;
static uint64_t g_layout_generation = 0;

namespace {

struct Detection {
    std::string label;
    int labelId;
    float score;
    float x1, y1, x2, y2;
    float readOrder;
};

// One inference: the page's pixels resized to the model's 800×800 input, the detections at or
// above `threshold` in rendered-page coordinates. The caller holds g_layout_run_mutex.
std::vector<Detection> run_layout(Ort::Session& session, const std::vector<uint8_t>& pixels, int width, int height,
                              float threshold) {
    std::vector<Detection> detections;
    const int MODEL_SIZE = 800;

    const float scale[] = {1.0f / 255.0f, 1.0f / 255.0f, 1.0f / 255.0f};
    const float bias[] = {0.0f, 0.0f, 0.0f};
    std::vector<float> image = rgb_to_chw(pixels.data(), width, height, MODEL_SIZE, scale, bias);

    Ort::MemoryInfo memInfo = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

    std::array<int64_t, 4> imageDims = {1, 3, MODEL_SIZE, MODEL_SIZE};
    Ort::Value imageTensor = Ort::Value::CreateTensor<float>(
        memInfo, image.data(), image.size(), imageDims.data(), imageDims.size());

    float imShapeData[] = {static_cast<float>(MODEL_SIZE), static_cast<float>(MODEL_SIZE)};
    std::array<int64_t, 2> imShapeDims = {1, 2};
    Ort::Value imShapeTensor = Ort::Value::CreateTensor<float>(
        memInfo, imShapeData, 2, imShapeDims.data(), imShapeDims.size());

    float scaleData[] = {
        static_cast<float>(MODEL_SIZE) / height,
        static_cast<float>(MODEL_SIZE) / width
    };
    std::array<int64_t, 2> scaleDims = {1, 2};
    Ort::Value scaleTensor = Ort::Value::CreateTensor<float>(
        memInfo, scaleData, 2, scaleDims.data(), scaleDims.size());

    // Run inference — PPV3 outputs: fetch_name_0 [N,7], fetch_name_1 [1]. The shipped file has its mask
    // output (fetch_name_2 [N,200,200]) and the 47 nodes only it needs removed: ORT computes every
    // output whether requested or not, and that branch was 15-25% of a CoreML page.
    const char* inputNames[] = {"im_shape", "image", "scale_factor"};
    const char* outputNames[] = {"fetch_name_0", "fetch_name_1"};
    std::vector<Ort::Value> inputTensors;
    inputTensors.push_back(std::move(imShapeTensor));
    inputTensors.push_back(std::move(imageTensor));
    inputTensors.push_back(std::move(scaleTensor));

    auto outputs = session.Run(Ort::RunOptions{nullptr},
        inputNames, inputTensors.data(), inputTensors.size(), outputNames, 2);

    // fetch_name_0: [300, 7] = [class_id, score, x1, y1, x2, y2, read_order]
    // fetch_name_1: [1] int32 = number of valid detections
    if (outputs.size() != 2 || !outputs[0].IsTensor() || !outputs[1].IsTensor())
        throw std::runtime_error("Layout model returned invalid output tensors");
    auto detectionInfo = outputs[0].GetTensorTypeAndShapeInfo();
    auto countInfo = outputs[1].GetTensorTypeAndShapeInfo();
    auto shape = detectionInfo.GetShape();
    if (detectionInfo.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT ||
        countInfo.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_INT32 ||
        shape.size() != 2 || shape[0] < 0 || shape[1] != 7 ||
        countInfo.GetElementCount() != 1)
        throw std::runtime_error("Layout model output dtype or shape does not match [N,7] and int32[1]");
    const float* data = outputs[0].GetTensorData<float>();
    int64_t numDets = outputs[1].GetTensorData<int32_t>()[0];
    if (numDets < 0 || numDets > shape[0])
        throw std::runtime_error("Layout model detection count is outside output bounds");
    int64_t cols = shape[1];

    for (int64_t i = 0; i < numDets; i++) {
        int64_t off = i * cols;
        for (int64_t c = 0; c < cols; ++c)
            if (!std::isfinite(data[off + c]))
                throw std::runtime_error("Layout model returned non-finite detections");
        if (data[off] < 0 || data[off] >= PPV3_NUM_LABELS || std::floor(data[off]) != data[off])
            throw std::runtime_error("Layout model returned an invalid class index");
        int classId = static_cast<int>(data[off]);
        float score = data[off + 1];
        if (score < 0 || score > 1)
            throw std::runtime_error("Layout model returned an invalid score");
        if (score < threshold || classId < 0 || classId >= PPV3_NUM_LABELS) continue;

        Detection det;
        det.label = PPV3_LABELS[classId];
        det.labelId = classId;
        det.score = score;
        det.x1 = data[off + 2];
        det.y1 = data[off + 3];
        det.x2 = data[off + 4];
        det.y2 = data[off + 5];
        det.readOrder = data[off + 6];
        if (det.x2 <= det.x1 || det.y2 <= det.y1)
            throw std::runtime_error("Layout model returned a non-positive detection box");
        detections.push_back(det);
    }
    return detections;
}

// ORT keeps each partition's converted package (Data/, Manifest.json) beside the compiled model it
// built from it (compiled_model.mlmodelc). A cached partition is loaded from the compiled model
// alone (ORT 1.31 model.mm: compiled_model.mlmodelc present → no compileModelAtURL; model_builder.cc:
// the package is rebuilt only when its folder is missing), so once a partition is compiled its
// package is never read again. Dropping it halves the cache (770 MB → 385 MB for this model).
void prune_model_cache(const std::string& cacheDir) {
    namespace fs = std::filesystem;
    std::error_code ec;
    // Collect first: removing entries while their directory is being read ends the walk early.
    std::vector<fs::path> packages;
    for (fs::recursive_directory_iterator it(fs::u8path(cacheDir), ec), end; !ec && it != end; it.increment(ec)) {
        if (!it->is_directory(ec) || it->path().filename() != "compiled_model.mlmodelc") continue;
        packages.push_back(it->path().parent_path());
        it.disable_recursion_pending();
    }
    for (const fs::path& package : packages)
        for (const char* name : {"Data", "tmp"}) fs::remove_all(package / name, ec);
}

/** The execution provider the current session runs on ("" before initLayout), and why the GPU one was refused. */
std::string g_layout_backend;
std::string g_layout_fallback_reason;

}  // namespace

void describe_layout_backend(Napi::Object& out) {
    std::lock_guard<std::mutex> lock(g_layout_mutex);
    Napi::Env env = out.Env();
    out.Set("layoutBackend", g_layout_backend.empty() ? env.Null() : Napi::String::New(env, g_layout_backend));
    out.Set("layoutFallbackReason",
            g_layout_fallback_reason.empty() ? env.Null() : Napi::String::New(env, g_layout_fallback_reason));
}

// initLayout(modelPath, useGpu, cacheDir?): after initOnnxRuntime.
Napi::Value InitLayout(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string modelPath = string_arg(info, 0);
    bool useGpu = bool_arg(info, 1, true);
    // Where CoreML keeps the compiled model between processes; "" compiles on every load.
    std::string cacheDir = info.Length() > 2 && info[2].IsString() ? string_arg(info, 2) : "";
    std::lock_guard<std::mutex> run(g_layout_run_mutex);
    std::lock_guard<std::mutex> lock(g_layout_mutex);

    try {
        // The model's batch dimensions are symbolic. Fixing them for CoreML lets ORT fold the shape
        // arithmetic at load, so every shape is static and the converter takes the decoder; the file
        // keeps them symbolic because static shapes move index arithmetic into fp16 on the
        // NeuralNetwork path, where 299.96 rounds to 300 and GatherND fails.
        const std::map<std::string, int64_t> batchOfOne = {
            {"DynamicDimension.0", 1}, {"DynamicDimension.1", 1}, {"DynamicDimension.2", 1}};
        // The first prediction specializes the compiled model for this device (about 0.8 s on
        // CoreML); a blank page pays it here, during warm-up, instead of the first real page.
        const std::vector<uint8_t> blank(800 * 800 * 3, 255);
        OpenedSession opened = open_preferring_gpu(modelPath, useGpu, 4, cacheDir, batchOfOne,
                                                   [&](Ort::Session& s) { run_layout(s, blank, 800, 800, 1.0f); });
        delete g_layout_session;
        g_layout_session = opened.session.release();
        g_layout_backend = provider_title(opened.provider);
        g_layout_fallback_reason = opened.fallbackReason;
        ++g_layout_generation;
        if (!cacheDir.empty()) prune_model_cache(cacheDir);
    } catch (const Ort::Exception& e) {
        Napi::Error::New(env, std::string("ORT init failed: ") + e.what()).ThrowAsJavaScriptException();
    }
    return env.Undefined();
}

namespace {

class LayoutDetectWorker : public Napi::AsyncWorker {
public:
    LayoutDetectWorker(Napi::Env env,
                       std::vector<uint8_t> pixels, int width, int height, float threshold, uint64_t generation)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          pixels_(std::move(pixels)), width_(width), height_(height), threshold_(threshold), generation_(generation) {}

    void Execute() override try {
        std::lock_guard<std::mutex> run(g_layout_run_mutex);
        ModelSession* session = nullptr;
        {
            std::lock_guard<std::mutex> state(g_layout_mutex);
            if (!g_layout_session || generation_ != g_layout_generation)
                throw std::runtime_error("Layout model not initialized, replaced or disposed");
            session = g_layout_session;
            crash_breadcrumb("docext.layout", "PP-DocLayoutV3 on " + g_layout_backend + ", ORT " +
                                                  ort_version() + ", page " + std::to_string(width_) + "x" +
                                                  std::to_string(height_));
        }
        detections_ = run_layout(*session->session, pixels_, width_, height_, threshold_);
    } catch (const std::exception& error) {
        SetError(std::string("Layout inference failed: ") + error.what());
    } catch (...) {
        SetError("Layout inference failed with an unknown exception");
    }

    void OnOK() override {
        Napi::Env env = Env();
        Napi::Array result = Napi::Array::New(env, detections_.size());
        for (size_t i = 0; i < detections_.size(); i++) {
            const auto& d = detections_[i];
            Napi::Object obj = Napi::Object::New(env);
            obj.Set("label", d.label);
            obj.Set("labelId", d.labelId);
            obj.Set("score", d.score);
            obj.Set("readOrder", d.readOrder);
            Napi::Array box = Napi::Array::New(env, 4);
            box.Set(0u, d.x1);
            box.Set(1u, d.y1);
            box.Set(2u, d.x2);
            box.Set(3u, d.y2);
            obj.Set("box", box);
            result.Set(static_cast<uint32_t>(i), obj);
        }
        deferred_.Resolve(result);
    }

    void OnError(const Napi::Error& error) override {
        deferred_.Reject(error.Value());
    }

    Napi::Promise GetPromise() { return deferred_.Promise(); }

private:
    Napi::Promise::Deferred deferred_;
    std::vector<uint8_t> pixels_;
    int width_, height_;
    float threshold_;
    uint64_t generation_;
    std::vector<Detection> detections_;
};

}  // namespace

// detectLayout(rgbBuffer, width, height, threshold) — accepts raw RGB directly
Napi::Value DetectLayout(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto input = rgb_args(info);
    double threshold = number_arg(info, 3);
    if (threshold < 0 || threshold > 1) throw std::invalid_argument("Threshold must be between 0 and 1");
    std::vector<uint8_t> pixels(input.buffer.Data(), input.buffer.Data() + input.bytes);
    std::lock_guard<std::mutex> lock(g_layout_mutex);
    auto* worker = new LayoutDetectWorker(env, std::move(pixels), input.width, input.height,
                                         static_cast<float>(threshold), g_layout_generation);
    auto promise = worker->GetPromise();
    worker->Queue();
    return promise;
}

void release_layout() {
    std::lock_guard<std::mutex> run(g_layout_run_mutex);
    std::lock_guard<std::mutex> lock(g_layout_mutex);
    ++g_layout_generation;
    delete g_layout_session; g_layout_session = nullptr;
    g_layout_backend.clear();
    g_layout_fallback_reason.clear();
}
