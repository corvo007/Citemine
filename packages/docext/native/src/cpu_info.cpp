// The CPU features this process can use, for diagnostics and crash reports (getSystemInfo).
#include <napi.h>
#include <thread>
#if defined(_MSC_VER)
#include <intrin.h>
#elif defined(__x86_64__)
#include <cpuid.h>
#endif
#if defined(__APPLE__)
#include <sys/sysctl.h>
#elif defined(__linux__) && defined(__aarch64__)
#include <asm/hwcap.h>
#include <sys/auxv.h>
#endif
#include "api.h"

namespace {

#if defined(__x86_64__) || defined(_M_X64)
struct X86 {
    bool avx = false, fma = false, f16c = false, avx2 = false, avxVnni = false, avx512 = false, avx512Vnni = false;
};

// cpuid leaf / subleaf → eax, ebx, ecx, edx. Read directly rather than through
// __builtin_cpu_supports, whose feature names older GCC (9 on Ubuntu 20.04) does not all know.
void cpuid(unsigned leaf, unsigned subleaf, unsigned r[4]) {
#if defined(_MSC_VER)
    int out[4];
    __cpuidex(out, static_cast<int>(leaf), static_cast<int>(subleaf));
    for (int i = 0; i < 4; ++i) r[i] = static_cast<unsigned>(out[i]);
#else
    __cpuid_count(leaf, subleaf, r[0], r[1], r[2], r[3]);
#endif
}

unsigned long long xgetbv0() {
#if defined(_MSC_VER)
    return _xgetbv(0);
#else
    unsigned eax, edx;
    __asm__ volatile("xgetbv" : "=a"(eax), "=d"(edx) : "c"(0));
    return (static_cast<unsigned long long>(edx) << 32) | eax;
#endif
}

X86 x86_features() {
    X86 f;
    unsigned r[4];
    cpuid(0, 0, r);
    const unsigned maxLeaf = r[0];
    cpuid(1, 0, r);
    // The OS saves the wider registers only when it says so (OSXSAVE, then XCR0).
    const bool osxsave = (r[2] >> 27) & 1;
    const unsigned long long xcr0 = osxsave ? xgetbv0() : 0;
    const bool ymm = (xcr0 & 0x6) == 0x6, zmm = (xcr0 & 0xe6) == 0xe6;
    f.avx = ymm && ((r[2] >> 28) & 1);
    f.fma = ymm && ((r[2] >> 12) & 1);
    f.f16c = ymm && ((r[2] >> 29) & 1);
    if (maxLeaf >= 7) {
        cpuid(7, 0, r);
        f.avx2 = ymm && ((r[1] >> 5) & 1);
        f.avx512 = zmm && ((r[1] >> 16) & 1);
        f.avx512Vnni = zmm && ((r[2] >> 11) & 1);
        cpuid(7, 1, r);
        f.avxVnni = ymm && ((r[0] >> 4) & 1);
    }
    return f;
}
#endif

#if defined(__APPLE__) && defined(__aarch64__)
bool sysctl_flag(const char* name) {
    int value = 0;
    size_t size = sizeof(value);
    return sysctlbyname(name, &value, &size, nullptr, 0) == 0 && value != 0;
}
#endif

}  // namespace

void describe_cpu(Napi::Object& out) {
    Napi::Env env = out.Env();
    Napi::Object cpu = Napi::Object::New(env);
    cpu.Set("count", std::thread::hardware_concurrency());
#if defined(__x86_64__) || defined(_M_X64)
    const X86 f = x86_features();
    cpu.Set("avx", f.avx);
    cpu.Set("fma", f.fma);
    cpu.Set("f16c", f.f16c);
    cpu.Set("avx2", f.avx2);
    cpu.Set("avxVnni", f.avxVnni);
    cpu.Set("avx512", f.avx512);
    cpu.Set("avx512Vnni", f.avx512Vnni);
#elif defined(__APPLE__) && defined(__aarch64__)
    cpu.Set("neon", true);
    cpu.Set("asimdhp", sysctl_flag("hw.optional.arm.FEAT_FP16"));
    cpu.Set("asimddp", sysctl_flag("hw.optional.arm.FEAT_DotProd"));
    cpu.Set("i8mm", sysctl_flag("hw.optional.arm.FEAT_I8MM"));
    cpu.Set("bf16", sysctl_flag("hw.optional.arm.FEAT_BF16"));
#elif defined(__linux__) && defined(__aarch64__)
    const unsigned long hw = getauxval(AT_HWCAP), hw2 = getauxval(AT_HWCAP2);
    cpu.Set("neon", (hw & HWCAP_ASIMD) != 0);
    cpu.Set("asimdhp", (hw & HWCAP_ASIMDHP) != 0);
    cpu.Set("asimddp", (hw & HWCAP_ASIMDDP) != 0);
    cpu.Set("i8mm", (hw2 & HWCAP2_I8MM) != 0);
    cpu.Set("bf16", (hw2 & HWCAP2_BF16) != 0);
#endif
    out.Set("cpu", cpu);
}
