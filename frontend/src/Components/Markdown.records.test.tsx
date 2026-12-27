import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { citedRecord, type CitedEvidence } from "@/Lib/References";
import { trialRecord } from "@/Test/Records";
import { Markdown } from "./Markdown";

afterEach(cleanup);

it("renders a follow-up's record citation as a numbered chip that opens the record", () => {
  const record = citedRecord(trialRecord(5));
  if (record == null) throw new Error("unreadable record");
  const items: CitedEvidence[] = [record];
  const onOpen = vi.fn();
  const citations = {
    evidenceById: new Map(items.map((item) => [item.contextId, item])),
    evidenceByRank: new Map(items.map((item) => [item.rank, item])),
    onOpen,
  };
  render(<Markdown content="Enrolled 240 [nct-NCT01234567]; streaming tag [E5]." citations={citations} />);
  const chips = screen.getAllByRole("button", { name: "5 NCT01234567" });
  // The stored canonical id and the streaming [E5] resolve to the same record.
  expect(chips).toHaveLength(2);
  // The record's name and title live in the hover card, not a native tooltip.
  expect(chips[0]).not.toHaveAttribute("title");
  const first = chips[0];
  if (first == null) throw new Error("chip missing");
  fireEvent.click(first);
  expect(onOpen).toHaveBeenCalledWith(record);
});
