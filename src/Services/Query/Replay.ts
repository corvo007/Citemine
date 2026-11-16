import { getQueryWithContexts } from "@/Services/Query/QueryRepository";
import type { getQueryStatus } from "@/Services/Query/QueryRepository";
import { getDrEvents } from "@/Services/Query/DeepResearch/DrEventRepository";
import { runningQueryStep } from "@/Services/Query/RunningProgress";
import { sseEventTypeSchema } from "@/Types/Query";
import type { QuerySnapshot } from "@/Types/QueryReplay";
import { sqliteUtcMs } from "@/Lib/SqliteTime";
import { log } from "@/Lib/Logger";

/**
 * Collect synchronously so the caller can enqueue the snapshot and attach live observation without an I/O gap.
 * With `afterSeq`, a DR run's replay holds only what a page that has its events up to that seq lacks.
 */
export function buildQueryReplay(
  queryId: string,
  queryStatus: NonNullable<ReturnType<typeof getQueryStatus>>,
  afterSeq: number,
): QuerySnapshot {
  const events: QuerySnapshot["events"] = [];
  const write = (type: QuerySnapshot["events"][number]["type"], data: unknown) => {
    events.push({ type, data });
  };
  write("status", { step: "reconnected", detail: `Rejoined: ${queryStatus.status}`, queryId });
  // Where a running search is now, as the stage event that began it said (stage events are not stored).
  const step = runningQueryStep(queryId);
  if (step != null) write("progress", { level: "stage", stage: step, status: "progress", message: "", replay: true });
  const result = getQueryWithContexts(queryId);
  if (result != null) {
    if (result.title != null) write("title", { queryId, title: result.title, replay: true });
    if (result.concepts != null) write("evidence_concepts", { concepts: result.concepts, replay: true });
    if (result.aspects != null) write("evidence_aspects", { aspects: result.aspects, replay: true });
    if (result.rationaleNotice != null) {
      write("evidence_rationale_notice", { ...result.rationaleNotice, replay: true });
    }
    const mentionedPapers = new Set(result.mentions.map((mention) => mention.paperId));
    for (const ctx of result.contexts) {
      write("evidence", {
        contextId: ctx.id,
        rank: ctx.rank,
        paperId: ctx.paperId,
        summary: ctx.summary,
        section: ctx.section ?? null,
        score: ctx.score / 10000,
        rrfScore: ctx.rrfScore ?? null,
        rerankScore: ctx.rerankScore ?? null,
        strategy: ctx.strategy ?? null,
        sourceText: ctx.sourceText,
        objectType: ctx.objectType,
        pageNum: ctx.pageNum ?? null,
        docTitle: ctx.docTitle,
        docAuthors: ctx.docAuthors,
        docYear: ctx.docYear,
        docJournal: ctx.docJournal ?? null,
        docDoi: ctx.docDoi ?? null,
        docQuartile: ctx.docQuartile,
        sourceQuality: ctx.docSourceQuality ?? null,
        citationCount: ctx.docCitationCount ?? null,
        fullTextAvailable: ctx.fullTextAvailable === 1,
        pdfUrl: ctx.pdfUrl,
        fulltextSource: ctx.fulltextSource,
        externalUrl: ctx.externalUrl,
        media: ctx.media,
        extractionIssue: ctx.extractionIssue,
        rationale: ctx.rationale,
        discourseMask: ctx.discourseMask,
        ...(ctx.sectionKind != null ? { sectionKind: ctx.sectionKind } : {}),
        readByAnswer: ctx.readByAnswer,
        ...(ctx.paperId != null && mentionedPapers.has(ctx.paperId) ? { mentioned: true } : {}),
        replay: true,
      });
    }
    if (result.answer != null && result.answer.length > 0) {
      write("answer_delta", { text: result.answer, replay: true });
      if (queryStatus.status === "done") write("answer", { text: result.answer });
    }
  }

  if (queryStatus.searchMode === "deep_research") {
    for (const event of getDrEvents(queryId, afterSeq > 0 ? afterSeq : undefined, { allBuffered: true })) {
      const type = sseEventTypeSchema.safeParse(event.eventType);
      if (!type.success) {
        log.warn(
          { module: "Queries" },
          `Skipping stored DR event with unknown type "${event.eventType}" (seq ${event.seq})`,
        );
        continue;
      }
      const at = event.createdAt != null ? sqliteUtcMs(event.createdAt) : null;
      try {
        write(type.data, {
          ...JSON.parse(event.data),
          seq: event.seq,
          ...(at != null ? { at } : {}),
          replay: true,
        });
      } catch (error) {
        log.warn({ module: "Queries" }, `Skipping malformed DR event seq ${event.seq}: ${String(error)}`);
      }
    }
  }
  return { events };
}
