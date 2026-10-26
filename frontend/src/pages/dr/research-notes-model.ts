import { agentRole, type AgentRole, type TimelineBlock } from "./timeline-model";

type NoteRole = Extract<AgentRole, "coordinator" | "researcher" | "evaluator" | "reviewer">;

/** One agent's handoff, read as a note on the field: what it found, for the agent after it. */
export interface ResearchNote {
  key: string;
  role: NoteRole;
  /** The researcher's sub-question. */
  subQuestion: string | null;
  /** The coordinator, evaluator and reviewer run once per round: which run this is (1-based). */
  round: number;
  text: string;
}

/**
 * The run-level research notes in run order: the coordinator's scouting judgment, each researcher's
 * findings on its sub-question, the evaluator's readiness assessment and the reviewer's verdict.
 * Each is the text of the agent's summary step; section writers' handoffs belong to their sections.
 */
export function buildResearchNotes(blocks: readonly TimelineBlock[]): ResearchNote[] {
  const runs = new Map<NoteRole, number>();
  return blocks.flatMap((block): ResearchNote[] => {
    if (block.kind !== "agent") return [];
    const { role } = agentRole(block.run.agentId);
    if (role !== "coordinator" && role !== "researcher" && role !== "evaluator" && role !== "reviewer") return [];
    const summary = block.run.steps.findLast(
      (step) => step.kind === "note" && step.note.summary && step.note.kind === "text" && step.note.text.trim() !== "",
    );
    if (summary?.kind !== "note") return [];
    const round = (runs.get(role) ?? 0) + 1;
    runs.set(role, round);
    return [{ key: block.run.key, role, subQuestion: block.run.subQuestion, round, text: summary.note.text.trim() }];
  });
}
