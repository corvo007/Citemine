// Table Transformer (TATR) structure recognition on ONNX Runtime (CoreML on macOS, DirectML on Windows).
#include "ort_runtime.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <mutex>
#include <string>
#include <vector>
#include "api.h"
#include "image_ops.h"
#include "model_input.h"
#include "native_validation.h"

static const float IMAGENET_MEAN[] = {0.485f, 0.456f, 0.406f};
static const float IMAGENET_STD[]  = {0.229f, 0.224f, 0.225f};
static const int   TATR_SIZE = 800;
static const int   TATR_NUM_QUERIES = 125;
static const int   TATR_NUM_CLASSES = 7;

// Raw pointer — no static destructor; released by release_tatr().
static ModelSession* g_tatr_session = nullptr;
static std::string g_tatr_backend;
static std::string g_tatr_fallback_reason;
// g_tatr_mutex guards the session pointer and generation (held briefly, also on the JS thread);
// g_tatr_run_mutex is held for a whole inference. Lock order: run, then state.
static std::mutex g_tatr_mutex;
static std::mutex g_tatr_run_mutex;
static uint64_t g_tatr_generation = 0;

namespace {

// One inference on a crop of packed RGB: logits [125, 7] and boxes [125, 4], checked.
std::vector<Ort::Value> run_tatr(Ort::Session& session, const std::vector<uint8_t>& pixels, int width, int height) {
    float scale[3], bias[3];
    for (int c = 0; c < 3; ++c) {
        scale[c] = 1.0f / (IMAGENET_STD[c] * 255.0f);
        bias[c] = -IMAGENET_MEAN[c] / IMAGENET_STD[c];
    }
    std::vector<float> image = rgb_to_chw(pixels.data(), width, height, TATR_SIZE, scale, bias);
    Ort::MemoryInfo memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const std::array<int64_t, 4> dims = {1, 3, TATR_SIZE, TATR_SIZE};
    Ort::Value input = Ort::Value::CreateTensor<float>(memory, image.data(), image.size(), dims.data(), dims.size());
    const char* inputNames[] = {"in0"};
    const char* outputNames[] = {"out0", "out1"};
    auto outputs = session.Run(Ort::RunOptions{nullptr}, inputNames, &input, 1, outputNames, 2);
    if (outputs.size() != 2 ||
        outputs[0].GetTensorTypeAndShapeInfo().GetElementCount() != TATR_NUM_QUERIES * TATR_NUM_CLASSES ||
        outputs[1].GetTensorTypeAndShapeInfo().GetElementCount() != TATR_NUM_QUERIES * 4 ||
        outputs[0].GetTensorTypeAndShapeInfo().GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT ||
        outputs[1].GetTensorTypeAndShapeInfo().GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT)
        throw std::runtime_error("TATR output shape or dtype is invalid");
    // Checked here, so the warm-up refuses a provider that runs but returns NaN.
    for (int o = 0; o < 2; ++o) {
        const float* values = outputs[o].GetTensorData<float>();
        const size_t count = outputs[o].GetTensorTypeAndShapeInfo().GetElementCount();
        if (!std::all_of(values, values + count, [](float v) { return std::isfinite(v); }))
            throw std::runtime_error(o == 0 ? "TATR returned non-finite logits" : "TATR returned non-finite boxes");
    }
    return outputs;
}

}  // namespace

// initTatr(modelPath, useGpu, cacheDir?): after initOnnxRuntime.
Napi::Value InitTatr(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string modelPath = string_arg(info, 0);
    bool useGpu = bool_arg(info, 1, true);
    std::string cacheDir = info.Length() > 2 && info[2].IsString() ? string_arg(info, 2) : "";
    std::lock_guard<std::mutex> run(g_tatr_run_mutex);
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    try {
        // A blank crop, so a GPU provider that loads the model but cannot run it is refused here.
        const std::vector<uint8_t> blank(TATR_SIZE * TATR_SIZE * 3, 255);
        OpenedSession opened = open_preferring_gpu(modelPath, useGpu, 4, cacheDir, {},
                                                   [&](Ort::Session& s) { run_tatr(s, blank, TATR_SIZE, TATR_SIZE); });
        delete g_tatr_session;
        g_tatr_session = opened.session.release();
        g_tatr_backend = provider_title(opened.provider);
        g_tatr_fallback_reason = opened.fallbackReason;
        ++g_tatr_generation;
    } catch (const Ort::Exception& e) {
        Napi::Error::New(env, std::string("TATR init failed: ") + e.what()).ThrowAsJavaScriptException();
    }
    return env.Undefined();
}

namespace {

struct BBox {
    float x1, y1, x2, y2;
};

class TableStructureWorker : public Napi::AsyncWorker {
public:
    TableStructureWorker(Napi::Env env,
                         std::vector<uint8_t> pixels, int width, int height,
                         float cropW, float cropH, float offsetX, float offsetY, uint64_t generation)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          pixels_(std::move(pixels)), width_(width), height_(height),
          cropW_(cropW), cropH_(cropH), offsetX_(offsetX), offsetY_(offsetY), generation_(generation) {}

    void Execute() override try {
        std::lock_guard<std::mutex> run(g_tatr_run_mutex);
        ModelSession* session = nullptr;
        {
            std::lock_guard<std::mutex> state(g_tatr_mutex);
            if (!g_tatr_session || generation_ != g_tatr_generation)
                throw std::runtime_error("TATR model not initialized, replaced or disposed");
            session = g_tatr_session;
            crash_breadcrumb("docext.table", "TATR on " + g_tatr_backend + ", crop " + std::to_string(width_) + "x" +
                                                 std::to_string(height_));
        }

        auto outputs = run_tatr(*session->session, pixels_, width_, height_);

        // logits [125, 7], boxes [125, 4]
        const int nq = TATR_NUM_QUERIES;
        const int nc = TATR_NUM_CLASSES;
        const float* ld = outputs[0].GetTensorData<float>();
        const float* bd = outputs[1].GetTensorData<float>();

        for (int i = 0; i < nq; i++) {
            // Softmax — heap-free: find best class without allocating probs vector
            float maxL = std::numeric_limits<float>::lowest();
            for (int c = 0; c < nc; c++) {
                float v = ld[i * nc + c];
                if (v > maxL) maxL = v;
            }
            float sumExp = 0.0f;
            float bestExp = 0.0f;
            int bestClass = 0;
            for (int c = 0; c < nc; c++) {
                float ev = std::exp(ld[i * nc + c] - maxL);
                sumExp += ev;
                if (ev > bestExp) { bestExp = ev; bestClass = c; }
            }
            float bestProb = bestExp / sumExp;
            if (!std::isfinite(sumExp) || sumExp <= 0 || !std::isfinite(bestProb))
                throw std::runtime_error("TATR softmax returned invalid probabilities");

            // Skip "no object" (last class) and low confidence
            if (bestClass == nc - 1 || bestProb < 0.5f) continue;

            // Box: cx, cy, w, h normalized to crop → remap to page coords
            float cx = bd[i * 4 + 0] * cropW_ + offsetX_;
            float cy = bd[i * 4 + 1] * cropH_ + offsetY_;
            float bw = bd[i * 4 + 2] * cropW_;
            float bh = bd[i * 4 + 3] * cropH_;
            if (bw <= 0 || bh <= 0 || !std::isfinite(cx) || !std::isfinite(cy) ||
                !std::isfinite(bw) || !std::isfinite(bh))
                throw std::runtime_error("TATR returned an invalid detection box");

            BBox bb;
            bb.x1 = cx - bw / 2.0f;
            bb.y1 = cy - bh / 2.0f;
            bb.x2 = cx + bw / 2.0f;
            bb.y2 = cy + bh / 2.0f;
            if (!std::isfinite(bb.x1) || !std::isfinite(bb.y1) ||
                !std::isfinite(bb.x2) || !std::isfinite(bb.y2))
                throw std::runtime_error("TATR returned non-finite mapped coordinates");

            // TATR labels: 0=table, 1=column, 2=row, 3=column_header, 4=projected_row_header, 5=spanning_cell
            if (bestClass == 1) cols_.push_back(bb);
            else if (bestClass == 2) rows_.push_back(bb);
            else if (bestClass == 3) headers_.push_back(bb);
            else if (bestClass == 4) projectedRowHeaders_.push_back(bb);
            else if (bestClass == 5) spanningCells_.push_back(bb);
        }

        // Sort rows by Y, columns by X
        std::sort(rows_.begin(), rows_.end(), [](const BBox& a, const BBox& b) { return a.y1 < b.y1; });
        std::sort(cols_.begin(), cols_.end(), [](const BBox& a, const BBox& b) { return a.x1 < b.x1; });
    } catch (const std::exception& error) {
        SetError(std::string("TATR inference failed: ") + error.what());
    } catch (...) {
        SetError("TATR inference failed with an unknown exception");
    }

    void OnOK() override {
        Napi::Env env = Env();
        Napi::Object result = Napi::Object::New(env);

        auto makeBBoxArray = [&](const std::vector<BBox>& boxes) {
            Napi::Array arr = Napi::Array::New(env, boxes.size());
            for (size_t i = 0; i < boxes.size(); i++) {
                Napi::Object obj = Napi::Object::New(env);
                obj.Set("x1", boxes[i].x1);
                obj.Set("y1", boxes[i].y1);
                obj.Set("x2", boxes[i].x2);
                obj.Set("y2", boxes[i].y2);
                arr.Set(static_cast<uint32_t>(i), obj);
            }
            return arr;
        };

        result.Set("rows", makeBBoxArray(rows_));
        result.Set("cols", makeBBoxArray(cols_));
        result.Set("headers", makeBBoxArray(headers_));
        result.Set("projectedRowHeaders", makeBBoxArray(projectedRowHeaders_));
        result.Set("spanningCells", makeBBoxArray(spanningCells_));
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
    float cropW_, cropH_, offsetX_, offsetY_;
    uint64_t generation_;
    std::vector<BBox> rows_;
    std::vector<BBox> cols_;
    std::vector<BBox> headers_;
    std::vector<BBox> projectedRowHeaders_;
    std::vector<BBox> spanningCells_;
};

}  // namespace

// detectTableFromPage(rgbBuffer, pageW, pageH, x1, y1, x2, y2) — crops from raw RGB, runs TATR
Napi::Value DetectTableFromPage(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto input = rgb_args(info);
    auto crop = crop_args(info, input.width, input.height);
    std::vector<uint8_t> cropPixels;
    crop_rgb(input.buffer.Data(), input.width, input.height, crop.x, crop.y, crop.width, crop.height, cropPixels);
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    auto* worker = new TableStructureWorker(env, std::move(cropPixels), crop.width, crop.height,
                                            static_cast<float>(crop.width), static_cast<float>(crop.height),
                                            static_cast<float>(crop.x), static_cast<float>(crop.y), g_tatr_generation);
    auto promise = worker->GetPromise();
    worker->Queue();
    return promise;
}

void describe_table_backend(Napi::Object& out) {
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    Napi::Env env = out.Env();
    out.Set("tableBackend", g_tatr_backend.empty() ? env.Null() : Napi::String::New(env, g_tatr_backend));
    out.Set("tableFallbackReason",
            g_tatr_fallback_reason.empty() ? env.Null() : Napi::String::New(env, g_tatr_fallback_reason));
}

void release_tatr() {
    std::lock_guard<std::mutex> run(g_tatr_run_mutex);
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    ++g_tatr_generation;
    delete g_tatr_session; g_tatr_session = nullptr;
    g_tatr_backend.clear();
    g_tatr_fallback_reason.clear();
}
