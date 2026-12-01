#pragma once
// Model input from packed RGB pixels: a bilinear resize and a planar float tensor.
#include <cstdint>
#include <vector>

// Bilinear resize of packed RGB, the fixed-point scheme NCNN's from_pixels_resize used (half-pixel
// centres, 11-bit weights), so the models see exactly the input they were checked on.
void resize_rgb_bilinear(const uint8_t* src, int sw, int sh, uint8_t* dst, int dw, int dh);

// Packed RGB resized to size×size as planar float (CHW), each channel as value * scale[c] + bias[c].
std::vector<float> rgb_to_chw(const uint8_t* rgb, int width, int height, int size, const float scale[3],
                              const float bias[3]);
