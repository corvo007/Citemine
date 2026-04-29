import { isApiError } from "@/Lib/ApiError";

export class ServiceDownError extends Error {
  constructor(
    public readonly service: string,
    reason: string,
  ) {
    super(`${service} unavailable: ${reason}`);
    this.name = "ServiceDownError";
  }
}

const downServices = new Map<string, string>();

export function checkHealth(service: string): void {
  const reason = downServices.get(service);
  if (reason != null) throw new ServiceDownError(service, reason);
}

export function recordFailure(service: string, err: Error): void {
  if (isApiError(err) && !err.retryable) {
    downServices.set(service, err.message);
  }
}

export function recordSuccess(service: string): void {
  downServices.delete(service);
}

export function resetHealth(): void {
  downServices.clear();
}

export function getHealthStatus(service: string): string | null {
  return downServices.get(service) ?? null;
}
