import type { PdfSourceProviderConfig } from "@/Types/Settings";
import { getPdfSourceProvider } from "@/Lib/ProviderRegistry";
import { getAllPdfUrls as getUnpaywallUrls } from "@/Providers/PdfSource/Unpaywall";
import { type Result, ok, fail } from "@/Lib/Result";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { classifyError, shortErrorDetail } from "@/Lib/ErrorClassifier";
import { log } from "@/Lib/Logger";
import { getPublisherByDoi } from "@/Lib/DoiPrefix";
import { isScopeMismatch } from "@/Lib/ProviderScope";
import { validateDoi } from "@/Lib/DoiQuality";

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
): Promise<string | null> {
  // 1. Direct URL from search results — trust it (browser can handle 403s that HEAD can't)
  if (paper.pdfUrl != null && paper.pdfUrl.length > 0) {
    return paper.pdfUrl;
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

  const active = providers.filter((p) => p.enabled);
  const tried = new Set<string>();
  const publisher = getPublisherByDoi(paper.doi);

  for (const cfg of active) {
    if (signal?.aborted === true) throw new Error("AbortError: PdfSource dispatch aborted");

    // Skip publisher-specific providers that can't handle this DOI's publisher.
    // Universal providers and unknown-scope providers are never skipped.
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
    try {
      if (cfg.provider === "unpaywall") {
        const result = await tryUnpaywallMulti(cfg, paper.doi, validate, tried);
        if (result.ok) {
          sp?.setAttr("resolved_url", result.data.slice(0, 100));
          return result.data;
        }
        sp?.setStatus("error");
        sp?.setAttr("error", shortErrorDetail(result.error, 100));
        sp?.setAttr("error.category", classifyError(result.error));
        log.warn({ module: "PdfSource" }, `unpaywall: ${result.error.message}`);
      } else {
        const result = await tryProvider(cfg, paper.doi, validate, tried, signal);
        if (result.ok) {
          sp?.setAttr("resolved_url", result.data.slice(0, 100));
          return result.data;
        }
        sp?.setStatus("error");
        sp?.setAttr("error", shortErrorDetail(result.error, 100));
        sp?.setAttr("error.category", classifyError(result.error));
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

/** Try a single provider, validate the URL if needed */
async function tryProvider(
  config: PdfSourceProviderConfig,
  doi: string,
  validate: ((url: string) => Promise<boolean>) | undefined,
  tried: Set<string>,
  signal?: AbortSignal,
): Promise<Result<string>> {
  try {
    const url = await getPdfSourceProvider(config.provider)(config, doi, signal);
    if (url == null || url.length === 0) return fail(new Error("returned null"));
    if (tried.has(url)) return fail(new Error(`duplicate URL: ${url.slice(0, 60)}`));
    tried.add(url);

    if (!config.skipHeadValidation && validate != null) {
      const valid = await validate(url);
      if (!valid) return fail(new Error(`URL failed HEAD validation: ${url.slice(0, 80)}`));
    }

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
): Promise<Result<string>> {
  if (config.provider !== "unpaywall") return fail(new Error("not unpaywall"));
  try {
    const urls = await getUnpaywallUrls(doi, config.email);
    if (urls.length === 0) return fail(new Error("no OA locations found"));

    const untried = urls.filter((u) => !tried.has(u));
    for (const u of untried) tried.add(u);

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
