/**
 * Stage the repository's docext wrapper with a compatible native runtime.
 * Shared by the JS bundle, portable package and SEA package.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const source = join(root, "packages", "docext");
const platformName = `@citemine/docext-${process.platform}-${process.arch}`;
const requiredApi = 6;
/** The ONNX Runtime files the addon loads (packages/docext/src/loader.ts), by platform. */
const ORT_FILES = {
  win32: ["onnxruntime.dll", "DirectML.dll", "dxcompiler.dll"],
  darwin: ["libonnxruntime.1.dylib"],
  linux: ["libonnxruntime.so.1"],
};

function resolveRuntime() {
  const local = [
    join(source, "native", "build", "Release", "docext.node"),
    join(source, "native", "build", "docext.node"),
  ].find(existsSync);
  let binary = local;
  if (!binary) {
    try {
      binary = require.resolve(platformName);
    } catch (cause) {
      throw new Error("Build packages/docext native dependencies and native addon before packaging.", { cause });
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
    throw new Error(
      `Incompatible docext runtime at ${binary}. Rebuild packages/docext native addon (API v${requiredApi}).`,
      { cause },
    );
  }
  return { binary };
}

function copyRuntime(runtime, target) {
  mkdirSync(target, { recursive: true });
  const binary = join(target, "docext.node");
  copyFileSync(runtime.binary, binary);
  // Native crash reporting's handler process (and its Windows Error Reporting module), beside the
  // addon where the wrapper looks; a runtime older than 0.5.1 has neither and reports no native crashes.
  for (const name of process.platform === "win32"
    ? ["crashpad_handler.exe", "crashpad_wer.dll"]
    : ["crashpad_handler"]) {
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
        `No ${name} beside ${runtime.binary}: rerun packages/docext/scripts/setup-deps.mjs and the native build`,
      );
    copyFileSync(from, join(target, name));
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
      join(source, "test", "add.onnx"),
    ],
    { stdio: "pipe" },
  );
}

export function verifyDocextRuntime() {
  resolveRuntime();
}

export function stageLocalDocext(targetNodeModules) {
  const runtime = resolveRuntime();
  const pkg = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  const wrapper = join(targetNodeModules, "@citemine", "docext");
  const platform = join(targetNodeModules, ...platformName.split("/"));
  mkdirSync(wrapper, { recursive: true });
  execFileSync(
    process.execPath,
    [require.resolve("typescript/bin/tsc"), "-p", join(source, "tsconfig.json"), "--outDir", join(wrapper, "dist")],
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
  copyFileSync(join(source, "native", "index.d.ts"), join(wrapper, "native", "index.d.ts"));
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
