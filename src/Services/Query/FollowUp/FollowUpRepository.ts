import { z } from "zod";
import { asc, eq, max } from "drizzle-orm";
import { db } from "@/DB/Client";
import { followUps } from "@/DB/Schema";
import { sseEvidenceEventSchema, type SseEvidenceEvent } from "@/Types/Query";
import { followUpStatusSchema, type FollowUpStatus } from "@/Types/FollowUp";

const evidenceListSchema = z.array(sseEvidenceEventSchema);

export interface FollowUpRow {
  id: string;
  queryId: string;
  seq: number;
  question: string;
  quote: string | null;
  answer: string;
  evidence: SseEvidenceEvent[];
  status: FollowUpStatus;
  error: string | null;
  createdAt: string | null;
}

function parseRow(row: typeof followUps.$inferSelect): FollowUpRow {
  return {
    ...row,
    evidence: evidenceListSchema.parse(JSON.parse(row.evidence)),
    status: followUpStatusSchema.parse(row.status),
  };
}

/** Insert the next turn of a run's thread as running. */
export function insertFollowUp(queryId: string, question: string, quote: string | null): FollowUpRow {
  const id = `fu-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return db.transaction((tx) => {
    const last = tx
      .select({ seq: max(followUps.seq) })
      .from(followUps)
      .where(eq(followUps.queryId, queryId))
      .get();
    const seq = (last?.seq ?? 0) + 1;
    tx.insert(followUps).values({ id, queryId, seq, question, quote }).run();
    const row = tx.select().from(followUps).where(eq(followUps.id, id)).get();
    if (row == null) throw new Error(`Follow-up ${id} was not stored`);
    return parseRow(row);
  });
}

export function listFollowUps(queryId: string): FollowUpRow[] {
  return db
    .select()
    .from(followUps)
    .where(eq(followUps.queryId, queryId))
    .orderBy(asc(followUps.seq))
    .all()
    .map(parseRow);
}

export function getFollowUp(id: string): FollowUpRow | null {
  const row = db.select().from(followUps).where(eq(followUps.id, id)).get();
  return row == null ? null : parseRow(row);
}

/** Record how a turn ended: its answer and cited evidence, or why it stopped. */
export function finishFollowUp(
  id: string,
  outcome: {
    status: Exclude<FollowUpStatus, "running">;
    answer?: string;
    evidence?: SseEvidenceEvent[];
    error?: string;
  },
): void {
  db.update(followUps)
    .set({
      status: outcome.status,
      ...(outcome.answer != null && { answer: outcome.answer }),
      ...(outcome.evidence != null && { evidence: JSON.stringify(outcome.evidence) }),
      error: outcome.error ?? null,
    })
    .where(eq(followUps.id, id))
    .run();
}

/** A turn still running when the server stopped was interrupted. Called once at startup. */
export function cleanupOrphanFollowUpsOnStartup(): number {
  return db
    .update(followUps)
    .set({ status: "cancelled", error: "Server restarted" })
    .where(eq(followUps.status, "running"))
    .run().changes;
}
