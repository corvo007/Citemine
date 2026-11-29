/**
 * Stage the repository's docext wrapper with a compatible native runtime.
 * Shared by the JS bundle, portable package and SEA package.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const source = join(root, "packages", "docext");
const platformName = `@citemine/docext-${process.platform}-${process.arch}`;
const requiredApi = 5;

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
  return {
    binary,
    libraries: local ? join(source, "native", "lib", "onnxruntime", "lib") : dirname(binary),
  };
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
  if (process.platform === "darwin") {
    copyFileSync(join(runtime.libraries, "libonnxruntime.dylib"), join(target, "libonnxruntime.dylib"));
    const dependency = execFileSync("otool", ["-L", binary], { encoding: "utf8" })
      .split("\n")
      .find((line) => /libonnxruntime.*\.dylib/.test(line))
      ?.trim()
      .split(/\s+/)[0];
    if (!dependency) throw new Error("Cannot locate docext's ONNX Runtime dynamic dependency");
    execFileSync("install_name_tool", ["-change", dependency, "@loader_path/libonnxruntime.dylib", binary]);
    execFileSync("codesign", ["--force", "--sign", "-", binary], { stdio: "pipe" });
  } else if (process.platform === "win32") {
    for (const name of ["onnxruntime.dll", "DirectML.dll", "onnxruntime_providers_shared.dll"]) {
      const path = join(runtime.libraries, name);
      if (name !== "onnxruntime_providers_shared.dll" || existsSync(path)) copyFileSync(path, join(target, name));
    }
  } else {
    copyFileSync(join(runtime.libraries, "libonnxruntime.so"), join(target, "libonnxruntime.so"));
    // Preserve ELF SONAME aliases without duplicating the large shared library.
    for (const name of readdirSync(runtime.libraries).filter((name) => /^libonnxruntime\.so\.\d/.test(name))) {
      const alias = join(target, name);
      if (!existsSync(alias)) symlinkSync("libonnxruntime.so", alias);
    }
  }
  execFileSync(
    process.execPath,
    [
      "-e",
      `const a=require(process.argv[1]);if(a.getApiVersion?.()!==${requiredApi})throw new Error("Staged native API mismatch");`,
      binary,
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
