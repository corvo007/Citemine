/**
 * CiteMine native addon — PP-DocLayoutV3 (ORT+DML) + TATR (NCNN+Vulkan) + image ops (stb).
 *
 * Exports:
 *   initLayout(modelPath, ortDllPath, useGpu): void
 *   initTatr(paramPath, binPath, useVulkan): void
 *   detectLayout(rgbBuffer, width, height, threshold): Promise<Detection[]>
 *   detectTableFromPage(rgbBuffer, width, height, x1, y1, x2, y2): Promise<TableStructureResult>
 *   cropAndSavePng(rgbBuffer, width, height, x1, y1, x2, y2, filePath): boolean
 *   setGlyphMap(fingerprints, texts): void
 *   setGlyphNames(names, codePoints): void
 *   setFontEncodings(prefixes, codes, targets): void
 *   setSuspectFonts(pattern): void
 *   setScopedGlyphNames(patterns, names, codePoints): void
 *   inspectGlyphs(pdfPath, pageNum, renderSize): GlyphInfo[]
 *   renderFontGlyph(source, codePoint, size): GlyphBitmap | null
 *   fontFingerprints(source, codePoints): string[]
 *   getApiVersion(): number
 *   dispose(): void
 *   getGpuInfo(): { vulkanGpuCount }
 */

#ifdef _WIN32
  #define NOMINMAX
  #define WIN32_LEAN_AND_MEAN
  #include <windows.h>
#else
  #include <dlfcn.h>
#endif
#include <napi.h>
#define ORT_API_MANUAL_INIT
#include <onnxruntime_cxx_api.h>
#include <ncnn/net.h>
#include <ncnn/mat.h>
#include <ncnn/gpu.h>
#include "stb_image_write.h"
#include <vector>
#include <string>
#include <cmath>
#include <algorithm>
#include <memory>
#include <mutex>
#include <cstdlib>
#include <map>
#include <limits>
#include <exception>
#include <regex>
#include "native_validation.h"

// ── PPV3 Labels ──

static const char* PPV3_LABELS[] = {
    "abstract", "algorithm", "aside_text", "chart", "content",
    "display_formula", "doc_title", "figure_title", "footer", "footer_image",
    "footnote", "formula_number", "header", "header_image", "image",
    "inline_formula", "number", "paragraph_title", "reference", "reference_content",
    "seal", "table", "text", "vertical_text", "vision_footnote",
};
static const int PPV3_NUM_LABELS = 25;

// ── TATR constants ──

static const float IMAGENET_MEAN[] = {0.485f, 0.456f, 0.406f};
static const float IMAGENET_STD[]  = {0.229f, 0.224f, 0.225f};
static const int   TATR_NUM_QUERIES = 125;
static const int   TATR_NUM_CLASSES = 7;

// ── Global state ──

// Raw pointers — no static destructors. Cleanup via Napi cleanup hook.
static Ort::Env* g_ort_env = nullptr;
static Ort::Session* g_layout_session = nullptr;
#ifdef _WIN32
static HMODULE g_ort_dll = nullptr;
#else
static void* g_ort_dll = nullptr;
#endif
static ncnn::Net* g_tatr_net = nullptr;
static bool g_gpu_instance_created = false;
static std::mutex g_layout_mutex;
static std::mutex g_tatr_mutex;
static std::mutex g_fz_mutex;
static uint64_t g_layout_generation = 0;
static uint64_t g_tatr_generation = 0;

static void cleanup_mupdf_cache(); // forward decl

static void cleanup_globals() {
    std::scoped_lock lock(g_layout_mutex, g_tatr_mutex, g_fz_mutex);
    ++g_layout_generation;
    ++g_tatr_generation;
    cleanup_mupdf_cache();
    delete g_layout_session; g_layout_session = nullptr;
    delete g_ort_env; g_ort_env = nullptr;
    delete g_tatr_net; g_tatr_net = nullptr;
    if (g_gpu_instance_created) {
        ncnn::destroy_gpu_instance();
        g_gpu_instance_created = false;
    }
#ifdef _WIN32
    if (g_ort_dll) { FreeLibrary(g_ort_dll); g_ort_dll = nullptr; }
#else
    if (g_ort_dll) { dlclose(g_ort_dll); g_ort_dll = nullptr; }
#endif
}

#ifdef _WIN32
static std::wstring utf8_to_wstring(const std::string& s) {
    if (s.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, nullptr, 0);
    if (len <= 0) return {};
    std::wstring ws(static_cast<size_t>(len), L'\0');
    int written = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, ws.data(), len);
    if (written > 0) ws.resize(static_cast<size_t>(written - 1));
    return ws;
}
#endif

// ── RGB crop (pixel copy, no allocation if empty) ──

static void crop_rgb(const uint8_t* src, int sw, int sh,
                     int cx, int cy, int cw, int ch,
                     std::vector<uint8_t>& dst) {
    int x1 = std::max(0, std::min(cx, sw - 1));
    int y1 = std::max(0, std::min(cy, sh - 1));
    int x2 = std::max(0, std::min(cx + cw, sw));
    int y2 = std::max(0, std::min(cy + ch, sh));
    int w = x2 - x1;
    int h = y2 - y1;
    if (w <= 0 || h <= 0) { dst.clear(); return; }
    dst.resize(w * h * 3);
    for (int y = 0; y < h; y++) {
        memcpy(&dst[y * w * 3], &src[((y1 + y) * sw + x1) * 3], w * 3);
    }
}

// ═══════════════════════════════════════════════════════════════
//  PP-DocLayoutV3 — ONNX Runtime
// ═══════════════════════════════════════════════════════════════

struct Detection {
    std::string label;
    int labelId;
    float score;
    float x1, y1, x2, y2;
    float readOrder;
};

Napi::Value InitLayout(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string modelPath = string_arg(info, 0);
    std::string ortDllPath = string_arg(info, 1);
    bool useGpu = bool_arg(info, 2, true);
    std::lock_guard<std::mutex> lock(g_layout_mutex);

    try {
        // Pre-load the correct onnxruntime.dll before any ORT API call.
        // ORT_API_MANUAL_INIT prevents the static initializer from firing at .node load time.
        // After LoadLibraryA, the delay-load stub finds the already-loaded module.
        if (!g_ort_dll) {
#ifdef _WIN32
            std::string dllDir = ortDllPath.substr(0, ortDllPath.find_last_of("/\\"));
            SetDllDirectoryA(dllDir.c_str());
            g_ort_dll = LoadLibraryA(ortDllPath.c_str());
            SetDllDirectoryA(nullptr);
#else
            g_ort_dll = dlopen(ortDllPath.c_str(), RTLD_NOW | RTLD_GLOBAL);
#endif
            if (!g_ort_dll) {
                Napi::Error::New(env, "Failed to load ORT library: " + ortDllPath).ThrowAsJavaScriptException();
                return env.Undefined();
            }
            Ort::InitApi();
        }

        if (!g_ort_env) {
            g_ort_env = new Ort::Env(ORT_LOGGING_LEVEL_WARNING, "citemine");
        }

        Ort::SessionOptions opts;
        opts.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
        opts.SetIntraOpNumThreads(4);

        if (useGpu) {
            try {
#ifdef __APPLE__
                opts.AppendExecutionProvider("CoreML", {});
#else
                opts.AppendExecutionProvider("DML", {});
#endif
            } catch (const std::exception& error) {
                std::fprintf(stderr, "Layout GPU provider unavailable; using CPU: %s\n", error.what());
            }
        }

#ifdef _WIN32
        auto* newSession = new Ort::Session(*g_ort_env, utf8_to_wstring(modelPath).c_str(), opts);
#else
        auto* newSession = new Ort::Session(*g_ort_env, modelPath.c_str(), opts);
#endif
        delete g_layout_session;
        g_layout_session = newSession;
        ++g_layout_generation;
    } catch (const Ort::Exception& e) {
        Napi::Error::New(env, std::string("ORT init failed: ") + e.what()).ThrowAsJavaScriptException();
    }
    return env.Undefined();
}

class LayoutDetectWorker : public Napi::AsyncWorker {
public:
    LayoutDetectWorker(Napi::Env env,
                       std::vector<uint8_t> pixels, int width, int height, float threshold, uint64_t generation)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          pixels_(std::move(pixels)), width_(width), height_(height), threshold_(threshold), generation_(generation) {}

    void Execute() override try {
        // The lock also protects ORT tensor creation/destruction from library unload.
        std::lock_guard<std::mutex> lock(g_layout_mutex);
        if (!g_layout_session || generation_ != g_layout_generation)
            throw std::runtime_error("Layout model not initialized, replaced or disposed");
        const int MODEL_SIZE = 800;
        const int pixels = MODEL_SIZE * MODEL_SIZE;

        // NCNN SIMD resize: uint8 HWC → float CHW in one step
        ncnn::Mat resized = ncnn::Mat::from_pixels_resize(
            pixels_.data(), ncnn::Mat::PIXEL_RGB, width_, height_, MODEL_SIZE, MODEL_SIZE);
        if (resized.empty()) throw std::runtime_error("Layout image resize failed");

        // Copy CHW float from ncnn::Mat to ORT tensor with /255 normalization
        std::vector<float> imageData(3 * pixels);
        for (int c = 0; c < 3; c++) {
            const float* src = resized.channel(c);
            float* dst = imageData.data() + c * pixels;
            for (int i = 0; i < pixels; i++) dst[i] = src[i] / 255.0f;
        }

        // Create tensors
        Ort::MemoryInfo memInfo = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

        std::array<int64_t, 4> imageDims = {1, 3, MODEL_SIZE, MODEL_SIZE};
        Ort::Value imageTensor = Ort::Value::CreateTensor<float>(
            memInfo, imageData.data(), imageData.size(), imageDims.data(), imageDims.size());

        float imShapeData[] = {static_cast<float>(MODEL_SIZE), static_cast<float>(MODEL_SIZE)};
        std::array<int64_t, 2> imShapeDims = {1, 2};
        Ort::Value imShapeTensor = Ort::Value::CreateTensor<float>(
            memInfo, imShapeData, 2, imShapeDims.data(), imShapeDims.size());

        float scaleData[] = {
            static_cast<float>(MODEL_SIZE) / height_,
            static_cast<float>(MODEL_SIZE) / width_
        };
        std::array<int64_t, 2> scaleDims = {1, 2};
        Ort::Value scaleTensor = Ort::Value::CreateTensor<float>(
            memInfo, scaleData, 2, scaleDims.data(), scaleDims.size());

        // Run inference — PPV3 outputs: fetch_name_0 [N,7], fetch_name_1 [1], fetch_name_2 [N,200,200]
        const char* inputNames[] = {"im_shape", "image", "scale_factor"};
        const char* outputNames[] = {"fetch_name_0", "fetch_name_1"};
        std::vector<Ort::Value> inputTensors;
        inputTensors.push_back(std::move(imShapeTensor));
        inputTensors.push_back(std::move(imageTensor));
        inputTensors.push_back(std::move(scaleTensor));

        auto outputs = g_layout_session->Run(Ort::RunOptions{nullptr},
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
            if (score < threshold_ || classId < 0 || classId >= PPV3_NUM_LABELS) continue;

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
            detections_.push_back(det);
        }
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

// detectLayout(rgbBuffer, width, height, threshold) — accepts raw RGB directly
Napi::Value DetectLayout(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto input = rgb_args(info);
    double threshold = number_arg(info, 3);
    if (threshold < 0 || threshold > 1) throw std::invalid_argument("Threshold must be between 0 and 1");
    std::lock_guard<std::mutex> lock(g_layout_mutex);
    std::vector<uint8_t> pixels(input.buffer.Data(), input.buffer.Data() + input.bytes);
    auto* worker = new LayoutDetectWorker(env, std::move(pixels), input.width, input.height,
                                         static_cast<float>(threshold), g_layout_generation);
    auto promise = worker->GetPromise();
    worker->Queue();
    return promise;
}

// ═══════════════════════════════════════════════════════════════
//  TATR — NCNN + Vulkan
// ═══════════════════════════════════════════════════════════════

struct BBox {
    float x1, y1, x2, y2;
};

Napi::Value InitTatr(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string paramPath = string_arg(info, 0);
    std::string binPath = string_arg(info, 1);
    bool useVulkan = bool_arg(info, 2, false);
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    auto newNet = std::make_unique<ncnn::Net>();

    if (useVulkan) g_gpu_instance_created = true;
    if (useVulkan && ncnn::get_gpu_count() > 0) {
        newNet->opt.use_vulkan_compute = true;
        newNet->opt.use_fp16_packed = false;
        newNet->opt.use_fp16_storage = false;
        newNet->opt.use_fp16_arithmetic = false;
    } else {
        newNet->opt.use_vulkan_compute = false;
    }
    newNet->opt.num_threads = 4;

    int ret = newNet->load_param(paramPath.c_str());
    if (ret != 0) {
        Napi::Error::New(env, "Failed to load TATR param: " + paramPath).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    ret = newNet->load_model(binPath.c_str());
    if (ret != 0) {
        Napi::Error::New(env, "Failed to load TATR model: " + binPath).ThrowAsJavaScriptException();
        return env.Undefined();
    }

    delete g_tatr_net;
    g_tatr_net = newNet.release();
    ++g_tatr_generation;

    return env.Undefined();
}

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
        std::lock_guard<std::mutex> lock(g_tatr_mutex);
        if (!g_tatr_net || generation_ != g_tatr_generation)
            throw std::runtime_error("TATR model not initialized, replaced or disposed");
        const int MODEL_SIZE = 800;

        // NCNN SIMD-optimized resize + pixel conversion in one step
        ncnn::Mat in = ncnn::Mat::from_pixels_resize(
            pixels_.data(), ncnn::Mat::PIXEL_RGB, width_, height_, MODEL_SIZE, MODEL_SIZE);
        if (in.empty()) throw std::runtime_error("TATR image resize failed");
        const float mean_vals[] = {IMAGENET_MEAN[0] * 255.0f, IMAGENET_MEAN[1] * 255.0f, IMAGENET_MEAN[2] * 255.0f};
        const float norm_vals[] = {1.0f / (IMAGENET_STD[0] * 255.0f), 1.0f / (IMAGENET_STD[1] * 255.0f), 1.0f / (IMAGENET_STD[2] * 255.0f)};
        in.substract_mean_normalize(mean_vals, norm_vals);

        ncnn::Mat logits_mat, boxes_mat;
        ncnn::Extractor ex = g_tatr_net->create_extractor();
        if (ex.input("in0", in) != 0 || ex.extract("out0", logits_mat) != 0 ||
            ex.extract("out1", boxes_mat) != 0)
            throw std::runtime_error("TATR input or output extraction failed");
        if (logits_mat.empty() || boxes_mat.empty() ||
            logits_mat.dims != 2 || boxes_mat.dims != 2 ||
            logits_mat.w != TATR_NUM_CLASSES || logits_mat.h != TATR_NUM_QUERIES ||
            boxes_mat.w != 4 || boxes_mat.h != TATR_NUM_QUERIES ||
            logits_mat.elempack != 1 || boxes_mat.elempack != 1 ||
            logits_mat.elemsize != sizeof(float) || boxes_mat.elemsize != sizeof(float))
            throw std::runtime_error("TATR output shape or dtype is invalid");

        // Parse: logits [125, 7], boxes [125, 4]
        int nq = logits_mat.h;
        int nc = logits_mat.w;
        const float* ld = (const float*)logits_mat.data;
        const float* bd = (const float*)boxes_mat.data;

        for (int i = 0; i < nq; i++) {
            for (int c = 0; c < nc; ++c)
                if (!std::isfinite(ld[i * nc + c]))
                    throw std::runtime_error("TATR returned non-finite logits");
            for (int c = 0; c < 4; ++c)
                if (!std::isfinite(bd[i * 4 + c]))
                    throw std::runtime_error("TATR returned non-finite boxes");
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

// ── RGB 90° CW rotation (pixel transpose) ──

static void rotate90cw_rgb(const uint8_t* src, int sw, int sh, std::vector<uint8_t>& dst) {
    dst.resize(sw * sh * 3);
    for (int y = 0; y < sh; y++) {
        for (int x = 0; x < sw; x++) {
            int di = (x * sh + (sh - 1 - y)) * 3;
            int si = (y * sw + x) * 3;
            dst[di] = src[si]; dst[di+1] = src[si+1]; dst[di+2] = src[si+2];
        }
    }
}

// ═══════════════════════════════════════════════════════════════
//  Image operations (stb_image)
// ═══════════════════════════════════════════════════════════════

// cropAndSavePng(rgbBuffer, pageW, pageH, x1, y1, x2, y2, filePath) — crop from RGB, save PNG
Napi::Value CropAndSavePng(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto input = rgb_args(info);
    auto crop = crop_args(info, input.width, input.height);
    std::string filePath = string_arg(info, 7);
    std::vector<uint8_t> cropPixels;
    crop_rgb(input.buffer.Data(), input.width, input.height, crop.x, crop.y, crop.width, crop.height, cropPixels);
    write_image_atomic(filePath, [&](auto callback, void* context) {
        return stbi_write_png_to_func(callback, context, crop.width, crop.height, 3,
                                     cropPixels.data(), crop.width * 3);
    });
    return Napi::Boolean::New(env, true);
}

// cropRotateRgb(rgbBuffer, pageW, pageH, x1, y1, x2, y2, rotateCW) → { rgbBuffer, width, height }
Napi::Value CropRotateRgb(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto input = rgb_args(info);
    auto crop = crop_args(info, input.width, input.height);
    int rotate = integer_arg(info, 7, 0, 90);
    if (rotate != 0 && rotate != 90) throw std::invalid_argument("Only 0 and 90 degree rotation supported");
    int cw = crop.width, ch = crop.height;
    std::vector<uint8_t> cropPixels;
    crop_rgb(input.buffer.Data(), input.width, input.height, crop.x, crop.y, cw, ch, cropPixels);

    int outW = cw, outH = ch;
    std::vector<uint8_t> rotated;

    if (rotate == 90) {
        rotate90cw_rgb(cropPixels.data(), cw, ch, rotated);
        outW = ch; outH = cw;
    }

    const auto& outPixels = (rotate == 90) ? rotated : cropPixels;
    Napi::Object result = Napi::Object::New(env);
    result.Set("rgbBuffer", Napi::Buffer<uint8_t>::Copy(env, outPixels.data(), outPixels.size()));
    result.Set("width", outW);
    result.Set("height", outH);
    return result;
}

// ═══════════════════════════════════════════════════════════════
//  MuPDF — PDF rendering + text extraction
// ═══════════════════════════════════════════════════════════════

extern "C" {
#include <mupdf/fitz.h>
}
#include "glyph_map.h"
#include "glyph_shape.h"

static fz_context* g_fz_ctx = nullptr;
static fz_document* g_cached_doc = nullptr;
static std::string g_cached_doc_path;

static void ensure_fz_ctx() {
    if (!g_fz_ctx) {
        g_fz_ctx = fz_new_context(nullptr, nullptr, FZ_STORE_DEFAULT);
        if (!g_fz_ctx) throw std::runtime_error("Cannot allocate MuPDF context");
        fz_register_document_handlers(g_fz_ctx);
    }
}

// Reference fonts opened by renderFontGlyph, kept until cleanup: system CJK fonts are tens of MB.
static std::map<std::string, fz_font*> g_reference_fonts;

static void cleanup_mupdf_cache() {
    if (g_fz_ctx) glyphmap::reset_cache(g_fz_ctx);
    if (g_fz_ctx) glyphshape::release(g_fz_ctx);
    for (auto& entry : g_reference_fonts) fz_drop_font(g_fz_ctx, entry.second);
    g_reference_fonts.clear();
    if (g_cached_doc && g_fz_ctx) { fz_drop_document(g_fz_ctx, g_cached_doc); g_cached_doc = nullptr; }
    g_cached_doc_path.clear();
    if (g_fz_ctx) { fz_drop_context(g_fz_ctx); g_fz_ctx = nullptr; }
}

static fz_document* get_document(const std::string& path) {
    if (g_cached_doc && g_cached_doc_path == path) return g_cached_doc;
    glyphmap::reset_cache(g_fz_ctx);
    if (g_cached_doc) { fz_drop_document(g_fz_ctx, g_cached_doc); g_cached_doc = nullptr; }
    g_cached_doc_path.clear();
    g_cached_doc = fz_open_document(g_fz_ctx, path.c_str());
    g_cached_doc_path = path;
    return g_cached_doc;
}

// getPageCount(pdfPath) → number
Napi::Value GetPageCount(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = string_arg(info, 0);

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();
    int count = 0;
    std::exception_ptr nativeFailure;
    fz_try(g_fz_ctx) {
      try {
        fz_document* doc = get_document(pdfPath);
        count = fz_count_pages(g_fz_ctx, doc);
      } catch (...) {
        nativeFailure = std::current_exception();
      }
    }
    fz_catch(g_fz_ctx) {
        Napi::Error::New(env, std::string("MuPDF error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (nativeFailure) std::rethrow_exception(nativeFailure);
    return Napi::Number::New(env, count);
}

// extractPage(pdfPath, pageNum, zoom) → { rgbBuffer, width, height, textLines, blocks, links }
Napi::Value ExtractPage(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = string_arg(info, 0);
    int pageNum = integer_arg(info, 1, 0);
    double requestedZoom = number_arg(info, 2);
    if (requestedZoom <= 0 || requestedZoom > std::numeric_limits<float>::max())
        throw std::invalid_argument("Zoom must be positive and representable as float");
    float zoom = static_cast<float>(requestedZoom);
    if (zoom <= 0) throw std::invalid_argument("Zoom is too small to represent as float");

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();

    fz_page* page = nullptr;
    fz_display_list* list = nullptr;
    fz_pixmap* pix = nullptr;
    fz_stext_page* tp = nullptr;
    fz_link* pageLinks = nullptr;
    fz_var(page);
    fz_var(list);
    fz_var(pix);
    fz_var(tp);
    fz_var(pageLinks);

    Napi::Object result = Napi::Object::New(env);
    std::exception_ptr nativeFailure;

    fz_try(g_fz_ctx) {
      try {
        fz_document* doc = get_document(pdfPath);
        page = fz_load_page(g_fz_ctx, doc, pageNum);
        fz_rect pageBounds = fz_bound_page(g_fz_ctx, page);
        double renderW = std::ceil((pageBounds.x1 - pageBounds.x0) * requestedZoom) + 2;
        double renderH = std::ceil((pageBounds.y1 - pageBounds.y0) * requestedZoom) + 2;
        if (!std::isfinite(renderW) || !std::isfinite(renderH) || renderW <= 0 || renderH <= 0 ||
            renderW * renderH > INT_MAX / 3)
            fz_throw(g_fz_ctx, FZ_ERROR_ARGUMENT, "Rendered page exceeds native pixel indexing");

        // Interpret the page once; rendering, text and glyph collection replay the list.
        list = fz_new_display_list_from_page(g_fz_ctx, page);

        // Render to pixmap (RGB, no alpha)
        fz_matrix ctm = fz_scale(zoom, zoom);
        fz_colorspace* cs = fz_device_rgb(g_fz_ctx);
        pix = fz_new_pixmap_from_display_list(g_fz_ctx, list, ctm, cs, 0);
        int w = fz_pixmap_width(g_fz_ctx, pix);
        int h = fz_pixmap_height(g_fz_ctx, pix);
        int stride = fz_pixmap_stride(g_fz_ctx, pix);
        const unsigned char* samples = fz_pixmap_samples(g_fz_ctx, pix);

        // Copy pixmap to contiguous RGB buffer (pixmap stride may differ from w*3)
        size_t rgbBytes = static_cast<size_t>(w) * h * 3;
        auto rgbBuf = Napi::Buffer<uint8_t>::New(env, rgbBytes);
        if (rgbBuf.IsEmpty()) throw std::runtime_error("Cannot allocate rendered RGB buffer");
        for (int y = 0; y < h; y++) {
            std::memcpy(rgbBuf.Data() + static_cast<size_t>(y) * w * 3,
                        samples + static_cast<size_t>(y) * stride, w * 3);
        }
        result.Set("rgbBuffer", rgbBuf);
        result.Set("width", w);
        result.Set("height", h);

        // Extract structured text
        fz_stext_options opts;
        memset(&opts, 0, sizeof(opts));
        opts.flags = FZ_STEXT_PRESERVE_WHITESPACE;
        tp = fz_new_stext_page_from_display_list(g_fz_ctx, list, &opts);
        int remappedGlyphs = 0;
        std::vector<fz_rect> suspects;
        if (!glyphmap::table_empty())
            remappedGlyphs = glyphmap::apply(g_fz_ctx, glyphmap::collect(g_fz_ctx, list), tp, suspects);
        result.Set("remappedGlyphs", remappedGlyphs);
        Napi::Array suspectGlyphs = Napi::Array::New(env, suspects.size());
        for (size_t i = 0; i < suspects.size(); ++i) {
            Napi::Object box = Napi::Object::New(env);
            box.Set("x1", suspects[i].x0); box.Set("y1", suspects[i].y0);
            box.Set("x2", suspects[i].x1); box.Set("y2", suspects[i].y1);
            suspectGlyphs.Set(static_cast<uint32_t>(i), box);
        }
        result.Set("suspectGlyphs", suspectGlyphs);

        // Page dimensions in PDF units (unzoomed)
        result.Set("pageWidth", pageBounds.x1 - pageBounds.x0);
        result.Set("pageHeight", pageBounds.y1 - pageBounds.y0);

        // Extract structured text — both flat textLines and grouped blocks
        Napi::Array textLines = Napi::Array::New(env);
        Napi::Array blocks = Napi::Array::New(env);
        uint32_t lineIdx = 0;
        uint32_t blockIdx = 0;

        auto deriveFontFamily = [](const char* name) -> std::string {
            if (!name) return "";
            std::string s(name);
            if (s.size() > 7 && s[6] == '+' &&
                std::all_of(s.begin(), s.begin() + 6, [](char c) { return c >= 'A' && c <= 'Z'; }))
                s.erase(0, 7);
            auto pos = s.find_first_of("-,");
            return pos != std::string::npos ? s.substr(0, pos) : s;
        };

        auto makeFontObj = [&](fz_stext_char* ch) -> Napi::Object {
            Napi::Object f = Napi::Object::New(env);
            const char* name = fz_font_name(g_fz_ctx, ch->font);
            f.Set("name", name ? name : "");
            f.Set("family", deriveFontFamily(name));
            f.Set("size", ch->size);
            f.Set("weight", fz_font_flags(ch->font)->is_bold ? "bold" : "normal");
            f.Set("style", fz_font_flags(ch->font)->is_italic ? "italic" : "normal");
            return f;
        };

        for (fz_stext_block* block = tp->first_block; block; block = block->next) {
            if (block->type != FZ_STEXT_BLOCK_TEXT) continue;

            Napi::Array blockLines = Napi::Array::New(env);
            uint32_t blLineIdx = 0;
            fz_rect blockBbox = fz_empty_rect;

            for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
                std::vector<fz_stext_char*> characters;
                for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) characters.push_back(ch);
                auto isSpace = [](fz_stext_char* ch) {
                    return ch->c == ' ' || ch->c == '\t' || ch->c == '\r' || ch->c == '\n';
                };
                auto first = std::find_if_not(characters.begin(), characters.end(), isSpace);
                auto last = std::find_if_not(characters.rbegin(), characters.rend(), isSpace).base();
                if (first == characters.end()) continue;
                characters = std::vector<fz_stext_char*>(first, last);
                std::string text;
                for (fz_stext_char* ch : characters) {
                    char buf[4];
                    int n = fz_runetochar(buf, ch->c);
                    text.append(buf, n);
                }
                fz_rect bbox = fz_empty_rect;
                for (fz_stext_char* ch : characters) {
                    bbox = fz_union_rect(bbox, fz_rect_from_quad(ch->quad));
                }
                blockBbox = fz_union_rect(blockBbox, bbox);
                std::map<float, size_t> sizeCounts;
                for (auto* ch : characters)
                    if (!isSpace(ch) && ch->font && std::isfinite(ch->size)) ++sizeCounts[ch->size];
                fz_stext_char* representative = nullptr;
                if (!sizeCounts.empty()) {
                    float dominantSize = std::max_element(sizeCounts.begin(), sizeCounts.end(),
                        [](const auto& a, const auto& b) { return a.second < b.second; })->first;
                    std::map<fz_font*, size_t> fontCounts;
                    size_t greatest = 0;
                    for (auto* ch : characters) {
                        if (isSpace(ch) || !ch->font || ch->size != dominantSize) continue;
                        size_t count = ++fontCounts[ch->font];
                        if (count > greatest) { greatest = count; representative = ch; }
                    }
                }
                Napi::Array chars = Napi::Array::New(env, characters.size());
                for (size_t i = 0; i < characters.size(); ++i) {
                    auto* ch = characters[i];
                    fz_rect cb = fz_rect_from_quad(ch->quad);
                    char utf8[4];
                    int length = fz_runetochar(utf8, ch->c);
                    Napi::Object character = Napi::Object::New(env);
                    character.Set("text", std::string(utf8, length));
                    character.Set("x", cb.x0); character.Set("y", cb.y0);
                    character.Set("w", cb.x1 - cb.x0); character.Set("h", cb.y1 - cb.y0);
                    character.Set("originX", ch->origin.x); character.Set("originY", ch->origin.y);
                    character.Set("size", ch->size);
                    chars.Set(static_cast<uint32_t>(i), character);
                }
                Napi::Object direction = Napi::Object::New(env);
                direction.Set("x", line->dir.x); direction.Set("y", line->dir.y);

                // Flat textLine (PDF coords, x/y/w/h format)
                Napi::Object flatLine = Napi::Object::New(env);
                flatLine.Set("text", text);
                flatLine.Set("x", bbox.x0);
                flatLine.Set("y", bbox.y0);
                flatLine.Set("w", bbox.x1 - bbox.x0);
                flatLine.Set("h", bbox.y1 - bbox.y0);
                flatLine.Set("chars", chars);
                flatLine.Set("direction", direction);
                flatLine.Set("writingMode", line->wmode);
                if (representative) flatLine.Set("font", makeFontObj(representative));
                textLines.Set(lineIdx++, flatLine);

                // Block-grouped line (PDF coords, bbox format)
                Napi::Object blLine = Napi::Object::New(env);
                blLine.Set("text", text);
                Napi::Object lbbox = Napi::Object::New(env);
                lbbox.Set("x1", bbox.x0); lbbox.Set("y1", bbox.y0);
                lbbox.Set("x2", bbox.x1); lbbox.Set("y2", bbox.y1);
                blLine.Set("bbox", lbbox);
                blLine.Set("chars", chars);
                blLine.Set("direction", direction);
                blLine.Set("writingMode", line->wmode);
                if (representative) blLine.Set("font", makeFontObj(representative));
                blockLines.Set(blLineIdx++, blLine);
            }

            if (blLineIdx > 0) {
                Napi::Object blk = Napi::Object::New(env);
                Napi::Object bb = Napi::Object::New(env);
                bb.Set("x1", blockBbox.x0); bb.Set("y1", blockBbox.y0);
                bb.Set("x2", blockBbox.x1); bb.Set("y2", blockBbox.y1);
                blk.Set("bbox", bb);
                blk.Set("lines", blockLines);
                blocks.Set(blockIdx++, blk);
            }
        }
        result.Set("textLines", textLines);
        result.Set("blocks", blocks);
        pageLinks = fz_load_links(g_fz_ctx, page);
        Napi::Array links = Napi::Array::New(env);
        uint32_t linkIndex = 0;
        for (fz_link* link = pageLinks; link; link = link->next) {
            if (!link->uri || !*link->uri) continue;
            Napi::Object entry = Napi::Object::New(env);
            Napi::Object bbox = Napi::Object::New(env);
            bbox.Set("x1", link->rect.x0); bbox.Set("y1", link->rect.y0);
            bbox.Set("x2", link->rect.x1); bbox.Set("y2", link->rect.y1);
            entry.Set("bbox", bbox);
            entry.Set("uri", link->uri);
            links.Set(linkIndex++, entry);
        }
        result.Set("links", links);
      } catch (...) {
        nativeFailure = std::current_exception();
      }
    }
    fz_always(g_fz_ctx) {
        if (pageLinks) fz_drop_link(g_fz_ctx, pageLinks);
        if (tp) fz_drop_stext_page(g_fz_ctx, tp);
        if (pix) fz_drop_pixmap(g_fz_ctx, pix);
        if (list) fz_drop_display_list(g_fz_ctx, list);
        if (page) fz_drop_page(g_fz_ctx, page);
    }
    fz_catch(g_fz_ctx) {
        Napi::Error::New(env, std::string("MuPDF error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
        return env.Undefined();
    }

    if (nativeFailure) std::rethrow_exception(nativeFailure);
    return result;
}

// Parallel key and code point arrays → table; keys must satisfy `validKey`.
template <typename Valid>
static std::unordered_map<std::string, int> code_point_table(const Napi::CallbackInfo& info, Valid validKey) {
    if (info.Length() < 2 || !info[0].IsArray() || !info[1].IsArray())
        throw std::invalid_argument("Expected key and code point arrays");
    Napi::Array keys = info[0].As<Napi::Array>();
    Napi::Array codePoints = info[1].As<Napi::Array>();
    if (keys.Length() != codePoints.Length()) throw std::invalid_argument("Key and code point arrays differ in length");
    std::unordered_map<std::string, int> table;
    for (uint32_t i = 0; i < keys.Length(); ++i) {
        Napi::Value key = keys.Get(i);
        Napi::Value cp = codePoints.Get(i);
        if (!key.IsString() || !cp.IsNumber()) throw std::invalid_argument("Malformed glyph map entry");
        std::string text = key.As<Napi::String>().Utf8Value();
        double value = cp.As<Napi::Number>().DoubleValue();
        if (!validKey(text)) throw std::invalid_argument("Malformed glyph map key: " + text);
        if (std::floor(value) != value || value < 1 || value > 0x10FFFF)
            throw std::invalid_argument("Glyph map code points must be valid Unicode scalars");
        table[text] = static_cast<int>(value);
    }
    return table;
}

// setGlyphMap(fingerprints: string[], texts: string[]) — replaces the fingerprint table; a text
// longer than one character replaces a ligature glyph ("ti").
Napi::Value SetGlyphMap(const Napi::CallbackInfo& info) {
    if (info.Length() < 2 || !info[0].IsArray() || !info[1].IsArray())
        throw std::invalid_argument("Expected fingerprint and text arrays");
    Napi::Array fingerprints = info[0].As<Napi::Array>(), texts = info[1].As<Napi::Array>();
    if (fingerprints.Length() != texts.Length()) throw std::invalid_argument("Fingerprint and text arrays differ in length");
    std::unordered_map<std::string, glyphmap::Text> table;
    for (uint32_t i = 0; i < fingerprints.Length(); ++i) {
        Napi::Value fp = fingerprints.Get(i), text = texts.Get(i);
        if (!fp.IsString() || !text.IsString()) throw std::invalid_argument("Malformed glyph map entry");
        std::string key = fp.As<Napi::String>().Utf8Value(), utf8 = text.As<Napi::String>().Utf8Value();
        if (key.size() != 16 || key.find_first_not_of("0123456789abcdef") != std::string::npos)
            throw std::invalid_argument("Glyph fingerprints are 16 lowercase hex characters");
        glyphmap::Text runes;
        for (const char* p = utf8.c_str(); *p;) {
            int rune = 0;
            p += fz_chartorune(&rune, p);
            if (rune <= 0 || rune == 0xFFFD) throw std::invalid_argument("Glyph map texts must be valid, non-empty UTF-8");
            runes.push_back(rune);
        }
        if (runes.empty() || runes.size() > 4) throw std::invalid_argument("Glyph map texts hold one to four characters");
        table[key] = std::move(runes);
    }
    std::lock_guard<std::mutex> lock(g_fz_mutex);
    glyphmap::set_table(std::move(table));
    return info.Env().Undefined();
}

// setGlyphNames(names: string[], codePoints: number[]) — replaces the glyph name table.
Napi::Value SetGlyphNames(const Napi::CallbackInfo& info) {
    auto names = code_point_table(info, [](const std::string& key) { return !key.empty() && key.size() < 64; });
    std::lock_guard<std::mutex> lock(g_fz_mutex);
    glyphmap::set_names(std::move(names));
    return info.Env().Undefined();
}

// setFontEncodings(prefixes, codes, targets) — one row per character code: in fonts whose name
// starts with the prefix, that code shows the target character. Replaces all family encodings.
Napi::Value SetFontEncodings(const Napi::CallbackInfo& info) {
    if (info.Length() < 3 || !info[0].IsArray() || !info[1].IsArray() || !info[2].IsArray())
        throw std::invalid_argument("Expected prefix, code and target arrays");
    Napi::Array prefixes = info[0].As<Napi::Array>(), claimed = info[1].As<Napi::Array>(), targets = info[2].As<Napi::Array>();
    if (prefixes.Length() != claimed.Length() || claimed.Length() != targets.Length())
        throw std::invalid_argument("Font encoding arrays differ in length");
    std::vector<std::pair<std::string, std::unordered_map<int, int>>> families;
    for (uint32_t i = 0; i < prefixes.Length(); ++i) {
        Napi::Value prefix = prefixes.Get(i), from = claimed.Get(i), to = targets.Get(i);
        if (!prefix.IsString() || !from.IsNumber() || !to.IsNumber()) throw std::invalid_argument("Malformed font encoding row");
        std::string name = prefix.As<Napi::String>().Utf8Value();
        int a = from.As<Napi::Number>().Int32Value(), b = to.As<Napi::Number>().Int32Value();
        if (name.empty() || a < 1 || a > 0x10FFFF || b < 1 || b > 0x10FFFF) throw std::invalid_argument("Malformed font encoding row");
        auto family = std::find_if(families.begin(), families.end(), [&](const auto& f) { return f.first == name; });
        if (family == families.end()) family = families.insert(families.end(), {name, {}});
        family->second[a] = b;
    }
    std::lock_guard<std::mutex> lock(g_fz_mutex);
    glyphmap::set_families(std::move(families));
    return info.Env().Undefined();
}

// setScopedGlyphNames(patterns, names, codePoints) — one row per name: within fonts matching the
// pattern, a glyph of that name shows the code point. Replaces all scoped names.
Napi::Value SetScopedGlyphNames(const Napi::CallbackInfo& info) {
    if (info.Length() < 3 || !info[0].IsArray() || !info[1].IsArray() || !info[2].IsArray())
        throw std::invalid_argument("Expected pattern, name and code point arrays");
    Napi::Array patterns = info[0].As<Napi::Array>(), names = info[1].As<Napi::Array>(), codePoints = info[2].As<Napi::Array>();
    if (patterns.Length() != names.Length() || names.Length() != codePoints.Length())
        throw std::invalid_argument("Scoped glyph name arrays differ in length");
    std::vector<std::pair<std::string, std::unordered_map<std::string, int>>> scoped;
    for (uint32_t i = 0; i < patterns.Length(); ++i) {
        Napi::Value pattern = patterns.Get(i), name = names.Get(i), cp = codePoints.Get(i);
        if (!pattern.IsString() || !name.IsString() || !cp.IsNumber()) throw std::invalid_argument("Malformed scoped glyph name");
        std::string fonts = pattern.As<Napi::String>().Utf8Value();
        int value = cp.As<Napi::Number>().Int32Value();
        if (fonts.empty() || value < 1 || value > 0x10FFFF) throw std::invalid_argument("Malformed scoped glyph name");
        auto group = std::find_if(scoped.begin(), scoped.end(), [&](const auto& g) { return g.first == fonts; });
        if (group == scoped.end()) group = scoped.insert(scoped.end(), {fonts, {}});
        group->second[name.As<Napi::String>().Utf8Value()] = value;
    }
    std::lock_guard<std::mutex> lock(g_fz_mutex);
    try {
        glyphmap::set_scoped_names(std::move(scoped));
    } catch (const std::regex_error& error) {
        throw std::invalid_argument(std::string("Invalid scoped glyph name pattern: ") + error.what());
    }
    return info.Env().Undefined();
}

// setSuspectFonts(pattern) — ECMAScript pattern over font names (after the subset tag) whose
// unrecognized glyphs are reported in extractPage's suspectGlyphs; "" turns reporting off.
Napi::Value SetSuspectFonts(const Napi::CallbackInfo& info) {
    if (info.Length() < 1 || !info[0].IsString()) throw std::invalid_argument("Expected a pattern string");
    std::string pattern = info[0].As<Napi::String>().Utf8Value();
    std::lock_guard<std::mutex> lock(g_fz_mutex);
    try {
        glyphmap::set_suspect_fonts(pattern);
    } catch (const std::regex_error& error) {
        throw std::invalid_argument(std::string("Invalid suspect font pattern: ") + error.what());
    }
    return info.Env().Undefined();
}

static Napi::Value glyph_bitmap(Napi::Env env, fz_font* font, int gid, int size) {
    fz_matrix trm = fz_make_matrix(static_cast<float>(size), 0, 0, -static_cast<float>(size), 0, 0);
    fz_pixmap* glyph = fz_render_glyph_pixmap(g_fz_ctx, font, gid, &trm, nullptr, 8);
    if (!glyph) return env.Null();
    int w = fz_pixmap_width(g_fz_ctx, glyph), h = fz_pixmap_height(g_fz_ctx, glyph);
    int stride = fz_pixmap_stride(g_fz_ctx, glyph), n = fz_pixmap_components(g_fz_ctx, glyph);
    int left = fz_pixmap_x(g_fz_ctx, glyph), top = fz_pixmap_y(g_fz_ctx, glyph);
    const unsigned char* samples = fz_pixmap_samples(g_fz_ctx, glyph);
    auto data = Napi::Buffer<uint8_t>::New(env, static_cast<size_t>(w) * h);
    for (int y = 0; y < h; ++y)
        for (int x = 0; x < w; ++x) data.Data()[y * w + x] = samples[y * stride + x * n + n - 1];
    fz_drop_pixmap(g_fz_ctx, glyph);
    Napi::Object bitmap = Napi::Object::New(env);
    bitmap.Set("width", w);
    bitmap.Set("height", h);
    bitmap.Set("left", left);
    bitmap.Set("top", top);
    bitmap.Set("data", data);
    return bitmap;
}

// inspectGlyphs(pdfPath, pageNum, renderSize) → unique glyphs on the page with fingerprints,
// claimed Unicode and (renderSize > 0) an alpha bitmap, for building and auditing the glyph map.
Napi::Value InspectGlyphs(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = string_arg(info, 0);
    int pageNum = integer_arg(info, 1, 0);
    int renderSize = integer_arg(info, 2, 0, 512);

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();
    fz_page* page = nullptr;
    fz_display_list* list = nullptr;
    fz_var(page);
    fz_var(list);
    Napi::Array result = Napi::Array::New(env);
    std::exception_ptr nativeFailure;
    fz_try(g_fz_ctx) {
      try {
        page = fz_load_page(g_fz_ctx, get_document(pdfPath), pageNum);
        list = fz_new_display_list_from_page(g_fz_ctx, page);
        uint32_t index = 0;
        for (const auto& entry : glyphmap::collect(g_fz_ctx, list)) {
            const glyphmap::GlyphUse& use = entry.second;
            std::string fp = glyphmap::fingerprint(g_fz_ctx, use.font, use.gid);
            char glyphName[64];
            fz_get_glyph_name(g_fz_ctx, use.font, use.gid, glyphName, sizeof(glyphName));
            const char* fontName = fz_font_name(g_fz_ctx, use.font);
            Napi::Object glyph = Napi::Object::New(env);
            glyph.Set("fontName", fontName ? fontName : "");
            glyph.Set("gid", use.gid);
            glyph.Set("glyphName", glyphName);
            glyph.Set("unicode", use.ucs);
            glyph.Set("code", use.code);
            glyph.Set("ligature", use.ligature);
            glyph.Set("count", use.count);
            glyph.Set("fingerprint", fp);
            glyphmap::Text text = glyphmap::target(g_fz_ctx, use.font, use.gid);
            int mapped = text.empty() ? glyphmap::family_target(g_fz_ctx, use.font, use.gid, use.code, use.ucs < 0 ? 0xFFFD : use.ucs)
                                      : text[0];
            glyph.Set("mapped", mapped);
            glyph.Set("bitmap", renderSize > 0 ? glyph_bitmap(env, use.font, use.gid, renderSize) : env.Null());
            result.Set(index++, glyph);
        }
      } catch (...) {
        nativeFailure = std::current_exception();
      }
    }
    fz_always(g_fz_ctx) {
        if (list) fz_drop_display_list(g_fz_ctx, list);
        if (page) fz_drop_page(g_fz_ctx, page);
    }
    fz_catch(g_fz_ctx) {
        Napi::Error::New(env, std::string("MuPDF glyph inspection error: ") + fz_caught_message(g_fz_ctx))
            .ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (nativeFailure) std::rethrow_exception(nativeFailure);
    return result;
}

// A reference font by source: a base-14 name, "noto-math"/"noto-symbol1"/"noto-symbol2", or a font
// file path with an optional "#index" for collections. Opened once and kept until cleanup.
static fz_font* reference_font(const std::string& source) {
    fz_font*& font = g_reference_fonts[source];
    if (font) return font;
    int length = 0;
    const unsigned char* data = nullptr;
    if (source == "noto-math") data = fz_lookup_noto_math_font(g_fz_ctx, &length);
    else if (source == "noto-symbol1") data = fz_lookup_noto_symbol1_font(g_fz_ctx, &length);
    else if (source == "noto-symbol2") data = fz_lookup_noto_symbol2_font(g_fz_ctx, &length);
    if (data) font = fz_new_font_from_memory(g_fz_ctx, source.c_str(), data, length, 0, 0);
    else if (source.find_first_of("/\\") != std::string::npos) {
        size_t hash = source.rfind('#');
        int index = hash == std::string::npos ? 0 : std::atoi(source.c_str() + hash + 1);
        std::string path = hash == std::string::npos ? source : source.substr(0, hash);
        font = fz_new_font_from_file(g_fz_ctx, nullptr, path.c_str(), index, 0);
    } else font = fz_new_base14_font(g_fz_ctx, source.c_str());
    return font;
}

// fontFingerprints(source, codePoints) → outline fingerprint per code point ("" when the font
// lacks it), for building reference glyph indexes from fonts with a trustworthy cmap.
Napi::Value FontFingerprints(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string source = string_arg(info, 0);
    if (info.Length() < 2 || !info[1].IsArray()) throw std::invalid_argument("Expected a code point array");
    Napi::Array codePoints = info[1].As<Napi::Array>();
    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();
    Napi::Array result = Napi::Array::New(env, codePoints.Length());
    std::exception_ptr nativeFailure;
    fz_try(g_fz_ctx) {
      try {
        fz_font* font = reference_font(source);
        for (uint32_t i = 0; i < codePoints.Length(); ++i) {
            Napi::Value cp = codePoints.Get(i);
            if (!cp.IsNumber()) throw std::invalid_argument("Code points must be numbers");
            int gid = fz_encode_character(g_fz_ctx, font, cp.As<Napi::Number>().Int32Value());
            result.Set(i, gid > 0 ? glyphmap::fingerprint(g_fz_ctx, font, gid) : std::string());
        }
      } catch (...) {
        nativeFailure = std::current_exception();
      }
    }
    fz_catch(g_fz_ctx) {
        g_reference_fonts.erase(source);
        Napi::Error::New(env, std::string("MuPDF font error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (nativeFailure) std::rethrow_exception(nativeFailure);
    return result;
}

// renderFontGlyph(source, codePoint, size) → bitmap of a reference character, or null when the
// font has no glyph for it. source: a base-14 name, "noto-math", "noto-symbol1", "noto-symbol2",
// or a font file path.
Napi::Value RenderFontGlyph(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string source = string_arg(info, 0);
    int codePoint = integer_arg(info, 1, 1, 0x10FFFF);
    int size = integer_arg(info, 2, 1, 512);

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();
    Napi::Value result = env.Null();
    std::exception_ptr nativeFailure;
    fz_try(g_fz_ctx) {
      try {
        fz_font* font = reference_font(source);
        int gid = fz_encode_character(g_fz_ctx, font, codePoint);
        if (gid > 0) {
            result = glyph_bitmap(env, font, gid, size);
            if (result.IsObject()) {
                char glyphName[64];
                fz_get_glyph_name(g_fz_ctx, font, gid, glyphName, sizeof(glyphName));
                Napi::Object glyph = result.As<Napi::Object>();
                glyph.Set("fingerprint", glyphmap::fingerprint(g_fz_ctx, font, gid));
                glyph.Set("glyphName", glyphName);
                glyph.Set("nameUnicode", fz_unicode_from_glyph_name_strict(glyphName));
            }
        }
      } catch (...) {
        nativeFailure = std::current_exception();
      }
    }
    fz_catch(g_fz_ctx) {
        g_reference_fonts.erase(source);
        Napi::Error::New(env, std::string("MuPDF font error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (nativeFailure) std::rethrow_exception(nativeFailure);
    return result;
}

// ═══════════════════════════════════════════════════════════════
//  Lifecycle
// ═══════════════════════════════════════════════════════════════

Napi::Value Dispose(const Napi::CallbackInfo& info) {
    cleanup_globals();
    return info.Env().Undefined();
}

Napi::Value GetGpuInfo(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    Napi::Object result = Napi::Object::New(env);
    g_gpu_instance_created = true;
    result.Set("vulkanGpuCount", ncnn::get_gpu_count());
    return result;
}

Napi::Value GetApiVersion(const Napi::CallbackInfo& info) {
    return Napi::Number::New(info.Env(), 3);
}

// extractImages(pdfPath, pageNum, outDir, prefix, minDim, jpegQuality)
// → [{ filePath, width, height, bbox: {x1,y1,x2,y2} }]
// Extracts embedded images from PDF page, renders to JPEG, saves to outDir.
Napi::Value ExtractImages(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = string_arg(info, 0);
    int pageNum = integer_arg(info, 1, 0);
    std::string outDir = string_arg(info, 2);
    std::string prefix = string_arg(info, 3);
    if (prefix.find_first_of("/\\") != std::string::npos)
        throw std::invalid_argument("Image prefix must be a filename component");
    int minDim = integer_arg(info, 4, 1);
    int jpegQuality = info.Length() > 5 && !info[5].IsUndefined() ? integer_arg(info, 5, 1, 100) : 85;

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();

    fz_page* page = nullptr;
    fz_stext_page* tp = nullptr;
    fz_pixmap* pix = nullptr;
    fz_var(page);
    fz_var(tp);
    fz_var(pix);
    std::vector<uint8_t> contiguous;
    std::string filePath;
    std::exception_ptr nativeFailure;
    Napi::Array result = Napi::Array::New(env);

    fz_try(g_fz_ctx) {
      try {
        fz_document* doc = get_document(pdfPath);
        page = fz_load_page(g_fz_ctx, doc, pageNum);

        fz_stext_options opts;
        memset(&opts, 0, sizeof(opts));
        opts.flags = FZ_STEXT_PRESERVE_IMAGES | FZ_STEXT_PRESERVE_WHITESPACE;
        tp = fz_new_stext_page_from_page(g_fz_ctx, page, &opts);

        uint32_t idx = 0;
        int imgIdx = 0;
        for (fz_stext_block* block = tp->first_block; block; block = block->next) {
            if (block->type != FZ_STEXT_BLOCK_IMAGE) continue;
            int sourceImageIndex = imgIdx++;
            fz_image* img = block->u.i.image;
            if (!img || img->w < minDim || img->h < minDim) continue;

            // Render image to pixmap (handles all formats: flate, jpeg, jbig2, etc.)
            pix = fz_get_pixmap_from_image(g_fz_ctx, img, nullptr, nullptr, nullptr, nullptr);
            if (!pix) continue;

            int w = fz_pixmap_width(g_fz_ctx, pix);
            int h = fz_pixmap_height(g_fz_ctx, pix);
            if (w <= 0 || h <= 0 || static_cast<uint64_t>(w) * h > INT_MAX / 3)
                fz_throw(g_fz_ctx, FZ_ERROR_LIMIT, "Image dimensions exceed native pixel indexing");

            // Convert to RGB if needed (some images are CMYK or grayscale)
            fz_pixmap* rgbPix = nullptr;
            if (pix->n != 3 || pix->alpha) {
                fz_colorspace* cs = fz_device_rgb(g_fz_ctx);
                // MuPDF cannot discard alpha-only masks during colorspace conversion.
                rgbPix = fz_convert_pixmap(g_fz_ctx, pix, cs, nullptr, nullptr, fz_default_color_params, 1);
                fz_drop_pixmap(g_fz_ctx, pix);
                pix = rgbPix;
                w = fz_pixmap_width(g_fz_ctx, pix);
                h = fz_pixmap_height(g_fz_ctx, pix);
            }

            // Encode as JPEG using stb_image_write
            unsigned char* samples = fz_pixmap_samples(g_fz_ctx, pix);
            int stride = fz_pixmap_stride(g_fz_ctx, pix);

            // Composite premultiplied RGBA on white for JPEG; retain all RGB samples.
            const uint8_t* writeData = samples;
            if (pix->alpha) {
                if (pix->n != 4)
                    fz_throw(g_fz_ctx, FZ_ERROR_FORMAT, "Expected RGBA after image conversion");
                contiguous.resize(w * h * 3);
                for (int y = 0; y < h; y++) {
                    for (int x = 0; x < w; x++) {
                        const auto* pixel = samples + static_cast<size_t>(y) * stride + static_cast<size_t>(x) * 4;
                        for (int c = 0; c < 3; c++)
                            contiguous[(y * w + x) * 3 + c] =
                                static_cast<uint8_t>(std::min(255, pixel[c] + 255 - pixel[3]));
                    }
                }
                writeData = contiguous.data();
            } else if (stride != w * 3) {
                contiguous.resize(w * h * 3);
                for (int y = 0; y < h; y++)
                    memcpy(&contiguous[y * w * 3], samples + y * stride, w * 3);
                writeData = contiguous.data();
            }

            filePath = outDir + "/" + prefix + "_p" + std::to_string(pageNum)
                + "_" + std::to_string(sourceImageIndex) + ".jpg";
            write_image_atomic(filePath, [&](auto callback, void* context) {
                return stbi_write_jpg_to_func(callback, context, w, h, 3, writeData, jpegQuality);
            });
            fz_drop_pixmap(g_fz_ctx, pix);
            pix = nullptr;

            {
                Napi::Object entry = Napi::Object::New(env);
                entry.Set("filePath", filePath);
                entry.Set("width", w);
                entry.Set("height", h);
                Napi::Object bbox = Napi::Object::New(env);
                bbox.Set("x1", block->bbox.x0);
                bbox.Set("y1", block->bbox.y0);
                bbox.Set("x2", block->bbox.x1);
                bbox.Set("y2", block->bbox.y1);
                entry.Set("bbox", bbox);
                result.Set(idx++, entry);
            }
        }
      } catch (...) {
        nativeFailure = std::current_exception();
      }
    }
    fz_always(g_fz_ctx) {
        if (pix) fz_drop_pixmap(g_fz_ctx, pix);
        if (tp) fz_drop_stext_page(g_fz_ctx, tp);
        if (page) fz_drop_page(g_fz_ctx, page);
    }
    fz_catch(g_fz_ctx) {
        Napi::Error::New(env, std::string("MuPDF image extraction error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (nativeFailure) std::rethrow_exception(nativeFailure);
    return result;
}

static void cleanup_hook(void*) { cleanup_globals(); }

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    napi_add_env_cleanup_hook(env, cleanup_hook, nullptr);
    exports.Set("initLayout", Napi::Function::New(env, checked_callback<InitLayout>));
    exports.Set("initTatr", Napi::Function::New(env, checked_callback<InitTatr>));
    exports.Set("detectLayout", Napi::Function::New(env, checked_callback<DetectLayout>));
    exports.Set("detectTableFromPage", Napi::Function::New(env, checked_callback<DetectTableFromPage>));
    exports.Set("cropAndSavePng", Napi::Function::New(env, checked_callback<CropAndSavePng>));
    exports.Set("cropRotateRgb", Napi::Function::New(env, checked_callback<CropRotateRgb>));
    exports.Set("getPageCount", Napi::Function::New(env, checked_callback<GetPageCount>));
    exports.Set("extractPage", Napi::Function::New(env, checked_callback<ExtractPage>));
    exports.Set("extractImages", Napi::Function::New(env, checked_callback<ExtractImages>));
    exports.Set("setGlyphMap", Napi::Function::New(env, checked_callback<SetGlyphMap>));
    exports.Set("setGlyphNames", Napi::Function::New(env, checked_callback<SetGlyphNames>));
    exports.Set("setFontEncodings", Napi::Function::New(env, checked_callback<SetFontEncodings>));
    exports.Set("setSuspectFonts", Napi::Function::New(env, checked_callback<SetSuspectFonts>));
    exports.Set("setScopedGlyphNames", Napi::Function::New(env, checked_callback<SetScopedGlyphNames>));
    exports.Set("inspectGlyphs", Napi::Function::New(env, checked_callback<InspectGlyphs>));
    exports.Set("renderFontGlyph", Napi::Function::New(env, checked_callback<RenderFontGlyph>));
    exports.Set("fontFingerprints", Napi::Function::New(env, checked_callback<FontFingerprints>));
    exports.Set("dispose", Napi::Function::New(env, checked_callback<Dispose>));
    exports.Set("getGpuInfo", Napi::Function::New(env, checked_callback<GetGpuInfo>));
    exports.Set("getApiVersion", Napi::Function::New(env, checked_callback<GetApiVersion>));
    return exports;
}

NODE_API_MODULE(citemine_native, Init)
