/**
 * Unauthenticated network connectivity probing (`targets: ["network"]`) and live unpersisted
 * Embedding / Reranker verification (`targets: ["embedding", "reranker"]` with draft overrides)
 * backing `POST /api/settings/healthcheck`.
 */

import { Impit } from "impit";
import { ApiError, AuthError } from "@/Lib/Errors/ApiError";
import { compactImpitError } from "@/Lib/Errors/ImpitError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { withIsolatedServiceHealth } from "@/Lib/Errors/ServiceHealth";
import { isBypassedUrl, normalizeProxyUrlForImpit } from "@/Lib/Proxy";
import { createEmbeddingProvider } from "@/Providers/Embedding/Factory";
import { createRerankerProvider } from "@/Providers/Reranker/Factory";
import { getSettings } from "@/Services/Settings";
import type { HealthReason, HealthResult } from "@/Types/Api";
import {
  embeddingConfigSchema,
  rerankerConfigSchema,
  type NetworkProxyConfig,
  type SettingsHealthcheckBody,
} from "@/Types/Settings";

interface ProbeTarget {
  id: string;
  label: string;
  url: string;
  acceptedStatuses: readonly number[];
  rateLimitedStatus?: number;
}

const PROBE_TIMEOUT_MS = 7_000;

const PROBE_TARGETS: readonly ProbeTarget[] = [
  {
    id: "huggingface",
    label: "Hugging Face",
    url: "https://huggingface.co/api/models/Corvo007/citemine-models",
    acceptedStatuses: [200],
  },
  {
    id: "modelscope",
    label: "ModelScope",
    url: "https://modelscope.cn/api/v1/models/oscar15/citemine-models",
    acceptedStatuses: [200],
  },
  {
    id: "hf_mirror",
    label: "HF-Mirror",
    url: "https://hf-mirror.com/api/models/Corvo007/citemine-models",
    acceptedStatuses: [200],
  },
  {
    id: "europe_pmc",
    label: "Europe PMC / PubMed",
    url: "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=aspirin&format=json&pageSize=1",
    acceptedStatuses: [200],
  },
  {
    id: "openalex",
    label: "OpenAlex",
    url: "https://api.openalex.org/works?per-page=1&select=id",
    acceptedStatuses: [200],
  },
  {
    id: "semantic_scholar",
    label: "Semantic Scholar",
    url: "https://api.semanticscholar.org/graph/v1/paper/ARXIV:1706.03762?fields=title",
    acceptedStatuses: [200],
    rateLimitedStatus: 429,
  },
  {
    id: "siliconflow_cn",
    label: "SiliconFlow (CN)",
    url: "https://api.siliconflow.cn/v1/models",
    acceptedStatuses: [200, 401, 403],
  },
  {
    id: "siliconflow_global",
    label: "SiliconFlow (Global)",
    url: "https://api.siliconflow.com/v1/models",
    acceptedStatuses: [200, 401, 403],
  },
];

function classifyProbeError(err: unknown): { reason?: HealthReason; detail: string } {
  const detail = errorText(compactImpitError(err)).slice(0, 180);
  const lower = detail.toLowerCase();
  if (lower.includes("proxy") || lower.includes("tunnel") || lower.includes("socks")) {
    return { reason: "proxy_error", detail };
  }
  if (lower.includes("timed out") || lower.includes("timeout") || lower.includes("abort")) {
    return { reason: "timeout", detail };
  }
  if (lower.includes("tls") || lower.includes("ssl") || lower.includes("certificate") || lower.includes("handshake")) {
    return { reason: "tls_error", detail };
  }
  return { detail };
}

async function probeTarget(
  target: ProbeTarget,
  proxyClient: Impit | null,
  directClient: Impit,
  bypass: readonly string[],
  signal?: AbortSignal,
): Promise<HealthResult> {
  const started = Date.now();
  const service = `network:${target.id}`;
  const client = proxyClient != null && !isBypassedUrl(target.url, bypass) ? proxyClient : directClient;
  const timeoutSignal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const combined = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  try {
    const res = await client.fetch(target.url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "citemine/1.0" },
      signal: combined,
      timeout: PROBE_TIMEOUT_MS,
    });
    const latencyMs = Date.now() - started;
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    await res.body?.cancel().catch(() => undefined);

    if (contentType.includes("text/html")) {
      return {
        service,
        label: target.label,
        status: "error",
        latencyMs,
        reason: "captive_portal",
        error: `Unexpected HTML response (HTTP ${res.status})`,
      };
    }

    if (target.rateLimitedStatus != null && res.status === target.rateLimitedStatus) {
      return { service, label: target.label, status: "ok", latencyMs, reason: "rate_limited" };
    }

    if (target.acceptedStatuses.includes(res.status)) {
      return { service, label: target.label, status: "ok", latencyMs };
    }

    return { service, label: target.label, status: "error", latencyMs, error: `HTTP ${res.status}` };
  } catch (err) {
    signal?.throwIfAborted();
    const { reason, detail } = classifyProbeError(err);
    return { service, label: target.label, status: "error", latencyMs: Date.now() - started, reason, error: detail };
  }
}

export async function probeNetworkTargets(
  proxyOverride?: NetworkProxyConfig,
  signal?: AbortSignal,
): Promise<HealthResult[]> {
  const effective = proxyOverride ?? getSettings().network.proxy;
  const trimmedUrl = effective.url.trim();
  const useProxy = effective.enabled && trimmedUrl.length > 0;
  const directClient = new Impit({ timeout: PROBE_TIMEOUT_MS });
  const proxyClient = useProxy
    ? new Impit({ timeout: PROBE_TIMEOUT_MS, proxyUrl: normalizeProxyUrlForImpit(trimmedUrl) })
    : null;
  return Promise.all(
    PROBE_TARGETS.map((target) => probeTarget(target, proxyClient, directClient, effective.bypass, signal)),
  );
}

function isTransientError(err: unknown, message: string): boolean {
  if (err instanceof AuthError) return false;
  if (err instanceof ApiError) {
    if (err.code === "AUTH_ERROR") return false;
    if (err.retryable) return true;
  }
  const lower = message.toLowerCase();
  if (/\b(401|403|404|400|422)\b/.test(lower)) return false;
  return (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("network") ||
    lower.includes("socket") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("504")
  );
}

export async function checkEmbeddingDraft(
  draft: NonNullable<SettingsHealthcheckBody["embedding"]>,
  signal?: AbortSignal,
): Promise<HealthResult> {
  const started = Date.now();
  return withIsolatedServiceHealth(async () => {
    try {
      const current = getSettings();
      const config = embeddingConfigSchema.parse({
        ...current.embedding,
        ...draft,
        timeoutMs: Math.min(current.embedding.timeoutMs, 15_000),
      });
      const vectors = await createEmbeddingProvider(config, { detectDimensions: true }).embedBatch(
        ["test"],
        "query",
        signal,
      );
      const detectedDimensions = vectors[0]?.length ?? 0;
      if (vectors.length === 0 || detectedDimensions === 0) {
        throw new Error("Embedding endpoint returned an empty vector");
      }
      return {
        service: "embedding",
        status: "ok",
        latencyMs: Date.now() - started,
        dimensions: detectedDimensions,
      };
    } catch (err) {
      signal?.throwIfAborted();
      const message = errorText(err);
      return {
        service: "embedding",
        status: "error",
        latencyMs: Date.now() - started,
        error: message,
        ...(isTransientError(err, message) ? { reason: "transient" as const } : {}),
      };
    }
  });
}

export async function checkRerankerDraft(
  draft: NonNullable<SettingsHealthcheckBody["reranker"]>,
  signal?: AbortSignal,
): Promise<HealthResult> {
  const started = Date.now();
  return withIsolatedServiceHealth(async () => {
    try {
      const current = getSettings();
      const config = rerankerConfigSchema.parse({
        ...current.reranker,
        ...draft,
        timeoutMs: Math.min(current.reranker.timeoutMs, 15_000),
      });
      const scores = await createRerankerProvider(config).rerank("test query", ["test passage"], signal);
      if (scores.length === 0) {
        throw new Error("Reranker endpoint returned no scores");
      }
      return { service: "reranker", status: "ok", latencyMs: Date.now() - started };
    } catch (err) {
      signal?.throwIfAborted();
      const message = errorText(err);
      return {
        service: "reranker",
        status: "error",
        latencyMs: Date.now() - started,
        error: message,
        ...(isTransientError(err, message) ? { reason: "transient" as const } : {}),
      };
    }
  });
}
