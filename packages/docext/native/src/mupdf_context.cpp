#include "mupdf_context.h"

#include <cstdlib>
#include <map>
#include "api.h"
#include "glyph_fingerprint.h"
#include "glyph_shape.h"

namespace mupdf {
namespace {

// Raw pointers — no static destructors; released by release_mupdf().
fz_context* g_ctx = nullptr;
fz_document* g_document = nullptr;
std::string g_document_path;
// System CJK fonts are tens of MB, so reference fonts stay open until release.
std::map<std::string, fz_font*> g_reference_fonts;

void forget_document_glyphs() {
    glyph::forget_fingerprints(g_ctx);
    glyph::forget_likeness();
}

fz_font* open_font(fz_context* ctx, const std::string& source) {
    int length = 0;
    const unsigned char* data = nullptr;
    if (source == "noto-math") data = fz_lookup_noto_math_font(ctx, &length);
    else if (source == "noto-symbol1") data = fz_lookup_noto_symbol1_font(ctx, &length);
    else if (source == "noto-symbol2") data = fz_lookup_noto_symbol2_font(ctx, &length);
    if (data) return fz_new_font_from_memory(ctx, source.c_str(), data, length, 0, 0);
    if (source.find_first_of("/\\") == std::string::npos) return fz_new_base14_font(ctx, source.c_str());
    size_t hash = source.rfind('#');
    int index = hash == std::string::npos ? 0 : std::atoi(source.c_str() + hash + 1);
    std::string path = hash == std::string::npos ? source : source.substr(0, hash);
    fz_font* font = nullptr;
    // A nested guard: the path string must be destroyed by C++ unwinding, not skipped by longjmp.
    guarded(ctx, "MuPDF font error", [&] {
        font = fz_new_font_from_file(ctx, nullptr, path.c_str(), index, 0);
    });
    return font;
}

}  // namespace

std::mutex& mutex() {
    static std::mutex instance;
    return instance;
}

Lock::Lock() : guard_(mutex()), ctx_(nullptr) {
    if (!g_ctx) {
        g_ctx = fz_new_context(nullptr, nullptr, FZ_STORE_DEFAULT);
        if (!g_ctx) throw std::runtime_error("Cannot allocate MuPDF context");
        fz_register_document_handlers(g_ctx);
    }
    ctx_ = g_ctx;
}

fz_document* document(fz_context* ctx, const std::string& path) {
    if (g_document && g_document_path == path) return g_document;
    forget_document_glyphs();
    if (g_document) { fz_drop_document(ctx, g_document); g_document = nullptr; }
    g_document_path.clear();
    g_document = fz_open_document(ctx, path.c_str());
    g_document_path = path;
    return g_document;
}

fz_font* reference_font(fz_context* ctx, const std::string& source) {
    auto found = g_reference_fonts.find(source);
    if (found != g_reference_fonts.end()) return found->second;
    fz_font* font = open_font(ctx, source);
    g_reference_fonts.emplace(source, font);
    return font;
}

}  // namespace mupdf

void release_mupdf() {
    using namespace mupdf;
    std::lock_guard<std::mutex> guard(mutex());
    if (!g_ctx) return;
    forget_document_glyphs();
    glyph::release_shapes();
    for (auto& entry : g_reference_fonts) fz_drop_font(g_ctx, entry.second);
    g_reference_fonts.clear();
    if (g_document) { fz_drop_document(g_ctx, g_document); g_document = nullptr; }
    g_document_path.clear();
    fz_drop_context(g_ctx);
    g_ctx = nullptr;
}
