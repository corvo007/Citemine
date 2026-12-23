import { z } from "zod";
import { runErrorMessage } from "@/Lib/Errors";
import { create } from "zustand";
import { readTitle, type SseEnvelope } from "@/Lib/Sse/Events";
import type { UiMessage } from "@/Lib/I18n/Message";
import { progressDetailMessage, statusDetailMessage } from "@/Lib/Progress";
import { asRecord } from "@/Lib/Records";
import { sseEvidenceEventSchema } from "@/Types/Query";
import {
  evidenceConceptsSchema,
  evidenceRationaleEventSchema,
  evidenceRationaleNoticeSchema,
  questionAspectsSchema,
  type EvidenceRationaleNotice,
} from "@/Types/EvidenceRationale";

const evidenceEventSchema = sseEvidenceEventSchema
  .extend({
    summary: sseEvidenceEventSchema.shape.summary.default(""),
    score: sseEvidenceEventSchema.shape.score.default(0),
    sourceText: sseEvidenceEventSchema.shape.sourceText.default(null),
    docTitle: sseEvidenceEventSchema.shape.docTitle.default(null),
    docAuthors: sseEvidenceEventSchema.shape.docAuthors.default(null),
    docYear: sseEvidenceEventSchema.shape.docYear.default(null),
    docQuartile: sseEvidenceEventSchema.shape.docQuartile.default(null),
    fullTextAvailable: sseEvidenceEventSchema.shape.fullTextAvailable.default(false),
    media: sseEvidenceEventSchema.shape.media.default([]),
    sectionKind: sseEvidenceEventSchema.shape.sectionKind.default(null),
    replay: z.boolean().optional(),
  })
  .passthrough();

export type EvidenceEvent = z.infer<typeof evidenceEventSchema>;

export interface QueryRunState {
  queryId: string | null;
  /** The run's generated name; null until it arrives (or when generating it failed). */
  title: string | null;
  statusStep: string;
  statusDetail: UiMessage;
  evidence: EvidenceEvent[];
  /** List-only: the retrieval concepts marked in each passage. */
  concepts: string[][];
  /** List-only: the question's aspects, which passages' rationales name. */
  aspects: string[];
  /** List-only: why the passages carry no explanation, or not all of them; shown above the evidence. */
  rationaleNotice: EvidenceRationaleNotice | null;
  answer: string;
  done: boolean;
  cancelled: boolean;
  /** The run failed on the backend. */
  error: UiMessage | null;
  /** This page lost the run's stream, or never got it; the run itself may be fine. */
  connectionError: UiMessage | null;
  /** The backend never answered, so following the run can be tried again on its own. */
  connectionRetryable: boolean;
}

export const initialQueryRunState: QueryRunState = {
  queryId: null,
  title: null,
  statusStep: "idle",
  statusDetail: "",
  evidence: [],
  concepts: [],
  aspects: [],
  rationaleNotice: null,
  answer: "",
  done: false,
  cancelled: false,
  error: null,
  connectionError: null,
  connectionRetryable: false,
};

export function reduceQueryEvent(state: QueryRunState, envelope: SseEnvelope): QueryRunState {
  const data = asRecord(envelope.data);
  switch (envelope.type) {
    case "status": {
      const step = typeof data.step === "string" ? data.step : state.statusStep;
      // A cancel that carries a reason is one the backend made (it restarted mid-run), not the user's.
      const interrupted = step === "cancelled" && typeof data.reason === "string" && data.reason.length > 0;
      return {
        ...state,
        queryId: typeof data.queryId === "string" ? data.queryId : state.queryId,
        statusStep: interrupted ? "interrupted" : step,
        statusDetail: statusDetailMessage(data) ?? state.statusDetail,
        done: step === "cancelled" ? true : state.done,
        cancelled: step === "cancelled" ? true : state.cancelled,
      };
    }
    case "progress": {
      // Pipeline stage transitions (planning → retrieval → reranking → evidence → answering)
      // arrive as stage-level progress events. Lower-level (paper/tool/provider) events carry no
      // `stage`, so they refresh the detail line without moving the stepper.
      const level = typeof data.level === "string" ? data.level : "";
      const stage = typeof data.stage === "string" ? data.stage : "";
      const detail = progressDetailMessage(data);
      // The reranked set follows the "evidence" stage; anything still marked as a retrieval preview
      // was not selected and goes away.
      const evidence =
        level === "stage" && stage === "evidence"
          ? state.evidence.filter((item) => item.preliminary !== true)
          : state.evidence;
      return {
        ...state,
        evidence,
        statusStep: level === "stage" && stage.length > 0 ? stage : state.statusStep,
        statusDetail: typeof detail !== "string" || detail.length > 0 ? detail : state.statusDetail,
      };
    }
    case "title":
      return { ...state, title: readTitle(data) ?? state.title };
    case "evidence": {
      const parsed = evidenceEventSchema.safeParse(data);
      return parsed.success ? { ...state, evidence: upsertEvidence(state.evidence, parsed.data) } : state;
    }
    case "evidence_concepts": {
      const concepts = evidenceConceptsSchema.safeParse(data.concepts);
      return { ...state, concepts: concepts.success ? concepts.data : state.concepts };
    }
    case "evidence_aspects": {
      const aspects = questionAspectsSchema.safeParse(data.aspects);
      return { ...state, aspects: aspects.success ? aspects.data : state.aspects };
    }
    case "evidence_rationale_notice": {
      const notice = evidenceRationaleNoticeSchema.safeParse(data);
      return { ...state, rationaleNotice: notice.success ? notice.data : state.rationaleNotice };
    }
    case "evidence_rationale": {
      const batch = evidenceRationaleEventSchema.safeParse(data);
      const byContext = new Map(
        batch.success ? batch.data.items.map((entry) => [entry.contextId, entry.rationale]) : [],
      );
      return {
        ...state,
        evidence: state.evidence.map((item) => {
          const rationale = byContext.get(item.contextId);
          return rationale != null ? { ...item, rationale } : item;
        }),
      };
    }
    case "answer_delta":
      return {
        ...state,
        answer: data.replay === true ? readText(data) : state.answer + readText(data),
      };
    case "answer":
      return { ...state, answer: readText(data) || state.answer, done: true };
    case "error":
      return { ...state, error: runErrorMessage(data, readError(data)), done: true };
    case "done":
      return { ...state, done: true };
    default:
      return state;
  }
}

interface QueryStore extends QueryRunState {
  reset: () => void;
  applyEvent: (event: SseEnvelope) => void;
  /** A snapshot is the run's whole state; it replaces the current one in one update (see the DR store). */
  applyReplay: (events: readonly SseEnvelope[]) => void;
  /** The stream failed: this page stops following the run, which is not marked failed. */
  failConnection: (message: UiMessage, retryable: boolean) => void;
}

export const useQueryStore = create<QueryStore>((set) => ({
  ...initialQueryRunState,
  reset: () => set(initialQueryRunState),
  applyEvent: (event) => set((state) => reduceQueryEvent(state, event)),
  applyReplay: (events) => set(events.reduce<QueryRunState>(reduceQueryEvent, initialQueryRunState)),
  failConnection: (message, retryable) => set({ connectionError: message, connectionRetryable: retryable, done: true }),
}));

function upsertEvidence(current: EvidenceEvent[], next: EvidenceEvent): EvidenceEvent[] {
  const index = current.findIndex((item) => item.contextId === next.contextId);
  if (index < 0) return [...current, next];
  const copy = current.slice();
  copy[index] = { ...copy[index], ...next, preliminary: next.preliminary === true };
  return copy;
}

function readText(data: Record<string, unknown>): string {
  return typeof data.text === "string" ? data.text : "";
}

function readError(data: Record<string, unknown>): UiMessage {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return { key: "errors.unknown" };
}
