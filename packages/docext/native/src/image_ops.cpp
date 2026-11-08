// RGB crops and rotation, PNG output (stb_image_write) and atomic image writes.
#ifdef _WIN32
  #define NOMINMAX
  #define WIN32_LEAN_AND_MEAN
  #include <windows.h>
#endif
#include <napi.h>
#include "stb_image_write.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include "api.h"
#include "image_ops.h"
#include "native_validation.h"

void crop_rgb(const uint8_t* src, int sw, int sh, int cx, int cy, int cw, int ch, std::vector<uint8_t>& dst) {
    int x1 = std::max(0, std::min(cx, sw - 1));
    int y1 = std::max(0, std::min(cy, sh - 1));
    int x2 = std::max(0, std::min(cx + cw, sw));
    int y2 = std::max(0, std::min(cy + ch, sh));
    int w = x2 - x1;
    int h = y2 - y1;
    if (w <= 0 || h <= 0) { dst.clear(); return; }
    dst.resize(w * h * 3);
    for (int y = 0; y < h; y++) {
        memcpy(&dst[y * w * 3], &src[((y1 + y) * sw + x1) * 3], w * 3);
    }
}

static void file_write_callback(void* context, void* data, int size) {
    std::fwrite(data, 1, static_cast<size_t>(size), static_cast<FILE*>(context));
}

void write_image_atomic(const std::string& destination,
                        const std::function<int(void (*)(void*, void*, int), void*)>& encode) {
    static std::atomic<uint64_t> sequence{0};
    auto suffix = std::to_string(std::chrono::steady_clock::now().time_since_epoch().count())
        + "-" + std::to_string(sequence++);
    auto path = std::filesystem::u8path(destination);
    auto temporary = std::filesystem::u8path(destination + "." + suffix + ".tmp");
#ifdef _WIN32
    FILE* stream = _wfopen(temporary.c_str(), L"wbx");
#else
    FILE* stream = std::fopen(temporary.c_str(), "wbx");
#endif
    if (!stream) throw std::runtime_error("Cannot create image file: " + destination);
    int ok = encode(file_write_callback, stream);
    bool failed = !ok || std::ferror(stream);
    if (std::fflush(stream) != 0) failed = true;
    if (std::fclose(stream) != 0) failed = true;
    std::error_code error;
    if (!failed) {
#ifdef _WIN32
        if (!MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
            error = std::error_code(GetLastError(), std::system_category());
#else
        std::filesystem::rename(temporary, path, error);
#endif
    }
    if (failed || error) {
        std::error_code ignored;
        std::filesystem::remove(temporary, ignored);
        throw std::runtime_error("Failed to save image atomically: " + destination);
    }
}

// 90° clockwise rotation of a packed RGB image.
static void rotate90cw_rgb(const uint8_t* src, int sw, int sh, std::vector<uint8_t>& dst) {
    dst.resize(sw * sh * 3);
    for (int y = 0; y < sh; y++) {
        for (int x = 0; x < sw; x++) {
            int di = (x * sh + (sh - 1 - y)) * 3;
            int si = (y * sw + x) * 3;
            dst[di] = src[si]; dst[di+1] = src[si+1]; dst[di+2] = src[si+2];
        }
    }
}

// cropAndSavePng(rgbBuffer, pageW, pageH, x1, y1, x2, y2, filePath) — crop from RGB, save PNG
Napi::Value CropAndSavePng(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto input = rgb_args(info);
    auto crop = crop_args(info, input.width, input.height);
    std::string filePath = string_arg(info, 7);
    std::vector<uint8_t> cropPixels;
    crop_rgb(input.buffer.Data(), input.width, input.height, crop.x, crop.y, crop.width, crop.height, cropPixels);
    // stb's deflate is plain and, by default, tries all five PNG filters per row; the figure and
    // table crops are lossless either way, so the cheaper settings only cost file size.
    stbi_write_png_compression_level = 2;
    stbi_write_force_png_filter = 1;
    write_image_atomic(filePath, [&](auto callback, void* context) {
        return stbi_write_png_to_func(callback, context, crop.width, crop.height, 3,
                                     cropPixels.data(), crop.width * 3);
    });
    return Napi::Boolean::New(env, true);
}

// cropRotateRgb(rgbBuffer, pageW, pageH, x1, y1, x2, y2, rotateCW) → { rgbBuffer, width, height }
Napi::Value CropRotateRgb(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto input = rgb_args(info);
    auto crop = crop_args(info, input.width, input.height);
    int rotate = integer_arg(info, 7, 0, 90);
    if (rotate != 0 && rotate != 90) throw std::invalid_argument("Only 0 and 90 degree rotation supported");
    int cw = crop.width, ch = crop.height;
    std::vector<uint8_t> cropPixels;
    crop_rgb(input.buffer.Data(), input.width, input.height, crop.x, crop.y, cw, ch, cropPixels);

    int outW = cw, outH = ch;
    std::vector<uint8_t> rotated;

    if (rotate == 90) {
        rotate90cw_rgb(cropPixels.data(), cw, ch, rotated);
        outW = ch; outH = cw;
    }

    const auto& outPixels = (rotate == 90) ? rotated : cropPixels;
    Napi::Object result = Napi::Object::New(env);
    result.Set("rgbBuffer", Napi::Buffer<uint8_t>::Copy(env, outPixels.data(), outPixels.size()));
    result.Set("width", outW);
    result.Set("height", outH);
    return result;
}
