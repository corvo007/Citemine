#ifdef _WIN32
  #define NOMINMAX
  #define WIN32_LEAN_AND_MEAN
  #include <windows.h>
#endif
#define ORT_API_MANUAL_INIT
#include <onnxruntime_cxx_api.h>

#include "glyph_model.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <mutex>
#include <vector>

namespace glyph {
namespace {

constexpr int kSize = 40;       // 40 px/em
constexpr int kCanvas = 48;     // 48x48 em-anchored canvas
constexpr int kX0 = -6;
constexpr int kY0 = -36;
constexpr int kGrid = 32;       // 32x32 bbox-normalized shape

static Ort::Env* g_ort_env = nullptr;
static Ort::Session* g_session = nullptr;
static std::vector<std::string> g_classes;
static float g_threshold = 0.825f;
static float g_temperature = 0.83405f;
static std::mutex g_model_mutex;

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

struct FeatureMaps {
    std::vector<float> em;     // 48 * 48
    std::vector<float> shape;  // 32 * 32
    std::vector<float> geo;    // 5
    bool valid = false;
};

FeatureMaps extract_features(fz_context* ctx, fz_font* font, int gid) {
    FeatureMaps feat;
    feat.em.assign(kCanvas * kCanvas, 0.0f);
    feat.shape.assign(kGrid * kGrid, 0.0f);
    feat.geo.assign(5, 0.0f);

    fz_matrix trm = fz_make_matrix(static_cast<float>(kSize), 0, 0, -static_cast<float>(kSize), 0, 0);
    fz_pixmap* pix = nullptr;
    fz_var(pix);
    fz_try(ctx) {
        pix = fz_render_glyph_pixmap(ctx, font, gid, &trm, nullptr, 8);
    }
    fz_catch(ctx) {
        pix = nullptr;
    }
    if (!pix) return feat;

    int w = fz_pixmap_width(ctx, pix);
    int h = fz_pixmap_height(ctx, pix);
    int stride = fz_pixmap_stride(ctx, pix);
    int n = fz_pixmap_components(ctx, pix);
    int left = fz_pixmap_x(ctx, pix);
    int top = fz_pixmap_y(ctx, pix);
    const unsigned char* samples = fz_pixmap_samples(ctx, pix);

    auto ink = [&](int x, int y) -> unsigned char {
        return samples[y * stride + x * n + n - 1];
    };

    // 1. Geometry: [left/40, top/40, (top+h)/40, w/40, h/40]
    feat.geo[0] = static_cast<float>(left) / kSize;
    feat.geo[1] = static_cast<float>(top) / kSize;
    feat.geo[2] = static_cast<float>(top + h) / kSize;
    feat.geo[3] = static_cast<float>(w) / kSize;
    feat.geo[4] = static_cast<float>(h) / kSize;

    // 2. EM Canvas (48x48)
    int x_off = left - kX0;
    int y_off = top - kY0;
    int sx0 = std::max(0, -x_off);
    int sy0 = std::max(0, -y_off);
    int dx0 = std::max(0, x_off);
    int dy0 = std::max(0, y_off);
    int cw = std::min(w - sx0, kCanvas - dx0);
    int ch = std::min(h - sy0, kCanvas - dy0);
    if (cw > 0 && ch > 0) {
        for (int dy = 0; dy < ch; ++dy) {
            for (int dx = 0; dx < cw; ++dx) {
                feat.em[(dy0 + dy) * kCanvas + (dx0 + dx)] =
                    static_cast<float>(ink(sx0 + dx, sy0 + dy)) / 255.0f;
            }
        }
    }

    // 3. Shape (32x32, bbox-normalized, 3x3 blurred, mean-centered, normalized, * 10)
    int x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (int y = 0; y < h; ++y) {
        for (int x = 0; x < w; ++x) {
            if (ink(x, y) > 40) {
                x0 = std::min(x0, x);
                y0 = std::min(y0, y);
                x1 = std::max(x1, x);
                y1 = std::max(y1, y);
            }
        }
    }

    if (x1 >= 0) {
        float scale = (kGrid - 4) / static_cast<float>(std::max(x1 - x0 + 1, y1 - y0 + 1));
        float off_x = (kGrid - (x1 - x0 + 1) * scale) / 2.0f;
        float off_y = (kGrid - (y1 - y0 + 1) * scale) / 2.0f;
        std::vector<float> raw(kGrid * kGrid, 0.0f);

        for (int y = y0; y <= y1; ++y) {
            for (int x = x0; x <= x1; ++x) {
                int gx = std::min(kGrid - 1, static_cast<int>(off_x + (x - x0 + 0.5f) * scale));
                int gy = std::min(kGrid - 1, static_cast<int>(off_y + (y - y0 + 0.5f) * scale));
                raw[gy * kGrid + gx] += static_cast<float>(ink(x, y)) / 255.0f;
            }
        }

        // 3x3 box blur (all 9 elements weight 1)
        std::vector<float> blurred(kGrid * kGrid, 0.0f);
        float sum_all = 0.0f;
        for (int y = 0; y < kGrid; ++y) {
            for (int x = 0; x < kGrid; ++x) {
                float sum = 0.0f;
                for (int dy = -1; dy <= 1; ++dy) {
                    for (int dx = -1; dx <= 1; ++dx) {
                        int yy = y + dy, xx = x + dx;
                        if (yy >= 0 && yy < kGrid && xx >= 0 && xx < kGrid) {
                            sum += raw[yy * kGrid + xx];
                        }
                    }
                }
                blurred[y * kGrid + x] = sum;
                sum_all += sum;
            }
        }

        float mean = sum_all / static_cast<float>(kGrid * kGrid);
        float norm_sq = 0.0f;
        for (int i = 0; i < kGrid * kGrid; ++i) {
            blurred[i] -= mean;
            norm_sq += blurred[i] * blurred[i];
        }
        float norm = std::sqrt(norm_sq);
        if (norm > 0.0f) {
            for (int i = 0; i < kGrid * kGrid; ++i) {
                feat.shape[i] = (blurred[i] / norm) * 10.0f;  // multiply by 10 as in train_cnn.py
            }
        }
        feat.valid = true;
    }

    fz_drop_pixmap(ctx, pix);
    return feat;
}

}  // namespace

void init_glyph_model(const std::string& modelPath, const std::vector<std::string>& classes, float threshold, float temperature) {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    try {
        Ort::InitApi();
        if (!g_ort_env) {
            g_ort_env = new Ort::Env(ORT_LOGGING_LEVEL_WARNING, "citemine_glyph");
        }
        Ort::SessionOptions opts;
        opts.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
        opts.SetIntraOpNumThreads(2);

        delete g_session;
#ifdef _WIN32
        g_session = new Ort::Session(*g_ort_env, utf8_to_wstring(modelPath).c_str(), opts);
#else
        g_session = new Ort::Session(*g_ort_env, modelPath.c_str(), opts);
#endif
        g_classes = classes;
        g_threshold = threshold > 0.0f ? threshold : 0.825f;
        g_temperature = temperature > 0.0f ? temperature : 0.83405f;
    } catch (const std::exception& e) {
        delete g_session;
        g_session = nullptr;
        std::fprintf(stderr, "init_glyph_model failed: %s\n", e.what());
    }
}

void release_glyph_model() {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    delete g_session;
    g_session = nullptr;
    g_classes.clear();
}

bool glyph_model_active() {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    return g_session != nullptr && !g_classes.empty();
}

float glyph_model_threshold() {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    return g_threshold;
}

std::vector<ModelPrediction> predict_glyph_batch(fz_context* ctx, const std::vector<std::pair<fz_font*, int>>& targets) {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    if (!g_session || g_classes.empty() || targets.empty()) {
        return std::vector<ModelPrediction>(targets.size());
    }

    const size_t batchSize = targets.size();
    std::vector<ModelPrediction> results(batchSize);

    // Extract features for each target
    std::vector<float> batch_em;
    std::vector<float> batch_shape;
    std::vector<float> batch_geo;
    batch_em.reserve(batchSize * kCanvas * kCanvas);
    batch_shape.reserve(batchSize * kGrid * kGrid);
    batch_geo.reserve(batchSize * 5);

    std::vector<size_t> validIndices;
    validIndices.reserve(batchSize);

    for (size_t i = 0; i < batchSize; ++i) {
        FeatureMaps feat = extract_features(ctx, targets[i].first, targets[i].second);
        if (feat.valid) {
            validIndices.push_back(i);
            batch_em.insert(batch_em.end(), feat.em.begin(), feat.em.end());
            batch_shape.insert(batch_shape.end(), feat.shape.begin(), feat.shape.end());
            batch_geo.insert(batch_geo.end(), feat.geo.begin(), feat.geo.end());
        }
    }

    if (validIndices.empty()) {
        return results;
    }

    const size_t numValid = validIndices.size();
    Ort::MemoryInfo memInfo = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

    std::array<int64_t, 4> emDims = {static_cast<int64_t>(numValid), 1, kCanvas, kCanvas};
    Ort::Value emTensor = Ort::Value::CreateTensor<float>(
        memInfo, batch_em.data(), batch_em.size(), emDims.data(), emDims.size());

    std::array<int64_t, 4> shapeDims = {static_cast<int64_t>(numValid), 1, kGrid, kGrid};
    Ort::Value shapeTensor = Ort::Value::CreateTensor<float>(
        memInfo, batch_shape.data(), batch_shape.size(), shapeDims.data(), shapeDims.size());

    std::array<int64_t, 2> geoDims = {static_cast<int64_t>(numValid), 5};
    Ort::Value geoTensor = Ort::Value::CreateTensor<float>(
        memInfo, batch_geo.data(), batch_geo.size(), geoDims.data(), geoDims.size());

    const char* inputNames[] = {"em", "shape", "geo"};
    Ort::Value inputTensors[] = {std::move(emTensor), std::move(shapeTensor), std::move(geoTensor)};
    const char* outputNames[] = {"logits"};

    try {
        auto outputTensors = g_session->Run(
            Ort::RunOptions{nullptr}, inputNames, inputTensors, 3, outputNames, 1);

        if (outputTensors.empty()) return results;

        const float* logits = outputTensors[0].GetTensorMutableData<float>();
        const size_t numClasses = g_classes.size();

        for (size_t v = 0; v < numValid; ++v) {
            const float* sampleLogits = logits + v * numClasses;

            // Find max logit scaled by temperature for numerical stability
            float maxVal = -1e9f;
            for (size_t c = 0; c < numClasses; ++c) {
                float val = sampleLogits[c] / g_temperature;
                if (val > maxVal) maxVal = val;
            }

            float sumExp = 0.0f;
            for (size_t c = 0; c < numClasses; ++c) {
                float expVal = std::exp((sampleLogits[c] / g_temperature) - maxVal);
                sumExp += expVal;
            }

            int top1 = -1, top2 = -1;
            float p1 = -1.0f, p2 = -1.0f;
            if (sumExp > 0.0f) {
                for (size_t c = 0; c < numClasses; ++c) {
                    float prob = std::exp((sampleLogits[c] / g_temperature) - maxVal) / sumExp;
                    if (prob > p1) {
                        p2 = p1;
                        top2 = top1;
                        p1 = prob;
                        top1 = static_cast<int>(c);
                    } else if (prob > p2) {
                        p2 = prob;
                        top2 = static_cast<int>(c);
                    }
                }
            }

            float bestProb = p1;
            int bestClass = top1;
            if (top1 >= 0 && top2 >= 0) {
                auto is_case_pair = [](const std::string& c1, const std::string& c2) {
                    if (c1.size() != 1 || c2.size() != 1) return false;
                    char a = c1[0], b = c2[0];
                    if (std::tolower(static_cast<unsigned char>(a)) == std::tolower(static_cast<unsigned char>(b))) return true;
                    if ((a == 'I' || a == 'l') && (b == 'I' || b == 'l')) return true;
                    if ((a == 'O' || a == 'o' || a == '0') && (b == 'O' || b == 'o' || b == '0')) return true;
                    return false;
                };
                if (is_case_pair(g_classes[top1], g_classes[top2])) {
                    float combProb = p1 + p2;
                    if (combProb >= g_threshold && p1 < g_threshold) {
                        bestProb = combProb;
                    }
                }
            }

            size_t origIdx = validIndices[v];
            if (bestClass >= 0 && bestClass < static_cast<int>(numClasses)) {
                results[origIdx].text = g_classes[bestClass];
                results[origIdx].confidence = bestProb;
                results[origIdx].classIndex = bestClass;
            }
        }
    } catch (const std::exception& e) {
        std::fprintf(stderr, "predict_glyph_batch ORT Run failed: %s\n", e.what());
    }

    return results;
}

}  // namespace glyph
