/** Replay frozen before/after lexical queries against the actual Europe PMC provider. */
import { readFileSync, writeFileSync } from "node:fs";
import pMap from "p-map";
import { z } from "zod";
import { searchPubMed, normalizeEuropePmcEntry } from "@/Providers/Search/PubMed";
const dir = "docs/reports/assets/2026-10-21-query-planning";
const inputSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      europePmcQuery: z.string(),
    }),
  ),
});
const selected = new Set(["boron-distribution", "material-comparison", "clinical-constraints", "methods"]);
const jobs = ["before", "refined"].flatMap((label) =>
  inputSchema
    .parse(JSON.parse(readFileSync(`${dir}/${label}.json`, "utf8")))
    .results.filter((row) => selected.has(row.id))
    .map((row) => ({ ...row, label })),
);
const results = await pMap(
  jobs,
  async (job) => {
    const started = performance.now();
    try {
      const papers = (await searchPubMed(job.europePmcQuery, 5, AbortSignal.timeout(60_000))).map(
        normalizeEuropePmcEntry,
      );
      const result = { ...job, seconds: (performance.now() - started) / 1000, papers };
      console.log(JSON.stringify({ id: job.id, label: job.label, count: papers.length, seconds: result.seconds }));
      return result;
    } catch (error) {
      const result = { ...job, error: error instanceof Error ? error.message : String(error) };
      console.log(JSON.stringify(result));
      return result;
    }
  },
  { concurrency: 2 },
);
writeFileSync(`${dir}/europepmc-replay.json`, JSON.stringify(results, null, 2) + "\n");
