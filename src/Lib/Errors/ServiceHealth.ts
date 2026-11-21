import { AuthError } from "@/Lib/Errors/ApiError";

const SERVICE_DOWN_TTL_MS = 60_000;

export class ServiceDownError extends Error {
  constructor(
    public readonly service: string,
    reason: string,
  ) {
    super(`${service} unavailable: ${reason}`);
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
