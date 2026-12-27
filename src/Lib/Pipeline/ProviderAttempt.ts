/**
 * One provider attempt inside a cascade (download, PDF source, full text): span, timing, attempt record,
 * failure category and warning, written once. The loops stay with their callers — skip rules, permanent
 * failures and race mode differ per cascade; the bookkeeping around each try does not.
 */

import type { Result } from "@/Lib/Result";
import type { SpanHandle, SpanOpts, Tracer } from "@/Lib/Pipeline/Tracer";
import { classifyError, shortErrorDetail } from "@/Lib/Errors/ErrorClassifier";
import { log } from "@/Lib/Logger";
import { recordProviderAttempt } from "@/Lib/Telemetry/Telemetry";

export interface ProviderAttempt {
  provider: string;
  success: boolean;
  error?: string;
  /** Classified failure category (see Lib/Errors/ErrorClassifier) — set only on failures. */
  category?: string;
  durationMs: number;
}

export interface TraceOpts {
  tracer?: Tracer;
  pid?: number;
  tid?: number;
}

export interface AttemptOptions {
  provider: string;
  /** Which cascade this is, for the provider success counts telemetry sends. */
  stage: "pdf_source" | "download" | "full_text";
  /** Span name, e.g. `dl:fetch`, `resolve:unpaywall`. */
  span: string;
  /** Log module for the failure warning. */
  module: string;
  traceOpts?: TraceOpts;
  attrs?: SpanOpts["attrs"];
  /** Every attempt that ends (success, failure, or a non-abort throw) is appended here. */
  attempts?: ProviderAttempt[];
  /** Source scoring hook, called with the outcome of every attempt that ends. */
  record?: (success: boolean, durationMs: number) => void;
  /** Leave the failure warning to the caller (race mode, where losing is normal). */
  quiet?: boolean;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

/**
 * Run one provider attempt. A failed Result is returned as is; a thrown error is recorded and rethrown,
 * except that an abort only marks the span and is never counted against the provider.
 */
export async function attemptProvider<T>(
  opts: AttemptOptions,
  run: (span: SpanHandle | undefined) => Promise<Result<T>>,
): Promise<Result<T>> {
  const { traceOpts } = opts;
  const span = traceOpts?.tracer?.startSpan(opts.span, {
    kind: "tool",
    pid: traceOpts.pid,
    tid: traceOpts.tid,
    attrs: opts.attrs,
  });
  const t0 = Date.now();
  const fail = (err: unknown): void => {
    const durationMs = Date.now() - t0;
    const category = classifyError(err);
    const detail = shortErrorDetail(err, 100);
    span?.setStatus("error");
    span?.setAttr("error", detail);
    span?.setAttr("error.type", err instanceof Error ? err.constructor.name : typeof err);
    span?.setAttr("error.category", category);
    opts.attempts?.push({ provider: opts.provider, success: false, error: detail, category, durationMs });
    opts.record?.(false, durationMs);
    recordProviderAttempt(opts.stage, opts.provider, { ok: false, durationMs, error: err });
  };
  try {
    const result = await run(span);
    if (result.ok) {
      const durationMs = Date.now() - t0;
      span?.setAttr("success", true);
      opts.attempts?.push({ provider: opts.provider, success: true, durationMs });
      opts.record?.(true, durationMs);
      recordProviderAttempt(opts.stage, opts.provider, { ok: true, durationMs });
    } else if (isAbort(result.error)) {
      span?.setAttr("aborted", true);
    } else {
      fail(result.error);
      if (opts.quiet !== true) log.warn({ module: opts.module }, `${opts.provider} failed: ${result.error.message}`);
    }
    return result;
  } catch (err) {
    if (isAbort(err)) span?.setAttr("aborted", true);
    else fail(err);
    throw err;
  } finally {
    span?.end();
  }
}
