import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlite } from "../src/DB/Client";
import { getSettings } from "../src/Services/Settings";
import { getEmbeddingProvider } from "../src/Services/ProviderInstances";
import { http } from "../src/Lib/HttpClient";
import { required } from "./fixtures/es-benchmark-metrics";
const root = "../es-experiment/quality-round";
const ids = z
  .object({ records: z.array(z.object({ viewId: z.string() })) })
  .parse(JSON.parse(readFileSync(root + "/embedding-space-audit.json", "utf8")))
  .records.map((r) => r.viewId);
const texts = ids.map(
  (id) =>
    z.object({ content: z.string() }).parse(sqlite.prepare("SELECT content FROM retrieval_views WHERE id=?").get(id))
      .content,
);
const config = getSettings().embedding;
const responseSchema = z.object({
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number().finite()) })),
  model: z.string().optional(),
});
const cosine = (a: number[], b: number[]) =>
  a.reduce((s, v, i) => s + v * required(b[i]), 0) /
  Math.sqrt(a.reduce((s, v) => s + v * v, 0) * b.reduce((s, v) => s + v * v, 0));
const calls: {
  name: string;
  inputIds: string[];
  indices: number[];
  vectors: number[][];
  milliseconds: number;
  model?: string;
}[] = [];
async function call(name: string, order: number[]): Promise<void> {
  const started = Date.now();
  const response = await http.fetch(config.baseUrl + "/embeddings", {
    method: "POST",
    timeout: 60000,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
    body: JSON.stringify({
      model: config.model,
      input: order.map((i) => required(texts[i])),
      dimensions: config.dimensions,
    }),
  });
  if (!response.ok) throw new Error("Control request failed HTTP " + response.status);
  const parsed = responseSchema.parse(await response.json());
  calls.push({
    name,
    inputIds: order.map((i) => required(ids[i])),
    indices: parsed.data.map((r) => r.index),
    vectors: parsed.data.map((r) => r.embedding),
    milliseconds: Date.now() - started,
    model: parsed.model,
  });
  console.log(JSON.stringify({ name, indices: parsed.data.map((r) => r.index), milliseconds: Date.now() - started }));
}
await call("batch4-a", [0, 1, 2, 3]);
await call("batch4-b", [0, 1, 2, 3]);
await call("reverse4", [3, 2, 1, 0]);
for (let i = 0; i < 4; i++) await call("single-" + i, [i]);
await call(
  "batch24",
  ids.map((_, i) => i),
);
await call(
  "batch8",
  ids.slice(0, 8).map((_, i) => i),
);
await call(
  "batch16",
  ids.slice(0, 16).map((_, i) => i),
);
const fixed = await getEmbeddingProvider().embedBatch(texts, "document", AbortSignal.timeout(120000));
const fixedRepeat = await getEmbeddingProvider().embedBatch(texts, "document", AbortSignal.timeout(120000));
const singles = calls.filter((c) => c.name.startsWith("single-"));
const oldFresh = z
  .object({ vectors: z.array(z.array(z.number())) })
  .parse(JSON.parse(readFileSync(root + "/fresh-document-vectors.json", "utf8")));
const result = {
  createdAt: new Date().toISOString(),
  model: config.model,
  provider: config.provider,
  texts: ids.map((viewId, i) => ({
    viewId,
    characters: required(texts[i]).length,
    sha256: createHash("sha256").update(required(texts[i])).digest("hex"),
  })),
  calls: calls.map((c) => ({
    ...c,
    vectors: undefined,
    dimensions: c.vectors.map((v) => v.length),
    cosineToSingles: c.vectors.map((v) => singles.map((s) => cosine(v, required(s.vectors[0])))),
    closestCachedVector: c.vectors.map(
      (v) =>
        oldFresh.vectors
          .map((other, index) => ({ index, cosine: cosine(v, other) }))
          .sort((a, b) => b.cosine - a.cosine)[0],
    ),
  })),
  batchRepeatMatrix: required(calls[0]).vectors.map((a) => required(calls[1]).vectors.map((b) => cosine(a, b))),
  fixedToRaw24: fixed.map((v, i) => cosine(v, required(required(calls.find((c) => c.name === "batch24")).vectors[i]))),
  fixedRepeat: fixed.map((v, i) => cosine(v, required(fixedRepeat[i]))),
};
writeFileSync(root + "/embedding-provider-controls-fixed.json", JSON.stringify(result, null, 2) + "\n", {
  mode: 0o600,
});
writeFileSync(root + "/embedding-provider-control-vectors-fixed.json", JSON.stringify({ calls, fixed, fixedRepeat }), {
  mode: 0o600,
});
console.log(JSON.stringify(result, null, 2));
