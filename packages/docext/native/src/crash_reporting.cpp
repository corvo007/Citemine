// Native crash reporting: sentry-native with the crashpad backend. A crash anywhere in the process
// (this addon, ONNX Runtime, NCNN, MuPDF, another addon, Node itself) is written as a minidump by
// crashpad_handler, a separate process, and uploaded to the DSN with the release, user and tags the
// JavaScript side reports under. Started once per process; uploads follow the user's consent, which
// the JavaScript side sets whenever telemetry is turned on or off.
#define SENTRY_BUILD_STATIC 1
#include <sentry.h>

#include <atomic>
#include <cstring>
#include <mutex>
#include <string>

#include "api.h"
#include "native_validation.h"
#include "utf8_path.h"

#if defined(__APPLE__)
#include <crt_externs.h>
#elif !defined(_WIN32)
extern char** environ;
#endif

namespace {

#ifndef _WIN32
char** process_environment() {
#if defined(__APPLE__)
    return *_NSGetEnviron();
#else
    return environ;
#endif
}
#endif

std::atomic<bool> g_started{false};
std::mutex g_mutex;

std::string string_field(const Napi::Object& options, const char* name, bool required) {
    Napi::Value value = options.Get(name);
    if (value.IsUndefined() || value.IsNull()) {
        if (required) throw std::invalid_argument(std::string("initCrashReporting: missing ") + name);
        return {};
    }
    if (!value.IsString()) throw std::invalid_argument(std::string("initCrashReporting: ") + name + " must be a string");
    std::string text = value.As<Napi::String>().Utf8Value();
    if (text.find('\0') != std::string::npos)
        throw std::invalid_argument(std::string("initCrashReporting: ") + name + " contains NUL");
    return text;
}

}  // namespace

// initCrashReporting({ dsn, databasePath, handlerPath, release, environment, userId, tags }) → boolean:
// true when crashpad started (or had started earlier in this process), false when it could not start
// (sentry-native logs the reason to stderr). Uploads start enabled; setCrashConsent turns them off.
Napi::Value InitCrashReporting(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsObject()) throw std::invalid_argument("initCrashReporting expects an options object");
    Napi::Object options = info[0].As<Napi::Object>();
    const std::string dsn = string_field(options, "dsn", true);
    const std::string database = string_field(options, "databasePath", true);
    const std::string handler = string_field(options, "handlerPath", true);
    const std::string release = string_field(options, "release", true);
    const std::string environment = string_field(options, "environment", false);
    const std::string user_id = string_field(options, "userId", false);

    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_started.load()) {
        sentry_user_consent_give();
        return Napi::Boolean::New(env, true);
    }

    sentry_options_t* sentry = sentry_options_new();
    sentry_options_set_dsn(sentry, dsn.c_str());
#ifdef _WIN32
    sentry_options_set_database_pathw(sentry, utf8_to_wstring(database).c_str());
    sentry_options_set_handler_pathw(sentry, utf8_to_wstring(handler).c_str());
#else
    sentry_options_set_database_path(sentry, database.c_str());
    sentry_options_set_handler_path(sentry, handler.c_str());
#endif
    sentry_options_set_release(sentry, release.c_str());
    if (!environment.empty()) sentry_options_set_environment(sentry, environment.c_str());
    // Sessions and release health come from the JavaScript SDK; this reports crashes only.
    sentry_options_set_auto_session_tracking(sentry, 0);
    // Consent is stored in the database directory, so a crash before setCrashConsent(false) reaches
    // the process again is not uploaded either.
    sentry_options_set_require_user_consent(sentry, 1);
    if (sentry_init(sentry) != 0) return Napi::Boolean::New(env, false);
    sentry_user_consent_give();

    if (!user_id.empty()) {
        sentry_value_t user = sentry_value_new_object();
        sentry_value_set_by_key(user, "id", sentry_value_new_string(user_id.c_str()));
        sentry_set_user(user);
    }
    Napi::Value tags = options.Get("tags");
    if (tags.IsObject()) {
        Napi::Object map = tags.As<Napi::Object>();
        Napi::Array keys = map.GetPropertyNames();
        for (uint32_t i = 0; i < keys.Length(); ++i) {
            Napi::Value key = keys.Get(i);
            Napi::Value value = map.Get(key);
            if (key.IsString() && value.IsString()) {
                sentry_set_tag(key.As<Napi::String>().Utf8Value().c_str(), value.As<Napi::String>().Utf8Value().c_str());
            }
        }
    }
    g_started.store(true);
    return Napi::Boolean::New(env, true);
}

// scrubEnvironmentValues(names) → number of values zeroed. On macOS and Linux the environment the
// process started with lives at the top of the main thread's stack, which a minidump captures (and
// which /proc/<pid>/environ and KERN_PROCARGS2 read); unsetenv, which `delete process.env[name]`
// calls, drops only the pointer and leaves the bytes there. This overwrites each named variable's
// value in place; the caller removes or replaces the variable afterwards. On Windows the environment
// block in the PEB is rewritten by SetEnvironmentVariable itself, so there is nothing to do here.
Napi::Value ScrubEnvironmentValues(const Napi::CallbackInfo& info) {
    if (info.Length() < 1 || !info[0].IsArray()) throw std::invalid_argument("scrubEnvironmentValues expects an array of names");
    Napi::Array names = info[0].As<Napi::Array>();
    int zeroed = 0;
#ifndef _WIN32
    for (uint32_t i = 0; i < names.Length(); ++i) {
        Napi::Value value = names.Get(i);
        if (!value.IsString()) continue;
        const std::string name = value.As<Napi::String>().Utf8Value();
        if (name.empty() || name.find('=') != std::string::npos) continue;
        for (char** entry = process_environment(); entry != nullptr && *entry != nullptr; ++entry) {
            if (std::strncmp(*entry, name.c_str(), name.size()) == 0 && (*entry)[name.size()] == '=') {
                char* text = *entry + name.size() + 1;
                std::memset(text, 0, std::strlen(text));
                ++zeroed;
            }
        }
    }
#else
    (void)names;
#endif
    return Napi::Number::New(info.Env(), zeroed);
}

// setCrashTags({ name: value }): tags every later native crash report carries (the layout backend,
// the GPU), learnt after crashpad started. A no-op before initCrashReporting.
Napi::Value SetCrashTags(const Napi::CallbackInfo& info) {
    if (info.Length() < 1 || !info[0].IsObject()) throw std::invalid_argument("setCrashTags expects an object");
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_started.load()) return info.Env().Undefined();
    Napi::Object map = info[0].As<Napi::Object>();
    Napi::Array keys = map.GetPropertyNames();
    for (uint32_t i = 0; i < keys.Length(); ++i) {
        Napi::Value key = keys.Get(i);
        Napi::Value value = map.Get(key);
        if (key.IsString() && value.IsString())
            sentry_set_tag(key.As<Napi::String>().Utf8Value().c_str(), value.As<Napi::String>().Utf8Value().c_str());
    }
    return info.Env().Undefined();
}

void crash_breadcrumb(const char* category, const std::string& message) {
    if (!g_started.load()) return;
    sentry_value_t crumb = sentry_value_new_breadcrumb("default", message.c_str());
    sentry_value_set_by_key(crumb, "category", sentry_value_new_string(category));
    sentry_add_breadcrumb(crumb);
}

// setCrashConsent(enabled): uploads on or off. Crashpad stays installed; with consent revoked a crash
// is still written to the local database but not uploaded, then or later.
Napi::Value SetCrashConsent(const Napi::CallbackInfo& info) {
    const bool enabled = bool_arg(info, 0, false);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_started.load()) {
        if (enabled) sentry_user_consent_give();
        else sentry_user_consent_revoke();
    }
    return info.Env().Undefined();
}
