#!/usr/bin/env node
/**
 * Download and build native addon compile-time dependencies into native/lib/.
 * Cross-platform: Windows (MSVC), macOS (Clang), Linux (GCC).
 *
 * Run once after clone:  node scripts/setup-deps.mjs
 *
 * Downloads:
 *   - ONNX Runtime 1.31.0 (macOS arm64, Linux) / 1.22.0 (Windows, macOS x64)
 *       Windows: DirectML (NuGet) + DirectML runtime DLL
 *       macOS:   GitHub release (CoreML EP)
 *       Linux:   GitHub release (CPU)
 *   - NCNN 20260113 (GitHub prebuilt, Vulkan-enabled)
 *   - MuPDF 1.27.0 (compiled from source)
 *
 * Pitfalls:
 *   - ORT 1.24 DML has a FusedMatMulActivation regression with PP-DocLayoutV3, and the DirectML
 *     package ends at 1.24: Windows stays on 1.22. ORT ships no Intel-Mac build after 1.22 either.
 *   - ORT 1.22's CoreML converter cannot compile PP-DocLayoutV3 as an ML Program (MaxPool, matmul
 *     shapes, an empty partition); 1.31 can, which puts the decoder on CoreML and is also faster on
 *     the CPU. The addon selects the CoreML format by ORT_API_VERSION.
 *   - ORT NuGet DML does NOT include DirectML.dll — separate download required.
 *   - ORT_API_MANUAL_INIT + LoadLibraryA to control DLL load order on Windows.
 *   - NCNN prebuilt libs use /MD (dynamic CRT) on Windows. CMakeLists must match.
 *   - NCNN Vulkan must disable FP16 for TATR inference.
 *   - MuPDF has no prebuilt C static lib; compiled from source on all platforms.
 */

import { existsSync, mkdirSync, cpSync, rmSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Z]:)/i, "$1"));
const LIB = join(ROOT, "..", "native", "lib");
mkdirSync(LIB, { recursive: true });

const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";
const isLinux = process.platform === "linux";
const arch = process.env.TARGET_ARCH || process.arch; // override via TARGET_ARCH env for cross-compilation

function tmpDir() {
  const p = join(tmpdir(), `docext-setup-${randomBytes(4).toString("hex")}`);
  mkdirSync(p, { recursive: true });
  return p;
}

function run(cmd, opts = {}) {
  execSync(cmd, { stdio: "pipe", ...opts });
}

function download(url, dest) {
  console.log(`  curl ${url.split("/").pop()}...`);
  // -f: an HTTP error page (a 504 from the GitHub release CDN) must not be saved as the archive.
  // GitHub's release CDN returns 504 for single assets for minutes at a time (two publish runs on
  // 2026-11-08 died on it); ride it out for up to ten minutes rather than fail the whole matrix.
  run(`curl -fsSL --retry 30 --retry-delay 20 --retry-max-time 600 --retry-all-errors "${url}" -o "${dest}"`);
}

function extractZip(src, dest) {
  mkdirSync(dest, { recursive: true });
  if (isWin) {
    run(`tar -xf "${src}" -C "${dest}"`);
  } else {
    run(`unzip -q "${src}" -d "${dest}"`);
  }
}

function extractTarGz(src, dest) {
  mkdirSync(dest, { recursive: true });
  run(`tar xzf "${src}" -C "${dest}"`);
}

// ── Versions ──
const ORT_VERSION = isWin || (isMac && arch !== "arm64") ? "1.22.0" : "1.31.0";
const DML_VERSION = "1.15.4";
const NCNN_VERSION = "20260113";
const MUPDF_VERSION = "1.27.0";

// ═══════════════════════════════════════════════════════════════
//  ONNX Runtime
// ═══════════════════════════════════════════════════════════════

const ortDir = join(LIB, "onnxruntime");
if (existsSync(join(ortDir, "include"))) {
  console.log(`[skip] onnxruntime ${ORT_VERSION}`);
} else if (isWin) {
  console.log(`[download] ONNX Runtime DirectML ${ORT_VERSION} + DirectML ${DML_VERSION}...`);
  const tmp = tmpDir();

  download(`https://www.nuget.org/api/v2/package/Microsoft.ML.OnnxRuntime.DirectML/${ORT_VERSION}`, join(tmp, "ort.nupkg"));
  extractZip(join(tmp, "ort.nupkg"), join(tmp, "ort"));

  download(`https://www.nuget.org/api/v2/package/Microsoft.AI.DirectML/${DML_VERSION}`, join(tmp, "dml.nupkg"));
  extractZip(join(tmp, "dml.nupkg"), join(tmp, "dml"));

  mkdirSync(join(ortDir, "include"), { recursive: true });
  mkdirSync(join(ortDir, "lib"), { recursive: true });

  const srcInclude = join(tmp, "ort", "build", "native", "include");
  for (const f of readdirSync(srcInclude).filter(n => n.endsWith(".h"))) {
    cpSync(join(srcInclude, f), join(ortDir, "include", f));
  }

  const rtDir = join(tmp, "ort", "runtimes", "win-x64", "native");
  cpSync(join(rtDir, "onnxruntime.lib"), join(ortDir, "lib", "onnxruntime.lib"));
  cpSync(join(rtDir, "onnxruntime.dll"), join(ortDir, "lib", "onnxruntime.dll"));
  if (existsSync(join(rtDir, "onnxruntime_providers_shared.dll")))
    cpSync(join(rtDir, "onnxruntime_providers_shared.dll"), join(ortDir, "lib", "onnxruntime_providers_shared.dll"));

  cpSync(join(tmp, "dml", "bin", "x64-win", "DirectML.dll"), join(ortDir, "lib", "DirectML.dll"));

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] onnxruntime-directml ${ORT_VERSION} + DirectML ${DML_VERSION}`);
} else {
  const plat = isMac ? "osx" : "linux";
  // ORT uses different arch naming: linux=x64, macOS=x86_64/arm64
  const ortArch = arch === "arm64" ? "arm64" : (isMac ? "x86_64" : "x64");
  const pkg = `onnxruntime-${plat}-${ortArch}-${ORT_VERSION}`;
  const url = `https://github.com/microsoft/onnxruntime/releases/download/v${ORT_VERSION}/${pkg}.tgz`;

  console.log(`[download] ONNX Runtime ${ORT_VERSION} (${plat}-${ortArch})...`);
  const tmp = tmpDir();
  download(url, join(tmp, "ort.tgz"));
  extractTarGz(join(tmp, "ort.tgz"), tmp);

  // Use shell cp for reliable symlink handling (cpSync has edge cases)
  mkdirSync(ortDir, { recursive: true });
  run(`cp -RL "${join(tmp, pkg, "include")}" "${join(ortDir, "include")}"`);
  run(`cp -RL "${join(tmp, pkg, "lib")}" "${join(ortDir, "lib")}"`);

  // Verify expected library exists
  const libFiles = readdirSync(join(ortDir, "lib"));
  console.log(`  lib contents: ${libFiles.join(", ")}`);
  const expectedLib = isMac ? "libonnxruntime.dylib" : "libonnxruntime.so";
  if (!existsSync(join(ortDir, "lib", expectedLib))) {
    console.error(`[error] ${expectedLib} not found after copy!`);
    process.exit(1);
  }

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] onnxruntime ${ORT_VERSION} (${plat}-${ortArch})`);
}

// ═══════════════════════════════════════════════════════════════
//  NCNN
//  Windows: prebuilt ncnn-VERSION-windows-vs2022.zip (static libs with Vulkan)
//  macOS/Linux: build from source with NCNN_VULKAN=ON
//    (macOS prebuilt ships .framework bundles, not .a; Linux has no Vulkan prebuilt)
// ═══════════════════════════════════════════════════════════════

const ncnnDir = join(LIB, "ncnn");
if (existsSync(join(ncnnDir, "include"))) {
  console.log(`[skip] ncnn ${NCNN_VERSION}`);
} else if (isWin) {
  // Windows: use prebuilt (static libs with Vulkan)
  const ncnnPkg = `ncnn-${NCNN_VERSION}-windows-vs2022`;
  console.log(`[download] NCNN ${NCNN_VERSION} (${ncnnPkg})...`);
  const tmp = tmpDir();
  download(
    `https://github.com/Tencent/ncnn/releases/download/${NCNN_VERSION}/${ncnnPkg}.zip`,
    join(tmp, "ncnn.zip"),
  );
  const extractDir = join(tmp, "extracted");
  extractZip(join(tmp, "ncnn.zip"), extractDir);

  const entries = readdirSync(extractDir);
  const extracted = entries.length === 1 ? join(extractDir, entries[0]) : extractDir;
  const x64Dir = join(extracted, "x64");
  cpSync(existsSync(x64Dir) ? x64Dir : extracted, ncnnDir, { recursive: true });

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] ncnn ${NCNN_VERSION}`);
} else {
  // macOS / Linux: build from source with Vulkan
  console.log(`[download] NCNN ${NCNN_VERSION} source...`);
  const tmp = tmpDir();
  download(
    `https://github.com/Tencent/ncnn/releases/download/${NCNN_VERSION}/ncnn-${NCNN_VERSION}-full-source.zip`,
    join(tmp, "ncnn-src.zip"),
  );
  const extractDir = join(tmp, "extracted");
  extractZip(join(tmp, "ncnn-src.zip"), extractDir);

  let ncnnSrc = extractDir;
  const entries = readdirSync(extractDir);
  if (entries.length === 1) ncnnSrc = join(extractDir, entries[0]);
  if (!existsSync(join(ncnnSrc, "CMakeLists.txt"))) {
    console.error(`[error] CMakeLists.txt not found in ${ncnnSrc}. Contents: ${readdirSync(ncnnSrc).join(", ")}`);
    process.exit(1);
  }

  const nproc = isMac
    ? execSync("sysctl -n hw.ncpu", { encoding: "utf8" }).trim()
    : execSync("nproc", { encoding: "utf8" }).trim();
  console.log(`[build] NCNN ${NCNN_VERSION} with Vulkan via cmake -j${nproc} (~5 min)...`);
  const cmakeArgs = [
    `-DCMAKE_BUILD_TYPE=Release`,
    // Debug information for native crash reports (line numbers); optimization stays Release and the
    // packaged addon is stripped, so only the uploaded debug files grow.
    `-DCMAKE_C_FLAGS=-g`,
    `-DCMAKE_CXX_FLAGS=-g`,
    `-DNCNN_VULKAN=ON`,
    // NCNN's own OpenMP runtime: Apple Clang has no libomp, and without it NCNN silently builds
    // its operators single-threaded (opt.num_threads is then a no-op; the 0.4.1 macOS binary
    // shipped that way). Static, no runtime dependency, same on Linux.
    `-DNCNN_SIMPLEOMP=ON`,
    `-DNCNN_BUILD_EXAMPLES=OFF`,
    `-DNCNN_BUILD_TOOLS=OFF`,
    `-DNCNN_BUILD_BENCHMARK=OFF`,
    `-DCMAKE_INSTALL_PREFIX=${ncnnDir}`,
    ...(isMac ? [`-DCMAKE_OSX_ARCHITECTURES=${arch === "x64" ? "x86_64" : "arm64"}`] : []),
  ].join(" ");
  execSync(`cmake -B build ${cmakeArgs}`, { cwd: ncnnSrc, stdio: "inherit" });
  execSync(`cmake --build build -j${nproc}`, { cwd: ncnnSrc, stdio: "inherit" });
  execSync(`cmake --install build`, { cwd: ncnnSrc, stdio: "inherit" });

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] ncnn ${NCNN_VERSION} (built from source with Vulkan)`);
}

// ═══════════════════════════════════════════════════════════════
//  MuPDF (compile from source)
//  Windows: MSBuild  → libmupdf.lib, libthirdparty.lib, libresources.lib
//  macOS/Linux: make → libmupdf.a, libmupdf-third.a
// ═══════════════════════════════════════════════════════════════

const mupdfDir = join(LIB, "mupdf");
if (existsSync(join(mupdfDir, "include"))) {
  console.log(`[skip] mupdf ${MUPDF_VERSION}`);
} else {
  console.log(`[download] MuPDF ${MUPDF_VERSION} source...`);
  const tmp = tmpDir();
  download(
    `https://mupdf.com/downloads/archive/mupdf-${MUPDF_VERSION}-source.tar.gz`,
    join(tmp, "mupdf.tar.gz"),
  );
  extractTarGz(join(tmp, "mupdf.tar.gz"), tmp);
  const mupdfSrc = join(tmp, `mupdf-${MUPDF_VERSION}-source`);

  mkdirSync(join(mupdfDir, "include"), { recursive: true });
  mkdirSync(join(mupdfDir, "lib"), { recursive: true });

  if (isWin) {
    // ── Windows: MSBuild (use vswhere for reliable detection) ──
    let msbuild = "";
    const vswhere = "C:/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe";
    if (existsSync(vswhere)) {
      try {
        const result = execSync(
          `"${vswhere}" -latest -requires Microsoft.Component.MSBuild -find "MSBuild\\**\\Bin\\MSBuild.exe"`,
          { encoding: "utf8" },
        ).trim();
        if (result) msbuild = result.split("\n")[0].trim();
      } catch {}
    }
    if (!msbuild) {
      // Fallback: scan known paths (local dev machines)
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
    }
    if (!msbuild) {
      console.error("[error] MSBuild not found. Install VS Build Tools 2022+.");
      process.exit(1);
    }
    console.log(`[build] MuPDF ${MUPDF_VERSION} via MSBuild (~2-3 min)...`);
    execSync(
      `"${msbuild}" "${join(mupdfSrc, "platform", "win32", "mupdf.sln")}" ` +
      `-t:libmupdf -t:libthirdparty -t:libresources ` +
      `-p:Configuration=Release -p:Platform=x64 -maxCpuCount -verbosity:minimal -nologo`,
      { stdio: "inherit" },
    );

    cpSync(join(mupdfSrc, "include", "mupdf"), join(mupdfDir, "include", "mupdf"), { recursive: true });
    const libOut = join(mupdfSrc, "platform", "win32", "x64", "Release");
    for (const f of ["libmupdf.lib", "libthirdparty.lib", "libresources.lib"]) {
      cpSync(join(libOut, f), join(mupdfDir, "lib", f));
    }
  } else {
    // ── macOS / Linux: make ──
    const nproc = isMac
      ? execSync("sysctl -n hw.ncpu", { encoding: "utf8" }).trim()
      : execSync("nproc", { encoding: "utf8" }).trim();
    console.log(`[build] MuPDF ${MUPDF_VERSION} via make -j${nproc} (~2-5 min)...`);
    // -g: debug information for native crash reports, as for NCNN above.
    const xcflags = ["-g"];
    const extraFlags = [];
    if (isLinux) xcflags.push("-fPIC");
    if (isMac && arch !== process.arch) {
      const macArch = arch === "x64" ? "x86_64" : "arm64";
      xcflags.push(`-arch ${macArch}`);
      extraFlags.push(`XLDFLAGS="-arch ${macArch}"`);
    }
    extraFlags.push(`XCFLAGS="${xcflags.join(" ")}"`);
    execSync(
      `make -j${nproc} HAVE_X11=no HAVE_GLFW=no HAVE_GLUT=no HAVE_LIBCRYPTO=no HAVE_CURL=no ${extraFlags.join(" ")}`,
      { cwd: mupdfSrc, stdio: "inherit" },
    );

    cpSync(join(mupdfSrc, "include", "mupdf"), join(mupdfDir, "include", "mupdf"), { recursive: true });
    const buildDir = join(mupdfSrc, "build", "release");
    for (const f of readdirSync(buildDir).filter(n => n.endsWith(".a"))) {
      cpSync(join(buildDir, f), join(mupdfDir, "lib", f));
    }
  }

  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] mupdf ${MUPDF_VERSION}`);
}

// ═══════════════════════════════════════════════════════════════
console.log("");
console.log("=== All dependencies ready ===");
console.log("Build the addon:");
console.log("  npx cmake-js build -d native -O native/build");
