import { MOCK_DR_EVENTS } from "@/Mock/Data";

/** Plays a short run with the event shapes the backend sends, so demo mode exercises the real timeline. */
export function runDemoDr(
  question: string,
  handleEvent: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
) {
  const queryId = `demo-dr-${Date.now()}`;
  let seq = 1;
  // Persisted events carry a seq and their time; an agent's text and reasoning stream live without them.
  const schedule = (ms: number, type: string, data: Record<string, unknown>) =>
    timers.push(setTimeout(() => handleEvent({ type, data: { ...data, seq: seq++, at: Date.now(), queryId } }), ms));
  const stream = (ms: number, type: string, data: Record<string, unknown>) =>
    timers.push(setTimeout(() => handleEvent({ type, data }), ms));
  const researchers = MOCK_DR_EVENTS.flatMap((event) =>
    event.type === "agent_start" && event.agent != null ? [{ agentId: event.agent, subQuestion: event.title }] : [],
  );

  schedule(50, "dr_progress", { phase: "researching", round: 1, agents: researchers.length, question });
  researchers.forEach(({ agentId, subQuestion }, index) => {
    const at = 300 + index * 200;
    schedule(at, "dr_agent_start", { agentId, subQuestion });
    schedule(at + 10, "dr_agent_status", { agentId, status: "running", subQuestion });
    stream(at + 400, "dr_agent_thinking", { agentId, text: "The sub-question needs clinical and mechanistic " });
    stream(at + 700, "dr_agent_thinking", { agentId, text: "evidence; start with the library." });
    stream(at + 1000, "dr_agent_text", { agentId, text: "Searching the library first, then online sources." });
    schedule(at + 1400, "dr_agent_tool", {
      agentId,
      tool: "search_library",
      detail: JSON.stringify({ query: subQuestion, topK: 10 }),
    });
    stream(at + 2200, "dr_agent_text", { agentId, text: "Two relevant candidates found; ingesting them." });
    schedule(at + 2600, "dr_agent_tool", {
      agentId,
      tool: "ingest_papers",
      detail: JSON.stringify({ candidateIds: ["cand-1", "cand-2"] }),
    });
    schedule(at + 3000, "dr_agent_tool", {
      agentId,
      tool: "ingest_papers",
      progress: { code: "papers_ingested", message: "Ingested 2/2", metrics: { ingested: 2, total: 2 } },
    });
    schedule(4200 + index * 300, "dr_agent_done", {
      agentId,
      papersIngested: 2,
      stats: { steps: 4, totalDurationMs: 3900, estimatedCost: 0.02 },
    });
  });
  schedule(6500, "dr_ask_user", {
    interactionId: "demo-ask-1",
    header: "Scope checkpoint",
    question: "Continue with focused clinical evidence or broaden to mechanisms?",
    options: [{ label: "Focused clinical evidence" }, { label: "Broaden mechanisms" }],
    isCheckpoint: true,
  });
  schedule(7700, "dr_progress", { phase: "writing" });
  schedule(7800, "dr_writing_section", { sectionIndex: 0, title: "Clinical evidence", status: "writing" });
  schedule(8300, "answer_delta", {
    text: `# ${question}\n\nThe current literature points to rapid progress across delivery chemistry, tissue targeting, and safety optimization. Demo mode uses local fixture events only.\n\n## Evidence Synthesis\n\nFocused delivery systems increasingly combine payload protection with cell-specific uptake, but translational evidence remains uneven across indications.`,
  });
  schedule(8600, "dr_progress", {
    phase: "stats",
    stats: {
      agentsCompleted: 3,
      toolCalls: 18,
      totalInputTokens: 120000,
      totalOutputTokens: 9000,
      estimatedCost: 0.42,
      totalDurationMs: 8_600,
    },
  });
  schedule(8900, "done", {});
}
