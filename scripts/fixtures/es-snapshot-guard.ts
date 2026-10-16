import { existsSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";

// Runs before imports of DB/Client. Benchmark commands may only open a clone.
const dataDir = process.env["CITEMINE_DATA_DIR"];
if (process.env["CITEMINE_ES_BENCHMARK_SNAPSHOT"] !== "1" || dataDir == null) {
  throw new Error("Set CITEMINE_DATA_DIR to a prepared snapshot and CITEMINE_ES_BENCHMARK_SNAPSHOT=1.");
}
const resolved = realpathSync(dataDir);
if (basename(resolved) !== "snapshot" || resolved === resolve("data") || !existsSync(`${resolved}/app.db`)) {
  throw new Error(
    "Benchmark requires an existing app.db under a directory named snapshot; production data is prohibited.",
  );
}
process.env["CITEMINE_DATA_DIR"] = resolved;
