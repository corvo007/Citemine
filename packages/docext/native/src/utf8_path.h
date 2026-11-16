#pragma once
// Paths arrive from JS as UTF-8. On Windows a narrow file API (fopen, LoadLibraryA, SetDllDirectoryA,
// the const char* overloads of ncnn and ORT) reads its string in the system code page (CP936 on
// Chinese Windows), so a path with non-ASCII characters, such as a Chinese user name in the
// per-user install directory, fails to open. Every path handed to the OS goes through the wide form.
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <string>

// "" for input that is not UTF-8 (napi strings always are); the open that follows then fails and
// reports the path.
inline std::wstring utf8_to_wstring(const std::string& s) {
    if (s.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, nullptr, 0);
    if (len <= 0) return {};
    std::wstring ws(static_cast<size_t>(len), L'\0');
    int written = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.c_str(), -1, ws.data(), len);
    if (written > 0) ws.resize(static_cast<size_t>(written - 1));
    return ws;
}
#endif
