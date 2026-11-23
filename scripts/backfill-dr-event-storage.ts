/**
 * One-time move of stored DR runs to the deduplicated event storage (dev entry point;
 * docs/plans/2026-11-23-dr-event-storage-dedup.md §4.5). Per run, in one transaction:
 *
 * - evidence that section events, the latest checkpoint and the report's facts carry goes to
 *   dr_run_evidence, in seq order (latest write wins), without rawRecord; a facts passage only
 *   becomes a `paper_passage` row where the run kept no full chunk for it;
 * - section events keep evidenceIds, facts keep evidenceChunkIds;
 * - todo events keep the plan's items, or the one item a check or skip changed;
 * - the latest checkpoint moves to dr_checkpoints (a writing one names its registry by id), the
 *   rest are deleted.
 *
 * Usage:
 *   npx tsx scripts/backfill-dr-event-storage.ts [--dry-run] [--verify]
 *
 * Set CITEMINE_DATA_DIR when running outside the checkout that owns the data. Back up first
 * (`VACUUM INTO`); afterwards run VACUUM and `PRAGMA wal_checkpoint(TRUNCATE)` to give the space back.
 * --dry-run counts what each run would change without storing it. --verify compares, per run, the
 * replay of every facts event and the resume registry with what the old rows held.
 */

import { z } from "zod";
import { sqlite } from "@/DB/Client";
import { initLogger } from "@/Lib/Logger";
import { withoutRawRecord } from "@/Lib/Report/DomainReference";
import {
  drPaperEvidenceSchema,
  drStoredEvidenceSchema,
  drEvidencePassageSchema,
  type DrStoredEvidence,
} from "@/Types/DeepResearch";
import { drCheckpointSchema, storedDrCheckpointSchema } from "@/Types/DrCheckpoints";
import { retrieveResultSchema } from "@/Types/Library";
import { todoItemSchema } from "@/Services/Query/DeepResearch/TodoState";

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const verify = argv.includes("--verify");

await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "warn" });

interface EventRow {
  id: number;
  seq: number;
  eventType: string;
  data: string;
  createdAt: string | null;
}

const objectSchema = z.record(z.string(), z.unknown());
const sectionSchema = z.object({ evidence: z.array(z.unknown()) }).passthrough();
const factsSchema = z.object({ evidenceChunks: z.array(drEvidencePassageSchema) }).passthrough();
const todoSchema = z
  .object({
    agentId: z.string(),
    action: z.enum(["plan", "check", "skip"]),
    itemId: z.string().optional(),
    snapshot: z.array(todoItemSchema),
  })
  .passthrough();

/**
 * A section event's evidence item as the run's store keeps it (rows written before 11-01 can still
 * carry rawRecord), or null for an item older than today's schema: no current code can restore one
 * (FDA labels before `applicant`, chunks before `chunkIndex`), and the cited records stay in the
 * report's references. Such items are counted, not stored.
 */
function storedItem(value: unknown): DrStoredEvidence | null {
  const parsed = drStoredEvidenceSchema.safeParse(value);
  if (!parsed.success) return null;
  return parsed.data.kind === "paper_passage" ? parsed.data : withoutRawRecord(parsed.data);
}

/** A stored reference without `snapshot.rawRecord`, whatever else its shape. */
function withoutReferenceRawRecord(reference: unknown): unknown {
  const parsed = objectSchema.safeParse(reference);
  if (!parsed.success) return reference;
  const snapshot = objectSchema.safeParse(parsed.data["snapshot"]);
  if (!snapshot.success || !("rawRecord" in snapshot.data)) return reference;
  const { rawRecord: _rawRecord, ...rest } = snapshot.data;
  return { ...parsed.data, snapshot: rest };
}

/** A section event's evidence item's id, whether or not the item still parses. */
const itemIdSchema = z.object({ canonicalId: z.string() }).passthrough();

const runs = sqlite
  .prepare(
    `SELECT DISTINCT query_id AS id FROM dr_events
     WHERE event_type IN ('dr_checkpoint', 'dr_writing_section', 'dr_writing_facts', 'dr_todo_update')
     ORDER BY query_id`,
  )
  .all() as Array<{ id: string }>;
const readRun = sqlite.prepare(
  `SELECT id, seq, event_type AS eventType, data, created_at AS createdAt FROM dr_events
   WHERE query_id = ? AND event_type IN ('dr_checkpoint', 'dr_writing_section', 'dr_writing_facts', 'dr_todo_update')
   ORDER BY seq`,
);
const upsertEvidence = sqlite.prepare(
  `INSERT INTO dr_run_evidence (query_id, canonical_id, kind, data) VALUES (?, ?, ?, ?)
   ON CONFLICT (query_id, canonical_id) DO UPDATE SET kind = excluded.kind, data = excluded.data`,
);
const insertEvidenceIfAbsent = sqlite.prepare(
  `INSERT INTO dr_run_evidence (query_id, canonical_id, kind, data) VALUES (?, ?, ?, ?)
   ON CONFLICT (query_id, canonical_id) DO NOTHING`,
);
const updateEvent = sqlite.prepare(`UPDATE dr_events SET data = ? WHERE id = ?`);
const deleteEvent = sqlite.prepare(`DELETE FROM dr_events WHERE id = ?`);
const upsertCheckpoint = sqlite.prepare(
  `INSERT INTO dr_checkpoints (query_id, stage, updated_at, data) VALUES (?, ?, ?, ?)
   ON CONFLICT (query_id) DO UPDATE SET stage = excluded.stage, updated_at = excluded.updated_at, data = excluded.data`,
);

const totals = {
  runs: 0,
  evidence: 0,
  passages: 0,
  sections: 0,
  facts: 0,
  todos: 0,
  checkpoints: 0,
  checkpointsDropped: 0,
  outdated: 0,
};

const migrateRun = (queryId: string): void => {
  const rows = readRun.all(queryId) as EventRow[];
  const checkpoints = rows.filter((row) => row.eventType === "dr_checkpoint");
  const latestCheckpoint = checkpoints.at(-1);

  // ── Evidence, in seq order: section events, then the latest checkpoint where it falls ──
  const store = (item: DrStoredEvidence): void => {
    if (!dryRun) upsertEvidence.run(queryId, item.canonicalId, item.kind, JSON.stringify(item));
    totals.evidence++;
  };
  for (const row of rows) {
    if (row.eventType === "dr_writing_section") {
      const parsed = sectionSchema.safeParse(JSON.parse(row.data));
      if (!parsed.success) continue;
      for (const value of parsed.data.evidence) {
        const item = storedItem(value);
        if (item != null) store(item);
        else totals.outdated++;
      }
    } else if (row === latestCheckpoint) {
      const checkpoint = drCheckpointSchema.parse(JSON.parse(row.data));
      if (checkpoint.stage === "writing") {
        for (const result of checkpoint.paperEvidence) {
          store(drPaperEvidenceSchema.parse({ kind: "paper_chunk", canonicalId: result.objectId, result }));
        }
      }
    }
  }
  // Facts passages only where the run kept no full item: they carry no more than the facts' fields.
  for (const row of rows) {
    if (row.eventType !== "dr_writing_facts") continue;
    const facts = factsSchema.safeParse(JSON.parse(row.data));
    if (!facts.success) continue;
    for (const passage of facts.data.evidenceChunks) {
      const item: DrStoredEvidence = { kind: "paper_passage", canonicalId: passage.objectId, passage };
      if (!dryRun) insertEvidenceIfAbsent.run(queryId, item.canonicalId, item.kind, JSON.stringify(item));
      totals.passages++;
    }
  }

  // ── Events keep ids ──
  for (const row of rows) {
    if (row.eventType === "dr_writing_section") {
      const parsed = sectionSchema.safeParse(JSON.parse(row.data));
      if (!parsed.success) continue;
      const { evidence, ...rest } = parsed.data;
      const evidenceIds = evidence.map((value) => itemIdSchema.parse(value).canonicalId);
      if (!dryRun) updateEvent.run(JSON.stringify({ ...rest, evidenceIds }), row.id);
      totals.sections++;
    } else if (row.eventType === "dr_writing_facts") {
      const parsed = factsSchema.safeParse(JSON.parse(row.data));
      if (!parsed.success) continue;
      const { evidenceChunks, references, ...rest } = parsed.data;
      const evidenceChunkIds = evidenceChunks.map((chunk) => chunk.objectId);
      // Runs before 11-01 stored the references with the provider's raw payload; the Writer no longer does.
      const pageReferences = Array.isArray(references) ? references.map(withoutReferenceRawRecord) : references;
      if (!dryRun) updateEvent.run(JSON.stringify({ ...rest, references: pageReferences, evidenceChunkIds }), row.id);
      totals.facts++;
    }
  }

  // ── Todo events: plan → items, check/skip → the item it changed ──
  // Fixed plans of stored runs emitted no plan event and get none here: the page's plan view reads
  // plan events only, and the list rebuild that needs whole lists reads event files, not these rows.
  for (const row of rows) {
    if (row.eventType !== "dr_todo_update") continue;
    const parsed = todoSchema.safeParse(JSON.parse(row.data));
    if (!parsed.success) continue;
    const { snapshot, itemId, ...rest } = parsed.data;
    if (rest.action === "plan") {
      if (!dryRun) updateEvent.run(JSON.stringify({ ...rest, items: snapshot }), row.id);
    } else {
      const item = snapshot.find((candidate) => candidate.id === itemId);
      if (item == null) throw new Error(`Run ${queryId} seq ${row.seq}: todo update names no item of its list`);
      if (!dryRun) updateEvent.run(JSON.stringify({ ...rest, item }), row.id);
    }
    totals.todos++;
  }

  // ── Checkpoints: the latest moves to its table, the rest go ──
  if (latestCheckpoint != null) {
    const checkpoint = drCheckpointSchema.parse(JSON.parse(latestCheckpoint.data));
    const stored =
      checkpoint.stage === "writing"
        ? (({ paperEvidence, ...rest }) => ({ ...rest, paperEvidenceIds: paperEvidence.map((r) => r.objectId) }))(
            checkpoint,
          )
        : checkpoint;
    if (!dryRun) {
      upsertCheckpoint.run(
        queryId,
        checkpoint.stage,
        latestCheckpoint.createdAt ?? new Date().toISOString(),
        JSON.stringify(storedDrCheckpointSchema.parse(stored)),
      );
    }
    totals.checkpoints++;
  }
  for (const row of checkpoints) {
    if (!dryRun) deleteEvent.run(row.id);
    totals.checkpointsDropped++;
  }
  totals.runs++;
};

// ── Verification snapshot of the old rows (taken before migrating each run) ──

interface RunExpectation {
  facts: Array<{ seq: number; passages: string }>;
  registry: string | null;
  sections: Array<{ seq: number; ids: string }>;
}

function expectation(queryId: string): RunExpectation {
  const rows = readRun.all(queryId) as EventRow[];
  const facts = rows.flatMap((row) => {
    if (row.eventType !== "dr_writing_facts") return [];
    const parsed = factsSchema.safeParse(JSON.parse(row.data));
    return parsed.success ? [{ seq: row.seq, passages: JSON.stringify(parsed.data.evidenceChunks) }] : [];
  });
  const latest = rows.filter((row) => row.eventType === "dr_checkpoint").at(-1);
  const checkpoint = latest != null ? drCheckpointSchema.parse(JSON.parse(latest.data)) : null;
  const sections = rows.flatMap((row) => {
    if (row.eventType !== "dr_writing_section") return [];
    const parsed = sectionSchema.safeParse(JSON.parse(row.data));
    return parsed.success
      ? [{ seq: row.seq, ids: parsed.data.evidence.map((v) => itemIdSchema.parse(v).canonicalId).join(",") }]
      : [];
  });
  return {
    facts,
    registry: checkpoint?.stage === "writing" ? JSON.stringify(checkpoint.paperEvidence.map((r) => r.objectId)) : null,
    sections,
  };
}

const { readEvidencePassages, loadDrCheckpoint } = await import("@/Services/Query/DeepResearch/RunEvidenceRepository");
const { getDrEvents } = await import("@/Services/Query/DeepResearch/DrEventRepository");

/** After the move: replayed facts equal the old passages, the resume registry the old one, sections the old ids. */
function verifyRun(queryId: string, expected: RunExpectation): string[] {
  const problems: string[] = [];
  const events = getDrEvents(queryId);
  for (const fact of expected.facts) {
    const row = events.find((event) => event.seq === fact.seq);
    const ids = z
      .object({ evidenceChunkIds: z.array(z.string()) })
      .parse(JSON.parse(row?.data ?? "{}")).evidenceChunkIds;
    // A passage the run also kept as a full chunk is rebuilt from it: the facts' fields came from that chunk.
    const replayed = JSON.stringify(readEvidencePassages(queryId, ids));
    if (replayed !== fact.passages) problems.push(`facts seq ${fact.seq} replays differently`);
  }
  if (expected.registry != null) {
    const checkpoint = loadDrCheckpoint(queryId);
    const registry =
      checkpoint?.stage === "writing" ? JSON.stringify(checkpoint.paperEvidence.map((r) => r.objectId)) : null;
    if (registry !== expected.registry) problems.push("resume registry differs");
    if (checkpoint?.stage === "writing") {
      for (const result of checkpoint.paperEvidence) retrieveResultSchema.parse(result);
    }
  }
  for (const section of expected.sections) {
    const row = events.find((event) => event.seq === section.seq);
    const ids = z
      .object({ evidenceIds: z.array(z.string()) })
      .parse(JSON.parse(row?.data ?? "{}"))
      .evidenceIds.join(",");
    if (ids !== section.ids) problems.push(`section seq ${section.seq} ids differ`);
  }
  if (events.some((event) => event.eventType === "dr_checkpoint")) problems.push("checkpoint events remain");
  return problems;
}

const started = Date.now();
let mismatched = 0;
let passageMismatches = 0;
for (const run of runs) {
  const expected = verify ? expectation(run.id) : null;
  sqlite.transaction(() => migrateRun(run.id))();
  if (expected != null && !dryRun) {
    const problems = verifyRun(run.id, expected);
    // The facts passages of a run that also kept the full chunk may legitimately differ where the
    // ledger refreshed the chunk after the facts were written; report them apart from real mismatches.
    const real = problems.filter((problem) => !problem.startsWith("facts"));
    passageMismatches += problems.length - real.length;
    if (problems.length > 0) console.log(`${run.id}: ${problems.join("; ")}`);
    if (real.length > 0) mismatched++;
  }
}
console.log(
  `${dryRun ? "Would move" : "Moved"} ${totals.runs} runs in ${((Date.now() - started) / 1000).toFixed(1)} s: ` +
    `${totals.evidence} evidence writes, ${totals.passages} facts passages, ${totals.sections} section events, ` +
    `${totals.facts} facts events, ${totals.todos} todo events, ` +
    `${totals.checkpoints} checkpoints kept, ${totals.checkpointsDropped} checkpoint events removed, ` +
    `${totals.outdated} section evidence items older than the current schema left out`,
);
if (verify && !dryRun) {
  console.log(
    `Verify: ${mismatched} runs with registry/section/checkpoint mismatches, ${passageMismatches} facts events replaying differently`,
  );
}
