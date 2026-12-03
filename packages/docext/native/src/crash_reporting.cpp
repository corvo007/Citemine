// Native crash reporting: sentry-native with its native backend. On a crash anywhere in the process
// (this addon, ONNX Runtime, MuPDF, another addon, Node itself) sentry-crash, a separate process, walks
// the stacks and uploads an event right then: frames, registers, loaded modules and breadcrumbs, with the
// release, user and tags the JavaScript side reports under. No minidump is written, so no process memory
// leaves the machine. Started once per process; uploads follow the user's consent, which the JavaScript
// side sets whenever telemetry is turned on or off.
#define SENTRY_BUILD_STATIC 1
#include <sentry.h>

#include <atomic>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <string>

#ifndef _WIN32
#include <signal.h>
#endif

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
// true when sentry-crash started (or had started earlier in this process), false when it could not
// start (sentry-native logs the reason to stderr). Uploads start enabled; setCrashConsent turns them off.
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
    // Stack frames walked in sentry-crash, no minidump attached.
    sentry_options_set_crash_reporting_mode(sentry, SENTRY_CRASH_REPORTING_MODE_NATIVE);
    // This process sends nothing; sentry-crash brings its own transport. Without one here the daemon
    // never opens libcurl, and a machine without it still starts crash reporting.
    sentry_options_set_transport(sentry, nullptr);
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

// Each thread that loads the addon handles the crash signals on a stack of its own: on a stack
// overflow the thread's stack is used up, and sentry's signal handler, which sentry-native gives a
// spare stack on the thread that calls initCrashReporting only, could not run. Kept when the thread
// already has one (Node's main thread); a thread's spare stack is freed when its environment ends.
// (Windows has no signal stacks; see the other branch.)
#ifndef _WIN32
namespace {
thread_local void* t_signal_stack = nullptr;
constexpr size_t kSignalStackSize = 64 * 1024;
}  // namespace

void install_signal_stack() {
    stack_t current{};
    if (sigaltstack(nullptr, &current) == 0 && !(current.ss_flags & SS_DISABLE)) return;
    void* memory = std::malloc(kSignalStackSize);
    if (memory == nullptr) return;
    stack_t stack{};
    stack.ss_sp = memory;
    stack.ss_size = kSignalStackSize;
    if (sigaltstack(&stack, nullptr) != 0) {
        std::free(memory);
        return;
    }
    t_signal_stack = memory;
}

void release_signal_stack() {
    if (t_signal_stack == nullptr) return;
    // sentry-native replaces it with its own on the thread that starts crash reporting; leave that one.
    stack_t current{};
    if (sigaltstack(nullptr, &current) == 0 && current.ss_sp == t_signal_stack) {
        stack_t disable{};
        disable.ss_flags = SS_DISABLE;
        sigaltstack(&disable, nullptr);
    }
    std::free(t_signal_stack);
    t_signal_stack = nullptr;
}
#else
// Windows runs the exception handler on the faulting thread's own stack: after a stack overflow it
// only has what SetThreadStackGuarantee keeps back. sentry-native keeps that on the thread that calls
// initCrashReporting; the others get the same 64 KB here. Left alone when a guarantee is already set,
// or when the stack is too small to spare it (sentry-native's own rule: at least ten times as large).
// A guarantee belongs to its thread and ends with it, so there is nothing to release.
void install_signal_stack() {
    constexpr ULONG kGuarantee = 64 * 1024;
    ULONG current = 0;
    if (!SetThreadStackGuarantee(&current) || current != 0) return;
    // Looked up, as sentry-native does: the header declares it only for _WIN32_WINNT >= 0x0602, and
    // node.h, when included first, sets 0x0600.
    using StackLimits = VOID(WINAPI*)(PULONG_PTR, PULONG_PTR);
    const auto stack_limits =
        reinterpret_cast<StackLimits>(GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "GetCurrentThreadStackLimits"));
    if (stack_limits == nullptr) return;
    ULONG_PTR low = 0, high = 0;
    stack_limits(&low, &high);
    if (high - low < static_cast<ULONG_PTR>(kGuarantee) * 10) return;
    ULONG guarantee = kGuarantee;
    SetThreadStackGuarantee(&guarantee);
}
void release_signal_stack() {}
#endif

// setCrashConsent(enabled): uploads on or off. sentry-crash stays running; with consent revoked a crash
// is discarded, not uploaded then or later.
Napi::Value SetCrashConsent(const Napi::CallbackInfo& info) {
    const bool enabled = bool_arg(info, 0, false);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_started.load()) {
        if (enabled) sentry_user_consent_give();
        else sentry_user_consent_revoke();
    }
    return info.Env().Undefined();
}
