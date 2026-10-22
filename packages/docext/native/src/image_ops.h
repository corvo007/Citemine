#pragma once
// RGB pixel helpers shared by the table, crop and PDF image exports.
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

// Copy a crop of a packed RGB image, clamped to the image; `dst` is cleared when nothing remains.
void crop_rgb(const uint8_t* src, int sw, int sh, int cx, int cy, int cw, int ch, std::vector<uint8_t>& dst);

// Write an encoded image through a temporary file and rename it into place. `encode` receives an
// stb-style write callback and its context and returns nonzero on success.
void write_image_atomic(const std::string& destination,
                        const std::function<int(void (*)(void*, void*, int), void*)>& encode);
