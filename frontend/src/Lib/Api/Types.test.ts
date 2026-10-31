import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("frontend API types", () => {
  it("re-exports the backend API contract instead of declaring duplicate DTOs", () => {
    const source = readFileSync(resolve(process.cwd(), "src/Lib/Api/Types.ts"), "utf8");

    expect(source).toContain("../../../../src/Types/Api");
    expect(source).not.toMatch(/export\s+interface\s+/);
    expect(source).not.toMatch(/export\s+type\s+\w+\s*=/);
  });
});
