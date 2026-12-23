/**
 * Storage of sentence labels: which works still need labelling (works.discourse_status is the queue), the
 * passages a work is labelled from, and the labels themselves.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/DB/Client";
import { evidenceObjects, paperDiscourseSpans, retrievalViews, works } from "@/DB/Schema";
import type { PassageText } from "@/Lib/Discourse/ModelInput";
import { ctxId } from "@/Lib/Evidence/ContextIds";
import { DISCOURSE_FUNCTIONS, type DiscourseManifest } from "@/Types/Discourse";

export type DiscourseStatus = "pending" | "processing" | "ready" | "failed" | "skipped";

/** Rows per INSERT: seven columns each, under SQLite's 999-parameter limit. */
const SPAN_BATCH = Math.floor(900 / 7);
const ID_BATCH = 900;

const payloadSchema = z.looseObject({ content: z.string() });

/** The work to label next: the most recently added one that is waiting. */
export function nextPendingWork(): string | null {
  const row = db
    .select({ id: works.id })
    .from(works)
    .where(eq(works.discourseStatus, "pending"))
    .orderBy(desc(works.createdAt), asc(works.id))
    .limit(1)
    .get();
  return row?.id ?? null;
}

export function setDiscourseStatus(workId: string, status: DiscourseStatus): void {
  db.update(works).set({ discourseStatus: status }).where(eq(works.id, workId)).run();
}

/** IDs of works still marked `processing` from an earlier process. */
export function listProcessingWorkIds(): string[] {
  return db
    .select({ id: works.id })
    .from(works)
    .where(eq(works.discourseStatus, "processing"))
    .all()
    .map((row) => row.id);
}

/**
 * Quarantine any works in `poisonIds` as `failed` and return the rest of `processing` works to
 * `pending` so interrupted runs resume without looping on a native-crashing paper.
 */
export function requeueInterruptedWorks(poisonIds?: ReadonlySet<string>): { requeued: number; quarantined: number } {
  return db.transaction((tx) => {
    let quarantined = 0;
    if (poisonIds != null && poisonIds.size > 0) {
      quarantined = tx
        .update(works)
        .set({ discourseStatus: "failed" })
        .where(and(eq(works.discourseStatus, "processing"), inArray(works.id, [...poisonIds])))
        .run().changes;
    }
    const requeued = tx
      .update(works)
      .set({ discourseStatus: "pending" })
      .where(eq(works.discourseStatus, "processing"))
      .run().changes;
    return { requeued, quarantined };
  });
}

export function workForLabelling(workId: string): { title: string; language: string | null } | null {
  const row = db.select({ title: works.title, language: works.language }).from(works).where(eq(works.id, workId)).get();
  return row == null ? null : { title: (row.title ?? "").trim(), language: row.language };
}

/**
 * A work's text passages in reading order: by page, then in the order ingestion wrote them. Tables, captions
 * and keyword views are not sentences of the paper's argument and are left out, as in the training corpus.
 */
export function textPassages(workId: string): PassageText[] {
  const rows = db
    .select({ viewId: retrievalViews.id, content: retrievalViews.content, payload: evidenceObjects.rawPayload })
    .from(retrievalViews)
    .innerJoin(evidenceObjects, eq(evidenceObjects.id, retrievalViews.objectId))
    .where(
      and(
        eq(retrievalViews.workId, workId),
        eq(retrievalViews.objectType, "text"),
        eq(retrievalViews.viewType, "lexical_text"),
      ),
    )
    .orderBy(asc(retrievalViews.pageNum), sql`${retrievalViews}.rowid`)
    .all();
  return rows.flatMap((row): PassageText[] =>
    row.payload == null
      ? []
      : [{ viewId: row.viewId, content: row.content, body: payloadSchema.parse(JSON.parse(row.payload)).content }],
  );
}

export interface SentenceLabel {
  viewId: string;
  sentenceIdx: number;
  labelId: number;
  confidence: number;
  charStart: number;
  charEnd: number;
}

/** Replace a work's labels and passage masks and mark it labelled, in one transaction. */
export function saveLabels(workId: string, labels: SentenceLabel[], maskByView: Map<string, number>): void {
  db.transaction((tx) => {
    tx.delete(paperDiscourseSpans).where(eq(paperDiscourseSpans.workId, workId)).run();
    for (let i = 0; i < labels.length; i += SPAN_BATCH) {
      tx.insert(paperDiscourseSpans)
        .values(labels.slice(i, i + SPAN_BATCH).map((label) => ({ ...label, workId })))
        .run();
    }
    tx.update(retrievalViews).set({ discourseMask: 0 }).where(eq(retrievalViews.workId, workId)).run();
    for (const [viewId, mask] of maskByView) {
      if (mask !== 0) tx.update(retrievalViews).set({ discourseMask: mask }).where(eq(retrievalViews.id, viewId)).run();
    }
    tx.update(works).set({ discourseStatus: "ready" }).where(eq(works.id, workId)).run();
  });
}

/**
 * Recompute every labelled passage's mask from the stored labels and confidences under the given thresholds,
 * for a manifest whose thresholds changed: no sentence is labelled again. Returns how many masks changed.
 */
export function recomputeDiscourseMasks(thresholds: DiscourseManifest["thresholds"]): number {
  const passing = DISCOURSE_FUNCTIONS.flatMap((label, labelId) => {
    const threshold = thresholds[label];
    return threshold == null
      ? []
      : [sql`(${paperDiscourseSpans.labelId} = ${labelId} AND ${paperDiscourseSpans.confidence} >= ${threshold})`];
  });
  const passes = passing.length === 0 ? sql`0` : sql.join(passing, sql` OR `);
  // Each label's bit is distinct, so the sum of the distinct bits is their OR.
  const mask = sql`coalesce((SELECT sum(DISTINCT 1 << ${paperDiscourseSpans.labelId}) FROM ${paperDiscourseSpans}
    WHERE ${paperDiscourseSpans.viewId} = ${retrievalViews.id} AND (${passes})), 0)`;
  return db.transaction((tx) => {
    const labelled = sql`${retrievalViews.id} IN (SELECT ${paperDiscourseSpans.viewId} FROM ${paperDiscourseSpans})`;
    const before = tx
      .select({ id: retrievalViews.id, mask: retrievalViews.discourseMask })
      .from(retrievalViews)
      .where(labelled)
      .all();
    tx.update(retrievalViews).set({ discourseMask: mask }).where(labelled).run();
    const after = new Map(
      tx
        .select({ id: retrievalViews.id, mask: retrievalViews.discourseMask })
        .from(retrievalViews)
        .where(labelled)
        .all()
        .map((row) => [row.id, row.mask]),
    );
    return before.filter((row) => after.get(row.id) !== row.mask).length;
  });
}

/** The labelled sentences of the passage a context id names, and the length of the text their offsets count in. */
export function labelsOfPassage(contextId: string): { textLength: number; labels: SentenceLabel[] } | null {
  const objectIds = [...new Set([contextId, contextId.replace(/^ctx-/u, "")])];
  const view = db
    .select({ viewId: retrievalViews.id, payload: evidenceObjects.rawPayload })
    .from(retrievalViews)
    .innerJoin(evidenceObjects, eq(evidenceObjects.id, retrievalViews.objectId))
    .where(and(inArray(retrievalViews.objectId, objectIds), eq(retrievalViews.viewType, "lexical_text")))
    .limit(1)
    .get();
  if (view?.payload == null) return null;
  const labels = db
    .select({
      viewId: paperDiscourseSpans.viewId,
      sentenceIdx: paperDiscourseSpans.sentenceIdx,
      labelId: paperDiscourseSpans.labelId,
      confidence: paperDiscourseSpans.confidence,
      charStart: paperDiscourseSpans.charStart,
      charEnd: paperDiscourseSpans.charEnd,
    })
    .from(paperDiscourseSpans)
    .where(eq(paperDiscourseSpans.viewId, view.viewId))
    .orderBy(asc(paperDiscourseSpans.sentenceIdx))
    .all();
  return { textLength: payloadSchema.parse(JSON.parse(view.payload)).content.length, labels };
}

/** The current passage mask of each context id; a context whose passage is gone has no entry. */
export function discourseMasksOfContexts(contextIds: string[]): Map<string, number> {
  const objectIds = [...new Set(contextIds.flatMap((id) => [id, id.replace(/^ctx-/u, "")]))];
  const masks = new Map<string, number>();
  for (let i = 0; i < objectIds.length; i += ID_BATCH) {
    const rows = db
      .select({ objectId: retrievalViews.objectId, mask: retrievalViews.discourseMask })
      .from(retrievalViews)
      .where(
        and(
          inArray(retrievalViews.objectId, objectIds.slice(i, i + ID_BATCH)),
          eq(retrievalViews.viewType, "lexical_text"),
        ),
      )
      .all();
    for (const row of rows) masks.set(ctxId(row.objectId), row.mask);
  }
  return masks;
}
