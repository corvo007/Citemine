/**
 * Global proxy URL normalization, loopback/private bypass matching, and credential extraction.
 *
 * Shared by Layer 1 (HttpClient / Impit) and Layer 2 (GlobalFetchProxy / undici) so both
 * enforce identical bypass rules and never route Zotero (:23119), local vLLM, or CLI↔Daemon
 * loopback traffic through an outbound proxy.
 */

export interface GlobalProxySetting {
  enabled: boolean;
  url: string;
  bypass?: readonly string[];
}

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u;
const IPV4_MAPPED_HEX_RE = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/iu;
const IPV4_MAPPED_DOT_RE = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/iu;

function isPrivateOrLoopbackIpv4(ipv4: string): boolean {
  const match = IPV4_RE.exec(ipv4);
  if (match == null) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

const IPV6_LINK_LOCAL_RE = /^fe[89ab][0-9a-f]:/u;
const IPV6_ULA_RE = /^f[cd][0-9a-f]{2}:/u;

function isPrivateOrLoopbackIp(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/gu, "").toLowerCase();
  if (host.includes(":")) {
    if (host === "::1" || host === "::" || IPV6_LINK_LOCAL_RE.test(host) || IPV6_ULA_RE.test(host)) {
      return true;
    }
    const mappedDot = IPV4_MAPPED_DOT_RE.exec(host);
    if (mappedDot?.[1] != null) {
      return isPrivateOrLoopbackIpv4(mappedDot[1]);
    }
    const mappedHex = IPV4_MAPPED_HEX_RE.exec(host);
    if (mappedHex?.[1] != null && mappedHex[2] != null) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrLoopbackIpv4(ipv4);
    }
    return false;
  }
  return isPrivateOrLoopbackIpv4(host);
}

function matchesBypassPattern(hostname: string, hostWithPort: string, rawPattern: string): boolean {
  const pattern = rawPattern.trim().toLowerCase();
  if (pattern.length === 0) return false;
  if (pattern === "*") return true;
  if (pattern.includes(":")) {
    return hostWithPort === pattern;
  }
  const clean = pattern.startsWith("*.") ? pattern.slice(1) : pattern;
  if (clean.startsWith(".")) {
    const bare = clean.slice(1);
    return hostname === bare || hostname.endsWith(clean);
  }
  return hostname === clean || hostname.endsWith(`.${clean}`);
}

/**
 * Returns true if the target URL must bypass any configured global proxy.
 * Always bypasses loopback, private/link-local IPs, `.local`, `.localhost`, and `host.docker.internal`.
 */
export function isBypassedUrl(target: string | URL, extraBypass: readonly string[] = []): boolean {
  let parsed: URL;
  try {
    parsed = target instanceof URL ? target : new URL(target);
  } catch {
    return true;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname === "host.docker.internal" ||
    isPrivateOrLoopbackIp(hostname)
  ) {
    return true;
  }
  const hostWithPort = parsed.host.toLowerCase();
  return extraBypass.some((entry) => matchesBypassPattern(hostname, hostWithPort, entry));
}

/** Extract only the password component from a proxy URL for value-based log redaction. */
export function extractProxyPassword(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return "";
  try {
    const password = new URL(trimmed).password;
    return password.length > 0 ? decodeURIComponent(password) : "";
  } catch {
    return "";
  }
}

/** Normalize socks5h:// to socks5:// for Impit (reqwest resolves DNS over socks5h/socks5). */
export function normalizeProxyUrlForImpit(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.toLowerCase().startsWith("socks5h://")) {
    return `socks5://${trimmed.slice("socks5h://".length)}`;
  }
  return trimmed;
}

export function isSocks5ProxyUrl(rawUrl: string): boolean {
  const lower = rawUrl.trim().toLowerCase();
  return lower.startsWith("socks5://") || lower.startsWith("socks5h://");
}
