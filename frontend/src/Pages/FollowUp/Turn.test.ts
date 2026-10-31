import { describe, expect, it } from "vitest";
import { isCitedRecord } from "@/Lib/References";
import type { FollowUp } from "@/Lib/Api/Types";
import { followUpPassage, trialRecord } from "@/Test/Records";
import { pendingTurn, reduceFollowUpTurn, turnFromFollowUp, type FollowUpTurn } from "./Turn";

const answer = "The trial enrolled 240 [nct-NCT01234567]; a paper agrees [ctx-found-6].";

function streamed(): FollowUpTurn {
  const events = [
    { type: "status", data: { step: "init", followUpId: "fu-1", seq: 1 } },
    { type: "status", data: { step: "tool", tool: "get_trial_details", query: "NCT01234567" } },
    { type: "evidence", data: trialRecord(5) },
    { type: "evidence", data: followUpPassage(6) },
    // Found but not cited: the final answer drops it, as the stored turn does.
    { type: "evidence", data: trialRecord(7, "NCT07654321") },
    { type: "answer_delta", data: { text: "Draft" } },
    { type: "answer", data: { text: answer } },
  ];
  return events.reduce(reduceFollowUpTurn, pendingTurn("local", "What did the trial enroll?", null));
}

describe("a follow-up turn that cites a database record", () => {
  it("names the database step it is on", () => {
    const turn = reduceFollowUpTurn(pendingTurn("local", "Q", null), {
      type: "status",
      data: { step: "tool", tool: "search_database", query: "P04637", source: "uniprot" },
    });
    expect(turn.activity).toEqual({ tool: "search_database", query: "P04637", source: "uniprot", papers: null });
  });

  it("keeps the cited record and passage from the live stream, numbered as the backend sent them", () => {
    const turn = streamed();
    expect(turn.status).toBe("done");
    expect(turn.evidence.map((item) => item.contextId)).toEqual(["nct-NCT01234567", "ctx-found-6"]);
    const [record] = turn.evidence;
    if (record == null || !isCitedRecord(record)) throw new Error("expected a record first");
    expect(record.rank).toBe(5);
    expect(record.reference).toMatchObject({ kind: "clinical_trial", refNum: 5, label: "NCT01234567" });
    expect(record.reference.title).toBe("Randomized trial of ExampleDrug");
  });

  it("replays a stored turn the way the live stream left it", () => {
    const stored: FollowUp = {
      id: "fu-1",
      queryId: "q",
      seq: 1,
      question: "What did the trial enroll?",
      quote: null,
      answer,
      evidence: [trialRecord(5), followUpPassage(6)],
      status: "done",
      error: null,
      createdAt: null,
      isRunning: false,
    };
    const replayed = turnFromFollowUp(stored);
    const live = streamed();
    expect(replayed.answer).toBe(live.answer);
    expect(replayed.evidence).toEqual(live.evidence);
  });
});
