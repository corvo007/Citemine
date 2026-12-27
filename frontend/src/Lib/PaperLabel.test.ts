import { describe, expect, it } from "vitest";
import { authorYearLine, paperChipLabel, surnameOf } from "@/Lib/PaperLabel";

describe("paper labels", () => {
  it("reads the surname from every author format the sources use", () => {
    expect(surnameOf("Rolf F. Barth")).toBe("Barth");
    expect(surnameOf("Barth, Rolf F.")).toBe("Barth");
    expect(surnameOf("Barth RF")).toBe("Barth");
    expect(surnameOf("Stigzelius V")).toBe("Stigzelius");
    expect(surnameOf("Taha EA.")).toBe("Taha");
    expect(surnameOf("van der Berg JM")).toBe("van der Berg");
    expect(surnameOf("王伟")).toBe("王伟");
    expect(surnameOf("Li")).toBe("Li");
  });

  it("names a chip after the first author and year, falling back when no author is known", () => {
    expect(paperChipLabel(["Barth RF", "Coderre JA"], 2018, "#4")).toBe("Barth 2018");
    expect(paperChipLabel([], 2018, "#4")).toBe("#4");
    expect(paperChipLabel(["Barth RF"], null, "#4")).toBe("Barth");
    expect(paperChipLabel(["Barth RF"], 0, "#4")).toBe("Barth");
  });

  it("leaves an unknown year out of the author line, whether it comes as null or as 0", () => {
    expect(authorYearLine(["Barth RF", "Coderre JA"], 2018, "Unknown")).toBe("Barth et al. (2018)");
    expect(authorYearLine(["Barth RF"], 0, "Unknown")).toBe("Barth");
    expect(authorYearLine([], 0, "Unknown")).toBe("Unknown");
  });
});
