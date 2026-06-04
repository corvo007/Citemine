import { describe, expect, it } from "vitest";
import { buildPaperListParams } from "@/features/papers/params";

describe("paper list params", () => {
  it("serializes library, filters, sorting, and pagination", () => {
    const params = buildPaperListParams({
      libraryId: "default",
      q: "  CRISPR  ",
      fullText: "true",
      sortBy: "impactFactor",
      sortDir: "desc",
      limit: 100,
      offset: 200,
    });

    expect(params.get("libraryId")).toBe("default");
    expect(params.get("q")).toBe("CRISPR");
    expect(params.get("fullText")).toBe("true");
    expect(params.get("sortBy")).toBe("impactFactor");
    expect(params.get("sortDir")).toBe("desc");
    expect(params.get("limit")).toBe("100");
    expect(params.get("offset")).toBe("200");
  });

  it("omits empty optional filters", () => {
    const params = buildPaperListParams({
      libraryId: null,
      q: " ",
      fullText: "all",
      sortBy: "year",
      sortDir: "desc",
      limit: 50,
      offset: 0,
    });

    expect(params.has("libraryId")).toBe(false);
    expect(params.has("q")).toBe(false);
    expect(params.has("fullText")).toBe(false);
  });
});
