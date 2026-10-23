import { isIP } from "node:net";

const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./];

function isBlockedIpv4(address: string): boolean {
  return PRIVATE_V4.some((range) => range.test(address));
}

/** Loopback, unspecified, unique-local (fc00::/7), link-local (fe80::/10) and IPv4-mapped private ranges. */
function isBlockedIpv6(address: string): boolean {
  const lower = address.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (/^f[cd][0-9a-f]{2}:/u.test(lower) || /^fe[89ab][0-9a-f]:/u.test(lower)) return true;
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(lower);
  if (dotted?.[1] != null) return isBlockedIpv4(dotted[1]);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(lower);
  if (hex?.[1] != null && hex[2] != null) {
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    return isBlockedIpv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }
  return false;
}

/**
 * Validate download URL: block non-HTTP schemes and private/reserved addresses (SSRF protection).
 * Used by DownloadDispatch before any fetch. Hostnames are not resolved here; a name that
 * resolves to a private address is caught by nothing in this layer.
 */
export function validateDownloadUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked download: unsupported scheme "${parsed.protocol}"`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, "");
  const version = isIP(host);
  const blocked =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    (version === 4 && isBlockedIpv4(host)) ||
    (version === 6 && isBlockedIpv6(host));
  if (blocked) throw new Error(`Blocked download: private/reserved address "${parsed.hostname}"`);
}
