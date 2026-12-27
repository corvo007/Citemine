/**
 * Validate download URL syntax and scheme: allow only HTTP(S) URLs.
 * Hostnames and private/loopback addresses are intentionally not blocked so
 * local and institutional proxies remain reachable.
 */
export function validateDownloadUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked download: unsupported scheme "${parsed.protocol}"`);
  }
}
