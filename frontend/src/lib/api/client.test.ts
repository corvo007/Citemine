import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, apiFetch } from "@/lib/api/client";
import type { SearchBody, StoredSettings } from "@/types/api";

describe("apiFetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses successful JSON responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    await expect(apiFetch<{ ok: boolean }>("/api/health")).resolves.toEqual({ ok: true });
  });

  it("throws ApiError with backend detail", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "Missing API key" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(apiFetch("/api/settings")).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      message: "Missing API key",
    });
  });

  it("posts search settings to the backend search endpoint", async () => {
    const body: SearchBody = {
      maxResults: 12,
      overFetchMultiplier: 2,
      targetIngested: 4,
      initialConcurrency: 3,
      maxConcurrency: 6,
      stallThresholdMs: 10000,
      topCandidates: 8,
      acquisitionMode: "race",
      searchProviders: [{ provider: "semantic_scholar", enabled: true, timeoutMs: 15000 }],
      pdfSourceProviders: [{ provider: "oa_direct", enabled: true, skipHeadValidation: false }],
      downloadProviders: [{ provider: "fetch", enabled: true, timeoutMs: 30000 }],
      fullTextProviders: [
        { provider: "html_scraper", enabled: true, timeoutMs: 30000, capsolverApiKey: "", browserFallback: false },
      ],
      fullText: { enabled: true, fallbackToPdf: true },
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    await expect(api.saveSearch(body)).resolves.toEqual(body);

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/settings/search",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(body),
      }),
    );
  });

  it("applies presets with keepCredentials enabled by default", async () => {
    const data = { contactEmail: "lab@example.com" } as StoredSettings;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    await expect(api.applyPreset("bench", data)).resolves.toEqual(data);

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/settings/presets",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ action: "apply", name: "bench", data, keepCredentials: true }),
      }),
    );
  });
});
