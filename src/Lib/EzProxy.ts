/**
 * EZproxy-by-hostname serves "www.thieme-connect.de" as "www-thieme--connect-de.<institution>.idm.oclc.org":
 * "." becomes "-" and a literal "-" becomes "--". Without HttpsHyphens the dotted host is kept as is.
 * Article identity checks and publisher strategies need the publisher's own hostname back.
 * Same logic as extensions/citemine-connector/connectorCore.js; the extension cannot import backend code.
 */
const OCLC_EZPROXY_HOST = /^(.+)\.[^.]+\.idm\.oclc\.org$/u;

export function unproxyHostname(hostname: string): string {
  const label = OCLC_EZPROXY_HOST.exec(hostname)?.[1];
  if (label == null) return hostname;
  return label.includes(".") ? label : label.replace(/--?/gu, (match) => (match === "--" ? "-" : "."));
}
