#!/usr/bin/env node
/**
 * Download and build native addon compile-time dependencies into native/lib/.
 * Run once after clone:  node scripts/setup-native-deps.mjs
 *
 * Downloads:
 *   - ONNX Runtime DirectML 1.22.0 (NuGet) — headers + import lib + DLL
 *   - DirectML 1.15.4 (NuGet) — runtime DLL
 *   - NCNN 20260113 (GitHub release) — headers + static libs (x64)
 *   - MuPDF 1.27.0 (source) — compiled via MSBuild
 *
 * Pitfalls we hit during development:
 *   - ORT 1.24 DML has a FusedMatMulActivation regression with PP-DocLayoutV3.
 *     Stick with ORT DML 1.22. Tested: 1.22 works, 1.24 crashes.
 *   - ORT NuGet DML package does NOT include DirectML.dll — must download
 *     Microsoft.AI.DirectML separately and place DLL next to onnxruntime.dll.
 *   - ORT C++ API has a static initializer (OrtGetApiBase) that fires at DLL load.
 *     Use ORT_API_MANUAL_INIT + LoadLibraryA + SetDllDirectoryA to control load order.
 *   - NCNN prebuilt libs use /MD (dynamic CRT). CMakeLists.txt must set
 *     CMAKE_MSVC_RUNTIME_LIBRARY=MultiThreadedDLL to match.
 *   - NCNN Vulkan must disable FP16 (packed/storage/arithmetic) for TATR —
 *     FP16 causes all queries to predict background class.
 *   - MuPDF has no prebuilt C static lib release. Must compile from source via
 *     MSBuild (platform/win32/mupdf.sln). Only 3 targets needed: libmupdf,
 *     libthirdparty, libresources.
 *   - VS 2025 platform toolset is v145 (not v143/v144).
 *     Set MUPDF_MSVC_PLATFORM_TOOLSET=v145 if mupdf-sys Rust build is used.
 */

import { existsSync, mkdirSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Z]:)/i, "$1"));
const LIB = join(ROOT, "..", "native", "lib");
mkdirSync(LIB, { recursive: true });

function tmpDir() {
  const p = join(tmpdir(), `citemine-setup-${randomBytes(4).toString("hex")}`);
  mkdirSync(p, { recursive: true });
  return p;
}

function download(url, dest) {
  console.log(`  curl ${url.split("/").pop()}...`);
  execSync(`curl -sL "${url}" -o "${dest}"`, { stdio: "pipe" });
}

function unzip(src, dest) {
  execSync(`unzip -q "${src}" -d "${dest}"`, { stdio: "pipe" });
}

// ── Versions ──
const ORT_VERSION = "1.22.0";
const DML_VERSION = "1.15.4";
const NCNN_VERSION = "20260113";
const MUPDF_VERSION = "1.27.0";

// ═══════════════════════════════════════════════════════════════
//  ONNX Runtime (platform-specific)
//  Windows: DirectML NuGet + DirectML runtime
//  macOS:   GitHub release (CoreML EP built-in)
//  Linux:   GitHub release (CPU only; CUDA needs separate package)
// ═══════════════════════════════════════════════════════════════

const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";
const ortDir = join(LIB, "onnxruntime");
if (existsSync(join(ortDir, "include"))) {
  console.log(`[skip] onnxruntime ${ORT_VERSION}`);
} else if (isWin) {
  console.log(`[download] ONNX Runtime DirectML ${ORT_VERSION} + DirectML ${DML_VERSION}...`);
  const tmp = tmpDir();

  download(`https://www.nuget.org/api/v2/package/Microsoft.ML.OnnxRuntime.DirectML/${ORT_VERSION}`, join(tmp, "ort.nupkg"));
  unzip(join(tmp, "ort.nupkg"), join(tmp, "ort"));

  download(`https://www.nuget.org/api/v2/package/Microsoft.AI.DirectML/${DML_VERSION}`, join(tmp, "dml.nupkg"));
  unzip(join(tmp, "dml.nupkg"), join(tmp, "dml"));

  mkdirSync(join(ortDir, "include"), { recursive: true });
  mkdirSync(join(ortDir, "lib"), { recursive: true });

  const srcInclude = join(tmp, "ort", "build", "native", "include");
  for (const f of ["onnxruntime_c_api.h", "onnxruntime_cxx_api.h", "onnxruntime_cxx_inline.h",
    "onnxruntime_float16.h", "cpu_provider_factory.h", "dml_provider_factory.h",
    "onnxruntime_lite_custom_op.h", "onnxruntime_run_options_config_keys.h",
    "onnxruntime_session_options_config_keys.h", "provider_options.h",
    "onnxruntime_ep_c_api.h", "onnxruntime_ep_device_ep_metadata_keys.h",
    "onnxruntime_env_config_keys.h"]) {
    const src = join(srcInclude, f);
    if (existsSync(src)) cpSync(src, join(ortDir, "include", f));
  }

  const rtDir = join(tmp, "ort", "runtimes", "win-x64", "native");
  cpSync(join(rtDir, "onnxruntime.lib"), join(ortDir, "lib", "onnxruntime.lib"));
  cpSync(join(rtDir, "onnxruntime.dll"), join(ortDir, "lib", "onnxruntime.dll"));
  if (existsSync(join(rtDir, "onnxruntime_providers_shared.dll")))
    cpSync(join(rtDir, "onnxruntime_providers_shared.dll"), join(ortDir, "lib", "onnxruntime_providers_shared.dll"));

  // DirectML.dll
  cpSync(join(tmp, "dml", "bin", "x64-win", "DirectML.dll"), join(ortDir, "lib", "DirectML.dll"));

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] onnxruntime-directml ${ORT_VERSION} + DirectML ${DML_VERSION}`);
} else {
  // macOS / Linux: GitHub release (CoreML on macOS, CPU on Linux)
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const plat = isMac ? "osx" : "linux";
  const pkg = `onnxruntime-${plat}-${arch}-${ORT_VERSION}`;
  const ext = isMac ? "tgz" : "tgz";
  const url = `https://github.com/microsoft/onnxruntime/releases/download/v${ORT_VERSION}/${pkg}.${ext}`;

  console.log(`[download] ONNX Runtime ${ORT_VERSION} (${plat}-${arch})...`);
  const tmp = tmpDir();
  download(url, join(tmp, `ort.${ext}`));
  execSync(`tar xzf "${join(tmp, `ort.${ext}`)}" -C "${tmp}"`, { stdio: "pipe" });

  mkdirSync(join(ortDir, "include"), { recursive: true });
  mkdirSync(join(ortDir, "lib"), { recursive: true });
  cpSync(join(tmp, pkg, "include"), join(ortDir, "include"), { recursive: true });
  cpSync(join(tmp, pkg, "lib"), join(ortDir, "lib"), { recursive: true });

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] onnxruntime ${ORT_VERSION} (${plat}-${arch})`);
}

// ═══════════════════════════════════════════════════════════════
//  NCNN (GitHub prebuilt)
// ═══════════════════════════════════════════════════════════════

const ncnnDir = join(LIB, "ncnn");
if (existsSync(join(ncnnDir, "include"))) {
  console.log(`[skip] ncnn ${NCNN_VERSION}`);
} else {
  console.log(`[download] NCNN ${NCNN_VERSION}...`);
  const tmp = tmpDir();
  const pkg = `ncnn-${NCNN_VERSION}-windows-vs2022`;
  download(`https://github.com/Tencent/ncnn/releases/download/${NCNN_VERSION}/${pkg}.zip`, join(tmp, "ncnn.zip"));
  unzip(join(tmp, "ncnn.zip"), tmp);
  cpSync(join(tmp, pkg, "x64"), ncnnDir, { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] ncnn ${NCNN_VERSION} (x64)`);
}

// ═══════════════════════════════════════════════════════════════
//  MuPDF (compile from source)
// ═══════════════════════════════════════════════════════════════

const mupdfDir = join(LIB, "mupdf");
if (existsSync(join(mupdfDir, "include"))) {
  console.log(`[skip] mupdf ${MUPDF_VERSION}`);
} else {
  console.log(`[download] MuPDF ${MUPDF_VERSION} source...`);
  const tmp = tmpDir();
  download(`https://mupdf.com/downloads/archive/mupdf-${MUPDF_VERSION}-source.tar.gz`, join(tmp, "mupdf.tar.gz"));
  execSync(`tar xzf "${join(tmp, "mupdf.tar.gz")}" -C "${tmp}"`, { stdio: "pipe" });
  const mupdfSrc = join(tmp, `mupdf-${MUPDF_VERSION}-source`);

  // Find MSBuild
  let msbuild = "";
  const vsRoots = [
    "C:/Program Files/Microsoft Visual Studio",
    "C:/Program Files (x86)/Microsoft Visual Studio",
  ];
  outer: for (const vs of vsRoots) {
    for (const ver of [18, 17, 16]) {
      for (const ed of ["BuildTools", "Enterprise", "Professional", "Community"]) {
        const candidate = join(vs, String(ver), ed, "MSBuild", "Current", "Bin", "MSBuild.exe");
        if (existsSync(candidate)) { msbuild = candidate; break outer; }
      }
    }
  }
  if (!msbuild) {
    console.error("[error] MSBuild not found. Install VS Build Tools 2022+.");
    process.exit(1);
  }
  console.log(`[build] MuPDF ${MUPDF_VERSION} via MSBuild (~2-3 min)...`);
  console.log(`  MSBuild: ${msbuild}`);

  execSync(
    `"${msbuild}" "${join(mupdfSrc, "platform", "win32", "mupdf.sln")}" ` +
    `-t:libmupdf -t:libthirdparty -t:libresources ` +
    `-p:Configuration=Release -p:Platform=x64 -verbosity:minimal -nologo`,
    { stdio: "inherit" },
  );

  mkdirSync(join(mupdfDir, "include"), { recursive: true });
  mkdirSync(join(mupdfDir, "lib"), { recursive: true });
  cpSync(join(mupdfSrc, "include", "mupdf"), join(mupdfDir, "include", "mupdf"), { recursive: true });
  const libOut = join(mupdfSrc, "platform", "win32", "x64", "Release");
  for (const f of ["libmupdf.lib", "libthirdparty.lib", "libresources.lib"]) {
    cpSync(join(libOut, f), join(mupdfDir, "lib", f));
  }

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] mupdf ${MUPDF_VERSION}`);
}

// ═══════════════════════════════════════════════════════════════
console.log("");
console.log("=== All dependencies ready ===");
console.log("Build the addon:");
console.log("  npx cmake-js build -d native -O native/build");
