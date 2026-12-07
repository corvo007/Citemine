import { Impit } from "impit";
import { z } from "zod";
import { getActiveGlobalProxyUrl, hasCustomNodeCaBundle, http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";

const CHROME_RELEASES = "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json";
const PROFILE_TTL_MS = 6 * 60 * 60_000;
const FAILURE_TTL_MS = 5 * 60_000;
const REFRESH_COOLDOWN_MS = 60_000;
const releaseSchema = z.object({
  channels: z.object({ Stable: z.object({ version: z.string().regex(/^\d+\.\d+\.\d+\.\d+$/u) }) }),
});

export interface S2BrowserProfile {
  major: string;
  userAgent: string;
  clientHints: string;
}

interface ProfileOptions {
  proxyUrl?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

function makeProfile(major: string): S2BrowserProfile {
  return {
    major,
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
      `AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    clientHints: `"Google Chrome";v="${major}", "Chromium";v="${major}", "Not(A:Brand";v="24"`,
  };
}

// Verified on 2026-10-24; used only if the public release feed is unavailable.
let profile = makeProfile("156");
let nextCheckAt = 0;
let lastAttemptAt = 0;
let pending: Promise<S2BrowserProfile> | undefined;

async function refreshProfile(options: ProfileOptions): Promise<S2BrowserProfile> {
  lastAttemptAt = Date.now();
  try {
    // The feed contains public release metadata only. Share this bounded lookup
    // across searches without tying its lifetime to any one caller's cancellation.
    const timeout = Math.min(options.timeoutMs, 3000);
    const effectiveProxy = options.proxyUrl ?? getActiveGlobalProxyUrl(CHROME_RELEASES);
    const response =
      hasCustomNodeCaBundle() && options.proxyUrl == null
        ? await http.fetch(CHROME_RELEASES, { timeout })
        : await new Impit({ proxyUrl: effectiveProxy, timeout }).fetch(CHROME_RELEASES);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Chrome release feed: HTTP ${response.status}`);
    }
    const release = releaseSchema.parse(await response.json());
    const version = release.channels.Stable.version;
    const major = version.slice(0, version.indexOf("."));
    if (major !== profile.major) {
      log.info({ module: "S2Internal" }, `Refreshing browser profile: Chrome/${profile.major} → Chrome/${major}`);
    }
    profile = makeProfile(major);
    nextCheckAt = Date.now() + PROFILE_TTL_MS;
  } catch (error) {
    nextCheckAt = Date.now() + FAILURE_TTL_MS;
    log.warn({ module: "S2Internal" }, `Chrome version refresh failed; retaining Chrome/${profile.major}: ${error}`);
  }
  return profile;
}

/** Refresh release metadata, never cookies or tokens. Each search owns its WAF session. */
export async function getS2BrowserProfile(options: ProfileOptions, force = false): Promise<S2BrowserProfile> {
  options.signal?.throwIfAborted();
  const now = Date.now();
  if (pending == null && (now >= nextCheckAt || (force && now - lastAttemptAt >= REFRESH_COOLDOWN_MS))) {
    pending = refreshProfile(options).finally(() => {
      pending = undefined;
    });
  }
  if (pending == null) return profile;
  const signal = options.signal;
  if (signal == null) return pending;
  let onAbort = (): void => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([pending, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
