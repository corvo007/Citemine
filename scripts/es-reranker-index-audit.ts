import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { getSettings } from "../src/Services/Settings";

const base = "../es-experiment/quality-round";
const input = z
  .object({
    queries: z.array(
      z.object({
        query: z.object({ id: z.string(), text: z.string() }),
        rankings: z.record(z.string(), z.array(z.object({ viewId: z.string(), content: z.string() }))),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(base + "/dev-final/ablations.json", "utf8")));
const query = input.queries.find((q) => q.query.id === "q09");
if (!query) throw new Error("Missing dev q09");
const config = getSettings().reranker;
const documents = query.rankings["baseline"]!.slice(0, 32);
const row = z.object({ index: z.number(), score: z.number() });
const scoreResponse = z.object({ data: z.array(row) });
const rerankResponse = z.object({ results: z.array(z.object({ index: z.number(), relevance_score: z.number() })) });
async function request(offset: number, size: number) {
  const texts = documents.slice(offset, offset + size).map((d) => d.content.slice(0, config.maxInputChars));
  const vllm = config.provider === "vllm";
  const body = vllm
    ? { model: config.model, text_1: query!.query.text, text_2: texts }
    : { model: config.model, query: query!.query.text, documents: texts, top_n: texts.length };
  const response = await fetch(config.baseUrl + (vllm ? "/score" : "/rerank"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if (!response.ok) throw new Error(`Reranker audit HTTP ${response.status}`);
  const raw: unknown = await response.json();
  const rows = vllm
    ? scoreResponse.parse(raw).data
    : rerankResponse.parse(raw).results.map((r) => ({ index: r.index, score: r.relevance_score }));
  const valid =
    rows.length === texts.length &&
    new Set(rows.map((r) => r.index)).size === texts.length &&
    rows.every((r) => Number.isInteger(r.index) && r.index >= 0 && r.index < texts.length && Number.isFinite(r.score));
  const result = { offset, size: texts.length, valid, rows };
  console.log(JSON.stringify(result));
  return result;
}
const large = await request(0, 32);
const small = [];
for (let offset = 0; offset < documents.length; offset += 8) small.push(await request(offset, 8));
const alignedLarge = [...large.rows].sort((a, b) => a.index - b.index).map((r) => r.score);
const alignedSmall = small.flatMap((s) => [...s.rows].sort((a, b) => a.index - b.index).map((r) => r.score));
const report = {
  queryId: "q09",
  provider: config.provider,
  model: config.model,
  viewIds: documents.map((d) => d.viewId),
  large,
  small,
  maxAbsoluteScoreDifference:
    large.valid && small.every((s) => s.valid)
      ? Math.max(...alignedLarge.map((v, i) => Math.abs(v - alignedSmall[i]!)))
      : null,
};
writeFileSync(base + "/dev-reranker-index-audit.json", JSON.stringify(report, null, 2) + "\n");
