import { describe, expect, it } from "vitest";
import { splitAnswerCitations } from "@/features/search/citations";

describe("search citation parsing", () => {
  it("splits exact context and metadata citation tags without inventing ids", () => {
    expect(splitAnswerCitations("Alpha [ctx-a1b2][meta-3] beta")).toEqual([
      { type: "text", text: "Alpha " },
      { type: "citation", contextId: "ctx-a1b2", label: "ctx-a1b2" },
      { type: "citation", contextId: "meta-3", label: "meta-3" },
      { type: "text", text: " beta" },
    ]);
  });

  it("leaves numeric bracket references as text because backend forbids them", () => {
    expect(splitAnswerCitations("Wrong [1], right [ctx-ok].")).toEqual([
      { type: "text", text: "Wrong [1], right " },
      { type: "citation", contextId: "ctx-ok", label: "ctx-ok" },
      { type: "text", text: "." },
    ]);
  });

  it("keeps the model's short [E<n>] tags as rank-addressed citations for streaming and cancelled answers", () => {
    expect(splitAnswerCitations("Early [E7] text")).toEqual([
      { type: "text", text: "Early " },
      { type: "citation", contextId: "", label: "E7", rank: 7 },
      { type: "text", text: " text" },
    ]);
  });
});
