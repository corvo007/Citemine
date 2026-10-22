#include "glyph_rules.h"

#include <cstdlib>
#include <cstring>
#include "glyph_fingerprint.h"

namespace glyph {
namespace {

Rules g_rules;

std::string family_name(fz_context* ctx, fz_font* font) {
    std::string name = fz_font_name(ctx, font);
    // Subset fonts carry a six-letter tag: "ABCDEF+SymbolMT".
    if (name.size() > 7 && name[6] == '+') name.erase(0, 7);
    return name;
}

std::string glyph_name(fz_context* ctx, fz_font* font, int gid) {
    char buffer[64];
    fz_get_glyph_name(ctx, font, gid, buffer, sizeof(buffer));
    return buffer;
}

int name_target(fz_context* ctx, fz_font* font, int gid) {
    if (g_rules.names.empty()) return -1;
    std::string name = glyph_name(ctx, font, gid);
    auto found = g_rules.names.find(name);
    if (found != g_rules.names.end()) return found->second;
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
        auto table = g_rules.names.find(base);
        if (table != g_rules.names.end()) return table->second;
        int unicode = fz_unicode_from_glyph_name_strict(base.c_str());
        return unicode > 0 ? unicode : -1;
    }
    return -1;
}

}  // namespace

void set_rules(Rules rules) { g_rules = std::move(rules); }

bool rules_active() {
    return !g_rules.fingerprints.empty() || !g_rules.names.empty() || !g_rules.scopedNames.empty() ||
           !g_rules.encodings.empty() || g_rules.suspectFonts.has_value();
}

Text target(fz_context* ctx, fz_font* font, int gid) {
    std::string fp = fingerprint(ctx, font, gid);
    auto found = fp.empty() ? g_rules.fingerprints.end() : g_rules.fingerprints.find(fp);
    if (found != g_rules.fingerprints.end()) return found->second;
    int named = name_target(ctx, font, gid);
    if (named >= 0) return Text{named};
    if (!g_rules.scopedNames.empty()) {
        std::string name = glyph_name(ctx, font, gid);
        std::string family = family_name(ctx, font);
        for (const auto& [fonts, names] : g_rules.scopedNames) {
            auto scoped = names.find(name);
            if (scoped != names.end() && std::regex_search(family, fonts)) return scoped->second;
        }
    }
    return {};
}

int family_target(fz_context* ctx, fz_font* font, int gid, int code, int claimed) {
    if (g_rules.encodings.empty()) return -1;
    bool fallback = (claimed >= 0x20 && claimed <= 0xFF) || (claimed >= 0xF020 && claimed <= 0xF0FF) || claimed == 0xFFFD;
    if (!fallback) return -1;
    std::string name = family_name(ctx, font);
    for (const auto& family : g_rules.encodings) {
        const std::string& prefix = family.first;
        const std::unordered_map<int, int>& encoding = family.second;
        if (name.compare(0, prefix.size(), prefix) != 0) continue;
        auto encoded = [&](int c) {
            auto found = encoding.find(c);
            return found == encoding.end() ? -1 : found->second;
        };
        // A symbol-font private-use claim (U+F0xx) carries the font's own code.
        if (claimed >= 0xF020 && claimed <= 0xF0FF) return encoded(claimed - 0xF000);
        int named = fz_unicode_from_glyph_name_strict(glyph_name(ctx, font, gid).c_str());
        bool privateUse = named >= 0xE000 && named <= 0xF8FF;
        if (named > 0x7F && named != 0xFFFD && !privateUse) return named;
        // Subsets are often re-encoded, so a code means the family's character only when the glyph
        // sits at its standard position: an ASCII name echoing its code ("q" at 0x71, drawn θ). A
        // Latin-1 name at its own code is no such sign: "sterling" at 0xA3 draws ≤ in StandardSymL but
        // "multiply" at 0xD7 draws × in other Symbol subsets (PMC JATS), so those go by outline.
        if (named > 0 && named <= 0x7F && named == code) return encoded(code);
        return -1;
    }
    return -1;
}

bool suspect_font(fz_context* ctx, fz_font* font) {
    return g_rules.suspectFonts && std::regex_search(family_name(ctx, font), *g_rules.suspectFonts);
}

bool suspect_claim(int c) {
    if ((c >= '0' && c <= '9') || c == '=' || c == '<' || c == '>' || c == '+' || c == '-') return true;
    if (c < 0xA0 || c > 0xFF) return false;
    for (int shown : {0xA9, 0xAC, 0xAE, 0xB0, 0xB1, 0xB5, 0xB7, 0xD7, 0xF7})
        if (c == shown) return false;
    return true;
}

}  // namespace glyph
