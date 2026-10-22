#include "glyph_shape.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <optional>
#include <tuple>
#include <unordered_map>
#include <vector>

namespace glyphshape {
namespace {

constexpr int kSize = 40;  // pixels per em
constexpr int kGrid = 32;

struct Shape {
    std::array<float, kGrid * kGrid> grid{};  // blurred, mean-centred, unit-length coverage
    float top = 0, bottom = 0;                // em, y down from the baseline
};

std::vector<fz_font*> g_references;
std::unordered_map<int, std::vector<Shape>> g_reference_shapes;
std::map<std::tuple<fz_font*, int, int>, float> g_likeness;

std::optional<Shape> shape_of(fz_context* ctx, fz_font* font, int gid) {
    fz_matrix trm = fz_make_matrix(kSize, 0, 0, -kSize, 0, 0);
    fz_pixmap* pix = nullptr;
    std::optional<Shape> result;
    fz_var(pix);
    fz_try(ctx) {
        pix = fz_render_glyph_pixmap(ctx, font, gid, &trm, nullptr, 8);
        if (pix) {
            int w = fz_pixmap_width(ctx, pix), h = fz_pixmap_height(ctx, pix);
            int stride = fz_pixmap_stride(ctx, pix), n = fz_pixmap_components(ctx, pix);
            const unsigned char* data = fz_pixmap_samples(ctx, pix);
            auto ink = [&](int x, int y) { return data[y * stride + x * n + n - 1]; };
            int x0 = w, y0 = h, x1 = -1, y1 = -1;
            for (int y = 0; y < h; ++y)
                for (int x = 0; x < w; ++x)
                    if (ink(x, y) > 40) { x0 = std::min(x0, x); y0 = std::min(y0, y); x1 = std::max(x1, x); y1 = std::max(y1, y); }
            if (x1 >= 0) {
                Shape shape;
                std::array<float, kGrid * kGrid> raw{};
                float scale = (kGrid - 4) / static_cast<float>(std::max(x1 - x0 + 1, y1 - y0 + 1));
                float offX = (kGrid - (x1 - x0 + 1) * scale) / 2, offY = (kGrid - (y1 - y0 + 1) * scale) / 2;
                for (int y = y0; y <= y1; ++y)
                    for (int x = x0; x <= x1; ++x) {
                        int gx = std::min(kGrid - 1, static_cast<int>(offX + (x - x0 + 0.5f) * scale));
                        int gy = std::min(kGrid - 1, static_cast<int>(offY + (y - y0 + 0.5f) * scale));
                        raw[gy * kGrid + gx] += ink(x, y) / 255.0f;
                    }
                float mean = 0;
                for (int y = 0; y < kGrid; ++y)
                    for (int x = 0; x < kGrid; ++x) {
                        float sum = 0;
                        for (int dy = -1; dy <= 1; ++dy)
                            for (int dx = -1; dx <= 1; ++dx) {
                                int yy = y + dy, xx = x + dx;
                                if (yy >= 0 && yy < kGrid && xx >= 0 && xx < kGrid)
                                    sum += raw[yy * kGrid + xx] * (dx == 0 && dy == 0 ? 2 : 1);
                            }
                        shape.grid[y * kGrid + x] = sum;
                        mean += sum;
                    }
                mean /= kGrid * kGrid;
                float norm = 0;
                for (float& v : shape.grid) { v -= mean; norm += v * v; }
                norm = std::sqrt(norm);
                if (norm > 0) for (float& v : shape.grid) v /= norm;
                shape.top = (fz_pixmap_y(ctx, pix) + y0) / static_cast<float>(kSize);
                shape.bottom = (fz_pixmap_y(ctx, pix) + y1 + 1) / static_cast<float>(kSize);
                result = shape;
            }
        }
    }
    fz_always(ctx) fz_drop_pixmap(ctx, pix);
    fz_catch(ctx) {
        fz_report_error(ctx);
        return std::nullopt;
    }
    return result;
}

const std::vector<Shape>& reference_shapes(fz_context* ctx, int codePoint) {
    auto found = g_reference_shapes.find(codePoint);
    if (found != g_reference_shapes.end()) return found->second;
    if (g_references.empty())
        for (const char* name : {"Times-Roman", "Times-Italic", "Helvetica"}) g_references.push_back(fz_new_base14_font(ctx, name));
    std::vector<Shape> shapes;
    for (fz_font* font : g_references) {
        int gid = fz_encode_character(ctx, font, codePoint);
        if (gid <= 0) continue;
        if (auto shape = shape_of(ctx, font, gid)) shapes.push_back(*shape);
    }
    return g_reference_shapes.emplace(codePoint, std::move(shapes)).first->second;
}

}  // namespace

float likeness(fz_context* ctx, fz_font* font, int gid, int claimed) {
    auto key = std::make_tuple(font, gid, claimed);
    auto cached = g_likeness.find(key);
    if (cached != g_likeness.end()) return cached->second;
    const std::vector<Shape>& references = reference_shapes(ctx, claimed);
    float best = references.empty() ? 1.0f : -2.0f;
    if (!references.empty())
        if (auto shape = shape_of(ctx, font, gid))
            for (const Shape& ref : references) {
                float dot = 0;
                for (int i = 0; i < kGrid * kGrid; ++i) dot += shape->grid[i] * ref.grid[i];
                best = std::max(best, dot - (std::fabs(shape->top - ref.top) + std::fabs(shape->bottom - ref.bottom)) / 2);
            }
    g_likeness.emplace(key, best);
    return best;
}

void reset_document() { g_likeness.clear(); }

void release(fz_context* ctx) {
    g_likeness.clear();
    g_reference_shapes.clear();
    for (fz_font* font : g_references) fz_drop_font(ctx, font);
    g_references.clear();
}

}  // namespace glyphshape
