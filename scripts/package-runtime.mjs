import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2];
if (!["sea", "portable"].includes(mode)) throw new Error("Expected sea or portable packaging mode");

async function fetchChecked(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  return response;
}

async function packagingNode() {
  const override = process.env.CITEMINE_NODE_BINARY;
  if (override) return resolve(override);
  if (process.config.variables.node_shared !== true) return process.execPath;
  if (!["darwin", "linux"].includes(process.platform)) {
    throw new Error("Set CITEMINE_NODE_BINARY to a standalone Node runtime for packaging");
  }
  const name = `node-${process.version}-${process.platform}-${process.arch}`;
  const cache = join(root, "node_modules", ".cache", "citemine-node");
  const binary = join(cache, name, "bin", "node");
  if (existsSync(binary)) return binary;
  mkdirSync(cache, { recursive: true });
  const filename = `${name}.tar.gz`;
  const base = `https://nodejs.org/dist/${process.version}`;
  console.log(`Shared Node runtime detected; caching standalone ${name} from nodejs.org`);
  const checksums = await (await fetchChecked(`${base}/SHASUMS256.txt`)).text();
  const expected = checksums
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .find((parts) => parts[1] === filename)?.[0];
  if (!expected) throw new Error(`Official checksum not found for ${filename}`);
  const archive = join(cache, `${filename}.tmp`);
  const response = await fetchChecked(`${base}/${filename}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
  const actual = createHash("sha256").update(readFileSync(archive)).digest("hex");
  if (actual !== expected) {
    rmSync(archive);
    throw new Error(`Checksum mismatch for ${filename}`);
  }
  const extract = join(cache, `${name}.extracting`);
  rmSync(extract, { recursive: true, force: true });
  mkdirSync(extract, { recursive: true });
  execFileSync("tar", ["-xzf", archive, "-C", extract], { stdio: "inherit" });
  renameSync(join(extract, name), join(cache, name));
  rmSync(extract, { recursive: true, force: true });
  rmSync(archive);
  return binary;
}

const binary = await packagingNode();
const details = JSON.parse(
  execFileSync(
    binary,
    [
      "-p",
      "JSON.stringify({platform:process.platform,arch:process.arch,abi:process.versions.modules,shared:process.config.variables.node_shared})",
    ],
    { encoding: "utf8" },
  ),
);
if (
  details.platform !== process.platform ||
  details.arch !== process.arch ||
  details.abi !== process.versions.modules ||
  details.shared === true
) {
  throw new Error(
    "Packaging Node must be standalone and match the current platform, architecture and native-module ABI",
  );
}
const script = mode === "sea" ? "build-sea.mjs" : "package.mjs";
const result = spawnSync(binary, [join(root, "scripts", script), ...process.argv.slice(3)], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, PATH: `${dirname(binary)}${delimiter}${process.env.PATH ?? ""}` },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
