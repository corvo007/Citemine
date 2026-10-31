import { afterEach, describe, expect, it, vi } from "vitest";
import { apiUrl, resolveApiBase } from "@/Lib/Api/Base";

describe("api base resolver", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses explicit VITE_API_BASE when configured", () => {
    vi.stubEnv("VITE_API_BASE", "http://127.0.0.1:3000/");
    expect(resolveApiBase()).toBe("http://127.0.0.1:3000");
    expect(apiUrl("/api/settings")).toBe("http://127.0.0.1:3000/api/settings");
  });

  it("uses same-origin paths in Vite/browser deployments", () => {
    vi.stubEnv("VITE_API_BASE", "");
    expect(resolveApiBase()).toBe("");
    expect(apiUrl("api/settings")).toBe("/api/settings");
  });
});
