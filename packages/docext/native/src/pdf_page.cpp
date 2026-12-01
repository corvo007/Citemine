// MuPDF page extraction: rendering, structured text with glyph repair, links and embedded images.
#include <napi.h>
#include "stb_image_write.h"
#include <algorithm>
#include <climits>
#include <cmath>
#include <cstring>
#include <limits>
#include <map>
#include <string>
#include <vector>
#include "api.h"
#include "glyph_repair.h"
#include "glyph_rules.h"
#include "glyph_model.h"
#include "image_ops.h"
#include "mupdf_context.h"
#include "native_validation.h"

namespace {

Napi::Object bbox_object(Napi::Env env, fz_rect rect) {
    Napi::Object box = Napi::Object::New(env);
    box.Set("x1", rect.x0); box.Set("y1", rect.y0);
    box.Set("x2", rect.x1); box.Set("y2", rect.y1);
    return box;
}

// "ABCDEF+Times-Bold" → "Times".
std::string font_family(const char* name) {
    if (!name) return "";
    std::string s(name);
    if (s.size() > 7 && s[6] == '+' &&
        std::all_of(s.begin(), s.begin() + 6, [](char c) { return c >= 'A' && c <= 'Z'; }))
        s.erase(0, 7);
    auto pos = s.find_first_of("-,");
    return pos != std::string::npos ? s.substr(0, pos) : s;
}

Napi::Object font_object(Napi::Env env, fz_context* ctx, fz_stext_char* ch) {
    Napi::Object f = Napi::Object::New(env);
    const char* name = fz_font_name(ctx, ch->font);
    f.Set("name", name ? name : "");
    f.Set("family", font_family(name));
    f.Set("size", ch->size);
    f.Set("weight", fz_font_flags(ch->font)->is_bold ? "bold" : "normal");
    f.Set("style", fz_font_flags(ch->font)->is_italic ? "italic" : "normal");
    return f;
}

bool is_space(fz_stext_char* ch) {
    return ch->c == ' ' || ch->c == '\t' || ch->c == '\r' || ch->c == '\n';
}

std::string utf8(int rune) {
    char buf[4];
    int n = fz_runetochar(buf, rune);
    return std::string(buf, n);
}

// The line's font: the most frequent font among characters of the dominant size.
fz_stext_char* representative(const std::vector<fz_stext_char*>& characters) {
    std::map<float, size_t> sizeCounts;
    for (auto* ch : characters)
        if (!is_space(ch) && ch->font && std::isfinite(ch->size)) ++sizeCounts[ch->size];
    if (sizeCounts.empty()) return nullptr;
    float dominantSize = std::max_element(sizeCounts.begin(), sizeCounts.end(),
        [](const auto& a, const auto& b) { return a.second < b.second; })->first;
    std::map<fz_font*, size_t> fontCounts;
    size_t greatest = 0;
    fz_stext_char* chosen = nullptr;
    for (auto* ch : characters) {
        if (is_space(ch) || !ch->font || ch->size != dominantSize) continue;
        size_t count = ++fontCounts[ch->font];
        if (count > greatest) { greatest = count; chosen = ch; }
    }
    return chosen;
}

Napi::Array char_array(Napi::Env env, const std::vector<fz_stext_char*>& characters) {
    Napi::Array chars = Napi::Array::New(env, characters.size());
    for (size_t i = 0; i < characters.size(); ++i) {
        auto* ch = characters[i];
        fz_rect cb = fz_rect_from_quad(ch->quad);
        Napi::Object character = Napi::Object::New(env);
        character.Set("text", utf8(ch->c));
        character.Set("x", cb.x0); character.Set("y", cb.y0);
        character.Set("w", cb.x1 - cb.x0); character.Set("h", cb.y1 - cb.y0);
        character.Set("originX", ch->origin.x); character.Set("originY", ch->origin.y);
        character.Set("size", ch->size);
        chars.Set(static_cast<uint32_t>(i), character);
    }
    return chars;
}

// Sets result.textLines (flat, x/y/w/h) and result.blocks (lines grouped by block, bbox) from
// structured text, both in PDF coordinates with leading and trailing whitespace trimmed.
void set_text(Napi::Env env, fz_context* ctx, fz_stext_page* tp, Napi::Object result) {
    Napi::Array textLines = Napi::Array::New(env);
    Napi::Array blocks = Napi::Array::New(env);
    uint32_t lineIdx = 0;
    uint32_t blockIdx = 0;
    for (fz_stext_block* block = tp->first_block; block; block = block->next) {
        if (block->type != FZ_STEXT_BLOCK_TEXT) continue;
        Napi::Array blockLines = Napi::Array::New(env);
        uint32_t blLineIdx = 0;
        fz_rect blockBbox = fz_empty_rect;
        for (fz_stext_line* line = block->u.t.first_line; line; line = line->next) {
            std::vector<fz_stext_char*> characters;
            for (fz_stext_char* ch = line->first_char; ch; ch = ch->next) characters.push_back(ch);
            auto first = std::find_if_not(characters.begin(), characters.end(), is_space);
            auto last = std::find_if_not(characters.rbegin(), characters.rend(), is_space).base();
            if (first == characters.end()) continue;
            characters = std::vector<fz_stext_char*>(first, last);
            std::string text;
            fz_rect bbox = fz_empty_rect;
            for (fz_stext_char* ch : characters) {
                text += utf8(ch->c);
                bbox = fz_union_rect(bbox, fz_rect_from_quad(ch->quad));
            }
            blockBbox = fz_union_rect(blockBbox, bbox);
            fz_stext_char* font = representative(characters);
            Napi::Array chars = char_array(env, characters);
            Napi::Object direction = Napi::Object::New(env);
            direction.Set("x", line->dir.x); direction.Set("y", line->dir.y);

            Napi::Object flatLine = Napi::Object::New(env);
            flatLine.Set("text", text);
            flatLine.Set("x", bbox.x0);
            flatLine.Set("y", bbox.y0);
            flatLine.Set("w", bbox.x1 - bbox.x0);
            flatLine.Set("h", bbox.y1 - bbox.y0);
            flatLine.Set("chars", chars);
            flatLine.Set("direction", direction);
            flatLine.Set("writingMode", line->wmode);
            if (font) flatLine.Set("font", font_object(env, ctx, font));
            textLines.Set(lineIdx++, flatLine);

            Napi::Object blLine = Napi::Object::New(env);
            blLine.Set("text", text);
            blLine.Set("bbox", bbox_object(env, bbox));
            blLine.Set("chars", chars);
            blLine.Set("direction", direction);
            blLine.Set("writingMode", line->wmode);
            if (font) blLine.Set("font", font_object(env, ctx, font));
            blockLines.Set(blLineIdx++, blLine);
        }
        if (blLineIdx > 0) {
            Napi::Object blk = Napi::Object::New(env);
            blk.Set("bbox", bbox_object(env, blockBbox));
            blk.Set("lines", blockLines);
            blocks.Set(blockIdx++, blk);
        }
    }
    result.Set("textLines", textLines);
    result.Set("blocks", blocks);
}

Napi::Array link_array(Napi::Env env, fz_link* links) {
    Napi::Array result = Napi::Array::New(env);
    uint32_t index = 0;
    for (fz_link* link = links; link; link = link->next) {
        if (!link->uri || !*link->uri) continue;
        Napi::Object entry = Napi::Object::New(env);
        entry.Set("bbox", bbox_object(env, link->rect));
        entry.Set("uri", link->uri);
        result.Set(index++, entry);
    }
    return result;
}

// Pixmap rows into a contiguous RGB buffer (the pixmap stride may exceed w*3).
Napi::Buffer<uint8_t> rgb_buffer(Napi::Env env, fz_context* ctx, fz_pixmap* pix) {
    int w = fz_pixmap_width(ctx, pix);
    int h = fz_pixmap_height(ctx, pix);
    int stride = fz_pixmap_stride(ctx, pix);
    const unsigned char* samples = fz_pixmap_samples(ctx, pix);
    auto buffer = Napi::Buffer<uint8_t>::New(env, static_cast<size_t>(w) * h * 3);
    if (buffer.IsEmpty()) throw std::runtime_error("Cannot allocate rendered RGB buffer");
    for (int y = 0; y < h; y++)
        std::memcpy(buffer.Data() + static_cast<size_t>(y) * w * 3, samples + static_cast<size_t>(y) * stride, w * 3);
    return buffer;
}

}  // namespace

// getPageCount(pdfPath) → number
Napi::Value GetPageCount(const Napi::CallbackInfo& info) {
    std::string pdfPath = string_arg(info, 0);
    mupdf::Lock lock;
    fz_context* ctx = lock.ctx();
    int count = 0;
    mupdf::guarded(ctx, "MuPDF error", [&] { count = fz_count_pages(ctx, mupdf::document(ctx, pdfPath)); });
    return Napi::Number::New(info.Env(), count);
}

// extractPage(pdfPath, pageNum, zoom) → { rgbBuffer, width, height, remappedGlyphs, suspectGlyphs,
// pageWidth, pageHeight, textLines, blocks, links }
Napi::Value ExtractPage(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = string_arg(info, 0);
    int pageNum = integer_arg(info, 1, 0);
    double requestedZoom = number_arg(info, 2);
    if (requestedZoom <= 0 || requestedZoom > std::numeric_limits<float>::max())
        throw std::invalid_argument("Zoom must be positive and representable as float");
    float zoom = static_cast<float>(requestedZoom);
    if (zoom <= 0) throw std::invalid_argument("Zoom is too small to represent as float");

    mupdf::Lock lock;
    fz_context* ctx = lock.ctx();
    fz_page* page = nullptr;
    fz_display_list* list = nullptr;
    fz_pixmap* pix = nullptr;
    fz_stext_page* tp = nullptr;
    fz_link* pageLinks = nullptr;
    fz_var(page);
    fz_var(list);
    fz_var(pix);
    fz_var(tp);
    fz_var(pageLinks);
    Napi::Object result = Napi::Object::New(env);

    // The page number and zoom only: the file path is the user's.
    crash_breadcrumb("docext.render", "MuPDF page " + std::to_string(pageNum) + " at zoom " + std::to_string(zoom));
    mupdf::guarded(ctx, "MuPDF error", [&] {
        page = fz_load_page(ctx, mupdf::document(ctx, pdfPath), pageNum);
        fz_rect pageBounds = fz_bound_page(ctx, page);
        double renderW = std::ceil((pageBounds.x1 - pageBounds.x0) * requestedZoom) + 2;
        double renderH = std::ceil((pageBounds.y1 - pageBounds.y0) * requestedZoom) + 2;
        if (!std::isfinite(renderW) || !std::isfinite(renderH) || renderW <= 0 || renderH <= 0 ||
            renderW * renderH > INT_MAX / 3)
            fz_throw(ctx, FZ_ERROR_ARGUMENT, "Rendered page exceeds native pixel indexing");

        // Interpret the page once; rendering, text and glyph collection replay the list.
        list = fz_new_display_list_from_page(ctx, page);
        pix = fz_new_pixmap_from_display_list(ctx, list, fz_scale(zoom, zoom), fz_device_rgb(ctx), 0);
        result.Set("rgbBuffer", rgb_buffer(env, ctx, pix));
        result.Set("width", fz_pixmap_width(ctx, pix));
        result.Set("height", fz_pixmap_height(ctx, pix));

        fz_stext_options opts;
        memset(&opts, 0, sizeof(opts));
        opts.flags = FZ_STEXT_PRESERVE_WHITESPACE;
        tp = fz_new_stext_page_from_display_list(ctx, list, &opts);
        int remappedGlyphs = 0;
        std::vector<fz_rect> suspects;
        if (glyph::rules_active() || glyph::glyph_model_active())
            remappedGlyphs = glyph::apply(ctx, glyph::collect(ctx, list), tp, suspects);
        result.Set("remappedGlyphs", remappedGlyphs);
        Napi::Array suspectGlyphs = Napi::Array::New(env, suspects.size());
        for (size_t i = 0; i < suspects.size(); ++i) suspectGlyphs.Set(static_cast<uint32_t>(i), bbox_object(env, suspects[i]));
        result.Set("suspectGlyphs", suspectGlyphs);

        // Page dimensions in PDF units (unzoomed)
        result.Set("pageWidth", pageBounds.x1 - pageBounds.x0);
        result.Set("pageHeight", pageBounds.y1 - pageBounds.y0);
        set_text(env, ctx, tp, result);
        pageLinks = fz_load_links(ctx, page);
        result.Set("links", link_array(env, pageLinks));
    }, [&] {
        if (pageLinks) fz_drop_link(ctx, pageLinks);
        if (tp) fz_drop_stext_page(ctx, tp);
        if (pix) fz_drop_pixmap(ctx, pix);
        if (list) fz_drop_display_list(ctx, list);
        if (page) fz_drop_page(ctx, page);
    });
    return result;
}

// extractImages(pdfPath, pageNum, outDir, prefix, minDim, jpegQuality)
// → [{ filePath, width, height, bbox: {x1,y1,x2,y2} }]
// Decodes the page's embedded images of at least minDim pixels per side and saves them as JPEG.
Napi::Value ExtractImages(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = string_arg(info, 0);
    int pageNum = integer_arg(info, 1, 0);
    std::string outDir = string_arg(info, 2);
    std::string prefix = string_arg(info, 3);
    if (prefix.find_first_of("/\\") != std::string::npos)
        throw std::invalid_argument("Image prefix must be a filename component");
    int minDim = integer_arg(info, 4, 1);
    int jpegQuality = info.Length() > 5 && !info[5].IsUndefined() ? integer_arg(info, 5, 1, 100) : 85;

    mupdf::Lock lock;
    fz_context* ctx = lock.ctx();
    fz_page* page = nullptr;
    fz_stext_page* tp = nullptr;
    fz_pixmap* pix = nullptr;
    fz_var(page);
    fz_var(tp);
    fz_var(pix);
    // Outside the guarded body: MuPDF errors unwind with longjmp, which skips destructors.
    std::vector<uint8_t> contiguous;
    std::string filePath;
    Napi::Array result = Napi::Array::New(env);

    mupdf::guarded(ctx, "MuPDF image extraction error", [&] {
        page = fz_load_page(ctx, mupdf::document(ctx, pdfPath), pageNum);
        fz_stext_options opts;
        memset(&opts, 0, sizeof(opts));
        opts.flags = FZ_STEXT_PRESERVE_IMAGES | FZ_STEXT_PRESERVE_WHITESPACE;
        tp = fz_new_stext_page_from_page(ctx, page, &opts);

        uint32_t idx = 0;
        int imgIdx = 0;
        for (fz_stext_block* block = tp->first_block; block; block = block->next) {
            if (block->type != FZ_STEXT_BLOCK_IMAGE) continue;
            int sourceImageIndex = imgIdx++;
            fz_image* img = block->u.i.image;
            if (!img || img->w < minDim || img->h < minDim) continue;

            // Decode to a pixmap (handles all formats: flate, jpeg, jbig2, etc.)
            pix = fz_get_pixmap_from_image(ctx, img, nullptr, nullptr, nullptr, nullptr);
            if (!pix) continue;
            // An alpha-only mask (a soft mask or stencil drawn as an image) has no colours to save, and
            // fz_convert_pixmap reads past its samples: MuPDF 1.27 falls back to fast_gray_to_rgb with
            // a source of one alpha channel, which crashed the process on real papers.
            if (!pix->colorspace) {
                fz_drop_pixmap(ctx, pix);
                pix = nullptr;
                continue;
            }
            int w = fz_pixmap_width(ctx, pix);
            int h = fz_pixmap_height(ctx, pix);
            if (w <= 0 || h <= 0 || static_cast<uint64_t>(w) * h > INT_MAX / 3)
                fz_throw(ctx, FZ_ERROR_LIMIT, "Image dimensions exceed native pixel indexing");

            // Convert to RGB if needed (some images are CMYK or grayscale)
            if (pix->n != 3 || pix->alpha) {
                // MuPDF cannot discard alpha-only masks during colorspace conversion.
                fz_pixmap* rgbPix = fz_convert_pixmap(ctx, pix, fz_device_rgb(ctx), nullptr, nullptr, fz_default_color_params, 1);
                fz_drop_pixmap(ctx, pix);
                pix = rgbPix;
                w = fz_pixmap_width(ctx, pix);
                h = fz_pixmap_height(ctx, pix);
            }

            unsigned char* samples = fz_pixmap_samples(ctx, pix);
            int stride = fz_pixmap_stride(ctx, pix);
            // Composite premultiplied RGBA on white for JPEG; retain all RGB samples.
            const uint8_t* writeData = samples;
            if (pix->alpha) {
                if (pix->n != 4)
                    fz_throw(ctx, FZ_ERROR_FORMAT, "Expected RGBA after image conversion");
                contiguous.resize(w * h * 3);
                for (int y = 0; y < h; y++) {
                    for (int x = 0; x < w; x++) {
                        const auto* pixel = samples + static_cast<size_t>(y) * stride + static_cast<size_t>(x) * 4;
                        for (int c = 0; c < 3; c++)
                            contiguous[(y * w + x) * 3 + c] =
                                static_cast<uint8_t>(std::min(255, pixel[c] + 255 - pixel[3]));
                    }
                }
                writeData = contiguous.data();
            } else if (stride != w * 3) {
                contiguous.resize(w * h * 3);
                for (int y = 0; y < h; y++)
                    memcpy(&contiguous[y * w * 3], samples + y * stride, w * 3);
                writeData = contiguous.data();
            }

            filePath = outDir + "/" + prefix + "_p" + std::to_string(pageNum)
                + "_" + std::to_string(sourceImageIndex) + ".jpg";
            write_image_atomic(filePath, [&](auto callback, void* context) {
                return stbi_write_jpg_to_func(callback, context, w, h, 3, writeData, jpegQuality);
            });
            fz_drop_pixmap(ctx, pix);
            pix = nullptr;

            Napi::Object entry = Napi::Object::New(env);
            entry.Set("filePath", filePath);
            entry.Set("width", w);
            entry.Set("height", h);
            entry.Set("bbox", bbox_object(env, block->bbox));
            result.Set(idx++, entry);
        }
    }, [&] {
        if (pix) fz_drop_pixmap(ctx, pix);
        if (tp) fz_drop_stext_page(ctx, tp);
        if (page) fz_drop_page(ctx, page);
    });
    return result;
}
