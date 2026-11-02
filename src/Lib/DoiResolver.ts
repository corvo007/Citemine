import { http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";

/**
 * A publisher behind Radware Bot Manager (IOP, for one) answers a server request with a redirect to
 * validate.perfdrive.com, whose `ssc` parameter carries the address the request was for. The challenge
 * page is not the article; its destination is.
 */
function unwrapBotChallenge(url: string): string {
  const parsed = new URL(url);
  if (parsed.hostname !== "validate.perfdrive.com") return url;
  const destination = parsed.searchParams.get("ssc");
  return destination != null && /^https?:\/\//iu.test(destination) ? destination : url;
}

/** Resolve doi.org URL to actual publisher URL via HEAD redirect */
export async function resolveDoiUrl(url: string | null, signal?: AbortSignal): Promise<string | null> {
  if (url == null) return null;
  try {
    const hostname = new URL(url).hostname;
    if (hostname !== "doi.org" && hostname !== "dx.doi.org") return url;
    const resp = await http.fetch(url, { method: "HEAD", redirect: "follow", timeout: 5000, signal });
    const resolved = unwrapBotChallenge(resp.url);
    // If redirect landed back on doi.org (no redirect), return null so caller falls back to publisherDomain
    const resolvedHost = new URL(resolved).hostname;
    if (resolvedHost === "doi.org" || resolvedHost === "dx.doi.org") return null;
    return resolved;
  } catch (err) {
    log.debug({ module: "FullText" }, `DOI resolve failed for ${url}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}
