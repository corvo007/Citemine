/**
 * CiteMine native addon — PP-DocLayoutV3 (ORT+DML) + TATR (NCNN+Vulkan) + image ops (stb).
 *
 * Exports:
 *   initLayout(modelPath, ortDllPath): void
 *   initTatr(paramPath, binPath, useVulkan): void
 *   detectLayout(pngBuffer, threshold): Promise<Detection[]>
 *   detectTableFromPage(pngBuffer, x1, y1, x2, y2): Promise<TableStructureResult>
 *   cropAndSavePng(pngBuffer, x1, y1, x2, y2, filePath): void
 *   decodePng(pngBuffer): { rgbBuffer, width, height }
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
#include "stb_image.h"
#include "stb_image_write.h"
#include <vector>
#include <string>
#include <cmath>
#include <algorithm>
#include <memory>
#include <mutex>
#include <cstdlib>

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
static bool g_tatr_vulkan = false;
static std::mutex g_layout_mutex;
static std::mutex g_tatr_mutex;
static std::mutex g_fz_mutex;

static void cleanup_mupdf_cache(); // forward decl

static void cleanup_globals() {
    std::scoped_lock lock(g_layout_mutex, g_tatr_mutex, g_fz_mutex);
    cleanup_mupdf_cache();
    delete g_layout_session; g_layout_session = nullptr;
    delete g_ort_env; g_ort_env = nullptr;
    delete g_tatr_net; g_tatr_net = nullptr;
    if (g_tatr_vulkan) {
        ncnn::destroy_gpu_instance();
        g_tatr_vulkan = false;
    }
#ifdef _WIN32
    if (g_ort_dll) { FreeLibrary(g_ort_dll); g_ort_dll = nullptr; }
#else
    if (g_ort_dll) { dlclose(g_ort_dll); g_ort_dll = nullptr; }
#endif
}

// UTF-8 string → wstring (correct for non-ASCII paths on Windows)
static std::wstring utf8_to_wstring(const std::string& s) {
    if (s.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, nullptr, 0);
    if (len <= 0) return {};
    std::wstring ws(static_cast<size_t>(len), L'\0');
    int written = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, ws.data(), len);
    if (written > 0) ws.resize(static_cast<size_t>(written - 1));
    return ws;
}

// ── Bilinear resize (RGB, uint8) ──

static void resize_bilinear_rgb(
    const uint8_t* src, int sw, int sh,
    uint8_t* dst, int dw, int dh)
{
    const float sx = static_cast<float>(sw) / dw;
    const float sy = static_cast<float>(sh) / dh;
    for (int y = 0; y < dh; y++) {
        float fy = (y + 0.5f) * sy - 0.5f;
        int iy = static_cast<int>(fy);
        float vy = fy - iy;
        if (iy < 0) { iy = 0; vy = 0.0f; }
        if (iy >= sh - 1) { iy = sh - 2; vy = 1.0f; }
        for (int x = 0; x < dw; x++) {
            float fx = (x + 0.5f) * sx - 0.5f;
            int ix = static_cast<int>(fx);
            float vx = fx - ix;
            if (ix < 0) { ix = 0; vx = 0.0f; }
            if (ix >= sw - 1) { ix = sw - 2; vx = 1.0f; }
            for (int c = 0; c < 3; c++) {
                float v =
                    src[(iy * sw + ix) * 3 + c] * (1 - vx) * (1 - vy) +
                    src[(iy * sw + ix + 1) * 3 + c] * vx * (1 - vy) +
                    src[((iy + 1) * sw + ix) * 3 + c] * (1 - vx) * vy +
                    src[((iy + 1) * sw + ix + 1) * 3 + c] * vx * vy;
                dst[(y * dw + x) * 3 + c] = static_cast<uint8_t>(std::min(255.0f, std::max(0.0f, v + 0.5f)));
            }
        }
    }
}

// ── PNG decode (stb_image, from memory buffer) ──

struct DecodedImage {
    std::vector<uint8_t> rgb;
    int width = 0;
    int height = 0;
};

static bool decode_png(const uint8_t* data, size_t len, DecodedImage& out) {
    int w, h, channels;
    uint8_t* pixels = stbi_load_from_memory(data, static_cast<int>(len), &w, &h, &channels, 3);
    if (!pixels) return false;
    out.width = w;
    out.height = h;
    out.rgb.assign(pixels, pixels + w * h * 3);
    stbi_image_free(pixels);
    return true;
}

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
};

Napi::Value InitLayout(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string modelPath = info[0].As<Napi::String>().Utf8Value();
    std::string ortDllPath = info[1].As<Napi::String>().Utf8Value();
    bool useGpu = info.Length() > 2 ? info[2].As<Napi::Boolean>().Value() : true;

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
            } catch (...) {
                // GPU EP not available — CPU fallback
            }
        }

#ifdef _WIN32
        auto* newSession = new Ort::Session(*g_ort_env, utf8_to_wstring(modelPath).c_str(), opts);
#else
        auto* newSession = new Ort::Session(*g_ort_env, modelPath.c_str(), opts);
#endif
        delete g_layout_session;
        g_layout_session = newSession;
    } catch (const Ort::Exception& e) {
        Napi::Error::New(env, std::string("ORT init failed: ") + e.what()).ThrowAsJavaScriptException();
    }
    return env.Undefined();
}

class LayoutDetectWorker : public Napi::AsyncWorker {
public:
    LayoutDetectWorker(Napi::Env env,
                       std::vector<uint8_t> pixels, int width, int height, float threshold)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          pixels_(std::move(pixels)), width_(width), height_(height), threshold_(threshold) {}

    void Execute() override {
        const int MODEL_SIZE = 800;
        const int pixels = MODEL_SIZE * MODEL_SIZE;

        // NCNN SIMD resize: uint8 HWC → float CHW in one step
        ncnn::Mat resized = ncnn::Mat::from_pixels_resize(
            pixels_.data(), ncnn::Mat::PIXEL_RGB, width_, height_, MODEL_SIZE, MODEL_SIZE);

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

        std::vector<Ort::Value> outputs;
        {
            std::lock_guard<std::mutex> lock(g_layout_mutex);
            if (!g_layout_session) {
                SetError("Layout model not initialized or disposed.");
                return;
            }
            outputs = g_layout_session->Run(Ort::RunOptions{nullptr},
                inputNames, inputTensors.data(), inputTensors.size(),
                outputNames, 2);
        }

        // fetch_name_0: [300, 7] = [class_id, score, x1, y1, x2, y2, read_order]
        // fetch_name_1: [1] int32 = number of valid detections
        const float* data = outputs[0].GetTensorData<float>();
        const int32_t* countData = outputs[1].GetTensorData<int32_t>();
        int64_t numDets = static_cast<int64_t>(countData[0]);
        auto shape = outputs[0].GetTensorTypeAndShapeInfo().GetShape();
        int64_t cols = shape[1];

        for (int64_t i = 0; i < numDets; i++) {
            int64_t off = i * cols;
            int classId = static_cast<int>(data[off]);
            float score = data[off + 1];
            if (score < threshold_ || classId < 0 || classId >= PPV3_NUM_LABELS) continue;

            Detection det;
            det.label = PPV3_LABELS[classId];
            det.labelId = classId;
            det.score = score;
            det.x1 = data[off + 2];
            det.y1 = data[off + 3];
            det.x2 = data[off + 4];
            det.y2 = data[off + 5];
            detections_.push_back(det);
        }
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
    std::vector<Detection> detections_;
};

// detectLayout(rgbBuffer, width, height, threshold) — accepts raw RGB directly
Napi::Value DetectLayout(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto buf = info[0].As<Napi::Buffer<uint8_t>>();
    int width = info[1].As<Napi::Number>().Int32Value();
    int height = info[2].As<Napi::Number>().Int32Value();
    float threshold = info[3].As<Napi::Number>().FloatValue();

    std::vector<uint8_t> pixels(buf.Data(), buf.Data() + buf.Length());
    auto* worker = new LayoutDetectWorker(env, std::move(pixels), width, height, threshold);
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
    std::string paramPath = info[0].As<Napi::String>().Utf8Value();
    std::string binPath = info[1].As<Napi::String>().Utf8Value();
    bool useVulkan = info[2].As<Napi::Boolean>().Value();

    auto* newNet = new ncnn::Net();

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
        delete newNet;
        Napi::Error::New(env, "Failed to load TATR param: " + paramPath).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    ret = newNet->load_model(binPath.c_str());
    if (ret != 0) {
        delete newNet;
        Napi::Error::New(env, "Failed to load TATR model: " + binPath).ThrowAsJavaScriptException();
        return env.Undefined();
    }

    delete g_tatr_net;
    g_tatr_net = newNet;
    g_tatr_vulkan = useVulkan && ncnn::get_gpu_count() > 0;

    return env.Undefined();
}

class TableStructureWorker : public Napi::AsyncWorker {
public:
    TableStructureWorker(Napi::Env env,
                         std::vector<uint8_t> pixels, int width, int height,
                         float cropW, float cropH, float offsetX, float offsetY)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          pixels_(std::move(pixels)), width_(width), height_(height),
          cropW_(cropW), cropH_(cropH), offsetX_(offsetX), offsetY_(offsetY) {}

    void Execute() override {
        const int MODEL_SIZE = 800;

        // NCNN SIMD-optimized resize + pixel conversion in one step
        ncnn::Mat in = ncnn::Mat::from_pixels_resize(
            pixels_.data(), ncnn::Mat::PIXEL_RGB, width_, height_, MODEL_SIZE, MODEL_SIZE);
        const float mean_vals[] = {IMAGENET_MEAN[0] * 255.0f, IMAGENET_MEAN[1] * 255.0f, IMAGENET_MEAN[2] * 255.0f};
        const float norm_vals[] = {1.0f / (IMAGENET_STD[0] * 255.0f), 1.0f / (IMAGENET_STD[1] * 255.0f), 1.0f / (IMAGENET_STD[2] * 255.0f)};
        in.substract_mean_normalize(mean_vals, norm_vals);

        ncnn::Mat logits_mat, boxes_mat;
        {
            std::lock_guard<std::mutex> lock(g_tatr_mutex);
            if (!g_tatr_net) {
                SetError("TATR model not initialized or disposed.");
                return;
            }
            ncnn::Extractor ex = g_tatr_net->create_extractor();
            ex.input("in0", in);
            ex.extract("out0", logits_mat);
            ex.extract("out1", boxes_mat);
        }

        // Parse: logits [125, 7], boxes [125, 4]
        int nq = logits_mat.h;
        int nc = logits_mat.w;
        const float* ld = (const float*)logits_mat.data;
        const float* bd = (const float*)boxes_mat.data;

        for (int i = 0; i < nq; i++) {
            // Softmax — heap-free: find best class without allocating probs vector
            float maxL = -1e30f;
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

            // Skip "no object" (last class) and low confidence
            if (bestClass == nc - 1 || bestProb < 0.5f) continue;

            // Box: cx, cy, w, h normalized to crop → remap to page coords
            float cx = bd[i * 4 + 0] * cropW_ + offsetX_;
            float cy = bd[i * 4 + 1] * cropH_ + offsetY_;
            float bw = bd[i * 4 + 2] * cropW_;
            float bh = bd[i * 4 + 3] * cropH_;

            BBox bb;
            bb.x1 = cx - bw / 2.0f;
            bb.y1 = cy - bh / 2.0f;
            bb.x2 = cx + bw / 2.0f;
            bb.y2 = cy + bh / 2.0f;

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
    std::vector<BBox> rows_;
    std::vector<BBox> cols_;
    std::vector<BBox> headers_;
    std::vector<BBox> projectedRowHeaders_;
    std::vector<BBox> spanningCells_;
};

// detectTableFromPage(rgbBuffer, pageW, pageH, x1, y1, x2, y2) — crops from raw RGB, runs TATR
Napi::Value DetectTableFromPage(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto buf = info[0].As<Napi::Buffer<uint8_t>>();
    int pageW = info[1].As<Napi::Number>().Int32Value();
    int pageH = info[2].As<Napi::Number>().Int32Value();
    float bx1 = info[3].As<Napi::Number>().FloatValue();
    float by1 = info[4].As<Napi::Number>().FloatValue();
    float bx2 = info[5].As<Napi::Number>().FloatValue();
    float by2 = info[6].As<Napi::Number>().FloatValue();

    int cx = std::max(0, std::min(static_cast<int>(std::round(bx1)), pageW - 1));
    int cy = std::max(0, std::min(static_cast<int>(std::round(by1)), pageH - 1));
    int cw = std::max(1, std::min(static_cast<int>(std::round(bx2 - bx1)), pageW - cx));
    int ch = std::max(1, std::min(static_cast<int>(std::round(by2 - by1)), pageH - cy));

    std::vector<uint8_t> cropPixels;
    crop_rgb(buf.Data(), pageW, pageH, cx, cy, cw, ch, cropPixels);
    if (cropPixels.empty()) {
        Napi::Error::New(env, "Table crop is empty").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    auto* worker = new TableStructureWorker(env, std::move(cropPixels), cw, ch,
                                            static_cast<float>(cw), static_cast<float>(ch),
                                            static_cast<float>(cx), static_cast<float>(cy));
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

// ── stb_image_write to memory callback ──

struct PngWriteCtx { std::vector<uint8_t> data; };
static void png_write_cb(void* ctx, void* data, int size) {
    auto* c = static_cast<PngWriteCtx*>(ctx);
    auto* p = static_cast<uint8_t*>(data);
    c->data.insert(c->data.end(), p, p + size);
}

// ═══════════════════════════════════════════════════════════════
//  Image operations (stb_image)
// ═══════════════════════════════════════════════════════════════

// cropAndSavePng(rgbBuffer, pageW, pageH, x1, y1, x2, y2, filePath) — crop from RGB, save PNG
Napi::Value CropAndSavePng(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto buf = info[0].As<Napi::Buffer<uint8_t>>();
    int pageW = info[1].As<Napi::Number>().Int32Value();
    int pageH = info[2].As<Napi::Number>().Int32Value();
    int bx1 = info[3].As<Napi::Number>().Int32Value();
    int by1 = info[4].As<Napi::Number>().Int32Value();
    int bx2 = info[5].As<Napi::Number>().Int32Value();
    int by2 = info[6].As<Napi::Number>().Int32Value();
    std::string filePath = info[7].As<Napi::String>().Utf8Value();

    int cx = std::max(0, std::min(bx1, pageW - 1));
    int cy = std::max(0, std::min(by1, pageH - 1));
    int cw = std::max(1, std::min(bx2 - cx, pageW - cx));
    int ch = std::max(1, std::min(by2 - cy, pageH - cy));

    std::vector<uint8_t> cropPixels;
    crop_rgb(buf.Data(), pageW, pageH, cx, cy, cw, ch, cropPixels);
    if (cropPixels.empty()) {
        return Napi::Boolean::New(env, false);
    }

    int ok = stbi_write_png(filePath.c_str(), cw, ch, 3, cropPixels.data(), cw * 3);
    return Napi::Boolean::New(env, ok != 0);
}

// decodePng(pngBuffer) → { rgbBuffer, width, height } — sync
Napi::Value DecodePng(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto buf = info[0].As<Napi::Buffer<uint8_t>>();

    DecodedImage img;
    if (!decode_png(buf.Data(), buf.Length(), img)) {
        Napi::Error::New(env, "Failed to decode PNG").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    Napi::Object result = Napi::Object::New(env);
    auto rgbBuf = Napi::Buffer<uint8_t>::Copy(env, img.rgb.data(), img.rgb.size());
    result.Set("rgbBuffer", rgbBuf);
    result.Set("width", img.width);
    result.Set("height", img.height);
    return result;
}

// cropRotateRgb(rgbBuffer, pageW, pageH, x1, y1, x2, y2, rotateCW) → { rgbBuffer, width, height }
Napi::Value CropRotateRgb(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto buf = info[0].As<Napi::Buffer<uint8_t>>();
    int pageW = info[1].As<Napi::Number>().Int32Value();
    int pageH = info[2].As<Napi::Number>().Int32Value();
    int bx1 = info[3].As<Napi::Number>().Int32Value();
    int by1 = info[4].As<Napi::Number>().Int32Value();
    int bx2 = info[5].As<Napi::Number>().Int32Value();
    int by2 = info[6].As<Napi::Number>().Int32Value();
    int rotate = info[7].As<Napi::Number>().Int32Value();

    int cx = std::max(0, std::min(bx1, pageW - 1));
    int cy = std::max(0, std::min(by1, pageH - 1));
    int cw = std::max(1, std::min(bx2 - cx, pageW - cx));
    int ch = std::max(1, std::min(by2 - cy, pageH - cy));

    std::vector<uint8_t> cropPixels;
    crop_rgb(buf.Data(), pageW, pageH, cx, cy, cw, ch, cropPixels);

    int outW = cw, outH = ch;
    std::vector<uint8_t> rotated;

    if (rotate == 90) {
        rotate90cw_rgb(cropPixels.data(), cw, ch, rotated);
        outW = ch; outH = cw;
    } else if (rotate != 0) {
        Napi::Error::New(env, "cropRotateRgb: only 0 and 90 degree rotation supported").ThrowAsJavaScriptException();
        return env.Undefined();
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

static fz_context* g_fz_ctx = nullptr;
static fz_document* g_cached_doc = nullptr;
static std::string g_cached_doc_path;

static void ensure_fz_ctx() {
    if (!g_fz_ctx) {
        g_fz_ctx = fz_new_context(nullptr, nullptr, FZ_STORE_DEFAULT);
        fz_register_document_handlers(g_fz_ctx);
    }
}

static void cleanup_mupdf_cache() {
    if (g_cached_doc && g_fz_ctx) { fz_drop_document(g_fz_ctx, g_cached_doc); g_cached_doc = nullptr; }
    g_cached_doc_path.clear();
    if (g_fz_ctx) { fz_drop_context(g_fz_ctx); g_fz_ctx = nullptr; }
}

static fz_document* get_document(const std::string& path) {
    if (g_cached_doc && g_cached_doc_path == path) return g_cached_doc;
    if (g_cached_doc) { fz_drop_document(g_fz_ctx, g_cached_doc); g_cached_doc = nullptr; }
    g_cached_doc = fz_open_document(g_fz_ctx, path.c_str());
    g_cached_doc_path = path;
    return g_cached_doc;
}

// getPageCount(pdfPath) → number
Napi::Value GetPageCount(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = info[0].As<Napi::String>().Utf8Value();

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();
    int count = 0;
    fz_try(g_fz_ctx) {
        fz_document* doc = get_document(pdfPath);
        count = fz_count_pages(g_fz_ctx, doc);
    }
    fz_catch(g_fz_ctx) {
        Napi::Error::New(env, std::string("MuPDF error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    return Napi::Number::New(env, count);
}

// extractPage(pdfPath, pageNum, zoom) → { pngBuffer, width, height, textLines, blocks }
Napi::Value ExtractPage(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = info[0].As<Napi::String>().Utf8Value();
    int pageNum = info[1].As<Napi::Number>().Int32Value();
    float zoom = info[2].As<Napi::Number>().FloatValue();

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();

    fz_page* page = nullptr;
    fz_pixmap* pix = nullptr;
    fz_stext_page* tp = nullptr;

    Napi::Object result = Napi::Object::New(env);

    fz_try(g_fz_ctx) {
        fz_document* doc = get_document(pdfPath);
        page = fz_load_page(g_fz_ctx, doc, pageNum);

        // Render to pixmap (RGB, no alpha)
        fz_matrix ctm = fz_scale(zoom, zoom);
        fz_colorspace* cs = fz_device_rgb(g_fz_ctx);
        pix = fz_new_pixmap_from_page(g_fz_ctx, page, ctm, cs, 0);
        int w = fz_pixmap_width(g_fz_ctx, pix);
        int h = fz_pixmap_height(g_fz_ctx, pix);
        int stride = fz_pixmap_stride(g_fz_ctx, pix);
        const unsigned char* samples = fz_pixmap_samples(g_fz_ctx, pix);

        // Copy pixmap to contiguous RGB buffer (pixmap stride may differ from w*3)
        size_t rgbBytes = static_cast<size_t>(w) * h * 3;
        auto* rgbOwned = static_cast<uint8_t*>(std::malloc(rgbBytes));
        for (int y = 0; y < h; y++) {
            std::memcpy(rgbOwned + static_cast<size_t>(y) * w * 3,
                        samples + static_cast<size_t>(y) * stride, w * 3);
        }
        auto rgbBuf = Napi::Buffer<uint8_t>::New(
            env, rgbOwned, rgbBytes, [](Napi::Env, uint8_t* p) { std::free(p); });
        result.Set("rgbBuffer", rgbBuf);
        result.Set("width", w);
        result.Set("height", h);

        // Extract structured text
        fz_stext_options opts;
        memset(&opts, 0, sizeof(opts));
        opts.flags = FZ_STEXT_PRESERVE_WHITESPACE;
        tp = fz_new_stext_page_from_page(g_fz_ctx, page, &opts);

        // Page dimensions in PDF units (unzoomed)
        fz_rect pageBounds = fz_bound_page(g_fz_ctx, page);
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
            auto pos = s.find_first_of("-,+");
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
                std::string text;
                for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                    char buf[4];
                    int n = fz_runetochar(buf, ch->c);
                    text.append(buf, n);
                }
                size_t start = text.find_first_not_of(" \t\r\n");
                if (start == std::string::npos) continue;
                size_t end = text.find_last_not_of(" \t\r\n");
                text = text.substr(start, end - start + 1);
                if (text.empty()) continue;

                fz_rect bbox = fz_empty_rect;
                for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                    bbox = fz_union_rect(bbox, fz_rect_from_quad(ch->quad));
                }
                blockBbox = fz_union_rect(blockBbox, bbox);

                // Flat textLine (PDF coords, x/y/w/h format)
                Napi::Object flatLine = Napi::Object::New(env);
                flatLine.Set("text", text);
                flatLine.Set("x", bbox.x0);
                flatLine.Set("y", bbox.y0);
                flatLine.Set("w", bbox.x1 - bbox.x0);
                flatLine.Set("h", bbox.y1 - bbox.y0);
                fz_stext_char* firstCh = line->first_char;
                if (firstCh && firstCh->font) flatLine.Set("font", makeFontObj(firstCh));
                textLines.Set(lineIdx++, flatLine);

                // Block-grouped line (PDF coords, bbox format)
                Napi::Object blLine = Napi::Object::New(env);
                blLine.Set("text", text);
                Napi::Object lbbox = Napi::Object::New(env);
                lbbox.Set("x1", bbox.x0); lbbox.Set("y1", bbox.y0);
                lbbox.Set("x2", bbox.x1); lbbox.Set("y2", bbox.y1);
                blLine.Set("bbox", lbbox);
                if (firstCh && firstCh->font) blLine.Set("font", makeFontObj(firstCh));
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
    }
    fz_always(g_fz_ctx) {
        if (tp) fz_drop_stext_page(g_fz_ctx, tp);
        if (pix) fz_drop_pixmap(g_fz_ctx, pix);
        if (page) fz_drop_page(g_fz_ctx, page);
    }
    fz_catch(g_fz_ctx) {
        Napi::Error::New(env, std::string("MuPDF error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
        return env.Undefined();
    }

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
    Napi::Object result = Napi::Object::New(env);
    result.Set("vulkanGpuCount", ncnn::get_gpu_count());
    return result;
}

// extractImages(pdfPath, pageNum, outDir, prefix, minDim, jpegQuality)
// → [{ filePath, width, height, bbox: {x1,y1,x2,y2} }]
// Extracts embedded images from PDF page, renders to JPEG, saves to outDir.
Napi::Value ExtractImages(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = info[0].As<Napi::String>().Utf8Value();
    int pageNum = info[1].As<Napi::Number>().Int32Value();
    std::string outDir = info[2].As<Napi::String>().Utf8Value();
    std::string prefix = info[3].As<Napi::String>().Utf8Value();
    int minDim = info[4].As<Napi::Number>().Int32Value();
    int jpegQuality = info.Length() > 5 ? info[5].As<Napi::Number>().Int32Value() : 85;

    std::lock_guard<std::mutex> lock(g_fz_mutex);
    ensure_fz_ctx();

    fz_page* page = nullptr;
    fz_stext_page* tp = nullptr;
    Napi::Array result = Napi::Array::New(env);

    fz_try(g_fz_ctx) {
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
            fz_image* img = block->u.i.image;
            if (!img || img->w < minDim || img->h < minDim) continue;

            // Render image to pixmap (handles all formats: flate, jpeg, jbig2, etc.)
            fz_pixmap* pix = fz_get_pixmap_from_image(g_fz_ctx, img, nullptr, nullptr, nullptr, nullptr);
            if (!pix) continue;

            int w = fz_pixmap_width(g_fz_ctx, pix);
            int h = fz_pixmap_height(g_fz_ctx, pix);

            // Convert to RGB if needed (some images are CMYK or grayscale)
            fz_pixmap* rgbPix = nullptr;
            if (pix->n != 3 || pix->alpha) {
                fz_colorspace* cs = fz_device_rgb(g_fz_ctx);
                rgbPix = fz_convert_pixmap(g_fz_ctx, pix, cs, nullptr, nullptr, fz_default_color_params, 0);
                fz_drop_pixmap(g_fz_ctx, pix);
                pix = rgbPix;
                w = fz_pixmap_width(g_fz_ctx, pix);
                h = fz_pixmap_height(g_fz_ctx, pix);
            }

            // Encode as JPEG using stb_image_write
            unsigned char* samples = fz_pixmap_samples(g_fz_ctx, pix);
            int stride = fz_pixmap_stride(g_fz_ctx, pix);

            // Copy to contiguous RGB if stride != w*3
            std::vector<uint8_t> contiguous;
            const uint8_t* writeData = samples;
            if (stride != w * 3) {
                contiguous.resize(w * h * 3);
                for (int y = 0; y < h; y++)
                    memcpy(&contiguous[y * w * 3], samples + y * stride, w * 3);
                writeData = contiguous.data();
            }

            std::string filename = prefix + "_p" + std::to_string(pageNum) + "_" + std::to_string(imgIdx) + ".jpg";
            std::string filePath = outDir + "/" + filename;
            int ok = stbi_write_jpg(filePath.c_str(), w, h, 3, writeData, jpegQuality);
            fz_drop_pixmap(g_fz_ctx, pix);

            if (ok) {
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
                imgIdx++;
            }
        }
    }
    fz_always(g_fz_ctx) {
        if (tp) fz_drop_stext_page(g_fz_ctx, tp);
        if (page) fz_drop_page(g_fz_ctx, page);
    }
    fz_catch(g_fz_ctx) {
        Napi::Error::New(env, std::string("MuPDF image extraction error: ") + fz_caught_message(g_fz_ctx)).ThrowAsJavaScriptException();
    }
    return result;
}

static void cleanup_hook(void*) { cleanup_globals(); }

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    napi_add_env_cleanup_hook(env, cleanup_hook, nullptr);
    exports.Set("initLayout", Napi::Function::New(env, InitLayout));
    exports.Set("initTatr", Napi::Function::New(env, InitTatr));
    exports.Set("detectLayout", Napi::Function::New(env, DetectLayout));
    exports.Set("detectTableFromPage", Napi::Function::New(env, DetectTableFromPage));
    exports.Set("cropAndSavePng", Napi::Function::New(env, CropAndSavePng));
    exports.Set("cropRotateRgb", Napi::Function::New(env, CropRotateRgb));
    exports.Set("getPageCount", Napi::Function::New(env, GetPageCount));
    exports.Set("extractPage", Napi::Function::New(env, ExtractPage));
    exports.Set("extractImages", Napi::Function::New(env, ExtractImages));
    exports.Set("dispose", Napi::Function::New(env, Dispose));
    exports.Set("getGpuInfo", Napi::Function::New(env, GetGpuInfo));
    return exports;
}

NODE_API_MODULE(citemine_native, Init)
