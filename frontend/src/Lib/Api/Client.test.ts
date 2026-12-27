import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, apiFetch } from "@/Lib/Api/Client";
import { clearConnectionConfig, saveConnectionConfig } from "@/Lib/Api/Base";
import { useAuthStore } from "@/Stores/AuthStore";
import { runRefusalSection } from "@/Lib/RunRefusal";
import type { SearchBody, StoredSettings } from "@/Lib/Api/Types";

describe("apiFetch", () => {
  afterEach(() => {
    clearConnectionConfig();
    useAuthStore.setState({ authRequired: false, dialogOpen: false });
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

  it("words a run refused before it started with every missing setting, pointing at the first one's section", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error:
            "Cannot start query:\n  - Model roles: no model for planner, writer\n  - Search: No search providers enabled",
          code: "BAD_REQUEST",
          details: {
            problems: [
              { kind: "rolesWithoutModel", roles: ["planner", "writer"] },
              { kind: "noneEnabled", list: "search" },
            ],
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );

    const error: unknown = await apiFetch("/api/queries").catch((err: unknown) => err);
    if (!(error instanceof ApiError)) throw new Error("expected an ApiError");
    expect(error.status).toBe(400);
    expect(runRefusalSection(error.displayMessage)).toBe("roles");
    expect(error.message).toContain("查询规划、DR 写作");
    expect(error.message).toContain("未启用任何搜索源");
  });

  it("points a refusal without roles at the section that fixes it, and keeps other errors as the backend wrote them", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "Cannot start query",
          details: { problems: [{ kind: "serviceUnconfigured", service: "reranker" }] },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );
    const refusal: unknown = await apiFetch("/api/queries").catch((err: unknown) => err);
    if (!(refusal instanceof ApiError)) throw new Error("expected an ApiError");
    expect(runRefusalSection(refusal.displayMessage)).toBe("reranker");
    expect(refusal.message).toContain("Reranker 未填写 Base URL");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Query not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const other: unknown = await apiFetch("/api/queries/x").catch((err: unknown) => err);
    if (!(other instanceof ApiError)) throw new Error("expected an ApiError");
    expect(runRefusalSection(other.displayMessage)).toBeNull();
    expect(other.message).toBe("Query not found");
  });

  it("words a 422 by each field's settings label in the interface language", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Validation failed: 2 errors",
          code: "VALIDATION_ERROR",
          details: {
            count: 2,
            issues: [
              {
                path: "retrieval.ftsWeight",
                message: "Too small",
                code: "too_small",
                minimum: 0,
                inclusive: false,
                origin: "number",
              },
              {
                path: "ocr.providers.3.serviceUrl",
                message: "Use an http:// or https:// address",
                code: "invalid_format",
                format: "url",
              },
            ],
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );

    const error: unknown = await apiFetch("/api/settings/retrieval").catch((err: unknown) => err);
    if (!(error instanceof ApiError)) throw new Error("expected an ApiError");
    expect(error.message).toContain("FTS 权重：须大于 0");
    expect(error.message).toContain("服务地址：须以 http:// 或 https:// 开头");
    expect(error.message).not.toContain("Validation failed");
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
      searchProviders: [{ provider: "semantic_scholar", enabled: true, apiKey: "", timeoutMs: 15000 }],
      pdfSourceProviders: [{ provider: "oa_direct", enabled: true, skipHeadValidation: false }],
      downloadProviders: [{ provider: "fetch", enabled: true, timeoutMs: 30000 }],
      fullTextProviders: [
        { provider: "html_scraper", enabled: true, timeoutMs: 30000 },
      ],
      fullText: { enabled: true, fallbackToPdf: true },
      referenceProviders: [{ provider: "openalex", enabled: true }],
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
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
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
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

  it("attaches stored Bearer token and flags authRequired on 401", async () => {
    saveConnectionConfig({ serverUrl: "", authToken: "tok-123" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Authentication required" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(apiFetch("/api/settings")).rejects.toMatchObject({ status: 401 });
    const sentInit = fetchSpy.mock.calls[0]?.[1];
    const sentHeaders = new Headers(sentInit?.headers);
    expect(sentHeaders.get("Authorization")).toBe("Bearer tok-123");
    expect(useAuthStore.getState().authRequired).toBe(true);
  });
});
