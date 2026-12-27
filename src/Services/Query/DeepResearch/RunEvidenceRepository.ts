import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/DB/Client";
import { drCheckpoints, drRunEvidence, queries } from "@/DB/Schema";
import { withoutRawRecord } from "@/Lib/Report/DomainReference";
import { evidencePassage } from "@/Lib/Report/Assembly";
import {
  drStoredEvidenceSchema,
  type DrEvidenceItem,
  type DrEvidencePassage,
  type DrPaperEvidence,
  type DrStoredEvidence,
} from "@/Types/DeepResearch";
import { storedDrCheckpointSchema, type DrCheckpoint, type StoredDrCheckpoint } from "@/Types/DrCheckpoints";

/** SQLite's 999 bound parameters, four columns a row. */
const INSERT_BATCH = Math.floor(900 / 4);
const READ_BATCH = 900;

/**
 * Store a run's evidence items, each under its canonical id; a later write of an id replaces the
 * earlier one (the run refreshes an item's metadata and trial links as it reads more). The provider's
 * raw payload is not stored: it stays in the checkpoint's domain records and the report's references.
 */
export function storeRunEvidence(queryId: string, items: readonly DrEvidenceItem[]): void {
  if (items.length === 0) return;
  const rows = items.map((item) => {
    const stored: DrStoredEvidence = withoutRawRecord(item);
    return { queryId, canonicalId: item.canonicalId, kind: item.kind, data: JSON.stringify(stored) };
  });
  db.transaction((tx) => {
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      tx.insert(drRunEvidence)
        .values(rows.slice(i, i + INSERT_BATCH))
        .onConflictDoUpdate({
          target: [drRunEvidence.queryId, drRunEvidence.canonicalId],
          set: { kind: sql`excluded.kind`, data: sql`excluded.data` },
        })
        .run();
    }
  });
}

/** The run's stored evidence for these ids, by id; ids the run never stored are absent. */
export function readRunEvidence(queryId: string, ids: readonly string[]): Map<string, DrStoredEvidence> {
  const found = new Map<string, DrStoredEvidence>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += READ_BATCH) {
    const rows = db
      .select({ canonicalId: drRunEvidence.canonicalId, data: drRunEvidence.data })
      .from(drRunEvidence)
      .where(
        and(eq(drRunEvidence.queryId, queryId), inArray(drRunEvidence.canonicalId, unique.slice(i, i + READ_BATCH))),
      )
      .all();
    for (const row of rows) found.set(row.canonicalId, drStoredEvidenceSchema.parse(JSON.parse(row.data)));
  }
  return found;
}

/** The passages a report's facts list, in order, as the page reads them; a missing one is an error. */
export function readEvidencePassages(queryId: string, ids: readonly string[]): DrEvidencePassage[] {
  const stored = readRunEvidence(queryId, ids);
  return ids.map((id) => {
    const item = stored.get(id);
    if (item?.kind === "paper_chunk") return evidencePassage(item.result);
    if (item?.kind === "paper_passage") return item.passage;
    throw new Error(`Run ${queryId} has no stored paper passage ${id}`);
  });
}

/** Full paper chunks by id, as a resume rebuilds its registry from them; a missing one is an error. */
export function readPaperEvidence(queryId: string, ids: readonly string[]): DrPaperEvidence[] {
  const stored = readRunEvidence(queryId, ids);
  return ids.map((id) => {
    const item = stored.get(id);
    if (item?.kind !== "paper_chunk") throw new Error(`Run ${queryId} has no stored paper chunk ${id}`);
    return item;
  });
}

/**
 * Replace the run's stage checkpoint. A writing checkpoint's paper registry goes to the run's evidence
 * store and the checkpoint keeps the ids, in the same transaction.
 */
export function saveDrCheckpoint(queryId: string, checkpoint: DrCheckpoint): void {
  const stored: StoredDrCheckpoint =
    checkpoint.stage === "writing"
      ? (({ paperEvidence, ...rest }) => ({ ...rest, paperEvidenceIds: paperEvidence.map((r) => r.objectId) }))(
          checkpoint,
        )
      : checkpoint;
  const data = JSON.stringify(storedDrCheckpointSchema.parse(stored));
  db.transaction(() => {
    if (checkpoint.stage === "writing") {
      storeRunEvidence(
        queryId,
        checkpoint.paperEvidence.map((result) => ({ kind: "paper_chunk", canonicalId: result.objectId, result })),
      );
    }
    db.insert(drCheckpoints)
      .values({ queryId, stage: checkpoint.stage, data })
      .onConflictDoUpdate({
        target: drCheckpoints.queryId,
        set: { stage: checkpoint.stage, data, updatedAt: sql`(datetime('now'))` },
      })
      .run();
  });
}

/** The run's latest stage checkpoint, with a writing checkpoint's paper registry read back. */
export function loadDrCheckpoint(queryId: string): DrCheckpoint | null {
  const row = db
    .select({ data: drCheckpoints.data })
    .from(drCheckpoints)
    .where(eq(drCheckpoints.queryId, queryId))
    .get();
  if (row == null) return null;
  const stored = storedDrCheckpointSchema.parse(JSON.parse(row.data));
  if (stored.stage !== "writing") return stored;
  const { paperEvidenceIds, ...rest } = stored;
  return { ...rest, paperEvidence: readPaperEvidence(queryId, paperEvidenceIds).map((item) => item.result) };
}

/** Whether the run has saved a stage to resume from, without reading the checkpoint itself. */
export function hasDrCheckpoint(queryId: string): boolean {
  return (
    db.select({ queryId: drCheckpoints.queryId }).from(drCheckpoints).where(eq(drCheckpoints.queryId, queryId)).get() !=
    null
  );
}

/**
 * Drop the checkpoints of finished runs older than `days`: a finished run never resumes, and its
 * checkpoint serves only writing replays of recent runs (11-23, user: keep about a week). Failed and
 * cancelled runs keep theirs to resume from. Returns how many went.
 */
export function pruneFinishedCheckpoints(days: number): number {
  const finished = db.select({ id: queries.id }).from(queries).where(eq(queries.status, "done"));
  return db
    .delete(drCheckpoints)
    .where(
      and(
        inArray(drCheckpoints.queryId, finished),
        lt(drCheckpoints.updatedAt, sql`datetime('now', ${`-${days} days`})`),
      ),
    )
    .run().changes;
}
