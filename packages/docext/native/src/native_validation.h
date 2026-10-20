#pragma once
#include <napi.h>
#include <cmath>
#include <climits>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <functional>

static double number_arg(const Napi::CallbackInfo& info, size_t index) {
    if (index >= info.Length() || !info[index].IsNumber())
        throw std::invalid_argument("Expected a finite numeric argument at index " + std::to_string(index));
    double value = info[index].As<Napi::Number>().DoubleValue();
    if (!std::isfinite(value)) throw std::invalid_argument("Numeric arguments must be finite");
    return value;
}

static int integer_arg(const Napi::CallbackInfo& info, size_t index, int minimum, int maximum = INT_MAX) {
    double value = number_arg(info, index);
    if (std::floor(value) != value || value < minimum || value > maximum)
        throw std::invalid_argument("Integer argument outside valid range at index " + std::to_string(index));
    return static_cast<int>(value);
}

static std::string string_arg(const Napi::CallbackInfo& info, size_t index) {
    if (index >= info.Length() || !info[index].IsString())
        throw std::invalid_argument("Expected a string argument at index " + std::to_string(index));
    auto value = info[index].As<Napi::String>().Utf8Value();
    if (value.empty() || value.find('\0') != std::string::npos)
        throw std::invalid_argument("String arguments must be nonempty and contain no NUL");
    return value;
}

static bool bool_arg(const Napi::CallbackInfo& info, size_t index, bool fallback) {
    if (index >= info.Length() || info[index].IsUndefined()) return fallback;
    if (!info[index].IsBoolean()) throw std::invalid_argument("Expected a boolean argument");
    return info[index].As<Napi::Boolean>().Value();
}

static size_t rgb_size(int width, int height) {
    // stb and NCNN use signed integer strides and pixel indices internally.
    if (width <= 0 || height <= 0 || static_cast<uint64_t>(width) * height > INT_MAX / 3)
        throw std::invalid_argument("RGB dimensions must be positive and fit native pixel indexing");
    return static_cast<size_t>(width) * height * 3;
}

struct RgbInput {
    Napi::Buffer<uint8_t> buffer;
    int width, height;
    size_t bytes;
};

static RgbInput rgb_args(const Napi::CallbackInfo& info) {
    if (info.Length() < 3 || !info[0].IsBuffer())
        throw std::invalid_argument("Expected RGB Buffer, width and height");
    int width = integer_arg(info, 1, 1), height = integer_arg(info, 2, 1);
    auto buffer = info[0].As<Napi::Buffer<uint8_t>>();
    size_t bytes = rgb_size(width, height);
    if (buffer.Length() != bytes) throw std::invalid_argument("RGB Buffer length must equal width * height * 3");
    return {buffer, width, height, bytes};
}

struct PixelCrop { int x, y, width, height; };

static PixelCrop crop_args(const Napi::CallbackInfo& info, int width, int height) {
    double x1 = number_arg(info, 3), y1 = number_arg(info, 4);
    double x2 = number_arg(info, 5), y2 = number_arg(info, 6);
    if (x2 <= x1 || y2 <= y1) throw std::invalid_argument("Crop must have positive area");
    int left = static_cast<int>(std::floor(std::clamp(x1, 0.0, static_cast<double>(width))));
    int top = static_cast<int>(std::floor(std::clamp(y1, 0.0, static_cast<double>(height))));
    int right = static_cast<int>(std::ceil(std::clamp(x2, 0.0, static_cast<double>(width))));
    int bottom = static_cast<int>(std::ceil(std::clamp(y2, 0.0, static_cast<double>(height))));
    if (left >= right || top >= bottom) throw std::invalid_argument("Crop does not intersect image");
    return {left, top, right - left, bottom - top};
}

static void file_write_callback(void* context, void* data, int size) {
    std::fwrite(data, 1, static_cast<size_t>(size), static_cast<FILE*>(context));
}

static void write_image_atomic(const std::string& destination,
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

template <Napi::Value (*Callback)(const Napi::CallbackInfo&)>
static Napi::Value checked_callback(const Napi::CallbackInfo& info) {
    try {
        return Callback(info);
    } catch (const std::exception& error) {
        Napi::Error::New(info.Env(), error.what()).ThrowAsJavaScriptException();
    } catch (...) {
        Napi::Error::New(info.Env(), "Native operation failed with an unknown exception").ThrowAsJavaScriptException();
    }
    return info.Env().Undefined();
}
