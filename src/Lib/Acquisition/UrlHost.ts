/** Hostname of a URL without its www prefix (the publisher site), or null for a missing or invalid URL. */
export function urlHostname(url: string | null): string | null {
  if (url == null) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
