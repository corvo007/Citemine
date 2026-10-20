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

export function resolveOrtDllPath(): string {
  const ext = process.platform === "darwin" ? "dylib" : process.platform === "win32" ? "dll" : "so";
  const prefix = process.platform === "win32" ? "" : "lib";
  const filename = `${prefix}onnxruntime.${ext}`;

  // Dev mode: native/lib/
  const devPath = join(__dirname, "..", "native", "lib", "onnxruntime", "lib", filename);
  if (existsSync(devPath)) return devPath;

  // Production: co-located with .node in per-platform package
  const platform = process.platform;
  const arch = process.arch;
  const pkg = `@citemine/docext-${platform}-${arch}`;
  try {
    const pkgMain = nodeRequire.resolve(pkg);
    return join(dirname(pkgMain), filename);
  } catch (cause) {
    throw new Error(`@citemine/docext: cannot resolve ORT library for ${platform}-${arch}`, { cause });
  }
}
