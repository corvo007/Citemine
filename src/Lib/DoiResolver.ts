import { http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";

/** Resolve doi.org URL to actual publisher URL via HEAD redirect */
export async function resolveDoiUrl(url: string | null, signal?: AbortSignal): Promise<string | null> {
  if (url == null) return null;
  try {
    const hostname = new URL(url).hostname;
    if (hostname !== "doi.org" && hostname !== "dx.doi.org") return url;
    const resp = await http.fetch(url, { method: "HEAD", redirect: "follow", timeout: 5000, signal });
    const resolved = resp.url;
    // If redirect landed back on doi.org (no redirect), return null so caller falls back to publisherDomain
    const resolvedHost = new URL(resolved).hostname;
    if (resolvedHost === "doi.org" || resolvedHost === "dx.doi.org") return null;
    return resolved;
  } catch (err) {
    log.debug({ module: "FullText" }, `DOI resolve failed for ${url}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}
