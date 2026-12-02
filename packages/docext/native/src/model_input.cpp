#include "model_input.h"

#include <algorithm>
#include <climits>
#include <cmath>

namespace {

constexpr int COEF_SCALE = 1 << 11;

short saturate_short(float x) {
    return static_cast<short>(std::min(std::max(static_cast<int>(x + (x >= 0.f ? 0.5f : -0.5f)), SHRT_MIN), SHRT_MAX));
}

// Source index and the two fixed-point weights for each destination coordinate.
void axis_weights(int srcSize, int dstSize, std::vector<int>& index, std::vector<short>& weights) {
    const double scale = static_cast<double>(srcSize) / dstSize;
    index.resize(dstSize);
    weights.resize(dstSize * 2);
    for (int d = 0; d < dstSize; ++d) {
        float f = static_cast<float>((d + 0.5) * scale - 0.5);
        int s = static_cast<int>(std::floor(f));
        f -= s;
        if (s < 0) {
            s = 0;
            f = 0.f;
        }
        if (srcSize == 1) {
            s = 0;
            f = 0.f;
        } else if (s >= srcSize - 1) {
            s = srcSize - 2;
            f = 1.f;
        }
        index[d] = s;
        weights[d * 2] = saturate_short((1.f - f) * COEF_SCALE);
        weights[d * 2 + 1] = saturate_short(f * COEF_SCALE);
    }
}

}  // namespace

void resize_rgb_bilinear(const uint8_t* src, int sw, int sh, uint8_t* dst, int dw, int dh) {
    if (sw == dw && sh == dh) {
        std::copy(src, src + static_cast<size_t>(sw) * sh * 3, dst);
        return;
    }
    std::vector<int> xs, ys;
    std::vector<short> alpha, beta;
    axis_weights(sw, dw, xs, alpha);
    axis_weights(sh, dh, ys, beta);
    // Horizontal pass of one source row, as 16-bit intermediates (value * weight >> 4).
    auto horizontal = [&](int sy, std::vector<short>& row) {
        const uint8_t* s = src + static_cast<size_t>(sw) * 3 * sy;
        for (int dx = 0; dx < dw; ++dx) {
            const uint8_t* p = s + xs[dx] * 3;
            const int next = sw > 1 ? 3 : 0;  // a one-pixel row has no right neighbour; its weight is 0
            const short a0 = alpha[dx * 2], a1 = alpha[dx * 2 + 1];
            for (int c = 0; c < 3; ++c) row[dx * 3 + c] = static_cast<short>((p[c] * a0 + p[c + next] * a1) >> 4);
        }
    };
    std::vector<short> row0(static_cast<size_t>(dw) * 3), row1(static_cast<size_t>(dw) * 3);
    int loaded = -2;
    for (int dy = 0; dy < dh; ++dy) {
        const int sy = ys[dy];
        const int below = std::min(sy + 1, sh - 1);  // a one-pixel column has no row below; its weight is 0
        if (sy == loaded + 1) {
            std::swap(row0, row1);
            horizontal(below, row1);
        } else if (sy != loaded) {
            horizontal(sy, row0);
            horizontal(below, row1);
        }
        loaded = sy;
        const short b0 = beta[dy * 2], b1 = beta[dy * 2 + 1];
        uint8_t* d = dst + static_cast<size_t>(dw) * 3 * dy;
        for (int i = 0; i < dw * 3; ++i)
            d[i] = static_cast<uint8_t>(
                (static_cast<short>((b0 * row0[i]) >> 16) + static_cast<short>((b1 * row1[i]) >> 16) + 2) >> 2);
    }
}

std::vector<float> rgb_to_chw(const uint8_t* rgb, int width, int height, int size, const float scale[3],
                              const float bias[3]) {
    const size_t plane = static_cast<size_t>(size) * size;
    std::vector<uint8_t> resized(plane * 3);
    resize_rgb_bilinear(rgb, width, height, resized.data(), size, size);
    std::vector<float> out(plane * 3);
    for (size_t i = 0; i < plane; ++i)
        for (int c = 0; c < 3; ++c) out[c * plane + i] = static_cast<float>(resized[i * 3 + c]) * scale[c] + bias[c];
    return out;
}
