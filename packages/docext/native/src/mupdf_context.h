#pragma once
// The addon's one MuPDF context, its cached document and the reference fonts opened on it. All
// MuPDF use happens while holding mupdf::Lock.
extern "C" {
#include <mupdf/fitz.h>
}
#include <exception>
#include <mutex>
#include <stdexcept>
#include <string>
#include <utility>

namespace mupdf {

std::mutex& mutex();

// Holds the MuPDF mutex for its lifetime; the context is created on first use.
class Lock {
public:
    Lock();
    fz_context* ctx() const { return ctx_; }

private:
    std::lock_guard<std::mutex> guard_;
    fz_context* ctx_;
};

// The open document for `path`, kept until another path is asked for; switching documents forgets
// the per-document glyph caches, whose keys are that document's fonts. Caller holds the Lock.
fz_document* document(fz_context* ctx, const std::string& path);

// A font by source, opened once and kept until release: a base-14 name, "noto-math",
// "noto-symbol1", "noto-symbol2", or a font file path with an optional "#index" for collections.
// Caller holds the Lock.
fz_font* reference_font(fz_context* ctx, const std::string& source);

// Run `body` under fz_try. A MuPDF error becomes std::runtime_error("<what>: <message>"); a C++
// exception from `body` is rethrown once MuPDF has unwound. `cleanup` runs either way. MuPDF errors
// unwind with longjmp, so resources `cleanup` drops are declared by the caller with fz_var.
template <typename Body, typename Cleanup>
void guarded(fz_context* ctx, const char* what, Body&& body, Cleanup&& cleanup) {
    std::exception_ptr failure;
    fz_try(ctx) {
        try {
            body();
        } catch (...) {
            failure = std::current_exception();
        }
    }
    fz_always(ctx) { cleanup(); }
    fz_catch(ctx) {
        int code = 0;
        throw std::runtime_error(std::string(what) + ": " + fz_convert_error(ctx, &code));
    }
    if (failure) std::rethrow_exception(failure);
}

template <typename Body>
void guarded(fz_context* ctx, const char* what, Body&& body) {
    guarded(ctx, what, std::forward<Body>(body), [] {});
}

}  // namespace mupdf
