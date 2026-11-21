import type { DrTimelineEvent } from "@/Stores/DrStore";

/** The frozen facts the writer worked from: the run's last `dr_writing_facts` event. */
export function readWritingFacts(timeline: readonly DrTimelineEvent[]): Record<string, unknown> | undefined {
  return timeline.findLast((event) => event.type === "dr_writing_facts")?.data;
}
