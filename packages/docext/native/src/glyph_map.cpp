#include "glyph_map.h"
#include "glyph_shape.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <optional>
#include <regex>
#include <set>
#include <tuple>

namespace glyphmap {
namespace {

std::unordered_map<std::string, Text> g_table;
std::unordered_map<std::string, int> g_names;
std::vector<std::pair<std::string, std::unordered_map<int, int>>> g_families;
std::optional<std::regex> g_suspect_fonts;
std::vector<std::pair<std::regex, std::unordered_map<std::string, int>>> g_scoped_names;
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
    glyphshape::reset_document();
    for (auto& entry : g_fingerprints) fz_drop_font(ctx, entry.first.first);
    g_fingerprints.clear();
}

void set_table(std::unordered_map<std::string, Text> table) { g_table = std::move(table); }
void set_names(std::unordered_map<std::string, int> names) { g_names = std::move(names); }
void set_families(std::vector<std::pair<std::string, std::unordered_map<int, int>>> families) {
    g_families = std::move(families);
}
void set_scoped_names(std::vector<std::pair<std::string, std::unordered_map<std::string, int>>> scoped) {
    std::vector<std::pair<std::regex, std::unordered_map<std::string, int>>> compiled;
    for (auto& [pattern, names] : scoped)
        compiled.emplace_back(std::regex(pattern, std::regex::ECMAScript | std::regex::optimize), std::move(names));
    g_scoped_names = std::move(compiled);
}

void set_suspect_fonts(const std::string& pattern) {
    if (pattern.empty()) g_suspect_fonts.reset();
    else g_suspect_fonts.emplace(pattern, std::regex::ECMAScript | std::regex::optimize);
}
bool table_empty() {
    return g_table.empty() && g_names.empty() && g_scoped_names.empty() && g_families.empty() && !g_suspect_fonts;
}

namespace {
std::string family_name(fz_context* ctx, fz_font* font) {
    std::string name = fz_font_name(ctx, font);
    // Subset fonts carry a six-letter tag: "ABCDEF+SymbolMT".
    if (name.size() > 7 && name[6] == '+') name.erase(0, 7);
    return name;
}

// Claims that betray a Pi font's substitution: digits and operators ("5" for "=", "2" for "−") and
// Latin-1 letters and fractions ("¼" for "=", "ð" for "("). Letters are not: math italic fonts carry
// correct variables under symbol-like names. Latin-1 symbols such a font really shows stay trusted.
bool meaning_bearing(int c) {
    if ((c >= '0' && c <= '9') || c == '=' || c == '<' || c == '>' || c == '+' || c == '-') return true;
    if (c < 0xA0 || c > 0xFF) return false;
    for (int shown : {0xA9, 0xAC, 0xAE, 0xB0, 0xB1, 0xB5, 0xB7, 0xD7, 0xF7})
        if (c == shown) return false;
    return true;
}
}  // namespace

int family_target(fz_context* ctx, fz_font* font, int gid, int code, int claimed) {
    if (g_families.empty()) return -1;
    bool fallback = (claimed >= 0x20 && claimed <= 0xFF) || (claimed >= 0xF020 && claimed <= 0xF0FF) || claimed == 0xFFFD;
    if (!fallback) return -1;
    std::string name = family_name(ctx, font);
    for (const auto& [prefix, encoding] : g_families) {
        if (name.compare(0, prefix.size(), prefix) != 0) continue;
        auto encoded = [&](int c) {
            auto found = encoding.find(c);
            return found == encoding.end() ? -1 : found->second;
        };
        // A symbol-font private-use claim (U+F0xx) carries the font's own code.
        if (claimed >= 0xF020 && claimed <= 0xF0FF) return encoded(claimed - 0xF000);
        char glyphName[64];
        fz_get_glyph_name(ctx, font, gid, glyphName, sizeof(glyphName));
        int named = fz_unicode_from_glyph_name_strict(glyphName);
        bool privateUse = named >= 0xE000 && named <= 0xF8FF;
        if (named > 0x7F && named != 0xFFFD && !privateUse) return named;
        // Subsets are often re-encoded, so a code means the family's character only when the glyph
        // sits at its standard position: a Latin name echoing its code ("q" at 0x71, drawn θ).
        if (named > 0 && named <= 0x7F && named == code) return encoded(code);
        return -1;
    }
    return -1;
}

int name_target(fz_context* ctx, fz_font* font, int gid) {
    if (g_names.empty()) return -1;
    char buffer[64];
    fz_get_glyph_name(ctx, font, gid, buffer, sizeof(buffer));
    std::string name(buffer);
    auto found = g_names.find(name);
    if (found != g_names.end()) return found->second;
    // "uni221A.s1": a "uniXXXX"/"uXXXXX" name with a variant suffix, which the glyph list ignores.
    size_t dot = name.find('.');
    if (dot != std::string::npos && dot > 0) {
        std::string base = name.substr(0, dot);
        bool uni = base.size() == 7 && base.compare(0, 3, "uni") == 0;
        bool u = !uni && base.size() >= 5 && base.size() <= 7 && base[0] == 'u';
        size_t digits = uni ? 3 : 1;
        if ((uni || u) && base.find_first_not_of("0123456789ABCDEF", digits) == std::string::npos) {
            long value = std::strtol(base.c_str() + digits, nullptr, 16);
            if (value > 0 && value <= 0x10FFFF) return static_cast<int>(value);
        }
    }
    // TeX size variants (parenleftBig, summationdisplay) stand for their base glyph. Only these
    // stripped names consult the Adobe Glyph List: a bare AGL name may be a font's lie ("five" drawn as "=").
    for (const char* suffix : {"Bigg", "bigg", "Big", "big", "display", "text"}) {
        size_t length = std::strlen(suffix);
        if (name.size() <= length || name.compare(name.size() - length, length, suffix) != 0) continue;
        std::string base = name.substr(0, name.size() - length);
        auto table = g_names.find(base);
        if (table != g_names.end()) return table->second;
        int unicode = fz_unicode_from_glyph_name_strict(base.c_str());
        return unicode > 0 ? unicode : -1;
    }
    return -1;
}

Text target(fz_context* ctx, fz_font* font, int gid) {
    std::string fp = fingerprint(ctx, font, gid);
    auto found = fp.empty() ? g_table.end() : g_table.find(fp);
    if (found != g_table.end()) return found->second;
    int named = name_target(ctx, font, gid);
    if (named >= 0) return Text{named};
    if (!g_scoped_names.empty()) {
        char glyphName[64];
        fz_get_glyph_name(ctx, font, gid, glyphName, sizeof(glyphName));
        std::string family = family_name(ctx, font);
        for (const auto& [fonts, names] : g_scoped_names) {
            auto scoped = names.find(glyphName);
            if (scoped != names.end() && std::regex_search(family, fonts)) return Text{scoped->second};
        }
    }
    return {};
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

namespace {

struct Replacement {
    Text to;
    int claimed;
    bool ambiguous;
};

// Give `ch` the first character and insert the rest after it, splitting its box along the baseline.
void expand(fz_context* ctx, fz_stext_page* page, fz_stext_line* line, fz_stext_char* ch, const Text& to) {
    const fz_quad box = ch->quad;
    const fz_point origin = ch->origin;
    const float n = static_cast<float>(to.size());
    auto along = [&](fz_point a, fz_point b, float t) { return fz_make_point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t); };
    fz_stext_char* previous = nullptr;
    for (size_t i = 0; i < to.size(); ++i) {
        fz_stext_char* part = ch;
        if (i > 0) {
            part = static_cast<fz_stext_char*>(fz_pool_alloc(ctx, page->pool, sizeof(fz_stext_char)));
            *part = *ch;
            part->next = previous->next;
            previous->next = part;
            if (line->last_char == previous) line->last_char = part;
        }
        float t0 = i / n, t1 = (i + 1) / n;
        part->c = to[i];
        part->quad = {along(box.ul, box.ur, t0), along(box.ul, box.ur, t1), along(box.ll, box.lr, t0), along(box.ll, box.lr, t1)};
        part->origin = fz_make_point(origin.x + (box.lr.x - box.ll.x) * t0, origin.y + (box.lr.y - box.ll.y) * t0);
        previous = part;
    }
}

}  // namespace

int apply(fz_context* ctx, const GlyphUses& uses, fz_stext_page* page, std::vector<fz_rect>& suspects) {
    if (table_empty()) return 0;
    // (font, origin) → replacement; a placement two glyphs disagree on is dropped.
    std::map<std::tuple<fz_font*, long long, long long>, Replacement> targets;
    // (font, origin) → the character a suspect glyph claims there.
    std::map<std::tuple<fz_font*, long long, long long>, int> suspect;
    std::map<fz_font*, bool> suspectFont;
    for (const auto& entry : uses) {
        const GlyphUse& use = entry.second;
        // A ligature's characters are spread over continuation items; replacing the first would duplicate them.
        if (use.ligature) continue;
        Text mapped = target(ctx, use.font, use.gid);
        for (const Placement& placement : use.placements) {
            int claimed = placement.ucs < 0 ? 0xFFFD : placement.ucs;
            Text to = mapped;
            if (to.empty()) {
                int family = family_target(ctx, use.font, use.gid, use.code, claimed);
                if (family >= 0) to = {family};
            }
            if (to.empty()) {
                if (!g_suspect_fonts || !meaning_bearing(claimed)) continue;
                auto known = suspectFont.find(use.font);
                if (known == suspectFont.end())
                    known = suspectFont.emplace(use.font, std::regex_search(family_name(ctx, use.font), *g_suspect_fonts)).first;
                // A glyph that looks like what it claims (a real digit in a math font) is not in doubt.
                if (known->second && glyphshape::likeness(ctx, use.font, use.gid, claimed) < 0.6f)
                    suspect.emplace(place_key(use.font, placement.origin), claimed);
                continue;
            }
            auto [found, inserted] = targets.emplace(place_key(use.font, placement.origin), Replacement{to, claimed, false});
            if (!inserted && (found->second.to != to || found->second.claimed != claimed)) found->second.ambiguous = true;
        }
    }
    // Symbols are set one or two at a time inside other text; a font whose characters run on in
    // words is a text font under a symbol-like name ("AdvPS…" also names converted text fonts).
    std::map<fz_font*, std::pair<int, int>> runs;  // characters, runs
    if (!suspect.empty())
        for (fz_stext_block* block = page->first_block; block; block = block->next) {
            if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
            for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
                fz_font* previous = nullptr;
                for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                    if (ch->c == ' ') continue;
                    auto known = suspectFont.find(ch->font);
                    if (known != suspectFont.end() && known->second) {
                        auto& [characters, count] = runs[ch->font];
                        ++characters;
                        if (ch->font != previous) ++count;
                    }
                    previous = ch->font;
                }
            }
        }
    auto textFont = [&](fz_font* font) {
        auto found = runs.find(font);
        return found != runs.end() && found->second.first >= 4 * found->second.second;
    };
    int changed = 0;
    for (fz_stext_block* block = page->first_block; block; block = block->next) {
        if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
        for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
            for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                auto doubtful = suspect.find(place_key(ch->font, ch->origin));
                if (doubtful != suspect.end() && doubtful->second == ch->c && !textFont(ch->font))
                    suspects.push_back(fz_rect_from_quad(ch->quad));
                auto found = targets.find(place_key(ch->font, ch->origin));
                if (found == targets.end()) continue;
                const Replacement& r = found->second;
                if (r.ambiguous || ch->c != r.claimed || r.to == Text{ch->c}) continue;
                expand(ctx, page, line, ch, r.to);
                for (size_t skip = 1; skip < r.to.size(); ++skip) ch = ch->next;
                ++changed;
            }
        }
    }
    return changed;
}

}  // namespace glyphmap
