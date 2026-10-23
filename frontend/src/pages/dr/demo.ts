import { MOCK_DR_EVENTS } from "@/mock/data";

export function runDemoDr(
  question: string,
  handleEvent: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
) {
  const queryId = `demo-dr-${Date.now()}`;
  let seq = 1;
  const schedule = (ms: number, type: string, data: Record<string, unknown>) =>
    timers.push(setTimeout(() => handleEvent({ type, data: { ...data, seq: seq++, queryId } }), ms));
  schedule(50, "dr_progress", { phase: "researching", question });
  for (const [index, event] of MOCK_DR_EVENTS.slice(0, 14).entries()) {
    schedule(400 + index * 420, "dr_agent_status", {
      agentId: event.agent ?? `agent-${(index % 3) + 1}`,
      status: event.type,
      tool: event.type.includes("tool") ? "search_library" : undefined,
      subQuestion: event.title,
      stats: { steps: index + 1 },
    });
  }
  schedule(6500, "dr_ask_user", {
    interactionId: "demo-ask-1",
    header: "Scope checkpoint",
    question: "Continue with focused clinical evidence or broaden to mechanisms?",
    options: [{ label: "Focused clinical evidence" }, { label: "Broaden mechanisms" }],
    isCheckpoint: true,
  });
  schedule(7800, "dr_writing_section", { title: "Clinical evidence", status: "writing" });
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
