// The addon delay-loads NODE.EXE (cmake-js links it with /DELAYLOAD:NODE.EXE). When the host is a
// renamed Node, such as CiteMine's single executable citemine.exe, no node.exe is on disk and the
// first Node-API call ends the process with 0xC06D007E. This hook answers that load with the host
// process, as node-gyp's does, and leaves any other delay load to the default helper. cmake-js's own
// hook also looks up every delay-loaded function in node.dll first, which crashed ONNX Runtime's
// when the addon still delay-loaded it (0xC0000005), so it is not linked.
#ifdef _MSC_VER

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

#include <delayimp.h>
#include <string.h>

static FARPROC WINAPI load_host_hook(unsigned int event, DelayLoadInfo* info) {
    if (event != dliNotePreLoadLibrary || _stricmp(info->szDll, "node.exe") != 0) return nullptr;
    return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
}

// The type follows the SDK's own declaration in delayimp.h (const in newer SDKs).
decltype(__pfnDliNotifyHook2) __pfnDliNotifyHook2 = load_host_hook;

#endif
