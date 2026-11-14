/**
 * Experiment (2026-11-15): can the judge role's model check an answer's table rows against the passages
 * they cite? One call per answer with the configured judge entry, the material the answer model read
 * (docs/reports/2026-11-15-answer-comparison-table-check.md, "逐行回查的精度").
 * Input: groups.json from docs/reports/assets/2026-11-15-answer-table-check/build_check_groups.py.
 * Writes no rows. Writes a JSON array, one item per answer: its rows' verdicts and the call's seconds.
 *
 * usage: npx tsx scripts/experiment-row-check.ts <groups.json> <out.json> [concurrency=4]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { initLogger } from "@/Lib/Logger";
import { chatComplete } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";

const SYSTEM = `You check the tables in an answer that was written from research passages. For each table row, compare every value and every condition in it (study or trial, model or population, subgroup, dose, time point, setting, design, measurement) with the passages the row cites (its [ctx-…] tags) and those papers' abstracts. A cell without a tag is checked against the row's other tags.

Verdicts:
- ok: every value and condition is in the cited passages or abstracts, attached to the same thing as in the row. Paraphrase, rounding, unit conversion, a difference the answer computed from cited values, and correct well-known facts (a drug's brand name, a named trial's design) are ok.
- mixed: a value or condition is in the material, but the source attaches it to a different condition, group, arm, time point, population, setting, measurement or study than the row does.
- misread: a value or condition contradicts the source in another way (wrong number, unit, species or design; one measurement named as another).
- unsupported: a value or condition is in none of the cited passages or abstracts.

Reply with JSON only: {"rows":[{"id":"…","verdict":"ok|mixed|misread|unsupported","cell":"the problem cell, empty if ok","source":"the exact words in the passage that show the true value or condition, empty if ok","reason":"one sentence"}]}. Give every row, in order.`;

const groupsSchema = z.array(z.object({ gid: z.string(), rows: z.array(z.string()), user: z.string() }));
const replySchema = z
  .object({
    rows: z.array(
      z
        .object({
          id: z.string(),
          verdict: z.string().optional(),
          cell: z.string().optional(),
          source: z.string().optional(),
          reason: z.string().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

await initLogger({ mode: "cli", level: "error" });
const [groupsPath, outPath, concurrencyArg] = process.argv.slice(2);
if (groupsPath == null || outPath == null) throw new Error("usage: <groups.json> <out.json> [concurrency=4]");
const groups = groupsSchema.parse(JSON.parse(readFileSync(groupsPath, "utf8")));
const judgeEntry = getSettings().llm.judge;
if (judgeEntry == null) throw new Error("no model is assigned to the judge role");
const judge = judgeEntry;

async function check(group: z.infer<typeof groupsSchema>[number]) {
  const startedAt = Date.now();
  const text = await chatComplete(SYSTEM, group.user, judge, AbortSignal.timeout(300_000));
  const seconds = (Date.now() - startedAt) / 1000;
  const reply = replySchema.safeParse(JSON.parse(jsonrepair(text.replace(/^```(?:json)?|```$/gmu, ""))));
  if (!reply.success) return { gid: group.gid, seconds, rows: [], error: reply.error.message, raw: text };
  const byId = new Map(reply.data.rows.map((row) => [row.id, row]));
  return {
    gid: group.gid,
    seconds,
    missing: group.rows.filter((id) => !byId.has(id)),
    rows: group.rows.flatMap((id) => {
      const row = byId.get(id);
      return row == null ? [] : [{ ...row, id }];
    }),
  };
}

const results: unknown[] = [];
let next = 0;
async function worker() {
  while (next < groups.length) {
    const group = groups[next++];
    if (group == null) return;
    const result = await check(group);
    results.push(result);
    console.log(`${group.gid}: ${group.rows.length} rows, ${result.seconds.toFixed(0)} s`);
  }
}
await Promise.all(Array.from({ length: Number(concurrencyArg ?? "4") }, worker));
writeFileSync(outPath, JSON.stringify(results, null, 1));
