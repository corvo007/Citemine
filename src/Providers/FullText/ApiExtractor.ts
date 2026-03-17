/**
 * API-based full-text extraction for major publishers
 */

import type { ApiStrategy, FullTextResult, ApiExtractionInput } from "./types";

/** Extract full text from publisher API */
export async function extractFromApi(input: ApiExtractionInput): Promise<FullTextResult> {
  const { doi, strategy, timeoutMs } = input;

  switch (strategy.provider) {
    case "elsevier":
      return extractFromElsevier(doi, strategy, timeoutMs);
    case "springer":
      return extractFromSpringer(doi, strategy, timeoutMs);
    case "wiley":
      return extractFromWiley(doi, strategy, timeoutMs);
    default:
      return { success: false, error: `Unknown provider: ${strategy.provider}` };
  }
}

/** Extract from Elsevier Article Retrieval API */
async function extractFromElsevier(doi: string, strategy: ApiStrategy, timeoutMs: number): Promise<FullTextResult> {
  const apiKey = process.env[strategy.apiKeyEnv];
  if (!apiKey) {
    return { success: false, error: `API key not found: ${strategy.apiKeyEnv}` };
  }

  try {
    const url = `${strategy.endpoint}/doi/${doi}`;
    const response = await fetch(url, {
      headers: {
        "X-ELS-APIKey": apiKey,
        Accept: "text/xml",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        success: false,
        error: `Elsevier API error: ${response.status}`,
      };
    }

    const xml = await response.text();

    // Parse XML
    const title = xml.match(/<dc:title>([^<]+)/)?.[1] || "";
    const abstract = xml.match(/<dc:description>([^<]+)/)?.[1] || "";

    // Extract figures from XML
    const figures: Array<{
      id: string;
      caption: string;
      imgUrl: string;
      downloaded: boolean;
    }> = [];

    const figMatches = xml.match(/<ce:figure[^>]*>/g);
    if (figMatches) {
      for (let i = 0; i < figMatches.length; i++) {
        const locator = `gr${i + 1}`;
        const piiMatch = xml.match(/<pii>([^<]+)/)?.[1];
        if (piiMatch) {
          const cleanPii = piiMatch.replace(/-/g, "");
          const imgUrl = `https://ars.els-cdn.com/content/image/${cleanPii}-${locator}_lrg.jpg`;
          figures.push({
            id: `fig${i + 1}`,
            caption: `Figure ${i + 1}`,
            imgUrl,
            downloaded: false,
          });
        }
      }
    }

    return {
      success: true,
      content: {
        title,
        abstract,
        sections: [], // API returns full XML, sections parsed separately
        figures,
        references: [],
        source: "api",
        sourceUrl: url,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Extract from Springer Nature Open Access API */
async function extractFromSpringer(doi: string, strategy: ApiStrategy, timeoutMs: number): Promise<FullTextResult> {
  const apiKey = process.env[strategy.apiKeyEnv];
  if (!apiKey) {
    return { success: false, error: `API key not found: ${strategy.apiKeyEnv}` };
  }

  try {
    const url = `${strategy.endpoint}?q=doi:${doi}&api_key=${apiKey}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        success: false,
        error: `Springer API error: ${response.status}`,
      };
    }

    const xml = await response.text();

    // Parse JATS XML
    const title = xml.match(/<article-title>([^<]+)/)?.[1] || "";
    const abstractMatch = xml.match(/<abstract[^>]*>([\s\S]*?)<\/abstract>/);
    const abstract = abstractMatch?.[1]?.replace(/<[^>]+>/g, "").trim() ?? "";

    // Extract figures
    const figures: Array<{
      id: string;
      caption: string;
      imgUrl: string;
      downloaded: boolean;
    }> = [];

    const figMatches = xml.match(/<fig[^>]*>/g);
    if (figMatches) {
      for (let i = 0; i < figMatches.length; i++) {
        figures.push({
          id: `fig${i + 1}`,
          caption: `Figure ${i + 1}`,
          imgUrl: "", // Springer images require separate CDN lookup
          downloaded: false,
        });
      }
    }

    return {
      success: true,
      content: {
        title,
        abstract,
        sections: [],
        figures,
        references: [],
        source: "api",
        sourceUrl: url,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Extract from Wiley TDM API */
async function extractFromWiley(doi: string, strategy: ApiStrategy, timeoutMs: number): Promise<FullTextResult> {
  const token = process.env[strategy.apiKeyEnv];
  if (!token) {
    return { success: false, error: `Token not found: ${strategy.apiKeyEnv}` };
  }

  try {
    // Wiley TDM returns PDF, not XML
    // For now, we use this to check access, then fall back to HTML scraping
    const encodedDoi = encodeURIComponent(doi);
    const url = `${strategy.endpoint}/${encodedDoi}`;

    const response = await fetch(url, {
      headers: {
        "Wiley-TDM-Client-Token": token,
        Accept: "application/pdf",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        success: false,
        error: `Wiley API error: ${response.status}`,
      };
    }

    // Wiley returns PDF - we can't easily extract text here
    // Return failure to trigger HTML fallback
    return {
      success: false,
      error: "Wiley API returns PDF - use HTML extraction instead",
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
