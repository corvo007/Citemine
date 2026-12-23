import type { SseEventType } from "@/Lib/Api/Types";

/**
 * Which frontend surface parses each backend SSE event.
 *
 * Why this exists: the backend `SseWriter` types only the event *name* (`SseEventType`), not the
 * payload, and the frontend stream envelope is `{ type: string; data: unknown }`. So a backend event
 * that no reducer handles is dropped *silently* — that is exactly how the quick-search `progress`
 * stepper events were lost (emitted by the pipeline, never consumed by `queryStore`).
 *
 * Annotating this map as `Record<SseEventType, …>` closes that gap: adding, renaming, or removing a
 * backend event in `sseEventTypeSchema` breaks this build until the event is consciously classified
 * here. `[]` means "deliberately not consumed yet" (e.g. a backend-only feature with no UI), which is
 * a recorded decision rather than an accidental drop. The companion test asserts every event routed
 * to a store is actually reduced (not a default no-op).
 */
export type SseConsumer = "quick-search" | "deep-research" | "papers" | "follow-up" | "zotero";

export const SSE_EVENT_CONSUMERS: Record<SseEventType, readonly SseConsumer[]> = {
  // Transport-only: reconnectQuery dispatches the snapshot as one batch, never as a timeline row.
  query_snapshot: [],
  // Shared pipeline lifecycle
  status: ["quick-search", "deep-research", "papers", "follow-up", "zotero"],
  progress: ["quick-search", "papers", "zotero"],
  error: ["quick-search", "deep-research", "papers", "follow-up", "zotero"],
  done: ["quick-search", "deep-research", "papers", "follow-up", "zotero"],
  // The run's generated name (quick search and Deep Research alike)
  title: ["quick-search", "deep-research"],
  // Quick search
  evidence: ["quick-search", "follow-up"],
  evidence_concepts: ["quick-search"],
  evidence_aspects: ["quick-search"],
  evidence_rationale: ["quick-search"],
  evidence_rationale_notice: ["quick-search"],
  answer: ["quick-search", "deep-research", "follow-up"],
  answer_delta: ["quick-search", "deep-research", "follow-up"],
  // Papers ingestion
  upload_result: ["papers"],
  // Deep Research
  dr_library_created: ["deep-research"],
  dr_decomposed: ["deep-research"],
  dr_agent_start: ["deep-research"],
  dr_agent_tool: ["deep-research"],
  dr_agent_text: ["deep-research"],
  dr_agent_thinking: ["deep-research"],
  dr_agent_done: ["deep-research"],
  dr_agent_failed: ["deep-research"],
  // The agent loop answers follow-ups too: both show the wait.
  dr_agent_waiting: ["deep-research", "follow-up"],
  dr_agent_status: ["deep-research"],
  dr_evaluation: ["deep-research"],
  dr_progress: ["deep-research"],
  dr_ask_user: ["deep-research"],
  dr_ask_user_resolved: ["deep-research"],
  dr_todo_update: ["deep-research"],
  dr_role_handoff: ["deep-research"],
  dr_writing_outline: ["deep-research"],
  dr_writing_section: ["deep-research"],
  dr_writing_facts: ["deep-research"],
  dr_evidence_audit: ["deep-research"],
  dr_review_start: ["deep-research"],
  dr_review_feedback: ["deep-research"],
  dr_revision_start: ["deep-research"],
  dr_revision_done: ["deep-research"],
  dr_critical_error: ["deep-research"],
  // Zotero import / sync / export (Features/Zotero/Task.ts)
  zotero_result: ["zotero"],
  // Backend-only features with no frontend UI yet (CLI-driven). Recorded so a future UI knows
  // these events already exist and must be wired in.
  reindex_result: [],
  // Tool-call outcomes persisted for run diagnostics (wrong-source and invalid-parameter rates).
  dr_agent_tool_result: [],
};

/** True when the backend event has at least one frontend consumer. */
export function isConsumedSseEvent(type: string): boolean {
  return type in SSE_EVENT_CONSUMERS && SSE_EVENT_CONSUMERS[type as SseEventType].length > 0;
}

/** Event names a given surface is expected to reduce. Drives the coverage test. */
export function eventsFor(consumer: SseConsumer): SseEventType[] {
  return (Object.keys(SSE_EVENT_CONSUMERS) as SseEventType[]).filter((type) =>
    SSE_EVENT_CONSUMERS[type].includes(consumer),
  );
}
