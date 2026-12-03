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

const downServices = new Map<string, { reason: string; at: number }>();

export function checkHealth(service: string): void {
  const entry = downServices.get(service);
  if (entry == null) return;
  if (Date.now() - entry.at > SERVICE_DOWN_TTL_MS) {
    downServices.delete(service);
    return;
  }
  throw new ServiceDownError(service, entry.reason);
}

export function recordFailure(service: string, err: Error): void {
  if (err instanceof AuthError) {
    downServices.set(service, { reason: err.message, at: Date.now() });
  }
}

export function recordSuccess(service: string): void {
  downServices.delete(service);
}

export function resetHealth(): void {
  downServices.clear();
}

export function getHealthStatus(service: string): string | null {
  const entry = downServices.get(service);
  if (entry == null) return null;
  if (Date.now() - entry.at > SERVICE_DOWN_TTL_MS) {
    downServices.delete(service);
    return null;
  }
  return entry.reason;
}
