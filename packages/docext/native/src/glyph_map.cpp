#include "glyph_map.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <tuple>

namespace glyphmap {
namespace {

std::unordered_map<std::string, int> g_table;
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

struct Collector {
    fz_device super;
    GlyphUses* uses;
};

void record(fz_context*, fz_device* device, const fz_text* text, fz_matrix ctm) {
    auto* uses = reinterpret_cast<Collector*>(device)->uses;
    for (const fz_text_span* span = text->head; span; span = span->next) {
        for (int i = 0; i < span->len; ++i) {
            const fz_text_item& item = span->items[i];
            if (item.gid < 0) continue;
            GlyphUse& use = (*uses)[{span->font, item.gid}];
            if (use.count++ == 0) {
                use.font = span->font;
                use.gid = item.gid;
                use.code = item.cid;
            }
            use.placements.push_back({fz_transform_point_xy(item.x, item.y, ctm), item.ucs});
            if (i + 1 < span->len && span->items[i + 1].gid < 0) use.ligature = true;
            if (item.ucs < 0 || use.ucs == -2) continue;
            if (use.ucs == -1) use.ucs = item.ucs;
            else if (use.ucs != item.ucs) use.ucs = -2;
        }
    }
}

void fill_text(fz_context* ctx, fz_device* dev, const fz_text* text, fz_matrix ctm, fz_colorspace*, const float*,
               float, fz_color_params) {
    record(ctx, dev, text, ctm);
}
void stroke_text(fz_context* ctx, fz_device* dev, const fz_text* text, const fz_stroke_state*, fz_matrix ctm,
                 fz_colorspace*, const float*, float, fz_color_params) {
    record(ctx, dev, text, ctm);
}
void clip_text(fz_context* ctx, fz_device* dev, const fz_text* text, fz_matrix ctm, fz_rect) {
    record(ctx, dev, text, ctm);
}
void clip_stroke_text(fz_context* ctx, fz_device* dev, const fz_text* text, const fz_stroke_state*, fz_matrix ctm,
                      fz_rect) {
    record(ctx, dev, text, ctm);
}
void ignore_text(fz_context* ctx, fz_device* dev, const fz_text* text, fz_matrix ctm) { record(ctx, dev, text, ctm); }

// Glyph origins are compared at 1/100 point; both replays compute them identically.
std::tuple<fz_font*, long long, long long> place_key(fz_font* font, fz_point p) {
    return {font, std::llround(p.x * 100.0), std::llround(p.y * 100.0)};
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

void reset_cache(fz_context* ctx) {
    for (auto& entry : g_fingerprints) fz_drop_font(ctx, entry.first.first);
    g_fingerprints.clear();
}

void set_table(std::unordered_map<std::string, int> table) { g_table = std::move(table); }
bool table_empty() { return g_table.empty(); }

int lookup(const std::string& fp) {
    if (fp.empty()) return -1;
    auto found = g_table.find(fp);
    return found == g_table.end() ? -1 : found->second;
}

GlyphUses collect(fz_context* ctx, fz_display_list* list) {
    GlyphUses uses;
    fz_device* device = nullptr;
    fz_var(device);
    fz_try(ctx) {
        auto* collector = fz_new_derived_device(ctx, Collector);
        device = &collector->super;
        collector->uses = &uses;
        device->fill_text = fill_text;
        device->stroke_text = stroke_text;
        device->clip_text = clip_text;
        device->clip_stroke_text = clip_stroke_text;
        device->ignore_text = ignore_text;
        fz_run_display_list(ctx, list, device, fz_identity, fz_infinite_rect, nullptr);
        fz_close_device(ctx, device);
    }
    fz_always(ctx) fz_drop_device(ctx, device);
    fz_catch(ctx) fz_rethrow(ctx);
    return uses;
}

int apply(fz_context* ctx, const GlyphUses& uses, fz_stext_page* page) {
    if (g_table.empty()) return 0;
    // (font, origin) → {target, claimed}; a placement two glyphs disagree on is dropped.
    std::map<std::tuple<fz_font*, long long, long long>, std::pair<int, int>> targets;
    for (const auto& entry : uses) {
        const GlyphUse& use = entry.second;
        int target = lookup(fingerprint(ctx, use.font, use.gid));
        if (target < 0) continue;
        for (const Placement& placement : use.placements) {
            int claimed = placement.ucs < 0 ? 0xFFFD : placement.ucs;
            auto [found, inserted] = targets.emplace(place_key(use.font, placement.origin), std::make_pair(target, claimed));
            if (!inserted && found->second != std::make_pair(target, claimed)) found->second.first = -1;
        }
    }
    int changed = 0;
    for (fz_stext_block* block = page->first_block; block; block = block->next) {
        if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
        for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
            for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                auto found = targets.find(place_key(ch->font, ch->origin));
                if (found == targets.end()) continue;
                auto [target, claimed] = found->second;
                if (target < 0 || ch->c != claimed || target == ch->c) continue;
                ch->c = target;
                ++changed;
            }
        }
    }
    return changed;
}

}  // namespace glyphmap
