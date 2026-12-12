import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";
import { isRunningInContainer } from "@/Lib/Paths";
import { RELEASES_URL, REPOSITORY_NAME, REPOSITORY_OWNER } from "@/Lib/Server/About";
import { CITEMINE_VERSION } from "@/Lib/Server/Version";
import { daemonUpdateCheckSchema, type DaemonUpdateCheck, type DaemonUpdateDeploymentKind } from "@/Types/Daemon";

const GITHUB_LATEST_RELEASE_URL = `https://api.github.com/repos/${REPOSITORY_OWNER}/${REPOSITORY_NAME}/releases/latest`;
const CACHE_TTL_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

const githubReleaseResponseSchema = z
  .object({
    tag_name: z.string().min(1),
    html_url: z.string().url().optional(),
    published_at: z.string().nullable().optional(),
    prerelease: z.boolean().optional(),
    draft: z.boolean().optional(),
  })
  .passthrough();

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseSemver(raw: string): ParsedSemver | null {
  const trimmed = raw.trim().replace(/^[vV]/, "");
  const withoutBuild = trimmed.split("+")[0] ?? "";
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(withoutBuild);
  if (match == null) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null;
  const prerelease = match[4] != null && match[4].length > 0 ? match[4].split(".") : [];
  return { major, minor, patch, prerelease };
}

/**
 * Compares two SemVer strings (`a` vs `b`).
 * Returns `1` if `a > b`, `-1` if `a < b`, `0` if equal, or `null` if either string is not valid SemVer.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa == null || pb == null) return null;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    const segA = aPre[i];
    const segB = bPre[i];
    if (segA == null) return -1;
    if (segB == null) return 1;
    const aNum = /^\d+$/.test(segA);
    const bNum = /^\d+$/.test(segB);
    if (aNum && bNum) {
      const diff = Number(segA) - Number(segB);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (segA !== segB) {
      return segA > segB ? 1 : -1;
    }
  }
  return 0;
}

function normalizeVersionTag(tag: string): string {
  return tag.trim().replace(/^[vV]/, "");
}

function detectDeploymentKind(): DaemonUpdateDeploymentKind {
  if (isRunningInContainer()) return "docker";
  if (
    (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) ||
    (typeof __CITEMINE_RELEASE__ !== "undefined" && __CITEMINE_RELEASE__)
  ) {
    return "desktop_or_sea";
  }
  return "dev";
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

interface UpdateCheckCacheEntry {
  result: DaemonUpdateCheck;
  expiresAt: number;
}

let cachedEntry: UpdateCheckCacheEntry | null = null;

/** Clears the in-memory update-check cache (used by tests). */
export function resetUpdateCheckCache(): void {
  cachedEntry = null;
}

export interface CheckDaemonUpdateOptions {
  force?: boolean;
  signal?: AbortSignal;
  fetcher?: typeof http.fetch;
  currentVersion?: string;
  deploymentKind?: DaemonUpdateDeploymentKind;
  now?: () => number;
}

/**
 * Checks GitHub Releases for a newer CiteMine version without downloading or applying updates.
 * Caches successful checks in memory for 30 minutes unless `force: true` is passed.
 */
export async function checkForDaemonUpdate(options: CheckDaemonUpdateOptions = {}): Promise<DaemonUpdateCheck> {
  const nowFn = options.now ?? (() => Date.now());
  const nowMs = nowFn();
  if (options.force !== true && cachedEntry != null && cachedEntry.expiresAt > nowMs) {
    return cachedEntry.result;
  }

  const currentVersion = options.currentVersion ?? CITEMINE_VERSION;
  const deploymentKind = options.deploymentKind ?? detectDeploymentKind();
  const fetcher = options.fetcher ?? http.fetch;
  const checkedAt = new Date(nowMs).toISOString();

  try {
    const response = await fetcher(GITHUB_LATEST_RELEASE_URL, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      timeout: REQUEST_TIMEOUT_MS,
      signal: options.signal,
    });

    if (response.status === 404) {
      const result = daemonUpdateCheckSchema.parse({
        currentVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseUrl: RELEASES_URL,
        releaseNotesUrl: null,
        publishedAt: null,
        deploymentKind,
        checkedAt,
        error: null,
      });
      cachedEntry = { result, expiresAt: nowMs + CACHE_TTL_MS };
      return result;
    }

    if (!response.ok) {
      const message = `GitHub API returned HTTP ${response.status}`;
      log.warn({ module: "UpdateCheck", status: response.status }, message);
      return daemonUpdateCheckSchema.parse({
        currentVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseUrl: RELEASES_URL,
        releaseNotesUrl: null,
        publishedAt: null,
        deploymentKind,
        checkedAt,
        error: message,
      });
    }

    const parsed = githubReleaseResponseSchema.safeParse(await response.json());
    if (!parsed.success || parsed.data.draft === true) {
      const message = "Unexpected GitHub release payload";
      log.warn({ module: "UpdateCheck" }, message);
      return daemonUpdateCheckSchema.parse({
        currentVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseUrl: RELEASES_URL,
        releaseNotesUrl: null,
        publishedAt: null,
        deploymentKind,
        checkedAt,
        error: message,
      });
    }

    const latestVersion = normalizeVersionTag(parsed.data.tag_name);
    const cmp = compareSemver(latestVersion, currentVersion);
    const hasUpdate = cmp != null && cmp > 0;
    const releaseNotesUrl = parsed.data.html_url ?? null;

    const result = daemonUpdateCheckSchema.parse({
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseUrl: releaseNotesUrl ?? RELEASES_URL,
      releaseNotesUrl,
      publishedAt: parsed.data.published_at ?? null,
      deploymentKind,
      checkedAt,
      error: null,
    });
    cachedEntry = { result, expiresAt: nowMs + CACHE_TTL_MS };
    return result;
  } catch (err) {
    if (options.signal?.aborted === true && isAbortError(err)) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ module: "UpdateCheck", err }, `Update check failed: ${message}`);
    return daemonUpdateCheckSchema.parse({
      currentVersion,
      latestVersion: null,
      hasUpdate: false,
      releaseUrl: RELEASES_URL,
      releaseNotesUrl: null,
      publishedAt: null,
      deploymentKind,
      checkedAt,
      error: message,
    });
  }
}
