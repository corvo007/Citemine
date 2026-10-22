#include "glyph_fingerprint.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <initializer_list>
#include <map>
#include <utility>

namespace glyph {
namespace {

std::map<std::pair<fz_font*, int>, std::string> g_fingerprints;

struct Hasher {
    uint64_t h = 1469598103934665603ULL;  // FNV-1a 64
    void byte(uint8_t b) { h = (h ^ b) * 1099511628211ULL; }
    void value(int64_t v) {
        for (int i = 0; i < 8; ++i) byte(static_cast<uint8_t>(v >> (i * 8)));
    }
    void op(char kind, std::initializer_list<float> coordinates) {
        byte(static_cast<uint8_t>(kind));
        for (float c : coordinates) value(std::llround(static_cast<double>(c) * 1000.0));
    }
};

void walk_moveto(fz_context*, void* arg, float x, float y) { static_cast<Hasher*>(arg)->op('M', {x, y}); }
void walk_lineto(fz_context*, void* arg, float x, float y) { static_cast<Hasher*>(arg)->op('L', {x, y}); }
void walk_curveto(fz_context*, void* arg, float x1, float y1, float x2, float y2, float x3, float y3) {
    static_cast<Hasher*>(arg)->op('C', {x1, y1, x2, y2, x3, y3});
}
void walk_closepath(fz_context*, void* arg) { static_cast<Hasher*>(arg)->op('Z', {}); }
void walk_quadto(fz_context*, void* arg, float x1, float y1, float x2, float y2) {
    static_cast<Hasher*>(arg)->op('Q', {x1, y1, x2, y2});
}
void walk_curvetov(fz_context*, void* arg, float x2, float y2, float x3, float y3) {
    static_cast<Hasher*>(arg)->op('V', {x2, y2, x3, y3});
}
void walk_curvetoy(fz_context*, void* arg, float x1, float y1, float x3, float y3) {
    static_cast<Hasher*>(arg)->op('Y', {x1, y1, x3, y3});
}
void walk_rectto(fz_context*, void* arg, float x1, float y1, float x2, float y2) {
    static_cast<Hasher*>(arg)->op('R', {x1, y1, x2, y2});
}

const fz_path_walker kWalker = {
    walk_moveto, walk_lineto, walk_curveto, walk_closepath,
    walk_quadto, walk_curvetov, walk_curvetoy, walk_rectto,
};

std::string compute(fz_context* ctx, fz_font* font, int gid) {
    fz_path* path = nullptr;
    Hasher hasher;
    bool hasOutline = false;
    fz_var(path);
    fz_try(ctx) {
        path = fz_outline_glyph(ctx, font, gid, fz_identity);
        if (path) {
            fz_walk_path(ctx, path, &kWalker, &hasher);
            hasOutline = true;
        }
    }
    fz_always(ctx) fz_drop_path(ctx, path);
    fz_catch(ctx) {
        fz_report_error(ctx);
        fz_warn(ctx, "glyph %d of %s has no readable outline", gid, fz_font_name(ctx, font));
        return "";
    }
    if (!hasOutline) return "";
    char hex[17];
    std::snprintf(hex, sizeof(hex), "%016llx", static_cast<unsigned long long>(hasher.h));
    return hex;
}

}  // namespace

std::string fingerprint(fz_context* ctx, fz_font* font, int gid) {
    auto key = std::make_pair(font, gid);
    auto found = g_fingerprints.find(key);
    if (found != g_fingerprints.end()) return found->second;
    std::string fp = compute(ctx, font, gid);
    fz_keep_font(ctx, font);
    g_fingerprints.emplace(key, fp);
    return fp;
}

void forget_fingerprints(fz_context* ctx) {
    for (auto& entry : g_fingerprints) fz_drop_font(ctx, entry.first.first);
    g_fingerprints.clear();
}

bool draws_nothing(fz_context* ctx, fz_font* font, int gid) {
    fz_path* path = nullptr;
    bool empty = false;
    fz_var(path);
    fz_var(empty);
    fz_try(ctx) {
        path = fz_outline_glyph(ctx, font, gid, fz_identity);
        if (path) empty = fz_is_empty_rect(fz_bound_path(ctx, path, nullptr, fz_identity));
    }
    fz_always(ctx) fz_drop_path(ctx, path);
    fz_catch(ctx) {
        fz_report_error(ctx);
        return false;
    }
    return empty;
}

}  // namespace glyph
