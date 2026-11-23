/**
 * API-based full-text extraction for major publishers.
 * API keys are read from provider config (DB-backed Settings), NOT from env vars.
 *
 * Both Elsevier and Springer APIs return full XML with sections, figures, and references.
 * - Elsevier: ce:section / ce:section-title / ce:para / ce:figure / ce:caption
 * - Springer: JATS standard sec / title / p / fig / caption / graphic
 *
 * XML is parsed with fast-xml-parser (not hand-written regex).
 */

import { http } from "@/Lib/HttpClient";
import type { FullTextResult, ApiExtractionInput } from "./Types";
import { parseElsevierXml } from "@/Providers/FullText/ElsevierXml";
import { parseSpringerContent } from "@/Providers/FullText/JatsXml";
import { sectionsToMarkdown } from "@/Providers/FullText/PublisherXml";

/** Extract full text from publisher API */
export async function extractFromApi(input: ApiExtractionInput): Promise<FullTextResult> {
  const { doi, providerConfig, endpoint, timeoutMs, signal } = input;

  switch (providerConfig.provider) {
    case "elsevier_api":
      return extractFromElsevier(doi, endpoint, providerConfig.apiKey, providerConfig.insttoken, timeoutMs, signal);
    case "springer_api":
      return extractFromSpringer(doi, endpoint, providerConfig.apiKey, timeoutMs, signal);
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
  signal?: AbortSignal,
): Promise<FullTextResult> {
  if (apiKey.length === 0) return { success: false, error: "Elsevier API key not configured" };

  try {
    const url = `${endpoint}/doi/${doi}`;
    const headers: Record<string, string> = { "X-ELS-APIKey": apiKey, Accept: "text/xml" };
    if (insttoken.length > 0) headers["X-ELS-Insttoken"] = insttoken;

    const response = await http.fetch(url, { headers, timeout: timeoutMs, signal });
    if (!response.ok) return { success: false, error: `Elsevier API: ${response.status}` };
    return { success: true, content: parseElsevierXml(await response.text(), url) };
  } catch (err) {
    signal?.throwIfAborted();
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ── Shared helpers ───────────────────────────────────────────────

async function extractFromSpringer(
  doi: string,
  endpoint: string,
  apiKey: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<FullTextResult> {
  if (apiKey.length === 0) return { success: false, error: "Springer API key not configured" };

  try {
    const url = `${endpoint}?q=doi:${doi}&api_key=${apiKey}`;
    const response = await http.fetch(url, { timeout: timeoutMs, signal });
    if (!response.ok) return { success: false, error: `Springer API: ${response.status}` };

    const xml = await response.text();
    const { title, abstract, sections, figures, references } = parseSpringerContent(xml, doi);

    return {
      success: true,
      content: {
        title,
        abstract,
        sections,
        figures,
        references,
        source: "api",
        sourceUrl: `${endpoint}?q=doi:${doi}`,
        markdown: sectionsToMarkdown(sections, abstract),
      },
    };
  } catch (err) {
    signal?.throwIfAborted();
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
