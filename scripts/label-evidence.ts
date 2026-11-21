/**
 * Hand-label extracted text chunks as evidence / not evidence / partly evidence: the gold set for the
 * evidence classifier (docs/research/2026-11-10-evidence-classifier-research.md).
 *
 * The first run freezes a stratified sample in ${DATA_DIR}/labels/evidence-<batch>.json; later runs
 * resume it. Labels are appended to evidence-<batch>.labels.jsonl as they are made, and the last
 * line for a chunk wins. Partial labels carry the character ranges of the chunk body that are not evidence.
 *
 * Usage: npx tsx scripts/label-evidence.ts [--batch gold-1] [--port 5190]
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DATA_DIR, sqlite } from "@/DB/Client";
import { isSubstantiveTextBody } from "@/Lib/Evidence/ChunkFilter";

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const batch = argValue("--batch") ?? "gold-1";
const port = Number(argValue("--port") ?? "5190");
const labelsDir = join(DATA_DIR, "labels");
const manifestPath = join(labelsDir, `evidence-${batch}.json`);
const labelsPath = join(labelsDir, `evidence-${batch}.labels.jsonl`);

/** Where non-evidence concentrates (11-10 spot check), plus what today's filter drops, to measure its false drops. */
const STRATA = [
  { name: "pdf_first_page", size: 160 },
  { name: "pdf_last_chunks", size: 100 },
  { name: "pdf_body", size: 220 },
  { name: "html", size: 180 },
  { name: "filtered_out", size: 120 },
] as const;
type Stratum = (typeof STRATA)[number]["name"];
const PER_WORK_CAP = 2;
/** Filtered chunks shorter than this are headings and fragments; their drop costs nothing. */
const FILTERED_MIN_CHARS = 60;
const SEED = 20261110;

const itemSchema = z.object({
  id: z.string(),
  workId: z.string(),
  stratum: z.enum(STRATA.map((s) => s.name) as [Stratum, ...Stratum[]]),
  title: z.string().nullable(),
  journal: z.string().nullable(),
  publisher: z.string().nullable(),
  source: z.string(),
  sourcePage: z.number().nullable(),
  chunkIndex: z.number().nullable(),
  lastChunkIndex: z.number(),
  section: z.string().nullable(),
  body: z.string(),
  prev: z.string().nullable(),
  next: z.string().nullable(),
});
type Item = z.infer<typeof itemSchema>;
const manifestSchema = z.object({ batch: z.string(), createdAt: z.string(), seed: z.number(), items: z.array(itemSchema) });

const spanSchema = z.tuple([z.number().int().nonnegative(), z.number().int().positive()]);
const labelRequestSchema = z.object({
  id: z.string(),
  label: z.enum(["evidence", "not_evidence", "partial", "skip"]),
  spans: z.array(spanSchema),
});
const labelRecordSchema = labelRequestSchema.extend({ at: z.string() });
type LabelRecord = z.infer<typeof labelRecordSchema>;

const rowSchema = z.object({
  id: z.string(),
  workId: z.string(),
  chunkIndex: z.number().nullable(),
  sourcePage: z.number().nullable(),
  section: z.string().nullable(),
  body: z.string().nullable(),
  title: z.string().nullable(),
  journal: z.string().nullable(),
  publisher: z.string().nullable(),
  source: z.string(),
  hasView: z.number(),
});
type Row = z.infer<typeof rowSchema>;

function rng(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function stratumOf(row: Row & { body: string }, lastIndex: number): Stratum | null {
  const eligible =
    row.hasView === 1 &&
    isSubstantiveTextBody(row.body, row.title, {
      fulltextSource: row.source,
      sourcePage: row.sourcePage,
      chunkIndex: row.chunkIndex,
      lastChunkIndex: lastIndex,
      section: row.section,
    });
  if (!eligible) return row.body.trim().length >= FILTERED_MIN_CHARS ? "filtered_out" : null;
  if (row.source === "html_api") return "html";
  if (row.sourcePage === 1) return "pdf_first_page";
  if (row.chunkIndex != null && row.chunkIndex >= lastIndex - 4) return "pdf_last_chunks";
  return "pdf_body";
}

function buildManifest(): z.infer<typeof manifestSchema> {
  const rows = z.array(rowSchema).parse(
    sqlite
      .prepare(
        `SELECT e.id, e.work_id AS workId, e.page_num AS chunkIndex, e.source_page AS sourcePage, e.caption AS section,
           CASE WHEN json_valid(e.raw_payload) THEN json_extract(e.raw_payload, '$.content') END AS body,
           w.title, w.journal, w.publisher, w.fulltext_source AS source,
           EXISTS (SELECT 1 FROM retrieval_views rv WHERE rv.object_id = e.id) AS hasView
         FROM evidence_objects e JOIN works w ON w.id = e.work_id
         WHERE e.object_type = 'text' AND w.fulltext_source IN ('pdf_ocr', 'html_api')`,
      )
      .all(),
  );
  const lastIndex = new Map(
    z
      .array(z.object({ workId: z.string(), last: z.number() }))
      .parse(
        sqlite.prepare(`SELECT work_id AS workId, max(page_num) AS last FROM evidence_objects GROUP BY work_id`).all(),
      )
      .map((r) => [r.workId, r.last]),
  );
  const pools = new Map<Stratum, Array<Row & { body: string }>>();
  for (const row of rows) {
    if (row.body == null) continue;
    const withBody = { ...row, body: row.body };
    const stratum = stratumOf(withBody, lastIndex.get(row.workId) ?? 0);
    if (stratum == null) continue;
    const pool = pools.get(stratum) ?? [];
    pool.push(withBody);
    pools.set(stratum, pool);
  }

  const random = rng(SEED);
  const neighbour = sqlite.prepare(
    `SELECT CASE WHEN json_valid(raw_payload) THEN json_extract(raw_payload, '$.content') END AS body
     FROM evidence_objects WHERE work_id = ? AND page_num = ?`,
  );
  const neighbourBody = (workId: string, index: number | null): string | null => {
    if (index == null) return null;
    const hit = z.object({ body: z.string().nullable() }).optional().parse(neighbour.get(workId, index));
    return hit?.body ?? null;
  };
  const picked: Item[] = [];
  for (const { name, size } of STRATA) {
    const perWork = new Map<string, number>();
    let taken = 0;
    for (const row of shuffle(pools.get(name) ?? [], random)) {
      if (taken >= size) break;
      const count = perWork.get(row.workId) ?? 0;
      if (count >= PER_WORK_CAP) continue;
      perWork.set(row.workId, count + 1);
      taken++;
      const last = lastIndex.get(row.workId) ?? 0;
      picked.push({
        id: row.id,
        workId: row.workId,
        stratum: name,
        title: row.title,
        journal: row.journal,
        publisher: row.publisher,
        source: row.source,
        sourcePage: row.sourcePage,
        chunkIndex: row.chunkIndex,
        lastChunkIndex: last,
        section: row.section,
        body: row.body,
        prev: neighbourBody(row.workId, row.chunkIndex == null ? null : row.chunkIndex - 1),
        next: neighbourBody(row.workId, row.chunkIndex == null ? null : row.chunkIndex + 1),
      });
    }
    console.log(`${name}: ${taken} of ${pools.get(name)?.length ?? 0}`);
  }
  // Labelling order is mixed so that a stratum's share is not visible while labelling.
  return manifestSchema.parse({ batch, createdAt: new Date().toISOString(), seed: SEED, items: shuffle(picked, random) });
}

function loadManifest(): z.infer<typeof manifestSchema> {
  if (existsSync(manifestPath)) return manifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
  mkdirSync(labelsDir, { recursive: true });
  const manifest = buildManifest();
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
  console.log(`froze ${manifest.items.length} chunks in ${manifestPath}`);
  return manifest;
}

function loadLabels(): Record<string, LabelRecord> {
  const labels: Record<string, LabelRecord> = {};
  if (!existsSync(labelsPath)) return labels;
  for (const line of readFileSync(labelsPath, "utf8").split("\n")) {
    if (line.trim().length === 0) continue;
    const record = labelRecordSchema.parse(JSON.parse(line));
    labels[record.id] = record;
  }
  return labels;
}

/** Partial labels need non-overlapping ranges inside the body; the other labels carry none. */
function validateSpans(request: z.infer<typeof labelRequestSchema>, item: Item): string | null {
  if (request.label !== "partial") return request.spans.length === 0 ? null : "only partial labels carry spans";
  if (request.spans.length === 0) return "a partial label needs at least one span";
  const sorted = [...request.spans].sort((a, b) => a[0] - b[0]);
  let end = 0;
  for (const [start, stop] of sorted) {
    if (stop <= start || stop > item.body.length || start < end) return `bad span [${start}, ${stop}]`;
    end = stop;
  }
  return null;
}

const manifest = loadManifest();
const itemsById = new Map(manifest.items.map((item) => [item.id, item]));
const labels = loadLabels();
const page = readFileSync(join(import.meta.dirname, "label-evidence.html"), "utf8");

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { "content-type": `${type}; charset=utf-8` });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8");
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === "GET" && req.url === "/") return send(res, 200, "text/html", page);
  if (req.method === "GET" && req.url === "/api/state")
    return send(res, 200, "application/json", JSON.stringify({ batch, items: manifest.items, labels }));
  if (req.method === "POST" && req.url === "/api/label") {
    const parsed = labelRequestSchema.safeParse(JSON.parse(await readBody(req)));
    if (!parsed.success) return send(res, 400, "text/plain", parsed.error.message);
    const item = itemsById.get(parsed.data.id);
    if (item == null) return send(res, 400, "text/plain", `unknown chunk ${parsed.data.id}`);
    const problem = validateSpans(parsed.data, item);
    if (problem != null) return send(res, 400, "text/plain", problem);
    const record = labelRecordSchema.parse({ ...parsed.data, at: new Date().toISOString() });
    appendFileSync(labelsPath, `${JSON.stringify(record)}\n`);
    labels[record.id] = record;
    return send(res, 200, "application/json", JSON.stringify({ ok: true }));
  }
  send(res, 404, "text/plain", "not found");
}

createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    send(res, 500, "text/plain", error instanceof Error ? error.message : String(error));
  });
}).listen(port, "127.0.0.1", () => {
  console.log(`labelling ${manifest.items.length} chunks (${Object.keys(labels).length} done) at http://127.0.0.1:${port}`);
  console.log(`labels → ${labelsPath}`);
});
