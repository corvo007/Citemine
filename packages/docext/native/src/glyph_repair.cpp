#include "glyph_repair.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <set>
#include <string>
#include <tuple>
#include "glyph_fingerprint.h"
#include "glyph_rules.h"
#include "glyph_shape.h"
#include "glyph_model.h"

namespace glyph {
namespace {

// The classifier was trained on Latin-script papers and reads other scripts badly, so it neither
// writes nor acts on them (user, 11-12): Cyrillic through the Indic and South-East Asian blocks,
// CJK, kana, Hangul and their compatibility and full-width forms. Greek, IPA, combining accents and
// symbols belong to Latin-script text.
static bool other_script(int c) {
    return (c >= 0x0400 && c <= 0x1CFF) || (c >= 0x2E80 && c <= 0xD7FF) || (c >= 0xF900 && c <= 0xFAFF) ||
           (c >= 0xFE30 && c <= 0xFE4F) || (c >= 0xFF00 && c <= 0xFFEF) || c >= 0x20000;
}

// A page where another script makes up more than a sixth of the letters is not the model's to repair.
static bool is_non_latin_page(fz_stext_page* page) {
    int other = 0, latin = 0;
    for (fz_stext_block* block = page->first_block; block; block = block->next) {
        if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
        for (fz_stext_line* line = block->u.t.first_line; line; line = line->next)
            for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                const int c = ch->c;
                if (other_script(c)) ++other;
                else if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= 0xC0 && c <= 0x024F)) ++latin;
            }
    }
    return other > 10 && other * 5 > latin;
}

static bool is_cjk_or_non_latin_font(fz_context* ctx, fz_font* font) {
    if (!font) return false;
    fz_font_flags_t* flags = fz_font_flags(font);
    if (flags && flags->cjk) return true;

    const char* rawName = fz_font_name(ctx, font);
    if (!rawName) return false;
    std::string name(rawName);
    if (name.size() > 7 && name[6] == '+') name.erase(0, 7);  // subset tag: six random letters that could spell a signature
    for (char& c : name) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));

    static const char* nonLatinSignatures[] = {
        "gbk", "gb2312", "big5", "cns", "unigb", "unicns",
        "simsun", "simhei", "song", "ming", "kaiti", "heiti", "fangsong",
        "fzss", "fzkt", "fzht", "fzfs", "stsong", "stkaiti", "stheiti",
        "ms-mincho", "ms-gothic", "meiryo", "yugothic", "kozgo", "kozmin",
        "batang", "dotum", "gulim", "malgun", "mingliu", "pmingliu",
        "dfkai", "hiragino", "hanyang", "hygo", "hysm", "sinosun",
        "arial-cyr", "times-cyr", "courier-cyr", "cyrillic", "arabic", "hebrew"
    };
    for (const char* sig : nonLatinSignatures) {
        if (name.find(sig) != std::string::npos) return true;
    }
    return false;
}

static bool font_has_non_latin_claim(const GlyphUse& use) {
    return std::any_of(use.placements.begin(), use.placements.end(), [](const Placement& p) { return other_script(p.ucs); });
}

// An answer the classifier may write: no "not text" marker, nothing from another script.
static bool is_latin_prediction(const std::string& text) {
    if (text.empty() || text == "\u2400") return false;
    for (const char* p = text.c_str(); *p;) {
        int rune = 0;
        p += fz_chartorune(&rune, p);
        if (rune < 0x20 || rune == 0xFFFD || other_script(rune) || (rune >= 0xE000 && rune <= 0xF8FF)) return false;
    }
    return true;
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

using PlaceKey = std::tuple<fz_font*, long long, long long>;
using GlyphKey = std::pair<fz_font*, int>;

// Characters that say nothing about the glyph drawn: the replacement character and control codes.
bool unusable(int c) { return c == 0xFFFD || c == 0x7F || (c < 0x20 && c != '\t' && c != '\n' && c != '\r'); }

bool combining_mark(int c) { return c >= 0x0300 && c <= 0x036F; }

// What the classifier reads for glyphs the PDF names no usable character for.
struct ModelAnswers {
    std::map<GlyphKey, std::string> text;
    std::set<GlyphKey> capitalIOrL;  // the classifier's two best readings are I and l
    std::set<GlyphKey> undecided;    // ...and neither is confident alone, only the two together
};

// Glyphs the rules already replace, ligatures, and fonts or claims outside the Latin script (the
// model was trained on Latin-script papers only; user, 11-12) are left alone. In sans-serif fonts a
// capital I and a small l are the same bar and share the probability, so the pair is accepted on
// its sum and the words around it decide which it is (settle_lookalikes).
ModelAnswers read_unnamed_glyphs(fz_context* ctx, const GlyphUses& uses, const std::map<PlaceKey, Replacement>& targets) {
    std::vector<GlyphKey> queries;
    for (const auto& [key, use] : uses) {
        if (use.ligature || use.placements.empty()) continue;
        if (is_cjk_or_non_latin_font(ctx, use.font) || font_has_non_latin_claim(use)) continue;
        if (targets.count(place_key(use.font, use.placements[0].origin))) continue;
        for (const Placement& placement : use.placements)
            if (unusable(placement.ucs < 0 ? 0xFFFD : placement.ucs)) {
                queries.push_back(key);
                break;
            }
    }
    ModelAnswers answers;
    if (queries.empty()) return answers;
    const std::vector<ModelPrediction> predictions = predict_glyph_batch(ctx, queries);
    const float threshold = glyph_model_threshold();
    for (size_t i = 0; i < queries.size(); ++i) {
        const ModelPrediction& p = predictions[i];
        const bool pair = (p.text == "I" && p.runnerUp == "l") || (p.text == "l" && p.runnerUp == "I");
        const bool confident = p.confidence >= threshold;
        if (!is_latin_prediction(p.text) || !(confident || (pair && p.confidence + p.runnerUpConfidence >= threshold))) continue;
        answers.text[queries[i]] = p.text;
        if (pair) answers.capitalIOrL.insert(queries[i]);
        if (pair && !confident) answers.undecided.insert(queries[i]);
    }
    return answers;
}

// Two pairs the shape alone cannot tell apart are settled by the words the glyph is used in, one
// vote per use (docs/reports/2026-11-10-glyph-classifier-comparison.md §5.7 and §5.9):
// - o / 0: an old-style or serif zero is drawn like the letter o and read as o. Other characters of
//   the word all digits vote zero, all letters vote letter; mostly zero makes the glyph 0. One way
//   only: the classifier's own 0 was never wrong, and the reverse rule broke correct zeros.
// - I / l, only where the classifier's two best readings are those two: after a lower-case letter
//   it is l; opening a word before a lower-case letter, or among capitals only, it is I. A glyph the
//   classifier could not decide and the words do not decide either stays unread.
void settle_lookalikes(fz_stext_page* page, const GlyphUses& uses, ModelAnswers& answers) {
    std::map<PlaceKey, GlyphKey> glyphAt;
    for (const auto& [key, text] : answers.text)
        for (const Placement& placement : uses.at(key).placements) glyphAt[place_key(key.first, placement.origin)] = key;
    auto delimiter = [](int c) {
        if (c <= 0x20 || unusable(c) || c == 0x2400) return true;
        return c < 0x80 && std::string(":;()[]{}<>/\\|!?-+*=~\"'`").find(static_cast<char>(c)) != std::string::npos;
    };
    auto lower = [](int c) { return c >= 'a' && c <= 'z'; };
    auto upper = [](int c) { return c >= 'A' && c <= 'Z'; };
    std::map<GlyphKey, int> digitVotes, letterVotes, smallLVotes, capitalIVotes;
    std::vector<std::pair<int, const GlyphKey*>> word;  // character as read so far, and its glyph when the classifier read it
    auto vote = [&] {
        for (size_t at = 0; at < word.size(); ++at) {
            const GlyphKey* glyph = word[at].second;
            if (!glyph) continue;
            const std::string& text = answers.text.at(*glyph);
            if (text == "o" || text == "O") {
                int digits = 0, letters = 0;
                for (size_t other = 0; other < word.size(); ++other) {
                    const int c = word[other].first;
                    if (other == at || c == '.' || c == ',' || c == 'o' || c == 'O' || c == '0') continue;
                    if (c >= '0' && c <= '9') ++digits;
                    else if (lower(c) || upper(c)) ++letters;
                }
                if (digits >= 1 && letters == 0) ++digitVotes[*glyph];
                else if (letters >= 1 && digits == 0) ++letterVotes[*glyph];
            } else if (answers.capitalIOrL.count(*glyph)) {
                int lowers = 0, uppers = 0;
                for (size_t other = 0; other < word.size(); ++other) {
                    if (other == at) continue;
                    if (lower(word[other].first)) ++lowers;
                    else if (upper(word[other].first)) ++uppers;
                }
                if (lowers > 0 && at > 0) ++smallLVotes[*glyph];
                else if (at == 0 && word.size() > 1 && lower(word[1].first)) ++capitalIVotes[*glyph];
                else if (uppers > 0 && lowers == 0) ++capitalIVotes[*glyph];
            }
        }
        word.clear();
    };
    for (fz_stext_block* block = page->first_block; block; block = block->next) {
        if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
        for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
            for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) {
                int c = ch->c;
                const GlyphKey* glyph = nullptr;
                auto found = glyphAt.find(place_key(ch->font, ch->origin));
                if (found != glyphAt.end()) {
                    glyph = &found->second;
                    fz_chartorune(&c, answers.text.at(*glyph).c_str());
                }
                if (delimiter(c)) vote();
                else word.emplace_back(c, glyph);
            }
            vote();
        }
    }
    for (auto& [key, text] : answers.text)
        if ((text == "o" || text == "O") && digitVotes[key] > letterVotes[key]) text = "0";
    for (const GlyphKey& key : answers.capitalIOrL) {
        const int small = smallLVotes[key], capital = capitalIVotes[key];
        if (small != capital) answers.text[key] = small > capital ? "l" : "I";
        else if (answers.undecided.count(key)) answers.text.erase(key);
    }
}

// An accent drawn as its own glyph comes before its letter in the content stream (TeX sets the
// accent, then the letter under it), but a combining mark follows its letter in text. A mark the
// classifier read moves behind the next character when it sits over that one rather than over the
// previous one.
void attach_marks(fz_stext_page* page, const std::set<PlaceKey>& marks) {
    auto overlap = [](fz_rect a, fz_rect b) { return std::max(0.0f, std::min(a.x1, b.x1) - std::max(a.x0, b.x0)); };
    for (fz_stext_block* block = page->first_block; block; block = block->next) {
        if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
        for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
            fz_stext_char* previous = nullptr;
            for (fz_stext_char* ch = line->first_char; ch; previous = ch, ch = ch->next) {
                fz_stext_char* next = ch->next;
                if (!next || !combining_mark(ch->c) || !marks.count(place_key(ch->font, ch->origin))) continue;
                if (next->c <= 0x20 || unusable(next->c) || combining_mark(next->c)) continue;
                const fz_rect box = fz_rect_from_quad(ch->quad);
                const float onNext = overlap(box, fz_rect_from_quad(next->quad));
                const float onPrevious = previous ? overlap(box, fz_rect_from_quad(previous->quad)) : 0.0f;
                if (onNext <= onPrevious) continue;
                // Exchange the two characters' contents; the list links stay as they are.
                fz_stext_char* after = next->next;
                std::swap(*ch, *next);
                ch->next = next;
                next->next = after;
                ch = next;
            }
        }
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
    std::map<PlaceKey, Replacement> targets;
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
                int text = -1;
                if (!use.ligature) {
                    if (placement.ucs >= 0 && !unusable(placement.ucs)) {
                        text = placement.ucs;
                        if (whitespace(text)) {
                            if (blank < 0) blank = draws_nothing(ctx, use.font, use.gid) ? 1 : 0;
                            if (blank == 0) text = -1;
                        }
                    } else {
                        if (blank < 0) blank = draws_nothing(ctx, use.font, use.gid) ? 1 : 0;
                        if (blank == 1) text = ' ';
                    }
                }
                auto [found, inserted] = ownText.emplace(place_key(use.font, placement.origin), text);
                if (!inserted && found->second != text) found->second = -1;  // the same glyph drawn twice (fake bold) agrees
            }
        }

    // Glyphs still without a usable character go to the classifier (glyph_model.h).
    std::set<PlaceKey> marks;
    if (anyUnusable && glyph_model_active() && !is_non_latin_page(page)) {
        ModelAnswers answers = read_unnamed_glyphs(ctx, uses, targets);
        settle_lookalikes(page, uses, answers);
        for (const auto& [key, text] : answers.text) {
            Text to;
            for (const char* p = text.c_str(); *p;) {
                int rune = 0;
                p += fz_chartorune(&rune, p);
                to.push_back(rune);
            }
            for (const Placement& placement : uses.at(key).placements) {
                const PlaceKey place = place_key(key.first, placement.origin);
                targets[place] = Replacement{to, placement.ucs < 0 ? 0xFFFD : placement.ucs, false};
                suspect.erase(place);
                if (to.size() == 1 && combining_mark(to[0])) marks.insert(place);
            }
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
                if (r.ambiguous || (ch->c != r.claimed && (!unusable(ch->c) || !unusable(r.claimed))) || r.to == Text{ch->c}) continue;
                expand(ctx, page, line, ch, r.to);
                for (size_t skip = 1; skip < r.to.size(); ++skip) ch = ch->next;
                ++changed;
            }
        }
    }
    attach_marks(page, marks);
    return changed;
}

}  // namespace glyph
