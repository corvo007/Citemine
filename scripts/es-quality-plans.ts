import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import pMap from "p-map";
import { sqlite } from "../src/DB/Client";
import { getSettings } from "../src/Services/Settings";
import { planQuery } from "../src/Services/Query/QueryPlanner";
import { buildPlannerSystemPrompt } from "../src/Services/Query/PlannerPrompt";
import { queryPlanSchema } from "../src/Types/Query";
import { fixtureSchema } from "./fixtures/es-benchmark-types";
const fixturePath = process.argv[2] ?? "scripts/fixtures/es-queries.json";
const out = process.argv[3] ?? "../es-experiment/quality-round/dev-plans.json";
const fixture = fixtureSchema.parse(JSON.parse(readFileSync(fixturePath, "utf8")));
const queries = fixture.queries.filter((q) => !q.expectEmpty && q.knownWorkIds.length === 0);
const rows = z
  .array(z.object({ language: z.string().nullable(), n: z.number() }))
  .parse(sqlite.prepare("SELECT language,count(*) AS n FROM works GROUP BY language").all());
const languages = Object.fromEntries(rows.map((r) => [r.language ?? "unknown", r.n]));
const config = getSettings().llm.planner;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const { apiKey: _secret, ...publicConfig } = config;
const fingerprint = hash({
  config: publicConfig,
  prompt: buildPlannerSystemPrompt(languages),
  fixtureHash: hash(fixture),
});
const cacheSchema = z.object({
  fingerprint: z.string(),
  queries: z.array(z.object({ id: z.string(), text: z.string(), plan: queryPlanSchema, milliseconds: z.number() })),
});
const cache = existsSync(out)
  ? cacheSchema.parse(JSON.parse(readFileSync(out, "utf8")))
  : { fingerprint, queries: [] as z.infer<typeof cacheSchema>["queries"] };
if (cache.fingerprint !== fingerprint) throw new Error("Planner cache identity differs");
console.log(JSON.stringify({ model: config.model, questions: queries.length, languages }));
await pMap(
  queries,
  async (query) => {
    if (cache.queries.some((q) => q.id === query.id && q.text === query.text)) return;
    const started = Date.now(),
      plan = await planQuery(query.text, config, AbortSignal.timeout(180000), languages);
    cache.queries.push({ id: query.id, text: query.text, plan, milliseconds: Date.now() - started });
    writeFileSync(out, JSON.stringify(cache, null, 2) + "\n", { mode: 0o600 });
    console.log(
      JSON.stringify({
        id: query.id,
        milliseconds: Date.now() - started,
        rewrites: plan.rewrites.length,
        keyphrases: plan.keyphrases.length,
      }),
    );
  },
  { concurrency: 2 },
);
