#pragma once
// Argument checks shared by every exported function. Failures throw std::invalid_argument, which
// checked_callback turns into a JavaScript Error.
#include <napi.h>
#include <cmath>
#include <climits>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <algorithm>

inline double number_arg(const Napi::CallbackInfo& info, size_t index) {
    if (index >= info.Length() || !info[index].IsNumber())
        throw std::invalid_argument("Expected a finite numeric argument at index " + std::to_string(index));
    double value = info[index].As<Napi::Number>().DoubleValue();
    if (!std::isfinite(value)) throw std::invalid_argument("Numeric arguments must be finite");
    return value;
}

inline int integer_arg(const Napi::CallbackInfo& info, size_t index, int minimum, int maximum = INT_MAX) {
    double value = number_arg(info, index);
    if (std::floor(value) != value || value < minimum || value > maximum)
        throw std::invalid_argument("Integer argument outside valid range at index " + std::to_string(index));
    return static_cast<int>(value);
}

inline std::string string_arg(const Napi::CallbackInfo& info, size_t index) {
    if (index >= info.Length() || !info[index].IsString())
        throw std::invalid_argument("Expected a string argument at index " + std::to_string(index));
    auto value = info[index].As<Napi::String>().Utf8Value();
    if (value.empty() || value.find('\0') != std::string::npos)
        throw std::invalid_argument("String arguments must be nonempty and contain no NUL");
    return value;
}

inline bool bool_arg(const Napi::CallbackInfo& info, size_t index, bool fallback) {
    if (index >= info.Length() || info[index].IsUndefined()) return fallback;
    if (!info[index].IsBoolean()) throw std::invalid_argument("Expected a boolean argument");
    return info[index].As<Napi::Boolean>().Value();
}

inline size_t rgb_size(int width, int height) {
    // stb and the model input resize use signed integer strides and pixel indices internally.
    if (width <= 0 || height <= 0 || static_cast<uint64_t>(width) * height > INT_MAX / 3)
        throw std::invalid_argument("RGB dimensions must be positive and fit native pixel indexing");
    return static_cast<size_t>(width) * height * 3;
}

struct RgbInput {
    Napi::Buffer<uint8_t> buffer;
    int width, height;
    size_t bytes;
};

inline RgbInput rgb_args(const Napi::CallbackInfo& info) {
    if (info.Length() < 3 || !info[0].IsBuffer())
        throw std::invalid_argument("Expected RGB Buffer, width and height");
    int width = integer_arg(info, 1, 1), height = integer_arg(info, 2, 1);
    auto buffer = info[0].As<Napi::Buffer<uint8_t>>();
    size_t bytes = rgb_size(width, height);
    if (buffer.Length() != bytes) throw std::invalid_argument("RGB Buffer length must equal width * height * 3");
    return {buffer, width, height, bytes};
}

struct PixelCrop { int x, y, width, height; };

inline PixelCrop crop_args(const Napi::CallbackInfo& info, int width, int height) {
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

template <Napi::Value (*Callback)(const Napi::CallbackInfo&)>
Napi::Value checked_callback(const Napi::CallbackInfo& info) {
    try {
        return Callback(info);
    } catch (const std::exception& error) {
        Napi::Error::New(info.Env(), error.what()).ThrowAsJavaScriptException();
    } catch (...) {
        Napi::Error::New(info.Env(), "Native operation failed with an unknown exception").ThrowAsJavaScriptException();
    }
    return info.Env().Undefined();
}
