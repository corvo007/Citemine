import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, apiFetch } from "@/Lib/Api/Client";
import { isUnconfiguredRolesMessage } from "@/Lib/ModelRoles";
import type { SearchBody, StoredSettings } from "@/Lib/Api/Types";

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

  it("words a run refused for roles without a model with the roles' names", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Cannot start query:\n  - Model roles: no model for planner, writer",
          code: "BAD_REQUEST",
          details: { unconfiguredRoles: ["planner", "writer"] },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );

    const error: unknown = await apiFetch("/api/queries").catch((err: unknown) => err);
    if (!(error instanceof ApiError)) throw new Error("expected an ApiError");
    expect(error.status).toBe(400);
    expect(isUnconfiguredRolesMessage(error.displayMessage)).toBe(true);
    expect(error.message).toContain("查询规划、DR 写作");
    expect(error.message).toContain("设置 → 模型角色");
  });

  it("keeps the backend's text for any other refusal", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Cannot start query:\n  - Reranker: baseUrl not configured" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const error: unknown = await apiFetch("/api/queries").catch((err: unknown) => err);
    if (!(error instanceof ApiError)) throw new Error("expected an ApiError");
    expect(isUnconfiguredRolesMessage(error.displayMessage)).toBe(false);
    expect(error.message).toContain("Reranker");
  });

  it("tells a backend it cannot reach from a backend that answered with an error", async () => {
    // The dev proxy answers an empty 500 while the backend restarts; fetch rejects when nothing answers.
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 500 }));
    await expect(apiFetch("/api/queries")).rejects.toMatchObject({ status: 500, unreachable: true });
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(apiFetch("/api/queries")).rejects.toMatchObject({ status: 0, unreachable: true });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "Query not found" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(apiFetch("/api/queries/q-1")).rejects.toMatchObject({
      unreachable: false,
      message: "Query not found",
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
