/**
 * Extract each PDF in a list through the production local-extraction path and write the regions
 * as JSON, for reviewing extraction quality on Chinese (CNKI) papers.
 *
 *   npx tsx docs/reports/assets/2026-12-05-chinese-pdf-extraction/cnki-extract.ts <list file> <output dir>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { initLogger } from "@/Lib/Logger";
import { adapter, stopLocalExtractor } from "@/Providers/OCR/LocalExtractorThread";
import { localDoclingProviderSchema } from "@/Types/ProviderSettings";

const [listFile, outDir] = process.argv.slice(2);
if (listFile == null || outDir == null) throw new Error("usage: cnki-extract.ts <list> <out dir>");
mkdirSync(outDir, { recursive: true });
await initLogger({ mode: "cli", level: "warn" });
const config = localDoclingProviderSchema.parse({ provider: "local_docling" });
const paths = readFileSync(listFile, "utf8").split("\n").filter((line) => line.trim().length > 0);
for (const [i, path] of paths.entries()) {
  const id = createHash("sha1").update(path).digest("hex").slice(0, 10);
  const started = Date.now();
  try {
    const regions = await adapter.parse(config, path, { skipImages: true });
    writeFileSync(join(outDir, `${id}.json`), JSON.stringify({ path, ms: Date.now() - started, regions }));
    console.log(`${i + 1}/${paths.length} ok ${regions.length} regions ${Date.now() - started} ms ${path.split("/").at(-1)}`);
  } catch (err) {
    writeFileSync(join(outDir, `${id}.json`), JSON.stringify({ path, error: (err as Error).message }));
    console.log(`${i + 1}/${paths.length} FAIL ${(err as Error).message.slice(0, 160)} ${path.split("/").at(-1)}`);
  }
}
await stopLocalExtractor();
process.exit(0);
