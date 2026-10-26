import { describe, expect, it } from "vitest";
import type { DrTimelineEvent } from "@/stores/drStore";
import { buildSectionNotes, comparableTitle } from "./section-notes-model";

function events(rows: Array<[string, Record<string, unknown>]>): DrTimelineEvent[] {
  return rows.map(([type, data], index) => ({ seq: index + 1, type, data }));
}

const outline: [string, Record<string, unknown>] = [
  "dr_writing_outline",
  {
    sections: [
      { title: "引言：三个变量", direction: "Frame the field" },
      { title: "BPA 的药代", direction: "" },
    ],
  },
];

const issue = (id: string, section: string, obligation: string, impact = "major") => ({
  id,
  section,
  obligation,
  impact,
  problem: `problem ${id}`,
  paragraphAnchor: id === "R1" ? "其一是" : undefined,
});

describe("section writing notes", () => {
  it("keys sections by title without their numbering, as the report's headings read", () => {
    expect(comparableTitle("1. 引言：三个变量")).toBe(comparableTitle("引言：三个变量"));
    expect(comparableTitle("2.1) BPA")).toBe("bpa");
  });

  it("gives each section its intent and handoff, and each finding its revision outcome", () => {
    const notes = buildSectionNotes(
      events([
        outline,
        ["dr_writing_section", { sectionIndex: 0, status: "done", text: "Draft", handoff: "(1) connect PK" }],
        ["dr_writing_section", { sectionIndex: 1, status: "done", text: "Draft", handoff: "" }],
        [
          "dr_review_feedback",
          {
            issues: [
              issue("R1", "1. 引言：三个变量", "required"),
              issue("R2", "引言：三个变量", "advisory", "minor"),
              issue("R3", "1. 引言：三个变量", "required", "critical"),
              issue("R4", "BPA 的药代", "required"),
              issue("R5", "BPA 的药代", "required"),
              issue("R6", "Abstract", "required"),
            ],
          },
        ],
        [
          "dr_revision_done",
          {
            round: 1,
            dispositions: [
              { issueId: "R1", status: "accepted", rationale: "fixed", requiresEdit: true },
              { issueId: "R3", status: "rejected", rationale: "source agrees" },
              { issueId: "R4", status: "accepted", rationale: "later", requiresEdit: true },
            ],
            deferredIssueIds: ["R4"],
          },
        ],
        ["dr_writing_section", { sectionIndex: 0, status: "done", text: "Final", final: true }],
      ]),
    );

    const intro = notes.get(comparableTitle("1. 引言：三个变量"));
    expect(intro?.direction).toBe("Frame the field");
    expect(intro?.handoff).toBe("(1) connect PK");
    expect(intro?.review.map((note) => [note.id, note.outcome.kind])).toEqual([
      ["R3", "rejected"],
      ["R1", "revised"],
      ["R2", "advisory"],
    ]);
    expect(intro?.review[0]?.outcome).toEqual({ kind: "rejected", rationale: "source agrees" });

    const pk = notes.get(comparableTitle("BPA 的药代"));
    expect(pk?.direction).toBeNull();
    expect(pk?.handoff).toBeNull();
    expect(pk?.review.map((note) => [note.id, note.outcome.kind])).toEqual([
      ["R4", "deferred"],
      ["R5", "unaddressed"],
    ]);
    expect(notes.has(comparableTitle("Abstract"))).toBe(false);
  });

  it("leaves out required findings when the run recorded no revision outcomes", () => {
    const notes = buildSectionNotes(
      events([
        outline,
        [
          "dr_review_feedback",
          { issues: [issue("R1", "引言：三个变量", "required"), issue("R2", "引言：三个变量", "advisory")] },
        ],
        ["dr_revision_done", { round: 1 }],
      ]),
    );
    const intro = notes.get(comparableTitle("引言：三个变量"));

    expect(intro?.review.map((note) => note.id)).toEqual(["R2"]);
    expect(intro?.unrecordedRequired).toBe(1);
  });
});
