// Glyph exports: the repair rules extractPage applies, and the inspection tools that build them.
#include <napi.h>
#include <cmath>
#include <mutex>
#include <string>
#include "api.h"
#include "glyph_fingerprint.h"
#include "glyph_repair.h"
#include "glyph_rules.h"
#include "glyph_model.h"
#include "mupdf_context.h"
#include "native_validation.h"

namespace {

[[noreturn]] void invalid(const char* field, uint32_t index, const char* expected) {
    throw std::invalid_argument(std::string("configureGlyphs: ") + field + "[" + std::to_string(index) + "] " + expected);
}

Napi::Array array_field(Napi::Object object, const char* field) {
    Napi::Value value = object.Get(field);
    if (!value.IsArray()) throw std::invalid_argument(std::string("configureGlyphs: ") + field + " must be an array");
    return value.As<Napi::Array>();
}

// The two members of a [key, value] row.
std::pair<Napi::Value, Napi::Value> row(Napi::Value value, const char* field, uint32_t index) {
    if (!value.IsArray() || value.As<Napi::Array>().Length() != 2) invalid(field, index, "must be a [key, value] pair");
    Napi::Array pair = value.As<Napi::Array>();
    return {pair.Get(0u), pair.Get(1u)};
}

int code_point(Napi::Value value, const char* field, uint32_t index) {
    double number = value.IsNumber() ? value.As<Napi::Number>().DoubleValue() : 0;
    if (std::floor(number) != number || number < 1 || number > 0x10FFFF) invalid(field, index, "needs Unicode code points");
    return static_cast<int>(number);
}

// What a glyph shows: a code point, or text of one to four characters (a ligature such as "fi").
glyph::Text text_value(Napi::Value value, const char* field, uint32_t index) {
    if (value.IsNumber()) return {code_point(value, field, index)};
    std::string utf8 = value.IsString() ? value.As<Napi::String>().Utf8Value() : "";
    glyph::Text runes;
    for (const char* p = utf8.c_str(); *p;) {
        int rune = 0;
        p += fz_chartorune(&rune, p);
        if (rune <= 0 || rune == 0xFFFD) invalid(field, index, "needs valid UTF-8 text");
        runes.push_back(rune);
    }
    if (runes.empty() || runes.size() > 4) invalid(field, index, "needs a code point or one to four characters");
    return runes;
}

std::string glyph_name(Napi::Value value, const char* field, uint32_t index) {
    std::string name = value.IsString() ? value.As<Napi::String>().Utf8Value() : "";
    if (name.empty() || name.size() >= 64) invalid(field, index, "needs a glyph name of 1 to 63 bytes");
    return name;
}

std::regex pattern(const std::string& source, const char* field) {
    try {
        return std::regex(source, std::regex::ECMAScript | std::regex::optimize);
    } catch (const std::regex_error& error) {
        throw std::invalid_argument(std::string("configureGlyphs: ") + field + " is not a valid pattern: " + error.what());
    }
}

std::unordered_map<std::string, int> name_table(Napi::Array rows, const char* field) {
    std::unordered_map<std::string, int> names;
    for (uint32_t i = 0; i < rows.Length(); ++i) {
        auto [name, codePoint] = row(rows.Get(i), field, i);
        names[glyph_name(name, field, i)] = code_point(codePoint, field, i);
    }
    return names;
}

std::unordered_map<std::string, glyph::Text> text_table(Napi::Array rows, const char* field) {
    std::unordered_map<std::string, glyph::Text> names;
    for (uint32_t i = 0; i < rows.Length(); ++i) {
        auto [name, text] = row(rows.Get(i), field, i);
        names[glyph_name(name, field, i)] = text_value(text, field, i);
    }
    return names;
}

glyph::Rules parse_rules(Napi::Object config) {
    glyph::Rules rules;
    Napi::Array fingerprints = array_field(config, "fingerprints");
    for (uint32_t i = 0; i < fingerprints.Length(); ++i) {
        auto [fp, text] = row(fingerprints.Get(i), "fingerprints", i);
        std::string key = fp.IsString() ? fp.As<Napi::String>().Utf8Value() : "";
        if (key.size() != 16 || key.find_first_not_of("0123456789abcdef") != std::string::npos)
            invalid("fingerprints", i, "needs a fingerprint of 16 lowercase hex characters");
        rules.fingerprints[key] = text_value(text, "fingerprints", i);
    }

    rules.names = name_table(array_field(config, "names"), "names");

    Napi::Array scoped = array_field(config, "scopedNames");
    for (uint32_t i = 0; i < scoped.Length(); ++i) {
        Napi::Value group = scoped.Get(i);
        if (!group.IsObject()) invalid("scopedNames", i, "must be { fonts, names }");
        Napi::Value fonts = group.As<Napi::Object>().Get("fonts");
        if (!fonts.IsString() || fonts.As<Napi::String>().Utf8Value().empty()) invalid("scopedNames", i, "needs a fonts pattern");
        rules.scopedNames.emplace_back(pattern(fonts.As<Napi::String>().Utf8Value(), "scopedNames.fonts"),
                                       text_table(array_field(group.As<Napi::Object>(), "names"), "scopedNames.names"));
    }

    Napi::Array encodings = array_field(config, "encodings");
    for (uint32_t i = 0; i < encodings.Length(); ++i) {
        Napi::Value family = encodings.Get(i);
        if (!family.IsObject()) invalid("encodings", i, "must be { prefix, encoding }");
        Napi::Value prefix = family.As<Napi::Object>().Get("prefix");
        if (!prefix.IsString() || prefix.As<Napi::String>().Utf8Value().empty()) invalid("encodings", i, "needs a font name prefix");
        Napi::Array codes = array_field(family.As<Napi::Object>(), "encoding");
        std::unordered_map<int, int> encoding;
        for (uint32_t j = 0; j < codes.Length(); ++j) {
            auto [code, codePoint] = row(codes.Get(j), "encoding", j);
            encoding[code_point(code, "encoding", j)] = code_point(codePoint, "encoding", j);
        }
        rules.encodings.emplace_back(prefix.As<Napi::String>().Utf8Value(), std::move(encoding));
    }

    Napi::Value suspectFonts = config.Get("suspectFonts");
    if (!suspectFonts.IsString()) throw std::invalid_argument("configureGlyphs: suspectFonts must be a string");
    std::string suspect = suspectFonts.As<Napi::String>().Utf8Value();
    if (!suspect.empty()) rules.suspectFonts = pattern(suspect, "suspectFonts");
    return rules;
}

Napi::Value glyph_bitmap(Napi::Env env, fz_context* ctx, fz_font* font, int gid, int size) {
    fz_matrix trm = fz_make_matrix(static_cast<float>(size), 0, 0, -static_cast<float>(size), 0, 0);
    fz_pixmap* glyph = fz_render_glyph_pixmap(ctx, font, gid, &trm, nullptr, 8);
    if (!glyph) return env.Null();
    int w = fz_pixmap_width(ctx, glyph), h = fz_pixmap_height(ctx, glyph);
    int stride = fz_pixmap_stride(ctx, glyph), n = fz_pixmap_components(ctx, glyph);
    int left = fz_pixmap_x(ctx, glyph), top = fz_pixmap_y(ctx, glyph);
    const unsigned char* samples = fz_pixmap_samples(ctx, glyph);
    auto data = Napi::Buffer<uint8_t>::New(env, static_cast<size_t>(w) * h);
    for (int y = 0; y < h; ++y)
        for (int x = 0; x < w; ++x) data.Data()[y * w + x] = samples[y * stride + x * n + n - 1];
    fz_drop_pixmap(ctx, glyph);
    Napi::Object bitmap = Napi::Object::New(env);
    bitmap.Set("width", w);
    bitmap.Set("height", h);
    bitmap.Set("left", left);
    bitmap.Set("top", top);
    bitmap.Set("data", data);
    return bitmap;
}

}  // namespace

// configureGlyphs({ fingerprints, names, scopedNames, encodings, suspectFonts }) — validates the
// whole set, then replaces the rules extractPage applies.
Napi::Value ConfigureGlyphs(const Napi::CallbackInfo& info) {
    if (info.Length() < 1 || !info[0].IsObject()) throw std::invalid_argument("Expected a glyph rules object");
    glyph::Rules rules = parse_rules(info[0].As<Napi::Object>());
    std::lock_guard<std::mutex> lock(mupdf::mutex());
    glyph::set_rules(std::move(rules));
    return info.Env().Undefined();
}

// initGlyphModel(modelPath, classes, threshold, temperature)
Napi::Value InitGlyphModel(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string modelPath = string_arg(info, 0);
    if (info.Length() < 2 || !info[1].IsArray()) {
        throw std::invalid_argument("initGlyphModel: expected classes array as argument 1");
    }
    Napi::Array clsArr = info[1].As<Napi::Array>();
    std::vector<std::string> classes;
    classes.reserve(clsArr.Length());
    for (uint32_t i = 0; i < clsArr.Length(); ++i) {
        classes.push_back(clsArr.Get(i).As<Napi::String>().Utf8Value());
    }
    float threshold = info.Length() > 2 && info[2].IsNumber() ? info[2].As<Napi::Number>().FloatValue() : 0.825f;
    float temperature = info.Length() > 3 && info[3].IsNumber() ? info[3].As<Napi::Number>().FloatValue() : 0.83405f;

    glyph::init_glyph_model(modelPath, classes, threshold, temperature);
    return env.Undefined();
}

// inspectGlyphs(pdfPath, pageNum, renderSize) → unique glyphs on the page with fingerprints,
// claimed Unicode and (renderSize > 0) an alpha bitmap, for building and auditing the glyph map.
Napi::Value InspectGlyphs(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string pdfPath = string_arg(info, 0);
    int pageNum = integer_arg(info, 1, 0);
    int renderSize = integer_arg(info, 2, 0, 512);

    mupdf::Lock lock;
    fz_context* ctx = lock.ctx();
    fz_page* page = nullptr;
    fz_display_list* list = nullptr;
    fz_var(page);
    fz_var(list);
    Napi::Array result = Napi::Array::New(env);
    mupdf::guarded(ctx, "MuPDF glyph inspection error", [&] {
        page = fz_load_page(ctx, mupdf::document(ctx, pdfPath), pageNum);
        list = fz_new_display_list_from_page(ctx, page);
        uint32_t index = 0;
        for (const auto& entry : glyph::collect(ctx, list)) {
            const glyph::GlyphUse& use = entry.second;
            char glyphName[64];
            fz_get_glyph_name(ctx, use.font, use.gid, glyphName, sizeof(glyphName));
            const char* fontName = fz_font_name(ctx, use.font);
            Napi::Object item = Napi::Object::New(env);
            item.Set("fontName", fontName ? fontName : "");
            item.Set("gid", use.gid);
            item.Set("glyphName", glyphName);
            item.Set("unicode", use.ucs);
            item.Set("code", use.code);
            item.Set("ligature", use.ligature);
            item.Set("count", use.count);
            item.Set("fingerprint", glyph::fingerprint(ctx, use.font, use.gid));
            glyph::Text text = glyph::target(ctx, use.font, use.gid);
            int mapped = text.empty() ? glyph::family_target(ctx, use.font, use.gid, use.code, use.ucs < 0 ? 0xFFFD : use.ucs)
                                      : text[0];
            item.Set("mapped", mapped);
            item.Set("bitmap", renderSize > 0 ? glyph_bitmap(env, ctx, use.font, use.gid, renderSize) : env.Null());
            Napi::Array placements = Napi::Array::New(env, use.placements.size());
            for (size_t i = 0; i < use.placements.size(); ++i) {
                Napi::Object at = Napi::Object::New(env);
                at.Set("x", use.placements[i].origin.x);
                at.Set("y", use.placements[i].origin.y);
                at.Set("unicode", use.placements[i].ucs);
                placements.Set(static_cast<uint32_t>(i), at);
            }
            item.Set("placements", placements);
            result.Set(index++, item);
        }
    }, [&] {
        if (list) fz_drop_display_list(ctx, list);
        if (page) fz_drop_page(ctx, page);
    });
    return result;
}

// fontFingerprints(source, codePoints) → outline fingerprint per code point ("" when the font
// lacks it), for building reference glyph indexes from fonts with a trustworthy cmap.
Napi::Value FontFingerprints(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string source = string_arg(info, 0);
    if (info.Length() < 2 || !info[1].IsArray()) throw std::invalid_argument("Expected a code point array");
    Napi::Array codePoints = info[1].As<Napi::Array>();
    mupdf::Lock lock;
    fz_context* ctx = lock.ctx();
    Napi::Array result = Napi::Array::New(env, codePoints.Length());
    mupdf::guarded(ctx, "MuPDF font error", [&] {
        fz_font* font = mupdf::reference_font(ctx, source);
        for (uint32_t i = 0; i < codePoints.Length(); ++i) {
            Napi::Value cp = codePoints.Get(i);
            if (!cp.IsNumber()) throw std::invalid_argument("Code points must be numbers");
            int gid = fz_encode_character(ctx, font, cp.As<Napi::Number>().Int32Value());
            result.Set(i, gid > 0 ? glyph::fingerprint(ctx, font, gid) : std::string());
        }
    });
    return result;
}

// renderFontGlyph(source, codePoint, size) → bitmap of a reference font's character with its
// fingerprint and glyph name, or null when the font has no glyph for it.
Napi::Value RenderFontGlyph(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string source = string_arg(info, 0);
    int codePoint = integer_arg(info, 1, 1, 0x10FFFF);
    int size = integer_arg(info, 2, 1, 512);
    mupdf::Lock lock;
    fz_context* ctx = lock.ctx();
    Napi::Value result = env.Null();
    mupdf::guarded(ctx, "MuPDF font error", [&] {
        fz_font* font = mupdf::reference_font(ctx, source);
        int gid = fz_encode_character(ctx, font, codePoint);
        if (gid <= 0) return;
        result = glyph_bitmap(env, ctx, font, gid, size);
        if (!result.IsObject()) return;
        char glyphName[64];
        fz_get_glyph_name(ctx, font, gid, glyphName, sizeof(glyphName));
        Napi::Object item = result.As<Napi::Object>();
        item.Set("fingerprint", glyph::fingerprint(ctx, font, gid));
        item.Set("glyphName", glyphName);
        item.Set("nameUnicode", fz_unicode_from_glyph_name_strict(glyphName));
    });
    return result;
}
