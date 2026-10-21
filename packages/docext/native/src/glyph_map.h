#pragma once
// Glyph outline fingerprints and the verified fingerprint → Unicode table.
//
// Some typesetting fonts (Advent 3B2 Pi/symbol fonts, for example) embed symbols at ASCII
// positions under ASCII glyph names and ship no ToUnicode map, so the text layer says "$"
// where the page shows "≥". Only the glyph outline identifies such a symbol, so text is
// corrected by outline fingerprint before structured-text output is built.
extern "C" {
#include <mupdf/fitz.h>
}
#include <map>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace glyphmap {

struct Placement {
    fz_point origin;  // page space, as structured text reports it
    int ucs;          // Unicode the PDF claims here; -1 when it has none
};

struct GlyphUse {
    fz_font* font = nullptr;
    int gid = 0;
    int ucs = -1;   // Unicode the PDF claims for this glyph; -2 when uses disagree
    int code = -1;  // raw character code (CID for CJK fonts)
    int count = 0;
    bool ligature = false;  // followed by continuation items: one glyph, several characters
    std::vector<Placement> placements;
};
using GlyphUses = std::map<std::pair<fz_font*, int>, GlyphUse>;

// 16 hex chars over the outline quantized to 1/1000 em; empty when the glyph has no outline.
// Cached per (font, gid) until reset_cache(); the cache keeps its fonts alive.
std::string fingerprint(fz_context* ctx, fz_font* font, int gid);
void reset_cache(fz_context* ctx);

void set_table(std::unordered_map<std::string, int> table);
// Glyph names that identify a symbol whatever the font's encoding says (Linotype "H9262", TeX
// "parenlefttp"); TeX size variants such as "parenleftBig" resolve through their base name.
void set_names(std::unordered_map<std::string, int> names);
bool table_empty();
// Unicode code point for a fingerprint, or -1.
int lookup(const std::string& fp);
// Code point for a glyph: by outline fingerprint, else by glyph name; -1 when neither knows it.
int target(fz_context* ctx, fz_font* font, int gid);

// Families with a fixed encoding (Adobe Symbol): font name prefix → (character code → character).
void set_families(std::vector<std::pair<std::string, std::unordered_map<int, int>>> families);
// Character for a glyph of a fixed-encoding family, or -1. Only a claim that is a Latin fallback
// (ASCII, Latin-1, symbol private use, U+FFFD) is replaced: by a symbol glyph name ("divide"), by the
// code a private-use claim carries, or by the raw code when the glyph sits at its standard position.
int family_target(fz_context* ctx, fz_font* font, int gid, int code, int claimed);

// Every glyph drawn, clipped or ignored on a display list, unique per (font, gid).
GlyphUses collect(fz_context* ctx, fz_display_list* list);

// Rewrite characters drawn by a glyph whose fingerprint is in the table, matched by font and
// origin, when the character still is what the PDF claimed there (U+FFFD when it claimed
// nothing). Returns the number of characters changed.
int apply(fz_context* ctx, const GlyphUses& uses, fz_stext_page* page);

}  // namespace glyphmap
