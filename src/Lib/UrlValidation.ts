/**
 * Validate download URL: block non-HTTP schemes and private/reserved IPs (SSRF protection).
 * Shared by DownloadDispatch (first-hop) and BrowserDownload (second-hop).
 */
export function validateDownloadUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked download: unsupported scheme "${parsed.protocol}"`);
  }
  const host = parsed.hostname;
  if (
    host === "localhost" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith("169.254.") ||
    host === "[::1]" ||
    host === "0.0.0.0"
  ) {
    throw new Error(`Blocked download: private/reserved IP "${host}"`);
  }
}
