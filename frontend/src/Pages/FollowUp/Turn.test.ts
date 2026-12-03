import { describe, expect, it } from "vitest";
import { progressMessage } from "@/Lib/Progress";
import { isCitedRecord } from "@/Lib/References";
import type { FollowUp } from "@/Lib/Api/Types";
import { followUpPassage, trialRecord } from "@/Test/Records";
import { pendingTurn, reduceFollowUpTurn, turnFromFollowUp, type FollowUpTurn } from "./Turn";

const answer = "The trial enrolled 240 [nct-NCT01234567]; a paper agrees [ctx-found-6].";

it("keeps an abstract citation, its locator and evidence level through completion and reload", () => {
  const abstract = { ...followUpPassage(6), contextId: "meta-abstract-paper", paperId: null,
    fullTextAvailable: false, fulltextSource: "abstract_only", pdfUrl: null,
    externalUrl: "https://doi.org/10.1234/example", docDoi: "10.1234/example" };
  const text = "Based on the abstract [meta-abstract-paper].";
  let live = reduceFollowUpTurn(pendingTurn("local", "Q", null), { type: "evidence", data: abstract });
  live = reduceFollowUpTurn(live, { type: "answer", data: { text } });
  const stored: FollowUp = { id: "fu-abstract", queryId: "q", seq: 1, question: "Q", quote: null,
      mentions: [],
    answer: text, evidence: [abstract], status: "done", error: null, errorCode: null, createdAt: null,
    isRunning: false };
  const replayed = turnFromFollowUp(stored);
  expect(live.evidence).toEqual(replayed.evidence);
  expect(live.evidence[0]).toMatchObject({ fullTextAvailable: false, fulltextSource: "abstract_only",
    paperId: null, externalUrl: "https://doi.org/10.1234/example" });
});

describe("a follow-up acquiring new papers", () => {
  it("shows acquisition progress, then clears it when reading the acquired evidence", () => {
    let turn = reduceFollowUpTurn(pendingTurn("local", "Find a new paper", null), {
      type: "status", data: { step: "tool", tool: "ingest_papers", papers: 2 },
    });
    turn = reduceFollowUpTurn(turn, {
      type: "dr_agent_tool",
      data: { tool: "ingest_papers", progress: { code: "papers_ingested", message: "Ingested", metrics: { count: 2 } } },
    });
    expect(turn.activity).toMatchObject({ tool: "ingest_papers", papers: 2,
      message: { key: "progress.papersIngested", values: { count: 2, error: "" } } });
    turn = reduceFollowUpTurn(turn, { type: "status", data: { step: "tool", tool: "read_paper", papers: 1 } });
    expect(turn.activity).toMatchObject({ tool: "read_paper", papers: 1 });
    expect(turn.activity?.message).toBeUndefined();
    turn = reduceFollowUpTurn(turn, { type: "evidence", data: followUpPassage(6) });
    turn = reduceFollowUpTurn(turn, { type: "answer", data: { text: "New evidence [ctx-found-6]" } });
    turn = reduceFollowUpTurn(turn, { type: "progress", data: { message: "Late progress" } });
    expect(turn.status).toBe("done");
    expect(turn.activity).toBeNull();
    expect(turn.evidence).toHaveLength(1);
  });

  it("shows source search progress and ingest progress", () => {
    let turn = reduceFollowUpTurn(pendingTurn("local", "Q", null), {
      type: "status", data: { step: "tool", tool: "search_online", query: "new papers" },
    });
    turn = reduceFollowUpTurn(turn, { type: "progress", data: { message: "PubMed returned papers" } });
    expect(turn.activity?.message).toBe("PubMed returned papers");
    turn = reduceFollowUpTurn(turn, { type: "status", data: { step: "tool", tool: "ingest_papers", papers: 1 } });
    turn = reduceFollowUpTurn(turn, {
      type: "dr_agent_tool",
      data: { tool: "ingest_papers", progress: { code: "pdf_ocr", message: "Reading PDF" } },
    });
    expect(turn.activity?.message).toEqual(progressMessage({ code: "pdf_ocr", message: "Reading PDF" }));
  });
});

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
      mentions: [],
      answer,
      evidence: [trialRecord(5), followUpPassage(6)],
      status: "done",
      error: null,
      errorCode: null,
      createdAt: null,
      isRunning: false,
    };
    const replayed = turnFromFollowUp(stored);
    const live = streamed();
    expect(replayed.answer).toBe(live.answer);
    expect(replayed.evidence).toEqual(live.evidence);
  });
});

describe("a follow-up cancelled while its answer streams", () => {
  const partial = "So far: the trial enrolled 240 [nct-NCT01234567]";

  function cancelledLive(): FollowUpTurn {
    const events = [
      { type: "status", data: { step: "init", followUpId: "fu-1", seq: 1 } },
      { type: "status", data: { step: "tool", tool: "get_trial_details", query: "NCT01234567" } },
      { type: "evidence", data: trialRecord(5) },
      { type: "evidence", data: followUpPassage(6) },
      { type: "answer_delta", data: { text: "So far: the trial enrolled 240 [E5]" } },
      // The page's own cancel on the click, then the backend's with the partial answer as stored.
      { type: "status", data: { step: "cancelled" } },
      { type: "status", data: { step: "cancelled", answer: partial } },
      { type: "done", data: {} },
    ];
    return events.reduce(reduceFollowUpTurn, pendingTurn("local", "What did the trial enroll?", null));
  }

  it("stays cancelled and keeps the partial answer with only the sources it cites", () => {
    const turn = cancelledLive();
    expect(turn.status).toBe("cancelled");
    expect(turn.answer).toBe(partial);
    expect(turn.evidence.map((item) => item.contextId)).toEqual(["nct-NCT01234567"]);
  });

  it("keeps the streamed text when the click's cancel comes alone", () => {
    const events = [
      { type: "answer_delta", data: { text: "Partly [E5]" } },
      { type: "status", data: { step: "cancelled" } },
    ];
    const turn = events.reduce(reduceFollowUpTurn, pendingTurn("local", "Q", null));
    expect(turn).toMatchObject({ status: "cancelled", answer: "Partly [E5]" });
  });

  it("replays a stored cancelled turn the way the live stream left it", () => {
    const stored: FollowUp = {
      id: "fu-1",
      queryId: "q",
      seq: 1,
      question: "What did the trial enroll?",
      quote: null,
      mentions: [],
      answer: partial,
      evidence: [trialRecord(5)],
      status: "cancelled",
      error: null,
      errorCode: null,
      createdAt: null,
      isRunning: false,
    };
    const replayed = turnFromFollowUp(stored);
    const live = cancelledLive();
    expect(replayed).toMatchObject({ status: live.status, answer: live.answer });
    expect(replayed.evidence).toEqual(live.evidence);
  });
});

describe("a reopened follow-up that failed", () => {
  const stored = (errorCode: string | null): FollowUp => ({
    id: "fu",
    queryId: "q",
    seq: 1,
    question: "Q",
    quote: null,
    mentions: [],
    answer: "",
    evidence: [],
    status: "error",
    error: "[LLM · relay · m] 403 quota",
    errorCode,
    createdAt: null,
    isRunning: false,
  });

  it("says to check the key when reopened, as the live error does", () => {
    const live = reduceFollowUpTurn(pendingTurn("local", "Q", null), {
      type: "error",
      data: { message: "[LLM · relay · m] 403 quota", code: "AUTH_ERROR" },
    });
    expect(turnFromFollowUp(stored("AUTH_ERROR")).error).toEqual(live.error);
    expect(turnFromFollowUp(stored(null)).error).toBe("[LLM · relay · m] 403 quota");
  });
});

describe("a follow-up waiting for its model service", () => {
  it("shows the wait in place of its activity until the next step", () => {
    let turn = reduceFollowUpTurn(pendingTurn("local", "Q", null), {
      type: "dr_agent_waiting",
      data: { agentId: "follow-up", attempt: 1, attempts: 2, seconds: 60, error: "503" },
    });
    expect(turn.activity?.message).toEqual({
      key: "errors.providerWaiting",
      values: { seconds: 60, attempt: 1, attempts: 2, error: "503" },
    });
    turn = reduceFollowUpTurn(turn, { type: "status", data: { step: "tool", tool: "search_library", query: "q" } });
    expect(turn.activity?.message).toBeUndefined();
  });
});
