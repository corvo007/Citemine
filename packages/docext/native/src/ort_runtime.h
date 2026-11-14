#pragma once
// ONNX Runtime is loaded, and its environment created, by initLayout (layout.cpp). Other models run
// in that environment and must be released before it.
namespace Ort {
struct Env;
}

// nullptr before initLayout and after the layout model is released.
Ort::Env* shared_ort_env();
