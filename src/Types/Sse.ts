import { z } from "zod";

export const sseEventTypeSchema = z.enum([
  "status",
  "query_snapshot", // Atomic persisted state on opt-in reconnects; live events follow normally.
  "title", // The run's generated name
  "evidence",
  // List-only quick search: what its passages are checked against, and why each bears on the question
  "evidence_concepts",
  "evidence_aspects",
  "evidence_rationale",
  "evidence_rationale_notice", // Explanations skipped (no judge) or partly failed; saved with the run
  "answer_delta",
  "answer",
  "error",
  "done",
  "progress", // Unified progress event
  "upload_result", // Final result of paper upload/ingestion
  "zotero_result", // Final result of Zotero import/export/sync
  // Deep Research events
  "dr_library_created",
  "dr_decomposed",
  "dr_agent_start",
  "dr_agent_tool",
  "dr_agent_tool_result", // A tool call's outcome (ok or the error it raised, and the result size in characters and the call's duration), kept for run diagnostics
  "dr_agent_text",
  "dr_agent_thinking",
  "dr_agent_done",
  "dr_agent_failed",
  // An agent waits for its LLM provider to recover before calling again (attempt, seconds, error).
  "dr_agent_waiting", // An agent that stopped on an error while the run went on, with the error
  "dr_agent_status",
  "dr_evaluation",
  "dr_progress",
  "dr_ask_user",
  "dr_ask_user_resolved",
  "dr_todo_update",
  "dr_role_handoff",
  "dr_writing_outline",
  "dr_writing_section",
  "dr_writing_facts",
  "dr_evidence_audit",
  "dr_review_start",
  "dr_review_feedback",
  "dr_revision_start",
  "dr_revision_done",
  "dr_critical_error",
  // Reindex events
  "reindex_result",
]);
export type SseEventType = z.infer<typeof sseEventTypeSchema>;
