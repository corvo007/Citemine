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

// The classifier's first and second reading of a glyph with their calibrated probabilities; empty
// text when the glyph draws nothing.
struct ModelPrediction {
    std::string text;
    float confidence = 0.0f;
    std::string runnerUp;
    float runnerUpConfidence = 0.0f;
};

// Loads the model on the CPU into the process's ONNX Runtime environment. Throws when initOnnxRuntime
// has not run, when the model cannot be loaded, or when its output is not one logit per class.
void init_glyph_model(const std::string& modelPath, const std::vector<std::string>& classes, float threshold, float temperature);

// Releases the GlyphNet session.
void release_glyph_model();

// Returns true if the glyph classifier model is loaded and ready.
bool glyph_model_active();

// Get configured confidence threshold
float glyph_model_threshold();

// One prediction per (font, glyph id), in order. Throws when inference fails.
std::vector<ModelPrediction> predict_glyph_batch(fz_context* ctx, const std::vector<std::pair<fz_font*, int>>& targets);

}  // namespace glyph
