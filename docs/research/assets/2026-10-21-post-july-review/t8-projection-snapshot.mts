// T8: JATS parsing + region projection output, excluding source-provenance fields. Run before/after and diff.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const { parsePmcXml } = await import("@/Providers/FullText/ApiExtractor");
const { markdownToRegions } = await import("@/Providers/OCR/MarkdownToRegions");
const { projectRegions } = await import("@/Lib/ObjectProjection");

const [gtDir, ocrDir, outPath] = process.argv.slice(2) as [string, string, string];
type Projected = ReturnType<typeof projectRegions>;
const strip = (objects: Projected) =>
  objects.map((o) => {
    const raw = JSON.parse(o.rawPayload) as Record<string, unknown>;
    delete raw["sourceSpan"];
    delete raw["sourceUnit"];
    return { ...o, rawPayload: raw };
  });
// The third argument is ignored once projectRegions no longer accepts a snapshot.
const project = projectRegions as unknown as (r: unknown, t?: string, s?: unknown) => Projected;

const out: Record<string, unknown> = {};
for (const file of readdirSync(gtDir).filter((f) => f.endsWith(".xml")).sort()) {
  const pmcid = file.replace(/\.xml$/, "");
  const result = parsePmcXml(readFileSync(join(gtDir, file), "utf8"), pmcid);
  if (!result.success) {
    out[`jats:${pmcid}`] = { success: false, error: result.error };
    continue;
  }
  const { sourceSnapshot, ...content } = result.content as typeof result.content & { sourceSnapshot?: unknown };
  const regions = markdownToRegions(content.markdown ?? "", new Map());
  out[`jats:${pmcid}`] = { content, projected: strip(project(regions, content.title, sourceSnapshot)) };
}
for (const file of readdirSync(ocrDir).filter((f) => f.endsWith(".json")).sort().slice(0, 100)) {
  const env = JSON.parse(readFileSync(join(ocrDir, file), "utf8")) as { processed?: unknown };
  if (!Array.isArray(env.processed)) continue;
  out[`ocr:${file}`] = strip(project(env.processed, "Probe Title"));
}
writeFileSync(outPath, JSON.stringify(out));
console.log(`wrote ${Object.keys(out).length} entries to ${outPath}`);
process.exit(0);
