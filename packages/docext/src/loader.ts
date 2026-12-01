import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import type { NativeAddon } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

export function loadAddon(): NativeAddon {
  // Dev mode: local cmake-js build output
  const devCandidates = [
    join(__dirname, "..", "native", "build", "Release", "docext.node"),
    join(__dirname, "..", "native", "build", "docext.node"),
  ];
  for (const p of devCandidates) {
    if (existsSync(p)) return nodeRequire(p) as NativeAddon;
  }

  // Production: per-platform npm package
  const platform = process.platform;
  const arch = process.arch;
  const pkg = `@citemine/docext-${platform}-${arch}`;
  try {
    return nodeRequire(pkg) as NativeAddon;
  } catch (cause) {
    throw new Error(
      `@citemine/docext: failed to load ${pkg}. ` +
        `Check that the platform package and its native libraries are installed.`,
      { cause },
    );
  }
}

/** crashpad_handler, copied beside docext.node by the native build and the platform package. */
export function resolveCrashHandlerPath(): string {
  const filename = process.platform === "win32" ? "crashpad_handler.exe" : "crashpad_handler";
  const devPath = join(__dirname, "..", "native", "build", "Release", filename);
  if (existsSync(devPath)) return devPath;
  const pkg = `@citemine/docext-${process.platform}-${process.arch}`;
  try {
    return join(dirname(nodeRequire.resolve(pkg)), filename);
  } catch (cause) {
    throw new Error(`@citemine/docext: cannot resolve crashpad_handler for ${process.platform}-${process.arch}`, {
      cause,
    });
  }
}

/** The ONNX Runtime library shipped beside docext.node (native build output or platform package). */
export function resolveOrtLibraryPath(): string {
  const filename =
    process.platform === "win32"
      ? "onnxruntime.dll"
      : process.platform === "darwin"
        ? "libonnxruntime.1.dylib"
        : "libonnxruntime.so.1";
  const devPath = join(__dirname, "..", "native", "build", "Release", filename);
  if (existsSync(devPath)) return devPath;
  const pkg = `@citemine/docext-${process.platform}-${process.arch}`;
  try {
    return join(dirname(nodeRequire.resolve(pkg)), filename);
  } catch (cause) {
    throw new Error(
      `@citemine/docext: cannot resolve the ONNX Runtime library for ${process.platform}-${process.arch}`,
      {
        cause,
      },
    );
  }
}
