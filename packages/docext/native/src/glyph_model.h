#pragma once
// GlyphNet classifier for unknown / unmapped glyphs.
// Renders glyphs at 40 px/em, computes em-anchored canvas (48x48),
// bbox-normalized blurred shape (32x32), and em geometry (5 features),
// runs ONNX Runtime inference, and calibrates with temperature.
#include <string>
#include <vector>
#include <utility>
extern "C" {
#include <mupdf/fitz.h>
}

namespace glyph {

struct ModelPrediction {
    std::string text;
    float confidence = 0.0f;
    int classIndex = -1;
};

// Initializes the GlyphNet ONNX model session and classes dictionary.
void init_glyph_model(const std::string& modelPath, const std::vector<std::string>& classes, float threshold, float temperature);

// Releases the GlyphNet session.
void release_glyph_model();

// Returns true if the glyph classifier model is loaded and ready.
bool glyph_model_active();

// Get configured confidence threshold
float glyph_model_threshold();

// Batch prediction for multiple glyphs.
std::vector<ModelPrediction> predict_glyph_batch(fz_context* ctx, const std::vector<std::pair<fz_font*, int>>& targets);

}  // namespace glyph
