/**
 * Stage @citemine/docext and its platform native runtime into a packaged node_modules directory.
 * Shared by the JS bundle, portable package and SEA package.
 *
 * Uses the installed npm packages by default; set CITEMINE_DOCEXT_DIR (e.g. ../docext) to stage
 * from a local checkout of the standalone docext repository instead.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const platformName = `@citemine/docext-${process.platform}-${process.arch}`;
const requiredApi = 6;
/** The ONNX Runtime files the addon loads (@citemine/docext loader), by platform. */
const ORT_FILES = {
  win32: ["onnxruntime.dll", "DirectML.dll", "dxcompiler.dll"],
  darwin: ["libonnxruntime.1.dylib"],
  linux: ["libonnxruntime.so.1"],
};
const WIN_VCRUNTIME_FILES = [
  "msvcp140.dll",
  "msvcp140_1.dll",
  "msvcp140_atomic_wait.dll",
  "vcruntime140.dll",
  "vcruntime140_1.dll",
];

function resolveOverrideDir() {
  const raw = process.env.CITEMINE_DOCEXT_DIR?.trim();
  return raw ? resolve(root, raw) : null;
}

function resolveRuntime(overrideDir) {
  let binary;
  if (overrideDir) {
    binary = [
      join(overrideDir, "native", "build", "Release", "docext.node"),
      join(overrideDir, "native", "build", "docext.node"),
    ].find(existsSync);
  }
  if (!binary) {
    try {
      binary = require.resolve(platformName);
    } catch (cause) {
      throw new Error(
        `Missing ${platformName}. Run \`yarn install\` (or set CITEMINE_DOCEXT_DIR to a built local docext checkout).`,
        { cause },
      );
    }
  }
  try {
    execFileSync(
      process.execPath,
      [
        "-e",
        `const a=require(process.argv[1]);if(a.getApiVersion?.()!==${requiredApi})throw new Error("Expected native API v${requiredApi}");`,
        binary,
      ],
      { stdio: "pipe" },
    );
  } catch (cause) {
    const hint = overrideDir
      ? `Rebuild the native addon in ${overrideDir} (API v${requiredApi}).`
      : `Run \`yarn install\` or check the @citemine/docext version (expected API v${requiredApi}).`;
    throw new Error(`Incompatible docext runtime at ${binary}. ${hint}`, { cause });
  }
  return { binary };
}

function copyRuntime(runtime, target) {
  mkdirSync(target, { recursive: true });
  const binary = join(target, "docext.node");
  copyFileSync(runtime.binary, binary);
  // Native crash reporting's handler process (and its Windows Error Reporting module), beside the
  // addon where the wrapper looks; a runtime without them reports no native crashes.
  for (const name of process.platform === "win32" ? ["sentry-crash.exe", "sentry-wer.dll"] : ["sentry-crash"]) {
    const from = join(dirname(runtime.binary), name);
    if (existsSync(from)) {
      copyFileSync(from, join(target, name));
      if (process.platform === "darwin")
        execFileSync("codesign", ["--force", "--sign", "-", join(target, name)], { stdio: "pipe" });
    }
  }
  // ONNX Runtime beside the addon, where the wrapper loads it (and DirectML.dll, dxcompiler.dll on Windows).
  for (const name of ORT_FILES[process.platform] ?? ORT_FILES.linux) {
    const from = join(dirname(runtime.binary), name);
    if (!existsSync(from))
      throw new Error(
        `No ${name} beside ${runtime.binary}: reinstall ${platformName} (yarn install) or rebuild CITEMINE_DOCEXT_DIR`,
      );
    copyFileSync(from, join(target, name));
  }
  if (process.platform === "win32") {
    for (const name of WIN_VCRUNTIME_FILES) {
      const from = join(dirname(runtime.binary), name);
      if (existsSync(from)) copyFileSync(from, join(target, name));
    }
  }
  if (process.platform === "darwin") execFileSync("codesign", ["--force", "--sign", "-", binary], { stdio: "pipe" });
  // The staged addon opens the staged ONNX Runtime and runs a one-node model: ORT loads only on first
  // use, so the API version alone says nothing about the library beside it. In a child process:
  // Windows cannot replace a DLL a live process has loaded.
  const ortLibrary = join(target, (ORT_FILES[process.platform] ?? ORT_FILES.linux)[0]);
  execFileSync(
    process.execPath,
    [
      "-e",
      `const [binary, ort, model] = process.argv.slice(1);
const a = require(binary);
if (a.getApiVersion?.() !== ${requiredApi}) throw new Error("Staged native API mismatch");
a.initOnnxRuntime(ort);
const s = a.createSession(model, { provider: "cpu", threads: 1 });
const x = { type: "float32", data: Float32Array.from([1, 2, 3]), dims: [3] };
a.runSession(s.id, { a: x, b: x }, ["sum"]).then((out) => {
  if (Array.from(out.sum.data).join(",") !== "2,4,6") throw new Error("Staged ONNX Runtime gave " + Array.from(out.sum.data));
  a.releaseSession(s.id);
  a.dispose();
});`,
      binary,
      ortLibrary,
      join(root, "scripts", "fixtures", "add.onnx"),
    ],
    { stdio: "pipe" },
  );
}

export function verifyDocextRuntime() {
  resolveRuntime(resolveOverrideDir());
}

export function stageLocalDocext(targetNodeModules) {
  const overrideDir = resolveOverrideDir();
  const runtime = resolveRuntime(overrideDir);
  const wrapper = join(targetNodeModules, "@citemine", "docext");
  const platform = join(targetNodeModules, ...platformName.split("/"));
  rmSync(wrapper, { recursive: true, force: true });
  mkdirSync(wrapper, { recursive: true });

  let pkg;
  if (overrideDir) {
    const pkgPath = join(overrideDir, "package.json");
    if (!existsSync(pkgPath)) throw new Error(`CITEMINE_DOCEXT_DIR has no package.json: ${overrideDir}`);
    pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    execFileSync(
      process.execPath,
      [
        require.resolve("typescript/bin/tsc"),
        "-p",
        join(overrideDir, "tsconfig.json"),
        "--outDir",
        join(wrapper, "dist"),
      ],
      { cwd: root, stdio: "inherit" },
    );
    writeFileSync(
      join(wrapper, "package.json"),
      JSON.stringify(
        {
          name: pkg.name,
          version: pkg.version,
          description: pkg.description,
          type: pkg.type,
          main: pkg.main,
          types: pkg.types,
          exports: pkg.exports,
          license: pkg.license,
          repository: pkg.repository,
          optionalDependencies: { [platformName]: pkg.version },
        },
        null,
        2,
      ) + "\n",
    );
    mkdirSync(join(wrapper, "native"), { recursive: true });
    copyFileSync(join(overrideDir, "native", "index.d.ts"), join(wrapper, "native", "index.d.ts"));
  } else {
    const installedDir = join(root, "node_modules", "@citemine", "docext");
    const pkgPath = join(installedDir, "package.json");
    if (!existsSync(pkgPath) || !existsSync(join(installedDir, "dist", "index.js"))) {
      throw new Error("Installed @citemine/docext package is missing or incomplete. Run `yarn install`.");
    }
    pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    cpSync(join(installedDir, "dist"), join(wrapper, "dist"), { recursive: true });
    mkdirSync(join(wrapper, "native"), { recursive: true });
    copyFileSync(join(installedDir, "native", "index.d.ts"), join(wrapper, "native", "index.d.ts"));
    copyFileSync(pkgPath, join(wrapper, "package.json"));
  }

  // The release may already hold the installed platform package; none of its files may stay.
  rmSync(platform, { recursive: true, force: true });
  copyRuntime(runtime, platform);
  writeFileSync(
    join(platform, "package.json"),
    JSON.stringify(
      {
        name: platformName,
        version: pkg.version,
        main: "docext.node",
        os: [process.platform],
        cpu: [process.arch],
        license: pkg.license,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`→ staged docext ${pkg.version}, native API v${requiredApi} (${runtime.binary})`);
}
