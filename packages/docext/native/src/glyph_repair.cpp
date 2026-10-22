#include "glyph_repair.h"

#include <cmath>
#include <tuple>
#include "glyph_fingerprint.h"
#include "glyph_rules.h"
#include "glyph_shape.h"

namespace glyph {
namespace {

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
            // Every character holds a reference to its font, dropped with the page.
            part->font = fz_keep_font(ctx, ch->font);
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

int apply(fz_context* ctx, const GlyphUses& uses, fz_stext_page* page, std::vector<fz_rect>& suspects) {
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
                if (!suspect_claim(claimed)) continue;
                auto known = suspectFont.find(use.font);
                if (known == suspectFont.end())
                    known = suspectFont.emplace(use.font, suspect_font(ctx, use.font)).first;
                // A glyph that looks like what it claims (a real digit in a math font) is not in doubt.
                if (known->second && likeness(ctx, use.font, use.gid, claimed) < 0.6f)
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
    // ActualText replaces the font's text, and some producers write U+FFFD or control characters there
    // (Word-style tab leaders: "\b" then U+FFFD for every dot). Where the font itself names a character
    // for the glyph at that position, the font's character is the text; any other ActualText stands.
    auto unusable = [](int c) { return c == 0xFFFD || c == 0x7F || (c < 0x20 && c != '\t' && c != '\n' && c != '\r'); };
    // Structured text keeps no glyph id, so a character is tied to its glyph by font and origin, and
    // only where the glyphs there agree on one character and one character sits there.
    auto eachChar = [&](auto&& visit) {
        for (fz_stext_block* block = page->first_block; block; block = block->next) {
            if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
            for (fz_stext_line* line = block->u.t.first_line; line; line = line->next)
                for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) visit(ch);
        }
    };
    bool anyUnusable = false;
    eachChar([&](fz_stext_char* ch) { anyUnusable = anyUnusable || unusable(ch->c); });
    std::map<std::tuple<fz_font*, long long, long long>, int> charsAt;
    if (anyUnusable) eachChar([&](fz_stext_char* ch) { ++charsAt[place_key(ch->font, ch->origin)]; });
    // A space is believed only from a glyph that draws nothing: a visible glyph claiming to be a space
    // keeps its replacement character, so its text stays flagged.
    auto whitespace = [](int c) { return c == ' ' || c == 0xA0 || (c >= 0x2000 && c <= 0x200B) || c == 0x3000; };
    std::map<std::tuple<fz_font*, long long, long long>, int> ownText;  // -1: no single readable glyph there
    if (anyUnusable)
        for (const auto& entry : uses) {
            const GlyphUse& use = entry.second;
            int blank = -1;  // unknown until a whitespace claim needs it
            for (const Placement& placement : use.placements) {
                int text = use.ligature || placement.ucs < 0 || unusable(placement.ucs) ? -1 : placement.ucs;
                if (text >= 0 && whitespace(text)) {
                    if (blank < 0) blank = draws_nothing(ctx, use.font, use.gid) ? 1 : 0;
                    if (blank == 0) text = -1;
                }
                auto [found, inserted] = ownText.emplace(place_key(use.font, placement.origin), text);
                if (!inserted && found->second != text) found->second = -1;  // the same glyph drawn twice (fake bold) agrees
            }
        }
    int changed = 0;
    for (fz_stext_block* block = page->first_block; block; block = block->next) {
        if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
        for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
            for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                if (unusable(ch->c)) {
                    auto key = place_key(ch->font, ch->origin);
                    auto own = ownText.find(key);
                    if (own != ownText.end() && own->second >= 0 && charsAt[key] == 1) {
                        ch->c = own->second;
                        ++changed;
                    }
                }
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

}  // namespace glyph
