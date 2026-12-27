import type { PdfSourceProviderConfig } from "@/Types/ProviderSettings";
import { findPdfSourceProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { type Result, ok, fail, safeAwait } from "@/Lib/Result";
import { raceFirstSuccess } from "@/Lib/Concurrency/RaceFirstSuccess";
import { attemptProvider, type ProviderAttempt, type TraceOpts } from "@/Lib/Pipeline/ProviderAttempt";
import { log } from "@/Lib/Logger";
import { getPublisherByDoi } from "@/Lib/Paper/DoiPrefix";
import { isScopeMismatch } from "@/Lib/ProviderRouting/ProviderScope";
import { validateDoi } from "@/Lib/Paper/DoiQuality";
import {
  getSourceScoreGeneration,
  recordSourceResult,
  sortProvidersByScore,
} from "@/Lib/ProviderRouting/SourceScoring";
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

  const active = sortProvidersByScore(
    providers.filter((p) => {
      if (!p.enabled) return false;
      if (findPdfSourceProvider(p.provider) == null) {
        traceOpts?.tracer?.event("provider_skip", {
          pid: traceOpts.pid,
          tid: traceOpts.tid,
          attrs: { provider: p.provider, reason: "plugin_unloaded" },
        });
        log.warn({ module: "PdfSource" }, `Skipping unloaded PDF source provider "${p.provider}"`);
        return false;
      }
      return true;
    }),
  );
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
    const scoreGen = getSourceScoreGeneration(cfg.provider);
    const result = await attemptProvider(
      {
        provider: cfg.provider,
        stage: "pdf_source",
        span: `resolve:${cfg.provider}`,
        module: "PdfSource",
        traceOpts,
        attrs: { doi },
        attempts,
        record: (success, durationMs) => recordSourceResult(cfg.provider, success, durationMs, scoreGen),
      },
      async (span) => {
        const resolved = await tryProvider(cfg, doi, validate, tried, signal, accept);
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
  const enabled = providers.filter((p) => {
    if (!p.enabled) return false;
    if (findPdfSourceProvider(p.provider) == null) {
      traceOpts?.tracer?.event("provider_skip", {
        pid: traceOpts.pid,
        tid: traceOpts.tid,
        attrs: { provider: p.provider, reason: "plugin_unloaded" },
      });
      log.warn({ module: "PdfSource" }, `Skipping unloaded PDF source provider "${p.provider}"`);
      return false;
    }
    return true;
  });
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
    const scoreGen = getSourceScoreGeneration(cfg.provider);
    try {
      const result = await attemptProvider(
        {
          provider: cfg.provider,
          stage: "pdf_source",
          span: `resolve:${cfg.provider}`,
          module: "PdfSource",
          traceOpts,
          attrs: { doi, mode: "race" },
          attempts,
          record: (success, durationMs) => recordSourceResult(cfg.provider, success, durationMs, scoreGen),
          quiet: true,
        },
        async (span) => {
          const resolved = await tryProvider(cfg, doi, validate, new Set(), linkedSignal);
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

/**
 * One source's candidate URLs (best first), each tried once across the whole resolution. With `accept`
 * (the download itself) candidates are tried in turn; otherwise the first that passes HEAD wins, all
 * checked at once.
 */
async function tryProvider(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
  signal?: AbortSignal,
  accept?: AcceptPdf,
): Promise<Result<string>> {
  try {
    return await candidatesFrom(config, doi, validate, tried, signal, accept);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return fail(err instanceof Error ? err : new Error(String(err)));
  }
}

async function candidatesFrom(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
  signal?: AbortSignal,
  accept?: AcceptPdf,
): Promise<Result<string>> {
  const resolveFn = findPdfSourceProvider(config.provider);
  if (resolveFn == null) return fail(new Error(`PDF source provider "${config.provider}" was unloaded`));
  const urls = await resolveFn(config, doi, signal);
  signal?.throwIfAborted();
  const articles = urls.filter(isArticlePdfCandidate);
  if (articles.length === 0)
    return fail(new Error(urls.length > 0 ? "Supplementary asset or legacy PMC renderer excluded" : "no PDF URL"));
  const untried = articles.filter((url) => !tried.has(url));
  for (const url of untried) tried.add(url);
  if (untried.length === 0) return fail(new Error(`duplicate URL: ${articles[0]?.slice(0, 60) ?? ""}`));

  const check = !config.skipHeadValidation && validate != null ? validate : null;
  if (accept != null) {
    for (const url of untried) {
      signal?.throwIfAborted();
      if (check != null && !(await check(url))) continue;
      if (await accept({ url, provider: config.provider })) return ok(url);
    }
    return fail(new Error(`${untried.length} candidate(s) failed download validation`));
  }
  const first = untried[0];
  if (check == null && first != null) return ok(first);
  const checks = await Promise.all(
    untried.map(async (url) => ({ url, head: await safeAwait(check?.(url) ?? Promise.resolve(true)) })),
  );
  signal?.throwIfAborted();
  const passed = checks.find((c) => c.head.ok && c.head.data);
  if (passed != null) return ok(passed.url);
  return fail(
    new Error(`${untried.length} candidate(s) failed HEAD: ${untried.map((u) => u.slice(0, 60)).join(", ")}`),
  );
}
