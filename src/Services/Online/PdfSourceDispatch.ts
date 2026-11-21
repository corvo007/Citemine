import type { PdfSourceProviderConfig } from "@/Types/ProviderSettings";
import { getPdfSourceProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { getAllPdfUrls as getUnpaywallUrls } from "@/Providers/PdfSource/Unpaywall";
import { type Result, ok, fail } from "@/Lib/Result";
import { raceFirstSuccess } from "@/Lib/Concurrency/RaceFirstSuccess";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { classifyError, shortErrorDetail } from "@/Lib/Errors/ErrorClassifier";
import { log } from "@/Lib/Logger";
import { getPublisherByDoi } from "@/Lib/Paper/DoiPrefix";
import { isScopeMismatch } from "@/Lib/ProviderRouting/ProviderScope";
import { validateDoi } from "@/Lib/Paper/DoiQuality";
import { recordSourceResult, sortProvidersByScore } from "@/Lib/ProviderRouting/SourceScoring";
import { isArticlePdfCandidate } from "@/Lib/Acquisition/ArticlePdfUrl";

export interface ResolveAttempt {
  provider: string;
  success: boolean;
  error?: string;
  category?: string;
  durationMs: number;
}

export interface ResolvedPdf {
  url: string;
  provider: string;
  attempts?: ResolveAttempt[];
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
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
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
  const attempts: ResolveAttempt[] = [];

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

    const sp = traceOpts?.tracer?.startSpan(`resolve:${cfg.provider}`, {
      kind: "tool",
      pid: traceOpts.pid,
      tid: traceOpts.tid,
      attrs: { doi: paper.doi },
    });
    const t0 = Date.now();
    try {
      if (cfg.provider === "unpaywall") {
        const result = await tryUnpaywallMulti(cfg, paper.doi, validate, tried, signal, accept);
        const durationMs = Date.now() - t0;
        if (result.ok) {
          sp?.setAttr("resolved_url", result.data.slice(0, 100));
          attempts.push({ provider: cfg.provider, success: true, durationMs });
          recordSourceResult(cfg.provider, true, durationMs);
          return { url: result.data, provider: cfg.provider, attempts };
        }
        const cat = classifyError(result.error);
        sp?.setStatus("error");
        sp?.setAttr("error", shortErrorDetail(result.error, 100));
        sp?.setAttr("error.category", cat);
        attempts.push({
          provider: cfg.provider,
          success: false,
          error: shortErrorDetail(result.error, 100),
          category: cat,
          durationMs,
        });
        recordSourceResult(cfg.provider, false, durationMs);
        log.warn({ module: "PdfSource" }, `unpaywall: ${result.error.message}`);
      } else {
        const result = await tryProvider(cfg, paper.doi, validate, tried, signal, accept);
        const durationMs = Date.now() - t0;
        if (result.ok) {
          sp?.setAttr("resolved_url", result.data.slice(0, 100));
          attempts.push({ provider: cfg.provider, success: true, durationMs });
          recordSourceResult(cfg.provider, true, durationMs);
          return { url: result.data, provider: cfg.provider, attempts };
        }
        const cat = classifyError(result.error);
        sp?.setStatus("error");
        sp?.setAttr("error", shortErrorDetail(result.error, 100));
        sp?.setAttr("error.category", cat);
        attempts.push({
          provider: cfg.provider,
          success: false,
          error: shortErrorDetail(result.error, 100),
          category: cat,
          durationMs,
        });
        recordSourceResult(cfg.provider, false, durationMs);
        log.warn({ module: "PdfSource" }, `${cfg.provider}: ${result.error.message}`);
      }
    } catch (err) {
      sp?.setStatus("error");
      sp?.setAttr("error.category", classifyError(err));
      throw err;
    } finally {
      sp?.end();
    }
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
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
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

  const racePromises = active.map(async (cfg): Promise<RaceHit | null> => {
    const sp = traceOpts?.tracer?.startSpan(`resolve:${cfg.provider}`, {
      kind: "tool",
      pid: traceOpts.pid,
      tid: traceOpts.tid,
      attrs: { doi, mode: "race" },
    });
    const t0 = Date.now();
    try {
      let result: Result<string>;
      if (cfg.provider === "unpaywall") {
        result = await tryUnpaywallMulti(cfg, doi, validate, new Set(), linkedSignal);
      } else {
        result = await tryProvider(cfg, doi, validate, new Set(), linkedSignal);
      }
      const durationMs = Date.now() - t0;
      if (result.ok) {
        sp?.setAttr("resolved_url", result.data.slice(0, 100));
        sp?.end();
        recordSourceResult(cfg.provider, true, durationMs);
        return { url: result.data, provider: cfg.provider };
      }
      sp?.setStatus("error");
      sp?.setAttr("error", shortErrorDetail(result.error, 100));
      sp?.setAttr("error.category", classifyError(result.error));
      sp?.end();
      recordSourceResult(cfg.provider, false, durationMs);
      return null;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        sp?.setAttr("aborted", true);
        sp?.end();
        return null;
      }
      recordSourceResult(cfg.provider, false, Date.now() - t0);
      log.warn({ module: "PdfSource" }, `${cfg.provider} threw in race: ${(err as Error).message ?? err}`);
      sp?.setStatus("error");
      sp?.setAttr("error.category", classifyError(err));
      sp?.end();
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
    return { url: hit.url, provider: hit.provider };
  }

  traceOpts?.tracer?.event("race_failed", {
    pid: traceOpts.pid,
    tid: traceOpts.tid,
    attrs: { doi, raceMs, participants: active.length },
  });
  log.warn({ module: "PdfSource" }, `Race: all ${active.length} providers failed for DOI ${doi} (${raceMs}ms)`);
  return null;
}

// ─── Fallback mode (original serial implementation) ──────────────────────────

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
