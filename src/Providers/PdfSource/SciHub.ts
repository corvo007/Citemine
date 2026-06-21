import { http } from "@/Lib/HttpClient";
import { querySelectorAttr } from "@/Lib/HtmlParser";
import { BoundedMap } from "@/Lib/BoundedMap";
import { raceFirstSuccess } from "@/Lib/RaceFirstSuccess";
import type { PdfSourceAdapter } from "./types";
import { log } from "@/Lib/Logger";
import { getSourceScore, recordSourceResult } from "@/Lib/SourceScoring";

/**
 * Active mirrors as of 2026-06-21 probe. Layout intentionally splits two
 * fronting infras to spread single-point-of-failure risk:
 *   - DDG fronts (sci-hub.ru/.se/.box) all 302 to sci-hub.jp; first request
 *     receives DDG cookies without a JS challenge, and the shared cookie jar
 *     reuses them across calls to lower challenge-trigger probability.
 *   - CF fronts (sci-hub.ee/.ren/.vg) serve real Sci-Hub HTML directly with no
 *     CF challenge in the "easy tier" (matches scihub-cli mirror config).
 *   - SciBban (sci.bban.top) is a Sci-Hub PDF relay verified by scansci-pdf.
 * sci-hub.mk dropped (CiteMine historical failure rate too high).
 */
const FALLBACK_MIRRORS = [
  "https://sci-hub.ru",
  "https://sci-hub.se",
  "https://sci-hub.box",
  "https://sci-hub.ee",
  "https://sci-hub.ren",
  "https://sci-hub.vg",
  "https://sci.bban.top",
];

// ─── Cooldown state (module-level, ephemeral across daemon restarts) ───
//
// Two-tier: per-mirror cooldown isolates a single bad mirror without taking
// the whole provider offline; global cooldown with exponential backoff kicks
// in when every mirror failed in one sweep (network outage / DDG escalation).
// Either tier short-circuits the dispatch loop without making HTTP calls.

const PER_MIRROR_COOLDOWN_MS = 60_000;
const GLOBAL_COOLDOWN_BASE_MS = 300_000;
const GLOBAL_COOLDOWN_MAX_MS = 1_800_000;

const perMirrorCooldownUntil = new Map<string, number>();
let globalCooldownUntil = 0;
let globalFailureCount = 0;

function isMirrorOnCooldown(mirror: string, now: number): boolean {
  const until = perMirrorCooldownUntil.get(mirror);
  return until != null && now < until;
}

function recordMirrorBlocked(mirror: string, now: number): void {
  perMirrorCooldownUntil.set(mirror, now + PER_MIRROR_COOLDOWN_MS);
}

function recordAllMirrorsFailed(now: number): void {
  const ms = Math.min(GLOBAL_COOLDOWN_BASE_MS * 2 ** globalFailureCount, GLOBAL_COOLDOWN_MAX_MS);
  globalCooldownUntil = now + ms;
  globalFailureCount++;
  log.warn(
    { module: "SciHub" },
    `All mirrors failed — global cooldown ${Math.round(ms / 1000)}s (failure count=${globalFailureCount})`,
  );
}

function recordSuccess(): void {
  globalFailureCount = 0;
  globalCooldownUntil = 0;
}

// Per-DOI result memo — avoids re-walking all mirrors for a DOI already resolved (or not_found) in this session.
const doiResultCache = new BoundedMap<string, string | null>(500);

export const adapter: PdfSourceAdapter<"scihub"> = {
  resolve(config, doi, signal) {
    return getScihubPdfUrl(doi, config.mirror, signal);
  },
};

/**
 * Resolve a DOI to a direct PDF URL via Sci-Hub.
 *
 * Strategy: race top 3 mirrors simultaneously (sorted by EMA score), first
 * success wins, remaining aborted. Mirrors on cooldown are excluded from the
 * race pool. If all racing mirrors fail, records global exponential backoff.
 */
export async function getScihubPdfUrl(doi: string, mirror: string, signal?: AbortSignal): Promise<string | null> {
  if (shouldSkipDoi(doi)) {
    log.debug({ module: "SciHub" }, `Skipping low-value DOI: ${doi}`);
    return null;
  }
  const cached = doiResultCache.get(doi);
  if (cached !== undefined) {
    log.debug({ module: "SciHub" }, `DOI result cache ${cached != null ? "hit" : "negative"}: ${doi}`);
    return cached;
  }

  const now = Date.now();
  if (now < globalCooldownUntil) {
    log.debug(
      { module: "SciHub" },
      `Global cooldown active for ${Math.round((globalCooldownUntil - now) / 1000)}s — skipping`,
    );
    return null;
  }

  // Build candidate pool: configured mirror first, then fallbacks, excluding cooldown
  const allMirrors = [mirror, ...FALLBACK_MIRRORS.filter((m) => m !== mirror)];
  const available = allMirrors.filter((m) => !isMirrorOnCooldown(m, now));

  if (available.length === 0) {
    log.debug({ module: "SciHub" }, "All mirrors on cooldown");
    doiResultCache.set(doi, null);
    return null;
  }

  // Sort by EMA score (best first) and take top 3 for parallel race
  const ranked = available.sort((a, b) => getSourceScore(`scihub:${b}`) - getSourceScore(`scihub:${a}`));
  const racePool = ranked.slice(0, 3);

  log.debug({ module: "SciHub" }, `Racing ${racePool.length} mirrors for ${doi}`);

  // Race: first success wins, AbortController cancels the rest
  const raceController = new AbortController();
  const linkedSignal = signal != null ? AbortSignal.any([signal, raceController.signal]) : raceController.signal;

  const racePromises = racePool.map(async (m): Promise<{ mirror: string; url: string } | null> => {
    const t0 = Date.now();
    const outcome = await tryMirror(doi, m, linkedSignal);
    const durationMs = Date.now() - t0;
    if (outcome.kind === "success") {
      recordSourceResult(`scihub:${m}`, true, durationMs);
      return { mirror: m, url: outcome.url };
    }
    if (outcome.kind === "blocked") {
      recordMirrorBlocked(m, Date.now());
      recordSourceResult(`scihub:${m}`, false, durationMs);
    }
    // "not_found" — mirror alive but DOI not available; don't penalize score
    return null;
  });

  const result = await raceFirstSuccess(racePromises);
  raceController.abort();

  // C2: propagate abort after race resolves
  if (signal?.aborted === true) {
    const err = new Error("SciHub resolve aborted");
    err.name = "AbortError";
    throw err;
  }

  if (result != null) {
    recordSuccess();
    doiResultCache.set(doi, result.url);
    return result.url;
  }

  // All mirrors failed
  recordAllMirrorsFailed(Date.now());
  doiResultCache.set(doi, null);
  return null;
}

/**
 * Skip DOIs that SciHub specifically doesn't mirror.
 * Generic format / quality checks are in Lib/DoiQuality.ts (called by PdfSourceDispatch
 * before any provider), so this only contains SciHub-specific coverage knowledge.
 */
function shouldSkipDoi(doi: string): boolean {
  const lower = doi.toLowerCase();

  // Preprint servers — already OA, SciHub doesn't mirror them
  if (lower.startsWith("10.26434/")) return true; // chemRxiv
  if (lower.startsWith("10.1101/")) return true; // bioRxiv/medRxiv
  if (lower.startsWith("10.48550/")) return true; // arXiv
  if (lower.startsWith("10.21203/")) return true; // Research Square
  if (lower.startsWith("10.31219/")) return true; // Research Square (alt prefix)
  if (lower.startsWith("10.20944/")) return true; // Preprints.org

  // Conference abstracts — very short, SciHub rarely has them
  if (lower.includes("supplement") || lower.includes("abstract") || lower.includes("meeting")) return true;

  return false;
}

type MirrorOutcome =
  | { kind: "success"; url: string }
  | { kind: "not_found" } // mirror reachable but doesn't have this DOI / empty page
  | { kind: "blocked"; reason: string }; // mirror unreachable / 5xx / blocked → record cooldown

async function tryMirror(doi: string, mirror: string, signal?: AbortSignal): Promise<MirrorOutcome> {
  try {
    const pageUrl = `${mirror.replace(/\/+$/, "")}/${doi}`;
    const response = await http.fetch(pageUrl, { redirect: "follow", timeout: 10_000, signal: signal ?? undefined });

    if (response.status === 404) return { kind: "not_found" };
    if (!response.ok) {
      return { kind: "blocked", reason: `${response.status} ${response.statusText}` };
    }

    const html = await response.text();
    if (html.length < 500) return { kind: "not_found" };
    const url = extractPdfUrl(html, mirror, response.url);
    return url != null ? { kind: "success", url } : { kind: "not_found" };
  } catch (err) {
    // AbortError must propagate — don't penalize a healthy mirror for user cancellation
    if (err instanceof Error && err.name === "AbortError") throw err;
    const reason = err instanceof Error ? err.message : String(err);
    log.debug({ module: "SciHub" }, `${mirror} failed for ${doi}: ${reason}`);
    return { kind: "blocked", reason };
  }
}

/** Extract the direct PDF URL from Sci-Hub HTML */
function extractPdfUrl(html: string, mirror: string, pageUrl: string): string | null {
  const src =
    querySelectorAttr(html, "iframe#pdf", "src") ??
    querySelectorAttr(html, 'iframe[src*=".pdf"]', "src") ??
    querySelectorAttr(html, 'embed[type="application/pdf"]', "src") ??
    querySelectorAttr(html, 'meta[name="citation_pdf_url"]', "content");
  if (src != null) return normalizeUrl(src, mirror, pageUrl);

  const linkMatch = html.match(/<a[^>]+href=["']([^"']*\.pdf[^"']*)["']/i);
  if (linkMatch?.[1] != null) return normalizeUrl(linkMatch[1], mirror, pageUrl);

  const buttonMatch = html.match(/location\.href\s*=\s*['"]([^'"]*\.pdf[^'"]*)['"]/i);
  if (buttonMatch?.[1] != null) return normalizeUrl(buttonMatch[1], mirror, pageUrl);

  return null;
}

/** Resolve protocol-relative and relative URLs */
function normalizeUrl(raw: string, mirror: string, pageUrl: string): string {
  if (raw.startsWith("//")) return `https:${raw}`;
  if (raw.startsWith("/")) {
    try {
      return `${new URL(pageUrl).origin}${raw}`;
    } catch {
      return `${new URL(mirror).origin}${raw}`;
    }
  }
  if (raw.startsWith("http")) return raw;
  return `${mirror.replace(/\/+$/, "")}/${raw}`;
}
