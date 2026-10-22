#pragma once
// What a glyph really shows, when its font's text mapping is wrong.
//
// Some typesetting fonts (Advent 3B2 Pi/symbol fonts, for example) embed symbols at ASCII
// positions under ASCII glyph names and ship no ToUnicode map, so the text layer says "$" where
// the page shows "≥". The rules, set once from JavaScript, recognise such glyphs in order: by
// outline fingerprint, by glyph name, by font-scoped glyph name, and by a family's fixed encoding.
extern "C" {
#include <mupdf/fitz.h>
}
#include <optional>
#include <regex>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace glyph {

// The characters a glyph stands for: usually one, several for a ligature such as Calibri's "ti".
using Text = std::vector<int>;

struct Rules {
    // Verified outline fingerprint → characters.
    std::unordered_map<std::string, Text> fingerprints;
    // Glyph names that identify a symbol whatever the font's encoding says (Linotype "H9262", TeX
    // "parenlefttp"); TeX size variants such as "parenleftBig" resolve through their base name.
    std::unordered_map<std::string, int> names;
    // Glyph names that mean something only within some fonts (pattern over the font name after its
    // subset tag): Advent math fonts name "=" "onequarter", which elsewhere is a real "¼"; Advent OT
    // fonts put the "fi" ligature at private-use "uniE103".
    std::vector<std::pair<std::regex, std::unordered_map<std::string, Text>>> scopedNames;
    // Families with a fixed encoding (Adobe Symbol): font name prefix → (character code → character).
    // The first matching prefix decides.
    std::vector<std::pair<std::string, std::unordered_map<int, int>>> encodings;
    // Symbol and Pi fonts whose glyphs sit at letter and digit positions (pattern over the font
    // name after its subset tag); unknown glyphs from them are reported as suspect.
    std::optional<std::regex> suspectFonts;
};

// Replace the rules; the caller holds the MuPDF lock.
void set_rules(Rules rules);
bool rules_active();

// Characters for a glyph by fingerprint, glyph name or scoped glyph name; empty when none knows it.
Text target(fz_context* ctx, fz_font* font, int gid);

// Character for a glyph of a fixed-encoding family, or -1. Only a claim that is a Latin fallback
// (ASCII, Latin-1, symbol private use, U+FFFD) is replaced: by a symbol glyph name ("divide"), by the
// code a private-use claim carries, or by the raw code when the glyph sits at its standard position.
int family_target(fz_context* ctx, fz_font* font, int gid, int code, int claimed);

// A font from the suspect families.
bool suspect_font(fz_context* ctx, fz_font* font);

// Claims that betray a Pi font's substitution: digits and operators ("5" for "=", "2" for "−") and
// Latin-1 letters and fractions ("¼" for "=", "ð" for "("). Letters are not: math italic fonts carry
// correct variables under symbol-like names. Latin-1 symbols such a font really shows stay trusted.
bool suspect_claim(int c);

}  // namespace glyph
