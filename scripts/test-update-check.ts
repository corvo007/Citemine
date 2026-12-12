import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { compareSemver, checkForDaemonUpdate, resetUpdateCheckCache } from "@/Lib/Server/UpdateCheck";
import type { http } from "@/Lib/HttpClient";

function mockFetcher(impl: Parameters<typeof http.fetch> extends unknown[] ? (url: string) => Promise<Response> : never): typeof http.fetch {
  return (async (url: string) => impl(url)) as unknown as typeof http.fetch;
}

describe("compareSemver", () => {
  it("compares standard major/minor/patch versions", () => {
    assert.equal(compareSemver("0.2.0", "0.1.0"), 1);
    assert.equal(compareSemver("v0.2.0", "0.2.0"), 0);
    assert.equal(compareSemver("0.10.0", "0.2.0"), 1);
    assert.equal(compareSemver("0.1.0", "0.1.1"), -1);
    assert.equal(compareSemver("1.0.0+build.123", "1.0.0"), 0);
  });

  it("compares prerelease tags according to SemVer precedence", () => {
    assert.equal(compareSemver("0.2.0", "0.2.0-rc.1"), 1);
    assert.equal(compareSemver("0.2.0-rc.1", "0.2.0"), -1);
    assert.equal(compareSemver("0.2.0-rc.2", "0.2.0-rc.1"), 1);
    assert.equal(compareSemver("0.2.0-rc.10", "0.2.0-rc.2"), 1);
    assert.equal(compareSemver("0.2.0-rc.1", "0.1.0"), 1);
  });

  it("returns null for invalid strings", () => {
    assert.equal(compareSemver("latest", "0.1.0"), null);
    assert.equal(compareSemver("0.1", "0.1.0"), null);
  });
});

describe("checkForDaemonUpdate", () => {
  beforeEach(() => {
    resetUpdateCheckCache();
  });

  it("reports available update and caches successful result until forced", async () => {
    let calls = 0;
    const fetcher = mockFetcher(async () => {
      calls++;
      return new Response(
        JSON.stringify({
          tag_name: "v0.3.0",
          html_url: "https://github.com/corvo007/Citemine/releases/tag/v0.3.0",
          published_at: "2026-12-11T00:00:00Z",
          draft: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const first = await checkForDaemonUpdate({
      currentVersion: "0.1.0",
      deploymentKind: "docker",
      fetcher,
      now: () => 1_700_000_000_000,
    });
    assert.equal(first.hasUpdate, true);
    assert.equal(first.latestVersion, "0.3.0");
    assert.equal(first.deploymentKind, "docker");
    assert.equal(first.releaseUrl, "https://github.com/corvo007/Citemine/releases/tag/v0.3.0");
    assert.equal(first.error, null);
    assert.equal(calls, 1);

    const cached = await checkForDaemonUpdate({
      currentVersion: "0.1.0",
      deploymentKind: "docker",
      fetcher,
      now: () => 1_700_000_060_000,
    });
    assert.equal(cached.latestVersion, "0.3.0");
    assert.equal(calls, 1);

    const forced = await checkForDaemonUpdate({
      force: true,
      currentVersion: "0.1.0",
      deploymentKind: "docker",
      fetcher,
      now: () => 1_700_000_060_000,
    });
    assert.equal(forced.latestVersion, "0.3.0");
    assert.equal(calls, 2);
  });

  it("treats 404 (no published release yet) as no update without error", async () => {
    const fetcher = mockFetcher(async () => new Response("Not Found", { status: 404 }));
    const result = await checkForDaemonUpdate({ currentVersion: "0.1.0", fetcher });
    assert.equal(result.hasUpdate, false);
    assert.equal(result.latestVersion, null);
    assert.equal(result.error, null);
    assert.equal(result.releaseUrl, "https://github.com/corvo007/Citemine/releases");
  });

  it("reports up-to-date when current version matches latest", async () => {
    const fetcher = mockFetcher(
      async () =>
        new Response(JSON.stringify({ tag_name: "v0.1.0", html_url: "https://github.com/corvo007/Citemine/releases/tag/v0.1.0" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const result = await checkForDaemonUpdate({ currentVersion: "0.1.0", fetcher });
    assert.equal(result.hasUpdate, false);
    assert.equal(result.latestVersion, "0.1.0");
    assert.equal(result.error, null);
  });

  it("returns error field on network failure without throwing or caching", async () => {
    let calls = 0;
    const fetcher = mockFetcher(async () => {
      calls++;
      throw new Error("ECONNRESET");
    });
    const first = await checkForDaemonUpdate({ currentVersion: "0.1.0", fetcher });
    assert.equal(first.hasUpdate, false);
    assert.equal(first.latestVersion, null);
    assert.match(first.error ?? "", /ECONNRESET/);

    await checkForDaemonUpdate({ currentVersion: "0.1.0", fetcher });
    assert.equal(calls, 2);
  });

  it("rethrows AbortError when caller signal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = mockFetcher(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    await assert.rejects(
      () => checkForDaemonUpdate({ currentVersion: "0.1.0", signal: controller.signal, fetcher }),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
  });
});
