// Table Transformer (TATR) structure recognition on NCNN, with Vulkan when a GPU is present.
#include <napi.h>
#include <ncnn/net.h>
#include <ncnn/mat.h>
#include <ncnn/gpu.h>
#include <ncnn/cpu.h>
#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
#include "api.h"
#include "image_ops.h"
#include "native_validation.h"
#include "utf8_path.h"

static const float IMAGENET_MEAN[] = {0.485f, 0.456f, 0.406f};
static const float IMAGENET_STD[]  = {0.229f, 0.224f, 0.225f};
static const int   TATR_NUM_QUERIES = 125;
static const int   TATR_NUM_CLASSES = 7;

// Raw pointer — no static destructor; released by release_tatr().
static ncnn::Net* g_tatr_net = nullptr;
static bool g_gpu_instance_created = false;
// g_tatr_mutex guards the net pointer and generation (held briefly, also on the JS thread);
// g_tatr_run_mutex is held for a whole inference. Lock order: run, then state.
static std::mutex g_tatr_mutex;
static std::mutex g_tatr_run_mutex;
static uint64_t g_tatr_generation = 0;

Napi::Value InitTatr(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string paramPath = string_arg(info, 0);
    std::string binPath = string_arg(info, 1);
    bool useVulkan = bool_arg(info, 2, false);
    std::lock_guard<std::mutex> run(g_tatr_run_mutex);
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

#ifdef _WIN32
    // ncnn's const char* overloads open with fopen, which reads the path in the system code page.
    const std::wstring paramFile = utf8_to_wstring(paramPath), binFile = utf8_to_wstring(binPath);
#else
    const std::string &paramFile = paramPath, &binFile = binPath;
#endif
    int ret = newNet->load_param(paramFile.c_str());
    if (ret != 0) {
        Napi::Error::New(env, "Failed to load TATR param: " + paramPath).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    ret = newNet->load_model(binFile.c_str());
    if (ret != 0) {
        Napi::Error::New(env, "Failed to load TATR model: " + binPath).ThrowAsJavaScriptException();
        return env.Undefined();
    }

    delete g_tatr_net;
    g_tatr_net = newNet.release();
    ++g_tatr_generation;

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
        ncnn::Net* net = nullptr;
        {
            std::lock_guard<std::mutex> state(g_tatr_mutex);
            if (!g_tatr_net || generation_ != g_tatr_generation)
                throw std::runtime_error("TATR model not initialized, replaced or disposed");
            net = g_tatr_net;
        }
        crash_breadcrumb("docext.table", std::string("TATR on ") + (net->opt.use_vulkan_compute ? "Vulkan" : "CPU") +
                                             ", crop " + std::to_string(width_) + "x" + std::to_string(height_));
        const int MODEL_SIZE = 800;

        // NCNN SIMD-optimized resize + pixel conversion in one step
        ncnn::Mat in = ncnn::Mat::from_pixels_resize(
            pixels_.data(), ncnn::Mat::PIXEL_RGB, width_, height_, MODEL_SIZE, MODEL_SIZE);
        if (in.empty()) throw std::runtime_error("TATR image resize failed");
        const float mean_vals[] = {IMAGENET_MEAN[0] * 255.0f, IMAGENET_MEAN[1] * 255.0f, IMAGENET_MEAN[2] * 255.0f};
        const float norm_vals[] = {1.0f / (IMAGENET_STD[0] * 255.0f), 1.0f / (IMAGENET_STD[1] * 255.0f), 1.0f / (IMAGENET_STD[2] * 255.0f)};
        in.substract_mean_normalize(mean_vals, norm_vals);

        ncnn::Mat logits_mat, boxes_mat;
        ncnn::Extractor ex = net->create_extractor();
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

/**
 * The CPU features this process can use and the Vulkan devices NCNN sees: name, vendor and device
 * IDs, driver and API versions, kind; and the backend the table model runs on (null before initTatr).
 */
void describe_cpu_and_gpus(Napi::Object& out) {
    Napi::Env env = out.Env();
    Napi::Object cpu = Napi::Object::New(env);
    cpu.Set("count", ncnn::get_cpu_count());
    cpu.Set("bigCount", ncnn::get_big_cpu_count());
#if defined(__x86_64__) || defined(_M_X64) || defined(__i386__) || defined(_M_IX86)
    cpu.Set("avx", ncnn::cpu_support_x86_avx() != 0);
    cpu.Set("fma", ncnn::cpu_support_x86_fma() != 0);
    cpu.Set("f16c", ncnn::cpu_support_x86_f16c() != 0);
    cpu.Set("avx2", ncnn::cpu_support_x86_avx2() != 0);
    cpu.Set("avxVnni", ncnn::cpu_support_x86_avx_vnni() != 0);
    cpu.Set("avx512", ncnn::cpu_support_x86_avx512() != 0);
    cpu.Set("avx512Vnni", ncnn::cpu_support_x86_avx512_vnni() != 0);
#else
    cpu.Set("neon", ncnn::cpu_support_arm_neon() != 0);
    cpu.Set("asimdhp", ncnn::cpu_support_arm_asimdhp() != 0);
    cpu.Set("asimddp", ncnn::cpu_support_arm_asimddp() != 0);
    cpu.Set("i8mm", ncnn::cpu_support_arm_i8mm() != 0);
    cpu.Set("bf16", ncnn::cpu_support_arm_bf16() != 0);
#endif
    out.Set("cpu", cpu);

    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    g_gpu_instance_created = true;
    const int count = ncnn::get_gpu_count();
    Napi::Array gpus = Napi::Array::New(env, count);
    for (int i = 0; i < count; ++i) {
        const ncnn::GpuInfo& gpu = ncnn::get_gpu_info(i);
        Napi::Object item = Napi::Object::New(env);
        item.Set("name", gpu.device_name());
        item.Set("vendorId", gpu.vendor_id());
        item.Set("deviceId", gpu.device_id());
        item.Set("driverVersion", gpu.driver_version());
        item.Set("apiVersion", gpu.api_version());
        // ncnn: 0 discrete, 1 integrated, 2 virtual, 3 cpu (software).
        item.Set("type", gpu.type());
        gpus.Set(i, item);
    }
    out.Set("gpus", gpus);
    out.Set("tableBackend",
            g_tatr_net == nullptr ? env.Null()
                                  : Napi::String::New(env, g_tatr_net->opt.use_vulkan_compute ? "Vulkan" : "CPU"));
}

Napi::Value GetGpuInfo(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    Napi::Object result = Napi::Object::New(env);
    g_gpu_instance_created = true;
    result.Set("vulkanGpuCount", ncnn::get_gpu_count());
    return result;
}

void release_tatr() {
    std::lock_guard<std::mutex> run(g_tatr_run_mutex);
    std::lock_guard<std::mutex> lock(g_tatr_mutex);
    ++g_tatr_generation;
    delete g_tatr_net; g_tatr_net = nullptr;
    if (g_gpu_instance_created) {
        ncnn::destroy_gpu_instance();
        g_gpu_instance_created = false;
    }
}
