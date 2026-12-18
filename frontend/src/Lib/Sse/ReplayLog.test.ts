import { describe, expect, it } from "vitest";
import { ReplayLog } from "@backend/Lib/Pipeline/ReplayLog";
import type { SseEventType } from "@/Types/Sse";
import type { SseEnvelope } from "@/Lib/Sse/Events";
import { initialPaperUploadState, reducePaperUploadEvent } from "@/Features/Papers/Upload";
import { initialZoteroTaskState, reduceZoteroTaskEvent } from "@/Features/Zotero/Task";
import { pendingTurn, reduceFollowUpTurn } from "@/Pages/FollowUp/Turn";
import { followUpPassage, trialRecord } from "@/Test/Records";

interface RawEvent {
  type: SseEventType;
  data: Record<string, unknown>;
}

function replayAndContinue<S>(
  events: readonly RawEvent[],
  splitAt: number,
  initial: S,
  reduce: (state: S, event: SseEnvelope) => S,
): { atSplit: S; final: S; replayedCount: number } {
  const log = new ReplayLog();
  for (const evt of events.slice(0, splitAt)) {
    log.append(evt.type, evt.data);
  }
  const replayed = [...log.events()].map<SseEnvelope>((evt) => ({
    type: evt.event,
    data: typeof evt.data === "object" && evt.data != null ? { ...evt.data, replay: true } : evt.data,
  }));
  const atSplit = replayed.reduce(reduce, initial);
  const final = events.slice(splitAt).reduce(reduce, atSplit);
  return { atSplit, final, replayedCount: replayed.length };
}

function stripReplay(data: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...data };
  delete copy.replay;
  return copy;
}

function normalizeTurn<T extends { evidence: unknown[] }>(turn: T): T {
  return {
    ...turn,
    evidence: turn.evidence.map((item) =>
      typeof item === "object" && item != null ? stripReplay(item as Record<string, unknown>) : item,
    ),
  };
}

describe("ReplayLog + frontend reducers", () => {
  it("rebuilds a long follow-up turn identically at any reconnect point without losing evidence or answer prefix", () => {
    const events: RawEvent[] = [
      { type: "status", data: { step: "init", followUpId: "fu-long", seq: 1 } },
      { type: "status", data: { step: "tool", tool: "search_online", query: "pharmacokinetics" } },
    ];
    for (let i = 0; i < 15; i++) {
      events.push({ type: "progress", data: { level: "provider", provider: "PubMed", message: `page ${i}` } });
    }
    events.push(
      { type: "evidence", data: trialRecord(5) as unknown as Record<string, unknown> },
      { type: "evidence", data: followUpPassage(6) as unknown as Record<string, unknown> },
      { type: "status", data: { step: "tool", tool: "read_paper", papers: 1 } },
    );

    const deltaParts: string[] = [];
    for (let i = 0; i < 1200; i++) {
      const chunk = i === 10 ? "citing [nct-NCT01234567] " : i === 900 ? "and [ctx-found-6] " : `tok${i} `;
      deltaParts.push(chunk);
      events.push({ type: "answer_delta", data: { text: chunk } });
    }
    const fullAnswer = deltaParts.join("");
    events.push({ type: "answer", data: { text: fullAnswer } }, { type: "done", data: {} });

    const initial = pendingTurn("fu-long", "Long question", null);
    const liveFinal = events.reduce(reduceFollowUpTurn, initial);

    for (const splitAt of [10, 620, 1180, events.length - 1]) {
      const liveAtSplit = events.slice(0, splitAt).reduce(reduceFollowUpTurn, initial);
      const { atSplit, final, replayedCount } = replayAndContinue(events, splitAt, initial, reduceFollowUpTurn);
      expect(replayedCount).toBeLessThan(20);
      expect(normalizeTurn(atSplit)).toEqual(liveAtSplit);
      expect(normalizeTurn(final)).toEqual(liveFinal);
      expect(final.evidence.map((e) => e.contextId)).toEqual(["nct-NCT01234567", "ctx-found-6"]);
    }
  });

  it("rebuilds paper upload state with exact per-paper ordering across 50 papers", () => {
    const events: RawEvent[] = [{ type: "status", data: { step: "ingesting", taskId: "up-1" } }];
    for (let step = 1; step <= 6; step++) {
      events.push({ type: "progress", data: { level: "stage", stage: "ocr", message: `OCR batch ${step}` } });
      for (let p = 0; p < 50; p++) {
        events.push({
          type: "progress",
          data: { level: "paper", workId: `w-${p}`, paperTitle: `Paper ${p}`, message: `step ${step}` },
        });
      }
    }
    events.push(
      {
        type: "upload_result",
        data: { ingested: 50, duplicates: 0, abstractOnly: 0, failed: 0, cancelled: 0, results: [] },
      },
      { type: "done", data: {} },
    );

    const liveFinal = events.reduce(reducePaperUploadEvent, initialPaperUploadState);
    const { final, replayedCount } = replayAndContinue(events, 200, initialPaperUploadState, reducePaperUploadEvent);

    expect(replayedCount).toBeLessThanOrEqual(52);
    expect(final.papers.map((p) => p.key)).toEqual(liveFinal.papers.map((p) => p.key));
    expect(final.papers.map((p) => stripReplay(p.event))).toEqual(liveFinal.papers.map((p) => p.event));
    expect(final.detail).toEqual(liveFinal.detail);
    expect(final.result).toEqual(liveFinal.result);
    expect(final.done).toBe(true);
  });

  it("rebuilds Zotero import state identically after mid-stream reconnect", () => {
    const events: RawEvent[] = [{ type: "status", data: { step: "import", taskId: "zot-1" } }];
    for (let step = 1; step <= 5; step++) {
      events.push({
        type: "progress",
        data: { level: "stage", stage: "import", code: "zotero_items", metrics: { total: 30, pending: 30 - step * 6 } },
      });
      for (let p = 0; p < 30; p++) {
        events.push({
          type: "progress",
          data: { level: "paper", workId: `zw-${p}`, paperTitle: `Zotero ${p}`, message: `phase ${step}` },
        });
      }
    }
    events.push(
      {
        type: "zotero_result",
        data: { imported: 30, alreadyPresent: 0, noPdf: 0, failed: 0, total: 30, otherTypes: 0 },
      },
      { type: "done", data: {} },
    );

    const liveFinal = events.reduce(reduceZoteroTaskEvent, initialZoteroTaskState);
    const { final, replayedCount } = replayAndContinue(events, 95, initialZoteroTaskState, reduceZoteroTaskEvent);

    expect(replayedCount).toBeLessThanOrEqual(32);
    expect(final.action).toBe("import");
    expect(final.papers.map((p) => p.key)).toEqual(liveFinal.papers.map((p) => p.key));
    expect(final.papers.map((p) => stripReplay(p.event))).toEqual(liveFinal.papers.map((p) => p.event));
    expect(final.stage != null ? stripReplay(final.stage) : null).toEqual(liveFinal.stage);
    expect(final.result).toEqual(liveFinal.result);
    expect(final.done).toBe(true);
  });
});
