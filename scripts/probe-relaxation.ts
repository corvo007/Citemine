/**
 * Live check of structured-query relaxation: run every ladder level of archived plans
 * against the real Europe PMC and arXiv providers and record hit counts per level.
 * Usage: node --import tsx scripts/probe-relaxation.ts PLAN_FILE... (evaluate-query-planning outputs)
 */
import { readFileSync, writeFileSync } from "node:fs";
import pMap from "p-map";
import { z } from "zod";
import { queryPlanSchema } from "@/Types/Query";
import { buildEuropePmcQueries, buildArxivQueries } from "@/Providers/Search/QueryBuilder";
import { searchPubMed } from "@/Providers/Search/PubMed";
import { searchArxiv } from "@/Providers/Search/ArXiv";
import { cascadeSearch } from "@/Providers/Search/SearchHelpers";

const files = process.argv.slice(2);
if (files.length === 0) throw new Error("Pass evaluation result files");
const fileSchema = z.object({ results: z.array(z.object({ id: z.string(), run: z.number(), plan: queryPlanSchema })) });
const plans = files.flatMap((file) =>
  fileSchema
    .parse(JSON.parse(readFileSync(file, "utf8")))
    .results.filter((row) => row.run === 0)
    .map((row) => ({ id: row.id, plan: row.plan })),
);

const LIMIT = 10;
const providers = [
  {
    name: "europepmc",
    build: buildEuropePmcQueries,
    search: searchPubMed,
    cascade: (queries: string[]) =>
      cascadeSearch(
        queries,
        (q) => searchPubMed(q, LIMIT, AbortSignal.timeout(60_000)),
        LIMIT,
        (r) => r.id,
      ),
  },
  {
    name: "arxiv",
    build: buildArxivQueries,
    search: searchArxiv,
    cascade: (queries: string[]) =>
      cascadeSearch(
        queries,
        (q) => searchArxiv(q, LIMIT, AbortSignal.timeout(60_000)),
        LIMIT,
        (r) => r.arxivId,
      ),
  },
] as const;

const jobs = plans.flatMap(({ id, plan }) =>
  providers.flatMap((provider) =>
    provider
      .build(plan)
      .map((query, level) => ({ id, provider: provider.name, level, query, search: provider.search })),
  ),
);
const results = await pMap(
  jobs,
  async ({ search, ...job }) => {
    const started = performance.now();
    try {
      const hits = (await search(job.query, LIMIT, AbortSignal.timeout(60_000))).length;
      return { ...job, hits, seconds: (performance.now() - started) / 1000 };
    } catch (error) {
      return { ...job, error: error instanceof Error ? error.message : String(error) };
    }
  },
  { concurrency: 1 },
);
const cascades = await pMap(
  plans.flatMap(({ id, plan }) => providers.map((provider) => ({ id, provider, queries: provider.build(plan) }))),
  async ({ id, provider, queries }) => {
    try {
      return { id, provider: provider.name, cascadeHits: (await provider.cascade(queries)).length };
    } catch (error) {
      return { id, provider: provider.name, error: error instanceof Error ? error.message : String(error) };
    }
  },
  { concurrency: 1 },
);

for (const { id } of plans)
  for (const { name } of providers) {
    const levels = results.filter((r) => r.id === id && r.provider === name);
    const cells = levels.map((r) => ("hits" in r ? `L${r.level}=${r.hits}` : `L${r.level}=ERR`));
    const used = levels.find((r) => "hits" in r && r.hits > 0);
    const cascade = cascades.find((r) => r.id === id && r.provider === name);
    const filled = cascade == null || !("cascadeHits" in cascade) ? "ERR" : String(cascade.cascadeHits);
    console.log(
      `${id.padEnd(22)} ${name.padEnd(10)} ${cells.join(" ")}  first-non-empty → ${used == null ? "none" : `L${used.level}`}  cascade=${filled}`,
    );
  }
writeFileSync(
  "docs/reports/assets/2026-10-21-query-planning/relaxation-probe.json",
  JSON.stringify({ levels: results, cascades }, null, 2) + "\n",
);
