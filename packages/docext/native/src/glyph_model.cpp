#ifdef _WIN32
  #define NOMINMAX
  #define WIN32_LEAN_AND_MEAN
  #include <windows.h>
#endif
#define ORT_API_MANUAL_INIT
#include <onnxruntime_cxx_api.h>

#include "glyph_model.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>
#include "ort_runtime.h"

namespace glyph {
namespace {

constexpr int kSize = 40;       // 40 px/em
constexpr int kCanvas = 48;     // 48x48 em-anchored canvas
constexpr int kX0 = -6;
constexpr int kY0 = -36;
constexpr int kGrid = 32;       // 32x32 bbox-normalized shape

static std::unique_ptr<Ort::Session> g_session;
static std::vector<std::string> g_classes;
static float g_threshold = 1.0f;  // both come with the model's class file (initGlyphModel)
static float g_temperature = 1.0f;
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
    if (classes.empty()) throw std::invalid_argument("initGlyphModel: the class list is empty");
    if (!(threshold > 0.0f && threshold <= 1.0f) || !(temperature > 0.0f))
        throw std::invalid_argument("initGlyphModel: threshold must be in (0, 1] and temperature positive");
    Ort::Env* env = shared_ort_env();
    if (!env) throw std::runtime_error("initGlyphModel: call initLayout first, it loads ONNX Runtime");

    Ort::SessionOptions opts;
    opts.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
    opts.SetIntraOpNumThreads(2);
#ifdef _WIN32
    auto session = std::make_unique<Ort::Session>(*env, utf8_to_wstring(modelPath).c_str(), opts);
#else
    auto session = std::make_unique<Ort::Session>(*env, modelPath.c_str(), opts);
#endif
    // The logits are read as one row of classes.size() per glyph: a class list from another model
    // would read past the row.
    const std::vector<int64_t> shape = session->GetOutputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape();
    if (shape.size() != 2 || shape[1] != static_cast<int64_t>(classes.size()))
        throw std::invalid_argument("initGlyphModel: the model's output does not match " + std::to_string(classes.size()) + " classes");

    std::lock_guard<std::mutex> lock(g_model_mutex);
    g_session = std::move(session);
    g_classes = classes;
    g_threshold = threshold;
    g_temperature = temperature;
}

void release_glyph_model() {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    g_session.reset();
    g_classes.clear();
}

bool glyph_model_active() {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    return g_session != nullptr;
}

float glyph_model_threshold() {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    return g_threshold;
}

std::vector<ModelPrediction> predict_glyph_batch(fz_context* ctx, const std::vector<std::pair<fz_font*, int>>& targets) {
    std::lock_guard<std::mutex> lock(g_model_mutex);
    std::vector<ModelPrediction> results(targets.size());
    if (!g_session || targets.empty()) return results;

    std::vector<float> em, shape, geo;
    std::vector<size_t> rows;  // index into targets of each glyph that drew ink
    for (size_t i = 0; i < targets.size(); ++i) {
        FeatureMaps feat = extract_features(ctx, targets[i].first, targets[i].second);
        if (!feat.valid) continue;
        rows.push_back(i);
        em.insert(em.end(), feat.em.begin(), feat.em.end());
        shape.insert(shape.end(), feat.shape.begin(), feat.shape.end());
        geo.insert(geo.end(), feat.geo.begin(), feat.geo.end());
    }
    if (rows.empty()) return results;

    const int64_t count = static_cast<int64_t>(rows.size());
    const size_t numClasses = g_classes.size();
    Ort::MemoryInfo memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const std::array<int64_t, 4> emDims = {count, 1, kCanvas, kCanvas};
    const std::array<int64_t, 4> shapeDims = {count, 1, kGrid, kGrid};
    const std::array<int64_t, 2> geoDims = {count, 5};
    std::array<Ort::Value, 3> inputs = {
        Ort::Value::CreateTensor<float>(memory, em.data(), em.size(), emDims.data(), emDims.size()),
        Ort::Value::CreateTensor<float>(memory, shape.data(), shape.size(), shapeDims.data(), shapeDims.size()),
        Ort::Value::CreateTensor<float>(memory, geo.data(), geo.size(), geoDims.data(), geoDims.size()),
    };
    const char* inputNames[] = {"em", "shape", "geo"};
    const char* outputNames[] = {"logits"};
    // A failed run throws; the page fails with the reason instead of passing as "nothing recognised".
    auto outputs = g_session->Run(Ort::RunOptions{nullptr}, inputNames, inputs.data(), inputs.size(), outputNames, 1);
    const std::vector<int64_t> outShape = outputs.at(0).GetTensorTypeAndShapeInfo().GetShape();
    if (outShape.size() != 2 || outShape[0] != count || outShape[1] != static_cast<int64_t>(numClasses))
        throw std::runtime_error("glyph model returned logits of an unexpected shape");
    const float* logits = outputs[0].GetTensorData<float>();

    for (size_t v = 0; v < rows.size(); ++v) {
        const float* row = logits + v * numClasses;
        // Calibrated softmax; the largest logit is subtracted first so the exponentials stay finite.
        float top = row[0];
        for (size_t c = 1; c < numClasses; ++c) top = std::max(top, row[c]);
        double sum = 0.0;
        size_t best = 0, second = numClasses;  // numClasses: none yet
        for (size_t c = 0; c < numClasses; ++c) {
            sum += std::exp((row[c] - top) / g_temperature);
            if (c == 0) continue;
            if (row[c] > row[best]) {
                second = best;
                best = c;
            } else if (second == numClasses || row[c] > row[second]) {
                second = c;
            }
        }
        ModelPrediction& result = results[rows[v]];
        result.text = g_classes[best];
        result.confidence = static_cast<float>(1.0 / sum);  // exp(0) / sum
        if (second < numClasses) {
            result.runnerUp = g_classes[second];
            result.runnerUpConfidence = static_cast<float>(std::exp((row[second] - top) / g_temperature) / sum);
        }
    }
    return results;
}

}  // namespace glyph
