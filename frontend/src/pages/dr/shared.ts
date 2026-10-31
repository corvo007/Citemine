import type { DrTimelineEvent } from "@/stores/drStore";

/** The frozen facts the writer worked from: the run's last `dr_writing_facts` event. */
export function readWritingFacts(timeline: readonly DrTimelineEvent[]): Record<string, unknown> | undefined {
  return timeline.findLast((event) => event.type === "dr_writing_facts")?.data;
}

export function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function formatMs(ms: number): string {
  const total = Math.round(ms / 1000);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
}

