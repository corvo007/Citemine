import { AsyncLocalStorage } from "node:async_hooks";
import { ApiError, AuthError } from "@/Lib/Errors/ApiError";

const SERVICE_DOWN_TTL_MS = 60_000;

/** Only a rejected credential marks a service down (recordFailure), so it fails with that one's code:
 *  every page then says where to fix the key, with the provider's reply as the reason. The status is
 *  the upstream's failure (502, as ProviderError): a 401 would make the page ask for the daemon's token. */
export class ServiceDownError extends ApiError {
  constructor(
    public readonly service: string,
    reason: string,
  ) {
    super(502, `${service} unavailable: ${reason}`, "AUTH_ERROR", false, service);
    this.name = "ServiceDownError";
  }
}

type DownServicesMap = Map<string, { reason: string; at: number }>;
const globalDownServices: DownServicesMap = new Map();
const isolatedStore = new AsyncLocalStorage<DownServicesMap>();

function activeDownServices(): DownServicesMap {
  return isolatedStore.getStore() ?? globalDownServices;
}

/** Run draft/diagnostic checks in an isolated health map so bad draft credentials never poison live services. */
export function withIsolatedServiceHealth<T>(fn: () => Promise<T>): Promise<T> {
  return isolatedStore.run(new Map(), fn);
}

export function checkHealth(service: string): void {
  const map = activeDownServices();
  const entry = map.get(service);
  if (entry == null) return;
  if (Date.now() - entry.at > SERVICE_DOWN_TTL_MS) {
    map.delete(service);
    return;
  }
  throw new ServiceDownError(service, entry.reason);
}

export function recordFailure(service: string, err: Error): void {
  if (err instanceof AuthError) {
    activeDownServices().set(service, { reason: err.message, at: Date.now() });
  }
}

export function recordSuccess(service: string): void {
  activeDownServices().delete(service);
}

export function resetHealth(service?: string): void {
  if (service != null) {
    activeDownServices().delete(service);
    return;
  }
  activeDownServices().clear();
}

export function getHealthStatus(service: string): string | null {
  const map = activeDownServices();
  const entry = map.get(service);
  if (entry == null) return null;
  if (Date.now() - entry.at > SERVICE_DOWN_TTL_MS) {
    map.delete(service);
    return null;
  }
  return entry.reason;
}
