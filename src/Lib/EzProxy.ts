/**
 * EZproxy-by-hostname serves "www.thieme-connect.de" as "www-thieme--connect-de.<institution>.idm.oclc.org":
 * "." becomes "-" and a literal "-" becomes "--". Without HttpsHyphens the dotted host is kept as is.
 * A configured proxy host (self-hosted EZproxy; its port is ignored) is stripped the same way.
 * Article identity checks and publisher strategies need the publisher's own hostname back.
 * Same logic as extensions/citemine-connector/connectorCore.js; the extension cannot import backend code.
 */
const OCLC_EZPROXY_HOST = /^(.+)\.[^.]+\.idm\.oclc\.org$/u;

export function unproxyHostname(hostname: string, proxyHost?: string): string {
  const suffix = "." + (proxyHost ?? "").replace(/:\d+$/u, "");
  const label =
    suffix.length > 1 && hostname.endsWith(suffix)
      ? hostname.slice(0, -suffix.length)
      : OCLC_EZPROXY_HOST.exec(hostname)?.[1];
  if (label == null || label === "") return hostname;
  return label.includes(".") ? label : label.replace(/--?/gu, (match) => (match === "--" ? "-" : "."));
}

/** The publisher's URL behind a proxied one; any other URL is returned as it is. */
export function unproxyUrl(value: string, proxyHost?: string): URL {
  const url = new URL(value);
  const hostname = unproxyHostname(url.hostname, proxyHost);
  if (hostname !== url.hostname) {
    // A self-hosted proxy's port belongs to the proxy, not to the publisher origin.
    url.hostname = hostname;
    url.port = "";
  }
  return url;
}
