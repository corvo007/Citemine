import "./fixtures/es-snapshot-guard";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { candidateEvidenceSchema } from "../src/Types/Query";
import { filterEvidenceCandidates } from "../src/Services/Query/EvidenceQuality";

const root = "../es-experiment/quality-round";
const source = root + "/dev-body-first/ablations.json";
const output = root + "/dev-body-first-filter-final";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const sourceText = readFileSync(source, "utf8");
const input = z
  .object({
    metadata: z.object({}).passthrough(),
    queries: z.array(
      z
        .object({
          query: z.object({ id: z.string() }).passthrough(),
          rankings: z.record(z.string(), z.array(candidateEvidenceSchema)),
        })
        .passthrough(),
    ),
  })
  .parse(JSON.parse(sourceText));
if (input.queries.length !== 26) throw new Error("Expected a complete 26-query dev capture");
const queries = input.queries.map((query) => {
  const scored = query.rankings["rerank-all"];
  if (!scored || scored.some((c) => c.rerankScore == null)) throw new Error("Missing saved body scores");
  const filtered = filterEvidenceCandidates(scored);
  const original = new Map(scored.map((c) => [c.viewId, JSON.stringify(c)]));
  for (const c of filtered)
    if (original.get(c.viewId) !== JSON.stringify(c)) throw new Error("Filter modified scored candidate");
  return { ...query, rankings: { "saved-body-rerank": scored, "body-first-final-filter": filtered } };
});
const filterSourceHashes = Object.fromEntries(
  ["src/Lib/ChunkFilter.ts", "src/Services/Query/EvidenceQuality.ts"].map((path) => [
    path,
    hash(readFileSync(path, "utf8")),
  ]),
);
mkdirSync(output, { recursive: true });
writeFileSync(
  output + "/ablations.json",
  JSON.stringify(
    {
      metadata: {
        ...input.metadata,
        filterReuse: {
          sourceFile: source,
          sourceHash: hash(sourceText),
          filterSourceHashes,
          operation:
            "Filter-only reuse of saved body-scored candidates; no rescoring, score migration, or input-policy change",
        },
      },
      queries,
    },
    null,
    2,
  ) + "\n",
  { flag: "wx", mode: 0o600 },
);
console.log(
  JSON.stringify({
    queryCount: queries.length,
    output,
    records: queries.map((q) => ({
      queryId: q.query.id,
      before: q.rankings["saved-body-rerank"].length,
      after: q.rankings["body-first-final-filter"].length,
    })),
  }),
);
