#!/usr/bin/env node
/**
 * Download and build native addon compile-time dependencies into native/lib/.
 * Cross-platform: Windows (MSVC), macOS (Clang), Linux (GCC).
 *
 * Run once after clone:  node scripts/setup-deps.mjs
 *
 * Downloads:
 *   - ONNX Runtime headers only, at the version of the root package.json's onnxruntime-node: the addon
 *     loads the library onnxruntime-node ships at run time (src/loader.ts), and its headers must not
 *     be newer than that library (the C API is backward compatible only).
 *   - NCNN 20260113 (GitHub prebuilt, Vulkan-enabled)
 *   - MuPDF 1.27.0 (compiled from source)
 *
 * Pitfalls:
 *   - ORT_API_MANUAL_INIT: the addon takes OrtGetApiBase from the library it opens.
 *   - NCNN prebuilt libs use /MD (dynamic CRT) on Windows. CMakeLists must match.
 *   - NCNN Vulkan must disable FP16 for TATR inference.
 *   - MuPDF has no prebuilt C static lib; compiled from source on all platforms.
 */

import { existsSync, mkdirSync, cpSync, rmSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createHash, randomBytes } from "node:crypto";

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

// --retry-all-errors arrived in curl 7.71; the manylinux_2_28 build image has 7.61.
const RETRY_ALL = execSync("curl --help all", { encoding: "utf8" }).includes("--retry-all-errors")
  ? "--retry-all-errors"
  : "";

function download(url, dest, sha256) {
  console.log(`  curl ${url.split("/").pop()}...`);
  // -f: an HTTP error page (a 504 from the GitHub release CDN) must not be saved as the archive.
  // GitHub's release CDN returns 504 for single assets for minutes at a time (two publish runs on
  // 2026-11-08 died on it); ride it out for up to ten minutes rather than fail the whole matrix.
  run(`curl -fsSL --retry 30 --retry-delay 20 --retry-max-time 600 ${RETRY_ALL} "${url}" -o "${dest}"`);
  if (sha256 == null) return;
  const actual = createHash("sha256").update(readFileSync(dest)).digest("hex");
  if (actual !== sha256) {
    console.error(`[error] ${url}: sha256 ${actual}, expected ${sha256}`);
    process.exit(1);
  }
}

/**
 * NuGet packages by "id/version", pinned (sha256 of the .nupkg). The headers come from NuGet: Microsoft
 * made its GitHub repositories private on 2026-11-17 during a supply-chain investigation, and the
 * release archives 404 since. Add the hash when the root package.json moves onnxruntime-node.
 */
const NUGET = {
  "Microsoft.ML.OnnxRuntime/1.31.1": "6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a",
};

function downloadNuget(id, version, dest) {
  const sha256 = NUGET[`${id}/${version}`];
  if (sha256 == null) {
    console.error(`[error] ${id} ${version} has no pinned sha256 in NUGET`);
    process.exit(1);
  }
  download(`https://www.nuget.org/api/v2/package/${id}/${version}`, dest, sha256);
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
/** The onnxruntime-node the root package.json installs, as yarn.lock resolves it. */
function onnxRuntimeNodeVersion() {
  const lock = readFileSync(join(ROOT, "..", "..", "..", "yarn.lock"), "utf8");
  const version = /^"?onnxruntime-node@[^\n]*:\n\s+version "([^"]+)"/m.exec(lock)?.[1];
  if (version == null) {
    console.error("[error] yarn.lock has no onnxruntime-node entry");
    process.exit(1);
  }
  return version;
}
const ORT_VERSION = onnxRuntimeNodeVersion();
const NCNN_VERSION = "20260113";
const MUPDF_VERSION = "1.27.0";

// ═══════════════════════════════════════════════════════════════
//  ONNX Runtime
// ═══════════════════════════════════════════════════════════════

const ortDir = join(LIB, "onnxruntime");
const ortStamp = join(ortDir, "VERSION");
if (existsSync(ortStamp) && readFileSync(ortStamp, "utf8").trim() === ORT_VERSION) {
  console.log(`[skip] onnxruntime headers ${ORT_VERSION}`);
} else {
  // Headers only; the library is onnxruntime-node's.
  console.log(`[download] ONNX Runtime ${ORT_VERSION} headers (NuGet)...`);
  const tmp = tmpDir();
  downloadNuget("Microsoft.ML.OnnxRuntime", ORT_VERSION, join(tmp, "ort.nupkg"));
  extractZip(join(tmp, "ort.nupkg"), join(tmp, "ort"));
  rmSync(ortDir, { recursive: true, force: true });
  cpSync(join(tmp, "ort", "build", "native", "include"), join(ortDir, "include"), { recursive: true });
  writeFileSync(ortStamp, `${ORT_VERSION}\n`);
  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] onnxruntime headers ${ORT_VERSION}`);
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
