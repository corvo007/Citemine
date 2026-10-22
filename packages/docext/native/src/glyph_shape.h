#pragma once
// Does a glyph look like the character the PDF claims for it? Compared against the same character
// in the base-14 fonts, after normalizing size and blurring away stroke differences; the vertical
// placement within the em counts too, so "−" and "⁻" or "°" and "o" stay apart.
extern "C" {
#include <mupdf/fitz.h>
}

namespace glyph {

// Best similarity to a reference rendering of `claimed`: about 0.8 and up for the same character
// in another typeface, near or below 0 for a different symbol. 1 when no reference font has it.
float likeness(fz_context* ctx, fz_font* font, int gid, int claimed);

// Forget results for the current document's fonts (they are about to be dropped).
void forget_likeness();
// Forget the reference shapes as well.
void release_shapes();

}  // namespace glyph
