#!/usr/bin/env node
/**
 * Download and build native addon compile-time dependencies into native/lib/.
 * Cross-platform: Windows (MSVC), macOS (Clang), Linux (GCC).
 *
 * Run once after clone:  node scripts/setup-deps.mjs
 *
 * Downloads:
 *   - ONNX Runtime 1.31.1: headers from NuGet, the library from the onnxruntime-node npm package (only
 *     the target platform's files; the npm package is not a dependency). NuGet's Windows and Linux
 *     builds are CPU-only, while onnxruntime-node's carry DirectML (Windows) and WebGPU (all three).
 *     The library goes beside the addon in native/build/Release/ and into the platform package.
 *   - MuPDF 1.27.0 (compiled from source)
 *
 * Pitfalls:
 *   - ORT_API_MANUAL_INIT: the addon takes OrtGetApiBase from the library it opens, and its headers
 *     must not be newer than that library (the C API is backward compatible only).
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
 * release archives 404 since.
 */
const NUGET = {
  "Microsoft.ML.OnnxRuntime/1.31.1": "6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a",
};

/** The onnxruntime-node npm tarball the library comes from, pinned (sha256 of the .tgz, 2026-12-01). */
const ORT_NODE_SHA256 = {
  "1.31.1": "d7a3de2b1bba92614abc74af909cc0ba4f4dd5347735418794edeb58cfef2d22",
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
const ORT_VERSION = "1.31.1";
const MUPDF_VERSION = "1.27.0";

/** The ONNX Runtime files the addon loads on this platform (src/loader.ts names the library). */
const ORT_FILES = isWin
  ? ["onnxruntime.dll", "DirectML.dll", "dxcompiler.dll"]
  : isMac
    ? ["libonnxruntime.1.dylib"]
    : ["libonnxruntime.so.1"];
const nodePlatform = isWin ? "win32" : isMac ? "darwin" : "linux";

// ═══════════════════════════════════════════════════════════════
//  ONNX Runtime
// ═══════════════════════════════════════════════════════════════

const ortDir = join(LIB, "onnxruntime");
const ortStamp = join(ortDir, "VERSION");
const ortStampValue = `${ORT_VERSION} ${nodePlatform}-${arch}`;
if (existsSync(ortStamp) && readFileSync(ortStamp, "utf8").trim() === ortStampValue) {
  console.log(`[skip] onnxruntime ${ortStampValue}`);
} else {
  console.log(`[download] ONNX Runtime ${ORT_VERSION} headers (NuGet) and ${nodePlatform}-${arch} library (npm)...`);
  const tmp = tmpDir();
  downloadNuget("Microsoft.ML.OnnxRuntime", ORT_VERSION, join(tmp, "ort.nupkg"));
  extractZip(join(tmp, "ort.nupkg"), join(tmp, "ort"));
  rmSync(ortDir, { recursive: true, force: true });
  cpSync(join(tmp, "ort", "build", "native", "include"), join(ortDir, "include"), { recursive: true });

  if (ORT_NODE_SHA256[ORT_VERSION] == null) {
    console.error(`[error] onnxruntime-node ${ORT_VERSION} has no pinned sha256 in ORT_NODE_SHA256`);
    process.exit(1);
  }
  download(
    `https://registry.npmjs.org/onnxruntime-node/-/onnxruntime-node-${ORT_VERSION}.tgz`,
    join(tmp, "ort-node.tgz"),
    ORT_NODE_SHA256[ORT_VERSION],
  );
  const binDir = `package/bin/napi-v6/${nodePlatform}/${arch}`;
  run(`tar xzf "${join(tmp, "ort-node.tgz")}" -C "${tmp}" ${ORT_FILES.map((f) => `"${binDir}/${f}"`).join(" ")}`);
  mkdirSync(join(ortDir, "lib"), { recursive: true });
  for (const f of ORT_FILES) cpSync(join(tmp, binDir, f), join(ortDir, "lib", f));

  writeFileSync(ortStamp, `${ortStampValue}\n`);
  rmSync(tmp, { recursive: true, force: true });
  console.log(`[done] onnxruntime ${ortStampValue}: ${ORT_FILES.join(", ")}`);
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
          // -products *: without it vswhere skips a standalone Build Tools install. The C++ tools too: a
          // Build Tools install with MSBuild but no compiler (CircleCI's VS 2026) must not win as -latest.
          `"${vswhere}" -latest -products * -requires Microsoft.Component.MSBuild Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -find "MSBuild\\**\\Bin\\MSBuild.exe"`,
          { encoding: "utf8" },
        ).trim();
        if (result) msbuild = result.split("\n")[0].trim();
      } catch (error) {
        console.warn(`[warn] vswhere found no MSBuild with the C++ tools: ${error.message}`);
      }
    }
    if (!msbuild) {
      // Fallback: scan known paths (local dev machines)
      const vsRoots = [
        "C:/Program Files/Microsoft Visual Studio",
        "C:/Program Files (x86)/Microsoft Visual Studio",
      ];
      outer: for (const vs of vsRoots) {
        // VS 2022 and later install under the year; older layouts under the major version.
        for (const ver of ["2026", "2022", 18, 17, 16]) {
          for (const ed of ["BuildTools", "Enterprise", "Professional", "Community"]) {
            const candidate = join(vs, String(ver), ed, "MSBuild", "Current", "Bin", "MSBuild.exe");
            const compiler = join(vs, String(ver), ed, "VC", "Tools", "MSVC");
            if (existsSync(candidate) && existsSync(compiler)) { msbuild = candidate; break outer; }
          }
        }
      }
    }
    if (!msbuild) {
      console.error("[error] MSBuild with the C++ tools not found. Install VS Build Tools 2022+ with the C++ workload.");
      process.exit(1);
    }
    // MuPDF's projects name the VS 2019 toolset (v142). A machine with only a newer Build Tools has
    // not got it: build with the newest toolset this MSBuild carries instead.
    const toolsets = join(dirname(msbuild), "..", "..", "Microsoft", "VC");
    const toolset = ["v180", "v170", "v160"]
      .map((dir) => join(toolsets, dir, "Platforms", "x64", "PlatformToolsets"))
      .flatMap((dir) => (existsSync(dir) ? readdirSync(dir) : []))
      .sort()
      .reverse();
    const platformToolset = toolset.includes("v142") ? "" : toolset[0] ? `-p:PlatformToolset=${toolset[0]}` : "";
    console.log(`[build] MuPDF ${MUPDF_VERSION} via MSBuild ${platformToolset || "(v142)"} (~2-3 min)...`);
    execSync(
      `"${msbuild}" "${join(mupdfSrc, "platform", "win32", "mupdf.sln")}" ` +
      `-t:libmupdf -t:libthirdparty -t:libresources ` +
      `-p:Configuration=Release -p:Platform=x64 ${platformToolset} -maxCpuCount -verbosity:minimal -nologo`,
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
    // -g: debug information for native crash reports.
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
