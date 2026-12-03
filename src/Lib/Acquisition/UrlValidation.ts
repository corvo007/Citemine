/**
 * Validate download URL: allow only HTTP(S) URLs.
 */
export function validateDownloadUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked download: unsupported scheme "${parsed.protocol}"`);
  }
}
