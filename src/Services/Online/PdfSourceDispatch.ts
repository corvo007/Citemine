import type { PdfSourceProviderConfig } from "@/Types/ProviderSettings";
import { getPdfSourceProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { getAllPdfUrls as getUnpaywallUrls } from "@/Providers/PdfSource/Unpaywall";
import { type Result, ok, fail } from "@/Lib/Result";
import { raceFirstSuccess } from "@/Lib/Concurrency/RaceFirstSuccess";
import { attemptProvider, type ProviderAttempt, type TraceOpts } from "@/Lib/Pipeline/ProviderAttempt";
import { log } from "@/Lib/Logger";
import { getPublisherByDoi } from "@/Lib/Paper/DoiPrefix";
import { isScopeMismatch } from "@/Lib/ProviderRouting/ProviderScope";
import { validateDoi } from "@/Lib/Paper/DoiQuality";
import { recordSourceResult, sortProvidersByScore } from "@/Lib/ProviderRouting/SourceScoring";
import { isArticlePdfCandidate } from "@/Lib/Acquisition/ArticlePdfUrl";

export interface ResolvedPdf {
  url: string;
  provider: string;
  attempts?: ProviderAttempt[];
}

type AcceptPdf = (candidate: ResolvedPdf) => Promise<boolean>;

/**
 * Resolve a paper to a downloadable PDF URL.
 *
 * Priority:
 *   1. Search-result direct URL (arXiv, OA links) — trusted without HEAD check
 *   2. DOI-based providers in config order (Sci-Hub, Unpaywall, etc.)
 *      - Unpaywall: tries ALL oa_locations (repository first), not just best
 *
 * Uses Result<T> internally — each provider returns Result, failures are logged
 * and the next provider is tried automatically.
 */
export async function resolvePdfUrl(
  paper: { pdfUrl: string | null; doi: string | null },
  providers: PdfSourceProviderConfig[],
  validate?: (url: string) => Promise<boolean>,
  signal?: AbortSignal,
  traceOpts?: TraceOpts,
  accept?: AcceptPdf,
): Promise<ResolvedPdf | null> {
  // 1. Direct URL from search results — trust it (browser can handle 403s that HEAD can't)
  if (paper.pdfUrl != null && paper.pdfUrl.length > 0 && isArticlePdfCandidate(paper.pdfUrl)) {
    const candidate = { url: paper.pdfUrl, provider: "direct" };
    if (accept == null || (await accept(candidate))) return candidate;
  }

  // 2. DOI-based providers
  if (paper.doi == null) return null;

  // Skip provider iteration entirely for malformed DOIs — every provider would
  // 404. low_confidence still falls through (some providers self-filter, others
  // may resolve via publisher-specific paths).
  const quality = validateDoi(paper.doi);
  if (quality === "invalid") {
    traceOpts?.tracer?.event("provider_skip", {
      pid: traceOpts.pid,
      tid: traceOpts.tid,
      attrs: { provider: "all", reason: "doi_invalid", doi: paper.doi.slice(0, 80) },
    });
    log.debug({ module: "PdfSource" }, `Skipping DOI providers — invalid DOI: ${paper.doi.slice(0, 80)}`);
    return null;
  }
  if (quality === "low_confidence") {
    traceOpts?.tracer?.event("provider_skip", {
      pid: traceOpts.pid,
      tid: traceOpts.tid,
      attrs: { provider: "all", reason: "doi_low_confidence", doi: paper.doi.slice(0, 80) },
    });
  }

  const active = sortProvidersByScore(providers.filter((p) => p.enabled));
  const tried = new Set<string>();
  const publisher = getPublisherByDoi(paper.doi);
  const attempts: ProviderAttempt[] = [];

  for (const cfg of active) {
    if (signal?.aborted === true) {
      const err = new Error("PdfSource dispatch aborted");
      err.name = "AbortError";
      throw err;
    }

    if (isScopeMismatch(cfg.provider, publisher)) {
      traceOpts?.tracer?.event("provider_skip", {
        pid: traceOpts.pid,
        tid: traceOpts.tid,
        attrs: {
          provider: cfg.provider,
          reason: "publisher_mismatch",
          doi_publisher: publisher,
          doi_prefix: paper.doi.split("/")[0] ?? "",
        },
      });
      continue;
    }

    const doi = paper.doi;
    const result = await attemptProvider(
      {
        provider: cfg.provider,
        span: `resolve:${cfg.provider}`,
        module: "PdfSource",
        traceOpts,
        attrs: { doi },
        attempts,
        record: (success, durationMs) => recordSourceResult(cfg.provider, success, durationMs),
      },
      async (span) => {
        const resolved = await resolveWith(cfg, doi, validate, tried, signal, accept);
        if (resolved.ok) span?.setAttr("resolved_url", resolved.data.slice(0, 100));
        return resolved;
      },
    );
    if (result.ok) return { url: result.data, provider: cfg.provider, attempts };
  }

  log.warn({ module: "PdfSource" }, `All providers exhausted for DOI ${paper.doi} — no PDF URL found`);
  return null;
}

// ─── Race mode ───────────────────────────────────────────────────────────────
//
// All enabled providers launch simultaneously. First successful URL wins,
// remaining in-flight requests are aborted. Publisher-aware tier grouping
// determines which providers participate (scope mismatch → skip, same as
// fallback mode).

/**
 * Race mode: resolve PDF URL by racing all enabled providers in parallel.
 * First provider to return a valid URL wins; remaining are aborted.
 */
export async function resolvePdfUrlRace(
  paper: { pdfUrl: string | null; doi: string | null },
  providers: PdfSourceProviderConfig[],
  validate?: (url: string) => Promise<boolean>,
  signal?: AbortSignal,
  traceOpts?: TraceOpts,
): Promise<ResolvedPdf | null> {
  if (paper.pdfUrl != null && paper.pdfUrl.length > 0 && isArticlePdfCandidate(paper.pdfUrl)) {
    return { url: paper.pdfUrl, provider: "direct" };
  }
  if (paper.doi == null) return null;

  const quality = validateDoi(paper.doi);
  if (quality === "invalid") {
    traceOpts?.tracer?.event("provider_skip", {
      pid: traceOpts.pid,
      tid: traceOpts.tid,
      attrs: { provider: "all", reason: "doi_invalid", doi: paper.doi.slice(0, 80) },
    });
    return null;
  }

  const publisher = getPublisherByDoi(paper.doi);
  const enabled = providers.filter((p) => p.enabled);
  const active: PdfSourceProviderConfig[] = [];
  for (const cfg of sortProvidersByScore(enabled)) {
    if (isScopeMismatch(cfg.provider, publisher)) {
      traceOpts?.tracer?.event("provider_skip", {
        pid: traceOpts.pid,
        tid: traceOpts.tid,
        attrs: {
          provider: cfg.provider,
          reason: "publisher_mismatch",
          doi_publisher: publisher,
          doi_prefix: paper.doi.split("/")[0] ?? "",
        },
      });
      continue;
    }
    active.push(cfg);
  }
  if (active.length === 0) return null;

  const raceController = new AbortController();
  const linkedSignal = signal != null ? AbortSignal.any([signal, raceController.signal]) : raceController.signal;

  const doi = paper.doi;
  const raceStart = Date.now();

  interface RaceHit {
    url: string;
    provider: string;
  }

  const attempts: ProviderAttempt[] = [];
  const racePromises = active.map(async (cfg): Promise<RaceHit | null> => {
    try {
      const result = await attemptProvider(
        {
          provider: cfg.provider,
          span: `resolve:${cfg.provider}`,
          module: "PdfSource",
          traceOpts,
          attrs: { doi, mode: "race" },
          attempts,
          record: (success, durationMs) => recordSourceResult(cfg.provider, success, durationMs),
          quiet: true,
        },
        async (span) => {
          const resolved = await resolveWith(cfg, doi, validate, new Set(), linkedSignal);
          if (resolved.ok) span?.setAttr("resolved_url", resolved.data.slice(0, 100));
          return resolved;
        },
      );
      return result.ok ? { url: result.data, provider: cfg.provider } : null;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return null;
      log.warn({ module: "PdfSource" }, `${cfg.provider} threw in race: ${(err as Error).message ?? err}`);
      return null;
    }
  });

  const hit = await raceFirstSuccess(racePromises);
  const raceMs = Date.now() - raceStart;
  raceController.abort();

  if (signal?.aborted === true) {
    const err = new Error("PdfSource race aborted");
    err.name = "AbortError";
    throw err;
  }

  if (hit != null) {
    traceOpts?.tracer?.event("race_resolved", {
      pid: traceOpts.pid,
      tid: traceOpts.tid,
      attrs: { doi, winner: hit.provider, url: hit.url.slice(0, 100), raceMs, participants: active.length },
    });
    log.info({ module: "PdfSource" }, `Race won by ${hit.provider} in ${raceMs}ms: ${hit.url.slice(0, 80)}`);
    return { url: hit.url, provider: hit.provider, attempts };
  }

  traceOpts?.tracer?.event("race_failed", {
    pid: traceOpts.pid,
    tid: traceOpts.tid,
    attrs: { doi, raceMs, participants: active.length },
  });
  log.warn({ module: "PdfSource" }, `Race: all ${active.length} providers failed for DOI ${doi} (${raceMs}ms)`);
  return null;
}

// ─── Single provider ─────────────────────────────────────────────────────────

/** Unpaywall lists several OA locations and is walked location by location; other sources give one URL. */
function resolveWith(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
  signal?: AbortSignal,
  accept?: AcceptPdf,
): Promise<Result<string>> {
  return config.provider === "unpaywall"
    ? tryUnpaywallMulti(config, doi, validate, tried, signal, accept)
    : tryProvider(config, doi, validate, tried, signal, accept);
}

/** Try a single provider, validate the URL if needed */
async function tryProvider(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
  signal?: AbortSignal,
  accept?: AcceptPdf,
): Promise<Result<string>> {
  try {
    const url = await getPdfSourceProvider(config.provider)(config, doi, signal);
    if (url == null || url.length === 0) return fail(new Error("returned null"));
    if (!isArticlePdfCandidate(url)) return fail(new Error("Supplementary asset or legacy PMC renderer excluded"));
    if (tried.has(url)) return fail(new Error(`duplicate URL: ${url.slice(0, 60)}`));
    tried.add(url);

    if (!config.skipHeadValidation && validate != null) {
      const valid = await validate(url);
      if (!valid) return fail(new Error(`URL failed HEAD validation: ${url.slice(0, 80)}`));
    }

    signal?.throwIfAborted();
    if (accept != null && !(await accept({ url, provider: config.provider })))
      return fail(new Error("Resolved PDF failed download validation"));
    return ok(url);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return fail(err instanceof Error ? err : new Error(String(err)));
  }
}

/** Try all Unpaywall locations sequentially (repository first) */
async function tryUnpaywallMulti(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
  signal?: AbortSignal,
  accept?: AcceptPdf,
): Promise<Result<string>> {
  if (config.provider !== "unpaywall") return fail(new Error("not unpaywall"));
  signal?.throwIfAborted();
  try {
    const urls = (await getUnpaywallUrls(doi, config.email, signal, config.timeoutMs)).filter(isArticlePdfCandidate);
    signal?.throwIfAborted();
    if (urls.length === 0) return fail(new Error("no OA locations found"));

    const untried = urls.filter((u) => !tried.has(u));
    for (const u of untried) tried.add(u);

    if (accept != null) {
      for (const url of untried) {
        signal?.throwIfAborted();
        if (!config.skipHeadValidation && validate != null && !(await validate(url))) continue;
        if (await accept({ url, provider: config.provider })) return ok(url);
      }
      return fail(new Error("All Unpaywall locations failed download validation"));
    }

    if (config.skipHeadValidation || validate == null) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      if (untried.length > 0) return ok(untried[0]!);
      return fail(new Error("no untried Unpaywall locations"));
    }

    // Parallel HEAD validation — take first valid result
    const checks = await Promise.all(
      untried.map(async (url) => {
        try {
          const valid = await validate(url);
          return { url, valid };
        } catch {
          return { url, valid: false };
        }
      }),
    );
    const first = checks.find((c) => c.valid);
    if (first != null) return ok(first.url);

    const failedUrls = checks.map((c) => c.url.slice(0, 60)).join(", ");
    return fail(new Error(`all ${untried.length} Unpaywall locations failed HEAD: ${failedUrls}`));
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return fail(err instanceof Error ? err : new Error(String(err)));
  }
}
