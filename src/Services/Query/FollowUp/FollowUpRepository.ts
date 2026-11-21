import { z } from "zod";
import { and, asc, eq, gt, max } from "drizzle-orm";
import { db } from "@/DB/Client";
import { followUps } from "@/DB/Schema";
import { storedPdfUrl } from "@/Lib/Acquisition/StoredPdfUrl";
import { batchGetPaperSummaries } from "@/Services/Library/PaperRepository";
import { sseEvidenceEventSchema } from "@/Types/Query";
import { paperMentionsSchema, type PaperMention } from "@/Types/Library";
import {
  followUpEvidenceSchema,
  followUpStatusSchema,
  type FollowUp,
  type FollowUpEvidence,
  type FollowUpStatus,
} from "@/Types/FollowUp";

/** Turns stored before 2026-10-31 cited only passages, stored without a kind. */
const storedEvidenceSchema = z.array(
  z.union([
    followUpEvidenceSchema,
    sseEvidenceEventSchema.transform((passage) => ({ ...passage, kind: "passage" as const })),
  ]),
);

export type FollowUpRow = Omit<FollowUp, "isRunning">;

function parseRow(row: typeof followUps.$inferSelect): FollowUpRow {
  return {
    ...row,
    evidence: storedEvidenceSchema.parse(JSON.parse(row.evidence)),
    mentions: paperMentionsSchema.parse(JSON.parse(row.mentions)),
    status: followUpStatusSchema.parse(row.status),
  };
}

/** Insert the next turn of a run's thread as running. */
export function insertFollowUp(
  queryId: string,
  question: string,
  quote: string | null,
  mentions: PaperMention[],
): FollowUpRow {
  const id = `fu-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return db.transaction((tx) => {
    const last = tx
      .select({ seq: max(followUps.seq) })
      .from(followUps)
      .where(eq(followUps.queryId, queryId))
      .get();
    const seq = (last?.seq ?? 0) + 1;
    tx.insert(followUps)
      .values({ id, queryId, seq, question, quote, mentions: JSON.stringify(mentions) })
      .run();
    const row = tx.select().from(followUps).where(eq(followUps.id, id)).get();
    if (row == null) throw new Error(`Follow-up ${id} was not stored`);
    return parseRow(row);
  });
}

/**
 * A run's turns. Each passage's paper facts — JCR quartile, stored PDF — are read as they are now, the
 * way a quick search's replay reads them, since the paper's record can change after the turn ran.
 * A database record stays as it was frozen.
 */
export function listFollowUps(queryId: string): FollowUpRow[] {
  const rows = db
    .select()
    .from(followUps)
    .where(eq(followUps.queryId, queryId))
    .orderBy(asc(followUps.seq))
    .all()
    .map(parseRow);
  const paperIds = rows.flatMap((row) =>
    row.evidence.flatMap((item) => (item.kind === "passage" && item.paperId != null ? [item.paperId] : [])),
  );
  const papers = batchGetPaperSummaries([...new Set(paperIds)]);
  return rows.map((row) => ({
    ...row,
    evidence: row.evidence.map((item) => {
      const paper = item.kind === "passage" && item.paperId != null ? papers.get(item.paperId) : undefined;
      if (item.kind !== "passage" || paper == null) return item;
      return { ...item, docQuartile: paper.quartile, pdfUrl: storedPdfUrl(paper.paperId, paper.hasLocalPdf) };
    }),
  }));
}

export function getFollowUp(id: string): FollowUpRow | null {
  const row = db.select().from(followUps).where(eq(followUps.id, id)).get();
  return row == null ? null : parseRow(row);
}

/** Drop the turns after `seq` (0: every turn): they were asked on an answer that is being regenerated. */
export function deleteFollowUpsAfter(queryId: string, seq: number): void {
  db.delete(followUps)
    .where(and(eq(followUps.queryId, queryId), gt(followUps.seq, seq)))
    .run();
}

/** Clear a turn's answer and evidence and mark it running, to answer the same question again. */
export function restartFollowUp(id: string): void {
  db.update(followUps)
    .set({ status: "running", answer: "", evidence: "[]", error: null })
    .where(eq(followUps.id, id))
    .run();
}

/** Record how a turn ended: its answer and cited evidence, or why it stopped. */
export function finishFollowUp(
  id: string,
  outcome: {
    status: Exclude<FollowUpStatus, "running">;
    answer?: string;
    evidence?: FollowUpEvidence[];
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
