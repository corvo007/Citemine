import { z } from "zod";
import { progressLineSchema } from "@/Types/Progress";

/** One terminal line per event; the whole event stays available from the events endpoint. */
const SUMMARY_CHARS = 200;

/** The fields the summaries read; any event carries a few of them. */
const drEventDataSchema = z
  .object({
    agentId: z.string().optional(),
    subQuestion: z.string().optional(),
    tool: z.string().optional(),
    /** A tool call's JSON arguments (runs before 2026-10-27 also put ingest progress text here). */
    detail: z.string().optional(),
    progress: progressLineSchema.optional(),
    stats: z.object({ steps: z.number().optional() }).passthrough().optional(),
    sufficient: z.boolean().optional(),
    subQuestions: z.array(z.unknown()).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    title: z.string().optional(),
    phase: z.string().optional(),
    round: z.number().optional(),
  })
  .passthrough();

function clip(text: string): string {
  return text.length > SUMMARY_CHARS ? `${text.slice(0, SUMMARY_CHARS)}…` : text;
}

/** What `dr status` and `query events` print after an event's type: who did what, in one line. */
export function summarizeDrEvent(eventType: string, rawData: string): string {
  // Events are stored with JSON.stringify, so the text always parses.
  const parsed = drEventDataSchema.safeParse(JSON.parse(rawData));
  if (!parsed.success) return clip(rawData);
  const d = parsed.data;
  const agent = d.agentId ?? "";
  switch (eventType) {
    case "dr_agent_tool": {
      const who = [agent, d.tool ?? ""].filter((part) => part.length > 0).join(" ");
      const what = d.progress?.message ?? d.detail;
      return clip(what != null ? `${who}: ${what}` : who);
    }
    case "dr_agent_start":
      return clip(d.subQuestion != null ? `${agent}: ${d.subQuestion}` : agent);
    case "dr_agent_done":
      return d.stats?.steps != null ? `${agent}: ${d.stats.steps} steps` : agent;
    case "dr_evaluation":
      return d.sufficient === true ? "sufficient" : "insufficient";
    case "dr_decomposed":
      return `${d.subQuestions?.length ?? 0} sub-questions`;
    case "dr_role_handoff":
      return `${d.from ?? "?"} → ${d.to ?? "?"}`;
    case "dr_writing_section":
      return d.title ?? "";
    case "dr_progress":
      return d.round != null ? `${d.phase ?? ""} (round ${d.round})` : (d.phase ?? "");
    default:
      return clip(JSON.stringify(d));
  }
}
