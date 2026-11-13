/**
 * src/Services/Discourse/DiscourseRepository.ts — Database access layer for discourse
 * annotations, passage bitmasks, and work statuses.
 */

import { db, sqlite } from "@/DB/Client";
import { works, retrievalViews, paperDiscourseSpans } from "@/DB/Schema";
import { eq, asc } from "drizzle-orm";
import { DISCOURSE_LABELS, labelIdToBadgeGroup, type MacroSection } from "@/Types/Discourse";
import type { WorkerSpanResult } from "./DiscourseWorker";

export interface PassageForDiscourse {
  id: string;
  pageNum: number | null;
  content: string;
  viewType: string;
}

export interface PassageUpdate {
  viewId: string;
  discourseMask: number;
  dominantRole: string | null;
  macroSection: MacroSection;
}

export class DiscourseRepository {
  public static getPendingWorks(limit = 10): string[] {
    const rows = db.select({ id: works.id }).from(works).where(eq(works.discourseStatus, "pending")).limit(limit).all();
    return rows.map((r) => r.id);
  }

  public static markWorkStatus(
    workId: string,
    status: "pending" | "processing" | "ready" | "failed" | "skipped",
  ): void {
    db.update(works).set({ discourseStatus: status }).where(eq(works.id, workId)).run();
  }

  public static resetStaleProcessingJobs(): void {
    sqlite.prepare("UPDATE works SET discourse_status = 'pending' WHERE discourse_status = 'processing'").run();
  }

  public static getPassagesForWork(workId: string): PassageForDiscourse[] {
    return db
      .select({
        id: retrievalViews.id,
        pageNum: retrievalViews.pageNum,
        content: retrievalViews.content,
        viewType: retrievalViews.viewType,
      })
      .from(retrievalViews)
      .where(eq(retrievalViews.workId, workId))
      .orderBy(asc(retrievalViews.pageNum), asc(retrievalViews.id))
      .all();
  }

  public static saveDiscourseAnnotations(
    workId: string,
    spans: WorkerSpanResult[],
    passageUpdates: PassageUpdate[],
  ): void {
    sqlite.transaction(() => {
      // 1. Delete prior spans for idempotency
      db.delete(paperDiscourseSpans).where(eq(paperDiscourseSpans.workId, workId)).run();

      // 2. Batch insert spans (112 items per batch to stay under SQLite variable limits)
      const SPAN_BATCH = 112;
      for (let i = 0; i < spans.length; i += SPAN_BATCH) {
        const batch = spans.slice(i, i + SPAN_BATCH).map((s) => ({
          workId,
          viewId: s.viewId,
          sentenceIdx: s.sentenceIdx,
          quintile: s.quintile,
          labelId: s.labelId,
          confidence: s.confidence,
          charStart: s.charStart,
          charEnd: s.charEnd,
        }));
        db.insert(paperDiscourseSpans).values(batch).run();
      }

      // 3. Update each retrieval view with its bitmask, dominant role, and macro section
      const updateStmt = sqlite.prepare(
        "UPDATE retrieval_views SET discourse_mask = ?, dominant_role = ?, macro_section = ? WHERE id = ?",
      );
      for (const pu of passageUpdates) {
        updateStmt.run(pu.discourseMask, pu.dominantRole, pu.macroSection, pu.viewId);
      }

      // 4. Mark work status as ready
      sqlite.prepare("UPDATE works SET discourse_status = 'ready' WHERE id = ?").run(workId);
    })();
  }

  public static getSpansForView(viewId: string) {
    return db
      .select()
      .from(paperDiscourseSpans)
      .where(eq(paperDiscourseSpans.viewId, viewId))
      .orderBy(asc(paperDiscourseSpans.sentenceIdx))
      .all();
  }

  public static getSpansForViewOrContext(id: string) {
    const rawId = id.startsWith("ctx-") ? id.slice(4) : id;
    const viewRow = sqlite
      .prepare(
        `SELECT id, content FROM retrieval_views WHERE id = ? OR object_id = ? OR id = ? OR object_id = ? LIMIT 1`,
      )
      .get(id, id, rawId, `ctx-${rawId}`) as { id: string; content?: string } | undefined;

    const targetViewId = viewRow?.id ?? id;
    const spans = db
      .select()
      .from(paperDiscourseSpans)
      .where(eq(paperDiscourseSpans.viewId, targetViewId))
      .orderBy(asc(paperDiscourseSpans.sentenceIdx))
      .all();

    // If caller queried via context id, check if context sourceText stripped the contextual prefix
    let prefixOffset = 0;
    if (viewRow?.content) {
      const ctxRow = sqlite.prepare(`SELECT source_text FROM contexts WHERE id = ? LIMIT 1`).get(id) as
        | { source_text: string }
        | undefined;
      if (ctxRow?.source_text) {
        const idx = viewRow.content.indexOf(ctxRow.source_text);
        if (idx > 0) {
          prefixOffset = idx;
        }
      }
    }

    return spans
      .map((s) => {
        const charStart = Math.max(0, s.charStart - prefixOffset);
        const charEnd = Math.max(0, s.charEnd - prefixOffset);
        return {
          sentenceIdx: s.sentenceIdx,
          charStart,
          charEnd,
          labelId: s.labelId,
          label: DISCOURSE_LABELS[s.labelId] ?? "OTHER_META",
          badgeGroup: labelIdToBadgeGroup(s.labelId),
          confidence: s.confidence,
          quintile: s.quintile,
        };
      })
      .filter((s) => s.charEnd > s.charStart);
  }

  public static getGapsForWorks(workIds: string[]): Array<{
    work_id: string;
    view_id: string;
    sentence_idx: number;
    label_id: number;
    confidence: number;
    sentence_text: string;
  }> {
    if (workIds.length === 0) return [];
    // labelId 7 = INTRO_GAP, labelId 4 = DISC_LIMITATION
    return sqlite
      .prepare(
        `SELECT 
          s.work_id,
          s.view_id,
          s.sentence_idx,
          s.label_id,
          s.confidence,
          substr(rv.content, s.char_start + 1, s.char_end - s.char_start) AS sentence_text
        FROM paper_discourse_spans s
        JOIN retrieval_views rv ON rv.id = s.view_id
        WHERE s.work_id IN (${workIds.map(() => "?").join(",")})
          AND s.label_id IN (4, 7)
          AND s.confidence >= 0.70
        ORDER BY s.confidence DESC`,
      )
      .all(...workIds) as Array<{
      work_id: string;
      view_id: string;
      sentence_idx: number;
      label_id: number;
      confidence: number;
      sentence_text: string;
    }>;
  }
}
