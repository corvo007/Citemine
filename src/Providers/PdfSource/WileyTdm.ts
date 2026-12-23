import { http } from "@/Lib/HttpClient";
import type { PdfSourceAdapter } from "./Types";

export const adapter: PdfSourceAdapter<"wiley_tdm"> = {
  async resolve(config, doi, signal) {
    const url = await getWileyTdmPdfUrl(doi, config.token, config.timeoutMs, signal);
    return url != null ? [url] : [];
  },
};

/**
 * Wiley TDM API: send DOI + token → get 302 redirect to signed CDN URL.
 * The CDN URL is a direct PDF download link (no auth needed).
 */
export async function getWileyTdmPdfUrl(
  doi: string,
  token: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string | null> {
  if (token.length === 0) return null;

  const encodedDoi = encodeURIComponent(doi);
  const url = `https://api.wiley.com/onlinelibrary/tdm/v1/articles/${encodedDoi}`;

  const response = await http.fetch(url, {
    headers: { "Wiley-TDM-Client-Token": token },
    redirect: "manual",
    timeout: timeoutMs,
    signal,
  });

  if (response.status === 302) {
    const location = response.headers.get("location");
    if (location != null && location.length > 0) return location;
  }

  return null;
}
