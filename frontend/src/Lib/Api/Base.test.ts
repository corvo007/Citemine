import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiUrl,
  authHeaders,
  clearConnectionConfig,
  hasCustomConnection,
  resolveApiBase,
  saveConnectionConfig,
} from "@/Lib/Api/Base";

describe("api base resolver", () => {
  afterEach(() => {
    clearConnectionConfig();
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

  it("prefers stored server URL and exposes Bearer auth headers", () => {
    vi.stubEnv("VITE_API_BASE", "http://127.0.0.1:3000");
    saveConnectionConfig({ serverUrl: "https://api.example.com/", authToken: "secret-token" });
    expect(hasCustomConnection()).toBe(true);
    expect(resolveApiBase()).toBe("https://api.example.com");
    expect(apiUrl("/api/settings")).toBe("https://api.example.com/api/settings");
    expect(authHeaders()).toEqual({ Authorization: "Bearer secret-token" });
  });
});
