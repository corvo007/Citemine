#pragma once
// Glyph outline fingerprints: the identity of a glyph's drawing, whatever its font calls it.
extern "C" {
#include <mupdf/fitz.h>
}
#include <string>

namespace glyph {

// 16 hex chars over the outline quantized to 1/1000 em; empty when the glyph has no outline.
// Cached per (font, gid) until forget_fingerprints(); the cache keeps its fonts alive.
std::string fingerprint(fz_context* ctx, fz_font* font, int gid);
void forget_fingerprints(fz_context* ctx);

// True when the glyph's outline covers no area (a space set as a glyph). False when it draws
// something or has no readable outline (Type 3, bitmap fonts), since then nothing is known.
bool draws_nothing(fz_context* ctx, fz_font* font, int gid);

}  // namespace glyph
