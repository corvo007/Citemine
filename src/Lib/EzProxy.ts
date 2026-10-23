/**
 * EZproxy-by-hostname serves a publisher page as "www-nature-com.<institution>.idm.oclc.org".
 * Article identity checks and publisher strategies need the publisher's own hostname back.
 */
const OCLC_EZPROXY_HOST = /^(.+)\.[^.]+\.idm\.oclc\.org$/u;

export function unproxyHostname(hostname: string): string {
  const match = OCLC_EZPROXY_HOST.exec(hostname);
  return match?.[1] != null ? match[1].replaceAll("-", ".") : hostname;
}
