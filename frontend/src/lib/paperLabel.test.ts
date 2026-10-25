import { describe, expect, it } from "vitest";
import { paperChipLabel, surnameOf } from "@/lib/paperLabel";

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
  });
});
