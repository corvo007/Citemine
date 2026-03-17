/**
 * API-based full-text extraction for major publishers.
 * API keys are read from provider config (DB-backed Settings), NOT from env vars.
 */

import type { FullTextResult, ApiExtractionInput } from "./types";

/** Extract full text from publisher API */
export async function extractFromApi(input: ApiExtractionInput): Promise<FullTextResult> {
  const { doi, providerConfig, endpoint, timeoutMs } = input;

  switch (providerConfig.provider) {
    case "elsevier_api":
      return extractFromElsevier(doi, endpoint, providerConfig.apiKey, providerConfig.insttoken, timeoutMs);
    case "springer_api":
      return extractFromSpringer(doi, endpoint, providerConfig.apiKey, timeoutMs);
    case "wiley_tdm":
      return extractFromWiley(doi, endpoint, providerConfig.token, timeoutMs);
    case "html_scraper":
      return { success: false, error: "html_scraper is not an API provider" };
  }
}

async function extractFromElsevier(
  doi: string,
  endpoint: string,
  apiKey: string,
  insttoken: string,
  timeoutMs: number,
): Promise<FullTextResult> {
  if (apiKey.length === 0) {
    return { success: false, error: "Elsevier API key not configured" };
  }

  try {
    const url = `${endpoint}/doi/${doi}`;
    const headers: Record<string, string> = { "X-ELS-APIKey": apiKey, Accept: "text/xml" };
    if (insttoken.length > 0) headers["X-ELS-Insttoken"] = insttoken;

    const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { success: false, error: `Elsevier API: ${response.status}` };

    const xml = await response.text();
    const title = xml.match(/<dc:title>([^<]+)/)?.[1] || "";
    const abstract = xml.match(/<dc:description>([^<]+)/)?.[1] || "";

    // Extract figures
    const figures: Array<{ id: string; caption: string; imgUrl: string; downloaded: boolean }> = [];
    const figMatches = xml.match(/<ce:figure[^>]*>/g);
    if (figMatches) {
      const piiMatch = xml.match(/<pii>([^<]+)/)?.[1];
      if (piiMatch) {
        const cleanPii = piiMatch.replace(/-/g, "");
        for (let i = 0; i < figMatches.length; i++) {
          figures.push({
            id: `fig${i + 1}`,
            caption: `Figure ${i + 1}`,
            imgUrl: `https://ars.els-cdn.com/content/image/${cleanPii}-gr${i + 1}_lrg.jpg`,
            downloaded: false,
          });
        }
      }
    }

    return {
      success: true,
      content: { title, abstract, sections: [], figures, references: [], source: "api", sourceUrl: url },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function extractFromSpringer(
  doi: string,
  endpoint: string,
  apiKey: string,
  timeoutMs: number,
): Promise<FullTextResult> {
  if (apiKey.length === 0) {
    return { success: false, error: "Springer API key not configured" };
  }

  try {
    const url = `${endpoint}?q=doi:${doi}&api_key=${apiKey}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { success: false, error: `Springer API: ${response.status}` };

    const xml = await response.text();
    const title = xml.match(/<article-title>([^<]+)/)?.[1] || "";
    const abstract =
      xml
        .match(/<abstract[^>]*>([\s\S]*?)<\/abstract>/)?.[1]
        ?.replace(/<[^>]+>/g, "")
        .trim() ?? "";

    const figures: Array<{ id: string; caption: string; imgUrl: string; downloaded: boolean }> = [];
    const figMatches = xml.match(/<fig[^>]*>/g);
    if (figMatches) {
      for (let i = 0; i < figMatches.length; i++) {
        figures.push({ id: `fig${i + 1}`, caption: `Figure ${i + 1}`, imgUrl: "", downloaded: false });
      }
    }

    return {
      success: true,
      content: { title, abstract, sections: [], figures, references: [], source: "api", sourceUrl: url },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function extractFromWiley(
  _doi: string,
  _endpoint: string,
  token: string,
  _timeoutMs: number,
): Promise<FullTextResult> {
  if (token.length === 0) {
    return { success: false, error: "Wiley TDM token not configured" };
  }

  try {
    // Wiley TDM returns PDF, not XML — skip, use HTML fallback
    return { success: false, error: "Wiley TDM returns PDF — use HTML extraction" };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
