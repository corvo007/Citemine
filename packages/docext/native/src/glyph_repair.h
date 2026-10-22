#pragma once
// Corrects a page's structured text with the glyph rules. The page's display list is replayed
// through a collector that records every glyph with the character the PDF claims for it and where
// it is drawn; characters are then rewritten by (font, origin) in the structured text.
extern "C" {
#include <mupdf/fitz.h>
}
#include <map>
#include <utility>
#include <vector>

namespace glyph {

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

// Every glyph drawn, clipped or ignored on a display list, unique per (font, gid).
GlyphUses collect(fz_context* ctx, fz_display_list* list);

// Rewrite characters whose glyph a rule recognises, matched by font and origin, when the character
// still is what the PDF claimed there (U+FFFD when it claimed nothing). A multi-character
// replacement splits the glyph's box along the baseline. Boxes of suspect characters — from a
// suspect font, unrecognised, claiming a digit, operator or Latin-1 letter and not shaped like it —
// go to `suspects`. Returns the number of characters changed.
int apply(fz_context* ctx, const GlyphUses& uses, fz_stext_page* page, std::vector<fz_rect>& suspects);

}  // namespace glyph
